"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { useInlineFormFocus } from "./use-inline-form-focus";

import type { ReviewKind } from "@/lib/projects/record-status-transitions";
type Step = {
  id: string;
  step: number;
  kind: ReviewKind;
  cycle: number;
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
type History = { userId: string; seen: string; steps: Step[] };
const label = { sent: "Sent", returned: "Returned", accepted: "Accepted" };
const field = "grid min-w-0 gap-1 text-xs font-semibold text-muted-foreground";
const keyFor = (userId: string, url: string) => `submittal-review:${userId}:${url}`;
const failed = "Review history could not be loaded. Try again.";
/** The steps that still stand, oldest first. */
function currentSteps(steps: Step[]) {
  const corrected = new Set(steps.map(step => step.corrects));
  return steps.filter(step => !corrected.has(step.id) && !step.withdrawn);
}

export function SubmittalHistory({ url, seen, kind, today, sentOn, agency, reference, canWrite, resending, onPlainEdit, onClose }: {
  url: string;
  seen?: string;
  /** The step to record, "undo" to withdraw a recorded acceptance, or null to read the history. */
  kind: ReviewKind | "undo" | null;
  today: string;
  /** The sent day already on the submittal. */
  sentOn: string | null;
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
  const [retry, setRetry] = useState<Save | null>(null);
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
        let copy: string | null = null;
        if (canWrite) {
          try {
            copy = localStorage.getItem(keyFor(data.userId, url));
            if (copy) setRetry(JSON.parse(copy));
          } catch {
            setError("Could not read pending saves. Check this browser’s site storage.");
          }
        }
        if (kind === "undo" && !copy && data.seen === original) {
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

  async function save(command: Save) {
    if (!history || busy || !canWrite) return;
    setBusy(true);
    setError("");
    refusal.clear();
    try {
      const result = await sendRecoverableSave(url, keyFor(history.userId, url), command, retry, history.userId);
      if (result.outcome === "saved") {
        onClose("Review saved.");
        router.refresh();
      } else if (result.outcome === "refused") {
        if (!result.kept) setRetry(null);
        if (retry || !refusal.refuse(result.body)) setError(result.body.error ?? "Check the entry and try again.");
      } else setRetry(result.outcome === "held" ? result.command : command);
    } catch {
      setRetry(command);
    } finally {
      setBusy(false);
    }
  }

  const editing = change?.step;
  const action = editing?.kind ?? adding;
  const corrected = new Set(history?.steps.map(step => step.corrects));
  const current = currentSteps(history?.steps ?? []);
  const stale = history && original !== history.seen;
  const again = resending || current.some(step => step.kind === "sent");
  // After a return or an acceptance this is a new send. Otherwise the day already on record stands.
  const newSend = resending || (current.length > 0 && current.at(-1)?.kind !== "sent");
  const legacySentDay = !editing && (action === "returned" || action === "accepted")
    && !current.some(step => step.kind === "sent") ? sentOn : null;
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
      {stale && !retry ? <p role="alert">This submittal changed. Reload the page before saving.</p> : null}
      {retry && canWrite ? (
        <div>
          <p role="alert">A save may have gone through. Retry it to check.</p>
          <Button type="button" disabled={busy} onClick={() => void save(retry)}>{busy ? "Checking…" : "Retry save"}</Button>
        </div>
      ) : null}
      {action && canWrite ? (
        <form ref={focus.formRef} onKeyDown={focus.onKeyDown} onSubmit={submit} className="grid min-w-0 gap-2">
          {!change?.withdraw ? (
            <>
              <label className={field}>Date {action}
                <Input name="day" type="date" required min={legacySentDay ?? undefined} max={today} value={day ?? startDay} onChange={event => setDay(event.target.value)} disabled={busy} />
              </label>
              <label className={field}>Agency
                <Input name="agency" maxLength={200} defaultValue={(editing ? editing.agency : agency) ?? ""} disabled={busy} />
              </label>
              <label className={field}>Reference
                <Input name="reference" maxLength={200} defaultValue={(editing ? editing.reference : reference) ?? ""} disabled={busy} />
              </label>
              {action === "returned" ? <label className={field}>Reason for return
                <Textarea name="returnReason" required maxLength={2000} defaultValue={editing?.return_reason ?? ""} disabled={busy} />
              </label> : null}
            </>
          ) : null}
          {change ? <label className={field}>Reason for change
            <Textarea name="reason" required maxLength={500} disabled={busy} />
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
