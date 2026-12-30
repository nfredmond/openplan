import type { SupabaseClient } from "@supabase/supabase-js";

import type { StageGateRunOptions } from "@/components/projects/stage-gate-decision-recorder";
import { countyRunStageLabelFor } from "@/lib/models/county-onramp";
import type { ProjectStageGateBoardData } from "@/lib/stage-gates/decision-queries";
import { readCitableProjectRuns, readCitedRuns, type CitableProjectRun } from "@/lib/stage-gates/project-runs";
import { runCitationOf } from "@/lib/stage-gates/summary";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import type { ReadFailureLog } from "@/lib/ui/read-failures";
import { laneRows } from "./_read-lanes";
import { TIMELINE_LIMIT } from "./_timeline";

type Reads = Awaited<ReturnType<typeof readStageGateRuns>>;

/** The model, analysis and county validation runs, in that order, that a gate decision on this project may cite. */
export function readStageGateRuns(supabase: Pick<SupabaseClient, "from">, project: { id: string; workspace_id: string }) {
  return Promise.all([
    readCitableProjectRuns(supabase, project, "modelRunId"),
    readCitableProjectRuns(supabase, project, "runId"),
    readCitableProjectRuns(supabase, project, "countyRunId"),
  ]);
}

/** The board, with the runs cited by each gate's latest decision and by the activity feed. */
export async function withCitedRuns(
  supabase: Pick<SupabaseClient, "from">,
  workspaceId: string,
  board: ProjectStageGateBoardData
) {
  const citedRuns = await readCitedRuns(supabase, workspaceId, [
    ...board.summary.gates.map((gate) => gate.citedRun),
    ...board.decisions.slice(0, TIMELINE_LIMIT).map(runCitationOf),
  ]);
  return { ...board, citedRuns };
}

/**
 * Those runs, reshaped for the stage-gate decision recorder's picker. Each run
 * carries the day it was made on the workspace's calendar.
 */
export function buildStageGateRunOptions(reads: ReadFailureLog, [modelRuns, analysisRuns, countyRuns]: Reads, timeZone: string): StageGateRunOptions {
  const options = (label: string, result: Reads[number]) => {
    const rows = laneRows(reads, label, result) as CitableProjectRun[];
    if (result.error || !result.data) return undefined;
    return rows.map((run) => ({
      id: run.id,
      title: run.title,
      status: result === countyRuns ? countyRunStageLabelFor(run.status) : run.status,
      createdAt: calendarDayOf(run.created_at, timeZone),
    }));
  };
  return {
    modelRunId: options("the model runs this project can cite", modelRuns),
    runId: options("the analysis runs this project can cite", analysisRuns),
    countyRunId: options("the county validation runs this project can cite", countyRuns),
  };
}
