import { openAward } from "./helpers/funding-rows";
/**
 * The RTP export a planner actually clicks.
 *
 * This route had NO test file at all while the board-packet route had thirty-
 * nine, which is most of why the two documents were allowed to drift: the
 * cheaper, lower-privilege door produced the thinner plan and nothing here
 * would have noticed. These tests assert what the export now carries, what it
 * refuses to state, and the projection it asks the database for — the last
 * because a mocked Supabase client answers whatever columns were requested, so
 * a dropped column leaves every other assertion green while the real page
 * renders `undefined`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const CYCLE_ID = "77777777-7777-4777-8777-777777777777";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const RUN_ID = "cccccccc-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;
type TableError = { message: string; code?: string | null } | null;

let rows: Record<string, Row[]>;
let errors: Record<string, TableError>;
let selects: Record<string, string[]>;
/** Tables whose read fails from this row on: a later page that breaks. */
let failFromRow: Record<string, number>;

function baseRows(): Record<string, Row[]> {
  return {
    rtp_cycles: [
      {
        id: CYCLE_ID,
        workspace_id: WORKSPACE_ID,
        title: "2027 Regional Transportation Plan",
        status: "public_review",
        geography_label: "Example County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: "2027-06-01",
        public_review_open_at: "2026-09-01T00:00:00.000Z",
        public_review_close_at: "2026-10-15T00:00:00.000Z",
        summary: "A plan for the region.",
        financial_basis_year: 2026,
        annual_inflation_rate: 0.03,
        updated_at: "2026-04-24T00:00:00.000Z",
      },
    ],
    workspace_members: [{ workspace_id: WORKSPACE_ID, role: "viewer", user_id: USER_ID }],
    workspaces: [{ id: WORKSPACE_ID, name: "Example Regional Agency", home_country_code: "US" }],
    rtp_cycle_chapters: [
      {
        id: "chapter-1",
        title: "Existing conditions",
        section_type: "performance",
        status: "ready_for_review",
        summary: "Model-backed existing conditions.",
        guidance: null,
        content_markdown: "Capacity stress on the north corridor.",
        sort_order: 10,
      },
    ],
    project_rtp_cycle_links: [
      {
        id: "link-1",
        project_id: PROJECT_ID,
        portfolio_role: "constrained",
        priority_rationale: "Closes a network gap.",
        priority_scores: {},
        horizon_band_id: "band-1",
        estimated_cost: "12000000",
        cost_basis_year: 2026,
        projects: {
          id: PROJECT_ID,
          name: "North Corridor Complete Street",
          status: "active",
          delivery_phase: "design",
          summary: "Complete street retrofit.",
          updated_at: "2026-04-01T00:00:00.000Z",
        },
      },
    ],
    engagement_campaigns: [
      {
        id: "campaign-1",
        title: "Draft plan open house",
        status: "open",
        engagement_type: "map_comment",
        summary: "Public comment on the draft.",
        rtp_cycle_chapter_id: null,
        updated_at: "2026-04-10T00:00:00.000Z",
      },
    ],
    engagement_items: [],
    engagement_closeloop_entries: [],
    rtp_horizon_bands: [
      {
        id: "band-1",
        label: "Near term",
        start_year: 2027,
        end_year: 2035,
        escalation_target_year: null,
        cost_estimate_basis: "constant",
        sort_order: 0,
      },
    ],
    rtp_financial_assumptions: [
      {
        id: "line-1",
        horizon_band_id: "band-1",
        entry_kind: "revenue",
        source_name: "Regional sales tax",
        amount: "20000000",
        amount_basis_year: 2026,
        notes: null,
      },
    ],
    rtp_performance_measures: [],
    county_runs: [
      {
        id: RUN_ID,
        workspace_id: WORKSPACE_ID,
        run_name: "Example County screening run",
        geography_label: "Example County",
        stage: "assignment",
        updated_at: "2026-04-05T00:00:00.000Z",
      },
    ],
    modeling_claim_decisions: [],
    modeling_source_manifests: [],
    modeling_validation_results: [],
    project_funding_profiles: [
      {
        project_id: PROJECT_ID,
        funding_need_amount: 12000000,
        local_match_need_amount: 1200000,
        updated_at: "2026-04-03T00:00:00.000Z",
      },
    ],
    funding_awards: [
      {
        ...openAward, id: "award-1",
        project_id: PROJECT_ID,
        awarded_amount: "8000000",
        match_amount: "800000",
        match_posture: "secured",
        risk_flag: "none",
        obligation_due_at: "2027-01-01T00:00:00Z",
        updated_at: "2026-04-04T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    funding_opportunities: [],
    billing_invoice_records: [],
  };
}

function chainable(table: string) {
  const node: Record<string, unknown> = {};
  const self = () => node;
  let selected = rows[table] ?? [];
  let counted = false;
  node.select = (columns: string, options?: { count?: string }) => {
    counted = options?.count === "exact";
    (selects[table] ??= []).push(columns);
    return node;
  };
  node.in = (column: string, ids: string[]) => {
    if (column === "project_id") selected = selected.filter(row => ids.includes(String(row.project_id)));
    return node;
  };
  for (const method of ["eq", "order", "limit", "not", "is"]) node[method] = self;
  const result = () => ({
    data: (rows[table] ?? []).slice(0, 1000),
    error: errors[table] ?? null,
  });
  node.maybeSingle = async () => ({ data: (rows[table] ?? [])[0] ?? null, error: errors[table] ?? null });
  // The engagement comment read pages. A range answers its slice, held to the
  // server's 1,000-row cap, so an empty slice past the end ends the read.
  node.range = async (from: number, toInclusive: number) =>
    from >= (failFromRow[table] ?? (errors[table] ? 0 : Number.POSITIVE_INFINITY))
      ? { data: null, error: errors[table] ?? { message: "connection lost" } }
      : { count: counted ? selected.length : undefined, data: selected.slice(from, Math.min(toInclusive + 1, from + 1000)), error: null };
  node.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return node;
}

const auditMock = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const supabaseStub = {
  auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  from: (table: string) => chainable(table),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabaseStub,
  createServiceRoleClient: () => supabaseStub,
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => auditMock,
}));

vi.mock("@/lib/reports/pdf", () => ({
  renderReportPdf: async () => ({ bytes: new Uint8Array([1]), engine: "builtin", pageCount: 1 }),
}));

import { readPerformanceResults, resultsNotInstalled } from "@/lib/rtp/financial-element-queries";
import { GET } from "@/app/api/rtp-cycles/[rtpCycleId]/export/route";

async function callExport(format = "html") {
  return GET(new NextRequest(`http://localhost/api/rtp-cycles/x/export?format=${format}`), {
    params: Promise.resolve({ rtpCycleId: CYCLE_ID }),
  });
}

describe("GET /api/rtp-cycles/[rtpCycleId]/export", () => {
  it.each(["rtp_extraction_candidates", "engagement_closeloop_entries"])(
    "refuses a document with an incomplete page of %s", async (table) => {
      rows[table] = Array.from({ length: 501 }, (_, i) => ({ id: String(i), campaign_id: "campaign-1" }));
      failFromRow[table] = 500;
      const response = await callExport();
      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).not.toContain("text/html");
    }
  );

  it("prints every chapter in order and refuses loss of a later page", async () => {
    const first = rows.rtp_cycle_chapters[0];
    rows.rtp_cycle_chapters = Array.from({ length: 1001 }, (_, i) => ({ ...first, id: String(i), title: "Title " + i }));
    const ok = await callExport();
    expect(await ok.text()).toContain("Title 1000");
    failFromRow.rtp_cycle_chapters = 500;
    expect((await callExport()).status).toBe(500);
  });

  beforeEach(() => {
    rows = baseRows();
    errors = {};
    selects = {};
    failFromRow = {};
    vi.clearAllMocks();
  });

  describe("the project list as a spreadsheet file", () => {
    it("downloads one row per project, with the plan and the day in the file name", async () => {
      const response = await callExport("csv");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(response.headers.get("content-disposition")).toMatch(
        /^attachment; filename="2027-regional-transportation-plan-project-list-\d{4}-\d{2}-\d{2}\.csv"$/
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");

      const lines = (await response.text()).trimEnd().split("\r\n");
      expect(lines).toHaveLength(2);
      expect(lines[1]).toBe("Near term,2027-2035,Constrained,North Corridor Complete Street,Active,12000000,2026,,Closes a network gap.,");
    });

    it("lists the same projects the document does", async () => {
      rows.project_rtp_cycle_links.push({
        ...rows.project_rtp_cycle_links[0],
        id: "link-2", project_id: "p2",
        horizon_band_id: null,
        estimated_cost: null,
        projects: { id: "p2", name: "River Trail extension", status: "planned", delivery_phase: null, summary: null },
      });
      const csv = await (await callExport("csv")).text();
      const html = await (await callExport()).text();
      for (const name of ["North Corridor Complete Street", "River Trail extension"]) {
        expect(csv).toContain(name);
        expect(html).toContain(name);
      }
      expect(csv).toContain("No period assigned,,Constrained,River Trail extension,Planned,,,,");
    });

    it("refuses a member of another workspace", async () => {
      rows.workspace_members = [];
      const response = await callExport("csv");
      expect(response.status).toBe(403);
      expect(response.headers.get("content-type")).not.toContain("text/csv");
    });

    it("answers with an error, not a short file, when a read fails", async () => {
      errors.project_rtp_cycle_links = { message: "permission denied", code: "42501" };
      const failed = await callExport("csv");
      expect(failed.status).toBe(500);
      expect(failed.headers.get("content-type")).not.toContain("text/csv");

      errors = { rtp_horizon_bands: { message: "permission denied", code: "42501" } };
      const noPeriods = await callExport("csv");
      expect(noPeriods.status).toBe(500);
      expect(noPeriods.headers.get("content-type")).not.toContain("text/csv");
    });

    it("exports all 1,001 projects of a plan past the server's row cap, and refuses when a later page fails", async () => {
      const [first] = rows.project_rtp_cycle_links;
      rows.project_rtp_cycle_links = Array.from({ length: 1001 }, (_, index) => ({
        ...first,
        id: `link-${index + 1}`,
        project_id: `p${index + 1}`,
        estimated_cost: index === 1000 ? "7654321" : "0",
        projects: { id: `p${index + 1}`, name: `Project ${index + 1}`, status: "active", delivery_phase: null, summary: null },
      }));
      const lines = (await (await callExport("csv")).text()).trimEnd().split("\r\n");
      expect(lines).toHaveLength(1002);
      expect(lines.filter((line) => line.includes(",Project 1001,") && line.includes(",7654321,"))).toHaveLength(1);
      const html = await (await callExport()).text();
      expect(html).toContain("Project 1001");
      // Every other project costs nothing, so this is the plan's whole programme cost.
      expect(html).toContain("$7,654,321");

      failFromRow.project_rtp_cycle_links = 1000;
      for (const format of ["csv", "html", "pdf"]) {
        const response = await callExport(format);
        expect(response.status, format).toBe(500);
        expect(response.headers.get("content-type"), format).toContain("application/json");
      }
    });
  });

  it("keeps plan periods readable beside the money columns in print and on a phone", async () => {
    const html = await (await callExport()).text();
    expect(html).toContain('<meta name="viewport"');
    expect(html).toContain('<div class="financial-table-wrap"');
    expect(html).toContain('<table class="financial-table">');
    expect(html).toMatch(/\.financial-table-wrap\s*\{[^}]*overflow-x: auto/);
    expect(html).toMatch(/\.financial-table td:first-child\s*\{[^}]*min-width: 8\.5em/);
    expect(html).toMatch(/@media print[\s\S]*\.financial-table-wrap\s*\{[^}]*overflow: visible/);
  });

  it("prints the chapter text or its absence and keeps editorial notes private", async () => {
    const chapter = rows.rtp_cycle_chapters[0];
    Object.assign(chapter, { guidance: "Private editing instructions", content_markdown: "   ", summary: null });
    const html = await (await callExport()).text();
    expect(html).toContain("This chapter has not been written yet.");
    expect(html).not.toContain("Private editing instructions");
    expect(selects.rtp_cycle_chapters.join()).not.toContain("guidance");
    chapter.content_markdown = "Revised chapter text.";
    const revised = await (await callExport()).text();
    expect(revised).toContain("Revised chapter text.");
    expect(revised).not.toContain("This chapter has not been written yet.");
  });

  it("lists periods chronologically even when links arrive out of order", async () => {
    const first = rows.rtp_horizon_bands[0];
    rows.rtp_horizon_bands.push(
      { ...first, id: "late", label: "Long term", start_year: 2041, end_year: 2050 },
      { ...first, id: "middle", label: "Middle term", start_year: 2036, end_year: 2040 }
    );
    const link = rows.project_rtp_cycle_links[0];
    rows.project_rtp_cycle_links = [null, "late", "band-1", "middle"].map((horizon_band_id, index) => ({
      ...link, id: `link-${index}`, horizon_band_id, project_id: `p${index}`,
      projects: { ...(link.projects as Row), id: `p${index}` },
    }));
    const html = await (await callExport()).text();
    // Project lists name a role after the period. The financial sources above them do not.
    const headings = [...html.matchAll(/<h3>([^<]+ · [^<]+)<\/h3>/g)].map(match => match[1].split(" · ")[0]);
    expect(headings.filter(title => /term \(|No period/.test(title))).toEqual([
      "Near term (2027–2035)", "Middle term (2036–2040)", "Long term (2041–2050)", "No period assigned",
    ]);
  });

  it("carries the funding basis the board packet carries", async () => {
    const response = await callExport();
    expect(response.status).toBe(200);
    const html = await response.text();

    // This section used to be ABSENT from this document while the board packet
    // contained it, and neither document said so.
    expect(html).toContain("<h3>Project funding</h3>");
    expect(html).toContain("Award limits");
    // And the comment counts, which were also packet-only.
    expect(html).toMatch(/Comments: \d+ approved and sorted by topic, \d+ waiting for review/);
  });

  it("counts a flagged comment as waiting for review", async () => {
    rows.engagement_items = [{ id: "item-1", campaign_id: "campaign-1", category_id: null, status: "flagged", source_type: "public", created_at: "2026-03-28T17:20:00.000Z", updated_at: "2026-03-28T17:20:00.000Z" }];
    expect(await (await callExport()).text()).toContain("Comments: 0 approved and sorted by topic, 1 waiting for review");
  });

  /**
   * A PLAN EXPORT MAY NOT CITE MODEL RUNS THAT HAVE NOTHING TO DO WITH THE PLAN.
   *
   * The shared builder used to answer "no run named" by reading the workspace's
   * five most recently updated `county_runs` and printing them under
   * the modeling section. Nothing in the schema links a
   * `county_run` to an `rtp_cycle`, so those rows were chosen by RECENCY: this
   * fixture's workspace HAS a run, for a different purpose, and the export used
   * to present it as this plan's own modeling evidence.
   *
   * Both halves are asserted, because the first alone passes if the section is
   * simply dropped: the absence is STATED, and the query is never made.
   */
  it("states that no modeling evidence is linked to this plan, and cites no unrelated run", async () => {
    const html = await (await callExport()).text();

    expect(html).toContain("Traffic modeling</h2>");
    expect(html).toContain("makes no modeling claim");
    // The workspace's unrelated run is present in the fixture and must not
    // appear anywhere in the document.
    expect(html).not.toContain("Example County screening run");
    expect(selects.county_runs ?? []).toEqual([]);
  });

  /**
   * AND IT MAY NOT CLAIM A BOARD PACKET EXISTS.
   *
   * This route never reads `reports` or `report_artifacts`. It was handed a
   * hardcoded "1 packet record (1 generated)", so a whole-plan export asserted
   * a board packet behind a cycle that may never have had one generated.
   * Passing zero instead would only reverse the falsehood, so both directions
   * are asserted: no packet is claimed, and none is declared missing either.
   */
  it("says nothing about packet records, which it never read", async () => {
    const html = await (await callExport()).text();

    expect(html).toContain("Comments: ");
    expect(html).not.toMatch(/packet record|board packet|RTP packet/i);
    expect(html).not.toContain("Public review set up");
    expect(selects.reports ?? []).toEqual([]);
    expect(selects.report_artifacts ?? []).toEqual([]);
  });

  it("says it is a whole-plan export rather than leaving a reader to assume", async () => {
    const html = await (await callExport()).text();
    expect(html).toContain("This is the whole plan. Every section is included.");
    // The other polarity: nothing was left out, so it may not say something was.
    expect(html).not.toContain("Not in this document");
  });

  it("prints the review window and the cover time on the workspace's own calendar", async () => {
    // 11:59 pm Pacific on October 14, stored as an instant.
    rows.rtp_cycles[0].public_review_open_at = "2026-09-01T15:00:00.000Z";
    rows.rtp_cycles[0].public_review_close_at = "2026-10-15T06:59:00.000Z";
    rows.workspaces = [{ id: WORKSPACE_ID, time_zone: "America/Los_Angeles", home_country_code: "US" }];

    const html = await (await callExport()).text();
    expect(html).toContain("Sep 1, 2026, 8:00 AM PDT to Oct 14, 2026, 11:59 PM PDT");
    expect(html).toMatch(/<dt>Generated<\/dt><dd>[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M P[SD]T/);
    expect(html).toContain("<strong>Adoption target</strong><br/>June 1, 2027");
  });

  it("uses UTC without staff reminders and logs a calendar read failure", async () => {
    rows.rtp_cycles[0].public_review_close_at = "2026-10-15T06:59:00.000Z";
    const html = await (await callExport()).text();
    expect(html).toContain("Oct 15, 2026, 6:59 AM");
    expect(html).not.toContain("no workspace time zone set");

    errors.workspaces = { message: "permission denied for table workspaces", code: "42501" };
    const response = await callExport();
    expect(response.status).toBe(200);
    const fallback = await response.text();
    expect(fallback).toContain("Oct 15, 2026, 6:59 AM");
    expect(fallback).not.toContain("workspace calendar unavailable");
    expect(auditMock.warn).toHaveBeenCalledWith("rtp_export_workspace_calendar_unreadable", { rtpCycleId: CYCLE_ID });
  });

  it("asks the database for the columns the exported plan renders", async () => {
    await callExport();
    const linkProjection = (selects.project_rtp_cycle_links ?? []).join(" ");
    // `project_id` was missing from this route's own projection, so every link
    // reached the fiscal check with `projectId: undefined` while the type said
    // `string`. The clients are untyped, so only this assertion catches it.
    expect(linkProjection).toContain("project_id");
    expect(linkProjection).toContain("estimated_cost");
    expect(linkProjection).toContain("cost_basis_year");
    expect(linkProjection).toContain("horizon_band_id");

    const cycleProjection = (selects.rtp_cycles ?? []).join(" ");
    expect(cycleProjection).toContain("annual_inflation_rate");
    expect(cycleProjection).toContain("financial_basis_year");
  });

  it("refuses when the plan's horizon periods cannot be read, instead of saying none are declared", async () => {
    // Rendering anyway prints "No horizon periods have been declared for this
    // plan" — a statement about the agency's own plan, over a query that never
    // ran, in a document a board reads.
    errors.rtp_horizon_bands = { message: "permission denied for table rtp_horizon_bands", code: "42501" };
    const response = await callExport();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toContain("horizon periods");
    // THE REFUSAL MUST NOT READ AS A FINDING ABOUT THE PLAN. "Failed to load"
    // plus this hint is the difference between "we could not read this" and
    // "this plan has none" — the second is the falsehood being refused.
    expect(body.error).toContain("Failed to load");
    expect(body.hint).toBe("This is a read failure, not an empty result.");
  });

  it("names the pending migration when the horizon periods are not in this deployment yet", async () => {
    // The behaviour change this refusal introduced: yesterday's migration is
    // effectively required to export (and to generate a packet). An operator
    // who has not applied it must be told that, not handed a 500.
    errors.rtp_horizon_bands = {
      message: 'relation "public.rtp_horizon_bands" does not exist',
      code: "42P01",
    };
    const response = await callExport();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toBe("This plan's horizon periods cannot be read yet");
    expect(body.hint).toContain("which this installation never established");
    expect(body.hint).not.toMatch(/migration/i);
    expect(body.operatorDetail).toContain("Apply the latest Supabase migrations");
  });

  it("refuses when the revenue ledger cannot be read, instead of reporting no revenue", async () => {
    errors.rtp_financial_assumptions = {
      message: "permission denied for table rtp_financial_assumptions",
      code: "42501",
    };
    const response = await callExport();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toContain("revenue and cost ledger");
    expect(body.error).toContain("Failed to load");
    expect(body.hint).toBe("This is a read failure, not an empty result.");
  });

  it("refuses a non-member", async () => {
    rows.workspace_members = [];
    const response = await callExport();
    expect(response.status).toBe(403);
  });

  it("prints only current results, including zero and gap years, without private text", async () => {
    const original = await (await callExport()).text();
    expect(original).not.toContain("Performance results");
    const entry = { id: "a", measure_id: "m", label: "Time <test>", plan_title: "Prior", yr: 2020, value: "0", unit: null,
      source: "Survey", note: "PRIVATE", reason: "PRIVATE", target_value: "0.0001", target_year: 2030, difference: "-0.0001" };
    rows.rtp_measure_results = [entry, { ...entry, id: "b", yr: 2022, value: "old" },
      { ...entry, id: "c", corrects: "b", yr: 2022, value: "50", unit_differs: true },
      { ...entry, id: "d", yr: 2023, value: "removed" }, { ...entry, id: "e", yr: 2023, value: "removed", corrects: "d", withdrawn: true },
      { ...entry, id: "f", measure_id: "n", label: "All withdrawn", withdrawn: true }];
    const html = await (await callExport()).text();
    expect(html).toContain("Performance results · Time &lt;test&gt;");
    expect(html).toContain("<td>0</td>");
    expect(html).toContain("<td>-0.0001</td>");
    expect(html).toContain('2021</th><td colspan="4">No result');
    expect(html).toContain('2023</th><td colspan="4">Withdrawn');
    expect(html).not.toContain("All withdrawn");
    expect(html).toContain("<td>Unit differs</td>");
    // Only the source may break inside a word. A year or a number never splits.
    expect(html).toContain('<td style="min-width:12em;overflow-wrap:anywhere">Survey · Prior</td>');
    expect(html).not.toMatch(/<td>(old|removed)<|PRIVATE/);
    expect(selects.rtp_measure_results.join()).not.toMatch(/note|reason|recorded_by/);
  });

  it("stops the export if the results view disappears after the first page", async () => {
    // The exact count must exceed the server cap or the first page is complete.
    rows.rtp_measure_results = Array.from({ length: 1001 }, (_, i) => ({ id: String(i) }));
    failFromRow.rtp_measure_results = 1;
    errors.rtp_measure_results = { message: "Could not find the table 'public.rtp_measure_results' in the schema cache", code: "PGRST205" };
    const response = await callExport();
    expect(selects.rtp_measure_results).toHaveLength(2);
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).not.toContain("text/html");
  });

  it.each(["next page", "later batch", "earlier batch"])("rejects a missing view on the %s after a partial read", async (caseName) => {
    const missing = { data: null, error: { message: "Could not find the table 'public.rtp_measure_results' in the schema cache", code: "PGRST205" } };
    const page = { data: [{ id: "first" }], count: caseName === "next page" ? 2 : 1, error: null };
    const range = vi.fn().mockResolvedValueOnce(caseName === "earlier batch" ? missing : page)
      .mockResolvedValueOnce(caseName === "earlier batch" ? page : missing);
    const client = { from: () => ({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range }) };
    const ids = Array.from({ length: caseName === "next page" ? 1 : 101 }, (_, i) => String(i));
    const read = await readPerformanceResults(client as never, WORKSPACE_ID, ids, "document");
    expect(range).toHaveBeenCalledTimes(2);
    expect(read.data).toBeNull();
    expect(read.error).toBeTruthy();
    expect(resultsNotInstalled(read.error)).toBe(false);
  });

  it("prints a plan as before without the results view, and stops when results could exist but cannot be read", async () => {
    const original = await (await callExport()).text();
    errors.rtp_measure_results = { message: "Could not find the table 'public.rtp_measure_results' in the schema cache", code: "PGRST205" };
    const pending = await callExport();
    expect(pending.status).toBe(200);
    const undated = (html: string) => html.replace(/<dt>Generated<\/dt>.*?<\/dd>/, "");
    expect(undated(await pending.text())).toBe(undated(original));
    for (const message of ["permission denied for view rtp_measure_results", "canceling statement due to statement timeout",
      "Could not query the database for the schema cache. Retrying."]) {
      errors.rtp_measure_results = { message };
      expect((await callExport()).status, message).toBeGreaterThanOrEqual(500);
    }
  });
});
