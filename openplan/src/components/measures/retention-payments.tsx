"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReimbursementCalendarDay } from "@/components/invoicing/use-reimbursement-calendar-day";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave, useFocusNotice } from "@/components/ui/retry-save";
import { Textarea } from "@/components/ui/textarea";
import { dropKeptSave, sendRecoverableSave } from "@/lib/http/recoverable-save";
import { retentionBalance, type PaymentHistory } from "@/lib/measures/retention";
import { formatMoney } from "@/lib/money/format";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { readTypedDecimal } from "@/lib/money/typed-amount";
import { EARLIEST_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import type { ClaimDecisionClaim } from "./claim-decision-controls";
import { MeasureField } from "./measure-form-shell";

export type RetentionRecord = {
  payments: PaymentHistory | null;
  userId: string;
  workspaceId: string;
  canPay: boolean;
  references: Map<string, bigint>;
};
type Command = {
  requestId: string; expectedUpdatedAt: string; expectedCount: number;
  corrects?: string; withdrawn?: boolean; reason?: string;
  day?: string; amount?: string; reference?: string; note?: string;
};
type Edit = { original?: PaymentHistory[number]; withdraw?: boolean };
type Draft = Edit & Pick<Command, "expectedUpdatedAt" | "expectedCount">;
type Entry = Pick<Command, "corrects" | "withdrawn">;
const ACTIONS = {
  record: { save: "Save payment", saved: "Payment saved." },
  correct: { save: "Save correction", saved: "Correction saved." },
  withdraw: { save: "Withdraw payment", saved: "Payment withdrawn." },
};
const actionFor = (entry: Entry) => ACTIONS[entry.withdrawn ? "withdraw" : entry.corrects ? "correct" : "record"];

// An unreadable slot may belong to a different save. Never treat it as empty.
function readCommand(key: string): Command | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const command: Command = JSON.parse(raw);
  if (typeof command?.requestId !== "string" || !command.requestId) throw new Error("Missing payment request ID");
  return command;
}

export function RetentionPayments({ record, claim, measureId, currency, calendar, beginSave, clearReceipt }: {
  record: RetentionRecord; claim: ClaimDecisionClaim; measureId: string; currency: string;
  calendar?: WorkspaceCalendar | null;
  /** The claim keeps the confirmation while the payment history refreshes. */
  beginSave: (message: string) => { onSaved: () => void; finish: () => void };
  clearReceipt: () => void;
}) {
  const { payments, userId, workspaceId, references, canPay } = record;
  const balance = retentionBalance([{ retentionWithheld: claim.retentionWithheld, payments }]);
  const writable = canPay && !!claim.updatedAt && !!claim.paidOn && !claim.recordMismatch;
  const key = `measure-retention:${userId}:${workspaceId}:${measureId}:${claim.id}`;
  const router = useRouter();
  const refusal = useEntryRefusal();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [reference, setReference] = useState("");
  const [retries, setRetries] = useState<Command[]>([]);
  const retry = retries[0] ?? null;
  const [unprotected, setUnprotected] = useState(false);
  const [entryId, setEntryId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const sending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<string | null>(null);
  const region = useFocusNotice();
  const paymentCalendar = calendar?.source === "utc_fallback" ? { ...calendar, timeZone: EARLIEST_TIME_ZONE } : calendar;
  const { today, refreshToday } = useReimbursementCalendarDay(paymentCalendar ?? null, !!edit);
  const displaced = retries.some((command, index) => index > 0 && command.requestId === entryId);
  const separateEntry = !!edit && !!retry && retry.requestId !== entryId && !displaced;
  useLeaveWarning((!!retry && unprotected) || (!!edit && (!retry || separateEntry)));

  useEffect(() => {
    if (!canPay) return;
    const pending = new Map<string, Command>();
    try {
      for (const slot of [key, ...Object.keys(localStorage).filter(name => name.startsWith(key + ":"))]) {
        const command = readCommand(slot);
        if (command && !pending.has(command.requestId)) pending.set(command.requestId, command);
      }
    } catch {
      setNotice("Check the history before entering a payment again. The last save could not be read.");
    }
    if (pending.size) setRetries([...pending.values()]);
  }, [key, canPay]);

  // Keep displaced requests by ID. Only the shared save helper writes the current slot.
  useEffect(() => {
    if (!retries.length) return;
    function protect(event?: StorageEvent) {
      if (event?.key && event.key !== key && !event.key.startsWith(key + ":")) return;
      try {
        const current = readCommand(key);
        for (const command of retries) {
          if (current?.requestId === command.requestId) continue;
          const slot = key + ":" + command.requestId;
          const kept = readCommand(slot);
          if (kept?.requestId === command.requestId) continue;
          // Do not undo an explicit removal in another tab.
          if (kept || event?.newValue === null) return setUnprotected(true);
          localStorage.setItem(slot, JSON.stringify(command));
        }
        setUnprotected(false);
      } catch {
        setUnprotected(true);
      }
    }
    protect();
    window.addEventListener("storage", protect);
    return () => window.removeEventListener("storage", protect);
  }, [key, retries]);

  // Opening replaces the pressed button with the form, and Cancel puts the button back.
  useEffect(() => {
    if (edit) form.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    else if (opener.current) document.getElementById(opener.current)?.focus();
  }, [edit]);

  const money = (value: string | number) => formatMoney(value, { currency, precision: "cents" });
  const open = (next: Edit | null, from?: string) => {
    if (from) opener.current = from;
    clearReceipt();
    refusal.clear();
    setNotice("");
    setReference(next?.original?.reference ?? "");
    setEdit(next && claim.updatedAt && payments ? { ...next, expectedUpdatedAt: claim.updatedAt, expectedCount: payments.length } : null);
  };
  const sameReference = references.get(reference.trim());
  const original = edit?.original;
  const changed = edit && (edit.expectedUpdatedAt !== claim.updatedAt || edit.expectedCount !== payments?.length);
  const superseded = original && !payments?.some(p => p.id === original.id && p.current);
  const blocked = !balance || !!changed || !!superseded || (!original && !balance.held);
  const { save: saveLabel } = actionFor({ corrects: original?.id, withdrawn: edit?.withdraw });
  const describe = (entry: Command) => {
    const next = entry.withdrawn ? "" : `${money(entry.amount ?? "")} on ${entry.day}`;
    if (!entry.corrects) return `Record ${next}`;
    const target = payments?.find(p => p.id === entry.corrects);
    if (!target) return null;
    const previous = `${money(target.amount)} paid on ${target.day}`;
    return entry.withdrawn ? `Withdraw ${previous}` : `Correct ${previous} to ${next}`;
  };
  const retryLabel = retry && describe(retry);

  function prioritize(command: Command, pending: Command[]) {
    return [command, ...pending.filter(item => item.requestId !== command.requestId)];
  }

  function dismissRetry() {
    if (!retry || sending.current) return;
    try {
      const kept = readCommand(key) && dropKeptSave(key, retry);
      localStorage.removeItem(key + ":" + retry.requestId);
      const remaining = retries.slice(1);
      setRetries(kept ? prioritize(kept, remaining) : remaining);
      setNotice("");
    } catch {
      setUnprotected(true);
      setNotice("The browser could not dismiss this save. Check the payment history.");
    }
    region.focus();
  }

  async function retrySave() {
    if (!retry || !retryLabel) return;
    if (separateEntry && !await confirm({
      headline: "Discard the unsent entry?",
      prompt: `${retryLabel} for ${claim.recipientName}?`,
      consequence: "Only the earlier save will be sent. If it succeeds, your unsent entry will be lost.",
      confirmLabel: "Discard and retry", cancelLabel: "Keep entry",
    })) return;
    await send(retry);
  }

  async function send(command: Command) {
    if (sending.current) return;
    try {
      readCommand(key);
    } catch {
      setUnprotected(true);
      setNotice("The last save could not be read. Nothing was sent.");
      return;
    }
    sending.current = true;
    if (!retry) setEntryId(command.requestId);
    setBusy(true);
    setNotice("");
    refusal.clear();
    const { onSaved, finish } = beginSave(actionFor(command).saved);
    try {
      const result = await sendRecoverableSave(`/api/measures/${measureId}/claims/${claim.id}/retention`, key, command, retry, userId);
      if (retry && (result.outcome === "saved" || (result.outcome === "refused" && !result.kept))) {
        localStorage.removeItem(key + ":" + command.requestId);
      }
      if (result.outcome === "held" || result.outcome === "unknown") {
        setRetries(prioritize(result.outcome === "held" ? result.command : command, retries));
        region.focus();
      } else if (result.outcome === "refused") {
        if (!result.kept) setRetries(retries.slice(1));
        if (retry || !refusal.refuse(result.body)) {
          setNotice(result.body.error ?? "Check the payment and try again.");
          region.focus();
        }
      } else {
        setRetries(retries.slice(1));
        if (!displaced) {
          opener.current = null;
          setEdit(null);
        }
        onSaved();
        // Until the new history arrives, another payment would be refused as out of date.
        startRefresh(() => router.refresh());
      }
    } catch {
      setRetries(prioritize(command, retries));
      setNotice("The browser could not clear this save. Check the payment history before retrying.");
      region.focus();
    } finally {
      finish();
      sending.current = false;
      setBusy(false);
    }
  }

  async function submit(element: HTMLFormElement) {
    if (!edit || blocked || !writable || busy || retry) return;
    const fields = new FormData(element);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const amount = readTypedDecimal(text("amount"), "payment");
    if (!edit.withdraw && (!amount.ok || !amount.value || !moneyCents(amount.value))) {
      refusal.refuse({ field: "amount", error: amount.ok ? "Enter more than zero." : amount.message });
      return;
    }
    const command: Command = {
      requestId: crypto.randomUUID(), expectedUpdatedAt: edit.expectedUpdatedAt, expectedCount: edit.expectedCount,
      ...(original && { corrects: original.id, reason: text("reason") }),
      ...(edit.withdraw ? { withdrawn: true } : {
        day: text("day"), amount: amount.ok ? amount.value ?? "" : "", reference: reference.trim(), note: text("note"),
      }),
    };
    const confirmed = await confirm({
      headline: saveLabel,
      prompt: `${describe(command)} for ${claim.recipientName}?`,
      consequence: "The payment history will keep this entry.",
      confirmLabel: saveLabel, cancelLabel: "Keep editing", tone: "caution",
    });
    // A refresh may have blocked this draft while the confirmation was open.
    if (confirmed && submitButton.current?.disabled === false) await send(command);
  }

  const controls = writable && !edit && !retry && !busy && !refreshing;
  return <section ref={region.ref} tabIndex={-1} aria-label="Retention payments" className="mt-3 space-y-2 border-t pt-3 text-sm [overflow-wrap:anywhere]" {...refusal.pressed}>
    {!payments || !balance ? <p role="alert">Retention payments could not be loaded. Refresh the page.</p> : <>
      <p className="tabular-nums">{money(balance.withheld)} withheld · {money(balance.paid)} paid since{balance.held !== null && ` · ${money(balance.held)} still held`}</p>
      {balance.held === null && <p role="alert">Payments are more than the amount withheld. Check each payment.</p>}
      {!balance.paid && <p>No later payment recorded.</p>}
      {payments.map(p => <div key={p.id} className="space-y-1">
        <p>{p.day} · {p.year} · {money(p.amount)}{p.reference && ` · ${p.reference}`}
          {p.withdrawn ? " · Withdrawn" : !p.current ? " · Superseded" : p.corrects ? " · Corrected" : ""}</p>
        {p.note && <p>{p.note}</p>}
        {p.reason && <p>Reason · {p.reason}</p>}
        {p.current && controls && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" id={`${key}-correct-${p.id}`}
            onClick={event => open({ original: p }, event.currentTarget.id)}>Correct payment</Button>
          <Button size="sm" variant="ghost" id={`${key}-withdraw-${p.id}`}
            onClick={event => open({ original: p, withdraw: true }, event.currentTarget.id)}>Withdraw payment</Button>
        </div>}
      </div>)}
      {controls && !!balance.held && <Button size="sm" id={key + "-record"} onClick={event => open({}, event.currentTarget.id)}>Record retention payment</Button>}
      {writable && separateEntry && <p role="status">Your entry was not sent. Another save is pending.</p>}
      {displaced && <p role="status">Check this save first. You can then retry your earlier payment.</p>}
      {writable && retry && (retryLabel
        ? <RetrySave what={retryLabel} busy={busy} onRetry={() => void retrySave()} onDismiss={dismissRetry} />
        : <div role="alert">
            <p>The payment to change is missing from this history. Refresh before retrying.</p>
            <Button variant="outline" onClick={dismissRetry}>I checked, dismiss it</Button>
          </div>)}
    </>}
    {writable && edit && <form ref={form} onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
      {balance && changed && (!retry || separateEntry) && <div role="alert" className="mb-2">
        {superseded ? <p>This payment was already changed. Cancel this entry and check the latest payment.</p>
          : !original && !balance.held ? <p>No balance is available for a new payment. Check the payment history.</p>
          : <>
            <p>Review the updated claim and payment history before saving this entry.</p>
            {!retry && <Button type="button" variant="outline" disabled={busy} onClick={() => {
              if (payments && claim.updatedAt) setEdit({ ...edit, expectedCount: payments.length, expectedUpdatedAt: claim.updatedAt });
            }}>I reviewed changes</Button>}
          </>}
      </div>}
      <fieldset className="grid min-w-0 gap-3 md:grid-cols-2" disabled={busy || !!retry}>
        {original && <legend>{edit.withdraw ? "Withdraw" : "Correct"} {money(original.amount)} paid on {original.day}</legend>}
        {!edit.withdraw && <>
          <MeasureField label="Payment date" htmlFor={key + "-day"}>
            <Input id={key + "-day"} name="day" type="date" required min={claim.paidOn ?? undefined} max={today || undefined}
              onFocus={refreshToday} defaultValue={original?.day} />
          </MeasureField>
          <MeasureField label={`Amount (${currency})`} htmlFor={key + "-amount"}>
            <Input id={key + "-amount"} name="amount" type="text" inputMode="decimal" required defaultValue={original?.amount} />
          </MeasureField>
          <MeasureField label="Payment reference" htmlFor={key + "-reference"}>
            <Input id={key + "-reference"} name="reference" maxLength={200} value={reference} onChange={e => setReference(e.target.value)} />
            {sameReference !== undefined && <span role="status">Already recorded under this reference · {money(moneyFromCents(sameReference))}</span>}
          </MeasureField>
          <MeasureField label="Note" htmlFor={key + "-note"}>
            <Textarea id={key + "-note"} name="note" maxLength={1000} defaultValue={original?.note ?? ""} />
          </MeasureField>
        </>}
        {original && <MeasureField label="Reason" htmlFor={key + "-reason"}>
          <Textarea id={key + "-reason"} name="reason" required maxLength={500} />
        </MeasureField>}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button ref={submitButton} type="submit" disabled={blocked}>{busy ? "Saving…" : saveLabel}</Button>
          <Button type="button" variant="ghost" onClick={() => open(null)}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {retry && unprotected && <p role="alert">The browser may not have a copy of this payment. Leaving or reloading may lose it.</p>}
    {notice && <p role="status">{notice}</p>}
    {confirmDialog}
  </section>;
}
