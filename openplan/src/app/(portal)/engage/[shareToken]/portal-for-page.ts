import { resolvePortalForRequest } from "./portal-resolution-for-request";
import { PORTAL_LOCALE_QUERY_PARAM } from "@/lib/engagement/portal-i18n/locales";
import { portalRequestedLocale, type PortalSearchParams } from "@/lib/engagement/portal-search-params";
import {
  finishPublicPortalResult,
  PortalReadUnavailableError,
  type PublicPortalBundle,
  type PublicPortalLocaleRequest,
} from "@/lib/engagement/public-portal-data";
import type { ResolvedPortalLocale } from "@/lib/engagement/portal-i18n/locales";
import type { PortalMessageBundle } from "@/lib/engagement/portal-i18n/translator";

export const requestedLocaleFrom = (searchParams: PortalSearchParams | undefined) =>
  portalRequestedLocale(searchParams, PORTAL_LOCALE_QUERY_PARAM);

/**
 * The campaign behind this address, or the fact that its comment period has
 * ended. A closed campaign comes back with the reader's language and nothing
 * from the campaign.
 *
 * `null` means no active or closed campaign carries the address, which is a
 * 404. A lookup that failed is raised, so the route's error page says the page
 * could not load instead of saying the consultation does not exist.
 */
export async function loadPortalForPage(
  shareToken: string,
  localeRequest: PublicPortalLocaleRequest
): Promise<
  | { closed: false; bundle: PublicPortalBundle }
  | { closed: true; shareToken: string; locale: ResolvedPortalLocale; messages: PortalMessageBundle }
  | null
> {
  // Resolved once per request and shared with `layout.tsx`, which answers 404
  // for an address that reaches nothing.
  const resolution = await resolvePortalForRequest(shareToken);
  const result = await finishPublicPortalResult(resolution, localeRequest);
  if (result.status === "unreadable") throw new PortalReadUnavailableError(result.error.message);
  if (result.status === "ok") return { closed: false, bundle: result.bundle };
  if (result.status === "closed" && resolution.status === "closed") return { closed: true, shareToken: resolution.shareToken, locale: result.locale, messages: result.messages };
  return null;
}
