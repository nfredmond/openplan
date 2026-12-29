"use client";
import { errorText } from "@/lib/ui/error-text";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadText } from "@/lib/export/download";
import { reviewWorkProgramCloseout, type CloseoutHistory } from "@/lib/programs/work-program/closeout-review";
import type { PeriodReport } from "@/lib/programs/work-program/reporting";
import { SelectField } from "./fields";
import { formatMoney } from "@/lib/money/format";
import { reimbursementEventWord, TechnicalDetails, useSavedTime, workProgramWord } from "./display";

export function CloseoutReview({ reports, history }: { reports: PeriodReport[]; history: CloseoutHistory | null }) {
  const savedTime = useSavedTime();
  const [reportId, setReportId] = useState("");
  const report = reports.find(candidate => candidate.id === reportId);
  let review: ReturnType<typeof reviewWorkProgramCloseout> | null = null;
  let error = "";
  try { if (report && history) review = reviewWorkProgramCloseout(report, history); }
  catch (cause) { error = errorText(cause, "the figures do not add up"); }
  const money = (amount: string | null) => formatMoney(amount, { precision: "cents", currency: review?.currency, absent: "not known" });
  return <section id="closeout-review" className="min-w-0 space-y-4 rounded-xl border p-4">
    <h3 className="text-xl font-semibold">Closeout review</h3>
    <p className="text-sm">See open claims and unfinished work before you prepare the next cycle. This closes and approves nothing.</p>
    <SelectField label="Closeout source report" value={reportId} onChange={setReportId}>
      <option value="">Select an issued management report</option>
      {reports.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.snapshot.period.name} · version {candidate.version} · through {candidate.snapshot.period.ends_on}</option>)}
    </SelectField>
    {!history && <p role="status">Reimbursement history is unavailable or loading. Reload reimbursement history above before reviewing claims.</p>}
    {error && <p role="alert">The closeout review could not be worked out: {error}</p>}
    {review && <>
      <p className="text-sm">Version {review.baselineRevision} · cycle {review.cycleStart} to {review.cycleEnd}. Report through {review.reportThrough}; entries saved through {savedTime(review.sourceCutoff)}.</p>
      {!review.fullCycleThrough && <p role="status">This report does not end at the cycle end. It is not final.</p>}
      <TechnicalDetails>Adopted version checksum (SHA-256): {review.baselineHash}</TechnicalDetails>
      <div className="grid gap-3 sm:grid-cols-2">
        <p>Cost in this report: {money(review.recorded.incurred)}</p>
        <p>Commitments in this report: {money(review.recorded.commitments)}</p>
        <p>Outstanding commitments: not known</p><p>Refunds due: not reviewed</p>
        <p>Approved carryover: not reviewed</p><p>Entries not counted: {review.unresolvedEntries}</p>
      </div>
      <h4 className="font-semibold">Claims to check</h4>
      {!review.claims.length && <p>No claims here. Check for claims made outside OpenPlan.</p>}
      {review.claims.map(claim => <article key={claim.claimId} className="space-y-2 rounded-lg border p-3 text-sm">
        <h5 className="font-semibold break-words">{claim.title} · {workProgramWord(claim.state)}</h5>
        <p>Requested: {money(claim.retainedRequest)}. Outstanding balance: not known.</p>
        <p>{claim.reconciliation} Earlier versions are not added to it.</p>
        {claim.packetId ? <TechnicalDetails>Reviewed request ID: {claim.packetId}. Checksum (SHA-256): {claim.packetHash ?? "Unavailable"}</TechnicalDetails> : <p>No request reviewed yet.</p>}
        <details><summary>Claim history</summary>{claim.evidence.map(event => <p key={event.id} className="mt-2 break-words">{event.sequence}. {reimbursementEventWord(event.kind)} · {savedTime(event.created_at)} · {event.note}</p>)}</details>
      </article>)}
      <h4 className="font-semibold">Unfinished work</h4>
      {review.unfinishedWork.map(element => <article key={element.elementId} className="space-y-2 rounded-lg border p-3 text-sm">
        <h5 className="font-semibold [overflow-wrap:anywhere]">{element.label}</h5>
        <p>Estimate to finish: {money(element.remainingEstimate)}. Carryover: not decided.</p>
        {element.progress.length ? element.progress.map((row, index) => <p key={index} className="break-words">As of {row.asOf}: {row.outstanding || "Outstanding work not described"}. Basis: {row.estimateBasis || "not entered"}</p>) : <p>No progress entered.</p>}
      </article>)}
      {review.limits.map(limit => <p key={limit} className="text-sm">{limit}</p>)}
      <Button variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" onClick={() => downloadText(JSON.stringify({ review, sourceReport: report, reimbursementHistory: history }, null, 2), `owp-closeout-review-${reportId}.json`, "application/json")}>Save closeout review (JSON)</Button>
    </>}
  </section>;
}
