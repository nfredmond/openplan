import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { portalSourceFingerprint } from "@/lib/engagement/portal-i18n/catalog-sources";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A CLOSED CAMPAIGN STILL ANSWERS AT ITS PRINTED ADDRESS, read-only.
 *
 * A resident who opens a postcard link after the comment period ends used to
 * get the generic not-found page. The link now answers with a notice that the
 * comment period has ended, and with nothing from the campaign: staff close a
 * campaign to take it offline, and a campaign can be closed without ever
 * having been public.
 *
 * THE FAKE APPLIES ITS FILTERS, for the reason
 * `engagement-public-slug-resolution.test.ts` gives: this loader runs on the
 * service-role client, so the `.eq()` calls are the whole access control. A
 * fake that ignored them would stay green with the status filter deleted. The
 * draft and archived cases below are the ones that fail if the closed read
 * ever stops naming `closed`.
 */

type Row = Record<string, unknown>;
type RecordedRead = { table: string; columns: string; filters: Array<{ column: string; value: unknown }> };

const readLog: RecordedRead[] = [];
const rpcLog: string[] = [];
let tableRows: Record<string, Row[]>;
let closeLoopEntries: Row[];

function fakeQuery(record: RecordedRead) {
  // The approved-comment read pages by a keyset cursor and stops only on an
  // empty page, so the fake has to honour the cursor or the read never ends.
  let cursor: { createdAt: string; id: string } | null = null;
  const matches = (): Row[] =>
    (tableRows[record.table] ?? [])
      .filter((row) => record.filters.every((filter) => row[filter.column] === filter.value))
      .filter(
        (row) =>
          !cursor ||
          String(row.created_at) < cursor.createdAt ||
          (String(row.created_at) === cursor.createdAt && String(row.id) > cursor.id)
      );

  const q: {
    eq: (column: string, value: unknown) => typeof q;
    order: () => typeof q;
    or: (value: string) => typeof q;
    limit: () => typeof q;
    range: () => typeof q;
    maybeSingle: () => Promise<{ data: Row | null; error: null }>;
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise<unknown>;
  } = {
    eq: (column, value) => {
      record.filters.push({ column, value });
      return q;
    },
    order: () => q,
    or: (value) => {
      const parsed = value.match(/^created_at\.lt\.(.*),and\(created_at\.eq\.(.*),id\.gt\.(.*)\)$/);
      if (!parsed) throw new Error(`Unexpected cursor filter: ${value}`);
      cursor = { createdAt: parsed[1], id: parsed[3] };
      return q;
    },
    limit: () => q,
    range: () => q,
    maybeSingle: async () => ({ data: matches()[0] ?? null, error: null }),
    then: (resolve) => Promise.resolve({ data: matches(), error: null }).then(resolve),
  };
  return q;
}

const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});

vi.mock("next/navigation", () => ({ notFound: () => notFoundMock() }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => null }) }));
vi.mock("mapbox-gl", async () => {
  const { createMapboxGlModuleFake } = await import("@/test/helpers/mapbox-gl-fake");
  return createMapboxGlModuleFake();
});
vi.mock("mapbox-gl/dist/mapbox-gl.css", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => ({
      select: (columns: string) => {
        const record: RecordedRead = { table, columns, filters: [] };
        readLog.push(record);
        return fakeQuery(record);
      },
    }),
    rpc: async (name: string, args: { p_campaign: string; p_published_only: boolean }) => {
      rpcLog.push(name);
      return {
        data: {
          campaignId: args.p_campaign,
          publishedOnly: args.p_published_only,
          count: closeLoopEntries.length,
          entries: closeLoopEntries,
        },
        error: null,
      };
    },
  }),
}));

import PublicEngagementMapPage, {
  generateMetadata as mapPageMetadata,
} from "@/app/(portal)/engage/[shareToken]/page";
import PublicEngagementAboutPage, {
  generateMetadata as aboutPageMetadata,
} from "@/app/(portal)/engage/[shareToken]/about/page";
import {
  loadPublicPortalBundle,
  loadPublicPortalResultForShareValue,
} from "@/lib/engagement/public-portal-data";
import { PUBLIC_SHARE_TOKEN_LENGTH } from "@/lib/engagement/public-portal";

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "c".repeat(PUBLIC_SHARE_TOKEN_LENGTH);
const SLUG = "elm-street-plan";

function campaignRow(status: string): Row {
  return {
    id: CAMPAIGN_ID,
    workspace_id: "22222222-2222-4222-8222-222222222222",
    project_id: null,
    title: "Elm Street safety plan",
    summary: "Internal note for staff.",
    public_description: "Tell us where Elm Street feels unsafe.",
    status,
    engagement_type: "map_feedback",
    configuration_version_id: null,
    participation_starts_at: null,
    participation_ends_at: null,
    // Left open on purpose: the closed page must refuse submissions because of
    // the campaign status, not because this flag happened to be off.
    allow_public_submissions: true,
    submissions_closed_at: null,
    demographics_enabled: false,
    updated_at: "2026-08-01T00:00:00.000Z",
    accessibility_contact_label: null,
    accessibility_contact_email: null,
    accessibility_contact_phone: null,
    accessibility_alternate_formats: null,
    share_token: TOKEN,
    public_slug: SLUG,
    submission_geofence_enabled: false,
    default_content_locale: "en",
  };
}

function itemRow(overrides: Row): Row {
  return {
    campaign_id: CAMPAIGN_ID,
    configuration_version_id: null,
    category_id: null,
    title: null,
    submitted_by: null,
    latitude: null,
    longitude: null,
    geometry: null,
    photo_path: null,
    votes_count: 0,
    parent_item_id: null,
    created_at: "2026-07-10T00:00:00.000Z",
    ...overrides,
  };
}

function seed(status: string) {
  tableRows = {
    engagement_campaigns: [campaignRow(status)],
    engagement_public_items: [
      itemRow({
        id: "item-approved",
        status: "approved",
        body: "The crossing at 5th needs a signal.",
        submitted_by: "Dolores Whitfield",
        photo_path: "photos/item-approved.jpg",
      }),
      itemRow({ id: "item-pending", status: "pending", body: "This one was never approved." }),
    ],
  };
  closeLoopEntries = [
    {
      id: "entry-1",
      campaign_id: CAMPAIGN_ID,
      category_id: null,
      theme_title: "Crossings",
      you_said: "People asked for a signal at 5th.",
      we_did: "The signal is in the 2027 budget.",
      status: "published",
      ai_assisted: false,
      source_item_ids: [],
      sort_order: 0,
      published_at: "2026-08-01T00:00:00.000Z",
      created_at: "2026-08-01T00:00:00.000Z",
      updated_at: "2026-08-01T00:00:00.000Z",
    },
  ];
}

const pageArgs = (value: string, lang?: string) => ({
  params: Promise.resolve({ shareToken: value }),
  searchParams: Promise.resolve(lang ? { lang } : {}),
});

beforeEach(() => {
  readLog.length = 0;
  rpcLog.length = 0;
  notFoundMock.mockClear();
  localStorage.clear();
  seed("closed");
});

/** Everything the campaign holds that a closed page must not show. */
const CAMPAIGN_CONTENT = [
  "Elm Street safety plan",
  "Tell us where Elm Street feels unsafe.",
  "Internal note for staff.",
  "The crossing at 5th needs a signal.",
  "Dolores Whitfield",
  "This one was never approved.",
  "Crossings",
  "People asked for a signal at 5th.",
  "The signal is in the 2027 budget.",
];

function expectNoticeOnly(container: HTMLElement) {
  const notice = screen.getByTestId("closed-campaign-notice");
  expect(notice.getAttribute("role")).toBe("status");

  const headings = screen.getAllByRole("heading", { level: 1 });
  expect(headings).toHaveLength(1);
  expect(notice.contains(headings[0])).toBe(true);

  for (const text of CAMPAIGN_CONTENT) {
    expect(container.textContent).not.toContain(text);
  }

  // Nothing to submit with, and nothing to press. The language picker is made
  // of links.
  for (const selector of ["form", "textarea", "input", "select", "button", "img", "canvas"]) {
    expect(container.querySelector(selector), selector).toBeNull();
  }
  const links = Array.from(container.querySelectorAll("a"));
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    expect(link.getAttribute("href")).toMatch(/[?&]lang=/);
  }
}

/** The closed path may read the campaign row to check its status, and nothing else. */
function expectNoContentReads() {
  expect(rpcLog).toEqual([]);
  expect(readLog.length).toBeGreaterThan(0);
  for (const read of readLog) {
    expect(read.table).toBe("engagement_campaigns");
    const named = read.filters.find((filter) => filter.column === "status")?.value;
    // The active attempt asks for the full row and matches nothing. Any read
    // that can match a closed campaign asks only for what the gate needs.
    if (named !== "active") {
      expect(named).toBe("closed");
      expect(["id, status", "share_token"]).toContain(read.columns.trim());
    }
  }
}

describe("a closed campaign's public page", () => {
  it("says the comment period has ended and shows nothing from the campaign", async () => {
    const { container } = render(await PublicEngagementMapPage(pageArgs(TOKEN, "en")));

    const notice = screen.getByTestId("closed-campaign-notice");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Closed for comments");
    expect(notice.textContent).toContain("Comments are no longer being accepted.");
    expect(notice.textContent).toContain(
      "contact the city, county, tribal government or agency that sent you this link"
    );

    expectNoticeOnly(container);
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("never asks the database for comments, responses or any other campaign content", async () => {
    render(await PublicEngagementMapPage(pageArgs(TOKEN, "en")));

    expectNoContentReads();
  });

  it("renders the same notice-only page at /about", async () => {
    const { container } = render(await PublicEngagementAboutPage(pageArgs(TOKEN, "en")));

    expectNoticeOnly(container);
    expectNoContentReads();
  });

  it("says it in Spanish when the resident asks for Spanish", async () => {
    const { container } = render(await PublicEngagementMapPage(pageArgs(TOKEN, "es")));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Período de comentarios cerrado"
    );
    const notice = screen.getByTestId("closed-campaign-notice");
    expect(notice.textContent).toContain("Ya no se aceptan comentarios.");
    expect(notice.textContent).toContain("el condado, el gobierno tribal o la agencia");
    expectNoticeOnly(container);
  });

  it("shows only this browser's unsent replies and survey on a printed address", async () => {
    localStorage.setItem("openplan-engagement-draft:" + TOKEN + ":reply", JSON.stringify({ body: "My unsent reply" }));
    localStorage.setItem("openplan-engagement-draft:" + TOKEN + ":new", JSON.stringify({ body: "Already sent", receipt: {} }));
    localStorage.setItem("openplan-engagement-draft:" + TOKEN + "extra:new", JSON.stringify({ body: "Another campaign" }));
    localStorage.setItem("openplan.survey.answers." + TOKEN, JSON.stringify({ answers: { a: { text: "My survey" } }, words: { a: "What matters?\nMy survey" } }));
    const { container } = render(await PublicEngagementAboutPage(pageArgs(SLUG, "en")));
    expect(screen.getByRole("list", { name: "Your comment was not sent" })).toHaveTextContent("My unsent reply");
    expect(screen.getByRole("list", { name: "Answers that will not be sent" })).toHaveTextContent("What matters?My survey");
    expect(container.textContent).not.toMatch(/Already sent|Another campaign/);
    expect(container.querySelector("form")).toBeNull();
    expectNoContentReads();
  });

  it.each(["token only", "erased answer", "one answer left", "different draft", "legacy copy", "sent receipt"])(
    "offers separate site discard without opening a closed campaign (%s)", async (kind) => {
      const token = "d".repeat(43);
      const key = "openplan.survey.draft." + TOKEN;
      const copy = "openplan.survey.answers." + TOKEN;
      const receipt = kind === "sent receipt";
      const local = JSON.stringify({
        version: 1, submittedBy: "Pat",
        answers: kind === "erased answer" ? {} : { q: { text: "Local text" } },
        askedAs: kind === "one answer left" ? { q: "earlier", erased: "earlier" } : { q: "earlier" },
        receiptId: receipt ? "private-receipt" : null,
        siteDraft: kind === "legacy copy" ? undefined : portalSourceFingerprint(kind === "different draft" ? "other" : token),
      });
      localStorage.setItem(key, token);
      if (kind !== "token only") localStorage.setItem(copy, local);
      const discard = vi.fn().mockRejectedValueOnce(new Error("Private failure")).mockResolvedValueOnce(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", discard);
      try {
        const { container } = render(await PublicEngagementMapPage(pageArgs(TOKEN, "en")));
        const button = () => screen.getByRole("button", { name: "Discard saved answers" });
        if (kind !== "token only" && !receipt) {
          expect(screen.getByText("Pat")).toBeVisible();
          fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy" }));
          expect(discard).not.toHaveBeenCalled();
          expect(localStorage.getItem(copy)).toBeNull();
        }
        expect(discard).not.toHaveBeenCalled();
        fireEvent.click(button());
        expect(await screen.findByRole("alert")).toHaveTextContent("could not be discarded");
        expect(localStorage.getItem(key)).toBe(token);
        expect(container.innerHTML).not.toContain(token);
        expect(container.textContent).not.toMatch(/Private failure|Local text|private-receipt/);
        fireEvent.click(button());
        await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("button", { name: "Discard saved answers" })).toBeNull();
        expect(localStorage.getItem(copy)).toBe(receipt ? local : null);
        expect(discard.mock.calls).toEqual(Array(2).fill(["/api/engage/" + TOKEN + "/survey/draft", expect.objectContaining({
          method: "DELETE", body: JSON.stringify({ resumeToken: token }),
        })]));
        expectNoContentReads();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it.each(["local", "linked", "retired"])("discards a %s choice without wording on the closed Spanish page", async (kind) => {
    const token = "r".repeat(43);
    const key = "openplan.survey.draft." + TOKEN;
    const copy = "openplan.survey.answers." + TOKEN;
    const linked = kind !== "local";
    if (linked) localStorage.setItem(key, token);
    const local = JSON.stringify({
      answers: kind === "retired" ? {} : { privateQuestion: { option_id: "privateOption" } },
      askedAs: { privateQuestion: "earlier" },
      aside: kind === "retired" ? [{ questionId: "privateQuestion", answer: { ranking: ["privateOption"] } }] : [],
      siteDraft: linked ? portalSourceFingerprint(token) : undefined,
    });
    localStorage.setItem(copy, local);
    const discard = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", discard);
    try {
      const { container } = render(await PublicEngagementAboutPage(pageArgs(SLUG, "es")));
      expect(screen.getByText("No podemos mostrar una respuesta guardada porque falta el texto original.")).toBeVisible();
      expect(container.innerHTML).not.toMatch(/privateQuestion|privateOption/);
      const button = () => screen.getByRole("button", { name: "Descartar las respuestas guardadas" });
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(discard).not.toHaveBeenCalled();
      fireEvent.click(button());
      if (linked) {
        expect(await screen.findByRole("alert")).toHaveTextContent("Puede intentarlo de nuevo");
        expect(localStorage.getItem(copy)).toBe(local);
        expect(localStorage.getItem(key)).toBe(token);
        fireEvent.click(button());
      }
      await waitFor(() => expect(localStorage.getItem(copy)).toBeNull());
      expect(localStorage.getItem(key)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(discard.mock.calls.map(([, init]) => init.method)).toEqual(linked ? ["DELETE", "DELETE"] : []);
      expectNoContentReads();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not discard a newer token in place of the one offered on the closed page", async () => {
    const key = "openplan.survey.draft." + TOKEN;
    localStorage.setItem(key, "a".repeat(43));
    const discard = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", discard);
    try {
      render(await PublicEngagementMapPage(pageArgs(TOKEN, "en")));
      const offered = screen.getByRole("button", { name: "Discard saved answers" });
      localStorage.setItem(key, "b".repeat(43));
      fireEvent.click(offered);
      expect(discard).not.toHaveBeenCalled();
      expect(localStorage.getItem(key)).toBe("b".repeat(43));
      expectNoContentReads();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a linked site draft until the resident clears it and the site confirms", async () => {
    const token = "d".repeat(43);
    const key = "openplan.survey.draft." + TOKEN;
    const copy = "openplan.survey.answers." + TOKEN;
    const savedAt = "2026-12-29T01:02:03.123456+00:00";
    localStorage.setItem(key, token);
    localStorage.setItem(copy, JSON.stringify({ savedAt, answers: { a: { text: "My survey" } }, siteDraft: portalSourceFingerprint(token) }));
    const discard = vi.fn().mockResolvedValueOnce(new Response(null, { status: 409 })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", discard);
    try {
      render(await PublicEngagementAboutPage(pageArgs(SLUG, "en")));
      const clear = screen.getByRole("button", { name: "Clear the saved copy" });
      expect(discard).not.toHaveBeenCalled();
      fireEvent.click(clear);
      expect(await screen.findByRole("alert")).toHaveTextContent("could not be discarded");
      expect(discard).toHaveBeenCalledWith("/api/engage/" + TOKEN + "/survey/draft", expect.objectContaining({
        method: "DELETE", body: JSON.stringify({ resumeToken: token, savedAt }),
      }));
      expect(localStorage.getItem(key)).toBe(token);
      expect(localStorage.getItem(copy)).toContain("My survey");
      fireEvent.click(clear);
      await waitFor(() => expect(screen.queryByText("My survey")).toBeNull());
      expect(localStorage.getItem(key)).toBeNull();
      expect(localStorage.getItem(copy)).toBeNull();
      expectNoContentReads();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("answers at the printed slug with the same notice and no content", async () => {
    const { container } = render(await PublicEngagementMapPage(pageArgs(SLUG, "en")));

    expectNoticeOnly(container);
    expectNoContentReads();
  });

  it("keeps the campaign's title and description out of the tab title and link preview", async () => {
    for (const metadataFor of [mapPageMetadata, aboutPageMetadata]) {
      const metadata = await metadataFor(pageArgs(TOKEN, "en"));

      expect(metadata.title).toBe("Closed for comments");
      const serialized = JSON.stringify(metadata);
      for (const text of CAMPAIGN_CONTENT) expect(serialized).not.toContain(text);
    }
  });

  it("reports closed as its own result, carrying the language and no campaign data", async () => {
    const result = await loadPublicPortalResultForShareValue(TOKEN, { acceptLanguage: null });

    expect(result.status).toBe("closed");
    expect(Object.keys(result).sort()).toEqual(["locale", "messages", "status"]);
    const serialized = JSON.stringify(result);
    for (const text of CAMPAIGN_CONTENT) expect(serialized).not.toContain(text);
    expect(serialized).not.toContain(CAMPAIGN_ID);
    expectNoContentReads();
  });

  it("stays not found for callers that only understand an active campaign", async () => {
    // The embed and every other caller of this wrapper.
    await expect(loadPublicPortalBundle(TOKEN, { acceptLanguage: null })).resolves.toBeNull();
  });

  it("still serves the full page for an active campaign, so the notice is not the only thing this file can see", async () => {
    seed("active");

    const result = await loadPublicPortalResultForShareValue(TOKEN, { acceptLanguage: null });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("unreachable");
    expect(result.bundle.campaign.title).toBe("Elm Street safety plan");
    expect(result.bundle.portalProps.approvedItems).toMatchObject([{
      id: "item-approved",
      photoUrl: `/api/engage/${TOKEN}/items/item-approved/photo`,
    }]);
    expect(JSON.stringify(result.bundle.portalProps)).not.toContain("photos/item-approved.jpg");
    expect(rpcLog).toEqual(["read_engagement_response_snapshot"]);
  });
});

describe("campaigns that must stay not found", () => {
  it.each(["draft", "archived"])("a %s campaign is not found by token or by slug", async (status) => {
    seed(status);

    await expect(PublicEngagementMapPage(pageArgs(TOKEN, "en"))).rejects.toThrow("notFound");
    await expect(PublicEngagementAboutPage(pageArgs(TOKEN, "en"))).rejects.toThrow("notFound");
    await expect(PublicEngagementMapPage(pageArgs(SLUG, "en"))).rejects.toThrow("notFound");

    expect(
      (await loadPublicPortalResultForShareValue(TOKEN, { acceptLanguage: null })).status
    ).toBe("absent");
    expect(
      (await loadPublicPortalResultForShareValue(SLUG, { acceptLanguage: null })).status
    ).toBe("absent");

    // Every campaign read that could open a page named a status, and none
    // named this one.
    const gatingReads = readLog.filter(
      (read) =>
        read.table === "engagement_campaigns" &&
        read.filters.some((filter) => filter.column === "share_token" || filter.column === "public_slug")
    );
    expect(gatingReads.length).toBeGreaterThan(0);
    for (const read of gatingReads) {
      const named = read.filters.find((filter) => filter.column === "status")?.value;
      expect(["active", "closed"]).toContain(named);
    }
  });

  it("an unknown token is not found", async () => {
    await expect(
      PublicEngagementMapPage(pageArgs("z".repeat(PUBLIC_SHARE_TOKEN_LENGTH), "en"))
    ).rejects.toThrow("notFound");
    expect(notFoundMock).toHaveBeenCalled();
  });
});
