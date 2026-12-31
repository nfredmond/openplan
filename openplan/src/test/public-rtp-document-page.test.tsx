import { pagingFake } from "./helpers/paging-fake";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE PUBLIC DRAFT-REVIEW PAGE — the actual RTP document, read by a resident.
 *
 * This file drives the REAL page (never a stub of its loader) through the paths
 * that decide whether an agency tells a member of the public something false:
 *
 *   - a failed cycle read must NOT 404, because "this plan does not exist" is a
 *     claim, and a broken query cannot make it;
 *   - a genuinely absent token MUST 404, or the two states have collapsed into
 *     one and the page has stopped distinguishing anything;
 *   - a failed CHAPTER read must not render as a plan with no text in it;
 *   - a failed PROJECT-LINK read must not let the fiscal engine compute
 *     "Recorded revenue covers total costs" out of an empty array — the engine cannot tell a
 *     failed read from a plan that programmes nothing, so the page must;
 *   - the review window must be stated in every one of its four states, because
 *     a resident who cannot tell whether their comment counts has been failed by
 *     the page whether or not it renders;
 *   - the database's own words never reach the reader.
 *
 * THE PROJECTION STRINGS ARE ASSERTED AS STRINGS. A mocked Supabase client hands
 * back the fixture whatever columns were asked for, so every render assertion
 * below stays green if a column is dropped from a `.select()` while the real
 * page renders `undefined`. The `.select()` string is the only artifact that
 * decides what the database returns (see CLAUDE.md).
 *
 * AND THE SAME IS TRUE OF THE FILTERS — which on this page matter more than the
 * columns do. It runs on the SERVICE-ROLE client, so row-level security is not
 * in play and the `.eq()` calls are the entire access control. A fake answers
 * with the fixture whatever it was told to filter on, so the render assertions
 * are blind to a missing filter as well. Proven by mutation on 2026-08-05: with
 * `.eq("public_share_enabled", true)` deleted from all three reads, with
 * `.eq("public_share_token", …)` deleted from the gate, and with the
 * `rtp_cycle_id` scope deleted from the chapter and project-link reads, all 36
 * tests still passed. The filters are therefore recorded and asserted the same
 * way the projections are — see "the filters are the access control" below.
 */

const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  useRouter: () => ({ refresh: () => {} }),
}));

// ---------------------------------------------------------------------------
// A fake service-role client. Routes on TABLE NAME, records every select string
// AND every filter, and can be told to make a named table FAIL — the only way
// to exercise the failure paths, since a mock otherwise answers with the
// fixture regardless.
// ---------------------------------------------------------------------------

/**
 * One read as the page issued it. The FILTERS are here because this page uses
 * the service-role client: `.eq("public_share_enabled", true)` is not a
 * refinement of a query, it is the thing that stops an unpublished draft being
 * served, and nothing else in this file can see it.
 */
type RecordedRead = {
  table: string;
  columns: string;
  filters: Array<{ column: string; value: unknown }>;
};

const readLog: RecordedRead[] = [];
const selectCalls: Record<string, string[]> = {};
let tableData: Record<string, unknown>;
/**
 * `whenSelectIncludes` models the only failure a RETRY can help with: a
 * deployment that has not applied a migration answers the projection naming the
 * new column with an error and the narrower projection perfectly well. Without
 * it the fake fails both reads and the fallback path is unreachable — a fake
 * that cannot express the situation cannot test the code written for it.
 */
let tableErrors: Record<string, { message: string; code?: string; whenSelectIncludes?: string }>;

type FakeResult = { data: unknown; error: { message: string } | null };

function fakeQuery(tableName: string, columns: string, record: RecordedRead) {
  const resolveResult = (): FakeResult => {
    const error = tableErrors[tableName];
    // A failed read carries no rows. Returning the fixture AND an error would
    // let the page look correct while ignoring the error entirely.
    if (error && (!error.whenSelectIncludes || columns.includes(error.whenSelectIncludes))) {
      return { data: null, error };
    }
    // An EXPLICIT null is a successful read that found nothing — the genuine
    // absence, which must stay distinguishable from a failure.
    const seeded = tableData[tableName];
    return { data: seeded === undefined ? [] : seeded, error: null };
  };

  const q: {
    eq: (column: string, value: unknown) => typeof q;
    in: (column: string, values: unknown) => typeof q;
    order: () => typeof q;
    limit: () => typeof q;
    range: (from: number, toInclusive: number) => Promise<unknown>;
    maybeSingle: () => Promise<FakeResult>;
    then: (resolve: (value: FakeResult) => unknown) => Promise<unknown>;
  } = {
    eq: (column, value) => {
      record.filters.push({ column, value });
      return q;
    },
    in: (column, values) => {
      record.filters.push({ column, value: values });
      return q;
    },
    order: () => q,
    limit: () => q,
    range: pagingFake(() => resolveResult(), { serverCap: 1000, exactCount: true }).range,
    maybeSingle: async () => resolveResult(),
    then: (resolve) => Promise.resolve(resolveResult()).then(resolve),
  };
  return q;
}

const fromMock = vi.fn((tableName: string) => ({
  select: vi.fn((columns: string) => {
    (selectCalls[tableName] ??= []).push(columns);
    const record: RecordedRead = { table: tableName, columns, filters: [] };
    readLog.push(record);
    return fakeQuery(tableName, columns, record);
  }),
}));

/** Every read of `table`, in the order the page issued them. */
function readsOf(table: string): RecordedRead[] {
  return readLog.filter((read) => read.table === table);
}

/**
 * The value a read was filtered on, or `undefined` when it was not filtered on
 * that column at all — which is the case an assertion here has to catch.
 */
function filterValue(read: RecordedRead | undefined, column: string): unknown {
  return read?.filters.find((filter) => filter.column === column)?.value;
}

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ from: fromMock }),
}));

import PublicRtpDocumentPage, {
  generateMetadata,
} from "@/app/(published)/plan/[shareToken]/document/page";
import {
  loadRtpFinancialElement,
  RTP_FINANCIAL_ASSUMPTION_COLUMNS,
  RTP_HORIZON_BAND_COLUMNS,
  RTP_PERFORMANCE_MEASURE_COLUMNS,
} from "@/lib/rtp/financial-element-queries";

import { RtpFinancialElementSection } from "@/app/(app)/rtp/[rtpCycleId]/_components/rtp-financial-element-section";
import { buildRtpCycleExportInput, renderRtpExportDocumentHtml } from "@/lib/rtp/export-input";

const SHARE_TOKEN = "public-share-token-1";
/** The id every child read must be scoped to — shared with the fixture below. */
const PLAN_ID = "cycle-1";
/** The workspace that published this plan, and a different one. */
const WORKSPACE_ID = "workspace-1";
const OTHER_WORKSPACE_ID = "workspace-2";

const DAY = 24 * 60 * 60 * 1000;
const YESTERDAY = new Date(Date.now() - DAY).toISOString();
const LAST_MONTH = new Date(Date.now() - 30 * DAY).toISOString();
const NEXT_MONTH = new Date(Date.now() + 30 * DAY).toISOString();
const NEXT_YEAR = new Date(Date.now() + 365 * DAY).toISOString();

/**
 * A plan that is COMPLETE and fiscally constrained, so that every failure test
 * below is a real change of behaviour rather than a page that had nothing to
 * say either way. $1,000,000 revenue against $400,000 of programmed capital and
 * $100,000 of operations and maintenance, all in 2026 dollars with no inflation
 * rate — which the engine reports as constant dollars, not year-of-expenditure.
 */
function seed() {
  for (const key of Object.keys(selectCalls)) delete selectCalls[key];
  readLog.length = 0;
  tableErrors = {};
  tableData = {
    rtp_cycles: {
      id: PLAN_ID,
      workspace_id: WORKSPACE_ID,
      title: "Example Region RTP 2050",
      status: "public_review",
      geography_label: "Example Region",
      horizon_start_year: 2026,
      horizon_end_year: 2035,
      summary: "A draft plan published for public review.",
      public_review_open_at: LAST_MONTH,
      public_review_close_at: NEXT_MONTH,
      financial_basis_year: 2026,
      annual_inflation_rate: null,
    },
    rtp_cycle_chapters: [
      {
        id: "chapter-1",
        chapter_key: "vision_goals_policy",
        title: "Vision, goals, and policy framework",
        section_type: "policy",
        status: "complete",
        summary: "What the region is trying to achieve.",
        content_markdown: "## Our goals\n\nSafer streets and fewer miles driven.",
        sort_order: 10,
        required: true,
      },
      {
        id: "chapter-2",
        chapter_key: "financial_element",
        title: "Financial element and fiscal constraint",
        section_type: "financial",
        status: "not_started",
        summary: "How the plan will be paid for.",
        content_markdown: null,
        sort_order: 20,
        required: true,
      },
    ],
    project_rtp_cycle_links: [
      {
        id: "link-1", project_id: "p1",
        portfolio_role: "constrained",
        priority_rationale: "Closes the worst gap in the bike network.",
        horizon_band_id: "band-1",
        estimated_cost: "400000",
        cost_basis_year: 2026,
        projects: { id: "p1", workspace_id: WORKSPACE_ID, name: "Main Street complete street", summary: null },
      },
      {
        id: "link-2", project_id: "p2",
        portfolio_role: "illustrative",
        priority_rationale: null,
        horizon_band_id: "band-1",
        estimated_cost: null,
        cost_basis_year: null,
        projects: {
          id: "p2",
          workspace_id: WORKSPACE_ID,
          name: "Regional trail extension",
          summary: "A long-term ambition.",
        },
      },
    ],
    rtp_horizon_bands: [
      {
        id: "band-1",
        label: "First ten years",
        start_year: 2026,
        end_year: 2035,
        escalation_target_year: 2030,
        cost_estimate_basis: "itemized",
        sort_order: 10,
      },
    ],
    rtp_financial_assumptions: [
      {
        id: "line-1",
        horizon_band_id: "band-1",
        entry_kind: "revenue",
        source_name: "Local sales tax",
        amount: "1000000",
        amount_basis_year: 2026,
        notes: null,
      },
      {
        id: "line-2",
        horizon_band_id: "band-1",
        entry_kind: "operations_maintenance",
        source_name: "Pavement maintenance",
        amount: "100000",
        amount_basis_year: 2026,
        notes: null,
      },
    ],
    rtp_performance_measures: [
      {
        id: "measure-1",
        measure_key: "fatalities",
        label: "Traffic deaths per year",
        unit: "deaths",
        // ZERO IS A REAL MEASUREMENT. If this rendered as "Not recorded" the
        // page would be treating a target of zero deaths as an absent target.
        baseline_value: "7",
        baseline_year: 2024,
        target_value: "0",
        target_year: 2050,
        data_source: "State crash records",
        notes: null,
        sort_order: 10,
      },
      {
        id: "measure-2",
        measure_key: "vmt_per_capita_change",
        label: "Change in miles driven per person",
        unit: "percent",
        // A NEGATIVE TARGET IS THE POINT OF THIS MEASURE — driving less is the
        // goal. `parseOptionalAmount` returns null for a negative (correctly,
        // for money: a negative cost is a data-entry error), so reaching for the
        // money helper here would publish this agency's headline climate target
        // as "Not recorded".
        baseline_value: "0",
        baseline_year: 2024,
        target_value: "-12",
        target_year: 2050,
        data_source: "Regional travel model",
        notes: null,
        sort_order: 20,
      },
    ],
  };
}

async function renderPage() {
  return render(await PublicRtpDocumentPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

// ---------------------------------------------------------------------------
// Projections
// ---------------------------------------------------------------------------

describe("public RTP document page: a plan with more projects than one database response holds", () => {
  it("publishes all 1,001 projects and the last one's cost", async () => {
    const [first] = tableData.project_rtp_cycle_links as Array<Record<string, unknown>>;
    tableData.project_rtp_cycle_links = Array.from({ length: 1001 }, (_, index) => ({
      ...first,
      id: `link-${index + 1}`, project_id: `p${index + 1}`,
      estimated_cost: index === 1000 ? "7654321" : "0",
      projects: { id: `p${index + 1}`, workspace_id: WORKSPACE_ID, name: `Project ${index + 1}`, summary: null },
    }));
    const { container } = await renderPage();
    expect(container.textContent).toContain("Project 1001");
    expect(container.textContent).toContain("$7,654,321");
  });
});

describe("public RTP document page — it asks the database for the columns it renders", () => {
  it("selects every cycle column the header, the review window, and the money need", async () => {
    await renderPage();

    const selects = selectCalls["rtp_cycles"] ?? [];
    expect(selects.length).toBeGreaterThan(0);
    const projection = selects[selects.length - 1];
    for (const column of [
      "id",
      "title",
      "status",
      "geography_label",
      "horizon_start_year",
      "horizon_end_year",
      "summary",
      // The review window: without these the page cannot say whether a comment
      // would count, and would fall through to "no dates published".
      "public_review_open_at",
      "public_review_close_at",
      // The dollar basis: dropping either makes the fiscal engine silently
      // report constant dollars of an unstated base year.
      "financial_basis_year",
      "annual_inflation_rate",
    ]) {
      expect(projection, `rtp_cycles select lost "${column}"`).toContain(column);
    }
  });

  it("selects the chapter columns the document renders — and not the internal guidance", async () => {
    await renderPage();

    const projection = (selectCalls["rtp_cycle_chapters"] ?? [])[0] ?? "";
    for (const column of [
      "chapter_key",
      "title",
      "status",
      "summary",
      "content_markdown",
      "sort_order",
    ]) {
      expect(projection, `rtp_cycle_chapters select lost "${column}"`).toContain(column);
    }
    // `guidance` is the agency's editorial note to its own staff. Publishing it
    // would put internal process instructions inside the draft a resident is
    // being asked to comment on.
    expect(projection).not.toContain("guidance");
    expect(projection).not.toContain("required");
    expect(projection).not.toContain("section_type");
  });

  it("selects the per-plan cost columns, which are what make the money on this page real", async () => {
    await renderPage();

    const projection = (selectCalls["project_rtp_cycle_links"] ?? [])[0] ?? "";
    for (const column of [
      "portfolio_role",
      "priority_rationale",
      "horizon_band_id",
      "estimated_cost",
      "cost_basis_year",
      "projects(",
    ]) {
      expect(projection, `project_rtp_cycle_links select lost "${column}"`).toContain(column);
    }
  });

  it("reads the financial element through the shared loader's projections, not a private copy", async () => {
    await renderPage();

    // Asserting EQUALITY with the exported constants is what proves the page
    // goes through `loadRtpFinancialElement`. A hand-rolled select that merely
    // happened to contain the same words would drift from the export the next
    // time a column is added, and this page would silently stop rendering it.
    expect((selectCalls["rtp_horizon_bands"] ?? [])[0]).toBe(RTP_HORIZON_BAND_COLUMNS);
    expect((selectCalls["rtp_financial_assumptions"] ?? [])[0]).toBe(RTP_FINANCIAL_ASSUMPTION_COLUMNS);
    expect((selectCalls["rtp_performance_measures"] ?? [])[0]).toBe(RTP_PERFORMANCE_MEASURE_COLUMNS);
  });
});

// ---------------------------------------------------------------------------
// The filters, which on this page ARE the access control
// ---------------------------------------------------------------------------

/**
 * NOTHING ELSE IN THIS FILE CAN SEE A MISSING FILTER. The page holds a
 * service-role client, so RLS is not enforcing anything here — the `.eq()`
 * calls are. Every one of the mutations below left all 36 render assertions
 * green before these four tests existed:
 *
 *   - deleting `.eq("public_share_enabled", true)` from all three reads, which
 *     in production means a plan an agency UNPUBLISHED keeps serving to anyone
 *     who ever held the link;
 *   - deleting `.eq("public_share_token", shareToken)` from the gate, which
 *     means `maybeSingle()` hands back an arbitrary cycle — any workspace's
 *     unpublished draft — to any token-shaped URL;
 *   - deleting `.eq("rtp_cycle_id", cycle.id)` from the chapter read and from
 *     the project-link read, which publishes every other agency's chapters and
 *     project costs inside this agency's draft.
 *
 * The last two are cross-tenant disclosure on a page with no login.
 */
describe("public RTP document page — the filters are the access control", () => {
  it("gates the plan read on the share token AND on sharing still being switched on", async () => {
    await renderPage();

    const [read] = readsOf("rtp_cycles");
    expect(filterValue(read, "public_share_token")).toBe(SHARE_TOKEN);
    // Unpublishing has to actually unpublish. Without this the only way to
    // withdraw a draft is to rotate the token, which the UI does not offer.
    expect(filterValue(read, "public_share_enabled")).toBe(true);
  });

  it("keeps the pre-migration fallback read behind exactly the same gate", async () => {
    tableErrors.rtp_cycles = {
      message: "column rtp_cycles.annual_inflation_rate does not exist",
      whenSelectIncludes: "annual_inflation_rate",
    };

    await renderPage();

    const reads = readsOf("rtp_cycles");
    expect(reads.length).toBe(2);
    const fallback = reads[1];
    // A degrade path is still a read of somebody's plan. It does not get a
    // weaker gate because it is the unlucky side of a deploy window.
    expect(filterValue(fallback, "public_share_token")).toBe(SHARE_TOKEN);
    expect(filterValue(fallback, "public_share_enabled")).toBe(true);
    // And it must still ASK for everything the header renders. The fixture is
    // returned whatever was selected, so the "the title still shows" assertion
    // elsewhere proves nothing about this projection — only the string does.
    for (const column of [
      "id",
      "title",
      "status",
      "geography_label",
      "horizon_start_year",
      "horizon_end_year",
      "summary",
      "public_review_open_at",
      "public_review_close_at",
    ]) {
      expect(fallback.columns, `the fallback rtp_cycles select lost "${column}"`).toContain(column);
    }
  });

  it("gates the metadata read the same way, and asks for the title it puts in the tab", async () => {
    await generateMetadata({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) });

    const [read] = readsOf("rtp_cycles");
    expect(filterValue(read, "public_share_token")).toBe(SHARE_TOKEN);
    expect(filterValue(read, "public_share_enabled")).toBe(true);
    // Without these the tab reads "undefined", or calls an adopted plan a draft.
    expect(read.columns).toContain("title");
    expect(read.columns).toContain("status");
  });

  it("scopes every child read to THIS plan, never to the table at large", async () => {
    await renderPage();

    for (const table of [
      "rtp_cycle_chapters",
      "project_rtp_cycle_links",
      // The three the shared loader issues. Asserted here too, because what
      // this page controls is the ID it hands the loader — passing the share
      // token, or another cycle's id, is a page-side defect the loader's own
      // tests cannot see.
      "rtp_horizon_bands",
      "rtp_financial_assumptions",
      "rtp_performance_measures",
    ]) {
      const [read] = readsOf(table);
      expect(read, `${table} was never read at all`).toBeTruthy();
      expect(
        filterValue(read, "rtp_cycle_id"),
        `${table} was not scoped to this plan — the service-role client returns every workspace's rows`
      ).toBe(PLAN_ID);
    }
  });
});

// ---------------------------------------------------------------------------
// A link row from another workspace
// ---------------------------------------------------------------------------

/**
 * The database does not yet refuse a link row whose workspace differs from its
 * cycle's or its project's (KI-2026-11-02-053). Through the Data API a member of
 * one workspace can insert a link carrying their own workspace id against any
 * cycle id, or against another workspace's project. The cycle id filter alone
 * publishes the first on this plan's page; the second embeds another agency's
 * project name, summary and cost here. A mocked client answers with the fixture
 * whatever it was filtered on, so the filter is asserted by value and the
 * embedded project's workspace by render.
 */
describe("public RTP document page — links stay inside the plan's workspace", () => {
  it("scopes the project-link read to this plan's workspace as well as its id", async () => {
    await renderPage();

    const [read] = readsOf("project_rtp_cycle_links");
    expect(filterValue(read, "rtp_cycle_id")).toBe(PLAN_ID);
    expect(
      filterValue(read, "workspace_id"),
      "the link read was not scoped to the plan's workspace"
    ).toBe(WORKSPACE_ID);
  });

  it("asks for the plan's workspace on both cycle reads, and for each linked project's workspace", async () => {
    tableErrors.rtp_cycles = {
      message: "column rtp_cycles.annual_inflation_rate does not exist",
      whenSelectIncludes: "annual_inflation_rate",
    };

    await renderPage();

    const [wide, fallback] = readsOf("rtp_cycles");
    expect(wide.columns).toMatch(/\bworkspace_id\b/);
    expect(fallback.columns).toMatch(/\bworkspace_id\b/);
    const [links] = readsOf("project_rtp_cycle_links");
    expect(links.columns).toMatch(/projects\([^)]*\bworkspace_id\b[^)]*\)/);
  });

  it("drops a linked project that belongs to another workspace, from the list and from the money", async () => {
    (tableData.project_rtp_cycle_links as Array<Record<string, unknown>>).push({
      id: "link-foreign",
      portfolio_role: "constrained",
      priority_rationale: "Another agency's rationale.",
      horizon_band_id: "band-1",
      estimated_cost: "900000",
      cost_basis_year: 2026,
      projects: {
        id: "p-foreign",
        workspace_id: OTHER_WORKSPACE_ID,
        name: "Another agency's interchange",
        summary: "Another agency's unpublished summary.",
      },
    });

    await renderPage();

    expect(screen.queryByText("Another agency's interchange")).toBeNull();
    expect(screen.queryByText(/Another agency's unpublished summary/)).toBeNull();
    expect(screen.queryByText(/Another agency's rationale/)).toBeNull();
    // Counted, its $900,000 would push capital plus O&M past the $1,000,000 of
    // revenue and change the published verdict.
    expect(screen.getAllByText("Recorded revenue covers total costs").length).toBeGreaterThan(0);
    expect(screen.getByText("Main Street complete street")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Other costs" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Total cost" })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// The gate: 404 vs. could-not-be-read
// ---------------------------------------------------------------------------

describe("public RTP document page — a failed gate read may not 404", () => {
  it("still 404s when the read SUCCEEDED and no such shared plan exists", async () => {
    tableData.rtp_cycles = null;

    await expect(
      PublicRtpDocumentPage({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) })
    ).rejects.toThrow("notFound");
    expect(notFoundMock).toHaveBeenCalled();
  });

  it("404s on a token too short to be one", async () => {
    await expect(
      PublicRtpDocumentPage({ params: Promise.resolve({ shareToken: "abc" }) })
    ).rejects.toThrow("notFound");
  });

  it("does not 404 when the plan lookup failed, and denies the inference instead", async () => {
    tableErrors.rtp_cycles = { message: "permission denied for table rtp_cycles" };

    await renderPage();

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Plan unavailable/)).toBeTruthy();
    expect(
      screen.getByText(/does not mean the plan is missing, unpublished, or withdrawn/)
    ).toBeTruthy();
  });

  /**
   * BOTH SIDES OF A DEPLOY/MIGRATE WINDOW MUST DEGRADE. A deployment running the
   * new code against a database without migration 20260805000003 answers the
   * wide projection with "column … does not exist". If the gate took that as a
   * failure, a public review period would run with the draft unreadable — so the
   * page retries on the pre-migration projection and keeps the document.
   */
  it("falls back to the pre-migration projection rather than taking the whole draft down", async () => {
    tableErrors.rtp_cycles = {
      message: "column rtp_cycles.annual_inflation_rate does not exist",
      whenSelectIncludes: "annual_inflation_rate",
    };

    await renderPage();

    expect(screen.queryByText(/Plan unavailable/)).toBeNull();
    expect(screen.getByText("Example Region RTP 2050")).toBeTruthy();
    // The review window survives the fallback — it is the reason the fallback
    // exists, since a resident reading a draft during review needs the deadline.
    expect(screen.getByText("Public review is open")).toBeTruthy();
    expect(screen.getByText("Vision, goals, and policy framework")).toBeTruthy();
    // The narrower projection ran, and it does NOT ask for the new columns.
    const projections = selectCalls["rtp_cycles"] ?? [];
    expect(projections.length).toBe(2);
    expect(projections[1]).not.toContain("annual_inflation_rate");
    expect(projections[1]).toContain("public_review_close_at");
  });

  it("does NOT retry — and discloses — when the failure is a permission refusal", async () => {
    // A retry on a permission failure would paper over a security-relevant
    // outcome. `looksLikePendingSchema` deliberately does not match one.
    tableErrors.rtp_cycles = { message: "permission denied for table rtp_cycles" };

    await renderPage();

    expect((selectCalls["rtp_cycles"] ?? []).length).toBe(1);
    expect(screen.getByText(/Plan unavailable/)).toBeTruthy();
  });

  it("never shows the database's own message on the failure shell", async () => {
    tableErrors.rtp_cycles = { message: "permission denied for table rtp_cycles" };

    await renderPage();

    expect(screen.queryByText(/permission denied/)).toBeNull();
    expect(screen.queryByText(/rtp_cycles/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Metadata — the share token is the credential
// ---------------------------------------------------------------------------

describe("public RTP document page — the share token is never handed to a crawler", () => {
  it("sets robots noindex/nofollow on the FOUND branch", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) });

    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(String(metadata.title)).toContain("Example Region RTP 2050");
  });

  it("sets robots noindex/nofollow on the NOT-FOUND branch", async () => {
    tableData.rtp_cycles = null;

    const metadata = await generateMetadata({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) });

    expect(metadata.robots).toEqual({ index: false, follow: false });
    // And it must not leak a title it never read.
    expect(String(metadata.title)).not.toContain("Example Region");
  });

  it("sets robots noindex/nofollow when the metadata read FAILED, and on a short token", async () => {
    tableErrors.rtp_cycles = { message: "permission denied" };
    const failed = await generateMetadata({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) });
    expect(failed.robots).toEqual({ index: false, follow: false });

    const short = await generateMetadata({ params: Promise.resolve({ shareToken: "abc" }) });
    expect(short.robots).toEqual({ index: false, follow: false });
  });
});

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

describe("public RTP document page — the chapters are the document", () => {
  it("renders chapter markdown as sanitised HTML, in reading order", async () => {
    const { container } = await renderPage();

    expect(screen.getByText("Vision, goals, and policy framework")).toBeTruthy();
    // The markdown was rendered, not printed: `## Our goals` became a heading.
    expect(screen.getByRole("heading", { level: 3, name: "Vision, goals, and policy framework" })).toBeTruthy();
    const heading = container.querySelector(".chapter-markdown h4");
    expect(heading?.textContent).toBe("Our goals");
    expect(screen.getByText(/Safer streets and fewer miles driven/)).toBeTruthy();
    expect(screen.queryByText(/## Our goals/)).toBeNull();
  });

  it("says a chapter has no draft text rather than leaving a silent gap", async () => {
    await renderPage();

    expect(screen.getByText("Financial element and fiscal constraint")).toBeTruthy();
    expect(screen.getByText(/No draft text has been published for this chapter yet/)).toBeTruthy();
  });

  it("marks only an unfinished chapter, and shows none of the agency's own checklist words", async () => {
    const { container } = await renderPage();

    expect(screen.getAllByText("Still being written")).toHaveLength(1);
    expect(screen.getByText("Chapter 1")).toBeTruthy();
    expect(container.textContent).not.toMatch(/Required section|Not Started|Complete ·|· Policy/);
  });

  it("discloses a failed chapter read instead of publishing an empty document", async () => {
    tableErrors.rtp_cycle_chapters = { message: "column content_markdown does not exist" };

    await renderPage();

    expect(screen.getByText(/Chapters unavailable/)).toBeTruthy();
    expect(screen.getByText(/not because the plan has none/)).toBeTruthy();
    // The claim a reader would otherwise be left with.
    expect(screen.queryByText(/No chapters have been published for this plan yet/)).toBeNull();
    // The rest of the page still loaded, and still renders.
    expect(screen.getByText("Main Street complete street")).toBeTruthy();
    // And the database's own words never reach the reader.
    expect(screen.queryByText(/content_markdown does not exist/)).toBeNull();
  });

  it("says so plainly when the plan genuinely has no chapters", async () => {
    tableData.rtp_cycle_chapters = [];

    await renderPage();

    expect(screen.getByText(/No chapters have been published for this plan yet/)).toBeTruthy();
    expect(screen.queryByText(/Chapters unavailable/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The review window
// ---------------------------------------------------------------------------

describe("public RTP document page — a resident is never left guessing whether a comment counts", () => {
  it("says review is OPEN when now is inside the window", async () => {
    await renderPage();

    expect(screen.getByText("Public review is open")).toBeTruthy();
    expect(screen.getByText(/Comments opened .* and close /)).toBeTruthy();
  });

  it("says review has NOT OPENED YET when the window is in the future", async () => {
    (tableData.rtp_cycles as Record<string, unknown>).public_review_open_at = NEXT_MONTH;
    (tableData.rtp_cycles as Record<string, unknown>).public_review_close_at = NEXT_YEAR;

    await renderPage();

    expect(screen.getByText("Public review has not opened yet")).toBeTruthy();
    expect(screen.getByText(/may not be counted/)).toBeTruthy();
  });

  it("says review has CLOSED — and still renders the whole draft", async () => {
    (tableData.rtp_cycles as Record<string, unknown>).public_review_open_at = LAST_MONTH;
    (tableData.rtp_cycles as Record<string, unknown>).public_review_close_at = YESTERDAY;

    await renderPage();

    expect(screen.getByText("Public review has closed")).toBeTruthy();
    // THE DOCUMENT IS NOT WITHHELD. A closed review is a reason to say so, not
    // a reason to hide the plan from the people it is about.
    expect(screen.getByText("Vision, goals, and policy framework")).toBeTruthy();
    expect(screen.getByText("Main Street complete street")).toBeTruthy();
  });

  it("prints the deadline on the agency's own clock", async () => {
    Object.assign(tableData.rtp_cycles as object, { public_review_open_at: LAST_MONTH, public_review_close_at: "2099-04-01T01:00:00Z" });
    tableData.workspaces = { time_zone: "America/Los_Angeles", home_country_code: "US" };

    await renderPage();

    expect(screen.getByText(/and close Mar 31, 2099, 6:00 PM PDT\./)).toBeTruthy();
  });

  it("says NO DATES ARE PUBLISHED rather than guessing that review is closed", async () => {
    (tableData.rtp_cycles as Record<string, unknown>).public_review_open_at = null;
    (tableData.rtp_cycles as Record<string, unknown>).public_review_close_at = null;

    await renderPage();

    expect(screen.getByText(/No public review dates have been published for this plan/)).toBeTruthy();
    expect(screen.queryByText("Public review has closed")).toBeNull();
    expect(screen.queryByText("Public review is open")).toBeNull();
  });

  it("names the contradiction when the recorded status and the recorded dates disagree", async () => {
    // Adopted, yet the dates on record say comments are still open.
    (tableData.rtp_cycles as Record<string, unknown>).status = "adopted";

    await renderPage();

    expect(screen.getByText(/Public review record conflict/)).toBeTruthy();
    expect(screen.getByText(/Contact the agency before relying on either/)).toBeTruthy();
  });

  it("raises no contradiction when status and dates agree", async () => {
    await renderPage();

    expect(screen.queryByText(/Public review record conflict/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The recorded status
// ---------------------------------------------------------------------------

/**
 * The heading, the tab title and the footer used to say "draft" whatever the
 * status, so an adopted plan still shared by link called itself a draft.
 */
describe("public RTP document page: it names the plan by its recorded status", () => {
  function setCycle(fields: Record<string, unknown>) {
    Object.assign(tableData.rtp_cycles as Record<string, unknown>, fields);
  }

  async function tabTitle() {
    const metadata = await generateMetadata({ params: Promise.resolve({ shareToken: SHARE_TOKEN }) });
    return { title: String(metadata.title), description: String(metadata.description) };
  }

  it("calls a plan in public review a draft for public review", async () => {
    await renderPage();

    expect(screen.getByText("Regional Transportation Plan · Draft for public review")).toBeTruthy();
    expect(screen.getByText(/read-only public view of a draft plan,/)).toBeTruthy();
    expect((await tabTitle()).title).toBe("Example Region RTP 2050 · Draft for public review");
  });

  it("calls a draft a draft, without saying it is out for review", async () => {
    setCycle({ status: "draft" });

    await renderPage();

    expect(screen.getByText("Regional Transportation Plan · Draft")).toBeTruthy();
    const tab = await tabTitle();
    expect(tab.title).toBe("Example Region RTP 2050 · Draft");
    expect(tab.description).not.toMatch(/public review/i);
  });

  it("never calls an adopted plan a draft, anywhere on the page or in the tab", async () => {
    setCycle({
      status: "adopted",
      summary: "The plan the board adopted.",
      public_review_open_at: LAST_MONTH,
      public_review_close_at: YESTERDAY,
    });

    const { container } = await renderPage();

    expect(screen.getByText("Regional Transportation Plan · Adopted plan")).toBeTruthy();
    expect(screen.getByText(/read-only public view of an adopted plan,/)).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/draft/i);
    // The plan itself is still all there.
    expect(screen.getByText("Vision, goals, and policy framework")).toBeTruthy();
    expect(screen.getByText("No text has been published for this chapter.")).toBeTruthy();

    const tab = await tabTitle();
    expect(tab.title).toBe("Example Region RTP 2050 · Adopted plan");
    expect(`${tab.title} ${tab.description}`).not.toMatch(/draft/i);
  });

  it("does not call a chapter of an adopted plan unfinished", async () => {
    setCycle({ status: "adopted" });
    await renderPage();

    expect(screen.getByText("Financial element and fiscal constraint")).toBeTruthy();
    expect(screen.queryByText("Still being written")).toBeNull();
  });

  it("calls an archived plan archived", async () => {
    setCycle({ status: "archived", summary: null, public_review_close_at: YESTERDAY });

    const { container } = await renderPage();

    expect(screen.getByText("Regional Transportation Plan · Archived plan")).toBeTruthy();
    expect(screen.getByText(/read-only public view of an archived plan,/)).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/draft/i);
    expect((await tabTitle()).title).toBe("Example Region RTP 2050 · Archived plan");
  });

  it("adds no qualifier for a status it does not know", async () => {
    setCycle({ status: "superseded" });

    await renderPage();

    expect(screen.getByText("Regional Transportation Plan")).toBeTruthy();
    expect(screen.getByText(/read-only public view of a plan,/)).toBeTruthy();
    expect((await tabTitle()).title).toBe("Example Region RTP 2050");
  });

  it("claims no status when the plan was not read", async () => {
    tableErrors.rtp_cycles = { message: "permission denied" };

    const { container } = await renderPage();

    expect(screen.getByText("Plan unavailable")).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/draft|adopted|archived/i);
    expect((await tabTitle()).title).toBe("Regional Transportation Plan");

    tableErrors = {};
    tableData.rtp_cycles = null;
    expect((await tabTitle()).title).toBe("Regional Transportation Plan");
  });

  it("replaces the review box with one line once an adopted plan's review has closed", async () => {
    setCycle({ status: "adopted", public_review_open_at: LAST_MONTH, public_review_close_at: YESTERDAY });

    await renderPage();

    expect(screen.queryByText("Public review period")).toBeNull();
    expect(screen.queryByText("Public review has closed")).toBeNull();
    expect(screen.getByText(/^Public review closed .+ UTC$/)).toBeTruthy();
    expect(screen.queryByText(/Public review record conflict/)).toBeNull();
  });

  it("says nothing about review on an adopted plan with no close date on record", async () => {
    setCycle({ status: "adopted", summary: null, public_review_open_at: null, public_review_close_at: null });

    const { container } = await renderPage();

    expect(container.querySelector("#public-review")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/public review/i);
  });

  it("does not say review closed on a date that has not come, and keeps the conflict warning", async () => {
    setCycle({ status: "adopted", public_review_open_at: LAST_MONTH, public_review_close_at: NEXT_MONTH });

    await renderPage();

    expect(screen.queryByText(/^Public review closed /)).toBeNull();
    expect(screen.queryByText("Public review period")).toBeNull();
    expect(screen.getByText(/Public review record conflict/)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// The comment link
// ---------------------------------------------------------------------------

/**
 * The page said "Public review is open" and gave a resident nowhere to comment.
 * It now links the plan's own comment campaigns, and a campaign's address is a
 * credential: one that is private, staged, closed or in another workspace must
 * not reach the HTML at all, so each case below searches the whole markup.
 */
describe("public RTP document page: a resident can send a comment while review is open", () => {
  const LIVE_TOKEN = "livecampaigntoken1";
  const SCOPE_NOTE = /About one chapter|About the whole plan/;

  function campaign(overrides: Record<string, unknown> = {}) {
    return {
      title: "Tell us about the plan",
      workspace_id: WORKSPACE_ID,
      rtp_cycle_id: PLAN_ID,
      rtp_cycle_chapter_id: null,
      status: "active",
      share_token: LIVE_TOKEN,
      allow_public_submissions: true,
      submissions_closed_at: null,
      participation_starts_at: null,
      participation_ends_at: null,
      ...overrides,
    };
  }

  function setCycle(fields: Record<string, unknown>) {
    Object.assign(tableData.rtp_cycles as Record<string, unknown>, fields);
  }

  it("does not invite comments on a draft during its planned review dates", async () => {
    setCycle({ status: "draft" });
    tableData.engagement_campaigns = [campaign()];
    await renderPage();
    expect(screen.queryByText("Public review is open")).toBeNull();
    expect(screen.queryByRole("link", { name: "Send a comment" })).toBeNull();
    expect(screen.getByText("This plan is still a draft")).toBeTruthy();
  });

  it("links the live campaign's page from the open review box", async () => {
    tableData.engagement_campaigns = [campaign()];

    await renderPage();

    const link = screen.getByRole("link", { name: "Send a comment" });
    expect(link.getAttribute("href")).toBe(`/engage/${LIVE_TOKEN}`);
    expect(screen.queryByText(/Partial plan data unavailable/)).toBeNull();
    // A campaign about the whole plan needs no scope note.
    expect(screen.queryByText(SCOPE_NOTE)).toBeNull();
  });

  /*
    Staff may aim a campaign at one chapter, and its comments are then filed
    against that chapter. Offering it as the place to comment on the whole plan
    would misreport what a resident was asked.
  */
  it("names the chapter when the only live campaign is aimed at one chapter", async () => {
    tableData.engagement_campaigns = [campaign({ rtp_cycle_chapter_id: "chapter-1" })];

    await renderPage();

    const link = screen.getByRole("link", { name: "Comment on Vision, goals, and policy framework" });
    expect(link.getAttribute("href")).toBe(`/engage/${LIVE_TOKEN}`);
    expect(screen.getByText("About one chapter")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Send a comment" })).toBeNull();
  });

  it("says a campaign is about one chapter when that chapter is not one of this plan's", async () => {
    tableData.engagement_campaigns = [campaign({ rtp_cycle_chapter_id: "chapter-of-another-plan" })];

    await renderPage();

    const link = screen.getByRole("link", { name: "Tell us about the plan" });
    expect(link.getAttribute("href")).toBe(`/engage/${LIVE_TOKEN}`);
    expect(screen.getByText("About one chapter")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Send a comment" })).toBeNull();
    expect(screen.queryByText(/Comment on /)).toBeNull();
  });

  it("says a campaign is about one chapter when the chapters could not be read", async () => {
    tableData.engagement_campaigns = [campaign({ rtp_cycle_chapter_id: "chapter-1" })];
    tableErrors.rtp_cycle_chapters = { message: "permission denied for table" };

    await renderPage();

    expect(screen.getByRole("link", { name: "Tell us about the plan" }).getAttribute("href")).toBe(
      `/engage/${LIVE_TOKEN}`
    );
    expect(screen.getByText("About one chapter")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Send a comment" })).toBeNull();
  });

  it("marks which campaign is about the whole plan and which is about one chapter", async () => {
    tableData.engagement_campaigns = [
      campaign({ title: "Plan comments", share_token: "wholeplantoken123" }),
      campaign({
        title: "Funding questions",
        share_token: "chaptertoken12345",
        rtp_cycle_chapter_id: "chapter-2",
      }),
    ];

    await renderPage();

    const whole = screen.getByRole("link", { name: "Plan comments" });
    const chapter = screen.getByRole("link", { name: "Funding questions" });
    expect(whole.getAttribute("href")).toBe("/engage/wholeplantoken123");
    expect(chapter.getAttribute("href")).toBe("/engage/chaptertoken12345");
    // Each note sits in the same list item as its own link.
    expect(whole.closest("li")?.textContent).toBe("Plan commentsAbout the whole plan");
    expect(chapter.closest("li")?.textContent).toBe(
      "Funding questionsAbout one chapter: Financial element and fiscal constraint"
    );
  });

  it("lists every live campaign by title when the plan has more than one", async () => {
    tableData.engagement_campaigns = [
      campaign({ title: "Workshop comments", share_token: "workshoptoken1234" }),
      campaign({ title: "Online survey", share_token: "surveytoken123456" }),
    ];

    await renderPage();

    expect(screen.getByText("Send a comment")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Workshop comments" }).getAttribute("href")).toBe(
      "/engage/workshoptoken1234"
    );
    expect(screen.getByRole("link", { name: "Online survey" }).getAttribute("href")).toBe(
      "/engage/surveytoken123456"
    );
    // Both are about the whole plan, so neither needs a scope note.
    expect(screen.queryByText(SCOPE_NOTE)).toBeNull();
  });

  it.each([
    ["staged", { status: "draft" }],
    ["closed", { status: "closed" }],
    ["view only", { allow_public_submissions: false }],
    ["past its comment dates", { participation_ends_at: YESTERDAY }],
  ])("shows no link and no address for a campaign that is %s", async (_name, overrides) => {
    tableData.engagement_campaigns = [campaign(overrides)];

    const { container } = await renderPage();

    expect(screen.getByText("Public review is open")).toBeTruthy();
    expect(screen.queryByText("Send a comment")).toBeNull();
    expect(container.innerHTML).not.toContain(LIVE_TOKEN);
    expect(container.innerHTML).not.toContain("/engage/");
  });

  it("never shows a campaign from another workspace that points at this plan", async () => {
    // The fake answers whatever it was filtered on, as a forged row would.
    tableData.engagement_campaigns = [
      campaign({ workspace_id: OTHER_WORKSPACE_ID, share_token: "otherworkspacetoken" }),
    ];

    const { container } = await renderPage();

    expect(screen.queryByText("Send a comment")).toBeNull();
    expect(container.innerHTML).not.toContain("otherworkspacetoken");
  });

  it("scopes the campaign read to this plan and to this plan's workspace", async () => {
    await renderPage();

    const [read] = readsOf("engagement_campaigns");
    expect(read, "engagement_campaigns was never read").toBeTruthy();
    expect(filterValue(read, "rtp_cycle_id")).toBe(PLAN_ID);
    expect(filterValue(read, "workspace_id")).toBe(WORKSPACE_ID);
  });

  it.each([
    ["closed", { public_review_open_at: LAST_MONTH, public_review_close_at: YESTERDAY }],
    ["not open yet", { public_review_open_at: NEXT_MONTH, public_review_close_at: NEXT_YEAR }],
    ["not scheduled", { public_review_open_at: null, public_review_close_at: null }],
    ["over because the plan is adopted", { status: "adopted" }],
  ])("shows no link, and reads no campaign, when review is %s", async (_name, fields) => {
    tableData.engagement_campaigns = [campaign()];
    setCycle(fields);

    const { container } = await renderPage();

    expect(screen.queryByText("Send a comment")).toBeNull();
    expect(container.innerHTML).not.toContain(LIVE_TOKEN);
    expect(readsOf("engagement_campaigns")).toEqual([]);
  });

  it("still renders the plan, with no link, when the campaign read failed, and says so", async () => {
    tableData.engagement_campaigns = [campaign()];
    tableErrors.engagement_campaigns = { message: "permission denied for table engagement_campaigns" };

    const { container } = await renderPage();

    expect(screen.getByText("Example Region RTP 2050")).toBeTruthy();
    expect(screen.getByText("Vision, goals, and policy framework")).toBeTruthy();
    // A failed campaign read costs the link and nothing else.
    expect(screen.getAllByText("Recorded revenue covers total costs").length).toBeGreaterThan(0);
    expect(screen.queryByText("Send a comment")).toBeNull();
    expect(container.innerHTML).not.toContain("/engage/");
    expect(screen.getByText(/could not read the comment page for this plan/)).toBeTruthy();
    expect(screen.getByText("The comment page could not be loaded. Try again shortly.")).toBeTruthy();
    expect(container.textContent ?? "").not.toContain("permission denied");
    // A failed read is not "none": the page must not say nothing takes comments.
    expect(screen.queryByText(NO_COMMENT_PAGE)).toBeNull();
  });

  /*
    The dead end: "Public review is open", the dates, and no way to comment.
    A plan with no campaign taking comments now says so and says what to do.
    It says only what was checked. A campaign can be live and view-only, or
    open for comments next month, so the line never says no comment page exists.
  */
  const NO_COMMENT_PAGE =
    "This plan is not taking comments online right now. To comment, contact the agency that published it.";

  it.each([
    ["has no campaign", []],
    ["has only a closed campaign", [{ status: "closed" }]],
    ["has only a view-only campaign", [{ allow_public_submissions: false }]],
    ["has only a campaign whose comment dates start later", [{ participation_starts_at: NEXT_MONTH }]],
  ])("tells a resident how to comment when the plan %s", async (_name, overridesList) => {
    tableData.engagement_campaigns = (overridesList as Record<string, unknown>[]).map((overrides) => campaign(overrides));

    const { container } = await renderPage();

    expect(screen.getByText("Public review is open")).toBeTruthy();
    expect(screen.getByText(NO_COMMENT_PAGE)).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/no online comment page/i);
  });

  it("does not say there is no comment page when there is one", async () => {
    tableData.engagement_campaigns = [campaign()];

    await renderPage();

    expect(screen.getByRole("link", { name: "Send a comment" })).toBeTruthy();
    expect(screen.queryByText(NO_COMMENT_PAGE)).toBeNull();
  });

  it.each([
    ["closed", { public_review_open_at: LAST_MONTH, public_review_close_at: YESTERDAY }],
    ["not open yet", { public_review_open_at: NEXT_MONTH, public_review_close_at: NEXT_YEAR }],
    ["over because the plan is adopted", { status: "adopted" }],
  ])("does not say it when review is %s", async (_name, fields) => {
    tableData.engagement_campaigns = [];
    setCycle(fields);

    await renderPage();

    expect(screen.queryByText(NO_COMMENT_PAGE)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The financial element
// ---------------------------------------------------------------------------

describe("public RTP document page — the fiscal verdict is never computed from a failed read", () => {
  it("reports the verdict and the dollar basis when everything loaded", async () => {
    await renderPage();

    // The verdict rides on the summary AND on each period's row, so more than
    // one match is expected — a single-match query here would start failing the
    // day a second period was added, which is not a defect.
    expect(screen.getAllByText("Recorded revenue covers total costs").length).toBeGreaterThan(0);
    // The engine's own sentence, which carries the basis with the number.
    expect(screen.getByText(/in constant 2026 dollars/)).toBeTruthy();
    expect(screen.getByText(/not year-of-expenditure figures/)).toBeTruthy();
  });

  /*
    The public page alone left the plan's horizon out of the check, so residents
    read "covers total costs" for a plan whose staff page and packet said "Not
    determined". One plan, every surface.
  */
  async function everySurface(): Promise<string[]> {
    const cycle = tableData.rtp_cycles as Parameters<typeof buildRtpCycleExportInput>[0]["cycle"];
    cycle.updated_at = LAST_MONTH;
    const supabase = { from: fromMock } as unknown as Parameters<typeof buildRtpCycleExportInput>[0]["supabase"];

    const pages = [(await renderPage()).container.textContent ?? ""];
    const { bands, lines } = await loadRtpFinancialElement(
      supabase as unknown as Parameters<typeof loadRtpFinancialElement>[0], PLAN_ID);
    pages.push(render(
      <RtpFinancialElementSection rtpCycleId={PLAN_ID} plan={cycle} bands={bands} lines={lines} measures={[]}
        projects={[{ linkId: "link-1", projectId: "p1", projectName: "Main Street", portfolioRole: "constrained",
          horizonBandId: "band-1", estimatedCost: "400000", costBasisYear: 2026 }]}
        readFailed={false} measuresReadFailed={false} canWrite={false} lineTranscriptions={{}} measureTranscriptions={{}} />
    ).container.textContent ?? "");
    for (const composition of [
      { kind: "whole_plan" as const },
      { kind: "report_sections" as const, sectionKeys: ["financial_element"] },
    ]) {
      const built = await buildRtpCycleExportInput({
        supabase, cycle, audit: { warn: () => undefined }, packetRecords: { examined: false },
        presentation: { documentTitle: null, composition },
      });
      if (!built.ok) throw new Error(built.refusal.message);
      pages.push(renderRtpExportDocumentHtml(built.document));
    }

    expect(pages).toHaveLength(4);
    return pages;
  }

  it("gives the staff page, the export, the board packet and the public page one answer when no operations cost is recorded", async () => {
    tableData.rtp_financial_assumptions = (tableData.rtp_financial_assumptions as Array<{ entry_kind: string }>)
      .filter((line) => line.entry_kind === "revenue");

    for (const page of await everySurface()) {
      expect(page).toContain("Not determined");
      expect(page).toContain("Not recorded");
      expect(page).toMatch(/operations and maintenance costs[^.]*, so the total cost is incomplete/);
      expect(page).not.toMatch(/Recorded revenue covers total costs|Costs covered/);
    }
  });

  it("gives the staff page, the export, the board packet and the public page one answer when years have no period", async () => {
    (tableData.rtp_cycles as { horizon_end_year: number }).horizon_end_year = 2050;

    for (const page of await everySurface()) {
      expect(page).toContain("Not determined");
      expect(page).toContain("2036–2050");
      expect(page).not.toContain("Recorded revenue covers total costs");
    }
  });

  it("computes NOTHING when the project links failed — the verdict would be a lie", async () => {
    tableErrors.project_rtp_cycle_links = { message: "permission denied for table projects" };

    await renderPage();

    // Without the guard the engine sees zero constrained projects against
    // $1,000,000 of revenue and publishes "Recorded revenue covers total costs" on a public
    // page, on the strength of a broken query.
    expect(screen.queryAllByText("Recorded revenue covers total costs")).toEqual([]);
    expect(screen.getByText(/Financial summary unavailable/)).toBeTruthy();
    expect(screen.getByText(/could report this plan as affordable when it is not/)).toBeTruthy();
    // And the project list says the same thing in its own terms.
    expect(screen.getByText(/The project lists could not be read/)).toBeTruthy();
    expect(screen.queryByText(/No projects have been published for this plan yet/)).toBeNull();
  });

  it("computes nothing when the ledger read failed", async () => {
    tableErrors.rtp_financial_assumptions = { message: "permission denied" };

    await renderPage();

    expect(screen.queryAllByText("Recorded revenue covers total costs")).toEqual([]);
    expect(screen.getByText(/Financial summary unavailable/)).toBeTruthy();
  });

  it("computes nothing when the horizon bands failed", async () => {
    tableErrors.rtp_horizon_bands = { message: "permission denied" };

    await renderPage();

    expect(screen.queryAllByText("Recorded revenue covers total costs")).toEqual([]);
    expect(screen.getByText(/Financial summary unavailable/)).toBeTruthy();
  });

  /**
   * A FAILED BAND READ MUST NOT BE REPORTED AS A PROPERTY OF THE PROJECTS.
   * Grouping against an empty band list resolves every project to "No period
   * assigned" — a specific claim about the plan, made about projects whose
   * period is recorded perfectly well, on the strength of a failed query.
   */
  it("does not label every project 'No period assigned' when the periods could not be read", async () => {
    tableErrors.rtp_horizon_bands = { message: "permission denied" };

    await renderPage();

    expect(screen.queryByText("No period assigned")).toBeNull();
    // The projects are still shown — one failed read does not blank the list.
    expect(screen.getByText("Main Street complete street")).toBeTruthy();
    expect(screen.getByText("Regional trail extension")).toBeTruthy();
    expect(
      screen.getByText(/listed without a period. This does not mean they have none/)
    ).toBeTruthy();
  });

  it("still labels a genuinely unassigned project as having no period", async () => {
    (tableData.project_rtp_cycle_links as Array<Record<string, unknown>>)[1].horizon_band_id = null;

    await renderPage();

    expect(screen.getByText("No period assigned")).toBeTruthy();
  });

  it("reports NOT DETERMINED — never a total — when a constrained project has no cost", async () => {
    (tableData.project_rtp_cycle_links as Array<Record<string, unknown>>)[0].estimated_cost = null;

    await renderPage();

    expect(screen.getAllByText("Not determined").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/has no published cost/).length).toBeGreaterThan(0);
    // The period row uses the resident sentence too, not the planner's.
    expect(screen.getByText("1 project in this period has no published cost.")).toBeTruthy();
    expect(screen.queryAllByText("Recorded revenue covers total costs")).toEqual([]);
  });

  /*
    Residents read instructions meant for staff: "Add the periods this plan
    programmes money across" and "Zero revenue is an empty financial element,
    not an over-committed plan." A plan with nothing entered now says one plain
    line, for a draft and for an adopted plan alike.
  */
  it.each(["draft", "adopted"])("says one plain line when a %s plan has no financial records", async (status) => {
    Object.assign(tableData.rtp_cycles as Record<string, unknown>, { status });
    tableData.rtp_horizon_bands = [];
    tableData.rtp_financial_assumptions = [];
    tableData.project_rtp_cycle_links = [];

    const { container } = await renderPage();

    expect(screen.getByText("The agency has not published costs and revenue for this plan yet.")).toBeTruthy();
    expect(screen.getByText("No projects have been published for this plan yet.")).toBeTruthy();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/Add the periods|Zero revenue|horizon bands|could not be compared/);
    expect(screen.queryByText("Not determined")).toBeNull();
  });

  /*
    The one line used to show for every plan with no periods. This plan has no
    periods and a $400,000 project, so the page said "has not published costs"
    and then listed that cost under Project lists.
  */
  it("does not say no costs are published above a project list that shows a cost", async () => {
    tableData.rtp_horizon_bands = [];
    tableData.rtp_financial_assumptions = [];

    const { container } = await renderPage();

    const text = container.textContent ?? "";
    expect(text).toContain("$400,000");
    expect(text).not.toContain("The agency has not published costs and revenue for this plan yet.");
    expect(screen.getByText("Not determined")).toBeTruthy();
    expect(text).toContain("The agency has not published the periods this plan's money is planned across");
    expect(text).toContain("1 project in the constrained program is not assigned to a funding period, so its cost is not counted.");
    expect(text).toContain("1 project is in the constrained program, and 1 is on the illustrative list");
    expect(text).not.toMatch(/Add the periods|Zero revenue|horizon bands/);
  });

  it("tells residents what is missing without telling them to fix it", async () => {
    // Revenue is gone but the periods are still there: a part-entered plan.
    tableData.rtp_financial_assumptions = [];

    const { container } = await renderPage();

    const text = container.textContent ?? "";
    expect(text).toContain("The agency has not published expected revenue for this plan yet");
    expect(text).not.toMatch(/Zero revenue|No revenue assumptions have been recorded|Record an annual/);
  });

  it("uses American spelling throughout the page", async () => {
    const { container } = await renderPage();

    expect(container.textContent ?? "").not.toMatch(/programmes?\b|colour|recognis|neighbour/i);
    expect(container.textContent ?? "").toContain("in the constrained program");
  });

  it("shows an unpriced project as unpriced, never as $0", async () => {
    await renderPage();

    // The illustrative project in the fixture has no cost recorded.
    expect(screen.getByText("No cost recorded")).toBeTruthy();
    // The new Other costs column is legitimately zero. No project may show $0.
    expect(screen.getByText("$0").closest("tr")).toHaveTextContent("First ten years");
  });

  it("shows a project's cost to the cent, as the table above it does", async () => {
    (tableData.project_rtp_cycle_links as Array<Record<string, unknown>>)[0].estimated_cost = "400000.75";
    await renderPage();

    const heading = screen.getByRole("heading", { name: "Main Street complete street" });
    expect(heading.closest("li")).toHaveTextContent("$400,000.75");
    expect(screen.getByRole("region", { name: "Revenue and costs by period" })).toHaveTextContent("$400,000.75");
  });

  it("states once what the funding figures do not establish", async () => {
    await renderPage();
    expect(screen.getAllByText(/do not establish legal compliance or authorize spending/)).toHaveLength(1);
  });

  it("labels every amount where the column headings are hidden, and gives the table room on a desktop", async () => {
    await renderPage();
    const region = screen.getByRole("region", { name: "Revenue and costs by period" });
    expect(region.querySelector("thead")).toHaveClass("hidden", "@5xl:table-header-group");
    const cells = [...region.querySelectorAll("tbody tr:first-child td")].map((cell) => cell.firstElementChild?.textContent);
    expect(cells).toEqual(["Revenue", "Projects", "O&M", "Other costs", "Total cost", "Balance", "Status"]);
    expect(region.parentElement).toHaveClass("xl:-mx-[19.25rem]");
  });

  it("does not say an illustrative project is one the plan pays for", async () => {
    await renderPage();
    const intro = screen.getByRole("heading", { name: "Project lists" }).nextElementSibling;
    expect(intro).toHaveTextContent("The projects linked to this plan, grouped by funding period.");
  });

  it("renders a measured zero as zero and a negative target as negative, never as absent", async () => {
    await renderPage();

    // Zero deaths is a target, not a missing target.
    expect(screen.getByText("Traffic deaths per year")).toBeTruthy();
    expect(screen.getByText(/Target: 0 deaths \(2050\)/)).toBeTruthy();
    // And a measure is NOT money: a negative is the whole point of a
    // reduction target, so the money parser's "negative means data-entry
    // error" rule must not be applied to it.
    expect(screen.getByText("Change in miles driven per person")).toBeTruthy();
    expect(screen.getByText(/Baseline: 0 percent \(2024\) · Target: -12 percent \(2050\)/)).toBeTruthy();
    expect(screen.queryAllByText(/Not recorded/)).toEqual([]);
  });

  it("discloses a failed performance-measure read rather than reporting none", async () => {
    tableErrors.rtp_performance_measures = { message: "relation does not exist" };

    await renderPage();

    expect(screen.getByText(/The performance measures could not be read/)).toBeTruthy();
    expect(screen.queryByText(/No performance measures have been published/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Read-failure discipline as a whole
// ---------------------------------------------------------------------------

describe("public RTP document page — a failed read is disclosed, never rendered as absence", () => {
  it("discloses the failure at the top of the page, in the reader's terms", async () => {
    tableErrors.rtp_cycle_chapters = { message: "permission denied for table" };

    await renderPage();

    expect(screen.getByText(/Partial plan data unavailable/)).toBeTruthy();
    expect(screen.getByText(/could not read the chapters of this plan/)).toBeTruthy();
    expect(screen.getByText(/would not mean the records are absent/)).toBeTruthy();
  });

  it("never shows the database's own message to the public, whichever read failed", async () => {
    tableErrors.rtp_horizon_bands = { message: "permission denied for relation rtp_horizon_bands" };
    tableErrors.rtp_performance_measures = { message: "column sort_order does not exist" };

    await renderPage();

    expect(screen.queryByText(/permission denied/)).toBeNull();
    expect(screen.queryByText(/column sort_order does not exist/)).toBeNull();
  });

  it("stays silent when every read succeeded", async () => {
    await renderPage();

    expect(screen.queryByText(/Partial plan data unavailable/)).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
    expect(screen.queryByText(/could not be assembled/)).toBeNull();
  });
});

it.each([
  ["PGRST002", "Could not query the database for the schema cache. Retrying.", false],
  ["PGRST002", "column rtp_cycles.performance_snapshot does not exist", true],
  ["42703", "column other.performance_snapshot does not exist", false],
])("keeps an adopted plan unavailable on %s (%s) even if a narrower read would work", async (code, message, deleted) => {
  Object.assign(tableData.rtp_cycles as object, { status: "adopted" });
  if (deleted) tableData.rtp_performance_measures = [];
  else (tableData.rtp_performance_measures as Array<{ target_value: string }>)[0].target_value = "18";
  tableErrors.rtp_cycles = { code, message, whenSelectIncludes: "performance_snapshot" };
  await renderPage();
  expect(readsOf("rtp_cycles").map((read) => read.columns)).toEqual([expect.stringContaining("performance_snapshot")]);
  expect(readsOf("rtp_performance_measures")).toHaveLength(0);
  expect(screen.getByText("Plan unavailable")).toBeVisible();
});

it("keeps the share gate and fiscal columns when only the adoption snapshot is uninstalled", async () => {
  tableErrors.rtp_cycles = { message: "column rtp_cycles.performance_snapshot does not exist", whenSelectIncludes: "performance_snapshot" };
  await renderPage();
  const [, fallback] = readsOf("rtp_cycles");
  expect(filterValue(fallback, "public_share_token")).toBe(SHARE_TOKEN);
  expect(filterValue(fallback, "public_share_enabled")).toBe(true);
  expect(fallback.columns).toContain("annual_inflation_rate");
  expect(fallback.columns).not.toContain("performance_snapshot");
});

it.each(["adopted", "archived"])("withholds editable targets on an older %s plan, including after reopening", async (status) => {
  const cycle = tableData.rtp_cycles as Record<string, unknown>;
  Object.assign(cycle, { status, performance_snapshot: null });
  const measure = { label: "Travel time", unit: "days", target_value: "4", id: "m" };
  tableData.rtp_performance_measures = [measure];
  const check = async () => {
    const view = await renderPage();
    expect.soft(view.container.textContent).toContain("Historical performance targets are unavailable");
    expect.soft(view.container.textContent).not.toMatch(/Travel time|Target: (4|18) days|No performance measures have been published/);
    view.unmount();
  };
  await check();
  measure.target_value = "18";
  await check();
  tableData.rtp_performance_measures = [];
  await check();
  // The migration marks a reopened legacy record with JSON null, distinct from SQL NULL.
  Object.assign(cycle, { status: "draft", performance_snapshot: "null" });
  tableData.rtp_performance_measures = [measure];
  await check();
  expect(readsOf("rtp_cycles")[0].columns).toContain("performance_snapshot::text");
  expect(readsOf("rtp_performance_measures")).toHaveLength(0);
  expect(readsOf("rtp_measure_results")).toHaveLength(0);
});

it("withholds historical targets without the migration and still shows draft measures", async () => {
  tableErrors.rtp_cycles = { code: "42703", message: "column rtp_cycles.performance_snapshot does not exist", whenSelectIncludes: "performance_snapshot" };
  const draft = await renderPage();
  expect(draft.container.textContent).toContain("Target: 0");
  draft.unmount();
  Object.assign(tableData.rtp_cycles as object, { status: "adopted" });
  const adopted = await renderPage();
  expect(adopted.container.textContent).toContain("Historical performance targets are unavailable");
  expect(adopted.container.textContent).not.toContain("Target: 0");
});

it("reads the archived copy as text and distinguishes a recorded empty list from unavailable history", async () => {
  const cycle = tableData.rtp_cycles as Record<string, unknown>;
  Object.assign(cycle, { status: "archived", performance_snapshot: JSON.stringify([
    { id: "original", label: "Travel time", unit: "days", targetValue: "4" },
  ]) });
  const archived = await renderPage();
  expect(archived.container.textContent).toContain("Target: 4 days");
  archived.unmount();
  cycle.performance_snapshot = "[]";
  const empty = await renderPage();
  expect(empty.container.textContent).toContain("No performance measures have been published");
  expect(empty.container.textContent).not.toContain("Historical performance targets are unavailable");
  expect(readsOf("rtp_performance_measures")).toHaveLength(0);
});

it("uses the adoption copy even after the measure and target have been deleted", async () => {
  Object.assign(tableData.rtp_cycles as object, { status: "adopted", performance_snapshot: [
    { id: "historic", label: "Original", unit: "days", targetValue: "99999999999999.9999" },
  ] });
  tableData.rtp_performance_measures = [];
  tableData.rtp_measure_results = [{ id: "first", measure_id: "historic", own_plan: true, yr: 2020, value: "99999999999999.9998",
    unit: "days", source: "Original survey", target_value: "99999999999999.9999", difference: "-0.0001" }];
  const { container } = await renderPage();
  expect(container.textContent).toContain("Target: 99,999,999,999,999.9999 days");
  expect(screen.getByRole("region", { name: "Performance results" })).toHaveTextContent("-0.0001");
  expect(readsOf("rtp_cycles")[0].columns).toContain("performance_snapshot");
});

it("reads both measure values as exact text and keeps the last target digit", async () => {
  (tableData.rtp_performance_measures as Array<{ target_value: string }>)[0].target_value = "90000000000000.0001";
  const { container } = await renderPage();
  expect(container.textContent).toContain("Target: 90,000,000,000,000.0001");
  expect(RTP_PERFORMANCE_MEASURE_COLUMNS).toContain("target_value::text");
  expect(RTP_PERFORMANCE_MEASURE_COLUMNS).toContain("baseline_value::text");
});

it("publishes results only for this plan and a displayed target, with no private fields", async () => {
  (tableData.rtp_performance_measures as Array<{ target_value: string | null }>)[1].target_value = null;
  (tableData.rtp_performance_measures as Array<{ target_value: string | null }>)[0].target_value = "0.0125";
  const row = { id: "a", measure_id: "measure-1", own_plan: true, yr: 2020, value: "0", unit: "hours", source: "Survey result",
    target_value: null, target_year: null, difference: null, note: "Secret note", reason: "Secret correction", recorded_by: "Secret actor" };
  tableData.rtp_measure_results = [row, { ...row, id: "b", measure_id: "measure-2", source: "Secret target" },
    { ...row, id: "c", own_plan: false, source: "Secret area" }, { ...row, id: "d", yr: 2021, source: "Secret withdrawal", withdrawn: true }];
  const { container } = await renderPage();
  expect(container.textContent).toContain("Survey result");
  expect(container.textContent).not.toContain("Secret");
  expect(screen.getByRole("region", { name: "Performance results" })).toHaveTextContent("2021Withdrawn");
  // The measure line above the table keeps every stored digit, like the table does.
  expect(container.textContent).toContain("Target: 0.0125");
  // The measure has a target now. The result was entered before it did.
  expect(container.textContent).toContain("0 hoursNoneNot compared");
  const read = readsOf("rtp_measure_results")[0];
  expect(read.columns).not.toMatch(/note|reason|recorded_by/);
  expect(read.filters).toEqual(expect.arrayContaining([
    { column: "workspace_id", value: WORKSPACE_ID }, { column: "rtp_cycle_id", value: [PLAN_ID] },
    { column: "in_document", value: true }, { column: "own_plan", value: true },
  ]));
});
