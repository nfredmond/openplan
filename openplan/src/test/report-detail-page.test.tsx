import { openAward } from "./helpers/funding-rows";
import { Children, isValidElement, type ComponentProps } from "react";
import { ReportStandardDetail } from "@/app/(app)/reports/[reportId]/_components/report-standard-detail";
import type { ProjectStageGateDecisionRow } from "@/lib/stage-gates/decision-queries";
import { STAGE_GATE_BINDING_WORKSPACE_COLUMNS } from "@/lib/stage-gates/rebind";
import { exactCountResult } from "./helpers/exact-count-result";
import { pagingFake } from "./helpers/paging-fake";
import { buildProjectJurisdictionReadinessExportPayload } from "@/lib/jurisdiction-readiness/payload";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { PROJECT_JURISDICTION_COLUMNS } from "@/lib/projects/project-jurisdiction";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readActiveWorkspaceId } from "@/lib/workspaces/active-workspace";
vi.mock("@/lib/workspaces/active-workspace", () => ({ readActiveWorkspaceId: vi.fn(), readPageWorkspaceId: async () => null }));
import { guidedReportSelectionFixture, reportId } from "@/test/fixtures/guided-report-evidence";
import { guidedReportDigest } from "@/lib/reports/guided-comparison-binding";
import { readAgreementCorridorSelections } from "@/lib/reports/dual-demand-agreement";
import { loadReportArtifacts, summarizeScenarioSources } from "@/app/(app)/reports/[reportId]/_components/_helpers";
import { summarizeEngagementItems } from "@/lib/engagement/summary";
vi.mock("server-only", () => ({}));
const guidedPageMocks = vi.hoisted(() => ({ verify: vi.fn(), bytes: vi.fn(), controls: vi.fn(), realControls: false }));
const savedEvidencePageMocks = vi.hoisted(() => ({ agreement: vi.fn() }));
vi.mock("@/lib/reports/dual-demand-agreement", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/dual-demand-agreement")>();
  return { ...actual, loadReportDualDemandAgreementPanel: (...args: Parameters<typeof actual.loadReportDualDemandAgreementPanel>) =>
    savedEvidencePageMocks.agreement(...args) ?? actual.loadReportDualDemandAgreementPanel(...args) };
});
vi.mock("@/lib/reports/guided-comparison-server", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/reports/guided-comparison-server")>(),
  verifyGuidedComparisonReport: guidedPageMocks.verify,
}));
vi.mock("@/lib/models/artifact-source", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/models/artifact-source")>(),
  loadArtifactBytes: guidedPageMocks.bytes,
}));

const createClientMock = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const routerRefreshMock = vi.fn();
const routerPushMock = vi.fn();

/** Answer a filter with a chain that pages the fixture, held to the server's 1,000-row cap. */
const paged = (read: (...args: unknown[]) => unknown) => (...args: unknown[]) =>
  pagingFake(() => read(...args), { serverCap: 1000 }).chain;

const claimStatusInMock = vi.fn();
const claimStatusSelectMock = vi.fn(() => ({ in: paged(claimStatusInMock) }));
const narrativeOrderMock = vi.fn();
const narrativeEqTargetMock = vi.fn(() => ({ order: narrativeOrderMock }));
const narrativeEqKindMock = vi.fn(() => ({ eq: narrativeEqTargetMock }));
const narrativeSelectMock = vi.fn(() => ({ eq: narrativeEqKindMock }));

const reportMaybeSingleMock = vi.fn();
const reportEqMock = vi.fn(() => ({ maybeSingle: reportMaybeSingleMock }));
const reportSelectMock = vi.fn(() => ({ eq: reportEqMock }));

const projectMaybeSingleMock = vi.fn();
const projectEqMock = vi.fn(() => ({ maybeSingle: projectMaybeSingleMock }));
const projectSelectMock = vi.fn(() => ({ eq: projectEqMock }));

const membershipMaybeSingleMock = vi.fn();
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqWorkspaceMock = vi.fn(() => ({ eq: membershipEqUserMock }));
const membershipSelectMock = vi.fn((_columns: string) => ({ eq: membershipEqWorkspaceMock }));

const workspaceMaybeSingleMock = vi.fn();
const workspaceEqMock = vi.fn(() => ({ maybeSingle: workspaceMaybeSingleMock }));
const workspaceSelectMock = vi.fn((_columns: string) => ({ eq: workspaceEqMock }));

const sectionsOrderMock = vi.fn();
const sectionsEqMock = vi.fn(() => ({ order: sectionsOrderMock }));
const sectionsSelectMock = vi.fn(() => ({ eq: sectionsEqMock }));

const reportRunsOrderMock = vi.fn();
const reportRunsEqMock = vi.fn(() => ({ order: reportRunsOrderMock }));
const reportRunsSelectMock = vi.fn(() => ({ eq: reportRunsEqMock }));

const report_delivery_identity = { digest: "a".repeat(64) };
const artifactsOrderMock = vi.fn();
// The newest file's contents, read by the id the list gave. By default they are the ones the list row was seeded with.
const artifactContentsMock = vi.fn(async (): Promise<{ data: unknown; error: { message: string } | null }> => ({
  data: (await artifactsOrderMock.mock.results.at(-1)?.value)?.data?.[0] ?? null, error: null,
}));
const artifactsPaging = pagingFake(() => artifactsOrderMock(), { serverCap: 7 });
const previewId = vi.fn((..._filter: unknown[]) => ({ maybeSingle: artifactContentsMock }));
const artifactsEqMock = vi.fn((..._filter: unknown[]) => ({ ...artifactsPaging.chain, eq: previewId }));
const artifactsSelectMock = vi.fn((..._args: unknown[]) => ({ eq: artifactsEqMock }));

const runsInMock = vi.fn();
const runsSelectMock = vi.fn(() => ({ in: runsInMock }));

// model_runs: cited-run resolution (.in) and the attach-picker's succeeded-run
// listing (.eq(...).eq(...).order(...).limit(...)).
const modelRunsInMock = vi.fn(async (..._args: unknown[]): Promise<{ data: unknown[]; error: null }> => ({ data: [], error: null }));
const modelRunsLimitMock = vi.fn(async (): Promise<{ data: unknown[]; error: null }> => ({ data: [], error: null }));
const modelRunsOrderMock = vi.fn(() => ({ limit: modelRunsLimitMock }));
const modelRunsEqStatusMock = vi.fn(() => ({ order: modelRunsOrderMock }));
const modelRunsEqMock = vi.fn(() => ({ eq: modelRunsEqStatusMock }));
const modelRunsSelectMock = vi.fn(() => ({ eq: modelRunsEqMock, in: paged(modelRunsInMock) }));

const countyRunsInMock = vi.fn(async () => ({ data: [], error: null }));
const countyRunsSelectMock = vi.fn(() => ({ in: countyRunsInMock }));

const campaignMaybeSingleMock = vi.fn();
const campaignEqIdMock = vi.fn(() => ({ maybeSingle: campaignMaybeSingleMock }));
const campaignEqWorkspaceMock = vi.fn(() => ({ eq: campaignEqIdMock }));
const campaignSelectMock = vi.fn(() => ({ eq: campaignEqWorkspaceMock }));

const engagementCategoriesOrderCreatedMock = vi.fn();
const engagementCategoriesOrderSortMock = vi.fn(() => ({ order: engagementCategoriesOrderCreatedMock }));
const engagementCategoriesEqCampaignMock = vi.fn(() => ({ order: engagementCategoriesOrderSortMock }));
const engagementCategoriesSelectMock = vi.fn(() => ({ eq: engagementCategoriesEqCampaignMock }));

// The campaign's comments are paged; the fake slices like PostgREST and holds
// its 1,000-row cap, so a single unpaged read would come back short.
const engagementItemsOrderMock = vi.fn();
const engagementItemsPaging = pagingFake(() => engagementItemsOrderMock(), { serverCap: 1000 });
const engagementItemsSelectMock = vi.fn((...args: unknown[]) => {
  engagementItemsPaging.calls.push(["select", ...args]);
  return engagementItemsPaging.chain;
});

const scenarioSetsInMock = vi.fn();
const scenarioSetsSelectMock = vi.fn(() => ({ in: scenarioSetsInMock }));

const scenarioAssumptionSetsInMock = vi.fn();
const scenarioAssumptionSetsSelectMock = vi.fn(() => ({ in: scenarioAssumptionSetsInMock }));

const scenarioDataPackagesInMock = vi.fn();
const scenarioDataPackagesSelectMock = vi.fn(() => ({ in: scenarioDataPackagesInMock }));

const scenarioIndicatorSnapshotsInMock = vi.fn();
const scenarioIndicatorSnapshotsSelectMock = vi.fn(() => ({ in: scenarioIndicatorSnapshotsInMock }));

const scenarioComparisonSnapshotsInMock = vi.fn();
const scenarioComparisonSnapshotsSelectMock = vi.fn(() => ({ in: scenarioComparisonSnapshotsInMock }));

const projectFundingProfileLimitMock = vi.fn();
const projectFundingProfileEqMock = vi.fn(() => ({ limit: projectFundingProfileLimitMock }));
const projectFundingProfileSelectMock = vi.fn(() => ({ eq: projectFundingProfileEqMock, in: vi.fn(async () => ({ data: [], count: 0, error: null })) }));

const contributionQuery = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
  range: vi.fn().mockResolvedValue({ data: [], count: 0, error: null }),
};
const fundingAwardsOrderMock = vi.fn();
const fundingAwardsEqMock = vi.fn(() => ({ order: (...args: unknown[]) => fundingAwardsOrderMock(...args).then(exactCountResult) }));
const fundingAwardsSelectMock = vi.fn((_columns: string) => ({ eq: fundingAwardsEqMock, in: vi.fn(async () => ({ data: [], count: 0, error: null })) }));

const fundingOpportunitiesOrderMock = vi.fn();
const fundingOpportunitiesEqMock = vi.fn(() => ({ order: (...args: unknown[]) => fundingOpportunitiesOrderMock(...args).then(exactCountResult) }));
const fundingOpportunitiesSelectMock = vi.fn((_columns: string) => ({ eq: fundingOpportunitiesEqMock, in: vi.fn(async () => ({ data: [], count: 0, error: null })) }));

const billingInvoicesOrderMock = vi.fn();
const billingInvoicesEqMock = vi.fn(() => ({ order: (...args: unknown[]) => billingInvoicesOrderMock(...args).then(exactCountResult) }));
const billingInvoicesSelectMock = vi.fn((_columns: string) => ({ eq: billingInvoicesEqMock, in: vi.fn(async () => ({ data: [], count: 0, error: null })) }));

const dataDatasetLinksOrderMock = vi.fn();
const dataDatasetLinksEqMock = vi.fn(() => ({ order: dataDatasetLinksOrderMock }));
const dataDatasetLinksSelectMock = vi.fn(() => ({ eq: dataDatasetLinksEqMock }));

const dataDatasetsInMock = vi.fn();
const dataDatasetsSelectMock = vi.fn(() => ({ in: dataDatasetsInMock }));

const dataRefreshJobsOrderMock = vi.fn();
const dataRefreshJobsInMock = vi.fn(() => ({ order: dataRefreshJobsOrderMock }));
const dataRefreshJobsSelectMock = vi.fn(() => ({ in: dataRefreshJobsInMock }));

// The live gate board is read workspace AND project scoped: the packet's frozen
// gate snapshot is only comparable against decisions recorded on the same
// project, and a neighbouring project's verdict would otherwise show up as this
// packet's drift.
const stageGateLimitMock = vi.fn();
const stageGateRangeMock = vi.fn();
const stageGateIdOrderMock = vi.fn(() => ({ limit: stageGateLimitMock, range: stageGateRangeMock }));
const stageGateOrderMock = vi.fn(() => ({ order: stageGateIdOrderMock }));
const stageGateEqProjectMock = vi.fn(() => ({ order: stageGateOrderMock }));
const stageGateEqWorkspaceMock = vi.fn(() => ({ eq: stageGateEqProjectMock }));
const stageGateSelectMock = vi.fn((_columns: string, _options?: { count: "exact" }) => ({ eq: stageGateEqWorkspaceMock }));

/** Complete, scoped and ordered rows that match the retained CA gate snapshot. */
function matchingStageGateDecisions(): ProjectStageGateDecisionRow[] {
  return [
    { id: "gate-decision-2", workspace_id: "workspace-1", project_id: "project-1",
      gate_id: "G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS", decision: "HOLD",
      rationale: "Civil rights plan is still missing.", decided_at: "2026-03-28T18:12:00.000Z",
      missing_artifacts: ["G02_E03"] },
    { id: "gate-decision-1", workspace_id: "workspace-1", project_id: "project-1",
      gate_id: "G01_INITIATION_AUTHORIZATION", decision: "PASS", rationale: "Charter approved.",
      decided_at: "2026-03-28T16:00:00.000Z", missing_artifacts: [] },
  ];
}

/** A gate's latest decision can precede more than the server's row cap. */
function longStageGateHistory(): ProjectStageGateDecisionRow[] {
  const [hold, pass] = matchingStageGateDecisions();
  return [
    ...Array.from({ length: 1_204 }, (_, index) => ({ ...hold,
      id: `history-${String(1_205 - index).padStart(5, "0")}` })),
    pass,
  ];
}

const deliverablesOrderMock = vi.fn();
const deliverablesEqProjectMock = vi.fn(() => ({ order: deliverablesOrderMock }));
const deliverablesSelectMock = vi.fn(() => ({ eq: deliverablesEqProjectMock }));

const risksOrderMock = vi.fn();
const risksEqProjectMock = vi.fn(() => ({ order: risksOrderMock }));
const risksSelectMock = vi.fn(() => ({ eq: risksEqProjectMock }));

const issuesOrderMock = vi.fn();
const issuesEqProjectMock = vi.fn(() => ({ order: issuesOrderMock }));
const issuesSelectMock = vi.fn(() => ({ eq: issuesEqProjectMock }));

const decisionsOrderMock = vi.fn();
const decisionsEqProjectMock = vi.fn(() => ({ order: decisionsOrderMock }));
const decisionsSelectMock = vi.fn(() => ({ eq: decisionsEqProjectMock }));

const meetingsIdOrderMock = vi.fn();
const meetingsOrderMock = vi.fn(() => ({ order: meetingsIdOrderMock }));
const meetingsEqProjectMock = vi.fn(() => ({ order: meetingsOrderMock }));
const meetingsSelectMock = vi.fn(() => ({ eq: meetingsEqProjectMock }));

const safetyIngestLimitMock = vi.fn();
const safetyIngestOrderMock = vi.fn(() => ({ limit: safetyIngestLimitMock }));
const safetyIngestEqProjectMock = vi.fn(() => ({ order: safetyIngestOrderMock }));
const safetyIngestEqWorkspaceMock = vi.fn(() => ({ eq: safetyIngestEqProjectMock }));
const safetyIngestOptionsLimitMock = vi.fn();
const safetyIngestOptionsChain: {
  eq: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
} = {
  eq: vi.fn(() => safetyIngestOptionsChain),
  order: vi.fn(() => ({ limit: safetyIngestOptionsLimitMock })),
};
const safetyIngestSelectMock = vi.fn((columns: string) =>
  columns.includes("source_label")
    ? safetyIngestOptionsChain
    : { eq: safetyIngestEqWorkspaceMock }
);

const authGetUserMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const fromMock = vi.fn((table: string) => {
  if (table === "workspace_members") return { select: membershipSelectMock };
  if (table === "modeling_claim_decisions") return { select: claimStatusSelectMock };
  if (table === "document_narrative_drafts") return { select: narrativeSelectMock };
  if (table === "reports") {
    return { select: reportSelectMock };
  }
  if (table === "projects") {
    return { select: projectSelectMock };
  }
  if (table === "workspaces") {
    return { select: workspaceSelectMock };
  }
  if (table === "report_sections") {
    return { select: sectionsSelectMock };
  }
  if (table === "report_runs") {
    return { select: reportRunsSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: artifactsSelectMock };
  }
  if (table === "runs") {
    return { select: runsSelectMock };
  }
  if (table === "model_runs") {
    return { select: modelRunsSelectMock };
  }
  if (table === "county_runs") {
    return { select: countyRunsSelectMock };
  }
  if (table === "engagement_campaigns") {
    return { select: campaignSelectMock };
  }
  if (table === "engagement_categories") {
    return { select: engagementCategoriesSelectMock };
  }
  if (table === "engagement_items") {
    return { select: engagementItemsSelectMock };
  }
  if (table === "scenario_sets") {
    return { select: scenarioSetsSelectMock };
  }
  if (table === "scenario_assumption_sets") {
    return { select: scenarioAssumptionSetsSelectMock };
  }
  if (table === "scenario_data_packages") {
    return { select: scenarioDataPackagesSelectMock };
  }
  if (table === "scenario_indicator_snapshots") {
    return { select: scenarioIndicatorSnapshotsSelectMock };
  }
  if (table === "scenario_comparison_snapshots") {
    return { select: scenarioComparisonSnapshotsSelectMock };
  }
  if (table === "project_funding_profiles") {
    return { select: projectFundingProfileSelectMock };
  }
  if (table === "award_contributions") return contributionQuery;
  if (table === "funding_awards") {
    return { select: fundingAwardsSelectMock };
  }
  if (table === "funding_opportunities") {
    return { select: fundingOpportunitiesSelectMock };
  }
  if (table === "billing_invoice_records") {
    return { select: billingInvoicesSelectMock };
  }
  if (table === "data_dataset_project_links") {
    return { select: dataDatasetLinksSelectMock };
  }
  if (table === "data_datasets") {
    return { select: dataDatasetsSelectMock };
  }
  if (table === "data_refresh_jobs") {
    return { select: dataRefreshJobsSelectMock };
  }
  if (table === "stage_gate_decisions") {
    return { select: stageGateSelectMock };
  }
  if (table === "project_deliverables") {
    return { select: deliverablesSelectMock };
  }
  if (table === "project_risks") {
    return { select: risksSelectMock };
  }
  if (table === "project_issues") {
    return { select: issuesSelectMock };
  }
  if (table === "project_decisions") {
    return { select: decisionsSelectMock };
  }
  if (table === "project_meetings") {
    return { select: meetingsSelectMock };
  }
  if (table === "safety_crash_ingests") {
    return { select: safetyIngestSelectMock };
  }
  if (table === "aerial_artifact_custody") {
    const result = { data: [], error: null };
    const chain = {
      eq: () => chain,
      order: () => chain,
      limit: vi.fn().mockResolvedValue(result),
    };
    return { select: () => chain };
  }
  if (table === "engagement_report_jobs") {
    // A campaign report with no saved review files.
    const result = Promise.resolve({ data: [], count: 0, error: null });
    const chain: Record<string, unknown> = { then: result.then.bind(result), maybeSingle: () => Promise.resolve({ data: null, error: null }) };
    for (const step of ["eq", "in", "order", "limit"]) chain[step] = () => chain;
    return { select: () => chain };
  }
  throw new Error(`Unexpected table: ${table}`);
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
  useRouter: () => ({
    push: routerPushMock,
    refresh: routerRefreshMock,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/operations/workspace-summary", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations/workspace-summary")>(
    "@/lib/operations/workspace-summary"
  );

  return {
    ...actual,
    loadWorkspaceOperationsSummaryForWorkspace: (...args: unknown[]) =>
      loadWorkspaceOperationsSummaryForWorkspaceMock(...args),
  };
});

vi.mock("@/components/reports/report-detail-controls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/reports/report-detail-controls")>();
  return { ReportDetailControls: (props: import("react").ComponentProps<typeof actual.ReportDetailControls>) => {
    guidedPageMocks.controls(props);
    return guidedPageMocks.realControls ? <actual.ReportDetailControls {...props} /> : <div data-testid="report-detail-controls" />;
  } };
});

// Matching rows are summarized on History. Verify the actual comparisons even
// when a match no longer has its own card.
const historyComparisons = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/reports/[reportId]/_components/report-provenance-audit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/(app)/reports/[reportId]/_components/report-provenance-audit")>();
  return { ...original, ReportProvenanceAudit: (props: Parameters<typeof original.ReportProvenanceAudit>[0]) => {
    historyComparisons(props.driftItems.map((item) => item.detail));
    return <original.ReportProvenanceAudit {...props} />;
  }};
});

import ReportDetailPage from "@/app/(app)/reports/[reportId]/page";

/**
 * The report page is a record hub with URL tabs, and a closed tab is not
 * rendered at all: "packet" (the default) holds the summary cards and the
 * release review, "evidence" the composition audit, "history" the provenance
 * audit and the drift rows. The header, `ReportDetailControls` and the
 * read-failure notice sit above the tab strip and render on every tab. Every
 * assertion about a panel names the tab that holds it, because a negative
 * assertion made on the wrong tab passes for the wrong reason.
 */
type ReportTabKey = "packet" | "evidence" | "history";

async function renderReport(tab: ReportTabKey) {
  const page = await ReportDetailPage({
    params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }),
    searchParams: Promise.resolve({ tab }),
  });
  if (tab !== "evidence") {
    render(page);
    return;
  }
  const fetchPage = globalThis.fetch;
  const deliveries = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
    url === "/api/reports/72000000-0000-4000-8000-000000000001/deliveries"
      ? Response.json({ userId: "user-1", rows: [] })
      : fetchPage(url, init));
  try {
    await act(async () => { render(page); });
  } finally {
    deliveries.mockRestore();
  }
}

/** Rebind only synthetic report scope; no live files or custody are consulted. */
function selectGuidedPageFixture(fault?: string, sourceContext: Record<string, unknown> = {}) {
  const saved = guidedReportSelectionFixture();
  saved.payload.workspaceId = "workspace-1";
  saved.payload.projectId = "project-1";
  if (fault === "workspace") saved.payload.workspaceId = "foreign-workspace";
  if (fault === "project") saved.payload.projectId = "foreign-project";
  if (fault === "snapshot") saved.payload.snapshot.id = reportId(999);
  saved.bindingSha256 = guidedReportDigest(saved.payload);
  if (fault === "digest") saved.bindingSha256 = "f".repeat(64);
  if (fault === "version") Object.assign(saved, { version: 2 });
  reportMaybeSingleMock.mockResolvedValueOnce({ data: { id: "72000000-0000-4000-8000-000000000001", workspace_id: "workspace-1", project_id: "project-1",
    report_type: "analysis_summary", title: "Saved guided comparison", status: "generated", summary: null,
    rtp_cycle_id: null, engagement_campaign_id: null, generated_at: "2026-03-28T18:00:00Z",
    latest_artifact_kind: "html", latest_artifact_url: null, created_at: "2026-03-28T17:00:00Z", updated_at: "2026-03-28T18:05:00Z",
    metadata_json: { guidedComparisonSelectionV1: saved } }, error: null });
  const frozen = structuredClone(saved);
  if (fault === "stale artifact") frozen.bindingSha256 = "e".repeat(64);
  artifactsOrderMock.mockResolvedValueOnce({ data: [{ id: "artifact-1", report_delivery_identity, artifact_kind: "html", storage_path: null,
    generated_at: "2026-03-28T18:00:00Z", metadata_json: { guidedComparisonSelectionV1: frozen,
      sourceContext: { jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload({ id: "project-1", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()), ...sourceContext, guidedComparisonSelectionV1: frozen } } }], error: null });
  return saved;
}

/** Retain the same selected member while varying availability of the live spine. */
function selectRetainedScenarioFixture(summary: "legacy" | "explicit") {
  const setAt = "2026-03-28T17:35:00.000Z";
  const snapshotAt = "2026-03-28T17:42:00.000Z";
  selectGuidedPageFixture(undefined, {
    evidenceChainSummary: { linkedRunCount: 4 },
    scenarioSetLinks: [{ scenarioSetId: "scenario-set-1", scenarioSetTitle: "Retained comparison",
      matchedEntries: [], comparisonSummary: { label: "Retained comparison", readyAlternatives: 0, baselineEntryPresent: true },
      scenarioSetUpdatedAt: setAt,
      comparisonSnapshots: [{ comparisonSnapshotId: "comparison-1", updatedAt: snapshotAt }],
      ...(summary === "legacy" ? {} : { sharedSpine: {
        schemaPending: false, assumptionSetCount: 0, dataPackageCount: 0, indicatorSnapshotCount: 0, comparisonSnapshotCount: 1,
        latestAssumptionSetUpdatedAt: null, latestDataPackageUpdatedAt: null, latestIndicatorSnapshotAt: null,
        latestComparisonSnapshotUpdatedAt: snapshotAt,
      } }) }],
  });
  scenarioSetsInMock.mockResolvedValue({ data: [{ id: "scenario-set-1", updated_at: setAt }], error: null });
  scenarioComparisonSnapshotsInMock.mockResolvedValue({ data: [{ id: "comparison-1", scenario_set_id: "scenario-set-1",
    updated_at: snapshotAt }], error: null });
}

/** Isolate the named source seams without a selected guided comparison or unrelated drift. */
function selectReadinessSeamFixture(state: string) {
  const at = "2026-10-18T00:00:00Z";
  const sourceAt = "2026-10-17T00:00:00.000Z";
  const project = { id: "project-1", workspace_id: "workspace-1", name: "Synthetic source review", jurisdiction_context: null, updated_at: sourceAt };
  const jurisdiction = buildProjectJurisdictionReadinessExportPayload(project, jurisdictionReadinessRegistrySha256());
  const updatedAt = state === "complete-writeback" ? "2026-10-18T01:00:00Z" : at;
  projectMaybeSingleMock.mockResolvedValueOnce({ data: project, error: null });
  reportMaybeSingleMock.mockResolvedValueOnce({ data: { id: "72000000-0000-4000-8000-000000000001", workspace_id: "workspace-1", project_id: "project-1",
    title: "Synthetic source review packet", report_type: "project_status", status: "generated", summary: null,
    engagement_campaign_id: null, rtp_cycle_id: null, metadata_json: {}, latest_artifact_kind: "html", generated_at: at,
    updated_at: updatedAt, created_at: at }, error: null });
  artifactsOrderMock.mockResolvedValueOnce({ data: [{ id: "artifact-1", report_delivery_identity, artifact_kind: "html", generated_at: at,
    metadata_json: { ...(state.includes("writeback") ? { generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: state === "complete-writeback" ? updatedAt : sourceAt } } : {}),
      sourceContext: { evidenceChainSummary: { linkedRunCount: 1 },
        ...(state.includes("untracked") ? {} : { jurisdictionReadiness: state.includes("unavailable") ? { ...jurisdiction, payloadSha256: "f".repeat(64) } : jurisdiction }),
        ...(state === "retained-crash-failed" ? { safetyEvidenceReadStatus: "failed" } : {}),
        ...(state === "gate-failed" ? { stageGateSnapshot: { templateId: "ca_stage_gates_v0_1", templateVersion: "0.1.0", passCount: 0, holdCount: 0, notStartedCount: 9, blockedGate: null, nextGate: null } } : {}),
        scenarioSetLinks: [{ scenarioSetId: "scenario-set-1", scenarioSetTitle: "Synthetic retained comparison", matchedEntries: [],
          comparisonSummary: { label: "Synthetic retained comparison", totalAlternatives: 0, readyAlternatives: 0, blockedAlternatives: 0, baselineEntryPresent: true, baselineRunPresent: true },
          scenarioSetUpdatedAt: sourceAt, comparisonSnapshots: [{ comparisonSnapshotId: "comparison-1", status: "ready", indicatorDeltaCount: 3, updatedAt: sourceAt }],
          sharedSpine: { schemaPending: false, assumptionSetCount: 0, dataPackageCount: 0, indicatorSnapshotCount: 0, comparisonSnapshotCount: 1,
            latestAssumptionSetUpdatedAt: null, latestDataPackageUpdatedAt: null, latestIndicatorSnapshotAt: null, latestComparisonSnapshotUpdatedAt: sourceAt } }],
      } } }], error: null });
  scenarioSetsInMock.mockResolvedValue({ data: [{ id: "scenario-set-1", updated_at: sourceAt }], error: null });
  scenarioComparisonSnapshotsInMock.mockResolvedValue({ data: [{ id: "comparison-1", scenario_set_id: "scenario-set-1", updated_at: sourceAt }], error: null });
  if (state === "live-crash-failed") safetyIngestLimitMock.mockResolvedValueOnce({ data: null, error: { message: "Synthetic crash query denied" } });
  if (state === "gate-failed") stageGateLimitMock.mockResolvedValueOnce({ data: null, error: { message: "Synthetic gate query denied" } });
  if (state.includes("new-safety")) safetyIngestLimitMock.mockResolvedValueOnce({ data: [{ id: "new-safety", created_at: "2026-10-19T00:00:00Z" }], error: null });
}

const pendingScenarioReads = (["legacy", "explicit"] as const).flatMap((summary) => [
  { query: "assumptions", read: scenarioAssumptionSetsInMock },
  { query: "packages", read: scenarioDataPackagesInMock },
  { query: "indicators", read: scenarioIndicatorSnapshotsInMock },
  { query: "comparisons", read: scenarioComparisonSnapshotsInMock },
].map((query) => ({ summary, ...query })));

function expectNoGuidedWorkerReads() {
  expect(guidedPageMocks.verify).not.toHaveBeenCalled();
  expect(guidedPageMocks.bytes).not.toHaveBeenCalled();
  for (const table of ["model_run_artifacts", "model_run_kpis", "model_run_stages", "model_attempt_instrument_custody"]) {
    expect(fromMock).not.toHaveBeenCalledWith(table);
  }
  expect(reportSelectMock).toHaveBeenCalledWith(expect.stringContaining("metadata_json"));
  expect(reportEqMock).toHaveBeenCalledWith("id", "72000000-0000-4000-8000-000000000001");
}

function expectLinkByHref(name: RegExp, href: string) {
  const link = screen
    .getAllByRole("link", { name })
    .find((element) => element.getAttribute("href") === href);

  expect(link).toBeDefined();
  expect(link).toHaveAttribute("href", href);
}

/**
 * The 5000ms default is not enough budget for this file, and the reason is not
 * the page. Measured on an idle box: awaiting the server component costs ~1ms
 * and rendering it ~40ms, but the packet page produces an ~80KB DOM, and the
 * FIRST accessible-name query against a freshly rendered tree of that size
 * costs ~400ms on its own — `getByRole("link", { name })` and friends, whose
 * name computation walks the tree and hits jsdom's per-element style
 * resolution. Every later one against the same DOM costs ~15ms, because that
 * pass is cached; `getByText` never triggers it at all.
 *
 * So ~400ms is a floor per rendered page, not a cost that splitting removes —
 * each new test pays it again on its own fresh render. Under contention that
 * floor was measured over 4s. The budget is raised here rather than in
 * vitest.config.ts so it applies to this one heavy page and nothing else: a
 * genuine hang anywhere else in the suite must still fail in five seconds.
 *
 * Do not "fix" the cost by trading `getByRole("link", { name })` for text
 * lookups. That would drop the accessible-name assertion, which is the part a
 * screen-reader user depends on, to make a test faster.
 */
describe("ReportDetailPage", { timeout: 15_000 }, () => {
  beforeEach(() => {
    // resetAllMocks, NOT clearAllMocks: clearing drains recorded calls but
    // leaves an unconsumed `mockResolvedValueOnce` sitting at the head of the
    // queue, where it outranks everything this hook re-arms below and answers
    // the NEXT test's first read instead. Proven by the pair of tests at the
    // end of this file.
    vi.resetAllMocks();
    contributionQuery.select.mockReturnThis();
    contributionQuery.eq.mockReturnThis();
    contributionQuery.order.mockReturnThis();
    contributionQuery.range.mockResolvedValue({ data: [], count: 0, error: null });
    engagementItemsPaging.reset();
    artifactsPaging.reset();
    vi.mocked(readActiveWorkspaceId).mockResolvedValue("workspace-a");
    guidedPageMocks.realControls = false;
    narrativeOrderMock.mockResolvedValue({ data: [], count: 0, error: null });
    guidedPageMocks.verify.mockRejectedValue(new Error("Full guided verification must not run on ordinary page load"));
    guidedPageMocks.bytes.mockRejectedValue(new Error("Worker artifact downloads must not run on ordinary page load"));

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      posture: "under control",
      headline: "Workspace clear",
      detail: "No workspace command pressure is visible in the report-detail fixture.",
      nextCommand: null,
      nextActions: [],
      commandQueue: [],
      fullCommandQueue: [],
      counts: {
        projects: 1,
        activeProjects: 1,
        plans: 0,
        plansNeedingSetup: 0,
        programs: 0,
        activePrograms: 0,
        reports: 1,
        queueDepth: 0,
        reportRefreshRecommended: 0,
        reportNoPacket: 0,
        reportPacketCurrent: 1,
        rtpFundingReviewPackets: 0,
        comparisonBackedReports: 0,
        fundingOpportunities: 0,
        openFundingOpportunities: 0,
        closingSoonFundingOpportunities: 0,
        projectFundingNeedAnchorProjects: 0,
        projectFundingSourcingProjects: 0,
        projectFundingDecisionProjects: 0,
        projectFundingAwardRecordProjects: 0,
        projectFundingReimbursementStartProjects: 0,
        projectFundingReimbursementActiveProjects: 0,
        projectFundingGapProjects: 0,
        overdueDecisionFundingOpportunities: 0,
        aerialMissions: 0,
        aerialActiveMissions: 0,
        aerialReadyPackages: 0,
      },
    });

    reportMaybeSingleMock.mockResolvedValue({
      data: {
        id: "72000000-0000-4000-8000-000000000001",
        workspace_id: "workspace-1",
        project_id: "project-1",
        title: "Downtown Safety Packet",
        report_type: "project_status",
        status: "generated",
        summary: "Report packet summarizing planning evidence and engagement handoff.",
        generated_at: "2026-03-28T18:00:00.000Z",
        latest_artifact_url: null,
        latest_artifact_kind: "html",
        created_at: "2026-03-28T17:00:00.000Z",
        updated_at: "2026-03-28T18:05:00.000Z",
      },
      error: null,
    });

    projectMaybeSingleMock.mockResolvedValue({
      data: {
        jurisdiction_context: null,
        id: "project-1",
        workspace_id: "workspace-1",
        name: "Downtown Mobility Plan",
        summary: "Planning effort focused on corridor safety and access.",
        status: "active",
        plan_type: "corridor",
        delivery_phase: "analysis",
        updated_at: "2026-03-28T18:01:00.000Z",
      },
      error: null,
    });

    workspaceMaybeSingleMock.mockResolvedValue({
      data: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
        slug: "openplan-qa",
        // Bound EXPLICITLY to the CA template, with CA geography, so the live
        // drift board must render CA's gate vocabulary even when the
        // registry's interim default is a DIFFERENT template. The
        // bound-not-default wiring test below leans on this fixture.
        stage_gate_template_id: "ca_stage_gates_v0_1",
        home_geography_source: "tigerweb",
        home_country_code: "US",
        home_subdivision_code: "CA",
      },
      error: null,
    });

    sectionsOrderMock.mockResolvedValue({
      data: [
        {
          id: "section-1",
          section_key: "engagement_summary",
          title: "Engagement summary",
          enabled: true,
          sort_order: 0,
          config_json: { campaignId: "campaign-1" },
        },
      ],
      error: null,
    });

    reportRunsOrderMock.mockResolvedValue({
      data: [],
      count: 0,
      error: null,
    });

    safetyIngestLimitMock.mockResolvedValue({ data: [], error: null });
    safetyIngestOptionsLimitMock.mockResolvedValue({ data: [], error: null });

    artifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_delivery_identity,
          id: "artifact-1",
          artifact_kind: "html",
          generated_at: "2026-03-28T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              linkedRunCount: 0,
              deliverableCount: 2,
              decisionCount: 1,
              projectUpdatedAt: "2026-03-28T18:01:00.000Z",
              stageGateSnapshot: {
                templateId: "ca_stage_gates_v0_1",
                templateVersion: "0.1.0",
                passCount: 1,
                holdCount: 1,
                notStartedCount: 7,
                blockedGate: {
                  gateId: "G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS",
                  sequence: 2,
                  name: "Agreements, Procurement, and Civil Rights Setup",
                  workflowState: "hold",
                  rationale: "Civil rights plan is still missing.",
                  missingArtifacts: ["G02_E03"],
                  requiredEvidenceCount: 4,
                  operatorControlEvidenceCount: 1,
                },
                nextGate: {
                  gateId: "G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS",
                  sequence: 2,
                  name: "Agreements, Procurement, and Civil Rights Setup",
                  workflowState: "hold",
                  rationale: "Civil rights plan is still missing.",
                  missingArtifacts: ["G02_E03"],
                  requiredEvidenceCount: 4,
                  operatorControlEvidenceCount: 1,
                },
                controlHealth: {
                  totalOperatorControlEvidenceCount: 3,
                  gatesWithOperatorControlsCount: 2,
                },
              },
              projectRecordsSnapshot: {
                deliverables: {
                  count: 2,
                  latestTitle: "ADA curb ramp package",
                  latestAt: "2026-03-27T12:00:00.000Z",
                },
                risks: {
                  count: 1,
                  latestTitle: "Grant match exposure",
                  latestAt: "2026-03-26T16:30:00.000Z",
                },
                issues: {
                  count: 1,
                  latestTitle: "Signal timing conflict",
                  latestAt: "2026-03-25T09:15:00.000Z",
                },
                decisions: {
                  count: 1,
                  latestTitle: "Advance quick-build crosswalk package",
                  latestAt: "2026-03-24T18:00:00.000Z",
                },
                meetings: {
                  count: 1,
                  latestTitle: "Operations review",
                  latestAt: "2026-03-23T17:00:00.000Z",
                },
              },
              scenarioSetLinks: [
                {
                  scenarioSetId: "scenario-set-1",
                  scenarioSetTitle: "Downtown alternatives",
                  baselineEntryId: "scenario-entry-baseline",
                  baselineLabel: "Existing conditions",
                  baselineRunId: "run-baseline",
                  baselineRunTitle: "Existing conditions baseline",
                  baselineRunCreatedAt: "2026-03-10T00:00:00.000Z",
                  matchedRunIds: ["run-alt"],
                  matchedEntries: [
                    {
                      entryId: "scenario-entry-alt",
                      entryType: "alternative",
                      label: "Protected bike package",
                      attachedRunId: "run-alt",
                      attachedRunTitle: "Protected bike package run",
                      comparisonStatus: "ready",
                      comparisonLabel: "Ready to compare",
                      comparisonReady: true,
                      entryUpdatedAt: "2026-03-28T17:40:00.000Z",
                      runCreatedAt: "2026-03-12T00:00:00.000Z",
                    },
                  ],
                  comparisonSummary: {
                    totalAlternatives: 1,
                    readyAlternatives: 1,
                    blockedAlternatives: 0,
                    baselineEntryPresent: true,
                    baselineRunPresent: true,
                    label: "Ready to compare",
                  },
                  scenarioSetUpdatedAt: "2026-03-28T17:35:00.000Z",
                  latestMatchedEntryUpdatedAt: "2026-03-28T17:40:00.000Z",
                  latestMatchedRunCreatedAt: "2026-03-12T00:00:00.000Z",
                  comparisonSnapshots: [
                    {
                      comparisonSnapshotId: "comparison-1",
                      candidateEntryId: "scenario-entry-alt",
                      candidateEntryLabel: "Protected bike package",
                      baselineEntryId: "scenario-entry-baseline",
                      label: "Protected bike package vs Existing conditions",
                      status: "ready",
                      updatedAt: "2026-03-28T17:42:00.000Z",
                      indicatorDeltaCount: 3,
                      summary: "Bike and crossing indicators improved against baseline.",
                    },
                  ],
                },
              ],
              reportOrigin: "engagement_campaign_handoff",
              reportReason:
                "Created from an engagement campaign to preserve handoff-ready public input context for project reporting.",
              engagementCampaignSnapshot: {
                id: "campaign-1",
                title: "Downtown listening campaign",
                status: "draft",
                updatedAt: "2026-03-28T17:45:00.000Z",
              },
              engagementReadyForHandoffCount: 4,
              engagementItemCount: 9,
              engagementSnapshotCapturedAt: "2026-03-28T17:45:00.000Z",
              engagementCountsSnapshot: {
                totalItems: 12,
                readyForHandoffCount: 7,
              },
              aerialEvidenceSourceContext: {
                metadataSchemaVersion: "2026-05-aerial-report-source-context",
                missionCount: 1,
                packageCount: 1,
                orphanPackageCount: 0,
                attachmentReadyPackageCount: 1,
                sourceContextPackageCount: 1,
                readiness: "ready",
                label: "Aerial evidence source context attached",
                detail: "1 operator-reviewed aerial package can be cited after human report review.",
                readyUses: ["project", "grant", "report", "public_response"],
                blockedUses: [],
                sourceContext:
                  "Downtown shoulder inventory source context: Drone photo QA notes. Operator-assisted aerial evidence only; attach the cited package and human review notes before using it in a grant, report, or public comment response. No autonomous photogrammetry, regulatory compliance, or survey-grade certification is implied.",
                blockers: [],
                caveat:
                  "Operator-assisted aerial evidence only; attach the cited package and human review notes before using it in a grant, report, or public comment response. No autonomous photogrammetry, regulatory compliance, or survey-grade certification is implied.",
                operatorAssisted: true,
                autonomousPhotogrammetryClaim: false,
                regulatoryComplianceClaim: false,
                surveyGradeCertificationClaim: false,
                missionSummaries: [
                  {
                    missionId: "mission-1",
                    title: "Downtown shoulder inventory",
                    status: "complete",
                    missionType: "corridor_survey",
                    updatedAt: "2026-03-28T17:30:00.000Z",
                    packageCount: 1,
                    readiness: "ready",
                    label: "Ready for project, grant, report, and public response support",
                    detail:
                      "1 operator-reviewed aerial package can be cited after human review.",
                    sourceContext:
                      "Downtown shoulder inventory source context: Drone photo QA notes. Operator-assisted aerial evidence only; attach the cited package and human review notes before using it in a grant, report, or public comment response. No autonomous photogrammetry, regulatory compliance, or survey-grade certification is implied.",
                    attachmentReadyPackageCount: 1,
                    sourceContextPackageCount: 1,
                    readyUses: ["project", "grant", "report", "public_response"],
                    blockers: [],
                  },
                ],
              },
            },
          },
        },
      ],
      error: null,
    });

    runsInMock.mockResolvedValue({
      data: [],
      error: null,
    });

    campaignMaybeSingleMock.mockResolvedValue({
      data: {
        id: "campaign-1",
        title: "Downtown listening campaign",
        summary: "Capture walking and crossing feedback from residents and corridor users.",
        public_description: null,
        status: "active",
        engagement_type: "comment_collection",
        share_token: "share-token-12345",
        allow_public_submissions: true,
        submissions_closed_at: null,
        updated_at: "2026-03-28T17:50:00.000Z",
      },
      error: null,
    });

    engagementCategoriesOrderCreatedMock.mockResolvedValue({
      data: [
        {
          id: "category-1",
          label: "Safety",
          slug: "safety",
          description: "Crossings and speed management",
          sort_order: 0,
          created_at: "2026-03-20T10:00:00.000Z",
          updated_at: "2026-03-27T10:00:00.000Z",
        },
      ],
      error: null,
    });

    engagementItemsOrderMock.mockResolvedValue({
      data: [
        {
          id: "item-1",
          campaign_id: "campaign-1",
          category_id: "category-1",
          status: "approved",
          source_type: "map_pin",
          latitude: 39.12,
          longitude: -121.65,
          moderation_notes: null,
          created_at: "2026-03-28T17:20:00.000Z",
          updated_at: "2026-03-28T18:10:00.000Z",
        },
      ],
      error: null,
    });

    scenarioSetsInMock.mockResolvedValue({
      data: [{ id: "scenario-set-1", updated_at: "2026-03-28T18:20:00.000Z" }],
      error: null,
    });

    scenarioAssumptionSetsInMock.mockResolvedValue({ data: [], error: null });
    scenarioDataPackagesInMock.mockResolvedValue({ data: [], error: null });
    scenarioIndicatorSnapshotsInMock.mockResolvedValue({ data: [], error: null });
    scenarioComparisonSnapshotsInMock.mockResolvedValue({ data: [], error: null });
    projectFundingProfileLimitMock.mockResolvedValue({
      data: [{
        id: "profile-1", project_id: "project-1",
        funding_need_amount: 1000000,
        local_match_need_amount: 100000,
        notes: null,
        updated_at: "2026-03-28T15:00:00.000Z",
      }],
      count: 1, error: null,
    });
    fundingAwardsOrderMock.mockResolvedValue({
      data: [
        {
          ...openAward, id: "award-1", match_posture: "secured",
          awarded_amount: 700000, match_amount: 100000,
          obligation_due_at: "2026-06-30T00:00:00.000Z",
          updated_at: "2026-03-28T15:15:00.000Z",
          created_at: "2026-03-28T15:00:00.000Z",
        },
      ],
      error: null,
    });
    fundingOpportunitiesOrderMock.mockResolvedValue({
      data: [
        {
          id: "opportunity-1", has_source_backed_issuance: false,
          expected_award_amount: 350000,
          decision_state: "pursue",
          opportunity_status: "open",
          closes_at: "2026-04-30T00:00:00.000Z",
          updated_at: "2026-03-28T15:20:00.000Z",
          created_at: "2026-03-28T15:10:00.000Z",
        },
      ],
      error: null,
    });
    billingInvoicesOrderMock.mockResolvedValue({ data: [], error: null });
    dataDatasetLinksOrderMock.mockResolvedValue({
      data: [
        {
          dataset_id: "dataset-1",
          project_id: "project-1",
          relationship_type: "analysis_source",
          linked_at: "2026-03-28T14:00:00.000Z",
        },
      ],
      error: null,
    });
    dataDatasetsInMock.mockResolvedValue({
      data: [
        {
          id: "dataset-1",
          name: "Downtown safety indicators",
          status: "ready",
          geography_scope: "corridor",
          geometry_attachment: "analysis_corridor",
          thematic_metric_key: "crash_rate",
          citation_text: "Local safety inventory and TIMS extract.",
          source_url: "https://example.test/safety",
          license_label: "Public agency data",
          vintage_label: "2026",
          schema_version: "v1",
          checksum: "checksum-1",
          row_count: 128,
          last_refreshed_at: "2026-03-28T13:00:00.000Z",
        },
      ],
      error: null,
    });
    dataRefreshJobsOrderMock.mockResolvedValue({
      data: [
        {
          dataset_id: "dataset-1",
          status: "succeeded",
          started_at: "2026-03-28T12:50:00.000Z",
          completed_at: "2026-03-28T13:00:00.000Z",
          created_at: "2026-03-28T12:45:00.000Z",
        },
      ],
      error: null,
    });

    stageGateLimitMock.mockResolvedValue({
      data: matchingStageGateDecisions().map((row) => row.decision === "HOLD"
        ? { ...row, gate_id: "G03_ENVIRONMENTAL_CEQA_VMT_METHOD", missing_artifacts: ["G03_E01"] } : row),
      count: 2,
      error: null,
    });

    deliverablesOrderMock.mockResolvedValue({
      data: [
        {
          id: "deliverable-1",
          title: "ADA curb ramp package",
          due_date: "2026-03-30T00:00:00.000Z",
          created_at: "2026-03-27T12:00:00.000Z",
        },
        {
          id: "deliverable-2",
          title: "Signal retiming memo",
          due_date: "2026-03-21T00:00:00.000Z",
          created_at: "2026-03-20T00:00:00.000Z",
        },
        {
          id: "deliverable-3",
          title: "Transit stop access packet",
          due_date: "2026-03-19T00:00:00.000Z",
          created_at: "2026-03-18T00:00:00.000Z",
        },
      ],
      error: null,
    });

    risksOrderMock.mockResolvedValue({
      data: [
        {
          id: "risk-1",
          title: "Grant match exposure",
          created_at: "2026-03-27T16:30:00.000Z",
        },
      ],
      error: null,
    });

    issuesOrderMock.mockResolvedValue({
      data: [
        {
          id: "issue-1",
          title: "Signal timing conflict",
          created_at: "2026-03-25T09:15:00.000Z",
        },
      ],
      error: null,
    });

    decisionsOrderMock.mockResolvedValue({
      data: [
        {
          id: "decision-1",
          title: "Advance quick-build crosswalk package",
          decided_at: "2026-03-28T19:00:00.000Z",
          created_at: "2026-03-24T18:00:00.000Z",
        },
      ],
      error: null,
    });

    meetingsIdOrderMock.mockResolvedValue({
      data: [
        {
          id: "meeting-1",
          title: "Operations review",
          meeting_at: "2026-03-29T09:00:00.000Z",
          created_at: "2026-03-23T17:00:00.000Z",
        },
      ],
      error: null,
    });

    membershipMaybeSingleMock.mockReset().mockResolvedValue({
      data: { workspace_id: "workspace-1", user_id: "user-1", role: "member" }, error: null,
    });
    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  /**
   * These seven tests were one test carrying ~120 assertions, which took 1197ms
   * on an idle box and failed at 5216ms under a contended one — passing in
   * isolation every time anyone looked at it.
   *
   * Splitting is not only about the clock. A single failing assertion in that
   * test reported "this page is wrong" and left you to find out which of seven
   * panels broke; each of these names the panel it covers, so the failure says
   * where to look. Keep new assertions in the group they belong to rather than
   * appending them to whichever test is nearest.
   */
  function expectReportMembershipQuery() {
    expect(readActiveWorkspaceId).not.toHaveBeenCalled();
    expect(membershipSelectMock).toHaveBeenCalledWith("workspace_id, user_id, role");
    expect(membershipEqWorkspaceMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
    expect(membershipEqUserMock).toHaveBeenCalledWith("user_id", "user-1");
    expect(membershipMaybeSingleMock).toHaveBeenCalledTimes(1);
  }

  function selectNarrativeAccessFixture() {
    guidedPageMocks.realControls = true;
    sectionsOrderMock.mockResolvedValue({ data: [{ id: "narrative-section", section_key: "status_snapshot",
      title: "Status snapshot", enabled: true, sort_order: 0, config_json: {} }], error: null });
    narrativeOrderMock.mockResolvedValue({ data: [{ id: "draft-1", section_key: "status_snapshot",
      draft_markdown: "Retained synthetic draft for access review.", status: "draft", model: "synthetic" }], count: 1, error: null });
  }

  it.each(["error", "throw", "truncated", "unknown count", "missing data", "empty", "writer error"])(
    "distinguishes missing draft evidence from a complete empty result with %s", async (fault) => {
      selectNarrativeAccessFixture();
      const role = fault === "writer error" ? "member" : "viewer";
      membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role }, error: null });
      if (fault === "throw") narrativeOrderMock.mockRejectedValueOnce(new Error("PRIVATE draft read diagnostic"));
      else narrativeOrderMock.mockResolvedValueOnce({
        data: fault === "missing data" ? null : [],
        count: fault === "unknown count" ? null : fault === "truncated" ? 1 : 0,
        error: fault.endsWith("error") ? { message: "PRIVATE draft read diagnostic" } : null,
      });
      await renderReport("packet");
      expect(narrativeSelectMock).toHaveBeenCalledWith(
        "id, section_key, draft_markdown, model, status, grounding_json, grounded_sentence_count, total_sentence_count, accepted_markdown, accepted_at, created_at",
        { count: "exact" }
      );
      expect(narrativeEqKindMock).toHaveBeenCalledWith("target_kind", "report_section");
      expect(narrativeEqTargetMock).toHaveBeenCalledWith("target_id", "72000000-0000-4000-8000-000000000001");
      expect(narrativeOrderMock).toHaveBeenCalledWith("created_at", { ascending: false });
      const panel = document.getElementById("report-narrative-draft-panel")!;
      expect(panel).toBeInTheDocument();
      expect(panel.querySelector("textarea, input, button")).toBeNull();
      expect(screen.getByRole("link", { name: "Download HTML" })).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent("PRIVATE draft read diagnostic");
      if (fault === "empty") {
        expect(panel).toHaveTextContent("No saved draft.");
        expect(panel).not.toHaveAttribute("role", "alert");
      } else {
        expect(panel).toHaveTextContent("Saved drafts could not be verified.");
        expect(panel).toHaveAttribute("role", "alert");
        expect(panel).not.toHaveTextContent("No saved draft.");
      }
    });

  it("shows report dates on the report workspace calendar", async () => {
    workspaceMaybeSingleMock.mockResolvedValue({ data: { ...(await workspaceMaybeSingleMock()).data, time_zone: "America/Chicago" }, error: null });
    render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));
    expect(document.body.textContent).toContain("Created Mar 28, 2026, 12:00 PM CDT");
    expect(document.body.textContent).toContain("Updated Mar 28, 2026, 1:05 PM CDT");
  });

  it("defaults standard report detail to read-only when permission props are omitted", async () => {
    selectNarrativeAccessFixture();
    const page = await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) });
    const detail = Children.toArray(page.props.children).find((child) => isValidElement(child) && child.type === ReportStandardDetail);
    if (!isValidElement<ComponentProps<typeof ReportStandardDetail>>(detail)) throw new Error("Standard report detail was not returned");
    render(<ReportStandardDetail {...detail.props} canWrite={undefined} permissionsUnavailable={undefined} />);
    expect(guidedPageMocks.controls).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("This report is read-only for your account.")).toBeInTheDocument();
    expect(screen.getByText("Retained synthetic draft for access review.")).toBeInTheDocument();
  });

  it.each(["owner", "admin", "member"])("renders standard report editors for the report workspace %s", async (role) => {
    selectNarrativeAccessFixture();
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role }, error: null });
    await renderReport("packet");
    expectReportMembershipQuery();
    expect(screen.getByRole("button", { name: "Save details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate the report packet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^(Re)?generate (HTML|PDF) packet$/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Edit Status snapshot draft")).toBeInTheDocument();
    expect(screen.getByTestId("report-narrative-draft-panel")).toBeInTheDocument();
    expect(screen.queryByText("This report is read-only for your account.")).not.toBeInTheDocument();
  });

  it.each(["packet", "history"] as const)("opens generated files in Evidence from %s without losing the return link", async tab => {
    guidedPageMocks.realControls = true;
    const previous = window.location.href;
    const path = "/reports/72000000-0000-4000-8000-000000000001?backTo=%2Fprojects&tab=";
    try {
      window.history.replaceState(null, "", path + tab);
      await renderReport(tab);
      fireEvent.click(screen.getByRole("link", { name: "View files and deliveries" }));
      expect(routerPushMock).toHaveBeenCalledExactlyOnceWith(path + "evidence#artifact-files");
    } finally {
      window.history.replaceState(null, "", previous);
    }
  });

  it.each(["packet", "evidence", "history"] as const)("keeps standard report records read-only for a viewer on %s", async (tab) => {
    selectNarrativeAccessFixture();
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "viewer" }, error: null });
    await renderReport(tab);
    expectReportMembershipQuery();
    expect(guidedPageMocks.controls).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /generate.*packet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    for (const id of ["report-controls", "detail-title", "detail-summary", "detail-status"]) {
      expect(document.getElementById(id)).toBeInTheDocument();
    }
    expect(document.getElementById("detail-title")).toHaveTextContent("Downtown Safety Packet");
    expect(document.getElementById("detail-summary")).toHaveTextContent("Report packet summarizing");
    expect(document.getElementById("detail-status")).toHaveTextContent("Generated");
    expect(screen.getByText("This report is read-only for your account.")).toBeInTheDocument();
    if (tab === "packet") {
      expectLinkByHref(/Report review/i, "/reports/72000000-0000-4000-8000-000000000001");
      expectLinkByHref(/Review saved report details/i, "#report-controls");
      expect(screen.queryByText("Report packet")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Download HTML" })).toHaveAttribute("href",
        "/api/reports/72000000-0000-4000-8000-000000000001/artifacts/artifact-1/download");
      expect(screen.getByText("Packet release review")).toBeInTheDocument();
      expect(screen.getByText("Retained synthetic draft for access review.")).toBeInTheDocument();
      expect(document.getElementById("report-narrative-draft-panel")).toBeInTheDocument();
      expect(document.getElementById("narrative-grounding-line-status_snapshot")).toHaveTextContent("Grounding check not recorded");
    }
    if (tab === "evidence") expect(screen.getByText("Status snapshot")).toBeInTheDocument();
    if (tab === "history") expect(document.getElementById("drift-since-generation")).toBeInTheDocument();
  });

  it.each(["absent", "error", "throw", "wrong workspace", "wrong user", "malformed role", "unknown role"])(
    "withholds all standard report editors when membership is %s", async (fault) => {
      selectNarrativeAccessFixture();
      const member = { workspace_id: "workspace-1", user_id: "user-1", role: "owner" as unknown };
      if (fault === "wrong workspace") member.workspace_id = "workspace-a";
      if (fault === "wrong user") member.user_id = "another-user";
      if (fault === "malformed role") member.role = 42;
      if (fault === "unknown role") member.role = "reader";
      if (fault === "throw") membershipMaybeSingleMock.mockRejectedValueOnce(new Error("PRIVATE membership diagnostic"));
      else membershipMaybeSingleMock.mockResolvedValueOnce({ data: fault === "absent" ? null : member,
        error: fault === "error" ? { message: "PRIVATE membership diagnostic" } : null });
      await renderReport("packet");
      expectReportMembershipQuery();
      expect(guidedPageMocks.controls).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Save details|generate.*packet|Accept|Dismiss|draft/i })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Download HTML" })).toBeInTheDocument();
      expect(screen.getByText("Retained synthetic draft for access review.")).toBeInTheDocument();
      expect(screen.queryByText(/PRIVATE membership diagnostic/)).not.toBeInTheDocument();
      if (!["absent", "unknown role"].includes(fault)) {
        expect(screen.getByText("Editing permissions could not be verified. Reload this page to try again.")).toBeInTheDocument();
      }
    });

  it.each(["error", "throw", "missing", "truncated", "unknown count", "empty"] as const)("handles citation link availability on the real route: %s", async (fault) => {
    selectNarrativeAccessFixture();
    if (fault === "throw") reportRunsOrderMock.mockRejectedValueOnce(new Error("PRIVATE citation route diagnostic"));
    else reportRunsOrderMock.mockResolvedValueOnce({ data: fault === "missing" || fault === "error" ? null : [],
      count: fault === "truncated" ? 1 : fault === "unknown count" ? null : 0,
      error: fault === "error" ? { message: "PRIVATE citation route diagnostic" } : null });
    await renderReport("packet");
    expect(reportRunsEqMock).toHaveBeenCalledWith("report_id", "72000000-0000-4000-8000-000000000001");
    expect(screen.getByRole("link", { name: "Download HTML" })).toHaveAttribute("href",
      "/api/reports/72000000-0000-4000-8000-000000000001/artifacts/artifact-1/download");
    expect(document.body).not.toHaveTextContent("PRIVATE citation route diagnostic");
    if (fault === "empty") {
      expect(guidedPageMocks.controls).toHaveBeenCalled();
      expect(screen.queryByText(/Reload this report before changing its evidence selections/)).not.toBeInTheDocument();
    } else {
      expect(guidedPageMocks.controls).not.toHaveBeenCalled();
      expect(screen.getByText(/Reload this report before changing its evidence selections/)).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Saved model citations" })).toHaveTextContent("Saved model citations are unavailable");
      expect(screen.queryByText("No model citations are available from the sources that loaded.")).not.toBeInTheDocument();
      expect(screen.getByText("Linked runs").parentElement).toHaveTextContent("Unavailable");
      expect(document.body).toHaveTextContent("Saved run citations unavailable");
      expect(screen.queryByRole("region", { name: "Saved evidence summary" })).not.toBeInTheDocument();
      expect(screen.queryByText("This report is read-only for your account.")).not.toBeInTheDocument();
    }
  });

  it("shows full project and workspace names in the packet summary", async () => {
    const projectName = "Upper Valley floodplain and community access planning study";
    const workspaceName = "WesternRegionalTransportationPlanningPartnership";
    projectMaybeSingleMock.mockResolvedValueOnce({ data: { ...(await projectMaybeSingleMock()).data, name: projectName }, error: null });
    workspaceMaybeSingleMock.mockResolvedValueOnce({ data: { ...(await workspaceMaybeSingleMock()).data, name: workspaceName }, error: null });
    await renderReport("packet");
    for (const [label, name] of [["Project", projectName], ["Workspace", workspaceName]]) {
      const card = screen.getByText(label, { selector: ".module-summary-label" }).parentElement!;
      const value = within(card).getByText(name);
      expect(value).toHaveClass("module-summary-value", "whitespace-normal", "[overflow-wrap:anywhere]");
      expect(value).not.toHaveClass("truncate");
    }
  });

  it.each(["viewer", "unknown", "member"])("gives achievable instructions for an empty report as %s", async (access) => {
    membershipMaybeSingleMock.mockResolvedValue({ data: access === "unknown" ? null :
      { workspace_id: "workspace-1", user_id: "user-1", role: access }, error: null });
    artifactsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    await renderReport("evidence");
    expect(screen.getByText("No linked runs")).toBeInTheDocument();
    expect(screen.getByText("No files yet")).toBeInTheDocument();
    if (access === "member") {
      expect(screen.getByText(/Use the generation control/)).toBeInTheDocument();
      expect(screen.getByText(/Attach analysis runs when creating a report/)).toBeInTheDocument();
      expect(screen.queryByText(/A report editor can generate/)).not.toBeInTheDocument();
    } else {
      expect(screen.getByText("This report has no saved analysis runs.")).toBeInTheDocument();
      expect(screen.getByText("A report editor can generate the first packet.")).toBeInTheDocument();
      expect(screen.queryByText(/Use the generation control|Attach analysis runs/)).not.toBeInTheDocument();
    }
  });

  it("withholds first packet advice after the saved files fail to load", async () => {
    artifactsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "private saved file diagnostic" } });
    await renderReport("evidence");
    expect(screen.getByText("Saved report files could not be read. Reload this page to try again.")).toBeInTheDocument();
    expect(screen.queryByText(/No files yet|Use the generation control|A report editor can generate/)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("private saved file diagnostic");
  });

  it("keeps unreadable sections distinct from an empty report", async () => {
    sectionsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "private section diagnostic" } });
    await renderReport("evidence");
    expect(screen.getByText("Packet sections").parentElement).toHaveTextContent("Section count unavailable");
    expect(screen.queryByText("0/0 enabled")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Generated files" })).toHaveAttribute("id", "artifact-files");
    expect(document.body).not.toHaveTextContent("private section diagnostic");
  });

  it("does not point a reader to absent history beneath an empty run audit", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "viewer" }, error: null });
    artifactsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    await renderReport("history");
    expect(screen.getByText("No linked model run")).toBeInTheDocument();
    expect(screen.getByText("No model run is cited in this report.")).toBeInTheDocument();
    expect(screen.queryByText(/run gate to list|provenance remains below/)).not.toBeInTheDocument();
  });

  it("retains the stored summary when current citation links cannot be checked", async () => {
    selectNarrativeAccessFixture();
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "viewer" }, error: null });
    reportRunsOrderMock.mockResolvedValueOnce({ data: null, count: null, error: { message: "private citation failure" } });
    const saved = (await artifactsOrderMock()).data[0];
    artifactsOrderMock.mockResolvedValueOnce({ data: [{ ...saved, metadata_json: { sourceContext: {
      ...saved.metadata_json.sourceContext, linkedRunCount: 4, evidenceChainSummary: { linkedRunCount: 4, scenarioSetLinkCount: 2 },
    } } }], error: null });
    await renderReport("packet");
    expect(screen.getByText("Linked runs").parentElement).toHaveTextContent("Unavailable");
    const analysis = screen.getByRole("heading", { name: "Corridor analysis" }).closest(".module-record-main")!;
    expect(analysis).toHaveTextContent("Unavailable");
    expect(analysis.querySelector(".lucide-circle-check")).toBeNull();
    const summary = screen.getByRole("region", { name: "Saved evidence summary" });
    expect(summary).toHaveTextContent("4 linked runs");
    expect(summary).toHaveTextContent("2 scenario sets");
    expect(summary).not.toHaveTextContent("0 linked runs");
    expect(screen.getByRole("link", { name: "Download HTML" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("private citation failure");
    expect(guidedPageMocks.controls).not.toHaveBeenCalled();
  });

  it.each([undefined, -1, 3.5, "4"] as const)(
    "withholds an incomplete stored run count of %s after live citation failure", async (linkedRunCount) => {
      selectNarrativeAccessFixture();
      membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "viewer" }, error: null });
      reportRunsOrderMock.mockResolvedValue({ data: null, count: null, error: { message: "private citation failure" } });
      const saved = (await artifactsOrderMock()).data[0];
      artifactsOrderMock.mockResolvedValue({ data: [{ ...saved, metadata_json: {
        sourceContext: { evidenceChainSummary: { linkedRunCount } },
      } }], error: null });
      await renderReport("packet");
      expect(screen.queryByRole("region", { name: "Saved evidence summary" })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Download HTML" })).toBeInTheDocument();
      cleanup();
      await renderReport("history");
      expect(screen.getByText("Linked runs").parentElement).toHaveTextContent("Unavailable");
      expect(screen.getByText(/^Unavailable runs,/)).toBeInTheDocument();
    }
  );

  it("shows the evidence summary for a reader after a complete empty citation read", async () => {
    selectNarrativeAccessFixture();
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "viewer" }, error: null });
    reportRunsOrderMock.mockResolvedValueOnce({ data: [], count: 0, error: null });
    await renderReport("packet");
    expect(screen.getByRole("region", { name: "Saved evidence summary" })).toHaveTextContent("What this report rests on");
    expect(guidedPageMocks.controls).not.toHaveBeenCalled();
  });

  it.each(["same scope", "wrong workspace", "wrong project", "missing scope", "uncited detail", "no project", "campaign", "campaign, wrong workspace", "writer"] as const)(
    "labels older saved citations without widening picker choices: %s", async (scope) => {
      selectNarrativeAccessFixture();
      const campaign = scope.startsWith("campaign");
      if (scope === "no project" || campaign) {
        const report = (await reportMaybeSingleMock()).data;
        reportMaybeSingleMock.mockResolvedValue({ data: { ...report, project_id: null, engagement_campaign_id: campaign ? "campaign-1" : null }, error: null });
      }
      membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: scope === "writer" ? "member" : "viewer" }, error: null });
      reportRunsOrderMock.mockResolvedValueOnce({ count: 1, data: [{ id: "older-link", report_id: "72000000-0000-4000-8000-000000000001", run_id: null, model_run_id: "older-model", county_run_id: null, sort_order: 0 }], error: null });
      modelRunsInMock.mockResolvedValueOnce({ data: [{ id: scope === "uncited detail" ? "uncited-model" : "older-model", run_title: "Older saved route demand", engine_key: "aequilibrae", status: "succeeded",
        workspace_id: scope.endsWith("wrong workspace") ? "other-workspace" : scope === "missing scope" ? undefined : "workspace-1",
        project_id: scope === "wrong project" ? "other-project" : scope === "missing scope" ? undefined : scope === "no project" ? null : "project-1" }], error: null });
      const pickerOption = { id: "newer-model", run_title: "Newer picker choice", engine_key: "aequilibrae", status: "succeeded" };
      claimStatusInMock.mockResolvedValue({ data: [], error: null });
      modelRunsLimitMock.mockResolvedValueOnce({ data: [pickerOption], error: null });
      savedEvidencePageMocks.agreement.mockResolvedValue({ evidence: [], selections: [] });
      await renderReport("packet");
      if (campaign) expect(screen.getByText("Engagement report")).toBeInTheDocument();
      // A report with no project has no project jurisdiction baseline to have lost.
      if (scope === "no project" || campaign) expect(document.body).not.toHaveTextContent(/historically untracked|historical packet did not track/i);
      expect(modelRunsSelectMock).toHaveBeenCalledWith("id, workspace_id, project_id, run_title, engine_key, status, created_at");
      expect(modelRunsInMock).toHaveBeenCalledWith("id", ["older-model"]);
      expect(claimStatusSelectMock).toHaveBeenCalledWith("model_run_id, claim_status");
      expect(claimStatusInMock).toHaveBeenCalledWith("model_run_id", expect.arrayContaining(["older-model"]));
      if (scope === "writer") {
        expect(guidedPageMocks.controls).toHaveBeenCalledWith(expect.objectContaining({ citedModelRunIds: ["older-model"],
          modelRunOptions: [{ id: "newer-model", title: "Newer picker choice", engineKey: "aequilibrae", status: "succeeded" }] }));
      } else {
        const citations = screen.getByRole("region", { name: "Saved model citations" });
        // The saved citation is listed once, by name or as unavailable, never by id.
        const citation = within(citations).getByRole("listitem");
        expect(citations).not.toHaveTextContent("older-model");
        expect(citations).not.toHaveTextContent("Newer picker choice");
        if (scope === "same scope" || scope === "campaign") expect(citation).toHaveTextContent(/^Older saved route demand · Fast Screening · Succeeded$/);
        else expect(citation).toHaveTextContent(/^Cited model run details unavailable$/);
        expect(guidedPageMocks.controls).not.toHaveBeenCalled();
      }
    });

  it.each(["viewer", "permission error", "writer"] as const)("retains loaded saved evidence with %s access", async (access) => {
    const saved = selectGuidedPageFixture();
    const metadata = { guidedComparisonSelectionV1: saved,
      agreementCorridorSelections: [{ modelRunId: "saved-model", corridor: "Loaded Avenue" }],
      safetyIngestSelections: [{ ingestId: "loaded-crash" }],
      aerialOrthoSelections: [{ custodyId: "88000000-0000-4000-8000-000000000001" }],
    };
    reportMaybeSingleMock.mockReset().mockResolvedValue({ data: {
      id: "72000000-0000-4000-8000-000000000001", workspace_id: "workspace-1", project_id: "project-1",
      report_type: "analysis_summary", title: "Loaded saved evidence report", status: "generated", summary: null,
      rtp_cycle_id: null, engagement_campaign_id: null, generated_at: "2026-03-28T18:00:00Z",
      latest_artifact_kind: "html", latest_artifact_url: null, created_at: "2026-03-28T17:00:00Z", updated_at: "2026-03-28T18:05:00Z",
      metadata_json: metadata,
    }, error: null });
    guidedPageMocks.realControls = true;
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1",
      role: access === "writer" ? "member" : "viewer" }, error: access === "permission error" ? { message: "PRIVATE saved evidence role failure" } : null });
    reportRunsOrderMock.mockResolvedValue({ count: 1, data: [{ id: "saved-citation", report_id: "72000000-0000-4000-8000-000000000001", run_id: null, model_run_id: "saved-model", county_run_id: null, sort_order: 0 }], error: null });
    modelRunsLimitMock.mockResolvedValue({ data: [{ id: "saved-model", run_title: "Loaded dual demand", engine_key: "aequilibrae", status: "succeeded" }], error: null });
    safetyIngestOptionsLimitMock.mockResolvedValue({ data: [{ id: "loaded-crash", source_label: "Loaded crash acquisition", created_at: "2026-12-01T12:00:00Z", crash_count: 14, geocoded_count: 11 }], error: null });
    savedEvidencePageMocks.agreement.mockImplementation((input: Parameters<typeof import("@/lib/reports/dual-demand-agreement").loadReportDualDemandAgreementPanel>[0]) => Promise.resolve({
      selections: readAgreementCorridorSelections(input.reportMetadata),
      evidence: input.modelRunIds.map((modelRunId) => ({ modelRunId, state: { status: "verified", agreement: {
        schemaVersion: "openplan.corridor_agreement.v2", modelRunId, artifactId: "loaded-agreement-artifact",
        artifactSha256: "a".repeat(64), assignmentProfileSha256: "b".repeat(64), networkSettingsSha256: "c".repeat(64), networkStateSha256: "d".repeat(64),
        methods: { first: "AequilibraE", second: "ActivitySim" }, permittedAttributionScale: "corridor",
        thresholds: { minimumVolume: 100, gehClose: 5, gehMarginal: 10 }, isAverage: false,
        aggregate: { linksCompared: 5, linksCarryingMeaningfulTraffic: 5, agreeShareAllLinks: 0.6, agreeShareMeaningfulLinks: 0.6,
          divergeShareMeaningfulLinks: 0.4, agreeShareByVolume: 0.7, medianGehMeaningfulLinks: 2.16 },
        mandatoryCaveats: ["Loaded screening result remains inconclusive."],
        namedCorridors: [
          { corridor: "Loaded Avenue", links: 3, firstVolume: 2100, secondVolume: 2200, geh: 2.16, classification: "agree" },
          { corridor: "Unselected Street", links: 2, firstVolume: 200, secondVolume: 600, geh: 20, classification: "diverge" },
        ],
      } } })),
    } satisfies Awaited<ReturnType<typeof import("@/lib/reports/dual-demand-agreement").loadReportDualDemandAgreementPanel>>));

    claimStatusInMock.mockResolvedValue({ data: [{ model_run_id: "saved-model", claim_status: "prototype_only" }], error: null });
    const reportId = "72000000-0000-4000-8000-000000000001";
    const campaignFiles = "/api/engagement/campaigns/campaign-1/reports?reportId=" + reportId;
    const comparisons = "/api/reports/guided-comparisons?projectId=project-1";
    const discovery = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === campaignFiles) return Response.json({
        canWrite: true,
        jobs: ["queued", "failed", "complete"].map((status) => ({
          id: "export-" + status, report_id: reportId, status, phase: "review", scope: "public",
          snapshot_sha256: "a".repeat(64), filters_json: {}, artifacts_json: [{ format: "csv" }],
        })),
      });
      if (url === comparisons) return Response.json({ options: [] });
      throw new Error("Unexpected report request");
    });
    try {
      await renderReport("packet");

      expectReportMembershipQuery();
      expect(reportRunsSelectMock).toHaveBeenCalledWith("id, report_id, run_id, model_run_id, county_run_id, sort_order", { count: "exact" });
      expect(modelRunsSelectMock).toHaveBeenCalledWith("id, run_title, engine_key, status");
      expect(safetyIngestSelectMock).toHaveBeenCalledWith("id, source_label, created_at, crash_count, geocoded_count");
      expect(claimStatusSelectMock).toHaveBeenCalledWith("model_run_id, claim_status");
      expect(claimStatusInMock).toHaveBeenCalledWith("model_run_id", ["saved-model"]);
      expect(savedEvidencePageMocks.agreement).toHaveBeenCalledWith(expect.objectContaining({
        workspaceId: "workspace-1", projectId: "project-1", modelRunIds: ["saved-model"], reportMetadata: metadata,
      }));
      expect(await screen.findByRole("link", { name: "Download CSV" })).toHaveAttribute("href",
        "/api/engagement/campaigns/campaign-1/reports/export-complete/download?format=csv");
      expect(discovery).toHaveBeenCalledWith(campaignFiles);
      if (access === "writer") {
        expect(await screen.findByText("This project has no saved baseline and build comparison to include.")).toBeInTheDocument();
        expect(discovery).toHaveBeenCalledWith(comparisons, expect.objectContaining({ signal: expect.anything() }));
        expect(screen.getByRole("button", { name: "Cancel preparation" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Retry saved snapshot" })).toBeInTheDocument();
        expect(screen.queryByRole("article", { name: "Saved report evidence" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Save details" })).toBeInTheDocument();
        const editor = screen.getByTestId("dual-demand-agreement-panel");
        expect(within(editor).getByRole("checkbox", { name: /Loaded Avenue/ })).toBeChecked();
        expect(within(editor).getByRole("checkbox", { name: /Unselected Street/ })).not.toBeChecked();
        expect(editor).toHaveTextContent("60% agree on meaningful links");
      } else {
        const panel = screen.getByRole("article", { name: "Saved report evidence" });
        expect(panel).toHaveTextContent("A saved comparison is included.");
        for (const internal of [saved.snapshotId, saved.bindingSha256, "saved-model", "loaded-crash", "88000000"]) expect(panel).not.toHaveTextContent(internal);
        expect(panel).toHaveTextContent("Loaded dual demand");
        expect(panel).toHaveTextContent("60% agree on meaningful links");
        expect(panel).toHaveTextContent("Loaded screening result remains inconclusive.");
        const values = within(panel).getByRole("region", { name: "Agreement for Loaded dual demand" });
        expect(within(values).getByText("Loaded Avenue").closest("li")).toHaveTextContent("Selected in saved report. AequilibraE 2,100 · ActivitySim 2,200 · GEH 2.16 · Agree");
        expect(within(values).getByText("Unselected Street").closest("li")).toHaveTextContent("Not selected in saved report");
        expect(within(panel).getByText("Loaded Avenue · Loaded dual demand")).toBeInTheDocument();
        expect(panel).toHaveTextContent("Loaded crash acquisition · 14 reported · 11 mappable");
        expect(within(within(panel).getByRole("region", { name: "Saved aerial image" })).getByRole("listitem")).toHaveTextContent(/^Selected image details unavailable$/);
        expect(panel.querySelector("input, select, textarea, button, form")).toBeNull();
        expect(guidedPageMocks.controls).not.toHaveBeenCalled();
        expect(screen.queryByRole("button", { name: /Save details|generate.*packet/i })).not.toBeInTheDocument();
        if (access === "permission error") expect(screen.getByText("Editing permissions could not be verified. Reload this page to try again.")).toBeInTheDocument();
        expect(screen.queryByText(/PRIVATE saved evidence role failure/)).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Cancel preparation|Retry saved snapshot/i })).not.toBeInTheDocument();
        expect(discovery.mock.calls).toEqual([[campaignFiles]]);
      }
    } finally {
      discovery.mockRestore();
    }
  });

  it.each(["packet", "evidence", "history"] as const)("loads a saved guided comparison on %s without full verification or worker bytes", async (tab) => {
    const saved = selectGuidedPageFixture();
    await renderReport(tab);
    expectNoGuidedWorkerReads();
    expect(guidedPageMocks.controls).toHaveBeenCalledWith(expect.objectContaining({
      guidedComparison: expect.objectContaining({ snapshotId: saved.snapshotId, bindingSha256: saved.bindingSha256,
        problem: null, liveEvidenceStatus: "unassessed" }),
    }));
    expect(screen.queryByText(/Exact four-output selection verified/)).not.toBeInTheDocument();
    expect(screen.queryByText(/KPI receipts, assumptions, population and artifact bytes match/)).not.toBeInTheDocument();
    if (tab === "packet") expect(screen.getByText("Saved binding checked; live evidence unassessed")).toBeInTheDocument();
    if (tab === "history") expect(screen.getByText(/This page does not check the model files again/)).toBeInTheDocument();
  });

  it("separates each scenario set and preserves its latest assumption, package, indicator and comparison dates", () => {
    const ours = (day: number) => ({ scenario_set_id: "retained", updated_at: "2026-03-" + day + "T16:00:00.000Z" });
    const other = { scenario_set_id: "another", updated_at: "2026-03-29T16:00:00.000Z", snapshot_at: "2026-03-28T16:00:00.000Z" };
    const rows = {
      assumptions: [other, ours(22), ours(21)],
      packages: [ours(18), other],
      indicators: [other, { ...ours(20), snapshot_at: "2026-03-19T16:00:00.000Z" }],
      comparisons: [ours(17), ours(23), other],
    };
    expect(summarizeScenarioSources("retained", rows)).toEqual({
      assumptionSetCount: 2, dataPackageCount: 1, indicatorSnapshotCount: 1, comparisonSnapshotCount: 2,
      latestAssumptionSetUpdatedAt: "2026-03-22T16:00:00.000Z",
      latestDataPackageUpdatedAt: "2026-03-18T16:00:00.000Z",
      latestIndicatorSnapshotAt: "2026-03-19T16:00:00.000Z",
      latestComparisonSnapshotUpdatedAt: "2026-03-23T16:00:00.000Z",
    });
    expect(summarizeScenarioSources("unrelated", rows)).toEqual({
      assumptionSetCount: 0, dataPackageCount: 0, indicatorSnapshotCount: 0, comparisonSnapshotCount: 0,
      latestAssumptionSetUpdatedAt: null, latestDataPackageUpdatedAt: null,
      latestIndicatorSnapshotAt: null, latestComparisonSnapshotUpdatedAt: null,
    });
  });

  it.each(["legacy", "explicit zero", "explicit unchanged", "set timestamp", "snapshot timestamp", "snapshot removed", "assumption timestamp", "assumption count", "package count", "indicator count", "comparison removed"])(
    "compares a retained scenario baseline truthfully: %s", async (basis) => {
      const setAt = "2026-03-28T17:35:00.000Z";
      const snapshotAt = "2026-03-28T17:42:00.000Z";
      const sharedSpine = {
        schemaPending: false, assumptionSetCount: basis === "assumption timestamp" ? 1 : 0, dataPackageCount: 0, indicatorSnapshotCount: 0,
        comparisonSnapshotCount: basis === "explicit zero" ? 0 : basis === "comparison removed" ? 2 : 1,
        latestAssumptionSetUpdatedAt: basis === "assumption timestamp" ? "2026-03-28T17:39:00.000Z" : null, latestDataPackageUpdatedAt: null, latestIndicatorSnapshotAt: null,
        latestComparisonSnapshotUpdatedAt: snapshotAt,
      };
      const legacy = basis === "legacy" || basis.startsWith("snapshot") || basis === "set timestamp";
      selectGuidedPageFixture(undefined, {
        evidenceChainSummary: { linkedRunCount: 4 },
        scenarioSetLinks: [{ scenarioSetId: "scenario-set-1", scenarioSetTitle: "Retained comparison",
          matchedEntries: [], comparisonSummary: { label: "Retained comparison", readyAlternatives: 0, baselineEntryPresent: true },
          scenarioSetUpdatedAt: setAt,
          comparisonSnapshots: [{ comparisonSnapshotId: "comparison-1", updatedAt: snapshotAt }],
          ...(legacy ? {} : { sharedSpine }) }],
      });
      scenarioSetsInMock.mockResolvedValue({ data: [{ id: "scenario-set-1",
        updated_at: basis === "set timestamp" ? "2026-03-28T17:36:00.000Z" : setAt }], error: null });
      scenarioComparisonSnapshotsInMock.mockResolvedValue({ data: basis === "snapshot removed" ? [] : [{
        id: "comparison-1", scenario_set_id: "scenario-set-1",
        updated_at: basis === "snapshot timestamp" ? "2026-03-28T17:43:00.000Z" : snapshotAt }], error: null });
      if (basis === "assumption timestamp") scenarioAssumptionSetsInMock.mockResolvedValue({
        data: [{ scenario_set_id: "scenario-set-1", updated_at: "2026-03-28T17:40:00.000Z" }], error: null });
      if (basis === "assumption count") scenarioAssumptionSetsInMock.mockResolvedValue({ data: [{ scenario_set_id: "scenario-set-1", updated_at: null }], error: null });
      if (basis === "package count") scenarioDataPackagesInMock.mockResolvedValue({ data: [{ scenario_set_id: "scenario-set-1", updated_at: null }], error: null });
      if (basis === "indicator count") scenarioIndicatorSnapshotsInMock.mockResolvedValue({ data: [{ scenario_set_id: "scenario-set-1", snapshot_at: null }], error: null });
      await renderReport("history");
      expect(scenarioComparisonSnapshotsSelectMock).toHaveBeenCalledWith("id, scenario_set_id, updated_at");
      expectNoGuidedWorkerReads();
      const changes = document.getElementById("drift-since-generation")!;
      const row = basis === "explicit unchanged" ? changes : within(changes).getByText("Scenario basis").parentElement!.parentElement!;
      if (basis === "legacy") {
        expect(row).toHaveTextContent("Unassessed");
        expect(row).toHaveTextContent("missing fields do not establish zero or a source change");
        expect(row).not.toHaveTextContent("comparisons 0 -> 1");
        expect(row).not.toHaveTextContent("Unchanged");
        expect(screen.queryByText(/Changed sources:.*Scenario basis/)).not.toBeInTheDocument();
        expect(guidedPageMocks.controls).toHaveBeenCalledWith(expect.objectContaining({
          driftSummary: expect.objectContaining({ changedCount: 0, unassessedLabels: ["Scenario basis"] }),
          guidedComparison: expect.objectContaining({ liveEvidenceStatus: "unassessed", problem: null }),
        }));
      } else if (basis === "explicit unchanged") {
        expect(within(changes).queryByText("Scenario basis")).toBeNull();
        expect(row).toHaveTextContent(/\d+ unchanged/);
        expect(row).not.toHaveTextContent("Unassessed");
        expect(screen.queryByText(/Changed sources:.*Scenario basis/)).not.toBeInTheDocument();
      } else {
        expect(row).toHaveTextContent("Updated");
        expect(guidedPageMocks.controls).toHaveBeenCalledWith(expect.objectContaining({
          driftSummary: expect.objectContaining({ changedCount: 1, labels: ["Scenario basis"] }),
        }));
        if (basis === "explicit zero") expect(row).toHaveTextContent("comparisons 0 -> 1");
      }
    }
  );

  it.each(pendingScenarioReads)("keeps pending $query live reads unassessed with a $summary summary", async ({ summary, query, read }) => {
    for (const tab of ["history", "packet"] as const) {
      selectRetainedScenarioFixture(summary);
      read.mockResolvedValue({ data: null, error: { message: `Could not find the table scenario_${query} in the schema cache` } });
      await renderReport(tab);
      expectNoGuidedWorkerReads();
      expect(scenarioSetsSelectMock).toHaveBeenCalledWith("id, updated_at");
      expect(scenarioSetsInMock).toHaveBeenCalledWith("id", ["scenario-set-1"]);
      expect(scenarioComparisonSnapshotsSelectMock).toHaveBeenCalledWith("id, scenario_set_id, updated_at");
      for (const scopedRead of [scenarioAssumptionSetsInMock, scenarioDataPackagesInMock, scenarioIndicatorSnapshotsInMock, scenarioComparisonSnapshotsInMock]) {
        expect(scopedRead).toHaveBeenCalledWith("scenario_set_id", ["scenario-set-1"]);
      }
      expect(guidedPageMocks.controls).toHaveBeenLastCalledWith(expect.objectContaining({
        driftSummary: expect.objectContaining({ changedCount: 0, labels: [], unassessedLabels: ["Scenario basis"] }),
        guidedComparison: expect.objectContaining({ liveEvidenceStatus: "unassessed", problem: null }),
      }));
      expect(screen.queryByText(/Changed sources:/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Review changed source areas and regenerate/)).not.toBeInTheDocument();
      if (tab === "history") {
        const changes = document.getElementById("drift-since-generation")!;
        const row = within(changes).getByText("Scenario basis").parentElement!.parentElement!;
        expect(row).toHaveTextContent("Unassessed");
        expect(row).not.toHaveTextContent(/updated|unchanged|snapshot changed/);
        expect(row).toHaveTextContent("Live shared-spine queries are pending");
        expect(row).toHaveTextContent("Live counts, shared-spine timing and retained snapshot presence remain unassessed");
        if (summary === "explicit") expect(row).not.toHaveTextContent("Historical shared-spine totals are not recorded");
        else expect(row).toHaveTextContent("Historical shared-spine totals are not recorded");
      } else {
        const freshness = screen.getByText("Generated file status").parentElement!;
        expect(freshness).toHaveTextContent("Comparison evidence unassessed");
        expect(freshness).not.toHaveTextContent("Refresh recommended");
        expect(screen.getByText("Live scenario evidence unassessed")).toBeInTheDocument();
        expect(screen.getByText(/Live shared-spine queries are pending/)).toBeInTheDocument();
        expect(screen.queryByText("Historical source baseline unassessed")).not.toBeInTheDocument();
        expect(screen.queryByText(/Some historical source totals were not recorded/)).not.toBeInTheDocument();
      }
      cleanup();
    }
  });

  it.each(pendingScenarioReads)("keeps a known set timestamp change during pending $query reads with a $summary summary", async ({ summary, query, read }) => {
    for (const tab of ["history", "packet"] as const) {
      selectRetainedScenarioFixture(summary);
      read.mockResolvedValue({ data: null, error: { message: `relation scenario_${query} does not exist` } });
      scenarioSetsInMock.mockResolvedValue({ data: [{ id: "scenario-set-1", updated_at: "2026-03-28T17:36:00.000Z" }], error: null });
      await renderReport(tab);
      expect(guidedPageMocks.controls).toHaveBeenLastCalledWith(expect.objectContaining({
        driftSummary: expect.objectContaining({ changedCount: 1, labels: ["Scenario basis"] }),
      }));
      if (tab === "history") {
        const changes = document.getElementById("drift-since-generation")!;
        const row = within(changes).getByText("Scenario basis").parentElement!.parentElement!;
        expect(row).toHaveTextContent("Updated");
        expect(row).toHaveTextContent("Live shared-spine queries are pending");
      } else {
        expect(screen.getByText("Generated file status").parentElement!).toHaveTextContent("Refresh recommended");
        expect(screen.getByText("1 source change")).toBeInTheDocument();
        expect(screen.getByText(/Review changed source areas and regenerate/)).toBeInTheDocument();
      }
      cleanup();
    }
  });

  it.each(["legacy", "explicit"] as const)("requires a successful set read to claim changed timing during pending spine reads: %s", async (summary) => {
    selectRetainedScenarioFixture(summary);
    scenarioAssumptionSetsInMock.mockResolvedValue({ data: null, error: { message: "schema cache unavailable" } });
    scenarioSetsInMock.mockResolvedValue({ data: [{ id: "scenario-set-1", updated_at: "2026-03-28T17:36:00.000Z" }],
      error: { message: "scenario set read failed" } });
    await renderReport("history");
    expect(guidedPageMocks.controls).toHaveBeenCalledWith(expect.objectContaining({
      driftSummary: expect.objectContaining({ changedCount: 0, labels: [], unassessedLabels: ["Scenario basis"] }),
    }));
    expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
  });

  it.each((["legacy", "explicit"] as const).flatMap((summary) => ["removed", "moved"].map((change) => ({ summary, change }))))(
    "detects a $change retained snapshot after the pending read clears with a $summary summary", async ({ summary, change }) => {
      selectRetainedScenarioFixture(summary);
      scenarioAssumptionSetsInMock.mockResolvedValue({ data: null, error: { message: "schema cache unavailable" } });
      await renderReport("history");
      expect(guidedPageMocks.controls).toHaveBeenLastCalledWith(expect.objectContaining({
        driftSummary: expect.objectContaining({ changedCount: 0, unassessedLabels: ["Scenario basis"] }),
      }));
      cleanup();
      selectRetainedScenarioFixture(summary);
      scenarioAssumptionSetsInMock.mockResolvedValue({ data: [], error: null });
      // Preserve the explicit census and latest time so membership is the only changed fact.
      scenarioComparisonSnapshotsInMock.mockResolvedValue({ data: [{
        id: "replacement-comparison", scenario_set_id: "scenario-set-1",
        updated_at: "2026-03-28T17:42:00.000Z",
      }, ...(change === "moved" ? [{ id: "comparison-1", scenario_set_id: "different-set",
        updated_at: "2026-03-28T17:42:00.000Z" }] : [])], error: null });
      await renderReport("history");
      expect(scenarioComparisonSnapshotsInMock).toHaveBeenLastCalledWith("scenario_set_id", ["scenario-set-1"]);
      const changes = document.getElementById("drift-since-generation")!;
      const row = within(changes).getByText("Scenario basis").parentElement!.parentElement!;
      expect(row).toHaveTextContent("Updated");
      expect(row).not.toHaveTextContent("Live shared-spine queries are pending");
      expect(guidedPageMocks.controls).toHaveBeenLastCalledWith(expect.objectContaining({
        driftSummary: expect.objectContaining({ changedCount: 1, labels: ["Scenario basis"] }),
      }));
    }
  );

  it.each(["version", "digest", "workspace", "project", "snapshot"])("blocks the stored %s binding without downloading or repairing evidence", async (fault) => {
    selectGuidedPageFixture(fault);
    await renderReport("packet");
    expect(screen.getByText("Saved comparison binding is invalid")).toBeInTheDocument();
    expect(screen.queryByText("Saved binding checked; live evidence unassessed")).not.toBeInTheDocument();
    expectNoGuidedWorkerReads();
  });

  it("reports a changed stored artifact binding without asserting a fresh byte audit", async () => {
    selectGuidedPageFixture("stale artifact");
    await renderReport("history");
    expect(screen.getByText(/The comparison chosen now differs from the one in the saved file/)).toBeInTheDocument();
    expectNoGuidedWorkerReads();
  });

  it.each((["current", "changed", "unavailable", "untracked", "legacy", "writeback", "unreadable", "live-unavailable"] as const).flatMap((state) =>
    (["packet", "history"] as const).map((tab) => ({ state, tab }))))(
    "carries jurisdiction assessment into real Controls and $tab: $state", async ({ state, tab }) => {
      guidedPageMocks.realControls = true;
      const at = "2026-10-18T00:00:00Z";
      const project = { id: "project-1", workspace_id: "workspace-1", name: "Synthetic jurisdiction project",
        jurisdiction_context: null, place_country_code: "US", updated_at: at };
      const snapshot = buildProjectJurisdictionReadinessExportPayload(project, jurisdictionReadinessRegistrySha256());
      const retained = state === "unavailable" ? { ...snapshot, payloadSha256: "f".repeat(64) }
        : state === "legacy" ? { ...snapshot, schema: "historical.v3" } : snapshot;
      projectMaybeSingleMock.mockResolvedValueOnce({ data: state === "changed" ? { ...project, place_country_code: "CA" } : project, error: null });
      reportMaybeSingleMock.mockResolvedValueOnce({ data: { id: "72000000-0000-4000-8000-000000000001", workspace_id: "workspace-1", project_id: "project-1",
        title: "Synthetic jurisdiction packet", report_type: "project_status", status: "generated", summary: null,
        latest_artifact_kind: "html", generated_at: at, updated_at: at, created_at: at }, error: null });
      artifactsOrderMock.mockResolvedValueOnce(state === "unreadable" ? { data: null, error: { message: "Artifact read unavailable" } }
        : { data: [{ id: "artifact-1", report_delivery_identity, artifact_kind: "html", generated_at: at,
          metadata_json: { ...(state === "writeback" ? { generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: "2026-10-17T00:00:00Z" } } : {}),
            sourceContext: { evidenceChainSummary: { linkedRunCount: 1 },
              ...(state === "untracked" ? {} : { jurisdictionReadiness: retained }) } } }], error: null });
      if (state === "live-unavailable") fundingAwardsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "Funding read unavailable" } });
      await renderReport(tab);
      expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
      // A file list that could not be read names no newest file to open.
      if (state !== "unreadable") expect(artifactsSelectMock).toHaveBeenCalledWith("metadata_json, id, artifact_kind, generated_at, storage_path, report_delivery_identity");
      const controls = document.getElementById("report-controls")!;
      if (state === "current") {
        expect(within(controls).getByText("Current / ready")).toBeInTheDocument();
        if (tab === "packet") expect(screen.getByText("Context captured")).toBeInTheDocument();
      } else {
        expect(within(controls).queryByText("Current / ready")).not.toBeInTheDocument();
        expect(screen.queryByText("Evidence chain current")).not.toBeInTheDocument();
        if (state === "changed") {
          expect(within(controls).getByText("Changed sources: Jurisdiction inputs.")).toBeInTheDocument();
          if (tab === "packet") {
            expect(screen.getByText("1 source change")).toBeInTheDocument();
            expect(screen.getAllByText(/Project jurisdiction context or registry inputs changed/).length).toBeGreaterThan(0);
          }
        } else {
          expect(within(controls).queryByText(/Changed sources:/)).not.toBeInTheDocument();
          if (state === "writeback") expect(within(controls).getByText("Packet completion needs review")).toBeInTheDocument();
          else if (state !== "unreadable") {
            expect(within(controls).getByText("Source evidence unassessed")).toBeInTheDocument();
            expect(within(controls).getByText(state === "unavailable" ? /Jurisdiction inputs unavailable/ : state === "live-unavailable" ? /Live funding evidence unavailable/ : /Jurisdiction baseline historically untracked/)).toBeInTheDocument();
            expect(within(controls).queryByText(/regenerate/i)).not.toBeInTheDocument();
          }
          if (tab === "packet") expect(screen.queryByText("Context captured")).not.toBeInTheDocument();
        }
      }
      expectNoGuidedWorkerReads();
    });

  it.each([
    { query: "sets", read: scenarioSetsInMock, select: scenarioSetsSelectMock, columns: "id, updated_at" },
    { query: "assumptions", read: scenarioAssumptionSetsInMock, select: scenarioAssumptionSetsSelectMock, columns: "scenario_set_id, updated_at" },
    { query: "packages", read: scenarioDataPackagesInMock, select: scenarioDataPackagesSelectMock, columns: "scenario_set_id, updated_at" },
    { query: "indicators", read: scenarioIndicatorSnapshotsInMock, select: scenarioIndicatorSnapshotsSelectMock, columns: "scenario_set_id, snapshot_at" },
    { query: "comparisons", read: scenarioComparisonSnapshotsInMock, select: scenarioComparisonSnapshotsSelectMock, columns: "id, scenario_set_id, updated_at" },
  ])("keeps ordinary failed scenario $query unknown in real Controls, Packet and grant advice", async ({ read, select, columns }) => {
    selectReadinessSeamFixture("current");
    guidedPageMocks.realControls = true;
    read.mockResolvedValue({ data: null, error: { message: "Synthetic ordinary scenario query denied" } });
    await renderReport("packet");
    expect(select).toHaveBeenCalledWith(columns);
    expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
    expect(artifactsSelectMock).toHaveBeenCalledWith(expect.stringContaining("metadata_json"));
    const controls = document.getElementById("report-controls")!;
    expect(within(controls).getByText("Source evidence unassessed")).toBeInTheDocument();
    expect(within(controls).getByText(/Live scenario evidence unavailable/)).toBeInTheDocument();
    expect(within(controls).queryByText(/Current \/ ready|Changed sources:/)).not.toBeInTheDocument();
    expect(screen.getByText("Generated file status").parentElement!).toHaveTextContent("Source evidence unassessed");
    expect(screen.queryByText("Context captured")).not.toBeInTheDocument();
    expect(screen.getByText("Grant analysis").parentElement!).toHaveTextContent("Modeling evidence unassessed");
    expect(screen.getByText("Review unassessed supporting evidence")).toBeInTheDocument();
    expect(screen.queryByText("Refresh supporting packet before final pursue language")).not.toBeInTheDocument();
    expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
    expectNoGuidedWorkerReads();
  });

  it.each(["current", "live-crash-failed", "retained-crash-failed", "gate-failed", "jur-unavailable-new-safety", "jur-untracked-new-safety", "jur-unavailable-writeback", "jur-untracked-writeback", "complete-writeback"])(
    "keeps the detail mixed/failure assessment consistent: %s", async (state) => {
      selectReadinessSeamFixture(state);
      guidedPageMocks.realControls = true;
      await renderReport("packet");
      expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
      expect(artifactsSelectMock).toHaveBeenCalledWith(expect.stringContaining("metadata_json"));
      expect(safetyIngestSelectMock).toHaveBeenCalledWith("id, created_at");
      expect(safetyIngestEqProjectMock).toHaveBeenCalledWith("project_id", "project-1");
      const controls = document.getElementById("report-controls")!;
      const packet = screen.getByText("Generated file status").parentElement!;
      const grants = screen.getByText("Grant analysis").parentElement!;
      if (state === "current" || state === "complete-writeback") {
        expect(within(controls).getByText("Current / ready")).toBeInTheDocument();
        expect(packet).toHaveTextContent("Packet current");
        expect(screen.getByText("Context captured")).toBeInTheDocument();
      } else if (state.includes("new-safety") || state.includes("writeback")) {
        expect(within(controls).queryByText("Current / ready")).not.toBeInTheDocument();
        expect(packet).toHaveTextContent("Refresh recommended");
        expect(packet).toHaveTextContent(state.includes("unavailable") ? "Jurisdiction inputs unavailable" : "Jurisdiction baseline historically untracked");
        expect(grants).toHaveTextContent("Refresh recommended");
        expect(screen.getByText("Refresh supporting packet before final pursue language")).toBeInTheDocument();
        if (state.includes("new-safety")) {
          expect(within(controls).getByText("Changed sources: Crash evidence.")).toBeInTheDocument();
          expect(screen.getByText("1 source change")).toBeInTheDocument();
        } else expect(within(controls).getByText("Packet completion needs review")).toBeInTheDocument();
      } else {
        expect(within(controls).getByText("Source evidence unassessed")).toBeInTheDocument();
        expect(within(controls).queryByText(/Changed sources:/)).not.toBeInTheDocument();
        expect(packet).toHaveTextContent("Source evidence unassessed");
        expect(packet).not.toHaveTextContent(/Refresh recommended|regenerat/i);
        expect(screen.queryByText("Context captured")).not.toBeInTheDocument();
        expect(grants).toHaveTextContent("Modeling evidence unassessed");
        expect(grants).not.toHaveTextContent(/should be refreshed|Appears decision-ready/);
        expect(screen.getByText("Review unassessed supporting evidence")).toBeInTheDocument();
        expect(screen.queryByText("Refresh supporting packet before final pursue language")).not.toBeInTheDocument();
        if (state === "gate-failed") {
          expect(stageGateSelectMock).toHaveBeenCalledWith("id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id", { count: "exact" });
          expect(stageGateEqProjectMock).toHaveBeenCalledWith("project_id", "project-1");
        }
      }
      expectNoGuidedWorkerReads();
    });

  it.each(["unchanged", "comments added", "campaign unreadable", "older packet"] as const)(
    "compares a report-builder campaign packet with the campaign's live comments: %s", async (state) => {
      // The report builder saves the counts the packet was made from, and no handoff snapshot.
      const at = "2026-03-28T18:00:00Z";
      const campaign = (await campaignMaybeSingleMock()).data;
      const comment = (await engagementItemsOrderMock()).data[0];
      const categories = (await engagementCategoriesOrderCreatedMock()).data;
      const saved = summarizeEngagementItems(categories, [comment]);
      if (state === "comments added") engagementItemsOrderMock.mockResolvedValue({ error: null,
        data: [comment, { ...comment, id: "item-2", status: "pending" }, { ...comment, id: "item-3", status: "pending" }] });
      if (state === "campaign unreadable") campaignMaybeSingleMock.mockResolvedValue({ data: null, error: null });
      reportMaybeSingleMock.mockResolvedValueOnce({ data: { id: "72000000-0000-4000-8000-000000000001", workspace_id: "workspace-1", project_id: null,
        title: "What we heard", report_type: "analysis_summary", status: "generated", summary: null,
        engagement_campaign_id: "campaign-1", rtp_cycle_id: null, metadata_json: {}, latest_artifact_kind: "html", generated_at: at,
        updated_at: at, created_at: at }, error: null });
      artifactsOrderMock.mockResolvedValueOnce({ data: [{ id: "artifact-1", report_delivery_identity, artifact_kind: "html", generated_at: at,
        metadata_json: { generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: at },
          sourceContext: { reportOrigin: "report_builder", engagementCampaignId: "campaign-1",
            ...(state === "older packet" ? {} : { engagementCampaignTitle: campaign.title, engagementCampaignStatus: campaign.status,
              engagementCampaignUpdatedAt: campaign.updated_at, engagementItemCount: saved.totalItems,
              engagementReadyForHandoffCount: saved.moderationQueue.readyForHandoffCount }) } } }], error: null });
      guidedPageMocks.realControls = true;
      await renderReport("packet");
      expect(projectSelectMock).not.toHaveBeenCalled();
      const controls = document.getElementById("report-controls")!;
      const packet = screen.getByText("Generated file status").parentElement!;
      expect(document.body).not.toHaveTextContent(/historically untracked|historical packet did not track/i);
      if (state === "unchanged") {
        // The saved counts and campaign revision match the live ones, so this is a checked answer.
        expect(packet).toHaveTextContent("Packet current");
        expect(within(controls).getByText("Current / ready")).toBeInTheDocument();
      } else if (state === "comments added") {
        expect(packet).toHaveTextContent("Refresh recommended");
        expect(packet).not.toHaveTextContent("Packet current");
        expect(within(controls).getByText("Changed sources: Engagement handoff.")).toBeInTheDocument();
        expect(within(controls).queryByText("Current / ready")).not.toBeInTheDocument();
      } else {
        // Nothing was compared, so the page claims neither a change nor none.
        expect(packet).toHaveTextContent("Source evidence unassessed");
        expect(packet).toHaveTextContent("Campaign comments not compared with this packet");
        expect(packet).not.toHaveTextContent(/Packet current|Refresh recommended|regenerat/i);
        // A packet with no saved counts already says it holds no evidence.
        expect(within(controls).getByText(state === "older packet" ? "No evidence is linked yet" : "Sources not compared here")).toBeInTheDocument();
        expect(within(controls).queryByText(/Current \/ ready|No source changes found/)).not.toBeInTheDocument();
        expect(screen.queryByText("Context captured")).not.toBeInTheDocument();
      }
    });

  it("keeps the retained failed crash-read History row unassessed", async () => {
    selectReadinessSeamFixture("retained-crash-failed");
    guidedPageMocks.realControls = true;
    await renderReport("history");
    const row = screen.getByText("Crash evidence read").parentElement!;
    expect(row).toHaveTextContent("Unassessed");
    expect(row).not.toHaveTextContent("Updated");
    expect(row).not.toHaveTextContent(/regenerat/i);
  });

  it("flags a retained jurisdiction snapshot after the live context changes", async () => {
    const oldProject = { id: "project-1", jurisdiction_context: null, place_country_code: "US" };
    const snapshot = buildProjectJurisdictionReadinessExportPayload(oldProject, jurisdictionReadinessRegistrySha256());
    projectMaybeSingleMock.mockResolvedValueOnce({ data: { ...oldProject, workspace_id: "workspace-1", name: "Downtown Mobility Plan", status: "active", plan_type: "corridor", delivery_phase: "analysis", updated_at: "2026-03-28T18:01:00.000Z", place_country_code: "CA" }, error: null });
    artifactsOrderMock.mockResolvedValueOnce({ data: [{ id: "artifact-1", report_delivery_identity, artifact_kind: "html", generated_at: "2026-10-18T00:00:00Z", metadata_json: { sourceContext: { jurisdictionReadiness: snapshot } } }], error: null });
    render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));
    expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining(PROJECT_JURISDICTION_COLUMNS));
    expect(screen.getAllByText(/Project jurisdiction context or registry inputs changed/).length).toBeGreaterThan(0);
  });

  it("leaves the page's navigation and edit form off paper, and keeps the report on it", async () => {
    selectNarrativeAccessFixture();
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "member" }, error: null });
    render(await ReportDetailPage({
      params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve({ projectId: "another-project" }),
    }));
    const onPaper = (element: HTMLElement) => element.closest(".print\\:hidden") === null;
    for (const control of [
      screen.getByRole("complementary", { name: "Project context unavailable" }),
      screen.getByRole("link", { name: "Reports" }),
      screen.getByRole("navigation", { name: "Report sections" }),
      screen.getByRole("button", { name: "Save details" }),
    ]) expect(onPaper(control)).toBe(false);
    expect(onPaper(screen.getByRole("heading", { level: 1 }))).toBe(true);
    expect(onPaper(document.querySelector<HTMLElement>('[data-page-tab-panel="packet"]')!)).toBe(true);
  });

  it("keeps the safety link below the title for a project with crash evidence", async () => {
    safetyIngestOptionsLimitMock.mockResolvedValue({ data: [{ id: "crash", source_label: "Crash records", created_at: "2026-12-01T12:00:00Z", crash_count: 5, geocoded_count: 4 }], error: null });
    await renderReport("packet");
    const link = screen.getByRole("link", {name: /Open Safety evidence/});
    expect(link).toHaveAttribute("href", "/reports/72000000-0000-4000-8000-000000000001?safetyComparison=1");
    expect(link.closest(".print\\:hidden")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders the packet page without emitting a NaN warning", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));
      expect(screen.queryByRole("link", { name: /Open Safety evidence/ })).toBeNull();
      expect(document.body).not.toHaveTextContent(/should not drive pursue language|compact source context|need operator attention/);

      expect(
        consoleErrorSpy.mock.calls.some((call) =>
          call.some((part) => String(part).includes("Received NaN"))
        )
      ).toBe(false);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it("reads source metrics with linked summaries so the evidence view can enforce disclosure", async () => {
    reportRunsOrderMock.mockResolvedValue({ count: 1, data: [{
      id: "linked-run", report_id: "72000000-0000-4000-8000-000000000001",
      run_id: "run-1", model_run_id: null, county_run_id: null, sort_order: 0,
    }], error: null });
    await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) });
    expect(runsSelectMock).toHaveBeenCalledWith("id, workspace_id, title, summary_text, metrics, created_at");
  });

  it("shows the engagement source, its public page access, and why the report exists", async () => {
    await renderReport("history");

    // The provenance audit, on the History tab.
    expect(screen.getByText("Engagement source")).toBeInTheDocument();
    expect(screen.getByText("Downtown listening campaign")).toBeInTheDocument();
    expect(
      screen.getByText(/Capture walking and crossing feedback from residents and corridor users\./i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Public page available/i)).toBeInTheDocument();
    expect(screen.getByText(/Submissions open/i)).toBeInTheDocument();
    expect(screen.getByText("Report origin")).toBeInTheDocument();
    expect(screen.getByText("Engagement Campaign Handoff")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Created from an engagement campaign to preserve handoff-ready public input context for project reporting\./i
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/Snapshot captured/i)).toBeInTheDocument();
    expect(screen.getByText(/7 ready for handoff/i)).toBeInTheDocument();
    expect(screen.getAllByText(/12 items/i).length).toBeGreaterThan(0);

    // The links out to the campaign and its public page are in the related
    // surfaces list, on the Packet tab.
    cleanup();
    await renderReport("packet");

    expect(screen.getByRole("link", { name: /Open engagement campaign/i })).toHaveAttribute(
      "href",
      "/engagement/campaign-1"
    );
    expect(screen.getByRole("link", { name: /Open public engagement page/i })).toHaveAttribute(
      "href",
      "/engage/share-token-12345"
    );
  });

  it("shows the governance and stage-gate provenance frozen into the packet", async () => {
    await renderReport("history");

    // The control for the History mark: every read succeeded.
    expect(screen.queryByTestId("page-tab-unreadable-history")).not.toBeInTheDocument();

    expect(
      screen.getByText("Project review gates")
    ).toBeInTheDocument();
    expect(screen.getByText("California review checklist")).toBeInTheDocument();
    expect(screen.getByText(/Version 0.1.0/i)).toBeInTheDocument();
    expect(screen.getAllByText("Agreements, Procurement, and Civil Rights Setup").length).toBeGreaterThan(0);
    // Names only: no template, gate, evidence or file id.
    expect(document.body.textContent).not.toMatch(/ca_stage_gates_v0_1|G02_|artifact-1/);
    expect(screen.getByText(/Civil rights plan is still missing\./i)).toBeInTheDocument();
    expect(screen.getByText("Civil rights plan is still missing. Missing: Civil rights/DBE/ADA/Title VI compliance plan.")).toBeInTheDocument();
    expect(screen.getByText(/3 checklist items with staff checks/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Review project settings/i })).toHaveAttribute(
      "href",
      "/projects/project-1#project-governance"
    );
  });

  it("marks a generated packet stale when newer project crash evidence is attached", async () => {
    safetyIngestLimitMock.mockResolvedValueOnce({
      data: [{ id: "safety-ingest-new", created_at: "2026-03-29T12:00:00.000Z" }],
      error: null,
    });

    await renderReport("history");

    expect(screen.getByText("Crash evidence")).toBeInTheDocument();
    expect(
      screen.getByText(/newer project crash acquisition is not in this packet/i),
    ).toBeInTheDocument();
  });

  it("refuses current-ready posture when the artifact recorded a failed crash read", async () => {
    // Staged once per render: the drift row is on the History tab and the
    // packet's freshness posture on the Packet tab.
    const stageFailedCrashReadArtifact = () =>
      artifactsOrderMock.mockResolvedValueOnce({
        data: [{
          id: "artifact-safety-failed", report_delivery_identity,
          artifact_kind: "html",
          generated_at: "2026-03-29T12:00:00.000Z",
          storage_path: "packet.html",
          metadata_json: {
            sourceContext: {
              projectUpdatedAt: "2026-03-28T18:01:00.000Z",
              safetyEvidenceReadStatus: "failed",
            },
          },
        }],
        error: null,
      });

    stageFailedCrashReadArtifact();
    await renderReport("history");

    expect(screen.getByText("Crash evidence read")).toBeInTheDocument();
    expect(screen.getByText(/a failed read does not establish a source change or unchanged inputs/i)).toBeInTheDocument();
    expect(screen.getByText("Crash evidence read").parentElement!).toHaveTextContent("Unassessed");

    cleanup();
    stageFailedCrashReadArtifact();
    await renderReport("packet");

    expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
    expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
  });

  it("shows the project records and scenario basis the packet was built from", async () => {
    await renderReport("history");

    expect(screen.getByText("Project record sources")).toBeInTheDocument();
    expect(screen.getByText(/ADA curb ramp package/i)).toBeInTheDocument();
    expect(screen.getByText(/Grant match exposure/i)).toBeInTheDocument();
    expect(screen.getByText(/Signal timing conflict/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Advance quick-build crosswalk package/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Operations review/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open deliverables/i })).toHaveAttribute(
      "href",
      "/projects/project-1#project-deliverables"
    );
    expect(screen.getByRole("link", { name: /Open risks/i })).toHaveAttribute(
      "href",
      "/projects/project-1#project-risks"
    );
    expect(screen.getAllByText("Scenario basis").length).toBeGreaterThan(0);
    expect(screen.getByText("Downtown alternatives")).toBeInTheDocument();
    expect(
      screen.getAllByText((_, element) =>
        element?.textContent?.includes("Baseline: Existing conditions") ?? false
      ).length
    ).toBeGreaterThan(0);
    expect(screen.getByText("Protected bike package")).toBeInTheDocument();
    expect(screen.getAllByText("Ready to compare").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Open scenario set/i })).toHaveAttribute(
      "href",
      "/scenarios/scenario-set-1"
    );
  });

  it("shows the evidence chain summary with the aerial source context and its caveat", async () => {
    await renderReport("history");

    expect(screen.getByText("Evidence chain summary")).toBeInTheDocument();
    expect(screen.getByText(/Quick scan of the source surfaces captured in the latest packet\./i)).toBeInTheDocument();
    expect(screen.getByText("Aerial evidence")).toBeInTheDocument();
    expect(screen.getByText("Aerial evidence source context attached")).toBeInTheDocument();
    expect(screen.getByText(/1 mission · 1 package · 1 source-context package/i)).toBeInTheDocument();
    expect(screen.getByText(/No autonomous photogrammetry, regulatory compliance, or survey-grade certification is implied/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open aerial mission/i })).toHaveAttribute(
      "href",
      "/aerial/missions/mission-1"
    );
  });

  it("shows the release review with its readiness, funding, lineage and grant posture", async () => {
    await renderReport("packet");

    expect(screen.getByText("Packet release review")).toBeInTheDocument();
    expect(screen.getByText("Report preparation")).toBeInTheDocument();
    expect(screen.getByText("Generation requirements")).toBeInTheDocument();
    expect(screen.getAllByText("Generation readiness blocked").length).toBeGreaterThan(0);
    expect(screen.getByText("Packet source context")).toBeInTheDocument();
    expect(screen.getByText("Project funding")).toBeInTheDocument();
    expect(screen.getByText("Data lineage")).toBeInTheDocument();
    expect(screen.getByText(/1 output-ready/i)).toBeInTheDocument();
    expect(screen.getByText(/Data lineage scan: 1\/1 project-linked datasets output-ready · 4 dependent output checks passed\./i)).toBeInTheDocument();
    expect(screen.getByText(/Funding has problems to fix/i)).toBeInTheDocument();
    expect(screen.getByText(/Funding target: Likely covered\./i)).toBeInTheDocument();
    expect(screen.getAllByText(/still uninvoiced/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Review changed source areas and regenerate/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Project or county/i })).toHaveAttribute(
      "href",
      "/projects/project-1"
    );
    expect(screen.getByRole("link", { name: /Public comments/i })).toHaveAttribute(
      "href",
      "/engagement/campaign-1"
    );
    expectLinkByHref(/Report packet/i, "/reports/72000000-0000-4000-8000-000000000001");
    expect(screen.getByRole("button", { name: /Generate the report packet/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Current step/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Grant analysis")).toBeInTheDocument();
    expect(screen.getByText(/Refresh supporting packet before final pursue language/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/planning support only, not proof of award likelihood/i).length
    ).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Open grant decisions/i })).toHaveAttribute(
      "href",
      "/grants?focusProjectId=project-1"
    );
    expect(screen.getByRole("link", { name: /Review packet controls/i })).toHaveAttribute(
      "href",
      "#report-controls"
    );
  });

  /*
    PostgREST stops a response at 1,000 rows with no error. The campaign's live
    comments were read in one request, so a campaign with 1,234 comments showed
    "1000 items" against its packet, a drift that never happened.
  */
  it("compares the packet against every live comment past the 1,000-row cap", async () => {
    engagementItemsOrderMock.mockResolvedValue({
      data: Array.from({ length: 1234 }, (_, i) => ({
        id: `item-${i}`,
        campaign_id: "campaign-1",
        category_id: "category-1",
        status: "pending",
        source_type: "map_pin",
        latitude: null,
        longitude: null,
        moderation_notes: null,
        created_at: "2026-03-28T17:20:00.000Z",
        updated_at: "2026-03-28T18:10:00.000Z",
      })),
      error: null,
    });

    await renderReport("history");

    expect(screen.getByText(/Live Active · 0 ready \/ 1234 items/i)).toBeInTheDocument();
    expect(engagementItemsPaging.calls[0]).toEqual([
      "select",
      "id, campaign_id, category_id, status, source_type, latitude, longitude, moderation_notes, created_at, updated_at",
    ]);
    expect(engagementItemsPaging.calls).toContainEqual(["in", "campaign_id", ["campaign-1"]]);
    expect(
      engagementItemsPaging.calls.filter(([method]) => method === "order").slice(0, 2).map(([, column]) => column)
    ).toEqual(["created_at", "id"]);
  });

  it.each(["decisions", "meetings"])("compares the saved day to live %s without inventing a timing change", async (key) => {
    const saved = (await artifactsOrderMock()).data[0];
    const decision = key === "decisions";
    const day = decision ? "2026-12-10" : "2026-12-02";
    const title = decision ? "Extension" : "Session 0";
    const entry = { count: decision ? 1 : 9, latestTitle: title, latestAt: day };
    artifactsOrderMock.mockResolvedValueOnce({ data: [{ ...saved, metadata_json: { sourceContext: {
      ...saved.metadata_json.sourceContext, projectRecordsSnapshot: { [key]: entry },
    } } }], error: null });
    if (decision) {
      const at = "2026-12-10T20:00:00+00:00";
      decisionsOrderMock.mockResolvedValueOnce({ error: null, data: [{ id: "d1", title, decided_at: at,
        impact_summary: `[OpenPlan decision v1 d1 2026-12-10 ${Date.parse(at)}]\nStop` }] });
    } else {
      const at = "2026-12-02T00:00:00+00:00";
      const rows = Array.from({ length: 9 }, (_, index) => ({
        id: "m" + index, title: "Session " + index, meeting_at: at,
        notes: index === 0 ? `[OpenPlan meeting v1 m0 2026-12-02 ${Date.parse(at)}]\nAgenda` : null,
      })).reverse();
      meetingsIdOrderMock.mockImplementationOnce(async () => ({ data: rows.sort((a, b) => a.id.localeCompare(b.id)), error: null }));
    }
    await renderReport("history");
    if (decision) expect(decisionsSelectMock).toHaveBeenCalledWith("id, title, impact_summary, decided_at, created_at");
    else {
      expect(meetingsOrderMock).toHaveBeenCalledWith("meeting_at", { ascending: false, nullsFirst: false });
      expect(meetingsIdOrderMock).toHaveBeenCalledWith("id", { ascending: true });
    }
    const changes = document.getElementById("drift-since-generation")!;
    expect(within(changes).getByText("1 unchanged")).toBeInTheDocument();
    expect(within(changes).queryByText("Project records")).toBeNull();
    expect(document.body).toHaveTextContent("Latest: " + title + " · December " + (decision ? "10" : "2") + ", 2026");
  });

  it("shows what drifted between the frozen packet and the live sources", async () => {
    await renderReport("history");

    expect(screen.queryByText(/0 linked set/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1 linked set/i)).toBeInTheDocument();
    expect(screen.getByText(/7 ready for handoff/i)).toBeInTheDocument();
    expect(screen.getByText(/Hold present · 1 pass \/ 1 hold/i)).toBeInTheDocument();
    expect(screen.getByText("Changes since generation")).toBeInTheDocument();
    expect(screen.getByText("Engagement handoff")).toBeInTheDocument();
    expect(screen.getAllByText("Scenario basis").length).toBeGreaterThan(1);
    expect(screen.getAllByText("Project records").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Stage gates").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/count changed/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/gate changed/i).length).toBeGreaterThan(0);
    expect(
      screen.getByText(/Snapshot Draft · 7 ready \/ 12 items/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Downtown alternatives: Mar 28, 2026.*Mar 28, 2026/i)
    ).toBeInTheDocument();
    expect(meetingsSelectMock).toHaveBeenCalledWith("id, title, notes, meeting_at, created_at");
    expect(meetingsOrderMock).toHaveBeenCalledWith("meeting_at", { ascending: false, nullsFirst: false });
    expect(
      screen.getByText(/Deliverables: 2 -> 3\./i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/On hold: .* -> .*\. Next: .* -> .*\./i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Review engagement source/i })).toHaveAttribute(
      "href",
      "/engagement/campaign-1"
    );
    expect(screen.getByRole("link", { name: /Review scenario set/i })).toHaveAttribute(
      "href",
      "/scenarios/scenario-set-1"
    );
    expect(screen.getByRole("link", { name: /Review project records/i })).toHaveAttribute(
      "href",
      "/projects/project-1"
    );
    expect(screen.getByRole("link", { name: /Review project settings/i })).toHaveAttribute(
      "href",
      "/projects/project-1#project-governance"
    );
  });

  it("shows latest artifact timing in the summary card when report generated_at is null", async () => {
    reportMaybeSingleMock.mockResolvedValueOnce({
      data: {
        id: "72000000-0000-4000-8000-000000000001",
        workspace_id: "workspace-1",
        project_id: "project-1",
        title: "Downtown Safety Packet",
        report_type: "project_status",
        status: "generated",
        summary: "Report packet summarizing planning evidence and engagement handoff.",
        generated_at: null,
        latest_artifact_url: null,
        latest_artifact_kind: "html",
        created_at: "2026-03-28T17:00:00.000Z",
        updated_at: "2026-03-28T18:05:00.000Z",
      },
      error: null,
    });

    // The "Generated" summary card is on the Packet tab.
    await renderReport("packet");

    expect(screen.queryByText(/^Not yet$/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Mar 28, 2026/i).length).toBeGreaterThan(0);
  });

  it("reads the live gate board for this report's project, not the whole workspace", async () => {
    // The drift row compares this packet's frozen gate snapshot against the
    // live board. Unscoped, a gate that passed on a NEIGHBOURING project in the
    // same workspace would show up as this packet's own gate posture — in a
    // document an agency sends to a funder.
    const page = await ReportDetailPage({
      params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }),
    });

    render(page);

    expect(stageGateEqWorkspaceMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
    expect(stageGateEqProjectMock).toHaveBeenCalledWith("project_id", "project-1");
    expect(stageGateSelectMock).toHaveBeenCalledExactlyOnceWith("id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id", { count: "exact" });
    expect(stageGateOrderMock).toHaveBeenCalledExactlyOnceWith("decided_at", { ascending: false });
    expect(stageGateIdOrderMock).toHaveBeenCalledExactlyOnceWith("id", { ascending: false });
    expect(stageGateLimitMock).toHaveBeenCalledExactlyOnceWith(200);
    expect(stageGateRangeMock).not.toHaveBeenCalled();
    expect(workspaceSelectMock).toHaveBeenCalledWith(`id, name, slug, ${STAGE_GATE_BINDING_WORKSPACE_COLUMNS}`);
    expect(workspaceEqMock).toHaveBeenCalledWith("id", "workspace-1");
  });

  it("compares a genuinely empty decision history instead of marking it unreadable", async () => {
    stageGateLimitMock.mockResolvedValueOnce({ data: [], count: 0, error: null });

    await renderReport("history");

    expect(screen.getByText("Stage gates")).toBeInTheDocument();
    expect(screen.getByText(/On hold: Agreements, Procurement, and Civil Rights Setup -> none/)).toBeInTheDocument();
    expect(screen.getByText(/Next: Agreements, Procurement, and Civil Rights Setup -> /)).toBeInTheDocument();
    expect(screen.queryByTestId("page-tab-unreadable-history")).not.toBeInTheDocument();
    expect(stageGateRangeMock).not.toHaveBeenCalled();
  });

  it("finds a matching gate decision beyond the server row cap and checks every page query", async () => {
    const rows = longStageGateHistory();
    stageGateLimitMock.mockResolvedValueOnce({ data: rows.slice(0, 200), count: rows.length, error: null });
    stageGateRangeMock.mockImplementation((from: number, to: number) =>
      Promise.resolve({ data: rows.slice(from, to + 1), count: rows.length, error: null }));

    await renderReport("history");

    expect(historyComparisons).toHaveBeenLastCalledWith(expect.arrayContaining([expect.stringMatching(/Review counts and next steps still match the saved report snapshot/i)]));
    expect(stageGateLimitMock).toHaveBeenCalledExactlyOnceWith(200);
    expect(stageGateRangeMock.mock.calls).toEqual([
      [200, 399], [400, 599], [600, 799], [800, 999], [1_000, 1_199], [1_200, 1_399],
    ]);
    expect(stageGateSelectMock).toHaveBeenCalledTimes(7);
    expect(stageGateSelectMock.mock.calls).toEqual(Array.from({ length: 7 }, () => [
      "id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id", { count: "exact" },
    ]));
    expect(stageGateEqWorkspaceMock.mock.calls).toEqual(Array.from({ length: 7 }, () => ["workspace_id", "workspace-1"]));
    expect(stageGateEqProjectMock.mock.calls).toEqual(Array.from({ length: 7 }, () => ["project_id", "project-1"]));
    expect(stageGateOrderMock.mock.calls).toEqual(Array.from({ length: 7 }, () => ["decided_at", { ascending: false }]));
    expect(stageGateIdOrderMock.mock.calls).toEqual(Array.from({ length: 7 }, () => ["id", { ascending: false }]));
    for (let index = 0; index < 7; index += 1) {
      expect(stageGateOrderMock.mock.invocationCallOrder[index]).toBeLessThan(stageGateIdOrderMock.mock.invocationCallOrder[index]);
    }
    expect(screen.queryByTestId("page-tab-unreadable-history")).not.toBeInTheDocument();
  });

  it.each(["later page failed", "later page truncated", "count missing", "foreign workspace", "unordered page"] as const)(
    "withholds stage drift when the complete decision history is unavailable: %s", async (failure) => {
      const rows = failure.startsWith("later page") ? longStageGateHistory() : matchingStageGateDecisions();
      const firstPage = rows.slice(0, 200);
      if (failure === "foreign workspace") firstPage[0] = { ...firstPage[0], workspace_id: "other-workspace" };
      if (failure === "unordered page") [firstPage[0], firstPage[1]] = [firstPage[1], firstPage[0]];
      stageGateLimitMock.mockResolvedValueOnce({ data: firstPage,
        count: failure === "count missing" ? null : rows.length, error: null });
      stageGateRangeMock.mockResolvedValueOnce(failure === "later page failed"
        ? { data: null, count: null, error: { message: "private stage query diagnostic" } }
        : { data: rows.slice(200, 399), count: rows.length, error: null });

      await renderReport("history");

      expect(screen.queryByText("Stage gates")).not.toBeInTheDocument();
      expect(historyComparisons).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Review counts and next steps still match/i)]));
      expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent("History: the live stage-gate board");
      expect(screen.getAllByText("Project records").length).toBeGreaterThan(0);
      expect(screen.queryByText(/private stage query diagnostic/)).not.toBeInTheDocument();
      expect(stageGateLimitMock).toHaveBeenCalledExactlyOnceWith(200);
      if (failure.startsWith("later page")) expect(stageGateRangeMock).toHaveBeenCalledExactlyOnceWith(200, 399);
      else expect(stageGateRangeMock).not.toHaveBeenCalled();
    }
  );

  it("does not report an unreadable live gate log as a packet that still matches", async () => {
    const stageUnreadableGateLog = () =>
      stageGateLimitMock.mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for table "stage_gate_decisions"' },
      });

    // The drift rows are on the History tab.
    stageUnreadableGateLog();
    await renderReport("history");

    // The drift row is withheld rather than rendered as a comparison that never
    // happened: an unreadable board has zero passes because the counts are
    // unknown, so comparing them would have read as gates lost since generation.
    expect(screen.queryByText(/Snapshot 1 pass/i)).not.toBeInTheDocument();
    expect(historyComparisons).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Review counts and next steps still match the saved report snapshot/i)]));
    // A reader on History, where the gate row is missing, is told why.
    expect(screen.getByTestId("page-tab-unreadable-history")).toBeInTheDocument();
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent(
      "History: the live stage-gate board"
    );

    // The packet's freshness line is on the Packet tab.
    cleanup();
    stageUnreadableGateLog();
    await renderReport("packet");

    expect(
      screen.queryByText(/No live source drift is currently visible/i)
    ).not.toBeInTheDocument();
    // Name the unchecked source without exposing database diagnostics.
    expect(
      screen.getAllByText(/live stage-gate board could not be checked/i).length
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/complete project stage-gate decision history could not be read/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/permission denied for table "stage_gate_decisions"/i)).not.toBeInTheDocument();
  });

  it("builds the live drift board on the template the workspace is BOUND to, not the registry default", async () => {
    // The fixture workspace stores ca_stage_gates_v0_1 with CA geography. The
    // live decisions staged here mirror the frozen snapshot ON CA GATE IDS, so
    // under the bound template the drift row reports "still match" — while a
    // board built on any OTHER registered template would drop both decisions
    // (its gate ids match neither) and report gates lost since generation.
    stageGateLimitMock.mockResolvedValueOnce({ data: matchingStageGateDecisions(), count: 2, error: null });

    await renderReport("history");

    // The workspaces read carried the binding columns (import-derived, never
    // retyped) — without them the page could not resolve the binding at all.
    expect(workspaceSelectMock.mock.calls[0]?.[0]).toContain("stage_gate_template_id");
    expect(workspaceSelectMock.mock.calls[0]?.[0]).toContain("home_subdivision_code");
    expect(historyComparisons).toHaveBeenLastCalledWith(expect.arrayContaining([expect.stringMatching(/Review counts and next steps still match the saved report snapshot/i)]));
  });

  it("renders a DIFFERENTLY-bound workspace's board under ITS template, so no caller can hardcode one", async () => {
    // The sibling test above proves the page does not use the registry
    // DEFAULT. On its own that is not enough: a caller that ignored the
    // resolved binding entirely and passed the literal "ca_stage_gates_v0_1"
    // would satisfy it too — verified by mutation, which left all 22 tests in
    // this file green. This case is the other half of the pincer. Same live
    // decisions on CA gate ids, but a workspace bound to the federal-aid
    // template: its gate_order contains none of those ids, so the board drops
    // both decisions and the drift row must STOP reporting a match. Only a
    // caller that actually threads each workspace's own binding can satisfy
    // both tests at once.
    workspaceMaybeSingleMock.mockResolvedValueOnce({
      data: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
        slug: "openplan-qa",
        stage_gate_template_id: "us_federal_aid_stage_gates_v0_1",
        home_geography_source: "tigerweb",
        home_country_code: "US",
        home_subdivision_code: "TX",
      },
      error: null,
    });
    stageGateLimitMock.mockResolvedValueOnce({ data: matchingStageGateDecisions(), count: 2, error: null });

    await renderReport("history");

    expect(historyComparisons).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Review counts and next steps still match the saved report snapshot/i)]));
  });

  it("marks History when the project's live crash evidence could not be read", async () => {
    safetyIngestLimitMock.mockResolvedValueOnce({
      data: null,
      error: { message: "permission denied for table safety_crash_ingests" },
    });

    await renderReport("packet");

    expect(screen.getByTestId("page-tab-unreadable-history")).toBeInTheDocument();
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent(
      "History: the project's linked crash evidence"
    );
  });

  it("reports the stage-gate check uncovered when the workspace binding cannot be read, instead of rendering default gates", async () => {
    const stageUnreadableWorkspace = () =>
      workspaceMaybeSingleMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table workspaces" },
      });

    // No confident verdict in either direction: not in the drift rows (History)...
    stageUnreadableWorkspace();
    await renderReport("history");

    expect(historyComparisons).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Review counts and next steps still match/i)]));
    expect(screen.queryByText(/Snapshot 1 pass/i)).not.toBeInTheDocument();
    // A reader on History, where the gate row is missing, is told why.
    expect(screen.getByTestId("page-tab-unreadable-history")).toBeInTheDocument();
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent(
      "History: the live stage-gate board"
    );

    // ...nor in the packet's freshness line (Packet)...
    cleanup();
    stageUnreadableWorkspace();
    await renderReport("packet");

    expect(screen.queryByText(/No live source drift is currently visible/i)).not.toBeInTheDocument();
    // ...and the gap is named: the BINDING row is what failed, not the log.
    expect(screen.getAllByText(/live stage-gate board could not be checked/i).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/workspace review template could not be read/i)
        .length
    ).toBeGreaterThan(0);
    const notice = screen.getByText("Partial report data unavailable").closest('[role="alert"]');
    expect(notice).toHaveTextContent("The workspace review template could not be read.");
    expect(screen.queryByText(/permission denied for table workspaces/i)).not.toBeInTheDocument();
    expect(stageGateSelectMock).not.toHaveBeenCalled();
  });

  it.each(["missing", "missing identity", "foreign identity"] as const)(
    "withholds the comparison and decision query for a workspace binding with %s", async (state) => {
      workspaceMaybeSingleMock.mockResolvedValueOnce({ data: state === "missing" ? null : {
        ...(state === "foreign identity" ? { id: "foreign-workspace" } : {}),
        name: "Unusable binding", slug: "unusable", stage_gate_template_id: "ca_stage_gates_v0_1",
        home_country_code: "US", home_subdivision_code: "CA",
      }, error: null });

      await renderReport("history");

      expect(screen.queryByText("Stage gates")).not.toBeInTheDocument();
      expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent("History: the live stage-gate board");
      expect(screen.getAllByText(/workspace review template could not be read/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText("Project records").length).toBeGreaterThan(0);
      expect(stageGateSelectMock).not.toHaveBeenCalled();
    }
  );

  it("refuses to render default gates when the workspace names a template this deployment does not register", async () => {
    const stageUnregisteredTemplate = () =>
      workspaceMaybeSingleMock.mockResolvedValueOnce({
        data: {
          id: "workspace-1",
          name: "OpenPlan QA",
          slug: "openplan-qa",
          stage_gate_template_id: "not_a_registered_template_v9",
          home_geography_source: "tigerweb",
          home_country_code: "US",
          home_subdivision_code: "CA",
        },
        error: null,
      });

    // Substituting any registered template would compare the packet's frozen
    // snapshot against a gate vocabulary nobody bound this workspace to. That
    // comparison would be a drift row, on the History tab.
    stageUnregisteredTemplate();
    await renderReport("history");

    expect(historyComparisons).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Review counts and next steps still match/i)]));

    // The named gap is in the packet's freshness line, on the Packet tab.
    cleanup();
    stageUnregisteredTemplate();
    await renderReport("packet");

    expect(screen.getAllByText(/live stage-gate board could not be checked/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/workspace uses a review template that is unavailable here/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/not_a_registered_template_v9/)).not.toBeInTheDocument();
    expect(stageGateSelectMock).not.toHaveBeenCalled();
  });

  it("discards a preview replaced between the header and content reads", async () => {
    const original = (await artifactsOrderMock()).data[0];
    artifactsOrderMock.mockResolvedValueOnce({ data: [original], error: null });
    artifactContentsMock.mockResolvedValueOnce({
      data: { ...original, report_delivery_identity: { digest: "b".repeat(64) }, metadata_json: { htmlContent: "Replacement" } }, error: null,
    });
    const result = await loadReportArtifacts(await createClientMock(), "report-1");
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
    expect(artifactsEqMock).toHaveBeenLastCalledWith("report_id", "report-1");
    expect(previewId).toHaveBeenCalledExactlyOnceWith("id", original.id);
  });

  it("refuses a missing file revision unless the installation lacks the computed field", async () => {
    artifactsOrderMock.mockResolvedValueOnce({ data: [{ ...(await artifactsOrderMock()).data[0], report_delivery_identity: null }], error: null });
    const result = await loadReportArtifacts(await createClientMock(), "report-1");
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it("keeps files and preview readable before the delivery migration", async () => {
    artifactsOrderMock.mockResolvedValueOnce({ data: [{ id: "artifact-1", artifact_kind: "html", generated_at: "2025-01-01T00:00:00Z",
      storage_path: null, metadata_json: { htmlContent: "<p>Prior file</p>" } }], error: null });
    artifactsPaging.failPage(1, { message: "column report_artifacts.report_delivery_identity does not exist" });
    const result = await loadReportArtifacts(await createClientMock(), "report-1");
    expect(result.error).toBeNull();
    expect(result.data?.[0].metadata_json).toBeTruthy();
    expect(result.data?.[0].deliveryDigest).toBeUndefined();
    expect(artifactsSelectMock.mock.calls[1]).toEqual(["id, artifact_kind, generated_at, storage_path", { count: "exact" }]);
    expect(artifactsEqMock).toHaveBeenLastCalledWith("report_id", "report-1");
    expect(previewId).toHaveBeenCalledExactlyOnceWith("id", "artifact-1");
  });

  it.each([false, true])("pages 1,001 file headers before reading one preview (later failure: %s)", async fail => {
    const data = Array.from({ length: 1001 }, (_, index) => ({
      report_delivery_identity, id: String(1001 - index), artifact_kind: "html", generated_at: "2026-03-01T12:00:00Z", storage_path: null,
    }));
    artifactsOrderMock.mockResolvedValueOnce({ data, error: null });
    const metadata_json = { htmlContent: "<p>Newest only</p>" };
    if (fail) artifactsPaging.failPage(2, { message: "Page failed" });
    else artifactContentsMock.mockResolvedValueOnce({ data: { ...data[0], metadata_json }, error: null });
    const result = await loadReportArtifacts(await createClientMock(), "report-1");
    if (fail) {
      expect(result).toEqual({ data: null, error: { message: "Page failed" } });
      expect(artifactContentsMock).not.toHaveBeenCalled();
      return;
    }
    expect(result.data).toHaveLength(1001);
    const { report_delivery_identity: identity, ...first } = data[0];
    const header = { ...first, deliveryDigest: identity.digest };
    expect(result.data?.at(-1)).toEqual({ ...header, id: "1", metadata_json: null });
    expect(result.data?.[0]).toEqual({ ...header, metadata_json });
    expect(artifactsPaging.calls).toContainEqual(["range", 7, 506]);
    expect(artifactsSelectMock.mock.calls.slice(0, -1).every(([columns]) => columns === "id, artifact_kind, generated_at, storage_path, report_delivery_identity")).toBe(true);
    expect(artifactsEqMock).toHaveBeenLastCalledWith("report_id", "report-1");
    expect(previewId).toHaveBeenCalledExactlyOnceWith("id", "1001");
    expect(artifactContentsMock).toHaveBeenCalledTimes(1);
  });

  /**
   * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER.
   *
   * `const { data } = await supabase…` gives `null` for both "there is nothing
   * here" and "this query failed", so every empty-state sentence written for the
   * first case states the second one as fact. On this page the sentence is
   * "No packet / Generate the first packet before treating this report as
   * release-review evidence" — told to a planner whose packet may well exist,
   * and told because a query broke.
   *
   * The three assertions below are one set on purpose: disclosure is only
   * meaningful if the ORDINARY empty state still appears when the read succeeds
   * and there genuinely is nothing. Without that third case a page that always
   * shows a warning would pass.
   */
  describe("a failed read is not rendered as an answer", () => {
    it("still says No packet when the artifact read SUCCEEDS and there genuinely is none", async () => {
      reportMaybeSingleMock.mockResolvedValueOnce({
        data: {
          id: "72000000-0000-4000-8000-000000000001",
          workspace_id: "workspace-1",
          project_id: "project-1",
          title: "Downtown Safety Packet",
          report_type: "project_status",
          status: "draft",
          summary: "Report packet summarizing planning evidence and engagement handoff.",
          generated_at: null,
          latest_artifact_url: null,
          latest_artifact_kind: null,
          created_at: "2026-03-28T17:00:00.000Z",
          updated_at: "2026-03-28T18:05:00.000Z",
        },
        error: null,
      });
      artifactsOrderMock.mockResolvedValueOnce({ data: [], error: null });

      await renderReport("packet");

      expect(screen.getAllByText(/^No packet$/i).length).toBeGreaterThan(0);
      expect(
        screen.getAllByText(/Generate the first packet before treating this report/i).length
      ).toBeGreaterThan(0);
      // And nothing is disclosed, because nothing failed.
      expect(screen.queryByText(/Partial report data unavailable/i)).not.toBeInTheDocument();
    });

    it("does not answer No packet when the artifact read FAILED", async () => {
      reportMaybeSingleMock.mockResolvedValueOnce({
        data: {
          id: "72000000-0000-4000-8000-000000000001",
          workspace_id: "workspace-1",
          project_id: "project-1",
          title: "Downtown Safety Packet",
          report_type: "project_status",
          status: "draft",
          summary: "Report packet summarizing planning evidence and engagement handoff.",
          generated_at: null,
          latest_artifact_url: null,
          latest_artifact_kind: null,
          created_at: "2026-03-28T17:00:00.000Z",
          updated_at: "2026-03-28T18:05:00.000Z",
        },
        error: null,
      });
      artifactsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for table "report_artifacts"' },
      });

      await renderReport("packet");

      // (a) the false absence is gone — and so is its opposite, because
      // certifying the packet against a snapshot never read is the same defect
      // pointing the other way.
      // Anchored: the honest replacement DETAIL contains the words "no packet
      // exists", so an unanchored match would pass on the very sentence that
      // fixes this and prove nothing.
      expect(screen.queryAllByText(/^No packet$/i)).toHaveLength(0);
      expect(
        screen.queryAllByText(/Generate the first packet before treating this report/i)
      ).toHaveLength(0);
      expect(screen.queryAllByText(/No live source drift is currently visible/i)).toHaveLength(0);

      // Identify the unavailable source without disclosing a database message.
      expect(
        screen.getAllByText(/Partial report data unavailable/i).length
      ).toBeGreaterThan(0);
      expect(
        screen.getAllByText(/this report's generated packets/i).length
      ).toBeGreaterThan(0);
      expect(document.body).not.toHaveTextContent(/permission denied for table "report_artifacts"/i);
      expect(document.body).toHaveTextContent("If the problem continues, contact your workspace administrator.");
      expect(document.body).not.toHaveTextContent("Technical detail for whoever runs this deployment");
      expect(
        screen.getAllByText(/could not be read, so neither the latest packet nor its freshness/i)
          .length
      ).toBeGreaterThan(0);
    });

    it("does not report an unreadable live deliverables read as records lost since generation", async () => {
      deliverablesOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for table "project_deliverables"' },
      });

      await renderReport("history");

      // The snapshot recorded 2 deliverables. An unread live table has zero, so
      // the un-guarded page published "Deliverables: 2 -> 0" — an outage
      // reported to a funder as work deleted since the packet was generated.
      expect(screen.queryByText(/Deliverables: 2 -> 0/i)).not.toBeInTheDocument();
      expect(
        screen.getAllByText(/This comparison did not cover deliverables/i).length
      ).toBeGreaterThan(0);
      expect(
        screen.getAllByText(/this project's live deliverables/i).length
      ).toBeGreaterThan(0);
    });

    it("does not call project records unchanged when one list could not be read and the rest match", async () => {
      artifactsOrderMock.mockResolvedValueOnce({
        data: [{ id: "artifact-1", report_delivery_identity, artifact_kind: "html", generated_at: "2026-03-28T18:00:00.000Z", metadata_json: { sourceContext: {
          projectRecordsSnapshot: { deliverables: { count: 2, latestTitle: null, latestAt: null }, risks: { count: 0, latestTitle: null, latestAt: null } } } } }],
        error: null,
      });
      deliverablesOrderMock.mockResolvedValueOnce({ data: null, error: { message: "permission denied" } });
      risksOrderMock.mockResolvedValueOnce({ data: [], error: null });
      await renderReport("history");

      const row = screen.getAllByText(/This comparison did not cover deliverables/i)[0].parentElement!;
      expect(row).toHaveTextContent(/^Project records ?Unassessed/i);
    });

    it("renders an honest error instead of a 404 when the report row could not be read", async () => {
      reportMaybeSingleMock.mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for table "reports"' },
      });

      render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));

      // `if (!data) notFound()` is the same defect wearing a different face: it
      // tells a planner the report does not exist when the truth is that it
      // could not be read.
      expect(notFoundMock).not.toHaveBeenCalled();
      expect(screen.getByText(/Report loading error/i)).toBeInTheDocument();
      expect(screen.getByText(/We could not confirm whether the report is still available/i)).toBeInTheDocument();
      expect(screen.getByText(/Reload the page to try again/i)).toBeInTheDocument();
      expect(screen.getByText(/contact your workspace administrator/i)).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/permission denied|table "reports"|report was deleted/i);
      expect(document.querySelector("#report-controls")).toBeNull();
    });

    /**
     * The STANDARD branch's funding-posture drift row, which compares the packet's
     * frozen funding snapshot against the project's live funding board.
     *
     * `loadProjectFundingSourceRows` keeps `?? []` on failure — deliberately, so
     * one broken panel does not 500 the page — which means an unread awards table
     * arrives at the comparison as a project holding no money. The row it
     * published was denominated in dollars: "Committed awards: $8,000,000 -> $0."
     * on a report an agency sends to its funder.
     *
     * A minimal artifact is substituted here because the shared fixture carries no
     * `projectFundingSnapshot`, and without a stored side there is no comparison
     * to make at all.
     */
    const FUNDING_ARTIFACT = {
      report_delivery_identity,
      id: "artifact-1",
      artifact_kind: "html",
      generated_at: "2026-03-28T18:00:00.000Z",
      metadata_json: {
        sourceContext: {
          projectFundingSnapshot: {
            awardCount: 3,
            pursuedOpportunityCount: 1,
            reimbursementPacketCount: 0,
            committedFundingAmount: 8000000,
            unfundedAfterLikelyAmount: 1000000,
            uninvoicedAwardAmount: 0,
            label: "Mostly funded",
            pipelineLabel: "Pipeline healthy",
            reimbursementLabel: "Reimbursement current",
            latestSourceUpdatedAt: "2026-03-28T15:15:00.000Z",
          },
        },
      },
    };

    it("keeps unavailable saved contributions alongside verified award changes after access returns", async () => {
      const artifact = structuredClone(FUNDING_ARTIFACT);
      Object.assign(artifact.metadata_json.sourceContext.projectFundingSnapshot, {
        recordedMatchRequirement: 100000, localMatchNeedAmount: 100000, committedMatchAmount: null, remainingMatchGap: null,
      });
      artifactsOrderMock.mockResolvedValueOnce({ data: [artifact], error: null });
      await renderReport("history");
      expect(guidedPageMocks.controls).toHaveBeenLastCalledWith(expect.objectContaining({
        driftSummary: expect.objectContaining({
          labels: expect.arrayContaining(["Funding posture"]),
          unassessedLabels: expect.arrayContaining(["Saved match contributions unavailable"]),
        }),
      }));
      expect(document.body).toHaveTextContent("Saved match contributions unavailable");
      expect(document.body).toHaveTextContent("Current match. Project match target $100,000.");
      expect(document.body).toHaveTextContent("Still needed $100,000.");
      expect(document.body).toHaveTextContent("Committed awards: $8,000,000 -> $700,000");
    });

    it("finds a changed contribution even when the project and award dates did not change", async () => {
      const artifact = structuredClone(FUNDING_ARTIFACT);
      Object.assign(artifact.metadata_json.sourceContext.projectFundingSnapshot, {
        recordedMatchRequirement: 100000, localMatchNeedAmount: 100000, committedMatchAmount: 100000, remainingMatchGap: 0,
      });
      artifactsOrderMock.mockResolvedValueOnce({ data: [artifact], error: null });
      await renderReport("history");
      expect(screen.getAllByText(/Saved match.*Confirmed contributions \$100,000.*Current match.*Confirmed contributions \$0/).length).toBeGreaterThan(0);
      expect(contributionQuery.select).toHaveBeenCalledWith(expect.stringContaining("amount::text, received_amount::text"), { count: "exact" });
    });

    it("publishes the funding-posture drift row when the live funding reads SUCCEED", async () => {
      artifactsOrderMock.mockResolvedValueOnce({ data: [FUNDING_ARTIFACT], error: null });

      await renderReport("history");

      // The control case. The live board genuinely holds one award worth
      // $700,000 against a snapshot of three worth $8,000,000, so this is an
      // honest comparison and it must still be told.
      expect(
        screen.getAllByText(/Committed awards: \$8,000,000 -> \$700,000/i).length
      ).toBeGreaterThan(0);
      expect(screen.queryByText(/Partial report data unavailable/i)).not.toBeInTheDocument();
    });

    it.each([[{}, "$1,000,000"], [{ gapAtMost: true }, "At most $1,000,000"]])("prints the saved gap with its limit: %j", async (leftOut, amount) => {
      const artifact = structuredClone(FUNDING_ARTIFACT);
      Object.assign(artifact.metadata_json.sourceContext.projectFundingSnapshot, leftOut);
      artifactsOrderMock.mockResolvedValueOnce({ data: [artifact], error: null });
      render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));
      expect(screen.getByText(`${amount} still uncovered after likely dollars, not counting local match.`)).toBeInTheDocument();
    });

    it("shows saved award terms as money, without the records' ids", async () => {
      const revisionId = "73000000-0000-4000-8000-000000000001";
      const artifact = structuredClone(FUNDING_ARTIFACT);
      Object.assign(artifact.metadata_json.sourceContext.projectFundingSnapshot, {
        comparableFunding: { state: "exact", amountMeaning: "recorded_award_ceiling", currency: "USD", ceiling: 800000, match: 100000,
          reasons: [], versions: [{ awardId: "73000000-0000-4000-8000-000000000002", revisionId }] },
      });
      artifactsOrderMock.mockResolvedValueOnce({ data: [artifact], error: null });
      render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));
      expect(screen.getAllByText("$800,000 awarded, $100,000 match. The funding gap has not been assessed.").length).toBeGreaterThan(0);
      expect(document.body).not.toHaveTextContent(revisionId);
      expect(document.body).not.toHaveTextContent("800000 USD");
    });

    it("withholds the funding comparison on a missing profile response", async () => {
      artifactsOrderMock.mockResolvedValueOnce({ data: [FUNDING_ARTIFACT], error: null });
      projectFundingProfileLimitMock.mockResolvedValueOnce({ data: null, count: null, error: null });
      await renderReport("history");
      expect(document.body).toHaveTextContent(/this project's live funding awards, opportunities and invoices/i);
    });

    it("withholds the funding-posture drift row when the live funding reads FAILED", async () => {
      artifactsOrderMock.mockResolvedValueOnce({ data: [FUNDING_ARTIFACT], error: null });
      fundingAwardsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for table "funding_awards"' },
      });

      await renderReport("history");

      // (a) The fabricated dollar delta is gone — and so is "unchanged", which
      // would certify the packet's funding against a board never read.
      expect(screen.queryByText(/Committed awards: \$8,000,000 -> \$0/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Awards: 3 -> 0/i)).not.toBeInTheDocument();
      expect(historyComparisons).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Funding counts, posture labels, and reimbursement state still match/i)]));

      // Identify the unavailable source without disclosing a database message.
      expect(
        screen.getAllByText(/this project's live funding awards, opportunities and invoices/i).length
      ).toBeGreaterThan(0);
      expect(document.body).not.toHaveTextContent(/permission denied for table "funding_awards"/i);
      expect(document.body).toHaveTextContent("If the problem continues, contact your workspace administrator.");
      expect(document.body).not.toHaveTextContent("Technical detail for whoever runs this deployment");
    });

    it("still 404s on a genuine absence", async () => {
      reportMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

      await expect(
        ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) })
      ).rejects.toThrow("notFound");
      expect(notFoundMock).toHaveBeenCalled();
    });
  });

  /**
   * ONE TEST'S FAILURE FIXTURE MAY NOT ANSWER THE NEXT TEST'S READ.
   *
   * Nearly every test above stages a broken read with `mockResolvedValueOnce`,
   * which pushes onto a queue that outranks the `mockResolvedValue` defaults the
   * `beforeEach` re-arms. `vi.clearAllMocks()` empties the recorded CALLS but
   * not that queue — only `mockReset` does — so a once-value the page happened
   * not to consume survives into the following test and answers its first read
   * instead. Nothing declares that; the next test simply sees a report that
   * cannot be read, or a 404, for no reason visible in its own body.
   *
   * The two tests below are one set and must stay adjacent and in this order:
   * the first deliberately leaves a queued value behind, the second proves the
   * shared fixture — not that leftover — is what it gets.
   */
  describe("a staged failure does not leak into the next test", () => {
    it("leaves an unconsumed once-value queued behind it", async () => {
      reportMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });
      reportMaybeSingleMock.mockResolvedValueOnce({
        data: null,
        error: { message: 'permission denied for table "reports"' },
      });

      await expect(
        ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) })
      ).rejects.toThrow("notFound");

      // Exactly one of the two queued values was consumed, so the second is
      // still sitting at the head of the queue as this test ends. Without this
      // the pair proves nothing, because there would be nothing to leak.
      expect(reportMaybeSingleMock).toHaveBeenCalledTimes(1);
    });

    it("reads the shared fixture, not the previous test's leftover", async () => {
      render(await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) }));

      expect(screen.getByRole("heading", { level: 1, name: "Downtown Safety Packet" })).toBeInTheDocument();
      expect(notFoundMock).not.toHaveBeenCalled();
      expect(screen.queryByText(/Report loading error/i)).not.toBeInTheDocument();
    });
  });
  it.each([
    ["incomplete awards", fundingAwardsOrderMock, []],
    ["repeated awards", fundingAwardsOrderMock, [{ id: "a" }, { id: "a" }]],
    ["repeated opportunities", fundingOpportunitiesOrderMock, [{ id: "a" }, { id: "a" }]],
    ["repeated invoices", billingInvoicesOrderMock, [{ id: "a" }, { id: "a" }]],
  ] as const)(
    "refuses %s while retaining the version projections", async (_, read, data) => {
      read.mockResolvedValueOnce({ data, count: data.length || 1, error: null });
      await expect(ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }), searchParams: Promise.resolve({}) })).rejects.toThrow("No partial financial snapshot is accepted");
      for (const select of [fundingAwardsSelectMock, fundingOpportunitiesSelectMock, billingInvoicesSelectMock]) expect(select).toHaveBeenCalledWith(expect.any(String), { count: "exact" });
      const columns = fundingAwardsSelectMock.mock.calls[0][0];
      for (const field of ["currency_code", "current_handoff_revision_id", "latest_handoff_revision_id"]) expect(columns).toContain(field);
      expect(billingInvoicesSelectMock.mock.calls[0][0]).toContain("handoff_applicable_revision_id");
    }
  );
it.each(["legacy", "explicit"] as const)("renders unassessed grant support for a retained %s comparison with no known drift", async (summary) => {
  selectRetainedScenarioFixture(summary);
  await renderReport("packet");
  expectNoGuidedWorkerReads();
  expect(guidedPageMocks.controls).toHaveBeenLastCalledWith(expect.objectContaining({ driftSummary: expect.objectContaining({ changedCount: 0, labels: [] }) }));
  const analysis = screen.getByText("Grant analysis").parentElement!;
  expect(analysis).toHaveTextContent("Modeling evidence unassessed");
  expect(analysis).not.toHaveTextContent(/Refresh recommended|should be refreshed|Appears thin|Appears decision-ready|No visible support/);
  expect(screen.getByText("Review unassessed supporting evidence")).toBeInTheDocument();
  expect(screen.getByText("Suggested decision: Monitor")).toBeInTheDocument();
  expect(screen.queryByText("Refresh supporting packet before final pursue language")).not.toBeInTheDocument();
  expect(screen.queryByText(/Changed sources:/)).not.toBeInTheDocument();
  expect(screen.getByText("Generated file status").parentElement!).toHaveTextContent("Comparison evidence unassessed");
});

it("renders grant refresh advice for a known retained source change even with unassessed comparison evidence", async () => {
  selectRetainedScenarioFixture("legacy");
  scenarioSetsInMock.mockResolvedValue({ data: [{ id: "scenario-set-1", updated_at: "2026-03-28T17:36:00.000Z" }], error: null });
  await renderReport("packet");
  expect(screen.getByText("Grant analysis").parentElement!).toHaveTextContent("Refresh recommended");
  expect(screen.getByText("Refresh supporting packet before final pursue language")).toBeInTheDocument();
  expect(screen.getByText("Suggested decision: Monitor")).toBeInTheDocument();
});

});
