/**
 * Runs keep a density to one decimal, so a small count over a large area is
 * stored as 0. Printed as it is, "0/sq mi" beside 21 fatal crashes reads as
 * none. The stored number stays: scores and saved records are built on it.
 */
export function densityFigure(rate: number | null, count: unknown): number | string | null {
  return rate === 0 && Number(count) > 0 ? "less than 0.1" : rate;
}

/** The count behind each density a run stores. A source that lists only fatal crashes has no injury count. */
const COUNTS: Record<string, ((metrics: Record<string, unknown>) => unknown) | undefined> = {
  crashesPerSquareMile: (metrics) => metrics.totalInjuryCrashes ?? metrics.totalFatalCrashes,
  stopsPerSquareMile: (metrics) => metrics.totalTransitStops,
};

const WALK_BIKE_ZERO = /(\btransit stop density )0(?=\/sq mi)/g;

/** A run's figure as it may be printed. Every figure but a density is returned as stored. */
export function printedMetric(metrics: Record<string, unknown>, key: string): unknown {
  const value = metrics[key];
  if (key === "walkBikeAccessRationale" && typeof value === "string") {
    return Number(metrics.totalTransitStops) > 0 ? value.replace(WALK_BIKE_ZERO, "$1less than 0.1") : value;
  }
  const count = COUNTS[key];
  return count && typeof value === "number" ? densityFigure(value, count(metrics)) : value;
}

/** Every figure of a run as it may be printed. */
export function printedMetrics(metrics: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(metrics).map((key) => [key, printedMetric(metrics, key)]));
}

/** The same for prose a run saved with the rounded 0 in it. Only the transit line gives the count of stops. */
export function withoutZeroDensities(text: string): string {
  const stopsCounted = /\bTransit Access:\** [1-9][\d,]* stops \(/.test(text);
  return (stopsCounted ? text.replace(WALK_BIKE_ZERO, "$1less than 0.1") : text)
    .replace(/(\b[1-9][\d,]* fatal crashes\b[^\n]*\bFatal crash density: )0(?=\/sq mi)/g, "$1less than 0.1")
    .replace(/(\b[1-9][\d,]* non-fatal injury crashes\b[^\n]*\bReportable crash density: )0(?=\/sq mi)/g, "$1less than 0.1")
    .replace(/(\bTransit Access:\** [1-9][\d,]* stops \()0(?=\/sq mi)/g, "$1less than 0.1");
}
