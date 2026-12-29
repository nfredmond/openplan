import { readPendingSchemaMissingColumn } from "@/lib/supabase/pending-schema";
import type { createClient } from "@/lib/supabase/server";

// Only untyped approved clears need both generated fields,
// including legacy $0.00 clears, without mistaking unrelated decisions for one.
const prefix = "Project budget of $";
const suffix = " cleared";
export const CLEARED_BUDGET_IMPACT = "No project budget is entered.";

export function isBudgetClear(row: { status: string; title: string; impact_summary: string | null; decision_kind?: string | null }) {
  if (row.status !== "approved") return false;
  if (row.decision_kind != null) return row.decision_kind === "budget_clear";
  return row.title.startsWith(prefix) && row.title.endsWith(suffix)
    && Boolean(row.impact_summary?.startsWith(`${CLEARED_BUDGET_IMPACT} Approved `));
}

/** Look beyond the bounded Record tab. Null means the history could not be verified. */
export async function readBudgetClear(supabase: Awaited<ReturnType<typeof createClient>>, projectId: string) {
  const approved = () => supabase.from("project_decisions").select("id")
    .eq("project_id", projectId).eq("status", "approved");
  const result = await approved()
    .or(`decision_kind.eq.budget_clear,and(decision_kind.is.null,title.like."${prefix}%${suffix}",impact_summary.like."${CLEARED_BUDGET_IMPACT} Approved %")`)
    .limit(1).maybeSingle();
  if (!result.error) return Boolean(result.data);
  if (readPendingSchemaMissingColumn(result.error.message, "project_decisions") !== "decision_kind") return null;
  const { data, error } = await approved()
    .like("title", `${prefix}%${suffix}`).like("impact_summary", `${CLEARED_BUDGET_IMPACT} Approved %`)
    .limit(1).maybeSingle();
  return error ? null : Boolean(data);
}
