import { csvCellForValue } from "@/lib/export/csv";
import type { TitleViPolicy } from "@/lib/title-vi/policy";
import type { MeasureComparison, ServiceEquityComparison } from "@/lib/title-vi/service-equity";

/** Printed on the screen and in the file, so neither can be read as a finding. */
export const SERVICE_EQUITY_NOT_A_FINDING =
  "OpenPlan measures a difference and compares it to the threshold your agency adopted. It " +
  "does not determine that a disparate impact or a disproportionate burden exists. That is " +
  "your governing body's determination, on a record that includes public participation.";

/** The screen and the file both say it through this, so they cannot disagree. */
export function thresholdResultLabel(measure: MeasureComparison, adoptedThresholdPct: number | null): string {
  if (adoptedThresholdPct === null) return "No threshold adopted";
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
 * could not be measured is an empty cell with a note, never 0.
 */
export function buildServiceEquityCsv(comparison: ServiceEquityComparison, policy: TitleViPolicy): string {
  const threshold = (pct: number | null) => pct ?? "No threshold adopted";
  const measureRows = (group: string, measures: MeasureComparison[], adoptedThresholdPct: number | null) =>
    measures.map((entry) => [
      group,
      entry.measure.label,
      entry.measure.unit,
      entry.measure.direction === "lower_is_better" ? "Lower is better" : "Higher is better",
      entry.focusValue,
      entry.comparisonValue,
      entry.relativeDifferencePct,
      thresholdResultLabel(entry, adoptedThresholdPct),
      entry.focusTractsCompared,
      entry.comparisonTractsCompared,
      entry.focusValue === null || entry.comparisonValue === null || entry.relativeDifferencePct === null ? "Not measurable" : null,
    ]);

  const rows: unknown[][] = [
    ["Title VI service equity comparison"],
    ["Not a finding", SERVICE_EQUITY_NOT_A_FINDING],
    ["Service day", comparison.serviceDay[0].toUpperCase() + comparison.serviceDay.slice(1)],
    ["Policy adopted on", policy.adoptedOn],
    ["Policy adopted by", policy.adoptedBy],
    ["Board action", policy.boardActionReference ?? "Not recorded"],
    ["Minority tracts", tractDefinition(policy.minorityDefinitionMethod, policy.minorityThresholdPct, comparison.serviceAreaMinoritySharePct)],
    ["Low-income tracts", tractDefinition(policy.lowIncomeDefinitionMethod, policy.lowIncomeThresholdPct, comparison.serviceAreaLowIncomeSharePct)],
    ["Disparate-impact threshold (%)", threshold(policy.disparateImpactThresholdPct)],
    ["Disproportionate-burden threshold (%)", threshold(policy.disproportionateBurdenThresholdPct)],
    ["Service-area minority share (%)", comparison.serviceAreaMinoritySharePct ?? "Not measurable"],
    ["Service-area low-income share (%)", comparison.serviceAreaLowIncomeSharePct ?? "Not measurable"],
    [],
    ["Group", "Tracts", "Residents", "Tracts with no stop", "Residents in tracts with no stop"],
    ...([
      ["Minority tracts", comparison.minorityFocus],
      ["Rest of service area, minority comparison", comparison.minorityComparison],
      ["Low-income tracts", comparison.lowIncomeFocus],
      ["Rest of service area, low-income comparison", comparison.lowIncomeComparison],
    ] as const).map(([group, profile]) => [group, profile.tracts, profile.population, profile.tractsWithNoService, profile.populationWithNoService]),
    [],
    [
      "Group", "Measure", "Unit", "Direction", "Group value", "Rest of service area",
      "Difference (%, negative means the group is worse off)", "Against adopted threshold",
      "Group tracts compared", "Other tracts compared", "Note",
    ],
    ...measureRows("Minority tracts", comparison.minorityMeasures, policy.disparateImpactThresholdPct),
    ...measureRows("Low-income tracts", comparison.lowIncomeMeasures, policy.disproportionateBurdenThresholdPct),
    [],
    ...comparison.disclosures.map((line) => ["Limit", line]),
  ];
  return `${rows.map((row) => row.map(csvCellForValue).join(",")).join("\n")}\n`;
}
