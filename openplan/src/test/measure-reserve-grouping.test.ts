import { describe, expect, it } from "vitest";
import { buildMeasureDivisionSummary } from "@/lib/measures/oversight";
import { buildMeasureAnnualStatementHtml } from "@/lib/measures/oversight-statement";
import { buildMeasureReceiptLedger, type MeasureReserveRecord, type MeasureOffTheTopTakeRecord } from "@/lib/measures/receipts";

const periods = [
  { id: "q1", period_label: "FY26 Q1", received_amount: "1000.00" },
  { id: "q2", period_label: "FY26 Q2", received_amount: "1000.00" },
];
const first: MeasureReserveRecord = {
  period_id: "q1", reserve_id: "reused", label: "Emergency reserve",
  basis_kind: "gross", basis_category_id: null, basis_category_label: null,
  percent: "10.0000", basis_amount: "1000.00", amount: "100.00", computed_amount: "100.00",
};
const second: MeasureReserveRecord = { ...first, period_id: "q2" };

function division(reserves: MeasureReserveRecord[], takes: MeasureOffTheTopTakeRecord[] = []) {
  const ledger = buildMeasureReceiptLedger({ periodRead: { ok: true, periods } });
  if (!ledger.ok) throw new Error("fixture receipt ledger failed");
  const result = buildMeasureDivisionSummary({
    currencyCode: "USD", receiptLedger: ledger.ledger,
    allocations: periods.map((period) => ({ period_id: period.id, amount: "900.00" })),
    takeRead: { ok: true, takes }, reserveRead: { ok: true, reserves },
    setAsideShownTotal: 1800, allocatedTotal: 1800,
  });
  if (!result.ok || result.value.kind !== "divided") throw new Error("fixture division failed");
  return result.value;
}

function plain(text: string) { return text.replaceAll("\u00a0", " "); }

describe("reserve grouping preserves recorded terms", () => {
  it("keeps reused IDs with different purposes and bases separate without losing money", () => {
    const value = division([first, {
      ...second, label: "Bus replacement", basis_kind: "category", basis_category_id: "transit",
      basis_category_label: "Transit", percent: "5", amount: "50", computed_amount: "50",
    }]);
    expect(value.reserves).toHaveLength(2);
    expect(value.reserves.map((row) => [row.label, plain(row.amountText), row.heldOutOfText])).toEqual([
      ["Emergency reserve", "USD 100.00", "Everything that came in"],
      ["Bus replacement", "USD 50.00", "Transit"],
    ]);
    expect(plain(value.reserves[0].noteSentence ?? "")).toContain("10% of USD 1,000.00");
    expect(plain(value.reserves[1].noteSentence ?? "")).toContain("5% of USD 1,000.00");
    expect(value.reserves[0].noteSentence).toContain("FY26 Q1");
    expect(value.reserves[1].noteSentence).toContain("FY26 Q2");
    expect(plain(value.heldBack.amountText)).toBe("USD 150.00");
    expect(plain(value.leftToDivide.amountText)).toBe("USD 1,850.00");
  });

  it.each([
    ["description", { label: "Disaster reserve" }],
    ["rate", { percent: "5" }],
    ["basis type", { basis_kind: "after_off_the_top" }],
    ["missing description", { label: null }],
    ["missing rate", { percent: null }],
    ["blank rate", { percent: " " }],
    ["malformed rate", { percent: "10 unknown" }],
    ["rate above 100 percent", { percent: "101" }],
    ["missing basis type", { basis_kind: null }],
    ["unknown basis type", { basis_kind: "unassessed" }],
    ["missing basis amount", { basis_amount: null }],
    ["malformed basis amount", { basis_amount: "1000 unknown" }],
    ["missing computed amount", { computed_amount: null }],
    ["malformed computed amount", { computed_amount: "100 unknown" }],
  ] satisfies Array<[string, Partial<MeasureReserveRecord>]>) ("separates %s in both input orders", (_name, change) => {
    for (const rows of [[first, { ...second, ...change }], [{ ...second, ...change }, first]]) {
      const value = division(rows);
      expect(value.reserves).toHaveLength(2);
      expect(plain(value.heldBack.amountText)).toBe("USD 200.00");
      expect(value.heldBack.isFloor).toBe(false);
      expect(value.reserves.map((row) => row.noteSentence).join(" ")).toContain("FY26 Q1");
      expect(value.reserves.map((row) => row.noteSentence).join(" ")).toContain("FY26 Q2");
    }
  });

  it.each([
    ["purpose ID", { basis_category_id: "streets" }],
    ["purpose label", { basis_category_label: "Bus service" }],
    ["missing purpose ID", { basis_category_id: null }],
    ["missing purpose label", { basis_category_label: null }],
  ] satisfies Array<[string, Partial<MeasureReserveRecord>]>) ("separates category reserves with a changed %s", (_name, change) => {
    const category = { ...first, basis_kind: "category", basis_category_id: "transit", basis_category_label: "Transit" };
    const value = division([category, { ...category, period_id: "q2", ...change }]);
    expect(value.reserves).toHaveLength(2);
    expect(plain(value.heldBack.amountText)).toBe("USD 200.00");
  });

  it.each([
    { percent: null }, { percent: "10 unknown" }, { percent: "101" },
    { basis_amount: null }, { basis_amount: "1000 unknown" },
    { basis_kind: null }, { basis_kind: "unassessed" },
    { basis_kind: "category", basis_category_id: null, basis_category_label: "Transit" },
    { basis_kind: "category", basis_category_id: "transit", basis_category_label: null },
  ] satisfies Partial<MeasureReserveRecord>[]) ("does not establish a rate over incomplete terms: %j", (change) => {
    const row = division([{ ...first, ...change }]).reserves[0];
    expect(row.noteSentence ?? "").not.toContain("The ordinance sets this at");
  });

  it("does not substitute a reserve ID for a missing public purpose", () => {
    const row = division([{ ...first, label: null }]).reserves[0];
    expect(row.label).toBe("Reserve purpose not recorded");
  });

  it("does not lose readable money when the reserve ID is missing", () => {
    const value = division([{ ...first, reserve_id: null }]);
    expect(value.reserves).toHaveLength(1);
    expect(plain(value.heldBack.amountText)).toBe("USD 100.00");
  });

  it("aggregates unchanged terms and equivalent numeric spellings across periods", () => {
    const value = division([first, { ...second, percent: 10, basis_amount: "2000", amount: "200", computed_amount: "200" }]);
    expect(value.reserves).toHaveLength(1);
    expect(value.reserves[0].reserveId).toBe("reused");
    expect(plain(value.reserves[0].amountText)).toBe("USD 300.00");
    expect(plain(value.reserves[0].noteSentence ?? "")).toBe("The ordinance sets this at 10% of USD 3,000.00.");
    expect(plain(value.leftToDivide.amountText)).toBe("USD 1,700.00");
  });

  it("keeps the computed and held amounts distinct without inventing a missing computation", () => {
    const known = division([{ ...first, computed_amount: "120" }, second]);
    expect(plain(known.reserves[0].noteSentence ?? "")).toContain("own working came to USD 220.00; USD 200.00 was kept back");
    const unknown = division([{ ...first, computed_amount: null }]);
    expect(unknown.reserves[0].noteSentence ?? "").not.toContain("own working");
  });

  it("retains unreadable-amount coverage and excludes undivided periods", () => {
    const value = division([first, { ...second, amount: "-1" }, { ...second, period_id: "undivided", amount: "999" }]);
    expect(plain(value.heldBack.amountText)).toBe("USD 100.00");
    expect(value.heldBack.isFloor).toBe(true);
    expect(value.heldBack.coverageSentence).toContain("could not be read");
    expect(value.leftToDivide.coverageSentence).toContain("could be lower");
    expect(value.reserves).toHaveLength(1);
    const empty = division([]);
    expect(plain(empty.heldBack.amountText)).toBe("USD 0.00");
    expect(empty.heldBack.isFloor).toBe(false);
    expect(empty.noReservesSentence).toBe("No reserves are recorded for these periods.");
  });

  it("treats a partially numeric reserve amount as unreadable", () => {
    const value = division([{ ...first, amount: "100 unknown" }]);
    expect(value.reserves).toHaveLength(0);
    expect(value.heldBack.isFloor).toBe(true);
    expect(plain(value.heldBack.amountText)).toBe("USD 0.00");
  });

  it("prints each changed reserve's description, source, rate and period in the statement", () => {
    const value = division([first, {
      ...second, label: "Bus replacement", basis_kind: "category", basis_category_id: "transit",
      basis_category_label: "Transit", percent: "5", amount: "50", computed_amount: "50",
    }]);
    const html = buildMeasureAnnualStatementHtml({
      measureTitle: "Test fund", agencyName: null, fiscalYearLabel: "FY 2026", rateLabel: null,
      ordinanceReference: null, coverage: {
        periodsIncluded: ["FY26 Q1", "FY26 Q2"], unreportedPeriods: [], spanText: null, cadenceLabel: null,
      }, received: value.received, askedFor: value.takenOut, paidOut: value.takenOut,
      division: value, categories: [], recipients: [], moe: { rows: [], summarySentence: "Not assessed" },
      hasStaffEnteredAmounts: false, generatedOnText: "December 15, 2026",
    });
    const rows = html.match(/<tr[\s>][\s\S]*?<\/tr>/g) ?? [];
    const emergency = plain(rows.find((row) => row.includes("Emergency reserve")) ?? "");
    const bus = plain(rows.find((row) => row.includes("Bus replacement")) ?? "");
    expect(emergency).toContain("USD 100.00");
    expect(emergency).toContain("Everything that came in");
    expect(emergency).toContain("10% of USD 1,000.00");
    expect(emergency).toContain("FY26 Q1");
    expect(bus).toContain("USD 50.00");
    expect(bus).toContain("Transit");
    expect(bus).toContain("5% of USD 1,000.00");
    expect(bus).toContain("FY26 Q2");
  });
});

describe("deductions retain their recorded purpose and limit", () => {
  const q1 = {
    period_id: "q1", off_the_top_id: "shared", label: "Administration", amount: "100",
    uncapped_amount: "100", cap_amount: "120.00", cap_basis: "per_period", cap_status: "within_cap",
  };
  const q2 = { ...q1, period_id: "q2", amount: "50", uncapped_amount: "50" };

  it.each([
    ["purpose", { label: "Independent audit" }],
    ["limit", { cap_amount: "250" }],
    ["window", { cap_basis: "fiscal_year" }],
    ["unchecked annual limit", { cap_status: "not_evaluable" }],
    ["missing comparison", { uncapped_amount: null }],
  ] satisfies Array<[string, Partial<MeasureOffTheTopTakeRecord>]>)("separates a changed %s", (_name, patch) => {
    const line = { ...q2, ...patch };
    for (const order of [[q1, line], [line, q1]]) {
      const data = division([], order);
      expect(data.clauses).toHaveLength(2);
      const earlier = data.clauses.find((row) => row.noteSentence?.includes("FY26 Q1"));
      const later = data.clauses.find((row) => row.noteSentence?.includes("FY26 Q2"));
      expect(earlier?.label).toBe("Administration");
      expect(later?.label).toBe(line.label);
      expect(plain(earlier?.amountText ?? "")).toBe("USD 100.00");
      expect(plain(later?.amountText ?? "")).toBe("USD 50.00");
      expect(plain(data.takenOut.amountText)).toBe("USD 150.00");
      expect(plain(data.leftToDivide.amountText)).toBe("USD 1,850.00");
    }
  });

  it("combines matching deductions while preserving a recorded limit", () => {
    const data = division([], [q1, { ...q2, cap_amount: "120", uncapped_amount: "75", cap_status: "capped" }]);
    expect(data.clauses).toHaveLength(1);
    expect(plain(data.clauses[0].amountText)).toBe("USD 150.00");
    expect(plain(data.clauses[0].noteSentence ?? "")).toContain("USD 175.00");
    expect(data.clauses[0].noteSentence).toContain("sets a limit");
  });

  it("retains a deduction with a missing label without displaying its internal code", () => {
    const data = division([], [{ ...q1, label: null, off_the_top_id: "private-id" },
      { ...q2, label: null, off_the_top_id: "" }]);
    expect(plain(data.takenOut.amountText)).toBe("USD 150.00");
    expect(data.clauses.every((line) => line.label === "Deduction purpose not recorded")).toBe(true);
  });

  it("identifies an unreadable deduction without counting a partial number", () => {
    const data = division([], [q1, { ...q2, amount: "50 unknown" }]);
    expect(plain(data.takenOut.amountText)).toBe("USD 100.00");
    expect(data.takenOut.isFloor).toBe(true);
  });
});
