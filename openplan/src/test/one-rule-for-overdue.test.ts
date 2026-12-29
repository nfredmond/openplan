// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";

import { comingUpFromMyWork, deadlinesByMonth, nextDateByProject } from "@/lib/dashboard/coming-up";
import { loadWorkspaceDates, type WorkspaceDatesSupabaseLike } from "@/lib/dashboard/workspace-dates";
import { buildDeadlineSheet, type DeadlineSheetAward } from "@/lib/grants/deadline-sheet";
import { filterBillingInvoiceRecordsByOverdueStatus, summarizeBillingInvoiceRecords } from "@/lib/invoicing/invoice-records";
import { isReceivableOverdue } from "@/lib/invoicing/receivables";
import { loadMyWork, loadTeamWork } from "@/lib/my-work/query";
import type { MyWorkItem } from "@/lib/my-work/types";
import { buildWeekAhead } from "@/lib/my-work/week-ahead";
import { sweepWorkDeadlines, type WorkSweepClient } from "@/lib/notifications/work";
import { isOverdueFundingDecision } from "@/lib/operations/funding-decision-status";
import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { buildProjectPortfolioSummary } from "@/lib/projects/portfolio";
import type { ProjectPortfolioInputs } from "@/lib/projects/portfolio-queries";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { addDays, todayIn, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { isDeadlinePast, isInvoiceOverdue, milestonePriority } from "@/lib/work/deadlines";

import { createFakeSupabase, ME, P1, ROSTER, WS_A, type Db } from "./helpers/fake-my-work-tables";
import { FakeWorkDb } from "./helpers/fake-work-notification-tables";
import { NO_ZONE, PACIFIC_CALENDAR, TOKYO_CALENDAR } from "./helpers/workspace-calendar";

/**
 * ONE RECORD IS OVERDUE EVERYWHERE OR NOWHERE.
 *
 * Every reader below is given the same record, the same workspace calendar and
 * the same instant, on both sides of the moment the due day ends. My Work once
 * waited until the day had ended everywhere on Earth while the dashboard went
 * by the workspace's own day, so for up to twenty-one hours one screen said
 * "overdue" and the other "due".
 *
 * BLIND CATEGORY: these call the shared loaders and builders. A page that hands
 * one of them the wrong calendar is caught by that page's own tests.
 */

const DAY = "2026-12-28";
const ZONES: Array<[name: string, calendar: WorkspaceCalendar, dayEnds: string]> = [
  ["behind UTC (Los Angeles)", PACIFIC_CALENDAR, "2026-12-29T08:00:00.000Z"],
  ["ahead of UTC (Tokyo)", TOKYO_CALENDAR, "2026-12-28T15:00:00.000Z"],
  // Noon UTC the next day: the day has then ended everywhere.
  ["with no time zone", NO_ZONE, "2026-12-29T12:00:00.000Z"],
];

const project = { id: P1, workspace_id: WS_A, name: "Main Street" };

function db(overrides: Db = {}): Db {
  return {
    projects: [project],
    project_milestones: [
      { id: "m-1", project_id: P1, title: "Permit", status: "in_progress", target_date: DAY, owner_label: null, assignee_user_id: ME, milestone_type: "schedule", phase_code: "design", funding_award_id: null },
    ],
    rtp_cycles: [{ id: "c-1", workspace_id: WS_A, title: "2050 plan", status: "draft", adoption_target_date: DAY, public_review_close_at: null }],
    ...overrides,
  };
}

const workOptions = (now: Date, calendar: WorkspaceCalendar) => ({ workspaceId: WS_A, now, calendar });

async function myWork(tables: Db, now: Date, calendar: WorkspaceCalendar) {
  return loadMyWork(createFakeSupabase(tables).client, { ...workOptions(now, calendar), userId: ME, scope: "all_projects", roster: ROSTER });
}

const one = (items: readonly MyWorkItem[], id: string) => {
  const found = items.filter((item) => item.id === id);
  expect(found).toHaveLength(1);
  return found[0];
};

function portfolioInputs(): ProjectPortfolioInputs {
  const outcome = { pending: false, failed: false, truncated: false, message: null, rowsRead: 0 };
  const lane = <T,>(rows: T[] = []) => ({ byProjectId: new Map([[P1, rows]]), outcome });
  return {
    projectIds: [P1],
    projectsTruncated: false,
    projectBudgets: lane(),
    deliverables: lane(),
    milestones: lane([{ id: "m-1", project_id: P1, title: "Permit", status: "in_progress", target_date: DAY }]),
    submittals: lane(),
    spendEntries: lane(),
    billedLines: lane(),
    deliverableBudgetColumnsPending: false,
    reads: new ReadFailureLog(),
    rowLimitPerLane: 1000,
  } as unknown as ProjectPortfolioInputs;
}

/** What the daily sweep says about one milestone: the shared sentence says "overdue" only when it is. */
async function reminderSaysOverdue(now: Date, calendar: WorkspaceCalendar) {
  const fake = new FakeWorkDb({
    tables: {
      active_project_milestones: [
        { id: "m-1", project_id: P1, title: "Permit", target_date: DAY, status: "in_progress", assignee_user_id: ME, milestone_type: "schedule", projects: project },
      ],
      workspaces: [{ id: WS_A, name: "Agency", time_zone: calendar.source === "utc_fallback" ? null : calendar.timeZone, home_country_code: null }],
    },
  });
  await sweepWorkDeadlines(fake as unknown as WorkSweepClient, {
    now,
    loadRoster: async () => ({ ok: true, members: [{ userId: ME, email: null, role: "member" }] }),
  });
  expect(fake.notifications).toHaveLength(1);
  return String(fake.notifications[0].body).includes("overdue");
}

/** Every reader's own answer for a due DAY. */
async function everyAnswer(now: Date, calendar: WorkspaceCalendar): Promise<Record<string, boolean>> {
  const today = todayIn(calendar.timeZone, now);
  const work = await myWork(db(), now, calendar);
  const item = one(work.items, "m-1");
  const team = await loadTeamWork(createFakeSupabase(db()).client, { ...workOptions(now, calendar), dueOnOrBefore: addDays(today, 14) });
  const dates = await loadWorkspaceDates(
    createFakeSupabase(db()).client as unknown as WorkspaceDatesSupabaseLike, WS_A, today, addDays(today, 14), now, calendar
  );
  const adoption = [...dates.items, ...dates.missed].filter((entry) => entry.key.includes("c-1"));
  expect(adoption).toHaveLength(1);
  const sheet = buildWeekAhead(work, { today, calendar: { ...calendar, setting: null, fallback: null, readError: null } as never, roster: ROSTER });
  const inSheet = (rows: ReadonlyArray<{ key: string }>) => rows.some((row) => row.key.endsWith(":m-1"));
  expect(inSheet(sheet.overdue)).not.toBe(inSheet(sheet.dueSoon));
  const controls = buildProjectControlsSummary([{ status: "in_progress", target_date: DAY }] as never, [], [], null, now, calendar);
  const portfolio = buildProjectPortfolioSummary({ projects: [{ id: P1 }] as never, inputs: portfolioInputs(), now, calendar });
  const deadlines = portfolio.rows[0].deadlines;
  const invoice = { status: "submitted", amount: 10, due_date: DAY };

  return {
    "the rule": isDeadlinePast(DAY, now, calendar),
    "My Work": item.isOverdue,
    "By person": one(team.items, "m-1").isOverdue,
    "dashboard, My Work rows": comingUpFromMyWork([item], calendar.timeZone)[0].overdue,
    "dashboard, workspace dates": dates.missed.length === 1 && adoption[0].overdue,
    "week ahead": inSheet(sheet.overdue),
    "project page": controls.overdueMilestoneCount === 1,
    "project page order": milestonePriority({ status: "in_progress", target_date: DAY } as never, now, calendar) === 1,
    "projects table and report": deadlines.available && deadlines.overdueCount === 1,
    "reimbursement totals": summarizeBillingInvoiceRecords([invoice], now, calendar).overdueCount === 1,
    "reimbursement filter": filterBillingInvoiceRecordsByOverdueStatus([invoice], "overdue", calendar, now).length === 1,
    "client invoices": isReceivableOverdue("sent", DAY, now, calendar),
    reminder: await reminderSaysOverdue(now, calendar),
  };
}

const allOf = (answers: Record<string, boolean>, value: boolean) =>
  Object.fromEntries(Object.keys(answers).map((name) => [name, value]));

describe.each(ZONES)("a due day in a workspace %s", (_name, calendar, dayEnds) => {
  it("is due on every screen until the day ends", async () => {
    const answers = await everyAnswer(new Date(Date.parse(dayEnds) - 1), calendar);
    expect(answers).toEqual(allOf(answers, false));
  });

  it("is overdue on every screen once it has", async () => {
    const answers = await everyAnswer(new Date(dayEnds), calendar);
    expect(answers).toEqual(allOf(answers, true));
  });

  it("holds for an award's spend-by day, stored as midnight UTC", async () => {
    const tables = db({
      funding_awards: [
        { id: "a-1", workspace_id: WS_A, project_id: P1, title: "Award", obligation_due_at: null, expenditure_deadline_at: `${DAY}T00:00:00+00:00`, spending_status: "active", risk_flag: "none" },
      ],
    });
    const award = {
      id: "a-1", projectId: P1, projectName: "Main Street", title: "Award", awardedAmount: 1, matchAmount: 0, matchPosture: "secured",
      currencyCode: null, obligationDueAt: null, obligatedOn: null, expenditureDeadlineAt: `${DAY}T00:00:00+00:00`,
      spendingStatus: "active", closureBasis: null, closedAt: null, riskFlag: "none", conditions: null,
    } as DeadlineSheetAward;
    for (const [now, overdue] of [[new Date(Date.parse(dayEnds) - 1), false], [new Date(dayEnds), true]] as const) {
      const item = one((await myWork(tables, now, calendar)).items, "a-1");
      expect([item.dueOn, item.isOverdue]).toEqual([DAY, overdue]);
      expect(buildDeadlineSheet([award], { now, calendar, months: 3 }).spend.rows[0]).toMatchObject({ day: DAY, overdue });
    }
  });

  it("holds a stored moment to the moment itself, whatever the zone", async () => {
    // 5 p.m. in Los Angeles on the 28th, 10 a.m. in Tokyo on the 29th.
    const moment = "2026-12-29T01:00:00+00:00";
    const grant = { id: "g-1", workspace_id: WS_A, project_id: P1, title: "Call", opportunity_status: "open", decision_state: "monitor", closes_at: null, decision_due_at: moment, agency_name: null };
    for (const [now, overdue] of [[new Date(Date.parse(moment) - 1), false], [new Date(moment), true]] as const) {
      const work = await myWork(db({ funding_opportunities: [grant] }), now, calendar);
      expect(one(work.items, "g-1").isOverdue).toBe(overdue);
      expect(isDeadlinePast(moment, now, calendar)).toBe(overdue);
      expect(isOverdueFundingDecision({ decisionState: "monitor", opportunityStatus: "open", closesAt: null, decisionDueAt: moment } as never, now)).toBe(overdue);
    }
  });
});

describe("a reimbursement request past its due date", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const answers = async (status: string) => {
    const invoice = { id: "i-1", workspace_id: WS_A, project_id: P1, invoice_number: "R-1", status, amount: 10, due_date: DAY, submitted_to: null };
    const controls = buildProjectControlsSummary([], [], [invoice] as never, null, now, PACIFIC_CALENDAR);
    return {
      "the rule": isInvoiceOverdue(status, DAY, now, PACIFIC_CALENDAR),
      "My Work": one((await myWork(db({ billing_invoice_records: [invoice] }), now, PACIFIC_CALENDAR)).items, "i-1").isOverdue,
      "reimbursement totals": summarizeBillingInvoiceRecords([invoice], now, PACIFIC_CALENDAR).overdueCount === 1,
      "reimbursement filter": filterBillingInvoiceRecordsByOverdueStatus([invoice], "overdue", PACIFIC_CALENDAR, now).length === 1,
      "project deadlines": controls.deadlineSummary.overdueCount === 1,
      "project attention": controls.attentionSummary.overdueInvoices.count === 1,
    };
  };

  it("is overdue on every screen once it is in review, and on none while it is a draft", async () => {
    for (const status of ["internal_review", "submitted", "approved_for_payment"]) {
      const sent = await answers(status);
      expect(sent).toEqual(allOf(sent, true));
    }
    const draft = await answers("draft");
    expect(draft).toEqual(allOf(draft, false));
  });

  it("still a draft reads as a passed date everywhere, and never as due or upcoming", async () => {
    const invoice = { id: "i-1", workspace_id: WS_A, project_id: P1, invoice_number: "R-1", status: "draft", amount: 10, due_date: DAY, submitted_to: null, created_by: ME };
    const calendar = { ...PACIFIC_CALENDAR, setting: null, fallback: null, readError: null } as never;
    const read = async (at: Date) => {
      const work = await myWork(db({ project_milestones: [], billing_invoice_records: [invoice] }), at, PACIFIC_CALENDAR);
      const [entry] = comingUpFromMyWork(work.items, PACIFIC_CALENDAR.timeZone);
      const sheet = buildWeekAhead(work, { today: todayIn(PACIFIC_CALENDAR.timeZone, at), calendar, roster: ROSTER });
      const { deadlineSummary } = buildProjectControlsSummary([], [], [invoice] as never, null, at, PACIFIC_CALENDAR);
      return {
        badge: one(work.items, "i-1").badge.label,
        dashboard: entry.datePassedNote,
        chart: deadlinesByMonth([entry], "2026-12-01", 1)[0].count,
        nextDate: nextDateByProject(work.items, PACIFIC_CALENDAR.timeZone).size,
        sheet: [sheet.overdue.length, sheet.draftsPastDate.length, sheet.dueSoon.length],
        project: [deadlineSummary.nextDeadline?.label, deadlineSummary.passedDraftCount, deadlineSummary.upcomingCount],
      };
    };
    // The last moment of the due day in Los Angeles, and the first after it.
    expect(await read(new Date("2026-12-29T07:59:59.999Z"))).toEqual({
      badge: "Invoice due", dashboard: null, chart: 1, nextDate: 1, sheet: [0, 0, 1], project: ["Invoice due", 0, 1],
    });
    const words = "Due date passed, still a draft";
    expect(await read(new Date("2026-12-29T08:00:00.000Z"))).toEqual({
      badge: words, dashboard: words, chart: 0, nextDate: 0, sheet: [0, 1, 0], project: [words, 1, 0],
    });
  });

  it("is a draft in the reminder and its email, not overdue or due soon", async () => {
    const fake = new FakeWorkDb({
      tables: {
        billing_invoice_records: [{ id: "i-1", workspace_id: WS_A, project_id: P1, invoice_number: "R-1", status: "draft", due_date: DAY, submitted_to: null, created_by: ME }],
        workspaces: [{ id: WS_A, name: "Agency", time_zone: PACIFIC_CALENDAR.timeZone, home_country_code: null }],
      },
    });
    await sweepWorkDeadlines(fake as unknown as WorkSweepClient, {
      now,
      loadRoster: async () => ({ ok: true, members: [{ userId: ME, email: "me@example.gov", role: "member" }] }),
    });
    expect(String(fake.notifications[0].body)).toContain("Reimbursement invoice is still a draft. Its due date, Dec 28, 2026, has passed.");
    expect(fake.outbox[0].subject).toBe("OpenPlan: 1 draft past the due date");
    const mail = String(fake.outbox[0].body);
    expect(mail).toContain("Due date passed, still a draft (1):");
    expect(mail).not.toMatch(/Overdue [(]|Due in the next/);
  });
});

describe("a workspace whose time zone could not be confirmed", () => {
  it("is treated like one with none, so nothing is called overdue early", () => {
    const beforeTheDayEndsEverywhere = new Date("2026-12-29T11:59:59.999Z");
    expect(isDeadlinePast(DAY, beforeTheDayEndsEverywhere, null)).toBe(false);
    expect(isDeadlinePast(DAY, beforeTheDayEndsEverywhere, NO_ZONE)).toBe(false);
    expect(isDeadlinePast(DAY, beforeTheDayEndsEverywhere, { timeZone: "UTC", source: "workspace_setting" })).toBe(true);
  });
});
