import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortalContextPage } from "@/components/engagement/portal-context-page";
import { PortalSubmissionForm } from "@/components/engagement/portal-submission-form";
import { PublicMapFeedPanel } from "@/components/engagement/public-map-feed";
import { PublicMapPlaceSearch } from "@/components/engagement/public-map-place-search";
import { buildPortalMessageBundle, EN_PORTAL_MESSAGES, type PortalMessageKey } from "@/lib/engagement/portal-i18n/messages";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import type { PublicPortalBundle } from "@/lib/engagement/public-portal-data";

// These tests render the real consumers. Maps are disabled because the subject
// is text, native option children and editable-value attributes, not WebGL.
vi.mock("@/lib/maps/map-engine", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/maps/map-engine")>(),
  deploymentMapEngine: () => ({ kind: "none" }),
}));

afterEach(cleanup);

function partialArabic(keys: PortalMessageKey[]) {
  const locale = resolvePortalLocale({ requested: "ar" });
  const messages = buildPortalMessageBundle(locale);
  // Deliberately partial consumer fixture. Eligibility under an actual English
  // edit has separate coverage in portal-message-freshness.test.tsx.
  for (const key of keys) {
    messages.messages[key] = EN_PORTAL_MESSAGES[key];
    messages.fallbackKeys.push(key);
  }
  return { locale, messages, translator: createPortalTranslator(messages) };
}

function aboutBundle(acceptingSubmissions: boolean): PublicPortalBundle {
  const { locale, messages } = partialArabic(["page.submissionsOpen", "page.submissionsClosed"]);
  return {
    campaign: {
      id: "fixture", workspace_id: "fixture", project_id: null, title: "Fixture consultation",
      summary: null, public_description: null, status: "active", engagement_type: "map_feedback",
      allow_public_submissions: acceptingSubmissions, submissions_closed_at: null,
      demographics_enabled: false, updated_at: "2026-10-19T00:00:00Z",
      accessibility_contact_label: null, accessibility_contact_email: null,
      accessibility_contact_phone: null, accessibility_alternate_formats: null,
    },
    project: null, acceptingSubmissions, locale, messages,
    campaignText: {
      title: { text: "Fixture consultation", provenance: "operator", textLocale: "en", textLocaleStated: true, requestedLocale: "ar", model: null },
      summary: null, publicDescription: null, accessibilityContactLabel: null, accessibilityAlternateFormats: null,
    },
    portalProps: {
      shareToken: "fixture", acceptingSubmissions, categories: [], approvedItems: [],
      readFailures: { comments: false, categories: false, closeLoop: false, project: false },
      engagementType: "map_feedback", demographicsEnabled: false, projectContext: null,
      surveyQuestions: [], closeLoopEntries: [], emailUpdatesAvailable: false,
      mapFraming: { view: null, origin: "none", originLabel: null, unreadable: [], summary: "Fixture without an area", unreadableNote: null, submissionRule: null },
      contextLayers: { layers: [], readFailure: null }, locale, messages,
    },
  };
}

describe("R3 participant consumer corrections", () => {
  it.each([true, false])("renders the actual About status branch when acceptingSubmissions=%s", (accepting) => {
    render(<PortalContextPage bundle={aboutBundle(accepting)} backHref="/engage/fixture" languagePickerPathname="/engage/fixture/about" languagePickerSearch="lang=ar" previewMode />);
    const header = screen.getByTestId("portal-context-header");
    const key = accepting ? "page.submissionsOpen" : "page.submissionsClosed";
    const status = within(header).getByText(EN_PORTAL_MESSAGES[key]);
    expect(status).toHaveAttribute("lang", "en");
    expect(status).toHaveAttribute("dir", "ltr");
    expect(within(header).queryByText(EN_PORTAL_MESSAGES[accepting ? "page.submissionsClosed" : "page.submissionsOpen"])).toBeNull();
  });

  it("keeps resident location, title and name language unknown while labels keep their message language", () => {
    const { translator } = partialArabic(["portal.whereInWords", "portal.titleLabel", "portal.nameLabel"]);
    render(<div lang="ar" dir="rtl">
      <PortalSubmissionForm shareToken="fixture" acceptingSubmissions categories={[]} demographicsEnabled={false} translator={translator} place={{ source: "stage", geometry: null, onClearGeometry: () => {}, drawMode: "point", onDrawModeChange: () => {}, mapAvailable: false }} previewMode />
    </div>);
    const checkInput = (key: "portal.whereInWords" | "portal.titleLabel" | "portal.nameLabel", value: string) => {
      const input = screen.getByRole("textbox", { name: (name) => name.includes(EN_PORTAL_MESSAGES[key]) });
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveValue(value);
      expect(input).toHaveAttribute("lang", "");
      expect(input).toHaveAttribute("dir", "auto");
      const label = screen.getByText(EN_PORTAL_MESSAGES[key]);
      expect(label).toHaveAttribute("lang", "en");
      expect(label).toHaveAttribute("dir", "ltr");
    };
    const next = () => fireEvent.click(screen.getByRole("button", { name: translator.t("portal.next") }));
    checkInput("portal.whereInWords", "Near the school");
    next();
    fireEvent.change(screen.getByRole("textbox", { name: translator.t("portal.yourInput") }), { target: { value: "A nonsensitive fixture comment" } });
    next();
    checkInput("portal.titleLabel", "School crossing");
    next();
    checkInput("portal.nameLabel", "Fixture resident");
  });

  it("keeps resident body language unknown and gives all three demographic placeholders text children", () => {
    const { translator } = partialArabic(["portal.yourInputHint", "portal.preferNotToSay"]);
    const { container } = render(<PortalSubmissionForm shareToken="fixture" acceptingSubmissions categories={[]} demographicsEnabled translator={translator} place={{ source: "stage", geometry: null, onClearGeometry: () => {}, drawMode: "point", onDrawModeChange: () => {}, mapAvailable: false }} previewMode />);
    const next = () => fireEvent.click(screen.getByRole("button", { name: translator.t("portal.next") }));
    next();
    const body = screen.getByRole("textbox", { name: translator.t("portal.yourInput") });
    fireEvent.change(body, { target: { value: "هذا تعليق" } });
    expect(body).toHaveValue("هذا تعليق");
    expect(body).toHaveAttribute("lang", "");
    expect(body).toHaveAttribute("dir", "auto");
    expect(body).not.toHaveAttribute("placeholder");
    expect(body).toHaveAccessibleDescription(EN_PORTAL_MESSAGES["portal.yourInputHint"]);
    const hint = screen.getByText(EN_PORTAL_MESSAGES["portal.yourInputHint"]);
    expect(hint).toHaveAttribute("lang", "en");
    expect(hint).toHaveAttribute("dir", "ltr");
    next();
    next();
    for (const id of ["portal-demo-age", "portal-demo-language", "portal-demo-tenure"]) {
      const option = container.querySelector(`#${id} option[value=""]`);
      expect(option, id).not.toBeNull();
      expect(option).toHaveAttribute("lang", "en");
      expect(option).toHaveAttribute("dir", "ltr");
      expect(option?.textContent).toBe(EN_PORTAL_MESSAGES["portal.preferNotToSay"]);
      expect(option?.childElementCount).toBe(0);
    }
  });

  it("separates search labels from resident-written feed and place queries", () => {
    const { translator } = partialArabic(["portal.feedSearch", "portal.placeSearch"]);
    render(<div lang="ar" dir="rtl">
      <PublicMapFeedPanel open onClose={() => {}} items={[]} totalCount={1} readFailed={false} categories={[]} topicsInUse={[]} hiddenCategoryIds={[]} onToggleCategory={() => {}} query="هذا بحث" onQueryChange={() => {}} selectedItemId={null} onSelect={() => {}} onSupport={() => {}} hasVoted={() => false} previewMode translator={translator} />
      <PublicMapPlaceSearch token="fixture" translator={translator} getProximity={() => null} onChoose={() => {}} />
    </div>);
    const feed = screen.getByRole("searchbox", { name: EN_PORTAL_MESSAGES["portal.feedSearch"] });
    const place = screen.getByRole("combobox", { name: EN_PORTAL_MESSAGES["portal.placeSearch"] });
    fireEvent.change(place, { target: { value: "ش" } });
    expect(feed).toHaveValue("هذا بحث");
    expect(place).toHaveValue("ش");
    for (const input of [feed, place]) {
      expect(input).toHaveAttribute("lang", "");
      expect(input).toHaveAttribute("dir", "auto");
      expect(input).not.toHaveAttribute("placeholder");
      const copy = input.closest("label")?.querySelector('span[lang="en"][dir="ltr"]');
      expect(copy).not.toBeNull();
      expect(copy?.textContent).toBe(input === feed ? EN_PORTAL_MESSAGES["portal.feedSearch"] : EN_PORTAL_MESSAGES["portal.placeSearch"]);
    }
  });
});
