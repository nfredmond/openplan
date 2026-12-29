import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  aggregateCampaignSurvey,
  aggregateSurveyQuestion,
  flattenSurveyAnswerForExport,
  insertSurveyResponse,
  loadApprovedSurveyAnswers,
  loadSurveyAnswersForExport,
  countSurveyResponsesAwaitingReview,
  loadSurveyResponseSessions,
  readSurveyConditionRefs,
} from "@/lib/engagement/survey-responses";

const OPTS = [
  { id: "a1", label: "Bike lane" },
  { id: "a2", label: "Bus stop" },
];

describe("aggregateSurveyQuestion — pure dispatch", () => {
  it("dispatches choice types to tallyChoice with the right shape + answeredCount", () => {
    const agg = aggregateSurveyQuestion(
      { id: "q1", question_type: "multiple_choice", prompt: "What next?", config_json: {} },
      OPTS,
      [{ answer_json: { option_ids: ["a1"] } }, { answer_json: { option_ids: ["a1", "a2"] } }]
    );
    expect(agg.questionId).toBe("q1");
    expect(agg.questionType).toBe("multiple_choice");
    expect(agg.family).toBe("choice");
    expect(agg.answeredCount).toBe(2);
    const a = agg.aggregation as { rows: { option_id: string; count: number }[] };
    expect(a.rows.find((r) => r.option_id === "a1")!.count).toBe(2);
  });

  it("reads likert scale + labels from config_json", () => {
    const agg = aggregateSurveyQuestion(
      { id: "q2", question_type: "likert", prompt: "Agree?", config_json: { scale: 5 } },
      [],
      [{ answer_json: { value: 5 } }, { answer_json: { value: 3 } }]
    );
    const a = agg.aggregation as { mean: number; distribution: Record<number, number> };
    expect(agg.family).toBe("scale");
    expect(a.mean).toBe(4);
    expect(a.distribution[5]).toBe(1);
  });

  it("reads budget total/unit from config_json and never normalizes underfilled ballots", () => {
    const agg = aggregateSurveyQuestion(
      { id: "q3", question_type: "budget_allocation", prompt: "Allocate", config_json: { total: 100, unit: "usd" } },
      OPTS,
      [{ answer_json: { allocations: [{ option_id: "a1", amount: 30 }] } }]
    );
    const a = agg.aggregation as { pool: number; unit: string; rows: { option_id: string; pctOfPool: number }[] };
    expect(a.pool).toBe(30);
    expect(a.unit).toBe("usd");
    expect(a.rows.find((r) => r.option_id === "a1")!.pctOfPool).toBe(1);
  });

  it("dispatches ranking / map_point / free_text to their aggregators", () => {
    expect(aggregateSurveyQuestion({ id: "r", question_type: "ranking", prompt: "", config_json: {} }, OPTS, [{ answer_json: { ranking: ["a1"] } }]).family).toBe("choice");
    expect(aggregateSurveyQuestion({ id: "m", question_type: "map_point", prompt: "", config_json: {} }, [], [{ answer_json: { geometry: { type: "Point", coordinates: [-121, 39] } } }]).answeredCount).toBe(1);
    const ft = aggregateSurveyQuestion({ id: "f", question_type: "free_text", prompt: "", config_json: {} }, [], [{ answer_json: { text: "hi" }, answer_text: "More trees" }]);
    expect(ft.family).toBe("text");
    expect((ft.aggregation as { sample: string[] }).sample).toEqual(["More trees"]);
  });
});

function mockInsertClient(opts: { sessionError?: { message: string } | null; answersError?: { message: string } | null }) {
  const deleted: { called: boolean; filters: [string, string][] } = { called: false, filters: [] };
  const from = (table: string) => {
    if (table === "engagement_survey_response_sessions") {
      return {
        insert: () => ({ select: () => ({ single: async () => ({ data: opts.sessionError ? null : { id: "s1" }, error: opts.sessionError ?? null }) }) }),
        delete: () => ({
          eq: (c: string, v: string) => ({
            eq: (c2: string, v2: string) => {
              deleted.called = true;
              deleted.filters.push([c, v], [c2, v2]);
              return Promise.resolve({ error: null });
            },
          }),
        }),
      };
    }
    if (table === "engagement_survey_answers") {
      return { insert: async () => ({ error: opts.answersError ?? null }) };
    }
    throw new Error(`unexpected table ${table}`);
  };
  return { supabase: { from } as unknown as SupabaseClient, deleted };
}

describe("insertSurveyResponse — transactional-ish write", () => {
  const base = {
    campaignId: "camp-1",
    submittedBy: null,
    sourceType: "public" as const,
    status: "pending" as const,
    respondentFingerprint: "fp",
    metadata: {},
    answers: [{ questionId: "q1", questionType: "free_text" as const, questionPromptSnapshot: "P", answerJson: { text: "hi" }, answerText: "hi" }],
  };

  it("returns the session id when session + answers both insert", async () => {
    const { supabase, deleted } = mockInsertClient({});
    const result = await insertSurveyResponse(supabase, base);
    expect(result).toEqual({ ok: true, sessionId: "s1" });
    expect(deleted.called).toBe(false);
  });

  it("deletes the session (campaign-scoped) when the answers insert fails", async () => {
    const { supabase, deleted } = mockInsertClient({ answersError: { message: "boom" } });
    const result = await insertSurveyResponse(supabase, base);
    expect(result.ok).toBe(false);
    expect(deleted.called).toBe(true);
    expect(deleted.filters).toEqual([["id", "s1"], ["campaign_id", "camp-1"]]);
  });

  it("fails without touching answers when the session insert fails", async () => {
    const { supabase, deleted } = mockInsertClient({ sessionError: { message: "nope" } });
    const result = await insertSurveyResponse(supabase, base);
    expect(result.ok).toBe(false);
    expect(deleted.called).toBe(false);
  });
});

/**
 * A query client whose reads can be made to FAIL BY TABLE, and which PAGES.
 *
 * Without the failure lever these tests prove nothing: a fake client hands back
 * its fixture whatever the code asked for, so the failure branch is unreachable
 * and every assertion would pass over code that never runs. Each builder is
 * thenable so it satisfies the chains the unpaged loaders terminate on
 * (`.order()`, `.limit()`, and a bare `.eq()`).
 *
 * `.range(from, to)` SERVES A SLICE, and that is not decoration. The sensitive
 * loaders page because PostgREST caps a response at `max_rows` while reporting
 * no error, so a fake that returned its whole fixture to every `.range()` call
 * would be a server with no cap — the one server on which the bug being fixed
 * cannot happen. `serverCap` models the cap itself, so a loader that stops at
 * the first page is visible here rather than only in production.
 */
function mockReadClient(
  fixtures: Record<string, { rows?: Record<string, unknown>[]; error?: { message: string } }>,
  options: {
    /** Rows the server will return at most per request, however many were asked for. */
    serverCap?: number;
    selects?: Map<string, string>;
    campaign?: string;
    /** Optional recorder: every `.range(from, to)` this client is asked for, by table. */
    ranges?: Map<string, Array<[number, number]>>;
  } = {}
) {
  const rangesByTable = options.ranges ?? new Map<string, Array<[number, number]>>();

  const from = (table: string) => {
    const fixture = fixtures[table];
    if (!fixture) throw new Error(`unexpected table ${table}`);
    const all = fixture.rows ?? [];
    const result = { data: fixture.error ? null : all, error: fixture.error ?? null };
    const builder: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
      range: (rangeFrom: number, rangeTo: number) => {
        const seen = rangesByTable.get(table) ?? [];
        seen.push([rangeFrom, rangeTo]);
        rangesByTable.set(table, seen);
        if (fixture.error) return Promise.resolve({ data: null, error: fixture.error });
        const asked = rangeTo - rangeFrom + 1;
        const allowed = Math.min(asked, options.serverCap ?? Number.POSITIVE_INFINITY);
        return Promise.resolve({ data: all.slice(rangeFrom, rangeFrom + allowed), error: null });
      },
    };
    for (const method of ["select", "eq", "order", "limit"]) builder[method] = () => builder;
    builder.select = (fields: string) => { options.selects?.set(table, fields); return builder; };
    builder.eq = (column: string, value: string) => {
      if (options.campaign && column === "campaign_id") expect(value).toBe(options.campaign);
      return builder;
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const SESSION_ROW = {
  id: "s1",
  status: "approved",
  submitted_by: null,
  source_type: "public",
  moderation_notes: null,
  created_at: "2026-03-04T10:00:00.000Z",
  updated_at: "2026-03-04T10:00:00.000Z",
};

describe("the sensitive response loaders report a failed read", () => {
  // The whole point: `result.data ?? []` said "this campaign has no responses"
  // for an outage, and every caller repeated it as fact.
  it("hands back the error, and no rows it did not read, when the session read fails", async () => {
    const supabase = mockReadClient({
      engagement_survey_response_sessions: { error: { message: "connection reset" } },
    });

    const result = await loadSurveyResponseSessions(supabase, "camp-1");

    expect(result.rows).toEqual([]);
    expect(result.error?.message).toBe("connection reset");
  });

  it("reports a null error when the session read genuinely found nothing", async () => {
    const supabase = mockReadClient({ engagement_survey_response_sessions: { rows: [] } });

    const result = await loadSurveyResponseSessions(supabase, "camp-1");

    expect(result.rows).toEqual([]);
    expect(result.error).toBeNull();
  });

  it("hands back the error when the approved-answers read fails", async () => {
    const supabase = mockReadClient({
      engagement_survey_answers: { error: { message: "statement timeout" } },
    });

    const result = await loadApprovedSurveyAnswers(supabase, "camp-1");

    expect(result.rows).toEqual([]);
    expect(result.error?.message).toBe("statement timeout");
  });
});

/**
 * A CAMPAIGN BIGGER THAN THE SERVER'S ROW CAP.
 *
 * `supabase/config.toml` sets `max_rows = 1000`, and PostgREST enforces it with
 * `error = null` — so before paging, a campaign with 2,400 responses handed back
 * 1,000 rows and every caller treated that as the whole campaign. The
 * downloadable moderation register printed "# 1000 survey responses recorded."
 * as a claim about the campaign; the answers export omitted 1,400 residents
 * while presenting as complete.
 *
 * The trigger is lower than the response count suggests, because
 * `engagement_survey_answers` holds one row per ANSWER: a ten-question survey
 * reaches the cap at about a hundred respondents.
 */
describe("the sensitive response loaders read past the server's row cap", () => {
  function sessionRows(count: number) {
    return Array.from({ length: count }, (_, index) => ({
      ...SESSION_ROW,
      id: `s${index}`,
    }));
  }

  it("returns every session when the campaign has more than the cap", async () => {
    const ranges = new Map<string, Array<[number, number]>>();
    const supabase = mockReadClient(
      { engagement_survey_response_sessions: { rows: sessionRows(2400) } },
      { serverCap: 1000, ranges }
    );

    const result = await loadSurveyResponseSessions(supabase, "camp-1");

    expect(result.error).toBeNull();
    // 2400, not 1000. The number the register prints.
    expect(result.rows).toHaveLength(2400);
    expect(result.rows[2399].id).toBe("s2399");

    // It asked more than once, and advanced by what the server actually gave.
    const asked = ranges.get("engagement_survey_response_sessions") ?? [];
    expect(asked.length).toBeGreaterThan(1);
    // Contiguous: each request starts where the previous one actually ended,
    // not where it was asked to end.
    expect(asked[1][0]).toBe(asked[0][1] + 1);
  });

  it("returns every answer for the export when the campaign has more than the cap", async () => {
    const answers = Array.from({ length: 1500 }, (_, index) => ({
      session_id: `s${index}`,
      question_id: "q1",
      question_type: "free_text",
      question_prompt_snapshot: "What next?",
      answer_json: { text: "hi" },
      answer_text: "More trees",
      created_at: "2026-03-04T10:00:00.000Z",
    }));
    const supabase = mockReadClient(
      { engagement_survey_answers: { rows: answers } },
      { serverCap: 1000 }
    );

    const result = await loadSurveyAnswersForExport(supabase, "camp-1");

    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1500);
  });

  it("returns every approved answer the aggregation counts", async () => {
    const answers = Array.from({ length: 1200 }, () => ({
      question_id: "q1",
      question_type: "free_text",
      answer_json: { text: "hi" },
      answer_text: "More trees",
    }));
    const supabase = mockReadClient(
      { engagement_survey_answers: { rows: answers } },
      { serverCap: 1000 }
    );

    const result = await loadApprovedSurveyAnswers(supabase, "camp-1");

    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1200);
  });
});

/**
 * THE ONE WHERE A DISCARDED ERROR IS A WRITE, NOT A SENTENCE.
 *
 * `readSurveyConditionRefs` is what the archive and delete handlers decide
 * dependency from. Its predecessor threw `loadSurveyDefinition`'s error away and
 * returned a bare array, so an unreadable survey and a survey with no active
 * questions produced the identical value: `[]`. `findSurveyQuestionsDependingOn`
 * then found nothing to depend on the question being removed, and the delete
 * went through — which is the read failure being answered as PERMISSION.
 */
describe("readSurveyConditionRefs — an unreadable survey is not an empty one", () => {
  const CONDITION_QUESTION = {
    id: "q1",
    question_type: "single_choice",
    prompt: "How do you travel?",
    help_text: null,
    required: false,
    sort_order: 3,
    config_json: { some: "config" },
    category_id: null,
  };

  it("returns the refs, in display order with their option ids, when both reads answered", async () => {
    const result = await readSurveyConditionRefs(
      mockReadClient({
        engagement_survey_questions: { rows: [CONDITION_QUESTION] },
        engagement_survey_question_options: {
          rows: [{ id: "o1", question_id: "q1", label: "Bus", value: null, sort_order: 0, metadata_json: {} }],
        },
      }),
      "camp-1"
    );

    expect(result.error).toBeNull();
    expect(result.refs).toEqual([
      {
        id: "q1",
        prompt: "How do you travel?",
        question_type: "single_choice",
        config: { some: "config" },
        optionIds: ["o1"],
        sortOrder: 3,
      },
    ]);
  });

  it("reports a null error when the campaign genuinely has no active questions", async () => {
    const result = await readSurveyConditionRefs(
      mockReadClient({
        engagement_survey_questions: { rows: [] },
        engagement_survey_question_options: { rows: [] },
      }),
      "camp-1"
    );

    expect(result.refs).toEqual([]);
    expect(result.error).toBeNull();
  });

  it("hands back the error when the QUESTION read fails, so no caller reads [] as 'nothing depends on this'", async () => {
    const result = await readSurveyConditionRefs(
      mockReadClient({
        engagement_survey_questions: { error: { message: "permission denied for table engagement_survey_questions" } },
        engagement_survey_question_options: { rows: [] },
      }),
      "camp-1"
    );

    expect(result.refs).toEqual([]);
    expect(result.error?.message).toBe("permission denied for table engagement_survey_questions");
  });

  /**
   * The quieter half, and the reason the seam carries the FIRST failure of the
   * two rather than only the question one: the options read failing leaves every
   * question present with an empty `optionIds`, which is not an absence of
   * refs at all — it is a survey whose conditions all appear to point at options
   * that no longer exist.
   */
  it("hands back the error when only the OPTION read fails, even though refs came back", async () => {
    const result = await readSurveyConditionRefs(
      mockReadClient({
        engagement_survey_questions: { rows: [CONDITION_QUESTION] },
        engagement_survey_question_options: { error: { message: "statement timeout" } },
      }),
      "camp-1"
    );

    expect(result.refs).toHaveLength(1);
    expect(result.refs[0].optionIds).toEqual([]);
    expect(result.error?.message).toBe("statement timeout");
  });
});

describe("aggregateCampaignSurvey — a zero is only a count when the reads succeeded", () => {
  const definitionFixtures = {
    engagement_configuration_versions: { rows: [] },
    engagement_survey_questions: {
      rows: [
        {
          id: "q1",
          question_type: "free_text",
          prompt: "What next?",
          help_text: null,
          required: false,
          sort_order: 0,
          config_json: {},
          category_id: null,
        },
      ],
    },
    engagement_survey_question_options: { rows: [] },
  };

  it("reports no error, and the real count, when every read answered", async () => {
    const result = await aggregateCampaignSurvey(
      mockReadClient({
        ...definitionFixtures,
        engagement_survey_answers: { rows: [{ question_id: "q1", question_type: "free_text", answer_json: { text: "hi" }, answer_text: "More trees" }] },
        engagement_survey_response_sessions: { rows: [SESSION_ROW] },
      }),
      "camp-1"
    );

    expect(result.error).toBeNull();
    expect(result.approvedResponseCount).toBe(1);
    expect(result.questions[0].answeredCount).toBe(1);
  });

  it("keeps old rating scales separate and refuses to interpret records without their definition", async () => {
    const result = await aggregateCampaignSurvey(mockReadClient({
      engagement_configuration_versions: { rows: [
        { id: "old", definition_json: { questions: [{id:"q",question_type:"rating",prompt:"Original ten point scale",config_json:{max:10},options:[]}] } },
        { id: "new", definition_json: { questions: [{id:"q",question_type:"rating",prompt:"Revised five point scale",config_json:{max:5},options:[]}] } },
      ] },
      engagement_survey_response_sessions: { rows: [SESSION_ROW,SESSION_ROW,SESSION_ROW] },
      engagement_survey_answers: { rows: [
        {question_id:"q",question_type:"rating",answer_json:{value:9},question_prompt_snapshot:"Original ten point scale",engagement_survey_response_sessions:{configuration_version_id:"old"}},
        {question_id:"q",question_type:"rating",answer_json:{value:3},question_prompt_snapshot:"Revised five point scale",engagement_survey_response_sessions:{configuration_version_id:"new"}},
        {question_id:"q",question_type:"rating",answer_json:{value:8},question_prompt_snapshot:"Older unknown scale"},
      ] },
    }), "camp-1");
    expect(result.error).toBeNull(); expect(result.questions).toHaveLength(3);
    expect(result.questions.find(q=>q.configurationVersionId==="old")?.aggregation).toMatchObject({mean:9});
    expect(result.questions.find(q=>q.configurationVersionId==="new")?.aggregation).toMatchObject({mean:3});
    expect(result.questions.find(q=>q.configurationVersionId===null)).toMatchObject({answeredCount:1,interpretationUnavailable:true,aggregation:null});
  });

  describe("one question is one result card until the question itself changes", () => {
    const bus = { id: "o-bus", label: "Bus", sort_order: 0 };
    const bike = { id: "o-bike", label: "Bike", sort_order: 1 };
    const travel = (over: Record<string, unknown> = {}) => ({
      id: "q", question_type: "single_choice", prompt: "How do you travel?", config_json: { allow_other: false }, sort_order: 0, options: [bus, bike], ...over,
    });
    const version = (id: string, created_at: string, questions: unknown[]) => ({ id, created_at, definition_json: { campaign: { title: id }, questions } });
    const pick = (optionId: string, versionId: string) => ({
      question_id: "q", question_type: "single_choice", answer_json: { option_id: optionId }, question_prompt_snapshot: "How do you travel?",
      engagement_survey_response_sessions: { configuration_version_id: versionId },
    });
    const run = (versions: unknown[], answers: unknown[], current?: string | null) =>
      aggregateCampaignSurvey(mockReadClient({
        engagement_configuration_versions: { rows: versions as Record<string, unknown>[] },
        engagement_survey_response_sessions: { rows: answers.map(() => SESSION_ROW) },
        engagement_survey_answers: { rows: answers as Record<string, unknown>[] },
      }), "camp-1", current);

    it("combines answers given before and after a change that left the question alone", async () => {
      // The saved definition is campaign-wide, so a new closing date, a
      // translation or a reorder starts a new one. The question a resident
      // answered is the same, and so is its card.
      const result = await run([
        version("v1", "2026-11-01T00:00:00Z", [travel()]),
        version("v2", "2026-11-02T00:00:00Z", [travel({ sort_order: 3, config_json: { allow_other: false }, options: [{ ...bike, sort_order: 0 }, { ...bus, sort_order: 1 }] })]),
      ], [pick("o-bus", "v1"), pick("o-bus", "v2"), pick("o-bike", "v2")]);

      expect(result.questions).toHaveLength(1);
      expect(result.questions[0]).toMatchObject({ answeredCount: 3, configurationVersionId: "v2" });
      // Choices are listed in the order of the newest saved copy.
      expect((result.questions[0].aggregation as { rows: { label: string; count: number }[] }).rows).toMatchObject([
        { label: "Bike", count: 1 }, { label: "Bus", count: 2 },
      ]);
    });

    it.each([
      ["wording", { prompt: "How do you get here?" }],
      ["settings", { config_json: { allow_other: true } }],
      ["a choice's label", { options: [{ ...bus, label: "Bus or train" }, bike] }],
      ["the choices offered", { options: [bus] }],
    ])("keeps answers apart when %s changed", async (_what, change) => {
      const result = await run([
        version("v1", "2026-11-01T00:00:00Z", [travel()]),
        version("v2", "2026-11-02T00:00:00Z", [travel(change)]),
      ], [pick("o-bus", "v1"), pick("o-bus", "v2")]);

      expect(result.questions.map((q) => q.answeredCount)).toEqual([1, 1]);
    });

    it("says which card is the question as asked today, and lists it first", async () => {
      const other = { id: "q0", question_type: "free_text", prompt: "Anything else?", config_json: {}, sort_order: 0, options: [] };
      const gone = { id: "q9", question_type: "free_text", prompt: "Dropped question", config_json: {}, sort_order: 9, options: [] };
      const text = (questionId: string, versionId: string) => ({
        question_id: questionId, question_type: "free_text", answer_json: { text: "x" }, answer_text: "x",
        engagement_survey_response_sessions: { configuration_version_id: versionId },
      });
      const result = await run([
        version("v1", "2026-11-01T00:00:00Z", [travel({ prompt: "How do you get here?" }), gone]),
        version("v2", "2026-11-02T00:00:00Z", [other, travel()]),
      ], [text("q9", "v1"), pick("o-bus", "v1"), pick("o-bus", "v2"), text("q0", "v2")], "v2");

      expect(result.questions.map((q) => [q.prompt, q.asked])).toEqual([
        ["Anything else?", "now"],
        ["How do you travel?", "now"],
        ["How do you get here?", "changed"],
        ["Dropped question", "removed"],
      ]);
    });

    it("claims nothing about which card is current when it was not told", async () => {
      const result = await run([version("v1", "2026-11-01T00:00:00Z", [travel()])], [pick("o-bus", "v1")]);

      expect(result.questions[0].asked).toBeUndefined();
    });
  });

  it("surfaces a failed SESSION read behind the zero it would otherwise report", async () => {
    const result = await aggregateCampaignSurvey(
      mockReadClient({
        ...definitionFixtures,
        engagement_survey_answers: { rows: [] },
        engagement_survey_response_sessions: { error: { message: "connection reset" } },
      }),
      "camp-1"
    );

    expect(result.approvedResponseCount).toBe(0);
    expect(result.error?.message).toBe("connection reset");
  });

  it("surfaces a failed ANSWERS read, which would otherwise read as an unanswered question", async () => {
    const result = await aggregateCampaignSurvey(
      mockReadClient({
        ...definitionFixtures,
        engagement_survey_answers: { error: { message: "statement timeout" } },
        engagement_survey_response_sessions: { rows: [SESSION_ROW] },
      }),
      "camp-1"
    );

    expect(result.questions).toEqual([]);
    expect(result.error?.message).toBe("statement timeout");
  });

  it("surfaces a failed DEFINITION read, which would otherwise read as 'no survey'", async () => {
    const result = await aggregateCampaignSurvey(
      mockReadClient({
        engagement_configuration_versions: { error: { message: "permission denied for relation" } },
        engagement_survey_question_options: { rows: [] },
        engagement_survey_answers: { rows: [] },
        engagement_survey_response_sessions: { rows: [] },
      }),
      "camp-1"
    );

    expect(result.questions).toEqual([]);
    expect(result.error?.message).toBe("permission denied for relation");
  });
});

describe("flattenSurveyAnswerForExport — the edges the route test's fixtures do not walk", () => {
  const labels = new Map([
    ["a1", "Bike lane"],
    ["a2", "Bus stop"],
  ]);

  it("falls back honestly when an answer's option no longer exists anywhere", () => {
    const flat = flattenSurveyAnswerForExport(
      // answer_text null too: the submit-time label projection is also gone.
      { question_type: "single_choice", answer_json: { option_id: "gone" }, answer_text: null },
      labels
    );
    expect(flat.text).toBe("(removed option)");
    expect(flat.value).toEqual({ option_label: "(removed option)" });
  });

  it("prefers the submit-time label snapshot over a re-resolved label for the CSV text", () => {
    const flat = flattenSurveyAnswerForExport(
      { question_type: "single_choice", answer_json: { option_id: "a1" }, answer_text: "Protected bike lane" },
      labels
    );
    // The respondent chose "Protected bike lane"; the option has since been
    // relabelled "Bike lane". The text keeps what they saw; the structured
    // value re-resolves for machine readers.
    expect(flat.text).toBe("Protected bike lane");
    expect(flat.value).toEqual({ option_label: "Bike lane" });
  });

  it("derives lon/lat for a map point even when a note exists", () => {
    const flat = flattenSurveyAnswerForExport(
      {
        question_type: "map_point",
        answer_json: { geometry: { type: "Point", coordinates: [12.34567, -5.67891] }, note: "Here" },
        answer_text: "Here",
      },
      labels
    );
    expect(flat.text).toBe("12.34567,-5.67891 (Here)");
    expect(flat.value).toEqual({ longitude: 12.34567, latitude: -5.67891, note: "Here" });
  });

  it("does not invent coordinates for unreadable geometry", () => {
    const flat = flattenSurveyAnswerForExport(
      { question_type: "map_point", answer_json: { geometry: { type: "Nonsense" } }, answer_text: null },
      labels
    );
    expect(flat.text).toBe("(unreadable geometry)");
    expect(flat.value).toEqual({});
  });

  it("emits a count and names for files — never sizes, mimes or storage paths", () => {
    const flat = flattenSurveyAnswerForExport(
      {
        question_type: "file_upload",
        answer_json: { files: [{ path: "up/x/a.jpg", mime: "image/jpeg", size: 999 }] },
        answer_text: "a.jpg",
      },
      labels
    );
    expect(flat.text).toBe("1 file: a.jpg");
    expect(flat.value).toEqual({ file_count: 1, file_names: ["a.jpg"] });
    expect(JSON.stringify(flat)).not.toContain("999");
    expect(JSON.stringify(flat)).not.toContain("up/x");
  });

  it("survives malformed answer_json without throwing", () => {
    const flat = flattenSurveyAnswerForExport(
      { question_type: "budget_allocation", answer_json: "not-an-object", answer_text: null },
      labels
    );
    expect(flat.text).toBe("");
    expect(flat.value).toEqual({ allocations: [] });
  });
});

/**
 * WHAT WAITS FOR A STAFF DECISION. The campaign page shows this count in its
 * review queue and where survey results would be. The fake applies the filters
 * it is given, because the status filter is the whole of what is being counted.
 */
describe("counting survey responses that wait for review", () => {
  function filteringClient(rows: Array<{ id: string; campaign_id: string; status: string }>, error?: { message: string }) {
    const from = () => {
      const filters: Array<[string, unknown]> = [];
      const matching = () => rows.filter((row) => filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value));
      const builder: Record<string, unknown> = {
        select: () => builder,
        order: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        range: (rangeFrom: number, rangeTo: number) =>
          Promise.resolve(error ? { data: null, error } : { data: matching().slice(rangeFrom, rangeTo + 1), error: null }),
      };
      return builder;
    };
    return { from } as unknown as SupabaseClient;
  }

  const row = (id: string, status: string, campaign_id = "camp-1") => ({ id, status, campaign_id });

  it("counts pending and flagged responses of this campaign, and nothing else", async () => {
    const supabase = filteringClient([
      row("a", "pending"),
      row("b", "pending"),
      row("c", "flagged"),
      row("d", "approved"),
      row("e", "rejected"),
      row("f", "pending", "camp-2"),
    ]);

    expect(await countSurveyResponsesAwaitingReview(supabase, "camp-1")).toEqual({ pending: 2, flagged: 1, error: null });
  });

  it("hands back the error and no count when the read fails", async () => {
    const supabase = filteringClient([row("a", "pending")], { message: "statement timeout" });

    const result = await countSurveyResponsesAwaitingReview(supabase, "camp-1");

    expect(result.error?.message).toBe("statement timeout");
    expect(result.pending + result.flagged).toBe(0);
  });
});

describe("private survey comparisons", () => {
  const choice = (id: string, label: string) => ({
    id, question_type: "single_choice", prompt: id, config_json: {},
    options: [{ id: "a", label }, { id: "b", label: "Second" }],
  });
  const version = (id = "saved", end: string | null = "2021-01-01T00:00:00Z") => ({
    id, definition_json: { campaign: { participation_ends_at: end },
      questions: [choice("Travel", id === "saved" ? "Bus" : "Train"), choice("Priority", "Shelters")] },
  });
  const selects = new Map<string, string>();
  const run = (counts: number[], options: {
    versions?: ReturnType<typeof version>[]; reverse?: boolean; changed?: boolean; waiting?: boolean;
    duplicate?: boolean; unread?: boolean; redacted?: boolean; moved?: boolean;
  } = {}) => {
    const versions = options.versions ?? [version()];
    const sessions = versions.flatMap(v => counts.flatMap((n, i) => Array.from({ length: n }, (_, j) => ({
      id: `secret-${v.id}-${i}-${j}`, configuration_version_id: v.id, updated_at: "2020-12-30T00:00:00Z",
      status: options.waiting && !i && !j ? "pending" : "approved",
      engagement_survey_review_history: [{ count: options.changed && !i && !j ? 2 : 1 }],
      pair: ["aa", "ab", "ba", "bb", "a-", "-a", "--"][i],
    }))));
    const answers = sessions.flatMap<Record<string, unknown>>(s => s.pair === "--" ? [{
      session_id: s.id, question_id: "other", question_type: "rating", answer_json: { value: 3 }, answer_text: "3",
      engagement_survey_response_sessions: { configuration_version_id: s.configuration_version_id, updated_at: s.updated_at },
    }] : [...s.pair].flatMap((id, i) => id === "-" ? [] : [{
      session_id: s.id, question_id: i ? "Priority" : "Travel", question_type: "single_choice",
      answer_json: { option_id: id }, answer_text: "private text", engagement_survey_response_sessions: { configuration_version_id: s.configuration_version_id, updated_at: s.updated_at },
    }]));
    if (options.duplicate) answers.push(answers[0]);
    if (options.redacted) answers[0].answer_json = { reviewed_redaction: "private text" };
    if (options.moved) sessions[0].updated_at = "2020-12-31T00:00:00Z";
    return aggregateCampaignSurvey(mockReadClient({
      engagement_configuration_versions: { rows: versions },
      engagement_survey_response_sessions: { rows: sessions },
      engagement_survey_answers: options.unread ? { error: { message: "unavailable" } } : { rows: options.reverse ? answers.reverse() : answers },
    }, { serverCap: 97, selects, campaign: "only-here" }), "only-here");
  };

  it("counts sessions once, including branches, across short pages and separate saved choices", async () => {
    const counts = [500, 250, 200, 100, 10, 10, 10];
    const versions = [version(), version("changed")];
    const out = await run(counts, { versions });
    expect(out.comparison?.tables).toHaveLength(2);
    expect(out.comparison?.tables.map(t => t.rows[0].label).sort()).toEqual(["Bus", "Train"]);
    expect(out.comparison?.tables[0]).toMatchObject({ joint: 1050, skipped: 30, rows: [
      { counts: [500, 250], total: 750 }, { counts: [200, 100], total: 300 },
    ] });
    expect(JSON.stringify(out.comparison)).not.toMatch(/secret-|private text/);
    expect(selects.get("engagement_survey_answers")).toContain("session_id");
    expect(selects.get("engagement_survey_response_sessions")).toContain("configuration_version_id");
    expect(selects.get("engagement_survey_response_sessions")).toContain("engagement_survey_review_history(count)");
    expect((await run(counts, { versions, reverse: true })).comparison).toEqual(out.comparison);
  });

  it.each([[100, 13, 9, 30], [20, 20, 20, 20, 1, 15], [10, 10, 10, 10, 10, 10, 1]])("withholds all margins and the table for a small group, starting with %i", async (...counts) => {
    for (const reverse of [true, false]) {
      const out = await run(counts, { reverse });
      expect(out.questions.filter(q => q.questionType === "single_choice")).toEqual([]);
      expect(out.comparison).toEqual({ tables: [], state: "withheld" });
    }
  });

  it("cannot be differenced across approvals, changes or an open intake", async () => {
    for (const options of [{ waiting: true }, { changed: true }, { duplicate: true }, { redacted: true }, { moved: true }, { versions: [version("saved", null)] }, { versions: [version("saved", "2999-01-01T00:00:00Z")] }]) {
      expect((await run([10, 10, 10, 10], options)).comparison?.tables).toEqual([]);
    }
    const failed = await run([10, 10, 10, 10], { unread: true });
    expect(failed.error?.message).toBe("unavailable");
    expect(failed.comparison).toBeUndefined();
  });
});
