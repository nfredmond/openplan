"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { engagementStatusTone } from "@/lib/engagement/catalog";
import { readStoredEngagementGeometry } from "@/lib/engagement/geometry";
import { inspectHiddenCharacters } from "@/lib/engagement/hidden-character-inspection";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { EngagementTextInspection } from "./engagement-text-inspection";
import { LocationDisplayMap } from "./location-display-map";
import { SurveyHistoricalAttachments, SurveyReviewAttachments } from "./survey-review-attachments";

type Session = { id: string; status: string; created_at: string; updated_at: string; configuration_version_id: string | null };
type Answer = {
  id: string;
  session_id: string;
  question_prompt_snapshot: string | null;
  answer_text: string | null;
  answer_json: unknown;
};
type HistoryEntry = { id: string; actor_id: string | null; recorded_at: string; reason: string; before_json: unknown; after_json: unknown };
type ReviewPage = { sessions: Session[]; answers: Answer[]; waitingTotal: number; receivedTotal: number; page: number; pageCount: number };

const NO_ANSWERS: Answer[] = [];
const DEFAULT_REPLACEMENT = "[Withheld following staff review]";
const STATUS_WORDS: Record<string, string> = { pending: "Waiting", flagged: "Flagged", approved: "Approved", rejected: "Withheld" };

function statusWord(status: unknown): string {
  return (typeof status === "string" && STATUS_WORDS[status]) || "Unknown";
}

function answerField(value: unknown, field: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[field] : undefined;
}

async function saveReview(campaignId: string, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(`/api/engagement/campaigns/${campaignId}/survey/review`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return;
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  throw new Error(payload?.error || "The review was not saved. Try again.");
}

/** Mounts its content only while open: a page can hold hundreds of answers. */
function Details({ summary, children }: { summary: string; children: () => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="min-w-0 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1 text-muted-foreground">{summary}</summary>
      {open ? <div className="mt-2 space-y-3 break-words">{children()}</div> : null}
    </details>
  );
}

function MapAnswer({ answer }: { answer: Answer }) {
  // A browser runs out of map canvases long before a page runs out of answers,
  // so each map is drawn only when asked for.
  const [open, setOpen] = useState(false);
  const rawNote = answerField(answer.answer_json, "note");
  const note = typeof rawNote === "string" ? rawNote : "";
  const items = useMemo(
    () => [{ id: answer.id, latitude: null, longitude: null, title: null, body: note || "Marked place", geometry: answerField(answer.answer_json, "geometry") }],
    [answer, note]
  );
  return (
    <div className="space-y-2">
      <p dir="auto" className="whitespace-pre-wrap break-words">{note || "Marked a place on the map"}</p>
      <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide map" : "Show on map"}
      </Button>
      {open ? <LocationDisplayMap items={items} /> : null}
    </div>
  );
}

function AnswerValue({ answer, campaignId }: { answer: Answer; campaignId: string }) {
  if (readStoredEngagementGeometry(answerField(answer.answer_json, "geometry"))) return <MapAnswer answer={answer} />;
  if (Array.isArray(answerField(answer.answer_json, "files"))) {
    return <SurveyReviewAttachments campaignId={campaignId} sessionId={answer.session_id} answerId={answer.id} value={answer.answer_json} />;
  }
  if (!answer.answer_text) {
    return <p className="text-muted-foreground">{answer.answer_text === null ? "This answer has no readable text. Open Details to see what was saved." : "Left blank"}</p>;
  }
  return <p dir="auto" className="whitespace-pre-wrap break-words" style={{ unicodeBidi: "plaintext" }}>{answer.answer_text}</p>;
}

function ReviewHistory({ entries, session, campaignId, calendar }: { entries: HistoryEntry[]; session: Session; campaignId: string; calendar: WorkspaceCalendar | null }) {
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">Not reviewed yet.</p>;
  return (
    <ul aria-label="Review history" className="space-y-3 text-sm">
      {entries.map((entry) => (
        <li key={entry.id} className="min-w-0 border-l-2 border-border pl-3">
          <p>
            {statusWord(answerField(entry.before_json, "status"))} to {statusWord(answerField(entry.after_json, "status"))}, {formatWorkspaceRecordTime(entry.recorded_at, calendar)}
          </p>
          <p className="break-words text-muted-foreground">{entry.reason}</p>
          <Details summary="Before and after">
            {() => (
              <>
                <p>Reviewer {entry.actor_id ?? "not recorded"}</p>
                <SurveyHistoricalAttachments campaignId={campaignId} sessionId={session.id} historyId={entry.id} value={entry.before_json} />
                <p className="whitespace-pre-wrap">Before: {JSON.stringify(entry.before_json, null, 2)}</p>
                <p className="whitespace-pre-wrap">After: {JSON.stringify(entry.after_json, null, 2)}</p>
              </>
            )}
          </Details>
        </li>
      ))}
    </ul>
  );
}

function ResponseCard({
  session,
  answers,
  campaignId,
  calendar,
  onReviewed,
}: {
  session: Session;
  answers: Answer[];
  campaignId: string;
  calendar: WorkspaceCalendar | null;
  onReviewed: () => void;
}) {
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState("");
  const [redactions, setRedactions] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hiddenCharacters = useMemo(
    () => answers.reduce((total, answer) => total + inspectHiddenCharacters(answer.answer_text ?? "").total, 0),
    [answers]
  );

  async function review(status: "approved" | "rejected") {
    setBusy(true);
    setError(null);
    try {
      await saveReview(campaignId, { sessionId: session.id, expectedUpdatedAt: session.updated_at, status, reason, redactions });
      onReviewed();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function loadHistory() {
    setError(null);
    try {
      const response = await fetch(`/api/engagement/campaigns/${campaignId}/survey/review?sessionId=${session.id}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
      setHistory(payload.history);
    } catch (cause) {
      setError((cause instanceof Error && cause.message) || "The review history could not be loaded. Try again.");
    }
  }

  function toggleReplacement(answerId: string, replace: boolean) {
    setRedactions((current) => {
      const next = { ...current };
      if (replace) next[answerId] = DEFAULT_REPLACEMENT;
      else delete next[answerId];
      return next;
    });
  }

  return (
    <article className="min-w-0 space-y-3 rounded-lg border border-border/70 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Response received {formatWorkspaceRecordTime(session.created_at, calendar)}</h3>
        <StatusBadge tone={engagementStatusTone(session.status)}>{statusWord(session.status)}</StatusBadge>
      </div>

      <dl className="space-y-3 text-sm">
        {answers.map((answer) => (
          <div key={answer.id} className="min-w-0">
            <dt dir="auto" className="break-words text-muted-foreground">{answer.question_prompt_snapshot ?? "Question wording not kept"}</dt>
            <dd className="mt-0.5 min-w-0 space-y-2">
              <AnswerValue answer={answer} campaignId={campaignId} />
              {reviewing ? (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={answer.id in redactions} onChange={(event) => toggleReplacement(answer.id, event.target.checked)} />
                  Replace this answer
                </label>
              ) : null}
              {reviewing && answer.id in redactions ? (
                <Textarea
                  aria-label={`Replacement for: ${answer.question_prompt_snapshot ?? "this answer"}`}
                  maxLength={8000}
                  value={redactions[answer.id]}
                  onChange={(event) => setRedactions({ ...redactions, [answer.id]: event.target.value })}
                />
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {answers.length === 0 ? <p className="text-sm text-muted-foreground">No answers in this response.</p> : null}

      <Details summary={hiddenCharacters > 0 ? `Details, ${hiddenCharacters} hidden character${hiddenCharacters === 1 ? "" : "s"}` : "Details"}>
        {() => (
          <>
            <p className="break-all text-xs">Response {session.id}</p>
            <p className="break-all text-xs">Survey version {session.configuration_version_id ?? "not recorded"}</p>
            {answers.map((answer) => (
              <div key={answer.id} className="space-y-2">
                {answer.question_prompt_snapshot !== null ? <EngagementTextInspection text={answer.question_prompt_snapshot} label="Retained survey question" /> : null}
                {answer.answer_text !== null ? <EngagementTextInspection text={answer.answer_text} label="Retained survey answer" /> : null}
                <EngagementTextInspection text={JSON.stringify(answer.answer_json) ?? "Typed answer fields unavailable"} label="Typed answer, JSON representation" />
              </div>
            ))}
          </>
        )}
      </Details>

      {history ? <ReviewHistory entries={history} session={session} campaignId={campaignId} calendar={calendar} /> : null}

      {reviewing ? (
        <div className="space-y-2">
          {Object.keys(redactions).length > 0 ? (
            <p className="text-xs text-muted-foreground">The original stays in the private review history. A replaced answer is left out of the results.</p>
          ) : null}
          <label className="block text-sm">
            Review reason
            <Textarea className="mt-1 min-h-16" maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {reviewing ? (
          <>
            <Button type="button" size="sm" disabled={busy || !reason.trim()} onClick={() => void review("approved")}>{busy ? "Saving…" : "Approve"}</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => void review("rejected")}>Withhold</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setReviewing(false); setRedactions({}); }}>Cancel</Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={() => setReviewing(true)}>Review this response</Button>
        )}
        {history ? null : <Button type="button" size="sm" variant="ghost" onClick={() => void loadHistory()}>Review history</Button>}
      </div>
    </article>
  );
}

export function SurveyReviewQueue({ campaignId, calendar = null }: { campaignId: string; calendar?: WorkspaceCalendar | null }) {
  const router = useRouter();
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<ReviewPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = `page=${page}${showAll ? "" : "&status=waiting"}`;
  const requestKey = `${request}#${revision}`;
  const [answeredKey, setAnsweredKey] = useState<string | null>(null);
  const loading = answeredKey !== requestKey;

  useEffect(() => {
    let active = true;
    const fail = (message: string) => {
      if (!active) return;
      setError(message);
      setAnsweredKey(requestKey);
    };
    void fetch(`/api/engagement/campaigns/${campaignId}/survey/review?${request}`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) return fail(result.error || "Survey responses could not be loaded.");
        if (!active) return;
        setData(result);
        setError(null);
        setAnsweredKey(requestKey);
      })
      .catch(() => fail("Survey responses could not be loaded."));
    return () => {
      active = false;
    };
  }, [campaignId, request, requestKey]);

  /** Reads the list again, and the results lower on the page, which count approved responses only. */
  function reload() {
    setRevision((current) => current + 1);
    router.refresh();
  }

  const answersBySession = useMemo(() => {
    const grouped = new Map<string, Answer[]>();
    for (const answer of data?.answers ?? []) grouped.set(answer.session_id, [...(grouped.get(answer.session_id) ?? []), answer]);
    return grouped;
  }, [data]);

  return (
    <section className="module-section-surface space-y-4" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="module-section-title">
          {data && data.receivedTotal > 0 ? `Survey responses: ${data.waitingTotal} waiting for review` : "Survey responses"}
        </h2>
        {data && data.receivedTotal > 0 ? (
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => { setShowAll(!showAll); setPage(0); }}>
            {showAll ? "Show waiting only" : `Show all ${data.receivedTotal}`}
          </Button>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          <p>{error}</p>
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => setRevision((current) => current + 1)}>Try again</Button>
        </div>
      ) : null}

      {!data ? (
        error ? null : <p className="text-sm text-muted-foreground">Loading survey responses…</p>
      ) : data.receivedTotal === 0 ? (
        <p className="text-sm text-muted-foreground">No survey responses yet.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Only approved responses count in the results.</p>
          {data.sessions.length === 0 ? <p className="text-sm">Nothing is waiting for review.</p> : null}
          {data.sessions.map((session) => (
            <ResponseCard
              key={`${session.id}:${session.updated_at}`}
              session={session}
              answers={answersBySession.get(session.id) ?? NO_ANSWERS}
              campaignId={campaignId}
              calendar={calendar}
              onReviewed={reload}
            />
          ))}
          {data.pageCount > 1 ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Button type="button" size="sm" variant="outline" disabled={loading || data.page === 0} onClick={() => setPage(data.page - 1)}>Previous</Button>
              <span>Page {data.page + 1} of {data.pageCount}</span>
              <Button type="button" size="sm" variant="outline" disabled={loading || data.page + 1 >= data.pageCount} onClick={() => setPage(data.page + 1)}>Next</Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
