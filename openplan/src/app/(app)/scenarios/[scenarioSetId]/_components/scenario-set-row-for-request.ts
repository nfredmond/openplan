import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/**
 * The scenario set row for this request, read once with the signed-in user's own
 * client and shared by `[scenarioSetId]/layout.tsx` and `page.tsx` through React's
 * per-request cache.
 */
export const loadScenarioSetRowForRequest = cache(async (scenarioSetId: string) => {
  const supabase = await createClient();
  return supabase
    .from("scenario_sets")
    .select(
      "id, workspace_id, project_id, title, summary, planning_question, status, baseline_entry_id, created_at, updated_at"
    )
    .eq("id", scenarioSetId)
    .maybeSingle();
});
