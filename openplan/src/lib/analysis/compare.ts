import {
  resolveTransitMethod,
  transitComparabilityRefusal,
} from "@/lib/data-sources/transit/method";
import { crashEvidenceState } from "@/lib/analysis/estimated-source";
import { absentFigureLabel, presentRunMetrics } from "@/lib/analysis/run-evidence";

export type MetricDelta = {
  key: string;
  label: string;
  current: number | null;
  baseline: number | null;
  /** The two values as they read, "Not measured" or "Withheld" where there is no number. */
  currentLabel: string;
  baselineLabel: string;
  delta: number | null;
  deltaPct: number | null;
  /**
   * True when both runs carry a number and subtracting them would describe
   * something other than the corridor.
   *
   * A NULL DELTA ALREADY EXISTS AND IS NOT THE SAME THING. A null delta means
   * one of the two runs has no value; this means BOTH have one and the
   * two were produced by different measurements, so the difference between them
   * is an artefact of the method. Rendering it would be worse than rendering
   * nothing, because a reader has no way to tell the two apart.
   */
  incomparable: boolean;
  /** Why, in one sentence a planner can act on. Null when comparable. */
  incomparableReason: string | null;
};

const COMPARISON_METRICS: Array<{ key: string; label: string }> = [
  { key: "overallScore", label: "Overall Score" },
  { key: "accessibilityScore", label: "Accessibility Score" },
  { key: "safetyScore", label: "Safety Score" },
  { key: "equityScore", label: "Equity Score" },
  { key: "totalTransitStops", label: "Transit Stops" },
  { key: "totalFatalCrashes", label: "Fatal Crashes" },
  { key: "pctDisadvantaged", label: "Disadvantaged Tracts (%, ACS proxy)" },
  { key: "pctZeroVehicle", label: "Zero-Vehicle Households (%)" },
];

/**
 * THE METRICS A CHANGE OF TRANSIT MEASUREMENT MAKES INCOMPARABLE.
 *
 * `totalTransitStops` is the obvious one: an OpenStreetMap tally counts mapped
 * objects — platforms, stop positions, both kerbs of a street where somebody
 * traced both — while a GTFS feed counts the stops its own schedule calls at.
 * The gap between the two is a mapping artefact, and "Transit Stops: +412
 * (+38%)" states that service grew.
 *
 * THE TWO SCORES ARE HERE FOR A REASON THAT IS EASY TO ARGUE AWAY AND SHOULD
 * NOT BE. `accessibilityScore` carries the transit term directly, so a change of
 * method moves it by up to nine points with nothing about the corridor having
 * changed; `overallScore` is 35% accessibility, so it moves with it. Leaving
 * them comparable would keep the headline tiles subtractable and put exactly the
 * misleading number back on the most-read part of the card — which is where a
 * planner takes their first read, and the one they screenshot.
 *
 * `safetyScore`, `equityScore` and the census metrics are NOT here, because
 * nothing about them changes with the transit source. Marking them would train a
 * reader to ignore the flag, which is how a caveat stops working.
 */
export const TRANSIT_SENSITIVE_METRIC_KEYS = new Set([
  "totalTransitStops",
  "accessibilityScore",
  "overallScore",
]);

/**
 * The metrics that move when the census figures cover a different area.
 *
 * A run counted over the whole county set and a run counted over the tracts a
 * corridor touches describe different groups of people, so the gap between
 * their shares says nothing about the corridor. The two shares and the equity
 * score are built from tract figures. The accessibility score reads the commute
 * and zero-vehicle shares, and the overall score carries both scores.
 *
 * Safety, transit stops and fatal crashes are NOT here: none of them reads a
 * census figure.
 */
export const CENSUS_SENSITIVE_METRIC_KEYS = new Set([
  "pctDisadvantaged",
  "pctZeroVehicle",
  "equityScore",
  "accessibilityScore",
  "overallScore",
]);

/** The metrics that cannot be subtracted when one run estimated its crashes and the other counted them. */
const CRASH_SENSITIVE_METRIC_KEYS = new Set(["totalFatalCrashes", "safetyScore", "overallScore"]);

/** Why two runs' crash figures cannot be subtracted. Null when they can. */
function crashEvidenceRefusal(currentMetrics: MetricsRecord, baselineMetrics: MetricsRecord): string | null {
  const current = crashEvidenceState(currentMetrics);
  const baseline = crashEvidenceState(baselineMetrics);
  if (current === baseline || (current !== "estimated" && baseline !== "estimated")) return null;
  return (
    `Different crash evidence: ${current === "estimated" ? "this run" : "the baseline"} estimated its crash figures ` +
    `from area and the other run does not say it did, so no delta is shown.`
  );
}

const CENSUS_AREA_PHRASES: Record<string, string> = {
  clipped: "tracts centered inside the corridor",
  touching_tracts: "every tract the corridor touches",
  unclipped_county_fallback: "the whole county set",
  empty: "no census tracts",
};

/** The area a run's census figures cover, as the run recorded it. Null when it did not. */
function censusClipStatus(metrics: MetricsRecord): string | null {
  const snapshots = metrics.sourceSnapshots;
  const census =
    snapshots && typeof snapshots === "object" ? (snapshots as Record<string, unknown>).census : null;
  const status = census && typeof census === "object" ? (census as Record<string, unknown>).clipStatus : null;
  return typeof status === "string" && status.length > 0 ? status : null;
}

/**
 * Why two runs' census figures cannot be subtracted. Null when they can.
 *
 * Stored runs are never rewritten, so a run from before this was recorded stays
 * silent. Two silent runs still compare, as they always did. One silent run
 * beside one that stated its area does not, because nothing shows they match.
 */
function censusAreaRefusal(currentMetrics: MetricsRecord, baselineMetrics: MetricsRecord): string | null {
  const current = censusClipStatus(currentMetrics);
  const baseline = censusClipStatus(baselineMetrics);
  if (current === baseline) return null;

  if (current === null || baseline === null) {
    return (
      `Census area not recorded: ${current === null ? "this run" : "the baseline"} did not record what area ` +
      `its census figures cover, so no delta is shown.`
    );
  }

  return (
    `Different census areas: this run counted ${CENSUS_AREA_PHRASES[current] ?? "another area"}, the baseline ` +
    `counted ${CENSUS_AREA_PHRASES[baseline] ?? "another area"}. A difference between them is a change in the ` +
    `area counted, not a change in the corridor, so no delta is shown.`
  );
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

type MetricsRecord = Record<string, unknown>;

export function buildMetricDeltas(
  currentStored: MetricsRecord,
  baselineStored: MetricsRecord
): MetricDelta[] {
  const currentMetrics = presentRunMetrics(currentStored);
  const baselineMetrics = presentRunMetrics(baselineStored);
  // Read once per comparison rather than once per metric: both runs record their
  // own transit method, and whether the two agree is a property of the PAIR.
  const transitRefusal = transitComparabilityRefusal(
    resolveTransitMethod(currentMetrics),
    resolveTransitMethod(baselineMetrics)
  );
  const censusRefusal = censusAreaRefusal(currentMetrics, baselineMetrics);
  const crashRefusal = crashEvidenceRefusal(currentMetrics, baselineMetrics);

  return COMPARISON_METRICS.map(({ key, label }) => {
    const current = asNumber(currentMetrics[key]);
    const baseline = asNumber(baselineMetrics[key]);
    const currentLabel = current === null ? absentFigureLabel(currentMetrics, key) : `${current}`;
    const baselineLabel = baseline === null ? absentFigureLabel(baselineMetrics, key) : `${baseline}`;
    // A score that carries both kinds of figure can be refused for both reasons,
    // and the reader is owed each one.
    const reasons = [
      transitRefusal !== null && TRANSIT_SENSITIVE_METRIC_KEYS.has(key) ? transitRefusal : null,
      censusRefusal !== null && CENSUS_SENSITIVE_METRIC_KEYS.has(key) ? censusRefusal : null,
      crashRefusal !== null && CRASH_SENSITIVE_METRIC_KEYS.has(key) ? crashRefusal : null,
    ].filter((reason): reason is string => reason !== null);
    const incomparableReason = reasons.length > 0 ? reasons.join(" ") : null;

    if (current === null || baseline === null || incomparableReason !== null) {
      return {
        key,
        label,
        current,
        baseline,
        currentLabel,
        baselineLabel,
        delta: null,
        deltaPct: null,
        incomparable: incomparableReason !== null,
        incomparableReason,
      } satisfies MetricDelta;
    }

    const delta = Math.round((current - baseline) * 100) / 100;
    const deltaPct = baseline !== 0 ? Math.round(((current - baseline) / baseline) * 1000) / 10 : null;

    return {
      key,
      label,
      current,
      baseline,
      currentLabel,
      baselineLabel,
      delta,
      deltaPct,
      incomparable: false,
      incomparableReason: null,
    } satisfies MetricDelta;
  });
}

export function formatDelta(delta: number | null): string {
  if (delta === null) return "No comparison";
  if (delta > 0) return `+${delta}`;
  return `${delta}`;
}

/**
 * How a delta reads on the card.
 *
 * `incomparable` is a FOURTH state and not a flavour of `na`. That means one of
 * the runs had no number; this means both did and they may not be subtracted, so
 * the card owes the reader a sentence.
 */
export function deltaTone(delta: number | null): "up" | "down" | "flat" | "na" {
  if (delta === null) return "na";
  if (delta > 0) return "up";
  if (delta < 0) return "down";
  return "flat";
}
