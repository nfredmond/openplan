import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

import { WORK_SWEEP_SOURCES } from "@/lib/notifications/work";
import { MY_WORK_SOURCES } from "@/lib/my-work/sources";
import { comingUpFromMyWork } from "@/lib/dashboard/coming-up";
import { buildDeadlineCalendar } from "@/lib/my-work/calendar-file";

vi.mock("server-only", () => ({}));

const [writer, viewer, other, w, w2, p, s, award, doc, request] = Array.from({ length: 10 }, () => randomUUID());
const login = (person: string) => `set local role authenticated; set local request.jwt.claims='{"sub":"${person}"}';`;
const seed = `
  insert into auth.users(id,email) select id::uuid,id||'@example.test' from unnest(array['${writer}','${viewer}','${other}']) id;
  delete from workspaces where id in (select workspace_id from workspace_members
    where user_id in ('${writer}','${viewer}','${other}') and role='owner');
  insert into workspaces(id,name,slug,time_zone) values ('${w}','A','${w}','America/New_York'),('${w2}','B','${w2}','UTC');
  insert into workspace_members(workspace_id,user_id,role) values
    ('${w}','${writer}','member'),('${w}','${viewer}','viewer'),('${w2}','${other}','member');
  insert into projects(id,workspace_id,name) values ('${p}','${w}','Test');
  insert into project_submittals(id,project_id,title,due_date,updated_at)
    values ('${s}','${p}','Packet','2025-01-15','2025-01-01Z');
`;
const stamp = `(select updated_at from project_submittals where id='${s}')`;
const call = (entry: object, seen = stamp, id = randomUUID()) =>
  `public.record_submittal_step('${p}','${s}',${seen},'${id}','${JSON.stringify(entry)}')`;
const sent = { kind: "sent", day: "2025-01-04", agency: "Agency", reference: "123" };
const returned = { agency: "Agency", reference: "123", kind: "returned", day: "2025-01-05", returnReason: "Sign the exhibit" };
const accept = { kind: "accepted", day: "2025-01-08" };
const summary = `select status,review_cycle,submitted_at at time zone 'America/New_York',due_date
  from active_project_submittals where id='${s}';`;
const count = `select count(*) from submittal_steps where submittal_id='${s}';`;
const result = (sql: string) => `select pg_temp.attempt($q$select ${sql}$q$);`;
const attempt = `create function pg_temp.attempt(statement text) returns text language plpgsql as $$
  begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;`;

(LIVE_RLS ? describe : describe.skip)("submittal review history", () => {
  let args: string[];
  beforeAll(() => {
    const container = resolveLocalDbContainer();
    args = ["exec", "-i", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  });
  function query(input: string) {
    return execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim().split(/\r?\n/);
  }
  const run = (sql: string) => query(`begin; ${seed} ${attempt} ${login(writer)} ${sql} rollback;`);

  it.each([false, true])("keeps both sends and corrects the first, with internal review %s", (review) => {
    expect(run(`
      ${result(call(sent))} ${summary}
      ${result(call(returned))} ${summary}
      ${review ? `update project_submittals set status='internal_review' where id='${s}';` : ""}
      ${result(call({ ...sent, day: "2025-01-07" }))} ${summary}
      ${result(call(accept))} ${summary}
      select id as first from submittal_steps where submittal_id='${s}' and step=1 \\gset
      select id as last from submittal_steps where submittal_id='${s}' and step=4 \\gset
      select record_submittal_step('${p}','${s}',${stamp},gen_random_uuid(),
        jsonb_build_object('corrects',:'first','day','2025-01-03','reason','Postmark')) is not null;
      ${summary}
      select record_submittal_step('${p}','${s}',${stamp},gen_random_uuid(),
        jsonb_build_object('corrects',:'last','withdrawn',true,'reason','Wrong packet')) is not null;
      ${summary}
      select step,cycle,day,agency,reference,return_reason,reason,withdrawn from submittal_steps
        where submittal_id='${s}' order by step,recorded_at;
    `)).toEqual([
      "ok", "submitted|1|2025-01-04 12:00:00|2025-01-15",
      "ok", "revise_and_resubmit|1|2025-01-04 12:00:00|2025-01-15",
      "ok", "submitted|2|2025-01-07 12:00:00|2025-01-15",
      "ok", "accepted|2|2025-01-07 12:00:00|2025-01-15",
      "t", "accepted|2|2025-01-07 12:00:00|2025-01-15",
      "t", "submitted|2|2025-01-07 12:00:00|2025-01-15",
      "1|1|2025-01-04|Agency|123|||f", "1|1|2025-01-03||||Postmark|f",
      "2|1|2025-01-05|Agency|123|Sign the exhibit||f", "3|2|2025-01-07|Agency|123|||f",
      "4|2|2025-01-08|||||f", "4|2|2025-01-08||||Wrong packet|t",
    ]);
  });

  const change = (step: number, entry: object) => result(`record_submittal_step('${p}','${s}',${stamp},gen_random_uuid(),
    '${JSON.stringify(entry)}'::jsonb || jsonb_build_object('corrects',(select id from submittal_steps x where submittal_id='${s}' and step=${step}
      and not exists (select from submittal_steps y where y.corrects=x.id))))`);
  const withdraw = { withdrawn: true, reason: "Wrong" };
  const edited = (at: string) => `update project_submittals set submitted_at=${at} where id='${s}'; `;

  it("changes a sent day edited on the submittal only when the step's own day changes", () => {
    const again = { ...sent, day: "2025-01-10" };
    const twice = `${result(call(returned))} ${result(call(again))}`;
    expect(run(`
      ${result(call(sent))} ${edited("'2025-01-06 15:30Z'")}
      ${change(1, { ...sent, reference: "9", reason: "Typo" })} ${summary}
      savepoint edited;
      ${change(1, { ...sent, day: "2025-01-05", reason: "Postmark" })} ${summary} rollback to edited;
      ${change(1, withdraw)} ${summary} rollback to edited;
      ${twice} ${change(3, withdraw)} ${summary} rollback to edited;
      ${twice} ${change(1, { ...sent, reference: "8", reason: "Typo" })} ${change(3, withdraw)} ${summary} rollback to edited;
      ${twice} ${change(1, { ...sent, day: "2025-01-03", reason: "Postmark" })} ${change(3, withdraw)} ${summary} rollback to edited;
      ${twice} ${edited("'2025-01-11 15:30Z'")} ${change(3, withdraw)} ${summary} rollback to edited;
      ${twice} ${edited("null")} ${change(3, withdraw)} ${summary}
    `)).toEqual([
      "ok", "ok", "submitted|1|2025-01-06 10:30:00|2025-01-15",
      "ok", "submitted|1|2025-01-05 12:00:00|2025-01-15",
      "ok", "draft|1|2025-01-06 10:30:00|2025-01-15",
      "ok", "ok", "ok", "revise_and_resubmit|1|2025-01-06 10:30:00|2025-01-15",
      "ok", "ok", "ok", "ok", "revise_and_resubmit|1|2025-01-06 10:30:00|2025-01-15",
      "ok", "ok", "ok", "ok", "revise_and_resubmit|1|2025-01-03 12:00:00|2025-01-15",
      "ok", "ok", "ok", "revise_and_resubmit|1|2025-01-11 10:30:00|2025-01-15",
      "ok", "ok", "ok", "revise_and_resubmit|1||2025-01-15",
    ]);
  });

  it.each([accept, returned])("checks the local legacy send day on $kind and corrections", (response) => {
    const day = "2025-01-10";
    const early = { ...response, day: "2025-01-09" };
    expect(run(`
      update project_submittals set status='submitted' where id='${s}';
      savepoint unknown;
      ${result(call(early))} rollback to unknown;
      ${edited("'2025-01-11 04:30Z'")}
      ${result(call(early))} ${result(call({ ...response, day }))}
      ${change(1, { ...early, reason: "Postmark" })}
      ${change(1, { ...response, day, reason: "Receipt" })}
      ${count}
    `)).toEqual(["ok", "22023", "ok", "22023", "ok", "2"]);
  });

  it("uses a legacy sent date filled in after acceptance when correcting that response", () => {
    expect(run(`
      update project_submittals set status='submitted' where id='${s}';
      ${result(call(accept))} ${edited("'2025-01-07 15:30Z'")}
      ${change(1, { ...accept, day: "2025-01-06", reason: "Too early" })}
      ${change(1, { ...accept, day: "2025-01-07", reason: "Receipt" })}
    `)).toEqual(["ok", "22023", "ok"]);
  });

  it("keeps the original legacy send as the lower bound after a later round", () => {
    expect(run(`
      update project_submittals set status='submitted', submitted_at='2025-01-04 20:30Z' where id='${s}';
      ${result(call(returned))} ${result(call({ ...sent, day: "2025-01-07" }))}
      ${change(1, { ...returned, day: "2025-01-03", reason: "Too early" })}
      ${change(1, { ...returned, day: "2025-01-04", reason: "Receipt" })}
    `)).toEqual(["ok", "ok", "22023", "ok"]);
  });

  it.each(["null", "'2025-01-02 20:30Z'"])("keeps the updated legacy date across resubmissions, originally %s", (initial) => {
    expect(run(`
      update project_submittals set status='submitted', submitted_at=${initial} where id='${s}';
      ${result(call(returned))} ${edited("'2025-01-05 04:30Z'")}
      ${result(call({ ...sent, day: "2025-01-07" }))}
      ${change(2, { ...sent, day: "2025-01-08", reason: "Postmark" })}
      ${result(call({ ...returned, day: "2025-01-09" }))}
      ${result(call({ ...sent, day: "2025-01-10" }))}
      ${change(1, { ...returned, day: "2025-01-03", reason: "Too early" })}
      ${change(1, { ...returned, day: "2025-01-04", reason: "Receipt" })}
      ${summary}
    `)).toEqual(["ok", "ok", "ok", "ok", "ok", "22023", "ok", "submitted|3|2025-01-10 12:00:00|2025-01-15"]);
  });

  it("keeps the stored time when a send repeats the day on record", () => {
    // 11:30 p.m. in New York, already the next day in UTC.
    expect(run(`${edited("'2025-01-05 04:30Z'")} ${result(call(sent))} ${summary}`))
      .toEqual(["ok", "submitted|1|2025-01-04 23:30:00|2025-01-15"]);
  });

  it("records an earlier return once a mistaken acceptance is withdrawn", () => {
    expect(run(`
      ${result(call(sent))} ${result(call({ kind: "accepted", day: "2025-01-20" }))} ${change(2, withdraw)} ${summary}
      ${result(call({ ...returned, day: "2025-01-15" }))} ${summary}
    `)).toEqual(["ok", "ok", "ok", "submitted|1|2025-01-04 12:00:00|2025-01-15",
      "ok", "revise_and_resubmit|1|2025-01-04 12:00:00|2025-01-15"]);
  });

  it("rejects invalid order, missing reasons, changed retries, stale pages and foreign links", () => {
    const retry = call(sent, "'2025-01-01Z'", request);
    const changeFirst = (entry: object) => result(`record_submittal_step('${p}','${s}',${stamp},gen_random_uuid(),
      '${JSON.stringify(entry)}'::jsonb || jsonb_build_object('corrects',(select id from submittal_steps where submittal_id='${s}' and step=1 and corrects is null)))`);
    expect(run(`
      reset role; insert into kb_documents(id,workspace_id,title,source_kind) values ('${doc}','${w2}','Foreign','pasted_text');
      ${login(writer)}
      ${result(call({ ...sent, agency: 123 }))} ${result(call({ ...sent, documentId: "bad" }))}
      ${result(call(accept))} ${result(call({ ...sent, documentId: doc }))} ${result(call({ ...sent, withdrawn: true }))}
      ${result(call({ ...sent, day: "2999-01-01" }))} ${result(retry)} ${result(retry)}
      ${result(call({ ...sent, agency: "Different" }, stamp, request))}
      ${result(call(returned, "'2025-01-01Z'"))} ${result(call({ ...returned, returnReason: " " }))}
      ${result(call({ ...returned, day: "2025-01-01" }))} ${result(call(returned))}
      ${changeFirst({ kind: "returned", day: sent.day, reason: "Other" })}
      ${changeFirst({ day: sent.day })} ${changeFirst({ reason: "Old", withdrawn: true })}
      ${changeFirst({ day: "2025-01-06", reason: "Late" })} ${changeFirst({ day: "2025-01-02", reason: "Receipt" })}
      ${changeFirst({ day: sent.day, reason: "Twice" })} ${summary} ${count}
    `)).toEqual(["22023", "22023", "22023", "22023", "22023", "22023", "ok", "ok", "PT409", "PT409", "22023", "22023", "ok", "22023",
      "22023", "22023", "22023", "ok", "PT409", "revise_and_resubmit|1|2025-01-02 12:00:00|2025-01-15", "3"]);
  });

  it("keeps the history with its project and permits neither viewer nor former member writes", () => {
    expect(run(`
      ${result(call(sent))} ${login(viewer)} ${count} ${result(call(accept))}
      ${login(other)} ${count} ${result(call(accept))}
      reset role; delete from workspace_members where workspace_id='${w}' and user_id='${writer}';
      ${login(writer)} ${count} ${result(call(accept))}
      reset role; update projects set workspace_id='${w2}' where id='${p}';
      ${login(viewer)} ${count} ${login(other)} ${count} ${result(call(accept))}
      set local role anon; ${result(call(sent, "null"))}
      reset role; delete from workspaces where id='${w2}'; ${count}
    `)).toEqual(["ok", "1", "PT404", "0", "PT404", "0", "PT404", "0", "1", "ok", "42501", "0"]);
  });

  it("keeps management and contract titles out of viewer-readable history", () => {
    const [program, period, report, client, engagement, snapshot, management, contract] = Array.from({ length: 8 }, () => randomUUID());
    expect(run(`
      reset role;
      insert into programs(id,workspace_id,title,program_type,cycle_name) values ('${program}','${w}','Program','other','Test');
      insert into work_program_reporting_periods(id,program_id,workspace_id,name,starts_on,ends_on,source_cutoff,created_by)
        values ('${period}','${program}','${w}','Period','2025-01-01','2025-01-31',now(),'${writer}');
      insert into work_program_period_reports(id,period_id,program_id,workspace_id,version,snapshot,snapshot_hash,issued_by)
        values ('${report}','${period}','${program}','${w}',1,'{}',repeat('a',64),'${writer}');
      insert into invoicing_clients(id,workspace_id,name) values ('${client}','${w}','Client');
      insert into invoicing_engagements(id,workspace_id,client_id,project_id,title)
        values ('${engagement}','${w}','${client}','${p}','Engagement');
      insert into contract_snapshots(id,engagement_id,workspace_id,title,snapshot,snapshot_hash,created_by)
        values ('${snapshot}','${engagement}','${w}','Snapshot','{}',repeat('a',64),'${writer}');
      insert into kb_documents(id,workspace_id,title,source_kind,work_program_report_id,work_program_report_format)
        values ('${management}','${w}','Private report','uploaded_pdf','${report}','pdf');
      insert into kb_documents(id,workspace_id,title,source_kind,contract_snapshot_id,contract_snapshot_format)
        values ('${contract}','${w}','Private contract','uploaded_pdf','${snapshot}','pdf');
      insert into kb_documents(id,workspace_id,title,source_kind) values ('${doc}','${w}','Letter','pasted_text');
      ${login(writer)}
      ${result(call({ ...sent, documentId: doc }))}
      ${change(1, { ...sent, documentId: management, reason: "Report" })}
      ${change(1, { ...sent, documentId: contract, reason: "Contract" })}
      ${login(viewer)}
      select title from kb_documents where workspace_id='${w}';
      select document_title from submittal_steps where submittal_id='${s}';
    `)).toEqual(["ok", "22023", "22023", "Letter", "Letter"]);
  });

  it("records award outcomes, keeps the title and author after deletion, and cascades with the project", () => {
    expect(run(`
      reset role;
      insert into funding_awards(id,workspace_id,project_id,title) values ('${award}','${w}','${p}','Grant');
      update project_submittals set funding_award_id='${award}' where id='${s}';
      insert into kb_documents(id,workspace_id,project_id,title,source_kind) values ('${doc}','${w}','${p}','Letter','pasted_text');
      ${login(writer)} ${result(call({ ...sent, documentId: doc }))}
      reset role;
      update project_submittals set title='Renamed', funding_award_id=null where id='${s}';
      delete from funding_awards where id='${award}';
      delete from kb_documents where id='${doc}'; delete from auth.users where id='${writer}';
      select recorded_by,document_id,document_title from submittal_steps where submittal_id='${s}';
      delete from projects where id='${p}'; ${count}
    `)).toEqual(["ok", `${writer}||Letter`, "0"]);
  });

  it("gives the calendar and reminder sweep the same answers as ordinary status edits", () => {
    const snapshot = `select row_to_json(t) from (select id,title,project_id,status,due_date,submitted_at,agency_label,
      '${writer}' as assignee_user_id,json_build_object('workspace_id','${w}','name','Test') as projects
      from active_project_submittals where id='${s}') t;`;
    const rows = run(`
      ${snapshot} savepoint before_edits;
      update project_submittals set status='submitted',submitted_at='2025-01-04 17:00Z' where id='${s}'; ${snapshot}
      update project_submittals set status='revise_and_resubmit' where id='${s}'; ${snapshot}
      update project_submittals set status='accepted' where id='${s}'; ${snapshot}
      rollback to before_edits;
      do $$ begin perform ${call(sent)}; end $$; ${snapshot}
      do $$ begin perform ${call(returned)}; end $$; ${snapshot}
      rollback to before_edits;
      do $$ begin perform ${call(sent)}; perform ${call(accept)}; end $$; ${snapshot}
    `).map(line => JSON.parse(line));
    const now = new Date("2025-01-10T18:00:00Z");
    const timeZone = "America/New_York";
    const work = MY_WORK_SOURCES.find(source => source.id === "submittals")!;
    const sweep = WORK_SWEEP_SOURCES.find(source => source.kind === "submittal_due")!;
    const answers = rows.map(row => {
      const eligible = (source: typeof work | typeof sweep) =>
        source.staticFilters.some(f => f.kind === "notIn" && f.column === "status" && f.values.includes(row.status)) ? [] : [row];
      const items = work.toItems(eligible(work), { now, timeZone, calendar: { timeZone, source: "workspace_setting" }, limitPerSource: 10 });
      const events = comingUpFromMyWork(items, timeZone);
      const reminders = sweep.toCandidates(eligible(sweep), now, {
        awardLedgers: new Map(), awardCurrencyCodes: new Map(), measureCurrencyCodes: new Map(), unavailable: false,
      }, () => "2025-01-10");
      return { reminders, file: buildDeadlineCalendar({ events, generatedAt: now, origin: "https://example.test" }) };
    });
    expect(answers[0].reminders).toHaveLength(1);
    expect(answers[0].file).toContain("20250115");
    expect(rows.slice(4)).toEqual(rows.slice(1, 4));
    expect(answers.slice(4)).toEqual(answers.slice(1, 4));
    for (const answer of answers.slice(4)) {
      expect(answer.reminders).toEqual([]);
      expect(answer.file).not.toContain("BEGIN:VEVENT");
    }
  });

  it("grants only reads and the signed-in save", () => {
    expect(query(`select role,has_table_privilege(role,'submittal_steps','select'),
      has_table_privilege(role,'submittal_steps','insert,update,delete,truncate'),
      has_function_privilege(role,'record_submittal_step(uuid,uuid,timestamptz,uuid,jsonb)','execute')
      from unnest(array['anon','authenticated','service_role']) role;`))
      .toEqual(["anon|f|f|f", "authenticated|t|f|t", "service_role|t|f|f"]);
  });

  it.each([
    ["send", "send", "PT409", "submitted", 1],
    ["send", "retry", "ok", "submitted", 1],
    ["accept", "edit", "stale", "accepted", 2],
    ["edit", "accept", "PT409", "internal_review", 1],
    ["withdraw", "edit", "stale", "submitted", 3],
    ["edit", "withdraw", "PT409", "internal_review", 2],
    ["withdraw", "withdraw", "PT409", "submitted", 3],
  ] as const)("serializes %s then %s from the same page", async (a, b, expected, status, steps) => {
    const accepted = a === "withdraw" || b === "withdraw";
    const [version, target] = query(`begin; ${seed} ${login(writer)}
      do $$ begin
        ${a !== "send" ? `perform ${call(sent)};` : ""}
        ${accepted ? `perform ${call(accept)};` : ""}
      end $$;
      select ${stamp};
      select id from submittal_steps where submittal_id='${s}' and kind='accepted';
      commit;`);
    const save = (action: string) => {
      const entry = action === "withdraw" ? { ...withdraw, corrects: target } : action === "accept" ? accept : sent;
      const sql = action === "edit"
        ? `with edited as (update project_submittals set status='internal_review'
            where id='${s}' and project_id='${p}' and updated_at='${version}' returning id)
          select case when exists(select from edited) then 'ok' else 'stale' end;`
        : result(call(entry, `'${version}'`, b === "retry" ? request : randomUUID()));
      return `begin; ${attempt} ${login(writer)} ${sql} commit;`;
    };
    const first = spawn("docker", args);
    const end = once(first, "close");
    try {
      first.stdin.write(save(a).replace("commit;", "\n\\echo saved\n"));
      expect(String((await once(first.stdout, "data"))[0])).toContain("ok");
      const second = spawn("docker", args);
      const finished = once(second, "close");
      let output = "";
      second.stdout.on("data", bytes => { output += bytes; });
      second.stdin.end(`set statement_timeout='15s'; set application_name='test-${s}'; ${save(b)}\n`);
      try {
        const until = Date.now() + 8000;
        const waiting = a === "edit" || b === "edit" ? "cardinality(pg_blocking_pids(pid)) > 0" : "wait_event='advisory'";
        while (query(`select exists(select from pg_stat_activity where application_name='test-${s}' and ${waiting});`)[0] !== "t") {
          if (Date.now() > until) throw new Error("Second save did not wait for the review lock");
        }
      } finally { first.stdin.end("commit;\n"); }
      expect((await finished)[0]).toBe(0);
      expect(output.trim()).toBe(expected);
      expect(query(`select status from project_submittals where id='${s}'; ${count}`)).toEqual([status, String(steps)]);
    } finally {
      first.stdin.end();
      await end;
      query(`delete from workspaces where id in ('${w}','${w2}'); delete from auth.users where id in ('${writer}','${viewer}','${other}');`);
    }
  });
});
