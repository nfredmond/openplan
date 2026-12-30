"use client";

import { useRouter } from "next/navigation";
import { z } from "zod";
import { createContext, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type FormEventHandler, type ReactNode } from "react";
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
import { useKeptDraft } from "@/lib/ui/use-kept-draft";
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

// Keep only changed boxes, including explicit removals. The original cents let
// us distinguish a changed claim from an unrelated register update.
const costDraft = z.object({
  edits: z.record(z.string().uuid(), z.object({
    description: z.string(), value: z.string().nullable(),
    before: z.string().regex(/^\d+\.\d{2}$/).optional().nullable(),
  })),
  reason: z.string(),
});
type Edits = z.infer<typeof costDraft>["edits"];
function originalAmount(cents?: bigint) {
  return cents === undefined ? undefined : dollars(cents);
}

function matches(value: string | null, saved?: bigint) {
  if (value === null) return saved === undefined;
  const amount = typedCost(value);
  return amount !== null && moneyCents(amount) === saved;
}

const storage = (user: string, invoiceId: string) => `request-costs:${user}:${invoiceId}`;
function subscribe(check: () => void) {
  window.addEventListener("storage", check);
  return () => window.removeEventListener("storage", check);
}
const skipSubscription = () => () => {};

/** Grants also checks this tab's unsent edits. The register tracks them directly. */
export function useRetainedCostSave(invoiceId: string, viewerId?: string, includeDraft = true) {
  return useSyncExternalStore(viewerId ? subscribe : skipSubscription, () => {
    if (!viewerId) return false;
    const key = storage(viewerId, invoiceId);
    try { if (localStorage.getItem(key)) return true; } catch { /* Check this tab separately. */ }
    try { return includeDraft && !!sessionStorage.getItem(key); } catch { return false; }
  }, () => false);
}

/** Review and deletion share the row's cost checks and lock its inputs while saving. */
export const CostReview = createContext<{
  blocked: boolean;
  setMoving: (moving: boolean) => void;
  balancesChanged: () => void;
} | null>(null);

type RequestCostsProps = {
  invoiceId: string;
  projectId?: string | null;
  viewerId?: string;
  updatedAt?: string | null;
  canWrite: boolean;
  calendar: WorkspaceCalendar | null;
  children?: ReactNode;
};

export function RequestCosts(props: RequestCostsProps) {
  const scope = JSON.stringify([props.invoiceId, props.viewerId, props.canWrite]);
  return <CostPanel key={scope} {...props} />;
}

function CostPanel({ invoiceId, projectId, viewerId, updatedAt, canWrite, calendar, children }: RequestCostsProps) {
  const url = `/api/invoicing/invoices/${invoiceId}/costs`;
  const router = useRouter();
  const refusal = useEntryRefusal();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [record, setRecord] = useState<CostRecord | null>(null);
  const [owner, setOwner] = useState("");
  const [edits, setEdits] = useState<Edits>({});
  const [moving, setMoving] = useState(false);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [closedAt, setClosedAt] = useState<string>();
  const [invalidated, setInvalidated] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState<Command | null>(null);
  const [done, setDone] = useState("");
  const notice = useFocusNotice();
  const registered = useRef(updatedAt);
  const retained = useRetainedCostSave(invoiceId, viewerId ?? owner, false);
  const ownSave = useRef("");
  const { listed, released, unlisted } = record ? listedCosts(record) : { listed: new Map() as ReturnType<typeof listedCosts>["listed"], released: null, unlisted: BigInt(0) };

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
      if (saved.id !== invoiceId || !data.owner || (viewerId && data.owner !== viewerId)) throw new Error();
      const { listed: fresh, released: savedRelease } = listedCosts(saved);
      // Rebase only actual edits. An unchanged box must never replace a concurrent correction.
      const switched = owner && owner !== data.owner;
      setEdits(current => switched ? {} : Object.fromEntries(Object.entries(current).filter(([id, edit]) =>
        (!record || !matches(edit.value, listed.get(id)?.claimed)) && !matches(edit.value, fresh.get(id)?.claimed))));
      if (switched || savedRelease === reason.trim()) setReason("");
      setFailed(false);
      setRecord(saved);
      setOwner(data.owner);
      let kept: Command | null = null;
      try { kept = JSON.parse(localStorage.getItem(storage(data.owner, invoiceId)) ?? "null"); }
      catch { /* A blocked browser store cannot replace a retry held in memory. */ }
      setRetry(current => owner === data.owner ? current ?? kept : kept);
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
  function balancesChanged() {
    if (projectId) window.dispatchEvent(new CustomEvent(projectEvent, { detail: invoiceId }));
  }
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

  // A new tab may have only the durable retry, without this tab's original
  // edits. A replacement list from another version cannot tell us whether
  // an omission was a removal or someone else's addition. Require review.
  function recoverRefusal({ entry, seen }: Command) {
    if (!record || dirty || !entry || typeof entry !== "object") return;
    if ("release" in entry) {
      if (!released && typeof entry.release === "string") setReason(entry.release);
      return;
    }
    if (!Array.isArray(entry.lines) || entry.lines.some(line =>
      typeof line?.spendEntryId !== "string" || typeof line.amount !== "string")) return;
    const proposed = new Map(entry.lines.map(line => [line.spendEntryId, line.amount]));
    const recovered: Edits = {};
    for (const id of new Set([...listed.keys(), ...proposed.keys()])) {
      const saved = listed.get(id);
      const value = proposed.get(id) ?? null;
      if (matches(value, saved?.claimed)) continue;
      recovered[id] = {
        description: saved?.description ?? record.costs.find(cost => cost.id === id)?.description ?? "Unavailable cost",
        before: seen === record.seen ? originalAmount(saved?.claimed) : null,
        value,
      };
    }
    setEdits(recovered);
  }

  async function save(command: Command) {
    setPending(true);
    setProblem("");
    setDone("");
    refusal.clear();
    if (!retry) ownSave.current = command.requestId;
    const result = await sendRecoverableSave(url, storage(owner, invoiceId), command, retry, owner);
    if (result.outcome === "saved") {
      setRetry(null);
      if (ownSave.current === command.requestId) {
        setEdits({});
        setReason("");
      }
      balancesChanged();
      await load();
      refusal.say(ownSave.current === command.requestId ? "Saved." : "Earlier save confirmed.", text => { setDone(text); notice.focus(); });
      router.refresh();
    } else {
      if (result.outcome === "refused") {
        if (retry && !result.kept) recoverRefusal(command);
        setRetry(result.kept ? command : null);
        if (result.conflict) router.refresh();
        if (!refusal.refuse(result.body) || retry) setProblem(result.body.error ?? "Check the costs and try again.");
      } else {
        setRetry(result.outcome === "held" ? result.command : command);
      }
      setPending(false);
    }
  }

  const edit = canWrite && record?.canEdit;
  const release = canWrite && record?.canRelease && listed.size > 0 && !released;
  const choices = record?.readOnly ? [] : record?.costs ?? [];
  const available = choices.filter(cost => !cost.unavailable);
  const unavailable = choices.filter(cost => cost.unavailable);
  const draft = Object.fromEntries([...listed].map(([id, row]) => [id, dollars(row.claimed)]));
  const changes = Object.entries(edits).filter(([id, change]) => !record || !matches(change.value, listed.get(id)?.claimed));
  const conflicts = changes.filter(([id, change]) => !edit || change.before !== originalAmount(listed.get(id)?.claimed) ||
    (change.value !== null && !available.some(cost => cost.id === id)));
  for (const [id, change] of Object.entries(edits)) {
    if (change.value === null) delete draft[id];
    else draft[id] = change.value;
  }
  function changeCost({ id, description }: { id: string; description: string }, value: string | null) {
    setEdits({ ...edits, [id]: { description, value, before: originalAmount(listed.get(id)?.claimed) } });
  }
  function discard(id?: string) {
    const remaining = { ...edits };
    if (id) delete remaining[id];
    else setReason("");
    setEdits(id ? remaining : {});
    setProblem("");
    refusal.clear();
  }
  const dirty = changes.length > 0 || !!reason;
  const draftOwner = viewerId ?? owner;
  const kept = useKeptDraft(
    canWrite && draftOwner ? storage(draftOwner, invoiceId) : null,
    dirty ? { edits: Object.fromEntries(changes), reason } : null,
    value => {
      const restored = costDraft.safeParse(value);
      if (restored.success) {
        setEdits(restored.data.edits);
        setReason(restored.data.reason);
      }
    }
  );
  const obsoleteRelease = !!reason && !release;
  const lines = Object.entries(draft).map(([spendEntryId, raw]) => ({ spendEntryId, amount: typedCost(raw) ?? "" }));
  const remaining = record && !conflicts.length && lines.every(line => line.amount)
    ? lines.reduce((balance, line) => balance - moneyCents(line.amount), moneyCents(record.gross)) : null;

  async function submit() {
    if (!record || obsoleteRelease || conflicts.length || pending || moving || stale || invalidated) return;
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
  const unseen = !open && !!record && closedAt !== record.seen;
  const blocked = pending || moving || failed || invalidated || stale || unseen || dirty || !!retry || retained;
  const clearOnChange: FormEventHandler<HTMLElement> = refusal.pressed.onChangeCapture;
  const panel = <details className="my-3 min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]" {...refusal.pressed} onInputCapture={undefined}
    onChangeCapture={event => { clearOnChange(event); setDone(""); }}
    onToggle={event => {
      if (event.target !== event.currentTarget) return;
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open) setClosedAt(record?.seen);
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
      {canWrite && retained && !retry && !pending && <Button onClick={load}>Check previous save</Button>}
      {canWrite && retry ? <div>
        <p>Check whether the previous save went through.</p>
        <Button disabled={pending || moving} onClick={() => save(retry)}>{pending ? "Checking…" : "Retry save"}</Button>
      </div> : canWrite && (edit || release || dirty) && <fieldset disabled={pending || moving} className="min-w-0 space-y-3">
        {obsoleteRelease && <p role="alert">Costs can no longer be released. Your reason was {reason}.</p>}
        {conflicts.map(([id, change]) => <div key={id} role="alert">
          {change.before === null
            ? <p>{change.description} differs from the earlier attempt. {change.value === null ? "Check whether you intended a removal." : `Earlier amount: ${change.value}.`} Check the saved list before editing.</p>
            : <p>{change.description} changed or is unavailable. Your edit was {change.value === null ? "a removal" : change.value || "a blank amount"}.</p>}
          <Button type="button" variant="outline" aria-label={`Discard edit for ${change.description}`}
            onClick={() => discard(id)}>Discard edit</Button>
        </div>)}
        {release ? <label>Reason for release
          <Textarea name="release" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label> : edit && <>
          {!record.costs.length && !record.readOnly && <p>This project has no costs yet.</p>}
          {[...listed.values()].filter(row => !choices.some(cost => cost.id === row.id)).map(row =>
            <label key={row.id} className="block">
              <input type="checkbox" checked={Object.hasOwn(draft, row.id)}
                onChange={event => changeCost(row, event.target.checked ? dollars(row.claimed) : null)} /> Keep {row.description}
            </label>)}
          {available.map(cost => {
            const saved = listed.get(cost.id)?.claimed ?? BigInt(0);
            const selected = Object.hasOwn(draft, cost.id);
            const amount = selected ? typedCost(draft[cost.id]) : "0";
            return <div key={cost.id} className="space-y-1 border-t pt-2">
              <label className="block">
                <input type="checkbox" checked={selected}
                  onChange={event => changeCost(cost, event.target.checked ? dollars(saved || leftToClaim(cost)) : null)} /> {formatWorkDeadlineDate(cost.day)} · {cost.description} {cost.vendor} · {costMoney(moneyCents(cost.amount))}
                {cost.contract && <strong> · On a contract</strong>}
              </label>
              {selected && <label className="block">Amount claimed
                <Input name={cost.id} inputMode="decimal" value={draft[cost.id]}
                  onChange={event => changeCost(cost, event.target.value)} />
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
        {(release || (edit && (available.length > 0 || listed.size > 0))) &&
          <Button type="button" disabled={obsoleteRelease || !!conflicts.length || stale || invalidated} onClick={submit}>{pending ? "Saving…" : release ? "Release costs" : "Save costs"}</Button>}
        {dirty && <Button type="button" variant="outline" onClick={() => discard()}>Discard edits</Button>}
      </fieldset>}
    </>}
    {confirmDialog}
  </details>;
  return <CostReview.Provider value={{ blocked, setMoving, balancesChanged }}>
    {panel}
    {dirty && !kept && <p role="alert">This tab cannot keep your edits. Save them before leaving or changing the award link.</p>}
    {children}
  </CostReview.Provider>;
}
