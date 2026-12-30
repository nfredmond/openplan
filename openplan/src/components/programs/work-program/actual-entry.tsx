"use client";
import { useImperativeHandle, useState, type Ref } from "react";
import { describeReadFailure } from "@/lib/http/request-failure";
import { Button } from "@/components/ui/button";
import type { Refusal } from "@/components/ui/entry-refusal";
import { Field, SelectField } from "./fields";
import { useReportingDraft } from "./reporting-drafts";
import { formatMoney } from "@/lib/money/format";
import { entryName, TechnicalDetails, useEntryZone, workProgramWord } from "./display";
import { latestActuals, type ActualCommand, type ActualVersion } from "@/lib/programs/work-program/reporting";
import { counted } from "@/lib/text/words";
import type { WorkProgramDraft } from "@/lib/programs/work-program/schema";
import { todayIn, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
export type ReportingData = {
 cutoff?: string;
 projects?: { id: string; name: string }[];
 contracts?: { id: string; title: string; project_id: string | null }[];
 deliverables?: { id: string; title: string; project_id: string }[];
 timeSources?: { id: string; work_program_id: string | null; staff_id: string; engagement_id: string | null; entry_date: string; hours: string; notes: string; billable: boolean }[];
 spendSources?: { id: string; work_program_id: string | null; project_id: string; entry_date: string; amount: string; description: string }[];
 canManage: boolean; staff: { id: string; name: string; active: boolean; user_id: string | null }[];
 revisions: { id: string; revision: number; content_json: WorkProgramDraft; content_sha256: string; source_ids: string[] }[];
 actuals?: ActualVersion[]; rates?: { id: string; staff_id: string; hourly_cost: string; starts_on: string; ends_on: string }[];
 ownTime?: { entryId: string; version: number; entryDate: string; hours: string; billable: boolean; description: string; sourceKey: string; sourceReference: string; staffId: string; revisionId: string; projectId: string | null; contractId: string | null; allocations: ActualCommand["allocations"] }[];
};
const csvFields = { sourceKey: "ID", entryDate: "date", description: "description", hours: "hours", amount: "amount", staffId: "staff ID", elementId: "work element ID", taskId: "task ID", projectId: "project ID" };

/** A blank entry, dated today on the workspace calendar (`timeZone`; UTC when absent). */
export function newActual(revisionId: string, canManage: boolean, timeZone: string = UTC_TIME_ZONE): ActualCommand {
 return { requestId: crypto.randomUUID(), entryId: crypto.randomUUID(), expectedVersion: 0, revisionId, kind: "labor", status: "draft", entryDate: todayIn(timeZone), sourceKey: "", sourceReference: "", description: "", staffId: null, projectId: null, contractId: null, timeEntryId: null, spendEntryId: null, hours: null, amount: null, basis: canManage ? "recorded" : "unvalued", rateId: null, billable: false, allocations: [], openingStart: null, openingEnd: null, correctionNote: "", openingBasis: "", reconciliationNote: "", linkedRecordReference: "" };
}
export type CurrentSource = NonNullable<ReportingData["timeSources"]>[number] | NonNullable<ReportingData["spendSources"]>[number];
export type OpenSource = (source: CurrentSource | ActualVersion, revisionId: string, projectId: string | null) => void;
function sourceFields(source: CurrentSource): Partial<ActualCommand> {
 return "staff_id" in source ? { timeEntryId: source.id, staffId: source.staff_id, contractId: source.engagement_id, hours: String(source.hours), entryDate: source.entry_date, billable: source.billable, description: source.notes || "Existing time", sourceKey: `time:${source.id}`, sourceReference: `Existing time entry ${source.id}` } : { spendEntryId: source.id, amount: String(source.amount), entryDate: source.entry_date, description: source.description, basis: "recorded", sourceKey: `expense:${source.id}`, sourceReference: `Existing expense entry ${source.id}` };
}
function correction(v: ActualVersion): ActualCommand {
 return { ...v.detail, requestId: crypto.randomUUID(), expectedVersion: v.version, correctionNote: "", timeEntryId: null, spendEntryId: null };
}
/** `refused` takes a plain refusal that is not about the boxes on the page, such as one row of a file. */
export type SaveEntry<T = ActualCommand> = (command: T, refused?: (why: Refusal) => unknown) => Promise<boolean>;
const focusWhenShown = (node: HTMLElement | null) => node?.focus();
export function ActualEntry({ programId, data, save, disabled, ref }: { ref?: Ref<OpenSource>; programId: string; data: ReportingData; save: SaveEntry; disabled: boolean }) {
 const { timeZone } = useEntryZone();
 const [command, setCommand] = useReportingDraft(data.canManage ? "managerEntry" : "staffEntry", () => newActual(data.revisions.at(-1)?.id ?? "", data.canManage, timeZone));
 const [csv, setCsv] = useState(""), [filename, setFilename] = useState("");
 const [mapping, setMapping] = useState<Record<string, string>>({ sourceKey: "source_key", entryDate: "date", description: "description", hours: "hours", amount: "amount" });
 const [preview, setPreview] = useState<{ row: number; duplicate: boolean; errors: string[]; command: ActualCommand | null }[]>([]), [message, setMessage] = useState(""), [refusedRow, setRefusedRow] = useState("");
 const revision = data.revisions.find(r => r.id === command.revisionId);
 const currency = revision?.content_json.currency ?? data.revisions.at(-1)?.content_json.currency;
 const money = (amount: string | null | undefined) => formatMoney(amount, { precision: "cents", currency, absent: "no cost yet" });
 const patch = (values: Partial<ActualCommand>) => { setCommand(c => ({ ...c, ...values })); setPreview([]); };
 const latest = latestActuals(data.actuals ?? []);
 useImperativeHandle(ref, (): OpenSource => (source, revisionId, projectId) => {
  if (disabled || !data.canManage) return;
  setPreview([]);
  setCommand("entry_id" in source ? correction(source) : {
   ...newActual(revisionId, true, timeZone), projectId, kind: "staff_id" in source ? "labor" : "expense", ...sourceFields(source),
  });
  document.getElementById("actual-work")?.focus();
 }, [disabled, data.canManage, timeZone, setCommand]);
 async function importRows() {
  setMessage(""); setRefusedRow("");
  for (const { row, command: entry } of preview) {
   if (!entry) continue;
   const refusals: Refusal[] = [];
   if (await save(entry, why => refusals.push(why))) continue;
   if (refusals.length) setRefusedRow(`Row ${row} was not imported. ${refusals[0].error ?? ""} Correct the file or the choices above, then preview again. Rows already saved are skipped.`);
   else setMessage(`Import stopped at row ${row}. Retry that save at the top, then preview again. Rows already saved are skipped.`);
   return;
  }
  setPreview([]); setMessage("New rows saved.");
 }
 async function previewCsv() {
  setMessage(""); setRefusedRow("");
  try {
   const response = await fetch(`/api/programs/${programId}/work-program/reporting/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csv, filename, mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)), defaults: { ...command, sourceKey: command.sourceKey || "From the CSV", sourceReference: command.sourceReference || "CSV file", description: command.description || "From the CSV" } }) });
   const result = await response.json(); if (!response.ok) throw new Error(result.error); setPreview(result.rows); setMessage(`${counted(result.rows.length, "row")} read. Repeated and invalid rows will not be imported.`);
  } catch (e) { setMessage(describeReadFailure(e, "check the file")); }
 }
 return <section tabIndex={-1} id="actual-work" className="space-y-5 rounded-xl border p-4 min-w-0">
  <h3 className="text-xl font-semibold">Actual work</h3><p className="text-sm text-muted-foreground">Enter time and costs for this work program. An owner or administrator approves each cost. Billing, commitments and payments never add to costs.</p>
  <form className="space-y-4" onSubmit={async e => {
   e.preventDefault();
   if (await save(command)) {
    const blank = newActual(command.revisionId, data.canManage, timeZone);
    setCommand(current => current === command ? blank : current);
   }
  }}>
   <fieldset disabled={disabled} className="space-y-4 min-w-0">
   <div className="grid gap-4 md:grid-cols-2">
    <SelectField label="Work program version" name="revisionId" value={command.revisionId} onChange={v => patch({ revisionId: v, allocations: [] })}>{data.revisions.map(r => <option key={r.id} value={r.id}>Version {r.revision}</option>)}</SelectField>
    {data.canManage && <SelectField label="Entry kind" name="kind" value={command.kind} onChange={v => patch({ kind: v as ActualCommand["kind"] })}>{["labor", "expense", "opening", "commitment", "billed", "payment"].map(k => <option key={k} value={k}>{workProgramWord(k)}</option>)}</SelectField>}
    <Field label="Entry date" type="date" name="entryDate" value={command.entryDate} onChange={v => patch({ entryDate: v })}/>
    <Field label="ID in your own books" name="sourceKey" value={command.sourceKey} onChange={v => patch({ sourceKey: v })}/>
    <Field label="Where this comes from" name="sourceReference" value={command.sourceReference} onChange={v => patch({ sourceReference: v })}/>
    <Field label="Description" name="description" value={command.description} onChange={v => patch({ description: v })}/>
    <SelectField label="Staff" name="staffId" value={command.staffId ?? ""} onChange={v => patch({ staffId: v || null })}><option value="">No one</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.name}{s.active ? "" : " (inactive)"}</option>)}</SelectField>
    <Field label="Hours" name="hours" value={command.hours ?? ""} onChange={v => patch({ hours: v || null })}/>
    {data.canManage && <><SelectField label="Cost" name="basis" value={command.basis} onChange={v => patch({ basis: v as ActualCommand["basis"] })}><option value="recorded">An amount you enter</option><option value="cost_rate">Hours at an approved cost rate</option><option value="unvalued">No cost yet</option></SelectField>
    {command.basis === "cost_rate" ? <SelectField label="Approved cost rate" name="rateId" value={command.rateId ?? ""} onChange={v => patch({ rateId: v || null })}><option value="">Select rate</option>{data.rates?.filter(r => r.staff_id === command.staffId).map(r => <option key={r.id} value={r.id}>{money(r.hourly_cost)} an hour · {r.starts_on} to {r.ends_on}</option>)}</SelectField> : <Field label="Amount" name="amount" value={command.amount ?? ""} onChange={v => patch({ amount: v || null })}/>}
    <SelectField label="Status" name="status" value={command.status} onChange={v => patch({ status: v as ActualCommand["status"] })}><option value="draft">Draft</option><option value="approved">Approved</option><option value="excluded">Left out, with a reason</option></SelectField>
    <SelectField label="Contract (optional)" name="contractId" value={command.contractId ?? ""} onChange={v => patch({ contractId: v || null, timeEntryId: null })}><option value="">Agency work, no client contract</option>{data.contracts?.filter(c => c.project_id === command.projectId).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</SelectField>
    {command.kind === "labor" && !command.expectedVersion && <SelectField label="Use existing time (optional)" name="timeEntryId" value={command.timeEntryId ?? ""} onChange={v => { const source = data.timeSources?.find(t => t.id === v); patch(source ? sourceFields(source) : { timeEntryId: null }); }}><option value="">Create a new time entry</option>{data.timeSources?.filter(t => !t.work_program_id && t.staff_id === command.staffId && t.engagement_id === command.contractId).map(t => <option key={t.id} value={t.id}>{t.entry_date} · {t.hours} hours · {t.notes}</option>)}</SelectField>}
    {command.kind === "expense" && !command.expectedVersion && <SelectField label="Use an existing expense (optional)" name="spendEntryId" value={command.spendEntryId ?? ""} onChange={v => { const source = data.spendSources?.find(t => t.id === v); patch(source ? sourceFields(source) : { spendEntryId: null }); }}><option value="">Create a new expense</option>{data.spendSources?.filter(t => !t.work_program_id && t.project_id === command.projectId).map(t => <option key={t.id} value={t.id}>{t.entry_date} · {money(t.amount)} · {t.description}</option>)}</SelectField>}</>}
   </div>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={command.billable} onChange={e => patch({ billable: e.target.checked })}/>Billable work</label>
   <div className="space-y-3"><h4 className="font-semibold">Work elements</h4><p className="text-sm">Shares must add up to 100%. An entry with none cannot be approved.</p>
   {command.allocations.map((a, i) => {
    const element = revision?.content_json.elements.find(e => e.id === a.elementId);
    const change = (value: Partial<typeof a>) => patch({ allocations: command.allocations.map((row, ix) => ix === i ? { ...row, ...value } : row) });
    return <div key={i} className="grid gap-3 rounded-lg border p-3 md:grid-cols-2">
     <SelectField label={`Element ${i + 1}`} name={`allocations.${i}.elementId`} value={a.elementId} onChange={v => { const e = revision?.content_json.elements.find(e => e.id === v); patch({ projectId: e?.projectId ?? null, allocations: command.allocations.map((row, ix) => ix === i ? { ...row, elementId: v, taskId: null, deliverableId: null } : row) }); }}><option value="">Select element</option>{revision?.content_json.elements.map(e => <option key={e.id} value={e.id}>{e.code} {e.title}</option>)}</SelectField>
     <SelectField label={`Task ${i + 1}`} name={`allocations.${i}.taskId`} value={a.taskId ?? ""} onChange={v => change({ taskId: v || null })}><option value="">Whole element</option>{element?.tasks.map(t => <option key={t.id} value={t.id}>{t.description}</option>)}</SelectField>
     <Field label={`Share ${i + 1} (%)`} name={`allocations.${i}.share`} value={String(a.share / 100)} onChange={v => change({ share: Math.round(Number(v) * 100) })}/>
     <SelectField label={`Deliverable ${i + 1} (optional)`} name={`allocations.${i}.deliverableId`} value={a.deliverableId ?? ""} onChange={v => change({ deliverableId: v || null })}><option value="">No deliverable</option>{data.deliverables?.filter(d => d.project_id === command.projectId).map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</SelectField>
     <Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => patch({ allocations: command.allocations.filter((_, ix) => ix !== i) })}>Remove share</Button>
    </div>;
   })}<Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => patch({ allocations: [...command.allocations, { elementId: "", taskId: null, deliverableId: null, share: command.allocations.length ? 5000 : 10000 }] })}>Add a work element</Button></div>
   {command.kind === "opening" && <><Field label="Opening balance from" type="date" name="openingStart" value={command.openingStart ?? ""} onChange={v => patch({ openingStart: v || null })}/><Field label="Opening balance to" type="date" name="openingEnd" value={command.openingEnd ?? ""} onChange={v => patch({ openingEnd: v || null })}/><Field label="What the opening balance is based on" multiline name="openingBasis" value={command.openingBasis} onChange={v => patch({ openingBasis: v })}/></>}
   <Field label="Reason for a correction or for leaving it out" multiline name="correctionNote" value={command.correctionNote} onChange={v => patch({ correctionNote: v })}/>
   {data.canManage && <><Field label="If this overlaps other time or payroll, how you compared them" multiline name="reconciliationNote" value={command.reconciliationNote} onChange={v => patch({ reconciliationNote: v })}/><Field label="Related invoice, claim or payment" name="linkedRecordReference" value={command.linkedRecordReference} onChange={v => patch({ linkedRecordReference: v })}/></>}
   <div className="flex flex-wrap gap-2"><Button className="h-auto min-h-10 max-w-full whitespace-normal" type="submit">{command.expectedVersion ? "Save correction" : "Save entry"}</Button><Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => setCommand(newActual(command.revisionId, data.canManage, timeZone))}>New entry</Button></div>
   </fieldset>
  </form>
  {data.canManage && <details className="rounded-lg border p-3"><summary className="cursor-pointer font-semibold">Import from CSV</summary><div className="space-y-3 mt-3"><p className="text-sm">The kind, cost, staff and work elements chosen above apply to every row. A repeated ID is skipped.</p><label className="block text-sm">CSV file<input className="block max-w-full" type="file" accept=".csv,text/csv" onClick={e => { e.currentTarget.value = ""; /* Choosing the corrected file again must read it again. */ }} onChange={async e => { const f = e.target.files?.[0]; if (f) { setCsv(await f.text()); setFilename(f.name); setPreview([]); } }}/></label><div className="grid gap-3 md:grid-cols-3">{Object.entries(csvFields).map(([f, name]) => <Field key={f} label={`Column for ${name}`} value={mapping[f] ?? ""} onChange={v => { setMapping(m => ({ ...m, [f]: v })); setPreview([]); }}/>)}</div><Button className="h-auto min-h-10 max-w-full whitespace-normal" type="button" variant="outline" disabled={!csv || disabled} onClick={previewCsv}>Preview import</Button><p role="status">{message}</p>{preview.length > 0 && <><div className="max-h-80 overflow-auto">{preview.map(r => <p key={r.row} className="border-b py-2 text-sm">Row {r.row}: {r.duplicate ? "Already entered, skipped" : r.errors.length ? r.errors.join("; ") : [r.command?.entryDate, r.command?.description, r.command?.hours && `${r.command.hours} hours`, money(r.command?.amount), workProgramWord(r.command?.status)].filter(Boolean).join(" · ")}</p>)}</div><Button className="h-auto min-h-10 max-w-full whitespace-normal" disabled={disabled || !preview.some(r => r.command)} onClick={() => void importRows()}>Import valid rows</Button>{refusedRow && <p ref={focusWhenShown} tabIndex={-1} role="alert" className="text-sm text-destructive">{refusedRow}</p>}</>}</div></details>}
  <div className="space-y-2"><h4 className="font-semibold">Entries</h4>{latest.map(v => <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-3 text-sm"><div className="min-w-0 space-y-1"><p className="font-medium [overflow-wrap:anywhere]">{entryName(v, data.staff)}</p><p>{[workProgramWord(v.kind), v.hours !== null && `${v.hours} hours`, money(v.amount), workProgramWord(v.status)].filter(Boolean).join(" · ")}</p><TechnicalDetails>ID: {v.source_key}. Version {v.version}.</TechnicalDetails></div><Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" variant="outline" aria-label={`Correct ${entryName(v, data.staff)}`} onClick={() => setCommand(correction(v))}>Correct</Button></div>)}{data.ownTime?.map(v => <div key={`${v.entryId}-${v.version}`} className="flex flex-wrap gap-2"><span>{v.description} · {v.entryDate} · {v.hours} hours</span><Button className="h-auto min-h-10 max-w-full whitespace-normal hover:bg-background hover:text-foreground" variant="outline" onClick={() => setCommand({ ...newActual(v.revisionId, false), entryId: v.entryId, expectedVersion: v.version, entryDate: v.entryDate, hours: v.hours, billable: v.billable, description: v.description, sourceKey: v.sourceKey, sourceReference: v.sourceReference, staffId: v.staffId, projectId: v.projectId, contractId: v.contractId, allocations: v.allocations })} aria-label={`Correct ${v.entryDate} · ${v.description}`}>Correct</Button></div>)}{!latest.length && !data.ownTime?.length && <p className="text-sm text-muted-foreground">{data.canManage ? "No entries yet." : "You have no draft entries. Only owners and administrators see the rest."}</p>}</div>
 </section>;
}
