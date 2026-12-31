import { invalidHistories, deposit, paidClaim } from "./helpers/request-receipt-rows";
vi.mock("server-only", () => ({}));
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { buildProjectJurisdictionReadinessExportPayload } from "@/lib/jurisdiction-readiness/payload";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { exactCountResult } from "./helpers/exact-count-result";
import { pagingFake } from "./helpers/paging-fake";
import * as grantModeling from "@/lib/grants/modeling-evidence";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createClientMock = vi.fn();
const packetEvidencePatch = vi.fn<(db: Db) => Record<string, string> | void>();
const packetProjectionMock = vi.fn();
vi.mock("@/lib/reports/packet-freshness-loader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/packet-freshness-loader")>();
  return { ...actual, loadReportPacketFreshness: async (_client: unknown, options: Parameters<typeof actual.loadReportPacketFreshness>[1]) => {
    const reports = await reportsOrderMock();
    const projects = await projectsOrderMock.mock.results[0]?.value;
    const artifacts = await reportArtifactsOrderMock();
    const db: Db = {
      reports: (reports?.data ?? []).map((row: Record<string, unknown>) => ({ workspace_id: options.workspaceId, report_type: "project_status", ...row })),
      projects: (projects?.data ?? []).map((row: Record<string, unknown>) => ({ workspace_id: options.workspaceId, ...row })),
      report_artifacts: (artifacts?.data ?? []).map((row: Record<string, unknown>, index: number) => ({ id: `artifact-${index}`, ...row })),
      safety_crash_ingests: [], rtp_cycles: [],
    };
    const failures = packetEvidencePatch(db) ?? {};
    const fake = createFakeSupabase(db, reports?.error ? { reports: reports.error.message } : artifacts?.error ? { reports: artifacts.error.message } : failures);
    const result = await actual.loadReportPacketFreshness(fake.client, options);
    packetProjectionMock(fake.selects.reports, result);
    return result;
  } };
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();
const fundingOpportunityDecisionControlsMock = vi.fn();

const fundingOpportunitiesOrderMock = vi.fn();
/** The unscoped read by id the page makes only for a linked record missing from its list. */
const linkedRecordReadMock = vi.fn(async (): Promise<{ data: unknown; error: unknown }> => ({ data: null, error: null }));
const loadWorkspaceContextMock = vi.fn();
const fundingOpportunitiesEqMock = vi.fn((..._args: unknown[]) => ({ maybeSingle: linkedRecordReadMock, order: (...args: unknown[]) => fundingOpportunitiesOrderMock(...args).then(exactCountResult) }));
const fundingOpportunitiesSelectMock = vi.fn((_columns: string) => ({ eq: fundingOpportunitiesEqMock }));

const projectsOrderMock = vi.fn();
// The server gives at most 1,000 rows to one request, and says nothing about the rest.
const projectsEqMock = vi.fn(() => pagingFake(() => projectsOrderMock(), { serverCap: 1000 }).chain);
const projectsSelectMock = vi.fn((_columns: string) => ({ eq: projectsEqMock }));

const programsOrderMock = vi.fn();
const programsEqMock = vi.fn(() => ({ order: programsOrderMock }));
const programsSelectMock = vi.fn(() => ({ eq: programsEqMock }));

const fundingAwardsOrderMock = vi.fn();
const fundingAwardsEqMock = vi.fn(() => ({ order: (...args: unknown[]) => fundingAwardsOrderMock(...args).then(exactCountResult) }));
// The column list is a recorded argument, not a detail: a Supabase select string
// is never checked against the schema, so a column this page stops asking for
// simply arrives as `undefined` with nothing failing anywhere.
const fundingAwardsSelectMock = vi.fn((_columns: string) => ({ eq: fundingAwardsEqMock }));

const invoiceRecordsOrderMock = vi.fn();
const invoiceRecordsEqMock = vi.fn((..._args: unknown[]) => ({ maybeSingle: linkedRecordReadMock, order: (...args: unknown[]) => invoiceRecordsOrderMock(...args).then(exactCountResult) }));
const invoiceRecordsSelectMock = vi.fn((_columns: string) => ({ eq: invoiceRecordsEqMock }));

const projectFundingProfilesEqMock = vi.fn();
const projectFundingProfilesSelectMock = vi.fn(() => ({
  eq: () => pagingFake(() => projectFundingProfilesEqMock(), { serverCap: 1000, exactCount: true }).chain,
}));

const reportsOrderMock = vi.fn();
const reportsInMock = vi.fn(() => ({ order: reportsOrderMock }));
const reportsSelectMock = vi.fn(() => ({ in: reportsInMock }));

const reportArtifactsOrderMock = vi.fn();
const reportArtifactsInMock = vi.fn(() => ({ order: reportArtifactsOrderMock }));
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const bcaScreeningsEqMock = vi.fn(async () => ({ data: [], error: null }));
const bcaScreeningsSelectMock = vi.fn(() => ({ eq: bcaScreeningsEqMock }));

// The engagement query chain: .eq(workspace).not(...).neq(...).order(...)
const engagementCampaignsOrderMock = vi.fn(async () => ({ data: [], error: null }));
const engagementCampaignsNeqMock = vi.fn(() => ({ order: engagementCampaignsOrderMock }));
const engagementCampaignsNotMock = vi.fn(() => ({ neq: engagementCampaignsNeqMock }));
const engagementCampaignsEqMock = vi.fn(() => ({ not: engagementCampaignsNotMock }));
const engagementCampaignsSelectMock = vi.fn(() => ({ eq: engagementCampaignsEqMock }));

const crashCounts = vi.fn(async () => ({ data: [], error: null }));
const safetyPage = vi.fn();
const safetyTie = vi.fn(() => ({ range: safetyPage }));
const safetyIngestsOrderMock = vi.fn(() => ({
  order: safetyTie,
}));
const safetyIngestsNotMock = vi.fn(() => ({ order: safetyIngestsOrderMock }));
const safetyIngestsEqStatusMock = vi.fn(() => ({ not: safetyIngestsNotMock }));
const safetyIngestsEqMock = vi.fn(() => ({ eq: safetyIngestsEqStatusMock }));
const safetyIngestsSelectMock = vi.fn(() => ({ eq: safetyIngestsEqMock }));

const scenarioSetsInMock = vi.fn(async () => ({ data: [], error: null }));
const scenarioSetsSelectMock = vi.fn(() => ({ in: scenarioSetsInMock }));
const scenarioComparisonSummaryInMock = vi.fn(async () => ({ data: [], error: null }));
const scenarioComparisonSummarySelectMock = vi.fn(() => ({ in: scenarioComparisonSummaryInMock }));

// The workspace home-geography read that drives the reimbursement-profile
// resolution for the /grants composer.
const workspacesMaybeSingleMock = vi.fn();
const workspacesEqMock = vi.fn(() => ({ maybeSingle: workspacesMaybeSingleMock }));
const workspacesSelectMock = vi.fn(() => ({ eq: workspacesEqMock }));

const draftResult = vi.fn();
const draftProjection = vi.fn();
const draftScope = vi.fn();
const draftOrder = vi.fn();
const draftLimit = vi.fn();

const contributions = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [], count: 0, error: null }) };

const fromMock = vi.fn((table: string) => {
  if (table === "award_contributions") return contributions;
  if (table === "funding_opportunity_narrative_drafts") {
    const query = {
      select: (fields: string) => { draftProjection(fields); return query; },
      eq: (field: string, id: string) => { draftScope(field, id); return query; },
      order: (field: string, settings: unknown) => { draftOrder(field, settings); return query; },
      limit: (value: number) => { draftLimit(value); return query; },
      maybeSingle: draftResult,
    };
    return query;
  }
  if (table === "funding_opportunities") return { select: fundingOpportunitiesSelectMock };
  if (table === "projects") return { select: projectsSelectMock };
  if (table === "programs") return { select: programsSelectMock };
  if (table === "funding_awards") return { select: fundingAwardsSelectMock };
  if (table === "billing_invoice_records") return { select: invoiceRecordsSelectMock };
  if (table === "project_funding_profiles") return { select: projectFundingProfilesSelectMock };
  if (table === "project_bca_screenings_latest") return { select: bcaScreeningsSelectMock };
  if (table === "reports") return { select: reportsSelectMock };
  if (table === "report_artifacts") return { select: reportArtifactsSelectMock };
  if (table === "engagement_campaigns") return { select: engagementCampaignsSelectMock };
  if (table === "scenario_sets") return { select: scenarioSetsSelectMock };
  if (table === "scenario_comparison_summary") return { select: scenarioComparisonSummarySelectMock };
  if (table === "safety_crash_ingests") return { select: safetyIngestsSelectMock };
  if (table === "workspaces") return { select: workspacesSelectMock };
  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
  // The awards lane now renders the award close-out control, a client component
  // that calls useRouter().refresh() after a close-out lands. Rendering the page
  // reaches that hook, so the navigation mock has to answer it.
  useRouter: () => ({ refresh: () => {} }),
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
  // The page and the linked-record line read one context: the membership, and the reader's other workspaces.
  loadWorkspaceContext: async (...args: unknown[]) => ({ ...(await loadCurrentWorkspaceMembershipMock(...args)), ...(await loadWorkspaceContextMock(...args)) }),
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

vi.mock("@/components/invoicing/invoice-triage-link-copy", () => ({
  InvoiceTriageLinkCopy: () => <div data-testid="billing-triage-link-copy" />,
}));

const invoiceAwardLinkerMock = vi.fn();
vi.mock("@/components/invoicing/invoice-funding-award-linker", () => ({
  InvoiceFundingAwardLinker: (props: Record<string, unknown>) => {
    invoiceAwardLinkerMock(props);
    return <div data-testid="invoice-funding-award-linker" />;
  },
}));

const invoiceRecordComposerMock = vi.fn();
vi.mock("@/components/invoicing/invoice-record-composer", () => ({
  InvoiceRecordComposer: (props: Record<string, unknown>) => {
    invoiceRecordComposerMock(props);
    return <div data-testid="invoice-record-composer" />;
  },
}));

const invoiceStatusAdvanceMock = vi.fn();
vi.mock("@/components/invoicing/invoice-status-advance-button", () => ({
  InvoiceStatusAdvanceButton: (props: Record<string, unknown>) => {
    invoiceStatusAdvanceMock(props);
    return <div data-testid="invoice-status-advance-button" />;
  },
}));

vi.mock("@/components/programs/funding-opportunity-creator", () => ({
  FundingOpportunityCreator: () => <div data-testid="funding-opportunity-creator" />,
}));

vi.mock("@/components/grants/program-catalog-section", () => ({
  GrantsProgramCatalogSection: (props: { trackedOpportunities: unknown[]; projectOptions?: unknown[]; canTrack: boolean }) => (
    <div
      data-testid="grants-program-catalog-section"
      data-tracked-count={props.trackedOpportunities.length}
      data-tracked={JSON.stringify(props.trackedOpportunities)}
      data-projects={JSON.stringify(props.projectOptions)}
      data-can-track={String(props.canTrack)}
    />
  ),
}));

vi.mock("@/components/grants/grants-gov-live-section", () => ({
  GrantsGovLiveSection: (props: { trackedTitles: string[]; canTrack: boolean; calendar?: unknown }) => (
    <div
      data-testid="grants-gov-live-section"
      data-tracked-count={props.trackedTitles.length}
      data-can-track={String(props.canTrack)}
      data-calendar={JSON.stringify(props.calendar)}
    />
  ),
}));

vi.mock("@/components/grants/grants-bca-screening-section", () => ({
  GrantsBcaScreeningSection: (props: { projects: unknown[]; canSave: boolean }) => (
    <div
      data-testid="grants-bca-screening-section"
      data-project-count={props.projects.length}
      data-can-save={String(props.canSave)}
      data-costs={JSON.stringify(props.projects.map((project) => {
        const { estimatedCostAmount, estimatedCostYear } = project as { estimatedCostAmount: string | null; estimatedCostYear: number | null };
        return [estimatedCostAmount, estimatedCostYear];
      }))}
    />
  ),
}));

vi.mock("@/components/programs/funding-opportunity-decision-controls", () => ({
  FundingOpportunityDecisionControls: (props: unknown) => {
    fundingOpportunityDecisionControlsMock(props);
    return <div data-testid="funding-opportunity-decision-controls" />;
  },
}));

vi.mock("@/components/projects/project-funding-award-creator", () => ({
  ProjectFundingAwardCreator: () => <div data-testid="project-funding-award-creator" />,
}));

vi.mock("@/components/projects/project-funding-profile-editor", () => ({
  ProjectFundingProfileEditor: ({ initialLocalMatchNeedAmount }: { initialLocalMatchNeedAmount?: number | null }) => (
    <div data-testid="project-funding-profile-editor" data-match={String(initialLocalMatchNeedAmount)} />
  ),
}));

import GrantsPage from "@/app/(app)/grants/(overview)/page";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";

async function renderPage(searchParams: Awaited<Parameters<typeof GrantsPage>[0]["searchParams"]> = {}) {
  render(await GrantsPage({ searchParams: Promise.resolve(searchParams) }));
}

/**
 * One closed award, as the two paths that can close one actually record it.
 * `closure_basis` is what tells an earned close-out from one a workspace
 * asserted while importing its history; the rest of the row is the same either
 * way, which is exactly the problem the column exists to solve.
 */
function seedClosedAward(closure: {
  closure_basis?: string;
  closed_at?: string | null;
  closure_note?: string | null;
  reopened_at?: string | null;
}) {
  fundingAwardsOrderMock.mockResolvedValue({
    data: [
      {
        id: "award-1",
        funding_opportunity_id: null,
        project_id: "project-1",
        program_id: null,
        title: "Safety corridor construction award",
        latest_handoff_revision_id: null,
        current_handoff_revision_id: null,
        currency_code: null,
        has_source_backed_issuance: false,
        awarded_amount: 250000,
        match_amount: 0,
        obligation_due_at: null,
        spending_status: "fully_spent",
        risk_flag: "none",
        notes: null,
        updated_at: "2026-04-14T18:00:00.000Z",
        created_at: "2026-04-01T18:00:00.000Z",
        funding_opportunities: null,
        programs: null,
        projects: { id: "project-1", jurisdiction_context: null, name: "Main Street Safety" },
        ...closure,
      },
    ],
    error: null,
  });
}

/** One committed award with no invoices → a "not started" reimbursement stack, so the composer mounts. */
function seedComposerStackAward() {
  fundingAwardsOrderMock.mockResolvedValue({
    data: [
      {
        id: "award-1",
        funding_opportunity_id: null,
        project_id: "project-1",
        program_id: null,
        title: "Safety corridor construction award",
        latest_handoff_revision_id: null,
        current_handoff_revision_id: null,
        currency_code: null,
        has_source_backed_issuance: false,
        awarded_amount: 250000,
        match_amount: 0,
        obligation_due_at: null,
        spending_status: "not_started",
        risk_flag: "none",
        notes: null,
        updated_at: "2026-04-14T18:00:00.000Z",
        created_at: "2026-04-01T18:00:00.000Z",
        funding_opportunities: null,
        programs: null,
        projects: { id: "project-1", jurisdiction_context: null, name: "Main Street Safety" },
      },
    ],
    error: null,
  });
}

/** An untouched second project keeps the composer visible beside a payable request. */
async function seedCalendarCallers() {
  seedComposerStackAward();
  const initial = await fundingAwardsOrderMock();
  fundingAwardsOrderMock.mockResolvedValue({ data: [...initial.data, {
    ...initial.data[0], id: "calendar-empty-award", project_id: "project-2", title: "Untouched calendar award",
    projects: { id: "project-2", name: "River Trail" },
  }], error: null });
}

describe("GrantsPage", () => {
  beforeEach(() => {
    safetyPage.mockReset().mockResolvedValue({ data: [], error: null });
    packetEvidencePatch.mockReset();
    vi.clearAllMocks();
    draftResult.mockReset().mockResolvedValue({ data: null, error: null });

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
        role: "owner",
      },
      workspace: {
        id: "workspace-1",
        name: "OpenPlan QA",
      },
    });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      counts: {
        projectFundingDecisionProjects: 0,
        projectFundingAwardRecordProjects: 0,
        projectFundingReimbursementStartProjects: 0,
        projectFundingReimbursementActiveProjects: 0,
        projectFundingGapProjects: 0,
        comparisonBackedReports: 3,
      },
      fullCommandQueue: [],
    });

    fundingOpportunitiesOrderMock.mockResolvedValue({
      data: [
        {
          id: "opp-1",
          workspace_id: "workspace-1",
          project_id: "project-1",
          program_id: null,
          title: "SS4A 2027",
          opportunity_status: "open",
          decision_state: "pursue",
          agency_name: "USDOT",
          owner_label: "A. Planner",
          cadence_label: "Annual",
          expected_award_amount: 250000,
          opens_at: "2026-04-01T18:00:00.000Z",
          closes_at: null,
          decision_due_at: null,
          fit_notes: "Good policy fit.",
          readiness_notes: "Need implementation narrative.",
          decision_rationale: "Strong local match.",
          decided_at: null,
          summary: "Priority safety application.",
          updated_at: "2026-04-14T18:00:00.000Z",
          created_at: "2026-04-01T18:00:00.000Z",
          programs: null,
          projects: {
            id: "project-1",
            name: "Main Street Safety",
          },
        },
        {
          id: "opp-2",
          workspace_id: "workspace-1",
          project_id: "project-2",
          program_id: null,
          title: "ATP 2027",
          opportunity_status: "open",
          decision_state: "pursue",
          agency_name: "Caltrans",
          owner_label: "B. Planner",
          cadence_label: "Annual",
          expected_award_amount: 400000,
          opens_at: "2026-04-01T18:00:00.000Z",
          closes_at: null,
          decision_due_at: null,
          fit_notes: "Needs refreshed packet.",
          readiness_notes: "Packet drift noted.",
          decision_rationale: "Refresh before final pursue call.",
          decided_at: null,
          summary: "Active bike safety application.",
          updated_at: "2026-04-14T21:00:00.000Z",
          created_at: "2026-04-01T18:00:00.000Z",
          programs: null,
          projects: {
            id: "project-2",
            name: "River Trail",
          },
        },
        {
          id: "opp-3",
          workspace_id: "workspace-1",
          project_id: "project-3",
          program_id: null,
          title: "CMAQ 2027",
          opportunity_status: "open",
          decision_state: "pursue",
          agency_name: "Air District",
          owner_label: "C. Planner",
          cadence_label: "Annual",
          expected_award_amount: 300000,
          opens_at: "2026-04-01T18:00:00.000Z",
          closes_at: null,
          decision_due_at: null,
          fit_notes: "Support is still thin.",
          readiness_notes: "Comparison exists but is not ready.",
          decision_rationale: "Needs more evidence.",
          decided_at: null,
          summary: "Fleet electrification concept.",
          updated_at: "2026-04-14T22:00:00.000Z",
          created_at: "2026-04-01T18:00:00.000Z",
          programs: null,
          projects: {
            id: "project-3",
            name: "Clean Fleet",
          },
        },
        {
          id: "opp-4",
          workspace_id: "workspace-1",
          project_id: "project-4",
          program_id: null,
          title: "RAISE 2027",
          opportunity_status: "open",
          decision_state: "pursue",
          agency_name: "USDOT",
          owner_label: "D. Planner",
          cadence_label: "Annual",
          expected_award_amount: 900000,
          opens_at: "2026-04-01T18:00:00.000Z",
          closes_at: null,
          decision_due_at: null,
          fit_notes: "No visible packet yet.",
          readiness_notes: "Need modeling basis.",
          decision_rationale: "Too early without support.",
          decided_at: null,
          summary: "Bridge modernization application.",
          updated_at: "2026-04-14T23:00:00.000Z",
          created_at: "2026-04-01T18:00:00.000Z",
          programs: null,
          projects: {
            id: "project-4",
            name: "Broadway Bridge",
          },
        },
      ],
      error: null,
    });

    projectsOrderMock.mockResolvedValue({
      data: [
        { id: "project-1", jurisdiction_context: null, name: "Main Street Safety" },
        { id: "project-2", jurisdiction_context: null, name: "River Trail" },
        { id: "project-3", jurisdiction_context: null, name: "Clean Fleet" },
        { id: "project-4", jurisdiction_context: null, name: "Broadway Bridge" },
      ],
      error: null,
    });
    programsOrderMock.mockResolvedValue({ data: [], error: null });
    fundingAwardsOrderMock.mockResolvedValue({ data: [], error: null });
    invoiceRecordsOrderMock.mockResolvedValue({ data: [], error: null });
    projectFundingProfilesEqMock.mockResolvedValue({ data: [], error: null });

    // No home geography stated → the labeled interim default profile applies.
    workspacesMaybeSingleMock.mockResolvedValue({
      data: {
        home_geography_source: null,
        home_geography_kind: null,
        home_geography_ref: null,
        home_country_code: null,
        home_subdivision_code: null,
      },
      error: null,
    });

    reportsOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Mobility Grant Packet",
          updated_at: "2026-04-14T18:00:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          project_id: "project-2",
          title: "Trail Grant Packet",
          updated_at: "2026-04-14T21:00:00.000Z",
          generated_at: "2026-04-10T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-3",
          project_id: "project-3",
          title: "Fleet Grant Packet",
          updated_at: "2026-04-14T22:00:00.000Z",
          generated_at: "2026-04-14T22:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      error: null,
    });

    reportArtifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload({ id: "project-1", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()),
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    {
                      status: "ready",
                      indicatorDeltaCount: 3,
                      updatedAt: "2026-04-14T17:30:00.000Z",
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          report_id: "report-2",
          generated_at: "2026-04-10T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload({ id: "project-2", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()),
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    {
                      status: "ready",
                      indicatorDeltaCount: 2,
                      updatedAt: "2026-04-10T17:30:00.000Z",
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          report_id: "report-3",
          generated_at: "2026-04-14T22:00:00.000Z",
          metadata_json: {
            sourceContext: {
              jurisdictionReadiness: buildProjectJurisdictionReadinessExportPayload({ id: "project-3", jurisdiction_context: null }, jurisdictionReadinessRegistrySha256()),
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    {
                      status: "blocked",
                      indicatorDeltaCount: 0,
                      updatedAt: "2026-04-14T21:30:00.000Z",
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
      rpc: crashCounts,
    });
  });

  it.each([
    // Status, notice on file, award records, cards that say "Awarded" or "Award linked".
    [0, 0, 1, 1], [1, 0, 0, 1], [1, 0, 1, 1], [0, 0, 0, 0],
    [0, 1, 1, 1], [1, 1, 1, 1],
  ])("distinguishes award status %i and notice %i from %i recorded awards (%i opportunities)", async (markedAwarded, notice, recordedAwards, expected) => {
    const opportunities = await fundingOpportunitiesOrderMock();
    fundingOpportunitiesOrderMock.mockResolvedValue({ data: [{
      ...opportunities.data[0], opportunity_status: markedAwarded ? "awarded" : "open",
      decision_state: "monitor", has_source_backed_issuance: Boolean(notice), summary: null,
    }], error: null });
    if (recordedAwards) {
      seedComposerStackAward();
      const awards = await fundingAwardsOrderMock();
      fundingAwardsOrderMock.mockResolvedValue({ data: [{
        ...awards.data[0], funding_opportunity_id: "opp-1", awarded_amount: 200000,
        has_source_backed_issuance: Boolean(notice),
      }], error: null });
    }
    await renderPage({ tab: "awards" });
    const figures = document.querySelector<HTMLDListElement>('dl[aria-label="Grant figures"]')!;
    expect(figures).not.toBeNull();
    const figure = within(figures).getByText("Awarded or award linked", { selector: "dt" }).parentElement!;
    expect(within(figure).getByText(String(expected), { selector: "dd[data-figure]" })).toBeInTheDocument();
    expect(within(figure).getByText(`${recordedAwards} recorded award${recordedAwards === 1 ? "" : "s"}`, { selector: "dd.figure-row-note" })).toBeInTheDocument();
    const missing = document.getElementById("grants-award-conversion-lane")!;
    expect(within(missing).getByText("Marked awarded, or with an award notice on file. Check the latest notice before recording an award.")).toBeInTheDocument();
    const unlinked = within(missing).queryByText("No award record is linked to this opportunity.");
    if (expected && !recordedAwards) expect(unlinked).toBeInTheDocument();
    else expect(unlinked).toBeNull();
    const opportunityColumns = fundingOpportunitiesSelectMock.mock.calls[0][0];
    const awardColumns = fundingAwardsSelectMock.mock.calls[0][0];
    for (const field of ["opportunity_status", "has_source_backed_issuance"]) expect(opportunityColumns.split(/,\s*/)).toContain(field);
    for (const field of ["id", "funding_opportunity_id", "project_id"]) expect(awardColumns.split(/,\s*/)).toContain(field);
    if (recordedAwards) {
      const register = document.getElementById("grants-awards-reimbursement")!;
      expect(within(register).getByText("Award records").parentElement!.querySelector(".module-summary-value")).toHaveTextContent("1");
      expect(within(register).getByText("Committed dollars").parentElement!.querySelector(".module-summary-value")).toHaveTextContent("$200,000.00");
    }
  });

  it("offers the award form for a call decided as awarded whose status never changed", async () => {
    const opportunities = await fundingOpportunitiesOrderMock();
    const row = { ...opportunities.data[0], opportunity_status: "upcoming", has_source_backed_issuance: false };
    fundingOpportunitiesOrderMock.mockResolvedValue({ data: [{ ...row, decision_state: "awarded" }], error: null });
    await renderPage({ tab: "awards" });
    const missing = document.getElementById("grants-award-conversion-lane")!;
    expect(missing.querySelector("#grants-award-conversion-composer")).not.toBeNull();
    expect(missing.querySelector(`#award-opportunity-${row.id}`)).not.toBeNull();
  });

  it.each([1, 2])("keeps recorded awards visible beside %i projects missing an award record", async (missingProjects) => {
    seedComposerStackAward();
    const summary = await loadWorkspaceOperationsSummaryForWorkspaceMock();
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({ ...summary, counts: {
      ...summary.counts, projectFundingAwardRecordProjects: missingProjects,
    } });
    await renderPage();
    const figure = screen.getByText("Awarded or award linked", { selector: "dt" }).parentElement!;
    expect(within(figure).getByText("0", { selector: "dd[data-figure]" })).toBeInTheDocument();
    expect(within(figure).getByText(`1 recorded award. ${missingProjects} project${missingProjects === 1 ? "" : "s"} missing an award record`)).toBeInTheDocument();
  });

  it("offers manual entry beside the opportunities register", async () => {
    await renderPage({ tab: "opportunities" });
    const register = screen.getByText("Workspace funding opportunities").closest("article")!;
    expect(within(register).getByTestId("funding-opportunity-creator")).toBeInTheDocument();
  });

  it("keeps the empty register on this tab and respects read-only access", async () => {
    fundingOpportunitiesOrderMock.mockResolvedValue({ data: [], error: null });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "viewer" },
      workspace: { id: "workspace-1", name: "OpenPlan QA" },
    });
    await renderPage({ tab: "opportunities" });
    const register = screen.getByText("Workspace funding opportunities").closest("article")!;
    expect(within(register).getByText("No funding opportunities yet")).toBeInTheDocument();
    expect(within(register).queryByTestId("funding-opportunity-creator")).toBeNull();
    expect(within(register).queryByText("Add a funding opportunity")).toBeNull();
  });

  it("marks one current choice for each grant filter", async () => {
    await renderPage({ tab: "opportunities" });
    for (const group of ["Status", "Decision", "Pursuit"]) {
      const links = screen.getAllByRole("link", { name: new RegExp("^" + group + ":") });
      expect(links.filter((link) => link.getAttribute("aria-current") === "true").map((link) => link.textContent)).toEqual([group + ": All"]);
    }
  });

  it.each(["opportunities", "awards"])("shows unavailable rather than zero when the %s read fails", async (source) => {
    const query = source === "opportunities" ? fundingOpportunitiesOrderMock : fundingAwardsOrderMock;
    query.mockResolvedValue({ data: null, count: null, error: { message: "read denied" } });
    await renderPage({ tab: "awards" });
    expect(screen.getByRole("status")).toHaveTextContent("Complete grant funding details are unavailable. Totals remain unassessed.");
    expect(screen.queryByText("Awarded or award linked", { selector: "dt" })).toBeNull();
    expect(document.getElementById("grants-awards-reimbursement")).toBeNull();
  });

  it("offers the way back when the filters match no opportunity", async () => {
    await renderPage({ status: "archived" });
    expect(screen.getByText("No matching opportunities")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show all opportunities" })).toHaveAttribute("href", expect.stringMatching(/^\/grants(?!.*archived)/));
  });

  it.each([[null, "null"], [0, "0"], [25000, "25000"]])(
    "hands the funding need form a local match of %s without inventing a zero", async (saved, expected) => {
      projectFundingProfilesEqMock.mockResolvedValue({
        data: [{ project_id: "project-1", funding_need_amount: null, local_match_need_amount: saved, notes: null }], error: null,
      });
      await renderPage({ tab: "gaps", focusProjectId: "project-1" });
      expect(screen.getByTestId("project-funding-profile-editor")).toHaveAttribute("data-match", expected);
    }
  );

  it("keeps recorded awards distinct from unavailable project summaries", async () => {
    seedComposerStackAward();
    projectsOrderMock.mockResolvedValue({ data: null, error: { message: "read denied" } });
    await renderPage({ tab: "awards" });
    const register = document.getElementById("grants-awards-reimbursement")!;
    expect(within(register).getByText("Projects unavailable")).toBeInTheDocument();
    expect(within(register).getByText("Project award summaries unavailable")).toBeInTheDocument();
    expect(within(register).queryByText("No recorded awards yet")).toBeNull();
    const figure = screen.getByText("Awarded or award linked", { selector: "dt" }).parentElement!;
    expect(within(figure).getByText("1 recorded award")).toBeInTheDocument();
  });

  it("shows dedicated ceiling explanations without exposing general notes in the grants register", async () => {
    invoiceRecordsOrderMock.mockResolvedValue({ data: [{ request_receipts: [], id: "ceiling-request", project_id: "project-1", funding_award_id: "award-1", invoice_number: "CEILING-1", status: "submitted", due_date: "2020-01-01", amount: 100, retention_percent: 0, retention_amount: 0, net_amount: 100, notes: "Prior grants note", over_ceiling_note: "Dedicated grants basis" }], error: null });
    await renderPage({ tab: "awards" });
    expect(screen.queryByText("Prior grants note")).not.toBeInTheDocument();
    expect(invoiceRecordsSelectMock).toHaveBeenCalled();
    expect(screen.getByText("Over-ceiling explanation:").parentElement).toHaveTextContent("Dedicated grants basis");
    for (const [columns] of invoiceRecordsSelectMock.mock.calls) {
      expect(columns.split(", ")).toContain("over_ceiling_note");
      expect(columns.split(", ")).not.toContain("notes");
    }
  });

  it("fills all five follow-ups with active records before applying the queue limit", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T12:00:00.000Z"));
    try {
      seedComposerStackAward();
      const rows = ["paid", "rejected", "paid", "rejected", "paid", "draft", "internal_review", "submitted", "approved_for_payment", "submitted", "draft"].map((status, index) => ({
        request_receipts: [], id: `follow-up-${index}`, project_id: "project-1", funding_award_id: index < 5 ? null : "award-1",
        invoice_number: `FOLLOW-${index}`, status, amount: index < 5 ? 90000 : index === 10 ? 50 : (index - 4) * 100,
        due_date: index === 9 ? "2020-01-01" : null, retention_percent: 0, retention_amount: 0,
      }));
      invoiceRecordsOrderMock.mockResolvedValue({ data: rows, error: null });
      await renderPage({ tab: "awards" });
      const queue = screen.getByRole("heading", { name: "Reimbursement follow-up" }).closest("article");
      if (!queue) throw new Error("Missing grants follow-up queue");
      expect(within(queue).getByText("5 follow-ups shown")).toBeInTheDocument();
      const shownRows = Array.from(queue.querySelectorAll<HTMLElement>('[id^="invoice-record-follow-up-"]'));
      // The overdue $500 request leads, then $400/$300/$200 in flight, then the $100 draft.
      // The sixth active record is a $50 draft. It counts below but falls outside the five shown.
      expect(shownRows.map((row) => row.id)).toEqual([9, 8, 7, 6, 5].map((index) => `invoice-record-follow-up-${index}`));
      for (const [position, invoiceNumber, status, amount] of [
        [0, "FOLLOW-9", "Submitted", "$500.00"],
        [1, "FOLLOW-8", "Approved For Payment", "$400.00"],
        [2, "FOLLOW-7", "Submitted", "$300.00"],
        [3, "FOLLOW-6", "Internal Review", "$200.00"],
        [4, "FOLLOW-5", "Draft", "$100.00"],
      ] as const) {
        const row = shownRows[position];
        expect(within(row).getByRole("heading", { name: invoiceNumber })).toBeInTheDocument();
        expect(within(row).getByText(status)).toBeInTheDocument();
        expect(within(row).getByText(amount)).toBeInTheDocument();
        expect(row).toHaveTextContent("Award Safety corridor construction award");
        expect(row).toHaveTextContent("Project Main Street Safety");
        expect(within(row).getByRole("link", { name: "Open billing triage" })).toHaveAttribute(
          "href",
          `/invoicing?workspaceId=workspace-1&linkage=linked${position === 0 ? "&overdue=overdue" : ""}&projectId=project-1&focusInvoiceId=${row.id.slice("invoice-record-".length)}#${row.id}`
        );
      }
      expect(within(shownRows[0]).getByText("Overdue")).toBeInTheDocument();
      for (const row of shownRows.slice(1)) expect(within(row).queryByText("Overdue")).toBeNull();
      // Counts describe the full six linked records, including the unshown draft.
      for (const [label, count] of [["Award-linked invoices", "6"], ["Overdue", "1"], ["Drafting", "2"], ["Awaiting review or payment", "4"], ["Possible award links", "0"]] as const) {
        const card = within(queue).getByText(label, { selector: ".module-summary-label" }).parentElement;
        expect(card?.querySelector(".module-summary-value")).toHaveTextContent(new RegExp(`^${count}$`));
      }
      expect(invoiceStatusAdvanceMock).toHaveBeenCalledWith(expect.objectContaining({
        invoiceId: "follow-up-9", workspaceId: "workspace-1", currentStatus: "submitted", canWrite: true,
      }));
      expect(invoiceStatusAdvanceMock).toHaveBeenCalledWith(expect.objectContaining({
        invoiceId: "follow-up-6", viewerId: "user-1", currentStatus: "internal_review",
      }));
      expect(invoiceRecordsEqMock.mock.calls).toEqual([["workspace_id", "workspace-1"]]);
      const columns = invoiceRecordsSelectMock.mock.calls[0][0].split(", ");
      expect(columns).toContain("updated_at");
      for (const column of ["id", "project_id", "funding_award_id", "invoice_number", "status", "due_date", "amount", "net_amount", "retention_amount", "retention_percent"]) expect(columns).toContain(column);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["denied", "saved", "empty"] as const)("handles the %s narrative read on the focused opportunity", async (state) => {
    const draft = { id: "draft-1", opportunity_id: "opp-1", draft_markdown: "Retained corridor draft",
      model: null, source: "human", created_at: "2026-04-12T00:00:00Z" };
    draftResult.mockResolvedValueOnce(state === "denied" ? { data: null, error: { message: "draft read interrupted" } }
      : { data: state === "saved" ? draft : null, error: null });
    await renderPage({ focusOpportunityId: "opp-1" });
    expect(draftResult).toHaveBeenCalledTimes(1);
    expect(draftProjection.mock.calls[0][0].split(",").map((field: string) => field.trim()).sort()).toEqual(
      ["id", "opportunity_id", "draft_markdown", "model", "source", "created_at", "grounding_json", "grounded_sentence_count", "total_sentence_count"].sort()
    );
    expect(draftScope).toHaveBeenCalledWith("workspace_id", "workspace-1");
    expect(draftScope).toHaveBeenCalledWith("opportunity_id", "opp-1");
    expect(draftOrder.mock.calls).toEqual([["created_at", { ascending: false }], ["id", { ascending: false }]]);
    expect(draftLimit).toHaveBeenCalledWith(1);
    const card = document.querySelector("#funding-opportunity-opp-1");
    expect(card).not.toBeNull();
    if (state === "denied") {
      expect(screen.getByText(/could not read the saved grant narrative/i)).toBeInTheDocument();
      expect(card?.textContent).toContain("Reload this opportunity before starting another draft");
      expect(card?.textContent).not.toMatch(/No stored draft|Draft narrative|Regenerate draft/);
      expect(screen.queryByTestId("narrative-draft-panel")).toBeNull();
    } else {
      expect(await within(screen.getByTestId("narrative-draft-panel")).findByText(
        state === "saved" ? /Retained corridor draft/ : /No stored draft yet/
      )).toBeInTheDocument();
      expect(screen.queryByText(/could not read the saved grant narrative/i)).toBeNull();
    }
  });

  it("never reads a narrative for an opportunity outside the workspace list", async () => {
    // A real out-of-scope lookup could return an empty result. Refuse the query itself.
    draftResult.mockResolvedValue({ data: null, error: null });
    await renderPage({ focusOpportunityId: "different-workspace" });
    expect(fromMock).not.toHaveBeenCalledWith("funding_opportunity_narrative_drafts");
    expect(screen.queryByTestId("narrative-draft-panel")).toBeNull();
  });

  it.each([
    ["opportunity", { focusOpportunityId: "elsewhere" }, fundingOpportunitiesEqMock],
    ["invoice", { focusInvoiceId: "elsewhere" }, invoiceRecordsEqMock],
  ])("says a linked %s is not in this workspace, and offers the switch only to a member of the other one", async (noun, link, eq) => {
    const sentence = `The linked ${noun} is not in this workspace.`;
    linkedRecordReadMock.mockResolvedValue({ data: { id: "elsewhere", workspace_id: "workspace-2" }, error: null });
    loadWorkspaceContextMock.mockResolvedValue({ options: [{ id: "workspace-1", name: "City" }, { id: "workspace-2", name: "Regional council" }] });
    await renderPage(link);
    expect(eq).toHaveBeenCalledWith("id", "elsewhere");
    expect(screen.getByText(sentence)).toContainElement(screen.getByRole("button", { name: "Open Regional council" }));
    cleanup();

    // Deleted, or in a workspace the reader does not belong to: row security answers no row.
    linkedRecordReadMock.mockResolvedValue({ data: null, error: null });
    await renderPage(link);
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Regional council" })).toBeNull();
  });

  it("says nothing about a linked opportunity that is in the list", async () => {
    linkedRecordReadMock.mockClear();
    await renderPage({ focusOpportunityId: "opp-1" });
    expect(screen.queryByText(/is not in this workspace/)).toBeNull();
    expect(linkedRecordReadMock).not.toHaveBeenCalled();
  });

  it("surfaces project-specific modeling evidence on funding opportunity cards", async () => {
    await renderPage();
    const packetRead = packetProjectionMock.mock.calls[0][1];
    expect(packetRead.entries.find((entry: { reportId: string }) => entry.reportId === "report-1")?.freshness.label).toBe("Packet current");

    const renderedDecisionControlProps = fundingOpportunityDecisionControlsMock.mock.calls.map(
      ([props]) => props
    );

    expect(
      screen.getByText(/Grant modeling evidence/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Among opportunities with the same timing and decision, those with stronger modeling support are listed first/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText("Project modeling evidence").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Mobility Grant Packet has current comparisons and shows how the indicators changed/i).length
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("Modeling-backed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Appears decision-ready").length).toBeGreaterThan(0);
    expect(screen.getAllByText("1 ready comparison").length).toBeGreaterThan(0);
    expect(screen.getByText("3 indicator deltas")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Open supporting packet/i })[0]).toHaveAttribute(
      "href",
      "/reports/report-1#packet-release-review"
    );
    expect(fundingOpportunityDecisionControlsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        modelingSupport: expect.objectContaining({
          title: "Mobility Grant Packet",
          summary: expect.stringContaining("planning support only, not proof of award likelihood"),
          readinessNoteSuggestion: expect.stringContaining("advance this opportunity to pursue now"),
          decisionRationaleSuggestion: expect.stringContaining("appears decision-ready"),
          recommendedNextActionTitle: "Advance to pursue now",
          recommendedDecisionState: "pursue",
        }),
      })
    );
    expect(renderedDecisionControlProps).toContainEqual(
      expect.objectContaining({
        opportunityId: "opp-4",
        modelingSupport: expect.objectContaining({
          title: "Broadway Bridge modeling support",
          recommendedNextActionTitle: "Keep monitoring or add support first",
          recommendedDecisionState: "monitor",
          recommendedNextActionSummary: expect.stringContaining(
            "No linked report with modeling results is visible"
          ),
        }),
      })
    );
  });

  it.each(["first page", "later page", "empty embed", "unreadable metadata"])(
    "keeps grant support unassessed after a %s rather than recommending new evidence", async (scenario) => {
      let pages = 0;
      packetEvidencePatch.mockImplementationOnce((db): Record<string, string> | void => {
        expect(db.report_artifacts.some((row) => row.report_id === "report-1")).toBe(true);
        if (scenario === "empty embed") {
          db.report_artifacts = db.report_artifacts.filter((row) => row.report_id !== "report-1");
        } else if (scenario === "unreadable metadata") {
          db.report_artifacts[0].metadata_json = null;
        } else {
          if (scenario === "later page") {
            for (let index = 0; index < 105; index++) {
              db.reports.push({ ...db.reports[0], id: `later-${index}`, updated_at: "2025-01-01T00:00:00Z" });
            }
          }
          return {
            get reports() {
              pages++;
              return scenario === "first page" || pages > 1 ? "report read interrupted" : "";
            },
          };
        }
      });
      await renderPage({ tab: "gaps" });
      const failedRead = scenario.endsWith("page");
      if (failedRead) {
        expect(pages).toBe(scenario === "first page" ? 1 : 2);
        expect(packetProjectionMock.mock.calls[0][1]).toMatchObject({ entries: [], reportsUnavailable: true });
        expect(screen.getByText(/could not read report packets/i)).toBeInTheDocument();
        expect(screen.queryByText(/no comparison saved yet/i)).toBeNull();
        expect(screen.queryByText(/Every linked project has a saved comparison/i)).toBeNull();
      } else {
        expect(screen.getAllByText("Modeling-backed").length).toBeGreaterThan(0);
        expect(screen.getByText("Modeling evidence unassessed: 1")).toBeInTheDocument();
      }
      const opportunity = document.querySelector("#funding-opportunity-opp-1");
      expect(opportunity?.textContent).toContain("Retry the report check");
      expect(opportunity?.textContent).not.toMatch(/No modeling packet linked|No modeling packet with comparisons|Appears decision-ready/);
      const decision = fundingOpportunityDecisionControlsMock.mock.calls.find(([props]) => props.opportunityId === "opp-1")?.[0].modelingSupport;
      expect(decision).toMatchObject({ recommendedDecisionState: "monitor", recommendedNextActionTitle: "Retry the report check" });
      expect(JSON.stringify(decision)).not.toMatch(/no visible|add support|add evidence|advance to pursue/i);
      expect(screen.getAllByRole("link", { name: "Review linked opportunity" }).length).toBeGreaterThan(0);
    }
  );

  it("reports missing evidence after a complete empty read", async () => {
    packetEvidencePatch.mockImplementationOnce((db) => { db.reports = []; db.report_artifacts = []; });
    await renderPage();
    expect(packetProjectionMock.mock.calls[0][1]).toMatchObject({ entries: [], reportsUnavailable: false });
    expect(screen.getByText(/no comparison saved yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/Retry the report check/)).toBeNull();
    expect(fundingOpportunityDecisionControlsMock).toHaveBeenCalledWith(expect.objectContaining({
      opportunityId: "opp-1", modelingSupport: expect.objectContaining({ recommendedNextActionTitle: "Keep monitoring or add support first" }),
    }));
  });

  it.each(["changed", "unavailable"])("keeps Grants handoff consistent with shared %s source standing", async (state) => {
    packetEvidencePatch.mockImplementationOnce((db) => {
      const projectId = db.reports[0].project_id;
      const source = db.projects.find((row) => row.id === projectId)!;
      if (state === "changed") source.place_country_code = "US";
      else db.projects = db.projects.filter((row) => row.id !== projectId);
    });
    await renderPage();
    expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"), expect.anything());
    expect(screen.getAllByText(state === "changed" ? "Refresh recommended" : "Modeling evidence unassessed").length).toBeGreaterThan(0);
    const opportunity = document.querySelector("#funding-opportunity-opp-1");
    expect(opportunity?.textContent).toContain(state === "changed" ? "Refresh recommended" : "Modeling evidence unassessed");
    expect(opportunity?.textContent).not.toContain("Appears decision-ready");
    expect(fundingOpportunityDecisionControlsMock).toHaveBeenCalledWith(expect.objectContaining({
      modelingSupport: expect.objectContaining({ title: "Mobility Grant Packet", recommendedDecisionState: "monitor" }),
    }));
  });

  it("passes the workspace's tracked opportunity titles into the program catalog section", async () => {
    await renderPage();

    const catalogSection = screen.getByTestId("grants-program-catalog-section");
    expect(catalogSection).toHaveAttribute("data-tracked-count", "4");
    const tracked = JSON.parse(catalogSection.getAttribute("data-tracked")!) as Array<{ id: string; title: string; project: { id: string } | null }>;
    const linked = tracked.find((opportunity) => opportunity.project)!;
    expect(linked).toMatchObject({ id: expect.any(String), title: expect.any(String), project: { id: expect.any(String), name: expect.any(String) } });
    expect(JSON.parse(catalogSection.getAttribute("data-projects")!).length).toBeGreaterThan(0);
  });

  it.each([["member", true], ["viewer", false]] as const)("offers a %s tracking and award links: %s", async (role, offered) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "OpenPlan QA" },
    });
    const opportunities = await fundingOpportunitiesOrderMock();
    const row = { ...opportunities.data[0], decision_state: "awarded", project_id: null, projects: null };
    fundingOpportunitiesOrderMock.mockResolvedValue({ data: [row], error: null });
    await renderPage({ tab: "awards", focusOpportunityId: row.id });

    expect(screen.getByTestId("grants-program-catalog-section")).toHaveAttribute("data-can-track", String(offered));
    expect(screen.getByTestId("grants-gov-live-section")).toHaveAttribute("data-can-track", String(offered));
    expect(screen.queryAllByText("Your role has read-only access.")).toHaveLength(offered ? 0 : 1);
    // The forms a read-only member could fill in and never save.
    for (const form of ["funding-opportunity-creator", "funding-opportunity-decision-controls"]) {
      expect(screen.queryAllByTestId(form).length > 0, form).toBe(offered);
    }
    const awardRow = document.getElementById(`award-opportunity-${row.id}`)!;
    expect(within(awardRow).queryAllByRole("link", { name: "Link a project to record this award", hidden: true })).toHaveLength(offered ? 1 : 0);
    // The row a link pointed at is marked the same way as every other list on this page.
    expect(awardRow).toHaveClass("ring-2");
    expect(within(awardRow).getByText("Selected")).toBeInTheDocument();
    // A read-only member gets no decision form at all (walk defect 240), so no award link inside one.
    const decision = fundingOpportunityDecisionControlsMock.mock.calls.at(-1)?.[0] as { awardHref: string | null } | undefined;
    expect(fundingOpportunityDecisionControlsMock.mock.calls.length > 0).toBe(offered);
    expect(Boolean(decision?.awardHref)).toBe(offered);
  });

  it.each([["member", true], ["viewer", false]] as const)("tells a %s the next steps, with links to act on them: %s", async (role, offered) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "OpenPlan QA" },
    });
    const step = (key: string, detail: string) => ({ key, moduleKey: "grants", title: key, detail, href: "/grants", targetProjectId: "project-1", targetOpportunityId: "opp-1", tone: "warning", priority: 1, badges: [] });
    const summary = await loadWorkspaceOperationsSummaryForWorkspaceMock();
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      ...summary,
      fullCommandQueue: [step("anchor-project-funding-needs", "Set a funding need."), step("record-awarded-funding", "Record the award.")],
    });
    await renderPage({ tab: "awards" });

    expect(screen.getByText("Set a funding need.")).toBeInTheDocument();
    expect(screen.getByText("Record the award.")).toBeInTheDocument();
    expect(screen.queryAllByRole("link", { name: "Open the next step" })).toHaveLength(offered ? 1 : 0);
    expect(screen.queryAllByRole("link", { name: "Record the award" })).toHaveLength(offered ? 1 : 0);
  });

  it.each([
    ["owner", true, true], ["admin", false, true],
    ["member", true, false], ["member", false, false],
    ["viewer", true, false], ["viewer", false, false],
  ] as const)("checks invoice access for a %s when reimbursement leads=%s", async (role, first, canInvoice) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "OpenPlan QA" },
    });
    seedComposerStackAward();
    const invoice = { key: "start-project-reimbursement-packets", moduleKey: "grants", detail: "Prepare a reimbursement.",
      href: "/grants", targetProjectId: "project-1", tone: "warning", badges: [] };
    const grant = { ...invoice, key: "anchor-project-funding-needs", detail: "Set a funding need." };
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      ...await loadWorkspaceOperationsSummaryForWorkspaceMock(),
      fullCommandQueue: first ? [invoice] : [grant, invoice],
    });
    await renderPage({ tab: "awards" });
    expect(screen.getByText(invoice.detail)).toBeInTheDocument();
    const link = screen.queryByRole("link", { name: first ? "Open the next step" : "Open reimbursements" });
    if (canInvoice) expect(link).toHaveAttribute("href", expect.stringContaining("#grants-reimbursement-composer"));
    else expect(link).toBeNull();
    if (!first) expect(Boolean(screen.queryByRole("link", { name: "Open the next step" }))).toBe(role !== "viewer");
  });

  it.each([["member", 1], ["viewer", 0]] as const)("offers a %s the funding need form: %s", async (role, forms) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "OpenPlan QA" },
    });
    await renderPage({ tab: "gaps" });
    expect(screen.queryAllByTestId("project-funding-profile-editor")).toHaveLength(forms);
    expect(screen.getByTestId("grants-bca-screening-section")).toBeInTheDocument();
  });

  // The funding need leaves out local match, so screening it as the cost would raise the ratio.
  it("gives the benefit-cost screen the estimated cost in dollars, never the funding need", async () => {
    projectsOrderMock.mockResolvedValue({
      data: [
        { id: "project-1", name: "Main Street Safety", estimated_cost_amount: "1840000.00", estimated_cost_currency: "USD", estimated_cost_basis_year: 2025 },
        { id: "project-2", name: "River Trail", estimated_cost_amount: "900000.00", estimated_cost_currency: "CAD", estimated_cost_basis_year: null },
        { id: "project-3", name: "Clean Fleet", estimated_cost_amount: null, estimated_cost_currency: null, estimated_cost_basis_year: null },
      ],
      error: null,
    });
    projectFundingProfilesEqMock.mockResolvedValue({
      data: ["project-1", "project-2", "project-3"].map((project_id) => ({ project_id, funding_need_amount: 1472000, local_match_need_amount: 368000, notes: null })),
      error: null,
    });
    await renderPage({ tab: "gaps" });
    expect(projectsSelectMock).toHaveBeenCalledWith(expect.stringContaining("estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year"));
    expect(JSON.parse(screen.getByTestId("grants-bca-screening-section").getAttribute("data-costs")!)).toEqual([["1840000.00", 2025], [null, null], [null, null]]);
  });

  // The form posts to a route that refuses a viewer, who used to fill it in first.
  // Links to the form come from the dashboard, the assistant and a plan, which
  // do not know the role, so the place they point to is there for everyone.
  it.each([["member", 1], ["viewer", 0], ["a role that cannot be read", 0]] as const)(
    "offers %s the new opportunity form: %s",
    async (role, shown) => {
      loadCurrentWorkspaceMembershipMock.mockResolvedValue({
        membership: { workspace_id: "workspace-1", role },
        workspace: { id: "workspace-1", name: "OpenPlan QA" },
      });
      await renderPage({ tab: "gaps" });
      expect(document.getElementById("grants-gap-resolution-lane")).not.toBeNull();
      const landing = document.getElementById("grants-opportunity-creator")!;
      expect(landing).not.toBeNull();
      expect(within(landing).queryAllByTestId("funding-opportunity-creator")).toHaveLength(shown);
      // The other form is the opportunities list's own.
      expect(screen.queryAllByTestId("funding-opportunity-creator")).toHaveLength(shown * 2);
      const refusal = "Your role cannot add funding opportunities.";
      if (shown) expect(landing).not.toHaveTextContent(refusal);
      else expect(landing).toHaveTextContent(refusal);
    }
  );

  // POST /api/funding-awards needs programs.write. The award form rendered for every role.
  it.each([["member", 1], ["viewer", 0], ["a role that cannot be read", 0]] as const)(
    "offers %s the award form: %s",
    async (role, shown) => {
      loadCurrentWorkspaceMembershipMock.mockResolvedValue({
        membership: { workspace_id: "workspace-1", role },
        workspace: { id: "workspace-1", name: "OpenPlan QA" },
      });
      const opportunities = await fundingOpportunitiesOrderMock();
      fundingOpportunitiesOrderMock.mockResolvedValue({ data: [{ ...opportunities.data[0], decision_state: "awarded" }], error: null });
      await renderPage({ tab: "awards" });
      const lane = document.getElementById("grants-award-conversion-lane")!;
      expect(within(lane).queryAllByTestId("project-funding-award-creator")).toHaveLength(shown);
      const landing = lane.querySelector("#grants-award-conversion-composer")!;
      expect(landing).not.toBeNull();
      const refusal = "Your role cannot record awards.";
      if (shown) expect(landing).not.toHaveTextContent(refusal);
      else expect(landing).toHaveTextContent(refusal);
    }
  );

  it("ranks unreadable evidence between changed sources and thin comparisons in the rendered queue", async () => {
    packetEvidencePatch.mockImplementationOnce((db) => {
      db.report_artifacts.find((row) => row.report_id === "report-1")!.metadata_json = null;
    });
    await renderPage();
    expect(packetProjectionMock).toHaveBeenCalledWith(
      expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"), expect.anything()
    );
    const titles = Array.from(document.querySelectorAll('[id^="funding-opportunity-"] .module-record-title'))
      .map((node) => node.textContent);
    expect(titles).toEqual(["ATP 2027", "SS4A 2027", "CMAQ 2027", "RAISE 2027"]);
    expect(document.querySelector("#funding-opportunity-opp-1")?.textContent).toContain("Retry the report check");
  });

  it("orders similarly staged opportunities by modeling readiness before recency", async () => {
    await renderPage();

    const renderedOpportunityTitles = Array.from(
      document.querySelectorAll('[id^="funding-opportunity-"] .module-record-title')
    ).map((node) => node.textContent);

    expect(renderedOpportunityTitles).toEqual([
      "SS4A 2027",
      "ATP 2027",
      "CMAQ 2027",
      "RAISE 2027",
    ]);
  });

  it.each([
    ["America/Los_Angeles", "workspace_setting"],
    ["Asia/Tokyo", "workspace_setting"],
    [null, "utc_fallback"],
  ])("passes the resolved workspace calendar %s through both Grants callers", async (timeZone, source) => {
    await seedCalendarCallers();
    workspacesMaybeSingleMock.mockResolvedValue({ data: { time_zone: timeZone, home_country_code: "US" }, error: null });
    invoiceRecordsOrderMock.mockResolvedValue({ data: [{
      request_receipts: [], id: "calendar-invoice", project_id: "project-1", funding_award_id: "award-1", invoice_number: "Calendar invoice",
      status: "approved_for_payment", due_date: null, amount: 100, retention_percent: 0, retention_amount: 0, net_amount: 100,
    }], error: null });
    await renderPage({ tab: "awards" });
    const expected = { timeZone: timeZone ?? "UTC", source };
    expect(invoiceRecordComposerMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceCalendar: expected }));
    expect(invoiceStatusAdvanceMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceCalendar: expected }));
    expect(workspacesSelectMock).toHaveBeenCalledWith("time_zone, home_country_code");
    expect(workspacesEqMock).toHaveBeenCalledWith("id", "workspace-1");
  });

  it("gives the grants.gov list the workspace calendar for its fetch time", async () => {
    workspacesMaybeSingleMock.mockResolvedValue({ data: { time_zone: "Asia/Tokyo", home_country_code: "US" }, error: null });
    await renderPage({ tab: "opportunities" });
    expect(screen.getByTestId("grants-gov-live-section")).toHaveAttribute("data-calendar", JSON.stringify({ timeZone: "Asia/Tokyo", source: "workspace_setting" }));
  });

  it.each(["error", "missing", "invalid"])("passes an unavailable %s calendar to both Grants callers", async (kind) => {
    await seedCalendarCallers();
    workspacesMaybeSingleMock.mockResolvedValue(kind === "error"
      ? { data: null, error: { message: "Private calendar failure" } }
      : { data: kind === "invalid" ? { time_zone: "Invalid/Unknown", home_country_code: "US" } : null, error: null });
    invoiceRecordsOrderMock.mockResolvedValue({ data: [{
      request_receipts: [], id: "calendar-invoice", project_id: "project-1", funding_award_id: "award-1", invoice_number: "Calendar invoice",
      status: "approved_for_payment", due_date: null, amount: 100, retention_percent: 0, retention_amount: 0, net_amount: 100,
    }], error: null });
    await renderPage({ tab: "awards" });
    expect(invoiceRecordComposerMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceCalendar: null }));
    expect(invoiceStatusAdvanceMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceCalendar: null }));
    expect(screen.queryByText("Private calendar failure")).toBeNull();
  });

  it("threads the workspace-resolved reimbursement profile into the composer, disclosing the interim default", async () => {
    // The /grants reimbursement composer must offer the same posture select as
    // /invoicing: the binding is resolved server-side from the workspace's own
    // home geography and handed to the composer, never assumed client-side.
    seedComposerStackAward();

    const expectedResolution = resolveReimbursementProfile({ workspaceJurisdiction: null });
    if (expectedResolution.kind !== "resolved") {
      throw new Error("expected the built-in registry to resolve an interim-default binding");
    }

    await renderPage();

    expect(screen.getByTestId("invoice-record-composer")).toBeInTheDocument();
    expect(invoiceRecordComposerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reimbursementProfile: expect.objectContaining({
          profileId: expectedResolution.binding.profileId,
          selection: "interim_unconfigured_default",
          postureOptions: expectedResolution.binding.postureOptions,
        }),
      })
    );
    // A posture vocabulary nobody chose is disclosed, never presented as chosen.
    expect(
      screen.getByText(`OpenPlan does not know where this workspace works, so stages follow ${expectedResolution.binding.profileName}.`)
    ).toBeInTheDocument();
  });

  it("offers award close-out to an admin, a role awards.close allows", async () => {
    // The page must hand the section the same action the close-out route
    // checks (awards.close: owner and admin). This goes red if the page stops
    // passing the permission it computes.
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "admin" },
      workspace: { id: "workspace-1", name: "OpenPlan QA" },
    });
    seedComposerStackAward();

    // Award close-out is on the Awards tab since October 10, 2026.
    await renderPage({ tab: "awards" });

    expect(screen.getByRole("button", { name: "Close out award" })).toBeInTheDocument();
  });

  it.each(["member", "viewer"])(
    "withholds award close-out from a %s and says who may close one",
    async (role) => {
      // The lead's November 17, 2026 decision: only an owner or admin closes,
      // reconciles or reopens an award. A member holds programs.write, so a
      // gate on that action would still offer the button the route refuses.
      loadCurrentWorkspaceMembershipMock.mockResolvedValue({
        membership: { workspace_id: "workspace-1", role },
        workspace: { id: "workspace-1", name: "OpenPlan QA" },
      });
      seedComposerStackAward();

      await renderPage({ tab: "awards" });

      expect(screen.queryByRole("button", { name: "Close out award" })).toBeNull();
      expect(
        screen.getByText("Only an owner or admin can close out, reconcile or reopen an award.")
      ).toBeInTheDocument();
    }
  );

  it("uses the recorded obligation date to distinguish awards with the same deadline", async () => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    const due = "2026-03-31T17:00:00.000Z";
    fundingAwardsOrderMock.mockResolvedValue({
      data: [
        { ...award, title: "Already obligated", obligation_due_at: due, obligated_on: "2026-03-01" },
        { ...award, id: "still-due", title: "Still due", obligation_due_at: due, obligated_on: null },
      ],
      error: null,
    });
    await renderPage({ tab: "awards" });
    expect(fundingAwardsSelectMock.mock.calls[0][0].split(/,\s*/)).toContain("obligated_on");
    expect(screen.getByText(/^Next obligation Still due/)).toBeInTheDocument();
    expect(screen.queryByText(/^Next obligation Already obligated/)).toBeNull();
  });

  it("names the open award, not one closed before its obligation date", async () => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    fundingAwardsOrderMock.mockResolvedValue({
      data: [
        { ...award, title: "Award A", obligation_due_at: "2027-01-03T17:00:00Z", spending_status: "fully_spent", closure_basis: "recorded_on_import", closed_at: "2026-12-20T17:00:00Z" },
        { ...award, id: "award-b", title: "Award B", obligation_due_at: "2027-01-07T17:00:00Z", spending_status: "active" },
      ],
      error: null,
    });
    await renderPage({ tab: "awards" });
    expect(screen.getByText(/^Next obligation Award B/)).toBeInTheDocument();
    expect(screen.queryByText(/^Next obligation Award A/)).toBeNull();
  });

  it("shows the award status beside its independently checked contribution gap", async () => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    fundingAwardsOrderMock.mockResolvedValue({ data: [{ ...award, match_posture: "secured", match_amount: 50000 }], error: null });
    await renderPage({ tab: "awards" });
    expect(document.body).toHaveTextContent("Award match status Secured");
    expect(document.body).toHaveTextContent("Confirmed contributions $0.");
    expect(document.body).toHaveTextContent("Review the difference");
    expect(fundingAwardsSelectMock.mock.calls[0][0].split(/,\s*/)).toEqual(expect.arrayContaining(["match_posture", "match_amount", "id"]));
    expect(contributions.select).toHaveBeenCalledWith(expect.stringContaining("amount::text, received_amount::text"), { count: "exact" });
    expect(contributions.eq).toHaveBeenCalledWith("funding_awards.project_id", "project-1");
    expect(contributions.eq).toHaveBeenCalledWith("workspace_id", "workspace-1");
    expect(projectFundingProfilesSelectMock).toHaveBeenCalledWith(expect.stringContaining("local_match_need_amount"), { count: "exact" });
  });

  it.each([
    { data: null, count: null, error: null },
    { data: [90000, 50000].map(local_match_need_amount => ({ project_id: "project-1", local_match_need_amount })), count: 2, error: null },
  ])("keeps the award gap with missing or conflicting profiles %j", async response => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    fundingAwardsOrderMock.mockResolvedValue({ data: [{ ...award, match_posture: "secured", match_amount: 50000 }], error: null });
    projectFundingProfilesEqMock.mockResolvedValue(response);
    await renderPage({ tab: "awards" });
    expect(document.body).toHaveTextContent("Project match target unavailable");
    expect(document.body).toHaveTextContent("Award shortfall $50,000.");
  });

  it("keeps a failed target and failed contributions separate from a blank or empty register", async () => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    fundingAwardsOrderMock.mockResolvedValue({ data: [{ ...award, match_posture: "secured", match_amount: 50000 }], error: null });
    contributions.range.mockResolvedValueOnce({ data: null, error: { message: "denied" } });
    projectFundingProfilesEqMock.mockResolvedValue({ data: null, error: { message: "denied" } });
    await renderPage({ tab: "awards" });
    expect(document.body).toHaveTextContent("Project match target unavailable. Required by awards $50,000. Contributions unverified.");
    expect(document.body).toHaveTextContent("Award match status Secured");
    expect(document.body).not.toHaveTextContent("Review the difference");
  });

  it("does not total a blank match as a confirmed zero", async () => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    const revision = "11111111-1111-4111-8111-111111111111";
    fundingAwardsOrderMock.mockResolvedValue({
      data: [
        { ...award, title: "Blank match", match_posture: "partial" },
        { ...award, id: "award-terms", title: "Zero match in its terms", match_posture: "partial", currency_code: "USD",
          current_handoff_revision_id: revision, latest_handoff_revision_id: revision, current_terms: { state: "source_confirmed" } },
      ],
      error: null,
    });
    await renderPage({ tab: "awards" });
    expect(fundingAwardsSelectMock.mock.calls[0][0].split(/,\s*/)).toContain("match_posture");
    const card = screen.getByText("Required match", { selector: "p.module-summary-label" }).parentElement!;
    expect(document.body).toHaveTextContent("1 award left out of match: zero or not entered.");
    expect(card).toHaveTextContent("$0.00");
  });

  it("shows completion when an obligated award has no due date", async () => {
    seedComposerStackAward();
    const [award] = (await fundingAwardsOrderMock()).data;
    fundingAwardsOrderMock.mockResolvedValue({
      data: [{ ...award, obligation_due_at: null, obligated_on: "2026-03-31" }],
      error: null,
    });
    await renderPage({ tab: "awards" });
    expect(screen.getByText("Obligated on Mar 31, 2026")).toBeInTheDocument();
    expect(screen.queryByText(/^Next obligation /)).toBeNull();
  });

  it("asks the database how each closed award was closed, and repeats the answer verbatim", async () => {
    // The regression this pins: the closure-provenance columns
    // (20260729000001) existed, the API wrote them, and the close-out control
    // knew how to render them — but this page's select never asked for them, so
    // its honest "Closure basis not loaded" was what every planner saw about
    // every closed award, permanently. Nothing type-checks a select string, so
    // the omission failed nowhere.
    seedClosedAward({
      closure_basis: "recorded_on_import",
      closed_at: "2026-05-01T18:00:00.000Z",
      closure_note: "Closed in the agency ledger years before this workspace existed.",
    });

    await renderPage();

    const [awardColumns] = fundingAwardsSelectMock.mock.calls[0];
    for (const column of ["closure_basis", "closed_at", "closure_note", "closure_released_amount", "reopened_at"]) {
      expect(awardColumns, `the funding_awards select must name ${column}`).toContain(column);
    }

    expect(screen.getByText("Recorded as already closed")).toBeInTheDocument();
    expect(screen.getByText(/No invoice coverage was checked/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Closed in the agency ledger years before this workspace existed\./i)
    ).toBeInTheDocument();
    // An assertion never gets to wear the finding's words.
    expect(screen.queryByText("Closed out on invoice coverage")).toBeNull();
    expect(screen.queryByText(/Paid invoices covered the full awarded amount/i)).toBeNull();
  });

  it("keeps the award lane when the closure columns are not deployed yet, and says the basis is unknown", async () => {
    // This read used to drop its error, so a schema that rejected the select
    // left every award lane on the page reading "none" — an absence rendered as
    // a fact. A deployment behind the migration now gets its awards back from
    // the legacy column list, with the basis reported as not loaded rather than
    // assumed.
    fundingAwardsOrderMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'column funding_awards.closure_basis does not exist' },
    });
    seedClosedAward({});

    await renderPage();

    expect(fundingAwardsSelectMock).toHaveBeenCalledTimes(2);
    const [retryColumns] = fundingAwardsSelectMock.mock.calls[1];
    expect(retryColumns).not.toContain("closure_basis");
    expect(retryColumns).not.toContain("closure_released_amount");
    expect(retryColumns).not.toContain("obligated_on");
    expect(screen.getByText("Obligation dates unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Next obligation date not recorded")).toBeNull();

    expect(screen.getByText("Safety corridor construction award")).toBeInTheDocument();
    expect(screen.getByText("Closure basis not loaded")).toBeInTheDocument();
    expect(screen.queryByText("Closed out on invoice coverage")).toBeNull();
  });

  it("resolves a jurisdiction-matched profile for the composer from the workspace's own home geography", async () => {
    seedComposerStackAward();
    workspacesMaybeSingleMock.mockResolvedValue({
      data: {
        home_geography_source: "tigerweb",
        home_geography_kind: "county",
        home_geography_ref: "06057",
        home_country_code: "US",
        home_subdivision_code: "CA",
      },
      error: null,
    });

    const expectedResolution = resolveReimbursementProfile({
      workspaceJurisdiction: { country: "US", subdivision: "CA" },
    });
    if (expectedResolution.kind !== "resolved") {
      throw new Error("expected the built-in registry to resolve a jurisdiction-matched binding");
    }

    await renderPage();

    expect(invoiceRecordComposerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        reimbursementProfile: expect.objectContaining({
          profileId: expectedResolution.binding.profileId,
          selection: "jurisdiction_matched",
        }),
      })
    );
    // A profile the workspace's own geography selected is not an interim
    // default, so no interim-default disclosure appears.
    expect(screen.queryByText(/so stages follow/)).toBeNull();
  });

  /**
   * GRANTS IS THE MONEY SURFACE. Every lane here counts, totals or ranks
   * something an agency is pursuing or has won, and six of the page's reads used
   * to arrive as a bare `{ data }` — so a revoked grant or a changed policy
   * became an empty array and the page reported it as a finding. "0 awards" is a
   * sentence about an agency's funding; a query that failed cannot say it.
   *
   * The two money reads retry when a COLUMN is pending on an older deployment —
   * a classified failure with a truer thing to say. Everything the classifier
   * does not own must be collected, which is what these assert.
   */
  it("discloses a failed project read instead of reporting an empty portfolio", async () => {
    projectsOrderMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table projects" },
    });

    await renderPage();

    expect(screen.getByText(/could not read this workspace's projects/i)).toBeInTheDocument();
    expect(screen.getByText(/would not mean the records are absent/i)).toBeInTheDocument();
  });

  it("discloses a failed award read, which the pending-column retry does not own", async () => {
    fundingAwardsOrderMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table funding_awards" },
    });

    await renderPage();

    expect(screen.getByText(/could not read this workspace's funding awards/i)).toBeInTheDocument();
  });

  it.each(invalidHistories)("withholds grants totals for $problem history on the second invoice", async ({ fields: history }) => {
    seedComposerStackAward();
    invoiceRecordsOrderMock.mockResolvedValueOnce({ data: [
      { ...paidClaim, id: "legacy", invoice_number: "LEGACY", request_receipts: [] },
      { ...paidClaim, ...history },
    ], error: null });
    await renderPage({ tab: "awards" });
    expect(document.body).toHaveTextContent("Totals remain unassessed.");
    expect(document.getElementById("grants-awards-reimbursement")).toBeNull();
    expect(invoiceRecordsSelectMock).toHaveBeenCalledOnce();
  });

  it("shows a short payment in grants totals alongside a legacy payment", async () => {
    seedComposerStackAward();
    invoiceRecordsOrderMock.mockResolvedValueOnce({ data: [
      { ...paidClaim, id: "legacy", invoice_number: "LEGACY", request_receipts: [] },
      { ...paidClaim, request_receipts: [deposit] },
    ], error: null });
    await renderPage({ tab: "awards" });
    expect(invoiceRecordsSelectMock.mock.calls[0][0].split(", ")).toEqual(expect.arrayContaining([
      "request_receipts:request_receipt_history", "amount", "status", "retention_percent", "retention_amount",
    ]));
    expect(document.getElementById("grants-awards-reimbursement")).toHaveTextContent("$1,980.00 paid");
  });

  it.each(["unreadable invoices", "empty response", "duplicate awards", "failed retry", "truncated retry", "truncated opportunity retry"])(
    "withholds the money summary after %s", async (failure) => {
      if (failure === "duplicate awards") {
        const award = { id: "a", project_id: "project-1", awarded_amount: 200000, match_amount: 50000 };
        fundingAwardsOrderMock.mockResolvedValueOnce({ data: [award, award], count: 2, error: null });
      } else if (failure === "unreadable invoices" || failure === "empty response") {
        invoiceRecordsOrderMock.mockResolvedValueOnce({
          data: null, count: null, error: failure === "empty response" ? null : { message: "read denied" },
        });
      } else {
        const opportunities = failure === "truncated opportunity retry";
        const query = opportunities ? fundingOpportunitiesOrderMock : fundingAwardsOrderMock;
        query.mockResolvedValueOnce({ data: null, error: { message: opportunities
          ? "column funding_opportunities.pursuit_kind does not exist"
          : "column funding_awards.closure_released_amount does not exist" } });
        query.mockResolvedValueOnce(failure === "failed retry"
          ? { data: null, error: { message: "read denied" } }
          : { data: [], count: 2, error: null });
      }
      await renderPage({ tab: "awards" });
      expect(screen.getByRole("status")).toHaveTextContent("Totals remain unassessed.");
      expect(screen.queryByText("Uninvoiced")).toBeNull();
      expect(document.body.textContent).not.toContain("$0.00");
      if (failure === "unreadable invoices" || failure === "failed retry") {
        expect(screen.getByText(/This page could not read/i)).toBeInTheDocument();
      }
      if (failure.includes("retry")) {
        expect(failure.includes("opportunity") ? fundingOpportunitiesOrderMock : fundingAwardsOrderMock).toHaveBeenCalledTimes(2);
      }
    }
  );

  it("stays silent when every read succeeded", async () => {
    await renderPage();

    expect(screen.queryByText(/This page could not read/i)).toBeNull();
  });
  it("says the workspace's lead grant step once, not again inside its tab", async () => {
    // The lead command is also a decision command. Before October 10, 2026 it
    // printed in the header and again above the opportunity list.
    const lead = {
      key: "funding-windows-closing",
      moduleKey: "grants",
      moduleLabel: "Grants",
      title: "Advance near-term funding windows",
      detail: "One open funding opportunity closes within 14 days; this is the lead step.",
      href: "/grants#funding-opportunity-opp-1",
      tone: "warning",
      priority: 1,
      badges: [],
    };
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      counts: {
        projectFundingDecisionProjects: 0,
        projectFundingAwardRecordProjects: 0,
        projectFundingReimbursementStartProjects: 0,
        projectFundingReimbursementActiveProjects: 0,
        projectFundingGapProjects: 0,
        comparisonBackedReports: 0,
      },
      fullCommandQueue: [lead],
    });

    await renderPage();

    expect(screen.getAllByText(/this is the lead step/)).toHaveLength(1);
  });
  it.each([
    ["active", true], ["delayed", true], ["not_started", true], ["fully_spent", false], [null, false],
  ] as const)("uses the recorded spending status %s for a suggestion on Grants", async (status, suggested) => {
    seedComposerStackAward();
    const sample = (await fundingAwardsOrderMock()).data[0];
    fundingAwardsOrderMock.mockResolvedValue({ data: [{
      ...sample, spending_status: status, closure_basis: status === "fully_spent" ? "reconciled_with_balance" : null,
      latest_handoff_revision_id: "pending", current_handoff_revision_id: null,
    }], error: null });
    invoiceRecordsOrderMock.mockResolvedValue({ data: [{
      request_receipts: [], id: "unlinked", project_id: "project-1", funding_award_id: null, invoice_number: "Unlinked example",
      status: "draft", due_date: null, amount: 120, retention_percent: 0, retention_amount: 0, net_amount: 120,
    }], error: null });
    await renderPage({ tab: "awards" });
    const queue = document.getElementById("grants-reimbursement-triage")!;
    const row = document.getElementById("invoice-record-unlinked")!;
    expect(row).toHaveTextContent("Award Not linked");
    expect(row).not.toHaveTextContent(/only eligible|relink ready|safe funding/i);
    expect(row.textContent?.includes("Review a possible award link")).toBe(suggested);
    expect(row.textContent?.includes("Possible award match Safety corridor construction award")).toBe(suggested);
    expect(queue.querySelectorAll(".module-summary-value")[4]).toHaveTextContent(suggested ? /^1$/ : /^0$/);
    expect(invoiceAwardLinkerMock).toHaveBeenCalledWith(expect.objectContaining({
      exactMatchFundingAwardId: suggested ? "award-1" : null,
      fundingAwards: [expect.objectContaining({
        id: "award-1", projectId: "project-1", spendingStatus: status, managed: true,
        closureBasis: status === "fully_spent" ? "reconciled_with_balance" : null,
      })],
    }));
    const columns = fundingAwardsSelectMock.mock.calls[0][0].split(",").map((field) => field.trim());
    for (const field of ["project_id", "spending_status", "closure_basis", "latest_handoff_revision_id", "current_handoff_revision_id"]) expect(columns).toContain(field);
    expect(invoiceRecordsSelectMock).toHaveBeenCalledWith(expect.stringContaining("project_id, funding_award_id, invoice_number, status, due_date"), { count: "exact" });
  });

  it.each([false, true])("keeps the Grants overview usable while deposit history is pending (managed %s)", async managed => {
    seedComposerStackAward();
    const awards = await fundingAwardsOrderMock();
    if (managed) Object.assign(awards.data[0], { latest_handoff_revision_id: "r", current_handoff_revision_id: "r", currency_code: "USD" });
    invoiceRecordsOrderMock.mockResolvedValue({ data: null, error: { message: "column billing_invoice_records.request_receipt_history does not exist", code: "42703" } });
    await renderPage({ tab: "awards" });
    expect(invoiceRecordsSelectMock.mock.calls[0][0]).toContain("request_receipt_history");
    expect(document.body).toHaveTextContent(/database update/i);
    expect(document.body).toHaveTextContent("Safety corridor construction award");
    expect(document.getElementById("grants-award-conversion-lane")).not.toBeNull();
    expect(screen.getByLabelText("Grants sections")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Paid \$0|Outstanding \$0|Uninvoiced|Award-linked invoices/);
    expect(invoiceRecordComposerMock).not.toHaveBeenCalled();
  });

  it("keeps the Grants composer closed when a current reference leaves reimbursement unassessed", async () => {
    seedComposerStackAward();
    const sample = (await fundingAwardsOrderMock()).data[0];
    fundingAwardsOrderMock.mockResolvedValue({ data: [{ ...sample, current_handoff_revision_id: "current" }], error: null });
    await renderPage({ tab: "awards" });
    expect(invoiceRecordComposerMock).not.toHaveBeenCalled();
    const register = document.getElementById("grants-awards-reimbursement")!;
    const uninvoiced = within(register).getByText("Uninvoiced", { selector: "p.module-summary-label" });
    expect(uninvoiced.parentElement!.querySelector(".module-summary-value")).toHaveTextContent(/^Unassessed$/);
    expect(register.querySelector("#grants-reimbursement-composer")).toBeNull();
  });

  it("requests complete version-bound funding sources and refuses a truncated successful read", async () => {
    fundingAwardsOrderMock.mockResolvedValueOnce({ data: [], count: 1, error: null });
    await renderPage();
    expect(screen.getByText("Complete grant funding details are unavailable. Totals remain unassessed.")).toBeInTheDocument();
    for (const select of [fundingAwardsSelectMock, fundingOpportunitiesSelectMock, invoiceRecordsSelectMock]) {
      expect(select).toHaveBeenCalledWith(expect.any(String), { count: "exact" });
    }
    const columns = fundingAwardsSelectMock.mock.calls[0][0];
    for (const field of ["currency_code", "current_handoff_revision_id", "latest_handoff_revision_id", "has_source_backed_issuance"]) expect(columns).toContain(field);
  });
it("keeps a prepared unassessed grant packet visible in triage and monitor advice", async () => {
  const original = grantModeling.buildProjectGrantModelingEvidenceByProjectId;
  const spy = vi.spyOn(grantModeling, "buildProjectGrantModelingEvidenceByProjectId").mockImplementation((...args) => {
    const result = original(...args);
    for (const evidence of result.values()) evidence.leadComparisonReport.packetFreshness = {
      label: "Comparison evidence unassessed", tone: "warning", detail: "Live comparison evidence remains unassessed.",
    };
    return result;
  });
  try {
    await renderPage({ tab: "gaps" });
    expect(screen.getByText("Modeling evidence unassessed: 3")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Review unassessed supporting evidence" })[0]).toHaveAttribute("href", "/reports/report-1#packet-release-review");
    expect(screen.getAllByText(/Live comparison evidence remains unassessed/).length).toBeGreaterThan(0);
    expect(fundingOpportunityDecisionControlsMock).toHaveBeenCalledWith(expect.objectContaining({
      opportunityId: "opp-1", modelingSupport: expect.objectContaining({ recommendedDecisionState: "monitor", recommendedNextActionTitle: "Review unassessed supporting evidence" }),
    }));
  } finally { spy.mockRestore(); }
});

it.each([
  [null, "CAD", null, null], [null, "USD", "unresolved", null], [null, "USD", null, "unresolved"],
  ["CAD", "USD", null, null], ["USD", null, null, null], ["ZZZ", null, null, null],
  [null, "USD", null, null], [null, null, null, null],
] as const)("checks gross claims by currency and terms on Grants (%s, %s, %s, %s)", async (awardCode, currency_code, award_handoff_revision_id, handoff_applicable_revision_id) => {
  seedComposerStackAward();
  const award = (await fundingAwardsOrderMock()).data[0];
  Object.assign(award, { awarded_amount: 1000, currency_code: awardCode });
  const first = { id: "one", project_id: award.project_id, funding_award_id: award.id, invoice_number: "one", status: "paid",
    amount: 980, currency_code: "USD", retention_amount: 0, retention_percent: 0, net_amount: 980, due_date: null,
    award_handoff_revision_id: null, handoff_applicable_revision_id: null, request_receipts: [
      { corrects: null, withdrawn: false, id: "deposit", kind: "payment", day: "2025-04-15", amount: "960", disallowed: "20", note: "Excluded" },
    ] };
  invoiceRecordsOrderMock.mockResolvedValue({ data: [first, { ...first, id: "two", invoice_number: "two", amount: 40,
    net_amount: 40, request_receipts: [], currency_code, award_handoff_revision_id, handoff_applicable_revision_id }], error: null });
  await renderPage({ tab: "awards" });
  for (const field of ["currency_code", "award_handoff_revision_id", "handoff_applicable_revision_id"]) {
    expect(invoiceRecordsSelectMock.mock.calls[0][0].split(", ")).toContain(field);
  }
  const register = document.getElementById("grants-awards-reimbursement")!;
  const card = (label: string) => within(register).getByText(label, { selector: "p.module-summary-label" })
    .parentElement!.querySelector(".module-summary-value");
  if (awardCode || currency_code === "CAD" || award_handoff_revision_id || handoff_applicable_revision_id) {
    expect(register).not.toHaveTextContent(/Claimed above awards|Above individual ceilings/);
    expect(card("Uninvoiced")).toHaveTextContent(/^Unassessed$/);
    expect(register).toHaveTextContent("Uninvoiced Unassessed");
    if (awardCode) expect(card("Committed dollars")).toHaveTextContent(/^Unassessed$/);
  } else {
    expect(card("Uninvoiced")).toHaveTextContent("$0.00");
    expect(card("Claimed above awards")).toHaveTextContent("$20.00");
  }
});

it("sums Uninvoiced award by award and shows an over-claim as its own figure (KI-2026-11-16-133)", async () => {
  // Two awards on one project. By hand:
  //   award A ceiling 200,000; claimed 60,000 paid + 45,000 submitted = 105,000; uninvoiced 95,000
  //   award B ceiling  10,000; claimed 251,300 paid; over by 241,300; uninvoiced 0
  //   netted (the defect): max(0, 210,000 - 356,300) = 0
  const award = (id: string, title: string, awarded_amount: number) => ({
    id, funding_opportunity_id: null, project_id: "project-1", program_id: null, title,
    latest_handoff_revision_id: null, current_handoff_revision_id: null, currency_code: null, has_source_backed_issuance: false,
    awarded_amount, match_amount: 0, obligation_due_at: null, spending_status: "active", risk_flag: "none", notes: null,
    updated_at: "2026-04-14T18:00:00.000Z", created_at: "2026-04-01T18:00:00.000Z",
    funding_opportunities: null, programs: null, projects: { id: "project-1", jurisdiction_context: null, name: "Main Street Safety" },
  });
  fundingAwardsOrderMock.mockResolvedValue({ data: [award("award-a", "Corridor award", 200000), award("award-b", "Small award", 10000)], error: null });
  const invoice = (id: string, funding_award_id: string, status: string, amount: number) => ({
    request_receipts: [], id, project_id: "project-1", funding_award_id, invoice_number: id, status, due_date: null, amount,
    retention_percent: 0, retention_amount: 0, net_amount: amount,
    award_handoff_revision_id: null, currency_code: null, handoff_applicable_revision_id: null,
  });
  invoiceRecordsOrderMock.mockResolvedValue({
    data: [
      invoice("INV-1", "award-a", "paid", 60000),
      invoice("INV-2A", "award-a", "submitted", 45000),
      invoice("INV-2", "award-a", "rejected", 45000),
      invoice("E-1", "award-b", "paid", 251300),
    ],
    error: null,
  });

  await renderPage({ tab: "awards" });

  const card = (label: string) => screen.getByText(label, { selector: "p.module-summary-label" }).parentElement!;
  expect(card("Uninvoiced").querySelector(".module-summary-value")?.textContent).toBe("$95,000.00");
  expect(card("Claimed above awards").querySelector(".module-summary-value")?.textContent).toBe("$241,300.00");
  expect(card("Claimed above awards").textContent).toContain("on 1 award.");
  expect(screen.getByText("Uninvoiced $95,000.00")).toBeInTheDocument();
});

it("includes a project beyond 1,000 acquisitions and counts only the newest valid row per project", async () => {
  const acquisition = { project_id: "p1", status: "ready", created_at: "2026-01-01" };
  const history = Array.from({ length: 1000 }, (_, i) => ({ ...acquisition, id: String(1000 - i) }));
  history.push({ ...acquisition, project_id: "p2", id: "earlier", created_at: "2025-01-01" });
  safetyPage.mockImplementation((from: number, to: number) => Promise.resolve({
    data: history.slice(from, to + 1), count: history.length, error: null,
  }));
  await renderPage({});
  expect(safetyPage).toHaveBeenCalledTimes(3);
  expect(crashCounts).toHaveBeenCalledWith("safety_crash_evidence_counts", {
    p_workspace_id: "workspace-1", p_ingest_ids: ["1000", "earlier"],
  });
});

it("pages every ready project crash acquisition and discloses a failed later page", async () => {
  safetyPage.mockResolvedValueOnce({ data: Array(500).fill({}), count: 1001, error: null })
    .mockResolvedValueOnce({ data: Array(500).fill({}), count: 1001, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "crash history timeout" } });
  await renderPage({});
  expect(safetyPage.mock.calls).toEqual([[0, 499], [500, 999], [1000, 1499]]);
  expect(safetyTie).toHaveBeenCalledWith("id", { ascending: false });
  expect(safetyIngestsEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
  expect(safetyIngestsEqStatusMock).toHaveBeenCalledWith("status", "ready");
  expect(safetyIngestsNotMock).toHaveBeenCalledWith("project_id", "is", null);
  expect(crashCounts).not.toHaveBeenCalled();
  expect(screen.getByText(/crash history timeout/)).toBeInTheDocument();
});

it("starts the packet and crash record reads with the main batch, not after it", async () => {
  // One main-batch read stays open, so anything behind the batch cannot start.
  const opportunities = await fundingOpportunitiesOrderMock();
  let answer = (_value: unknown) => {};
  fundingOpportunitiesOrderMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));

  const page = GrantsPage({ searchParams: Promise.resolve({}) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(safetyIngestsOrderMock).toHaveBeenCalledTimes(1);
  expect(reportsOrderMock).toHaveBeenCalledTimes(1);

  answer(opportunities);
  await expect(page).resolves.toBeTruthy();
});

it("names the award a planner just saved, with a link to it, and nothing for an id it cannot find", async () => {
  seedClosedAward({ closure_basis: "recorded_on_import" });
  await renderPage({ tab: "awards", savedAwardId: "award-1" });
  const notice = document.getElementById("grants-award-saved")!;
  expect(notice).toHaveTextContent("Safety corridor construction award saved.");
  expect(notice).toHaveTextContent("$250,000.00 for Main Street Safety. Recorded as closed on your statement. No invoices were checked.");
  expect(within(notice).getByRole("link", { name: "See the award" })).toHaveAttribute("href", "/grants?tab=awards#award-stack-project-1");
  for (const tab of screen.getAllByRole("link", { name: /^(Opportunities|Funding gaps|Awards and reimbursement)/ })) {
    expect(tab.getAttribute("href")).not.toContain("savedAwardId");
  }

  cleanup();
  await renderPage({ tab: "awards", savedAwardId: "award-from-elsewhere" });
  expect(document.getElementById("grants-award-saved")).toBeNull();
});

it("names the project whose funding need was just saved", async () => {
  projectFundingProfilesEqMock.mockResolvedValue({
    data: [{ project_id: "project-1", funding_need_amount: 2500000, local_match_need_amount: null, notes: null }],
    error: null,
  });
  await renderPage({ tab: "gaps", savedNeedProjectId: "project-1" });
  const notice = document.getElementById("grants-need-saved")!;
  expect(notice).toHaveTextContent("Funding profile saved for Main Street Safety.");
  expect(notice).toHaveTextContent("Need $2,500,000.00. Local match not set.");
  expect(within(notice).getByRole("link", { name: "Open project funding" })).toHaveAttribute("href", "/projects/project-1#project-funding-opportunities");
});

it("does not say a funding need was saved when only the local match was", async () => {
  projectFundingProfilesEqMock.mockResolvedValue({
    data: [{ project_id: "project-1", funding_need_amount: null, local_match_need_amount: 500000, notes: null }],
    error: null,
  });
  await renderPage({ tab: "gaps", savedNeedProjectId: "project-1" });
  const notice = document.getElementById("grants-need-saved")!;
  expect(notice).toHaveTextContent("Funding profile saved for Main Street Safety.");
  expect(notice).toHaveTextContent("Need not set. Local match $500,000.00.");
  expect(notice).not.toHaveTextContent("Funding need saved");
});

it("lists every project still short of its funding need in the Funding gaps tab, largest first", async () => {
  projectsOrderMock.mockResolvedValue({
    data: [
      { id: "project-1", name: "Main Street Safety" },
      { id: "project-2", name: "River Trail" },
      { id: "project-3", name: "Clean Fleet" },
      { id: "project-4", name: "Depot Plaza" },
    ],
    error: null,
  });
  // The seed pursues a $400,000 call for River Trail and a $300,000 one for Clean Fleet.
  projectFundingProfilesEqMock.mockResolvedValue({
    data: [
      { project_id: "project-2", funding_need_amount: 500000, local_match_need_amount: null, notes: null },
      { project_id: "project-3", funding_need_amount: 1250000, local_match_need_amount: null, notes: null },
      { project_id: "project-4", funding_need_amount: null, local_match_need_amount: null, notes: null },
    ],
    error: null,
  });
  await renderPage({ tab: "gaps" });
  const section = document.getElementById("grants-funding-gaps")!;
  expect(within(section).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "Clean Fleet$950,000.00 of $1,250,000.00",
    "River Trail$100,000.00 of $500,000.00",
  ]);
  expect(within(section).getByRole("link", { name: "River Trail" })).toHaveAttribute("href", "/projects/project-2#project-funding-opportunities");
});

it("lists a funding gap that is on row 1,001 of the projects and the needs", async () => {
  const ids = Array.from({ length: 1001 }, (_, index) => `project-${index + 1}`);
  projectsOrderMock.mockResolvedValue({ data: ids.map((id) => ({ id, name: `Project ${id}` })), error: null });
  projectFundingProfilesEqMock.mockResolvedValue({
    data: ids.map((project_id, index) => ({
      project_id, funding_need_amount: index === 1000 ? 50000 : null, local_match_need_amount: null, notes: null,
    })),
    error: null,
  });
  await renderPage({ tab: "gaps" });
  const section = document.getElementById("grants-funding-gaps")!;
  expect(within(section).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "Project project-1001$50,000.00 of $50,000.00",
  ]);
  expect(section).not.toHaveTextContent("No project has a funding need yet.");
}, 60_000);

it.each(["projects", "needs"])("shows no gaps when the second page of the %s fails", async (list) => {
  const ids = Array.from({ length: 1001 }, (_, index) => `project-${index + 1}`);
  const projects = { data: ids.map((id) => ({ id, name: id })), error: null };
  const needs = { data: ids.map((project_id) => ({ project_id, funding_need_amount: null, local_match_need_amount: null, notes: null })), error: null };
  projectsOrderMock.mockResolvedValue(projects);
  projectFundingProfilesEqMock.mockResolvedValue(needs);
  const failing = pagingFake(() => (list === "projects" ? projects : needs), { serverCap: 1000, exactCount: list === "needs" });
  failing.failPage(2, { message: "timeout" });
  // Each page is a request of its own, so both pages are answered here.
  const select = list === "projects" ? projectsSelectMock : projectFundingProfilesSelectMock;
  for (let page = 0; page < 2; page += 1) select.mockReturnValueOnce({ eq: () => failing.chain } as never);
  await renderPage({ tab: "gaps" });
  const section = document.getElementById("grants-funding-gaps")!;
  expect(section).toHaveTextContent("Funding needs could not be loaded, so gaps are not shown.");
  expect(section).not.toHaveTextContent(/No project/);
}, 60_000);

it("does not say there is no gap when the funding needs could not be read", async () => {
  projectFundingProfilesEqMock.mockResolvedValue({ data: null, error: { message: "timeout" } });
  await renderPage({ tab: "gaps" });
  const section = document.getElementById("grants-funding-gaps")!;
  expect(section).toHaveTextContent("Funding needs could not be loaded, so gaps are not shown.");
  expect(section).not.toHaveTextContent(/No project/);
});

});
