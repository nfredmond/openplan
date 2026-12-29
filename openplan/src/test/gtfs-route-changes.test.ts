// @vitest-environment node
import JSZip from "jszip";
import { expect, it } from "vitest";
import { readRouteChanges } from "@/lib/gtfs/managed-route-changes";
import type { RouteChanges } from "@/lib/gtfs/managed-progress";
import { parseGtfsFeed } from "@/lib/gtfs/parse";
import { toRouteServiceLevelRows } from "@/lib/gtfs/persist";
import { createRecordingSupabase, equalityFilters } from "./helpers/fake-supabase-query-recorder";

const workspaceId = "workspace", feedId = "feed";
const summer = "WK,1,1,1,1,1,0,0,20270607,20270903", fall = "WK,1,1,1,1,1,0,0,20270907,20271217";
const calendarHead = "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n";

/** A weekday-only route read by the real parser. Departures are 15 minutes apart from 23:00. */
async function schedule(calendar: string, trips: number, overrides: Record<string, string> = {}) {
  const sequence = Array.from({ length: trips }, (_, n) => n), zip = new JSZip();
  const files = {
    "agency.txt": "agency_name,agency_url,agency_timezone\nA,https://example.org,America/Chicago",
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nS,Centre,40,-100\nT,North,41,-100",
    "routes.txt": "route_id,route_short_name,route_type\nR,Main St,3",
    "calendar.txt": calendarHead + calendar,
    "trips.txt": "trip_id,route_id,service_id,direction_id\n" + sequence.map(n => n + ",R,WK,0").join("\n"),
    "stop_times.txt": "trip_id,stop_id,departure_time,stop_sequence\n" +
      sequence.map(n => `${n},S,${23 + Math.floor(n / 4)}:${["00", "15", "30", "45"][n % 4]}:00,1`).join("\n"),
    ...overrides,
  };
  for (const [name, text] of Object.entries(files)) zip.file(name, text + "\n");
  const result = await parseGtfsFeed(await zip.generateAsync({ type: "uint8array" }));
  if (!result.ok) throw new Error(result.detail);
  return result.feed;
}

type Feed = Awaited<ReturnType<typeof schedule>>;
function database(before: Feed, after: Feed, storedRows?: number) {
  const feeds = new Map([["before", before], ["after", after]]);
  return createRecordingSupabase(query => {
    const filters = equalityFilters(query), versionId = String(filters.id ?? filters.feed_version_id);
    const feed = feeds.get(versionId)!, rows = toRouteServiceLevelRows(feed, { workspaceId, versionId });
    if (query.table === "gtfs_feed_versions") return { data: {
      status: "ready", is_current: versionId === "before", parse_warnings: feed.warnings, route_service_level_rows: storedRows ?? rows.length,
      service_start_date: feed.serviceWindow.startDate, service_end_date: feed.serviceWindow.endDate,
    }, error: null };
    return { data: rows.slice(Number(query.ops.find(op => op.verb === "range")!.args[0])), error: null };
  });
}
const review = { isCurrent: false, materialShrinkage: false, basis: { feedId, versionId: "after", previousVersionId: "before",
  routeCount: 1, stopCount: 2, previousRouteCount: 1, previousStopCount: 2 } };
async function compare(before: Feed, after: Feed) {
  return await readRouteChanges(database(before, after).client, workspaceId, review) as RouteChanges;
}
const trips = (count: number) => expect.objectContaining({ trips: count });

it("compares a fall schedule with the summer one it replaces and names both sets of dates", async () => {
  const changes = await compare(await schedule(summer, 10), await schedule(fall, 6));
  // Trips after midnight count, as in the route table.
  expect(changes.lines).toEqual([expect.objectContaining({ routeId: "R", day: "Weekday", issue: null, before: trips(10), after: trips(6) })]);
  expect(changes.previous.dates).toContain("Monday 2027-06-07");
  expect(changes.proposed.dates).toContain("Monday 2027-09-13");
  expect(changes.sameDates).toBe("");
  // No weekend service is ordinary. It is not a limited schedule.
  expect([changes.previous.limited, changes.proposed.limited]).toEqual([false, false]);
});

it("compares overlapping schedules when the busiest Monday moved", async () => {
  // A second service adds two trips from July 5, so the busiest Monday moves.
  const extra = { "calendar.txt": calendarHead + summer + "\nMO,1,0,0,0,0,0,0,20270705,20270903",
    "trips.txt": "trip_id,route_id,service_id,direction_id\n0,R,WK,0\n1,R,WK,0\n2,R,MO,0\n3,R,MO,0" };
  const changes = await compare(await schedule(summer, 10), await schedule(summer, 4, extra));
  expect(changes.proposed.dates).toContain("Monday 2027-07-05");
  expect(changes.sameDates).toBe("Tuesday, Wednesday, Thursday, Friday");
  expect(changes.lines).toContainEqual(expect.objectContaining({ day: "Monday", issue: null, before: trips(10), after: trips(4) }));
});

it("keeps every difference when both imports carry an ordinary warning", async () => {
  const dangling = (count: number) => {
    const rows = Array.from({ length: count }, (_, n) => `${n},S,08:${String(n).padStart(2, "0")}:00,1`);
    return { "stop_times.txt": "trip_id,stop_id,departure_time,stop_sequence\n" + rows.join("\n") + "\n0,GONE,08:30:00,2" };
  };
  const same = await compare(await schedule(summer, 10, dangling(10)), await schedule(summer, 10, dangling(10)));
  expect(same.lines).toEqual([expect.objectContaining({ issue: null, before: trips(10), after: trips(10) })]);
  expect(same.sameDates).toBe("Monday, Tuesday, Wednesday, Thursday, Friday");
  expect([same.previous.warned, same.proposed.warned]).toEqual([true, true]);
  const cut = await compare(await schedule(summer, 10), await schedule(summer, 6, dangling(6)));
  expect([cut.previous.warned, cut.proposed.warned]).toEqual([false, true]);
  expect(cut.lines).toEqual([expect.objectContaining({ issue: null, before: trips(10), after: trips(6) })]);
});

it("still shows a cut when the route also gains a stop and a new name", async () => {
  const rows = Array.from({ length: 6 }, (_, n) => `${n},S,08:0${n}:00,1\n${n},T,08:1${n}:00,2`);
  const changes = await compare(await schedule(summer, 10), await schedule(fall, 6, {
    "routes.txt": "route_id,route_short_name,route_type\nR,Main Street,3",
    "stop_times.txt": "trip_id,stop_id,departure_time,stop_sequence\n" + rows.join("\n"),
  }));
  expect(changes.lines).toEqual([expect.objectContaining({ issue: null, name: "Main Street", nameInUse: "Main St",
    before: expect.objectContaining({ trips: 10, stops: 1 }), after: expect.objectContaining({ trips: 6, stops: 2 }) })]);
});

it("leaves a renumbered route unmatched on both sides", async () => {
  const changes = await compare(await schedule(summer, 1), await schedule(fall, 1, {
    "routes.txt": "route_id,route_short_name,route_type\nQ,Main St,3",
    "trips.txt": "trip_id,route_id,service_id,direction_id\n0,Q,WK,0",
  }));
  expect(changes.lines.map(({ routeId, issue }) => [routeId, issue])).toEqual([["R", "unpaired"], ["Q", "unpaired"]]);
});

it("counts frequency trips the way the import does", async () => {
  // One template trip every 10 minutes for an hour, beside one timetabled trip.
  const every = (seconds: number) => ({ "frequencies.txt": "trip_id,start_time,end_time,headway_secs\n0,24:00:00,25:00:00," + seconds });
  const changes = await compare(await schedule(summer, 2, every(360)), await schedule(fall, 2, every(600)));
  expect(changes.lines).toEqual([expect.objectContaining({ issue: null,
    before: expect.objectContaining({ method: "mixed", trips: 11, frequency: 10 }),
    after: expect.objectContaining({ method: "mixed", trips: 7, frequency: 6 }) })]);
});

it("does not start reading schedules that are too large to show", async () => {
  const feed = await schedule(summer, 1), db = database(feed, feed, 50_001);
  expect(await readRouteChanges(db.client, workspaceId, review)).toBe("too_large");
  expect(db.queriesFor("gtfs_route_service_levels")).toHaveLength(0);
});
