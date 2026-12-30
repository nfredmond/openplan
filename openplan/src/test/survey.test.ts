import { describe, expect, it } from "vitest";
import {
  surveyQuestionProblem,
  validateSurveyAnswer,
  validateSurveyConfig,
  tallyChoice,
  summarizeLikert,
  summarizeRating,
  summarizeRanking,
  summarizeBudget,
  summarizeMapPoints,
  summarizeFreeText,
  SURVEY_SMALL_SAMPLE_N,
  SURVEY_QUESTION_TYPES,
  SURVEY_QUESTION_TYPES_LIST,
  type SurveyQuestionType,
  type SurveyQuestionContext,
} from "@/lib/engagement/survey";

type Opt = { id: string; label: string };
function ctx(
  type: SurveyQuestionType,
  opts: { required?: boolean; config?: unknown; options?: Opt[] } = {}
): SurveyQuestionContext {
  const options = opts.options ?? [];
  return {
    id: "q1",
    question_type: type,
    required: opts.required ?? false,
    config: opts.config ?? {},
    optionIds: options.map((o) => o.id),
    optionLabelById: new Map(options.map((o) => [o.id, o.label])),
  };
}
const OPTS: Opt[] = [
  { id: "a1", label: "Bike lane" },
  { id: "a2", label: "Bus stop" },
  { id: "a3", label: "Crosswalk" },
];
function ok(r: ReturnType<typeof validateSurveyAnswer>) {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`);
  return r;
}
function code(r: ReturnType<typeof validateSurveyAnswer>) {
  return r.ok ? "OK" : r.code;
}

describe("validateSurveyAnswer — emptiness / required", () => {
  it("empty + required → REQUIRED_EMPTY for every type", () => {
    for (const t of SURVEY_QUESTION_TYPES_LIST) {
      expect(code(validateSurveyAnswer(ctx(t, { required: true, config: t === "budget_allocation" ? { total: 100 } : {}, options: OPTS }), null))).toBe("REQUIRED_EMPTY");
    }
  });
  it("empty + optional → isEmpty with no row (answer null)", () => {
    const r = ok(validateSurveyAnswer(ctx("free_text"), null));
    expect(r.isEmpty).toBe(true);
    expect(r.answer).toBeNull();
    expect(r.answerText).toBeNull();
  });
  it("whitespace-only free text is empty", () => {
    const r = ok(validateSurveyAnswer(ctx("free_text"), { text: "   \n  " }));
    expect(r.isEmpty).toBe(true);
  });
  it("all-zero budget is empty", () => {
    const r = ok(validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100 }, options: OPTS }), { allocations: [{ option_id: "a1", amount: 0 }] }));
    expect(r.isEmpty).toBe(true);
  });
});

describe("validateSurveyAnswer — single/multiple choice", () => {
  it("valid single choice → label as answerText", () => {
    const r = ok(validateSurveyAnswer(ctx("single_choice", { options: OPTS }), { option_id: "a2" }));
    expect(r.answerText).toBe("Bus stop");
  });
  it("unknown option → UNKNOWN_OPTION", () => {
    expect(code(validateSurveyAnswer(ctx("single_choice", { options: OPTS }), { option_id: "zzz" }))).toBe("UNKNOWN_OPTION");
  });
  it("other_text without allow_other → OTHER_TEXT_MISSING", () => {
    expect(code(validateSurveyAnswer(ctx("single_choice", { options: OPTS }), { option_id: "a1", other_text: "Bench" }))).toBe("OTHER_TEXT_MISSING");
  });
  it("other_text with allow_other → ok, other text wins, option_id dropped (no double-count)", () => {
    const r = ok(validateSurveyAnswer(ctx("single_choice", { config: { allow_other: true }, options: OPTS }), { option_id: "a1", other_text: "Bench" }));
    expect(r.answerText).toBe("Bench");
    // The unvalidated option_id must NOT be stored, or tallyChoice would count it.
    expect((r.answer as Record<string, unknown>).option_id).toBeUndefined();
    expect((r.answer as Record<string, unknown>).other_text).toBe("Bench");
    const agg = tallyChoice([{ answer_json: r.answer }], OPTS);
    expect(agg.rows.every((row) => row.count === 0)).toBe(true);
    expect(agg.otherTexts).toEqual(["Bench"]);
  });
  it("multiple choice dedupe + join labels", () => {
    const r = ok(validateSurveyAnswer(ctx("multiple_choice", { options: OPTS }), { option_ids: ["a1", "a3"] }));
    expect(r.answerText).toBe("Bike lane; Crosswalk");
  });
  it("duplicate options → DUPLICATE_OPTION", () => {
    expect(code(validateSurveyAnswer(ctx("multiple_choice", { options: OPTS }), { option_ids: ["a1", "a1"] }))).toBe("DUPLICATE_OPTION");
  });
  it("min/max select enforced (count includes other_text)", () => {
    expect(code(validateSurveyAnswer(ctx("multiple_choice", { config: { max_select: 1 }, options: OPTS }), { option_ids: ["a1", "a2"] }))).toBe("SELECT_COUNT_OUT_OF_RANGE");
    expect(code(validateSurveyAnswer(ctx("multiple_choice", { config: { min_select: 2 }, options: OPTS }), { option_ids: ["a1"] }))).toBe("SELECT_COUNT_OUT_OF_RANGE");
  });
});

describe("validateSurveyAnswer — likert / rating", () => {
  it("likert in range maps to label", () => {
    const r = ok(validateSurveyAnswer(ctx("likert", { config: { scale: 5, labels: ["Awful", "Bad", "Ok", "Good", "Great"] } }), { value: 4 }));
    expect(r.answerText).toBe("Good");
  });
  it("likert out of range → VALUE_OUT_OF_RANGE", () => {
    expect(code(validateSurveyAnswer(ctx("likert", { config: { scale: 5 } }), { value: 6 }))).toBe("VALUE_OUT_OF_RANGE");
    expect(code(validateSurveyAnswer(ctx("likert", { config: { scale: 5 } }), { value: 3.5 }))).toBe("VALUE_OUT_OF_RANGE");
  });
  it("rating rejects half step unless allow_half", () => {
    expect(code(validateSurveyAnswer(ctx("rating", { config: { max: 5 } }), { value: 3.5 }))).toBe("VALUE_OUT_OF_RANGE");
    expect(code(validateSurveyAnswer(ctx("rating", { config: { max: 5, allow_half: true } }), { value: 3.5 }))).toBe("OK");
    expect(code(validateSurveyAnswer(ctx("rating", { config: { max: 5, allow_half: true } }), { value: 3.25 }))).toBe("VALUE_OUT_OF_RANGE");
  });
});

describe("validateSurveyAnswer — ranking", () => {
  it("valid ranking → labels joined with >", () => {
    const r = ok(validateSurveyAnswer(ctx("ranking", { options: OPTS }), { ranking: ["a2", "a1"] }));
    expect(r.answerText).toBe("Bus stop > Bike lane");
  });
  it("require_full incomplete → RANKING_INCOMPLETE", () => {
    expect(code(validateSurveyAnswer(ctx("ranking", { config: { require_full: true }, options: OPTS }), { ranking: ["a1"] }))).toBe("RANKING_INCOMPLETE");
  });
  it("duplicate rank → DUPLICATE_OPTION", () => {
    expect(code(validateSurveyAnswer(ctx("ranking", { options: OPTS }), { ranking: ["a1", "a1"] }))).toBe("DUPLICATE_OPTION");
  });
  it("over max_ranked → RANKING_TOO_MANY (distinct from the too-few code)", () => {
    expect(code(validateSurveyAnswer(ctx("ranking", { config: { max_ranked: 2 }, options: OPTS }), { ranking: ["a1", "a2", "a3"] }))).toBe("RANKING_TOO_MANY");
  });
});

describe("validateSurveyAnswer — map_point", () => {
  const point = { type: "Point", coordinates: [-121.0, 39.2] };
  it("valid point → lng,lat answerText when no note", () => {
    const r = ok(validateSurveyAnswer(ctx("map_point", { config: { geometry_types: ["Point"] } }), { geometry: point }));
    expect(r.answerText).toContain("-121.00000");
  });
  it("note wins over coordinates", () => {
    const r = ok(validateSurveyAnswer(ctx("map_point"), { geometry: point, note: "Dangerous corner" }));
    expect(r.answerText).toBe("Dangerous corner");
  });
  it("keeps a place described in words when nothing was drawn, and counts it as an answer", () => {
    const r = ok(validateSurveyAnswer(ctx("map_point", { required: true }), { note: "  Main Street at the school " }));
    expect(r).toMatchObject({ isEmpty: false, answer: { note: "Main Street at the school" }, answerText: "Main Street at the school" });
    expect(code(validateSurveyAnswer(ctx("map_point", { required: true }), { note: "  " }))).toBe("REQUIRED_EMPTY");
  });
  it("invalid geometry → GEOMETRY_INVALID", () => {
    expect(code(validateSurveyAnswer(ctx("map_point"), { geometry: { type: "Point", coordinates: [999, 999] } }))).toBe("GEOMETRY_INVALID");
  });
  it("disallowed type → GEOMETRY_TYPE_NOT_ALLOWED", () => {
    const line = { type: "LineString", coordinates: [[-121, 39], [-121.1, 39.1]] };
    expect(code(validateSurveyAnswer(ctx("map_point", { config: { geometry_types: ["Point"] } }), { geometry: line }))).toBe("GEOMETRY_TYPE_NOT_ALLOWED");
    expect(validateSurveyAnswer(ctx("map_point", { config: { geometry_types: ["Point", "Polygon"] } }), { geometry: line })).toMatchObject({ message: "Mark a point or an area." });
  });
});

describe("validateSurveyAnswer — budget", () => {
  it("valid allocation → nonzero lines in answerText", () => {
    const r = ok(validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100 }, options: OPTS }), { allocations: [{ option_id: "a1", amount: 60 }, { option_id: "a2", amount: 0 }, { option_id: "a3", amount: 40 }] }));
    expect(r.answerText).toBe("Bike lane: $60; Crosswalk: $40");
    expect(r.answer).toEqual({ allocations: [{ option_id: "a1", amount: 60 }, { option_id: "a3", amount: 40 }] });
  });
  it("records cents for the staff card and export without making points into dollars", () => {
    const answer = (unit: string) => ok(validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100, unit }, options: OPTS }), {
      allocations: [{ option_id: "a1", amount: 33.5 }, { option_id: "a3", amount: 66.5 }],
    }));
    expect(answer("usd").answerText).toBe("Bike lane: $33.50; Crosswalk: $66.50");
    expect(answer("points").answerText).toBe("Bike lane: 33.5; Crosswalk: 66.5");
  });
  it("over budget → BUDGET_OVER", () => {
    expect(code(validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100 }, options: OPTS }), { allocations: [{ option_id: "a1", amount: 101 }] }))).toBe("BUDGET_OVER");
  });
  it("must_allocate_all under → BUDGET_UNDER", () => {
    expect(code(validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100, must_allocate_all: true }, options: OPTS }), { allocations: [{ option_id: "a1", amount: 50 }] }))).toBe("BUDGET_UNDER");
  });
  it("states every budget refusal in the question's own unit", () => {
    const said = (config: Record<string, unknown>, amount: number) => {
      const result = validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100, ...config }, options: OPTS }), { allocations: [{ option_id: "a1", amount }] });
      return result.ok ? null : result.message;
    };
    expect(said({}, 120)).toBe("$120 is $20 more than the total of $100.");
    expect(said({}, 200.5)).toBe("$200.50 is $100.50 more than the total of $100.");
    expect(said({ unit: "percent" }, 101)).toBe("101% is 1% more than the total of 100%.");
    expect(said({ unit: "points" }, 101)).toBe("101 points is 1 point more than the total of 100 points.");
    expect(said({ must_allocate_all: true }, 50)).toBe("Allocate the full $100.");
    expect(said({ per_option_max: 40 }, 50)).toBe("Each allocation must be at most $40.");
    expect(said({ per_option_min: 10, unit: "points" }, 5)).toBe("Each allocation must be at least 10 points.");
  });
  it("tolerance: sum just over by epsilon is accepted", () => {
    expect(code(validateSurveyAnswer(ctx("budget_allocation", { config: { total: 100 }, options: OPTS }), { allocations: [{ option_id: "a1", amount: 100.0000001 }] }))).toBe("OK");
  });
});

describe("validateSurveyAnswer — free text / file", () => {
  it("too long → TEXT_TOO_LONG", () => {
    expect(code(validateSurveyAnswer(ctx("free_text", { config: { max_length: 5 } }), { text: "way too long" }))).toBe("TEXT_TOO_LONG");
  });
  it("too short → TEXT_TOO_SHORT", () => {
    expect(code(validateSurveyAnswer(ctx("free_text", { config: { min_length: 10 } }), { text: "short" }))).toBe("TEXT_TOO_SHORT");
  });
  it("file too many / too large / bad mime", () => {
    const f = (over = {}) => ({ path: "c/x.jpg", mime: "image/jpeg", size: 1000, ...over });
    expect(code(validateSurveyAnswer(ctx("file_upload", { config: { max_files: 1 } }), { files: [f(), f()] }))).toBe("TOO_MANY_FILES");
    expect(code(validateSurveyAnswer(ctx("file_upload", { config: { max_size_bytes: 500 } }), { files: [f()] }))).toBe("FILE_TOO_LARGE");
    expect(code(validateSurveyAnswer(ctx("file_upload"), { files: [f({ mime: "application/pdf" })] }))).toBe("UNSUPPORTED_MIME");
  });
});

describe("validateSurveyConfig", () => {
  it("accepts a valid likert config, rejects mismatched labels", () => {
    expect(validateSurveyConfig("likert", { scale: 5 }).ok).toBe(true);
    expect(validateSurveyConfig("likert", { scale: 5, labels: ["a", "b"] }).ok).toBe(false);
  });
  it("budget requires a positive total", () => {
    expect(validateSurveyConfig("budget_allocation", {}).ok).toBe(false);
    expect(validateSurveyConfig("budget_allocation", { total: 100 }).ok).toBe(true);
  });
  it("rejects unknown config keys (strict)", () => {
    expect(validateSurveyConfig("free_text", { bogus: true }).ok).toBe(false);
  });
  it("refuses in words a planner can act on, never the schema's own", () => {
    const said = (type: SurveyQuestionType, config: unknown) => {
      const result = validateSurveyConfig(type, config);
      return result.ok ? null : result.message;
    };
    expect(said("budget_allocation", {})).toBe("Enter a total budget above zero.");
    expect(said("budget_allocation", { total: 0 })).toBe("Enter a total budget above zero.");
    expect(said("rating", { max: 40 })).toBe("Enter a top rating from 2 to 10.");
    expect(said("multiple_choice", { min_select: 3, max_select: 1 })).toBe("The fewest selections cannot be more than the most.");
    expect(said("likert", { scale: 5, labels: ["a", "b"] })).toBe("Give one label for each point on the scale, or none.");
    expect(said("free_text", { bogus: true })).toBe("Check this question's settings, then save again.");

    const wrong = { total: "x", max: "x", scale: 9, max_select: -1, min_select: 1.5, max_ranked: 0, max_length: 0, min_length: -1, max_files: 99, geometry_types: [], visible_when: { question_id: "x" } };
    for (const type of SURVEY_QUESTION_TYPES_LIST) {
      for (const [key, value] of Object.entries(wrong)) {
        const message = said(type, { [key]: value });
        expect(message, `${type} ${key}`).toMatch(/^[A-Z][^_]*\.$/);
        expect(message, `${type} ${key}`).not.toMatch(/expected|received|invalid|unrecognized|too (big|small)/i);
      }
    }
  });
});

describe("aggregation helpers — n = answered count, lowN label", () => {
  it("tallyChoice includes unpicked options at 0 and collects other_text", () => {
    const answers = [
      { answer_json: { option_ids: ["a1", "a2"] } },
      { answer_json: { option_ids: ["a1"], other_text: "Bench" } },
    ];
    const agg = tallyChoice(answers, OPTS);
    expect(agg.n).toBe(2);
    expect(agg.lowN).toBe(true);
    expect(agg.rows.find((r) => r.option_id === "a1")!.count).toBe(2);
    expect(agg.rows.find((r) => r.option_id === "a3")!.count).toBe(0);
    expect(agg.rows.find((r) => r.option_id === "a1")!.pct).toBe(1);
    expect(agg.otherTexts).toEqual(["Bench"]);
  });
  it("likert mean + distribution + topBox", () => {
    const answers = [1, 5, 5, 3].map((value) => ({ answer_json: { value } }));
    const agg = summarizeLikert(answers, { scale: 5 });
    expect(agg.n).toBe(4);
    expect(agg.mean).toBe(3.5);
    expect(agg.distribution[5]).toBe(2);
    expect(agg.topBoxPct).toBe(0.5);
    expect(agg.labels).toBeNull();
  });
  it("likert passes on the point names staff typed, and only a full set", () => {
    const answers = [{ answer_json: { value: 2 } }];
    const names = ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"];
    expect(summarizeLikert(answers, { scale: 5, labels: names }).labels).toEqual(names);
    // Three names against five points would name the wrong points.
    expect(summarizeLikert(answers, { scale: 5, labels: names.slice(0, 3) }).labels).toBeNull();
  });
  it("rating min/max/mean", () => {
    const agg = summarizeRating([{ answer_json: { value: 2 } }, { answer_json: { value: 4 } }], { max: 5 });
    expect(agg.mean).toBe(3);
    expect(agg.min).toBe(2);
    expect(agg.max).toBe(4);
  });
  it("ranking Borda ranks a broadly-preferred item highest, reports meanRank + timesRanked", () => {
    const answers = [
      { answer_json: { ranking: ["a1", "a2", "a3"] } },
      { answer_json: { ranking: ["a1", "a3"] } }, // partial
    ];
    const agg = summarizeRanking(answers, OPTS);
    expect(agg.partialCoverage).toBe(true);
    expect(agg.rows[0].option_id).toBe("a1");
    expect(agg.rows.find((r) => r.option_id === "a1")!.timesRanked).toBe(2);
    expect(agg.rows.find((r) => r.option_id === "a1")!.meanRank).toBe(1);
  });
  it("Borda uses candidate count N so single-item ballots differentiate (not all 0)", () => {
    const answers = [
      ...Array.from({ length: 6 }, () => ({ answer_json: { ranking: ["a1"] } })),
      ...Array.from({ length: 4 }, () => ({ answer_json: { ranking: ["a2"] } })),
    ];
    const agg = summarizeRanking(answers, OPTS);
    // N=3 → a top pick scores N-1=2. a1=6*2=12, a2=4*2=8, a3=0 (not all tied at 0).
    expect(agg.rows.find((r) => r.option_id === "a1")!.bordaScore).toBe(12);
    expect(agg.rows.find((r) => r.option_id === "a2")!.bordaScore).toBe(8);
    expect(agg.rows.find((r) => r.option_id === "a3")!.bordaScore).toBe(0);
    expect(agg.rows[0].option_id).toBe("a1");
  });
  it("budget pctOfPool never normalizes underfilled ballots to 100%", () => {
    const answers = [
      { answer_json: { allocations: [{ option_id: "a1", amount: 30 }] } }, // only 30 of 100
      { answer_json: { allocations: [{ option_id: "a2", amount: 70 }] } },
    ];
    const agg = summarizeBudget(answers, OPTS, { total: 100, unit: "usd" });
    expect(agg.pool).toBe(100);
    expect(agg.rows.find((r) => r.option_id === "a1")!.pctOfPool).toBeCloseTo(0.3);
  });
  it("map points cluster count buckets near points together", () => {
    const near = { type: "Point", coordinates: [-121.0, 39.2] };
    const near2 = { type: "Point", coordinates: [-121.001, 39.2005] };
    const far = { type: "Point", coordinates: [-122.5, 40.0] };
    const agg = summarizeMapPoints([{ answer_json: { geometry: near } }, { answer_json: { geometry: near2 } }, { answer_json: { geometry: far } }]);
    expect(agg.n).toBe(3);
    expect(agg.clusterCount).toBe(2);
  });
  it("keeps places given in words apart from the mapped ones", () => {
    const agg = summarizeMapPoints([
      { answer_json: { geometry: { type: "Point", coordinates: [-121, 39.2] }, note: "Corner" } },
      { answer_json: { note: "Main Street at the school" } },
    ]);
    expect(agg).toMatchObject({ n: 2, clusterCount: 1, described: ["Main Street at the school"] });
  });
  it("free text uses answer_text projection", () => {
    const agg = summarizeFreeText([{ answer_json: { text: "a" }, answer_text: "More trees please" }, { answer_json: {}, answer_text: "  " }]);
    expect(agg.answered).toBe(1);
    expect(agg.sample).toEqual(["More trees please"]);
  });
  it("free text keeps every answer beside the ten-answer preview", () => {
    const answers = Array.from({ length: 14 }, (_, i) => ({ answer_json: {}, answer_text: `Answer ${i + 1}` }));
    const agg = summarizeFreeText(answers);
    expect(agg.sample).toHaveLength(10);
    expect(agg.texts).toHaveLength(14);
    expect(agg.texts[13]).toBe("Answer 14");
  });
  it("lowN flips false at the threshold", () => {
    const many = Array.from({ length: SURVEY_SMALL_SAMPLE_N }, () => ({ answer_json: { value: 3 } }));
    expect(summarizeLikert(many, { scale: 5 }).lowN).toBe(false);
    expect(summarizeLikert(many.slice(1), { scale: 5 }).lowN).toBe(true);
  });
});

/**
 * ONE RULE FOR "CAN ANYBODY ANSWER THIS", held to the answer check itself: every
 * small question is tried with every answer a resident could give.
 */
describe("whether a question can be answered at all", () => {
  it.each([
    ["a required pick of two with one option", "multiple_choice", { min_select: 2 }, 1, "Residents must pick at least 2 but can pick only 1. Add an option or lower the fewest selections."],
    ["a full ranking longer than it allows", "ranking", { require_full: true, max_ranked: 2 }, 3, "Residents must rank all 3 options but can rank only 2. Raise the most items to rank, or stop requiring every option."],
    ["a choice with no options", "single_choice", {}, 0, "Add an option."],
    ["a pick of two with one option and Other", "multiple_choice", { min_select: 2, allow_other: true }, 1, null],
    ["a pick of two with two options", "multiple_choice", { min_select: 2 }, 2, null],
    ["a full ranking within its limit", "ranking", { require_full: true, max_ranked: 3 }, 3, null],
    ["a budget with no total", "budget_allocation", {}, 2, "Enter a total budget above zero."],
    ["a written answer", "free_text", {}, 0, null],
  ] as const)("%s", (_name, type, config, options, problem) => {
    expect(surveyQuestionProblem(type, config, options)).toBe(problem);
  });

  it.each([
    ["ranking", { require_full: true }, "Residents can send a ranking of at most 394 options, so remove options or stop requiring every option."],
    ["multiple_choice", { min_select: 1001 }, "Residents can send at most 394 selections, so lower the fewest selections."],
    ["budget_allocation", { total: 1001, per_option_max: 1, must_allocate_all: true }, "Residents can send amounts for at most 185 options, so let each option hold more or stop requiring the full budget."],
  ] as const)("refuses a %s whose complete answer is too long to send", (type, config, problem) => {
    expect(surveyQuestionProblem(type, config, 1001)).toBe(problem);
  });
  it("does not refuse a long list that nobody has to answer in full", () => {
    expect(surveyQuestionProblem("ranking", {}, 1001)).toBeNull();
    expect(surveyQuestionProblem("multiple_choice", { min_select: 2 }, 1001)).toBeNull();
    expect(surveyQuestionProblem("budget_allocation", { total: 1001, must_allocate_all: true }, 1001)).toBeNull();
  });

  const ids = ["a", "b", "c"];
  const subsets = (from: string[]): string[][] => from.reduce<string[][]>((sets, id) => [...sets, ...sets.map((set) => [...set, id])], [[]]);
  const whole = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);
  const maybe = (values: number[]) => [undefined, ...values];
  type Case = { type: SurveyQuestionType; configs: Record<string, unknown>[]; answers: (options: string[], config: Record<string, unknown>) => unknown[] };
  const CASES: Case[] = [
    {
      type: "multiple_choice",
      configs: whole(4).flatMap((min_select) => [undefined, 2].filter((max) => max === undefined || min_select <= max).flatMap((max_select) => [false, true].map((allow_other) => ({ min_select, max_select, allow_other })))),
      answers: (options, config) => subsets(options).flatMap((option_ids) => [{ option_ids }, ...(config.allow_other ? [{ option_ids, other_text: "Else" }] : [])]),
    },
    {
      type: "ranking",
      configs: maybe([1, 2, 3]).flatMap((max_ranked) => [false, true].map((require_full) => ({ max_ranked, require_full }))),
      answers: (options) => subsets(options).map((ranking) => ({ ranking })),
    },
    {
      type: "budget_allocation",
      configs: whole(6).slice(1).flatMap((total) => maybe([1, 2, 4]).flatMap((per_option_min) => maybe([1, 2, 3]).flatMap((per_option_max) => [false, true].map((must_allocate_all) => ({ total, per_option_min, per_option_max, must_allocate_all }))))),
      answers: (options, config) => options
        .reduce<{ option_id: string; amount: number }[][]>((splits, option_id) => splits.flatMap((split) => whole(Number(config.total)).map((amount) => [...split, { option_id, amount }])), [[]])
        .map((allocations) => ({ allocations })),
    },
    {
      type: "free_text",
      configs: maybe([0, 2, 5]).flatMap((min_length) => [1, 2, 4].map((max_length) => ({ min_length, max_length }))),
      answers: () => whole(6).map((n) => ({ text: "x".repeat(n) })),
    },
  ];
  it.each(CASES)("agrees with the answer check for every small $type question", ({ type, configs, answers }) => {
    let blocked = 0;
    for (const config of configs) {
      for (const count of whole(3)) {
        const options = ids.slice(0, count);
        const question = ctx(type, { required: true, config, options: options.map((id) => ({ id, label: id })) });
        const answerable = answers(options, config).some((answer) => validateSurveyAnswer(question, answer).ok);
        // "Other" alone is an answer, but a choice question with no choices is not asked.
        const expected = answerable && !(SURVEY_QUESTION_TYPES[type].usesOptions && count === 0);
        expect({ config, count, answerable: surveyQuestionProblem(type, config, count) === null }).toEqual({ config, count, answerable: expected });
        if (!expected) blocked += 1;
      }
    }
    expect(blocked).toBeGreaterThan(0);
  });
});
