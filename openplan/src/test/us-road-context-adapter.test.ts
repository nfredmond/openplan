import { describe, expect, it, vi } from "vitest";

import {
  loadUsTigerRoadLinesNearCrashes,
  ROAD_LINE_QUERY_LOCATION_LIMIT,
  roadLookupCell,
} from "@/lib/safety/us-road-context-adapter";

function response(body: unknown, ok = true) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 503 }));
}

/** The form a request carries, whether it went by GET or by POST. */
function form(input: string | URL | Request, init?: RequestInit) {
  return init?.body ? new URLSearchParams(String(init.body)) : new URL(String(input)).searchParams;
}

const isMetadata = (input: string | URL | Request) => String(input).includes("?f=pjson");
const metadata = () => response({ description: "Local roads; January 1, 2025" });

/**
 * Road lines for names and for the high-injury network, read in boxes around
 * the points asked about. A box counts only when every layer and page of its
 * group was read: a missing line would leave a crash unplaced, and the list
 * would say no road was near it. Blind category: the live service itself. Its
 * batched request, paging, count and vintage wording were checked by hand
 * against the public service on December 28, 2026; these fakes follow what it
 * answered, including pages that do not come back in one order.
 */
describe("US TIGER/Line road lines near crashes", () => {
  const road = (name: string, oid: string, lon: number, lat: number) => ({
    type: "Feature",
    properties: { NAME: name, OID: oid },
    geometry: { type: "LineString", coordinates: [[lon - 0.005, lat], [lon + 0.005, lat]] },
  });

  it("keeps source, published vintage, name, and geometry together", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => isMetadata(input)
      ? metadata()
      : response({ type: "FeatureCollection", features: [road("Broadway", "road-1", -121.5, 38.5)] }));
    const result = await loadUsTigerRoadLinesNearCrashes([{ longitude: -121.5, latitude: 38.5 }], fetcher);
    expect(result).toMatchObject({ status: "read", sourceVintage: "2025-01-01", pending: 0 });
    expect(result.status === "read" && result.roads[0]).toMatchObject({
      name: "Broadway",
      sourceId: "us-census-tiger-line-cache",
      sourceLabel: "U.S. Census TIGER/Line roads",
      vintage: "2025-01-01",
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("fails closed when the source has no readable vintage", async () => {
    const fetcher = vi.fn(() => response({ description: "Current roads" }));
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -121.5, latitude: 38.5 }], fetcher)).toEqual({ status: "failed" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not request a source when no point is usable", async () => {
    const fetcher = vi.fn();
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: Number.NaN, latitude: 38.5 }], fetcher)).toEqual({ status: "failed" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("merges nearby crashes into one query box and keeps every named line", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      const url = String(input);
      if (isMetadata(input)) return metadata();
      return response({ type: "FeatureCollection", features: url.includes("/0/query") ? [road("County Road 12", "a", -114.5, 37.6)] : [] });
    });
    const result = await loadUsTigerRoadLinesNearCrashes(
      [{ longitude: -114.5, latitude: 37.6 }, { longitude: -114.5004, latitude: 37.6003 }, { longitude: Number.NaN, latitude: 1 }],
      fetcher,
    );
    expect(result).toMatchObject({ status: "read", sourceVintage: "2025-01-01", pending: 0 });
    expect(result.status === "read" && result.roads.map((line) => line.name)).toEqual(["County Road 12"]);
    expect(result.status === "read" && result.cells.map((cell) => cell.key)).toEqual([roadLookupCell({ longitude: -114.5, latitude: 37.6 })?.key]);
    // One metadata read, then three road layers for the one shared box.
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("asks about the first boxes and reports the rest when there are more than one pass reads", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => isMetadata(input) ? metadata() : response({ features: [] }));
    const points = Array.from({ length: ROAD_LINE_QUERY_LOCATION_LIMIT + 5 }, (_, index) => ({ longitude: -110 + index * 0.1, latitude: 40 }));
    const load = await loadUsTigerRoadLinesNearCrashes(points, fetcher);
    expect(load).toMatchObject({ status: "read", pending: 5 });
    // In the order given: the first boxes are the ones answered.
    expect(load.status === "read" && load.cells.map((cell) => cell.key)).toEqual(
      points.slice(0, ROAD_LINE_QUERY_LOCATION_LIMIT).map((point) => roadLookupCell(point)?.key),
    );
  });

  it("answers nothing when a layer of the only group fails", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      if (isMetadata(input)) return metadata();
      if (String(input).includes("/1/query")) return response({ error: "busy" }, false);
      return response({ type: "FeatureCollection", features: [road("County Road 12", "a", -114.5, 37.6)] });
    });
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -114.5, latitude: 37.6 }], fetcher)).toEqual({ status: "failed" });
  });

  it("keeps the groups it finished when a later group fails", async () => {
    // Two touching boxes cannot share a request, so they are two groups.
    const points = [{ longitude: -114.5, latitude: 37.6 }, { longitude: -114.503, latitude: 37.6 }];
    let roadRequests = 0;
    const fetcher = vi.fn((input: string | URL | Request) => {
      if (isMetadata(input)) return metadata();
      roadRequests += 1;
      if (roadRequests > 3) return response({ error: "busy" }, false);
      return response({ features: String(input).includes("/0/query") ? [road("First Road", "a", -114.5, 37.6)] : [] });
    });
    const load = await loadUsTigerRoadLinesNearCrashes(points, fetcher);
    expect(load).toMatchObject({ status: "read", pending: 1 });
    expect(load.status === "read" && load.cells.map((cell) => cell.key)).toEqual([roadLookupCell(points[0])?.key]);
    expect(load.status === "read" && load.roads.map((line) => line.name)).toEqual(["First Road"]);
  });

  /** Two pages on the first layer, and the service's own count of them. */
  function paged(count: number) {
    return vi.fn((input: string | URL | Request, init?: RequestInit) => {
      if (isMetadata(input)) return metadata();
      if (!new URL(String(input)).pathname.endsWith("/0/query")) return response({ features: [] });
      const params = form(input, init);
      if (params.get("returnCountOnly") === "true") return response({ count });
      const offset = Number(params.get("resultOffset"));
      return response({ exceededTransferLimit: !offset, features: [road("Road " + offset, String(offset), -114, 37)] });
    });
  }

  it("follows transfer-limited pages and checks them against the service's count", async () => {
    const fetcher = paged(2);
    const load = await loadUsTigerRoadLinesNearCrashes([{ longitude: -114, latitude: 37 }], fetcher);
    expect(load.status === "read" && load.roads.map((line) => line.name)).toEqual(["Road 0", "Road 1"]);
    expect(fetcher.mock.calls.some(([url]) => new URL(String(url)).searchParams.get("orderByFields") === "OBJECTID")).toBe(true);
  });

  it("refuses pages that do not add up to the service's count", async () => {
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -114, latitude: 37 }], paged(3))).toEqual({ status: "failed" });
  });

  it("refuses an answer that repeats a line on the next page", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => {
      if (isMetadata(input)) return metadata();
      const limit = Number(new URL(String(input)).searchParams.get("resultRecordCount"));
      return response({ type: "FeatureCollection", features: Array.from({ length: limit }, (_, index) => road(`Street ${index}`, String(index), -114.5, 37.6)) });
    });
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -114.5, latitude: 37.6 }], fetcher)).toEqual({ status: "failed" });
  });

  it("sends many boxes as one polygon request with disjoint rings", async () => {
    const fetcher = vi.fn((input: string | URL | Request) => isMetadata(input) ? metadata() : response({ features: [] }));
    const points = Array.from({ length: 64 }, (_, index) => ({ longitude: -110 + index * 0.1, latitude: 40 }));
    await loadUsTigerRoadLinesNearCrashes(points, fetcher);
    // One metadata read and one request per layer for all 64 boxes.
    expect(fetcher).toHaveBeenCalledTimes(4);
    const [, init] = fetcher.mock.calls[1] as unknown as [URL, RequestInit];
    const params = new URLSearchParams(String(init.body));
    expect(init.method).toBe("POST");
    expect(params.get("geometryType")).toBe("esriGeometryPolygon");
    expect(JSON.parse(params.get("geometry") ?? "{}").rings).toHaveLength(64);
  });

  it("gives up at its time budget when the service does not answer", async () => {
    const fetcher = vi.fn((input: string | URL | Request, init?: RequestInit) => isMetadata(input)
      ? metadata()
      : new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    const started = Date.now();
    expect(await loadUsTigerRoadLinesNearCrashes([{ longitude: -114.5, latitude: 37.6 }], fetcher, 40)).toEqual({ status: "failed" });
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
