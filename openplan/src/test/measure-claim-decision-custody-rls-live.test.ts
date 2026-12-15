import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIVE_RLS } from "./local-supabase-env";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { requireContractVerificationStack } from "./helpers/contract-verification-stack";

const migration = readFileSync("supabase/migrations/20261215000100_measure_claim_decision_custody.sql", "utf8");
const args = (container: string) => ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"];
function sql(container: string, statement: string) {
  return execFileSync("docker", args(container), { input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 25000 });
}
function target() {
  const container = resolveLocalDbContainer();
  requireContractVerificationStack(container);
  return container;
}
const ids = () => ({ workspace: randomUUID(), otherWorkspace: randomUUID(), fund: randomUUID(), otherFund: randomUUID(),
  period: randomUUID(), recipient: randomUUID(), otherRecipient: randomUUID(), claim: randomUUID(), doc: randomUUID(),
  foreignDoc: randomUUID(), link: randomUUID(), owner: randomUUID(), admin: randomUUID(), member: randomUUID(), viewer: randomUUID(), outsider: randomUUID() });
type Ids = ReturnType<typeof ids>;
function fixture(i: Ids) {
  return `
INSERT INTO auth.users(id,aud,role,email) VALUES ${[i.owner,i.admin,i.member,i.viewer,i.outsider].map(id => `('${id}','authenticated','authenticated','claim-${id}@example.invalid')`).join(",")};
INSERT INTO public.workspaces(id,name,slug) VALUES('${i.workspace}','SYNTHETIC claim custody','claim-${i.workspace}'),('${i.otherWorkspace}','SYNTHETIC other','claim-${i.otherWorkspace}');
INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
 ('${i.workspace}','${i.owner}','owner'),('${i.workspace}','${i.admin}','admin'),('${i.workspace}','${i.member}','member'),
 ('${i.workspace}','${i.viewer}','viewer'),('${i.otherWorkspace}','${i.outsider}','owner');
INSERT INTO public.programs(id,workspace_id,title,program_type,cycle_name) VALUES
 ('${i.fund}','${i.workspace}','SYNTHETIC claims','local_measure','FY26'),('${i.otherFund}','${i.workspace}','SYNTHETIC other claims','local_measure','FY26');
INSERT INTO public.measure_funds(id,workspace_id,program_id,receipt_cadence,currency_code) VALUES
 ('${i.fund}','${i.workspace}','${i.fund}','quarterly','USD'),('${i.otherFund}','${i.workspace}','${i.otherFund}','quarterly','USD');
INSERT INTO public.measure_fund_periods(id,workspace_id,measure_fund_id,period_label,fiscal_year_label,period_start,period_end)
 VALUES('${i.period}','${i.workspace}','${i.fund}','Q1','FY26','2026-01-01','2026-03-31');
INSERT INTO public.measure_recipients(id,workspace_id,measure_fund_id,name) VALUES
 ('${i.recipient}','${i.workspace}','${i.fund}','SYNTHETIC City'),('${i.otherRecipient}','${i.workspace}','${i.otherFund}','SYNTHETIC other City');
INSERT INTO public.kb_documents(id,workspace_id,title,source_kind) VALUES
 ('${i.doc}','${i.workspace}','SYNTHETIC invoice','pasted_text'),('${i.foreignDoc}','${i.otherWorkspace}','SYNTHETIC private invoice','pasted_text');
`;
}
function claim(i: Ids, extra = "", id = i.claim, fund = i.fund, recipient = i.recipient) {
  return `INSERT INTO public.measure_claims(id,workspace_id,measure_fund_id,recipient_id,period_id,fiscal_year_label,category_id,amount${extra ? "," + extra.split("|")[0] : ""})
 VALUES('${id}','${i.workspace}','${fund}','${recipient}','${i.period}','FY26','streets',100${extra ? "," + extra.split("|")[1] : ""})`;
}
const role = (actor: string) => `RESET ROLE; SELECT set_config('request.jwt.claim.sub','${actor}',true); SELECT set_config('request.jwt.claim.role','authenticated',true); SET LOCAL ROLE authenticated;`;
const helpers = `
CREATE FUNCTION pg_temp.assert_true(value boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION '%',label; END IF; END $$;
CREATE FUNCTION pg_temp.expect_error(statement text,expected text,label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN
 GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION '%: expected %, got % (%)',label,expected,actual,SQLERRM; END IF;
 RETURN; END; RAISE EXCEPTION '%',label; END $$;
`;
const refusal = (statement: string, code: string, label: string) => `SELECT pg_temp.expect_error($statement$${statement}$statement$,'${code}','${label}');`;
const assert = (expression: string, label: string) => `SELECT pg_temp.assert_true((${expression}),'${label}');`;

// Every catalog mutation below rolls back. The fixture intentionally uses real
// authenticated roles and RLS, not a service-role assertion of member behavior.
function probe(options: { historical?: "period" | "recipient" | "both" | "year"; historicalLink?: boolean; harmless?: boolean; mutation?: "documents" | "decision" | "parent" | "period-parent" | "reject-detach" | "year" } = {}) {
  const i = ids();
  const pre = `DROP TRIGGER measure_claim_document_custody ON public.measure_claim_documents;
DROP FUNCTION public.guard_measure_claim_document_custody();
DROP TRIGGER measure_claim_decision_custody ON public.measure_claims;
DROP FUNCTION public.guard_measure_claim_decision_custody();
ALTER TABLE public.measure_claims DROP CONSTRAINT measure_claims_period_fund_fk, DROP CONSTRAINT measure_claims_recipient_fund_fk;
ALTER TABLE public.measure_fund_periods DROP CONSTRAINT measure_period_claim_year_uniq;
ALTER TABLE public.measure_recipients DROP CONSTRAINT measure_recipient_fund_workspace_uniq;`;
  const historicalId = randomUUID();
  const wrongYear = (id: Ids["claim"], submitted = false) =>
    claim(i, submitted ? "status,submitted_on|'submitted','2026-02-01'" : "", id).replace("'FY26'", "'FY27'");
  const historical = options.historical === "year" ? `${wrongYear(historicalId)};` : options.historical ? `${claim(i, "", historicalId, options.historical === "recipient" ? i.fund : i.otherFund,
    options.historical === "both" ? i.recipient : i.otherRecipient)};` : "";
  const mutate = options.mutation === "documents" ? "DROP TRIGGER measure_claim_document_custody ON public.measure_claim_documents;"
    : options.mutation === "decision" ? "DROP TRIGGER measure_claim_decision_custody ON public.measure_claims;"
    : options.mutation === "parent" ? "ALTER TABLE public.measure_claims DROP CONSTRAINT measure_claims_recipient_fund_fk;"
    : options.mutation === "period-parent" ? "ALTER TABLE public.measure_claims DROP CONSTRAINT measure_claims_period_fund_fk;" : "";
  const update = (patch: string) => `UPDATE public.measure_claims SET ${patch} WHERE id='${i.claim}'`;
  const attach = (document = i.doc, id = i.link) => `INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id,document_role)
    VALUES('${id}','${i.workspace}','${i.claim}','${document}','invoice')`;
  const upgrade = options.mutation === "reject-detach"
    ? migration.replace("TG_OP='INSERT' AND NOT EXISTS (", "NOT EXISTS (")
    : options.mutation === "year"
      ? migration.replace("period_id, measure_fund_id, workspace_id, fiscal_year_label)", "period_id, measure_fund_id, workspace_id)")
          .replace("REFERENCES public.measure_fund_periods (id, measure_fund_id, workspace_id, fiscal_year_label)",
            "REFERENCES public.measure_fund_periods (id, measure_fund_id, workspace_id)")
      : migration;
  const legacyLink = options.historicalLink ? `
CREATE TEMP TABLE original_documents AS SELECT id,to_jsonb(d) AS payload FROM public.kb_documents d WHERE id IN ('${i.doc}','${i.foreignDoc}');
${role(i.member)}
${claim(i)};
${attach(i.foreignDoc)};
RESET ROLE;` : "";
  const detach = options.historicalLink ? `
${assert(`SELECT count(*)=1 FROM public.measure_claim_documents WHERE id='${i.link}' AND kb_document_id='${i.foreignDoc}'`, "Upgrade removed historic link")}
${refusal(update("status='submitted',submitted_on='2026-02-01'"), "23514", "Submitted historical foreign attachment")}
DELETE FROM public.measure_claim_documents WHERE id='${i.link}';
${assert(`SELECT count(*)=0 FROM public.measure_claim_documents WHERE id='${i.link}'`, "Writer could not unlink historical attachment")}
RESET ROLE;
${assert(`SELECT count(*)=2 FROM original_documents b JOIN public.kb_documents d ON d.id=b.id AND b.payload=to_jsonb(d)`, "Historical cleanup changed documents")}
${assert(`SELECT updated_at>(b.payload->>'updated_at')::timestamptz FROM public.measure_claims c JOIN claim_before b ON c.id=b.id WHERE c.id='${i.claim}'`, "Removing historical attachment did not advance version")}
${role(i.member)}
DELETE FROM public.measure_claims WHERE id='${i.claim}';` : "";
  const statement = `BEGIN; SET LOCAL statement_timeout='20s'; SET LOCAL lock_timeout='2s';
${helpers}${pre}${fixture(i)}${historical}${legacyLink}
CREATE TEMP TABLE claim_before AS SELECT id,to_jsonb(c) AS payload FROM public.measure_claims c WHERE workspace_id='${i.workspace}';
${options.harmless ? "-- Harmless SQL comment control.\n" : ""}${upgrade}
${assert(`NOT EXISTS (SELECT FROM claim_before b LEFT JOIN public.measure_claims c ON c.id=b.id WHERE b.payload IS DISTINCT FROM to_jsonb(c))`, "Upgrade changed historical claims")}
${assert(`SELECT convalidated=${options.historical && options.historical !== "recipient" ? "false" : "true"} FROM pg_constraint WHERE conname='measure_claims_period_fund_fk' AND conrelid='public.measure_claims'::regclass`, "Wrong historical validation state")}
${assert(`SELECT convalidated=${options.historical === "both" || options.historical === "recipient" ? "false" : "true"} FROM pg_constraint WHERE conname='measure_claims_recipient_fund_fk' AND conrelid='public.measure_claims'::regclass`, "Wrong historical recipient validation state")}
${mutate}
${role(i.member)}
${detach}
${options.historical ? refusal(`UPDATE public.measure_claims SET status='submitted',submitted_on='2026-02-01' WHERE id='${historicalId}'`, "23514", "Submitted an unresolved historical mismatch") : ""}
${refusal(claim(i, "status,submitted_on,decided_by,decided_at,paid_on|'paid','2026-01-01','"+i.member+"',now(),'2026-01-01'", randomUUID()), "23514", "Member inserted a paid claim")}
${refusal(claim(i, "created_by|'"+i.owner+"'", randomUUID()), "23514", "Member forged claim author")}
${refusal(claim(i, "", randomUUID(), i.fund, i.otherRecipient), "23503", "Cross-fund recipient accepted")}
${refusal(claim(i, "", randomUUID(), i.otherFund, i.otherRecipient), "23503", "Cross-fund period accepted")}
${refusal(wrongYear(randomUUID(), true), "23503", "Submitted claim accepted a different fiscal year")}
${refusal(wrongYear(randomUUID()), "23503", "Draft inserted in a different fiscal year")}
${claim(i)};
${refusal(update("fiscal_year_label='FY27'"), "23503", "Draft changed to a different fiscal year")}
RESET ROLE;
${refusal(`UPDATE public.measure_fund_periods SET fiscal_year_label='FY27' WHERE id='${i.period}'`, "23503", "Period changed under an existing claim")}
${role(i.member)}
${update("amount=120,description='SYNTHETIC corrected draft'")};
${assert(`SELECT amount=120 AND created_by='${i.member}' FROM public.measure_claims WHERE id='${i.claim}'`, "Draft edit or author failed")}
CREATE TEMP TABLE reviewed AS SELECT updated_at FROM public.measure_claims WHERE id='${i.claim}';
${refusal(attach(i.foreignDoc, randomUUID()), "23514", "Foreign workspace document accepted")}
${refusal(`INSERT INTO public.measure_claim_documents(workspace_id,claim_id,kb_document_id,attached_by) VALUES('${i.workspace}','${i.claim}','${i.doc}','${i.owner}')`, "23514", "Member forged attachment author")}
${attach()};
${assert(`SELECT c.updated_at>r.updated_at FROM public.measure_claims c CROSS JOIN reviewed r WHERE c.id='${i.claim}'`, "Attachment did not advance version")}
${assert(`SELECT attached_by='${i.member}' FROM public.measure_claim_documents WHERE id='${i.link}'`, "Attachment author missing")}
WITH stale AS (${update("status='submitted',submitted_on='2026-02-01'")} AND updated_at=(SELECT updated_at FROM reviewed) RETURNING id)
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM stale),'Stale draft submission succeeded');
DELETE FROM public.measure_claim_documents WHERE id='${i.link}';
${attach()};
${update("status='submitted',submitted_on='2026-02-01'")};
${refusal(`DELETE FROM public.measure_claim_documents WHERE id='${i.link}'`, "PT409", "Submitted backup detached")}
${refusal(attach(i.foreignDoc, randomUUID()), "PT409", "Submitted backup changed")}
${["amount=999", "recipient_id='"+i.otherRecipient+"'", "period_id='"+randomUUID()+"'", "description='rewritten'", "claim_reference='rewritten'", "submitted_on='2026-02-02'", "retention_amount=1", "category_id='other'", "fiscal_year_label='FY27'", "created_by='"+i.owner+"'", "measure_fund_id='"+i.otherFund+"'"].map(patch => refusal(update(patch), "23514", "Submitted request changed: " + patch.split("=")[0])).join("\n")}
${refusal(update("decision_note='forged'"), "23514", "Member changed decision fields")}
${["under_review", "approved", "denied"].map(status => refusal(update(`status='${status}',decided_by='${i.member}',decided_at=now(),denial_reason=${status === "denied" ? "'Ineligible'" : "NULL"}`), "42501", "Member made decision " + status)).join("\n")}
${refusal(update("status='paid',paid_on='2026-02-01'"), "23514", "Payment skipped approval")}
${refusal(update("status='draft'"), "23514", "Claim returned to draft")}
${role(i.viewer)}
WITH changed AS (${update("status='withdrawn'")} RETURNING id) SELECT pg_temp.assert_true((SELECT count(*)=0 FROM changed),'Viewer changed claim');
${role(i.outsider)}
${assert(`SELECT count(*)=0 FROM public.measure_claims WHERE id='${i.claim}'`, "Outsider read claim")}
${role(i.admin)}
${refusal(update(`status='approved',decided_by='${i.owner}',decided_at=now()`), "23514", "Admin forged decision author")}
${update("status='under_review',decision_note='SYNTHETIC evidence checked'")};
${assert(`SELECT decided_by='${i.admin}' AND decided_at IS NOT NULL FROM public.measure_claims WHERE id='${i.claim}'`, "Review attribution failed")}
${update("status='approved'")};
${refusal(update("decision_note='rewritten approval'"), "23514", "Approved decision was rewritten")}
${role(i.member)}
${refusal(update("status='paid',paid_on='2026-02-01'"), "42501", "Member recorded payment")}
${role(i.owner)}
${refusal(update("status='paid'"), "23514", "Payment without date succeeded")}
${update("status='paid',paid_on='2026-02-01',payment_reference='SYNTHETIC check'")};
${assert(`SELECT status='paid' AND decided_by='${i.owner}' AND decision_note='SYNTHETIC evidence checked' FROM public.measure_claims WHERE id='${i.claim}'`, "Approved payment lost author or evidence note")}
${refusal(update("status='approved'"), "23514", "Paid claim reopened")}
${refusal(update("amount=999"), "23514", "Owner rewrote paid amount")}
${refusal(update("paid_on='2026-02-02'"), "23514", "Payment was rewritten")}
RESET ROLE;
-- The ordinary submitted and withdrawal paths also work without decision fields.
${role(i.member)}
${claim(i,"status,submitted_on|'submitted','2026-02-01'", i.doc)};
UPDATE public.measure_claims SET status='withdrawn' WHERE id='${i.doc}';
${assert(`SELECT status='withdrawn' AND decided_by IS NULL FROM public.measure_claims WHERE id='${i.doc}'`, "Withdrawal failed")}
${claim(i,"",i.foreignDoc)};
DELETE FROM public.measure_claims WHERE id='${i.foreignDoc}';
${assert(`SELECT count(*)=0 FROM public.measure_claims WHERE id='${i.foreignDoc}'`, "Draft deletion failed")}
RESET ROLE;
SELECT 'claim-custody-verified'; ROLLBACK;`;
  return sql(target(), statement);
}

// No database runs without the explicit live flag and disposable-stack check.
// These tests do not prove hosted rollout, route navigation or storage bytes.
describe.skipIf(!LIVE_RLS)("measure claim custody on a disposable database", () => {
  it("retains history and enforces roles, transitions, attribution, evidence and exact stale versions", () => {
    expect(probe()).toContain("claim-custody-verified");
  });
  it("survives a harmless migration comment", () => {
    expect(probe({ harmless: true, historicalLink: true })).toContain("claim-custody-verified");
  });
  it("lets a member unlink an older draft's mismatched backup without changing either document", () => {
    expect(probe({ historicalLink: true })).toContain("claim-custody-verified");
    let failure: unknown;
    try { probe({ historicalLink: true, mutation: "reject-detach" }); } catch (error) { failure = error; }
    expect(String((failure as { stderr?: unknown } | undefined)?.stderr)).toContain("Claim backup must belong to the same workspace");
  });
  it.each(["period", "recipient", "both", "year"] as const)("retains historical %s mismatches without disabling new parent checks", historical => {
    expect(probe({ historical })).toContain("claim-custody-verified");
  });
  it.each([
    ["documents", "Foreign workspace document accepted"], ["decision", "Member inserted a paid claim"],
    ["parent", "Cross-fund recipient accepted"], ["period-parent", "Cross-fund period accepted"],
    ["year", "Submitted claim accepted a different fiscal year"],
  ] as const)("detects the missing %s guard through a real write", (mutation, message) => {
    let failure: unknown;
    try { probe({ mutation }); } catch (error) { failure = error; }
    expect(failure).toBeDefined();
    expect(String((failure as { stderr?: unknown }).stderr)).toContain(message);
  });
});

/** Stream psql so the next writer starts only after the first holds its lock. */
function session(container: string) {
  const child = spawn("docker", args(container), { stdio: ["pipe", "pipe", "pipe"] });
  let output = "", errorOutput = "";
  const listeners: Array<{ marker: string; resolve: () => void }> = [];
  child.stdout.on("data", chunk => {
    output += String(chunk);
    for (const listener of listeners) if (output.includes(listener.marker)) listener.resolve();
  });
  child.stderr.on("data", chunk => { errorOutput += String(chunk); });
  const done = new Promise<string>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(output) : reject(new Error(errorOutput)));
  });
  // Attach a rejection handler immediately while another writer is running.
  void done.catch(() => undefined);
  return { child, done, marker: (marker: string) => output.includes(marker) ? Promise.resolve()
    : new Promise<void>(resolve => listeners.push({ marker, resolve })) };
}

describe.skipIf(!LIVE_RLS)("measure claim concurrent evidence and decisions", () => {
  it.each(["attachment-first", "submission-first", "approval-before-detach", "competing-decisions", "demotion-first", "approval-before-demotion"] as const)("serializes %s without accepting stale evidence", async order => {
    const container = target(), i = ids();
    const deciding = order !== "attachment-first" && order !== "submission-first";
    const demote = `UPDATE public.workspace_members SET role='member' WHERE workspace_id='${i.workspace}' AND user_id='${i.admin}';`;
    const approve = `UPDATE public.measure_claims SET status='approved' WHERE id='${i.claim}';`;
    const attach = `INSERT INTO public.measure_claim_documents(id,workspace_id,claim_id,kb_document_id) VALUES('${i.link}','${i.workspace}','${i.claim}','${i.doc}');`;
    const submit = `UPDATE public.measure_claims SET status='submitted',submitted_on='2026-02-01' WHERE id='${i.claim}'`;
    sql(container, `BEGIN; ${fixture(i)} ${claim(i)}; ${deciding ? attach + submit + ";" : ""} COMMIT;`);
    const a = session(container), b = session(container);
    try {
      const initial = sql(container, `SELECT updated_at FROM public.measure_claims WHERE id='${i.claim}';`).trim();
      const first = order === "demotion-first" ? demote
        : role(deciding ? i.admin : i.member) + (order === "attachment-first" ? attach : deciding ? approve : submit + ";");
      a.child.stdin.write(`BEGIN; SET LOCAL statement_timeout='8s'; ${first}\n\\echo claim-lock-held\n`);
      await Promise.race([a.marker("claim-lock-held"), a.done.then(() => { throw new Error("Lock writer exited before holding lock"); }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Lock marker timed out")), 10000))]);
      const app = `claim-race-${i.claim}`;
      const second = order === "demotion-first" ? role(i.admin) + approve
        : order === "approval-before-demotion" ? demote
        : `${role(order === "competing-decisions" ? i.owner : i.member)}
        ${order === "attachment-first" ? `${submit} AND updated_at='${initial}' RETURNING 'stale-submission-accepted';`
          : order === "competing-decisions" ? `UPDATE public.measure_claims SET status='denied',denial_reason='SYNTHETIC competing denial' WHERE id='${i.claim}' AND status='submitted' AND updated_at='${initial}' RETURNING 'stale-submission-accepted';`
          : order === "approval-before-detach" ? `DELETE FROM public.measure_claim_documents WHERE id='${i.link}';` : attach}`;
      b.child.stdin.end(`BEGIN; SET LOCAL statement_timeout='8s'; SET LOCAL application_name='${app}'; ${second} COMMIT;`);
      // Observe the actual row-lock wait before releasing A. This checks both
      // lock orders instead of relying on which HTTP request happens to win.
      let blocked = false;
      for (let attempt=0; attempt<40; attempt++) {
        if (sql(container, `SELECT count(*) FROM pg_stat_activity WHERE application_name='${app}' AND wait_event_type='Lock';`).trim() === "1") { blocked=true; break; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(blocked, "Second writer never waited on the claim or membership lock").toBe(true);
      a.child.stdin.end("COMMIT;\n");
      await a.done;
      if (order === "demotion-first" || order === "approval-before-demotion") {
        if (order === "demotion-first") await expect(b.done).rejects.toThrow(/current owner or admin/);
        else await b.done;
        expect(sql(container, `SELECT role FROM public.workspace_members WHERE workspace_id='${i.workspace}' AND user_id='${i.admin}';`).trim()).toBe("member");
        expect(sql(container, `SELECT status FROM public.measure_claims WHERE id='${i.claim}';`).trim()).toBe(order === "demotion-first" ? "submitted" : "approved");
      } else if (order === "attachment-first" || order === "competing-decisions") {
        expect(await b.done).not.toContain("stale-submission-accepted");
        expect(sql(container, `SELECT status FROM public.measure_claims WHERE id='${i.claim}';`).trim()).toBe(deciding ? "approved" : "draft");
        if (deciding) expect(sql(container, `SELECT decided_by FROM public.measure_claims WHERE id='${i.claim}';`).trim()).toBe(i.admin);
      } else {
        await expect(b.done).rejects.toThrow(/backup is fixed after submission/);
        expect(sql(container, `SELECT count(*) FROM public.measure_claim_documents WHERE claim_id='${i.claim}';`).trim()).toBe(deciding ? "1" : "0");
      }
    } finally {
      if (!a.child.stdin.writableEnded) a.child.stdin.end("ROLLBACK;\n");
      if (!b.child.stdin.writableEnded) b.child.stdin.end("ROLLBACK;\n");
      await Promise.allSettled([a.done,b.done]);
      // Remove synthetic claims first. The pre-existing KB RESTRICT foreign
      // key otherwise depends on workspace cascade ordering during cleanup.
      sql(container, `BEGIN; DELETE FROM public.measure_claims WHERE workspace_id='${i.workspace}';
        DELETE FROM public.workspaces WHERE id IN ('${i.workspace}','${i.otherWorkspace}') OR id IN
        (SELECT workspace_id FROM public.workspace_members WHERE user_id IN ('${i.owner}','${i.admin}','${i.member}','${i.viewer}','${i.outsider}'));
        DELETE FROM auth.users WHERE id IN ('${i.owner}','${i.admin}','${i.member}','${i.viewer}','${i.outsider}'); COMMIT;`);
    }
  }, 25000);
});
