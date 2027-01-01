"use client";
import { WorkProgramAccess } from "./access";
import { useCallback, useEffect, useState, type SetStateAction } from "react";
import { closeoutActions, closeoutVersion, useActionNote, useReportingDraft } from "./reporting-drafts";
import { describeReadFailure } from "@/lib/http/request-failure";
import { Button } from "@/components/ui/button";
import { RetrySave } from "@/components/ui/retry-save";
import { EARLIER_SAVED, useHistoryRead, useWorkProgramSave } from "./use-work-program-save";
import { downloadText } from "@/lib/export/download";
import { carryoverAllocations, closeoutRefundBalance, closeoutClaimBalance, closeoutCommandSchema, initialCloseoutAssessment, type CloseoutAssessment, type CloseoutCommand, type CloseoutData } from "@/lib/programs/work-program/closeout";
import type { PeriodReport } from "@/lib/programs/work-program/reporting";
import { Field, SelectField } from "./fields";
import { formatMoney } from "@/lib/money/format";
import { entryName, TechnicalDetails, useSavedTime, workProgramWord } from "./display";

const buttonClass = "h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground";
type Props = { programId: string; userId: string; reports: PeriodReport[] };
export function CloseoutPanel(props: Props) {
  return <WorkProgramAccess section="reconciliation" userId={props.userId} programId={props.programId}><CloseoutPanelEditor key={`${props.userId}:${props.programId}`} {...props}/></WorkProgramAccess>;
}
function CloseoutPanelEditor({ programId, userId, reports }: Props) {
  const savedTime = useSavedTime();
  const [reportId, setReportId] = useReportingDraft("closeoutReport", ""), [data, setData] = useState<CloseoutData | null>(null);
  const [drafts, setDrafts] = useReportingDraft("reconciliations", []);
  const [initial, setInitial] = useState<CloseoutAssessment | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/programs/${programId}/work-program/closeout`, recoveryKey = `owp-closeout-pending:${userId}:${programId}`;
  const latest = data?.records.at(-1), approved = latest?.state === "approved" && latest.report_id === reportId;
  const version = latest?.version ?? 0;
  const closureVersion = data?.closures?.at(-1)?.version ?? 0;
  const noteScope = `closeout:${reportId}`;
  const { note, setNote, startAction, settleNote, available, previous } = useActionNote(
    `${noteScope}:${data?.sourceHash}`, closeoutVersion(version, closureVersion), noteScope);
  const { pending, restore, held, submit, message, setMessage, notice, refusal, guidance } = useWorkProgramSave(url, recoveryKey, userId, useReportingDraft("pendingCloseout", null), settleNote);
  const { read } = useHistoryRead<CloseoutData>();
  const load = useCallback(async (selected: string) => {
    setData(null);
    if (!selected) { setInitial(null); return; }
    const loaded = await read(`${url}?reportId=${selected}`);
    if (!loaded) return;
    const latest = loaded.records.at(-1);
    setData(loaded);
    setInitial(latest?.report_id === selected ? latest.content.assessment : initialCloseoutAssessment(loaded.source));
  }, [read, url]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(recoveryKey);
      if (raw) {
        const saved: CloseoutCommand = JSON.parse(raw);
        closeoutCommandSchema.parse(saved); // Validation trims evidence. Replay the original text.
        restore(saved);
        setReportId(current => current || saved.reportId);
      }
    } catch { setMessage("A save kept in this browser could not be read. Check below whether it was saved before you enter it again."); }
  }, [recoveryKey, restore, setMessage, setReportId]);
  useEffect(() => { let active = true; setBusy(true); void load(reportId).catch(error => { if (active) setMessage(describeReadFailure(error, "read the closeout")); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, [load, reportId, setMessage]);
  async function send(command: CloseoutCommand) {
    setBusy(true);
    try {
      if (!pending && command.kind === "save") {
        setDrafts(current => current.map(entry => entry.assessment === command.assessment ? { ...entry, requestId: command.requestId } : entry));
      }
      const result = await submit(command, () => {
        if (command.kind === "save") setDrafts(current => current.filter(entry => entry.requestId !== command.requestId));
      }, held && command.kind === "save" ? why => {
        // When the tab was full the refused request may be the only copy.
        const { reportId, sourceHash, expectedVersion: version, assessment, requestId } = command;
        setDrafts(current => {
          if (current.some(entry => entry.requestId === requestId)) return current;
          // A partial tab copy or a later edit can share the same source.
          const reviewOnly = current.some(entry => entry.reportId === reportId && entry.sourceHash === sourceHash && entry.version === version);
          return [...current, { reportId, sourceHash, version, assessment, requestId, reviewOnly }];
        });
        setMessage(why.error ?? "The retry was refused.");
        notice.focus();
      } : undefined);
      if (!result) return;
      // A fresh editor can read the result of a restored request. Keep an
      // existing assessment at its original source and version instead.
      if (held && (draft || reportId !== command.reportId)) {
        setMessage(EARLIER_SAVED + " Keep a copy of your changes before reloading reconciliation.");
        notice.focus();
        return;
      }
      const done = command.kind === "close_period" ? "Accounting period closed. Earlier approvals and open balances are kept." : command.kind === "reopen_period" ? "Accounting period reopened. Make corrections and get a new approval before closing it again." : `Saved reconciliation version ${result.body.version}. Earlier versions are kept.`;
      const text = await load(command.reportId).then(() => done, () => "Saved. Press Reload reconciliation to see it.");
      refusal.say(text, message => { setMessage(message); notice.focus(); });
    } finally { setBusy(false); }
  }
  const money = (amount: string | null) => formatMoney(amount, { precision: "cents", currency: data?.source.report.snapshot.baseline.content_json.currency, absent: "not known" });
  // Do not silently apply a draft to a new reconciliation or a changed source.
  const draft = drafts.find(entry => !entry.reviewOnly && entry.reportId === reportId && entry.sourceHash === data?.sourceHash && entry.version === version);
  const assessment = draft?.assessment ?? initial;
  function setAssessment(change: SetStateAction<CloseoutAssessment>) {
    if (!data || !assessment) return;
    const edited = { reportId, sourceHash: data.sourceHash, version, assessment: typeof change === "function" ? change(assessment) : change };
    setDrafts(current => [edited, ...current.filter(entry => entry !== draft)]);
  }
  const closure = data?.closures?.filter(row => row.period_id === data.source.report.period_id).at(-1), closed = closure?.kind === "close_period";
  const approvalKind = approved ? "reopen" : "approve", approvalAction = closeoutActions[approvalKind];
  const closureKind = closed ? "reopen_period" : "close_period", closureAction = closeoutActions[closureKind];
  const dirty = JSON.stringify(assessment) !== JSON.stringify(latest?.content.assessment);
  const base = (requestId: string = crypto.randomUUID()) => ({ requestId, reportId, expectedVersion: version, sourceHash: data!.sourceHash });
  const claimChange = (index: number, change: Partial<CloseoutAssessment["claims"][number]>) => setAssessment(current => current && ({ ...current, claims: current.claims.map((row, i) => i === index ? { ...row, ...change } : row) }));
  const workChange = (index: number, change: Partial<CloseoutAssessment["work"][number]>) => setAssessment(current => current && ({ ...current, work: current.work.map((row, i) => i === index ? { ...row, ...change } : row) }));
  return <section {...refusal.pressed} id="closeout-reconciliation" className="min-w-0 space-y-4 rounded-xl border p-4">
    <h3 className="text-xl font-semibold">Closeout decisions</h3>
    <p className="text-sm">Match receipts, commitments and refunds, then say what happens to unfinished work. Closing the period below locks its entries. Nothing here adds costs.</p>
    <fieldset disabled={busy || !!pending} className="min-w-0"><SelectField label="Reconciliation source report" value={reportId} onChange={setReportId}><option value="">Select an issued management report</option>{reports.map(report => <option key={report.id} value={report.id}>{report.snapshot.period.name} · version {report.version}</option>)}</SelectField></fieldset>
    <Button className={buttonClass} variant="outline" disabled={busy || !reportId} onClick={() => { setBusy(true); setMessage(""); void load(reportId).catch(error => setMessage(describeReadFailure(error, "read the closeout"))).finally(() => setBusy(false)); }}>Reload reconciliation</Button>
    <div ref={notice.ref} tabIndex={-1} className="space-y-3">{message && <p role="status" className="break-words rounded-lg border p-3">{message}</p>}
    {data && pending && <RetrySave what={guidance} busy={busy} onRetry={() => void send(pending)}/>}</div>
    {data && data.source.report.id === reportId && assessment && <>
      <p>Version {data.source.report.snapshot.baseline.revision}. Report through {data.source.report.snapshot.period.ends_on}. {latest ? `Latest reconciliation: version ${latest.version}, ${workProgramWord(latest.state)}.` : "No reconciliation saved yet."}</p>
      {data.source.report.snapshot.period.ends_on !== data.source.report.snapshot.baseline.content_json.periodEnd && <p role="status">The report ends before the cycle does, so this is not final.</p>}
      {latest && latest.source_hash !== data.sourceHash && <p role="status">Entries changed after this was saved. Reopen it if it was approved, check it again and save a new version.</p>}
      {drafts.map(entry => entry.reportId === data.source.report.id && entry !== draft &&
        <details key={entry.requestId ?? `${entry.version}:${entry.sourceHash}`} className="min-w-0 space-y-2 rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Earlier reconciliation draft · {entry.version ? `based on version ${entry.version}` : "before first save"}{entry.sourceHash !== data.sourceHash && " · sources changed"}</summary>
          <p>Review or copy your earlier notes and allocations here. Check them against the current records before entering them below.</p>
          <p className="whitespace-pre-wrap break-words">{entry.assessment.registerEvidence}</p>
          <textarea aria-label="Earlier reconciliation draft" className="w-full font-mono" rows={10} readOnly value={JSON.stringify(entry.assessment, null, 2)}/>
        </details>)}
      <form onSubmit={event => { event.preventDefault(); void send({ ...base(), kind: "save", assessment }); }}>
        <fieldset disabled={busy || !!pending || approved || closed} className="min-w-0 space-y-4">
          <Field label="Register completeness and reconciliation evidence" name="registerEvidence" multiline value={assessment.registerEvidence} onChange={registerEvidence => setAssessment({ ...assessment, registerEvidence })}/>
          <h4 className="font-semibold">Claim receipts and refunds</h4>
          {!assessment.claims.length && <p>No claims for this version. Say above whether any were made outside OpenPlan.</p>}
          {assessment.claims.map((row, index) => {
            const claim = data.source.reimbursement.claims.find(candidate => candidate.id === row.claimId)!;
            let balance: string | null = null, refundBalance: string | null = null;
            try { balance = closeoutClaimBalance(data.source, row.claimId, assessment); refundBalance = closeoutRefundBalance(row); } catch { /* Incomplete amount input stays unknown. */ }
            return <article key={row.claimId} className="min-w-0 space-y-3 rounded-lg border p-3">
              <h5 className="font-semibold break-words">{claim.draft.title} · {workProgramWord(claim.state)}</h5>
              <p>Requested less receipts: {money(balance)}. Below zero means overpaid.</p>
              {row.receipts.map((receipt, receiptIndex) => <div key={receiptIndex} className="space-y-2">
                <SelectField label={`Claim ${index + 1} receipt ${receiptIndex + 1}`} name={`claims.${index}.receipts.${receiptIndex}.actualVersionId`} value={receipt.actualVersionId} onChange={actualVersionId => claimChange(index, { receipts: row.receipts.map((r, i) => i === receiptIndex ? { ...r, actualVersionId } : r) })}><option value="">Select an approved payment</option>{data.source.actuals.filter(a => a.kind === "payment" && a.status === "approved" && a.currency === data.source.report.snapshot.baseline.content_json.currency).map(a => <option key={a.id} value={a.id}>{entryName(a)} · {money(a.amount)}</option>)}</SelectField>
                <Field label={`Claim ${index + 1} receipt ${receiptIndex + 1} amount`} name={`claims.${index}.receipts.${receiptIndex}.amount`} value={receipt.amount} onChange={amount => claimChange(index, { receipts: row.receipts.map((r, i) => i === receiptIndex ? { ...r, amount } : r) })}/>
                <Button type="button" className={buttonClass} variant="outline" onClick={() => claimChange(index, { receipts: row.receipts.filter((_, i) => i !== receiptIndex) })}>Remove receipt {receiptIndex + 1} from claim {index + 1}</Button>
              </div>)}
              <Button type="button" className={buttonClass} variant="outline" onClick={() => claimChange(index, { receipts: [...row.receipts, { actualVersionId: "", amount: "" }] })}>Match receipt to claim {index + 1}</Button>
              <Field label={`Claim ${index + 1} refund due (blank means unknown)`} name={`claims.${index}.refundDue`} value={row.refundDue ?? ""} onChange={refundDue => claimChange(index, { refundDue: refundDue || null })}/>
              <p>Refund due less payments made: {money(refundBalance)}. Below zero means too much was refunded.</p>
              <p className="text-sm">Check the bank or accounting reference before you match a payment. Say below who was paid.</p>
              {(row.refundPayments ?? []).map((payment, paymentIndex) => <div key={paymentIndex} className="space-y-2">
                <SelectField label={`Claim ${index + 1} refund payment ${paymentIndex + 1}`} name={`claims.${index}.refundPayments.${paymentIndex}.actualVersionId`} value={payment.actualVersionId} onChange={actualVersionId => claimChange(index, { refundPayments: (row.refundPayments ?? []).map((r, i) => i === paymentIndex ? { ...r, actualVersionId } : r) })}><option value="">Select an approved outgoing payment</option>{data.source.actuals.filter(a => a.kind === "payment" && a.status === "approved" && a.currency === data.source.report.snapshot.baseline.content_json.currency).map(a => <option key={a.id} value={a.id}>{entryName(a)} · {money(a.amount)}</option>)}</SelectField>
                {payment.actualVersionId && <p className="break-words text-sm">Payment reference: {data.source.actuals.find(a => a.id === payment.actualVersionId)?.detail.sourceReference ?? "not available, reload to check"}</p>}
                <Field label={`Claim ${index + 1} refund payment ${paymentIndex + 1} amount`} name={`claims.${index}.refundPayments.${paymentIndex}.amount`} value={payment.amount} onChange={amount => claimChange(index, { refundPayments: (row.refundPayments ?? []).map((r, i) => i === paymentIndex ? { ...r, amount } : r) })}/>
                <Button type="button" className={buttonClass} variant="outline" onClick={() => claimChange(index, { refundPayments: (row.refundPayments ?? []).filter((_, i) => i !== paymentIndex) })}>Remove refund payment {paymentIndex + 1} from claim {index + 1}</Button>
              </div>)}
              <Button type="button" className={buttonClass} variant="outline" onClick={() => claimChange(index, { refundPayments: [...(row.refundPayments ?? []), { actualVersionId: "", amount: "" }] })}>Match refund payment to claim {index + 1}</Button>
              <Field label={`Claim ${index + 1} reconciliation evidence`} name={`claims.${index}.evidence`} multiline value={row.evidence} onChange={evidence => claimChange(index, { evidence })}/>
            </article>;
          })}
          <h4 className="font-semibold">Outstanding commitments</h4>
          {!assessment.commitments.length && <p>No approved commitments in this report.</p>}
          {assessment.commitments.map((row, index) => <article key={row.actualVersionId} className="space-y-3 rounded-lg border p-3">
            <p>{data.source.report.snapshot.actuals.filter(a => a.id === row.actualVersionId).map(a => `${entryName(a)} · ${money(a.amount)}`)}</p>
            <Field label={`Commitment ${index + 1} outstanding amount (blank means unknown)`} name={`commitments.${index}.outstandingAmount`} value={row.outstandingAmount ?? ""} onChange={value => setAssessment({ ...assessment, commitments: assessment.commitments.map((c, i) => i === index ? { ...c, outstandingAmount: value || null } : c) })}/>
            <Field label={`Commitment ${index + 1} discharge and remaining obligation evidence`} name={`commitments.${index}.evidence`} multiline value={row.evidence} onChange={evidence => setAssessment({ ...assessment, commitments: assessment.commitments.map((c, i) => i === index ? { ...c, evidence } : c) })}/>
          </article>)}
          <h4 className="font-semibold">Completion and next-cycle carryover</h4>
          <p>Enter only carryover that is approved. This is not a count of cash on hand. Adopt the next cycle in Programming cycles first. Check fund dates, conditions and outside approval yourself. If you reopen, the approved carryover stays reserved until you approve a new one.</p>
          {assessment.work.map((row, index) => {
            const allocations = carryoverAllocations(row);
            const updateAllocations = (next: typeof allocations) => workChange(index, { allocations: next, successorRevisionId: null, successorElementId: null, sourceFundId: null, successorFundId: null, amount: null });
            return <article key={row.elementId} className="min-w-0 space-y-3 rounded-lg border p-3">
              <h5 className="font-semibold [overflow-wrap:anywhere]">{data.source.report.snapshot.baseline.content_json.elements.find(e => e.id === row.elementId)?.title}</h5>
              <SelectField label={`Work ${index + 1} disposition`} value={row.disposition} onChange={value => workChange(index, { disposition: value as typeof row.disposition, allocations: value === "carryover" ? [{ successorRevisionId: null, successorElementId: null, sourceFundId: null, successorFundId: null, amount: null }] : [], successorRevisionId: null, successorElementId: null, sourceFundId: null, successorFundId: null, amount: null })}><option value="unassessed">Not decided</option><option value="completed">Completed</option><option value="carryover">Carry into next cycle</option></SelectField>
              {row.disposition === "carryover" && <>
                {allocations.map((allocation, allocationIndex) => {
                  const target = data.source.successors.find(b => b.id === allocation.successorRevisionId);
                  const sourceFund = data.source.report.snapshot.baseline.content_json.preparation?.funds.find(f => f.id === allocation.sourceFundId);
                  const targetFund = target?.content_json.preparation?.funds.find(f => f.id === allocation.successorFundId);
                  const update = (change: Partial<typeof allocation>) => updateAllocations(allocations.map((a, i) => i === allocationIndex ? { ...a, ...change } : a));
                  return <div key={allocationIndex} className="min-w-0 space-y-2 rounded-lg border p-3">
                    <h6 className="font-semibold [overflow-wrap:anywhere]">Allocation {allocationIndex + 1}</h6>
                <SelectField label={`Work ${index + 1} allocation ${allocationIndex + 1} next cycle version`} value={allocation.successorRevisionId ?? ""} onChange={successorRevisionId => update({ successorRevisionId: successorRevisionId || null, successorElementId: null, successorFundId: null })}><option value="">Select an adopted version</option>{data.source.successors.map(b => <option key={b.id} value={b.id}>{b.title} · {b.content_json.periodStart} to {b.content_json.periodEnd} · version {b.revision}</option>)}</SelectField>
                <SelectField label={`Work ${index + 1} allocation ${allocationIndex + 1} next cycle element`} value={allocation.successorElementId ?? ""} onChange={value => update({ successorElementId: value || null })}><option value="">Select work</option>{target?.content_json.elements.map(e => <option key={e.id} value={e.id}>{e.code} {e.title}</option>)}</SelectField>
                <SelectField label={`Work ${index + 1} allocation ${allocationIndex + 1} source fund`} value={allocation.sourceFundId ?? ""} onChange={value => update({ sourceFundId: value || null })}><option value="">Select source funding</option>{data.source.report.snapshot.baseline.content_json.preparation?.funds.map(f => <option key={f.id} value={f.id}>{f.name} · {f.vintage}</option>)}</SelectField>
                <SelectField label={`Work ${index + 1} allocation ${allocationIndex + 1} next cycle fund`} value={allocation.successorFundId ?? ""} onChange={value => update({ successorFundId: value || null })}><option value="">Select carryover funding</option>{target?.content_json.preparation?.funds.filter(f => f.kind === "carryover").map(f => <option key={f.id} value={f.id}>{f.name} · {f.vintage}</option>)}</SelectField>
                <Field label={`Work ${index + 1} allocation ${allocationIndex + 1} carryover amount`} name={`work.${index}.allocations.${allocationIndex}.amount`} value={allocation.amount ?? ""} onChange={value => update({ amount: value || null })}/>
                    {sourceFund && <p className="break-words text-sm">Source funding: {sourceFund.name} · {sourceFund.vintage}.</p>}
                    {target && <p className="break-words text-sm">Successor: {target.title} · {target.content_json.periodStart} to {target.content_json.periodEnd} · version {target.revision}. Work: {target.content_json.elements.find(e => e.id === allocation.successorElementId)?.title ?? "Select work"}. Fund: {targetFund ? `${targetFund.name} · ${targetFund.vintage}` : "Select funding"}.</p>}
                    <Button type="button" className={buttonClass} variant="outline" onClick={() => updateAllocations(allocations.filter((_, i) => i !== allocationIndex))}>Remove allocation {allocationIndex + 1} from work {index + 1}</Button>
                  </div>;
                })}
                <Button type="button" className={buttonClass} variant="outline" onClick={() => updateAllocations([...allocations, { successorRevisionId: null, successorElementId: null, sourceFundId: null, successorFundId: null, amount: null }])}>Add carryover allocation to work {index + 1}</Button>
              </>}
              <Field label={`Work ${index + 1} completion or carryover approval evidence`} name={`work.${index}.evidence`} multiline value={row.evidence} onChange={evidence => workChange(index, { evidence })}/>
            </article>;
          })}
          <Button className={buttonClass} variant="outline" type="submit">Save reconciliation draft</Button>
        </fieldset>
      </form>
      {previous}
      <Field label="Reconciliation approval or reopening evidence" name="note" multiline value={note} onChange={setNote}/>
      <Button className={buttonClass} variant="outline" disabled={busy || !!pending || closed || !available(approvalAction) || (!approved && (!latest || dirty || latest.source_hash !== data.sourceHash))} onClick={() => send({ ...base(startAction(approvalAction)), kind: approvalKind, note })}>{approvalAction}</Button>
      <section aria-label="Accounting period closure" className="space-y-3 rounded-lg border p-3">
        <h4 className="font-semibold">Accounting period closure</h4>
        <p>{closed ? `Closed from ${closure.starts_on} through ${closure.ends_on}. Reopen it before you correct its entries.` : `Open. Closing locks entries from ${data.source.report.snapshot.baseline.content_json.periodStart} through ${data.source.report.snapshot.period.ends_on}, with their receipts, refunds and claims.`}</p>
        <p>Closing does not mean the funder paid or accepted anything. Open claims, commitments and refunds stay listed. Say above who decided and why.</p>
        <Button className={buttonClass} variant="outline" disabled={busy || !!pending || !available(closureAction) || (!closed && (!approved || dirty || latest?.report_id !== reportId || latest?.source_hash !== data.sourceHash))}
          onClick={() => send({ ...base(startAction(closureAction)), kind: closureKind, expectedClosureVersion: closureVersion, note })}>
          {closureAction}
        </Button>
        {data.closures?.map(row => <article key={row.id} className="space-y-2 border-t pt-3 text-sm">
          <p>Period decision {row.version} · {row.kind === "close_period" ? "Closed" : "Reopened"} · {row.starts_on} to {row.ends_on}</p>
          <p className="break-words">{row.content.note}</p>
          <Button className={buttonClass} variant="outline" onClick={() => downloadText(JSON.stringify(row, null, 2), `owp-period-decision-${row.version}-${row.id}.json`, "application/json")}>Save period decision {row.version} JSON</Button>
        </article>)}
      </section>
      <h4 className="font-semibold">Earlier versions</h4>
      {data.records.map(record => <article key={record.id} className="space-y-2 rounded-lg border p-3 text-sm">
        <p>Version {record.version} · {workProgramWord(record.state)} · {savedTime(record.created_at)}</p><p className="break-words">{record.content.note}</p>
        <TechnicalDetails>Reconciliation checksum (SHA-256): {record.content_hash}</TechnicalDetails>
        <Button className={buttonClass} variant="outline" onClick={() => downloadText(JSON.stringify(record, null, 2), `owp-reconciliation-v${record.version}-${record.id}.json`, "application/json")}>Save reconciliation version {record.version} JSON</Button>
      </article>)}
    </>}
  </section>;
}
