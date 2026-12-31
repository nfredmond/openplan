const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicEngagementPortal } from "@/components/engagement/public-engagement-portal";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import { portalSourceFingerprint } from "@/lib/engagement/portal-i18n/catalog-sources";
import { resolvePortalLocale, type PortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import {
  loadPortalTranslationIndex,
  resolveOperatorText,
  resolveOptionalOperatorText,
  type PortalTranslationIndex,
} from "@/lib/engagement/portal-i18n/operator-text";
import { PublicSurveyForm, type PortalSurveyQuestion } from "@/components/engagement/public-survey-form";
import { SURVEY_DRAFT_RETENTION_DAYS } from "@/lib/engagement/survey";

/**
 * THE PART A RESIDENT ACTUALLY MEETS, driven through the component the public
 * route renders — not the survey form in isolation.
 *
 * This repo keeps shipping capabilities that are complete, tested and reachable
 * by nobody, so the assertions below are all about what is on a screen: a
 * question that is not asked until it applies, a save control that exists on the
 * page and says what saving does, and a resumed response whose answers are
 * visible in the widgets rather than only in the form's own state.
 */

const UNFRAMED_MAP = resolvePortalMapFraming({});

function localeFor(tag: string) {
  const locale = resolvePortalLocale({ requested: tag, acceptLanguage: null });
  return { locale, messages: buildPortalMessageBundle(locale) };
}

const EN = localeFor("en");
const ES = localeFor("es");

// Real UUIDs: `visible_when.question_id` is validated as one, so a fixture with
// a friendly id would silently produce an unreadable condition — which the
// evaluator shows unconditionally, and every assertion below would pass while
// proving nothing.
const Q_MODE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const Q_BUS_WHY = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OPT_BUS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OPT_CAR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

/** No translations: the ordinary English campaign, resolved through the real index. */
async function plainIndex(locale: PortalLocale): Promise<PortalTranslationIndex> {
  const client = {
    from: (table: string) => {
      const result =
        table === "engagement_content_translations"
          ? { data: [], error: null }
          : { data: { default_content_locale: null }, error: null };
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () => Promise.resolve(result),
        then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return builder;
    },
  } as unknown as Parameters<typeof loadPortalTranslationIndex>[0];
  return loadPortalTranslationIndex(client, { campaignId: "campaign-1", locale });
}

type SourceQuestion = Omit<PortalSurveyQuestion, "promptText" | "helpTextText" | "options"> & {
  options: { id: string; label: string; value: string | null }[];
};

/** A bus follow-up that applies only to people who travel by bus. */
const CONDITIONAL_SURVEY: SourceQuestion[] = [
  {
    id: Q_MODE,
    questionType: "single_choice",
    prompt: "How do you usually travel here?",
    helpText: null,
    required: false,
    config: {},
    mapFramingNote: null,
    options: [
      { id: OPT_BUS, label: "Bus", value: null },
      { id: OPT_CAR, label: "Car", value: null },
    ],
  },
  {
    id: Q_BUS_WHY,
    questionType: "free_text",
    prompt: "What would make the bus work better for you?",
    helpText: null,
    required: false,
    config: { visible_when: { question_id: Q_MODE, operator: "equals", value: OPT_BUS } },
    mapFramingNote: null,
    options: [],
  },
];

async function questionsFor(locale: PortalLocale, sources = CONDITIONAL_SURVEY): Promise<PortalSurveyQuestion[]> {
  const index = await plainIndex(locale);
  return sources.map((question) => ({
    ...question,
    promptText: resolveOperatorText(index, { entity: "survey_question", id: question.id, field: "prompt" }, question.prompt),
    helpTextText: resolveOptionalOperatorText(
      index,
      { entity: "survey_question", id: question.id, field: "help_text" },
      question.helpText
    ),
    options: question.options.map((option) => ({
      ...option,
      labelText: resolveOperatorText(
        index,
        { entity: "survey_question_option", id: option.id, field: "label" },
        option.label
      ),
    })),
  }));
}

type PortalProps = Parameters<typeof PublicEngagementPortal>[0];

async function openSurveyTab(overrides: Partial<PortalProps> = {}, locale = EN) {
  const props: PortalProps = {
    campaignTitle: { text: "Main Street" },
    mapFraming: UNFRAMED_MAP,
    shareToken: "share-token-123",
    acceptingSubmissions: true,
    engagementType: "map_feedback",
    categories: [],
    approvedItems: [],
    locale: locale.locale,
    messages: locale.messages,
    surveyQuestions: await questionsFor(locale.locale.locale),
    ...overrides,
  };
  const view = render(<PublicEngagementPortal {...props} />);
  fireEvent.click(screen.getByRole("button", { name: new RegExp(locale.messages.messages["portal.tab.survey"], "i") }));
  return view;
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  refresh.mockReset();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("a survey that only asks what applies", () => {
  it("does not ask the bus question until the resident says they take the bus", async () => {
    await openSurveyTab();

    expect(screen.getByText("How do you usually travel here?")).toBeInTheDocument();
    expect(screen.queryByText("What would make the bus work better for you?")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
    await waitFor(() =>
      expect(screen.getByText("What would make the bus work better for you?")).toBeInTheDocument()
    );

    // And it goes away again when they change their mind — the answer with it.
    fireEvent.click(screen.getByRole("radio", { name: /Car/ }));
    await waitFor(() =>
      expect(screen.queryByText("What would make the bus work better for you?")).toBeNull()
    );
  });

  it("tells the resident that some questions depend on their answers", async () => {
    await openSurveyTab();
    expect(screen.getByText(EN.messages.messages["survey.conditionalNote"])).toBeInTheDocument();
  });

  it("says nothing about conditions on a survey that has none", async () => {
    await openSurveyTab({ surveyQuestions: await questionsFor("en", [CONDITIONAL_SURVEY[0]]) });
    expect(screen.queryByText(EN.messages.messages["survey.conditionalNote"])).toBeNull();
  });

  it("never sends an answer to a question that stopped applying", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await openSurveyTab();

    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
    await waitFor(() => screen.getByText("What would make the bus work better for you?"));
    fireEvent.change(screen.getByRole("textbox", { name: "What would make the bus work better for you?" }), {
      target: { value: "more evening buses" },
    });
    fireEvent.click(screen.getByRole("radio", { name: /Car/ }));

    fireEvent.click(screen.getByRole("button", { name: new RegExp(EN.messages.messages["survey.submit"], "i") }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
    const body = JSON.parse(init.body) as { answers: { questionId: string }[] };
    expect(body.answers.map((answer) => answer.questionId)).toEqual([Q_MODE]);
  });

  it("does not submit an answer the resident can no longer see in the box it came from", async () => {
    /**
     * THE STATE THIS CATCHES. A question is hidden, then its condition is met
     * again. Its widget remounts EMPTY, because a hidden widget unmounts and
     * loses its own state — so if the form kept the old answer in its map, the
     * resident would be looking at a blank box while the form quietly submitted
     * what they typed before they changed their mind. Filtering at submit time
     * cannot catch it: by then the question is visible again and the stale
     * answer looks perfectly legitimate.
     */
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await openSurveyTab();

    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
    await waitFor(() => screen.getByText("What would make the bus work better for you?"));
    fireEvent.change(screen.getByRole("textbox", { name: "What would make the bus work better for you?" }), {
      target: { value: "more evening buses" },
    });

    fireEvent.click(screen.getByRole("radio", { name: /Car/ }));
    await waitFor(() => expect(screen.queryByText("What would make the bus work better for you?")).toBeNull());
    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));

    const reshown = (await screen.findByRole("textbox", {
      name: "What would make the bus work better for you?",
    })) as HTMLTextAreaElement;
    // What the resident sees.
    expect(reshown.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: new RegExp(EN.messages.messages["survey.submit"], "i") }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
    // And what the form sends: the same thing.
    expect(init.body).not.toContain("more evening buses");
  });
});

describe("saving a part-finished survey, from the page a resident is on", () => {
  it("offers to save, and states what saving actually does", async () => {
    await openSurveyTab();

    expect(
      screen.getByRole("button", { name: new RegExp(EN.messages.messages["survey.saveForLater"], "i") })
    ).toBeInTheDocument();
    const note = screen.getByText(new RegExp(`${SURVEY_DRAFT_RETENTION_DAYS} days`));
    expect(note).toHaveTextContent(EN.messages.messages["survey.saveForLater"]);
    expect(note).toHaveTextContent(/this browser on this device/i);
    expect(note).toHaveTextContent(/on this site/i);
    expect(screen.queryByText(/server draft|nobody else can open/i)).toBeNull();
  });

  it.each([false, true])("takes Enter in a field to the survey disclosure before sending (preview %s)", async (previewMode) => {
    await openSurveyTab({ previewMode });
    const send = screen.getByRole("button", { name: EN.messages.messages["survey.submit"] });
    const name = screen.getByLabelText(/name/i, { selector: "#survey-submitted-by" });
    name.focus();
    expect(fireEvent.keyDown(name, { key: "Enter", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(false);
    const notice = screen.getByText(EN.messages.messages["survey.reviewNotice"]).closest("p");
    expect(notice).toHaveFocus();
    expect(notice).toBeVisible();
    expect(notice?.nextElementSibling).toBe(send);
    expect(send).toHaveAccessibleDescription(/does not publish your answers.*if approved.*may appear in public downloads.*exact locations.*photos.*filenames.*identifying details you type.*omit the separate name field/i);
    expect((send as HTMLButtonElement).disabled).toBe(previewMode);
    expect(fireEvent.keyDown(send, { key: "Enter" })).toBe(true);
  });

  it("stacks the review note and submit button on a phone", async () => {
    await openSurveyTab();
    const submit = screen.getByRole("button", { name: EN.messages.messages["survey.submit"] });
    expect(submit.parentElement).toHaveClass("flex-col", "sm:flex-row");
    expect(submit.parentElement).toHaveTextContent(EN.messages.messages["survey.reviewNotice"]);
    // An answer is not a comment, so neither note may promise what happens to one.
    expect(screen.getByLabelText(/name/i, { selector: "#survey-submitted-by" })).toHaveAccessibleDescription(
      EN.messages.messages["survey.nameHint"]
    );
    expect(screen.queryByText(EN.messages.messages["portal.reviewNotice"])).toBeNull();
  });

  it("posts what has been answered so far and keeps the credential out of the address bar", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ saved: true, resumeToken: "z".repeat(43), expiresAt: "2026-08-29T00:00:00.000Z" }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await openSurveyTab();

    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(EN.messages.messages["survey.saveForLater"], "i") }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(url).toBe("/api/engage/share-token-123/survey/draft");
    expect(url).not.toContain("resumeToken");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body).answers).toEqual([{ questionId: Q_MODE, answer: { option_id: OPT_BUS }, asked: expect.stringMatching(/^[0-9a-f]{8}$/), words: "How do you usually travel here?\nBus" }]);

    // The participant is told how long the answers will be there, with a date.
    // It is said beside the button that was pressed, not above the questions.
    const saved = await screen.findByText(/You can come back to this page/i);
    const saveButton = screen.getByRole("button", { name: new RegExp(EN.messages.messages["survey.saveForLater"], "i") });
    expect(saveButton.parentElement).toContainElement(saved);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(window.localStorage.getItem("openplan.survey.draft.share-token-123")).toBe("z".repeat(43));
  });

  it("brings the answers back into the widgets themselves, not only into the form's state", async () => {
    window.localStorage.setItem("openplan.survey.draft.share-token-123", "y".repeat(43));
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        answers: [
          { questionId: Q_MODE, answer: { option_id: OPT_BUS } },
          { questionId: Q_BUS_WHY, answer: { text: "more evening buses" } },
        ],
        savedAt: "2026-07-28T09:00:00.000Z",
        expiresAt: "2026-08-27T09:00:00.000Z",
      }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await openSurveyTab();

    await waitFor(() => expect(screen.getByText(/brought back the answers/i)).toBeInTheDocument());
    // The conditional question is shown again BECAUSE the restored answer says
    // it applies — and it carries the resident's own words.
    const restored = await screen.findByRole("textbox", { name: "What would make the bus work better for you?" });
    expect((restored as HTMLTextAreaElement).value).toBe("more evening buses");
    expect((screen.getByRole("radio", { name: /Bus/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("does not re-fill a box with a resumed answer the form has already dropped", async () => {
    /**
     * THE MIRROR OF THE STALE-ANSWER BUG, and it survives a resume.
     *
     * A restored answer is seeded into the widget on mount. Change the earlier
     * answer and the follow-up is hidden and its answer pruned; change it back
     * and the widget mounts AGAIN from the same restored value — while the
     * form's own map no longer has it, and a widget that seeds itself does not
     * emit. The resident then reads their own sentence in the box and the form
     * submits without it. Whichever way it resolves, the box and the payload
     * have to say the same thing; blank is the honest one, because it matches
     * what the form will send.
     */
    window.localStorage.setItem("openplan.survey.draft.share-token-123", "u".repeat(43));
    const fetchMock = vi.fn(async (_url: string, init?: { method?: string; body?: string }) =>
      init?.body && JSON.parse(init.body).resumeToken
        ? ({
            ok: true,
            status: 200,
            json: async () => ({
              answers: [
                { questionId: Q_MODE, answer: { option_id: OPT_BUS } },
                { questionId: Q_BUS_WHY, answer: { text: "more evening buses" } },
              ],
              savedAt: "2026-07-28T09:00:00.000Z",
            }),
          } as Response)
        : ({ ok: true, status: 200, json: async () => ({ success: true }) } as Response)
    );
    vi.stubGlobal("fetch", fetchMock);

    await openSurveyTab();
    await waitFor(() => expect(screen.getByText(/brought back the answers/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("radio", { name: /Car/ }));
    await waitFor(() => expect(screen.queryByText("What would make the bus work better for you?")).toBeNull());
    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));

    const reshown = (await screen.findByRole("textbox", {
      name: "What would make the bus work better for you?",
    })) as HTMLTextAreaElement;
    expect(reshown.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: new RegExp(EN.messages.messages["survey.submit"], "i") }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(1));
    const [, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
    expect(init.body).not.toContain("more evening buses");
  });

  it("does not tell a resident their answers are gone when the check merely failed", async () => {
    // "We could not check" leaves their answers where they are; "they are gone"
    // tells them to start over. The credential is kept, too.
    window.localStorage.setItem("openplan.survey.draft.share-token-123", "x".repeat(43));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "boom" }) } as Response)
    );

    await openSurveyTab();

    // News about an earlier visit stays above the questions.
    const failed = await screen.findByText(/could not check for saved answers/i);
    const firstQuestion = screen.getByText("How do you usually travel here?");
    expect(failed.compareDocumentPosition(firstQuestion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/no longer available/i)).toBeNull();
    expect(window.localStorage.getItem("openplan.survey.draft.share-token-123")).toBe("x".repeat(43));
  });

  it("says the answers are gone, and forgets the credential, when the server says there are none", async () => {
    window.localStorage.setItem("openplan.survey.draft.share-token-123", "w".repeat(43));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ code: "DRAFT_NOT_FOUND" }) } as Response)
    );

    await openSurveyTab();

    await waitFor(() => expect(screen.getByText(/no longer available/i)).toBeInTheDocument());
    expect(window.localStorage.getItem("openplan.survey.draft.share-token-123")).toBeNull();
  });

  it("does not say the saved answers were discarded when the discard failed", async () => {
    /**
     * "Your saved answers have been discarded" IS A CLAIM ABOUT A ROW IN A
     * DATABASE, and `fetch` resolving is not evidence for it — only a network
     * failure rejects, so a 500 from the route arrives as an ordinary response.
     * Saying it anyway would be false twice over: the part-finished
     * demographics are still stored, AND the browser would have thrown away the
     * only credential that could ever reach them again, leaving them there for
     * the whole retention window with nobody able to delete them.
     */
    const token = "v".repeat(43);
    window.localStorage.setItem("openplan.survey.draft.share-token-123", token);
    const fetchMock = vi.fn(async (_url: string, init?: { method?: string }) =>
      init?.method === "DELETE"
        ? ({ ok: false, status: 500, json: async () => ({ error: "Your saved answers could not be discarded right now." }) } as Response)
        : ({
            ok: true,
            status: 200,
            json: async () => ({ answers: [{ questionId: Q_MODE, answer: { option_id: OPT_BUS } }], savedAt: "2026-07-28T09:00:00.000Z" }),
          } as Response)
    );
    vi.stubGlobal("fetch", fetchMock);

    await openSurveyTab();
    // The discard control only exists once this browser holds a live credential.
    const discard = await screen.findByRole("button", {
      name: new RegExp(EN.messages.messages["survey.draftDiscard"], "i"),
    });
    fireEvent.click(discard);

    expect(discard.parentElement).toContainElement(await screen.findByText(/could not be discarded/i));
    expect(screen.queryByText(EN.messages.messages["survey.draftDiscarded"])).toBeNull();
    // And the credential survives, so they can try again.
    expect(window.localStorage.getItem("openplan.survey.draft.share-token-123")).toBe(token);
  });

  it("offers the same thing in Spanish", async () => {
    // A resident reading Spanish is offered saving in Spanish, or the promise
    // about their answers is one they cannot read.
    await openSurveyTab({ surveyQuestions: await questionsFor("es") }, ES);
    expect(screen.getAllByText(/Esta página solo está disponible parcialmente/)).toHaveLength(1);
    expect(screen.getAllByText("Sin traducir").length).toBeGreaterThan(0);
    expect(screen.queryByText(/no ha publicado este texto/)).toBeNull();

    expect(
      screen.getByRole("button", { name: new RegExp(ES.messages.messages["survey.saveForLater"], "i") })
    ).toBeInTheDocument();
    const note = screen.getByText(/guarda un borrador en este sitio/i);
    expect(note).toHaveTextContent(ES.messages.messages["survey.saveForLater"]);
    expect(note).toHaveTextContent(/respuestas se quedan en este navegador y en este dispositivo/i);
  });
});

describe("the copy this browser keeps without being asked", () => {
  const LOCAL_KEY = "openplan.survey.answers.share-token-123";
  const localCopy = () => JSON.parse(window.localStorage.getItem(LOCAL_KEY) ?? "null");
  const keptInBrowser = /Your answers stay in this browser on this device/;
  const broughtBack = EN.messages.messages["survey.answersRestored"];

  it("says the questions changed when the saved version differs", async () => {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify({
      version: 1, answers: { [Q_MODE]: { option_id: OPT_BUS } }, submittedBy: "", configurationVersionId: "previous",
    }));
    await openSurveyTab();
    expect(await screen.findByRole("status")).toHaveTextContent(EN.messages.messages["survey.changed"]);
  });

  it("offers another response in the selected language", async () => {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify({
      version: 1, answers: {}, submittedBy: "", receiptId: "receipt-1",
    }));
    await openSurveyTab({}, ES);
    expect(await screen.findByRole("button", { name: "Borrar la copia guardada · Enviar otra respuesta" })).toBeVisible();
  });

  it("says answers stay in the browser, and says they came back after a reload", async () => {
    const view = await openSurveyTab();
    expect(screen.getByText(keptInBrowser)).toHaveTextContent("30 days");
    fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
    await waitFor(() => expect(localCopy().answers).toEqual({ [Q_MODE]: { option_id: OPT_BUS } }));

    // Nobody pressed Save. The answer is here all the same.
    view.unmount();
    await openSurveyTab();
    expect(await screen.findByRole("status")).toHaveTextContent(broughtBack);
    expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked();
    // Where answers are kept is said once, by the save button.
    expect(screen.getAllByText(keptInBrowser)).toHaveLength(1);
  });

  it("does not say answers came back when nothing was typed", async () => {
    const view = await openSurveyTab();
    await waitFor(() => expect(localCopy()).not.toBeNull());
    view.unmount();
    await openSurveyTab();
    // The kept copy is read just after the form opens.
    await act(async () => {});
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells a shared computer how to clear a sent response, and the button clears it", async () => {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify({
      version: 1, answers: { [Q_MODE]: { option_id: OPT_BUS } }, submittedBy: "First resident", receiptId: "receipt-1",
    }));
    await openSurveyTab();
    expect(await screen.findByText(EN.messages.messages["survey.sharedComputer"])).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy · Submit another response" }));
    await waitFor(() => expect(localCopy()).toMatchObject({ answers: {}, submittedBy: "", receiptId: null }));
    expect(window.localStorage.getItem(LOCAL_KEY)).not.toContain("First resident");
    expect(screen.queryByText(broughtBack)).toBeNull();
    expect(screen.getByRole("radio", { name: /Bus/ })).not.toBeChecked();
  });

  describe("starting over with somebody else's answers on screen", () => {
    const TOKEN_KEY = "openplan.survey.draft.share-token-123";
    const token = "t".repeat(43);
    const discarded = EN.messages.messages["survey.draftDiscarded"];
    const notYours = EN.messages.messages["survey.notYours"];
    const button = (name: string) => screen.getByRole("button", { name });
    const bus = () => screen.getByRole("radio", { name: /Bus/ });
    const keepAnswers = (saved: object = {}) =>
      window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, answers: { [Q_MODE]: { option_id: OPT_BUS } }, submittedBy: "First resident", ...saved }));
    const answerDelete = (status: number) => {
      const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({}), { status }));
      vi.stubGlobal("fetch", send);
      return send;
    };
    const expectEmptied = async () => {
      expect(await screen.findByText(discarded)).toBeInTheDocument();
      expect(bus()).not.toBeChecked();
      await waitFor(() => expect(localCopy()).toMatchObject({ answers: {}, submittedBy: "" }));
      expect(document.activeElement).toHaveTextContent(EN.messages.messages["survey.title"]);
      expect(screen.queryByText(notYours)).toBeNull();
    };

    it("offers a new draft with answers nobody sent, and clears them", async () => {
      const send = answerDelete(200);
      keepAnswers();
      window.localStorage.setItem("openplan-survey-request:share-token-123", "first-residents-request");
      await openSurveyTab();
      expect(await screen.findByText(notYours)).toBeInTheDocument();
      fireEvent.click(button("Start a new draft"));
      await expectEmptied();
      expect(window.localStorage.getItem("openplan-survey-request:share-token-123")).toBeNull();
      // Nothing was saved on the site, so there is nothing to ask it to delete.
      expect(send).not.toHaveBeenCalled();
    });

    it("offers it when the survey changed since", async () => {
      keepAnswers({ configurationVersionId: "an-earlier-version" });
      await openSurveyTab();
      fireEvent.click(await screen.findByRole("button", { name: "Start a new draft" }));
      await expectEmptied();
    });

    it.each(["Discard saved answers", "Start a new draft"])("%s deletes the site draft and the copy in this browser", async (name) => {
      const send = answerDelete(200);
      keepAnswers({ siteDraft: portalSourceFingerprint(token) });
      window.localStorage.setItem(TOKEN_KEY, token);
      await openSurveyTab();
      fireEvent.click(await screen.findByRole("button", { name }));
      await expectEmptied();
      expect(send.mock.calls.map(([, init]) => [init.method, JSON.parse(init.body as string).resumeToken])).toEqual([["DELETE", token]]);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
      expect(screen.queryByRole("button", { name: "Discard saved answers" })).toBeNull();
    });

    it.each(["Discard saved answers", "Start a new draft"])("%s keeps everything, and says so beside itself, when the site draft cannot be deleted", async (name) => {
      answerDelete(500);
      keepAnswers({ siteDraft: portalSourceFingerprint(token) });
      window.localStorage.setItem(TOKEN_KEY, token);
      await openSurveyTab();
      const pressed = await screen.findByRole("button", { name });
      fireEvent.click(pressed);
      const failure = await screen.findByText(EN.messages.messages["survey.draftDiscardFailed"]);
      expect(button(name).parentElement).toContainElement(failure);
      expect(screen.queryByText(discarded)).toBeNull();
      expect(bus()).toBeChecked();
      expect(localCopy().submittedBy).toBe("First resident");
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(button("Discard saved answers")).toBeEnabled();
    });

    it("does not say the answers are gone while this browser still holds them", async () => {
      answerDelete(200);
      keepAnswers({ siteDraft: portalSourceFingerprint(token) });
      window.localStorage.setItem(TOKEN_KEY, token);
      await openSurveyTab();
      const discard = await screen.findByRole("button", { name: "Discard saved answers" });
      const refuse = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("Storage disabled"); });
      fireEvent.click(discard);
      expect(await screen.findByText(EN.messages.messages["survey.draftDiscardFailed"])).toBeInTheDocument();
      expect(screen.queryByText(discarded)).toBeNull();
      refuse.mockRestore();
      fireEvent.click(button("Discard saved answers"));
      await expectEmptied();
    });
  });

  it("does not claim to keep answers when browser storage refuses them", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    await openSurveyTab();
    expect(await screen.findByText(EN.messages.messages["recovery.storageUnavailable"])).toBeInTheDocument();
    expect(screen.queryByText(keptInBrowser)).toBeNull();
  });
});

describe("a survey kept and sent as the resident gave it", () => {
  const LOCAL_KEY = "openplan.survey.answers.share-token-123";
  const TOKEN_KEY = "openplan.survey.draft.share-token-123";
  const token = "s".repeat(43);
  const Q_WISH = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const localCopy = () => JSON.parse(window.localStorage.getItem(LOCAL_KEY) ?? "null");
  const wish = (prompt = "What should we add?"): SourceQuestion => ({
    id: Q_WISH, questionType: "free_text", prompt, helpText: null, required: false, config: {}, mapFramingNote: null, options: [],
  });
  const open = async (sources = [CONDITIONAL_SURVEY[0], wish()], configurationVersionId?: string) =>
    openSurveyTab({ surveyQuestions: await questionsFor("en", sources), configurationVersionId });
  const wishBox = (name = "What should we add?") => screen.getByRole("textbox", { name });
  const type = (value: string) => fireEvent.change(wishBox(), { target: { value } });
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const sent = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

  describe("while it is being sent", () => {
    it("holds the form still and makes every receipt from what was sent", async () => {
      let arrive!: (response: Response) => void;
      const send = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>((resolve) => { arrive = resolve; }));
      vi.stubGlobal("fetch", send);
      await open();
      type("Trees");
      press("Submit survey");
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(wishBox()).toBeDisabled();
      expect(screen.getByLabelText(/name/i, { selector: "#survey-submitted-by" })).toBeDisabled();
      // A place on the map is drawn on a canvas, which a disabled field does not stop.
      expect(wishBox().closest("[inert]")).not.toBeNull();
      for (const tab of screen.getAllByRole("button", { pressed: false })) expect(tab).toBeDisabled();
      // A change that gets in anyway is not recorded.
      type("Buses");
      press(/Comments/);
      arrive(reply({ success: true, sessionId: "session-1" }, 201));

      const receipt = await screen.findByRole("link", { name: "Save receipt" });
      expect(sent(send.mock.calls[0]).answers).toEqual([{ questionId: Q_WISH, answer: { text: "Trees" } }]);
      const answers = { [Q_WISH]: { text: "Trees" } };
      expect(decodeURIComponent(receipt.getAttribute("href")!.split(",").slice(1).join(","))).toBe("Main Street\nReceipt session-1\n\nWhat should we add?\nTrees");
      await waitFor(() => expect(localCopy()).toMatchObject({ receiptId: "session-1", answers }));
      for (const tab of screen.getAllByRole("button", { pressed: false })) expect(tab).toBeEnabled();
    });

    it("lets go again when the send fails, with everything still there", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "Not now." }, 500)));
      await open();
      type("Trees");
      press("Submit survey");
      expect(await screen.findByText("Not now.")).toBeInTheDocument();
      expect(wishBox()).toBeEnabled();
      expect(wishBox()).toHaveValue("Trees");
      expect(screen.getByRole("button", { name: /Comments/ })).toBeEnabled();
    });
  });

  it("keeps a receipt as it was sent after the survey changes", async () => {
    const answers = { [Q_WISH]: { text: "Trees" }, [Q_MODE]: { option_id: OPT_BUS } };
    const saved = JSON.stringify({ version: 1, configurationVersionId: "version-a", answers, submittedBy: "", receiptId: "session-1" });
    window.localStorage.setItem(LOCAL_KEY, saved);
    await open([wish("What should we remove?")], "version-b");
    const receipt = await screen.findByRole("link", { name: "Save receipt" });
    const words = decodeURIComponent(receipt.getAttribute("href")!.split(",").slice(1).join(","));
    // Its questions were never kept, so each goes by its reference and not by today's wording.
    expect(words).toBe(`Main Street\nReceipt session-1\n\n${Q_WISH}\nTrees\n\n${Q_MODE}\n${OPT_BUS}`);
    expect(window.localStorage.getItem(LOCAL_KEY)).toBe(saved);
  });

  describe("when the survey changed since it was answered", () => {
    const changed = EN.messages.messages["survey.changed"];
    const REWORDED = "What should we take away?";
    /** Answer both questions under version A, then come back to version B. */
    const comeBackToB = async (sources = [CONDITIONAL_SURVEY[0], wish(REWORDED)]) => {
      const view = await open(undefined, "version-a");
      fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
      type("Trees");
      await waitFor(() => expect(localCopy().answers).toHaveProperty(Q_WISH));
      view.unmount();
      return open(sources, "version-b");
    };
    const receive = () => {
      const send = vi.fn(async (_url: string, _init: RequestInit) => reply({ success: true, sessionId: "session-1" }, 201));
      vi.stubGlobal("fetch", send);
      return send;
    };

    it("asks again about the question that changed, and only that one, across a reload", async () => {
      const send = receive();
      let view = await comeBackToB();
      for (const visit of ["first", "after a reload"]) {
        expect(await screen.findByRole("status"), visit).toHaveTextContent(changed);
        expect(wishBox(REWORDED)).toHaveValue("Trees");
        expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked();
        expect(screen.getAllByRole("button", { name: "Keep this answer" })).toHaveLength(1);
        press("Submit survey");
        expect(await screen.findByRole("alert")).toHaveTextContent(EN.messages.messages["recovery.changed"]);
        expect(document.activeElement).toContainElement(wishBox(REWORDED));
        expect(send).not.toHaveBeenCalled();
        view.unmount();
        view = await open([CONDITIONAL_SURVEY[0], wish(REWORDED)], "version-b");
      }
      fireEvent.click(await screen.findByRole("button", { name: "Keep this answer" }));
      expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
      expect(document.activeElement).toContainElement(wishBox(REWORDED));
      press("Submit survey");
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(sent(send.mock.calls[0])).toMatchObject({
        configurationVersionId: "version-b",
        answers: [{ questionId: Q_MODE, answer: { option_id: OPT_BUS } }, { questionId: Q_WISH, answer: { text: "Trees" } }],
      });
    });

    it("takes a new answer as the confirmation", async () => {
      const send = receive();
      await comeBackToB();
      await screen.findByRole("button", { name: "Keep this answer" });
      fireEvent.change(wishBox(REWORDED), { target: { value: "Parking" } });
      expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
      press("Submit survey");
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    });

    it("keeps every answer when only something else changed", async () => {
      const send = receive();
      await comeBackToB([CONDITIONAL_SURVEY[0], wish()]);
      expect(await screen.findByRole("status")).toHaveTextContent(changed);
      expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
      press("Submit survey");
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    });

    describe("when the option they chose is gone", () => {
      const gone = EN.messages.messages["survey.answerGone"];
      const noBus = (required = false): SourceQuestion[] => [
        { ...CONDITIONAL_SURVEY[0], required, options: [{ id: OPT_CAR, label: "Car", value: null }] },
        wish(),
      ];
      /** Nothing is sent, and the resident is taken to the question that lost its answer. */
      const expectHeld = async (send: ReturnType<typeof receive>) => {
        expect(await screen.findByText(gone)).toBeInTheDocument();
        expect(screen.getByRole("status")).toHaveTextContent(changed);
        expect(screen.getByRole("radio", { name: /Car/ })).not.toBeChecked();
        expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
        press("Submit survey");
        expect(await screen.findByRole("alert")).toHaveTextContent(EN.messages.messages["recovery.changed"]);
        expect(document.activeElement).toContainElement(screen.getByRole("radio", { name: /Car/ }));
        expect(send.mock.calls.filter(([url]) => url.endsWith("/submit"))).toEqual([]);
      };

      it("holds the send until they leave it blank, across a reload", async () => {
        const send = receive();
        const view = await comeBackToB(noBus());
        await expectHeld(send);
        view.unmount();
        await open(noBus(), "version-b");
        await expectHeld(send);
        press("Leave this blank");
        expect(screen.queryByText(gone)).toBeNull();
        press("Submit survey");
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        expect(sent(send.mock.calls[0]).answers).toEqual([{ questionId: Q_WISH, answer: { text: "Trees" } }]);
      });

      it("takes a new choice, and offers no blank for a required question", async () => {
        const send = receive();
        await comeBackToB(noBus(true));
        await expectHeld(send);
        expect(screen.queryByRole("button", { name: "Leave this blank" })).toBeNull();
        fireEvent.click(screen.getByRole("radio", { name: /Car/ }));
        expect(screen.queryByText(gone)).toBeNull();
        press("Submit survey");
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        expect(sent(send.mock.calls[0]).answers[0]).toEqual({ questionId: Q_MODE, answer: { option_id: OPT_CAR } });
      });

      it("never sends the missing option along with a new selection", async () => {
        const send = receive();
        const pickAny = (options: SourceQuestion["options"]): SourceQuestion[] => [{ ...CONDITIONAL_SURVEY[0], questionType: "multiple_choice", options }];
        window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, configurationVersionId: "version-a", answers: { [Q_MODE]: { option_ids: [OPT_BUS] } }, submittedBy: "" }));
        await open(pickAny([{ id: OPT_CAR, label: "Car", value: null }]), "version-b");
        await screen.findByText(gone);
        fireEvent.click(screen.getByRole("checkbox", { name: /Car/ }));
        press("Submit survey");
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        expect(sent(send.mock.calls[0]).answers).toEqual([{ questionId: Q_MODE, answer: { option_ids: [OPT_CAR] } }]);
      });

      it("holds the send for a draft opened from the site", async () => {
        window.localStorage.setItem(TOKEN_KEY, token);
        const answers = [{ questionId: Q_MODE, answer: { option_id: OPT_BUS }, asked: "0a1b2c3d" }, { questionId: Q_WISH, answer: { text: "Trees" } }];
        const send = vi.fn(async (_url: string, _init: RequestInit) => reply({ answers, savedAt: "2026-12-29T00:00:00.000Z" }));
        vi.stubGlobal("fetch", send);
        await open(noBus());
        await expectHeld(send);
        expect(screen.queryByText(/answers you saved on/)).toBeNull();
      });

      it("does not say answers are back when the only one lost its choice, and still shows it", async () => {
        const view = await open([CONDITIONAL_SURVEY[0]], "version-a");
        fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
        await waitFor(() => expect(localCopy().answers).toHaveProperty(Q_MODE));
        view.unmount();
        await open([noBus()[0]], "version-b");
        await screen.findByText(gone);
        expect(screen.getByRole("status")).toHaveTextContent(EN.messages.messages["recovery.changed"]);
        expect(screen.getByText(/How do you usually travel here\?\s+Bus/)).toBeInTheDocument();
      });
    });

    describe("when a question they answered is gone", () => {
      const heading = "Answers that will not be sent";
      const list = () => screen.queryByRole("region", { name: heading });

      it("keeps the answer to read and copy across reloads, never sends it, and drops it once sent", async () => {
        const send = receive();
        let view = await comeBackToB([CONDITIONAL_SURVEY[0]]);
        for (const visit of ["first", "after a reload"]) {
          await waitFor(() => expect(list(), visit).toHaveTextContent("What should we add?Trees"));
          expect(screen.getAllByRole("status")[0]).toHaveTextContent(changed);
          await waitFor(() => expect(localCopy().aside).toHaveLength(1));
          view.unmount();
          view = await open([CONDITIONAL_SURVEY[0]], "version-b");
        }
        const writeText = vi.fn(async (_text: string) => {});
        vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
        await waitFor(() => expect(list()).not.toBeNull());
        press("Copy");
        expect(await screen.findByText("Copied")).toBeInTheDocument();
        expect(writeText).toHaveBeenCalledWith("What should we add?\nTrees");
        press("Submit survey");
        await screen.findByRole("link", { name: "Save receipt" });
        expect(sent(send.mock.calls[0]).answers).toEqual([{ questionId: Q_MODE, answer: { option_id: OPT_BUS } }]);
        expect(window.localStorage.getItem(LOCAL_KEY)).not.toContain("Trees");
      });

      it("selects the words when the page may not copy them", async () => {
        await comeBackToB([CONDITIONAL_SURVEY[0]]);
        await waitFor(() => expect(list()).not.toBeNull());
        vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: undefined }));
        press("Copy");
        await waitFor(() => expect(screen.getByRole("list", { name: heading })).toHaveFocus());
        expect(String(window.getSelection())).toContain("Trees");
        expect(screen.queryByText("Copied")).toBeNull();
      });

      it("puts the answer back when the question returns", async () => {
        const view = await comeBackToB([CONDITIONAL_SURVEY[0]]);
        await waitFor(() => expect(localCopy().aside).toHaveLength(1));
        view.unmount();
        await open(undefined, "version-c");
        await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
        expect(list()).toBeNull();
        expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
      });

      it("puts the answer back when the choice it depends on is made again, and lets it be cleared", async () => {
        const BIKE = "99999999-9999-4999-8999-999999999999";
        const followUp = CONDITIONAL_SURVEY[1].prompt;
        // The bus choice was replaced, and the follow-up now belongs to the new one.
        const replaced: SourceQuestion[] = [
          { ...CONDITIONAL_SURVEY[0], options: [{ id: BIKE, label: "Bike", value: null }] },
          { ...CONDITIONAL_SURVEY[1], config: { visible_when: { question_id: Q_MODE, operator: "equals", value: BIKE } } },
        ];
        let view = await open(CONDITIONAL_SURVEY, "version-a");
        fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
        fireEvent.change(wishBox(followUp), { target: { value: "More buses" } });
        await waitFor(() => expect(localCopy().answers).toHaveProperty(Q_BUS_WHY));
        view.unmount();
        view = await open(replaced, "version-b");
        await waitFor(() => expect(list()).toHaveTextContent(`${followUp}More buses`));
        fireEvent.click(screen.getByRole("radio", { name: /Bike/ }));
        expect(wishBox(followUp)).toHaveValue("More buses");
        expect(list()).toBeNull();
        fireEvent.change(wishBox(followUp), { target: { value: "" } });
        await waitFor(() => expect(localCopy().answers).not.toHaveProperty(Q_BUS_WHY));
        view.unmount();
        await open(replaced, "version-b");
        await waitFor(() => expect(screen.getByRole("radio", { name: /Bike/ })).toBeChecked());
        expect(wishBox(followUp)).toHaveValue("");
        expect(list()).toBeNull();
      });

      it("fetches the survey again when a save finds it changed, keeping the answer to copy", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "This survey has changed; please reload and try again.", questionId: Q_WISH }, 409)));
        const before = await questionsFor("en", [CONDITIONAL_SURVEY[0], wish()]);
        const form = (surveyQuestions: PortalSurveyQuestion[], configurationVersionId: string) => (
          <PublicSurveyForm shareToken="share-token-123" campaignTitle="Main Street" messages={EN.messages} questions={surveyQuestions} configurationVersionId={configurationVersionId} />
        );
        const view = render(form(before, "version-a"));
        type("Trees");
        await waitFor(() => expect(localCopy()?.answers).toHaveProperty(Q_WISH));
        press("Save and finish later");
        await waitFor(() => expect(refresh).toHaveBeenCalled());
        view.rerender(form(await questionsFor("en", [CONDITIONAL_SURVEY[0]]), "version-b"));
        await waitFor(() => expect(list()).toHaveTextContent("What should we add?Trees"));
        expect(screen.queryByText(/please reload/)).toBeNull();
      });

      it("shows only what they wrote when nobody kept the question, and no reference to it", async () => {
        window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, configurationVersionId: "version-a", submittedBy: "", answers: { [Q_WISH]: { text: "Trees" }, [Q_BUS_WHY]: { option_id: OPT_BUS } } }));
        await open([CONDITIONAL_SURVEY[0]], "version-b");
        await waitFor(() => expect(screen.getByRole("list", { name: heading }).textContent).toBe("Trees"));
      });

      it.each(["site", "browser"])("does not guess the prompt for an unversioned %s draft", async (source) => {
        const answer = { text: "More buses" };
        if (source === "site") {
          window.localStorage.setItem(TOKEN_KEY, token);
          vi.stubGlobal("fetch", vi.fn(async () => reply({ answers: [{ questionId: Q_BUS_WHY, answer }] })));
        } else {
          window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, submittedBy: "", answers: { [Q_BUS_WHY]: answer } }));
        }
        await open(CONDITIONAL_SURVEY);
        await waitFor(() => expect(screen.getByRole("list", { name: heading }).textContent).toBe("More buses"));
      });

      it("does not attach a changed prompt to an older site answer with no saved wording", async () => {
        window.localStorage.setItem(TOKEN_KEY, token);
        vi.stubGlobal("fetch", vi.fn(async () => reply({ answers: [{ questionId: Q_BUS_WHY, answer: { text: "More buses" }, asked: "00000000" }] })));
        await open(CONDITIONAL_SURVEY, "version-b");
        await waitFor(() => expect(screen.getByRole("list", { name: heading }).textContent).toBe("More buses"));
      });

      it("clears it with a new draft", async () => {
        await comeBackToB([CONDITIONAL_SURVEY[0]]);
        await waitFor(() => expect(list()).not.toBeNull());
        press("Start a new draft");
        await waitFor(() => expect(list()).toBeNull());
        expect(window.localStorage.getItem(LOCAL_KEY) ?? "").not.toContain("Trees");
      });

      it("names the question behind an answer only the site kept, before sending anything", async () => {
        window.localStorage.setItem(TOKEN_KEY, token);
        let siteWorks = false;
        const send = vi.fn(async (url: string, _init: RequestInit) => {
          if (!url.endsWith("/resume")) return reply({ success: true, sessionId: "session-1" }, 201);
          return siteWorks
            ? reply({ answers: [{ questionId: Q_WISH, answer: { text: "Trees" }, words: "What should we add?\nTrees" }] })
            : reply({ error: "Later." }, 503);
        });
        vi.stubGlobal("fetch", send);
        await open([CONDITIONAL_SURVEY[0]]);
        await screen.findByText(EN.messages.messages["survey.draftCheckFailed"]);
        fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
        siteWorks = true;
        press("Submit survey");
        await waitFor(() => expect(list()).toHaveTextContent("What should we add?Trees"));
        expect(send.mock.calls.filter(([url]) => url.endsWith("/submit"))).toEqual([]);
        press("Submit survey");
        await screen.findByRole("link", { name: "Save receipt" });
      });
    });

    it("asks about every answer a copy kept before questions were recorded with them", async () => {
      window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, configurationVersionId: "version-a", answers: { [Q_WISH]: { text: "Trees" } }, submittedBy: "" }));
      const view = await open(undefined, "version-b");
      expect(await screen.findByRole("button", { name: "Keep this answer" })).toBeInTheDocument();
      await waitFor(() => expect(localCopy().configurationVersionId).toBe("version-b"));
      view.unmount();
      await open(undefined, "version-b");
      expect(await screen.findByRole("button", { name: "Keep this answer" })).toBeInTheDocument();
    });

    it("keeps the question with the answer in a draft on the site", async () => {
      const send = vi.fn(async (_url: string, _init: RequestInit) => reply({ saved: true, resumeToken: token, expiresAt: "2027-01-28T00:00:00.000Z" }, 201));
      vi.stubGlobal("fetch", send);
      const view = await open(undefined, "version-a");
      type("Trees");
      press("Save and finish later");
      await screen.findByText(/You can come back/);
      const { answers } = sent(send.mock.calls[0]);
      view.unmount();
      window.localStorage.removeItem(LOCAL_KEY);

      send.mockImplementation(async () => reply({ answers, savedAt: "2026-12-29T00:00:00.000Z" }));
      const same = await open([wish()], "version-b");
      expect(await screen.findByText(/brought back the answers/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
      same.unmount();
      window.localStorage.removeItem(LOCAL_KEY);
      await open([wish(REWORDED)], "version-b");
      expect(await screen.findByRole("button", { name: "Keep this answer" })).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(changed);
    });
  });

  describe("saving when this browser keeps nothing", () => {
    const notKept = EN.messages.messages["survey.draftNotKept"];
    const saves = () => vi.stubGlobal("fetch", vi.fn(async () => reply({ saved: true, resumeToken: token, expiresAt: "2027-01-28T00:00:00.000Z" }, 201)));

    it("says leaving loses the answers, and keeps the form open", async () => {
      saves();
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
      await open();
      type("Trees");
      press("Save and finish later");
      expect(await screen.findByText(notKept)).toBeInTheDocument();
      expect(screen.queryByText(/You can come back/)).toBeNull();
      expect(wishBox()).toHaveValue("Trees");
      expect(wishBox()).toBeEnabled();
    });

    it("says the same when the browser drops what it was given", async () => {
      saves();
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {});
      await open();
      type("Trees");
      press("Save and finish later");
      expect(await screen.findByText(notKept)).toBeInTheDocument();
    });

    it("still promises a return when only the site's key could not be kept", async () => {
      saves();
      const setItem = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key === TOKEN_KEY) throw new DOMException("Full", "QuotaExceededError");
        setItem.call(this, key, value);
      });
      await open();
      type("Trees");
      press("Save and finish later");
      expect(await screen.findByText(/You can come back/)).toBeInTheDocument();
      expect(localCopy().answers).toEqual({ [Q_WISH]: { text: "Trees" } });
    });

    it("opens the newer draft from the site when only an older copy stayed here", async () => {
      const unavailable = EN.messages.messages["recovery.storageUnavailable"];
      const send = vi.fn(async (url: string, _init: RequestInit) =>
        url.endsWith("/resume")
          ? reply({ answers: [{ questionId: Q_WISH, answer: { text: "Trees and buses" } }], savedAt: "2026-12-29T00:00:00.000Z" })
          : reply({ saved: true, resumeToken: token, expiresAt: "2027-01-28T00:00:00.000Z" }, 201));
      vi.stubGlobal("fetch", send);
      const view = await open();
      type("Trees");
      await waitFor(() => expect(localCopy().answers).toEqual({ [Q_WISH]: { text: "Trees" } }));
      const setItem = Storage.prototype.setItem;
      const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key === LOCAL_KEY) throw new DOMException("Full", "QuotaExceededError");
        setItem.call(this, key, value);
      });
      type("Trees and buses");
      expect(await screen.findByText(unavailable)).toBeInTheDocument();
      press("Save and finish later");
      expect(await screen.findByText(/You can come back/)).toBeInTheDocument();
      expect(screen.queryByText(unavailable)).toBeNull();
      expect(localCopy()).toBeNull();
      // Later typing is not covered by that promise.
      type("Trees, buses and shade");
      expect(await screen.findByText(unavailable)).toBeInTheDocument();
      expect(screen.queryByText(/You can come back/)).toBeNull();

      view.unmount();
      full.mockRestore();
      await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees and buses"));
    });
  });

  describe("when the browser's copy changed since", () => {
    const OTHER_TOKEN = "o".repeat(43);
    const broughtBack = EN.messages.messages["survey.answersRestored"];
    const openSaved = EN.messages.messages["survey.draftOpen"];
    const trees = { [Q_WISH]: { text: "Trees" } };
    const buses = { [Q_WISH]: { text: "Buses" } };
    /** Another tab on the same page writes its own copy. */
    const otherTabTypes = (answers: object = buses) =>
      window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, answers, askedAs: {}, submittedBy: "", siteDraft: null }));
    /** A site that keeps drafts by key. A save or a send waits for `arrive`. */
    const site = () => {
      const drafts: Record<string, { questionId: string; answer: unknown }[]> = {};
      let revision = 0;
      const savedAt = () => "2026-12-29T00:00:00.00000" + revision + "+00:00";
      const waiting: (() => void)[] = [];
      const send = vi.fn((url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string);
        if (url.endsWith("/resume")) return Promise.resolve(drafts[body.resumeToken] ? reply({ answers: drafts[body.resumeToken], savedAt: savedAt() }) : reply({ code: "DRAFT_NOT_FOUND" }, 404));
        if (init.method === "DELETE") { delete drafts[body.resumeToken]; return Promise.resolve(reply({ discarded: true })); }
        return new Promise<Response>((resolve) => waiting.push(() => {
          const stale = body.savedAt && body.savedAt !== savedAt();
          if (url.endsWith("/submit")) {
            if (!stale) delete drafts[body.resumeToken];
            return resolve(reply({ success: true, sessionId: "session-1", draftCleanup: stale ? "changed" : "removed" }, 201));
          }
          if (stale) return resolve(reply({ code: "DRAFT_CHANGED" }, 409));
          revision++;
          drafts[body.resumeToken ?? token] = body.answers;
          resolve(reply({ saved: true, savedAt: savedAt(), ...(body.resumeToken ? {} : { resumeToken: token }), expiresAt: "2027-01-28T00:00:00.000Z" }));
        }));
      });
      vi.stubGlobal("fetch", send);
      const arrive = async (index = 0) => {
        await waitFor(() => expect(waiting.length).toBeGreaterThan(index));
        await act(async () => waiting.splice(index, 1)[0]());
      };
      const to = (end: string) => send.mock.calls.filter(([url]) => url.endsWith(end));
      return { drafts, send, arrive, to, savedAt };
    };
    const saveTrees = async () => {
      const view = await open();
      type("Trees");
      press("Save and finish later");
      return view;
    };

    /** Keep the first form mounted but off screen while a second form uses the same storage and site. */
    const newerSiteAnswer = async () => {
      const server = site();
      const first = await saveTrees();
      await server.arrive();
      first.container.remove();
      const second = await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      type("Buses");
      press("Save and finish later");
      await server.arrive();
      expect(server.drafts[token][0].answer).toEqual({ text: "Buses" });
      type("");
      await waitFor(() => expect(localCopy()).toMatchObject({ answers: {}, siteDraft: portalSourceFingerprint(token) }));
      second.unmount();
      document.body.append(first.container);
      expect(wishBox()).toHaveValue("Trees");
      return { ...server, first };
    };

    it("ends the return promise as soon as a stale tab edits, before any button click", async () => {
      const { send } = await newerSiteAnswer();
      const erased = localStorage.getItem(LOCAL_KEY);
      send.mockClear();
      expect(screen.getByText(/You can come back/)).toBeVisible();
      type("Benches");
      expect(screen.queryByText(/You can come back/)).toBeNull();
      expect(screen.getByText(EN.messages.messages["survey.draftNotKept"])).toBeVisible();
      type("Benches and shade");
      expect(screen.getByText(EN.messages.messages["survey.draftNotKept"])).toBeVisible();
      expect(wishBox()).toHaveValue("Benches and shade");
      expect(localStorage.getItem(LOCAL_KEY)).toBe(erased);
      expect(send).not.toHaveBeenCalled();
    });

    it("ends the site save notice on a locally retained name edit too", async () => {
      const { arrive } = site();
      await saveTrees();
      await arrive();
      fireEvent.change(document.getElementById("survey-submitted-by")!, { target: { value: "Pat" } });
      expect(localCopy().submittedBy).toBe("Pat");
      expect(screen.queryByText(/You can come back/)).toBeNull();
      expect(screen.queryByText(EN.messages.messages["survey.draftNotKept"])).toBeNull();
    });

    it("keeps an initially unlinked tab from replacing unseen answers to the same question", async () => {
      const { arrive, drafts, to } = site();
      const first = await open();
      first.container.remove();
      const second = await open();
      type("Buses");
      press("Save and finish later");
      await arrive();
      const saved = localStorage.getItem(LOCAL_KEY);
      second.unmount();
      document.body.append(first.container);
      type("Trees");
      expect(localStorage.getItem(LOCAL_KEY)).toBe(saved);
      expect(screen.getByText(EN.messages.messages["survey.draftNotKept"])).toBeVisible();
      press("Save and finish later");
      await screen.findByText(EN.messages.messages["survey.draftSaveFailed"]);
      expect(to("/draft")).toHaveLength(1);
      press("Submit survey");
      await arrive();
      expect(sent(to("/submit")[0])).not.toHaveProperty("resumeToken");
      expect(sent(to("/submit")[0]).answers[0].answer).toEqual({ text: "Trees" });
      expect(to("/resume")).toHaveLength(0);
      expect(drafts[token]?.[0].answer).toEqual({ text: "Buses" });
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(localStorage.getItem(LOCAL_KEY)).toBe(saved);
      press(/Submit another response/);
      await waitFor(() => expect(wishBox()).toHaveValue("Buses"));
    });

    it.each(["Submit survey", "Save and finish later"])("protects the second save when %s finishes last", async (action) => {
      const { arrive, drafts, to, savedAt } = site();
      const first = await saveTrees();
      await arrive();
      const original = savedAt();
      press(action);
      first.container.remove();
      const second = await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      type("Buses");
      press("Save and finish later");
      await arrive(1);
      type("");
      const erased = localStorage.getItem(LOCAL_KEY);
      second.unmount();
      document.body.append(first.container);
      await arrive();
      expect(drafts[token]?.[0].answer).toEqual({ text: "Buses" });
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(localStorage.getItem(LOCAL_KEY)).toBe(erased);
      expect(localCopy().savedAt).toBe(savedAt());
      expect(sent(to("/draft").at(-1)!).savedAt).toBe(original);
      if (action === "Submit survey") {
        expect(sent(to("/submit")[0]).savedAt).toBe(original);
        press(/Submit another response/);
      } else {
        expect(wishBox()).toHaveValue("Trees");
        expect(screen.queryByText(/You can come back/)).toBeNull();
        expect(to("/draft")).toHaveLength(3);
        first.unmount();
        await open();
      }
      fireEvent.click(await screen.findByRole("button", { name: openSaved }));
      await waitFor(() => expect(wishBox()).toHaveValue("Buses"));
    });

    it.each(["changed", "failed", "unchecked", undefined])("retains the key through a receipt when cleanup was %s", async (draftCleanup) => {
      const { arrive, send } = site();
      await saveTrees();
      await arrive();
      send.mockResolvedValueOnce(reply({ success: true, sessionId: "session-1", draftCleanup }));
      press("Submit survey");
      await screen.findByRole("link", { name: "Save receipt" });
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(localCopy().siteDraft).toBeNull();
      press(/Submit another response/);
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
    });

    it("keeps local edits until the resident chooses to clear them and open the changed site draft", async () => {
      const { arrive, send, drafts, to } = site();
      await saveTrees();
      await arrive();
      type("Benches");
      drafts[token] = [{ questionId: Q_WISH, answer: { text: "Buses" } }];
      send.mockResolvedValueOnce(reply({ code: "DRAFT_CHANGED", error: "This draft changed." }, 409));
      press("Save and finish later");
      expect(await screen.findByText("This draft changed.")).toBeVisible();
      expect(wishBox()).toHaveValue("Benches");
      expect(localCopy().answers[Q_WISH].text).toBe("Benches");
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(to("/resume")).toHaveLength(0);
      press("Clear the saved copy · Open saved answers");
      await waitFor(() => expect(wishBox()).toHaveValue("Buses"));
      expect(to("/resume")).toHaveLength(1);
      expect(send.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
    });

    it("sends the resumed revision on discard and keeps both copies on conflict", async () => {
      const { arrive, send, savedAt, to } = site();
      (await saveTrees()).unmount();
      await arrive();
      localStorage.removeItem(LOCAL_KEY);
      await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      send.mockResolvedValueOnce(reply({ code: "DRAFT_CHANGED" }, 409));
      press("Discard saved answers");
      await screen.findByText(EN.messages.messages["survey.draftDiscardFailed"]);
      expect(sent(to("/draft").at(-1)!)).toEqual({ resumeToken: token, savedAt: savedAt() });
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(localCopy().answers).toEqual(trees);
    });

    // A 403 shows the closed heading before the refresh releases the recovery controls.
    async function closeDuring(action: string, recovery: string) {
      const pending = Promise.withResolvers<void>();
      refresh.mockReturnValueOnce(pending.promise);
      try {
        press(action);
        expect(await screen.findByText("Survey closed")).toBeVisible();
        expect(screen.getByRole("button", { name: recovery })).toBeDisabled();
      } finally {
        await act(async () => pending.resolve());
      }
      expect(screen.getByRole("button", { name: recovery })).toBeEnabled();
    }

    it("keeps the newer site answer when a stale tab clears Trees after closure", async () => {
      const { send, to } = await newerSiteAnswer();
      send.mockResolvedValueOnce(reply({ error: "Closed" }, 403));
      await closeDuring("Submit survey", "Clear the saved copy");
      expect(screen.getByText("Trees")).toBeVisible();
      press("Clear the saved copy");
      expect(send.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      expect(screen.queryByText(EN.messages.messages["survey.draftDiscarded"])).toBeNull();
      fireEvent.click(await screen.findByRole("button", { name: openSaved }));
      expect(await screen.findByText("Buses")).toBeVisible();
      expect(to("/resume")).toHaveLength(1);
    });

    it.each(["Save and finish later", "Discard saved answers", "Submit survey"])(
      "protects the newer site answer from a stale tab using %s", async (action) => {
        const { send, arrive, first, to } = await newerSiteAnswer();
        const erased = localStorage.getItem(LOCAL_KEY);
        if (action === "Save and finish later") type("Benches");
        send.mockClear();
        press(action);
        if (action === "Submit survey") {
          await arrive();
          expect(sent(to("/submit")[0])).not.toHaveProperty("resumeToken");
          press("Clear the saved copy · Submit another response");
        } else {
          expect(send).not.toHaveBeenCalled();
        }
        expect(localStorage.getItem(LOCAL_KEY)).toBe(erased);
        expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
        first.unmount();
        await open();
        fireEvent.click(await screen.findByRole("button", { name: openSaved }));
        await waitFor(() => expect(wishBox()).toHaveValue("Buses"));
      }
    );

    it.each(["Save and finish later", "Discard saved answers"])(
      "refuses %s if only the held credential changed or disappeared", async (action) => {
        const { arrive, send } = site();
        const view = await saveTrees();
        await arrive();
        const original = localStorage.getItem(LOCAL_KEY);
        send.mockClear();
        localStorage.removeItem(TOKEN_KEY);
        press(action);
        expect(send).not.toHaveBeenCalled();
        expect(localStorage.getItem(LOCAL_KEY)).toBe(original);
        view.unmount();
        localStorage.setItem(TOKEN_KEY, token);
        await open();
        await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
        localStorage.setItem(TOKEN_KEY, OTHER_TOKEN);
        press(action);
        expect(send).not.toHaveBeenCalled();
        expect(localStorage.getItem(TOKEN_KEY)).toBe(OTHER_TOKEN);
      }
    );

    it("keeps a stored key through a blocked check and allows a safe discard retry", async () => {
      const { arrive, send, drafts } = site();
      await saveTrees();
      await arrive();
      send.mockClear();
      const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage disabled"); });
      press("Discard saved answers");
      expect(send).not.toHaveBeenCalled();
      expect(await screen.findByText(EN.messages.messages["survey.draftDiscardFailed"])).toBeVisible();
      blocked.mockRestore();
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      press("Discard saved answers");
      expect(await screen.findByText(EN.messages.messages["survey.draftDiscarded"])).toBeVisible();
      expect(drafts).toEqual({});
    });

    it("rechecks ownership when an unread draft opens during a save", async () => {
      const { send, to } = site();
      localStorage.setItem(TOKEN_KEY, token);
      send.mockRejectedValueOnce(new Error("Offline"));
      await open();
      await screen.findByText(EN.messages.messages["survey.draftCheckFailed"]);
      type("Trees");
      send.mockImplementationOnce(async () => {
        otherTabTypes();
        return reply({ answers: [] });
      });
      press("Save and finish later");
      await screen.findByText(EN.messages.messages["survey.draftSaveFailed"]);
      expect(to("/resume")).toHaveLength(2);
      expect(to("/draft")).toHaveLength(0);
      expect(localCopy().answers).toEqual(buses);
    });

    it.each([true, false])("retries an expired key only for the same browser copy (changed %s)", async (changed) => {
      const { arrive, send, to } = site();
      await saveTrees();
      await arrive();
      send.mockClear();
      send.mockImplementationOnce(async () => {
        if (changed) otherTabTypes();
        return reply({ code: "DRAFT_NOT_FOUND" }, 404);
      });
      press("Save and finish later");
      if (changed) {
        await screen.findByText(EN.messages.messages["survey.draftSaveFailed"]);
        expect(to("/draft")).toHaveLength(1);
        expect(localCopy().answers).toEqual(buses);
        expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      } else {
        await arrive();
        expect(sent(to("/draft")[1])).not.toHaveProperty("resumeToken");
        expect(await screen.findByText(/You can come back/)).toBeVisible();
      }
    });

    it("can update and discard the draft held only in memory when storage is blocked", async () => {
      const { arrive, drafts, to } = site();
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage disabled"); });
      await saveTrees();
      await arrive();
      type("Buses");
      press("Save and finish later");
      await arrive();
      expect(sent(to("/draft")[1]).resumeToken).toBe(token);
      expect(drafts[token][0].answer).toEqual({ text: "Buses" });
      press("Discard saved answers");
      expect(await screen.findByText(EN.messages.messages["survey.draftDiscarded"])).toBeVisible();
      expect(drafts).toEqual({});
    });

    it("can reopen a draft held only in memory after cleanup encounters a newer revision", async () => {
      const { arrive, send, drafts } = site();
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage disabled"); });
      await saveTrees();
      await arrive();
      drafts[token] = [{ questionId: Q_WISH, answer: { text: "Buses" } }];
      send.mockResolvedValueOnce(reply({ success: true, sessionId: "session-1", draftCleanup: "changed" }));
      press("Submit survey");
      await screen.findByRole("link", { name: "Save receipt" });
      press(/Submit another response/);
      await waitFor(() => expect(wishBox()).toHaveValue("Buses"));
    });

    it("does not promise a return when a late save finds different answers under the same key", async () => {
      const { arrive } = site();
      await saveTrees();
      await arrive();
      type("Benches");
      press("Save and finish later");
      otherTabTypes();
      await arrive();
      expect(screen.queryByText(/You can come back/)).toBeNull();
      expect(wishBox()).toHaveValue("Benches");
      expect(localCopy().answers).toEqual(buses);
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
    });

    it("does not clean up a new draft whose key another tab now holds", async () => {
      const { arrive, send, drafts } = site();
      (await saveTrees()).unmount();
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, answers: buses, submittedBy: "", receiptId: "received" }));
      localStorage.setItem(TOKEN_KEY, token);
      await arrive();
      expect(send.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
      expect(drafts[token]).toHaveLength(1);
    });

    it("deletes a newly created draft when a receipt arrived first in another tab", async () => {
      const { arrive, drafts } = site();
      (await saveTrees()).unmount();
      const receipt = JSON.stringify({ version: 1, answers: trees, submittedBy: "", receiptId: "received" });
      localStorage.setItem(LOCAL_KEY, receipt);
      await arrive();
      expect(localStorage.getItem(LOCAL_KEY)).toBe(receipt);
      expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
      expect(drafts).toEqual({});
    });

    it("keeps newer text typed after the form was closed and opened again, when the first save arrives late", async () => {
      const { arrive, drafts } = site();
      (await saveTrees()).unmount();
      const view = await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      type("Buses");
      await waitFor(() => expect(localCopy().answers).toEqual(buses));
      await arrive();
      expect(localCopy().answers).toEqual(buses);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe(token);

      view.unmount();
      await open();
      await waitFor(() => expect(localCopy().siteDraft).toEqual(expect.any(String)));
      expect(wishBox()).toHaveValue("Buses");
      // The next save goes to that same draft.
      press("Save and finish later");
      await arrive();
      expect(Object.keys(drafts)).toEqual([token]);
      expect(drafts[token][0].answer).toEqual({ text: "Buses" });
    });

    it("adds a late save's draft to a form already open, instead of leaving it behind", async () => {
      const { arrive, drafts, to } = site();
      (await saveTrees()).unmount();
      await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      type("");
      fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
      await arrive();
      press("Save and finish later");
      await arrive();
      expect(await screen.findByText(/You can come back/)).toBeInTheDocument();
      expect(sent(to("/draft").at(-1)!).resumeToken).toBe(token);
      // The cleared answer does not come back with it.
      expect(drafts[token].map(({ questionId }) => questionId)).toEqual([Q_MODE]);
      expect(wishBox()).toHaveValue("");
    });

    it("leaves another tab's newer answers and its key to the site alone", async () => {
      const { arrive, drafts } = site();
      await saveTrees();
      otherTabTypes();
      const theirs = window.localStorage.getItem(LOCAL_KEY);
      window.localStorage.setItem(TOKEN_KEY, OTHER_TOKEN);
      drafts[OTHER_TOKEN] = [];
      await arrive();
      expect(window.localStorage.getItem(LOCAL_KEY)).toBe(theirs);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe(OTHER_TOKEN);
      expect(await screen.findByText(EN.messages.messages["survey.draftNotKept"])).toBeInTheDocument();
      // Nobody could open the draft this tab just made.
      await waitFor(() => expect(Object.keys(drafts)).toEqual([OTHER_TOKEN]));
      type("Benches");
      expect(wishBox()).toHaveValue("Benches");
      expect(localStorage.getItem(LOCAL_KEY)).toBe(theirs);
      expect(screen.getByText(EN.messages.messages["survey.draftNotKept"])).toBeVisible();
    });

    it("holds the other tabs of the page while a save is on its way", async () => {
      const { arrive } = site();
      await saveTrees();
      await waitFor(() => expect(screen.getByRole("button", { name: /Comments/ })).toBeDisabled());
      await arrive();
      expect(screen.getByRole("button", { name: /Comments/ })).toBeEnabled();
    });

    it("keeps an erased last answer erased, and offers the site's older one separately", async () => {
      const { arrive, to } = site();
      const view = await saveTrees();
      await arrive();
      expect(screen.queryByRole("button", { name: openSaved })).toBeNull();
      type("");
      await waitFor(() => expect(localCopy().answers).toEqual({}));
      view.unmount();
      await open();
      const offer = await screen.findByRole("button", { name: openSaved });
      expect(wishBox()).toHaveValue("");
      expect(to("/resume")).toHaveLength(0);
      let finish!: (response: Response) => void;
      vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
      fireEvent.click(offer);
      expect(offer).toBeInTheDocument();
      expect(offer).toBeDisabled();
      expect(offer).toHaveAttribute("aria-busy", "true");
      expect(screen.getByRole("button", { name: "Submit survey" })).toBeDisabled();
      finish(reply({ answers: [{ questionId: Q_WISH, answer: { text: "Trees" } }] }));
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      expect(screen.queryByRole("button", { name: openSaved })).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
    });

    it.each(["at once", "after a reload that kept only a name"])("does not say answers are back while the older ones are still on their way, %s", async (when) => {
      const { arrive } = site();
      const first = await saveTrees();
      await arrive();
      first.unmount();
      const view = await open();
      expect(await screen.findByText(broughtBack)).toBeInTheDocument();
      if (when !== "at once") fireEvent.change(document.getElementById("survey-submitted-by")!, { target: { value: "Pat" } });
      type("");
      await waitFor(() => expect(localCopy().answers).toEqual({}));
      if (when !== "at once") {
        view.unmount();
        await open();
        await waitFor(() => expect(document.getElementById("survey-submitted-by")).toHaveValue("Pat"));
        expect(screen.queryByText(/brought back/)).toBeNull();
        // The name may be somebody else's.
        expect(screen.getByRole("button", { name: "Start a new draft" })).toBeEnabled();
      }
      let finish!: (response: Response) => void;
      vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
      press(openSaved);
      await waitFor(() => expect(screen.getByRole("button", { name: openSaved })).toBeDisabled());
      expect(screen.queryByText(/brought back/)).toBeNull();
      finish(reply({ answers: [{ questionId: Q_WISH, answer: { text: "Trees" } }], savedAt: "2026-12-29T00:00:00.000Z" }));
      expect(await screen.findByText(/brought back the answers/)).toBeInTheDocument();
      expect(wishBox()).toHaveValue("Trees");
    });

    it.each(["empty", "name only", "one answer left"])("offers the older site answer after closure when a local answer was erased (%s)", async (remaining) => {
      const { arrive, send, to } = site();
      const view = await saveTrees();
      await arrive();
      if (remaining === "name only") fireEvent.change(document.getElementById("survey-submitted-by")!, { target: { value: "Pat" } });
      if (remaining === "one answer left") fireEvent.click(screen.getByRole("radio", { name: /Bus/ }));
      type("");
      await waitFor(() => expect(localCopy().answers).not.toHaveProperty(Q_WISH));
      view.unmount();
      await openSurveyTab({ surveyQuestions: await questionsFor("en", [CONDITIONAL_SURVEY[0], wish()]), acceptingSubmissions: false });
      if (remaining !== "empty") {
        expect(await screen.findByText(remaining === "name only" ? "Pat" : "Bus")).toBeVisible();
        press("Clear the saved copy");
        expect(send.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
        await waitFor(() => expect(localCopy()).toMatchObject({ answers: {}, submittedBy: "" }));
      }
      const offer = await screen.findByRole("button", { name: openSaved });
      expect(to("/resume")).toHaveLength(0);
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      send.mockRejectedValueOnce(new Error("Offline"));
      fireEvent.click(offer);
      expect(await screen.findByText(EN.messages.messages["survey.draftCheckFailed"])).toBeVisible();
      expect(localStorage.getItem(TOKEN_KEY)).toBe(token);
      press(openSaved);
      expect(await screen.findByText("Trees")).toBeVisible();
      expect(screen.queryByRole("button", { name: openSaved })).toBeNull();
      expect(to("/resume")).toHaveLength(2);
      expect(send.mock.calls.filter(([, init]) => init.method === "DELETE")).toHaveLength(0);
    });

    it("opens the older site answer beside a name after the site refuses a blank save", async () => {
      const { arrive, send, to } = site();
      await saveTrees();
      await arrive();
      fireEvent.change(document.getElementById("survey-submitted-by")!, { target: { value: "Pat" } });
      type("");
      send.mockResolvedValueOnce(reply({ error: "Closed" }, 403));
      await closeDuring("Save and finish later", openSaved);
      expect(to("/resume")).toHaveLength(0);
      press(openSaved);
      expect(await screen.findByText("Trees")).toBeVisible();
      expect(screen.getByText("Pat")).toBeVisible();
      expect(screen.queryByRole("button", { name: openSaved })).toBeNull();
      expect(to("/resume")).toHaveLength(1);
    });

    it("keeps an answer erased when the save of it arrives after the form was closed", async () => {
      const { arrive } = site();
      (await saveTrees()).unmount();
      const view = await open();
      await waitFor(() => expect(wishBox()).toHaveValue("Trees"));
      type("");
      await waitFor(() => expect(localCopy().answers).toEqual({}));
      await arrive();
      view.unmount();
      await open();
      expect(await screen.findByRole("button", { name: openSaved })).toBeInTheDocument();
      expect(wishBox()).toHaveValue("");
      expect(screen.queryByText(/brought back/)).toBeNull();
    });

    it("offers nothing once the blank form itself was saved", async () => {
      const { arrive } = site();
      await saveTrees();
      await arrive();
      type("");
      expect(screen.getByRole("button", { name: openSaved })).toBeInTheDocument();
      press("Save and finish later");
      await arrive();
      await waitFor(() => expect(screen.queryByRole("button", { name: openSaved })).toBeNull());
    });

    it("does not put a receipt over another tab's newer answers, and opens those next", async () => {
      const { arrive } = site();
      await open();
      type("Trees");
      press("Submit survey");
      otherTabTypes();
      await arrive();
      await screen.findByRole("link", { name: "Save receipt" });
      expect(localCopy().answers).toEqual(buses);
      press("Clear the saved copy · Submit another response");
      expect(await screen.findByText(broughtBack)).toBeInTheDocument();
      expect(wishBox()).toHaveValue("Buses");
    });

    it("keeps the receipt when the reply arrives after the form was closed", async () => {
      const { arrive } = site();
      const view = await open();
      type("Trees");
      press("Submit survey");
      view.unmount();
      await arrive();
      expect(localCopy()).toMatchObject({ receiptId: "session-1", answers: trees });
      await open();
      expect(await screen.findByRole("link", { name: "Save receipt" })).toBeInTheDocument();
    });

    it("does not leave sent answers behind as unsent when the receipt cannot be kept", async () => {
      const { arrive } = site();
      await open();
      type("Trees");
      await waitFor(() => expect(localCopy().answers).toEqual(trees));
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
      press("Submit survey");
      await arrive();
      await screen.findByRole("link", { name: "Save receipt" });
      expect(localCopy()).toBeNull();
    });
  });

  it("shows the answers the next request sends after an earlier version was received", async () => {
    const REWORDED = "What should we take away?";
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify({
      version: 1, configurationVersionId: "version-a", submittedBy: "",
      answers: { [Q_WISH]: { text: "Trees" }, [Q_MODE]: { option_id: OPT_BUS }, [Q_BUS_WHY]: { text: "More buses" } },
    }));
    const send = vi.fn(async (_url: string, _init: RequestInit) => send.mock.calls.length === 1
      ? reply({ error: "Already received", previousReceipt: { submissionId: "earlier-id", receivedAt: "2026-09-01" } }, 409)
      : reply({ success: true, sessionId: "session-2" }, 201));
    vi.stubGlobal("fetch", send);
    await open([...CONDITIONAL_SURVEY, wish(REWORDED)], "version-b");
    fireEvent.click((await screen.findAllByRole("button", { name: "Keep this answer" }))[0]);
    fireEvent.change(wishBox(REWORDED), { target: { value: "Buses" } });
    fireEvent.change(wishBox(CONDITIONAL_SURVEY[1].prompt), { target: { value: "" } });
    press("Submit survey");
    fireEvent.click(await screen.findByRole("button", { name: "Keep this edited draft as a new contribution" }));

    expect(wishBox(REWORDED)).toHaveValue("Buses");
    expect(wishBox(CONDITIONAL_SURVEY[1].prompt)).toHaveValue("");
    expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked();
    // Each answer is still known to answer the question as it is asked now.
    expect(screen.queryByRole("button", { name: "Keep this answer" })).toBeNull();
    press("Submit survey");
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const [first, second] = send.mock.calls.map(sent);
    expect(second.answers).toEqual([{ questionId: Q_WISH, answer: { text: "Buses" } }, { questionId: Q_MODE, answer: { option_id: OPT_BUS } }]);
    expect(second.answers).toEqual(first.answers);
    expect(second.requestId).not.toBe(first.requestId);
  });

  describe("when the saved answers cannot be opened", () => {
    const failed = EN.messages.messages["survey.draftCheckFailed"];
    const savedOnSite = { answers: [{ questionId: Q_MODE, answer: { option_id: OPT_BUS } }], savedAt: "2026-12-28T00:00:00.000Z" };
    let siteWorks = false;
    let resumeAnswer: () => Response = () => reply(savedOnSite);
    const calls = () => {
      const send = vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith("/resume")) return siteWorks ? resumeAnswer() : reply({ error: "Later." }, 503);
        if (url.endsWith("/submit")) return reply({ success: true, sessionId: "session-1" }, 201);
        return reply(init.method === "DELETE" ? { discarded: true } : { saved: true, expiresAt: "2027-01-28T00:00:00.000Z" });
      });
      vi.stubGlobal("fetch", send);
      return send;
    };
    const urls = (send: ReturnType<typeof calls>) => send.mock.calls.map(([url]) => url.split("/survey/")[1]);
    beforeEach(() => {
      siteWorks = false;
      resumeAnswer = () => reply(savedOnSite);
      window.localStorage.setItem(TOKEN_KEY, token);
    });

    it("does not let a blank copy stand in for them, and tries again on the next visit", async () => {
      const send = calls();
      const view = await open();
      expect(await screen.findByText(failed)).toBeInTheDocument();
      expect(localCopy()).toMatchObject({ answers: {}, siteDraft: null });
      view.unmount();
      siteWorks = true;
      await open();
      await waitFor(() => expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked());
      expect(urls(send)).toEqual(["draft/resume", "draft/resume"]);
    });

    it("looks past a blank copy an earlier visit left", async () => {
      window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ version: 1, answers: {}, submittedBy: "", receiptId: null, priorReceipt: null, requestId: null }));
      siteWorks = true;
      calls();
      await open();
      await waitFor(() => expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked());
    });

    it("keeps what is typed meanwhile, and puts both together once it works", async () => {
      calls();
      const view = await open();
      await screen.findByText(failed);
      type("Trees");
      await waitFor(() => expect(localCopy().answers).toEqual({ [Q_WISH]: { text: "Trees" } }));
      view.unmount();
      siteWorks = true;
      await open();
      await waitFor(() => expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked());
      expect(wishBox()).toHaveValue("Trees");
    });

    it("never saves over the draft it has not read", async () => {
      const send = calls();
      await open();
      await screen.findByText(failed);
      type("Trees");
      press("Save and finish later");
      expect(await screen.findByText(EN.messages.messages["survey.draftSaveFailed"])).toBeInTheDocument();
      expect(urls(send)).toEqual(["draft/resume", "draft/resume"]);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe(token);

      siteWorks = true;
      press("Save and finish later");
      await waitFor(() => expect(urls(send).at(-1)).toBe("draft"));
      const body = sent(send.mock.calls.at(-1)!);
      expect(body.resumeToken).toBe(token);
      expect(body.answers.map((entry: { questionId: string }) => entry.questionId).sort()).toEqual([Q_MODE, Q_WISH]);
      expect(await screen.findByText(/You can come back/)).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked();
    });

    it("shows the saved answers before a send leaves them out", async () => {
      const send = calls();
      await open();
      await screen.findByText(failed);
      type("Trees");
      siteWorks = true;
      press("Submit survey");
      expect(await screen.findByText(/brought back the answers/)).toBeInTheDocument();
      expect(urls(send)).not.toContain("submit");
      press("Submit survey");
      await waitFor(() => expect(urls(send).at(-1)).toBe("submit"));
      expect(sent(send.mock.calls.at(-1)!).answers).toHaveLength(2);
    });

    it("lets a resident send anyway while the site cannot open them", async () => {
      const send = calls();
      await open();
      await screen.findByText(failed);
      type("Trees");
      press("Submit survey");
      await waitFor(() => expect(urls(send).at(-1)).toBe("submit"));
      // The draft was not part of this response, so the response does not delete it.
      expect(sent(send.mock.calls.at(-1)!)).not.toHaveProperty("resumeToken");
    });

    it.each(["at once", "after a reload"])("offers that draft again with the next response, %s", async (when) => {
      calls();
      const view = await open();
      await screen.findByText(failed);
      type("Trees");
      press("Submit survey");
      await screen.findByRole("link", { name: "Save receipt" });
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe(token);
      if (when === "after a reload") {
        await waitFor(() => expect(localCopy().receiptId).toBe("session-1"));
        view.unmount();
        await open();
        await screen.findByRole("link", { name: "Save receipt" });
      }
      siteWorks = true;
      press("Clear the saved copy · Submit another response");
      await waitFor(() => expect(screen.getByRole("radio", { name: /Bus/ })).toBeChecked());
      expect(wishBox()).toHaveValue("");
      expect(screen.getByRole("button", { name: "Discard saved answers" })).toBeEnabled();
    });

    it.each([200, 503])("leaves discarded answers discarded when they arrive late with %s", async (status) => {
      let arrive!: (response: Response) => void;
      vi.stubGlobal("fetch", vi.fn((url: string) =>
        url.endsWith("/resume") ? new Promise<Response>((resolve) => { arrive = resolve; }) : Promise.resolve(reply({ discarded: true }))));
      await open();
      fireEvent.click(await screen.findByRole("button", { name: "Discard saved answers" }));
      await screen.findByText(EN.messages.messages["survey.draftDiscarded"]);
      await act(async () => arrive(reply(savedOnSite, status)));
      expect(screen.getByRole("status")).toHaveTextContent(EN.messages.messages["survey.draftDiscarded"]);
      expect(screen.getByRole("radio", { name: /Bus/ })).not.toBeChecked();
      expect(localCopy().answers).toEqual({});
    });

    it("stops when the draft has expired, and not for a page that is only closed", async () => {
      siteWorks = true;
      resumeAnswer = () => reply({ error: "Campaign not found or not publicly available" }, 404);
      calls();
      const view = await open();
      await screen.findByText(failed);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBe(token);
      view.unmount();
      resumeAnswer = () => reply({ code: "DRAFT_NOT_FOUND" }, 404);
      await open();
      await screen.findByText(EN.messages.messages["survey.draftGone"]);
      expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    });

    it("stops when the resident starts over", async () => {
      const send = calls();
      await open();
      await screen.findByText(failed);
      press("Discard saved answers");
      await screen.findByText(EN.messages.messages["survey.draftDiscarded"]);
      expect(sent(send.mock.calls.at(-1)!)).toEqual({ resumeToken: token });
      expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    });
  });
});
