import { openAward } from "./helpers/funding-rows";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sumAssessedFunding } from "@/lib/grants/award-handoff";
import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { createPacketReader } from "@/lib/assistant/packet-reader";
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

const legacyInvoice = { currency_code: null, award_handoff_revision_id: null, handoff_applicable_revision_id: null, request_receipt_history: [] };
const openCall = { closes_at: null, created_at: EARLIER, updated_at: EARLIER, has_source_backed_issuance: false,
  decision_state: "pursue", opportunity_status: "open" };

/** One award, invoiced and paid to its full amount. */
function paidAward() {
  db.funding_awards = [{ ...openAward, id: "award-1", project_id: FRESH_P1, awarded_amount: 100, match_posture: "not_required", match_amount: 0, risk_flag: "none", spending_status: "active", updated_at: EARLIER, created_at: EARLIER }];
  db.billing_invoice_records = [{ ...legacyInvoice, id: "invoice-1", project_id: FRESH_P1, funding_award_id: "award-1", status: "paid", amount: 100, retention_percent: 0, retention_amount: 0, net_amount: 100, due_date: null, invoice_date: "2026-04-02", created_at: EARLIER }];
}
const CLOSED = { spending_status: "fully_spent", closure_basis: "earned_coverage", closure_released_amount: 0, closed_at: LATER, updated_at: LATER };

async function renderPacket(sectionKeys: string[], index = 0, client: unknown = createFakeSupabase(db).client) {
  const built = await buildRtpCycleExportInput({
    supabase: client as never, audit: { warn: vi.fn() }, cycle: db.rtp_cycles[index] as never,
    reportId: REPORT, modelingCountyRunId: db.reports[0].modeling_county_run_id as string | undefined,
    packetRecords: { examined: true, generatedCount: 1, recordCount: 1 },
    presentation: { documentTitle: String(db.reports[0].title), composition: { kind: "report_sections", sectionKeys } },
  });
  if (!built.ok) throw new Error(JSON.stringify(built.refusal));
  return { html: renderRtpExportDocumentHtml(built.document, EARLIER), record: packetPlanRecord(built.document, false),
    money: built.context.portfolioFundingSnapshot, scans: built.context.fundingProfileScans };
}

function withTransport(table: string, reply: (request: Request) => Response) {
  const { client } = createFakeSupabase(db);
  const transport = createClient("https://fixture.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => reply(new Request(input, init)) },
  });
  return {
    from(name: string): unknown {
      if (name === table) return transport.from(name);
      return client.from(name);
    },
  };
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

async function judge(failures: Record<string, string> = {}, read = loadReportPacketFreshness, client?: unknown) {
  const fake = createFakeSupabase(db, failures);
  const load = await read(client ?? fake.client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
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

  it("checks yearly results against the file and ignores a private note", async () => {
    db.rtp_measure_results = [{
      ...ofPlan, id: "first", workspace_id: FRESH_WS, measure_id: "m", label: "Time", in_document: true, own_plan: true,
      yr: 2022, value: "0", unit: "minutes", source: "Annual count", target_value: "1", difference: "-1",
    }];
    await compareHtml(true);
    await makePacket(["financial_element"]);
    db.rtp_measure_results[0].note = "Private";
    await compareHtml(false);
    db.rtp_measure_results.push({ ...db.rtp_measure_results[0], id: "second", corrects: "first", value: "0.0001", difference: "-0.9999" });
    await compareHtml(true);
    const unread = await judge({ rtp_measure_results: "unavailable" });
    expect(unread.failures).toContain("the performance results of this RTP cycle");
    expect(unread.detail).toContain("Could not check: Financial lines, totals and performance results");
  });

  it("refuses export and marks comparison incomplete when a measure moves between pages", async () => {
    db.rtp_measure_results = Array.from({ length: 501 }, (_, i) => ({
      ...ofPlan, id: String(i), measure_id: "m-" + i, sort_order: i, workspace_id: FRESH_WS,
      in_document: true, yr: 2022, label: "Measure " + i, source: "Count", value: "1",
      own_plan: true, target_value: null, difference: null,
    }));
    const pages: number[] = [];
    const moving = () => {
      const rows = [...db.rtp_measure_results];
      const fake = createFakeSupabase(db, {}, (result, query) => {
        if (query.table !== "rtp_measure_results" || !query.range) return result;
        // Simulate the server sorting by the unselected sort_order column.
        const { from, to } = query.range;
        pages.push(from);
        const data = rows.slice(from, to + 1);
        if (from === 0) rows.unshift(rows.pop()!);
        return { ...result, data };
      });
      return fake.client;
    };
    const built = await buildRtpCycleExportInput({
      supabase: moving() as never, audit: { warn: vi.fn() }, cycle: db.rtp_cycles[0] as never,
      packetRecords: { examined: true, generatedCount: 1, recordCount: 1 },
      presentation: { documentTitle: "Plan", composition: { kind: "report_sections", sectionKeys: ["financial_element"] } },
    });
    expect.soft(built.ok).toBe(false);
    const unread = await judge({}, loadReportPacketFreshness, moving());
    expect(pages).toEqual([0, 500, 0, 500]);
    expect(unread.failures).toContain("the performance results of this RTP cycle");
    expect(unread.detail).toContain("Could not check: Financial lines, totals and performance results");
  });

  it("stays current on a site without the results view, where nobody can have entered a result", async () => {
    const packet = await judge({ rtp_measure_results: "Could not find the table 'public.rtp_measure_results' in the schema cache" });
    expect(packet).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, failures: [], changes: [] });
  });

  it("names the chapter and the removed line, reading text just for the changed revision", async () => {
    Object.assign(db.rtp_cycle_chapters[1], { content_markdown: "A new resolution.", updated_at: LATER });
    db.rtp_financial_assumptions.pop();
    const packet = await compareHtml(true);
    expect(packet.drift.labels).toEqual(["Chapters", "Financial lines, totals and performance results"]);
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
    ["a flagged comment", () => { db.engagement_items = [{ id: "item", campaign_id: "campaign-1", status: "flagged" }]; }],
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

  it("keeps a project priced after its spending year current when only the project lists print", async () => {
    db.rtp_horizon_bands[0].escalation_target_year = 2027;
    db.project_rtp_cycle_links[0].cost_basis_year = 2030;
    await makePacket(["project_lists"]);
    expect(html).toContain("not counted, because it is priced in 2030 dollars and spent in 2027");
    await compareHtml(false);
    db.rtp_horizon_bands[0].escalation_target_year = 2030;
    expect((await compareHtml(true)).changes).toEqual(["Project lists"]);
  });

  it("compares the priority framework only when its citation is printed", async () => {
    db.project_rtp_cycle_links[0].priority_scores = { safety: 4, vmt_reduction: 5 };
    await makePacket(["portfolio_posture"]);
    Object.assign(db.workspaces[0], { home_geography_source: "manual", home_country_code: "US", home_subdivision_code: "CA" });
    await compareHtml(true);
  });

  it("compares unpriced pursuits with identical dollar totals", async () => {
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER }];
    const pursuit = { project_id: FRESH_P1, expected_award_amount: null, ...openCall };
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

  it.each(["engagement_posture", "comment_response"])("counts a flagged comment as waiting for staff, and reads the campaign's own end date, with %s", async (section) => {
    Object.assign(db.rtp_cycles[0], { status: "public_review", public_review_open_at: EARLIER, public_review_close_at: LATER });
    db.engagement_campaigns[0].participation_ends_at = "2020-01-01T00:00:00Z";
    await makePacket([section]);
    const review = async () => (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] })).entries[0].livePlan;
    expect((await review())?.publicReview?.actionItems).toEqual(["Review the packet for release."]);

    db.engagement_items = [{ id: "item-1", campaign_id: "campaign-1", category_id: null, status: "flagged", created_at: EARLIER, updated_at: EARLIER }];
    const plan = await review();
    expect(plan?.publicReview).toMatchObject({ tone: "warning", detail: "1 comment awaits staff review. 0 approved comments are ready for the packet." });
    expect(plan?.comments).toMatchObject({ pending: 0, flagged: 1 });
  });

  it("checks moderation without fetching disabled section contents or comparing raw sort numbers", async () => {
    await makePacket(["chapter_digest"]);
    db.rtp_cycle_chapters[0].sort_order = 11;
    db.project_rtp_cycle_links[0].portfolio_role = "illustrative";
    db.engagement_campaigns[0].title = "Second open house";
    db.rtp_cycles[0].annual_inflation_rate = 0.04;
    db.rtp_financial_assumptions = [];
    const packet = await compareHtml(false);
    expect(Object.keys(packet.selects).sort()).toEqual(["engagement_campaigns", "engagement_items", "project_rtp_cycle_links", "report_sections", "reports", "rtp_cycle_chapters"]);
    expect(packet.selects.engagement_items).toContain("status");
    expect(packet.selects.engagement_items).not.toMatch(/\bbody\b|\btitle\b|, metadata_json(,|$)/);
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

  it("counts only sorted public comments on the packet page and in the file", async () => {
    Object.assign(db.rtp_cycles[0], { status: "public_review", public_review_open_at: EARLIER, public_review_close_at: LATER });
    const entry = { campaign_id: "campaign-1", category_id: "access", status: "approved", updated_at: EARLIER };
    db.engagement_items = [
      { ...entry, id: "note", source_type: "internal", body: "Staff only" },
      { ...entry, id: "private", source_type: "public", metadata_json: { private_note: true }, body: "Do not print" },
    ];
    const review = async () => (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] })).entries[0].livePlan;
    await makePacket(["engagement_posture", "comment_response"]);
    expect((await review())?.publicReview?.label).toBe("Public review active");
    expect(html).toContain("0 approved and sorted by topic");
    expect(html).toContain("Staff or private notes excluded: 2");
    db.engagement_items.push({ ...entry, id: "letter", source_type: "email", body: "Fix the crossing" });
    await makePacket(["engagement_posture", "comment_response"]);
    expect(html).toContain("1 approved and sorted by topic");
    expect(html).toContain("Fix the crossing");
    expect(html).not.toMatch(/Staff only|Do not print/);
    expect((await review())?.comments).toMatchObject({ approved: 1, ready: 1, held: 2 });
    await compareHtml(false);
  });

  it("compares published responses and the public text", async () => {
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
    expect((await compareHtml(true)).changes).toEqual(["Public comments and responses"]);
  });

  it("stays current after votes and translations, and says so when the changed comments cannot be read", async () => {
    db.engagement_items = ["a", "b", "note"].map((id) => ({
      id, campaign_id: "campaign-1", status: "approved", source_type: id === "note" ? "internal" : "public", updated_at: EARLIER, created_at: EARLIER, body: "Text " + id,
    }));
    await makePacket();
    const bodyReads = (packet: { queries: ReturnType<typeof createFakeSupabase>["queries"] }) =>
      packet.queries.filter((q) => q.table === "engagement_items" && q.ops.some((op) => op.verb === "in" && op.args[0] === "id"));
    expect(bodyReads(await compareHtml(false))).toEqual([]);

    Object.assign(db.engagement_items[0], { votes_count: 1, updated_at: LATER });
    const voted = await compareHtml(false);
    expect(bodyReads(voted).map((q) => q.ops.find((op) => op.verb === "in")?.args)).toEqual([["id", ["a", "b"]]]);
    expect(voted.label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);

    // The first read of the comments works. The read of their text fails, or finds a comment saved again since.
    const withBodiesFrom = (other: ReturnType<typeof createFakeSupabase>) => {
      const fake = createFakeSupabase(db).client as { from(table: string): { select(columns: string, options?: unknown): unknown } };
      return { from: (table: string) => ({ select: (columns: string, options?: unknown) =>
        (columns.endsWith("body") ? other.client as typeof fake : fake).from(table).select(columns, options) }) };
    };
    const savedAgain = { ...db, engagement_items: db.engagement_items.map((row) => ({ ...row, body: "Newer", updated_at: "2027-01-01T00:00:00Z" })) };
    for (const other of [createFakeSupabase(db, { engagement_items: "offline" }), createFakeSupabase(savedAgain)]) {
      const packet = await judge({}, undefined, withBodiesFrom(other));
      expect(packet).toMatchObject({ label: "Source evidence unassessed", detail: "Could not check: Public comment text.", changes: [] });
    }

    // One comment replaced by another: the counts and responses still match.
    db.engagement_items[1] = { ...db.engagement_items[1], id: "c", body: "Text c" };
    expect((await compareHtml(true)).changes).toEqual(["Public comments and responses"]);
  });

  it("does not blame the plan when a release rewords the packet, and still names a change it can prove", async () => {
    // A file from a release that worded a chapter status differently: every digest with that word is different.
    const made = source.planRecord as { words: string; groups: Record<string, { digest: string }>; chapters: Record<string, { digest: string }> };
    made.words = "a".repeat(64);
    made.groups.chapter_digest.digest = made.chapters["ch-1"].digest = "b".repeat(64);
    Object.assign(source, { chapterCount: 2 });
    const packet = await judge();
    expect(packet).toMatchObject({ label: "Source evidence unassessed", changes: [], failures: [] });
    expect(packet.detail).toBe("This file was made by a different version of OpenPlan, so only its saved counts were compared. Make a new file to check everything.");

    // The other version's chapter digests are not reused for a file made with today's words.
    const other = { ...db.reports[0], id: "r-second" };
    db.report_sections.push(...db.report_sections.map((row) => ({ ...row, id: row.id + "-second", report_id: "r-second" })));
    const { record } = await renderPacket([...DEFAULT_RTP_EXPORT_SECTION_KEYS]);
    const artifact = db.report_artifacts.find((row) => row.report_id === REPORT)!;
    db.reports.push(other);
    db.report_artifacts.push({ ...artifact, id: "second", report_id: "r-second", metadata_json: { ...(artifact.metadata_json as object), sourceContext: { ...source, planRecord: record } } });
    const both = await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT, "r-second"] });
    expect(Object.fromEntries(both.entries.map((entry) => [entry.reportId, entry.freshness.label])))
      .toEqual({ [REPORT]: "Source evidence unassessed", "r-second": PACKET_FRESHNESS_LABELS.CURRENT });

    db.rtp_cycle_chapters.pop();
    expect((await judge()).changes).toEqual(["Chapters in scope"]);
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

  it("requires a counted link array for both a current packet and generation", async () => {
    const keys = ["portfolio_posture"];
    const links = db.project_rtp_cycle_links;
    db.project_rtp_cycle_links = [];
    await makePacket(keys);
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    db.project_rtp_cycle_links = links;
    db.project_funding_profiles = [{ project_id: FRESH_P1, local_match_need_amount: 80000, funding_need_amount: null, updated_at: EARLIER }];
    db.funding_awards = [{ ...openAward, id: "a", project_id: FRESH_P1, awarded_amount: 200000, match_amount: 50000, match_posture: "secured" }];
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    for (const status of [200, 204, 404]) {
      const requests: Request[] = [];
      const client = withTransport("project_rtp_cycle_links", request => {
        requests.push(request);
        return new Response(null, { status });
      });
      expect(await judge({}, undefined, client)).toMatchObject({ label: "Source evidence unassessed",
        failures: ["the projects linked to this RTP cycle"] });
      await expect(renderPacket(keys, 0, client)).rejects.toThrow("Failed to load RTP packet source records");
      expect(requests.map(request => request.headers.get("Prefer"))).toEqual(["count=exact", "count=exact"]);
    }
    const unassigned = withTransport("project_rtp_cycle_links", () =>
      Response.json([{ id: "link", project_id: FRESH_P1 }], { headers: { "Content-Range": "0-0/1" } }));
    expect((await judge({}, undefined, unassigned)).label).toBe("Source evidence unassessed");
  });

  it("refuses to count the same project twice under different links on one plan", async () => {
    db.project_rtp_cycle_links.push({ ...db.project_rtp_cycle_links[0], id: "another-link" });
    await expect(renderPacket(["portfolio_posture"])).rejects.toThrow("Failed to load RTP packet source records");
  });

  it("requires one matching project per embedded link before totaling funding", async () => {
    const keys = ["portfolio_posture"];
    paidAward();
    await makePacket(keys);
    const project = { ...db.projects.find(row => row.id === FRESH_P1), project_funding_profiles: null };
    const linked = (projects: unknown, rtp_cycle_id = CYCLE) => withTransport("project_rtp_cycle_links", () =>
      Response.json([{ ...db.project_rtp_cycle_links[0], rtp_cycle_id, projects }], { headers: { "Content-Range": "0-0/1" } }));
    for (const value of [project, [project]]) {
      expect((await renderPacket(keys, 0, linked(value))).scans).toHaveLength(1);
      expect((await judge({}, undefined, linked(value))).label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    }
    await expect(renderPacket(keys, 0, linked(project, "other"))).rejects.toThrow("Failed to load RTP packet source records");
    for (const value of [null, [], [project, project], { ...project, id: "other" }]) {
      await expect(renderPacket(keys, 0, linked(value))).rejects.toThrow("Failed to load RTP packet source records");
      expect((await judge({}, undefined, linked(value))).failures).toEqual(["the projects linked to this RTP cycle"]);
    }
  });

  it.each(["billing_invoice_records", "funding_opportunities"])("requires complete, distinct %s for a portfolio", async table => {
    const keys = ["portfolio_posture"];
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: null, updated_at: EARLIER }];
    await makePacket(keys);
    source.rtpFundingProfileScans = (await renderPacket(keys)).scans;
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    const row = { id: "one", project_id: FRESH_P1, created_at: LATER, ...(table === "billing_invoice_records"
      ? { status: "paid", funding_award_id: null, amount: 175000, net_amount: 175000, retention_percent: 0,
          retention_amount: 0, due_date: null, invoice_date: null, currency_code: null, award_handoff_revision_id: null,
          handoff_applicable_revision_id: null, request_receipts: [] }
      : { expected_award_amount: 99000, decision_state: "pursue", opportunity_status: "open", closes_at: null,
          updated_at: LATER, has_source_backed_issuance: false }) };
    db[table] = [table === "billing_invoice_records" ? { ...row, request_receipt_history: [] } : row];
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    const invalid = table === "billing_invoice_records"
      ? [{ status: "pending" }, { amount: "1oo" }, { net_amount: null }, { retention_percent: 101 },
          { retention_amount: -1 }, { funding_award_id: "unknown" }, { request_receipts: [{}] }]
      : [{ decision_state: null }, { opportunity_status: "unknown" }, { expected_award_amount: "99000oops" },
          { expected_award_amount: -1 }, { has_source_backed_issuance: "false" }];
    const missing = Object.keys(row).map(key => [{ ...row, [key]: undefined }]);
    const saved = structuredClone(source);
    for (const fault of [200, 204, 404, [row, row], [{ ...row, project_id: "other" }],
      ...missing, ...invalid.map(change => [{ ...row, ...change }])]) {
      const requests: Request[] = [];
      const read = withTransport(table, request => {
        requests.push(request);
        return typeof fault === "number" ? new Response(null, { status: fault }) :
          Response.json(fault, { headers: { "Content-Range": `0-${fault.length - 1}/${fault.length}` } });
      });
      expect((await judge({}, undefined, read)).label).toBe("Source evidence unassessed");
      await expect(renderPacket(keys, 0, read)).rejects.toThrow("Failed to load RTP packet funding records");
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        const params = new URL(request.url).searchParams;
        expect(request.headers.get("Prefer")).toBe("count=exact");
        expect(params.get("select")?.split(",").map(field => field.split(":")[0])).toEqual(expect.arrayContaining(Object.keys(row)));
        expect(params.get("project_id")).toBe("in.(" + FRESH_P1 + ")");
      }
    }
    expect(source).toEqual(saved);
  });

  it("refuses repeated award pages before totaling match", async () => {
    const awards = [
      { ...openAward, id: "a", project_id: FRESH_P1, awarded_amount: 200000, match_amount: 50000, match_posture: "secured" },
      { ...openAward, id: "b", project_id: FRESH_P1, awarded_amount: 9000, match_amount: 7000, match_posture: "secured" },
    ];
    const offsets: number[] = [];
    const pages = (repeat: boolean) => withTransport("funding_awards", request => {
      const params = new URL(request.url).searchParams;
      expect(params.get("order")).toBe("id.asc");
      expect(params.get("select")).toContain("project_id,id,awarded_amount,match_amount,match_posture");
      const offset = Number(params.get("offset"));
      offsets.push(offset);
      return Response.json([awards[repeat ? 0 : offset]], {
        status: 206, headers: { "Content-Range": `${offset}-${offset}/2` },
      });
    });
    const keys = ["portfolio_posture"];
    const packet = await renderPacket(keys, 0, pages(false));
    expect(packet.html).toContain("$209,000");
    expect(packet.scans[0].match?.recordedMatchRequirement).toBe(57000);
    await expect(renderPacket(keys, 0, pages(true))).rejects.toThrow("Failed to load RTP packet funding records");
    expect(await judge({}, undefined, pages(true))).toMatchObject({
      label: "Source evidence unassessed", failures: ["the funding awards on the projects in this RTP cycle"],
    });
    expect(offsets).toEqual([0, 1, 0, 1, 0, 1]);
  });

  it("keeps a packet current for a verified unassigned opportunity and refuses lost evidence", async () => {
    const keys = ["portfolio_posture"];
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 300000, local_match_need_amount: null, updated_at: EARLIER }];
    db.funding_awards = [{ ...openAward, id: "award", project_id: FRESH_P1, workspace_id: FRESH_WS,
      awarded_amount: 200000, match_posture: "not_required", match_amount: 0 }];
    await makePacket(keys);
    source.rtpFundingProfileScans = (await renderPacket(keys)).scans;
    const saved = structuredClone(source);
    db.funding_awards[0].funding_opportunity_id = "call";
    db.funding_opportunities = [{ ...openCall, id: "call", workspace_id: FRESH_WS, project_id: null, expected_award_amount: 100000 }];
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    expect((await renderPacket(keys)).money).toMatchObject({
      committedFundingAmount: 200000, likelyFundingAmount: 0, unfundedAfterLikelyAmount: 100000,
    });
    db.funding_opportunities[0].project_id = "other";
    expect((await judge()).label).toBe("Source evidence unassessed");
    await expect(renderPacket(keys)).rejects.toThrow("Failed to load RTP packet funding records");
    expect(source).toEqual(saved);
  });

  it("keeps missing profile fields and opportunity links distinct from selected nulls", async () => {
    const keys = ["portfolio_posture"];
    paidAward();
    const profile = { project_id: FRESH_P1, local_match_need_amount: null, funding_need_amount: 300000, updated_at: EARLIER };
    db.project_funding_profiles = [profile];
    db.funding_opportunities = [{ id: "call", project_id: FRESH_P1, expected_award_amount: 100000, ...openCall }];
    Object.assign(db.funding_awards[0], { awarded_amount: 200000, match_amount: 50000, match_posture: "secured" });
    db.billing_invoice_records[0].invoice_date = "2026-10-24";
    await makePacket(keys);
    source.rtpFundingProfileScans = (await renderPacket(keys)).scans;
    const saved = structuredClone(source);
    const control = await judge();
    expect(control.label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    expect(control.selects.project_rtp_cycle_links).toContain("project_funding_profiles(project_id, funding_need_amount, local_match_need_amount, updated_at)");
    expect(control.selects.funding_awards).toContain("funding_opportunity_id");
    const response = (row: object) => Response.json([row], { headers: { "Content-Range": "0-0/1" } });
    const joined = (value: unknown) => withTransport("project_rtp_cycle_links", () => response({
      ...db.project_rtp_cycle_links[0], projects: { ...db.projects.find(p => p.id === FRESH_P1), project_funding_profiles: value },
    }));
    for (const change of [{ local_match_need_amount: undefined }, { funding_need_amount: undefined },
      { updated_at: undefined }, { local_match_need_amount: "85oops" }, { funding_need_amount: -1 }, { updated_at: "bad" }]) {
      const row = { ...profile, ...change };
      expect.soft((await judge({}, undefined, joined(row))).label).toBe("Source evidence unassessed");
      await expect.soft(renderPacket(keys, 0, withTransport("project_funding_profiles", () => response(row))))
        .rejects.toThrow("Failed to load RTP packet funding records");
    }
    expect((await judge({}, undefined, joined([null]))).label).toBe("Source evidence unassessed");
    db.funding_awards[0].funding_opportunity_id = "call";
    expect((await judge()).changes).toContain("Project priorities and funding");
    const missing = withTransport("funding_awards", () => response({ ...db.funding_awards[0], funding_opportunity_id: undefined }));
    expect((await judge({}, undefined, missing)).label).toBe("Source evidence unassessed");
    await expect(renderPacket(keys, 0, missing)).rejects.toThrow("Failed to load RTP packet funding records");
    expect(source).toEqual(saved);
  });

  it("refuses conflicting profiles both in a portfolio join and on a separate read", async () => {
    const keys = ["portfolio_posture"];
    const profile = { project_id: FRESH_P1, local_match_need_amount: 60000, funding_need_amount: null, updated_at: EARLIER };
    db.project_funding_profiles = [profile];
    await makePacket(keys);
    source.rtpFundingProfileScans = (await renderPacket(keys)).scans;
    db.project_funding_profiles.unshift({ ...profile, local_match_need_amount: 90000 });
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed",
      failures: ["the funding records of the linked projects"] });
    await expect(renderPacket(keys)).rejects.toThrow("Failed to load RTP packet funding records");
  });

  it.each([50000, 0])("compares a verified blank target with a new $%i target and its date", async target => {
    const keys = ["portfolio_posture"];
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: null, updated_at: EARLIER }];
    await makePacket(keys);
    const scans = (await renderPacket(keys)).scans;
    source.rtpFundingProfileScans = JSON.parse(JSON.stringify(scans));
    expect(await judge()).toMatchObject({ label: PACKET_FRESHNESS_LABELS.CURRENT, changes: [] });
    Object.assign(db.project_funding_profiles[0], { local_match_need_amount: target, updated_at: LATER });
    const result = await judge();
    expect(result.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(result.changes).toEqual(["Funding records", "Match requirements"]);
    expect(scans[0].match).toMatchObject({ localMatchNeedAmount: null, awardMatches: [], committedMatchAmount: 0 });
    // A scan from before blank targets were retained can only establish the later source date.
    source.rtpFundingProfileScans = [{ projectId: FRESH_P1, latestFundingSourceUpdatedAt: EARLIER }];
    const old = await judge();
    expect(old.changes).toEqual(["Funding records"]);
    expect(old.detail).toContain("Match requirements");
    db.project_funding_profiles[0].updated_at = EARLIER;
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });
  });

  it("keeps the frozen award minimum and an unavailable contribution baseline separate", async () => {
    const keys = ["portfolio_posture"];
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 50000, updated_at: EARLIER }];
    db.funding_awards = [50000, 0].map((match_amount, i) => ({ ...openAward, id: "award-" + i, project_id: FRESH_P1,
      match_amount, match_posture: "unfunded", awarded_amount: 100000, updated_at: EARLIER }));
    await makePacket(keys);
    const [scan] = (await renderPacket(keys)).scans;
    expect(scan.scan.lanes.find(row => row.id === "local_match")).toMatchObject({
      status: "blocked", amount: 50000, amountLimit: "At least",
    });
    source.rtpFundingProfileScans = [scan];
    expect((await judge()).changes).toEqual([]);
    source.rtpFundingProfileScans = [{ ...scan, match: { ...scan.match, committedMatchAmount: null,
      awardMatches: scan.match!.awardMatches!.map(row => ({ ...row, confirmed: null })) } }];
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });
    db.funding_awards[1].match_posture = "not_required";
    const changed = await judge();
    expect(changed.changes).toEqual(["Match requirements"]);
    expect(changed.detail).toContain("Could not check: Match contributions");
  });

  it("compares project targets and awards through the live reader when the ledger fails", async () => {
    const keys = ["portfolio_posture"];
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER }];
    await makePacket(keys);
    source.rtpFundingProfileScans = (await renderPacket(keys)).scans;
    db.project_funding_profiles[0].local_match_need_amount = null;
    expect((await judge()).changes).toContain("Match requirements");

    db.funding_awards = [{ ...openAward, id: "award-1", project_id: FRESH_P1, match_posture: "secured", match_amount: 50000,
      awarded_amount: 200000, updated_at: EARLIER }];
    await makePacket(keys);
    source.rtpFundingProfileScans = (await renderPacket(keys)).scans;
    const denied = { award_contributions: "denied" };
    const control = await judge(denied);
    expect(control.changes).not.toContain("Match requirements");
    expect(control.selects.funding_awards).toContain("match_amount, match_posture");
    expect(control.selects.award_contributions).toContain("amount::text, received_amount::text");
    expect(control.selects.project_rtp_cycle_links).toContain("local_match_need_amount");
    Object.assign(db.funding_awards[0], { match_amount: 80000, updated_at: LATER });
    const changed = await judge(denied);
    expect(changed.changes).toEqual(expect.arrayContaining(["Match requirements", "Funding records"]));
    expect(changed.changes).not.toContain("Match contributions");
    expect(changed.detail).toContain("Could not check: Match contributions");
    db.funding_awards[0].currency_code = "CAD";
    const incomparable = await judge();
    expect(incomparable.changes).not.toContain("Match requirements");
    expect(incomparable.detail).toContain("Match requirements");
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
    const award = { ...openAward, id: "award-1", project_id: FRESH_P1, awarded_amount: 200000, match_posture: "not_required", match_amount: 0, risk_flag: "none", obligation_due_at: null, updated_at: EARLIER, created_at: EARLIER };
    db.project_funding_profiles = [{ id: "profile-1", ...profile }];
    db.funding_awards = [award];
    await makePacket(["portfolio_posture"]);
    await compareHtml(false);

    db.billing_invoice_records = [{ ...legacyInvoice, id: "invoice-1", project_id: FRESH_P1, funding_award_id: "award-1", status: "paid", amount: 200000, retention_percent: 0, retention_amount: 0, net_amount: 200000, due_date: null, invoice_date: "2026-04-02", created_at: LATER }];
    expect((await compareHtml(true)).changes).toContain("Project priorities and funding");
    delete db.billing_invoice_records[0].status;
    expect((await judge()).label).toBe("Source evidence unassessed");
    await expect(renderPacket(["portfolio_posture"])).rejects.toThrow("Failed to load RTP packet funding records");
    Object.assign(db.billing_invoice_records[0], { status: "paid", amount: 100, net_amount: 100 });
    await makePacket(["portfolio_posture"]);
    Object.assign(db.billing_invoice_records[0], { amount: 101, net_amount: 101 });
    await compareHtml(false);
  });

  it("reports an award closed after it was paid in full, though no amount moved", async () => {
    paidAward();
    await makePacket(["portfolio_posture"]);
    expect(html).toContain("Reimbursement paid");
    await compareHtml(false);
    Object.assign(db.funding_awards[0], CLOSED);
    expect((await compareHtml(true)).changes).toEqual(["Project priorities and funding"]);
  });

  it("counts a move only among the printed sections", async () => {
    await makePacket(["cycle_overview", "financial_element"]);
    const order = (key: string, sort_order: number) => { db.report_sections.find((s) => s.section_key === key)!.sort_order = sort_order; };
    order("cycle_overview", 5);
    order("financial_element", 8);
    order("project_lists", 6);
    await compareHtml(false);
    order("project_lists", 9);
    await compareHtml(false);
    order("financial_element", 4);
    expect((await compareHtml(true)).changes).toEqual(["Sections"]);
  });

  it("keeps the whole plan for a report with no saved choice, and tells it from every section turned off", async () => {
    const rows = db.report_sections;
    db.report_sections = [];
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    db.report_sections = rows.map((row) => ({ ...row, enabled: false }));
    expect((await judge()).changes).toEqual(["Sections"]);
    // A file made with every section off, before that was refused, printed them all.
    source.enabledSectionKeys = [];
    expect((await judge()).changes).toEqual(["Sections"]);
    db.report_sections = rows;
    expect((await judge()).label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
  });

  it("starts the plan reads without waiting for the crash evidence, and reports both failures", async () => {
    Object.assign(db.reports.find((row) => row.id === REPORT)!, { project_id: FRESH_P1 });
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const fake = createFakeSupabase(db, { rtp_cycle_chapters: "offline", safety_crash_ingests: "offline" }, ((result, query) =>
      query.table === "safety_crash_ingests" ? held.then(() => result) : result) as Parameters<typeof createFakeSupabase>[2]);
    const load = loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
    const tables = () => fake.queries.map((query) => query.table);
    await vi.waitFor(() => expect(tables()).toContain("safety_crash_ingests"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const startedMeanwhile = tables().includes("rtp_cycle_chapters");
    release();
    expect((await load).failures.map((failure) => failure.label))
      .toEqual(["project crash evidence used for packet freshness", "the chapters of this RTP cycle"]);
    expect(startedMeanwhile).toBe(true);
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
    expect(packet.detail).toBe("This file was made by a different version of OpenPlan, so only its saved counts were compared. Make a new file to check everything.");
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
    expect(packet.detail).toContain("Saved since: Chapters (Adoption package) and Financial lines (Local sales tax).");
    expect(packet.detail).not.toContain("Could not check");
  });

  it("checks project as well as link times and respects old section choices", async () => {
    source.enabledSectionKeys = ["project_lists"];
    db.report_sections = db.report_sections.filter((s) => s.section_key === "project_lists");
    db.projects[0].updated_at = LATER;
    db.rtp_financial_assumptions[0].updated_at = LATER;
    const result = await judge();
    expect(result.detail).toContain("Saved since: Projects (");
    expect(result.detail).not.toContain("Financial lines");
    expect(result.changes).toEqual([]);
    db.projects[0].updated_at = EARLIER;
    db.project_rtp_cycle_links[0].updated_at = LATER;
    expect((await judge()).detail).toContain("Saved since: Projects (");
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

    const award = { ...openAward, id: "award-1", project_id: FRESH_P1, awarded_amount: 105849, match_posture: "not_required", match_amount: 0, risk_flag: "none", obligation_due_at: null, updated_at: EARLIER, created_at: EARLIER };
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

  it("names a later save of the plan only as far as the file printed it", async () => {
    db.rtp_cycles[0].updated_at = LATER;
    expect((await judge()).changes).toEqual(["Plan update date"]);
    source.enabledSectionKeys = ["cycle_overview"];
    db.report_sections = db.report_sections.filter((s) => s.section_key === "cycle_overview");
    const packet = await judge();
    expect(packet).toMatchObject({ label: "Source evidence unassessed", changes: [] });
    expect(packet.detail).toContain("Saved since: Plan (Regional plan).");
  });

  it("says which records could not be read, and keeps that apart from records saved since", async () => {
    db.rtp_financial_assumptions[0].updated_at = LATER;
    const packet = await judge({ rtp_cycle_chapters: "offline" });
    expect(packet.detail).toContain("Could not check: Chapters.");
    expect(packet.detail).toContain("Saved since: Financial lines (Local sales tax).");
    expect(packet.changes).toEqual([]);
  });

  /** The funding summary the release before plan records saved: no "at most", and a pursued call counted beside its award. */
  const savedBefore = (gap: number, projects = 1, awarded = 0) => ({
    linkedProjectCount: 1, trackedProjectCount: 1, fundedProjectCount: 0, likelyCoveredProjectCount: projects ? 0 : 1, gapProjectCount: projects,
    committedFundingAmount: awarded, likelyFundingAmount: 0, totalPotentialFundingAmount: awarded, unfundedAfterLikelyAmount: gap, label: "Funding gaps across linked projects",
  });

  it("does not call a file changed because a pursued call has no amount", async () => {
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER }];
    db.funding_opportunities = [{ id: "call", project_id: FRESH_P1, expected_award_amount: null, ...openCall }];
    source.rtpFundingSnapshot = savedBefore(200000);
    expect((await judge()).changes).toEqual([]);
    source.rtpFundingSnapshot = { ...savedBefore(200000), gapProjectCount: undefined };
    expect((await judge()).changes).toEqual([]);
    source.rtpFundingSnapshot = savedBefore(150000);
    expect((await judge()).changes).toEqual(["Project funding"]);
    // A file that kept a plan record knew the rule, so a gap it did not mark has changed.
    Object.assign(source, { rtpFundingSnapshot: savedBefore(200000), planRecord: { words: "another version" } });
    expect((await judge()).changes).toEqual(["Project funding"]);
  });

  it("does not call a file changed because its $0 gap is now not known, and names a need set since", async () => {
    source.rtpFundingSnapshot = savedBefore(0, 0);
    Object.assign(source.rtpFundingSnapshot as object, { likelyCoveredProjectCount: 0, label: "Funding needs not set" });
    expect((await judge()).changes).toEqual([]);
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER }];
    const [entry] = (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] })).entries;
    expect(entry.evaluation.planComparison?.items.find((item) => item.label === "Project funding")?.detail)
      .toContain("Uncovered, not counting local match: not known to $200,000.");
  });

  it("does not call a file changed because a pursued call is no longer counted beside its award", async () => {
    db.project_funding_profiles = [{ project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: EARLIER }];
    db.funding_opportunities = [{ id: "call", project_id: FRESH_P1, expected_award_amount: 100000, ...openCall }];
    db.funding_awards = [{ ...openAward, id: "award", project_id: FRESH_P1, funding_opportunity_id: "call", awarded_amount: 100000, match_posture: "not_required", match_amount: 0 }];
    source.rtpFundingSnapshot = savedBefore(0, 0, 100000);
    expect((await judge()).changes).toEqual([]);
    db.project_funding_profiles[0].funding_need_amount = 250000;
    expect((await judge()).changes).toEqual(["Project funding"]);
  });

  it("calls the change in a legacy plan commitment a commitment after release", async () => {
    const award = { ...openAward, id: "award", project_id: FRESH_P1, awarded_amount: 100, match_posture: "not_required", match_amount: 0 };
    source.rtpFundingSnapshot = buildPortfolioFundingSnapshot({ projects: [{ profile: null, awards: [award] }] });
    db.funding_awards = [{ ...award, ...CLOSED, closure_basis: "reconciled_with_balance", closure_released_amount: 50 }];
    const { entries } = await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] });
    expect(entries[0].evaluation.planComparison?.items.find(item => item.label === "Project funding")?.detail)
      .toContain("Committed: $100 to $50 ($50.00 released at closeout)");
  });

  it("explains the release when the currency totals differ from a saved plan", async () => {
    const revision = "20000000-0000-4000-8000-000000000001";
    db.funding_award_handoff_revisions = [{ id: revision, terms: { issuanceDisposition: { state: "issued" } } }];
    db.funding_awards = [
      { ...openAward, id: "10000000-0000-4000-8000-000000000001", project_id: FRESH_P1, awarded_amount: 200, match_posture: "not_required", match_amount: 0,
        currency_code: "USD", latest_handoff_revision_id: revision, current_handoff_revision_id: revision },
      { ...openAward, id: "award", project_id: FRESH_P1, awarded_amount: 100, match_posture: "not_required", match_amount: 0, spending_status: "active" },
    ];
    const load = async () => (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] })).entries[0];
    source.rtpFundingSnapshot = (await load()).livePlan!.funding!;
    Object.assign(db.funding_awards[1], CLOSED, { closure_basis: "reconciled_with_balance", closure_released_amount: 50 });
    expect((await load()).evaluation.planComparison?.items.find((item) => item.label === "Project funding")?.detail)
      .toContain("Committed: $300 to $250 ($50.00 released at closeout)");
  });

  it("compares the reimbursement status it printed, including closed awards and exceptions", async () => {
    paidAward();
    const saved = (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] })).entries[0].livePlan!.funding!;
    source.rtpFundingSnapshot = saved;
    const funding = async () => (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] }))
      .entries[0].evaluation.planComparison?.items.find((item) => item.label === "Project funding")?.detail;
    expect(await funding()).toBeUndefined();
    Object.assign(db.funding_awards[0], CLOSED);
    expect(await funding()).toBe("Reimbursement status: Reimbursement paid to Financially closed.");
    source.rtpFundingSnapshot = { ...saved, reimbursementLabel: undefined };
    expect(await funding()).toBeUndefined();
    source.rtpFundingSnapshot = saved;
    db.funding_awards[0] = { ...db.funding_awards[0], spending_status: "active", closure_basis: null, closure_released_amount: null, closed_at: null };
    Object.assign(db.billing_invoice_records[0], { retention_percent: 10, retention_amount: 10, net_amount: 90 });
    expect(await funding()).toContain("Reimbursement status: Reimbursement paid to Review reimbursement exceptions.");
    source.rtpFundingSnapshot = { ...saved, reimbursementLabel: "Review reimbursement exceptions", reimbursementReason: "Another printed reason." };
    expect(await funding()).toContain("The reason for the reimbursement status changed.");
    // Two saved labels that read the same today: one status, another reason.
    Object.assign(db.funding_awards[0], { spending_status: "fully_spent" });
    Object.assign(db.billing_invoice_records[0], { retention_percent: 0, retention_amount: 0, net_amount: 100 });
    source.rtpFundingSnapshot = { ...saved, reimbursementLabel: "Reimbursement comparability requires award-version review" };
    expect(await funding()).toBe("The reason for the reimbursement status changed.");
  });

  it("does not call reimbursement changed when only the rule for its status changed", async () => {
    paidAward();
    const award = db.funding_awards[0], invoice = db.billing_invoice_records[0];
    const says = (reimbursementLabel: string, paidReimbursementAmount: number, uninvoicedAwardAmount: number) => {
      source.rtpFundingSnapshot = { reimbursementLabel, paidReimbursementAmount, uninvoicedAwardAmount, outstandingReimbursementAmount: 0, latestSourceUpdatedAt: new Date(EARLIER).toISOString() };
    };
    const live = async () => (await loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: FRESH_WS, reportIds: [REPORT] })).entries[0];
    const check = async (label: string, changes: string[]) => {
      const { livePlan, evaluation } = await live();
      expect(livePlan!.funding!.reimbursementLabel).toBe(label);
      expect(evaluation.planComparison!.changedLabels).toEqual(changes);
    };

    // Each status below is what the version before December 12, 2026 printed for these records.
    invoice.invoice_date = null;
    Object.assign(invoice, { retention_percent: 10, retention_amount: 10, net_amount: 90 });
    says("Reimbursement paid", 90, 0);
    await check("Review reimbursement exceptions", []);
    award.updated_at = LATER;
    await check("Review reimbursement exceptions", []);
    says("Reimbursement paid", 100, 0);
    await check("Review reimbursement exceptions", ["Project funding"]);
    award.updated_at = EARLIER;

    // One award claimed $50 above its ceiling beside one with nothing claimed.
    Object.assign(invoice, { amount: 150, retention_percent: 0, retention_amount: 0, net_amount: 150 });
    db.funding_awards = [award, { ...award, id: "award-2" }];
    says("Awards awaiting reimbursement start", 150, 50);
    await check("Review reimbursement exceptions", []);
    db.funding_awards = [award];

    // Closed with no record of how, then closed in full before and after the file was made.
    Object.assign(invoice, { amount: 100, net_amount: 100 });
    says("Reimbursement paid", 100, 0);
    award.spending_status = "fully_spent";
    await check("Reimbursement availability unassessed", []);
    Object.assign(award, CLOSED, { updated_at: EARLIER });
    await check("Financially closed", []);
    award.updated_at = LATER;
    await check("Financially closed", ["Project funding"]);
  });

  it("does not manufacture drift from partial history or malformed saved rows", async () => {
    delete source.enabledSectionKeys;
    source.rtpFundingSnapshot = { label: "unknown" };
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });
    source.planRecord = { schema: "openplan.rtp-packet-plan.v2", groups: { header: null } };
    expect(await judge()).toMatchObject({ label: "Source evidence unassessed", changes: [] });
  });
});

it("checks thirty packets on six plans with one batched results read and twelve other requests without rereading text", async () => {
  planDb();
  db.rtp_cycle_chapters = Array.from({ length: 12 }, (_, i) => ({ ...db.rtp_cycle_chapters[0], id: "ch-" + i, sort_order: i }));
  db.engagement_items = Array.from({ length: 500 }, (_, i) => ({
    id: "item-" + i, campaign_id: "campaign-1", status: "pending", created_at: EARLIER, updated_at: EARLIER,
  }));
  db.project_funding_profiles = [{ id: "profile", project_id: FRESH_P1, funding_need_amount: 200000, local_match_need_amount: null, updated_at: EARLIER }];
  db.funding_awards = [{ ...openAward, id: "award", project_id: FRESH_P1, awarded_amount: 200000, match_posture: "not_required", match_amount: 0 }];
  db.funding_opportunities = [{ id: "call", project_id: FRESH_P1, expected_award_amount: 1000, ...openCall }];
  db.billing_invoice_records = [{ ...legacyInvoice, id: "invoice", project_id: FRESH_P1, funding_award_id: "award", amount: 100, status: "paid",
    net_amount: 100, retention_amount: 0, retention_percent: 0, invoice_date: null, due_date: null, created_at: EARLIER }];
  await makePacket();
  const plans = Array.from({ length: 6 }, (_, i) => CYCLE + i);
  const report = db.reports[0];
  const artifact = db.report_artifacts.find((row) => row.report_id === report.id)!;
  db.reports = Array.from({ length: 30 }, (_, i) => ({ ...report, id: "report-" + i, rtp_cycle_id: plans[i % 6] }));
  db.report_sections = db.reports.flatMap((row, i) => db.report_sections.map((section) => ({
    ...section, id: section.id + "-" + i, report_id: row.id,
  })));
  db.rtp_cycles = plans.map((id) => ({ ...db.rtp_cycles[0], id }));
  // One historical result can legitimately appear once per plan in a batch.
  db.rtp_measure_results = plans.map((id) => ({
    rtp_cycle_id: id, id: "carried", measure_id: "m-" + id, workspace_id: FRESH_WS, in_document: true,
    yr: 2022, label: "Time", plan_title: "Earlier plan", source: "Count", value: "1", target_value: null, difference: null,
  }));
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
  expect(extra.filter((q) => q.table === "rtp_measure_results")).toHaveLength(1);
  expect(fake.selects.rtp_measure_results.split(/, */)).toEqual(expect.arrayContaining(["rtp_cycle_id", "id"]));
  expect(extra.filter((q) => q.table !== "rtp_measure_results")).toHaveLength(12);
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

it("keeps two workspaces apart when one request reads both", async () => {
  planDb();
  await makePacket();
  const other = "workspace-other";
  const copy = (row: Record<string, unknown>) => ({ ...row, id: row.id + "-other", workspace_id: other });
  db.workspaces.push({ id: other, time_zone: "America/New_York" });
  db.rtp_cycles.push(copy(db.rtp_cycles[0]));
  db.reports.push({ ...copy(db.reports[0]), rtp_cycle_id: CYCLE + "-other", title: "Other packet" });
  const artifact = db.report_artifacts.find((row) => row.report_id === REPORT)!;
  db.report_artifacts.push({ ...artifact, id: "other", report_id: REPORT + "-other" });
  const read = createPacketReader(createFakeSupabase(db).client);
  const [first, second, again] = await Promise.all([read(FRESH_WS), read(other), read(FRESH_WS)]);
  expect(again).toBe(first);
  expect(first.entries.map((entry) => entry.reportId)).not.toContain(REPORT + "-other");
  expect(second.entries.map((entry) => entry.reportId)).toEqual([REPORT + "-other"]);
  expect(first.entries.find((entry) => entry.reportId === REPORT)?.freshness.label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
  // The copied file names the first workspace's plan, so it says nothing about this one.
  expect(second.entries[0].evaluation.planComparison).toBeNull();
  expect(JSON.stringify(second.entries[0].livePlan)).not.toContain("Local sales tax");
});
