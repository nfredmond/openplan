import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/**
 * The model row for this request, read once with the signed-in user's own
 * client and shared by `[modelId]/layout.tsx` and `page.tsx` through React's
 * per-request cache.
 */
export const loadModelRowForRequest = cache(async (modelId: string) => {
  const supabase = await createClient();
  return supabase
    .from("models")
    .select(
      "id, workspace_id, project_id, scenario_set_id, title, model_family, status, config_version, owner_label, horizon_label, assumptions_summary, input_summary, output_summary, summary, config_json, last_validated_at, last_run_recorded_at, created_at, updated_at"
    )
    .eq("id", modelId)
    .maybeSingle();
});
