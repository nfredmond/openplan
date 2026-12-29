import { describe, expect, it, vi } from "vitest";

// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));

import { loadProjectScheduleLanes } from "@/app/(app)/projects/[projectId]/_components/_record-lanes";
import { loadWorkNotifications, sweepWorkDeadlines, type WorkSweepClient } from "@/lib/notifications/work";
import { withdrawnLabel } from "@/app/(app)/projects/[projectId]/_components/_helpers";
import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { buildProjectPortfolioSummary } from "@/lib/projects/portfolio";
import { loadProjectPortfolioInputs } from "@/lib/projects/portfolio-queries";
import { CURRENT_TERMS_SELECT } from "@/lib/grants/award-handoff";
import { MILESTONE_AWARD_SELECT, withAwardObligation, milestoneDateEnded } from "@/lib/projects/award-obligation";
import { SUBMITTAL_AWARD_SELECT, submittalAwardTitle } from "@/lib/projects/submittal-award";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import {
  AWARD_MIRRORED,
  AWARD_PLAIN,
  buildDb,
  createFakeSupabase,
  loadSeededMyWork,
  ME,
  NOW,
  P1,
  WS_A,
} from "./helpers/fake-my-work-tables";
import { FakeWorkDb } from "./helpers/fake-work-notification-tables";

/** Both obligation deadlines are past, and nothing has said the money was obligated. */
function overdueDb() {
  const db = buildDb();
  for (const id of [AWARD_MIRRORED, AWARD_PLAIN]) {
    db.funding_awards.find((row) => row.id === id)!.obligation_due_at = "2026-07-30T17:00:00Z";
  }
  Object.assign(db.project_milestones.find((row) => row.id === "m-obligation")!, {
    target_date: "2026-07-30",
    status: "scheduled",
  });
  const award = db.funding_awards.find((row) => row.id === AWARD_MIRRORED)!;
  const milestone = db.project_milestones.find((row) => row.id === "m-obligation")!;
  return { db, award, milestone };
}

const LISTED = [AWARD_MIRRORED, AWARD_PLAIN, "m-obligation"];
const listed = async (db: ReturnType<typeof buildDb>, scope: "all_projects" | "unassigned" = "all_projects") => {
  const { result } = await loadSeededMyWork({ db, scope });
  expect(result.reads.any).toBe(false);
  return result.items.filter((item) => LISTED.includes(item.id)).map((item) => item.id).sort();
};

describe("an obligated award in My Work", () => {
  it("lists one entry per overdue obligation until an obligated date is recorded", async () => {
    const { db, award } = overdueDb();
    expect(await listed(db)).toEqual([AWARD_PLAIN, "m-obligation"].sort());

    award.obligated_on = "2026-07-28";
    // The award and its milestone both leave; the other award stays.
    expect(await listed(db)).toEqual([AWARD_PLAIN]);
    expect(await listed(db, "unassigned")).toEqual([AWARD_PLAIN]);
  });

  it("keeps an award and its mirrored milestone due when the saved date is tomorrow", async () => {
    const { db, award } = overdueDb();
    award.obligated_on = "2026-08-12";
    db.funding_awards.find((row) => row.id === AWARD_PLAIN)!.obligated_on = "2099-08-02";
    expect(await listed(db)).toEqual([AWARD_PLAIN, "m-obligation"].sort());
  });

  it("counts the date on a completed obligation milestone, and only a dated one", async () => {
    const { db, milestone } = overdueDb();
    Object.assign(milestone, { status: "complete", actual_date: "2026-07-28" });
    expect(await listed(db)).toEqual([AWARD_PLAIN]);

    milestone.actual_date = null;
    expect(await listed(db)).toEqual([AWARD_MIRRORED, AWARD_PLAIN].sort());
  });

  it("keeps other milestones linked to an obligated award", async () => {
    const { db, award, milestone } = overdueDb();
    award.obligated_on = "2026-07-28";
    milestone.milestone_type = "construction";
    expect(await listed(db)).toContain("m-obligation");
  });
});

describe("one entry for an award obligation and its milestone", () => {
  // 8 p.m. Pacific on September 30 is 03:00 UTC on October 1.
  async function items(obligationDueAt: string, targetDate: string, timeZone: string) {
    const { db, award, milestone } = overdueDb();
    award.obligation_due_at = obligationDueAt;
    milestone.target_date = targetDate;
    const { result } = await loadSeededMyWork({ db, scope: "all_projects", timeZone });
    return result.items.filter((item) => [AWARD_MIRRORED, "m-obligation"].includes(item.id)).map((item) => item.id).sort();
  }

  it("compares the two dates as days on the workspace's calendar", async () => {
    expect(await items("2026-10-01T03:00:00Z", "2026-09-30", "America/Los_Angeles")).toEqual(["m-obligation"]);
    expect(await items("2026-10-01T03:00:00Z", "2026-10-01", "America/Los_Angeles")).toEqual([AWARD_MIRRORED, "m-obligation"].sort());
    expect(await items("2026-10-01T03:00:00Z", "2026-09-30", "Asia/Tokyo")).toEqual([AWARD_MIRRORED, "m-obligation"].sort());
  });
});

describe("an obligated award in the daily reminders", () => {
  const award = (id: string, extra: Record<string, unknown> = {}) => ({
    id, workspace_id: WS_A, project_id: P1, title: id, obligation_due_at: "2026-07-30T17:00:00Z", spending_status: "active", created_by: ME, ...extra,
  });
  const milestone = (id: string, obligatedOn: string | null, type = "obligation") => ({
    id, project_id: P1, title: id, target_date: "2026-07-30", status: "scheduled", milestone_type: type, assignee_user_id: ME,
    funding_awards: { obligated_on: obligatedOn }, projects: { id: P1, name: "Corridor", workspace_id: WS_A },
  });

  it("sends neither the award nor its milestone, and still sends the open ones", async () => {
    const db = new FakeWorkDb({ tables: {
      workspaces: [{ id: WS_A, time_zone: "UTC", name: "Agency" }],
      funding_awards: [
        award("open"),
        award("planned", { obligated_on: "2099-08-02" }),
        award("obligated", { obligated_on: "2026-07-28" }),
        award("done-by-milestone", { project_milestones: [{ milestone_type: "obligation", status: "complete", actual_date: "2026-07-28" }] }),
        award("managed", { current_handoff_revision_id: "revision" }),
      ],
      active_project_milestones: [milestone("m-planned", "2099-08-02"), milestone("m-open", null), milestone("m-obligated", "2026-07-28"), milestone("m-other", "2026-07-28", "construction")],
    } });
    await sweepWorkDeadlines(db as unknown as WorkSweepClient, {
      now: NOW,
      loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: null, role: "member" }] }),
    });
    expect(db.notifications.map((row) => row.subject_id).sort()).toEqual(["m-open", "m-other", "m-planned", "open", "planned"]);
  });
});

describe("reminders already waiting in My Work", () => {
  const reminder = (id: string, kind: string, table: string) => ({
    id: `n-${kind}-${id}`, recipient_user_id: ME, is_read: false, kind, title: id, body: "", due_on: "2026-07-30",
    subject_table: table, subject_id: id, workspace_id: WS_A, created_at: "2026-08-01T13:00:00Z",
  });
  const tables = {
    work_notifications: [
      reminder("open", "award_obligation_due", "funding_awards"),
      reminder("obligated", "award_obligation_due", "funding_awards"),
      // The unspent-balance deadline of an obligated award still stands.
      reminder("obligated", "award_expenditure_due", "funding_awards"),
      reminder("m-open", "milestone_due", "project_milestones"),
      reminder("m-obligated", "milestone_due", "project_milestones"),
      reminder("m-other", "milestone_due", "project_milestones"),
    ],
    funding_awards: [
      { id: "open", obligated_on: null, obligation_due_at: "2026-07-30T17:00:00Z", expenditure_deadline_at: null },
      { id: "obligated", obligated_on: "2026-07-28", obligation_due_at: "2026-07-30T17:00:00Z", expenditure_deadline_at: "2026-07-30T00:00:00Z" },
    ],
    active_project_milestones: [
      { id: "m-open", milestone_type: "obligation", status: "scheduled", funding_awards: { obligated_on: null } },
      { id: "m-obligated", milestone_type: "obligation", status: "scheduled", funding_awards: { obligated_on: "2026-07-28" } },
      { id: "m-other", milestone_type: "construction", status: "scheduled", funding_awards: { obligated_on: "2026-07-28" } },
    ],
  };
  const shown = async (options: ConstructorParameters<typeof FakeWorkDb>[0], limit?: number) => {
    const inbox = await loadWorkNotifications(new FakeWorkDb(options), ME, { limit });
    if (!inbox.ok) throw new Error(inbox.message);
    return { keys: inbox.rows.map((row) => `${row.kind}:${row.title}`).sort(), truncated: inbox.truncated };
  };

  it("leaves out an obligation that has since been met, and nothing else", async () => {
    expect(await shown({ tables })).toEqual({
      keys: ["award_expenditure_due:obligated", "award_obligation_due:open", "milestone_due:m-open", "milestone_due:m-other"],
      truncated: false,
    });
  });

  it("leaves out a submittal that has been sent, returned or accepted", async () => {
    const packets = ["draft", "submitted", "revise_and_resubmit", "accepted"];
    expect((await shown({ tables: {
      work_notifications: packets.map((status) => reminder(status, "submittal_due", "project_submittals")),
      active_project_submittals: packets.map((status) => ({ id: status, status })),
    } })).keys).toEqual(["submittal_due:draft"]);
  });

  it("leaves out an invoice that is settled, or a draft past its date", async () => {
    const statuses = ["draft", "submitted", "paid", "rejected"];
    const waiting = (due_on: string) => ({ tables: {
      work_notifications: statuses.map((status) => ({ ...reminder(status, "invoice_due", "billing_invoice_records"), due_on })),
      billing_invoice_records: statuses.map((status) => ({ id: status, status })),
    } });
    expect((await shown(waiting("2020-01-01"))).keys).toEqual(["invoice_due:submitted"]);
    expect((await shown(waiting("2090-01-01"))).keys.sort()).toEqual(["invoice_due:draft", "invoice_due:submitted"]);
  });

  it("keeps every reminder when the awards cannot be checked", async () => {
    const errors = { funding_awards: { message: "connection reset" }, active_project_milestones: { message: "connection reset" } };
    expect((await shown({ tables, errors })).keys).toHaveLength(6);
  });

  it("says there are more only when more would be shown", async () => {
    expect((await shown({ tables }, 4)).truncated).toBe(false);
    expect(await shown({ tables }, 3)).toMatchObject({ truncated: true, keys: { length: 3 } });
  });
});

describe("an obligated award on the project's own pages", () => {
  it("shows its obligation milestone as complete on the Delivery tab and in the projects table", async () => {
    const { db, award } = overdueDb();
    const { client } = createFakeSupabase(db);
    const lanes = () => loadProjectScheduleLanes(client as never, P1, new ReadFailureLog());
    const portfolio = async () =>
      (await loadProjectPortfolioInputs(client, { workspaceId: WS_A, projectIds: [P1] })).milestones.byProjectId
        .get(P1)?.find((row) => row.id === "m-obligation")?.status;
    const overdue = async () => buildProjectControlsSummary((await lanes()).milestones, [], [], null, NOW).overdueMilestoneCount;

    expect(await overdue()).toBe(1);
    expect(await portfolio()).toBe("scheduled");

    award.obligated_on = "2026-07-28";
    expect(await overdue()).toBe(0);
    expect(await portfolio()).toBe("complete");
    expect((await lanes()).milestones.find((row) => row.id === "m-obligation")).toMatchObject({ status: "complete", actual_date: "2026-07-28" });
  });
});

it("keeps a closed award's obligation on file but out of upcoming work", async () => {
  const { db, award, milestone } = overdueDb();
  Object.assign(award, { spending_status: "fully_spent", closed_at: "2026-07-20T00:00:00Z" });
  expect(await listed(db)).toEqual([AWARD_PLAIN]);
  expect(MILESTONE_AWARD_SELECT).toContain("spending_status");
  const row = { ...milestone, funding_awards: [award] };
  expect(milestoneDateEnded(row)).toBe(true);
  expect(withAwardObligation(row)).toMatchObject({ withdrawn: "closed", status: milestone.status });
  expect(withdrawnLabel("closed")).toBe("Award closed");
  expect(milestoneDateEnded({ ...row, milestone_type: "construction" })).toBe(false);
  award.spending_status = "active";
  expect(milestoneDateEnded(row)).toBe(false);
});

describe("an award the funder rescinded", () => {
  const TERMS = "terms-1";
  /** Give the mirrored award recorded terms in this state, or terms that cannot be read. */
  function withTerms(state: string | null) {
    const { db, award, milestone } = overdueDb();
    award.current_handoff_revision_id = TERMS;
    db.funding_award_handoff_revisions = state ? [{ id: TERMS, terms: { issuanceDisposition: { state } } }] : [];
    return { db, milestone };
  }

  it("is read with the award's own terms", () => {
    expect(MILESTONE_AWARD_SELECT).toContain(CURRENT_TERMS_SELECT);
    expect(SUBMITTAL_AWARD_SELECT).toContain(CURRENT_TERMS_SELECT);
  });

  it("leaves My Work and its counts, and stays while its terms stand or cannot be read", async () => {
    expect(await listed(withTerms("rescinded").db)).toEqual([AWARD_PLAIN]);
    for (const state of ["issued", null]) expect(await listed(withTerms(state).db)).toEqual([AWARD_PLAIN, "m-obligation"].sort());
    // Every milestone of the award ends, not only the obligation.
    const { db, milestone } = withTerms("rescinded");
    milestone.milestone_type = "construction";
    expect(await listed(db)).toEqual([AWARD_PLAIN]);
  });

  it("stays on the project schedule saying why, and is no project's next or overdue date", async () => {
    const read = async (state: string | null) => {
      const { db } = withTerms(state);
      const { client } = createFakeSupabase(db);
      const { milestones } = await loadProjectScheduleLanes(client as never, P1, new ReadFailureLog());
      const row = milestones.find((item) => item.id === "m-obligation")!;
      const inputs = await loadProjectPortfolioInputs(client, { workspaceId: WS_A, projectIds: [P1] });
      const [{ deadlines }] = buildProjectPortfolioSummary({
        projects: [{ id: P1, name: "Corridor" }] as never, inputs, now: NOW, calendar: { timeZone: "UTC", source: "workspace_setting" },
      }).rows;
      return {
        withdrawn: row.withdrawn,
        overdue: buildProjectControlsSummary(milestones, [], [], null, NOW).overdueMilestoneCount,
        next: deadlines.next?.title,
        openDated: deadlines.openDatedCount,
      };
    };
    const standing = await read("issued");
    const rescinded = await read("rescinded");
    expect(standing).toMatchObject({ withdrawn: undefined, overdue: 1 });
    expect(rescinded).toMatchObject({ withdrawn: "rescinded", overdue: 0, openDated: standing.openDated - 1 });
    expect(rescinded.next).not.toBe(standing.next);
    expect(await read(null)).toEqual(standing);
    expect(withdrawnLabel("rescinded")).toBe("Award rescinded by the funder");
  });

  const ofAward = (id: string, state: string | null) => ({
    id, project_id: P1, title: id, target_date: "2026-07-30", status: "scheduled", milestone_type: "obligation", assignee_user_id: ME,
    funding_awards: { obligated_on: null, current_handoff_revision_id: TERMS, current_terms: state ? { state } : null },
    projects: { id: P1, name: "Corridor", workspace_id: WS_A },
  });
  const rows = [ofAward("m-rescinded", "rescinded"), ofAward("m-issued", "issued"), ofAward("m-unread", null)];

  it("keeps a report it may still owe due, marked with the rescission", async () => {
    const read = async (state: string | null) => {
      const { db } = withTerms(state);
      db.project_submittals.find((row) => row.id === "s-mine")!.funding_award_id = AWARD_MIRRORED;
      const mine = (await loadSeededMyWork({ db, scope: "all_projects" })).result.items.find((item) => item.id === "s-mine");
      const { submittals } = await loadProjectScheduleLanes(createFakeSupabase(db).client as never, P1, new ReadFailureLog());
      const controls = buildProjectControlsSummary([], submittals, [], null, NOW);
      return { dueOn: mine?.dueOn, marked: [
        mine?.detail,
        submittalAwardTitle(submittals.find((row) => row.id === "s-mine")!),
        controls.deadlineSummary.items.find((item) => item.targetRowId === "project-submittal-s-mine")?.detail,
      ].map((words) => words?.includes("rescinded")) };
    };
    expect(await read("rescinded")).toEqual({ dueOn: "2026-08-12", marked: [true, true, true] });
    for (const state of ["issued", null]) expect(await read(state)).toEqual({ dueOn: "2026-08-12", marked: [false, false, false] });
  });

  it("says so in the reminder for a report", async () => {
    const reports = rows.map(({ target_date, ...row }) => ({ ...row, due_date: target_date, status: "draft" }));
    const db = new FakeWorkDb({ tables: { workspaces: [{ id: WS_A, time_zone: "UTC", name: "Agency" }], active_project_submittals: reports } });
    await sweepWorkDeadlines(db as unknown as WorkSweepClient, {
      now: NOW,
      loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: null, role: "member" }] }),
    });
    expect(Object.fromEntries(db.notifications.map((row) => [row.subject_id, String(row.body).includes("The funder rescinded its award.")])))
      .toEqual({ "m-rescinded": true, "m-issued": false, "m-unread": false });
  });

  it("gets no new reminder, and one already waiting is left out", async () => {
    const db = new FakeWorkDb({ tables: { workspaces: [{ id: WS_A, time_zone: "UTC", name: "Agency" }], active_project_milestones: rows } });
    await sweepWorkDeadlines(db as unknown as WorkSweepClient, {
      now: NOW,
      loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: null, role: "member" }] }),
    });
    expect(db.notifications.map((row) => row.subject_id).sort()).toEqual(["m-issued", "m-unread"]);

    const waiting = rows.map(({ id }) => ({
      id: `n-${id}`, recipient_user_id: ME, is_read: false, kind: "milestone_due", title: id, body: "", due_on: "2026-07-30",
      subject_table: "project_milestones", subject_id: id, workspace_id: WS_A, created_at: "2026-08-01T13:00:00Z",
    }));
    const inbox = await loadWorkNotifications(new FakeWorkDb({ tables: { work_notifications: waiting, active_project_milestones: rows } }), ME, {});
    expect(inbox.ok && inbox.rows.map((row) => row.title).sort()).toEqual(["m-issued", "m-unread"]);
  });
});
