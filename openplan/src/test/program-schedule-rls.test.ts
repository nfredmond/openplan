import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { beforeAll, describe, expect, it } from "vitest";
import { scheduleRead } from "@/lib/programs/schedule";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

const admin = randomUUID(), viewer = randomUUID(), member = randomUUID(), outsider = randomUUID();
const other = randomUUID();
// Older project links can have canonical PostgreSQL UUIDs outside the RFC versions Zod accepts.
const project = `00000000-0000-0000-0000-${randomUUID().slice(-12)}`;
const workspace = randomUUID(), program = randomUUID(), request = randomUUID();
const as = (id: string) => `SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims='{"sub":"${id}"}';`;
const seed = `
  insert into auth.users(id,email) values ('${admin}','${admin}@example.test');
  insert into workspaces(id,name,slug,time_zone) values ('${workspace}','Synthetic','${workspace}','America/New_York');
  insert into workspace_members(workspace_id,user_id,role) values ('${workspace}','${admin}','admin');
  insert into workspaces(id,name,slug) values ('${other}','Second','${other}');
  insert into workspace_members(workspace_id,user_id,role) values ('${other}','${admin}','admin');
  insert into programs(id,workspace_id,title,program_type,cycle_name) values ('${program}','${workspace}','Test','other','Test');
  insert into projects(id,workspace_id,name) values ('${project}','${workspace}','Test');
`;
const year = { label: "One", start: "2025-02-01", end: "2026-01-31" };
const line = { projectId: project, project: "Park", phase: "Design", fund: "CMAQ", year: "One", amount: "15.01" };
const content = { years: [year], lines: [line], limits: [] };
const decision = { decisionBody: "Council", decisionDay: "2025-01-23", decisionReference: "Item 12" };
const opening = { kind: "opening", sourceNote: "Appendix", content, ...decision };
const draft = { kind: "draft", content: { ...content, lines: [{ ...line, amount: "16" }] } };
const adoption = { kind: "adopted", ...decision };
const correction = { ...decision, kind: "correction", content, reason: "Transcription" };
const call = (n: number, entry: object, id: string = randomUUID()) =>
  `save_program_schedule('${program}','${workspace}',${n},'${id}','${JSON.stringify(entry)}')`;
const first = `select ${call(0, opening, request)};`;
const start = first + `select ${call(1, draft)};`;
const attempt = (n: number, entry: object, id?: string) => `select pg_temp.attempt($q$${call(n, entry, id)}$q$);`;
const count = `select count(*) from program_schedule_editions where program_id='${program}';`;
const read = `read_program_schedule('${program}','${workspace}')`;

(LIVE_RLS ? describe : describe.skip)("program schedule editions", () => {
  let args: string[];
  beforeAll(() => {
    const container = resolveLocalDbContainer();
    args = ["exec", "-i", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  });
  function sql(input: string) {
    return execFileSync("docker", args, { input, encoding: "utf8", timeout: 45000, stdio: "pipe" }).trim().split(/\r?\n/);
  }
  function run(input: string) {
    return sql(`begin; ${seed}
      create function pg_temp.attempt(command text) returns text language plpgsql as $$
      begin execute 'select ' || command; return 'allowed'; exception when others then return sqlstate; end $$;
      create function pg_temp.remove_program(target uuid) returns text language plpgsql as $$
      begin delete from programs where id=target;
        return case when found then 'deleted' else 'hidden' end;
      exception when others then return sqlstate; end $$;
      create function pg_temp.move_program() returns text language plpgsql as $$
      begin update programs set workspace_id='${other}' where id='${program}';
        return case when found then 'moved' else 'hidden' end;
      exception when others then return sqlstate; end $$;
      ${as(admin)} ${input} rollback;`);
  }

  it("requires a sourced opening, real decision and a reason to correct", () => {
    const invalid = [draft, correction, { ...opening, sourceNote: "" }, { ...opening, decisionReference: " " },
      { ...opening, decisionDay: "2025-02-30" }, { ...opening, decisionDay: "2999-01-01" }];
    expect(run(invalid.map(entry => attempt(0, entry)).join("") + first + attempt(1, opening) +
      attempt(1, { ...correction, reason: "" }) + attempt(1, adoption))).toEqual([...invalid.map(() => "22023"), "1", "22023", "22023", "22023"]);
  });

  it.each(["sourceNote", "decisionBody", "decisionReference", "reason"])("rejects whitespace-only %s through the RPC", field => {
    const correcting = field === "reason";
    const invalid = ["\ufeff", "\u00a0\t\u202f\ufeff"].map(space =>
      attempt(correcting ? 1 : 0, { ...(correcting ? correction : opening), [field]: space }));
    expect(run((correcting ? first : "") + invalid.join("") + count))
      .toEqual([...(correcting ? ["1"] : []), "22023", "22023", correcting ? "1" : "0"]);
  });

  it("trims decision evidence without changing internal spaces", () => {
    const entry = { ...correction, sourceNote: "\u00a0Exhibit A\ufeff", decisionBody: "\ufeffTown Board\t",
      decisionReference: "\nItem  7\u202f", reason: "\ufeffWrong date\u3000" };
    expect(run(`${first} select ${call(1, entry)};
      select source_note, decision_body, decision_reference, reason from program_schedule_editions
        where program_id='${program}' and revision=2;`))
      .toEqual(["1", "2", "Exhibit A|Town Board|Item  7|Wrong date"]);
  });

  it("rejects ambiguous names, bad dates, unknown years, duplicate limits and non-text or sub-cent amounts", () => {
    const limit = { fund: "CMAQ", year: "One", amount: "20" };
    const invalid = [
      { years: [] }, { years: [{ ...year, label: "\u00a0One" }], lines: [] }, { years: [year, { ...year, label: "Two" }] }, { years: [{ ...year, end: year.start }] },
      { lines: [line, { ...line, fund: "cmaq" }] }, { lines: [line, { ...line, phase: "design" }] },
      { limits: [limit, limit] }, { limits: [{ ...limit, year: "Else" }] },
      ...[{ amount: "0.001" }, { amount: 1 }, { project: " " }, { phase: " " }, { fund: "Bad  spacing" }]
        .map(change => ({ lines: [{ ...line, ...change }] })),
    ];
    expect(run(invalid.map(change => attempt(0, { ...opening, content: { ...content, ...change } })).join("") +
      attempt(0, { ...opening, content: { ...content, lines: [{ ...line, projectId: randomUUID() }] } }))).toEqual([...invalid.map(() => "22023"), "PT404"]);
  });

  it("refuses unreadable draft names and returns a readable schedule after a valid save", () => {
    const invalid = [{ phase: "Pre\fdesign" }, { phase: "Pre\vdesign" }, { phase: "Pre\u00a0design" },
      { fund: "Fund\ufeffA" }, { project: "\u00a0" }];
    const entry = (change: object) => ({ ...draft, content: { ...content, lines: [{ ...line, ...change }] } });
    const results = run(`${first} ${invalid.map(change => attempt(1, entry(change))).join("")}
      ${attempt(1, entry({ phase: "Final design", project: "🌲".repeat(500) }))} select ${read};`);
    const saved = results.pop()!;
    expect(results).toEqual(["1", ...invalid.map(() => "22023"), "allowed"]);
    expect(scheduleRead.parse(JSON.parse(saved))).toMatchObject({ latest: 2, current: { revision: 1 },
      selected: { content_json: { lines: [{ phase: "Final design", project: "🌲".repeat(500) }] } } });
  });

  it("inherits an omitted source, clears an explicit null and preserves the sourced opening", () => {
    const cleared = { ...correction, sourceNote: null };
    expect(run(`${first} select ${call(1, correction)}; select ${read} #>> '{current,source_note}';
      ${attempt(2, { ...draft, sourceNote: null })} select ${call(2, cleared)};
      select ${read} #> '{current,source_note}' = 'null'::jsonb,
        read_program_schedule('${program}','${workspace}',1) #>> '{selected,source_note}';`))
      .toEqual(["1", "2", "Appendix", "22023", "3", "t|Appendix"]);
  });

  it("keeps a stale draft for review, refuses adoption until resaved and copies exactly", () => {
    expect(run(`${start} select ${call(2, correction)};
      select ${read} #>> '{current,revision}', ${read} #>> '{selected,revision}', ${read} #>> '{current,decision_reference}';
      ${attempt(3, adoption)} ${attempt(2, draft)}
      select ${call(3, draft)}; ${attempt(4, { ...adoption, content })}
      select ${call(4, adoption)}; select ${read} #>> '{current,based_on}', ${read}->'selected'='null'::jsonb,
        ${read} #> '{current,content_json}'='${JSON.stringify(draft.content)}'::jsonb;
      select read_program_schedule('${program}','${workspace}',5) #>> '{current,revision}';
      select ${call(0, opening, request)}; ${attempt(0, { ...opening, sourceNote: "Changed" }, request)}
      select ${call(5, draft)}; select ${call(6, { kind: "discarded" })};
      select ${read} #>> '{current,revision}', ${read}->'selected'='null'::jsonb; ${count}`))
      .toEqual(["1","2","3","3|2|Item 12","PT409","PT409","4","22023","5","4|t|t","3","1","PT409","6","7","5|t","7"]);
  });

  it("limits members to drafting, viewers to reading, and denies outsiders, removed members and anonymous callers", () => {
    const denied = count + attempt(2, draft);
    expect(run(`reset role;
      insert into auth.users(id,email) values ${[member, viewer, outsider].map(id => `('${id}','${id}@example.test')`).join(",")};
      insert into workspace_members(workspace_id,user_id,role) values ('${workspace}','${member}','member'), ('${workspace}','${viewer}','viewer');
      ${as(member)} ${attempt(0, opening)} ${as(admin)} ${first}
      ${as(member)} select ${call(1, draft)}; ${attempt(2, adoption)} ${attempt(2, correction)}
      ${as(viewer)} ${denied} ${as(outsider)} ${denied}
      reset role; delete from workspace_members where workspace_id='${workspace}' and user_id='${member}';
      ${as(member)} ${denied} set local request.jwt.claims='{}'; ${denied}
      reset role; select has_table_privilege('anon','program_schedule_editions','SELECT'),
        has_table_privilege('authenticated','program_schedule_editions','INSERT,UPDATE,DELETE'),
        has_table_privilege('service_role','program_schedule_editions','INSERT,UPDATE,DELETE'),
        has_function_privilege('anon','save_program_schedule(uuid,uuid,integer,uuid,jsonb)','EXECUTE'),
        has_function_privilege('service_role','save_program_schedule(uuid,uuid,integer,uuid,jsonb)','EXECUTE'),
        has_function_privilege('authenticated','check_schedule_content(uuid,jsonb)','EXECUTE');`))
      .toEqual(["PT404","1","2","PT404","PT404","2","PT404","0","PT404","0","PT404","0","PT404","f|f|f|f|f|f"]);
  });

  it("protects adopted history from authenticated member deletion but allows workspace teardown", () => {
    const empty = randomUUID();
    expect(run(`${start} select ${call(2, adoption)}; reset role;
      insert into auth.users(id,email) values ('${member}','${member}@example.test');
      insert into workspace_members(workspace_id,user_id,role) values ('${workspace}','${member}','member');
      insert into programs(id,workspace_id,title,program_type,cycle_name) values ('${empty}','${workspace}','Other','other','Test');
      ${as(member)} select pg_temp.remove_program('${empty}'); select pg_temp.remove_program('${program}'); ${count}
      ${as(admin)} update programs set title='New title' where id='${program}';
      select pg_temp.move_program(); select ${read} #>> '{current,kind}';
      reset role; delete from workspaces where id in (select workspace_id from workspace_members where user_id='${admin}' and role='owner');
      delete from auth.users where id='${admin}'; ${count}
      delete from workspaces where id='${workspace}'; ${count}`))
      .toEqual(["1","2","3","deleted","23503","3","23514","adopted","3","0"]);
  }, 60000);

  it("binds original and retried openings and reads to the workspace even for a dual admin", () => {
    const local = { ...opening, content: { ...content, lines: [{ ...line, projectId: null }] } };
    const retry = attempt(0, local, request);
    expect(run(`select pg_temp.move_program(); select ${read} is null;
      ${retry} ${retry} ${count}
      select ${call(0, local).replace(workspace, other)};
      select ${read} is null, ${read.replace(workspace, other)}->>'latest';`))
      .toEqual(["moved","t","PT404","PT404","0","1","t|1"]);
  });

  it.each(["delete from projects", `update projects set workspace_id='${other}'`])("rechecks project links at adoption after %s", change => {
    const named = { ...draft, content: { ...content, lines: [{ ...line, projectId: null }] } };
    expect(run(`${start} reset role; ${change} where id='${project}'; ${as(admin)}
      ${attempt(2, adoption)} select ${read} #>> '{selected,content_json,lines,0,projectId}';
      ${attempt(2, named)} ${attempt(3, adoption)}
      select ${read} #>> '{current,content_json,lines,0,project}',
        ${read} #> '{current,content_json,lines,0,projectId}'='null'::jsonb;`))
      .toEqual(["1","2","PT404",project,"allowed","allowed","Park|t"]);
  });

  it("corrects a recorded decision with a reason and keeps the preceding evidence", () => {
    const fixed = { ...correction, decisionBody: "Board", decisionDay: "2025-01-24", decisionReference: "Minutes 7" };
    expect(run(`${first} ${attempt(1, { ...fixed, decisionReference: "" })} ${attempt(1, { ...fixed, decisionDay: "2999-01-01" })}
      ${attempt(1, { ...fixed, reason: " " })} select ${call(1, fixed)};
      select decision_body,decision_day,decision_reference,reason,based_on from program_schedule_editions
        where program_id='${program}' order by revision;`))
      .toEqual(["1","22023","22023","22023","2","Council|2025-01-23|Item 12||","Board|2025-01-24|Minutes 7|Transcription|1"]);
  });

  it("serializes two windows recording adoption and commits one edition", async () => {
    const [signup] = sql(`begin; ${seed} select workspace_id from workspace_members where user_id='${admin}' and role='owner';
      ${as(admin)} ${start} commit;`);
    const writer = spawn("docker", args);
    const closed = once(writer, "close");
    try {
      const ready = once(writer.stdout, "data");
      writer.stdin.write(`begin; set local idle_in_transaction_session_timeout='20s'; ${as(admin)} select ${call(2, adoption)};\n`);
      expect(String((await Promise.race([ready, closed]))[0]).trim()).toBe("3");
      expect(() => sql(`select id from projects where id='${project}' for update nowait;`)).toThrow(/could not obtain lock/);
      const second = spawn("docker", args);
      const ended = once(second, "close");
      let error = "";
      second.stderr.on("data", bytes => { error += String(bytes); });
      second.stdin.end(`\\set VERBOSITY verbose\nbegin; set local lock_timeout='12s'; set local application_name='${request}';
        ${as(admin)} select ${call(2, adoption)}; commit;\n`);
      try {
        sql(`set statement_timeout='8s'; do $$ begin loop
          perform pg_stat_clear_snapshot();
          exit when exists (select from pg_stat_activity where application_name='${request}' and wait_event_type='Lock');
          perform pg_sleep(0.02);
        end loop; end $$;`);
      } finally {
        writer.stdin.write("commit;\n");
        await ended;
      }
      expect(error).toContain("PT409");
      expect(sql(count)).toEqual(["3"]);
    } finally {
      writer.stdin.end("rollback;\n");
      await closed;
      sql(`begin; delete from workspaces where id in ('${signup}','${workspace}','${other}'); delete from auth.users where id='${admin}'; commit;`);
    }
  }, 90000);
});
