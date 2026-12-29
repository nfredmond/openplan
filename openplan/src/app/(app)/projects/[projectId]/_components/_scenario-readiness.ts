import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPageAsResult, readEveryPageByIds } from "@/lib/supabase/paged-read";
import { scenarioComparisons } from "@/lib/scenarios/comparisons";
import type { ScenarioComparisonBoardEntry } from "@/lib/scenarios/comparison-board";
import { readComparisonEvidence } from "@/lib/scenarios/comparison-evidence-server";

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
  const { error, runs, modelRuns, latestTrips, attachedRunCount } = await readComparisonEvidence(db, workspaceId, rows, false);
  if (error) return { data: null, error };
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
  const data = sets.map(set => scenarioComparisons(set.id, set.baseline_entry_id, bySet.get(set.id) ?? [], latestTrips).comparisonSummary);
  return { data, error: null, attachedRunCount };
}
