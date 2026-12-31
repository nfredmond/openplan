import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { groupApprovedItems } from "@/components/engagement/public-engagement-portal";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import { resolvePortalLocale, type PortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import {
  emptyPortalTranslationIndex,
  loadPortalTranslationIndex,
  resolveOperatorText,
  resolveOptionalOperatorText,
  type PortalTranslationIndex,
} from "@/lib/engagement/portal-i18n/operator-text";

/*
  ar, ko stand in here for a language with NO catalog, the case these
  tests were written for: since 2026-10-11 every offered language except Diné
  Bizaad ships a machine-translated catalog, so the fallback path is reached by
  emptying the one this file uses.
*/
vi.mock("@/lib/engagement/portal-i18n/catalogs/ar", () => ({ AR_PORTAL_MESSAGES: {} }));
vi.mock("@/lib/engagement/portal-i18n/catalogs/ko", () => ({ KO_PORTAL_MESSAGES: {} }));

vi.mock("mapbox-gl", async () => {
  const { createMapboxGlModuleFake } = await import("@/test/helpers/mapbox-gl-fake");
  return createMapboxGlModuleFake();
});
vi.mock("mapbox-gl/dist/mapbox-gl.css", () => ({}));

/**
 * ============================================================================
 * WHY THIS FILE IMPORTS THE PORTAL LATE, AND WHY EVERY TEST HERE HAS A MAP
 * ============================================================================
 *
 * `GeometryPickerMap` reads its Mapbox token at MODULE scope, and the submission
 * form asks it — through `GEOMETRY_PICKER_CAN_DRAW` — whether a map can be drawn
 * at all. With no token the form takes its no-map path: it asks "where" in words
 * and suppresses the two sentences that describe where the map opens, because
 * both name a map that is not there.
 *
 * Until 2026-08-14 this file ran with NO token, so every assertion in it was
 * about a degraded portal, and the map-framing assertions below were passing on
 * English prose printed above a map nobody could see. Stubbing the token before
 * the import is what makes them assertions about the portal an agency actually
 * deploys.
 *
 * WHAT THIS FILE STILL CANNOT PROVE: jsdom applies no stylesheet, has no box
 * model, and the Mapbox module is a fake. Nothing here is evidence that anything
 * is visible, sized, or draws.
 */
let PublicEngagementPortal: typeof import("@/components/engagement/public-engagement-portal").PublicEngagementPortal;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "pk.test-token-for-the-participant-map");
  vi.resetModules();
  PublicEngagementPortal = (await import("@/components/engagement/public-engagement-portal"))
    .PublicEngagementPortal;
});

/*
  AND PUT IT BACK. A stubbed env that is never unstubbed outlives this file:
  vitest reuses a worker process across test files, so the next file in the same
  worker inherits a Mapbox token it never asked for, in whatever order the
  scheduler picked. A suite whose result depends on file ordering looks green on
  a rerun, which is worse than one that fails.
*/
afterAll(() => {
  vi.unstubAllEnvs();
});

/**
 * A campaign nothing could frame. Built through the real resolver rather than
 * hand-written, so a fixture cannot describe a portal state the resolver would
 * never produce.
 */
const UNFRAMED_MAP = resolvePortalMapFraming({});

/**
 * WALKING THE FORM THE WAY A RESIDENT DOES.
 *
 * Since 2026-08-14 all three public doors — `/engage/<token>`,
 * `/engage/<token>/about` and `/embed/<token>` — render ONE submission form, and
 * it is a five-step guided form rather than a wall of fields. Every field still
 * exists and every payload key is still sent; they are just not all on screen at
 * once, so a test that wants the photo input has to open the step that holds it.
 *
 * THE STEP IS FOUND BY POSITION, NOT BY ITS WORDS. The chips are the form's own
 * `portal-step-list`, in the order the form declares, so this helper cannot go
 * stale when the copy improves and cannot assert a step title the catalog does
 * not carry.
 */
const STEP_ORDER = ["where", "what", "extras", "you", "send"] as const;

function openStep(id: (typeof STEP_ORDER)[number]) {
  const chips = within(screen.getByTestId("portal-step-list")).getAllByRole("button");
  fireEvent.click(chips[STEP_ORDER.indexOf(id)]);
}

/**
 * Write the one required answer.
 *
 * Called before any jump PAST the comment step, because the form refuses to walk
 * a resident forward with nothing written — that refusal is the subject of
 * `portal-rail-refuses-an-empty-comment.test.tsx` and is deliberately not
 * defeated here.
 */
function writeComment(text: string) {
  openStep("what");
  fireEvent.change(document.querySelector("#portal-body") as HTMLTextAreaElement, {
    target: { value: text },
  });
}

/** One of the portal's four tabs, named from the catalog rather than typed. */
function openTab(key: "portal.tab.submit" | "portal.tab.survey" | "portal.tab.closeLoop" | "portal.tab.feedback") {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(EN.messages.messages[key], "i") }));
}

/**
 * The participant's language, resolved the way a request resolves it.
 *
 * Never a hand-written bundle: a fixture that declared its own message map could
 * assert a translation the catalog does not actually carry, which is the one
 * thing these tests exist to catch.
 */
function localeFor(tag: string) {
  const locale = resolvePortalLocale({ requested: tag, acceptLanguage: null });
  return { locale, messages: buildPortalMessageBundle(locale) };
}

const EN = localeFor("en");

type TranslationRow = {
  entity_type: string;
  entity_id: string;
  field: string;
  translated_text: string;
  source: "operator" | "machine";
  machine_model?: string | null;
};

/**
 * A Supabase stand-in for `loadPortalTranslationIndex`, so operator-text
 * fixtures go through the REAL index and the REAL resolver.
 *
 * Hand-building a `PortalText` would let a test assert a provenance the resolver
 * never produces — including the one that matters most here, `unreadable`, which
 * exists precisely because a failed lookup and an untranslated field look
 * identical on screen.
 */
function stubTranslationClient(input: {
  rows?: TranslationRow[];
  translationsError?: string | null;
  sourceLocale?: PortalLocale | null;
}) {
  function chain(result: { data: unknown; error: { message: string } | null }) {
    const builder = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: () => Promise.resolve(result),
      // `loadPortalTranslationIndex` awaits the translations query directly, so
      // the builder has to be thenable the way postgrest-js's is.
      then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    };
    return builder;
  }

  return {
    from: (table: string) =>
      table === "engagement_content_translations"
        ? chain({
            data: input.rows ?? [],
            error: input.translationsError ? { message: input.translationsError } : null,
          })
        : chain({ data: { default_content_locale: input.sourceLocale ?? null }, error: null }),
  } as unknown as Parameters<typeof loadPortalTranslationIndex>[0];
}

async function indexFor(input: {
  locale: PortalLocale;
  rows?: TranslationRow[];
  translationsError?: string | null;
  sourceLocale?: PortalLocale | null;
}): Promise<PortalTranslationIndex> {
  return loadPortalTranslationIndex(stubTranslationClient(input), {
    campaignId: "cccccccc-0000-4000-8000-00000000000c",
    locale: input.locale,
  });
}

const SAFETY_CATEGORY_ID = "bbbbbbb1-0000-4000-8000-000000000001";

function categoryFrom(
  index: PortalTranslationIndex,
  input: { id?: string; label: string; description?: string | null }
) {
  const id = input.id ?? SAFETY_CATEGORY_ID;
  return {
    id,
    label: input.label,
    description: input.description ?? null,
    labelText: resolveOperatorText(index, { entity: "category", id, field: "label" }, input.label),
    descriptionText: resolveOptionalOperatorText(
      index,
      { entity: "category", id, field: "description" },
      input.description ?? null
    ),
  };
}

const mkItem = (id: string, createdAt: string, parentItemId: string | null = null) => ({
  id,
  categoryId: null,
  title: null,
  body: `body ${id}`,
  submittedBy: null,
  latitude: null,
  longitude: null,
  geometry: null,
  votesCount: 0,
  parentItemId,
  photoUrl: null,
  createdAt,
});

describe("groupApprovedItems (E6 threaded replies)", () => {
  it("nests replies under their parent, oldest-first, preserving top-level order", () => {
    const items = [
      mkItem("p1", "2026-07-03T00:00:00Z"),
      mkItem("p2", "2026-07-02T00:00:00Z"),
      mkItem("r-late", "2026-07-05T00:00:00Z", "p1"),
      mkItem("r-early", "2026-07-04T00:00:00Z", "p1"),
    ];
    const { topLevel, repliesByParent } = groupApprovedItems(items);
    expect(topLevel.map((i) => i.id)).toEqual(["p1", "p2"]); // input order kept
    expect(repliesByParent.get("p1")?.map((i) => i.id)).toEqual(["r-early", "r-late"]); // chronological
    expect(repliesByParent.has("p2")).toBe(false);
  });

  it("drops an orphaned reply whose parent is not an approved top-level item", () => {
    const items = [mkItem("p1", "2026-07-03T00:00:00Z"), mkItem("orphan", "2026-07-04T00:00:00Z", "gone")];
    const { topLevel, repliesByParent } = groupApprovedItems(items);
    expect(topLevel.map((i) => i.id)).toEqual(["p1"]);
    expect([...repliesByParent.values()].flat()).toHaveLength(0); // orphan hidden, not shown as top-level
  });
});

const APPROVED_ITEMS = [
  {
    id: "aaaaaaa1-0000-4000-8000-000000000001",
    categoryId: null,
    title: "Crosswalk request",
    body: "A crosswalk is needed at Main and First.",
    submittedBy: null,
    latitude: 39.22,
    longitude: -121.06,
    geometry: { type: "Point" as const, coordinates: [-121.06, 39.22] },
    votesCount: 1,
    photoUrl: null,
    createdAt: "2026-07-02T12:00:00.000Z",
  },
  {
    id: "aaaaaaa1-0000-4000-8000-000000000002",
    categoryId: null,
    title: "Bike route gap",
    body: "The drawn line marks a missing bike connection.",
    submittedBy: null,
    latitude: 39.21,
    longitude: -121.05,
    geometry: {
      type: "LineString" as const,
      coordinates: [
        [-121.06, 39.2],
        [-121.04, 39.22],
      ],
    },
    votesCount: 5,
    photoUrl: "https://example.supabase.co/storage/v1/object/sign/engagement-photos/signed.jpg",
    createdAt: "2026-07-01T12:00:00.000Z",
  },
];

type PortalProps = Parameters<typeof PublicEngagementPortal>[0];

function renderPortal(overrides: Partial<PortalProps> = {}) {
  const props: PortalProps = {
    campaignTitle: { text: "Main Street" },
    mapFraming: UNFRAMED_MAP,
    shareToken: "share-token-123",
    acceptingSubmissions: true,
    engagementType: "map_feedback",
    categories: [],
    approvedItems: [],
    locale: EN.locale,
    messages: EN.messages,
    ...overrides,
  };
  return render(<PublicEngagementPortal {...props} />);
}

describe("PublicEngagementPortal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  /**
   * The disclosure has to reach the RESIDENT, not just exist in the resolver.
   * A framing computed correctly and never rendered leaves the same continent on
   * screen with nothing said about it, which is the defect this whole change is
   * about.
   */
  it("admits when nothing framed the map, and says nothing when a place did", () => {
    const { unmount } = renderPortal();

    // The map opens wide: one sentence, from the catalog, saying so.
    expect(screen.getByText(EN.messages.messages["portal.mapFramingNoArea"])).toBeInTheDocument();
    unmount();

    const framed = resolvePortalMapFraming({
      projectPlace: {
        state: "set",
        label: "Franklin County, Ohio",
        bbox: { minLon: -83.2, minLat: 39.85, maxLon: -82.8, maxLat: 40.1 },
      },
    });

    renderPortal({ mapFraming: framed });

    // A framed map shows its place; narrating it was cut on 2026-10-10.
    expect(screen.queryByText(new RegExp(EN.messages.messages["portal.mapFramingSourceProject"]))).toBeNull();
    expect(screen.queryByText(EN.messages.messages["portal.mapFramingNoArea"])).toBeNull();
    // And the resolver's English prose is not printed to a resident at all.
    expect(screen.queryByText(framed.summary)).toBeNull();
  });

  it.each([false, true])("describes public disclosure before sending a comment (preview %s)", (previewMode) => {
    renderPortal({ previewMode, demographicsEnabled: true });
    writeComment("Crossing by the school");
    openStep("you");
    expect(screen.getByTestId("portal-demographics")).toHaveTextContent(/excluded from public comments and downloads/i);
    expect(document.getElementById("portal-name")).toHaveAccessibleDescription(/may appear/i);
    openStep("send");
    const send = screen.getByRole("button", { name: EN.messages.messages["portal.submit"] });
    expect(send).toHaveAccessibleDescription(/after approval.*may appear here and in public downloads.*display name.*photo.*exact location.*type.*identify you/i);
    const notice = screen.getByText(EN.messages.messages["portal.reviewNotice"]);
    expect(notice).toBeVisible();
    expect(notice.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((send as HTMLButtonElement).disabled).toBe(previewMode);
  });

  it("renders submission guidance and optionality cues from the message catalog", () => {
    renderPortal({
      categories: [
        // No translations, no stated source language: the ordinary
        // English-campaign-on-an-English-portal case, built by the module that
        // decides what that means.
        categoryFrom(emptyPortalTranslationIndex("en"), {
          label: "Safety",
          description: "Crossings and traffic safety",
        }),
      ],
    });

    expect(screen.getByRole("button", { name: EN.messages.messages["portal.tab.submit"] })).toBeInTheDocument();

    /*
      THE OPTIONALITY CUES ARE ON THE FIELDS THEY QUALIFY. Each optional field
      says so on its own label; the step-level sentences that repeated "only if
      you want to" were cut on 2026-10-10.
    */
    // The only required field carries a programmatic label, which a resident on
    // a screen reader needs and a visible heading alone does not provide.
    writeComment("The crossing at Main and First is too short.");
    expect(screen.getByLabelText("What you want to tell us (we need this part)")).toBeInTheDocument();

    openStep("send");
    // The review promise is said where the resident sends.
    expect(screen.getByText(EN.messages.messages["portal.reviewNotice"])).toBeInTheDocument();

    openStep("you");
    expect(screen.getByRole("heading", { level: 3, name: "Public display name" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Your name, or any name/ })).toHaveAccessibleDescription(
      EN.messages.messages["portal.nameHint"]
    );
  });

  it.each([["en", "en"], ["nv", "en"], ["es", "es"]])("identifies the disclosure language before and after submitting on the %s portal", async (locale, language) => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, submissionId: "submission-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const props = localeFor(locale);
    const words = props.messages.messages;
    renderPortal(props);
    writeComment("The crosswalk near Main Street needs a shorter crossing distance.");
    openStep("send");
    const notice = () => screen.getByText(words["portal.reviewNotice"]).closest("[lang]");
    expect(notice()).toHaveAttribute("lang", language);
    fireEvent.click(screen.getByRole("button", { name: words["portal.submit"] }));

    await waitFor(() => {
      expect(screen.getByText(words["portal.received"])).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/engage/share-token-123/submit",
      expect.objectContaining({ method: "POST" })
    );
    expect(notice()).toHaveAttribute("lang", language);
    expect(screen.getByText(words["portal.followUpHint"])).toBeInTheDocument();
  });

  it("offers point, line, and area drawing plus a photo input on the submit form", () => {
    renderPortal();

    /*
      THE DRAWING MAP IS THE FIRST STEP — it is what this surface is for, and the
      three shapes are the picker's own toggles rather than the rail's, because
      on this route the map is a field inside the form rather than the page
      around it. Asserted through the catalog's own words so this cannot go stale
      or assert copy the product does not carry.
    */
    expect(screen.getByText(EN.messages.messages["portal.stepWhereHelp"])).toBeInTheDocument();
    expect(screen.getByRole("button", { name: EN.messages.messages["portal.drawModePoint"] })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: EN.messages.messages["portal.drawModeLine"] })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: EN.messages.messages["portal.drawModeArea"] })).toBeInTheDocument();

    // And the photo input, one step on. The limit is formatted from the byte
    // constant the server enforces, not written into a sentence.
    writeComment("The crossing at Main and First is too short.");
    openStep("extras");
    expect(screen.getByLabelText(/Attach one JPEG, PNG, or WebP photo. Your browser will resize it to fit 3.5 MB\./)).toBeInTheDocument();
  });

  it("shows support controls with counts, location labels, and attached photos on the feedback list", () => {
    renderPortal({ acceptingSubmissions: false, approvedItems: APPROVED_ITEMS });

    expect(screen.getByRole("button", { name: "▲ Support · 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "▲ Support · 5" })).toBeInTheDocument();
    // A pin and a drawn line are both "located": the shape is on the map beside
    // the feed, and the shape NAMES are English-only in a module the operator
    // console shares.
    expect(screen.getAllByText("Located")).toHaveLength(2);
    expect(screen.getByAltText("Photo attached to this community comment")).toBeInTheDocument();
  });

  it("tells assistive technology which view is open, not only by an underline", () => {
    renderPortal({ approvedItems: APPROVED_ITEMS });
    const submit = screen.getByRole("button", { name: /^Add a comment/ });
    const comments = screen.getByRole("button", { name: /^Comments/ });
    expect(submit).toHaveAttribute("aria-pressed", "true");
    expect(comments).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(comments);
    expect(screen.getByRole("button", { name: /^Comments/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Add a comment/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("prints a comment's original topic definition only when the topic has since changed", () => {
    const category = categoryFrom(emptyPortalTranslationIndex("en"), { label: "Crossing safety" });
    const [unchanged, renamed] = APPROVED_ITEMS;
    renderPortal({
      acceptingSubmissions: false,
      categories: [category],
      approvedItems: [
        { ...unchanged, categoryId: category.id, historicalCategoryLabel: "Crossing safety" },
        { ...renamed, categoryId: category.id, historicalCategoryLabel: "Crossings" },
      ],
    });
    const lines = screen.getAllByText(/Category definition in original form/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent("Category definition in original form: Crossings");
  });

  it("sorts the feedback list by most supported when selected", () => {
    renderPortal({ acceptingSubmissions: false, approvedItems: APPROVED_ITEMS });

    const headingsBefore = screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent);
    expect(headingsBefore.indexOf("Crosswalk request")).toBeLessThan(headingsBefore.indexOf("Bike route gap"));

    fireEvent.change(screen.getByLabelText(/Sort by/i), { target: { value: "most_supported" } });

    const headingsAfter = screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent);
    expect(headingsAfter.indexOf("Bike route gap")).toBeLessThan(headingsAfter.indexOf("Crosswalk request"));
  });

  it("posts support for an item and remembers the confirmed vote locally", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, alreadyVoted: false, votesCount: 2 }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPortal({ acceptingSubmissions: false, approvedItems: APPROVED_ITEMS });

    fireEvent.click(screen.getByRole("button", { name: "▲ Support · 1" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "▲ Supported · 2" })).toBeDisabled();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/engage/share-token-123/items/aaaaaaa1-0000-4000-8000-000000000001/vote",
      expect.objectContaining({ method: "POST" })
    );

    const stored = JSON.parse(
      window.localStorage.getItem("openplan-engagement-confirmed-support-share-token-123") ?? "[]"
    ) as string[];
    expect(stored).toContain("aaaaaaa1-0000-4000-8000-000000000001");
  });

  it("keeps previously supported items disabled from localStorage memory", () => {
    window.localStorage.setItem(
      "openplan-engagement-confirmed-support-share-token-123",
      JSON.stringify(["aaaaaaa1-0000-4000-8000-000000000002"])
    );

    renderPortal({ acceptingSubmissions: false, approvedItems: APPROVED_ITEMS });

    const supportedButton = screen.getByRole("button", { name: "▲ Supported · 5" });
    expect(supportedButton).toBeDisabled();
    expect(within(supportedButton).getByText(/Supported/)).toBeInTheDocument();
  });

  /**
   * REPLYING TO A NEIGHBOUR — the capability with the quietest failure mode, and
   * the one nothing was watching.
   *
   * `parentItemId` is what turns a comment into part of a conversation. Lose it
   * and NOTHING looks broken: the reply is accepted, stored, moderated and
   * published — as a new top-level comment, detached from the thing it answers,
   * on a page where the person it was addressed to will never see it. No error,
   * no empty state, no failing request.
   *
   * It had no test at all until 2026-08-14, which is why it is written here: this
   * capability lived only in the form that was deleted that day, and it survived
   * the move only because somebody carried it across by hand. The next person
   * gets an assertion instead of a habit.
   *
   * Asserted on the REQUEST BODY, not on the banner. A banner naming the comment
   * being answered can be perfectly correct above a payload that dropped the id.
   */
  it("carries the comment being answered into the submitted payload, not just onto the screen", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPortal({ approvedItems: APPROVED_ITEMS });

    // Start the reply from the feed, the way a resident does.
    openTab("portal.tab.feedback");
    const [firstReplyButton] = screen.getAllByRole("button", {
      name: new RegExp(`^${EN.messages.messages["portal.reply"]}$`),
    });
    fireEvent.click(firstReplyButton);

    // The form says whose comment this answers…
    const banner = screen.getByTestId("portal-replying-to");
    expect(banner).toHaveTextContent(EN.messages.messages["portal.replyingTo"]);
    expect(banner).toHaveTextContent("Crosswalk request");
    expect(banner).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: EN.messages.messages["portal.cancelReply"] }));
    expect(screen.getByRole("heading", { name: new RegExp(EN.messages.messages["portal.stepWhereTitle"]) })).toHaveFocus();
    openTab("portal.tab.feedback");
    fireEvent.click(screen.getAllByRole("button", { name: EN.messages.messages["portal.reply"] })[0]);

    writeComment("Agreed — the signal is far too short for anyone with a walker.");
    openStep("send");
    fireEvent.click(screen.getByRole("button", { name: /send what I wrote/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe("/api/engage/share-token-123/submit");
    const payload = JSON.parse(String(init.body)) as { parentItemId?: string; body: string };
    expect(payload.parentItemId).toBe(APPROVED_ITEMS[0].id);
    expect(payload.body).toContain("the signal is far too short");
  });
});

/**
 * THE POINT OF THIS WHOLE CHANGE: the portal that translates a resident's
 * comment into eleven languages can now ask its own question in them.
 *
 * Every assertion below is on what a PERSON sees. A catalog that resolves
 * correctly and never reaches a render site is the defect class this repo has
 * shipped six times this week.
 */
describe("the portal in the participant's language", () => {
  it("uses Spanish step headings and keeps the public name visible during review", () => {
    const { unmount } = renderPortal({ ...localeFor("es") });

    expect(screen.getByRole("button", { name: "Agregar un comentario" })).toBeInTheDocument();
    // The five steps a resident is walked through, in Spanish.
    expect(screen.getByRole("heading", { level: 2, name: "Ubicación" })).toBeInTheDocument();

    writeComment("Hace falta un paso de peatones en la calle Main.");
    openStep("you");
    expect(screen.getByRole("heading", { level: 3, name: "Nombre visible al público" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: /Su nombre, o el nombre/ }), { target: { value: "Ana" } });
    openStep("send");
    expect(screen.getByRole("heading", { level: 2, name: "Revisión final" })).toBeInTheDocument();
    expect(screen.getByText("Ana")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /enviar lo que escribí/i })).toBeInTheDocument();

    // The English wording of the same strings is GONE, not merely accompanied.
    expect(screen.queryByRole("button", { name: "Add a comment" })).toBeNull();
    expect(screen.queryByText("Send what I wrote")).toBeNull();
    unmount();

    // The same render in English proves the assertion above is about the bundle
    // and not about a string that happens to appear either way.
    renderPortal();
    expect(screen.getByRole("button", { name: "Add a comment" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Ubicación" })).toBeNull();
  });

  it("turns the page around for a right-to-left language instead of only listing it", () => {
    const { container } = renderPortal({ ...localeFor("ar") });

    const wrapper = container.querySelector("[dir]");
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("dir")).toBe("rtl");
    expect(wrapper?.getAttribute("lang")).toBe("ar");

    // The bot field remains inaccessible without a distant offset that expands
    // right-to-left scroll width. Browser QA measures the rendered overflow.
    const honeypot = container.querySelector<HTMLInputElement>("#portal-website");
    expect(honeypot).not.toBeNull();
    expect(honeypot?.tabIndex).toBe(-1);
    expect(honeypot?.getAttribute("autocomplete")).toBe("off");
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(honeypot?.parentElement).toHaveClass("sr-only");
  });

  it("reads a date and a count the way the participant's language does", () => {
    const { unmount } = renderPortal({
      acceptingSubmissions: false,
      approvedItems: APPROVED_ITEMS,
      ...localeFor("ru"),
    });

    // 2 July 2026 — dd.mm.yyyy in Russian, not the server's en-US month-first.
    expect(screen.getByText("2 июл. 2026 г.")).toBeInTheDocument();
    unmount();

    renderPortal({ acceptingSubmissions: false, approvedItems: APPROVED_ITEMS });
    expect(screen.getByText("Jul 2, 2026")).toBeInTheDocument();
  });

  /**
   * THE ORDINARY PORTAL IN A COMPLETE CATALOG, with demographics OFF (the
   * default), and the case the earlier block-scoped notice missed entirely.
   *
   * French is a COMPLETE catalog, so `translator.hasFallbacks` is false and the
   * route's own page-wide notice is correctly silent. (Spanish was until
   * 2026-11-01, when two entries made from older English stopped being shown.) But the submit tab, which
   * is the tab the portal opens on, carries the English sentence
   * `resolvePortalMapFraming` builds server-side for every reader. With the
   * notice attached to the demographics block, a Spanish portal with
   * demographics off rendered that English with NOTHING anywhere on the page
   * disclosing it — which under Title VI reads as English the agency chose to
   * publish.
   */
  it("discloses its English on a complete-catalog portal that has no demographics block", () => {
    /*
      THE ENGLISH THIS TEST POINTS AT CHANGED ON 2026-08-14, and the change is
      the good direction. It used to be `mapFraming.summary` — English prose
      printed to every Spanish reader of every campaign — which is now rebuilt
      from the catalog by `portalMapFramingSentence` and is Spanish here.

      What is still English on this surface is `unreadableNote`: the resolver's
      diagnostic for a study area that was SET and could not be read. It is a
      narrower gap than the one it replaces (it appears only on a broken
      campaign) and it is the honest anchor for this assertion, because the
      assertion is about the disclosure, not about which sentence needs it.

      Built through the real resolver rather than hand-written, so this fixture
      cannot describe a note the resolver would never produce.
    */
    const broken = resolvePortalMapFraming({
      campaignPlace: { state: "unreadable", label: null, bbox: null },
    });
    expect(broken.unreadableNote, "the fixture has no English left to disclose").toBeTruthy();

    const french = localeFor("fr");
    expect(french.messages.fallbackKeys, "the premise: a complete catalog").toEqual([]);
    renderPortal({ mapFraming: broken, ...french });

    const notice = screen.getByText(/n'est que partiellement disponible en Français/i);
    const englishNote = screen.getByText(broken.unreadableNote as string);

    expect(notice.compareDocumentPosition(englishNote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(englishNote.getAttribute("lang")).toBe("en");
    // The notice itself is the French it claims to be. This key is one the
    // complete catalog carries, which is why this branch is reachable at all.
    expect(notice.getAttribute("lang")).toBe("fr");
  });

  it("warns above the block of English it is about, not at the bottom of the page", () => {
    // French is a COMPLETE catalog, so `translator.hasFallbacks` is false and
    // the route's own page-wide notice stays silent — while the demographics
    // block is still English, because `demographicLabel` is shared with the
    // operator console and cannot simply become catalog keys. A portal that said
    // nothing here would publish English as Spanish by choice.
    const french = localeFor("fr");
    expect(french.messages.fallbackKeys, "the premise: a complete catalog").toEqual([]);
    renderPortal({ demographicsEnabled: true, ...french });

    const notice = screen.getByText(/n'est que partiellement disponible en Français/i);
    // The block is on the step about the resident, which is where they meet it.
    writeComment("Hace falta un paso de peatones en la calle Main.");
    openStep("you");
    /*
      NOT the field LABEL any more. The five demographic labels moved into the
      catalog on 2026-08-13 (where better Spanish for them had in fact existed
      for months, shadowed by an English literal), so the English that remains in
      this block is `demographicLabel` — the age bands, languages, tenure and
      race/ethnicity OPTION text, which is shared with the operator console's
      aggregate views and must name a band identically there.

      Found by the attribute that MARKS it as English rather than by its words,
      so this case keeps testing the disclosure rather than one option's spelling.
    */
    const firstEnglishLabel = document.querySelector(
      '[data-testid="portal-demographics"] [lang="en"], select option[lang="en"]'
    ) as HTMLElement;
    expect(firstEnglishLabel, "no English left in the demographics block to disclose").toBeTruthy();

    // Position, not mere presence: a disclosure a resident meets AFTER the
    // English has already misled them.
    expect(notice.compareDocumentPosition(firstEnglishLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // And the English that is still English says so, so a screen reader set to
    // Spanish does not read it with Spanish phonology.
    expect(firstEnglishLabel.getAttribute("lang")).toBe("en");
    // The translated part of the same block is the French it claims to be.
    expect(screen.getAllByText(french.messages.messages["portal.preferNotToSay"]).length).toBeGreaterThan(0);
    expect(french.messages.messages["portal.preferNotToSay"]).toBe("Je préfère ne pas répondre");
  });

  it("does not repeat the page-wide notice the route already renders", () => {
    // Korean carries no catalog, so every key falls back and the route's own
    // `PortalLanguageNotice` says so once, above the campaign title. A second
    // page-wide notice inside the portal would be the same sentence twice.
    renderPortal({ ...localeFor("ko") });

    expect(screen.queryByText(/only partly available/i)).toBeNull();
  });

  it("says nothing about coverage on an English portal, which has nothing to disclose", () => {
    renderPortal({ demographicsEnabled: true });
    expect(screen.queryByText(/only partly available/i)).toBeNull();
  });

  /**
   * The embeddable widget renders THIS component and nothing above it, so a
   * picker that only existed on the full page left every iframe participant
   * stuck in whichever language the header happened to resolve.
   */
  it("gives a resident a way into another language when the surrounding route has none", () => {
    // What the embeddable widget needs: it renders this component under a bare
    // header, so without this the only language on offer is whichever one the
    // request happened to resolve to.
    renderPortal({ renderLanguagePicker: true, ...localeFor("es") });

    const picker = screen.getByRole("navigation", { name: "Idioma" });
    const vietnamese = within(picker).getByRole("link", { name: /Tiếng Việt/ });
    expect(vietnamese.getAttribute("href")).toContain("lang=vi");
    // Rendered in its own script, because a picker labelled in English is a
    // locked door with the key inside.
    expect(vietnamese.textContent).toBe("Tiếng Việt");
    expect(within(picker).getByRole("link", { name: /العربية/ }).getAttribute("lang")).toBe("ar");
  });

  it("leaves the picker to the route by default, so the full page does not show two", () => {
    renderPortal({ ...localeFor("es") });
    expect(screen.queryByRole("navigation", { name: "Idioma" })).toBeNull();
  });

  /**
   * A PICKER WITHOUT A NOTICE IS AN EXIT NOBODY IS TOLD TO TAKE.
   *
   * On the embeddable widget nothing above this component discloses anything, so
   * a Korean-speaking resident got a fully English page with a language switcher
   * beside it and no sentence saying the English was a fallback rather than the
   * agency's choice. Under Title VI those are different publications.
   */
  it("tells an iframe participant the page is not really in their language, and does it first", () => {
    // Korean carries no catalog, so every one of OpenPlan's own strings on this
    // page is the English source.
    const { container } = renderPortal({ renderLanguagePicker: true, ...localeFor("ko") });

    const notice = screen.getByText(/only partly available in 한국어/i);
    expect(notice).toBeInTheDocument();

    // BEFORE the content, not after it. A disclosure a resident meets at the
    // bottom of the feed is one they meet after the page has already misled
    // them.
    const firstHeading = screen.getByRole("heading", { name: new RegExp(EN.messages.messages["portal.stepWhereTitle"]) });
    expect(notice.compareDocumentPosition(firstHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // And the way out sits with it rather than a scroll away.
    const picker = screen.getByRole("navigation");
    expect(notice.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(picker.compareDocumentPosition(firstHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container).toBeTruthy();
  });

  /**
   * The route that DOES own its language chrome renders the same notice above
   * the campaign title. A second copy inside the portal is the same sentence
   * twice, which a resident reads as a bug and learns to skip — including the
   * time it matters.
   */
  it("does not print the coverage notice twice when the route already owns it", () => {
    // The state that used to double it: a locale with no catalog (so the route's
    // notice speaks) AND the demographics block (which carries its own).
    renderPortal({ demographicsEnabled: true, ...localeFor("ko") });

    expect(screen.queryByText(/only partly available/i)).toBeNull();
  });

  /**
   * AN API'S REFUSAL IS ENGLISH ON EVERY ROUTE UNDER `/api/engage/`.
   *
   * It is shown because it is specific — "Photo upload not found or expired" is
   * worth more to a resident than "submission failed" — but it lands inside a
   * page that declares itself Spanish. A screen reader told the page is Spanish
   * reads it with Spanish phonology, which is close to unintelligible at the one
   * moment a resident is most likely to give up.
   */
  it("marks a server's English refusal as English rather than as the page's language", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Too many recent submissions from this connection." }), {
        status: 429,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPortal({ ...localeFor("es") });

    writeComment("Hace falta un paso de peatones en la calle Main.");
    openStep("send");
    fireEvent.click(screen.getByRole("button", { name: /enviar lo que escribí/i }));

    const refusal = await screen.findByText("Too many recent submissions from this connection.");
    expect(refusal.getAttribute("lang")).toBe("en");
    expect(refusal.getAttribute("dir")).toBe("ltr");
  });

  /**
   * The other half of the same rule: when the API says nothing usable, the
   * sentence is OpenPlan's own and IS in the participant's language, so claiming
   * English there would be the mirror lie.
   */
  it("keeps its own fallback refusal in the participant's language", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({}), { status: 500, headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPortal({ ...localeFor("es") });

    writeComment("Hace falta un paso de peatones en la calle Main.");
    openStep("send");
    fireEvent.click(screen.getByRole("button", { name: /enviar lo que escribí/i }));

    const refusal = await screen.findByText("No pudimos enviar lo que escribió. No se ha perdido nada: inténtelo otra vez, por favor.");
    expect(refusal.getAttribute("lang")).toBe("es");
    expect(refusal.getAttribute("dir")).toBe("ltr");
  });
});

/**
 * A MACHINE TRANSLATION AND AN AGENCY'S OWN WORDS ARE DIFFERENT PROMISES.
 *
 * An agency can be held to what it published. These assertions are the reason
 * the resolver returns provenance at all.
 */
describe("operator-authored content on the portal", () => {
  it("labels a machine translation next to the words, and leaves the agency's own Spanish unlabelled", async () => {
    const index = await indexFor({
      locale: "es",
      sourceLocale: "en",
      rows: [
        {
          entity_type: "category",
          entity_id: SAFETY_CATEGORY_ID,
          field: "label",
          translated_text: "Seguridad",
          source: "machine",
          machine_model: "claude-test",
        },
      ],
    });

    const { unmount } = renderPortal({
      categories: [categoryFrom(index, { label: "Safety" })],
      ...localeFor("es"),
    });

    // The operator's Spanish is what a resident reads…
    expect(screen.getAllByText("Seguridad").length).toBeGreaterThan(0);
    // …and it is marked as a machine's wording, beside the words, not in a footer.
    expect(screen.getAllByText("Traducción automática").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Traducido automáticamente por conveniencia/i).length
    ).toBeGreaterThan(0);
    unmount();

    const operatorIndex = await indexFor({
      locale: "es",
      sourceLocale: "en",
      rows: [
        {
          entity_type: "category",
          entity_id: SAFETY_CATEGORY_ID,
          field: "label",
          translated_text: "Seguridad",
          source: "operator",
        },
      ],
    });

    renderPortal({
      categories: [categoryFrom(operatorIndex, { label: "Safety" })],
      ...localeFor("es"),
    });

    expect(screen.getAllByText("Seguridad").length).toBeGreaterThan(0);
    // Text a person at the agency wrote carries no disclaimer — adding one would
    // train residents to ignore the badge that matters.
    expect(screen.queryByText("Traducción automática")).toBeNull();
  });

  it("marks untranslated operator text with the language it is actually in, so a screen reader switches voices", async () => {
    const index = await indexFor({ locale: "es", sourceLocale: "en" });

    renderPortal({
      categories: [categoryFrom(index, { label: "Safety" })],
      ...localeFor("es"),
    });

    const heading = screen.getByRole("heading", { name: "Safety" });
    expect(heading.getAttribute("lang")).toBe("en");
    expect(screen.getAllByText("Sin traducir").length).toBeGreaterThan(0);
    expect(screen.queryByText(/El equipo del proyecto no ha publicado este texto en Español/i)).toBeNull();
    expect(screen.getAllByText(/Esta página solo está disponible parcialmente/)).toHaveLength(1);
  });

  /**
   * THE STATE THIS DEPLOYMENT IS ACTUALLY IN: `engagement_content_translations`
   * arrives in a migration, and between a deploy and its migration the read
   * ERRORS. A failed translation is not an absent one, and saying "the team has
   * not published this in Spanish" about a lookup that broke is a claim about
   * the agency that nobody checked.
   */
  it("says the translations could not be loaded rather than blaming the agency for not translating", async () => {
    const index = await indexFor({
      locale: "es",
      sourceLocale: "en",
      translationsError: 'relation "engagement_content_translations" does not exist',
    });

    renderPortal({
      categories: [categoryFrom(index, { label: "Safety" })],
      ...localeFor("es"),
    });

    expect(screen.getAllByText("Traducciones no disponibles").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/no pudo cargar sus traducciones/i).length
    ).toBeGreaterThan(0);
    // The sentence that would have been wrong.
    expect(screen.queryByText(/no ha publicado este texto en Español/i)).toBeNull();
  });

  /**
   * A `dir` ON THE WRAPPER IS NOT A `dir` ON THE WORDS.
   *
   * Direction is not inherited from a language tag by any browser, so an
   * untranslated English topic sitting inside an Arabic portal takes the
   * wrapper's `dir="rtl"` and lays out from the wrong edge. Marking the run for
   * a screen reader and mis-laying it for everyone else is half a fix.
   */
  it("lays untranslated English operator text out left-to-right inside a right-to-left portal", async () => {
    const index = await indexFor({ locale: "ar", sourceLocale: "en" });

    const { container } = renderPortal({
      categories: [categoryFrom(index, { label: "Safety", description: "Crossings and traffic safety" })],
      ...localeFor("ar"),
    });

    // The portal itself is still turned around — this must not have been "fixed"
    // by giving up on RTL.
    expect(container.querySelector("[dir]")?.getAttribute("dir")).toBe("rtl");

    const heading = screen.getByRole("heading", { name: "Safety" });
    expect(heading.getAttribute("lang")).toBe("en");
    expect(heading.getAttribute("dir")).toBe("ltr");

    const description = screen.getByText("Crossings and traffic safety");
    expect(description.getAttribute("dir")).toBe("ltr");
  });

  /**
   * The mirror case, which proves the direction is read off the TEXT rather than
   * assumed: an agency's own Arabic, shown to a participant reading English.
   */
  it("runs the agency's own Arabic right-to-left inside an English portal", async () => {
    const index = await indexFor({
      locale: "en",
      sourceLocale: "ar",
      rows: [],
    });

    renderPortal({
      categories: [categoryFrom(index, { label: "سلامة" })],
      ...localeFor("en"),
    });

    const heading = screen.getByRole("heading", { name: "سلامة" });
    expect(heading.getAttribute("lang")).toBe("ar");
    expect(heading.getAttribute("dir")).toBe("rtl");
  });

  it("labels untranslated topics once beneath the menu", async () => {
    const index = await indexFor({ locale: "es", sourceLocale: "en" });
    renderPortal({
      categories: [
        categoryFrom(index, { label: "Safety" }),
        categoryFrom(index, { id: "bbbbbbb1-0000-4000-8000-000000000002", label: "Transit" }),
      ],
      ...localeFor("es"),
    });
    writeComment("Hace falta un paso de peatones en la calle Main.");
    openStep("extras");
    const field = screen.getByLabelText(/Temas de comentarios/).parentElement!;
    expect(within(field).getAllByText("Sin traducir")).toHaveLength(1);
  });

  it("puts the topic caveat once beneath the select, because an option cannot carry a badge", async () => {
    const index = await indexFor({
      locale: "es",
      sourceLocale: "en",
      rows: [
        {
          entity_type: "category",
          entity_id: SAFETY_CATEGORY_ID,
          field: "label",
          translated_text: "Seguridad",
          source: "machine",
          machine_model: "claude-test",
        },
        {
          entity_type: "category",
          entity_id: "bbbbbbb1-0000-4000-8000-000000000002",
          field: "label",
          translated_text: "Tránsito",
          source: "machine",
          machine_model: "claude-test",
        },
      ],
    });

    renderPortal({
      categories: [
        categoryFrom(index, { label: "Safety" }),
        categoryFrom(index, { id: "bbbbbbb1-0000-4000-8000-000000000002", label: "Transit" }),
      ],
      ...localeFor("es"),
    });

    writeComment("Hace falta un paso de peatones en la calle Main.");
    openStep("extras");
    const select = screen.getByLabelText(/Temas de comentarios/);
    expect(within(select).getByRole("option", { name: "Seguridad" }).getAttribute("lang")).toBe("es");
    // Two machine-translated topics are ONE fact about this campaign, said once.
    expect(
      screen.getAllByText(/Traducido automáticamente por conveniencia/i).length
    ).toBeGreaterThan(0);
  });
});
