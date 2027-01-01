import { notFound } from "next/navigation";
import { loadPortalForPage } from "../portal-for-page";
import { PortalContextPage } from "@/components/engagement/portal-context-page";
import { ClosedCampaignPage } from "../closed-campaign";
import {
  portalContextSearchParams,
  portalRequestedView,
  portalSearchString,
  portalSearchStringWithoutView,
  type PortalSearchParams,
} from "@/lib/engagement/portal-search-params";

export { generateMetadata } from "../portal-for-page";

export default async function PublicEngagementAboutPage({
  params,
  searchParams,
}: {
  params: Promise<{ shareToken: string }>;
  searchParams?: Promise<PortalSearchParams>;
}) {
  const { shareToken } = await params;
  const resolvedSearch = searchParams ? await searchParams : undefined;

  const loaded = await loadPortalForPage(shareToken, resolvedSearch);
  if (!loaded) {
    notFound();
  }

  // The comment period has ended: a notice, and nothing from the campaign.
  if (loaded.closed) {
    return (
      <ClosedCampaignPage
        shareToken={loaded.shareToken}
        locale={loaded.locale}
        messages={loaded.messages}
        languagePickerPathname={`/engage/${shareToken}/about`}
        languagePickerSearch={portalSearchString(resolvedSearch)}
      />
    );
  }
  const { bundle } = loaded;

  const context = portalContextSearchParams(resolvedSearch, bundle.portalProps);
  const search = portalSearchString(context);
  // The way back to the map does not carry which part of this page was open.
  const mapSearch = portalSearchStringWithoutView(context);
  const mapHref = mapSearch ? `/engage/${shareToken}?${mapSearch}` : `/engage/${shareToken}`;

  return (
    <PortalContextPage
      bundle={bundle}
      backHref={mapHref}
      languagePickerPathname={`/engage/${shareToken}/about`}
      languagePickerSearch={search}
      initialView={portalRequestedView(resolvedSearch)}
    />
  );
}
