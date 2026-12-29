import { createHash } from "node:crypto";
import { isCorridorLineGeoJson } from "@/lib/cartographic/corridor-line-geojson";
import { cutLineIntoPieces, HIGH_INJURY_NETWORK_PIECE_METERS } from "@/lib/safety/high-injury-network";
import { lineTouchesRoadCell, roadCellRings, roadCellsMeet } from "@/lib/safety/road-cell-grid";

const TIGERWEB_ROOT =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation_LargeScale/MapServer";
/** Primary, secondary and local roads. */
const ROAD_LAYER_IDS = [0, 1, 2] as const;
export const US_ROAD_SOURCE_ID = "us-census-tiger-line-cache";

/** One pass: 12 seconds and this many requests, three at a time. */
const PASS_MILLISECONDS = 12_000;
/** The share of a pass for everything but the closing edition read, which keeps the rest. */
const READING_SHARE = 0.75;
const MAX_REQUESTS = 40;
const REQUEST_MILLISECONDS = 5_000;
const GROUP_CELLS = 64;
/** A group with more roads than this is asked again in halves. */
const GROUP_ROADS = 4_000;
const PAGE_ROADS = 1_000;
/** Cells considered in one pass. More than one pass can answer. */
const PASS_CELLS = 1_024;
/** After this many groups in a row fail, the service is left alone. */
const FAILURES_IN_A_ROW = 4;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type Position = [number, number];

/** A half-mile piece of one named road, as stored. `id` is its segment id. */
export type UsRoadPiece = { id: string; name: string; meters: number; line: Position[] };

export type UsRoadLookup = {
  /** The Census edition every cell below was read from, as a date. */
  vintage: string;
  /** Cells answered in full. A cell that failed or was cut short is not here. */
  cells: Map<number, { roads: UsRoadPiece[]; confirmedCount: number }>;
};

function readVintage(metadata: unknown): string | null {
  const description = (metadata as { description?: unknown } | null)?.description;
  if (typeof description !== "string") return null;
  const match = description.match(/([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})/);
  if (!match) return null;
  const stamp = new Date(`${match[1]} ${match[2]}, ${match[3]} UTC`);
  return Number.isNaN(stamp.getTime()) ? null : stamp.toISOString().slice(0, 10);
}

/**
 * One road line as half-mile pieces. The id holds a hash of the edition, the
 * name and every vertex, so two lines share an id only when they are the same
 * line. Census feature numbers are not used: an edition can reassign them.
 */
function piecesOf(name: string, coordinates: readonly Position[], vintage: string): UsRoadPiece[] {
  const round = ([longitude, latitude]: Position): Position => [Number(longitude.toFixed(6)), Number(latitude.toFixed(6))];
  const line = coordinates.map(round);
  const key = createHash("sha256").update(JSON.stringify([US_ROAD_SOURCE_ID, vintage, name, line])).digest("hex").slice(0, 16);
  return cutLineIntoPieces(line, HIGH_INJURY_NETWORK_PIECE_METERS).map((piece, index) => ({
    id: `road:${key}:${index}`,
    name,
    meters: Number(piece.lengthMeters.toFixed(2)),
    line: piece.coordinates.map(round),
  }));
}

/** The pieces of one Census feature, none when it has no name, or a throw when its line cannot be read. */
function featurePieces(feature: { geometry?: unknown; properties?: { NAME?: unknown } | null }, vintage: string): UsRoadPiece[] {
  const name = typeof feature.properties?.NAME === "string" ? feature.properties.NAME.trim() : "";
  if (!name) return [];
  const geometry = feature.geometry as { type?: unknown; coordinates?: unknown } | null | undefined;
  const parts = geometry?.type === "MultiLineString" && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0
    ? geometry.coordinates.map((coordinates: unknown) => ({ type: "LineString", coordinates }))
    : [geometry];
  return parts.flatMap((part) => {
    if (!isCorridorLineGeoJson(part)) throw new Error("A named road came without a usable line");
    return piecesOf(name, part.coordinates, vintage);
  });
}

/** Take the next cells that can share one request, in order. The rest stay queued. */
function takeGroup(cells: number[], size: number): number[] {
  const group: number[] = [];
  for (let index = 0; index < cells.length && group.length < size;) {
    if (group.some((other) => roadCellsMeet(other, cells[index]))) index += 1;
    else group.push(...cells.splice(index, 1));
  }
  return group;
}

/**
 * Look up the named roads of map cells in the US Census road service.
 *
 * `missing` answers which cells are still wanted for an edition, most important
 * first. Nothing more is asked when that list is empty for the edition the
 * service published within the last day.
 *
 * A cell is returned only when the service counted its roads and every one of
 * them was read. A group with too many roads is asked again in halves. A group
 * that fails goes to the back of the line in halves, so one bad cell does not
 * hold up the others. The edition is read before and after; if it changed in
 * between, nothing is returned, because the roads could be from either one.
 */
export async function lookUpUsRoadCells(
  missing: (vintage: string) => readonly number[],
  fetcher: FetchLike = fetch,
  passMilliseconds: number = PASS_MILLISECONDS,
): Promise<UsRoadLookup | null> {
  // Both clocks start here. A slow first edition read then shortens the reading,
  // never the closing edition read, without which nothing read can be kept.
  const pass = AbortSignal.timeout(passMilliseconds);
  const reading = AbortSignal.timeout(passMilliseconds * READING_SHARE);
  const within = (clock: AbortSignal) => AbortSignal.any([clock, AbortSignal.timeout(REQUEST_MILLISECONDS)]);
  const readEdition = async (clock: AbortSignal, init: RequestInit & { next?: { revalidate: number } }) => {
    const response = await fetcher(`${TIGERWEB_ROOT}/2?f=pjson`, { ...init, signal: within(clock) });
    return response.ok ? readVintage(await response.json()) : null;
  };

  try {
    const published = await readEdition(reading, { next: { revalidate: 24 * 60 * 60 } });
    if (!published || missing(published).length === 0) return null;
    const vintage = await readEdition(reading, { cache: "no-store" });
    if (!vintage) return null;

    let requests = 0;
    const ask = async (layer: number, rings: Position[][], params: Record<string, string>) => {
      requests += 1;
      if (requests > MAX_REQUESTS) throw new Error("Request limit reached");
      const response = await fetcher(`${TIGERWEB_ROOT}/${layer}/query`, {
        method: "POST",
        cache: "no-store",
        signal: within(reading),
        body: new URLSearchParams({
          where: "NAME IS NOT NULL",
          geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }),
          geometryType: "esriGeometryPolygon",
          inSR: "4326",
          spatialRel: "esriSpatialRelIntersects",
          ...params,
        }),
      });
      if (!response.ok) throw new Error("Road service did not answer");
      return await response.json() as { count?: unknown; features?: unknown; error?: unknown };
    };

    const readLayer = async (layer: number, rings: Position[][], count: number) => {
      const seen = new Set<unknown>();
      const pieces: UsRoadPiece[] = [];
      while (seen.size < count) {
        const { features, error } = await ask(layer, rings, {
          outFields: "NAME,OID,OBJECTID", returnGeometry: "true", outSR: "4326", orderByFields: "OBJECTID",
          resultOffset: String(seen.size), resultRecordCount: String(PAGE_ROADS), f: "geojson",
        });
        if (error || !Array.isArray(features) || features.length === 0) throw new Error("Road page missing");
        for (const feature of features) {
          const id = feature?.properties?.OBJECTID ?? feature?.properties?.OID;
          if (id == null || seen.has(id)) throw new Error("Road page repeated");
          seen.add(id);
          pieces.push(...featurePieces(feature, vintage));
        }
      }
      if (seen.size !== count) throw new Error("Road count does not match");
      return pieces;
    };

    const wanted = missing(vintage).slice(0, PASS_CELLS);
    const next: number[][] = [];
    const later: number[][] = [];
    let size = GROUP_CELLS;
    const cells: UsRoadLookup["cells"] = new Map();
    let failures = 0;
    while (failures < FAILURES_IN_A_ROW && requests < MAX_REQUESTS && !reading.aborted) {
      const group = next.shift() ?? (wanted.length > 0 ? takeGroup(wanted, size) : later.shift());
      if (!group) break;
      const halves = group.length > 1 ? [group.slice(0, group.length >> 1), group.slice(group.length >> 1)] : [];
      const rings = group.flatMap(roadCellRings);
      try {
        const counts = await Promise.all(ROAD_LAYER_IDS.map(async (layer) => {
          const { count } = await ask(layer, rings, { returnCountOnly: "true", f: "json" });
          if (!Number.isInteger(count) || Number(count) < 0) throw new Error("Road count missing");
          return Number(count);
        }));
        const total = counts.reduce((sum, count) => sum + count, 0);
        if (total > GROUP_ROADS && halves.length > 0) {
          next.unshift(...halves);
          size = halves[1].length;
          continue;
        }
        const layers = await Promise.all(ROAD_LAYER_IDS.map((layer, index) => readLayer(layer, rings, counts[index])));
        const pieces = [...new Map(layers.flat().map((piece) => [piece.id, piece])).values()];
        for (const cell of group) {
          cells.set(cell, { roads: pieces.filter((piece) => lineTouchesRoadCell(piece.line, cell)), confirmedCount: total });
        }
        failures = 0;
      } catch {
        failures += 1;
        later.push(...halves);
      }
    }
    if (cells.size === 0 || await readEdition(pass, { cache: "no-store" }) !== vintage) return null;
    return { vintage, cells };
  } catch {
    return null;
  }
}
