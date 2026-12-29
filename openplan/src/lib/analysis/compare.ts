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
  /** One sentence per reason. Null when comparable. */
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

const CRASH_METRICS = new Set(["totalFatalCrashes", "safetyScore", "overallScore"]);

function crashCoverage(metrics: MetricsRecord) {
  const snapshot = (metrics.sourceSnapshots as MetricsRecord | undefined)?.crashes as MetricsRecord | undefined;
  const quality = metrics.dataQuality as MetricsRecord | undefined;
  const source = typeof snapshot?.source === "string" ? snapshot.source.trim() : "";
  const severity = snapshot?.severityCompleteness;
  const scope = severity === "kabco_full" ? "all severities" : severity === "fatal_injury_only"
    ? "fatal and injury" : severity === "fatal_only" ? "fatal only" : null;
  const list = snapshot?.yearsQueried;
  const years = Array.isArray(list) && list.every(y => Number.isInteger(y) && y >= 1900 && y <= 9999)
    ? [...new Set<number>(list)].sort((a, b) => a - b) : [];
  const through = snapshot?.publishedThrough;
  const lastYear = years.at(-1);
  const estimated = crashEvidenceState(metrics) === "estimated";
  const unclassified = Number(snapshot?.unclassifiedCrashes);
  // How many of those the source left open as fatal. Runs from before 2026-12-29 did not record it.
  const possiblyFatal = typeof snapshot?.unclassifiedPossiblyFatal === "number" ? snapshot.unclassifiedPossiblyFatal : null;
  const skipped = years.find((y, i) => i > 0 && y !== years[i - 1] + 1);
  const severityGap = !(unclassified > 0) ? null
    : `${unclassified === 1 ? "1 crash has" : `${unclassified} crashes have`} no severity` +
      (!possiblyFatal ? "" : possiblyFatal < unclassified ? `, ${possiblyFatal} could be fatal` : " and could be fatal");
  // Why the read cannot stand for every crash of any severity.
  const gaps: string[] = [];
  if (quality?.crashDataAvailable === false) gaps.push("no crash data was available");
  else if (snapshot?.truncated === true || quality?.crashDataComplete === false) gaps.push("not every crash record was read");
  if (skipped) gaps.push(`crash year ${skipped - 1} is missing`);
  if (typeof through === "string" && lastYear && through < lastYear + "-12-31") gaps.push(`crash records stop at ${through}`);
  const unrecorded = !source || ["unknown", "source-unavailable", "out-of-coverage"].includes(source) ? "no crash source recorded"
    : !scope ? "crash severities covered not recorded"
    : !years.length ? "crash years not recorded"
    : typeof snapshot?.truncated !== "boolean" ? "not recorded whether every crash was read"
    : null;
  const label = typeof snapshot?.label === "string" && snapshot.label.trim() ? snapshot.label : source;
  // A completed extract says what was read, never that every crash was reported.
  const status = estimated ? "estimated from area" : gaps[0] ?? severityGap ?? (unrecorded ? "coverage unknown" : "complete read");
  if (unrecorded) gaps.push(unrecorded);
  const allGaps = severityGap ? [...gaps, severityGap] : gaps;
  return {
    source, severity: scope, years: years.join(", "), estimated, gap: allGaps,
    // A crash with no severity still leaves the fatal count whole when the source says nobody died in it.
    fatalGap: possiblyFatal === 0 ? gaps : allGaps,
    description: [label || "Source unknown", years.join(", ") || "years unknown", scope, status].filter(Boolean).join(" · "),
  };
}

export function compareCrashCoverage(currentMetrics: MetricsRecord, baselineMetrics: MetricsRecord) {
  const current = crashCoverage(currentMetrics);
  const baseline = crashCoverage(baselineMetrics);
  const differences = [
    current.source && baseline.source && current.source !== baseline.source && "The runs use different crash sources.",
    current.years && baseline.years && current.years !== baseline.years && "The runs cover different crash years.",
    current.severity && baseline.severity && current.severity !== baseline.severity && "The crash sources cover different severities.",
    current.estimated && baseline.estimated ? "Both runs estimated crashes from area."
      : current.estimated ? "This run estimated crashes from area."
      : baseline.estimated ? "The baseline estimated its crash figures from area." : null,
  ];
  const refusal = (a: string[], b: string[]) => [
    ...differences,
    ...a.map(gap => `${b.includes(gap) ? "Both runs" : "This run"}: ${gap}.`),
    ...b.filter(gap => !a.includes(gap)).map(gap => `Baseline: ${gap}.`),
  ].filter(Boolean).join(" ") || null;
  return {
    current: current.description, baseline: baseline.description,
    fatalReason: refusal(current.fatalGap, baseline.fatalGap),
    reason: refusal(current.gap, baseline.gap),
  };
}

export type CrashCoverageComparison = ReturnType<typeof compareCrashCoverage>;

/** A value and how it reads. */
function readMetric(metrics: MetricsRecord, key: string): { value: number | null; label: string } {
  const value = asNumber(metrics[key]);
  return { value, label: value === null ? absentFigureLabel(metrics, key) : `${value}` };
}

// Compare the saved footprint exactly. A different first vertex, winding,
// hole order or multipart order does not change the area. Never round a point.
function ringKey(ring: unknown): string | null {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  const points: string[] = [];
  for (const point of ring) {
    if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
    const key = `${point[0]},${point[1]}`;
    if (points.at(-1) !== key) points.push(key);
  }
  if (points.pop() !== points[0] || points.length < 3) return null;
  const start = points.reduce((best, point, i) => point < points[best] ? i : best, 0);
  const rotated = points.slice(start).concat(points.slice(0, start));
  const tail = rotated.slice(1);
  return rotated[0] + "|" + [tail.join("|"), tail.reverse().join("|")].sort()[0];
}

function areaKey(value: unknown) {
  const shape = value as { type?: string; coordinates?: unknown } | null;
  const parts = shape?.type === "Polygon" ? [shape.coordinates]
    : shape?.type === "MultiPolygon" ? shape.coordinates : null;
  if (!Array.isArray(parts) || !parts.length) return null;
  const polygons: string[] = [];
  for (const polygon of parts) {
    if (!Array.isArray(polygon) || !polygon.length) return null;
    const [outer, ...holes] = polygon.map(ringKey);
    if (!outer || holes.includes(null)) return null;
    polygons.push([outer, ...holes.sort()].join("/"));
  }
  return polygons.sort().join(";");
}

export function studyAreaRefusal(current: unknown, baseline: unknown): string | null {
  const a = areaKey(current);
  const b = areaKey(baseline);
  if (!a || !b) return "Cannot tell whether the study areas match. A saved boundary is missing or incomplete.";
  return a === b ? null : "The study areas differ.";
}

export function buildMetricDeltas(
  currentStored: MetricsRecord,
  baselineStored: MetricsRecord,
  areaRefusal: string | null = null
): MetricDelta[] {
  return buildMetricComparison(currentStored, baselineStored, areaRefusal).deltas;
}

/** Keep the same ordered reasons on the card, above the table and in exports. */
export function buildMetricComparison(currentStored: MetricsRecord, baselineStored: MetricsRecord, areaRefusal: string | null) {
  const currentMetrics = presentRunMetrics(currentStored);
  const baselineMetrics = presentRunMetrics(baselineStored);
  // Read once per comparison rather than once per metric: both runs record their
  // own transit method, and whether the two agree is a property of the PAIR.
  const transitRefusal = transitComparabilityRefusal(
    resolveTransitMethod(currentMetrics),
    resolveTransitMethod(baselineMetrics)
  );
  const censusRefusal = censusAreaRefusal(currentMetrics, baselineMetrics);
  const crash = compareCrashCoverage(currentMetrics, baselineMetrics);

  const used = new Set<string>();
  const deltas = COMPARISON_METRICS.map(({ key, label }) => {
    const { value: current, label: currentLabel } = readMetric(currentMetrics, key);
    const { value: baseline, label: baselineLabel } = readMetric(baselineMetrics, key);
    // A score that carries both kinds of figure can be refused for both reasons,
    // and the reader is owed each one.
    const reasons = [
      areaRefusal,
      CRASH_METRICS.has(key) && [currentMetrics[key], baselineMetrics[key]].some(value => asNumber(value) !== null)
        ? key === "totalFatalCrashes" ? crash.fatalReason : crash.reason : null,
      TRANSIT_SENSITIVE_METRIC_KEYS.has(key) ? transitRefusal : null,
      CENSUS_SENSITIVE_METRIC_KEYS.has(key) ? censusRefusal : null,
    ].filter((reason): reason is string => reason !== null);
    for (const reason of reasons) used.add(reason);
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

  // The safety refusal also covers every reason for withholding a fatal count.
  const crashReason = crash.reason && used.has(crash.reason) ? crash.reason : crash.fatalReason;
  const refusal = [areaRefusal, crashReason, transitRefusal, censusRefusal]
    .filter(reason => reason && used.has(reason)).join(" ") || null;
  return { deltas, refusal, crashCoverage: crash };
}

/**
 * How many figures could be compared, and how many of those changed.
 *
 * A null delta was never compared, so it is counted on neither side. "No
 * change" beside a pair of runs with nothing to subtract is a finding nobody made.
 */
export function describeMovement(deltas: readonly Pick<MetricDelta, "delta">[]) {
  const compared = deltas.filter((row) => row.delta !== null);
  const changed = compared.filter((row) => row.delta !== 0).length;
  const count = compared.length;
  const figures = `${count < deltas.length ? "compared " : ""}figure${count === 1 ? "" : "s"}`;
  return {
    changed,
    compared: count,
    total: deltas.length,
    label: count === 0 ? "Nothing could be compared"
      : changed > 0 ? `${changed} of ${count} ${figures} changed` : `No change in ${count} ${figures}`,
  };
}

export type ComparisonMovement = ReturnType<typeof describeMovement>;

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
