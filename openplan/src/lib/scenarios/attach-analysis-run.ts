import { z } from "zod";
import { writeMatchedNoRows } from "@/lib/http/write-outcome";
import type { createClient } from "@/lib/supabase/server";
import type { ScenarioEntryRow } from "./api";

export const replacementSchema = z.object({ kind: z.enum(["analysis", "model"]), id: z.string().uuid() });

/** Replace only the evidence the planner saw. Without that choice both slots must still be empty. */
export async function attachAnalysisRun(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entry: ScenarioEntryRow,
  runId: string,
  previous?: z.infer<typeof replacementSchema>
) {
  const analysisId = previous?.kind === "analysis" ? previous.id : null;
  const modelId = previous?.kind === "model" ? previous.id : null;
  const result = await supabase.from("scenario_entries")
    .update({
      attached_run_id: runId,
      attached_model_run_id: null,
      status: entry.status === "draft" ? "ready" : entry.status,
    })
    .eq("id", entry.id)
    .eq("scenario_set_id", entry.scenario_set_id)
    .eq("status", entry.status)
    .filter("attached_run_id", analysisId ? "eq" : "is", analysisId ?? "null")
    .filter("attached_model_run_id", modelId ? "eq" : "is", modelId ?? "null")
    .select("id, attached_run_id, attached_model_run_id")
    .maybeSingle();

  if (writeMatchedNoRows(result)) return { accepted: false, error: null };
  const { data, error } = result;
  const accepted = !error && data?.id === entry.id && data.attached_run_id === runId && data.attached_model_run_id === null;
  return { accepted, error };
}
