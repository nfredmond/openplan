import { describe, expect, it } from "vitest";
import { allocateMeasureReceipt, isNarrativeRule, parseMeasureAllocationRule } from "@/lib/measures/allocation";
import type { MeasureAllocationRecord, MeasureAllocationRuleRecord } from "@/lib/measures/fund";
import { undistributedInAllocation, undistributedMoney } from "@/lib/measures/undistributed";

/**
 * Money a period could not distribute, worked out from saved rows alone. The
 * edition a period used was never saved, so these cover both sides of that:
 * what the records establish, and what they must stay silent about.
 */
const recipients = [
  { id: "r-a", name: "Alder", is_active: true },
  { id: "r-b", name: "Birch", is_active: true },
  { id: "r-old", name: "Closed district", is_active: false },
];
const streets = { id: "streets", label: "Local roads", percentOfAllocable: 65,
  distribution: { kind: "return_to_source", basisId: "population" } as Record<string, unknown> };
const descriptor = (category = streets) => ({
  version: 1, offTheTop: [], reserves: [],
  categories: [category, { id: "transit", label: "Transit", percentOfAllocable: 35, distribution: { kind: "pooled" } }],
  basisDefinitions: [
    { id: "population", label: "Population", statedSourceNote: "State estimate" },
    { id: "miles", label: "Road miles", statedSourceNote: "Road log" },
  ],
});
const version = (rule: unknown): MeasureAllocationRuleRecord =>
  ({ id: "rule", measure_fund_id: "fund", rule, effective_from: "2026-07-01", adopted_note: "", stated_by: "", stated_on: "" });
const row = (change: Partial<MeasureAllocationRecord> = {}): MeasureAllocationRecord => ({
  id: "row", measure_fund_id: "fund", period_id: "p", category_id: "streets", recipient_id: null,
  allocation_rule_id: "rule", amount: "1094822.52", computation_basis: "descriptor", rationale: null,
  stated_by: null, stated_on: null, ...change,
});
const figure = (recipient_id: string, vintage_label: string, basis_id = "population", basis_value = "100") =>
  ({ recipient_id, basis_id, vintage_label, basis_value });
const reasonFor = (basisValues: ReturnType<typeof figure>[], category = streets) =>
  undistributedMoney([row()], [version(descriptor(category))], { recipients, basisValues })[0]?.reason;

describe("money a saved period could not distribute", () => {
  it("names the purpose, the amount and the one recipient with no figure", () => {
    expect(undistributedMoney([row()], [version(descriptor())], { recipients, basisValues: [figure("r-a", "2025")] }))
      .toEqual([{ periodId: "p", categoryId: "streets", categoryLabel: "Local roads", amount: 1094822.52,
        reason: "Missing Population figure (2025): Birch." }]);
  });

  it("counts only money the ordinance shares among recipients and nobody was given", () => {
    const found = (change: Partial<MeasureAllocationRecord>, rule: unknown = descriptor()) =>
      undistributedMoney([row(change)], [version(rule)]);
    expect(found({})).toHaveLength(1);
    expect(found({ category_id: "transit" })).toEqual([]);
    expect(found({ recipient_id: "r-a" })).toEqual([]);
    expect(found({ computation_basis: "manual" })).toEqual([]);
    expect(found({ allocation_rule_id: null })).toEqual([]);
    expect(found({ amount: "0.00" })).toEqual([]);
    expect(found({}, { version: 99 })).toEqual([]);
    expect(found({}, { version: 1, kind: "narrative", text: "By resolution." })).toEqual([]);
  });

  it("names a recipient only when every edition that could be at fault lacks its figure", () => {
    const complete = [figure("r-a", "2020"), figure("r-b", "2020")];
    // Only 2025 would leave the money undistributed, so 2020 does not clear Birch.
    expect(reasonFor([...complete, figure("r-a", "2025")])).toBe("Missing Population figure (2025): Birch.");
    // Alder lacks one edition and Birch the other. The saved row cannot say which was used.
    expect(reasonFor([figure("r-a", "2020"), figure("r-b", "2025")])).toBeNull();
    // Every recorded edition works now, so the records no longer show what was missing.
    expect(reasonFor(complete)).toBeNull();
  });

  it("says every recipient when no figure was ever recorded", () => {
    expect(reasonFor([])).toBe("Missing Population figure: every recipient.");
  });

  it("does not blame a missing figure when the guaranteed minimums or a zero total are enough", () => {
    const floored = { ...streets, distribution: { ...streets.distribution,
      minimumPerRecipient: { amountPerPeriod: 900000, statedRuleNote: "No area receives less." } } };
    expect(reasonFor([figure("r-a", "2020"), figure("r-b", "2020"), figure("r-a", "2025")], floored)).toBeNull();
    expect(reasonFor([figure("r-a", "2020", "population", "0"), figure("r-b", "2020", "population", "0"),
      figure("r-a", "2025")])).toBeNull();
  });

  it("names both figures a weighted purpose needs", () => {
    const weighted = { ...streets, distribution: { kind: "return_to_source",
      factors: [{ basisId: "population", weight: 50 }, { basisId: "miles", weight: 50 }] } };
    expect(reasonFor([figure("r-a", "2025"), figure("r-b", "2025"), figure("r-a", "2025", "miles")], weighted))
      .toBe("Missing Population or Road miles figure (2025): Birch.");
  });
});

describe("money the allocation just made could not distribute", () => {
  it("states the edition that was typed, even one nobody recorded", () => {
    const rule = parseMeasureAllocationRule(descriptor());
    if (isNarrativeRule(rule)) throw new Error("unreachable");
    const apply = (basisVintageLabel: string) => {
      const outcome = allocateMeasureReceipt({ rule, receiptAmount: "1000.00", recipients, basisVintageLabel,
        basisValues: [figure("r-a", "2025"), figure("r-b", "2025"), figure("r-a", "2026")] });
      if (!outcome.ok) throw new Error(outcome.message);
      return undistributedInAllocation(rule, outcome.allocation, "p", recipients);
    };
    expect(apply("2025")).toEqual([]);
    expect(apply("2026")).toMatchObject([{ categoryLabel: "Local roads", amount: 650,
      reason: "Missing Population figure (2026): Birch." }]);
    expect(apply("1999")).toMatchObject([{ reason: "Missing Population figure (1999): every recipient." }]);
  });
});
