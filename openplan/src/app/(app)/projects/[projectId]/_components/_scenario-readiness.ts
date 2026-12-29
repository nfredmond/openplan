import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPageAsResult, readEveryPageByIds } from "@/lib/supabase/paged-read";
import { scenarioComparisons } from "@/lib/scenarios/comparisons";
import {
  type ScenarioComparisonBoardEntry,
  type ScenarioComparisonBoardModelRun,
  type ScenarioComparisonBoardRun,
} from "@/lib/scenarios/comparison-board";

type Client = Pick<SupabaseClient, "from">;
type SetRow = { id: string; status: string; baseline_entry_id: string | null };
type Entry = Omit<ScenarioComparisonBoardEntry, "attachedRun" | "attachedModelRun"> & { scenario_set_id: string };
const incomplete = "Could not read all the scenario comparisons.";
const counted = { count: "exact" } as const;
const paging = { exactCount: true };

export function projectScenarioSets(db: Client, projectId: string) {
  return readEveryPageAsResult<SetRow>((from, to) =>
    db.from("scenario_sets").select("id, status, baseline_entry_id", counted)
      .eq("project_id", projectId).order("id").range(from, to), incomplete, paging);
}

/** Load the evidence by attachment, independent of the recent runs on the project. */
export async function projectScenarioReadiness(db: Client, workspaceId: string, sets: SetRow[]) {
  const entries = await readEveryPageByIds<Entry>(sets.map(set => set.id), (ids, from, to) =>
    db.from("scenario_entries").select("id, scenario_set_id, label, entry_type, attached_run_id, attached_model_run_id", counted)
      .in("scenario_set_id", ids).order("sort_order").order("created_at").order("id").range(from, to), incomplete, paging);
  if (entries.error) return { data: null, error: entries.error };
  const rows = entries.data ?? [];
  const analysisIds = rows.flatMap(entry => entry.attached_run_id ?? []);
  const modelIds = rows.flatMap(entry => entry.attached_model_run_id ?? []);
  const [analysis, models, tripGen] = await Promise.all([
    readEveryPageByIds<ScenarioComparisonBoardRun>(analysisIds, (ids, from, to) =>
      db.from("runs").select("id, title, metrics, corridor_geojson", counted)
        .eq("workspace_id", workspaceId).in("id", ids).order("id").range(from, to), incomplete, paging),
    readEveryPageByIds<ScenarioComparisonBoardModelRun>(modelIds, (ids, from, to) =>
      db.from("model_runs").select("id, run_title, engine_key, status, result_summary_json, corridor_geojson", counted)
        .eq("workspace_id", workspaceId).in("id", ids).order("id").range(from, to), incomplete, paging),
    readEveryPageByIds<{ scenario_entry_id: string }>(modelIds.length >= 2 ? rows.map(entry => entry.id) : [], (ids, from, to) =>
      db.from("model_runs").select("scenario_entry_id", counted).eq("workspace_id", workspaceId)
        .eq("engine_key", "ite_trip_generation").eq("status", "succeeded").in("scenario_entry_id", ids)
        .order("id").range(from, to), incomplete, paging),
  ]);
  const error = analysis.error ?? models.error ?? tripGen.error;
  if (error) return { data: null, error };
  const runs = new Map(analysis.data?.map(run => [run.id, run]));
  const modelRuns = new Map(models.data?.map(run => [run.id, run]));
  if (analysisIds.some(id => !runs.has(id)) || modelIds.some(id => !modelRuns.has(id))) {
    return { data: null, error: { message: incomplete } };
  }
  const tripGenEntries = new Set(tripGen.data?.map(run => run.scenario_entry_id));
  const bySet = new Map<string, ScenarioComparisonBoardEntry[]>();
  for (const row of rows) {
    const group = bySet.get(row.scenario_set_id) ?? [];
    group.push({
      ...row,
      attachedRun: row.attached_run_id ? runs.get(row.attached_run_id) ?? null : null,
      attachedModelRun: row.attached_model_run_id ? modelRuns.get(row.attached_model_run_id) ?? null : null,
    });
    bySet.set(row.scenario_set_id, group);
  }
  const data = sets.map(set => scenarioComparisons(set.id, set.baseline_entry_id, bySet.get(set.id) ?? [], tripGenEntries).comparisonSummary);
  return { data, error: null, attachedRunCount: analysisIds.length + modelIds.length };
}
