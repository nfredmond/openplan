/**
 * A campaign report is opened to read what people said. One made from the
 * report list took a project's sections, so it printed two "not applicable"
 * boxes, three empty run sections and no comment at all. It now prints the
 * approved comments, leaves out what cannot apply, and never carries the
 * words of a comment staff have not approved, a private item or a staff note.
 */
import { describe, expect, it } from "vitest";
import { createDefaultReportSections, createDefaultTargetedReportSections } from "@/lib/reports/catalog";
import {
  buildReportEngagementSummary,
  REPORT_APPROVED_COMMENT_LIMIT,
  type ReportEngagementItemRecord,
} from "@/lib/reports/engagement";
import { buildCampaignReportHtml, type CampaignReportGenerationData } from "@/lib/reports/html";
import { classifyHotspots, type RawHotspotCluster } from "@/lib/engagement/hotspots";

const CATEGORIES = [
  { id: "cat-crossings", label: "Crossings", slug: null, description: null, sort_order: 0, created_at: null, updated_at: null },
  { id: "cat-speed", label: "Speeding", slug: null, description: null, sort_order: 1, created_at: null, updated_at: null },
];

function item(id: string, status: string, body: string | undefined, extra: Partial<ReportEngagementItemRecord> = {}): ReportEngagementItemRecord {
  return {
    id, campaign_id: "campaign-1", category_id: "cat-crossings", title: null, body, status, source_type: "public",
    parent_item_id: null, metadata_json: {}, latitude: null, longitude: null, moderation_notes: null, created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z", ...extra,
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

function campaignReport(overrides: Partial<CampaignReportGenerationData> = {}, items: ReportEngagementItemRecord[] = ITEMS, categories = CATEGORIES,
  hotspots: CampaignReportGenerationData["engagement"]["hotspots"] = null): Document {
  const engagement = buildReportEngagementSummary({
    campaign: { id: "campaign-1", title: "Safer crossings", summary: "Where do crossings feel unsafe?", status: "active", engagement_type: "map_feedback", share_token: null, updated_at: "2026-11-01T00:00:00.000Z" },
    categories,
    items,
    hotspots,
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
  it("explains approved staff notes, counts every category and never prints the note", () => {
    const topics = ["Safety", "Noise", "Walking", "Freight", "Trucks"].map(label => ({ ...CATEGORIES[0], label, id: label }));
    const doc = campaignReport({}, [
      ...topics.map(({ id }) => item(id, "approved", "More crossings.", { category_id: id })),
      item("note", "approved", "Staff only text", { category_id: "Safety", source_type: "internal" }),
    ], topics);
    const heard = text(doc.querySelector("#engagement_summary"));
    expect(heard).toContain("5 approved comments.");
    expect(heard).toContain("1 approved staff note is not printed.");
    expect(heard).not.toContain("Staff only text");
    expect(heard).toMatch(/Categories.*Trucks.*1 approved/);
    expect(heard).not.toContain("Top categories");
    const staffOnly = text(campaignReport({}, [item("x", "approved", "Hidden", { source_type: "internal" })]).body);
    expect(staffOnly).not.toContain("No comments have been approved yet.");
    expect(staffOnly).toContain("1 approved staff note is not printed.");
  });

  it("locates a group of comments with its limits and uses plain labels", () => {
    const doc = campaignReport({}, ITEMS, CATEGORIES, {
      clusterCount: 1, significantCount: 0, testedCount: 0, epsMeters: 200, minPoints: 5,
      alpha: 0.05, zCritical: null, globalNegativeSharePct: null, sentimentAvailable: false,
      caveat: "DBSCAN clusters, Bonferroni-adjusted",
      clusters: [{ clusterId: 1, nItems: 5, nNegative: 0, clusterNegativeSharePct: null, globalNegativeSharePct: null,
        zScore: null, significant: false, testable: false, centroid: [-104.9876, 39.7532], footprint: null, itemIds: [] }],
    });
    const group = text(doc.querySelector(".comment-areas"));
    expect(group).toContain("5 comments");
    expect(group).toContain("39.753°N, 104.988°W");
    expect(group).toContain("do not represent the whole community");
    expect(text(doc.body)).not.toMatch(/DBSCAN|Bonferroni|Handoff-ready|Actionable review/);
    expect(doc.querySelector("style")?.textContent).toMatch(/\.comment-areas\s*\{[^}]*break-inside: avoid/);
  });

  it("lists the one flagged area even when four groups too small to test outrank it", () => {
    // Against a 30% campaign share, five comments all negative score higher
    // than 11 of 20, but only the group of 20 is large enough to test.
    const row = (id: number, n: number, negative: number, z: number, lat: number): RawHotspotCluster => ({
      cluster_id: id, n_items: n, n_negative: negative, cluster_negative_share: negative / n, global_negative_share: 0.3,
      z_score: z, centroid_lng: -104.9, centroid_lat: lat, footprint_geojson: null, item_ids: [],
    });
    const hotspots = classifyHotspots(
      [row(1, 5, 5, 3.42, 39.1), row(2, 5, 5, 3.42, 39.2), row(3, 5, 5, 3.42, 39.3), row(4, 5, 5, 3.42, 39.4), row(5, 20, 11, 2.44, 39.5)],
      { sentimentAvailable: true },
    );
    expect(hotspots.clusters.findIndex((cluster) => cluster.significant)).toBe(4);
    const group = text(campaignReport({}, ITEMS, CATEGORIES, hotspots).querySelector(".comment-areas"));
    expect(group).toContain("Showing 4 of 5 groups.");
    expect(group).toContain("39.500°N, 104.900°W · 20 comments · 55% negative (higher than the campaign overall)");
    expect(group).not.toContain("39.400°N");
  });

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

  it("calls itself an engagement report everywhere it names its type", () => {
    const doc = campaignReport({
      report: { id: "r", title: "What we heard so far", summary: null, report_type: "project_status", created_at: "2026-11-01T00:00:00.000Z" },
      sections: projectSections("project_status"),
    });
    const named = [...doc.querySelectorAll("dt")].filter((term) => /^report type$/i.test(text(term))).map((term) => text(term.nextElementSibling));
    expect(named).toEqual(["Engagement report", "Engagement report"]);
    expect(text(doc.body)).not.toContain("Project Status Packet");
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

  it("keeps each category's own total beside the number printed, and a category with none printed", () => {
    // 12 old comments on speeding, then more on crossings than one report prints.
    const older = Array.from({ length: 12 }, (_, index) =>
      item(`s${String(index).padStart(3, "0")}`, "approved", `Speeding comment ${index}.`, {
        category_id: "cat-speed", created_at: new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString(),
      })
    );
    const newer = Array.from({ length: REPORT_APPROVED_COMMENT_LIMIT + 60 }, (_, index) =>
      item(`n${String(index).padStart(3, "0")}`, "approved", `Crossing comment ${index}.`, {
        created_at: new Date(Date.UTC(2026, 9, 1, 0, index)).toISOString(),
      })
    );
    const doc = campaignReport({}, [...older, ...newer]);
    const headings = [...doc.querySelectorAll("#engagement_summary h4")].map(text);
    expect(headings).toContain(`Crossings (${REPORT_APPROVED_COMMENT_LIMIT} of ${REPORT_APPROVED_COMMENT_LIMIT + 60})`);
    expect(headings).toContain("Speeding (0 of 12)");
    expect(text(doc.querySelector("#engagement_summary"))).not.toContain("Speeding comment");
    expect(doc.querySelectorAll("#engagement_summary ul.record-list:empty")).toHaveLength(0);

    // A category printed in full keeps its plain count while another is cut short.
    const mixed = campaignReport({}, [...newer, item("z", "approved", "Newest speeding comment.", { category_id: "cat-speed", created_at: "2026-12-01T00:00:00.000Z" })]);
    const mixedHeadings = [...mixed.querySelectorAll("#engagement_summary h4")].map(text);
    expect(mixedHeadings).toEqual([`Crossings (${REPORT_APPROVED_COMMENT_LIMIT - 1} of ${REPORT_APPROVED_COMMENT_LIMIT + 60})`, "Speeding (1)"]);
  });

  describe("an approved item that is not a resident's comment for release", () => {
    const withheld = (extra: Partial<ReportEngagementItemRecord>) =>
      campaignReport({}, [
        item("a", "approved", "Cars do not stop at the school crosswalk."),
        item("x", "approved", "WITHHELD WORDS", { title: "WITHHELD TITLE", ...extra }),
      ]);

    it.each([
      ["marked visibility private", { metadata_json: { visibility: "private" } }],
      ["marked visibility Private, with spaces", { metadata_json: { visibility: " Private " } }],
      ["marked a private note", { metadata_json: { private_note: true } }],
      ["marked a private note as text", { metadata_json: { private_note: "true" } }],
      ["marked an internal note", { metadata_json: { internal_note: true } }],
      ["a staff note, the entry form's default source", { source_type: "internal" }],
      ["an item with no source", { source_type: null }],
      ["an item with a blank source", { source_type: " " }],
    ] as Array<[string, Partial<ReportEngagementItemRecord>]>)("leaves out one %s, and does not count it", (_, extra) => {
      const doc = withheld(extra);
      expect(doc.documentElement.outerHTML).not.toContain("WITHHELD");
      const heard = text(doc.querySelector("#engagement_summary"));
      expect(heard).toContain("1 approved comment.");
      expect(heard).toContain("Crossings (1) Cars do not stop at the school crosswalk.");
    });

    it("prints a comment taken at a meeting or sent by email, and one whose marking is not private", () => {
      const doc = campaignReport({}, [
        item("m", "approved", "Said at the open house.", { source_type: "meeting" }),
        item("e", "approved", "Sent to the project inbox.", { source_type: "email" }),
        item("p", "approved", "Marked for everyone.", { metadata_json: { visibility: "public", private_note: false } }),
        item("n", "approved", "Saved with no marking.", { metadata_json: null }),
      ]);
      const heard = text(doc.querySelector("#engagement_summary"));
      expect(heard).toContain("4 approved comments.");
      for (const kept of ["Said at the open house.", "Sent to the project inbox.", "Marked for everyone.", "Saved with no marking."]) expect(heard).toContain(kept);
    });

    it("leaves out a reply unless the comment it answers is approved, not private and not itself a reply", () => {
      const reply = (id: string, parent: string) => item(id, "approved", `REPLY TO ${parent}`, { parent_item_id: parent });
      const doc = campaignReport({}, [
        item("open", "approved", "An approved comment."),
        item("pending", "pending", "PENDING WORDS"),
        item("private", "approved", "PRIVATE WORDS", { metadata_json: { private_note: true } }),
        item("staff", "approved", "STAFF WORDS", { source_type: "internal" }),
        item("elsewhere", "approved", "ANOTHER CAMPAIGN", { campaign_id: "campaign-2" }),
        reply("r1", "open"), reply("r2", "pending"), reply("r3", "private"), reply("r4", "gone"), reply("r5", "r1"), reply("r6", "elsewhere"),
        // A resident's reply to an approved staff note is still the resident's.
        reply("r7", "staff"),
      ]);
      const heard = text(doc.querySelector("#engagement_summary"));
      expect(heard).toContain("REPLY TO open");
      expect(heard).toContain("REPLY TO staff");
      for (const parent of ["pending", "private", "gone", "r1", "elsewhere"]) expect(heard).not.toContain(`REPLY TO ${parent}`);
      expect(heard).not.toContain("PRIVATE WORDS");
      expect(heard).not.toContain("STAFF WORDS");
    });

    it("stays silent when the private marking or the parent was not read", () => {
      for (const unread of [{ metadata_json: undefined }, { parent_item_id: undefined }]) {
        const heard = text(campaignReport({}, [item("a", "approved", "UNCHECKED WORDS", unread)]).querySelector("#engagement_summary"));
        expect(heard).not.toContain("UNCHECKED WORDS");
        expect(heard).not.toContain("Approved comments");
      }
    });
  });

  it("leaves what we heard out when staff switched that section off", () => {
    const saved = (enabled: boolean) => [
      { id: "s0", section_key: "project_overview", title: "Campaign overview", enabled: true, sort_order: 0, config_json: {} },
      { id: "s1", section_key: "engagement_summary", title: "What we heard", enabled, sort_order: 1, config_json: {} },
      { id: "s2", section_key: "methods_assumptions", title: "Methods and assumptions", enabled: true, sort_order: 2, config_json: {} },
    ];
    const off = campaignReport({ sections: saved(false) });
    expect(sectionIds(off)).toEqual(["project_overview", "methods_assumptions"]);
    expect(text(off.body)).not.toContain("Cars do not stop at the school crosswalk.");
    expect(sectionIds(campaignReport({ sections: saved(true) }))).toEqual(["project_overview", "engagement_summary", "methods_assumptions"]);
  });

  it("says so when nothing is approved, and stays silent when comment text was not read", () => {
    const none = text(campaignReport({}, [item("d", "pending", "PENDING WORDS")]).querySelector("#engagement_summary"));
    expect(none).toContain("No comments have been approved yet.");

    const unread = text(campaignReport({}, [item("a", "approved", undefined)]).querySelector("#engagement_summary"));
    expect(unread).not.toContain("Approved comments");
    expect(unread).not.toContain("The list below");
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
