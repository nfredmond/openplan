import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadWorkNotifications, sweepWorkDeadlines, type WorkSweepClient } from "@/lib/notifications/work";
import { FakeWorkDb } from "./helpers/fake-work-notification-tables";

const ME = "me", WS = "workspace", ZONE = "America/Los_Angeles";
type Row = Record<string, unknown>;
const reminder = (kind: string, table: string, due_on: string, body = "As first sent.") => ({
  id: `told-${due_on}`, recipient_user_id: ME, is_read: false, kind, title: "Record", body, due_on,
  subject_table: table, subject_id: "record", workspace_id: WS, project_id: null, created_at: "2027-01-01T13:00:00Z",
});
/** What is still waiting unread, given the record as it stands now. `calendar: null` is a calendar that could not be read. */
async function waiting(stored: Row, table: string, record: Row | null, { now = "2027-01-01T18:00:00Z", calendar = ZONE as string | null, errors = {} } = {}) {
  vi.setSystemTime(new Date(now));
  const read = await loadWorkNotifications(new FakeWorkDb({
    tables: { work_notifications: [stored], [table]: record ? [{ id: "record", ...record }] : [], workspaces: calendar ? [{ id: WS, time_zone: calendar }] : [] },
    errors,
  }), ME);
  if (!read.ok) throw new Error(read.message);
  return read.rows.map((row) => [row.dueOn, row.body]);
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });
const down = { message: "connection reset" };

describe("an application reminder already waiting", () => {
  // 5 p.m. Pacific on January 4 is already January 5 in UTC, the day it is stored under.
  const call: Row = { created_at: "2026-12-01T18:00:00Z", agency_name: "Funder", closes_at: "2027-01-05T01:00:00Z", decision_due_at: null, opportunity_status: "open", decision_state: "pursue", has_source_backed_issuance: false, funding_awards: [] };
  const says = (closes: string) => `Application closes ${closes}. Check the official notice before submitting. You recorded this opportunity; grant deadlines carry no assignee.`;
  const JAN_4_PACIFIC = says("Jan 4, 2027, 5:00 PM PST");
  const told = reminder("grant_application_due", "funding_opportunities", "2027-01-05", JAN_4_PACIFIC);
  const inLongWords = { ...told, id: "in-long-words", body: says("January 4, 2027 at 17:00 (America/Los_Angeles)") };
  // Older sweeps stored the workspace's own day, and the first of them wrote the raw timestamp.
  const byLocalDay = { ...inLongWords, id: "by-local-day", due_on: "2027-01-04" };
  const byTimestamp = { ...byLocalDay, id: "by-timestamp", body: "Application closing deadline recorded in OpenPlan: 2027-01-05T01:00:00+00:00. Check the official notice before submitting. You recorded this opportunity; grant deadlines carry no assignee." };
  const shown = (change: Row = {}, options = {}, stored = told) => waiting(stored, "funding_opportunities", { ...call, ...change }, options);
  /** One sweep over the call as it stands, with these reminders already stored. */
  async function swept(stored: Row[], change: Row = {}, { zone = ZONE as string | null, errors = {}, now = new Date("2027-01-01T18:00:00Z") } = {}) {
    vi.setSystemTime(now);
    const db = new FakeWorkDb({ tables: { work_notifications: stored, funding_opportunities: [{ id: "record", workspace_id: WS, project_id: null, title: "Record", created_by: ME, ...call, ...change }], workspaces: zone ? [{ id: WS, time_zone: zone }] : [] }, reminderStage: "active", errors });
    const result = await sweepWorkDeadlines(db as unknown as WorkSweepClient, { now, loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: "me@agency.gov", role: "member" }] }) });
    return { db, result, sent: db.notifications.map((row) => [row.due_on, row.body]) };
  }

  it("uses the local day at entry and at expiration, and honors timed closings to the minute", async () => {
    const now = new Date("2027-01-05T09:30:00Z");
    const listed = { closes_at: "2027-01-04T23:59:59Z", created_at: "2027-01-05T09:00:00Z" };
    const late = await swept([], listed, { now });
    expect(late.sent).toEqual([]);
    expect(late.db.outbox).toEqual([]);
    const onTime = await swept([], listed, { now, zone: "Pacific/Honolulu" });
    expect(onTime.sent).toEqual([["2027-01-04", says("January 4, 2027")]]);
    const expired = await swept([], { closes_at: listed.closes_at }, { now });
    expect(expired.sent[0][1]).toContain("The call closed January 4, 2027.");
    const day = { ...told, due_on: "2027-01-04" };
    expect(await shown(listed, {}, day)).toEqual([]);
    expect(await shown(listed, { calendar: "Pacific/Honolulu" }, day)).toEqual(onTime.sent);
    expect(await shown({ closes_at: listed.closes_at }, { now: now.toISOString() }, day)).toEqual(expired.sent);
    const timed = { ...listed, closes_at: "2027-01-05T08:59:00Z" };
    expect((await swept([], timed, { now })).sent).toEqual([]);
    expect(await shown(timed)).toEqual([]);
    expect((await swept([], { ...timed, closes_at: "2027-01-05T09:01:00Z" }, { now })).sent).toHaveLength(1);
  });

  it("is stored under its UTC day and says the workspace's, in the inbox and the email", async () => {
    const { db, sent } = await swept([]);
    expect(sent).toEqual([["2027-01-05", JAN_4_PACIFIC]]);
    expect(String(db.outbox[0].body)).toContain("Jan 4, 2027");
    expect(await shown()).toEqual([["2027-01-04", JAN_4_PACIFIC]]);
  });

  it.each([
    ["under its UTC day", told],
    ["in the long words", inLongWords],
    ["under a Pacific day", byLocalDay],
    ["with its timestamp", byTimestamp],
    ["and read", { ...byLocalDay, is_read: true }],
  ])("is not sent again after the workspace's time zone changes, stored %s", async (_how, stored) => {
    for (const zone of [ZONE, "UTC", "Pacific/Guam"]) {
      const { sent, result } = await swept([stored], {}, { zone });
      expect(sent.filter(([day]) => day !== stored.due_on)).toEqual([]);
      expect(result.digestsComposed + result.notificationsCreated).toBe(0);
      expect(result.notificationsAlreadyPresent).toBe(1);
    }
  });

  it.each([["under its UTC day", told], ["in the long words", inLongWords], ["under a Pacific day", byLocalDay], ["with its timestamp", byTimestamp]])(
    "is shown on the workspace's day after its time zone changes, stored %s", async (_how, stored) => {
      expect(await shown({}, {}, stored)).toEqual([["2027-01-04", JAN_4_PACIFIC]]);
      expect(await shown({}, { calendar: "UTC" }, stored)).toEqual([["2027-01-05", says("Jan 5, 2027, 1:00 AM UTC")]]);
    });

  it("looks up stored applications without scanning every notice per candidate", async () => {
    const now = new Date("2027-01-01T18:00:00Z");
    const grants = Array.from({ length: 32 }, (_, i) => ({
      ...call, id: `g-${i}`, workspace_id: WS, project_id: null, title: "Call", created_by: ME,
    }));
    const db = new FakeWorkDb({ reminderStage: "active", tables: {
      workspaces: [{ id: WS, time_zone: ZONE }], funding_opportunities: grants,
      work_notifications: grants.map(({ id }) => ({ ...byTimestamp, id, subject_id: id })),
    } });
    // Count accesses after projection, independent of the fake's filtering and sorting.
    let visits = 0;
    const from = db.from.bind(db);
    db.from = table => {
      const source = from(table);
      if (table !== "work_notifications") return source;
      const select = source.select;
      source.select = columns => {
        const query = select(columns);
        const then = query.then;
        query.then = resolve => then(result => {
          for (const row of (result as { data: Row[] }).data) {
            const id = row.subject_id;
            Object.defineProperty(row, "subject_id", { get() { visits++; return id; } });
          }
          return resolve(result);
        });
        return query;
      };
      return source;
    };
    const result = await sweepWorkDeadlines(db as unknown as WorkSweepClient, {
      now, loadRoster: async () => ({ ok: true, members: [{ userId: ME, email: null, role: "member" }] }),
    });
    expect(result.notificationsAlreadyPresent).toBe(grants.length);
    expect(visits).toBeLessThanOrEqual(3 * grants.length);
  });

  it("is still sent to the person who recorded the call when only somebody else was told", async () => {
    expect((await swept([{ ...told, recipient_user_id: "someone-else" }])).sent).toHaveLength(1);
  });

  it("is shown once when stored under two days on separate pages", async () => {
    vi.setSystemTime(new Date("2027-01-01T18:00:00Z"));
    const read = await loadWorkNotifications(new FakeWorkDb({ maxRows: 1, tables: { work_notifications: [byLocalDay, told, { ...told, id: "a", kind: "invoice_due", subject_table: "billing_invoice_records" }], funding_opportunities: [{ id: "record", ...call }], workspaces: [{ id: WS, time_zone: ZONE }] } }), ME);
    expect(read.ok && read.rows.map((row) => row.dueOn)).toEqual(["2027-01-04", "2027-01-05"]);
  });

  it.each<[string, Row, Row]>([
    ["a day later", told, { closes_at: "2027-01-06T01:00:00Z" }],
    ["a day later, told in the long words", inLongWords, { closes_at: "2027-01-06T01:00:00Z" }],
    ["a day later, first stored under a Pacific day", byLocalDay, { closes_at: "2027-01-06T01:00:00Z" }],
    ["a day earlier", told, { closes_at: "2027-01-04T01:00:00Z" }],
  ])("is replaced by a new one once the closing moved %s", async (_what, stored, change) => {
    expect(await shown(change, {}, stored as typeof told)).toEqual([]);
    expect((await swept([stored], change)).sent).toHaveLength(1);
  });

  // Midday on January 5 in Guam is January 5 in UTC too. A listing's plain January 4 ends on January 5 there.
  it.each([
    ["January 4, 2027", "2027-01-04", "2027-01-03", "January 3, 2027"],
    ["Jan 5, 2027, 12:00 PM GMT+10", "2027-01-05", "2027-01-04", "January 4, 2027"],
    ["January 5, 2027 at 12:00 (Pacific/Guam)", "2027-01-05", "2027-01-04", "January 4, 2027"],
    ["January 5, 2027 at 09:59 (Pacific/Guam)", "2027-01-05", "2027-01-03", "January 3, 2027"],
  ])("is replaced by a new one in Guam once %s became a listing's earlier day", async (before, storedOn, day, after) => {
    const stored = { ...told, due_on: storedOn, body: says(before) };
    const change = { closes_at: `${day}T23:59:59Z` };
    expect(await shown(change, { calendar: "Pacific/Guam" }, stored)).toEqual([]);
    const { sent, result } = await swept([stored], change, { zone: "Pacific/Guam" });
    expect(sent).toEqual([[day, says(after)]]);
    expect(result.digestsComposed).toBe(1);
  });

  it("is shown with the new date when the sweep cannot store another under the same day", async () => {
    // 5 p.m. Pacific on January 3 is January 4 in UTC, the day the older reminder holds.
    const change = { closes_at: "2027-01-04T01:00:00Z" };
    expect((await swept([byLocalDay], change)).result.notificationsCreated).toBe(0);
    expect(await shown(change, {}, byLocalDay)).toEqual([["2027-01-03", says("Jan 3, 2027, 5:00 PM PST")]]);
  });

  it("waits for the next sweep when the calendar or the stored reminders cannot be read", async () => {
    const blind = await swept([], {}, { zone: null });
    expect(blind.sent).toEqual([]);
    expect(blind.result.applicationRemindersLeftForNextSweep).toBe(1);
    // Nothing is owed for a closing already told, so nothing waits.
    const alreadyTold = await swept([byLocalDay], {}, { zone: null });
    expect([alreadyTold.result.applicationRemindersLeftForNextSweep, alreadyTold.result.notificationsAlreadyPresent]).toEqual([0, 1]);
    const unread = await swept([], {}, { errors: { work_notifications: down } });
    expect(unread.result.perSource.grant_application_due).toMatchObject({ failed: true, candidates: 0, message: "connection reset" });
    expect(unread.db.reminderWriteCalls).toEqual([]);
    const next = await swept([]);
    expect([next.sent.length, next.result.applicationRemindersLeftForNextSweep]).toEqual([1, 0]);
  });

  it.each<[string, Row]>([
    ["the closing moved to January 8", { closes_at: "2027-01-09T01:00:00Z" }],
    ["the closing was cleared", { closes_at: null }],
    ["the call went under review", { decision_state: "under_review" }],
    ["the call was skipped", { decision_state: "skip" }],
    ["the call went back to being watched", { decision_state: "monitor" }],
    ["the call was archived", { opportunity_status: "archived" }],
  ])("is left out once %s", async (_what, change) => {
    expect(await shown(change)).toEqual([]);
    expect(await shown(change, {}, byLocalDay)).toEqual([]);
  });

  it("says the new time when only the time of day changed", async () => {
    const change = { closes_at: "2027-01-05T02:30:00Z" };
    for (const stored of [told, inLongWords, byLocalDay, byTimestamp]) {
      expect(await shown(change, {}, stored)).toEqual([["2027-01-04", says("Jan 4, 2027, 6:30 PM PST")]]);
      expect((await swept([stored], change)).result.notificationsCreated).toBe(0);
    }
  });

  it("stays after the closing, and for a listing that gave only a day", async () => {
    expect((await shown({}, { now: "2027-01-06T18:00:00Z" }))[0][1]).toContain("The call closed Jan 4, 2027, 5:00 PM PST");
    // Stored under the next day where a listing's day was once read as a moment.
    const guam = { ...told, due_on: "2027-01-05", body: says("January 5, 2027 at 09:59 (Pacific/Guam)") };
    for (const stored of [{ ...told, due_on: "2027-01-04", body: says("January 4, 2027") }, guam]) {
      expect(await shown({ closes_at: "2027-01-04T23:59:59Z" }, { calendar: "Pacific/Guam" }, stored)).toEqual([["2027-01-04", says("January 4, 2027")]]);
      expect((await swept([stored], { closes_at: "2027-01-04T23:59:59Z" }, { zone: "Pacific/Guam" })).result.notificationsCreated).toBe(0);
    }
  });

  it("stays when a call was entered earlier the same day in a zone ahead of UTC", async () => {
    // Entered at 7 a.m. on January 5 in Guam for a 9 a.m. closing. Both are still January 4 in UTC.
    const change = { created_at: "2027-01-04T21:00:00Z", closes_at: "2027-01-04T23:00:00Z" };
    const stored = { ...told, due_on: "2027-01-04", body: says("January 5, 2027 at 09:00 (Pacific/Guam)") };
    expect(await shown(change, { calendar: "Pacific/Guam" }, stored)).toHaveLength(1);
  });

  it("stays when the call or the calendar cannot be read", async () => {
    expect(await shown({ closes_at: null }, { errors: { funding_opportunities: down } }, byLocalDay)).toEqual([["2027-01-04", byLocalDay.body]]);
    for (const stored of [told, byLocalDay, byTimestamp]) expect(await shown({}, { calendar: null }, stored)).toHaveLength(1);
  });
});

describe("a project reminder already waiting", () => {
  it.each([
    ["invoice_due", "billing_invoice_records", "due_date", "draft"],
    ["submittal_due", "project_submittals", "due_date", "draft"],
    ["milestone_due", "project_milestones", "target_date", "scheduled"],
    ["deliverable_due", "project_deliverables", "due_date", "in_progress"],
  ])("%s goes when its date moves or is cleared, and stays otherwise", async (kind, table, column, status) => {
    const told = reminder(kind, table, "2027-01-04");
    const source = ["milestone_due", "submittal_due"].includes(kind) ? `active_${table}` : table;
    const shown = (date: string | null, options = {}) => waiting(told, source, { status, [column]: date }, options);
    expect(await shown("2027-01-04")).toHaveLength(1);
    expect(await shown("2027-01-08")).toEqual([]);
    expect(await shown(null)).toEqual([]);
    expect(await shown("2027-01-08", { errors: { [source]: down } })).toHaveLength(1);
    expect(await shown("2027-01-04", { calendar: null })).toHaveLength(1);
  });

  it.each([["deliverable_due", "project_deliverables", "due_date"], ["milestone_due", "project_milestones", "target_date"]])("%s goes once the work is complete", async (kind, table, column) => {
    expect(await waiting(reminder(kind, table, "2027-01-04"), kind === "milestone_due" ? "active_project_milestones" : table, { status: "complete", [column]: "2027-01-04" })).toEqual([]);
  });

  it.each([["milestone_due", "project_milestones"], ["submittal_due", "project_submittals"]])(
    "hides a retired %s only after a successful active read", async (kind, table) => {
      const told = reminder(kind, table, "2027-01-04");
      const history = { status: "draft", due_date: told.due_on, target_date: told.due_on };
      expect(await waiting(told, table, history)).toEqual([]);
      expect(await waiting(told, table, history, { errors: { [`active_${table}`]: down } })).toHaveLength(1);
    });

  it("refreshes the award notice without changing a report still owed", async () => {
    const note = " The funder rescinded its award.";
    const told = reminder("submittal_due", "project_submittals", "2027-01-04");
    const source = "active_project_submittals";
    const report = (state: string) => ({ status: "draft", due_date: told.due_on,
      funding_awards: { current_handoff_revision_id: "terms", current_terms: { state } } });
    const marked = { ...told, body: told.body + note };
    expect(await waiting(told, source, report("rescinded"))).toEqual([[told.due_on, marked.body]]);
    expect(await waiting(marked, source, report("rescinded"))).toEqual([[told.due_on, marked.body]]);
    expect(await waiting(marked, source, report("issued"))).toEqual([[told.due_on, told.body]]);
    expect(await waiting(marked, source, null, { errors: { [source]: down } })).toEqual([[told.due_on, marked.body]]);
  });

  it("keeps a draft invoice until its day has ended everywhere it could be", async () => {
    const told = reminder("invoice_due", "billing_invoice_records", "2027-01-04");
    const draft = (now: string, calendar: string | null) => waiting(told, "billing_invoice_records", { status: "draft", due_date: "2027-01-04" }, { now, calendar });
    // No known calendar: January 4 lasts until noon UTC on the 5th, as the sweep and My Work count it.
    expect(await draft("2027-01-05T01:00:00Z", null)).toHaveLength(1);
    expect(await draft("2027-01-05T13:00:00Z", null)).toEqual([]);
    // A workspace that has set no time zone reads the same as one whose calendar is missing.
    const unset = async (now: string) => {
      vi.setSystemTime(new Date(now));
      const read = await loadWorkNotifications(new FakeWorkDb({ tables: { work_notifications: [told], billing_invoice_records: [{ id: "record", status: "draft", due_date: "2027-01-04" }], workspaces: [{ id: WS, time_zone: null }] } }), ME);
      return read.ok && read.rows.length;
    };
    expect([await unset("2027-01-05T03:00:00Z"), await unset("2027-01-05T13:00:00Z")]).toEqual([1, 0]);
    // Known calendars end the day at their own midnight.
    expect(await draft("2027-01-05T07:00:00Z", ZONE)).toHaveLength(1);
    expect(await draft("2027-01-05T09:00:00Z", ZONE)).toEqual([]);
  });
});
