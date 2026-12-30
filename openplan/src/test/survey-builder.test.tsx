import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EngagementCategoryCreator } from "@/components/engagement/engagement-category-creator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: refreshMock }) }));

import "./guided-flow-jsdom-dialog-shim";
import { EngagementSurveyBuilder } from "@/components/engagement/survey-builder";

const Q = {
  id: "q1",
  campaign_id: "c1",
  category_id: null,
  question_type: "free_text" as const,
  prompt: "How was your experience?",
  help_text: null,
  required: false,
  is_active: true,
  sort_order: 0,
  config_json: {},
  options: [],
};

/**
 * What a browser does when the focused control is turned off: focus goes to the
 * page. jsdom leaves it on the disabled button and ignores blur() there.
 */
function dropFocus() {
  const elsewhere = document.body.appendChild(document.createElement("button"));
  elsewhere.focus();
  elsewhere.remove();
  expect(document.activeElement).toBe(document.body);
}

describe("EngagementSurveyBuilder", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("renders existing questions with their type badge", () => {
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[Q]} />);
    expect(screen.getByText("How was your experience?")).toBeTruthy();
    // "Free text" also appears in the type <select> options, so assert >=1.
    expect(screen.getAllByText("Free text").length).toBeGreaterThanOrEqual(1);
  });

  it("adds a question via POST and shows it optimistically", async () => {
    const created = { ...Q, id: "q2", prompt: "Pick your top priority", question_type: "single_choice" };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ questionId: "q2", question: created }), { status: 201, headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[{ id: "cat1", label: "Access" }]} initialQuestions={[]} />);
    fireEvent.change(screen.getByPlaceholderText("What would you like to ask?"), { target: { value: "Pick your top priority" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, opts] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(url).toBe("/api/engagement/campaigns/c1/survey/questions");
    expect(opts.method).toBe("POST");
    const body = JSON.parse(opts.body);
    expect(body.prompt).toBe("Pick your top priority");
    expect(body.questionType).toBe("single_choice");
    await waitFor(() => expect(screen.getByText("Pick your top priority")).toBeTruthy());
  });

  it("holds the add form still while it saves, so nothing typed is lost when it clears", async () => {
    // Words typed after the button was pressed were neither saved nor kept.
    const saving = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(saving.promise));
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[{ id: "cat1", label: "Access" }]} initialQuestions={[]} />);
    const prompt = screen.getByPlaceholderText("What would you like to ask?");
    const form = prompt.closest("form")!;
    fireEvent.change(prompt, { target: { value: "Pick your top priority" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));

    await waitFor(() => expect(prompt).toBeDisabled());
    for (const control of form.querySelectorAll("input, textarea, select, button")) expect(control).toBeDisabled();
    saving.resolve(new Response(JSON.stringify({ question: { ...Q, id: "q2", prompt: "Pick your top priority" } }), { status: 201 }));
    await waitFor(() => expect(prompt).toBeEnabled());
    expect(prompt).toHaveValue("");
  });

  it("surfaces the API error and does not add the question on failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Invalid question configuration" }), { status: 400, headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[]} />);
    fireEvent.change(screen.getByPlaceholderText("What would you like to ask?"), { target: { value: "Broken" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));
    await waitFor(() => expect(screen.getByText("Invalid question configuration")).toBeTruthy());
    // no question row was added — the empty-state message persists.
    expect(screen.getByText("No questions yet. Add your first below.")).toBeTruthy();
  });
});

describe("the total on a budget question", () => {
  afterEach(() => vi.restoreAllMocks());
  const BUDGET = { ...Q, question_type: "budget_allocation" as const, prompt: "Divide the money", config_json: { total: 5000, unit: "usd" } };

  it("keeps an unreadable total on screen, sends nothing, then saves the corrected one", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ question: BUDGET }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[BUDGET]} />);
    fireEvent.click(screen.getByRole("button", { name: /Divide the money/ }));
    const total = screen.getByLabelText("Total budget");
    expect(total).toHaveValue("5000");
    // The first keys of the entry are valid figures, so the box holds 1000 by the time it stops being one.
    fireEvent.change(total, { target: { value: "1,000" } });
    fireEvent.change(total, { target: { value: "1,000,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: /Divide the money/ }));
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "points" } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Total budget")).toHaveValue("1,000,00");
    expect(screen.getByLabelText("Total budget")).toHaveFocus();
    expect(screen.getByLabelText("Unit")).toHaveValue("usd");

    fireEvent.change(screen.getByLabelText("Total budget"), { target: { value: "1,000,000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).config).toEqual({ total: 1000000, unit: "usd" });
  });
});

it("asks what residents can mark in plain words, not data type names", () => {
  const mapQuestion = { ...Q, question_type: "map_point" as const, prompt: "Where?", config_json: { geometry_types: ["Point"] }, options: [] };
  render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[mapQuestion]} />);
  fireEvent.click(screen.getByText("Where?"));
  const marks = within(screen.getByRole("group", { name: "Residents can mark" }));
  expect(marks.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent)).toEqual(["a point", "a line", "an area"]);
});

describe("adding a budget question", () => {
  afterEach(() => vi.restoreAllMocks());

  it("asks for the total first, reads 1,000 with its comma, and holds an unreadable one", async () => {
    const created = { ...Q, id: "q2", question_type: "budget_allocation" as const, prompt: "Divide the money", config_json: { total: 1000, unit: "usd" }, status: "draft" as const };
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ question: created }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[]} />);
    // No other type is asked for a setting before it exists.
    expect(screen.queryByLabelText("Total budget")).toBeNull();

    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "budget_allocation" } });
    fireEvent.change(screen.getByPlaceholderText("What would you like to ask?"), { target: { value: "Divide the money" } });
    fireEvent.change(screen.getByLabelText("Total budget"), { target: { value: "1,000" } });
    fireEvent.change(screen.getByLabelText("Total budget"), { target: { value: "1,000,00" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Total budget")).toHaveFocus();

    fireEvent.change(screen.getByLabelText("Total budget"), { target: { value: "1,000" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ questionType: "budget_allocation", config: { total: 1000 } });
    // The total belongs to the question just added. The box is ready for the next one.
    await waitFor(() => expect(screen.getByLabelText("Total budget")).toHaveValue(""));
  });
});

describe("a choice question with nothing to choose", () => {
  const EMPTY = { ...Q, id: "q-empty", question_type: "single_choice" as const, prompt: "Pick one", status: "published" as const, options: [] };
  const LATER = { ...Q, id: "q-later", prompt: "Anything else?", sort_order: 1, status: "published" as const };

  it("says what is missing, is not counted as public, and is nothing another question can wait on", () => {
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[EMPTY, LATER]} />);

    expect(screen.getByText("Needs an option")).toBeTruthy();
    expect(screen.getByText(/1 question on the public survey/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Pick one/ }));
    expect(screen.getByText("Residents are not asked this question. Add an option.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Anything else\?/ }));
    expect(screen.queryByText("Pick one", { selector: "option" })).toBeNull();
    // Second in the list, so "the first question" would be untrue.
    expect(screen.getAllByText("No published question comes before this one, so there is no earlier answer it could depend on.")).toHaveLength(2);
  });

  it("counts it once it has an option", () => {
    const option = { id: "o1", question_id: "q-empty", label: "Bus", value: null, is_active: true, sort_order: 0, metadata_json: {} };
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[{ ...EMPTY, options: [option] }, LATER]} />);

    expect(screen.queryByText("Needs an option")).toBeNull();
    expect(screen.getByText(/2 questions on the public survey/)).toBeTruthy();
  });
});

describe("a draft is visibly not public, and a person is the one who publishes it", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  const DRAFT = { ...Q, id: "q-draft", prompt: "Drafted by the Planner Agent", status: "draft" as const };

  it("badges a draft and says so in the header count", () => {
    // The badge is the whole review surface. Approving the agent's action puts
    // wording HERE, and a planner who cannot tell it apart from a live question
    // has been given a draft state that does nothing.
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[{ ...Q, status: "published" as const }, DRAFT]}
      />
    );

    expect(screen.getByText(/Draft, not public/i)).toBeTruthy();
    expect(screen.getByText(/1 question on the public survey/i)).toBeTruthy();
    expect(screen.getByText(/1 draft nobody outside this workspace can see/i)).toBeTruthy();
  });

  it("publishes only when a person presses the control, and sends the status itself", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ question: { ...DRAFT, status: "published" } }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[DRAFT]} />);

    // Nothing has been sent by rendering it — publishing is an act, not a state.
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Drafted by the Planner Agent"));
    fireEvent.click(await screen.findByRole("button", { name: /publish to the public survey/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/survey/questions/q-draft");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ status: "published" });
  });

  const publish = () => screen.getByRole<HTMLButtonElement>("button", { name: /publish to the public survey/i });
  const open = (questions: Parameters<typeof EngagementSurveyBuilder>[0]["initialQuestions"], prompt: string) => {
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={questions} />);
    fireEvent.click(screen.getByText(prompt));
  };

  it("publishes only what is saved: an unsaved show-when rule holds the button and the button says why", async () => {
    // Publishing sent the status alone, so a question planned for some
    // residents went live for everybody.
    const LIVE = { ...Q, id: "11111111-1111-4111-8111-111111111111", prompt: "Live question", status: "published" as const };
    const NEXT = { ...DRAFT, sort_order: 1 };
    const saving = Promise.withResolvers<Response>();
    const fetchMock = vi.fn().mockReturnValueOnce(saving.promise);
    vi.stubGlobal("fetch", fetchMock);
    open([LIVE, NEXT], NEXT.prompt);
    expect(publish().disabled).toBe(false);

    fireEvent.change(screen.getByLabelText("Show this question only when"), { target: { value: LIVE.id } });
    expect(publish().disabled).toBe(true);
    expect(publish()).toHaveAccessibleDescription("Save your changes before publishing.");
    fireEvent.click(publish());
    expect(fetchMock).not.toHaveBeenCalled();

    // Still held while the save is on its way.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(publish().disabled).toBe(true);
    const { config } = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    saving.resolve(new Response(JSON.stringify({ question: { ...NEXT, config_json: config } }), { status: 200 }));
    await waitFor(() => expect(publish().disabled).toBe(false));
    expect(screen.queryByText("Save your changes before publishing.")).toBeNull();
  });

  it("is held while a save is refused and its changes are still on screen", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Not saved" }), { status: 500 })));
    open([DRAFT], DRAFT.prompt);
    fireEvent.change(screen.getByLabelText("Help text"), { target: { value: "One line is fine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Not saved");
    expect(publish()).toHaveAccessibleDescription("Save your changes before publishing.");
    expect(publish().disabled).toBe(true);
  });

  const PICK_TWO = {
    ...DRAFT, question_type: "multiple_choice" as const, prompt: "Pick two", config_json: { min_select: 2 },
    options: [{ id: "o1", question_id: "q-draft", label: "Bus", value: null, is_active: true, sort_order: 0, metadata_json: {} }],
  };
  const PROBLEM = "Residents must pick at least 2 but can pick only 1. Add an option or lower the fewest selections.";

  it("holds a question nobody could answer, and says what to change", () => {
    open([PICK_TWO], "Pick two");
    expect(screen.getByText("Cannot be answered")).toBeTruthy();
    expect(publish().disabled).toBe(true);
    expect(publish()).toHaveAccessibleDescription(PROBLEM);
  });

  it("shows staff a live question that is already impossible, and does not count it as public", () => {
    open([{ ...PICK_TWO, status: "published" as const }], "Pick two");
    expect(screen.getByText("Cannot be answered")).toBeTruthy();
    expect(screen.getByText(`Residents are not asked this question. ${PROBLEM}`)).toBeTruthy();
    expect(screen.queryByText(/1 question on the public survey/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Unpublish" }).disabled).toBe(false);
  });

  it("waits for an option that is typed but not added, and lets go when it is cleared", () => {
    open([{ ...PICK_TWO, config_json: {} }], "Pick two");
    fireEvent.change(screen.getByLabelText("New option label"), { target: { value: "Bike" } });
    expect(publish()).toHaveAccessibleDescription("Finish your option change before publishing.");
    expect(publish().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("New option label"), { target: { value: "" } });
    expect(publish().disabled).toBe(false);
  });

  it("does not publish the old total while an unreadable one is on screen", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const option = { ...PICK_TWO.options[0] };
    open([{ ...DRAFT, question_type: "budget_allocation" as const, prompt: "Divide the money", config_json: { total: 5000, unit: "usd" }, options: [option] }], "Divide the money");
    fireEvent.change(screen.getByLabelText("Total budget"), { target: { value: "5,00,0" } });
    fireEvent.click(publish());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Total budget")).toHaveFocus();
  });

  it("holds the restore of a published question to the same rule", () => {
    open([{ ...DRAFT, status: "published" as const, is_active: false }], DRAFT.prompt);
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "Restore" });
    expect(restore.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Help text"), { target: { value: "One line is fine" } });
    expect(restore.disabled).toBe(true);
    expect(restore).toHaveAccessibleDescription("Save your changes before restoring.");
  });

  it("offers a draft as nothing for another question to depend on", async () => {
    // A published question gated on a draft would appear unconditionally to
    // every respondent, because the portal never serves the question it waits on.
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[DRAFT, { ...Q, id: "q-live", prompt: "Live question", status: "published" as const }]}
      />
    );

    fireEvent.click(screen.getByText("Live question"));

    expect(screen.queryByText("Drafted by the Planner Agent", { selector: "option" })).toBeNull();
  });
});

describe("saying when a question applies", () => {
  /**
   * A CONDITION THE BUILDER OFFERS MUST BE ONE THE BUILDER CAN ACTUALLY SAVE.
   *
   * `SURVEY_CONDITION_OPERATORS_BY_TYPE` offers "is" / "is not" against a Likert
   * or rating question, and the evaluator compares those to a NUMBER on the
   * scale. Choosing the comparison field from the operator alone offered an
   * option picker instead — and Likert and rating questions carry no options, so
   * the operator met an empty dropdown, could enter nothing, and the save came
   * back "Invalid question configuration" with no way to get past it. A
   * capability visible in a menu and reachable by nobody is this repo's most
   * repeated defect; this is the participant-visible half of it, one level up.
   */
  const SCALE = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    campaign_id: "c1",
    category_id: null,
    question_type: "likert" as const,
    prompt: "How safe do you feel walking here?",
    help_text: null,
    required: false,
    is_active: true,
    sort_order: 0,
    config_json: { scale: 5 },
    options: [],
  };
  const FOLLOW_UP = { ...Q, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", prompt: "What would make it feel safer?", sort_order: 1 };

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("asks for a number, not an option, when the earlier question is a scale", async () => {
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[SCALE, FOLLOW_UP]} />);
    fireEvent.click(screen.getByRole("button", { name: /What would make it feel safer\?/ }));

    // Point the follow-up at the scale question, then compare with "is".
    fireEvent.change(screen.getByLabelText("Show this question only when"), { target: { value: SCALE.id } });
    fireEvent.change(await screen.findByLabelText("…that answer"), { target: { value: "equals" } });

    // A number field, because a Likert answer IS a number. Not an option list a
    // scale question could never populate.
    const valueField = await screen.findByLabelText("…this value");
    expect((valueField as HTMLInputElement).type).toBe("number");
    expect(screen.queryByLabelText("…this option")).toBeNull();

    fireEvent.change(valueField, { target: { value: "2" } });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ question: { ...FOLLOW_UP, config_json: {} } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, opts] = fetchMock.mock.calls[0] as [string, { body: string }];
    // The condition that actually leaves the browser is the one the evaluator
    // can decide: a number against a scale.
    expect(JSON.parse(opts.body).config.visible_when).toEqual({
      question_id: SCALE.id,
      operator: "equals",
      value: 2,
    });
  });

  it("still asks for an option when the earlier question is a choice", async () => {
    const CHOICE = {
      ...SCALE,
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      question_type: "single_choice" as const,
      prompt: "How do you usually travel here?",
      config_json: {},
      options: [{ id: "opt-bus", question_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", label: "Bus", value: null, is_active: true, sort_order: 0, metadata_json: {} }],
    };
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[CHOICE, FOLLOW_UP]} />);
    fireEvent.click(screen.getByRole("button", { name: /What would make it feel safer\?/ }));

    fireEvent.change(screen.getByLabelText("Show this question only when"), { target: { value: CHOICE.id } });
    fireEvent.change(await screen.findByLabelText("…that answer"), { target: { value: "equals" } });

    const optionField = await screen.findByLabelText("…this option");
    expect(Array.from((optionField as HTMLSelectElement).options).map((option) => option.textContent)).toContain("Bus");
    expect(screen.queryByLabelText("…this value")).toBeNull();
  });
});

describe("answer options can be fixed without losing their answers", () => {
  const CHOICE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const option = (id: string, label: string, sort_order: number, is_active = true) => ({
    id,
    question_id: CHOICE_ID,
    label,
    value: null,
    is_active,
    sort_order,
    metadata_json: {},
  });
  const choice = (options: ReturnType<typeof option>[]) => ({
    ...Q,
    id: CHOICE_ID,
    question_type: "single_choice" as const,
    prompt: "How do you usually travel here?",
    options,
  });
  const OPTIONS_URL = `/api/engagement/campaigns/c1/survey/questions/${CHOICE_ID}/options`;
  const ok = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  /** Every request the builder sent, as [method, url, parsed body]. */
  const sent = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([url, init]) => [
      (init as RequestInit).method,
      url,
      (init as RequestInit).body ? JSON.parse(String((init as RequestInit).body)) : undefined,
    ]);
  const labels = () => screen.getAllByRole("button", { name: /^Rename / }).map((b) => b.getAttribute("aria-label"));

  function open(options: ReturnType<typeof option>[]) {
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[choice(options)]} />);
    fireEvent.click(screen.getByRole("button", { name: /How do you usually travel here\?/ }));
  }

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("renames an option with a PATCH of the label alone", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ option: option("o1", "Bicycle", 0) }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bycicle", 0)]);

    fireEvent.click(screen.getByRole("button", { name: "Rename Bycicle" }));
    fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Bicycle" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Rename Bicycle" })).toBeTruthy());
    expect(sent(fetchMock)).toEqual([["PATCH", `${OPTIONS_URL}/o1`, { label: "Bicycle" }]]);
  });

  it("keeps the typed label when the rename is refused", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Failed to update survey option" }), { status: 500, headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bycicle", 0)]);

    fireEvent.click(screen.getByRole("button", { name: "Rename Bycicle" }));
    fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Bicycle" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Failed to update survey option"));
    expect((screen.getByLabelText("Option label") as HTMLInputElement).value).toBe("Bicycle");
  });

  it("archives with isActive false, badges the option, and offers Restore", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ option: option("o1", "Bus", 0, false) }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0)]);

    fireEvent.click(screen.getByRole("button", { name: "Archive Bus" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Restore Bus" })).toBeTruthy());
    expect(sent(fetchMock)).toEqual([["PATCH", `${OPTIONS_URL}/o1`, { isActive: false }]]);
    expect(screen.getByText("Archived")).toBeTruthy();
  });

  it("adds a new option after the last one, and says where", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ option: option("o3", "Walk", 5) }), { status: 201, headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 4)]);

    fireEvent.change(screen.getByLabelText("New option label"), { target: { value: "Walk" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent(fetchMock)).toEqual([["POST", OPTIONS_URL, { label: "Walk", sortOrder: 5 }]]);
  });

  it("moves an option by writing only the two positions that change", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ok({ option: {} }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 1), option("o3", "Walk", 2)]);

    fireEvent.click(screen.getByRole("button", { name: "Move Walk up" }));

    await waitFor(() => expect(labels()).toEqual(["Rename Bus", "Rename Walk", "Rename Bike"]));
    expect(sent(fetchMock)).toEqual([
      ["PATCH", `${OPTIONS_URL}/o3`, { sortOrder: 1 }],
      ["PATCH", `${OPTIONS_URL}/o2`, { sortOrder: 2 }],
    ]);
  });

  it("numbers the whole list when options share a position, instead of swapping two equal numbers", async () => {
    // Every option added before the builder sent a position holds 0. Swapping
    // 0 with 0 would send nothing useful and the order would not change.
    const fetchMock = vi.fn().mockImplementation(async () => ok({ option: {} }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 0), option("o3", "Walk", 0)]);

    fireEvent.click(screen.getByRole("button", { name: "Move Bus down" }));

    await waitFor(() => expect(labels()).toEqual(["Rename Bike", "Rename Bus", "Rename Walk"]));
    expect(sent(fetchMock)).toEqual([
      ["PATCH", `${OPTIONS_URL}/o1`, { sortOrder: 1 }],
      ["PATCH", `${OPTIONS_URL}/o3`, { sortOrder: 2 }],
    ]);
  });

  it("shows the saved order, not the wanted one, when a move is only partly saved", async () => {
    const saved = [option("o1", "Bus", 0), option("o3", "Walk", 1), option("o2", "Bike", 1)];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ option: {} }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Failed to update survey option" }), { status: 500, headers: { "content-type": "application/json" } })
      )
      .mockResolvedValueOnce(ok({ options: saved }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 1), option("o3", "Walk", 2)]);

    fireEvent.click(screen.getByRole("button", { name: "Move Bus down" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("The order was not saved"));
    expect(sent(fetchMock)[2]).toEqual(["GET", OPTIONS_URL, undefined]);
    expect(labels()).toEqual(["Rename Bus", "Rename Walk", "Rename Bike"]);
  });

  it("keeps saying the order may be partly saved while a name is typed, refused or cancelled", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ error: "Failed to update survey option" }), { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);
    fireEvent.click(screen.getByRole("button", { name: "Move Bus down" }));
    const order = /The order may be partly saved\. Reload the page to see it\./;
    await screen.findByText(order);

    const field = screen.getByLabelText("New option label");
    fireEvent.change(field, { target: { value: "Bike" } });
    expect(screen.getByText(order)).toBeTruthy();
    fireEvent.submit(field.closest("form")!);
    expect(screen.getByText("“Bike” is already in the list.")).toBeTruthy();
    fireEvent.change(field, { target: { value: "Bikes" } });
    expect(screen.queryByText("“Bike” is already in the list.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Rename Bus" }));
    fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Coach" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText(order)).toBeTruthy();
  });

  it("sends no delete until the planner confirms it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);

    fireEvent.click(screen.getByRole("button", { name: "Delete Bus" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("(removed option)");
    expect(fetchMock).not.toHaveBeenCalled();

    // Declining sends nothing and keeps the option.
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Rename Bus" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete Bus" }));
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Delete option" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Rename Bus" })).toBeNull());
    expect(sent(fetchMock)).toEqual([["DELETE", `${OPTIONS_URL}/o1`, undefined]]);
  });

  it("archives instead of deleting when the planner takes that way out", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ option: option("o1", "Bus", 0, false) }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0)]);

    fireEvent.click(screen.getByRole("button", { name: "Delete Bus" }));
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: /Archive instead/ }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Restore Bus" })).toBeTruthy());
    expect(sent(fetchMock)).toEqual([["PATCH", `${OPTIONS_URL}/o1`, { isActive: false }]]);
  });

  /** A response the test hands over when it chooses, so a write can be caught on its way. */
  function held() {
    let release!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => (release = resolve));
    return { response, release };
  }
  const disabled = (name: string | RegExp) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;

  it("holds Add until a move has been saved, so the new option is not dropped from the list", async () => {
    // A move rewrites positions one request at a time. Add used to stay live
    // through it: the option was saved, the move then put its own list on
    // screen without it, and a planner who saw it missing added it twice.
    const first = held();
    const fetchMock = vi.fn().mockReturnValueOnce(first.response).mockImplementation(async () => ok({ option: {} }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);
    fireEvent.change(screen.getByLabelText("New option label"), { target: { value: "Walk" } });
    expect(disabled("Add")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Move Bike up" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(disabled("Add")).toBe(true);
    // Enter in the field sends nothing either.
    fireEvent.submit(screen.getByLabelText("New option label").closest("form")!);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first.release(ok({ option: {} }));
    await waitFor(() => expect(labels()).toEqual(["Rename Bike", "Rename Bus"]));
    expect(sent(fetchMock).map(([method]) => method)).toEqual(["PATCH", "PATCH"]);
    // The typed label is still there, and Add works again.
    expect((screen.getByLabelText("New option label") as HTMLInputElement).value).toBe("Walk");
    expect(disabled("Add")).toBe(false);
  });

  it("holds every option button while an option is being added", async () => {
    const adding = held();
    const fetchMock = vi.fn().mockReturnValueOnce(adding.response);
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);

    fireEvent.change(screen.getByLabelText("New option label"), { target: { value: "Walk" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    for (const name of ["Move Bus down", "Move Bike up", "Rename Bus", "Archive Bus", "Delete Bus"]) {
      expect(disabled(name)).toBe(true);
    }
    // The box clears when the option is in, so nothing more can be typed into it until then.
    expect(screen.getByLabelText("New option label")).toBeDisabled();

    adding.release(new Response(JSON.stringify({ option: option("o3", "Walk", 2) }), { status: 201, headers: { "content-type": "application/json" } }));
    await waitFor(() => expect(labels()).toEqual(["Rename Bus", "Rename Bike", "Rename Walk"]));
    expect(disabled("Move Bike up")).toBe(false);
  });

  it("keeps an option added while the question itself was being saved", async () => {
    // A saved question comes back without its options. The card used to put
    // back the options it was drawn with, which were one short.
    const saving = held();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(saving.response)
      .mockResolvedValueOnce(new Response(JSON.stringify({ option: option("o2", "Bike", 1) }), { status: 201, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0)]);

    fireEvent.change(screen.getByLabelText("Help text"), { target: { value: "Pick one" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByLabelText("New option label"), { target: { value: "Bike" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(labels()).toEqual(["Rename Bus", "Rename Bike"]));

    // As the route answers: the question's own columns, and no options.
    saving.release(ok({ question: { ...choice([]), options: undefined, prompt: "How do you get here?" } }));

    await waitFor(() => expect(screen.getByText("How do you get here?")).toBeTruthy());
    expect(labels()).toEqual(["Rename Bus", "Rename Bike"]);
  });

  it("says a choice is already in the list instead of adding or renaming to a second one", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ option: option("o3", "Road works", 2) }));
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Roads", 0), option("o2", "Bus stops", 1, false)]);
    const field = () => screen.getByLabelText("New option label") as HTMLInputElement;
    const add = (label: string) => {
      fireEvent.change(field(), { target: { value: label } });
      fireEvent.submit(field().closest("form")!);
    };

    add(" roads ");
    expect(screen.getByRole("alert").textContent).toBe("“Roads” is already in the list.");
    expect(field().value).toBe(" roads ");

    add("Bus  stops");
    expect(screen.getByRole("alert").textContent).toContain("Restore it to use it again.");

    fireEvent.click(screen.getByRole("button", { name: "Rename Bus stops" }));
    fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Roads" } });
    fireEvent.submit(screen.getByLabelText("Option label").closest("form")!);
    expect(screen.getByRole("alert").textContent).toBe("“Roads” is already in the list.");
    // The refusal sits in the row of the box it is about, not under the Add row.
    expect(screen.getByLabelText("Option label").closest("li")).toContainElement(screen.getByRole("alert"));
    // Changing only the case of its own name is not a second choice.
    fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Bus Stops" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchMock).not.toHaveBeenCalled();

    // A name that only contains a listed one is a different choice.
    add("Road works");
    await screen.findByRole("button", { name: "Rename Road works" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cancels a rename on Escape, sends nothing, and puts the focus back on Rename", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    open([option("o1", "Bus", 0)]);
    fireEvent.click(screen.getByRole("button", { name: "Rename Bus" }));
    fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Coach" } });

    fireEvent.keyDown(screen.getByLabelText("Option label"), { key: "Escape" });

    expect(screen.queryByLabelText("Option label")).toBeNull();
    expect(screen.getByRole("button", { name: "Rename Bus" })).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("keeps the keyboard in the list", () => {
    /** The accessible name of whatever has the focus. */
    const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName;
    async function press(name: string, fetchMock: ReturnType<typeof vi.fn>, release: () => void) {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect((button as HTMLButtonElement).disabled).toBe(true);
      dropFocus();
      release();
    }

    it("returns focus to the Move button just used, and to the row's other one at the end", async () => {
      const first = held();
      const fetchMock = vi.fn().mockReturnValueOnce(first.response).mockImplementation(async () => ok({ option: {} }));
      vi.stubGlobal("fetch", fetchMock);
      open([option("o1", "Bus", 0), option("o2", "Bike", 1), option("o3", "Walk", 2)]);

      await press("Move Walk up", fetchMock, () => first.release(ok({ option: {} })));
      await waitFor(() => expect(labels()).toEqual(["Rename Bus", "Rename Walk", "Rename Bike"]));
      expect(focused()).toBe("Move Walk up");

      // Walk reaches the top, where Move up is off.
      fireEvent.click(screen.getByRole("button", { name: "Move Walk up" }));
      dropFocus();
      await waitFor(() => expect(labels()).toEqual(["Rename Walk", "Rename Bus", "Rename Bike"]));
      expect(focused()).toBe("Move Walk down");
    });

    it("returns focus after a move that was refused", async () => {
      const first = held();
      const fetchMock = vi.fn().mockReturnValueOnce(first.response).mockResolvedValue(ok({ options: [option("o1", "Bus", 0), option("o2", "Bike", 1)] }));
      vi.stubGlobal("fetch", fetchMock);
      open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);

      await press("Move Bike up", fetchMock, () =>
        first.release(new Response(JSON.stringify({ error: "Failed to update survey option" }), { status: 500 }))
      );
      await screen.findByRole("alert");
      expect(focused()).toBe("Move Bike up");
    });

    it("leaves focus alone when the person has moved on", async () => {
      const first = held();
      const fetchMock = vi.fn().mockReturnValueOnce(first.response).mockImplementation(async () => ok({ option: {} }));
      vi.stubGlobal("fetch", fetchMock);
      open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);

      await press("Move Bike up", fetchMock, () => {
        screen.getByLabelText("New option label").focus();
        first.release(ok({ option: {} }));
      });
      await waitFor(() => expect(labels()).toEqual(["Rename Bike", "Rename Bus"]));
      expect(focused()).toBe("New option label");
    });

    it("returns to the row's Rename button after a rename or a cancel, and to the name when it is refused", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: "No" }), { status: 400 }))
        .mockResolvedValueOnce(ok({ option: option("o1", "Coach", 0) }));
      vi.stubGlobal("fetch", fetchMock);
      open([option("o1", "Bus", 0)]);

      fireEvent.click(screen.getByRole("button", { name: "Rename Bus" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(focused()).toBe("Rename Bus");

      fireEvent.click(screen.getByRole("button", { name: "Rename Bus" }));
      fireEvent.change(screen.getByLabelText("Option label"), { target: { value: "Coach" } });
      fireEvent.click(screen.getByRole("button", { name: "Rename" }));
      dropFocus();
      await screen.findByRole("alert");
      await waitFor(() => expect(focused()).toBe("Option label"));

      fireEvent.submit(screen.getByLabelText("Option label").closest("form")!);
      await screen.findByRole("button", { name: "Rename Coach" });
      await waitFor(() => expect(focused()).toBe("Rename Coach"));
    });

    it("goes to the next option's Delete button after a delete", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok({ ok: true })));
      open([option("o1", "Bus", 0), option("o2", "Bike", 1)]);

      screen.getByRole("button", { name: "Delete Bus" }).focus();
      fireEvent.click(screen.getByRole("button", { name: "Delete Bus" }));
      await screen.findByRole("alertdialog");
      fireEvent.click(screen.getByRole("button", { name: "Delete option" }));

      await waitFor(() => expect(screen.queryByRole("button", { name: "Rename Bus" })).toBeNull());
      expect(focused()).toBe("Delete Bike");
    });
  });

  it("gives the option name the whole line on a phone, with the buttons under it", () => {
    // Layout is not computed here. This pins the three classes the phone
    // layout rests on: a full-width name below 640 px, and a name that may
    // shrink and break inside it.
    open([option("o1", "Transportation improvements nearby", 0)]);

    const name = screen.getByText("Transportation improvements nearby");
    expect(name.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "break-words"]));
    expect(name.parentElement!.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "basis-full", "sm:basis-0"]));
    expect(name.closest("li")!.className.split(" ")).toContain("flex-wrap");
  });
});

describe("questions can be moved up and down", () => {
  const ID = {
    first: "11111111-1111-4111-8111-111111111111",
    second: "22222222-2222-4222-8222-222222222222",
    third: "33333333-3333-4333-8333-333333333333",
  };
  const question = (id: string, prompt: string, sort_order: number, config_json: Record<string, unknown> = {}) => ({
    ...Q,
    id,
    prompt,
    sort_order,
    config_json,
    status: "published" as const,
  });
  const url = (id: string) => `/api/engagement/campaigns/c1/survey/questions/${id}`;
  const ok = () => new Response(JSON.stringify({ question: {} }), { status: 200, headers: { "content-type": "application/json" } });
  const refuse = (error: string) =>
    new Response(JSON.stringify({ error }), { status: 400, headers: { "content-type": "application/json" } });
  const sent = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([target, init]) => [target, JSON.parse(String((init as RequestInit).body))]);
  /** Prompts in the order the builder lists them. */
  const order = () =>
    Array.from(document.querySelectorAll("button[aria-expanded] .font-medium")).map((prompt) => prompt.textContent);

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("swaps two positions with two writes, and lists the question in its new place", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1), question(ID.third, "Third", 4)]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Move question 3 up" }));

    await waitFor(() => expect(order()).toEqual(["First", "Third", "Second"]));
    expect(sent(fetchMock)).toEqual([
      [url(ID.third), { sortOrder: 1 }],
      [url(ID.second), { sortOrder: 4 }],
    ]);
    // The ends of the list have nowhere to go.
    expect((screen.getByRole("button", { name: "Move question 1 up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move question 3 down" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps focus on the question that moved", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => ok()));
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1), question(ID.third, "Third", 2)]}
      />
    );
    const press = (name: string) => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      dropFocus();
    };

    press("Move question 1 down");
    await waitFor(() => expect(order()).toEqual(["Second", "First", "Third"]));
    // First is now question 2.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move question 2 down" }));

    press("Move question 2 down");
    await waitFor(() => expect(order()).toEqual(["Second", "Third", "First"]));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move question 3 up" }));
  });

  it("gives every question a fresh position, last first, when two share one", async () => {
    // Swapping 2 with 2 changes nothing. Numbering upward from the last
    // question keeps every step in either the old order or the new one.
    const fetchMock = vi.fn().mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 2), question(ID.third, "Third", 2)]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Move question 3 up" }));

    await waitFor(() => expect(order()).toEqual(["First", "Third", "Second"]));
    expect(sent(fetchMock)).toEqual([
      [url(ID.second), { sortOrder: 5 }],
      [url(ID.third), { sortOrder: 4 }],
      [url(ID.first), { sortOrder: 3 }],
    ]);
  });

  it("refuses, before writing anything, to put a question above the one it depends on", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[
          question(ID.first, "Do you ride the bus?", 0),
          question(ID.second, "Which route?", 1, { visible_when: { question_id: ID.first, operator: "answered" } }),
        ]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Move question 2 up" }));

    // The sentence is the server's own, from the function both sides share.
    expect((await screen.findByRole("alert")).textContent).toContain("that question comes later in the survey");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(order()).toEqual(["Do you ride the bus?", "Which route?"]);
  });

  it("puts the first write back and keeps the old order when the second is refused", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(refuse("Failed to update survey question"))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1)]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Move question 1 down" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Failed to update survey question. The order was not changed.");
    expect(sent(fetchMock)).toEqual([
      [url(ID.first), { sortOrder: 1 }],
      [url(ID.second), { sortOrder: 0 }],
      [url(ID.first), { sortOrder: 0 }],
    ]);
    expect(order()).toEqual(["First", "Second"]);
  });

  it("does not claim the old order when the write could not be put back", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(refuse("Failed to update survey question"))
      .mockResolvedValueOnce(refuse("Failed to update survey question"));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1)]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Move question 1 down" }));

    expect((await screen.findByRole("alert")).textContent).toContain("The order may be partly saved. Reload the page to see it.");
  });

  it("adds a new question after the highest position in use", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ question: question(ID.third, "Third", 5) }), { status: 201, headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 4)]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("What would you like to ask?"), { target: { value: "Third" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent(fetchMock)[0][1].sortOrder).toBe(5);
  });

  /** A response the test hands over when it chooses. */
  function held() {
    let release!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => (release = resolve));
    return { response, release };
  }
  const disabled = (name: string | RegExp) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;

  it("holds Add question and the open card's buttons until a move has been saved", async () => {
    // The move used to finish by putting its own list on screen: a question
    // added meanwhile vanished, and one deleted meanwhile came back.
    const first = held();
    const fetchMock = vi.fn().mockReturnValueOnce(first.response).mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1), question(ID.third, "Third", 2)]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /First/ }));
    fireEvent.change(screen.getByPlaceholderText("What would you like to ask?"), { target: { value: "Fourth" } });
    expect(disabled(/add question/i)).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Move question 3 up" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(disabled(/add question/i)).toBe(true);
    for (const name of ["Save", "Unpublish", "Archive", "Delete"]) expect(disabled(name)).toBe(true);
    // Enter in the prompt sends nothing either.
    fireEvent.submit(screen.getByPlaceholderText("What would you like to ask?").closest("form")!);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first.release(ok());
    await waitFor(() => expect(order()).toEqual(["First", "Third", "Second"]));
    expect(sent(fetchMock)).toHaveLength(2);
    expect(disabled(/add question/i)).toBe(false);
    expect(disabled("Delete")).toBe(false);
  });

  it("holds the move buttons while a question is being added", async () => {
    const adding = held();
    const fetchMock = vi.fn().mockReturnValueOnce(adding.response);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1)]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText("What would you like to ask?"), { target: { value: "Third" } });
    fireEvent.click(screen.getByRole("button", { name: /add question/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(disabled("Move question 2 up")).toBe(true);
    expect(disabled("Move question 1 down")).toBe(true);

    adding.release(new Response(JSON.stringify({ question: question(ID.third, "Third", 2) }), { status: 201, headers: { "content-type": "application/json" } }));
    await waitFor(() => expect(order()).toEqual(["First", "Second", "Third"]));
    expect(disabled("Move question 2 up")).toBe(false);
  });

  it("labels the public category description before staff enter any text", () => {
    render(<EngagementCategoryCreator campaignId="c1" />);
    expect(screen.getByRole("textbox", { name: /Description shown to residents/ })).toBeInTheDocument();
  });

  it("does not bring back a question whose delete landed while a move was being saved", async () => {
    // Delete has no pending state the list can see, so it can already be on
    // its way when a move starts. The move reorders the list as it is when
    // its writes land, not the list it started from.
    const deleting = held();
    const moving = held();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(deleting.response)
      .mockReturnValueOnce(moving.response)
      .mockImplementation(async () => ok());
    vi.stubGlobal("fetch", fetchMock);
    render(
      <EngagementSurveyBuilder
        canWrite
        campaignId="c1"
        categories={[]}
        answeredQuestionIds={[ID.first]}
        initialQuestions={[question(ID.first, "First", 0), question(ID.second, "Second", 1), question(ID.third, "Third", 2)]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /First/ }));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const confirmation = await screen.findByRole("alertdialog");
    expect(confirmation).toHaveTextContent("First");
    expect(confirmation).toHaveTextContent("live on the survey");
    expect(confirmation).toHaveTextContent("Archive keeps");
    expect(confirmation).toHaveTextContent("This question has answers. Deleting it stops those answers from counting in the results.");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete question" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Move question 3 up" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    deleting.release(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
    await waitFor(() => expect(order()).toEqual(["Second", "Third"]));
    moving.release(ok());

    await waitFor(() => expect(order()).toEqual(["Third", "Second"]));
  });
});

describe("a role that can only view the survey", () => {
  const CHOICE = {
    ...Q,
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    question_type: "single_choice" as const,
    prompt: "How do you usually travel here?",
    options: [{ id: "o1", question_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", label: "Bus", value: null, is_active: true, sort_order: 0, metadata_json: {} }],
  };

  afterEach(() => vi.restoreAllMocks());

  it("is shown every question and option, and no control a write route would refuse", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementSurveyBuilder canWrite={false} campaignId="c1" categories={[]} initialQuestions={[Q, CHOICE]} />);
    fireEvent.click(screen.getByRole("button", { name: /How do you usually travel here\?/ }));

    // Still readable.
    expect(screen.getByText("Bus")).toBeTruthy();
    // Nothing to press.
    for (const name of [/^Move /, /^Rename /, /^Archive/, /^Restore/, /^Delete/, "Save", "Unpublish", "Add", /add question/i]) {
      expect(screen.queryAllByRole("button", { name })).toEqual([]);
    }
    expect(screen.queryByLabelText("New option label")).toBeNull();
    expect(screen.queryByPlaceholderText("What would you like to ask?")).toBeNull();
    // The settings are shown and locked.
    expect(document.querySelector("fieldset")!.disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves an editor every control", () => {
    render(<EngagementSurveyBuilder canWrite campaignId="c1" categories={[]} initialQuestions={[Q, CHOICE]} />);
    fireEvent.click(screen.getByRole("button", { name: /How do you usually travel here\?/ }));

    for (const name of ["Move Bus up", "Rename Bus", "Archive Bus", "Delete Bus", "Save", "Add", /add question/i]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(document.querySelector("fieldset")!.disabled).toBe(false);
  });
});
