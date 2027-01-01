import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIVE_RLS } from "./local-supabase-env";
import { resolveLocalDbContainer } from "./helpers/live-catalog";

const migration = readFileSync(`${process.env.OPENPLAN_SUPABASE_WORKDIR || "."}/supabase/migrations/20261230000400_measure_retention_payments.sql`, "utf8");
const args = () => ["exec", "-i", resolveLocalDbContainer(), "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
function sql(input: string) {
  return execFileSync("docker", args(), { input, encoding: "utf8", timeout: 20000, stdio: "pipe" });
}
const [owner, admin, member, viewer, outsider, workspace, fund, period, recipient, claim, draft, other, request, halfCent] =
  Array.from({ length: 14 }, () => randomUUID());
const people = [owner, admin, member, viewer, outsider].map(id => `'${id}'`).join(",");
const fixture = `
  INSERT INTO auth.users(id,email) SELECT id::uuid,id||'@example.invalid' FROM unnest(ARRAY[${people}]) id;
  DELETE FROM public.workspaces WHERE id IN (SELECT workspace_id FROM public.workspace_members WHERE user_id IN (${people}) AND role='owner');
  INSERT INTO public.workspaces(id,name,slug) VALUES('${workspace}','Synthetic retention','${workspace}');
  INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
    ('${workspace}','${owner}','owner'),('${workspace}','${admin}','admin'),
    ('${workspace}','${member}','member'),('${workspace}','${viewer}','viewer');
  INSERT INTO public.programs(id,workspace_id,title,program_type,cycle_name)
    VALUES('${fund}','${workspace}','Synthetic retention','local_measure','FY25');
  INSERT INTO public.measure_funds(id,workspace_id,program_id,receipt_cadence,currency_code)
    VALUES('${fund}','${workspace}','${fund}','quarterly','USD');
  INSERT INTO public.measure_fund_periods(id,workspace_id,measure_fund_id,period_label,fiscal_year_label,period_start,period_end)
    VALUES('${period}','${workspace}','${fund}','Q1','FY25','2025-01-01','2025-03-31');
  INSERT INTO public.measure_recipients(id,workspace_id,measure_fund_id,name)
    VALUES('${recipient}','${workspace}','${fund}','Synthetic recipient');
  INSERT INTO public.measure_claims(id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,
    amount,retention_percent,status,submitted_on,decided_by,decided_at,paid_on)
    SELECT id::uuid,'${workspace}','${fund}','${recipient}','${period}','FY25','roads',
      CASE WHEN id='${halfCent}' THEN 1280.15 ELSE 1000 END,10,CASE WHEN id='${draft}' THEN 'draft' ELSE 'paid' END,'2025-02-01','${owner}',now(),'2025-02-02'
    FROM unnest(ARRAY['${claim}','${other}','${draft}','${halfCent}']) id;`;
const role = (id: string) => `RESET ROLE; SET LOCAL request.jwt.claim.sub = '${id}'; SET LOCAL ROLE authenticated;`;
const table = "public.measure_retention_payments";
const first = `(SELECT id FROM ${table} WHERE request_id='${request}')`;
const entry = (count: number, amount = "40", more = "", id = claim, key = randomUUID() as string) =>
  `public.record_measure_retention_payment('${id}','${key}',jsonb_build_object(
    'measureId','${fund}','workspaceId','${workspace}','expectedCount',${count},
    'expectedUpdatedAt',(SELECT updated_at FROM public.measure_claims WHERE id='${id}'),
    'day','2025-07-01','amount','${amount}','reference','Same' ${more}))`;
const save = entry(0, "40", "", claim, request);
const fail = (call: string, code: string, label: string) => `
  DO $$ BEGIN PERFORM ${call}; RAISE EXCEPTION '${label}'; EXCEPTION WHEN SQLSTATE '${code}' THEN NULL; END $$;`;
const check = (expr: string, label: string) =>
  `DO $$ BEGIN IF (${expr}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${label}'; END IF; END $$;`;

function probe(upgrade = "") {
  return sql(`BEGIN; SET LOCAL lock_timeout='2s'; ${fixture}
    CREATE TEMP TABLE before_claim AS SELECT * FROM public.measure_claims WHERE id='${claim}';
    ${upgrade}
    ${role(member)}${fail(save, "PT404", "member wrote")}
    ${role(viewer)}${fail(save, "PT404", "viewer wrote")}
    ${role(owner)}
    ${fail(entry(0, "40", "", draft), "22023", "unpaid")}
    ${fail(entry(0, "40", ",'day','2025-02-01'"), "22023", "early")}
    ${fail(entry(0, "40", ",'day','2999-01-01'"), "22023", "future")}
    ${fail(entry(0, "0"), "22023", "zero")}
    ${fail(entry(0, "4.003"), "22023", "precision")}
    ${fail(entry(0, "40", ",'amount',40"), "22023", "numeric")}
    ${fail(entry(0, "40", ",'withdrawn',true"), "22023", "no target")}
    ${fail(entry(0, "40", ",'measureId','other'"), "PT404", "wrong fund")}
    ${fail(entry(0, "40", ",'expectedUpdatedAt',now()"), "PT409", "stale claim")}
    SELECT ${save};
    ${check(`${save} = ${first}`, "duplicate")}
    ${fail(entry(0, "41", "", claim, request), "PT409", "changed retry")}
    ${fail(entry(0, "1"), "PT409", "stale history")}
    ${fail(entry(1, "61"), "22023", "cap")}
    ${fail(entry(1, "1", `,'corrects',${first}`), "22023", "reason")}
    ${fail(entry(0, "1", `,'corrects',${first},'reason','error'`, other), "22023", "foreign correction")}
    ${role(admin)}
    -- billing-invoice-records.test.ts pins the same half cent, 128.02 held, in the app.
    ${fail(entry(0, "128.03", "", halfCent), "22023", "half cent cap")}
    SELECT ${entry(0, "128.02", "", halfCent)};
    SELECT ${entry(0, "40", "", other)};
    SELECT ${entry(1, "99.99", `,'corrects',${first},'reason','fix'`)};
    ${fail(entry(2, "40", `,'corrects',${first},'reason','again'`), "PT409", "superseded")}
    SELECT ${entry(2, "0.01")};
    SELECT ${entry(3, "0", `,'corrects',(SELECT id FROM ${table} WHERE corrects=${first}),'withdrawn',true,'reason','undo'`)};
    ${fail(entry(4, "1", `,'corrects',(SELECT id FROM ${table} WHERE withdrawn),'reason','again'`), "PT409", "withdrawn")}
    SELECT ${entry(4, "99.99")};
    ${role(viewer)}
    ${check(`SELECT count(*)=5 AND count(*) FILTER (WHERE recorded_by='${owner}')=1 FROM ${table} WHERE claim_id='${claim}'`, "viewer history")}
    ${role(outsider)}
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE claim_id='${claim}')`, "leaked")}
    RESET ROLE;
    ${check(`NOT EXISTS(SELECT FROM unnest(ARRAY['authenticated','anon','service_role']) r
      WHERE has_table_privilege(r,'${table}','INSERT,UPDATE,DELETE,TRUNCATE'))`, "direct grants")}
    ${check(`NOT has_table_privilege('anon','${table}','SELECT') AND NOT EXISTS(
      SELECT FROM unnest(ARRAY['anon','service_role']) r WHERE has_function_privilege(r,
        'public.record_measure_retention_payment(uuid,uuid,jsonb)','EXECUTE'))`, "private access")}
    ${check(`NOT EXISTS(TABLE before_claim EXCEPT SELECT * FROM public.measure_claims)`, "changed claim")}
    DELETE FROM auth.users WHERE id='${admin}';
    ${check(`EXISTS(SELECT FROM ${table} WHERE recorded_by='${admin}')`, "lost attribution")}
    DELETE FROM public.measure_claims WHERE workspace_id='${workspace}';
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE workspace_id='${workspace}')`, "cascade")}
    DELETE FROM public.workspaces WHERE id='${workspace}';
    ROLLBACK;`);
}

(LIVE_RLS ? describe : describe.skip)("measure retention", () => {
  const otherFund = randomUUID();
  it.each([
    ["recipient fund", `measure_recipients SET measure_fund_id='${otherFund}' WHERE id='${recipient}'`],
    ["period fund", `measure_fund_periods SET measure_fund_id='${otherFund}' WHERE id='${period}'`],
    ["period year", `measure_fund_periods SET fiscal_year_label='FY26' WHERE id='${period}'`],
  ])("refuses a historical %s mismatch but still acknowledges the exact retry", (label, mismatch) => {
    sql(`BEGIN; ${fixture}
      INSERT INTO public.programs(id,workspace_id,title,program_type,cycle_name)
        VALUES('${otherFund}','${workspace}','Other measure','local_measure','FY25');
      INSERT INTO public.measure_funds(id,workspace_id,program_id,receipt_cadence,currency_code)
        VALUES('${otherFund}','${workspace}','${otherFund}','quarterly','USD');
      ${role(owner)} SELECT ${save};
      -- Seed a mismatch retained from before composite foreign keys were enforced.
      RESET ROLE; SET LOCAL session_replication_role=replica;
      UPDATE public.${mismatch};
      SET LOCAL session_replication_role=origin;
      ${role(owner)}
      ${check(`${save} = ${first}`, "lost retry")}
      ${fail(entry(0, "35", "", other), "23514", `accepted ${label} mismatch`)}
      ${fail(entry(1, "35", `,'corrects',${first},'reason','fix'`), "23514", "accepted correction")}
      ROLLBACK;`);
  });

  it("keeps claim custody, exact balances, retries, history and member reads", () => {
    expect(probe()).toBeTruthy();
  });
  it("installs over existing claims and catches a broken ceiling", () => {
    const replace = "DROP FUNCTION public.record_measure_retention_payment(uuid,uuid,jsonb); DROP TABLE public.measure_retention_payments;";
    expect(probe(replace + "-- harmless comment\n" + migration)).toBeTruthy();
    expect(() => probe(replace + migration.replace("IF total > held", "IF false"))).toThrow(/cap/);
  });
  it("saves while allocation replacement holds the period", async () => {
    sql(`BEGIN; ${fixture} COMMIT;`);
    const child = spawn("docker", args());
    const done = new Promise<void>((resolve, reject) => {
      let errors = "";
      child.stderr.on("data", data => { errors += data; });
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve() : reject(new Error(errors)));
    });
    try {
      child.stdin.write(`BEGIN; SET LOCAL idle_in_transaction_session_timeout='12s'; ${role(owner)}
        SELECT public.replace_measure_period_allocation('${fund}','${period}','[]','[]','[]');
        SELECT 'locked';\n`);
      await Promise.race([done.then(() => { throw new Error("No period lock"); }), new Promise<void>(resolve => {
        child.stdout.on("data", data => { if (String(data).includes("locked")) resolve(); });
      })]);
      expect(sql(`BEGIN; SET LOCAL lock_timeout='2s'; ${role(admin)} SELECT ${save}; ROLLBACK;`)).toMatch(/[0-9a-f-]{36}/);
    } finally {
      child.stdin.end("ROLLBACK;\n");
      try { await done; } finally {
        sql(`BEGIN; DELETE FROM public.measure_claims WHERE workspace_id='${workspace}';
          DELETE FROM public.workspaces WHERE id='${workspace}'; DELETE FROM auth.users WHERE id IN (${people}); COMMIT;`);
      }
    }
  }, 30000);
});
