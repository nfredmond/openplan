import { notFound } from "next/navigation";
import { loadPortalForPage } from "./portal-for-page";
import { PublicMapShell } from "@/components/engagement/public-map-shell";
import {
  PortalLanguageNotice,
  PortalLanguagePicker,
} from "@/components/engagement/portal-language-picker";
import { PortalAccessibilityNotice } from "@/components/engagement/portal-accessibility-notice";
import { ClosedCampaignPage } from "./closed-campaign";
import {
  portalSearchString,
  type PortalSearchParams,
} from "@/lib/engagement/portal-search-params";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { buildPortalMapShellProps } from "@/lib/engagement/portal-surface-props";

export { generateMetadata } from "./portal-for-page";

export default async function PublicEngagementMapPage({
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
        languagePickerPathname={`/engage/${shareToken}`}
        languagePickerSearch={portalSearchString(resolvedSearch)}
      />
    );
  }
  const { bundle } = loaded;

  const { campaign, campaignText, locale, messages } = bundle;
  const translator = createPortalTranslator(messages);

  const search = portalSearchString(resolvedSearch);
  const detailsHref = search
    ? `/engage/${shareToken}/about?${search}`
    : `/engage/${shareToken}/about`;

  const shellProps = buildPortalMapShellProps(bundle);

  return (
    // `dir` and `lang` sit on the participant surface's OWN wrapper, never on
    // the app shell: the shell is shared with the untranslated operator console
    // and must not flip.
    <div dir={locale.direction} lang={locale.bcp47}>
      <PublicMapShell
        {...shellProps}
        detailsHref={detailsHref}
        languageChrome={
          <div className="flex flex-col gap-2">
            <PortalLanguagePicker
              locale={locale}
              messages={messages}
              pathname={`/engage/${shareToken}`}
              search={search}
            />
            <PortalLanguageNotice locale={locale} messages={messages} />
          </div>
        }
        /*
          INSIDE THE SHELL, not after it. It used to be a sibling below
          `PublicMapShell`, whose map branch is a `h-dvh` grid with
          `overflow-hidden` — so the one route out for a resident who cannot use
          the map started exactly one viewport down, under a full-screen map that
          swallows a drag, with nothing on screen suggesting it was there. On the
          page this replaced it sat at the end of an ordinary scrolling document,
          where scrolling reached it. The shell puts it at the end of the RAIL,
          which is the scrolling document on this surface.
        */
        accessibilityNotice={
          <PortalAccessibilityNotice
            contactLabel={campaignText.accessibilityContactLabel}
            alternateFormats={campaignText.accessibilityAlternateFormats}
            email={campaign.accessibility_contact_email}
            phone={campaign.accessibility_contact_phone}
            translator={translator}
          />
        }
      />
    </div>
  );
}
