"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useReimbursementCalendarDay } from "@/components/invoicing/use-reimbursement-calendar-day";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave } from "@/components/ui/retry-save";
import { Textarea } from "@/components/ui/textarea";
import { dropKeptSave, sendRecoverableSave } from "@/lib/http/recoverable-save";
import { retentionBalance, type PaymentHistory } from "@/lib/measures/retention";
import { formatMoney } from "@/lib/money/format";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { readTypedDecimal } from "@/lib/money/typed-amount";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import type { ClaimDecisionClaim } from "./claim-decision-controls";
import { MeasureField } from "./measure-form-shell";

export type RetentionRecord = {
  payments: PaymentHistory | null;
  userId: string;
  references: Map<string, bigint>;
};
type Command = {
  requestId: string; expectedUpdatedAt: string; expectedCount: number;
  corrects?: string; withdrawn?: boolean; reason?: string;
  day?: string; amount?: string; reference?: string; note?: string;
};
type Edit = { original?: PaymentHistory[number]; withdraw?: boolean };

export function RetentionPayments({ record, claim, measureId, currency, canDecide, calendar }: {
  record: RetentionRecord; claim: ClaimDecisionClaim; measureId: string; currency: string;
  canDecide: boolean; calendar?: WorkspaceCalendar | null;
}) {
  const { payments, userId, references } = record;
  const balance = retentionBalance([{ retentionWithheld: claim.retentionWithheld, payments }]);
  const writable = canDecide && !!claim.updatedAt && !!claim.paidOn && !claim.recordMismatch;
  const key = `measure-retention:${userId}:${measureId}:${claim.id}`;
  const router = useRouter();
  const refusal = useEntryRefusal();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [reference, setReference] = useState("");
  const [retry, setRetry] = useState<Command | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const sending = useRef(false);
  const { today, refreshToday } = useReimbursementCalendarDay(calendar ?? null, !!edit);
  useLeaveWarning(!!edit && !retry);

  useEffect(() => {
    if (!writable) return;
    try {
      const pending = localStorage.getItem(key);
      if (pending) setRetry(JSON.parse(pending));
    } catch {
      setNotice("Check the history before entering a payment again. The last save could not be read.");
    }
  }, [key, writable]);

  if (!payments || !balance) return <p role="alert">Retention payments could not be loaded. Refresh the page.</p>;
  const money = (value: string | number) => formatMoney(value, { currency, precision: "cents" });
  const open = (next: Edit | null) => {
    refusal.clear();
    setNotice("");
    setReference(next?.original?.reference ?? "");
    setEdit(next);
  };
  const sameReference = references.get(reference.trim());
  const original = edit?.original;
  const saveLabel = edit?.withdraw ? "Withdraw payment" : original ? "Save correction" : "Save payment";
  const describe = (entry: Command) => entry.withdrawn ? "Withdraw retention payment" :
    `${entry.corrects ? "Correct" : "Record"} ${money(entry.amount ?? "")} on ${entry.day}`;

  async function send(command: Command) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice("");
    refusal.clear();
    try {
      const result = await sendRecoverableSave(`/api/measures/${measureId}/claims/${claim.id}/retention`, key, command, retry, userId);
      if (result.outcome === "held" || result.outcome === "unknown") {
        setRetry(result.outcome === "held" ? result.command : command);
      } else if (result.outcome === "refused") {
        if (!result.kept) setRetry(null);
        if (retry || !refusal.refuse(result.body)) setNotice(result.body.error ?? "Check the payment and try again.");
      } else {
        setRetry(null);
        setEdit(null);
        setSaved(true);
        setNotice("Payment saved. Refresh if the history does not update.");
        router.refresh();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function submit(form: HTMLFormElement) {
    if (!payments || !claim.updatedAt || busy || retry) return;
    const fields = new FormData(form);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const amount = readTypedDecimal(text("amount"), "payment");
    if (!edit?.withdraw && (!amount.ok || !amount.value || !moneyCents(amount.value))) {
      refusal.refuse({ field: "amount", error: amount.ok ? "Enter more than zero." : amount.message });
      return;
    }
    const command: Command = {
      requestId: crypto.randomUUID(), expectedUpdatedAt: claim.updatedAt, expectedCount: payments.length,
      ...(original && { corrects: original.id, reason: text("reason") }),
      ...(edit?.withdraw ? { withdrawn: true } : {
        day: text("day"), amount: amount.ok ? amount.value ?? "" : "", reference: reference.trim(), note: text("note"),
      }),
    };
    if (await confirm({
      headline: saveLabel,
      prompt: edit?.withdraw && original
        ? `Withdraw ${money(original.amount)} paid on ${original.day} for ${claim.recipientName}?`
        : `${describe(command)} for ${claim.recipientName}?`,
      consequence: "The payment history will keep this entry. The published page shows current payment dates and amounts.",
      confirmLabel: "Confirm payment", cancelLabel: "Keep editing", tone: "caution",
    })) await send(command);
  }

  const controls = writable && !edit && !retry && !busy && !saved;
  return <section aria-label="Retention payments" className="mt-3 space-y-2 border-t pt-3 text-sm [overflow-wrap:anywhere]" {...refusal.pressed}>
    <p className="tabular-nums">{money(balance.withheld)} withheld · {money(balance.paid)} paid since · {money(balance.held)} still held</p>
    {!balance.paid && <p>No later payment recorded.</p>}
    {payments.map(p => <div key={p.id} className="space-y-1">
      <p>{p.day} · {p.year} · {money(p.amount)}{p.reference && ` · ${p.reference}`}
        {p.withdrawn ? " · Withdrawn" : !p.current ? " · Superseded" : p.corrects ? " · Corrected" : ""}</p>
      {p.note && <p>{p.note}</p>}
      {p.reason && <p>Reason · {p.reason}</p>}
      {p.current && controls && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => open({ original: p })}>Correct payment</Button>
        <Button size="sm" variant="ghost" onClick={() => open({ original: p, withdraw: true })}>Withdraw payment</Button>
      </div>}
    </div>)}
    {controls && balance.held > 0 && <Button size="sm" onClick={() => open({})}>Record retention payment</Button>}
    {writable && retry && <RetrySave what={describe(retry)} busy={busy} onRetry={() => void send(retry)}
      onDismiss={() => setRetry(dropKeptSave(key, retry))} />}
    {writable && edit && <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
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
          <Button type="submit">{busy ? "Saving…" : saveLabel}</Button>
          <Button type="button" variant="ghost" onClick={() => open(null)}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {confirmDialog}
  </section>;
}
