/** The public map, embedded map and staff preview share the same data.
 * Routes supply the details and language paths, contact notice and preview mode.
 * Resolve the engine on the server using the same public configuration as the client. */

import type { PublicPortalBundle } from "@/lib/engagement/public-portal-data";
import type { PortalMapFraming } from "@/lib/engagement/public-portal-data";
import type { PortalText } from "@/lib/engagement/portal-i18n/operator-text";
import type { PortalMessageBundle } from "@/lib/engagement/portal-i18n/translator";
import type { ParticipantContextLayerSet } from "@/lib/engagement/context-layers";
import type { PublicBasemapChoice, PublicBasemapId } from "@/lib/cartographic/basemaps";
import type { PublicMapShellItem } from "@/components/engagement/public-map-shell";
import type { SidebarCategory } from "@/components/engagement/public-map-sidebar";
import { resolvePublicBasemapConfig } from "@/lib/cartographic/basemaps";
import { resolvePublicMapboxToken } from "@/lib/mapbox/public-token";
import { groupApprovedItems } from "@/lib/engagement/approved-item-grouping";
import { placeSearchEnabled } from "@/lib/engagement/place-search";
import { OPEN_MAP_STYLE_ENV, resolveOpenMapStyleUrl } from "@/lib/cartographic/open-map-style";
import {
  resolveParticipantCategoryColors,
  UNCATEGORIZED_MAP_COLOR,
} from "@/lib/engagement/participant-category-colors";

export type PortalMapShellProps = {
  shareToken: string;
  configurationVersionId?: string | null;
  acceptingSubmissions: boolean;
  categories: SidebarCategory[];
  items: PublicMapShellItem[];
  readFailures: { comments: boolean; categories: boolean; survey?: boolean; closeLoop: boolean; project: boolean };
  demographicsEnabled: boolean;
  emailUpdatesAvailable: boolean;
  timeZone: string;
  mapFraming: PortalMapFraming;
  contextLayers: ParticipantContextLayerSet | null;
  messages: PortalMessageBundle;
  campaignTitle: PortalText;
  campaignDescription: PortalText | null;
  detailsContents: { survey: boolean; comments: boolean; closeLoop: boolean };
  mapAvailable: boolean;
  /** "Find a street or place" on the map: a map, and the operator has not switched it off. */
  placeSearchAvailable: boolean;
  basemapChoices: readonly PublicBasemapChoice[];
  defaultBasemapId: PublicBasemapId | null;
};

/**
 * Everything about a resident's map surface that does not depend on which door
 * they came through.
 *
 * `env` is an argument only so a test can drive the basemap configuration; every
 * caller in the product omits it and gets `process.env`.
 */
export function buildPortalMapShellProps(
  bundle: PublicPortalBundle,
  options: { env?: Record<string, string | undefined> } = {}
): PortalMapShellProps {
  const env = options.env ?? process.env;
  const { acceptingSubmissions, campaignText, messages, portalProps } = bundle;

  const mapboxToken = resolvePublicMapboxToken(
    env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN,
    env.NEXT_PUBLIC_MAPBOX_TOKEN
  );

  /*
    WHICH MAP BACKGROUNDS THIS DEPLOYMENT OFFERS, and which one opens first.
    With no token the resolver returns no choices at all, because a background
    picker over a map that does not exist is a control that lies about what it
    does.
  */
  const basemapConfig = resolvePublicBasemapConfig({ mapboxToken, env });

  // Replies belong to a thread, not to a place: a reply inherits no geometry and
  // showing one as its own pin would double-count a conversation on the map.
  const { topLevel, repliesByParent } = groupApprovedItems(
    portalProps.approvedItems.map((item) => ({ ...item, parentItemId: item.parentItemId ?? null }))
  );

  // Each pin in its topic's colour. A comment whose topic was since deleted
  // reads as having no topic, not as a topic the resident cannot find.
  const categoryColors = resolveParticipantCategoryColors(portalProps.categories);

  // The team's published responses, filed under each comment they answer.
  const responsesByItem = new Map<string, NonNullable<PublicMapShellItem["teamResponses"]>>();
  for (const entry of portalProps.closeLoopEntries) {
    for (const itemId of entry.sourceItemIds ?? []) {
      const bucket = responsesByItem.get(itemId) ?? [];
      bucket.push({ id: entry.id, themeTitleText: entry.themeTitleText, weDidText: entry.weDidText });
      responsesByItem.set(itemId, bucket);
    }
  }
  const mapItems: PublicMapShellItem[] = topLevel.map((item) => {
    const categoryId = item.categoryId && categoryColors.has(item.categoryId) ? item.categoryId : null;
    return {
      ...item,
      categoryId,
      color: categoryId ? categoryColors.get(categoryId) : UNCATEGORIZED_MAP_COLOR,
      replyCount: repliesByParent.get(item.id)?.length ?? 0,
      replies: (repliesByParent.get(item.id) ?? []).map((reply) => ({
        id: reply.id,
        body: reply.body,
        submittedBy: reply.submittedBy,
        createdAt: reply.createdAt,
      })),
      teamResponses: responsesByItem.get(item.id) ?? [],
    };
  });

  /*
    WHAT IS BEHIND THE ONE DOOR, computed rather than written, because the label
    on it names these things by name. A door that says "See the survey" beside a
    campaign with no survey is a small lie that costs a resident a tap; a door
    that says "About this project" beside a campaign that HAS one costs the
    survey.

    A failed survey or close-the-loop read counts toward its hint on purpose: a
    read that failed is not a campaign with no record, and understating it here
    would hide a section that exists.
  */
  const detailsContents = {
    survey: portalProps.surveyQuestions.length > 0 || Boolean(portalProps.readFailures.survey),
    comments: topLevel.length > 0,
    closeLoop: portalProps.closeLoopEntries.length > 0 || portalProps.readFailures.closeLoop,
  };

  return {
    shareToken: portalProps.shareToken,
    configurationVersionId: portalProps.configurationVersionId,
    acceptingSubmissions,
    categories: portalProps.categories.map((category) => ({
      ...category,
      color: categoryColors.get(category.id) ?? null,
    })),
    items: mapItems,
    readFailures: portalProps.readFailures,
    demographicsEnabled: portalProps.demographicsEnabled,
    emailUpdatesAvailable: portalProps.emailUpdatesAvailable,
    timeZone: portalProps.timeZone,
    mapFraming: portalProps.mapFraming,
    contextLayers: portalProps.contextLayers,
    messages,
    campaignTitle: campaignText.title,
    campaignDescription: campaignText.publicDescription ?? campaignText.summary ?? null,
    detailsContents,
    // A Mapbox key, or the operator's own MapLibre style when there is none.
    mapAvailable: Boolean(mapboxToken) || Boolean(resolveOpenMapStyleUrl(env[OPEN_MAP_STYLE_ENV])),
    placeSearchAvailable: Boolean(mapboxToken) && placeSearchEnabled(env),
    basemapChoices: basemapConfig.choices,
    defaultBasemapId: basemapConfig.defaultId,
  };
}
