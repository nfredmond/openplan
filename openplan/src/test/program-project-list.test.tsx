import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeProgramTables } from "./helpers/fake-program-tables";

const createClientMock = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { GET } from "@/app/api/programs/[programId]/projects.csv/route";
import { ProgramProjectList } from "@/components/programs/program-project-list";
import { programProjectTotalText, type ProgramProjectRow } from "@/lib/programs/project-list";
import { readProgramProjectRows } from "@/lib/programs/project-list-read";

const uuid = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = uuid("1", 1);
const WORKSPACE = uuid("2", 1);
const PROGRAM = { id: uuid("3", 1), workspace_id: WORKSPACE, project_id: uuid("8", 1), title: "2027 TIP: Región Norte" };
/** 130 linked projects, so ids go out in more than one request, plus one whose project is gone. */
const LINKED = Array.from({ length: 130 }, (_, index) => uuid("8", index + 1));
const GONE = uuid("9", 1);

let db: ReturnType<typeof fakeProgramTables>;

const project = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  workspace_id: WORKSPACE,
  name: `Project ${Number(id.slice(-12))}`,
  status: "active",
  delivery_phase: "programming",
  estimated_cost_amount: null,
  estimated_cost_currency: null,
  estimated_cost_basis_year: null,
  ...over,
});

beforeEach(() => {
  db = fakeProgramTables(
    {
      programs: [{ ...PROGRAM }],
      workspace_members: [{ workspace_id: WORKSPACE, user_id: USER, role: "viewer" }],
      projects: LINKED.map((id, index) =>
        index === 1
          ? project(id, {
              name: "=Bridge, north",
              estimated_cost_amount: "1250000.50",
              estimated_cost_currency: "USD",
              estimated_cost_basis_year: 2026,
            })
          : project(id)
      ),
      program_links: [...LINKED, GONE].map((linked_id, index) => ({
        id: `link-${String(index).padStart(3, "0")}`,
        program_id: PROGRAM.id,
        link_type: "project_record",
        linked_id,
      })),
      project_rtp_cycle_links: [
        { id: "a", workspace_id: WORKSPACE, project_id: LINKED[1], portfolio_role: "constrained", rtp_cycles: { title: "2050 RTP" } },
        { id: "b", workspace_id: WORKSPACE, project_id: LINKED[1], portfolio_role: "illustrative", rtp_cycles: { title: "2045 RTP" } },
      ],
    },
    USER
  );
  createClientMock.mockResolvedValue(db.client);
});

const download = () =>
  GET(new NextRequest(`http://localhost/api/programs/${PROGRAM.id}/projects.csv`), {
    params: Promise.resolve({ programId: PROGRAM.id }),
  });
const readRows = async () => {
  const { data } = await readProgramProjectRows(db.client as never, PROGRAM);
  return data ?? [];
};

describe("a program's project table and file", () => {
  it("put the same projects in the table and the file, the primary project once", async () => {
    render(<ProgramProjectList canEdit programId={PROGRAM.id} rows={await readRows()} />);
    const response = await download();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="2027-tip-region-norte-projects.csv"');
    const lines = (await response.text()).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Project,Status,Phase,Estimated cost,Currency,Price year,Regional plan");
    expect(lines.slice(1)).toHaveLength(131);
    expect(within(screen.getByRole("table")).getAllByRole("row").slice(1)).toHaveLength(131);
    // Text is quoted and cannot run as a formula. The cost keeps its cents.
    expect(lines).toContain(
      `"'=Bridge, north",Active,Programming,1250000.50,USD,2026,2045 RTP (Illustrative); 2050 RTP (Constrained)`
    );
    expect(lines).toContain(
      "Project 1,Active,Programming,Not recorded,Not recorded,Not recorded,Not found in a plan here"
    );
    expect(lines.at(-1)).toMatch(/^Project not found,Unknown/);
  });

  it("shows a recorded cost with its price year and never shows a blank one as zero", async () => {
    render(<ProgramProjectList canEdit programId={PROGRAM.id} rows={await readRows()} />);

    const priced = screen.getByRole("link", { name: "=Bridge, north" }).closest("tr");
    expect(priced).toHaveTextContent("1,250,000.50");
    expect(priced).toHaveTextContent("2026 prices");
    const blank = screen.getByRole("link", { name: "Project 1" }).closest("tr");
    expect(blank).toHaveTextContent("Not recorded");
    expect(blank).not.toHaveTextContent("0.00");
    expect(screen.getByText(/^Total for the 1 of 131 projects with a recorded cost: .*1,250,000\.50 in 2026 prices$/)).toBeInTheDocument();
  });

  it("says a recorded cost is invalid in the file as well as the table", async () => {
    db.tables.projects[1].estimated_cost_amount = "-5";
    render(<ProgramProjectList canEdit programId={PROGRAM.id} rows={await readRows()} />);

    expect(screen.getByRole("link", { name: "=Bridge, north" }).closest("tr")).toHaveTextContent("Invalid recorded estimate");
    expect(await (await download()).text()).toContain('north",Active,Programming,Invalid recorded estimate,USD,2026,');
  });

  it.each(["program_links", "projects", "project_rtp_cycle_links"])(
    "returns an error and no file when the %s read fails",
    async (table) => {
      db.fail(table, "select");

      const response = await download();

      expect(response.status).toBe(500);
      expect(response.headers.get("content-disposition")).toBeNull();
      expect((await response.json()).error).toContain("no file was made");
    }
  );

  it("refuses a person outside the workspace", async () => {
    db.tables.workspace_members.length = 0;
    expect((await download()).status).toBe(403);
  });
});

describe("the total under the table", () => {
  const row = (cost: string | null, priceYear: number | null = 2026, currency: string | null = "USD"): ProgramProjectRow => ({
    id: String(Math.random()), found: true, name: "P", status: "Active", phase: "Design", plans: "",
    cost, priceYear: cost ? priceYear : null, currency: cost ? currency : null,
  });

  it("adds costs that share a price year, to the cent", () => {
    expect(programProjectTotalText([row("0.10"), row("0.20")])).toMatch(/^Total: USD\s0\.30 in 2026 prices$/);
  });

  it.each([
    ["price years differ", [row("10"), row("10", 2027)]],
    ["a price year is not recorded", [row("10"), row("10", null)]],
    ["no price year is recorded", [row("10", null), row("10", null)]],
    ["currencies differ", [row("10"), row("10", 2026, "CAD")]],
  ])("gives no total when %s", (_name, rows) => {
    expect(programProjectTotalText(rows)).toBe("No total. The costs do not share one recorded price year and currency.");
  });

  it("says nothing when no cost is recorded", () => {
    expect(programProjectTotalText([row(null)])).toBeNull();
  });
});
