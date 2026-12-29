import { describe, expect, it } from "vitest";
import {
  buildDeadlineSheet,
  deadlineSheetCsv,
  deadlineSheetMonths,
  type DeadlineSheetAward,
  type DeadlineSheetSection,
} from "@/lib/grants/deadline-sheet";
import { fundingAwardObligationStanding } from "@/lib/programs/catalog";
import { calendarIn } from "./helpers/workspace-calendar";

const NOW = new Date("2026-12-24T20:00:00Z");
const PACIFIC = "America/Los_Angeles";

function award(id: string, overrides: Partial<DeadlineSheetAward> = {}): DeadlineSheetAward {
  return {
    id, projectId: `p-${id}`, projectName: "Main Street", title: `Award ${id}`,
    awardedAmount: 100000, matchAmount: 25000, matchPosture: "secured", currencyCode: "USD",
    obligationDueAt: null, obligatedOn: null, expenditureDeadlineAt: null,
    spendingStatus: "active", closureBasis: null, closedAt: null, riskFlag: "none", conditions: null, rescinded: false,
    ...overrides,
  };
}

const LATE = award("late", { obligationDueAt: "2026-12-01T20:00:00+00:00", awardedAmount: "100000.10", riskFlag: "critical" });
const SOON = award("soon", { obligationDueAt: "2027-01-23T20:00:00+00:00", awardedAmount: "50000.20" });
const SPEND = award("spend", { obligationDueAt: "2026-06-30T20:00:00+00:00", obligatedOn: "2026-05-02", expenditureDeadlineAt: "2027-03-31T00:00:00+00:00" });
const SPENT = award("spent", {
  obligationDueAt: "2026-06-30T20:00:00+00:00", expenditureDeadlineAt: "2026-11-30T00:00:00+00:00",
  spendingStatus: "fully_spent", closureBasis: "earned_coverage", closedAt: "2026-05-01T00:00:00+00:00",
});
const UNDATED = award("undated");
const NOTICE = award("notice", { conditions: "current", obligationDueAt: "2026-12-01T20:00:00+00:00", expenditureDeadlineAt: "2027-01-31T00:00:00+00:00" });
const ALL = [NOTICE, UNDATED, SPENT, SPEND, SOON, LATE];

const build = (awards: DeadlineSheetAward[], months: 3 | 6 | 12 = 6, timeZone = PACIFIC) =>
  buildDeadlineSheet(awards, { now: NOW, calendar: calendarIn(timeZone), months });
const ids = (section: DeadlineSheetSection) => section.rows.map((row) => row.award.id);
const csvLines = (awards: DeadlineSheetAward[]) =>
  deadlineSheetCsv(awards, { now: NOW, calendar: calendarIn(PACIFIC) }).trimEnd().split("\n");

describe("award deadline sheet", () => {
  it("puts each award in its list and leaves a finished one out", () => {
    const sheet = build(ALL);
    expect(ids(sheet.obligate)).toEqual(["late", "soon"]);
    expect(ids(sheet.spend)).toEqual(["spend"]);
    expect(ids(sheet.undated)).toEqual(["undated"]);
    expect(ids(sheet.conditions)).toEqual(["notice"]);
    expect(sheet.obligate.subtotals).toEqual([
      { currency: "USD", amount: 150000.3, amountMissing: 0, match: 50000, matchMissing: 0 },
    ]);
  });

  it("keeps an award's own dates until its reviewed notice is current", () => {
    // My Work and the reminder email still chase these dates, so the sheet does too.
    const pending = award("pending", { ...NOTICE, id: "pending", title: "Award pending", conditions: "pending", currencyCode: null });
    const sheet = build([pending]);
    expect([ids(sheet.obligate), ids(sheet.spend), ids(sheet.conditions)]).toEqual([["pending"], ["pending"], []]);
    expect(sheet.obligate.rows[0]).toMatchObject({ day: "2026-12-01", overdue: true });
    expect(fundingAwardObligationStanding(pending, NOW)).toMatchObject({ pastDue: true });
    expect(csvLines([pending])[1]).toBe(
      "Must be obligated; Must be spent,Main Street,Award pending,100000,Not recorded,25000,2026-12-01,Not recorded,2027-01-31,Active,No active risk,Yes"
    );
  });

  it("lists an award under both deadlines when neither has been met", () => {
    const both = award("both", { obligationDueAt: "2027-01-10T20:00:00+00:00", expenditureDeadlineAt: "2027-02-10T00:00:00+00:00" });
    const sheet = build([both]);
    expect([ids(sheet.obligate), ids(sheet.spend)]).toEqual([["both"], ["both"]]);
    expect(csvLines([both])[1]).toMatch(/^Must be obligated; Must be spent,/);
  });

  it("does not drop an obligated award with no spend-by date", () => {
    const obligated = award("obligated", { obligationDueAt: "2026-06-30T20:00:00+00:00", obligatedOn: "2026-05-02" });
    expect(ids(build([obligated]).undated)).toEqual(["obligated"]);
    // Its list's name stays true beside the obligation date it does have.
    expect(csvLines([obligated])[1]).toMatch(/^No open deadline recorded,.*,2026-06-30,2026-05-02,Not recorded,/);
  });

  it("does not print an upcoming obligation for a closed award with an unknown closure date", () => {
    const closed = { ...SOON, spendingStatus: "fully_spent" };
    expect(build([closed]).obligate.rows).toHaveLength(0);
    expect(csvLines([closed])).toHaveLength(1);
  });

  it("calls an obligation late exactly when My Work and the reminder do", () => {
    const closedLate = award("closed-late", { ...SPENT, id: "closed-late", closedAt: "2026-08-01T00:00:00+00:00" });
    const today = award("today", { obligationDueAt: "2026-12-24T19:59:00+00:00" });
    const tonight = award("tonight", { obligationDueAt: "2026-12-24T20:01:00+00:00" });
    const { rows } = build([LATE, SOON, closedLate, today, tonight]).obligate;
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      const standing = fundingAwardObligationStanding(row.award, NOW);
      expect(standing.state === "closed_before_deadline" ? null : standing.pastDue, row.award.id).toBe(row.overdue);
      expect(row.needsReview, row.award.id).toBe(row.award.id === "closed-late");
    }
    expect(rows.map((row) => row.award.id)).toEqual(["closed-late", "late", "today", "tonight", "soon"]);
  });

  it("puts a deadline on the workspace's own calendar day", () => {
    const evening = award("evening", { obligationDueAt: "2027-01-15T03:00:00+00:00" });
    expect(build([evening]).obligate.rows[0].day).toBe("2027-01-14");
    expect(build([evening], 6, "UTC").obligate.rows[0].day).toBe("2027-01-15");
    // A spend-by date is saved as a day, so it stays that day.
    expect(build([SPEND]).spend.rows[0].day).toBe("2027-03-31");
    expect(csvLines([evening])[1]).toContain(",2027-01-14,");
  });

  it("covers the months asked for, counts the rest and keeps every late one", () => {
    const at = (id: string, day: string) => award(id, { expenditureDeadlineAt: `${day}T00:00:00+00:00` });
    const awards = [at("old", "2025-01-01"), at("edge", "2027-03-24"), at("after", "2027-03-25"), at("far", "2028-01-01")];
    const three = build(awards, 3);
    expect(three.through).toBe("2027-03-24");
    expect(ids(three.spend)).toEqual(["old", "edge"]);
    expect(three.spend.laterCount).toBe(2);
    expect(ids(build(awards, 6).spend)).toEqual(["old", "edge", "after"]);

    const monthEnd = buildDeadlineSheet([], { now: new Date("2026-08-31T20:00:00Z"), calendar: calendarIn(PACIFIC), months: 6 });
    expect(monthEnd.through).toBe("2027-02-28");
    expect([deadlineSheetMonths("3"), deadlineSheetMonths("12"), deadlineSheetMonths("7"), deadlineSheetMonths(undefined)]).toEqual([3, 12, 6, 6]);
  });

  it("never adds two currencies together", () => {
    const canadian = award("cad", { obligationDueAt: "2027-01-20T20:00:00+00:00", currencyCode: "CAD", awardedAmount: 7000, matchAmount: 1000 });
    const american = award("usd", { obligationDueAt: "2027-01-20T20:00:00+00:00", currencyCode: "USD", awardedAmount: 9000, matchAmount: 2000 });
    expect(build([american, canadian]).obligate.subtotals).toEqual([
      { currency: "CAD", amount: 7000, amountMissing: 0, match: 1000, matchMissing: 0 },
      { currency: "USD", amount: 9000, amountMissing: 0, match: 2000, matchMissing: 0 },
    ]);
  });

  it("counts an amount nobody entered instead of adding a zero", () => {
    const blank = award("blank", { awardedAmount: "0.00", matchAmount: 0 });
    const noMatch = award("no-match", { matchAmount: 0, matchPosture: "not_required" });
    expect(build([blank, noMatch]).undated.subtotals).toEqual([
      { currency: "USD", amount: 100000, amountMissing: 1, match: 0, matchMissing: 1 },
    ]);
    expect(build([blank]).undated.subtotals[0]).toMatchObject({ amount: null, match: null });
    expect(csvLines([blank])[1]).toBe(
      "No open deadline recorded,Main Street,Award blank,Not recorded,USD,$0.00 or not entered,Not recorded,Not recorded,Not recorded,Active,No active risk,No"
    );
  });

  it("takes a zero match as entered once the award's terms are current", () => {
    // The award form's own status for a match nobody has typed.
    const zero = { matchAmount: "0.00", matchPosture: "partial" };
    const typed = award("typed", { ...zero, conditions: "current" });
    const unknown = award("unknown", { ...zero, currencyCode: "EUR" });
    const waiting = award("waiting", { ...zero, conditions: "pending", currencyCode: null });

    expect(build([typed]).conditions.subtotals[0]).toMatchObject({ match: 0, matchMissing: 0 });
    expect(build([unknown, waiting]).undated.subtotals.map((total) => [total.match, total.matchMissing])).toEqual([[null, 1], [null, 1]]);
    const [, ...lines] = csvLines([typed, unknown, waiting]);
    expect(lines.map((line) => line.split(",")[5])).toEqual(["0.00", "\u20ac0.00 or not entered", "0.00 or not entered"]);
  });

  it("says an award is rescinded, on its own list and in no total", () => {
    const gone = award("gone", { conditions: "current", rescinded: true, obligationDueAt: "2026-12-01T20:00:00+00:00" });
    const sheet = build([NOTICE, gone, award("gone-closed", { rescinded: true, spendingStatus: "fully_spent" })]);
    expect([ids(sheet.conditions), ids(sheet.rescinded), ids(sheet.obligate)]).toEqual([["notice"], ["gone"], []]);
    expect(sheet.rescinded.subtotals).toEqual([]);
    expect(sheet.conditions.subtotals).toMatchObject([{ amount: 100000 }]);
    expect(csvLines([gone])[1]).toBe(
      "Rescinded by the funder,Main Street,Award gone,100000,USD,25000,See award conditions,Not recorded,See award conditions,Rescinded,No active risk,Yes"
    );
  });

  it("writes one line for every open award, whatever months the page shows", () => {
    const far = award("far", { title: "=1+1", expenditureDeadlineAt: "2031-01-01T00:00:00+00:00" });
    const lines = csvLines([...ALL, far]);
    expect(lines[0]).toBe(
      "Section,Project,Award,Amount,Currency,Match,Obligation due,Obligated on,Spend by,Status,Risk flag,Check award conditions"
    );
    expect(lines).toHaveLength(7);
    expect(lines).toContain("Must be spent,Main Street,'=1+1,100000,USD,25000,Not recorded,Not recorded,2031-01-01,Active,No active risk,No");
    expect(lines).toContain("Must be spent,Main Street,Award spend,100000,USD,25000,2026-06-30,2026-05-02,2027-03-31,Active,No active risk,No");
    expect(lines).toContain("Check award conditions,Main Street,Award notice,100000,USD,25000,See award conditions,Not recorded,See award conditions,Active,No active risk,Yes");
    expect(lines.join("\n")).not.toContain("Award spent");
  });
});
