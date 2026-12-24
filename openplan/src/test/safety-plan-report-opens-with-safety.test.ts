/**
 * A PROJECT REPORT OPENS WITH ITS SUBJECT, NOT WITH OPENPLAN'S RECORDS
 * (KI-2026-11-14-304).
 *
 * Each plan from the first proven job opened with about eight pages of
 * OpenPlan's own records before the crash summary: the evidence chain, the
 * jurisdiction readiness registry (repository file paths with hashes,
 * California Government Code general-plan articles, "Model validation
 * evidence"), the stage-gate snapshot and the project-record snapshot.
 *
 * A report that carries a saved safety action plan now prints the plan first,
 * then the project's own sections, then those records in an appendix at the
 * back under a heading that says what they are. Nothing is dropped: every
 * sentence the report printed without the plan still prints with it.
 *
 * Until December 24, 2026 every other report kept the older order, records
 * ahead of the project's sections. That was reversed: a board member met
 * counters, hashes and file paths before the project. All project reports now
 * share one order.
 *
 * Blind category: report blocks this fixture does not carry (modeling
 * evidence, dual-model agreement, aerial previews, guided comparison), which
 * the code places between the project's sections and the appendix; campaign
 * reports, which carry no such records; the hosted Chrome bundle's page breaks.
 * The PDF block is skipped where Chrome or poppler is missing.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildReportHtml, type ReportGenerationData } from "@/lib/reports/html";
import { createDefaultReportSections, type ReportType } from "@/lib/reports/catalog";
import { PROJECT_GEOGRAPHY_SECTION_TITLE } from "@/lib/reports/geography-figure";
import { renderHtmlToPdf } from "@/lib/reports/pdf";
import { findPdfPhrase } from "../../scripts/lib/pdf-text-match.mjs";
import { safetyReportData } from "./fixtures/grants/safety-exports";

const APPENDIX = "Appendix: OpenPlan records behind this report";

/** The report with the project's own sections switched on, as a generated packet has them. */
function data(withPlan = true): ReportGenerationData {
  const base = safetyReportData();
  return {
    ...base,
    sections: [
      { id: "s1", section_key: "project_overview", title: "Project overview", enabled: true, sort_order: 0, config_json: {} },
      { id: "s2", section_key: "status_snapshot", title: "Current status", enabled: true, sort_order: 1, config_json: {} },
    ],
    ...(withPlan ? {} : { safetyActionPlan: null, safetyActionPlanSupport: null }),
  } as ReportGenerationData;
}

/** Each top-level heading, in reading order. */
function headings(html: string): string[] {
  return [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((match) => match[1].trim());
}

/** Visible sentences, for the "nothing dropped" comparison. */
function sentences(html: string): Set<string> {
  const text = html.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, "\n").replace(/&#39;/g, "'");
  return new Set(text.split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line.length > 0));
}

describe("a report with a saved safety action plan", () => {
  it("opens with the plan and ends with the records appendix", () => {
    const order = headings(buildReportHtml(data()));
    expect(order[0]).toBe("Safety action plan (draft)");
    const appendix = order.indexOf(APPENDIX);
    expect(appendix).toBeGreaterThan(order.indexOf("Project overview"));
    expect(appendix).toBeGreaterThan(order.indexOf("Current status"));
    for (const record of ["Evidence chain summary", "Project jurisdiction context", "Jurisdiction readiness", "Governance and stage-gate provenance", "Project records provenance"]) {
      expect(order.indexOf(record), record).toBeGreaterThan(appendix);
    }
  });

  it("drops nothing the same report printed without the plan", () => {
    const withPlan = sentences(buildReportHtml(data()));
    const missing = [...sentences(buildReportHtml(data(false)))].filter((line) => !withPlan.has(line));
    expect(missing).toEqual([]);
  });
});

describe("every other project report", () => {
  const RECORDS = ["Evidence chain summary", "Project jurisdiction context", "Jurisdiction readiness", "Governance and stage-gate provenance", "Project records provenance"];

  function report(reportType: ReportType, overrides: Partial<ReportGenerationData> = {}): ReportGenerationData {
    const base = data(false);
    return {
      ...base,
      report: { ...base.report, report_type: reportType },
      sections: createDefaultReportSections(reportType).map((section, index) => ({
        id: `s${index}`, section_key: section.sectionKey, title: section.title, enabled: true, sort_order: section.sortOrder, config_json: {},
      })),
      ...overrides,
    };
  }

  it.each(["board_packet", "project_status", "analysis_summary"] as const)("%s prints its own sections in order, then the records once in the appendix", (reportType) => {
    const input = report(reportType);
    const order = headings(buildReportHtml(input));
    const own = input.sections.map((section) => section.title);
    expect(order.slice(0, own.length)).toEqual(own);
    expect(order[own.length]).toBe(APPENDIX);
    for (const record of [APPENDIX, ...RECORDS]) expect(order.filter((heading) => heading === record), record).toHaveLength(1);
  });

  it("keeps the map ahead of the sections when an older report has no map section", () => {
    const order = headings(buildReportHtml({ ...data(false), geography: {
      studyArea: null, studyAreaReadState: "ok", corridors: [], corridorReadState: "ok", corridorLimitReached: false, marker: null, workspaceFallbackLabel: null,
    } }));
    expect(order.slice(0, 2)).toEqual([PROJECT_GEOGRAPHY_SECTION_TITLE, "Project overview"]);
  });

  it("prints the cover in plain words and mentions scenarios only when one is linked", () => {
    const cover = (input: ReportGenerationData) =>
      new DOMParser().parseFromString(buildReportHtml(input), "text/html");
    const plain = cover(report("board_packet"));
    const facts = (doc: Document) => [...doc.querySelectorAll("#cover_page dl.facts > div")].map((fact) => [fact.querySelector("dt")!.textContent, fact.querySelector("dd")!.textContent]);
    expect(facts(plain)).toEqual([["Report type", "Board / Binder Packet"], ["Workspace", "Example workspace"]]);
    expect(plain.body.textContent).not.toMatch(/Scenario spine|Generated basis|Auditability posture|Structured report packet/);
    expect(plain.querySelector("#appendix_references")!.textContent).toContain("How to read this report");

    const sharedSpine = { schemaPending: false, assumptionSetCount: 1, dataPackageCount: 2, indicatorSnapshotCount: 0, comparisonSnapshotCount: 0 };
    const link = { scenarioSetId: "scenario-1", scenarioSetTitle: "Options", matchedEntries: [], comparisonSummary: { label: "Ready" }, sharedSpine } as never;
    const linked = cover(report("board_packet", { scenarioSetLinks: [link] }));
    expect(facts(linked).slice(2)).toEqual([
      ["Based on", "Project records and linked runs"], ["Scenario sets", "1"], ["Scenario records", "1 assumption set • 2 data packages • 0 indicator snapshots"],
    ]);
  });
});

const CHROME = [process.env.CHROME_EXECUTABLE_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
function popplerDir(): string | null {
  const exe = process.platform === "win32" ? ".exe" : "";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir && ["pdftotext", "pdfinfo"].every((tool) => existsSync(path.join(dir, `${tool}${exe}`)))) return dir;
  }
  return null;
}
const POPPLER = popplerDir();
const PDF_TOOLS = Boolean(CHROME) && POPPLER !== null;
const workDir = PDF_TOOLS ? mkdtempSync(path.join(tmpdir(), "openplan-safety-first-")) : "";
afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

describe.runIf(PDF_TOOLS)("the report as a PDF, read back with pdftotext", () => {
  it("puts the crash summary on the first pages and the records after every safety page", async () => {
    process.env.CHROME_EXECUTABLE_PATH = CHROME;
    const file = path.join(workDir, "safety-first.pdf");
    writeFileSync(file, await renderHtmlToPdf(buildReportHtml(data()), { footerLabel: "safety-first" }));
    const exe = process.platform === "win32" ? ".exe" : "";
    const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync(path.join(POPPLER!, `pdfinfo${exe}`), [file]).toString())![1]);
    const pageText = Array.from({ length: pages }, (_, index) =>
      execFileSync(path.join(POPPLER!, `pdftotext${exe}`), ["-f", String(index + 1), "-l", String(index + 1), file, "-"]).toString());
    const firstPage = (phrase: string) => {
      const found: number[] = findPdfPhrase(pageText, phrase);
      expect(found, phrase).not.toEqual([]);
      return Math.min(...found);
    };
    expect(firstPage("Crash summary")).toBeLessThanOrEqual(2);
    const appendix = firstPage(APPENDIX);
    for (const safety of ["High-injury network", "Countermeasures", "Benefit-cost summary", "Action plan components not yet covered"]) {
      expect(firstPage(safety), safety).toBeLessThan(appendix);
    }
    for (const record of ["Evidence chain summary", "Jurisdiction readiness", "Governance and stage-gate provenance"]) {
      expect(firstPage(record), record).toBeGreaterThanOrEqual(appendix);
    }
  }, 120_000);
});
