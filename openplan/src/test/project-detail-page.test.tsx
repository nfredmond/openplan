import { deposit, invalidHistories } from "./helpers/request-receipt-rows";
import { meetingNotes } from "@/lib/projects/meeting-date";
import { area } from "./fixtures/comparison-area";
import { currentArtifactMetadata, GENERATED, EARLIER, LATER } from "./helpers/report-freshness-fixtures";
vi.mock("server-only", () => ({}));
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { buildProjectJurisdictionReadinessExportPayload } from "@/lib/jurisdiction-readiness/payload";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { pagingFake } from "./helpers/paging-fake";
import { projectBudgetSnapshotFixture, type BudgetAnswer } from "./helpers/project-budget-snapshot";
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { isValidElement, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPORT_EVIDENCE_CASES } from "./helpers/report-evidence-cases";
import { stubBrowserTimeZone } from "./helpers/browser-time-zone";

/** Answer a filter with a chain that pages the fixture, held to the server's 1,000-row cap. */
const paged = (read: (...args: unknown[]) => unknown) => (...args: unknown[]) =>
  pagingFake(() => read(...args), { serverCap: 1000 }).chain;

const packetEvidencePatch = vi.fn<(db: Db) => Record<string, string> | void>();
const packetProjectionMock = vi.fn();
const createClientMock = vi.fn();
vi.mock("@/lib/reports/packet-freshness-loader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/packet-freshness-loader")>();
  return { ...actual, loadReportPacketFreshness: async (_client: unknown, options: Parameters<typeof actual.loadReportPacketFreshness>[1]) => {
    const reports = options.reportIds?.length ? await reportsLimitMock.mock.results.at(-1)?.value : null;
    const projects = await projectSingleMock.mock.results.at(-1)?.value;
    const artifacts = await reportArtifactsOrderMock();
    const projectRows = Array.isArray(projects?.data) ? projects.data : projects?.data ? [projects.data] : [];
    const db: Db = {
      reports: (reports?.data ?? []).map((row: Record<string, unknown>) => ({
        report_type: "project_status", metadata_json: {}, ...row,
        workspace_id: options.workspaceId, project_id: row.project_id ?? options.projectId,
      })),
      projects: projectRows,
      report_artifacts: (artifacts?.data ?? []).map((row: Record<string, unknown>, index: number) => ({ id: `artifact-${index}`, ...row })),
      safety_crash_ingests: [],
    };
    const failures = packetEvidencePatch(db) ?? {};
    const fake = createFakeSupabase(db, artifacts?.error ? { reports: artifacts.error.message } : failures);
    const result = await actual.loadReportPacketFreshness(fake.client, options);
    packetProjectionMock(fake.selects.reports, options);
    return result;
  } };
});

const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

/**
 * The workspace roster, read by the page through the SERVICE-ROLE client so
 * that an assignee id becomes a person. Two separate reads on
 * `workspace_members` — the caller's own membership (eq/eq/maybeSingle), then
 * the team (eq/order/limit) — so the fake distinguishes them by chain shape,
 * which is also what makes "the page verified the caller first" observable.
 */
const createServiceRoleClientMock = vi.fn();
const rosterCallerMock = vi.fn<() => Promise<{ data: unknown; error: { message: string } | null }>>();
const rosterMembersMock = vi.fn<() => Promise<{ data: unknown; error: { message: string } | null }>>();
const rosterGetUserByIdMock = vi.fn<(id: string) => Promise<{ data: { user: { email?: string | null } | null } }>>();

function serviceRoleClientStub() {
  return {
    from: (table: string) => {
      if (table !== "workspace_members") throw new Error(`Unexpected service table: ${table}`);
      return {
        select: (_columns: string) => ({
          eq: () => ({
            eq: () => ({ maybeSingle: rosterCallerMock }),
            order: () => ({ limit: rosterMembersMock }),
          }),
        }),
      };
    },
    auth: { admin: { getUserById: rosterGetUserByIdMock } },
  };
}

// Caller-scoped project permission read, distinct from the service-role roster.
const projectMembershipMaybeSingleMock = vi.fn();
const projectMembershipUserEqMock = vi.fn(() => ({ maybeSingle: projectMembershipMaybeSingleMock }));
const projectMembershipWorkspaceEqMock = vi.fn(() => ({ eq: projectMembershipUserEqMock }));
const projectMembershipSelectMock = vi.fn(() => ({ eq: projectMembershipWorkspaceEqMock }));

const projectSingleMock = vi.fn();
// maybeSingle serves the budget loader's tolerant projects.budget_amount read.
const projectBudgetMaybeSingleMock = vi.fn();
const projectEqMock = vi.fn(() => ({ single: projectSingleMock, maybeSingle: projectBudgetMaybeSingleMock }));
const projectSelectMock = vi.fn(() => ({ eq: projectEqMock }));

const workspaceSingleMock = vi.fn();
// The workspace calendar read (time zone) asks for one row with maybeSingle.
// Unanswered by default, which the loader treats as UTC.
const workspaceCalendarMock = vi.fn(async (): Promise<{ data: unknown; error: { message: string } | null }> => ({
  data: null,
  error: { message: "Workspace calendar unavailable" },
}));
const workspaceEqMock = vi.fn(() => ({ single: workspaceSingleMock, maybeSingle: workspaceCalendarMock }));
const workspaceSelectMock = vi.fn(() => ({ eq: workspaceEqMock }));

const runsLimitMock = vi.fn();
const runsOrderMock = vi.fn(() => ({ limit: runsLimitMock }));
const runsEqMock = vi.fn(() => ({ order: runsOrderMock }));
// These reads request an exact count, so even the latency fixture finishes on the first full response.
const countedPage = (read: () => Promise<ProjectReadResult>) => () => {
  const chain = pagingFake(read).chain;
  chain.range = async (from: number, to: number) => {
    const result = await read();
    return { ...result, data: result.data?.slice(from, to + 1) ?? null, count: result.data?.length };
  };
  return chain;
};
const scenarioRuns = vi.fn();
const scenarioRunScope = vi.fn(countedPage(scenarioRuns));
const runsSelectMock = vi.fn((columns: string) => columns.includes("corridor_geojson")
  ? { eq: scenarioRunScope }
  : { eq: runsEqMock, in: async () => ({ data: [], error: null }) });

// Typed loosely (see ProjectReadResult below) so a test can seed real picker rows.
const modelRunsLimitMock = vi.fn<() => Promise<ProjectReadResult>>(() => Promise.resolve({ data: [], error: null }));
const modelRunsOrderMock = vi.fn(() => ({ limit: modelRunsLimitMock }));
const modelRunsStatusEqMock = vi.fn(() => ({ order: modelRunsOrderMock }));
// The evidence-picker chain is select→eq(ws)→eq(status)→order→limit; the
// project-provenance count is select→eq(project_id)→limit.
// Typed loosely on purpose: the project-attributed count is one of the reads a
// test needs to be able to FAIL, and an inferred `{ data: never[]; error: null }`
// makes the failure fixture unassignable.
type ProjectReadResult = { data: unknown[] | null; error: { code?: string; message: string } | null };
const modelRunsProjectLimitMock = vi.fn<() => Promise<ProjectReadResult>>(() =>
  Promise.resolve({ data: [], error: null })
);
const modelRunsWsEqMock = vi.fn(() => ({ eq: modelRunsStatusEqMock, limit: modelRunsProjectLimitMock }));
// The evidence-disclosure loader resolves cited runs not in the picker window
// via select→in("id", …).
const modelRunsByIdInMock = vi.fn((..._args: unknown[]) =>
  Promise.resolve({
    data: [{ id: "run-9", run_title: "Cited run", engine_key: "aequilibrae", status: "succeeded" }],
    error: null,
  })
);
// Takes the projection string so tests can assert on the columns asked for.
const modelRunsSelectMock = vi.fn((_columns: string) => _columns === "id, model_id, scenario_entry_id, status, engine_key"
  ? countedPage(async () => ({ data: [], error: null }))()
  : { eq: modelRunsWsEqMock, in: paged(modelRunsByIdInMock) });
const claimDecisionsInMock = vi.fn((..._args: unknown[]) => Promise.resolve({ data: [], error: null }));
const claimDecisionsSelectMock = vi.fn(() => ({ in: paged(claimDecisionsInMock) }));
const modelRunKpisInKpiMock = vi.fn(() => Promise.resolve({ data: [], error: null }));
const modelRunKpisInRunMock = vi.fn(() => ({ in: modelRunKpisInKpiMock }));
const modelRunKpisSelectMock = vi.fn((_columns: string) => ({ in: modelRunKpisInRunMock }));

const reportsLimitMock = vi.fn();
const reportsTieMock = vi.fn(() => ({ limit: reportsLimitMock }));
const reportsOrderMock = vi.fn(() => ({ order: reportsTieMock }));
const reportsEqMock = vi.fn(() => ({ order: reportsOrderMock }));
const reportsWorkspaceMock = vi.fn(() => ({ eq: reportsEqMock }));
const reportsSelectMock = vi.fn(() => ({ eq: reportsWorkspaceMock }));

const scenarioSetsLimitMock = vi.fn();
const scenarioSetsSelectMock = vi.fn(countedPage(scenarioSetsLimitMock));
const scenarioEntriesInMock = vi.fn();
const scenarioEntriesSelectMock = vi.fn(countedPage(scenarioEntriesInMock));


const reportArtifactsOrderMock = vi.fn();
const reportArtifactsInMock = vi.fn(() => ({ order: reportArtifactsOrderMock }));
// `.in(...)` serves the report-packet enrichment; `.eq(...)` serves the
// documents lane's library read (assigned below, after the chain helper exists).
const reportArtifactsSelectMock = vi.fn(() => ({
  in: reportArtifactsInMock,
  eq: reportArtifactsLibraryEqMock,
}));

const reportRunsInMock = vi.fn();
const reportRunsSelectMock = vi.fn(() => ({ in: reportRunsInMock }));

const engagementCampaignsLimitMock = vi.fn();
const engagementCampaignsOrderMock = vi.fn(() => ({ limit: engagementCampaignsLimitMock }));
const engagementCampaignsEqMock = vi.fn(() => ({ order: engagementCampaignsOrderMock }));
// The lane reads campaigns COVERING the project (lead OR join membership,
// 20260810000003), so the query arrives as `.or(...)` rather than `.eq(...)`.
const engagementCampaignsOrMock = vi.fn(() => ({ order: engagementCampaignsOrderMock }));
const engagementCampaignsSelectMock = vi.fn(() => ({
  eq: engagementCampaignsEqMock,
  or: engagementCampaignsOrMock,
}));

// The coverage join itself: no rows by default, so the lane behaves exactly
// as it did when campaigns only carried a lead.
const campaignProjectsEqMock = vi.fn<(column: string, id: string) => Promise<{ data: Array<{ campaign_id: string }> | null; error: { message: string } | null }>>(async () => ({ data: [], error: null }));
const campaignProjectsSelectMock = vi.fn(() => ({
  eq: (column: string, id: string) => ({ order: () => ({ range: () => campaignProjectsEqMock(column, id) }) }),
}));

const engagementItemsLimitMock = vi.fn();
const engagementItemsOrderMock = vi.fn(() => ({ limit: engagementItemsLimitMock }));
const engagementItemsInMock = vi.fn(() => ({ order: engagementItemsOrderMock }));
const engagementItemsSelectMock = vi.fn(() => ({ in: engagementItemsInMock }));

const stageGateLimitMock = vi.fn();
const stageGateIdOrderMock = vi.fn(() => ({ limit: stageGateLimitMock }));
const stageGateOrderMock = vi.fn(() => ({ order: stageGateIdOrderMock }));
// Two `.eq()` links: workspace_id, then project_id. Gate decisions became
// project-scoped in 20260728000011 — a workspace-wide read put one project's
// recorded verdicts on every other project's board.
const stageGateEqProjectMock = vi.fn(() => ({ order: stageGateOrderMock }));
const stageGateEqMock = vi.fn(() => ({ eq: stageGateEqProjectMock, order: stageGateOrderMock }));
const stageGateSelectMock = vi.fn(() => ({ eq: stageGateEqMock }));

const milestonesLimitMock = vi.fn();
const milestonesOrderMock = vi.fn(() => ({ limit: milestonesLimitMock }));
// The obligation-milestone read (KI-2026-11-16-140) goes eq(project)→eq(type).
const obligationMilestonesEqMock = vi.fn(async (..._args: unknown[]) => ({ data: [] as unknown[], error: null as unknown }));
const milestonesEqMock = vi.fn(() => ({ order: milestonesOrderMock, eq: obligationMilestonesEqMock }));
const milestonesSelectMock = vi.fn(() => ({ eq: milestonesEqMock }));

const submittalsLimitMock = vi.fn();
const submittalsOrderMock = vi.fn(() => ({ limit: submittalsLimitMock }));
const submittalsEqMock = vi.fn(() => ({ order: submittalsOrderMock }));
const submittalsSelectMock = vi.fn(() => ({ eq: submittalsEqMock }));

const deliverablesLimitMock = vi.fn();
const deliverablesOrderMock = vi.fn(() => ({ limit: deliverablesLimitMock }));
const deliverablesEqMock = vi.fn(() => ({ order: deliverablesOrderMock }));
const deliverablesSelectMock = vi.fn(() => ({ eq: deliverablesEqMock }));

const spendEntriesLimitMock = vi.fn();
const spendEntriesOrderMock = vi.fn(() => ({ limit: spendEntriesLimitMock }));
const spendEntriesEqMock = vi.fn(() => ({ order: spendEntriesOrderMock }));
const spendEntriesSelectMock = vi.fn(() => ({ eq: spendEntriesEqMock }));

// Keep the invoice source fixture separate from the documents library lane.
// The complete budget RPC fixture consumes clientInvoicesLimitMock directly.
const clientInvoicesLimitMock = vi.fn();
const clientInvoicesInMock = vi.fn(() => ({ limit: clientInvoicesLimitMock }));
const clientInvoicesEqMock = vi.fn(() => ({ in: clientInvoicesInMock, eq: clientInvoicesLibraryEqMock }));
const clientInvoicesSelectMock = vi.fn(() => ({ eq: clientInvoicesEqMock }));


// RPC transport fixture preserves independently failed source lanes. SQL/RLS
// and projections are checked separately, never inferred from these fake rows.
const budgetRpcMock = vi.fn<(_name: string, args: { p_project_id: string }) => Promise<BudgetAnswer>>(async (_name, args) => {
  const deliverables = await deliverablesLimitMock() as BudgetAnswer;
  if (Array.isArray(deliverables.data)) {
    deliverables.data = deliverables.data.map((row: Record<string, unknown>) => ({ assignee_user_id: null, ...row }));
  }
  return { data: projectBudgetSnapshotFixture({
    project_deliverables: deliverables,
    projects: await projectBudgetMaybeSingleMock(),
    project_spend_entries: await spendEntriesLimitMock(),
    client_invoices: await clientInvoicesLimitMock(),
  }, undefined, args.p_project_id), error: null };
});

const risksLimitMock = vi.fn();
const risksOrderMock = vi.fn(() => ({ limit: risksLimitMock }));
const risksEqMock = vi.fn(() => ({ order: risksOrderMock }));
const risksSelectMock = vi.fn(() => ({ eq: risksEqMock }));

const issuesLimitMock = vi.fn();
const issuesOrderMock = vi.fn(() => ({ limit: issuesLimitMock }));
const issuesEqMock = vi.fn(() => ({ order: issuesOrderMock }));
const issuesSelectMock = vi.fn(() => ({ eq: issuesEqMock }));

const decisionsLimitMock = vi.fn();
const decisionsOrderMock = vi.fn(() => ({ limit: decisionsLimitMock }));
const budgetClearLookupMock = vi.fn();
const budgetClearLookup = { eq: () => budgetClearLookup, or: () => budgetClearLookup, limit: () => budgetClearLookup, maybeSingle: budgetClearLookupMock };
const decisionsEqMock = vi.fn(() => ({ order: decisionsOrderMock, eq: () => budgetClearLookup }));
const decisionsSelectMock = vi.fn(() => ({ eq: decisionsEqMock }));

const meetingsLimitMock = vi.fn();
const meetingsOrderMock = vi.fn(() => ({ limit: meetingsLimitMock }));
const meetingsEqMock = vi.fn(() => ({ order: meetingsOrderMock }));
const meetingsSelectMock = vi.fn(() => ({ eq: meetingsEqMock }));

type FundingReadResult = { data: unknown[] | null; error: unknown; count?: unknown };
type FundingSelectOptions = { count?: string };

/** Return counts only when requested; retain explicit incomplete/error fixtures. */
async function countedFundingRead(read: Promise<FundingReadResult>, options?: FundingSelectOptions): Promise<FundingReadResult> {
  const result = await read;
  if (options?.count !== "exact") return { ...result, count: null };
  if ("count" in result) return result;
  return { ...result, count: !result.error && Array.isArray(result.data) ? result.data.length : null };
}

const invoicesLimitMock = vi.fn();
const invoicesOrderMock = vi.fn(() => ({ limit: invoicesLimitMock }));
const invoicesEqMock = vi.fn(() => ({ order: invoicesOrderMock }));
// The award-scoped claim-progress read of the same table goes .select().in(),
// not .select().eq(): it is deliberately not capped by the recent-invoices
// query, so an award with a long history cannot show an understated
// claimed-to-date. It only runs when the project HAS awards, which is why the
// harness needed this branch the moment an award was seeded.
const awardInvoicesLimitMock = vi.fn(async (): Promise<FundingReadResult> => ({ data: [], error: null }));
const awardInvoicesOrderMock = vi.fn((..._args: unknown[]) => awardInvoicesLimitMock());
const awardInvoicesInMock = vi.fn((..._args: unknown[]) => ({ order: awardInvoicesOrderMock }));
const invoicesSelectMock = vi.fn((_columns: string, options?: FundingSelectOptions) => ({
  // The project read is count-checked too (KI-2026-11-16-132): its limit()
  // answers with the exact count when the page asks for one.
  eq: (...eqArgs: unknown[]) => {
    const query = (invoicesEqMock as unknown as (...a: unknown[]) => { order: (...o: unknown[]) => { limit: (...l: unknown[]) => Promise<FundingReadResult> } })(...eqArgs);
    return {
      order: (...orderArgs: unknown[]) => {
        const ordered = query.order(...orderArgs);
        return { limit: (...limitArgs: unknown[]) => countedFundingRead(ordered.limit(...limitArgs), options) };
      },
    };
  },
  in: (...args: unknown[]) => {
    const query = awardInvoicesInMock(...args);
    return { order: (...orderArgs: unknown[]) => countedFundingRead(query.order(...orderArgs), options) };
  },
}));

const datasetLinksOrderMock = vi.fn();
const datasetLinksEqMock = vi.fn(() => ({ order: datasetLinksOrderMock }));
const datasetLinksSelectMock = vi.fn(() => ({ eq: datasetLinksEqMock }));

const projectRtpLinksOrderMock = vi.fn();
const projectRtpLinksEqMock = vi.fn(() => ({ order: projectRtpLinksOrderMock }));
const projectRtpLinksWorkspaceMock = vi.fn(() => ({ eq: projectRtpLinksEqMock }));
const projectRtpLinksSelectMock = vi.fn(() => ({ eq: projectRtpLinksWorkspaceMock }));

const rtpCyclesOrderMock = vi.fn();
const rtpCyclesEqMock = vi.fn(() => ({ order: rtpCyclesOrderMock }));
const rtpCyclesSelectMock = vi.fn(() => ({ eq: rtpCyclesEqMock }));

const rtpCycle = {
  id: "cycle-1", workspace_id: "workspace-1", title: "Regional plan 2050", status: "draft",
  geography_label: "Study area", horizon_start_year: 2026, horizon_end_year: 2050,
};
const rtpLink = {
  id: "link-1", workspace_id: rtpCycle.workspace_id, project_id: "70000000-0000-4000-8000-000000000001",
  rtp_cycle_id: rtpCycle.id, portfolio_role: "constrained", priority_rationale: null, priority_scores: {},
  evidence_model_run_id: null, created_at: "2026-07-01T00:00:00.000Z", horizon_band_id: null,
  estimated_cost: null, cost_basis_year: null,
};

const projectFundingProfileLimitMock = vi.fn();
const projectFundingProfileEqMock = vi.fn(() => ({ limit: projectFundingProfileLimitMock }));
const projectFundingProfileSelectMock = vi.fn(() => ({ eq: projectFundingProfileEqMock }));

const fundingAwardsLimitMock = vi.fn();
const fundingAwardsOrderMock = vi.fn((..._args: unknown[]) => fundingAwardsLimitMock());
const fundingAwardsEqMock = vi.fn((..._args: unknown[]) => ({ order: fundingAwardsOrderMock }));
// The column list is a recorded argument, not a detail: a Supabase select string
// is never checked against the schema, so a column this page stops asking for
// simply arrives as `undefined` with nothing failing anywhere.
const fundingAwardsSelectMock = vi.fn((_columns: string, options?: FundingSelectOptions) => ({
  eq: (...args: unknown[]) => {
    const query = fundingAwardsEqMock(...args);
    return { order: (...orderArgs: unknown[]) => countedFundingRead(query.order(...orderArgs), options) };
  },
}));

const fundingOpportunitiesLimitMock = vi.fn();
const fundingOpportunitiesOrderMock = vi.fn((..._args: unknown[]) => fundingOpportunitiesLimitMock());
const fundingOpportunitiesEqMock = vi.fn((..._args: unknown[]) => ({ order: fundingOpportunitiesOrderMock }));
const fundingOpportunitiesSelectMock = vi.fn((_columns: string, options?: FundingSelectOptions) => ({
  eq: (...args: unknown[]) => {
    const query = fundingOpportunitiesEqMock(...args);
    return { order: (...orderArgs: unknown[]) => countedFundingRead(query.order(...orderArgs), options) };
  },
}));

const datasetsInMock = vi.fn();
const datasetsSelectMock = vi.fn(() => ({ in: datasetsInMock }));

const connectorsInMock = vi.fn();
const connectorsSelectMock = vi.fn(() => ({ in: connectorsInMock }));

// Project-linked crash acquisitions, hoisted out of the `fromMock` table switch
// so ONE named read can be made to fail. A mocked client hands back its fixture
// whatever is asked of it, which is precisely why this defect class shipped
// undetected: a harness that cannot fail a specific read cannot see the bug.
const safetyIngestsLimitMock = vi.fn();
const crashQuery = {
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: safetyIngestsLimitMock,
};
const safetyIngestsSelectMock = vi.fn(() => crashQuery);

const aerialMissionsOrderMock = vi.fn();
const aerialMissionsEqMock = vi.fn(() => ({ order: aerialMissionsOrderMock }));
const aerialMissionsSelectMock = vi.fn(() => ({ eq: aerialMissionsEqMock }));

const aerialPackagesOrderMock = vi.fn();
const aerialPackagesInMock = vi.fn(() => ({ order: aerialPackagesOrderMock }));
const aerialPackagesSelectMock = vi.fn(() => ({ in: aerialPackagesInMock }));

// The documents lane reads every Document Library source with the chain
// select→eq(workspace)→eq(project)→order→limit. Each source keeps its own limit
// mock so ONE source's read can be seeded or failed — a harness that cannot
// fail a specific read cannot see the read-failure-as-absence defect class.
// The kb chain additionally records its eq bindings, so a test can prove the
// lane threads THIS page's project id rather than hardcoding one.
const kbHeadCountEqMock = vi.fn<
  () => Promise<{ count: number | null; error: { message: string } | null }>
>(async () => ({ count: 0, error: null }));
const kbLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));
const kbLibraryOrderMock = vi.fn(() => ({ limit: kbLibraryLimitMock }));
const kbLibraryProjectEqMock = vi.fn((_column: string, _value: string) => ({ order: kbLibraryOrderMock }));
const kbLibraryWorkspaceEqMock = vi.fn((_column: string, _value: string) => ({ eq: kbLibraryProjectEqMock }));
const kbEstimateSingleMock = vi.fn<() => Promise<{ data: Record<string, unknown> | null; error: null }>>();
const kbEstimateProjectEqMock = vi.fn((_column: string, _value: string) => ({ maybeSingle: kbEstimateSingleMock }));
const kbEstimateWorkspaceEqMock = vi.fn((_column: string, _value: string) => ({ eq: kbEstimateProjectEqMock }));
const kbEstimateIdEqMock = vi.fn((_column: string, _value: string) => ({ eq: kbEstimateWorkspaceEqMock }));
const reportArtifactsLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));
// report_artifacts' first `.eq()` off select belongs to the library (the packet
// enrichment goes `.in()`), so the continuation is eq(project)→order→limit.
const reportArtifactsLibraryEqMock = vi.fn(() => ({
  eq: vi.fn(() => ({ order: vi.fn(() => ({ limit: reportArtifactsLibraryLimitMock })) })),
}));
const grantExportsLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));
const invoicesLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));
// client_invoices' library read arrives as the SECOND `.eq()` (the first is
// shared with the budget loader), so its continuation is order→limit.
const clientInvoicesLibraryEqMock = vi.fn(() => ({
  order: vi.fn(() => ({ limit: invoicesLibraryLimitMock })),
}));
const aerialImageryLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));
const aerialCustodyLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));
const modelRunArtifactsLibraryLimitMock = vi.fn<() => Promise<ProjectReadResult>>(async () => ({ data: [], error: null }));

/** One library-source read chain: eq(workspace)→eq(project)→order→limit. */
function libraryReadChain(limitMock: () => Promise<ProjectReadResult>) {
  return {
    eq: vi.fn(() => ({
      eq: vi.fn(() => ({ order: vi.fn(() => ({ limit: limitMock })) })),
    })),
  };
}

const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const buildProjectControlsSummaryMock = vi.fn();
const summarizeBillingInvoiceRecordsMock = vi.fn();
const buildProjectStageGateSummaryMock = vi.fn();

const fromMock = vi.fn((table: string) => {
  if (table === "workspace_members") {
    return { select: projectMembershipSelectMock };
  }
  if (table === "projects") {
    return { select: projectSelectMock };
  }
  if (table === "workspaces") {
    return { select: workspaceSelectMock };
  }
  if (table === "runs") {
    return { select: runsSelectMock };
  }
  if (table === "model_runs") {
    return { select: modelRunsSelectMock };
  }
  if (table === "modeling_claim_decisions") {
    return { select: claimDecisionsSelectMock };
  }
  if (table === "kb_documents") {
    // Two readers share this table: the posture header's head-count
    // (select {head:true}→eq→await) and the documents lane's library read
    // (select→eq(workspace)→eq(project)→order→limit).
    return {
      select: vi.fn((_columns: string, options?: { head?: boolean }) =>
        options?.head ? { eq: kbHeadCountEqMock } : {
          eq: (column: string, value: string) => column === "id"
            ? kbEstimateIdEqMock(column, value)
            : kbLibraryWorkspaceEqMock(column, value),
        }
      ),
    };
  }
  if (table === "funding_opportunity_application_exports") {
    return { select: vi.fn(() => libraryReadChain(grantExportsLibraryLimitMock)) };
  }
  if (table === "aerial_imagery") {
    return { select: vi.fn(() => libraryReadChain(aerialImageryLibraryLimitMock)) };
  }
  if (table === "aerial_artifact_custody") {
    return { select: vi.fn(() => libraryReadChain(aerialCustodyLibraryLimitMock)) };
  }
  if (table === "model_run_artifacts") {
    return { select: vi.fn(() => libraryReadChain(modelRunArtifactsLibraryLimitMock)) };
  }
  if (table === "model_run_kpis") {
    return { select: modelRunKpisSelectMock };
  }
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "scenario_sets") {
    return { select: scenarioSetsSelectMock };
  }
  if (table === "scenario_entries") {
    return { select: scenarioEntriesSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "report_runs") {
    return { select: reportRunsSelectMock };
  }
  if (table === "engagement_campaigns") {
    return { select: engagementCampaignsSelectMock };
  }
  if (table === "engagement_campaign_projects") {
    return { select: campaignProjectsSelectMock };
  }
  if (table === "engagement_items") {
    return { select: engagementItemsSelectMock };
  }
  if (table === "stage_gate_decisions") {
    return { select: stageGateSelectMock };
  }
  if (table === "project_milestones") {
    return { select: milestonesSelectMock };
  }
  if (table === "project_submittals") {
    return { select: submittalsSelectMock };
  }
  if (table === "project_deliverables") {
    return { select: deliverablesSelectMock };
  }
  if (table === "project_spend_entries") {
    return { select: spendEntriesSelectMock };
  }
  if (table === "invoicing_engagements") {
    return {select:(projection:string)=>{expect(projection).toBe("id,title,engagement_kind");return {eq:()=>({eq:()=>({order:()=>({range:async()=>({data:[],error:null})})})})};}};
  }
  if (table === "client_invoices") {
    return { select: clientInvoicesSelectMock };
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
  if (table === "billing_invoice_records") {
    return { select: invoicesSelectMock };
  }
  if (table === "data_dataset_project_links") {
    return { select: datasetLinksSelectMock };
  }
  if (table === "project_rtp_cycle_links") {
    return { select: projectRtpLinksSelectMock };
  }
  if (table === "rtp_cycles") {
    return { select: rtpCyclesSelectMock };
  }
  if (table === "project_funding_profiles") {
    return { select: projectFundingProfileSelectMock };
  }
  if (table === "funding_awards") {
    return { select: fundingAwardsSelectMock };
  }
  if (table === "funding_opportunities") {
    return { select: fundingOpportunitiesSelectMock };
  }
  if (table === "data_datasets") {
    return { select: datasetsSelectMock };
  }
  if (table === "data_connectors") {
    return { select: connectorsSelectMock };
  }
  if (table === "aerial_missions") {
    return { select: aerialMissionsSelectMock };
  }
  if (table === "aerial_evidence_packages") {
    return { select: aerialPackagesSelectMock };
  }
  if (table === "aerial_project_posture") {
    // Cached posture now lives in its own aerial-owned table; no cached row here.
    return {
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: null, error: null })),
        })),
      })),
    };
  }
  if (table === "safety_crash_ingests") {
    return { select: safetyIngestsSelectMock };
  }
  if (table === "project_corridors") {
    // Corridors drawn on the cartographic backdrop for this project.
    return {
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          order: vi.fn(async () => ({ data: [], error: null })),
        })),
      })),
    };
  }

  // The horizon periods of the plans this project is linked to, offered when
  // recording what the project costs in each plan. Shape: .select().in().order()
  if (table === "rtp_horizon_bands") {
    return {
      select: () => ({
        in: () => ({
          order: async () => ({ data: [], error: null }),
        }),
      }),
    };
  }

  throw new Error(`Unexpected table: ${table}`);
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
  // The project record editor is a client component mounted on this page and
  // navigates after a delete, so rendering the page needs a router.
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, scroll, ...props }: ComponentPropsWithoutRef<"a"> & { href: string; scroll?: boolean }) => (
    <a href={href} data-scroll={scroll} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: (...args: unknown[]) => createServiceRoleClientMock(...args),
}));

/** Which runs a project may cite is settled in a-gate-decision-cites-only-its-own-project.test.ts. */
const citableRunsMock = vi.fn(async (_client: unknown, _project: { id: string; workspace_id: string }, _kind: string) =>
  ({ data: [] as unknown[], error: null }));
vi.mock("@/lib/stage-gates/project-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stage-gates/project-runs")>()),
  readCitableProjectRuns: (...args: Parameters<typeof citableRunsMock>) => citableRunsMock(...args),
  readCitedRuns: async (_client: unknown, workspaceId: string, cited: Array<{ kind: string; id: string } | null>) => ({
    data: Object.fromEntries(cited.flatMap((run) => (run ? [[`${run.kind}:${run.id}`, { title: `${workspaceId} ${run.kind}`, href: "/run" }]] : []))),
    error: null,
  }),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadWorkspaceContext: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

vi.mock("@/components/workspaces/workspace-membership-required", () => ({
  WorkspaceMembershipRequired: () => <div data-testid="workspace-membership-required" />,
}));

vi.mock("@/components/projects/project-record-composer", () => ({
  // Observe the actual page's offered types without duplicating composer buttons.
  ProjectRecordComposer: ({ recordTypes, awards }: { recordTypes?: readonly string[]; awards?: Array<{ id: string; title: string }> }) => (
    <div data-testid="project-record-composer" data-record-types={recordTypes?.join(",")} data-awards={JSON.stringify(awards)} />
  ),
}));

vi.mock("@/components/projects/project-rtp-linker", () => ({
  ProjectRtpLinker: ({ safetyNotice, safetyEvidence }: {
    safetyNotice: string | null; safetyEvidence: { ingestId: string } | null;
  }) => <div data-testid="project-rtp-linker" data-crash-id={safetyEvidence?.ingestId} data-crash-notice={safetyNotice} />,
}));

vi.mock("@/components/projects/project-funding-profile-editor", () => ({
  ProjectFundingProfileEditor: () => <div data-testid="project-funding-profile-editor" />,
}));

// Carries a Mapbox picker and a router; the panel's own behavior is covered by
// src/test/project-map-presence-routes.test.ts and the local spine smoke.
vi.mock("@/components/projects/project-map-presence", () => ({
  ProjectMapPresence: () => <div data-testid="project-map-presence" />,
}));

vi.mock("@/components/projects/project-funding-award-creator", () => ({
  ProjectFundingAwardCreator: () => <div data-testid="project-funding-award-creator" />,
}));

vi.mock("@/components/projects/project-spend-entry-form", () => ({
  ProjectSpendEntryForm: () => <div data-testid="project-spend-entry-form" />,
}));

vi.mock("@/components/aerial/aerial-mission-creator", () => ({
  AerialMissionCreator: () => <div data-testid="aerial-mission-creator" />,
}));

vi.mock("@/components/aerial/aerial-evidence-package-creator", () => ({
  AerialEvidencePackageCreator: () => <div data-testid="aerial-evidence-package-creator" />,
}));

vi.mock("@/components/aerial/aerial-mission-status-editor", () => ({
  AerialMissionStatusEditor: ({ currentStatus }: { currentStatus: string }) => (
    <div data-testid="aerial-mission-status-editor">{currentStatus}</div>
  ),
}));

vi.mock("@/components/programs/funding-opportunity-decision-controls", () => ({
  FundingOpportunityDecisionControls: () => <div data-testid="funding-opportunity-decision-controls" />,
}));

vi.mock("@/lib/projects/controls", () => ({
  buildProjectControlsSummary: (...args: unknown[]) => buildProjectControlsSummaryMock(...args),
}));

vi.mock("@/lib/invoicing/invoice-records", async () => {
  // Partial mock: the budget lib pulls parseCurrencyAmount from this module
  // and must get the real one; only the invoice summarizer is stubbed.
  const actual = await vi.importActual<typeof import("@/lib/invoicing/invoice-records")>(
    "@/lib/invoicing/invoice-records"
  );
  return {
    ...actual,
    summarizeBillingInvoiceRecords: (...args: unknown[]) => summarizeBillingInvoiceRecordsMock(...args),
  };
});

vi.mock("@/lib/stage-gates/summary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stage-gates/summary")>()),
  buildProjectStageGateSummary: (...args: unknown[]) => buildProjectStageGateSummaryMock(...args),
}));

vi.mock("@/lib/operations/workspace-summary", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations/workspace-summary")>("@/lib/operations/workspace-summary");
  return {
    ...actual,
    loadWorkspaceOperationsSummaryForWorkspace: (...args: unknown[]) =>
      loadWorkspaceOperationsSummaryForWorkspaceMock(...args),
  };
});

import ProjectDetailPage from "@/app/(app)/projects/[projectId]/page";
import { ProjectActivityTimeline } from "@/app/(app)/projects/[projectId]/_components/project-activity-timeline";
import { ProjectOverviewTab } from "@/app/(app)/projects/[projectId]/_components/project-overview-tab";
import { ProjectDeliveryBoard } from "@/app/(app)/projects/[projectId]/_components/project-delivery-board";
import { ProjectEstimatedCostEditor } from "@/components/projects/project-estimated-cost-editor";
import { ProjectBudgetEditor } from "@/components/projects/project-budget-editor";
import { ProjectFundingPanel } from "@/app/(app)/projects/[projectId]/_components/project-funding-panel";
import { ProjectMapPresencePanel } from "@/app/(app)/projects/[projectId]/_components/project-map-presence-panel";
import { ProjectDocumentsPanel } from "@/app/(app)/projects/[projectId]/_components/project-documents-panel";
import { ProjectRiskAndDecisionLog } from "@/app/(app)/projects/[projectId]/_components/project-risk-decision-log";
import { StateBlock } from "@/components/ui/state-block";
import { ProjectEvidenceAndActivity } from "@/app/(app)/projects/[projectId]/_components/project-evidence-activity";
import { ProjectRecordComposer } from "@/components/projects/project-record-composer";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { SUBMITTAL_AWARD_SELECT } from "@/lib/projects/submittal-award";

/** How many of a component the server page composed, including inactive tabs. */
function pageCountOf(node: ReactNode, component: unknown): number {
  let count = 0;
  function visit(child: ReactNode) {
    if (Array.isArray(child)) {
      child.forEach(visit);
    } else if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === component) count += 1;
      visit(child.props.children);
    }
  }
  visit(node);
  return count;
}

/** Inspect the actual server page's composed props, including inactive tabs. */
function pagePropsFor(node: ReactNode, component: unknown): Record<string, unknown> {
  const matches: Record<string, unknown>[] = [];
  function visit(child: ReactNode) {
    if (Array.isArray(child)) {
      child.forEach(visit);
    } else if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === component) matches.push(child.props);
      visit(child.props.children);
    }
  }
  visit(node);
  expect(matches, "one composed page component").toHaveLength(1);
  return matches[0];
}

/**
 * The page is URL-tabbed and this file renders only the open tab (`helpers/open-tab-only`), so a test
 * names the tab whose content it asserts on. With no tab the page opens
 * "overview": the posture header, report freshness, the crosslink board, the
 * readiness rollup and stage gates. "delivery" holds milestones, submittals and
 * deliverables; "funding" holds awards, opportunities, reimbursement invoices
 * and the budget panel; "evidence" holds datasets, runs, aerial evidence and
 * documents; "record" holds risks, issues, decisions and meetings. The page
 * banner ("Partial project data unavailable") sits above the tab strip and
 * shows on every tab.
 */
type ProjectTab = "overview" | "delivery" | "funding" | "evidence" | "record";
const PROJECT_TABS: readonly ProjectTab[] = ["overview", "delivery", "funding", "evidence", "record"];

async function renderPage(tab?: ProjectTab) {
  render(
    await ProjectDetailPage({
      params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve(tab ? { tab } : {}),
    })
  );
}

/** Unmount whatever is rendered and render the page again on `tab`. */
async function rerenderOnTab(tab: ProjectTab) {
  cleanup();
  await renderPage(tab);
}

/**
 * For an absence the old single-scroll page asserted across EVERY panel: render
 * each tab in turn, so the claim still covers the whole record.
 */
async function expectOnEveryTab(assertion: (tab: ProjectTab) => void) {
  for (const tab of PROJECT_TABS) {
    await rerenderOnTab(tab);
    assertion(tab);
  }
}

function expectLinkByHref(name: RegExp, href: string) {
  const link = screen
    .getAllByRole("link", { name })
    .find((element) => element.getAttribute("href") === href);

  expect(link).toBeDefined();
  expect(link).toHaveAttribute("href", href);
}

// Comparable inputs do not establish adopting authority or legal applicability.
const REPORT_JURISDICTION_INPUT = {
  id: "70000000-0000-4000-8000-000000000001",
  jurisdiction_context: {
    version: 1, state: "unresolved", entries: [],
    recordedBy: "99999999-9999-4999-8999-999999999999",
    recordedAt: "2026-03-28T18:00:00.000Z",
  },
};

/** Keep absent history and invalid retained custody distinct from a current fingerprint. */
function retainedReportJurisdiction(baseline: "current" | "missing" | "invalid") {
  if (baseline === "missing") return {};
  const snapshot = buildProjectJurisdictionReadinessExportPayload(
    REPORT_JURISDICTION_INPUT, jurisdictionReadinessRegistrySha256(),
  );
  return { jurisdictionReadiness: baseline === "invalid"
    ? { ...snapshot, payloadSha256: "f".repeat(64) }
    : snapshot };
}

describe("ProjectDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectRtpLinksOrderMock.mockReset();
    rtpCyclesOrderMock.mockReset();
    kbEstimateSingleMock.mockResolvedValue({ data: null, error: null });

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    createServiceRoleClientMock.mockImplementation(() => serviceRoleClientStub());
    rosterCallerMock.mockResolvedValue({ data: { user_id: "user-1" }, error: null });
    rosterMembersMock.mockResolvedValue({
      data: [
        { user_id: "user-1", role: "owner" },
        { user_id: "user-2", role: "member" },
      ],
      error: null,
    });
    rosterGetUserByIdMock.mockImplementation(async (id: string) => ({
      data: { user: { email: id === "user-2" ? "priya@example.gov" : "lead@example.gov" } },
    }));

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "owner" },
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot" },
    });

    projectMembershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });

    projectSingleMock.mockResolvedValue({
      data: {
        jurisdiction_context: null,
        id: "70000000-0000-4000-8000-000000000001",
        workspace_id: "workspace-1",
        name: "Downtown Mobility Plan",
        summary: "Planning effort focused on corridor safety and access.",
        status: "active",
        plan_type: "corridor_plan",
        delivery_phase: "analysis",
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T21:10:00.000Z",
      },
      error: null,
    });

    workspaceSingleMock.mockResolvedValue({
      data: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
        slug: "openplan-qa",
        stage_gate_template_id: "ca_stage_gates_v0_1",
        stage_gate_template_version: "0.1.0",
        created_at: "2026-03-28T18:00:00.000Z",
      },
      error: null,
    });

    runsLimitMock.mockResolvedValue({ data: [], error: null });
    modelRunsProjectLimitMock.mockResolvedValue({ data: [], error: null });
    reportArtifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            sourceContext: {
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
                      updatedAt: "2026-03-28T19:30:00.000Z",
                    },
                  ],
                },
              ],
              evidenceChainSummary: {
                linkedRunCount: 2,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 3,
                totalProjectRecordCount: 5,
                engagementLabel: "Active",
                engagementItemCount: 9,
                engagementReadyForHandoffCount: 4,
                stageGateLabel: "Hold present",
                stageGatePassCount: 1,
                stageGateHoldCount: 1,
                stageGateBlockedGateLabel:
                  "G02 · Agreements, Procurement, and Civil Rights Setup",
              },
            },
          },
        },
        {
          report_id: "report-2",
          generated_at: "2026-03-28T19:00:00.000Z",
          metadata_json: {
            sourceContext: {
              evidenceChainSummary: {
                linkedRunCount: 1,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 2,
                totalProjectRecordCount: 3,
                engagementLabel: "Active",
                engagementItemCount: 4,
                engagementReadyForHandoffCount: 4,
                stageGateLabel: "Complete",
                stageGatePassCount: 2,
                stageGateHoldCount: 0,
                stageGateBlockedGateLabel: null,
              },
            },
          },
        },
      ],
      error: null,
    });
    reportRunsInMock.mockResolvedValue({ data: [], error: null });
    campaignProjectsEqMock.mockResolvedValue({ data: [], error: null });
    engagementCampaignsLimitMock.mockResolvedValue({ data: [], error: null });
    engagementItemsLimitMock.mockResolvedValue({ data: [], error: null });
    stageGateLimitMock.mockResolvedValue({ data: [], error: null, count: 0 });
    milestonesLimitMock.mockResolvedValue({ data: [], error: null });
    submittalsLimitMock.mockResolvedValue({ data: [], error: null });
    deliverablesLimitMock.mockResolvedValue({ data: [], error: null });
    projectBudgetMaybeSingleMock.mockResolvedValue({ data: { budget_amount: null }, error: null });
    spendEntriesLimitMock.mockResolvedValue({ data: [], error: null });
    clientInvoicesLimitMock.mockResolvedValue({ data: [], error: null });
    risksLimitMock.mockResolvedValue({ data: [], error: null });
    issuesLimitMock.mockResolvedValue({ data: [], error: null });
    decisionsLimitMock.mockResolvedValue({ data: [], error: null });
    budgetClearLookupMock.mockResolvedValue({ data: null, error: null });
    meetingsLimitMock.mockResolvedValue({ data: [], error: null });
    invoicesLimitMock.mockResolvedValue({ data: [], error: null });
    datasetLinksOrderMock.mockResolvedValue({ data: [], error: null });
    projectRtpLinksOrderMock.mockResolvedValue({ data: [], count: 0, error: null });
    rtpCyclesOrderMock.mockResolvedValue({ data: [], count: 0, error: null });
    projectFundingProfileLimitMock.mockResolvedValue({ data: [], count: 0, error: null });
    fundingAwardsLimitMock.mockResolvedValue({ data: [], error: null });
    // Reset per test: the money and obligation tests below seed these.
    awardInvoicesLimitMock.mockResolvedValue({ data: [], error: null });
    obligationMilestonesEqMock.mockResolvedValue({ data: [], error: null });
    fundingOpportunitiesLimitMock.mockResolvedValue({ data: [], error: null });
    datasetsInMock.mockResolvedValue({ data: [], error: null });
    connectorsInMock.mockResolvedValue({ data: [], error: null });
    aerialMissionsOrderMock.mockResolvedValue({ data: [], error: null });
    aerialPackagesOrderMock.mockResolvedValue({ data: [], error: null });
    safetyIngestsLimitMock.mockReset().mockResolvedValue({ data: [], count: 0, error: null });
    kbHeadCountEqMock.mockResolvedValue({ count: 0, error: null });
    kbLibraryLimitMock.mockResolvedValue({ data: [], error: null });
    reportArtifactsLibraryLimitMock.mockResolvedValue({ data: [], error: null });
    grantExportsLibraryLimitMock.mockResolvedValue({ data: [], error: null });
    invoicesLibraryLimitMock.mockResolvedValue({ data: [], error: null });
    aerialImageryLibraryLimitMock.mockResolvedValue({ data: [], error: null });
    aerialCustodyLibraryLimitMock.mockResolvedValue({ data: [], error: null });
    modelRunArtifactsLibraryLimitMock.mockResolvedValue({ data: [], error: null });

    reportsLimitMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001",
          title: "Downtown Safety Packet",
          summary: "Packet with corridor safety recommendations.",
          report_type: "project_status",
          status: "generated",
          updated_at: "2026-03-28T21:10:00.000Z",
          generated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001",
          title: "Board Packet",
          summary: null,
          report_type: "board_packet",
          status: "generated",
          updated_at: "2026-03-28T19:00:00.000Z",
          generated_at: "2026-03-28T19:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      count: 2,
      error: null,
    });

    scenarioSetsLimitMock.mockResolvedValue({
      data: [
        {
          id: "scenario-set-1",
          title: "Downtown alternatives",
          status: "active",
          planning_question: "Which safety package should advance?",
          updated_at: "2026-03-28T19:30:00.000Z",
        },
      ],
      error: null,
    });

    scenarioRuns.mockResolvedValue({
      data: ["run-1", "run-2"].map(id => ({ id, title: id, corridor_geojson: area, metrics: { equityScore: 50 } })),
      error: null,
    });
    scenarioEntriesInMock.mockResolvedValue({
      data: [
        {
          id: "scenario-entry-1",
          scenario_set_id: "scenario-set-1",
          entry_type: "baseline",
          status: "ready",
          attached_run_id: "run-1",
        },
        {
          id: "scenario-entry-2",
          scenario_set_id: "scenario-set-1",
          entry_type: "alternative",
          status: "ready",
          attached_run_id: "run-2",
        },
      ],
      error: null,
    });

    buildProjectControlsSummaryMock.mockReturnValue({
      controlHealth: "attention",
      milestoneCount: 0,
      completedMilestoneCount: 0,
      blockedMilestoneCount: 0,
      pendingSubmittalCount: 0,
      overdueSubmittalCount: 0,
      overdueMilestoneCount: 0,
      nextMilestone: null,
      nextSubmittal: null,
      deadlineSummary: {
        totalCount: 0,
        overdueCount: 0,
        upcomingCount: 0,
        withReviewerCount: 0,
        nextDeadline: null,
        items: [],
      },
      recommendedNextAction: {
        label: "No immediate controls action",
        detail: "Controls are clear right now.",
        tone: "info",
        targetId: null,
        targetRowId: null,
      },
      attentionSummary: {
        reportPackets: { count: 0, targetId: null, targetRowId: null },
        blockedMilestones: { count: 0, targetId: null, targetRowId: null },
        overdueMilestones: { count: 0, targetId: null, targetRowId: null },
        overdueSubmittals: { count: 0, targetId: null, targetRowId: null },
        overdueInvoices: { count: 0, targetId: null, targetRowId: null },
      },
    });

    summarizeBillingInvoiceRecordsMock.mockReturnValue({
      outstandingNetAmount: 0,
      submittedCount: 0,
      totalCount: 0,
      paidNetAmount: 0,
      overdueCount: 0,
      totalNetAmount: 0,
    });

    buildProjectStageGateSummaryMock.mockReturnValue({
      templateId: "ca_stage_gates_v0_1",
      templateName: "Test stage-gate template",
      templateVersion: "0.1.0",
      jurisdiction: "CA",
      jurisdictionLabel: "Test jurisdiction",
      totalGateCount: 0,
      passCount: 0,
      holdCount: 0,
      notStartedCount: 0,
      unknownCount: 0,
      // The board branches on this before printing any count: an unreadable
      // decision log must not render as zero recorded decisions.
      decisionsRead: { readable: true },
      nextGate: null,
      blockedGate: null,
      gates: [],
    });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      posture: "stable",
      headline: "Everything is queued correctly",
      detail: "No workspace-wide follow-up is currently blocking the project spine.",
      counts: {
        projects: 1,
        activeProjects: 1,
        plans: 0,
        plansNeedingSetup: 0,
        programs: 0,
        activePrograms: 0,
        reports: 2,
        reportRefreshRecommended: 1,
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
        queueDepth: 0,
      },
      nextCommand: null,
      commandQueue: [],
      fullCommandQueue: [],
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
      rpc: budgetRpcMock,
    });
  });


  describe("deliverable availability across the real page composition", () => {
    it.each([
      ["pending snapshot", { data: null, error: { code: "PGRST202", message: "Could not find the function public.project_budget_inputs_v1(p_project_id) in the schema cache" } }, "pending"],
      ["denied snapshot", { data: null, error: { code: "42501", message: "permission denied for function public.project_budget_inputs_v1" } }, "unreadable"],
      ["malformed snapshot", { data: {}, error: null }, "unreadable"],
      ["pending deliverable source", { data: projectBudgetSnapshotFixture({ project_deliverables: { data: null,
        error: { code: "42P01", message: 'relation "public.project_deliverables" does not exist' } } }, undefined, "70000000-0000-4000-8000-000000000001"), error: null }, "pending"],
      ["denied deliverable source", { data: projectBudgetSnapshotFixture({ project_deliverables: { data: null,
        error: { code: "42501", message: "permission denied for table project_deliverables" } } }, undefined, "70000000-0000-4000-8000-000000000001"), error: null }, "unreadable"],
    ] as const)("withholds false counts and empty actions for %s", async (_label, answer, state) => {
      budgetRpcMock.mockResolvedValueOnce(answer);
      await renderPage("overview");
      const card = screen.getByText("Deliverables", { selector: ".module-summary-label" }).closest(".module-summary-card") as HTMLElement;
      expect(within(card).getByText("Unavailable")).toBeInTheDocument();
      expect(within(card).queryByText("0")).toBeNull();
      expect(within(card).getByText(state === "pending" ? /setup is pending/ : /source could not be read/)).toBeInTheDocument();

      budgetRpcMock.mockResolvedValueOnce(answer);
      await rerenderOnTab("delivery");
      expect(screen.getByTestId("project-record-composer")).toHaveAttribute("data-record-types", "milestone,submittal");
      const board = document.getElementById("project-deliverables") as HTMLElement;
      expect(within(board).queryByText(/No deliverables yet/)).toBeNull();
      expect(within(board).queryByRole("link", { name: "Add a deliverable" })).toBeNull();
      expect(within(board).queryByLabelText("Percent complete")).toBeNull();
      expect(within(board).queryByLabelText("Budget (not to exceed)")).toBeNull();
      expect(within(board).getByText(state === "pending" ? /Apply the pending project input migration/ : /Deliverables could not be read/)).toBeInTheDocument();

      budgetRpcMock.mockResolvedValueOnce(answer);
      await rerenderOnTab("record");
      expect(screen.getByText(/This feed may be incomplete/)).toBeInTheDocument();
      expect(screen.queryByText("No project activity yet.")).toBeNull();

      budgetRpcMock.mockResolvedValueOnce(answer);
      await rerenderOnTab("funding");
      const budget = document.getElementById("project-budget-pace") as HTMLElement;
      expect(within(budget).queryByText(/No deliverables recorded yet/)).toBeNull();
      expect(within(budget).queryByRole("combobox")).toBeNull();
      expect(within(budget).queryByText("$0")).toBeNull();
      expect(screen.queryByLabelText("Budget amount")).toBeNull();
      expect(budgetRpcMock).toHaveBeenCalledWith("project_budget_inputs_v1", { p_project_id: "70000000-0000-4000-8000-000000000001" });
      expect(deliverablesSelectMock).not.toHaveBeenCalled();
    });

    it("preserves a genuinely empty deliverable count and Add workflow", async () => {
      await renderPage("overview");
      const card = screen.getByText("Deliverables", { selector: ".module-summary-label" }).closest(".module-summary-card") as HTMLElement;
      expect(within(card).getByText("0")).toBeInTheDocument();
      await rerenderOnTab("delivery");
      expect(screen.getByTestId("project-record-composer")).toHaveAttribute("data-record-types", "milestone,submittal,deliverable");
      const board = document.getElementById("project-deliverables") as HTMLElement;
      expect(within(board).getByText(/No deliverables yet/)).toBeInTheDocument();
      expect(within(board).getByRole("link", { name: "Add a deliverable" })).toHaveAttribute("href", "#deliverable-add");
      expect(screen.queryByText(/Deliverables could not be read/)).toBeNull();
    });
  });

  it("offers the project budget on the Funding tab with the amount already saved", async () => {
    budgetRpcMock.mockResolvedValueOnce({ data: projectBudgetSnapshotFixture({
      projects: { data: { budget_amount: "500000.50" }, error: null },
    }, undefined, "70000000-0000-4000-8000-000000000001"), error: null });
    await renderPage("funding");
    expect(screen.getByLabelText("Budget amount")).toHaveValue("500000.5");
    expect(screen.getByLabelText("Reason for the change")).toBeInTheDocument();
  });

  it("threads the saved estimate source through the page and real documents loader", async () => {
    const sourceId = "22222222-2222-4222-8222-222222222222";
    projectSingleMock.mockResolvedValueOnce({ data: {
      id: "70000000-0000-4000-8000-000000000001", workspace_id: "workspace-1", name: "Estimate source case", status: "active",
      jurisdiction_context: null, plan_type: "corridor_plan", delivery_phase: "analysis",
      created_at: "2026-10-18", updated_at: "2026-10-18",
      estimated_cost_amount: "4200000", estimated_cost_currency: "USD",
      estimated_cost_basis_year: null, estimated_cost_source_document_id: sourceId,
    }, error: null });
    kbLibraryLimitMock.mockResolvedValueOnce({ data: Array.from({ length: 20 }, (_, index) => ({
      id: `recent-${index}`, project_id: "70000000-0000-4000-8000-000000000001", title: `Recent ${index}`, status: "ready",
    })), error: null });
    kbEstimateSingleMock.mockResolvedValueOnce({ data: {
      id: sourceId, project_id: "70000000-0000-4000-8000-000000000001", title: "Saved supporting estimate.csv", status: "ready",
      storage_ref: `storage://kb-documents/workspace-1/${sourceId}/estimate.csv`,
    }, error: null });

    const page = await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) });
    const props = pagePropsFor(page, ProjectEstimatedCostEditor);
    expect(props.estimateSource, "saved estimate source reaches editor through actual page and loader").toMatchObject({
      status: "readable", entry: {
        id: sourceId, projectId: "70000000-0000-4000-8000-000000000001", title: "Saved supporting estimate.csv",
        downloadHref: `/api/knowledge-base/documents/${sourceId}/download`,
      },
    });
    expect(props.documents).toHaveLength(20);
    expect(props.documents).not.toContainEqual(expect.objectContaining({ id: sourceId }));
    expect(kbEstimateIdEqMock).toHaveBeenCalledExactlyOnceWith("id", sourceId);
    expect(kbEstimateWorkspaceEqMock).toHaveBeenCalledExactlyOnceWith("workspace_id", "workspace-1");
    expect(kbEstimateProjectEqMock).toHaveBeenCalledExactlyOnceWith("project_id", "70000000-0000-4000-8000-000000000001");
  });

  describe("project workspace permission props", () => {
    it.each([
      { label: "active viewer and project owner", activeRole: "viewer", projectRole: "owner", sameWorkspace: false, writable: true },
      { label: "active owner and project viewer", activeRole: "owner", projectRole: "viewer", sameWorkspace: false, writable: false },
      { label: "active viewer and project admin", activeRole: "viewer", projectRole: "admin", sameWorkspace: false, writable: true },
      { label: "active viewer and project member", activeRole: "viewer", projectRole: "member", sameWorkspace: false, writable: true },
      { label: "same workspace owner", activeRole: "owner", projectRole: "owner", sameWorkspace: true, writable: true },
      { label: "same workspace viewer", activeRole: "viewer", projectRole: "viewer", sameWorkspace: true, writable: false },
      { label: "missing membership", activeRole: "owner", projectRole: null, sameWorkspace: false, writable: false },
      { label: "missing role", activeRole: "owner", projectRole: undefined, sameWorkspace: false, writable: false },
      { label: "unknown role", activeRole: "owner", projectRole: "unexpected-role", sameWorkspace: false, writable: false },
      { label: "read error with stale owner data", activeRole: "owner", projectRole: "owner", sameWorkspace: false, writable: false, readError: true },
    ])("uses the project role for $label", async ({ activeRole, projectRole, sameWorkspace, writable, readError }) => {
      const activeMembership = { workspace_id: sameWorkspace ? "workspace-1" : "workspace-active", role: activeRole };
      loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: activeMembership });
      projectMembershipMaybeSingleMock.mockResolvedValue({
        data: projectRole === null ? null : { role: projectRole },
        error: readError ? { message: "membership read unavailable" } : null,
      });

      const page = await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) });
      const overview = pagePropsFor(page, ProjectOverviewTab);
      const posture = overview.postureHeader as { canWriteProjects: boolean };
      expect({
        posture: posture.canWriteProjects,
        stageGate: overview.canRecordDecision,
        identity: overview.canWriteIdentity,
        delivery: pagePropsFor(page, ProjectDeliveryBoard).canWrite,
        cost: pagePropsFor(page, ProjectEstimatedCostEditor).canWrite,
        budget: pagePropsFor(page, ProjectBudgetEditor).canWrite,
        funding: pagePropsFor(page, ProjectFundingPanel).canWriteAwards,
        map: pagePropsFor(page, ProjectMapPresencePanel).canWrite,
        documents: pagePropsFor(page, ProjectDocumentsPanel).canGenerateEvidenceBundle,
        record: pagePropsFor(page, ProjectRiskAndDecisionLog).canWrite,
        evidence: pagePropsFor(page, ProjectEvidenceAndActivity).canWrite,
        composers: pageCountOf(page, ProjectRecordComposer),
        readOnlyNote: pageCountOf(page, ReadOnlyAccessNote),
      }, "project workspace permission props").toEqual({
        posture: writable, stageGate: writable, identity: writable, delivery: writable,
        cost: writable, budget: writable, funding: writable, map: writable, documents: writable, record: writable,
        evidence: writable,
        // Milestones in Delivery, risks in Record: both composers or neither.
        composers: writable ? 2 : 0,
        // Said only of a known viewer, never of a role that could not be read.
        readOnlyNote: projectRole === "viewer" && !readError ? 1 : 0,
      });
      expect(projectMembershipSelectMock, "membership role projection").toHaveBeenCalledExactlyOnceWith("role");
      expect(projectMembershipWorkspaceEqMock, "project workspace filter").toHaveBeenCalledExactlyOnceWith("workspace_id", "workspace-1");
      expect(projectMembershipUserEqMock, "authenticated user filter").toHaveBeenCalledExactlyOnceWith("user_id", "user-1");
      expect(projectSingleMock.mock.invocationCallOrder[0], "RLS project read precedes membership read")
        .toBeLessThan(projectMembershipSelectMock.mock.invocationCallOrder[0]);
      expect(activeMembership, "active navigation membership stays unchanged").toEqual({
        workspace_id: sameWorkspace ? "workspace-1" : "workspace-active", role: activeRole,
      });
      expect(loadCurrentWorkspaceMembershipMock, "active workspace admission stays in place").toHaveBeenCalledExactlyOnceWith(expect.anything(), "user-1");
      if (readError) {
        expect(pagePropsFor(page, StateBlock).description, "membership read failure disclosure")
          .toContain("your role in this project's workspace");
      }
    });
  });

  it("renders a project that lives outside the newest-first current workspace", async () => {
    // The FIX: access is membership of the project's OWN workspace (enforced by
    // the projects_read RLS policy — here, the project select returning a row),
    // not equality with whichever workspace resolved as "current" newest-first.
    // The old equality gate stranded every project a member could read but that
    // was not their current workspace. The project lives in workspace-1; the
    // caller's current workspace is a different one they also belong to.
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({
      membership: { workspace_id: "workspace-other", role: "member" },
      workspace: { id: "workspace-other", name: "Other workspace", plan: "pilot" },
    });

    render(await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) }));

    // It renders (no notFound), and the page scopes to the PROJECT's workspace.
    expect(notFoundMock).not.toHaveBeenCalled();
    expect(workspaceEqMock).toHaveBeenCalledWith("id", "workspace-1");
    expect(document.querySelector(".module-page")).toHaveClass("min-w-0", "grid-cols-[minmax(0,1fr)]");
  });

  it("prints the project type as the Projects list does", async () => {
    await renderPage("overview");
    expect(screen.getByText("Type").closest(".module-record-chip")).toHaveTextContent("Corridor plan");
  });

  it("asks the database for geometry_ref on model_run_kpis (the run-level filter's load-bearing column)", async () => {
    // The KPI read fires only when a link cites an evidence run, so seed one.
    projectRtpLinksOrderMock.mockResolvedValueOnce({
      data: [{ ...rtpLink, evidence_model_run_id: "run-9" }], count: 1, error: null,
    });
    rtpCyclesOrderMock.mockResolvedValueOnce({ data: [rtpCycle], count: 1, error: null });
    render(await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) }));

    // The mocked client returns the fixture whatever columns are asked for,
    // and `!row.geometry_ref` passes on undefined — so dropping the column
    // from the .select() publishes corridor-slice KPIs as run-level evidence
    // with the suite green. The projection string is the artifact under test
    // (2026-08-03 review, top finding; same assertion on the public plan
    // page in rtp-evidence-citation-disclosure.test.tsx).
    const kpiSelects = modelRunKpisSelectMock.mock.calls.map((call) => String(call[0]));
    expect(kpiSelects.length).toBeGreaterThan(0);
    for (const columns of kpiSelects) {
      expect(columns).toContain("geometry_ref");
    }
  });

  it("shows a run's summary in plain sentences, without markup or instructions written for the AI", async () => {
    runsLimitMock.mockResolvedValue({
      data: [
        {
          id: "run-plain",
          title: "Corridor check",
          created_at: "2026-12-01T00:00:00.000Z",
          summary_text:
            "**Transit Access:** Not measured. Do not state or imply a transit stop count, density, or access tier for this corridor.",
          metrics: null,
        },
      ],
      error: null,
    });
    await renderPage("evidence");
    expect(screen.getAllByText("Transit Access: Not measured.").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/\*\*|Do not state or imply/);
  });

  it("shows a run's scores in at most three lines and all that was not measured, with a link to its result", async () => {
    const key = "Census figures need a Census API key and none is set.";
    runsLimitMock.mockResolvedValue({
      data: [{
        id: "run-long",
        title: "Harbor corridor",
        created_at: "2026-12-01T00:00:00.000Z",
        summary_text: [
          "Corridor Analysis Summary (census tracts not measured, population: not measured)", "",
          `Demographics: Not measured. ${key}`, `Commute Mode Share: Not measured. ${key}`,
          "Employment: ~40 jobs in the corridor area. Source: LODES.",
          "Safety (2022, 2023, Fatality Analysis Reporting System (FARS)): 21 fatal crashes, 26 fatalities.",
          "Equity (proxy screening): Not measured. No census tracts were read for this run.", "",
          "OpenPlan screening scores: Accessibility: withheld, Safety: 65/100, Equity: withheld. Overall: The composite is withheld because required inputs are unavailable. No low, medium, or high bands have been validated.",
        ].join("\n"),
        metrics: { safetyScore: 65, totalFatalCrashes: 21, totalFatalities: 26 },
      }],
      error: null,
    });
    for (const tab of ["evidence", "record"] as const) {
      await renderPage(tab);
      const link = screen.getByRole("link", { name: "Open full run" });
      expect(link).toHaveAttribute("href", "/explore?runId=run-long#analysis-run-result");
      const missing = link.previousElementSibling as HTMLElement;
      expect(missing.textContent).toBe("Not measured: Demographics, Commute Mode Share, Equity.");
      expect(missing.className).not.toMatch(/clamp|truncate/);
      const summary = missing.previousElementSibling as HTMLElement;
      expect(summary.textContent).toBe("Screening scores: Accessibility: withheld, Safety: 65/100, Equity: withheld.");
      expect(summary).toHaveClass("line-clamp-3");
      expect(document.body.textContent).not.toContain(key);
      cleanup();
    }
  });

  it("offers the gate decision this project's own runs, not every run in the workspace", async () => {
    modelRunsLimitMock.mockResolvedValueOnce({
      data: [{ id: "run-bridge", run_title: "Bridge model run", engine_key: "sketch_abm", status: "succeeded" }],
      error: null,
    });
    citableRunsMock.mockClear();
    citableRunsMock.mockResolvedValueOnce({
      data: [{
        id: "5b6c7d8e-1111-4222-8333-944455566677",
        title: "Harbor sketch 2050",
        status: "succeeded",
        created_at: "2026-06-30T12:00:00.000Z",
      }],
      error: null,
    });
    // One undecided gate, so the recorder renders and can be opened.
    buildProjectStageGateSummaryMock.mockReturnValue({
      templateId: "ca_stage_gates_v0_1",
      templateName: "Test stage-gate template",
      templateVersion: "0.1.0",
      jurisdiction: "CA",
      jurisdictionLabel: "Test jurisdiction",
      totalGateCount: 1,
      passCount: 0,
      holdCount: 0,
      notStartedCount: 1,
      unknownCount: 0,
      decisionsRead: { readable: true },
      nextGate: null,
      blockedGate: null,
      gates: [
        {
          gateId: "G01_INITIATION_AUTHORIZATION",
          name: "Initiation",
          sequence: 1,
          workflowState: "not_started",
          decisionLabel: "No decision recorded",
          decidedAt: null,
          rationale: "No decision recorded yet.",
          requiredEvidenceCount: 0,
          operatorControlEvidenceCount: 0,
          lapmMappings: [],
          ceqaVmtMappings: [],
          outreachMappings: [],
          stipRtipMappings: [],
          evidencePreview: [],
          missingArtifacts: [],
        },
      ],
    });

    render(await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) }));

    expect(citableRunsMock.mock.calls.map(([, project, kind]) => [project.id, kind])).toEqual([
      ["70000000-0000-4000-8000-000000000001", "modelRunId"],
      ["70000000-0000-4000-8000-000000000001", "runId"],
      ["70000000-0000-4000-8000-000000000001", "countyRunId"],
    ]);

    fireEvent.click(screen.getAllByRole("button", { name: "Record decision" })[0]);
    fireEvent.change(screen.getByDisplayValue("No run cited"), { target: { value: "modelRunId" } });
    expect(screen.getByRole("option", { name: /Harbor sketch 2050 · succeeded/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Bridge model run/ })).toBeNull();
  });

  it("runs each tab from what is opened most to what is set once", async () => {
    const inOrder = (names: Array<string | RegExp>) => {
      const all = screen.getAllByRole("heading", { level: 2 });
      return names.map((name) => all.indexOf(screen.getByRole("heading", { level: 2, name })));
    };
    await renderPage("overview");
    const overview = inOrder([
      "Project review", "Report status", "Linked project records", "Planning contracts", "Regional plan links",
      "Jurisdiction support", "Project name, status and phase",
    ]);
    expect(overview).toEqual([...overview].sort((left, right) => left - right));

    await rerenderOnTab("evidence");
    const evidence = inOrder(["Project files", "Recent analysis runs", "Project location"]);
    expect(evidence).toEqual([...evidence].sort((left, right) => left - right));
    expect(screen.queryByRole("heading", { name: "Jurisdiction support" })).toBeNull();
  });

  it("hands the runs that gate decisions cite to the review and to the activity feed", async () => {
    const decision = {
      id: "decision-1", workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001", gate_id: "G01",
      decision: "PASS", rationale: "Counts agree.", decided_at: "2026-12-29T00:00:00Z", missing_artifacts: null, county_run_id: "county-1",
    };
    stageGateLimitMock.mockResolvedValue({ data: [decision], error: null, count: 1 });
    const page = await ProjectDetailPage({ params: Promise.resolve({ projectId: decision.project_id }) });
    const citedRuns = { "countyRunId:county-1": { title: "workspace-1 countyRunId", href: "/run" } };
    expect(pagePropsFor(page, ProjectOverviewTab).citedRuns).toEqual(citedRuns);
    expect(pagePropsFor(page, ProjectActivityTimeline).citedRuns).toEqual(citedRuns);
  });

  it("links to every overview section and keeps technical identifiers out of view", async () => {
    await renderPage("overview");
    const nav = within(screen.getByRole("navigation", { name: "On this overview" }));
    for (const [label, id] of [
      ["Review decisions", "project-governance"],
      ["Reports", "project-reporting"],
      ["Linked work", "project-spine-crosslinks"],
      ["Changes since the last packet", "project-spine-readiness"],
      ["Project details", "project-identity"],
    ]) {
      expect(nav.getByRole("link", { name: label })).toHaveAttribute("href", "#" + id);
      expect(document.querySelectorAll("#" + id)).toHaveLength(1);
      const target = document.getElementById(id)!;
      target.focus();
      expect(target).toHaveFocus();
    }
    expect(document.body).toHaveTextContent("· OpenPlan QA · Updated");
    expect(workspaceSelectMock).toHaveBeenCalledWith(expect.stringContaining("id, name,"));
    expect(document.body).not.toHaveTextContent(/Workspace slug|ca_stage_gates_v0_1|deferred_to_|Continue this pilot story/i);
    expect(workspaceSelectMock).toHaveBeenCalledWith(expect.stringContaining("stage_gate_template_id, stage_gate_template_version"));
    expect(workspaceSelectMock).toHaveBeenCalledWith(expect.stringContaining("stage_gate_template_selection"));
    expect(workspaceSelectMock).toHaveBeenCalledWith(expect.stringContaining("home_subdivision_code"));
    expect(stageGateSelectMock).toHaveBeenCalledWith(
      "id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id", { count: "exact" }
    );
    expect(stageGateEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
    expect(stageGateEqProjectMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
    expect(stageGateOrderMock).toHaveBeenCalledWith("decided_at", { ascending: false });
    expect(stageGateIdOrderMock).toHaveBeenCalledWith("id", { ascending: false });
    expect(buildProjectStageGateSummaryMock).toHaveBeenCalledWith([], expect.objectContaining({
      templateId: "ca_stage_gates_v0_1", projectId: "70000000-0000-4000-8000-000000000001",
    }));
  });

  it.each(["unknown template", "no workspace", "different workspace", "two errors", "two throws", "error with stale data"])(
    "preserves the project but withholds decisions for %s", async (problem) => {
      const row = { id: "workspace-1", name: "Workspace from read", stage_gate_template_id: "ca_stage_gates_v0_1" };
      const diagnostic = "PRIVATE_READ_DIAGNOSTIC";
      if (problem === "two throws") {
        workspaceSingleMock.mockRejectedValueOnce(new Error(diagnostic)).mockRejectedValueOnce(new Error(diagnostic));
      } else if (problem === "two errors" || problem === "error with stale data") {
        const failed = { data: problem === "two errors" ? null : row, error: { message: diagnostic } };
        workspaceSingleMock.mockResolvedValueOnce(failed).mockResolvedValueOnce(failed);
      } else {
        workspaceSingleMock.mockResolvedValueOnce({
          data: problem === "no workspace" ? null : problem === "different workspace"
            ? { ...row, id: "elsewhere" } : { ...row, stage_gate_template_id: "UNKNOWN_PRIVATE_TEMPLATE" },
          error: null,
        });
      }
      await renderPage();
      const section = screen.getByRole("region", { name: "Project review unavailable" });
      expect(section).toHaveAttribute("id", "project-governance");
      expect(section).toHaveTextContent(problem === "unknown template"
        ? "the workspace uses a review template that is unavailable here"
        : "the workspace review template could not be read");
      expect(document.body).not.toHaveTextContent(/PRIVATE_READ_DIAGNOSTIC|UNKNOWN_PRIVATE_TEMPLATE|Temporary checklist/);
      if (problem === "unknown template") {
        expect(document.body).toHaveTextContent("· Workspace from read · Updated");
      } else {
        expect(document.body).toHaveTextContent("· Unknown workspace · Updated");
        expect(document.body).not.toHaveTextContent("Workspace from read");
      }
      expect(within(section).queryByRole("button")).toBeNull();
      expect(document.getElementById("project-reporting")).toBeInTheDocument();
      expect(document.getElementById("project-identity")).toBeInTheDocument();
      expect(stageGateSelectMock).not.toHaveBeenCalled();
      expect(buildProjectStageGateSummaryMock).not.toHaveBeenCalled();
      expect(notFoundMock).not.toHaveBeenCalled();
    }
  );

  it("uses the narrower successful workspace read with an explicit interim warning", async () => {
    workspaceSingleMock.mockResolvedValueOnce({ data: null, error: { message: "PRIVATE_READ_DIAGNOSTIC" } });
    await renderPage();
    expect(workspaceSelectMock).toHaveBeenCalledWith("id, name, slug, stage_gate_template_id, stage_gate_template_version, created_at");
    expect(workspaceEqMock).toHaveBeenNthCalledWith(2, "id", "workspace-1");
    expect(screen.getByText(/Temporary checklist/)).toBeInTheDocument();
    expect(stageGateSelectMock).toHaveBeenCalledOnce();
    expect(document.body).not.toHaveTextContent("PRIVATE_READ_DIAGNOSTIC");
  });

  it("says the stage-gate template was assumed when the workspace has stated no geography", async () => {
    // The default fixture is a trigger-provisioned workspace: it holds the
    // stage_gate_template_id the migration's DEFAULT gave it and has no home
    // geography. The header must not present that as a choice.
    await renderPage();

    expect(
      screen.getByText(/Temporary checklist for a workspace with no stated jurisdiction/)
    ).toBeInTheDocument();
    expect(screen.getByText(/has not stated where it works/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "California review checklist" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Stage-Gate Scaffold/);
    expect(screen.getByText(/not authoritative for this agency/)).toBeInTheDocument();
  });

  it("does not cry assumption when the workspace's own jurisdiction registered the template", async () => {
    workspaceSingleMock.mockResolvedValueOnce({
      data: {
        id: "workspace-1",
        name: "OpenPlan QA",
        slug: "openplan-qa",
        stage_gate_template_id: "ca_stage_gates_v0_1",
        stage_gate_template_version: "0.1.0",
        created_at: "2026-03-28T18:00:00.000Z",
        home_geography_source: "tigerweb",
        home_geography_kind: "county",
        home_geography_ref: "06057",
        home_country_code: "US",
        home_subdivision_code: "CA",
      },
      error: null,
    });

    await renderPage();

    expect(screen.queryByText(/Temporary checklist/)).toBeNull();
    expect(
      screen.getByText(/template registered for this workspace's own jurisdiction/)
    ).toBeInTheDocument();
  });

  it("prints its times on the workspace clock", async () => {
    workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
    await renderPage();
    // Saved at 21:10 UTC.
    expect(document.body).toHaveTextContent("Updated Mar 28, 2026, 2:10 PM PDT");
  });

  it("hands the workspace zone to every section that prints a time", () => {
    const source = readFileSync(path.join(process.cwd(), "src/app/(app)/projects/[projectId]/page.tsx"), "utf8");
    for (const section of ["ProjectFundingPanel", "ProjectEvidenceAndActivity", "ProjectDocumentsPanel", "ProjectActivityTimeline"]) {
      expect(source, section).toMatch(new RegExp(`<${section}\\s+timeZone=\\{timeZone\\}`));
    }
    // The record log reads and types its days on the whole calendar.
    const recordLog = source.slice(source.indexOf("<ProjectRiskAndDecisionLog"));
    expect(recordLog.slice(0, recordLog.indexOf("/>"))).toContain("calendar={workspaceCalendar}");
  });

  it("names the workspace's home geography when the project has no study area", async () => {
    workspaceSingleMock.mockResolvedValueOnce({
      data: {
        id: "workspace-1",
        name: "OpenPlan QA",
        slug: "openplan-qa",
        stage_gate_template_id: "ca_stage_gates_v0_1",
        stage_gate_template_version: "0.1.0",
        created_at: "2026-03-28T18:00:00.000Z",
        home_geography_source: "tigerweb",
        home_geography_kind: "place",
        home_geography_ref: "0601640",
        home_geography_label: "Alturas",
        home_country_code: "US",
        home_subdivision_code: "CA",
        home_min_lon: -120.576,
        home_min_lat: 41.469,
        home_max_lon: -120.525,
        home_max_lat: 41.506,
      },
      error: null,
    });

    await renderPage();

    // The mocked client returns the fixture whatever columns are asked for, so
    // the projection is the artifact under test: without the label the page
    // said the workspace had no home geography at all.
    const workspaceSelectCalls = workspaceSelectMock.mock.calls as unknown as Array<[string]>;
    const workspaceColumns = String(workspaceSelectCalls[0]?.[0] ?? "");
    expect(workspaceColumns).toContain("home_geography_label");
    expect(workspaceColumns).toContain("home_min_lon");
    expect(workspaceColumns).not.toContain("home_geometry_geojson");
    expect(screen.getAllByText(/falls back to the workspace's home geography, Alturas/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/workspace has no home geography either/)).toBeNull();
  });

  it("notFounds when the project is not readable (RLS blocks a non-member)", async () => {
    // A caller who is not a member of the project's workspace gets no row back
    // from the RLS-scoped select, which is the only access gate that remains.
    projectSingleMock.mockResolvedValueOnce({ data: null, error: null });

    await expect(
      ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) })
    ).rejects.toThrow("notFound");

    expect(notFoundMock).toHaveBeenCalled();
    expect(workspaceSingleMock).not.toHaveBeenCalled();
  });

  it("shows the supervised membership gate when the account has no workspace", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({ membership: null, workspace: null });

    render(
      await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) })
    );

    expect(screen.getByTestId("workspace-membership-required")).toBeInTheDocument();
    expect(workspaceSingleMock).not.toHaveBeenCalled();
  });
  it("labels each project invoice's posture from the row's OWN recorded profile, not the DB default", async () => {
    invoicesLimitMock.mockResolvedValue({
      data: [
        {
          // A row written through the profile seam: its own profile id selects
          // the vocabulary that labels its recorded posture.
          id: "invoice-1",
          funding_award_id: null,
          request_receipts: [], invoice_number: "INV-100",
          consultant_name: null,
          billing_basis: "time_and_materials",
          status: "draft",
          invoice_date: null,
          due_date: null,
          amount: 1000,
          retention_percent: 0,
          retention_amount: 0,
          net_amount: 1000,
          supporting_docs_status: "pending",
          submitted_to: null,
          caltrans_posture: "deferred_exact_forms",
          reimbursement_profile_id: "us_ca_lapm_reimbursement_v1",
          reimbursement_posture: "local_agency_consulting",
          reimbursement_profile_selection: "jurisdiction_matched",
          notes: null,
          created_at: "2026-04-01T18:00:00.000Z",
          funding_awards: null,
        },
        {
          // An un-backfilled row (no profile columns — e.g. the legacy-select
          // retry path): its raw legacy value is humanized, never read through
          // a resolved profile's vocabulary.
          id: "invoice-2",
          funding_award_id: null,
          request_receipts: [], invoice_number: "INV-101",
          consultant_name: null,
          billing_basis: "time_and_materials",
          status: "draft",
          invoice_date: null,
          due_date: null,
          amount: 2000,
          retention_percent: 0,
          retention_amount: 0,
          net_amount: 2000,
          supporting_docs_status: "pending",
          submitted_to: null,
          caltrans_posture: "federal_aid_candidate",
          notes: null,
          created_at: "2026-04-02T18:00:00.000Z",
          funding_awards: null,
        },
      ],
      error: null,
    });

    await renderPage("funding");

    // The registered profile's own label for the recorded posture — the fix
    // for every new invoice showing the DB default's vocabulary instead.
    expect(screen.getByText(/Local-agency consulting/)).toBeInTheDocument();
    // The un-backfilled row's legacy value, as words in sentence case.
    expect(screen.getByText(/Federal aid candidate/)).toBeInTheDocument();
    // Neither row shows the DB default's label.
    expect(screen.queryByText(/Deferred exact forms/i)).toBeNull();
    expect(screen.queryByText(/Exact forms deferred/)).toBeNull();
  });

  it.each(["jurisdiction", "crash", "unrelated", "failed", "packet-failed"])("renders the shared source standing after %s evidence", async (change) => {
    packetEvidencePatch.mockImplementationOnce((db): Record<string, string> => {
      db.reports.forEach((report) => { report.updated_at = GENERATED; report.generated_at = GENERATED; });
      db.report_artifacts.forEach((artifact) => {
        artifact.generated_at = GENERATED;
        artifact.metadata_json = currentArtifactMetadata(db.projects[0], GENERATED);
      });
      if (change === "jurisdiction") db.projects[0].place_country_code = "US";
      if (change === "crash") db.safety_crash_ingests.push({ id: "new", project_id: db.projects[0].id, workspace_id: "workspace-1", created_at: LATER });
      if (change === "unrelated") db.projects[0].updated_at = LATER;
      return change === "failed" ? { safety_crash_ingests: "packet evidence denied" } : change === "packet-failed" ? { reports: "packet read denied" } : {};
    });
    await renderPage();
    const label = change === "jurisdiction" ? "Refresh recommended" : change === "failed" || change === "packet-failed" ? "Source evidence unassessed" : "Packet current";
    const packet = screen.getAllByText("Downtown Safety Packet").map((node) => node.closest("a"))
      .find((node) => node?.textContent?.includes(label));
    expect(packet).toBeTruthy();
    expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("rtp_cycles(id, workspace_id, updated_at, title, status"), expect.objectContaining({ workspaceId: "workspace-1", projectId: "70000000-0000-4000-8000-000000000001", reportIds: expect.arrayContaining(["report-1", "report-2"]) }));
    if (change === "failed") expect(screen.getAllByText(/could not be checked/i).length).toBeGreaterThan(0);
  });

  describe("project report summary preserves uncertainty", () => {
    it.each(["unassessed", "failed-packet", "failed-list", "pending-list", "current"])("shared report advice carries %s to project consumers", async (change) => {
      if (change === "failed-list" || change === "pending-list") reportsLimitMock.mockResolvedValue({ data: null, count: 0,
        error: change === "failed-list" ? { code: "42501", message: "reports denied" } : { code: "42P01", message: 'relation "reports" does not exist' } });
      packetEvidencePatch.mockImplementationOnce((db): Record<string, string> => {
        db.reports.forEach((report) => { report.updated_at = GENERATED; report.generated_at = GENERATED; });
        db.report_artifacts.forEach((artifact) => { artifact.generated_at = GENERATED;
          artifact.metadata_json = change === "unassessed" ? artifact.metadata_json : currentArtifactMetadata(db.projects[0], GENERATED); });
        return change === "failed-packet" ? { reports: "packet denied" } : {};
      });
      const page = await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) });
      const funding = pagePropsFor(page, ProjectFundingPanel);
      expect(funding.reportEvidenceUnavailable).toBe(["failed-packet", "failed-list", "pending-list"].includes(change));
      expect(funding.reviewedReportCount).toBe(change.endsWith("list") ? 0 : 2);
      const controlInput = buildProjectControlsSummaryMock.mock.calls.at(-1)?.[3];
      expect(controlInput).toMatchObject({ readState: change === "pending-list" ? "schema_pending" : change.startsWith("failed") ? "unreadable" : "readable",
        unassessedCount: change === "unassessed" || change === "failed-packet" ? 2 : 0, reviewedReportCount: change.endsWith("list") ? 0 : 2 });
      if (change === "unassessed") {
        expect(funding.comparisonBackedFundingReport).toMatchObject({ packetStanding: { state: "unassessed" } });
        const overview = pagePropsFor(page, ProjectOverviewTab);
        expect(overview.spineRollup).toMatchObject({
          lanes: expect.arrayContaining([expect.objectContaining({ key: "reports", status: "stale_needs_review" })]),
        });
      }
    });

    it("shared report advice keeps the delivery count within its reviewed scope", async () => {
      const summary = buildProjectControlsSummaryMock();
      buildProjectControlsSummaryMock.mockClear();
      const detail = "Among the 2 most recent reports, review flagged evidence before delivery review.";
      buildProjectControlsSummaryMock.mockReturnValue({ ...summary, attentionSummary: { ...summary.attentionSummary,
        reportPackets: { count: 2, targetId: "project-reporting", detail } } });
      await renderPage("delivery");
      expect(screen.getByText(detail)).toBeInTheDocument();
      expect(screen.queryByText("Refresh stale packets or generate missing artifacts before delivery review.")).toBeNull();
    });

    it.each(["list", "packet"])("shared report advice withholds absent funding evidence on failed %s reads", async (source) => {
      if (source === "list") reportsLimitMock.mockResolvedValue({ data: null, count: 0, error: { message: "reports denied" } });
      else packetEvidencePatch.mockImplementationOnce(() => ({ reports: "packet denied" }));
      await renderPage("funding");
      const evidence = screen.getByText("Planning evidence").closest(".grid") as HTMLElement;
      expect(within(evidence).getByText("Evidence unavailable")).toBeInTheDocument();
      expect(within(evidence).getByText(/Retry the report evidence check/)).toBeInTheDocument();
      expect(within(evidence).queryByText("Evidence not linked")).toBeNull();
    });

    it.each(["empty embed", "null metadata"])("withholds missing-support advice for generated packets with %s", async (mode) => {
      packetEvidencePatch.mockImplementationOnce((db) => {
        db.reports.forEach((row) => { row.generated_at = GENERATED; row.latest_artifact_kind = "html"; });
        if (mode === "empty embed") db.report_artifacts = [];
        else db.report_artifacts.forEach((artifact) => { artifact.metadata_json = null; });
      });
      await renderPage("funding");
      const evidence = screen.getByText("Planning evidence").closest(".grid") as HTMLElement;
      expect(within(evidence).getByText("Evidence unavailable")).toBeInTheDocument();
      expect(within(evidence).getByText(/Retry the report evidence check/)).toBeInTheDocument();
      expect(within(evidence).queryByText("Evidence not linked")).toBeNull();
    });

    it.each(["empty embed", "null metadata", "second read missing", "mixed", "complete empty"])(
      "only reports established overview evidence counts for %s", async (mode) => {
        if (mode === "complete empty") reportsLimitMock.mockResolvedValue({ data: [], count: 0, error: null });
        packetEvidencePatch.mockImplementationOnce((db) => {
          if (mode === "empty embed") db.report_artifacts = [];
          if (mode === "null metadata") db.report_artifacts.forEach((row) => { row.metadata_json = null; });
          if (mode === "second read missing") db.reports = db.reports.filter((row) => row.id !== "report-1");
          if (mode === "mixed") db.report_artifacts.find((row) => row.report_id === "report-2")!.metadata_json = null;
        });
        await renderPage();
        const section = within(document.getElementById("project-reporting") as HTMLElement);
        const figure = (label: string) => section.getByText(label, { selector: ".module-summary-label" }).closest(".module-summary-card")?.querySelector(".module-summary-value");
        expect(figure("Report records")).toHaveTextContent(mode === "complete empty" ? /^0$/ : /^2$/);
        for (const label of ["With evidence", "Awaiting sign-off"]) {
          expect(figure(label)).toHaveTextContent(mode === "complete empty" ? /^0$/ : /^Unavailable$/);
        }
        if (mode !== "complete empty") {
          expect(figure("Needs attention")).toHaveTextContent(/^[12]$/);
          expect(packetProjectionMock).toHaveBeenCalledWith(
            expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"),
            expect.objectContaining({ reportIds: expect.arrayContaining(["report-1", "report-2"]) }),
          );
        }
      }
    );

    it("shared report advice shows the funding comparison warning beside saved support", async () => {
      packetEvidencePatch.mockImplementationOnce((db) => {
        db.reports.forEach((report) => { report.updated_at = GENERATED; report.generated_at = GENERATED; });
        db.report_artifacts.forEach((artifact) => { artifact.generated_at = GENERATED; });
      });
      await renderPage("funding");
      const cue = screen.getByText(/Saved comparison context from Downtown Safety Packet requires evidence review/);
      expect(cue.textContent).toContain("Source evidence unassessed");
      expect(cue.textContent).toContain("did not track a comparable jurisdiction baseline");
      const evidence = screen.getByText("Planning evidence").closest(".grid") as HTMLElement;
      expect(within(evidence).getByText("Evidence unassessed")).toBeInTheDocument();
      expect(within(evidence).getByText(/Review unavailable evidence or missing baselines/)).toBeInTheDocument();
    });

    it.each(["missing-baseline", "failed-evidence", "failed-packets"])("requires review for %s without claiming current reports", async (change) => {
      packetEvidencePatch.mockImplementationOnce((db): Record<string, string> => {
        db.reports.forEach((report) => { report.updated_at = GENERATED; report.generated_at = GENERATED; });
        db.report_artifacts.forEach((artifact) => {
          artifact.generated_at = GENERATED;
          artifact.metadata_json = change === "missing-baseline" ? {} : currentArtifactMetadata(db.projects[0], GENERATED);
        });
        return change === "failed-evidence" ? { safety_crash_ingests: "evidence denied" }
          : change === "failed-packets" ? { reports: "packet denied" } : {};
      });
      await renderPage();
      const reporting = document.getElementById("project-reporting") as HTMLElement;
      const summary = within(reporting);
      expect(summary.queryByText("Packets current")).toBeNull();
      expect(summary.queryByText("Packet trail looks current")).toBeNull();
      const attention = summary.getByText("Needs attention").closest(".module-summary-card") as HTMLElement;
      expect(within(attention).getByText("2")).toBeInTheDocument();
      const refresh = summary.getByText("Refresh recommended").closest(".module-summary-card") as HTMLElement;
      expect(within(refresh).getByText("0")).toBeInTheDocument();
      expect(summary.getByText(/Review this report’s evidence before reusing its packet/)).toBeInTheDocument();
      expect(summary.queryByText(/release review on the current packet/)).toBeNull();
      expect(summary.getAllByText(/Review the evidence in/)).toHaveLength(2);
      if (change !== "missing-baseline") {
        for (const label of ["With evidence", "Awaiting sign-off"]) {
          const card = summary.getByText(label).closest(".module-summary-card") as HTMLElement;
          expect(within(card).getByText("Unavailable")).toBeInTheDocument();
          expect(within(card).queryByText("0")).toBeNull();
        }
      }
      expect(buildProjectControlsSummaryMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(),
        expect.objectContaining({ attentionCount: 2, refreshRecommendedCount: 0 }), expect.anything(), null);
    });

    it("reviews an older unassessed report before a newer current report", async () => {
      packetEvidencePatch.mockImplementationOnce((db) => {
        db.reports.forEach((report, index) => {
          report.updated_at = index === 0 ? GENERATED : EARLIER;
          report.generated_at = report.updated_at;
        });
        db.report_artifacts.forEach((artifact, index) => {
          artifact.generated_at = index === 0 ? GENERATED : EARLIER;
          artifact.metadata_json = index === 0 ? currentArtifactMetadata(db.projects[0], GENERATED) : {};
        });
      });
      await renderPage();
      const reporting = document.getElementById("project-reporting") as HTMLElement;
      expect(within(reporting).getByRole("heading", { level: 3, name: "Report review status" })).toBeInTheDocument();
      expect(within(reporting).getByText("Board Packet needs attention")).toBeInTheDocument();
      expect(within(reporting).getByRole("link", { name: "Open report" })).toHaveAttribute("href", "/reports/report-2#packet-release-review");
      expect(within(reporting).getByText("1 needs attention")).toBeInTheDocument();
    });

    it("counts reports with comparisons in the words the report rows use", async () => {
      await renderPage();
      const reporting = document.getElementById("project-reporting") as HTMLElement;
      expect(within(reporting).getByText("1 with comparisons")).toBeInTheDocument();
    });

    it("keeps the grant advice unassessed when retained packet reads fail", async () => {
      packetEvidencePatch.mockImplementationOnce(() => ({ reports: "packet denied" }));
      const page = await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) });
      const overview = pagePropsFor(page, ProjectOverviewTab);
      expect(overview.postureHeader).toMatchObject({
        projectGrantModelingReadiness: { key: "unassessed" },
        projectGrantModelingSupport: { recommendedNextActionTitle: "Retry the report check", recommendedDecisionState: "monitor" },
      });
    });

    it("discards partial report rows when the list read failed", async () => {
      const answer = await reportsLimitMock();
      reportsLimitMock.mockResolvedValue({ ...answer, error: { message: "reports interrupted" } });
      const page = await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) });
      const overview = pagePropsFor(page, ProjectOverviewTab);
      expect(overview.postureHeader).toMatchObject({
        reportListReadState: "unreadable", projectReports: [], projectReportQueueItems: [],
        projectGrantModelingEvidence: null, projectGrantModelingReadiness: { key: "unassessed" },
      });
    });

    it.each([
      { name: "denied", error: { code: "42501", message: "reports denied" }, detail: /could not be read/ },
      { name: "pending", error: { code: "42P01", message: 'relation "reports" does not exist' }, detail: /setup is pending/ },
    ])("withholds report counts and absence advice when the list is $name", async ({ error, detail }) => {
      reportsLimitMock.mockResolvedValue({ data: null, count: 0, error });
      await renderPage();
      const reporting = document.getElementById("project-reporting") as HTMLElement;
      const summary = within(reporting);
      expect(summary.queryByText(/No reports are linked/)).toBeNull();
      expect(summary.queryByText("0")).toBeNull();
      expect(summary.queryByText("Packets current")).toBeNull();
      expect(summary.queryByText(/create the first/i)).toBeNull();
      expect(summary.getAllByText("Unavailable")).toHaveLength(5);
      expect(summary.getByText(detail)).toBeInTheDocument();
      expect(summary.getByRole("link", { name: "Open reports" })).toHaveAttribute("href", "/reports?projectId=70000000-0000-4000-8000-000000000001");
    });

    it.each([
      "missing count", "negative count", "fractional count", "missing rows", "short page", "empty page",
      "too many rows", "wrong project", "wrong workspace", "missing ID", "duplicate ID", "thrown read",
    ])("withholds recent report conclusions on a %s", async (fault) => {
      const answer = await reportsLimitMock();
      const [first, second] = answer.data;
      const result = { ...answer };
      switch (fault) {
        case "missing count": result.count = null; break;
        case "negative count": result.count = -1; break;
        case "fractional count": result.count = 2.25; break;
        case "missing rows": result.count = 0; result.data = null; break;
        case "short page": result.count = 12; break;
        case "empty page": result.data = []; break;
        case "too many rows": result.count = 1; break;
        case "wrong project": result.data = [first, { ...second, project_id: "another-project" }]; break;
        case "wrong workspace": result.data = [first, { ...second, workspace_id: "another-workspace" }]; break;
        case "missing ID": result.data = [first, { ...second, id: " " }]; break;
        case "duplicate ID": result.data = [first, { ...second, id: first.id }]; break;
      }
      if (fault === "thrown read") reportsLimitMock.mockRejectedValueOnce(new Error("report-list-internal-sentinel"));
      else reportsLimitMock.mockResolvedValueOnce(result);
      await renderPage();
      const reportList = within(document.getElementById("project-reporting") as HTMLElement);
      expect(reportList.getAllByText("Unavailable")).toHaveLength(5);
      expect(reportList.getByText(/The report list could not be read/)).toBeVisible();
      expect(reportList.queryByText(/No reports are linked|packets current|most recent packet current|Downtown Safety Packet|Board Packet/i)).toBeNull();
      expect(document.body.textContent).not.toContain("report-list-internal-sentinel");
      expect(packetProjectionMock.mock.calls.at(-1)?.[1]).toMatchObject({ reportIds: [] });
    });

    it("names one reviewed report and its packet without implying a larger sample", async () => {
      const answer = await reportsLimitMock();
      reportsLimitMock.mockResolvedValueOnce({ ...answer, data: [answer.data[0]], count: 1 });
      packetEvidencePatch.mockImplementationOnce((db) => {
        db.reports[0].updated_at = GENERATED;
        db.reports[0].generated_at = GENERATED;
        db.report_artifacts = db.report_artifacts.filter((a) => a.report_id === db.reports[0].id);
        db.report_artifacts.forEach((artifact) => {
          artifact.generated_at = GENERATED;
          artifact.metadata_json = currentArtifactMetadata(db.projects[0], GENERATED);
        });
      });
      await renderPage();
      const reportList = within(document.getElementById("project-reporting") as HTMLElement);
      expect(reportList.getByText("Showing the most recent report")).toBeVisible();
      expect(reportList.getByRole("heading", { name: "Report status" })).toBeVisible();
      expect(reportList.getByText("This check covers the only report linked to this project.")).toBeVisible();
      expect(reportList.getByText("Linked report")).toBeVisible();
      const written = document.getElementById("project-reporting")!.querySelectorAll("h2, h3, h4, p");
      for (const item of written) expect(item.textContent).not.toMatch(/\breports\b|\bpackets\b/i);
      expect(reportList.getByText("Most recent packet current")).toBeVisible();
      expect(reportList.getByText("The most recent packet is current")).toBeVisible();
      expect(reportList.queryByText(/1 most recent reports|recent packets current/i)).toBeNull();
    });

    it("shows a single draft as needing its first packet", async () => {
      const answer = await reportsLimitMock();
      const draft = { ...answer.data[0], status: "draft", generated_at: null, latest_artifact_kind: null };
      reportsLimitMock.mockResolvedValueOnce({ ...answer, data: [draft], count: 1 });
      reportArtifactsOrderMock.mockResolvedValueOnce({ data: [], error: null });
      await renderPage();
      const section = document.getElementById("project-reporting")!;
      const reportList = within(section);
      expect(reportList.getByText("1 needs attention")).toBeVisible();
      expect(reportList.getByText("Showing the most recent report")).toBeVisible();
      expect(section).toHaveTextContent("No generated packet is attached to this report yet.");
      expect(section.textContent).not.toMatch(/\bcurrent\b/i);
      for (const item of section.querySelectorAll("h2, h3, h4, p")) {
        expect(item.textContent).not.toMatch(/\breports\b|\bpackets\b/i);
      }
    });

    function checkRegionalCounts(values: string[]) {
      const plan = within(screen.getByRole("heading", { name: "Regional plan links" }).closest("article")!);
      const counts = ["Linked cycles", "Constrained", "Illustrative", "Candidate"].map(
        (label) => plan.getByText(label).closest(".module-summary-card")!.querySelector(".module-summary-value")!.textContent
      );
      expect(counts).toEqual(values);
      const summary = screen.getByText("RTP cycles").closest(".module-summary-card")!;
      expect(summary.querySelector(".module-summary-value")!.textContent).toBe(values[0]);
    }

    it("describes plan cycles without asking a viewer to edit the project", async () => {
      projectMembershipMaybeSingleMock.mockResolvedValueOnce({ data: { role: "viewer" }, error: null });
      await renderPage();
      const region = within(screen.getByRole("heading", { name: "Regional plan links" }).closest("article")!);
      expect(region.getByText("Each count covers regional transportation plan cycles for this project.")).toBeVisible();
      expect(region.queryByText(/Attach the project/)).toBeNull();
      expect(region.getByText("Cycles that include this project in the constrained program.")).toBeVisible();
      expect(region.getByText("Cycles that list this project for possible future funding.")).toBeVisible();
      expect(region.getByText("Cycles that list this project for consideration.")).toBeVisible();
    });

    it("gives staff a setup step for unavailable regional plan links", async () => {
      projectRtpLinksOrderMock.mockResolvedValueOnce({ data: null, error: { code: "42P01", message: 'relation "project_rtp_cycle_links" does not exist' } });
      await renderPage();
      expect(screen.getByText(/Regional plan links and counts are unavailable until setup is complete/)).toBeVisible();
      expect(screen.getByText(/Whoever runs this OpenPlan can turn it on/)).toBeVisible();
      expect(document.body.textContent).not.toContain("Run the latest migration");
      checkRegionalCounts(Array(4).fill("Unavailable"));
      expect(screen.queryByTestId("project-rtp-linker")).toBeNull();
    });

    it("counts regional plan roles within the project and workspace", async () => {
      projectRtpLinksOrderMock.mockResolvedValueOnce({ data: [rtpLink], count: 1, error: null });
      rtpCyclesOrderMock.mockResolvedValueOnce({ data: [rtpCycle], count: 1, error: null });
      await renderPage();
      checkRegionalCounts(["1", "1", "0", "0"]);
      expect(screen.getByTestId("project-rtp-linker")).toBeVisible();
      expect(projectRtpLinksSelectMock).toHaveBeenCalledWith(
        "id, workspace_id, project_id, rtp_cycle_id, portfolio_role, priority_rationale, priority_scores, evidence_model_run_id, horizon_band_id, estimated_cost, cost_basis_year, created_at",
        { count: "exact" }
      );
      expect(projectRtpLinksWorkspaceMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
      expect(projectRtpLinksEqMock).toHaveBeenCalledWith("project_id", rtpLink.project_id);
      expect(rtpCyclesSelectMock).toHaveBeenCalledWith(
        "id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year", { count: "exact" }
      );
      expect(rtpCyclesEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
    });

    it("shows genuine zero regional links when both lists are empty", async () => {
      await renderPage();
      checkRegionalCounts(["0", "0", "0", "0"]);
      expect(screen.getByTestId("project-rtp-linker")).toBeVisible();
    });

    it.each([
      "link error", "cycle error", "link rejection", "cycle rejection", "missing count", "short list",
      "short cycles", "missing cycle", "foreign link", "foreign project", "foreign cycle", "unknown role",
      "empty link ID", "empty cycle ID", "duplicate cycle", "duplicate link ID", "duplicate assignment",
    ])("withholds regional counts and editing on %s", async (fault) => {
      const denial = { message: "Read failed", code: "42501" };
      const links = [{ ...rtpLink }];
      const cycles = [{ ...rtpCycle }];
      switch (fault) {
        case "missing cycle": cycles.length = 0; break;
        case "foreign link": links[0].workspace_id = "foreign"; break;
        case "foreign project": links[0].project_id = "foreign"; break;
        case "foreign cycle": cycles[0].workspace_id = "foreign"; break;
        case "unknown role": links[0].portfolio_role = "invalid"; break;
        case "empty link ID": links[0].id = " "; break;
        case "empty cycle ID": cycles[0].id = links[0].rtp_cycle_id = " "; break;
        case "duplicate cycle": cycles.push({ ...rtpCycle }); break;
        case "duplicate link ID":
          cycles.push({ ...rtpCycle, id: "cycle-2" });
          links.push({ ...rtpLink, rtp_cycle_id: "cycle-2" });
          break;
        case "duplicate assignment": links.push({ ...rtpLink, id: "link-2" }); break;
      }
      if (fault === "link rejection") projectRtpLinksOrderMock.mockRejectedValueOnce(new Error("link rejection"));
      else projectRtpLinksOrderMock.mockResolvedValueOnce({
        data: links, count: fault === "missing count" ? null : fault === "short list" ? 2 : links.length,
        error: fault === "link error" ? denial : null,
      });
      if (fault === "cycle rejection") rtpCyclesOrderMock.mockRejectedValueOnce(new Error("cycle rejection"));
      else rtpCyclesOrderMock.mockResolvedValueOnce({
        data: cycles, count: fault === "short cycles" ? 2 : cycles.length, error: fault === "cycle error" ? denial : null,
      });
      await renderPage();
      checkRegionalCounts(Array(4).fill("Unavailable"));
      expect(screen.getByText(/Regional plan links could not be read/)).toBeVisible();
      expect(screen.queryByTestId("project-rtp-linker")).toBeNull();
      expect(screen.queryByText(/In 1 RTP cycle/)).toBeNull();
    });

    it("keeps the four-report scope visible when all recent reports are current", async () => {
      const answer = await reportsLimitMock();
      const additional = ["3", "4"].map((number) => ({
        ...answer.data[1], id: "report-" + number, title: "Council report " + number,
      }));
      reportsLimitMock.mockResolvedValue({ ...answer, data: [...answer.data, ...additional], count: 12 });
      const artifacts = await reportArtifactsOrderMock();
      reportArtifactsOrderMock.mockResolvedValue({
        ...artifacts, data: [...artifacts.data, ...additional.map((report) => ({
          ...artifacts.data[1], report_id: report.id, id: "artifact-" + report.id,
        }))],
      });
      packetEvidencePatch.mockImplementationOnce((db) => {
        db.reports.forEach((report) => { report.updated_at = GENERATED; report.generated_at = GENERATED; });
        db.report_artifacts.forEach((artifact) => {
          artifact.generated_at = GENERATED;
          artifact.metadata_json = currentArtifactMetadata(db.projects[0], GENERATED);
        });
      });
      await renderPage();
      const reporting = document.getElementById("project-reporting") as HTMLElement;
      expect(within(reporting).getByText("Recent packets current")).toBeInTheDocument();
      const cards = reporting.querySelectorAll('a[id^="project-report-"]');
      expect(cards).toHaveLength(4);
      for (const card of cards) {
        const detail = card.querySelector("p.mt-3")!.textContent!;
        expect(detail.trim()).not.toBe("");
        expect(card.textContent!.split(detail)).toHaveLength(2);
      }
      expect(within(reporting).getByText("The recent packets are current")).toBeInTheDocument();
      expect(within(reporting).getByText("Showing 4 most recent of 12")).toBeInTheDocument();
      expect(within(reporting).getByText("Queued").parentElement).toHaveTextContent("Queued12");
      expect(within(reporting).getByRole("link", { name: "Open reports" })).toHaveAttribute(
        "href", "/reports?projectId=70000000-0000-4000-8000-000000000001"
      );
      expect(within(reporting).getByText(/Checks cover up to four recent reports/)).toBeInTheDocument();
      expect(reportsSelectMock).toHaveBeenCalledWith(
        "id, workspace_id, project_id, title, summary, report_type, status, updated_at, generated_at, latest_artifact_kind",
        { count: "exact" }
      );
      expect(reportsWorkspaceMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
      expect(reportsOrderMock).toHaveBeenCalledWith("updated_at", { ascending: false });
      expect(reportsTieMock).toHaveBeenCalledWith("id", { ascending: false });
      expect(reportsLimitMock).toHaveBeenCalledWith(4);
      expect(reportsEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
    });
  });

  it("surfaces project-linked report freshness guidance", async () => {
    await renderPage("overview");

    expect(screen.getByText(/^Report status$/i)).toBeInTheDocument();
    expect(screen.getByText(/Downtown Safety Packet needs attention/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Next action: open this report and regenerate the packet, then review the hold before sharing the packet\./i)
    ).toBeInTheDocument();
    expect(screen.getByText(/2 need attention/i)).toBeInTheDocument();
    expect(screen.getByText(/Showing 2 most recent reports/i)).toBeInTheDocument();
    expect(screen.getAllByText(/^2$/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Recent reports needing refresh, evidence review or a release check/i)).toBeInTheDocument();
    expect(screen.getAllByText(/^With evidence$/).length).toBeGreaterThan(0);
    expect(screen.getByText("Awaiting sign-off", { selector: ".module-summary-label" })).toBeInTheDocument();
    expect(screen.getAllByText(/Blocked gate: G02/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Packet release review/i)).toBeInTheDocument();
    expect(screen.getByText(/Linked project records/i)).toBeInTheDocument();
    expect(screen.getByText(/Check which records are current, missing or due for review/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Linked project records/ })).toBeInTheDocument();
    expect(screen.getByText(/Evidence needs review/i)).toBeInTheDocument();
    expect(screen.getByText(/Scenario basis visible/i)).toBeInTheDocument();
    expect(screen.getByText(/1 scenario set · 1 active · 1 baseline · 1 ready alternative/i)).toBeInTheDocument();
    expect(screen.getByText(/Review the scenario set, then confirm report packets reference the same comparison basis/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Scenario evidence is planning-support context only/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Funding target missing/i)).toBeInTheDocument();
    expect(screen.getByText(/Set the funding need and local match target before using this project in RTP or grant tables/i)).toBeInTheDocument();
    expect(screen.getAllByText(/not an award commitment, eligibility opinion, or reimbursement approval/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Moderation\/handoff pending/i)).toBeInTheDocument();
    expect(screen.getByText(/Source context linked/i)).toBeInTheDocument();
    expect(screen.getAllByText(/No aerial evidence/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/4\/9 retained report items ready for handoff/i)).toBeInTheDocument();
    expect(screen.getByText(/Screening and source context only\. No validated behavioral forecast or autonomous model decision is implied\./i)).toBeInTheDocument();
    const related = within(screen.getByRole("navigation", { name: "Related work" }));
    expect(related.getByRole("link", { name: "Public engagement" })).toHaveAttribute(
      "href", "/engagement?projectId=70000000-0000-4000-8000-000000000001"
    );
    expect(related.getByRole("link", { name: "Explore this project" })).toHaveAttribute(
      "href", "/explore?projectId=70000000-0000-4000-8000-000000000001"
    );
    expect(related.getByRole("link", { name: "Reports for this project" })).toHaveAttribute(
      "href", "/reports?projectId=70000000-0000-4000-8000-000000000001"
    );
    expect(screen.getAllByText(/Refresh recommended/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Suggested Monitor/i)).toBeInTheDocument();
    expect(
      screen.getByText(/staff should refresh the supporting packet before leaning on it for final pursue language/i)
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/not proof of award likelihood/i).length
    ).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Open packet review/i })).toHaveAttribute(
      "href",
      "/reports/report-1#drift-since-generation"
    );
    expect(screen.getByRole("link", { name: "Open Grants for this project" })).toHaveAttribute(
      "href",
      "/grants?focusProjectId=70000000-0000-4000-8000-000000000001"
    );
    expect(screen.getAllByRole("link", { name: /^Open report$/i })[0]).toHaveAttribute(
      "href",
      "/reports/report-1#drift-since-generation"
    );
    expectLinkByHref(/Downtown Safety Packet/i, "/reports/report-1#drift-since-generation");

    // The funding stack, which cites the same packet, is on the "funding" tab.
    await rerenderOnTab("funding");
    expect(
      screen.getByText(
        /Saved comparison context from Downtown Safety Packet requires evidence review before reuse\./i
      )
    ).toBeInTheDocument();
  });

  it.each(REPORT_EVIDENCE_CASES)("counts actual report evidence in project detail: $label", async ({ metadata, supported }) => {
    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: ["report-1", "report-2"].map((report_id) => ({
        report_id, generated_at: "2026-03-28T20:00:00.000Z", metadata_json: metadata,
      })),
      error: null,
    });
    await renderPage();
    const summary = screen.getAllByText(/^With evidence$/)[0].closest("div");
    expect(summary).not.toBeNull();
    expect(within(summary as HTMLElement).getByText(metadata === null ? "Unavailable" : supported ? "2" : "0")).toBeInTheDocument();
  });

  it.each([
    { baseline: "current", title: "prioritizes a governance-only report hold over a newer clean current packet" },
    { baseline: "missing", title: "combines a missing jurisdiction baseline warning with the governance hold" },
    { baseline: "invalid", title: "combines an invalid jurisdiction baseline warning with the governance hold" },
  ] as const)("$title", async ({ baseline }) => {
    projectSingleMock.mockResolvedValueOnce({
      data: {
        ...REPORT_JURISDICTION_INPUT,
        workspace_id: "workspace-1",
        name: "Downtown Mobility Plan",
        summary: "Planning effort focused on corridor safety and access.",
        status: "active",
        plan_type: "corridor_plan",
        delivery_phase: "analysis",
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T18:30:00.000Z",
      },
      error: null,
    });
    reportsLimitMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-2",
          workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001",
          title: "Board Packet",
          summary: null,
          report_type: "board_packet",
          status: "generated",
          updated_at: "2026-03-28T21:00:00.000Z",
          generated_at: "2026-03-28T21:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-1",
          workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001",
          title: "Downtown Safety Packet",
          summary: "Packet with corridor safety recommendations.",
          report_type: "project_status",
          status: "generated",
          updated_at: "2026-03-28T19:00:00.000Z",
          generated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      count: 2,
      error: null,
    });
    reportArtifactsOrderMock.mockResolvedValueOnce({
      data: [
        {
          report_id: "report-2",
          generated_at: "2026-03-28T21:30:00.000Z",
          metadata_json: {
            sourceContext: {
              ...retainedReportJurisdiction(baseline),
              evidenceChainSummary: {
                linkedRunCount: 1,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 2,
                totalProjectRecordCount: 3,
                engagementLabel: "Active",
                engagementItemCount: 4,
                engagementReadyForHandoffCount: 4,
                stageGateLabel: "Complete",
                stageGatePassCount: 2,
                stageGateHoldCount: 0,
                stageGateBlockedGateLabel: null,
              },
            },
          },
        },
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
          metadata_json: {
            sourceContext: {
              ...retainedReportJurisdiction(baseline),
              evidenceChainSummary: {
                linkedRunCount: 2,
                scenarioSetLinkCount: 1,
                projectRecordGroupCount: 3,
                totalProjectRecordCount: 5,
                engagementLabel: "Active",
                engagementItemCount: 9,
                engagementReadyForHandoffCount: 4,
                stageGateLabel: "Hold present",
                stageGatePassCount: 1,
                stageGateHoldCount: 1,
                stageGateBlockedGateLabel:
                  "G02 · Agreements, Procurement, and Civil Rights Setup",
              },
            },
          },
        },
      ],
      error: null,
    });

    await renderPage();

    expect(screen.getByText(/Downtown Safety Packet needs attention/i)).toBeInTheDocument();
    expect(screen.queryByText(/Board Packet needs attention/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(baseline === "current"
        ? "Open this report and review the hold before sharing the packet."
        : "Review this report’s evidence before reusing its packet, then review the hold before sharing the packet.")
    ).toBeInTheDocument();
    if (baseline === "current") {
      expect(screen.getAllByText("The latest packet is current with the saved report record and tracked source timestamps.").length).toBeGreaterThan(0);
      expect(screen.queryByText("Source evidence unassessed")).not.toBeInTheDocument();
    } else {
      expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
      expect(screen.queryByText("Packet current")).not.toBeInTheDocument();
      const refreshSummary = screen.getByText("Refresh recommended").closest("div");
      expect(within(refreshSummary as HTMLElement).getByText("0")).toBeInTheDocument();
      expect(screen.queryByText("The latest packet is current with the saved report record and tracked source timestamps.")).not.toBeInTheDocument();
      expect(screen.queryByText(/regenerate the packet/i)).not.toBeInTheDocument();
      expect(screen.getAllByText(baseline === "missing"
        ? /historical packet did not track a comparable jurisdiction baseline/i
        : /jurisdiction assessment could not be checked against current inputs/i).length).toBeGreaterThan(0);
    }
    expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining("jurisdiction_context"));
    expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"), expect.objectContaining({ projectId: "70000000-0000-4000-8000-000000000001", reportIds: expect.arrayContaining(["report-1", "report-2"]) }));
    expect(screen.getAllByText(/Blocked gate: G02/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(baseline === "current" ? /1 needs attention/i : /2 need attention/i).length).toBeGreaterThan(0);
  });

  it("keeps artifact-backed linked reports in current-packet posture when report generated_at is null", async () => {
    const projectResult = await projectSingleMock();
    projectSingleMock.mockResolvedValueOnce({
      ...projectResult, data: { ...projectResult.data, ...REPORT_JURISDICTION_INPUT },
    });
    const artifactResult = await reportArtifactsOrderMock();
    reportArtifactsOrderMock.mockResolvedValueOnce({
      ...artifactResult,
      data: artifactResult.data.map((artifact: {
        report_id: string; generated_at: string;
        metadata_json: { sourceContext: Record<string, unknown> };
      }) => ({ ...artifact, metadata_json: { ...artifact.metadata_json,
        sourceContext: { ...artifact.metadata_json.sourceContext, ...retainedReportJurisdiction("current") },
      } })),
    });
    reportsLimitMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-1",
          workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001",
          title: "Downtown Safety Packet",
          summary: "Packet with corridor safety recommendations.",
          report_type: "project_status",
          status: "generated",
          updated_at: "2026-03-28T21:10:00.000Z",
          generated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001",
          title: "Board Packet",
          summary: null,
          report_type: "board_packet",
          status: "generated",
          updated_at: "2026-03-28T19:00:00.000Z",
          generated_at: null,
          latest_artifact_kind: "html",
        },
      ],
      count: 2,
      error: null,
    });

    await renderPage();

    const boardPacketCard = screen
      .getAllByText("Board Packet")
      .map((node) => node.closest("a"))
      .find((node) => node?.getAttribute("href") === "/reports/report-2#packet-release-review");

    expect(boardPacketCard).not.toBeNull();
    expect(boardPacketCard).toHaveAttribute("href", "/reports/report-2#packet-release-review");
    expect(within(boardPacketCard as HTMLElement).getByText(
      "The latest packet is current with the saved report record and tracked source timestamps."
    )).toBeInTheDocument();
    expect(within(boardPacketCard as HTMLElement).queryByText("No packet yet")).not.toBeInTheDocument();
    expect(within(boardPacketCard as HTMLElement).queryByText("Source evidence unassessed")).not.toBeInTheDocument();
    expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining("jurisdiction_context"));
    expect(packetProjectionMock).toHaveBeenCalledWith(expect.stringContaining("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text"), expect.objectContaining({ projectId: "70000000-0000-4000-8000-000000000001", reportIds: expect.arrayContaining(["report-1", "report-2"]) }));
  });

  it("surfaces deliverable budget chips and honest coverage copy", async () => {
    deliverablesLimitMock.mockResolvedValue({
      data: [
        {
          id: "deliverable-1",
          title: "Existing Conditions Memo",
          summary: null,
          owner_label: null,
          due_date: null,
          status: "in_progress",
          created_at: "2026-03-28T18:00:00.000Z",
          budget_amount: 1000,
          percent_complete: 50,
        },
        {
          id: "deliverable-2",
          title: "Corridor Map Set",
          summary: null,
          owner_label: null,
          due_date: null,
          status: "not_started",
          created_at: "2026-03-28T18:00:00.000Z",
          budget_amount: null,
          percent_complete: null,
        },
      ],
      error: null,
    });
    spendEntriesLimitMock.mockResolvedValue({
      data: [
        {
          id: "spend-1",
          deliverable_id: "deliverable-1",
          entry_date: "2026-07-01",
          amount: 500,
          description: "Traffic counts subconsultant",
          vendor_label: null,
          created_at: "2026-07-01T18:00:00.000Z",
        },
      ],
      error: null,
    });

    await renderPage("funding");

    // Chip on the deliverable row AND the budget panel row: burn 50% at 50%
    // complete is on pace; the unbudgeted deliverable gets the honest refusal.
    expect(screen.getAllByText("On pace").length).toBeGreaterThan(0);
    expect(screen.getAllByText("No budget entered").length).toBeGreaterThan(0);
    // Coverage copy names the partial basis instead of implying a total.
    expect(screen.getByText(/1 of 2 deliverables budgeted\./i)).toBeInTheDocument();
    expect(screen.getByText(/Budget and actual spending/i)).toBeInTheDocument();
    expect(screen.getByTestId("project-spend-entry-form")).toBeInTheDocument();
    // The entry behind the spending figure is listed, with its controls.
    expect(screen.getByRole("button", { name: "Edit Traffic counts subconsultant" })).toBeInTheDocument();

    // A member may read the ledger and not change it.
    projectMembershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });
    await rerenderOnTab("funding");
    expect(screen.getByRole("heading", { name: "Traffic counts subconsultant" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Traffic counts subconsultant" })).toBeNull();
    expect(screen.queryByTestId("project-spend-entry-form")).toBeNull();
  });

  /**
   * The delivery board is where the deliverable status, budget and
   * percent-complete controls live. Nothing above pins it: every assertion
   * this file makes about deliverables ("On pace", "No budget entered") is
   * satisfied by the budget PANEL alone, so removing `<ProjectDeliveryBoard>`
   * from the page would fail no test and silently take four write controls off
   * the screen. These anchors are rendered only by the board.
   */
  it("mounts the delivery board, which is the only surface carrying the record write controls", async () => {
    await renderPage("delivery");

    expect(document.querySelector("#project-deliverables")).not.toBeNull();
    expect(document.querySelector("#project-milestones")).not.toBeNull();
    expect(document.querySelector("#project-submittals")).not.toBeNull();
    expect(screen.getByText("Deliverables")).toBeInTheDocument();
  });

  it("shows an empty reporting state when no reports are linked", async () => {
    reportsLimitMock.mockResolvedValueOnce({ data: [], count: 0, error: null });

    await renderPage("overview");

    const grants = screen.getByRole("link", { name: "Open Grants for this project" });
    expect(grants).toBeVisible();
    expect(grants).toHaveAttribute("href", "/grants?focusProjectId=70000000-0000-4000-8000-000000000001");

    expect(
      screen.getByText(/No reports are linked to this project yet\./i)
    ).toBeInTheDocument();
  });

  it("withholds totals for duplicate awards even with an exact count", async () => {
    const award = { id: "a", awarded_amount: 200000, match_amount: 50000 };
    fundingAwardsLimitMock.mockResolvedValue({ data: [award, award], count: 2, error: null });
    await renderPage("funding");
    expect(document.body).toHaveTextContent("Complete project funding details are unavailable. Totals remain unassessed.");
  });

  it("says a closed award was ASSERTED on import rather than earned against invoices", async () => {
    // The regression this pins: the closure-provenance columns
    // (20260729000001) existed, the API wrote them, and the panel knew how to
    // render them — but this page's select never asked for them, so every
    // closed award reached a planner as an unexplained green "Fully spent".
    // Nothing type-checks a select string, so the whole distinction was lost
    // silently, everywhere, permanently.
    fundingAwardsLimitMock.mockResolvedValue({
      data: [
        {
          id: "award-1",
          project_id: "70000000-0000-4000-8000-000000000001",
          program_id: null,
          funding_opportunity_id: null,
          title: "Legacy ATP construction award",
          awarded_amount: 250000,
          match_amount: 0,
          match_posture: "secured",
          obligation_due_at: null,
          spending_status: "fully_spent",
          closure_basis: "recorded_on_import",
          closed_at: "2026-05-01T18:00:00.000Z",
          closure_note: "Closed in the agency ledger years before this workspace existed.",
          reopened_at: null,
          risk_flag: "none",
          notes: null,
          updated_at: "2026-05-02T18:00:00.000Z",
          created_at: "2026-04-01T18:00:00.000Z",
          funding_opportunities: null,
          programs: null,
        },
      ],
      error: null,
    });

    await renderPage("funding");

    const [awardColumns, awardOptions] = fundingAwardsSelectMock.mock.calls[0];
    for (const column of ["spending_status", "closure_basis", "closed_at", "closure_note", "closure_released_amount", "reopened_at"]) {
      expect(awardColumns, `the funding_awards select must name ${column}`).toContain(column);
    }
    expect(awardOptions).toEqual({ count: "exact" });
    for (const column of ["latest_handoff_revision_id", "current_handoff_revision_id", "currency_code", "has_source_backed_issuance"]) {
      expect(awardColumns.split(", ")).toContain(column);
    }
    expect(fundingAwardsEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
    expect(fundingOpportunitiesSelectMock).toHaveBeenCalledWith(
      expect.stringContaining("has_source_backed_issuance"),
      { count: "exact" },
    );
    expect(fundingOpportunitiesEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
    expect(invoicesSelectMock).toHaveBeenCalledWith(
      expect.stringContaining("award_handoff_revision_id, currency_code, handoff_applicable_revision_id"),
      { count: "exact" },
    );
    expect(awardInvoicesInMock).toHaveBeenCalledWith("funding_award_id", ["award-1"]);

    // The same vocabulary the /grants close-out control uses — one language for
    // one fact, sourced from the programs catalog by both surfaces.
    expect(screen.getByText("Recorded as already closed")).toBeInTheDocument();
    expect(screen.getByText(/No invoice coverage was checked/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Closed in the agency ledger years before this workspace existed\./i)
    ).toBeInTheDocument();
    // And never the finding it is not.
    expect(screen.queryByText("Closed out on invoice coverage")).toBeNull();
    expect(screen.queryByText(/Paid invoices covered the full awarded amount/i)).toBeNull();
  });

  it("does not claim a closure basis it was never given", async () => {
    // The honest degrade has to keep working: a page that stops selecting the
    // columns must say it does not know, rather than fall back to the reassuring
    // reading. This is the state the whole app was stuck in before the select
    // was fixed, and it is still the right answer whenever the columns are
    // genuinely absent.
    fundingAwardsLimitMock.mockResolvedValue({
      data: [
        {
          id: "award-2",
          project_id: "70000000-0000-4000-8000-000000000001",
          program_id: null,
          funding_opportunity_id: null,
          title: "Award read without its provenance columns",
          awarded_amount: 100000,
          match_amount: 0,
          match_posture: "secured",
          obligation_due_at: null,
          spending_status: "fully_spent",
          risk_flag: "none",
          notes: null,
          updated_at: "2026-05-02T18:00:00.000Z",
          created_at: "2026-04-01T18:00:00.000Z",
          funding_opportunities: null,
          programs: null,
        },
      ],
      error: null,
    });

    await renderPage("funding");

    expect(screen.getByText("Closure basis not loaded")).toBeInTheDocument();
    expect(screen.getByText(/is not recorded in what was loaded here/i)).toBeInTheDocument();
    expect(screen.queryByText("Closed out on invoice coverage")).toBeNull();
  });

  it("discloses a database behind the closure migration instead of reporting no awards", async () => {
    // Adding a column to a select buys a new failure mode: PostgREST answers a
    // select naming a column the deployed schema lacks with `column
    // funding_awards.closure_basis does not exist` (42703), the read returns
    // `data: null`, and the award lane collapses to its empty state — "No
    // funding awards are recorded for this project yet." over a project that
    // has several. That is an absence stated as a fact, and it is caused by the
    // page asking for more, so the page owes the disclosure.
    fundingAwardsLimitMock.mockResolvedValue({
      data: null,
      error: { message: "column funding_awards.closure_basis does not exist" },
    });

    await renderPage("funding");

    expect(
      screen.getByText(/Funding awards are not shown, which does not mean this project has none/i)
    ).toBeInTheDocument();
    // The migration is named for whoever runs the installation, behind the disclosure.
    expect(
      screen.getByText(/award records appear after the funding award migrations are applied/i).closest("details")
    ).not.toBeNull();
    expect(screen.queryByText(/No funding awards are linked to this project yet\./i)).toBeNull();
  });

  /**
   * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER.
   *
   * `const { data } = await supabase…` hands back `null` for both "there is
   * nothing here" and "this query failed", and this page had five of them. The
   * four record lanes below each printed "No X recorded yet." — a claim about
   * the project — on the strength of a broken query, and the project read
   * itself answered notFound(), telling a planner their project did not exist.
   *
   * Each case is asserted three ways on purpose: the false sentence is gone,
   * the disclosure is present, AND the ordinary empty state still appears when
   * the read SUCCEEDS with nothing. Without that third assertion a page that
   * always warns would pass.
   */
  describe("a failed read is disclosed, never rendered as an answer", () => {
    it("does not 404 when the project read FAILS — that is not the same fact as absent", async () => {
      projectSingleMock.mockResolvedValueOnce({
        data: null,
        error: { code: "42703", message: 'column projects.place_set_at does not exist' },
      });

      render(await ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) }));

      expect(notFoundMock).not.toHaveBeenCalled();
      expect(screen.getByText(/Project unavailable/i)).toBeInTheDocument();
      // The honest half: it must NOT claim the project is missing.
      expect(
        screen.getByText(/not a statement that the project is missing/i)
      ).toBeInTheDocument();
      // Internal page, so the operator detail is shown rather than hidden.
      expect(screen.getByText(/column projects\.place_set_at does not exist/i)).toBeInTheDocument();
    });

    it("still 404s on PostgREST's real 'no row matched', which IS an absence", async () => {
      projectSingleMock.mockResolvedValueOnce({
        data: null,
        error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
      });

      await expect(
        ProjectDetailPage({ params: Promise.resolve({ projectId: "70000000-0000-4000-8000-000000000001" }) })
      ).rejects.toThrow("notFound");
      expect(notFoundMock).toHaveBeenCalled();
    });

    // `/projects/new` used to reach `.eq("id", "new")`, Postgres refused the
    // cast with 22P02, and the page above quoted it as "could not be read". A
    // string that is not a uuid names no project: notFound(), with no query.
    it.each(["new", "project-1", "70000000-0000-4000-8000-00000000000"])(
      "answers notFound() for the malformed id %j without querying",
      async (projectId) => {
        await expect(ProjectDetailPage({ params: Promise.resolve({ projectId }) })).rejects.toThrow("notFound");
        expect(notFoundMock).toHaveBeenCalledOnce();
        expect(createClientMock).not.toHaveBeenCalled();
        expect(projectEqMock).not.toHaveBeenCalled();
        expect(projectSingleMock).not.toHaveBeenCalled();
      }
    );

    it("says the risk register could not be read instead of 'No risks recorded yet.'", async () => {
      const failRisksRead = () =>
        risksLimitMock.mockResolvedValueOnce({
          data: null,
          error: { message: "permission denied for table project_risks" },
        });
      failRisksRead();

      // The risk register is on the "record" tab.
      await renderPage("record");

      expect(screen.queryByText(/No risks recorded yet\./i)).toBeNull();
      expect(screen.getByText(/Project risks could not be read/i)).toBeInTheDocument();
      // The page-level disclosure names the lane and disowns the empty panels.
      expect(screen.getByText(/This page could not read project risks\./i)).toBeInTheDocument();
      expect(
        screen.getByText(/permission denied for table project_risks/i)
      ).toBeInTheDocument();

      // The header count is on the "overview" tab; the failure is armed again
      // because each render reads the register once.
      failRisksRead();
      await rerenderOnTab("overview");
      // And the header count is unknown, not zero — a 0 here reads as "no open
      // risks on this project", which is the reassuring direction of the error.
      const openRisks = screen.getByText("Open risks").closest("div") as HTMLElement;
      expect(within(openRisks).getByText("—")).toBeInTheDocument();
      expect(within(openRisks).queryByText("0")).toBeNull();
      expect(within(openRisks).getByText(/Risk count unavailable/i)).toBeInTheDocument();
    });

    it("says the issue log could not be read instead of 'No issues logged yet.'", async () => {
      const failIssuesRead = () =>
        issuesLimitMock.mockResolvedValueOnce({
          data: null,
          error: { message: "permission denied for table project_issues" },
        });
      failIssuesRead();

      // The issue log is on the "record" tab.
      await renderPage("record");

      expect(screen.queryByText(/No issues logged yet\./i)).toBeNull();
      expect(screen.getByText(/Project issues could not be read/i)).toBeInTheDocument();

      // The header count is on the "overview" tab.
      failIssuesRead();
      await rerenderOnTab("overview");
      const openIssues = screen.getByText("Open issues").closest("div") as HTMLElement;
      expect(within(openIssues).getByText("—")).toBeInTheDocument();
      expect(within(openIssues).getByText(/Issue count unavailable/i)).toBeInTheDocument();
    });

    it("says the decision and meeting logs could not be read, and names both", async () => {
      decisionsLimitMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table project_decisions" },
      });
      meetingsLimitMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table project_meetings" },
      });

      // Both logs are on the "record" tab.
      await renderPage("record");

      expect(screen.queryByText(/No decisions logged yet\./i)).toBeNull();
      expect(screen.queryByText(/No meetings logged yet\./i)).toBeNull();
      expect(screen.getByText(/Project decisions could not be read/i)).toBeInTheDocument();
      expect(screen.getByText(/Project meetings could not be read/i)).toBeInTheDocument();
      expect(
        screen.getByText(/could not read project decisions and project meetings\./i)
      ).toBeInTheDocument();
    });

    /**
     * CLASSIFY FIRST, THEN COLLECT WHAT IS LEFT.
     *
     * Most reads on this page are written
     * `looksLikePendingSchema(x.error?.message) ? [] : (x.data ?? [])`, which
     * looks like error handling but classifies exactly ONE failure — a database
     * behind a migration. Every other error (a revoked grant, an RLS policy
     * change, a dropped connection) fails that test, falls into the else branch,
     * and becomes `[]` — an answer. The award lane then states "No funding
     * awards are recorded for this project yet." over an agency's real money,
     * and the summary tiles above it total that money to $0.
     *
     * The pending-migration case is already covered above; this is the other,
     * larger half of the same read.
     */
    it("does not report an empty award stack when the award read failed for a reason that is NOT a pending migration", async () => {
      fundingAwardsLimitMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table funding_awards" },
      });

      // The award lane, where the false empty state would appear, is on "funding".
      await renderPage("funding");

      expect(
        screen.queryByText(/No funding awards are linked to this project yet\./i)
      ).toBeNull();
      expect(screen.getByText(/could not read project funding awards/i)).toBeInTheDocument();
    });

    it("keeps the ordinary empty states when the reads SUCCEED and there is genuinely nothing", async () => {
      // The default harness returns `{ data: [], error: null }` for all four.
      // The four logs are on the "record" tab.
      await renderPage("record");

      expect(screen.getByText(/No risks recorded yet\./i)).toBeInTheDocument();
      expect(screen.getByText(/No issues logged yet\./i)).toBeInTheDocument();
      expect(screen.getByText(/No decisions logged yet\./i)).toBeInTheDocument();
      expect(screen.getByText(/No meetings logged yet\./i)).toBeInTheDocument();
      // And no disclosure at all — otherwise the banner proves nothing. Checked
      // on every tab, as the single-scroll page did.
      await expectOnEveryTab(() => {
        expect(screen.queryByText(/Partial project data unavailable/i)).toBeNull();
        expect(screen.queryByText(/could not be read(?:, so this panel is unavailable|\. This does not mean none are recorded)/i)).toBeNull();
      });
      // The header count is on the "overview" tab.
      await rerenderOnTab("overview");
      const openRisks = screen.getByText("Open risks").closest("div") as HTMLElement;
      expect(within(openRisks).getByText("0")).toBeInTheDocument();
    });
  });

  /**
   * DELIVERY AND MONEY LANES: a failed read may not read as "nothing recorded".
   *
   * Each of these lanes classified one failure — a migration this deployment has
   * not run — and let every other error fall through into `[]`. The panels then
   * stated it: "No milestones recorded yet", "No submittals recorded yet", "No
   * funding opportunities are linked to this project yet". A revoked grant or a
   * changed policy is not a fact about a project's schedule or its pursuit of
   * money, and a planner acting on those sentences re-enters work that exists.
   */
  it("says milestones could not be read rather than that none are recorded", async () => {
    milestonesLimitMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table project_milestones" },
    });

    await renderPage("delivery");

    expect(screen.queryByText("No milestones recorded yet.")).toBeNull();
    expect(screen.getByText(/Milestones could not be read/i)).toBeInTheDocument();
    expect(screen.getByText(/failed lookup, not a schedule with nothing in it/i)).toBeInTheDocument();
    expect(screen.getByText(/could not read this project's milestones/i)).toBeInTheDocument();
  });

  it("hands the project's awards to the submittal forms and names the one a submittal went out under", async () => {
    const award = { id: "a0000000-0000-4000-8000-000000000001", title: "Safety award", awarded_amount: 1000, match_amount: 0 };
    fundingAwardsLimitMock.mockResolvedValue({ data: [award], error: null });
    submittalsLimitMock.mockResolvedValue({
      data: [{ id: "s-1", title: "Quarterly report", submittal_type: "progress_report", status: "draft", review_cycle: 1, created_at: "2026-01-01", funding_award_id: award.id, funding_awards: { title: award.title } }],
      error: null,
    });

    await renderPage("delivery");

    expect(JSON.parse(screen.getAllByTestId("project-record-composer")[0].dataset.awards ?? "null")).toEqual([{ id: award.id, title: award.title }]);
    const row = document.getElementById("project-submittal-s-1") as HTMLElement;
    expect(within(row).getByText("Award Safety award")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Edit Quarterly report" }));
    expect(within(row).getByLabelText("Award")).toHaveValue(award.id);
    expect(submittalsSelectMock.mock.calls[0]).toEqual([expect.stringContaining(`funding_award_id, ${SUBMITTAL_AWARD_SELECT}`)]);
  });

  it("says submittals could not be read rather than that none are recorded", async () => {
    submittalsLimitMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table project_submittals" },
    });

    await renderPage("delivery");

    expect(screen.queryByText("No submittals recorded yet.")).toBeNull();
    expect(screen.getByText(/Submittals could not be read/i)).toBeInTheDocument();
  });

  it("says linked funding opportunities could not be read rather than that none are linked", async () => {
    fundingOpportunitiesLimitMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table funding_opportunities" },
    });

    await renderPage("funding");

    expect(screen.queryByText("No funding opportunities are linked to this project yet.")).toBeNull();
    expect(screen.getByText(/Linked funding opportunities could not be read/i)).toBeInTheDocument();
  });

  it.each([false, true])("shows dedicated ceiling explanations beside project notes, fallback %s", async (fallback) => {
    const result = { data: [{ id: "ceiling-request", funding_award_id: "ceiling-award", request_receipts: [], invoice_number: "CEILING-1", billing_basis: "time_and_materials", status: "submitted", invoice_date: "2026-01-01", due_date: null, amount: 100, retention_percent: 0, retention_amount: 0, net_amount: 100, supporting_docs_status: "complete", submitted_to: null, caltrans_posture: "not_assessed", notes: "Prior project note", over_ceiling_note: "Dedicated project basis", created_at: "2026-01-01", funding_awards: { id: "ceiling-award", title: "Pedestrian inventory and public meeting records" } }], error: null };
    if (fallback) invoicesLimitMock.mockResolvedValueOnce({ data: null, error: { message: "column reimbursement_profile_id does not exist" } });
    invoicesLimitMock.mockResolvedValue(result);
    await renderPage("funding");
    expect(screen.getByText("Award Pedestrian inventory and public meeting records")).toHaveClass(
      "max-w-full", "whitespace-normal", "[overflow-wrap:anywhere]"
    );
    expect(screen.getByText("Prior project note")).toBeInTheDocument();
    expect(screen.getByText("Over-ceiling explanation:").parentElement).toHaveTextContent("Dedicated project basis");
    expect(invoicesSelectMock.mock.calls).toHaveLength(fallback ? 2 : 1);
    for (const [columns] of invoicesSelectMock.mock.calls) expect(columns.split(", ")).toContain("over_ceiling_note");
  });

  it("discloses a failed reimbursement-invoice read", async () => {
    invoicesLimitMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table billing_invoice_records" },
    });

    await renderPage();

    expect(screen.getByText(/could not read reimbursement invoices for this project/i)).toBeInTheDocument();
  });

  it.each([
    [null, "Jurisdiction not declared."],
    [{ version: 1, state: "unresolved", entries: [], recordedBy: "22222222-2222-4222-8222-222222222222", recordedAt: "2026-10-15T00:00:00.000Z" }, "Jurisdiction explicitly unresolved. Study-place fallback is disabled."],
    [{ version: 2 }, "Saved jurisdiction is invalid or could not be read. Jurisdiction assessment is unavailable."],
    [undefined, "Saved jurisdiction is invalid or could not be read. Jurisdiction assessment is unavailable."],
  ])("passes selected raw jurisdiction context %j to the validating editor", async (context, disclosure) => {
    const result = await projectSingleMock();
    projectSingleMock.mockResolvedValueOnce({ ...result, data: { ...result.data, jurisdiction_context: context } });

    await renderPage();

    expect(projectSelectMock).toHaveBeenCalledWith(expect.stringContaining("jurisdiction_context"));
    expect(within(document.getElementById("project-jurisdiction")!).getByText(disclosure)).toBeInTheDocument();
  });

  it("keeps the ordinary empty states when the reads succeeded and there is nothing", async () => {
    await renderPage("delivery");

    expect(projectSelectMock, "project page must read the complete geography and jurisdiction projection").toHaveBeenCalledWith(
      "id, workspace_id, name, summary, status, plan_type, delivery_phase, estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year, estimated_cost_source_document_id, estimated_cost_recorded_at, created_at, updated_at, rtp_posture, rtp_posture_updated_at, jurisdiction_context, latitude, longitude, place_source, place_kind, place_ref, place_label, place_country_code, place_subdivision_code, place_min_lon, place_min_lat, place_max_lon, place_max_lat, place_geometry_geojson, place_set_at"
    );
    expect(screen.getByText("No milestones recorded yet.")).toBeInTheDocument();
    expect(screen.getByText("No submittals recorded yet.")).toBeInTheDocument();
    // No disclosure anywhere on the record, checked on every tab.
    await expectOnEveryTab(() => {
      expect(screen.queryAllByText(/could not be read/i), "successful legacy-null reads must show zero unavailable disclosures").toHaveLength(0);
    });
  });

  /**
   * THE WIRING PROOF, and the only assertion here that spans the whole defect.
   *
   * The banner and the board are built from the same reads, and they disagreed:
   * `ReadFailureLog.describe()` promised the reader that anything downstream of
   * a failed read "is shown as unavailable rather than as zero", while the
   * crosslink board three inches below it stamped that same lane "Not linked"
   * and told the planner to go run a crash acquisition that may already exist.
   *
   * Proving it needs ONE named read to fail — which is why the crash-ingest
   * mock had to be hoisted out of the table switch. A mocked Supabase client
   * returns its fixture no matter what is asked of it, so a harness that cannot
   * fail a specific query cannot see this class of bug at all; that is how it
   * shipped twice.
   */
  describe("the crosslink board agrees with the page banner about a failed read", () => {
    function crosslinkBoard() {
      return document.getElementById("project-spine-crosslinks") as HTMLElement;
    }

    function crosslinkRow(laneName: string) {
      const link = within(crosslinkBoard()).getAllByText(laneName).find((node) => node.closest("a"));
      expect(link?.closest("a")).toHaveAttribute("href");
      return link?.closest("article") as HTMLElement;
    }

    it("keeps a linked campaign visible before any report artifact exists", async () => {
      reportArtifactsOrderMock.mockResolvedValue({ data: [], error: null });
      engagementCampaignsLimitMock.mockResolvedValue({ data: [{
        id: "campaign-linked", title: "Linked consultation", status: "draft",
        created_at: "2026-03-28T18:00:00.000Z", updated_at: "2026-03-28T18:00:00.000Z",
      }], error: null });
      await renderPage();
      const row = crosslinkRow("Engagement evidence");
      expect(within(row).getByText("Report evidence not retained")).toBeInTheDocument();
      expect(within(row).getByText("1 recent linked campaign; 0/0 retained report items ready for handoff")).toBeInTheDocument();
      expect(within(row).queryByText(/Create or attach/)).toBeNull();
      expect(engagementCampaignsSelectMock).toHaveBeenCalledWith("id, title, status, updated_at, created_at");
    });

    it("keeps a failed coverage join unknown even when the lead-campaign read succeeds", async () => {
      reportArtifactsOrderMock.mockResolvedValue({ data: [], error: null });
      campaignProjectsEqMock.mockResolvedValue({ data: null, error: { message: "coverage join denied" } });
      await renderPage();
      const row = crosslinkRow("Engagement evidence");
      expect(within(row).getByText("Could not be read")).toBeInTheDocument();
      expect(within(row).queryByText("No campaign or report evidence")).toBeNull();
      expect(campaignProjectsSelectMock).toHaveBeenCalledWith("campaign_id", { count: "exact" });
      expect(campaignProjectsEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
    });

    it("keeps failed campaign coverage unknown on the evidence board", async () => {
      reportArtifactsOrderMock.mockResolvedValue({ data: [], error: null });
      engagementCampaignsLimitMock.mockResolvedValue({ data: null,
        error: { code: "42501", message: "campaign coverage denied" } });
      await renderPage();
      const row = crosslinkRow("Engagement evidence");
      expect(within(row).getByText("Could not be read")).toBeInTheDocument();
      expect(within(row).queryByText("No campaign or report evidence")).toBeNull();
      expect(within(row).queryByText(/0 recent linked campaigns/)).toBeNull();
    });

    it("names the crash-ingest lane in the banner AND marks it unavailable on the board", async () => {
      safetyIngestsLimitMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table safety_crash_ingests" },
      });

      await renderPage();

      expect(
        screen.getByText(/could not read crash records linked to this project/i)
      ).toBeInTheDocument();
      expect(document.body.textContent).not.toContain("permission denied for table safety_crash_ingests");
      expect(screen.getByTestId("project-rtp-linker")).toHaveAttribute(
        "data-crash-notice", "Crash records could not be verified. Check Safety before using this rating."
      );

      // THE LIE FIRST, deliberately. These are the two sentences the board
      // printed over a failed read, so asserting their absence before asserting
      // the replacement makes an unwired map fail as what it is.
      const board = crosslinkBoard();
      expect(within(board).queryByText("No crash acquisition")).toBeNull();
      expect(
        within(board).queryByText(/No crash acquisition is linked to this project yet\./i)
      ).toBeNull();

      const safetyRow = within(board).getByText("Could not be read").closest("article") as HTMLElement;
      expect(within(safetyRow).getByText("Unavailable")).toBeInTheDocument();
      expect(within(safetyRow).queryByText("Not linked")).toBeNull();
      expect(within(safetyRow).getByText(/Unreadable records are not evidence of an empty result/i)).toBeInTheDocument();
    });

    it("keeps a failed crash request distinct from a completed request for zero crashes", async () => {
      const failed = {
        id: "crash-attempt", project_id: rtpLink.project_id, workspace_id: "workspace-1",
        status: "failed", created_at: "2026-12-04T00:00:00Z", source_label: "County file",
        coverage_state: "source_unavailable", crash_count: 0, geocoded_count: 0,
      };
      safetyIngestsLimitMock.mockResolvedValueOnce({ data: [failed], count: 1, error: null });
      await renderPage();
      const board = crosslinkBoard();
      expect(within(board).getByText("The latest crash data request failed.")).toBeVisible();
      const request = crosslinkRow("Safety evidence");
      expect(within(request).getByText("Open Safety to check request status and coverage before citing crash counts.")).toBeVisible();
      const disclosure = request.querySelector("summary");
      expect(disclosure).toBeVisible();
      fireEvent.click(disclosure!);
      expect(within(request).getByText("This request cannot establish how many crashes occurred.")).toBeVisible();
      expect(within(board).queryByText(/0 ingested|returned no crash records|No crash acquisition/)).toBeNull();
      expect(screen.getByTestId("project-rtp-linker")).toHaveAttribute(
        "data-crash-notice", "The latest crash data request failed. No completed crash data is available. Crash totals are unknown."
      );
    });

    it("keeps earlier crash evidence on the project when a newer request is pending", async () => {
      const latest = {
        id: "request-nine", project_id: rtpLink.project_id, workspace_id: "workspace-1",
        status: "pending", created_at: "2026-12-05T00:00:00Z", source_label: "County file",
        coverage_state: "switrs_legacy_local", crash_count: 0, geocoded_count: 0,
      };
      const completed = {
        ...latest, id: "completed", status: "ready", created_at: "2026-12-01T00:00:00Z",
        source_id: "county", years_requested: [2025], crash_count: 5, geocoded_count: 3, stored_count: 3,
      };
      safetyIngestsLimitMock.mockResolvedValueOnce({ data: [latest], count: 9, error: null })
        .mockResolvedValueOnce({ data: [completed], count: 1, error: null });
      const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "sentinel" } });
      createClientMock.mockResolvedValueOnce({
        auth: { getUser: authGetUserMock }, from: fromMock,
        rpc: (name: string, args: { p_project_id: string }) =>
          name === "safety_crash_evidence_counts" ? rpc(name, args) : budgetRpcMock(name, args),
      });
      await renderPage();
      const board = crosslinkBoard();
      expect(within(board).getByText("The latest crash data request is waiting to start.")).toBeVisible();
      expect(within(board).getByText("9 crash data requests")).toBeVisible();
      expect(within(board).queryByText(/0 ingested|returned no crash records/)).toBeNull();
      const linker = screen.getByTestId("project-rtp-linker");
      expect(linker).toHaveAttribute("data-crash-id", "completed");
      expect(linker).toHaveAttribute(
        "data-crash-notice", "The latest crash data request is waiting to start. These records come from the last completed request."
      );
      expect(rpc).toHaveBeenCalledExactlyOnceWith("safety_crash_evidence_counts", {
        p_workspace_id: "workspace-1", p_ingest_ids: ["completed"],
      });
      expect(document.body.textContent).not.toContain("sentinel");
    });

    it("still says the safety lane is empty when the read SUCCEEDS with nothing", async () => {
      // Without this the test above passes on a board that always warns, and
      // the honest empty state — which is the common case — would be gone.
      await renderPage();

      const board = crosslinkBoard();
      expect(within(board).getByText("No crash acquisition")).toBeInTheDocument();
      expect(within(board).queryByText("Could not be read")).toBeNull();
      expect(within(board).queryByText("Unavailable")).toBeNull();
      expect(screen.queryByText(/Partial project data unavailable/i)).toBeNull();
    });

    /**
     * ONE SCREEN, FOUR SURFACES, AND THEY DISAGREED.
     *
     * On a failed aerial read this page said all of these at once: the banner
     * named the failure, the crosslink board said "Could not be read", the
     * readiness rollup said "No aerial mission or evidence package is linked",
     * and the evidence panel said "No aerial missions linked yet. Log the first
     * mission…" and offered the creator. The last two are claims about the
     * project, and they are the ones a planner acts on — by re-entering a
     * mission that may already exist.
     */
    it("agrees across the banner, the crosslink board, the readiness rollup and the evidence panel on a failed aerial read", async () => {
      aerialMissionsOrderMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table aerial_missions" },
      });

      // The banner, the crosslink board and the readiness rollup are on
      // "overview"; the evidence panel is on "evidence" and is checked below.
      await renderPage("overview");

      // THE THREE SENTENCES THAT WERE ON SCREEN, asserted absent first so an
      // unwired surface fails as what it is.
      expect(screen.queryByText("No aerial mission or evidence package is linked.")).toBeNull();
      expect(screen.queryByText("No aerial evidence")).toBeNull();

      expect(
        screen.getByText(/could not read aerial missions and evidence packages/i)
      ).toBeInTheDocument();

      const aerialRow = crosslinkRow("Aerial evidence");
      expect(within(aerialRow).getByText("Could not be read")).toBeInTheDocument();

      const rollup = document.getElementById("project-spine-readiness") as HTMLElement;
      expect(
        within(rollup).getByText(
          "Aerial evidence could not be read, so whether it is linked remains unknown."
        )
      ).toBeInTheDocument();
      // The lane's count line goes too: "0 missions · 0 packages" printed beside
      // "could not be read" is the same claim being refused an inch to its left.
      expect(within(rollup).queryByText("0 missions · 0 packages")).toBeNull();

      await rerenderOnTab("evidence");
      expect(screen.queryByText(/No aerial missions linked yet\./i)).toBeNull();
      expect(
        screen.getByText(/Aerial missions and evidence packages could not be read/i)
      ).toBeInTheDocument();
    });

    /**
     * `projectModelRunCount = projectModelRunsResult.error ? 0 : rows.length` —
     * the whole defect class in one expression, in the file the previous pass
     * rewrote. With no attributed analysis runs either, that zero makes the
     * crosslink board say "No analysis link · Add a model run or scenario
     * comparison before citing analysis outputs" over a project whose runs
     * simply could not be counted.
     */
    it("does not report a project with no analysis when the model_runs read failed", async () => {
      // Strip the evidence chain so the lane's honest verdict WOULD be "missing"
      // — otherwise the comparison-backed packet in the default fixture carries
      // the lane and the zero never shows.
      reportArtifactsOrderMock.mockResolvedValue({ data: [], error: null });
      modelRunsProjectLimitMock.mockResolvedValueOnce({
        data: null,
        error: { code: "42501", message: "permission denied for table model_runs" },
      });

      await renderPage();

      const board = crosslinkBoard();
      expect(within(board).queryByText("No analysis link")).toBeNull();
      expect(
        within(board).queryByText(/Add a model run or scenario comparison before citing analysis outputs\./i)
      ).toBeNull();

      const analysisRow = crosslinkRow("Analysis / modeling");
      expect(within(analysisRow).getByText("Could not be read")).toBeInTheDocument();
      expect(within(analysisRow).getByText("Unavailable")).toBeInTheDocument();
      expect(
        screen.getByText(/could not read model runs attributed to this project/i)
      ).toBeInTheDocument();
    });

    it("still calls the analysis lane missing when both run reads SUCCEED with nothing", async () => {
      reportArtifactsOrderMock.mockResolvedValue({ data: [], error: null });

      await renderPage();

      const board = crosslinkBoard();
      expect(within(board).getByText("No analysis link")).toBeInTheDocument();
      expect(screen.queryByText(/could not read model runs attributed to this project/i)).toBeNull();
    });
  });

  /**
   * AN AGENCY'S MONEY, REPORTED AS ZERO BECAUSE A QUERY FAILED.
   *
   * `loadProjectBudgetInputs` classified a pending migration and swallowed every
   * other error into empty rows, which the budget panel renders as "Billed to
   * date $0", "Direct spend $0" and "Actual to date $0". The loader now returns
   * its failures and the page discloses them by name.
   */
  describe("Funding tab money sums the complete invoice read (KI-2026-11-16-132)", () => {
    // Twelve requests on one award, created oldest first. The six newest are
    // INV-07 to INV-12, so a total summed from the six-row display list reads
    // $150,000.00 requested, $65,000.00 paid and $250,000.00 not yet invoiced.
    // Hand totals over all twelve (retention 0):
    //   paid      10,000 + 12,500 + 15,000 + 20,000 + 22,500 + 25,000 + 30,000 + 35,000 = 170,000
    //   in flight 40,000 (submitted) + 45,000 (approved for payment)                 =  85,000
    //   claimed   170,000 + 85,000                                                    = 255,000
    //   not yet invoiced 400,000 - 255,000                                            = 145,000
    //   draft 5,000 and rejected 7,500 count in none of the above.
    const AWARD_ID = "award-twelve";
    const plan: Array<[string, number]> = [
      ["paid", 10000], ["paid", 12500], ["paid", 15000], ["paid", 20000], ["paid", 22500], ["paid", 25000],
      ["paid", 30000], ["paid", 35000], ["submitted", 40000], ["approved_for_payment", 45000], ["draft", 5000], ["rejected", 7500],
    ];
    const twelve = plan
      .map(([status, amount], index) => ({
        id: `invoice-${index + 1}`,
        funding_award_id: AWARD_ID,
        request_receipts: [], invoice_number: `INV-${String(index + 1).padStart(2, "0")}`,
        consultant_name: null,
        billing_basis: "time_and_materials",
        status,
        invoice_date: "2026-03-01",
        due_date: null,
        amount,
        retention_percent: 0,
        retention_amount: 0,
        net_amount: amount,
        supporting_docs_status: "complete",
        submitted_to: null,
        caltrans_posture: null,
        notes: null,
        created_at: `2026-03-${String(index + 1).padStart(2, "0")}T18:00:00.000Z`,
        funding_awards: { id: AWARD_ID, title: "Twelve-request award" },
      }))
      .reverse();

    beforeEach(async () => {
      // The file mocks the summarizer; money tests need the real arithmetic.
      const actual = await vi.importActual<typeof import("@/lib/invoicing/invoice-records")>("@/lib/invoicing/invoice-records");
      summarizeBillingInvoiceRecordsMock.mockImplementation(actual.summarizeBillingInvoiceRecords);
    });

    function seedAward() {
      fundingAwardsLimitMock.mockResolvedValue({
        data: [
          {
            id: AWARD_ID,
            project_id: "70000000-0000-4000-8000-000000000001",
            program_id: null,
            funding_opportunity_id: null,
            title: "Twelve-request award",
            awarded_amount: 400000,
            match_amount: 0,
            match_posture: "not_required",
            obligation_due_at: null,
            spending_status: "active",
            risk_flag: "none",
            notes: null,
            updated_at: "2026-03-01T18:00:00.000Z",
            created_at: "2026-02-01T18:00:00.000Z",
            funding_opportunities: null,
            programs: null,
          },
        ],
        error: null,
      });
      // The fake honours the page's own limit, as PostgREST does.
      invoicesLimitMock.mockImplementation(async (n: number) => ({ data: twelve.slice(0, n), error: null }));
    }

    it("keeps the project and milestones available when a managed award lacks the deposit update", async () => {
      seedAward();
      const [award] = (await fundingAwardsLimitMock()).data;
      fundingAwardsLimitMock.mockResolvedValue({ data: [{ ...award, latest_handoff_revision_id: "terms" }], error: null });
      const missing = { data: null, error: { message: "column billing_invoice_records.request_receipt_history does not exist" } };
      invoicesLimitMock.mockResolvedValue(missing);
      awardInvoicesLimitMock.mockResolvedValue(missing);
      milestonesLimitMock.mockResolvedValue({ data: [{ id: "scope", title: "Confirm scope", status: "planned",
        milestone_type: "other", target_date: "2026-10-14", created_at: twelve[0].created_at }], error: null });

      await renderPage("funding");
      expect(screen.getByText("Twelve-request award")).toBeInTheDocument();
      expect(screen.getByText(/Invoices appear after a database update/)).toBeInTheDocument();
      expect(screen.getAllByText(/no reimbursement totals are shown/).length).toBeGreaterThan(0);
      expect(invoicesSelectMock.mock.calls.every(([columns]) => columns.includes("request_receipts:request_receipt_history"))).toBe(true);
      expect(document.body.textContent).not.toMatch(/Outstanding \$0|\$0\.00 paid|No invoice records/);
      await rerenderOnTab("delivery");
      expect(screen.getAllByText(/Confirm scope/).length).toBeGreaterThan(0);
      expect(document.body.textContent).not.toMatch(/Outstanding \$0|No invoices yet/);
      expect(screen.getByTestId("project-record-composer")).toBeInTheDocument();
      await rerenderOnTab("overview");
      expect(document.getElementById("project-identity")).toBeInTheDocument();
    });

    const { request_receipts: _history, ...base } = twelve[1];
    const paid = { ...base, status: "paid", amount: 1000, net_amount: 1000 };
    it.each(invalidHistories)("withholds both project and award reads for $problem history on a later request", async ({ fields }) => {
      seedAward();
      const result = { data: [twelve[0], { ...paid, ...fields }], count: 2, error: null };
      invoicesLimitMock.mockResolvedValue(result);
      awardInvoicesLimitMock.mockResolvedValue(result);
      await renderPage("funding");
      expect(screen.getByText("Invoice records could not be read, so no invoice totals are shown.")).toBeInTheDocument();
      expect(screen.getAllByText(/no reimbursement totals are shown/).length).toBeGreaterThan(0);
      expect(document.body.textContent).not.toMatch(/\$(1,000|980)\.00 paid|No invoice records linked/);
    });

    it("shows only cash paid and keeps the receipt projection on both profile retries", async () => {
      seedAward();
      const missing = { data: null, error: { message: "column reimbursement_profile_id does not exist" } };
      const result = { data: [twelve[0], { ...paid, request_receipts: [deposit] }], count: 2, error: null };
      invoicesLimitMock.mockResolvedValueOnce(missing).mockResolvedValue(result);
      awardInvoicesLimitMock.mockResolvedValueOnce(missing).mockResolvedValue(result);
      await renderPage("funding");
      expect(invoicesSelectMock.mock.calls).toHaveLength(4);
      for (const [columns, options] of invoicesSelectMock.mock.calls) {
        expect(columns.split(", ")).toContain("request_receipts:request_receipt_history");
        expect(options).toEqual({ count: "exact" });
      }
      expect(screen.getByText(/Reimbursed \$980\.00/)).toBeInTheDocument();
      expect(screen.getByText(/\$1,000\.00 requested net, \$980\.00 paid/)).toBeInTheDocument();
    });

    it("sums all twelve requests to the hand totals", async () => {
      seedAward();
      awardInvoicesLimitMock.mockResolvedValue({ data: twelve, error: null });

      await renderPage("funding");

      expect(
        screen.getByText(
          "$255,000.00 claimed gross. $255,000.00 requested net, $170,000.00 paid and $85,000.00 outstanding."
        )
      ).toBeInTheDocument();
      expect(screen.getByText(/Reimbursed \$170,000\.00 · Outstanding \$85,000\.00/)).toBeInTheDocument();
      expect(screen.getByText("Outstanding $85,000.00")).toBeInTheDocument();
      expect(screen.getByText("$145,000.00 uninvoiced on open awards.")).toBeInTheDocument();
      expect(screen.queryByText(/\$150,000\.00 requested/)).toBeNull();
      // KI-2026-11-16-143: the scan's reimbursement and closeout figures say
      // what they are. 85,000 outstanding + 145,000 not yet invoiced = 230,000.
      expect(screen.getAllByText("$230,000.00 not yet paid")).toHaveLength(2);
    });

    it("keeps a retained payment and excess claim on different awards separate in Funding", async () => {
      const other = "70000000-0000-4000-8000-000000000331";
      fundingAwardsLimitMock.mockResolvedValue({
        data: [AWARD_ID, other].map((id) => ({
          id, title: id === other ? "Second award" : "First award", project_id: "70000000-0000-4000-8000-000000000001",
          awarded_amount: 1000, match_amount: 0, match_posture: "not_required", spending_status: "active",
          funding_opportunities: null, programs: null, risk_flag: "none", notes: null,
          updated_at: twelve[0].created_at, created_at: twelve[0].created_at,
        })), error: null,
      });
      awardInvoicesLimitMock.mockResolvedValue({ data: [
        { ...twelve[0], funding_award_id: AWARD_ID, status: "paid", amount: 400, retention_percent: 10, net_amount: 360 },
        { ...twelve[1], funding_award_id: other, status: "internal_review", amount: 1200, net_amount: 1200 },
      ], error: null });
      await renderPage("funding");
      expect(screen.getByText("70% of award ceilings used by gross claims")).toBeInTheDocument();
      expect(screen.getByText("$1,600.00 claimed gross. $1,560.00 requested net, $360.00 paid and $1,200.00 outstanding.")).toBeInTheDocument();
      expect(screen.getByText("$600.00 uninvoiced on open awards. $40.00 held from paid requests. $200.00 above individual ceilings, excluded from the percentage.")).toBeInTheDocument();
      expect(screen.getByText("Closeout blocked")).toBeInTheDocument();
      expect(screen.queryByText(/\$400\.00 remains uninvoiced/)).toBeNull();
    });

    it("withholds every reimbursement total when the award read's count and length differ", async () => {
      seedAward();
      awardInvoicesLimitMock.mockResolvedValue({ data: twelve, error: null, count: 13 });

      await renderPage("funding");

      expect(screen.getByText("Totals withheld")).toBeInTheDocument();
      expect(
        screen.getAllByText("Reimbursement totals withheld: 12 of 13 award invoice records loaded.").length
      ).toBeGreaterThan(0);
      expect(screen.getByText(/Reimbursed and outstanding withheld/)).toBeInTheDocument();
      expect(screen.queryByText(/claimed gross\.|requested net,|uninvoiced on open awards/)).toBeNull();
    });

    it("withholds the register totals when the project read comes back short", async () => {
      seedAward();
      awardInvoicesLimitMock.mockResolvedValue({ data: twelve, error: null });
      invoicesLimitMock.mockImplementation(async (n: number) => ({ data: twelve.slice(0, n), error: null, count: 1200 }));

      await renderPage("funding");

      expect(screen.getByText("Invoice totals withheld: 12 of 1200 invoice records loaded.")).toBeInTheDocument();
      expect(screen.queryByText("Outstanding $85,000.00")).toBeNull();
      expect(screen.getByText("Show the first 12")).toBeInTheDocument();
      expect(screen.queryByText(/Counts cover those/)).toBeNull();
    });

    describe("overdue counts and deadlines", () => {
      // The three oldest requests are the late ones; the nine newest are paid.
      const lateOldest = twelve.map((row, index) =>
        index >= 9 ? { ...row, status: "submitted", due_date: `2026-02-${String(index + 1).padStart(2, "0")}` } : { ...row, status: "paid", due_date: "2026-02-01" }
      );

      beforeEach(async () => {
        const actual = await vi.importActual<typeof import("@/lib/projects/controls")>("@/lib/projects/controls");
        buildProjectControlsSummaryMock.mockImplementation(actual.buildProjectControlsSummary);
        milestonesLimitMock.mockResolvedValue({ data: [], error: null });
        submittalsLimitMock.mockResolvedValue({ data: [], error: null });
      });

      it("counts the late requests older than the six newest, and gives each a row to land on", async () => {
        invoicesLimitMock.mockResolvedValue({ data: lateOldest, error: null });
        await renderPage("delivery");

        const card = screen.getByText("Overdue invoices").closest("a") as HTMLElement;
        expect(within(card).getByText("3")).toBeInTheDocument();
        expect(within(card).getByText("First: INV-03")).toBeInTheDocument();
        expect(card).toHaveAttribute("href", "#project-invoice-invoice-3");
        expect(screen.getByText("3 overdue · 0 upcoming.")).toBeInTheDocument();
        expect(screen.queryByText(/Invoices not counted/)).toBeNull();

        await renderPage("funding");
        for (const row of lateOldest) expect(document.getElementById(`project-invoice-${row.id}`)).not.toBeNull();
        expect(screen.getByText("Show all 12")).toBeInTheDocument();
      });

      it("says invoices are not counted when they could not all be read", async () => {
        invoicesLimitMock.mockResolvedValue({ data: lateOldest, error: null, count: 1200 });
        await renderPage("delivery");

        expect(screen.queryByText("Overdue invoices")).toBeNull();
        expect(screen.getByText("0 overdue · 0 upcoming. Invoices not counted.")).toBeInTheDocument();
        expect(screen.getByText("Invoice deadlines unavailable")).toBeInTheDocument();
        expect(screen.queryByText("No deadlines recorded")).toBeNull();
      });
    });
  });

  describe("a completed obligation milestone clears the Funding scan (KI-2026-11-16-140)", () => {
    function seedOverdueAward() {
      fundingAwardsLimitMock.mockResolvedValue({
        data: [
          {
            id: "award-obligated",
            project_id: "70000000-0000-4000-8000-000000000001",
            program_id: null,
            funding_opportunity_id: null,
            title: "Obligation award",
            awarded_amount: 200000,
            match_amount: 50000,
            match_posture: "partial",
            obligation_due_at: "2026-03-31T17:00:00.000Z",
            spending_status: "active",
            risk_flag: "none",
            notes: null,
            updated_at: "2026-03-01T18:00:00.000Z",
            created_at: "2026-02-01T18:00:00.000Z",
            funding_opportunities: null,
            programs: null,
          },
        ],
        error: null,
      });
    }

    it("reads the milestone's date and says the award is obligated", async () => {
      seedOverdueAward();
      obligationMilestonesEqMock.mockResolvedValue({
        data: [{ funding_award_id: "award-obligated", status: "complete", actual_date: "2026-03-15" }],
        error: null,
      });

      await renderPage("funding");

      expect(obligationMilestonesEqMock).toHaveBeenCalledWith("milestone_type", "obligation");
      expect(screen.getByText("Obligated on Mar 15, 2026.")).toBeInTheDocument();
      expect(screen.getByText("Obligated on Mar 15, 2026. No obligation deadline is ahead.")).toBeInTheDocument();
      expect(screen.queryByText(/days? overdue/)).toBeNull();
    });

    it("shows an obligation deadline on the workspace's clock and offers the award's editor to its owner", async () => {
      seedOverdueAward();
      await renderPage("funding");
      expect(screen.getAllByText(/Obligation deadline Mar 31, 2026, 5:00\sPM UTC/)).toHaveLength(1);
      expect(screen.getByText(/^Obligation due Mar 31, 2026, 5:00\sPM UTC/)).toBeInTheDocument();
      fireEvent.click(screen.getByText("Edit award"));
      expect(screen.getByLabelText("Award amount")).toHaveValue("200000.00");
    });

    it("reads the award's obligated-on date on the card, the scan and the award row when the two dates differ (review 95)", async () => {
      seedOverdueAward();
      const [awardFixture] = (await fundingAwardsLimitMock()).data as Array<Record<string, unknown>>;
      fundingAwardsLimitMock.mockResolvedValue({ data: [{ ...awardFixture, obligated_on: "2026-03-10" }], error: null });
      obligationMilestonesEqMock.mockResolvedValue({
        data: [{ funding_award_id: "award-obligated", status: "complete", actual_date: "2026-03-15" }],
        error: null,
      });

      await renderPage("funding");

      expect(screen.getByText("Obligated on Mar 10, 2026. No obligation deadline is ahead.")).toBeInTheDocument();
      expect(screen.getByText("Obligated on Mar 10, 2026.")).toBeInTheDocument();
      expect(screen.getByLabelText("Date the award was obligated, authorized or allocated")).toHaveValue("2026-03-10");
      expect(screen.queryByText(/2026-03-15/)).toBeNull();
    });

    it("keeps a met award without a due date out of Next obligation", async () => {
      seedOverdueAward();
      const [award] = (await fundingAwardsLimitMock()).data;
      fundingAwardsLimitMock.mockResolvedValue({
        data: [{ ...award, obligation_due_at: null, obligated_on: "2026-03-31" }],
        error: null,
      });

      await renderPage("funding");

      const card = within(screen.getByText("Next obligation").parentElement!);
      expect(card.getByText("Obligated on Mar 31, 2026. No obligation deadline is ahead.")).toBeInTheDocument();
      expect(card.queryByText(award.title)).toBeNull();
      expect(screen.queryByText(/Obligation (due )?Unknown/i)).toBeNull();
      expect(fundingAwardsSelectMock.mock.calls[0][0].split(/,\s*/)).toContain("obligated_on");
    });

    it("names the award still due when another met the same deadline by milestone", async () => {
      seedOverdueAward();
      const [award] = (await fundingAwardsLimitMock()).data;
      fundingAwardsLimitMock.mockResolvedValue({
        data: [award, { ...award, id: "still-due", title: "Bridge award" }],
        error: null,
      });
      obligationMilestonesEqMock.mockResolvedValue({
        data: [{ funding_award_id: award.id, status: "complete", actual_date: "2026-03-15" }],
        error: null,
      });

      await renderPage("funding");

      const card = within(screen.getByText("Next obligation").parentElement!);
      expect(card.getByText("Bridge award")).toBeInTheDocument();
      expect(card.getByText(/^Obligation due /)).toBeInTheDocument();
    });

    it("keeps an undated award visible beside a completed one", async () => {
      seedOverdueAward();
      const [award] = (await fundingAwardsLimitMock()).data;
      fundingAwardsLimitMock.mockResolvedValue({
        data: [
          { ...award, obligated_on: "2026-03-04" },
          { ...award, obligation_due_at: null, id: "undated", title: "Undated award" },
        ],
        error: null,
      });
      await renderPage("funding");
      const card = within(screen.getByText("Next obligation").parentElement!);
      expect(card.getByText("1 of 2 awards obligated. Check the missing obligation date.")).toBeInTheDocument();
      expect(card.queryByText(/No obligation deadline is ahead/)).toBeNull();
    });

    it("directs the planner to the award conditions when obligation clocks follow versioned terms", async () => {
      seedOverdueAward();
      const [award] = (await fundingAwardsLimitMock()).data;
      fundingAwardsLimitMock.mockResolvedValue({
        data: [{ ...award, latest_handoff_revision_id: "version-1", current_handoff_revision_id: "version-1", currency_code: "USD" }],
        error: null,
      });
      await renderPage("funding");
      const card = within(screen.getByText("Next obligation").parentElement!);
      expect(card.getByText("Review award conditions")).toBeInTheDocument();
      expect(card.getByText("Check the obligation dates for each award version.")).toBeInTheDocument();
      expect(card.queryByText(/No obligation date recorded/)).toBeNull();
    });

    it("still says overdue when the milestone is not complete", async () => {
      seedOverdueAward();
      obligationMilestonesEqMock.mockResolvedValue({
        data: [{ funding_award_id: "award-obligated", status: "in_progress", actual_date: null }],
        error: null,
      });

      await renderPage("funding");

      expect(screen.getByText(/Next obligation date is \d+ days overdue\./)).toBeInTheDocument();
    });
  });

  describe("budget reads are disclosed rather than totalled to zero", () => {
    it("names a failed client-invoice read instead of leaving the billed total unexplained", async () => {
      clientInvoicesLimitMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table client_invoices" },
      });

      // The budget panel, which would carry the migration sentence, is on "funding".
      await renderPage("funding");

      expect(
        screen.getByText(/could not read client invoices billed to this project/i)
      ).toBeInTheDocument();
      expect(screen.getByText(/permission denied for table client_invoices/i)).toBeInTheDocument();
      const panel = document.getElementById("project-budget-pace") as HTMLElement;
      expect(within(panel).queryAllByText("$0.00")).toHaveLength(0);
      expect(within(panel).getByRole("status")).toHaveTextContent(/Budget totals and pace are unavailable/);
      // And it is NOT dressed up as a migration somebody could apply.
      expect(
        screen.queryByText(/Billed client-invoice lines appear after the client invoicing migration/i)
      ).toBeNull();
    });

    it.each([
      ["missing response", { data: null, count: null, error: null }],
      ["missing count", { data: [], count: null, error: null }],
      ["missing array", { data: null, count: 0, error: null }],
      ["partial response", { data: [], count: 1, error: null }],
      ["duplicate profiles", { data: [{}, {}], count: 2, error: null }],
      ["denied", { data: null, count: null, error: { message: "permission denied" } }],
    ] as const)("withholds the profile editor for %s", async (_fault, result) => {
      projectFundingProfileLimitMock.mockResolvedValueOnce(result);
      projectMembershipMaybeSingleMock.mockResolvedValueOnce({ data: { role: "owner" }, error: null });
      await renderPage("funding");
      expect(document.body).toHaveTextContent("Funding profile unavailable");
      expect(screen.queryByTestId("project-funding-profile-editor")).toBeNull();
      expect(document.body).not.toHaveTextContent("Project match target not recorded");
    });

    it.each(["owner", "viewer"])("leads with the budget and keeps empty funding brief for a %s", async (role) => {
      reportsLimitMock.mockResolvedValue({ data: [], count: 0, error: null });
      projectMembershipMaybeSingleMock.mockResolvedValueOnce({ data: { role }, error: null });
      await renderPage("funding");
      expect(projectFundingProfileSelectMock).toHaveBeenCalledWith(
        expect.stringContaining("funding_need_amount, local_match_need_amount, notes, updated_at"), { count: "exact" });
      expect(projectFundingProfileEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
      const budget = screen.getByText("Budget and actual spending");
      const awards = screen.getByText("Funding needs and awards");
      expect(budget.compareDocumentPosition(awards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByText("No funding needs, awards or opportunities recorded.")).toBeVisible();
      expect(screen.queryByText("Grant and RTP funding review")).toBeNull();
      expect(Boolean(screen.queryByTestId("project-funding-profile-editor"))).toBe(role === "owner");
      expect(Boolean(screen.queryByTestId("project-funding-award-creator"))).toBe(role === "owner");
    });

    it.each([
      ["a recorded clear", { id: "clear" }, true],
      ["an unrelated decision", null, false],
    ] as const)("asks for approval after %s with an edited title", async (_case, recorded, needsApproval) => {
      decisionsLimitMock.mockResolvedValueOnce({
        data: [{ id: "clear", status: "approved", title: "Retitled", impact_summary: null, decided_at: "2026-12-01T20:00:00Z" }],
        error: null,
      });
      budgetClearLookupMock.mockResolvedValueOnce({ data: recorded, error: null });
      await renderPage("funding");
      expect(Boolean(screen.queryByLabelText("Reason for the change"))).toBe(needsApproval);
    });

    it("recognizes a cleared budget on the Funding tab", async () => {
      decisionsLimitMock.mockResolvedValueOnce({
        data: [{ id: "clear", status: "approved", title: "Project budget of $0.00 cleared",
          impact_summary: "No project budget is entered. Approved December 1, 2026.", decided_at: "2026-12-01T20:00:00Z" }],
        error: null,
      });
      await renderPage("funding");
      expect(screen.getByLabelText("Reason for the change")).toBeInTheDocument();
      expect(screen.getByLabelText("Date approved")).toBeInTheDocument();
    });

    it("offers no budget entry when the budget history cannot be read", async () => {
      const denied = { data: null, error: { message: "permission denied for table project_decisions" } };
      decisionsLimitMock.mockResolvedValueOnce(denied);
      budgetClearLookupMock.mockResolvedValueOnce(denied);
      await renderPage("funding");
      const notice = screen.getByText("Budget history could not be read. Reload before entering a budget.");
      expect(notice).toHaveAttribute("role", "status");
      expect(notice).toHaveClass("module-alert");
      expect(screen.queryByLabelText("Budget amount")).toBeNull();
    });

    it("names a failed spend-ledger read instead of a project with no direct spend", async () => {
      spendEntriesLimitMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table project_spend_entries" },
      });

      // The budget panel, which would carry the migration sentence, is on "funding".
      await renderPage("funding");

      expect(
        screen.getByText(/could not read this project's direct spend ledger/i)
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/The project spend ledger appears after the spend-ledger migration/i)
      ).toBeNull();
    });

    /**
     * THE SUB-DEFECT: `statedBudgetPending` was widened to `|| Boolean(error)`,
     * so a permission failure on `projects` was filed as a pending migration —
     * the one classification whose operator move is "apply a migration". Nobody
     * would ever apply one, because the column was there and the policy was the
     * problem.
     */
    it("stops filing a permission failure on the stated budget as a pending migration", async () => {
      projectBudgetMaybeSingleMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table projects" },
      });

      await renderPage("funding");

      expect(screen.getByText(/could not read this project's stated budget/i)).toBeInTheDocument();
      expect(screen.getByText(/permission denied for table projects/i)).toBeInTheDocument();
    });

    it.each([
      { label: "read failure", answer: { data: null, error: { message: "spend read failed" } } },
      { label: "invalid required amount", answer: { data: [{ id: "s", deliverable_id: "d1", entry_date: "2026-10-16",
        amount: null, description: "Invalid source amount", vendor_label: null, created_at: "2026-10-16" }], error: null } },
    ])("withholds delivery pace when the direct-spend source cannot be read ($label)", async ({ answer }) => {
      deliverablesLimitMock.mockResolvedValue({ data: [{
        id: "d1", title: "Budgeted deliverable", summary: null, owner_label: null, due_date: null,
        status: "in_progress", created_at: "2026-10-16", budget_amount: 1000, percent_complete: 0,
        assignee_user_id: null,
      }], error: null });
      spendEntriesLimitMock.mockResolvedValue(answer);
      await renderPage("delivery");
      expect(screen.getByTestId("project-record-composer")).toHaveAttribute("data-record-types", "milestone,submittal,deliverable");
      const board = document.getElementById("project-deliverables") as HTMLElement;
      expect(within(board).getByText("Budgeted deliverable")).toBeInTheDocument();
      expect(within(board).getByLabelText("Budget (not to exceed)")).toHaveValue("1000");
      expect(within(board).getByLabelText("Percent complete")).toHaveValue(0);
      expect(within(board).queryByText("On pace")).not.toBeInTheDocument();
      expect(within(board).queryByText(/Spending below recorded progress/)).not.toBeInTheDocument();
    });

    it.each([
      { label: "invalid stated money", answer: { data: { budget_amount: "9".repeat(400) }, error: null } },
      { label: "permission failure", answer: { data: null, error: { code: "42501", message: "permission denied for table projects" } } },
    ])("retains delivery work when the stated-budget source fails ($label)", async ({ answer }) => {
      deliverablesLimitMock.mockResolvedValue({ data: [{
        id: "d1", title: "Retained delivery work", summary: null, owner_label: null, due_date: null,
        status: "in_progress", created_at: "2026-10-16", budget_amount: "1250.25", percent_complete: 0,
        assignee_user_id: null,
      }], error: null });
      projectBudgetMaybeSingleMock.mockResolvedValue(answer);
      await renderPage("delivery");
      expect(screen.getByTestId("project-record-composer")).toHaveAttribute("data-record-types", "milestone,submittal,deliverable");
      const board = document.getElementById("project-deliverables") as HTMLElement;
      expect(within(board).getByText("Retained delivery work")).toBeInTheDocument();
      expect(within(board).getByLabelText("Budget (not to exceed)")).toHaveValue("1250.25");
      expect(within(board).getByLabelText("Percent complete")).toHaveValue(0);
      expect(within(board).queryByText("No deliverables yet")).not.toBeInTheDocument();
      expect(within(board).queryByText("On pace")).not.toBeInTheDocument();
      expect(within(board).queryByText(/Budget \$/)).not.toBeInTheDocument();
    });

    it("retains nonzero budget and progress prefills when other financial sources are readable", async () => {
      deliverablesLimitMock.mockResolvedValue({ data: [{
        id: "d1", title: "Readable values", summary: null, owner_label: null, due_date: null,
        status: "in_progress", created_at: "2026-10-16", budget_amount: "1250.25", percent_complete: "12.50",
        assignee_user_id: null,
      }], error: null });
      await renderPage("delivery");
      const board = document.getElementById("project-deliverables") as HTMLElement;
      expect(within(board).getByLabelText("Budget (not to exceed)")).toHaveValue("1250.25");
      expect(within(board).getByLabelText("Percent complete")).toHaveValue(12.5);
      expect(within(board).getByText("Spending below recorded progress")).toBeInTheDocument();
    });

    it("discloses nothing about the budget when all four reads answer", async () => {
      await renderPage("funding");

      expect(screen.queryByText(/could not read client invoices billed to this project/i)).toBeNull();
      expect(screen.queryByText(/could not read this project's direct spend ledger/i)).toBeNull();
      expect(screen.queryByText(/could not read this project's stated budget/i)).toBeNull();
      expect(screen.queryByText(/Partial project data unavailable/i)).toBeNull();
    });
  });

  it("keeps the aerial, dataset and run empty states when those reads succeed", async () => {
    // The negative control for the three panels rewritten above: without it,
    // every assertion there passes on a page that always cries failure and the
    // honest empty state — the common case — would be gone.
    await renderPage("evidence");

    expect(screen.getByText(/No aerial missions linked yet\./i)).toBeInTheDocument();
    expect(screen.getByText(/No datasets linked yet\./i)).toBeInTheDocument();
    expect(screen.getByText(/No runs yet\./i)).toBeInTheDocument();
    expect(screen.queryByText(/could not be read, so this panel is unavailable/i)).toBeNull();
  });

  it("does not count a ready alternative whose study area differs from the baseline", async () => {
    scenarioRuns.mockResolvedValue({
      data: [
        { id: "run-1", title: "Base", corridor_geojson: area, metrics: { equityScore: 50 } },
        { id: "run-2", title: "Other", corridor_geojson: { type: "Polygon", coordinates: [[[0,0],[2,0],[1,1],[0,0]]] }, metrics: { equityScore: 60 } },
      ],
      error: null,
    });
    await renderPage("overview");
    expect(screen.getByText(/^1 scenario set · 1 active · 1 baseline$/)).toBeInTheDocument();
    expect(screen.queryByText(/1 ready alternative/i)).toBeNull();
    expect(scenarioSetsSelectMock).toHaveBeenCalledWith("id, status, baseline_entry_id", { count: "exact" });
    expect(scenarioEntriesSelectMock).toHaveBeenCalledWith("id, scenario_set_id, label, entry_type, attached_run_id, attached_model_run_id", { count: "exact" });
    expect(runsSelectMock).toHaveBeenCalledWith("id, title, metrics, corridor_geojson", { count: "exact" });
    expect(scenarioRunScope).toHaveBeenCalledWith("workspace_id", "workspace-1");
  });

  it("discloses unreadable attachments instead of reporting a readiness count", async () => {
    scenarioRuns.mockResolvedValue({ data: [], error: null });
    await renderPage("overview");
    expect(screen.getAllByText(/scenario entries and attached runs/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/1 ready alternative/i)).toBeNull();
  });

  it("lists only this project's analysis runs, never the workspace's", async () => {
    // A project with no runs once listed the workspace's five newest as its own.
    const workspaceRun = { id: "run-other", title: "Another project's corridor", created_at: "2026-03-01T00:00:00Z", summary_text: null };
    const answerByColumn = ((column: string) => ({
      order: () => ({ limit: () => Promise.resolve({ data: column === "project_id" ? [] : [workspaceRun], error: null }) }),
    })) as unknown as () => { order: typeof runsOrderMock };
    runsEqMock.mockImplementation(answerByColumn);
    try {
      await renderPage("evidence");
      expect(screen.getByText(/No runs yet\./i)).toBeInTheDocument();
      expect(screen.queryByText(workspaceRun.title)).toBeNull();
      await rerenderOnTab("record");
      expect(screen.queryByText(workspaceRun.title)).toBeNull();
      expect(new Set(runsEqMock.mock.calls.map((call: unknown[]) => call[0]))).toEqual(new Set(["project_id"]));
    } finally {
      runsEqMock.mockImplementation(() => ({ order: runsOrderMock }));
    }
  });

  it("says linked datasets could not be read rather than that none are linked", async () => {
    datasetLinksOrderMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied for table data_dataset_project_links" },
    });

    await renderPage("evidence");

    expect(screen.queryByText(/No datasets linked yet\./i)).toBeNull();
    expect(screen.getByText(/Linked datasets could not be read, so this panel is unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/could not read datasets linked to this project/i)).toBeInTheDocument();
  });

  describe("documents lane", () => {
    it("feeds the posture header the exact head-count and scopes every documents read to THIS project", async () => {
      kbHeadCountEqMock.mockResolvedValue({ count: 3, error: null });

      // The posture header's Knowledge Base card is on "overview".
      await renderPage("overview");

      // The head-count and the library read both bind the fixture's own ids —
      // the binding is asserted, not just the render, so a loader hardcoding a
      // project id cannot pass.
      expect(kbHeadCountEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");
      expect(kbLibraryWorkspaceEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
      expect(kbLibraryProjectEqMock).toHaveBeenCalledWith("project_id", "70000000-0000-4000-8000-000000000001");

      const kbCard = screen
        .getByText("Knowledge Base", { selector: ".module-summary-label" })
        .closest(".module-summary-card") as HTMLElement;
      expect(within(kbCard).getByText("3")).toBeInTheDocument();

      // The documents panel is on "evidence".
      await rerenderOnTab("evidence");
      // The panel mounts, and with every source answering zero it says so
      // honestly instead of rendering seven empty groups.
      const panel = document.getElementById("project-documents") as HTMLElement;
      expect(panel).not.toBeNull();
      expect(within(panel).getByText(/No files are attached to this project yet\./)).toBeInTheDocument();
    });

    it("renders a seeded Knowledge Base file with its stored notice and a ROUTE download link", async () => {
      kbLibraryLimitMock.mockResolvedValue({
        data: [
          {
            id: "kb-1",
            project_id: "70000000-0000-4000-8000-000000000001",
            title: "Corridor letter scan",
            doc_kind: "other",
            source_kind: "uploaded_image",
            byte_size: 2048,
            storage_ref: "storage://kb-documents/workspace-1/kb-1/scan.png",
            status: "stored",
            extraction_error: null,
            created_at: "2026-08-01T00:00:00.000Z",
          },
        ],
        error: null,
      });

      await renderPage("evidence");

      const panel = document.getElementById("project-documents") as HTMLElement;
      const link = within(panel).getByRole("link", { name: "Corridor letter scan" });
      // The app route, never a constructed storage URL.
      expect(link).toHaveAttribute("href", "/api/knowledge-base/documents/kb-1/download");
      expect(within(panel).getByText("Stored")).toBeInTheDocument();
      // The stored notice: honest about "no text layer", never "processing".
      expect(within(panel).getByText(/cannot be cited yet/)).toBeInTheDocument();
      expect(within(panel).queryByText(/No files are attached to this project yet\./)).toBeNull();
    });

    it("says a library source could not be read instead of listing nothing", async () => {
      reportArtifactsLibraryLimitMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table report_artifacts" },
      });

      await renderPage("evidence");

      const panel = document.getElementById("project-documents") as HTMLElement;
      expect(
        within(panel).getByText(/report files could not be read, so this group is unavailable/)
      ).toBeInTheDocument();
      // The database's own message reaches the operator detail line.
      expect(within(panel).getByText(/permission denied for table report_artifacts/)).toBeInTheDocument();
    });

    it("calls a pending migration pending, not failed and not empty", async () => {
      kbLibraryLimitMock.mockResolvedValue({
        data: null,
        error: { message: "Could not find the table 'public.kb_documents' in the schema cache" },
      });

      await renderPage("evidence");

      const panel = document.getElementById("project-documents") as HTMLElement;
      expect(
        within(panel).getByText(/does not carry knowledge base documents yet\. Apply the pending/)
      ).toBeInTheDocument();
      expect(within(panel).queryByText(/knowledge base documents could not be read/)).toBeNull();
    });

    it("keeps the posture header's honest null when the head-count read fails", async () => {
      kbHeadCountEqMock.mockResolvedValue({ count: null, error: { message: "permission denied" } });

      await renderPage();

      expect(
        screen.getByText("Document count could not be read. Reload the page to try again.")
      ).toBeInTheDocument();
    });
  });
  /**
   * WHO IS ACCOUNTABLE FOR THIS WORK — assignees resolved against the workspace
   * roster, rendered by the real delivery board and risk log this page mounts.
   *
   * The three failure shapes here all look like "no name on the record", and
   * conflating any two of them is the defect:
   *   - the roster could not be READ (say so; claim nothing about the team),
   *   - the assignee has LEFT the workspace (the shared departed sentence,
   *     never a stale name and never a blank),
   *   - nobody is assigned (silence — and owner_label may still name someone).
   */
  describe("project record assignees", () => {
    const ASSIGNED_MILESTONE = {
      id: "milestone-a",
      title: "LAPM authorization packet ready",
      summary: null,
      milestone_type: "authorization",
      phase_code: "initiation",
      status: "scheduled",
      owner_label: "District liaison",
      assignee_user_id: "user-2",
      target_date: "2026-09-01",
      actual_date: null,
      notes: null,
      created_at: "2026-08-01T00:00:00.000Z",
    };

    it("requests assignees through scoped snapshot and direct record projections", async () => {
      // A mocked Supabase client answers whatever columns it was asked for, so
      // a projection that stopped requesting the column would render every row
      // as unassigned with every assertion below still green. The projection
      // string itself is the only thing that can be checked here.
      await renderPage();
      expect(budgetRpcMock).toHaveBeenCalledWith("project_budget_inputs_v1", { p_project_id: "70000000-0000-4000-8000-000000000001" });

      for (const [name, mock] of [
        ["milestones", milestonesSelectMock],
        ["submittals", submittalsSelectMock],
        ["issues", issuesSelectMock],
      ] as const) {
        // The select mocks are declared with no parameters (they only build the
        // chain), so the recorded argument has to be read off an unknown tuple.
        const projections = (mock.mock.calls as unknown as unknown[][]).map((call) =>
          String(call[0])
        );
        expect(projections.length, `${name}: nothing was selected`).toBeGreaterThan(0);
        expect(
          projections.some((columns) => columns.includes("assignee_user_id")),
          `${name}: the projection never asks for assignee_user_id`
        ).toBe(true);
      }
    });

    it("names the teammate on an assigned record, and both owner lanes side by side", async () => {
      milestonesLimitMock.mockResolvedValue({ data: [ASSIGNED_MILESTONE], error: null });
      deliverablesLimitMock.mockResolvedValue({
        data: [
          {
            id: "deliverable-1",
            title: "Existing Conditions Memo",
            summary: null,
            owner_label: "Consultant",
            assignee_user_id: "user-2",
            due_date: null,
            status: "in_progress",
            created_at: "2026-03-28T18:00:00.000Z",
            budget_amount: null,
            percent_complete: null,
          },
        ],
        error: null,
      });

      // Milestones and deliverables are on "delivery".
      await renderPage("delivery");

      const milestones = document.getElementById("project-milestones") as HTMLElement;
      expect(within(milestones).getByText("priya@example.gov")).toBeInTheDocument();

      // The free-text owner lane survives beside the teammate lane; neither is
      // rendered as the other.
      const deliverablesPanel = document.getElementById("project-deliverables") as HTMLElement;
      expect(within(deliverablesPanel).getByText("Consultant")).toBeInTheDocument();
      expect(within(deliverablesPanel).getByText("priya@example.gov")).toBeInTheDocument();
    });

    it("says a departed assignee left, rather than a stale name or a blank", async () => {
      milestonesLimitMock.mockResolvedValue({
        data: [{ ...ASSIGNED_MILESTONE, assignee_user_id: "user-departed" }],
        error: null,
      });
      issuesLimitMock.mockResolvedValue({
        data: [
          {
            id: "issue-1",
            title: "Traffic count package still missing",
            description: null,
            severity: "high",
            status: "open",
            owner_label: null,
            assignee_user_id: "user-departed",
            created_at: "2026-08-01T00:00:00.000Z",
          },
        ],
        error: null,
      });

      // Milestones are on "delivery"; the issue log is on "record".
      await renderPage("delivery");

      const milestones = document.getElementById("project-milestones") as HTMLElement;
      expect(within(milestones).getByText("Unassigned, previously a member")).toBeInTheDocument();
      await rerenderOnTab("record");
      const issues = document.getElementById("project-issues") as HTMLElement;
      expect(within(issues).getByText("Unassigned, previously a member")).toBeInTheDocument();
    });

    it("says the roster could not be read instead of reporting the whole team departed", async () => {
      // The reassuring, wrong answer: resolve every assigned record against an
      // empty member list and every one of them reads as "previously a member".
      rosterMembersMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table workspace_members" },
      });
      milestonesLimitMock.mockResolvedValue({ data: [ASSIGNED_MILESTONE], error: null });

      await renderPage("delivery");

      const milestones = document.getElementById("project-milestones") as HTMLElement;
      expect(
        within(milestones).getByText("Assignee unavailable: the team roster could not be read")
      ).toBeInTheDocument();
      expect(within(milestones).queryByText("Unassigned, previously a member")).toBeNull();
      expect(within(milestones).queryByText("priya@example.gov")).toBeNull();
      // And the page's own banner names the failed read for an operator.
      expect(screen.getByText(/could not read this workspace's team roster/i)).toBeInTheDocument();
    });

    it("stays silent on records nobody is assigned to", async () => {
      // Without this the assertions above would pass on a board that printed a
      // chip on every row regardless.
      milestonesLimitMock.mockResolvedValue({
        data: [{ ...ASSIGNED_MILESTONE, assignee_user_id: null }],
        error: null,
      });

      await renderPage("delivery");

      const milestones = document.getElementById("project-milestones") as HTMLElement;
      expect(within(milestones).queryByText("priya@example.gov")).toBeNull();
      expect(within(milestones).queryByText("Unassigned, previously a member")).toBeNull();
      expect(
        within(milestones).queryByText("Assignee unavailable: the team roster could not be read")
      ).toBeNull();
      // The record itself still renders — silence is about the assignee only.
      expect(within(milestones).getByText("LAPM authorization packet ready")).toBeInTheDocument();
    });
  });

  /**
   * THE FIRST OVERDUE RECORD WAITS FOR ITS DUE DAY TO END.
   *
   * The "Needs attention" cards name the first overdue milestone, submittal
   * and invoice. Their counts come from `isDeadlinePast`; the names were picked
   * by comparing midnight UTC with now, so at 6 p.m. Pacific on the 13th a
   * record due on the 14th was named as overdue under a count that did not
   * include it. The counts are mocked to 1 here so every card renders; only
   * the "First:" line is the page's own pick.
   */
  describe("first overdue record on the delivery board", () => {
    // 6 p.m. Pacific on October 13; nothing due on the 13th or 14th is past.
    const EVENING_BEFORE = new Date("2026-10-14T01:00:00Z");
    // October 13 has ended everywhere (the end of that day at UTC-12).
    const THE_13TH_HAS_ENDED = new Date("2026-10-14T12:00:00Z");

    const milestone = (id: string, title: string, targetDate: string) => ({
      id,
      title,
      summary: null,
      milestone_type: "authorization",
      phase_code: "initiation",
      status: "scheduled",
      owner_label: null,
      assignee_user_id: null,
      target_date: targetDate,
      actual_date: null,
      notes: null,
      created_at: "2026-09-01T00:00:00.000Z",
    });
    const submittal = (id: string, title: string, dueDate: string, status = "internal_review") => ({
      id,
      title,
      submittal_type: "design",
      status,
      agency_label: null,
      assignee_user_id: null,
      reference_number: null,
      due_date: dueDate,
      submitted_at: null,
      review_cycle: 1,
      notes: null,
      created_at: "2026-09-01T00:00:00.000Z",
    });
    const invoice = (id: string, invoiceNumber: string, dueDate: string) => ({
      id,
      funding_award_id: null,
      request_receipts: [], invoice_number: invoiceNumber,
      consultant_name: null,
      billing_basis: "time_and_materials",
      status: "submitted",
      invoice_date: null,
      due_date: dueDate,
      amount: 1000,
      retention_percent: 0,
      retention_amount: 0,
      net_amount: 1000,
      supporting_docs_status: "pending",
      submitted_to: null,
      caltrans_posture: "deferred_exact_forms",
      notes: null,
      created_at: "2026-09-01T00:00:00.000Z",
      funding_awards: null,
    });

    beforeEach(() => {
      milestonesLimitMock.mockResolvedValue({
        data: [
          milestone("milestone-14", "Kickoff memo due the 14th", "2026-10-14"),
          milestone("milestone-13", "Network memo due the 13th", "2026-10-13"),
        ],
        error: null,
      });
      submittalsLimitMock.mockResolvedValue({
        data: [
          submittal("submittal-14", "Design packet due the 14th", "2026-10-14"),
          submittal("submittal-13", "Timing sheet due the 13th", "2026-10-13"),
        ],
        error: null,
      });
      invoicesLimitMock.mockResolvedValue({
        data: [invoice("invoice-14", "INV-DUE-14", "2026-10-14"), invoice("invoice-13", "INV-DUE-13", "2026-10-13")],
        error: null,
      });
      const summary = buildProjectControlsSummaryMock() as Record<string, unknown>;
      buildProjectControlsSummaryMock.mockClear();
      buildProjectControlsSummaryMock.mockReturnValue({
        ...summary,
        attentionSummary: {
          reportPackets: { count: 0, targetId: null, targetRowId: null },
          blockedMilestones: { count: 0, targetId: null, targetRowId: null },
          overdueMilestones: { count: 1, targetId: "project-milestones", targetRowId: null },
          overdueSubmittals: { count: 1, targetId: "project-submittals", targetRowId: null },
          overdueInvoices: { count: 1, targetId: "project-invoices", targetRowId: null },
        },
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("names nothing the evening before a record is due", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(EVENING_BEFORE);

      await renderPage("delivery");

      // The cards render (the mocked counts), so an absent name is the pick.
      expect(screen.getByText("Overdue milestones")).toBeInTheDocument();
      expect(screen.getByText("Overdue submittals")).toBeInTheDocument();
      expect(screen.getByText("Overdue invoices")).toBeInTheDocument();
      expect(screen.queryByText(/^First: /)).toBeNull();
    });

    it("names the record due on the 13th once the 13th has ended everywhere", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(THE_13TH_HAS_ENDED);

      await renderPage("delivery");

      expect(screen.getByText("First: Network memo due the 13th")).toBeInTheDocument();
      expect(screen.getByText("First: Timing sheet due the 13th")).toBeInTheDocument();
      expect(screen.getByText("First: INV-DUE-13")).toBeInTheDocument();
      expect(screen.queryByText(/^First: .*14/)).toBeNull();
    });

    it("does not name a sent submittal whose due date has passed", async () => {
      // The only packet past its date is with the reviewer, so no name is the pick.
      submittalsLimitMock.mockResolvedValue({
        data: [
          submittal("submittal-12", "Sent packet due the 12th", "2026-10-12", "submitted"),
          submittal("submittal-14", "Design packet due the 14th", "2026-10-14"),
        ],
        error: null,
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(THE_13TH_HAS_ENDED);

      await renderPage("delivery");

      expect(screen.getByText("Overdue submittals")).toBeInTheDocument();
      expect(screen.getByText("First: Network memo due the 13th")).toBeInTheDocument();
      expect(screen.queryByText(/^First: .*packet/)).toBeNull();
    });
  });

  /**
   * The lane reads stopped at 8 milestones and 6 risks, and the page cut
   * deliverables to 6, so the header and board counted a window. These mocks
   * HONOR `.limit()`: one that ignores it returns every row to a capped read
   * and cannot see the cap.
   */
  describe("every record is counted, not a window of them", () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const milestones = Array.from({ length: 12 }, (_, index) => ({
      id: `milestone-${index + 1}`,
      title: index < 9 ? `Finished milestone ${index + 1}` : `Open milestone ${index + 1}`,
      summary: null,
      milestone_type: "schedule",
      phase_code: "initiation",
      status: index < 9 ? "complete" : "scheduled",
      owner_label: null,
      assignee_user_id: null,
      target_date: index < 9 ? `2026-01-${pad(index + 1)}` : `2099-03-${pad(index + 1)}`,
      actual_date: null,
      notes: null,
      created_at: "2025-12-01T00:00:00.000Z",
    }));
    const risks = Array.from({ length: 9 }, (_, index) => ({
      id: `risk-${index + 1}`,
      title: `Open risk ${index + 1}`,
      description: null,
      severity: "medium",
      status: "open",
      mitigation: null,
      created_at: "2026-06-01T00:00:00.000Z",
    }));
    const deliverables = Array.from({ length: 8 }, (_, index) => ({
      id: `deliverable-${index + 1}`,
      title: `Deliverable ${index + 1}`,
      summary: null,
      owner_label: null,
      assignee_user_id: null,
      due_date: null,
      status: "in_progress",
      created_at: "2026-03-28T18:00:00.000Z",
      budget_amount: null,
      percent_complete: null,
    }));

    beforeEach(() => {
      milestonesLimitMock.mockImplementation(async (limit: number) => ({ data: milestones.slice(0, limit), error: null }));
      risksLimitMock.mockImplementation(async (limit: number) => ({ data: risks.slice(0, limit), error: null }));
      deliverablesLimitMock.mockResolvedValue({ data: deliverables, error: null });
    });

    it("counts all 12 milestones and all 9 open risks", async () => {
      await renderPage();

      // The milestone figures come from the summary builder, which this file
      // stubs, so what the page hands it is the thing to check.
      expect(buildProjectControlsSummaryMock.mock.calls.at(-1)?.[0]).toHaveLength(12);
      const openRisks = screen.getByText("Open risks").closest(".module-summary-card") as HTMLElement;
      expect(within(openRisks).getByText("9")).toBeInTheDocument();
    });

    it("puts every milestone and deliverable on the delivery tab, open milestones first", async () => {
      await renderPage("delivery");

      const milestonePanel = document.getElementById("project-milestones") as HTMLElement;
      expect(milestonePanel.querySelectorAll(".module-record-row")).toHaveLength(12);
      for (const id of ["milestone-10", "milestone-11", "milestone-12"]) {
        expect((document.getElementById(`project-milestone-${id}`) as HTMLElement).closest("details")).toBeNull();
      }
      // A My Work link to the last row behind the control has a row to land on.
      expect(document.getElementById("project-milestone-milestone-9")).not.toBeNull();

      const deliverablePanel = document.getElementById("project-deliverables") as HTMLElement;
      expect(deliverablePanel.querySelectorAll(".module-record-row")).toHaveLength(8);
    });
  });

  // 03:00 UTC on December 24 is December 23 in Honolulu. The board can only say
  // so if the page hands it the workspace's zone, and two zones tell that apart
  // from a board that always reads UTC.
  it.each([
    ["Pacific/Honolulu", "Sent Dec 23, 2026"],
    ["Asia/Tokyo", "Sent Dec 24, 2026"],
  ])("prints a submittal's sent day on the workspace's %s calendar", async (zone, label) => {
    workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: zone, home_country_code: null }, error: null });
    submittalsLimitMock.mockResolvedValue({
      data: [
        {
          id: "submittal-sent",
          title: "Authorization packet",
          submittal_type: "authorization_packet",
          status: "submitted",
          agency_label: null,
          assignee_user_id: null,
          reference_number: null,
          due_date: "2026-12-31",
          submitted_at: "2026-12-24T03:00:00.000Z",
          review_cycle: 1,
          notes: null,
          created_at: "2026-12-01T00:00:00.000Z",
        },
      ],
      error: null,
    });

    await renderPage("delivery");

    expect(document.getElementById("project-submittal-submittal-sent")).toHaveTextContent(label);
  });

  // Every tab prints its recorded times on the clock the page was handed. A
  // meeting at 22:00 UTC is 2 p.m. in Los Angeles and 7 a.m. the next day in
  // Tokyo, and a server running in either place must not change the answer.
  it.each([
    ["America/Los_Angeles", "Dec 10, 2026, 2:00 PM PST", "Dec 10, 2026"],
    ["Asia/Tokyo", "Dec 11, 2026, 7:00 AM GMT+9", "Dec 11, 2026"],
  ])("prints meetings, decisions and activity on the workspace's %s clock", async (zone, meetingTime, decisionDay) => {
    workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: zone, home_country_code: null }, error: null });
    meetingsLimitMock.mockResolvedValue({
      data: [{ id: "meeting-1", title: "Design sync", notes: null, meeting_at: "2026-12-10T22:00:00+00:00", attendees_summary: null, created_at: "2026-12-01T00:00:00+00:00" }],
      error: null,
    });
    decisionsLimitMock.mockResolvedValue({
      data: [{ id: "decision-1", title: "Preferred alternative", rationale: "Lowest cost", status: "approved", impact_summary: null, decided_at: "2026-12-10T20:00:00+00:00", created_at: "2026-12-01T00:00:00+00:00" }],
      error: null,
    });

    await renderPage("record");

    // Once in its own list and once in the activity feed. A decision is a day in both.
    expect(screen.getAllByText(meetingTime)).toHaveLength(2);
    expect(screen.getAllByText(decisionDay)).toHaveLength(2);
  });

  it("keeps the decision day and impact when a Pacific outcome is read in Tokyo", async () => {
    workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: "Asia/Tokyo", home_country_code: null }, error: null });
    const instant = "2026-12-10T20:00:00+00:00";
    decisionsLimitMock.mockResolvedValue({
      data: [{ id: "d1", title: "Route extension", status: "approved", rationale: "Access",
        impact_summary: `[OpenPlan decision v1 d1 2026-12-10 ${Date.parse(instant)}]\nAdd a stop`,
        decided_at: instant, created_at: "2026-12-01T00:00:00+00:00" }],
      error: null,
    });
    await renderPage("record");
    expect(screen.getAllByText("Dec 10, 2026")).toHaveLength(2);
    expect(decisionsSelectMock).toHaveBeenCalledWith("id, title, rationale, status, impact_summary, decided_at, created_at");
    expect(document.body).toHaveTextContent("Add a stop");
    expect(document.body).not.toHaveTextContent("OpenPlan decision v1");
  });

  it("keeps a day entered in UTC when the workspace moves to Pacific time", async () => {
    const instant = "2026-12-10T00:00:00+00:00";
    workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: "America/Los_Angeles", home_country_code: null }, error: null });
    meetingsLimitMock.mockResolvedValue({
      data: [{ id: "meeting-1", title: "Design sync", notes: meetingNotes("meeting-1", "Agenda", "2026-12-10", instant),
        meeting_at: instant, attendees_summary: null, created_at: "2026-12-01T00:00:00+00:00" }],
      error: null,
    });
    await renderPage("record");
    expect(screen.getAllByText("Dec 10, 2026")).toHaveLength(2);
    expect(document.body).not.toHaveTextContent("OpenPlan meeting v1");
  });

  it("keeps a real midnight meeting in its list and the activity feed", async () => {
    workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: "America/Los_Angeles", home_country_code: null }, error: null });
    meetingsLimitMock.mockResolvedValue({
      data: [{ id: "meeting-1", title: "Design sync", notes: null, meeting_at: "2026-12-10T08:00:00+00:00", attendees_summary: null, created_at: "2026-12-01T00:00:00+00:00" }],
      error: null,
    });
    await renderPage("record");
    expect(screen.getAllByText("Dec 10, 2026, 12:00 AM PST")).toHaveLength(2);
  });

  // A failed read, and a saved zone the runtime rejects even though the home
  // country has a zone of its own. The add form says UTC for both, so the list,
  // the activity feed and the edit form must too.
  it.each([
    ["the calendar cannot be read", { data: null, error: { message: "timeout" } }],
    ["the saved zone is not a real one", { data: { time_zone: "Mars/Base", home_country_code: "JP" }, error: null }],
  ])("keeps every meeting time on UTC and says why when %s", async (_case, calendarRead) => {
    workspaceCalendarMock.mockResolvedValueOnce(calendarRead);
    meetingsLimitMock.mockResolvedValue({
      data: [{ id: "meeting-1", title: "Design sync", notes: null, meeting_at: "2026-12-10T22:00:00+00:00", attendees_summary: null, created_at: "2026-12-01T00:00:00+00:00" }],
      error: null,
    });

    await renderPage("record");

    expect(screen.getAllByText("Dec 10, 2026, 10:00 PM UTC")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Edit Design sync" }));
    expect(screen.getByLabelText("Date and time (UTC, workspace calendar unavailable)")).toHaveValue("2026-12-10T22:00");
  });

  // A US workspace has several zones, so until someone saves one its calendar
  // is UTC, marked as a fallback. At 6 p.m. Pacific on December 24 that is
  // already December 25. The page has to say the zone is a fallback, or the
  // "Date sent" prompt offers tomorrow.
  it("prefills the planner's own day, not UTC's, while the workspace has saved no time zone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
    const browserZone = stubBrowserTimeZone("America/Los_Angeles");
    try {
      workspaceCalendarMock.mockResolvedValueOnce({ data: { time_zone: null, home_country_code: "US" }, error: null });
      submittalsLimitMock.mockResolvedValue({
        data: [
          {
            id: "submittal-ready",
            title: "Authorization packet",
            submittal_type: "authorization_packet",
            status: "internal_review",
            agency_label: null,
            assignee_user_id: null,
            reference_number: null,
            due_date: "2026-12-31",
            submitted_at: null,
            review_cycle: 1,
            notes: null,
            created_at: "2026-12-01T00:00:00.000Z",
          },
        ],
        error: null,
      });

      await renderPage("delivery");

      const row = document.getElementById("project-submittal-submittal-ready") as HTMLElement;
      fireEvent.click(within(row).getByRole("button", { name: "Mark submitted" }));
      expect(within(row).getByLabelText("Date sent")).toHaveValue("2026-12-24");
    } finally {
      browserZone.mockRestore();
      vi.useRealTimers();
    }
  });

  it("shows no other project's runs when this project's own could not be read", async () => {
    const other = { id: "run-1", title: "Main Street screen", created_at: "2026-03-28T18:00:00.000Z", summary_text: null };
    runsLimitMock.mockResolvedValue({ data: [other], error: null });
    runsLimitMock.mockResolvedValueOnce({ data: null, error: { message: "permission denied for table runs" } });
    await renderPage("evidence");
    expect(screen.getByText(/Recent runs could not be read/)).toBeInTheDocument();
    expect(screen.queryByText(other.title)).toBeNull();
    expect(runsLimitMock).toHaveBeenCalledTimes(1);
  });

  describe("reads that need only the project row", () => {
    type Started = { table: string; turn: number };

    /**
     * Holds every answer from the page's client until the page has asked for all
     * it can, then releases them together and counts one turn. A read's turn is
     * how many database round trips had to finish before it could begin.
     */
    function slowClient(started: Started[]) {
      let turn = 0;
      let waiting: Array<() => void> = [];
      const later = (settle: () => void) => {
        if (waiting.length === 0) {
          setTimeout(() => {
            const ready = waiting;
            waiting = [];
            turn += 1;
            ready.forEach((release) => release());
          }, 0);
        }
        waiting.push(settle);
      };
      const slow = (value: unknown): unknown => {
        if (value instanceof Promise) {
          return new Promise((resolve, reject) => {
            value.then((answer) => later(() => resolve(answer)), (error) => later(() => reject(error)));
          });
        }
        if (typeof value === "function") return (...args: unknown[]) => slow((value as (...a: unknown[]) => unknown)(...args));
        if (value && typeof value === "object") {
          return new Proxy(value, { get: (target, key, receiver) => slow(Reflect.get(target, key, receiver)) });
        }
        return value;
      };
      return {
        auth: { getUser: authGetUserMock },
        from: (table: string) => {
          started.push({ table, turn });
          return slow(fromMock(table));
        },
        rpc: (...args: unknown[]) => {
          started.push({ table: "rpc", turn });
          return slow((budgetRpcMock as unknown as (...a: unknown[]) => unknown)(...args));
        },
      };
    }

    const missingFrom = (started: Started[], turn: number, tables: string[]) =>
      tables.filter((table) => !started.some((read) => read.table === table && read.turn === turn));

    // One read of each of these needs nothing but the project row.
    const NEED_ONLY_THE_PROJECT = [
      "workspace_members", "workspaces", "project_corridors", "project_rtp_cycle_links", "model_runs", "kb_documents", "runs",
      "reports", "scenario_sets", "project_milestones", "project_submittals", "rpc", "project_risks", "project_issues",
      "project_decisions", "project_meetings", "engagement_campaign_projects", "billing_invoice_records", "project_funding_profiles",
      "funding_awards", "funding_opportunities", "data_dataset_project_links", "safety_crash_ingests", "aerial_missions",
      "aerial_project_posture", "invoicing_engagements",
    ];

    // These need rows from the reads above, and nothing from each other.
    const NEED_THOSE_ROWS = [
      "model_run_kpis", "rtp_horizon_bands", "scenario_entries", "stage_gate_decisions", "engagement_items", "data_datasets",
      "billing_invoice_records", "report_runs",
    ];

    it("starts them together, then starts what needs their rows together", async () => {
      const started: Started[] = [];
      createClientMock.mockResolvedValue(slowClient(started));
      const now = "2026-03-28T18:00:00.000Z";
      rtpCyclesOrderMock.mockResolvedValue({ data: [{ id: "cycle-1", workspace_id: "workspace-1", title: "2050 plan", status: "draft" }], count: 1, error: null });
      projectRtpLinksOrderMock.mockResolvedValue({
        data: [{
          id: "link-1", workspace_id: "workspace-1", project_id: "70000000-0000-4000-8000-000000000001", rtp_cycle_id: "cycle-1",
          portfolio_role: "candidate", evidence_model_run_id: "run-9", created_at: now,
        }],
        count: 1,
        error: null,
      });
      engagementCampaignsLimitMock.mockResolvedValue({
        data: [{ id: "campaign-1", title: "Survey", status: "active", updated_at: now, created_at: now }],
        error: null,
      });
      datasetLinksOrderMock.mockResolvedValue({ data: [{ dataset_id: "dataset-1", relationship_type: "source", linked_at: now }], error: null });
      datasetsInMock.mockResolvedValue({ data: [{ id: "dataset-1", connector_id: "connector-1", name: "Counts", status: "ready" }], error: null });
      connectorsInMock.mockResolvedValue({ data: [{ id: "connector-1", display_name: "County counts" }], error: null });
      fundingAwardsLimitMock.mockResolvedValue({ data: [{ id: "award-1", title: "Award", updated_at: now, created_at: now }], error: null });
      reportRunsInMock.mockResolvedValue({ data: [{ report_id: "report-1", run_id: "run-1", created_at: now }], error: null });

      await renderPage("overview");

      const first = started.find((read) => read.table === "project_corridors")!.turn;
      expect(missingFrom(started, first, NEED_ONLY_THE_PROJECT)).toEqual([]);
      const second = started.find((read) => read.table === "scenario_entries")!.turn;
      expect(missingFrom(started, second, NEED_THOSE_ROWS)).toEqual([]);
      // The longest chain, from the project row on. It was over forty while every
      // read waited for the one before it. Raise this only for a read that truly
      // needs another's rows. The report packet loader is faked, so not counted.
      expect(Math.max(...started.map((read) => read.turn)) + 1).toBeLessThanOrEqual(5);
    });

    it("lists failed reads in the same order as before", async () => {
      modelRunsProjectLimitMock.mockResolvedValue({ data: null, error: { message: "permission denied for table model_runs" } });
      milestonesLimitMock.mockResolvedValue({ data: null, error: { message: "permission denied for table project_milestones" } });
      meetingsLimitMock.mockResolvedValue({ data: null, error: { message: "permission denied for table project_meetings" } });
      fundingOpportunitiesLimitMock.mockResolvedValue({ data: null, error: { message: "permission denied for table funding_opportunities" } });

      await renderPage("overview");

      expect(
        screen.getByText(
          /This page could not read model runs attributed to this project, this project's milestones, project meetings and funding opportunities linked to this project\. .* permission denied for table model_runs · .*project_milestones · .*project_meetings · .*funding_opportunities$/
        )
      ).toBeInTheDocument();
    });
  });
});
