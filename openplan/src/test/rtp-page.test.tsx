import { openAward } from "./helpers/funding-rows";
import { chapterPacket } from "./helpers/rtp-chapter-packet";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { pagingFake } from "./helpers/paging-fake";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Answer a filter with a chain that pages the fixture, held to the server's 1,000-row cap. */
const paged = (read: (...args: unknown[]) => unknown, exactCount = false) => (...args: unknown[]) =>
  pagingFake(() => read(...args), { serverCap: 1000, exactCount }).chain;

vi.mock("server-only", () => ({}));

/** Rows only the packet comparison reads, and the reads that should fail. */
let planTables: Db = {};
let planReadErrors: Record<string, string> = {};
/** What each packet's file recorded beyond which plan it came from. */
let savedChapters: Db[string] = [];
// The real shared rule, over the same plans, links and packets the page lists.
vi.mock("@/lib/reports/packet-freshness-loader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports/packet-freshness-loader")>();
  return { ...actual, loadReportPacketFreshness: async (_client: unknown, options: Parameters<typeof actual.loadReportPacketFreshness>[1]) => {
    const rows = async (read: () => Promise<{ data: Array<Record<string, unknown>> | null }>) => (await read())?.data ?? [];
    const reports = (await rows(reportsOrderMock)).map((row) => ({ workspace_id: options.workspaceId, project_id: null, ...row }));
    const cycles = await rows(rtpCyclesOrderMock);
    const db: Db = {
      reports,
      rtp_cycles: cycles,
      project_rtp_cycle_links: await rows(projectRtpLinksInMock),
      report_artifacts: reports.flatMap((row: Record<string, unknown>) => row.generated_at
        ? [{ id: `file-${row.id}`, report_id: row.id, generated_at: row.generated_at, metadata_json: {
          generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: row.updated_at },
          sourceContext: { reportOrigin: "rtp_cycle_packet", rtpCycleId: row.rtp_cycle_id,
            rtpCycleUpdatedAt: cycles.find((cycle) => cycle.id === row.rtp_cycle_id)?.updated_at,  },
        } }] : []),
      ...planTables,
    };
    for (const artifact of db.report_artifacts) {
      const report = reports.find((row: Record<string, unknown>) => row.id === artifact.report_id)!;
      if (!cycles.some((c) => c.id === (report as Record<string, unknown>).rtp_cycle_id)) continue;
      Object.assign((artifact.metadata_json as { sourceContext: object }).sourceContext, chapterPacket(db, report, savedChapters));
    }
    const sections = await reportSectionsInMock();
    if (sections?.data?.length) db.report_sections = sections.data;
    if (sections?.error) planReadErrors.report_sections = sections.error.message;
    return actual.loadReportPacketFreshness(createFakeSupabase(db, planReadErrors).client, options);
  } };
});

const createClientMock = vi.fn();
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

const rtpCyclesOrderMock = vi.fn();
const rtpCyclesEqMock = vi.fn(paged(rtpCyclesOrderMock));
const rtpCyclesSelectMock = vi.fn(() => ({ eq: rtpCyclesEqMock }));

const projectRtpLinksInMock = vi.fn();
const projectRtpLinksSelectMock = vi.fn(() => ({
  in: (column: string, ids: string[]) => pagingFake(async () => {
    const result = await projectRtpLinksInMock(column, ids);
    return { ...result, data: result.data?.filter((row: { rtp_cycle_id: string }) => ids.includes(row.rtp_cycle_id)) ?? null };
  }, { serverCap: 1000, exactCount: true }).chain,
}));

const reportsOrderMock = vi.fn();
const reportsInMock = vi.fn(paged(reportsOrderMock));
// Each linked report's newest file: report rows with one embedded file, read in pages.
const newestFilesMock = vi.fn();
const newestFilesInMock = vi.fn((..._filter: unknown[]) => newestFilesQuery);
const newestFilesQuery = {
  in: newestFilesInMock,
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  range: async (from: number) => (from === 0 ? newestFilesMock() : { data: [], error: null }),
};
const reportsSelectMock = vi.fn((columns?: string) =>
  columns?.includes("report_artifacts!") ? newestFilesQuery : { in: reportsInMock });

const fundingProfilesInMock = vi.fn();
const fundingProfilesSelectMock = vi.fn(() => ({ in: paged(fundingProfilesInMock, true) }));

const fundingAwardsInMock = vi.fn();
const fundingAwardsSelectMock = vi.fn(() => ({ in: paged(fundingAwardsInMock, true) }));

const fundingOpportunitiesInMock = vi.fn();
const fundingOpportunitiesSelectMock = vi.fn(() => ({ in: paged(fundingOpportunitiesInMock, true) }));

const billingInvoicesInMock = vi.fn();
const billingInvoicesSelectMock = vi.fn(() => ({ in: paged(billingInvoicesInMock, true) }));

const reportSectionsInMock = vi.fn();
const reportSectionsSelectMock = vi.fn(() => ({ in: paged(reportSectionsInMock) }));

/*
  What has been copied out of a plan DOCUMENT into each cycle: the registry
  labels a cycle with how many transcriptions were saved and how many are
  waiting, and shows "Copied text unknown" rather than zeroes when this read
  fails.
*/
const transcriptionCandidatesReadMock = vi.fn();
/** Answers like the server: the exact count of the matching rows, beside no more than the rows asked for. */
const transcriptionCandidatesSelectMock = vi.fn((_columns: string, options?: { count?: string }) => {
  const filters: Array<[string, unknown]> = [];
  const query = {
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    limit: async (rowLimit: number) => {
      const { data, error } = await transcriptionCandidatesReadMock();
      if (error) return { data: null, count: null, error };
      const rows = (data as Array<Record<string, unknown>>).filter((row) => filters.every(([column, value]) => row[column] === value));
      return { data: rows.slice(0, rowLimit), count: options?.count === "exact" ? rows.length : null, error: null };
    },
  };
  return query;
});

const workspaceMaybeSingleMock = vi.fn();

const modelingClaimLimitMock = vi.fn();
const modelingClaimOrderMock = vi.fn(() => ({ limit: modelingClaimLimitMock }));
const modelingClaimNotMock = vi.fn(() => ({ order: modelingClaimOrderMock }));
const modelingClaimEqMock = vi.fn(() => ({
  eq: modelingClaimEqMock,
  not: modelingClaimNotMock,
}));
const modelingClaimSelectMock = vi.fn(() => ({ eq: modelingClaimEqMock }));

const fromMock = vi.fn((table: string) => {
  if (table === "rtp_cycles") {
    return { select: rtpCyclesSelectMock };
  }
  if (table === "project_rtp_cycle_links") {
    return { select: projectRtpLinksSelectMock };
  }
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "project_funding_profiles") {
    return { select: fundingProfilesSelectMock };
  }
  if (table === "funding_awards") {
    return { select: fundingAwardsSelectMock };
  }
  if (table === "funding_opportunities") {
    return { select: fundingOpportunitiesSelectMock };
  }
  if (table === "billing_invoice_records") {
    return { select: billingInvoicesSelectMock };
  }
  if (table === "report_sections") {
    return { select: reportSectionsSelectMock };
  }
  if (table === "modeling_claim_decisions") {
    return { select: modelingClaimSelectMock };
  }
  if (table === "workspaces") {
    return { select: () => ({ eq: () => ({ maybeSingle: workspaceMaybeSingleMock }) }) };
  }
  if (table === "engagement_campaigns") {
    const none = { in: () => none, eq: () => none, order: () => none, range: async () => ({ data: [], error: null }) };
    return { select: () => none };
  }
  if (table === "rtp_extraction_candidates") {
    return { select: transcriptionCandidatesSelectMock };
  }

  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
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

vi.mock("@/components/workspaces/workspace-membership-required", () => ({
  WorkspaceMembershipRequired: () => <div data-testid="workspace-membership-required" />,
}));

vi.mock("@/components/ui/state-block", () => ({
  EmptyState: ({ title, description }: { title: string; description: string }) => (
    <div>
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  ),
  StateBlock: ({ title, description }: { title: string; description: string }) => <div role="alert">{title}<p>{description}</p></div>,
}));

vi.mock("@/components/rtp/rtp-cycle-creator", () => ({
  RtpCycleCreator: () => <div data-testid="rtp-cycle-creator" />,
}));

vi.mock("@/components/rtp/rtp-registry-packet-row-action", () => ({
  RtpRegistryPacketRowAction: () => <div data-testid="rtp-packet-row-action" />,
}));

import RtpPage from "@/app/(app)/rtp/page";
import { createDefaultTargetedReportSections } from "@/lib/reports/catalog";

async function renderPage(searchParams: Record<string, string> = {}) {
  return render(await RtpPage({ searchParams: Promise.resolve(searchParams) }));
}

describe("RtpPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    planTables = {};
    planReadErrors = {};
    savedChapters = [];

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
        plan: "pilot",
      },
    });

    rtpCyclesOrderMock.mockResolvedValue({
      data: [
        {
          id: "rtp-1",
          workspace_id: "workspace-1",
          title: "Nevada County RTP 2050",
          status: "draft",
          geography_label: "Nevada County",
          horizon_start_year: 2025,
          horizon_end_year: 2050,
          adoption_target_date: "2026-10-01",
          public_review_open_at: null,
          public_review_close_at: null,
          summary: "Countywide RTP update.",
          created_at: "2026-04-01T18:00:00.000Z",
          updated_at: "2026-04-14T06:30:00.000Z",
        },
      ],
      error: null,
    });

    projectRtpLinksInMock.mockResolvedValue({
      data: [
        {
          id: "link-1",
          project_id: "project-1", projects: { id: "project-1" },
          rtp_cycle_id: "rtp-1",
          portfolio_role: "constrained",
        },
      ],
      error: null,
    });

    reportsOrderMock.mockResolvedValue({
      data: [],
      error: null,
    });

    fundingProfilesInMock.mockResolvedValue({
      data: [
        {
          project_id: "project-1",
          funding_need_amount: 1000000,
          local_match_need_amount: 0, updated_at: openAward.updated_at,
        },
      ],
      error: null,
    });

    fundingAwardsInMock.mockResolvedValue({
      data: [],
      error: null,
    });

    fundingOpportunitiesInMock.mockResolvedValue({
      data: [],
      error: null,
    });

    billingInvoicesInMock.mockResolvedValue({
      data: [],
      error: null,
    });

    reportSectionsInMock.mockResolvedValue({
      data: [],
      error: null,
    });

    newestFilesMock.mockResolvedValue({ data: [], error: null });

    modelingClaimLimitMock.mockResolvedValue({
      data: [{ county_run_id: "county-run-1" }],
      error: null,
    });

    transcriptionCandidatesReadMock.mockResolvedValue({
      data: [],
      error: null,
    });

    workspaceMaybeSingleMock.mockResolvedValue({
      data: { time_zone: "America/Los_Angeles", home_country_code: "US" },
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("surfaces the cycle-card Grants follow-through action for RTP funding gaps", async () => {
    await renderPage();

    expect(screen.getAllByText("Nevada County RTP 2050").length).toBeGreaterThan(0);
    expect(screen.getByText(/0 funded, 0 likely, 1 with a gap/, { selector: "dd:not(.figure-row-note)" })).toBeInTheDocument();

    const grantsLink = screen.getByRole("link", { name: /Open gap resolution/i });
    expect(grantsLink).toHaveAttribute("href", "/grants#grants-gap-resolution-lane");
  });

  function plan(id: string, title: string, status: string, updatedAt = "2026-04-14T06:30:00.000Z") {
    return {
      id, workspace_id: "workspace-1", title, status, geography_label: null, horizon_start_year: null,
      horizon_end_year: null, adoption_target_date: null, public_review_open_at: null, public_review_close_at: null,
      summary: null, created_at: "2026-04-01T18:00:00.000Z", updated_at: updatedAt,
    };
  }
  function packet(cycleId: string, generatedAt: string | null) {
    return {
      id: `report-${cycleId}`, rtp_cycle_id: cycleId, title: "Board packet", report_type: "board_packet",
      status: "generated", generated_at: generatedAt, latest_artifact_kind: generatedAt ? "html" : null,
      updated_at: "2026-04-15T00:00:00.000Z",
    };
  }
  const listed = () => screen.queryAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);

  it("offers stage and board packet filters that show what their counts promise", async () => {
    rtpCyclesOrderMock.mockResolvedValue({
      data: [
        plan("a", "Draft, no packet", "draft"),
        plan("b", "Draft, made", "draft"),
        plan("c", "Adopted, changed since", "adopted"),
        plan("d", "Draft, never finished", "draft"),
        plan("e", "Old plan", "archived"),
      ],
      error: null,
    });
    projectRtpLinksInMock.mockResolvedValue({ data: [], error: null });
    reportsOrderMock.mockResolvedValue({
      data: [packet("b", "2026-04-14T07:00:00.000Z"), packet("c", "2026-04-13T07:00:00.000Z"), packet("d", null)],
      error: null,
    });

    const all = await renderPage();
    const stage = within(screen.getByRole("group", { name: "Stage" }));
    expect(stage.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "All (4)", "Draft (3)", "Public review (0)", "Adopted (1)",
    ]);
    const packets = within(screen.getByRole("group", { name: "Board packet" }));
    expect(packets.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "All (4)", "Not made yet (2)", "Out of date (1)", "Made (1)",
    ]);
    expect(packets.getByRole("link", { name: /Out of date/ })).toHaveAttribute("href", "/rtp?packet=outdated");
    expect(listed()).not.toContain("Old plan");
    // The removed queue filters and their vocabulary stay gone from the page.
    expect(document.body.textContent).not.toMatch(/queue|trace|preset|artifact|posture|triage|cadence|\blanes?\b/i);
    all.unmount();

    const none = await renderPage({ packet: "none" });
    expect(listed()).toEqual(["Draft, no packet", "Draft, never finished"]);
    none.unmount();
    const drafts = await renderPage({ status: "draft", packet: "made" });
    expect(listed()).toEqual(["Draft, made"]);
    drafts.unmount();
    await renderPage({ status: "archived" });
    expect(listed()).toEqual(["Old plan"]);
  });

  /** Four plans whose packets each need something different, and one archived plan with none. */
  function plansNeedingPackets() {
    rtpCyclesOrderMock.mockResolvedValue({
      data: [
        plan("missing", "No packet", "draft"),
        plan("started", "No file yet", "draft"),
        plan("old", "Changed since", "draft"),
        plan("custom", "Changed since, own layout", "draft"),
        plan("archived", "Old plan", "archived"),
      ],
      error: null,
    });
    projectRtpLinksInMock.mockResolvedValue({ data: [], error: null });
    const before = "2026-04-13T07:00:00.000Z";
    reportsOrderMock.mockResolvedValue({
      data: [packet("started", null), packet("old", before), packet("custom", before)],
      error: null,
    });
    reportSectionsInMock.mockResolvedValue({
      data: createDefaultTargetedReportSections("board_packet", "rtp_cycle", { rtpCycleStatus: "draft" }).map(
        (section, index) => ({
          id: `section-${index}`, report_id: "report-old", section_key: section.sectionKey,
          enabled: section.enabled, sort_order: index,
        })
      ),
      error: null,
    });
  }

  it("gives each plan the packet work it needs, and resets only a changed layout", async () => {
    plansNeedingPackets();
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({ reportId: "report-new" }) }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await renderPage({ archived: "1" });
      expect(screen.getByText(/2 board packets not made yet\. 2 board packets out of date\. 1 will go back/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Make or update 4 board packets" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/reports",
      "/api/rtp-cycles/packet-presets",
      "/api/reports/report-started/generate",
      "/api/reports/report-new/generate",
      "/api/reports/report-old/generate",
      "/api/reports/report-custom/generate",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ rtpCycleId: "missing" });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({ cycleIds: ["custom"] });
  });

  it("names the packet button after what it will do", async () => {
    projectRtpLinksInMock.mockResolvedValue({ data: [], error: null });
    rtpCyclesOrderMock.mockResolvedValue({ data: [plan("a", "One", "draft"), plan("b", "Two", "draft")], error: null });
    const none = await renderPage();
    expect(screen.getByRole("button", { name: "Make 2 board packets" })).toBeInTheDocument();
    none.unmount();

    const before = "2026-04-13T07:00:00.000Z";
    reportsOrderMock.mockResolvedValue({ data: [packet("a", before), packet("b", before)], error: null });
    await renderPage();
    expect(screen.getByRole("button", { name: "Update 2 board packets" })).toBeInTheDocument();
  });

  it("starts the packet check while linked funding is still pending", async () => {
    reportsOrderMock.mockResolvedValue({ data: [packet("rtp-1", "2026-04-14T07:00:00.000Z")], error: null });
    let release!: () => void;
    fundingProfilesInMock.mockReturnValueOnce(new Promise((resolve) => {
      release = () => resolve({ data: [], error: null });
    }));
    const page = renderPage();
    await vi.waitFor(() => expect(fundingProfilesInMock).toHaveBeenCalled());
    const started = reportSectionsInMock.mock.calls.length;
    release();
    await page;
    expect(started).toBe(1);
  });

  it("does not reset a layout it could not read", async () => {
    plansNeedingPackets();
    reportSectionsInMock.mockResolvedValue({ data: null, error: { message: "permission denied for table report_sections" } });
    await renderPage();

    expect(screen.getByText(/2 board packets out of date/)).toBeInTheDocument();
    expect(screen.queryByText(/standard layout/)).toBeNull();
  });

  it("offers no packet buttons to a role that cannot write reports", async () => {
    plansNeedingPackets();
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "viewer" },
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot" },
    });
    await renderPage();

    expect(listed()).toContain("No packet");
    expect(screen.queryByRole("button", { name: /board packets?$/ })).toBeNull();
    expect(screen.queryByTestId("rtp-packet-row-action")).toBeNull();
  });

  it("names every role a linked project holds, so the parts add up", async () => {
    const roles = [...Array(6).fill("constrained"), "illustrative", "illustrative", "candidate"];
    projectRtpLinksInMock.mockResolvedValue({
      data: roles.map((portfolio_role, index) => ({
        id: `link-${index}`, project_id: `project-${index}`, projects: { id: `project-${index}` }, rtp_cycle_id: "rtp-1", portfolio_role,
      })),
      error: null,
    });
    const page = await renderPage();
    expect(screen.getByText("9 linked: 6 constrained, 2 illustrative, 1 candidate")).toBeInTheDocument();
    page.unmount();

    projectRtpLinksInMock.mockResolvedValue({ data: [], error: null });
    const empty = await renderPage();
    expect(screen.getByText("None linked")).toBeInTheDocument();
    empty.unmount();

    projectRtpLinksInMock.mockResolvedValue({ data: null, error: { message: "permission denied" } });
    await renderPage();
    expect(screen.queryByText("None linked")).toBeNull();
    expect(screen.getByText("Could not be loaded")).toBeInTheDocument();
  });

  const legacyInvoice = { currency_code: null, award_handoff_revision_id: null, handoff_applicable_revision_id: null,
    request_receipts: [], created_at: "2026-04-01T00:00:00Z" };

  it("adds reimbursements across projects to the cent, with no stray remainder", async () => {
    const amounts = [87436.59, 16882.96, 1528.75, 0.7];
    rtpCyclesOrderMock.mockResolvedValue({ data: [plan("a", "One", "draft")], error: null });
    projectRtpLinksInMock.mockResolvedValue({ data: amounts.map((_, i) => (
      { id: `link-${i}`, project_id: `project-${i}`, projects: { id: `project-${i}` }, rtp_cycle_id: "a", portfolio_role: "constrained" })), error: null });
    fundingAwardsInMock.mockResolvedValue({ data: amounts.map((awarded_amount, i) => (
      { ...openAward, id: `award-${i}`, project_id: `project-${i}`, awarded_amount, match_amount: 0, match_posture: "not_required", risk_flag: "none", obligation_due_at: null })), error: null });
    billingInvoicesInMock.mockResolvedValue({ data: amounts.map((amount, i) => (
      { ...legacyInvoice, invoice_date: null, id: `invoice-${i}`, project_id: `project-${i}`, funding_award_id: `award-${i}`, status: "submitted", amount, retention_percent: 0, retention_amount: 0, net_amount: amount, due_date: null })), error: null });

    await renderPage();
    const figures = within(document.querySelector('[aria-label="Regional plan figures"]') as HTMLElement);
    expect(figures.getByText("$105,849")).toBeInTheDocument();
  });

  it("counts a project and its invoices once when two plans link it", async () => {
    rtpCyclesOrderMock.mockResolvedValue({ data: [plan("a", "One", "draft"), plan("b", "Two", "adopted")], error: null });
    projectRtpLinksInMock.mockResolvedValue({ data: [
      { id: "link-1", project_id: "project-1", projects: { id: "project-1" }, rtp_cycle_id: "a", portfolio_role: "constrained" },
      { id: "link-2", project_id: "project-1", projects: { id: "project-1" }, rtp_cycle_id: "b", portfolio_role: "constrained" },
      { id: "link-3", project_id: "project-2", projects: { id: "project-2" }, rtp_cycle_id: "b", portfolio_role: "candidate" },
    ], error: null });
    fundingProfilesInMock.mockResolvedValue({ data: ["project-1", "project-2"].map((project_id) => (
      { project_id, funding_need_amount: 200000, local_match_need_amount: 0, updated_at: openAward.updated_at })), error: null });
    fundingAwardsInMock.mockResolvedValue({ data: [
      { ...openAward, id: "award-1", project_id: "project-1", awarded_amount: 200000, match_amount: 0, match_posture: "not_required", risk_flag: "none", obligation_due_at: null, updated_at: "2026-04-01T00:00:00Z", created_at: "2026-04-01T00:00:00Z" },
    ], error: null });
    billingInvoicesInMock.mockResolvedValue({ data: [
      { ...legacyInvoice, id: "invoice-1", project_id: "project-1", funding_award_id: "award-1", status: "paid", amount: 59451, retention_percent: 0, retention_amount: 0, net_amount: 59451, due_date: null, invoice_date: "2026-04-02" },
      { ...legacyInvoice, id: "invoice-2", project_id: "project-1", funding_award_id: "award-1", status: "submitted", amount: 89124, retention_percent: 0, retention_amount: 0, net_amount: 89124, due_date: null, invoice_date: "2026-04-03" },
    ], error: null });

    const all = await renderPage();
    const figures = within(document.querySelector('[aria-label="Regional plan figures"]') as HTMLElement);
    expect(figures.getByText("$89,124")).toBeInTheDocument();
    expect(figures.getByText("$59,451 paid, $51,425 not invoiced")).toBeInTheDocument();
    // Two plans, and two linked projects rather than three links.
    expect(figures.getAllByText("2")).toHaveLength(2);
    expect(figures.getByText("1 funded, 0 likely, 1 with a gap")).toBeInTheDocument();
    // Each plan's own row still counts the project it shares.
    expect(screen.getByText("1 linked: 1 constrained")).toBeInTheDocument();
    expect(screen.getByText("2 linked: 1 constrained, 1 candidate")).toBeInTheDocument();
    all.unmount();

    await renderPage({ status: "draft" });
    expect(screen.getByText("1 funded, 0 likely, 0 with a gap", { selector: ".figure-row-note" })).toBeInTheDocument();
  });

  it("says once that no time zone is set, and links the setting only for someone who can change it", async () => {
    workspaceMaybeSingleMock.mockResolvedValue({ data: { time_zone: null, home_country_code: "US" }, error: null });
    rtpCyclesOrderMock.mockResolvedValue({ data: [plan("a", "One", "draft"), plan("b", "Two", "draft")], error: null });
    reportsOrderMock.mockResolvedValue({ data: [packet("a", "2026-04-14T07:00:00.000Z")], error: null });

    const owner = await renderPage();
    expect(document.body.textContent?.match(/time zone is set/g)).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Set the time zone" })).toHaveAttribute("href", "/workspace#workspace-time-zone");
    expect(screen.getByText("Made Apr 14, 2026, 7:00 AM UTC")).toBeInTheDocument();
    owner.unmount();

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "member" },
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot" },
    });
    const member = await renderPage();
    expect(screen.getByText(/An owner or admin can set it\./)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Set the time zone" })).toBeNull();
    member.unmount();

    workspaceMaybeSingleMock.mockResolvedValue({ data: { time_zone: "America/Los_Angeles" }, error: null });
    await renderPage();
    expect(document.body.textContent).not.toMatch(/time zone/i);
  });

  it("dates the plan on the workspace calendar, and says Not set for an empty adoption target", async () => {
    rtpCyclesOrderMock.mockResolvedValue({
      data: [
        {
          ...plan("a", "One", "public_review"),
          adoption_target_date: "2026-10-01",
          public_review_open_at: "2026-05-01T16:00:00+00:00",
          // 11 p.m. on June 15 in the workspace.
          public_review_close_at: "2026-06-16T06:00:00+00:00",
        },
      ],
      error: null,
    });
    const dated = await renderPage();
    expect(screen.getByText("October 1, 2026")).toBeInTheDocument();
    expect(screen.getByText("May 1, 2026, 9:00 AM PDT to Jun 15, 2026, 11:00 PM PDT")).toBeInTheDocument();
    dated.unmount();

    rtpCyclesOrderMock.mockResolvedValue({ data: [plan("b", "Two", "draft")], error: null });
    await renderPage();
    expect(screen.getByText("Adoption target").nextElementSibling).toHaveTextContent("Not set");
  });

  it("offers a new plan only to a role that can create one, and tells the others who can", async () => {
    rtpCyclesOrderMock.mockResolvedValue({ data: [], error: null });
    for (const [role, offered] of [["owner", true], ["admin", true], ["member", true], ["viewer", false]] as const) {
      loadCurrentWorkspaceMembershipMock.mockResolvedValue({
        membership: { workspace_id: "workspace-1", role },
        workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot" },
      });
      const page = await renderPage();
      expect(screen.queryAllByTestId("rtp-cycle-creator")).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByText("An owner, admin or member can start one.")).toHaveLength(offered ? 0 : 1);
      page.unmount();
    }
  });

  it("shows a new workspace a short invitation and no figures, filters or packets", async () => {
    rtpCyclesOrderMock.mockResolvedValue({ data: [], error: null });
    await renderPage();

    expect(screen.getByRole("heading", { name: "No regional plans yet" })).toBeInTheDocument();
    expect(screen.getByTestId("rtp-cycle-creator")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByText("Reimbursement outstanding")).toBeNull();
    expect(screen.queryByText("Your plans")).toBeNull();
  });

  it("counts copied text past the server's 1,000-row cap", async () => {
    transcriptionCandidatesReadMock.mockResolvedValue({
      data: Array.from({ length: 1204 }, (_, index) => ({ rtp_cycle_id: "rtp-1", status: index < 1100 ? "accepted" : "pending" })),
      error: null,
    });
    await renderPage();
    expect(document.body).toHaveTextContent("Read from a document · 1100 saved, 104 waiting");
    // Two counts for the one plan, however many rows were copied.
    expect(transcriptionCandidatesReadMock).toHaveBeenCalledTimes(2);
  });

  it("says copied text is unknown when it could not be counted", async () => {
    transcriptionCandidatesReadMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });
    await renderPage();
    expect(document.body).toHaveTextContent("Copied text unknown");
    expect(document.body).not.toHaveTextContent("Read from a document");
  });

  it("shows one plan without filters", async () => {
    await renderPage();
    expect(screen.queryByRole("group", { name: "Stage" })).toBeNull();
    expect(screen.getByText("Not made yet")).toBeInTheDocument();
  });

  it("does not call a packet missing, or offer to make one, when the packets could not be read", async () => {
    reportsOrderMock.mockResolvedValue({ data: null, error: { message: "permission denied for table reports" } });
    await renderPage();

    expect(screen.getByText("Could not be loaded")).toBeInTheDocument();
    expect(screen.queryByText("Not made yet")).toBeNull();
    expect(screen.queryByTestId("rtp-packet-row-action")).toBeNull();
  });

  it("counts a linked project's saved comparison from its report's newest file", async () => {
    newestFilesMock.mockResolvedValue({
      data: [{
        id: "report-project-1", project_id: "project-1", title: "Corridor comparison",
        updated_at: "2026-04-14T18:00:00.000Z",
        report_artifacts: [{
          generated_at: "2026-04-14T18:00:00.000Z",
          scenarioSetLinks: [{ comparisonSnapshots: [
            { status: "ready", indicatorDeltaCount: 3, updatedAt: "2026-04-14T17:30:00.000Z" },
          ] }],
        }],
      }],
      error: null,
    });

    await renderPage();

    expect(newestFilesInMock).toHaveBeenCalledWith("project_id", ["project-1"]);
    expect(reportsSelectMock).toHaveBeenCalledWith(expect.stringContaining("scenarioSetLinks:metadata_json->sourceContext->scenarioSetLinks"));
    const child = { referencedTable: "report_artifacts" };
    expect(newestFilesQuery.order.mock.calls.slice(0, 2)).toEqual([
      ["generated_at", { ...child, ascending: false }], ["id", { ...child, ascending: false }],
    ]);
    expect(newestFilesQuery.limit).toHaveBeenCalledWith(1, child);
    expect(screen.getByText(/1 linked project has a saved comparison\./)).toBeInTheDocument();
  });

  it("keeps the report read and discloses a failed comparison separately", async () => {
    newestFilesMock.mockResolvedValue({ data: null, error: { message: "permission denied" } });
    await renderPage();
    expect(reportsInMock).toHaveBeenCalledWith("project_id", ["project-1"]);
    expect(screen.getByText(/the generated report artifacts/)).toBeInTheDocument();
  });

  it("calls a packet out of date when a chapter changed, though the plan's own row did not move", async () => {
    reportsOrderMock.mockResolvedValue({ data: [packet("rtp-1", "2026-04-14T07:00:00.000Z")], error: null });
    planTables = { rtp_cycle_chapters: [{
      id: "chapter-7", rtp_cycle_id: "rtp-1", title: "Adoption package", section_type: "compliance", status: "in_progress",
      summary: null, content_markdown: "New text.", sort_order: 70, updated_at: "2026-04-14T09:00:00.000Z",
    }] };
    savedChapters = [{ ...planTables.rtp_cycle_chapters[0], content_markdown: "Old text.", updated_at: "2026-04-14T05:00:00.000Z" }];
    const changed = await renderPage();
    expect(screen.getByText(/^Out of date\. Made Apr 14, 2026/)).toBeInTheDocument();
    changed.unmount();

    // A read that failed cannot say the packet is up to date, and says so.
    planTables = {};
    planReadErrors = { rtp_cycle_chapters: "permission denied" };
    await renderPage();
    expect(screen.getByText(/^Made Apr 14, 2026, .* Could not be compared with the plan\.$/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("does not treat the packet report self-write as stale immediately after generation", async () => {
    reportsOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          rtp_cycle_id: "rtp-1",
          title: "Nevada County RTP 2050 Board Packet",
          report_type: "board_packet",
          status: "generated",
          generated_at: "2026-04-14T07:00:00.000Z",
          latest_artifact_kind: "html",
          updated_at: "2026-04-14T07:00:01.000Z",
        },
      ],
      error: null,
    });

    await renderPage();

    const packetLink = screen.getByRole("link", { name: /Open board packet/i });
    expect(packetLink).toHaveAttribute("href", "/reports/report-1#packet-release-review");
    // 07:00 UTC is midnight in the workspace, and the time names its zone.
    expect(screen.getByText("Made Apr 14, 2026, 12:00 AM PDT")).toBeInTheDocument();
    expect(screen.getByText("Updated Apr 13, 2026, 11:30 PM PDT")).toBeInTheDocument();
  });
});
