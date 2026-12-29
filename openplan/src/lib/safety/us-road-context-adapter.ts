import { createHash } from "node:crypto";
import { isCorridorLineGeoJson } from "@/lib/cartographic/corridor-line-geojson";
import { cutLineIntoPieces, HIGH_INJURY_NETWORK_PIECE_METERS } from "@/lib/safety/high-injury-network";
import { lineTouchesRoadCell, roadCellRings, roadCellsMeet } from "@/lib/safety/road-cell-grid";

const TIGERWEB_ROOT =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation_LargeScale/MapServer";
/** Primary, secondary and local roads. */
const ROAD_LAYER_IDS = [0, 1, 2] as const;
export const US_ROAD_SOURCE_ID = "us-census-tiger-line-cache";

/** One pass: 12 seconds and this many requests, the edition reads among them. */
const PASS_MILLISECONDS = 12_000;
/** The share of a pass for everything but the closing edition read, which keeps the rest. */
const READING_SHARE = 0.75;
const MAX_REQUESTS = 40;
const EDITION_MILLISECONDS = 5_000;
/** While others wait, one group may use at least this share of the time left. */
const GROUP_SHARE = 2 / 3;
/** The most cells in one group, and the most requests one group may use. */
const GROUP_CELLS = 64;
const GROUP_REQUESTS = 12;
/** A group with more roads than this is split. */
const GROUP_ROADS = 4_000;
const PAGE_ROADS = 1_000;
/** Cells looked through when filling one group. */
const GROUP_WINDOW = 1_024;
/** After this many groups in a row fail, the service is left alone. */
const FAILURES_IN_A_ROW = 8;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type Position = [number, number];
/** GeoJSON replies carry the flag at the top or among the collection's properties. */
type RoadReply = { count?: unknown; features?: unknown; error?: unknown; exceededTransferLimit?: unknown; properties?: { exceededTransferLimit?: unknown } | null };
type RoadFeature = { id?: unknown; geometry?: unknown; properties?: { NAME?: unknown; OBJECTID?: unknown } | null };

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
 *
 * Vertices are kept to six decimal places, about 0.1 meter. That is the
 * precision Census publishes road lines in. The service's answers differ from
 * it only near the tenth place, and that noise must not make a second road.
 * Changing this precision or the piece length changes every id.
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

/**
 * The pieces of one Census feature. Only roads with a name are asked for, so a
 * blank name is a road the source names with nothing, which has no pieces. A
 * missing or unreadable name, or a named part without a length, throws: the
 * crash beside it would otherwise go to a road farther away.
 */
function featurePieces(feature: RoadFeature, vintage: string): UsRoadPiece[] {
  const name = feature.properties?.NAME;
  if (typeof name !== "string") throw new Error("A road came without its name field");
  if (!name.trim()) return [];
  const geometry = feature.geometry as { type?: unknown; coordinates?: unknown } | null | undefined;
  const parts = geometry?.type === "MultiLineString" && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0
    ? geometry.coordinates.map((coordinates: unknown) => ({ type: "LineString", coordinates }))
    : [geometry];
  return parts.flatMap((part) => {
    const pieces = isCorridorLineGeoJson(part) ? piecesOf(name.trim(), part.coordinates, vintage) : [];
    if (!pieces.some((piece) => piece.meters > 0)) throw new Error("A named road came without a usable line");
    return pieces;
  });
}

/** The road's number in this reply, or a throw when it has none or the reply disagrees with itself. */
function featureNumber(feature: RoadFeature): number {
  const id = feature.properties?.OBJECTID;
  if (!Number.isSafeInteger(id) || (feature.id !== undefined && feature.id !== id)) throw new Error("A road came without a usable number");
  return id as number;
}

/** True when the service says it left something out of this reply. */
const saysMore = (reply: RoadReply) => Boolean(reply.exceededTransferLimit || reply.properties?.exceededTransferLimit);

/** Take the first cells that can share one request. The rest stay. */
function takeGroup(cells: number[], size: number): number[] {
  const group: number[] = [];
  for (let index = 0; index < Math.min(cells.length, GROUP_WINDOW) && group.length < size;) {
    if (group.some((other) => roadCellsMeet(other, cells[index]))) index += 1;
    else group.push(...cells.splice(index, 1));
  }
  return group;
}

/**
 * Look up the named roads of map cells in the US Census road service.
 *
 * `missing` answers which cells are still wanted for an edition. Nothing more
 * is asked when that list is empty for the edition the service published within
 * the last day.
 *
 * A cell is returned only when the service counted its roads and every one of
 * them was read. The edition is read before and after; if it changed in
 * between, or the caller cancelled, nothing is returned.
 *
 * Nothing is remembered about a cell that failed, so each pass is built to get
 * past it. There is one queue. It starts at another place in the list each
 * time, and a group that fails or holds too many roads is split and goes to the
 * back. A group is at most a quarter of what is wanted. While others wait, its
 * share of the time left is drawn between two thirds and all of it: a small
 * share gets past a group that never answers, a large one lets a slow service
 * finish a group.
 */
export async function lookUpUsRoadCells(
  missing: (vintage: string) => readonly number[],
  { fetcher = fetch, passMilliseconds = PASS_MILLISECONDS, signal }: { fetcher?: FetchLike; passMilliseconds?: number; signal?: AbortSignal } = {},
): Promise<UsRoadLookup | null> {
  // Both clocks start here. A slow first edition read then shortens the reading,
  // never the closing edition read, without which nothing read can be kept.
  const readUntil = Date.now() + passMilliseconds * READING_SHARE;
  const pass = AbortSignal.any([AbortSignal.timeout(passMilliseconds), ...(signal ? [signal] : [])]);
  const reading = AbortSignal.any([pass, AbortSignal.timeout(Math.ceil(passMilliseconds * READING_SHARE))]);
  let requests = 0;
  const readEdition = async (clock: AbortSignal, init: RequestInit & { next?: { revalidate: number } }) => {
    clock.throwIfAborted();
    requests += 1;
    const response = await fetcher(`${TIGERWEB_ROOT}/2?f=pjson`, { ...init, signal: AbortSignal.any([clock, AbortSignal.timeout(EDITION_MILLISECONDS)]) });
    return response.ok ? readVintage(await response.json()) : null;
  };

  try {
    const published = await readEdition(reading, { next: { revalidate: 24 * 60 * 60 } });
    if (!published || missing(published).length === 0) return null;
    const vintage = await readEdition(reading, { cache: "no-store" });
    if (!vintage) return null;
    const wanted = missing(vintage);
    if (wanted.length === 0) return null;

    /** Read one group whole, or throw. Without `pieces` it holds too many roads for one group. */
    const readGroup = async (group: readonly number[], clock: AbortSignal) => {
      const rings = group.flatMap(roadCellRings);
      let asked = 0;
      const ask = async (layer: number, params: Record<string, string>) => {
        clock.throwIfAborted();
        // The last request of the pass is the closing edition read.
        if (requests >= MAX_REQUESTS - 1 || asked >= GROUP_REQUESTS) throw new Error("Request limit reached");
        requests += 1;
        asked += 1;
        const response = await fetcher(`${TIGERWEB_ROOT}/${layer}/query`, {
          method: "POST",
          cache: "no-store",
          signal: clock,
          body: new URLSearchParams({
            where: "NAME IS NOT NULL",
            geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }),
            geometryType: "esriGeometryPolygon",
            inSR: "4326",
            spatialRel: "esriSpatialRelIntersects",
            ...params,
          }),
        });
        const body = response.ok ? await response.json() as RoadReply | null : null;
        if (!body || body.error) throw new Error("Road service did not answer");
        return body;
      };

      const readLayer = async (layer: number, count: number) => {
        const seen = new Set<number>();
        const pieces: UsRoadPiece[] = [];
        while (seen.size < count) {
          const reply = await ask(layer, {
            outFields: "NAME,OBJECTID", returnGeometry: "true", outSR: "4326", orderByFields: "OBJECTID",
            resultOffset: String(seen.size), resultRecordCount: String(PAGE_ROADS), f: "geojson",
          });
          if (!Array.isArray(reply.features) || reply.features.length === 0) throw new Error("Road page missing");
          for (const feature of reply.features as RoadFeature[]) {
            const id = featureNumber(feature);
            if (seen.has(id)) throw new Error("Road page repeated");
            seen.add(id);
            pieces.push(...featurePieces(feature, vintage));
          }
          if (seen.size >= count && saysMore(reply)) throw new Error("More roads than were counted");
        }
        if (seen.size !== count) throw new Error("Road count does not match");
        return pieces;
      };

      const counts = await Promise.all(ROAD_LAYER_IDS.map(async (layer) => {
        const reply = await ask(layer, { returnCountOnly: "true", f: "json" });
        if (!Number.isInteger(reply.count) || Number(reply.count) < 0 || saysMore(reply)) throw new Error("Road count missing");
        return Number(reply.count);
      }));
      const confirmedCount = counts.reduce((sum, count) => sum + count, 0);
      if (confirmedCount > GROUP_ROADS) return { confirmedCount };
      const layers = await Promise.all(ROAD_LAYER_IDS.map((layer, index) => readLayer(layer, counts[index])));
      return { confirmedCount, pieces: [...new Map(layers.flat().map((piece) => [piece.id, piece])).values()] };
    };

    const start = Math.floor(Math.random() * wanted.length);
    const queue = [[...wanted.slice(start), ...wanted.slice(0, start)]];
    const cells: UsRoadLookup["cells"] = new Map();
    const largest = Math.min(GROUP_CELLS, Math.ceil(wanted.length / 4));
    // The first group is of any size, so a service too slow for a large one still finishes a small one in some passes.
    let size = Math.ceil(largest * Math.random()) || 1;
    let failures = 0;
    // A group needs a count for each layer, and the closing edition read is the last request.
    while (queue.length > 0 && failures < FAILURES_IN_A_ROW && requests + ROAD_LAYER_IDS.length < MAX_REQUESTS && !reading.aborted) {
      const group = takeGroup(queue[0], size);
      if (queue[0].length === 0) queue.shift();
      // Stops the requests of this group that are still open when one of them fails.
      const stop = new AbortController();
      // The last group may use all the time that is left. A timer takes whole milliseconds only.
      const limits = queue.length === 0 ? []
        : [AbortSignal.timeout(Math.ceil(Math.max(passMilliseconds / 12, (readUntil - Date.now()) * (GROUP_SHARE + (1 - GROUP_SHARE) * Math.random()))))];
      try {
        const { confirmedCount, pieces } = await readGroup(group, AbortSignal.any([reading, stop.signal, ...limits]));
        failures = 0;
        // As many cells as should fit, going by the roads in this group.
        size = Math.max(1, Math.min(largest, Math.floor((group.length * GROUP_ROADS * 0.75) / Math.max(1, confirmedCount))));
        if (pieces) {
          for (const cell of group) cells.set(cell, { roads: pieces.filter((piece) => lineTouchesRoadCell(piece.line, cell)), confirmedCount });
          continue;
        }
      } catch {
        stop.abort();
        failures += 1;
        // Too slow for the time it had. An answer that failed at once says nothing about the size.
        if (limits.some((limit) => limit.aborted)) size = Math.ceil(group.length / 2);
      }
      if (group.length > 1) queue.push(group.slice(0, group.length >> 1), group.slice(group.length >> 1));
    }
    if (cells.size === 0 || await readEdition(pass, { cache: "no-store" }) !== vintage) return null;
    return { vintage, cells };
  } catch {
    return null;
  }
}
