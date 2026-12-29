import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildProjectStageGateSummary,
  type ProjectStageGateSummary,
  type StageGateDecisionRow,
} from "@/lib/stage-gates/summary";

export type StageGateDecisionQuerySupabaseLike = Pick<SupabaseClient, "from">;

/** Scope columns are selected so a misrouted response cannot become a finding. */
export const PROJECT_STAGE_GATE_DECISION_COLUMNS =
  "id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id";

/** Classify the original reader error before presenting a sanitized message. */
export function looksLikePendingStageGateProjectScope(
  message: string | null | undefined
): boolean {
  return /column .* does not exist|could not find the .* column|schema cache/i.test(message ?? "");
}

const DECISION_PAGE_SIZE = 200;
/** A larger history is explicitly unavailable until a bounded alternative exists. */
export const MAX_PROJECT_STAGE_GATE_DECISIONS = 10_000;
export const PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE =
  "The complete project stage-gate decision history could not be read. Try again later.";

export type ProjectStageGateDecisionRow = StageGateDecisionRow & {
  id: string;
  workspace_id: string;
  project_id: string;
};

type DecisionReadError = { message: string; code?: string };
export type ProjectStageGateDecisionReadResult = {
  data: ProjectStageGateDecisionRow[] | null;
  /** Internal audit detail. Do not render this message or code in the board. */
  error: DecisionReadError | null;
};

function failedRead(message: string): ProjectStageGateDecisionReadResult {
  return { data: null, error: { message, code: "STAGE_GATE_DECISIONS_INCOMPLETE" } };
}

function originalReadError(error: unknown): DecisionReadError {
  if (typeof error !== "object" || error === null) {
    return { message: typeof error === "string" ? error : "Stage-gate decision read failed." };
  }
  const detail = error as { message?: unknown; code?: unknown };
  return {
    message: typeof detail.message === "string" ? detail.message : "Stage-gate decision read failed.",
    ...(typeof detail.code === "string" ? { code: detail.code } : {}),
  };
}

function isDecisionRow(value: unknown): value is ProjectStageGateDecisionRow & { decided_at: string } {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" && row.id.trim().length > 0 &&
    typeof row.workspace_id === "string" && typeof row.project_id === "string" &&
    typeof row.gate_id === "string" && row.gate_id.trim().length > 0 &&
    (row.decision === "PASS" || row.decision === "HOLD") &&
    (row.rationale === null || typeof row.rationale === "string") &&
    typeof row.decided_at === "string" &&
    (row.missing_artifacts === null || (
      Array.isArray(row.missing_artifacts) &&
      row.missing_artifacts.every((item: unknown) => typeof item === "string")
    ))
  );
}

/** Preserve PostgreSQL microseconds when checking the two-column sort order. */
function decisionTime(value: string): { milliseconds: number; microseconds: number } | null {
  const match = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  const milliseconds = Date.parse(value);
  if (!match || !Number.isFinite(milliseconds)) return null;
  return { milliseconds, microseconds: Number((match[1] ?? "").padEnd(6, "0").slice(3)) };
}

/**
 * Read the complete scoped history, or return no rows and an explicit failure.
 * Every page repeats scope, exact count and deterministic ordering. Counts,
 * lengths, identities and boundaries catch incomplete or overlapping pages.
 * These checks do not provide a transaction snapshot across requests: concurrent
 * replacement with an unchanged count can still require a later refresh.
 * Decisions remain independent of template binding, preserving rebind semantics.
 */
export async function readProjectStageGateDecisions(
  supabase: StageGateDecisionQuerySupabaseLike,
  input: { workspaceId: string; projectId: string }
): Promise<ProjectStageGateDecisionReadResult> {
  if (
    typeof input.workspaceId !== "string" || !input.workspaceId.trim() ||
    typeof input.projectId !== "string" || !input.projectId.trim()
  ) {
    return failedRead("Stage-gate decisions require a workspace and project scope.");
  }

  const decisions: ProjectStageGateDecisionRow[] = [];
  const seen = new Set<string>();
  let expectedCount: number | null = null;
  let previous: { id: string; milliseconds: number; microseconds: number } | null = null;
  try {
    for (let offset = 0; offset < MAX_PROJECT_STAGE_GATE_DECISIONS; offset += DECISION_PAGE_SIZE) {
      const query = supabase
        .from("stage_gate_decisions")
        .select(PROJECT_STAGE_GATE_DECISION_COLUMNS, { count: "exact" })
        .eq("workspace_id", input.workspaceId)
        .eq("project_id", input.projectId)
        .order("decided_at", { ascending: false })
        .order("id", { ascending: false });
      const result = await (offset === 0
        ? query.limit(DECISION_PAGE_SIZE)
        : query.range(offset, offset + DECISION_PAGE_SIZE - 1));
      if (result.error) return { data: null, error: originalReadError(result.error) };
      const count = result.count;
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
        return failedRead("The stage-gate decision count is unavailable or invalid.");
      }
      if (count > MAX_PROJECT_STAGE_GATE_DECISIONS) {
        return failedRead("The project stage-gate decision history exceeds the supported read limit.");
      }
      if (expectedCount !== null && count !== expectedCount) {
        return failedRead("The project stage-gate decision count changed while reading history.");
      }
      expectedCount = count;
      if (!Array.isArray(result.data) || result.data.length !== Math.min(DECISION_PAGE_SIZE, count - offset)) {
        return failedRead("The project stage-gate decision page does not match its exact count.");
      }
      for (const row of result.data as unknown[]) {
        if (!isDecisionRow(row)) return failedRead("The project stage-gate decision history contains an invalid row.");
        if (row.workspace_id !== input.workspaceId || row.project_id !== input.projectId) {
          return failedRead("The stage-gate decision response does not match the requested scope.");
        }
        if (seen.has(row.id)) return failedRead("The project stage-gate decision history contains duplicate rows.");
        const time = decisionTime(row.decided_at);
        if (!time) return failedRead("The project stage-gate decision history contains an invalid decision time.");
        if (previous && (
          previous.milliseconds < time.milliseconds ||
          (previous.milliseconds === time.milliseconds && previous.microseconds < time.microseconds) ||
          (previous.milliseconds === time.milliseconds && previous.microseconds === time.microseconds && previous.id <= row.id)
        )) {
          return failedRead("The project stage-gate decision history is not in the requested order.");
        }
        seen.add(row.id);
        previous = { id: row.id, ...time };
        decisions.push(row);
      }
      if (decisions.length === expectedCount) return { data: decisions, error: null };
    }
    return failedRead("The complete project stage-gate decision history could not be established within the read limit.");
  } catch (error: unknown) {
    return { data: null, error: originalReadError(error) };
  }
}

export type ProjectStageGateBoardData = {
  /** The bounded activity history. The summary uses the complete decision set. */
  decisions: ProjectStageGateDecisionRow[];
  summary: ProjectStageGateSummary;
};

export async function loadProjectStageGateBoard(
  supabase: StageGateDecisionQuerySupabaseLike,
  input: {
    workspaceId: string;
    projectId: string;
    /** Resolve the workspace binding explicitly. Null refuses any substitution. */
    templateId: string | null;
    /** Maximum activity rows. This does not limit the decisions used by the board. */
    limit?: number;
  }
): Promise<ProjectStageGateBoardData> {
  const templateId = input.templateId?.trim();
  if (!templateId) {
    throw new Error(
      "Refusing to load a stage-gate board without a bound template: resolve the workspace's " +
        "binding (resolveWorkspaceStageGateBinding) and pass its templateId, or report the board " +
        "unavailable instead of rendering another template's gates."
    );
  }

  const result = await readProjectStageGateDecisions(supabase, input);
  const completeDecisions = result.data ?? [];
  return {
    decisions: completeDecisions.slice(0, input.limit ?? DECISION_PAGE_SIZE),
    summary: buildProjectStageGateSummary(completeDecisions, {
      templateId,
      projectId: input.projectId,
      decisionsUnavailable: result.error
        ? { reason: PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE }
        : null,
    }),
  };
}
