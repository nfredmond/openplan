import { cleanup, render, screen, within } from "@testing-library/react";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The project status report as a planner gets it: the real page and the real
 * route over one fake database that applies the filters, the order and the page
 * range it is asked for, so the scope and the completeness are under test too.
 */

const createClientMock = vi.fn();
const membershipMock = vi.fn();
const audit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => membershipMock(...args),
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => audit }));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));

import ProjectStatusReportPage from "@/app/(app)/reports/project-status/page";
import { decisionsSince } from "@/lib/projects/status-report";
import { GET } from "@/app/api/projects/export/status/route";

const WS = "22222222-2222-4222-8222-222222222222";
const OTHER_WS = "33333333-3333-4333-8333-333333333333";
type Row = Record<string, unknown>;
type Db = Record<string, Row[]>;

/** What this server returns at most, whatever range was asked for. */
const SERVER_CAP = 400;

function fakeClient(db: Db, failures: Record<string, string> = {}, user: { id: string } | null = { id: "user-1" }) {
  const valueOf = (row: Row, column: string) =>
    column.startsWith("projects.")
      ? db.projects.find((project) => project.id === row.project_id)?.[column.slice("projects.".length)]
      : row[column];
  return {
    auth: { getUser: async () => ({ data: { user } }) },
    from(table: string) {
      const tests: Array<(row: Row) => boolean> = [];
      const orders: string[] = [];
      let range: [number, number] = [0, Infinity];
      let embedsProject = false;
      const read = () => {
        if (failures[table]) return { data: null, error: { message: failures[table], code: "42501" } };
        const rows = (db[table] ?? []).filter((row) => tests.every((test) => test(row)));
        rows.sort((left, right) => {
          for (const column of orders) {
            const a = String(left[column] ?? ""), b = String(right[column] ?? "");
            if (a !== b) return a < b ? -1 : 1;
          }
          return 0;
        });
        const page = rows.slice(range[0], Math.min(range[1] + 1, range[0] + SERVER_CAP));
        return {
          data: embedsProject
            ? page.map((row) => ({ ...row, projects: db.projects.find((project) => project.id === row.project_id) }))
            : page,
          error: null,
        };
      };
      const query = {
        select: (columns: string) => {
          if (table === "project_decisions") expect(columns).toBe("id, title, status, impact_summary, decided_at, projects!inner(id, name, workspace_id)");
          embedsProject = columns.includes("projects!inner(");
          return query;
        },
        eq: (column: string, value: unknown) => { tests.push((row) => valueOf(row, column) === value); return query; },
        in: (column: string, values: unknown[]) => { tests.push((row) => values.includes(valueOf(row, column))); return query; },
        order: (column: string) => { orders.push(column); return query; },
        range: (from: number, to: number) => { range = [from, to]; return query; },
        limit: (count: number) => { range = [0, count - 1]; return query; },
        maybeSingle: async () => { const { data, error } = read(); return { data: data?.[0] ?? null, error }; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(read()).then(resolve),
      };
      return query;
    },
  };
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const pid = (index: number) => `p-${String(index).padStart(3, "0")}`;

/** Sixty projects here and one elsewhere. P0 is late, P1 has a budget, P2 is a formula. */
function sixty(): Db {
  const projects = Array.from({ length: 60 }, (_, index) => ({
    id: pid(index), workspace_id: WS, name: `Project ${String(index).padStart(2, "0")}`, status: "active",
    delivery_phase: "delivery", updated_at: "2026-12-01T12:00:00Z", budget_amount: null as string | null,
  }));
  projects[1].budget_amount = "100000.00";
  projects[2].name = "=HYPERLINK(\"x\")";
  projects.push({ ...projects[0], id: "foreign", workspace_id: OTHER_WS, name: "Foreign project" });
  return {
    workspaces: [{ id: WS, time_zone: "America/New_York", home_country_code: "US" }],
    projects,
    project_deliverables: [],
    active_project_milestones: [
      { id: "m1", project_id: pid(0), title: "Design approval", status: "scheduled", target_date: day(-5) },
      { id: "m2", project_id: "foreign", title: "Foreign milestone", status: "scheduled", target_date: day(-5) },
    ],
    active_project_submittals: [],
    billing_invoice_records: [],
    // More entries than one server page: a short read would come out under $25,000.
    project_spend_entries: Array.from({ length: 1000 }, (_, index) => ({
      id: `s-${String(index).padStart(4, "0")}`, project_id: pid(1), deliverable_id: null, amount: "25.00", entry_date: "2026-01-01",
    })),
    client_invoices: [],
    project_decisions: [],
  };
}

function use(db: Db, failures: Record<string, string> = {}) {
  createClientMock.mockResolvedValue(fakeClient(db, failures));
}

async function csv() {
  const response = await GET(new NextRequest("http://localhost/api/projects/export/status"));
  return { response, lines: response.ok ? (await response.text()).trimEnd().split("\n") : [] };
}

async function renderReport(since?: string) {
  render(await ProjectStatusReportPage({ searchParams: Promise.resolve({ since }) }));
}

const bodyRows = (name: string) => within(screen.getByRole("table", { name })).getAllByRole("row").slice(1);

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  membershipMock.mockResolvedValue({ membership: { workspace_id: WS, role: "viewer" }, workspace: { name: "Valley Agency" } });
});

describe("project status report", () => {
  it("holds every project of this workspace, and no other, on the page and in the file", async () => {
    use(sixty());
    await renderReport();
    const { lines, response } = await csv();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Project status report");
    expect(bodyRows("All projects")).toHaveLength(60);
    expect(lines).toHaveLength(61);
    expect(document.body.textContent).not.toContain("Foreign");
    expect(lines.join("\n")).not.toContain("Foreign");
    expect(response.headers.get("content-disposition")).toMatch(/openplan-valley-agency-project-status-\d{4}-\d{2}-\d{2}\.csv/);
    expect(screen.getByRole("link", { name: "Download CSV" })).toHaveAttribute("href", "/api/projects/export/status");
  });

  it("dates the sheet with the day alone, and names UTC only when the workspace has no zone", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
    use(sixty());
    await renderReport();
    // 03:00 UTC on December 25 is still the 24th in New York.
    expect(screen.getByText("Valley Agency · December 24, 2026")).toBeInTheDocument();
    cleanup();

    use({ ...sixty(), workspaces: [{ id: WS, time_zone: null, home_country_code: null }] });
    await renderReport();
    expect(screen.getByText("Valley Agency · December 25, 2026 (UTC)")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/time zone/i);
  });

  it("puts late work first and gives the page and the file the same figures", async () => {
    use(sixty());
    await renderReport();
    const { lines } = await csv();

    const late = bodyRows("Projects with overdue work");
    expect(late).toHaveLength(1);
    expect(late[0]).toHaveTextContent("Project 00");
    expect(late[0]).toHaveTextContent("Design approval");
    expect(within(late[0]).getAllByRole("cell").map((cell) => cell.textContent).slice(2, 4)).toEqual(["1", "1"]);
    expect(lines.find((line) => line.startsWith("Project 00,"))).toContain(`,Design approval,${day(-5)},1,1,`);

    const budgeted = bodyRows("All projects").find((row) => row.textContent?.includes("Project 01"))!;
    expect(budgeted).toHaveTextContent("$100,000");
    expect(budgeted).toHaveTextContent("$25,000");
    expect(budgeted).toHaveTextContent("25%");
    expect(lines.find((line) => line.startsWith("Project 01,"))).toContain(",None,None,0,0,100000,25000,,25,Project budget,2026-12-01,");
  });

  it("lists a project whose only late work is a project invoice, on the page and in the file", async () => {
    const db = sixty();
    db.billing_invoice_records = [
      { id: "i1", workspace_id: WS, project_id: pid(7), invoice_number: "R-7", status: "submitted", due_date: day(-9) },
      { id: "i2", workspace_id: WS, project_id: pid(7), invoice_number: "R-8", status: "draft", due_date: day(-30) },
      { id: "i3", workspace_id: WS, project_id: pid(7), invoice_number: "R-6", status: "paid", due_date: day(-40) },
    ];
    use(db);
    await renderReport();
    const { lines } = await csv();
    const late = bodyRows("Projects with overdue work").find((row) => row.textContent?.includes("Project 07"))!;
    expect(late).toHaveTextContent("Invoice R-7");
    expect(within(late).getAllByRole("cell").map((cell) => cell.textContent).slice(2, 4)).toEqual(["1", "1"]);
    expect(lines.find((line) => line.startsWith("Project 07,"))).toContain(`,Invoice R-7,${day(-9)},1,1,`);
  });

  it("never prints zero late items when project invoices could not be read", async () => {
    use(sixty(), { billing_invoice_records: "connection reset" });
    await renderReport();
    const { lines } = await csv();
    expect(document.body.textContent).toContain("project invoices");
    expect(lines.find((line) => line.startsWith("Project 07,"))).toContain("Not available: This workspace's project invoices could not be read");
  });

  it("says a project has no budget in a few words, with one explanation for the table", async () => {
    const db = sixty();
    db.project_spend_entries.push({ id: "z", project_id: pid(3), deliverable_id: null, amount: "40.50", entry_date: "2026-01-01" });
    use(db);
    await renderReport();
    const { lines } = await csv();
    // The number columns stay empty, and the spending is still there.
    expect(lines.find((line) => line.startsWith("Project 03,"))).toContain(",0,0,,40.5,,,No budget entered,2026-12-01,");

    const row = bodyRows("All projects").find((entry) => entry.textContent?.includes("Project 03"))!;
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent).slice(4, 7)).toEqual(["No budget entered", "$40.50", "—"]);
    const table = screen.getByRole("table", { name: "All projects" });
    expect(within(table.parentElement!).getAllByText("Used needs a budget for the project or for every deliverable.")).toHaveLength(1);
  });

  it("measures deliverable budgets against their own spending, and still shows all the project spent", async () => {
    const db = sixty();
    db.project_deliverables = [
      { id: "d1", project_id: pid(4), title: "Curb ramps", status: "in_progress", due_date: null, budget_amount: "36500.00", percent_complete: null },
    ];
    db.project_spend_entries.push(
      { id: "y1", project_id: pid(4), deliverable_id: "d1", amount: "3650.00", entry_date: "2026-01-01" },
      { id: "y2", project_id: pid(4), deliverable_id: null, amount: "153265.75", entry_date: "2026-01-01" },
    );
    use(db);
    await renderReport();
    const { lines } = await csv();

    const row = bodyRows("All projects").find((entry) => entry.textContent?.includes("Project 04"))!;
    const cells = within(row).getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells.slice(4, 6)).toEqual(["$36,500", "$156,915.75"]);
    expect(cells[6]).toBe("10%of the deliverable budgetsLeaves out $153,265.75 not linked to a deliverable");
    expect(lines[0]).toContain("Budget,Spent to date,Spent outside any deliverable,Percent used,Budget basis");
    expect(lines.find((line) => line.startsWith("Project 04,"))).toContain(",36500,156915.75,153265.75,10,Deliverable budgets,");
  });

  it("says why, in the file and on the page, when spending could not be read", async () => {
    use(sixty(), { project_spend_entries: "permission denied" });
    await renderReport();
    const { lines } = await csv();
    expect(lines[1].split("\"Not available: This workspace's direct spend ledgers could not be read")).toHaveLength(6);
    expect(screen.queryByText("No budget entered")).toBeNull();
  });

  it("names each figure's column in its own cell, for a phone where the headings are not shown", async () => {
    use(sixty());
    await renderReport();
    const headings = within(screen.getByRole("table", { name: "All projects" })).getAllByRole("columnheader").map((cell) => cell.textContent);
    const labels = within(bodyRows("All projects")[0]).getAllByRole("cell").map((cell) => cell.getAttribute("data-label"));
    expect(labels).toEqual(headings.slice(1));
  });

  it("neutralizes a project name a spreadsheet would run", async () => {
    use(sixty());
    const { lines } = await csv();
    expect(lines.some((line) => line.startsWith("\"'=HYPERLINK(\"\"x\"\")\""))).toBe(true);
  });

  it("says a column is not available, with the reason and never a zero, when its records fail to read", async () => {
    use(sixty(), { active_project_milestones: "permission denied" });
    await renderReport();
    const { lines } = await csv();

    const cells = within(bodyRows("All projects")[0]).getAllByRole("cell").map((cell) => cell.textContent ?? "");
    expect(cells[1]).toMatch(/^Not available.*milestones could not be read/);
    expect(cells.slice(2, 4)).toEqual(["Not available", "Not available"]);
    const reason = "\"Not available: This workspace's milestones could not be read, so this is unavailable rather than zero.\"";
    expect(lines[1].split(reason)).toHaveLength(5);
    expect(screen.getByRole("alert")).toHaveTextContent("project milestones");
    expect(screen.queryByRole("table", { name: "Projects with overdue work" })).toBeNull();
  });

  it("makes no page table and no file when the project list fails to read", async () => {
    use(sixty(), { projects: "permission denied" });
    await renderReport();
    const { response } = await csv();

    expect(screen.getByRole("alert")).toHaveTextContent("no report was made");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("link", { name: "Download CSV" })).toBeNull();
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("no report was made") });
    expect(audit.info).not.toHaveBeenCalled();
  });

  it("refuses above 500 projects instead of cutting the list", async () => {
    const db = sixty();
    db.projects = Array.from({ length: 501 }, (_, index) => ({ ...db.projects[5], id: pid(index) }));
    use(db);
    await renderReport();
    const { response } = await csv();
    expect(screen.getByRole("alert")).toHaveTextContent("This workspace has 501");
    expect(response.status).toBe(409);

    db.projects.pop();
    expect((await csv()).lines).toHaveLength(501);
  });

  it("lists decisions that are waiting and those decided in the period, without the rationale", async () => {
    const db = sixty();
    const decision = { project_id: pid(4), status: "approved", decided_at: null as string | null, rationale: "Internal reasoning" };
    db.project_decisions = [
      { ...decision, id: "d1", title: "Choose the crossing type", status: "proposed" },
      // 02:00 UTC on the 11th is the evening of the 10th on this workspace's calendar.
      { ...decision, id: "d2", title: "Adopt the scope", decided_at: "2026-11-11T02:00:00+00:00" },
      { ...decision, id: "d3", title: "Drop the detour", status: "rejected", decided_at: "2026-11-10T02:00:00+00:00" },
      { ...decision, id: "d4", title: "Accept the memo", created_at: "2026-11-20T12:00:00+00:00" },
      { ...decision, id: "d5", title: "Foreign decision", project_id: "foreign" },
      // A decision recorded as a day on a UTC calendar remains in the period in New York.
      { ...decision, id: "d6", title: "Extend the route", decided_at: "2026-11-10T00:00:00Z",
        impact_summary: `[OpenPlan decision v1 d6 2026-11-10 ${Date.parse("2026-11-10T00:00:00Z")}]\nPrivate` },
    ];
    use(db);
    await renderReport("2026-11-10");

    const items = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem").map((item) => item.textContent);
    expect(items("Waiting for a decision")).toEqual(["Choose the crossing typeProject 04"]);
    expect(items("Decided since Nov 10, 2026")).toEqual([
      "Adopt the scopeProject 04 · Approved · Nov 10, 2026",
      "Extend the routeProject 04 · Approved · Nov 10, 2026",
      "Accept the memoProject 04 · Approved · Date not recorded",
    ]);
    expect(document.body.textContent).not.toContain("Internal reasoning");
    expect(document.body.textContent).not.toContain("Foreign");
    expect(screen.getByLabelText("Decided since")).toHaveValue("2026-11-10");
  });

  it("starts 30 days before today when no real date is asked for", () => {
    expect(decisionsSince(undefined, "2026-12-24")).toBe("2026-11-24");
    expect(decisionsSince("2026-02-31", "2026-12-24")).toBe("2026-11-24");
    expect(decisionsSince("soon", "2026-12-24")).toBe("2026-11-24");
    expect(decisionsSince("2026-02-28", "2026-12-24")).toBe("2026-02-28");
  });

  it("keeps the project tables when the decisions fail to read, and says so", async () => {
    use(sixty(), { project_decisions: "permission denied" });
    await renderReport();
    expect(screen.getByRole("alert")).toHaveTextContent("project decisions");
    expect(screen.getByText("Decisions could not be read.")).toBeInTheDocument();
    expect(screen.queryByText("None", { selector: "article:last-child p" })).toBeNull();
    expect(bodyRows("All projects")).toHaveLength(60);
  });

  it("refuses a visitor who is signed out or has no workspace", async () => {
    createClientMock.mockResolvedValue(fakeClient(sixty(), {}, null));
    expect((await csv()).response.status).toBe(401);
    await expect(renderReport()).rejects.toThrow("redirect:/sign-in");

    use(sixty());
    membershipMock.mockResolvedValue({ membership: undefined, workspace: null });
    expect((await csv()).response.status).toBe(404);
  });
});
