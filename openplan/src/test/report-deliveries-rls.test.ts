import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

const member = randomUUID(), viewer = randomUUID(), other = randomUUID();
const workspace = randomUUID(), project = randomUUID(), report = randomUUID(), file = randomUUID(), second = randomUUID();
const request = randomUUID();
const entry = { organization: "Transit Board", day: "2025-02-01", note: "Office copy" };
const scope = (artifact: string = file) => `jsonb_build_object('workspaceId','${workspace}','fileIdentity',
  (SELECT public.report_delivery_identity(a) FROM report_artifacts a WHERE id='${artifact}'))`;
const call = (body: object = entry, id: string = randomUUID(), artifact: string = file, parent: string = report) =>
  `public.record_report_delivery('${parent}','${artifact}','${id}','${JSON.stringify(body)}'::jsonb || ${scope(artifact)})`;
const as = (person: string) => `SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '{"sub":"${person}"}';`;
const seed = `
  INSERT INTO auth.users(id,email) VALUES ('${member}','${member}@example.test');
  INSERT INTO workspaces(id,name,slug,time_zone) VALUES ('${workspace}','Synthetic report','${workspace}','America/Los_Angeles');
  INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ('${workspace}','${member}','member');
  INSERT INTO projects(id,workspace_id,name) VALUES ('${project}','${workspace}','Synthetic project');
  INSERT INTO reports(id,project_id,workspace_id,title,report_type) VALUES ('${report}','${project}','${workspace}','Synthetic report','board_packet');
  INSERT INTO report_artifacts(id,report_id,artifact_kind,generated_at)
    VALUES ('${file}','${report}','pdf','2025-02-02 01:00Z'), ('${second}','${report}','html','2025-02-02 01:00Z');
`;
const count = `SELECT count(*) FROM report_deliveries WHERE artifact_id='${file}';`;
const live = LIVE_RLS ? describe : describe.skip;
live("report delivery records", () => {
  let args: string[];
  beforeAll(() => {
    const container = resolveLocalDbContainer();
    args = ["exec", "-i", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  });
  function sql(input: string) {
    return execFileSync("docker", args, { input, encoding: "utf8", timeout: 45_000, stdio: "pipe" }).trim().split(/\r?\n/);
  }
  function run(input: string) {
    return sql(`BEGIN; ${seed}
      CREATE FUNCTION pg_temp.attempt(command text) RETURNS text LANGUAGE plpgsql AS $$
      BEGIN EXECUTE 'SELECT ' || command; RETURN 'allowed'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END $$;
      ${as(member)} ${input} ROLLBACK;`);
  }
  const attempt = (command: string) => `SELECT pg_temp.attempt($q$${command}$q$);`;
  const original = call(entry, request);
  const edit = (changes: object, artifact = file) =>
    `public.record_report_delivery('${report}','${artifact}',gen_random_uuid(),
       '${JSON.stringify({ reason: "Check log", ...changes })}'::jsonb ||
       ${scope(artifact)} || jsonb_build_object('corrects',(SELECT id FROM report_deliveries WHERE request_id='${request}')))`;

  it("allows two receipts, replays one lost response and refuses a changed retry", () => {
    expect(run(`
      SELECT ${original} AS first \\gset
      SELECT ${original} = :'first';
      SELECT ${call()} <> :'first';
      ${attempt(call({ ...entry, note: "Changed" }, request))}
      RESET ROLE; UPDATE reports SET title='Harmless edit' WHERE id='${report}';
      ${as(member)} ${count}
      SELECT bool_and(recorded_by=auth.uid() AND organization='Transit Board') FROM report_deliveries WHERE artifact_id='${file}';
    `)).toEqual(["t", "t", "PT409", "2", "t"]);
  });

  it("requires a real receipt day from generation in the workspace through today and bounded text", () => {
    const invalid = [{ day: "2025-01-31" }, { day: "2025-02-30" }, { day: "2999-01-01" },
      { organization: "   " }, { organization: "x".repeat(201) }, { note: "x".repeat(1001) }, { withdrawn: true }];
    expect(run(invalid.map(change => attempt(call({ ...entry, ...change }))).join("\n"))).toEqual(invalid.map(() => "22023"));
  });

  // 2025-02-02 01:00Z is the evening of February 1 in the Americas.
  it.each([
    ["no zone in a country with several", "time_zone=NULL, home_country_code='US'", ["22023", "allowed", "allowed"]],
    ["no zone and no country", "time_zone=NULL, home_country_code=NULL", ["22023", "allowed", "allowed"]],
    ["its country's only zone", "time_zone=NULL, home_country_code='JP'", ["22023", "22023", "allowed"]],
    ["UTC as its saved zone", "time_zone='UTC'", ["22023", "22023", "allowed"]],
  ])("allows the evening before only when the workspace has %s", (_, calendar, expected) => {
    expect(run(`RESET ROLE; UPDATE workspaces SET ${calendar} WHERE id='${workspace}'; ${as(member)}
      ${["2025-01-31", "2025-02-01", "2025-02-02"].map(day => attempt(call({ ...entry, day }))).join("\n")}`)).toEqual(expected);
  });

  it("keeps corrections on the file, requires a reason and closes a withdrawn entry", () => {
    expect(run(`
      SELECT ${original} AS first \\gset
      ${attempt(edit({ ...entry, reason: " " }))}
      ${attempt(edit(entry, second))}
      ${attempt(edit({ ...entry, organization: "Transit Commission" }))}
      ${attempt(edit({ withdrawn: true }))}
      SELECT id AS amended FROM report_deliveries WHERE corrects=:'first' \\gset
      SELECT record_report_delivery('${report}','${file}',gen_random_uuid(),${scope()} || jsonb_build_object(
        'corrects',:'amended','withdrawn',true,'organization','Ignore','reason','Not received')) AS last \\gset
      SELECT organization,day,note,withdrawn,reason FROM report_deliveries WHERE id=:'last';
      SELECT pg_temp.attempt(format('record_report_delivery(''${report}'',''${file}'',gen_random_uuid(),%L)',
        ${scope()} || jsonb_build_object('corrects',:'last','withdrawn',true,'reason','Already withdrawn')));
      ${count}
    `)).toEqual(["22023", "22023", "allowed", "PT409", "Transit Commission|2025-02-01|Office copy|t|Not received", "PT409", "3"]);
  });

  it("hides reads and writes from viewers, other workspaces, removed members and signed-out callers", () => {
    const denied = count + attempt(call());
    expect(run(`
      SELECT ${original} AS first \\gset
      ${attempt(call(entry, randomUUID(), file, randomUUID()))}
      RESET ROLE;
      INSERT INTO auth.users(id,email) VALUES ('${viewer}','${viewer}@example.test'), ('${other}','${other}@example.test');
      INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ('${workspace}','${viewer}','viewer');
      ${as(viewer)} ${denied}
      ${as(other)} ${denied}
      RESET ROLE; DELETE FROM workspace_members WHERE workspace_id='${workspace}' AND user_id='${member}';
      ${as(member)} ${denied}
      SET LOCAL request.jwt.claims='{}'; ${denied}
      RESET ROLE;
      SELECT has_table_privilege('anon','report_deliveries','SELECT'),
        has_table_privilege('authenticated','report_deliveries','INSERT,UPDATE,DELETE'),
        has_table_privilege('service_role','report_deliveries','INSERT,UPDATE,DELETE'),
        has_function_privilege('anon','record_report_delivery(uuid,uuid,uuid,jsonb)','EXECUTE'),
        has_function_privilege('service_role','record_report_delivery(uuid,uuid,uuid,jsonb)','EXECUTE');
    `)).toEqual(["PT404", "0", "PT404", "0", "PT404", "0", "PT404", "0", "PT404", "f|f|f|f|f"]);
  });

  it("checks the original workspace and file even when a lost request never arrived", () => {
    const stale = call().replace(scope(), "(SELECT expected FROM draft)");
    expect(run(`
      CREATE TEMP TABLE draft AS SELECT ${scope()} AS expected;
      ${attempt(call().replace(workspace, randomUUID()))}
      UPDATE report_artifacts SET storage_path='another.pdf' WHERE id='${file}';
      ${attempt(stale)}
      ${count}
    `)).toEqual(["PT409", "PT409", "0"]);
  });

  it.each([
    "storage_path='replacement.pdf'",
    "artifact_kind='html'",
    "generated_at=generated_at + interval '1 microsecond'",
    "metadata_json='{\"htmlContent\":\"Replacement\"}'",
    "metadata_json='{\"sha256\":\"different\"}'",
  ])("keeps the original receipt separate when %s changes", change => {
    expect(run(`
      SELECT ${original} AS first \\gset
      UPDATE report_artifacts SET metadata_json='{"label":"Harmless edit"}' WHERE id='${file}';
      ${count}
      UPDATE report_artifacts SET ${change} WHERE id='${file}';
      ${count}
      ${attempt(original)}
      SELECT pg_temp.attempt(format('record_report_delivery(''${report}'',''${file}'',gen_random_uuid(),%L)',
        ${scope()} || jsonb_build_object('corrects',:'first','withdrawn',true,'reason','Wrong file')));
      RESET ROLE; ${count}
    `)).toEqual(["1", "0", "PT409", "22023", "1"]);
  });

  it("retains the original record after direct deletion without attaching it to replacement content", () => {
    expect(run(`
      SELECT ${original} AS first \\gset
      DELETE FROM report_artifacts WHERE id='${file}';
      INSERT INTO report_artifacts(id,report_id,artifact_kind,generated_at,storage_path)
        VALUES ('${file}','${report}','pdf','2025-02-02 01:00Z','replacement.pdf');
      ${count}
      RESET ROLE; ${count}
      DELETE FROM reports WHERE id='${report}'; ${count}
    `)).toEqual(["0", "1", "0"]);
  });

  it("protects the report id and workspace after the last file is deleted", () => {
    const replacement = randomUUID();
    expect(run(`
      SELECT ${original} AS first \\gset
      DELETE FROM report_artifacts WHERE report_id='${report}';
      SELECT count(*) FROM report_artifacts WHERE report_id='${report}';
      RESET ROLE;
      INSERT INTO workspaces(id,name,slug) VALUES ('${replacement}','Other','${replacement}');
      INSERT INTO projects(id,workspace_id,name) VALUES ('${replacement}','${replacement}','Other project');
      UPDATE reports SET title='Edited' WHERE id='${report}';
      CREATE FUNCTION pg_temp.move_report(new_id uuid, new_workspace uuid) RETURNS text LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE reports SET id=new_id, workspace_id=new_workspace,
          project_id=CASE WHEN new_workspace=workspace_id THEN project_id ELSE new_workspace END WHERE id='${report}';
        RETURN 'allowed';
      EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
      END $$;
      SAVEPOINT before_move;
      SELECT pg_temp.move_report('${report}', '${replacement}');
      ROLLBACK TO before_move;
      SELECT pg_temp.move_report('${replacement}', '${workspace}');
      ${count}
      DELETE FROM reports WHERE id IN ('${report}', '${replacement}');
      ${count}
    `)).toEqual(["0", "23514", "23514", "1", "0"]);
  });

  it("does not carry recipients to another report and allows account and parent removal", () => {
    const sibling = randomUUID();
    expect(run(`
      SELECT ${original} AS first \\gset
      ${attempt(edit({ withdrawn: true }))}
      RESET ROLE;
      INSERT INTO reports(id,project_id,workspace_id,title,report_type) VALUES ('${sibling}','${project}','${workspace}','Other','board_packet');
      UPDATE report_artifacts SET report_id='${sibling}' WHERE id='${file}';
      ${as(member)} ${count}
      RESET ROLE;
      DELETE FROM workspaces WHERE id IN (SELECT workspace_id FROM workspace_members WHERE user_id='${member}' AND role='owner');
      DELETE FROM auth.users WHERE id='${member}'; ${count}
      SAVEPOINT parents;
      DELETE FROM projects WHERE id='${project}'; ${count}
      ROLLBACK TO parents;
      DELETE FROM workspaces WHERE id='${workspace}'; ${count}
    `)).toEqual(["allowed", "0", "2", "0", "0"]);
  }, 60_000); // The first workspace deletion on a new database is slow.

  it.each(["generation and a report edit", "a retry in another window", "file reassignment"])("saves alongside %s", async scenario => {
    // Only this fixture must be visible across connections. Capture the signup
    // workspace before committing and remove both exact workspaces afterward.
    const [signup] = sql(`BEGIN; ${seed} SELECT workspace_id FROM workspace_members WHERE user_id='${member}' AND role='owner'; COMMIT;`);
    const writer = spawn("docker", args);
    const closed = once(writer, "close");
    try {
      const ready = once(writer.stdout, "data");
      const competingSave = scenario === "a retry in another window";
      const moving = scenario === "file reassignment";
      const operation = moving ? `
        INSERT INTO reports(id,project_id,workspace_id,title,report_type) VALUES ('${randomUUID()}','${project}','${workspace}','Other','board_packet');
        UPDATE report_artifacts SET report_id=(SELECT id FROM reports WHERE project_id='${project}' AND id<>'${report}') WHERE id='${file}';
      ` : competingSave ? `${as(member)} SELECT ${original} AS saved \\gset` : `
        UPDATE reports SET title='Edited' WHERE id='${report}';
        INSERT INTO report_artifacts(report_id,artifact_kind) VALUES ('${report}','pdf');
        UPDATE reports SET generated_at=now(),status='generated' WHERE id='${report}';
      `;
      writer.stdin.write(`BEGIN; SET LOCAL idle_in_transaction_session_timeout='15s';\n${operation}\nSELECT 'locked';\n`);
      expect(String((await Promise.race([ready, closed]))[0]).trim()).toBe("locked");
      if (!competingSave && !moving) {
        expect(sql(`BEGIN; SET LOCAL lock_timeout='2s'; ${as(member)} SELECT ${original} IS NOT NULL; ROLLBACK;`)).toEqual(["t"]);
        return;
      }

      // Observe the retry actually waiting on the file lock before releasing the first transaction.
      const retry = spawn("docker", args);
      const ended = once(retry, "close");
      let error = "";
      retry.stderr.on("data", bytes => { error += String(bytes); });
      let output = "";
      retry.stdout.on("data", bytes => { output += String(bytes); });
      retry.stdin.end(`BEGIN; SET LOCAL lock_timeout='12s'; SET LOCAL application_name='${request}';
        ${as(member)} SELECT ${original}; COMMIT;\n`);
      try {
        sql(`SET statement_timeout='8s'; DO $$ BEGIN
          LOOP
            PERFORM pg_stat_clear_snapshot();
            EXIT WHEN EXISTS (SELECT FROM pg_stat_activity WHERE application_name='${request}' AND ${moving ? "wait_event_type='Lock'" : "wait_event='advisory'"});
            PERFORM pg_sleep(0.02);
          END LOOP;
        END $$;`);
      } finally {
        writer.stdin.write("COMMIT;\n");
        await ended;
      }
      if (moving) {
        expect(error).toContain("Record not found");
        expect(sql(count)).toEqual(["0"]);
        return;
      }
      expect(sql(`SELECT id FROM report_deliveries WHERE artifact_id='${file}';`)).toEqual([output.trim()]);
      expect(output.trim()).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      writer.stdin.end("ROLLBACK;\n");
      await closed;
      sql(`BEGIN; DELETE FROM workspaces WHERE id IN ('${signup}','${workspace}'); DELETE FROM auth.users WHERE id='${member}'; COMMIT;`);
    }
  }, 90_000);
});
