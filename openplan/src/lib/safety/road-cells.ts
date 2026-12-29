/**
 * The named roads one view needs, read from the cells its own crashes fall in.
 *
 * A stored cell is complete, and a cell is never changed once stored, so what a
 * view gets depends on its places and the road edition only: not on what was
 * looked up before it, in which order, or by whom. One view uses one Census
 * edition. The edition is the one covering the most of its crashes, and the
 * newest of those when several cover the same number, so a complete edition
 * always wins over a half-stored newer one. Everything ranked is read back from
 * the table, so a road that was not saved cannot rank.
 */
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCorridorLineGeoJson } from "@/lib/cartographic/corridor-line-geojson";
import { inBatches, readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { isMissingPublicTable } from "@/lib/supabase/pending-schema";
import { counted } from "@/lib/text/words";
import { roadCell } from "./road-cell-grid";
import {
  distanceToRoadMeters,
  matchSafetyRoadIdentity,
  ROAD_NAME_METERS,
  ROAD_NAMES_NOT_SET_UP,
  type RoadLookUpBlock,
  type SafetyRoadContextFeature,
  type SafetyRoadIdentity,
} from "./road-context";
import { lookUpUsRoadCells, US_ROAD_SOURCE_ID, type UsRoadLookup, type UsRoadPiece } from "./us-road-context-adapter";

/** Whole cells read or written in one request. */
const CELL_BATCH = 50;
/** Cells in one key read, which carries them in its address. */
const KEY_BATCH = 250;
/** Cells in one read of the roads near crashes. The function takes no more. */
const NEAR_BATCH = 100;
/** Database requests open at once. */
const OPEN_REQUESTS = 6;
/** Points are sent to the nearest 1/2000 degree, so a cell never sends more than 121. */
const POINTS_PER_DEGREE = 2_000;
const NAMES_KEPT_SECONDS = 30 * 24 * 60 * 60;

type Point = { longitude: number; latitude: number };

export type RoadView = {
  /** The Census edition everything stored was read in, or null when nothing is stored. */
  edition: string | null;
  /** Named road pieces within 150 meters of the crashes. Only these rank. */
  roads: SafetyRoadContextFeature[];
  /** Every named road piece in the cells of the other places, for names and small maps. */
  placeRoads: SafetyRoadContextFeature[];
  /** True when the roads around this place were not looked up yet. */
  isPending: (point: Point) => boolean;
  /** Set when no lookup can finish here, so nobody is told to look up more. */
  lookUpBlocked?: RoadLookUpBlock;
  /** Places whose roads were not looked up yet. */
  placesNotLookedUp: number;
  /** True when a newer edition is stored in part, so segment ids will change once it is whole. */
  newerEditionStarted: boolean;
  /**
   * The nearest named road, or why there is none. `others` are roads known from
   * elsewhere. They name nothing until this place is looked up, because a nearer
   * road may still turn up.
   */
  nameNear: (point: Point, others?: readonly SafetyRoadContextFeature[]) => SafetyRoadIdentity;
};

function pieceFeatures(value: unknown, vintage: string): SafetyRoadContextFeature[] | null {
  if (!Array.isArray(value)) return null;
  const roads: SafetyRoadContextFeature[] = [];
  for (const piece of value as Array<Partial<UsRoadPiece> | null>) {
    const geometry = { type: "LineString", coordinates: piece?.line };
    if (typeof piece?.id !== "string" || !piece.id.startsWith("road:") || typeof piece.name !== "string" || !piece.name
      || typeof piece.meters !== "number" || !(piece.meters >= 0) || !isCorridorLineGeoJson(geometry)) return null;
    roads.push({
      id: piece.id, name: piece.name, geometry, pieceMeters: piece.meters,
      sourceId: US_ROAD_SOURCE_ID, sourceLabel: "U.S. Census TIGER/Line roads", vintage,
    });
  }
  return roads;
}

function pointsByCell(points: readonly Point[]): Map<number, Point[]> {
  const cells = new Map<number, Point[]>();
  for (const point of points) {
    const cell = roadCell(point);
    if (cell === null) continue;
    const held = cells.get(cell);
    if (held) held.push(point);
    else cells.set(cell, [point]);
  }
  return cells;
}

const byId = (roads: Map<string, SafetyRoadContextFeature>) =>
  [...roads.values()].sort((a, b) => (a.id < b.id ? -1 : 1));

type ReadError = { message: string; code?: string | null };
type StoredCell = { cell: number; roads: unknown; complete?: boolean };

/** Every batch's rows, reading a few batches at a time, or the first error. Nothing more is asked after an error. */
async function readBatches<Row>(
  cells: readonly number[],
  size: number,
  read: (batch: number[]) => Promise<{ data: Row[] | null; error: ReadError | null }>,
): Promise<{ rows: Row[]; error: ReadError | null }> {
  const rows: Row[] = [];
  for (const open of inBatches(inBatches(cells, size), OPEN_REQUESTS)) {
    for (const { data, error } of await Promise.all(open.map(read))) {
      if (error || !data) return { rows: [], error: error ?? { message: "The stored roads came back unreadable." } };
      rows.push(...data);
    }
  }
  return { rows, error: null };
}

/** Ask for stored cells. A reply cut short by a row limit is asked for the rest; a cell never answered is left out. */
async function readCells(
  batch: number[],
  ask: (cells: number[]) => PromiseLike<{ data: unknown; error: ReadError | null }>,
): Promise<{ data: StoredCell[] | null; error: ReadError | null }> {
  const rows: StoredCell[] = [];
  for (let left = batch; left.length > 0;) {
    const { data, error } = await ask(left);
    if (error || !Array.isArray(data)) return { data: null, error };
    rows.push(...data as StoredCell[]);
    const answered = new Set(rows.map((row) => Number(row.cell)));
    const next = left.filter((cell) => !answered.has(cell));
    if (next.length === left.length) break;
    left = next;
  }
  return { data: rows, error: null };
}

/** The points as the database function takes them, near ones sent once. */
function pointArguments(cells: readonly number[], crashCells: ReadonlyMap<number, Point[]>) {
  const points = cells.flatMap((cell) => {
    const near = new Map((crashCells.get(cell) ?? []).map(({ longitude, latitude }) => {
      const [x, y] = [Math.round(longitude * POINTS_PER_DEGREE), Math.round(latitude * POINTS_PER_DEGREE)];
      return [`${x}:${y}`, { cell, longitude: x / POINTS_PER_DEGREE, latitude: y / POINTS_PER_DEGREE }];
    }));
    return [...near.values()];
  });
  return {
    p_cells: cells,
    p_point_cells: points.map((point) => point.cell),
    p_point_longitudes: points.map((point) => point.longitude),
    p_point_latitudes: points.map((point) => point.latitude),
  };
}

/**
 * Look up roads that only name places, for a view with no project to save cells
 * in. A whole answer is kept on the server, so the same view asks once.
 */
async function lookUpNamesOnly(cells: readonly number[]): Promise<UsRoadLookup | null> {
  let found = null as UsRoadLookup | null;
  try {
    const kept = await unstable_cache(async () => {
      found = await lookUpUsRoadCells(() => cells);
      // A throw is not kept, so the places still missing are asked for again.
      if (!found || found.cells.size < cells.length) throw new Error("Some places were not answered");
      return { vintage: found.vintage, cells: [...found.cells] };
    }, ["safety-road-names", ...cells.map(String)], { revalidate: NAMES_KEPT_SECONDS })();
    return { vintage: kept.vintage, cells: new Map(kept.cells) };
  } catch {
    return found;
  }
}

/**
 * Read the roads for one view, or null when they could not be read.
 *
 * With `lookUp`, cells missing from the current Census edition are asked for
 * once and saved. Whatever is not answered stays pending and is asked for by
 * the next view. A cancelled view asks and saves nothing more.
 * Without a project nothing is saved, so roads can name a place but not rank.
 *
 * Crash cells come back with only the roads near their crashes. Until the
 * database function for that is installed they are read whole, which gives the
 * same ranking.
 */
export async function loadRoadView(
  client: unknown,
  projectId: string | null,
  points: { crashes: readonly Point[]; places?: readonly Point[] },
  options: {
    lookUp?: {
      service: () => unknown;
      warn: (event: string, details: Record<string, unknown>) => void;
      /** The caller's own cancel. A caller that saves its work whatever happens passes none. */
      signal?: AbortSignal;
    };
    /** Read this edition only. Used to redraw a frozen ranking. */
    vintage?: string;
    /** Leave out roads that were read but could not be saved. */
    savedOnly?: boolean;
  } = {},
): Promise<RoadView | null> {
  const crashCells = pointsByCell(points.crashes);
  const placeCells = pointsByCell(points.places ?? []);
  const needed = [...new Set([
    ...placeCells.keys(),
    // Without a project no crash can rank, so its roads are not asked for.
    ...(projectId ? crashCells.keys() : []),
  ])];
  let lookUpBlocked: RoadLookUpBlock | undefined = projectId ? undefined : "no_project";
  const stored = new Map<string, Set<number>>();
  const addStored = (vintage: string, cell: number) => stored.set(vintage, (stored.get(vintage) ?? new Set()).add(cell));
  const db = client as SupabaseClient;
  let { lookUp } = options;
  /** Change the stored cells as the server. False, with a warning, when that failed. */
  const write = async (
    event: string,
    change: (table: ReturnType<SupabaseClient["from"]>) => PromiseLike<{ error: { message: string } | null }>,
  ) => {
    if (options.lookUp!.signal?.aborted) return false;
    try {
      const { error } = await change((options.lookUp!.service() as SupabaseClient).from("safety_road_cells"));
      if (error) throw error;
      return true;
    } catch (error) {
      options.lookUp!.warn(event, { projectId, error: (error as { message?: string } | null)?.message ?? "unknown" });
      return false;
    }
  };

  if (projectId && needed.length > 0) {
    const { rows, error } = await readBatches<{ cell: number; source_vintage: string }>(needed, KEY_BATCH, (batch) =>
      readEveryPageAsResult(
        (from, to) => db.from("safety_road_cells")
          .select("cell, source_vintage", { count: "exact" })
          .eq("project_id", projectId)
          .eq("source_id", US_ROAD_SOURCE_ID)
          .in("cell", batch)
          .order("cell", { ascending: true })
          .order("source_vintage", { ascending: true })
          .range(from, to),
        "The stored road cells could not be read in full.",
        // Enough for four editions from a server that sends one row at a time.
        { exactCount: true, maxPages: KEY_BATCH * 4 },
      ));
    // Before the table is installed no place can be looked up.
    if (isMissingPublicTable(error, "safety_road_cells")) {
      lookUpBlocked = "not_installed";
      lookUp = undefined;
    } else if (error) return null;
    for (const row of rows) addStored(row.source_vintage, Number(row.cell));
  }

  let fresh: UsRoadLookup | null = null;
  if (lookUp && needed.length > 0) {
    fresh = projectId
      ? await lookUpUsRoadCells((vintage) => needed.filter((cell) => !stored.get(vintage)?.has(cell)), { signal: lookUp.signal })
      // Kept for everyone who asks for these places, so a cancel is not passed on. The host may
      // still end the request when its caller leaves. The next view then asks again.
      : await lookUpNamesOnly(needed);
    if (fresh && projectId) {
      const { vintage, cells } = fresh;
      for (const batch of inBatches([...cells], CELL_BATCH)) {
        const saved = await write("safety_road_cells_write_failed", (table) => table.upsert(
          batch.map(([cell, { roads, confirmedCount }]) => ({
            project_id: projectId, source_id: US_ROAD_SOURCE_ID, source_vintage: vintage, cell, roads, confirmed_count: confirmedCount,
          })),
          // A stored cell is finished. The same cell from another view is left as it is.
          { onConflict: "project_id,source_id,cell,source_vintage", ignoreDuplicates: true },
        ));
        if (saved) for (const [cell] of batch) addStored(vintage, cell);
      }
    }
  }

  const deciding = crashCells.size > 0 ? crashCells : placeCells;
  const covered = (cells: ReadonlySet<number>) => [...deciding].reduce((sum, [cell, held]) => sum + (cells.has(cell) ? held.length : 0), 0);
  const vintage = options.vintage
    ?? [...stored].map(([edition, cells]) => ({ edition, count: covered(cells) }))
      .sort((a, b) => b.count - a.count || (a.edition < b.edition ? 1 : -1))[0]?.edition
    ?? null;

  const roads = new Map<string, SafetyRoadContextFeature>();
  const placeRoads = new Map<string, SafetyRoadContextFeature>();
  const ranked = new Set<number>();
  const named = new Set<number>();
  const keep = (cell: number, pieces: readonly SafetyRoadContextFeature[]) => {
    if (!placeCells.has(cell)) return;
    named.add(cell);
    for (const piece of pieces) placeRoads.set(piece.id, piece);
  };
  if (projectId && vintage) {
    const unreadable: number[] = [];
    const cells = needed.filter((cell) => stored.get(vintage)?.has(cell));
    const readWhole = (asked: readonly number[]) => readBatches(asked, CELL_BATCH, (batch) => readCells(batch, (left) =>
      db.from("safety_road_cells")
        .select("cell, roads")
        .eq("project_id", projectId)
        .eq("source_id", US_ROAD_SOURCE_ID)
        .eq("source_vintage", vintage)
        .in("cell", left)));
    // Places keep every road in their cell, for small maps.
    const places = await readWhole(cells.filter((cell) => placeCells.has(cell)));
    const crashOnly = cells.filter((cell) => !placeCells.has(cell));
    let near = await readBatches(crashOnly, NEAR_BATCH, (batch) => readCells(batch, (left) =>
      db.rpc("safety_road_cells_near_points", {
        p_project_id: projectId, p_source_id: US_ROAD_SOURCE_ID, p_source_vintage: vintage, ...pointArguments(left, crashCells),
      })));
    // The function answers for every cell it is asked about, stored or not.
    near.rows = near.rows.filter((row) => row.complete === true);
    if (near.error && ["PGRST202", "42883"].includes(near.error.code ?? "")) near = await readWhole(crashOnly);
    if (places.error || near.error) return null;
    for (const row of [...places.rows, ...near.rows]) {
      const cell = Number(row.cell);
      const pieces = pieceFeatures(row.roads, vintage);
      if (!pieces) {
        unreadable.push(cell);
        continue;
      }
      ranked.add(cell);
      keep(cell, pieces);
      for (const piece of pieces) {
        if (crashCells.get(cell)?.some((point) => distanceToRoadMeters(point.longitude, point.latitude, piece) <= ROAD_NAME_METERS)) {
          roads.set(piece.id, piece);
        }
      }
    }
    // A row whose roads cannot be read would count as looked up for good. Without it the next view asks again.
    for (const batch of lookUp ? inBatches(unreadable, CELL_BATCH) : []) {
      await write("safety_road_cells_delete_failed", (table) => table.delete()
        .eq("project_id", projectId).eq("source_id", US_ROAD_SOURCE_ID).eq("source_vintage", vintage).in("cell", batch));
    }
  }
  // Roads read but not saved can still name a place, in the edition used above.
  if (fresh && !options.savedOnly && (vintage ?? fresh.vintage) === fresh.vintage) {
    for (const [cell, answer] of fresh.cells) {
      if (placeCells.has(cell) && !named.has(cell)) keep(cell, pieceFeatures(answer.roads, fresh.vintage) ?? []);
    }
  }

  const known = byId(placeRoads);
  return {
    edition: vintage,
    roads: byId(roads),
    placeRoads: known,
    isPending: (point) => {
      const cell = roadCell(point);
      return cell !== null && !ranked.has(cell);
    },
    ...(lookUpBlocked ? { lookUpBlocked } : {}),
    placesNotLookedUp: [...placeCells].reduce((sum, [cell, held]) => sum + (named.has(cell) ? 0 : held.length), 0),
    newerEditionStarted: vintage !== null && [...stored.keys()].some((edition) => edition > vintage),
    nameNear: (point, others = []) => {
      const cell = roadCell(point);
      if (cell !== null && !named.has(cell)) return { status: "unavailable", reason: "not_looked_up" };
      return matchSafetyRoadIdentity(point.longitude, point.latitude, [...(cell === null ? [] : known), ...others]);
    },
  };
}

/** Where the road names beside a list of places come from. `null` is a failed read, undefined no road source. */
export function describeRoadNames(view: RoadView | null | undefined, otherRoads: number): string {
  if (view === null) return "Road names could not be read. That is a failed read, not an absence of roads.";
  const waiting = view?.placesNotLookedUp ?? 0;
  const pending = waiting > 0 ? `Road names are not looked up yet for ${counted(waiting, "place", "places")}. ` : "";
  if (view?.lookUpBlocked === "not_installed") return pending + ROAD_NAMES_NOT_SET_UP;
  if (!view?.placeRoads.length && otherRoads === 0) return pending.trim() || "Road names are not available here. Coordinates are the source location.";
  return `${pending}A place takes the name of the nearest named road within ${ROAD_NAME_METERS} meters. A place without one keeps its coordinates.`;
}
