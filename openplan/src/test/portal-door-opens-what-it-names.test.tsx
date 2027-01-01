const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
/**
 * THE MAP'S ONE LINK OPENS WHAT ITS LABEL NAMES.
 *
 * A resident pressed "Take the survey" and met the comment form again: the link
 * said survey and pointed at the plain page behind the map, which always opened
 * on "Add a comment". The survey was behind a second tab. The label and the
 * address now come from one decision in the map shell, and the page behind it
 * reads the choice back.
 *
 * The round-trip test below takes the address the shell really renders, parses
 * it the way the route does, and hands the result to the real page component.
 * A test that typed "?view=survey" on both sides would stay green if the two
 * ends stopped agreeing on the word.
 *
 * WHAT THIS CANNOT PROVE: jsdom does not scroll, so the "#portal-sections" part
 * of the address is only checked to name an element that exists.
 */
import { surveyAnswersKey, surveyDraftTokenKey } from "@/lib/engagement/held-text";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import {
  emptyPortalTranslationIndex,
  resolveOperatorText,
} from "@/lib/engagement/portal-i18n/operator-text";
import {
  PORTAL_SECTIONS_ANCHOR,
  portalHrefForView,
  portalRequestedView,
  portalSearchStringWithoutView,
  type PortalSearchParams,
} from "@/lib/engagement/portal-search-params";

vi.mock("mapbox-gl", async () => {
  const { createMapboxGlModuleFake } = await import("@/test/helpers/mapbox-gl-fake");
  return createMapboxGlModuleFake();
});
vi.mock("mapbox-gl/dist/mapbox-gl.css", () => ({}));

const EN_LOCALE = resolvePortalLocale({ requested: "en", acceptLanguage: null });
const EN_MESSAGES = buildPortalMessageBundle(EN_LOCALE);
const EN_INDEX = emptyPortalTranslationIndex("en");
const words = EN_MESSAGES.messages;

function text(entity: "campaign" | "survey_question" | "close_loop_entry", id: string, field: string, value: string) {
  return resolveOperatorText(EN_INDEX, { entity, id, field } as Parameters<typeof resolveOperatorText>[1], value);
}

let PublicMapShell: typeof import("@/components/engagement/public-map-shell").PublicMapShell;
let PublicEngagementPortal: typeof import("@/components/engagement/public-engagement-portal").PublicEngagementPortal;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "pk.test-token-for-the-participant-map");
  vi.resetModules();
  PublicMapShell = (await import("@/components/engagement/public-map-shell")).PublicMapShell;
  PublicEngagementPortal = (await import("@/components/engagement/public-engagement-portal"))
    .PublicEngagementPortal;
});
afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  refresh.mockReset();
  window.localStorage.clear();
});

type ShellProps = ComponentProps<typeof PublicMapShell>;
type PortalProps = ComponentProps<typeof PublicEngagementPortal>;

function renderShell(detailsContents: ShellProps["detailsContents"], detailsHref = "/engage/share-token-12345/about") {
  render(
    <PublicMapShell
      shareToken="share-token-12345"
      acceptingSubmissions
      categories={[]}
      items={[]}
      readFailures={{ comments: false, categories: false, closeLoop: false, project: false }}
      mapFraming={resolvePortalMapFraming({})}
      messages={EN_MESSAGES}
      campaignTitle={text("campaign", "campaign-1", "title", "Downtown listening campaign")}
      campaignDescription={null}
      detailsHref={detailsHref}
      detailsContents={detailsContents}
      mapAvailable
    />
  );
  return screen.getByTestId("portal-details-link");
}

const SURVEY_QUESTION: NonNullable<PortalProps["surveyQuestions"]>[number] = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  questionType: "free_text",
  prompt: "What would make this street safer?",
  promptText: text("survey_question", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "prompt", "What would make this street safer?"),
  helpText: null,
  helpTextText: null,
  required: false,
  config: {},
  mapFramingNote: null,
  options: [],
};

const TEAM_RESPONSE: NonNullable<PortalProps["closeLoopEntries"]>[number] = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  themeTitle: "Crossings",
  youSaid: "Crossing Main Street takes too long.",
  weDid: "The signal now gives walkers a head start.",
  categoryLabel: null,
  themeTitleText: text("close_loop_entry", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "theme_title", "Crossings"),
  youSaidText: text("close_loop_entry", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "you_said", "Crossing Main Street takes too long."),
  weDidText: text("close_loop_entry", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "we_did", "The signal now gives walkers a head start."),
  categoryLabelText: null,
};

function portal(overrides: Partial<PortalProps> = {}, Portal = PublicEngagementPortal) {
  const props: PortalProps = {
    campaignTitle: { text: "Main Street" },
    mapFraming: resolvePortalMapFraming({}),
    shareToken: "share-token-12345",
    acceptingSubmissions: true,
    engagementType: "map_feedback",
    categories: [],
    approvedItems: [],
    locale: EN_LOCALE,
    messages: EN_MESSAGES,
    ...overrides,
  };
  return <Portal {...props} />;
}

function renderPortal(overrides: Partial<PortalProps> = {}) {
  return render(portal(overrides));
}

const tab = (label: string) => screen.queryByRole("button", { name: new RegExp(`^${label}`) });

/** The query of a rendered link, the way a Next route receives it. */
function searchParamsOf(href: string): PortalSearchParams {
  return Object.fromEntries(new URL(href, "https://example.test").searchParams.entries());
}

describe("the link on the map", () => {
  it("asks for the survey when it says Take the survey, and keeps the language", () => {
    const door = renderShell({ survey: true, comments: true, closeLoop: true }, "/engage/share-token-12345/about?lang=es");
    expect(door).toHaveTextContent(words["portal.openDetailsSurvey"]);
    expect(door).toHaveAttribute("href", `/engage/share-token-12345/about?lang=es&view=survey#${PORTAL_SECTIONS_ANCHOR}`);
  });

  it("asks for the team's response when it says What the team did", () => {
    const door = renderShell({ survey: false, comments: true, closeLoop: true });
    expect(door).toHaveTextContent(words["portal.openDetailsHint"]);
    expect(door).toHaveAttribute("href", `/engage/share-token-12345/about?view=closeloop#${PORTAL_SECTIONS_ANCHOR}`);
  });

  it("asks for nothing in particular when it says About this project", () => {
    const door = renderShell({ survey: false, comments: true, closeLoop: false });
    expect(door).toHaveTextContent(words["portal.openDetails"]);
    expect(door).toHaveAttribute("href", "/engage/share-token-12345/about");
  });
});

describe("the page behind the link", () => {
  it.each(["en", "es"])("opens a cited comment in the reader's chosen %s before and after hydration", (requested) => {
    const locale = resolvePortalLocale({ requested, acceptLanguage: requested === "en" ? "es" : "en" });
    const item = {
      id: "pin-1", title: "Signal timing", body: "There is no time to cross.", parentItemId: null, categoryId: null,
      submittedBy: null, latitude: 39, longitude: -121, createdAt: "2026-12-01T00:00:00Z", votesCount: 2, photoUrl: null,
    };
    const reply = { ...item, id: "reply", title: null, body: "Give us five more seconds.", parentItemId: item.id };
    const props = {
      contextSearch: `lang=${requested}&view=closeloop`, locale, messages: buildPortalMessageBundle(locale),
      approvedItems: [{ ...item, id: "pin-2", title: "Bus stop", body: "Another location." }, item, reply],
      closeLoopEntries: [{ ...TEAM_RESPONSE, sourceItemIds: [item.id, reply.id] }],
    };
    const initial = (initialView: PortalProps["initialView"]) => new DOMParser().parseFromString(
      `<body>${renderToStaticMarkup(portal({ ...props, initialView }))}</body>`, "text/html"
    );
    const links = initial("closeloop").querySelectorAll('[data-testid="close-loop-sources"] a');
    const paused = new DOMParser().parseFromString(renderToStaticMarkup(
      portal({ ...props, acceptingSubmissions: false, initialView: "feedback" })
    ), "text/html");
    expect(paused.querySelector("#comment-pin-1 h4")?.textContent).toBe(requested === "es" ? "Respuestas (1)" : "Replies (1)");
    expect(paused.querySelector("#comment-reply")?.textContent).not.toContain(requested === "es" ? "Responder" : "Reply");
    expect([...links].map(link => link.textContent)).toEqual([item.title, reply.body]);
    for (const [index, source] of [item, reply].entries()) {
      const href = links[index].getAttribute("href")!;
      expect(href).toBe(`?lang=${requested}&view=feedback&comment=${source.id}#comment-${source.id}`);
      const feedback = initial(portalRequestedView(searchParamsOf(href)));
      expect(feedback.getElementById(href.split("#")[1])?.textContent).toContain(source.body);
    }

    const view = renderPortal({ ...props, initialView: "closeloop" });
    expect(screen.getByRole("link", { name: item.title })).toHaveAttribute(
      "href", `/engage/share-token-12345?item=pin-1&lang=${requested}`
    );
    expect(screen.getByRole("link", { name: reply.body })).toHaveAttribute(
      "href", `?lang=${requested}&view=feedback&comment=reply#comment-reply`
    );
    view.rerender(portal({ ...props, initialView: "closeloop", approvedItems: [reply] }));
    expect(screen.queryByTestId("close-loop-sources")).toBeNull();
    view.rerender(portal({ ...props, initialView: "closeloop",
      readFailures: { comments: true, categories: false, project: false, closeLoop: false } }));
    expect(screen.queryByTestId("close-loop-sources")).toBeNull();
    view.rerender(portal({ ...props, initialView: "closeloop", previewMode: true }));
    expect(screen.queryByTestId("close-loop-sources")).toBeNull();
  });

  it.each(["reply", "mapless comment"])("focuses a second or repeated %s from a feedback address", async (kind) => {
    let Portal = PublicEngagementPortal;
    if (kind === "mapless comment") {
      vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "");
      vi.stubEnv("NEXT_PUBLIC_MAPBOX_TOKEN", "");
      vi.stubEnv("NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL", "");
      vi.resetModules();
      Portal = (await import("@/components/engagement/public-engagement-portal")).PublicEngagementPortal;
    }
    const contextSearch = "lang=en&group=a&group=b&view=feedback";
    const parent = {
      id: "parent", title: "Shelter", body: "At the bus stop.", categoryId: null, submittedBy: null,
      latitude: null, longitude: null, createdAt: "2026-12-01T00:00:00Z",
    };
    const sources = ["Add a bench", "Add a light"].map((title, i) => ({
      ...parent, id: `source-${i}`, parentItemId: kind === "reply" ? parent.id : null, title, body: `Detail ${i}`,
    }));
    const original = location.href;
    try {
      history.replaceState(null, "", `/engage/share-token-12345/about?${contextSearch}&comment=source-1#comment-source-1`);
      render(portal({
        contextSearch: location.search.slice(1), initialView: "feedback", approvedItems: [parent, ...sources],
        closeLoopEntries: [{ ...TEAM_RESPONSE, sourceItemIds: sources.map(source => source.id) }],
      }, Portal));
      for (const source of [sources[1], sources[1], sources[0]]) {
        fireEvent.click(tab(words["portal.tab.closeLoop"])!);
        const link = screen.getByRole("link", { name: source.title });
        const anchor = `comment-${source.id}`;
        expect(link).toHaveAttribute("href", `?${contextSearch}&comment=${source.id}#${anchor}`);
        // Suppress jsdom navigation only after the portal had its chance to handle the click.
        const modified = vi.fn((event: Event) => {
          const handled = event.defaultPrevented;
          event.preventDefault();
          return handled;
        });
        document.addEventListener("click", modified, { once: true });
        fireEvent.click(link, { ctrlKey: true });
        expect(modified).toHaveReturnedWith(false);
        expect(link).toBeInTheDocument();
        if (source === sources[0]) {
          // A different query loads the target document, including its own language links.
          document.addEventListener("click", modified, { once: true });
          fireEvent.click(link);
          expect(modified).toHaveLastReturnedWith(false);
          continue;
        }
        fireEvent.click(link);
        expect(location.hash).toBe(`#${anchor}`);
        expect(document.getElementById(anchor)).toHaveFocus();
        expect(document.activeElement).toHaveTextContent(source.body);
      }
    } finally {
      history.replaceState(null, "", original);
    }
  });

  it("lets readers without scripts reach comments and responses without losing the language or other choices", () => {
    const contextSearch = "lang=en&group=a&group=b&view=survey";
    const props = { contextSearch, closeLoopEntries: [TEAM_RESPONSE], surveyQuestions: [SURVEY_QUESTION] };
    const page = (initialView: PortalProps["initialView"]) => {
      const html = renderToStaticMarkup(portal({ ...props, initialView }));
      return new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
    };
    const links = [...page("survey").querySelectorAll("noscript a")];
    expect(links.map(link => link.textContent)).toEqual([words["portal.tab.feedback"], words["portal.tab.closeLoop"]]);
    for (const [i, view] of ["feedback", "closeloop"].entries()) {
      const href = links[i].getAttribute("href")!;
      expect(href).toBe(`?lang=en&group=a&group=b&view=${view}#portal-sections`);
      const target = page(portalRequestedView(searchParamsOf(href)));
      expect(target.getElementById("portal-sections")?.textContent).toContain(i ? TEAM_RESPONSE.weDid : words["portal.noFeedbackYet"]);
    }
  });

  it("returns unsent answers after a refusal and a reload with comments closed", async () => {
    const send = vi.spyOn(global, "fetch").mockResolvedValue(Response.json({ error: "Closed" }, { status: 403 }));
    const props = { initialView: "survey" as const, surveyQuestions: [SURVEY_QUESTION] };
    const view = renderPortal(props);
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "Stop sign" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit survey/ }));
    expect(await screen.findByText("Survey closed")).toBeInTheDocument();
    view.unmount();
    renderPortal({ ...props, acceptingSubmissions: false });
    expect(await screen.findByRole("list", { name: words["survey.notSent"] })).toHaveTextContent("Stop sign");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps the last answer for copying after the only question disappears with storage blocked", async () => {
    const send = vi.spyOn(global, "fetch").mockResolvedValue(Response.json({ error: "Changed" }, { status: 409 }));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Blocked"); });
    const view = renderPortal({ initialView: "survey", surveyQuestions: [SURVEY_QUESTION] });
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "Fix the crossing" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit survey/ }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    view.rerender(portal({ initialView: "survey", surveyQuestions: [] }));
    expect(await screen.findByRole("list", { name: words["survey.notSent"] })).toHaveTextContent("What would make this street safer?Fix the crossing");
    fireEvent.click(tab(words["portal.tab.feedback"])!);
    expect(screen.queryByRole("list", { name: words["survey.notSent"] })).toBeNull();
    expect(tab(words["portal.tab.survey"])).toBeEnabled();
    fireEvent.click(tab(words["portal.tab.survey"])!);
    expect(screen.getByRole("list", { name: words["survey.notSent"] })).toHaveTextContent("Fix the crossing");
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Submit survey/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy" }));
    await waitFor(() => expect(screen.queryByText("Fix the crossing")).toBeNull());
    expect(send).toHaveBeenCalledOnce();
  });

  it("recovers a token-only save with no current questions and retains it until discard succeeds", async () => {
    const share = "share-token-12345";
    const key = surveyDraftTokenKey(share);
    const token = "r".repeat(43);
    const store = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
      if (name === surveyAnswersKey(share)) throw new DOMException("Full", "QuotaExceededError");
      store.call(this, name, value);
    });
    const copied = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: copied } });
    const send = vi.spyOn(global, "fetch")
      .mockResolvedValueOnce(Response.json({ saved: true, resumeToken: token, expiresAt: "2027-01-20T00:00:00Z" }));
    const view = renderPortal({ initialView: "survey", surveyQuestions: [SURVEY_QUESTION] });
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "More shade" } });
    fireEvent.click(screen.getByRole("button", { name: words["survey.saveForLater"] }));
    await waitFor(() => expect(localStorage.getItem(key)).toBe(token));
    expect(localStorage.getItem(surveyAnswersKey(share))).toBeNull();
    const saved = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(saved.answers[0].answer.text).toBe("More shade");
    view.unmount();

    send.mockResolvedValueOnce(Response.json({ answers: saved.answers }))
      .mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ discarded: true }));
    renderPortal({ surveyQuestions: [] });
    expect(send).toHaveBeenCalledOnce();
    fireEvent.click(await screen.findByRole("button", { name: /Survey/ }));
    expect(await screen.findByRole("list", { name: words["survey.notSent"] })).toHaveTextContent("More shade");
    expect(screen.queryByRole("button", { name: /Submit survey/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(copied).toHaveBeenCalledWith("What would make this street safer?\nMore shade");
    const clear = () => fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy" }));
    clear();
    expect(await screen.findByText(words["survey.draftDiscardFailed"])).toBeVisible();
    expect(screen.getByText("More shade")).toBeVisible();
    expect(localStorage.getItem(key)).toBe(token);
    expect(send).toHaveBeenCalledTimes(3);
    clear();
    await waitFor(() => expect(screen.queryByText("More shade")).toBeNull());
    expect(localStorage.getItem(key)).toBeNull();
    expect(send.mock.calls.slice(1).map(([url, init]) => [String(url), init?.method, JSON.parse(String(init?.body))])).toEqual([
      ["/api/engage/" + share + "/survey/draft/resume", "POST", { resumeToken: token }],
      ["/api/engage/" + share + "/survey/draft", "DELETE", { resumeToken: token }],
      ["/api/engage/" + share + "/survey/draft", "DELETE", { resumeToken: token }],
    ]);
  });

  it.each([
    { kind: "single choice", language: "en", explanation: "We can’t show a saved answer because the original wording is missing." },
    { kind: "ranking", language: "es", explanation: "No podemos mostrar una respuesta guardada porque falta el texto original." },
  ])("explains a retired $kind without labels and lets the resident retry discarding it", async ({ kind, language, explanation }) => {
    const share = "share-token-12345";
    const key = surveyDraftTokenKey(share);
    const token = "t".repeat(43);
    localStorage.setItem(key, token);
    const locale = resolvePortalLocale({ requested: language, acceptLanguage: null });
    const messages = buildPortalMessageBundle(locale);
    const labels = messages.messages;
    const option = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const other = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const answer = kind === "ranking" ? { ranking: [option, other] } : { option_id: option };
    const send = vi.spyOn(global, "fetch")
      .mockResolvedValueOnce(Response.json({
        answers: [{ questionId: SURVEY_QUESTION.id, answer }],
        prompt: "Private question", options: [{ id: option, label: "Private choice" }],
      }))
      .mockResolvedValueOnce(Response.json({ error: "Private error" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ discarded: true }));
    const { container } = renderPortal({ surveyQuestions: [], locale, messages });
    fireEvent.click(tab(labels["portal.tab.survey"])!);
    expect(await screen.findByText(explanation)).toBeVisible();
    const discard = () => screen.getByRole("button", { name: labels["survey.draftDiscard"] });
    const checkPrivacy = () => {
      for (const hidden of [SURVEY_QUESTION.id, option, other, token, "Private"]) expect(container.innerHTML).not.toContain(hidden);
    };
    checkPrivacy();
    expect(send).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: labels["survey.copyAnswers"] })).toBeNull();
    fireEvent.click(discard());
    expect(await screen.findByText(labels["survey.draftDiscardFailed"])).toBeVisible();
    expect(screen.getByText(explanation)).toBeVisible();
    expect(localStorage.getItem(key)).toBe(token);
    checkPrivacy();
    fireEvent.click(discard());
    expect(await screen.findByText(labels["survey.draftDiscarded"])).toBeVisible();
    expect(screen.queryByText(explanation)).toBeNull();
    expect(screen.queryByRole("button", { name: labels["survey.draftDiscard"] })).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(surveyAnswersKey(share)) ?? "").not.toContain(option);
    expect(send.mock.calls.map(([url, init]) => [String(url), init?.method, JSON.parse(String(init?.body))])).toEqual([
      ["/api/engage/" + share + "/survey/draft/resume", "POST", { resumeToken: token }],
      ["/api/engage/" + share + "/survey/draft", "DELETE", { resumeToken: token }],
      ["/api/engage/" + share + "/survey/draft", "DELETE", { resumeToken: token }],
    ]);
  });

  it.each(["resume failed", "already closed", "legacy local copy", "legacy start over"])("clears only visible answers with a separate site draft (%s)", async (when) => {
    const share = "share-token-12345";
    const token = "s".repeat(43);
    localStorage.setItem(surveyDraftTokenKey(share), token);
    localStorage.setItem(surveyAnswersKey(share), JSON.stringify({
      version: 1, answers: { [SURVEY_QUESTION.id]: { text: "Local answer" } }, submittedBy: "",
      ...(when.startsWith("legacy") ? {} : { siteDraft: null }),
    }));
    const send = vi.spyOn(global, "fetch");
    const startOver = when === "legacy start over";
    const open = when === "resume failed" || startOver;
    if (open) send.mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 503 }));
    send.mockResolvedValueOnce(Response.json({ answers: [{ questionId: SURVEY_QUESTION.id, answer: { text: "Separate site answer" } }] }));
    const props = { initialView: "survey" as const, surveyQuestions: [SURVEY_QUESTION] };
    const view = renderPortal({ ...props, acceptingSubmissions: open });
    if (open) await screen.findByText(words["survey.draftCheckFailed"]);
    if (startOver) {
      expect(screen.getByDisplayValue("Local answer")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: words["recovery.new"] }));
      view.rerender(portal({ ...props, acceptingSubmissions: false }));
    } else {
      if (open) view.rerender(portal({ ...props, acceptingSubmissions: false }));
      expect(await screen.findByText("Local answer")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy" }));
    }
    expect(send.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(0);
    await waitFor(() => expect(screen.queryByText("Local answer")).toBeNull());
    expect(send).toHaveBeenCalledTimes(open ? 1 : 0);
    expect(localStorage.getItem(surveyDraftTokenKey(share))).toBe(token);
    expect(screen.queryByText("Separate site answer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: words["survey.draftOpen"] }));
    expect(await screen.findByText("Separate site answer")).toBeVisible();
    expect(send.mock.calls.map(([url]) => String(url))).toEqual(Array(open ? 2 : 1).fill("/api/engage/" + share + "/survey/draft/resume"));
  });

  it("keeps token-only recovery out of previews and other campaigns", () => {
    localStorage.setItem(surveyDraftTokenKey("share-token-12345"), "r".repeat(43));
    const send = vi.spyOn(global, "fetch").mockRejectedValue(new Error("Unexpected request"));
    const view = renderPortal({ previewMode: true });
    expect(tab(words["portal.tab.survey"])).toBeNull();
    view.rerender(portal({ shareToken: "other-campaign" }));
    expect(tab(words["portal.tab.survey"])).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("opens on the survey for a resident who pressed Take the survey", () => {
    const door = renderShell({ survey: true, comments: true, closeLoop: false });
    const href = door.getAttribute("href") ?? "";
    cleanup();

    const { container } = renderPortal({
      surveyQuestions: [SURVEY_QUESTION],
      initialView: portalRequestedView(searchParamsOf(href)),
    });

    expect(tab(words["portal.tab.survey"])).toHaveAttribute("aria-pressed", "true");
    expect(tab(words["portal.tab.submit"])).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("What would make this street safer?")).toBeInTheDocument();
    // The address lands on the tabs, so they must carry the id it names.
    expect(container.querySelector(`#${href.split("#")[1]}`)).toContainElement(tab(words["portal.tab.survey"]));
  });

  it("opens on what the team did for a resident who pressed that", () => {
    const door = renderShell({ survey: false, comments: true, closeLoop: true });
    const href = door.getAttribute("href") ?? "";
    cleanup();

    renderPortal({
      closeLoopEntries: [TEAM_RESPONSE],
      initialView: portalRequestedView(searchParamsOf(href)),
    });

    expect(tab(words["portal.tab.closeLoop"])).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("The signal now gives walkers a head start.")).toBeInTheDocument();
  });

  it("still opens on the comment form when nothing was asked for", () => {
    renderPortal({ surveyQuestions: [SURVEY_QUESTION] });
    expect(tab(words["portal.tab.submit"])).toHaveAttribute("aria-pressed", "true");
    expect(tab(words["portal.tab.survey"])).toHaveAttribute("aria-pressed", "false");
  });

  it("falls back to its usual start when the address asks for a survey the campaign does not have", () => {
    renderPortal({ initialView: "survey" });
    expect(tab(words["portal.tab.survey"])).toBeNull();
    expect(tab(words["portal.tab.submit"])).toHaveAttribute("aria-pressed", "true");
  });
});

describe("reading and writing the choice on an address", () => {
  it("reads only the two parts a link can name", () => {
    expect(portalRequestedView({ view: "survey" })).toBe("survey");
    expect(portalRequestedView({ view: ["closeloop", "survey"] })).toBe("closeloop");
    expect(portalRequestedView({ view: "submit" })).toBeNull();
    expect(portalRequestedView({ lang: "es" })).toBeNull();
    expect(portalRequestedView(undefined)).toBeNull();
  });

  it("replaces a choice already on the address instead of repeating it", () => {
    expect(portalHrefForView("/engage/x/about?view=closeloop&lang=es", "survey")).toBe(
      `/engage/x/about?view=survey&lang=es#${PORTAL_SECTIONS_ANCHOR}`
    );
    expect(portalHrefForView("/engage/x/about?lang=es", null)).toBe("/engage/x/about?lang=es");
  });

  it("leaves the choice off the way back to the map", () => {
      expect(portalSearchStringWithoutView({ lang: "es", view: "feedback", comment: "reply", item: "stop" })).toBe("lang=es&item=stop");
    expect(portalSearchStringWithoutView({ view: "survey" })).toBe("");
  });
});
