/**
 * A campaign report is opened to read what people said. One made from the
 * report list took a project's sections, so it printed two "not applicable"
 * boxes, three empty run sections and no comment at all. It now prints the
 * approved comments, leaves out what cannot apply, and never carries the
 * words of a comment staff have not approved.
 */
import { describe, expect, it } from "vitest";
import { createDefaultReportSections, createDefaultTargetedReportSections } from "@/lib/reports/catalog";
import {
  buildReportEngagementSummary,
  REPORT_APPROVED_COMMENT_LIMIT,
  type ReportEngagementItemRecord,
} from "@/lib/reports/engagement";
import { buildCampaignReportHtml, type CampaignReportGenerationData } from "@/lib/reports/html";

const CATEGORIES = [
  { id: "cat-crossings", label: "Crossings", slug: null, description: null, sort_order: 0, created_at: null, updated_at: null },
  { id: "cat-speed", label: "Speeding", slug: null, description: null, sort_order: 1, created_at: null, updated_at: null },
];

function item(id: string, status: string, body: string | undefined, extra: Partial<ReportEngagementItemRecord> = {}): ReportEngagementItemRecord {
  return {
    id, campaign_id: "campaign-1", category_id: "cat-crossings", title: null, body, status, source_type: "public",
    latitude: null, longitude: null, moderation_notes: null, created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z", ...extra,
  };
}

const ITEMS = [
  item("a", "approved", "Cars do not stop at the school crosswalk.", { title: "School crosswalk" }),
  item("b", "approved", "People drive 50 past the park.", { category_id: "cat-speed" }),
  item("c", "approved", "The signal at Bexley is too short.", { category_id: null }),
  item("d", "pending", "PENDING WORDS"),
  item("e", "flagged", "FLAGGED WORDS"),
  item("f", "rejected", "REJECTED WORDS", { title: "REJECTED TITLE" }),
];

/** The sections a campaign report made before this change still holds: a project's. */
const projectSections = (reportType: "analysis_summary" | "project_status") =>
  createDefaultReportSections(reportType).map((section, index) => ({
    id: `s${index}`, section_key: section.sectionKey, title: section.title, enabled: true, sort_order: section.sortOrder, config_json: {},
  }));

function campaignReport(overrides: Partial<CampaignReportGenerationData> = {}, items: ReportEngagementItemRecord[] = ITEMS): Document {
  const engagement = buildReportEngagementSummary({
    campaign: { id: "campaign-1", title: "Safer crossings", summary: "Where do crossings feel unsafe?", status: "active", engagement_type: "map_feedback", share_token: null, updated_at: "2026-11-01T00:00:00.000Z" },
    categories: CATEGORIES,
    items,
  })!;
  const html = buildCampaignReportHtml({
    report: { id: "r", title: "What we heard so far", summary: null, report_type: "analysis_summary", created_at: "2026-11-01T00:00:00.000Z" },
    generatedAt: "2026-12-01T09:30:00.000Z", workspace: null, engagement, sections: projectSections("analysis_summary"), ...overrides,
  });
  return new DOMParser().parseFromString(html, "text/html");
}

const text = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const sectionIds = (doc: Document) => [...doc.querySelectorAll("main > section")].map((section) => section.id);

describe("a campaign report holding a project's sections", () => {
  it("prints the approved comments under their categories, after the overview", () => {
    const doc = campaignReport();
    expect(sectionIds(doc)).toEqual(["project_overview", "engagement_summary", "methods_assumptions"]);
    expect(text(doc.querySelector("#project_overview h2"))).toBe("Campaign overview");
    const heard = text(doc.querySelector("#engagement_summary"));
    expect(heard).toMatch(/^What we heard/);
    expect(heard).toContain("3 approved comments.");
    expect(heard).toContain("Crossings (1) School crosswalk Cars do not stop at the school crosswalk.");
    expect(heard).toContain("Speeding (1) People drive 50 past the park.");
    expect(heard).toContain("No category (1) The signal at Bexley is too short.");
  });

  it("leaves out the sections that read a project instead of printing empty boxes", () => {
    const doc = campaignReport();
    const all = text(doc.body);
    expect(all).not.toContain("Not applicable");
    expect(all).not.toContain("Where this project is");
    expect(all).not.toContain("Reported collisions");
    expect(all).not.toContain("No run citations");
    expect(all).not.toContain("No map view is saved");

    const status = campaignReport({ sections: projectSections("project_status") });
    expect(sectionIds(status)).toEqual(["project_overview", "status_snapshot", "engagement_summary", "assumptions_provenance"]);
  });

  it("keeps a run section when a run is cited", () => {
    const doc = campaignReport({
      citedModelRuns: [{ id: "m1", run_title: "Model run", engine_key: "aequilibrae", status: "succeeded", result_summary_json: { vmt: 1200 } }] as CampaignReportGenerationData["citedModelRuns"],
    });
    expect(sectionIds(doc)).toEqual(["project_overview", "engagement_summary", "run_summaries", "key_metrics", "methods_assumptions"]);
  });

  it("never prints a comment staff have not approved", () => {
    const html = campaignReport().documentElement.outerHTML;
    for (const withheld of ["PENDING WORDS", "FLAGGED WORDS", "REJECTED WORDS", "REJECTED TITLE"]) expect(html).not.toContain(withheld);
  });

  it("says how many approved comments are not printed", () => {
    const many = Array.from({ length: REPORT_APPROVED_COMMENT_LIMIT + 3 }, (_, index) =>
      item(`n${String(index).padStart(3, "0")}`, "approved", `Comment number ${index}.`, {
        created_at: new Date(Date.UTC(2026, 9, 1, 0, index)).toISOString(),
      })
    );
    const heard = text(campaignReport({}, many).querySelector("#engagement_summary"));
    expect(heard).toContain(`The newest ${REPORT_APPROVED_COMMENT_LIMIT} of ${REPORT_APPROVED_COMMENT_LIMIT + 3} approved comments. Open the campaign to read the rest.`);
    expect(heard).toContain(`Comment number ${REPORT_APPROVED_COMMENT_LIMIT + 2}.`);
    expect(heard).not.toContain("Comment number 2.");
  });

  it("says so when nothing is approved, and stays silent when comment text was not read", () => {
    const none = text(campaignReport({}, [item("d", "pending", "PENDING WORDS")]).querySelector("#engagement_summary"));
    expect(none).toContain("No comments have been approved yet.");

    const unread = text(campaignReport({}, [item("a", "approved", undefined)]).querySelector("#engagement_summary"));
    expect(unread).not.toContain("Approved comments");
    expect(unread).not.toContain("No comments have been approved yet.");
  });
});

describe("the sections a new campaign report starts with", () => {
  it("are the ones that apply, with what we heard after the opening", () => {
    const keys = (type: "analysis_summary" | "project_status") =>
      createDefaultTargetedReportSections(type, "engagement_campaign").map((section) => `${section.sortOrder}:${section.sectionKey}:${section.title}`);
    expect(keys("analysis_summary")).toEqual([
      "0:project_overview:Campaign overview",
      "1:engagement_summary:What we heard",
      "2:run_summaries:Selected run summaries",
      "3:key_metrics:Key metrics",
      "4:methods_assumptions:Methods and assumptions",
    ]);
    expect(keys("project_status")).toEqual([
      "0:project_overview:Campaign overview",
      "1:status_snapshot:Current status",
      "2:engagement_summary:What we heard",
      "3:assumptions_provenance:Methods and provenance",
    ]);
  });

  it("leaves a project report's sections as they were", () => {
    expect(createDefaultTargetedReportSections("analysis_summary", "project")).toEqual(createDefaultReportSections("analysis_summary"));
  });
});
