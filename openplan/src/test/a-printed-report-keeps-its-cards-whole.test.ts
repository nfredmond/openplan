/**
 * A report is printed. The funding box, the deliverables list and the timeline
 * were cut across pages, and "Where this project is" sat alone at the foot of a
 * page, because the only print rules covered the safety map and table rows.
 * jsdom lays nothing out, so this checks the next best thing: that the real
 * markup of a status report is matched by the rules that keep it whole.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComparableFunding } from "@/lib/grants/award-handoff";
import { createDefaultReportSections } from "@/lib/reports/catalog";
import { buildReportHtml, type ReportGenerationData } from "@/lib/reports/html";
import { safetyReportData } from "./fixtures/grants/safety-exports";

function statusReport(kind: "project_status" | "board_packet" = "project_status"): Document {
  const data = safetyReportData();
  const html = buildReportHtml({
    ...data,
    report: { ...data.report, report_type: kind },
    generatedAt: "2026-12-24T22:05:00.000Z",
    safetyActionPlan: null,
    safetyActionPlanSupport: null,
    sections: createDefaultReportSections(kind).map((section, index) => ({
      id: `s${index}`, section_key: section.sectionKey, title: section.title, enabled: true, sort_order: section.sortOrder, config_json: {},
    })),
    deliverables: [{ id: "d1", title: "Property owner letters", status: "complete", at: "2026-10-02" }],
    decisions: [{ id: "c1", title: "Build the north side first", status: "approved", at: "2026-07-14T15:00:00.000Z" }],
    projectFundingSnapshot: {
      comparableFunding: kind === "board_packet" ? {
        state: "exact", currency: "USD", ceiling: "1472000.03", match: "10000.02",
        amountMeaning: "recorded_award_ceiling", reasons: [],
        versions: [{ awardId: "internal-award-id", revisionId: "internal-revision-id" }],
      } satisfies ComparableFunding : undefined,
      label: "Partially funded", pipelineLabel: "Gap remains", reimbursementLabel: "Reimbursement in flight",
      reason: kind === "board_packet" ? "Use the exact version/currency snapshot." : "One award.",
      awardCount: 1, pursuedOpportunityCount: 0, committedFundingAmount: 1472000, fundingNeedAmount: 1840000,
      unfundedAfterLikelyAmount: 368000, remainingFundingGap: 368000, uninvoicedAwardAmount: 0, latestSourceUpdatedAt: null,
    } as unknown as ReportGenerationData["projectFundingSnapshot"],
  });
  return new DOMParser().parseFromString(html, "text/html");
}

/** The selectors of every style rule that carries a declaration. */
function selectorsWith(doc: Document, declaration: RegExp): string[] {
  const css = doc.querySelector("style")?.textContent ?? "";
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => declaration.test(body))
    .flatMap(([, selectors]) => selectors.split(",").map((selector) => selector.trim()))
    .filter((selector) => selector && !selector.startsWith("@"));
}

const coveredBy = (element: Element, selectors: string[]) => selectors.some((selector) => element.matches(selector));
/** The innermost element holding the words: a wrapper around a card is allowed to break between cards. */
const withText = (doc: Document, selector: string, words: string) =>
  [...doc.querySelectorAll(selector)].filter((element) => (element.textContent ?? "").includes(words)).pop();

describe("a printed project status report", () => {
  it.each(["project_status", "board_packet"] as const)("keeps the %s overview together without stretching short facts", (kind) => {
    const doc = statusReport(kind);
    const overview = doc.querySelector("#project_overview, #cover_page")!;
    expect(coveredBy(overview, selectorsWith(doc, /break-inside:\s*avoid/))).toBe(true);
    expect(coveredBy(overview.querySelector(".facts")!, selectorsWith(doc, /align-content:\s*start/))).toBe(true);
    expect(doc.querySelector("style")?.textContent).toContain("@media print");
  });

  it("prints recorded amounts and their limits without internal award identifiers", () => {
    const doc = statusReport("board_packet");
    const cover = doc.querySelector("#cover_page")?.textContent;
    expect(cover).toContain("1472000.03 USD");
    expect(cover).toContain("10000.02 USD");
    expect(cover).toContain("spending authorization remain unassessed");
    expect(cover).not.toMatch(/internal-award-id|internal-revision-id/);
    // The saved reason tells staff which screen to use. The file states the limit instead.
    expect(cover).toContain("The target currency and cost basis are not established.");
    expect(doc.body.textContent).not.toContain("Use the exact version");
    // A funder can still tell which award terms produced the amount.
    expect(doc.querySelector("#records-appendix")?.textContent).toContain("award internal-award-id, terms version internal-revision-id");
  });

  it("prints no award terms note when the report has no terms-based ceiling", () => {
    expect(statusReport().querySelector("#records-appendix")?.textContent).not.toContain("Award terms");
  });

  it("keeps each card and list entry on one page", () => {
    const doc = statusReport();
    const whole = selectorsWith(doc, /break-inside:\s*avoid/);
    const pieces = {
      "funding box": withText(doc, "#project_overview div", "Funding posture at generation"),
      "status figure": doc.querySelector("#status_snapshot .metrics-grid > div"),
      "deliverable": withText(doc, "#deliverables li", "Property owner letters"),
      "timeline entry": withText(doc, "#activity_timeline li", "Build the north side first"),
      "how to read box": withText(doc, "#assumptions_provenance div", "How to read this report"),
    };
    for (const [name, element] of Object.entries(pieces)) {
      expect(element, name).toBeTruthy();
      expect(coveredBy(element!, whole), `${name} may be cut across pages`).toBe(true);
    }
    // The section itself must stay breakable, or a long one could never start on the page it belongs to.
    expect(coveredBy(doc.querySelector("#deliverables")!, whole)).toBe(false);
  });

  it("keeps a heading with what follows it", () => {
    const doc = statusReport();
    const kept = selectorsWith(doc, /break-after:\s*avoid/);
    for (const heading of doc.querySelectorAll("main h2, main h3")) {
      expect(coveredBy(heading, kept), `${heading.textContent} may be left at the foot of a page`).toBe(true);
    }
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each(["project_status", "board_packet"] as const)("keeps checksums and links in one short %s file note", (kind) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://plans.example.gov");
    const doc = statusReport(kind);
    const note = doc.querySelector("#records-appendix")!;
    expect(note.textContent).toContain("a".repeat(64));
    expect(note.querySelector("a[href*='#project-meetings']")).toBeTruthy();
    expect(note.querySelector("a[href*='#project-governance']")).toBeTruthy();
    // What the checksum was taken over stays beside it.
    expect(note.textContent).toMatch(/Jurisdiction record SHA-256: [a-f0-9]{64}Registry SHA-256: a{64}Payload schema: openplan\.project-jurisdiction-readiness-export\.v4\. Scope: external handoff\. Registry version: \S+\./);
    expect(doc.body.textContent).not.toMatch(/internal actor identifier|registered for this cell|Legacy study-place context|No crash acquisition|operator control profile/);
    expect(note.querySelectorAll(".metric-card, .run-card")).toHaveLength(0);
  });

  it("forces no new page, so no page is left nearly empty ahead of the appendix", () => {
    const doc = statusReport();
    expect(doc.querySelector("#records-appendix h2")?.textContent).toBe("How this file was made");
    expect(selectorsWith(doc, /break-(before|after):\s*(page|always)/)).toEqual([]);
    expect(doc.documentElement.outerHTML).not.toMatch(/page-break-(before|after):\s*always/);
  });
});
