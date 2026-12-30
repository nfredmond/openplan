"use client";
import { useCallback, useEffect, useState } from "react";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import { CloseoutReview } from "./closeout-review";
import { CloseoutPanel } from "./closeout-panel";
import { Button } from "@/components/ui/button";
import { RetrySave } from "@/components/ui/retry-save";
import { EARLIER_SAVED, useHistoryRead, useWorkProgramSave } from "./use-work-program-save";
import { Field, SelectField } from "./fields";
import { useActionNote, useReportingDraft } from "./reporting-drafts";
import { formatMoney } from "@/lib/money/format";
import { entryName, reimbursementEventWord, TechnicalDetails, useSavedTime, workProgramWord } from "./display";
import { downloadAuthenticatedArtifact } from "@/lib/export/download";
import { reimbursementTotals, type ReimbursementClaim, type ReimbursementCommand, type ReimbursementDraft, type ReimbursementEvent } from "@/lib/programs/work-program/reimbursement";
import type { PeriodReport } from "@/lib/programs/work-program/reporting";
type Data = { claims: ReimbursementClaim[]; reports: PeriodReport[]; events: ReimbursementEvent[] };
const buttonClass = "h-auto min-h-10 max-w-full whitespace-normal";
const blank = (): ReimbursementClaim => ({ id: crypto.randomUUID(), version: 0, state: "draft", current_report_id: null, draft: { reportId: "", title: "", authorityEvidence: "", formEvidence: "", costs: [] } });
type Props = { programId: string; userId: string; reports: PeriodReport[] };
export function ReimbursementPanel(props: Props) {
  return <ReimbursementPanelEditor key={`${props.userId}:${props.programId}`} {...props}/>;
}
function ReimbursementPanelEditor({ programId, userId, reports }: Props) {
 const savedTime = useSavedTime();
 const [historyAvailable, setHistoryAvailable] = useState(false);
 const [claim, setClaim, restored] = useReportingDraft("packet", blank);
 const { note, setNote, startAction, confirmNote, available, previous } = useActionNote(`claim:${claim.id}`, claim.version);
 // A draft retained across a loss of access needs a fresh authorized read.
 const [data, setData] = useState<Data | null>(() => restored ? null : { claims: [], reports: [], events: [] });
 const [receipt, setReceipt] = useState<string>();
 const [busy, setBusy] = useState(false);
 const [files, setFiles] = useState<Record<string, { status: string; document?: { id: string; checksum: string | null }; error?: string }>>({});
 const url = `/api/programs/${programId}/work-program/reimbursement`, key = `owp-reimbursement-pending:${userId}:${programId}`;
 const { pending, restore, held, submit, message, setMessage, notice, refusal, guidance } = useWorkProgramSave(url, key, userId, useReportingDraft("pendingPacket", null));
 const { read } = useHistoryRead<Data>(userId);
 const load = useCallback(async () => {
  setHistoryAvailable(false);
  const body = await read(url, () => { setData(null); setReceipt(undefined); setFiles({}); });
  if (body) {
   setData(body);
   setHistoryAvailable(true);
  }
  return body;
 }, [read, url]);
 useEffect(() => { void load().catch(e => setMessage(describeReadFailure(e, "read the reimbursement packets"))); try { const raw = localStorage.getItem(key); if (raw) restore(JSON.parse(raw)); } catch { setMessage("A save kept in this browser could not be read. Check below whether it was saved before you enter it again."); } }, [key, load, restore, setMessage]);
 async function save(command: ReimbursementCommand) {
  setBusy(true);
  try {
   const result = await submit(command, receipt => {
    const body = receipt as { claimId: string; version: number; state: ReimbursementClaim["state"]; reportId: string | null };
    if (body.claimId !== command.claimId) return;
    if ("note" in command) confirmNote(command.requestId);
    if (claim.id !== command.claimId || claim.version !== command.expectedVersion) return;
    const confirmed = { ...claim, version: body.version, state: body.state, current_report_id: body.reportId };
    setClaim(current => current === claim ? confirmed : current);
    return confirmed;
   });
   if (!result) return;
   if (held) {
    const text = await load().then(() => EARLIER_SAVED, () => EARLIER_SAVED + " Reload packet history to see the saved request.");
    setMessage(text); notice.focus();
    return;
   }
   const { confirmed } = result;
   if (confirmed) setReceipt(claim.id);
   let text = "Saved.";
   try {
    const updated = await load();
    const saved = confirmed && updated?.claims.find(c => c.id === claim.id && c.version >= confirmed.version);
    if (saved) setClaim(current => current === confirmed ? saved : current);
   } catch { text = "Saved. Reload packet history to see it."; }
   refusal.say(text, message => { setMessage(message); notice.focus(); });
  } finally { setBusy(false); }
 }
 const reload = <Button className={buttonClass} variant="outline" onClick={() => { setMessage(""); void load().catch(e => setMessage(describeReadFailure(e, "read the reimbursement packets"))); }}>Reload packet history</Button>;
 // Keep the same Retry button when authorized history restores the fields around it.
 const status = <div key="save-status" ref={notice.ref} tabIndex={-1} className="space-y-3">{message && <p role="status" className="rounded-lg border p-3">{message}</p>}
  {pending && <RetrySave what={guidance} busy={busy} onRetry={() => void save(pending)}/>}</div>;
 if (!data) return <section id="reimbursement-packets" className="space-y-5 rounded-xl border p-4">
  <h3 className="text-xl font-semibold">Reimbursement packets</h3>
  {reload}{status}
 </section>;
 const listed = data.claims.find(c => c.id === claim.id);
 const missing = claim.version > 0 && !listed && receipt !== claim.id;
 const report = reports.find(r => r.id === claim.draft.reportId);
 const frozen = data.reports.find(r => r.id === claim.current_report_id);
 const editable = ["draft", "returned"].includes(claim.state);
 const dirty = claim.version > 0 && JSON.stringify(listed?.draft) !== JSON.stringify(claim.draft);
 const draft = (change: Partial<ReimbursementDraft>) => setClaim(c => ({ ...c, draft: { ...c.draft, ...change } }));
 const cost = (index: number, change: Partial<ReimbursementDraft["costs"][number]>) => draft({ costs: claim.draft.costs.map((c, i) => i === index ? { ...c, ...change } : c) });
 const money = (amount: string | number | null | undefined) => formatMoney(amount, { precision: "cents", currency: report?.snapshot.baseline.content_json.currency, absent: "not known" });
 let totals: ReturnType<typeof reimbursementTotals> | null = null, problem = "Select an issued management report.";
 try { if (report) { totals = reimbursementTotals(claim.draft, report); problem = ""; } } catch (e) { problem = e instanceof Error && e.message !== "Invalid exact decimal" ? e.message : "Enter eligible cost and funding share amounts with at most two decimal places."; }
 async function artifact(reportId: string, format: "pdf" | "xlsx", queue: boolean) {
  const fileKey = `${reportId}:${format}`, fileUrl = `/api/programs/${programId}/work-program/reporting/reports?reportId=${reportId}&format=${format}`;
  try {
   if (queue) { const response = await fetch(fileUrl, { method: "POST" }); const body = await response.json(); if (!response.ok) throw new Error(body.error); }
   const response = await fetch(fileUrl); const body = await response.json(); if (!response.ok) throw new Error(body.error); setFiles(f => ({ ...f, [fileKey]: body }));
  } catch (e) { setFiles(f => ({ ...f, [fileKey]: { status: "unavailable", error: queue ? describeRequestFailure(e, "prepare the packet file") : describeReadFailure(e, "check the packet file") } })); }
 }
 return <><section {...refusal.pressed} id="reimbursement-packets" className="space-y-5 rounded-xl border p-4 min-w-0">
  <h3 className="text-xl font-semibold">Reimbursement packets</h3>
  <p className="text-sm">Choose an issued report, then say which costs are eligible and who pays each share. Only owners and administrators see private costs. Nothing here sends a claim or records a payment.</p>
  <div className="flex flex-wrap gap-2">{data.claims.map(c => <Button className={buttonClass} variant="outline" key={c.id} disabled={busy || !!pending} onClick={() => { refusal.clear(); setClaim(c); }}>{c.draft.title} · {workProgramWord(c.state)}</Button>)}<Button className={buttonClass} variant="outline" disabled={busy || !!pending} onClick={() => { refusal.clear(); setClaim(blank()); }}>New reimbursement packet</Button>{reload}</div>
  {status}
  {missing ? <p role="status">The selected packet is unavailable. Reload packet history to check again.</p> : <>
  <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save({ kind: "save", requestId: crypto.randomUUID(), claimId: claim.id, expectedVersion: claim.version, draft: claim.draft }); }}>
   <fieldset disabled={!editable || busy || !!pending} className="space-y-4 min-w-0">
    <Field label="Packet title" name="title" value={claim.draft.title} onChange={title => draft({ title })}/>
    <SelectField label="Issued source report" name="reportId" value={claim.draft.reportId} onChange={reportId => {
     const source = reports.find(r => r.id === reportId);
     draft({ reportId, costs: source?.snapshot.actuals.filter(a => a.status === "approved" && ["labor", "expense"].includes(a.kind) && a.entry_date >= source.snapshot.period.starts_on && a.entry_date <= source.snapshot.period.ends_on).map(a => ({ actualVersionId: a.id, eligibleAmount: "", eligibilityEvidence: "", shares: [] })) ?? [] });
    }}><option value="">Select an issued period report</option>{reports.map(r => <option key={r.id} value={r.id}>{r.snapshot.period.name} · report version {r.version}</option>)}</SelectField>
    <Field label="Funding agreement and approved amount" name="authorityEvidence" multiline value={claim.draft.authorityEvidence} onChange={authorityEvidence => draft({ authorityEvidence })}/>
    <Field label="Forms the funder requires" name="formEvidence" multiline value={claim.draft.formEvidence} onChange={formEvidence => draft({ formEvidence })}/>
    <p className="text-sm">This packet supports your claim. It does not replace the funder&apos;s own forms. Enter 0 and a reason for a cost that is not eligible. Assign every eligible cost to reimbursement or match.</p>
    {claim.draft.costs.map((c, i) => { const actual = report?.snapshot.actuals.find(a => a.id === c.actualVersionId); return <div key={c.actualVersionId} className="space-y-3 rounded-lg border p-3 min-w-0">
     <h4 className="font-semibold break-words">{actual ? entryName(actual) : "An entry no longer in this report"}</h4><p className="text-sm">{workProgramWord(actual?.kind)} · cost {money(actual?.amount)}</p><p className="text-sm break-words">{actual?.detail.sourceReference}</p>
     <Field label={`Eligible cost ${i + 1}`} name={`costs.${i}.eligibleAmount`} value={c.eligibleAmount} onChange={eligibleAmount => cost(i, { eligibleAmount })}/><Field label={`Eligibility evidence ${i + 1}`} name={`costs.${i}.eligibilityEvidence`} multiline value={c.eligibilityEvidence} onChange={eligibilityEvidence => cost(i, { eligibilityEvidence })}/>
     {c.shares.map((s, j) => { const edit = (change: Partial<typeof s>) => cost(i, { shares: c.shares.map((v, n) => n === j ? { ...v, ...change } : v) }); return <div key={j} className="space-y-3 rounded-lg border p-3 min-w-0"><SelectField label={`Fund ${i + 1}.${j + 1}`} name={`costs.${i}.shares.${j}.fundId`} value={s.fundId} onChange={fundId => edit({ fundId })}><option value="">Select a fund</option>{report?.snapshot.baseline.content_json.preparation?.funds.map(f => <option key={f.id} value={f.id}>{f.name} · {f.vintage}</option>)}</SelectField><SelectField label={`Share treatment ${i + 1}.${j + 1}`} value={s.treatment} onChange={treatment => edit({ treatment: treatment as typeof s.treatment })}><option value="reimbursement">Reimbursement requested</option><option value="match">Match contribution</option></SelectField><Field label={`Share amount ${i + 1}.${j + 1}`} name={`costs.${i}.shares.${j}.amount`} value={s.amount} onChange={amount => edit({ amount })}/><Field label={`Share evidence ${i + 1}.${j + 1}`} name={`costs.${i}.shares.${j}.evidence`} multiline value={s.evidence} onChange={evidence => edit({ evidence })}/><Button type="button" className={buttonClass} variant="outline" onClick={() => cost(i, { shares: c.shares.filter((_, n) => n !== j) })}>Remove funding share {i + 1}.{j + 1}</Button></div>; })}
     <Button type="button" className={buttonClass} variant="outline" onClick={() => cost(i, { shares: [...c.shares, { fundId: "", amount: "", treatment: "reimbursement", evidence: "" }] })}>Add funding share for cost {i + 1}</Button>
    </div>; })}
    {totals ? <p>Costs {money(totals.totalCost)}; eligible {money(totals.eligibleTotal)}; reimbursement {money(totals.reimbursementTotal)}; match {money(totals.matchTotal)}.</p> : <p className="text-sm">{problem}</p>}
    <Button type="submit" className={buttonClass}>Save packet draft</Button>
   </fieldset>
  </form>
  {report && <details><summary>Progress and remaining work</summary>{report.snapshot.period.progress.map((p, i) => <div key={i} className="space-y-1 border-b py-3 text-sm"><p>{report.snapshot.baseline.content_json.elements.find(e => e.id === p.elementId)?.title} · {p.asOf}</p><p>Completed products: {p.completed || "Not entered"}</p><p>Remaining work: {p.outstanding || "Not entered"}</p><p>Remaining hours: {p.remainingHours ?? "not known"}; cost: {money(p.remainingCost)}. {p.estimateBasis}</p><p>{p.issues}</p></div>)}<p className="text-sm">Correct progress in the period report, then issue and select the corrected report here.</p></details>}
  {claim.version > 0 && <div className="space-y-3"><p>Packet status: {workProgramWord(claim.state)}. Saved version {claim.version}.</p>{previous}<Field label="Review note, or the receipt from the funder" name="note" multiline value={note} onChange={setNote}/>{dirty && <p role="alert">Save the changed draft before reviewing it.</p>}<div className="flex flex-wrap gap-2">{([ ["review", "Freeze packet for review", claim.state === "draft"], ["submit", "Record that it was sent", claim.state === "reviewed"], ["return", "Record return for correction", ["reviewed", "submitted"].includes(claim.state)], ["accept", "Record that it was accepted", claim.state === "submitted"] ] as const).filter(([, , available]) => available).map(([kind, label]) => <Button key={kind} className={buttonClass} disabled={busy || !!pending || dirty || !available(label)} onClick={() => save({ kind, requestId: startAction(label), claimId: claim.id, expectedVersion: claim.version, note })}>{label}</Button>)}</div></div>}
  {frozen && <p>Current request: {formatMoney(frozen.snapshot.reimbursement?.reimbursementTotal, { precision: "cents", currency: frozen.snapshot.baseline.content_json.currency })}. Earlier versions are not added to it.</p>}
  <h4 className="font-semibold">Packets and receipts</h4>
  {data.reports.filter(r => r.snapshot.reimbursement?.claimId === claim.id).sort((a, b) => a.version - b.version).map(r => <div className="space-y-3 rounded-lg border p-3" key={r.id}><p>Packet version {r.snapshot.reimbursement!.packetVersion} · {r.id === claim.current_report_id ? "Current" : "Earlier"} · requested {formatMoney(r.snapshot.reimbursement!.reimbursementTotal, { precision: "cents", currency: r.snapshot.baseline.content_json.currency })}</p><TechnicalDetails>Packet checksum (SHA-256): {r.snapshot_hash}</TechnicalDetails><div className="flex flex-wrap gap-3">{(["pdf", "xlsx"] as const).map(format => { const f = files[`${r.id}:${format}`]; return <div key={format} className="space-y-2"><Button className={buttonClass} variant="outline" onClick={() => artifact(r.id, format, true)}>Prepare packet {format.toUpperCase()}</Button><Button className={buttonClass} variant="ghost" onClick={() => artifact(r.id, format, false)}>Check packet {format.toUpperCase()}</Button>{f && <p role="status">{workProgramWord(f.status)} {f.error}</p>}{f?.document?.checksum && <Button className={`${buttonClass} hover:bg-background hover:text-foreground`} variant="outline" onClick={async () => { try { await downloadAuthenticatedArtifact(`/api/knowledge-base/documents/${f.document!.id}/download?delivery=authenticated`, `reimbursement-${claim.id}-v${r.snapshot.reimbursement!.packetVersion}.${format}`, f.document!.checksum!); } catch (e) { setMessage(describeReadFailure(e, "download the packet")); } }}>Download packet {format.toUpperCase()}</Button>}</div>; })}</div></div>)}
  {data.events.filter(e => e.claim_id === claim.id).sort((a, b) => a.sequence - b.sequence).map(e => <p key={e.id} className="text-sm break-words">{e.sequence}. {reimbursementEventWord(e.kind)} · {savedTime(e.created_at)} · {e.note}</p>)}
  </>}
 </section><CloseoutReview reports={reports} history={historyAvailable ? data : null}/><CloseoutPanel programId={programId} userId={userId} reports={reports}/></>;
}
