"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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

type Session = { id: string; status: string; created_at: string; updated_at: string; configuration_version_id: string | null; source_type?: string | null; submitted_by?: string | null };
type Answer = {
  id: string;
  session_id: string;
  question_prompt_snapshot: string | null;
  answer_text: string | null;
  answer_json: unknown;
};
type HistoryEntry = { id: string; actor_id: string | null; recorded_at: string; reason: string; before_json: unknown; after_json: unknown };
type Decision = "approved" | "rejected";
type ReviewPage = { sessions: Session[]; answers: Answer[]; waitingTotal: number; receivedTotal: number; page: number; pageCount: number };

const NO_ANSWERS: Answer[] = [];
const DEFAULT_REPLACEMENT = "[Withheld following staff review]";
const SOURCES: Record<string, string> = { public: "Public survey", meeting: "Meeting", email: "Email", internal: "Staff entry" };
const STATUS_WORDS: Record<string, string> = { pending: "Waiting", flagged: "Flagged", approved: "Approved", rejected: "Withheld" };

/** The responses that still need a person, and so the only ones a shared decision may cover. */
function isWaiting(session: Session): boolean {
  return session.status === "pending" || session.status === "flagged";
}

function statusWord(status: unknown): string {
  return (typeof status === "string" && STATUS_WORDS[status]) || "Unknown";
}

function answerField(value: unknown, field: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[field] : undefined;
}

function versionKey(session: Session): string {
  return `${session.id}:${session.updated_at}`;
}

async function saveReview(campaignId: string, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(`/api/engagement/campaigns/${campaignId}/survey/review`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error("The server did not answer. Check this response before trying again.");
  });
  if (response.ok) return;
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  // The database refuses a version that is no longer current, in its own words.
  if (payload?.error?.startsWith("Survey response changed")) throw new Error("It changed after you opened it. Reload the page and read it again before you decide.");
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
    return <p className="text-muted-foreground">{answer.answer_text === null ? "This answer has no readable text." : "Left blank"}</p>;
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
  selected,
  reviewing,
  locked,
  onSelect,
  onReviewing,
  onReviewed,
}: {
  session: Session;
  answers: Answer[];
  campaignId: string;
  calendar: WorkspaceCalendar | null;
  selected: boolean;
  /** Being reviewed on its own, which keeps it out of a shared decision. */
  reviewing: boolean;
  /** A shared decision is being saved. */
  locked: boolean;
  onSelect: (selected: boolean) => void;
  onReviewing: (reviewing: boolean) => void;
  onReviewed: (decision: Decision) => void;
}) {
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [reason, setReason] = useState("");
  const [redactions, setRedactions] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hiddenCharacters = useMemo(
    () => answers.reduce((total, answer) => total + inspectHiddenCharacters(answer.answer_text ?? "").total, 0),
    [answers]
  );

  async function review(status: Decision) {
    setBusy(true);
    setError(null);
    try {
      await saveReview(campaignId, { sessionId: session.id, expectedUpdatedAt: session.updated_at, status, reason, redactions });
      onReviewed(status);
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

  const received = formatWorkspaceRecordTime(session.created_at, calendar);
  return (
    <article className={`min-w-0 space-y-3 rounded-lg border p-4 ${selected ? "border-primary bg-primary/5" : "border-border/70"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {isWaiting(session) ? (
          <input
            id={`select-${session.id}`}
            type="checkbox"
            className="h-4 w-4"
            checked={selected}
            disabled={reviewing || locked}
            onChange={(event) => onSelect(event.target.checked)}
          />
        ) : null}
        <h3 className="min-w-0 text-sm font-semibold">
          {isWaiting(session) ? (
            <label htmlFor={`select-${session.id}`} className="-ml-2 block cursor-pointer py-1 pl-2">Response received {received}</label>
          ) : (
            <>Response received {received}</>
          )}
        </h3>
        <StatusBadge tone={engagementStatusTone(session.status)}>{statusWord(session.status)}</StatusBadge>
      </div>
      {session.submitted_by ? <p className="break-words text-sm">Name given: <bdi>{session.submitted_by}</bdi></p> : null}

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

      <Details summary={hiddenCharacters > 0 ? `Record details, ${hiddenCharacters} hidden character${hiddenCharacters === 1 ? "" : "s"}` : "Record details"}>
        {() => (
          <>
            <p>Received {received}</p>
            <p>Source: {SOURCES[session.source_type ?? ""] ?? "Not recorded"}</p>
            {session.submitted_by ? <p className="break-words">Name given: <bdi>{session.submitted_by}</bdi></p> : null}
            <p className="break-all">Survey version {session.configuration_version_id ?? "not recorded"}</p>
            <Details summary="Inspect hidden characters">
              {() => {
                const fields = answers.flatMap((answer, index) => [
                  { label: `Question ${index + 1}`, text: answer.question_prompt_snapshot },
                  { label: `Answer ${index + 1}`, text: answer.answer_text },
                  { label: `Saved fields for answer ${index + 1}`, text: JSON.stringify(answer.answer_json) },
                ]);
                const flagged = fields.filter(({ text }) => text && inspectHiddenCharacters(text).total > 0);
                return flagged.length ? flagged.map(({ label, text }) => (
                  <EngagementTextInspection key={label} label={label} text={text ?? ""} />
                )) : <p>No hidden characters found.</p>;
              }}
            </Details>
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
            <Textarea autoFocus className="mt-1 min-h-16" maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {reviewing ? (
          <>
            <Button type="button" size="sm" disabled={busy || !reason.trim()} onClick={() => void review("approved")}>{busy ? "Saving…" : "Approve"}</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => void review("rejected")}>Withhold</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { onReviewing(false); setRedactions({}); }}>Cancel</Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => onReviewing(true)}>Review this response</Button>
        )}
        {history ? null : <Button type="button" size="sm" variant="ghost" onClick={() => void loadHistory()}>Review history</Button>}
      </div>
    </article>
  );
}

/** One reason and one decision for every ticked response. It holds the typed reason, so typing redraws no cards. */
function SharedDecision({
  count,
  selectable,
  progress,
  disabled,
  onSelectAll,
  onClear,
  onDecide,
}: {
  count: number;
  selectable: number;
  progress: string | null;
  disabled: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  /** Resolves true when every response was saved. */
  onDecide: (decision: Decision, reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const decide = async (decision: Decision) => {
    if (await onDecide(decision, reason)) setReason("");
  };
  return (
    <div className={count > 0 ? "space-y-2 rounded-lg border border-border p-3" : ""}>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled || count === selectable} onClick={onSelectAll}>Select all {selectable} on this page</Button>
        {count > 0 ? <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onClear}>Clear selection</Button> : null}
      </div>
      {count > 0 ? (
        <>
          <label className="block text-sm">
            Reason for the selected responses
            <Textarea className="mt-1 max-h-32 min-h-11" maxLength={2000} disabled={disabled} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={disabled || !reason.trim()} onClick={() => void decide("approved")}>{progress ?? `Approve ${count} selected`}</Button>
            <Button type="button" size="sm" variant="outline" disabled={disabled || !reason.trim()} onClick={() => void decide("rejected")}>Withhold {count} selected</Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function withMember(set: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (present) next.add(id);
  else next.delete(id);
  return next;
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
  /** Ticked responses, each as the exact version that was on screen when it was ticked. */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ message: string; failures: { id: string; text: string }[] } | null>(null);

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
        // The server answers with the last page when the one asked for is gone.
        setPage(result.page);
        setError(null);
        setAnsweredKey(requestKey);
      })
      .catch(() => fail("Survey responses could not be loaded."));
    return () => {
      active = false;
    };
  }, [campaignId, request, requestKey]);

  const selectable = (data?.sessions ?? []).filter((session) => isWaiting(session) && !reviewing.has(session.id));
  const chosen = selectable.filter((session) => ticked.has(versionKey(session)));

  /** Reads the list again, and the results lower on the page, which count approved responses only. */
  function reload() {
    setRevision((current) => current + 1);
    router.refresh();
  }

  function open(next: { page: number; showAll?: boolean }) {
    setTicked(new Set());
    setReviewing(new Set());
    setOutcome(null);
    setPage(next.page);
    if (next.showAll !== undefined) setShowAll(next.showAll);
  }

  /** Saves each ticked response in turn, against the version the reviewer read. */
  async function decideChosen(status: Decision, reason: string): Promise<boolean> {
    setOutcome(null);
    const failures: { id: string; text: string }[] = [];
    for (const [index, session] of chosen.entries()) {
      setProgress(`Saving ${index + 1} of ${chosen.length}…`);
      try {
        await saveReview(campaignId, { sessionId: session.id, expectedUpdatedAt: session.updated_at, status, reason });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "The review was not saved. Try again.";
        failures.push({
          id: session.id,
          text: `Response received ${formatWorkspaceRecordTime(session.created_at, calendar)}: ${message}`,
        });
      }
    }
    const saved = chosen.length - failures.length;
    setProgress(null);
    setTicked(new Set());
    setOutcome({
      message: `${saved} response${saved === 1 ? "" : "s"} ${status === "approved" ? "approved" : "withheld"}.${failures.length > 0 ? ` ${failures.length} not saved.` : ""}`,
      failures,
    });
    reload();
    return failures.length === 0;
  }

  const answersBySession = useMemo(() => {
    const grouped = new Map<string, Answer[]>();
    for (const answer of data?.answers ?? []) grouped.set(answer.session_id, [...(grouped.get(answer.session_id) ?? []), answer]);
    return grouped;
  }, [data]);

  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!outcome) return;
    // The decided card or its button is gone, or turned off, and focus with it. A reviewer who
    // has moved on to another response while the list reloads stays there.
    const active = document.activeElement;
    if (!active || active === document.body || active.matches(":disabled")) resultRef.current?.focus({ preventScroll: !loading });
  }, [outcome, loading]);
  const result = outcome ? (
        <div className="space-y-1 text-sm">
          <p role="status" ref={resultRef} tabIndex={-1} className="scroll-mt-24">{outcome.message}</p>
          {outcome.failures.length > 0 ? (
            <ul aria-label="Responses not saved" className="space-y-1 text-destructive">
              {outcome.failures.map((failure) => <li key={failure.id} className="break-words">{failure.text}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null;

  return (
    <section id="survey-review" className="module-section-surface scroll-mt-24 space-y-4" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="module-section-title">
          {data && data.receivedTotal > 0 ? `Survey responses: ${data.waitingTotal} waiting for review` : "Survey responses"}
        </h2>
        {data && data.receivedTotal > 0 ? (
          <Button type="button" size="sm" variant="outline" disabled={loading || progress !== null} onClick={() => open({ page: 0, showAll: !showAll })}>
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

      {selectable.length === 0 && result}

      {!data ? (
        error ? null : <p className="text-sm text-muted-foreground">Loading survey responses…</p>
      ) : data.receivedTotal === 0 ? (
        <p className="text-sm text-muted-foreground">No survey responses yet.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Only approved responses count in the results.</p>
          {data.sessions.length === 0 ? <p className="text-sm">Nothing is waiting for review.</p> : null}
          {selectable.length > 0 ? (
            <SharedDecision
              count={chosen.length}
              selectable={selectable.length}
              progress={progress}
              disabled={loading || progress !== null}
              onSelectAll={() => setTicked(new Set(selectable.map(versionKey)))}
              onClear={() => setTicked(new Set())}
              onDecide={decideChosen}
            />
          ) : null}
          {data.sessions.map((session) => (
            <Fragment key={versionKey(session)}>
              {session === selectable[0] && result}
              <ResponseCard
                session={session}
                answers={answersBySession.get(session.id) ?? NO_ANSWERS}
                campaignId={campaignId}
                calendar={calendar}
                selected={chosen.includes(session)}
                reviewing={reviewing.has(session.id)}
                locked={progress !== null}
                onSelect={(selected) => setTicked((current) => withMember(current, versionKey(session), selected))}
                onReviewing={(own) => {
                  setReviewing((current) => withMember(current, session.id, own));
                  setTicked((current) => withMember(current, versionKey(session), false));
                }}
                onReviewed={(decision) => {
                  setReviewing((current) => withMember(current, session.id, false));
                  setOutcome({ message: decision === "approved" ? "Response approved." : "Response withheld.", failures: [] });
                  reload();
                }}
              />
            </Fragment>
          ))}
          {data.pageCount > 1 ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Button type="button" size="sm" variant="outline" disabled={loading || progress !== null || data.page === 0} onClick={() => open({ page: data.page - 1 })}>Previous</Button>
              <span>Page {data.page + 1} of {data.pageCount}</span>
              <Button type="button" size="sm" variant="outline" disabled={loading || progress !== null || data.page + 1 >= data.pageCount} onClick={() => open({ page: data.page + 1 })}>Next</Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
