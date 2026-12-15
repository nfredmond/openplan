import { isNarrativeRule, parseMeasureAllocationRule, type MeasureAllocationRule } from "./allocation";
import { resolveMeasureClaimCategories, type MeasureClaimCategoryResolution } from "./claims";
import { resolveAllocationRuleInForce, type MeasureAllocationRecord, type MeasureAllocationRuleRecord } from "./fund";

type PeriodRule =
  | { ok: true; rule: MeasureAllocationRule | null }
  | { ok: false; reason: "rule_unreadable"; message: string };

export type PeriodClaimCategories = MeasureClaimCategoryResolution | Extract<PeriodRule, { ok: false }>;

/** A missing rule permits documented manual allocations. A damaged rule cannot establish eligibility. */
export function readPeriodRule(
  versions: readonly Pick<MeasureAllocationRuleRecord, "effective_from" | "rule">[],
  start: string
): PeriodRule {
  const version = resolveAllocationRuleInForce(versions, start);
  if (!version) return { ok: true, rule: null };
  try {
    return { ok: true, rule: parseMeasureAllocationRule(version.rule) };
  } catch {
    return {
      ok: false,
      reason: "rule_unreadable",
      message: "The allocation rule for this period could not be read. Check the recorded rule before filing a claim.",
    };
  }
}

/** Only staff-entered lines identify categories in the absence of a structured rule. */
export function manualCategoriesByPeriod(
  allocations: readonly Pick<MeasureAllocationRecord, "period_id" | "category_id" | "computation_basis">[]
) {
  const ids = new Map<string, string[]>();
  for (const line of allocations) {
    if (line.computation_basis !== "manual") continue;
    const group = ids.get(line.period_id) ?? [];
    group.push(line.category_id);
    ids.set(line.period_id, group);
  }
  return ids;
}

export function needsManualCategories(result: PeriodRule) {
  return result.ok && (!result.rule || isNarrativeRule(result.rule));
}

export function categoriesForPeriod(
  periodId: string,
  result: PeriodRule,
  manual: ReadonlyMap<string, string[]>
): PeriodClaimCategories {
  if (!result.ok) return result;
  return resolveMeasureClaimCategories({ rule: result.rule, recordedAllocationCategoryIds: manual.get(periodId) });
}
