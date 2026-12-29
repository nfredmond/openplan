import { readEveryPage } from "@/lib/supabase/paged-read";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readCachedUsRoadContext, type SafetyRoadContextFeature } from "./road-context";
import { loadUsTigerRoadLinesNearCrashes } from "./us-road-context-adapter";
import type { HighInjuryNetworkCrash } from "./high-injury-network";

export const ROAD_PROJECTION = "id, road_name, geometry_geojson, source_id, source_vintage, cached_at";
type Scope = { workspaceId: string; projectId: string };

/** One ordered, membership-scoped read for Safety, reports, SS4A and benefit-cost. */
export async function readProjectRoads(client: unknown, scope: Scope) {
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
    return readCachedUsRoadContext(result.rows.map((row) => ({
      id: row.id, name: row.road_name, geometry_geojson: row.geometry_geojson,
      source: row.source_id, vintage: row.source_vintage, cached_at: row.cached_at,
    })));
  } catch {
    return null;
  }
}

type RoadWriter = Scope & {
  service: () => SupabaseClient;
  warn: (event: string, details: Record<string, unknown>) => void;
};

export async function storeRoadLines(writer: RoadWriter, roads: readonly SafetyRoadContextFeature[]) {
  if (!roads.length) return false;
  const { workspaceId, projectId } = writer;
  try {
    const { error } = await writer.service().from("safety_road_context_features").upsert(
      roads.map((road) => ({
        workspace_id: workspaceId, project_id: projectId, country_code: "US",
        source_id: road.sourceId, source_label: road.sourceLabel, source_vintage: road.vintage,
        source_feature_id: road.id, road_name: road.name, geometry_geojson: road.geometry,
      })),
      { onConflict: "workspace_id,project_id,source_id,source_vintage,source_feature_id" },
    );
    if (error) throw error;
    return true;
  } catch (error) {
    writer.warn("safety_road_context_cache_write_failed", {
      workspaceId, projectId, error: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}

/** Only complete, successfully frozen additions may become ranking evidence. */
export async function loadNetworkRoads(writer: RoadWriter, crashes: readonly HighInjuryNetworkCrash[], onRead?: (roads: SafetyRoadContextFeature[]) => void) {
  const load = await loadUsTigerRoadLinesNearCrashes(crashes);
  if (load.status !== "read") {
    writer.warn("safety_road_lines_unavailable", { workspaceId: writer.workspaceId, status: load.status });
    return null;
  }
  onRead?.(load.roads);
  if (!load.roads.length) return [];
  return await storeRoadLines(writer, load.roads) ? load.roads : null;
}
