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
  return payload.features.flatMap((feature) => {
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
      feature.properties?.OID ?? feature.properties?.OBJECTID,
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

function queryUrl(longitude: number, latitude: number, layerId: number): URL {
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
    resultRecordCount: String(PAGE_SIZE),
    f: "geojson",
  }).toString();
  return url;
}

/**
 * Named roads come only from the official US Census service, with its
 * published vintage. Next's fetch cache keeps each answer for 30 days. A
 * failed or undated source gives no road identity, never a guess.
 */
// One pass is at most 12 seconds and 42 requests, three at a time.
export const ROAD_LINE_QUERY_LOCATION_LIMIT = 256;
const MAX_REQUESTS = 42;
const PAGE_SIZE = 500;
const MAX_LINES = 10_000;
const PASS_MILLISECONDS = 12_000;

/**
 * `cells` are the boxes answered in full, so their surroundings never need
 * asking again. `pending` counts the boxes this pass did not finish.
 */
export type UsRoadLinesNearCrashes =
  | { status: "read"; roads: SafetyRoadContextFeature[]; sourceVintage: string; cells: RoadLookupCell[]; pending: number }
  | { status: "failed" };

export type RoadLookupCell = { key: string; longitude: number; latitude: number };
type Cell = RoadLookupCell;

/** The lookup box a point falls in. Each box reaches at least 0.0015 degrees past any point in it. */
export function roadLookupCell(point: { longitude: number; latitude: number }): Cell | null {
  if (!Number.isFinite(point.longitude) || !Number.isFinite(point.latitude)) return null;
  const column = Math.round(point.longitude / POINT_BUFFER_DEGREES);
  const row = Math.round(point.latitude / POINT_BUFFER_DEGREES);
  return { key: `${column}:${row}`, longitude: column * POINT_BUFFER_DEGREES, latitude: row * POINT_BUFFER_DEGREES };
}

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

/**
 * Named roads near the points, asked in the order given, so put the places
 * that matter most first. Boxes are answered a group at a time. A group counts
 * only when every layer and page of it was read, so a slow or failing service
 * leaves fewer boxes answered, never a box with roads missing.
 */
export async function loadUsTigerRoadLinesNearCrashes(
  points: readonly { longitude: number; latitude: number }[],
  fetcher: FetchLike = fetch,
  passMilliseconds: number = PASS_MILLISECONDS,
): Promise<UsRoadLinesNearCrashes> {
  const cells = Array.from(new Map(
    points.flatMap((point) => {
      const cell = roadLookupCell(point);
      return cell ? [[cell.key, cell] as const] : [];
    }),
  ).values());
  if (cells.length === 0) return { status: "failed" };

  const deadline = AbortSignal.timeout(passMilliseconds);
  const stop = new AbortController();
  const options = () => {
    const init = fetchOptions();
    return { ...init, signal: AbortSignal.any([deadline, stop.signal, init.signal!]) };
  };
  let requests = 0;
  /** One layer of one group, every page, or null when any part is missing. */
  const readLayer = async (group: Cell[], layerId: number, vintage: string) => {
    const lines: SafetyRoadContextFeature[] = [];
    const seen = new Set<unknown>();
    const ask = async (edit: (params: URLSearchParams) => void) => {
      if (++requests > MAX_REQUESTS) return null;
      const url = queryUrl(group[0].longitude, group[0].latitude, layerId);
      url.searchParams.set("orderByFields", "OBJECTID");
      edit(url.searchParams);
      const init: RequestInit = options();
      if (group.length > 1) {
        url.searchParams.set("geometryType", "esriGeometryPolygon");
        url.searchParams.set("geometry", JSON.stringify({ rings: group.map(ring) }));
        init.method = "POST";
        init.body = new URLSearchParams(url.search);
        url.search = "";
      }
      const response = await fetcher(url, init);
      return response.ok ? await response.json() as TigerGeoJsonResponse & { count?: unknown } : null;
    };
    for (let pages = 1; ; pages += 1) {
      const payload = await ask((params) => params.set("resultOffset", String(seen.size)));
      const page = payload?.features;
      if (!payload || payload.error || !Array.isArray(page)) return null;
      const more = payload.exceededTransferLimit || payload.properties?.exceededTransferLimit;
      if (!page.length && more) return null;
      for (const feature of page) {
        const id = feature.properties?.OID ?? feature.properties?.OBJECTID;
        if (id == null || seen.has(id)) return null;
        seen.add(id);
      }
      lines.push(...roadFeatures(payload, layerId, vintage));
      if (more || page.length >= PAGE_SIZE) continue;
      if (pages === 1) return lines;
      // The service does not return pages in one order, so pages alone cannot
      // show that nothing was skipped. Its own count has to agree.
      const total = await ask((params) => {
        for (const name of ["orderByFields", "outFields", "outSR", "resultRecordCount"]) params.delete(name);
        params.set("returnGeometry", "false");
        params.set("returnCountOnly", "true");
        params.set("f", "json");
      });
      return total?.count === seen.size ? lines : null;
    }
  };

  try {
    const metadataResponse = await fetcher(`${TIGERWEB_ROOT}/2?f=pjson`, options());
    if (!metadataResponse.ok) return { status: "failed" };
    const vintage = readVintage(await metadataResponse.json());
    if (!vintage) return { status: "failed" };

    const roads = new Map<string, SafetyRoadContextFeature>();
    const answered: Cell[] = [];
    for (const group of groupCells(cells.slice(0, ROAD_LINE_QUERY_LOCATION_LIMIT))) {
      const layers = await Promise.all(ROAD_LAYER_IDS.map((layerId) => readLayer(group, layerId, vintage).catch(() => null)));
      if (layers.includes(null)) break;
      const lines = layers.flatMap((layer) => layer ?? []);
      if (new Set([...roads.keys(), ...lines.map((line) => line.id)]).size > MAX_LINES) break;
      for (const line of lines) roads.set(line.id, line);
      answered.push(...group);
    }
    if (!answered.length) return { status: "failed" };
    return { status: "read", roads: [...roads.values()], sourceVintage: vintage, cells: answered, pending: cells.length - answered.length };
  } catch {
    return { status: "failed" };
  } finally {
    stop.abort();
  }
}
