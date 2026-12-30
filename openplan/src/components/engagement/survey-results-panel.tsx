import { ShowAllRecords } from "@/components/projects/show-all-records";
import { StatusBadge } from "@/components/ui/status-badge";
import { ChartShareBar } from "@/components/ui/chart-share-bar";
import { budgetAmountWords, SURVEY_QUESTION_TYPES, SURVEY_SMALL_SAMPLE_N } from "@/lib/engagement/survey";
import type { SurveyQuestionAggregation } from "@/lib/engagement/survey-responses";

// Presentational only — the page computes aggregateCampaignSurvey() with a
// service-role client (the sensitive reads stay confined to survey-responses.ts).
//
// These cards show each answer's exact count, small ones too. They are on a
// staff page where every response can be opened, and reviewing responses needs
// the counts. The comparison table below hides small groups; why the two differ
// is written on `SurveyComparison`.

type Agg = { n: number; lowN: boolean };

function Bar({ label, value, pct, muted }: { label: string; value: string; pct: number; muted?: boolean }) {
  return <ChartShareBar label={label} valueText={value} fraction={pct} tone={muted ? "reference" : "series"} />;
}

function sharePrecision(shares: number[]): number {
  return shares.reduce((sum, share) => sum + Math.round(share * 100), 0) === 100 ? 0 : 1;
}

export function pctText(pct: number, digits = 0): string {
  return `${(pct * 100).toFixed(digits)}%`;
}

/** Written answers listed before the rest fold behind "Show all". */
const WRITTEN_ANSWERS_SHOWN = 10;
/** The most written answers one card puts on the page. The export has the rest. */
const WRITTEN_ANSWERS_ON_PAGE = 500;

/**
 * Where a card stands against the survey as it is today. One question keeps
 * one card until its wording, settings or choices change; answers given before
 * such a change stay on their own card, and this says which one that is.
 */
const ASKED_NOTE: Partial<Record<NonNullable<SurveyQuestionAggregation["asked"]>, string>> = {
  changed: "Answers from before this question was changed.",
  removed: "This question is no longer on the survey.",
};

function QuestionResult({ q }: { q: SurveyQuestionAggregation }) {
  const def = SURVEY_QUESTION_TYPES[q.questionType];
  const agg = q.aggregation as Agg;
  const lowN = agg?.lowN;

  return (
    <div className="module-record-row">
      <div className="module-record-kicker">
        <StatusBadge tone="info">{def?.label ?? q.questionType}</StatusBadge>
        <StatusBadge tone="neutral">{q.answeredCount} response{q.answeredCount === 1 ? "" : "s"}</StatusBadge>
      </div>
      <p className="mt-1 font-medium text-foreground">{q.prompt}</p>
      {q.asked && ASKED_NOTE[q.asked] ? <p className="mt-1 text-xs text-muted-foreground">{ASKED_NOTE[q.asked]}</p> : null}

      {lowN ? (
        <p className="mt-2 rounded-[0.5rem] border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-200">
          Only {agg.n} response{agg.n === 1 ? "" : "s"}. Fewer than {SURVEY_SMALL_SAMPLE_N} is too few to show a pattern.
        </p>
      ) : null}

      <div className="mt-3 space-y-2.5">{renderBody(q)}</div>
    </div>
  );
}

function WrittenAnswers({ texts, total }: { texts: string[]; total: number }) {
  const first = texts.slice(0, WRITTEN_ANSWERS_SHOWN);
  const rest = texts.slice(WRITTEN_ANSWERS_SHOWN, WRITTEN_ANSWERS_ON_PAGE);
  const notOnPage = total - first.length - rest.length;
  const item = (text: string, i: number) => <li key={i} className="break-words rounded-md border border-border/50 px-2 py-1">{text}</li>;
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      <ul className="space-y-1">{first.length === 0 ? <li>No responses yet.</li> : first.map(item)}</ul>
      {rest.length > 0 ? (
        <ShowAllRecords label={notOnPage > 0 ? `Show the first ${first.length + rest.length} of ${total}` : `Show all ${total}`}>
          <ul className="space-y-1">{rest.map((text, i) => item(text, i + first.length))}</ul>
        </ShowAllRecords>
      ) : null}
      {notOnPage > 0 ? <p className="text-xs">{notOnPage} more in Export survey answers.</p> : null}
    </div>
  );
}

function renderBody(q: SurveyQuestionAggregation) {
  if (q.interpretationUnavailable) return <p className="text-sm text-muted-foreground">The scale and choices these answers were given against were not kept, so they are not counted here. The answers are still in the review files.</p>;
  switch (q.questionType) {
    case "single_choice":
    case "multiple_choice": {
      const a = q.aggregation as { rows: { option_id: string; label: string; count: number; pct: number }[]; otherTexts: string[] };
      const digits = sharePrecision(a.rows.map((row) => row.pct));
      return (
        <>
          {a.rows.map((r) => (
            <Bar key={r.option_id} label={r.label} value={`${r.count} · ${pctText(r.pct, digits)}`} pct={r.pct} muted={r.count === 0} />
          ))}
          {a.otherTexts.length > 0 ? <p className="text-xs text-muted-foreground">“Other”: {a.otherTexts.slice(0, 5).join("; ")}{a.otherTexts.length > 5 ? "…" : ""}</p> : null}
        </>
      );
    }
    case "likert": {
      const a = q.aggregation as { mean: number | null; distribution: Record<number, number>; topBoxPct: number | null; labels?: string[] | null };
      const total = Object.values(a.distribution).reduce((s, c) => s + c, 0) || 1;
      const points = Object.keys(a.distribution);
      // The name staff typed for a point, as residents saw it, after its number.
      const pointName = (point: string) => {
        const typed = a.labels?.[Number(point) - 1]?.trim();
        return typed ? `${point} · ${typed}` : point;
      };
      const highest = a.labels?.[points.length - 1]?.trim();
      return (
        <>
          <p className="text-sm text-muted-foreground">Average <span className="font-semibold text-foreground">{a.mean?.toFixed(2) ?? "—"}</span>{a.topBoxPct !== null ? ` · ${pctText(a.topBoxPct)} chose ${highest ? `“${highest}”` : "the highest point"}` : ""}</p>
          {Object.entries(a.distribution).map(([point, count]) => (
            <Bar key={point} label={pointName(point)} value={String(count)} pct={count / total} muted={count === 0} />
          ))}
        </>
      );
    }
    case "rating": {
      const a = q.aggregation as { mean: number | null; min: number | null; max: number | null };
      return <p className="text-sm text-muted-foreground">Average <span className="font-semibold text-foreground">{a.mean?.toFixed(2) ?? "—"}</span>{a.min !== null ? ` · lowest ${a.min}, highest ${a.max}` : ""}</p>;
    }
    case "ranking": {
      const a = q.aggregation as { rows: { option_id: string; label: string; bordaScore: number; meanRank: number | null; timesRanked: number }[]; partialCoverage: boolean };
      const maxScore = Math.max(1, ...a.rows.map((r) => r.bordaScore));
      return (
        <>
          <p className="text-xs text-muted-foreground">A higher score means ranked higher more often.</p>
          {a.rows.map((r) => (
            <Bar key={r.option_id} label={r.label} value={`Score ${r.bordaScore}${r.meanRank !== null ? ` · average rank ${r.meanRank.toFixed(1)}` : ""}`} pct={r.bordaScore / maxScore} muted={r.timesRanked === 0} />
          ))}
          {a.partialCoverage ? <p className="text-xs text-muted-foreground">Some people ranked only part of the list. An option they left out gets no score from them.</p> : null}
        </>
      );
    }
    case "budget_allocation": {
      const a = q.aggregation as { rows: { option_id: string; label: string; totalAllocated: number; pctOfPool: number }[]; pool: number; unit: "usd" | "percent" | "points" };
      const digits = sharePrecision(a.rows.map((row) => row.pctOfPool));
      return (
        <>
          <p className="text-xs text-muted-foreground">{budgetAmountWords(a.pool, a.unit)} allocated across all responses.</p>
          {a.rows.map((r) => (
            <Bar key={r.option_id} label={r.label} value={`${budgetAmountWords(r.totalAllocated, a.unit)} · ${pctText(r.pctOfPool, digits)}`} pct={r.pctOfPool} muted={r.totalAllocated === 0} />
          ))}
        </>
      );
    }
    case "map_point": {
      const a = q.aggregation as { points: [number, number][]; clusterCount: number; described?: string[] };
      const described = a.described ?? [];
      return (
        <>
          {a.points.length > 0 || described.length === 0 ? (
            <p className="text-sm text-muted-foreground">{a.points.length} mapped point{a.points.length === 1 ? "" : "s"} in {a.clusterCount} area{a.clusterCount === 1 ? "" : "s"}, each about a third of a mile across.</p>
          ) : null}
          {described.length > 0 ? (
            <>
              <p className="text-sm text-muted-foreground">{described.length} described in words, not on the map:</p>
              <WrittenAnswers texts={described} total={described.length} />
            </>
          ) : null}
        </>
      );
    }
    case "free_text":
    case "file_upload": {
      const a = q.aggregation as { answered: number; sample: string[]; texts?: string[] };
      // Every approved answer, when the summary carries them; older summaries
      // carry only the first ten.
      return <WrittenAnswers texts={a.texts ?? a.sample} total={a.answered} />;
    }
    default:
      return null;
  }
}

export function EngagementSurveyResults({
  approvedResponseCount,
  waitingForReviewCount = 0,
  questions,
}: {
  approvedResponseCount: number;
  /** Responses staff have not decided on. They are not in these results. */
  waitingForReviewCount?: number;
  questions: SurveyQuestionAggregation[];
}) {
  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Survey results</p>
          <h2 className="module-section-title">Response summary</h2>
          <p className="module-section-description">
            {approvedResponseCount} approved response{approvedResponseCount === 1 ? "" : "s"}. These are the people who chose to answer, not a sample of the whole community.
            {waitingForReviewCount > 0
              ? ` ${waitingForReviewCount} more ${waitingForReviewCount === 1 ? "is" : "are"} waiting for review.`
              : ""}
          </p>
        </div>
      </div>
      <div className="mt-5 space-y-4">
        {questions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active survey questions.</p>
        ) : (
          questions.map((q) => <QuestionResult key={`${q.configurationVersionId ?? "unavailable"}:${q.questionId}:${q.prompt}`} q={q} />)
        )}
      </div>
    </article>
  );
}
