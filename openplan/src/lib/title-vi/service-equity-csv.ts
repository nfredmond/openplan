import { csvCellForValue } from "@/lib/export/csv";
import type { TitleViPolicy } from "@/lib/title-vi/policy";
import type { GroupProfile, MeasureComparison, ServiceEquityComparison } from "@/lib/title-vi/service-equity";

/** Printed on the screen and in the file, so neither can be read as a finding. */
export const SERVICE_EQUITY_NOT_A_FINDING =
  "OpenPlan measures a difference and compares it to the threshold your agency adopted. It " +
  "does not determine that a disparate impact or a disproportionate burden exists. That is " +
  "your governing body's determination, on a record that includes public participation.";

/** The screen and the file both say it through this, so they cannot disagree. */
export function thresholdResultLabel(measure: MeasureComparison, adoptedThresholdPct: number | null): string {
  if (adoptedThresholdPct === null) return "No threshold adopted";
  if (measure.thresholdMeasure === "percentage_points" && measure.measure.key !== "populationWithAnyService") {
    return "Percentage points do not apply to this unit";
  }
  if (measure.exceedsAdoptedThreshold === null) return "Not measurable";
  return measure.exceedsAdoptedThreshold ? "Exceeds the adopted threshold" : "Within the adopted threshold";
}

function tractDefinition(method: TitleViPolicy["minorityDefinitionMethod"], fixedPct: number | null, areaSharePct: number | null): string {
  if (method === "fixed_threshold") return fixedPct === null ? "A fixed percentage, not recorded" : `At or above ${fixedPct}%`;
  return areaSharePct === null
    ? "At or above the service-area average, which could not be measured"
    : `At or above the service-area average of ${areaSharePct}%`;
}

/**
 * The comparison on screen as a file for a Title VI program or board packet.
 * `policy` must be the one the comparison was measured under. A value that
 * could not be measured is an empty cell with a note, never 0. `feed` names
 * the transit feed version measured, so the file can still be traced after the
 * feed is replaced.
 */
export function buildServiceEquityCsv(
  comparison: ServiceEquityComparison,
  policy: TitleViPolicy,
  feed: { versionId: string | null; computedAt: string | null; feedName?: string; excludedFeeds?: string[] },
): string {
  const unit = (measure: TitleViPolicy["disparateImpactMeasure"]) =>
    measure === "percentage_points" ? "percentage points" : "% worse than the rest of the service area";
  const threshold = (pct: number | null) => pct ?? "No threshold adopted";
  // No tract on either side means the half was never classified. One empty side is a real 0.
  const groupRows = (group: string, focus: GroupProfile, rest: GroupProfile) => {
    const classified = focus.tracts + rest.tracts > 0;
    return ([[`${group} tracts`, focus], [`Rest of service area, ${group.toLowerCase()} comparison`, rest]] as const).map(([label, profile]) =>
      classified
        ? [label, profile.tracts, profile.population, profile.tractsWithNoService, profile.populationWithNoService, null]
        : [label, null, null, null, null, "Not measurable"],
    );
  };
  const measureRows = (group: string, measures: MeasureComparison[], adoptedThresholdPct: number | null) =>
    measures.map((entry) => [
      group,
      entry.measure.label,
      entry.measure.unit,
      entry.measure.direction === "lower_is_better" ? "Lower is better" : "Higher is better",
      entry.focusValue,
      entry.comparisonValue,
      entry.thresholdDifference,
      thresholdResultLabel(entry, adoptedThresholdPct),
      entry.focusTractsCompared,
      entry.comparisonTractsCompared,
      entry.thresholdMeasure === "percentage_points" ? "Percentage points" : "Relative percent",
      entry.focusValue === null || entry.comparisonValue === null ||
        (entry.thresholdMeasure === "relative_percent" && entry.thresholdDifference === null) ? "Not measurable" : null,
    ]);

  const rows: unknown[][] = [
    ["Title VI service equity comparison"],
    ["Not a finding", SERVICE_EQUITY_NOT_A_FINDING],
    ["Service day", comparison.serviceDay[0].toUpperCase() + comparison.serviceDay.slice(1)],
    ["Transit feed", feed.feedName ?? "Not recorded"],
    ...(feed.excludedFeeds ?? []).map(name => ["Feed excluded", name]),
    ["Transit feed version", feed.versionId ?? "Not recorded"],
    ["Service by tract computed", feed.computedAt ? `${new Date(feed.computedAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : "Not recorded"],
    ["Policy adopted on", policy.adoptedOn],
    ["Policy adopted by", policy.adoptedBy],
    ["Board action", policy.boardActionReference ?? "Not recorded"],
    ["Minority tracts", tractDefinition(policy.minorityDefinitionMethod, policy.minorityThresholdPct, comparison.serviceAreaMinoritySharePct)],
    ["Low-income tracts", tractDefinition(policy.lowIncomeDefinitionMethod, policy.lowIncomeThresholdPct, comparison.serviceAreaLowIncomeSharePct)],
    [`Disparate-impact threshold (${unit(policy.disparateImpactMeasure)})`, threshold(policy.disparateImpactThresholdPct)],
    [`Disproportionate-burden threshold (${unit(policy.disproportionateBurdenMeasure)})`, threshold(policy.disproportionateBurdenThresholdPct)],
    ["Service-area minority share (%)", comparison.serviceAreaMinoritySharePct ?? "Not measurable"],
    ["Service-area low-income share (%)", comparison.serviceAreaLowIncomeSharePct ?? "Not measurable"],
    [],
    ["Group", "Tracts", "Residents", "Tracts with no stop", "Residents in tracts with no stop", "Note"],
    ...groupRows("Minority", comparison.minorityFocus, comparison.minorityComparison),
    ...groupRows("Low-income", comparison.lowIncomeFocus, comparison.lowIncomeComparison),
    [],
    [
      "Group", "Measure", "Unit", "Direction", "Group value", "Rest of service area",
      "Difference (negative means the group is worse off)", "Against adopted threshold",
      "Group tracts compared", "Other tracts compared", "Difference measure", "Note",
    ],
    ...measureRows("Minority tracts", comparison.minorityMeasures, policy.disparateImpactThresholdPct),
    ...measureRows("Low-income tracts", comparison.lowIncomeMeasures, policy.disproportionateBurdenThresholdPct),
    [],
    ...comparison.disclosures.map((line) => ["Limit", line]),
  ];
  return `${rows.map((row) => row.map(csvCellForValue).join(",")).join("\n")}\n`;
}
