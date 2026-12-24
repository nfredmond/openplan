/**
 * The one-page project fact sheet: what it prints, what it leaves out, how it
 * stays on one page, and who may ask for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const loadProjectAccessMock = vi.fn();
const renderReportPdfMock = vi.fn();
const audit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/programs/api", () => ({
  loadProjectAccess: (...args: unknown[]) => loadProjectAccessMock(...args),
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => audit }));
vi.mock("@/lib/reports/pdf", async (original) => ({
  ...(await original<typeof import("@/lib/reports/pdf")>()),
  renderReportPdf: (...args: unknown[]) => renderReportPdfMock(...args),
}));

import { GET } from "@/app/api/projects/[projectId]/fact-sheet/route";
import { buildProjectFactSheet, type ProjectFactSheetInput } from "@/lib/projects/fact-sheet";
import { BUILTIN_PDF_NOTICE } from "@/lib/reports/pdf";
import { htmlToPdfBlocks } from "@/lib/reports/pdf-text";
import { writeTextPdf } from "@/lib/reports/pdf-writer";

const USER_ID = "22222222-2222-4222-8222-222222222222";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const SOURCE_ID = "55555555-5555-4555-8555-555555555555";

const emptyGeography: ProjectFactSheetInput["geography"] = {
  studyArea: null,
  studyAreaReadState: "ok",
  corridors: [],
  corridorReadState: "ok",
  corridorLimitReached: false,
  marker: null,
  workspaceFallbackLabel: null,
};

const bareInput: ProjectFactSheetInput = {
  agencyName: "Example Transportation Agency",
  project: {
    name: "Main Street safety project",
    summary: null,
    status: "active",
    delivery_phase: "analysis",
    place_label: null,
    estimated_cost_amount: null,
    estimated_cost_currency: null,
    estimated_cost_basis_year: null,
    estimated_cost_source_title: null,
  },
  geography: emptyGeography,
  upcomingDeliverables: [],
  upcomingDeliverableCount: 0,
  generatedAt: "2026-12-24T21:40:00.000Z",
  calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" },
};

const fullInput: ProjectFactSheetInput = {
  ...bareInput,
  project: {
    ...bareInput.project,
    summary: "Rebuild six blocks of Main Street with wider sidewalks.\n\nAdd two signalized crossings near the school.",
    place_label: "Example City",
    estimated_cost_amount: "1250000.00",
    estimated_cost_currency: "USD",
    estimated_cost_basis_year: 2025,
    estimated_cost_source_title: "2025 capital program",
  },
  geography: {
    ...emptyGeography,
    corridors: [
      {
        id: "c1",
        name: "Main Street",
        corridorType: "arterial",
        geometry: { type: "LineString", coordinates: [[-100.02, 40.0], [-100.0, 40.01]] },
      },
    ],
    marker: { latitude: 40.005, longitude: -100.01 },
  },
  upcomingDeliverables: [
    { title: "Draft concept plan", dueDate: "2027-01-15" },
    { title: "Public workshop", dueDate: "2027-02-03" },
    { title: "Final design", dueDate: "2027-06-30" },
  ],
  upcomingDeliverableCount: 3,
};

const count = (text: string, needle: string) => text.split(needle).length - 1;

describe("buildProjectFactSheet", () => {
  it("leaves out every block the record cannot fill and names the gaps in one line", () => {
    const { html } = buildProjectFactSheet(bareInput);

    expect(html).not.toContain("Estimated cost");
    expect(html).not.toContain("Coming up");
    expect(html).not.toContain("<figure");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("Not recorded");
    expect(html).toContain(
      "Not yet recorded for this project: a summary, a location, an estimated cost and deliverables due from today on."
    );
    expect(html).toContain("<strong>Status:</strong> Active &middot; <strong>Phase:</strong> Analysis</p>");
  });

  it("prints each recorded block once, with the amount, price year, source and a zoned date", () => {
    const { html, title } = buildProjectFactSheet(fullInput);

    expect(title).toBe("Main Street safety project fact sheet");
    expect(count(html, "<h2>Estimated cost</h2>")).toBe(1);
    // The money formatter joins the currency code to the figure with a no-break space.
    expect(html).toContain('<p class="amount">USD\u00a01,250,000.00</p>');
    expect(html).toContain("Planning-level estimate. Price year 2025. Source: 2025 capital program.");
    expect(count(html, "<h2>Coming up</h2>")).toBe(1);
    expect(html).toContain("<li><strong>January 15, 2027:</strong> Draft concept plan</li>");
    expect(html).toContain("<li><strong>June 30, 2027:</strong> Final design</li>");
    expect(count(html, "<svg")).toBe(1);
    expect(html).toContain("No streets or place names are shown.");
    expect(html).toContain("1. Main Street.");
    expect(html).toContain('<p class="place">Example City</p>');
    expect(html).toContain("Example Transportation Agency");
    expect(count(html, '<section class="summary">')).toBe(1);
    expect(html).toContain("<p>Add two signalized crossings near the school.</p>");
    expect(html).not.toContain("Not yet recorded");
    // 21:40 UTC is 13:40 on the workspace's clock, and the zone is named.
    expect(html).toContain(
      "From the OpenPlan project record, generated December 24, 2026 at 13:40 (America/Los_Angeles)."
    );
  });

  it("says the price year is missing instead of leaving the amount undated", () => {
    const { html } = buildProjectFactSheet({
      ...fullInput,
      project: { ...fullInput.project, estimated_cost_basis_year: null, estimated_cost_source_title: null },
    });

    expect(html).toContain("Planning-level estimate. Price year not entered.</p>");
    expect(html).not.toContain("Source:");
  });

  it("prints no amount when the recorded estimate cannot be read exactly", () => {
    const { html } = buildProjectFactSheet({
      ...fullInput,
      project: { ...fullInput.project, estimated_cost_amount: "-5" },
    });

    expect(html).toContain("The estimate on the project record could not be read, so no amount is printed.");
    expect(html).not.toContain('class="amount"');
    expect(html).not.toContain("Invalid recorded estimate");
  });

  it("names UTC when the workspace calendar could not be read", () => {
    const { html } = buildProjectFactSheet({ ...bareInput, calendar: null });

    expect(html).toContain("generated December 24, 2026 at 21:40 (UTC, workspace calendar unavailable).");
  });

  it("treats every recorded word as text", () => {
    const { html } = buildProjectFactSheet({
      ...fullInput,
      project: { ...fullInput.project, name: "<script>alert(1)</script>", summary: "Fish & <b>chips</b>" },
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("<p>Fish &amp; &lt;b&gt;chips&lt;/b&gt;</p>");
  });

  describe("one page", () => {
    // A project summary may hold 2,000 characters. This one holds 1,988.
    const longSummary = Array.from({ length: 39 }, () => "Rebuild the street for people walking and rolling.").join(" ");
    const longInput: ProjectFactSheetInput = {
      ...fullInput,
      project: { ...fullInput.project, summary: longSummary },
      upcomingDeliverableCount: 5,
    };
    const mapHeight = (html: string) => Number(/class="drawing" style="height: ([\d.]+)in"/.exec(html)?.[1]);

    it("keeps a long summary whole and cuts the list and the map, not the type", () => {
      const short = buildProjectFactSheet({ ...fullInput, upcomingDeliverableCount: 5 }).html;
      const long = buildProjectFactSheet(longInput).html;

      expect(longSummary.length).toBe(1988);
      expect(long).toContain(`<p>${longSummary}</p>`);
      expect(count(short, "<li>")).toBe(3);
      expect(short).toContain("2 more dated deliverables are on the project record.");
      expect(count(long, "<li>")).toBe(2);
      expect(long).toContain("<li><strong>January 15, 2027:</strong> Draft concept plan</li>");
      expect(long).toContain("3 more dated deliverables are on the project record.");
      expect(mapHeight(long)).toBeLessThan(mapHeight(short));
      expect(mapHeight(long)).toBeGreaterThanOrEqual(1.2);
      for (const html of [short, long]) expect(html).toContain("font: 11pt/1.45");
    });

    it("stays on one page in the built-in writer until the summary nears its limit", () => {
      const pages = (input: ProjectFactSheetInput) => {
        const { html, title } = buildProjectFactSheet(input);
        return writeTextPdf(
          { title, generatedAt: null, blocks: [{ kind: "note", text: BUILTIN_PDF_NOTICE }, ...htmlToPdfBlocks(html)] },
          { pageSize: "letter" }
        ).pageCount;
      };
      const summary = longSummary.slice(0, 1800);

      expect(pages(fullInput)).toBe(1);
      expect(pages({ ...longInput, project: { ...longInput.project, summary } })).toBe(1);
      // Known limit: this writer sets larger type and opens with its own
      // notice, so a summary at the 2,000 character limit runs onto a second
      // page. Nothing is dropped to hide that.
      expect(pages(longInput)).toBe(2);
    });
  });
});

type Call = [string, ...unknown[]];

function fakeClient(options: { user?: boolean; failTable?: string; timeZone?: string | null } = {}) {
  const calls: Record<string, Call[]> = {};
  const rows: Record<string, unknown> = {
    projects: {
      id: PROJECT_ID,
      workspace_id: WORKSPACE_ID,
      name: "Main Street safety project",
      summary: "Rebuild six blocks of Main Street.",
      status: "active",
      delivery_phase: "analysis",
      latitude: 40.005,
      longitude: -100.01,
      estimated_cost_amount: "1250000.00",
      estimated_cost_currency: "USD",
      estimated_cost_basis_year: 2025,
      estimated_cost_source_document_id: SOURCE_ID,
      place_label: "Example City",
    },
    workspaces: { id: WORKSPACE_ID, name: "Example Transportation Agency", time_zone: options.timeZone ?? null, home_country_code: null },
    kb_documents: { id: SOURCE_ID, title: "2025 capital program" },
    project_corridors: [],
    project_deliverables: [{ id: "d1", title: "Draft concept plan", due_date: "2027-01-15" }],
  };
  return {
    calls,
    client: {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: options.user === false ? null : { id: USER_ID } } }) },
      from: (table: string) => {
        const seen = (calls[table] ??= []);
        const failed = options.failTable === table;
        const list = Array.isArray(rows[table]) ? (rows[table] as unknown[]) : [];
        const chain: Record<string, unknown> = {};
        for (const method of ["select", "eq", "neq", "gte", "order", "limit"]) {
          chain[method] = (...args: unknown[]) => {
            seen.push([method, ...args]);
            return chain;
          };
        }
        chain.maybeSingle = async () =>
          failed ? { data: null, error: { message: "read failed" } } : { data: rows[table], error: null };
        chain.then = (resolve: (value: unknown) => unknown) =>
          resolve(failed ? { data: null, count: null, error: { message: "read failed" } } : { data: list, count: list.length, error: null });
        return chain;
      },
    },
  };
}

const params = { params: Promise.resolve({ projectId: PROJECT_ID }) };
const request = (query = "") => new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/fact-sheet${query}`);

describe("GET /api/projects/[projectId]/fact-sheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadProjectAccessMock.mockResolvedValue({
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Main Street safety project" },
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      allowed: true,
      error: null,
    });
    renderReportPdfMock.mockResolvedValue({
      bytes: new Uint8Array([37, 80, 68, 70]),
      engine: "builtin",
      pageCount: 1,
      disclosure: "built-in",
      engineFailure: null,
    });
  });
  afterEach(() => vi.useRealTimers());

  it("refuses a request with no session before checking the project", async () => {
    createClientMock.mockResolvedValue(fakeClient({ user: false }).client);

    expect((await GET(request(), params)).status).toBe(401);
    expect(loadProjectAccessMock).not.toHaveBeenCalled();
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("refuses someone outside the project's workspace before reading any record", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    loadProjectAccessMock.mockResolvedValue({
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Main Street safety project" },
      membership: null,
      allowed: false,
      error: null,
    });

    expect((await GET(request(), params)).status).toBe(403);
    expect(fake.calls).toEqual({});
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("answers 404 for a project that does not exist", async () => {
    createClientMock.mockResolvedValue(fakeClient().client);
    loadProjectAccessMock.mockResolvedValue({ project: null, membership: null, error: null });

    expect((await GET(request(), params)).status).toBe(404);
  });

  it("rejects an unknown format and a malformed id without opening the database", async () => {
    expect((await GET(request("?format=docx"), params)).status).toBe(400);
    const badId = await GET(new NextRequest("http://localhost/api/projects/nope/fact-sheet"), {
      params: Promise.resolve({ projectId: "nope" }),
    });
    expect(badId.status).toBe(400);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("gives a member the PDF, read from this project and workspace only", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);

    const response = await GET(request(), params);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="fact-sheet-main-street-safety-project.pdf"');
    expect(response.headers.get("x-openplan-pdf-engine")).toBe("builtin");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(loadProjectAccessMock).toHaveBeenCalledWith(fake.client, PROJECT_ID, USER_ID, "programs.read");
    const filters = (table: string) => fake.calls[table].filter(([method]) => method !== "select" && method !== "order" && method !== "limit");
    expect(filters("projects")).toEqual([["eq", "id", PROJECT_ID], ["eq", "workspace_id", WORKSPACE_ID]]);
    expect(filters("project_corridors")).toEqual([["eq", "project_id", PROJECT_ID], ["eq", "workspace_id", WORKSPACE_ID]]);
    expect(filters("kb_documents")).toEqual([["eq", "id", SOURCE_ID], ["eq", "workspace_id", WORKSPACE_ID]]);
    expect(filters("project_deliverables").slice(0, 2)).toEqual([["eq", "project_id", PROJECT_ID], ["neq", "status", "complete"]]);
    const [html, options] = renderReportPdfMock.mock.calls[0] as [string, { format: string }];
    expect(options.format).toBe("Letter");
    expect(html).toContain("Example Transportation Agency");
    expect(html).toContain("Source: 2025 capital program.");
    expect(html).toContain("<li><strong>January 15, 2027:</strong> Draft concept plan</li>");
    expect(audit.info).toHaveBeenCalledWith(
      "project_fact_sheet_generated",
      expect.objectContaining({ projectId: PROJECT_ID, workspaceId: WORKSPACE_ID, userId: USER_ID, format: "pdf", engine: "builtin" })
    );
  });

  it("counts a deliverable as coming up from today on the workspace calendar", async () => {
    // 03:00 UTC on December 25 is still December 24 in Los Angeles.
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
    const fake = fakeClient({ timeZone: "America/Los_Angeles" });
    createClientMock.mockResolvedValue(fake.client);

    const response = await GET(request("?format=html"), params);

    expect(fake.calls.project_deliverables).toContainEqual(["gte", "due_date", "2026-12-24"]);
    expect(await response.text()).toContain("generated December 24, 2026 at 19:00 (America/Los_Angeles).");
  });

  it("serves the web page sandboxed and never calls the PDF renderer", async () => {
    createClientMock.mockResolvedValue(fakeClient().client);

    const response = await GET(request("?format=html"), params);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toBe("sandbox");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toContain("<h1>Main Street safety project</h1>");
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each(["projects", "workspaces", "project_corridors", "project_deliverables", "kb_documents"])(
    "makes no sheet when the %s read fails",
    async (failTable) => {
      // The calendar read shares the workspaces table and falls back to UTC by design.
      createClientMock.mockResolvedValue(fakeClient({ failTable }).client);

      const response = await GET(request(), params);

      expect(response.status).toBe(500);
      expect((await response.json()).error).toMatch(/^The fact sheet was not made because the .+ could not be read\. Try again\.$/);
      expect(renderReportPdfMock).not.toHaveBeenCalled();
    }
  );
});
