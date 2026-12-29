import { z } from "zod";
import { kbDocumentDayBounds } from "@/lib/knowledge-base/document-list-filters";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";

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
  executions: Pick<AssistantActionExecutionRow, "action_kind" | "approval" | "outcome">[]
): AssistantActivitySummary {
  return executions.reduce<AssistantActivitySummary>(
    (summary, execution) => {
      summary.total += 1;
      summary.byOutcome[execution.outcome] = (summary.byOutcome[execution.outcome] ?? 0) + 1;
      summary.byActionKind[execution.action_kind] = (summary.byActionKind[execution.action_kind] ?? 0) + 1;
      if (execution.approval === "approval_required") summary.approvalGated += 1;
      if (execution.outcome === "failed") summary.failed += 1;
      return summary;
    },
    { total: 0, byOutcome: {}, byActionKind: {}, approvalGated: 0, failed: 0 }
  );
}
