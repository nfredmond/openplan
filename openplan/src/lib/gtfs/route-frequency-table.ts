/**
 * THE ROUTE FREQUENCY TABLE: one line per route and direction, read from the
 * per-day rows an import already stored in `gtfs_route_service_levels`.
 *
 * Pure. The seven stored days are rolled up here, at read time, through
 * `groupServiceDays`, so the workweek stays a parameter (see that module).
 *
 * Two rules the numbers depend on:
 *   - A day group with no stored row prints `ROUTE_FREQUENCY_NO_SERVICE` in
 *     words. A missing row means no service or nothing derived, and 0 would
 *     claim the first.
 *   - No first or last departure is read or printed. This lane presents how
 *     often service runs and never a clock time a rider could act on.
 */

import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import {
  DEFAULT_SERVICE_DAY_GROUPING_PROFILE,
  formatServiceDaySeconds,
  groupServiceDays,
  median,
  type ServiceDayGroupingProfile,
} from "./service-day-groups";
import type { GtfsServiceDayName } from "./types";

/** What a group with no stored row says, on screen and in the file. */
export const ROUTE_FREQUENCY_NO_SERVICE = "No service or not derived";

/** What a route says when its feed gives no direction. */
export const ROUTE_FREQUENCY_NO_DIRECTION = "Not given";

/**
 * What the table asks `gtfs_route_service_levels` for. The clients are untyped,
 * so the tests assert on this string and `RouteServiceDayRow` mirrors it.
 */
export const GTFS_ROUTE_FREQUENCY_COLUMNS = [
  "route_id",
  "direction_id",
  "route_short_name",
  "route_long_name",
  "service_day",
  "trips_per_day",
  "peak_headway_seconds",
  "peak_headway_is_lower_bound",
  "peak_window_start_seconds",
  "served_hours",
  "span_hours",
  "stops_served",
].join(", ");

/**
 * The total order a paged read of the table uses. With the version fixed these
 * three are the table's own unique key, so no row can repeat or go missing
 * between pages.
 */
export const GTFS_ROUTE_FREQUENCY_ORDER = ["route_id", "direction_id", "service_day"] as const;

/** One stored row: one route, direction and day. */
export type RouteServiceDayRow = {
  route_id: string;
  direction_id: number | null;
  route_short_name: string | null;
  route_long_name: string | null;
  service_day: string;
  trips_per_day: number | null;
  peak_headway_seconds: number | null;
  peak_headway_is_lower_bound: boolean | null;
  peak_window_start_seconds: number | null;
  served_hours: number | null;
  span_hours: number | null;
  stops_served: number | null;
};

/** One group of days on one line, for example Weekday. */
export type RouteFrequencyDayGroup = {
  key: string;
  label: string;
  /** Trips on a representative day: the median of the days stored. Null when none is. */
  tripsPerDay: number | null;
  minTripsPerDay: number | null;
  maxTripsPerDay: number | null;
  /** True when the days in the group do not all have the same service. */
  varies: boolean;
  /** Days of the group with no stored row, when at least one other day has one. */
  daysMissing: GtfsServiceDayName[];
  /** Median busiest-hour headway across the days stored, in minutes. */
  peakHeadwayMinutes: number | null;
  /** True when that headway is a floor: the busiest hour held one trip or none. */
  peakHeadwayIsMinimum: boolean;
  /** The busiest hours the feed itself shows, counted from the start of the service day. */
  peakHours: number[];
  /** Clock hours with at least one trip, on a representative day. */
  hoursWithService: number | null;
  /** Clock hours from the first trip's hour to the last trip's, on a representative day. */
  spanHours: number | null;
};

export type RouteFrequencyLine = {
  key: string;
  routeId: string;
  /** GTFS `direction_id`, or null when the feed gives none. */
  directionId: number | null;
  shortName: string | null;
  longName: string | null;
  /** The most stops served on any one stored day. */
  stopsServed: number | null;
  groups: RouteFrequencyDayGroup[];
};

/** The table, with the day groups its lines are split into, in column order. */
export type RouteFrequencyTable = {
  groups: Array<{ key: string; label: string }>;
  lines: RouteFrequencyLine[];
};

/** The name a route is listed and sorted by. */
export function routeFrequencyRouteLabel(line: Pick<RouteFrequencyLine, "routeId" | "shortName" | "longName">): string {
  return (line.shortName ?? "").trim() || (line.longName ?? "").trim() || line.routeId;
}

function lineKey(row: Pick<RouteServiceDayRow, "route_id" | "direction_id">): string {
  return JSON.stringify([row.route_id, row.direction_id ?? null]);
}

/** One key per stored row, so a read can prove it returned no row twice. */
export function routeServiceDayKey(row: Pick<RouteServiceDayRow, "route_id" | "direction_id" | "service_day">): string {
  return JSON.stringify([row.route_id, row.direction_id ?? null, row.service_day]);
}

function present(values: Array<number | null | undefined>): number[] {
  return values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
}

const ROUTE_ORDER = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Roll stored day rows into the table. `rows` may arrive in any order; the
 * lines come back by route name, then direction.
 */
export function buildRouteFrequencyTable(
  rows: readonly RouteServiceDayRow[],
  profile: ServiceDayGroupingProfile = DEFAULT_SERVICE_DAY_GROUPING_PROFILE
): RouteFrequencyTable {
  const byLine = new Map<string, RouteServiceDayRow[]>();
  for (const row of rows) {
    const key = lineKey(row);
    const dayRows = byLine.get(key);
    if (dayRows) dayRows.push(row);
    else byLine.set(key, [row]);
  }

  const lines = [...byLine.entries()].map(([key, dayRows]): RouteFrequencyLine => {
    const byDay = new Map(dayRows.map((row) => [row.service_day, row]));
    const summaries = groupServiceDays(
      dayRows.map((row) => ({
        serviceDay: row.service_day as GtfsServiceDayName,
        tripsPerDay: row.trips_per_day ?? 0,
        // Not read. See the header.
        firstDepartureSeconds: null,
        lastDepartureSeconds: null,
        peakHeadwayMinutes:
          row.peak_headway_seconds === null || row.peak_headway_seconds === undefined
            ? null
            : Math.round((row.peak_headway_seconds / 60) * 10) / 10,
        // A reporting tier is not stored and this table shows none.
        frequentServiceTierMinutes: null,
        peakHour:
          row.peak_window_start_seconds === null || row.peak_window_start_seconds === undefined
            ? null
            : Math.floor(row.peak_window_start_seconds / 3600),
      })),
      profile
    );

    const groups = summaries.map((summary): RouteFrequencyDayGroup => {
      const stored = summary.daysPresent.map((day) => byDay.get(day)!);
      const withHeadway = stored.filter(
        (row) => row.peak_headway_seconds !== null && row.peak_headway_seconds !== undefined
      );
      // A floor is the longest headway a day can store (one trip in its busiest
      // hour), so the median rests on one exactly when at least half the days
      // are floors. Anything but an explicit false counts as a floor.
      const floors = withHeadway.filter((row) => row.peak_headway_is_lower_bound !== false).length;
      const partlyMissing = stored.length > 0 && summary.daysMissing.length > 0;

      return {
        key: summary.group.key,
        label: summary.group.label,
        tripsPerDay: summary.tripsPerDay,
        minTripsPerDay: summary.minTripsPerDay,
        maxTripsPerDay: summary.maxTripsPerDay,
        varies: summary.varies || partlyMissing,
        daysMissing: partlyMissing ? summary.daysMissing : [],
        peakHeadwayMinutes: summary.medianPeakHeadwayMinutes,
        peakHeadwayIsMinimum: withHeadway.length > 0 && floors * 2 >= withHeadway.length,
        peakHours: summary.peakHours,
        hoursWithService: median(present(stored.map((row) => row.served_hours))),
        spanHours: median(present(stored.map((row) => row.span_hours))),
      };
    });

    const stops = present(dayRows.map((row) => row.stops_served));
    return {
      key,
      routeId: dayRows[0].route_id,
      directionId: dayRows[0].direction_id ?? null,
      shortName: dayRows[0].route_short_name,
      longName: dayRows[0].route_long_name,
      stopsServed: stops.length > 0 ? Math.max(...stops) : null,
      groups,
    };
  });

  lines.sort(
    (left, right) =>
      ROUTE_ORDER.compare(routeFrequencyRouteLabel(left), routeFrequencyRouteLabel(right)) ||
      ROUTE_ORDER.compare(left.routeId, right.routeId) ||
      (left.directionId ?? -1) - (right.directionId ?? -1)
  );
  return { groups: profile.groups.map((group) => ({ key: group.key, label: group.label })), lines };
}

/* -------------------------------------------------------------------------- */
/* Words shared by the screen and the file                                      */
/* -------------------------------------------------------------------------- */

function dayLabel(day: GtfsServiceDayName): string {
  return day.charAt(0).toUpperCase() + day.slice(1);
}

/** "Friday", or "Thursday, Friday". Empty when every day of the group is stored or none is. */
export function routeFrequencyMissingDays(group: RouteFrequencyDayGroup): string {
  return group.daysMissing.map(dayLabel).join(", ");
}

/** "07:00", or "07:00, 16:00" when the days of a group peak at different hours. */
export function routeFrequencyPeakHours(group: RouteFrequencyDayGroup): string {
  return group.peakHours.map((hour) => formatServiceDaySeconds(hour * 3600)).join(", ");
}

/* -------------------------------------------------------------------------- */
/* The file                                                                     */
/* -------------------------------------------------------------------------- */

const GROUP_CSV_COLUMNS: ReadonlyArray<{
  heading: (label: string) => string;
  cell: (group: RouteFrequencyDayGroup) => unknown;
}> = [
  { heading: (label) => `${label} trips per day`, cell: (group) => group.tripsPerDay ?? ROUTE_FREQUENCY_NO_SERVICE },
  { heading: (label) => `${label} fewest trips in a day`, cell: (group) => group.minTripsPerDay },
  { heading: (label) => `${label} most trips in a day`, cell: (group) => group.maxTripsPerDay },
  { heading: (label) => `${label} days with no service or not derived`, cell: routeFrequencyMissingDays },
  { heading: (label) => `${label} peak headway (minutes)`, cell: (group) => group.peakHeadwayMinutes },
  {
    heading: (label) => `${label} peak headway is a minimum`,
    cell: (group) => (group.peakHeadwayMinutes === null ? null : group.peakHeadwayIsMinimum ? "Yes" : "No"),
  },
  { heading: (label) => `${label} peak hour`, cell: routeFrequencyPeakHours },
  { heading: (label) => `${label} hours with service`, cell: (group) => group.hoursWithService },
  { heading: (label) => `${label} hours from first to last trip`, cell: (group) => group.spanHours },
];

/**
 * The table as a file a planner opens. The feed, its service window and every
 * note that qualifies the numbers come first, one per row, then a blank row,
 * the column names and one row per line of the table.
 */
export function routeFrequencyCsv(input: {
  feedName: string;
  serviceWindow: string;
  caveats: readonly string[];
  table: RouteFrequencyTable;
}): string {
  const heading = [
    ["Route frequency", input.feedName],
    ["Service window", input.serviceWindow],
    ...input.caveats.map((caveat) => ["Note", caveat]),
  ].map((cells) => cells.map(escapeCsvField).join(","));

  const columns = [
    "Route",
    "Route name",
    "Route ID",
    "Direction",
    ...input.table.groups.flatMap((group) => GROUP_CSV_COLUMNS.map((column) => column.heading(group.label))),
    "Most stops served in a day",
  ];

  const rows = input.table.lines.map((line) =>
    [
      line.shortName,
      line.longName,
      line.routeId,
      line.directionId ?? ROUTE_FREQUENCY_NO_DIRECTION,
      ...line.groups.flatMap((group) => GROUP_CSV_COLUMNS.map((column) => column.cell(group))),
      line.stopsServed,
    ]
      .map(csvCellForValue)
      .join(",")
  );

  return [...heading, "", columns.map(escapeCsvField).join(","), ...rows].join("\n") + "\n";
}
