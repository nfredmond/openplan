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
import { GTFS_SERVICE_DAY_NAMES, type GtfsServiceDayName } from "./types";

/** What a group with no stored row says, on screen and in the file. */
export const ROUTE_FREQUENCY_NO_SERVICE = "No trips recorded";

export function routeFrequencyDirections(lines: readonly RouteFrequencyLine[]): boolean {
  return new Set(lines.map((line) => line.directionId)).size > 1;
}

// A GTFS direction distinguishes trips. It does not establish a compass bearing.
export function routeFrequencyDirection(line: RouteFrequencyLine): string {
  return line.directionId === 0 ? "Direction A" : line.directionId === 1 ? "Direction B" : ROUTE_FREQUENCY_NO_DIRECTION;
}

export function missingTripCount(group: RouteFrequencyDayGroup): string {
  return group.dayCountUnavailable ? "No count for this day" : ROUTE_FREQUENCY_NO_SERVICE;
}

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
  "representative_date",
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
  /** The date this day's counts describe. Null on a row stored before the date was kept. */
  representative_date: string | null;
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
  /** How many days of the group have a stored row. Above one, every figure here is a median. */
  daysCounted: number;
  dayCountUnavailable?: boolean;
  /** Trips on a representative day: the median of the days stored. Null when none is. */
  tripsPerDay: number | null;
  minTripsPerDay: number | null;
  maxTripsPerDay: number | null;
  /**
   * True when the stored days differ in trips, peak headway or hours, or when
   * a day of the group has no stored row while another has one.
   */
  varies: boolean;
  /** Days the feed counted for some route but not this one, when another day of the group has a row. */
  daysMissing: GtfsServiceDayName[];
  /** Days of the group the feed has no count for on any route, when another day has a row. */
  daysNotCounted?: GtfsServiceDayName[];
  /** Median busiest-hour headway across the days stored, in minutes. */
  peakHeadwayMinutes: number | null;
  /** True when that headway is a floor: the busiest hour held one trip or none. */
  peakHeadwayIsMinimum: boolean;
  /** The shortest and longest busiest-hour headway on any one stored day. */
  minPeakHeadwayMinutes: number | null;
  maxPeakHeadwayMinutes: number | null;
  /** True when the longest of them is a floor. */
  maxPeakHeadwayIsMinimum: boolean;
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

/** The date one day's counts describe, across every stored row of that day. */
export type RouteFrequencyDateCounted = {
  day: GtfsServiceDayName;
  /** The dates the stored rows name, earliest first. An import stores one. Empty when no row names any. */
  dates: string[];
  /** True when at least one stored row of the day names no date. */
  someNotRecorded: boolean;
};

/** The table, with the day groups its lines are split into, in column order. */
export type RouteFrequencyTable = {
  groups: Array<{ key: string; label: string; days: GtfsServiceDayName[] }>;
  /** One entry per day with a stored row, in the order the groups list their days. */
  datesCounted: RouteFrequencyDateCounted[];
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

/** Busiest-hour headway in minutes, to one decimal place, as the roll-up reads it. */
function headwayMinutes(row: RouteServiceDayRow): number | null {
  return row.peak_headway_seconds === null || row.peak_headway_seconds === undefined
    ? null
    : Math.round((row.peak_headway_seconds / 60) * 10) / 10;
}

/** True when the days do not all hold the same value. A day with none differs from a day with one. */
function differs(values: Array<number | null | undefined>): boolean {
  return new Set(values.map((value) => value ?? null)).size > 1;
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
  const countedDays = new Set(rows.map((row) => row.service_day));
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
        peakHeadwayMinutes: headwayMinutes(row),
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
      // A day no route has a row for was never counted. That is not a day without trips.
      const missing = partlyMissing ? summary.daysMissing : [];
      const notCounted = missing.filter((day) => !countedDays.has(day));
      const headways = present(withHeadway.map(headwayMinutes));
      const longest = headways.length > 0 ? Math.max(...headways) : null;

      return {
        key: summary.group.key,
        label: summary.group.label,
        daysCounted: stored.length,
        ...(stored.length === 0 && !summary.group.days.some((day) => countedDays.has(day))
          ? { dayCountUnavailable: true } : {}),
        tripsPerDay: summary.tripsPerDay,
        minTripsPerDay: summary.minTripsPerDay,
        maxTripsPerDay: summary.maxTripsPerDay,
        varies:
          summary.varies ||
          partlyMissing ||
          differs(stored.map(headwayMinutes)) ||
          differs(stored.map((row) => row.served_hours)) ||
          differs(stored.map((row) => row.span_hours)),
        daysMissing: missing.filter((day) => countedDays.has(day)),
        ...(notCounted.length > 0 ? { daysNotCounted: notCounted } : {}),
        peakHeadwayMinutes: summary.medianPeakHeadwayMinutes,
        peakHeadwayIsMinimum: withHeadway.length > 0 && floors * 2 >= withHeadway.length,
        minPeakHeadwayMinutes: headways.length > 0 ? Math.min(...headways) : null,
        maxPeakHeadwayMinutes: longest,
        maxPeakHeadwayIsMinimum: withHeadway.some(
          (row) => headwayMinutes(row) === longest && row.peak_headway_is_lower_bound !== false
        ),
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

  // An import counts each day on one date for the whole feed, so every row of
  // a day should name the same one. Rows that name another, or none, are
  // reported as they are and never folded into the first.
  const dayOrder = [...new Set([...profile.groups.flatMap((group) => group.days), ...GTFS_SERVICE_DAY_NAMES])];
  const datesCounted = dayOrder.flatMap((day): RouteFrequencyDateCounted[] => {
    const dayRows = rows.filter((row) => row.service_day === day);
    if (dayRows.length === 0) return [];
    const dates = dayRows.map((row) => row.representative_date).filter((date): date is string => Boolean(date));
    return [{ day, dates: [...new Set(dates)].sort(), someNotRecorded: dates.length < dayRows.length }];
  });

  return {
    groups: profile.groups.map((group) => ({ key: group.key, label: group.label, days: [...group.days] })),
    datesCounted,
    lines,
  };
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

/** The same list for days the feed never counted. What follows it on screen is `ROUTE_FREQUENCY_NO_COUNT`. */
export function routeFrequencyUncountedDays(group: RouteFrequencyDayGroup): string {
  return (group.daysNotCounted ?? []).map(dayLabel).join(", ");
}

/** What a listed day says when the feed has no count for it. */
export const ROUTE_FREQUENCY_NO_COUNT = "no count";

/** What heads the dates each day was counted on, on screen and in the file. */
export const ROUTE_FREQUENCY_DATES_LABEL = "Busiest date counted for each day";

/** What a day says when its stored rows name no date. */
export const ROUTE_FREQUENCY_DATE_NOT_RECORDED = "not recorded";

/** "Monday 2026-10-05; Saturday not recorded". Empty when the table has no stored row. */
export function routeFrequencyDatesCounted(table: Pick<RouteFrequencyTable, "datesCounted">): string {
  return (table.datesCounted ?? [])
    .map((entry) => {
      if (entry.dates.length === 0) return `${dayLabel(entry.day)} ${ROUTE_FREQUENCY_DATE_NOT_RECORDED}`;
      const partly = entry.someNotRecorded ? ` (${ROUTE_FREQUENCY_DATE_NOT_RECORDED} for some routes)` : "";
      return `${dayLabel(entry.day)} ${entry.dates.join(" and ")}${partly}`;
    })
    .join("; ");
}

/** True when a group holds more than one day, so its figures are medians. */
function isMedianGroup(group: { days?: readonly GtfsServiceDayName[] }): boolean {
  return (group.days?.length ?? 0) > 1;
}

/** What a group of several days says its medians are taken over, in the file. */
export const ROUTE_FREQUENCY_MEDIAN_BASIS = "The median of the days with service. A day with none is listed, not counted as 0.";

/** "07:00", or "07:00, 16:00" when the days of a group peak at different hours. */
export function routeFrequencyPeakHours(group: RouteFrequencyDayGroup): string {
  return group.peakHours.map((hour) => formatServiceDaySeconds(hour * 3600)).join(", ");
}

/* -------------------------------------------------------------------------- */
/* The file                                                                     */
/* -------------------------------------------------------------------------- */

function yesNo(value: boolean): string {
  return value ? "Yes" : "No";
}

/**
 * The columns each day group adds. `label` is the group's name, followed by
 * "median" when the group holds several days, so the statistic is named where
 * the number is. `severalDays` columns compare the days of a group, and a group
 * of one day has nothing to compare.
 */
const GROUP_CSV_COLUMNS: ReadonlyArray<{
  heading: (label: string, group: string) => string;
  cell: (group: RouteFrequencyDayGroup) => unknown;
  severalDays?: true;
}> = [
  { heading: (label) => `${label} trips per day`, cell: (group) => group.tripsPerDay ?? missingTripCount(group) },
  { heading: (_, group) => `${group} fewest trips in a day`, cell: (group) => group.minTripsPerDay },
  { heading: (_, group) => `${group} most trips in a day`, cell: (group) => group.maxTripsPerDay },
  { heading: (_, group) => `${group} days without recorded trips`, cell: routeFrequencyMissingDays },
  { heading: (_, group) => `${group} days with ${ROUTE_FREQUENCY_NO_COUNT}`, cell: routeFrequencyUncountedDays, severalDays: true },
  { heading: (label) => `${label} peak headway (minutes)`, cell: (group) => group.peakHeadwayMinutes },
  {
    heading: (label) => `${label} peak headway is a minimum`,
    cell: (group) => (group.peakHeadwayMinutes === null ? null : yesNo(group.peakHeadwayIsMinimum)),
  },
  {
    heading: (_, group) => `${group} shortest peak headway in a day (minutes)`,
    cell: (group) => group.minPeakHeadwayMinutes,
    severalDays: true,
  },
  {
    heading: (_, group) => `${group} longest peak headway in a day (minutes)`,
    cell: (group) => group.maxPeakHeadwayMinutes,
    severalDays: true,
  },
  {
    heading: (_, group) => `${group} longest peak headway is a minimum`,
    cell: (group) => (group.maxPeakHeadwayMinutes === null ? null : yesNo(group.maxPeakHeadwayIsMinimum)),
    severalDays: true,
  },
  { heading: (_, group) => `${group} peak hour`, cell: routeFrequencyPeakHours },
  { heading: (label) => `${label} hours with service`, cell: (group) => group.hoursWithService },
  { heading: (label) => `${label} hours from first to last trip`, cell: (group) => group.spanHours },
  {
    heading: (_, group) => `${group} service varies by day`,
    cell: (group) => (group.tripsPerDay === null ? null : yesNo(group.varies)),
    severalDays: true,
  },
];

/** The columns one group gets: all of them for several days, and no day-to-day comparison for one. */
function groupCsvColumns(group: RouteFrequencyTable["groups"][number]) {
  return GROUP_CSV_COLUMNS.filter((column) => !column.severalDays || isMedianGroup(group));
}

/**
 * The table as a file a planner opens. The feed, its service window, the date
 * each day was counted on, what a group of days reports and every note that
 * qualifies the numbers come first, one per row, then a blank row, the column
 * names and one row per line of the table.
 */
export function routeFrequencyCsv(input: {
  feedName: string;
  serviceWindow: string;
  caveats: readonly string[];
  table: RouteFrequencyTable;
}): string {
  const dates = routeFrequencyDatesCounted(input.table);
  const directions = routeFrequencyDirections(input.table.lines);
  const heading = [
    ["Route frequency", input.feedName],
    ["Service window", input.serviceWindow.replace(/^Service window\s+/i, "")],
    ...(dates ? [[ROUTE_FREQUENCY_DATES_LABEL, dates]] : []),
    ...input.table.groups.filter(isMedianGroup).map((group) => [`${group.label} median`, ROUTE_FREQUENCY_MEDIAN_BASIS]),
    ...input.caveats.map((caveat) => ["Note", caveat]),
  ].map((cells) => cells.map(escapeCsvField).join(","));

  const columns = [
    "Route",
    "Route name",
    "Route ID",
    ...(directions ? ["Direction"] : []),
    ...input.table.groups.flatMap((group) =>
      groupCsvColumns(group).map((column) =>
        column.heading(isMedianGroup(group) ? `${group.label} median` : group.label, group.label)
      )
    ),
    "Most stops served in a day",
  ];

  const rows = input.table.lines.map((line) =>
    [
      line.shortName,
      line.longName,
      line.routeId,
      ...(directions ? [routeFrequencyDirection(line)] : []),
      ...line.groups.flatMap((group, index) =>
        groupCsvColumns(input.table.groups[index]).map((column) => column.cell(group))
      ),
      line.stopsServed,
    ]
      .map(csvCellForValue)
      .join(",")
  );

  return [...heading, "", columns.map(escapeCsvField).join(","), ...rows].join("\n") + "\n";
}
