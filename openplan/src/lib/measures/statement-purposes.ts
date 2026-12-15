import { roundCurrencyAmount } from "@/lib/invoicing/invoice-records";
import { isNarrativeRule, parseMeasureAllocationRule, type MeasureAllocationRule } from "./allocation";
import { buildMeasureClaimLedger, type MeasureClaimRecord } from "./claims";
import {
  resolveAllocationRuleInForce,
  type MeasureAllocationRecord,
  type MeasureAllocationRuleRecord,
  type MeasureFundPeriodRecord,
} from "./fund";
import { formatOversightMoney, type OversightCategoryRow } from "./oversight";

type StatementPeriod = MeasureFundPeriodRecord & { id: string };
type PurposeInput = {
  periods: readonly StatementPeriod[];
  allocations: readonly MeasureAllocationRecord[];
  allocationsAvailable?: boolean;
  claims: readonly MeasureClaimRecord[];
  rules: readonly MeasureAllocationRuleRecord[];
  currencyCode: string;
};

/** A recalculation replaces the allocation link. It cannot reconstruct the rule used to file a claim. */
function purposeHistory(rules: readonly MeasureAllocationRuleRecord[]) {
  const byId = new Map<string, MeasureAllocationRule>();
  const labels = new Map<string, string>();
  const changed = new Map<string, string>();
  let uncertainFrom: string | undefined;
  for (const version of [...rules].sort((a, b) => a.effective_from.localeCompare(b.effective_from))) {
    let rule;
    try {
      rule = parseMeasureAllocationRule(version.rule);
    } catch {
      uncertainFrom ??= version.effective_from;
      continue;
    }
    byId.set(version.id, rule);
    if (isNarrativeRule(rule)) {
      // Manual categories from a narrative cannot establish a historical label.
      uncertainFrom ??= version.effective_from;
      continue;
    }
    for (const category of rule.categories) {
      const prior = labels.get(category.id);
      if (prior !== undefined && prior !== category.label && !changed.has(category.id)) {
        changed.set(category.id, version.effective_from);
      }
      labels.set(category.id, category.label);
    }
  }
  return {
    byId,
    ambiguous(id: string, start: string | null | undefined) {
      const change = changed.get(id);
      return !start || (change !== undefined && change <= start) ||
        (uncertainFrom !== undefined && uncertainFrom <= start);
    },
  };
}

/** A category code can change meaning after an amendment. Never pool it across periods. */
export function statementPurposes({ periods, allocations, allocationsAvailable = true, claims, rules, currencyCode }: PurposeInput) {
  const rows: OversightCategoryRow[] = [];
  const narratives: { periodLabel: string; text: string; linked: boolean }[] = [];
  let setAsideShownTotal: number | null = null;
  const groups = new Map(periods.map((period) => [
    period.id, { allocations: [] as MeasureAllocationRecord[], claims: [] as MeasureClaimRecord[] },
  ]));
  for (const line of allocations) {
    const group = groups.get(line.period_id);
    if (!group || !line.category_id?.trim()) return null;
    group.allocations.push(line);
  }
  for (const claim of claims) {
    const group = claim.period_id && groups.get(claim.period_id);
    if (!group || !claim.category_id?.trim()) return null;
    group.claims.push(claim);
  }

  const history = purposeHistory(rules);
  for (const period of periods) {
    const group = groups.get(period.id)!;
    if (group.claims.some((claim) => claim.fiscal_year_label !== period.fiscal_year_label)) return null;
    const periodLedger = buildMeasureClaimLedger({
      periods: [period],
      claimRead: { ok: true, claims: group.claims },
      allocations: group.allocations,
    });
    if (!periodLedger.ok || periodLedger.ledger.allocationsWithUnknownPeriodCount) return null;
    const totals = new Map(periodLedger.ledger.categoryTotals.map((total) => [total.categoryId, total]));
    if (!totals.size) continue;

    // A later backdated rule must not relabel a distribution already on file.
    const saved = new Set(group.allocations.flatMap((line) => line.allocation_rule_id ? [line.allocation_rule_id] : []));
    const unlinked = group.allocations.some((line) => !line.allocation_rule_id);
    if (saved.size > 1 || (unlinked && saved.size > 0)) return null;
    const [ruleId] = saved;
    const effective = period.period_start ? resolveAllocationRuleInForce(rules, period.period_start) : null;
    // A failed read cannot establish that no period rule was saved.
    const versionId = allocationsAvailable ? (ruleId ?? effective?.id) : undefined;
    const rule = versionId ? history.byId.get(versionId) : null;
    if ((ruleId || versionId) && !rule) return null;
    const periodLabel = period.period_label || period.period_start || "Unnamed period";
    if (rule && isNarrativeRule(rule)) {
      narratives.push({ periodLabel, text: rule.text, linked: Boolean(ruleId) });
    }
    // A manually entered line without a rule link remains unverified even
    // when a later amendment happens to use the same category code.
    const categories = !unlinked && rule && !isNarrativeRule(rule) ? rule.categories : [];
    const known = new Map(categories.map((category) => [category.id, category]));
    for (const id of new Set([...known.keys(), ...totals.keys()])) {
      const category = known.get(id);
      const amount = totals.get(id);
      const allocated = amount?.allocatedAmount ?? null;
      if (allocated !== null) setAsideShownTotal = roundCurrencyAmount((setAsideShownTotal ?? 0) + allocated);
      // Claims record a category code but no rule version. After a backdated
      // amendment the saved distribution establishes only the set-aside label.
      const splitClaim = Boolean(category && amount?.claimedGross && (
        (ruleId && ruleId !== effective?.id) || history.ambiguous(id, period.period_start)
      ));
      rows.push({
        periodLabel,
        categoryId: id,
        label: category?.label ?? id,
        purposeUnconfirmed: !category,
        claimPurposeUnconfirmed: !allocationsAvailable,
        ruleNote: unlinked ? "No rule was saved with this allocation. Check the original record." :
          !category ? "No matching purpose in a recorded rule" :
          versionId && versionId !== effective?.id ? "Uses the rule saved with the allocation. Check its effective date." :
          !ruleId && amount?.claimedGross && !splitClaim ? "Uses the rule now listed for this period. The claim has no saved rule version." : undefined,
        shareText: !allocationsAvailable ? "Could not be loaded" : category ? `${category.percentOfAllocable}% of what is left to divide` : "No percentage on record",
        setAsideText: allocated === null ? null : formatOversightMoney(allocated, currencyCode),
        setAsideUnavailable: !allocationsAvailable,
        claimedText: splitClaim ? "See separate claim amount" : formatOversightMoney(amount?.claimedGross ?? 0, currencyCode),
        isStaffEntered: amount?.hasManualAllocation ?? false,
      });
      if (splitClaim && amount) {
        rows.push({
          periodLabel,
          categoryId: id,
          label: `Claim purpose unconfirmed (${id})`,
          purposeUnconfirmed: true,
          claimPurposeUnconfirmed: true,
          ruleNote: "The claim has no saved rule version. Check the original request before assigning a purpose.",
          shareText: "Unconfirmed",
          setAsideText: "Shown separately",
          setAsideUnavailable: false,
          claimedText: formatOversightMoney(amount.claimedGross, currencyCode),
          isStaffEntered: false,
        });
      }
    }
  }
  return { rows, setAsideShownTotal, narratives };
}
