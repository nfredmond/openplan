import type { SupabaseClient } from "@supabase/supabase-js";
import type { SavedInputRun } from "@/components/scenarios/scenario-input-comparison";
import type { ScenarioComparisonBoardModelRun, ScenarioComparisonBoardRun } from "./comparison-board";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";

type Client = Pick<SupabaseClient, "from">;
type Entry = { id: string; scenario_set_id: string; attached_run_id: string | null; attached_model_run_id?: string | null };
type TripRun = { id: string; model_id: string; scenario_entry_id: string; status: string; engine_key: string };
type AnalysisRun = ScenarioComparisonBoardRun & { summary_text: string | null; created_at: string };
const incomplete = "Could not read all the scenario comparisons.";
const counted = { count: "exact" } as const;
const paging = { exactCount: true };
const savedInputs = "id, scenario_entry_id, source_analysis_run_id, run_title, engine_key, status, result_summary_json, corridor_geojson, assumption_snapshot_json, completed_at, config_version:input_snapshot_json->>configVersion, adjustment:input_snapshot_json->scenarioAdjustment";

function failedRead(error: unknown) {
  return { data: null, error: { message: error instanceof Error ? error.message : String(error) } };
}

/** Read the same evidence for both counts. Only the set needs the full saved inputs. */
export async function readComparisonEvidence<Detail extends boolean>(
  db: Client, workspaceId: string, rows: Entry[], detail: Detail
) {
  const analysisIds = rows.flatMap(entry => entry.attached_run_id ?? []);
  const modelIds = rows.flatMap(entry => entry.attached_model_run_id ?? []);
  const sizes = new Map<string, number>();
  for (const row of rows) sizes.set(row.scenario_set_id, (sizes.get(row.scenario_set_id) ?? 0) + 1);
  const pairedIds = rows.filter(row => (sizes.get(row.scenario_set_id) ?? 0) >= 2).map(row => row.id);
  const [analysis, models, trips, launches] = await Promise.all([
    readEveryPageByIds<Detail extends true ? AnalysisRun : ScenarioComparisonBoardRun>(analysisIds, (ids, from, to) =>
      db.from("runs").select(detail ? "id, title, summary_text, metrics, corridor_geojson, created_at" : "id, title, metrics, corridor_geojson", counted)
        .eq("workspace_id", workspaceId).in("id", ids).order("id").range(from, to), incomplete, paging).catch(failedRead),
    readEveryPageByIds<Detail extends true ? SavedInputRun : ScenarioComparisonBoardModelRun>(modelIds, (ids, from, to) =>
      db.from("model_runs").select(detail ? savedInputs : "id, run_title, engine_key, status, result_summary_json, corridor_geojson", counted)
        .eq("workspace_id", workspaceId).in("id", ids).order("id").range(from, to), incomplete, paging).catch(failedRead),
    readEveryPageByIds<TripRun>(pairedIds, (ids, from, to) =>
      db.from("model_runs").select("id, model_id, scenario_entry_id, status, engine_key", counted)
        .eq("workspace_id", workspaceId).eq("engine_key", "ite_trip_generation").eq("status", "succeeded")
        .in("scenario_entry_id", ids).order("created_at", { ascending: false }).order("id").range(from, to),
      incomplete, paging).catch(failedRead),
    // A corridor analysis keeps launch assumptions on the model run that produced it.
    // Missing inputs affect the saved-input panel only, never the readiness count.
    readEveryPageByIds<SavedInputRun>(detail ? analysisIds : [], (ids, from, to) =>
      db.from("model_runs").select(savedInputs, counted)
        .eq("workspace_id", workspaceId).in("source_analysis_run_id", ids).order("id").range(from, to),
      incomplete, paging).catch(failedRead),
  ]);

  const runs = new Map(analysis.data?.map(run => [run.id, run]));
  const modelRuns = new Map(models.data?.map(run => [run.id, run]));
  const latestTrips = new Map<string, TripRun>();
  for (const run of trips.data ?? []) {
    if (run.scenario_entry_id && !latestTrips.has(run.scenario_entry_id)) latestTrips.set(run.scenario_entry_id, run);
  }
  const missing = analysisIds.some(id => !runs.has(id)) || modelIds.some(id => !modelRuns.has(id));
  const error = analysis.error ?? models.error ?? trips.error ?? (missing ? { message: incomplete } : null);
  return { analysis, models, trips, launches, runs, modelRuns, latestTrips, error, attachedRunCount: analysisIds.length + modelIds.length };
}
