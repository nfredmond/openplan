vi.mock("server-only", () => ({}));
import { render, screen, within } from "@testing-library/react";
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
  loadCurrentWorkspaceMembership: async () => ({
    membership: { workspace_id: WS },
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
  const cardNames = () => [...view.container.querySelectorAll("h3.module-record-title")].map((node) => node.textContent);
  const table = () => view.container.querySelector("#portfolio-table") as HTMLElement;
  return { fake, view, cardNames, table };
}

afterEach(() => vi.clearAllMocks());

describe("a workspace with 1,250 projects", () => {
  it("is set up so one unpaged read would be cut short", () => {
    expect(PROJECT_COUNT).toBeGreaterThan(FAKE_POSTGREST_MAX_ROWS);
  });

  it("reports the true total, shows 25 cards, and keeps the header figures whole", async () => {
    const { view, cardNames } = await renderPage();

    const total = [...view.container.querySelectorAll(".figure-row-item")].find((node) => node.textContent?.includes("Projects"));
    expect(total?.textContent).toContain("1250");
    expect(screen.getByRole("link", { name: "All (1250)" })).toHaveAttribute("href", "/projects");
    expect(cardNames()).toHaveLength(25);
    expect(screen.getByRole("status")).toHaveTextContent("1 to 25 of 1250");
    // The one RTP-linked project is the oldest, on the last page. The figure counts it anyway.
    const rtp = [...view.container.querySelectorAll(".figure-row-item")].find((node) => node.textContent?.includes("RTP-linked"));
    expect(rtp?.textContent).toContain("1");

    const pages = screen.getByRole("navigation", { name: "Project list pages" });
    expect(within(pages).getByText("Page 1 of 50")).toBeInTheDocument();
    expect(within(pages).getByRole("link", { name: "Next" })).toHaveAttribute("href", "/projects?page=2");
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

  it("starts the independent reads together instead of one after another", async () => {
    const { fake } = await renderPage();
    // Requests are recorded as they are sent. Import history and reports go out
    // before the project list's second page; read one after another, all four
    // `projects` pages would come first.
    expect(fake.queries.slice(0, 4).map((query) => query.table)).toEqual([
      "projects", "project_portfolio_import_batches", "reports", "projects",
    ]);
  });

  it("finds the oldest project by part of its name, in the cards and the table, with its next due date", async () => {
    const { cardNames, table, view } = await renderPage({ q: "quarry road" });

    expect(cardNames()).toEqual(["Quarry Road Bridge"]);
    expect(within(table()).getByRole("link", { name: "Quarry Road Bridge" })).toBeInTheDocument();
    expect(within(table()).getByText("Bridge type selection")).toBeInTheDocument();
    expect(within(table()).getByText(/2099/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 1250 projects");
    // Another workspace's project with a matching name never appears.
    expect(view.container.textContent).not.toContain("another workspace");
    // The search box keeps what was typed, and the status links carry it.
    expect(screen.getByRole("searchbox", { name: "Search projects" })).toHaveValue("quarry road");
    expect(screen.getByRole("link", { name: "On Hold (251)" })).toHaveAttribute("href", "/projects?status=on_hold&q=quarry+road");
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
    expect(row).toHaveTextContent("of the project budget");
    expect(row).not.toHaveTextContent("—");
    expect(table().textContent).not.toContain("than one page can summarize");
    // The milestone read went past the first 1,000 rows.
    const milestonePages = fake.queries
      .filter((query) => query.table === "project_milestones")
      .flatMap((query) => query.ops.filter((op) => op.verb === "range").map((op) => op.args[0]));
    expect(milestonePages).toContain(1000);
  });

  it("searches the summary too, and combines with the status filter", async () => {
    const both = await renderPage({ q: "QUARRY" });
    expect(both.cardNames()).toEqual(["Street repair 0007", "Quarry Road Bridge"]);
    both.view.unmount();

    const held = await renderPage({ q: "QUARRY", status: "on_hold" });
    expect(held.cardNames()).toEqual(["Quarry Road Bridge"]);
    expect(held.view.container.querySelector('input[type="hidden"][name="status"]')).toHaveValue("on_hold");
    expect(screen.getByRole("link", { name: "Clear search" })).toHaveAttribute("href", "/projects?status=on_hold");
  });

  it("says when a search matches nothing, differently from an empty workspace, and offers a way back", async () => {
    await renderPage({ q: "zzz-no-such-project", sort: "name" });

    const empty = screen.getByText(/No project matches "zzz-no-such-project"\./);
    expect(within(empty).getByRole("link", { name: "Clear search" })).toHaveAttribute("href", "/projects?sort=name");
    expect(screen.queryByText(/Create your first project/i)).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Project list pages" })).toBeNull();
    // The table's empty text is about a workspace with no projects, which this is not.
    expect(screen.queryByText(/No projects to summarize yet/)).toBeNull();
    expect(document.querySelector("#portfolio-table")).toBeNull();
  });

  it("names the status when a search finds nothing under it, and both clear links keep the status", async () => {
    // "Quarry Road Bridge" exists, on hold. Under Active the search finds nothing.
    await renderPage({ q: "quarry road", status: "active" });

    expect(screen.getByText(/No active project matches "quarry road"\./)).toBeInTheDocument();
    const clears = screen.getAllByRole("link", { name: "Clear search" });
    expect(clears).toHaveLength(2);
    for (const link of clears) expect(link).toHaveAttribute("href", "/projects?status=active");
    expect(screen.queryByRole("link", { name: "Clear filter" })).toBeNull();
  });

  it("still shows the table for a workspace with no projects at all", async () => {
    const { table } = await renderPage({}, { ...buildLargeDb(), projects: [] });
    expect(within(table()).getByText(/No projects to summarize yet/)).toBeInTheDocument();
  });

  it("sorts by name across the whole list, not within one page", async () => {
    const { cardNames, table } = await renderPage({ sort: "name" });

    // "Quarry Road Bridge" sorts before every "Street repair", and it is the oldest row.
    expect(cardNames()[0]).toBe("Quarry Road Bridge");
    expect(cardNames()[1]).toBe("Street repair 0000");
    expect(within(table()).getAllByRole("row")[1]).toHaveTextContent("Quarry Road Bridge");
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("name");
    expect(within(screen.getByRole("navigation", { name: "Project list pages" })).getByRole("link", { name: "Next" }))
      .toHaveAttribute("href", "/projects?sort=name&page=2");
  });

  it("sorts by next due across the whole list, and the default table leads with it too", async () => {
    const due = await renderPage({ sort: "due" });
    expect(due.cardNames().slice(0, 2)).toEqual(["Street repair 0003", "Quarry Road Bridge"]);
    due.view.unmount();

    // Default order: cards stay most recently updated first, the table leads with what is due.
    const plain = await renderPage();
    expect(plain.cardNames()[0]).toBe("Street repair 0000");
    const rows = within(plain.table()).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Street repair 0003");
    expect(rows[2]).toHaveTextContent("Quarry Road Bridge");
    expect(rows).toHaveLength(51);
    expect(within(plain.table()).getByText(/This table shows the first 50 of 1250 projects\./)).toBeInTheDocument();
  });

  /**
   * Two late projects. One has three items a few years late; the other has one
   * item later still. "Next due" must lead with the older date. Ordering late
   * projects by how many items are late (the "Needs attention" order) puts
   * them the other way round, and the date column then reads out of order.
   */
  it("sorts late projects by their date under Next due, and by how much is late under Needs attention", async () => {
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
    expect(due.cardNames().slice(0, 4)).toEqual(expected);
    const dueRows = within(due.table()).getAllByRole("row").slice(1, 5);
    expected.forEach((name, index) => expect(dueRows[index]).toHaveTextContent(name));
    due.view.unmount();

    const attention = await renderPage({}, db);
    const attentionRows = within(attention.table()).getAllByRole("row").slice(1, 3);
    expect(attentionRows[0]).toHaveTextContent("Street repair 0005");
    expect(attentionRows[0]).toHaveTextContent("3 overdue");
    expect(attentionRows[1]).toHaveTextContent("Street repair 0009");
  });

  it("pages through to the last project and links back", async () => {
    const { cardNames } = await renderPage({ page: "50" });

    expect(cardNames()).toHaveLength(25);
    expect(cardNames().at(-1)).toBe("Quarry Road Bridge");
    expect(screen.getByRole("status")).toHaveTextContent("1226 to 1250 of 1250");
    const pages = screen.getByRole("navigation", { name: "Project list pages" });
    expect(within(pages).getByRole("link", { name: "Previous" })).toHaveAttribute("href", "/projects?page=49");
    expect(within(pages).queryByRole("link", { name: "Next" })).toBeNull();
  });

  it("gives the schedule template tool every match, not one page of them", async () => {
    await renderPage({ status: "on_hold" });
    expect(applierProjects.mock.lastCall?.[0]).toHaveLength(251);
  });
});
