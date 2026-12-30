const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refresh }) }));
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PublicSurveyForm,
  type PortalSurveyOption,
  type PortalSurveyQuestion,
} from "@/components/engagement/public-survey-form";
import { resolvePortalLocale, type PortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import {
  loadPortalTranslationIndex,
  resolveOperatorText,
  resolveOptionalOperatorText,
  type PortalTranslationIndex,
} from "@/lib/engagement/portal-i18n/operator-text";
import { formatPortalNumber } from "@/lib/engagement/portal-i18n/format";

/*
  fa stand in here for a language with NO catalog, the case these
  tests were written for: since 2026-10-11 every offered language except Diné
  Bizaad ships a machine-translated catalog, so the fallback path is reached by
  emptying the one this file uses.
*/
vi.mock("@/lib/engagement/portal-i18n/catalogs/fa", () => ({ FA_PORTAL_MESSAGES: {} }));

// Tests run without a map token. A test about the map's own instructions turns it on.
const picker = vi.hoisted(() => ({ canDraw: false }));
vi.mock("@/components/engagement/geometry-picker-map", async (original) => ({
  ...(await original<typeof import("@/components/engagement/geometry-picker-map")>()),
  get GEOMETRY_PICKER_CAN_DRAW() {
    return picker.canDraw;
  },
}));

/**
 * THE SEAM THIS FILE GUARDS.
 *
 * The survey form is the highest-stakes participant surface in the product: a
 * question a resident misunderstands produces a wrong answer that enters the
 * planning record and gets counted. So these tests do NOT hand-write
 * `PortalText` values. Every question below is resolved through the SAME two
 * functions `loadPublicPortalBundle` uses — `loadPortalTranslationIndex` over
 * rows, then `resolveOperatorText` — because a fabricated provenance would let
 * the component pass a test while the loader's real answers rendered
 * differently. The only thing faked is the database.
 */

/** The source rows a campaign holds, before any translation is resolved. */
type SourceQuestion = Omit<PortalSurveyQuestion, "promptText" | "helpTextText" | "options"> & {
  options: Omit<PortalSurveyOption, "labelText">[];
};

const SOURCE_QUESTIONS: SourceQuestion[] = [
  {
    id: "q-single",
    questionType: "single_choice",
    prompt: "Top priority?",
    helpText: "Pick one.",
    required: true,
    config: { allow_other: true },
    mapFramingNote: null,
    options: [
      { id: "opt-bike", label: "Bike lane", value: null },
      { id: "opt-bus", label: "Bus stop", value: null },
    ],
  },
  {
    id: "q-multi",
    questionType: "multiple_choice",
    prompt: "Which modes do you use?",
    helpText: null,
    required: false,
    config: { min_select: 1, max_select: 2 },
    mapFramingNote: null,
    options: [
      { id: "mode-walk", label: "Walk", value: null },
      { id: "mode-bike", label: "Bike", value: null },
    ],
  },
  {
    id: "q-likert",
    questionType: "likert",
    prompt: "How satisfied are you?",
    helpText: null,
    required: false,
    config: { scale: 5 },
    mapFramingNote: null,
    options: [],
  },
  {
    id: "q-rating",
    questionType: "rating",
    prompt: "Rate the design",
    helpText: null,
    required: false,
    config: { max: 5 },
    mapFramingNote: null,
    options: [],
  },
  {
    id: "q-rank",
    questionType: "ranking",
    prompt: "Rank these",
    helpText: null,
    required: false,
    config: {},
    mapFramingNote: null,
    options: [
      { id: "rank-a", label: "Trees", value: null },
      { id: "rank-b", label: "Benches", value: null },
    ],
  },
  {
    id: "q-budget",
    questionType: "budget_allocation",
    prompt: "Spend the budget",
    helpText: null,
    required: false,
    config: { total: 100, unit: "usd" },
    mapFramingNote: null,
    options: [
      { id: "bud-a", label: "Paving", value: null },
      { id: "bud-b", label: "Lighting", value: null },
    ],
  },
  {
    id: "q-map",
    questionType: "map_point",
    prompt: "Where is the problem?",
    helpText: null,
    required: false,
    config: { geometry_types: ["Point"] },
    mapFramingNote: null,
    options: [],
  },
  {
    id: "q-text",
    questionType: "free_text",
    prompt: "Anything else?",
    helpText: null,
    required: false,
    config: { max_length: 500, multiline: true },
    mapFramingNote: null,
    options: [],
  },
  {
    id: "q-file",
    questionType: "file_upload",
    prompt: "Attach a photo",
    helpText: null,
    required: false,
    config: { max_files: 1, max_size_bytes: 5_242_880, accept: ["image/jpeg", "image/png", "image/webp"] },
    mapFramingNote: null,
    options: [],
  },
];

type TranslationRow = {
  entity_type: string;
  entity_id: string;
  field: string;
  translated_text: string;
  source: "operator" | "machine";
  machine_model?: string | null;
};

/**
 * The two reads `loadPortalTranslationIndex` makes, and nothing else.
 *
 * `translationsError` is not a hypothetical: migration 20260729000004 creates
 * `engagement_content_translations`, and in the window between a deploy and that
 * migration every translation read ERRORS. What a resident is told in that
 * window is a claim about their agency, so it is tested.
 */
function fakeTranslationClient(options: {
  rows?: TranslationRow[];
  translationsError?: { message: string };
  defaultContentLocale?: PortalLocale | null;
}) {
  const client = {
    from(table: string) {
      if (table === "engagement_content_translations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () =>
                Promise.resolve(
                  options.translationsError
                    ? { data: null, error: options.translationsError }
                    : { data: options.rows ?? [], error: null }
                ),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: { default_content_locale: options.defaultContentLocale ?? null },
                error: null,
              }),
          }),
        }),
      };
    },
  };

  return client as unknown as Parameters<typeof loadPortalTranslationIndex>[0];
}

async function indexFor(
  locale: PortalLocale,
  options: {
    rows?: TranslationRow[];
    translationsError?: { message: string };
    defaultContentLocale?: PortalLocale | null;
  } = {}
): Promise<PortalTranslationIndex> {
  return loadPortalTranslationIndex(fakeTranslationClient(options), { campaignId: "campaign-1", locale });
}

/**
 * Resolve source questions the way `loadPublicPortalBundle` does — same entity
 * names, same fields, same resolver.
 */
function resolveQuestions(
  index: PortalTranslationIndex,
  sources: SourceQuestion[] = SOURCE_QUESTIONS
): PortalSurveyQuestion[] {
  return sources.map((question) => ({
    ...question,
    promptText: resolveOperatorText(
      index,
      { entity: "survey_question", id: question.id, field: "prompt" },
      question.prompt
    ),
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

function bundleFor(locale: PortalLocale) {
  return buildPortalMessageBundle(resolvePortalLocale({ requested: locale }));
}

const EN_BUNDLE = bundleFor("en");

/** An English portal of an English campaign — the ordinary case, no disclosures. */
async function englishQuestions(sources?: SourceQuestion[]) {
  return resolveQuestions(await indexFor("en"), sources);
}

function mockOkResponse() {
  return {
    ok: true,
    json: async () => ({ success: true, message: "Thanks", sessionId: "s1", receivedAt: "2026-12-29T18:05:00.000Z", reviewStatus: "pending" }),
  } as unknown as Response;
}

/** Every class token in the rendered markup, for the physical-property guard. */
function classTokens(container: HTMLElement): string[] {
  const tokens = new Set<string>();
  // `getAttribute` rather than `className` — on an SVG element (the lucide icons)
  // `className` is an SVGAnimatedString, not a string.
  for (const element of container.querySelectorAll("[class]")) {
    for (const token of (element.getAttribute("class") ?? "").split(/\s+/)) if (token) tokens.add(token);
  }
  return [...tokens];
}

describe("PublicSurveyForm", () => {
  beforeEach(() => {
    localStorage.clear();
    picker.canDraw = false;
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("waits for hydration before accepting survey answers or a native submit", async () => {
    const map = SOURCE_QUESTIONS.filter((question) => question.questionType === "map_point");
    const form = <PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(map)} messages={EN_BUNDLE} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(form);
    const note = within(container).getByLabelText("Street or landmark");
    const submit = within(container).getByRole("button", { name: "Submit survey" });
    const save = within(container).getByRole("button", { name: /save.*later/i });
    expect(note).toBeDisabled();
    expect(note.closest("[inert]")).not.toBeNull();
    expect(submit).toBeDisabled();
    expect(save).toBeDisabled();

    render(form, { container, hydrate: true });
    await waitFor(() => expect(note).toBeEnabled());
    expect(note.closest("[inert]")).toBeNull();
    expect(submit).toBeEnabled();
    expect(save).toBeEnabled();
    fireEvent.change(note, { target: { value: "Near the school" } });
    fireEvent.change(container.querySelector("#survey-submitted-by")!, { target: { value: "Resident" } });
    await waitFor(() => expect(JSON.parse(localStorage.getItem("openplan.survey.answers.token12345678")!)).toMatchObject({
      answers: { "q-map": { note: "Near the school" } }, submittedBy: "Resident",
    }));
  });

  async function resumeDuringEdit(types: string[], token = "s".repeat(43)) {
    const resume = Promise.withResolvers<Response>();
    const fetchSpy = vi.spyOn(global, "fetch").mockReturnValueOnce(resume.promise);
    localStorage.setItem("openplan.survey.draft.token12345678", token);
    const questions = await englishQuestions(SOURCE_QUESTIONS.filter((q) => types.includes(q.questionType) || q.id === "q-text"));
    const view = render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={questions} messages={EN_BUNDLE} />);
    await waitFor(() => expect(fetchSpy.mock.calls[0]?.[0]).toMatch(/\/draft\/resume$/));
    const release = (other: unknown[] = []) =>
      resume.resolve(Response.json({ answers: [{ questionId: "q-text", answer: { text: "Buses" } }, ...other] }));
    const recover = async (other?: unknown[]) => {
      release(other);
      await screen.findByDisplayValue("Buses");
    };
    return { fetchSpy, recover, release, unmount: view.unmount };
  }

  it.each(["draft", "upload", "together"])("shows and submits the same photo during recovery (%s)", async (first) => {
    const { fetchSpy, recover, release } = await resumeDuringEdit(["file_upload"]);
    const upload = Promise.withResolvers<Response>();
    fetchSpy.mockReturnValueOnce(upload.promise).mockResolvedValueOnce(mockOkResponse());
    const file = new File(["pixels"], "crossing.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Attach a photo"), { target: { files: [file] } });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const submit = screen.getByRole("button", { name: "Submit survey" });
    if (first === "draft") await recover();
    expect(submit).toBeDisabled();
    await act(async () => {
      upload.resolve(Response.json({ photoPath: "test/crossing.png" }));
      if (first === "together") {
        // Queue both replies before React paints the completed upload.
        for (let i = 0; i < 3; i++) await Promise.resolve();
        release();
      }
    });
    if (first === "upload") await recover();
    expect(await screen.findByDisplayValue("Buses")).toBeVisible();
    expect(screen.getByText(file.name)).toBeVisible();
    const local = JSON.parse(localStorage.getItem("openplan.survey.answers.token12345678")!);
    expect(local.answers["q-file"]?.files[0]?.original_name).toBe(file.name);
    fireEvent.click(submit);
    await screen.findByText("Thank you. Your survey response has been received.");
    const { answers } = JSON.parse(String(fetchSpy.mock.calls[2][1]?.body));
    expect(answers).toHaveLength(2);
    expect(answers).toContainEqual({ questionId: "q-file", answer: { files: [
      { path: "test/crossing.png", mime: "image/png", size: file.size, original_name: file.name },
    ] } });
    expect(answers).toContainEqual({ questionId: "q-text", answer: { text: "Buses" } });
  });

  const savedBudget = { questionId: "q-budget", answer: { allocations: [
    { option_id: "bud-a", amount: 70 }, { option_id: "bud-b", amount: 10 },
  ] } };

  it("restores both budget lines after reloading during an incomplete first edit", async () => {
    const { recover, unmount } = await resumeDuringEdit(["budget_allocation"]);
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "1,00" } });
    await recover([savedBudget]);
    expect(screen.getByLabelText("Paving")).toHaveValue("1,00");
    const local = JSON.parse(localStorage.getItem("openplan.survey.answers.token12345678")!);
    expect(local.answers["q-budget"]).toEqual(savedBudget.answer);
    unmount();
    const questions = await englishQuestions(SOURCE_QUESTIONS.filter((q) => ["q-budget", "q-text"].includes(q.id)));
    const reload = render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={questions} messages={EN_BUNDLE} />);
    expect(within(reload.container).getByLabelText("Paving")).toHaveValue("70");
    expect(within(reload.container).getByLabelText("Lighting")).toHaveValue("10");
  });

  it.each(["prior edit", "paste", "typing"])("keeps an unfinished amount and focus during recovery (%s)", async (action) => {
    const { fetchSpy, recover } = await resumeDuringEdit(["budget_allocation"]);
    const input = screen.getByLabelText("Paving");
    input.focus();
    const earlier = action === "prior edit";
    if (earlier) fireEvent.change(input, { target: { value: "50" } });
    for (const value of action === "typing" ? ["1", "1,", "1,0", "1,00"] : ["1,00"]) {
      fireEvent.change(input, { target: { value } });
    }
    await recover(earlier ? [] : [savedBudget]);
    expect(screen.getByLabelText("Paving")).toHaveValue("1,00");
    expect(input).toHaveFocus();
    if (!earlier) expect(screen.getByLabelText("Lighting")).toHaveValue("10");
    expect(input).toBeInvalid();
    fireEvent.click(screen.getByRole("button", { name: /save and finish later/i }));
    fireEvent.click(screen.getByRole("button", { name: "Submit survey" }));
    fireEvent.submit(input.closest("form")!);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockResolvedValueOnce(mockOkResponse());
    fireEvent.change(input, { target: { value: "65" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit survey" }));
    await screen.findByText("Thank you. Your survey response has been received.");
    expect(JSON.parse(String(fetchSpy.mock.calls[1][1]?.body)).answers).toContainEqual({
      questionId: "q-budget", answer: { allocations: [
        { option_id: "bud-a", amount: 65 }, ...(earlier ? [] : [{ option_id: "bud-b", amount: 10 }]),
      ] },
    });
  });

  it.each(["same draft", "cleared", "other draft", "changed question"])("matches pending edits to the right budget on reload (%s)", async (scenario) => {
    const first = await resumeDuringEdit(["budget_allocation"]);
    const paving = screen.getByLabelText("Paving");
    fireEvent.change(paving, { target: { value: "65" } });
    if (scenario === "cleared") fireEvent.change(paving, { target: { value: "" } });
    first.unmount();
    first.fetchSpy.mockRestore();

    const next = await resumeDuringEdit(["budget_allocation"], scenario === "other draft" ? "t".repeat(43) : undefined);
    await next.recover([scenario === "changed question" ? { ...savedBudget, asked: "earlier wording" } : savedBudget]);
    const matches = scenario === "same draft" || scenario === "cleared";
    expect(screen.getByLabelText("Paving")).toHaveValue(scenario === "cleared" ? "" : "65");
    expect(screen.getByLabelText("Lighting")).toHaveValue(matches ? "10" : "");
    const copy = JSON.parse(localStorage.getItem("openplan.survey.answers.token12345678")!);
    expect(copy.pendingLines).toBeUndefined();
    expect(copy.answers["q-budget"].allocations).toEqual([
      ...(scenario === "cleared" ? [] : [{ option_id: "bud-a", amount: 65 }]),
      ...(matches ? [{ option_id: "bud-b", amount: 10 }] : []),
    ]);
    if (matches) expect(copy.words["q-budget"]).toContain("Lighting");
  });

  it.each(["budget", "text", "changed wording"])("keeps an edit between recovery and the next paint (%s)", async (field) => {
    const { fetchSpy, release } = await resumeDuringEdit(["budget_allocation"]);
    const budget = field !== "text";
    const changed = field === "changed wording";
    const input = budget ? screen.getByLabelText("Paving") : screen.getByRole("textbox", { name: "Anything else?" });
    input.focus();
    if (field === "budget") fireEvent.change(input, { target: { value: "6" } });
    await act(async () => {
      release([{ ...savedBudget, ...(changed
        ? { asked: "earlier question", words: "Paving: $70\nPlaygrounds: $10" }
        : { words: "Paving: $70\nLighting: $10" }) }]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      fireEvent.change(input, { target: { value: budget ? "65" : "T" } });
    });
    expect(input).toHaveFocus();
    expect(input).toHaveValue(budget ? "65" : "T");
    expect(screen.getByLabelText("Lighting")).toHaveValue(changed ? "" : "10");
    const local = JSON.parse(localStorage.getItem("openplan.survey.answers.token12345678")!);
    expect(local.words["q-budget"].includes("Lighting")).toBe(!changed);
    expect(local.words["q-budget"]).toContain(budget ? "$65" : "$70");
    expect(local.answers["q-budget"].allocations).toEqual([
      { option_id: "bud-a", amount: budget ? 65 : 70 }, ...(changed ? [] : [{ option_id: "bud-b", amount: 10 }]),
    ]);
    expect(local.answers["q-text"]).toEqual({ text: budget ? "Buses" : "T" });
    fetchSpy.mockResolvedValueOnce(mockOkResponse());
    fireEvent.click(screen.getByRole("button", { name: "Submit survey" }));
    await screen.findByText("Thank you. Your survey response has been received.");
    expect(JSON.parse(String(fetchSpy.mock.calls[1][1]?.body)).answers).toEqual(expect.arrayContaining([
      { questionId: "q-budget", answer: local.answers["q-budget"] },
      { questionId: "q-text", answer: local.answers["q-text"] },
    ]));
  });

  it("keeps a cleared line when another amount is incomplete on reload", async () => {
    const { recover, unmount } = await resumeDuringEdit(["budget_allocation"]);
    await recover([savedBudget]);
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "1,00" } });
    fireEvent.change(screen.getByLabelText("Lighting"), { target: { value: "" } });
    expect(screen.getByLabelText("Paving")).toBeInvalid();
    unmount();
    const questions = await englishQuestions(SOURCE_QUESTIONS.filter((q) => ["q-budget", "q-text"].includes(q.id)));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={questions} messages={EN_BUNDLE} />);
    expect(screen.getByLabelText("Paving")).toHaveValue("70");
    expect(screen.getByLabelText("Lighting")).toHaveValue("");
  });

  it("shows a recovered budget line for review before submitting a locally edited amount", async () => {
    const { fetchSpy } = await resumeDuringEdit(["budget_allocation"]);
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "65" } });
    fetchSpy.mockResolvedValueOnce(Response.json({ answers: [savedBudget] })).mockResolvedValueOnce(mockOkResponse());
    const submit = screen.getByRole("button", { name: "Submit survey" });
    fireEvent.click(submit);
    await waitFor(() => expect(submit).toBeEnabled());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Lighting")).toHaveValue("10");
    fireEvent.click(submit);
    await screen.findByText("Thank you. Your survey response has been received.");
    expect(JSON.parse(String(fetchSpy.mock.calls[2][1]?.body)).answers[0].answer.allocations).toEqual([
      { option_id: "bud-a", amount: 65 }, { option_id: "bud-b", amount: 10 },
    ]);
  });

  it("ignores an upload from a photo question hidden and reopened during the request", async () => {
    const control = { ...SOURCE_QUESTIONS[0], id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
    const file = SOURCE_QUESTIONS.find((q) => q.id === "q-file")!;
    const photo = { ...file, config: { ...(file.config as Record<string, unknown>), visible_when: { question_id: control.id, operator: "equals", value: "opt-bike" } } };
    const upload = Promise.withResolvers<Response>();
    const fetchSpy = vi.spyOn(global, "fetch").mockReturnValueOnce(upload.promise).mockResolvedValueOnce(mockOkResponse());
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions([control, photo])} messages={EN_BUNDLE} />);
    const bike = screen.getByRole("radio", { name: /Bike lane/ });
    fireEvent.click(bike);
    fireEvent.change(screen.getByLabelText("Attach a photo"), { target: { files: [new File(["pixels"], "hidden.png", { type: "image/png" })] } });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("radio", { name: /Bus stop/ }));
    expect(screen.queryByLabelText("Attach a photo")).toBeNull();
    fireEvent.click(bike);
    expect(screen.getByLabelText("Attach a photo")).toBeVisible();
    upload.resolve(Response.json({ photoPath: "test/hidden.png" }));
    const submit = screen.getByRole("button", { name: "Submit survey" });
    await waitFor(() => expect(submit).toBeEnabled());
    expect(screen.queryByText("hidden.png")).toBeNull();
    fireEvent.click(submit);
    await screen.findByText("Thank you. Your survey response has been received.");
    expect(JSON.parse(String(fetchSpy.mock.calls[1][1]?.body)).answers).toEqual([
      { questionId: control.id, answer: { option_id: "opt-bike" } },
    ]);
  });

  it.each([true, false])("offers an honest photo retry and accepts the same file (required: %s)", async (required) => {
    const questions = SOURCE_QUESTIONS.filter((question) => question.questionType === "file_upload").map((q) => ({ ...q, required }));
    const upload = vi.spyOn(global, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(new Response("Unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ photoPath: "test/photo.png" })));
    const view = render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(questions)} messages={EN_BUNDLE} />);
    const file = new File(["pixels"], "photo.png", { type: "image/png" });
    const select = () => fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const advice = required
      ? "We could not add your photo. Please try again."
      : "We could not add your photo. You can try again, or send what you wrote without it.";
    for (const error of ["offline", "server unavailable"]) {
      select();
      expect(await screen.findByText(/We could not add your photo/), error).toHaveTextContent(advice);
      expect(screen.queryByText("Failed to fetch")).toBeNull();
    }
    select();
    await screen.findByText("photo.png");
    expect(upload).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/We could not add your photo/)).toBeNull();
  });

  it("sends only the resized bytes for an oversized survey photo and explains unreadable files", async () => {
    const file = new File([new Uint8Array(6_000_000)], "phone.png", { type: "image/png" });
    const question = SOURCE_QUESTIONS.find((q) => q.questionType === "file_upload")!;
    const decode = vi.fn().mockRejectedValueOnce(new Error("corrupt"))
      .mockResolvedValue({ width: 3200, height: 1600, close: vi.fn() });
    vi.stubGlobal("createImageBitmap", decode);
    try {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn() } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) => done(new Blob(["pixels"], { type })));
      const upload = vi.spyOn(global, "fetch").mockResolvedValue(new Response("Too large", { status: 413 }));
      const view = render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions([question])} messages={EN_BUNDLE} />);
      const select = () => fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
      select();
      await screen.findByText(/could not read this photo/i);
      expect(upload).not.toHaveBeenCalled();
      select();
      await screen.findByText(/Photo is too large/);
      expect(upload.mock.calls[0][1]?.body).toMatchObject({ size: 6, type: "image/jpeg" });
      upload.mockResolvedValueOnce(new Response(JSON.stringify({ photoPath: "test/photo.jpg" }))).mockResolvedValueOnce(mockOkResponse());
      select();
      expect(screen.getByRole("button", { name: /submit survey/i })).toBeDisabled();
      await screen.findByText("phone.png");
      fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
      await screen.findByText("Thank you. Your survey response has been received.");
      expect(JSON.parse(String(upload.mock.calls[2][1]?.body)).answers[0].answer.files).toEqual([
        { path: "test/photo.jpg", mime: "image/jpeg", size: 6, original_name: "phone.png" },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders a widget for every question type", async () => {
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions()} messages={EN_BUNDLE} />);
    expect(screen.getByText("Top priority?")).toBeTruthy();
    expect(screen.getByText("Which modes do you use?")).toBeTruthy();
    expect(screen.getByText("How satisfied are you?")).toBeTruthy();
    expect(screen.getByText("Rate the design")).toBeTruthy();
    expect(screen.getByText("Rank these")).toBeTruthy();
    expect(screen.getByText("Spend the budget")).toBeTruthy();
    expect(screen.getByText("Where is the problem?")).toBeTruthy();
    expect(screen.getByText("Anything else?")).toBeTruthy();
    expect(screen.getByText("Attach a photo")).toBeTruthy();
    expect(screen.getByText("Number the options from most to least important.")).toBeTruthy();
    // required marker on the single_choice question
    expect(screen.getByText("Pick one.")).toBeTruthy();
  });

  /**
   * A `map_point` question inherits the campaign's camera, and used to inherit
   * nothing else — so when the campaign had no area to give, the survey tab
   * opened on the continental United States in silence while the portal's own
   * map, one tab over, said so out loud. The sentence travels on the question
   * because the question is the only thing that reaches this widget.
   */
  it("says where a map_point question's map opens, and says when it is the whole country", async () => {
    picker.canDraw = true;
    const unframed: SourceQuestion = {
      id: "q-map-unframed",
      questionType: "map_point",
      prompt: "Where is the problem?",
      helpText: null,
      required: false,
      config: { geometry_types: ["Point"] },
      mapFramingNote:
        "No study area has been set for this campaign and no locations have been marked yet, so this map opens on the whole country.",
      options: [],
    };
    const { unmount } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={await englishQuestions([unframed])}
        messages={EN_BUNDLE}
      />
    );
    expect(screen.getByText(/so this map opens on the whole country/i)).toBeTruthy();
    // With no camera the participant is also told what to do about it.
    expect(screen.getByText(/zoom to your neighborhood before dropping a pin/i)).toBeTruthy();
    unmount();

    const framed: SourceQuestion = {
      ...unframed,
      id: "q-map-framed",
      config: { geometry_types: ["Point"], center: [-83.0, 39.98], zoom: 10 },
      mapFramingNote: "This map opens on Franklin County, Ohio, the linked project's study area.",
    };
    render(
      <PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions([framed])} messages={EN_BUNDLE} />
    );
    expect(
      screen.getByText(/This map opens on Franklin County, Ohio, the linked project's study area\./i)
    ).toBeTruthy();
    // The continental instruction belongs only to the unframed case.
    expect(screen.queryByText(/zoom to your neighborhood before dropping a pin/i)).toBeNull();
  });

  it.each([true, false])("sends a place described in words when nothing is drawn (map available: %s)", async (canDraw) => {
    picker.canDraw = canDraw;
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    const map = SOURCE_QUESTIONS.filter((question) => question.questionType === "map_point");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(map)} messages={EN_BUNDLE} />);

    fireEvent.change(screen.getByLabelText(canDraw ? /note about this location/i : "Street or landmark"), {
      target: { value: "Main Street at the school" },
    });
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).answers).toEqual([
      { questionId: "q-map", answer: { note: "Main Street at the school" } },
    ]);
    await screen.findByText("Thank you. Your survey response has been received.");
  });

  it("includes the full ID once in an intermediate receipt without changing the original answer or inventing a time", async () => {
    const receiptId = "12345678-abcd-4000-a000-123456789012";
    const receiptWords = "Mi calle\n\nMás árboles";
    localStorage.setItem("openplan.survey.answers.token12345678", JSON.stringify({
      version: 1, answers: {}, submittedBy: "", receiptId, receiptWords,
    }));
    render(<PublicSurveyForm campaignTitle="Later title" shareToken="token12345678" questions={await englishQuestions()} messages={EN_BUNDLE} />);
    const download = await screen.findByRole("link", { name: "Save receipt" });
    expect(decodeURIComponent(download.getAttribute("href")!.split(",")[1])).toBe(EN_BUNDLE.messages["recovery.receipt"] + " " + receiptId + "\n\n" + receiptWords);
  });

  it("refreshes a changed survey in place, keeping words and omitting deleted questions", async () => {
    const send = vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("{}", { status: 409 })).mockResolvedValue(mockOkResponse());
    const text = SOURCE_QUESTIONS.filter((question) => question.questionType === "free_text");
    const props = { shareToken: "token12345678", campaignTitle: "Main Street", messages: EN_BUNDLE };
    const view = render(<PublicSurveyForm {...props} questions={await englishQuestions([SOURCE_QUESTIONS[0], ...text])} configurationVersionId="a" />);
    fireEvent.click(screen.getByRole("radio", { name: "Bike lane" }));
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "More trees" } });
    const submit = () => fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    submit();
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    view.rerender(<PublicSurveyForm {...props} questions={await englishQuestions([...text, SOURCE_QUESTIONS[1]])} configurationVersionId="b" />);
    expect((await screen.findAllByRole("status"))[0]).toHaveTextContent("The survey changed. We brought back the answers that still fit");
    expect(within(screen.getByRole("region", { name: "Answers that will not be sent" })).getByRole("listitem")).toHaveTextContent("Top priority?Bike lane");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Which modes do you use?")).toBeTruthy();
    expect(screen.getByPlaceholderText("Type your response")).toHaveValue("More trees");
    submit();
    await screen.findByText("Thank you. Your survey response has been received.");
    expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toMatchObject({
      configurationVersionId: "b", answers: [{ questionId: text[0].id, answer: { text: "More trees" } }],
    });
  });

  it("keeps the Spanish question, choice and name on a receipt even after a later edit", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    const index = await indexFor("es", { rows: [
      { entity_type: "survey_question", entity_id: "q-single", field: "prompt", source: "operator", translated_text: "¿Su prioridad?" },
      { entity_type: "survey_question_option", entity_id: "opt-bike", field: "label", source: "operator", translated_text: "Carril para bicicletas" },
    ] });
    const props = { shareToken: "token12345678", campaignTitle: "Main Street", messages: bundleFor("es") };
    const view = render(<PublicSurveyForm {...props} questions={resolveQuestions(index, [SOURCE_QUESTIONS[0]])} />);
    fireEvent.click(screen.getByRole("radio", { name: /Carril para bicicletas/ }));
    fireEvent.change(document.getElementById("survey-submitted-by")!, { target: { value: "Pat" } });
    fireEvent.click(screen.getByRole("button", { name: /enviar encuesta/i }));
    const receipt = async () => decodeURIComponent((await screen.findByRole("link")).getAttribute("href")!.split(",").slice(1).join(","));
    const words = await receipt();
    expect(words).toContain("Comprobante");
    expect(words).toContain("Pat");
    expect(words).toContain("¿Su prioridad?\nCarril para bicicletas");
    expect(words).toMatch(/^Main Street\nComprobante s1\n29 dic 2026, /);
    expect(words).not.toMatch(/opt-bike|q-single|Bike lane/);
    view.unmount();
    render(<PublicSurveyForm {...props} questions={await englishQuestions([SOURCE_QUESTIONS[1]])} configurationVersionId="later" />);
    expect(await receipt()).toEqual(words);
  });

  it("lists a receipt in the survey's order and gives a marked place as latitude and longitude", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    const [single, map, text] = ["single_choice", "map_point", "free_text"].map((type) => SOURCE_QUESTIONS.find((question) => question.questionType === type)!);
    localStorage.setItem("openplan.survey.answers.token12345678", JSON.stringify({ version: 1, submittedBy: "", requestId: null, answers: {
      "q-text": { text: "More trees" },
      "q-map": { geometry: { type: "Point", coordinates: [-121, 39.2] } },
      "q-single": { option_id: "opt-bike" },
    } }));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions([single, map, text])} messages={EN_BUNDLE} />);
    await waitFor(() => expect(screen.getByPlaceholderText("Type your response")).toHaveValue("More trees"));
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    const words = decodeURIComponent((await screen.findByRole("link")).getAttribute("href")!);
    expect(words).toContain("Top priority?\nBike lane\n\nWhere is the problem?\nLatitude 39.2, longitude -121\n\nAnything else?\nMore trees");
    expect(words).not.toContain("[");
  });

  it("says the form changed, not that answers are back, when no answer still fits", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("{}", { status: 409 }));
    const text = SOURCE_QUESTIONS.filter((question) => question.questionType === "free_text");
    const props = { shareToken: "token12345678", campaignTitle: "Main Street", messages: EN_BUNDLE };
    const view = render(<PublicSurveyForm {...props} questions={await englishQuestions(text)} configurationVersionId="a" />);
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "More trees" } });
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    view.rerender(<PublicSurveyForm {...props} questions={await englishQuestions([SOURCE_QUESTIONS[0]])} configurationVersionId="b" />);
    expect((await screen.findAllByRole("status"))[0]).toHaveTextContent(/questions or categories changed/);
    expect(screen.getByRole("listitem")).toHaveTextContent("Anything else?More trees");
    expect(screen.queryByText(/brought back/)).toBeNull();
  });

  it("moves the resident to the receipt after sending, and not after a reload", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    const text = SOURCE_QUESTIONS.filter((question) => question.questionType === "free_text");
    const form = <PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(text)} messages={EN_BUNDLE} />;
    const view = render(form);
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "More trees" } });
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Receipt" })).toHaveFocus());

    view.unmount();
    render(form);
    await screen.findByRole("heading", { name: "Receipt" });
    expect(document.body).toHaveFocus();
  });

  it("moves the resident to the earlier receipt when an edited response was not sent", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: "Already received", previousReceipt: { submissionId: "earlier-id", receivedAt: "2026-12-29T18:05:00.000Z" } }),
    } as unknown as Response);
    const text = SOURCE_QUESTIONS.filter((question) => question.questionType === "free_text");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(text)} messages={EN_BUNDLE} />);
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "More trees" } });
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
    expect(screen.getByRole("alert")).toHaveTextContent("earlier-id");
    const file = decodeURIComponent(screen.getByRole("link", { name: "Save receipt" }).getAttribute("href")!.split(",").slice(1).join(","));
    expect(file).toMatch(/^Main Street\nReceipt earlier-id\nDec 29, 2026, 6:05.PM UTC$/);
  });

  it("leaves room inside the survey's frame at every width", () => {
    const css = readFileSync("src/app/globals.css", "utf8").replace(/\r/g, "");
    const padded = [...css.matchAll(/([^{}]*\.public-form-shell[^{}]*)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /padding:/.test(body))
      .map(([, selector]) => selector.trim());
    // Phone, wider, and widest. The phone rule has to beat the one that clears form padding.
    expect(padded).toHaveLength(3);
    expect(padded.some((selector) => selector.endsWith(".public-page .public-surface form.public-form-shell"))).toBe(true);
  });

  it("gives no map instructions when there is no map to tap", async () => {
    const map = SOURCE_QUESTIONS.filter((question) => question.questionType === "map_point").map((question) => ({
      ...question,
      mapFramingNote: "This map opens on the study area.",
    }));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(map)} messages={EN_BUNDLE} />);
    expect(screen.queryByText("Tap the map to place your answer.")).toBeNull();
    expect(screen.queryByText(/This map opens on/)).toBeNull();
  });

  it("removes a restored point without a map and sends only the street name", async () => {
    const key = "openplan.survey.answers.token12345678";
    const note = "Baker Street at the school";
    const point = { type: "Point", coordinates: [-121, 39] };
    localStorage.setItem(key, JSON.stringify({
      version: 1, answers: { "q-map": { geometry: point, note } }, submittedBy: "", requestId: null,
    }));
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    const map = SOURCE_QUESTIONS.filter((question) => question.questionType === "map_point");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(map)} messages={EN_BUNDLE} />);

    await screen.findByText("Place marked");
    fireEvent.click(screen.getByRole("button", { name: "Remove", description: "Place marked" }));
    expect(screen.queryByText("Place marked")).toBeNull();
    expect(screen.getByLabelText("Street or landmark")).toHaveFocus();
    expect(screen.getByDisplayValue(note)).toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(localStorage.getItem(key)!).answers["q-map"]).toEqual({ note }));
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    await screen.findByText("Thank you. Your survey response has been received.");
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).answers).toEqual([{ questionId: "q-map", answer: { note } }]);
  });

  it("brings back a place described in words after a reload", async () => {
    localStorage.setItem(
      "openplan.survey.answers.token12345678",
      JSON.stringify({ version: 1, answers: { "q-map": { note: "By the bridge" } }, submittedBy: "", requestId: null })
    );
    const map = SOURCE_QUESTIONS.filter((question) => question.questionType === "map_point");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(map)} messages={EN_BUNDLE} />);
    expect(await screen.findByDisplayValue("By the bridge")).toBeInTheDocument();
    expect(screen.queryByText("Place marked")).toBeNull();
  });

  it("blocks submission when nothing is answered and never calls the network", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions()} messages={EN_BUNDLE} />);
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    // The catalog's own sentence, because this survey has a required question.
    expect(screen.getByText("Please answer the required questions before submitting.")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /**
   * The pre-flight check is a CLIENT convenience; the server validator is the
   * authority. Translating its words must not move its condition, so the guard
   * is that a survey with nothing required still refuses an empty submission and
   * still never calls the network — only the sentence differs.
   */
  it("still refuses an empty submission when no question is required", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    const optional = SOURCE_QUESTIONS.filter((question) => !question.required);
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={await englishQuestions(optional)}
        messages={EN_BUNDLE}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    expect(screen.getByRole("alert").textContent).toBe("Please answer at least one question.");
    expect(fetchSpy).not.toHaveBeenCalled();

    // The message goes as soon as something is answered.
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "Hi" } });
    expect(screen.queryByText("Please answer at least one question.")).toBeNull();
  });

  /**
   * THE HEADLINE REQUIREMENT, GUARDED IN THE LANGUAGE IT IS ABOUT. An English
   * "please answer the required questions" on a Spanish form is the failure this
   * whole seam exists to remove, and the English-bundle test above cannot see it:
   * `survey.requiredMissing` and a hardcoded English literal render identically
   * on an English page, so that assertion passes either way. This one does not —
   * it reads the Spanish sentence and requires that it is NOT marked as English
   * copy, which is what a hardcoded literal would have to be.
   */
  it("refuses an empty submission in the participant's language, not in English", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es"))}
        messages={bundleFor("es")}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /enviar encuesta/i }));

    const message = screen.getByText("Responda las preguntas obligatorias antes de enviar.");
    expect(message.closest("[lang]")?.getAttribute("lang")).toBe("es");
    expect(message.closest("fieldset")).toHaveFocus();
    expect(document.activeElement?.id).toBe("survey-question-q-single");
    expect(screen.queryByText("Please answer the required questions before submitting.")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("posts the canonical per-type answer shapes to the confined survey submit path", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions()} messages={EN_BUNDLE} />);

    fireEvent.click(screen.getByLabelText("Bike lane")); // single_choice → {option_id:"opt-bike"}
    fireEvent.click(screen.getByLabelText("Walk")); // multiple_choice → {option_ids:["mode-walk"]}
    fireEvent.click(screen.getByRole("button", { name: "4" })); // likert value 4
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "More trees" } });

    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/engage/token12345678/survey/submit");
    const body = JSON.parse((init as RequestInit).body as string) as {
      answers: { questionId: string; answer: unknown }[];
      website: string;
    };
    expect(body.website).toBe(""); // honeypot travels empty
    const byId = Object.fromEntries(body.answers.map((a) => [a.questionId, a.answer]));
    expect(byId["q-single"]).toEqual({ option_id: "opt-bike" });
    expect(byId["q-multi"]).toEqual({ option_ids: ["mode-walk"] });
    expect(byId["q-likert"]).toEqual({ value: 4 });
    expect(byId["q-text"]).toEqual({ text: "More trees" });
    // untouched questions are omitted entirely (server decides required-emptiness)
    expect(byId["q-rating"]).toBeUndefined();
    expect(byId["q-map"]).toBeUndefined();

    await screen.findByText("Thank you. Your survey response has been received.");
    expect(screen.getByText(EN_BUNDLE.messages["survey.reviewNotice"])).toBeInTheDocument();
  });

  it("drops the selected option_id and stores only free text when 'Other' is chosen", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={await englishQuestions([SOURCE_QUESTIONS[0]])}
        messages={EN_BUNDLE}
      />
    );

    fireEvent.click(screen.getByLabelText("Other"));
    fireEvent.change(screen.getByPlaceholderText("Please specify"), { target: { value: "Traffic calming" } });
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string) as {
      answers: { questionId: string; answer: { option_id: string; other_text: string } }[];
    };
    expect(body.answers[0].answer.other_text).toBe("Traffic calming");
    expect(body.answers[0].answer.option_id).toBe("__other__"); // sentinel — dropped server-side
  });

  it("surfaces a server validation error against the offending question", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: "This question is required.", code: "REQUIRED_EMPTY", questionId: "q-single" }),
    } as unknown as Response);
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions()} messages={EN_BUNDLE} />);

    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));

    // Said once, in the question it is about, which takes the focus.
    const reason = await screen.findByText("This question is required.");
    const question = screen.getByLabelText("Bike lane").closest("fieldset");
    expect(question).toContainElement(reason);
    expect(question).toHaveFocus();

    // Another answer leaves the reason beside its question.
    fireEvent.change(screen.getByPlaceholderText("Type your response"), { target: { value: "Hello" } });
    expect(screen.getAllByText("This question is required.").length).toBe(1);
    fireEvent.click(screen.getByLabelText("Bike lane"));
    expect(screen.queryByText("This question is required.")).toBeNull();
  });

  it("says once that a budget answer is over the total, with the unit", async () => {
    const sentence = "$120 is $20 more than the total of $100.";
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: sentence, code: "BUDGET_OVER", questionId: "q-budget" }),
    } as unknown as Response);
    const budget = SOURCE_QUESTIONS.filter((question) => question.questionType === "budget_allocation");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(budget)} messages={EN_BUNDLE} />);

    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "120" } });
    expect(screen.getAllByText(sentence)).toHaveLength(1);
    expect(screen.queryByText(/^Allocated/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(sentence));
    expect(screen.getAllByText(sentence)).toHaveLength(1);

    // Back under the total, the running count returns.
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "80" } });
    expect(screen.queryByText(sentence)).toBeNull();
    expect(screen.getByText("Allocated $80 of $100.")).toBeInTheDocument();
  });

  it("says a marked place is outside the area beside its question, in the resident's language", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: "The location you marked is outside.", reason: "outside_campaign_area", questionId: "q-text" }),
    } as unknown as Response);
    const text = SOURCE_QUESTIONS.filter((question) => question.questionType === "free_text");
    const es = buildPortalMessageBundle(resolvePortalLocale({ requested: "es" }));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(text)} messages={es} />);
    fireEvent.change(screen.getByRole("textbox", { name: /anything else/i }), { target: { value: "At the school" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar encuesta" }));

    const refusal = await screen.findByRole("alert");
    expect(refusal).toHaveTextContent("El lugar que marcó está fuera del área de este proyecto.");
    expect(refusal.closest("fieldset")).toHaveAttribute("id", "survey-question-q-text");
  });

  it("restores dollar allocations with cents and keeps whole dollars whole", async () => {
    const budget = SOURCE_QUESTIONS.filter((question) => question.questionType === "budget_allocation");
    const form = <PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(budget)} messages={EN_BUNDLE} />;
    const view = render(form);
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "33.50" } });
    fireEvent.change(screen.getByLabelText("Lighting"), { target: { value: "20" } });
    await waitFor(() => expect(localStorage.getItem("openplan.survey.answers.token12345678")).toContain("33.5"));
    view.unmount();
    render(form);
    await waitFor(() => expect(screen.getByLabelText("Paving")).toHaveValue("33.50"));
    expect(screen.getByLabelText("Lighting")).toHaveValue("20");
  });

  it("writes cents with both digits in a budget question", async () => {
    const budget = SOURCE_QUESTIONS.filter((question) => question.questionType === "budget_allocation")
      .map((question) => ({ ...question, config: { total: 1000.5, unit: "usd" } }));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(budget)} messages={EN_BUNDLE} />);
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "900.25" } });
    expect(screen.getByText("Allocated $900.25 of $1,000.50.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Paving"), { target: { value: "1200.50" } });
    expect(screen.getByText("$1,200.50 is $200 more than the total of $1,000.50.")).toBeInTheDocument();
  });

  /**
   * The submit route answers with English literals and a machine-readable
   * `code`; the catalog has no key per `SurveyAnswerErrorCode` yet. Until it
   * does, the server's words must be marked as the server's language rather than
   * rendered as though the agency wrote them in the participant's.
   */
  it("marks a server validation message as English inside a Spanish form", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: "This question is required.", code: "REQUIRED_EMPTY", questionId: "q-single" }),
    } as unknown as Response);
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es"))}
        messages={bundleFor("es")}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("Escriba su respuesta"), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: /enviar encuesta/i }));

    const shown = await waitFor(() => {
      const found = screen.getAllByText("This question is required.");
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const node of shown) {
      expect(node.closest("[lang]")?.getAttribute("lang")).toBe("en");
    }
  });

  it("never offers a ranking position two options can share (ties would be a false strict order)", async () => {
    const rankQuestion: SourceQuestion = {
      id: "q-rank",
      questionType: "ranking",
      prompt: "Rank these",
      helpText: null,
      required: false,
      config: {},
      mapFramingNote: null,
      options: [
        { id: "rank-a", label: "Trees", value: null },
        { id: "rank-b", label: "Benches", value: null },
      ],
    };
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={await englishQuestions([rankQuestion])}
        messages={EN_BUNDLE}
      />
    );
    const selects = screen.getAllByRole("combobox");
    // Assign rank 1 to the first option.
    fireEvent.change(selects[0], { target: { value: "1" } });
    // The second option's select must no longer offer rank 1.
    const secondOptions = Array.from((selects[1] as HTMLSelectElement).options).map((option) => option.value);
    expect(secondOptions).not.toContain("1");
    expect(secondOptions).toContain("2");
  });

  it("never offers a half-star rating below 1 (the server rejects value < 1)", async () => {
    const ratingQuestion: SourceQuestion = {
      id: "q-half",
      questionType: "rating",
      prompt: "Rate it (half steps)",
      helpText: null,
      required: false,
      config: { max: 5, allow_half: true },
      mapFramingNote: null,
      options: [],
    };
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={await englishQuestions([ratingQuestion])}
        messages={EN_BUNDLE}
      />
    );
    const values = Array.from((screen.getByRole("combobox") as HTMLSelectElement).options)
      .map((option) => option.value)
      .filter((value) => value !== "");
    expect(values).not.toContain("0.5");
    expect(values).toContain("1");
    expect(values).toContain("1.5");
    expect(values.every((value) => Number(value) >= 1)).toBe(true);
  });

  it("keeps a honeypot field bots can fill but users cannot see", async () => {
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions()} messages={EN_BUNDLE} />);
    const honeypot = screen.getByLabelText("Website") as HTMLInputElement;
    expect(honeypot.tabIndex).toBe(-1);
    expect(honeypot.getAttribute("autocomplete")).toBe("off");
    expect(honeypot.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(honeypot.parentElement).toHaveClass("sr-only");
  });

  // ── The language of the question ───────────────────────────────────────────

  it("asks its question in the participant's language", async () => {
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es"))}
        messages={bundleFor("es")}
      />
    );
    expect(screen.getByRole("button", { name: /enviar encuesta/i })).toBeTruthy();
    // Field labels and the review notice are OpenPlan's own copy.
    expect(screen.getByText("Su nombre, o el nombre que quiera usar")).toBeTruthy();
    expect(
      screen.getAllByText(
        "El equipo del proyecto revisa cada respuesta. Sus respuestas no se publican en esta página."
      )
        .length
    ).toBeGreaterThan(0);
    // The required marker's accessible word, not an asterisk read aloud.
    expect(screen.getByText("Obligatorio")).toBeTruthy();
  });

  /**
   * A machine translation and an operator-authored one are different promises:
   * an agency can be held to what it published, and it did not publish what a
   * model wrote. The label has to sit where the resident is deciding what the
   * question asks — inside the question, not in a page footer.
   */
  it("labels a machine-translated question beside the question itself", async () => {
    const rows: TranslationRow[] = [
      {
        entity_type: "survey_question",
        entity_id: "q-single",
        field: "prompt",
        translated_text: "¿Cuál es la prioridad principal?",
        source: "machine",
        machine_model: "claude-test",
      },
      {
        entity_type: "survey_question_option",
        entity_id: "opt-bike",
        field: "label",
        translated_text: "Carril para bicicletas",
        source: "machine",
        machine_model: "claude-test",
      },
    ];
    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es", { rows }), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("es")}
      />
    );

    const prompt = screen.getByText("¿Cuál es la prioridad principal?");
    expect(prompt.getAttribute("lang")).toBe("es");

    // The badge is INSIDE the same fieldset as the prompt a resident is reading.
    const fieldset = container.querySelector("fieldset");
    expect(fieldset).not.toBeNull();
    expect(fieldset?.textContent).toContain("Traducción automática");
    expect(fieldset?.textContent).toContain(
      "Traducido automáticamente por conveniencia. La redacción original del equipo del proyecto es la versión oficial."
    );
    // The translated option is rendered, not the English source.
    expect(screen.getByLabelText("Carril para bicicletas")).toBeTruthy();
  });

  it("adds no caveat to a translation the agency wrote itself", async () => {
    const rows: TranslationRow[] = SOURCE_QUESTIONS[0].options.map((option) => ({
      entity_type: "survey_question_option",
      entity_id: option.id,
      field: "label",
      translated_text: `${option.label} (es)`,
      source: "operator" as const,
    }));
    rows.push(
      {
        entity_type: "survey_question",
        entity_id: "q-single",
        field: "prompt",
        translated_text: "¿Cuál es la prioridad principal?",
        source: "operator",
      },
      {
        entity_type: "survey_question",
        entity_id: "q-single",
        field: "help_text",
        translated_text: "Elija una.",
        source: "operator",
      }
    );

    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es", { rows }), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("es")}
      />
    );

    const fieldset = container.querySelector("fieldset");
    expect(fieldset?.textContent).not.toContain("Traducción automática");
    expect(fieldset?.textContent).not.toContain("Sin traducir");
    expect(fieldset?.textContent).not.toContain("Traducciones no disponibles");
  });

  /**
   * Unlabelled English inside an otherwise-Spanish page tells a resident the
   * agency chose to write it that way. An untranslated prompt is labelled AND
   * marked with the language it is actually in, so a screen reader does not
   * pronounce English with Spanish phonemes.
   */
  it("says an untranslated question is untranslated, in the language it is actually in", async () => {
    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es", { defaultContentLocale: "en" }), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("es")}
      />
    );

    const prompt = screen.getByText("Top priority?");
    expect(prompt.getAttribute("lang")).toBe("en");

    const fieldset = container.querySelector("fieldset");
    expect(fieldset?.textContent).toContain("Sin traducir");
    expect(fieldset?.textContent).not.toContain("El equipo del proyecto no ha publicado");
    expect(screen.getAllByText(/Esta página solo está disponible parcialmente/)).toHaveLength(1);
  });

  /**
   * THE STATE THIS DEPLOYMENT IS IN RIGHT NOW. Migration 20260729000004 creates
   * `engagement_content_translations`; until it is applied, the translation read
   * ERRORS. A failed lookup is not an absent translation — reporting "not
   * translated" would state a broken query as a decision the agency made — so
   * the form says it could not load its translations and says nothing about
   * whether a Spanish version exists.
   */
  it("says the translations could not be loaded rather than that nothing was translated", async () => {
    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(
          await indexFor("es", {
            translationsError: { message: 'relation "engagement_content_translations" does not exist' },
          }),
          [SOURCE_QUESTIONS[0]]
        )}
        messages={bundleFor("es")}
      />
    );

    const fieldset = container.querySelector("fieldset");
    expect(fieldset?.textContent).toContain("Traducciones no disponibles");
    expect(fieldset?.textContent).toContain(
      "Esta página no pudo cargar sus traducciones, así que este texto se muestra tal como lo escribió el equipo del proyecto. No se sabe si existe una versión en Español."
    );
    // The two states must stay distinguishable.
    expect(fieldset?.textContent).not.toContain("Sin traducir");
  });

  /**
   * Scale labels and map guidance live inside `config_json`, which the
   * translation table cannot key on, so they are the one part of a fully
   * translated question that stays in the operator's own words. Silence about
   * that would publish them as the agency's Spanish.
   */
  it("discloses operator text inside a question's config that no translation can reach", async () => {
    const likert: SourceQuestion = {
      id: "q-likert-labels",
      questionType: "likert",
      prompt: "How satisfied are you?",
      helpText: null,
      required: false,
      config: { scale: 5, labels: ["Very poor", "Poor", "Fair", "Good", "Very good"] },
      mapFramingNote: null,
      options: [],
    };
    const rows: TranslationRow[] = [
      {
        entity_type: "survey_question",
        entity_id: likert.id,
        field: "prompt",
        translated_text: "¿Qué tan satisfecho está?",
        source: "operator",
      },
    ];

    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es", { rows }), [likert])}
        messages={bundleFor("es")}
      />
    );

    const fieldset = container.querySelector("fieldset");
    expect(fieldset?.textContent).toContain("Sin traducir");
    // The labels themselves still render — disclosure, not suppression.
    expect(screen.getByText("Very good")).toBeTruthy();
  });

  it("discloses that part of the form is not available in the participant's language", async () => {
    const { unmount } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es"), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("es")}
      />
    );
    expect(
      screen.getByText(
        "Esta página solo está disponible parcialmente en Español. Lo que aún no está traducido se muestra en su idioma original."
      )
    ).toBeTruthy();
    unmount();

    // Nothing to disclose on an English form: the copy IS in English.
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={await englishQuestions([SOURCE_QUESTIONS[0]])}
        messages={EN_BUNDLE}
      />
    );
    expect(screen.queryByText(/solo está disponible parcialmente/i)).toBeNull();
    expect(screen.queryByText(/only partly available/i)).toBeNull();
  });

  it("uses Spanish for choices, ranking, text and both parts of a budget update", async () => {
    const sources = SOURCE_QUESTIONS.filter((q) => ["single_choice", "ranking", "free_text", "budget_allocation"].includes(q.questionType));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678"
      questions={resolveQuestions(await indexFor("es"), sources)} messages={bundleFor("es")} />);
    expect(screen.getByText("Otra opción").closest("[lang]")).toHaveAttribute("lang", "es");
    expect(screen.getByPlaceholderText("Escriba su respuesta")).toBeVisible();
    expect(screen.getByText(/Ordene hasta 2 opciones/)).toBeVisible();
    expect(screen.getByText(/Distribuya .* entre las opciones/)).toBeVisible();
    expect(screen.getByText(/Ha asignado .* de/).parentElement).toHaveTextContent(/Queda .* por asignar/);
    expect(screen.queryByText("Other")).toBeNull();
  });

  it("marks untranslated survey controls as English when the catalog is missing", async () => {
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678"
      questions={resolveQuestions(await indexFor("fa"), [SOURCE_QUESTIONS[0]])} messages={bundleFor("fa")} />);
    expect(screen.getByText("Other").closest("[lang]")).toHaveAttribute("lang", "en");
  });

  // ── Right-to-left, and numbers ────────────────────────────────────────────

  /**
   * Farsi is one of the eleven. A form that declares `dir="rtl"` and then lays
   * itself out with `ml-`/`text-right` underneath is broken with extra steps, so
   * both halves are asserted: the declaration, and the absence of physical
   * direction classes.
   *
   * `map_point` is excluded because its map picker is a different component with
   * its own markup — this guard is about the form's own classes.
   */
  it("lays a Farsi form out right to left, with no physical direction classes", async () => {
    const sources = SOURCE_QUESTIONS.filter((question) => question.questionType !== "map_point");
    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("fa"), sources)}
        messages={bundleFor("fa")}
      />
    );

    const form = container.querySelector("form");
    expect(form?.getAttribute("dir")).toBe("rtl");
    expect(form?.getAttribute("lang")).toBe("fa");

    const physical = classTokens(container).filter((token) =>
      /^-?(ml|mr|pl|pr)-/.test(token) || /^-?(left|right)-/.test(token) || token === "text-left" || token === "text-right"
    );
    expect(physical).toEqual([]);
  });

  /**
   * A DIRECTION IS ONLY CLAIMED FROM A RECORDED LANGUAGE.
   *
   * `PortalText.textLocaleStated` is false when the campaign never said what
   * language it was written in, and that is the state EVERY campaign is in until
   * 20260729000004 adds the column to say it in. Turning that presumption into
   * `dir="ltr"` would lay an Arabic-authored prompt out left-to-right; `dir="auto"`
   * claims nothing and lets the browser read the string itself. A campaign that DID
   * state its language still gets the direction that language actually has.
   */
  it("claims a direction for operator text only when its language was recorded", async () => {
    const { unmount } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es"), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("es")}
      />
    );
    // No stated source language: the locale on this text is a presumption.
    expect(screen.getByText("Top priority?").getAttribute("dir")).toBe("auto");
    unmount();

    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es", { defaultContentLocale: "ar" }), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("es")}
      />
    );
    // Recorded as Arabic: the recorded language's own direction, not the page's.
    const stated = screen.getByText("Top priority?");
    expect(stated.getAttribute("lang")).toBe("ar");
    expect(stated.getAttribute("dir")).toBe("rtl");
  });

  // ── The language OpenPlan's OWN copy came out in ───────────────────────────

  /**
   * NINE OF THE ELEVEN LOCALES HAVE NO CATALOG, and that is the case these
   * guards are about. On a Farsi portal every sentence this form renders is
   * English, while the form element around it says `lang="fa" dir="rtl"`. A
   * screen reader believes the element: it pronounces English words with Farsi
   * phonology, which is close to unintelligible, and an English sentence with no
   * direction of its own is laid out from the wrong edge of the page.
   *
   * The Spanish tests above cannot see any of this — Spanish is complete, so
   * every key resolves and there is nothing marked either way. Farsi is the
   * locale where the claim is actually made.
   */
  it("marks its own copy as English on a locale it has not been translated into", async () => {
    const { container } = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("fa"), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("fa")}
      />
    );

    // The page still declares itself Farsi — the fallback is disclosed, not hidden.
    const form = container.querySelector("form");
    expect(form?.getAttribute("lang")).toBe("fa");
    expect(form?.getAttribute("dir")).toBe("rtl");

    // …and every English run inside it says so, and lays itself out left to right.
    for (const english of ["Submit survey", "Choose one", "Your name, or any name you want to use", "Required"]) {
      const node = screen.getByText(english);
      expect(node.getAttribute("lang")).toBe("en");
      expect(node.getAttribute("dir")).toBe("ltr");
    }
  });

  /**
   * A machine-translation badge is the sentence with the most legal weight on
   * this page, so it is the last one that may be mispronounced. Its caveat has
   * to carry its own language too — `provenance.ts` built
   * `portalTextDisclosureView` for exactly this and nothing called it.
   */
  it("marks a machine-translation badge and its caveat with the language they are in", async () => {
    const rows: TranslationRow[] = [
      {
        entity_type: "survey_question",
        entity_id: "q-single",
        field: "prompt",
        translated_text: "اولویت اصلی چیست؟",
        source: "machine",
        machine_model: "claude-test",
      },
    ];
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("fa", { rows }), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("fa")}
      />
    );

    // The badge and the caveat are both English on a locale with no catalog.
    expect(screen.getByText("Machine translation").getAttribute("lang")).toBe("en");
    const caveat = screen.getByText(
      "Translated by machine for convenience. The project team's original wording is the official version."
    );
    expect(caveat.getAttribute("lang")).toBe("en");
    expect(caveat.getAttribute("dir")).toBe("ltr");

    // The machine's Farsi is still rendered as Farsi — this is about OpenPlan's
    // own copy, not about the operator content it wraps.
    expect(screen.getByText("اولویت اصلی چیست؟").getAttribute("lang")).toBe("fa");
  });

  it("refuses an empty submission in words marked as the language they are in", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("fa"), [SOURCE_QUESTIONS[0]])}
        messages={bundleFor("fa")}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /submit survey/i }));

    // Same condition, same refusal, no request — only the marking differs.
    expect(
      screen.getByText("Please answer the required questions before submitting.").getAttribute("lang")
    ).toBe("en");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /**
   * THE FALSE CLAIM THIS FIXES. The upload validator used to assert that a
   * catalog string was "in the participant's language" because it came from the
   * catalog — which is true for Spanish and false for the nine locales the
   * catalog falls back on. Both directions are asserted here: the Farsi form
   * marks it English, and the Spanish form does not.
   */
  it("tells a participant a file was the wrong type in the language that sentence is actually in", async () => {
    const fileQuestion = SOURCE_QUESTIONS.find((question) => question.questionType === "file_upload");
    expect(fileQuestion).toBeTruthy();
    const wrongType = new File(["not an image"], "notes.txt", { type: "text/plain" });

    const farsi = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("fa"), [fileQuestion!])}
        messages={bundleFor("fa")}
      />
    );
    fireEvent.change(farsi.container.querySelector('input[type="file"]')!, {
      target: { files: [wrongType] },
    });
    const english = await screen.findByText("Please choose a JPEG, PNG, or WebP image.");
    expect(english.getAttribute("lang")).toBe("en");
    farsi.unmount();

    const spanish = render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("es"), [fileQuestion!])}
        messages={bundleFor("es")}
      />
    );
    fireEvent.change(spanish.container.querySelector('input[type="file"]')!, {
      target: { files: [wrongType] },
    });
    const translated = await screen.findByText("Elija una imagen JPEG, PNG o WebP.");
    expect(translated.getAttribute("lang")).toBe("es");
  });

  /**
   * A budget input's unit mark used to be a literal `"$"`. Arabic writes the US
   * dollar as «US$» and sets it after the number, so the literal was both the
   * wrong glyph and in the wrong place. The mark is now read out of `Intl`,
   * which is also why no currency glyph appears in the component at all.
   *
   * The expectation is computed from `Intl` rather than written out, because the
   * exact string is ICU-version data. On a runtime whose ICU lacks Arabic this
   * degrades to asserting the English mark, which is weaker but never wrong.
   */
  it("writes a budget's currency mark the way the participant's language writes it", async () => {
    const budget = SOURCE_QUESTIONS.find((question) => question.questionType === "budget_allocation");
    expect(budget).toBeTruthy();

    const expected = new Intl.NumberFormat("ar", { style: "currency", currency: "USD" })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value;
    expect(expected).toBeTruthy();

    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("ar"), [budget!])}
        messages={bundleFor("ar")}
      />
    );
    expect(screen.getAllByText(expected!).length).toBeGreaterThan(0);
  });

  it("will not save the previous allocation while the amount on screen is unclear", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(mockOkResponse());
    const budget = SOURCE_QUESTIONS.filter((question) => question.questionType === "budget_allocation");
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="token12345678" questions={await englishQuestions(budget)} messages={EN_BUNDLE} />);
    const input = screen.getByLabelText("Paving");
    fireEvent.change(input, { target: { value: "50" } });
    fireEvent.change(input, { target: { value: "1,00" } });
    const save = screen.getByRole("button", { name: /save and finish later/i });
    fireEvent.click(save);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(input).toBeInvalid();
    expect(input).toHaveValue("1,00");
    fireEvent.change(input, { target: { value: "$100" } });
    expect(input).toBeValid();
    fireEvent.click(save);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).answers[0].answer.allocations).toEqual([{ option_id: "bud-a", amount: 100 }]);
  });

  it("writes its numbers in the participant's numerals", async () => {
    const sources = SOURCE_QUESTIONS.filter((question) => question.questionType === "free_text");
    render(
      <PublicSurveyForm campaignTitle="Main Street"
        shareToken="token12345678"
        questions={resolveQuestions(await indexFor("fa"), sources)}
        messages={bundleFor("fa")}
      />
    );

    // 500 is the free-text max_length. In Farsi that is not "500".
    const farsiLimit = formatPortalNumber(500, "fa");
    expect(farsiLimit).not.toBe("500");
    expect(screen.getByText(new RegExp(farsiLimit))).toBeTruthy();
  });
});
