import { cents, decimalText, metric, summarizeReport, type PeriodReport, type ReportSnapshot } from "./reporting";

/** What the page supplies: the workspace clock, stored values in words and current deliverable titles. */
export type CorrectionWords = { time: (value: string) => string; word: (value: string) => string; deliverables?: readonly { id: string; title: string }[] };
type RowKind = "Report" | "Total" | "Entry" | "Split" | "Progress" | "Fund";
/** One issue's side of a row. Amount and hours are exact decimals, or null where this side counts none. */
export type CorrectionSide = { text: string; amount: string | null; hours: string | null };
type Line = CorrectionSide & { kind: RowKind; label: string; same: string; measure?: string; inPeriod?: boolean };
export type CorrectionRow = { change: "Added" | "Removed" | "Changed" | "Unchanged"; kind: RowKind; label: string; before?: CorrectionSide; after?: CorrectionSide; entries?: string };
const measures = [["incurred", "incurred cost"], ["commitments", "commitments"], ["billed", "billed"], ["payments", "payments"], ["hours", "known hours"]] as const;
const exact = (s: string) => decimalText(cents(s));

/** Project only management fields. Neither the payroll history nor the rate records belong in the comparison. */
function lines(snapshot: ReportSnapshot, other: ReportSnapshot, show: CorrectionWords) {
 const { period, baseline } = snapshot;
 const { total, unknownHours } = summarizeReport(snapshot);
 const result = new Map<string, Line>();
 function add(key: string, kind: RowKind, label: string, text: string, more: Partial<Line> = {}) {
  if (result.has(key)) throw new Error("Ambiguous report row");
  const line = { kind, label, text, amount: null, hours: null, ...more };
  result.set(key, { ...line, same: JSON.stringify([more.same ?? text, line.amount, line.hours]) });
 }
 add("period", "Report", "Period", `${period.name} · ${period.starts_on} to ${period.ends_on}`);
 add("baseline", "Report", "Adopted baseline", `Revision ${baseline.revision}`, { same: baseline.id });
 // Two spellings of one instant are the same cutoff. It reads on the workspace clock, as the budget position does.
 add("cutoff", "Report", "Source cutoff", show.time(period.source_cutoff), { same: String(Date.parse(period.source_cutoff) || period.source_cutoff) });
 for (const scope of ["period", "cumulative"] as const) for (const [key, name] of measures) {
  add(`total/${scope}/${key}`, "Total", `${scope === "period" ? "Period" : "Cumulative"} ${name}`,
   key === "hours" && scope === "cumulative" && unknownHours ? "Opening hours incomplete" : "", { [key === "hours" ? "hours" : "amount"]: total[scope][key] });
 }
 const elements = new Map(baseline.content_json.elements.map(e => [e.id, e]));
 const deliverables = new Map(show.deliverables?.map(d => [d.id, d.title]));
 function target(element: string, task: string | null) {
  const e = elements.get(element);
  return [e ? `${e.code} ${e.title}` : element, task && (e?.tasks.find(t => t.id === task)?.description || task)].filter(Boolean).join(" / ");
 }
 for (const v of snapshot.actuals) {
  const id = v.entry_id, counted = v.status === "approved", timed = v.kind === "labor" || v.kind === "opening";
  // The source key is what the ledger, the budget position and both issued files call this entry.
  const label = `${show.word(v.kind)} · ${v.source_key}`;
  // Only approved entries reach a total, so only they carry figures. Hours count for labor and opening balances alone.
  add(id, "Entry", label, `${v.entry_date} · ${show.word(v.status)} · ${v.detail.description}` + (counted && timed && v.hours === null ? " · hours not recorded" : ""), {
   amount: counted ? exact(v.amount!) : null, hours: counted && timed && v.hours !== null ? exact(v.hours) : null,
   measure: metric(v.kind), inPeriod: v.entry_date >= period.starts_on && v.kind !== "opening",
  });
  if (!counted) continue;
  // Several splits can have the same destination. Sum their saved cents, including rounding remainders.
  const splits = new Map<string, { label: string; amount: bigint; hours: bigint | null; share: number }>();
  for (const a of v.allocations) {
   const key = [id, a.element_id, a.task_id, a.deliverable_id].join("/");
   const split = splits.get(key) ?? { label: target(a.element_id, a.task_id) + (a.deliverable_id ? ` / ${deliverables.get(a.deliverable_id) ?? "Deliverable no longer available"}` : ""), amount: BigInt(0), hours: BigInt(0), share: 0 };
   split.amount += cents(a.amount!);
   split.hours = a.hours === null || split.hours === null ? null : split.hours + cents(a.hours);
   split.share += a.share;
   splits.set(key, split);
  }
  for (const [key, split] of splits) {
   add(key, "Split", `${split.label} · ${label}`, `${decimalText(BigInt(split.share))}% share`, { amount: decimalText(split.amount), hours: timed && split.hours !== null ? decimalText(split.hours) : null });
  }
 }
 for (const p of period.progress) {
  const key = `progress/${p.elementId}/${p.taskId}`;
  const label = target(p.elementId, p.taskId);
  for (const [field, name] of [["completed", "Completed products"], ["outstanding", "Outstanding work"], ["issues", "Issues"], ["asOf", "Estimate date"], ["estimateBasis", "Estimate basis"], ["remainingHours", "Remaining hours"], ["remainingCost", "Remaining cost"]] as const) {
   const value = p[field];
   if (value === null || value === "") continue;
   if (field === "remainingHours") add(key + field, "Progress", `${label} · ${name}`, "", { hours: exact(value) });
   else if (field === "remainingCost") add(key + field, "Progress", `${label} · ${name}`, "", { amount: exact(value) });
   else add(key + field, "Progress", `${label} · ${name}`, value);
  }
 }
 // Management issues document baseline funding, never a reimbursement split for individual costs.
 const otherFunds = new Set(other.baseline.content_json.preparation?.funds.filter(f => f.amount !== null && f.basis !== "unresolved").map(f => f.id));
 for (const f of baseline.content_json.preparation?.funds ?? []) {
  if (otherFunds.has(f.id) && f.amount !== null && f.basis !== "unresolved")
   add("fund/" + f.id, "Fund", `Baseline fund · ${f.name}`, `${f.name} · ${f.vintage} · ${show.word(f.basis)}`, { amount: f.amount.toFixed(2) });
 }
 return result;
}

/**
 * Corrected less previous, in cents. An entry or split absent from one issue counts nothing there.
 * Any other row needs a figure in both issues, so a missing estimate never reads as zero.
 */
export function correctionDifference(row: CorrectionRow, field: "amount" | "hours"): bigint | null {
 const a = row.before?.[field] ?? null, b = row.after?.[field] ?? null;
 if (a === null && b === null || (a === null || b === null) && row.kind !== "Entry" && row.kind !== "Split") return null;
 return cents(b ?? "0") - cents(a ?? "0");
}

export function compareCorrection(report: PeriodReport, reports: readonly PeriodReport[], show: CorrectionWords) {
 const previous = reports.find(r => r.id === report.corrects_report_id && r.period_id === report.period_id && r.version < report.version);
 if (!previous || [previous, report].some(r => r.snapshot.period.id !== r.period_id || r.snapshot.reimbursement || r.snapshot.workingPreview)) return null;
 const before = lines(previous.snapshot, report.snapshot, show);
 const after = lines(report.snapshot, previous.snapshot, show);
 const rows: CorrectionRow[] = [];
 for (const key of new Set([...before.keys(), ...after.keys()])) {
  const a = before.get(key), b = after.get(key), { kind, label } = b ?? a!;
  const row: CorrectionRow = { change: !a ? "Added" : !b ? "Removed" : a.same === b.same ? "Unchanged" : "Changed", kind, label, before: a, after: b };
  if (kind === "Total") {
   // Each total must move by exactly what its entries moved, to the cent, or the comparison is refused.
   const [, scope, measure] = key.split("/");
   let entries = BigInt(0);
   for (const [side, sign] of [[before, -BigInt(1)], [after, BigInt(1)]] as const) for (const line of side.values()) {
    if (line.kind !== "Entry" || scope === "period" && !line.inPeriod) continue;
    entries += sign * cents(measure === "hours" ? line.hours ?? "0" : line.measure === measure ? line.amount ?? "0" : "0");
   }
   if (entries !== correctionDifference(row, measure === "hours" ? "hours" : "amount")) throw new Error("Entry differences do not reconcile to the issue totals");
   row.entries = decimalText(entries);
  } else if (row.change === "Unchanged") continue;
  rows.push(row);
 }
 const reference = (r: PeriodReport) => ({ id: r.id, text: `Version ${r.version} · issued ${show.time(r.issued_at)}`, currency: r.snapshot.baseline.content_json.currency });
 return { previous: reference(previous), corrected: reference(report), rows };
}

export type Correction = NonNullable<ReturnType<typeof compareCorrection>>;
/** Figures are numeric cells. Typed text stays a text cell, which a spreadsheet never evaluates. */
export async function correctionSheet(diff: Correction) {
 const { utils } = await import("xlsx");
 const number = (value: bigint | null) => value === null ? "" : (value < 0 ? -value : value) < BigInt(1e14) ? Number(decimalText(value)) : decimalText(value);
 const figure = (side: CorrectionSide | undefined, other: CorrectionSide | undefined, field: "amount" | "hours") =>
  side?.[field] != null ? number(cents(side[field])) : other?.[field] == null ? "" : side ? "Not counted" : "Not recorded";
 const rows: (string | number)[][] = [
  ["Change", "Row type", "Reported item", "Previous", "Corrected", "Previous amount", "Corrected amount", "Amount difference", "Previous hours", "Corrected hours", "Hours difference", "Sum of entry differences"],
  ["", "Report", "Issue", ...[diff.previous, diff.corrected].map(r => `${r.text} · Report ID ${r.id}`)],
  ...diff.rows.map(r => [r.change, r.kind, r.label, r.before ? r.before.text : "Not recorded", r.after ? r.after.text : "Not recorded",
   ...(["amount", "hours"] as const).flatMap(field => [figure(r.before, r.after, field), figure(r.after, r.before, field), number(correctionDifference(r, field))]),
   r.entries === undefined ? "" : number(cents(r.entries))]),
 ];
 if (rows.length > 1048576 || rows.some(row => row.some(cell => typeof cell === "string" && cell.length > 32767))) throw new Error("Comparison exceeds worksheet limits");
 const sheet = utils.aoa_to_sheet(rows);
 sheet["!cols"] = [12, 10, 55, 60, 60, 16, 16, 16, 14, 14, 14, 20].map(wch => ({ wch }));
 sheet["!autofilter"] = { ref: sheet["!ref"]! };
 for (const key of Object.keys(sheet)) if (!key.startsWith("!") && sheet[key].t === "n") sheet[key].z = "#,##0.00;[Red](#,##0.00)";
 const book = utils.book_new();
 utils.book_append_sheet(book, sheet, "Correction");
 return book;
}
