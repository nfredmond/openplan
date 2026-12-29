import { describe, expect, it } from "vitest";

import {
  buildRouteFrequencyTable,
  GTFS_ROUTE_FREQUENCY_COLUMNS,
  GTFS_ROUTE_FREQUENCY_ORDER,
  ROUTE_FREQUENCY_DATES_LABEL,
  ROUTE_FREQUENCY_MEDIAN_BASIS,
  ROUTE_FREQUENCY_NO_SERVICE,
  routeFrequencyCsv,
  routeFrequencyDatesCounted,
  routeFrequencyMissingDays,
  routeFrequencyUncountedDays,
  routeFrequencyPeakHours,
  type RouteFrequencyLine,
  type RouteServiceDayRow,
} from "@/lib/gtfs/route-frequency-table";
import { groupServiceDays, SUNDAY_TO_THURSDAY_WORKWEEK } from "@/lib/gtfs/service-day-groups";
import type { GtfsServiceDayName } from "@/lib/gtfs/types";

/**
 * THE ROUTE FREQUENCY TABLE, FROM STORED DAY ROWS.
 *
 * Two routes. Route 10 runs both directions all week, with more trips on
 * Friday in one direction. The market shuttle runs on Saturday only and its
 * feed gives no direction. That is three lines.
 */

/** The one date an import counts each day on, for every route of the feed. */
const DATE_COUNTED: Record<GtfsServiceDayName, string> = {
  monday: "2026-10-05",
  tuesday: "2026-10-06",
  wednesday: "2026-10-07",
  thursday: "2026-10-08",
  friday: "2026-10-09",
  saturday: "2026-10-10",
  sunday: "2026-10-11",
};

function day(
  route: Pick<RouteServiceDayRow, "route_id" | "direction_id" | "route_short_name" | "route_long_name">,
  serviceDay: GtfsServiceDayName,
  trips: number,
  overrides: Partial<RouteServiceDayRow> = {}
): RouteServiceDayRow {
  return {
    ...route,
    service_day: serviceDay,
    representative_date: DATE_COUNTED[serviceDay],
    trips_per_day: trips,
    peak_headway_seconds: 900,
    peak_headway_is_lower_bound: false,
    peak_window_start_seconds: 7 * 3600,
    served_hours: 16,
    span_hours: 18,
    stops_served: 30,
    ...overrides,
  };
}

const ROUTE_10_OUT = { route_id: "r10", direction_id: 0, route_short_name: "10", route_long_name: "Main Street" };
const ROUTE_10_BACK = { ...ROUTE_10_OUT, direction_id: 1 };
const SHUTTLE = { route_id: "mkt", direction_id: null, route_short_name: null, route_long_name: "Market shuttle" };

const WEEKDAYS: GtfsServiceDayName[] = ["monday", "tuesday", "wednesday", "thursday", "friday"];

const ROWS: RouteServiceDayRow[] = [
  ...WEEKDAYS.map((name) => day(ROUTE_10_OUT, name, name === "friday" ? 52 : 40)),
  day(ROUTE_10_OUT, "saturday", 20, { peak_headway_seconds: 1800, peak_window_start_seconds: 10 * 3600 }),
  day(ROUTE_10_OUT, "sunday", 10, { peak_headway_seconds: 3600, peak_headway_is_lower_bound: true }),
  ...WEEKDAYS.map((name) => day(ROUTE_10_BACK, name, 40)),
  day(ROUTE_10_BACK, "saturday", 20),
  day(ROUTE_10_BACK, "sunday", 10),
  day(SHUTTLE, "saturday", 8, {
    peak_headway_seconds: 3600,
    peak_headway_is_lower_bound: true,
    peak_window_start_seconds: 9 * 3600,
    served_hours: 6,
    span_hours: 8,
    stops_served: 4,
  }),
];

function line(lines: RouteFrequencyLine[], routeId: string, directionId: number | null): RouteFrequencyLine {
  const found = lines.find((entry) => entry.routeId === routeId && entry.directionId === directionId);
  if (!found) throw new Error(`no line for ${routeId} ${directionId}`);
  return found;
}

function group(entry: RouteFrequencyLine, key: string) {
  const found = entry.groups.find((candidate) => candidate.key === key);
  if (!found) throw new Error(`no ${key} group`);
  return found;
}

/** The rows of the file below its heading: after the blank row and the column names. */
function csvDataRows(csv: string): string[] {
  const rows = csv.trimEnd().split("\n");
  return rows.slice(rows.indexOf("") + 2);
}

describe("the route frequency table", () => {
  it("has one line per route and direction, and one line for a route with no direction", () => {
    const table = buildRouteFrequencyTable(ROWS);

    expect(table.lines.map((entry) => [entry.routeId, entry.directionId])).toEqual([
      ["r10", 0],
      ["r10", 1],
      ["mkt", null],
    ]);
    expect(table.groups.map((entry) => entry.label)).toEqual(["Weekday", "Saturday", "Sunday"]);
  });

  it("takes weekday trips from groupServiceDays, not from a sum or one day", () => {
    const weekday = group(line(buildRouteFrequencyTable(ROWS).lines, "r10", 0), "weekday");
    const [expected] = groupServiceDays(
      WEEKDAYS.map((name) => ({
        serviceDay: name,
        tripsPerDay: name === "friday" ? 52 : 40,
        firstDepartureSeconds: null,
        lastDepartureSeconds: null,
        peakHeadwayMinutes: 15,
        frequentServiceTierMinutes: null,
        peakHour: 7,
      }))
    );

    expect(expected.tripsPerDay).toBe(40);
    expect(weekday.tripsPerDay).toBe(expected.tripsPerDay);
    expect([weekday.minTripsPerDay, weekday.maxTripsPerDay]).toEqual([40, 52]);
    expect(weekday.peakHeadwayMinutes).toBe(expected.medianPeakHeadwayMinutes);
  });

  it("says service varies when Friday differs, and not when every weekday matches", () => {
    const lines = buildRouteFrequencyTable(ROWS).lines;

    expect(group(line(lines, "r10", 0), "weekday").varies).toBe(true);
    expect(group(line(lines, "r10", 1), "weekday").varies).toBe(false);
  });

  it("says service varies when the trips match and the headway or the hours do not", () => {
    const weekdayWith = (friday: Partial<RouteServiceDayRow>) =>
      group(
        buildRouteFrequencyTable(WEEKDAYS.map((name) => day(ROUTE_10_OUT, name, 40, name === "friday" ? friday : {})))
          .lines[0],
        "weekday"
      );

    expect(weekdayWith({}).varies).toBe(false);
    expect(weekdayWith({ peak_headway_seconds: 3600 }).varies).toBe(true);
    expect(weekdayWith({ peak_headway_seconds: null }).varies).toBe(true);
    expect(weekdayWith({ served_hours: 9 }).varies).toBe(true);
    expect(weekdayWith({ span_hours: 12 }).varies).toBe(true);
  });

  it("keeps the shortest and longest headway beside a median that hides them", () => {
    const rows = WEEKDAYS.map((name) =>
      day(ROUTE_10_OUT, name, 40, name === "friday" ? { peak_headway_seconds: 3600, peak_headway_is_lower_bound: true } : {})
    );
    const weekday = group(buildRouteFrequencyTable(rows).lines[0], "weekday");

    expect(weekday.peakHeadwayMinutes).toBe(15);
    expect([weekday.minPeakHeadwayMinutes, weekday.maxPeakHeadwayMinutes]).toEqual([15, 60]);
    expect(weekday.maxPeakHeadwayIsMinimum).toBe(true);
    expect(weekday.daysCounted).toBe(5);

    const even = group(line(buildRouteFrequencyTable(ROWS).lines, "r10", 1), "weekday");
    expect([even.minPeakHeadwayMinutes, even.maxPeakHeadwayMinutes, even.maxPeakHeadwayIsMinimum]).toEqual([15, 15, false]);
  });

  it("reports the date each day was counted on, in the order the days are grouped", () => {
    const table = buildRouteFrequencyTable([...ROWS].reverse());

    expect(table.datesCounted).toEqual(
      [...WEEKDAYS, "saturday", "sunday"].map((name) => ({
        day: name,
        dates: [DATE_COUNTED[name as GtfsServiceDayName]],
        someNotRecorded: false,
      }))
    );
    expect(routeFrequencyDatesCounted(table)).toBe(
      "Monday 2026-10-05; Tuesday 2026-10-06; Wednesday 2026-10-07; Thursday 2026-10-08; " +
        "Friday 2026-10-09; Saturday 2026-10-10; Sunday 2026-10-11"
    );
    // Only days with a stored row are listed.
    expect(routeFrequencyDatesCounted(buildRouteFrequencyTable([day(SHUTTLE, "saturday", 8)]))).toBe("Saturday 2026-10-10");
    expect(routeFrequencyDatesCounted(buildRouteFrequencyTable([]))).toBe("");
  });

  it("says a date is not recorded, and never borrows another row's", () => {
    const undated = { representative_date: null };

    expect(routeFrequencyDatesCounted(buildRouteFrequencyTable([day(SHUTTLE, "saturday", 8, undated)]))).toBe(
      "Saturday not recorded"
    );
    expect(
      routeFrequencyDatesCounted(
        buildRouteFrequencyTable([day(ROUTE_10_OUT, "saturday", 20), day(SHUTTLE, "saturday", 8, undated)])
      )
    ).toBe("Saturday 2026-10-10 (not recorded for some routes)");
    // Two rows of one day that name different dates are both reported.
    expect(
      routeFrequencyDatesCounted(
        buildRouteFrequencyTable([
          day(ROUTE_10_OUT, "saturday", 20, { representative_date: "2026-10-17" }),
          day(SHUTTLE, "saturday", 8),
        ])
      )
    ).toBe("Saturday 2026-10-10 and 2026-10-17");
  });

  it("gives a Saturday-only route no weekday or Sunday number at all", () => {
    const shuttle = line(buildRouteFrequencyTable(ROWS).lines, "mkt", null);

    for (const key of ["weekday", "sunday"]) {
      const empty = group(shuttle, key);
      expect(empty.tripsPerDay).toBeNull();
      expect(empty.peakHeadwayMinutes).toBeNull();
      expect(empty.hoursWithService).toBeNull();
      expect(empty.varies).toBe(false);
    }
    expect(group(shuttle, "saturday").tripsPerDay).toBe(8);
  });

  it("names a weekday with no stored row instead of averaging past it", () => {
    const monToWed = WEEKDAYS.slice(0, 3).map((name) => day(ROUTE_10_OUT, name, 40));
    // Another route runs on Thursday, so the feed counted that day. No route has a Friday row.
    const table = buildRouteFrequencyTable([...monToWed, day(ROUTE_10_BACK, "thursday", 12)]);
    const weekday = group(line(table.lines, "r10", 0), "weekday");

    expect(weekday.tripsPerDay).toBe(40);
    expect(weekday.varies).toBe(true);
    expect(routeFrequencyMissingDays(weekday)).toBe("Thursday");
    expect(routeFrequencyUncountedDays(weekday)).toBe("Friday");

    // The file keeps the two apart as well.
    const file = routeFrequencyCsv({ feedName: "Feed", serviceWindow: "", caveats: [], table });
    const rows = file.split("\n");
    const columns = rows[rows.indexOf("") + 1].split(",");
    const out = csvDataRows(file)[0].split(",");
    expect(out[columns.indexOf("Weekday days without recorded trips")]).toBe("Thursday");
    expect(out[columns.indexOf("Weekday days with no count")]).toBe("Friday");
    expect(columns).not.toContain("Saturday days with no count");
  });

  it("marks a headway as a minimum when the busiest hour held one trip", () => {
    const lines = buildRouteFrequencyTable(ROWS).lines;

    const shuttle = group(line(lines, "mkt", null), "saturday");
    expect([shuttle.peakHeadwayMinutes, shuttle.peakHeadwayIsMinimum]).toEqual([60, true]);

    const sunday = group(line(lines, "r10", 0), "sunday");
    expect([sunday.peakHeadwayMinutes, sunday.peakHeadwayIsMinimum]).toEqual([60, true]);

    const weekday = group(line(lines, "r10", 0), "weekday");
    expect([weekday.peakHeadwayMinutes, weekday.peakHeadwayIsMinimum]).toEqual([15, false]);
  });

  it("does not call the weekday headway a minimum for one thin day in five", () => {
    const rows = WEEKDAYS.map((name) =>
      day(ROUTE_10_OUT, name, 40, name === "friday" ? { peak_headway_seconds: 3600, peak_headway_is_lower_bound: true } : {})
    );
    const weekday = group(buildRouteFrequencyTable(rows).lines[0], "weekday");

    expect([weekday.peakHeadwayMinutes, weekday.peakHeadwayIsMinimum]).toEqual([15, false]);
  });

  it("reports the feed's own busiest hour and the hours with trips", () => {
    const lines = buildRouteFrequencyTable(ROWS).lines;

    expect(routeFrequencyPeakHours(group(line(lines, "r10", 0), "weekday"))).toBe("07:00");
    expect(routeFrequencyPeakHours(group(line(lines, "r10", 0), "saturday"))).toBe("10:00");
    const shuttle = group(line(lines, "mkt", null), "saturday");
    expect([shuttle.hoursWithService, shuttle.spanHours]).toEqual([6, 8]);
    expect(line(lines, "mkt", null).stopsServed).toBe(4);
  });

  it("builds the same table whatever order the rows arrive in", () => {
    const reversed = [...ROWS].reverse();
    expect(buildRouteFrequencyTable(reversed)).toEqual(buildRouteFrequencyTable(ROWS));
  });

  it("lists route 2 before route 10", () => {
    const two = { route_id: "r2", direction_id: 0, route_short_name: "2", route_long_name: null };
    const table = buildRouteFrequencyTable([...ROWS, day(two, "monday", 5)]);

    expect(table.lines.map((entry) => entry.routeId)).toEqual(["r2", "r10", "r10", "mkt"]);
  });

  it("regroups the same rows for another workweek", () => {
    const table = buildRouteFrequencyTable(ROWS, SUNDAY_TO_THURSDAY_WORKWEEK);

    expect(table.groups.map((entry) => entry.label)).toEqual(["Workweek", "Friday", "Saturday"]);
    expect(group(line(table.lines, "r10", 0), "friday").tripsPerDay).toBe(52);
  });

  it("asks the database for the columns it reads, in a total order", () => {
    for (const column of Object.keys(day(ROUTE_10_OUT, "monday", 1))) {
      expect(GTFS_ROUTE_FREQUENCY_COLUMNS.split(", ")).toContain(column);
    }
    // No departure time is read, so none can be printed.
    expect(GTFS_ROUTE_FREQUENCY_COLUMNS).not.toMatch(/departure/);
    expect([...GTFS_ROUTE_FREQUENCY_ORDER]).toEqual(["route_id", "direction_id", "service_day"]);
  });
});

describe("the route frequency file", () => {
  /** The row of column names in `csv`: after six heading rows and a blank one. */
  const HEADINGS = 7;
  const table = buildRouteFrequencyTable(ROWS);
  const csv = routeFrequencyCsv({
    feedName: "Mountain Transit",
    serviceWindow: "Service window 2026-01-05 to 2026-12-31, in effect today.",
    caveats: ["Headways are hourly averages, not measured gaps.", "The peak hour is derived from the feed."],
    table,
  });

  it("opens with the feed, its service window and every note, before the column names", () => {
    const rows = csv.split("\n");

    expect(rows[0]).toBe("Route frequency,Mountain Transit");
    expect(rows[1]).toBe('Service window,"2026-01-05 to 2026-12-31, in effect today."');
    expect(rows[2]).toBe(
      `${ROUTE_FREQUENCY_DATES_LABEL},Monday 2026-10-05; Tuesday 2026-10-06; Wednesday 2026-10-07; ` +
        "Thursday 2026-10-08; Friday 2026-10-09; Saturday 2026-10-10; Sunday 2026-10-11"
    );
    expect(rows[3]).toBe(`Weekday median,"${ROUTE_FREQUENCY_MEDIAN_BASIS}"`);
    expect(rows[4]).toBe('Note,"Headways are hourly averages, not measured gaps."');
    expect(rows[5]).toBe("Note,The peak hour is derived from the feed.");
    expect(rows[6]).toBe("");
    expect(rows[7].startsWith("Route,Route name,Route ID,Direction,Weekday median trips per day,")).toBe(true);
  });

  it("says in the file when a date is not recorded", () => {
    const undated = routeFrequencyCsv({
      feedName: "Feed",
      serviceWindow: "",
      caveats: [],
      table: buildRouteFrequencyTable([day(SHUTTLE, "saturday", 8, { representative_date: null })]),
    });

    expect(undated).not.toContain(",Direction,");
    expect(undated.split("\n")[2]).toBe(`${ROUTE_FREQUENCY_DATES_LABEL},Saturday not recorded`);
  });

  it("names the median in every column that is one, and in no column of a single day", () => {
    const columns = csv.split("\n")[HEADINGS].split(",");

    for (const figure of ["trips per day", "peak headway (minutes)", "hours with service", "hours from first to last trip"]) {
      expect(columns).toContain(`Weekday median ${figure}`);
      expect(columns).not.toContain(`Weekday ${figure}`);
      expect(columns).toContain(`Saturday ${figure}`);
    }
    expect(columns.filter((column) => column.includes("median"))).toHaveLength(5);
    expect(columns.filter((column) => column.startsWith("Saturday") && column.includes("median"))).toEqual([]);

    // A workweek under another name is still a median, and its single days are not.
    const other = routeFrequencyCsv({
      feedName: "Feed",
      serviceWindow: "",
      caveats: [],
      table: buildRouteFrequencyTable(ROWS, SUNDAY_TO_THURSDAY_WORKWEEK),
    }).split("\n");
    expect(other[3]).toBe(`Workweek median,"${ROUTE_FREQUENCY_MEDIAN_BASIS}"`);
    expect(other[5].split(",")).toContain("Workweek median trips per day");
    expect(other[5].split(",")).toContain("Friday trips per day");
  });

  it("says whether a group's service varies by day, and by how much the headway does", () => {
    const rows = WEEKDAYS.map((name) =>
      day(ROUTE_10_OUT, name, 40, name === "friday" ? { peak_headway_seconds: 3600, peak_headway_is_lower_bound: true } : {})
    );
    const file = routeFrequencyCsv({
      feedName: "Feed",
      serviceWindow: "",
      caveats: [],
      table: buildRouteFrequencyTable([...rows, ...WEEKDAYS.map((name) => day(ROUTE_10_BACK, name, 40))]),
    });
    const columns = file.split("\n")[5].split(",");
    const [out, back] = csvDataRows(file).map((entry) => entry.split(","));
    const cell = (entry: string[], column: string) => entry[columns.indexOf(column)];

    expect(cell(out, "Weekday median trips per day")).toBe("40");
    expect(cell(out, "Weekday median peak headway (minutes)")).toBe("15");
    expect(cell(out, "Weekday shortest peak headway in a day (minutes)")).toBe("15");
    expect(cell(out, "Weekday longest peak headway in a day (minutes)")).toBe("60");
    expect(cell(out, "Weekday longest peak headway is a minimum")).toBe("Yes");
    expect(cell(out, "Weekday service varies by day")).toBe("Yes");
    expect(cell(back, "Weekday longest peak headway in a day (minutes)")).toBe("15");
    expect(cell(back, "Weekday longest peak headway is a minimum")).toBe("No");
    expect(cell(back, "Weekday service varies by day")).toBe("No");

    // One day has nothing to vary against, and a group with no service has no answer.
    expect(columns).not.toContain("Saturday service varies by day");
    expect(columns).not.toContain("Saturday longest peak headway in a day (minutes)");
    expect(cell(out, "Saturday trips per day")).toBe("No count for this day");
    expect(cell(out, "Direction")).toBe("Direction A");
    expect(cell(back, "Direction")).toBe("Direction B");
    const shuttle = csvDataRows(csv)[2].split(",");
    expect(shuttle[csv.split("\n")[HEADINGS].split(",").indexOf("Weekday service varies by day")]).toBe("");
  });

  it("has one row per line of the table", () => {
    expect(csvDataRows(csv)).toHaveLength(table.lines.length);
    expect(csvDataRows(csv)).toHaveLength(3);
  });

  it("writes a day group with no service in words, never as 0", () => {
    const columns = csv.split("\n")[HEADINGS].split(",");
    const shuttle = csvDataRows(csv)[2].split(",");

    expect(shuttle[columns.indexOf("Route name")]).toBe("Market shuttle");
    expect(shuttle[columns.indexOf("Direction")]).toBe("Not given");
    expect(shuttle[columns.indexOf("Weekday median trips per day")]).toBe(ROUTE_FREQUENCY_NO_SERVICE);
    expect(shuttle[columns.indexOf("Sunday trips per day")]).toBe(ROUTE_FREQUENCY_NO_SERVICE);
    expect(shuttle[columns.indexOf("Weekday median peak headway (minutes)")]).toBe("");
    expect(shuttle[columns.indexOf("Saturday trips per day")]).toBe("8");
    expect(shuttle[columns.indexOf("Saturday peak headway (minutes)")]).toBe("60");
    expect(shuttle[columns.indexOf("Saturday peak headway is a minimum")]).toBe("Yes");
    expect(shuttle).not.toContain("0");
  });

  it("shows the range a weekday number hides", () => {
    const columns = csv.split("\n")[HEADINGS].split(",");
    const out = csvDataRows(csv)[0].split(",");

    expect(out[columns.indexOf("Weekday median trips per day")]).toBe("40");
    expect(out[columns.indexOf("Weekday fewest trips in a day")]).toBe("40");
    expect(out[columns.indexOf("Weekday most trips in a day")]).toBe("52");
    expect(out[columns.indexOf("Weekday peak hour")]).toBe("07:00");
    expect(out[columns.indexOf("Weekday median hours with service")]).toBe("16");
    expect(out[columns.indexOf("Weekday median hours from first to last trip")]).toBe("18");
    expect(out[columns.indexOf("Most stops served in a day")]).toBe("30");
  });

  it("keeps a route name that looks like a formula from running in a spreadsheet", () => {
    const hostile = { route_id: "x", direction_id: 0, route_short_name: "=1+1", route_long_name: null };
    const rows = csvDataRows(
      routeFrequencyCsv({
        feedName: "Feed",
        serviceWindow: "",
        caveats: [],
        table: buildRouteFrequencyTable([day(hostile, "monday", 1)]),
      })
    );

    expect(rows[0].startsWith("'=1+1,")).toBe(true);
  });
});
