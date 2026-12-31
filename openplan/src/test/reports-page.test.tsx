import { chapterPacket } from "./helpers/rtp-chapter-packet";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
vi.mock("server-only", () => ({}));
import { guidedReportSelectionFixture } from "@/test/fixtures/guided-report-evidence";
import { guidedReportDigest } from "@/lib/reports/guided-comparison-binding";
import { buildProjectJurisdictionReadinessExportPayload } from "@/lib/jurisdiction-readiness/payload";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { PROJECT_JURISDICTION_COLUMNS } from "@/lib/projects/project-jurisdiction";
import { render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REPORT_EVIDENCE_CASES } from "./helpers/report-evidence-cases";

const createClientMock = vi.fn();
const packetProjectionMock = vi.fn();
const retainedMatch = {
  localMatchNeedAmount: 100000, committedMatchAmount: 50000, recordedMatchRequirement: 50000,
  remainingMatchGap: 50000, latestContributionAt: "2026-03-28T19:00:00.000Z",
  awardMatches: [{ id: "award", posture: "secured", required: 50000, confirmed: 50000 }],
};
/** Live rows read by packet comparisons. */
let planTables: Db = {};
let unreadableComments = false;
vi.mock("@/lib/reports/packet-freshness-loader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/packet-freshness-loader")>();
  return { ...actual, loadReportPacketFreshness: async (_client: unknown, options: Parameters<typeof actual.loadReportPacketFreshness>[1]) => {
    const reports = await reportsOrderMock.mock.results[0]?.value;
    const projects = await projectsOrderMock.mock.results.at(-1)?.value;
    const artifacts = await reportArtifactsOrderMock();
    const safety = await safetyIngestOrderMock();
    const rows = (reports?.data ?? []).map((row: Record<string, unknown>) => ({ workspace_id: options.workspaceId, ...row }));
    const db: Db = { reports: rows,
      projects: (projects?.data ?? []).map((row: Record<string, unknown>) => ({ workspace_id: options.workspaceId, ...row })),
      report_artifacts: (artifacts?.data ?? []).map((row: Record<string, unknown>, index: number) => ({ id: `artifact-${index}`, ...row })),
      safety_crash_ingests: (safety?.data ?? []).map((row: Record<string, unknown>, index: number) => ({ id: `ingest-${index}`, workspace_id: options.workspaceId, ...row })),
      rtp_cycles: rows.flatMap((row: Record<string, unknown>) => Array.isArray(row.rtp_cycles) ? row.rtp_cycles : row.rtp_cycles ? [row.rtp_cycles] : []),
      ...planTables,
    };
    if (db.report_artifacts[0]?.report_id === "report-rtp-1") {
      Object.assign((db.report_artifacts[0].metadata_json as { sourceContext: object }).sourceContext, chapterPacket(db, rows[0], [], db.engagement_campaigns));
    }
    const fake = createFakeSupabase(db, artifacts?.error ? { reports: artifacts.error.message } : safety?.error ? { safety_crash_ingests: safety.error.message } : unreadableComments ? { engagement_items: "Comments unavailable" } : {});
    const result = await actual.loadReportPacketFreshness(fake.client, options);
    packetProjectionMock(fake.selects.reports);
    return result;
  } };
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const reportCreatorMock = vi.hoisted(() => vi.fn());

const reportsOrderMock = vi.fn();
const reportsEqMock = vi.fn(() => {
  let snapshot: { data: unknown[] | null; error: null } | undefined;
  const query = { order: () => query, range: async (from: number, to: number) => {
    snapshot ??= await reportsOrderMock();
    return { ...snapshot, data: snapshot?.data?.slice(from, to + 1) ?? null };
  } };
  return query;
});
const reportsSelectMock = vi.fn(() => ({ eq: reportsEqMock }));

const projectsOrderMock = vi.fn();
const projectsEqMock = vi.fn(() => ({ order: projectsOrderMock }));
const projectsSelectMock = vi.fn(() => ({ eq: projectsEqMock }));

const runsLimitMock = vi.fn();
const runsOrderMock = vi.fn(() => ({ limit: runsLimitMock }));
const runsEqMock = vi.fn(() => ({ order: runsOrderMock }));
const runsSelectMock = vi.fn(() => ({ eq: runsEqMock }));

const countyRunsLimitMock = vi.fn();
const countyRunsOrderMock = vi.fn(() => ({ limit: countyRunsLimitMock }));
const countyRunsEqMock = vi.fn(() => ({ order: countyRunsOrderMock }));
const countyRunsSelectMock = vi.fn(() => ({ eq: countyRunsEqMock }));

const modelingClaimDecisionsLimitMock = vi.fn();
const modelingClaimDecisionsOrderMock = vi.fn(() => ({ limit: modelingClaimDecisionsLimitMock }));
const modelingClaimDecisionsNotMock = vi.fn(() => ({ order: modelingClaimDecisionsOrderMock }));
const modelingClaimDecisionsEqMock = vi.fn(() => ({
  eq: modelingClaimDecisionsEqMock,
  not: modelingClaimDecisionsNotMock,
}));
const modelingClaimDecisionsSelectMock = vi.fn(() => ({ eq: modelingClaimDecisionsEqMock }));

const reportArtifactsOrderMock = vi.fn();
const reportArtifactsInMock = vi.fn(() => ({ order: reportArtifactsOrderMock }));
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const safetyIngestOrderMock = vi.fn();
const safetyIngestInMock = vi.fn(() => ({ order: safetyIngestOrderMock }));
const safetyIngestEqMock = vi.fn(() => ({ in: safetyIngestInMock }));
// The new-report flow's crash evidence read (KI-2026-08-31-015) is a second
// query on the same table, told apart by its projection.
const safetyEvidenceLimitMock = vi.fn();
const safetyEvidenceChain = {
  eq: vi.fn(() => safetyEvidenceChain),
  not: vi.fn(() => safetyEvidenceChain),
  order: vi.fn(() => ({ limit: safetyEvidenceLimitMock })),
};
const safetyIngestSelectMock = vi.fn((projection: string) =>
  projection === "project_id, created_at" ? { eq: safetyIngestEqMock } : safetyEvidenceChain
);

const fromMock = vi.fn((table: string) => {
  if (table === "workspaces") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({
    data: { time_zone: "America/Chicago" }, error: null,
  }) }) }) };
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "projects") {
    return { select: projectsSelectMock };
  }
  if (table === "runs") {
    return { select: runsSelectMock };
  }
  if (table === "county_runs") {
    return { select: countyRunsSelectMock };
  }
  if (table === "modeling_claim_decisions") {
    return { select: modelingClaimDecisionsSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "safety_crash_ingests") {
    return { select: safetyIngestSelectMock };
  }

  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

vi.mock("@/components/reports/report-creator", () => ({
  ReportCreator: (props: unknown) => {
    reportCreatorMock(props);
    return <div data-testid="report-creator" />;
  },
}));

import ReportsPage from "@/app/(app)/reports/page";

async function renderPage() {
  render(await ReportsPage({ searchParams: Promise.resolve({}) }));
}

describe("ReportsPage", () => {
  it.each(REPORT_EVIDENCE_CASES.flatMap((entry) =>
    ["evidence-backed", "no-evidence"].map((posture) => ({ ...entry, posture }))
  ))("filters actual report evidence: $label / $posture", async ({ metadata, supported, posture }) => {
    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: [{ report_id: "report-1", generated_at: "2026-03-28T20:00:00.000Z", metadata_json: metadata }],
      error: null,
    });
    render(await ReportsPage({ searchParams: Promise.resolve({ posture }) }));
    const card = screen.queryByRole("heading", { name: "Artifact-backed report" });
    if (metadata !== null && supported === (posture === "evidence-backed")) expect(card).toBeInTheDocument();
    else expect(card).toBeNull();
  });

  it.each(["retained", "changed selection", "invalid digest", "known source change", "first packet", "cleared selection"])(
    "keeps selected catalog evidence truthful: %s", async (basis) => {
      const saved = guidedReportSelectionFixture();
      saved.payload.workspaceId = "workspace-1";
      saved.payload.projectId = "project-1";
      saved.bindingSha256 = guidedReportDigest(saved.payload);
      const retained = structuredClone(saved);
      if (basis === "changed selection") {
        saved.payload.scenarioSet.title = "Changed retained selection";
        saved.bindingSha256 = guidedReportDigest(saved.payload);
      }
      if (basis === "invalid digest") saved.bindingSha256 = "f".repeat(64);
      reportsOrderMock.mockResolvedValueOnce({ data: [{ id: "report-1", workspace_id: "workspace-1", project_id: "project-1",
        rtp_cycle_id: null, title: "Selected retained packet", report_type: "analysis_summary", status: "generated",
        generated_at: basis === "first packet" ? null : "2026-03-28T20:00:00.000Z",
        latest_artifact_kind: basis === "first packet" ? null : "html", created_at: "2026-03-28T18:00:00.000Z",
        updated_at: basis === "known source change" ? "2026-03-29T20:00:00.000Z" : "2026-03-28T20:00:00.000Z",
        metadata_json: { guidedComparisonSelectionV1: basis === "cleared selection" ? null : saved },
        projects: { id: "project-1", name: "Synthetic project" }, rtp_cycles: null }], error: null });
      reportArtifactsOrderMock.mockResolvedValueOnce({ data: basis === "first packet" ? [] : [{ report_id: "report-1",
        generated_at: "2026-03-28T20:00:00.000Z", metadata_json: { guidedComparisonSelectionV1: retained,
          sourceContext: { evidenceChainSummary: { linkedRunCount: 4 }, scenarioSetLinks: [{
            comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 3 }],
          }] } } }], error: null });
      await renderPage();
      expect(reportsSelectMock).not.toHaveBeenCalledWith(expect.stringContaining("metadata_json"));
      expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("updated_at, metadata_json,"));
      expect(fromMock.mock.calls.every(([table]) => !["model_run_artifacts", "model_run_kpis", "model_run_stages"].includes(table))).toBe(true);
      expect(screen.queryByText("Current / ready")).not.toBeInTheDocument();
      expect(screen.queryByText("Evidence chain current")).not.toBeInTheDocument();
      if (basis === "retained") {
        expect(screen.getByText("Selected comparison live evidence is unassessed")).toBeInTheDocument();
        expect(screen.getAllByText("Comparison evidence unassessed").length).toBeGreaterThan(0);
        expect(screen.getByText(/Next action: open this report and review the unassessed comparison evidence/)).toBeInTheDocument();
        expect(screen.queryByText("Release review ready")).not.toBeInTheDocument();
        expect(screen.queryByText(/Changed sources:/)).not.toBeInTheDocument();
        expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
        expect(screen.getByText(/Grant release review: Modeling evidence unassessed/)).toBeInTheDocument();
        expect(screen.queryByText(/Grant release review: Appears decision-ready/)).not.toBeInTheDocument();
      } else if (basis === "invalid digest") {
        expect(screen.getByText("Saved comparison binding is invalid")).toBeInTheDocument();
      } else if (basis === "first packet") {
        expect(screen.getByText("No generated packet yet")).toBeInTheDocument();
      } else {
        expect(screen.getByText("Changed source context")).toBeInTheDocument();
        expect(screen.getByText(/Grant release review: Refresh recommended/)).toBeInTheDocument();
        expect(screen.getByText(basis === "known source change" ? /Changed sources: Report metadata/ : /Changed sources: Selected guided comparison/)).toBeInTheDocument();
      }
    }
  );

  beforeEach(() => {
    const scope = { workspace_id: "workspace-1", project_id: "project-1" };
    planTables = {
      project_funding_profiles: [{ ...scope, id: "profile", local_match_need_amount: 100000 }],
      funding_awards: [{ ...scope, id: "award", currency_code: null, latest_handoff_revision_id: null, current_handoff_revision_id: null, match_posture: "secured", match_amount: 50000 }],
      award_contributions: [{ workspace_id: scope.workspace_id, id: "entry", award_id: "award", recorded_at: retainedMatch.latestContributionAt,
        form: "cash", contributor: "County", reference: null, evidence: "Letter", corrects: null, reason: null,
        withdrawn: false, received_on: null, status: "confirmed", currency_code: "USD", amount: "50000.00", received_amount: "0.00" }],
    };
    unreadableComments = false;
    vi.clearAllMocks();
    reportCreatorMock.mockReset();

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: {
        workspace_id: "workspace-1",
        role: "member",
      },
      workspace: {
        id: "workspace-1",
        name: "OpenPlan QA",
      },
    });

    reportsOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          workspace_id: "workspace-1",
          project_id: "project-1",
          rtp_cycle_id: null,
          title: "Artifact-backed report",
          report_type: "project_status",
          status: "generated",
          summary: "Report with a real packet artifact.",
          generated_at: null,
          latest_artifact_kind: "html",
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T21:10:00.000Z",
          projects: {
            id: "project-1",
            name: "Downtown Mobility Plan",
          },
          rtp_cycles: null,
        },
      ],
      error: null,
    });

    projectsOrderMock.mockResolvedValue({
      data: [
        {
          jurisdiction_context: null,
          id: "project-1",
          workspace_id: "workspace-1",
          name: "Downtown Mobility Plan",
        },
      ],
      error: null,
    });

    runsLimitMock.mockResolvedValue({ data: [], error: null });

    countyRunsLimitMock.mockResolvedValue({
      data: [
        {
          id: "county-run-1",
          workspace_id: "workspace-1",
          run_name: "Nevada County assignment screening",
          geography_label: "Nevada County, CA",
          stage: "validated-screening",
          updated_at: "2026-04-24T17:00:00.000Z",
          // A confirmed rules-v4 pass, so the stored screening tier is shown.
          basis_rules_version: 4,
          basis_outcome: "pass",
          basis_evidence_write: "recorded",
          basis_reasons: [],
        },
      ],
      error: null,
    });

    modelingClaimDecisionsLimitMock.mockResolvedValue({
      data: [
        {
          county_run_id: "county-run-1",
          claim_status: "screening_grade",
          status_reason: "Critical APE remains screening-grade.",
          validation_summary_json: { passed: 4, warned: 1, failed: 0 },
          decided_at: "2026-04-24T17:10:00.000Z",
        },
      ],
      error: null,
    });

    reportArtifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            sourceContext: {
              evidenceChainSummary: {
                linkedRunCount: 2,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 2,
                totalProjectRecordCount: 4,
                engagementLabel: "Active",
                engagementItemCount: 3,
                engagementReadyForHandoffCount: 2,
                stageGateLabel: "Complete",
                stageGatePassCount: 2,
                stageGateHoldCount: 0,
                stageGateBlockedGateLabel: null,
              },
              scenarioSetLinks: [
                {
                  scenarioSetId: "scenario-set-1",
                  scenarioSetTitle: "Downtown alternatives",
                  baselineLabel: "Existing conditions",
                  comparisonSnapshots: [
                    {
                      comparisonSnapshotId: "comparison-1",
                      status: "ready",
                      candidateEntryLabel: "Protected bike package",
                      indicatorDeltaCount: 4,
                      updatedAt: "2026-03-28T19:50:00.000Z",
                    },
                  ],
                },
              ],
              projectFundingSnapshot: {
                capturedAt: "2026-03-28T19:45:00.000Z",
                projectUpdatedAt: "2026-03-28T19:40:00.000Z",
                latestSourceUpdatedAt: "2026-03-28T19:45:00.000Z",
                fundingNeedAmount: 1200000,
                ...retainedMatch,
                committedFundingAmount: 300000,
                likelyFundingAmount: 400000,
                totalPotentialFundingAmount: 700000,
                remainingFundingGap: 900000,
                unfundedAfterLikelyAmount: 500000,
                requestedReimbursementAmount: 0,
                paidReimbursementAmount: 0,
                outstandingReimbursementAmount: 0,
                draftReimbursementAmount: 0,
                uninvoicedAwardAmount: 300000,
                nextObligationAt: null,
                awardRiskCount: 0,
                awardCount: 1,
                opportunityCount: 2,
                openOpportunityCount: 2,
                pursuedOpportunityCount: 1,
                awardedOpportunityCount: 0,
                closingSoonOpportunityCount: 0,
                reimbursementPacketCount: 0,
                status: "partially_funded",
                label: "Partially funded",
                reason: "Committed awards cover part of the need, but a gap remains.",
                pipelineStatus: "partially_covered",
                pipelineLabel: "Gap remains",
                pipelineReason: "Pursued opportunities still do not close the gap.",
                reimbursementStatus: "not_started",
                reimbursementLabel: "Reimbursement not started",
                reimbursementReason: "No reimbursement records exist yet.",
                hasTargetNeed: true,
                coverageRatio: 0.25,
                pipelineCoverageRatio: 0.58,
                reimbursementCoverageRatio: 0,
                paidReimbursementCoverageRatio: 0,
              },
            },
          },
        },
      ],
      error: null,
    });

    safetyIngestOrderMock.mockResolvedValue({ data: [], error: null });
    safetyEvidenceLimitMock.mockResolvedValue({ data: [], error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it.each(["current", "changed", "unavailable", "untracked", "legacy", "writeback"] as const)(
    "carries jurisdiction assessment into the catalog: %s", async (state) => {
      const at = "2026-10-18T00:00:00Z";
      const project = { id: "project-1", name: "Synthetic jurisdiction project", jurisdiction_context: null, place_country_code: "US" };
      const snapshot = buildProjectJurisdictionReadinessExportPayload(project, jurisdictionReadinessRegistrySha256());
      projectsOrderMock.mockResolvedValueOnce({ data: [state === "changed" ? { ...project, place_country_code: "CA" } : project], error: null });
      reportsOrderMock.mockResolvedValueOnce({ data: [{ id: "report-1", workspace_id: "workspace-1", project_id: "project-1",
        title: "Synthetic jurisdiction packet", report_type: "project_status", status: "generated", summary: null,
        latest_artifact_kind: "html", generated_at: at, updated_at: at, created_at: at, projects: project, rtp_cycles: null }], error: null });
      reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{ report_id: "report-1", generated_at: at, metadata_json: {
        ...(state === "writeback" ? { generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: "2026-10-17T00:00:00Z" } } : {}),
        sourceContext: { evidenceChainSummary: { linkedRunCount: 1 }, ...(state === "changed" ? { projectFundingSnapshot: { fundingNeedAmount: 100 } } : {}), ...(state === "untracked" ? {} : {
          jurisdictionReadiness: state === "unavailable" ? { ...snapshot, payloadSha256: "f".repeat(64) }
            : state === "legacy" ? { ...snapshot, schema: "historical.v3" } : snapshot }) } } }], error: null });
      await renderPage();
      expect(projectsSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
      expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"));
      expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({
        reportGuidanceByProject: expect.objectContaining({
          "project-1": expect.objectContaining({
            currentPacketCount: state === "current" ? 1 : 0,
            unassessedPacketCount: ["unavailable", "untracked", "legacy"].includes(state) ? 1 : 0,
            refreshRecommendedCount: ["changed", "writeback"].includes(state) ? 1 : 0,
            unavailablePacketCount: 0,
            noPacketCount: 0,
          }),
        }),
      }));
      if (state === "current") expect(screen.getByText("Current / ready")).toBeInTheDocument();
      else {
        expect(screen.queryByText("Current / ready")).not.toBeInTheDocument();
        expect(screen.queryByText("Evidence chain current")).not.toBeInTheDocument();
        if (state === "changed") {
          expect(screen.getByText("Changed sources: Jurisdiction inputs.")).toBeInTheDocument();
          expect(screen.getByText("Open the report for the full comparison.")).toBeInTheDocument();
          expect(screen.getByText("Funding is compared in the report.")).toBeInTheDocument();
          expect(screen.queryByText(/1 source area needs review/i)).toBeNull();
          expect(screen.getAllByText("Refresh recommended").length).toBeGreaterThan(0);
          expect(screen.getAllByText(/Project jurisdiction context or registry inputs changed/).length).toBeGreaterThan(0);
          expect(screen.getByText(/Next action: open this report and regenerate the packet/)).toBeInTheDocument();
        }
        else {
          expect(screen.queryByText(/Changed sources:/)).not.toBeInTheDocument();
          if (state === "writeback") expect(screen.getByText("Packet completion needs review")).toBeInTheDocument();
          else {
            expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
            expect(screen.getByText(/Next action: open this report and review the unassessed source evidence/)).toBeInTheDocument();
            expect(screen.queryByText("Release review ready")).not.toBeInTheDocument();
            expect(screen.queryByText(/Next action:.*regenerate/)).not.toBeInTheDocument();
          }
        }
      }
    });

  it.each(["current", "live-crash-failed", "retained-crash-failed", "jur-unavailable-new-safety", "jur-untracked-new-safety", "jur-unavailable-writeback", "jur-untracked-writeback", "complete-writeback"])(
    "keeps catalog packet and grant guidance consistent for mixed/failure state: %s", async (state) => {
      const at = "2026-10-18T00:00:00Z";
      const project = { id: "project-1", name: "Synthetic source review", jurisdiction_context: null };
      const jurisdiction = buildProjectJurisdictionReadinessExportPayload(project, jurisdictionReadinessRegistrySha256());
      const updatedAt = state === "complete-writeback" ? "2026-10-18T01:00:00Z" : at;
      projectsOrderMock.mockResolvedValueOnce({ data: [project], error: null });
      reportsOrderMock.mockResolvedValueOnce({ data: [{ id: "report-1", workspace_id: "workspace-1", project_id: "project-1",
        title: "Synthetic source review packet", report_type: "project_status", status: "generated", summary: null,
        rtp_cycle_id: null, latest_artifact_kind: "html", generated_at: at, updated_at: updatedAt, created_at: at, projects: project }], error: null });
      reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{ report_id: "report-1", generated_at: at, metadata_json: {
        ...(state.includes("writeback") ? { generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: state === "complete-writeback" ? updatedAt : "2026-10-17T00:00:00Z" } } : {}),
        sourceContext: { evidenceChainSummary: { linkedRunCount: 1 },
          ...(state.includes("untracked") ? {} : { jurisdictionReadiness: state.includes("unavailable") ? { ...jurisdiction, payloadSha256: "f".repeat(64) } : jurisdiction }),
          ...(state === "retained-crash-failed" ? { safetyEvidenceReadStatus: "failed" } : {}),
          scenarioSetLinks: [{ comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 3 }] }],
        } } }], error: null });
      if (state === "live-crash-failed") safetyIngestOrderMock.mockResolvedValueOnce({ data: null, error: { message: "Synthetic crash query denied" } });
      if (state.includes("new-safety")) safetyIngestOrderMock.mockResolvedValueOnce({ data: [{ project_id: "project-1", created_at: "2026-10-19T00:00:00Z" }], error: null });
      await renderPage();
      expect(projectsSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
      expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"));
      if (state === "current" || state === "complete-writeback") {
        expect(screen.getByText("Current / ready")).toBeInTheDocument();
        expect(screen.getByText(/Grant release review: Appears decision-ready/)).toBeInTheDocument();
      } else if (state.includes("writeback")) {
        expect(screen.getAllByText("Refresh recommended").length).toBeGreaterThan(0);
        expect(screen.getByText(/Grant release review: Refresh recommended/)).toBeInTheDocument();
        expect(screen.getByText(/Next action: open this report and regenerate the packet/)).toBeInTheDocument();
        expect(screen.getAllByText(state.includes("unavailable") ? /jurisdiction assessment could not be checked/ : /historical packet did not track/).length).toBeGreaterThan(0);
        expect(screen.getByRole("link", { name: /^Needs refresh\s*1$/ })).toBeInTheDocument();
        expect(screen.getByText("Packet completion needs review")).toBeInTheDocument();
      } else {
        expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
        expect(screen.getByText(/Grant release review: Modeling evidence unassessed/)).toBeInTheDocument();
        expect(screen.getByText(/Next action: open this report and review the unassessed source evidence/)).toBeInTheDocument();
        expect(screen.queryByText(/Changed sources:|should be refreshed/)).not.toBeInTheDocument();
        expect(screen.queryByText("Current / ready")).not.toBeInTheDocument();
        expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
      }
    });

  const at = "2026-10-18T00:00:00Z";
  const project = { id: "project-1", name: "Synthetic funding review", jurisdiction_context: null };
  /** Finished packets whose compared sources match. All but "no-funding" saved their funding, fully covered. "sign-off" is older and has a blocked gate. */
  const fundingRows = (ids: string[]) => {
    planTables.project_funding_profiles[0].local_match_need_amount = 50000;
    const row = (id: string) => ({ id, workspace_id: "workspace-1", project_id: "project-1", title: `Packet ${id}`, report_type: "project_status",
      status: "generated", summary: null, rtp_cycle_id: null, latest_artifact_kind: "html", generated_at: at, updated_at: id === "sign-off" ? "2026-10-17T00:00:00Z" : at, created_at: at, projects: project });
    projectsOrderMock.mockResolvedValueOnce({ data: [project], error: null });
    reportsOrderMock.mockResolvedValueOnce({ data: ids.map(row), error: null });
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: ids.map((id) => ({ report_id: id, generated_at: at, metadata_json: { sourceContext: {
      evidenceChainSummary: { linkedRunCount: 1, ...(id === "sign-off" ? { stageGateHoldCount: 1, stageGateBlockedGateLabel: "Funding gate" } : {}) },
      jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload(project, jurisdictionReadinessRegistrySha256()),
      ...(id !== "no-funding" ? { projectFundingSnapshot: { ...retainedMatch, localMatchNeedAmount: 50000, remainingMatchGap: 0,
        fundingNeedAmount: 100000, awardCount: 1,
        unfundedAfterLikelyAmount: 0, outstandingReimbursementAmount: 0, uninvoicedAwardAmount: 0 } } : {}) } } })), error: null });
  };

  it.each([
    { freshness: undefined, rows: ["with-funding", "no-funding"] },
    { freshness: "current", rows: ["no-funding"] },
    { freshness: "funding", rows: ["with-funding"] },
  ])("uses one meaning of current in the figures, filters, rows and queue ($freshness)", async ({ freshness, rows }) => {
    fundingRows(["with-funding", "no-funding"]);
    render(await ReportsPage({ searchParams: Promise.resolve({ freshness }) }));
    expect(document.body).toHaveTextContent("1 current");
    expect(screen.getByRole("link", { name: /^Packet current\s*1$/ })).toHaveAttribute("href", "/reports?freshness=current");
    expect(screen.getByRole("link", { name: /^Funding not checked\s*1$/ })).toHaveAttribute("href", "/reports?freshness=funding");
    expect(screen.queryAllByRole("heading", { name: /^Packet (with|no)-funding$/ }).map((heading) => heading.textContent))
      .toEqual(rows.map((id) => `Packet ${id}`));
    if (freshness === "funding") expect(document.body).toHaveTextContent("Showing 1 of 2 reports. Filtered by: Funding not checked.");
    // The queue offers the unchecked packet, and leaves the current one out.
    expect(screen.getByText("First action: compare funding for Packet with-funding")).toBeInTheDocument();
    expect(screen.queryByText(/First action: .* Packet no-funding/)).toBeNull();
  });

  it("queues a packet awaiting sign-off ahead of newer ones whose funding was only not compared", async () => {
    fundingRows(["a", "b", "c", "d", "e", "sign-off"]);
    await renderPage();
    expect(screen.getByText("Queued").parentElement).toHaveTextContent("Queued6");
    expect(screen.getAllByText(/^First action: /).map((action) => action.textContent)).toEqual([
      "First action: check sign-off for Packet sign-off",
      ...["a", "b", "c", "d"].map((id) => `First action: compare funding for Packet ${id}`),
    ]);
  });

  it("sends a withdrawn match to refresh even when the other funding sources still need review", async () => {
    fundingRows(["with-funding"]);
    planTables.award_contributions.push({ ...planTables.award_contributions[0], id: "withdrawal",
      corrects: "entry", reason: "Canceled", withdrawn: true, recorded_at: "2026-10-19T00:00:00Z" });
    await renderPage();
    expect(document.body).toHaveTextContent("Changed sources: Match contributions.");
    expect(screen.getAllByText("Refresh recommended").length).toBeGreaterThan(0);
    expect(screen.queryByText("Checked sources match")).toBeNull();
    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({ reportGuidanceByProject: expect.objectContaining({
      "project-1": expect.objectContaining({ currentPacketCount: 0, refreshRecommendedCount: 1 }) }) }));
  });

  it("does not call a report ready when only its funding is unchecked", async () => {
    fundingRows(["with-funding"]);
    await renderPage();
    // Once on the row and once in the queue.
    expect(screen.getAllByText("Funding not checked here. Open the report to compare it.")).toHaveLength(2);
    expect(screen.getByText("Checked sources match")).toHaveAttribute("data-tone", "neutral");
    expect(document.body).not.toHaveTextContent(/Release review ready|Current \/ ready|Evidence chain current|run release review/);
    expect(document.body).toHaveTextContent("0 current");
    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({ reportGuidanceByProject: expect.objectContaining({
      "project-1": expect.objectContaining({ currentPacketCount: 0, unassessedPacketCount: 1 }) }) }));
  });

  it("flags a retained jurisdiction snapshot after the live context changes", async () => {
    const oldProject = { id: "project-1", jurisdiction_context: null, place_country_code: "US" };
    const snapshot = buildProjectJurisdictionReadinessExportPayload(oldProject, jurisdictionReadinessRegistrySha256());
    projectsOrderMock.mockResolvedValueOnce({ data: [{ ...oldProject, name: "Downtown Mobility Plan", place_country_code: "CA" }], error: null });
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{ report_id: "report-1", generated_at: "2026-10-18T00:00:00Z", metadata_json: { sourceContext: { jurisdictionReadiness: snapshot } } }], error: null });
    render(await ReportsPage({ searchParams: Promise.resolve({}) }));
    expect(projectsSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
      expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"));
    expect(screen.getAllByText(/Project jurisdiction context or registry inputs changed/).length).toBeGreaterThan(0);
  });

  it("prints registry and file times on the same workspace calendar", async () => {
    render(await ReportsPage({ searchParams: Promise.resolve({}) }));
    expect(document.body.textContent).toContain("Updated Mar 28, 2026, 4:10 PM CDT");
    expect(document.body.textContent).toContain("Generated Mar 28, 2026, 3:00 PM CDT");
    expect(screen.getByText("Uncovered $500,000, not counting local match")).toBeInTheDocument();
  });

  it.each([true, false])("offers the first report only with a project (has one: %s)", async (hasProject) => {
    reportsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    if (!hasProject) projectsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    await renderPage();
    expect(screen.getByText("No reports yet")).toBeInTheDocument();
    expect(Boolean(screen.queryByRole("link", { name: "Create a report" }))).toBe(hasProject);
  });

  it("keeps the workspace report registry readable without offering viewer writes", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({
      membership: { workspace_id: "workspace-1", role: "viewer" },
      workspace: { name: "OpenPlan QA" },
    });
    await renderPage();
    expect(screen.getAllByText("Artifact-backed report").length).toBeGreaterThan(0);
    expect(reportCreatorMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Create a report" })).toBeNull();
    // Reading the status report needs no write role.
    expect(screen.getByRole("link", { name: "Project status report" })).toHaveAttribute("href", "/reports/project-status");
  });

  it("keeps a failed artifact comparison unavailable instead of current", async () => {
    const generatedAt = "2026-10-18T00:00:00Z";
    reportsOrderMock.mockResolvedValueOnce({ data: [{
      id: "report-1", workspace_id: "workspace-1", project_id: "project-1",
      rtp_cycle_id: null, title: "Artifact-backed report", report_type: "project_status",
      status: "generated", summary: "Saved packet", generated_at: generatedAt,
      latest_artifact_kind: "pdf", updated_at: generatedAt, created_at: generatedAt,
      projects: { id: "project-1", name: "Downtown Mobility Plan" }, rtp_cycles: null,
    }], error: null });
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "Artifact read failed" } });
    await renderPage();
    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({
      reportGuidanceByProject: expect.objectContaining({
        "project-1": expect.objectContaining({
          currentPacketCount: 0, unavailablePacketCount: 1, unassessedPacketCount: 0, noPacketCount: 0,
        }),
      }),
    }));
    expect(screen.getAllByText(/retained packet.*could not be (read|checked)/i).length).toBeGreaterThan(0);
    expect(screen.queryByText("Current / ready")).not.toBeInTheDocument();
    expect(screen.getByText("Retained packet evidence is unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No evidence chain captured")).not.toBeInTheDocument();
    expect(screen.queryByText(/Regenerate it before citing/)).not.toBeInTheDocument();
  });

  it.each([
    { label: "JSON null", metadata: null },
    { label: "scalar", metadata: "not a record" },
    { label: "array", metadata: [{ sourceContext: {} }] },
  ])("withholds absence and totals when retained metadata is $label", async ({ metadata }) => {
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{
      report_id: "report-1", generated_at: "2026-03-28T20:00:00Z", metadata_json: metadata,
    }], error: null });
    await renderPage();
    expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"));
    expect(screen.getByText("Retained packet evidence is unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No evidence chain captured")).toBeNull();
    expect(screen.queryByText(/Regenerate it before citing|No funding snapshot on the latest packet/)).toBeNull();
    expect(screen.getAllByText("Awaiting sign-off").find((label) => label.closest(".figure-row-item"))?.closest(".figure-row-item")).toHaveTextContent("Not available");
    expect(screen.getByRole("link", { name: /^All reports\s*1$/ })).toBeInTheDocument();
    for (const label of ["With evidence", "With comparisons", "Awaiting sign-off", "No evidence attached"]) {
      expect(screen.getAllByText(label).find((entry) => entry.closest("a"))?.closest("a")).toHaveTextContent("Unavailable");
    }
  });

  it("keeps known matches in a mixed catalog without counting unavailable reports as empty", async () => {
    const at = "2026-03-28T20:00:00Z";
    reportsOrderMock.mockResolvedValueOnce({ error: null, data: ["Known", "Unreadable", "Empty"].map((title) => ({
      id: title, title, workspace_id: "workspace-1", project_id: "project-1", rtp_cycle_id: null,
      report_type: "project_status", status: "generated", generated_at: at,
      latest_artifact_kind: "html", updated_at: at, created_at: at,
    })) });
    reportArtifactsOrderMock.mockResolvedValueOnce({ error: null, data: [
      { report_id: "Known", generated_at: at, metadata_json: { sourceContext: { evidenceChainSummary: { linkedRunCount: 2 } } } },
      { report_id: "Unreadable", generated_at: at, metadata_json: null },
      { report_id: "Empty", generated_at: at, metadata_json: {} },
    ] });
    render(await ReportsPage({ searchParams: Promise.resolve({ posture: "no-evidence" }) }));
    expect(screen.getByRole("link", { name: /^All reports\s*3$/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^With evidence\s*1 known$/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^No evidence attached\s*1 known$/ })).toBeInTheDocument();
    expect(screen.getByText(/Evidence filters omit reports/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Empty" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Unreadable" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Known" })).toBeNull();
  });

  it("keeps readable metadata without a captured chain distinct from an unreadable packet", async () => {
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{
      report_id: "report-1", generated_at: "2026-03-28T20:00:00Z", metadata_json: { sourceContext: {} },
    }], error: null });
    await renderPage();
    expect(screen.getByText("No evidence chain captured")).toBeInTheDocument();
    expect(screen.getByText(/Regenerate it before citing/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^No evidence attached\s*1$/ })).toBeInTheDocument();
    expect(screen.getAllByText("Awaiting sign-off").find((label) => label.closest(".figure-row-item"))?.closest(".figure-row-item")?.querySelector("[data-figure]")).toHaveTextContent(/^0$/);
  });

  it("labels a campaign status report without a project as an engagement report", async () => {
    reportsOrderMock.mockResolvedValueOnce({ data: [{
      id: "report-1", workspace_id: "workspace-1", project_id: null, rtp_cycle_id: null, engagement_campaign_id: "campaign-1",
      title: "Listening report", report_type: "project_status", status: "draft", summary: null, generated_at: null,
      latest_artifact_kind: null, updated_at: "2026-03-28T20:00:00Z", created_at: "2026-03-28T20:00:00Z", projects: null, rtp_cycles: null,
      engagement_campaigns: { id: "campaign-1", title: "Safer crossings" },
    }], error: null });
    await renderPage();
    const row = screen.getByRole("heading", { name: "Listening report" }).closest("a");
    expect(row).toHaveTextContent("Engagement report");
    expect(row).not.toHaveTextContent("Project Status Packet");
  });

  it("does not tell a new campaign packet to regenerate, call it historical, or call its comments unchanged", async () => {
    // The list never reads the campaign, so comments added after 20:00 would not show here.
    const at = "2026-03-28T20:00:00Z";
    reportsOrderMock.mockResolvedValueOnce({ data: [{
      id: "report-1", workspace_id: "workspace-1", project_id: null, rtp_cycle_id: null, engagement_campaign_id: "campaign-1",
      title: "What we heard", report_type: "analysis_summary", status: "generated", summary: null, generated_at: at,
      latest_artifact_kind: "pdf", updated_at: at, created_at: at, projects: null, rtp_cycles: null,
      engagement_campaigns: { id: "campaign-1", title: "Safer crossings" },
    }], error: null });
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{ report_id: "report-1", generated_at: at, metadata_json: {
      sourceContext: { engagementCampaignId: "campaign-1", engagementItemCount: 4 },
      generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: at },
    } }], error: null });
    await renderPage();
    expect(screen.getByRole("heading", { name: "What we heard" })).toBeInTheDocument();
    expect(screen.getByText("Sources not compared here")).toBeInTheDocument();
    expect(screen.getAllByText("Campaign comments were not compared with this packet, so a change cannot be ruled out.").length).toBeGreaterThan(0);
    const row = screen.getByRole("heading", { name: "What we heard" }).closest("a")!;
    expect(row).toHaveTextContent("Source evidence unassessed");
    expect(row).not.toHaveTextContent(/No source changes found|Packet current|Current \/ ready/);
    // The count of current packets on the page leaves this one out.
    expect(screen.getByRole("link", { name: /Packet current/ })).toHaveTextContent(/Packet current\s*0$/);
    expect(screen.queryByText("No evidence chain captured")).toBeNull();
    expect(screen.queryByText(/Regenerate it before citing|historical packet did not track/)).toBeNull();
  });

  it("does not treat an unselected acquisition as selected-source drift", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-1",
          workspace_id: "workspace-1",
          project_id: "project-1",
          rtp_cycle_id: null,
          title: "Safety evidence packet",
          report_type: "project_status",
          status: "generated",
          summary: "Packet generated before the latest crash acquisition.",
          generated_at: null,
          latest_artifact_kind: "html",
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T19:00:00.000Z",
          projects: { id: "project-1", name: "Downtown Mobility Plan" },
          rtp_cycles: null,
        },
      ],
      error: null,
    });
    safetyIngestOrderMock.mockResolvedValueOnce({
      data: [{ project_id: "project-1", created_at: "2026-03-29T12:00:00.000Z" }],
      error: null,
    });

    await renderPage();

    expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
    expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Changed sources: Crash evidence/i)).not.toBeInTheDocument();

  });

  it("does not call a packet current when its own crash evidence read failed", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: [{
        id: "report-1",
        workspace_id: "workspace-1",
        project_id: "project-1",
        rtp_cycle_id: null,
        title: "Safety read failure packet",
        report_type: "project_status",
        status: "generated",
        summary: "Packet with an unreadable safety section.",
        generated_at: null,
        latest_artifact_kind: "html",
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T19:00:00.000Z",
        projects: { id: "project-1", name: "Downtown Mobility Plan" },
        rtp_cycles: null,
      }],
      error: null,
    });
    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: [{
        report_id: "report-1",
        generated_at: "2026-03-28T20:00:00.000Z",
        metadata_json: {
          sourceContext: {
            jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload({ id: "project-1", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()),
            projectUpdatedAt: "2026-03-28T19:00:00.000Z",
            safetyEvidenceReadStatus: "failed",
          },
        },
      }],
      error: null,
    });

    await renderPage();

    expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
    expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
    expect(screen.getAllByText(/recorded a failed project crash-evidence read/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Changed sources:/)).not.toBeInTheDocument();
    expect(screen.queryByText("Current / ready")).not.toBeInTheDocument();
  });

  it("keeps artifact-backed reports in regenerate posture when report generated_at is null", async () => {
    await renderPage();

    expect(screen.getAllByText(/Artifact-backed report/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Refresh recommended/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Open the report for the full comparison.")).toBeInTheDocument();
    expect(screen.getByText(/Changed sources: Report metadata\./i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/^Next action: open this report and regenerate the packet\./i).length
    ).toBeGreaterThan(0);

    const reportLink = screen.getAllByText(/Artifact-backed report/i)[0]?.closest("a");
    expect(reportLink).toHaveAttribute("href", "/reports/report-1#drift-since-generation");
    expect(screen.queryByText(/Next action: open this report and generate the first packet\./i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Generated/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Open gap resolution/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Open gap resolution/i)).toBeInTheDocument();
    expect(screen.getByText(/in Grants/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Grant release review/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Refresh recommended/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Suggested Monitor/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/planning support only, not proof of award likelihood or a replacement for funding-source review/i).length
    ).toBeGreaterThan(0);
    expect(reportCreatorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelingCountyRuns: [
          expect.objectContaining({
            id: "county-run-1",
            runName: "Nevada County assignment screening",
            claimStatus: "screening_grade",
            statusReason: "Critical APE remains screening-grade.",
          }),
        ],
      })
    );
  });

  it("shows a stored county tier the rules-v4 basis does not support as prototype-only", async () => {
    // KI-2026-10-12-001: a row written by the retired 30 percent gate still says
    // screening_grade. With no rules-v4 outcome on the run, the creator must
    // be offered prototype-only, never the stored tier.
    countyRunsLimitMock.mockResolvedValue({
      data: [
        {
          id: "county-run-1",
          workspace_id: "workspace-1",
          run_name: "Nevada County assignment screening",
          geography_label: "Nevada County, CA",
          stage: "validated-screening",
          updated_at: "2026-04-24T17:00:00.000Z",
          basis_rules_version: null,
          basis_outcome: null,
          basis_evidence_write: null,
          basis_reasons: null,
        },
      ],
      error: null,
    });

    await renderPage();

    expect(countyRunsSelectMock).toHaveBeenCalledWith(
      "id, workspace_id, run_name, project_id, geography_label, stage, updated_at, basis_rules_version:validation_summary_json->validation_rules_version, basis_outcome:validation_summary_json->model_validation_assessment->>scientific_outcome, basis_evidence_write:validation_summary_json->model_validation_assessment->>validation_evidence_write, basis_reasons:validation_summary_json->model_validation_assessment->reasons"
    );
    expect(reportCreatorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelingCountyRuns: [
          expect.objectContaining({
            id: "county-run-1",
            claimStatus: "prototype_only",
            statusReason: expect.stringMatching(/^Not assessed: this run has no rules-v4 scientific outcome\./),
          }),
        ],
      })
    );
  });

  it("routes current report queue actions into Grants OS when funding follow-through is the real next move", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-1",
          workspace_id: "workspace-1",
          project_id: "project-1",
          rtp_cycle_id: null,
          title: "Artifact-backed report",
          report_type: "project_status",
          status: "generated",
          summary: "Report with a real packet artifact.",
          generated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T19:30:00.000Z",
          projects: {
            id: "project-1",
            name: "Downtown Mobility Plan",
          },
          rtp_cycles: null,
        },
      ],
      error: null,
    });

    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            sourceContext: {
              jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload(
                { id: "project-1", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()
              ),
              projectFundingSnapshot: {
                capturedAt: "2026-03-28T19:45:00.000Z",
                projectUpdatedAt: "2026-03-28T19:20:00.000Z",
                latestSourceUpdatedAt: "2026-03-28T19:20:00.000Z",
                fundingNeedAmount: 1200000,
                ...retainedMatch,
                committedFundingAmount: 300000,
                likelyFundingAmount: 400000,
                totalPotentialFundingAmount: 700000,
                remainingFundingGap: 900000,
                unfundedAfterLikelyAmount: 500000,
                gapAtMost: true,
                pursuedWithoutAmountCount: 1,
                requestedReimbursementAmount: 0,
                paidReimbursementAmount: 0,
                outstandingReimbursementAmount: 0,
                draftReimbursementAmount: 0,
                uninvoicedAwardAmount: 300000,
                nextObligationAt: null,
                awardRiskCount: 0,
                awardCount: 1,
                opportunityCount: 2,
                openOpportunityCount: 2,
                pursuedOpportunityCount: 1,
                awardedOpportunityCount: 0,
                closingSoonOpportunityCount: 0,
                reimbursementPacketCount: 0,
                status: "partially_funded",
                label: "Partially funded",
                reason: "Committed awards cover part of the need, but a gap remains.",
                pipelineStatus: "partially_covered",
                pipelineLabel: "Gap remains",
                pipelineReason: "Pursued opportunities still do not close the gap.",
                reimbursementStatus: "not_started",
                reimbursementLabel: "Reimbursement not started",
                reimbursementReason: "No reimbursement records exist yet.",
                hasTargetNeed: true,
                coverageRatio: 0.25,
                pipelineCoverageRatio: 0.58,
                reimbursementCoverageRatio: 0,
                paidReimbursementCoverageRatio: 0,
              },
            },
          },
        },
      ],
      error: null,
    });

    await renderPage();

    expect(screen.getByText("Uncovered at most $500,000, not counting local match")).toBeInTheDocument();
    expect(document.querySelectorAll('a[href="/grants#grants-gap-resolution-lane"]').length).toBeGreaterThan(0);
  });

  it("counts every report waiting in the queue, not only the five it shows", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: Array.from({ length: 7 }, (_, index) => ({
        id: `report-${index}`, workspace_id: "workspace-1", project_id: "project-1", rtp_cycle_id: null, title: `Draft ${index}`,
        report_type: "project_status", status: "draft", summary: null, generated_at: null, latest_artifact_kind: null,
        created_at: "2026-03-28T18:00:00.000Z", updated_at: "2026-03-28T18:30:00.000Z",
        projects: { id: "project-1", name: "Downtown Mobility Plan" }, rtp_cycles: null,
      })),
      error: null,
    });
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: [], error: null });

    await renderPage();

    expect(screen.getByText("Queued").parentElement).toHaveTextContent("Queued7");
    expect(screen.getByText("Showing the first 5")).toBeInTheDocument();
  });

  it("summarizes missing and current regeneration posture directly in report rows", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-current",
          workspace_id: "workspace-1",
          project_id: "project-1",
          rtp_cycle_id: null,
          title: "Current evidence packet",
          report_type: "project_status",
          status: "generated",
          summary: "Current report with captured evidence.",
          generated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T19:40:00.000Z",
          projects: {
            id: "project-1",
            name: "Downtown Mobility Plan",
          },
          rtp_cycles: null,
        },
        {
          id: "report-missing",
          workspace_id: "workspace-1",
          project_id: "project-1",
          rtp_cycle_id: null,
          title: "Draft packet without artifact",
          report_type: "project_status",
          status: "draft",
          summary: "Needs first generation.",
          generated_at: null,
          latest_artifact_kind: null,
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T18:30:00.000Z",
          projects: {
            id: "project-1",
            name: "Downtown Mobility Plan",
          },
          rtp_cycles: null,
        },
      ],
      error: null,
    });

    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: [
        {
          report_id: "report-current",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            sourceContext: {
              jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload({ id: "project-1", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()),
              evidenceChainSummary: {
                linkedRunCount: 1,
                scenarioSetLinkCount: 0,
                projectRecordGroupCount: 1,
                totalProjectRecordCount: 2,
                engagementLabel: "No engagement snapshot",
                engagementItemCount: 0,
                engagementReadyForHandoffCount: 0,
                stageGateLabel: "Complete",
                stageGatePassCount: 1,
                stageGateHoldCount: 0,
                stageGateBlockedGateLabel: null,
              },
            },
          },
        },
      ],
      error: null,
    });

    await renderPage();

    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({
      reportGuidanceByProject: expect.objectContaining({
        "project-1": expect.objectContaining({
          reportCount: 2, currentPacketCount: 1, noPacketCount: 1, unassessedPacketCount: 0, unavailablePacketCount: 0,
          recommendedReportId: "report-missing", recommendedReportTitle: "Draft packet without artifact",
        }),
      }),
    }));
    expect(screen.getAllByText(/Draft packet without artifact/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/No generated packet yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Generate the first packet to save its sources for review/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Current evidence packet/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Current \/ ready/i)).toBeInTheDocument();
    expect(screen.getByText(/Evidence chain current/i)).toBeInTheDocument();
  });

  const waiting = "Review 1 waiting public comment before finalizing the packet";
  it.each([
    ["2026-04-01", "Public review opens", "Link a campaign to this plan", "setup"],
    ["2026-05-15", "Draft plan", "Start public review when you are ready to take comments", "setup"],
    ["2026-06-02", "Public review closed", "Review the packet for release", "setup"],
    ["2026-05-15", "Draft plan", waiting, "pending"],
    ["2026-06-02", "Public review closed", waiting, "pending"],
    ["2026-06-02", "Public review closed", waiting, "flagged"],
    ["2026-06-02", "Public review closed", waiting, "legacy"],
    ["2026-06-02", "Public review closed", waiting, "new pending"],
    ["2026-06-02", "Public review closed", waiting, "new flagged"],
    ["2026-06-02", "Check pending comments", "Check the waiting comments before finalizing the packet", "new unreadable"],
    ["2026-06-02", "Public review closed", "Review the packet for release", "new cleared"],
    ["2026-06-02", "Public review closed", "Review the packet for release", "cleared"],
    ["2026-06-02", "Check pending comments", "Check the waiting comments before finalizing the packet", "unreadable"],
  ])("uses the current task on %s for a draft without comment sections (%s, %s, %s)", async (date, label, task, state) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(date));
      unreadableComments = state.endsWith("unreadable");
      if (state !== "setup") {
        planTables = {
          engagement_campaigns: [{ id: "campaign-1", workspace_id: "workspace-1", rtp_cycle_id: "rtp-1", title: "Review", status: "active", engagement_type: "comment_collection" }],
          engagement_items: state.endsWith("cleared") ? [] : [{ id: "item-1", campaign_id: "campaign-1", status: state.endsWith("pending") ? "pending" : "flagged", source_type: "public" }],
        };
      }
      const generated = "2026-03-28T20:00:00.000Z";
      const updated = "2026-03-28T19:55:00.000Z";
      reportsOrderMock.mockResolvedValueOnce({ data: [{
        id: "report-rtp-1", workspace_id: "workspace-1", project_id: null, rtp_cycle_id: "rtp-1", title: "Plan packet",
        report_type: "board_packet", status: "generated", summary: null, generated_at: generated,
        latest_artifact_kind: "html", created_at: generated, updated_at: generated, projects: null,
        rtp_cycles: { id: "rtp-1", workspace_id: "workspace-1", title: "Plan", status: "draft", updated_at: updated,
          public_review_open_at: "2026-05-01T00:00:00Z", public_review_close_at: "2026-06-01T00:00:00Z" },
      }], error: null });
      reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{ report_id: "report-rtp-1", generated_at: generated, metadata_json: {
        generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: generated },
        sourceContext: { reportOrigin: "rtp_cycle_packet", rtpCycleId: "rtp-1", rtpCycleUpdatedAt: updated,
          engagementPendingCommentCount: state === "pending" ? 1 : 0,
          engagementFlaggedCommentCount: state === "legacy" ? undefined : state === "pending" || state === "setup" || state.startsWith("new ") ? 0 : 1,
          publicReviewSummary: state === "setup"
            ? { label: "Public review not set up", tone: "warning", detail: "No campaign is linked to this plan.", actionItems: ["Link a campaign to this plan."] }
            : { label: "Public review set up", tone: "info", detail: "The plan has a campaign.", actionItems: state === "legacy" ? [waiting + "."] : [] } },
      } }], error: null });
      await renderPage();
      expect(document.body).toHaveTextContent(label);
      expect(screen.getByText(task).closest(".module-record-row")).toHaveTextContent("Next step " + label);
      if (date !== "2026-04-01") expect(document.body).not.toHaveTextContent(/Link a campaign/i);
      if (task === waiting || unreadableComments) expect(document.body).not.toHaveTextContent(/Review the packet for release|Release review ready|Current \/ ready/);
      if (state.endsWith("cleared")) expect(document.body).not.toHaveTextContent(waiting);
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces RTP review-loop posture in the reports registry when a current packet is not yet settled", async () => {
    planTables = {
      engagement_campaigns: [{ id: "campaign-1", workspace_id: "workspace-1", rtp_cycle_id: "rtp-1", title: "Plan review", status: "active", engagement_type: "comment_collection", summary: null, rtp_cycle_chapter_id: null }],
      engagement_items: [{ id: "item-1", campaign_id: "campaign-1", category_id: null, status: "pending", source_type: "public", created_at: "2026-03-28T19:00:00.000Z" }],
    };
    reportsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-rtp-1",
          workspace_id: "workspace-1",
          project_id: null,
          rtp_cycle_id: "rtp-1",
          title: "Nevada County RTP Packet",
          report_type: "board_packet",
          status: "generated",
          summary: "RTP packet for release review.",
          generated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T20:00:00.000Z",
          projects: null,
          rtp_cycles: {
            id: "rtp-1",
            workspace_id: "workspace-1",
            title: "2050 Nevada County RTP",
            status: "public_review",
            public_review_open_at: "2026-03-01T17:00:00.000Z",
            public_review_close_at: "2026-04-30T17:00:00.000Z",
            updated_at: "2026-03-28T19:55:00.000Z",
          },
        },
      ],
      error: null,
    });

    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: [
        {
          report_id: "report-rtp-1",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: "2026-03-28T20:00:00.000Z" },
            sourceContext: {
              reportOrigin: "rtp_cycle_packet",
              rtpCycleId: "rtp-1",
              rtpCycleUpdatedAt: "2026-03-28T19:55:00.000Z",
              publicReviewSummary: {
                label: "Public review active",
                detail: "1 comment is still waiting for operator review while 2 approved items are already ready for packet handoff.",
                tone: "warning",
                actionItems: ["Resolve pending comments before closeout."],
              },
            },
          },
        },
      ],
      error: null,
    });

    await renderPage();

    expect(screen.getAllByText("Comments still under review").length).toBeGreaterThan(0);
    expect(screen.getByText(/^Close pending comment review$/i)).toBeInTheDocument();
    expect(screen.getByText(/1 comment awaits staff review\. 0 approved comments are ready for the packet\./i)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("2 approved items are already ready");

    const reportLink = screen.getAllByText(/Nevada County RTP Packet/i)[0]?.closest("a");
    expect(reportLink).toHaveAttribute("href", "/reports/report-rtp-1#packet-release-review");
  });

  it("does not say a regional plan's packet has no funding when the packet lists it", async () => {
    reportsOrderMock.mockResolvedValueOnce({ data: [{
      id: "report-rtp-1", workspace_id: "workspace-1", project_id: null, rtp_cycle_id: "rtp-1", title: "Plan packet",
      report_type: "board_packet", status: "generated", summary: null, generated_at: "2026-03-28T20:00:00.000Z",
      latest_artifact_kind: "html", created_at: "2026-03-28T18:00:00.000Z", updated_at: "2026-03-28T20:00:00.000Z", projects: null,
      rtp_cycles: { id: "rtp-1", workspace_id: "workspace-1", title: "Plan", status: "draft", updated_at: "2026-03-28T19:55:00.000Z" },
    }], error: null });
    reportArtifactsOrderMock.mockResolvedValueOnce({ data: [{ report_id: "report-rtp-1", generated_at: "2026-03-28T20:00:00.000Z", metadata_json: {
      generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: "2026-03-28T20:00:00.000Z" },
      sourceContext: { reportOrigin: "rtp_cycle_packet", rtpCycleId: "rtp-1", rtpCycleUpdatedAt: "2026-03-28T19:55:00.000Z",
        rtpFundingSnapshot: buildPortfolioFundingSnapshot({ projects: [{ profile: { funding_need_amount: 1000 }, awards: [], opportunities: [], invoices: [] }], capturedAt: null }) },
    } }], error: null });

    await renderPage();

    expect(screen.queryByText(/No funding snapshot on the latest packet/)).toBeNull();
    expect(screen.getAllByText(/^Funding gap review/).length).toBeGreaterThan(0);
  });

  /**
   * "No reports yet — create a report packet" invites a planner to regenerate
   * work the workspace may already hold. A failed registry read cannot make that
   * invitation, and the evidence pickers below it would silently offer a shorter
   * list, so a packet could be composed citing less evidence than exists with
   * nothing on screen saying so.
   */
  it("does not invite a first report when the registry read failed", async () => {
    reportsOrderMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table reports" },
    });

    await renderPage();

    expect(screen.queryByText("No reports yet")).toBeNull();
    expect(screen.getByText("Report list unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No reports need work right now.")).toBeNull();
    expect(screen.queryByText(/Showing 0 of 0/)).toBeNull();
    expect(document.querySelectorAll('[aria-label="Report figures"] .figure-row-note')).toHaveLength(4);
    expect(screen.getAllByText("Not available").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText(/does not mean there are none. Reload the page before making a new one/i)).toBeInTheDocument();
    expect(screen.getByText(/could not read this workspace's reports/i)).toBeInTheDocument();
  });

  it("discloses a failed evidence read even when the registry itself loaded", async () => {
    // `.order()` must stay chainable — the read is `.order(...).limit(30)`, so
    // the terminal to override is the limit, not the order.
    runsLimitMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table runs" },
    });

    await renderPage();

    expect(screen.getByText(/could not read model runs available as evidence/i)).toBeInTheDocument();
  });

  it("tells the header's creator when the project list failed to load, so it does not say there are none", async () => {
    projectsOrderMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table projects" },
    });

    await renderPage();

    expect(reportCreatorMock).toHaveBeenCalledWith(
      expect.objectContaining({ projects: [], projectsUnreadable: true })
    );
  });

  it("stays silent when every read succeeded", async () => {
    await renderPage();

    expect(screen.queryByText(/This page could not read/i)).toBeNull();
    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({ projectsUnreadable: false }));
  });

  // KI-2026-08-31-015: the new-report flow can choose a project's Safety
  // evidence. The read must be ready, project-attached acquisitions only, and
  // its projection must carry the project id the options are grouped by.
  it("hands the creator each project's ready crash acquisitions", async () => {
    safetyEvidenceLimitMock.mockResolvedValue({
      data: [
        { id: "ingest-2", project_id: "project-1", source_label: "Statewide crash file", created_at: "2026-10-20T00:00:00Z", crash_count: 40, geocoded_count: 38 },
        { id: "ingest-1", project_id: "project-1", source_label: null, created_at: "2026-10-01T00:00:00Z", crash_count: 12, geocoded_count: 12 },
      ],
      error: null,
    });

    await renderPage();

    expect(safetyIngestSelectMock).toHaveBeenCalledWith(
      "id, project_id, source_label, created_at, crash_count, geocoded_count"
    );
    expect(safetyEvidenceChain.eq).toHaveBeenCalledWith("status", "ready");
    expect(safetyEvidenceChain.not).toHaveBeenCalledWith("project_id", "is", null);
    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({
      safetyIngestOptionsByProject: {
        "project-1": [
          { id: "ingest-2", sourceLabel: "Statewide crash file", createdAt: "2026-10-20T00:00:00Z", crashCount: 40, geocodedCount: 38 },
          { id: "ingest-1", sourceLabel: "Crash acquisition", createdAt: "2026-10-01T00:00:00Z", crashCount: 12, geocodedCount: 12 },
        ],
      },
    }));
  });

  it("starts the packet check while crash choices are still pending", async () => {
    let release!: () => void;
    safetyEvidenceLimitMock.mockReturnValueOnce(new Promise((resolve) => {
      release = () => resolve({ data: [], error: null });
    }));
    const page = renderPage();
    await vi.waitFor(() => expect(safetyEvidenceLimitMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    const started = reportArtifactsOrderMock.mock.calls.length;
    release();
    await page;
    expect(started).toBe(1);
  });

  it("names a failed crash evidence read instead of offering no evidence silently", async () => {
    safetyEvidenceLimitMock.mockResolvedValue({ data: null, error: { message: "permission denied for table safety_crash_ingests" } });

    await renderPage();

    expect(screen.getByText(/could not read project crash evidence offered to new reports/i)).toBeInTheDocument();
    expect(reportCreatorMock).toHaveBeenCalledWith(expect.objectContaining({ safetyIngestOptionsByProject: {} }));
  });
});
