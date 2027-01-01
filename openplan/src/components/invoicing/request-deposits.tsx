"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { formatCurrency } from "@/lib/grants/award-currency";
import { requestPosition, type BillingInvoiceRecordLike, type RequestReceipt } from "@/lib/invoicing/invoice-records";
import { readTypedDecimal } from "@/lib/money/typed-amount";
import { formatWorkspaceRecordTime, timeZoneInputLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { useReimbursementCalendarDay } from "./use-reimbursement-calendar-day";
import { RECEIPT_ENTRY_NOTICE } from "@/lib/invoicing/receipt-entry";

type Draft = {
  kind: RequestReceipt["kind"]; day: string; amount: string; disallowed: string; reference: string; note: string;
  corrects?: string; reason?: string; withdrawn?: true;
};
type Command = { requestId: string; seen: string; entry: { rows: (Draft | Pick<Draft, "withdrawn" | "corrects" | "reason">)[] } };
type Props = {
  invoice: BillingInvoiceRecordLike & { id: string; updated_at?: string | null };
  owner?: string; calendar: WorkspaceCalendar | null; totals: Record<string, string>;
};

function description(row: RequestReceipt) {
  return [row.kind === "payment" ? "Deposit" : "Released retention", formatWorkDeadlineDate(row.day),
    formatCurrency(row.amount), Number(row.disallowed) > 0 && `Not paid by the funder ${formatCurrency(row.disallowed)}`,
    row.reference, row.note].filter(Boolean).join(" · ");
}

/** Keep the editor mounted when a settlement removes a request from the overdue list.
 * A freshly loaded paid row has no draft and never appears in that list. */
export function DepositRegisterRow({ id, className, outsideFilter, before, deposits, children }: {
  id: string; className: string; outsideFilter?: boolean; before: ReactNode; deposits?: Props; children?: ReactNode;
}) {
  const [draft, setDraft] = useState<Draft[]>([]);
  if (outsideFilter && !draft.length) return null;
  return <li id={id} className={className}>
    {before}
    {deposits && <DepositEditor {...deposits} draft={draft} setDraft={setDraft} />}
    {children}
  </li>;
}

export function RequestDeposits(props: Props) {
  const [draft, setDraft] = useState<Draft[]>([]);
  return <DepositEditor {...props} draft={draft} setDraft={setDraft} />;
}

function DepositEditor({ invoice, calendar, owner, totals, draft, setDraft }: Props & {
  draft: Draft[]; setDraft: (rows: Draft[]) => void;
}) {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState<{ command: Command; own: boolean } | null>(null);
  const [reviewAfter, setReviewAfter] = useState<string | null>(null);
  const [seen, setSeen] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();
  const { pressed, clear, refuse } = useEntryRefusal();
  const { today, refreshToday } = useReimbursementCalendarDay(calendar, draft.length > 0);
  const key = `request-deposits:${owner}:${invoice.id}`;
  const pending = sending || refreshing;
  const history = invoice.request_receipts;
  if (!history) return <p role="alert">Deposits could not be loaded. Reload this page.</p>;
  const position = requestPosition(invoice);
  const payments = position.rows.some(row => row.kind === "payment");
  const writable = !RECEIPT_ENTRY_NOTICE && owner && invoice.updated_at && calendar;

  function add(kind: Draft["kind"], row?: RequestReceipt, withdraw = false) {
    if (!draft.length) {
      setSeen(invoice.updated_at!);
      setReviewAfter(null);
    }
    clear();
    setNotice("");
    setDraft([...draft, {
      kind, day: row?.day ?? refreshToday(), amount: row?.amount ?? "", disallowed: row?.disallowed ?? "",
      reference: row?.reference ?? "", note: row?.note ?? "",
      ...(row && { corrects: row.id, reason: "" }), ...(withdraw && { withdrawn: true }),
    }]);
  }

  async function send(command: Command) {
    clear();
    setError("");
    setSending(true);
    const outcome = await sendRecoverableSave(`/api/invoicing/invoices/${invoice.id}/receipts`, key, command, retry?.command ?? null, owner);
    setSending(false);
    if (outcome.outcome === "saved") {
      setRetry(null);
      if (retry && !retry.own && draft.length) {
        setReviewAfter(command.seen);
        setNotice("The earlier save went through. Your entries are still unsaved.");
      } else {
        setDraft([]);
        setNotice("Saved.");
      }
      refresh(() => router.refresh());
    } else if (outcome.outcome === "refused") {
      if (!outcome.kept) setRetry(null);
      if (retry || !refuse(outcome.body)) setError(outcome.body.error ?? "Check the deposit and try again.");
    } else if (outcome.outcome === "held") {
      setRetry({ command: outcome.command, own: false });
    } else {
      if (outcome.message) setError(outcome.message);
      setRetry(retry ?? { command, own: true });
    }
  }

  const review = draft.length > 0 && (reviewAfter !== null || seen !== invoice.updated_at);

  async function submit() {
    if (review || pending) return;
    const rows: Command["entry"]["rows"] = [];
    for (const [index, row] of draft.entries()) {
      if (row.withdrawn) {
        rows.push({ withdrawn: true, corrects: row.corrects, reason: row.reason });
        continue;
      }
      const entry = { ...row };
      for (const field of ["amount", "disallowed"] as const) {
        const parsed = readTypedDecimal(row[field], "amount");
        if (!parsed.ok) return refuse({ error: parsed.message, field: `${index}.${field}` });
        entry[field] = parsed.value ?? "0";
      }
      rows.push(entry);
    }
    if (draft.some(row => row.corrects) && !await confirm({
      headline: "Save these changes?", consequence: "The original entries stay in the history. The new entries replace them in the totals.",
      confirmLabel: "Save changes",
    })) return;
    await send({ requestId: crypto.randomUUID(), seen, entry: { rows } });
  }

  return <details className="mt-3 min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]"
    onToggle={event => {
      if (writable && event.currentTarget.open && !draft.length) {
        try {
          const command = JSON.parse(localStorage.getItem(key) ?? "null");
          setRetry(command ? { command, own: false } : null);
        } catch { setRetry(null); }
      }
    }} onClickCapture={pressed.onClickCapture} onSubmitCapture={pressed.onSubmitCapture}>
    <summary className="cursor-pointer font-medium">Deposits · Received so far {formatCurrency(position.received)}
      {invoice.status === "paid" ? ` · Still held ${formatCurrency(position.held)}` : ` · Still due ${formatCurrency(position.stillDue)}`}
    </summary>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!payments && <p>{invoice.status === "paid" ? "No deposit detail recorded" : "No deposits recorded"}</p>}
    {position.rows.map(row => <div key={row.id} className="space-y-1">
      <p>{description(row)}</p>
      {row.reference && <p>Total across requests for {row.reference} · {totals[row.id]}</p>}
      {writable && !retry && !draft.some(item => item.corrects === row.id) && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={pending} onClick={() => add(row.kind, row)}>Correct</Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => add(row.kind, row, true)}>Withdraw</Button>
      </div>}
    </div>)}
    {history.length > 0 && <details>
      <summary className="cursor-pointer">Deposit history</summary>
      {[...history].sort((a,b) => a.recorded_at.localeCompare(b.recorded_at) || a.line - b.line).map(row =>
        <p key={row.id}>{formatWorkspaceRecordTime(row.recorded_at, calendar)} · {row.withdrawn ? "Withdrawn" : row.corrects ? "Corrected" : "Recorded"} · {description(row)} {row.reason}</p>)}
    </details>}
    {owner && !writable && <p>{RECEIPT_ENTRY_NOTICE ?? "Reload this page before entering a deposit."}</p>}
    {writable && (retry ? <div>
      <p>Check whether the previous save went through.</p>
      <Button disabled={pending} onClick={() => send(retry.command)}>{pending ? "Checking…" : "Retry save"}</Button>
    </div> : <form className="space-y-2" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        {draft.map((row, index) => {
          const change = (patch: Partial<Draft>) => setDraft(draft.map((item, i) => index === i ? { ...item, ...patch } : item));
          const original = history.find(item => item.id === row.corrects);
          return <fieldset key={row.corrects ?? index} className="grid min-w-0 gap-2 border-t pt-2 sm:grid-cols-2">
            <legend>{original ? `${row.withdrawn ? "Withdraw" : "Correct"} · ${description(original)}` : row.kind === "payment" ? "Deposit" : "Released retention"}</legend>
            {!row.withdrawn && <>
              <label>Deposit date<Input type="date" value={row.day} required max={today} onFocus={refreshToday} onChange={e => change({ day: e.target.value })} /></label>
              <label>Amount received<Input name={`${index}.amount`} inputMode="decimal" value={row.amount} required onChange={e => change({ amount: e.target.value })} /></label>
              <label>Not paid by the funder<Input name={`${index}.disallowed`} inputMode="decimal" value={row.disallowed} onChange={e => change({ disallowed: e.target.value })} /></label>
              <label>Reference<Input maxLength={200} value={row.reference} onChange={e => change({ reference: e.target.value })} /></label>
              <label className="sm:col-span-2">Note or reason for short payment<Textarea maxLength={1000} value={row.note} onChange={e => change({ note: e.target.value })} /></label>
            </>}
            {row.corrects && <label>Reason for change<Input maxLength={500} required value={row.reason} onChange={e => change({ reason: e.target.value })} /></label>}
            <Button type="button" variant="outline" onClick={() => { clear(); setDraft(draft.filter(item => item !== row)); }}>Cancel entry</Button>
          </fieldset>;
        })}
        <div className="flex flex-wrap gap-2">
          {(invoice.status !== "paid" || draft.some(row => row.corrects && row.kind === "payment")) &&
            <Button type="button" variant="outline" onClick={() => add("payment")}>Record deposit</Button>}
          {invoice.status === "paid" && position.held > 0 &&
            <Button type="button" variant="outline" onClick={() => add("retention")}>Record released retention</Button>}
          {review && <div>
            <p>Check your entries against the latest deposits before saving.</p>
            {reviewAfter === invoice.updated_at
              ? <Button type="button" onClick={() => refresh(() => router.refresh())}>Refresh deposits</Button>
              : <Button type="button" onClick={() => {
                setSeen(invoice.updated_at!);
                setReviewAfter(null);
                setNotice("");
              }}>Review complete</Button>}
          </div>}
          {draft.length > 0 && <Button type="submit" disabled={review}>{pending ? "Saving…" : "Save entries"}</Button>}
        </div>
        {draft.length > 0 && <p>Dates use {timeZoneInputLabel(calendar)}.</p>}
      </fieldset>
    </form>)}
    {confirmDialog}
  </details>;
}
