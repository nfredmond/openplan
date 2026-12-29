/**
 * What a corridor run measured, and what may be shown for it.
 *
 * One rule for every place that shows, prints, exports or summarizes a run:
 * the result page, the map file, the CSV, the report, the comparison and the
 * assistant. A figure whose source did not answer is null, never the 0 the
 * arithmetic used as a placeholder. The rule is applied when a run is saved
 * and again when a saved run is read, because runs saved earlier hold zeros.
 */
import { resolveCensusScoreInputCoverage } from "./census-score-inputs";
import { scoreValueForPresentation } from "./score-presentation";
import { crashEvidenceState, resolveEstimatedDomains, transitEvidenceState } from "./estimated-source";

type Metrics = Record<string, unknown>;

/** The five census tables the income and burden proxy reads. */
const PROXY_TABLES = ["income", "poverty", "race", "vehicleAccess", "commuteMode"];

/** The census tables each figure needs. Without one of them the figure was not measured. */
const CENSUS_FIGURES: Record<string, readonly string[]> = {
  totalPopulation: ["tracts"],
  tractCount: ["tracts"],
  medianIncome: ["income"],
  pctMinority: ["race"],
  pctBelowPoverty: ["poverty"],
  pctTransit: ["commuteMode"],
  pctWalk: ["commuteMode"],
  pctBike: ["commuteMode"],
  pctWfh: ["commuteMode"],
  pctZeroVehicle: ["vehicleAccess"],
  walkBikeAccessTier: ["commuteMode", "vehicleAccess"],
  walkBikeAccessScoreBoost: ["commuteMode", "vehicleAccess"],
  walkBikeAccessRationale: ["commuteMode", "vehicleAccess"],
  lowIncomeTracts: ["income"],
  highPovertyTracts: ["poverty"],
  highMinorityTracts: ["race"],
  lowVehicleAccessTracts: ["vehicleAccess"],
  highTransitDependencyTracts: ["commuteMode"],
  disadvantagedTracts: PROXY_TABLES,
  pctDisadvantaged: PROXY_TABLES,
  burdenedLowIncomeTracts: PROXY_TABLES,
  proxyDisadvantagedFlag: PROXY_TABLES,
  title6Flags: ["tracts"],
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

const CENSUS_SNAPSHOT_COUNTS = ["tractCount", "corridorTracts", "countyTracts"];

function asRecord(value: unknown): Metrics | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Metrics) : null;
}

function nulled(record: Metrics, keys: readonly string[]): Metrics {
  return Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, null]));
}

/** The run's metrics with every figure it did not measure set to null. The input is not changed. */
export function withMeasuredFigures<T extends Metrics>(metrics: T): T {
  const censusMissing = resolveCensusScoreInputCoverage(metrics).measured === false;
  const tables = asRecord(metrics.censusMeasuredUniverses) ?? {};
  const unmeasured = Object.keys(CENSUS_FIGURES).filter(
    (key) => censusMissing || CENSUS_FIGURES[key].some((table) => tables[table] === false)
  );

  const crashes = crashEvidenceState(metrics);
  if (crashes === "unavailable" || crashes === "withheld") unmeasured.push(...CRASH_FIGURES);
  if (crashes === "unavailable") unmeasured.push(...CRASH_RECORD_TOTALS);
  if (transitEvidenceState(metrics) === "unavailable") unmeasured.push(...TRANSIT_FIGURES);
  // Estimated jobs are a share of the census population.
  if (censusMissing && resolveEstimatedDomains(metrics).lodes) unmeasured.push("totalJobs", "jobsPerResident");

  const snapshots = asRecord(metrics.sourceSnapshots);
  const census = asRecord(snapshots?.census);
  return {
    ...metrics,
    ...nulled(metrics, unmeasured),
    ...(censusMissing && census
      ? { sourceSnapshots: { ...snapshots, census: { ...census, ...nulled(census, CENSUS_SNAPSHOT_COUNTS) } } }
      : {}),
  };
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

/** What to print where a figure or score is absent: "Withheld" is a decision, "Not measured" is a missing read. */
export function absentFigureLabel(metrics: Metrics | null | undefined, key: string): "Withheld" | "Not measured" {
  return key.endsWith("Score") || (CRASH_FIGURES.includes(key) && crashEvidenceState(metrics) === "withheld")
    ? "Withheld"
    : "Not measured";
}

/** The run's map data with the corridor's scores as they may be shown. Older runs saved withheld ones. */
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
        : feature
    ),
  };
}

/** Why the run has no crash figures, as it recorded it. Null when it has them or did not say. */
export function crashFiguresMissingReason(metrics: Metrics): string | null {
  const state = crashEvidenceState(metrics);
  if (state === "withheld") {
    return "More crashes matched this area than one run reads, so severity counts, density and the safety score are withheld.";
  }
  if (state !== "unavailable") return null;
  const note = asRecord(asRecord(metrics.sourceSnapshots)?.crashes)?.note;
  return typeof note === "string" && note.trim()
    ? note.trim()
    : "No crash source answered for this run. Crash figures were not measured or estimated.";
}
