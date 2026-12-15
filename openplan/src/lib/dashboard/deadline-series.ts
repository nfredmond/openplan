import type { InsightSeries } from "@/lib/dashboard/insights";

/**
 * "Deadlines by month" as a chart series. It counts the same dated items the
 * Coming up rail lists, so the chart and the list cannot disagree.
 *
 * A failed source blocks the chart, because a month drawn short of a source
 * reads as a quiet month. A capped source draws the chart with a footnote,
 * because every bar is then a floor, not a count.
 */
export function deadlinesByMonthSeries(
  buckets: ReadonlyArray<{ month: string; label: string; count: number }>,
  failed: boolean,
  capped: boolean,
  pending = false
): InsightSeries {
  if (failed) {
    return {
      points: [],
      blockedReason: "Some deadline sources could not be read, so a monthly count would undercount.",
      blockedKind: "unreadable",
      max: 0,
    };
  }
  if (pending) {
    return {
      points: [],
      blockedReason: "Monthly totals are unavailable until all deadline sources are set up.",
      blockedKind: "pending",
      max: 0,
    };
  }
  if (buckets.every((bucket) => bucket.count === 0)) {
    return {
      points: [],
      blockedReason: capped
        ? "Only part of the deadline list was available. Check My Work for dates."
        : "No deadlines are listed for these months.",
      blockedKind: capped ? "truncated" : "empty",
      max: 0,
    };
  }
  const points = buckets.map((bucket) => {
    const label = `${bucket.label} ${bucket.month.slice(0, 4)}`;
    const formattedValue = `${bucket.count} ${capped ? "listed" : "due"}`;
    return { label, value: bucket.count, formattedValue, detail: `${formattedValue} in ${label}` };
  });
  return {
    points,
    blockedReason: null,
    blockedKind: null,
    max: Math.max(...points.map((point) => point.value)),
    footnote: capped ? "Only part of the list was available. More deadlines may be due." : undefined,
  };
}
