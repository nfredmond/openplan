import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

const [w, owner, viewer, stranger, p, other, cost, a, b, c, award, task, client, engagement, key] =
  Array.from({ length: 15 }, () => randomUUID());
const login = (user: string) => `set local "request.jwt.claim.sub" = '${user}';`;
const setup = `
  insert into auth.users(id,email) select id::uuid,id||'@example.test' from unnest(array['${owner}','${viewer}','${stranger}']) id;
  insert into public.workspaces(id,name,slug) values ('${w}','Synthetic','${w}'),('${stranger}','Other','${stranger}');
  insert into public.workspace_members(workspace_id,user_id,role) values
    ('${w}','${owner}','owner'),('${w}','${viewer}','viewer'),('${stranger}','${stranger}','owner');
  insert into public.projects(id,workspace_id,name) values ('${p}','${w}','Synthetic'),('${other}','${w}','Other');
  insert into public.project_deliverables(id,project_id,title) values ('${task}','${p}','Survey');
  insert into public.project_spend_entries(id,project_id,deliverable_id,amount,description)
    values ('${cost}','${p}','${task}',100,'Survey');
  insert into public.billing_invoice_records(id,workspace_id,project_id,invoice_number,amount) values
    ('${a}','${w}','${p}','A',100),('${b}','${w}','${p}','B',100),('${c}','${w}','${p}','C',100);
  ${login(owner)}`;
const seen = (id: string) => `(select updated_at from public.billing_invoice_records where id='${id}')`;
const save = (id: string, amount: string, request = randomUUID() as string, stamp = seen(id)) =>
  `select public.set_request_costs('${id}',${stamp},'${request}','{"lines":[{"spendEntryId":"${cost}","amount":"${amount}"}]}');`;
const read = `select public.read_request_costs(array['${a}'::uuid],true);`;
const reduce = `update public.project_spend_entries set amount=80 where id='${cost}';`;
function refuses(sql: string, code = "22023") {
  return `do $$ begin ${sql.replace("select public.set_request_costs", "perform public.set_request_costs")}
    raise exception 'Expected a refusal'; exception when sqlstate '${code}' then null; end $$;`;
}

(LIVE_RLS ? describe : describe.skip)("costs on reimbursement requests", () => {
  let args: string[];
  beforeAll(() => {
    const container = resolveLocalDbContainer();
    args = ["exec", "-i", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  });
  function run(input: string) {
    return execFileSync("docker", args, { input, encoding: "utf8", timeout: 45000 }).trim().split(/\r?\n/);
  }
  const trial = (sql: string) => run(`begin; ${setup} ${sql} rollback;`).at(-1)!;

  it("splits an unawarded cost exactly, refuses another cent, protects both amounts and allows clerical edits", () => {
    expect(trial(`set local role authenticated; ${save(a, "60", key)} ${save(b, "40")}
      ${refuses(save(c, "0.01"))}
      ${refuses(save(a, "60.01"))}
      ${refuses(reduce, "23514")}
      ${refuses(`delete from public.project_spend_entries where id='${cost}';`, "23514")}
      ${refuses(`update public.billing_invoice_records set amount=59.99 where id='${a}';`, "23514")}
      ${refuses(`update public.billing_invoice_records set project_id='${other}' where id='${a}';`, "23514")}
      update public.project_spend_entries set vendor_label='Updated' where id='${cost}';
      update public.billing_invoice_records set notes='Checked' where id='${a}';
      reset role; delete from public.project_deliverables where id='${task}';
      select sum(l.amount),max(s.vendor_label),count(s.deliverable_id) from public.request_cost_links l
        join public.project_spend_entries s on s.id=l.spend_entry_id;`)).toBe("100.00|Updated|0");
  });

  it("refuses a stale page, duplicate cost, wrong project and excess request, but replays an identical lost save", () => {
    const first = save(a, "60", key);
    expect(trial(`${first} ${save(a, "60", key, "'2000-01-01'")}
      ${refuses(save(a, "50", key), "PT409")}
      ${refuses(save(a, "50", randomUUID(), "'2000-01-01'"), "PT409")}
      ${refuses(save(a, "10").replace('"10"', "10"))}
      ${refuses(save(a, "1.001"))} ${refuses(save(a, "0"))}
      ${refuses(first.replace(key, randomUUID()).replace("]}", `,{"spendEntryId":"${cost.toUpperCase()}","amount":"1"}]}`))}
      update public.billing_invoice_records set project_id='${other}' where id='${b}';
      ${refuses(save(b, "1"))}
      update public.billing_invoice_records set amount=10 where id='${c}';
      ${refuses(save(c, "10.01"))}
      update public.billing_invoice_records set status='internal_review' where id='${a}';
      ${save(a, "50")}
      select count(*),sum(amount) from public.request_cost_links;`)).toBe("2|50.00");
  });

  it("rejects, releases once, retains the claimed snapshot and reuses the balance", () => {
    const release = `select public.set_request_costs('${a}',${seen(a)},'${key}','{"release":"Returned by funder"}');`;
    expect(trial(`${save(a, "100")} ${refuses(release)}
      update public.billing_invoice_records set status='submitted' where id='${a}';
      ${refuses(save(a, "90"))}
      update public.billing_invoice_records set status='rejected',rejection_reason='Ineligible' where id='${a}';
      ${refuses(save(b, "1"))} ${release} ${release} ${save(b, "100")}
      select sum(amount),sum(amount) filter(where kind='link'),max(reason) from public.request_cost_links
        where invoice_id='${a}';`)).toBe("0.00|100.00|Returned by funder");
  });

  it("retains who explained the ceiling and preserves the paid snapshot after a cost correction", () => {
    const result = JSON.parse(trial(`insert into public.funding_awards(id,workspace_id,project_id,title,awarded_amount)
        values ('${award}','${w}','${p}','Test',50);
      update public.billing_invoice_records set funding_award_id='${award}' where id='${a}';
      ${save(a, "100")}
      update public.billing_invoice_records set status='submitted',
        over_ceiling_input='{"awardId":"${award}","requestId":"${a}","gross":100,"ceiling":50,"claimedAfter":100,"note":"Reviewed"}'
        where id='${a}';
      update public.billing_invoice_records set status='approved_for_payment' where id='${a}';
      update public.billing_invoice_records set status='paid',paid_date='2025-01-01' where id='${a}';
      ${reduce}
      select jsonb_build_array(over_ceiling_history->0->>'actorId',public.read_request_costs(array[id],true)->0)
        from public.billing_invoice_records where id='${a}';`));
    expect(result).toMatchObject([owner, { history: [{ cost: "100.00" }], costs: [{ amount: "80.00", held: "100.00" }] }]);
  });

  it("keeps viewer history read-only and refuses other workspaces, removed members and signed-out callers", () => {
    const denied = refuses(save(a, "90"), "PT404");
    const direct = `select count(*) from public.request_cost_links where invoice_id='${a}';`;
    const lines = run(`begin; ${setup} ${save(a, "50")}
      set local role authenticated; ${login(viewer)} ${denied} ${direct} ${read}
      ${refuses("delete from public.request_cost_links;", "42501")}
      ${login(stranger)} ${denied} ${direct} ${read}
      reset role; delete from public.workspace_members where workspace_id='${w}' and user_id='${viewer}';
      set local role authenticated; ${login(viewer)} ${denied} ${direct} ${read}
      ${login("")} ${denied} ${direct} ${read}
      set local role anon; ${refuses(save(a, "1"), "42501")}
      rollback;`);
    expect(lines.at(-8)).toBe("1");
    expect(JSON.parse(lines.at(-7)!)[0]).toMatchObject({ canEdit: false, history: [{ amount: "50.00" }] });
    expect(lines.slice(-6)).toEqual(["0", "[]", "0", "[]", "0", "[]"]);
  });

  it("allows the same cost on a contract and marks it in the picker", () => {
    const result = trial(`insert into public.invoicing_clients(id,workspace_id,name) values ('${client}','${w}','Synthetic');
      insert into public.invoicing_engagements(id,workspace_id,client_id,project_id,title)
        values ('${engagement}','${w}','${client}','${p}','Synthetic');
      insert into public.contract_actual_versions(entry_id,engagement_id,workspace_id,version,source_key,command,allocations,created_by,spend_entry_id)
        values(gen_random_uuid(),'${engagement}','${w}',1,'expense:${cost}','{}','[]','${owner}','${cost}');
      set local role authenticated; ${save(a, "20")} ${read}`);
    expect(JSON.parse(result)[0].costs[0].contract).toBe(true);
  });

  // Work program claims are checked in work-program-reimbursement-rls, through the real packet review.
  it("says why a cost or an open request cannot be used", () => {
    const first = `public.read_request_costs(array['${b}'::uuid],true)->0`;
    const lines = run(`begin; ${setup}
      insert into public.project_spend_entries(id,project_id,description,amount) values ('${key}','${p}','Nothing spent',0);
      set local role authenticated; ${save(a, "60")}
      select ${first}#>>'{readOnly}', jsonb_path_query_array(${first}->'costs','$[*].unavailable');
      ${save(a, "100")}
      select x->>'id',x->>'unavailable' from jsonb_array_elements(${first}->'costs') x where x->>'unavailable'<>'' order by 2;
      select x->'unavailable' from jsonb_array_elements(public.read_request_costs(array['${a}'::uuid],true)#>'{0,costs}') x where x->>'id'='${cost}';
      ${login(viewer)} select ${first}->'readOnly',${first}->'costs';
      reset role; ${login(owner)}
      update public.billing_invoice_records set currency_code='CAD' where id='${b}'; select ${first}->>'readOnly',${first}->>'canEdit';
      update public.billing_invoice_records set currency_code=null,project_id=null where id='${b}'; select ${first}->>'readOnly',${first}->>'canEdit';
      update public.billing_invoice_records set status='submitted' where id='${b}'; select ${first}->'readOnly',${first}->>'canEdit';
      rollback;`).filter(line => !/^\d{4}-/.test(line));
    expect(JSON.parse(lines[0].slice(1)).sort()).toEqual([null, "zero"].sort());
    expect(lines.slice(1)).toEqual([`${cost}|claimed`, `${key}|zero`, "null", "null|[]", "currency|false", "project|false", "null|false"]);
  });

  it("keeps empty requests optional, refuses cross-workspace spending and cannot attach non-USD costs", () => {
    expect(trial(`update public.billing_invoice_records set status='submitted' where id='${a}';
      update public.billing_invoice_records set currency_code='CAD' where id='${b}';
      ${refuses(save(b, "10"))}
      insert into public.projects(id,workspace_id,name) values ('${key}','${stranger}','Different workspace');
      insert into public.project_spend_entries(id,project_id,description,amount) values ('${award}','${key}','Elsewhere',10);
      ${refuses(save(c, "1").replace(cost, award))}
      select count(*) from public.request_cost_links where invoice_id in ('${a}','${b}','${c}');`)).toBe("0");
  });

  it("copies the project and spending under new IDs without transferring a claim", () => {
    expect(trial(`${save(a, "60")}
      insert into public.projects(id,workspace_id,name) select '${key}',workspace_id,name from public.projects where id='${p}';
      insert into public.project_spend_entries(project_id,description,amount)
        select '${key}',description,amount from public.project_spend_entries where project_id='${p}';
      select count(*),count(l.id) from public.project_spend_entries s left join public.request_cost_links l
        on s.id=l.spend_entry_id where s.project_id='${key}';`)).toBe("1|0");
  });

  it("exports workspace links through their parent and preserves snapshots on project, award and account deletion", () => {
    const lines = run(`begin; ${setup} insert into public.funding_awards(id,workspace_id,project_id,title)
        values ('${award}','${w}','${p}','Test');
      update public.billing_invoice_records set funding_award_id='${award}' where id='${a}';
      ${save(a, "60")} set local role service_role;
      copy (select l.invoice_id,l.amount from public.request_cost_links l join public.billing_invoice_records i
        on i.id=l.invoice_id where i.workspace_id='${w}') to stdout;
      reset role;
      delete from public.funding_awards where id='${award}';
      delete from public.projects where id='${p}';
      ${refuses(`update public.billing_invoice_records set project_id='${other}' where id='${a}';`, "23514")}
      update public.workspace_members set role='owner' where workspace_id='${w}' and user_id='${viewer}';
      delete from public.workspaces where id in (select workspace_id from public.workspace_members where user_id='${owner}' and workspace_id<>'${w}');
      delete from auth.users where id='${owner}';
      select recorded_by,description from public.request_cost_links where invoice_id='${a}';
      delete from public.workspaces where id='${w}';
      select count(*) from public.request_cost_links where invoice_id='${a}'; rollback;`);
    expect(lines.slice(-3)).toEqual([`${a}\t60.00`, `${owner}|Survey`, "0"]);
  });

  // Two real transactions. The first owner will only commit after PostgreSQL
  // confirms that it is blocking the second. No timing-based race assumptions.
  it.each([
    ["competing claims", save(b, "40"), save(c, "40"), "left to claim", "100.00|100.00"],
    ["edit first", reduce, save(b, "40"), "left to claim", "80.00|60.00"],
    ["claim first", save(b, "40"), reduce, "This cost is on a reimbursement request", "100.00|100.00"],
  ])("serializes %s without deadlock", async (_, first, second, refusal, expected) => {
    run(`begin; ${setup} ${save(a, "60")} commit;`);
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
          begin ${second.replace("select public.set_request_costs", "perform public.set_request_costs")}
            return 'Unexpected success'; exception when others then return sqlerrm; end $$;
        select pg_temp.compete(); commit;
        select amount,(select sum(amount) from public.request_cost_links where spend_entry_id='${cost}')
          from public.project_spend_entries where id='${cost}';`);
      expect(await done, error).toBe(0);
      expect(result[0]).toContain(refusal);
      expect(result[1]).toBe(expected);
    } finally {
      run(`delete from public.workspaces where id in (select workspace_id from public.workspace_members where user_id in ('${owner}','${viewer}','${stranger}'));
        delete from auth.users where id in ('${owner}','${viewer}','${stranger}');`);
    }
  }, 60000);
});
