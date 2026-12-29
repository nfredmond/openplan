import { z } from "zod";
import { readPendingSchemaMissingColumn } from "@/lib/supabase/pending-schema";
import { writeMatchedNoRows } from "@/lib/http/write-outcome";
import type { createClient } from "@/lib/supabase/server";
import type { ScenarioEntryRow } from "./api";

export const replacementSchema = z.object({ kind: z.enum(["analysis", "model"]), id: z.string().uuid() });

type Client = Awaited<ReturnType<typeof createClient>>;
type Evidence = { attached_run_id: string | null; attached_model_run_id: string | null };
type Previous = z.infer<typeof replacementSchema>;

/** Replace only what the planner saw. Without a previous selection both slots must still be empty. */
export async function updateScenarioEvidence(
  supabase: Client,
  entry: Pick<ScenarioEntryRow, "id" | "scenario_set_id" | "status">,
  updates: Evidence & Record<string, unknown>,
  previous?: Previous
) {
  const analysisId = previous?.kind === "analysis" ? previous.id : null;
  const modelId = previous?.kind === "model" ? previous.id : null;
  const result = await supabase.from("scenario_entries").update(updates)
    .eq("id", entry.id)
    .eq("scenario_set_id", entry.scenario_set_id)
    .eq("status", entry.status)
    .filter("attached_run_id", analysisId ? "eq" : "is", analysisId ?? "null")
    .filter("attached_model_run_id", modelId ? "eq" : "is", modelId ?? "null")
    .select("id, attached_run_id, attached_model_run_id")
    .maybeSingle();

  // Only a missing column can justify omitting its guard. A stale schema cache
  // alone cannot prove that another planner has not attached a model run.
  const analysisOnly = !modelId && updates.attached_model_run_id === null;
  let missing = result.error;
  if (analysisOnly && missing?.code === "PGRST204" &&
      readPendingSchemaMissingColumn(missing.message, "scenario_entries") === "attached_model_run_id") {
    const probe = await supabase.from("scenario_entries").select("attached_model_run_id")
      .eq("id", entry.id).eq("scenario_set_id", entry.scenario_set_id).maybeSingle();
    missing = probe.error;
  }
  if (analysisOnly && missing?.code === "42703" &&
      readPendingSchemaMissingColumn(missing.message, "scenario_entries") === "attached_model_run_id") {
    const { attached_model_run_id: _omitted, ...legacy } = updates;
    void _omitted;
    const retry = await supabase.from("scenario_entries").update(legacy)
      .eq("id", entry.id)
      .eq("scenario_set_id", entry.scenario_set_id)
      .eq("status", entry.status)
      .filter("attached_run_id", analysisId ? "eq" : "is", analysisId ?? "null")
      .select("id, attached_run_id").maybeSingle();
    if (writeMatchedNoRows(retry)) return { accepted: false, error: null };
    return {
      accepted: !retry.error && retry.data?.id === entry.id && retry.data.attached_run_id === updates.attached_run_id,
      error: retry.error,
    };
  }

  if (writeMatchedNoRows(result)) return { accepted: false, error: null };
  const { data, error } = result;
  const accepted = !error && data?.id === entry.id &&
    data.attached_run_id === updates.attached_run_id && data.attached_model_run_id === updates.attached_model_run_id;
  return { accepted, error };
}

export function attachAnalysisRun(supabase: Client, entry: ScenarioEntryRow, runId: string, previous?: Previous) {
  return updateScenarioEvidence(supabase, entry, {
    attached_run_id: runId,
    attached_model_run_id: null,
    status: entry.status === "draft" ? "ready" : entry.status,
  }, previous);
}
