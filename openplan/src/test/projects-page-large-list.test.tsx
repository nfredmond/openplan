vi.mock("server-only", () => ({}));
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ID_FILTER_BATCH_SIZE } from "@/lib/supabase/paged-read";
import { createFakeSupabase, FAKE_POSTGREST_MAX_ROWS, type Db } from "./helpers/fake-my-work-tables";

/**
 * THE PROJECTS PAGE WITH MORE PROJECTS THAN ONE READ RETURNS.
 *
 * The importer accepts 2,000 rows and the server answers at most 1,000 per
 * request, with no error. The fake below enforces that cap, so a page that
 * reads the list once reports 1,000 here and every assertion about the total,
 * the oldest project and the batched id reads fails.
 */

const createClientMock = vi.fn();
const applierProjects = vi.fn();
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: (...args: unknown[]) => createClientMock(...args) }));
vi.mock("@/lib/workspaces/current", () => ({
  loadWorkspaceContext: async () => ({
    membership: { workspace_id: WS, role: "member" },
    workspace: { id: WS, name: "Large agency" },
  }),
}));
vi.mock("@/components/cartographic/cartographic-selection-link", () => ({
  CartographicSelectionLink: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/projects/project-workspace-creator", () => ({ ProjectWorkspaceCreator: () => null }));
vi.mock("@/components/projects/project-portfolio-importer", () => ({ ProjectPortfolioImporter: () => null }));
vi.mock("@/components/projects/work-plan-template-applier", () => ({
  WorkPlanTemplateApplier: ({ projects }: { projects: Array<{ id: string; name: string }> }) => {
    applierProjects(projects);
    return null;
  },
}));
import ProjectsPage from "@/app/(app)/projects/page";

const WS = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_WS = "bbbbbbbb-0000-4000-8000-000000000002";
const PROJECT_COUNT = 1250;
const projectId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
/** Index 0 is the newest; the last index is the oldest, far past the first 1,000 rows. */
const OLDEST = PROJECT_COUNT - 1;

function buildLargeDb(): Db {
  const projects = Array.from({ length: PROJECT_COUNT }, (_, index) => ({
    id: projectId(index),
    workspace_id: WS,
    name: index === OLDEST ? "Quarry Road Bridge" : `Street repair ${String(index).padStart(4, "0")}`,
    summary: index === 7 ? "Replaces the quarry haul route signs." : null,
    status: index % 5 === 0 || index === OLDEST ? "on_hold" : "active",
    plan_type: "corridor_plan",
    delivery_phase: "scoping",
    budget_amount: null,
    created_at: "2026-01-01T00:00:00.000Z",
    // Strictly descending, so "most recently updated" is index order.
    updated_at: new Date(Date.UTC(2026, 5, 1) - index * 60_000).toISOString(),
  }));
  return {
    projects: [
      ...projects,
      { ...projects[0], id: projectId(900_000), workspace_id: OTHER_WS, name: "Quarry Road in another workspace" },
    ],
    reports: [],
    report_artifacts: [],
    safety_crash_ingests: [],
    project_rtp_cycle_links: [{ id: "link-oldest", project_id: projectId(OLDEST), portfolio_role: "constrained" }],
    aerial_missions: [{ id: "mission-oldest", project_id: projectId(OLDEST), status: "complete" }],
    aerial_evidence_packages: [],
    project_portfolio_import_batches: [],
    project_deliverables: [],
    project_milestones: [
      { id: "milestone-oldest", project_id: projectId(OLDEST), title: "Bridge type selection", status: "planned", target_date: "2099-03-15" },
      { id: "milestone-early", project_id: projectId(3), title: "Kickoff", status: "planned", target_date: "2098-01-10" },
    ],
    project_submittals: [],
    project_spend_entries: [],
    client_invoices: [],
  };
}

async function renderPage(searchParams: Record<string, string> = {}, db: Db = buildLargeDb()) {
  const fake = createFakeSupabase(db);
  createClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: fake.client.from,
  });
  const view = render(await ProjectsPage({ searchParams: Promise.resolve(searchParams) }));
  const names = () => [...view.container.querySelectorAll("tbody th a")].map((node) => node.textContent);
  const table = () => screen.getByRole("table", { name: "Projects" });
  return { fake, view, names, table };
}

afterEach(() => vi.clearAllMocks());

describe("a workspace with 1,250 projects", () => {
  it("is set up so one unpaged read would be cut short", () => {
    expect(PROJECT_COUNT).toBeGreaterThan(FAKE_POSTGREST_MAX_ROWS);
  });

  it("reports the true total, shows 25 rows, and keeps the header figures whole", async () => {
    const { view, names } = await renderPage();

    const total = [...view.container.querySelectorAll(".figure-row-item")].find((node) => node.textContent?.includes("Projects"));
    expect(total?.textContent).toContain("1250");
    expect(screen.getByRole("link", { name: "All (1250)" })).toHaveAttribute("href", "/projects#project-list");
    expect(names()).toHaveLength(25);
    expect(screen.getByRole("status")).toHaveTextContent("1 to 25 of 1250");
    // The one RTP-linked project is the oldest, on the last page. The figure counts it anyway.
    const rtp = [...view.container.querySelectorAll(".figure-row-item")].find((node) => node.textContent?.includes("RTP-linked"));
    expect(rtp?.textContent).toContain("1");

    const pages = screen.getByRole("navigation", { name: "Project list pages" });
    expect(within(pages).getByText("Page 1 of 50")).toBeInTheDocument();
    expect(within(pages).getByRole("link", { name: "Next" })).toHaveAttribute("href", "/projects?page=2#project-results");
    expect(within(pages).queryByRole("link", { name: "Previous" })).toBeNull();
  });

  it("never puts more than 100 ids in one request, and still reads every project's links", async () => {
    const { fake } = await renderPage();

    const idFilters = fake.queries.flatMap((query) =>
      query.ops.filter((op) => op.verb === "in").map((op) => ({ table: query.table, ids: op.args[1] as string[] }))
    );
    const projectIdReads = idFilters.filter((filter) => filter.table === "project_rtp_cycle_links" || filter.table === "aerial_missions");
    expect(projectIdReads.length).toBeGreaterThan(0);
    for (const filter of idFilters) expect(filter.ids.length).toBeLessThanOrEqual(ID_FILTER_BATCH_SIZE);
    for (const table of ["project_rtp_cycle_links", "aerial_missions"]) {
      const asked = idFilters.filter((filter) => filter.table === table).flatMap((filter) => filter.ids);
      expect(new Set(asked).size).toBe(PROJECT_COUNT);
    }
  });

  it("never sends unlinked reports to packet checks", async () => {
    const db = buildLargeDb();
    db.reports = Array.from({ length: 501 }, (_, i) => ({
      id: String(i), workspace_id: WS, title: "Regional report", project_id: null,
    }));
    const { fake } = await renderPage({}, db);
    const reads = fake.queries.filter((query) => query.table === "reports");
    expect(reads).toHaveLength(1);
    expect(reads[0].ops).toContainEqual({ verb: "not", args: ["project_id", "is", null] });
  });

  it("starts the independent reads together instead of one after another", async () => {
    const { fake } = await renderPage();
    // Requests are recorded as they are sent. Import history and reports go out
    // before the project list's second page; read one after another, every
    // `projects` page would come first.
    expect(fake.queries.slice(0, 4).map((query) => query.table)).toEqual([
      "projects", "project_portfolio_import_batches", "reports", "projects",
    ]);
  });

  it("ends the project list read on the server's count, without asking for an empty page", async () => {
    const { fake } = await renderPage();
    // 500, 500 and 250 rows.
    expect(fake.querySelects.filter((select) => select.startsWith("id, workspace_id, name, summary"))).toHaveLength(3);
  });

  it("finds the oldest project by part of its name, with its next due date", async () => {
    const { names, table, view } = await renderPage({ q: "quarry road" });

    expect(names()).toEqual(["Quarry Road Bridge"]);
    expect(within(table()).getByText("Bridge type selection")).toBeInTheDocument();
    expect(within(table()).getByText(/2099/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 1250 projects");
    // Another workspace's project with a matching name never appears.
    expect(view.container.textContent).not.toContain("another workspace");
    // The search box keeps what was typed, and the status links carry it.
    expect(screen.getByRole("searchbox", { name: "Search projects" })).toHaveValue("quarry road");
    expect(screen.getByRole("link", { name: "On hold (1)" })).toHaveAttribute("href", "/projects?status=on_hold&q=quarry+road#project-list");
  });

  /**
   * Every project has a milestone and a budget here, so each lane the table
   * reads holds 1,250 rows: more than the server returns in one request, and
   * far more than 40 times the one project a search leaves. Reading either lane
   * short turns this row's date, count and budget into dashes.
   */
  it("keeps the date and the budget of the one project a search finds in a busy workspace", async () => {
    const db = buildLargeDb();
    db.projects = db.projects.map((project) => ({ ...project, budget_amount: "250000.00" }));
    db.project_milestones = Array.from({ length: PROJECT_COUNT }, (_, index) => ({
      id: `milestone-${String(index).padStart(4, "0")}`,
      project_id: projectId(index),
      title: index === OLDEST ? "Bridge type selection" : `Design review ${index}`,
      status: "planned",
      target_date: index === OLDEST ? "2099-03-15" : "2098-06-01",
    }));
    const { table, fake } = await renderPage({ q: "quarry road" }, db);

    const row = within(table()).getAllByRole("row")[1];
    expect(row).toHaveTextContent("Quarry Road Bridge");
    expect(row).toHaveTextContent("Bridge type selection");
    expect(row).toHaveTextContent(/2099/);
    expect(within(row).getByText("0%")).toBeInTheDocument();
    expect(row).toHaveTextContent("$0 of the $250,000 project budget");
    expect(row).not.toHaveTextContent("—");
    expect(table().textContent).not.toContain("than one page can summarize");
    // The milestone read went past the first 1,000 rows.
    const milestonePages = fake.queries
      .filter((query) => query.table === "active_project_milestones")
      .flatMap((query) => query.ops.filter((op) => op.verb === "range").map((op) => op.args[0]));
    expect(milestonePages).toContain(1000);
  });

  it("searches the summary too, and combines with the status filter", async () => {
    const both = await renderPage({ q: "QUARRY" });
    expect(both.names()).toEqual(["Quarry Road Bridge", "Street repair 0007"]);
    both.view.unmount();

    const held = await renderPage({ q: "QUARRY", status: "on_hold" });
    expect(held.names()).toEqual(["Quarry Road Bridge"]);
    expect(held.view.container.querySelector('input[type="hidden"][name="status"]')).toHaveValue("on_hold");
    expect(screen.getByRole("link", { name: "Clear search" })).toHaveAttribute("href", "/projects?status=on_hold#project-list");
  });

  it("says when a search matches nothing, differently from an empty workspace, and offers a way back", async () => {
    await renderPage({ q: "zzz-no-such-project", sort: "name" });

    const empty = screen.getByText(/No project matches "zzz-no-such-project"\./);
    expect(within(empty).getByRole("link", { name: "Clear search" })).toHaveAttribute("href", "/projects?sort=name#project-list");
    expect(screen.queryByText(/Create your first project/i)).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Project list pages" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    // The answer comes straight after the search, before any other box.
    const queue = screen.getByRole("heading", { name: "Pending report reviews" });
    expect(empty.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names the status when a search finds nothing under it, and both clear links keep the status", async () => {
    // "Quarry Road Bridge" exists, on hold. Under Active the search finds nothing.
    await renderPage({ q: "quarry road", status: "active" });

    expect(screen.getByText(/No active project matches "quarry road"\./)).toBeInTheDocument();
    const clears = screen.getAllByRole("link", { name: "Clear search" });
    expect(clears).toHaveLength(2);
    for (const link of clears) expect(link).toHaveAttribute("href", "/projects?status=active#project-list");
    expect(screen.queryByRole("link", { name: "Clear filter" })).toBeNull();
  });

  it("counts on each status chip what tapping it shows", async () => {
    const all = await renderPage({ q: "QUARRY" });
    const chips = () => within(screen.getByRole("navigation", { name: "Project status" })).getAllByRole("link");
    expect(chips().map((chip) => chip.textContent)).toEqual(["All (2)", "Active (1)", "On hold (1)"]);
    all.view.unmount();

    // Tapped, the chip shows that many, and the other counts stay put.
    const active = await renderPage({ q: "QUARRY", status: "active" });
    expect(active.names()).toHaveLength(1);
    expect(chips().map((chip) => chip.textContent)).toEqual(["All (2)", "Active (1)", "On hold (1)"]);
    expect(chips()[1]).toHaveAttribute("aria-current", "true");
    active.view.unmount();

    // A status the search finds none of says so instead of disappearing.
    await renderPage({ q: "quarry road" });
    expect(chips().map((chip) => chip.textContent)).toEqual(["All (1)", "Active (0)", "On hold (1)"]);
  });

  it("lands a search on the list and a page turn on its results", async () => {
    const { view } = await renderPage();
    expect(screen.getByRole("search")).toHaveAttribute("action", "/projects#project-list");
    const list = view.container.querySelector("#project-list") as HTMLElement;
    expect(within(list).getByRole("searchbox")).toBeInTheDocument();
    expect(list.querySelector("#project-results")?.querySelector("table")).not.toBeNull();
  });

  it("shows no search, filter or table for a workspace with no projects at all", async () => {
    await renderPage({}, { ...buildLargeDb(), projects: [] });
    expect(screen.getByText(/Create your first project/)).toBeInTheDocument();
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("waits for Apply after a changed order, then sends it with the search and status", async () => {
    await renderPage({ status: "active", q: "Street" });
    const form = screen.getByRole("search") as HTMLFormElement;
    const submit = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener("submit", submit);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "name" } });
    // Arrow keys change a closed list one step at a time, so a change alone may not reload the page.
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(within(form).getByRole("button", { name: "Apply" }));
    expect(submit).toHaveBeenCalledOnce();
    expect(Object.fromEntries(new FormData(form))).toEqual({ status: "active", q: "Street", sort: "name" });
    expect(form.method).toBe("get");
    expect(form).toHaveAttribute("action", "/projects#project-list");
  });

  it("sorts by name across the whole list, not within one page", async () => {
    const { names, table } = await renderPage({ sort: "name" });

    // "Quarry Road Bridge" sorts before every "Street repair", and it is the oldest row.
    expect(names()[0]).toBe("Quarry Road Bridge");
    expect(names()[1]).toBe("Street repair 0000");
    expect(within(table()).getAllByRole("row")).toHaveLength(26);
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("name");
    expect(within(screen.getByRole("navigation", { name: "Project list pages" })).getByRole("link", { name: "Next" }))
      .toHaveAttribute("href", "/projects?sort=name&page=2#project-results");
  });

  it.each<Record<string, string>>([{ sort: "due" }, {}])("leads with what is due across the whole list: %o", async (params) => {
    const { names } = await renderPage(params);
    expect(names().slice(0, 2)).toEqual(["Street repair 0003", "Quarry Road Bridge"]);
  });

  /**
   * Two late projects. One has three items a few years late; the other has one
   * item later still. "Next delivery date" must lead with the older date. Ordering late
   * projects by how many items are late (the "Needs attention" order) puts
   * them the other way round, and the date column then reads out of order.
   */
  it("sorts late projects by their date under Next delivery date, and by how much is late under Needs attention", async () => {
    const db = buildLargeDb();
    db.project_milestones = [
      ...db.project_milestones,
      ...["2020-12-20", "2020-12-21", "2020-12-22"].map((target_date, index) => ({
        id: `late-five-${index}`, project_id: projectId(5), title: `Late item ${index}`, status: "planned", target_date,
      })),
      { id: "late-nine", project_id: projectId(9), title: "Oldest late item", status: "planned", target_date: "2019-01-05" },
    ];
    const expected = ["Street repair 0009", "Street repair 0005", "Street repair 0003", "Quarry Road Bridge"];

    const due = await renderPage({ sort: "due" }, db);
    expect(due.names().slice(0, 4)).toEqual(expected);
    due.view.unmount();

    const attention = await renderPage({}, db);
    const attentionRows = within(attention.table()).getAllByRole("row").slice(1, 3);
    expect(attentionRows[0]).toHaveTextContent("Street repair 0005");
    expect(attentionRows[0]).toHaveTextContent("3 overdue");
    expect(attentionRows[1]).toHaveTextContent("Street repair 0009");
  });

  it("puts a report that needs work after late projects and before projects that are not late", async () => {
    const db = buildLargeDb();
    db.project_milestones = [
      ...db.project_milestones,
      { id: "late", project_id: projectId(9), title: "Late item", status: "planned", target_date: "2019-01-05" },
    ];
    db.reports = [{
      id: "report-1", workspace_id: WS, project_id: projectId(700), title: "Status report", report_type: "project_status",
      status: "draft", updated_at: "2026-05-01T00:00:00.000Z", generated_at: null, latest_artifact_kind: null, metadata_json: {},
    }];
    const { names } = await renderPage({}, db);
    expect(names().slice(0, 3)).toEqual(["Street repair 0009", "Street repair 0700", "Street repair 0003"]);
  });

  it("counts projects once even with several reports and includes all projects, not only the five it shows", async () => {
    const db = buildLargeDb();
    db.reports = Array.from({ length: 7 }, (_, index) => ({
      id: `report-${index}`, workspace_id: WS, project_id: projectId(700 + index), title: `Status report ${index}`,
      report_type: "project_status", status: "draft", updated_at: "2026-05-01T00:00:00.000Z", generated_at: null,
      latest_artifact_kind: null, metadata_json: {},
    }));
    db.reports.push({ ...db.reports[0], id: "second-report" });
    await renderPage({}, db);
    expect(screen.getByText("Projects to review").parentElement).toHaveTextContent("Projects to review7");
    expect(screen.getByText("Showing the first 5")).toBeInTheDocument();
    // Its own section of the page, not a part of "Project list".
    expect(screen.getByRole("heading", { name: "Pending report reviews", level: 2 })).toBeInTheDocument();
  });

  it("does not say it shows only the first few when it shows them all", async () => {
    const db = buildLargeDb();
    db.reports = [{
      id: "report-1", workspace_id: WS, project_id: projectId(700), title: "Status report", report_type: "project_status",
      status: "draft", updated_at: "2026-05-01T00:00:00.000Z", generated_at: null, latest_artifact_kind: null, metadata_json: {},
    }];
    await renderPage({}, db);
    expect(screen.getByText("Projects to review").parentElement).toHaveTextContent("Projects to review1");
    expect(screen.queryByText(/Showing the first/)).toBeNull();
  });

  it("names each fact in the row, where a phone has no header row to read it from", async () => {
    const { table } = await renderPage();
    const headers = within(table()).getAllByRole("columnheader").map((header) => header.textContent);
    expect(screen.getByRole("option", { name: "Next delivery date" })).toHaveValue("due");
    expect(screen.getAllByText("No open delivery dates").length).toBeGreaterThan(0);
    expect(headers).toEqual(["Project", "Next delivery date", "Budget used", "Reports"]);
    for (const row of within(table()).getAllByRole("row").slice(1)) {
      const labels = within(row).getAllByRole("cell").map((cell) => cell.firstElementChild);
      expect(labels.map((label) => label?.textContent)).toEqual(headers.slice(1));
      // Hidden only at the width where the header row appears.
      for (const label of labels) expect(label).toHaveClass("@4xl:hidden");
    }
    expect(table().querySelector("thead")).toHaveClass("hidden", "@4xl:table-header-group");
  });

  /**
   * Safari did not let a table row hold an absolutely placed child. Each
   * project's link then covered the whole list, and the last one took every
   * click. As a table, the project cell has to hold the link; the row must not.
   */
  it("keeps each project's link inside its own row or cell", async () => {
    const { table } = await renderPage();
    for (const row of within(table()).getAllByRole("row").slice(1)) {
      const cell = within(row).getByRole("rowheader");
      expect(within(cell).getByRole("link")).toHaveClass("after:absolute", "after:inset-0");
      expect(row).toHaveClass("relative", "@4xl:static", "@4xl:table-row");
      expect(cell).toHaveClass("@4xl:relative", "@4xl:table-cell");
      expect(cell).not.toHaveClass("relative");
    }
  });

  it("gives the search, sort and status controls one height a thumb can hit", async () => {
    await renderPage();
    for (const control of [
      screen.getByRole("searchbox", { name: "Search projects" }),
      screen.getByRole("combobox", { name: "Sort by" }),
      screen.getByRole("button", { name: "Apply" }),
    ]) expect(control).toHaveClass("h-11", "text-base", "md:text-sm");
    for (const chip of within(screen.getByRole("navigation", { name: "Project status" })).getAllByRole("link")) {
      expect(chip).toHaveClass("min-h-11");
    }
  });

  it.each([
    ["America/Denver", "Updated May 31, 2026 · Created Dec 31, 2025"],
    [null, "Updated Jun 1, 2026 · Created Jan 1, 2026"],
  ])("dates a project on the workspace calendar: %s", async (time_zone, expected) => {
    const { table } = await renderPage(
      { q: "Street repair 0000" },
      { ...buildLargeDb(), workspaces: [{ id: WS, time_zone, home_country_code: "US" }] }
    );
    expect(within(table()).getByText(expected)).toBeInTheDocument();
  });

  it("pages through to the last project and links back", async () => {
    const { names } = await renderPage({ page: "50" });

    expect(names()).toHaveLength(25);
    // Quarry Road Bridge, the oldest, has a date due, so it is on page 1.
    expect(names().at(-1)).toBe("Street repair 1248");
    expect(screen.getByRole("status")).toHaveTextContent("1226 to 1250 of 1250");
    const pages = screen.getByRole("navigation", { name: "Project list pages" });
    expect(within(pages).getByRole("link", { name: "Previous" })).toHaveAttribute("href", "/projects?page=49#project-results");
    expect(within(pages).queryByRole("link", { name: "Next" })).toBeNull();
  });

  it("gives the schedule template tool every match, not one page of them", async () => {
    await renderPage({ status: "on_hold" });
    expect(applierProjects.mock.lastCall?.[0]).toHaveLength(251);
  });
});
