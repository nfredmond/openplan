import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
  }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { ReportCreator } from "@/components/reports/report-creator";

/**
 * These tests now drive a guided flow: the form is behind a "New report"
 * button, so every case opens the sheet first, and the two cases that submit
 * walk to the last step.
 *
 * WHAT THEY CANNOT PROVE, because jsdom applies no stylesheet and has no box
 * model: that the sheet is visible, full-height on a phone, centred on a
 * desktop, that the footer stays on screen, that focus moved into it, or that
 * the page behind is inert. `src/test/guided-flow-jsdom-dialog-shim.ts` supplies
 * `showModal` so the component mounts at all — it models nothing else. Those
 * are browser measurements.
 */
function openFlow() {
  fireEvent.click(screen.getByRole("button", { name: /^new report$/i }));
}

function goToStep(n: number) {
  for (let i = 1; i < n; i += 1) {
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));
  }
}

describe("ReportCreator", () => {
  beforeEach(() => {
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows a missing project once and clears the message on selection", () => {
    render(<ReportCreator projects={[{ id: "one", workspace_id: "w", name: "Main Street" }]} runs={[]} />);
    openFlow();
    const project = screen.getByLabelText("Project");
    fireEvent.change(project, { target: { value: "" } });
    goToStep(2);
    const problem = "Pick the project this report is about.";
    expect(screen.getByText(problem)).toBeInTheDocument();
    expect(project).toHaveAccessibleDescription(problem);
    fireEvent.change(project, { target: { value: "one" } });
    expect(screen.queryByText(problem)).toBeNull();
  });

  it("preselects the project carried in planning context", () => {
    render(
      <ReportCreator
        projects={[
          { id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" },
          { id: "project-2", workspace_id: "workspace-1", name: "Transit Access Plan" },
        ]}
        runs={[]}
        initialProjectId="project-2"
      />
    );

    openFlow();
    expect(screen.getByLabelText("Project")).toHaveValue("project-2");
  });

  it("shows the full selected project name and changes it with the selection", () => {
    const first = "Highway 20 crossing improvements near the library and community center";
    const second = "Highway 20 crossing improvements near the library and medical offices";
    render(
      <ReportCreator
        projects={[
          { id: "project-1", workspace_id: "workspace-1", name: first },
          { id: "project-2", workspace_id: "workspace-1", name: second },
        ]}
        runs={[]}
      />
    );
    openFlow();
    const field = screen.getByLabelText("Project");
    expect(field).toHaveAccessibleDescription(`This report and its history stay with ${first}.`);
    fireEvent.change(field, { target: { value: "project-2" } });
    expect(field).toHaveAccessibleDescription(`This report and its history stay with ${second}.`);
    expect(document.getElementById("report-creator-selected-project")).toHaveClass("[overflow-wrap:anywhere]");
  });

  it("stops an over-long title on its own step and keeps it", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ReportCreator projects={[{ id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" }]} runs={[]} />
    );
    openFlow();
    goToStep(2);
    const typed = "t".repeat(204);
    fireEvent.change(screen.getByLabelText("Title (optional)"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));

    expect(await screen.findAllByText("Title: use 160 characters or fewer. It has 204 now.")).toHaveLength(1);
    expect(screen.getByLabelText("Title (optional)")).toHaveAccessibleDescription("Title: use 160 characters or fewer. It has 204 now.");
    expect(screen.getByLabelText("Title (optional)")).toHaveValue(typed);
    expect(screen.queryByRole("button", { name: /create report/i })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not trust an initial project outside the available workspace list", () => {
    render(
      <ReportCreator
        projects={[
          { id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" },
          { id: "project-2", workspace_id: "workspace-1", name: "Transit Access Plan" },
        ]}
        runs={[]}
        initialProjectId="cross-workspace-project"
      />
    );

    openFlow();
    expect(screen.getByLabelText("Project")).toHaveValue("project-1");
  });

  it("surfaces existing stale report guidance for the selected project", () => {
    render(
      <ReportCreator
        projects={[
          { id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" },
          { id: "project-2", workspace_id: "workspace-1", name: "Transit Access Plan" },
        ]}
        runs={[]}
        reportGuidanceByProject={{
          "project-1": {
            reportCount: 2,
            refreshRecommendedCount: 1,
            noPacketCount: 1,
            comparisonBackedCount: 1,
            currentPacketCount: 0,
            unassessedPacketCount: 0,
            unavailablePacketCount: 0,
            recommendedReportId: "report-1",
            recommendedReportTitle: "Downtown Safety Packet",
          },
        }}
      />
    );

    openFlow();

    expect(screen.getByText(/This project already has 2 report records\./i)).toBeInTheDocument();
    expect(screen.getByText(/1 packet needs a refresh\. 1 report has no packet\. 1 report includes a comparison\./i)).toBeInTheDocument();
    expect(screen.getByText(/Review Downtown Safety Packet before creating another packet/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open existing report/i })).toHaveAttribute(
      "href",
      "/reports/report-1"
    );
  });

  it("keeps comparison evidence alongside missing and outdated packets", () => {
    render(
      <ReportCreator
        projects={[{ id: "project-1", workspace_id: "workspace-1", name: "Tribal transit plan" }]}
        runs={[]}
        reportGuidanceByProject={{
          "project-1": {
            reportCount: 6,
            refreshRecommendedCount: 2,
            noPacketCount: 2,
            comparisonBackedCount: 2,
            currentPacketCount: 0,
            unassessedPacketCount: 2,
            unavailablePacketCount: 0,
            recommendedReportId: "report-1",
            recommendedReportTitle: "Service options",
          },
        }}
      />
    );
    openFlow();
    expect(screen.getByText(/2 packets need a refresh\. 2 reports have no packet\. 2 reports include a comparison\. Evidence remains unassessed for 2 reports\./)).toBeInTheDocument();
  });

  it.each([
    { unavailable: 1, unassessed: 0, text: "Evidence is unavailable for 1 report." },
    { unavailable: 0, unassessed: 1, text: "Evidence remains unassessed for 1 report." },
  ])("withholds a current finding when $text", ({ unavailable, unassessed, text }) => {
    render(
      <ReportCreator
        projects={[{ id: "project-1", workspace_id: "workspace-1", name: "Transit Access Plan" }]}
        runs={[]}
        reportGuidanceByProject={{
          "project-1": {
            reportCount: 1,
            refreshRecommendedCount: 0,
            noPacketCount: 0,
            comparisonBackedCount: 0,
            currentPacketCount: 0,
            unavailablePacketCount: unavailable,
            unassessedPacketCount: unassessed,
            recommendedReportId: "report-1",
            recommendedReportTitle: "Transit Access Packet",
          },
        }}
      />
    );
    openFlow();
    expect(screen.getByText(/Review Transit Access Packet/)).toHaveTextContent(text);
    expect(screen.queryByText(/\bcurrent\b|has no packet/i)).toBeNull();
  });

  it("acknowledges a packet the registry checked as current", () => {
    render(
      <ReportCreator
        projects={[{ id: "project-2", workspace_id: "workspace-1", name: "Transit Access Plan" }]}
        runs={[]}
        reportGuidanceByProject={{
          "project-2": {
            reportCount: 1,
            refreshRecommendedCount: 0,
            noPacketCount: 0,
            comparisonBackedCount: 0,
            currentPacketCount: 1,
            unassessedPacketCount: 0,
            unavailablePacketCount: 0,
            recommendedReportId: "report-2",
            recommendedReportTitle: "Transit Access Packet",
          },
        }}
      />
    );

    openFlow();

    expect(screen.getByText(/This project already has 1 report record\./i)).toBeInTheDocument();
    expect(screen.getByText(/1 packet is current\./i)).toBeInTheDocument();
  });

  it("defaults to the project's latest county run with structured claim evidence and submits it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ reportId: "report-123" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ReportCreator
        projects={[{ id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" }]}
        runs={[]}
        modelingCountyRuns={[
          {
            id: "county-run-latest-no-claim",
            workspace_id: "workspace-1",
            project_id: "project-1",
            runName: "Latest raw county run",
            geographyLabel: "Nevada County",
            stage: "manifest-imported",
            updatedAt: "2026-04-24T17:00:00.000Z",
            claimStatus: null,
            statusReason: null,
            validationSummary: null,
            decidedAt: null,
          },
          {
            id: "county-run-screening",
            workspace_id: "workspace-1",
            project_id: "project-1",
            runName: "Nevada County assignment screening",
            geographyLabel: "Nevada County, CA",
            stage: "validated-screening",
            updatedAt: "2026-04-24T16:00:00.000Z",
            claimStatus: "screening_grade",
            statusReason: "Validation evidence exists, but critical APE remains screening-grade.",
            validationSummary: { passed: 4, warned: 1, failed: 0 },
            decidedAt: "2026-04-24T16:10:00.000Z",
          },
        ]}
      />
    );

    openFlow();
    goToStep(3);

    expect(screen.getByLabelText("Modeling evidence")).toHaveValue("county-run-screening");
    expect(screen.getByText(/Validation evidence exists, but critical APE remains screening-grade\./i)).toBeInTheDocument();
    expect(screen.getByText(/Validation: 4 pass \/ 1 warn \/ 0 fail\./i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /create report/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const request = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(request[0]).toBe("/api/reports");
    const body = JSON.parse(String(request[1]?.body)) as { modelingCountyRunId?: string; title?: string };
    expect(body.modelingCountyRunId).toBe("county-run-screening");
    // A blank title submits the promised suggested default, never an empty
    // string the API would 400 on.
    expect(body.title).toBe("Downtown Mobility Plan Project Status");
    expect(pushMock).toHaveBeenCalledWith("/reports/report-123?projectId=project-1");
    expect(refreshMock).toHaveBeenCalled();
  });

  it("lets an operator leave a report unattached to modeling evidence", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ reportId: "report-456" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ReportCreator
        projects={[{ id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" }]}
        runs={[]}
        modelingCountyRuns={[
          {
            id: "county-run-claim-grade",
            workspace_id: "workspace-1",
            project_id: "project-1",
            runName: "Claim-grade assignment run",
            geographyLabel: "Nevada County, CA",
            stage: "validated-screening",
            updatedAt: "2026-04-24T16:00:00.000Z",
            claimStatus: "claim_grade_passed",
            statusReason: "All required public-data validation checks passed.",
            validationSummary: { passed: 5, warned: 0, failed: 0 },
            decidedAt: "2026-04-24T16:10:00.000Z",
          },
        ]}
      />
    );

    openFlow();
    goToStep(3);

    fireEvent.change(screen.getByLabelText("Modeling evidence"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create report/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const request = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request[1]?.body)) as { modelingCountyRunId?: string };
    expect(body).not.toHaveProperty("modelingCountyRunId");
  });

  /**
   * The creator is the reports page's header action now: a button and nothing
   * around it. A report needs a project, so with none to offer there is no
   * button, and the reason has to stand in its place. The two reasons are
   * different facts and may not share a sentence.
   */
  it("says there are no projects, instead of a button, when the workspace has none", () => {
    render(<ReportCreator projects={[]} runs={[]} />);

    expect(screen.queryByRole("button", { name: /^new report$/i })).toBeNull();
    expect(screen.getByText("No projects available")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Create a project/ })).toHaveAttribute("href", "/projects#create-project");
    expect(screen.getByText(/Create a project before opening a report packet/)).toBeInTheDocument();
    expect(screen.queryByText("Projects could not be read")).toBeNull();
  });

  it("does not call a failed project read an empty workspace", () => {
    render(<ReportCreator projects={[]} runs={[]} projectsUnreadable />);

    expect(screen.queryByRole("button", { name: /^new report$/i })).toBeNull();
    expect(screen.getByText("Projects could not be read")).toBeInTheDocument();
    expect(screen.getByText(/That is a failed read, not a workspace without projects/)).toBeInTheDocument();
    expect(screen.queryByText("No projects available")).toBeNull();
  });

  it("renders only its trigger while closed, with no card or heading of its own", () => {
    const { container } = render(
      <ReportCreator projects={[{ id: "project-1", workspace_id: "workspace-1", name: "Downtown Mobility Plan" }]} runs={[]} />
    );

    expect(screen.getByTestId("report-creator-open")).toHaveTextContent("New report");
    expect(container.querySelector("article")).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
