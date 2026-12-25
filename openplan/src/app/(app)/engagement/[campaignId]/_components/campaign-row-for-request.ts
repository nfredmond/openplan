import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/**
 * The campaign row for this request, read once with the signed-in user's own
 * client and shared by `[campaignId]/layout.tsx` and `page.tsx` through React's
 * per-request cache. Row security decides what comes back: a campaign in another
 * workspace reads exactly like one that does not exist. The layout needs the
 * answer before `loading.tsx` starts the stream, so a missing campaign can
 * answer 404; sharing the read means that check adds no query to the page. A link
 * prefetch runs it too; see `requireRecordRow` for that cost.
 */
export const loadCampaignRowForRequest = cache(async (campaignId: string) => {
  const supabase = await createClient();
  return supabase
    .from("engagement_campaigns")
    .select("id, workspace_id, project_id, rtp_cycle_id, rtp_cycle_chapter_id, title, summary, status, configuration_version_id, engagement_type, participation_starts_at, participation_ends_at, share_token, public_description, allow_public_submissions, submissions_closed_at, demographics_enabled, representativeness_json, ai_synthesis_json, ai_synthesized_at, created_at, updated_at, accessibility_contact_label, accessibility_contact_email, accessibility_contact_phone, accessibility_alternate_formats")
    .eq("id", campaignId)
    .maybeSingle();
});
