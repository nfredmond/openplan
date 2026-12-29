import { readEveryPage } from "@/lib/supabase/paged-read";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readCachedUsRoadContext, type SafetyRoadContextFeature } from "./road-context";
import { loadUsTigerRoadLinesNearCrashes, roadLookupCell } from "./us-road-context-adapter";

export const ROAD_PROJECTION = "id, road_name, geometry_geojson, source_id, source_vintage, source_feature_id, cached_at";
type Scope = { workspaceId: string; projectId: string };
type Point = { longitude: number; latitude: number };

/**
 * A row that records which lookup boxes the Census service answered in full.
 * It has no road name and no line, so every road reader skips it.
 */
const LOOKUP_ROW_PREFIX = "looked-up-";

/** A project's frozen road lines, and the boxes whose roads were all looked up. */
export type ProjectRoads = {
  roads: SafetyRoadContextFeature[];
  /** Lookup boxes answered in full. A point in one has every named road near it stored. */
  lookedUp: ReadonlySet<string>;
  /** Census feature ids already stored, whatever their vintage. */
  featureIds: ReadonlySet<string>;
};

/** One ordered, membership-scoped read for Safety, reports, SS4A and benefit-cost. */
export async function readProjectRoadEvidence(client: unknown, scope: Scope): Promise<ProjectRoads | null> {
  const db = client as SupabaseClient;
  try {
    const result = await readEveryPage<Record<string, unknown>>(async (from, to) => {
      const page = await db.from("safety_road_context_features")
        .select(ROAD_PROJECTION)
        .eq("workspace_id", scope.workspaceId)
        .eq("project_id", scope.projectId)
        .order("id", { ascending: true })
        .range(from, to);
      if (!Array.isArray(page.data)) throw new Error("Road page unavailable");
      return page;
    });
    if (!result.complete || new Set(result.rows.map((row) => row.id)).size !== result.rows.length) return null;
    const lookedUp = new Set<string>();
    const featureIds = new Set<string>();
    for (const row of result.rows) {
      const featureId = typeof row.source_feature_id === "string" ? row.source_feature_id : "";
      if (!featureId.startsWith(LOOKUP_ROW_PREFIX)) {
        if (featureId) featureIds.add(featureId);
        continue;
      }
      const places = (row.geometry_geojson as { coordinates?: unknown } | null)?.coordinates;
      for (const place of Array.isArray(places) ? places : []) {
        const cell = Array.isArray(place) ? roadLookupCell({ longitude: Number(place[0]), latitude: Number(place[1]) }) : null;
        if (cell) lookedUp.add(cell.key);
      }
    }
    return {
      roads: readCachedUsRoadContext(result.rows.map((row) => ({
        id: row.id, name: row.road_name, geometry_geojson: row.geometry_geojson,
        source: row.source_id, vintage: row.source_vintage, cached_at: row.cached_at,
      }))),
      lookedUp,
      featureIds,
    };
  } catch {
    return null;
  }
}

export async function readProjectRoads(client: unknown, scope: Scope) {
  return (await readProjectRoadEvidence(client, scope))?.roads ?? null;
}

type RoadWriter = Scope & {
  service: () => SupabaseClient;
  warn: (event: string, details: Record<string, unknown>) => void;
};

/** How many of these points sit in a box whose roads were never looked up in full. */
export function pointsNotLookedUp(evidence: ProjectRoads, points: readonly Point[]): number {
  return points.filter((point) => {
    const cell = roadLookupCell(point);
    return cell !== null && !evidence.lookedUp.has(cell.key);
  }).length;
}

/**
 * Road lookups for one request. `extend` asks the Census service only about
 * boxes never answered before, `first` and then the boxes holding the most
 * points, freezes the answer with the boxes it covers, and returns what is
 * stored now. Lines and their boxes are written together, so a failed write
 * adds neither.
 *
 * At most one pass goes to the service per request, so a slow service costs a
 * request one time budget, not one for each caller.
 */
export function projectRoadLookup(writer: RoadWriter | null, stored: ProjectRoads | null) {
  let evidence = stored;
  let asked = false;
  let incomplete = false;
  let unsaved: SafetyRoadContextFeature[] = [];
  const extend = async (points: readonly Point[], first: readonly Point[] = []): Promise<ProjectRoads | null> => {
    if (!writer || !evidence || asked) return evidence;
    const known = evidence;
    const counts = new Map<string, number>();
    for (const point of points) {
      const key = roadLookupCell(point)?.key;
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const weight = (point: Point) => counts.get(roadLookupCell(point)?.key ?? "") ?? 0;
    const pending = [...first, ...[...points].sort((a, b) => weight(b) - weight(a))].filter((point) => {
      const cell = roadLookupCell(point);
      return cell !== null && !known.lookedUp.has(cell.key);
    });
    if (!pending.length) return evidence;
    asked = true;
    incomplete = true;
    const { workspaceId, projectId } = writer;
    const load = await loadUsTigerRoadLinesNearCrashes(pending).catch(() => ({ status: "failed" as const }));
    if (load.status !== "read") {
      writer.warn("safety_road_lines_unavailable", { workspaceId, status: load.status });
      return evidence;
    }
    // A line already stored stays as it was frozen, also when a newer Census
    // vintage returns it again. A second copy would count the road twice.
    const additions = load.roads.filter((road) => !known.featureIds.has(road.id));
    const scope = { workspace_id: workspaceId, project_id: projectId, country_code: "US" };
    try {
      const { error } = await writer.service().from("safety_road_context_features").upsert(
        [
          ...additions.map((road) => ({
            ...scope, source_id: road.sourceId, source_label: road.sourceLabel, source_vintage: road.vintage,
            source_feature_id: road.id, road_name: road.name, geometry_geojson: road.geometry,
          })),
          {
            ...scope, source_id: "us-census-tiger-line-cache", source_label: "U.S. Census TIGER/Line roads",
            source_vintage: load.sourceVintage, source_feature_id: `${LOOKUP_ROW_PREFIX}${crypto.randomUUID()}`, road_name: "",
            geometry_geojson: { type: "MultiPoint", coordinates: load.cells.map((cell) => [cell.longitude, cell.latitude]) },
          },
        ],
        { onConflict: "workspace_id,project_id,source_id,source_vintage,source_feature_id" },
      );
      if (error) throw error;
    } catch (error) {
      writer.warn("safety_road_context_cache_write_failed", {
        workspaceId, projectId, error: error instanceof Error ? error.message : "unknown",
      });
      unsaved = additions;
      return evidence;
    }
    incomplete = load.pending > 0;
    evidence = {
      roads: [...known.roads, ...additions],
      lookedUp: new Set([...known.lookedUp, ...load.cells.map((cell) => cell.key)]),
      featureIds: new Set([...known.featureIds, ...additions.map((road) => road.id)]),
    };
    return evidence;
  };
  return {
    extend,
    /** What is stored now, or null when the stored lines could not be read. */
    evidence: () => evidence,
    /** Stored lines plus any this request read but could not save. They may name a place, never rank. */
    naming: () => [...(evidence?.roads ?? []), ...unsaved],
    /** True when a pass left boxes unanswered or could not be saved. */
    incomplete: () => incomplete,
    /** True once a pass went to the service in this request. */
    asked: () => asked,
  };
}
