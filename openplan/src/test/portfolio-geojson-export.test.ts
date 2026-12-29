import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const audit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => audit }));

import { GET } from "@/app/api/projects/export/geojson/route";
import { PORTFOLIO_GEOJSON_MAX_BYTES, PORTFOLIO_GEOJSON_MAX_PROJECTS, type PortfolioGeoJson } from "@/lib/projects/portfolio-geojson";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const SERVER_ROW_CAP = 1_000;
type Row = Record<string, unknown>;
type Query = { table: string; columns: string; filters: Array<[string, unknown]>; notNull: string[]; after: string | null; limit: number };

/**
 * A database that applies what each read asks for: its own filters, its id
 * cursor, its limit, and the server's 1,000-row cap. A read that forgot the
 * workspace filter would return the other workspace's rows here.
 */
function fakeClient(tables: Record<string, Row[]>, failures: Record<string, string> = {}) {
  const queries: Query[] = [];
  const client = {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } } }) },
    from: (table: string) => {
      const query: Query = { table, columns: "", filters: [], notNull: [], after: null, limit: Infinity };
      const chain = {
        select: (columns: string) => { query.columns = columns; return chain; },
        eq: (column: string, value: unknown) => { query.filters.push([column, value]); return chain; },
        maybeSingle: async () => {
          if (table !== "workspaces" || query.columns !== "time_zone, home_country_code" ||
              query.filters[0]?.[0] !== "id" || query.filters[0]?.[1] !== WORKSPACE_ID) throw new Error("Wrong calendar");
          return { data: tables.workspaces?.[0] ?? null, error: null };
        },
        not: (column: string, operator: string, value: unknown) => {
          if (operator !== "is" || value !== null) throw new Error("fake only applies not-is-null");
          query.notNull.push(column); return chain;
        },
        gt: (column: string, value: string) => {
          if (column !== "id") throw new Error("fake only pages by id");
          query.after = value; return chain;
        },
        order: (column: string, settings: { ascending: boolean }) => {
          if (column !== "id" || !settings.ascending) throw new Error("fake only orders by id ascending");
          return chain;
        },
        limit: async (value: number) => {
          query.limit = value;
          queries.push(query);
          if (failures[table]) return { data: null, error: { code: "42501", message: failures[table] } };
          const rows = (tables[table] ?? [])
            .filter((row) => query.filters.every(([column, expected]) => row[column] === expected))
            .filter((row) => query.notNull.every((column) => row[column] != null))
            .filter((row) => query.after === null || String(row.id) > query.after)
            .sort((left, right) => (String(left.id) < String(right.id) ? -1 : 1))
            .slice(0, Math.min(value, SERVER_ROW_CAP));
          const selected = query.columns.split(",").map((column) => column.trim().split("::")[0]);
          return { data: rows.map((row) => Object.fromEntries(selected.map((column) => [column, row[column] ?? null]))), error: null };
        },
      };
      return chain;
    },
  };
  return { client, queries };
}

const project = (id: string, extra: Row = {}): Row => ({
  id, workspace_id: WORKSPACE_ID, name: `Project ${id}`, status: "active", plan_type: "corridor_plan",
  delivery_phase: "scoping", estimated_cost_amount: null, estimated_cost_currency: null,
  estimated_cost_basis_year: null, latitude: null, longitude: null, place_label: null, place_kind: null,
  place_geometry_geojson: null, ...extra,
});
const SQUARE = { type: "Polygon", coordinates: [[[-100.2, 40.1], [-100.1, 40.1], [-100.1, 40.2], [-100.2, 40.2], [-100.2, 40.1]]] };
const LINE = { type: "LineString", coordinates: [[-100.3, 40.3], [-100.25, 40.35]] };

async function download(tables: Record<string, Row[]>, failures: Record<string, string> = {}) {
  const fake = fakeClient(tables, failures);
  createClientMock.mockResolvedValue(fake.client);
  const response = await GET(new NextRequest("http://localhost/api/projects/export/geojson"));
  return { response, fake };
}

beforeEach(() => {
  vi.clearAllMocks();
  loadCurrentWorkspaceMembershipMock.mockResolvedValue({
    membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
    workspace: { name: "River Valley COG" },
  });
});

describe("GET /api/projects/export/geojson", () => {
  it("dates the layer filename on the same workspace day as the project list", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-25T00:27:00Z"));
      const { response } = await download({ workspaces: [{ time_zone: "America/Chicago" }] });
      expect(response.headers.get("content-disposition")).toContain("projects-2026-12-24.geojson");
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes one point per site and one polygon per area, and counts the project with neither", async () => {
    const { response } = await download({
      projects: [
        project("a-site", { latitude: "40.5", longitude: -100.5, estimated_cost_amount: "1234567890123456.78", estimated_cost_currency: "USD", estimated_cost_basis_year: 2026, place_label: "5th and Main" }),
        project("b-area", { place_geometry_geojson: SQUARE, place_kind: "custom" }),
        project("c-nowhere"),
        project("z-foreign", { workspace_id: "another-workspace", latitude: 1, longitude: 1, place_geometry_geojson: SQUARE }),
      ],
      project_corridors: [],
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/geo+json");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="openplan-river-valley-cog-projects-\d{4}-\d{2}-\d{2}\.geojson"$/);
    expect(response.headers.get("cache-control")).toBe("private, no-store");

    const file = (await response.json()) as PortfolioGeoJson;
    expect(file.type).toBe("FeatureCollection");
    expect(file.features).toHaveLength(2);
    expect(file).toMatchObject({
      workspace: "River Valley COG", project_count: 3, projects_without_location: 1,
      features_dropped: 0, feature_counts: { site: 1, area: 1, corridor: 0 },
    });
    // Longitude first, then latitude, as numbers.
    expect(file.features[0]).toMatchObject({
      type: "Feature", id: "a-site:site",
      geometry: { type: "Point", coordinates: [-100.5, 40.5] },
      properties: {
        feature_kind: "site", project_id: "a-site", name: "Project a-site", status: "active", phase: "scoping",
        place_label: "5th and Main",
        // The cost is the database's exact decimal text. A float would print ...456.8.
        estimated_cost: "1234567890123456.78", estimated_cost_currency: "USD", estimated_cost_price_year: 2026,
      },
    });
    expect(file.features[1]).toMatchObject({ id: "b-area:area", geometry: SQUARE, properties: { feature_kind: "area", project_id: "b-area" } });
    // Another workspace's project is in the table and never in the file.
    expect(JSON.stringify(file)).not.toContain("z-foreign");
  });

  it("counts a stored shape it cannot draw as dropped, and never draws a stand-in for it", async () => {
    const { response } = await download({
      projects: [
        project("a-bad-area", { place_geometry_geojson: { type: "Polygon", coordinates: [[[-100.2, 140.1], [-100.1, 40.1], [-100.1, 40.2], [-100.2, 140.1]]] }, place_label: "Somewhere" }),
        project("b-bad-site", { latitude: 95, longitude: -100 }),
        project("c-half-site", { latitude: 40.5 }),
        project("d-point-as-area", { place_geometry_geojson: { type: "Point", coordinates: [-100, 40] } }),
      ],
      project_corridors: [],
    });
    const file = (await response.json()) as PortfolioGeoJson;

    expect(file.features).toEqual([]);
    expect(file).toMatchObject({ project_count: 4, features_dropped: 4, projects_without_location: 4 });
  });

  it("adds each corridor as a line with its project's details, and counts the ones it leaves out", async () => {
    const { response } = await download({
      projects: [project("a-line-only", { status: "on_hold" })],
      project_corridors: [
        { id: "k1", workspace_id: WORKSPACE_ID, project_id: "a-line-only", name: "Main St", corridor_type: "arterial", geometry_geojson: LINE },
        { id: "k2", workspace_id: WORKSPACE_ID, project_id: "a-line-only", name: "Broken", corridor_type: "arterial", geometry_geojson: { type: "LineString", coordinates: [[-100.3, 40.3]] } },
        { id: "k3", workspace_id: WORKSPACE_ID, project_id: null, name: "Unattached", corridor_type: "trail", geometry_geojson: LINE },
        { id: "k4", workspace_id: "another-workspace", project_id: "a-line-only", name: "Foreign", corridor_type: "trail", geometry_geojson: LINE },
      ],
    });
    const file = (await response.json()) as PortfolioGeoJson;

    expect(file.features).toHaveLength(1);
    expect(file.features[0]).toMatchObject({
      id: "k1:corridor", geometry: LINE,
      properties: { feature_kind: "corridor", project_id: "a-line-only", status: "on_hold", corridor_name: "Main St", corridor_type: "arterial" },
    });
    // A project drawn only by its corridor has a location.
    expect(file).toMatchObject({ projects_without_location: 0, features_dropped: 1, corridors_without_project: 1 });
    expect(JSON.stringify(file)).not.toContain("Foreign");
  });

  it("reads past the server's 1,000-row cap, and keeps the heavy area column out of the project read", async () => {
    const projects = Array.from({ length: 1_200 }, (_, index) => project(`p-${String(index).padStart(4, "0")}`, {
      latitude: 40 + index / 10_000, longitude: -100,
      place_geometry_geojson: index < 45 ? SQUARE : null,
    }));
    const { response, fake } = await download({ projects, project_corridors: [] });
    const file = (await response.json()) as PortfolioGeoJson;

    expect(file.project_count).toBe(1_200);
    expect(file.feature_counts).toEqual({ site: 1_200, area: 45, corridor: 0 });
    expect(file.features.at(-1)?.id).toBe("p-1199:site");

    const projectReads = fake.queries.filter((query) => query.table === "projects" && query.notNull.length === 0);
    const areaReads = fake.queries.filter((query) => query.table === "projects" && query.notNull.length > 0);
    expect(projectReads.map((query) => query.after)).toEqual([null, "p-0999", "p-1199"]);
    for (const query of projectReads) expect(query.columns).not.toContain("place_geometry_geojson");
    // 45 areas in pages of 20, then the empty page that proves the end.
    expect(areaReads.map((query) => query.limit)).toEqual([20, 20, 20, 20]);
    for (const query of fake.queries) expect(query.filters).toContainEqual(["workspace_id", WORKSPACE_ID]);
  });

  it("refuses a file that would be too large instead of cutting it short, and stops reading early", async () => {
    const ring = Array.from({ length: 16_000 }, (_, index) => [-100 + (index % 1_000) / 10_000, 40 + index / 1_000_000]);
    const big = { type: "Polygon", coordinates: [[...ring, ring[0]]] };
    const bytesEach = JSON.stringify(big).length;
    const projects = Array.from({ length: 200 }, (_, index) => project(`p-${String(index).padStart(3, "0")}`, { place_geometry_geojson: big }));
    expect(bytesEach * 20).toBeGreaterThan(PORTFOLIO_GEOJSON_MAX_BYTES);

    const { response, fake } = await download({ projects, project_corridors: [] });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "size_limit", error: expect.stringMatching(/not generated/) });
    expect(audit.warn).toHaveBeenCalledWith("portfolio_geojson_refused", expect.objectContaining({ reason: "size_limit" }));
    // One page of areas was enough to know. The other 180 were never pulled.
    expect(fake.queries.filter((query) => query.notNull.length > 0)).toHaveLength(1);
    expect(fake.queries.some((query) => query.table === "project_corridors")).toBe(false);
  });

  it("gives a reason that is true when the list is too large with no areas or corridors at all", async () => {
    // Site points only, under the project limit. Their attributes alone pass the size limit.
    const count = 15_000;
    expect(count).toBeLessThan(PORTFOLIO_GEOJSON_MAX_PROJECTS);
    const projects = Array.from({ length: count }, (_, index) => project(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, {
      name: `Main Street reconstruction, phase ${index}`, latitude: 40 + index / 100_000, longitude: -100,
      place_label: "5th Street and Main Street", estimated_cost_amount: "1250000.00", estimated_cost_currency: "USD", estimated_cost_basis_year: 2026,
    }));
    const { response, fake } = await download({ projects, project_corridors: [] });
    // No area and no corridor was found, so neither can be the reason.
    expect(fake.queries.filter((query) => query.notNull.length > 0)).toHaveLength(1);

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code: string; error: string };
    expect(body.code).toBe("size_limit");
    expect(body.error).toMatch(/^This project list is too large for one map layer file, so it was not generated\./);
    expect(body.error).not.toMatch(/areas|corridors/);
  });

  it("requires a signed-in member and reports a failed read as a failure, not an empty map", async () => {
    const signedOut = fakeClient({});
    signedOut.client.auth.getUser.mockResolvedValue({ data: { user: null } });
    createClientMock.mockResolvedValue(signedOut.client);
    expect((await GET(new NextRequest("http://localhost/api/projects/export/geojson"))).status).toBe(401);
    expect(signedOut.queries).toEqual([]);

    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({ membership: null, workspace: null });
    const outsider = await download({ projects: [project("a", { latitude: 1, longitude: 1 })] });
    expect(outsider.response.status).toBe(404);
    expect(outsider.fake.queries).toEqual([]);

    for (const table of ["projects", "project_corridors"]) {
      const failed = await download({ projects: [project("a", { latitude: 1, longitude: 1 })] }, { [table]: "permission denied" });
      expect(failed.response.status).toBe(500);
      expect(await failed.response.json()).toEqual({ error: "Failed to read the project list" });
    }
  });
});
