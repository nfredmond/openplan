import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";

const getUserMock = vi.fn();
const membershipMaybeSingleMock = vi.fn();
const projectMaybeSingleMock = vi.fn();
const projectIngestListMock = vi.fn();
const ingestMock = vi.fn();
const projectSelectMock = vi.fn();
const resolvePlaceBoundaryMock = vi.fn();

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: getUserMock },
    from: (table: string) => {
      if (table === "projects") {
        return {
          select: (columns: string) => {
            projectSelectMock(columns);
            return { eq: () => ({ eq: () => ({ maybeSingle: projectMaybeSingleMock }) }) };
          },
        };
      }
      if (table === "safety_crash_ingests") {
        const scoped = {
          eq: projectIngestListMock,
          is: projectIngestListMock,
        };
        const lookup = {
          eq: () => lookup,
          order: () => ({ limit: () => scoped }),
        };
        return {
          select: () => lookup,
        };
      }
      return {
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: membershipMaybeSingleMock }) }) }),
      };
    },
  }),
  createServiceRoleClient: () => ({}),
}));

vi.mock("@/lib/geographies/place-resolver", () => ({
  resolvePlaceBoundary: (...args: unknown[]) => resolvePlaceBoundaryMock(...args),
}));

vi.mock("@/lib/safety/ingest", () => ({
  ingestCrashesForStudyArea: (...args: unknown[]) => ingestMock(...args),
}));

import { POST } from "@/app/api/safety/crashes/ingest/route";
import { GET } from "@/app/api/safety/crashes/route";

const WORKSPACE_ID = "550e8400-e29b-41d4-a716-446655440000";
const PROJECT_ID = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";
const BBOX = { minLon: -121.3, minLat: 39.1, maxLon: -120.0, maxLat: 39.6 };

function ingestRequest(body: unknown) {
  return new NextRequest("http://localhost/api/safety/crashes/ingest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/safety/crashes/ingest guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_min_lon: BBOX.minLon,
        place_min_lat: BBOX.minLat,
        place_max_lon: BBOX.maxLon,
        place_max_lat: BBOX.maxLat,
      },
      error: null,
    });
    ingestMock.mockResolvedValue({
      ingestId: "ingest-1",
      status: "ready",
      sourceId: "ccrs-ca",
      sourceLabel: "CCRS",
      coverageState: "ccrs_ca_statewide",
      crashCount: 1180,
      geocodedCount: 1089,
      storedCount: 1089,
      truncated: false,
      yearsCovered: [2025],
      error: null,
    });
  });

  it("400 on malformed JSON", async () => {
    const res = await POST(ingestRequest("{not json"));
    expect(res.status).toBe(400);
  });

  it("400 when required fields are missing", async () => {
    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID }));
    expect(res.status).toBe(400);
  });

  it("400 on an inverted bounding box", async () => {
    const res = await POST(
      ingestRequest({
        workspaceId: WORKSPACE_ID,
        bbox: { minLon: -120.0, minLat: 39.6, maxLon: -121.3, maxLat: 39.1 },
        years: [2025],
      })
    );
    expect(res.status).toBe(400);
  });

  it("does not encode one source's calendar in the transport layer", async () => {
    // The route must stay jurisdiction- and source-neutral: clamping a year
    // range to CCRS's 2016 start here would mean editing this route to add any
    // other state or data source. The ADAPTER owns that limit and clamps
    // against its own live manifest.
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [1999] })
    );
    expect(res.status).toBe(200);
    expect(ingestMock).toHaveBeenCalled();
  });

  it("still rejects years that are not plausible calendar years", async () => {
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [3500] })
    );
    expect(res.status).toBe(400);
  });

  it("accepts any positive subdivision code, leaving validity to the adapter", async () => {
    // A max of 58 would have hardcoded California's county count into the API.
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], countyCode: 201 })
    );
    expect(res.status).toBe(200);
  });

  it("413 when the body exceeds the route's size limit", async () => {
    // Bounded read, per the repo-wide body-limit inventory guard.
    // The limit is sized for a drawn boundary polygon (256 KiB).
    const oversized = { workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], pad: "x".repeat(300_000) };
    const res = await POST(ingestRequest(oversized));
    expect(res.status).toBe(413);
  });

  it("401 when unauthenticated", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));
    expect(res.status).toBe(401);
  });

  it("404 when the caller is not a workspace member", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));
    expect(res.status).toBe(404);
  });

  it("503 when the safety schema is not applied yet", async () => {
    membershipMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { message: 'relation "safety_crashes" does not exist' },
    });
    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));
    expect(res.status).toBe(503);
  });

  /**
   * A VIEWER MAY READ CRASHES THEY MAY NOT STORE.
   *
   * This route used to answer a viewer 403 outright. It is the ONLY door into
   * the crash lane, and the lane's read-only path (FARS today) writes nothing —
   * so a viewer anywhere a storable source does not reach, i.e. every state but
   * California, saw no crash data at all from a request that would have stored
   * nothing. Restriction standing in for a permission the request never needed.
   *
   * The route no longer predicts which branch the lane will take; it passes the
   * capability down and the lane refuses at each write. These two tests pin the
   * route's half of that seam — the lane's half is in
   * `safety-read-only-lane.test.ts`, where the writes are actually counted.
   */
  it("lets a viewer through, telling the lane it may not store", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));

    expect(res.status).not.toBe(403);
    expect(res.status).toBe(200);
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ mayStore: false }));
  });

  it("tells the lane an editor may store", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });

    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));

    expect(res.status).toBe(200);
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ mayStore: true }));
  });

  it("200 with reported-vs-mappable counts on success", async () => {
    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.crashCount).toBe(1180);
    expect(body.geocodedCount).toBe(1089);
  });

  it("returns 200 (not an HTTP error) for an honest no_coverage outcome", async () => {
    // no_coverage is a state the UI renders, not a failure to report.
    ingestMock.mockResolvedValue({
      ingestId: "ingest-2",
      status: "no_coverage",
      sourceId: null,
      sourceLabel: null,
      coverageState: "out_of_coverage",
      crashCount: 0,
      geocodedCount: 0,
      storedCount: 0,
      truncated: false,
      yearsCovered: [],
      error: null,
    });
    const res = await POST(
      ingestRequest({
        workspaceId: WORKSPACE_ID,
        bbox: { minLon: -83.2, minLat: 42.2, maxLon: -83.0, maxLat: 42.4 },
        years: [2025],
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("no_coverage");
    expect(body.coverageState).toBe("out_of_coverage");
  });

  it("accepts a workspace-owned projectId and passes it to the ingest", async () => {
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(200);
    expect(ingestMock).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: PROJECT_ID })
    );
  });

  it("400 when projectId is not a UUID", async () => {
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: "not-a-uuid" })
    );
    expect(res.status).toBe(400);
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("404 when the linked project does not belong to the workspace", async () => {
    projectMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(404);
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("409 when a linked acquisition does not use the project's stored study area", async () => {
    const res = await POST(
      ingestRequest({
        workspaceId: WORKSPACE_ID,
        bbox: { minLon: -121.2, minLat: 39.2, maxLon: -121.0, maxLat: 39.4 },
        years: [2025],
        projectId: PROJECT_ID,
      })
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/does not match/i) });
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("409 when a linked project has no stored study area", async () => {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_min_lon: null,
        place_min_lat: null,
        place_max_lon: null,
        place_max_lat: null,
      },
      error: null,
    });
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ areaMatch: "no_project_area", error: expect.stringMatching(/no study area/i) });
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("500 when the linked-project lookup fails", async () => {
    projectMaybeSingleMock.mockResolvedValue({ data: null, error: { message: "boom" } });
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(500);
    expect(ingestMock).not.toHaveBeenCalled();
  });
});

/*
 * THE STUDY AREA'S STATE CHOOSES THE CRASH SOURCE. It comes from an identity
 * the server holds (the linked project's place) or re-resolves (a picked
 * place), never from the bbox, because the California rectangle contains most
 * of Nevada. Anything the server cannot confirm reaches the lane as null.
 */
describe("POST /api/safety/crashes/ingest derives the study area's state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });
    ingestMock.mockResolvedValue({ ingestId: "ingest-1", status: "ready", error: null });
  });

  function projectIn(country: string | null, subdivision: string | null) {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_country_code: country,
        place_subdivision_code: subdivision,
        place_min_lon: BBOX.minLon,
        place_min_lat: BBOX.minLat,
        place_max_lon: BBOX.maxLon,
        place_max_lat: BBOX.maxLat,
      },
      error: null,
    });
  }

  it("uses the linked project's own state, and selects the columns that carry it", async () => {
    projectIn("US", "NV");
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(200);
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ stateFips: ["32"] }));
    expect(projectSelectMock.mock.calls[0][0]).toMatch(/place_country_code/);
    expect(projectSelectMock.mock.calls[0][0]).toMatch(/place_subdivision_code/);
  });

  it("passes null for a project area with no stated subdivision", async () => {
    projectIn(null, null);
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID }));
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ stateFips: null }));
  });

  it("confirms a picked place by re-resolving it, then uses its state", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "county", geoid: "32031", label: "Washoe", bbox: BBOX });
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "county", geoid: "32031" } })
    );
    expect(resolvePlaceBoundaryMock).toHaveBeenCalledWith("county", "32031");
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ stateFips: ["32"] }));
  });

  it("passes null when the picked place's boundary is not this bbox", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({
      kind: "county",
      geoid: "06057",
      label: "Nevada",
      bbox: { minLon: -119.9, minLat: 39.4, maxLon: -119.6, maxLat: 39.7 },
    });
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "county", geoid: "06057" } })
    );
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ stateFips: null }));
  });

  it("passes null when the resolver is down, and for a metro area, which names no state", async () => {
    resolvePlaceBoundaryMock.mockRejectedValueOnce(new Error("tigerweb down"));
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "county", geoid: "06057" } })
    );
    expect(ingestMock).toHaveBeenLastCalledWith(expect.objectContaining({ stateFips: null }));

    resolvePlaceBoundaryMock.mockResolvedValueOnce({ kind: "metro", geoid: "40900", label: "Sacramento", bbox: BBOX });
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "metro", geoid: "40900" } })
    );
    expect(ingestMock).toHaveBeenLastCalledWith(expect.objectContaining({ stateFips: null }));
  });

  it("accepts town and tribal-area GEOIDs: a town keeps its state, a tribal area has none", async () => {
    resolvePlaceBoundaryMock.mockResolvedValueOnce({ kind: "cousub", geoid: "3203190000", label: "Town", bbox: BBOX });
    const town = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "cousub", geoid: "3203190000" } })
    );
    expect(town.status).not.toBe(400);
    expect(ingestMock).toHaveBeenLastCalledWith(expect.objectContaining({ stateFips: ["32"] }));

    resolvePlaceBoundaryMock.mockResolvedValueOnce({ kind: "aiannh", geoid: "2430R", label: "Navajo Nation", bbox: BBOX });
    const tribal = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "aiannh", geoid: "2430R" } })
    );
    expect(tribal.status).not.toBe(400);
    expect(ingestMock).toHaveBeenLastCalledWith(expect.objectContaining({ stateFips: null }));
  });

  it("refuses a GEOID that is not that kind's format", async () => {
    const response = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "cousub", geoid: "32031" } })
    );
    expect(response.status).toBe(400);
    expect(ingestMock).not.toHaveBeenCalled();
  });

  /** A tribal-area boundary as the resolver answers it, with the Census state list. */
  function tribalBoundary(geoid: string, states?: string[]) {
    return { kind: "aiannh", geoid, label: "A tribal area", bbox: BBOX, ...(states ? { tribalAreaStateFips: states } : {}) };
  }

  /** A project whose saved place is a tribal area. No saved column holds a state. */
  function tribalProject(ref: string) {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_source: "tigerweb",
        place_kind: "aiannh",
        place_ref: ref,
        place_country_code: "US",
        place_subdivision_code: null,
        place_min_lon: BBOX.minLon,
        place_min_lat: BBOX.minLat,
        place_max_lon: BBOX.maxLon,
        place_max_lat: BBOX.maxLat,
      },
      error: null,
    });
  }

  it("uses a picked tribal area's one Census state, and a different state for a different area", async () => {
    resolvePlaceBoundaryMock.mockResolvedValueOnce(tribalBoundary("1490R", ["06"]));
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "aiannh", geoid: "1490R" } })
    );
    expect(ingestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ stateFips: ["06"], tribalArea: { censusStateFips: ["06"] } })
    );

    resolvePlaceBoundaryMock.mockResolvedValueOnce(tribalBoundary("4690R", ["41"]));
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "aiannh", geoid: "4690R" } })
    );
    expect(ingestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ stateFips: ["41"], tribalArea: { censusStateFips: ["41"] } })
    );
  });

  it("passes every state of a several-state tribal area, never the first alone", async () => {
    resolvePlaceBoundaryMock.mockResolvedValueOnce(tribalBoundary("2430R", ["04", "35", "49"]));
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "aiannh", geoid: "2430R" } })
    );
    expect(ingestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ stateFips: ["04", "35", "49"], tribalArea: { censusStateFips: ["04", "35", "49"] } })
    );
  });

  it("asks the Census Bureau for a saved tribal area's states by its saved id", async () => {
    tribalProject("1490R");
    resolvePlaceBoundaryMock.mockResolvedValueOnce(tribalBoundary("1490R", ["06"]));
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(200);
    expect(resolvePlaceBoundaryMock).toHaveBeenCalledWith("aiannh", "1490R");
    expect(ingestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ stateFips: ["06"], tribalArea: { censusStateFips: ["06"] } })
    );
    expect(projectSelectMock.mock.calls[0][0]).toMatch(/place_source/);
    expect(projectSelectMock.mock.calls[0][0]).toMatch(/place_kind/);
    expect(projectSelectMock.mock.calls[0][0]).toMatch(/place_ref/);

    // A second saved area in another state gets that state, not the first one's.
    tribalProject("4690R");
    resolvePlaceBoundaryMock.mockResolvedValueOnce(tribalBoundary("4690R", ["41"]));
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID }));
    expect(ingestMock).toHaveBeenLastCalledWith(expect.objectContaining({ stateFips: ["41"] }));
  });

  it("keeps a saved tribal-area project working on the national file when the Census Bureau does not answer", async () => {
    tribalProject("1490R");
    resolvePlaceBoundaryMock.mockRejectedValueOnce(new Error("tigerweb down"));
    const res = await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID })
    );
    expect(res.status).toBe(200);
    expect(ingestMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ stateFips: null, tribalArea: { censusStateFips: null } })
    );
  });

  it("does not ask the Census Bureau about a project whose saved place is not a tribal area", async () => {
    projectIn("US", "NV");
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID }));
    expect(resolvePlaceBoundaryMock).not.toHaveBeenCalled();
    expect(ingestMock).toHaveBeenLastCalledWith(expect.objectContaining({ stateFips: ["32"], tribalArea: null }));
  });

  it("passes null when no place identity is supplied at all", async () => {
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025] }));
    expect(resolvePlaceBoundaryMock).not.toHaveBeenCalled();
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ stateFips: null }));
  });
});

describe("POST /api/safety/crashes/ingest passes the study area's boundary (KI-2026-11-02-021)", () => {
  // A square with the request bbox, so a drawn area matches its own rectangle.
  const SQUARE = {
    type: "Polygon",
    coordinates: [[[BBOX.minLon, BBOX.minLat], [BBOX.maxLon, BBOX.minLat], [BBOX.maxLon, BBOX.maxLat], [BBOX.minLon, BBOX.maxLat], [BBOX.minLon, BBOX.minLat]]],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });
    ingestMock.mockResolvedValue({ ingestId: "ingest-1", status: "ready", error: null, studyArea: null });
  });

  function project(fields: Record<string, unknown>) {
    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        place_country_code: "US",
        place_subdivision_code: "CA",
        place_min_lon: BBOX.minLon,
        place_min_lat: BBOX.minLat,
        place_max_lon: BBOX.maxLon,
        place_max_lat: BBOX.maxLat,
        ...fields,
      },
      error: null,
    });
  }

  it("reads the linked project's stored polygon and passes it as the boundary", async () => {
    project({ place_source: "tigerweb", place_geometry_geojson: SQUARE });
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID }));
    expect(projectSelectMock.mock.calls[0][0]).toMatch(/place_geometry_geojson/);
    expect(ingestMock).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: { geometry: SQUARE, source: "project_place" } })
    );
  });

  it("labels a project's drawn area as drawn, and ignores a boundary the client sent", async () => {
    project({ place_source: "drawn", place_geometry_geojson: SQUARE });
    const other = { ...SQUARE, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID, boundary: other }));
    expect(ingestMock).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: { geometry: SQUARE, source: "drawn_area" } })
    );
  });

  it("passes no boundary for a project with only a rectangle", async () => {
    project({ place_geometry_geojson: null });
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], projectId: PROJECT_ID }));
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ boundary: null }));
  });

  it("uses the resolver's polygon for a picked place, never the client's", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({ kind: "county", geoid: "06049", label: "Modoc", bbox: BBOX, geojson: SQUARE });
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "county", geoid: "06049" } })
    );
    expect(ingestMock).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: { geometry: SQUARE, source: "picked_place" } })
    );
  });

  it("passes no boundary when the picked place does not resolve to this bbox", async () => {
    resolvePlaceBoundaryMock.mockResolvedValue({
      kind: "county", geoid: "06049", label: "Modoc", geojson: SQUARE,
      bbox: { minLon: -119.9, minLat: 39.4, maxLon: -119.6, maxLat: 39.7 },
    });
    await POST(
      ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], place: { kind: "county", geoid: "06049" }, boundary: SQUARE })
    );
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ boundary: null }));
  });

  it("passes a drawn area's polygon when no project or place is named", async () => {
    await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], boundary: SQUARE }));
    expect(ingestMock).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: { geometry: SQUARE, source: "drawn_area" } })
    );
  });

  it("refuses a drawn polygon whose extent is not the request's bbox", async () => {
    const elsewhere = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
    const res = await POST(ingestRequest({ workspaceId: WORKSPACE_ID, bbox: BBOX, years: [2025], boundary: elsewhere }));
    expect(res.status).toBe(400);
    expect(ingestMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/safety/crashes project filter", () => {
  const crashQuery = (extra: string) =>
    new NextRequest(
      `http://localhost/api/safety/crashes?workspaceId=${WORKSPACE_ID}&minLon=-121.3&minLat=39.1&maxLon=-120&maxLat=39.6${extra}`
    );

  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });
  });

  it("400 when projectId is not a UUID", async () => {
    const res = await GET(crashQuery("&projectId=nope"));
    expect(res.status).toBe(400);
  });

  it("returns an honest empty collection when the project has no acquisitions", async () => {
    projectIngestListMock.mockResolvedValue({ data: [], error: null });
    const res = await GET(crashQuery(`&projectId=${PROJECT_ID}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.features).toEqual([]);
    expect(body.returnedCount).toBe(0);
    expect(body.matchedCount).toBe(0);
    expect(body.truncated).toBe(false);
  });

  it("500 when the project's acquisitions cannot be resolved", async () => {
    projectIngestListMock.mockResolvedValue({ data: null, error: { message: "boom" } });
    const res = await GET(crashQuery(`&projectId=${PROJECT_ID}`));
    expect(res.status).toBe(500);
  });

  it("pins rows and spatial screens to one exact acquisition", () => {
    const source = readFileSync("src/app/api/safety/crashes/route.ts", "utf8");
    expect(source).toContain('q = q.eq("ingest_id", activeIngestId)');
    expect(source).toContain('rpc("safety_ksi_concentrations_for_ingests"');
    expect(source).toContain("p_ingest_ids: [activeIngestId]");
  });
});

/**
 * THE FILTERS AS A PLANNER'S BROWSER ACTUALLY SENDS THEM.
 *
 * `one-crash-filter-definition.test.ts` proves the two interpreters agree; this
 * proves the route is wired to one of them. The parameter names come from the
 * facet registry, so `mode` (a single-choice enum over two of the three
 * involvement flags) is gone and `involvement` (a multi-select over all three,
 * motorcyclists included) has taken its place.
 */
describe("GET /api/safety/crashes facet parameters", () => {
  const crashQuery = (extra: string) =>
    new NextRequest(
      `http://localhost/api/safety/crashes?workspaceId=${WORKSPACE_ID}&minLon=-121.3&minLat=39.1&maxLon=-120&maxLat=39.6${extra}`
    );

  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });
  });

  it("400s on a severity outside the vocabulary instead of silently unfiltering", async () => {
    // Quietly dropping an unrecognised filter is how a planner reads a total for
    // a population they never asked for.
    expect((await GET(crashQuery("&severity=fatal,catastrophic"))).status).toBe(400);
  });

  it("400s on an involvement value outside the vocabulary", async () => {
    expect((await GET(crashQuery("&involvement=scooterist"))).status).toBe(400);
  });

  it("accepts the neutral dimensions the vocabulary declares", async () => {
    for (const query of [
      "&severity=fatal,unknown",
      "&lighting=dark_unlighted",
      "&weather=rain,fog",
      "&collision_type=vehicle_pedestrian",
      "&involvement=pedestrian,bicyclist,motorcyclist",
    ]) {
      const res = await GET(crashQuery(query));
      expect(res.status, `${query} was rejected`).not.toBe(400);
    }
  });
});
