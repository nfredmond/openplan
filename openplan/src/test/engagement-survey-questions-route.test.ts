import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "SURVEY QUESTION NOT FOUND" AND "THIS QUESTION HAS NO OPTIONS" ARE BOTH FACTS
 * ABOUT AN AGENCY'S SURVEY, so only a read that succeeded may state either.
 *
 * Three reads in the survey-authoring lane used to state them from a read that
 * failed. Two loaded the question a write is about — `const { data: question } =
 * await …` binds no error, so a permission failure and an unapplied migration
 * both arrived as `null` and were answered "there is no such question in this
 * campaign", to an operator looking at the question. The third served
 * `{ options: [] }` to the survey builder, which is the same payload a question
 * that genuinely offers nothing to choose from produces — the state an operator
 * fixes by adding options, and the state a respondent would be shown.
 *
 * The fake client returns its fixture whatever the code asks for. That is
 * precisely why these paths went untested: they only exist when a NAMED read is
 * made to fail.
 */

const createClientMock = vi.fn();
const loadCampaignAccessMock = vi.fn();
const validateCampaignCategoryAccessMock = vi.fn();

const questionReadMaybeSingle = vi.fn();
const questionUpdateSingle = vi.fn();
const questionUpdateSelect = vi.fn((columns: string) => {
  void columns;
  return { single: questionUpdateSingle };
});
const questionUpdateMock = vi.fn(() => ({ eq: () => ({ eq: () => ({ select: questionUpdateSelect }) }) }));
const questionDeleteResolve = vi.fn();
const questionDeleteMock = vi.fn(() => ({ eq: () => ({ eq: questionDeleteResolve }) }));
const optionsListResolve = vi.fn();
/** What the server counts for a head request of the question's active options. */
const optionCountResolve = vi.fn();
const optionCountFilters: [string, unknown][] = [];
const optionCountChain: Record<string, unknown> & { then: PromiseLike<unknown>["then"] } = {
  eq: (column: string, value: unknown) => {
    optionCountFilters.push([column, value]);
    return optionCountChain;
  },
  then: (resolve, reject) => Promise.resolve(optionCountResolve()).then(resolve, reject),
};
/** One page of a fixture, or its error. */
async function page(resolve: () => Promise<{ data: unknown[] | null; error: unknown }>, from: number, to: number) {
  const { data, error } = await resolve();
  return { data: data?.slice(from, to + 1) ?? null, error };
}
// The list is ordered by more than one key, so the double records each key and
// answers when awaited, however many there are.
const optionsListOrderMock = vi.fn((key: string) => {
  void key;
  return optionsListChain;
});
const optionsListChain: Record<string, unknown> & { then: PromiseLike<unknown>["then"] } = {
  eq: () => optionsListChain,
  in: () => optionsListChain,
  order: optionsListOrderMock,
  range: (from: number, to: number) => page(optionsListResolve, from, to),
  then: (resolve, reject) => Promise.resolve(optionsListResolve()).then(resolve, reject),
};
const optionInsertSingle = vi.fn();
const optionInsertMock = vi.fn(() => ({ select: () => ({ single: optionInsertSingle }) }));
const optionUpdateSingle = vi.fn();
const optionUpdateMock = vi.fn((updates: Record<string, unknown>) => {
  void updates;
  return { eq: () => ({ eq: () => ({ eq: () => ({ select: () => ({ single: optionUpdateSingle }) }) }) }) };
});
const optionDeleteResolve = vi.fn();
const optionDeleteMock = vi.fn(() => ({ eq: () => ({ eq: () => ({ eq: optionDeleteResolve }) }) }));

/**
 * The condition-graph read, which is a DIFFERENT chain on the same table.
 *
 * `readSurveyConditionRefs` runs unmocked here on purpose — it is the seam under
 * test — and it terminates on `.range()`, while the question pre-read
 * terminates on `.maybeSingle()`. Giving each terminal its own vi.fn is what
 * makes "the survey definition failed" a state this harness can actually reach;
 * a client that hands back one fixture for every chain leaves the failure branch
 * unreachable and every assertion below meaningless.
 */
const conditionQuestionsResolve = vi.fn();

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

/**
 * `.eq()` CHAINS INTO ITSELF rather than being counted.
 *
 * The old shape hard-coded exactly two `.eq()` links, so adding a third — the
 * `status = published` filter that keeps drafts off the public survey — broke
 * every chain in this file and reported it as a 500. How many filters a query
 * applies is not something a double should have an opinion about; which
 * TERMINAL it ends on is, and that is what the two vi.fns below still
 * distinguish.
 */
function questionChain(): Record<string, unknown> {
  const link: Record<string, unknown> = {
    maybeSingle: questionReadMaybeSingle,
    range: (from: number, to: number) => page(conditionQuestionsResolve, from, to),
  };
  link.eq = () => link;
  link.order = () => link;
  return link;
}

const fromMock = vi.fn((table: string) => {
  if (table === "engagement_survey_questions") {
    return {
      select: () => questionChain(),
      update: questionUpdateMock,
      delete: questionDeleteMock,
    };
  }
  if (table === "engagement_survey_question_options") {
    return {
      select: (_columns: string, options?: { head?: boolean }) => (options?.head ? optionCountChain : optionsListChain),
      insert: optionInsertMock,
      update: optionUpdateMock,
      delete: optionDeleteMock,
    };
  }
  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => mockAudit,
}));
vi.mock("@/lib/engagement/api", () => ({
  loadCampaignAccess: (...args: unknown[]) => loadCampaignAccessMock(...args),
  validateCampaignCategoryAccess: (...args: unknown[]) => validateCampaignCategoryAccessMock(...args),
}));

import {
  GET as listQuestions,
  POST as createQuestion,
} from "@/app/api/engagement/campaigns/[campaignId]/survey/questions/route";
import {
  DELETE as deleteQuestion,
  PATCH as updateQuestion,
} from "@/app/api/engagement/campaigns/[campaignId]/survey/questions/[questionId]/route";
import {
  GET as listOptions,
  POST as createOption,
} from "@/app/api/engagement/campaigns/[campaignId]/survey/questions/[questionId]/options/route";
import {
  DELETE as deleteOption,
  PATCH as updateOption,
} from "@/app/api/engagement/campaigns/[campaignId]/survey/questions/[questionId]/options/[optionId]/route";

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
const QUESTION_ID = "22222222-2222-4222-8222-222222222222";
const OPTION_ID = "33333333-3333-4333-8333-333333333333";
const CATEGORY_ID = "55555555-5555-4555-8555-555555555555";
const DEPENDENT_ID = "66666666-6666-4666-8666-666666666666";

/** A second question, gated on QUESTION_ID — what archiving/deleting must refuse. */
const DEPENDENT_QUESTION = {
  id: DEPENDENT_ID,
  question_type: "free_text",
  prompt: "Tell us more about the bus",
  help_text: null,
  required: false,
  sort_order: 1,
  config_json: { visible_when: { question_id: QUESTION_ID, operator: "answered" } },
  category_id: null,
};
const SUBJECT_QUESTION = {
  id: QUESTION_ID,
  question_type: "single_choice",
  prompt: "How do you travel?",
  help_text: null,
  required: false,
  sort_order: 0,
  config_json: {},
  category_id: null,
};

const ctx = { params: Promise.resolve({ campaignId: CAMPAIGN_ID, questionId: QUESTION_ID }) };

function jsonRequest(body: unknown, method: string) {
  return new NextRequest(
    `http://localhost/api/engagement/campaigns/${CAMPAIGN_ID}/survey/questions/${QUESTION_ID}`,
    { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
  );
}

/**
 * The question handlers infer `Response | undefined`, because the helper each
 * one calls returns a union TypeScript narrows loosely — a pre-existing shape,
 * asserted
 * here rather than papered over with `!` so a handler that really did fall
 * through would fail loudly instead of throwing on `.status`.
 */
function responseOf(value: Response | undefined): Response {
  if (!value) throw new Error("the route handler returned no response");
  return value;
}

function plainRequest() {
  return new NextRequest(
    `http://localhost/api/engagement/campaigns/${CAMPAIGN_ID}/survey/questions/${QUESTION_ID}/options`
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  optionCountFilters.length = 0;
  optionCountResolve.mockResolvedValue({ count: 1, error: null });

  createClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "44444444-4444-4444-8444-444444444444" } } }) },
    from: fromMock,
  });

  loadCampaignAccessMock.mockResolvedValue({
    campaign: { id: CAMPAIGN_ID, workspace_id: "ws-1" },
    membership: { role: "editor" },
    error: null,
    allowed: true,
  });

  questionReadMaybeSingle.mockResolvedValue({
    data: { id: QUESTION_ID, question_type: "single_choice", prompt: "How do you travel?", sort_order: 0, config_json: {}, is_active: true, status: "published" },
    error: null,
  });
  questionUpdateSingle.mockResolvedValue({
    data: { id: QUESTION_ID, prompt: "How do you usually travel?" },
    error: null,
  });
  optionsListResolve.mockResolvedValue({
    data: [{ id: OPTION_ID, question_id: QUESTION_ID, label: "Bus" }],
    error: null,
  });
  optionInsertSingle.mockResolvedValue({ data: { id: OPTION_ID, label: "Bus" }, error: null });
  optionUpdateSingle.mockResolvedValue({ data: { id: OPTION_ID, label: "Bus", is_active: false }, error: null });
  optionDeleteResolve.mockResolvedValue({ error: null });
  // The survey the condition graph is decided from: this question, and nothing
  // gated on it, so the default is an archive/delete that is genuinely safe.
  conditionQuestionsResolve.mockResolvedValue({ data: [SUBJECT_QUESTION], error: null });
  questionDeleteResolve.mockResolvedValue({ error: null });
  validateCampaignCategoryAccessMock.mockResolvedValue({ category: { id: CATEGORY_ID }, error: null });
});

describe("PATCH /api/engagement/campaigns/[campaignId]/survey/questions/[questionId]", () => {
  it("updates the question when the pre-read found it", async () => {
    const response = responseOf(await updateQuestion(jsonRequest({ prompt: "How do you usually travel?" }, "PATCH"), ctx));

    expect(response.status).toBe(200);
    expect(questionUpdateMock).toHaveBeenCalled();
    // The builder replaces its copy with this row, so a draft must come back marked as one.
    expect(questionUpdateSelect.mock.calls[0][0].split(", ")).toContain("status");
  });

  it("still 404s when the read SUCCEEDED and this campaign has no such question", async () => {
    questionReadMaybeSingle.mockResolvedValue({ data: null, error: null });

    const response = responseOf(await updateQuestion(jsonRequest({ prompt: "New prompt" }, "PATCH"), ctx));

    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("Survey question not found");
  });

  it("reports a failed read instead of saying the question is not in this campaign", async () => {
    questionReadMaybeSingle.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_questions", code: "42501" },
    });

    const response = responseOf(await updateQuestion(jsonRequest({ prompt: "New prompt" }, "PATCH"), ctx));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to load survey question");
    expect(body.hint).toContain("read failure");
    expect(JSON.stringify(body)).not.toContain("not found");
    // Nothing is written on the strength of a question nobody could read.
    expect(questionUpdateMock).not.toHaveBeenCalled();
    expect(mockAudit.error).toHaveBeenCalledWith(
      "question_read_failed",
      expect.objectContaining({ questionId: QUESTION_ID })
    );
  });

  it("answers 503 when the survey tables have not been migrated on this deployment", async () => {
    questionReadMaybeSingle.mockResolvedValue({
      data: null,
      error: { message: 'relation "engagement_survey_questions" does not exist' },
    });

    const response = responseOf(await updateQuestion(jsonRequest({ prompt: "New prompt" }, "PATCH"), ctx));

    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("Survey question schema is not available yet");
  });
});

/**
 * A CATEGORY LOOKUP THAT NEVER ANSWERED MAY NOT SAY THE CATEGORY IS FOREIGN.
 *
 * `if (categoryAccess.error || !categoryAccess.category)` collapsed the two, so
 * a permission failure or an unapplied migration came back as 400 "Category does
 * not belong to this campaign" — a statement about the agency's own data, made
 * out of a query with no answer, to an operator looking at the category in the
 * dropdown they picked it from.
 */
describe("PATCH .../questions/[questionId] — tagging a question with a category", () => {
  it("still refuses a category the read looked for and did not find", async () => {
    validateCampaignCategoryAccessMock.mockResolvedValue({ category: null, error: null });

    const response = responseOf(await updateQuestion(jsonRequest({ categoryId: CATEGORY_ID }, "PATCH"), ctx));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Category does not belong to this campaign");
    expect(questionUpdateMock).not.toHaveBeenCalled();
  });

  it("reports a failed category read instead of calling the category foreign", async () => {
    validateCampaignCategoryAccessMock.mockResolvedValue({
      category: null,
      error: { message: "permission denied for table engagement_categories", code: "42501" },
    });

    const response = responseOf(await updateQuestion(jsonRequest({ categoryId: CATEGORY_ID }, "PATCH"), ctx));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to load the selected category");
    expect(body.hint).toContain("read failure");
    // The false claim is GONE, not merely accompanied by a truer one.
    expect(JSON.stringify(body)).not.toContain("does not belong");
    expect(questionUpdateMock).not.toHaveBeenCalled();
    expect(mockAudit.error).toHaveBeenCalledWith(
      "question_category_read_failed",
      expect.objectContaining({ categoryId: CATEGORY_ID })
    );
  });
});

/**
 * THE PERMISSIVE-WRITE HALF OF THIS DEFECT CLASS, and the reason it is worse
 * here than a wrong sentence.
 *
 * Archiving and deleting are both gated on "does anything depend on this
 * question", and that is decided from a read of the campaign's active survey.
 * When the read failed, the refs arrived EMPTY — indistinguishable from a survey
 * where nothing depends on it — so the gate opened and the edit went through.
 * Every question that was conditional on this one then starts appearing to every
 * respondent, and the operator is told nothing.
 */
describe("PATCH .../questions/[questionId] — archiving a question others are gated on", () => {
  const archiveRequest = () => jsonRequest({ isActive: false }, "PATCH");

  it("archives when the survey read answered and nothing depends on the question", async () => {
    const response = responseOf(await updateQuestion(archiveRequest(), ctx));

    expect(response.status).toBe(200);
    expect(questionUpdateMock).toHaveBeenCalled();
  });

  it("still refuses with 409 when the read found a real dependent", async () => {
    conditionQuestionsResolve.mockResolvedValue({ data: [SUBJECT_QUESTION, DEPENDENT_QUESTION], error: null });

    const response = responseOf(await updateQuestion(archiveRequest(), ctx));
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe("CONDITION_DEPENDENTS");
    expect(questionUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses the archive rather than reading an unreadable survey as one with no dependents", async () => {
    conditionQuestionsResolve.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_questions", code: "42501" },
    });

    const response = responseOf(await updateQuestion(archiveRequest(), ctx));
    const body = await response.json();

    // The consequence the fix exists for, asserted FIRST: nothing is archived on
    // the strength of a dependency check that never ran.
    expect(questionUpdateMock).not.toHaveBeenCalled();
    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to load this campaign's survey");
    expect(body.hint).toContain("read failure");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "question_condition_graph_read_failed",
      expect.objectContaining({ questionId: QUESTION_ID })
    );
  });

  it("answers 503 when the survey definition tables are not migrated on this deployment", async () => {
    conditionQuestionsResolve.mockResolvedValue({
      data: null,
      error: { message: 'relation "engagement_survey_questions" does not exist' },
    });

    const response = responseOf(await updateQuestion(archiveRequest(), ctx));

    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("This campaign's survey schema is not available yet");
    expect(questionUpdateMock).not.toHaveBeenCalled();
  });
});

describe("DELETE .../questions/[questionId] — the same gate, over an irreversible write", () => {
  const deleteRequest = () =>
    new NextRequest(
      `http://localhost/api/engagement/campaigns/${CAMPAIGN_ID}/survey/questions/${QUESTION_ID}`,
      { method: "DELETE" }
    );

  it("deletes when the survey read answered and nothing depends on the question", async () => {
    const response = responseOf(await deleteQuestion(deleteRequest(), ctx));

    expect(response.status).toBe(200);
    expect(questionDeleteMock).toHaveBeenCalled();
  });

  it("still refuses with 409 when the read found a real dependent", async () => {
    conditionQuestionsResolve.mockResolvedValue({ data: [SUBJECT_QUESTION, DEPENDENT_QUESTION], error: null });

    const response = responseOf(await deleteQuestion(deleteRequest(), ctx));

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("CONDITION_DEPENDENTS");
    expect(questionDeleteMock).not.toHaveBeenCalled();
  });

  it("refuses the delete rather than reading an unreadable survey as one with no dependents", async () => {
    conditionQuestionsResolve.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_questions", code: "42501" },
    });

    const response = responseOf(await deleteQuestion(deleteRequest(), ctx));
    const body = await response.json();

    // The row is gone forever if this gate opens, so this is the assertion that
    // matters: no delete was issued.
    expect(questionDeleteMock).not.toHaveBeenCalled();
    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to load this campaign's survey");
    expect(body.ok).toBeUndefined();
    expect(mockAudit.error).toHaveBeenCalledWith(
      "question_condition_graph_read_failed",
      expect.objectContaining({ questionId: QUESTION_ID })
    );
  });
});

describe("GET .../survey/questions/[questionId]/options", () => {
  it("returns the options the question offers", async () => {
    const response = await listOptions(plainRequest(), ctx);

    expect(response.status).toBe(200);
    expect((await response.json()).options).toHaveLength(1);
  });

  it("orders options by position, then by when they were added", async () => {
    // Options the builder added before it sent a position all hold 0. With one
    // order key the database may return those ties differently after any row
    // update, and the builder re-reads this list after a failed reorder.
    await listOptions(plainRequest(), ctx);

    expect(optionsListOrderMock.mock.calls.map(([key]) => key)).toEqual(["sort_order", "created_at", "id"]);
  });

  it("still answers an empty list when the question genuinely offers nothing", async () => {
    optionsListResolve.mockResolvedValue({ data: [], error: null });

    const response = await listOptions(plainRequest(), ctx);

    expect(response.status).toBe(200);
    expect((await response.json()).options).toEqual([]);
  });

  it("refuses rather than serving an empty option list it could not read", async () => {
    optionsListResolve.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_question_options", code: "42501" },
    });

    const response = await listOptions(plainRequest(), ctx);
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to load survey options");
    expect(body.hint).toContain("read failure");
    // The builder must not receive something it would render as "no options".
    expect(body.options).toBeUndefined();
    expect(mockAudit.error).toHaveBeenCalledWith(
      "options_list_failed",
      expect.objectContaining({ questionId: QUESTION_ID })
    );
  });

  it("answers 503 when the options table has not been migrated on this deployment", async () => {
    optionsListResolve.mockResolvedValue({
      data: null,
      error: { message: "could not find the table 'public.engagement_survey_question_options' in the schema cache" },
    });

    const response = await listOptions(plainRequest(), ctx);

    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("Survey options schema is not available yet");
  });
});

describe("POST .../survey/questions/[questionId]/options", () => {
  it("creates the option when the question read found it", async () => {
    const response = responseOf(await createOption(jsonRequest({ label: "Bus" }, "POST"), ctx));

    expect(response.status).toBe(201);
    expect(optionInsertMock).toHaveBeenCalled();
  });

  it("still 404s when the read SUCCEEDED and there is no such question", async () => {
    questionReadMaybeSingle.mockResolvedValue({ data: null, error: null });

    const response = responseOf(await createOption(jsonRequest({ label: "Bus" }, "POST"), ctx));

    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("Survey question not found");
  });

  it("reports a failed read instead of saying the question is not in this campaign", async () => {
    questionReadMaybeSingle.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_questions", code: "42501" },
    });

    const response = responseOf(await createOption(jsonRequest({ label: "Bus" }, "POST"), ctx));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe("Failed to load survey question");
    expect(JSON.stringify(body)).not.toContain("not found");
    expect(optionInsertMock).not.toHaveBeenCalled();
    expect(mockAudit.error).toHaveBeenCalledWith(
      "option_question_read_failed",
      expect.objectContaining({ questionId: QUESTION_ID })
    );
  });
});

/**
 * AN OPTION ANOTHER QUESTION'S RULE NAMES MAY NOT LEAVE THE SURVEY UNANNOUNCED.
 *
 * "Show this question only when the answer is Bus" stores the Bus option's id.
 * Archive or delete Bus and the public form stops offering it, the rule can
 * never match, and residents are never asked the follow-up. Neither option
 * write looked, so both went through with no word to the planner.
 */
describe("typed text that is too long is refused with the limit", () => {
  const long = "x".repeat(2001);
  const optionCtx = { params: Promise.resolve({ campaignId: CAMPAIGN_ID, questionId: QUESTION_ID, optionId: OPTION_ID }) };

  it("names the limit for an option name, added or renamed, and for a question", async () => {
    const answers = [
      [responseOf(await createOption(jsonRequest({ label: "x".repeat(501) }, "POST"), ctx)), "That option name is too long. Use 500 characters or fewer."],
      [responseOf(await updateOption(jsonRequest({ label: "x".repeat(501) }, "PATCH"), optionCtx)), "That option name is too long. Use 500 characters or fewer."],
      [responseOf(await updateQuestion(jsonRequest({ prompt: long }, "PATCH"), ctx)), "That question is too long. Use 2,000 characters or fewer."],
      [responseOf(await updateQuestion(jsonRequest({ helpText: long }, "PATCH"), ctx)), "That help text is too long. Use 2,000 characters or fewer."],
    ] as const;
    for (const [response, error] of answers) {
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe(error);
    }
    // Any other refusal keeps the route's own words.
    const other = responseOf(await updateOption(jsonRequest({ sortOrder: -1 }, "PATCH"), optionCtx));
    expect((await other.json()).error).toBe("Invalid survey option update");
  });
});

describe("options/[optionId]: an option a show-when rule names", () => {
  const optionCtx = { params: Promise.resolve({ campaignId: CAMPAIGN_ID, questionId: QUESTION_ID, optionId: OPTION_ID }) };
  const optionRequest = (method: string, body?: unknown) =>
    new NextRequest(
      `http://localhost/api/engagement/campaigns/${CAMPAIGN_ID}/survey/questions/${QUESTION_ID}/options/${OPTION_ID}`,
      body === undefined
        ? { method }
        : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    );
  /** Asked only of residents who picked the Bus option. */
  const GATED_ON_OPTION = {
    ...DEPENDENT_QUESTION,
    config_json: { visible_when: { question_id: QUESTION_ID, operator: "equals", value: OPTION_ID } },
  };
  const surveyWithRule = () => {
    conditionQuestionsResolve.mockResolvedValue({ data: [SUBJECT_QUESTION, GATED_ON_OPTION], error: null });
    // A second option, so losing Bus leaves the question answerable.
    optionsListResolve.mockResolvedValue({
      data: [
        { id: OPTION_ID, question_id: QUESTION_ID, label: "Bus" },
        { id: CATEGORY_ID, question_id: QUESTION_ID, label: "Bike" },
      ],
      error: null,
    });
  };

  it("refuses to archive it, names the question that waits on it, and writes nothing", async () => {
    surveyWithRule();

    const response = responseOf(await updateOption(optionRequest("PATCH", { isActive: false }), optionCtx));
    const body = await response.json();

    expect(optionUpdateMock).not.toHaveBeenCalled();
    expect(response.status).toBe(409);
    expect(body.code).toBe("CONDITION_DEPENDENTS");
    expect(body.dependents).toEqual([{ id: DEPENDENT_ID, prompt: "Tell us more about the bus" }]);
    expect(body.error).toContain("“Tell us more about the bus”");
    expect(body.error).toContain("then archive the option");
  });

  it("refuses to delete it the same way", async () => {
    surveyWithRule();

    const response = responseOf(await deleteOption(optionRequest("DELETE"), optionCtx));
    const body = await response.json();

    expect(optionDeleteMock).not.toHaveBeenCalled();
    expect(response.status).toBe(409);
    expect(body.code).toBe("CONDITION_DEPENDENTS");
    expect(body.error).toContain("then delete the option");
    expect(body.ok).toBeUndefined();
  });

  it("refuses to archive or delete a live question's last option", async () => {
    const archived = responseOf(await updateOption(optionRequest("PATCH", { isActive: false }), optionCtx));
    const deleted = responseOf(await deleteOption(optionRequest("DELETE"), optionCtx));

    expect(archived.status).toBe(409);
    expect(await archived.json()).toEqual({
      error: "Residents could not answer this question without this option. Add an option. You can also unpublish the question first.",
      code: "UNANSWERABLE",
    });
    expect(deleted.status).toBe(409);
    expect(optionUpdateMock).not.toHaveBeenCalled();
    expect(optionDeleteMock).not.toHaveBeenCalled();
  });

  it("archives and deletes an option no rule names", async () => {
    // A rule that only asks whether the question was answered names no option,
    // and the question keeps another option to choose.
    conditionQuestionsResolve.mockResolvedValue({ data: [SUBJECT_QUESTION, DEPENDENT_QUESTION], error: null });
    optionsListResolve.mockResolvedValue({
      data: [
        { id: OPTION_ID, question_id: QUESTION_ID, label: "Bus" },
        { id: CATEGORY_ID, question_id: QUESTION_ID, label: "Bike" },
      ],
      error: null,
    });

    const archived = responseOf(await updateOption(optionRequest("PATCH", { isActive: false }), optionCtx));
    const deleted = responseOf(await deleteOption(optionRequest("DELETE"), optionCtx));

    expect(archived.status).toBe(200);
    expect(optionUpdateMock).toHaveBeenCalledWith({ is_active: false });
    expect(deleted.status).toBe(200);
    expect(optionDeleteMock).toHaveBeenCalled();
  });

  it("archives an option when the rule names a different one", async () => {
    conditionQuestionsResolve.mockResolvedValue({ data: [SUBJECT_QUESTION, GATED_ON_OPTION], error: null });
    optionsListResolve.mockResolvedValue({
      data: [
        { id: OPTION_ID, question_id: QUESTION_ID, label: "Bus" },
        { id: CATEGORY_ID, question_id: QUESTION_ID, label: "Bike" },
      ],
      error: null,
    });
    const otherCtx = { params: Promise.resolve({ campaignId: CAMPAIGN_ID, questionId: QUESTION_ID, optionId: CATEGORY_ID }) };

    const response = responseOf(await updateOption(optionRequest("PATCH", { isActive: false }), otherCtx));

    expect(response.status).toBe(200);
    expect(optionUpdateMock).toHaveBeenCalled();
  });

  it("does not hold a rename, a move or a restore to the rule", async () => {
    surveyWithRule();

    for (const body of [{ label: "Bus or coach" }, { sortOrder: 3 }]) {
      const response = responseOf(await updateOption(optionRequest("PATCH", body), optionCtx));
      expect(response.status).toBe(200);
    }
    // Neither reads the survey: they cannot break a rule.
    expect(conditionQuestionsResolve).not.toHaveBeenCalled();
    expect(responseOf(await updateOption(optionRequest("PATCH", { isActive: true }), optionCtx)).status).toBe(200);
    expect(optionUpdateMock).toHaveBeenCalledTimes(3);
  });

  it("refuses both writes when the survey could not be read, instead of finding no rule", async () => {
    conditionQuestionsResolve.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_questions", code: "42501" },
    });

    const archived = responseOf(await updateOption(optionRequest("PATCH", { isActive: false }), optionCtx));
    const deleted = responseOf(await deleteOption(optionRequest("DELETE"), optionCtx));

    expect(optionUpdateMock).not.toHaveBeenCalled();
    expect(optionDeleteMock).not.toHaveBeenCalled();
    expect(archived.status).toBe(500);
    expect(deleted.status).toBe(500);
    expect((await archived.json()).error).toBe("Failed to load this campaign's survey");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "option_condition_graph_read_failed",
      expect.objectContaining({ optionId: OPTION_ID })
    );
  });

  it("refuses both writes when only the option list could not be read", async () => {
    // With no option ids every rule on this question would look broken already,
    // and a problem the survey already had is not held against the edit.
    surveyWithRule();
    optionsListResolve.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_survey_question_options", code: "42501" },
    });

    const archived = responseOf(await updateOption(optionRequest("PATCH", { isActive: false }), optionCtx));

    expect(optionUpdateMock).not.toHaveBeenCalled();
    expect(archived.status).toBe(500);
  });
});

/**
 * A LIVE QUESTION MAY NOT BE GIVEN SETTINGS OR CHOICES NOBODY CAN SATISFY.
 *
 * "Pick at least two" with one option left, or "rank everything" with more
 * options than the most it allows, stops every resident at a required question.
 */
describe("a question nobody could answer", () => {
  const optionCtx = { params: Promise.resolve({ campaignId: CAMPAIGN_ID, questionId: QUESTION_ID, optionId: OPTION_ID }) };
  const PICK_TWO = { ...SUBJECT_QUESTION, question_type: "multiple_choice", required: true, config_json: { min_select: 2 } };
  const RANK_ALL = { ...SUBJECT_QUESTION, question_type: "ranking", config_json: { require_full: true, max_ranked: 2 } };
  const saved = (question: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    questionReadMaybeSingle.mockResolvedValue({ data: { ...question, is_active: true, status: "published", ...extra }, error: null });
  const live = (question: Record<string, unknown>) => conditionQuestionsResolve.mockResolvedValue({ data: [question], error: null });
  const options = (count: number) => {
    optionCountResolve.mockResolvedValue({ count, error: null });
    optionsListResolve.mockResolvedValue({
      data: [OPTION_ID, CATEGORY_ID, DEPENDENT_ID].slice(0, count).map((id) => ({ id, question_id: QUESTION_ID, label: id })),
      error: null,
    });
  };
  const patch = async (body: unknown) => responseOf(await updateQuestion(jsonRequest(body, "PATCH"), ctx));

  it("is not published, and the refusal says what to change", async () => {
    saved(PICK_TWO, { status: "draft" });
    options(1);
    const response = await patch({ status: "published" });
    expect(questionUpdateMock).not.toHaveBeenCalled();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "Residents could not answer this question. Residents must pick at least 2 but can pick only 1. Add an option or lower the fewest selections.",
      code: "UNANSWERABLE",
    });
    // Counted for this question, and only what residents could pick.
    expect(optionCountFilters).toEqual([["campaign_id", CAMPAIGN_ID], ["question_id", QUESTION_ID], ["is_active", true]]);
  });

  it("is published once it has enough options", async () => {
    saved(PICK_TWO, { status: "draft" });
    options(2);
    expect((await patch({ status: "published" })).status).toBe(200);
  });

  it("is published when the same save fixes it", async () => {
    saved(PICK_TWO, { status: "draft" });
    options(1);
    expect((await patch({ status: "published", config: { min_select: 1 } })).status).toBe(200);
  });

  it("is not brought back from the archive while published", async () => {
    saved(PICK_TWO, { is_active: false });
    options(1);
    expect((await patch({ isActive: true })).status).toBe(409);
    expect(questionUpdateMock).not.toHaveBeenCalled();
  });

  it("is not made by changing a live question's settings", async () => {
    saved({ ...PICK_TWO, config_json: {} });
    options(1);
    expect((await patch({ config: { min_select: 2 } })).status).toBe(409);
    expect(questionUpdateMock).not.toHaveBeenCalled();
  });

  it("may be saved while it is a draft, unpublished or archived", async () => {
    options(1);
    saved({ ...PICK_TWO, config_json: {} }, { status: "draft" });
    expect((await patch({ config: { min_select: 2 } })).status).toBe(200);
    saved(PICK_TWO);
    expect((await patch({ status: "draft" })).status).toBe(200);
    expect((await patch({ isActive: false })).status).toBe(200);
  });

  it("may still be edited when it was live and already impossible", async () => {
    saved({ ...PICK_TWO, config_json: { min_select: 3 } });
    options(1);
    expect((await patch({ prompt: "Which two?" })).status).toBe(200);
    expect((await patch({ config: { min_select: 2 } })).status).toBe(200);
  });

  it("is not published when its options could not be counted", async () => {
    saved(PICK_TWO, { status: "draft" });
    optionCountResolve.mockResolvedValue({ count: null, error: { message: "statement timeout" } });
    const response = await patch({ status: "published" });
    expect(response.status).toBe(500);
    expect(questionUpdateMock).not.toHaveBeenCalled();
  });

  it("is not made by archiving or deleting the second of two choices", async () => {
    live(PICK_TWO);
    options(2);
    const archived = responseOf(await updateOption(jsonRequest({ isActive: false }, "PATCH"), optionCtx));
    const deleted = responseOf(await deleteOption(jsonRequest({}, "DELETE"), optionCtx));
    for (const response of [archived, deleted]) {
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body.code).toBe("UNANSWERABLE");
      expect(body.error).toContain("without this option. Residents must pick at least 2 but can pick only 1.");
    }
    expect(optionUpdateMock).not.toHaveBeenCalled();
    expect(optionDeleteMock).not.toHaveBeenCalled();
  });

  it("is not made by adding or restoring one option more than a full ranking allows", async () => {
    saved(RANK_ALL);
    live(RANK_ALL);
    options(2);
    const added = responseOf(await createOption(jsonRequest({ label: "Walk" }, "POST"), ctx));
    const restored = responseOf(
      await updateOption(jsonRequest({ isActive: true }, "PATCH"), {
        params: Promise.resolve({ campaignId: CAMPAIGN_ID, questionId: QUESTION_ID, optionId: DEPENDENT_ID }),
      })
    );
    expect(added.status).toBe(409);
    expect((await added.json()).error).toContain("Residents must rank all 3 options but can rank only 2.");
    expect(restored.status).toBe(409);
    expect(optionInsertMock).not.toHaveBeenCalled();
    expect(optionUpdateMock).not.toHaveBeenCalled();
  });

  it("does not hold a draft's options to the rule", async () => {
    // The live survey does not hold a draft, so this read has no such question.
    saved(RANK_ALL, { status: "draft" });
    conditionQuestionsResolve.mockResolvedValue({ data: [], error: null });
    expect(responseOf(await createOption(jsonRequest({ label: "Walk" }, "POST"), ctx)).status).toBe(201);
    expect(responseOf(await deleteOption(jsonRequest({}, "DELETE"), optionCtx)).status).toBe(200);
  });

  it("adds no option when the survey could not be read", async () => {
    conditionQuestionsResolve.mockResolvedValue({ data: null, error: { message: "statement timeout" } });
    expect(responseOf(await createOption(jsonRequest({ label: "Walk" }, "POST"), ctx)).status).toBe(500);
    expect(optionInsertMock).not.toHaveBeenCalled();
  });
});

describe("the question list and a new question, when the survey could not be read", () => {
  it("say so instead of answering with an empty survey", async () => {
    conditionQuestionsResolve.mockResolvedValue({ data: null, error: { message: "statement timeout" } });
    const campaignCtx = { params: Promise.resolve({ campaignId: CAMPAIGN_ID }) };
    const listed = await listQuestions(plainRequest(), campaignCtx);
    expect(listed.status).toBe(500);
    expect((await listed.json()).questions).toBeUndefined();
    const added = await createQuestion(jsonRequest({ questionType: "free_text", prompt: "Why?" }, "POST"), campaignCtx);
    expect(added.status).toBe(500);
    expect((await added.json()).error).toBe("Failed to load this campaign's survey");
  });
});
