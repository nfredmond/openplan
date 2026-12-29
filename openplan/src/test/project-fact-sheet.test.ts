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
    estimated_cost_source_document_id: null,
    estimated_cost_source_title: null,
  },
  geography: emptyGeography,
  upcoming: [],
  upcomingCount: 0,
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
    estimated_cost_source_document_id: SOURCE_ID,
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
  upcoming: [
    { title: "Draft concept plan", dueDate: "2027-01-15" },
    { title: "Public workshop", dueDate: "2027-02-03" },
    { title: "Final design", dueDate: "2027-06-30" },
  ],
  upcomingCount: 3,
};

const count = (text: string, needle: string) => text.split(needle).length - 1;

/** The words under the map: those the stylesheet sets beside the picture, then those in the page itself. */
const captionOf = (html: string) => {
  const found = /<figcaption data-drawing-note="([^"]*)">([^<]*)<\/figcaption>/.exec(html);
  return { note: found?.[1] ?? null, text: found?.[2] ?? null };
};

const rectangle = {
  type: "Polygon",
  coordinates: [[[-100.02, 40.0], [-100.0, 40.0], [-100.0, 40.01], [-100.02, 40.01], [-100.02, 40.0]]],
};
const studyArea = (source: string, shape: "boundary" | "extent") => ({
  source,
  kind: null,
  ref: null,
  label: "Main Street study area",
  countryCode: null,
  subdivisionCode: null,
  bbox: shape === "extent" ? { minLon: -100.02, minLat: 40.0, maxLon: -100.0, maxLat: 40.01 } : null,
  geometry: shape === "boundary" ? rectangle : null,
});

describe("buildProjectFactSheet", () => {
  it("leaves out every block the record cannot fill and names the gaps in one line", () => {
    const { html } = buildProjectFactSheet(bareInput);

    expect(html).not.toContain("Estimated cost");
    expect(html).not.toContain("Coming up");
    expect(html).not.toContain("<figure");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("Not recorded");
    expect(html).toContain(
      "Not yet recorded for this project: a summary, a location, an estimated cost and a milestone or deliverable due from today on."
    );
    expect(html).toContain("<strong>Status:</strong> Active &middot; <strong>Phase:</strong> Analysis</p>");
  });

  it("prints each recorded block once, with the amount, price year, source and a zoned date", () => {
    const { html, title } = buildProjectFactSheet(fullInput);

    expect(title).toBe("Main Street safety project fact sheet");
    expect(count(html, "<h2>Estimated cost</h2>")).toBe(1);
    expect(html).toContain('<p class="amount">$1,250,000</p>');
    expect(html).toContain("Planning-level estimate. Price year 2025. Source: 2025 capital program.");
    expect(count(html, "<h2>Coming up</h2>")).toBe(1);
    expect(html).toContain("<li><strong>January 15, 2027:</strong> Draft concept plan</li>");
    expect(html).toContain("<li><strong>June 30, 2027:</strong> Final design</li>");
    expect(count(html, "<svg")).toBe(1);
    expect(captionOf(html)).toEqual({
      note: "North is up. Streets are not shown. Scale bar: 200 m (660 ft). The dot marks the project site.",
      text: "Corridor: 1. Main Street.",
    });
    expect(html).toContain('.map figcaption::before { content: attr(data-drawing-note) " "; }');
    expect(html).toContain('<p class="place">Example City</p>');
    expect(html).toContain("Example Transportation Agency");
    expect(count(html, '<section class="summary">')).toBe(1);
    expect(html).toContain("<p>Add two signalized crossings near the school.</p>");
    expect(html).not.toContain("Not yet recorded");
    // A handout carries the day alone, on the workspace's calendar.
    expect(html).toContain("From the OpenPlan project record, December 24, 2026.</p>");
  });

  it("writes cents only when the estimate has them, and keeps the code of another currency", () => {
    const amount = (estimated_cost_amount: string, estimated_cost_currency: string) =>
      /<p class="amount">([^<]*)<\/p>/.exec(
        buildProjectFactSheet({ ...fullInput, project: { ...fullInput.project, estimated_cost_amount, estimated_cost_currency } }).html
      )?.[1];

    expect(amount("1840000", "USD")).toBe("$1,840,000");
    expect(amount("1840000.50", "USD")).toBe("$1,840,000.50");
    // "$" alone would not say whose dollars. The formatter joins the code with a no-break space.
    expect(amount("1840000.00", "CAD")).toBe("CAD\u00a01,840,000");
  });

  it("says the price year is missing instead of leaving the amount undated", () => {
    const { html } = buildProjectFactSheet({
      ...fullInput,
      project: { ...fullInput.project, estimated_cost_basis_year: null },
    });

    expect(html).toContain("Planning-level estimate. Price year not entered. Source: 2025 capital program.</p>");
  });

  it("never prints an amount as if its source were only left off", () => {
    const sheet = (project: Partial<ProjectFactSheetInput["project"]>) =>
      buildProjectFactSheet({ ...fullInput, project: { ...fullInput.project, ...project } }).html;

    expect(sheet({ estimated_cost_source_document_id: null, estimated_cost_source_title: null })).toContain(
      "Planning-level estimate. Price year 2025. Source not recorded.</p>"
    );
    // A source is linked, but its title did not come back.
    for (const title of [null, "  "]) {
      expect(sheet({ estimated_cost_source_title: title })).toContain(
        "Planning-level estimate. Price year 2025. Source document could not be read.</p>"
      );
    }
  });

  describe("map caption", () => {
    const withGeography = (geography: Partial<ProjectFactSheetInput["geography"]>) =>
      buildProjectFactSheet({ ...fullInput, geography: { ...emptyGeography, ...geography } }).html;
    const unreadableCorridor = { id: "c9", name: "Oak Avenue", corridorType: null, geometry: null };

    it("says a study area was drawn by hand in four words, not in the report's caveats", () => {
      const html = withGeography({ studyArea: studyArea("drawn", "boundary") });

      expect(captionOf(html)).toEqual({
        note: "North is up. Streets are not shown. Scale bar: 200 m (660 ft).",
        text: "Study area drawn by hand.",
      });
    });

    it("says a study area came from an uploaded file", () => {
      expect(captionOf(withGeography({ studyArea: studyArea("uploaded_file", "boundary") })).text).toBe(
        "Study area from an uploaded file."
      );
    });

    it("adds nothing for a searched place, whose name already prints under the title", () => {
      const searched = { ...studyArea("tigerweb", "boundary"), ref: "0600000" };

      expect(captionOf(withGeography({ studyArea: searched })).text).toBe("");
    });

    it("explains the dashed box and the missing corridors of an extent-only area", () => {
      const html = withGeography({
        studyArea: studyArea("drawn", "extent"),
        corridors: [unreadableCorridor, { ...unreadableCorridor, id: "c10" }],
        corridorLimitReached: true,
      });

      expect(captionOf(html)).toEqual({
        note: "North is up. Streets are not shown. Scale bar: 200 m (660 ft). The dashed box is the extent, not the boundary.",
        text: "Study area drawn by hand. Not every corridor is shown.",
      });
    });

    it("says so when the project has more corridors than the map draws", () => {
      const corridors = fullInput.geography.corridors;

      expect(captionOf(withGeography({ corridors, corridorLimitReached: true })).text).toBe(
        "Corridor: 1. Main Street. Not every corridor is shown."
      );
      expect(captionOf(withGeography({ corridors })).text).toBe("Corridor: 1. Main Street.");
      expect(captionOf(withGeography({ corridors: [...corridors, unreadableCorridor] })).text).toBe(
        "Corridor: 1. Main Street. Not every corridor is shown."
      );
    });

    it("never prints the report's own words or a coordinate under the map", () => {
      const sheets = [
        buildProjectFactSheet(fullInput).html,
        withGeography({ studyArea: studyArea("drawn", "boundary") }),
        withGeography({ studyArea: studyArea("uploaded_file", "boundary") }),
        withGeography({ studyArea: studyArea("drawn", "extent"), corridors: [unreadableCorridor], corridorLimitReached: true }),
        withGeography({ studyArea: { ...studyArea("other", "boundary"), label: null }, marker: fullInput.geography.marker }),
      ];

      for (const html of sheets) {
        const { note, text } = captionOf(html);
        expect(html).not.toMatch(/packet/i);
        expect(`${note} ${text}`).not.toMatch(/°|identity|resolved|coordinates/);
        expect(`${note} ${text}`.length).toBeLessThan(200);
      }
    });

    it("leaves the words about the picture out of a PDF made without the picture", () => {
      const words = htmlToPdfBlocks(
        withGeography({ ...fullInput.geography, studyArea: studyArea("drawn", "extent") })
      )
        .map((block) => ("text" in block ? block.text : ""))
        .join(" ");

      expect(words).toContain("Study area drawn by hand. Corridor: 1. Main Street.");
      expect(words).not.toMatch(/North is up|Streets|Scale bar|dashed box|The dot/);
    });
  });

  it("breaks a long unspaced word, such as a file name, inside its column", () => {
    const { html } = buildProjectFactSheet({
      ...fullInput,
      project: {
        ...fullInput.project,
        estimated_cost_source_title: "2026_Regional_Transportation_Improvement_Program_Final.xlsx",
      },
    });

    expect(html).toContain("Source: 2026_Regional_Transportation_Improvement_Program_Final.xlsx.");
    expect(html).toMatch(/\.sheet \{[^}]*overflow-wrap: anywhere;[^}]*\}/);
    // The facts column may shrink to the page instead of to its longest word.
    expect(html).toContain("grid-template-columns: 3.5in minmax(0, 1fr);");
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

  it("names UTC, and no setting, when the workspace has no zone or its calendar could not be read", () => {
    // 03:00 UTC on December 25 is the evening of the 24th across the Americas.
    for (const calendar of [null, { timeZone: "UTC", source: "utc_fallback" as const }]) {
      const { html } = buildProjectFactSheet({ ...bareInput, generatedAt: "2026-12-25T03:00:00.000Z", calendar });

      expect(html).toContain("From the OpenPlan project record, December 25, 2026 (UTC).</p>");
      expect(html).not.toMatch(/time zone|calendar unavailable/);
    }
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
      upcomingCount: 5,
    };
    const mapHeight = (html: string) => Number(/class="drawing" style="height: ([\d.]+)in"/.exec(html)?.[1]);

    it("keeps a long summary whole and cuts the list and the map, not the type", () => {
      const short = buildProjectFactSheet({ ...fullInput, upcomingCount: 5 }).html;
      const long = buildProjectFactSheet(longInput).html;

      expect(longSummary.length).toBe(1988);
      expect(long).toContain(`<p>${longSummary}</p>`);
      expect(count(short, "<li>")).toBe(3);
      expect(short).toContain('<p class="more">2 more are due later.</p>');
      expect(count(long, "<li>")).toBe(2);
      expect(long).toContain("<li><strong>January 15, 2027:</strong> Draft concept plan</li>");
      expect(long).toContain('<p class="more">3 more are due later.</p>');
      expect(buildProjectFactSheet({ ...fullInput, upcomingCount: 4 }).html).toContain(
        '<p class="more">1 more is due later.</p>'
      );
      for (const html of [short, long]) expect(html).not.toContain("on the project record.<");
      expect(mapHeight(long)).toBeLessThan(mapHeight(short));
      expect(mapHeight(long)).toBeGreaterThanOrEqual(1.2);
      for (const html of [short, long]) expect(html).toContain("font: 11pt/1.45");
    });

    it("stays on one page in the built-in writer with a summary at its limit", () => {
      const pages = (input: ProjectFactSheetInput) => {
        const { html, title } = buildProjectFactSheet(input);
        return writeTextPdf(
          { title, generatedAt: null, blocks: [{ kind: "note", text: BUILTIN_PDF_NOTICE }, ...htmlToPdfBlocks(html)] },
          { pageSize: "letter" }
        ).pageCount;
      };

      expect(pages(fullInput)).toBe(1);
      // This writer sets larger type and opens with its own notice. It has room
      // because the words about the picture are not set where there is none.
      expect(pages(longInput)).toBe(1);
      expect(
        pages({
          ...longInput,
          geography: { ...longInput.geography, studyArea: studyArea("drawn", "boundary"), corridorLimitReached: true },
        })
      ).toBe(1);
    });
  });
});

type Call = [string, ...unknown[]];

function fakeClient(
  options: {
    user?: boolean;
    failTable?: string;
    timeZone?: string | null;
    project?: Record<string, unknown>;
    rows?: Record<string, unknown>;
  } = {}
) {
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
      ...options.project,
    },
    workspaces: { id: WORKSPACE_ID, name: "Example Transportation Agency", time_zone: options.timeZone ?? null, home_country_code: null },
    kb_documents: { id: SOURCE_ID, title: "2025 capital program" },
    project_corridors: [],
    project_deliverables: [{ id: "d1", title: "Draft concept plan", due_date: "2027-01-15" }],
    active_project_milestones: [],
    ...options.rows,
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
        let window: [number, number] = [0, Infinity];
        for (const method of ["select", "eq", "neq", "gte", "order", "limit", "range"]) {
          chain[method] = (...args: unknown[]) => {
            seen.push([method, ...args]);
            if (method === "range") window = args as [number, number];
            return chain;
          };
        }
        chain.maybeSingle = async () =>
          failed ? { data: null, error: { message: "read failed" } } : { data: rows[table], error: null };
        chain.then = (resolve: (value: unknown) => unknown) =>
          resolve(failed ? { data: null, count: null, error: { message: "read failed" } } : { data: list.slice(window[0], window[1] + 1), count: list.length, error: null });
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
    expect(await response.text()).toContain("From the OpenPlan project record, December 24, 2026.</p>");
  });

  it.each([
    ["America/Los_Angeles", "2026-12-25T08:00:00.000Z"],
    ["Asia/Tokyo", "2026-12-24T15:00:00.000Z"],
    [null, "2026-12-25T12:00:00.000Z"],
  ])("keeps a date until its day ends, as every screen does (%s)", async (timeZone, ends) => {
    const dayAt = async (instant: number) => {
      vi.useFakeTimers({ now: new Date(instant), toFake: ["Date"] });
      const fake = fakeClient({ timeZone: timeZone ?? undefined });
      createClientMock.mockResolvedValue(fake.client);
      await GET(request("?format=html"), params);
      return ["project_deliverables", "active_project_milestones"].map((table) => fake.calls[table].find(([method]) => method === "gte")?.[2]);
    };
    expect(await dayAt(Date.parse(ends) - 1)).toEqual(["2026-12-24", "2026-12-24"]);
    expect(await dayAt(Date.parse(ends))).toEqual(["2026-12-25", "2026-12-25"]);
  });

  it("lists milestones and deliverables together, soonest first, and leaves out an obligation its award has met and a rescinded award's dates", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00Z"), toFake: ["Date"] });
    const milestone = (id: string, title: string, target_date: string, more: Record<string, unknown> = {}) =>
      ({ id, title, target_date, milestone_type: "schedule", funding_awards: null, ...more });
    const fake = fakeClient({
      timeZone: "America/Los_Angeles",
      rows: {
        active_project_milestones: [
          milestone("m0", "Award obligated", "2027-01-02", { milestone_type: "obligation", funding_awards: { obligated_on: "2026-11-01" } }),
          milestone("m0b", "Rescinded award", "2027-01-03", { funding_awards: { current_handoff_revision_id: "r1", current_terms: { state: "rescinded" } } }),
          milestone("m1", "Final plans", "2027-01-10"),
          milestone("m2", "Funds obligated", "2027-01-20", { milestone_type: "obligation", funding_awards: { obligated_on: null } }),
          milestone("m3", "Advertise for bids", "2027-03-15"),
          milestone("m4", "Construction start", "2027-06-01"),
          milestone("m5", "Open to traffic", "2027-09-01"),
        ],
      },
    });
    createClientMock.mockResolvedValue(fake.client);

    const html = await (await GET(request("?format=html"), params)).text();

    const listed = [...html.matchAll(/<li><strong>[^<]*<\/strong> ([^<]*)<\/li>/g)].map((match) => match[1]);
    expect(listed).toEqual(["Final plans", "Draft concept plan", "Funds obligated", "Advertise for bids", "Construction start"]);
    expect(html).toContain('<p class="more">1 more is due later.</p>');
    // The active view is what leaves out milestones the award's current terms dropped.
    expect(fake.calls.project_milestones).toBeUndefined();
    expect(fake.calls.active_project_milestones.slice(1, 4)).toEqual([
      ["eq", "project_id", PROJECT_ID],
      ["neq", "status", "complete"],
      ["gte", "target_date", "2026-12-24"],
    ]);
  });

  it("says more corridors exist only when the project has more than the map draws", async () => {
    const corridorRows = (total: number) =>
      Array.from({ length: total }, (_, index) => ({
        id: `c${index}`,
        name: `Corridor ${index + 1}`,
        corridor_type: null,
        geometry_geojson: { type: "LineString", coordinates: [[-100.02, 40 + index / 10000], [-100.0, 40 + index / 10000]] },
      }));
    const caption = async (total: number) => {
      const fake = fakeClient({ rows: { project_corridors: corridorRows(total) } });
      createClientMock.mockResolvedValue(fake.client);
      const html = await (await GET(request("?format=html"), params)).text();
      expect(fake.calls.project_corridors).toContainEqual(["limit", 61]);
      return captionOf(html).text;
    };

    // Exactly the limit is all of them. One more is the first that is left out.
    expect(await caption(60)).toBe(
      "Corridors: Corridor 1; Corridor 2; Corridor 3; Corridor 4; Corridor 5; Corridor 6; and 54 more."
    );
    expect(await caption(61)).toBe(
      "Corridors: Corridor 1; Corridor 2; Corridor 3; Corridor 4; Corridor 5; Corridor 6; and 54 more. Not every corridor is shown."
    );
  });

  it("prints the sheet and says so when the linked cost source has no row or no title", async () => {
    for (const kb_documents of [null, { id: SOURCE_ID, title: " " }]) {
      vi.clearAllMocks();
      createClientMock.mockResolvedValue(fakeClient({ rows: { kb_documents } }).client);

      const response = await GET(request("?format=html"), params);

      expect(response.status).toBe(200);
      expect(await response.text()).toContain("Planning-level estimate. Price year 2025. Source document could not be read.</p>");
      expect(audit.warn).toHaveBeenCalledWith(
        "project_fact_sheet_source_title_missing",
        { projectId: PROJECT_ID, workspaceId: WORKSPACE_ID }
      );
    }
  });

  it("says the source is not recorded when no document is linked", async () => {
    const unlinked = fakeClient({ project: { estimated_cost_source_document_id: null } });
    createClientMock.mockResolvedValue(unlinked.client);

    const html = await (await GET(request("?format=html"), params)).text();

    expect(html).toContain("Planning-level estimate. Price year 2025. Source not recorded.</p>");
    expect(unlinked.calls.kb_documents).toBeUndefined();
    expect(audit.warn).not.toHaveBeenCalled();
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

  it.each(["projects", "workspaces", "project_corridors", "project_deliverables", "active_project_milestones", "kb_documents"])(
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
