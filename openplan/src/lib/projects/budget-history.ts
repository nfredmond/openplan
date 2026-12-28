import type { createClient } from "@/lib/supabase/server";

// Existing approved clears have no type column. Match both generated fields,
// including legacy $0.00 clears, without mistaking unrelated decisions for one.
const prefix = "Project budget of $";
const suffix = " cleared";
export const CLEARED_BUDGET_IMPACT = "No project budget is entered.";

export function isBudgetClear(row: { status: string; title: string; impact_summary: string | null }) {
  return row.status === "approved" && row.title.startsWith(prefix) && row.title.endsWith(suffix)
    && Boolean(row.impact_summary?.startsWith(`${CLEARED_BUDGET_IMPACT} Approved `));
}

/** Look beyond the bounded Record tab. Null means the history could not be verified. */
export async function readBudgetClear(supabase: Awaited<ReturnType<typeof createClient>>, projectId: string) {
  const { data, error } = await supabase.from("project_decisions").select("id")
    .eq("project_id", projectId).eq("status", "approved")
    .like("title", `${prefix}%${suffix}`).like("impact_summary", `${CLEARED_BUDGET_IMPACT} Approved %`)
    .limit(1).maybeSingle();
  return error ? null : Boolean(data);
}
