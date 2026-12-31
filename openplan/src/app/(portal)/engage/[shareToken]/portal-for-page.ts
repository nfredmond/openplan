import type { Metadata } from "next";
import { cache } from "react";
import { closedCampaignTitle } from "./closed-campaign";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { resolvePortalForRequest } from "./portal-resolution-for-request";
import { PORTAL_LOCALE_QUERY_PARAM } from "@/lib/engagement/portal-i18n/locales";
import { portalRequestedLocale, type PortalSearchParams } from "@/lib/engagement/portal-search-params";
import {
  finishPublicPortalResult,
  PortalReadUnavailableError,
  type PublicPortalBundle,
} from "@/lib/engagement/public-portal-data";
import type { ResolvedPortalLocale } from "@/lib/engagement/portal-i18n/locales";
import type { PortalMessageBundle } from "@/lib/engagement/portal-i18n/translator";

// React shares this work between the page and its metadata for one request.
// Pass the raw language choice so unsupported requests keep their disclosure.
const readPortal = cache(async (shareToken: string, requestedLocale: string | null): Promise<
  | { closed: false; bundle: PublicPortalBundle }
  | { closed: true; shareToken: string; locale: ResolvedPortalLocale; messages: PortalMessageBundle }
  | null
> => {
  const resolution = await resolvePortalForRequest(shareToken);
  const result = await finishPublicPortalResult(resolution, { requestedLocale });
  if (result.status === "unreadable") throw new PortalReadUnavailableError(result.error.message);
  if (result.status === "ok") return { closed: false, bundle: result.bundle };
  if (result.status === "closed" && resolution.status === "closed") {
    return { closed: true, shareToken: resolution.shareToken, locale: result.locale, messages: result.messages };
  }
  return null;
});

export function loadPortalForPage(shareToken: string, search?: PortalSearchParams) {
  return readPortal(shareToken, portalRequestedLocale(search, PORTAL_LOCALE_QUERY_PARAM));
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ shareToken: string }>;
  searchParams?: Promise<PortalSearchParams>;
}): Promise<Metadata> {
  const { shareToken } = await params;
  const loaded = await loadPortalForPage(shareToken, await searchParams);
  const robots = { index: false, follow: false };
  if (!loaded) return { title: "Engagement portal", robots };
  if (loaded.closed) {
    return { title: closedCampaignTitle(createPortalTranslator(loaded.messages)).sentence, robots };
  }

  const { campaignText, locale, messages, acceptingSubmissions } = loaded.bundle;
  // Match the visible description. The summary can contain internal notes.
  const title = campaignText.title.text || "Community engagement";
  const description =
    campaignText.publicDescription?.text.trim() ||
    campaignText.summary?.text.trim() ||
    createPortalTranslator(messages).t(acceptingSubmissions ? "page.defaultDescription" : "page.submissionsClosed");

  // Both links identify the map in the language the resident chose.
  const canonical = locale.source === "url"
    ? `/engage/${shareToken}?${PORTAL_LOCALE_QUERY_PARAM}=${locale.locale}`
    : `/engage/${shareToken}`;

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical, type: "website", locale: locale.bcp47 },
    robots,
  };
}
