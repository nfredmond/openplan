import { DEFAULT_TRIP_GEN_RATE_BY_KEY, TRIP_GEN_UNIT_LABELS } from "@/lib/models/ite-rates";
import type { TripGenComparisonBasis } from "@/lib/models/ite-trip-generation";
import { GUIDED_AUTO_TRIP_CHANGE_KIND } from "@/lib/models/project-comparison";

export type ScenarioComparisonAssumptionInput = Record<string, unknown> | null | undefined;

export type ScenarioComparisonSourceContextInput = {
  baselineEntry: {
    id: string;
    label: string;
    assumptions_json?: ScenarioComparisonAssumptionInput;
    attached_run_id?: string | null;
    attachedRun?: { title?: string | null } | null;
  };
  candidateEntry: {
    id: string;
    label: string;
    assumptions_json?: ScenarioComparisonAssumptionInput;
    attached_run_id?: string | null;
    attachedRun?: { title?: string | null } | null;
  };
  changedMetricCount?: number;
  /** How many figures had a comparable value in both runs. Omit when it was not counted. */
  comparedMetricCount?: number;
  indicatorDeltaCount?: number;
  evidenceLabels?: string[];
  caveats?: string[];
  status?: string | null;
};

export type ScenarioComparisonSourceContext = {
  kind: "scenario_comparison_snapshot_source_context";
  pairingLabel: string;
  pairing: {
    baselineEntryId: string;
    baselineEntryLabel: string;
    baselineRunId: string | null;
    candidateEntryId: string;
    candidateEntryLabel: string;
    candidateRunId: string | null;
  };
  sourceSummary: string;
  baselineAssumptions: string;
  alternativeAssumptions: string;
  caveatSummary: string;
  caveats: string[];
  exportReadiness: string;
  exportReady: boolean;
  evidenceLabels: string[];
};

export const PLANNER_ASSUMPTION_LABELS: Record<string, string> = {
  analysisMethod: "Analysis method",
  baseYear: "Base year",
  costYear: "Cost year",
  fundingScenario: "Funding scenario",
  geography: "Geography",
  geographyLabel: "Geography",
  growthRate: "Growth rate",
  horizon: "Horizon",
  horizonYear: "Horizon year",
  landUseScenario: "Land-use scenario",
  networkSource: "Network source",
  network_source: "Network source",
  projectPackage: "Project package",
  transitService: "Transit service",
  vmt_horizon: "VMT horizon",
  network_scope: "Network scope",
  networkScope: "Network scope",
  landUse: "Land use",
  transportation: "Transportation",
  transit: "Transit",
  housing: "Housing",
  lanes: "Lanes",
  speedMph: "Speed (mph)",
  headway: "Headway",
  ridership: "Ridership",
  parkingSpaces: "Parking spaces",
  growthRatePct: "Growth rate (%)",
  annualGrowthPct: "Annual growth (%)",
  networkVersion: "Network version",
  dataVersion: "Data version",
  sourceVersion: "Source version",
  population: "Population",
  households: "Households",
  employment: "Employment",
  jobs: "Jobs",
  housingUnits: "Housing units",
  headwayMinutes: "Headway (minutes)",
  serviceHours: "Service hours",
  frequency: "Frequency",
  fare: "Fare",
  quantity: "Quantity",
  value: "Value",
};

export const TRIP_COMPARISON_BASIS_LABELS: Record<TripGenComparisonBasis, string> = {
  no_build_zero: "No build, zero trips",
  existing_use_net_new: "Net new trips over existing use",
};

const DEFAULT_SCENARIO_COMPARISON_CAVEAT =
  "Planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.";

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export function asScenarioComparisonSourceContext(value: unknown): ScenarioComparisonSourceContext | null {
  const record = asRecord(value);
  if (!record || record.kind !== "scenario_comparison_snapshot_source_context") {
    return null;
  }

  return record as unknown as ScenarioComparisonSourceContext;
}

export function scenarioComparisonSourceContextFromMetadata(
  metadata: unknown
): ScenarioComparisonSourceContext | null {
  const context = asScenarioComparisonSourceContext(asRecord(metadata)?.sourceContext);
  // Comparisons saved before December 2026 hold longer wording around the same runs and caveats.
  return context && {
    ...context,
    sourceSummary: context.sourceSummary
      ?.replace("Source context: attached run scorecards from ", "Runs: ")
      .replace(/(?: using [^”]*)?\. No behavioral-onramp .*$/, "."),
    caveatSummary: context.caveatSummary?.replace("Caveat posture: ", ""),
  };
}

function dedupeStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** Second spellings of a planning field. Both name the same field unless a record holds both. */
export const PLANNER_ASSUMPTION_ALIASES: Record<string, string> = {
  network_source: "networkSource",
  network_scope: "networkScope",
  geographyLabel: "geography",
};

// A drive, root or network path, a key=value setting, saved JSON, a sign-in inside
// a link, or an opaque key. A slash inside ordinary words ("Medical / dental office",
// "3/2025") is planning text and stays readable.
const PRIVATE_TEXT =
  /(?:^|[\s"'(])(?:[a-z]:[\\/]|\\\\|file:|~?\/[\w.-]+\/)|^~?\/\w|\w=\S|^[{[]\s*["{[]|:\/\/[^\s/]*@|\b(?:password|passwd|secret|token|api[ _-]?key)\s*:|\b(?:sk-|eyJ)[\w-]{8,}|[\w-]{32,}/i;

function displayText(text: string): string {
  return PRIVATE_TEXT.test(text) ? "Private value hidden" : text;
}

function isRecorded(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/** One line of text for a value, or null when it is empty or too nested for one line. */
function valueText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value) && value.length > 0) {
    const items = value.map((item) => (Array.isArray(item) ? null : valueText(item)));
    return items.includes(null) ? null : items.join(", ");
  }
  return null;
}

export function planningValue(value: unknown): string | null {
  const text = valueText(value);
  return text === null ? null : displayText(text);
}

/**
 * `listed` holds the fields a planner can read by name. `blank` holds the labels
 * of the named fields saved with no value. `other` holds every recorded value
 * that is not listed, so a screen can count and compare what it leaves out.
 * Never print the keys or values in `other`, or `raw`.
 */
export type PlanningFields = {
  listed: Map<string, { label: string; value: string; raw: string }>;
  blank: Map<string, string>;
  other: Map<string, string>;
};

export function countPlanningFields(fields: PlanningFields) {
  return fields.listed.size + fields.other.size;
}

/** A name a planner typed ("Toll per mile", "2045 population"), not a key a program wrote (tollPerMile, toll_per_mile). */
export const isTypedName = (key: string) => /\s/.test(key) || !/_|^[a-z][\w.]*$/.test(key);

export function planningFields(input: ScenarioComparisonAssumptionInput): PlanningFields {
  const listed: PlanningFields["listed"] = new Map();
  const blank: PlanningFields["blank"] = new Map();
  const other: PlanningFields["other"] = new Map();
  const leaveOut = (key: string, raw: unknown) => {
    if (isRecorded(raw)) other.set(key, JSON.stringify(raw));
  };
  const leaveOutRest = (record: Record<string, unknown>, path: string, handled: readonly string[]) => {
    for (const [key, raw] of Object.entries(record)) {
      if (handled.includes(key)) continue;
      if (!path && isTypedName(key)) add(key, displayText(key), raw);
      else leaveOut(path + key, raw);
    }
  };
  const add = (key: string, label: string, raw: unknown, unit?: unknown) => {
    const text = valueText(raw);
    if (text === null) {
      if (raw !== undefined && !isRecorded(raw)) blank.set(key, label);
      return leaveOut(key, raw);
    }
    const unitText = valueText(unit);
    // "12 × 1,000 sq ft" keeps the quantity apart from a unit that starts with a number.
    const suffix = !unitText ? "" : unitText === "%" ? "%" : (/^\d/.test(unitText) ? " × " : " ") + displayText(unitText);
    const shown = typeof raw === "number" && Math.abs(raw) >= 10000 && Number.isSafeInteger(raw)
      ? raw.toLocaleString("en-US") : displayText(text);
    listed.set(key, { label, value: shown + suffix, raw: `${text} ${unitText ?? ""}` });
  };
  function collect(record: Record<string, unknown>, path: string, prefix: string, handled: string[]) {
    const unitKey = isRecorded(record.quantity) || isRecorded(record.value)
      ? ["unit", "units"].find((key) => isRecorded(record[key]))
      : undefined;
    for (const [key, label] of Object.entries(PLANNER_ASSUMPTION_LABELS)) {
      const raw = record[key];
      const alias = PLANNER_ASSUMPTION_ALIASES[key];
      const identity = path + (alias && !isRecorded(record[alias]) ? alias : key);
      const nested = asRecord(raw);
      if (nested) collect(nested, identity + ".", prefix + label + " · ", []);
      else add(identity, prefix + label, raw, unitKey && (key === "quantity" || key === "value") ? record[unitKey] : undefined);
    }
    leaveOutRest(record, path, [...Object.keys(PLANNER_ASSUMPTION_LABELS), ...handled, ...(unitKey ? [unitKey] : [])]);
  }

  const change = asRecord(input?.guidedProjectChange);
  const program = asRecord(input?.tripGenProgram);
  collect(input ?? {}, "", "", [...(change ? ["guidedProjectChange"] : []), ...(program ? ["tripGenProgram"] : [])]);

  if (change) {
    add("guided.pct", "Assigned auto trip change", change.autoTripChangePct, "%");
    add("guided.basis", "Basis for trip change", change.basis);
    leaveOutRest(change, "guided.", [
      "autoTripChangePct", "basis", ...(change.kind === GUIDED_AUTO_TRIP_CHANGE_KIND ? ["kind"] : []),
    ]);
  }

  if (!program) return { listed, blank, other };
  add("trip.length", "Average trip length", program.avgTripLengthMiles, "miles");
  const basis = program.comparisonBasis;
  add("trip.basis", "Comparison basis", TRIP_COMPARISON_BASIS_LABELS[basis as TripGenComparisonBasis] ?? basis);
  const items = Array.isArray(program.lineItems) ? program.lineItems : [];
  leaveOutRest(program, "trip.", ["avgTripLengthMiles", "comparisonBasis", ...(items.length ? ["lineItems"] : [])]);
  const seen = new Map<string, number>();
  for (const [index, raw] of items.entries()) {
    const item = asRecord(raw);
    if (!item) {
      leaveOut("item:" + index, raw);
      continue;
    }
    const custom = asRecord(item.rate);
    const defaultRate = !custom && typeof item.rateKey === "string" ? DEFAULT_TRIP_GEN_RATE_BY_KEY.get(item.rateKey) : undefined;
    const rate: Record<string, unknown> = custom ?? defaultRate ?? item;
    // Keep the key internal. Reordering line items must not change the comparison.
    const id = [rate.key, item.rateKey, rate.landUse].find((value) => typeof value === "string" && value);
    const key = typeof id === "string" ? "rate:" + id : "item:" + index;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    const path = key + ":" + occurrence + ".";
    const name = planningValue(rate.landUse) ?? "Land use " + (index + 1);
    const prefix = name + (occurrence > 1 ? " (" + occurrence + ")" : "") + " · ";
    const unit = TRIP_GEN_UNIT_LABELS[rate.unitBasis as keyof typeof TRIP_GEN_UNIT_LABELS] ?? rate.unitBasis;
    add(path + "quantity", prefix + "Quantity", item.quantity, unit);
    // A line with no quantity still counts as something recorded.
    if (!isRecorded(item.quantity)) leaveOut(path + "line", name);
    add(path + "internal", prefix + "Internal capture share", item.internalCaptureShare);
    add(path + "passBy", prefix + "Pass-by share", item.passByShare);
    if (!defaultRate) add(path + "daily", prefix + "Daily trips per unit", rate.dailyTripsPerUnit);
    if (custom) {
      add(path + "use", prefix + "Land use", custom.landUse);
      add(path + "unit", prefix + "Unit", unit);
      add(path + "amPeak", prefix + "AM share of daily trips", custom.amPeakShareOfDaily);
      add(path + "pmPeak", prefix + "PM share of daily trips", custom.pmPeakShareOfDaily);
      add(path + "amIn", prefix + "AM inbound share", custom.amInboundShare);
      add(path + "pmIn", prefix + "PM inbound share", custom.pmInboundShare);
      leaveOutRest(custom, path + "rate.", [
        "key", "landUse", "unitBasis", "dailyTripsPerUnit",
        "amPeakShareOfDaily", "pmPeakShareOfDaily", "amInboundShare", "pmInboundShare",
      ]);
    }
    leaveOutRest(item, path, ["quantity", "internalCaptureShare", "passByShare",
      ...(custom ? ["rate"] : defaultRate ? ["rateKey"] : ["landUse", "unitBasis", "dailyTripsPerUnit"])]);
  }
  return { listed, blank, other };
}

/** Compares recorded values, not the text on screen, so two different hidden values still differ. */
export function comparePlanningFields(baseline: PlanningFields, alternative: PlanningFields) {
  const keysOf = (side: "listed" | "other") => [...new Set([...baseline[side].keys(), ...alternative[side].keys()])];
  const otherKeys = keysOf("other");
  return {
    changes: keysOf("listed").flatMap((key) => {
      const before = baseline.listed.get(key);
      const after = alternative.listed.get(key);
      if (before?.raw === after?.raw) return [];
      return [{
        label: after?.label ?? before?.label,
        change: !before ? "Added" : !after ? "Removed" : "Changed",
        baseline: before?.value ?? "Not recorded",
        alternative: after?.value ?? "Not recorded",
      }];
    }),
    notListed: otherKeys.length,
    notListedDiffer: otherKeys.filter((key) => baseline.other.get(key) !== alternative.other.get(key)).length,
  };
}

/** The first three planning fields and how many more were recorded, or null when none can be named. */
export function summarizePlanningFields({ listed, other }: PlanningFields): string | null {
  if (!listed.size) return null;
  const shown = Array.from(listed.values(), ({ label, value }) => `${label}: ${value}`).slice(0, 3);
  const more = listed.size + other.size - shown.length;
  return [...shown, ...(more ? [`${more} more`] : [])].join(" · ");
}

function formatScenarioPlannerAssumptions(
  roleLabel: "Baseline" | "Alternative",
  assumptions: ScenarioComparisonAssumptionInput
): string {
  const fields = planningFields(assumptions);
  const summary = summarizePlanningFields(fields);
  if (summary) return `${roleLabel}: ${summary}`;

  const count = fields.other.size;
  if (count > 0) {
    return `${roleLabel}: ${count} structured assumption${count === 1 ? "" : "s"} recorded for audit.`;
  }

  return `${roleLabel}: assumptions not recorded yet.`;
}

export function buildScenarioComparisonSourceContext({
  baselineEntry,
  candidateEntry,
  changedMetricCount,
  comparedMetricCount,
  indicatorDeltaCount,
  evidenceLabels: rawEvidenceLabels = [],
  caveats: rawCaveats = [],
  status,
}: ScenarioComparisonSourceContextInput): ScenarioComparisonSourceContext {
  const evidenceLabels = dedupeStrings(rawEvidenceLabels).slice(0, 12);
  const hasMovement = (changedMetricCount ?? indicatorDeltaCount ?? 0) > 0;
  const exportReady = comparedMetricCount !== 0 && ((status ?? "draft") === "ready" || hasMovement);
  const caveats = dedupeStrings([DEFAULT_SCENARIO_COMPARISON_CAVEAT, ...rawCaveats]).slice(0, 12);
  const candidateRunTitle = candidateEntry.attachedRun?.title?.trim() || "Alternative run";
  const baselineRunTitle = baselineEntry.attachedRun?.title?.trim() || "Baseline run";

  return {
    kind: "scenario_comparison_snapshot_source_context",
    pairingLabel: `${candidateEntry.label} compared against ${baselineEntry.label}`,
    pairing: {
      baselineEntryId: baselineEntry.id,
      baselineEntryLabel: baselineEntry.label,
      baselineRunId: baselineEntry.attached_run_id ?? null,
      candidateEntryId: candidateEntry.id,
      candidateEntryLabel: candidateEntry.label,
      candidateRunId: candidateEntry.attached_run_id ?? null,
    },
    sourceSummary: `Runs: “${candidateRunTitle}” and “${baselineRunTitle}”.`,
    baselineAssumptions: formatScenarioPlannerAssumptions("Baseline", baselineEntry.assumptions_json),
    alternativeAssumptions: formatScenarioPlannerAssumptions("Alternative", candidateEntry.assumptions_json),
    caveatSummary: caveats.join(" "),
    caveats,
    exportReady,
    exportReadiness: exportReady
      ? "Export readiness: ready for a draft comparison packet when the report also carries these run links, assumptions, and caveats."
      : comparedMetricCount === 0
        ? "Export readiness: nothing could be compared between these runs, so there is no difference to report."
        : "Export readiness: run links are present, but no headline scorecard movement is detected; review assumptions before drafting narrative.",
    evidenceLabels,
  };
}
