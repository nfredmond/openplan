/**
 * Adding several projects to a regional plan from the plan's own page.
 *
 * One request per project to the route a project's own page uses. What has to
 * hold: every ticked project is sent once with the chosen list and period, a
 * project that failed is named and is the only one sent again, a project
 * someone else added first counts as added, and a list that could not be read
 * is never shown as "nothing left to add".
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
    <RtpAddProjects rtpCycleId={CYCLE_ID} projects={PROJECTS} bands={BANDS} loadFailed={false} {...props} />
  );
  fireEvent.click(screen.getByRole("button", { name: "Add projects" }));
  return view;
}

describe("RtpAddProjects", () => {
  it("stays closed until asked, then offers every project the plan does not list", async () => {
    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={PROJECTS} bands={BANDS} loadFailed={false} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add projects" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(10);

    // Nothing selected: it says so and sends nothing.
    fireEvent.click(screen.getByRole("button", { name: "Add selected projects" }));
    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toBe("Select at least one project.");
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

  it("counts a project someone else added first as added", async () => {
    statusFor["project-1"] = 409;
    open();
    fireEvent.click(screen.getByLabelText(/^Corridor 1/));
    fireEvent.click(screen.getByLabelText(/^Corridor 2/));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 projects" }));
    expect(await screen.findByText("Added 2 projects.", {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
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

  it("says the list could not be loaded, not that nothing is left to add", () => {
    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={[]} bands={BANDS} loadFailed />);
    expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
    expect(screen.queryByText(/already in this plan/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
    cleanup();

    render(<RtpAddProjects rtpCycleId={CYCLE_ID} projects={[]} bands={BANDS} loadFailed={false} />);
    expect(screen.getByText("Every project is already in this plan.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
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
      <RtpProgrammeLists cycleId={CYCLE_ID} entries={[]} bands={BANDS} readFailed={false} addProjects={<button type="button">Add projects</button>} />
    );
    expect(screen.getByRole("button", { name: "Add projects" })).toBeTruthy();
    expect(screen.getByText(/Use Add projects above/)).toBeTruthy();

    rerender(<RtpProgrammeLists cycleId={CYCLE_ID} entries={[]} bands={BANDS} readFailed={false} />);
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
    expect(screen.getByText("No projects are in this plan yet.")).toBeTruthy();

    // With the lists unread, the page cannot say which projects are new.
    rerender(
      <RtpProgrammeLists cycleId={CYCLE_ID} entries={[]} bands={BANDS} readFailed addProjects={<button type="button">Add projects</button>} />
    );
    expect(screen.queryByRole("button", { name: "Add projects" })).toBeNull();
  });
});

describe("loadRtpAddableProjects", () => {
  const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
  const stored = Array.from({ length: 12 }, (_, index) => ({ id: `p${index + 1}`, name: `Project ${index + 1}`, status: "active" }));

  function client(options: { failAtOffset?: number } = {}) {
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
        return { data: stored.slice(from, Math.min(to + 1, from + 5)), error: null };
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
    expect(calls.table).toBe("projects");
    // Every page asks for this workspace's projects and no other filter.
    expect(calls.ranges.length).toBeGreaterThan(2);
    expect(calls.filters).toEqual(calls.ranges.map(() => ["workspace_id", WORKSPACE_ID]));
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
