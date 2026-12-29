// @vitest-environment node
import JSZip from "jszip";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/gtfs/versions/[versionId]/review/route";
import { fetchGtfsClientJson } from "@/lib/gtfs/managed-client-transport";
import { readGtfsClientComparison } from "@/lib/gtfs/managed-progress";
import { parseGtfsFeed } from "@/lib/gtfs/parse";
import { toRouteServiceLevelRows, toStopServiceLevelRows } from "@/lib/gtfs/persist";

const id = (n: number) => "e5000000-0000-4000-8000-" + String(n).padStart(12, "0");
const workspace = id(1), actor = id(2), feed = id(3), previous = id(4), candidate = id(5);
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), member: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: actor } } }) } }),
  createServiceRoleClient: () => mocks,
}));
vi.mock("@/lib/workspaces/membership", () => ({ checkWorkspaceMembership: mocks.member }));
vi.mock("@/lib/gtfs/managed-route", () => ({ managedGtfsEnabled: () => true }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ error: vi.fn() }) }));

// Exercise the same parser, route and stop mappings used by worker publication.
async function schedule(versionId: string, trips: number, overrides: Record<string, string> = {}) {
  const zip = new JSZip(), sequence = Array.from({ length: trips }, (_, n) => n);
  const files = {
    "agency.txt": "agency_id,agency_name,agency_url,agency_timezone\nA,East,https://example.org,America/New_York\nB,West,https://example.org,America/Chicago",
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nS,Centre,40,-100",
    "routes.txt": "route_id,agency_id,route_short_name,route_type\nR,A,21,3",
    "calendar_dates.txt": "service_id,date,exception_type\nWK,20261221,1\nWK,20261228,1",
    "trips.txt": "trip_id,route_id,service_id,direction_id\n" + sequence.map(n => n + ",R,WK,0").join("\n"),
    "stop_times.txt": "trip_id,stop_id,departure_time,stop_sequence\n" +
      sequence.map(n => n + ",S," + (23 + Math.floor(n / 4)) + ":" + ["00","15","30","45"][n % 4] + ":00,1").join("\n"),
    ...overrides,
  };
  for (const [name, text] of Object.entries(files)) zip.file(name, text + "\n");
  const result = await parseGtfsFeed(await zip.generateAsync({ type: "uint8array" }));
  if (!result.ok) throw new Error(result.detail);
  const scope = { workspaceId: workspace, versionId };
  const routes = toRouteServiceLevelRows(result.feed, scope), stops = toStopServiceLevelRows(result.feed, scope).rows;
  return { routes, stops, metadata: {
    service_start_date: result.feed.serviceWindow.startDate, service_end_date: result.feed.serviceWindow.endDate,
    route_service_level_rows: routes.length, stop_service_level_rows: stops.length,
    frequency_trip_count: result.feed.stats.frequencyTrips, parse_warnings: result.feed.warnings,
  } };
}

const review = { isCurrent: false, materialShrinkage: false, basis: {
  feedId: feed, versionId: candidate, previousVersionId: previous,
  routeCount: 1, stopCount: 1, previousRouteCount: 1, previousStopCount: 1,
} };
let versions: Map<string, Awaited<ReturnType<typeof schedule>>>;
let failPage: string | undefined;
const calls: string[] = [];
beforeEach(async () => {
  vi.resetAllMocks();
  calls.length = 0;
  failPage = undefined;
  versions = new Map([[previous, await schedule(previous, 10)], [candidate, await schedule(candidate, 6)]]);
  mocks.member.mockImplementation((_, user, space) => user === actor && space === workspace
    ? { ok: true, role: "viewer" } : { ok: false, kind: "not_member" });
  mocks.rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: review, error: null }) }));
  mocks.from.mockImplementation((table: string) => {
    const filters: Record<string, unknown> = {}, order: string[] = [];
    let fields: string[] = [];
    const query = {
      select(columns: string) { fields = columns.split(/,\s*/); return query; },
      eq(column: string, value: unknown) { filters[column] = value; return query; },
      order(column: string) { order.push(column); return query; },
      abortSignal() { return query; },
      async maybeSingle() {
        const version = versions.get(String(filters.id))!;
        expect(filters).toEqual({ id: filters.id, workspace_id: workspace, feed_id: feed, ...(filters.id === previous ? { status: "ready", is_current: true } : {}) });
        const data = { ...version.metadata, status: "ready", is_current: filters.id === previous };
        expect(fields.sort()).toEqual(Object.keys(data).sort());
        return { data, error: null };
      },
      async range(from: number, to: number) {
        const version = versions.get(String(filters.feed_version_id))!;
        expect(filters).toEqual({ workspace_id: workspace, feed_version_id: filters.feed_version_id });
        const routes = table === "gtfs_route_service_levels";
        expect(fields.sort()).toEqual(routes ? [
          "route_id", "direction_id", "route_short_name", "route_long_name", "route_type", "service_day", "representative_date",
          "trips_per_day", "span_seconds", "peak_headway_seconds", "peak_headway_is_lower_bound", "peak_window_start_seconds",
          "stops_served", "derivation_method", "frequency_trips", "departures_beyond_bin_range",
        ].sort() : ["route_ids", "service_day", "stop_id"]);
        expect(order).toEqual(routes ? ["route_id", "direction_id", "service_day"] : ["stop_id", "service_day"]);
        calls.push(table + ":" + from);
        if (table === failPage && from > 0) return { data: null, error: { message: "private" } };
        const data = (routes ? version.routes : version.stops).slice(from, Math.min(from + 750, to + 1))
          .map(row => Object.fromEntries(fields.map(field => [field, field === "span_seconds" ? Number(row.last_departure_seconds) - Number(row.first_departure_seconds) : row[field]])));
        return { data, error: null };
      },
    };
    return query;
  });
});

function compare(space = workspace, against = previous) {
  const url = "http://localhost/api/gtfs/versions/" + candidate + "/review?workspaceId=" + space + "&compareTo=" + against;
  return GET(new NextRequest(url), { params: Promise.resolve({ versionId: candidate }) });
}
async function read() {
  const response = await compare();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return (await response.json()).comparison;
}

it("shows a viewer four fewer trips on the same Monday with equal route counts and a span across midnight", async () => {
  const result = await read();
  expect(result.lines).toEqual([expect.objectContaining({
    routeId: "R", direction: 0, day: "monday", difference: -4, reason: null,
    current: expect.objectContaining({ trips: 10, date: "2026-12-21", span: 8100, peak: 900, hour: 23 }),
    proposed: expect.objectContaining({ trips: 6, span: 4500 }),
  })]);
  expect(mocks.rpc.mock.calls.map(([name, args]) => [name, args])).toEqual(Array(2).fill([
    "read_gtfs_adoption_review", { p_workspace: workspace, p_version: candidate, p_actor: actor },
  ]));
  expect(JSON.stringify(result)).not.toContain("workspace_id");
});

it("keeps another workspace outside the review", async () => {
  expect((await compare(id(9))).status).toBe(404);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
});

it("does not let the caller choose another feed's predecessor", async () => {
  expect((await compare(workspace, id(8))).status).toBe(409);
  expect(mocks.from).not.toHaveBeenCalled();
});

it("discards the comparison if adoption changes the predecessor during the read", async () => {
  mocks.rpc.mockImplementationOnce(() => ({ abortSignal: async () => ({ data: review }) }))
    .mockImplementationOnce(() => ({ abortSignal: async () => ({ data: { ...review, basis: { ...review.basis, previousVersionId: id(8) } } }) }));
  expect((await compare()).status).toBe(409);
  expect(calls.length).toBeGreaterThan(0);
});

it("keeps renamed routes and changed directions unpaired even when their labels match", async () => {
  for (const [route, dir] of [["Q", "0"], ["R", "1"]]) {
    versions.set(candidate, await schedule(candidate, 1, {
      "routes.txt": "route_id,agency_id,route_short_name,route_type\n" + route + ",A,21,3",
      "trips.txt": "trip_id,route_id,service_id,direction_id\n0," + route + ",WK," + dir,
    }));
    const result = await read();
    expect(result.lines).toHaveLength(2);
    expect(result.lines.map((line: { difference: number | null }) => line.difference)).toEqual([null, null]);
    expect(JSON.stringify(result.lines)).toMatch(/unpaired/i);
  }
});

it("withholds a difference when stop IDs change", async () => {
  versions.set(candidate, await schedule(candidate, 1, {
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nNEW,Centre,40,-100",
    "stop_times.txt": "trip_id,stop_id,departure_time,stop_sequence\n0,NEW,23:00:00,1",
  }));
  expect((await read()).lines[0]).toMatchObject({ reason: expect.stringMatching(/stop IDs/i), difference: null });
});

it("warns about a holiday-only window and does not subtract different Mondays", async () => {
  versions.set(candidate, await schedule(candidate, 10, { "calendar_dates.txt": "service_id,date,exception_type\nWK,20260907,1" }));
  const result = await read();
  expect(result.lines[0]).toMatchObject({ reason: expect.stringMatching(/dates/i), difference: null, proposed: { date: "2026-09-07" } });
  expect(result.notes.join(" ")).toMatch(/holiday/i);
});

it("counts expanded frequency trips but separates a change in counting method", async () => {
  const frequency = (version: string, headway: number) => schedule(version, 1, {
    "frequencies.txt": "trip_id,start_time,end_time,headway_secs\n0,24:00:00,25:00:00," + headway,
  });
  versions.set(candidate, await frequency(candidate, 600));
  expect((await read()).lines[0]).toMatchObject({ difference: null, reason: expect.stringMatching(/method/i) });
  versions.set(previous, await frequency(previous, 360));
  expect((await read()).lines[0]).toMatchObject({ difference: -4, proposed: { frequency: 6, hour: 24, peak: 600 } });
});

it("marks a missing weekday and an incomplete calendar separately", async () => {
  versions.set(candidate, await schedule(candidate, 6, {
    "calendar_dates.txt": "service_id,date,exception_type\nWK,20261221,1\nWK,20261222,1\nWK,20261228,1",
    "trips.txt": "trip_id,route_id,service_id,direction_id\n0,R,WK,0\n1,R,UNKNOWN,0",
  }));
  const result = await read();
  expect(result.lines).toHaveLength(2);
  expect(result.lines).toContainEqual(expect.objectContaining({ day: "tuesday", current: null, difference: null }));
  expect(result.lines).toContainEqual(expect.objectContaining({ day: "monday", reason: expect.stringMatching(/calendar/i), difference: null }));
});

it("flags routes in the feed with no derived day instead of claiming full coverage", async () => {
  versions.set(candidate, await schedule(candidate, 6, {
    "routes.txt": "route_id,agency_id,route_short_name,route_type\nR,A,21,3\nQ,B,22,3",
  }));
  const extra = { ...review, basis: { ...review.basis, routeCount: 2 } };
  mocks.rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: extra, error: null }) }));
  expect((await read()).notes.join(" ")).toMatch(/1 proposed route has no daily count/i);
});

it("reads past 1,000 route and stop rows and refuses short, repeated or failed pages", async () => {
  for (const version of versions.values()) {
    version.routes = Array.from({ length: 1001 }, (_, i) => ({ ...version.routes[0], route_id: "R" + i }));
    version.stops = Array.from({ length: 1001 }, (_, i) => ({ ...version.stops[0], stop_id: "S" + i, route_ids: ["R" + i] }));
    version.metadata.stop_service_level_rows = version.metadata.route_service_level_rows = 1001;
  }
  const large = { ...review, basis: { ...review.basis, previousRouteCount: 1001, previousStopCount: 1001, routeCount: 1001, stopCount: 1001 } };
  mocks.rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: large, error: null }) }));
  const path = "/api/gtfs/versions/" + candidate + "/review?workspaceId=" + workspace + "&compareTo=" + previous;
  const response = await fetchGtfsClientJson(() => compare(), path, {}, new AbortController().signal);
  expect(readGtfsClientComparison(response.body, large).lines).toHaveLength(1001);
  expect(calls).toContain("gtfs_stop_service_levels:750");
  expect(calls).toContain("gtfs_route_service_levels:750");
  for (const table of ["gtfs_route_service_levels", "gtfs_stop_service_levels"]) {
    failPage = table;
    const response = await compare();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/private|lines/);
  }
  failPage = undefined;
  const version = versions.get(candidate)!;
  version.stops[1000] = version.stops[0];
  expect((await compare()).status).toBe(503);
  version.stops.pop();
  expect((await compare()).status).toBe(503);
});
