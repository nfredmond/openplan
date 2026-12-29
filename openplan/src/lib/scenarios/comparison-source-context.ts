import { DEFAULT_TRIP_GEN_RATE_BY_KEY, TRIP_GEN_UNIT_LABELS } from "@/lib/models/ite-rates";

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

const PLANNER_ASSUMPTION_LABELS: Record<string, string> = {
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

const DEFAULT_SCENARIO_COMPARISON_CAVEAT =
  "Planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.";

function asRecord(value: unknown): Record<string, unknown> | null {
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
  const record = asRecord(metadata);
  return asScenarioComparisonSourceContext(record?.sourceContext);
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

// Only named planning fields can leave a snapshot. Free text can itself contain a
// local path, credential or serialized configuration even under a familiar label.
export function planningValue(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return null;
    if (/[\\/={}\r\n]|(?:secret|password|token|api.?key|bearer |worker|sk-|eyJ)[\w -]*|[\w-]{32,}/i.test(text)) {
      return "Private value hidden";
    }
    return text;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return null;
}

type PlanningField = { label: string; value: string };
type PlanningFields = Map<string, PlanningField>;

export function planningFields(input: ScenarioComparisonAssumptionInput): PlanningFields {
  const fields: PlanningFields = new Map();
  const add = (key: string, label: string, raw: unknown, unit?: unknown) => {
    const value = planningValue(raw);
    if (value === null) return;
    const suffix = planningValue(unit);
    fields.set(key, { label, value: suffix ? value + (suffix === "%" ? "" : " ") + suffix : value });
  };
  function collect(record: ScenarioComparisonAssumptionInput, path = "", prefix = "") {
    if (!record) return;
    for (const [key, label] of Object.entries(PLANNER_ASSUMPTION_LABELS)) {
      const raw = record[key];
      const nested = asRecord(raw);
      // Treat the legacy spelling as the same field unless both were supplied.
      const identity = key === "network_source" && record.networkSource == null ? "networkSource"
        : key === "network_scope" && record.networkScope == null ? "networkScope" : key;
      if (nested) {
        collect(nested, path + identity + ".", prefix + label + " · ");
      } else {
        add(path + identity, prefix + label, raw, key === "quantity" || key === "value" ? record.unit ?? record.units : undefined);
      }
    }
  }
  collect(input);
  const change = asRecord(input?.guidedProjectChange);
  add("guided.pct", "Assigned auto trip change", change?.autoTripChangePct, "%");
  add("guided.basis", "Basis for trip change", change?.basis);
  add("guided.version", "Trip change source version", change?.sourceVersion);

  const program = asRecord(input?.tripGenProgram);
  add("trip.length", "Average trip length", program?.avgTripLengthMiles, "miles");
  const basis = program?.comparisonBasis;
  add("trip.basis", "Comparison basis", basis === "no_build_zero" ? "No build, zero trips"
    : basis === "existing_use_net_new" ? "Net new trips over existing use" : basis);
  add("trip.version", "Trip generation source version", program?.sourceVersion);
  const seen = new Map<string, number>();
  for (const [index, raw] of (Array.isArray(program?.lineItems) ? program.lineItems : []).entries()) {
    const item = asRecord(raw);
    if (!item) continue;
    const custom = asRecord(item.rate);
    const defaultRate = !custom && typeof item.rateKey === "string" ? DEFAULT_TRIP_GEN_RATE_BY_KEY.get(item.rateKey) : null;
    const rate = custom ?? defaultRate ?? item;
    // Keep the key internal. Reordering line items must not change the comparison.
    const id = [item.id, item.lineItemId, rate.key, item.rateKey, rate.landUse].find((v) => typeof v === "string" && v);
    const key = typeof id === "string" ? "rate:" + id : "item:" + index;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    const path = key + ":" + occurrence + ".";
    const name = defaultRate?.landUse ?? planningValue(rate.landUse) ?? "Land use " + (index + 1);
    const prefix = name + (occurrence > 1 ? " (" + occurrence + ")" : "") + " · ";
    const unit = TRIP_GEN_UNIT_LABELS[rate.unitBasis as keyof typeof TRIP_GEN_UNIT_LABELS] ?? item.unit ?? rate.unitBasis;
    add(path + "quantity", prefix + "Quantity", item.quantity, unit);
    add(path + "internal", prefix + "Internal capture share", item.internalCaptureShare);
    add(path + "passBy", prefix + "Pass-by share", item.passByShare);
    add(path + "version", prefix + "Source version", item.sourceVersion);
    if (!custom && !item.rateKey) add(path + "daily", prefix + "Daily trips per unit", item.dailyTripsPerUnit);
    if (custom) {
      add(path + "use", prefix + "Land use", custom.landUse);
      add(path + "unit", prefix + "Unit", unit);
      add(path + "daily", prefix + "Daily trips per unit", custom.dailyTripsPerUnit);
      add(path + "amPeak", prefix + "AM share of daily trips", custom.amPeakShareOfDaily);
      add(path + "pmPeak", prefix + "PM share of daily trips", custom.pmPeakShareOfDaily);
      add(path + "amIn", prefix + "AM inbound share", custom.amInboundShare);
      add(path + "pmIn", prefix + "PM inbound share", custom.pmInboundShare);
    }
  }
  return fields;
}

export function changedPlanningFields(baseline: PlanningFields, alternative: PlanningFields) {
  return Array.from(new Set([...baseline.keys(), ...alternative.keys()])).flatMap((key) => {
    const before = baseline.get(key);
    const after = alternative.get(key);
    if (before?.value === after?.value) return [];
    return [{
      label: after?.label ?? before?.label,
      change: !before ? "Added" : !after ? "Removed" : "Changed",
      baseline: before?.value ?? "Not recorded",
      alternative: after?.value ?? "Not recorded",
    }];
  });
}

function assumptionCount(assumptions: ScenarioComparisonAssumptionInput): number {
  if (!assumptions) return 0;
  return Object.values(assumptions).filter((value) => {
    if (value === null || value === undefined) return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value as Record<string, unknown>).length > 0;
    return true;
  }).length;
}

export function formatScenarioPlannerAssumptions(
  roleLabel: "Baseline" | "Alternative",
  assumptions: ScenarioComparisonAssumptionInput
): string {
  const knownItems = Array.from(planningFields(assumptions).values(), ({ label, value }) => label + ": " + value);
  if (knownItems.length > 0) {
    return roleLabel + ": " + knownItems.join(" · ");
  }

  const count = assumptionCount(assumptions);
  if (count > 0) {
    return `${roleLabel}: ${count} structured assumption${count === 1 ? "" : "s"} recorded for audit.`;
  }

  return `${roleLabel}: assumptions not recorded yet.`;
}

export function buildScenarioComparisonSourceContext({
  baselineEntry,
  candidateEntry,
  changedMetricCount,
  indicatorDeltaCount,
  evidenceLabels: rawEvidenceLabels = [],
  caveats: rawCaveats = [],
  status,
}: ScenarioComparisonSourceContextInput): ScenarioComparisonSourceContext {
  const evidenceLabels = dedupeStrings(rawEvidenceLabels).slice(0, 12);
  const evidenceCount =
    typeof indicatorDeltaCount === "number" ? indicatorDeltaCount : changedMetricCount ?? evidenceLabels.length;
  const evidenceLabelSummary =
    evidenceLabels.length > 0
      ? `${evidenceLabels.length} planner-readable scorecard indicator${evidenceLabels.length === 1 ? "" : "s"}`
      : evidenceCount > 0
        ? `${evidenceCount} saved indicator delta${evidenceCount === 1 ? "" : "s"}`
        : "attached run scorecard evidence";
  const hasMovement = (changedMetricCount ?? indicatorDeltaCount ?? 0) > 0;
  const exportReady = (status ?? "draft") === "ready" || hasMovement;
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
    sourceSummary: `Source context: attached run scorecards from “${candidateRunTitle}” and “${baselineRunTitle}” using ${evidenceLabelSummary}. No behavioral-onramp KPI rows are read by this board or snapshot helper.`,
    baselineAssumptions: formatScenarioPlannerAssumptions("Baseline", baselineEntry.assumptions_json),
    alternativeAssumptions: formatScenarioPlannerAssumptions("Alternative", candidateEntry.assumptions_json),
    caveatSummary: `Caveat posture: ${caveats.join(" ")}`,
    caveats,
    exportReady,
    exportReadiness: exportReady
      ? "Export readiness: ready for a draft comparison packet when the report also carries these run links, assumptions, and caveats."
      : "Export readiness: run links are present, but no headline scorecard movement is detected; review assumptions before drafting narrative.",
    evidenceLabels,
  };
}
