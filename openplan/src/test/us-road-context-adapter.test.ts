import { describe, expect, it, vi } from "vitest";

import {
  loadUsTigerRoadContext,
  loadUsTigerRoadLinesNearCrashes,
  ROAD_LINE_QUERY_LOCATION_LIMIT,
  roadContextForFrozenPacket,
} from "@/lib/safety/us-road-context-adapter";

function response(body: unknown, ok = true) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 503 }));
}

describe("US TIGER/Line road-context adapter", () => {
  it("keeps source, published vintage, name, and geometry together", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("?f=pjson")) return response({ description: "Local roads; January 1, 2025" });
      return response({
        type: "FeatureCollection",
        features: [{
          type: "Feature",
          properties: { NAME: "Broadway", OID: "road-1" },
          geometry: { type: "LineString", coordinates: [[-121.5, 38.5], [-121.49, 38.51]] },
        }],
      });
    });

    const result = await loadUsTigerRoadContext([{ longitude: -121.5, latitude: 38.5 }], fetcher);
    expect(result.sourceVintage).toBe("2025-01-01");
    expect(result.roads[0]).toMatchObject({
      name: "Broadway",
      sourceId: "us-census-tiger-line-cache",
      sourceLabel: "U.S. Census TIGER/Line roads",
      vintage: "2025-01-01",
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("does not freeze a partial concentration response for a later network", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("?f=pjson")) return response({ description: "Roads as of January 1, 2025" });
      if (url.includes("/1/query")) return response({ error: "busy" }, false);
      return response({ features: [{
        properties: { NAME: "Road", OID: 1 },
        geometry: { type: "LineString", coordinates: [[-121.5, 38.5], [-121.49, 38.51]] },
      }] });
    });
    const load = await loadUsTigerRoadContext([{ longitude: -121.5, latitude: 38.5 }], fetcher);
    expect(load.roads).toEqual([]);
    expect(load.coverageLimit).toContain("could not be read");
  });

  it("fails closed when the source has no readable vintage", async () => {
    const fetcher = vi.fn(() => response({ description: "Current roads" }));
    const result = await loadUsTigerRoadContext([{ longitude: -121.5, latitude: 38.5 }], fetcher);
    expect(result.roads).toEqual([]);
    expect(result.sourceVintage).toBeNull();
    expect(result.coverageLimit).toContain("could not be read");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not request a source when no valid concentration exists", async () => {
    const fetcher = vi.fn();
    const result = await loadUsTigerRoadContext([{ longitude: Number.NaN, latitude: 38.5 }], fetcher);
    expect(result.roads).toEqual([]);
    expect(result.coverageLimit).toContain("No KSI concentration coordinates");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps road geometry out of a packet when its project cache write fails", () => {
    const road = {
      id: "road-1",
      name: "Broadway",
      geometry: {
        type: "LineString" as const,
        coordinates: [[-121.5, 38.5], [-121.49, 38.51]] as [number, number][],
      },
      sourceId: "us-census-tiger-line-cache" as const,
      sourceLabel: "U.S. Census TIGER/Line roads",
      vintage: "2025-01-01",
    };

    expect(roadContextForFrozenPacket([road], null)).toEqual([road]);
    expect(roadContextForFrozenPacket([road], { message: "cache unavailable" })).toEqual([]);
  });
});

/**
 * Road lines for the high-injury network, read near each ranked crash. All or
 * nothing: a missing line would leave a crash unplaced, and the list would say
 * no road was near it. Blind category: the live service's own record limit
 * and response wording.
 */
describe("US TIGER/Line road lines near crashes", () => {
  const road = (name: string, oid: string, lon: number, lat: number) => ({
    type: "Feature",
    properties: { NAME: name, OID: oid },
    geometry: { type: "LineString", coordinates: [[lon - 0.005, lat], [lon + 0.005, lat]] },
  });

  it("merges nearby crashes into one query box and keeps every named line", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("?f=pjson")) return response({ description: "Roads as of January 1, 2025" });
      return response({ type: "FeatureCollection", features: url.includes("/0/query") ? [road("County Road 12", "a", -114.5, 37.6)] : [] });
    });
    const result = await loadUsTigerRoadLinesNearCrashes(
      [{ longitude: -114.5, latitude: 37.6 }, { longitude: -114.5004, latitude: 37.6003 }, { longitude: Number.NaN, latitude: 1 }],
      fetcher,
    );
    expect(result).toMatchObject({ status: "read", sourceVintage: "2025-01-01" });
    expect(result.status === "read" && result.roads.map((line) => line.name)).toEqual(["County Road 12"]);
    // One metadata read, then three road layers for the one shared box.
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("asks nothing when there are more crash locations than one pass reads", async () => {
    const fetcher = vi.fn();
    const points = Array.from({ length: ROAD_LINE_QUERY_LOCATION_LIMIT + 1 }, (_, index) => ({ longitude: -110 + index * 0.1, latitude: 40 }));
    expect(await loadUsTigerRoadLinesNearCrashes(points, fetcher)).toEqual({ status: "too_many_locations", locations: ROAD_LINE_QUERY_LOCATION_LIMIT + 1 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("fails the whole load when one layer query fails", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("?f=pjson")) return response({ description: "Roads as of January 1, 2025" });
      if (url.includes("/1/query")) return response({ error: "busy" }, false);
      return response({ type: "FeatureCollection", features: [road("County Road 12", "a", -114.5, 37.6)] });
    });
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -114.5, latitude: 37.6 }], fetcher)).toEqual({ status: "failed" });
  });

  it("follows short transfer-limited pages in stable order", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.searchParams.has("f") && url.pathname.endsWith("/2")) return response({ description: "Roads as of January 1, 2025" });
      if (!url.pathname.endsWith("/0/query")) return response({ features: [] });
      const offset = Number(url.searchParams.get("resultOffset"));
      return response({ exceededTransferLimit: !offset, features: [road("Road " + offset, String(offset), -114, 37)] });
    });
    const load = await loadUsTigerRoadLinesNearCrashes([{ longitude: -114, latitude: 37 }], fetcher);
    expect(load.status === "read" && load.roads.map((line) => line.name)).toEqual(["Road 0", "Road 1"]);
    expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).searchParams.get("orderByFields") === "OBJECTID")).toBe(true);
  });

  it("refuses an answer that may have been cut short at the record limit", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("?f=pjson")) return response({ description: "Roads as of January 1, 2025" });
      const limit = Number(new URL(url).searchParams.get("resultRecordCount"));
      return response({ type: "FeatureCollection", features: Array.from({ length: limit }, (_, index) => road(`Street ${index}`, String(index), -114.5, 37.6)) });
    });
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -114.5, latitude: 37.6 }], fetcher)).toEqual({ status: "too_many_lines" });
  });
});
