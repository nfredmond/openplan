/**
 * Adding several projects to a regional plan from the plan's own page.
 *
 * One request per project to the route a project's own page uses. What has to
 * hold: every ticked project is sent once with the chosen list and period, a
 * project that failed is named and is the only one sent again, a project
 * someone else added first is reported as already there and not sent again, and
 * a list that could not be read, or a workspace with no projects, is never
 * shown as "nothing left to add".
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The requests are real timers, and this machine can be busy: wait longer than the defaults.
vi.setConfig({ testTimeout: 30_000 });
const WAIT = { timeout: 10_000 };

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { RtpAddProjects } from "@/components/rtp/rtp-add-projects";
import { RtpProgrammeLists } from "@/app/(app)/rtp/[rtpCycleId]/_components/rtp-programme-lists";
import { loadRtpAddableProjects } from "@/lib/rtp/addable-projects";

const CYCLE_ID = "77777777-7777-4777-8777-777777777777";
const PLAN = { financial_basis_year: 2026, annual_inflation_rate: null };
const BANDS = [
  { id: "band-near", label: "Near term", startYear: 2027, endYear: 2035 },
  { id: "band-later", label: "Later years", startYear: 2036, endYear: 2050 },
];
// Ten projects the plan does not list yet.
const PROJECTS = Array.from({ length: 10 }, (_, index) => ({
  id: `project-${index + 1}`,
  name: index < 8 ? `Corridor ${index + 1}` : `Trail ${index + 1}`,
  status: "active",
}));

type Sent = { projectId: string; body: Record<string, unknown> };
let sent: Sent[];
/** Status to answer for a project id; 200 when absent. */
let statusFor: Record<string, number>;
let inFlight: number;
let mostInFlight: number;

beforeEach(() => {
  sent = [];
  statusFor = {};
  inFlight = 0;
  mostInFlight = 0;
  refresh.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const projectId = /\/api\/projects\/([^/]+)\/rtp-links$/.exec(url)?.[1];
      if (!projectId || init.method !== "POST") throw new Error(`unexpected request ${init.method} ${url}`);
      sent.push({ projectId, body: JSON.parse(String(init.body)) });
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      const status = statusFor[projectId] ?? 200;
      const body =
        status === 200
          ? { link: { id: `link-${projectId}` } }
          : { error: status === 409 ? "This project is already linked to that RTP cycle" : "Failed to create RTP link" };
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(props: Partial<Parameters<typeof RtpAddProjects>[0]> = {}) {
  const view = render(
    <RtpAddProjects rtpCycleId={CYCLE_ID} projects={PROJECTS} workspaceProjectCount={12} bands={BANDS} loadFailed={false} {...props} />
  );
  fireEvent.click(screen.getByRole("button", { name: "Add projects" }));
  return view;
}

describe("RtpAddProjects", () => {
  it("stays closed until asked, then offers every project the plan does not list", async () => {
    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={PROJECTS} workspaceProjectCount={12} bands={BANDS} loadFailed={false} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add projects" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(10);

    // Nothing selected: it says so and sends nothing.
    fireEvent.click(screen.getByRole("button", { name: "Add selected projects" }));
    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toBe("Select at least one project.");
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(screen.queryByText("Select at least one project.")).toBeNull();
    expect(sent).toEqual([]);
  });

  it("adds eight searched projects to one list and one period, three requests at a time, and refreshes once", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "corridor" } });
    expect(screen.getAllByRole("checkbox")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Select all 8 shown" }));
    fireEvent.change(screen.getByLabelText("List"), { target: { value: "constrained" } });
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "band-near" } });
    fireEvent.click(screen.getByRole("button", { name: "Add 8 projects" }));

    expect(await screen.findByText("Added 8 projects.", {}, WAIT)).toBeTruthy();
    expect(sent.map((request) => request.projectId).sort()).toEqual(
      PROJECTS.slice(0, 8).map((project) => project.id).sort()
    );
    for (const request of sent) {
      expect(request.body).toEqual({ rtpCycleId: CYCLE_ID, portfolioRole: "constrained", horizonBandId: "band-near" });
    }
    expect(mostInFlight).toBe(3);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    // Done, so the sheet has closed and the page is back.
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull(), WAIT);
  });

  it("names the one that failed, keeps only it selected, and sends only it again", async () => {
    statusFor["project-3"] = 500;
    open();
    fireEvent.click(screen.getByRole("button", { name: "Select all 10 shown" }));
    for (const name of ["Trail 9", "Trail 10"]) fireEvent.click(screen.getByLabelText(new RegExp(`^${name}`)));
    fireEvent.click(screen.getByRole("button", { name: "Add 8 projects" }));

    const alert = await screen.findByRole("alert", {}, WAIT);
    expect(alert.textContent).toBe("1 project could not be added. It is still selected, so you can try again.");
    expect(screen.getByText("Corridor 3: Failed to create RTP link")).toBeTruthy();
    expect(screen.getByText("Added 7 projects.")).toBeTruthy();
    expect(sent).toHaveLength(8);
    const ticked = (screen.getAllByRole("checkbox") as HTMLInputElement[]).filter((box) => box.checked);
    expect(ticked).toHaveLength(1);
    expect(screen.getByLabelText(/^Corridor 3/)).toBe(ticked[0]);

    statusFor = {};
    sent = [];
    fireEvent.click(screen.getByRole("button", { name: "Add 1 project" }));
    expect(await screen.findByText("Added 1 project.", {}, WAIT)).toBeTruthy();
    expect(sent.map((request) => request.projectId)).toEqual(["project-3"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("says a project someone else added first was already there, with its own list and period", async () => {
    statusFor["project-1"] = 409;
    open();
    fireEvent.click(screen.getByLabelText(/^Corridor 1/));
    fireEvent.click(screen.getByLabelText(/^Corridor 2/));
    fireEvent.change(screen.getByLabelText("List"), { target: { value: "constrained" } });
    fireEvent.click(screen.getByRole("button", { name: "Add 2 projects" }));
    // One was added on the chosen list. The other keeps what it had, so it is not counted as added.
    expect(await screen.findByText("Added 1 project.", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("1 was already in this plan. Its list and period did not change.")).toBeTruthy();
    expect(screen.queryByText("Added 2 projects.")).toBeNull();
    // Not a failure: nothing to try again, and the sheet has closed.
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull(), WAIT);
  });

  it("claims nothing was added when every chosen project was already there", async () => {
    statusFor["project-1"] = 409;
    statusFor["project-2"] = 409;
    open();
    fireEvent.click(screen.getByLabelText(/^Corridor 1/));
    fireEvent.click(screen.getByLabelText(/^Corridor 2/));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 projects" }));
    expect(
      await screen.findByText("2 were already in this plan. Their lists and periods did not change.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText(/^Added /)).toBeNull();
  });

  it("asks before closing with projects ticked, and starts over when opened again", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: "trail" } });
    fireEvent.click(screen.getByLabelText(/^Trail 9/));
    // Only ticks: the list and period are untouched, and that is still work.
    fireEvent.click(screen.getByRole("button", { name: /Close without saving/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Throw it away/i }, WAIT));
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull(), WAIT);

    fireEvent.click(screen.getByRole("button", { name: "Add projects" }));
    expect((screen.getByLabelText("Search projects") as HTMLInputElement).value).toBe("");
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes).toHaveLength(10);
    expect(boxes.filter((box) => box.checked)).toEqual([]);
    expect(screen.getByRole("button", { name: "Add selected projects" })).toBeTruthy();
    // Nothing ticked now, so closing does not ask.
    fireEvent.click(screen.getByRole("button", { name: /Close without saving/i }));
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull(), WAIT);
    expect(screen.queryByRole("button", { name: /Throw it away/i })).toBeNull();
  });

  it("drops the last press's failures and results when opened again", async () => {
    statusFor["project-3"] = 500;
    open();
    fireEvent.click(screen.getByLabelText(/^Corridor 2/));
    fireEvent.click(screen.getByLabelText(/^Corridor 3/));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 projects" }));
    expect(await screen.findByText("Corridor 3: Failed to create RTP link", {}, WAIT)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Close without saving/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Throw it away/i }, WAIT));
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull(), WAIT);
    // Closed: the page still says what the press did.
    expect(screen.getByText("Added 1 project.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add projects" }));
    expect(screen.queryByText("Corridor 3: Failed to create RTP link")).toBeNull();
    expect(screen.queryByText("Added 1 project.")).toBeNull();
    expect((screen.getAllByRole("checkbox") as HTMLInputElement[]).filter((box) => box.checked)).toEqual([]);
  });

  it("sends no period when none is chosen, and offers none when the plan has no periods", async () => {
    open({ bands: [] });
    const period = screen.getByLabelText("Period") as HTMLSelectElement;
    expect(period.disabled).toBe(true);
    expect([...period.options].map((option) => option.text)).toEqual(["No period yet"]);
    fireEvent.click(screen.getByLabelText(/^Trail 9/));
    fireEvent.click(screen.getByRole("button", { name: "Add 1 project" }));
    await waitFor(() => expect(sent).toHaveLength(1), WAIT);
    // The default list is Candidate: not in the plan's lists until someone says so.
    expect(sent[0].body).toEqual({ rtpCycleId: CYCLE_ID, portfolioRole: "candidate" });
    expect(await screen.findByText("Added 1 project.", {}, WAIT)).toBeTruthy();
  });

  it("says the periods could not be loaded, not that the plan has none", () => {
    open({ bands: [], bandsLoadFailed: true });
    const period = screen.getByLabelText("Period") as HTMLSelectElement;
    expect(period.disabled).toBe(true);
    expect([...period.options].map((option) => option.text)).toEqual(["Periods could not be loaded"]);
  });

  it("says the list could not be loaded, not that nothing is left to add", () => {
    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={[]} workspaceProjectCount={0} bands={BANDS} loadFailed />);
    expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
    expect(screen.queryByText(/already in this plan/)).toBeNull();
    expect(screen.queryByText(/no projects yet/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
    cleanup();

    // Two projects in the workspace, both in the plan.
    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={[]} workspaceProjectCount={2} bands={BANDS} loadFailed={false} />);
    expect(screen.getByText("Every project is already in this plan.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
  });

  it("says a workspace with no projects has none, and where to make one", () => {
    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={[]} workspaceProjectCount={0} bands={BANDS} loadFailed={false} />);
    expect(screen.getByText(/This workspace has no projects yet\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Projects" }).getAttribute("href")).toBe("/projects");
    expect(screen.queryByText(/already in this plan/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
  });

  it("says so before adding to an adopted plan", () => {
    open({ adopted: true });
    expect(screen.getByText("This plan is adopted. Adding projects changes its lists.")).toBeTruthy();
  });
});

describe("the project lists section", () => {
  it("shows the control it is given and nothing in its place for a viewer", () => {
    const { rerender } = render(
      <RtpProgrammeLists cycleId={CYCLE_ID} plan={PLAN} entries={[]} bands={BANDS} readFailed={false} canAddProjects addProjects={<button type="button">Add projects</button>} />
    );
    expect(screen.getByRole("button", { name: "Add projects" })).toBeTruthy();
    expect(screen.getByText(/Use Add projects above/)).toBeTruthy();

    // The control is there but has no button to press: a notice that nothing can be added.
    rerender(
      <RtpProgrammeLists cycleId={CYCLE_ID} plan={PLAN} entries={[]} bands={BANDS} readFailed={false} addProjects={<p>This workspace has no projects yet.</p>} />
    );
    expect(screen.getByText("This workspace has no projects yet.")).toBeTruthy();
    expect(screen.queryByText(/Use Add projects above/)).toBeNull();
    expect(screen.getByText("No projects are in this plan yet.")).toBeTruthy();

    rerender(<RtpProgrammeLists cycleId={CYCLE_ID} plan={PLAN} entries={[]} bands={BANDS} readFailed={false} />);
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
    expect(screen.getByText("No projects are in this plan yet.")).toBeTruthy();

    // With the lists unread, the page cannot say which projects are new.
    rerender(
      <RtpProgrammeLists cycleId={CYCLE_ID} plan={PLAN} entries={[]} bands={BANDS} readFailed addProjects={<button type="button">Add projects</button>} />
    );
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
  });
});

describe("loadRtpAddableProjects", () => {
  const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
  const stored = Array.from({ length: 12 }, (_, index) => ({ id: `p${index + 1}`, name: `Project ${index + 1}`, status: "active" }));

  function client(options: { failAtOffset?: number; rows?: typeof stored } = {}) {
    const rows = options.rows ?? stored;
    const calls: { table: string; filters: Array<[string, unknown]>; ranges: Array<[number, number]> } = {
      table: "",
      filters: [],
      ranges: [],
    };
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        calls.filters.push([column, value]);
        return query;
      },
      order: () => query,
      range: async (from: number, to: number) => {
        calls.ranges.push([from, to]);
        if (options.failAtOffset !== undefined && from >= options.failAtOffset) {
          return { data: null, error: { message: "permission denied for table projects" } };
        }
        // The server caps a page at 5 rows here, whatever was asked for.
        return { data: rows.slice(from, Math.min(to + 1, from + 5)), error: null };
      },
    };
    return {
      calls,
      supabase: { from: (table: string) => ((calls.table = table), query) } as never,
    };
  }

  it("offers the workspace's projects the plan does not list, read to the end", async () => {
    const { supabase, calls } = client();
    const read = await loadRtpAddableProjects(supabase, { workspaceId: WORKSPACE_ID, linkedProjectIds: ["p2", "p11"] });
    expect(read.error).toBeNull();
    // 12 projects, 2 already in the plan: 10 on offer, past the server's page cap.
    expect(read.projects.map((project) => project.id)).toEqual(["p1", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p12"]);
    expect(read.workspaceProjectCount).toBe(12);
    expect(calls.table).toBe("projects");
    // Every page asks for this workspace's projects and no other filter.
    expect(calls.ranges.length).toBeGreaterThan(2);
    expect(calls.filters).toEqual(calls.ranges.map(() => ["workspace_id", WORKSPACE_ID]));
  });

  it("tells a workspace with no projects from one whose projects are all in the plan", async () => {
    const none = await loadRtpAddableProjects(client({ rows: [] }).supabase, { workspaceId: WORKSPACE_ID, linkedProjectIds: [] });
    expect(none).toEqual({ projects: [], workspaceProjectCount: 0, error: null });

    const allLinked = await loadRtpAddableProjects(client({ rows: stored.slice(0, 2) }).supabase, {
      workspaceId: WORKSPACE_ID,
      linkedProjectIds: ["p1", "p2"],
    });
    expect(allLinked).toEqual({ projects: [], workspaceProjectCount: 2, error: null });
  });

  it("answers failed, with no projects, when the read fails at the start or part way", async () => {
    for (const failAtOffset of [0, 5]) {
      const { supabase } = client({ failAtOffset });
      const read = await loadRtpAddableProjects(supabase, { workspaceId: WORKSPACE_ID, linkedProjectIds: [] });
      expect(read.error?.message).toBe("permission denied for table projects");
      expect(read.projects).toEqual([]);
    }
  });
});
