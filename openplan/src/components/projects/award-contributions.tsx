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
import { CONTRIBUTIONS_UNREAD, contributionTotals, type Contribution, type ContributionHistory } from "@/lib/grants/award-contributions";
import type { ComparableAward } from "@/lib/grants/award-handoff";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { formatMoney } from "@/lib/money/format";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { readTypedDecimal } from "@/lib/money/typed-amount";
import { formatFundingAwardMatchPostureLabel, fundingAwardMatchZeroOrBlankText } from "@/lib/programs/catalog";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

type Version = { workspaceId: string; projectId: string; expectedCount: number; expectedUpdatedAt: string };
type Command = Version & {
  requestId: string; corrects?: string; reason?: string; withdrawn?: true;
  contributor?: string; form?: string; status?: string; amount?: string;
  receivedAmount?: string; receivedOn?: string; reference?: string; evidence?: string;
};
type Props = {
  award: ComparableAward & { id: string; title: string; updated_at: string; project_id: string };
  /** Null when no award's contributions could be read, which the page says once. */
  history?: ContributionHistory | null; workspaceId: string; writer?: string; calendar: WorkspaceCalendar | null;
};

const NO_ENTRIES: ContributionHistory = { current: [], past: [], repeated: [] };
const AWARD_CHANGED = "The award changed. Check the figures above, then save again.";

export function AwardContributions(props: Props) {
  return <ContributionList key={props.writer ?? "reader"} {...props} />;
}

function ContributionList({ award, history, workspaceId, writer, calendar }: Props) {
  const { current, past, repeated } = history ?? NO_ENTRIES;
  const { currency, issuance, required, confirmed, received, inKind, difference } = contributionTotals(award, current, repeated);
  const money = (cents: bigint) => formatMoney(moneyFromCents(cents), { precision: "cents", currency });
  const split = (total: bigint, given: bigint) => inKind.confirmed && total
    ? `${money(total)} (cash ${money(total - given)}, in kind ${money(given)})` : money(total);
  const form = (row: Contribution) => row.form === "cash" ? "Cash" : "In kind";
  const amount = (row: Contribution, value: string) => formatMoney(value, { precision: "cents", currency: row.currency_code });
  const [edit, setEdit] = useState<{ version: Version; currency: string | null; row?: Contribution; withdraw?: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState<Command | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const held = useRef(false);
  const element = useRef<HTMLFormElement>(null);
  const opener = useRef<string | null>(null);
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  const region = useFocusNotice();
  const { today, refreshToday } = useReimbursementCalendarDay(calendar, !!edit);
  useLeaveWarning(!!edit && !retry);
  const key = `award-contribution:${writer}:${workspaceId}:${award.id}`;
  useEffect(() => {
    if (!writer) return;
    try {
      const saved = localStorage.getItem(key);
      if (saved) setRetry(JSON.parse(saved));
    } catch { setNotice("Check contribution history before trying your last save again."); }
  }, [key, writer]);
  useEffect(() => {
    if (edit) element.current?.querySelector("input")?.focus();
    else if (opener.current) document.getElementById(opener.current)?.focus();
  }, [edit]);

  // Save against the award as it is shown now. Another save on this page may have moved it since the form opened.
  const shown: Version = {
    workspaceId, projectId: award.project_id, expectedUpdatedAt: award.updated_at, expectedCount: current.length + past.length,
  };
  const moved = !!edit && !!history
    && (edit.version.expectedUpdatedAt !== shown.expectedUpdatedAt || edit.version.expectedCount !== shown.expectedCount);
  const blocked = !edit || !history ? "" : edit.row && !current.some(item => item.id === edit.row?.id)
    ? "This contribution was already corrected or withdrawn. Cancel and check the history."
    : !edit.withdraw && edit.currency !== currency ? "The award currency changed. Cancel and enter the amounts again." : "";
  const message = blocked || notice || (moved ? AWARD_CHANGED : "");

  const open = (id: string, row?: Contribution, withdraw?: boolean) => {
    opener.current = id;
    setNotice("");
    refusal.clear();
    setEdit({ row, withdraw, currency, version: shown });
  };
  async function send(command: Command) {
    if (!writer || sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice("");
    refusal.clear();
    try {
      const result = await sendRecoverableSave(`/api/funding-awards/${award.id}/contributions`, key, command, retry, writer);
      if (result.outcome === "unknown" && result.message) setNotice(result.message);
      if (result.outcome === "held" || result.outcome === "unknown") {
        if (result.outcome === "held") {
          held.current = true;
          setNotice("Retry the earlier save first. Your entry is still below.");
        }
        setRetry(result.outcome === "held" ? result.command : command);
        region.focus();
        return;
      }
      if (result.outcome === "refused") {
        const draft = !!edit && !held.current;
        if (!result.kept) { setRetry(null); held.current = false; }
        if (result.conflict) {
          setNotice(draft ? AWARD_CHANGED : "The award changed, so the earlier save was refused. Check the history, then enter it again.");
          region.focus();
          startRefresh(() => router.refresh());
          return;
        }
        if (retry || !refusal.refuse(result.body)) {
          setNotice(result.body.error ?? "Check the entry and try again.");
          region.focus();
        }
        return;
      }
      setRetry(null);
      if (!held.current) setEdit(null);
      setNotice(held.current ? "Earlier save confirmed. Check your entry below." : "Contribution saved.");
      held.current = false;
      region.focus();
      startRefresh(() => router.refresh());
    } finally { sending.current = false; setBusy(false); }
  }

  const row = edit?.row;
  async function submit(target: HTMLFormElement) {
    if (!edit || busy || retry) return;
    if (blocked) { refusal.refuse({ error: blocked }); return; }
    const fields = new FormData(target);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const base = { ...(history ? shown : edit.version), requestId: crypto.randomUUID(), ...(row ? { corrects: row.id, reason: text("reason") } : {}) };
    if (edit.withdraw && row) {
      if (await confirm({
        headline: "Withdraw contribution?", prompt: `${row.contributor} · ${amount(row, row.amount)}`,
        consequence: "The entry stays in the history and leaves the totals.", confirmLabel: "Withdraw contribution",
      })) await send({ ...base, withdrawn: true });
      return;
    }
    const value = readTypedDecimal(text("amount"), "contribution");
    const arrived = readTypedDecimal(text("receivedAmount"), "amount received");
    if (!value.ok || !value.value || !moneyCents(value.value)) {
      refusal.refuse({ field: "amount", error: value.ok ? "Enter more than zero." : value.message });
      return;
    }
    if (!arrived.ok) { refusal.refuse({ field: "receivedAmount", error: arrived.message }); return; }
    await send({
      ...base, contributor: text("contributor"), form: text("form"), status: text("status"), amount: value.value,
      receivedAmount: arrived.value ?? "0", receivedOn: text("receivedOn") || undefined,
      reference: text("reference"), evidence: text("evidence"),
    });
  }

  function describe(item: Contribution, superseded?: boolean) {
    return <>
      <p><strong>{item.contributor}</strong> · {form(item)} · {amount(item, item.amount)} · {item.status === "confirmed" ? "Confirmed" : "Proposed"}{superseded && " · Superseded"}</p>
      {item.received_on && <p>Received {amount(item, item.received_amount)} on {formatWorkDeadlineDate(item.received_on)}</p>}
      {item.reference && <p>Reference: {item.reference}</p>}
      {item.evidence && <p>Evidence: {item.evidence}</p>}
      {item.reason && <p>{item.withdrawn ? "Withdrawn" : "Corrected"} · {item.reason}</p>}
    </>;
  }
  // A form already open stays open, so a failed read does not lose what was typed.
  if (!history && !edit) return history === null ? null : <p role="alert">{CONTRIBUTIONS_UNREAD}</p>;
  const controls = writer && !edit && !retry && !busy && !refreshing;
  return <section aria-label={`Match contributions for ${award.title}`} className="min-w-0 space-y-2 border-t pt-3 text-sm [overflow-wrap:anywhere]" {...refusal.pressed}>
    <h4 className="font-semibold">Match contributions</h4>
    {!history ? <p>Match contributions could not be loaded. Your entry is still below.</p> : <>
      <p>Match required: {issuance === "rescinded" ? "award rescinded" : issuance === "unread" || !currency ? "unavailable"
        : required === null ? award.match_amount == null ? "not recorded" : fundingAwardMatchZeroOrBlankText() : money(required)} · Award match status: {formatFundingAwardMatchPostureLabel(award.match_posture)}</p>
      {currency && <p>Confirmed: {split(confirmed, inKind.confirmed)} · Received of that: {split(received, inKind.received)}
        {difference !== null && (difference < 0 ? ` · Above the requirement: ${money(-difference)}` : ` · Still needed: ${money(difference)}`)}</p>}
      {!current.length && <p className="text-muted-foreground">{past.length ? "No current contributions" : "No contributions recorded"}</p>}
      {current.map(item => <div key={item.id} className="border-t pt-2">
        {describe(item)}
        {item.currency_code !== currency && <p className="font-medium">Left out of totals. Check the currency ({item.currency_code}).</p>}
        {repeated.includes(item.id) && <p className="font-medium">This contributor and reference appear more than once. Excluded from totals until resolved.</p>}
        {controls && <div className="flex flex-wrap gap-2 print:hidden">
          {currency && <Button id={`correct-${item.id}`} size="sm" variant="link" aria-label={`Correct contribution from ${item.contributor}`}
            onClick={event => open(event.currentTarget.id, item)}>Correct</Button>}
          <Button id={`withdraw-${item.id}`} size="sm" variant="link" aria-label={`Withdraw contribution from ${item.contributor}`}
            onClick={event => open(event.currentTarget.id, item, true)}>Withdraw</Button>
        </div>}
      </div>)}
      {!!past.length && <details>
        <summary className="cursor-pointer">Contribution history</summary>
        {past.map(item => <div className="mt-2 text-muted-foreground" key={item.id}>
          {describe(item, !item.withdrawn)}
          <p>Recorded {formatWorkspaceRecordTime(item.recorded_at, calendar)}</p>
        </div>)}
      </details>}
    </>}
    {writer && <div className="space-y-2 print:hidden">
      <div ref={region.ref} tabIndex={-1}>
        {message && <p role="status">{message}</p>}
        {retry && <RetrySave what={retry.contributor ?? retry.reason} busy={busy} onRetry={() => void send(retry)} />}
      </div>
      {controls && currency && <Button id={`add-match-${award.id}`} size="sm" variant="outline" aria-label={`Add contribution to ${award.title}`}
        onClick={event => open(event.currentTarget.id)}>Add contribution</Button>}
      {edit && <form ref={element} onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={busy || !!retry || refreshing}>
          <legend className="font-medium">{row ? `${edit.withdraw ? "Withdraw" : "Correct"} contribution from ${row.contributor}` : "Add contribution"}</legend>
          {!edit.withdraw && <>
            <label className="col-span-full">Contributor<Input name="contributor" required maxLength={200} defaultValue={row?.contributor} /></label>
            <label>Form<select className="module-select" name="form" defaultValue={row?.form}>
              <option value="cash">Cash</option><option value="in_kind">In kind</option>
            </select></label>
            <label>Status<select className="module-select" name="status" defaultValue={row?.status}>
              <option value="proposed">Proposed</option><option value="confirmed">Confirmed</option>
            </select></label>
            {row && row.currency_code !== edit.currency && <p className="col-span-full">The original was in {row.currency_code}. Enter both amounts in {edit.currency}.</p>}
            <label>Amount ({edit.currency})<Input name="amount" inputMode="decimal" required defaultValue={row?.currency_code === edit.currency ? row?.amount : undefined} /></label>
            <label>Received to date ({edit.currency})<Input name="receivedAmount" inputMode="decimal" defaultValue={row?.currency_code === edit.currency ? row?.received_amount : undefined} /></label>
            <label>Date received<Input name="receivedOn" type="date" min="1900-01-01" max={today || undefined} onFocus={refreshToday} defaultValue={row?.received_on ?? ""} /></label>
            <label>Reference (optional)<Input name="reference" maxLength={200} defaultValue={row?.reference ?? ""} /></label>
            <label className="col-span-full">Evidence (required if confirmed)<Textarea name="evidence" maxLength={1000} defaultValue={row?.evidence ?? ""} /></label>
          </>}
          {row && <label className="col-span-full">Reason<Input name="reason" required maxLength={500} /></label>}
          <div className="col-span-full flex flex-wrap gap-2">
            <Button type="submit">{busy ? "Saving…" : edit.withdraw ? "Withdraw contribution" : row ? "Save correction" : "Save contribution"}</Button>
            <Button type="button" variant="outline" onClick={() => { setEdit(null); setNotice(""); refusal.clear(); }}>Cancel</Button>
          </div>
        </fieldset>
      </form>}
      {confirmDialog}
    </div>}
  </section>;
}
