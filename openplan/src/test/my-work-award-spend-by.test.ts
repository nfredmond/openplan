// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";

import { COMING_UP_KIND_LABELS, comingUpFromMyWork } from "@/lib/dashboard/coming-up";
import { loadMyWork } from "@/lib/my-work/query";
import { MY_WORK_SOURCES } from "@/lib/my-work/sources";
import type { MyWorkItem } from "@/lib/my-work/types";
import {
  buildDb,
  createFakeSupabase,
  idsOf,
  loadSeededMyWork as load,
  ME,
  P1,
  P_B,
  ROSTER,
  WS_A,
  WS_B,
  type Db,
} from "./helpers/fake-my-work-tables";
import { calendarIn } from "./helpers/workspace-calendar";

/**
 * The date an award's money lapses, in My Work and the dashboard's Coming up.
 *
 * NOW is 2026-08-11T12:00Z. The date was shown on one project's funding panel
 * and in a reminder to whoever typed the award, so nobody saw lapse dates
 * across projects.
 *
 * Blind category: the fake models PostgREST filters and the award view's one
 * rule, not Postgres types. A spend-by value in a shape other than an ISO
 * timestamp is not exercised.
 */

const LA = "America/Los_Angeles";
// 8 p.m. Pacific daylight time on September 30: October 1 in UTC.
const PACIFIC_EVENING = "2026-10-01T03:00:00+00:00";

function award(id: string, overrides: Record<string, unknown>) {
  return {
    id,
    workspace_id: WS_A,
    project_id: P1,
    title: `Award ${id}`,
    obligation_due_at: null,
    expenditure_deadline_at: null,
    spending_status: "active",
    risk_flag: "none",
    ...overrides,
  };
}

function seededDb(): Db {
  const db = buildDb();
  db.funding_awards = [
    award("a-evening", { expenditure_deadline_at: PACIFIC_EVENING, obligation_due_at: "2026-08-20T19:00:00+00:00", risk_flag: "watch" }),
    award("a-lapsed", { expenditure_deadline_at: "2026-08-01T19:00:00+00:00" }),
    // What the lapse date field on the project stores for December 31.
    award("a-date-field", { expenditure_deadline_at: "2026-12-31T00:00:00.000Z" }),
    award("a-spent-out", { expenditure_deadline_at: "2026-09-15T19:00:00+00:00", spending_status: "fully_spent" }),
    award("a-no-date", {}),
    // Its dates come from a reviewed award notice, as project records.
    award("a-notice", { expenditure_deadline_at: "2026-09-20T19:00:00+00:00", current_handoff_revision_id: "revision-1" }),
    award("a-other-workspace", { workspace_id: WS_B, project_id: P_B, expenditure_deadline_at: "2026-09-10T19:00:00+00:00" }),
  ];
  return db;
}

function spendBy(items: MyWorkItem[]): MyWorkItem[] {
  return items.filter((item) => item.sourceId === "award_expenditures");
}

describe("my work, award spend-by dates", () => {
  it("lists each open award's spend-by date once, the lapsed one first", async () => {
    const { result } = await load({ db: seededDb(), timeZone: LA });

    expect(idsOf(spendBy(result.items))).toEqual(["a-lapsed", "a-evening", "a-date-field"]);
    expect(result.perSource.award_expenditures).toEqual({ count: 3, pending: false, failed: false });
    // The same award's obligation date is a different deadline and stays.
    for (const item of result.items.filter((item) => item.id === "a-evening")) {
      expect(item.detail).toContain("Marked Watch");
    }
    expect(result.items.filter((item) => item.id === "a-evening").map((item) => item.sourceId).sort()).toEqual([
      "award_expenditures",
      "award_obligations",
    ]);
  });

  it("leaves out a fully spent award, an undated one, another workspace's and one dated by a reviewed notice", async () => {
    const ids = idsOf(spendBy((await load({ db: seededDb(), timeZone: LA, scope: "all_projects" })).result.items));

    for (const absent of ["a-spent-out", "a-no-date", "a-other-workspace", "a-notice"]) {
      expect(ids, `${absent} is on the list`).not.toContain(absent);
    }
  });

  it("shows an 8 p.m. Pacific instant on that Pacific day, and the next day in UTC", async () => {
    const pacific = spendBy((await load({ db: seededDb(), timeZone: LA })).result.items).find((item) => item.id === "a-evening");
    expect(pacific?.dueOn).toBe(PACIFIC_EVENING);
    expect(pacific?.detail).toBe("Funds must be spent by Sep 30, 2026 · Marked Watch");
    expect(pacific?.badge).toEqual({ label: "Spending due", tone: "info" });
    expect(pacific?.isOverdue).toBe(false);

    const utc = spendBy((await load({ db: seededDb() })).result.items).find((item) => item.id === "a-evening");
    expect(utc?.detail).toContain("Funds must be spent by Oct 1, 2026");
  });

  it("keeps a date saved from the lapse date field on the day that was typed", async () => {
    // Midnight UTC on December 31 is 4 p.m. on December 30 in Los Angeles.
    const item = spendBy((await load({ db: seededDb(), timeZone: LA })).result.items).find((entry) => entry.id === "a-date-field");

    expect(item?.dueOn).toBe("2026-12-31");
    expect(item?.detail).toBe("Funds must be spent by Dec 31, 2026");
    expect(comingUpFromMyWork(item ? [item] : [], LA).map((entry) => entry.dueOn)).toEqual(["2026-12-31"]);
  });

  it("calls a passed spend-by date overdue in words", async () => {
    const item = spendBy((await load({ db: seededDb(), timeZone: LA })).result.items).find((entry) => entry.id === "a-lapsed");

    expect(item?.isOverdue).toBe(true);
    expect(item?.badge).toEqual({ label: "Spending overdue", tone: "danger" });
  });

  it("reads the columns it renders, names no assignee and links to the project's funding section", async () => {
    const source = MY_WORK_SOURCES.find((entry) => entry.id === "award_expenditures");
    expect(source?.table).toBe("legacy_calendar_funding_awards");
    // The reminder sweep's rule: a date is recorded and the award is not fully spent.
    expect(source?.staticFilters).toEqual([
      { kind: "notNull", column: "expenditure_deadline_at" },
      { kind: "neq", column: "spending_status", value: "fully_spent" },
    ]);

    // The fake returns only selected columns, so a dropped column shows up here.
    const item = spendBy((await load({ db: seededDb(), timeZone: LA })).result.items).find((entry) => entry.id === "a-evening");
    expect(item?.title).toBe("Award a-evening");
    expect(item?.projectName).toBe("Corridor Rehabilitation");
    expect(item?.href).toBe(`/projects/${P1}#project-funding-opportunities`);
    expect(item?.block).toBe("workspace_deadlines");
    expect(item && "assigneeUserId" in item).toBe(false);
  });

  it("falls in a Pacific window that ends on its Pacific day", async () => {
    const read = async (timeZone: string, bounds: { dueBefore?: string; dueOnOrAfter?: string; dueOnOrBefore?: string; datedOnly?: boolean }) => {
      const { client } = createFakeSupabase(seededDb());
      const result = await loadMyWork(client, { workspaceId: WS_A, userId: ME, roster: ROSTER, now: new Date("2026-08-11T12:00:00Z"), calendar: calendarIn(timeZone), ...bounds });
      return idsOf(spendBy(result.items));
    };
    const window = { dueOnOrAfter: "2026-08-11", dueOnOrBefore: "2026-09-30", datedOnly: true };

    expect(await read(LA, window)).toEqual(["a-evening"]);
    expect(await read("UTC", window)).toEqual([]);
    expect(await read(LA, { dueBefore: "2026-08-11" })).toEqual(["a-lapsed"]);
  });

  it("appears once in Coming up, on the Pacific day, as a spend-by date", async () => {
    const { result } = await load({ db: seededDb(), timeZone: LA });
    const coming = comingUpFromMyWork(result.items, LA).filter((entry) => entry.key.startsWith("award_expenditures:"));

    expect(coming.map((entry) => [entry.key, entry.kind, entry.dueOn, entry.overdue])).toEqual([
      ["award_expenditures:a-lapsed", "award-spend-by", "2026-08-01", true],
      ["award_expenditures:a-evening", "award-spend-by", "2026-09-30", false],
      ["award_expenditures:a-date-field", "award-spend-by", "2026-12-31", false],
    ]);
    expect(COMING_UP_KIND_LABELS["award-spend-by"]).toBe("Award spend-by date");
  });
});
