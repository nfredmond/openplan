import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sumAssessedFunding } from "@/lib/grants/award-handoff";
import { loadReportPacketFreshness } from "@/lib/reports/packet-freshness-loader";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { buildRtpPacketPlanRecord } from "@/lib/reports/rtp-packet-plan";
import { loadRtpLivePlans } from "@/lib/reports/rtp-packet-plan-reads";
import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { DEFAULT_RTP_EXPORT_SECTION_KEYS, normalizeRtpLinkedProjects } from "@/lib/rtp/export";
import { toRtpFinancialLine, toRtpHorizonBand } from "@/lib/rtp/financial-element-queries";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { buildFreshnessDb, EARLIER, FRESH_P1, FRESH_WS, LATER, trackRtpCycle } from "./helpers/report-freshness-fixtures";

/** A plan with every kind of record a board packet prints, and a packet made from it a moment ago. */
const CYCLE = "cycle-1";
const REPORT = "r-current";
const ofPlan = { rtp_cycle_id: CYCLE, updated_at: EARLIER };
let db: Db;
let source: Record<string, unknown>;

function planDb() {
  db = buildFreshnessDb();
  source = trackRtpCycle(db, CYCLE);
  Object.assign(db.rtp_cycles[0], {
    status: "draft", geography_label: "Regional planning area", horizon_start_year: 2026, horizon_end_year: 2050,
    adoption_target_date: "2027-06-01", public_review_open_at: null, public_review_close_at: null, summary: "The plan.",
    financial_basis_year: 2026, annual_inflation_rate: 0.03,
  });
  db.rtp_cycle_chapters = [
    { ...ofPlan, id: "ch-1", title: "Policy", section_type: "policy", status: "complete", summary: null, content_markdown: "Goals.", sort_order: 10 },
    { ...ofPlan, id: "ch-7", title: "Adoption package", section_type: "compliance", status: "in_progress", summary: null, content_markdown: "Resolution.", sort_order: 70 },
  ];
  db.rtp_horizon_bands = [
    { ...ofPlan, id: "band-1", label: "Near term", start_year: 2026, end_year: 2035, escalation_target_year: null, cost_estimate_basis: "itemized", sort_order: 1 },
  ];
  db.rtp_financial_assumptions = [
    { ...ofPlan, id: "line-1", horizon_band_id: "band-1", entry_kind: "revenue", source_name: "Local sales tax", amount: 12000000, amount_basis_year: 2026, notes: null },
    { ...ofPlan, id: "line-2", horizon_band_id: "band-1", entry_kind: "other_cost", source_name: "Debt service", amount: 8000000.25, amount_basis_year: 2026, notes: null },
  ];
  db.project_rtp_cycle_links = [
    { ...ofPlan, id: "link-1", project_id: FRESH_P1, portfolio_role: "constrained", priority_rationale: null, priority_scores: null, horizon_band_id: "band-1", estimated_cost: 500000, cost_basis_year: 2026, created_at: EARLIER },
  ];
  db.engagement_campaigns = [
    { ...ofPlan, id: "campaign-1", workspace_id: FRESH_WS, title: "Open house", status: "active", engagement_type: "comment_collection", summary: null, rtp_cycle_chapter_id: null },
  ];
  db.engagement_items = [];
  db.report_sections = DEFAULT_RTP_EXPORT_SECTION_KEYS.map((section_key, index) => ({ id: `s-${index}`, report_id: REPORT, section_key, enabled: true, sort_order: index }));
  for (const table of ["project_funding_profiles", "funding_awards", "funding_opportunities", "billing_invoice_records"]) db[table] = [];
}

/** What the generator saves for the plan as it stands. */
function makePacket(sectionKeys: string[] = [...DEFAULT_RTP_EXPORT_SECTION_KEYS]) {
  db.report_sections = db.report_sections.map((section) => ({ ...section, enabled: sectionKeys.includes(String(section.section_key)) }));
  const rows = <T>(table: string) => structuredClone(db[table]) as unknown as T;
  const links = rows<Parameters<typeof normalizeRtpLinkedProjects>[0]>("project_rtp_cycle_links")
    .map((link) => ({ ...link, projects: db.projects.find((project) => project.id === link.project_id) as never }));
  Object.assign(source, {
    enabledSectionKeys: sectionKeys,
    engagementPendingCommentCount: 0, engagementApprovedCommentCount: 0, engagementReadyCommentCount: 0,
    // Saved as JSON, as the database keeps it.
    planRecord: JSON.parse(JSON.stringify(buildRtpPacketPlanRecord({
      cycle: rows<never[]>("rtp_cycles")[0],
      chapters: rows("rtp_cycle_chapters"),
      horizonBands: rows<Parameters<typeof toRtpHorizonBand>[0][]>("rtp_horizon_bands").map(toRtpHorizonBand),
      financialLines: rows<Parameters<typeof toRtpFinancialLine>[0][]>("rtp_financial_assumptions").map(toRtpFinancialLine),
      linkedProjects: normalizeRtpLinkedProjects(links),
      campaigns: rows("engagement_campaigns"),
    }))),
  });
}

async function judge(failures: Record<string, string> = {}) {
  const load = await loadReportPacketFreshness(createFakeSupabase(db, failures).client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
  const entry = load.entries[0];
  return {
    label: entry.freshness.label,
    detail: entry.freshness.detail,
    drift: entry.evaluation.sourceReviewDriftSummary,
    changes: (entry.evaluation.planComparison?.items ?? []).filter((item) => item.status !== "unchanged"),
    failures: load.failures.map((failure) => failure.label),
  };
}

describe("a board packet is judged by what it printed", () => {
  beforeEach(() => {
    planDb();
    makePacket();
  });

  it("is current a moment after it was made", async () => {
    const packet = await judge();
    expect(packet).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [], failures: [] });
    expect(packet.detail).toBe("The chapters, costs, projects, dates and counts this packet printed have not changed.");
    expect(packet.drift.totalCount).toBe(0);
  });

  it("names the chapter and the cost line that changed, though the plan's own row did not move", async () => {
    db.rtp_cycle_chapters[1].content_markdown = "A new resolution.";
    db.rtp_financial_assumptions = db.rtp_financial_assumptions.filter((line) => line.id !== "line-2");
    const packet = await judge();
    expect(packet.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(packet.detail).toBe("Changed since this packet was made: Adoption package and Financial lines.");
    expect(packet.drift.labels).toEqual(["Adoption package", "Financial lines"]);
    expect(packet.changes).toEqual([
      { label: "Adoption package", status: "updated", detail: "Text changed." },
      { label: "Financial lines", status: "updated", detail: "Removed: Debt service, $8,000,000.25." },
    ]);
  });

  it.each([
    ["a line amount by one cent", () => { db.rtp_financial_assumptions[1].amount = 8000000.26; },
      "Changed: Debt service (amount from $8,000,000.25 to $8,000,000.26)."],
    ["a project's role and cost", () => { Object.assign(db.project_rtp_cycle_links[0], { portfolio_role: "illustrative", estimated_cost: null }); },
      "Changed: Main Street corridor (role from Constrained to Illustrative, cost from $500,000 to not set)."],
    ["a project taken off the plan", () => { db.project_rtp_cycle_links = []; }, "Removed: Main Street corridor, $500,000."],
    ["the adoption date", () => { db.rtp_cycles[0].adoption_target_date = "2027-07-01"; }, "Adoption date from June 1, 2027 to July 1, 2027."],
    ["a comment waiting for review", () => {
      db.engagement_items = [{ id: "item-1", campaign_id: "campaign-1", category_id: null, status: "pending", source_type: "public", created_at: LATER }];
    }, "Generated with 0, current source is 1."],
  ])("reports %s", async (_name, change, detail) => {
    change();
    const packet = await judge();
    expect(packet.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(packet.changes.map((item) => item.detail)).toContain(detail);
  });

  it("stays current when rows were saved again with the same words and amounts", async () => {
    db.rtp_cycles[0].updated_at = LATER;
    db.rtp_cycle_chapters.forEach((chapter) => { chapter.updated_at = LATER; chapter.summary = "  "; });
    db.rtp_financial_assumptions[1].amount = "8000000.250";
    expect(await judge()).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });
  });

  it("counts a flagged comment as waiting for staff, and reads the campaign's own end date", async () => {
    Object.assign(db.rtp_cycles[0], { status: "public_review", public_review_open_at: EARLIER, public_review_close_at: LATER });
    db.engagement_campaigns[0].participation_ends_at = "2020-01-01T00:00:00Z";
    const review = async () => {
      const { plans } = await loadRtpLivePlans(createFakeSupabase(db).client, FRESH_WS, [{ reportId: REPORT, rtpCycleId: CYCLE, generated: true }]);
      return plans.get(REPORT);
    };
    expect((await review())?.publicReview?.actionItems).toEqual(["Review the packet for release."]);

    db.engagement_items = [{ id: "item-1", campaign_id: "campaign-1", category_id: null, status: "flagged", source_type: "public", latitude: null, longitude: null, moderation_notes: null, created_at: EARLIER, updated_at: EARLIER }];
    const plan = await review();
    expect(plan?.publicReview).toMatchObject({ tone: "warning", detail: "1 comment awaits staff review. 0 approved comments are ready for the packet." });
    expect(plan?.comments).toMatchObject({ pending: 0, flagged: 1 });
  });

  it("ignores a change to something this packet leaves out", async () => {
    makePacket(["cycle_overview"]);
    db.rtp_financial_assumptions = [];
    db.rtp_cycle_chapters[0].content_markdown = "New goals.";
    expect(await judge()).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });
  });

  it("ignores a role, campaign or inflation rate that a chapters-only packet did not print", async () => {
    const change = () => {
      db.project_rtp_cycle_links[0].portfolio_role = "illustrative";
      db.engagement_campaigns[0].title = "Second open house";
      db.rtp_cycles[0].annual_inflation_rate = 0.04;
    };
    makePacket(["chapter_digest", "comment_response"]);
    change();
    expect(await judge()).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });

    planDb();
    makePacket();
    change();
    expect((await judge()).drift.labels).toEqual(["Plan details", "Linked projects", "Engagement campaigns"]);
  });

  it("reports an award invoiced and paid since, though nothing is outstanding on either date", async () => {
    const profile = { project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER };
    const award = { id: "award-1", project_id: FRESH_P1, awarded_amount: 200000, match_amount: 0, risk_flag: "none", obligation_due_at: null, updated_at: EARLIER, created_at: EARLIER };
    db.project_funding_profiles = [{ id: "profile-1", ...profile }];
    db.funding_awards = [award];
    source.rtpFundingSnapshot = buildPortfolioFundingSnapshot({ projects: [{ profile, awards: [award], opportunities: [], invoices: [] }], capturedAt: EARLIER });
    expect(await judge()).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });

    db.billing_invoice_records = [{ id: "invoice-1", project_id: FRESH_P1, funding_award_id: "award-1", status: "paid", amount: 200000, retention_percent: 0, retention_amount: 0, net_amount: 200000, due_date: null, invoice_date: "2026-04-02", created_at: LATER }];
    const packet = await judge();
    expect(packet.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(packet.changes).toEqual([
      { label: "Project funding", status: "updated", detail: "Reimbursement paid: $0 to $200,000. Awarded and not invoiced: $200,000 to $0." },
    ]);
  });

  it("stays current when an older packet saved a total with a floating-point remainder", async () => {
    const parts = [87436.59, 16882.96, 1528.75, 0.7];
    const remainder = parts.reduce((sum, part) => sum + part, 0);
    expect(remainder).not.toBe(105849);
    expect(sumAssessedFunding(parts)).toBe(105849);

    const award = { id: "award-1", project_id: FRESH_P1, awarded_amount: 105849, match_amount: 0, risk_flag: "none", obligation_due_at: null, updated_at: EARLIER, created_at: EARLIER };
    db.funding_awards = [award];
    const saved = buildPortfolioFundingSnapshot({ projects: [{ profile: null, awards: [award], opportunities: [], invoices: [] }], capturedAt: EARLIER });
    source.rtpFundingSnapshot = { ...saved, committedFundingAmount: remainder };
    expect(await judge()).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });

    source.rtpFundingSnapshot = { ...saved, committedFundingAmount: 105848.99 };
    expect((await judge()).changes).toEqual([
      { label: "Project funding", status: "updated", detail: "Awarded: $105,848.99 to $105,849." },
    ]);
  });

  it.each([
    ["rtp_cycle_chapters", "the chapters of this RTP cycle"],
    ["rtp_financial_assumptions", "the financial lines of this RTP cycle"],
    ["report_sections", "this report's sections"],
  ])("does not call the packet current when %s could not be read", async (table, label) => {
    const packet = await judge({ [table]: "permission denied" });
    expect(packet.label).toBe("Source evidence unassessed");
    expect(packet.failures).toEqual([label]);
    expect(packet.changes).toEqual([]);
  });
});

describe("a packet made before plan records were kept", () => {
  beforeEach(() => {
    planDb();
    Object.assign(source, {
      chapterCount: 2, linkedProjectCount: 1, enabledSectionKeys: [...DEFAULT_RTP_EXPORT_SECTION_KEYS],
      readiness: { label: "Foundation ready" }, workflow: { label: "Ready for build-out" },
    });
    Object.assign(db.rtp_cycles[0], { public_review_open_at: "2027-01-01T08:00:00Z", public_review_close_at: "2027-02-01T08:00:00Z" });
  });

  it("does not take a renamed label for a change, and says how it was compared", async () => {
    const packet = await judge();
    expect(packet).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });
    expect(packet.detail).toBe("No change found. This older packet is compared by its saved counts and by date. A removed cost line would not show.");
  });

  it("still reports a readiness verdict that did change", async () => {
    db.rtp_cycles[0].geography_label = null;
    expect((await judge()).changes.map((item) => item.detail)).toContain("Generated as Setup complete. Current source is In progress.");
  });

  it("goes by the date each record was saved, and says so", async () => {
    db.rtp_cycle_chapters[1].updated_at = LATER;
    db.rtp_financial_assumptions[0].updated_at = LATER;
    const packet = await judge();
    expect(packet.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(packet.changes).toEqual([
      { label: "Adoption package", status: "updated", detail: "Saved after this packet was made. Compared by date." },
      { label: "Financial lines", status: "updated", detail: "Saved after this packet was made. Compared by date. Local sales tax." },
    ]);
  });
});
