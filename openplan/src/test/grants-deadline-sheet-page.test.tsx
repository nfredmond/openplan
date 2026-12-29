import { cleanup, render, screen, within } from "@testing-library/react";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The award deadline sheet as a planner gets it: the real page and the real
 * route over one fake database that applies the filters, the order and the page
 * range it is asked for, so the workspace and the completeness are tested too.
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

import AwardDeadlinesPage from "@/app/(app)/grants/deadlines/page";
import { GET } from "@/app/api/funding-awards/deadline-sheet/route";

const WS = "22222222-2222-4222-8222-222222222222";
const OTHER_WS = "33333333-3333-4333-8333-333333333333";
type Row = Record<string, unknown>;
type Db = Record<string, Row[]>;

/** What this server returns at most, whatever range was asked for. */
const SERVER_CAP = 200;

function fakeClient(db: Db, failures: Record<string, string> = {}, user: { id: string } | null = { id: "user-1" }) {
  const projectOf = (row: Row) => db.projects.find((project) => project.id === row.project_id);
  const valueOf = (row: Row, column: string) =>
    column.startsWith("projects.") ? projectOf(row)?.[column.slice("projects.".length)] : row[column];
  return {
    auth: { getUser: async () => ({ data: { user } }) },
    from(table: string) {
      const tests: Array<(row: Row) => boolean> = [];
      let order = "id";
      let range: [number, number] = [0, Infinity];
      const read = () => {
        if (failures[table]) return { data: null, error: { message: failures[table], code: "42501" } };
        const rows = (db[table] ?? [])
          .filter((row) => tests.every((test) => test(row)))
          .sort((left, right) => (String(left[order]) < String(right[order]) ? -1 : 1))
          .slice(range[0], Math.min(range[1] + 1, range[0] + SERVER_CAP));
        const milestonesOf = (row: Row) => (db.project_milestones ?? []).filter((item) => item.funding_award_id === row.id);
        return { data: rows.map((row) => ({ ...row, projects: projectOf(row) ?? null, project_milestones: milestonesOf(row) })), error: null };
      };
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { tests.push((row) => valueOf(row, column) === value); return query; },
        order: (column: string) => { order = column; return query; },
        range: (from: number, to: number) => { range = [from, to]; return query; },
        maybeSingle: async () => { const { data, error } = read(); return { data: data?.[0] ?? null, error }; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(read()).then(resolve),
      };
      return query;
    },
  };
}

const at = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

function awardRow(id: string, overrides: Row = {}): Row {
  return {
    id, workspace_id: WS, project_id: "p1", title: `Award ${id}`, awarded_amount: 100000, match_amount: 25000,
    match_posture: "secured", currency_code: null, obligation_due_at: null, obligated_on: null,
    expenditure_deadline_at: null, spending_status: "active", closure_basis: null, closed_at: null,
    risk_flag: "none", latest_handoff_revision_id: null, current_handoff_revision_id: null, notes: "Internal note",
    ...overrides,
  };
}

function database(): Db {
  return {
    workspaces: [{ id: WS, time_zone: "America/Los_Angeles", home_country_code: "US" }],
    projects: [
      { id: "p1", workspace_id: WS, name: "Main Street" },
      { id: "p2", workspace_id: OTHER_WS, name: "Foreign project" },
    ],
    funding_awards: [
      awardRow("late", { obligation_due_at: at(-10), risk_flag: "watch" }),
      awardRow("soon", { obligation_due_at: at(30), awarded_amount: 50000 }),
      awardRow("spend", { obligated_on: "2026-05-02", expenditure_deadline_at: at(60) }),
      awardRow("spent", { spending_status: "fully_spent", expenditure_deadline_at: at(60), closed_at: at(-90) }),
      awardRow("undated"),
      awardRow("notice", { latest_handoff_revision_id: "r1", current_handoff_revision_id: "r1", current_terms: { state: "issued" }, currency_code: "USD", obligation_due_at: at(-10) }),
      awardRow("foreign", { workspace_id: OTHER_WS, project_id: "p2", obligation_due_at: at(-10) }),
    ],
    project_milestones: [],
  };
}

function use(db: Db, failures: Record<string, string> = {}) {
  createClientMock.mockResolvedValue(fakeClient(db, failures));
}

async function csv() {
  const response = await GET(new NextRequest("http://localhost/api/funding-awards/deadline-sheet"));
  return { response, lines: response.ok ? (await response.text()).trimEnd().split("\n") : [] };
}

async function renderPage(months?: string) {
  render(await AwardDeadlinesPage({ searchParams: Promise.resolve({ months }) }));
}

/** The awards in one list, without its heading and total rows. */
const listed = (name: string) =>
  within(screen.getByRole("table", { name })).getAllByRole("rowheader")
    .map((cell) => cell.textContent)
    .filter((text) => text?.startsWith("Award "));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  membershipMock.mockResolvedValue({ membership: { workspace_id: WS, role: "viewer" }, workspace: { name: "Valley Agency" } });
});

describe("award deadline sheet page and file", () => {
  it("shows this workspace's awards by deadline, with totals, and prints as one sheet", async () => {
    use(database());
    await renderPage();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Award deadline sheet");
    expect(listed("Must be obligated")).toEqual(["Award late", "Award soon"]);
    expect(listed("Must be spent")).toEqual(["Award spend"]);
    expect(listed("Check award conditions")).toEqual(["Award notice"]);
    expect(listed("No open deadline recorded")).toEqual(["Award undated"]);
    expect(document.body.textContent).not.toMatch(/Foreign|Internal note|Award spent/);

    const rows = within(screen.getByRole("table", { name: "Must be obligated" })).getAllByRole("row");
    expect(rows[1]).toHaveClass("grid", "@4xl:table-row");
    for (const label of ["Amount", "Match", "Obligate by"]) {
      expect(within(rows[1]).getByText(label)).toHaveClass("@4xl:hidden");
    }
    expect(rows[3]).toHaveClass("grid", "@4xl:table-row");
    expect(rows[1]).toHaveTextContent("Overdue");
    expect(rows[1]).toHaveTextContent("Watch");
    expect(rows[2]).not.toHaveTextContent("Overdue");
    expect(rows[3]).toHaveTextContent("Total (USD)Amount$150,000Match$50,000");
    expect(screen.getByRole("link", { name: "Award notice" })).toHaveAttribute("href", "/grants/award-conditions?awardId=notice");
    // The shared print rules apply to a sheet directly inside the page.
    expect(document.querySelector(".module-page > .safety-print-sheet table")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Print" })).toBeInTheDocument();
  });

  it("offers the file its route serves, with the same awards", async () => {
    use(database());
    await renderPage();
    const { response, lines } = await csv();
    expect(screen.getByRole("link", { name: "Download all open awards (CSV)" })).toHaveAttribute("href", "/api/funding-awards/deadline-sheet");
    expect(response.headers.get("content-disposition")).toMatch(/openplan-valley-agency-award-deadlines-\d{4}-\d{2}-\d{2}\.csv/);
    expect(lines).toHaveLength(6);
    expect(lines.join("\n")).not.toMatch(/foreign|Internal note|Award spent/i);
  });

  it("narrows to the months picked and says how many come later", async () => {
    const db = database();
    db.funding_awards.push(awardRow("far", { expenditure_deadline_at: at(150) }));
    use(db);
    await renderPage("3");
    expect(listed("Must be spent")).toEqual(["Award spend"]);
    expect(screen.getByText("1 more due later.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "3 months" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "12 months" })).toHaveAttribute("href", "/grants/deadlines?months=12");
  });

  it("keeps a pending notice's award on its own overdue date", async () => {
    const db = database();
    db.funding_awards.push(awardRow("pending", { latest_handoff_revision_id: "r2", obligation_due_at: at(-10) }));
    use(db);
    await renderPage();

    expect(listed("Must be obligated")).toEqual(["Award late", "Award pending", "Award soon"]);
    expect(listed("Check award conditions")).toEqual(["Award notice"]);
    const row = screen.getByRole("link", { name: "Award pending" }).closest("tr");
    expect(row).toHaveTextContent("Overdue");
    // The notice is not in effect, so the award is still in the register's dollars on the page and in the file.
    expect(row).toHaveTextContent("$100,000");
    expect(screen.getByRole("link", { name: "Award pending" })).toHaveAttribute("href", "/grants/award-conditions?awardId=pending");
    const line = (await csv()).lines.find((text) => text.includes("Award pending"));
    expect(line).toMatch(/^Must be obligated,Main Street,Award pending,100000,USD,25000,\d{4}-\d{2}-\d{2},.*,Yes$/);
  });

  it("states the same currency on the page and in the file", async () => {
    use(database());
    await renderPage();
    expect(screen.getByRole("link", { name: "Award late" }).closest("tr")).toHaveTextContent("$100,000");
    expect((await csv()).lines.find((line) => line.includes("Award late"))).toContain("Award late,100000,USD,25000,");
  });

  it("lists a rescinded award as rescinded, and makes no sheet when an award's terms cannot be read", async () => {
    const db = database();
    db.funding_awards.push(awardRow("gone", { latest_handoff_revision_id: "r3", current_handoff_revision_id: "r3", currency_code: "USD", current_terms: { state: "rescinded" } }));
    use(db);
    await renderPage();
    expect(listed("Check award conditions")).toEqual(["Award notice"]);
    expect(listed("Rescinded by the funder")).toEqual(["Award gone"]);
    expect(within(screen.getByRole("table", { name: "Rescinded by the funder" })).queryByText(/Total/)).toBeNull();
    expect((await csv()).lines.find((line) => line.includes("Award gone"))).toMatch(/^Rescinded by the funder,.*,Rescinded,/);

    cleanup();
    db.funding_awards.at(-1)!.current_terms = null;
    await renderPage();
    expect(screen.getByText("No deadline sheet")).toBeInTheDocument();
    expect((await csv()).response.ok).toBe(false);
  });

  it("says a zero match may be a blank, except on current terms", async () => {
    const db = database();
    const zero = { match_amount: 0, match_posture: "partial" };
    Object.assign(db.funding_awards.find((row) => row.id === "notice")!, zero);
    db.funding_awards.push(awardRow("zero", zero));
    use(db);
    await renderPage();

    const cells = (name: string) => screen.getByRole("link", { name }).closest("tr")!.querySelectorAll("td");
    expect(cells("Award zero")[2]).toHaveTextContent(/^Match\$0\.00 or not entered$/);
    expect(cells("Award notice")[2]).toHaveTextContent(/^Match\$0$/);
    const totals = (name: string) => within(screen.getByRole("table", { name })).getAllByRole("row").at(-1);
    expect(totals("No open deadline recorded")).toHaveTextContent("Total (USD)Amount$200,000Match$25,0001 at $0.00 or not entered");
    expect(totals("Check award conditions")).toHaveTextContent(/^Total \(USD\)Amount\$100,000Match\$0$/);
    expect((await csv()).lines.find((line) => line.includes("Award zero"))).toContain(",$0.00 or not entered,");
  });

  it("says in the file that its obligation days are UTC days when no time zone is set", async () => {
    const db = database();
    use(db);
    expect((await csv()).lines[0]).toContain(",Obligation due,Obligated on,");

    // No saved zone and no home country: the calendar falls back to UTC.
    db.workspaces = [{ id: WS, time_zone: null, home_country_code: null }];
    await renderPage();
    expect(screen.getByText(/UTC, no workspace time zone set/)).toBeInTheDocument();
    expect((await csv()).lines[0]).toContain(",Obligation due (UTC),Obligated on,");
  });

  it("counts a completed obligation milestone as obligated", async () => {
    const db = database();
    const milestone = { milestone_type: "obligation", actual_date: "2026-11-02" };
    db.project_milestones = [
      { ...milestone, funding_award_id: "late", status: "complete" },
      { ...milestone, funding_award_id: "soon", status: "scheduled" },
    ];
    use(db);
    await renderPage();
    expect(listed("Must be obligated")).toEqual(["Award soon"]);
    expect((await csv()).lines.find((line) => line.includes("Award late"))).toContain(",2026-11-02,");
  });

  it("reads past the server's row limit", async () => {
    const db = database();
    db.funding_awards = Array.from({ length: 450 }, (_, index) => awardRow(String(index).padStart(3, "0")));
    use(db);
    expect((await csv()).lines).toHaveLength(451);
  });

  it.each(["funding_awards", "workspaces"])("makes no sheet and no file when %s fails to read", async (table) => {
    use(database(), { [table]: "permission denied" });
    await renderPage();
    const { response } = await csv();

    expect(screen.getByRole("alert")).toHaveTextContent("no sheet was made");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("link", { name: /CSV/ })).toBeNull();
    expect(document.body.textContent).not.toContain("permission denied");
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("no sheet was made") });
    expect(audit.info).not.toHaveBeenCalled();
  });

  it("says there are no open awards", async () => {
    const db = database();
    db.funding_awards = [];
    use(db);
    await renderPage();
    expect(screen.getByText("No open awards")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("refuses a visitor who is signed out or has no workspace", async () => {
    createClientMock.mockResolvedValue(fakeClient(database(), {}, null));
    expect((await csv()).response.status).toBe(401);
    await expect(renderPage()).rejects.toThrow("redirect:/sign-in");

    use(database());
    membershipMock.mockResolvedValue({ membership: undefined, workspace: null });
    expect((await csv()).response.status).toBe(404);
    await renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Grant workspace required");
  });
});
