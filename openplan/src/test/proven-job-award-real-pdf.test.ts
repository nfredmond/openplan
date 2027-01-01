// @vitest-environment node
/**
 * The fourth proven job's checker reads real reimbursement worksheet PDFs
 * printed from the product's own worksheet code, in every role.
 *
 * proven-job-award.test.ts runs the checker on text files its fixture lays
 * out, so it cannot show how Chrome wraps the worksheet or that Poppler reads
 * it back in an order the checker can follow. Here each journey's two
 * worksheets (before and after the close-out) are built by the product
 * (buildAwardDrawdownLedger, resolveReimbursementProfile and
 * buildReimbursementWorksheetHtml, through fixtures/proven-job-award.ts),
 * printed by Chrome with the footer the download route sets
 * (the disclaimer, short award title, filing reference and status), and read through the checker's default reader
 * (Poppler's pdftotext). The checker must accept all six: the county's
 * Caltrans LAPM worksheets and the city's and tribal area's generic federal
 * worksheets, with the fixed demonstration amounts. Set
 * OPENPLAN_KEEP_AWARD_PDFS=1 to keep the PDFs and their text to read by hand.
 *
 * The built-in writer is the download's fallback when no browser engine
 * works; its PDF must be refused by name. That block needs only Poppler.
 *
 * The evidence records are test fixtures with made-up Census ids. Nothing
 * here is a run, and no place is real.
 *
 * Blind category: the hosted site's Chrome and fonts can wrap a line
 * elsewhere than this machine's. The download route's own reads (the award,
 * its requests, the workspace's place) are not run; the route tests cover
 * them with fakes. Skipped where Poppler is missing, and the Chrome block
 * where Chrome is: a skipped run proves nothing.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildAwardDrawdownLedger } from "@/lib/invoicing/drawdown-ledger";
import { buildReimbursementWorksheetHtml, buildWorksheetFooterLabel, WORKSHEET_FOOTER_NOTE } from "@/lib/invoicing/reimbursement-worksheet";
import { renderHtmlToPdf, renderReportPdf } from "@/lib/reports/pdf";
import { pdftotextPages, validateProvenJobRecord } from "../../scripts/ops/capability-evidence.mjs";
import { pdfTextHasPhrase } from "../../scripts/lib/pdf-text-match.mjs";
import { SYNTHETIC_PDF_HEADER, profileForPlace, screenFiguresAt, syntheticPdfPages, syntheticWorksheetPdfText, worksheetFooterAt, worksheetHtmlAt } from "./fixtures/proven-job-award";

const read = (file: string) => JSON.parse(readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8"));
const EXAMPLE = read("../../../schemas/examples/proven_job_record.v1.award.synthetic.json");
const DEFINITIONS = read("../../../schemas/proven_job_definitions.v1.json");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a record under test is deliberately untyped JSON
type Json = any;
const JOB: Json = DEFINITIONS.jobs.find((job: Json) => job.id === "grant-award-to-reimbursement-record-in-three-places");

function popplerDir(): string | null {
  const exe = process.platform === "win32" ? ".exe" : "";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir && ["pdftoppm", "pdftotext"].every((name) => existsSync(path.join(dir, `${name}${exe}`)))) return dir;
  }
  return null;
}
const POPPLER = popplerDir() !== null;
const CHROME = [process.env.CHROME_EXECUTABLE_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));

const root = mkdtempSync(path.join(tmpdir(), "openplan-proven-award-real-"));
afterAll(() => {
  if (process.env.OPENPLAN_KEEP_AWARD_PDFS) console.info(`Reimbursement worksheet PDFs kept in ${root}`);
  else rmSync(root, { recursive: true, force: true });
});

type Engine = "builtin" | "chrome";
async function printPdf(html: string, engine: Engine, footerLabel: string): Promise<Uint8Array> {
  if (engine === "chrome") {
    process.env.CHROME_EXECUTABLE_PATH = CHROME;
    // The download route renders with this footer (drawdown-worksheet/route.ts).
    return renderHtmlToPdf(html, { footerLabel });
  }
  process.env.CHROME_EXECUTABLE_PATH = path.join(root, "no-browser-here");
  const result = await renderReportPdf(html, { title: "Reimbursement worksheet", generatedAt: null, footerLabel });
  expect(result.engine).toBe("builtin");
  return result.bytes;
}

/** The example record with each named journey's worksheets printed by the product and pinned. */
/** A changed example to print instead of the committed one, set by one test at a time. */
let EXAMPLE_OVERRIDE: Json = null;

async function recordWithRealPdfs(engine: Engine, roles: string[]): Promise<Json> {
  const record = structuredClone(EXAMPLE_OVERRIDE ?? EXAMPLE);
  // The journeys not printed here keep the example's synthetic files.
  for (const entry of record.journeys.filter((journey: Json) => !roles.includes(journey.role))) {
    for (const pdf of entry.pdfs) {
      mkdirSync(path.dirname(path.join(root, pdf.path)), { recursive: true });
      writeFileSync(path.join(root, pdf.path), syntheticWorksheetPdfText(entry, pdf.kind));
    }
  }
  for (const entry of record.journeys.filter((journey: Json) => roles.includes(journey.role))) {
    for (const pdf of entry.pdfs) {
      const download = entry.downloads.find((item: Json) => item.pdf === pdf.kind);
      const bytes = await printPdf(worksheetHtmlAt(entry, download.at), engine, worksheetFooterAt(entry, download.at));
      pdf.path = `real/${engine}-${entry.role}-${pdf.kind}.pdf`;
      mkdirSync(path.dirname(path.join(root, pdf.path)), { recursive: true });
      writeFileSync(path.join(root, pdf.path), bytes);
      pdf.sha256 = createHash("sha256").update(bytes).digest("hex");
      pdf.bytes = bytes.length;
      const pages = pdftotextPages(path.join(root, pdf.path));
      if (process.env.OPENPLAN_KEEP_AWARD_PDFS) writeFileSync(path.join(root, `${pdf.path}.txt`), pages.join("\f"));
      pdf.pages = pages.length;
      const headings = JOB.itemHeadings[pdf.kind];
      pdf.items = Object.keys(JOB.items).map((item) => ({
        item, method: "pdftotext", text: headings[item],
        page: pages.findIndex((page) => page.split(/\r?\n/).some((line) => line.trim().toLowerCase() === headings[item].toLowerCase())) + 1,
      }));
    }
  }
  return record;
}
/** Real PDFs go to Poppler through the checker's own reader; the example's synthetic files to the stand-in. */
function readPages(file: string): string[] {
  const bytes = readFileSync(file);
  return bytes.subarray(0, SYNTHETIC_PDF_HEADER.length).toString("latin1") === SYNTHETIC_PDF_HEADER ? syntheticPdfPages(bytes.toString("utf8")) : pdftotextPages(file);
}
const check = (record: Json) => validateProvenJobRecord(record, { repoRoot: root, readPdfPages: readPages });
const ROLES = ["county", "city", "tribal-area"];

describe.skipIf(!POPPLER)("award-to-date invoice tables", () => {
  for (const engine of ["chrome", "builtin"] as const) {
    it.skipIf(engine === "chrome" && !CHROME)(`retains invoice identity and exact cents in the ${engine} versioned worksheet`, async () => {
      const award = {
        id: "11111111-1111-4111-8111-111111111111", current_handoff_revision_id: "22222222-2222-4222-8222-222222222222",
        latest_handoff_revision_id: "22222222-2222-4222-8222-222222222222", currency_code: "EUR",
        awarded_amount: "15000.00", match_amount: "0.00", title: "North Bank planning agreement", spending_status: "active",
      };
      const charges = [
        ["80.12", "5.12", "75.00"],
        ["110.23", "11.22", "99.01"],
        ["140.40", "15.30", "125.10"],
        ["69.29", "8.36", "60.93"],
        ["100.01", "10.00", "90.01"],
      ];
      const invoices = charges.map(([amount, retention, net], index) => ({
        id: `33333333-3333-4333-8333-33333333333${index + 1}`, invoice_number: `SYN-BANK-${index + 1}`,
        funding_award_id: award.id, award_handoff_revision_id: award.current_handoff_revision_id, currency_code: "EUR",
        status: index === 4 ? "submitted" : "paid", amount, retention_amount: retention, net_amount: net,
        invoice_date: index === 4 ? "2026-11-08" : "2026-10-08", paid_date: index === 4 ? null : "2026-10-29",
      }));
      const result = buildAwardDrawdownLedger({ award, invoiceRead: { ok: true, invoices } });
      if (!result.ok) throw new Error("Missing synthetic managed ledger");
      const html = buildReimbursementWorksheetHtml({
        award, period: { start: "2026-11-01", end: "2026-11-30" }, ledger: result.ledger,
        workspace: { name: "Synthetic public works agency" }, profile: profileForPlace(EXAMPLE.journeys[1].place),
        costs: { ok: false, pending: false, unassessed: true, message: "No currency link" },
      });
      const footer = buildWorksheetFooterLabel(award, "B3537BBB273E");
      const bytes = await printPdf(html, engine, footer);
      const file = path.join(root, `managed-${engine}.pdf`);
      writeFileSync(file, bytes);
      const pages = pdftotextPages(file);
      expect(pages.length).toBeGreaterThan(2);
      const text = pages.join(" ").replace(/\s+/g, " ");
      // The first four gross amounts total 400.04, with 40.00 retained.
      // Only the last request falls within November. All five count for the award.
      for (const amount of ["500.05", "360.04", "90.01", "40.00", "10.00", "14,499.95"]) {
        expect(text).toContain(`EUR ${amount}`);
      }
      expect(text).toContain("Inside selected invoice-date range");
      expect(text).toContain("Outside selected invoice-date range");
      expect(text).toContain("Drafts and rejected invoices are excluded from claimed totals.");
      expect(text).not.toContain("in no total");
      // A line break inside a long identifier must not defeat the privacy check.
      const compact = text.replace(/\s+/g, "").toLowerCase();
      for (const invoice of invoices) {
        expect(text).toContain(invoice.invoice_number);
        expect(compact).not.toContain(invoice.id);
      }
      expect(compact).not.toContain(award.current_handoff_revision_id);
      expect(compact).not.toContain(award.id);
      expect(compact).not.toMatch(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/);
      // Test every individual amount as well as the totals. A missing detail
      // must not borrow a matching amount from the summary or its neighbor.
      const figures = [...text.matchAll(/\bEUR ([\d,]+\.\d{2})\b/g)].map((match) => match[1]);
      expect(figures).toEqual([
        "15,000.00", "0.00", "500.05", "360.04", "90.01", "40.00", "10.00",
        "0.00", "0.00", "14,499.95", ...charges.flat(),
      ]);
      const references = ["B2C54EDD203A5B594FCE", "9784BF78EA4134B94AF7", "E0224F2641759F4A7FC6", "C99885CDE4022F9C642B", "5C574416187589D76985"];
      const labels = ["Recorded status", "Amount currency", "Gross amount", "Retention amount", "Net amount", "Invoice date", "Due date", "Payment date",
        "Invoice-date range", "Original terms", "Current award terms", "Retained reconciliation to terms", "Applicability to current terms", "Invoice award"];
      const expected = invoices.flatMap((invoice) => labels.map((label) => [invoice.invoice_number, label]));
      const observed: string[][] = [];
      for (const page of pages) {
        expect(page).toContain("[B3537BBB273E] Open");
        expect(page).toContain(WORKSHEET_FOOTER_NOTE);
        // Start each page without a current invoice. A later header cannot
        // supply the missing identity for a continuation at the top of a page.
        const lines = page.replace(/\s+/g, " ");
        let current = "";
        for (const token of lines.matchAll(/Invoice (SYN-BANK-([1-5])) Invoice reference ([A-F0-9]{20})|Recorded status|Amount currency|Gross amount|Retention amount|Net amount|Invoice date\b|Due date\b|Payment date\b|Invoice-date range\b|Original terms|Current award terms|Retained reconciliation to terms|Applicability to current terms|Invoice award\b/g)) {
          if (token[1]) {
            current = token[1];
            expect(token[3]).toBe(references[Number(token[2]) - 1]);
          } else {
            observed.push([current, token[0]]);
          }
        }
      }
      expect(observed).toEqual(expected);
      const costPages = pages.filter((page) => /Recorded project costs in this period/i.test(page));
      expect(costPages).toHaveLength(1);
      expect(costPages[0].replace(/\s+/g, " ")).toContain(
        "The project ledger covers all costs entered for this period. A request may claim only part of them."
      );
      expect(costPages[0].replace(/\s+/g, " ")).toContain(
        "applicability to this claim is unassessed. No cost detail or total is included. This is not a statement that no costs were recorded."
      );
      if (engine === "builtin") {
        expect(text).toContain("[ ] Itemized cost ledger");
        expect(text).not.toContain("? Itemized cost ledger");
      }
    }, 120_000);
  }
});

describe.skipIf(!POPPLER || !CHROME)("real worksheets printed by Chrome", () => {
  it("accepts every role's two worksheets, each on its own profile", async () => {
    const record = await recordWithRealPdfs("chrome", ROLES);
    expect(() => check(record)).not.toThrow();
    // The process each worksheet names is its role's, read back from the PDF.
    for (const entry of record.journeys) {
      for (const pdf of entry.pdfs) {
        const pages = pdftotextPages(path.join(root, pdf.path));
        const hash = createHash("sha256").update("openplan:reimbursement-worksheet:award:v1\0" + entry.award.awardId).digest("hex");
        const ending = `[${hash.slice(0, 12).toUpperCase()}] ${pdf.kind === "worksheet-open" ? "Open" : "Closed"}`;
        for (const [index, page] of pages.entries()) {
          const lines = page.split(/\r?\n/).filter((line) => line.includes(WORKSHEET_FOOTER_NOTE));
          expect(lines, pdf.kind).toHaveLength(1);
          expect(lines[0].trimEnd().endsWith(`${ending} · Page ${index + 1} of ${pages.length}`)).toBe(true);
        }
        if (pdf.kind === "worksheet-closed") {
          const closeout = pages.filter((page) => pdfTextHasPhrase(page, "Award close-out"));
          expect(closeout, entry.role).toHaveLength(1);
          expect(pdfTextHasPhrase(closeout[0], "Balance released at close-out"), entry.role).toBe(true);
          expect(closeout[0]).toContain("$95,000.00");
        }
        const checklist = profileForPlace(entry.place).documentationChecklist ?? [];
        if (checklist.length) {
          const instructions = pages.filter((page) => pdfTextHasPhrase(page, "Unchecked on purpose"));
          expect(instructions, entry.role).toHaveLength(1);
          for (const item of checklist) {
            expect(pdfTextHasPhrase(instructions[0], item.label), item.label).toBe(true);
          }
        }
        const rows = pages.join("\n").split(/\r?\n/);
        const paid = rows.filter((line) => /^\s*INV-(?:1|2A)\s+Paid\s/.test(line));
        expect(paid, pdf.kind).toHaveLength(pdf.kind === "worksheet-open" ? 1 : 2);
        for (const line of paid) {
          const number = line.trim().split(/\s+/)[0];
          const request = entry.requests.find((item: Json) => item.number === number);
          expect(line.match(/\b\d{4}-\d{2}-\d{2}\b/g), number).toEqual([request.invoiceDate, request.paidDate]);
        }
      }
      const text = pdftotextPages(path.join(root, entry.pdfs[1].path)).join("\n");
      expect(text).toContain(`Process: ${JOB.award.profiles.byRole[entry.role].profileName}`);
    }
  }, 240_000);

  it("accepts the honest variations review 97 printed: long names and notes, earlier payment dates, an invoice dated the day it was paid", async () => {
    const LABEL = "(Demonstration by an automated OpenPlan proof run)";
    const record = structuredClone(EXAMPLE);
    for (const entry of record.journeys) {
      const name = entry.place.label.split(",")[0];
      entry.workspaceName = `${name} Public Works Department reimbursement demonstration workspace`;
      entry.projectName = `${name} Safe Streets and Roads for All comprehensive safety action plan and corridor walking improvements ${LABEL}`;
      entry.award.title = `${name} Safe Streets and Roads for All Fiscal Year 2026 planning and demonstration grant award ${LABEL}`;
      const [first, rejected, resubmission] = entry.requests;
      rejected.rejectionReason = "The progress report for the billing period was missing, and the consultant invoice backup did not match the hours claimed for July through September; please resubmit with both attached.";
      entry.closeOut.note = "Demonstration by an automated OpenPlan proof run. The planning work finished under the recorded ceiling, the final report was accepted by the program office, and the remaining balance is not claimed by this workspace.";
      first.invoiceDate = "2026-11-18";
      first.paidDate = "2026-11-18";
      resubmission.invoiceDate = "2026-11-19";
      resubmission.paidDate = "2026-11-19";
    }
    EXAMPLE_OVERRIDE = record;
    try {
      const printed = await recordWithRealPdfs("chrome", ROLES);
      expect(() => check(printed)).not.toThrow();
    } finally {
      EXAMPLE_OVERRIDE = null;
    }
  }, 240_000);

  it("reads a request row that splits across a page, with the header repeated and the page's note inside it", async () => {
    // Review 99 left this untested. A 30-sentence rejection reason makes INV-2's row longer than a page.
    const record = structuredClone(EXAMPLE);
    const county = record.journeys[0];
    county.requests[1].rejectionReason = "Invoice status is incorrect. " +
      Array.from({ length: 30 }, (_, index) => `Item ${index + 1} of the backup was missing from the request package.`).join(" ");
    EXAMPLE_OVERRIDE = record;
    try {
      const printed = await recordWithRealPdfs("chrome", ["county"]);
      const text = pdftotextPages(path.join(root, printed.journeys[0].pdfs[1].path));
      // The row really splits: INV-2's reason runs on past a page footer.
      // Read with the shared matcher, so the sentence is found however the fonts wrap it.
      const reasonPage = text.findIndex((page) => pdfTextHasPhrase(page, "Item 30 of the backup was missing"));
      expect(reasonPage).toBeGreaterThan(text.findIndex((page) => /INV-2 +Rejected/.test(page)));
      expect(text.filter((page) => /GROSS\s+RETENTION\s+NET/i.test(page)).length).toBeGreaterThan(1);
      expect(() => check(printed)).not.toThrow();
      // The split row's due column is read: a due date the record holds and the PDF does not print is refused.
      const moved = structuredClone(printed);
      moved.journeys[0].requests[1].dueDate = "2026-10-20";
      let message = "";
      try {
        check(moved);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toBe(`proven job record refused: county journey worksheet-open PDF request INV-2 due date cell reads "not recorded"; it must hold its due date 2026-10-20 and nothing else`);
    } finally {
      EXAMPLE_OVERRIDE = null;
    }
  }, 240_000);

  it("refuses a real worksheet whose record says another amount was claimed", async () => {
    // The record and its screen readings say 61,000; the printed worksheets say 60,000.
    const record = await recordWithRealPdfs("chrome", ["county"]);
    const county = record.journeys[0];
    county.requests[0].gross = "61000.00";
    county.closeOut.releasedAmount = "94000.00";
    for (const reading of county.screenReadings) reading.figures = screenFiguresAt(county, reading.at, Object.keys(reading.figures));
    let message = "";
    try {
      check(record);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(
      'proven job record refused: county journey worksheet-open PDF "Claimed to date (gross)" prints $105,000.00, but the figure recomputed from the record at the download is $106,000.00',
    );
  }, 240_000);
});

describe.skipIf(!POPPLER)("a worksheet the built-in writer typeset", () => {
  it("is refused by name", async () => {
    const record = await recordWithRealPdfs("builtin", ["city"]);
    let message = "";
    try {
      check(record);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(
      "proven job record refused: city journey worksheet-open PDF was typeset by OpenPlan's built-in writer, not the browser engine (\"Typeset by OpenPlan's built-in PDF writer\"); the export fell back, and a proof needs the PDF a planner gets",
    );
  }, 240_000);
});
