import { getPublicPortalState, type PublicPortalCampaignLike } from "@/lib/engagement/public-portal";

/**
 * Create-success callout for the campaign console (rendered when the creator
 * lands here with `?created=1`). A fresh campaign is private, so this never
 * implies a live page.
 * Server-safe (no hooks).
 */
export function EngagementCampaignCreatedNotice({ campaign }: { campaign: PublicPortalCampaignLike }) {
  const portal = getPublicPortalState(campaign);

  return (
    <div className="mb-4 rounded-xl border border-emerald-400/35 bg-emerald-50/70 p-4 text-sm dark:border-emerald-900 dark:bg-emerald-950/20">
      <p className="font-semibold text-foreground">Campaign created.</p>
      <p className="mt-1 text-muted-foreground">
        {portal.isPubliclyReachable
          ? "Its public link is live."
          : "It is private until you publish it in Setup."}
      </p>
    </div>
  );
}
