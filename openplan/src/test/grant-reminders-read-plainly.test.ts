import { describe, expect, it, vi } from "vitest";

import { describeDeadlineChange, parseDeadlineChange } from "@/lib/notifications/deadline-change-notice";
import { loadWorkNotifications } from "@/lib/notifications/work";
import type { WorkspaceRosterResult } from "@/lib/workspaces/roster";
import { FakeWorkDb } from "./helpers/fake-work-notification-tables";
import { blankComments, readMigration } from "./migrations/read-migrations";

const ME = "aaaaaaaa-0000-4000-8000-00000000000a";
const TEAMMATE = "bbbbbbbb-0000-4000-8000-00000000000b";
const WS = "11111111-1111-4111-8111-111111111111";

/** The notice as `record_funding_opportunity_deadline_changes` writes it. */
const notice = (previous: string, next: string, actor: string, label = "Application closing") =>
  `${label} deadline recorded in OpenPlan. Previous: ${previous}. New: ${next}. ` +
  `This records an OpenPlan edit; check the official notice before relying on it. ${actor} ` +
  "You recorded this opportunity; grant deadlines carry no assignee.";

const row = (id: string, body: string, extra: Record<string, unknown> = {}) => ({
  id, recipient_user_id: ME, workspace_id: WS, is_read: false, kind: "grant_deadline_changed", title: id, body,
  subject_table: "funding_opportunities", subject_id: "grant", due_on: null, deadline_change_id: `event-${id}`,
  created_at: "2026-12-24T20:00:00Z", ...extra,
});

async function inbox(
  rows: Array<Record<string, unknown>>,
  options: { changes?: Array<Record<string, unknown>>; roster?: WorkspaceRosterResult; grants?: Array<Record<string, unknown>>; errors?: Record<string, { message: string }>; limit?: number; zone?: string } = {}
) {
  const db = new FakeWorkDb({
    tables: {
      work_notifications: rows,
      funding_opportunity_deadline_changes: options.changes ?? [],
      workspaces: [{ id: WS, time_zone: options.zone ?? "America/Chicago" }],
      funding_opportunities: options.grants ?? [{ id: "grant", created_at: "2026-12-24T20:00:00Z" }],
    },
    errors: options.errors,
  });
  const loadRoster = vi.fn(async () => options.roster ?? ({ ok: false, reason: "roster_read_failed", message: null } as const));
  const result = await loadWorkNotifications(db, ME, { loadRoster, limit: options.limit });
  if (!result.ok) throw new Error(result.message);
  return { bodies: result.rows.map((item) => item.body), titles: result.rows.map((item) => item.title), truncated: result.truncated, loadRoster };
}

describe("a recorded grant deadline change", () => {
  it("keeps only the latest change per field, even after that notice was read or the date changed back", async () => {
    const at = "2027-01-05T20:00:00.000000Z";
    const rows = ["old", "decision", "new"].map(id => row(id, notice("not recorded", at, "Actor unknown.", id === "decision" ? "Pursue-or-skip decision" : "Application closing")));
    const changes = rows.map((r, i) => ({
      id: r.deadline_change_id, opportunity_id: "grant", changed_at: `2026-12-2${i}T12:00:00Z`,
      deadline_field: i === 1 ? "decision_due_at" : "closes_at",
    }));
    expect((await inbox(rows, { changes })).titles.sort()).toEqual(["decision", "new"]);
    expect((await inbox(rows.slice(0, 2), { changes })).titles).toEqual(["decision"]);
  });

  it.each([["open", "skip"], ["open", "denied"], ["archived", "monitor"], ["awarded", "monitor"], ["open", "awarded"]])(
    "retires notices for a %s grant marked %s", async (opportunity_status, decision_state) => {
      const grants = [{ id: "grant", opportunity_status, decision_state }];
      expect((await inbox([row("edit", notice("not recorded", "2027-01-05T20:00:00Z", "Actor unknown."))], { grants })).titles).toEqual([]);
    }
  );

  it("keeps the notice if the deadline journal cannot be reached", async () => {
    const errors = { get funding_opportunity_deadline_changes(): never { throw new Error("connection reset"); } };
    const edit = row("edit", notice("not recorded", "2027-01-05T20:00:00Z", "Actor unknown."));
    expect((await inbox([edit], { errors })).titles).toEqual(["edit"]);
  });

  it("matches the wording the database writes", () => {
    const sql = blankComments(readMigration("20261018000001_grant_deadline_changes.sql"));
    for (const part of ["' deadline recorded in OpenPlan. Previous: '", "'. New: '", "'not recorded'", "'not recorded (cleared)'", "'Recorded actor: '", "'. This records an OpenPlan edit;"]) {
      expect(sql).toContain(part);
    }
    expect(parseDeadlineChange(notice("not recorded", "2027-01-05T20:00:00.000000Z", `Recorded actor: ${TEAMMATE}.`))).toEqual({
      field: "closing", previousAt: null, nextAt: "2027-01-05T20:00:00.000000Z", actorUserId: TEAMMATE,
    });
    expect(parseDeadlineChange("Something else entirely.")).toBeNull();
  });

  it("names the date on the workspace's calendar and the person, never a timestamp or an id", async () => {
    const member = (email: string | null) => ({ ok: true as const, members: [{ userId: ME, email: "me@agency.gov", role: "owner" }, { userId: TEAMMATE, email, role: "member" }] });
    const changed = [row("changed", notice("2027-01-05T20:00:00.000000Z", "2027-01-12T20:00:00.000000Z", `Recorded actor: ${TEAMMATE}.`))];
    const start = "Application closes Jan 12, 2027, 2:00 PM CST. It was Jan 5, 2027, 2:00 PM CST. Changed by";

    expect((await inbox(changed, { roster: member("dana@agency.gov") })).bodies).toEqual([`${start} dana@agency.gov. Check the official notice.`]);
    expect((await inbox(changed, { roster: member(null) })).bodies).toEqual([`${start} a teammate. Check the official notice.`]);
    expect((await inbox(changed, { roster: { ok: true, members: [{ userId: ME, email: null, role: "owner" }] } })).bodies).toEqual([`${start} a former member. Check the official notice.`]);
    expect((await inbox(changed)).bodies).toEqual([`${start} a teammate. Check the official notice.`]);
  });

  it("says you, without reading the team, when the edit was yours", async () => {
    const { bodies, loadRoster } = await inbox([row("mine", notice("not recorded", "2027-01-05T20:00:00.000000Z", `Recorded actor: ${ME}.`, "Pursue-or-skip decision"))]);
    expect(bodies).toEqual(["Grant decision due Jan 5, 2027, 2:00 PM CST. Recorded by you."]);
    expect(loadRoster).not.toHaveBeenCalled();
  });

  it("covers a removed date and an edit with nobody signed in", () => {
    expect(describeDeadlineChange({ field: "decision", previousAt: "2027-01-05T20:00:00Z", nextAt: null, actorUserId: ME }, "UTC", "you"))
      .toBe("Grant decision date removed. It was Jan 5, 2027, 8:00 PM UTC. Removed by you.");
    expect(describeDeadlineChange({ field: "decision", previousAt: null, nextAt: "2027-01-05T20:00:00Z", actorUserId: null }, "UTC", null))
      .toBe("Grant decision due Jan 5, 2027, 8:00 PM UTC. Who made the change is not recorded.");
  });

  it("says a listing's closing day as that day in Guam, and keeps a time somebody entered exact", async () => {
    const listing = "2027-01-04T23:59:59.000000Z";
    const typed = "2027-01-05T02:00:00.000000Z";
    const guam = async (previous: string, next: string, label?: string) =>
      (await inbox([row("changed", notice(previous, next, `Recorded actor: ${ME}.`, label))], { zone: "Pacific/Guam" })).bodies[0];

    expect(await guam("not recorded", listing)).toBe("Application closes January 4, 2027. Recorded by you. Check the official notice.");
    expect(await guam(listing, typed)).toBe("Application closes Jan 5, 2027, 12:00 PM GMT+10. It was January 4, 2027. Changed by you. Check the official notice.");
    expect(await guam(typed, listing)).toBe("Application closes January 4, 2027. It was Jan 5, 2027, 12:00 PM GMT+10. Changed by you. Check the official notice.");
    // A decision is never a listing's day, so its time is always said.
    expect(await guam("not recorded", listing, "Pursue-or-skip decision")).toBe("Grant decision due Jan 5, 2027, 9:59 AM GMT+10. Recorded by you.");
  });

  it("says a listing's day in an older reminder too", async () => {
    const { bodies } = await inbox([row("old", "Application closing deadline recorded in OpenPlan: 2027-01-04T23:59:59+00:00. Check the official notice before submitting.", { kind: "grant_application_due", due_on: "2027-01-04" })], { zone: "Pacific/Guam" });
    expect(bodies[0]).toBe("Application closing deadline recorded in OpenPlan: January 4, 2027. Check the official notice before submitting.");
  });

  it("puts the timestamps in older reminders into the same words", async () => {
    const { bodies } = await inbox([row("old", "Application closing deadline recorded in OpenPlan: 2027-01-05T20:00:00+00:00. Check the official notice before submitting.", { kind: "grant_application_due", due_on: "2027-01-05" })]);
    expect(bodies[0]).toBe("Application closing deadline recorded in OpenPlan: Jan 5, 2027, 2:00 PM CST. Check the official notice before submitting.");
  });
});

describe("a grant entered after its deadline had passed", () => {
  const past = "2025-12-12T22:00:00.000000Z";
  const rows = [
    row("entered-late", notice("not recorded", past, `Recorded actor: ${ME}.`)),
    row("corrected-to-past", notice("2027-01-05T20:00:00.000000Z", past, `Recorded actor: ${ME}.`)),
    row("upcoming", notice("not recorded", "2027-01-05T20:00:00.000000Z", `Recorded actor: ${ME}.`)),
    row("closed-long-ago", "", { kind: "grant_application_due", due_on: "2025-12-12" }),
    row("due-that-day", "", { kind: "grant_decision_due", due_on: "2026-12-24" }),
  ];

  it("leaves out only the dates that were past from the start", async () => {
    expect((await inbox(rows)).titles.sort()).toEqual(["corrected-to-past", "due-that-day", "upcoming"]);
  });

  it("keeps a listing entered on its closing day, after midnight UTC", async () => {
    const grants = [{ id: "grant", created_at: "2027-01-05T03:00:00Z" }];
    const entered = (at: string) => row("listed", notice("not recorded", at, `Recorded actor: ${ME}.`));
    expect((await inbox([entered("2027-01-04T23:59:59.000000Z")], { grants, zone: "Pacific/Honolulu" })).titles).toEqual(["listed"]);
    const nextDay = [{ id: "grant", created_at: "2027-01-05T09:00:00Z" }];
    expect((await inbox([entered("2027-01-04T23:59:59.000000Z")], { grants: nextDay, zone: "America/Los_Angeles" })).titles).toEqual([]);
    expect((await inbox([entered("2027-01-04T23:59:00.000000Z")], { grants, zone: "Pacific/Honolulu" })).titles).toEqual([]);
  });

  it("keeps the missed deadline of a grant that was entered in time", async () => {
    expect((await inbox(rows, { grants: [{ id: "grant", created_at: "2025-11-01T00:00:00Z" }] })).titles).toHaveLength(5);
  });

  it("keeps every reminder when the grants cannot be read", async () => {
    expect((await inbox(rows, { errors: { funding_opportunities: { message: "connection reset" } } })).titles).toHaveLength(5);
  });

  it("does not claim more are waiting after exhausting obsolete notices", async () => {
    const many = Array.from({ length: 5 }, (_, index) => row(`late-${index}`, notice("not recorded", past, "Actor unknown.")));
    expect(await inbox(many, { limit: 1 })).toMatchObject({ titles: [], truncated: false });
  });
});
