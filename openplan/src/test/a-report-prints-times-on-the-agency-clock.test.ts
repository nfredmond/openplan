/**
 * Report PDFs printed every time in UTC, so a 6:30 p.m. meeting in a Central
 * time agency printed as 23:30 UTC and a dated decision as "00:00 UTC". A
 * report now prints on the agency's clock with the zone named, and a date with
 * no time prints as the date.
 */
import { describe, expect, it } from "vitest";
import { formatEvidenceTimestamp } from "@/lib/grants/evidence-timestamp";
import { createDefaultReportSections } from "@/lib/reports/catalog";
import { buildReportEngagementSummary } from "@/lib/reports/engagement";
import { buildCampaignReportHtml, buildReportHtml, type ReportGenerationData } from "@/lib/reports/html";
import { safetyReportData } from "./fixtures/grants/safety-exports";

const MEETING = "2026-10-08T23:30:00+00:00";

function statusReport(overrides: Partial<ReportGenerationData>): Document {
  const data = safetyReportData();
  const html = buildReportHtml({
    ...data,
    generatedAt: "2026-12-24T22:05:00.000Z",
    safetyActionPlan: null,
    safetyActionPlanSupport: null,
    sections: createDefaultReportSections("project_status").map((section, index) => ({
      id: `s${index}`, section_key: section.sectionKey, title: section.title, enabled: true, sort_order: section.sortOrder, config_json: {},
    })),
    deliverables: [{ id: "d1", title: "Property owner letters", status: "complete", at: "2026-10-02" }],
    meetings: [{ id: "m1", title: "Downtown business owners", at: MEETING }],
    // Saved with a date and no time: midnight on the agency's clock (Central daylight time).
    decisions: [{ id: "c1", title: "Build the north side first", status: "approved", at: "2026-07-14T05:00:00+00:00" }],
    ...overrides,
  });
  return new DOMParser().parseFromString(html, "text/html");
}

const text = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("a time in a report", () => {
  it("prints on the agency's clock with the zone named, and in UTC when no zone is known", () => {
    expect(formatEvidenceTimestamp(MEETING, "America/Chicago")).toBe("Oct 8, 2026, 18:30 CDT");
    expect(formatEvidenceTimestamp("2026-12-24T21:05:00Z", "America/Chicago")).toBe("Dec 24, 2026, 15:05 CST");
    expect(formatEvidenceTimestamp(MEETING)).toBe("Oct 8, 2026, 23:30 UTC");
    expect(formatEvidenceTimestamp(MEETING, "UTC")).toBe("Oct 8, 2026, 23:30 UTC");
    expect(formatEvidenceTimestamp(MEETING, "Not/A_Zone")).toBe("Oct 8, 2026, 23:30 UTC");
  });

  it("leaves a stored date on its own day in every zone", () => {
    expect(formatEvidenceTimestamp("2027-01-22", "America/Chicago")).toBe("Jan 22, 2027");
    expect(formatEvidenceTimestamp("2027-01-22", "Pacific/Auckland")).toBe("Jan 22, 2027");
  });
});

describe("a project status report for an agency on Central time", () => {
  it("prints the cover, meetings and dated records on that clock", () => {
    const doc = statusReport({ timeZone: "America/Chicago" });
    expect(text(doc.querySelector("header"))).toContain("GeneratedDec 24, 2026, 16:05 CST");
    expect(text(doc.querySelector("#decisions_meetings"))).toContain("Downtown business owners Oct 8, 2026, 18:30 CDT");
    expect(text(doc.querySelector("#deliverables"))).toContain("Complete • Oct 2, 2026");
    // A decision saved with a date and no time prints as that date, with no clock time.
    expect(text(doc.querySelector("#decisions_meetings"))).toMatch(/Approved • Jul 14, 2026(?!,)/);
    expect(text(doc.body)).not.toContain("UTC");
  });

  it("lists a meeting with no date without treating it as past activity", () => {
    const doc = statusReport({ meetings: [{ id: "m1", title: "Undated review", at: null }] });
    expect(text(doc.querySelector("#decisions_meetings"))).toContain("Undated review");
    expect(text(doc.querySelector("#activity_timeline"))).not.toContain("Undated review");
  });

  it("prints the same dated record the same way in the appendix", () => {
    const none = { count: 0, latestTitle: null, latestAt: null };
    const doc = statusReport({
      timeZone: "America/Chicago",
      projectRecordsSnapshot: {
        deliverables: none, risks: none, issues: none,
        decisions: { count: 1, latestTitle: "Build the north side first", latestAt: "2026-07-14T05:00:00+00:00" },
        meetings: { count: 1, latestTitle: "Downtown business owners", latestAt: MEETING },
      },
    });
    const appendix = text(doc.querySelector("#records-appendix"));
    expect(appendix).toMatch(/Latest: Build the north side first • Jul 14, 2026(?!,)/);
    expect(appendix).toContain("Latest: Downtown business owners • Oct 8, 2026, 18:30 CDT");
  });

  it("prints UTC, as before, for a workspace with no time zone, and one report's zone does not reach the next", () => {
    statusReport({ timeZone: "America/Chicago" });
    const doc = statusReport({});
    expect(text(doc.querySelector("header"))).toContain("GeneratedDec 24, 2026, 22:05 UTC");
    expect(text(doc.querySelector("#decisions_meetings"))).toContain("Downtown business owners Oct 8, 2026, 23:30 UTC");
    expect(text(doc.querySelector("#decisions_meetings"))).toContain("Approved • Jul 14, 2026, 05:00 UTC");
  });
});

it("a campaign report prints on the agency's clock too", () => {
  const engagement = buildReportEngagementSummary({
    campaign: { id: "campaign-1", title: "Safer crossings", summary: null, status: "active", engagement_type: "map_feedback", share_token: null, updated_at: "2026-12-24T21:05:00.000Z" },
    categories: [],
    items: [],
  })!;
  const html = buildCampaignReportHtml({
    report: { id: "r", title: "What we heard so far", summary: null, report_type: "analysis_summary", created_at: "2026-12-24T21:05:00.000Z" },
    generatedAt: "2026-12-24T22:05:00.000Z", timeZone: "America/Chicago", workspace: null, engagement,
    sections: [{ id: "s", section_key: "methods_assumptions", title: "Methods", enabled: true, sort_order: 0, config_json: {} }],
  });
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(text(doc.querySelector("header"))).toContain("CreatedDec 24, 2026, 15:05 CST");
  expect(text(doc.querySelector("#methods_assumptions"))).toContain("Generated on Dec 24, 2026, 16:05 CST. Campaign last updated Dec 24, 2026, 15:05 CST.");
});
