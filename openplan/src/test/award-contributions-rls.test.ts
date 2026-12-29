import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { awardTermsFixture } from "./fixtures/grants/award-handoff";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

const args = () => ["exec", "-i", resolveLocalDbContainer(), "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
function sql(input: string) {
  return execFileSync("docker", args(), { input, encoding: "utf8", timeout: 45000, stdio: "pipe" }).trim();
}
const [owner, admin, member, viewer, outsider, workspace, project, award, other, request, document, opportunity] =
  Array.from({ length: 12 }, () => randomUUID());
const people = [owner, admin, member, viewer, outsider].map(id => `'${id}'`).join(",");
const fixture = `
  INSERT INTO auth.users(id,email) SELECT id::uuid,id||'@example.invalid' FROM unnest(ARRAY[${people}]) id;
  INSERT INTO public.workspaces(id,name,slug,time_zone) VALUES('${workspace}','Synthetic match','${workspace}','America/Los_Angeles');
  INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
    ('${workspace}','${owner}','owner'),('${workspace}','${admin}','admin'),
    ('${workspace}','${member}','member'),('${workspace}','${viewer}','viewer');
  -- The outsider can read an unrelated award. An uncorrelated EXISTS would otherwise pass.
  WITH p AS (
    INSERT INTO public.projects(workspace_id,name)
    SELECT workspace_id,'Outside' FROM public.workspace_members WHERE user_id='${outsider}' AND role='owner'
    RETURNING id,workspace_id
  ) INSERT INTO public.funding_awards(workspace_id,project_id,title) SELECT workspace_id,id,'Outside award' FROM p;
  INSERT INTO public.projects(id,workspace_id,name) VALUES('${project}','${workspace}','Synthetic project');
  INSERT INTO public.funding_awards(id,workspace_id,project_id,title,match_amount) VALUES
    ('${award}','${workspace}','${project}','First',50000), ('${other}','${workspace}','${project}','Second',0);`;
const as = (actor: string) => `RESET ROLE; SET LOCAL request.jwt.claim.sub='${actor}'; SET LOCAL ROLE authenticated;`;
const table = "public.award_contributions";
const first = `(SELECT id FROM ${table} WHERE request_id='${request}')`;
const call = (count: number, more = "", id = award, key = randomUUID() as string) =>
  `public.record_award_contribution('${id}','${key}',jsonb_build_object(
    'workspaceId','${workspace}','projectId','${project}','expectedCount',${count},
    'expectedUpdatedAt',(SELECT updated_at FROM public.funding_awards WHERE id='${id}'),
    'contributor','Transit district','form','in_kind','status','confirmed','evidence','Letter',
    'amount','30000','receivedAmount','10000','receivedOn','2025-01-01' ${more}))`;
const save = call(0, "", award, request);
const refuse = (statement: string, code: string, label: string) => `
  DO $$ BEGIN PERFORM ${statement}; RAISE EXCEPTION '${label}'; EXCEPTION WHEN SQLSTATE '${code}' THEN NULL; END $$;`;
const check = (expr: string, label: string) =>
  `DO $$ BEGIN IF (${expr}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${label}'; END IF; END $$;`;

function probe(upgrade = "") {
  return sql(`BEGIN; SET LOCAL lock_timeout='3s'; ${fixture}
    CREATE TEMP TABLE original AS SELECT * FROM public.funding_awards WHERE project_id='${project}';
    ${upgrade}
    ${as(viewer)}${refuse(save, "PT404", "viewer wrote")}
    ${as(member)}${refuse(save, "PT404", "member wrote")}
    ${as(outsider)}${refuse(save, "PT404", "outsider wrote")}
    ${as("")}${refuse(save, "PT404", "signed out")}
    ${as(owner)}
    ${refuse(call(0, ",'projectId','other'"), "PT404", "wrong project")}
    ${refuse(call(0, ",'workspaceId','other'"), "PT404", "wrong workspace")}
    ${refuse(call(0, ",'expectedUpdatedAt','2001-01-01T00:00:00Z'"), "PT409", "old award")}
    ${refuse(call(0, ",'contributor',' '"), "22023", "blank contributor")}
    ${refuse(call(0, ",'form','invalid'"), "22023", "bad form")}
    ${refuse(call(0, ",'status','invalid','receivedAmount','0','receivedOn',null"), "22023", "bad status")}
    ${refuse(call(0, ",'receivedAmount',10"), "22023", "numeric receipt")}
    ${refuse(call(0, ",'reference',repeat('a',201)"), "22023", "long reference")}
    ${refuse(call(0, ",'amount',30000"), "22023", "numeric")}
    ${refuse(call(0, ",'amount','30000.001'"), "22023", "precision")}
    ${refuse(call(0, ",'amount','0','receivedAmount','0','receivedOn',null"), "22023", "zero")}
    ${refuse(call(0, ",'receivedAmount','30000.01'"), "22023", "excess")}
    ${refuse(call(0, ",'receivedOn',null"), "22023", "missing date")}
    ${refuse(call(0, ",'receivedOn','2999-01-01'"), "22023", "future")}
    ${refuse(call(0, ",'receivedAmount','0'"), "22023", "date without receipt")}
    ${refuse(call(0, ",'evidence','  '"), "22023", "evidence")}
    ${refuse(call(0, ",'status','proposed'"), "22023", "proposal")}
    ${refuse(call(0, ",'withdrawn',true"), "22023", "no target")}
    SELECT ${save};
    ${check(`${save} = ${first}`, "lost response")}
    ${refuse(call(0, ",'amount','31000'", award, request), "PT409", "changed retry")}
    ${refuse(call(0), "PT409", "old history")}
    ${refuse(call(1, `,'corrects',${first},'reason',' '`), "22023", "blank reason")}
    ${refuse(call(0, `,'corrects',${first},'reason','error'`, other), "22023", "wrong award")}
    ${as(admin)}
    ${refuse(save, "PT409", "other actor")}
    SELECT ${call(1, `,'corrects',${first},'amount','30000.01','reason','Valuation'`)};
    ${refuse(call(2, `,'corrects',${first},'reason','late'`), "PT409", "superseded")}
    SELECT ${call(2, `,'corrects',(SELECT id FROM ${table} WHERE corrects=${first}),'withdrawn',true,'reason','Cancelled'`)};
    ${refuse(call(3, `,'corrects',(SELECT id FROM ${table} WHERE award_id='${award}' AND withdrawn),'reason','again'`), "PT409", "withdrawn")}
    SELECT ${call(3, ",'form','cash','status','proposed','receivedAmount','0','receivedOn',null,'evidence',null")};
    ${as(viewer)}
    ${check(`SELECT count(*)=4 AND count(*) FILTER (WHERE recorded_by='${owner}')=1 FROM ${table} WHERE award_id='${award}'`, "viewer history")}
    ${check(`SELECT amount=30000.01 AND received_amount=10000 AND currency_code='USD' AND reason='Cancelled' FROM ${table} WHERE award_id='${award}' AND withdrawn`, "withdrawal copy")}
    ${as(outsider)}
    ${check("EXISTS(SELECT FROM public.funding_awards)", "missing outsider control")}
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE award_id='${award}')`, "outsider read")}
    RESET ROLE;
    DELETE FROM public.workspace_members WHERE user_id='${admin}' AND workspace_id='${workspace}';
    ${as(admin)}${refuse(call(4), "PT404", "removed writer")}
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE award_id='${award}')`, "removed reader")}
    RESET ROLE;
    ${check(`NOT EXISTS(SELECT FROM unnest(ARRAY['authenticated','anon','service_role']) r
      WHERE has_table_privilege(r,'${table}','INSERT,UPDATE,DELETE,TRUNCATE'))`, "direct grants")}
    ${check(`NOT has_table_privilege('anon','${table}','SELECT') AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','service_role']) r
      WHERE has_function_privilege(r,'public.record_award_contribution(uuid,uuid,jsonb)','EXECUTE'))`, "private access")}
    ${check("NOT EXISTS(TABLE original EXCEPT SELECT * FROM public.funding_awards)", "award changed")}
    ${check(`SELECT count(*)=1 FROM pg_constraint WHERE conrelid='${table}'::regclass AND confrelid='public.funding_awards'::regclass`, "ambiguous award link")}
    DELETE FROM public.workspaces WHERE id IN (SELECT workspace_id FROM public.workspace_members WHERE user_id='${admin}' AND role='owner');
    DELETE FROM auth.users WHERE id='${admin}';
    ${check(`EXISTS(SELECT FROM ${table} WHERE recorded_by='${admin}')`, "lost attribution")}
    SAVEPOINT parents;
    INSERT INTO public.projects(id,workspace_id,name) VALUES('${other}','${workspace}','Another project');
    UPDATE public.funding_awards SET project_id='${other}' WHERE id='${award}';
    ${as(owner)}${refuse(call(4), "PT404", "old project after move")}
    ${check(`SELECT count(*)=4 FROM ${table} WHERE award_id='${award}'`, "lost award history on move")}
    RESET ROLE; ROLLBACK TO parents;
    DELETE FROM public.funding_awards WHERE id='${award}';
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE award_id='${award}')`, "award cascade")}
    ROLLBACK TO parents;
    DELETE FROM public.projects WHERE id='${project}';
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE award_id='${award}')`, "project cascade")}
    ROLLBACK TO parents;
    DELETE FROM public.workspaces WHERE id='${workspace}';
    ${check(`NOT EXISTS(SELECT FROM ${table} WHERE award_id='${award}')`, "workspace cascade")}
    SELECT 'checked'; ROLLBACK;`);
}

(LIVE_RLS ? describe : describe.skip)("award contributions", () => {
  it("protects exact amounts, retry identity, history, roles, scopes and parent deletion", () => {
    expect(probe()).toMatch(/checked$/);
  });

  it("installs over existing awards and detects a lost finance check", () => {
    const migration = readFileSync(`${process.env.OPENPLAN_SUPABASE_WORKDIR || "."}/supabase/migrations/20261230000800_award_contributions.sql`, "utf8");
    const replace = "DROP FUNCTION public.record_award_contribution(uuid,uuid,jsonb); DROP TABLE public.award_contributions;";
    expect(probe(replace + "-- harmless comment\n" + migration)).toMatch(/checked$/);
    expect(() => probe(replace + migration.replace("record_writer(a.workspace_id, true)", "record_writer(a.workspace_id, false)"))).toThrow(/member wrote/);
  }, 60000);

  it("withdraws an entry after a real effective rescission", () => {
    const terms = awardTermsFixture();
    terms.noticeSourceId = terms.sources[0].id = document;
    terms.occurrences = [];
    expect(sql(`BEGIN; ${fixture} ${as(owner)} SELECT ${save}; RESET ROLE;
      INSERT INTO public.funding_opportunities(id,workspace_id,project_id,title,pursuit_kind)
        VALUES('${opportunity}','${workspace}','${project}','Synthetic grant','grant');
      INSERT INTO storage.buckets(id,name) VALUES ('kb-documents','kb-documents') ON CONFLICT (id) DO NOTHING;
      INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('kb-documents','${workspace}/${document}/notice.pdf','{"size":5}');
      INSERT INTO public.kb_documents(id,workspace_id,title,source_kind,content_type,byte_size,checksum,storage_ref,status)
        VALUES('${document}','${workspace}','Notice','uploaded_pdf','application/pdf',5,repeat('a',64),'storage://kb-documents/${workspace}/${document}/notice.pdf','stored');
      SET LOCAL ROLE service_role;
      DO $$ DECLARE t jsonb := '${JSON.stringify(terms)}'; p jsonb; r jsonb; BEGIN
        FOR i IN 1..2 LOOP
          p := public.award_handoff_command('${owner}','${award}','preview',jsonb_build_object('requestKey',gen_random_uuid(),'opportunityId','${opportunity}','terms',t));
          r := public.award_handoff_command('${owner}','${award}','apply',p->'reviewed',p->>'reviewHash',
            (SELECT jsonb_agg(jsonb_build_object('id',s->>'id','checksum',s->>'checksum','byteSize',s->'byteSize','objectIdentity',s->'objectIdentity'))
              FROM jsonb_array_elements(p->'reviewed'->'state'->'sources') s));
          t := jsonb_set(t,'{issuanceDisposition}',jsonb_build_object('state','rescinded','priorRevisionId',r->>'revisionId','evidence','Cancellation'));
        END LOOP;
      END $$;
      ${as(owner)}
      ${check(`SELECT terms->'issuanceDisposition'->>'state'='rescinded' FROM public.funding_award_handoff_revisions WHERE id=(SELECT current_handoff_revision_id FROM public.funding_awards WHERE id='${award}')`, "not rescinded")}
      SELECT ${call(1, `,'corrects',${first},'withdrawn',true,'reason','Rescinded'`)};
      SELECT withdrawn FROM ${table} WHERE corrects=${first}; ROLLBACK;`)).toMatch(/t$/);
  });

  it.each([true, false])("serializes two real saves, same request %s", async retry => {
    sql(`BEGIN; ${fixture} COMMIT;`);
    const writer = spawn("docker", args());
    const closed = once(writer, "close");
    try {
      const ready = once(writer.stdout, "data");
      writer.stdin.write(`BEGIN; SET LOCAL idle_in_transaction_session_timeout='20s'; ${as(owner)} SELECT ${save};\n`);
      const id = String((await Promise.race([ready, closed]))[0]).trim();
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      const second = spawn("docker", args());
      const ended = once(second, "close");
      let output = "", errors = "";
      second.stdout.on("data", data => { output += String(data); });
      second.stderr.on("data", data => { errors += String(data); });
      second.stdin.end(`BEGIN; SET LOCAL application_name='${request}'; SET LOCAL lock_timeout='15s';
        ${as(retry ? owner : admin)} SELECT ${retry ? save : call(0)}; COMMIT;\n`);
      try {
        sql(`SET statement_timeout='10s'; DO $$ BEGIN LOOP
          PERFORM pg_stat_clear_snapshot();
          EXIT WHEN EXISTS(SELECT FROM pg_stat_activity WHERE application_name='${request}' AND wait_event_type='Lock');
          PERFORM pg_sleep(0.02);
        END LOOP; END $$;`);
      } finally {
        writer.stdin.write("COMMIT;\n");
        await ended;
      }
      if (retry) expect(output.trim()).toBe(id);
      else expect(errors).toContain("award or its contributions changed");
      expect(sql(`SELECT id FROM ${table} WHERE award_id='${award}';`)).toBe(id);
    } finally {
      writer.stdin.end("ROLLBACK;\n");
      await closed;
      sql(`BEGIN; DELETE FROM public.workspaces WHERE id='${workspace}' OR id IN
        (SELECT workspace_id FROM public.workspace_members WHERE user_id IN (${people}) AND role='owner');
        DELETE FROM auth.users WHERE id IN (${people}); COMMIT;`);
    }
  }, 90000);
});
