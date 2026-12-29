import "server-only";

import { isWorkerExecutedRunMode } from "@/lib/models/run-modes";
import type { ReadFailureLog } from "@/lib/ui/read-failures";
import type { createClient } from "@/lib/supabase/server";

/** What a run recorded beyond its own row. */
export type SavedRunEvidence = {
  /** Trip generation line items, by model run id. Null when the read failed. */
  lineItems: Map<string, unknown> | null;
  /** Confirmed validation outcomes, by model run id. Null when the read failed. */
  outcomes: Map<string, string> | null;
};

/** `runs` must already be limited to the caller's workspace. */
export async function loadSavedRunEvidence(
  supabase: Awaited<ReturnType<typeof createClient>>,
  reads: ReadFailureLog,
  runs: ReadonlyArray<{ id: string; engine_key: string; status: string }>
): Promise<SavedRunEvidence> {
  const tripRunIds = runs
    .filter((run) => run.engine_key === "ite_trip_generation" && run.status === "succeeded")
    .map((run) => run.id);
  const trackByRun = new Map(
    runs
      .filter((run) => isWorkerExecutedRunMode(run.engine_key))
      .map((run) => [run.id, run.engine_key === "aequilibrae" ? "assignment" : "behavioral_demand"])
  );
  const [worksheetsResult, outcomesResult] = await Promise.all([
    // The trip engine stores the program it ran in its worksheet, including one
    // supplied at launch or taken from an assumption set.
    tripRunIds.length
      ? supabase
          .from("model_run_kpis")
          .select("run_id, line_items:breakdown_json->lineItems")
          .in("run_id", tripRunIds)
          .eq("kpi_name", "project_daily_trip_ends")
      : { data: [], error: null },
    // One row per run and method. The outcome is recorded here, not on the run.
    trackByRun.size
      ? supabase
          .from("modeling_claim_decisions")
          .select(
            "model_run_id, track, outcome:validation_summary_json->>scientific_outcome, evidence_write:validation_summary_json->>validation_evidence_write"
          )
          .in("model_run_id", [...trackByRun.keys()])
      : { data: [], error: null },
  ]);
  const worksheets = (worksheetsResult.data ?? []) as Array<{ run_id: string; line_items: unknown }>;
  const outcomes = (outcomesResult.data ?? []) as Array<{
    model_run_id: string;
    track: string;
    outcome: string | null;
    evidence_write: string | null;
  }>;
  return {
    lineItems: reads.check("trip generation worksheets", worksheetsResult)
      ? null
      : new Map(worksheets.map((row) => [row.run_id, row.line_items])),
    outcomes: reads.check("validation results for attached runs", outcomesResult)
      ? null
      : new Map(
          outcomes.flatMap(({ model_run_id, track, outcome, evidence_write }) =>
            // A pass counts only once its evidence is confirmed as stored.
            track === trackByRun.get(model_run_id) && outcome && (outcome !== "pass" || evidence_write === "recorded")
              ? [[model_run_id, outcome] as const]
              : []
          )
        ),
  };
}
