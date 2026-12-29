import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pagingFake } from "./helpers/paging-fake";

const createClientMock = vi.fn();
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

const programsOrderMock = vi.fn();
const programsEqMock = vi.fn(() => ({ order: programsOrderMock }));
const programsSelectMock = vi.fn(() => ({ eq: programsEqMock }));

const projectsOrderMock = vi.fn();
const projectsEqMock = vi.fn(() => ({ order: projectsOrderMock }));
const projectsSelectMock = vi.fn(() => ({ eq: projectsEqMock }));

const fundingOpportunitiesOrderMock = vi.fn();
// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const fundingOpportunitiesPaging = pagingFake(() => fundingOpportunitiesOrderMock(), { serverCap: 1000 });
const fundingOpportunitiesEqMock = vi.fn(() => fundingOpportunitiesPaging.chain);
const fundingOpportunitiesSelectMock = vi.fn(() => ({ eq: fundingOpportunitiesEqMock }));
const workspaceCalendarMock = vi.fn();

// Awards that name a call, paged the same way.
const fundingAwardLinksMock = vi.fn();
const fundingAwardLinksPaging = pagingFake(() => fundingAwardLinksMock(), { serverCap: 1000 });
const fundingAwardLinksEqMock = vi.fn(() => fundingAwardLinksPaging.chain);
const fundingAwardsSelectMock = vi.fn(() => ({ eq: fundingAwardLinksEqMock }));

const workspacePlansOrderMock = vi.fn();
const workspacePlansEqMock = vi.fn(() => ({ order: workspacePlansOrderMock }));
const plansInMock = vi.fn();
const plansSelectMock = vi.fn(() => ({ order: workspacePlansOrderMock, eq: workspacePlansEqMock, in: plansInMock }));

const workspaceReportsOrderMock = vi.fn();
const workspaceReportsEqMock = vi.fn(() => ({ order: workspaceReportsOrderMock }));
const reportsInMock = vi.fn();
const reportsSelectMock = vi.fn(() => ({ order: workspaceReportsOrderMock, eq: workspaceReportsEqMock, in: reportsInMock }));

const projectFundingProfilesEqMock = vi.fn();
const projectFundingProfilesInMock = vi.fn();
const projectFundingProfilesSelectMock = vi.fn(() => ({ eq: projectFundingProfilesEqMock, in: projectFundingProfilesInMock }));

const programLinksInMock = vi.fn();
// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const programLinksPaging = pagingFake(() => programLinksInMock(), { serverCap: 1000 });
const programLinksSelectMock = vi.fn(() => programLinksPaging.chain);

const campaignsInMock = vi.fn();
const campaignsSelectMock = vi.fn(() => ({ in: campaignsInMock }));

const reportArtifactsOrderMock = vi.fn();
const reportArtifactsInMock = vi.fn(() => ({ order: reportArtifactsOrderMock }));
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const workProgramRevisionsEqMock = vi.fn();
const workProgramRevisionsInMock = vi.fn(() => ({ eq: workProgramRevisionsEqMock }));
const workProgramRevisionsSelectMock = vi.fn(() => ({ in: workProgramRevisionsInMock }));

const workProgramWorkflowInMock = vi.fn();
const workProgramWorkflowSelectMock = vi.fn(() => ({ in: workProgramWorkflowInMock }));

const fromMock = vi.fn((table: string) => {
  if (table === "programs") {
    return { select: programsSelectMock };
  }
  if (table === "projects") {
    return { select: projectsSelectMock };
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
  if (table === "project_funding_profiles") {
    return { select: projectFundingProfilesSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "program_work_program_revisions") {
    return { select: workProgramRevisionsSelectMock };
  }
  if (table === "program_work_program_workflow") {
    return { select: workProgramWorkflowSelectMock };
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

vi.mock("@/components/programs/program-creator", () => ({
  ProgramCreator: ({ calendar }: { calendar: unknown }) => <div data-testid="program-creator" data-calendar={JSON.stringify(calendar)} />,
}));

vi.mock("@/components/programs/funding-opportunity-creator", () => ({
  FundingOpportunityCreator: () => <div data-testid="funding-opportunity-creator" />,
}));

import ProgramsPage from "@/app/(app)/programs/page";

async function renderPage(searchParams: { projectId?: string; programType?: string; status?: string } = {}) {
  render(await ProgramsPage({ searchParams: Promise.resolve(searchParams) }));
}

describe("ProgramsPage", () => {
  const emptyCycleTitle = "No programming cycles yet";

  beforeEach(() => {
    // RESET, NOT CLEAR — the difference is the `mockResolvedValueOnce` QUEUE.
    //
    // This setup queues two one-shot values on `reportsInMock` (the linked
    // reports, then an empty second page). `clearAllMocks` wipes call history
    // and leaves that queue in place, so every test APPENDED two more and any
    // test consuming a different number left the queue misaligned for the next
    // one — which then read someone else's leftover empty page and rendered no
    // report at all.
    //
    // A fixed run order made the arithmetic work out. `--sequence.shuffle` does
    // not, and the arithmetic was never the contract. Everything this file needs
    // is configured below, so resetting first is safe and makes each test's
    // queue its own.
    vi.resetAllMocks();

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

    programsOrderMock.mockResolvedValue({
      data: [
        {
          id: "program-1",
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
          projects: {
            id: "project-1",
            name: "Downtown Mobility Plan",
          },
        },
      ],
      error: null,
    });

    programLinksPaging.reset();
    fundingOpportunitiesPaging.reset();
    programLinksInMock.mockResolvedValue({ data: [], error: null });
    projectsOrderMock.mockResolvedValue({ data: [], error: null });
    fundingOpportunitiesOrderMock.mockResolvedValue({ data: [], error: null });
    fundingAwardLinksPaging.reset();
    fundingAwardLinksMock.mockResolvedValue({ data: [], error: null });
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: null, home_country_code: null }, error: null });
    workspacePlansOrderMock.mockResolvedValue({ data: [], error: null });
    workspaceReportsOrderMock.mockResolvedValue({ data: [], error: null });
    workspacePlansEqMock.mockReturnValue({ order: workspacePlansOrderMock });
    workspaceReportsEqMock.mockReturnValue({ order: workspaceReportsOrderMock });
    projectFundingProfilesEqMock.mockResolvedValue({ data: [], error: null });
    plansInMock.mockResolvedValue({ data: [], error: null });
    campaignsInMock.mockResolvedValue({ data: [], error: null });
    projectFundingProfilesInMock.mockResolvedValue({ data: [], error: null });
    workProgramRevisionsEqMock.mockResolvedValue({ data: [], error: null });
    workProgramWorkflowInMock.mockResolvedValue({ data: [], error: null });

    reportsInMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Programming Packet",
          report_type: "board_packet",
          status: "generated",
          generated_at: null,
          latest_artifact_kind: "html",
          updated_at: "2026-03-28T21:10:00.000Z",
        },
      ],
      error: null,
    });

    reportsInMock.mockResolvedValueOnce({ data: [], error: null });

    reportArtifactsOrderMock.mockResolvedValue({
      data: [
        {
          report_id: "report-1",
          generated_at: "2026-03-28T20:00:00.000Z",
        },
      ],
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("keeps artifact-backed linked reports in refresh posture when report generated_at is null", async () => {
    await renderPage();

    expect(screen.getByRole("heading", { name: /^Programming Cycles$/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Programming Packet/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Refresh Programming Packet/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Generate Programming Packet/i)).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole("link")
        .some((link) => link.getAttribute("href") === "/reports/report-1#drift-since-generation")
    ).toBe(true);
  });

  it.each([
    { role: "viewer", writable: false },
    { role: undefined, writable: false },
    { role: "member", writable: true },
  ])("offers the program and funding opportunity forms to a $role: $writable", async ({ role, writable }) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot" },
    });

    await renderPage();

    expect(screen.queryAllByTestId("program-creator")).toHaveLength(writable ? 1 : 0);
    expect(screen.queryAllByTestId("funding-opportunity-creator")).toHaveLength(writable ? 1 : 0);
    expect(screen.queryAllByText("Your role has read-only access.")).toHaveLength(writable ? 0 : 1);
    expect(screen.getByText("Active and upcoming opportunities")).toBeInTheDocument();
  });

  it("counts everything waiting in each queue, not only the five it shows", async () => {
    const row = { workspace_id: "workspace-1", project_id: null, created_at: "2026-03-28T18:00:00.000Z", updated_at: "2026-03-28T21:10:00.000Z" };
    programsOrderMock.mockResolvedValue({
      data: Array.from({ length: 7 }, (_, index) => ({
        ...row, id: `program-${index}`, title: `Cycle ${index}`, program_type: "rtip", status: "draft", cycle_name: "2027", projects: null,
      })),
      error: null,
    });
    fundingOpportunitiesOrderMock.mockResolvedValue({
      data: Array.from({ length: 6 }, (_, index) => ({
        ...row, id: `call-${index}`, program_id: null, title: `Call ${index}`, opportunity_status: "open", decision_state: "monitor",
      })),
      error: null,
    });

    await renderPage();

    const counts = screen.getAllByText("Queued").map((label) => label.parentElement?.textContent);
    expect(counts).toEqual(["Queued7", "Queued6"]);
    expect(screen.getAllByText("Showing the first 5")).toHaveLength(2);
  });

  it("totals every pursued call past the 1,000-row cap and says when amounts are missing", async () => {
    const call = (id: string, amount: number | null, updatedAt = "2026-03-28T21:10:00.000Z") => ({
      id, workspace_id: "workspace-1", program_id: null, project_id: null, title: `Call ${id}`,
      opportunity_status: "open", decision_state: "pursue", expected_award_amount: amount,
      created_at: updatedAt, updated_at: updatedAt,
    });
    fundingOpportunitiesOrderMock.mockResolvedValue({
      data: [
        ...Array.from({ length: 1000 }, (_, index) => call(`new-${index}`, 1000)),
        call("oldest", 5000, "2025-01-01T18:00:00.000Z"),
      ],
      error: null,
    });

    await renderPage();
    expect(screen.getByText("Likely dollars").parentElement).toHaveTextContent("$1,005,000");

    cleanup();
    fundingOpportunitiesPaging.reset();
    fundingOpportunitiesOrderMock.mockResolvedValue({ data: [call("a", null), call("b", null)], error: null });

    await renderPage();
    const total = screen.getByText("Likely dollars").parentElement;
    expect(total).toHaveTextContent("Not recorded");
    expect(total).toHaveTextContent("No amount on 2 pursued calls.");
  });

  // A cycle's own page left out a pursued call with an award notice on file.
  // This list never read the flag, so the same call still counted here.
  it("leaves a pursued call with an award notice out of likely dollars, as a cycle's page does", async () => {
    const call = (id: string, amount: number, noticeOnFile: boolean) => ({
      id, workspace_id: "workspace-1", program_id: null, project_id: null, title: `Call ${id}`,
      opportunity_status: "open", decision_state: "pursue", expected_award_amount: amount,
      has_source_backed_issuance: noticeOnFile,
      created_at: "2026-03-28T21:10:00.000Z", updated_at: "2026-03-28T21:10:00.000Z",
    });
    fundingOpportunitiesOrderMock.mockResolvedValue({
      data: [call("pursued", 200000, false), call("noticed", 300000, true)],
      error: null,
    });

    await renderPage();

    const total = screen.getByText("Likely dollars").parentElement;
    expect(total).toHaveTextContent("$200,000");
    expect(total).toHaveTextContent("For pursued calls with no award yet.");
    // The fake returns whatever it is given, so the column must be asked for.
    const columns = String((fundingOpportunitiesSelectMock.mock.calls as unknown[][])[0][0]).split(/,\s*/);
    expect(columns).toContain("has_source_backed_issuance");
  });

  it("names a program's lead and frequency as the form that records them does", async () => {
    await renderPage();
    expect(screen.getByText("Program lead Planner")).toBeInTheDocument();
    expect(screen.getByText("Program frequency Quarterly")).toBeInTheDocument();
    expect(screen.queryByText(/^(Owner|Cadence|How often) /)).not.toBeInTheDocument();
  });

  it("tells the new-program form when the workspace calendar could not be read", async () => {
    workspaceCalendarMock.mockResolvedValue({ data: null, error: { message: "statement timeout" } });
    await renderPage();
    expect(screen.getByTestId("program-creator")).toHaveAttribute("data-calendar", "null");
  });

  // An opportunity's dates printed on the server's clock with no zone named, so
  // a 5 p.m. Central deadline read "11:00 PM" on a server that keeps UTC.
  it("shows an opportunity's dates on the workspace's clock and names the zone", async () => {
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Chicago", home_country_code: "US" }, error: null });
    fundingOpportunitiesOrderMock.mockResolvedValue({
      data: [
        {
          id: "opportunity-1",
          workspace_id: "workspace-1",
          program_id: null,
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

    await renderPage();

    expect(screen.getByText("Opens February 1, 2027 at 09:00 (America/Chicago)")).toBeInTheDocument();
    expect(screen.getByText("Closes March 4, 2027 at 17:00 (America/Chicago)")).toBeInTheDocument();
    expect(screen.getByText("Decision due February 20, 2027 at 00:30 (America/Chicago)")).toBeInTheDocument();
    expect(screen.getByText("Updated December 1, 2026 at 12:00 (America/Chicago)")).toBeInTheDocument();
  });

  it("counts linked projects when a cycle has no primary project", async () => {
    const { data } = (await programsOrderMock()) as { data: Array<Record<string, unknown>> };
    programsOrderMock.mockResolvedValue({
      data: [
        { ...data[0], project_id: null, projects: null, fiscal_year_end: 2027 },
        { ...data[0], id: "program-2", title: "Second cycle" },
        { ...data[0], id: "program-3", title: "Third cycle" },
      ],
      error: null,
    });
    const link = (program_id: string, linked_id: string) => ({ program_id, link_type: "project_record", linked_id });
    programLinksInMock.mockResolvedValue({
      data: [
        link("program-1", "a"), link("program-1", "b"), link("program-1", "c"),
        // The primary project is also linked by hand here, and is one project.
        link("program-2", "project-1"),
        link("program-3", "d"),
      ],
      error: null,
    });

    await renderPage();

    const chips = (title: string) => {
      const row = screen.getByRole("heading", { level: 3, name: title }).closest(".module-record-row") as HTMLElement;
      return [...row.querySelectorAll(".module-record-meta .module-record-chip")].map((chip) => chip.textContent);
    };
    expect(chips("2027 RTIP")).toEqual(expect.arrayContaining(["Projects 3", "Window FY 2027"]));
    expect(chips("2027 RTIP").join()).not.toContain("No primary project");
    expect(chips("Second cycle")).toContain("Project Downtown Mobility Plan");
    expect(chips("Second cycle").join()).not.toContain("Projects ");
    expect(chips("Third cycle")).toEqual(expect.arrayContaining(["Project Downtown Mobility Plan", "Projects 2"]));
  });

  it("explains when filters hide existing programming cycles", async () => {
    await renderPage({ status: "programmed" });

    expect(screen.getByText("No matching programming cycles")).toBeInTheDocument();
    expect(
      screen.getByText(
        /The workspace has 1 programming cycle, but none match status Programmed/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(emptyCycleTitle)).not.toBeInTheDocument();
  });

  /**
   * A FAILED READ MAY NOT BE RENDERED AS AN ANSWER.
   *
   * "No programming cycles yet" is a claim about this
   * workspace. A Supabase result destructured down to its `data` half gives the
   * same `null` for a failed query as for an empty table, so a broken read made
   * this page tell an agency its programming registry was empty.
   *
   * The first test is the control: without a case where the read SUCCEEDS and
   * there is genuinely nothing, a page that printed the warning unconditionally
   * would pass every other assertion here.
   */
  describe("a failed read may not be rendered as an answer", () => {
    it("still shows the ordinary empty state when the catalog read SUCCEEDS and the workspace is genuinely empty", async () => {
      programsOrderMock.mockResolvedValue({ data: [], error: null });

      await renderPage();

      expect(screen.getByText(emptyCycleTitle)).toBeInTheDocument();
      expect(screen.getByText("No recorded funding opportunities")).toBeInTheDocument();
      expect(screen.queryByText("Some program records unavailable")).not.toBeInTheDocument();
      expect(screen.queryByText("Programming cycles unavailable")).not.toBeInTheDocument();
    });

    it("does not tell an agency its programming registry is empty when the catalog read failed", async () => {
      programsOrderMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table programs" },
      });

      await renderPage();

      expect(screen.queryByText(emptyCycleTitle)).not.toBeInTheDocument();
      expect(screen.getByText("Programming cycles unavailable")).toBeInTheDocument();
      expect(screen.getByText("Some program records unavailable")).toBeInTheDocument();
      expect(
        screen.getByText(/the programming-cycle catalog: permission denied for table programs/)
      ).toBeInTheDocument();
    });

    // The funder published dates only. A planner typed 5 p.m. Pacific on the second one.
    it("prints a published close as a day and an entered one on the workspace clock", async () => {
      workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
      fundingOpportunitiesOrderMock.mockResolvedValue({
        data: [
          { id: "opp-1", workspace_id: "workspace-1", program_id: "program-1", project_id: null, title: "Published notice", opportunity_status: "open", decision_state: "monitor", agency_name: null, owner_label: null, cadence_label: "grants.gov posted: closes Jan 15, 2027; verify the NOFO.", expected_award_amount: null, summary: null, opens_at: "2026-12-01T00:00:00+00:00", closes_at: "2027-01-15T23:59:59+00:00", decision_due_at: null, updated_at: "2026-12-25T01:10:00+00:00", created_at: "2026-12-01T00:00:00+00:00" },
          { id: "opp-2", workspace_id: "workspace-1", program_id: "program-1", project_id: null, title: "Entered deadline", opportunity_status: "open", decision_state: "monitor", agency_name: null, owner_label: null, cadence_label: null, expected_award_amount: null, summary: null, opens_at: null, closes_at: "2027-03-05T01:00:00+00:00", decision_due_at: "2027-02-20T02:00:00+00:00", updated_at: "2026-12-25T01:10:00+00:00", created_at: "2026-12-01T00:00:00+00:00" },
        ],
        error: null,
      });

      await renderPage();

      const text = document.body.textContent ?? "";
      expect(text).toContain("Opens Dec 1, 2026");
      expect(text).toContain("Closes Jan 15, 2027 (deadline time per NOFO)");
      expect(text).toContain("Closes March 4, 2027 at 17:00 (America/Los_Angeles)");
      expect(text).toContain("Decision due February 19, 2027 at 18:00 (America/Los_Angeles)");
      expect(text).toContain("Updated December 24, 2026 at 17:10 (America/Los_Angeles)");
      expect(text).not.toMatch(/11:59|12:00:00/);
    });

    it("does not claim no opportunities are logged when the opportunity read failed, and leaves the program catalog alone", async () => {
      fundingOpportunitiesOrderMock.mockResolvedValue({
        data: null,
        error: { message: "relation funding_opportunities does not exist" },
      });

      await renderPage();

      expect(screen.queryByText("No recorded funding opportunities")).not.toBeInTheDocument();
      expect(screen.getByText("Funding opportunities unavailable")).toBeInTheDocument();

      // The program catalog read succeeded, so it still renders its real rows.
      expect(screen.getAllByText(/2027 RTIP/i).length).toBeGreaterThan(0);
      expect(screen.queryByText("Programming cycles unavailable")).not.toBeInTheDocument();
    });
  });

  describe("likely dollars", () => {
    const PROGRAM_ID = "program-1";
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
      fundingOpportunitiesOrderMock.mockResolvedValue({ data: [pursuedCall], error: null });
    });

    it("counts a pursued call with no award", async () => {
      await renderPage();
      expect(likelyDollars()).toHaveTextContent("$1,000,000");
      expect(likelyDollars()).toHaveTextContent("For pursued calls with no award yet.");
      // Only this workspace's awards are read.
      expect(fundingAwardLinksEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
    });

    it("leaves out a pursued call once an award is recorded for it, as the project page does", async () => {
      fundingAwardLinksMock.mockResolvedValue({ data: [{ funding_opportunity_id: "call-1" }], error: null });
      await renderPage();
      expect(likelyDollars()).toHaveTextContent("$0");
      expect(likelyDollars()).not.toHaveTextContent("$1,000,000");
    });

    it("shows no figure when the award read fails or comes back cut short", async () => {
      fundingAwardLinksMock.mockResolvedValue({ data: null, error: { message: "permission denied for table funding_awards" } });
      await renderPage();
      expect(likelyDollars()).toHaveTextContent("Unavailable while awards cannot be read.");
      expect(likelyDollars()).not.toHaveTextContent("$");
      expect(screen.getByText(/awards recorded for funding calls: permission denied/)).toBeInTheDocument();
      expect(screen.getByText("Open now").parentElement).toHaveTextContent("Unavailable while awards cannot be read.");
    });

    it("counts as open only a call marked open with no award, as Grants does", async () => {
      const call = (id: string, over: object = {}) => ({ ...pursuedCall, id, title: id, ...over });
      fundingOpportunitiesOrderMock.mockResolvedValue({
        data: [
          call("call-open"),
          call("call-linked"),
          call("call-noticed", { has_source_backed_issuance: true }),
          call("call-decided-awarded", { decision_state: "awarded" }),
          call("call-upcoming", { opportunity_status: "upcoming" }),
          call("call-upcoming-linked", { opportunity_status: "upcoming" }),
        ],
        error: null,
      });
      fundingAwardLinksMock.mockResolvedValue({
        data: [{ funding_opportunity_id: "call-linked" }, { funding_opportunity_id: "call-upcoming-linked" }],
        error: null,
      });
      await renderPage();
      const figures = within(document.querySelector<HTMLElement>('dl[aria-label="Funding call figures"]')!);
      expect(figures.getByText("Open now").parentElement).toHaveTextContent(/^Open now1$/);
      expect(figures.getByText("Upcoming").parentElement).toHaveTextContent(/^Upcoming1$/);
    });
  });

  /**
   * THE WAY IN TO A WORK PROGRAM AND A MEASURE FUND.
   *
   * Both live on child routes of a program (`/work-program`, `/measure`), and
   * before this section the only door to either was a chip on the program's
   * own page. This section lists them by name on Programming Cycles, and the
   * command palette's "Work programs (OWP/UPWP)" row lands on it.
   */
  describe("work programs and measure funds", () => {
    const BASE_PROGRAM = {
      workspace_id: "workspace-1",
      project_id: null,
      status: "draft",
      funding_classification: "formula",
      sponsor_agency: "Regional agency",
      owner_label: null,
      cadence_label: null,
      fiscal_year_start: 2026,
      fiscal_year_end: 2027,
      nomination_due_at: null,
      adoption_target_at: null,
      summary: null,
      created_at: "2026-03-28T18:00:00.000Z",
      updated_at: "2026-03-28T21:10:00.000Z",
      projects: null,
    };

    function withPrograms() {
      programsOrderMock.mockResolvedValue({
        data: [
          { ...BASE_PROGRAM, id: "program-owp", title: "FY 2026-27 work program", program_type: "other", cycle_name: "FY 2026-27" },
          { ...BASE_PROGRAM, id: "program-rtip", title: "2027 RTIP", program_type: "rtip", cycle_name: "2027 RTIP" },
          { ...BASE_PROGRAM, id: "program-measure", title: "Measure A", program_type: "local_measure", cycle_name: "FY 2026-27" },
        ],
        error: null,
      });
      workProgramRevisionsEqMock.mockResolvedValue({ data: [{ program_id: "program-owp" }], error: null });
    }

    function doorList() {
      return within(screen.getByRole("list", { name: "Work programs and measure funds" }));
    }

    it("links each saved work program and each measure fund by name, and nothing else", async () => {
      withPrograms();

      await renderPage();

      const doors = doorList();
      expect(doors.getByRole("link", { name: "FY 2026-27 work program" })).toHaveAttribute(
        "href",
        "/programs/program-owp/work-program"
      );
      expect(doors.getByRole("link", { name: "Measure A" })).toHaveAttribute("href", "/programs/program-measure/measure");
      // An RTIP with no saved work program is not offered as one.
      expect(doors.queryByRole("link", { name: "2027 RTIP" })).not.toBeInTheDocument();
      expect(doors.getByText("Not adopted yet")).toBeInTheDocument();

      // The palette row lands on this section by its id.
      expect(document.getElementById("work-programs")).not.toBeNull();

      // One row per work program: only revision 1, by program, from this page's programs.
      expect(workProgramRevisionsSelectMock).toHaveBeenCalledWith("program_id");
      expect(workProgramRevisionsInMock).toHaveBeenCalledWith("program_id", ["program-owp", "program-rtip", "program-measure"]);
      expect(workProgramRevisionsEqMock).toHaveBeenCalledWith("revision", 1);
      expect(workProgramWorkflowSelectMock).toHaveBeenCalledWith("program_id, effective_revision_id");
    });

    it("lists an Overall Work Program before its first version is saved", async () => {
      programsOrderMock.mockResolvedValue({
        data: [
          { ...BASE_PROGRAM, id: "program-new-owp", title: "FY 2027-28 OWP", program_type: "owp_upwp", cycle_name: "FY 2027-28" },
          { ...BASE_PROGRAM, id: "program-rtip", title: "2027 RTIP", program_type: "rtip", cycle_name: "2027 RTIP" },
        ],
        error: null,
      });

      await renderPage();

      expect(doorList().getByRole("link", { name: "FY 2027-28 OWP" })).toHaveAttribute(
        "href",
        "/programs/program-new-owp/work-program"
      );
      expect(doorList().getByText("Not adopted yet")).toBeInTheDocument();
      expect(doorList().queryByRole("link", { name: "2027 RTIP" })).not.toBeInTheDocument();
      expect(screen.queryByText(/None yet\./)).not.toBeInTheDocument();
    });

    it("says a work program is adopted only when an adopted version is recorded", async () => {
      withPrograms();
      workProgramWorkflowInMock.mockResolvedValue({
        data: [{ program_id: "program-owp", effective_revision_id: "revision-3" }],
        error: null,
      });

      await renderPage();

      expect(doorList().getByText("Adopted")).toBeInTheDocument();
      expect(doorList().queryByText("Not adopted yet")).not.toBeInTheDocument();
    });

    it("lists the doors even when filters hide those programs from the list below", async () => {
      withPrograms();

      await renderPage({ programType: "rtip" });

      expect(doorList().getByRole("link", { name: "FY 2026-27 work program" })).toBeInTheDocument();
      expect(doorList().getByRole("link", { name: "Measure A" })).toBeInTheDocument();
    });

    it("says how to start one when there are none", async () => {
      await renderPage();

      expect(
        screen.getByText(/None yet\. To start a work program, add a program with the type Overall Work Program \(OWP\/UPWP\)\./)
      ).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Work programs and measure funds" })).not.toBeInTheDocument();
    });

    it("does not say there are none when the work program read failed", async () => {
      withPrograms();
      workProgramRevisionsEqMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table program_work_program_revisions" },
      });

      await renderPage();

      expect(screen.getByText("Work programs unavailable")).toBeInTheDocument();
      expect(screen.queryByText(/None yet\./)).not.toBeInTheDocument();
      // The measure fund needs no work program read, so it is still offered.
      expect(doorList().getByRole("link", { name: "Measure A" })).toBeInTheDocument();
    });

    it("does not say there are none when the read failed and nothing else is listed", async () => {
      // The default fixture is one RTIP and no measure fund, so the list is empty.
      workProgramRevisionsEqMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table program_work_program_revisions" },
      });

      await renderPage();

      expect(screen.getByText("Work programs unavailable")).toBeInTheDocument();
      expect(screen.queryByText(/None yet\./)).not.toBeInTheDocument();
    });

    it("lists the work program without an adoption claim when the adoption read failed", async () => {
      withPrograms();
      workProgramWorkflowInMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table program_work_program_workflow" },
      });

      await renderPage();

      expect(doorList().getByRole("link", { name: "FY 2026-27 work program" })).toBeInTheDocument();
      expect(doorList().queryByText("Not adopted yet")).not.toBeInTheDocument();
      expect(doorList().queryByText("Adopted")).not.toBeInTheDocument();
      expect(screen.getByText(/work program adoption: permission denied/)).toBeInTheDocument();
    });
  });
});
