/**
 * The two things every portal surface needs out of a URL's query string.
 *
 * Both were written out three times — the map route, the context route, and now
 * the operator preview — and the copies had already begun to matter: the
 * language a resident asked for and the query string a link must preserve are
 * the same decision on every one of those surfaces, and a surface that forgot
 * either would silently answer in English or drop the rest of the URL.
 */

export type PortalSearchParams = Record<string, string | string[] | undefined>;

/**
 * The explicit language choice, out of the URL.
 *
 * A repeated `?lang=` (which a hand-edited or double-appended URL produces)
 * yields an array; the first entry wins rather than the request being refused.
 * A public link that somebody mangled must still open the consultation.
 */
export function portalRequestedLocale(
  searchParams: PortalSearchParams | undefined,
  key: string
): string | null {
  const raw = searchParams?.[key];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return typeof raw === "string" ? raw : null;
}

/**
 * The query string as the participant sees it, so a page's own links preserve
 * everything else that was on the URL.
 */
export function portalSearchString(searchParams: PortalSearchParams | undefined): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams ?? {})) {
    if (Array.isArray(value)) {
      for (const entry of value) params.append(key, entry);
    } else if (typeof value === "string") {
      params.set(key, value);
    }
  }
  return params.toString();
}

/**
 * WHICH PART OF THE PAGE BEHIND THE MAP A LINK OPENS.
 *
 * The map's one link is labelled for what it leads to: "Take the survey" or
 * "What the team did". The page behind it used to open on the comment form
 * whatever the label said, so a resident who pressed "Take the survey" met the
 * comment form again and had to find the survey behind a second tab. The label
 * and the address now come from one decision, and the page reads it back here.
 */
export const PORTAL_VIEW_QUERY_PARAM = "view";

export type PortalContextView = "survey" | "closeloop" | "feedback";

/** The id the page's tabs carry, so the link can land on them. */
export const PORTAL_SECTIONS_ANCHOR = "portal-sections";

/** The part of the page a URL asks for, or `null` for the page's own default. */
export function portalRequestedView(
  searchParams: PortalSearchParams | undefined
): PortalContextView | null {
  const raw = portalRequestedLocale(searchParams, PORTAL_VIEW_QUERY_PARAM);
  return raw === "survey" || raw === "closeloop" || raw === "feedback" ? raw : null;
}

/**
 * The query string without the part-of-the-page choice, for links that leave
 * the page: the way back to the map should not carry it.
 */
export function portalSearchStringWithoutView(searchParams: PortalSearchParams | undefined): string {
  return portalSearchString({ ...searchParams, [PORTAL_VIEW_QUERY_PARAM]: undefined });
}

/**
 * A link to the page behind the map that opens on the part it names. Everything
 * else on the address is kept, and a choice already on it is replaced.
 */
export function portalHrefForView(href: string, view: PortalContextView | null, anchor = PORTAL_SECTIONS_ANCHOR): string {
  if (!view) return href;
  const [withoutHash] = href.split("#");
  const queryAt = withoutHash.indexOf("?");
  const path = queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
  const params = new URLSearchParams(queryAt === -1 ? "" : withoutHash.slice(queryAt + 1));
  params.set(PORTAL_VIEW_QUERY_PARAM, view);
  return `${path}?${params.toString()}#${encodeURIComponent(anchor)}`;
}
