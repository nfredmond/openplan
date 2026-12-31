import { profileFields } from "./funding-read-fields";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkedFundingRead } from "@/lib/grants/award-handoff";

/** Only a counted empty array establishes absence. A missing body also gives maybeSingle() a null row. */
export async function readProjectFundingProfile(client: Pick<SupabaseClient, "from">, projectId: string) {
  const result = checkedFundingRead(await client.from("project_funding_profiles")
    .select("id, project_id, funding_need_amount, local_match_need_amount, notes, updated_at", { count: "exact" })
    .eq("project_id", projectId)
    .limit(1));
  const error: { message: string; code?: string | null } | null = result.error;
  if (error) return { data: null, error };
  if (result.count !== 0 && result.count !== 1) {
    return { data: null, error: { code: null, message: "Multiple funding profiles returned for one project." } };
  }
  const row = result.data?.[0];
  if (result.count === 1 && (!profileFields.safeParse(row).success || row?.project_id !== projectId)) {
    return { data: null, error: { code: null, message: "The project funding profile could not be verified." } };
  }
  return { data: row ?? null, error: null };
}
