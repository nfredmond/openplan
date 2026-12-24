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
  options: { roster?: WorkspaceRosterResult; grants?: Array<Record<string, unknown>>; errors?: Record<string, { message: string }>; limit?: number } = {}
) {
  const db = new FakeWorkDb({
    tables: {
      work_notifications: rows,
      workspaces: [{ id: WS, time_zone: "America/Chicago" }],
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
    const start = "Application closes January 12, 2027 at 14:00 (America/Chicago). It was January 5, 2027 at 14:00 (America/Chicago). Changed by";

    expect((await inbox(changed, { roster: member("dana@agency.gov") })).bodies).toEqual([`${start} dana@agency.gov. Check the official notice.`]);
    expect((await inbox(changed, { roster: member(null) })).bodies).toEqual([`${start} a teammate. Check the official notice.`]);
    expect((await inbox(changed, { roster: { ok: true, members: [{ userId: ME, email: null, role: "owner" }] } })).bodies).toEqual([`${start} a former member. Check the official notice.`]);
    expect((await inbox(changed)).bodies).toEqual([`${start} a teammate. Check the official notice.`]);
  });

  it("says you, without reading the team, when the edit was yours", async () => {
    const { bodies, loadRoster } = await inbox([row("mine", notice("not recorded", "2027-01-05T20:00:00.000000Z", `Recorded actor: ${ME}.`, "Pursue-or-skip decision"))]);
    expect(bodies).toEqual(["Pursue-or-skip decision due January 5, 2027 at 14:00 (America/Chicago). Recorded by you."]);
    expect(loadRoster).not.toHaveBeenCalled();
  });

  it("covers a removed date and an edit with nobody signed in", () => {
    expect(describeDeadlineChange({ field: "decision", previousAt: "2027-01-05T20:00:00Z", nextAt: null, actorUserId: ME }, "UTC", "you"))
      .toBe("Pursue-or-skip decision date removed. It was January 5, 2027 at 20:00 (UTC). Removed by you.");
    expect(describeDeadlineChange({ field: "decision", previousAt: null, nextAt: "2027-01-05T20:00:00Z", actorUserId: null }, "UTC", null))
      .toBe("Pursue-or-skip decision due January 5, 2027 at 20:00 (UTC). Who made the change is not recorded.");
  });

  it("puts the timestamps in older reminders into the same words", async () => {
    const { bodies } = await inbox([row("old", "Application closing deadline recorded in OpenPlan: 2027-01-05T20:00:00+00:00. Check the official notice before submitting.", { kind: "grant_application_due", due_on: "2027-01-05" })]);
    expect(bodies[0]).toBe("Application closing deadline recorded in OpenPlan: January 5, 2027 at 14:00 (America/Chicago). Check the official notice before submitting.");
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

  it("keeps the missed deadline of a grant that was entered in time", async () => {
    expect((await inbox(rows, { grants: [{ id: "grant", created_at: "2025-11-01T00:00:00Z" }] })).titles).toHaveLength(5);
  });

  it("keeps every reminder when the grants cannot be read", async () => {
    expect((await inbox(rows, { errors: { funding_opportunities: { message: "connection reset" } } })).titles).toHaveLength(5);
  });

  it("says more may be waiting when everything it could read was left out", async () => {
    const many = Array.from({ length: 5 }, (_, index) => row(`late-${index}`, notice("not recorded", past, "Actor unknown.")));
    expect(await inbox(many, { limit: 1 })).toMatchObject({ titles: [], truncated: true });
  });
});
