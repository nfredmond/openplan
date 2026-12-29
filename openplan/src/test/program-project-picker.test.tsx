import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ProgramDetailControls } from "@/components/programs/program-detail-controls";

const PROJECTS = [
  { id: "p-oak", name: "Oak Street sidewalks" },
  { id: "p-elm", name: "Elm Street sidewalks" },
  { id: "p-bridge", name: "River bridge" },
  { id: "p-signal", name: "Main and 2nd signal" },
  { id: "p-main", name: "Main Street repaving" },
];

type Props = Parameters<typeof ProgramDetailControls>[0];
const props = (over: Partial<Props> = {}): Props => ({
  program: {
    id: "program-1", title: "2027 TIP", summary: null, status: "draft", program_type: "rtip", cycle_name: "2027",
    project_id: null, sponsor_agency: null, funding_classification: null, owner_label: null, cadence_label: null, fiscal_year_start: null, fiscal_year_end: null,
    nomination_due_at: null, adoption_target_at: null,
  },
  projects: PROJECTS,
  projectsUnreadable: false,
  plans: [{ id: "plan-1", title: "Plan" }],
  reports: [],
  engagementCampaigns: [],
  selectedLinks: { plans: ["plan-1"], reports: [], engagementCampaigns: [], relatedProjects: ["p-main"] },
  linksUnreadable: false,
  calendar: { timeZone: "America/New_York", source: "workspace_setting" },
  ...over,
});

const fetchMock = vi.fn();
const answer = (body: unknown, ok = true) => fetchMock.mockResolvedValueOnce({ ok, json: async () => body });
const sent = (call = 0) => {
  const [url, init] = fetchMock.mock.calls[call];
  return { url, method: init.method, body: JSON.parse(init.body) };
};
const offered = () =>
  within(screen.getByRole("list", { name: "Projects to add" })).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent);
const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));

describe("the dates on a program", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("says the calendar is unavailable, not unset, when it could not be read", () => {
    render(<ProgramDetailControls {...props()} calendar={null} />);
    expect(screen.getByLabelText("Nomination due (UTC, workspace calendar unavailable)")).toBeInTheDocument();
  });

  it("reads and saves on the workspace's clock, not the browser's", async () => {
    answer({});
    const base = props();
    // 8 p.m. in Honolulu (UTC-10) on October 14.
    const program = { ...base.program, nomination_due_at: "2026-10-15T06:00:00+00:00" };
    render(<ProgramDetailControls {...base} program={program} calendar={{ timeZone: "Pacific/Honolulu", source: "workspace_setting" }} />);
    expect(screen.getByLabelText("Nomination due (Pacific/Honolulu)")).toHaveValue("2026-10-14T20:00");

    fireEvent.change(screen.getByLabelText("Adoption target (Pacific/Honolulu)"), { target: { value: "2026-12-01T09:00" } });
    fireEvent.submit(screen.getByLabelText("Title").closest("form")!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // The date nobody touched is not sent.
    expect(sent().body).toEqual({ adoptionTargetAt: "2026-12-01T19:00:00.000Z", replaces: { adoptionTargetAt: null } });
  });
});

describe("the project picker on a program", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("narrows the list as the planner types, and offers only projects not in the program", () => {
    render(<ProgramDetailControls {...props()} />);
    expect(offered()).toEqual(["Elm Street sidewalks", "Main and 2nd signal", "Oak Street sidewalks", "River bridge"]);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "side STREET" } });
    expect(offered()).toEqual(["Elm Street sidewalks", "Oak Street sidewalks"]);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search projects" }), { target: { value: "tunnel" } });
    expect(screen.getByText("No matching projects.")).toBeInTheDocument();
  });

  it("sends the ticked projects, including one ticked under an earlier search", async () => {
    answer({ added: 2, alreadyPresent: 1 });
    render(<ProgramDetailControls {...props()} />);
    tick("River bridge");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "sidewalks" } });
    tick("All 2 matching");
    fireEvent.click(screen.getByRole("button", { name: "Add 3 projects" }));

    const result = await screen.findByText("2 projects added. 1 project already in this program.");
    await waitFor(() => expect(result).toHaveFocus());
    expect(sent().url).toBe("/api/programs/program-1/projects");
    expect(sent().method).toBe("POST");
    expect(sent().body.projectIds.sort()).toEqual(["p-bridge", "p-elm", "p-oak"]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Add projects" })).toBeDisabled();
  });

  it.each([
    ["the server refuses", () => answer({ error: "Nothing was added." }, false), "Nothing was added."],
    ["the connection drops", () => fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")), /were not added.*still selected/],
  ])("keeps the ticks when %s", async (_name, arrange, message) => {
    arrange();
    render(<ProgramDetailControls {...props()} />);
    tick("River bridge");
    tick("Oak Street sidewalks");
    fireEvent.click(screen.getByRole("button", { name: "Add 2 projects" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("checkbox", { name: "River bridge" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Oak Street sidewalks" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Add 2 projects" })).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("removes one project and holds the other project controls while it saves", async () => {
    let finish = (_value: unknown) => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    render(<ProgramDetailControls {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Main Street repaving" }));

    expect(screen.getByText("Removing")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "River bridge" })).toBeDisabled();

    finish({ ok: true, json: async () => ({ removed: 1 }) });
    expect(await screen.findByText("Main Street repaving removed.")).toBeInTheDocument();
    expect(sent()).toMatchObject({ method: "DELETE", body: { projectIds: ["p-main"] } });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "River bridge" })).toBeEnabled());
  });

  it("shows the primary project without a remove control, and lets a link to a missing project go", () => {
    const base = props();
    render(
      <ProgramDetailControls
        {...base}
        program={{ ...base.program, project_id: "p-oak" }}
        selectedLinks={{ ...base.selectedLinks, relatedProjects: ["p-main", "p-gone"] }}
      />
    );
    const list = within(screen.getByRole("list", { name: "Projects in this program" }));
    expect(list.getByText("Oak Street sidewalks").closest("li")).toHaveTextContent("Primary project");
    expect(list.queryByRole("button", { name: "Remove Oak Street sidewalks" })).not.toBeInTheDocument();
    expect(list.getByRole("button", { name: "Remove Project not found" })).toBeInTheDocument();
    expect(offered()).not.toContain("Oak Street sidewalks");
  });

  const saveButton = () => screen.getByRole("button", { name: "Save program record" });
  const press = async () => {
    fireEvent.click(saveButton());
    await screen.findByText("Saved.");
    await waitFor(() => expect(saveButton()).toBeEnabled());
  };
  const choose = (list: string, option: string, on: boolean) => {
    (screen.getByRole("option", { name: option }) as HTMLOptionElement).selected = on;
    fireEvent.change(screen.getByLabelText(list));
  };

  it("sends only the details that changed", async () => {
    render(<ProgramDetailControls {...props()} />);
    answer({ ok: true });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "2027 TIP, amended" } });
    fireEvent.change(screen.getByLabelText("Primary project"), { target: { value: "p-elm" } });
    await press();

    expect(sent()).toEqual({
      url: "/api/programs/program-1", method: "PATCH",
      body: { title: "2027 TIP, amended", projectId: "p-elm", replaces: { title: "2027 TIP", projectId: null } },
    });

    // Saved once, they are not sent again.
    fireEvent.click(saveButton());
    expect(screen.getByText("No changes to save.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // 17:00:59, and the second 1:30 a.m. of the night clocks go back. The inputs can hold neither.
  const dates = { nomination_due_at: "2027-03-01T22:00:59.000Z", adoption_target_at: "2027-11-07T06:30:00.000Z" };

  it("shows dates on the workspace's clock and leaves an unedited one as stored", async () => {
    render(<ProgramDetailControls {...props({ program: { ...props().program, ...dates } })} />);
    const nomination = screen.getByLabelText("Nomination due (America/New_York)");
    expect(nomination).toHaveValue("2027-03-01T17:00");
    expect(screen.getByLabelText("Adoption target (America/New_York)")).toHaveValue("2027-11-07T01:30");

    answer({ ok: true });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "2027 TIP, amended" } });
    await press();
    expect(sent().body).toEqual({ title: "2027 TIP, amended", replaces: { title: "2027 TIP" } });

    answer({ ok: true });
    fireEvent.change(nomination, { target: { value: "2027-07-01T17:00" } });
    await press();
    expect(sent(1).body).toEqual({ nominationDueAt: "2027-07-01T21:00:00.000Z", replaces: { nominationDueAt: "2027-03-01T22:00:00.000Z" } });

    answer({ ok: true });
    fireEvent.change(nomination, { target: { value: "" } });
    await press();
    expect(sent(2).body).toEqual({ nominationDueAt: null, replaces: { nominationDueAt: "2027-07-01T21:00:00.000Z" } });
  });

  it.each([
    ["a year with a fifth digit", "20277-03-01T17:00", "Enter a date and time for the nomination deadline."],
    ["a time the clocks skip", "2027-03-14T02:30", "The clocks skip that time in America/New_York. Choose another for the nomination deadline."],
  ])("refuses %s and sends nothing", async (_name, typed, refusal) => {
    render(<ProgramDetailControls {...props({ program: { ...props().program, ...dates } })} />);
    const nomination = screen.getByLabelText("Nomination due (America/New_York)");
    fireEvent.change(nomination, { target: { value: typed } });
    expect(nomination).toHaveValue(typed);
    fireEvent.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(nomination).toHaveValue(typed);
    expect(saveButton()).toBeEnabled();
  });

  it("sends the plans added and the plans taken out, not the whole list", async () => {
    render(
      <ProgramDetailControls
        {...props({ plans: [{ id: "plan-1", title: "Plan" }, { id: "plan-2", title: "Second plan" }] })}
      />
    );
    answer({ ok: true });
    choose("Linked plans", "Second plan", true);
    await press();
    expect(sent().body).toEqual({ addLinks: [{ linkType: "plan", linkedId: "plan-2" }] });

    answer({ ok: true });
    choose("Linked plans", "Plan", false);
    await press();
    expect(sent(1).body).toEqual({ removeLinks: [{ linkType: "plan", linkedId: "plan-1" }] });
  });

  it("never takes out a linked record that is missing from the list", async () => {
    const base = props({ reports: [{ id: "report-new", title: "New report" }] });
    render(<ProgramDetailControls {...base} selectedLinks={{ ...base.selectedLinks, reports: ["report-old"] }} />);
    answer({ ok: true });
    choose("Linked reports", "New report", true);
    await press();

    expect(sent().body).toEqual({ addLinks: [{ linkType: "report", linkedId: "report-new" }] });
  });

  it("keeps the edits, and sends them again, after a refused save", async () => {
    render(<ProgramDetailControls {...props()} />);
    answer({ error: "Failed to update program. Nothing was saved." }, false);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Amended" } });
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was saved.");
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();

    answer({ ok: true });
    await press();
    expect(sent(1).body).toEqual({ title: "Amended", replaces: { title: "2027 TIP" } });
  });

  it("points to Projects when the workspace has none", () => {
    const empty = { plans: [], reports: [], engagementCampaigns: [], relatedProjects: [] };
    render(<ProgramDetailControls {...props({ projects: [], selectedLinks: empty })} />);

    expect(screen.getByText(/This workspace has no projects yet\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Projects" })).toHaveAttribute("href", "/projects");
    expect(screen.queryByText("Every project is already here.")).not.toBeInTheDocument();
    expect(screen.queryByText("Select projects below to add them.")).not.toBeInTheDocument();
  });

  it("sends no links at all when the program's links could not be read", async () => {
    const empty = { plans: [], reports: [], engagementCampaigns: [], relatedProjects: [] };
    render(<ProgramDetailControls {...props({ linksUnreadable: true, selectedLinks: empty })} />);
    expect(screen.getByText("Projects unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    answer({ ok: true });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Amended" } });
    await press();

    expect(sent().body).toEqual({ title: "Amended", replaces: { title: "2027 TIP" } });
  });
});
