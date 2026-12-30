"use client";
import { errorText } from "@/lib/ui/error-text";
import { useEffect, useMemo, useRef, useState } from "react";
import { compareCorrection, correctionDifference, correctionSheet, type Correction, type CorrectionSide } from "@/lib/programs/work-program/report-correction";
import { formatMoney } from "@/lib/money/format";
import { downloadAuthenticatedArtifact } from "@/lib/export/download";
import { counted } from "@/lib/text/words";
import { contractDateProblem } from "@/lib/invoicing/request-dates";
import { Button } from "@/components/ui/button";
import { Field, SelectField } from "./fields";
import { usePeriodEditor, useReportingDraft } from "./reporting-drafts";
import { decimalText, entriesAfterCutoff, inReportDates, newReportingPeriod, progressInBaseline, progressProblem, summarizeReport, type ManagementCommand, type ReportingPeriod, type PeriodReport, type PeriodProgress, type ReportSnapshot, type ActualVersion } from "@/lib/programs/work-program/reporting";
import { dateTimeInputOf, instantFromWallClock } from "@/lib/time/workspace-calendar";
import { entryName, TechnicalDetails, useEntryZone, useSavedTime, workProgramWord } from "./display";
import { SourceCheck } from "./source-check";
import type { OpenSource, ReportingData } from "./actual-entry";
type Data = ReportingData & { periods: ReportingPeriod[]; reports: PeriodReport[]; events: { id: string; revision_id: string; kind: string; payload: { targetEventId?: string } }[] };
function CorrectionView({ diff }: { diff: Correction }) {
 const [busy, setBusy] = useState(false);
 const [failed, setFailed] = useState(false);
 async function download() {
  setBusy(true); setFailed(false);
  try {
   const { writeFileXLSX } = await import("xlsx");
   writeFileXLSX(await correctionSheet(diff), "management-correction.xlsx");
  } catch { setFailed(true); } finally { setBusy(false); }
 }
 const money = (value: string, issue: Correction["previous"]) => formatMoney(value, { precision: "cents", currency: issue.currency });
 const side = (value: CorrectionSide | undefined, issue: Correction["previous"]) => value ? [value.text, value.amount !== null && money(value.amount, issue), value.hours !== null && `${value.hours} hours`].filter(Boolean).join(" · ") : "Not recorded";
 const totals = diff.rows.filter(r => r.kind === "Total" && r.change === "Changed");
 const changes = diff.rows.filter(r => r.kind !== "Total");
 return <section className="space-y-3 text-sm [overflow-wrap:anywhere]">
  <h5 className="font-semibold">Correction details</h5>
  <p>Previous report · {diff.previous.text}</p><p>Correction · {diff.corrected.text}</p>
  <TechnicalDetails>Report IDs: previous {diff.previous.id}, correction {diff.corrected.id}</TechnicalDetails>
  <p>These compare two versions of one report. Only funds in both are compared.</p>
  <h6 className="font-medium">Net difference</h6>
  {totals.map(r => { const amount = correctionDifference(r, "amount"), hours = correctionDifference(r, "hours"); return <p key={r.label}>{r.label} · {side(r.before, diff.previous)} to {side(r.after, diff.corrected)} · difference {amount !== null ? money(decimalText(amount), diff.corrected) : `${decimalText(hours!)} hours`}</p>; })}
  <p>{totals.length ? "Entry differences add up to each total difference." : "The totals are the same."}</p>
  {changes.length || totals.length ? <>
   <Button type="button" variant="outline" className="print:hidden" disabled={busy} onClick={download}>{busy ? "Preparing sheet…" : "Download comparison"}</Button>
   {failed && <p role="alert">Could not prepare a complete sheet. Retry or print this comparison.</p>}
   {changes.map((r, i) => <div key={i} className="break-inside-avoid space-y-1 border-t pt-2">
    <p className="font-medium">{r.change}{r.kind === "Entry" || r.kind === "Split" ? ` ${r.kind.toLowerCase()}` : ""} · {r.label}</p>
    <dl className="grid gap-2 sm:grid-cols-2"><div><dt>Previous</dt><dd className="whitespace-pre-wrap">{side(r.before, diff.previous)}</dd></div><div><dt>Corrected</dt><dd className="whitespace-pre-wrap">{side(r.after, diff.corrected)}</dd></div></dl>
   </div>)}
  </> : <p>No differences in the compared fields.</p>}
 </section>;
}

function CompareCorrection({ report, reports, deliverables }: { report: PeriodReport; reports: PeriodReport[]; deliverables: ReportingData["deliverables"] }) {
 const [open, setOpen] = useState(false);
 const time = useSavedTime();
 const diff = useMemo(() => {
  if (!open) return null;
  try { return compareCorrection(report, reports, { time, word: workProgramWord, deliverables }); } catch { return null; }
 }, [open, report, reports, time, deliverables]);
 return <>
  <Button type="button" variant="outline" className="print:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide comparison" : "Compare correction"}</Button>
  {open && (diff ? <CorrectionView diff={diff}/> : <p role="alert">Could not check both reports. Reload entries before comparing.</p>)}
 </>;
}

const metricNames = { incurred: "Cost", commitments: "Committed", billed: "Billed", payments: "Payments" } as const;
export function BudgetPosition({ snapshot, staff = [], saved = [] }: { snapshot: ReportSnapshot; staff?: ReportingData["staff"]; saved?: ActualVersion[] }) {
 const savedTime = useSavedTime();
 const late = snapshot.workingPreview ? entriesAfterCutoff(saved, snapshot) : 0;
 let totals: ReturnType<typeof summarizeReport>;
 try { totals = summarizeReport(snapshot); } catch (e) { return <p id="budget-figures" tabIndex={-1} role="alert">The budget position could not be worked out. {errorText(e, "")}</p>; }
  const money = (amount: string | null) => formatMoney(amount, { precision: "cents", currency: snapshot.baseline.content_json.currency, absent: "Not known yet" });
  const entries = new Map(snapshot.actuals.map(v => [v.source_key, entryName(v, staff)]));
  const rowName = (row: { key: string; label: string }) => entries.get(row.key) ?? staff.find(s => s.id === row.key)?.name ?? (row.label === row.key ? "Someone no longer listed" : row.label);
  return <section id="budget-position" className="space-y-4 rounded-xl border p-4 min-w-0"><h3 id="budget-figures" tabIndex={-1} className="text-xl font-semibold">Budget position</h3><p className="text-sm">Version {snapshot.baseline.revision}. Entries saved through {savedTime(snapshot.period.source_cutoff)}. {snapshot.workingPreview && "This is a preview. Costs that are not approved are left out."}</p>{late > 0 && <p role="status" className="text-sm font-medium">{counted(late, "entry was", "entries were")} saved or changed after this time. {late === 1 ? "That is" : "Those are"} left out.</p>}<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{(["incurred", "commitments", "billed", "payments"] as const).map(key => <div key={key} className="rounded-lg border bg-card text-card-foreground p-3"><p className="text-sm">{metricNames[key]}</p><p className="font-semibold tabular-nums">{money(totals.total.cumulative[key])}</p><p className="text-xs">This period: {money(totals.total.period[key])}</p></div>)}</div>{totals.budget.map(b => <div key={b.elementId} className="space-y-2 rounded-lg border p-3"><h4 className="font-semibold [overflow-wrap:anywhere]">{b.label}</h4><dl className="grid grid-cols-2 gap-2 text-sm">{[["Adopted budget", b.approved], ["Cost to date", b.incurred], ["Budget left", b.budgetRemaining], ["Estimate to finish", b.remainingEstimate], ["Cost to date plus estimate", b.actualPlusRemaining]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="font-semibold tabular-nums">{money(value)}</dd></div>)}</dl></div>)}<details><summary>Totals by element, task, staff and entry</summary>{[["Elements", totals.byElement], ["Tasks", totals.byTask], ["Staff", totals.byStaff], ["Entries", totals.bySource]].map(([label, values]) => <div key={String(label)} className="mt-3"><h4 className="font-semibold [overflow-wrap:anywhere]">{String(label)}</h4>{(values as typeof totals.byElement).map(row => <p key={row.key} className="break-words text-sm">{rowName(row)}: cost {money(row.cumulative.incurred)}, {money(row.period.incurred)} this period; {row.cumulative.hours} hours; committed {money(row.cumulative.commitments)}; billed {money(row.cumulative.billed)}; payments {money(row.cumulative.payments)}</p>)}</div>)}</details><p className="text-sm">{totals.unresolved.length > 0 && `${counted(totals.unresolved.length, "entry is", "entries are")} not counted: draft, left out, or missing a cost. `}{totals.unknownHours > 0 && `${counted(totals.unknownHours, "entry has", "entries have")} no hours, so hours are incomplete. `}Costs nobody entered here are not included.</p></section>;
}
export function PeriodReporting({ programId, data, save, disabled, openSource, reading }: { openSource?: OpenSource; reading?: boolean; programId: string; data: Data; save: (command: ManagementCommand) => Promise<boolean>; disabled: boolean }) {
 const { timeZone, zoneLabel } = useEntryZone();
 const { editor, update, confirm, shared } = usePeriodEditor();
 async function savePeriod(command: Extract<ManagementCommand, { periodId: string }>) {
  if (!await save(command)) return false;
  // The reporting panel handles shared drafts, including retries outside this form.
  if (!shared) confirm(command);
  return true;
 }
 const { period, saved, cutoff: cutoffInput, copiedFrom, notes } = editor;
 const actionNote = notes[period.id] ?? "";
 const setPeriod = (change: (p: ReportingPeriod) => ReportingPeriod) => update(current => ({ ...current, period: change(current.period) }));
 const setActionNote = (note: string) => update(current => ({ ...current, notes: { ...current.notes, [period.id]: note } }));
 // What was typed in the cutoff control, or null while the saved time stands. The control has no
 // seconds, so a cutoff nobody edits is sent back exactly as stored. An unsaved period has no saved
 // time: until someone sets one, it takes entries up to the moment it is previewed or saved.
 const setCutoffInput = (cutoff: string | null) => update(current => ({ ...current, cutoff }));
 const untilNow = period.version === 0 && !cutoffInput;
 const chosenCutoff = cutoffInput === null ? period.source_cutoff : instantFromWallClock(cutoffInput, timeZone);
 const dirty = useMemo(() => saved && (
  (cutoffInput !== null && (!chosenCutoff || Date.parse(chosenCutoff) !== Date.parse(saved.source_cutoff))) ||
  (period !== saved && JSON.stringify(period) !== JSON.stringify(saved))
 ), [saved, period, cutoffInput, chosenCutoff]);
 // A save refuses a cutoff in the future, so now is counted on from the server's own clock. Only a
 // read that worked brings a new cutoff: a failed one changes the data but not the time it was read.
 const readAt = useRef<number | null>(null);
 useEffect(() => { readAt.current = Date.now(); }, [data.cutoff]);
 const now = () => new Date(data.cutoff && readAt.current !== null ? Date.parse(data.cutoff) + Date.now() - readAt.current : Date.now()).toISOString();
 const [problem, setProblem] = useState<string | null>(null);
 const reversed = contractDateProblem(period.starts_on, period.ends_on);
 const [shown, setShown] = useState<ReportSnapshot | null>(null);
 // The figures are drawn below everything else here, so a button that asks for them goes to them.
 const [showCount, setShowCount] = useState(0);
 useEffect(() => { if (showCount) document.getElementById("budget-figures")?.focus(); }, [showCount]);
 function show(snapshot: ReportSnapshot) { setShown(snapshot); setShowCount(count => count + 1); }
 const [exports, setExports] = useState<Record<string, { status: string; document?: { id: string; checksum: string | null }; error?: string }>>({});
 const [rate, setRate] = useReportingDraft("rate", { staffId: "", startsOn: "", endsOn: "", hourlyCost: "", sourceReference: "" });
 const baseline = data.revisions.find(r => r.id === period.baseline_id);
 const adopted = new Set(data.events.filter(e => e.kind === "adoption" && !data.events.some(n => n.kind === "withdraw_authority" && n.payload.targetEventId === e.id)).map(e => e.revision_id));
 const last = data.periods.reduce<ReportingPeriod | undefined>((latest, p) => !latest || p.ends_on > latest.ends_on ? p : latest, undefined);
 function open(next: ReportingPeriod, copied: string | null = null) {
  const period = { ...next, review_snapshot: null };
  update(current => ({ ...current, period, saved: next.version ? period : null, cutoff: null, copiedFrom: copied }));
  setShown(next.review_snapshot);
  setProblem(null);
 }
 const editProgress = (i: number, change: Partial<PeriodProgress>) => setPeriod(p => ({ ...p, progress: p.progress.map((r, index) => i === index ? { ...r, ...change } : r) }));
 async function artifact(reportId: string, format: "pdf" | "xlsx", queue: boolean) {
  const key = `${reportId}-${format}`, url = `/api/programs/${programId}/work-program/reporting/reports?reportId=${reportId}&format=${format}`;
  try {
   if (queue) { const response = await fetch(url, { method: "POST" }); const body = await response.json(); if (!response.ok) throw new Error(body.error); }
   const response = await fetch(url); const body = await response.json(); if (!response.ok) throw new Error(body.error); setExports(v => ({ ...v, [key]: body }));
  } catch (e) { setExports(v => ({ ...v, [key]: { status: "unavailable", error: errorText(e, "The file could not be made. Try again.") } })); }
 }
 return <>
 <section id="period-reports" className="space-y-5 rounded-xl border p-4 min-w-0"><h3 className="text-xl font-semibold">Period reports</h3><p className="text-sm">Only owners and administrators see these reports, because they show private costs. Review freezes the figures. A correction makes a new version and keeps the old one.</p>
 <div className="flex flex-wrap gap-2">{data.periods.map(p => <Button className="h-auto min-h-10 max-w-full whitespace-normal" key={p.id} variant="outline" onClick={() => open(p)}>{p.name} · {workProgramWord(p.state)}</Button>)}<Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" variant="outline" onClick={() => open(newReportingPeriod())}>New reporting period</Button>{last && <Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground [overflow-wrap:anywhere]" variant="outline" onClick={() => open(newReportingPeriod(last, adopted), last.progress.some(p => p.outstanding || p.issues) ? last.name : null)}>Start from {last.name}</Button>}</div>
 {copiedFrom && <p role="status" className="text-sm">Outstanding work and issues are copied from {copiedFrom}. Update them before you save.</p>}
 <form className="space-y-4" onChangeCapture={()=>{setShown(null);setProblem(null);}} onSubmit={async e => { e.preventDefault(); const cutoff = untilNow ? now() : chosenCutoff; const found = cutoff ? progressProblem(period.progress, baseline) : "Pick the date and time to include entries through."; setProblem(found); if (!cutoff || found) return; const command = { kind: "period" as const, requestId: crypto.randomUUID(), periodId: period.id, expectedVersion: period.version, name: period.name, startsOn: period.starts_on, endsOn: period.ends_on, baselineId: period.baseline_id, sourceCutoff: cutoff, progress: period.progress, note: period.note }; if (await savePeriod(command)) setShown(current => current === shown ? null : current); }}><fieldset disabled={disabled || ["review", "issued"].includes(period.state)} className="space-y-4 min-w-0">
 <div className="grid gap-4 md:grid-cols-2"><Field label="Reporting period name" name="name" value={period.name} onChange={v => setPeriod(p => ({ ...p, name: v }))}/><SelectField label="Adopted version" name="baselineId" value={period.baseline_id ?? ""} onChange={v => setPeriod(p => ({ ...p, baseline_id: v || null }))}><option value="">None, collect entries only</option>{data.revisions.filter(r => adopted.has(r.id)).map(r => <option key={r.id} value={r.id}>Version {r.revision}</option>)}</SelectField><Field label="Period start" type="date" name="startsOn" value={period.starts_on} onChange={v => setPeriod(p => ({ ...p, starts_on: v }))}/><Field label="Period end" type="date" name="endsOn" value={period.ends_on} onChange={v => setPeriod(p => ({ ...p, ends_on: v }))}/><Field label={`Entries saved through (${zoneLabel})`} type="datetime-local" name="sourceCutoff" value={cutoffInput ?? (period.source_cutoff && dateTimeInputOf(period.source_cutoff, timeZone))} onChange={setCutoffInput}/>{untilNow ? <p className="self-end text-sm">Leave blank to include entries saved until now.</p> : <Button className="h-auto min-h-10 max-w-full self-end whitespace-normal" type="button" variant="outline" onClick={() => { setShown(null); setProblem(null); if (period.version > 0) setPeriod(p => ({ ...p, source_cutoff: now() })); setCutoffInput(null); }}>Include entries saved until now</Button>}</div>
 <Field label="Period notes" multiline name="note" value={period.note} onChange={v => setPeriod(p => ({ ...p, note: v }))}/>
 <Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" disabled={!baseline || !period.starts_on || !period.ends_on || !!reversed || !(untilNow || chosenCutoff)} onClick={() => {
  setProblem(null);
  const asked = untilNow ? now() : chosenCutoff;
  if (!baseline || !asked) return;
  // The preview adds up the entries this page has read, so it never claims a time after that read.
  const cutoff = data.cutoff && Date.parse(asked) > Date.parse(data.cutoff) ? data.cutoff : asked;
  const versions = (data.actuals ?? []).filter(v => Date.parse(v.created_at) <= Date.parse(cutoff)).sort((a, b) => a.version - b.version);
  const actuals = [...new Map(versions.map(v => [v.entry_id, v])).values()].filter(v => inReportDates(v, period, baseline));
  show({ schemaVersion: 1, workingPreview: true, period: { ...period, source_cutoff: cutoff }, baseline, actuals, valuationHistory: versions, reviewNote: "Preview. Costs that are not approved are left out." });
 }}>Preview current budget position</Button>
 {reversed && <p role="alert" className="text-sm">{reversed}</p>}
 <h4 className="font-semibold">Progress and remaining work</h4><p className="text-sm">Describe the work itself, not the spending. Estimate a whole element or each of its tasks, not both.</p>
 {period.progress.map((p, i) => { const known = progressInBaseline(p, baseline); return <div key={i} className="space-y-3 rounded-lg border p-3"><div className="grid gap-3 md:grid-cols-2"><SelectField label={`Progress element ${i + 1}`} name={`progress.${i}.elementId`} value={known ? p.elementId : ""} onChange={v => editProgress(i, { elementId: v, taskId: null })}><option value="">Select element</option>{baseline?.content_json.elements.map(e => <option key={e.id} value={e.id}>{e.code} {e.title}</option>)}</SelectField><SelectField label={`Progress task ${i + 1}`} name={`progress.${i}.taskId`} value={known ? p.taskId ?? "" : ""} onChange={v => editProgress(i, { taskId: v || null })}><option value="">Whole element</option>{known && baseline?.content_json.elements.find(e => e.id === p.elementId)?.tasks.map(t => <option key={t.id} value={t.id}>{t.description}</option>)}</SelectField><Field label={`Estimate as of ${i + 1}`} type="date" name={`progress.${i}.asOf`} value={p.asOf} onChange={v => editProgress(i, { asOf: v })}/><Field label={`Remaining hours ${i + 1}`} name={`progress.${i}.remainingHours`} value={p.remainingHours ?? ""} onChange={v => editProgress(i, { remainingHours: v || null })}/><Field label={`Remaining cost ${i + 1}`} name={`progress.${i}.remainingCost`} value={p.remainingCost ?? ""} onChange={v => editProgress(i, { remainingCost: v || null })}/></div>{([ ["completed", "Completed products"], ["outstanding", "Outstanding work"], ["issues", "Issues"], ["estimateBasis", "What the estimate is based on"] ] as const).map(([key, label]) => <Field key={key} label={`${label} ${i + 1}`} multiline name={`progress.${i}.${key}`} value={p[key]} onChange={v => editProgress(i, { [key]: v })}/>)}<Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => setPeriod(v => ({ ...v, progress: v.progress.filter((_, index) => i !== index) }))}>Remove progress row</Button></div>; })}
 <Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" disabled={!baseline} onClick={() => setPeriod(p => ({ ...p, progress: [...p.progress, { elementId: "", taskId: null, asOf: p.ends_on, completed: "", outstanding: "", issues: "", remainingHours: null, remainingCost: null, estimateBasis: "" }] }))}>Add progress and estimate</Button>
 {problem && <p role="alert" className="text-sm">{problem}</p>}
 <div><Button className="h-auto min-h-10 max-w-full whitespace-normal" type="submit">Save reporting period</Button></div></fieldset></form>
 {data.canManage && openSource && <SourceCheck key={period.id} programId={programId} data={data} period={period} openSource={openSource} reading={reading} disabled={disabled}/>}
 {dirty && <p role="status">Save the changed period before freezing it for review.</p>}
 {period.version > 0 && <div className="space-y-3"><Field label="Review, return, issue or correction note" name="note" value={actionNote} onChange={setActionNote} multiline/><div className="flex flex-wrap gap-2">{(["review", "return", "issue", "correct"] as const).filter(k => k === "review" ? ["draft", "returned", "correcting"].includes(period.state) : k === "correct" ? period.state === "issued" : period.state === "review").map(kind => <Button className="h-auto min-h-10 max-w-full whitespace-normal" key={kind} disabled={disabled || !actionNote.trim() || (kind === "review" && !!dirty)} onClick={() => void savePeriod({ kind, requestId: crypto.randomUUID(), periodId: period.id, expectedVersion: period.version, note: actionNote })}>{kind === "review" ? "Freeze report for review" : kind === "return" ? "Return for changes" : kind === "issue" ? "Issue reviewed report" : "Start corrected version"}</Button>)}</div><p className="text-sm">Pick the saved period above to see its frozen figures.</p></div>}
 {data.periods.find(p => p.id === period.id)?.review_snapshot && <Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" variant="outline" onClick={() => show(data.periods.find(p => p.id === period.id)!.review_snapshot!)}>See frozen budget position</Button>}
 <h4 className="font-semibold">Issued reports</h4>{data.reports.map(r => <div key={r.id} className="space-y-3 rounded-lg border p-3"><p>{r.snapshot.period.name} · version {r.version} · {r.corrects_report_id ? "Correction" : "Original"}</p><Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" variant="outline" onClick={() => show(r.snapshot)}>See issued budget</Button>{r.corrects_report_id && <CompareCorrection report={r} reports={data.reports} deliverables={data.deliverables}/>}<div className="flex flex-wrap gap-3">{(["pdf", "xlsx"] as const).map(format => { const status = exports[`${r.id}-${format}`]; return <div key={format} className="space-y-2"><Button className="h-auto min-h-10 max-w-full whitespace-normal" disabled={disabled} variant="outline" onClick={() => artifact(r.id, format, true)}>Prepare {format.toUpperCase()}</Button><Button className="h-auto min-h-10 max-w-full whitespace-normal" variant="ghost" onClick={() => artifact(r.id, format, false)}>Check {format.toUpperCase()}</Button>{status && <p role="status" className="text-sm">{workProgramWord(status.status)}{status.error ? `: ${status.error}` : ""}</p>}{status?.document?.checksum && <Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" variant="outline" onClick={async () => { try { await downloadAuthenticatedArtifact(`/api/knowledge-base/documents/${status.document!.id}/download?delivery=authenticated`, `management-${r.snapshot.period.name.replace(/[^a-zA-Z0-9-]/g, "-")}-v${r.version}.${format}`, status.document!.checksum!); } catch (e) { setExports(v => ({ ...v, [`${r.id}-${format}`]: { ...status, error: errorText(e, "The file could not be checked. Try again.") } })); } }}>Download {format.toUpperCase()}</Button>}</div>; })}</div><TechnicalDetails>Report ID: {r.id}. Checksum (SHA-256): {r.snapshot_hash}</TechnicalDetails></div>)}
 </section>
 {shown ? <BudgetPosition snapshot={shown} staff={data.staff} saved={data.actuals}/> : <section id="budget-position" className="rounded-xl border p-4"><h3 className="text-xl font-semibold">Budget position</h3><p className="text-sm">Pick an adopted version and dates to preview costs, or open a report above.</p></section>}
 <details className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">Cost rates, private</summary><form className="space-y-3 mt-3" onSubmit={async e => { e.preventDefault(); if (await save({ kind: "rate", requestId: crypto.randomUUID(), rateId: crypto.randomUUID(), ...rate })) setRate(current => current === rate ? { staffId: "", startsOn: "", endsOn: "", hourlyCost: "", sourceReference: "" } : current); }}><p className="text-sm">A new rate does not change past entries. Pick the rate on each entry.</p><SelectField label="Staff" name="staffId" value={rate.staffId} onChange={v => setRate(r => ({ ...r, staffId: v }))}><option value="">Select staff</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>{([ ["startsOn", "From", "date"], ["endsOn", "To", "date"], ["hourlyCost", "Hourly cost, not billing rate", "text"], ["sourceReference", "Where the rate comes from", "text"] ] as const).map(([key, label, type]) => <Field key={key} label={label} type={type} name={key} value={rate[key]} onChange={v => setRate(r => ({ ...r, [key]: v }))}/>)}<Button className="h-auto min-h-10 max-w-full whitespace-normal" disabled={disabled} type="submit">Save rate</Button></form></details>
 </>;
}
