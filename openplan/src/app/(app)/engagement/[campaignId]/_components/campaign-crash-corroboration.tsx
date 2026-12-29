import { CrashCorroborationPanel } from "@/components/engagement/crash-corroboration-panel";
import {
  buildCrashCorroborationView,
  clampCrashProximityMeters,
  readNearbyCrashes,
} from "@/lib/engagement/crash-corroboration";
import type { createClient } from "@/lib/supabase/server";

/**
 * The collisions near this campaign's comments, read on their own so the rest of
 * the page never waits for them. The caller's own client does the read, so row
 * access decides which comments and collisions count.
 */
export async function CampaignCrashCorroboration({
  supabase,
  campaign,
  query,
  items,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  campaign: { id: string; workspace_id: string };
  query: Record<string, string | string[] | undefined>;
  items: Parameters<typeof buildCrashCorroborationView>[0]["items"];
}) {
  const radiusMeters = clampCrashProximityMeters(query.crashRadius);
  const result = await readNearbyCrashes(supabase, campaign.workspace_id, campaign.id, radiusMeters);
  return (
    <CrashCorroborationPanel
      {...buildCrashCorroborationView({ campaignId: campaign.id, query, radiusMeters, result, items })}
      moderationHref={`/engagement/${campaign.id}?tab=responses`}
    />
  );
}
