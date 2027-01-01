import { exactCountResult } from "./helpers/exact-count-result";
import { pagingFake } from "./helpers/paging-fake";
import { act, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readActiveWorkspaceId } from "@/lib/workspaces/active-workspace";
vi.mock("@/lib/workspaces/active-workspace", () => ({ readActiveWorkspaceId: vi.fn(), readPageWorkspaceId: async () => null }));

// The real server-page binding helper retains its production server boundary.
vi.mock("server-only", () => ({}));

// This suite owns a different report path. An unexpected guided verification
// must fail instead of reaching private artifact readers or service credentials.
vi.mock("@/lib/reports/guided-comparison-server", () => ({
  verifyGuidedComparisonReport: vi.fn(() => { throw new Error("Unexpected guided comparison verification"); }),
}));

/**
 * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER — the RTP branch of the
 * report detail page.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM `report-detail-page.test.tsx`. That suite
 * drives the STANDARD branch, and the standard branch is where the read-failure
 * handling was built first. The RTP branch returns a different component from a
 * different `return` statement, fed by its own reads — the cycle's chapters, its
 * linked projects, its campaigns, its public comments, and the four funding
 * tables behind the packet's fiscal posture. Every one of those is one half of a
 * PUBLISHED COMPARISON against the frozen packet snapshot, so an empty result is
 * not merely blank: it is a verdict.
 *
 * THE DEFECT. `(rows ?? []).length` cannot tell an outage from an empty cycle,
 * so a single failed read published a drift row reading "Linked projects:
 * generated with 42, current source is 0", and a funding row reading "current
 * source is unfunded with 12 gap projects". An RTP packet is the document an
 * agency's fiscal constraint finding rests on, and those sentences describe
 * money and projects vanishing between generation and today. They came from a
 * broken query.
 *
 * Disclosure alone does not fix this. A banner at the top saying the awards
 * could not be read, with the fabricated drift row still rendered below it, is
 * two contradictory claims on one page. The live value has to be withheld as
 * UNKNOWN, which is what `null` means to `RtpReportDetail`.
 *
 * Nothing here stubs the loader: the real page runs against a real Supabase call
 * shape, because a test that doubles the loader tests the renderer.
 */

const accessControlState = vi.hoisted(() => ({ real: false }));
const createClientMock = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

const authGetUserMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const REPORT_ROW = {
  id: "72000000-0000-4000-8000-000000000001",
  workspace_id: "workspace-1",
  project_id: null,
  rtp_cycle_id: "cycle-1",
  engagement_campaign_id: null,
  title: "2050 RTP Packet",
  report_type: "rtp_packet",
  status: "draft",
  summary: "Regional transportation plan packet.",
  generated_at: "2026-05-01T12:00:00.000Z",
  latest_artifact_url: null,
  latest_artifact_kind: "html",
  rtp_basis_stale: null,
  rtp_basis_stale_reason: null,
  rtp_basis_stale_run_id: null,
  rtp_basis_stale_marked_at: null,
  created_at: "2026-03-28T17:00:00.000Z",
  updated_at: "2026-05-01T12:00:00.000Z",
};

/**
 * The frozen packet snapshot. Every number here is the GENERATED side of a
 * comparison, so each one is what a fabricated live zero would be published
 * against.
 */
const ARTIFACT_ROW = {
  report_delivery_identity: { digest: "a".repeat(64) },
  id: "artifact-1",
  artifact_kind: "html",
  storage_path: null,
  file_url: null,
  generated_at: "2026-05-01T12:00:00.000Z",
  metadata_json: {
    htmlContent: "<p>packet</p>",
    sourceContext: {
      enabledSectionKeys: ["fiscal_constraint", "project_list"],
      chapterCount: 9,
      chapterCompleteCount: 4,
      chapterReadyForReviewCount: 2,
      linkedProjectCount: 42,
      engagementCampaignCount: 3,
      cycleLevelCampaignCount: 1,
      chapterLevelCampaignCount: 2,
      engagementPendingCommentCount: 31,
      engagementApprovedCommentCount: 12,
      engagementReadyCommentCount: 7,
      rtpFundingSnapshot: {
        label: "Mostly funded",
        reason: "Awards cover most of the linked need.",
        reimbursementLabel: "Reimbursement current",
        linkedProjectCount: 42,
        fundedProjectCount: 30,
        likelyCoveredProjectCount: 6,
        gapProjectCount: 6,
        totalNeedAmount: 10_000_000,
        committedFundingAmount: 8_000_000,
        likelyFundingAmount: 1_000_000,
        unfundedAfterLikelyAmount: 1_000_000,
        outstandingReimbursementAmount: 250_000,
        capturedAt: "2026-05-01T12:00:00.000Z",
      },
    },
  },
};

// reports: .select(...).eq("id", ...).maybeSingle()
const reportMaybeSingleMock = vi.fn();
const reportEqMock = vi.fn(() => ({ maybeSingle: reportMaybeSingleMock }));
/** One row for the shared packet loader, with its plan and newest file embedded as PostgREST returns them. */
async function packetRow() {
  const row = (await reportMaybeSingleMock.mock.results.at(-1)?.value)?.data;
  const artifact = (await artifactsOrderMock.mock.results.at(-1)?.value)?.data?.[0] ?? null;
  const cycle = (await rtpCycleMaybeSingleMock.mock.results.at(-1)?.value)?.data ?? null;
  const metadata = artifact?.metadata_json ?? {};
  return { data: [{ ...row,
    rtp_cycles: cycle && { ...cycle, workspace_id: "workspace-1", workspaces: {} },
    report_artifacts: artifact ? [{ id: artifact.id, generated_at: artifact.generated_at,
      ...Object.fromEntries(Object.entries(metadata).map(([key, value]) => [key, JSON.stringify(value)])) }] : [],
  }], error: null };
}
const packetRowsSelectMock = vi.fn((_columns: string) => pagingFake(packetRow, { exactCount: true }).chain);
const reportSelectMock = vi.fn((columns: string) =>
  columns.includes("report_artifacts!report_id") ? packetRowsSelectMock(columns) : { eq: reportEqMock });

// projects: this packet has no project, so the page must not ask for one. The
// database refuses `id = null` for a uuid column, and the fake does the same.
const projectMaybeSingleMock = vi.fn(async () => ({ data: null, error: null }));
const projectEqMock = vi.fn((_column: string, value: unknown) => ({
  maybeSingle: value === null
    ? async () => ({ data: null, error: { message: 'invalid input syntax for type uuid: "null"' } })
    : projectMaybeSingleMock,
}));
const projectSelectMock = vi.fn(() => ({ eq: projectEqMock }));

// rtp_cycles: .select(...).eq("id", ...).maybeSingle()
const rtpCycleMaybeSingleMock = vi.fn();
const rtpCycleEqMock = vi.fn(() => ({ maybeSingle: rtpCycleMaybeSingleMock }));
// The shared packet loader reads the plan as a page of rows.
const rtpCycleSelectMock = vi.fn((columns: string) => columns.includes("workspace_id")
  ? pagingFake(async () => {
      const cycle = (await rtpCycleMaybeSingleMock.mock.results.at(-1)?.value)?.data;
      return { data: cycle ? [{ ...cycle, workspace_id: "workspace-1" }] : [], error: null };
    }).chain
  : { eq: rtpCycleEqMock });

const membershipMaybeSingleMock = vi.fn();
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqWorkspaceMock = vi.fn(() => ({ eq: membershipEqUserMock }));
const membershipSelectMock = vi.fn((_columns: string) => ({ eq: membershipEqWorkspaceMock }));

const workspaceMaybeSingleMock = vi.fn();
const workspaceEqMock = vi.fn(() => ({ maybeSingle: workspaceMaybeSingleMock }));
const workspaceSelectMock = vi.fn(() => ({ eq: workspaceEqMock }));

const sectionsOrderMock = vi.fn();
const sectionsEqMock = vi.fn(() => ({ order: sectionsOrderMock }));
const sectionsSelectMock = vi.fn((columns: string) => columns.includes("report_id")
  ? pagingFake(async () => {
      const read = await sectionsOrderMock.mock.results.at(-1)?.value;
      return { ...read, data: read?.data?.map((section: object) => ({ ...section, report_id: REPORT_ROW.id })) ?? null };
    }).chain
  : { eq: sectionsEqMock });

const reportRunsOrderMock = vi.fn(async () => ({ data: [], count: 0, error: null }));
const reportRunsEqMock = vi.fn(() => ({ order: reportRunsOrderMock }));
const reportRunsSelectMock = vi.fn(() => ({ eq: reportRunsEqMock }));

const artifactsOrderMock = vi.fn();
// The newest file's contents, read by the id the list gave. By default they are the ones the list row was seeded with.
const artifactContentsMock = vi.fn(async (): Promise<{ data: unknown; error: { message: string } | null }> => ({
  data: (await artifactsOrderMock.mock.results.at(-1)?.value)?.data?.[0] ?? null, error: null,
}));
const orderFiles = vi.fn(() => ({
  order: (...args: unknown[]) => ({ range: async () => exactCountResult(await artifactsOrderMock(...args)) }),
}));
const previewId = vi.fn((..._filter: unknown[]) => ({ maybeSingle: artifactContentsMock }));
const artifactsEqMock = vi.fn((..._filter: unknown[]) => ({ eq: previewId, order: orderFiles }));
const artifactsSelectMock = vi.fn(() => ({ eq: artifactsEqMock }));

/** Answer a filter with a chain that pages the fixture, held to the server's 1,000-row cap. */
const paged = (read: (...args: unknown[]) => unknown, exactCount = false) => (...args: unknown[]) =>
  pagingFake(() => read(...args), { serverCap: 1000, exactCount }).chain;

/** Records of this plan: `.select(...).in("rtp_cycle_id", [...])`, paged, saved before the packet was made. */
const ofPlan = (read: () => Promise<{ data: object[] | null; error: unknown }>, exactCount = false) => ({
  in: paged(async () => {
    const result = await read();
    return { ...result, data: result.data?.map((row) => ({ title: "Record", rtp_cycle_id: "cycle-1", updated_at: "2026-04-01T12:00:00.000Z", ...row })) ?? null };
  }, exactCount),
});
const rtpChaptersReadMock = vi.fn();
const rtpChaptersSelectMock = vi.fn(() => ofPlan(rtpChaptersReadMock));
const rtpProjectLinksInMock = vi.fn();
const rtpProjectLinksSelectMock = vi.fn(() => ofPlan(rtpProjectLinksInMock, true));
const rtpCampaignsReadMock = vi.fn();
const campaignSelectMock = vi.fn(() => ofPlan(rtpCampaignsReadMock));
const noFinancialRowsSelectMock = vi.fn(() => ofPlan(async () => ({ data: [], error: null })));

// engagement_items: .select(...).in("campaign_id", [...]), paged. The fake
// slices like PostgREST and holds its 1,000-row cap.
const engagementItemsInMock = vi.fn();
const engagementItemsPaging = pagingFake(() => engagementItemsInMock(), { serverCap: 1000 });
const engagementItemsSelectMock = vi.fn((...args: unknown[]) => {
  engagementItemsPaging.calls.push(["select", ...args]);
  return engagementItemsPaging.chain;
});

// The four RTP funding reads, all `.select(...).in("project_id", [...])`.
const rtpFundingProfilesInMock = vi.fn();
const rtpFundingProfilesSelectMock = vi.fn(() => ({ in: paged(rtpFundingProfilesInMock, true) }));

const rtpFundingAwardsInMock = vi.fn();
const rtpFundingAwardsSelectMock = vi.fn(() => ({ in: paged(rtpFundingAwardsInMock, true) }));

const rtpFundingOpportunitiesInMock = vi.fn();
const rtpFundingOpportunitiesSelectMock = vi.fn(() => ({ in: paged(rtpFundingOpportunitiesInMock, true) }));

const rtpBillingInvoicesInMock = vi.fn();
const rtpBillingInvoicesSelectMock = vi.fn(() => ({ in: paged(rtpBillingInvoicesInMock, true) }));

const fromMock = vi.fn((table: string) => {
  if (table === "workspace_members") return { select: membershipSelectMock };
  if (table === "reports") return { select: reportSelectMock };
  if (table === "projects") return { select: projectSelectMock };
  if (table === "rtp_cycles") return { select: rtpCycleSelectMock };
  if (table === "workspaces") return { select: workspaceSelectMock };
  if (table === "report_sections") return { select: sectionsSelectMock };
  if (table === "report_runs") return { select: reportRunsSelectMock };
  if (table === "report_artifacts") return { select: artifactsSelectMock };
  if (table === "rtp_cycle_chapters") return { select: rtpChaptersSelectMock };
  if (table === "rtp_horizon_bands" || table === "rtp_financial_assumptions") return { select: noFinancialRowsSelectMock };
  if (table === "project_rtp_cycle_links") return { select: rtpProjectLinksSelectMock };
  if (table === "engagement_campaigns") return { select: campaignSelectMock };
  if (table === "engagement_items") return { select: engagementItemsSelectMock };
  if (table === "project_funding_profiles") return { select: rtpFundingProfilesSelectMock };
  if (table === "funding_awards") return { select: rtpFundingAwardsSelectMock };
  if (table === "funding_opportunities") return { select: rtpFundingOpportunitiesSelectMock };
  if (table === "billing_invoice_records") return { select: rtpBillingInvoicesSelectMock };
  throw new Error(`Unexpected table: ${table}`);
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/reports/72000000-0000-4000-8000-000000000001",
  useSearchParams: () => new URLSearchParams(),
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
  return { ReportDetailControls: (props: Parameters<typeof actual.ReportDetailControls>[0]) =>
    accessControlState.real ? <actual.ReportDetailControls {...props} /> : null };
});

vi.mock("@/components/reports/rtp-report-section-controls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/reports/rtp-report-section-controls")>();
  return { RtpReportSectionControls: (props: Parameters<typeof actual.RtpReportSectionControls>[0]) =>
    accessControlState.real ? <actual.RtpReportSectionControls {...props} /> : null };
});

import ReportDetailPage from "@/app/(app)/reports/[reportId]/page";

// The page now summarizes matching rows. Inspect each comparison passed to it
// so a missing read can never masquerade as a match in the summary.
const comparisonRows = vi.hoisted(() => vi.fn());
vi.mock("@/components/reports/rtp-report-detail", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/reports/rtp-report-detail")>();
  return { ...original, RtpReportDetail: (props: Parameters<typeof original.RtpReportDetail>[0]) => {
    comparisonRows(props.planChanges?.items.map((item) => item.detail) ?? []);
    return <original.RtpReportDetail {...props} />;
  }};
});
async function renderPage() {
  const page = await ReportDetailPage({ params: Promise.resolve({ reportId: "72000000-0000-4000-8000-000000000001" }) });
  const deliveries = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ userId: "user-1", workspaceId: "workspace-1", rows: [] }));
  try {
    await act(async () => { render(page); });
  } finally {
    deliveries.mockRestore();
  }
}

describe("the RTP branch of the report detail page does not publish a failed read as drift", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accessControlState.real = false;
    engagementItemsPaging.reset();
    vi.mocked(readActiveWorkspaceId).mockResolvedValue("workspace-a");

    membershipMaybeSingleMock.mockReset().mockResolvedValue({
      data: { workspace_id: "workspace-1", user_id: "user-1", role: "member" }, error: null,
    });
    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      posture: "under control",
      headline: "Workspace clear",
      detail: "No workspace command pressure in this fixture.",
      nextCommand: null,
      nextActions: [],
      commandQueue: [],
      fullCommandQueue: [],
      counts: {},
    });

    reportMaybeSingleMock.mockResolvedValue({ data: REPORT_ROW, error: null });
    rtpCycleMaybeSingleMock.mockResolvedValue({
      data: {
        id: "cycle-1",
        title: "2050 Regional Transportation Plan",
        status: "drafting",
        summary: null,
        geography_label: "Regional planning area",
        horizon_start_year: 2026,
        horizon_end_year: 2050,
        adoption_target_date: null,
        public_review_open_at: null,
        public_review_close_at: null,
        updated_at: "2026-05-01T12:00:00.000Z",
      },
      error: null,
    });
    workspaceMaybeSingleMock.mockResolvedValue({
      data: { id: "workspace-1", name: "Regional Agency", slug: "regional-agency" },
      error: null,
    });
    sectionsOrderMock.mockResolvedValue({
      data: [
        { id: "section-1", section_key: "fiscal_constraint", title: "Fiscal constraint", enabled: true, sort_order: 1, config_json: {} },
        { id: "section-2", section_key: "project_list", title: "Project list", enabled: true, sort_order: 2, config_json: {} },
      ],
      error: null,
    });
    artifactsOrderMock.mockResolvedValue({ data: [ARTIFACT_ROW], error: null });

    // Live sides that MATCH the frozen snapshot, so every drift row reads
    // "unchanged" in the control case and any fabricated zero is unmistakable.
    rtpChaptersReadMock.mockResolvedValue({
      data: Array.from({ length: 9 }, (_unused, index) => ({
        id: `chapter-${index}`,
        status: index < 4 ? "complete" : index < 6 ? "ready_for_review" : "drafting",
      })),
      error: null,
    });
    rtpProjectLinksInMock.mockResolvedValue({
      data: Array.from({ length: 42 }, (_unused, index) => ({
        id: `link-${index}`,
        project_id: `project-${index}`,
        projects: { id: `project-${index}`, project_funding_profiles: null },
      })),
      error: null,
    });
    rtpCampaignsReadMock.mockResolvedValue({
      data: [
        { id: "campaign-1", rtp_cycle_chapter_id: null },
        { id: "campaign-2", rtp_cycle_chapter_id: "chapter-1" },
        { id: "campaign-3", rtp_cycle_chapter_id: "chapter-2" },
      ],
      error: null,
    });
    engagementItemsInMock.mockResolvedValue({ data: [], error: null });

    rtpFundingProfilesInMock.mockResolvedValue({ data: [], error: null });
    rtpFundingAwardsInMock.mockResolvedValue({ data: [], error: null });
    rtpFundingOpportunitiesInMock.mockResolvedValue({ data: [], error: null });
    rtpBillingInvoicesInMock.mockResolvedValue({ data: [], error: null });
  });

  /**
   * THE CONTROL CASE, and the reason every test below proves anything: a page
   * that withheld its whole drift table unconditionally would pass all of them
   * and fail this one.
   *
   * These assert the drift DETAIL sentences, not the row LABELS. The labels
   * ("Linked projects", "Funding posture") also appear in the generation-time
   * metric panel, which reports the frozen snapshot and is legitimate whatever
   * the live reads did — so asserting on a label would have passed with the row
   * withheld and proved nothing. Only `compareCountMetric` emits "Still 42."
   */
  function expectRtpMembershipQuery() {
    expect(readActiveWorkspaceId).not.toHaveBeenCalled();
    expect(membershipSelectMock).toHaveBeenCalledWith("workspace_id, user_id, role");
    expect(membershipEqWorkspaceMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
    expect(membershipEqUserMock).toHaveBeenCalledWith("user_id", "user-1");
    expect(membershipMaybeSingleMock).toHaveBeenCalledTimes(1);
  }

  it.each(["owner", "admin", "member"])("renders RTP report and section editors for the report workspace %s", async (role) => {
    accessControlState.real = true;
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role }, error: null });
    await renderPage();
    expectRtpMembershipQuery();
    expect(screen.getByRole("button", { name: "Save details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Record delivery of HTML generated / })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^(Re)?generate (HTML|PDF) packet$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save.*section/i })).toBeInTheDocument();
    // The button and the card beside it name the same thing.
    expect(screen.getByRole("button", { name: "Reset to preset" })).toBeInTheDocument();
    expect(screen.getByText("Current preset")).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  });

  it.each(["viewer", "reader", "absent", "error", "throw", "wrong workspace", "wrong user", "malformed role"])(
    "retains RTP packet access without editors when membership is %s", async (fault) => {
      accessControlState.real = true;
      const member = { workspace_id: "workspace-1", user_id: "user-1", role: "owner" as unknown };
      if (fault === "viewer" || fault === "reader") member.role = fault;
      if (fault === "wrong workspace") member.workspace_id = "workspace-a";
      if (fault === "wrong user") member.user_id = "another-user";
      if (fault === "malformed role") member.role = 42;
      if (fault === "throw") membershipMaybeSingleMock.mockRejectedValueOnce(new Error("PRIVATE RTP membership diagnostic"));
      else membershipMaybeSingleMock.mockResolvedValueOnce({ data: fault === "absent" ? null : member,
        error: fault === "error" ? { message: "PRIVATE RTP membership diagnostic" } : null });
      await renderPage();
      expectRtpMembershipQuery();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Save details|generate.*packet|Save.*section|preset|Record delivery/i })).not.toBeInTheDocument();
      for (const id of ["report-controls", "detail-title", "detail-summary", "detail-status"]) {
        expect(document.getElementById(id)).toBeInTheDocument();
      }
      expect(screen.getByRole("link", { name: "Download HTML" })).toHaveAttribute("href",
        "/api/reports/72000000-0000-4000-8000-000000000001/artifacts/artifact-1/download");
      expect(screen.getByRole("link", { name: "Open plan document" })).toHaveAttribute("href", "/rtp/cycle-1/document");
      expect(screen.getByText("Fiscal constraint", { selector: "span" }).parentElement).toHaveTextContent(/Included$/);
      expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 42."]));
      expect(screen.queryByText(/PRIVATE RTP membership diagnostic/)).not.toBeInTheDocument();
      if (!["viewer", "reader", "absent"].includes(fault)) {
        expect(screen.getByText("Editing permissions could not be verified. Reload this page to try again.")).toBeInTheDocument();
      }
    });

  it("names an unavailable workspace review template in the regional report notice", async () => {
    workspaceMaybeSingleMock.mockResolvedValueOnce({ data: null, error: { message: "private workspace diagnostic" } });
    await renderPage();
    const notice = screen.getByText("Partial report data unavailable").closest('[role="alert"]');
    expect(notice).toHaveTextContent("The workspace review template could not be read.");
    expect(document.body).not.toHaveTextContent("private workspace diagnostic");
  });

  it("shows the packet's times on the workspace clock, as the plan list and plan page do", async () => {
    workspaceMaybeSingleMock.mockResolvedValue({
      data: { id: "workspace-1", name: "Regional Agency", slug: "regional-agency", time_zone: "America/Denver" }, error: null,
    });
    await renderPage();
    expect(screen.getByText("Packet generated May 1, 2026, 6:00 AM MDT")).toBeInTheDocument();
    expect(screen.getByText("Generated May 1, 2026, 6:00 AM MDT")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/time zone|\d:\d{2}:\d{2} [AP]M/);
  });

  it.each([["admin", true], ["member", false]])("says once that no time zone is set, with a link for an %s: %s", async (role, linked) => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: "workspace-1", user_id: "user-1", role }, error: null });
    await renderPage();
    expect(document.body.textContent?.match(/No workspace time zone is set/g)).toHaveLength(1);
    expect(screen.queryAllByRole("link", { name: "Set the time zone" })).toHaveLength(linked ? 1 : 0);
  });

  it("still publishes the ordinary drift verdicts when every read SUCCEEDS", async () => {
    await renderPage();

    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 42."]));
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 9."]));
    // The live cycle genuinely has no comments, so an HONEST count change is
    // published here. That is the same sentence the read-failure test below
    // asserts is absent — which is exactly what makes that assertion mean
    // something rather than passing on a page that never renders the row.
    expect(
      screen.getAllByText(/Generated with 31, current source is 0/i).length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/current source is .* with .* gap project/i).length
    ).toBeGreaterThan(0);
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Same sections as the saved file."]));
    expect(screen.queryByText(/Partial report data unavailable/i)).not.toBeInTheDocument();
    // A report without a project has no project to read.
    expect(fromMock).not.toHaveBeenCalledWith("projects");
  });

  it("orders tied file dates by id and withholds the comparison when another file is now newest", async () => {
    packetRowsSelectMock.mockImplementationOnce(() => pagingFake(async () => {
      const result = await packetRow();
      result.data[0].report_artifacts[0].id = "other-file";
      return result;
    }).chain);
    await renderPage();
    expect(orderFiles).toHaveBeenCalledWith("generated_at", { ascending: false });
    expect(artifactsOrderMock).toHaveBeenCalledWith("id", { ascending: false });
    expect(screen.getAllByText("Source evidence unassessed").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Still 42\./)).not.toBeInTheDocument();
  });

  it("withholds the funding-posture drift row when the live funding reads FAILED", async () => {
    rtpFundingAwardsInMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied for table "funding_awards"' },
    });

    await renderPage();

    // (a) The fiscal claim is gone. With the awards unread the live snapshot
    // describes a cycle holding no committed money, and the packet published
    // that against the generated snapshot as gap projects that appeared.
    // Neither verdict is sayable: not the drift sentence, and not "unchanged"
    // either, which would certify the packet's fiscal posture against a live
    // snapshot this render never read.
    expect(screen.queryByText(/current source is .* with .* gap project/i)).not.toBeInTheDocument();
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.not.arrayContaining([expect.stringMatching(/Still Mostly funded/i)]));
    // And the row is withheld OUTRIGHT rather than left in place wearing the
    // component's null-side fallback, "Funding posture was not captured on both
    // sides of the RTP packet comparison yet." That sentence says NOT RECORDED
    // about a read that FAILED — the exact conflation this lane exists to end,
    // and it would sit under a banner saying the awards could not be read.
    expect(
      screen.queryByText(/Funding posture was not captured on both sides/i)
    ).not.toBeInTheDocument();

    // Identify the unavailable source without disclosing a database message.
    expect(screen.getAllByText(/Partial report data unavailable/i).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/the funding awards on the projects in this RTP cycle/i).length
    ).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent(/permission denied for table "funding_awards"/i);
    expect(document.body).toHaveTextContent("If the problem continues, contact your workspace administrator.");
    expect(document.body).not.toHaveTextContent("Technical detail for whoever runs this deployment");

    // (c) The rows whose reads DID succeed are still published. Withholding the
    // whole table would be its own defect: a planner losing the drift they can
    // still legitimately be told about.
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 9."]));
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 42."]));
  });

  it("withholds the linked-project count drift instead of reporting 42 projects as 0", async () => {
    rtpProjectLinksInMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied for table "project_rtp_cycle_links"' },
    });

    await renderPage();

    // The packet recorded 42 linked projects. An unread link table has zero, and
    // the un-guarded page published "Generated with 42, current source is 0" —
    // an outage told to a funder as a plan that lost its project list.
    expect(screen.queryByText(/Generated with 42, current source is 0/i)).not.toBeInTheDocument();
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.not.arrayContaining(["Still 42."]));

    expect(
      screen.getAllByText(/the projects linked to this RTP cycle/i).length
    ).toBeGreaterThan(0);
    // And the chapter row, whose read succeeded, still reports its comparison.
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 9."]));
  });

  /*
    PostgREST stops a response at 1,000 rows with no error. The cycle's
    comments were read in one request, so 1,234 pending comments showed as
    1,000 in the drift row a planner reads to see who is still waiting.
  */
  it("counts every pending comment on the cycle past the 1,000-row cap", async () => {
    engagementItemsInMock.mockResolvedValue({
      data: Array.from({ length: 1234 }, (_unused, index) => ({
        id: `item-${index}`,
        campaign_id: "campaign-1",
        category_id: null,
        status: "pending",
        source_type: "public",
        latitude: null,
        longitude: null,
        moderation_notes: null,
        created_at: "2026-03-28T17:20:00.000Z",
        updated_at: "2026-03-28T18:10:00.000Z",
      })),
      error: null,
    });

    await renderPage();

    expect(screen.getAllByText(/Generated with 31, current source is 1234/i).length).toBeGreaterThan(0);
    expect(engagementItemsPaging.calls[0]).toEqual([
      "select",
      expect.stringMatching(/campaign_id, category_id, status, source_type, .*visibility.*private_note.*internal_note/), { count: "exact" },
    ]);
    expect(engagementItemsPaging.calls).toContainEqual(["in", "campaign_id", ["campaign-1", "campaign-2", "campaign-3"]]);
    expect(
      engagementItemsPaging.calls.filter(([method]) => method === "order").slice(0, 2).map(([, column]) => column)
    ).toEqual(["created_at", "id"]);
  });

  it("withholds the comment-count drift when the public comments could not be read", async () => {
    engagementItemsInMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied for table "engagement_items"' },
    });

    await renderPage();

    // "Pending comments: generated with 31, current source is 0" is an empty
    // moderation queue reported from a broken query — on the surface a planner
    // uses to decide whether anyone is still waiting on a response.
    expect(screen.queryByText(/Generated with 31, current source is 0/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/the public comments on this RTP cycle/i).length
    ).toBeGreaterThan(0);
  });

  it.each(["owner", "viewer", "unverified"])("gives achievable empty regional packet guidance as %s", async (role) => {
    accessControlState.real = true;
    membershipMaybeSingleMock.mockResolvedValueOnce({
      data: role === "unverified" ? null : { workspace_id: "workspace-1", user_id: "user-1", role },
      error: role === "unverified" ? { message: "private permission diagnostic" } : null,
    });
    reportMaybeSingleMock.mockResolvedValueOnce({
      data: { ...REPORT_ROW, generated_at: null, latest_artifact_kind: null }, error: null,
    });
    sectionsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    artifactsOrderMock.mockResolvedValueOnce({ data: [], error: null });

    await renderPage();

    // With no saved choice, a new file prints all nine sections.
    expect(screen.getByText("Sections: 9")).toBeInTheDocument();
    expect(screen.getByText("Files: 0")).toBeInTheDocument();
    expect(screen.getByText("No sections configured")).toBeInTheDocument();
    expect(screen.getByText("This packet prints the whole plan.")).toBeInTheDocument();
    expect(screen.getByText("No generated packets")).toBeInTheDocument();
    expect(screen.getByText("No HTML preview")).toBeInTheDocument();
    expect(screen.queryByText(/Saved report (files|sections) could not be read/)).not.toBeInTheDocument();
    if (role === "owner") {
      expect(screen.getByText("Use the generation control to save the first packet file.")).toBeInTheDocument();
      expect(screen.getByText("Use the generation control to save an HTML packet preview.")).toBeInTheDocument();
      const structure = screen.getByRole("heading", { name: "Packet structure" }).closest("article")!;
      expect(structure.querySelector(".module-section-description")).toBeNull();
      expect(screen.getByRole("button", { name: /^(Re)?generate (HTML|PDF) packet$/i })).toBeInTheDocument();
      expect(screen.queryByText("A workspace editor can generate the first packet file.")).not.toBeInTheDocument();
    } else {
      expect(screen.getByText("A workspace editor can generate the first packet file.")).toBeInTheDocument();
      expect(screen.getByText("A workspace editor can generate an HTML packet preview.")).toBeInTheDocument();
      expect(screen.queryByText(/Review the saved section order/)).toBeNull();
      expect(screen.queryByText(/Use the generation control/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /generate.*packet/i })).not.toBeInTheDocument();
    }
    expect(document.body).not.toHaveTextContent("private permission diagnostic");
  });

  it.each(["owner", "viewer"])("withholds empty regional section claims after a failed read as %s", async (role) => {
    accessControlState.real = true;
    membershipMaybeSingleMock.mockResolvedValueOnce({ data: { workspace_id: "workspace-1", user_id: "user-1", role }, error: null });
    sectionsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "private section diagnostic" } });

    await renderPage();

    expect(screen.getByText("Sections: Unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Sections: 0")).not.toBeInTheDocument();
    const structure = screen.getByRole("heading", { name: "Packet structure" }).closest("article")!;
    expect(within(structure).getAllByText(/could not be read/i)).toHaveLength(1);
    expect(structure).toHaveTextContent("Saved report sections could not be read. Reload this page to try again.");
    expect(within(structure).queryByText("No sections configured")).not.toBeInTheDocument();
    expect(structure).not.toHaveTextContent("This packet prints the whole plan.");
    expect(structure).not.toHaveTextContent(/Review the saved section order/);
    expect(screen.getByText("Files: 1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download HTML" })).toHaveAttribute("href",
      "/api/reports/72000000-0000-4000-8000-000000000001/artifacts/artifact-1/download");
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 42."]));
    expect(screen.getByText("Sections at generation").nextElementSibling).toHaveTextContent(/^Fiscal constraint, Project list$/i);
    expect(artifactsSelectMock.mock.calls).toEqual([
      ["id, artifact_kind, generated_at, storage_path, report_delivery_identity", { count: "exact" }],
      ["metadata_json, id, artifact_kind, generated_at, storage_path, report_delivery_identity"],
    ]);
    expect(screen.getByTitle("Latest report preview")).toHaveAttribute("srcdoc", ARTIFACT_ROW.metadata_json.htmlContent);
    expect(document.body).not.toHaveTextContent("private section diagnostic");
  });

  it.each(["owner", "viewer"])("withholds empty regional file claims after a failed read as %s", async (role) => {
    accessControlState.real = true;
    membershipMaybeSingleMock.mockResolvedValueOnce({ data: { workspace_id: "workspace-1", user_id: "user-1", role }, error: null });
    reportMaybeSingleMock.mockResolvedValueOnce({
      data: { ...REPORT_ROW, generated_at: null, latest_artifact_kind: null }, error: null,
    });
    artifactsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "private file diagnostic" } });

    await renderPage();

    expect(screen.getByText("Files: Unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Files: 0")).not.toBeInTheDocument();
    const history = screen.getByRole("heading", { name: "Generation history" }).closest("article")!;
    const preview = screen.getByRole("heading", { name: "Latest HTML packet" }).closest("article")!;
    expect(history).toHaveTextContent("Saved report files could not be read. Reload this page to try again.");
    expect(preview).toHaveTextContent("The HTML preview is unavailable because saved report files could not be read. Reload this page to try again.");
    expect(within(history).queryByText("No generated packets")).not.toBeInTheDocument();
    expect(within(preview).queryByText("No HTML preview")).not.toBeInTheDocument();
    expect(history).not.toHaveTextContent(/generation control|editor can generate/);
    expect(preview).not.toHaveTextContent(/generation control|editor can generate/);
    // The two saved keys are not plan sections, so a file prints all nine.
    expect(screen.getByText("Sections: 9")).toBeInTheDocument();
    expect(screen.getByText("Fiscal constraint", { selector: "span" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("private file diagnostic");
  });

  it("reads the contents of the newest file only, however many were generated", async () => {
    const earlier = (id: string, generated_at: string) => ({
      ...ARTIFACT_ROW, id, generated_at, metadata_json: { htmlContent: `<p>${id}</p>` },
    });
    artifactsOrderMock.mockResolvedValueOnce({
      data: [ARTIFACT_ROW, earlier("artifact-0", "2026-04-01T12:00:00.000Z"), earlier("artifact-00", "2026-03-01T12:00:00.000Z")],
      error: null,
    });
    artifactContentsMock.mockResolvedValueOnce({ data: ARTIFACT_ROW, error: null });

    await renderPage();

    expect(artifactContentsMock).toHaveBeenCalledTimes(1);
    expect(artifactsEqMock.mock.calls).toEqual([["report_id", REPORT_ROW.id], ["report_id", REPORT_ROW.id]]);
    expect(previewId).toHaveBeenCalledExactlyOnceWith("id", "artifact-1");
    expect(screen.getByText("Files: 3")).toBeInTheDocument();
    expect(screen.getByTitle("Latest report preview")).toHaveAttribute("srcdoc", ARTIFACT_ROW.metadata_json.htmlContent);
  });

  it.each([
    ["fail to load", { data: null, error: { message: "private contents diagnostic" } }],
    ["are gone", { data: null, error: null }],
  ])("calls the saved files unavailable when the newest file's contents %s", async (_label, contents) => {
    artifactContentsMock.mockResolvedValueOnce(contents);

    await renderPage();

    expect(screen.getByText("Files: Unavailable")).toBeInTheDocument();
    const preview = screen.getByRole("heading", { name: "Latest HTML packet" }).closest("article")!;
    expect(preview).toHaveTextContent("The HTML preview is unavailable because saved report files could not be read. Reload this page to try again.");
    expect(screen.queryByTitle("Latest report preview")).not.toBeInTheDocument();
    expect(within(preview).queryByText("No HTML preview")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("private contents diagnostic");
  });

  it.each(["html", "pdf"])("keeps saved regional files accessible without a preview for %s", async (kind) => {
    membershipMaybeSingleMock.mockResolvedValueOnce({ data: { workspace_id: "workspace-1", user_id: "user-1", role: "viewer" }, error: null });
    artifactsOrderMock.mockResolvedValueOnce({
      data: [{ ...ARTIFACT_ROW, artifact_kind: kind, metadata_json: { ...ARTIFACT_ROW.metadata_json, htmlContent: null } }],
      error: null,
    });

    await renderPage();

    expect(screen.getByText("Files: 1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `Download ${kind.toUpperCase()}` })).toHaveAttribute("href",
      "/api/reports/72000000-0000-4000-8000-000000000001/artifacts/artifact-1/download");
    expect(screen.getByText("HTML preview unavailable")).toBeInTheDocument();
    expect(screen.queryByTitle("Latest report preview")).not.toBeInTheDocument();
    expect(screen.getByText("Saved packet files remain available in Generation history.")).toBeInTheDocument();
    expect(screen.queryByText("No HTML preview")).not.toBeInTheDocument();
    expect(screen.queryByText("No generated packets")).not.toBeInTheDocument();
    expect(screen.queryByText(/Use the generation control|editor can generate/)).not.toBeInTheDocument();
    expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining(["Still 42."]));
    expect(screen.getByText("Sections at generation").nextElementSibling).toHaveTextContent(/^Fiscal constraint, Project list$/i);
  });

  /*
    The header badge follows the comparison rows. A verdict worked out from an
    unread list would turn a current packet into "Refresh recommended" when
    nothing changed. Zero comments read "Public review active" where the packet
    was generated as "Comment-response foundation ready", which older packets
    still hold and the page now reads as "Approved comments ready".
  */
  describe("a packet whose only possible change is its public review verdict", () => {
    const savedVerdict = "Comment-response foundation ready";
    const verdictNow = "Approved comments ready";
    const savePacket = (extra: Record<string, unknown>) => artifactsOrderMock.mockResolvedValue({
      data: [{ ...ARTIFACT_ROW, metadata_json: { ...ARTIFACT_ROW.metadata_json, sourceContext: {
        ...ARTIFACT_ROW.metadata_json.sourceContext, rtpFundingSnapshot: null,
        engagementPendingCommentCount: 0, engagementApprovedCommentCount: 1, engagementReadyCommentCount: 1,
        publicReviewSummary: { label: savedVerdict, detail: "One approved comment.", tone: "success" },
        ...extra,
      } } }],
      error: null,
    });
    beforeEach(() => {
      rtpCycleMaybeSingleMock.mockResolvedValue({
        data: {
          id: "cycle-1", title: "2050 Regional Transportation Plan", status: "public_review", summary: null,
          geography_label: "Regional planning area", horizon_start_year: 2026, horizon_end_year: 2050, adoption_target_date: null,
          public_review_open_at: "2026-04-01T00:00:00.000Z", public_review_close_at: "2026-06-01T00:00:00.000Z",
          updated_at: "2026-05-01T12:00:00.000Z",
        },
        error: null,
      });
      savePacket({});
      engagementItemsInMock.mockResolvedValue({
        data: [{ id: "item-1", campaign_id: "campaign-1", category_id: "category-1", status: "approved", source_type: "public",
          latitude: null, longitude: null, moderation_notes: null, created_at: "2026-04-02T00:00:00.000Z", updated_at: "2026-04-02T00:00:00.000Z" }],
        error: null,
      });
    });

    it("stays current while every read succeeds, and says so in the public review row", async () => {
      await renderPage();
      expect(comparisonRows).toHaveBeenLastCalledWith(expect.arrayContaining([`Still ${verdictNow}.`]));
      expect(screen.queryByText(`Still ${verdictNow}.`)).toBeNull();
      expect(screen.getByText(/^[0-9]+ unchanged$/)).toBeInTheDocument();
      expect(screen.getAllByText("Public review closed").length).toBeGreaterThan(0);
      expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
    });

    it.each([
      ["comments", () => engagementItemsInMock.mockResolvedValueOnce({ data: null, error: { message: "private comment diagnostic" } })],
      ["campaigns", () => rtpCampaignsReadMock.mockResolvedValueOnce({ data: null, error: { message: "private campaign diagnostic" } })],
    ])("leaves the badge unchanged when the %s could not be read", async (_name, failRead) => {
      failRead();
      await renderPage();
      expect(screen.getByText("Partial report data unavailable")).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(`Generated as ${verdictNow}`);
      expect(document.body).not.toHaveTextContent("Source records differ from the generated packet");
      expect(screen.queryByText("Refresh recommended")).not.toBeInTheDocument();
    });

    it("does not call the packet customized when its sections could not be read", async () => {
      savePacket({ packetPresetAlignment: { presetLabel: "Saved preset", statusLabel: "Preset-aligned" } });
      sectionsOrderMock.mockResolvedValueOnce({ data: null, error: { message: "private section diagnostic" } });
      await renderPage();
      expect(document.body).toHaveTextContent("Saved preset");
      expect(document.body).not.toHaveTextContent("Customized");
      expect(document.body).not.toHaveTextContent("Generated as Saved preset");
    });
  });

  it("does not present an unread section list as no sections configured", async () => {
    sectionsOrderMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied for table "report_sections"' },
    });

    await renderPage();

    expect(
      screen.queryAllByText(/No sections are turned on/i)
    ).toHaveLength(0);
    expect(
      screen.getAllByText(/could not be read, so its current composition is unknown/i).length
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/this report's sections/i).length).toBeGreaterThan(0);
  });
});
