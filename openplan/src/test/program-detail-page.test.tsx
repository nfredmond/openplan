import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { pagingFake } from "./helpers/paging-fake";

const createClientMock = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

const authGetUserMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const programMaybeSingleMock = vi.fn();
const programEqMock = vi.fn((column: string) => {
  if (column === "id") {
    return { maybeSingle: programMaybeSingleMock };
  }

  if (column === "workspace_id") {
    return { order: workspaceProgramsOrderMock };
  }

  throw new Error(`Unexpected programs eq column: ${column}`);
});
const programSelectMock = vi.fn(() => ({ eq: programEqMock }));

const projectsMaybeSingleMock = vi.fn();
const projectsOrderMock = vi.fn();
// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const projectChoicesPaging = pagingFake(() => projectsOrderMock(), { serverCap: 1000 });
const projectsInMock = vi.fn();
const projectsEqMock = vi.fn((column: string) => {
  if (column === "workspace_id") {
    return projectChoicesPaging.chain;
  }

  if (column === "id") {
    return { maybeSingle: projectsMaybeSingleMock };
  }

  throw new Error(`Unexpected projects eq column: ${column}`);
});
const projectsSelectMock = vi.fn(() => ({ eq: projectsEqMock, in: projectsInMock }));

const programLinksEqMock = vi.fn<() => Promise<{ data: unknown; error: { message: string } | null }>>();
const programLinksSelectMock = vi.fn(() => ({ eq: programLinksEqMock }));

const plansProjectOrderMock = vi.fn();
const plansWorkspaceOrderMock = vi.fn();
const plansChoicesPaging = pagingFake(() => plansWorkspaceOrderMock(), { serverCap: 1000 });
const plansInMock = vi.fn();
const plansEqMock = vi.fn((column: string) => {
  if (column === "project_id") {
    return { order: plansProjectOrderMock };
  }

  if (column === "workspace_id") {
    return plansChoicesPaging.chain;
  }

  throw new Error(`Unexpected plans eq column: ${column}`);
});
const plansSelectMock = vi.fn(() => ({ eq: plansEqMock, in: plansInMock }));

const reportsProjectOrderMock = vi.fn();
const reportsWorkspaceOrderMock = vi.fn();
const reportsChoicesPaging = pagingFake(() => reportsWorkspaceOrderMock(), { serverCap: 1000 });
const reportsInMock = vi.fn();
const reportsEqMock = vi.fn((column: string) => {
  if (column === "project_id") {
    return { order: reportsProjectOrderMock };
  }

  if (column === "workspace_id") {
    return reportsChoicesPaging.chain;
  }

  throw new Error(`Unexpected reports eq column: ${column}`);
});
const reportsSelectMock = vi.fn(() => ({ eq: reportsEqMock, in: reportsInMock }));

const campaignsProjectOrderMock = vi.fn();
const campaignsWorkspaceOrderMock = vi.fn();
const campaignsChoicesPaging = pagingFake(() => campaignsWorkspaceOrderMock(), { serverCap: 1000 });
const campaignsInMock = vi.fn();
const campaignsEqMock = vi.fn((column: string) => {
  if (column === "project_id") {
    return { order: campaignsProjectOrderMock };
  }

  if (column === "workspace_id") {
    return campaignsChoicesPaging.chain;
  }

  throw new Error(`Unexpected engagement_campaigns eq column: ${column}`);
});
const campaignsSelectMock = vi.fn(() => ({ eq: campaignsEqMock, in: campaignsInMock }));

// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const engagementItemsFixtureMock = vi.fn();
const engagementItemsPaging = pagingFake(() => engagementItemsFixtureMock(), { serverCap: 1000 });
const engagementItemsSelectMock = vi.fn((...args: unknown[]) => {
  engagementItemsPaging.calls.push(["select", ...args]);
  return engagementItemsPaging.chain;
});

const fundingOpportunitiesProgramOrderMock = vi.fn();
const fundingOpportunitiesWorkspaceOrderMock = vi.fn();
// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const fundingOpportunitiesPaging = pagingFake(() => fundingOpportunitiesProgramOrderMock(), { serverCap: 1000 });
const fundingOpportunitiesEqMock = vi.fn((column: string) => {
  if (column === "program_id") {
    return fundingOpportunitiesPaging.chain;
  }

  if (column === "workspace_id") {
    return { order: fundingOpportunitiesWorkspaceOrderMock };
  }

  throw new Error(`Unexpected funding_opportunities eq column: ${column}`);
});
const fundingOpportunitiesSelectMock = vi.fn(() => ({ eq: fundingOpportunitiesEqMock }));
const workspaceCalendarMock = vi.fn();

// Awards naming the pursued calls: select, workspace, then the call ids.
const fundingAwardLinksInMock = vi.fn();
const fundingAwardLinksEqMock = vi.fn(() => ({ in: fundingAwardLinksInMock }));
const fundingAwardsSelectMock = vi.fn(() => ({ eq: fundingAwardLinksEqMock }));

const workspaceProgramsOrderMock = vi.fn();
const projectFundingProfilesEqMock = vi.fn();
const projectFundingProfilesSelectMock = vi.fn(() => ({ eq: projectFundingProfilesEqMock }));

const reportArtifactsOrderMock = vi.fn();
const reportArtifactsInMock = vi.fn(() => ({ order: reportArtifactsOrderMock }));
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const modelsProjectOrderMock = vi.fn();
const modelsInMock = vi.fn();
const modelsEqMock = vi.fn((column: string) => {
  if (column === "project_id") {
    return { order: modelsProjectOrderMock };
  }

  throw new Error(`Unexpected models eq column: ${column}`);
});
const modelsSelectMock = vi.fn(() => ({ eq: modelsEqMock, in: modelsInMock }));

/**
 * Two different reads land on `model_links`:
 *   `.eq("link_type","plan").in("linked_id", planIds)` — which models the
 *      program's plans point at; and
 *   `.in("model_id", modelIds)` — those models' OWN link sets, which is what
 *      the readiness verdict and the run/report counts are computed from.
 * They must be separately controllable, or a test cannot fail only the second.
 */
const planModelLinksInMock = vi.fn();
const supportingModelLinksInMock = vi.fn();
const modelLinksEqMock = vi.fn((column: string) => {
  if (column === "link_type") return { in: planModelLinksInMock };
  throw new Error(`Unexpected model_links eq column: ${column}`);
});
const modelLinksSelectMock = vi.fn(() => ({ eq: modelLinksEqMock, in: supportingModelLinksInMock }));

/**
 * The three work program record reads: `.select("id").eq("program_id", id).limit(1)`.
 * One limit mock per table, so a test can put a record in any one of them.
 */
type RecordRead = { data: Array<{ id: string }> | null; error: { message: string } | null };
const workProgramRecordLimitMocks = {
  program_work_program_sources: vi.fn<(count: number) => Promise<RecordRead>>(),
  program_work_program_revisions: vi.fn<(count: number) => Promise<RecordRead>>(),
  work_program_reporting_periods: vi.fn<(count: number) => Promise<RecordRead>>(),
};
type WorkProgramRecordTable = keyof typeof workProgramRecordLimitMocks;
const workProgramRecordEqMock = vi.fn((table: WorkProgramRecordTable, column: string, value: string) => {
  void column;
  void value;
  return { limit: workProgramRecordLimitMocks[table] };
});
const workProgramRecordSelectMock = vi.fn((table: WorkProgramRecordTable, columns: string) => {
  void columns;
  return { eq: (column: string, value: string) => workProgramRecordEqMock(table, column, value) };
});

const membershipMaybeSingleMock = vi.fn();
const membershipSelectMock = vi.fn(() => ({
  eq: () => ({ eq: () => ({ maybeSingle: membershipMaybeSingleMock }) }),
}));

const fromMock = vi.fn((table: string) => {
  if (table === "workspace_members") {
    return { select: membershipSelectMock };
  }
  if (table in workProgramRecordLimitMocks) {
    const recordTable = table as WorkProgramRecordTable;
    return { select: (columns: string) => workProgramRecordSelectMock(recordTable, columns) };
  }
  if (table === "programs") {
    return { select: programSelectMock };
  }
  if (table === "projects") {
    return { select: projectsSelectMock };
  }
  if (table === "program_links") {
    return { select: programLinksSelectMock };
  }
  if (table === "plans") {
    return { select: plansSelectMock };
  }
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "engagement_campaigns") {
    return { select: campaignsSelectMock };
  }
  if (table === "funding_opportunities") {
    return { select: fundingOpportunitiesSelectMock };
  }
  if (table === "funding_awards") {
    return { select: fundingAwardsSelectMock };
  }
  if (table === "workspaces") {
    return { select: () => ({ eq: () => ({ maybeSingle: workspaceCalendarMock }) }) };
  }
  if (table === "project_funding_profiles") {
    return { select: projectFundingProfilesSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "models") {
    return { select: modelsSelectMock };
  }
  if (table === "model_links") {
    return { select: modelLinksSelectMock };
  }
  if (table === "engagement_items") {
    return { select: engagementItemsSelectMock };
  }

  throw new Error(`Unexpected table: ${table}`);
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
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

const readProgramProjectRowsMock = vi.fn();
vi.mock("@/lib/programs/project-list-read", () => ({
  readProgramProjectRows: (...args: unknown[]) => readProgramProjectRowsMock(...args),
}));

vi.mock("@/components/programs/program-detail-controls", () => ({
  ProgramDetailControls: ({ projects, plans, reports, engagementCampaigns, linksUnreadable, calendar }: Record<"projects" | "plans" | "reports" | "engagementCampaigns", unknown[]> & { linksUnreadable: boolean; calendar: unknown }) => (
    <div data-testid="program-detail-controls" data-links-unreadable={linksUnreadable} data-calendar={JSON.stringify(calendar)}
      data-choices={[plans, reports, engagementCampaigns].map((list) => list.length).join(",")}>
      {projects.length} project choices
    </div>
  ),
}));

vi.mock("@/components/programs/funding-opportunity-creator", () => ({
  FundingOpportunityCreator: () => <div data-testid="funding-opportunity-creator" />,
}));

vi.mock("@/components/operations/workspace-runtime-cue", () => ({
  WorkspaceRuntimeCue: () => <div data-testid="workspace-runtime-cue" />,
}));

import { buildProgramProjectRows } from "@/lib/programs/project-list";
import ProgramDetailPage from "@/app/(app)/programs/[programId]/page";

/**
 * The page is URL-tabbed and this file renders only the open tab (`helpers/open-tab-only`), so every
 * render names the tab whose content it asserts on. "overview" holds the
 * readiness verdict; "funding" holds the funding opportunities and their dollar
 * total; "linked" holds projects, plans, supporting models, the report packet
 * queue and engagement evidence. The page-level disclosure sits above the tab
 * strip and shows on every tab.
 */
type ProgramTab = "overview" | "funding" | "linked" | "edit";

async function renderPage(tab?: ProgramTab) {
  render(
    await ProgramDetailPage({
      params: Promise.resolve({ programId: "73000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve(tab ? { tab } : {}),
    })
  );
}

describe("ProgramDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    engagementItemsPaging.reset();
    projectChoicesPaging.reset();
    plansChoicesPaging.reset();
    reportsChoicesPaging.reset();
    campaignsChoicesPaging.reset();
    fundingOpportunitiesPaging.reset();
    readProgramProjectRowsMock.mockResolvedValue({ data: [], error: null });
    engagementItemsFixtureMock.mockResolvedValue({ data: [], error: null });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    programMaybeSingleMock.mockResolvedValue({
      data: {
        id: "73000000-0000-4000-8000-000000000001",
        workspace_id: "workspace-1",
        project_id: "project-1",
        title: "2027 RTIP",
        program_type: "rtip",
        status: "assembling",
        cycle_name: "2027 RTIP",
        funding_classification: "capital",
        sponsor_agency: "County",
        owner_label: "Planner",
        cadence_label: "Quarterly",
        fiscal_year_start: 2027,
        fiscal_year_end: 2029,
        nomination_due_at: null,
        adoption_target_at: null,
        summary: "Programming cycle for capital projects.",
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T21:10:00.000Z",
      },
      error: null,
    });

    projectsOrderMock.mockResolvedValue({
      data: [{ id: "project-1", name: "Downtown Mobility Plan" }],
      error: null,
    });

    projectsMaybeSingleMock.mockResolvedValue({
      data: {
        id: "project-1",
        workspace_id: "workspace-1",
        name: "Downtown Mobility Plan",
        summary: "Planning effort focused on corridor safety and access.",
        status: "active",
        plan_type: "corridor_plan",
        delivery_phase: "analysis",
        updated_at: "2026-03-28T20:00:00.000Z",
      },
      error: null,
    });

    programLinksEqMock.mockResolvedValue({ data: [], error: null });

    plansProjectOrderMock.mockResolvedValue({ data: [], error: null });
    plansWorkspaceOrderMock.mockResolvedValue({ data: [], error: null });

    reportsProjectOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Programming Packet",
          report_type: "board_packet",
          status: "generated",
          summary: "Packet with programming recommendations.",
          generated_at: null,
          latest_artifact_kind: "html",
          updated_at: "2026-03-28T21:10:00.000Z",
        },
      ],
      error: null,
    });
    reportsWorkspaceOrderMock.mockResolvedValue({ data: [], error: null });

    campaignsProjectOrderMock.mockResolvedValue({ data: [], error: null });
    campaignsWorkspaceOrderMock.mockResolvedValue({ data: [], error: null });

    fundingOpportunitiesProgramOrderMock.mockResolvedValue({ data: [], error: null });
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: null, home_country_code: null }, error: null });
    fundingOpportunitiesWorkspaceOrderMock.mockResolvedValue({ data: [], error: null });
    fundingAwardLinksInMock.mockResolvedValue({ data: [], error: null, count: 0 });

    workspaceProgramsOrderMock.mockResolvedValue({ data: [], error: null });
    projectFundingProfilesEqMock.mockResolvedValue({ data: [], error: null });

    reportArtifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
        },
      ],
      error: null,
    });

    for (const limit of Object.values(workProgramRecordLimitMocks)) {
      limit.mockResolvedValue({ data: [], error: null });
    }

    modelsProjectOrderMock.mockResolvedValue({ data: [], error: null });
    modelsInMock.mockResolvedValue({ data: [], error: null });
    planModelLinksInMock.mockResolvedValue({ data: [], error: null });
    supportingModelLinksInMock.mockResolvedValue({ data: [], error: null });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      nextCommand: null,
      nextActions: [],
      commandQueue: [],
      fullCommandQueue: [],
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  /*
    PostgREST stops a response at 1,000 rows with no error. The campaign's
    comments were read in one request, so 1,234 approved comments showed as
    1,000 and the 7 pending ones, which sort last, as none.
  */
  it("counts every comment on a linked campaign past the 1,000-row cap", async () => {
    campaignsProjectOrderMock.mockResolvedValue({
      data: [
        {
          id: "campaign-1",
          project_id: "project-1",
          title: "Corridor survey",
          summary: null,
          status: "active",
          engagement_type: "comment_collection",
          updated_at: "2026-03-28T20:00:00.000Z",
        },
      ],
      error: null,
    });
    engagementItemsFixtureMock.mockResolvedValue({
      data: [
        ...Array.from({ length: 1234 }, () => ({ campaign_id: "campaign-1", status: "approved" })),
        ...Array.from({ length: 7 }, () => ({ campaign_id: "campaign-1", status: "pending" })),
      ],
      error: null,
    });

    await renderPage("linked");

    expect(screen.getByText("1234 approved items")).toBeInTheDocument();
    expect(screen.getByText("7 pending items")).toBeInTheDocument();
    expect(engagementItemsPaging.calls[0]).toEqual(["select", "campaign_id, status"]);
    expect(engagementItemsPaging.calls).toContainEqual(["in", "campaign_id", ["campaign-1"]]);
  });

  const pursuedCall = (id: string, amount: number | null, updatedAt = "2026-12-01T18:00:00.000Z") => ({
    id, workspace_id: "workspace-1", program_id: "program-1", project_id: null, title: `Call ${id}`,
    opportunity_status: "open", decision_state: "pursue", agency_name: null, owner_label: null, cadence_label: null,
    expected_award_amount: amount, opens_at: null, closes_at: null, decision_due_at: null, summary: null,
    created_at: updatedAt, updated_at: updatedAt, projects: null,
  });

  it("offers the opportunity form to a person who can save one", async () => {
    await renderPage("funding");
    expect(screen.getByTestId("funding-opportunity-creator")).toBeInTheDocument();
    expect(screen.getByText(/Add the first open or upcoming opportunity/)).toBeInTheDocument();
  });

  it.each([["member", ["linked"]], ["viewer", []]])(
    "offers a %s the award conditions link only where the page behind it has something to save",
    async (role, linkedIds) => {
      membershipMaybeSingleMock.mockResolvedValue({ data: { role }, error: null });
      const projects = { id: "project-1", name: "Main Street" };
      fundingOpportunitiesProgramOrderMock.mockResolvedValue({
        data: [
          { ...pursuedCall("linked", 1000), pursuit_kind: "grant", projects },
          { ...pursuedCall("proposal", 1000), pursuit_kind: "proposal", projects },
          { ...pursuedCall("unlinked", 1000), pursuit_kind: "grant" },
        ],
        error: null,
      });
      await renderPage("funding");
      expect(screen.getByText("Call unlinked")).toBeInTheDocument();
      expect(screen.queryAllByRole("link", { name: "Award conditions" }).map((link) => link.getAttribute("href"))).toEqual(
        linkedIds.map((id) => `/grants/award-conditions?opportunityId=${id}`)
      );
    }
  );

  it("counts and totals every opportunity on a cycle past the 1,000-row cap", async () => {
    fundingOpportunitiesProgramOrderMock.mockResolvedValue({
      data: [
        ...Array.from({ length: 1000 }, (_, index) => pursuedCall(`new-${index}`, 1000)),
        pursuedCall("oldest", 5000, "2025-01-01T18:00:00.000Z"),
      ],
      error: null,
    });

    await renderPage("funding");

    const total = screen.getByText("Likely dollars").parentElement;
    expect(total).toHaveTextContent("$1,005,000");
    expect(screen.getByText("Tracked opportunities").parentElement).toHaveTextContent("1001");
    // A stable total order, so a row cannot be read twice or skipped between pages.
    expect(fundingOpportunitiesPaging.calls.filter(([method]) => method === "order").slice(0, 2)).toEqual([
      ["order", "updated_at", { ascending: false }],
      ["order", "id", { ascending: true }],
    ]);
  });

  it("withholds the cycle's count and dollars when a later page of opportunities fails", async () => {
    fundingOpportunitiesProgramOrderMock.mockResolvedValue({
      data: Array.from({ length: 1001 }, (_, index) => pursuedCall(`call-${index}`, 1000)),
      error: null,
    });
    fundingOpportunitiesPaging.failPage(2, { message: "statement timeout" });

    await renderPage("funding");

    expect(within(screen.getByText("Likely dollars").parentElement!).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Tracked opportunities").parentElement).toHaveTextContent("—");
    expect(screen.getByText("Funding opportunities unavailable")).toBeInTheDocument();
  });

  it.each([
    ["no pursued call has an amount", [null, null], "Not set", "0 of 2 pursued calls with no award yet have an amount."],
    ["some pursued calls have an amount", [250000, null], "$250,000", "1 of 2 pursued calls with no award yet have an amount."],
    ["every pursued call has an amount", [250000, 0], "$250,000", "For pursued calls with no award yet."],
  ])("does not call a missing amount $0 when %s", async (_name, amounts, value, note) => {
    fundingOpportunitiesProgramOrderMock.mockResolvedValue({
      data: amounts.map((amount, index) => pursuedCall(`call-${index}`, amount)),
      error: null,
    });

    await renderPage("funding");

    const total = screen.getByText("Likely dollars").parentElement;
    expect(within(total!).getByText(value)).toBeInTheDocument();
    expect(within(total!).getByText(note)).toBeInTheDocument();
  });

  it("counts every linked report in the queue, not only the four it shows", async () => {
    reportsProjectOrderMock.mockResolvedValue({
      data: Array.from({ length: 6 }, (_, index) => ({
        id: `report-${index}`, project_id: "project-1", title: `Packet ${index}`, report_type: "board_packet", status: "draft",
        summary: null, generated_at: null, latest_artifact_kind: null, updated_at: "2026-03-28T21:10:00.000Z",
      })),
      error: null,
    });
    await renderPage("linked");

    expect(screen.getByText("Queued").parentElement).toHaveTextContent("Queued6");
    expect(screen.getByText("Showing the first 4")).toBeInTheDocument();
  });

  // These dates printed on the server's clock with no zone named, so a 5 p.m.
  // Central deadline read "11:00 PM" on a server that keeps UTC.
  it("shows a linked opportunity's dates on the workspace's clock and names the zone", async () => {
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Chicago", home_country_code: "US" }, error: null });
    fundingOpportunitiesProgramOrderMock.mockResolvedValue({
      data: [
        {
          id: "opportunity-1",
          workspace_id: "workspace-1",
          program_id: "program-1",
          project_id: null,
          title: "Safe streets call",
          opportunity_status: "open",
          decision_state: "monitor",
          agency_name: null,
          owner_label: null,
          cadence_label: null,
          expected_award_amount: null,
          opens_at: "2027-02-01T15:00:00.000Z",
          closes_at: "2027-03-04T23:00:00.000Z",
          decision_due_at: "2027-02-20T06:30:00.000Z",
          summary: null,
          created_at: "2026-12-01T18:00:00.000Z",
          updated_at: "2026-12-01T18:00:00.000Z",
          programs: null,
          projects: null,
        },
      ],
      error: null,
    });

    await renderPage("funding");

    expect(screen.getByText("Opens February 1, 2027 at 09:00 (America/Chicago)")).toBeInTheDocument();
    expect(screen.getByText("Closes March 4, 2027 at 17:00 (America/Chicago)")).toBeInTheDocument();
    expect(screen.getByText("Decision due February 20, 2027 at 00:30 (America/Chicago)")).toBeInTheDocument();
    expect(screen.getByText("Updated December 1, 2026 at 12:00 (America/Chicago)")).toBeInTheDocument();
  });

  it("shows the cycle dates on the workspace's clock, and says a missing one is not set", async () => {
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
    const { data } = await programMaybeSingleMock();
    // 8 p.m. Pacific on the 14th is already the 15th in UTC.
    programMaybeSingleMock.mockResolvedValue({ data: { ...data, nomination_due_at: "2026-10-15T03:00:00+00:00" }, error: null });
    await renderPage("overview");

    expect(screen.getByText("Nomination due").nextElementSibling).toHaveTextContent("October 14, 2026 at 20:00 (America/Los_Angeles)");
    expect(screen.getByText("Adoption target").nextElementSibling).toHaveTextContent("Not set");
  });

  it("keeps artifact-backed linked reports in refresh posture when report generated_at is null", async () => {
    await renderPage("linked");

    const reportLinks = screen.getAllByRole("link");
    expect(
      reportLinks.some((link) => link.getAttribute("href") === "/reports/report-1#drift-since-generation")
    ).toBe(true);
    expect(screen.getAllByText("Refresh recommended").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^Not generated$/i)).not.toBeInTheDocument();
    expect(screen.getByText(/^Generated .*2026/i)).toBeInTheDocument();
  });

  /**
   * A FAILED READ MAY NOT BE RENDERED AS AN ANSWER.
   *
   * An empty query and a failed query can both return null data. Only a
   * successful read can establish that no plans or funding sources are linked.
   *
   * These drive the real page with the real loading code and only the Supabase
   * client doubled. The first test is the control: without it, a page that
   * printed the warning unconditionally would pass all of the others.
   */
  describe("a failed read may not be rendered as an answer", () => {
    it("still shows the ordinary empty states when every read SUCCEEDS and there is genuinely nothing", async () => {
      await renderPage("linked");

      expect(screen.getByText("No linked plans")).toBeInTheDocument();
      expect(screen.getByText("No engagement evidence linked")).toBeInTheDocument();
      expect(screen.getByText("No supporting models visible")).toBeInTheDocument();

      expect(screen.queryByText("Some program records unavailable")).not.toBeInTheDocument();
      expect(screen.queryByText("Plan links unavailable")).not.toBeInTheDocument();

      cleanup();
      await renderPage("funding");

      expect(screen.getByText("No linked funding opportunities")).toBeInTheDocument();
    });

    it("replaces the plan empty state with a disclosure when the plan read fails, and leaves the other sections alone", async () => {
      plansProjectOrderMock.mockResolvedValue({
        data: null,
        error: { message: "column plans.horizon_year does not exist" },
      });

      await renderPage("linked");

      // (a) the false absence sentence is gone
      expect(screen.queryByText("No linked plans")).not.toBeInTheDocument();

      // (b) the disclosure is present, by name, with the operator detail an
      //     internal page is allowed to show
      expect(screen.getByText("Some program records unavailable")).toBeInTheDocument();
      expect(screen.getByText("Plan links unavailable")).toBeInTheDocument();
      expect(
        screen.getByText(/plans on the primary project: column plans\.horizon_year does not exist/)
      ).toBeInTheDocument();

      // (c) the sections whose reads SUCCEEDED still say what is true about them
      expect(screen.getByText("No engagement evidence linked")).toBeInTheDocument();

      cleanup();
      await renderPage("funding");
      expect(screen.getByText("No linked funding opportunities")).toBeInTheDocument();
    });

    // The funder published dates only. A planner typed 5 p.m. Pacific on the second one.
    it("prints a published close as a day and an entered one on the workspace clock", async () => {
      workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
      fundingOpportunitiesProgramOrderMock.mockResolvedValue({
        data: [
          { id: "opp-1", workspace_id: "workspace-1", program_id: "program-1", project_id: null, title: "Published notice", opportunity_status: "open", decision_state: "monitor", agency_name: null, owner_label: null, cadence_label: null, expected_award_amount: null, summary: null, opens_at: "2026-12-01T00:00:00+00:00", closes_at: "2027-01-15T23:59:59+00:00", decision_due_at: null, updated_at: "2026-12-25T01:10:00+00:00", created_at: "2026-12-01T00:00:00+00:00" },
          { id: "opp-2", workspace_id: "workspace-1", program_id: "program-1", project_id: null, title: "Entered deadline", opportunity_status: "open", decision_state: "monitor", agency_name: null, owner_label: null, cadence_label: null, expected_award_amount: null, summary: null, opens_at: null, closes_at: "2027-03-05T01:00:00+00:00", decision_due_at: "2027-02-20T02:00:00+00:00", updated_at: "2026-12-25T01:10:00+00:00", created_at: "2026-12-01T00:00:00+00:00" },
        ],
        error: null,
      });

      await renderPage("funding");

      const text = document.body.textContent ?? "";
      expect(text).toContain("Opens Dec 1, 2026");
      expect(text).toContain("Closes Jan 15, 2027 (deadline time per NOFO)");
      expect(text).toContain("Closes March 4, 2027 at 17:00 (America/Los_Angeles)");
      expect(text).toContain("Decision due February 19, 2027 at 18:00 (America/Los_Angeles)");
      expect(text).toContain("Updated December 24, 2026 at 17:10 (America/Los_Angeles)");
      expect(text).not.toMatch(/11:59|12:00:00/);
    });

    it("does not claim a cycle has no funding opportunities when the opportunity read failed", async () => {
      fundingOpportunitiesProgramOrderMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table funding_opportunities" },
      });

      await renderPage("funding");

      expect(screen.queryByText("No linked funding opportunities")).not.toBeInTheDocument();
      expect(screen.getByText("Funding opportunities unavailable")).toBeInTheDocument();
      // A dollar total is the most quotable number on the page; $0 from a failed
      // read would read as a finding about the cycle.
      expect(screen.queryByText("$0")).not.toBeInTheDocument();

      // The plan lane is untouched, so it still states its real emptiness.
      cleanup();
      await renderPage("linked");
      expect(screen.getByText("No linked plans")).toBeInTheDocument();
    });

    describe("likely dollars", () => {
      const PROGRAM_ID = "73000000-0000-4000-8000-000000000001";
      const pursuedCall = {
        id: "call-1",
        workspace_id: "workspace-1",
        program_id: PROGRAM_ID,
        project_id: null,
        title: "Pursued call",
        opportunity_status: "open",
        decision_state: "pursue",
        has_source_backed_issuance: false,
        agency_name: null,
        owner_label: null,
        cadence_label: null,
        expected_award_amount: 1000000,
        opens_at: null,
        closes_at: null,
        decision_due_at: null,
        summary: null,
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T21:10:00.000Z",
        programs: null,
        projects: null,
      };
      const likelyDollars = () => screen.getByText("Likely dollars").parentElement as HTMLElement;

      beforeEach(() => {
        fundingOpportunitiesProgramOrderMock.mockResolvedValue({ data: [pursuedCall], error: null });
      });

      it("counts a pursued call with no award", async () => {
        await renderPage("funding");
        expect(likelyDollars()).toHaveTextContent("$1,000,000");
        expect(likelyDollars()).toHaveTextContent("For pursued calls with no award yet.");
        // Only awards in this workspace that name a pursued call are read.
        expect(fundingAwardsSelectMock).toHaveBeenCalledWith("funding_opportunity_id", { count: "exact" });
        expect(fundingAwardLinksEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
        expect(fundingAwardLinksInMock).toHaveBeenCalledWith("funding_opportunity_id", ["call-1"]);
      });

      it("leaves out a pursued call once an award is recorded for it, as the project page does", async () => {
        fundingAwardLinksInMock.mockResolvedValue({ data: [{ funding_opportunity_id: "call-1" }], error: null, count: 1 });
        await renderPage("funding");
        expect(likelyDollars()).toHaveTextContent("$0");
        expect(likelyDollars()).not.toHaveTextContent("$1,000,000");
      });

      it("shows no figure when the award read fails or comes back cut short", async () => {
        fundingAwardLinksInMock.mockResolvedValue({ data: null, error: { message: "permission denied for table funding_awards" }, count: null });
        await renderPage("funding");
        expect(likelyDollars()).toHaveTextContent("Unknown. The awards recorded for these calls could not be read.");
        expect(likelyDollars()).not.toHaveTextContent("$");
        expect(screen.getByText(/awards recorded for these calls: permission denied/)).toBeInTheDocument();

        cleanup();
        fundingAwardLinksInMock.mockResolvedValue({ data: [], error: null, count: 3 });
        await renderPage("funding");
        expect(likelyDollars()).toHaveTextContent("Unknown. The awards recorded for these calls could not be read.");
        expect(likelyDollars()).not.toHaveTextContent("$");
      });
    });

    it("withholds the readiness verdict rather than reporting gaps that came from a failed read", async () => {
      programLinksEqMock.mockResolvedValue({
        data: null,
        error: { message: "relation program_links does not exist" },
      });
      // The project list reads the same table, so it fails too.
      readProgramProjectRowsMock.mockResolvedValue({
        data: null,
        error: { message: "relation program_links does not exist" },
      });

      // The readiness verdict lives on the "overview" tab.
      await renderPage("overview");
      expect(screen.getByText("Readiness assessment unavailable")).toBeInTheDocument();

      // The empty states that a lost link set would falsely produce live on the
      // "linked" tab, so that is where their absence has to be checked.
      cleanup();
      await renderPage("linked");
      expect(screen.queryByText("No linked plans")).not.toBeInTheDocument();
      expect(screen.queryByText("No engagement evidence linked")).not.toBeInTheDocument();
      expect(screen.queryByText("No linked projects")).not.toBeInTheDocument();
    });

    /**
     * The 404-on-a-failed-read face of the same defect. `notFound()` tells the
     * planner this program does not exist; a broken query is not evidence of that.
     */
    it("does not 404 when the program itself could not be READ — it raises instead", async () => {
      programMaybeSingleMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table programs" },
      });

      await expect(renderPage()).rejects.toThrow(
        /Could not read this program: permission denied for table programs/
      );
      expect(notFoundMock).not.toHaveBeenCalled();
    });

    it("still 404s when the program genuinely is not there", async () => {
      programMaybeSingleMock.mockResolvedValue({ data: null, error: null });

      await expect(renderPage()).rejects.toThrow("notFound");
      expect(notFoundMock).toHaveBeenCalled();
    });

    /**
     * The second-order face, one level below the section gate. The supporting-
     * models gate does not cover the models' OWN link sets, so when only that
     * read fails the models still render — with "0 runs", "0 reports" and a
     * "Missing basis: …" verdict computed from records the page never saw.
     */
    const SUPPORTING_MODEL = {
      id: "model-1",
      project_id: "project-1",
      scenario_set_id: null,
      title: "Cycle screening model",
      model_family: "sketch_abm",
      status: "active",
      config_version: "v2",
      owner_label: "Modeling desk",
      summary: "Screening-grade model behind the cycle.",
      last_validated_at: null,
      last_run_recorded_at: null,
      updated_at: "2026-03-28T19:00:00.000Z",
    };

    it("does not report a model's readiness or run counts when the model's link set could not be read", async () => {
      modelsProjectOrderMock.mockResolvedValue({ data: [SUPPORTING_MODEL], error: null });
      supportingModelLinksInMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table model_links" },
      });

      await renderPage("linked");

      // The model record itself read fine, so it is still shown.
      expect(screen.getByText("Cycle screening model")).toBeInTheDocument();

      expect(screen.queryByText("0 runs")).not.toBeInTheDocument();
      expect(screen.queryByText("0 reports")).not.toBeInTheDocument();
      expect(screen.queryByText(/^Missing basis:/)).not.toBeInTheDocument();
      expect(screen.getByText(/linkage counts unavailable/)).toBeInTheDocument();
      expect(screen.getByText(/No readiness verdict is shown for this model/)).toBeInTheDocument();
    });

    /** The control: readable link set, counts and verdict return. */
    it("still reports model run counts when the model's link set reads cleanly", async () => {
      modelsProjectOrderMock.mockResolvedValue({ data: [SUPPORTING_MODEL], error: null });
      supportingModelLinksInMock.mockResolvedValue({ data: [], error: null });

      await renderPage("linked");

      expect(screen.getByText("Cycle screening model")).toBeInTheDocument();
      expect(screen.getByText("0 runs")).toBeInTheDocument();
      expect(screen.queryByText(/linkage counts unavailable/)).not.toBeInTheDocument();
      expect(screen.queryByText(/No readiness verdict is shown for this model/)).not.toBeInTheDocument();
    });
  });

  it("lists the program's projects with a file and a way to change them", async () => {
    readProgramProjectRowsMock.mockResolvedValue({
      data: buildProgramProjectRows({
        projectIds: ["project-1"],
        projects: [
          {
            id: "project-1", name: "Downtown Mobility Plan", status: "active", delivery_phase: "analysis",
            estimated_cost_amount: null, estimated_cost_currency: null, estimated_cost_basis_year: null,
          },
        ],
        planLinks: [],
      }),
      error: null,
    });

    await renderPage("linked");

    const table = screen.getByRole("table", { name: "Projects in this program" });
    expect(within(table).getByRole("link", { name: "Downtown Mobility Plan" })).toHaveAttribute("href", "/projects/project-1");
    expect(within(table).getByText("Not recorded")).toBeInTheDocument();
    expect(within(table).getByText("Not found in a plan here")).toBeInTheDocument();
    const program = "/programs/73000000-0000-4000-8000-000000000001";
    expect(screen.getByRole("link", { name: "Download CSV" })).toHaveAttribute("href", `/api${program}/projects.csv`);
    expect(screen.getByRole("link", { name: "Add or remove projects" })).toHaveAttribute(
      "href",
      `${program}?tab=edit#program-projects`
    );
  });

  it("offers no file and claims no empty list when the project list could not be read", async () => {
    readProgramProjectRowsMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });

    await renderPage("linked");

    expect(screen.getByText("Project list unavailable")).toBeInTheDocument();
    expect(screen.getByText(/the project list: statement timeout/)).toBeInTheDocument();
    expect(screen.queryByText("No linked projects")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download CSV" })).not.toBeInTheDocument();
  });

  it.each([
    ["a viewer", { data: { role: "viewer" }, error: null }],
    ["a person whose role could not be read", { data: null, error: { message: "statement timeout" } }],
  ])("hides the edit tab, the add link and the opportunity form from %s", async (_name, membership) => {
    membershipMaybeSingleMock.mockResolvedValue(membership);

    await renderPage("funding");
    expect(screen.getByText("No linked funding opportunities")).toBeInTheDocument();
    expect(screen.queryByTestId("funding-opportunity-creator")).not.toBeInTheDocument();
    expect(screen.queryByText(/Add the first open or upcoming opportunity/)).not.toBeInTheDocument();

    cleanup();
    await renderPage("linked");
    expect(screen.getByText("No linked projects")).toBeInTheDocument();
    expect(screen.queryByText("Add or remove projects")).not.toBeInTheDocument();
    expect(screen.queryByText("Edit program")).not.toBeInTheDocument();
    expect(screen.queryAllByText(/your role in this workspace: statement timeout/)).toHaveLength(membership.error ? 1 : 0);

    // A saved link to the tab opens the overview instead.
    cleanup();
    await renderPage("edit");
    expect(screen.queryByTestId("program-detail-controls")).not.toBeInTheDocument();
  });

  it("offers every project in the workspace past the 1,000-row cap", async () => {
    projectsOrderMock.mockResolvedValue({
      data: Array.from({ length: 1234 }, (_, index) => ({ id: `project-${index}`, name: `Project ${index}` })),
      error: null,
    });

    await renderPage("edit");

    expect(screen.getByText("1234 project choices")).toBeInTheDocument();
    expect(screen.getByTestId("program-detail-controls")).toHaveAttribute("data-links-unreadable", "false");
  });

  it("tells the edit form when the workspace calendar could not be read", async () => {
    await renderPage("edit");
    expect(screen.getByTestId("program-detail-controls")).toHaveAttribute("data-calendar", '{"timeZone":"UTC","source":"utc_fallback"}');
    cleanup();
    workspaceCalendarMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });
    await renderPage("edit");
    expect(screen.getByTestId("program-detail-controls")).toHaveAttribute("data-calendar", "null");
  });

  it("offers every plan, report and campaign past the 1,000-row cap", async () => {
    const choices = (count: number) => ({
      data: Array.from({ length: count }, (_, index) => ({ id: `choice-${index}`, title: `Choice ${index}` })),
      error: null,
    });
    plansWorkspaceOrderMock.mockResolvedValue(choices(1001));
    reportsWorkspaceOrderMock.mockResolvedValue(choices(1234));
    campaignsWorkspaceOrderMock.mockResolvedValue(choices(1002));

    await renderPage("edit");

    expect(screen.getByTestId("program-detail-controls")).toHaveAttribute("data-choices", "1001,1234,1002");
  });

  it("tells the edit form when the program's links could not be read", async () => {
    programLinksEqMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });

    await renderPage("edit");

    expect(screen.getByTestId("program-detail-controls")).toHaveAttribute("data-links-unreadable", "true");
  });

  /**
   * The measure fund lives on a child route, so this link on the default tab is
   * its door from the program. Rendered rather than read from source, so a
   * link that exists in the file but never reaches the screen fails here.
   */
  describe("the way into the measure fund", () => {
    it("offers the measure fund on a local measure's overview", async () => {
      const { data } = await programMaybeSingleMock();
      programMaybeSingleMock.mockResolvedValue({
        data: { ...data, title: "Measure A", program_type: "local_measure" },
        error: null,
      });

      await renderPage("overview");

      expect(screen.getByRole("link", { name: /Measure fund/ })).toHaveAttribute(
        "href",
        "/programs/73000000-0000-4000-8000-000000000001/measure"
      );
    });

    it("does not offer a measure fund on an RTIP", async () => {
      // An RTIP that already has a work program, so the control below has a door to find.
      workProgramRecordLimitMocks.program_work_program_revisions.mockResolvedValue({
        data: [{ id: "revision-1" }],
        error: null,
      });

      await renderPage("overview");

      expect(screen.queryByRole("link", { name: /Measure fund/ })).not.toBeInTheDocument();
      // The control: the overview's other doors did render.
      expect(screen.getByRole("link", { name: /Work program/ })).toBeInTheDocument();
    });
  });

  /**
   * THE WAY INTO THE WORK PROGRAM.
   *
   * Offered on an Overall Work Program, and on any other program that already
   * holds work program records, so a work program started before the type
   * existed stays reachable. Hidden on other programs without one.
   */
  describe("the way into the work program", () => {
    async function asType(programType: string) {
      const { data } = await programMaybeSingleMock();
      programMaybeSingleMock.mockResolvedValue({ data: { ...data, program_type: programType }, error: null });
    }

    function workProgramLinks() {
      return [
        screen.queryByRole("link", { name: /Work program/ }),
        screen.queryByRole("link", { name: "Administer a reporting period" }),
      ];
    }

    it("offers it on an Overall Work Program without reading for records", async () => {
      await asType("owp_upwp");

      await renderPage("overview");

      const [prepare, report] = workProgramLinks();
      expect(prepare).toHaveAttribute("href", "/programs/73000000-0000-4000-8000-000000000001/work-program");
      expect(report).toHaveAttribute("href", "/programs/73000000-0000-4000-8000-000000000001/work-program#actual-work");
      expect(screen.getByText("Overall Work Program (OWP/UPWP)")).toBeInTheDocument();
      expect(workProgramRecordSelectMock).not.toHaveBeenCalled();
    });

    it("hides it on an RTIP with no work program records", async () => {
      await renderPage("overview");

      expect(workProgramLinks()).toEqual([null, null]);
      expect(screen.queryByText("Some program records unavailable")).not.toBeInTheDocument();
      // One row is enough to know, from each of the three tables, for this program.
      for (const table of Object.keys(workProgramRecordLimitMocks) as WorkProgramRecordTable[]) {
        expect(workProgramRecordSelectMock).toHaveBeenCalledWith(table, "id");
        expect(workProgramRecordEqMock).toHaveBeenCalledWith(table, "program_id", "73000000-0000-4000-8000-000000000001");
        expect(workProgramRecordLimitMocks[table]).toHaveBeenCalledWith(1);
      }
    });

    it.each(Object.keys(workProgramRecordLimitMocks) as WorkProgramRecordTable[])(
      "offers it on an RTIP that already has a record in %s",
      async (table) => {
        workProgramRecordLimitMocks[table].mockResolvedValue({ data: [{ id: "record-1" }], error: null });

        await renderPage("overview");

        const [prepare, report] = workProgramLinks();
        expect(prepare).toHaveAttribute("href", "/programs/73000000-0000-4000-8000-000000000001/work-program");
        expect(report).toBeInTheDocument();
      },
    );

    it("offers it, and says so, when a record read fails", async () => {
      workProgramRecordLimitMocks.program_work_program_sources.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table program_work_program_sources" },
      });

      await renderPage("overview");

      expect(workProgramLinks()[0]).toBeInTheDocument();
      expect(screen.getByText("Some program records unavailable")).toBeInTheDocument();
      expect(screen.getByText(/work program sources: permission denied/)).toBeInTheDocument();
    });
  });
});
