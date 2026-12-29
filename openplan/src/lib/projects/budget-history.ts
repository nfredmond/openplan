import type { createClient } from "@/lib/supabase/server";

// Clears saved before `project_budget_clears` are known only by their text. Match both
// generated fields, including legacy $0.00 clears, without mistaking unrelated decisions for one.
const prefix = "Project budget of $";
const suffix = " cleared";
export const CLEARED_BUDGET_IMPACT = "No project budget is entered.";

export function isBudgetClear(row: { status: string; title: string; impact_summary: string | null }) {
  return row.status === "approved" && row.title.startsWith(prefix) && row.title.endsWith(suffix)
    && Boolean(row.impact_summary?.startsWith(`${CLEARED_BUDGET_IMPACT} Approved `));
}

/** Recorded clears whatever their text says now, and older ones by their text. Null means the history could not be verified. */
export async function readBudgetClear(supabase: Awaited<ReturnType<typeof createClient>>, projectId: string) {
  const worded = `and(title.like."${prefix}%${suffix}",impact_summary.like."${CLEARED_BUDGET_IMPACT} Approved %")`;
  const result = await supabase.from("project_decisions").select("id, project_budget_clears(decision_id)")
    .eq("project_id", projectId).eq("status", "approved").or(`project_budget_clears.not.is.null,${worded}`).limit(1).maybeSingle();
  // PostgREST's code for an embed it knows no link for: this installation has no table of clears yet.
  if (result.error?.code !== "PGRST200") return result.error ? null : Boolean(result.data);
  const older = await supabase.from("project_decisions").select("id")
    .eq("project_id", projectId).eq("status", "approved").or(worded).limit(1).maybeSingle();
  return older.error ? null : Boolean(older.data);
}
