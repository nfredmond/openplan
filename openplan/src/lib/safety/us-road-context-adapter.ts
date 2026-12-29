import { isCorridorLineGeoJson } from "@/lib/cartographic/corridor-line-geojson";
import type { SafetyRoadContextFeature } from "@/lib/safety/road-context";

const TIGERWEB_ROOT =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation_LargeScale/MapServer";
const ROAD_LAYER_IDS = [0, 1, 2] as const;
const CACHE_SECONDS = 30 * 24 * 60 * 60;
const POINT_BUFFER_DEGREES = 0.003;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type TigerGeoJsonFeature = {
  geometry?: unknown;
  properties?: { NAME?: unknown; OID?: unknown; OBJECTID?: unknown };
};

type TigerGeoJsonResponse = {
  features?: TigerGeoJsonFeature[];
  exceededTransferLimit?: boolean;
  properties?: { exceededTransferLimit?: boolean };
  error?: { message?: unknown };
};

export type UsRoadContextLoad = {
  roads: SafetyRoadContextFeature[];
  coverageLimit: string;
  sourceVintage: string | null;
};

/** A downstream packet may use source roads only after its project cache write succeeds. */
export function roadContextForFrozenPacket(
  roads: SafetyRoadContextFeature[],
  cacheError: unknown,
): SafetyRoadContextFeature[] {
  return cacheError ? [] : roads;
}

function fetchOptions(): RequestInit & { next: { revalidate: number } } {
  return {
    signal: AbortSignal.timeout(8_000),
    next: { revalidate: CACHE_SECONDS },
  };
}

function readVintage(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const description = (metadata as { description?: unknown }).description;
  if (typeof description !== "string") return null;
  const match = description.match(/([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})/);
  if (!match) return null;
  const stamp = new Date(`${match[1]} ${match[2]}, ${match[3]} UTC`);
  return Number.isNaN(stamp.getTime()) ? null : stamp.toISOString().slice(0, 10);
}

function roadFeatures(
  payload: TigerGeoJsonResponse,
  layerId: number,
  vintage: string,
): SafetyRoadContextFeature[] {
  if (payload.error || !Array.isArray(payload.features)) return [];
  return payload.features.flatMap((feature, featureIndex) => {
    const name = typeof feature.properties?.NAME === "string"
      ? feature.properties.NAME.trim()
      : "";
    if (!name) return [];
    const geometries = feature.geometry && typeof feature.geometry === "object"
      && (feature.geometry as { type?: unknown }).type === "MultiLineString"
      && Array.isArray((feature.geometry as { coordinates?: unknown }).coordinates)
        ? ((feature.geometry as { coordinates: unknown[] }).coordinates).map((coordinates) => ({
            type: "LineString" as const,
            coordinates,
          }))
        : [feature.geometry];
    const sourceFeatureId = String(
      feature.properties?.OID ?? feature.properties?.OBJECTID ?? featureIndex,
    );
    return geometries.flatMap((geometry, partIndex) => {
      if (!isCorridorLineGeoJson(geometry)) return [];
      return [{
        id: `tiger-${layerId}-${sourceFeatureId}-${partIndex}`,
        name,
        geometry,
        sourceId: "us-census-tiger-line-cache" as const,
        sourceLabel: "U.S. Census TIGER/Line roads",
        vintage,
      }];
    });
  });
}

function queryUrl(longitude: number, latitude: number, layerId: number, recordCount = 25): URL {
  const url = new URL(`${TIGERWEB_ROOT}/${layerId}/query`);
  const envelope = [
    longitude - POINT_BUFFER_DEGREES,
    latitude - POINT_BUFFER_DEGREES,
    longitude + POINT_BUFFER_DEGREES,
    latitude + POINT_BUFFER_DEGREES,
  ];
  url.search = new URLSearchParams({
    where: "NAME IS NOT NULL",
    geometry: envelope.join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "NAME,OID,OBJECTID",
    returnGeometry: "true",
    outSR: "4326",
    resultRecordCount: String(recordCount),
    f: "geojson",
  }).toString();
  return url;
}

/**
 * Load named roads only from the official US Census service, with its published
 * vintage. Next's fetch cache retains each small source response for 30 days;
 * a failed or undated source produces no road identity rather than a guess.
 */
export async function loadUsTigerRoadContext(
  points: readonly { longitude: number; latitude: number }[],
  fetcher: FetchLike = fetch,
): Promise<UsRoadContextLoad> {
  const usablePoints = Array.from(new Map(
    points
      .filter((point) => Number.isFinite(point.longitude) && Number.isFinite(point.latitude))
      .map((point) => [`${point.longitude.toFixed(5)},${point.latitude.toFixed(5)}`, point]),
  ).values()).slice(0, 10);
  if (usablePoints.length === 0) {
    return {
      roads: [],
      coverageLimit: "No KSI concentration coordinates were available for a road match.",
      sourceVintage: null,
    };
  }

  try {
    const metadataResponse = await fetcher(`${TIGERWEB_ROOT}/2?f=pjson`, fetchOptions());
    if (!metadataResponse.ok) throw new Error("TIGERweb metadata did not answer");
    const vintage = readVintage(await metadataResponse.json());
    if (!vintage) throw new Error("TIGERweb did not publish a readable vintage");

    const requests = usablePoints.flatMap((point) =>
      ROAD_LAYER_IDS.map(async (layerId) => {
        const response = await fetcher(queryUrl(point.longitude, point.latitude, layerId), fetchOptions());
        if (!response.ok) return [];
        return roadFeatures(await response.json() as TigerGeoJsonResponse, layerId, vintage);
      })
    );
    const roads = (await Promise.all(requests)).flat();
    const deduped = Array.from(new Map(roads.map((road) => [road.id, road])).values());
    return {
      roads: deduped,
      coverageLimit: deduped.length > 0
        ? "Road names are nearest-line matches within 150 meters against cached U.S. Census TIGER/Line road responses. Unnamed roads and roads outside the queried concentration buffers are excluded."
        : "The U.S. Census TIGER/Line road service answered, but returned no named road geometry near these KSI concentrations. Coordinates remain the source location.",
      sourceVintage: vintage,
    };
  } catch {
    return {
      roads: [],
      coverageLimit: "U.S. Census TIGER/Line road context could not be read. Coordinates remain the source location; no road name was inferred.",
      sourceVintage: null,
    };
  }
}

// One pass is at most 12 seconds, 42 layer requests and three at a time.
export const ROAD_LINE_QUERY_LOCATION_LIMIT = 512;
const MAX_REQUESTS = 42;
const PAGE_SIZE = 500;
const MAX_LINES = 10_000;

export type UsRoadLinesNearCrashes =
  | { status: "read"; roads: SafetyRoadContextFeature[]; sourceVintage: string }
  | { status: "too_many_locations"; locations: number }
  | { status: "too_many_lines" }
  | { status: "failed" };

type Cell = { longitude: number; latitude: number };

/** Disjoint clockwise outer rings. Touching boxes go in separate requests. */
function groupCells(cells: Cell[]) {
  const groups: Cell[][] = [];
  for (const cell of cells) {
    const group = groups.find((batch) => batch.length < 64 && batch.every((other) =>
      Math.max(Math.abs(other.longitude - cell.longitude), Math.abs(other.latitude - cell.latitude)) > 2.01 * POINT_BUFFER_DEGREES));
    if (group) group.push(cell);
    else groups.push([cell]);
  }
  return groups;
}

function ring({ longitude: x, latitude: y }: Cell) {
  const d = POINT_BUFFER_DEGREES;
  return [[x-d, y-d], [x-d, y+d], [x+d, y+d], [x+d, y-d], [x-d, y-d]];
}

/** Page every layer or discard the entire answer. Never rank a truncated page. */
export async function loadUsTigerRoadLinesNearCrashes(
  points: readonly { longitude: number; latitude: number }[],
  fetcher: FetchLike = fetch,
): Promise<UsRoadLinesNearCrashes> {
  const cells = Array.from(new Map(
    points
      .filter((point) => Number.isFinite(point.longitude) && Number.isFinite(point.latitude))
      .map((point) => {
        const column = Math.round(point.longitude / POINT_BUFFER_DEGREES);
        const row = Math.round(point.latitude / POINT_BUFFER_DEGREES);
        return [`${column}:${row}`, { longitude: column * POINT_BUFFER_DEGREES, latitude: row * POINT_BUFFER_DEGREES }] as const;
      }),
  ).values());
  if (cells.length === 0) return { status: "failed" };
  if (cells.length > ROAD_LINE_QUERY_LOCATION_LIMIT) return { status: "too_many_locations", locations: cells.length };

  const groups = groupCells(cells);
  if (groups.length * ROAD_LAYER_IDS.length > MAX_REQUESTS) return { status: "too_many_locations", locations: cells.length };
  const deadline = AbortSignal.timeout(12_000);
  const stop = new AbortController();
  const options = () => {
    const init = fetchOptions();
    return { ...init, signal: AbortSignal.any([deadline, stop.signal, init.signal!]) };
  };
  try {
    const metadataResponse = await fetcher(`${TIGERWEB_ROOT}/2?f=pjson`, options());
    if (!metadataResponse.ok) return { status: "failed" };
    const vintage = readVintage(await metadataResponse.json());
    if (!vintage) return { status: "failed" };

    let requests = 0;
    const roads = new Map<string, SafetyRoadContextFeature>();
    for (const group of groups) {
      const answers = await Promise.all(ROAD_LAYER_IDS.map(async (layerId) => {
        let offset = 0;
        while (!deadline.aborted && !stop.signal.aborted) {
          if (++requests > MAX_REQUESTS) return "too_many_lines";
          const url = queryUrl(group[0].longitude, group[0].latitude, layerId, PAGE_SIZE);
          url.searchParams.set("orderByFields", "OBJECTID");
          url.searchParams.set("resultOffset", String(offset));
          const init: RequestInit = options();
          if (group.length > 1) {
            url.searchParams.set("geometryType", "esriGeometryPolygon");
            url.searchParams.set("geometry", JSON.stringify({ rings: group.map(ring) }));
            init.method = "POST";
            init.body = new URLSearchParams(url.search);
            url.search = "";
          }
          const response = await fetcher(url, init);
          if (!response.ok) return "failed";
          const payload = await response.json() as TigerGeoJsonResponse;
          const page = payload.features;
          if (payload.error || !Array.isArray(page)) return "failed";
          const more = payload.exceededTransferLimit || payload.properties?.exceededTransferLimit;
          if (!page.length) return more ? "failed" : "read";
          if (page.some((feature) => (feature.properties?.OID ?? feature.properties?.OBJECTID) == null)) return "failed";
          const lines = roadFeatures(payload, layerId, vintage);
          const before = roads.size;
          for (const road of lines) roads.set(road.id, road);
          if (roads.size > MAX_LINES || (offset && lines.length && before === roads.size)) return "too_many_lines";
          if (!more && page.length < PAGE_SIZE) return "read";
          offset += page.length;
        }
        return "failed";
      }));
      if (answers.includes("failed")) return { status: "failed" };
      if (answers.includes("too_many_lines")) return { status: "too_many_lines" };
    }
    return { status: "read", roads: [...roads.values()], sourceVintage: vintage };
  } catch {
    return { status: "failed" };
  } finally {
    stop.abort();
  }
}
