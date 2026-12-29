import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportCreator } from "@/components/reports/report-creator";
import { GuidedComparisonPicker } from "@/components/reports/guided-comparison-picker";
import { REPORT_TYPE_OPTIONS } from "@/lib/reports/catalog";

/**
 * CHANGING THE PROJECT CHANGES THE WORKSPACE, AND EVIDENCE DOES NOT CROSS ONE.
 *
 * FOUND BY MUTATION. When `report-creator.tsx` became a guided flow, the
 * pruning that used to live in a `useEffect` on the derived workspace id moved
 * into the project select's `onChange`. Replacing the county-run re-pick with a
 * blank string changed NOTHING in the existing suite: every case there renders
 * a single project, so the project never moves and the pruning never runs.
 *
 * What that would have shipped: a planner starts a report for a project in one
 * workspace, changes their mind and picks a project in another, and the packet
 * goes out citing a county run and a set of analysis runs belonging to the
 * workspace they left. The server refuses some of that — but a report citing
 * evidence from the wrong agency is exactly the confident-wrong-answer this
 * codebase refuses to ship, and "the API will catch it" is not a defence when
 * the planner has already been shown the wrong run on an approval screen.
 *
 * So this drives the project actually moving. Two projects, two workspaces, and
 * an assertion on both halves: the county-run default follows the workspace,
 * and analysis runs selected for the old one are dropped rather than sent.
 *
 * WHAT IT CANNOT PROVE: anything visual. jsdom applies no stylesheet and has no
 * box model — that the sheet is on screen, full-height on a phone, that focus
 * moved, or that the page behind is inert are browser measurements, not
 * assertions here.
 */

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const WS_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WS_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const PROJECTS = [
  { id: "project-a", workspace_id: WS_A, name: "Riverside Corridor" },
  { id: "project-b", workspace_id: WS_B, name: "Hilltown Safety Plan" },
];

const RUNS = [
  { id: "run-a", workspace_id: WS_A, project_id: "project-a", title: "Riverside base year", created_at: "2026-04-01T00:00:00.000Z" },
  { id: "run-b", workspace_id: WS_B, project_id: "project-b", title: "Hilltown base year", created_at: "2026-04-02T00:00:00.000Z" },
];

const COUNTY_RUNS = [
  {
    id: "county-a",
    workspace_id: WS_A,
    project_id: "project-a",
    runName: "Riverside assignment",
    geographyLabel: "Riverside County, CA",
    stage: "validated-screening",
    updatedAt: "2026-04-01T00:00:00.000Z",
    claimStatus: "screening_grade" as const,
    statusReason: "Screening grade.",
    validationSummary: null,
    decidedAt: "2026-04-01T00:00:00.000Z",
  },
  {
    id: "county-b",
    workspace_id: WS_B,
    project_id: "project-b",
    runName: "Hilltown assignment",
    geographyLabel: "Hilltown County, CA",
    stage: "validated-screening",
    updatedAt: "2026-04-02T00:00:00.000Z",
    claimStatus: "claim_grade_passed" as const,
    statusReason: "All checks passed.",
    validationSummary: null,
    decidedAt: "2026-04-02T00:00:00.000Z",
  },
];

const fetchMock = vi.fn();

function sheet() {
  return within(screen.getByTestId("guided-flow-report-creator"));
}

function open() {
  fireEvent.click(screen.getByRole("button", { name: /^new report$/i }));
}

function next() {
  fireEvent.click(sheet().getByRole("button", { name: /^next$/i }));
}

function back() {
  fireEvent.click(sheet().getByRole("button", { name: /^back$/i }));
}

describe("ReportCreator: moving the project moves the workspace", () => {
  it.each(REPORT_TYPE_OPTIONS)("offers a saved comparison only where $value can use one", async ({ value }) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ options: [
      { id: "saved-snapshot", projectId: "project-a", label: "2045 build comparison" },
    ] }), { status: 200 }));
    render(<ReportCreator projects={PROJECTS} runs={[]} />);
    open(); next();
    fireEvent.change(sheet().getByLabelText("Report type"), { target: { value } });
    next();
    if (value === "analysis_summary") {
      const picker = await sheet().findByLabelText("Saved baseline and build comparison");
      expect(picker).toHaveAttribute("id", "report-creator-guidedSnapshotId");
      expect(picker).toBeEnabled();
      // The planner's own name for it, with no record id.
      expect(sheet().getByRole("option", { name: "2045 build comparison" })).toBeInTheDocument();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("projectId=project-a"), expect.anything()));
    } else {
      expect(sheet().queryByLabelText("Saved baseline and build comparison")).toBeNull();
      expect(sheet().queryByText(/comparison/i)).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("offers no picker without a project and makes no discovery request", () => {
    const { container } = render(<GuidedComparisonPicker projectId={null} value={null} onChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows no empty list when nothing is saved, and keeps a saved choice removable", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ options: [] }), { status: 200 }));
    const onChange = vi.fn();
    const view = render(<GuidedComparisonPicker projectId="project-a" value={null} onChange={onChange} />);
    expect(await screen.findByText("This project has no saved baseline and build comparison to include.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    view.rerender(<GuidedComparisonPicker projectId="project-a" value="gone-snapshot" onChange={onChange} />);
    expect(screen.getByRole("option", { name: "Saved comparison, not in the current list" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("tells two comparisons saved under one name apart", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ options: [
      { id: "11111111-aaaa", projectId: "project-a", label: "Build" }, { id: "22222222-bbbb", projectId: "project-a", label: "Build" },
    ] }), { status: 200 }));
    render(<GuidedComparisonPicker projectId="project-a" value={null} onChange={vi.fn()} />);
    expect(await screen.findByRole("option", { name: "Build (11111111)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Build (22222222)" })).toBeInTheDocument();
  });

  it("discloses that no project exists before offering a report flow", () => {
    render(<ReportCreator projects={[]} runs={[]} />);
    expect(screen.getByText("No projects available")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^new report$/i })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts fresh on project change, aborts the old request and ignores its late result", async () => {
    const pending: Array<{ resolve: (response: Response) => void; signal: AbortSignal }> = [];
    fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise<Response>((resolve) => {
      pending.push({ resolve, signal: init.signal as AbortSignal });
    }));
    const props = { value: null, onChange: vi.fn(), fieldProps: { id: "comparison" } };
    const view = render(<GuidedComparisonPicker {...props} projectId="project-a" />);
    expect(pending).toHaveLength(1);
    view.rerender(<GuidedComparisonPicker {...props} projectId="project-b" />);
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("Reading saved comparisons");
    await act(async () => pending[1].resolve(new Response(JSON.stringify({ options: [
      { id: "snapshot-b", projectId: "project-b", label: "Project B comparison" },
      { id: "foreign", projectId: "project-a", label: "Foreign comparison" },
    ] }))));
    expect(screen.getByRole("option", { name: /Project B comparison/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Foreign comparison/ })).not.toBeInTheDocument();
    await act(async () => pending[0].resolve(new Response(JSON.stringify({ options: [
      { id: "snapshot-a", projectId: "project-a", label: "Late project A comparison" },
    ] }))));
    expect(screen.queryByRole("option", { name: /Late project A/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Project B comparison/ })).toBeInTheDocument();
    view.rerender(<GuidedComparisonPicker {...props} projectId="project-a" />);
    expect(pending[1].signal.aborted).toBe(true);
    expect(pending).toHaveLength(3);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Project B comparison/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Late project A/ })).not.toBeInTheDocument();
  });

  it("clears cached options when the project goes and rediscovers on reentry without accepting a late error", async () => {
    const pending: Array<{ resolve: (response: Response) => void; signal: AbortSignal }> = [];
    fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise<Response>((resolve) => {
      pending.push({ resolve, signal: init.signal as AbortSignal });
    }));
    const props = { value: null, onChange: vi.fn(), fieldProps: { id: "comparison" } };
    const view = render(<GuidedComparisonPicker {...props} projectId="project-a" />);
    await act(async () => pending[0].resolve(new Response(JSON.stringify({ options: [
      { id: "old", projectId: "project-a", label: "Previously loaded comparison" },
    ] }))));
    expect(screen.getByRole("option", { name: /Previously loaded/ })).toBeInTheDocument();
    view.rerender(<GuidedComparisonPicker {...props} projectId={null} />);
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending).toHaveLength(1);
    expect(screen.queryByRole("option", { name: /Previously loaded/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Saved baseline and build comparison")).toBeNull();
    view.rerender(<GuidedComparisonPicker {...props} projectId="project-a" />);
    expect(pending).toHaveLength(2);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Previously loaded/ })).not.toBeInTheDocument();
    view.rerender(<GuidedComparisonPicker {...props} projectId={null} />);
    expect(pending[1].signal.aborted).toBe(true);
    await act(async () => pending[1].resolve(new Response(JSON.stringify({ error: "Late disabled request failure" }), { status: 500 })));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(pending).toHaveLength(2);
  });

  it("prunes an explicit comparison even when moving to another project in the same workspace", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === "POST" ? { reportId: "report-x" }
      : { options: [{ id: "saved-snapshot", projectId: url.includes("project-b") ? "project-b" : "project-a", label: "Saved exact comparison" }] }), { status: init?.method === "POST" ? 201 : 200 }));
    render(<ReportCreator projects={PROJECTS.map((project) => ({ ...project, workspace_id: WS_A }))} runs={[]} />);
    open(); next();
    fireEvent.change(sheet().getByLabelText("Report type"), { target: { value: "analysis_summary" } });
    next();
    await waitFor(() => expect(sheet().getByRole("option", { name: /Saved exact comparison/ })).toBeInTheDocument());
    expect(sheet().getByLabelText("Saved baseline and build comparison")).toHaveValue("");
    fireEvent.change(sheet().getByLabelText("Saved baseline and build comparison"), { target: { value: "saved-snapshot" } });
    back(); back();
    fireEvent.change(sheet().getByLabelText(/^project$/i), { target: { value: "project-b" } });
    next(); next();
    expect(await sheet().findByLabelText("Saved baseline and build comparison")).toHaveValue("");
    fireEvent.click(sheet().getByRole("button", { name: /create report/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => (call as [string, RequestInit])[1]?.method === "POST")).toBe(true));
    const posted = fetchMock.mock.calls.find((call) => (call as [string, RequestInit])[1]?.method === "POST") as [string, RequestInit];
    expect(JSON.parse(String(posted[1].body))).toMatchObject({ projectId: "project-b", reportType: "analysis_summary" });
    expect(JSON.parse(String(posted[1].body)).guidedComparisonSelectionV1).toBeUndefined();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ reportId: "report-x" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("re-picks the county-run default for the workspace the new project belongs to", () => {
    render(<ReportCreator projects={PROJECTS} runs={RUNS} modelingCountyRuns={COUNTY_RUNS} />);
    open();

    // It starts on the first project's workspace.
    next();
    next();
    expect(sheet().getByLabelText("Modeling evidence")).toHaveValue("county-a");

    back();
    back();
    fireEvent.change(sheet().getByLabelText(/^project$/i), { target: { value: "project-b" } });
    next();
    next();

    expect(sheet().getByLabelText("Modeling evidence")).toHaveValue("county-b");
    // And the other workspace's run is not even offered.
    expect(sheet().queryByRole("option", { name: /Riverside assignment/ })).not.toBeInTheDocument();
  });

  it("drops analysis runs chosen for the workspace the planner left", async () => {
    render(<ReportCreator projects={PROJECTS} runs={RUNS} modelingCountyRuns={COUNTY_RUNS} />);
    open();
    next();
    next();

    fireEvent.click(sheet().getByText("Riverside base year"));
    expect(sheet().getByText("1 selected")).toBeInTheDocument();

    back();
    back();
    fireEvent.change(sheet().getByLabelText(/^project$/i), { target: { value: "project-b" } });
    next();
    next();

    expect(sheet().getByText("0 selected")).toBeInTheDocument();
    fireEvent.click(sheet().getByRole("button", { name: /create report/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body)) as {
      projectId: string;
      runIds: string[];
      modelingCountyRunId?: string;
    };
    expect(body.projectId).toBe("project-b");
    expect(body.runIds).toEqual([]);
    expect(body.modelingCountyRunId).toBe("county-b");
  });

  /**
   * TWO PROJECTS IN ONE WORKSPACE. The workspace filter alone listed every
   * project's runs under the chosen project and preselected the workspace's
   * newest county run, so a report for one project saved another project's
   * run as its modeling evidence without anyone choosing it.
   */
  describe("two projects in one workspace", () => {
    const SHARED = PROJECTS.map((project) => ({ ...project, workspace_id: WS_A }));
    const SHARED_RUNS = [
      ...RUNS.map((run) => ({ ...run, workspace_id: WS_A })),
      { id: "run-free", workspace_id: WS_A, project_id: null, title: "Unattached screening", created_at: "2026-04-03T00:00:00.000Z" },
    ];
    // Newest first, as the page reads them: the other project's run leads.
    const SHARED_COUNTY_RUNS = [
      { ...COUNTY_RUNS[1], workspace_id: WS_A },
      { ...COUNTY_RUNS[0], workspace_id: WS_A },
      { ...COUNTY_RUNS[0], id: "county-free", project_id: null, runName: "Unattached assignment" },
    ];

    /** The run list and the county-run select each have a group by this name. */
    function group(name: string, tag: "DIV" | "OPTGROUP") {
      return within(sheet().getAllByRole("group", { name }).find((element) => element.tagName === tag)!);
    }

    function openEvidenceFor(projectId: string) {
      render(<ReportCreator projects={SHARED} runs={SHARED_RUNS} modelingCountyRuns={SHARED_COUNTY_RUNS} initialProjectId={projectId} />);
      open(); next(); next();
    }

    it("lists only the chosen project's runs, with unassigned runs under their own label", () => {
      openEvidenceFor("project-a");
      expect(sheet().getByText("Riverside base year")).toBeInTheDocument();
      expect(sheet().queryByText("Hilltown base year")).not.toBeInTheDocument();
      const unassigned = group("Not assigned to a project", "DIV");
      expect(unassigned.getByText("Unattached screening")).toBeInTheDocument();
      expect(unassigned.queryByText("Riverside base year")).not.toBeInTheDocument();

      expect(sheet().queryByRole("option", { name: /Hilltown assignment/ })).not.toBeInTheDocument();
      expect(group("This project", "OPTGROUP").getByRole("option", { name: /Riverside assignment/ })).toBeInTheDocument();
      expect(group("Not assigned to a project", "OPTGROUP").getByRole("option", { name: /Unattached assignment/ })).toBeInTheDocument();
    });

    it("preselects the chosen project's county run, never the workspace's newest", () => {
      openEvidenceFor("project-a");
      expect(sheet().getByLabelText("Modeling evidence")).toHaveValue("county-a");
    });

    it("preselects no county run for a project that has none, and says it has no runs", async () => {
      render(<ReportCreator projects={SHARED} runs={SHARED_RUNS.slice(0, 1)} modelingCountyRuns={SHARED_COUNTY_RUNS.slice(1)} initialProjectId="project-b" />);
      open(); next(); next();
      expect(sheet().getByLabelText("Modeling evidence")).toHaveValue("");
      expect(sheet().getByText("This project has no analysis runs.")).toBeInTheDocument();
      expect(sheet().queryByText("Riverside base year")).not.toBeInTheDocument();

      fireEvent.click(sheet().getByRole("button", { name: /create report/i }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
      expect(body).toMatchObject({ projectId: "project-b", runIds: [] });
      expect(body).not.toHaveProperty("modelingCountyRunId");
    });

    it("drops the old project's run on a move and keeps an unassigned one", async () => {
      openEvidenceFor("project-a");
      fireEvent.click(sheet().getByText("Riverside base year"));
      fireEvent.click(sheet().getByText("Unattached screening"));
      expect(sheet().getByText("2 selected")).toBeInTheDocument();

      back(); back();
      fireEvent.change(sheet().getByLabelText(/^project$/i), { target: { value: "project-b" } });
      next(); next();
      expect(sheet().getByText("1 selected")).toBeInTheDocument();
      expect(sheet().getByLabelText("Modeling evidence")).toHaveValue("county-b");

      fireEvent.click(sheet().getByRole("button", { name: /create report/i }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
      expect(body).toMatchObject({ projectId: "project-b", runIds: ["run-free"], modelingCountyRunId: "county-b" });
    });

    it("says older runs are left out when a list was read to its limit", () => {
      render(<ReportCreator projects={SHARED} runs={SHARED_RUNS} modelingCountyRuns={SHARED_COUNTY_RUNS} runListLimit={3} countyRunListLimit={3} initialProjectId="project-a" />);
      open(); next(); next();
      expect(sheet().getByText("Only the workspace's newest 3 runs are offered.")).toBeInTheDocument();
      expect(sheet().getByText("Only the workspace's newest 3 county runs are offered.")).toBeInTheDocument();
    });

    it("does not say a project has no runs when the list was full of other projects' runs", () => {
      render(<ReportCreator projects={SHARED} runs={SHARED_RUNS.slice(0, 1)} runListLimit={1} initialProjectId="project-b" />);
      open(); next(); next();
      expect(sheet().getByText("This project has none of the workspace's newest 1 runs.")).toBeInTheDocument();
      expect(sheet().queryByText("This project has no analysis runs.")).not.toBeInTheDocument();
    });
  });
});
