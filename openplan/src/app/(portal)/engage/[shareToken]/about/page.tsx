import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPortalForPage, requestedLocaleFrom } from "../portal-for-page";
import { PortalContextPage } from "@/components/engagement/portal-context-page";
import { ClosedCampaignPage, closedCampaignTitle } from "../closed-campaign";
import { PORTAL_LOCALE_QUERY_PARAM } from "@/lib/engagement/portal-i18n/locales";
import {
  portalRequestedView,
  portalSearchString,
  portalSearchStringWithoutView,
  type PortalSearchParams,
} from "@/lib/engagement/portal-search-params";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ shareToken: string }>;
  searchParams?: Promise<PortalSearchParams>;
}): Promise<Metadata> {
  const { shareToken } = await params;
  const resolvedSearch = searchParams ? await searchParams : undefined;
  const loaded = await loadPortalForPage(shareToken, {
    requestedLocale: requestedLocaleFrom(resolvedSearch),
  });

  if (!loaded) {
    return { title: "Engagement portal", robots: { index: false, follow: false } };
  }
  if (loaded.closed) {
    // No campaign title or description: a closed campaign shows a notice only.
    return {
      title: closedCampaignTitle(createPortalTranslator(loaded.messages)).sentence,
      robots: { index: false, follow: false },
    };
  }
  const { bundle } = loaded;

  const translator = createPortalTranslator(bundle.messages);
  const title = bundle.campaignText.title.text || "Community engagement";
  const description =
    bundle.campaignText.publicDescription?.text.trim() ||
    bundle.campaignText.summary?.text.trim() ||
    translator.t("page.defaultDescription");

  /*
    THE CANONICAL POINTS AT THE MAP, not at this page. This is the same
    consultation reached a second way — one URL, two depths — and telling a
    crawler otherwise would index the context page as a separate consultation
    and send residents to the one WITHOUT the map. The language stays on it for
    the reason it stays on every canonical here: the Spanish portal is not the
    same page as the English one.
  */
  const canonical =
    bundle.locale.source === "url"
      ? `/engage/${shareToken}?${PORTAL_LOCALE_QUERY_PARAM}=${bundle.locale.locale}`
      : `/engage/${shareToken}`;

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical, type: "website", locale: bundle.locale.bcp47 },
    robots: { index: false, follow: false },
  };
}

/**
 * EVERYTHING THE MAP IS NOT — one real link away from it.
 *
 * The hero, the three facts, the moderation posture, the four tabs (the classic
 * submission form, the survey, the community feed with its per-comment
 * translation and support votes, the close-the-loop record), the topic
 * descriptions, the email subscription and the accessibility contact. This is
 * the page that used to live at `/engage/<token>`, unchanged apart from the way
 * back to the map at the top.
 *
 * IT IS ALSO THE NO-JAVASCRIPT FALLBACK. The map needs JavaScript; the `<form>`
 * inside `PublicEngagementPortal` does not, and the link that reaches this page
 * is a plain anchor. A resident whose phone never runs the bundle still meets a
 * complete way to take part.
 */
/**
 * EVERYTHING THE MAP IS NOT — one real link away from it.
 *
 * The page itself is `PortalContextPage`, shared with the operator preview so
 * the two cannot drift; this route resolves the campaign and says where its two
 * navigational links point.
 */
export default async function PublicEngagementAboutPage({
  params,
  searchParams,
}: {
  params: Promise<{ shareToken: string }>;
  searchParams?: Promise<PortalSearchParams>;
}) {
  const { shareToken } = await params;
  const resolvedSearch = searchParams ? await searchParams : undefined;

  const loaded = await loadPortalForPage(shareToken, {
    requestedLocale: requestedLocaleFrom(resolvedSearch),
  });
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

  const search = portalSearchString(resolvedSearch);
  // The way back to the map does not carry which part of this page was open.
  const mapSearch = portalSearchStringWithoutView(resolvedSearch);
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
