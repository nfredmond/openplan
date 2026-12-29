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
  // 5 p.m. Pacific on January 4 is already January 5 in UTC.
  const call = { created_at: "2026-12-01T18:00:00Z", agency_name: "Funder", closes_at: "2027-01-05T01:00:00Z", decision_due_at: null, opportunity_status: "open", decision_state: "pursue", has_source_backed_issuance: false, funding_awards: [] };
  const told = reminder("grant_application_due", "funding_opportunities", "2027-01-04");
  const shown = (change: Row = {}, options = {}) => waiting(told, "funding_opportunities", { ...call, ...change }, options);

  it("is the one the sweep would send again", async () => {
    vi.setSystemTime(new Date("2027-01-01T18:00:00Z"));
    const db = new FakeWorkDb({ tables: { funding_opportunities: [{ id: "record", workspace_id: WS, project_id: null, title: "Record", created_by: ME, ...call }], workspaces: [{ id: WS, time_zone: ZONE }] }, reminderStage: "active" });
    await sweepWorkDeadlines(db as unknown as WorkSweepClient, { loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: null, role: "member" }] }) });
    expect(db.notifications.map((row) => [row.due_on, row.body])).toEqual(await shown());
    expect((await shown())[0]).toEqual(["2027-01-04", expect.stringContaining("Application closes January 4, 2027 at 17:00")]);
  });

  it.each<[string, Row]>([
    ["the closing moved to January 8", { closes_at: "2027-01-09T01:00:00Z" }],
    ["the closing moved a day earlier", { closes_at: "2027-01-04T01:00:00Z" }],
    ["the closing was cleared", { closes_at: null }],
    ["the call went under review", { decision_state: "under_review" }],
    ["the call was skipped", { decision_state: "skip" }],
    ["the call went back to being watched", { decision_state: "monitor" }],
    ["the call was archived", { opportunity_status: "archived" }],
  ])("is left out once %s", async (_what, change) => {
    expect(await shown(change)).toEqual([]);
  });

  it("says the new time when only the time of day changed", async () => {
    expect(await shown({ closes_at: "2027-01-04T22:30:00Z" })).toEqual([["2027-01-04", expect.stringContaining("Application closes January 4, 2027 at 14:30")]]);
  });

  it("stays after the closing, and for a listing that gave only a day", async () => {
    expect((await shown({}, { now: "2027-01-06T18:00:00Z" }))[0][1]).toContain("The call closed January 4, 2027");
    expect(await shown({ closes_at: "2027-01-04T23:59:59Z" })).toHaveLength(1);
  });

  it("stays when the call or the calendar cannot be read", async () => {
    expect(await shown({ closes_at: null }, { errors: { funding_opportunities: down } })).toEqual([["2027-01-04", "As first sent."]]);
    expect(await shown({}, { calendar: null })).toHaveLength(1);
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
    const shown = (date: string | null, options = {}) => waiting(told, table, { status, [column]: date }, options);
    expect(await shown("2027-01-04")).toHaveLength(1);
    expect(await shown("2027-01-08")).toEqual([]);
    expect(await shown(null)).toEqual([]);
    expect(await shown("2027-01-08", { errors: { [table]: down } })).toHaveLength(1);
    expect(await shown("2027-01-04", { calendar: null })).toHaveLength(1);
  });

  it.each([["deliverable_due", "project_deliverables", "due_date"], ["milestone_due", "project_milestones", "target_date"]])("%s goes once the work is complete", async (kind, table, column) => {
    expect(await waiting(reminder(kind, table, "2027-01-04"), table, { status: "complete", [column]: "2027-01-04" })).toEqual([]);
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
