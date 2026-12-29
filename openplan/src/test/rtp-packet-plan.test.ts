import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sumAssessedFunding } from "@/lib/grants/award-handoff";
import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { loadReportPacketFreshness } from "@/lib/reports/packet-freshness-loader";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { buildRtpCycleExportInput, packetPlanRecord, renderRtpExportDocumentHtml } from "@/lib/rtp/export-input";
import { DEFAULT_RTP_EXPORT_SECTION_KEYS } from "@/lib/rtp/export";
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
  db.workspaces = [{ id: FRESH_WS, time_zone: "America/Los_Angeles" }];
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

async function renderPacket(sectionKeys: string[], index = 0) {
  const built = await buildRtpCycleExportInput({
    supabase: createFakeSupabase(db).client as never, audit: { warn: vi.fn() }, cycle: db.rtp_cycles[index] as never,
    reportId: REPORT, modelingCountyRunId: db.reports[0].modeling_county_run_id as string | undefined,
    packetRecords: { examined: true, generatedCount: 1, recordCount: 1 },
    presentation: { documentTitle: String(db.reports[0].title), composition: { kind: "report_sections", sectionKeys } },
  });
  if (!built.ok) throw new Error(JSON.stringify(built.refusal));
  return { html: renderRtpExportDocumentHtml(built.document, EARLIER), record: packetPlanRecord(built.document, false) };
}

let html: string;
async function makePacket(sectionKeys: string[] = [...DEFAULT_RTP_EXPORT_SECTION_KEYS]) {
  db.report_sections = db.report_sections.map((section) => ({
    ...section, enabled: sectionKeys.includes(String(section.section_key)), sort_order: sectionKeys.indexOf(String(section.section_key)),
  }));
  const rendered = await renderPacket(sectionKeys);
  html = rendered.html;
  Object.assign(source, { enabledSectionKeys: sectionKeys, planRecord: rendered.record });
}

async function judge(failures: Record<string, string> = {}) {
  const fake = createFakeSupabase(db, failures);
  const load = await loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
  const entry = load.entries[0];
  return {
    label: entry.freshness.label, detail: entry.freshness.detail, drift: entry.evaluation.sourceReviewDriftSummary,
    changes: entry.evaluation.planComparison?.changedLabels ?? [], failures: load.failures.map((failure) => failure.label),
    queries: fake.queries, selects: fake.selects,
  };
}

async function compareHtml(differs: boolean) {
  const keys = db.report_sections.filter((s) => s.enabled).sort((a, b) => Number(a.sort_order) - Number(b.sort_order)).map((s) => String(s.section_key));
  const live = await renderPacket(keys);
  expect(live.html !== html).toBe(differs);
  const result = await judge();
  expect(result.label, result.detail).toBe(differs ? PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED : PACKET_FRESHNESS_LABELS.CURRENT);
  return result;
}

describe("the packet and the rendered facts agree", () => {
  beforeEach(async () => { planDb(); await makePacket(); });

  it("is current after generation and when a later save leaves the printed facts intact", async () => {
    expect((await compareHtml(false)).drift.totalCount).toBe(0);
    db.rtp_cycle_chapters.forEach((c) => { c.updated_at = LATER; c.summary = "  "; });
    db.rtp_financial_assumptions[1].amount = "8000000.250";
    db.rtp_cycles[0].public_review_open_at = null;
    await compareHtml(false);
  });

  it("names the chapter and the removed line, reading text just for the changed revision", async () => {
    Object.assign(db.rtp_cycle_chapters[1], { content_markdown: "A new resolution.", updated_at: LATER });
    db.rtp_financial_assumptions.pop();
    const packet = await compareHtml(true);
    expect(packet.drift.labels).toEqual(["Chapters", "Financial lines and totals"]);
    expect(packet.queries.filter((q) => q.table === "rtp_cycle_chapters").at(-1)?.ops).toContainEqual({ verb: "in", args: ["id", ["ch-7"]] });
    const { entries } = await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
    expect(entries[0].evaluation.planComparison?.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ detail: "Changed: Adoption package." }), expect.objectContaining({ detail: "Removed: Debt service." }),
    ]));
  });

  it.each([
    ["a cent", () => { db.rtp_financial_assumptions[1].amount = 8000000.26; }],
    ["a project role", () => { db.project_rtp_cycle_links[0].portfolio_role = "illustrative"; }],
    ["a removed project", () => { db.project_rtp_cycle_links = []; }],
    ["a renamed project", () => { db.projects[0].name = "Revised title"; }],
    ["the adoption target", () => { db.rtp_cycles[0].adoption_target_date = "2027-07-01"; }],
    ["the appendix date", () => { db.rtp_cycles[0].updated_at = LATER; }],
    ["a pending comment", () => { db.engagement_items = [{ id: "item", campaign_id: "campaign-1", status: "pending" }]; }],
    ["a changed section order", () => { db.report_sections[0].sort_order = 20; }],
    ["a changed chapter order", () => { db.rtp_cycle_chapters[0].sort_order = 90; }],
  ] as const)("recognizes %s", async (_name, change) => { change(); await compareHtml(true); });

  it("compares the printed period order and ignores a financial-only project rename", async () => {
    db.rtp_horizon_bands.push({ ...db.rtp_horizon_bands[0], id: "band-2", label: "Later", sort_order: 2, start_year: 2036, end_year: 2050 });
    await makePacket(["financial_element"]);
    db.rtp_horizon_bands[0].sort_order = 3;
    await compareHtml(true);
    await makePacket(["financial_element"]);
    db.projects[0].name = "Unprinted";
    await compareHtml(false);
  });

  it("compares the priority framework only when its citation is printed", async () => {
    db.project_rtp_cycle_links[0].priority_scores = { safety: 4, vmt_reduction: 5 };
    await makePacket(["portfolio_posture"]);
    Object.assign(db.workspaces[0], { home_geography_source: "manual", home_country_code: "US", home_subdivision_code: "CA" });
    await compareHtml(true);
  });

  it("compares unpriced pursuits with identical dollar totals", async () => {
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0 }];
    const pursuit = { project_id: FRESH_P1, expected_award_amount: null, decision_state: "pursue", opportunity_status: "open" };
    db.funding_opportunities = [{ id: "one", ...pursuit }];
    await makePacket(["portfolio_posture"]);
    db.funding_opportunities.push({ id: "two", ...pursuit });
    await compareHtml(true);
  });

  it("uses the rendered review clock rather than a spelling of the instant", async () => {
    Object.assign(db.rtp_cycles[0], { public_review_open_at: "2026-10-10T21:00:00Z", public_review_close_at: "2026-10-12T21:00:00Z" });
    await makePacket(["cycle_overview"]);
    db.rtp_cycles[0].public_review_open_at = "2026-10-10T17:00:00-04:00";
    await compareHtml(false);
    db.workspaces[0].time_zone = "America/New_York";
    await compareHtml(true);
  });

  it("uses the chosen compliance chapter and the combined front-page count", async () => {
    await makePacket(["adoption_readiness"]);
    db.rtp_cycle_chapters[0].status = "ready_for_review";
    await compareHtml(false);
    db.rtp_cycle_chapters[0].section_type = "compliance";
    await compareHtml(true);
  });

  it("does not read or compare disabled sections or raw sort numbers", async () => {
    await makePacket(["chapter_digest"]);
    db.rtp_cycle_chapters[0].sort_order = 11;
    db.project_rtp_cycle_links[0].portfolio_role = "illustrative";
    db.engagement_campaigns[0].title = "Second open house";
    db.rtp_cycles[0].annual_inflation_rate = 0.04;
    db.rtp_financial_assumptions = [];
    const packet = await compareHtml(false);
    expect(Object.keys(packet.selects).sort()).toEqual(["engagement_campaigns", "project_rtp_cycle_links", "report_sections", "reports", "rtp_cycle_chapters"]);
    await makePacket(["cycle_overview"]);
    Object.assign(db.rtp_cycle_chapters[0], { content_markdown: "Hidden.", updated_at: LATER });
    await compareHtml(false);
  });

  it("ignores the unused project summary and detects a changed priority reason", async () => {
    db.project_rtp_cycle_links[0].priority_rationale = "Important for access";
    await makePacket(["portfolio_posture"]);
    db.projects[0].summary = "Unprinted";
    await compareHtml(false);
    db.project_rtp_cycle_links[0].priority_rationale = "Important for safety";
    await compareHtml(true);
  });

  it("compares published responses and withholds a verdict on unread public text", async () => {
    db.engagement_items = [
      { id: "a", campaign_id: "campaign-1", status: "approved", source_type: "public", updated_at: EARLIER, body: "Crossing" },
      { id: "b", campaign_id: "campaign-1", status: "approved", source_type: "internal", updated_at: EARLIER, body: "Private" },
    ];
    await makePacket(["comment_response"]);
    expect(html).toContain("Crossing");
    expect(html).not.toContain("Private");
    await compareHtml(false);
    db.engagement_items[1].updated_at = LATER;
    Object.assign(db.engagement_items[1], { source_type: "public", metadata_json: { private_note: true } });
    await compareHtml(false);
    db.engagement_closeloop_entries = [{ id: "reply", campaign_id: "campaign-1", status: "published", source_item_ids: ["a"], we_did: "Added a crossing." }];
    await compareHtml(true);
    await makePacket(["comment_response"]);
    db.engagement_closeloop_entries[0].we_did = "Deferred it.";
    await compareHtml(true);
    db.engagement_closeloop_entries = [];
    await compareHtml(true);
    await makePacket(["comment_response"]);
    Object.assign(db.engagement_items[0], { body: "Lighting", updated_at: LATER });
    expect((await renderPacket(["comment_response"])).html).not.toBe(html);
    expect((await judge()).detail).toContain("Public comment text");
    expect((await judge()).label).toBe("Source evidence unassessed");
  });

  it("does not ask for the public comment text when the document excludes that section", async () => {
    await makePacket(["cycle_overview"]);
    const fake = createFakeSupabase(db, { engagement_closeloop_entries: "offline", rtp_extraction_candidates: "offline" });
    const result = await buildRtpCycleExportInput({
      supabase: fake.client as never, audit: { warn: vi.fn() }, cycle: db.rtp_cycles[0] as never, reportId: REPORT,
      packetRecords: { examined: true, generatedCount: 1, recordCount: 1 },
      presentation: { documentTitle: "Overview", composition: { kind: "report_sections", sectionKeys: ["cycle_overview"] } },
    });
    expect(result.ok).toBe(true);
    expect(fake.queries.map((q) => q.table)).not.toContain("engagement_closeloop_entries");
    expect(fake.queries.map((q) => q.table)).not.toContain("rtp_extraction_candidates");
    expect(fake.selects.engagement_items).not.toContain("body");
  });

  it("does not turn a failed response or funding read into a change", async () => {
    for (const table of ["engagement_closeloop_entries", "engagement_items", "funding_awards", "rtp_extraction_candidates"]) {
      expect(await judge({ [table]: "offline" })).toMatchObject({ label: "Source evidence unassessed", changes: [] });
    }
  });

  it("compares a changed source page even when costs do not move", async () => {
    db.rtp_extraction_candidates = [{ id: "candidate", rtp_cycle_id: CYCLE, status: "accepted", target_kind: "financial_assumption",
      accepted_row_id: "line-1", run_id: "reading", proposed_json: {}, source_page: 3, source_quote: "Sales tax" }];
    db.rtp_extraction_runs = [{ id: "reading", kb_document_id: "doc" }];
    db.kb_documents = [{ id: "doc", title: "Budget" }];
    await makePacket(["financial_element"]);
    db.rtp_extraction_candidates[0].source_page = 4;
    await compareHtml(true);
  });

  it("compares the named run, and refuses unread evidence", async () => {
    db.reports[0].modeling_county_run_id = "run";
    db.county_runs = [{ id: "run", workspace_id: FRESH_WS, run_name: "Traffic", stage: "assignment", updated_at: EARLIER }];
    await makePacket(["cycle_overview"]);
    await compareHtml(false);
    db.modeling_source_manifests = Array.from({ length: 1001 }, (_, i) => ({
      id: "src" + String(i).padStart(5, "0"), county_run_id: "run", source_label: "Source " + i,
    }));
    await makePacket(["cycle_overview"]);
    expect(html).toContain("Source 1000");
    db.modeling_source_manifests[1000].source_label = "Updated data";
    await compareHtml(true);
    await makePacket(["cycle_overview"]);
    db.modeling_validation_results = [{ id: "v1", county_run_id: "run", track: "assignment", metric_label: "Volume", detail: "Missing count", status: "warn" }];
    await compareHtml(true);
    await makePacket(["cycle_overview"]);
    db.county_runs[0].run_name = "Revised";
    await compareHtml(true);
    expect((await judge({ county_runs: "offline" })).label).toBe("Source evidence unassessed");
  });

  it("reports an award invoiced and paid since, though nothing is outstanding on either date", async () => {
    const profile = { project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER };
    const award = { id: "award-1", project_id: FRESH_P1, awarded_amount: 200000, match_amount: 0, risk_flag: "none", obligation_due_at: null, updated_at: EARLIER, created_at: EARLIER };
    db.project_funding_profiles = [{ id: "profile-1", ...profile }];
    db.funding_awards = [award];
    await makePacket(["portfolio_posture"]);
    await compareHtml(false);

    db.billing_invoice_records = [{ id: "invoice-1", project_id: FRESH_P1, funding_award_id: "award-1", status: "paid", amount: 200000, retention_percent: 0, retention_amount: 0, net_amount: 200000, due_date: null, invoice_date: "2026-04-02", created_at: LATER }];
    expect((await compareHtml(true)).changes).toContain("Project priorities and funding");
    Object.assign(db.billing_invoice_records[0], { amount: 100, net_amount: 100 });
    await makePacket(["portfolio_posture"]);
    Object.assign(db.billing_invoice_records[0], { amount: 101, net_amount: 101 });
    await compareHtml(false);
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
    expect(packet).toMatchObject({ label: "Source evidence unassessed", changes: [] });
    expect(packet.detail).toContain("saved counts and by date");
  });

  it("still reports a readiness verdict that did change", async () => {
    db.rtp_cycles[0].geography_label = null;
    expect((await judge()).changes).toContain("Readiness");
  });

  it("goes by the date each record was saved, and says so", async () => {
    db.rtp_cycle_chapters[1].updated_at = LATER;
    db.rtp_financial_assumptions[0].updated_at = LATER;
    const packet = await judge();
    expect(packet.label).toBe("Source evidence unassessed");
    expect(packet.detail).toContain("Adoption package");
    expect(packet.detail).toContain("Local sales tax");
  });

  it("checks project as well as link times and respects old section choices", async () => {
    source.enabledSectionKeys = ["project_lists"];
    db.report_sections = db.report_sections.filter((s) => s.section_key === "project_lists");
    db.projects[0].updated_at = LATER;
    db.rtp_financial_assumptions[0].updated_at = LATER;
    const result = await judge();
    expect(result.detail).toContain("Projects saved later");
    expect(result.detail).not.toContain("Financial lines");
    expect(result.changes).toEqual([]);
    db.projects[0].updated_at = EARLIER;
    db.project_rtp_cycle_links[0].updated_at = LATER;
    expect((await judge()).detail).toContain("Projects saved later");
    source.engagementPendingCommentCount = 31;
    expect((await judge()).changes).toEqual([]);
  });

  it("uses the combined cover count for an older file without a chapter digest", async () => {
    Object.assign(source, { enabledSectionKeys: ["cycle_overview"], chapterCompleteCount: 1, chapterReadyForReviewCount: 0 });
    db.report_sections = db.report_sections.filter((s) => s.section_key === "cycle_overview");
    db.rtp_cycle_chapters[0].status = "ready_for_review";
    expect((await judge()).changes).toEqual([]);
    db.rtp_cycle_chapters[0].status = "in_progress";
    expect((await judge()).changes).toEqual(["Chapters complete or ready"]);
    delete source.chapterCompleteCount;
    expect((await judge()).changes).toEqual([]);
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
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });

    source.rtpFundingSnapshot = { ...saved, committedFundingAmount: 105848.99 };
    const { entries } = await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
    expect(entries[0].evaluation.planComparison?.items.filter((item) => item.status !== "unchanged")).toEqual([
      { label: "Project funding", status: "updated", detail: "Awarded: $105,848.99 to $105,849." },
    ]);
  });

  it("does not manufacture drift from partial history or malformed saved rows", async () => {
    delete source.enabledSectionKeys;
    source.rtpFundingSnapshot = { label: "unknown" };
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });
    source.planRecord = { schema: "openplan.rtp-packet-plan.v2", groups: { header: null } };
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });
  });
});

it("checks thirty packets on six plans in at most twelve added requests without rereading text", async () => {
  planDb();
  db.rtp_cycle_chapters = Array.from({ length: 12 }, (_, i) => ({ ...db.rtp_cycle_chapters[0], id: "ch-" + i, sort_order: i }));
  db.engagement_items = Array.from({ length: 500 }, (_, i) => ({
    id: "item-" + i, campaign_id: "campaign-1", status: "pending", created_at: EARLIER, updated_at: EARLIER,
  }));
  db.project_funding_profiles = [{ id: "profile", project_id: FRESH_P1, funding_need_amount: 200000 }];
  db.funding_awards = [{ id: "award", project_id: FRESH_P1, awarded_amount: 200000 }];
  db.funding_opportunities = [{ id: "call", project_id: FRESH_P1, expected_award_amount: 1000 }];
  db.billing_invoice_records = [{ id: "invoice", project_id: FRESH_P1, funding_award_id: "award", amount: 100, status: "paid" }];
  await makePacket();
  const plans = Array.from({ length: 6 }, (_, i) => CYCLE + i);
  const report = db.reports[0];
  const artifact = db.report_artifacts.find((row) => row.report_id === report.id)!;
  db.reports = Array.from({ length: 30 }, (_, i) => ({ ...report, id: "report-" + i, rtp_cycle_id: plans[i % 6] }));
  db.report_sections = db.reports.flatMap((row, i) => db.report_sections.map((section) => ({
    ...section, id: section.id + "-" + i, report_id: row.id,
  })));
  db.rtp_cycles = plans.map((id) => ({ ...db.rtp_cycles[0], id }));
  for (const table of ["rtp_cycle_chapters", "project_rtp_cycle_links", "engagement_campaigns", "rtp_horizon_bands", "rtp_financial_assumptions"]) {
    db[table] = plans.flatMap((id, i) => db[table].map((row) => ({
      ...row, id: row.id + "-" + i, rtp_cycle_id: id, horizon_band_id: "band-1-" + i,
    })));
  }
  db.engagement_items.forEach((row, i) => { row.campaign_id = "campaign-1-" + i % 6; });
  const copies = await Promise.all(plans.map((_, i) => renderPacket([...DEFAULT_RTP_EXPORT_SECTION_KEYS], i)));
  db.report_artifacts = db.reports.map((row, i) => ({
    ...artifact, id: "file-" + i, report_id: row.id, metadata_json: {
      ...(artifact.metadata_json as object), sourceContext: { ...source, rtpCycleId: row.rtp_cycle_id, planRecord: copies[i % 6].record },
    },
  }));
  const fake = createFakeSupabase(db);
  const result = await loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS });
  expect(result.entries).toHaveLength(30);
  expect(result.failures).toEqual([]);
  const extra = fake.queries.filter((q) => q.table !== "reports");
  expect(extra.length).toBe(12);
  expect([...new Set(result.entries.map((entry) => entry.freshness.label))]).toEqual(["Packet current"]);
  expect(fake.selects.engagement_items).not.toContain("body");
  expect(fake.selects.engagement_items).not.toMatch(/, metadata_json(,|$)/);
  expect(fake.selects.rtp_cycle_chapters).not.toContain("content_markdown");
});

it("adds no reads when the workspace has no regional reports", async () => {
  const fake = createFakeSupabase({ reports: [] });
  const packet = await loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS });
  expect(packet.failures).toEqual([]);
  expect(fake.queries.map((q) => q.table)).toEqual(["reports"]);
});
