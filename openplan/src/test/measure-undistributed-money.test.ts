import { describe, expect, it } from "vitest";
import { allocateMeasureReceipt, isNarrativeRule, parseMeasureAllocationRule } from "@/lib/measures/allocation";
import type { MeasureAllocationRecord, MeasureAllocationRuleRecord } from "@/lib/measures/fund";
import { undistributedInAllocation, undistributedMoney } from "@/lib/measures/undistributed";

/**
 * Money a period could not distribute, worked out from saved rows alone. The
 * edition a period used was never saved, so these cover both sides of that:
 * what the records establish, and what they must stay silent about.
 */
const BEFORE = "2026-10-01T09:00:00+00:00";
const SAVED = "2026-10-02T09:00:00.25+00:00";
const AFTER = "2026-11-03T09:00:00+00:00";
const recipient = (id: string, name: string, change = {}) =>
  ({ id, name, is_active: true, created_at: BEFORE, updated_at: BEFORE, ...change });
const recipients = [
  recipient("r-a", "Alder"), recipient("r-b", "Birch"), recipient("r-old", "Closed district", { is_active: false }),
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
  stated_by: null, stated_on: null, created_at: SAVED, ...change,
});
const figure = (recipient_id: string, vintage_label: string, basis_id = "population", basis_value = "100") =>
  ({ recipient_id, basis_id, vintage_label, basis_value, created_at: BEFORE });
const late = (recipient_id: string, vintage_label: string) => ({ ...figure(recipient_id, vintage_label), created_at: AFTER });
const reasonFor = (basisValues: ReturnType<typeof figure>[], category = streets, everyone = recipients) => {
  const held = undistributedMoney([row()], [version(descriptor(category))], { recipients: everyone, basisValues });
  // Whatever the reason, the purpose and the amount are always stated.
  expect(held).toMatchObject([{ categoryLabel: "Local roads", amount: 1094822.52 }]);
  return held[0].reason;
};

describe("money a saved period could not distribute", () => {
  it("names the purpose, the amount and the one recipient with no figure", () => {
    expect(undistributedMoney([row()], [version(descriptor())], { recipients, basisValues: [figure("r-a", "2025")] }))
      .toEqual([{ periodId: "p", categoryId: "streets", categoryLabel: "Local roads", amount: 1094822.52,
        reason: "Missing Population figure in every edition: Birch." }]);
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

  it("names a recipient only when it had no figure under any edition", () => {
    expect(reasonFor([figure("r-a", "2020"), figure("r-a", "2025")])).toBe("Missing Population figure in every edition: Birch.");
    // Alder lacks one edition and Birch the other. The saved row cannot say which was used.
    expect(reasonFor([figure("r-a", "2020"), figure("r-b", "2025")])).toBeNull();
  });

  it("names nobody when an edition on record was complete, because a mistyped one may have caused it", () => {
    const complete = [figure("r-a", "2025"), figure("r-b", "2025")];
    expect(reasonFor(complete)).toBeNull();
    expect(reasonFor([...complete, figure("r-a", "2026")])).toBeNull();
  });

  it("names nobody once a figure is recorded after the period was saved", () => {
    // Birch's 2025 figure came later, and then 2026 was started with Birch alone.
    expect(reasonFor([figure("r-a", "2025"), late("r-b", "2025"), late("r-b", "2026")])).toBeNull();
    // Alder's figure may have been removed and stated again, so it cannot be called missing.
    expect(reasonFor([late("r-a", "2025")])).toBeNull();
  });

  it("never blames a recipient that joined after the period was saved", () => {
    const joined = [...recipients, recipient("r-c", "Cedar", { created_at: AFTER, updated_at: AFTER })];
    expect(reasonFor([figure("r-a", "2025"), late("r-b", "2025")], streets, joined)).toBeNull();
    // Cedar changes nothing about what was already missing, with or without a figure of its own.
    expect(reasonFor([figure("r-a", "2025")], streets, joined)).toBe("Missing Population figure in every edition: Birch.");
    expect(reasonFor([figure("r-a", "2025"), late("r-c", "2025")], streets, joined)).toBe("Missing Population figure in every edition: Birch.");
  });

  it("names nobody when a recipient was changed after the period was saved", () => {
    // Birch may have been retired or brought back since, so who shared the money is not known.
    for (const is_active of [true, false]) {
      expect(reasonFor([figure("r-a", "2025")], streets,
        [recipients[0], recipient("r-b", "Birch", { is_active, updated_at: AFTER })])).toBeNull();
    }
  });

  it("says every recipient when no figure was ever recorded", () => {
    expect(reasonFor([])).toBe("Missing Population figure in every edition: every recipient.");
  });

  it("does not blame a missing figure when the guaranteed minimums or a zero total are enough", () => {
    const floored = { ...streets, distribution: { ...streets.distribution,
      minimumPerRecipient: { amountPerPeriod: 900000, statedRuleNote: "No area receives less." } } };
    expect(reasonFor([figure("r-a", "2020"), figure("r-b", "2020")], floored)).toBeNull();
    expect(reasonFor([figure("r-a", "2020", "population", "0"), figure("r-b", "2020", "population", "0")])).toBeNull();
  });

  it("names both figures a weighted purpose needs", () => {
    const weighted = { ...streets, distribution: { kind: "return_to_source",
      factors: [{ basisId: "population", weight: 50 }, { basisId: "miles", weight: 50 }] } };
    expect(reasonFor([figure("r-a", "2025"), figure("r-b", "2025"), figure("r-a", "2025", "miles")], weighted))
      .toBe("Missing Population or Road miles figure in every edition: Birch.");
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
