import { describe, expect, it } from "vitest";
import {
  groupUnbilledTime,
  isUnbilledTimeEntry,
  resolveHourlyRate,
  summarizeUnbilledTime,
  TIME_BILLING_UNIT_LABEL,
  type RateTableLike,
} from "@/lib/invoicing/time-billing";

const ENGAGEMENT = "engagement-1";

function table(
  name: string,
  effectiveDate: string | null,
  rates: Record<string, number>,
  engagementId: string | null = null
): RateTableLike {
  return {
    name,
    engagementId,
    effectiveDate,
    entries: Object.entries(rates).map(([laborCategory, hourlyRate]) => ({ laborCategory, hourlyRate })),
  };
}

const ENGAGEMENT_TABLE = table("On-call", null, { "Senior Planner": 195, "GIS Analyst": 140 }, ENGAGEMENT);
const DEFAULT_TABLE = table("Standard", null, { "Senior Planner": 180, "Associate Planner": 120 });

function worked(labor_category: string | null, entry_date = "2026-07-01") {
  return { engagement_id: ENGAGEMENT, labor_category, entry_date };
}

describe("resolveHourlyRate", () => {
  it("prefers the engagement table and falls back to the workspace default", () => {
    const tables = [DEFAULT_TABLE, ENGAGEMENT_TABLE];
    expect(resolveHourlyRate(worked("Senior Planner"), tables)).toEqual({ rate: 195, tables: [ENGAGEMENT_TABLE] });
    expect(resolveHourlyRate(worked("associate planner "), tables)).toEqual({ rate: 120, tables: [DEFAULT_TABLE] });
  });

  it("answers no rate when nothing matches, and never reads another engagement's table", () => {
    const other = table("Other", null, { "Drone Pilot": 300 }, "engagement-2");
    for (const category of ["Drone Pilot", null, "   "]) {
      expect(resolveHourlyRate(worked(category), [ENGAGEMENT_TABLE, DEFAULT_TABLE, other])).toEqual({ rate: null, tables: [] });
    }
  });

  it("uses the table in force on the day worked, whatever order the tables arrive in", () => {
    const old = table("Original", null, { "Senior Planner": 150 });
    const y2026 = table("2026", "2026-01-01", { "Senior Planner": 180 });
    const y2027 = table("2027", "2027-01-01", { "Senior Planner": 200 });
    for (const tables of [[y2027, y2026, old], [old, y2026, y2027]]) {
      const rateOn = (date: string) => resolveHourlyRate(worked("Senior Planner", date), tables).rate;
      expect(["2025-12-31", "2026-01-01", "2026-12-31", "2027-01-01"].map(rateOn)).toEqual([150, 180, 180, 200]);
    }
  });

  it("does not price from a table that has not started, or from one that was replaced", () => {
    const y2026 = table("2026", "2026-01-01", { "Senior Planner": 180, "Drone Pilot": 90 });
    const y2027 = table("2027", "2027-01-01", { "Senior Planner": 200 });
    expect(resolveHourlyRate(worked("Senior Planner", "2025-12-31"), [y2026, y2027]).rate).toBeNull();
    expect(resolveHourlyRate(worked("Drone Pilot", "2027-01-05"), [y2026, y2027]).rate).toBeNull();
  });

  it.each([null, "2026-01-01"])("gives no rate when two tables starting %s both list the category", (date) => {
    const tied = [table("A", date, { "Senior Planner": 180 }, ENGAGEMENT), table("B", date, { "Senior Planner": 185 }, ENGAGEMENT)];
    // The workspace default does not break the tie.
    expect(resolveHourlyRate(worked("Senior Planner"), [...tied, DEFAULT_TABLE])).toEqual({ rate: null, tables: tied });
    // Tables that start together but split the categories between them do not tie.
    const split = [tied[0], table("GIS", date, { "GIS Analyst": 140 }, ENGAGEMENT)];
    expect(resolveHourlyRate(worked("GIS Analyst"), split).rate).toBe(140);
  });
});

describe("isUnbilledTimeEntry", () => {
  it("counts billable, unstamped entries only", () => {
    expect(isUnbilledTimeEntry({ billable: true, billed_line_item_id: null })).toBe(true);
    expect(isUnbilledTimeEntry({})).toBe(true); // billable defaults true in the schema
    expect(isUnbilledTimeEntry({ billable: false })).toBe(false);
    expect(isUnbilledTimeEntry({ billed_line_item_id: "li-1" })).toBe(false);
  });
});

describe("groupUnbilledTime", () => {
  const base = { engagement_id: ENGAGEMENT, staff_id: "s1", labor_category: "Senior Planner", entry_date: "2026-07-01", hours: 1 };

  it("groups by staff and category with looked-up rates, leaving out billed and non-billable time", () => {
    const drafts = groupUnbilledTime(
      [
        { ...base, id: "t1", hours: 8 },
        { ...base, id: "t2", hours: 4.5 },
        { ...base, id: "t3", staff_id: "s2", labor_category: "Associate Planner", hours: 6 },
        { ...base, id: "t4", staff_id: "s2", labor_category: "Drone Pilot", hours: 3 },
        { ...base, id: "t5", billed_line_item_id: "li-9" },
        { ...base, id: "t6", billable: false },
      ],
      [ENGAGEMENT_TABLE, DEFAULT_TABLE],
      { s1: "J. Doe" }
    );

    const line = { unit_label: TIME_BILLING_UNIT_LABEL, deliverableId: null };
    expect(drafts).toEqual([
      { ...line, description: "Senior Planner: J. Doe", quantity: 12.5, unit_amount: 195, sourceTimeEntryIds: ["t1", "t2"] },
      { ...line, description: "Associate Planner", quantity: 6, unit_amount: 120, sourceTimeEntryIds: ["t3"] },
      { ...line, description: "Drone Pilot", quantity: 3, unit_amount: null, sourceTimeEntryIds: ["t4"] },
    ]);
  });

  it("splits hours worked on either side of a rate change", () => {
    const tables = [table("2027", "2027-01-01", { "Senior Planner": 200 }), table("2026", "2026-01-01", { "Senior Planner": 180 })];
    const drafts = groupUnbilledTime(
      [
        { ...base, id: "january", entry_date: "2027-01-04", hours: 2 },
        { ...base, id: "december", entry_date: "2026-12-30", hours: 5 },
      ],
      tables
    );
    expect(drafts.map((draft) => [draft.quantity, draft.unit_amount, draft.sourceTimeEntryIds])).toEqual([
      [2, 200, ["january"]],
      [5, 180, ["december"]],
    ]);
  });

  it("keeps each deliverable's hours on their own line", () => {
    const drafts = groupUnbilledTime(
      [
        { ...base, id: "t1", deliverable_id: "d1" },
        { ...base, id: "t2", deliverable_id: "d2" },
        { ...base, id: "t3", deliverable_id: "d1" },
        { ...base, id: "t4" },
      ],
      [ENGAGEMENT_TABLE]
    );
    expect(drafts.map((draft) => [draft.deliverableId, draft.sourceTimeEntryIds])).toEqual([
      ["d1", ["t1", "t3"]],
      ["d2", ["t2"]],
      [null, ["t4"]],
    ]);
  });
});

describe("summarizeUnbilledTime", () => {
  it("sums hours, counts entries and distinct staff, and finds the oldest date", () => {
    const summary = summarizeUnbilledTime([
      { id: "t1", staff_id: "s1", hours: 8, entry_date: "2026-07-03" },
      { id: "t2", staff_id: "s1", hours: "4.25", entry_date: "2026-06-15" },
      { id: "t3", staff_id: "s2", hours: 6, entry_date: "2026-07-10" },
      { id: "t4", staff_id: "s3", hours: 2, entry_date: "2026-05-01", billed_line_item_id: "li-1" },
      { id: "t5", staff_id: "s3", hours: 2, entry_date: "2026-05-02", billable: false },
    ]);

    expect(summary).toEqual({
      hours: 18.25,
      entryCount: 3,
      staffCount: 2,
      oldestEntryDate: "2026-06-15",
    });
  });

  it("is empty-safe", () => {
    expect(summarizeUnbilledTime([])).toEqual({
      hours: 0,
      entryCount: 0,
      staffCount: 0,
      oldestEntryDate: null,
    });
    expect(summarizeUnbilledTime(null).entryCount).toBe(0);
  });
});
