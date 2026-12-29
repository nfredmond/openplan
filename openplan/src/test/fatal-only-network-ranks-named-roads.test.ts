/**
 * A FATAL-ONLY PLACE GETS NAMED ROADS, NOT A GRID OF COORDINATES (D20).
 *
 * The rehearsal's Lincoln County, Nevada pull stored 12 fatal crashes from
 * FARS. Road lines were fetched only near severe-crash concentrations, and 12
 * scattered fatal crashes never pair up, so no road line was stored and the
 * high-injury network fell back to half-mile squares named by coordinates, a
 * 12-way tie. A tribal area gave three tied squares.
 *
 * These cases run the real crash route, the real TIGER/Line adapter and the
 * real ranking. Only `fetch` (the Census service), the database and the cache
 * write are faked. Fixtures: a Nevada county with 12 fatal crashes, a tribal
 * area that crosses the Nevada and Idaho line with three, and a place where
 * the road service answers with no road at all.
 *
 * Blind category: the live TIGERweb service (field names, record limits,
 * vintage wording) and native database writes. The simulated service supplies
 * one named line through each crash, except a crash named "far", which has no
 * named road near it. A successful cache write is kept, so a later visit in
 * the same test reads back what an earlier one stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  describeHighInjuryNetworkCoverage,
  describeHighInjuryNetworkTie,
  highInjuryNetworkMeasureLabel,
  type HighInjuryNetworkSegment,
} from "@/lib/safety/high-injury-network";
import { ROAD_LINE_QUERY_LOCATION_LIMIT } from "@/lib/safety/us-road-context-adapter";

type Crash = { id: string; longitude: number; latitude: number; severity: string };
type StoredRow = { project_id: string; road_name: string; source_feature_id: string; source_vintage: string; geometry_geojson: { type: string; coordinates: unknown } };
type Place = { name: string; bbox: [number, number, number, number]; crashes: Crash[]; roadName: (crash: Crash) => string };

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const INGEST_ID = "22222222-2222-4222-8222-222222222222";
const NETWORK_PROJECTION = "id, longitude, latitude, severity";

function crashes(prefix: string, points: Array<[number, number]>): Crash[] {
  return points.map(([longitude, latitude], index) => ({ id: `${prefix}-${String(index).padStart(2, "0")}`, longitude, latitude, severity: "fatal" }));
}

/** Twelve fatal crashes along rural highways, none within 150 m of another. */
const NEVADA_COUNTY: Place = {
  name: "a Nevada county with 12 fatal crashes",
  bbox: [-115.9, 36.84, -114.05, 38.68],
  crashes: crashes("nv", [
    [-114.62, 37.62], [-114.51, 37.81], [-114.45, 37.95], [-114.39, 38.12], [-114.88, 37.31], [-115.01, 37.12],
    [-115.23, 37.51], [-115.42, 37.64], [-114.95, 38.02], [-114.21, 38.41], [-115.62, 36.98], [-114.7, 38.3],
  ]),
  roadName: (crash) => (crash.longitude > -114.8 ? "US Highway 93" : "State Route 375"),
};

/** Three fatal crashes in a reservation that straddles the Nevada and Idaho line. */
const CROSS_STATE_TRIBAL_AREA: Place = {
  name: "a tribal area across a state line with 3 fatal crashes",
  bbox: [-116.35, 41.8, -115.8, 42.2],
  crashes: crashes("tribal", [[-116.05, 41.93], [-116.1, 42.06], [-115.95, 41.99]]),
  roadName: (crash) => (crash.latitude > 42 ? "Idaho Highway 51" : "Nevada State Route 225"),
};

const state = vi.hoisted(() => ({
  place: null as unknown as {
    bbox: [number, number, number, number];
    crashes: Array<{ id: string; longitude: number; latitude: number; severity: string }>;
    roadName: (crash: { id: string; longitude: number; latitude: number; severity: string }) => string;
  },
  provider: "named" as "named" | "empty" | "one_failure" | "down",
  vintage: "January 1, 2025",
  concentrations: [] as Record<string, unknown>[],
  cacheWrite: vi.fn(),
  tigerQueries: 0,
  /** The project's stored road rows. A successful write lands here, so a later visit reads it back. */
  cached: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock("@/lib/workspaces/membership", () => ({
  checkWorkspaceMembership: async () => ({ ok: true, role: "owner" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ from: (table: string) => {
    expect(table).toBe("safety_road_context_features");
    return { upsert: state.cacheWrite };
  } }),
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "member" } } }) },
    // No two of the fixture crashes are within 150 m, so a concentration is set by the test that needs one.
    rpc: async (name: string) => ({ data: name === "safety_ksi_concentrations_for_ingests" ? state.concentrations : [], error: null }),
    from: (table: string) => ({
      select: (projection: string) => {
        const filters: Array<[string, unknown]> = [];
        let range: [number, number] | null = null;
        const all = state.place.crashes;
        const result = () => {
          if (table === "safety_crash_ingests") {
            const [minLon, minLat, maxLon, maxLat] = state.place.bbox;
            return { data: [{
              id: INGEST_ID, project_id: PROJECT_ID, status: "ready", source_id: "fars-national",
              source_label: "NHTSA Fatality Analysis Reporting System (FARS)", severity_completeness: "fatal_only",
              min_lon: minLon, min_lat: minLat, max_lon: maxLon, max_lat: maxLat,
              crash_count: all.length, geocoded_count: all.length, stored_count: all.length, truncated: false,
              years_requested: [2022, 2023, 2024, 2025],
            }], error: null };
          }
          if (table === "safety_road_context_features") {
            const start = range?.[0] ?? 0;
            return { data: state.cached.slice(start, start + 500), error: null };
          }
          if (table === "models") return { data: [], error: null };
          if (projection === NETWORK_PROJECTION) {
            const severities = (filters.find(([key]) => key === "severity")?.[1] ?? []) as string[];
            const rows = all.filter((row) => severities.includes(row.severity));
            const [from, to] = range ?? [0, rows.length - 1];
            return { data: rows.slice(from, to + 1), count: rows.length, error: null };
          }
          const custody = filters.every(([key]) => ["workspace_id", "ingest_id"].includes(key));
          return { data: [], count: custody ? all.length : 0, error: null };
        };
        const chain = {
          eq: (key: string, value: unknown) => { filters.push([key, value]); return chain; },
          is: (key: string, value: unknown) => { filters.push([key, value]); return chain; },
          gte: (key: string, value: unknown) => { filters.push([key, value]); return chain; },
          lte: (key: string, value: unknown) => { filters.push([key, value]); return chain; },
          in: (key: string, value: unknown) => { filters.push([key, value]); return chain; },
          not: () => chain, or: () => chain, order: () => chain, limit: () => chain,
          range: (from: number, to: number) => { range = [from, to]; return chain; },
          then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
        };
        return chain;
      },
    }),
  }),
}));

import { GET } from "@/app/api/safety/crashes/route";

/**
 * The Census TIGERweb service: a dated layer description, and for each query
 * box one named east-west line through every fixture crash inside it, on the
 * first road layer only.
 */
function tigerweb(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  if (url.pathname.endsWith("/2") && url.searchParams.get("f") === "pjson") {
    return json({ description: `Roads as of ${state.vintage}.` });
  }
  const layer = Number(/MapServer\/(\d+)\/query$/.exec(url.pathname)?.[1]);
  state.tigerQueries += 1;
  if (state.provider === "down" || (state.provider === "one_failure" && state.tigerQueries === 2)) return json({ error: "busy" }, 503);
  if (state.provider === "empty" || layer !== 0) return json({ type: "FeatureCollection", features: [] });
  const params = init?.body ? new URLSearchParams(String(init.body)) : url.searchParams;
  const geometry = params.get("geometry") ?? "";
  const boxes: number[][] = params.get("geometryType") === "esriGeometryPolygon"
    ? JSON.parse(geometry).rings.map((ring: number[][]) => [...ring[0], ...ring[2]])
    : [geometry.split(",").map(Number)];
  // A crash named "far" has no named road anywhere near it.
  const inside = state.place.crashes.filter((crash) => !crash.id.startsWith("far") && boxes.some(([minLon, minLat, maxLon, maxLat]) =>
    crash.longitude >= minLon && crash.longitude <= maxLon && crash.latitude >= minLat && crash.latitude <= maxLat));
  return json({
    type: "FeatureCollection",
    features: inside.map((crash) => ({
      type: "Feature",
      properties: { NAME: state.place.roadName(crash), OID: `oid-${crash.id}` },
      geometry: { type: "LineString", coordinates: [[crash.longitude - 0.006, crash.latitude], [crash.longitude + 0.006, crash.latitude]] },
    })),
  });
}

async function visit(place: Place) {
  state.place = place;
  const [minLon, minLat, maxLon, maxLat] = place.bbox;
  const response = await GET(new NextRequest(
    `http://localhost/api/safety/crashes?workspaceId=${WORKSPACE_ID}&projectId=${PROJECT_ID}&ingestId=${INGEST_ID}`
    + `&minLon=${minLon}&minLat=${minLat}&maxLon=${maxLon}&maxLat=${maxLat}`,
  ));
  expect(response.status).toBe(200);
  return await response.json();
}

async function network(place: Place) {
  return (await visit(place)).highInjuryNetwork;
}

beforeEach(() => {
  state.provider = "named";
  state.vintage = "January 1, 2025";
  state.concentrations = [];
  state.tigerQueries = 0;
  state.cached = [];
  state.cacheWrite.mockReset().mockImplementation(async (rows: Record<string, unknown>[]) => {
    state.cached.push(...rows.map((row, index) => ({ ...row, id: `row-${state.cached.length + index}` })));
    return { error: null };
  });
  vi.stubGlobal("fetch", vi.fn(tigerweb));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each([NEVADA_COUNTY, CROSS_STATE_TRIBAL_AREA])("$name", (place) => {
  it("ranks the fatal crashes on named road segments, labeled as fatal crashes only", async () => {
    const hin = await network(place);
    expect(hin).toMatchObject({ status: "computed", basis: "fatal_only", method: "road_segments" });
    expect(hin.crashesPlaced).toBe(place.crashes.length);
    expect(hin.crashesNotLookedUp).toBeUndefined();
    expect(highInjuryNetworkMeasureLabel(hin.basis, hin.method)).toBe("Fatal crashes per mile (fatal crashes only)");
    const names = new Set(place.crashes.map(place.roadName));
    for (const segment of hin.segments as HighInjuryNetworkSegment[]) {
      expect(names.has(segment.label), segment.label).toBe(true);
      expect(segment.lengthMiles).toBeGreaterThan(0);
      expect(segment.roadSource).toBe("U.S. Census TIGER/Line roads 2025-01-01");
      expect(segment.seriousInjuryCrashCount).toBeNull();
    }
    // Every line it ranked on was frozen in the project cache first, in one
    // write with the record of which boxes were looked up.
    expect(state.cacheWrite).toHaveBeenCalledTimes(1);
    const stored = state.cacheWrite.mock.calls[0][0] as StoredRow[];
    const lines = stored.filter((row) => row.road_name);
    expect(lines).toHaveLength(place.crashes.length);
    expect(new Set(lines.map((row) => row.road_name))).toEqual(names);
    expect(stored.every((row) => row.project_id === PROJECT_ID)).toBe(true);
    const lookedUp = stored.filter((row) => !row.road_name);
    expect(lookedUp).toHaveLength(1);
    expect(lookedUp[0].source_feature_id).toMatch(/^looked-up-/);
    expect(lookedUp[0].geometry_geojson).toMatchObject({ type: "MultiPoint" });
    expect((lookedUp[0].geometry_geojson.coordinates as unknown[]).length).toBe(place.crashes.length);
  });
});

describe("a place where the road service returns nothing", () => {
  it("keeps the grid, labels nothing as a road, says the squares tie, and does not ask again", async () => {
    state.provider = "empty";
    const hin = await network(CROSS_STATE_TRIBAL_AREA);
    expect(hin).toMatchObject({ status: "computed", basis: "fatal_only", method: "grid_cells", roadSources: [], roadMilesReviewed: null });
    expect(hin.segments).toHaveLength(3);
    for (const segment of hin.segments as HighInjuryNetworkSegment[]) {
      expect(segment.label).toMatch(/^Half-mile square, road name unavailable \(\d+\.\d{5}, -\d+\.\d{5}\)$/);
      expect(segment.lengthMiles).toBeNull();
      expect(segment.roadSource).toBeNull();
      expect(segment.geometry.type).toBe("Polygon");
    }
    expect(describeHighInjuryNetworkTie(hin.segments)).toBe("All 3 listed squares are tied at rank 1, so this list is not a ranking.");
    // No road is stored, only the record that these boxes were looked up.
    expect(state.cacheWrite).toHaveBeenCalledOnce();
    expect((state.cacheWrite.mock.calls[0][0] as StoredRow[]).map((row) => row.road_name)).toEqual([""]);
    state.tigerQueries = 0;
    expect(await network(CROSS_STATE_TRIBAL_AREA)).toMatchObject({ method: "grid_cells" });
    expect(state.tigerQueries).toBe(0);
  });

  it("keeps the grid and stores nothing when one road query fails", async () => {
    state.provider = "one_failure";
    const hin = await network(NEVADA_COUNTY);
    expect(hin).toMatchObject({ status: "computed", method: "grid_cells" });
    expect(describeHighInjuryNetworkTie(hin.segments)).toBe("All 12 listed squares are tied at rank 1, so this list is not a ranking.");
    expect(state.cacheWrite).not.toHaveBeenCalled();
  });

  it("does not rank on lines it could not freeze", async () => {
    state.cacheWrite.mockResolvedValue({ error: { message: "write failed" } });
    const hin = await network(NEVADA_COUNTY);
    expect(hin).toMatchObject({ status: "computed", method: "grid_cells" });
  });
});

it("places 150 fatal locations with at most nine layer requests", async () => {
  const place = { ...NEVADA_COUNTY, crashes: crashes("large", Array.from({ length: 150 }, (_, i) =>
    [-115.8 + (i % 15) * 0.1, 37 + Math.floor(i / 15) * 0.1])) };
  expect(await network(place)).toMatchObject({ method: "road_segments", crashesPlaced: 150 });
  expect(state.tigerQueries).toBeLessThanOrEqual(9);
});

/**
 * A crash far from every named road can never be placed. Its box was looked
 * up, so it must not send the page back to the Census service on every view,
 * and a service that is down must not take a working ranking away.
 */
describe("a ranking whose roads are already stored", () => {
  const [onRoadA, onRoadB, later] = NEVADA_COUNTY.crashes;
  const farFromRoads = { id: "far-00", longitude: -114.3, latitude: 38.2, severity: "fatal" };
  const first = { ...NEVADA_COUNTY, crashes: [onRoadA, onRoadB, farFromRoads] };

  it("stays as it was while the road service is down, without asking it", async () => {
    expect(await network(first)).toMatchObject({ method: "road_segments", crashesConsidered: 3, crashesPlaced: 2 });
    state.provider = "down";
    state.tigerQueries = 0;
    const hin = await network(first);
    expect(hin).toMatchObject({ status: "computed", method: "road_segments", crashesConsidered: 3, crashesPlaced: 2 });
    expect(hin.crashesNotLookedUp).toBeUndefined();
    expect(state.tigerQueries).toBe(0);
    expect(describeHighInjuryNetworkCoverage(hin)).toContain("1 is not on this list because no stored road line is near it.");
    expect(describeHighInjuryNetworkCoverage(hin)).not.toContain("not looked up yet");
  });

  it("ranks a wider pull on the stored roads, says what was not looked up, and finishes on a later visit", async () => {
    await network(first);
    // Rows a later visit can only reach by reading past the first 1,000.
    const line = state.cached.find((row) => row.road_name)!;
    state.cached.push(...Array.from({ length: 1000 }, (_, i) => ({ ...line, id: `copy-${i}` })));
    const wider = { ...first, crashes: [...first.crashes, later] };

    state.provider = "down";
    const partial = await network(wider);
    expect(partial).toMatchObject({ status: "computed", method: "road_segments", crashesConsidered: 4, crashesPlaced: 2, crashesNotLookedUp: 1 });
    expect(describeHighInjuryNetworkCoverage(partial)).toContain(
      "Roads near 1 crash are not looked up yet. This list may miss it or count it on a nearby road. Try again later.",
    );
    expect(state.cacheWrite).toHaveBeenCalledOnce();

    state.provider = "named";
    const complete = await network(wider);
    expect(complete).toMatchObject({ method: "road_segments", crashesPlaced: 3 });
    expect(complete.crashesNotLookedUp).toBeUndefined();
    // Only the new road and the new box were written.
    expect((state.cacheWrite.mock.calls[1][0] as StoredRow[]).map((row) => row.road_name)).toEqual([NEVADA_COUNTY.roadName(later), ""]);
    state.tigerQueries = 0;
    expect(await network(wider)).toMatchObject({ method: "road_segments", crashesPlaced: 3 });
    expect(state.tigerQueries).toBe(0);
  });
});

it("gives the same roads and counts whichever pull was opened first", async () => {
  // Two later crashes sit on their own road, 33 m from the first pull's road
  // and one lookup box along it.
  const onA = { id: "a-00", longitude: -114.6, latitude: 37.62, severity: "fatal" };
  const onB = ["b-00", "b-01"].map((id) => ({ id, longitude: -114.596, latitude: 37.6203, severity: "fatal" }));
  const place = { ...NEVADA_COUNTY, crashes: [onA, ...onB], roadName: (crash: Crash) => (crash.id.startsWith("a") ? "A St" : "B Ave") };
  const summary = (hin: { segments: HighInjuryNetworkSegment[]; crashesPlaced: number }) => ({
    placed: hin.crashesPlaced,
    segments: hin.segments.map(({ id, label, crashCount, rank }) => ({ id, label, crashCount, rank })),
  });

  const fresh = summary(await network(place));
  expect(fresh.segments.map(({ label, crashCount }) => [label, crashCount])).toEqual([["B Ave", 2], ["A St", 1]]);

  state.cached = [];
  await network({ ...place, crashes: [onA] });
  expect(summary(await network(place))).toEqual(fresh);
});

it("keeps a stored road as it was frozen when a newer Census vintage returns it again", async () => {
  // The second crash's lookup box also holds the first crash's road.
  const stored = { id: "a-00", longitude: -114.599, latitude: 37.62, severity: "fatal" };
  const added = { id: "c-00", longitude: -114.596, latitude: 37.6212, severity: "fatal" };
  const place = { ...NEVADA_COUNTY, roadName: (crash: Crash) => (crash.id.startsWith("a") ? "A St" : "C St") };
  const before = await network({ ...place, crashes: [stored] });

  state.vintage = "January 1, 2026";
  const after = await network({ ...place, crashes: [stored, added] });
  expect((state.cacheWrite.mock.calls[1][0] as StoredRow[]).map((row) => [row.road_name, row.source_vintage]))
    .toEqual([["C St", "2026-01-01"], ["", "2026-01-01"]]);
  // Two roads of one length: not three, and the saved segment keeps its id and its crash.
  expect(after.roadMilesReviewed).toBeCloseTo(2 * before.roadMilesReviewed, 3);
  expect(after.segments.find((segment: HighInjuryNetworkSegment) => segment.label === "A St"))
    .toMatchObject({ id: before.segments[0].id, crashCount: 1, roadSource: "U.S. Census TIGER/Line roads 2025-01-01" });
  expect(after.crashesPlaced).toBe(2);
});

describe("a place with more crash locations than one pass looks up", () => {
  const spread = crashes("wide", Array.from({ length: 600 }, (_, i) => [-115.9 + (i % 30) * 0.05, 36.9 + Math.floor(i / 30) * 0.05]));
  const place = { ...NEVADA_COUNTY, crashes: spread, roadName: (crash: Crash) => `Road ${crash.id}` };

  it("names the concentrations first, ranks what it looked up, and says what is left", async () => {
    // The concentration sits where the last crash is, far down the list.
    const last = spread.at(-1)!;
    state.concentrations = [{ rank: 1, longitude: last.longitude, latitude: last.latitude,
      crash_count: 2, fatal_crash_count: 2, serious_injury_crash_count: 0, radius_meters: 150 }];
    const body = await visit(place);
    expect(body.ksiConcentrations[0].roadIdentity).toMatchObject({ status: "matched", name: `Road ${last.id}` });
    expect(body.highInjuryNetwork).toMatchObject({
      method: "road_segments", crashesConsidered: 600,
      crashesPlaced: ROAD_LINE_QUERY_LOCATION_LIMIT, crashesNotLookedUp: 600 - ROAD_LINE_QUERY_LOCATION_LIMIT,
    });
    expect(body.roadContextCoverageLimit).toContain("Road names are incomplete.");
    // Each later visit looks up more, until nothing is left.
    await visit(place);
    const done = await visit(place);
    expect(done.highInjuryNetwork).toMatchObject({ crashesPlaced: 600 });
    expect(done.highInjuryNetwork.crashesNotLookedUp).toBeUndefined();
  });
});

it("sends only the road lines the page draws, however many are stored", async () => {
  const place = { ...NEVADA_COUNTY, crashes: NEVADA_COUNTY.crashes.slice(0, 2) };
  await network(place);
  const line = state.cached.find((row) => row.road_name)!;
  // Ten thousand more stored lines, all far from anything listed.
  state.cached.push(...Array.from({ length: 10_000 }, (_, i) => ({
    ...line, id: `far-${i}`, source_feature_id: `far-${i}`, road_name: `Far Road ${i}`,
    geometry_geojson: { type: "LineString", coordinates: [[-100 - i * 0.001, 45], [-100 - i * 0.001, 45.01]] },
  })));
  const body = await visit(place);
  expect(body.highInjuryNetwork).toMatchObject({ method: "road_segments", crashesPlaced: 2 });
  // All 10,002 lines were read and reviewed; only the two listed roads travel.
  expect(body.highInjuryNetwork.roadMilesReviewed).toBeGreaterThan(6000);
  expect(body.roadContext.map((road: { name: string }) => road.name).sort()).toEqual(place.crashes.map(place.roadName).sort());
  expect(JSON.stringify(body).length).toBeLessThan(100_000);
});
