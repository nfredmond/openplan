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
const link = `insert into public.funding_opportunities(id,workspace_id,project_id,title,pursuit_kind)
    values ('${opportunity}','${w}','${p}','Synthetic','grant');
  insert into public.funding_awards(id,workspace_id,project_id,funding_opportunity_id,title,awarded_amount,spending_status)
    values ('${award}','${w}','${p}','${opportunity}','Synthetic',1000,'active');
  update public.billing_invoice_records set funding_award_id='${award}' where id='${a}';`;
const close = `select public.funding_award_closeout_command('${owner}','${award}','earned_coverage',null,current_date);`;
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
  const trial = (sql: string) => run(`begin; ${setup} ${sql} rollback;`).at(-1)!;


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
      set local role service_role; ${refuses(close)}
      select status,amount,paid,disallowed from public.billing_invoice_records i,
        lateral public.request_receipt_totals(i.id) where i.id='${a}';`)).toBe("paid|1000.00|980.00|20.00");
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
      ${approve} ${refuses(release)} ${save([deposit("900")])} ${refuses(close)}
      ${refuses(save([deposit("1", {kind:"retention",day:"2025-01-01"})]))}
      ${refuses(save([deposit("100.01", {kind:"retention"})]))}
      ${release} set local role service_role; ${close} reset role;
      ${refuses(save([deposit("1")]))}
      select closure_basis from public.funding_awards where id='${award}';`)).toBe("earned_coverage");
  });

  it("keeps viewer access read-only and refuses outsiders, removed members, signed-out users and direct changes", () => {
    const denied = refuses(payment, "PT404");
    const count = `select count(*) from public.request_receipts where invoice_id='${a}';`;
    expect(run(`begin; ${setup} ${approve} ${payment} set local role authenticated;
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

  it("can apply award conditions after recording a deposit", () => {
    const terms = awardTermsFixture();
    terms.noticeSourceId = terms.sources[0].id = document;
    terms.ceiling = "1000.00";
    expect(trial(`${link} ${approve} ${payment}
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
        END $setup$;
      select current_handoff_revision_id is not null from public.funding_awards where id='${award}';`)).toBe("t");
  });

  it("serializes two windows with the same timestamp", async () => {
    run(`begin; ${setup} ${approve} commit;`);
    const stamp = run(`select ${seen(a)};`)[0];
    const second = save([deposit("300")], a, randomUUID(), `'${stamp}'`);
    try {
      const blocker = spawn("docker", args);
      let error = "";
      blocker.stderr.on("data", chunk => { error += chunk; });
      const done = new Promise<number | null>(resolve => blocker.on("close", resolve));
      const ready = new Promise<void>((resolve, reject) => {
        blocker.stdout.on("data", data => { if (String(data).includes("ready")) resolve(); });
        void done.then(() => reject(new Error(error || "No lock acquired")));
      });
      blocker.stdin.end(`begin; ${login(owner)} ${payment} select 'ready';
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
          begin ${second.replace("select public.record_request_receipts", "perform public.record_request_receipts")}
            return 'Unexpected success'; exception when others then return sqlerrm; end $$;
        select pg_temp.compete(); commit;
        select sum(amount) from public.request_receipts where invoice_id='${a}';`);
      expect(await done, error).toBe(0);
      expect(result[0]).toContain("changed since");
      expect(result[1]).toBe("400.00");
    } finally {
      run(`delete from public.workspaces where id in (select workspace_id from public.workspace_members where user_id in ('${owner}','${viewer}','${stranger}'));
        delete from auth.users where id in ('${owner}','${viewer}','${stranger}');`);
    }
  }, 60000);
});
