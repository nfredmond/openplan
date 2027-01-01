/**
 * Check map, fallback form and navigation structure. Only a browser can
 * verify WebGL, layout, scrolling, tap size and the sheet opening on a phone.
 * Import the shell afresh in each case since the map reads its key at import.
 */
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import {
  emptyPortalTranslationIndex,
  resolveOperatorText,
} from "@/lib/engagement/portal-i18n/operator-text";

vi.mock("mapbox-gl", () => {
  const instance = {
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn(),
    remove: vi.fn(),
    resize: vi.fn(),
    addControl: vi.fn(),
    keyboard: { disable: vi.fn() },
    isStyleLoaded: vi.fn(() => false),
    setStyle: vi.fn(),
    getLayer: vi.fn(() => null),
    getSource: vi.fn(() => null),
    getCanvas: vi.fn(() => ({ setAttribute: vi.fn(), style: {} })),
    project: vi.fn(() => ({ x: 0, y: 0 })),
    panBy: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    getCenter: vi.fn(() => ({ lng: 0, lat: 0 })),
    addSource: vi.fn(),
    addLayer: vi.fn(),
    fitBounds: vi.fn(),
  };
  const Map = vi.fn(function MockMap() {
    return instance;
  });
  const ctl = vi.fn(function MockControl() {
    const self = {
      setLngLat: vi.fn(() => self),
      setPopup: vi.fn(() => self),
      setDOMContent: vi.fn(() => self),
      addTo: vi.fn(() => self),
      remove: vi.fn(() => self),
      extend: vi.fn(() => self),
      isEmpty: vi.fn(() => true),
    };
    return self;
  });
  return {
    default: {
      Map,
      NavigationControl: ctl,
      GeolocateControl: ctl,
      AttributionControl: ctl,
      Popup: ctl,
      Marker: ctl,
      LngLatBounds: ctl,
      accessToken: "",
    },
    Map,
    NavigationControl: ctl,
    GeolocateControl: ctl,
    AttributionControl: ctl,
  };
});

/**
 * The participant's language, resolved the way a request resolves it, and the
 * catalog built by the real builder. Never a hand-written message map — a
 * fixture that declared its own strings could assert copy the catalog does not
 * carry, which is the one thing a copy test exists to catch.
 */
const EN_LOCALE = resolvePortalLocale({ requested: "en", acceptLanguage: null });
const EN_MESSAGES = buildPortalMessageBundle(EN_LOCALE);
const EN_INDEX = emptyPortalTranslationIndex("en");

/** Operator text through the REAL resolver, so its provenance is one the resolver produces. */
function operatorText(text: string) {
  return resolveOperatorText(EN_INDEX, { entity: "campaign", id: "campaign-1", field: "title" }, text);
}

/** A campaign nothing framed, built by the real resolver rather than described. */
const UNFRAMED = resolvePortalMapFraming({});

const ITEMS = [
  {
    id: "item-1",
    latitude: 39.2,
    longitude: -121.05,
    title: "Crossing is dangerous",
    body: "Cars turn without looking.",
    geometry: null,
    votesCount: 3,
    parentItemId: null,
  },
];

type ShellProps = ComponentProps<typeof import("@/components/engagement/public-map-shell").PublicMapShell>;

function shellProps(overrides: Partial<ShellProps> = {}): ShellProps {
  return {
    shareToken: "share-token-12345",
    acceptingSubmissions: true,
    categories: [],
    items: ITEMS,
    readFailures: { comments: false, categories: false, closeLoop: false, project: false },
    demographicsEnabled: false,
    mapFraming: UNFRAMED,
    contextLayers: null,
    messages: EN_MESSAGES,
    campaignTitle: operatorText("Downtown listening campaign"),
    campaignDescription: null,
    detailsHref: "/engage/share-token-12345/about?lang=es",
    detailsContents: { survey: true, comments: true, closeLoop: true },
    mapAvailable: true,
    ...overrides,
  };
}

async function importShell() {
  const shellModule = await import("@/components/engagement/public-map-shell");
  return shellModule.PublicMapShell;
}

afterEach(() => {
  cleanup();
  localStorage.removeItem("openplan-engagement-draft:share-token-12345:new");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("the map-first participant surface, with a map key", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "pk.test-token-for-the-participant-map");
  });

  it("puts the map on the page as its own element, not inside a form field", async () => {
    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps()} />);

    // The stage exists and the shell is in its two-part layout. Neither says
    // anything about SIZE — see the header.
    expect(screen.getByTestId("portal-map-stage")).toBeInTheDocument();
    expect(screen.getByTestId("portal-shell-map-first")).toBeInTheDocument();
    expect(screen.queryByTestId("portal-shell-no-map")).not.toBeInTheDocument();
    // And the "we cannot draw this" notice is NOT shown, because we can.
    expect(screen.queryByTestId("engagement-map-unavailable")).not.toBeInTheDocument();
  });

  it("walks the resident through giving input one step at a time", async () => {
    const PublicMapShell = await importShell();
    const { container } = render(<PublicMapShell {...shellProps()} />);

    // Five named steps, and only the first one's fields are on screen.
    const stepList = screen.getByTestId("portal-step-list");
    expect(stepList.querySelectorAll("li")).toHaveLength(5);
    expect(screen.getByText("Step 1 of 5")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Location" })).toHaveAccessibleDescription("Step 1 of 5");
    expect(screen.getByTestId("portal-step-where")).toBeInTheDocument();
    // The one required field is NOT on screen yet. Queried by id rather than by
    // label: the sheet's own toggle is called "Tell us what you think", and a label
    // regex loose enough to catch it would pass whatever the step showed.
    expect(container.querySelector("#portal-body")).toBeNull();

    // Next reaches the one required field.
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByTestId("portal-step-what")).toBeInTheDocument();
    expect(container.querySelector("#portal-body")).toBeInstanceOf(HTMLTextAreaElement);
  });

  it("says where the map opens, and only where there is a map to open", async () => {
    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps()} />);
    expect(screen.getByTestId("portal-map-framing")).toBeInTheDocument();
  });

  it("offers exactly one way onward, as a real link that works before hydration", async () => {
    const PublicMapShell = await importShell();
    const { container } = render(
      <PublicMapShell {...shellProps({ languagePicker: { locale: EN_LOCALE, pathname: "/engage/share-token-12345" } })} />
    );

    const onward = screen.getByTestId("portal-details-link");
    expect(onward.tagName).toBe("A");
    // It says "Take the survey", so it asks the page behind it for the survey.
    expect(onward).toHaveAttribute("href", "/engage/share-token-12345/about?lang=es&view=survey#portal-sections");
    expect(onward).toHaveTextContent("Take the survey");

    const chrome = screen.getByRole("navigation", { name: EN_MESSAGES.messages["language.pickerLabel"] });
    expect(chrome.querySelectorAll("a").length).toBeGreaterThan(1);

    const onwardLinks = [...container.querySelectorAll("a")].filter(
      (anchor) => !chrome.contains(anchor)
    );
    expect(onwardLinks).toHaveLength(1);
    expect(onwardLinks[0]).toBe(onward);
  });

  it.each([
    ["en", "Maps and forms require JavaScript."],
    ["es", "Los mapas y los formularios requieren JavaScript."],
  ] as const)("explains the script requirement in the initial %s page", async (requested, notice) => {
    const PublicMapShell = await importShell();
    const messages = buildPortalMessageBundle(resolvePortalLocale({ requested }));
    const html = renderToStaticMarkup(<PublicMapShell {...shellProps({ messages })} />);
    const page = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
    expect(page.querySelector("noscript")?.textContent?.trim()).toBe(notice);
    expect(page.querySelector('label[for="portal-sheet-toggle"]')?.textContent?.trim()).toBe(messages.messages["portal.openDetails"]);
    expect(page.querySelector('[data-testid="portal-input-sheet"]')?.getAttribute("aria-label")).toBe(messages.messages["portal.openDetails"]);
    expect(page.querySelector('[data-testid="portal-details-link"]')?.textContent?.trim()).toBe(messages.messages["portal.openDetailsHint"]);
  });

  it.each([false, true])("keeps an absent map selection in script-free links only during a failed read (outage %s)", async outage => {
    const PublicMapShell = await importShell();
    const props = shellProps({
      detailsHref: "/engage/share-token-12345/about?lang=en&item=removed&group=a&group=b",
      languagePicker: { locale: EN_LOCALE, pathname: "/engage/share-token-12345" },
      items: [],
      readFailures: { ...shellProps().readFailures, comments: outage },
    });
    const html = renderToStaticMarkup(<PublicMapShell {...props} />);
    const page = new DOMParser().parseFromString(html, "text/html");
    for (const selector of ['[data-testid="portal-details-link"]', 'a[lang="es"]']) {
      const href = page.querySelector(selector)?.getAttribute("href");
      expect(href).toBeTruthy();
      const params = new URL(href!, location.origin).searchParams;
      expect(params.get("item")).toBe(outage ? "removed" : null);
      expect(params.getAll("group")).toEqual(["a", "b"]);
    }
  });

  it.each([true, false])("offers a shared comment before hydration and without a map (map available %s)", async mapAvailable => {
    const PublicMapShell = await importShell();
    const detailsHref = "/engage/share-token-12345/about?lang=es&item=item-1&group=a&group=b";
    const shell = <PublicMapShell {...shellProps({ mapAvailable, detailsHref })} />;
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(shell), "text/html");
    const selector = '[data-testid="portal-details-link"]';
    const link = doc.querySelector(selector)!;
    expect(link.textContent?.trim()).toBe(EN_MESSAGES.messages["portal.tab.feedback"]);
    expect(link.getAttribute("href")).toBe(`${detailsHref}&view=feedback&comment=item-1#comment-item-1`);
    const original = location.href;
    try {
      history.replaceState(null, "", "/engage/share-token-12345?lang=es&item=item-1&item=removed&group=a&group=b");
      render(shell);
      expect(new URL(location.href).searchParams.getAll("item")).toEqual(["item-1"]);
      expect(screen.getByTestId("portal-details-link")).toHaveAttribute("href", mapAvailable
        ? `${detailsHref}&view=survey#portal-sections` : link.getAttribute("href"));
    } finally {
      history.replaceState(null, "", original);
    }
  });

  it("keeps stale details parameters out of the mounted map's default links", async () => {
    const PublicMapShell = await importShell();
    const path = "/engage/share-token-12345";
    const search = "?item=removed&view=feedback&comment=removed&group=a&group=b";
    const original = location.href;
    try {
      history.replaceState(null, "", path + search);
      const { container } = render(<PublicMapShell {...shellProps({
        detailsHref: `${path}/about${search}`,
        detailsContents: { survey: false, comments: true, closeLoop: false },
        languagePicker: { locale: EN_LOCALE, pathname: path },
      })} />);
      expect(screen.getByTestId("portal-details-link")).toHaveAttribute("href", `${path}/about?group=a&group=b`);
      const spanish = container.querySelector<HTMLAnchorElement>('a[lang="es"]')!;
      expect(new URL(spanish.href).searchParams.toString()).toBe("group=a&group=b&lang=es");
    } finally {
      history.replaceState(null, "", original);
    }
  });

  it.each([
    ["en", true, "Tell us what you think", "Comment form"],
    ["es", true, "Cuéntenos qué opina", "Formulario de comentarios"],
    ["en", false, "Closed for comments", "About this project"],
    ["es", false, "Período de comentarios cerrado", "Sobre este proyecto"],
  ] as const)("names the phone sheet in %s when accepting submissions is %s", async (requested, acceptingSubmissions, label, region) => {
    const PublicMapShell = await importShell();
    const messages = buildPortalMessageBundle(resolvePortalLocale({ requested, acceptLanguage: null }));
    const { container } = render(<PublicMapShell {...shellProps({ acceptingSubmissions, messages })} />);

    // The native label also opens the sheet before hydration.
    const toggle = screen.getByRole("checkbox", { name: label });
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    expect(toggle).toHaveAttribute("type", "checkbox");
    expect(toggle).toHaveAttribute("id", "portal-sheet-toggle");
    expect(container.querySelector('label[for="portal-sheet-toggle"]')).toHaveTextContent(label);
    expect(screen.getByTestId("portal-input-sheet")).toHaveAccessibleName(region);
    if (!acceptingSubmissions) {
      const status = screen.getByTestId("portal-status-chip");
      expect(status).toHaveTextContent(label);
      expect(status).toHaveClass("max-lg:hidden");
      expect(screen.getByTestId("portal-sidebar-closed").textContent).toBe(label);
      expect(screen.getByRole("heading", { name: label })).toHaveClass("sr-only", "focus:not-sr-only");
    }
  });
});

describe("the map-first participant surface, with NO map key", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "");
    vi.stubEnv("NEXT_PUBLIC_MAPBOX_TOKEN", "");
  });

  it("gives the resident the whole surface instead of an empty map", async () => {
    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps()} />);

    expect(screen.queryByTestId("portal-map-stage")).not.toBeInTheDocument();
    expect(screen.getByTestId("portal-shell-no-map")).toBeInTheDocument();
    expect(screen.getByTestId("engagement-map-unavailable")).toBeInTheDocument();
    expect(screen.getByText("Map unavailable")).toBeInTheDocument();
    const notice = screen.getByTestId("engagement-map-unavailable");
    expect(notice.querySelector("details")).toBeNull();
    expect(notice).toHaveTextContent("You can still tell us what you think");
    expect(notice.textContent).not.toMatch(/map key|whoever runs|NEXT_PUBLIC/i);
  });

  /**
   * THE ONE THAT MATTERS MOST. A map-first shell makes this easy to break: with
   * the map as the page, a deployment with no map key is one careless render
   * away from a page a resident cannot use at all.
   */
  it("still accepts input, and still asks where", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({success:true, submissionId:"11111111-1111-4111-8111-111111111111"}) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps()} />);

    // "Where" survives the missing map — as a question in words, because there
    // is no map to point at.
    const where = screen.getByLabelText(/Street or landmark/i);
    fireEvent.change(where, { target: { value: "Corner of Main and 4th" } });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(document.querySelector("#portal-body") as HTMLTextAreaElement, {
      target: { value: "The signal is too short to cross." },
    });

    // Walk the rest of the way rather than jumping: this is the path a resident
    // takes, and a jump would skip the optional steps whose absence is the point.
    while (!screen.queryByTestId("portal-step-send")) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    }
    expect(screen.getByTestId("portal-review-location")).toHaveTextContent("Where: Corner of Main and 4th");
    expect(screen.getByTestId("portal-review-location")).not.toHaveTextContent("Place marked");
    fireEvent.click(screen.getByRole("button", { name: /Send what I wrote/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/engage/share-token-12345/submit");
    const payload = JSON.parse(String(init.body)) as { body: string; website: string };
    expect(payload.body).toContain("The signal is too short to cross.");
    /*
      THE TYPED PLACE REACHES THE AGENCY. There is no column for it, so it is
      folded into the comment under a labelled line in the resident's own
      language. Without this, a resident with no map has no way to say WHERE at
      all — a hole the old portal hid behind the map being incidental.
    */
    expect(payload.body).toContain("Where: Corner of Main and 4th");
    // The honeypot still travels. A second form that forgot it would switch spam
    // protection off for everyone who used that form.
    expect(payload).toHaveProperty("website");

    await screen.findByTestId("portal-sidebar-received");
  });

  it("moves focus to the confirmation after Send, so a screen reader hears it arrived", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, submissionId: "22222222-2222-4222-8222-222222222222" }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(document.querySelector("#portal-body") as HTMLTextAreaElement, { target: { value: "Please add a crosswalk." } });
    while (!screen.queryByTestId("portal-step-send")) fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const send = screen.getByRole("button", { name: /Send what I wrote/i });
    send.focus();
    fireEvent.click(send);
    const heading = await screen.findByRole("heading", { name: "Receipt" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("leaves focus alone when a receipt is only restored on reload", async () => {
    localStorage.setItem("openplan-engagement-draft:share-token-12345:new", JSON.stringify({
      version: 1, requestId: "33333333-3333-4333-8333-333333333333", body: "Sent earlier.",
      receipt: { submissionId: "44444444-4444-4444-8444-444444444444", receivedAt: "2026-11-01T10:00:00.000Z" },
    }));
    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps()} />);
    await screen.findByTestId("portal-sidebar-received");
    expect(document.activeElement).toBe(document.body);
  });

  it("does not describe a map that is not there", async () => {
    const framed = resolvePortalMapFraming({
      campaignPlace: { state: "set", label: "Jefferson Street", bbox: { minLon: -121.1, minLat: 39.1, maxLon: -121.0, maxLat: 39.3 } },
      submissionGeofenceEnabled: true,
    });
    const PublicMapShell = await importShell();
    render(<PublicMapShell {...shellProps({ mapFraming: framed })} />);

    /*
      Both sentences `resolvePortalMapFraming` builds name "this map" — where it
      opens, and what it will accept. The old portal printed them unconditionally,
      directly above the box saying the map was unavailable. Suppressed here
      rather than carried forward.
    */
    expect(screen.queryByTestId("portal-map-framing")).not.toBeInTheDocument();
    expect(screen.queryByText(/Jefferson Street/)).not.toBeInTheDocument();
  });
});
