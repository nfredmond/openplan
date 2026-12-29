/**
 * The crash query route ranks the high-injury network from the acquisition's
 * own severity coverage and the project's looked-up road cells.
 *
 * A wiring test has to vary the binding: the same request is answered once for
 * a source that separates serious injuries and once for one that does not, and
 * the network, its severity filter and its label must follow. Blind category:
 * the fake does not run SQL or PostgREST, so column existence is proved
 * elsewhere (migrations and the live RLS lane).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { roadCell } from "@/lib/safety/road-cell-grid";
import { censusRoadService, roadCellTable } from "./helpers/road-cells";

type Query = { table: string; projection: string; filters: Array<[string, unknown]>; range: [number, number] | null };

const state = vi.hoisted(() => ({
  severityCompleteness: "kabco_full",
  table: null as unknown as { from: (name: string) => { select: unknown; upsert: unknown }; rpc: (name: string, given: never) => Promise<{ data: unknown; error: unknown }> },
  modelRoadMode: "none" as "none" | "unusable" | "valid",
  sourceId: "ccrs-ca" as string | null,
  concentrations: [] as Record<string, unknown>[],
  queries: [] as Query[],
  severeRows: [] as Array<{ id: string; longitude: number; latitude: number; severity: string; collision_type?: string; pedestrian_involved?: boolean; bicyclist_involved?: boolean }>,
}));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const INGEST_ID = "22222222-2222-4222-8222-222222222222";
const NETWORK_PROJECTION = "id, longitude, latitude, severity, collision_type, pedestrian_involved, bicyclist_involved";

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock("@/lib/workspaces/membership", () => ({
  checkWorkspaceMembership: async () => ({ ok: true, role: "owner" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ from: (table: string) => state.table.from(table) }),
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "member" } } }) },
    rpc: async (name: string, given: never) => name === "safety_road_cells_near_points" ? state.table.rpc(name, given) : ({ data: name === "safety_ksi_concentrations_for_ingests" ? state.concentrations : [], error: null }),
    from: (table: string) => table === "safety_road_cells" ? state.table.from(table) : ({
      select: (projection: string) => {
        const query: Query = { table, projection, filters: [], range: null };
        state.queries.push(query);
        const result = () => {
          if (table === "safety_crash_ingests") {
            return {
              data: [{
                source_id: state.sourceId, min_lon: -121.2, min_lat: 39.1, max_lon: -120.8, max_lat: 39.5,
                id: INGEST_ID, project_id: PROJECT_ID, status: "ready", source_label: "Statewide crash file",
                dimension_coverage: { collision_type: { support: "supplied" } }, severity_completeness: state.severityCompleteness, crash_count: 4, geocoded_count: 4,
                stored_count: 4, truncated: false, years_requested: [2022, 2023, 2024],
              }],
              error: null,
            };
          }
          if (table === "models") return { data: state.modelRoadMode === "none" ? [] : [{ network_package_version_id: "version-1" }], error: null };
          if (table === "network_package_versions") return { data: [{ id: "version-1", manifest_json: {
            source: state.modelRoadMode === "valid" ? "openstreetmap" : "unknown-legacy-network", source_vintage: "2025",
          } }], error: null };
          if (table === "network_corridors") return { data: [{ id: "model-road", package_version_id: "version-1", corridor_name: "Independent Road",
            geometry_geojson: { type: "LineString", coordinates: [[-121.061, 39.218], [-121.061, 39.220]] },
          }], error: null };
          if (projection === NETWORK_PROJECTION) {
            const severities = (query.filters.find(([key]) => key === "severity")?.[1] ?? []) as string[];
            const rows = state.severeRows.filter((row) => severities.includes(row.severity));
            const [from, to] = query.range ?? [0, rows.length - 1];
            return { data: rows.slice(from, to + 1), count: rows.length, error: null };
          }
          const custodyCount = query.filters.every(([key]) => ["workspace_id", "ingest_id"].includes(key));
          return { data: [], count: custodyCount ? 4 : 0, error: null };
        };
        const chain = {
          eq: (key: string, value: unknown) => { query.filters.push([key, value]); return chain; },
          is: (key: string, value: unknown) => { query.filters.push([key, value]); return chain; },
          gte: (key: string, value: unknown) => { query.filters.push([key, value]); return chain; },
          lte: (key: string, value: unknown) => { query.filters.push([key, value]); return chain; },
          in: (key: string, value: unknown) => { query.filters.push([key, value]); return chain; },
          not: () => chain, or: () => chain, order: () => chain, limit: () => chain,
          range: (from: number, to: number) => { query.range = [from, to]; return chain; },
          then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
        };
        return chain;
      },
    }),
  }),
}));

import { describeHighInjuryNetworkCoverage } from "@/lib/safety/high-injury-network";
import { SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION } from "@/lib/safety/crash-evidence";
vi.mock("next/cache", async () => (await import("./helpers/road-cells")).serverCache());
import * as sourceRegistry from "@/lib/safety/sources/registry";
import { ccrsAdapter } from "@/lib/safety/sources/ccrs";
import { GET } from "@/app/api/safety/crashes/route";

function request(extra = "", acquisitionExtent = false) {
  const bounds = acquisitionExtent ? "minLon=-121.2&minLat=39.1&maxLon=-120.8&maxLat=39.5" : "minLon=-1&minLat=-1&maxLon=1&maxLat=1";
  return new NextRequest(
    `http://localhost/api/safety/crashes?workspaceId=${WORKSPACE_ID}&projectId=${PROJECT_ID}&ingestId=${INGEST_ID}&${bounds}${extra}`,
  );
}

function networkQuery() {
  return state.queries.find((query) => query.projection === NETWORK_PROJECTION);
}

const MAIN_STREET_ID = "road:aaaaaaaaaaaaaaaa:0";
const CONCENTRATION = { rank: 1, longitude: -121.061, latitude: 39.219, crash_count: 4, fatal_crash_count: 1, serious_injury_crash_count: 3, radius_meters: 150 };
let cells: ReturnType<typeof roadCellTable>;
let service: ReturnType<typeof censusRoadService>;
/** Start from this table: Main Street stored already, or nothing stored. */
function store(rows: Parameters<typeof roadCellTable>[0]) {
  cells = roadCellTable(rows);
  state.table = cells as never;
}
/** Two severe crashes on Source Road, where nothing has been looked up. */
function onSourceRoad() {
  store([]);
  state.concentrations = [CONCENTRATION];
  state.severeRows = [
    { id: "c1", longitude: -121.061, latitude: 39.219, severity: "fatal" },
    { id: "c2", longitude: -121.061, latitude: 39.2195, severity: "severe_injury" },
  ];
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

beforeEach(() => {
  state.severityCompleteness = "kabco_full";
  state.modelRoadMode = "none";
  state.sourceId = "ccrs-ca";
  state.concentrations = [];
  service = censusRoadService({ edition: "January 1, 2025", roads: [
    { oid: 1, name: "Source Road", line: [[-121.061, 39.218], [-121.061, 39.220]] },
  ] });
  vi.stubGlobal("fetch", service.fetch);
  store([{
    project_id: PROJECT_ID, source_id: "us-census-tiger-line-cache", source_vintage: "2025-01-01",
    cell: roadCell({ longitude: 0.002, latitude: 0.5001 })!, confirmed_count: 1,
    roads: [{ id: MAIN_STREET_ID, name: "Main Street", meters: 800, line: [[0, 0.5], [0.0072, 0.5]] }],
  }]);
  state.queries = [];
  state.severeRows = [
    { id: "c1", longitude: 0.002, latitude: 0.5001, severity: "fatal" },
    { id: "c2", longitude: 0.004, latitude: 0.5001, severity: "severe_injury" },
  ];
});

describe("the crash route's high-injury network", () => {
  it("looks up roads for an uploaded acquisition without a country hint, and ranks on them", async () => {
    onSourceRoad();
    const response = await GET(request("", true));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(state.queries.find(({ table }) => table === "safety_crash_ingests")?.projection).toBe(SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION);
    expect(body.ksiConcentrations[0].roadIdentity.name).toBe("Source Road");
    expect(body.roadContextCoverageLimit).toContain("150 meters");
    expect(body.highInjuryNetwork).toMatchObject({ method: "road_segments", crashesNotLookedUp: 0, segments: [{ label: "Source Road" }] });
    expect(cells.rows()).toEqual([expect.objectContaining({ project_id: PROJECT_ID, source_vintage: "2025-01-01", confirmed_count: 1 })]);
  });

  it("stops asking and saving when the reader leaves", async () => {
    onSourceRoad();
    const leave = new AbortController();
    service.before = async (query) => { if (query) leave.abort(); };
    await GET(new NextRequest(request("", true).url, { signal: leave.signal }));
    expect(service.queries.some((query) => !query.countOnly)).toBe(false);
    expect(cells.rows()).toEqual([]);
  });

  it("still names the place when the roads could not be saved, but does not rank on them", async () => {
    onSourceRoad();
    cells.writeError = { message: "write failed" };
    const body = await (await GET(request("", true))).json();
    expect(body.ksiConcentrations[0].roadIdentity.name).toBe("Source Road");
    expect(body.highInjuryNetwork).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 2 });
  });

  it("shows the grid and says names are not set up before the table is installed", async () => {
    onSourceRoad();
    cells.readError = { code: "PGRST205", message: "Could not find the table 'public.safety_road_cells' in the schema cache" };
    const response = await GET(request("", true));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.highInjuryNetwork).toMatchObject({ status: "computed", method: "grid_cells", crashesNotLookedUp: 2, lookUpBlocked: "not_installed" });
    expect(body.roadContextCoverageLimit).toBe("Road names are not looked up yet for 1 place. Road names are not set up on this site yet.");
    expect(body.ksiConcentrations[0].roadIdentity).toEqual({ status: "unavailable", reason: "not_looked_up" });
    expect(service.editionReads + service.queries.length).toBe(0);
  });

  it("answers from whole cells before the function is installed", async () => {
    cells.functionInstalled = false;
    const response = await GET(request("", true));
    expect(response.status).toBe(200);
    expect((await response.json()).highInjuryNetwork).toMatchObject({ method: "road_segments", segments: [{ id: MAIN_STREET_ID }] });
  });

  it("names places without a project, and says a project is what ranking needs", async () => {
    onSourceRoad();
    const url = new URL(request("", true).url);
    url.searchParams.delete("projectId");
    const body = await (await GET(new NextRequest(url))).json();
    expect(body.ksiConcentrations[0].roadIdentity.name).toBe("Source Road");
    expect(body.highInjuryNetwork).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 2, lookUpBlocked: "no_project" });
    expect(describeHighInjuryNetworkCoverage(body.highInjuryNetwork, "")).toContain("The roads near 2 of 2 crashes are not looked up yet. Choose a project to rank named roads.");
    expect(cells.rows()).toEqual([]);
  });

  it.each([null, "unknown", "foreign-source"])("ignores a forged US hint for source %s", async (sourceId) => {
    onSourceRoad();
    state.sourceId = sourceId;
    const response = await GET(request("&roadContextCountry=US", true));
    expect(response.status).toBe(200);
    expect((await response.json()).ksiConcentrations[0].roadIdentity.status).toBe("unavailable");
    expect(service.editionReads + service.queries.length).toBe(0);
    expect(cells.rows()).toEqual([]);
  });

  it("does not send another declared provider's source records to TIGER, even with a US hint", async () => {
    onSourceRoad();
    vi.spyOn(sourceRegistry, "getCrashSourceById").mockReturnValue({ ...ccrsAdapter, roadContextProvider: "other-country-roads" });
    const response = await GET(request("&roadContextCountry=US", true));
    expect(response.status).toBe(200);
    expect((await response.json()).ksiConcentrations[0].roadIdentity.status).toBe("unavailable");
    expect(service.editionReads + service.queries.length).toBe(0);
    expect(cells.rows()).toEqual([]);
  });

  it("ranks fatal and serious-injury crashes on a source that separates them", async () => {
    const body = await (await GET(request())).json();
    expect(body.highInjuryNetwork).toMatchObject({
      status: "computed",
      basis: "ksi",
      method: "road_segments",
      years: [2022, 2023, 2024],
      crashesConsidered: 2,
      crashesPlaced: 2,
    });
    expect(body.highInjuryNetwork.segments[0]).toMatchObject({
      label: "Main Street",
      crashCount: 2,
      fatalCrashCount: 1,
      seriousInjuryCrashCount: 1,
    });
    expect(networkQuery()?.filters).toContainEqual(["severity", ["fatal", "severe_injury"]]);
    expect(networkQuery()?.filters).toContainEqual(["ingest_id", INGEST_ID]);
  });

  it("counts only recorded types from all pages at the ranked location", async () => {
    state.severeRows = Array.from({ length: 1001 }, (_, index) => ({
      ...state.severeRows[0], id: String(index), collision_type: index === 0 ? "vehicle_pedestrian" : "angle",
      pedestrian_involved: index === 0, bicyclist_involved: index === 1000,
    }));
    const body = await (await GET(request())).json();
    expect(body.highInjuryNetwork.segments[0].patterns).toEqual({ pedestrian: 1, bicyclist: 1 });
    expect(state.queries.filter(row => row.projection === NETWORK_PROJECTION)).toHaveLength(2);
  });

  it("ranks fatal crashes only, and says so, on a source that cannot separate serious injuries", async () => {
    state.severityCompleteness = "fatal_injury_only";
    const body = await (await GET(request())).json();
    expect(body.highInjuryNetwork).toMatchObject({ status: "computed", basis: "fatal_only", crashesConsidered: 1 });
    expect(body.highInjuryNetwork.segments[0]).toMatchObject({ crashCount: 1, seriousInjuryCrashCount: null });
    expect(networkQuery()?.filters).toContainEqual(["severity", ["fatal"]]);
  });

  it("follows the year filter and reports the years it used", async () => {
    const body = await (await GET(request("&yearFrom=2023"))).json();
    expect(body.highInjuryNetwork.years).toEqual([2023, 2024]);
    expect(networkQuery()?.filters).toContainEqual(["collision_year", 2023]);
  });

  it.each([
    ["unusable model rows", "unusable", null],
    ["valid independent model roads", "valid", "Independent Road"],
  ] as const)("reports a failed road read as unavailable, not as a grid or an empty list, with %s", async (_label, modelRoadMode, modelRoad) => {
    onSourceRoad();
    cells.readError = { message: "permission denied" };
    state.modelRoadMode = modelRoadMode;
    const response = await GET(request("", true));
    expect(response.status).toBe(200);
    const body = await response.json();
    // A model road is drawn, but it is not called the nearest one: a nearer road could not be read.
    expect(body.ksiConcentrations[0].roadIdentity).toEqual({ status: "unavailable", reason: "not_looked_up" });
    expect(body.roadContext?.map((road: { name: string }) => road.name) ?? null).toEqual(modelRoad ? [modelRoad] : null);
    expect(body.roadContextCoverageLimit).toContain("failed read, not an absence");
    expect(body.highInjuryNetwork).toEqual({ status: "unavailable", reason: "road_read_failed", basis: "ksi" });
    expect(service.editionReads + service.queries.length).toBe(0);
    expect(cells.rows()).toEqual([]);
    expect(state.queries.find(({ table }) => table === "network_package_versions")?.projection).toBe("id, version_name, created_at, manifest_json");
    expect(state.queries.find(({ table }) => table === "network_corridors")?.projection).toBe("id, package_version_id, corridor_name, geometry_geojson");
  });
});
