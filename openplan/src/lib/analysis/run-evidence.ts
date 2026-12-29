/**
 * What a corridor run measured, and what may be shown for it.
 *
 * One rule for every place that shows, prints, exports or summarizes a run:
 * the result page, the map file, the CSV, the report, the comparison and the
 * assistant. A figure whose source did not answer is null, never the 0 the
 * arithmetic used as a placeholder. The rule is applied when a run is saved
 * and again when a saved run is read, because runs saved earlier hold zeros.
 */
import { resolveCensusScoreInputCoverage, unjudgedProxyTracts } from "./census-score-inputs";
import { scoreValueForPresentation } from "./score-presentation";
import type { CensusMeasuredUniverses } from "@/lib/data-sources/census";
import { proxyFlagIsKnown } from "@/lib/data-sources/equity";
import { crashEvidenceState, JOBS_NOT_ESTIMATED_NOTE, jobsEvidenceState, transitEvidenceState } from "./estimated-source";

type Metrics = Record<string, unknown>;

/** The five census tables the income and burden proxy reads. */
const PROXY_TABLES = ["income", "poverty", "race", "vehicleAccess", "commuteMode", "transitCommute"] as const;

/** Whether the proxy's tract counts may be shown: every table it reads gave figures somewhere in the corridor. */
export function proxyCountsMeasured(tables: CensusMeasuredUniverses): boolean {
  return PROXY_TABLES.every((table) => tables[table] !== false);
}

const WALK_BIKE_TABLES = ["commuteMode", "walkCommute", "bikeCommute", "vehicleAccess"];

/** The census tables each figure needs. Without one of them the figure was not measured. */
const CENSUS_FIGURES: Record<string, readonly string[]> = {
  totalPopulation: ["tracts"],
  tractCount: ["tracts"],
  medianIncome: ["income"],
  pctMinority: ["race"],
  pctBelowPoverty: ["poverty"],
  pctTransit: ["commuteMode", "transitCommute"],
  pctWalk: ["commuteMode", "walkCommute"],
  pctBike: ["commuteMode", "bikeCommute"],
  pctWfh: ["commuteMode", "wfhCommute"],
  pctZeroVehicle: ["vehicleAccess"],
  walkBikeAccessTier: WALK_BIKE_TABLES,
  walkBikeAccessScoreBoost: WALK_BIKE_TABLES,
  walkBikeAccessRationale: WALK_BIKE_TABLES,
  lowIncomeTracts: ["income"],
  highPovertyTracts: ["poverty"],
  highMinorityTracts: ["race"],
  lowVehicleAccessTracts: ["vehicleAccess"],
  highTransitDependencyTracts: ["commuteMode", "transitCommute"],
  disadvantagedTracts: PROXY_TABLES,
  pctDisadvantaged: PROXY_TABLES,
  burdenedLowIncomeTracts: PROXY_TABLES,
  proxyDisadvantagedFlag: PROXY_TABLES,
  title6Flags: ["tracts"],
  jobsPerResident: ["population"],
  federalJustice40DeterminedTracts: ["tracts"],
  federalJustice40UndeterminedTracts: ["tracts"],
  federalJustice40DisadvantagedTracts: ["tracts"],
  federalJustice40CrosswalkInferredTracts: ["tracts"],
};

/** Counts a capped record list leaves short, so they are withheld with it. */
const CRASH_FIGURES = [
  "totalFatalCrashes",
  "totalFatalities",
  "pedestrianFatalities",
  "bicyclistFatalities",
  "severeInjuryCrashes",
  "totalInjuryCrashes",
  "crashesPerSquareMile",
  "crashPointCount",
];

/** How many records the source holds, known even when the list was capped. */
const CRASH_RECORD_TOTALS = ["crashReportedTotal", "crashMappedTotal"];

const TRANSIT_FIGURES = [
  "totalTransitStops",
  "busStops",
  "railStations",
  "ferryStops",
  "stopsPerSquareMile",
  "transitAccessTier",
  "frequentServiceShare",
  "frequentServiceStops",
  "frequentServiceHeadwayMinutes",
];

/** The tract counts saved source records hold, by record. */
const CENSUS_SNAPSHOT_COUNTS = {
  census: ["tractCount", "corridorTracts", "countyTracts"],
  equityDesignation: ["determinedTracts", "undeterminedTracts", "disadvantagedTracts"],
};

function asRecord(value: unknown): Metrics | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Metrics) : null;
}

/** Older runs can document a complete read through quality flags alone. */
function crashReadNotRecorded(metrics: Metrics | null | undefined): boolean {
  return !asRecord(metrics?.sourceSnapshots)?.crashes && crashEvidenceState(metrics) !== "measured";
}

function nulled(record: Metrics, keys: readonly string[]): Metrics {
  return Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, null]));
}

/** Also covers a missing key in an older run whose prose still gives the figure. */
export function unmeasuredCensusFigures(metrics: Metrics): string[] {
  const censusMissing = resolveCensusScoreInputCoverage(metrics).measured === false;
  const tables = asRecord(metrics.censusMeasuredUniverses) ?? {};
  return Object.keys(CENSUS_FIGURES).filter(
    (key) => censusMissing || CENSUS_FIGURES[key].some((table) => tables[table] === false)
  );
}

/** The run's metrics with every figure it did not measure set to null. The input is not changed. */
export function withMeasuredFigures<T extends Metrics>(metrics: T): T {
  const unmeasured = unmeasuredCensusFigures(metrics);
  const censusMissing = unmeasured.includes("tractCount");
  const unknown = unjudgedProxyTracts(metrics);
  if (unknown > 0) unmeasured.push("pctDisadvantaged");

  const crashes = crashEvidenceState(metrics);
  if (crashes === "unavailable" || crashes === "withheld") unmeasured.push(...CRASH_FIGURES);
  // Runs saved before crash records hold a 0 whether or not a source answered.
  if (crashReadNotRecorded(metrics)) unmeasured.push(...CRASH_FIGURES.filter((key) => metrics[key] === 0));
  if (crashes === "unavailable") unmeasured.push(...CRASH_RECORD_TOTALS);
  if (transitEvidenceState(metrics) === "unavailable") unmeasured.push(...TRANSIT_FIGURES);
  const jobsMissing = jobsEvidenceState(metrics) === "unavailable";
  if (jobsMissing) unmeasured.push("totalJobs", "jobsPerResident");

  const measured: Metrics = { ...metrics, ...nulled(metrics, unmeasured) };
  if (unknown > 0) measured.proxyUnjudgedTracts = unknown;
  const snapshots = asRecord(metrics.sourceSnapshots);
  if (snapshots) {
    const shown = { ...snapshots };
    for (const [name, counts] of Object.entries(censusMissing ? CENSUS_SNAPSHOT_COUNTS : {})) {
      const record = asRecord(snapshots[name]);
      if (record) shown[name] = { ...record, ...nulled(record, counts) };
    }
    const jobs = asRecord(snapshots.lodes);
    if (jobsMissing && jobs) shown.lodes = { ...jobs, note: JOBS_NOT_ESTIMATED_NOTE };
    measured.sourceSnapshots = shown;
  }
  return measured as T;
}

/**
 * A saved run's metrics as they may be shown or shared: unmeasured figures and
 * withheld scores are null, and the working scores kept for audit are left out.
 * For display only, never for writing back.
 */
export function presentRunMetrics<T extends Metrics>(metrics: T): T {
  const presented: Metrics = {
    ...withMeasuredFigures(metrics),
    overallScore: scoreValueForPresentation(metrics, "overallScore"),
    accessibilityScore: scoreValueForPresentation(metrics, "accessibilityScore"),
    safetyScore: scoreValueForPresentation(metrics, "safetyScore"),
    equityScore: scoreValueForPresentation(metrics, "equityScore"),
  };
  delete presented.rawScores;
  return presented as T;
}

/**
 * What to print where a figure or score is absent: "Withheld" is a decision,
 * "Not measured" is a missing read, and "Not recorded" is a crash count from a
 * run that kept no crash record to say whether one was read.
 */
export function absentFigureLabel(
  metrics: Metrics | null | undefined,
  key: string
): "Withheld" | "Not measured" | "Not recorded" {
  if (key.endsWith("Score")) return "Withheld";
  if (!CRASH_FIGURES.includes(key)) return "Not measured";
  const crashes = crashEvidenceState(metrics);
  if (crashes === "withheld") return "Withheld";
  return crashes === "unavailable" || !crashReadNotRecorded(metrics) ? "Not measured" : "Not recorded";
}

/** Older runs saved "not flagged" for a tract whose figures were missing. */
function withKnownProxyFlag(tract: Metrics): Metrics {
  const number = (key: string) => (typeof tract[key] === "number" ? tract[key] : null);
  const shares = ["pctMinority", "pctBelowPoverty", "zeroVehiclePct", "transitCommutePct"].map(number);
  return tract.isDisadvantaged === 0 && !proxyFlagIsKnown(number("medianIncome"), shares)
    ? { ...tract, isDisadvantaged: null }
    : tract;
}

/** The run's map data as it may be shown. Older runs saved withheld scores and flags nobody could know. */
export function presentRunGeojson(geojson: GeoJSON.FeatureCollection, presentedMetrics: Metrics): GeoJSON.FeatureCollection {
  const scores = ["overallScore", "accessibilityScore", "safetyScore", "equityScore"];
  return {
    ...geojson,
    features: geojson.features.map((feature) =>
      feature.properties?.kind === "analysis_corridor"
        ? {
            ...feature,
            properties: {
              ...feature.properties,
              ...Object.fromEntries(
                scores.filter((key) => key in feature.properties!).map((key) => [key, presentedMetrics[key] ?? null])
              ),
            },
          }
        : feature.properties?.kind === "census_tract"
          ? { ...feature, properties: withKnownProxyFlag(feature.properties) }
          : feature
    ),
  };
}

/**
 * Why the run has no crash figures, as it recorded it. Null when it has them or
 * did not say. An outage is never called a gap in coverage: a planner told the
 * source was down tries again, and one told their area is not covered gives up.
 */
export function crashFiguresMissingReason(metrics: Metrics): string | null {
  const state = crashEvidenceState(metrics);
  if (state === "withheld") {
    return "More crashes matched this area than one run reads, so severity counts, density and the safety score are withheld.";
  }
  if (state !== "unavailable") return null;
  const crashes = asRecord(asRecord(metrics.sourceSnapshots)?.crashes);
  const text = (key: string) => (typeof crashes?.[key] === "string" ? (crashes[key] as string).trim() : "");
  if (text("note")) return text("note");
  if (text("state") === "out-of-coverage") return "No crash source covers this study area.";
  if (text("state") === "source-unavailable") {
    return `${text("label") || "The crash source"} could not be reached. This is an outage, not a finding that this area has no crash data. The same run may succeed later.`;
  }
  return "No crash source answered for this run. Crash figures were not measured or estimated.";
}

/** The sentence shown where a safety score would be. A missing score is never a favorable finding. */
export function missingSafetyScoreNote(metrics: Metrics): string {
  const reason =
    crashFiguresMissingReason(metrics) ?? "No safety score was produced for this run, and it did not record why.";
  return `${reason} An unmeasured corridor is not a safe one.`;
}
