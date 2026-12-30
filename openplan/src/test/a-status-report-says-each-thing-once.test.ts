/**
 * A project status report goes to a board. It printed the drawing caveat
 * twice, the report summary twice, next month's deliverables as "recent
 * activity", the cost in two money styles, "Linked runs 0" on the cover, and
 * the same "not assessed here" card once per job in the appendix.
 */
import { describe, expect, it } from "vitest";
import { buildJurisdictionReadinessPayload } from "@/lib/jurisdiction-readiness/payload";
import { createDefaultReportSections } from "@/lib/reports/catalog";
import { buildReportHtml, type ReportGenerationData } from "@/lib/reports/html";
import { safetyReportData } from "./fixtures/grants/safety-exports";

const SUMMARY = "For the January board meeting.";

function statusReport(overrides: Partial<ReportGenerationData> = {}): Document {
  const data = safetyReportData();
  const html = buildReportHtml({
    ...data,
    report: { ...data.report, summary: SUMMARY },
    project: { ...data.project, summary: "Fills four sidewalk gaps.", estimated_cost_amount: "1840000.00", estimated_cost_currency: "USD" },
    generatedAt: "2026-12-24T22:05:00.000Z",
    safetyActionPlan: null,
    safetyActionPlanSupport: null,
    sections: createDefaultReportSections("project_status").map((section, index) => ({
      id: `s${index}`, section_key: section.sectionKey, title: section.title, enabled: true, sort_order: section.sortOrder, config_json: {},
    })),
    geography: {
      studyArea: null, studyAreaReadState: "ok", placeLabel: null, corridors: [], corridorReadState: "ok", corridorLimitReached: false,
      marker: { latitude: 39.05, longitude: -98.95 }, workspaceFallbackLabel: null,
    } as unknown as ReportGenerationData["geography"],
    deliverables: [
      { id: "d1", title: "Traffic control plan", status: "not_started", at: "2027-01-22" },
      { id: "d2", title: "Property owner letters", status: "complete", at: "2026-10-02" },
      { id: "d3", title: "Due the day it was generated", status: "in_progress", at: "2026-12-24" },
    ],
    meetings: [
      { id: "m1", title: "Plan review with the state", at: "2026-12-16T15:00:00.000Z" },
      { id: "m2", title: "Ribbon cutting", at: "2027-06-01T15:00:00.000Z" },
    ],
    ...overrides,
  });
  return new DOMParser().parseFromString(html, "text/html");
}

const text = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("a project status report", () => {
  it("prints the drawing caveat once", () => {
    const where = text(statusReport().querySelector("#project_geography"));
    expect(count(where, "This drawing is made only from the coordinates on the project record.")).toBe(1);
  });

  it("prints the report summary once, on the cover", () => {
    const doc = statusReport();
    expect(count(text(doc.body), SUMMARY)).toBe(1);
    expect(text(doc.querySelector("header"))).toContain(SUMMARY);
    // With no report summary the status section still carries the project's.
    const plain = statusReport({ report: { ...safetyReportData().report, summary: null } });
    expect(text(plain.querySelector("#status_snapshot"))).toContain("Fills four sidewalk gaps.");
  });

  it("does not say the project changed at the time this report was made", () => {
    // Saving a report moves the project row's updated time, so that time is the last generation.
    const how = text(statusReport().querySelector("#assumptions_provenance"));
    expect(how).toContain("Generated on ");
    expect(how).not.toMatch(/last updated/i);
  });

  it("lists only what has happened as recent activity", () => {
    const doc = statusReport();
    const activity = text(doc.querySelector("#activity_timeline"));
    expect(activity).toContain("Property owner letters");
    expect(activity).toContain("Plan review with the state");
    expect(activity).toContain("Due the day it was generated");
    expect(activity).not.toContain("Traffic control plan");
    expect(activity).not.toContain("Ribbon cutting");
    // A later date is still in its own section.
    expect(text(doc.querySelector("#deliverables"))).toContain("Traffic control plan");
    expect(text(doc.querySelector("#decisions_meetings"))).toContain("Ribbon cutting");
  });

  it("does not call records that are still ahead missing", () => {
    const ahead = statusReport({
      deliverables: [{ id: "d1", title: "Traffic control plan", status: "not_started", at: "2027-01-22" }],
      meetings: [{ id: "m2", title: "Ribbon cutting", at: "2027-06-01T15:00:00.000Z" }],
    });
    const activity = text(ahead.querySelector("#activity_timeline"));
    expect(activity).toContain("No activity recorded to date.");
    expect(activity).not.toContain("attached");
    expect(text(ahead.querySelector("#deliverables"))).toContain("Traffic control plan");
  });

  it("counts a stored date against the agency's day, not the UTC day", () => {
    // 03:00 UTC on December 25 is still December 24 in Chicago.
    const late = { generatedAt: "2026-12-25T03:00:00.000Z", deliverables: [{ id: "d", title: "Due Christmas Day", status: "in_progress", at: "2026-12-25" }] };
    expect(text(statusReport({ ...late, timeZone: "America/Chicago" }).querySelector("#activity_timeline"))).not.toContain("Due Christmas Day");
    expect(text(statusReport(late).querySelector("#activity_timeline"))).toContain("Due Christmas Day");
  });

  it("writes the estimated cost like every other amount", () => {
    const cover = text(statusReport().querySelector("header"));
    expect(cover).toContain("Planning-level estimated project cost: $1,840,000. ");
    expect(cover).not.toContain("USD");
    const cents = statusReport({ project: { ...safetyReportData().project, estimated_cost_amount: "1840000.50", estimated_cost_currency: "USD" } });
    expect(text(cents.querySelector("header"))).toContain("$1,840,000.50.");
    // Another currency keeps its code: "$" alone would not say whose dollars.
    const canadian = statusReport({ project: { ...safetyReportData().project, estimated_cost_amount: "1840000.00", estimated_cost_currency: "CAD" } });
    expect(text(canadian.querySelector("header"))).toMatch(/cost: CAD\s1,840,000\. /);
    const invalid = statusReport({ project: { ...safetyReportData().project, estimated_cost_amount: "0", estimated_cost_currency: "USD" } });
    expect(text(invalid.querySelector("header"))).toContain("Invalid recorded estimate");
  });

  it("leaves the run count off the cover and the status when there are no runs", () => {
    const doc = statusReport();
    expect(text(doc.querySelector("header"))).not.toMatch(/Linked Runs/i);
    expect(text(doc.querySelector("#status_snapshot"))).not.toMatch(/Linked runs/i);
    const withRun = statusReport({
      runs: [{ id: "run-1", title: "School route run", query_text: "Where?", summary_text: null, ai_interpretation: null, metrics: {}, created_at: "2026-11-02T10:00:00.000Z" }],
    });
    expect(text(withRun.querySelector("header"))).toContain("Linked Runs1");
    expect(text(withRun.querySelector("#status_snapshot"))).toContain("Linked runs1");
  });

  it("prints one assessment for jobs with the same answer, and names every job", () => {
    // A place with no country: OpenPlan has the same answer for every job.
    const readiness = buildJurisdictionReadinessPayload({ label: null, countryCode: null, subdivisionCode: null } as never, "a".repeat(64));
    const jobs = readiness.reports.map((report) => report.job.label);
    expect(jobs.length).toBeGreaterThan(1);
    expect(new Set(readiness.reports.map((report) => report.applicability)).size).toBe(1);

    const doc = statusReport({ jurisdictionReadiness: readiness });
    const note = text(doc.querySelector("#records-appendix"));
    expect(count(note, jobs.join(", "))).toBe(1);
    expect(count(note, readiness.reports[0].statusLabel)).toBe(1);
    expect(note).not.toContain(readiness.reports[0].applicability);
  });
});
