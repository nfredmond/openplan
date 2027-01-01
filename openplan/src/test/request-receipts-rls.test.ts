import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

import { awardTermsFixture } from "./fixtures/grants/award-handoff";

const [w, owner, viewer, stranger, p, a, b, award, key, document, opportunity] =
  Array.from({ length: 11 }, () => randomUUID());
const login = (user: string) => `set local "request.jwt.claim.sub" = '${user}';`;
const setup = `
  insert into auth.users(id,email) select id::uuid,id||'@example.test' from unnest(array['${owner}','${viewer}','${stranger}']) id;
  insert into public.workspaces(id,name,slug) values ('${w}','Synthetic','${w}'),('${stranger}','Other','${stranger}');
  insert into public.workspace_members(workspace_id,user_id,role) values
    ('${w}','${owner}','owner'),('${w}','${viewer}','viewer'),('${stranger}','${stranger}','owner');
  insert into public.projects(id,workspace_id,name) values ('${p}','${w}','Synthetic');
  insert into public.billing_invoice_records(id,workspace_id,project_id,invoice_number,amount,invoice_date)
    values ('${a}','${w}','${p}','A',1000,'2025-01-01'), ('${b}','${w}','${p}','B',1000,'2025-01-01');
  ${login(owner)}`;
const approve = `update public.billing_invoice_records set status='approved_for_payment' where workspace_id='${w}';`;
const createAward = `insert into public.funding_opportunities(id,workspace_id,project_id,title,pursuit_kind)
    values ('${opportunity}','${w}','${p}','Synthetic','grant');
  insert into public.funding_awards(id,workspace_id,project_id,funding_opportunity_id,title,awarded_amount,spending_status)
    values ('${award}','${w}','${p}','${opportunity}','Synthetic',1000,'active');`;
const link = `${createAward}
  update public.billing_invoice_records set funding_award_id='${award}' where id='${a}';`;
const command = (event: string, paid?: number | null, ceiling: number | null = 1000) => {
  const args = `'${owner}','${award}','${event}','Finished',current_date`;
  return paid === undefined
    ? `select public.funding_award_closeout_command(${args});`
    : `select public.reviewed_funding_award_closeout(${args},${paid},${ceiling});`;
};
const close = command("earned_coverage", 1000);
const seen = (id: string) => `(select updated_at from public.billing_invoice_records where id='${id}')`;
const deposit = (amount: string, extra = {}) => ({ kind: "payment", day: "2025-01-02", amount, ...extra });
const save = (rows: object[], id = a, request: string = randomUUID(), stamp = seen(id)) =>
  `select public.record_request_receipts('${id}',${stamp},'${request}','${JSON.stringify({ rows })}');`;
const status = `select status,paid_date from public.billing_invoice_records where id='${a}';`;
const manual = `update public.billing_invoice_records set status='paid',paid_date='2025-01-02' where id='${a}';`;
const payment = save([deposit("400", { reference: "Ref" })], a, key);
const update = (amount: string, reference: string, extra = {}) =>
  deposit(amount, { corrects: reference, reason: "Statement", ...extra });
function correct(rows: object[]) {
  return save(rows).replace(/"corrects":"(first|second)"/g, (_, ref) =>
    `"corrects":"'||(select id from public.request_receipts where invoice_id='${a}' and reference='${ref}')||'"`)
    .replace(",'{", ",('{").replace("}');", "}')::jsonb);");
}
function refuses(sql: string, code = "22023") {
  return `do $$ begin ${sql.replace("select public.", "perform public.")}
    raise exception 'Expected a refusal'; exception when sqlstate '${code}' then null; end $$;`;
}

(LIVE_RLS ? describe : describe.skip)("deposits on reimbursement requests", () => {
  let args: string[];
  beforeAll(() => {
    const container = resolveLocalDbContainer();
    args = ["exec", "-i", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  });
  function run(input: string) {
    return execFileSync("docker", args, { input, encoding: "utf8", timeout: 45000 }).trim().split(/\r?\n/);
  }
  const writer = "public.record_request_receipts(uuid,timestamptz,uuid,jsonb)";
  // Only rolled-back cases simulate activation. Committed concurrency fixtures
  // use the function owner, so no other connection gains the privilege.
  const activated = `${setup} grant execute on function ${writer} to authenticated;`;
  const trial = (sql: string) => run(`begin; ${activated} ${sql} rollback;`).at(-1)!;

  it("keeps deposits read-only even for an owner during the reader upgrade", () => {
    const call = save([deposit("1000")], a, key, "null");
    const check = ["anon", "authenticated", "service_role"].map(role => `
      set local role ${role};
      select has_function_privilege(current_user,'${writer}','execute');
      ${refuses(call, "42501")} reset role;`).join("\n");
    expect(run(`begin; ${setup} ${approve} ${check}
      set local role authenticated;
      select i.request_receipt_history, i.status from public.billing_invoice_records i where i.id='${a}';
      ${manual} ${status} rollback;`)).toEqual(["f", "f", "f", "[]|approved_for_payment", "paid|2025-01-02"]);
  });

  it("settles an unawarded request in two deposits and blocks one-step payment and rejection after the first", () => {
    const first = save([deposit("400")]);
    expect(trial(`${approve} set local role authenticated; ${first}
      ${refuses(manual, "23514")}
      ${refuses(`update public.billing_invoice_records set status='rejected',rejection_reason='No' where id='${a}';`, "23514")}
      ${refuses(`update public.billing_invoice_records set invoice_date='2025-01-03' where id='${a}';`, "23514")}
      update public.billing_invoice_records set notes='Checked' where id='${a}';
      ${save([deposit("600", { day: "2025-01-04" })])} ${status}`)).toBe("paid|2025-01-04");
    expect(trial(`${approve} ${manual} ${refuses(save([deposit("1000")]))} ${status}`)).toBe("paid|2025-01-02");
  });

  it("settles a short payment, preserves the claim, requires an explanation and excludes the shortfall at close-out", () => {
    const short = deposit("980", { disallowed: "20" });
    expect(trial(`${link} ${approve} ${refuses(save([short]))}
      ${save([{ ...short, note: "Excluded", reference: "first" }])}
      ${refuses(correct([{ corrects: "first", withdrawn: true, reason: "Wrong" }]))}
      set local role service_role; ${refuses(command("earned_coverage", 980))}
      select status,amount,paid,disallowed from public.billing_invoice_records i,
        lateral public.request_receipt_totals(i.id) where i.id='${a}';`)).toBe("paid|1000.00|980.00|20.00");
  });

  it.each([
    ["reconciled_with_balance", 900, 850, "150.00", "100.00"],
    ["earned_coverage", 1000, 1000, "", ""],
  ] as const)("requires receipt-aware review for %s, even after rolling back the app", (event, amount, paid, release, oneStep) => {
    const legacy = command(event);
    const reviewed = command(event, paid);
    const claim = `${link} update public.billing_invoice_records set amount=${amount} where id='${a}'; ${approve}`;
    const result = `select spending_status, closure_released_amount,
      (select count(*) from public.project_milestones where funding_award_id='${award}')
      from public.funding_awards where id='${award}';`;
    const depositRow = deposit(String(paid), { disallowed: String(amount - paid), note: "Settlement" });
    const states = run(`begin; ${activated} ${claim}
      set local role authenticated; ${save([depositRow])}
      set local role service_role; ${refuses(legacy, "PT409")}
      ${refuses(command(event, paid - 1), "PT409")} ${result}
      ${reviewed} ${result} ${legacy} rollback;`).slice(-4);
    expect(states[0]).toBe("active||0");
    expect(JSON.parse(states[1])).toMatchObject({ status: "closed", closureBasis: event });
    expect(states[2]).toBe(`fully_spent|${release}|1`);
    expect(JSON.parse(states[3]).status).toBe("already_closed");
    // A deposit on an unrelated request must not interrupt the old one-step flow.
    expect(trial(`${claim} ${manual} ${save([deposit("50")], b)}
      set local role service_role;
      ${refuses(command(event, null, null), "PT409")}
      ${refuses(command(event, amount, null), "PT409")}
      ${refuses(command(event, null), "PT409")}
      ${legacy} ${result}`)).toBe(`fully_spent|${oneStep}|1`);
  });

  it("corrects two swapped amounts and the last day together, refusing an imbalance or a second correction", () => {
    const first = update("600", "first");
    const both = correct([first, update("400", "second", { day: "2025-01-06" })]);
    expect(trial(`${approve} ${save([deposit("400", { reference: "first" }), deposit("600", { reference: "second" })])}
      ${refuses(correct([first]))} ${both} ${refuses(correct([first]), "PT409")} ${status}`)).toBe("paid|2025-01-06");
  });

  it("withdraws a partial payment with its reason and restores one-step payment", () => {
    expect(trial(`${approve} ${save([deposit("400", { reference: "first" })])}
      ${refuses(correct([{corrects:"first",withdrawn:true}]))}
      ${correct([{corrects:"first",withdrawn:true,reason:"Other award"}])}
      ${manual} ${status}`)).toBe("paid|2025-01-02");
  });

  it("allows a retention release after withdrawing a partial deposit and using Mark paid", () => {
    expect(trial(`update public.billing_invoice_records set retention_amount=100 where id='${a}';
      ${approve} ${save([deposit("400", { reference: "first" })])}
      ${correct([{corrects:"first",withdrawn:true,reason:"Wrong reference"}])}
      ${manual} ${save([deposit("100", {kind:"retention"})])}
      select released from public.request_receipt_totals('${a}');`)).toBe("100.00");
  });

  it("keeps one reference across requests, refuses duplicates, stale or changed retries and invalid money and days", () => {
    expect(trial(`${refuses(payment)} ${approve} ${payment} ${payment}
      ${refuses(save([deposit("401")], a, key), "PT409")}
      ${refuses(save([deposit("1")], a, randomUUID(), "'2020-01-01'"), "PT409")}
      ${refuses(save([deposit("400", { reference: "REF" })]))}
      ${refuses(save([deposit("0")]))} ${refuses(save([deposit("600.01")]))}
      ${refuses(save([deposit("1.001")]))} ${refuses(save([deposit("1")]).replace('"1"', '1'))}
      ${refuses(save([deposit("1", { day: "2024-12-31" })]))}
      ${refuses(save([deposit("1", { day: "2099-01-01" })]))}
      ${save([deposit("80", { reference: "Ref" })], b)}
      select sum(amount) from public.request_receipts where reference='Ref' and invoice_id in ('${a}','${b}');`)).toBe("480.00");
  });

  it("blocks early and excess retention, then closes after the release and freezes changes", () => {
    const release = save([deposit("100", { kind: "retention" })]);
    expect(trial(`${link} update public.billing_invoice_records set retention_amount=100 where id='${a}';
      ${approve} ${refuses(release)} ${save([deposit("900")])} ${refuses(command("earned_coverage", 900))}
      ${refuses(save([deposit("1", {kind:"retention",day:"2025-01-01"})]))}
      ${refuses(save([deposit("100.01", {kind:"retention"})]))}
      ${release} set local role service_role; ${close} reset role;
      ${refuses(save([deposit("1")]))}
      select closure_basis from public.funding_awards where id='${award}';`)).toBe("earned_coverage");
  });

  it("keeps viewer access read-only and refuses outsiders, removed members, signed-out users and direct changes", () => {
    const denied = refuses(payment, "PT404");
    const count = `select count(*) from public.request_receipts where invoice_id='${a}';`;
    expect(run(`begin; ${activated} ${approve} ${payment} set local role authenticated;
      ${login(viewer)} ${denied} ${count} ${refuses("delete from public.request_receipts;", "42501")}
      ${login(stranger)} ${denied} ${count}
      reset role; delete from public.workspace_members where user_id='${viewer}' and workspace_id='${w}';
      set local role authenticated; ${login(viewer)} ${denied} ${count} ${login("")} ${denied} ${count}
      set local role anon; ${refuses(payment,"42501")} rollback;`).slice(-4)).toEqual(["1","0","0","0"]);
  });

  it("preserves deposits across project, award and account deletion and removes them with the workspace", () => {
    expect(run(`begin; ${setup} ${link} ${approve} ${payment}
      delete from public.funding_awards where id='${award}';
      delete from public.projects where id='${p}';
      update public.workspace_members set role='owner' where workspace_id='${w}' and user_id='${viewer}';
      delete from public.workspaces where id in (select workspace_id from public.workspace_members where user_id='${owner}' and workspace_id<>'${w}');
      delete from auth.users where id='${owner}';
      select recorded_by from public.request_receipts where invoice_id='${a}';
      delete from public.workspaces where id='${w}';
      select count(*) from public.request_receipts where invoice_id='${a}'; rollback;`).slice(-2)).toEqual([owner, "0"]);
  });

  it("rejects non-dollar deposits and keeps only meaningful explanations from a finance writer", () => {
    const invalid = ["\t", "\n", "\u00a0\ufeff\u3000", {}, false];
    const short = (note: unknown) => deposit("980", { disallowed: "20", note, reference: "first" });
    expect(trial(`update public.billing_invoice_records set currency_code='CAD' where id='${b}';
      update public.workspace_members set role='admin' where workspace_id='${w}' and user_id='${viewer}';
      ${approve} set local role authenticated; ${login(viewer)}
      ${refuses(save([deposit("1")], b))}
      ${invalid.map(value => refuses(save([short(value)]))).join("\n")}
      ${save([short("\tIneligible expense\n")])}
      ${invalid.map(reason => refuses(correct([update("1000", "first", { reason })]))).join("\n")}
      ${correct([update("1000", "first", { reason: "\u00a0Appeal accepted\t" })])}
      select original.note, correction.reason from public.request_receipts original
        join public.request_receipts correction on correction.corrects=original.id
        where original.invoice_id='${a}';`)).toBe("Ineligible expense|Appeal accepted");
  });

  it("returns a complete history through a single RLS-protected field beyond the API row cap", () => {
    const result = trial(`${approve}
      insert into public.request_receipts(id,invoice_id,line,kind,day,amount,reference,request_id,request_hash,recorded_by,corrects,reason)
      select md5('${a}'||n)::uuid,'${a}',1,'payment','2025-01-02',400,case when n=1000 then 'first' end,gen_random_uuid(),'fixture','${owner}',
        case when n>1 then md5('${a}'||(n-1))::uuid end,'Statement' from generate_series(1,1000) n;
      set local role authenticated;
      ${correct([update("980", "first", { reference: "Shared", disallowed: "20", note: "Excluded", reason: "Corrected total" })])}
      ${login(viewer)}
      select i.request_receipt_history as history into temporary table visible from public.billing_invoice_records i where id='${a}';
      ${login(stranger)}
      do $$ begin
        if public.request_receipt_history(jsonb_populate_record(null::public.billing_invoice_records,
          '{"id":"${a}"}')) is distinct from '[]'::jsonb then raise exception 'Receipt leaked'; end if;
      end $$;
      reset role;
      select jsonb_array_length(history), row->>'amount', row->>'disallowed', row->>'reference', t.paid, t.disallowed
        from visible, lateral jsonb_array_elements(history) row, public.request_receipt_totals('${a}') t
        where row->>'reason'='Corrected total';`);
    expect(result).toBe("1001|980.00|20.00|Shared|980.00|20.00");
  });

  const revision = `(select current_handoff_revision_id from public.funding_awards where id='${award}')`;
  const coverage = `select public.managed_award_closeout('${owner}','${award}',${revision},'earned_coverage',null);`;

  function applyTerms() {
    const terms = awardTermsFixture();
    terms.noticeSourceId = terms.sources[0].id = document;
    terms.ceiling = "1000.00";
    return `
        INSERT INTO storage.buckets(id,name) VALUES ('kb-documents','kb-documents') ON CONFLICT (id) DO NOTHING;
        INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('kb-documents','${w}/${document}/notice.pdf','{"size":5}');
        INSERT INTO public.kb_documents(id,workspace_id,title,source_kind,content_type,byte_size,checksum,storage_ref,status)
          VALUES('${document}','${w}','Synthetic notice identity','uploaded_pdf','application/pdf',5,repeat('a',64),
            'storage://kb-documents/${w}/${document}/notice.pdf','stored');
        SET LOCAL ROLE service_role;
        DO $setup$ DECLARE preview jsonb; receipt jsonb; BEGIN
          preview:=public.award_handoff_command('${owner}','${award}','preview',jsonb_build_object(
            'requestKey',gen_random_uuid(),'opportunityId','${opportunity}','terms','${JSON.stringify(terms)}'::jsonb));
          receipt:=public.award_handoff_command('${owner}','${award}','apply',preview->'reviewed',preview->>'reviewHash',
            (SELECT jsonb_agg(jsonb_build_object('id',s->>'id','checksum',s->>'checksum','byteSize',s->'byteSize','objectIdentity',s->'objectIdentity'))
              FROM jsonb_array_elements(preview->'reviewed'->'state'->'sources') s));
        END $setup$;`;
  }

  it.each(["approved_for_payment", "paid"])("preserves currency on first managed binding of a request with status %s", status => {
    const edit = (fields: string) => `update public.billing_invoice_records set ${fields} where id='${a}';`;
    const bind = edit(`funding_award_id='${award}', award_handoff_revision_id=${revision}, currency_code='USD'`);
    for (const currency of ["CAD", "USD", null]) {
      const conflict = currency === "CAD";
      const closes = !conflict && status === "paid";
      const beforeBinding = currency ? "currency_code=null" : "currency_code='USD'";
      expect(trial(`${createAward}
        ${edit(`currency_code=${currency ? `'${currency}'` : "null"}, retention_amount=0, net_amount=amount`)}
        ${edit("status='approved_for_payment'")}
        ${status === "paid" ? manual : ""}
        ${applyTerms()}
        set local role authenticated;
        ${refuses(edit("status='draft', paid_date=null"), "23514")}
        -- Reject changing or clearing the original currency in a separate update, too.
        ${refuses(edit(beforeBinding), "23514")}
        ${conflict ? refuses(edit("currency_code='USD'"), "23514") + refuses(bind, "23514") : bind}
        set local role service_role;
        ${closes ? coverage : refuses(coverage)}
        select i.status, i.paid_date, i.currency_code, i.net_amount,
          i.funding_award_id, i.award_handoff_revision_id=f.current_handoff_revision_id,
          f.spending_status, c.basis->>'currency', c.basis->>'paid', c.basis->'invoices'->0->>'id'
        from public.billing_invoice_records i cross join public.funding_awards f
        left join public.funding_award_closure_receipts c on c.award_id=f.id
        where i.id='${a}' and f.id='${award}';`))
        .toBe([
          status, status === "paid" ? "2025-01-02" : "", conflict ? "CAD" : "USD", "1000.00",
          conflict ? "" : award, conflict ? "" : "t",
          closes ? "fully_spent" : "active", closes ? "USD" : "", closes ? "1000.00" : "", closes ? a : "",
        ].join("|"));
    }
  });

  it.each(["partial", "short", "withdraw", "retention"] as const)("keeps a %s deposit unbound when the award later gains conditions", kind => {
    const received = kind === "short" ? "980" : "400";
    const details = { disallowed: kind === "short" ? "20" : "0", note: "Excluded costs" };
    const bind = `update public.billing_invoice_records set award_handoff_revision_id=${revision} where id='${a}';`;
    const correction = correct([update(received, "first", { ...details, reference: "revised" })]);
    const withdraw = correct([{ corrects: "first", withdrawn: true, reason: "Wrong request" }]);
    const finish = kind === "withdraw"
      ? `${withdraw} update public.billing_invoice_records set status='rejected', rejection_reason='Rejected' where id='${a}';`
      : kind === "short" ? correction
      : kind === "partial" ? save([deposit("600")])
      : `${save([deposit("500")])} ${save([deposit("100", {kind:"retention"})])}`;
    expect(trial(`${link}
        update public.billing_invoice_records set currency_code='USD', retention_amount=${kind === "retention" ? 100 : 0},
          net_amount=${kind === "retention" ? 900 : 1000} where id='${a}';
        update public.billing_invoice_records set status='approved_for_payment' where id='${a}';
        ${save([deposit(received, { ...details, reference: "first" })])}
        update public.billing_invoice_records set funding_award_id='${award}', retention_amount=0, net_amount=amount,
          currency_code=null where id='${b}';
        ${applyTerms()}
      ${refuses(bind, "23514")} ${refuses(coverage)}
      set local role authenticated;
      update public.billing_invoice_records set status='approved_for_payment' where id='${b}';
      ${refuses(save([deposit("50")], b))}
      -- With no deposits, first binding to the verified current terms still sets the currency.
      update public.billing_invoice_records set award_handoff_revision_id=${revision}, currency_code='USD' where id='${b}';
      update public.billing_invoice_records set status='rejected', rejection_reason='Duplicate work' where id='${b}';
      ${login(viewer)} ${refuses(correction, "PT404")}
      ${login(owner)} ${finish}
      update public.billing_invoice_records set notes='Checked' where id='${a}';
      set local role service_role;
      ${refuses(bind, "23514")} ${refuses(coverage)}
      select exists (select from public.billing_invoice_records where id='${b}' and award_handoff_revision_id=${revision}
          and currency_code='USD'), i.award_handoff_revision_id is null, i.status, t.paid, t.disallowed, t.released,
        jsonb_array_length(i.request_receipt_history), i.notes
        from public.billing_invoice_records i, lateral public.request_receipt_totals(i.id) t where i.id='${a}';`))
      .toBe("t|t|" + ({
        partial: "paid|1000.00|0.00|0|2", short: "paid|980.00|20.00|0|2",
        withdraw: "rejected|0|0|0|2", retention: "paid|900.00|0.00|100.00|3",
      })[kind] + "|Checked");
  });

  it.each(["CAD", "USD", "ZZZ", null])("checks ordinary award currency %s under lock for both financial bases", currency => {
    for (const paid of [1000, 980]) {
      const event = paid === 1000 ? "earned_coverage" : "reconciled_with_balance";
      const reviewed = command(event, paid);
      expect(trial(`${link}
        update public.billing_invoice_records set currency_code='USD' where id='${a}';
        ${approve} ${save([deposit(String(paid), { disallowed: String(1000-paid), note: "Statement" })])}
        update public.funding_awards set currency_code=${currency ? `'${currency}'` : "null"} where id='${award}';
        set local role service_role; ${currency ? refuses(reviewed) : reviewed}
        select spending_status, currency_code, (select count(*) from public.project_milestones where funding_award_id='${award}'),
          (select paid from public.request_receipt_totals('${a}')) from public.funding_awards where id='${award}';`))
        .toBe(`${currency ? `active|${currency}|0` : "fully_spent||1"}|${paid}.00`);
    }
  });

  it("keeps imported and reopened records separate from ordinary award currency comparisons without claims", () => {
    const call = `public.funding_award_closeout_command('${owner}','${award}',`;
    expect(run(`begin; ${setup} ${link}
      update public.billing_invoice_records set funding_award_id=null where id='${a}';
      update public.funding_awards set currency_code='CAD' where id='${award}';
      set local role service_role;
      ${refuses(`select ${call}'reconciled_with_balance','Release',current_date);`)}
      select ${call}'recorded_on_import','Imported',current_date)->'paid';
      select ${call}'reopen','Check currency',current_date,'active')->'paid';
      select spending_status, currency_code from public.funding_awards where id='${award}';
      rollback;`).slice(-3)).toEqual(["null", "null", "active|CAD"]);
  });

  it.each(["request", "claim", "award", "ordinary"])("locks the currency decision before recording an excess for %s", side => {
    const submit = (review: boolean) => `update public.billing_invoice_records set status='submitted'${review
      ? `, over_ceiling_input='{"awardId":"${award}","requestId":"${b}","gross":40,"ceiling":1000,"claimedAfter":1020,"note":"Reviewed amendment"}'`
      : ""} where id='${b}';`;
    const expectHint = (review: boolean, hint: string) => `do $$ declare actual text; begin
      ${submit(review)} raise exception 'Expected a refusal';
      exception when check_violation then get stacked diagnostics actual = pg_exception_hint;
      if actual is distinct from '${hint}' then raise; end if; end $$;`;
    const ordinary = side === "ordinary";
    expect(trial(`${link}
      ${side === "claim" ? `update public.funding_awards set awarded_amount=0 where id='${award}';` : ""}
      update public.billing_invoice_records set amount=980, currency_code='${side === "claim" ? "CAD" : "USD"}',
        status='approved_for_payment' where id='${a}';
      update public.billing_invoice_records set amount=40, funding_award_id='${award}',
        currency_code=${side === "request" ? "'CAD'" : "null"} where id='${b}';
      ${side === "claim" ? `update public.funding_awards set awarded_amount=1000 where id='${award}';` : ""}
      ${side === "award" ? `update public.funding_awards set currency_code='USD' where id='${award}';` : ""}
      ${ordinary ? expectHint(false, "over_award_ceiling") + submit(true)
        : expectHint(false, "incompatible_claim_currency") + expectHint(true, "incompatible_claim_currency")}
      select status, over_ceiling_note, jsonb_array_length(over_ceiling_history)
        from public.billing_invoice_records where id='${b}';`))
      .toBe(ordinary ? "submitted|Reviewed amendment|1" : "draft||0");
  });

  it.each(["USD", "CAD", null] as const)("checks comparable paid coverage with %s and a denied amount", currency => {
    const check = currency === "CAD" ? refuses(close) : close;
    const relabel = (code: string) => refuses(
      `update public.billing_invoice_records set currency_code=${code} where id='${b}';`, "23514");
    const protect = currency === "CAD" ? relabel("'USD'") + relabel("null") : relabel("'CAD'");
    expect(trial(`${link}
      update public.billing_invoice_records set amount=980, currency_code='USD', status='approved_for_payment' where id='${a}';
      ${save([deposit("960", { disallowed: "20", note: "Excluded costs" })])}
      update public.billing_invoice_records set amount=40, currency_code=${currency ? `'${currency}'` : "null"},
        funding_award_id='${award}' where id='${b}';
      ${currency === "CAD" ? `
        -- A historical claim made before a ceiling was recorded remains settleable.
        update public.funding_awards set awarded_amount=0 where id='${award}';
        update public.billing_invoice_records set status='approved_for_payment' where id='${b}';
        update public.funding_awards set awarded_amount=1000 where id='${award}';` : `
        update public.billing_invoice_records set status='approved_for_payment',
          over_ceiling_input='{"awardId":"${award}","requestId":"${b}","gross":40,"ceiling":1000,"claimedAfter":1020,"note":"Reviewed amendment"}'
          where id='${b}';`}
      set local role authenticated;
      ${protect}
      update public.billing_invoice_records set status='paid', paid_date='2025-01-02' where id='${b}';
      ${protect}
      set local role service_role; ${check}
      set local role authenticated;
      ${protect}
      update public.billing_invoice_records set notes='Checked' where id='${b}';
      select i.id, i.status, i.currency_code, i.paid_date, i.notes, f.spending_status
        from public.billing_invoice_records i join public.funding_awards f on f.id=i.funding_award_id
        where i.id='${b}' and f.id='${award}';`))
      .toBe(`${b}|paid|${currency ?? ""}|2025-01-02|Checked|${currency === "CAD" ? "active" : "fully_spent"}`);
  });

  it.each([null, "Pacific/Kiritimati", "America/Los_Angeles"] as const)("checks both settlement and correction on the %s reimbursement calendar", zone => {
    const day = `(clock_timestamp() at time zone '${zone ?? "UTC"}')::date`;
    const dated = (sql: string, offset: number) => sql.replace("2025-01-02", `'||(${day}+${offset})::text||'`)
      .replace(",'{", ",('{").replace("}');", "}')::jsonb);");
    const settle = save([deposit("1000", { reference: "first" })]);
    const change = correct([update("1000", "first")]);
    expect(trial(`update public.workspaces set time_zone=${zone ? `'${zone}'` : "null"}, home_country_code='US' where id='${w}';
      ${approve} set local role authenticated;
      ${settle} ${refuses(dated(change, 1))} ${dated(change, 0)}
      ${refuses(dated(save([deposit("1000")], b), 1))}
      select paid_date=${day}, jsonb_array_length(i.request_receipt_history)
        from public.billing_invoice_records i where id='${a}';`)).toBe("t|2");
  });

  it.each(["deposit", "closeout"])("serializes overlapping writes for %s", async action => {
    const closing = action === "closeout";
    const initial = save([deposit("980", { disallowed: "20", note: "Excluded", reference: "first" })]);
    run(`begin; ${setup} ${closing ? link : ""} ${approve} ${closing ? initial : ""} commit;`);
    const stamp = run(`select ${seen(a)};`)[0];
    const first = closing ? correct([update("950", "first", { disallowed: "50", note: "Correction" })]) : payment;
    const reviewed = command("reconciled_with_balance", 980);
    const second = closing ? reviewed : save([deposit("300")], a, randomUUID(), `'${stamp}'`);
    try {
      const blocker = spawn("docker", args);
      let error = "";
      blocker.stderr.on("data", chunk => { error += chunk; });
      const done = new Promise<number | null>(resolve => blocker.on("close", resolve));
      const ready = new Promise<void>((resolve, reject) => {
        blocker.stdout.on("data", data => { if (String(data).includes("ready")) resolve(); });
        void done.then(() => reject(new Error(error || "No lock acquired")));
      });
      blocker.stdin.end(`begin; ${login(owner)} ${first} select 'ready';
        do $$ declare deadline timestamptz:=clock_timestamp()+interval '8 seconds'; begin
          loop
            exit when exists(select from pg_stat_activity where application_name='${key}'
              and pg_backend_pid()=any(pg_blocking_pids(pid)));
            if clock_timestamp()>deadline then raise exception 'No lock wait'; end if;
            perform pg_stat_clear_snapshot(); perform pg_sleep(0.02);
          end loop;
        end $$; commit;`);
      await ready;
      const result = run(`begin; set local application_name='${key}'; ${login(owner)}
        create function pg_temp.compete() returns text language plpgsql as $$
          begin ${second.replace("select public.", "perform public.")}
            return 'Unexpected success'; exception when sqlstate 'PT409' then return sqlerrm; end $$;
        ${closing ? "set local role service_role;" : ""}
        select pg_temp.compete(); commit;
        select sum(amount) from public.request_receipts where invoice_id='${a}';`);
      expect(await done, error).toBe(0);
      expect(result[0]).toContain("changed since");
      if (closing) {
        expect(run(`select spending_status, (select count(*) from public.project_milestones where funding_award_id='${award}')
          from public.funding_awards where id='${award}';`)).toEqual(["active|0"]);
        expect(run(`begin; set local role authenticated; ${refuses(reviewed, "42501")}
          set local role service_role;
          ${refuses(reviewed.replace(owner, viewer), "42501")}
          ${refuses(command("reconciled_with_balance", 950, 999), "PT409")}
          ${command("reconciled_with_balance", 950)}
          select closure_released_amount from public.funding_awards where id='${award}'; rollback;`).at(-1)).toBe("50.00");
        return;
      }
      expect(result[1]).toBe("400.00");
    } finally {
      run(`delete from public.workspaces where id in (select workspace_id from public.workspace_members where user_id in ('${owner}','${viewer}','${stranger}'));
        delete from auth.users where id in ('${owner}','${viewer}','${stranger}');`);
    }
  }, 60000);
});
