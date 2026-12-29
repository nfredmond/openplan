import { cents, decimalText, summarizeReport, type PeriodReport, type ReportSnapshot } from "./reporting";

type Line = { label: string; value: string };
const exact = (s: string | null) => s === null ? "Unknown" : decimalText(cents(s));

/** Project only management fields. Neither the payroll history nor the rate records belong in the comparison. */
function lines(snapshot: ReportSnapshot, other: ReportSnapshot) {
 const { period, baseline } = snapshot;
 const { total, unknownHours } = summarizeReport(snapshot);
 const result = new Map<string, Line>();
 function add(key: string, label: string, value: string) {
  if (result.has(key)) throw new Error("Ambiguous report row");
  result.set(key, { label, value });
 }
 add("period", "Period", `${period.name} · ${period.starts_on} to ${period.ends_on}`);
 add("baseline", "Adopted baseline", `Revision ${baseline.revision} · ${baseline.id}`);
 add("cutoff", "Source cutoff", period.source_cutoff);
 for (const scope of ["period", "cumulative"] as const) {
  const row = total[scope];
  add(scope + "-total", scope === "period" ? "Period totals" : "Cumulative totals",
   `Incurred $${row.incurred} · commitments $${row.commitments} · billed $${row.billed} · payments $${row.payments} · ${row.hours} known hours` +
   (scope === "cumulative" && unknownHours ? " (opening hours incomplete)" : ""));
 }
 const elements = new Map(baseline.content_json.elements.map(e => [e.id, e]));
 function target(element: string, task: string | null) {
  const e = elements.get(element);
  return [e ? `${e.code} ${e.title}` : element, task && (e?.tasks.find(t => t.id === task)?.description || task)].filter(Boolean).join(" / ");
 }
 for (const v of snapshot.actuals) {
  const id = v.entry_id;
  const label = `${v.kind} · ${id}`;
  add(id, label, `${v.entry_date} · ${v.status}` + (v.status === "approved" ?
   ` · $${exact(v.amount)}${v.hours !== null || v.kind === "opening" ? ` · ${exact(v.hours)} hours` : ""}` : ""));
  if (v.status !== "approved") continue;
  // Several splits can have the same destination. Sum their saved cents, including rounding remainders.
  const splits = new Map<string, { label: string; amount: bigint; hours: bigint | null; share: number }>();
  for (const a of v.allocations) {
   const key = [id, a.element_id, a.task_id, a.deliverable_id].join("/");
   const split = splits.get(key) ?? { label: target(a.element_id, a.task_id) + (a.deliverable_id ? ` / Deliverable ${a.deliverable_id}` : ""), amount: BigInt(0), hours: BigInt(0), share: 0 };
   split.amount += cents(a.amount!);
   split.hours = a.hours === null || split.hours === null ? null : split.hours + cents(a.hours);
   split.share += a.share;
   splits.set(key, split);
  }
  for (const [key, split] of splits) {
   add(key, `${split.label} · ${label}`, `$${decimalText(split.amount)} · ${decimalText(BigInt(split.share))}%` +
    (split.hours !== null ? ` · ${decimalText(split.hours)} hours` : ""));
  }
 }
 for (const p of period.progress) {
  const key = `progress/${p.elementId}/${p.taskId}`;
  const label = target(p.elementId, p.taskId);
  for (const [field, name] of [["completed", "Completed products"], ["outstanding", "Outstanding work"], ["issues", "Issues"], ["asOf", "Estimate date"], ["estimateBasis", "Estimate basis"], ["remainingHours", "Remaining hours"], ["remainingCost", "Remaining cost ($)"]] as const) {
   const value = p[field];
   if (value !== null && value !== "") add(key + field, `${label} · ${name}`, field === "remainingHours" || field === "remainingCost" ? exact(value) : value);
  }
 }
 // Management issues document baseline funding, never a reimbursement split for individual costs.
 const otherFunds = new Set(other.baseline.content_json.preparation?.funds.filter(f => f.amount !== null && f.basis !== "unresolved").map(f => f.id));
 for (const f of baseline.content_json.preparation?.funds ?? []) {
  if (otherFunds.has(f.id) && f.amount !== null && f.basis !== "unresolved")
   add("fund/" + f.id, `Baseline fund · ${f.id}`, `${f.name} · ${f.vintage} · ${f.basis} · $${f.amount.toFixed(2)}`);
 }
 return result;
}

export function compareCorrection(report: PeriodReport, reports: readonly PeriodReport[]) {
 const previous = reports.find(r => r.id === report.corrects_report_id && r.period_id === report.period_id && r.version < report.version);
 if (!previous || [previous, report].some(r => r.snapshot.period.id !== r.period_id || r.snapshot.reimbursement || r.snapshot.workingPreview)) return null;
 const before = lines(previous.snapshot, report.snapshot);
 const after = lines(report.snapshot, previous.snapshot);
 const changes: string[][] = [];
 for (const key of new Set([...before.keys(), ...after.keys()])) {
  const a = before.get(key), b = after.get(key);
  if (a?.value === b?.value) continue;
  changes.push([!a ? "Added" : !b ? "Removed" : "Changed", b?.label ?? a!.label, a?.value ?? "Not recorded", b?.value ?? "Not recorded"]);
 }
 const reference = (r: PeriodReport) => `Version ${r.version} · ${r.id} · ${r.issued_at}`;
 return { previous: reference(previous), corrected: reference(report), changes };
}

export type Correction = NonNullable<ReturnType<typeof compareCorrection>>;
export async function correctionSheet(diff: Correction) {
 const { utils } = await import("xlsx");
 const rows = [["Change", "Reported item", diff.previous, diff.corrected], ...diff.changes];
 if (rows.length > 1048576 || rows.some(row => row.some(cell => cell.length > 32767))) throw new Error("Comparison exceeds worksheet limits");
 const sheet = utils.aoa_to_sheet(rows);
 sheet["!cols"] = [14, 55, 70, 70].map(wch => ({ wch }));
 const book = utils.book_new();
 utils.book_append_sheet(book, sheet, "Correction");
 return book;
}
