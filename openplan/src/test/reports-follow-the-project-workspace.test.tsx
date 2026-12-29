import { render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, ME, P1, P2, P_B, REPORT_A, TEAMMATE, WS_A, WS_B, type Db } from "./helpers/fake-my-work-tables";
import ReportsPage from "@/app/(app)/reports/page";

const { client, current, packets, creator } = vi.hoisted(() => ({
  client: vi.fn(), current: vi.fn(), packets: vi.fn(), creator: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => { throw Error("redirect"); } }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: client }));
vi.mock("@/lib/workspaces/current", () => ({ loadCurrentWorkspaceMembership: current }));
vi.mock("@/lib/reports/packet-freshness-loader", async (original) => ({
  ...await original<typeof import("@/lib/reports/packet-freshness-loader")>(),
  loadReportPacketFreshness: packets,
}));
vi.mock("@/components/cartographic/cartographic-selection-link", () => ({
  CartographicSelectionLink: ({ href, children, className }: ComponentPropsWithoutRef<"a">) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/reports/report-creator", () => ({
  ReportCreator: (props: unknown) => { creator(props); return <button>Start a report</button>; },
}));

const when = "2026-10-09T10:15:00Z";
const sentinel = "PRIVATE_DATABASE_DIAGNOSTIC";
const name = "Lake Valley Transit";
const linkedTitle = "West connector board packet";

function fixture(role = "member"): Db {
  const report = { workspace_id: WS_A, project_id: P1, id: REPORT_A, title: linkedTitle,
    report_type: "project_status", status: "draft", updated_at: when, created_at: when };
  return {
    workspaces: [{ id: WS_A, name }, { id: WS_B, name: "Elsewhere" }],
    workspace_members: [
      { workspace_id: WS_B, user_id: ME, role: "owner" },
      { workspace_id: WS_A, user_id: TEAMMATE, role: "owner" },
      { workspace_id: WS_A, user_id: ME, role },
    ],
    projects: [
      { id: P_B, workspace_id: WS_B, name: "Elsewhere project" },
      { id: P2, workspace_id: WS_A, name: "East connector" },
      { id: P1, workspace_id: WS_A, name: "West connector" },
    ],
    reports: [
      { ...report, id: "other", workspace_id: WS_B, project_id: P_B, title: "Elsewhere report" },
      { ...report, id: "east", project_id: P2, title: "East connector packet" },
      report,
    ],
    runs: [
      { id: "east-run", workspace_id: WS_B, title: "Elsewhere run", created_at: when },
      { id: "west-run", workspace_id: WS_A, title: "West run", created_at: when },
    ],
    safety_crash_ingests: [
      { id: "west", workspace_id: WS_A, project_id: P1, status: "ready", created_at: when },
      { id: "east", workspace_id: WS_A, project_id: P2, status: "ready", created_at: when },
    ],
    modeling_claim_decisions: [], county_runs: [],
  };
}

type Intercept = NonNullable<Parameters<typeof createFakeSupabase>[2]>;

async function visit(db: Db, requested: string | string[] = P1, intercept?: Intercept) {
  const fake = createFakeSupabase(db, {}, intercept);
  const projections: Record<string, string[]> = {};
  client.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
    from(table: string) {
      return { select(columns: string) {
        (projections[table] ??= []).push(columns.trim());
        return fake.client.from(table).select(columns);
      } };
    },
  });
  const page = await ReportsPage({ searchParams: Promise.resolve({ projectId: requested }) });
  const view = render(page);
  return { ...fake, projections, view };
}

function withheld(missing: boolean) {
  expect(screen.getByRole("heading", { name: "Project reports unavailable" })).toBeInTheDocument();
  expect(screen.getByText(missing ? /Check the project link/ : /could not verify the project/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open projects" })).toHaveAttribute("href", "/projects");
  expect(document.body.textContent).not.toMatch(/Elsewhere|West connector|Lake Valley|No reports yet|PRIVATE_DATABASE_DIAGNOSTIC/);
  expect(current).not.toHaveBeenCalled();
  expect(packets).not.toHaveBeenCalled();
  expect(creator).not.toHaveBeenCalled();
}

describe("Reports reached through an authorized project in a different workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    current.mockResolvedValue({ membership: { workspace_id: WS_B, role: "owner" }, workspace: { name: "Elsewhere" } });
    packets.mockResolvedValue({ entries: [], failures: [] });
  });

  it("reads only the linked project and the caller's owning membership before selecting its report", async () => {
    const { projections, queries, view } = await visit(fixture(), [" " + P1 + " ", P_B]);
    expect(current).not.toHaveBeenCalled();
    expect(projections.projects).toEqual(["id, workspace_id", "workspace_id, name, id, updated_at, jurisdiction_context, place_label, place_country_code, place_subdivision_code"]);
    expect(projections.workspace_members).toEqual(["workspace_id, user_id, role, workspaces(id, name)"]);
    expect(queries[0]).toEqual({ table: "projects", ops: [{ verb: "eq", args: ["id", P1] }, { verb: "maybeSingle", args: [] }] });
    expect(queries[1]).toEqual({ table: "workspace_members", ops: [
      { verb: "eq", args: ["workspace_id", WS_A] }, { verb: "eq", args: ["user_id", ME] }, { verb: "maybeSingle", args: [] },
    ] });
    for (const query of queries.slice(2)) {
      const workspaceColumn = query.table === "workspaces" ? "id" : "workspace_id";
      expect(query.ops, query.table).toContainEqual({ verb: "eq", args: [workspaceColumn, WS_A] });
      if (["reports", "projects", "safety_crash_ingests"].includes(query.table)) {
        expect(query.ops).toContainEqual({ verb: "eq", args: [query.table === "projects" ? "id" : "project_id", P1] });
      }
    }
    expect(Object.keys(projections).sort()).toEqual(["county_runs", "modeling_claim_decisions", "projects", "reports", "runs", "safety_crash_ingests", "workspace_members", "workspaces"]);
    expect(projections.workspaces).toEqual([expect.stringContaining("time_zone")]);
    expect(projections.runs).toEqual(["id, workspace_id, project_id, title, created_at"]);
    expect(projections.county_runs[0]).toContain("id, workspace_id, run_name");
    expect(projections.modeling_claim_decisions[0]).toContain("county_run_id, claim_status");
    expect(projections.safety_crash_ingests[0]).toBe("id, source_label, created_at, crash_count, geocoded_count");
    expect(creator).toHaveBeenCalledWith(expect.objectContaining({
      initialProjectId: P1,
      projects: [expect.objectContaining({ id: P1, workspace_id: WS_A })],
      runs: [expect.objectContaining({ id: "west-run", workspace_id: WS_A })],
      safetyIngestOptionsByProject: { [P1]: [expect.objectContaining({ id: "west" })] },
    }));
    expect(packets).toHaveBeenCalledWith(expect.anything(), { workspaceId: WS_A, reportIds: [REPORT_A] });
    expect(screen.getByRole("link", { name: "Return to project" })).toHaveAttribute("href", "/projects/" + P1);
    expect(screen.getByText(/Project reports in Lake Valley Transit/)).toBeInTheDocument();
    expect(view.container).toHaveTextContent(linkedTitle);
    expect(view.container.textContent).not.toMatch(/Elsewhere|East connector/);
    const links = Array.from(view.container.querySelectorAll<HTMLAnchorElement>(".module-filter-rail a, .module-record-row"));
    expect(links.length).toBeGreaterThan(9);
    for (const link of links) expect(new URL(link.href).searchParams.get("projectId")).toBe(P1);
  });

  it("uses the linked workspace viewer role even when the active workspace grants owner access", async () => {
    const { view } = await visit(fixture("viewer"));
    expect(view.container).toHaveTextContent(linkedTitle);
    expect(creator).not.toHaveBeenCalled();
    view.unmount();
    const db = fixture("viewer");
    db.reports = [];
    await visit(db);
    expect(screen.getByText("No reports yet")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Create your first report/);
    expect(screen.queryByRole("link", { name: "Create a report" })).toBeNull();
    expect(creator).not.toHaveBeenCalled();
  });

  it("repeats both scopes and both sort keys on every page of the older schema", async () => {
    let calls = 0;
    const { projections, queries } = await visit(fixture(), P1, (answer, query) =>
      query.table === "reports" && calls++ === 0 ? { data: null, error: { message: "column engagement_campaign_id does not exist" } } : answer);
    expect(calls).toBe(3);
    expect(projections.reports[0]).toContain("engagement_campaign_id");
    for (const projection of projections.reports) {
      expect(projection).toContain("id, workspace_id, project_id, rtp_cycle_id, title, report_type");
      expect(projection).not.toContain("metadata_json");
      expect(projection).toContain("projects(id, name)");
    }
    expect(projections.reports.slice(1).every((p) => !p.includes("engagement_campaign_id"))).toBe(true);
    const pages = queries.filter((q) => q.table === "reports");
    for (const [i, { ops }] of pages.entries()) {
      const offset = i === 2 ? 1 : 0;
      expect(ops).toEqual([
        { verb: "eq", args: ["workspace_id", WS_A] }, { verb: "eq", args: ["project_id", P1] },
        { verb: "order", args: ["updated_at", { ascending: false }] }, { verb: "order", args: ["id", { ascending: false }] },
        { verb: "range", args: [offset, offset + 499] },
      ]);
    }
    expect(packets).toHaveBeenCalledWith(expect.anything(), { workspaceId: WS_A, reportIds: [REPORT_A] });
  });

  it.each(["", "not-a-project", "  "])("rejects a malformed project link %j without falling back to another workspace", async (id) => {
    const { queries } = await visit(fixture(), id);
    withheld(true);
    expect(queries).toEqual([]);
  });

  it.each(["deleted", "revoked", "unknown role", "member error", "project error", "throws", "wrong user",
    "wrong workspace", "wrong project", "invalid owner", "missing name", "ambiguous workspace", "foreign name"])(
    "stops before reading a registry for %s", async (problem) => {
      const db = fixture(problem === "unknown role" ? "neighbour" : "member");
      if (problem === "deleted") db.projects = db.projects.filter((row) => row.id !== P1);
      if (problem === "revoked") db.workspace_members.pop();
      if (problem === "missing name") db.workspaces[0].name = "";
      const { queries } = await visit(db, P1, (answer, { table }) => {
        if (table === "projects") {
          if (problem === "project error") return { ...answer, error: { message: sentinel } };
          if (problem === "invalid owner") return { ...answer, data: [{ id: P1, workspace_id: "" }] };
          if (problem === "wrong project") return { ...answer, data: [{ id: P2, workspace_id: WS_A }] };
        }
        if (table === "workspace_members") {
          if (problem === "member error") return { ...answer, error: { message: sentinel } };
          if (problem === "throws") throw new Error(sentinel);
          const member = { ...db.workspace_members[2], workspaces: db.workspaces[0] };
          if (problem === "wrong user") return { ...answer, data: [{ ...member, user_id: TEAMMATE }] };
          if (problem === "wrong workspace") return { ...answer, data: [{ ...member, workspace_id: WS_B }] };
          if (problem === "ambiguous workspace") return { ...answer, data: [{ ...member, workspaces: db.workspaces }] };
          if (problem === "foreign name") return { ...answer, data: [{ ...member, workspaces: db.workspaces[1] }] };
        }
        return answer;
      });
      withheld(["deleted", "revoked", "unknown role"].includes(problem));
      expect(queries.some((q) => q.table === "reports")).toBe(false);
    },
  );

  it.each(["missing project", "changed project", "moved project", "extra choice", "stale choice", "stale report",
    "wrong project", "foreign report", "missing page", "late failure", "throw"])(
    "withholds the form and every partial finding on %s", async (problem) => {
      const db = fixture();
      let projectReads = 0;
      await visit(db, P1, (answer, { table, range }) => {
        if (table === "projects" && ++projectReads === 2) {
          if (problem === "missing project") return { data: [], error: null };
          // Keep the requested project first. A check of only the first row
          // must not let a second project appear in the report form.
          if (problem === "extra choice") return { data: [db.projects[2], db.projects[1]], error: null };
          if (problem === "changed project") return { data: [db.projects[1]], error: null };
          if (problem === "moved project") return { data: [{ ...db.projects[2], workspace_id: WS_B }], error: null };
          if (problem === "stale choice") return { ...answer, error: { message: sentinel } };
        }
        if (table === "reports" && range?.from === 0) {
          if (problem === "stale report") return { ...answer, error: { message: sentinel } };
          if (problem === "foreign report") return { ...answer, data: [{ ...db.reports[2], workspace_id: WS_B }] };
          if (problem === "wrong project") return { ...answer, data: [db.reports[1]] };
        }
        if (table === "reports" && range?.from === 1) {
          if (problem === "late failure") return { data: null, error: { message: sentinel } };
          if (problem === "missing page") return { data: null, error: null };
          if (problem === "throw") throw new Error(sentinel);
        }
        return answer;
      });
      expect(projectReads).toBe(2);
      withheld(false);
    },
  );
});
