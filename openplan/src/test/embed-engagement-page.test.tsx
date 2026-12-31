import { fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const loadPublicPortalBundle = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});

vi.mock("next/navigation", () => ({ notFound: () => notFoundMock() }));
/**
 * The LOADER is doubled; everything else in that module is the real thing.
 *
 * `PortalReadUnavailableError` in particular has to be the real class, or the
 * failed-lookup test below would be asserting against an error this file made up
 * — and a test that invents both halves of a contract proves neither.
 */
vi.mock("@/lib/engagement/public-portal-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/engagement/public-portal-data")>();
  return {
    ...actual,
    loadPublicPortalBundle: (...args: unknown[]) => loadPublicPortalBundle(...args),
  };
});
// The widget renders the real map-first shell; only Mapbox itself is a double.
vi.mock("mapbox-gl", async () => {
  const { createMapboxGlModuleFake } = await import("@/test/helpers/mapbox-gl-fake");
  return createMapboxGlModuleFake();
});
vi.mock("mapbox-gl/dist/mapbox-gl.css", () => ({}));
// Hoisted with the mocks: the map module reads its token when it is imported,
// and imports run before any ordinary statement in this file.
const originalToken = vi.hoisted(() => {
  const previous = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
  process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "pk.test-token-for-the-embed";
  return previous;
});
// Restored, or the next file in this worker inherits a map key it never set.
afterAll(() => {
  if (originalToken === undefined) delete process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
  else process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = originalToken;
});

import EmbedEngagementPage from "@/app/(embed)/embed/[shareToken]/page";
import { PortalReadUnavailableError } from "@/lib/engagement/public-portal-data";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import type { PortalLocale } from "@/lib/engagement/portal-i18n/locales";
import type { PortalText } from "@/lib/engagement/portal-i18n/operator-text";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";

/**
 * Operator text as the LOADER would hand it over: the string plus how it came
 * to be in that language. Built here rather than hand-written as a bare string
 * because the whole point of this route's fix is that the embed renders the
 * resolved value and not `campaign.title`.
 */
function operatorText(text: string, requestedLocale: PortalLocale, textLocale: PortalLocale): PortalText {
  return {
    text,
    // The agency's own wording when it came back in the language asked for;
    // the source string, disclosed as such, when it did not.
    provenance: textLocale === requestedLocale ? "operator" : "untranslated",
    textLocale,
    // A recorded source language, so the disclosure is allowed to name it.
    textLocaleStated: true,
    requestedLocale,
    model: null,
  };
}

function bundle(locale: PortalLocale = "en") {
  const resolved = resolvePortalLocale({ requested: locale, acceptLanguage: null });
  return {
    campaign: {
      id: "c1",
      project_id: null,
      title: "Downtown listening campaign",
      summary: null,
      public_description: "Tell us about downtown.",
      status: "active",
      engagement_type: "map_feedback",
      allow_public_submissions: true,
      submissions_closed_at: null,
      demographics_enabled: false,
      updated_at: "2026-07-22T00:00:00Z",
      // 20260730000001 — an embedded portal is still a participant surface, so
      // a resident who cannot use it needs the same way out.
      accessibility_contact_label: null,
      accessibility_contact_email: "access@city.example",
      accessibility_contact_phone: null,
      accessibility_alternate_formats: null,
    },
    project: null,
    acceptingSubmissions: true,
    campaignText: {
      accessibilityContactLabel: null,
      accessibilityAlternateFormats: null,
      title:
        locale === "es"
          ? operatorText("Campaña de escucha del centro", "es", "es")
          : operatorText("Downtown listening campaign", locale, "en"),
      summary: null,
      publicDescription:
        locale === "es"
          ? operatorText("Cuéntenos sobre el centro.", "es", "es")
          : operatorText("Tell us about downtown.", locale, "en"),
    },
    locale: resolved,
    messages: buildPortalMessageBundle(resolved),
    portalProps: {
      shareToken: "share-token-12345",
      acceptingSubmissions: true,
      categories: [],
      approvedItems: [],
      engagementType: "map_feedback",
      demographicsEnabled: false,
      projectContext: null,
      surveyQuestions: [],
      closeLoopEntries: [],
      readFailures: { comments: false, categories: false, closeLoop: false, project: false },
      mapFraming: resolvePortalMapFraming({}),
      contextLayers: null,
      configurationVersionId: null,
    },
  };
}

const renderEmbed = async (search?: Record<string, string | string[]>) => {
  const page = await EmbedEngagementPage({
    params: Promise.resolve({ shareToken: "share-token-12345" }),
    searchParams: search ? Promise.resolve(search) : undefined,
  });
  return render(page);
};

describe("EmbedEngagementPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("serves the same map-first surface as the full page, with an honest attribution", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle());
    await renderEmbed();

    expect(screen.getByText("Downtown listening campaign")).toBeInTheDocument();
    expect(screen.getByText("Tell us about downtown.")).toBeInTheDocument();
    expect(screen.getByTestId("portal-shell-map-first")).toBeInTheDocument();
    expect(screen.getByTestId("portal-feed-open")).toBeInTheDocument();
    expect(screen.getByText(/Powered by OpenPlan/i)).toBeInTheDocument();
  });

  it("opens the one door in a new tab, because the page behind it refuses to be framed", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("es"));
    await renderEmbed({ lang: "es" });

    const door = screen.getByTestId("portal-details-link");
    expect(door).toHaveAttribute("href", "/engage/share-token-12345/about?lang=es");
    expect(door).toHaveAttribute("target", "_blank");
    expect(door).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([false, true])("carries the current comment into language and details links (outage %s)", async outage => {
    const data = bundle();
    data.portalProps.readFailures.comments = outage;
    const items = ["crossing", "bus"].map(id => ({
      id, body: id, title: id, categoryId: null, createdAt: "2026-12-20T12:00:00Z",
      latitude: null, longitude: null, votesCount: 0,
    }));
    loadPublicPortalBundle.mockResolvedValue({
      ...data, portalProps: { ...data.portalProps, approvedItems: outage ? [] : items },
    });
    const path = "/embed/share-token-12345";
    const original = location.href;
    try {
      history.replaceState(null, "", path + "?lang=en&item=bus&group=a&group=b");
      const { container } = await renderEmbed({ lang: "en", item: "bus", group: ["a", "b"] });
      function checkLinks(item: string | null) {
        const spanish = container.querySelector<HTMLAnchorElement>('a[hreflang^="es"]')!;
        const details = screen.getByTestId<HTMLAnchorElement>("portal-details-link");
        expect(spanish.pathname).toBe(path);
        expect(details.pathname).toBe("/engage/share-token-12345/about");
        for (const link of [spanish, details]) {
          const params = new URL(link.href).searchParams;
          expect(params.get("lang")).toBe(link === spanish ? "es" : "en");
          expect(params.getAll("group")).toEqual(["a", "b"]);
          expect(params.getAll("item")).toEqual(item ? [item] : []);
        }
      }
      checkLinks("bus");
      if (outage) {
        fireEvent.click(screen.getByTestId("portal-feed-open"));
        fireEvent.click(screen.getByRole("button", { name: "Close comments" }));
      } else {
        fireEvent.click(screen.getByRole("button", { name: "Previous comment" }));
        checkLinks("crossing");
        fireEvent.click(screen.getByRole("button", { name: "All comments" }));
      }
      checkLinks(null);
    } finally {
      history.replaceState(null, "", original);
    }
  });

  it("404s when there is no active campaign for the token", async () => {
    loadPublicPortalBundle.mockResolvedValue(null);
    await expect(
      EmbedEngagementPage({ params: Promise.resolve({ shareToken: "missing-token-000" }) })
    ).rejects.toThrow("notFound");
    expect(notFoundMock).toHaveBeenCalled();
  });

  /**
   * AN EMBED IS THE HALF OF THE PORTAL AN AGENCY PUTS ON ITS OWN SITE, so a 404
   * here renders inside the agency's own page frame — "this consultation does
   * not exist" published under the agency's masthead.
   *
   * The loader used to return `null` for a FAILED campaign lookup as well as an
   * absent one, and `if (!bundle) notFound()` cannot tell those apart. It now
   * raises instead, so the request ends as an error the reader is told about
   * rather than as a confident statement about the agency's consultation.
   */
  it("does not 404 the widget when the campaign lookup failed", async () => {
    loadPublicPortalBundle.mockRejectedValue(
      new PortalReadUnavailableError("permission denied for relation engagement_campaigns")
    );

    await expect(
      EmbedEngagementPage({ params: Promise.resolve({ shareToken: "share-token-12345" }) })
    ).rejects.toBeInstanceOf(PortalReadUnavailableError);

    expect(notFoundMock).not.toHaveBeenCalled();
  });

  /**
   * THE EMBED IS A PARTICIPANT SURFACE, and it shipped for a while as the half
   * of the language work that nothing reached — `?lang=` ignored, the header
   * rendered from the raw source strings, and the picker prop never passed.
   * Each assertion below is one of those three, driven through the real route.
   */
  it("honours the language named in the iframe's own URL", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("es"));
    await renderEmbed({ lang: "es" });

    // The loader cannot read a query string; a route that does not pass it on
    // leaves `?lang=` with no effect at all and nothing on screen says so.
    expect(loadPublicPortalBundle).toHaveBeenCalledWith("share-token-12345", {
      requestedLocale: "es",
    });
  });

  it("takes the first value when the embed snippet repeated ?lang=", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("es"));
    await renderEmbed({ lang: ["es", "ko"] });

    expect(loadPublicPortalBundle).toHaveBeenCalledWith("share-token-12345", {
      requestedLocale: "es",
    });
  });

  it("renders the agency's translated header, not the source strings", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("es"));
    const { container } = await renderEmbed({ lang: "es" });

    expect(screen.getByText("Campaña de escucha del centro")).toBeInTheDocument();
    expect(screen.getByText("Cuéntenos sobre el centro.")).toBeInTheDocument();
    // The raw source is what this route used to publish over a Spanish body.
    expect(screen.queryByText("Downtown listening campaign")).toBeNull();
    // And the header is labelled, so a screen reader does not pronounce it with
    // the wrong phonology and an RTL title does not lay out from the wrong edge.
    expect(container.querySelector("h1")?.getAttribute("lang")).toBe("es");
  });

  it("says so when the header is the agency's untranslated English", async () => {
    const untranslated = bundle("es");
    untranslated.campaignText.title = operatorText("Downtown listening campaign", "es", "en");
    untranslated.campaignText.publicDescription = operatorText("Tell us about downtown.", "es", "en");
    loadPublicPortalBundle.mockResolvedValue(untranslated);

    const { container } = await renderEmbed({ lang: "es" });

    // English inside a page declared Spanish, marked as English rather than
    // passed off as something the agency wrote that way.
    expect(container.querySelector("h1")?.getAttribute("lang")).toBe("en");
    expect(screen.getAllByText(/no ha publicado este texto en Español/i).length).toBeGreaterThan(0);
  });

  it("keeps one language picker inside the widget and labels each language in its own script", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("es"));
    await renderEmbed({ lang: "es", group: ["a", "b"] });
    const picker = screen.getByRole("navigation", { name: "Idioma" });
    const vietnamese = picker.querySelector<HTMLAnchorElement>('a[hreflang^="vi"]')!;
    expect(vietnamese.textContent).toBe("Tiếng Việt");
    expect(vietnamese.pathname).toBe("/embed/share-token-12345");
    expect(new URL(vietnamese.href).searchParams.getAll("group")).toEqual(["a", "b"]);
    expect(picker.querySelector('a[hreflang^="ar"]')).toHaveAttribute("lang", "ar");
    expect(picker.querySelector('a[hreflang^="en"]')).toHaveAttribute("href", "/embed/share-token-12345?lang=en&group=a&group=b");
  });

  it("offers a language choice and explains fallback text before the campaign title", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("nv"));
    await renderEmbed({ lang: "nv" });
    const notice = screen.getByText(/only partly available in Diné Bizaad/i);
    const title = screen.getByRole("heading", { level: 1 });
    expect(notice.closest("[lang]")).toHaveAttribute("lang", "en");
    for (const element of [screen.getByRole("navigation"), notice]) {
      expect(element.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("offers the same way out as the full page, not a lesser one", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("es"));
    await renderEmbed({ lang: "es" });

    // An agency embedding the portal in an iframe has not opted its residents
    // out of being able to reach someone.
    expect(screen.getByText(/Otras maneras de participar/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "access@city.example" })).toBeInTheDocument();
  });

  it("turns the widget around for a right-to-left language", async () => {
    loadPublicPortalBundle.mockResolvedValue(bundle("ar"));
    const { container } = await renderEmbed({ lang: "ar" });

    // The portal sets `dir` on its own wrapper, but the header above it is
    // outside that component — so without this the title alone lays out from
    // the wrong edge.
    const main = container.querySelector("main");
    expect(main?.getAttribute("dir")).toBe("rtl");
    expect(main?.getAttribute("lang")).toBe("ar");
  });
});
