import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { actualCommandSchema, cents, decimalText, summarizeReport, type ActualCommand, type ActualVersion, type PeriodReport, type ReportSnapshot } from "@/lib/programs/work-program/reporting";
import { WorkProgramCalendar, workProgramWord } from "@/components/programs/work-program/display";
import { formatWorkspaceRecordTime } from "@/lib/time/workspace-calendar";
import { previewActualCsv } from "@/lib/programs/work-program/reporting-import";
import { buildPeriodReportWorkbook, buildPeriodReportHtml } from "@/lib/programs/work-program/reporting-export";
import { read, utils, write } from "xlsx";
import { createElement } from "react";
import { fireEvent, render } from "@testing-library/react";
import { PeriodReporting } from "@/components/programs/work-program/period-reporting";
import { compareCorrection, correctionSheet } from "@/lib/programs/work-program/report-correction";
import { emptyStructuredPreparation } from "@/lib/programs/work-program/reconciliation";
import JSZip from "jszip";
import { writeWorkProgramWorkbook } from "@/lib/programs/work-program/export";
function fixture() {
 const element = randomUUID(), task = randomUUID();
 const command: ActualCommand = actualCommandSchema.parse({ requestId: randomUUID(), entryId: randomUUID(), expectedVersion: 0, revisionId: randomUUID(), kind: "labor", status: "approved", entryDate: "2026-08-01", sourceKey: "synthetic-1", sourceReference: "Synthetic payroll source", description: "Engineering fixture, no agency spending", hours: "1.00", amount: "12.35", basis: "recorded", allocations: [{ elementId: element, taskId: task, share: 10000 }] });
 const actual: ActualVersion = { id: randomUUID(), entry_id: command.entryId, version: 1, revision_id: command.revisionId, source_key: command.sourceKey, entry_date: command.entryDate, kind: command.kind, staff_id: randomUUID(), staffName: "Synthetic staff", amount: command.amount, hours: command.hours, status: "approved", valuation_basis: "recorded", detail: command, created_at: "2026-09-01T00:00:00Z", allocations: [{ element_id: element, task_id: task, deliverable_id: null, share: 10000, amount: command.amount, hours: command.hours }] };
 const snapshot: ReportSnapshot = { schemaVersion: 1, period: { id: randomUUID(), name: "Synthetic August", starts_on: "2026-08-01", ends_on: "2026-08-31", baseline_id: command.revisionId, source_cutoff: "2026-09-01T01:00:00Z", version: 1, state: "review", progress: [{ elementId: element, taskId: null, asOf: "2026-08-31", completed: "First draft", outstanding: "Review", issues: "None reported", remainingCost: "20.01", remainingHours: "2.00", estimateBasis: "Synthetic remaining work estimate" }], note: "Synthetic", review_snapshot: null }, baseline: { id: command.revisionId, revision: 1, content_sha256: "a".repeat(64), source_ids: [], content_json: { schemaVersion: 1, documentKind: "owp", agency: "Synthetic agency", responsibleAuthority: "Synthetic board", authorityBasis: "No agency authority", periodStart: "2026-07-01", periodEnd: "2027-06-30", introduction: "", staffing: "", financialNotes: "", currency: "USD", priorBalance: null, priorBalanceBasis: "", elements: [{ id: element, source: null, code: "100", title: "Synthetic work", disposition: "continuing", decisionNote: "Continue synthetic work", objective: "", discussion: "", responsible: "", schedule: "", personMonths: null, budgetTreatment: "included", budgetTreatmentNote: "", tasks: [{ id: task, description: "Draft", responsible: "", schedule: "" }], products: [], budget: [{ id: randomUUID(), kind: "cost", label: "Cost", amount: 100.01, fundingYear: "2026", basis: "proposed", note: "" }], projectId: null }] } }, actuals: [actual], valuationHistory: [actual], reviewNote: "Synthetic review" };
 return { command, actual, snapshot, element, task };
}
function issues() {
 const { snapshot, actual } = fixture();
 const tasks = snapshot.baseline.content_json.elements[0].tasks;
 tasks.push({ ...tasks[0], id: randomUUID(), description: "Map review" });
 actual.amount = actual.allocations[0].amount = "80.00";
 actual.hours = actual.allocations[0].hours = "2.00";
 actual.valuation_basis = "cost_rate";
 actual.costRate = { id: randomUUID(), hourly_cost: "40.00", source_reference: "Private rate evidence", starts_on: "2026-01-01", ends_on: "2026-12-31" };
 const original = { id: randomUUID(), period_id: snapshot.period.id, version: 1, snapshot, snapshot_hash: "a".repeat(64), issued_at: "2026-09-01T02:00:00Z", corrects_report_id: null };
 const corrected = { ...structuredClone(original), id: randomUUID(), version: 3, corrects_report_id: original.id, issued_at: "2026-09-03T02:00:00Z" };
 const next = corrected.snapshot.actuals[0];
 next.id = randomUUID(); next.version++;
 next.allocations[0].task_id = tasks[1].id;
 corrected.snapshot.period.progress[0].completed = "Revised map";
 corrected.snapshot.period.source_cutoff = "2026-09-02T01:00:00Z";
 return { original, corrected };
}

const calendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" as const };
const show = { time: (value: string) => formatWorkspaceRecordTime(value, calendar), word: workProgramWord };
type Cells = (string | number | undefined)[];
function compared(corrected: PeriodReport, reports: PeriodReport[]) {
 const view = render(createElement(WorkProgramCalendar, { calendar } as Parameters<typeof WorkProgramCalendar>[0], createElement(PeriodReporting, { programId: randomUUID(), data: { canManage: true, staff: [], revisions: [corrected.snapshot.baseline], events: [], periods: [], reports }, save: async () => false, disabled: false })));
 fireEvent.click(view.getByRole("button", { name: "Compare correction" }));
 return view;
}
async function sheetOf(corrected: PeriodReport, reports: PeriodReport[]) {
 const book = read(write(await correctionSheet(compareCorrection(corrected, reports, show)!), { type: "array", bookType: "xlsx" }));
 return { sheet: book.Sheets.Correction, rows: utils.sheet_to_json<Cells>(book.Sheets.Correction, { header: 1, defval: "" }) };
}

it("shows an equal-total transfer and revised output on screen and in a separate sheet without changing either issue", async () => {
 const { original, corrected } = issues();
 const reports = [corrected, original];
 const saved = JSON.stringify(reports);
 const view = compared(corrected, reports);
 const { rows } = await sheetOf(corrected, reports);
 expect(rows.map(r => r[0])).toEqual(["Change", "", "Changed", ...Array(10).fill("Unchanged"), "Removed", "Changed", "Added"]);
 expect(rows.map(r => r[1]).slice(13)).toEqual(["Split", "Progress", "Split"]);
 for (const output of [view.container.textContent!, JSON.stringify(rows)]) {
  // The source key is how the ledger and both issued files name the entry. Times read on the workspace clock.
  for (const item of [original.id, corrected.id, "Draft · Labor · synthetic-1", "Map review · Labor · synthetic-1", "First draft", "Revised map",
   "Aug 31, 2026, 6:00 PM PDT", "Sep 1, 2026, 6:00 PM PDT", "Version 1 · issued Aug 31, 2026, 7:00 PM PDT"]) expect(output).toContain(item);
  expect(output).not.toMatch(/40\.00|Private rate evidence|160\.00|2026-09-0\dT|labor ·/);
 }
 expect(view.container.textContent).toContain("The totals are the same.");
 expect(view.container.textContent).toContain("$80.00 · 2.00 hours");
 // Money and hours are numbers a spreadsheet can add, with the difference beside them.
 expect(rows[13].slice(5)).toEqual([80, "Not recorded", -80, 2, "Not recorded", -2, ""]);
 expect(rows[15].slice(5)).toEqual(["Not recorded", 80, 80, "Not recorded", 2, 2, ""]);
 expect(rows.find(r => r[2] === "Cumulative incurred cost")!.slice(5)).toEqual([80, 80, 0, "", "", "", 0]);
 fireEvent.click(view.getAllByRole("button", { name: "See issued budget" })[1]);
 expect(document.activeElement).toBe(view.getByText("Budget position"));
 expect(JSON.stringify(reports)).toBe(saved);
 view.unmount();
});

it("reconciles added, removed, changed and excluded entries to the difference in issue totals, to the cent", async () => {
 const { original, corrected } = issues();
 const [first] = original.snapshot.actuals;
 const entry = (kind: ActualVersion["kind"], key: string, amount: string, hours: string | null, description = key): ActualVersion => ({ ...structuredClone(first), id: randomUUID(), entry_id: randomUUID(), kind, source_key: key, amount, hours, detail: { ...first.detail, description }, allocations: first.allocations.map(a => ({ ...a, amount, hours })) });
 const receipt = entry("expense", "receipt-7", "19.99", null), timesheet = entry("labor", "timesheet-9", "12.35", "1.00");
 original.snapshot.actuals.push(receipt, timesheet);
 const changed = corrected.snapshot.actuals[0];
 changed.amount = changed.allocations[0].amount = "75.50";
 corrected.snapshot.actuals.push({ ...structuredClone(timesheet), status: "excluded" }, entry("expense", "receipt-8", "0.01", null), entry("commitment", "order-2", "5.00", null));
 corrected.snapshot.period.progress[0].issues = '=HYPERLINK("http://example.invalid","Open")';
 const reports = [original, corrected];
 const { sheet, rows } = await sheetOf(corrected, reports);
 const row = (label: string) => rows.find(r => r[2] === label)!.slice(5);
 expect(row("Labor · synthetic-1")).toEqual([80, 75.5, -4.5, 2, 2, 0, ""]);
 expect(row("Expense · receipt-7")).toEqual([19.99, "Not recorded", -19.99, "", "", "", ""]);
 expect(row("Labor · timesheet-9")).toEqual([12.35, "Not counted", -12.35, 1, "Not counted", -1, ""]);
 expect(row("Expense · receipt-8")).toEqual(["Not recorded", 0.01, 0.01, "", "", "", ""]);
 expect(row("Cumulative incurred cost")).toEqual([112.34, 75.51, -36.83, "", "", "", -36.83]);
 expect(row("Period incurred cost")).toEqual([112.34, 75.51, -36.83, "", "", "", -36.83]);
 expect(row("Cumulative commitments")).toEqual([0, 5, 5, "", "", "", 5]);
 expect(row("Cumulative known hours")).toEqual(["", "", "", 3, 2, -1, -1]);
 // A reader who adds the entry rows alone gets the difference in the issue totals. Split rows repeat their entry.
 const entryCents = rows.filter(r => r[1] === "Entry" && !String(r[2]).startsWith("Commitment")).reduce((sum, r) => sum + Math.round(Number(r[7]) * 100), 0);
 expect(entryCents).toBe(-3683);
 expect(rows.filter(r => r[1] === "Split").length).toBeGreaterThan(3);
 // Typed text that looks like a formula stays text.
 const typed = Object.keys(sheet).filter(k => !k.startsWith("!") && String(sheet[k].v).startsWith("=HYPERLINK"));
 expect(typed).toHaveLength(1);
 expect(sheet[typed[0]]).toMatchObject({ t: "s" });
 expect(Object.keys(sheet).some(k => !k.startsWith("!") && sheet[k].f !== undefined)).toBe(false);
 const view = compared(corrected, reports);
 expect(view.container.textContent).toContain("Cumulative incurred cost · $112.34 to $75.51 · difference -$36.83");
 expect(view.container.textContent).toContain("Cumulative known hours · 3.00 hours to 2.00 hours · difference -1.00 hours");
 expect(view.container.textContent).toContain("Entry differences add up to each total difference.");
 view.unmount();
});

it("treats two spellings of one cutoff instant as the same and names deliverables by title", () => {
 const { original, corrected } = issues();
 const deliverable = randomUUID();
 corrected.snapshot.period.source_cutoff = "2026-08-31T18:00:00-07:00";
 corrected.snapshot.actuals[0].allocations[0].deliverable_id = deliverable;
 const labels = (deliverables?: { id: string; title: string }[]) => compareCorrection(corrected, [original], { ...show, deliverables })!.rows.filter(r => r.change !== "Unchanged").map(r => r.label);
 expect(labels([{ id: deliverable, title: "Final map" }])).toEqual(["100 Synthetic work / Draft · Labor · synthetic-1", "100 Synthetic work · Completed products", "100 Synthetic work / Map review / Final map · Labor · synthetic-1"]);
 expect(labels().at(-1)).toBe("100 Synthetic work / Map review / Deliverable no longer available · Labor · synthetic-1");
});

it("refuses missing and unrelated predecessors and compares only documented baseline funds", () => {
 const { original, corrected } = issues();
 expect(compareCorrection(corrected, [], show)).toBeNull();
 expect(compareCorrection(corrected, [{ ...original, id: randomUUID() }], show)).toBeNull();
 expect(compareCorrection(corrected, [{ ...original, period_id: randomUUID() }], show)).toBeNull();
 const fund = { id: randomUUID(), name: "Planning", vintage: "2026", amount: 400, kind: "proposed" as const, basis: "proposed" as const, periodStart: "2026-07-01", periodEnd: "2027-06-30", sourceRefs: [], note: "" };
 original.snapshot.baseline.content_json.preparation = { ...emptyStructuredPreparation(), funds: [fund] };
 corrected.snapshot.baseline.id = corrected.snapshot.period.baseline_id = randomUUID();
 corrected.snapshot.baseline.revision++;
 corrected.snapshot.baseline.content_json.preparation = { ...emptyStructuredPreparation(), funds: [{ ...fund, amount: 399.99 }, { ...fund, id: randomUUID(), name: "One-sided evidence" }] };
 const diff = compareCorrection(corrected, [original], show)!;
 expect(diff.rows.find(r => r.label === "Adopted baseline")).toMatchObject({ change: "Changed", before: { text: "Revision 1" }, after: { text: "Revision 2" } });
 expect(diff.rows.find(r => r.label === "Baseline fund · Planning")).toMatchObject({ before: { amount: "400.00" }, after: { amount: "399.99" } });
 expect(JSON.stringify(diff)).not.toContain("One-sided evidence");
});

describe("OWP report source reconciliation", () => {
 it("separates incurred cost from billed amounts, payments, commitments and remaining work", () => {
  const { snapshot, actual } = fixture();
  snapshot.actuals.push(...(["billed", "payment", "commitment"] as const).map(kind => ({ ...actual, id: randomUUID(), source_key: kind, kind, amount: "10.00", hours: null, allocations: actual.allocations.map(a => ({ ...a, amount: "10.00", hours: null })) })));
  const result = summarizeReport(snapshot);
  expect(result.total.cumulative).toEqual({ incurred: "12.35", billed: "10.00", payments: "10.00", commitments: "10.00", hours: "1.00" });
  expect(result.budget[0]).toMatchObject({ approved: "100.01", incurred: "12.35", budgetRemaining: "87.66", remainingEstimate: "20.01", actualPlusRemaining: "32.36" });
  for (const view of [result.byElement, result.byTask, result.byStaff, result.bySource]) expect(view.reduce((sum, v) => sum + cents(v.cumulative.incurred), BigInt(0))).toBe(BigInt(1235));
 });
 it("handles more than 1,000 sources and exact decimal totals beyond safe number arithmetic", () => {
  const { snapshot, actual } = fixture();
  snapshot.actuals = Array.from({ length: 1501 }, (_, i) => ({ ...actual, source_key: `source-${i}` }));
  expect(summarizeReport(snapshot).total.cumulative.incurred).toBe("18537.35");
  expect(decimalText(cents("9999999999999999.99") + cents("0.01"))).toBe("10000000000000000.00");
 });
 it("keeps opening balances cumulative and missing estimates incomplete", () => {
  const { snapshot, actual } = fixture();
  snapshot.actuals.push({ ...actual, kind: "opening", source_key: "opening", entry_date: "2026-08-01", hours: "0.00", allocations: actual.allocations.map(a => ({ ...a, hours: "0.00" })) });
  snapshot.period.progress[0].remainingCost = null;
  const result = summarizeReport(snapshot);
  expect(result.total.period.incurred).toBe("12.35");
  expect(result.total.cumulative.incurred).toBe("24.70");
  expect(result.budget[0].actualPlusRemaining).toBeNull();
 });
 it("keeps unknown opening hours explicit instead of claiming zero historical effort", () => {
  const { snapshot } = fixture();
  snapshot.actuals[0].kind = "opening"; snapshot.actuals[0].hours = null; snapshot.actuals[0].allocations[0].hours = null;
  const result = summarizeReport(snapshot); expect(result.unknownHours).toBe(1); expect(result.total.cumulative.hours).toBe("0.00");
 });
 it("refuses missing valuations, incorrect allocations and foreign task identities", () => {
  for (const broken of ["valuation", "split", "task"] as const) {
   const { snapshot } = fixture();
   if (broken === "valuation") snapshot.actuals[0].amount = null;
   if (broken === "split") snapshot.actuals[0].allocations[0].amount = "12.34";
   if (broken === "task") snapshot.actuals[0].allocations[0].task_id = randomUUID();
   expect(() => summarizeReport(snapshot)).toThrow();
  }
 });
 it("preserves excluded records without counting them and rejects invented precision or dates", () => {
  const { snapshot, command } = fixture();
  snapshot.actuals[0].status = "excluded";
  const result = summarizeReport(snapshot);
  expect(result.total.cumulative.incurred).toBe("0.00"); expect(result.unresolved).toHaveLength(1);
  expect(actualCommandSchema.safeParse({ ...command, amount: "1.001" }).success).toBe(false);
  expect(actualCommandSchema.safeParse({ ...command, entryDate: "2026-02-30" }).success).toBe(false);
 });
 it("maps CSV with quoted fields, preserves source hashes, and detects duplicate and invalid records", () => {
  const { command } = fixture();
  const preview = previewActualCsv('key,date,description,amount\nretained,2026-08-01,"quoted, description",12.35\nnew,2026-08-01,New,12.35\nnew,2026-08-01,Duplicate,12.35\nbad,2026-02-30,Bad date,1.00\n,2026-08-01,No key,1.00', "synthetic.csv", { sourceKey: "key", entryDate: "date", description: "description", amount: "amount" }, command, ["retained"]);
  expect(preview.rows.map(r => r.duplicate)).toEqual([true, false, true, false, false]);
  expect(preview.rows[1].command?.sourceReference).toContain(`sha256:${preview.hash}; CSV data row 2`);
  expect(preview.rows[3].errors.join(" ")).toContain("actual calendar date");
  expect(preview.rows[3].errors.join(" ")).toMatch(/^Entry date: /);
  expect(preview.rows[4].errors).toEqual(["This row has no ID. Name the column that holds it."]);
  expect(preview.rows.filter(r => r.command)).toHaveLength(1);
 });
 it("exports the same totals, baseline, source references and correction history into HTML and XLSX", () => {
  const { snapshot } = fixture();
  snapshot.actuals[0].detail.description = '<script>alert("x")</script>';
  const report = { id: randomUUID(), period_id: snapshot.period.id, version: 2, snapshot, snapshot_hash: "b".repeat(64), issued_at: "2026-09-01T01:00:00Z", corrects_report_id: randomUUID() };
  const html = buildPeriodReportHtml(report), workbook = buildPeriodReportWorkbook(report);
  expect(html).toContain("12.35"); expect(html).toContain("32.36"); expect(html).toContain(report.snapshot_hash); expect(html).not.toContain('<script>');
  const total = utils.sheet_to_json(workbook.Sheets["Total cumulative"], { header: 1 });
  expect(total[1]).toEqual(["Total", 12.35, 0, 0, 0, 1]);
  expect(utils.sheet_to_json(workbook.Sheets["Source records"], { header: 1 }).flat()).toContain("Synthetic payroll source");
  expect(workbook.SheetNames).toContain("Correction history");
 });
 it("retains long notes across wrapped continuation rows and styles the issued workbook", async () => {
  const { snapshot } = fixture();
  const note = Array.from({ length: 250 }, (_, i) => `Synthetic line ${i}: retained source detail\n`).join("");
  snapshot.actuals[0].detail.description = note;
  const report = { id: randomUUID(), period_id: snapshot.period.id, version: 1, snapshot, snapshot_hash: "b".repeat(64), issued_at: "2026-09-01T01:00:00Z", corrects_report_id: null };
  const workbook = buildPeriodReportWorkbook(report);
  const rows = utils.sheet_to_json<(string | number)[]>(workbook.Sheets["Source records"], { header: 1 });
  expect(rows.slice(1).map(row => row[7]).join("")).toBe(note);
  expect(workbook.Sheets["Source records"]["!rows"]!.every(row => row.hpt! <= 220)).toBe(true);
  const zip = await JSZip.loadAsync(await writeWorkProgramWorkbook(workbook));
  expect(await zip.file("xl/styles.xml")!.async("string")).toContain('wrapText="1"');
  expect(await zip.file("xl/worksheets/sheet1.xml")!.async("string")).toContain('state="frozen"');
 });

});
