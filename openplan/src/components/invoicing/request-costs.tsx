"use client";

import { useRouter } from "next/navigation";
import { createContext, useEffect, useEffectEvent, useRef, useState, type FormEventHandler, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { useFocusNotice } from "@/components/ui/retry-save";
import { Textarea } from "@/components/ui/textarea";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { costMoney, costRecord, dollars, leftToClaim, listedCosts, type CostRecord } from "@/lib/invoicing/request-costs";
import { moneyCents } from "@/lib/money/optional-amount";
import { readTypedDecimal } from "@/lib/money/typed-amount";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

type Command = {
  requestId: string;
  seen: string;
  entry: { lines: { spendEntryId: string; amount: string }[] } | { release: string };
};

const UNAVAILABLE = { zero: "No amount", claimed: "Fully claimed", work_program: "On a work program claim" };
const READ_ONLY = {
  terms: "Not available for requests under award conditions.",
  currency: "Only requests in US dollars can list costs.",
  project: "This request has no project. Link an award that has one.",
};

function typedCost(raw: string) {
  const parsed = readTypedDecimal(raw, "amount claimed");
  return parsed.ok && parsed.value && /^\d{1,10}(\.\d{1,2})?$/.test(parsed.value) && moneyCents(parsed.value) > BigInt(0)
    ? parsed.value : null;
}

/** Only the status controls belonging to this row wait for its costs. */
export const CostReviewBlocked = createContext(false);

export function RequestCosts({ invoiceId, projectId, updatedAt, canWrite, calendar, children }: {
  invoiceId: string;
  projectId?: string | null;
  updatedAt?: string | null;
  canWrite: boolean;
  calendar: WorkspaceCalendar | null;
  children?: ReactNode;
}) {
  const url = `/api/invoicing/invoices/${invoiceId}/costs`;
  const router = useRouter();
  const refusal = useEntryRefusal();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [record, setRecord] = useState<CostRecord | null>(null);
  const [owner, setOwner] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [invalidated, setInvalidated] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState<Command | null>(null);
  const [done, setDone] = useState("");
  const notice = useFocusNotice();
  const registered = useRef(updatedAt);
  const storage = (user: string) => `request-costs:${user}:${invoiceId}`;

  async function load() {
    registered.current = updatedAt;
    setInvalidated(false);
    setPending(true);
    setProblem("");
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      const saved = costRecord.parse(data.record);
      if (saved.id !== invoiceId || !data.owner) throw new Error();
      const { listed } = listedCosts(saved);
      // Keep amounts being typed when something else on the request changed.
      if (owner !== data.owner || saved.readOnly !== record?.readOnly || record?.history.length !== saved.history.length) {
        setDraft(Object.fromEntries([...listed].map(([id, row]) => [id, dollars(row.claimed)])));
      }
      setFailed(false);
      setRecord(saved);
      setOwner(data.owner);
      try { setRetry(JSON.parse(localStorage.getItem(storage(data.owner)) ?? "null")); } catch { setRetry(null); }
    } catch {
      // Hide the stale list, but retain the basis for any unsaved amounts on retry.
      setFailed(true);
      setProblem("Costs could not be loaded. Try again.");
    } finally {
      setPending(false);
    }
  }

  // Another request can change the available balance without changing this invoice.
  const projectEvent = `request-costs-saved:${projectId}`;
  useEffect(() => {
    if (!open || !projectId) return;
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== invoiceId) setInvalidated(true);
    };
    window.addEventListener(projectEvent, changed);
    return () => window.removeEventListener(projectEvent, changed);
  }, [open, projectId, projectEvent, invoiceId]);

  // Coalesce register changes during a read. Our own post-save read may already match.
  const reload = useEffectEvent(() => {
    if (invalidated || record?.seen !== updatedAt) void load();
  });
  useEffect(() => {
    if (!open || pending || (!invalidated && registered.current === updatedAt)) return;
    registered.current = updatedAt;
    reload();
  }, [open, pending, invalidated, updatedAt]);

  async function save(command: Command) {
    setPending(true);
    setProblem("");
    setDone("");
    refusal.clear();
    const result = await sendRecoverableSave(url, storage(owner), command, retry, owner);
    if (result.outcome === "saved") {
      setRetry(null);
      setReason("");
      if (projectId) window.dispatchEvent(new CustomEvent(projectEvent, { detail: invoiceId }));
      await load();
      refusal.say("Saved.", text => { setDone(text); notice.focus(); });
      router.refresh();
    } else {
      if (result.outcome === "refused") {
        if (!result.kept) setRetry(null);
        if (!refusal.refuse(result.body) || retry) setProblem(result.body.error ?? "Check the costs and try again.");
      } else {
        setRetry(result.outcome === "held" ? result.command : command);
      }
      setPending(false);
    }
  }

  const { listed, released, unlisted } = record ? listedCosts(record) : { listed: new Map() as ReturnType<typeof listedCosts>["listed"], released: null, unlisted: BigInt(0) };
  const edit = canWrite && record?.canEdit;
  const release = canWrite && record?.canRelease && listed.size > 0 && !released;
  const choices = record?.readOnly ? [] : record?.costs ?? [];
  const available = choices.filter(cost => !cost.unavailable || Object.hasOwn(draft, cost.id));
  const unavailable = choices.filter(cost => !available.includes(cost));
  const lines = Object.entries(draft).map(([spendEntryId, raw]) => ({ spendEntryId, amount: typedCost(raw) ?? "" }));
  const remaining = record && lines.every(line => line.amount)
    ? lines.reduce((balance, line) => balance - moneyCents(line.amount), moneyCents(record.gross)) : null;

  async function submit() {
    if (!record) return;
    if (release) {
      if (!reason.trim()) return refusal.refuse({ field: "release", error: "Give a reason for releasing these costs." });
      if (!await confirm({
        headline: "Release these costs?",
        consequence: "Other requests can claim them. This request keeps its original list.",
        confirmLabel: "Release costs",
      })) return;
    } else {
      const invalid = lines.find(line => !line.amount);
      if (invalid) return refusal.refuse({ field: invalid.spendEntryId, error: "Enter a positive amount in dollars and cents." });
      if (remaining !== null && remaining < BigInt(0)) return refusal.refuse({ error: "Reduce the amounts to fit this request." });
    }
    await save({ seen: record.seen, requestId: crypto.randomUUID(), entry: release ? { release: reason.trim() } : { lines } });
  }

  const stale = Boolean(record && record.seen !== updatedAt);
  const blocked = pending || failed || invalidated || stale;
  const clearOnChange: FormEventHandler<HTMLElement> = refusal.pressed.onChangeCapture;
  const panel = <details className="my-3 min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]" {...refusal.pressed} onInputCapture={undefined}
    onChangeCapture={event => { clearOnChange(event); setDone(""); }}
    onToggle={event => {
      if (event.target !== event.currentTarget) return;
      setOpen(event.currentTarget.open);
      if (event.currentTarget.open && !pending) void load();
    }}>
    <summary className="cursor-pointer font-medium">Costs in this request</summary>
    <div ref={notice.ref} tabIndex={-1}>{done && <p role="status">{done}</p>}</div>
    {problem && <p role="alert">{problem}</p>}
    {pending && <p role="status">Checking costs…</p>}
    {failed && !pending && <Button onClick={load}>Try again</Button>}
    {!failed && !pending && stale && <Button onClick={() => router.refresh()}>Reload request</Button>}
    {!failed && record && <>
      {!listed.size && <p>No costs listed</p>}
      {[...listed.values()].map(row => <div key={row.id}>
        <strong>{costMoney(row.claimed)}</strong> · {formatWorkDeadlineDate(row.day)} · {row.description} {row.vendor}
        {row.warning && <p className="font-medium">{row.warning}</p>}
      </div>)}
      {listed.size > 0 && <p>Not linked to a cost: {costMoney(unlisted)}</p>}
      {released && <p>Costs released. {released}</p>}
      {record.history.length > 0 && <details>
        <summary>Cost history</summary>
        {record.history.map((row, index) => <p key={index}>
          <time dateTime={row.at}>{formatWorkspaceRecordTime(row.at, calendar)}</time> · {row.kind === "release"
            ? `Released. ${row.reason}` : `${row.description} · ${costMoney(moneyCents(row.amount))}`}
        </p>)}
      </details>}
      {canWrite && record.readOnly && <p>{READ_ONLY[record.readOnly]}{edit && listed.size > 0 && " Uncheck a cost to remove it."}</p>}
      {canWrite && retry ? <div>
        <p>Check whether the previous save went through.</p>
        <Button disabled={pending} onClick={() => save(retry)}>{pending ? "Checking…" : "Retry save"}</Button>
      </div> : (edit || release) && <fieldset disabled={pending} className="min-w-0 space-y-3">
        {release ? <label>Reason for release
          <Textarea name="release" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label> : <>
          {!record.costs.length && !record.readOnly && <p>This project has no costs yet.</p>}
          {[...listed.values()].filter(row => !choices.some(cost => cost.id === row.id)).map(row =>
            <label key={row.id} className="block">
              <input type="checkbox" checked={Object.hasOwn(draft, row.id)} onChange={event => {
                const next = { ...draft };
                if (event.target.checked) next[row.id] = dollars(row.claimed);
                else delete next[row.id];
                setDraft(next);
              }} /> Keep {row.description}
            </label>)}
          {available.map(cost => {
            const saved = listed.get(cost.id)?.claimed ?? BigInt(0);
            const selected = Object.hasOwn(draft, cost.id);
            const amount = selected ? typedCost(draft[cost.id]) : "0";
            return <div key={cost.id} className="space-y-1 border-t pt-2">
              <label className="block">
                <input type="checkbox" checked={selected} onChange={event => {
                  const next = { ...draft };
                  if (event.target.checked) next[cost.id] = dollars(saved || leftToClaim(cost));
                  else delete next[cost.id];
                  setDraft(next);
                }} /> {formatWorkDeadlineDate(cost.day)} · {cost.description} {cost.vendor} · {costMoney(moneyCents(cost.amount))}
                {cost.contract && <strong> · On a contract</strong>}
              </label>
              {selected && <label className="block">Amount claimed
                <Input name={cost.id} inputMode="decimal" value={draft[cost.id]}
                  onChange={event => setDraft({ ...draft, [cost.id]: event.target.value })} />
              </label>}
              {amount && <p>Left to claim: {costMoney(leftToClaim(cost, saved, moneyCents(amount)))}</p>}
            </div>;
          })}
          {unavailable.length > 0 && <details open={!available.length} className="border-t pt-2">
            <summary>Unavailable costs ({unavailable.length})</summary>
            {unavailable.map(cost => <p key={cost.id}>
              {formatWorkDeadlineDate(cost.day)} · {cost.description} {cost.vendor} · {costMoney(moneyCents(cost.amount))} · <strong>{UNAVAILABLE[cost.unavailable!]}</strong>
            </p>)}
          </details>}
          {remaining !== null && <p>{remaining < BigInt(0) ? "Over request" : "Unlisted amount"}: {costMoney(remaining < BigInt(0) ? -remaining : remaining)}</p>}
        </>}
        {(release || available.length > 0 || listed.size > 0) &&
          <Button type="button" onClick={submit}>{pending ? "Saving…" : release ? "Release costs" : "Save costs"}</Button>}
      </fieldset>}
    </>}
    {confirmDialog}
  </details>;
  return <CostReviewBlocked.Provider value={blocked}>{panel}{children}</CostReviewBlocked.Provider>;
}
