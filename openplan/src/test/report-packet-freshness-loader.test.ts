import { createClient } from "@supabase/supabase-js";
import { readPlanFunding } from "@/lib/rtp/plan-reads";
import { MY_WORK_LOADER_SOURCES } from "@/lib/my-work/stale-evidence";
import { PROJECT_PLACE_SCOPE_COLUMNS } from "@/lib/projects/project-place";
import { describeReportSourceReviewPosture, reportRecordsProjectEvidence } from "@/lib/reports/source-review-posture";
import { safetySeedHash } from "@/lib/reports/safety-plan-snapshot";
import { FRESH_CRASH_REPORT } from "./helpers/report-freshness-fixtures";
vi.mock("server-only", () => ({}));
// React keeps `cache` results per server request; outside one it calls through. Keep them here, keyed the same way.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <Args extends unknown[], Result>(read: (...args: Args) => Result) => {
    const kept: Array<{ args: Args; result: Result }> = [];
    return (...args: Args) => {
      let entry = kept.find((candidate) => candidate.args.every((value, index) => Object.is(value, args[index])));
      if (!entry) kept.push(entry = { args, result: read(...args) });
      return entry.result;
    };
  },
}));
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import {
  loadReportPacketFreshness,
  packetEvidenceUnavailable,
  PACKET_FRESHNESS_REPORT_SELECT,
  PACKET_FRESHNESS_SAFETY_SELECT,
  type ReportPacketFreshnessEntry,
} from "@/lib/reports/packet-freshness-loader";
import {
  SS4A_SEED_STANDING_ACQUISITION_SELECT,
  SS4A_SEED_STANDING_DRAFT_SELECT,
  SS4A_SEED_STANDING_PROJECT_SELECT,
  SS4A_SEED_STANDING_SECTION_SELECT,
  SS4A_SEED_STANDING_SELECT,
} from "@/lib/grants/ss4a-seed-fence-standing";
import { createFakeSupabase, FAKE_POSTGREST_MAX_ROWS, type Db } from "./helpers/fake-my-work-tables";
import { guidedReportSelectionFixture } from "./fixtures/guided-report-evidence";
import { loadSchemaInventory } from "./migrations/schema-inventory";
import {
  BASIS_REASON,
  trackRtpCycle, buildFreshnessDb,
  currentArtifactMetadata,
  EARLIER,
  FRESH_P1,
  FRESH_P2,
  FRESH_WS,
  freshnessProject,
  GENERATED,
  LATER,
} from "./helpers/report-freshness-fixtures";

/**
 * The shared report-packet freshness loader, against a PostgREST fake that
 * applies projections, embeds, referenced-table order and limit, ranges and
 * the 1,000-row cap. A report's packet freshness is a public-record claim (it
 * decides whether a packet is handed off), so each rule input is varied here.
 */

async function load(db: Db = buildFreshnessDb(), options: { failures?: Record<string, string>; projectId?: string } = {}) {
  const fake = createFakeSupabase(db, options.failures);
  const result = await loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS, projectId: options.projectId });
  const byId = new Map(result.entries.map((entry) => [entry.reportId, entry]));
  return { ...fake, result, byId };
}

const standingOf = (entry: ReportPacketFreshnessEntry | undefined) => entry?.standing.state;

describe("loadReportPacketFreshness", () => {
  it("reads one row per report with only its latest artifact embedded", async () => {
    const { selects, queries } = await load();

    expect(selects.reports).toBe(PACKET_FRESHNESS_REPORT_SELECT);
    const projectFields = selects.reports.match(/projects\(([^)]+)\)/)?.[1].split(",").map((field) => field.trim());
    expect(projectFields?.filter((field) => field.startsWith("place_")).sort()).toEqual(
      PROJECT_PLACE_SCOPE_COLUMNS.split(",").map((field) => field.trim()).sort()
    );
    // Each column a rule reads. Dropping one would silently change a verdict.
    for (const column of [
      "metadata_json", "updated_at", "generated_at", "latest_artifact_kind", "report_type", "engagement_campaign_id",
      "rtp_basis_stale", "rtp_basis_stale_reason", "rtp_cycles(id, workspace_id, updated_at, title, status", "workspaces(time_zone", "home_subdivision_code",
      "report_artifacts!report_id(id, generated_at, ", "jurisdiction_context", "place_subdivision_code",
    ]) {
      expect(selects.reports, column).toContain(column);
    }
    expect(selects.safety_crash_ingests).toBe(PACKET_FRESHNESS_SAFETY_SELECT);
    const reportRead = queries.find((query) => query.table === "reports")!;
    expect(reportRead.ops).toContainEqual({ verb: "eq", args: ["workspace_id", FRESH_WS] });
    expect(reportRead.ops).toContainEqual({ verb: "order", args: ["generated_at", { ascending: false, referencedTable: "report_artifacts" }] });
    expect(reportRead.ops).toContainEqual({ verb: "limit", args: [1, { referencedTable: "report_artifacts" }] });
    expect(reportRead.ops.some((op) => op.verb === "range")).toBe(true);
    // Every artifact ever generated is never read.
    expect(queries.some((query) => query.table === "report_artifacts")).toBe(false);
  });

  it("leaves the report document in the database and keeps a stored null apart from a missing key", async () => {
    const db = buildFreshnessDb();
    const selected = {
      sourceContext: { projectUpdatedAt: EARLIER, evidenceChainSummary: { linkedRunCount: 1 } },
      generationWriteback: null, safetyPlanSnapshotV1: null, dualDemandAgreementSnapshotsV1: [], aerialOrthoSnapshotsV1: [{ kind: "x" }],
    };
    db.reports = [db.reports[0]];
    db.report_artifacts = [{ id: "a-1", report_id: db.reports[0].id, generated_at: GENERATED,
      metadata_json: { ...selected, htmlContent: "<h1>Whole report</h1>", pdfEngine: null, runAudit: [] } }];
    const { result, selects } = await load(db);
    expect(result.entries[0].latestArtifact?.metadata_json).toStrictEqual(selected);
    // Null is a pending receipt, so the packet cannot be current. A missing key is a legacy packet.
    expect(result.entries[0].evaluation.generationWritebackCurrent).toBe(false);
    expect(selects.reports).not.toContain("htmlContent");
    const artifactColumns = selects.reports.slice(selects.reports.indexOf("report_artifacts!"));
    expect(artifactColumns).not.toMatch(/metadata_json(?!->)/);

    delete (db.report_artifacts[0].metadata_json as Record<string, unknown>).generationWriteback;
    const legacy = (await load(db)).result.entries[0];
    expect(legacy.latestArtifact?.metadata_json).not.toHaveProperty("generationWriteback");
    expect(legacy.evaluation.generationWritebackCurrent).toBeUndefined();
  });

  it.each([
    ["an empty object", {}, {}], ["an object with no key a reader uses", { pdfEngine: null }, {}],
    ["JSON null", null, null], ["an array", [{ sourceContext: {} }], null], ["a string", "corrupt", null],
  ])("tells unreadable metadata from a packet that recorded nothing: %s", async (_name, stored, expected) => {
    const db = buildFreshnessDb();
    db.reports = [db.reports[0]];
    db.report_artifacts = [{ id: "a-1", report_id: db.reports[0].id, generated_at: GENERATED, metadata_json: stored }];
    const { result, queries } = await load(db);
    expect(result.entries[0].latestArtifact?.metadata_json).toEqual(expected);
    expect(packetEvidenceUnavailable(result.entries[0])).toBe(expected === null);
    expect(queries.find((query) => query.table === "report_artifacts")?.ops).toContainEqual({ verb: "contains", args: ["metadata_json", {}] });
    const denied = await load(db, { failures: { report_artifacts: "permission denied" } });
    expect(packetEvidenceUnavailable(denied.result.entries[0])).toBe(true);
    expect(denied.result.failures).toEqual([expect.objectContaining({ message: "permission denied" })]);
  });

  it("reads every Safety snapshot version the source names, so a new one is refused and never taken as absent", () => {
    const named = new Set<string>();
    for (const file of readdirSync(path.join(process.cwd(), "src"), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /^test[\\/]/.test(file)) continue;
      for (const [key] of readFileSync(path.join(process.cwd(), "src", file), "utf8").matchAll(/\bsafetyPlanSnapshotV\d+\b/g)) named.add(key);
    }
    expect([...named].sort()).toEqual(["safetyPlanSnapshotV1", "safetyPlanSnapshotV2"]);
    for (const key of named) expect(PACKET_FRESHNESS_REPORT_SELECT).toContain(`${key}:metadata_json->${key}::text`);
  });

  it("refuses an artifact that holds two Safety snapshot versions", async () => {
    const db = buildFreshnessDb();
    const artifact = db.report_artifacts.find((row) => row.report_id === FRESH_CRASH_REPORT)!;
    artifact.metadata_json = { ...artifact.metadata_json as object, safetyPlanSnapshotV2: { version: "openplan.safety-plan-snapshot.v2" } };
    const entry = (await load(db)).byId.get(FRESH_CRASH_REPORT)!;
    expect(entry.evaluation.sourceReviewDriftSummary.unassessedLabels).toContain("Selected crash evidence revision historically untracked or unreadable");
  });

  it("judges a workspace once per page, for each caller's own client", async () => {
    const page = createFakeSupabase(buildFreshnessDb());
    const [first, second] = await Promise.all([1, 2].map(() => loadReportPacketFreshness(page.client, { workspaceId: FRESH_WS })));
    expect(second).toBe(first);
    expect(page.queries).toEqual((await load()).queries);
    const other = createFakeSupabase({ ...buildFreshnessDb(), reports: [] });
    expect((await loadReportPacketFreshness(other.client, { workspaceId: FRESH_WS })).entries).toEqual([]);
    // A narrower read is never answered from the workspace's, or the reverse.
    expect((await loadReportPacketFreshness(page.client, { workspaceId: FRESH_WS, reportIds: ["r-current"] })).entries).toHaveLength(1);
    expect((await loadReportPacketFreshness(page.client, { workspaceId: FRESH_WS, projectId: FRESH_P2 })).entries.length).toBeLessThan(first.entries.length);
  });

  it("judges each packet by the registry rule", async () => {
    const { result, byId } = await load();

    expect(result.failures).toEqual([]);
    expect(byId.get("r-current")?.freshness.label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    expect(standingOf(byId.get("r-current"))).toBe("current");
    expect(byId.get("r-edited")?.standing).toEqual({
      state: "stale",
      reasons: [expect.stringContaining("does not match a completed generation writeback")],
    });
    expect(byId.get(FRESH_CRASH_REPORT)?.standing).toEqual({ state: "stale", reasons: [expect.stringContaining("Selected crash records")] });
    expect(standingOf(byId.get("r-none"))).toBe("no_packet");
  });

  it("shows the upstream model-run reason in the shared page label", async () => {
    const { byId } = await load();
    const basis = byId.get("r-basis");

    expect(basis?.freshness.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(basis?.basisStale).toEqual({ reason: BASIS_REASON, markedAt: LATER });
    expect(basis?.standing).toEqual({ state: "stale", reasons: [BASIS_REASON] });
  });

  it("uses final RTP standing for source review without inventing a changed cycle", async () => {
    const db = buildFreshnessDb();
    const basis = (await load(db)).byId.get("r-basis")!;
    expect(basis.evaluation.sourceReviewDriftSummary.reviewLabels).toContain(BASIS_REASON);
    expect(basis.evaluation.sourceReviewDriftSummary.labels).not.toContain("RTP cycle");
    trackRtpCycle(db);
    db.rtp_cycles = [];
    const missing = (await load(db)).byId.get("r-current")!;
    expect(missing.evaluation.sourceReviewDriftSummary.unassessedLabels).toContain("Linked RTP cycle unavailable");
    for (const entry of [basis, missing]) {
      const posture = describeReportSourceReviewPosture({ hasGeneratedArtifact: true,
        evidenceSummary: { headline: "Linked evidence", detail: "Recorded", hasEvidence: true },
        driftSummary: entry.evaluation.sourceReviewDriftSummary });
      expect(posture.state).toBe(entry === basis ? "needs-review" : "unassessed");
      expect(posture.headline).not.toBe("Evidence chain current");
    }
  });

  it("does not ask a campaign packet for a project baseline, or call its comments unchanged", async () => {
    // What a new campaign packet records: its own sources, and no project fingerprint.
    const metadata = { sourceContext: { engagementCampaignId: "campaign-1", engagementItemCount: 4 },
      generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: GENERATED } };
    const db = buildFreshnessDb();
    db.reports.push({ ...db.reports[0], id: "r-campaign", project_id: null, engagement_campaign_id: "campaign-1" },
      // An adopted land use plan packet names no project, cycle or campaign.
      { ...db.reports[0], id: "r-plan", project_id: null, report_type: "land_use_plan_packet" },
      // The same packet on a project report is still an old packet with no baseline.
      { ...db.reports[0], id: "r-project-no-baseline" });
    db.report_artifacts.push({ id: "a-campaign", report_id: "r-campaign", generated_at: GENERATED, metadata_json: metadata },
      { id: "a-plan", report_id: "r-plan", generated_at: GENERATED, metadata_json: { generationWriteback: metadata.generationWriteback } },
      { id: "a-project-no-baseline", report_id: "r-project-no-baseline", generated_at: GENERATED, metadata_json: metadata });
    const { byId } = await load(db);
    const campaign = byId.get("r-campaign")!;
    expect(campaign.evaluation.jurisdictionState).toBe("not-applicable");
    // This read never opens the campaign or its comments. Fifty comments since the
    // packet would look the same here, so the packet is not called current.
    expect(campaign.evaluation.sourceReviewDriftSummary).toMatchObject({ changedCount: 0, unassessedLabels: [], uncomparedLabels: ["Campaign comments"] });
    expect(campaign.freshness).toEqual({ label: "Source evidence unassessed", tone: "neutral",
      detail: "Campaign comments were not compared with this packet, so a change cannot be ruled out." });
    expect(campaign.standing.state).toBe("unassessed");
    const posture = describeReportSourceReviewPosture({ hasGeneratedArtifact: true, evidenceSummary: null,
      evidenceChainApplies: reportRecordsProjectEvidence(campaign.report),
      driftSummary: campaign.evaluation.sourceReviewDriftSummary });
    expect(posture).toMatchObject({ state: "unassessed", headline: "Sources not compared here" });
    expect(`${posture.headline} ${posture.detail}`).not.toMatch(/no source changes|regenerat|historical/i);
    const plan = byId.get("r-plan")!;
    expect(plan.evaluation.sourceReviewDriftSummary.uncomparedLabels).toEqual(["This report's source records"]);
    expect(plan.freshness.label).toBe("Source evidence unassessed");

    const project = byId.get("r-project-no-baseline")!;
    expect(project.evaluation.jurisdictionState).toBe("untracked");
    expect(project.freshness.label).toBe("Source evidence unassessed");
    expect(project.evaluation.sourceReviewDriftSummary.uncomparedLabels).toBeUndefined();
    expect(describeReportSourceReviewPosture({ hasGeneratedArtifact: true, evidenceSummary: null,
      evidenceChainApplies: reportRecordsProjectEvidence(project.report),
      driftSummary: project.evaluation.sourceReviewDriftSummary }).headline).toBe("No evidence chain captured");
  });

  it("compares the selected crash revision and ignores unrelated acquisitions", async () => {
    const db = buildFreshnessDb();
    db.safety_crash_ingests[0].evidence_revision = 7;
    const current = (await load(db)).byId.get(FRESH_CRASH_REPORT)!;
    expect(current.standing.state).toBe("current");
    db.safety_crash_ingests.push({ id: "unselected-failed", workspace_id: FRESH_WS,
      project_id: FRESH_P2, status: "failed", created_at: LATER, evidence_revision: 99 });
    expect((await load(db)).byId.get(FRESH_CRASH_REPORT)?.standing.state).toBe("current");
    db.safety_crash_ingests[0].evidence_revision = 8;
    const changed = (await load(db)).byId.get(FRESH_CRASH_REPORT)!;
    expect(changed.standing.state).toBe("stale");
    expect(changed.evaluation.sourceReviewDriftSummary.labels).toContain("Selected crash records");
  });

  it.each(["unfenced", "missing-acquisition", "bad-revision", "wrong-owner", "place-unread", "place-changed", "selection-changed"])("retains selected Safety limits: %s", async (mode) => {
    const db = buildFreshnessDb();
    db.safety_crash_ingests[0].evidence_revision = 7;
    const metadata = db.report_artifacts.find((row) => row.report_id === FRESH_CRASH_REPORT)!.metadata_json as Record<string, unknown>;
    const snapshot = metadata.safetyPlanSnapshotV1 as Record<string, unknown>;
    if (mode === "unfenced") delete snapshot.evidenceFence;
    if (mode === "missing-acquisition") db.safety_crash_ingests = [];
    if (mode === "bad-revision") db.safety_crash_ingests[0].evidence_revision = Number.MAX_SAFE_INTEGER + 1;
    if (mode === "wrong-owner") snapshot.workspaceId = "aaaaaaaa-0000-4000-8000-000000000099";
    if (mode === "place-unread") delete db.projects[1].place_ref;
    if (mode === "place-changed") db.projects[1].place_ref = "changed";
    if (mode === "selection-changed") db.reports.find((row) => row.id === FRESH_CRASH_REPORT)!.metadata_json = { safetyIngestSelections: [{ ingestId: "another" }] };
    const { hash: _hash, ...payload } = snapshot;
    metadata.safetyPlanSnapshotV1 = { ...payload, hash: safetySeedHash(payload) };
    const entry = (await load(db)).byId.get(FRESH_CRASH_REPORT)!;
    expect(entry.standing.state).toBe(mode === "place-changed" || mode === "selection-changed" ? "stale" : "unassessed");
  });

  it("keeps another workspace's reports out", async () => {
    const { byId, result } = await load();
    expect(byId.has("r-decoy")).toBe(false);
    expect(result.entries.every((entry) => entry.reportId !== "r-decoy")).toBe(true);
  });

  function matchDb() {
    const db = buildFreshnessDb();
    const metadata = db.report_artifacts[0].metadata_json as { sourceContext: Record<string, unknown> };
    metadata.sourceContext.projectFundingSnapshot = {
      awardCount: 1, recordedMatchRequirement: 50000, localMatchNeedAmount: 50000, committedMatchAmount: 50000,
      remainingMatchGap: 0, latestContributionAt: EARLIER,
      awardMatches: [{ id: "award", posture: "secured", required: 50000, confirmed: 50000 }],
    };
    const project = { workspace_id: FRESH_WS, project_id: FRESH_P1 };
    db.project_funding_profiles = [{ ...project, id: "profile", local_match_need_amount: 50000 }];
    db.funding_awards = [{ ...project, id: "award", currency_code: null, latest_handoff_revision_id: null, current_handoff_revision_id: null, match_posture: "secured", match_amount: 50000 }];
    db.award_contributions = [{ workspace_id: FRESH_WS, id: "one", award_id: "award", amount: "50000.00", received_amount: "0.00",
      status: "confirmed", form: "cash", currency_code: "USD", contributor: "County", recorded_at: EARLIER, withdrawn: false,
      evidence: "Letter", reference: null, received_on: null, reason: null, corrects: null }];
    return db;
  }

  it.each(["withdrawn", "corrected", "history only", "duplicate"])("updates the packet and My Work for a %s contribution", async change => {
    const db = matchDb();
    const row = db.award_contributions[0];
    if (change === "duplicate") {
      row.reference = "Agreement";
      db.funding_awards.push({ ...db.funding_awards[0], id: "other", project_id: FRESH_P2 });
      db.award_contributions.push({ ...row, id: "two", award_id: "other" });
    } else {
      db.award_contributions.push({ ...row, id: "two", corrects: "one", reason: "Correction", recorded_at: LATER,
        withdrawn: change === "withdrawn", amount: change === "corrected" ? "49999.99" : row.amount });
    }
    const { byId, client } = await load(db);
    const entry = byId.get("r-current")!;
    expect(entry.standing.state).toBe("stale");
    expect(entry.evaluation.sourceReviewDriftSummary).toMatchObject({
      changedCount: 1, totalCount: 1, labels: ["Match contributions"], unassessedLabels: [],
    });
    expect(entry.freshness.detail).toContain("Match contributions");
    expect(entry.freshness.detail).not.toContain("County");
    const queue = await MY_WORK_LOADER_SOURCES.find(source => source.id === "stale_report_packets")!
      .load(client, { workspaceId: FRESH_WS, limitPerSource: 10 });
    expect(queue.items.map(item => item.id)).toContain("r-current");
  });

  it("reads match evidence once per project batch and only for retained scans", async () => {
    const db = matchDb();
    db.report_artifacts[2].metadata_json = structuredClone(db.report_artifacts[0].metadata_json);
    const { selects, byId, queries } = await load(db);
    expect(byId.get("r-current")?.standing.state).toBe("current");
    for (const table of ["project_funding_profiles", "funding_awards", "award_contributions"]) {
      const reads = queries.filter(query => query.table === table);
      expect(reads, table).toHaveLength(1);
      expect(reads[0].ops).toContainEqual({ verb: "eq", args: ["workspace_id", FRESH_WS] });
      expect(reads[0].ops).toContainEqual(table === "award_contributions"
        ? { verb: "eq", args: ["funding_awards.project_id", FRESH_P1] }
        : { verb: "in", args: ["project_id", [FRESH_P1]] });
    }
    expect(selects.project_funding_profiles).toContain("local_match_need_amount");
    for (const name of ["project_id", "id", "match_amount", "match_posture", "currency_code", "latest_handoff_revision_id", "current_handoff_revision_id"]) {
      expect(selects.funding_awards.split(/,\s*/).map(field => field.split("::")[0])).toContain(name);
    }
    expect(selects.award_contributions).toContain("funding_awards!inner(id, project_id)");
    for (const field of ["id", "award_id", "contributor", "reference", "corrects", "withdrawn", "recorded_at", "status",
      "amount::text", "received_amount::text", "currency_code", "workspace_id"]) {
      expect(selects.award_contributions.split(/,\s*/)).toContain(field);
    }
    expect((await load()).queries.map(q => q.table)).toEqual(["reports", "safety_crash_ingests"]);
    db.funding_awards[0].currency_code = "CAD";
    const mixed = await load(db);
    expect(mixed.byId.get("r-current")?.standing.state).not.toBe("current");
    expect(mixed.selects.award_contributions).toBeUndefined();
  });

  it("does not compare a partial project target or award to a saved match", async () => {
    const db = matchDb();
    const saved = structuredClone(db.report_artifacts);
    for (const [table, fields] of [
      ["project_funding_profiles", ["local_match_need_amount"]],
      ["funding_awards", ["match_amount", "match_posture", "currency_code", "latest_handoff_revision_id", "current_handoff_revision_id"]],
    ] as const) {
      for (const field of fields) {
        const { client } = createFakeSupabase(db, {}, (result, query) => query.table === table
          ? { ...result, data: [{ ...db[table][0], [field]: undefined }] } : result);
        const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS });
        expect.soft(result.entries.find(row => row.reportId === "r-current")?.standing.state, field).toBe("unassessed");
        expect.soft(result.failures, field).toHaveLength(1);
      }
    }
    expect(db.report_artifacts).toEqual(saved);
  });

  it("withholds a current label when a contribution contradicts its parent", async () => {
    const db = matchDb();
    const saved = structuredClone(db.report_artifacts);
    for (const change of [{ workspace_id: "elsewhere" }, { funding_awards: { id: "award", project_id: FRESH_P2 } },
      { funding_awards: { id: "another", project_id: FRESH_P1 } }]) {
      const { client } = createFakeSupabase(db, {}, (result, query) => query.table === "award_contributions"
        ? { ...result, data: [{ ...db.award_contributions[0], funding_awards: { id: "award", project_id: FRESH_P1 }, ...change }] }
        : result);
      const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS });
      expect(result.entries.find(row => row.reportId === "r-current")?.standing.state).toBe("unassessed");
      expect(result.failures).toHaveLength(1);
    }
    expect(db.report_artifacts).toEqual(saved);
  });

  it.each([200, 204, 404])("rejects empty HTTP %i match responses even when the client reports no error", async status => {
    const transport = createClient(`https://fixture-${status}.invalid`, "fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async () => new Response(null, { status }) },
    });
    expect(await loadReportPacketFreshness(transport, { workspaceId: FRESH_WS })).toMatchObject({
      entries: [], reportsUnavailable: true, failures: [{ label: "report packets" }],
    });
    const normalized = await transport.from("project_funding_profiles").select("id", { count: "exact" });
    expect(normalized).toMatchObject({ status: status === 404 ? 204 : status, data: null, error: null, count: null });
    const db = matchDb();
    const metadata = db.report_artifacts[0].metadata_json as { sourceContext: Record<string, unknown> };
    metadata.sourceContext.projectFundingSnapshot = {
      awardCount: 0, localMatchNeedAmount: null, recordedMatchRequirement: 0, awardMatches: [],
      committedMatchAmount: 0, remainingMatchGap: null, latestContributionAt: null,
    };
    db.project_funding_profiles = [];
    db.funding_awards = [];
    expect((await load(db)).byId.get("r-current")?.standing.state).toBe("current");
    for (const table of ["project_funding_profiles", "funding_awards"]) {
      const { client } = createFakeSupabase(db, {}, (result, query) => query.table === table ? normalized : result);
      const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS });
      expect(result.entries.find(row => row.reportId === "r-current")?.standing.state, table).toBe("unassessed");
      expect(result.failures).toHaveLength(1);
    }
  });

  it.each(["project_funding_profiles", "funding_awards", "award_contributions"])("requires every counted page of %s", async table => {
    const db = matchDb();
    for (const count of [null, 0, 2]) {
      const { client, countSelects } = createFakeSupabase(db, {}, (result, query) =>
        query.table === table ? { ...result, count } : result);
      const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS });
      expect(countSelects[table]).toBe("exact");
      expect(result.entries.find(row => row.reportId === "r-current")?.standing.state, String(count)).toBe("unassessed");
      expect(result.failures).toHaveLength(1);
    }
  });

  it.each(["project_funding_profiles", "funding_awards"])("refuses uncounted or unrelated %s in plan and project comparisons", async table => {
    const db = matchDb();
    for (const fault of [{ count: null }, { data: [{ ...db[table][0], project_id: FRESH_P2 }] }]) {
      const { client } = createFakeSupabase(db, {}, (result, query) =>
        query.table === table ? { ...result, ...fault } : result);
      const funding = await readPlanFunding(client as unknown as Parameters<typeof readPlanFunding>[0], [FRESH_P1], FRESH_WS);
      const failed = table === "funding_awards" ? funding.awards : funding.profiles;
      expect(failed.error).toBeTruthy();
      expect(failed.data).toBeNull();
      const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS });
      expect(result.entries.find(row => row.reportId === "r-current")?.standing.state).toBe("unassessed");
    }
  });

  it.each(["project_funding_profiles", "funding_awards"])("rejects repeated %s before comparing a project packet", async table => {
    const db = matchDb();
    db[table].unshift({ ...db[table][0], local_match_need_amount: 10000 });
    const { result, byId } = await load(db);
    expect(result.failures).toHaveLength(1);
    expect(byId.get("r-current")?.standing.state).toBe("unassessed");
  });

  it("keeps a verified withdrawal when the profile response is missing", async () => {
    const db = matchDb();
    db.award_contributions.push({ ...db.award_contributions[0], id: "two", corrects: "one", reason: "Canceled", withdrawn: true, recorded_at: LATER });
    const { client } = createFakeSupabase(db, {}, (result, { table }) =>
      table === "project_funding_profiles" ? { data: null, count: null, error: null } : result);
    const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS });
    const entry = result.entries.find(row => row.reportId === "r-current")!;
    expect(entry.standing.state).toBe("stale");
    expect(entry.evaluation.sourceReviewDriftSummary).toMatchObject({
      labels: ["Match contributions"], unassessedLabels: ["Project match target unavailable"],
    });
  });

  it.each(["award_contributions", "funding_awards", "project_funding_profiles"])("withholds current standing on denied %s", async table => {
    const db = matchDb();
    const read = () => load(db, { failures: { [table]: "permission denied" } });
    const { byId, result } = await read();
    const entry = byId.get("r-current")!;
    expect(entry.standing.state).toBe("unassessed");
    expect(entry.evaluation.sourceReviewDriftSummary.changedCount).toBe(0);
    expect(entry.evaluation.sourceReviewDriftSummary.unassessedLabels?.join(" ")).toMatch(/match/i);
    expect(result.failures).toHaveLength(1);
    if (table === "project_funding_profiles") db.award_contributions[0].amount = "49999.99";
    else db.project_funding_profiles[0].local_match_need_amount = 80000;
    const changed = (await read()).byId.get("r-current")!;
    expect(changed.standing.state).toBe("stale");
    expect(changed.evaluation.sourceReviewDriftSummary.changedCount).toBe(1);
    expect(changed.evaluation.sourceReviewDriftSummary.unassessedLabels?.length).toBeGreaterThan(0);
  });

  it("checks historical targets without reading or crediting a ledger the packet never captured", async () => {
    const db = matchDb();
    const metadata = db.report_artifacts[0].metadata_json as { sourceContext: Record<string, unknown> };
    metadata.sourceContext.projectFundingSnapshot = { localMatchNeedAmount: 50000, committedMatchAmount: 50000, awardCount: 1 };
    const same = await load(db);
    expect(same.byId.get("r-current")?.standing.state).toBe("unassessed");
    expect(same.selects.award_contributions).toBeUndefined();
    expect(same.selects.funding_awards).toBeUndefined();
    db.project_funding_profiles[0].local_match_need_amount = 80000;
    const changed = (await load(db)).byId.get("r-current")!;
    expect(changed.standing.state).toBe("stale");
    expect(changed.evaluation.sourceReviewDriftSummary).toMatchObject({
      labels: ["Match requirements"], unassessedLabels: ["Saved match contributions unverified"],
    });
  });

  it("bounds the match reads and keeps each project's contributions separate across batches", async () => {
    const db = matchDb();
    for (let i = 1; i <= 100; i++) {
      const project = freshnessProject("p" + i, FRESH_WS, "Road " + i);
      const award = "award" + i;
      const metadata = currentArtifactMetadata(project, GENERATED);
      const facts = (db.report_artifacts[0].metadata_json as { sourceContext: { projectFundingSnapshot: object } }).sourceContext.projectFundingSnapshot;
      Object.assign(metadata.sourceContext as object, { projectFundingSnapshot: {
        ...facts, awardMatches: [{ id: award, posture: "secured", required: 50000, confirmed: 50000 }],
      } });
      db.projects.push(project);
      db.reports.push({ ...db.reports[0], id: "r" + i, project_id: project.id });
      db.report_artifacts.push({ ...db.report_artifacts[0], id: "a" + i, report_id: "r" + i, metadata_json: metadata });
      db.project_funding_profiles.push({ ...db.project_funding_profiles[0], id: "f" + i, project_id: project.id });
      db.funding_awards.push({ ...db.funding_awards[0], id: award, project_id: project.id });
      db.award_contributions.push({ ...db.award_contributions[0], id: "c" + i, award_id: award, amount: i === 1 ? "49999.99" : "50000" });
    }
    const { queries, result } = await load(db);
    expect(result.failures).toEqual([]);
    expect(result.entries.filter(entry => entry.standing.state === "current")).toHaveLength(100);
    expect(result.entries.find(entry => entry.reportId === "r1")?.standing.state).toBe("stale");
    for (const table of ["project_funding_profiles", "funding_awards", "award_contributions"]) {
      const reads = queries.filter(query => query.table === table);
      expect(reads, table).toHaveLength(2);
      expect(reads.flatMap(query => query.ops.filter(op => op.verb === "in").map(op => (op.args[1] as string[]).length)))
        .toContain(100);
    }
  });

  it("preserves missing saved match evidence in the shared packet decision", async () => {
    const db = buildFreshnessDb();
    const artifact = db.report_artifacts.find(row => row.report_id === "r-current")!;
    const metadata = artifact.metadata_json as { sourceContext: Record<string, unknown> };
    const snapshot = { awardCount: 1, recordedMatchRequirement: 50000, committedMatchAmount: null as number | null };
    db.funding_awards = [{ workspace_id: FRESH_WS, project_id: FRESH_P1, id: "award", currency_code: null, latest_handoff_revision_id: null, current_handoff_revision_id: null, match_posture: "unfunded", match_amount: 50000 }];
    metadata.sourceContext.projectFundingSnapshot = snapshot;
    const packet = async () => (await load(db)).byId.get("r-current")!;
    const first = await load(db);
    expect(first.selects.award_contributions).toBeUndefined();
    const missing = first.byId.get("r-current")!;
    expect(missing.standing.state).toBe("unassessed");
    expect(missing.freshness.label).toBe("Source evidence unassessed");
    expect(missing.evaluation.sourceReviewDriftSummary.unassessedLabels).toContain("Saved match contributions unavailable");
    snapshot.committedMatchAmount = 0;
    expect((await packet()).freshness.label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
  });

  it("calls a packet unassessed, not current, when crash evidence could not be read", async () => {
    const { result, byId } = await load(buildFreshnessDb(), { failures: { safety_crash_ingests: "permission denied for table safety_crash_ingests" } });

    expect(result.failures).toEqual([
      { label: "project crash evidence used for packet freshness", message: "permission denied for table safety_crash_ingests", pending: false },
    ]);
    expect(byId.get("r-current")?.freshness.label).toBe("Source evidence unassessed");
    expect(byId.get("r-current")?.standing).toEqual({
      state: "unassessed",
      reasons: [expect.stringContaining("could not be checked")],
    });
    // A change seen elsewhere is still a change.
    expect(standingOf(byId.get("r-edited"))).toBe("stale");
  });

  it("distinguishes a counted empty workspace from repeated or out-of-scope reports", async () => {
    const { result } = await load({ reports: [] });
    expect(result).toEqual({ entries: [], failures: [], reportsUnavailable: false });
    const report = buildFreshnessDb().reports[0];
    for (const rows of [[report, report], [{ ...report, workspace_id: "other" }], [{ ...report, id: "other" }],
      [{ ...report, project_id: "other" }]]) {
      const { client } = createFakeSupabase(buildFreshnessDb(), {}, (response, { table }) =>
        table === "reports" ? { ...response, data: rows, count: rows.length } : response);
      expect(await loadReportPacketFreshness(client, { workspaceId: FRESH_WS, reportIds: ["r-current"], projectId: FRESH_P1 }))
        .toMatchObject({ entries: [], reportsUnavailable: true, failures: [{ label: "report packets" }] });
    }
  });

  it("returns no verdicts and names the read when the reports cannot be read", async () => {
    const { result } = await load(buildFreshnessDb(), { failures: { reports: "permission denied for table reports" } });
    expect(result.entries).toEqual([]);
    expect(result.failures).toEqual([{ label: "report packets", message: "permission denied for table reports", pending: false }]);
  });

  it("reads every report past the 1,000-row cap", async () => {
    const db = buildFreshnessDb();
    const extra = FAKE_POSTGREST_MAX_ROWS + 50;
    for (let index = 0; index < extra; index += 1) {
      (db.reports as Array<Record<string, unknown>>).push({
        id: `r-bulk-${String(index).padStart(5, "0")}`, workspace_id: FRESH_WS, project_id: null, rtp_cycle_id: null,
        engagement_campaign_id: null, title: "Bulk draft", report_type: "project_status", status: "draft",
        generated_at: null, latest_artifact_kind: null, updated_at: EARLIER, metadata_json: {},
        rtp_basis_stale: false, rtp_basis_stale_reason: null, rtp_basis_stale_marked_at: null,
      });
    }
    const { result } = await load(db);
    expect(result.entries.length).toBe(6 + extra);
  });

  it("finds a project's latest crash acquisition past the 1,000-row cap", async () => {
    const db = buildFreshnessDb();
    // Newer acquisitions for P1 fill the first thousand rows, newest first.
    // P2's only acquisition sorts after them, and it is newer than P2's packet.
    db.safety_crash_ingests = [
      ...Array.from({ length: FAKE_POSTGREST_MAX_ROWS + 100 }, (_, index) => ({
        id: `ingest-bulk-${String(index).padStart(5, "0")}`, workspace_id: FRESH_WS, project_id: FRESH_P1,
        created_at: "2026-10-20T12:30:00.000Z", evidence_revision: 1,
      })),
      { id: String((db.safety_crash_ingests[0]).id), workspace_id: FRESH_WS, project_id: FRESH_P2, created_at: EARLIER, evidence_revision: 8 },
    ];
    const { byId } = await load(db);
    expect(byId.get(FRESH_CRASH_REPORT)?.standing).toEqual({ state: "stale", reasons: [expect.stringContaining("Selected crash records")] });
  });

  it("uses the same source-aware rule for a project-scoped read", async () => {
    const { byId, queries } = await load(buildFreshnessDb(), { projectId: FRESH_P2 });
    expect(byId.get(FRESH_CRASH_REPORT)?.freshness.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
    expect(queries.find((query) => query.table === "safety_crash_ingests")?.ops).toContainEqual({ verb: "eq", args: ["project_id", FRESH_P2] });
    expect([...byId.keys()]).toEqual([FRESH_CRASH_REPORT]);
  });

  it("preserves legacy receipt grace but detects a later report edit", async () => {
    const db = buildFreshnessDb();
    const project = freshnessProject(FRESH_P1, FRESH_WS, "Main Street corridor");
    const legacy = currentArtifactMetadata(project, GENERATED);
    delete legacy.generationWriteback;
    db.reports = [{ ...db.reports[0], id: "r-legacy", updated_at: "2026-10-20T12:05:00.000Z" }];
    db.report_artifacts = [{ id: "a-legacy", report_id: "r-legacy", generated_at: GENERATED, metadata_json: {
      ...legacy, sourceContext: { ...legacy.sourceContext as object, projectUpdatedAt: EARLIER },
    } }];
    expect((await load(db)).byId.get("r-legacy")?.freshness.label).toBe(PACKET_FRESHNESS_LABELS.CURRENT);
    db.reports[0].updated_at = LATER;
    expect((await load(db)).byId.get("r-legacy")?.freshness.label).toBe(PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED);
  });

  it.each(["wrong-id", "other-origin", "missing-receipt", "unmatched-revision", "missing-timestamp", "invalid-clock"])(
    "keeps a cycle-only packet unassessed without a comparable cycle record: %s", async (mode) => {
      const db = buildFreshnessDb();
      const source = trackRtpCycle(db);
      const artifact = db.report_artifacts[0].metadata_json as Record<string, unknown>;
      if (mode === "wrong-id") source.rtpCycleId = "another-cycle";
      if (mode === "other-origin") source.reportOrigin = "project_packet";
      if (mode === "missing-receipt") delete artifact.generationWriteback;
      // The plan's date is before the one the file saved, so they are not two states of one plan.
      if (mode === "unmatched-revision") db.rtp_cycles[0].updated_at = "2026-01-01T00:00:00.000Z";
      if (mode === "missing-timestamp") source.rtpCycleUpdatedAt = "";
      if (mode === "invalid-clock") source.rtpCycleUpdatedAt = db.rtp_cycles[0].updated_at = "corrupt";
      const row = (await load(db)).byId.get("r-current")!;
      expect(row.standing.state).toBe("unassessed");
      expect(row.freshness.detail).toContain("RTP cycle");
      expect(row.evaluation.sourceReviewDriftSummary.unassessedLabels).toContain("Linked RTP cycle cannot be verified");
    }
  );

  it("does not assess a cycle read from another workspace", async () => {
    const db = buildFreshnessDb();
    trackRtpCycle(db);
    db.rtp_cycles[0].workspace_id = "other-workspace";
    const row = (await load(db)).byId.get("r-current")!;
    expect(row.standing.state).toBe("unassessed");
    expect(row.evaluation.sourceReviewDriftSummary.unassessedLabels).toContain("Linked RTP cycle unavailable");
  });

  it("detects a linked cycle edit without changing unrelated packets", async () => {
    const db = buildFreshnessDb();
    // The appendix prints the date the plan was last saved.
    Object.assign(trackRtpCycle(db), { enabledSectionKeys: ["appendix_references"] });
    db.report_sections = [{ id: "s", report_id: "r-current", section_key: "appendix_references", title: "Appendix", enabled: true, sort_order: 0 }];
    expect((await load(db)).byId.get("r-current")?.standing.state).toBe("unassessed");
    db.rtp_cycles[0].updated_at = LATER;
    const result = await load(db);
    expect(result.byId.get("r-current")?.standing.state).toBe("stale");
    expect(result.byId.get("r-current")?.evaluation.sourceReviewDriftSummary.labels).toEqual(["Plan update date"]);
    expect(result.byId.get(FRESH_CRASH_REPORT)?.freshness.detail).toContain("Selected crash records");
    db.rtp_cycles = [];
    expect((await load(db)).byId.get("r-current")?.standing.state).toBe("unassessed");
  });

  it("bounds a selected report read and never includes an id from another workspace", async () => {
    const fake = createFakeSupabase(buildFreshnessDb());
    const result = await loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS, reportIds: ["r-current", "r-decoy"] });
    expect(result.entries.map((entry) => entry.reportId)).toEqual(["r-current"]);
    expect(fake.queries.find((query) => query.table === "reports")?.ops).toContainEqual({ verb: "in", args: ["id", ["r-current", "r-decoy"]] });
    expect(result.entries[0].latestArtifact?.metadata_json).toHaveProperty("generationWriteback");
    const empty = createFakeSupabase(buildFreshnessDb());
    expect(await loadReportPacketFreshness(empty.client, { workspaceId: FRESH_WS, reportIds: [] })).toEqual({
      entries: [],
      failures: [],
      reportsUnavailable: false,
    });
    expect(empty.queries).toEqual([]);
  });

  it.each([99, 100, 101, 501])("overlaps up to three batches at %i ids and keeps input order", async (size) => {
    const ids = Array.from({ length: size }, (_, index) => String(index));
    let active = 0;
    let peak = 0;
    let peakReports = 0;
    const client = { from: (table: string) => {
      let batch: string[] = [];
      const query = {
        select: () => query, eq: () => query, order: () => query, limit: () => query,
        contains: () => query,
        in: (_key: string, values: string[]) => { batch = values; return query; },
        range: async () => {
          peak = Math.max(peak, ++active);
          if (table === "reports") peakReports = Math.max(peakReports, active);
          await new Promise((resolve) => setTimeout(resolve, batch[0] === "0" ? 5 : 0));
          active--;
          const data = table === "reports" ? batch.map((id) => ({
            id, project_id: id, workspace_id: FRESH_WS, report_artifacts: [{ id, generated_at: GENERATED }],
          })) : [];
          return { data, count: data.length, error: null };
        },
      };
      return query;
    } };
    const result = await loadReportPacketFreshness(client, { workspaceId: FRESH_WS, reportIds: [...ids, "0"] });
    expect(peakReports).toBe(Math.min(3, Math.ceil(size / 100)));
    expect(peak).toBe(Math.min(3, 2 * Math.ceil(size / 100)));
    expect(result.entries.map((row) => row.reportId)).toEqual(ids);
    expect(result.failures).toEqual([]);
  });

  it("discards even the first metadata batch when a later check fails", async () => {
    const db = buildFreshnessDb();
    db.reports = Array.from({ length: 201 }, (_, index) => ({ ...db.reports[0], id: String(index) }));
    db.report_artifacts = db.reports.map(({ id }) => ({ id, report_id: id, generated_at: GENERATED, metadata_json: {} }));
    const failures = {};
    let reads = 0;
    Object.defineProperty(failures, "report_artifacts", { get: () => ++reads === 2 ? "middle denied" : undefined });
    const result = await loadReportPacketFreshness(createFakeSupabase(db, failures).client, { workspaceId: FRESH_WS });
    expect(result.failures).toEqual([expect.objectContaining({ label: "report packets", message: "middle denied" })]);
    expect(result.entries).toHaveLength(201);
    expect(result.entries.every(packetEvidenceUnavailable)).toBe(true);
  });

  it("reads selected ids in bounded batches without losing a later batch", async () => {
    const db = buildFreshnessDb();
    const template = db.reports[0];
    db.reports = Array.from({ length: 205 }, (_, index) => ({ ...template, id: `selected-${index}`, generated_at: null, latest_artifact_kind: null }));
    const ids = db.reports.map((row) => String(row.id));
    const fake = createFakeSupabase(db);
    const result = await loadReportPacketFreshness(fake.client, { workspaceId: FRESH_WS, reportIds: ids });
    expect(result.failures).toEqual([]);
    expect(result.entries.map((entry) => entry.reportId).sort()).toEqual(ids.sort());
    const filters = fake.queries.filter((query) => query.table === "reports").flatMap((query) => query.ops.filter((op) => op.verb === "in"));
    // One request per batch: the exact count ends each without a further empty page.
    expect(filters).toHaveLength(3);
    expect(filters.every((op) => (op.args[1] as string[]).length <= 100)).toBe(true);
  });

  it("keeps thrown and schema-pending evidence reads explicit", async () => {
    const failures = {};
    Object.defineProperty(failures, "safety_crash_ingests", { get: () => { throw new Error("transport interrupted"); } });
    const thrown = await load(buildFreshnessDb(), { failures });
    expect(thrown.byId.get("r-current")?.standing.state).toBe("unassessed");
    expect(thrown.result.failures).toEqual([expect.objectContaining({ message: "transport interrupted", pending: false })]);
    const pending = await load(buildFreshnessDb(), { failures: { reports: "column reports.metadata_json does not exist" } });
    expect(pending.result.entries).toEqual([]);
    expect(pending.result.failures).toEqual([expect.objectContaining({ pending: true })]);
  });

  it("refuses the prefix after a later reports page fails across selected batches", async () => {
    const db = buildFreshnessDb();
    const template = db.reports[0];
    db.reports = Array.from({ length: 101 }, (_, index) => ({ ...template, id: `selected-${index}` }));
    let reads = 0;
    const failures = {};
    Object.defineProperty(failures, "reports", { get: () => ++reads > 1 ? "later batch denied" : undefined });
    const result = await loadReportPacketFreshness(createFakeSupabase(db, failures).client, {
      workspaceId: FRESH_WS, reportIds: db.reports.map((row) => String(row.id)),
    });
    expect(reads).toBe(2);
    expect(result.entries).toEqual([]);
    expect(result.failures).toEqual([expect.objectContaining({ message: "later batch denied" })]);
  });

  it("checks saved comparison identity and leaves unverified live evidence unassessed", async () => {
    const selection = guidedReportSelectionFixture();
    const db = buildFreshnessDb();
    const project = freshnessProject(selection.payload.projectId, selection.payload.workspaceId, "Comparison project");
    db.projects = [project];
    db.reports = [{ ...db.reports[0], workspace_id: selection.payload.workspaceId, project_id: selection.payload.projectId,
      report_type: "analysis_summary", metadata_json: { guidedComparisonSelectionV1: selection } }];
    db.report_artifacts = [{ id: "a-guided", report_id: db.reports[0].id, generated_at: GENERATED,
      metadata_json: { ...currentArtifactMetadata(project, GENERATED), guidedComparisonSelectionV1: selection } }];
    const read = () => loadReportPacketFreshness(createFakeSupabase(db).client, { workspaceId: selection.payload.workspaceId });
    expect((await read()).entries[0].freshness.label).toBe("Comparison evidence unassessed");
    delete (db.report_artifacts[0].metadata_json as Record<string, unknown>).guidedComparisonSelectionV1;
    expect((await read()).entries[0].freshness).toMatchObject({ label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED,
      detail: "The saved guided comparison differs from the retained artifact." });
    db.reports[0].metadata_json = { guidedComparisonSelectionV1: { version: 999 } };
    expect((await read()).entries[0].standing.state).toBe("unassessed");
  });

  it.each(["reports", "safety_crash_ingests"])("refuses the prefix after a later %s page fails", async (table) => {
    const db = buildFreshnessDb();
    db.safety_crash_ingests.push(...Array.from({ length: 501 }, (_, index) => ({
      id: `i-${index}`, workspace_id: FRESH_WS, project_id: FRESH_P1, created_at: EARLIER,
    })));
    // A real second page: a counted read asks for no page it does not need.
    if (table === "reports") db.reports = Array.from({ length: 101 }, (_, index) => ({ ...db.reports[0], id: `r-${index}` }));
    let reads = 0;
    const failures = {};
    Object.defineProperty(failures, table, { get: () => ++reads > 1 ? "second page denied" : undefined });
    const { result, byId } = await load(db, { failures });
    expect(reads).toBe(2);
    expect(result.failures).toEqual([expect.objectContaining({ message: "second page denied", pending: false })]);
    if (table === "reports") expect(result.entries).toEqual([]);
    else {
      expect(result.entries).toHaveLength(6);
      expect(byId.get("r-current")?.standing.state).toBe("unassessed");
      expect(byId.get("r-edited")?.standing.state).toBe("stale");
    }
  });

  it("keeps unrelated project timestamps and other-workspace safety acquisitions from changing standing", async () => {
    const db = buildFreshnessDb();
    db.projects[0].updated_at = LATER;
    db.safety_crash_ingests.push({ id: "foreign", workspace_id: "other-workspace", project_id: FRESH_P1, created_at: LATER });
    expect((await load(db)).byId.get("r-current")?.standing.state).toBe("current");
    db.safety_crash_ingests.push({ id: "new-local", workspace_id: FRESH_WS, project_id: FRESH_P1, created_at: LATER });
    expect((await load(db)).byId.get("r-current")?.standing.state).toBe("current");
  });

});

describe("the freshness projections name real columns", () => {
  const schema = loadSchemaInventory();

  /** `table` columns and `embed(...)` children, checked against the migrations' own schema. */
  function unknownColumns(table: string, select: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = "";
    for (const ch of select) {
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      if (ch === "," && depth === 0) { parts.push(current.trim()); current = ""; } else current += ch;
    }
    if (current.trim()) parts.push(current.trim());
    return parts.flatMap((part) => {
      const open = part.indexOf("(");
      if (open === -1) {
        const column = /^\w+:(\w+)->\w+::text$/.exec(part)?.[1] ?? part;
        return schema.hasColumn(table, column) ? [] : [`${table}.${column}`];
      }
      const embedded = part.slice(0, open).split("!")[0];
      return unknownColumns(embedded, part.slice(open + 1, part.lastIndexOf(")")));
    });
  }

  it.each([
    ["reports", PACKET_FRESHNESS_REPORT_SELECT],
    ["safety_crash_ingests", PACKET_FRESHNESS_SAFETY_SELECT],
    ["funding_opportunity_safety_seeds", SS4A_SEED_STANDING_SELECT],
    ["projects", SS4A_SEED_STANDING_PROJECT_SELECT],
    ["safety_crash_ingests", SS4A_SEED_STANDING_ACQUISITION_SELECT],
    ["funding_opportunity_application_sections", SS4A_SEED_STANDING_SECTION_SELECT],
    ["funding_opportunity_section_drafts", SS4A_SEED_STANDING_DRAFT_SELECT],
  ])("%s: %s", (table, select) => {
    expect(schema.columns(table)?.size ?? 0).toBeGreaterThan(0);
    expect(unknownColumns(table, select)).toEqual([]);
  });
});
