import type { EngagementReviewSnapshot } from "./review-export";
import { loadPublishedCloseLoopEntries } from "./close-loop";
import { ENGAGEMENT_ITEM_ACTIONABLE_STATUSES } from "./catalog";
import { hasPrivateEngagementMetadata } from "./comment-matrix";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  comparableQuestions,
  compareSurveyQuestions,
  comparisonQuestionIds,
  type SurveyComparison,
  type SurveyComparisonResponse,
  type SurveyComparisonVersion,
} from "./survey-comparison";
import { readEveryPage, readEveryPageAsResult, readEveryPageByIds, type PagedReadPage } from "@/lib/supabase/paged-read";
import { isWriteFailure, writeMatchedNoRows } from "@/lib/http/write-outcome";
import {
  parseEngagementGeometry,
  computeEngagementGeometryRepresentativePoint,
} from "./geometry";
import {
  SURVEY_QUESTION_TYPES,
  surveyQuestionProblem,
  tallyChoice,
  summarizeLikert,
  summarizeRating,
  summarizeRanking,
  summarizeBudget,
  summarizeMapPoints,
  summarizeFreeText,
  type SurveyQuestionType,
  type SurveyQuestionFamily,
  type SurveyConditionQuestionRef,
} from "./survey";

// The survey RESPONSE tables (sessions + answers) are sensitive + service-role
// only (RLS on, zero policies). Every read here is campaign_id-scoped and this
// file is the ONLY module allowed to read them (enforced by
// src/test/engagement-survey-reader-inventory.test.ts). Definition tables
// (questions/options) are operator-scoped RLS; service-role reads bypass that.
//
// engagement_survey_response_drafts (part-finished responses) is held to the
// SAME confinement, by src/test/a-part-finished-survey-can-be-resumed.test.ts.
// It is a separate table from the response tables on purpose — a draft must
// never be countable as a submission. See the migration for the argument.

type QueryClient = Pick<SupabaseClient, "from">;

export type SurveyQuestionRow = {
  id: string;
  question_type: SurveyQuestionType;
  prompt: string;
  help_text: string | null;
  required: boolean;
  sort_order: number;
  config_json: unknown;
  category_id: string | null;
};
export type SurveyOptionRow = {
  id: string;
  question_id: string;
  label: string;
  value: string | null;
  sort_order: number;
  metadata_json: Record<string, unknown>;
};
export type SurveyResponseSessionRow = {
  id: string;
  status: "pending" | "approved" | "rejected" | "flagged";
  submitted_by: string | null;
  source_type: string;
  moderation_notes: string | null;
  created_at: string;
  updated_at: string;
};
export type SurveyAnswerRow = {
  question_prompt_snapshot?: string | null;
  engagement_survey_response_sessions?: { configuration_version_id?: string | null };
  question_id: string | null;
  question_type: SurveyQuestionType;
  answer_json: unknown;
  answer_text: string | null;
};

export type SurveyQuestionAggregation = {
  /** The newest saved survey definition these answers arrived under. */
  configurationVersionId?: string | null;
  /**
   * How this card stands against the survey as it is today. `now`: the question
   * as currently asked. `changed`: the question is still asked, with different
   * wording, settings or choices. `removed`: no longer on the public survey.
   * Absent when the caller did not say which definition is current, or the
   * answers have no saved question to compare.
   */
  asked?: "now" | "changed" | "removed";
  interpretationUnavailable?: boolean;
  questionId: string;
  questionType: SurveyQuestionType;
  family: SurveyQuestionFamily;
  prompt: string;
  answeredCount: number;
  aggregation: unknown;
};

/**
 * Rows, and the error that produced them.
 *
 * A READ THAT FAILED AND A CAMPAIGN WITH NOTHING RECORDED ARE DIFFERENT FACTS.
 * These loaders used to return `result.data ?? []` and said the second one for
 * both, which left every caller asserting "no responses" over an outage — and
 * the survey export carried a paragraph refusing to print its own row count
 * because of it. The error travels back so a route can answer a status and a
 * page can disclose, rather than each caller inventing an absence.
 *
 * Only the `message` is carried, because that is all any caller uses: routes
 * hand it to `classifyRouteReadFailure` and to their own audit line.
 */
export type SurveyRowsResult<Row> = { rows: Row[]; error: { message: string } | null };

/**
 * Pure aggregation dispatch: given a question, its active options, and the
 * approved answers for it, produce the honest screening-grade aggregate. No DB.
 */
export function aggregateSurveyQuestion(
  question: Pick<SurveyQuestionRow, "id" | "question_type" | "prompt" | "config_json">,
  options: { id: string; label: string }[],
  answers: { answer_json: unknown; answer_text?: string | null }[]
): SurveyQuestionAggregation {
  const def = SURVEY_QUESTION_TYPES[question.question_type];
  const parsed = def.configSchema.safeParse(question.config_json ?? {});
  const config = (parsed.success ? parsed.data : {}) as Record<string, unknown>;

  let aggregation: unknown;
  let answeredCount = 0;
  switch (question.question_type) {
    case "single_choice":
    case "multiple_choice": {
      const agg = tallyChoice(answers, options);
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
    case "likert": {
      const agg = summarizeLikert(answers, { scale: Number(config.scale ?? 5), labels: config.labels as string[] | undefined });
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
    case "rating": {
      const agg = summarizeRating(answers, { max: Number(config.max ?? 5) });
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
    case "ranking": {
      const agg = summarizeRanking(answers, options);
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
    case "budget_allocation": {
      const agg = summarizeBudget(answers, options, { total: Number(config.total ?? 0), unit: String(config.unit ?? "usd") });
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
    case "map_point": {
      const agg = summarizeMapPoints(answers);
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
    case "free_text":
    case "file_upload": {
      const agg = summarizeFreeText(answers);
      aggregation = agg;
      answeredCount = agg.n;
      break;
    }
  }
  return { questionId: question.id, questionType: question.question_type, family: def.family, prompt: question.prompt, answeredCount, aggregation };
}

/** The projection the live survey is built from. Asserted by its own test. */
export const LIVE_SURVEY_QUESTION_SELECT =
  "id, question_type, prompt, help_text, required, sort_order, config_json, category_id";
const INCOMPLETE_SURVEY_READ = "The survey read stopped before its last page.";

/**
 * THE ONE READ THAT DECIDES WHAT THE PUBLIC IS ASKED.
 *
 * Three predicates, and each answers a different question: the campaign it
 * belongs to, whether it has been archived after being asked (`is_active`), and
 * whether it has ever been released to the public at all (`status`). A draft is
 * not an archived question and must not be confused with one.
 *
 * THE FALLBACK IS NOT A DEGRADATION, which is why it is safe here and was not in
 * the Title VI lane. On a database that predates 20260805000011 the `status`
 * column does not exist — and neither does any draft, because there is nowhere
 * to record one. Serving every active question is therefore the CORRECT answer
 * for that database, not an approximation of it. Refusing instead would empty a
 * live public survey for the length of a deploy window, which is a
 * public-facing outage caused by a migration that had not run yet.
 *
 * The retry is anchored on the column name, so a permission failure, an RLS
 * refusal or any other fault still surfaces as itself.
 */
async function readPublishedQuestions(
  supabase: QueryClient,
  campaignId: string
): Promise<{ data: SurveyQuestionRow[] | null; error: { message: string } | null }> {
  const read = (publishedOnly: boolean) =>
    readEveryPageAsResult<SurveyQuestionRow>(
      (from, toInclusive) => {
        const active = supabase
          .from("engagement_survey_questions")
          .select(LIVE_SURVEY_QUESTION_SELECT, { count: "exact" })
          .eq("campaign_id", campaignId)
          .eq("is_active", true);
        return (publishedOnly ? active.eq("status", "published") : active)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, toInclusive) as PromiseLike<PagedReadPage<SurveyQuestionRow>>;
      },
      INCOMPLETE_SURVEY_READ,
      { exactCount: true }
    );

  const filtered = await read(true);
  return looksLikePendingSurveyStatusColumn(filtered.error?.message) ? read(false) : filtered;
}

/**
 * Does this error mean the deployment predates the draft/published column?
 *
 * ANCHORED ON THE COLUMN AND ITS TABLE, and the pattern is MEASURED rather than
 * reasoned about. Asked for a column it does not have, the local PostgREST
 * answers, for both a projection and a filter:
 *
 *   {"code":"42703","message":"column engagement_survey_questions.nosuchcol does not exist"}
 *
 * so the table name is always present and the match can be this tight. Nothing
 * else in this repository produces that string, which is what makes the fallback
 * below safe: a permission failure, an RLS refusal or a genuine outage cannot
 * reach it and will surface as itself.
 *
 * Exported because `campaign-translations.ts` asks the same question about the
 * same column. A second copy would be a second answer, and the two reads it
 * guards are the ones a test already pins together on purpose.
 */
export function looksLikePendingSurveyStatusColumn(message: string | null | undefined): boolean {
  return /engagement_survey_questions\.status does not exist|'status' column of 'engagement_survey_questions'/i.test(
    message ?? ""
  );
}

/** Active, PUBLISHED, answerable question definitions + options for a campaign
 * (definition tables), each read to its end. `error` is the first read that
 * failed or stopped short: a survey with no questions and a survey nobody could
 * read look identical in the two collections, so every caller must check it. */
export async function loadSurveyDefinition(
  supabase: QueryClient,
  campaignId: string
): Promise<{
  questions: SurveyQuestionRow[];
  optionsByQuestion: Map<string, SurveyOptionRow[]>;
  error: { message: string } | null;
}> {
  const questionsResult = await readPublishedQuestions(supabase, campaignId);

  const questions = questionsResult.data ?? [];

  const optionsResult = await readEveryPageByIds<SurveyOptionRow>(
    questions.filter((question) => SURVEY_QUESTION_TYPES[question.question_type].usesOptions).map((question) => question.id),
    (questionIds, from, toInclusive) =>
      supabase
        .from("engagement_survey_question_options")
        .select("id, question_id, label, value, sort_order, metadata_json", { count: "exact" })
        .eq("campaign_id", campaignId)
        .eq("is_active", true)
        .in("question_id", questionIds)
        // Position first, then the order the options were added. Options made
        // before the builder sent a position all hold 0, and a tie with no second
        // key is returned in whatever order the database likes that day.
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, toInclusive),
    INCOMPLETE_SURVEY_READ,
    { exactCount: true }
  );
  const optionsByQuestion = new Map<string, SurveyOptionRow[]>();
  for (const option of optionsResult.data ?? []) {
    const arr = optionsByQuestion.get(option.question_id) ?? [];
    arr.push(option);
    optionsByQuestion.set(option.question_id, arr);
  }
  return {
    // Published or not, a question nobody could answer is not asked. Only
    // options that were read can show that: a failed read drops nothing.
    questions: questions.filter(
      (question) =>
        optionsResult.error ||
        !surveyQuestionProblem(question.question_type, question.config_json, optionsByQuestion.get(question.id)?.length ?? 0)
    ),
    optionsByQuestion,
    error: questionsResult.error ?? optionsResult.error ?? null,
  };
}

/**
 * What the questions behind a saved draft say, asked or not. An archived
 * question keeps its row, so a resident can still read what they answered.
 */
export async function loadSurveyWording(
  supabase: QueryClient,
  campaignId: string,
  questionIds: string[]
): Promise<{
  wording: { id: string; questionType: SurveyQuestionType; prompt: string; config: unknown; options: { id: string; label: string }[] }[];
  error: { message: string } | null;
}> {
  const read = <T,>(table: string, columns: string, key: string) =>
    readEveryPageByIds<T>(
      questionIds,
      (ids, from, toInclusive) =>
        supabase
          .from(table)
          .select(columns, { count: "exact" })
          .eq("campaign_id", campaignId)
          .in(key, ids)
          .order("id", { ascending: true })
          .range(from, toInclusive) as PromiseLike<PagedReadPage<T>>,
      INCOMPLETE_SURVEY_READ,
      { exactCount: true }
    );
  const [questions, options] = await Promise.all([
    read<Pick<SurveyQuestionRow, "id" | "question_type" | "prompt" | "config_json">>("engagement_survey_questions", "id, question_type, prompt, config_json", "id"),
    read<Pick<SurveyOptionRow, "id" | "question_id" | "label">>("engagement_survey_question_options", "id, question_id, label", "question_id"),
  ]);
  return {
    wording: (questions.data ?? []).map((question) => ({
      id: question.id,
      questionType: question.question_type,
      prompt: question.prompt,
      config: question.config_json,
      options: (options.data ?? []).filter((option) => option.question_id === question.id).map(({ id, label }) => ({ id, label })),
    })),
    error: questions.error ?? options.error ?? null,
  };
}

/**
 * The ACTIVE survey as the condition validator needs to see it: display order,
 * with each question's live option ids.
 *
 * Only active questions, because those are the only ones a participant is shown
 * and therefore the only ones a condition can be decided against. An archived
 * question that others still point at is exactly the state
 * `validateSurveyConditionGraph` refuses — which is why the authoring routes run
 * this BEFORE archiving one.
 *
 * `sortOrder` travels with each entry so a caller can splice a
 * not-yet-written question into the right position and validate the survey that
 * would exist, rather than the one that does.
 *
 * `error` TRAVELS BACK BECAUSE THE CALLER IS ABOUT TO WRITE. An empty `refs` is
 * the same value for "this survey has no active questions" and for "the
 * definition read failed", and the difference decides whether an archive or a
 * delete is safe: no dependents found is a permission to proceed, and a caller
 * that cannot tell the two apart hands that permission out over an outage. Every
 * caller must fail CLOSED on a non-null error — refuse the edit — rather than
 * treat an unreadable survey as one with nothing in it.
 */
export async function readSurveyConditionRefs(
  supabase: QueryClient,
  campaignId: string
): Promise<{ refs: (SurveyConditionQuestionRef & { sortOrder: number })[]; error: { message: string } | null }> {
  const { questions, optionsByQuestion, error } = await loadSurveyDefinition(supabase, campaignId);
  return {
    refs: questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      question_type: question.question_type,
      config: question.config_json,
      optionIds: (optionsByQuestion.get(question.id) ?? []).map((option) => option.id),
      sortOrder: question.sort_order,
    })),
    error,
  };
}

// ── Operator builder view (ALL questions incl. archived; definition tables) ──
export type SurveyBuilderOption = {
  id: string;
  question_id: string;
  campaign_id: string;
  label: string;
  value: string | null;
  is_active: boolean;
  sort_order: number;
  metadata_json: Record<string, unknown>;
};
export type SurveyBuilderQuestion = {
  id: string;
  campaign_id: string;
  category_id: string | null;
  question_type: SurveyQuestionType;
  prompt: string;
  help_text: string | null;
  required: boolean;
  is_active: boolean;
  /**
   * 'draft' or 'published'. Absent on a database that predates 20260805000011,
   * where no draft can exist — the builder reads that absence as published,
   * which is what such a database actually serves.
   */
  status: SurveyQuestionStatus | null;
  sort_order: number;
  config_json: Record<string, unknown>;
  options: SurveyBuilderOption[];
};

export type SurveyQuestionStatus = "draft" | "published";

/** A question the public is being asked, as opposed to one merely written. */
export function isPublishedSurveyQuestion(question: { status: string | null }): boolean {
  // Null is the pre-migration shape, where every stored question is live.
  return question.status === null || question.status === "published";
}

/** The builder's projection, without `status`. Asserted by its own test. */
export const SURVEY_BUILDER_QUESTION_SELECT =
  "id, campaign_id, category_id, question_type, prompt, help_text, required, is_active, sort_order, config_json";

/** Full survey definition for the operator builder: every question (active and
 * archived) with all builder columns + all options. Definition tables only.
 * `error` means the survey could not be read to its end, and no question comes
 * back with it: a builder drawn from part of a survey, or from none, is one a
 * planner fixes by writing questions that already exist. */
export async function loadSurveyBuilderDefinition(
  supabase: QueryClient,
  campaignId: string
): Promise<{ questions: SurveyBuilderQuestion[]; error: { message: string } | null }> {
  type RawQuestion = Omit<SurveyBuilderQuestion, "options" | "config_json"> & { config_json: unknown };

  const readBuilderQuestions = (projection: string) =>
    pageSurveyRows<RawQuestion>(
      (from, toInclusive) =>
        supabase
          .from("engagement_survey_questions")
          .select(projection)
          .eq("campaign_id", campaignId)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, toInclusive) as unknown as PromiseLike<PagedReadPage<RawQuestion>>
    );

  const [questionsResult, optionsResult] = await Promise.all([
    // `status` LAST in the projection and retried without it, for the same reason
    // the live-survey read falls back: a builder that renders nothing during a
    // deploy window is the screen an operator fixes by starting over.
    readBuilderQuestions(`${SURVEY_BUILDER_QUESTION_SELECT}, status`).then((result) =>
      looksLikePendingSurveyStatusColumn(result.error?.message) ? readBuilderQuestions(SURVEY_BUILDER_QUESTION_SELECT) : result
    ),
    pageSurveyRows<SurveyBuilderOption>(
      (from, toInclusive) =>
        supabase
          .from("engagement_survey_question_options")
          .select("id, question_id, campaign_id, label, value, is_active, sort_order, metadata_json")
          .eq("campaign_id", campaignId)
          // The same three keys as the public read above, so the builder lists
          // options in the order residents see them.
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, toInclusive) as PromiseLike<PagedReadPage<SurveyBuilderOption>>
    ),
  ]);
  const error = questionsResult.error ?? optionsResult.error;
  if (error) return { questions: [], error };

  const optionsByQuestion = new Map<string, SurveyBuilderOption[]>();
  for (const option of optionsResult.rows) {
    const arr = optionsByQuestion.get(option.question_id) ?? [];
    arr.push(option);
    optionsByQuestion.set(option.question_id, arr);
  }
  return {
    questions: questionsResult.rows.map((question) => ({
      ...question,
      status: (question.status ?? null) as SurveyQuestionStatus | null,
      config_json: (question.config_json ?? {}) as Record<string, unknown>,
      options: optionsByQuestion.get(question.id) ?? [],
    })),
    error: null,
  };
}

/**
 * EVERY RESIDENT-INPUT READ BELOW IS PAGED, AND AN UNFINISHED READ IS AN ERROR.
 *
 * PostgREST caps a response at `max_rows` — 1000 here — and does it with
 * `error = null`, so a capped read looks exactly like a complete one. These
 * tables hold one row per respondent (sessions) and one row per ANSWER
 * (answers), so a ten-question survey reaches the cap at about a hundred
 * respondents. What is downstream of them is not a list on a screen: the
 * moderation register states "# N survey responses recorded", the answers
 * export presents itself as the whole campaign, and the RTP comment-response
 * chapter counts engagement in a document that goes to a funder. A silent cap
 * there understates residents and is invisible on every screen.
 *
 * An unfinished read is folded into the EXISTING `error` channel rather than
 * announced as a new `truncated` flag. Every caller already discloses a failed
 * read — `a-library-may-not-discard-a-read-error.test.ts` is what makes that
 * true — and a new field is a new thing for a caller to forget. Rows are
 * dropped along with it, because a prefix offered beside a warning gets
 * rendered as a total, which is the defect itself.
 */
async function pageSurveyRows<Row>(
  fetchPage: (from: number, toInclusive: number) => PromiseLike<{
    data: Row[] | null;
    error: { message: string } | null;
  }>
): Promise<SurveyRowsResult<Row>> {
  const { rows, complete, error } = await readEveryPage(fetchPage);
  if (error) return { rows: [], error: { message: error.message } };
  if (!complete) {
    return {
      rows: [],
      error: {
        message:
          "This read could not be completed: it exceeded the paging ceiling, so any total from it would understate the campaign.",
      },
    };
  }
  return { rows, error: null };
}

/** Moderation list of response sessions (SENSITIVE, campaign_id-scoped). */
export async function loadSurveyResponseSessions(
  supabase: QueryClient,
  campaignId: string,
  opts: { status?: SurveyResponseSessionRow["status"] } = {}
): Promise<SurveyRowsResult<SurveyResponseSessionRow>> {
  return pageSurveyRows<SurveyResponseSessionRow>((from, toInclusive) => {
    let query = supabase
      .from("engagement_survey_response_sessions")
      .select("id, status, submitted_by, source_type, moderation_notes, created_at, updated_at")
      .eq("campaign_id", campaignId);
    if (opts.status) query = query.eq("status", opts.status);
    return query
      .order("created_at", { ascending: false })
      // The tiebreak is what makes the order TOTAL. Sessions submitted in the
      // same instant — which a survey link shared at a meeting produces in
      // bursts — otherwise have no defined order between two page requests, so
      // one can be read twice and another not at all.
      .order("id", { ascending: true })
      .range(from, toInclusive) as PromiseLike<{
      data: SurveyResponseSessionRow[] | null;
      error: { message: string } | null;
    }>;
  });
}

/** Approved answers for a campaign (SENSITIVE, campaign_id-scoped, inner-joined
 * to approved sessions so only moderated-in responses feed aggregation). */
export async function loadApprovedSurveyAnswers(
  supabase: QueryClient,
  campaignId: string
): Promise<SurveyRowsResult<SurveyAnswerRow>> {
  return pageSurveyRows<SurveyAnswerRow>(
    (from, toInclusive) =>
      supabase
        .from("engagement_survey_answers")
        .select(
          "question_id, question_type, question_prompt_snapshot, answer_json, answer_text, engagement_survey_response_sessions!inner(status, configuration_version_id)"
        )
        .eq("campaign_id", campaignId)
        .eq("engagement_survey_response_sessions.status", "approved")
        // This read had no ordering at all, which is unpaged-only behaviour: the
        // primary key is ordered on (never selected — aggregation must not be
        // able to follow one respondent across questions) purely to make paging
        // total.
        .order("id", { ascending: true })
        .range(from, toInclusive) as PromiseLike<{
        data: SurveyAnswerRow[] | null;
        error: { message: string } | null;
      }>
  ).then((result) => ({ ...result, rows: result.rows.filter((row) => !(row.answer_json && typeof row.answer_json === "object" && "reviewed_redaction" in row.answer_json)) }));
}

// ── Full answer export (SENSITIVE; the door answer CONTENT leaves through) ──

/** One answer, ATTRIBUTED to its response session, as the export needs it.
 * `question_prompt_snapshot` is the prompt AS THE RESPONDENT READ IT — the
 * schema snapshots it at submit time precisely so history survives question
 * edits, and the export must render the snapshot, never the live prompt. */
export type SurveyAnswerExportRow = {
  session_id: string;
  question_id: string | null;
  question_type: SurveyQuestionType;
  question_prompt_snapshot: string | null;
  answer_json: unknown;
  answer_text: string | null;
  created_at: string;
};

/**
 * Every answer for a campaign, with its `session_id`, for the member-gated
 * answer export. This is deliberately the ONLY reader that hands answer content
 * out attributed to a response — `loadApprovedSurveyAnswers` above strips the
 * session on purpose because aggregation must not be able to follow one
 * respondent across questions. The export route may, because it sits behind the
 * same workspace-member gate as the moderation register and is audited.
 */
export async function loadSurveyAnswersForExport(
  supabase: QueryClient,
  campaignId: string
): Promise<SurveyRowsResult<SurveyAnswerExportRow>> {
  return pageSurveyRows<SurveyAnswerExportRow>(
    (from, toInclusive) =>
      supabase
        .from("engagement_survey_answers")
        .select(
          "session_id, question_id, question_type, question_prompt_snapshot, answer_json, answer_text, created_at"
        )
        .eq("campaign_id", campaignId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, toInclusive) as PromiseLike<{
        data: SurveyAnswerExportRow[] | null;
        error: { message: string } | null;
      }>
  );
}

export type SurveyOptionLabelRow = { id: string; label: string };

/**
 * ALL option labels for a campaign — archived options INCLUDED, unlike every
 * other definition read here. An answer outlives the option it named (options
 * are soft-archived once responses exist), and an export that resolved labels
 * only from the active set would render a resident's real choice as
 * "(removed option)" the day an operator retired it.
 */
export async function loadSurveyOptionLabels(
  supabase: QueryClient,
  campaignId: string
): Promise<SurveyRowsResult<SurveyOptionLabelRow>> {
  return pageSurveyRows<SurveyOptionLabelRow>(
    (from, toInclusive) =>
      supabase
        .from("engagement_survey_question_options")
        .select("id, label")
        .eq("campaign_id", campaignId)
        .order("id", { ascending: true })
        .range(from, toInclusive) as PromiseLike<PagedReadPage<SurveyOptionLabelRow>>
  );
}

/** A flattened answer: `text` for the CSV cell, `value` for the JSON export. */
export type FlattenedSurveyAnswer = { text: string; value: Record<string, unknown> };

const REMOVED_OPTION_LABEL = "(removed option)";

/**
 * Flatten one stored answer for export, per question type. Pure — no DB.
 *
 * TWO SNAPSHOTS ARE IN PLAY and each is preferred where it is the stronger
 * record. `answer_text` was written by `validateSurveyAnswer` at submit time, so
 * for option-bearing types it carries the labels the respondent actually saw —
 * it wins over labels re-resolved today. The structured `value` re-resolves ids
 * against `optionLabelById` (pass ALL options, archived included) so the JSON
 * side stays machine-readable. Two types override the submit-time text:
 * map_point always derives lon/lat from the stored geometry (its text snapshot
 * is the note OR the coords, never reliably both), and file_upload always emits
 * a count + file names, never bytes or storage internals.
 */
export function flattenSurveyAnswerForExport(
  answer: Pick<SurveyAnswerExportRow, "question_type" | "answer_json" | "answer_text">,
  optionLabelById: Map<string, string>
): FlattenedSurveyAnswer {
  const raw = (
    answer.answer_json && typeof answer.answer_json === "object" ? answer.answer_json : {}
  ) as Record<string, unknown>;
  const snapshotText = (answer.answer_text ?? "").trim();
  const label = (id: unknown) =>
    typeof id === "string" ? optionLabelById.get(id) ?? REMOVED_OPTION_LABEL : REMOVED_OPTION_LABEL;

  switch (answer.question_type) {
    case "single_choice": {
      const other = typeof raw.other_text === "string" ? raw.other_text.trim() : "";
      if (other) return { text: snapshotText || other, value: { other_text: other } };
      const optionLabel = label(raw.option_id);
      return { text: snapshotText || optionLabel, value: { option_label: optionLabel } };
    }
    case "multiple_choice": {
      const ids = Array.isArray(raw.option_ids) ? raw.option_ids : [];
      const labels = ids.map(label);
      const other = typeof raw.other_text === "string" && raw.other_text.trim() ? raw.other_text.trim() : null;
      const parts = other ? [...labels, other] : labels;
      return {
        text: snapshotText || parts.join("; "),
        value: other ? { option_labels: labels, other_text: other } : { option_labels: labels },
      };
    }
    case "likert":
    case "rating": {
      const value = typeof raw.value === "number" ? raw.value : null;
      return { text: snapshotText || (value === null ? "" : String(value)), value: { value } };
    }
    case "ranking": {
      const ids = Array.isArray(raw.ranking) ? raw.ranking : [];
      const labels = ids.map(label);
      return { text: snapshotText || labels.join(" > "), value: { ranked_option_labels: labels } };
    }
    case "budget_allocation": {
      const allocations = (Array.isArray(raw.allocations) ? raw.allocations : []).map((entry) => {
        const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        return {
          option_label: label(rec.option_id),
          amount: typeof rec.amount === "number" ? rec.amount : null,
        };
      });
      return {
        text:
          snapshotText ||
          allocations.map((a) => `${a.option_label}: ${a.amount ?? "?"}`).join("; "),
        value: { allocations },
      };
    }
    case "map_point": {
      const note = typeof raw.note === "string" && raw.note.trim() ? raw.note.trim() : null;
      const parsed = parseEngagementGeometry(raw.geometry);
      if (!parsed.ok) {
        // No coordinates to state; the note (or the submit-time text) is all
        // that can honestly leave.
        return { text: snapshotText || note || "(unreadable geometry)", value: note ? { note } : {} };
      }
      const { longitude, latitude } = computeEngagementGeometryRepresentativePoint(parsed.geometry);
      const coords = `${longitude.toFixed(5)},${latitude.toFixed(5)}`;
      return {
        text: note ? `${coords} (${note})` : coords,
        value: note ? { longitude, latitude, note } : { longitude, latitude },
      };
    }
    case "free_text": {
      const text = typeof raw.text === "string" ? raw.text : snapshotText;
      return { text, value: { text } };
    }
    case "file_upload": {
      const files = Array.isArray(raw.files) ? raw.files : [];
      const names = files.map((entry, index) => {
        const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        if (typeof rec.original_name === "string" && rec.original_name) return rec.original_name;
        if (typeof rec.path === "string" && rec.path) return rec.path.split("/").pop() || `file ${index + 1}`;
        return `file ${index + 1}`;
      });
      return {
        text: `${files.length} file${files.length === 1 ? "" : "s"}${names.length ? `: ${names.join("; ")}` : ""}`,
        value: { file_count: files.length, file_names: names },
      };
    }
  }
}

/** Recent response sessions for one fingerprint (SENSITIVE, campaign_id-scoped).
 * Feeds the public-submit rate limit + the one-response-per-fingerprint FLAG.
 *
 * THE ONE LOADER HERE THAT STILL SWALLOWS ITS ERROR, and the contract it is
 * waiting for. It sits on a resident's SUBMISSION path, so a failed read must
 * NOT refuse the submission — a duplicate-detection outage is not a reason to
 * turn a member of the public away. But an empty array currently makes the
 * route record `auto_flag_reason: null`, which is the positive claim that this
 * response was checked against the campaign's history and is not a repeat.
 * The decided shape is: rows + error; the submission proceeds, the route logs
 * the failure, and the response's metadata records the duplicate check as
 * UNVERIFIED rather than as passed. Landing it means changing
 * `api/engage/[shareToken]/survey/submit/route.ts` in the same commit as this
 * signature. */
export async function loadRecentFingerprintSessions(
  supabase: QueryClient,
  campaignId: string,
  fingerprint: string
): Promise<{ id: string; created_at: string }[]> {
  const result = await supabase
    .from("engagement_survey_response_sessions")
    .select("id, created_at")
    .eq("campaign_id", campaignId)
    .eq("respondent_fingerprint", fingerprint)
    .order("created_at", { ascending: false })
    .limit(25);
  return (result.data ?? []) as { id: string; created_at: string }[];
}

// ── Part-finished responses (SENSITIVE; see 20260730000003) ──────────────────
//
// A DRAFT IS NOT A RESPONSE. It lives in its own table so that nothing counting
// responses can count it: `aggregateCampaignSurvey`, `loadSurveyResponseSessions`
// and the representativeness reading all read sessions/answers, and none of them
// can reach these rows even by mistake. The one function below that touches a
// session is `deleteSurveyDraftByTokenHash`, called AFTER a real submission has
// been written — which is the moment a draft stops being a draft.

export type SurveyDraftRow = {
  id: string;
  answers_json: unknown;
  answered_count: number;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

/**
 * A read that FAILED and a draft that is NOT THERE are different facts.
 *
 * They must not collapse into one, because the sentence a participant is shown
 * differs completely: "your saved answers are gone" is a claim about their work,
 * and saying it because a query errored would be a lie told to somebody who
 * still has answers saved. Routes answer 500 on `ok: false` and only ever say
 * "no saved answers" on `ok: true, draft: null`.
 */
export type SurveyDraftReadResult =
  | { ok: true; draft: SurveyDraftRow | null }
  | { ok: false; error: string };

const SURVEY_DRAFT_SELECT = "id, answers_json, answered_count, expires_at, created_at, updated_at";

/**
 * Reopen a draft by the digest of the token its browser holds.
 *
 * Scoped by campaign AND by expiry. The expiry filter is the enforcement of the
 * retention promise: an expired draft is unreadable at the instant it expires,
 * whether or not the sweep below has removed the row yet.
 */
export async function loadSurveyDraftByTokenHash(
  supabase: QueryClient,
  campaignId: string,
  resumeTokenHash: string
): Promise<SurveyDraftReadResult> {
  const result = await supabase
    .from("engagement_survey_response_drafts")
    .select(SURVEY_DRAFT_SELECT)
    .eq("campaign_id", campaignId)
    .eq("resume_token_hash", resumeTokenHash)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (result.error) return { ok: false, error: result.error.message };
  return { ok: true, draft: (result.data ?? null) as SurveyDraftRow | null };
}

/** How many live drafts one connection holds on this campaign (the creation cap). */
export async function countLiveSurveyDrafts(
  supabase: QueryClient,
  campaignId: string,
  fingerprint: string
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const result = await supabase
    .from("engagement_survey_response_drafts")
    .select("id")
    .eq("campaign_id", campaignId)
    .eq("respondent_fingerprint", fingerprint)
    .gt("expires_at", new Date().toISOString())
    .limit(50);
  if (result.error) return { ok: false, error: result.error.message };
  return { ok: true, count: (result.data ?? []).length };
}

/**
 * Delete this campaign's expired drafts.
 *
 * Best-effort and opportunistic — every draft route sweeps the campaign it is
 * already touching, so retention is enforced by ordinary use rather than by a
 * scheduler this product does not require an operator to run. The read filter
 * above is what makes the PROMISE true regardless; this is what makes the data
 * actually go away.
 */
export async function purgeExpiredSurveyDrafts(
  supabase: QueryClient,
  campaignId: string
): Promise<{ swept: number }> {
  // `.select("id")` so the sweep can say how much it removed. A delete that
  // cannot observe its own row count reports success over zero rows, and a
  // retention promise nobody can see being kept is one nobody would notice
  // breaking.
  const result = await supabase
    .from("engagement_survey_response_drafts")
    .delete()
    .eq("campaign_id", campaignId)
    .lt("expires_at", new Date().toISOString())
    .select("id");
  return { swept: ((result.data ?? []) as { id: string }[]).length };
}

/** Create a draft against a freshly minted token digest. */
export async function insertSurveyDraft(
  supabase: QueryClient,
  input: {
    campaignId: string;
    resumeTokenHash: string;
    respondentFingerprint: string | null;
    answersJson: unknown;
    answeredCount: number;
    expiresAt: string;
  }
): Promise<{ ok: true; draft: SurveyDraftRow } | { ok: false; error: string }> {
  const result = await supabase
    .from("engagement_survey_response_drafts")
    .insert({
      campaign_id: input.campaignId,
      resume_token_hash: input.resumeTokenHash,
      respondent_fingerprint: input.respondentFingerprint,
      answers_json: input.answersJson,
      answered_count: input.answeredCount,
      expires_at: input.expiresAt,
    })
    .select(SURVEY_DRAFT_SELECT)
    .single();
  if (result.error || !result.data) {
    return { ok: false, error: result.error?.message ?? "Failed to save your answers" };
  }
  return { ok: true, draft: result.data as SurveyDraftRow };
}

/**
 * Replace a draft's answers, and push its expiry out from NOW.
 *
 * The expiry moves with the last save rather than the first, because the promise
 * made to the participant is about the answers in front of them — a resident who
 * came back on day 29 and added three answers has a draft saved today.
 */
export async function updateSurveyDraft(
  supabase: QueryClient,
  input: {
    campaignId: string;
    resumeTokenHash: string;
    answersJson: unknown;
    answeredCount: number;
    expiresAt: string;
  }
): Promise<{ ok: true; draft: SurveyDraftRow | null } | { ok: false; error: string }> {
  const result = await supabase
    .from("engagement_survey_response_drafts")
    .update({
      answers_json: input.answersJson,
      answered_count: input.answeredCount,
      expires_at: input.expiresAt,
    })
    .eq("campaign_id", input.campaignId)
    .eq("resume_token_hash", input.resumeTokenHash)
    .select(SURVEY_DRAFT_SELECT)
    .maybeSingle();
  // ZERO ROWS IS ITS OWN OUTCOME, not a failure. The draft expired, or was
  // discarded from another tab — a fact about the participant's own answers
  // that the route turns into a 404 they are told about, while a genuine
  // database error stays a 500. Folding the two together would report a
  // transient outage as "your saved answers are gone".
  if (isWriteFailure(result.error)) {
    return { ok: false, error: result.error?.message ?? "Failed to save your answers" };
  }
  if (writeMatchedNoRows(result)) return { ok: true, draft: null };
  return { ok: true, draft: result.data as SurveyDraftRow };
}

/** Discard a draft — on explicit request, and after a real submission. */
export async function deleteSurveyDraftByTokenHash(
  supabase: QueryClient,
  campaignId: string,
  resumeTokenHash: string
): Promise<{ ok: true; removed: boolean } | { ok: false; error: string }> {
  const result = await supabase
    .from("engagement_survey_response_drafts")
    .delete()
    .eq("campaign_id", campaignId)
    .eq("resume_token_hash", resumeTokenHash)
    .select("id");
  if (result.error) return { ok: false, error: result.error.message };
  // REMOVING NOTHING IS NOT AN ERROR — the draft may have expired, or been
  // discarded from another tab, or (after a submission) never have existed. It
  // is reported rather than swallowed so the audit trail can tell the two
  // apart, but no caller turns it into a failure the participant has to read.
  return { ok: true, removed: ((result.data ?? []) as { id: string }[]).length > 0 };
}

export type SurveyAnswerInsert = {
  questionId: string;
  questionType: SurveyQuestionType;
  questionPromptSnapshot: string;
  answerJson: unknown;
  answerText: string | null;
};

/** Insert one response session + its N answers (SENSITIVE, campaign-scoped write).
 * All sensitive-table writes go through here so the reader-inventory guard's
 * confinement rule holds. A failed answer insert removes the session (its answers
 * CASCADE) so no half-validated response persists. */
export async function insertSurveyResponse(
  supabase: QueryClient,
  input: {
    campaignId: string;
    submittedBy: string | null;
    sourceType: "public" | "internal" | "meeting" | "email";
    status: "pending" | "approved" | "rejected" | "flagged";
    respondentFingerprint: string | null;
    metadata: Record<string, unknown>;
    answers: SurveyAnswerInsert[];
  }
): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  const sessionResult = await supabase
    .from("engagement_survey_response_sessions")
    .insert({
      campaign_id: input.campaignId,
      respondent_fingerprint: input.respondentFingerprint,
      source_type: input.sourceType,
      status: input.status,
      submitted_by: input.submittedBy,
      metadata_json: input.metadata,
      created_by: null,
    })
    .select("id")
    .single();
  const session = sessionResult.data as { id: string } | null;
  if (sessionResult.error || !session) {
    return { ok: false, error: sessionResult.error?.message ?? "Failed to record survey response" };
  }

  if (input.answers.length > 0) {
    const rows = input.answers.map((answer) => ({
      session_id: session.id,
      question_id: answer.questionId,
      campaign_id: input.campaignId,
      question_type: answer.questionType,
      question_prompt_snapshot: answer.questionPromptSnapshot,
      answer_json: answer.answerJson,
      answer_text: answer.answerText,
    }));
    const answersResult = await supabase.from("engagement_survey_answers").insert(rows);
    if (answersResult.error) {
      await supabase
        .from("engagement_survey_response_sessions")
        .delete()
        .eq("id", session.id)
        .eq("campaign_id", input.campaignId);
      return { ok: false, error: answersResult.error.message };
    }
  }
  return { ok: true, sessionId: session.id };
}

export type SavedSurveyQuestion = SurveyQuestionRow & { options?: SurveyOptionRow[] };

/** JSON with object keys in one order, so equal settings always compare equal. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * WHAT MAKES TWO SAVED COPIES OF A QUESTION THE SAME QUESTION: its type, its
 * wording, its settings, and the choices offered (their ids and labels).
 *
 * Position is left out on purpose, for the question and for its choices. A
 * saved survey definition is campaign-wide: it changes when the closing date
 * moves, a translation is added or a question is reordered. None of those
 * change what a resident was asked, so none of them may split a question's
 * answers into separate result cards. A new scale, new wording or a different
 * set of choices does, and those answers stay apart.
 */
function savedQuestionSignature(question: SavedSurveyQuestion): string {
  const options = (question.options ?? [])
    .map((option) => [option.id, option.label] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return stableJson([question.id, question.question_type, question.prompt, question.config_json ?? {}, options]);
}

/** Full campaign survey aggregation: approved answers dispatched per question.
 *
 * Answers are grouped by the question AS IT WAS ASKED (`savedQuestionSignature`),
 * not by the campaign-wide saved definition they arrived under.
 *
 * `currentVersionId` is the campaign's `configuration_version_id`. When the
 * caller passes it, each card says whether it is the question as asked today
 * (`asked`), and cards follow the survey's order with a question's earlier
 * forms directly under its current one. Without it nothing is claimed about
 * which form is current.
 *
 * `error` is the first of the three reads that failed, and it is what makes
 * `approvedResponseCount` readable: a zero with an error is not a count, it is
 * the absence of one. A caller that renders the count without checking it is
 * telling a planner their campaign has no approved responses on the strength of
 * a query that never answered. */
export async function aggregateCampaignSurvey(
  supabase: QueryClient,
  campaignId: string,
  currentVersionId?: string | null
): Promise<{
  approvedResponseCount: number;
  questions: SurveyQuestionAggregation[];
  /** Saved versions with approved answers and two questions to compare, newest first. */
  comparable: SurveyComparisonVersion[];
  error: { message: string } | null;
}> {
  const [answers, approvedSessions, versions] = await Promise.all([
    loadApprovedSurveyAnswers(supabase, campaignId),
    loadSurveyResponseSessions(supabase, campaignId, { status: "approved" }),
    readEveryPage((from, to) => supabase.from("engagement_configuration_versions")
      .select("id, created_at, definition_json").eq("campaign_id", campaignId).order("id").range(from, to)),
  ]);
  if (!versions.complete) return { approvedResponseCount: approvedSessions.rows.length, questions: [], comparable: [], error: versions.error ?? { message: "Historical definitions unavailable" } };
  type Version = { id: string; created_at?: string | null; definition_json: { questions: SavedSurveyQuestion[] } };
  const versionById = new Map((versions.rows as Version[]).map(version => [version.id, version]));
  /** True when `a` was saved after `b`. The id settles a tie so the choice is repeatable. */
  const savedAfter = (a: Version, b: Version) => {
    const [at, bt] = [a.created_at ?? "", b.created_at ?? ""];
    return at === bt ? a.id > b.id : at > bt;
  };

  type Group = { version: Version | null; versionId: string | null; question: SavedSurveyQuestion | null; questionId: string | null; signature: string | null; answers: SurveyAnswerRow[] };
  const groups = new Map<string, Group>();
  for (const answer of answers.rows) {
    const versionId = answer.engagement_survey_response_sessions?.configuration_version_id ?? null;
    const version = versionId ? versionById.get(versionId) ?? null : null;
    const question = version?.definition_json.questions.find(saved => saved.id === answer.question_id) ?? null;
    const signature = question ? savedQuestionSignature(question) : null;
    // With no saved question there is nothing to compare, so those answers stay
    // grouped by the definition they arrived under, as before.
    const key = signature ?? JSON.stringify([versionId, answer.question_id, answer.question_prompt_snapshot ?? null, answer.question_type]);
    const group = groups.get(key) ?? { version, versionId, question, questionId: answer.question_id, signature, answers: [] };
    // The newest saved copy supplies the order choices are listed in.
    if (question && version && group.version && savedAfter(version, group.version)) {
      group.version = version; group.versionId = version.id; group.question = question;
    }
    group.answers.push(answer); groups.set(key, group);
  }

  const currentQuestions = currentVersionId ? versionById.get(currentVersionId)?.definition_json.questions ?? null : null;
  const currentSignatures = new Map((currentQuestions ?? []).map((question, index) => [question.id, { signature: savedQuestionSignature(question), index }]));
  const standing = (group: Group): { asked?: "now" | "changed" | "removed"; index: number; rank: number } => {
    if (!currentQuestions || !group.signature || !group.questionId) return { index: Number.MAX_SAFE_INTEGER, rank: 2 };
    const current = currentSignatures.get(group.questionId);
    if (!current) return { asked: "removed", index: Number.MAX_SAFE_INTEGER, rank: 1 };
    return current.signature === group.signature ? { asked: "now", index: current.index, rank: 0 } : { asked: "changed", index: current.index, rank: 1 };
  };

  const aggregated = [...groups.values()].map((group, arrival) => {
    const place = standing(group);
    if (!group.question) return { place, arrival, card: {
      questionId: group.questionId ?? "deleted", configurationVersionId: group.versionId, interpretationUnavailable: true,
      questionType: group.answers[0].question_type, family: SURVEY_QUESTION_TYPES[group.answers[0].question_type].family,
      prompt: group.answers[0].question_prompt_snapshot ?? "Historical question prompt unavailable",
      answeredCount: group.answers.length, aggregation: null,
    } satisfies SurveyQuestionAggregation };
    const card: SurveyQuestionAggregation = { ...aggregateSurveyQuestion(group.question, group.question.options ?? [], group.answers), configurationVersionId: group.versionId };
    if (place.asked) card.asked = place.asked;
    return { place, arrival, card };
  });
  // Survey order when it is known; otherwise the order answers arrived in.
  aggregated.sort((a, b) => a.place.index - b.place.index || a.place.rank - b.place.rank || a.arrival - b.arrival);
  const answered = new Set(answers.rows.map((answer) => answer.engagement_survey_response_sessions?.configuration_version_id));
  const comparable = [...versionById.values()]
    .filter((version) => answered.has(version.id) && comparableQuestions(version.definition_json).length > 1)
    .sort((a, b) => (savedAfter(a, b) ? -1 : 1))
    .map(({ id, created_at, definition_json }) => ({ id, created_at, questions: definition_json.questions }));
  return { approvedResponseCount: approvedSessions.rows.length, comparable, questions: aggregated.map(entry => entry.card), error: answers.error ?? approvedSessions.error ?? null };
}

/**
 * Two questions of one saved version, compared across its approved responses.
 * Each response is read once with its own answers, so a decision made during
 * the read cannot split it. Only the counted table leaves this function. The
 * caller must already have proved the reader may read this campaign's responses.
 */
export async function loadSurveyComparison(
  supabase: QueryClient,
  campaignId: string,
  { version, row, column }: { version: SurveyComparisonVersion; row: SavedSurveyQuestion; column: SavedSurveyQuestion }
): Promise<{ comparison: SurveyComparison | null; error: { message: string } | null }> {
  const { rows, error } = await pageSurveyRows<{ engagement_survey_answers: SurveyComparisonResponse["answers"] }>((from, to) =>
    supabase
      .from("engagement_survey_response_sessions")
      .select("id, engagement_survey_answers(question_id, answer_json)")
      .eq("campaign_id", campaignId)
      .eq("configuration_version_id", version.id)
      .eq("status", "approved")
      .in("engagement_survey_answers.question_id", comparisonQuestionIds(version, [row, column]))
      .order("id", { ascending: true })
      .range(from, to)
  );
  if (error) return { comparison: null, error };
  const responses = rows.map((session) => ({ answers: session.engagement_survey_answers }));
  return { comparison: compareSurveyQuestions(version, row, column, responses), error: null };
}

/** Idempotent public survey writes commit the session and all answers in one transaction. */
export async function insertRetryableSurveyResponse(supabase: SupabaseClient, input: Parameters<typeof insertSurveyResponse>[1] & { requestId?: string; requestHash: string; configurationVersionId?: string }) {
  const result = await supabase.rpc("submit_engagement_survey", {
    p_campaign: input.campaignId, p_request: input.requestId ?? null, p_hash: input.requestHash, p_version: input.configurationVersionId ?? null,
    p_session: { respondent_fingerprint: input.respondentFingerprint, submitted_by: input.submittedBy, status: input.status, metadata_json: input.metadata }, p_answers: input.answers,
  });
  return result.error || !result.data ? { ok: false as const, error: result.error?.message ?? "Survey could not be saved" } : { ok: true as const, sessionId: result.data as string };
}

/** Capability lookup returns a receipt only, never answers or private moderation. */
export async function loadSurveyRequestReceipt(supabase: QueryClient, campaignId: string, requestId: string) {
  return supabase.from("engagement_survey_response_sessions").select("id, request_sha256, created_at").eq("campaign_id", campaignId).eq("request_id", requestId).maybeSingle();
}

const SURVEY_REVIEW_PAGE_SIZE = 20;

/**
 * How many of a campaign's survey responses still need a reviewer: the same
 * waiting statuses as comments. A failed read answers with its error and no
 * count, because an unread queue is not an empty one. The caller must already
 * have proved the reader may see the campaign.
 */
export async function countWaitingSurveyResponses(
  supabase: QueryClient,
  campaignId: string
): Promise<{ count: number | null; error: { message: string } | null }> {
  const { count, error } = await supabase.from("engagement_survey_response_sessions").select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId).in("status", [...ENGAGEMENT_ITEM_ACTIONABLE_STATUSES]);
  if (error || typeof count !== "number") return { count: null, error: { message: error?.message ?? "Response count unavailable" } };
  return { count, error: null };
}

/**
 * One page of received survey responses, oldest first. Staff caller must
 * establish engagement.write before passing the privileged client.
 *
 * `waitingOnly` keeps to the responses that still need a person. `waitingTotal`
 * is always counted, so the heading can say how many wait in either view. A
 * page past the end answers with the last page: approving the only response on
 * page two must not leave the reviewer asking for a page that no longer exists.
 *
 * Each response's answers come back in the order its survey asked them, read
 * from the survey definition it was saved under.
 */
export async function loadSurveyReviewPage(supabase: QueryClient, campaignId: string, page: number, options: { waitingOnly?: boolean } = {}) {
  const [waiting, received] = await Promise.all([
    countWaitingSurveyResponses(supabase, campaignId),
    supabase.from("engagement_survey_response_sessions").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId),
  ]);
  if (waiting.count === null || received.error || received.count === null) return { error: waiting.error?.message ?? received.error?.message ?? "Response count unavailable" };

  const listed = options.waitingOnly ? waiting.count : received.count;
  const pageCount = Math.max(1, Math.ceil(listed / SURVEY_REVIEW_PAGE_SIZE));
  const shownPage = Math.min(page, pageCount - 1);
  const from = shownPage * SURVEY_REVIEW_PAGE_SIZE;
  let query = supabase.from("engagement_survey_response_sessions").select("id, status, submitted_by, source_type, moderation_notes, configuration_version_id, created_at, updated_at").eq("campaign_id", campaignId);
  if (options.waitingOnly) query = query.in("status", [...ENGAGEMENT_ITEM_ACTIONABLE_STATUSES]);
  const sessions = await query.order("created_at", { ascending: true }).order("id").range(from, from + SURVEY_REVIEW_PAGE_SIZE - 1);
  if (sessions.error || !sessions.data) return { error: sessions.error?.message ?? "Response list unavailable" };

  const ids = sessions.data.map((row) => row.id as string);
  type ReviewAnswer = { id: string; session_id: string; question_id: string | null } & Record<string, unknown>;
  const answers = ids.length ? await pageSurveyRows<ReviewAnswer>((first, last) => supabase.from("engagement_survey_answers").select("id, session_id, question_id, question_prompt_snapshot, question_type, answer_text, answer_json").eq("campaign_id", campaignId).in("session_id", ids).order("session_id").order("id").range(first, last)) : { rows: [], error: null };
  if (answers.error) return { error: answers.error.message };

  const versionIds = [...new Set(sessions.data.map((row) => row.configuration_version_id as string | null).filter((id): id is string => Boolean(id)))];
  const versions = versionIds.length ? await supabase.from("engagement_configuration_versions").select("id, definition_json").eq("campaign_id", campaignId).in("id", versionIds) : { data: [], error: null };
  if (versions.error) return { error: versions.error.message };
  const askedOrder = new Map(((versions.data ?? []) as { id: string; definition_json: { questions?: { id: string }[] } | null }[])
    .map((version) => [version.id, (version.definition_json?.questions ?? []).map((question) => question.id)]));
  const versionBySession = new Map(sessions.data.map((row) => [row.id as string, row.configuration_version_id as string | null]));
  /** A question the saved survey does not hold sorts after the ones it does. */
  const place = (answer: ReviewAnswer) => {
    const index = (askedOrder.get(versionBySession.get(answer.session_id) ?? "") ?? []).indexOf(answer.question_id ?? "");
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  return {
    sessions: sessions.data,
    answers: [...answers.rows].sort((a, b) => place(a) - place(b)),
    waitingTotal: waiting.count,
    receivedTotal: received.count,
    page: shownPage,
    pageCount,
  };
}

type CampaignPublicCopyRow = Record<string, unknown>;

/** Withdraw a public review file when any included public copy or thread parent is no longer publishable. */
export async function publicReviewStillCurrent(service: SupabaseClient, snapshot: EngagementReviewSnapshot): Promise<boolean> {
  async function matches(table: string, saved: CampaignPublicCopyRow[], fields: string[], state?: [string, string]): Promise<boolean> {
    for (let offset = 0; offset < saved.length; offset += 100) {
      const batch = saved.slice(offset, offset + 100);
      const projection = [...new Set(['id', ...fields, ...(state ? [state[0]] : []), ...(table === 'engagement_survey_response_sessions' ? ['metadata_json'] : [])])].join(',');
      const current = await (table === 'engagement_survey_response_sessions' ? service.from('engagement_survey_response_sessions').select(projection).eq('campaign_id', snapshot.campaign.id).in('id', batch.map(row => String(row.id))) : table === 'engagement_survey_answers' ? service.from('engagement_survey_answers').select(projection).eq('campaign_id', snapshot.campaign.id).in('id', batch.map(row => String(row.id))) : service.from(table).select(projection).eq('campaign_id', snapshot.campaign.id).in('id', batch.map(row => String(row.id))));
      if (current.error || !current.data || current.data.length !== batch.length) return false;
      const rows = current.data as unknown as CampaignPublicCopyRow[];
      if (table === 'engagement_survey_response_sessions' && rows.some(now => now.metadata_json === undefined
        || hasPrivateEngagementMetadata(now.metadata_json as Record<string, unknown> | null))) return false;
      if (batch.some(row => !rows.some(now => now.id === row.id && (!state || now[state[0]] === state[1]) && fields.every(field => JSON.stringify(now[field]) === JSON.stringify(row[field]))))) return false;
    }
    return true;
  }
  if (!await matches('engagement_public_items', snapshot.items, ['title','body','submitted_by','photo_path','parent_item_id','geometry','latitude','longitude','category_id'], ['status','approved'])) return false;
  const parents = [...new Set(snapshot.items.map(item => item.parent_item_id).filter(Boolean))].map(id => ({ id, parent_item_id: null }));
  if (!await matches('engagement_public_items', parents, ['parent_item_id'], ['status','approved'])) return false;
  if (!await matches('engagement_survey_response_sessions', snapshot.sessions, [], ['status','approved'])) return false;
  if (!await matches('engagement_survey_answers', snapshot.answers, ['session_id','question_id','question_prompt_snapshot','question_type','answer_text','answer_json'])) return false;
  if (snapshot.responses.length === 0) return true;
  const current = await loadPublishedCloseLoopEntries(service, snapshot.campaign.id);
  if (current.error) return false;
  const fields = ['theme_title','you_said','we_did','source_item_ids'] as const;
  return snapshot.responses.every(saved => current.rows.some(now => now.id === saved.id
    && fields.every(field => JSON.stringify(now[field]) === JSON.stringify(saved[field]))));
}

/** Staff-authorized callers inspect one attachment-bearing answer, never a campaign-wide raw feed. */
export async function loadSurveyAttachmentAnswer(service: SupabaseClient, campaignId: string, sessionId: string, answerId: string) {
 return service.from('engagement_survey_answers').select('answer_json').eq('id',answerId).eq('campaign_id',campaignId).eq('session_id',sessionId).maybeSingle();
}

/**
 * Every survey record of one campaign that can hold an uploaded file's path, as
 * one JSON text, for the photo sweep (photo-sweep.ts) to search. Answers and
 * the review history are both read: a redaction replaces the answer but keeps
 * the original, file path included, in the history. An unfinished read is an
 * error, because a missed record would let the sweep delete a kept photo.
 */
export async function loadSurveyFileReferenceText(
  service: Pick<SupabaseClient, "from">,
  campaignId: string
): Promise<{ text: string; error: null } | { text: null; error: { message: string } }> {
  const answers = await pageSurveyRows((from, to) =>
    service.from("engagement_survey_answers").select("id, answer_json").eq("campaign_id", campaignId).order("id", { ascending: true }).range(from, to)
  );
  if (answers.error) return { text: null, error: answers.error };
  const reviews = await pageSurveyRows((from, to) =>
    service.from("engagement_survey_review_history").select("id, before_json, after_json").eq("campaign_id", campaignId).order("id", { ascending: true }).range(from, to)
  );
  if (reviews.error) return { text: null, error: reviews.error };
  return { text: JSON.stringify([answers.rows, reviews.rows]), error: null };
}
