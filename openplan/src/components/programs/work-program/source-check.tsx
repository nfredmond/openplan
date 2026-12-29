"use client";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money/format";
import { latestActuals, type ActualVersion, type ReportingPeriod } from "@/lib/programs/work-program/reporting";
import type { CurrentSource, OpenSource, ReportingData } from "./actual-entry";
import { SelectField } from "./fields";
import { TechnicalDetails, useSavedTime, workProgramWord } from "./display";

const statuses = ["unassigned", "draft", "excluded", "approved"] as const;

/** Use the linked source ID, never similar text, amount, or a staff/date coincidence. */
function currentSources(data: ReportingData, programId: string) {
 if (!data.canManage || !data.timeSources || !data.spendSources || !data.actuals || !data.contracts || !data.projects || !data.cutoff) return null;
 const linked = new Map<string, ActualVersion>();
 const unlinked: ActualVersion[] = [];
 for (const v of latestActuals(data.actuals)) {
  if (v.time_entry_id) linked.set("time/" + v.time_entry_id, v);
  else if (v.spend_entry_id) linked.set("expense/" + v.spend_entry_id, v);
  // An expense with no project or no amount has no project expense behind it. It still belongs to this program.
  else if (v.kind === "labor" || v.kind === "expense") unlinked.push(v);
 }
 const contracts = new Map(data.contracts.map(c => [c.id, c]));
 const projects = new Map(data.projects.map(p => [p.id, p.name]));
 const staff = new Map(data.staff.map(s => [s.id, s.name]));
 const seen = new Set<string>();
 const rows = [];
 function row(key: string, time: boolean, source: CurrentSource | undefined, actual: ActualVersion | undefined, contractId: string | null | undefined, project: string | null | undefined) {
  const contract = contractId ? contracts.get(contractId) : null;
  if (contractId && !contract) return null;
  const projectId = project ?? contract?.project_id ?? null;
  const staffId = source && "staff_id" in source ? source.staff_id : actual?.staff_id;
  const text = source ? "notes" in source ? source.notes : source.description : actual!.detail.description;
  return { key, time, actual, source, contract, projectId, date: (source ?? actual!).entry_date, id: source?.id ?? actual!.source_key,
   // Work mapped to a project without a contract keeps only the project's ID, and the project can since have been deleted.
   project: projectId && (projects.get(projectId) ?? "Project no longer available"), status: actual?.status ?? "unassigned",
   label: time ? `${staffId && staff.get(staffId) || "Staff time"} · ${source && "hours" in source ? source.hours : actual!.hours} hours · ${text ?? ""}`
    : `Expense · ${formatMoney(source && "amount" in source ? source.amount : actual!.amount, { precision: "cents", absent: "No amount" })} · ${text}` };
 }
 for (const source of [...data.timeSources, ...data.spendSources] as CurrentSource[]) {
  if (source.work_program_id !== null && source.work_program_id !== programId) continue;
  const time = "staff_id" in source;
  const key = (time ? "time/" : "expense/") + source.id;
  const actual = linked.get(key);
  if (seen.has(key) || !!actual !== !!source.work_program_id || (actual && actual.entry_date !== source.entry_date)) return null;
  seen.add(key);
  linked.delete(key);
  const next = row(key, time, source, actual, time ? source.engagement_id : actual?.detail.contractId, time ? actual?.detail.projectId : source.project_id);
  if (!next) return null;
  rows.push(next);
 }
 if (linked.size) return null;
 for (const actual of unlinked) {
  const next = row("entry/" + actual.entry_id, actual.kind === "labor", undefined, actual, actual.detail.contractId, actual.detail.projectId);
  if (!next) return null;
  rows.push(next);
 }
 return rows.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

type Props = { programId: string; data: ReportingData; period: ReportingPeriod; openSource: OpenSource; reading?: boolean; disabled: boolean };
export function SourceCheck({ programId, data, period, openSource, reading, disabled }: Props) {
 const [open, setOpen] = useState(false);
 const [scope, setScope] = useState("");
 const [limit, setLimit] = useState(50);
 const savedTime = useSavedTime();
 const sources = useMemo(() => open ? currentSources(data, programId) : null, [open, data, programId]);
 const rows = sources?.filter(r => r.date >= period.starts_on && r.date <= period.ends_on &&
  (!scope || scope === "project/" + r.projectId || (r.contract && scope === "contract/" + r.contract.id)));
 const revision = period.baseline_id ?? data.revisions.at(-1)?.id;
 return <section className="space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
  <h4><Button type="button" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide source check" : "Check sources"}</Button></h4>
  {open && (reading ? <p role="status">Reading sources…</p> : !rows || !revision ? <p role="alert">Source check incomplete. Reload entries before reviewing counts.</p>
   : !period.starts_on || !period.ends_on || period.starts_on > period.ends_on ? <p>Choose a period start and end above.</p> : <>
    <h5 className="font-semibold">Current time and expenses · {period.starts_on} to {period.ends_on}</h5>
    <p>Read {savedTime(data.cutoff!)}. These counts include entries saved after the report cutoff. Frozen reports stay unchanged.</p>
    <p>Leave unrelated work unassigned. Even an exclusion links a source to this program. A possible omission gives no authority to charge a cost or claim reimbursement.</p>
    <SelectField label="Project or contract" value={scope} onChange={v => { setScope(v); setLimit(50); }}>
     <option value="">All visible projects and contracts</option>
     {data.projects?.map(p => <option key={p.id} value={"project/" + p.id}>Project · {p.name}</option>)}
     {data.contracts?.map(c => <option key={c.id} value={"contract/" + c.id}>Contract · {c.title}</option>)}
    </SelectField>
    {scope.startsWith("contract/") && <p>Only sources linked to this contract appear. Select the project to check other expenses.</p>}
    <p role="status">{rows.length} {rows.length === 1 ? "source" : "sources"} · {statuses.map(status => `${rows.filter(r => r.status === status).length} ${status}`).join(" · ")}</p>
    {!rows.length && <p>No matching entries. Check the dates and project or contract, then reload entries.</p>}
    {rows.slice(0, limit).map(r => <div key={r.key} className="space-y-1 border-t pt-2">
     <p className="font-medium">{workProgramWord(r.status)} · {r.date} · {r.label}</p>
     <p>{[r.project, r.contract?.title].filter(Boolean).join(" / ")}</p>
     <TechnicalDetails>Source ID · {r.id}</TechnicalDetails>
     {r.status === "excluded" && <p>Reason · {r.actual?.detail.correctionNote}</p>}
     <Button type="button" variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal print:hidden" disabled={disabled}
      onClick={() => openSource(r.actual ?? r.source!, revision, r.projectId)}>Open {r.time ? "time" : "expense"} entry</Button>
    </div>)}
    {rows.length > limit && <Button type="button" variant="outline" onClick={() => setLimit(limit + 50)}>Show more ({limit} of {rows.length})</Button>}
   </>)}
 </section>;
}
