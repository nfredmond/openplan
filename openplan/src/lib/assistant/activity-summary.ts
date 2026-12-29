import { z } from "zod";
import { kbDocumentDayBounds } from "@/lib/knowledge-base/document-list-filters";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { WORKSPACE_ROSTER_LIMIT, loadWorkspaceRoster, type RosterServiceClient } from "@/lib/workspaces/roster";

export type AssistantActionExecutionRow = {
  id: string;
  workspace_id: string;
  action_kind: string;
  approval: "safe" | "review" | "approval_required";
  outcome: "succeeded" | "failed";
  execution_source: string | null;
  actor_kind?: string | null;
  actor_agent_id?: string | null;
  approved_by_user_id?: string | null;
  approved_at?: string | null;
  started_at: string;
  completed_at: string;
};

// Keep private input, hashes, approval credentials and error text out of both reads.
export const ASSISTANT_ACTIVITY_SELECT_CORE =
  "id, workspace_id, action_kind, audit_event, approval, outcome, execution_source, started_at, completed_at";
export const ASSISTANT_ACTIVITY_AUTHORSHIP_COLUMNS =
  "actor_kind, actor_agent_id, approved_by_user_id, approved_at";
export const ASSISTANT_ACTIVITY_SELECT = `${ASSISTANT_ACTIVITY_SELECT_CORE}, ${ASSISTANT_ACTIVITY_AUTHORSHIP_COLUMNS}`;

export type ActivitySearch = Record<string, string | string[] | undefined>;

const filterSchema = z.object({
  from: z.string().default(""),
  to: z.string().default(""),
  outcome: z.enum(["", "failed", "succeeded"]).default(""),
  beforeStart: z.string().datetime({ offset: true }).optional(),
  beforeId: z.string().uuid().optional(),
});

export function activityFilters(search: ActivitySearch, timeZone: string) {
  const parsed = filterSchema.safeParse(search);
  if (!parsed.success) return null;
  const { from, to, outcome, beforeStart, beforeId } = parsed.data;
  const start = from && kbDocumentDayBounds(from, timeZone)?.from;
  const end = to && kbDocumentDayBounds(to, timeZone)?.before;
  if ((from && !start) || (to && !end) || (from && to && from > to) || Boolean(beforeStart) !== Boolean(beforeId)) {
    return null;
  }
  return { from, to, start, end, outcome, beforeStart, beforeId };
}

type ReadError = { message: string; code?: string | null };
type ActivityQuery = {
  eq(column: string, value: string): ActivityQuery;
  gte(column: string, value: string): ActivityQuery;
  lt(column: string, value: string): ActivityQuery;
  or(filter: string): ActivityQuery;
  order(column: string, options: { ascending: boolean }): ActivityQuery;
  range(from: number, to: number): PromiseLike<{
    data: AssistantActionExecutionRow[] | null;
    error: ReadError | null;
    count: number | null;
  }>;
};

export function recordedApproval(row: AssistantActionExecutionRow) {
  return row.approved_by_user_id && row.approved_at
    ? { by: row.approved_by_user_id, at: row.approved_at }
    : null;
}

const ACTION_KIND_LABELS: Record<string, string> = {
  generate_report_artifact: "Generate report artifact",
  create_rtp_packet_record: "Create RTP packet record",
  create_funding_opportunity: "Create funding opportunity",
  create_project_funding_profile: "Create project funding profile",
  update_funding_opportunity_decision: "Update funding opportunity decision",
  link_billing_invoice_funding_award: "Link billing invoice to funding award",
  create_project_record: "Create project record",
  record_stage_gate_hold: "Record stage-gate hold",
  refresh_gtfs_feed: "Refetch transit feed",
  launch_model_run: "Re-queue model run",
  create_survey_question_draft: "Draft a survey question (unpublished)",
  create_rtp_horizon_bands_from_cycle_horizon: "Scaffold plan horizon periods",
};

export function formatActionKindLabel(actionKind: string) {
  const known = ACTION_KIND_LABELS[actionKind];
  if (typeof known === "string") return known;

  const humanized = actionKind.split("_").filter(Boolean).join(" ");
  return humanized.length > 0 ? humanized.slice(0, 1).toUpperCase() + humanized.slice(1) : actionKind;
}

/**
 * Who composed the action, or null when the record cannot say. The same table
 * holds what members save by hand, so a row is not the agent's by default.
 */
export function activityAuthor(row: Pick<AssistantActionExecutionRow, "actor_kind" | "execution_source">) {
  if (row.actor_kind === "planner_agent") return "planner_agent" as const;
  // The migration defaulted existing rows to user, even for older agent links.
  if (row.actor_kind === "user" && row.execution_source === "manual") return "member" as const;
  return null;
}

/**
 * Whether the row needed someone's approval. A member's own save needs none,
 * and neither does a safe or review action. Null when the record cannot say
 * who acted, so a missing approval is never implied on a normal row.
 */
export function approvalNeeded(
  row: Pick<AssistantActionExecutionRow, "actor_kind" | "execution_source" | "approval">
): boolean | null {
  const author = activityAuthor(row);
  if (author === "member" || row.approval !== "approval_required") return false;
  return author ? true : null;
}

/**
 * Names recorded approvers by email, never by account id. The roster helper
 * confirms the caller's own membership before it reads anyone else. A person
 * who has left is said to have left. A failed or capped lookup names no one.
 */
export async function loadApproverNames(
  callerId: string,
  workspaceId: string,
  rows: readonly AssistantActionExecutionRow[]
) {
  let roster: Awaited<ReturnType<typeof loadWorkspaceRoster>> | null = null;
  if (rows.some(recordedApproval)) {
    try {
      roster = await loadWorkspaceRoster(
        createServiceRoleClient() as unknown as RosterServiceClient, callerId, workspaceId
      );
    } catch {
      roster = null;
    }
  }
  return (userId: string): { email: string | null; former: boolean } => {
    if (!roster?.ok) return { email: null, former: false };
    const member = roster.members.find((entry) => entry.userId === userId);
    return {
      email: member?.email ?? null,
      former: !member && roster.members.length < WORKSPACE_ROSTER_LIMIT,
    };
  };
}

/** The screen stops at one page. A download must exhaust the same query. */
export async function loadAssistantActivityRows(
  supabase: { from(table: string): unknown },
  params: {
    workspaceId: string;
    filters?: NonNullable<ReturnType<typeof activityFilters>>;
    limit: number | null;
  }
) {
  const table = supabase.from("assistant_action_executions") as {
    select(columns: string, options: { count: "exact" }): ActivityQuery;
  };
  const filters = params.filters;
  let authorshipAvailable = true;
  const query = (from: number, to: number) => {
    const columns = authorshipAvailable ? ASSISTANT_ACTIVITY_SELECT : ASSISTANT_ACTIVITY_SELECT_CORE;
    const read = table.select(columns, { count: "exact" }).eq("workspace_id", params.workspaceId);
    if (filters?.start) read.gte("started_at", filters.start);
    if (filters?.end) read.lt("started_at", filters.end);
    if (filters?.outcome) read.eq("outcome", filters.outcome);
    // Only a validated ISO instant and UUID reach the PostgREST expression.
    // Preserve database precision, including ties below one millisecond.
    if (filters?.beforeStart && filters.beforeId) {
      read.or(`started_at.lt.${filters.beforeStart},and(started_at.eq.${filters.beforeStart},id.lt.${filters.beforeId})`);
    }
    return read.order("started_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
  };

  const incomplete = { message: "The action history could not be read in full." };
  const ids = new Set<string>();
  let total: number | null = null;
  const result = await readEveryPageAsResult<AssistantActionExecutionRow, ReadError>(async (from, to) => {
    if (total !== null && from === Math.min(total, params.limit ?? total)) return { data: [], error: null };
    const last = params.limit === null ? to : Math.min(to, params.limit - 1);
    let page = await query(from, last);
    // Older installations lack authorship. Never retry a permission or
    // transport failure as a less informative report.
    if (from === 0 && page.error && /actor_kind|actor_agent_id|approved_by_user_id|approved_at/i.test(page.error.message)
        && (page.error.code === "42703" || page.error.code === "PGRST204" || /does not exist/i.test(page.error.message))) {
      authorshipAvailable = false;
      page = await query(from, last);
    }
    if (page.error) return { data: null, error: page.error };
    const { data, count } = page;
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count) ||
        (total !== null && count !== total) || from + data.length > count ||
        from + data.length > last + 1 || (!data.length && from < count)) {
      return { data: null, error: incomplete };
    }
    total = count;
    for (const row of data) {
      if (!row.id || ids.has(row.id) || row.workspace_id !== params.workspaceId) return { data: null, error: incomplete };
      ids.add(row.id);
    }
    return { data, error: null };
  }, incomplete.message);
  return {
    ...result,
    authorshipAvailable: !result.error && authorshipAvailable,
    hasMore: !result.error && total !== null && ids.size < total,
  };
}

export type AssistantActivitySummary = {
  total: number;
  byOutcome: Record<string, number>;
  byActionKind: Record<string, number>;
  approvalGated: number;
  failed: number;
};

export function buildAssistantActivitySummary(
  executions: Pick<AssistantActionExecutionRow, "action_kind" | "approval" | "outcome" | "actor_kind" | "execution_source">[]
): AssistantActivitySummary {
  return executions.reduce<AssistantActivitySummary>(
    (summary, execution) => {
      summary.total += 1;
      summary.byOutcome[execution.outcome] = (summary.byOutcome[execution.outcome] ?? 0) + 1;
      summary.byActionKind[execution.action_kind] = (summary.byActionKind[execution.action_kind] ?? 0) + 1;
      // A member's own save of the same kind of record needed no approval.
      if (approvalNeeded(execution) !== false) summary.approvalGated += 1;
      if (execution.outcome === "failed") summary.failed += 1;
      return summary;
    },
    { total: 0, byOutcome: {}, byActionKind: {}, approvalGated: 0, failed: 0 }
  );
}
