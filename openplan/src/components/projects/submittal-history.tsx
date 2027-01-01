"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { useInlineFormFocus } from "./use-inline-form-focus";

import type { ReviewKind } from "@/lib/projects/record-status-transitions";
type Step = {
  id: string;
  step: number;
  kind: ReviewKind;
  cycle: number;
  from_cycle: number;
  from_submitted_at: string | null;
  day: string;
  agency: string | null;
  reference: string | null;
  return_reason: string | null;
  document_title: string | null;
  corrects: string | null;
  withdrawn: boolean;
  reason: string | null;
};
type Save = {
  requestId: string;
  seen: string;
  entry: {
    kind: ReviewKind;
    day?: string;
    agency?: string;
    reference?: string;
    returnReason?: string;
    corrects?: string;
    reason?: string;
    withdrawn?: boolean;
  };
};
type Recovery = { pending: Save[]; refused: Save[] };
type History = { userId: string; seen: string; steps: Step[] };
const label = { sent: "Sent", returned: "Returned", accepted: "Accepted" };
const field = "grid min-w-0 gap-1 text-xs font-semibold text-muted-foreground";
const keyFor = (userId: string, url: string) => `submittal-review:${userId}:${url}`;
function firstPending(command: Save, queue: Save[]) {
  return [command, ...queue.filter(item => item.requestId !== command.requestId)];
}
function ReviewDetails({ entry, steps }: { entry: Save["entry"]; steps: Step[] }) {
  return <>
    {entry.withdrawn ? "Withdrawal" : entry.corrects ? "Correction" : "Review"} · {label[entry.kind]}
    {entry.day && ` · ${formatWorkDeadlineDate(entry.day)}`}
    {entry.corrects && ` · Step ${steps.find(step => step.id === entry.corrects)?.step ?? entry.corrects}`}
    {[entry.agency, entry.reference, entry.returnReason, entry.reason].filter(Boolean).map((text, i) => <span key={i}> · {text}</span>)}
  </>;
}
const failed = "Review history could not be loaded. Try again.";
/** The steps that still stand, oldest first. */
function currentSteps(steps: Step[]) {
  const corrected = new Set(steps.map(step => step.corrects));
  return steps.filter(step => !corrected.has(step.id) && !step.withdrawn);
}

export function SubmittalHistory({ url, seen, kind, today, sentOn, timeZone, reviewCycle, agency, reference, canWrite, resending, onPlainEdit, onClose }: {
  url: string;
  seen?: string;
  /** The step to record, "undo" to withdraw a recorded acceptance, or null to read the history. */
  kind: ReviewKind | "undo" | null;
  today: string;
  /** The sent day already on the submittal. */
  sentOn: string | null;
  timeZone?: string;
  reviewCycle?: number;
  agency?: string | null;
  reference?: string | null;
  canWrite: boolean;
  resending: boolean;
  /** Change the status alone: this site keeps no history yet, or there is no acceptance to withdraw. */
  onPlainEdit: (seen: string | undefined, historyUnavailable: boolean) => void;
  onClose: (message?: string) => void;
}) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  const [history, setHistory] = useState<History | null>(null);
  const [original] = useState(seen);
  const [change, setChange] = useState<{ step: Step; withdraw: boolean } | null>(null);
  // Another tab can replace the shared copy even while this tab is retrying.
  // Keep every displaced request until its own outcome is known.
  const [{ pending, refused }, setRecovery] = useState<Recovery>({ pending: [], refused: [] });
  const retry = pending[0] ?? null;
  const [ownRequest, setOwnRequest] = useState<string | null>(null);
  const [otherSaved, setOtherSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const adding = kind === "undo" ? null : kind;
  const root = useRef<HTMLDivElement>(null);
  const plainEdit = useEffectEvent(onPlainEdit);
  // The button that opened this is gone, and the list has no field to take the focus.
  useEffect(() => { if (!adding) root.current?.focus(); }, [adding]);
  const focus = useInlineFormFocus<HTMLButtonElement>(Boolean(change), cancel);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch(url, { cache: "no-store" });
        const data: History & { notInstalled?: true; error?: string } = await response.json();
        if (!response.ok && data?.notInstalled) {
          if (!active) return;
          if (kind && canWrite) plainEdit(original, true);
          else setError(data.error ?? failed);
          return;
        }
        if (!response.ok || !Array.isArray(data?.steps) || !data.userId || !data.seen) throw new Error();
        if (!active) return;
        if (canWrite) {
          const key = keyFor(data.userId, url);
          try {
            const copy = localStorage.getItem(key);
            const stored: Recovery | Save[] = JSON.parse(sessionStorage.getItem(key) ?? "[]");
            // Older tabs kept just the queue. A refused draft must never enter it again.
            const { pending, refused } = Array.isArray(stored) ? { pending: stored, refused: [] } : stored;
            const requests = copy ? firstPending(JSON.parse(copy), pending) : pending;
            if (![...requests, ...refused].every(item => item.requestId && Object.hasOwn(label, item.entry.kind))) throw new Error();
            setRecovery({ pending: requests, refused });
            if (requests.length) { setHistory(data); return; }
          } catch {
            setError("Could not read pending saves. Check this browser’s site storage.");
            return;
          }
        }
        if (kind === "undo" && data.seen === original) {
          const last = currentSteps(data.steps).at(-1);
          if (last?.kind !== "accepted") return plainEdit(original, false);
          setChange({ step: last, withdraw: true });
        }
        setHistory(data);
      } catch {
        if (active) setError(failed);
      }
    }
    void load();
    return () => { active = false; };
  }, [url, attempt, canWrite, kind, original]);

  function cancel() {
    if (busy) return;
    refusal.clear();
    if (change && kind !== "undo") {
      setChange(null);
      setError("");
    } else onClose();
  }

  // Move a refused retry out of the queue and keep its text in the same tab, in one write.
  function remember(queue: Save[], drafts = refused) {
    if (!history) return;
    const key = keyFor(history.userId, url);
    const recovery = { pending: queue, refused: drafts };
    setRecovery(recovery);
    try {
      if (queue.length || drafts.length) sessionStorage.setItem(key, JSON.stringify(recovery));
      else sessionStorage.removeItem(key);
    } catch {
      setError("Keep this form open and copy your edits. This browser could not update the saved drafts.");
    }
  }

  async function save(command: Save) {
    if (!history || busy || !canWrite) return;
    setBusy(true);
    setError("");
    refusal.clear();
    const key = keyFor(history.userId, url);
    function unconfirmed() {
      if (retry) return;
      setOwnRequest(command.requestId);
      remember([command]);
    }
    try {
      const result = await sendRecoverableSave(url, key, command, retry, history.userId);
      if (result.outcome === "held") {
        remember(firstPending(result.command, pending));
        return;
      }
      if (result.outcome === "unknown" || (result.outcome === "refused" && result.kept)) {
        unconfirmed();
        if (result.outcome === "refused") setError(result.body.error ?? "Sign in again to retry.");
        else if (result.message) setError(result.message);
        return;
      }
      const remaining = pending.slice(1);
      const own = !retry || command.requestId === ownRequest;
      if (own) setOwnRequest(null);
      if (result.outcome === "refused") {
        if (retry || !refusal.refuse(result.body)) setError(result.body.error ?? "Check the entry and try again.");
        remember(remaining, retry ? firstPending(command, refused) : refused);
        return;
      }
      remember(remaining);
      if (remaining.length || (!own && action)) {
        setOtherSaved(true);
      } else {
        onClose("Review saved.");
        router.refresh();
      }
    } catch {
      unconfirmed();
    } finally {
      setBusy(false);
    }
  }

  const editing = change?.step;
  const action = editing?.kind ?? adding;
  const corrected = new Set(history?.steps.map(step => step.corrects));
  const current = currentSteps(history?.steps ?? []);
  const stale = otherSaved || (history && original !== history.seen);
  const again = resending || current.some(step => step.kind === "sent");
  // After a return or an acceptance this is a new send. Otherwise the day already on record stands.
  const newSend = resending || (current.length > 0 && current.at(-1)?.kind !== "sent");
  // A later send replaces the parent date, but keeps the previous round's last known date.
  const cycle = editing?.cycle ?? reviewCycle;
  const laterSend = editing && current.find(step => step.kind === "sent" && step.step > editing.step);
  const recorded = current.findLast(step => step.kind === "sent" && step.cycle === cycle && (!editing || step.step < editing.step));
  const responseMin = (action !== "returned" && action !== "accepted") ? null
    : recorded ? recorded.day
    : !laterSend && cycle === reviewCycle ? sentOn
    : editing && timeZone
      ? calendarDayOf(laterSend?.from_cycle === cycle ? laterSend?.from_submitted_at : editing.from_submitted_at, timeZone)
      : null;
  const startDay = editing?.day ?? (action === "sent" && !newSend && sentOn ? sentOn : today);
  const submitLabel = change?.withdraw ? "Withdraw step" : change ? "Save correction"
    : action === "sent" ? (again ? "Mark resubmitted" : "Mark submitted")
    : action === "returned" ? "Save return" : "Mark accepted";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !history || stale || retry) return;
    const values = new FormData(event.currentTarget);
    const text = (name: string) => String(values.get(name) ?? "").trim();
    if (change?.withdraw && !await confirm({
      headline: "Withdraw this step?",
      prompt: `${label[change.step.kind]} on ${formatWorkDeadlineDate(change.step.day)}`,
      consequence: "This reverses the review step and keeps it in the history.",
      confirmLabel: "Withdraw step",
    })) return;
    if (!change?.withdraw && !text("day")) {
      setError(action === "sent" ? "Enter the date it was sent." : "Enter a date.");
      return;
    }
    await save({
      requestId: crypto.randomUUID(), seen: history.seen,
      entry: {
        kind: action,
        ...(change ? { corrects: change.step.id, reason: text("reason"), withdrawn: change.withdraw } : {}),
        ...(!change?.withdraw ? {
          day: text("day"), agency: text("agency"), reference: text("reference"),
          ...(action === "returned" ? { returnReason: text("returnReason") } : {}),
        } : {}),
      },
    });
  }

  return (
    <div ref={root} tabIndex={-1} className="grid min-w-0 gap-2 text-sm focus:outline-none [overflow-wrap:anywhere]" {...refusal.pressed}
      onKeyDown={event => { if (!action && event.key === "Escape") cancel(); }}>
      {history && !adding ? (
        <ol className="grid gap-2">
          {history.steps.length === 0 ? <li>No review history recorded</li> : null}
          {history.steps.map(step => {
            const previous = corrected.has(step.id);
            const latest = current.at(-1)?.id === step.id;
            return (
              <li key={step.id} className="border-l-2 pl-3">
                <strong>{step.kind === "sent" && step.cycle > 1 ? "Sent again" : label[step.kind]}</strong>
                {" · "}{formatWorkDeadlineDate(step.day)} · Round {step.cycle}
                {step.withdrawn ? " · Withdrawn" : previous ? " · Superseded" : step.corrects ? " · Corrected" : ""}
                <p>{[step.agency, step.reference && `Ref ${step.reference}`, step.document_title].filter(Boolean).join(" · ")}</p>
                {step.return_reason ? <p>{step.return_reason}</p> : null}
                {step.reason ? <p>Reason for change · {step.reason}</p> : null}
                {canWrite && !previous && !step.withdrawn && !stale && !retry ? (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={!!change}
                      onClick={event => { focus.triggerRef.current = event.currentTarget; setDay(null); setChange({ step, withdraw: false }); }}>Correct</Button>
                    {latest ? <Button type="button" variant="ghost" size="sm" disabled={!!change}
                      onClick={event => { focus.triggerRef.current = event.currentTarget; setChange({ step, withdraw: true }); }}>Withdraw</Button> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
      {!history && !error ? <p role="status">Loading review history…</p> : null}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      {!history && error === failed ? <Button type="button" variant="outline" size="sm" onClick={() => { root.current?.focus(); setError(""); setAttempt(n => n + 1); }}>Try again</Button> : null}
      {stale && !retry ? <p role="alert">{otherSaved && action ? "The earlier review was saved. Your draft was not sent. Copy your edits before reloading." : "This submittal changed. Reload the page before saving."}</p> : null}
      {recorded && cycle === reviewCycle && sentOn && sentOn !== recorded.day && (!action || responseMin) ? (
        <p>Review history uses {formatWorkDeadlineDate(recorded.day)} as the sent date for this round. The submittal shows {formatWorkDeadlineDate(sentOn)}.</p>
      ) : null}
      {canWrite && history && refused.map(draft => (
        <div key={draft.requestId} className="grid min-w-0 gap-1">
          <p className="whitespace-pre-wrap">Refused draft · <ReviewDetails entry={draft.entry} steps={history.steps} /></p>
          <Button type="button" size="sm" variant="outline" disabled={busy}
            onClick={() => remember(pending, refused.filter(item => item.requestId !== draft.requestId))}>Dismiss draft</Button>
        </div>
      ))}
      {retry && canWrite ? (
        <div>
          <p role="alert">
            A save may have gone through. Retry it to check.{" "}
            <ReviewDetails entry={retry.entry} steps={history?.steps ?? []} />
            {action && !ownRequest && " Your draft has not been sent."}
          </p>
          <Button type="button" disabled={busy} onClick={() => void save(retry)}>{busy ? "Checking…" : "Retry save"}</Button>
        </div>
      ) : null}
      {action && canWrite ? (
        <form ref={focus.formRef} onKeyDown={focus.onKeyDown} onSubmit={submit} className="grid min-w-0 gap-2">
          {!change?.withdraw ? (
            <>
              <label className={field}>Date {action}
                <Input name="day" type="date" required min={responseMin ?? undefined} max={today} value={day ?? startDay} onChange={event => setDay(event.target.value)} disabled={busy || !!ownRequest} />
              </label>
              <label className={field}>Agency
                <Input name="agency" maxLength={200} defaultValue={(editing ? editing.agency : agency) ?? ""} disabled={busy || !!ownRequest} />
              </label>
              <label className={field}>Reference
                <Input name="reference" maxLength={200} defaultValue={(editing ? editing.reference : reference) ?? ""} disabled={busy || !!ownRequest} />
              </label>
              {action === "returned" ? <label className={field}>Reason for return
                <Textarea name="returnReason" required maxLength={2000} defaultValue={editing?.return_reason ?? ""} disabled={busy || !!ownRequest} />
              </label> : null}
            </>
          ) : null}
          {change ? <label className={field}>Reason for change
            <Textarea name="reason" required maxLength={500} disabled={busy || !!ownRequest} />
          </label> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy || !history || !!stale || !!retry}>{busy ? "Saving…" : submitLabel}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancel}>Cancel</Button>
          </div>
        </form>
      ) : <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancel}>Close history</Button>}
      {confirmDialog}
    </div>
  );
}
