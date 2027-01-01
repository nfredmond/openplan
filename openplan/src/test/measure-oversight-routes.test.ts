import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * THE TWO ROUTES THAT PUBLISH A MEASURE FUND — the share switch and the annual
 * statement.
 *
 * ============================================================================
 * WHY THESE NEED THEIR OWN FILE
 * ============================================================================
 *
 * `measure-oversight-public-page.test.tsx` drives the page and
 * `measure-oversight-statement.test.ts` drives the document builder. Neither
 * touches the routes, and the routes are where the two decisions with
 * consequences live: whether a share token is minted or reused, and how one
 * fiscal year is CUT OUT of a fund's whole history before any figure is
 * derived. Both are the sort of mechanical plumbing this repository's audits
 * keep finding hollow.
 *
 * ============================================================================
 * WHAT IS MOCKED AND WHAT IS NOT
 * ============================================================================
 *
 * The Supabase client and the membership lookup are mocked. `canAccessWorkspaceAction`
 * is NOT — `authorizeMeasureWrite` runs for real against the real role matrix,
 * so "a viewer may not publish" is a statement about the product's policy table
 * rather than about a boolean this file invented. The ledgers and the document
 * builder are not mocked either: the statement route's output below is the
 * document a person would actually download.
 *
 * WHAT A MOCKED CLIENT CANNOT PROVE: RLS, and a missing `.select()` column.
 * Every filter the routes apply is therefore RECORDED and asserted — the
 * `.eq()` chain IS the tenant scope on a service-role-adjacent path, and a fake
 * that ignores its arguments proves none of it (the recorded lesson in
 * `service-role-pages-have-no-rls-net`).
 *
 * Mutation results are recorded at the bottom of this file.
 */

const createClientMock = vi.fn();
const membershipMock = vi.fn();
const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const MEASURE_ID = "44444444-4444-4444-8444-444444444444";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const PROGRAM_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "00000000-0000-4000-8000-000000000001";

const ORDINANCE_RULE = {
  version: 1,
  offTheTop: [{ id: "admin", label: "Administration", percent: 1 }],
  /*
   * ONE RESERVE OF EACH KIND, because they behave differently and a fixture
   * with only one cannot tell them apart. A 'gross' reserve reduces the pool
   * before the categories are cut; a 'category:' reserve comes out of ONE
   * purpose after the cut, and only the second needs the "kept back out of"
   * column to say anything.
   */
  reserves: [
    { id: "rainy_day", label: "Rainy-day fund", basis: "gross", percent: 2 },
    { id: "transit_hold", label: "Bus replacement fund", basis: "category:transit", percent: 10 },
  ],
  categories: [
    { id: "streets", label: "Local streets", percentOfAllocable: 70, distribution: { kind: "pooled" } },
    { id: "transit", label: "Transit service", percentOfAllocable: 30, distribution: { kind: "pooled" } },
  ],
  basisDefinitions: [],
};

type Scenario = {
  role: string;
  rules?: Array<Record<string, unknown>>;
  pageSize?: number;
  extraCount?: string;
  fund: Record<string, unknown> | null;
  /** Every period the FUND has. The route is expected to ask for one year. */
  periods: Array<Record<string, unknown>>;
  payments?: Array<Record<string, unknown>>;
  claims: Array<Record<string, unknown>>;
  allocations: Array<Record<string, unknown>>;
  /** What the ordinance took out of each period, across every year the fund has. */
  takes: Array<Record<string, unknown>>;
  /** What the ordinance kept back out of each period, across every year the fund has. */
  reserves: Array<Record<string, unknown>>;
  basisValues?: Array<Record<string, unknown>>;
  updateReturns: Array<Record<string, unknown>>;
  errors: Record<string, { message: string }>;
  /** The workspace's recorded time zone, read by the statement's date line. */
  workspaceTimeZone?: string | null;
};

let scenario: Scenario;
let capturedSelects: Array<{ table: string; columns: string }> = [];
let capturedUpdates: Array<Record<string, unknown>> = [];
let capturedFilters: Array<{ table: string; column: string; value: unknown }> = [];

function rowsFor(table: string): unknown {
  switch (table) {
    case "measure_funds":
      return scenario.fund;
    case "programs":
      return { id: PROGRAM_ID, title: "Example County Transportation Measure" };
    case "workspaces":
      return {
        id: WORKSPACE_ID,
        name: "Example County Transportation Commission",
        time_zone: scenario.workspaceTimeZone ?? null,
        home_country_code: null,
      };
    case "measure_fund_periods":
      return scenario.periods;
    case "measure_recipient_basis_values":
      return scenario.basisValues ?? [];
    case "measure_recipients":
      return [{ id: "r-1", measure_fund_id: MEASURE_ID, name: "City of Example Falls", recipient_kind: "municipality",
        created_at: "2025-07-01T09:00:00+00:00", updated_at: "2025-07-01T09:00:00+00:00" }];
    case "measure_allocation_rules":
      return scenario.rules ?? [{ id: "rule-1", rule: ORDINANCE_RULE, effective_from: "2025-01-01" }];
    case "measure_allocations":
      return scenario.allocations;
    case "measure_period_off_the_top":
      return scenario.takes;
    case "measure_period_reserve":
      return scenario.reserves;
    case "measure_retention_payments":
      return scenario.payments ?? [];
    case "measure_claims":
      return scenario.claims;
    case "measure_moe_records":
      return [];
    default:
      throw new Error(`Unexpected table: ${table}`);
  }
}

/**
 * A chain that honours `.eq()` on the columns the routes actually scope by.
 *
 * `fiscal_year_label` is applied for real rather than recorded and ignored:
 * the whole point of the statement route is that a year is cut out BEFORE the
 * ledgers see it, and a fake that returned every row regardless would make a
 * route that forgot the filter indistinguishable from one that applied it.
 */
function chain(table: string, rows: unknown): Record<string, unknown> {
  const error = scenario.errors[table] ?? null;
  const result = { data: error ? null : rows, error };
  const node: Record<string, unknown> = {
    maybeSingle: async () => (Array.isArray(result.data) ? { data: result.data[0] ?? null, error } : result),
    single: async () => result,
    then: (resolve: (value: unknown) => unknown) => resolve(result),
  };
  node.eq = (column: string, value: unknown) => {
    capturedFilters.push({ table, column, value });
    const next = Array.isArray(rows)
      ? (rows as Array<Record<string, unknown>>).filter(
          (row) => !(column in row) || row[column] === value
        )
      : rows;
    return chain(table, next);
  };
  node.in = (column: string, values: readonly unknown[]) => {
    capturedFilters.push({ table, column, value: values });
    const next = Array.isArray(rows)
      ? (rows as Array<Record<string, unknown>>).filter(
          (row) => !(column in row) || values.includes(row[column])
        )
      : rows;
    return chain(column === "corrects" ? table + "#corrects" : table, next);
  };
  node.order = () => chain(table, rows);
  node.limit = () => chain(table, rows);
  node.range = (from: number, to: number) => {
    if (error || !Array.isArray(rows)) return { data: null, count: null, error };
    return {
      data: rows.slice(from, Math.min(to + 1, from + (scenario.pageSize ?? rows.length))),
      count: rows.length + (scenario.extraCount === table ? 1 : 0),
      error: null,
    };
  };
  return node;
}

const fromMock = vi.fn((table: string) => ({
  select: (columns: string) => {
    capturedSelects.push({ table, columns });
    return chain(table, rowsFor(table));
  },
  update: (row: Record<string, unknown>) => {
    capturedUpdates.push(row);
    const updateChain = (): Record<string, unknown> => ({
      eq: (column: string, value: unknown) => {
        capturedFilters.push({ table: `${table}#update`, column, value });
        return updateChain();
      },
      select: (columns: string) => {
        capturedSelects.push({ table: `${table}#update`, columns });
        const error = scenario.errors[`${table}#update`] ?? null;
        return Promise.resolve({ data: error ? null : scenario.updateReturns, error });
      },
    });
    return updateChain();
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => mockAudit,
}));
vi.mock("@/lib/workspaces/current", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    loadCurrentWorkspaceMembership: async () => membershipMock(),
  };
});

import { POST as setPublicShare } from "@/app/api/measures/[measureId]/public-share/route";
import { GET as getStatement } from "@/app/api/measures/[measureId]/statement/route";
import { MEASURE_OVERSIGHT_COPY } from "@/lib/measures/oversight";
import { PROHIBITED_PUBLIC_CLAIMS, sourceWithoutExplicitCaveats } from "./public-page-claims-guardrails.test";

function measureContext() {
  return { params: Promise.resolve({ measureId: MEASURE_ID }) };
}

function sharePost(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/measures/${MEASURE_ID}/public-share`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function statementGet(query: string) {
  return new NextRequest(`http://localhost/api/measures/${MEASURE_ID}/statement${query}`);
}

/** A fund with two fiscal years on the books — the statement must see one. */
function defaultScenario(): Scenario {
  return {
    role: "admin",
    fund: {
      id: MEASURE_ID,
      workspace_id: WORKSPACE_ID,
      program_id: PROGRAM_ID,
      currency_code: "USD",
      rate_label: "Half-cent sales tax",
      ordinance_reference: "Ordinance 2024-11",
      receipt_cadence: "quarterly",
      public_share_enabled: false,
      public_share_token: null,
    },
    periods: [
      {
        id: "p-2025",
        measure_fund_id: MEASURE_ID,
        period_label: "FY25 Q4",
        fiscal_year_label: "FY 2025",
        period_start: "2025-04-01",
        period_end: "2025-06-30",
        received_amount: "2000000.00",
        received_on: "2025-07-18",
      },
      {
        id: "p-2026a",
        measure_fund_id: MEASURE_ID,
        period_label: "FY26 Q1",
        fiscal_year_label: "FY 2026",
        period_start: "2025-07-01",
        period_end: "2025-09-30",
        received_amount: "4812340.17",
        received_on: "2025-10-20",
      },
      {
        id: "p-2026b",
        measure_fund_id: MEASURE_ID,
        period_label: "FY26 Q2",
        fiscal_year_label: "FY 2026",
        period_start: "2025-10-01",
        period_end: "2025-12-31",
        received_amount: null,
        received_on: null,
      },
    ],
    claims: [
      {
        id: "c-2025",
        measure_fund_id: MEASURE_ID,
        recipient_id: "r-1",
        period_id: "p-2025",
        fiscal_year_label: "FY 2025",
        category_id: "streets",
        amount: "900000.00",
        retention_percent: "0",
        retention_amount: "0",
        status: "paid",
        submitted_on: "2025-07-10",
        paid_on: "2025-08-01",
      },
      {
        id: "c-2026",
        measure_fund_id: MEASURE_ID,
        recipient_id: "r-1",
        period_id: "p-2026a",
        fiscal_year_label: "FY 2026",
        category_id: "streets",
        amount: "150000.00",
        retention_percent: "0",
        retention_amount: "0",
        status: "submitted",
        submitted_on: "2025-11-02",
        paid_on: null,
      },
    ],
    allocations: [
      { id: "a-2025", measure_fund_id: MEASURE_ID, period_id: "p-2025", category_id: "streets", recipient_id: null, amount: "700000.00", computation_basis: "descriptor", allocation_rule_id: "rule-1" },
      { id: "a-2026", measure_fund_id: MEASURE_ID, period_id: "p-2026a", category_id: "streets", recipient_id: null, amount: "1200000.00", computation_basis: "descriptor", allocation_rule_id: "rule-1" },
    ],
    /*
     * NO TAKE RECORDED AGAINST EITHER YEAR by default, which is a real state
     * and not a convenience: a fund whose periods were divided up before
     * 20260812000014 began persisting what the ordinance took has exactly these
     * rows. The statement must render that honestly rather than as an ordinance
     * that takes nothing — see the test that names this case.
     */
    takes: [],
    /*
     * AND NO RESERVE RECORDED, for exactly the same reason: a fund divided up
     * before 20260812000019 began persisting what was kept back has none of
     * these rows either. The statement must print a real 0.00 for it without
     * inventing an ordinance that keeps nothing back.
     */
    reserves: [],
    updateReturns: [{ id: MEASURE_ID, public_share_enabled: true }],
    errors: {},
  };
}

/**
 * ONE FISCAL YEAR WHOSE ARITHMETIC CLOSES, hand-derived to the cent.
 *
 * The ordinance takes 1% off the top, keeps 2% of everything that came in as a
 * rainy-day fund, divides the rest 70/30, and then keeps 10% of the transit
 * share back for bus replacement. FY 2026 has one period with money in it, and
 * every figure below was worked out on paper before this fixture existed:
 *
 *   FY26 Q1   received                    4,812,340.17
 *             1% taken off the top           48,123.40   (× 0.01, at the cent)
 *             after that                  4,764,216.77
 *             rainy-day 2% of GROSS          96,246.80   (96,246.8034 half-up)
 *             pool to divide              4,667,969.97
 *             streets 70%                 3,267,578.98   (3,267,578.979 half-up)
 *             transit 30%                 1,400,390.99   (1,400,390.991 half-up)
 *                                    Σ    4,667,969.97   (exact — no residual)
 *             bus replacement, 10% of transit  140,039.10 (140,039.099 half-up)
 *             transit after that          1,260,351.89
 *
 *             kept back in reserve, both  236,285.90     (96,246.80 + 140,039.10)
 *             left for the purposes       4,527,930.87
 *             the two headings            4,527,930.87   <- must close on this
 *                                                        (3,267,578.98 + 1,260,351.89)
 *
 * THE RESERVE IS WHAT MAKES THE CHAIN REAL. Without it `received − taken out`
 * happened to equal what the purposes were given, so a document that never
 * subtracted a reserve at all would still have closed. It cannot now: leave the
 * held-back figure out and the two headings are 236,285.90 short.
 *
 * FY25 Q4 keeps a take (20,000.00) and a reserve (12,000.00) of its own that
 * must NOT reach an FY 2026 statement. Neither table has a year column — both
 * are addressed by period — so the only thing keeping the years apart is the
 * `period_id IN (…)` join, the same join the allocations read makes. A route
 * that scoped two of the three would subtract one year's figures from another
 * year's receipts, which is worse than the section it replaced.
 */
function seedDividedYear() {
  scenario.allocations = [
    { id: "a-2025", measure_fund_id: MEASURE_ID, period_id: "p-2025", category_id: "streets", recipient_id: null, amount: "700000.00", computation_basis: "descriptor", allocation_rule_id: "rule-1" },
    { id: "a-2026s", measure_fund_id: MEASURE_ID, period_id: "p-2026a", category_id: "streets", recipient_id: null, amount: "3267578.98", computation_basis: "descriptor", allocation_rule_id: "rule-1" },
    { id: "a-2026t", measure_fund_id: MEASURE_ID, period_id: "p-2026a", category_id: "transit", recipient_id: null, amount: "1260351.89", computation_basis: "descriptor", allocation_rule_id: "rule-1" },
  ];
  scenario.takes = [
    { id: "t-2025", measure_fund_id: MEASURE_ID, period_id: "p-2025", off_the_top_id: "admin", label: "Running the programme", amount: "20000.00", uncapped_amount: "20000.00", cap_amount: null, cap_basis: null, cap_status: "within_cap", allocation_rule_id: "rule-1", stated_by: USER_ID, stated_on: "2025-07-20" },
    { id: "t-2026", measure_fund_id: MEASURE_ID, period_id: "p-2026a", off_the_top_id: "admin", label: "Running the programme", amount: "48123.40", uncapped_amount: "48123.40", cap_amount: null, cap_basis: null, cap_status: "within_cap", allocation_rule_id: "rule-1", stated_by: USER_ID, stated_on: "2025-10-22" },
  ];
  scenario.reserves = [
    { id: "v-2025", measure_fund_id: MEASURE_ID, period_id: "p-2025", reserve_id: "rainy_day", label: "Rainy-day fund", basis_kind: "gross", basis_category_id: null, basis_category_label: null, basis_amount: "600000.00", percent: "2.0000", amount: "12000.00", computed_amount: "12000.00", allocation_rule_id: "rule-1", stated_by: USER_ID, stated_on: "2025-07-20" },
    { id: "v-2026r", measure_fund_id: MEASURE_ID, period_id: "p-2026a", reserve_id: "rainy_day", label: "Rainy-day fund", basis_kind: "gross", basis_category_id: null, basis_category_label: null, basis_amount: "4812340.17", percent: "2.0000", amount: "96246.80", computed_amount: "96246.80", allocation_rule_id: "rule-1", stated_by: USER_ID, stated_on: "2025-10-22" },
    { id: "v-2026t", measure_fund_id: MEASURE_ID, period_id: "p-2026a", reserve_id: "transit_hold", label: "Bus replacement fund", basis_kind: "category", basis_category_id: "transit", basis_category_label: "Transit service", basis_amount: "1400390.99", percent: "10.0000", amount: "140039.10", computed_amount: "140039.10", allocation_rule_id: "rule-1", stated_by: USER_ID, stated_on: "2025-10-22" },
  ];
}

/** The words inside the figure block headed `heading`, with any flag beside them. */
function figureText(html: string, heading: string): string {
  const at = html.indexOf(`<h2>${heading}</h2>`);
  expect(at, `the statement has no figure headed "${heading}"`).toBeGreaterThan(-1);
  const figure = /<p class="figure">([^]*?)<\/p>/.exec(html.slice(at))?.[1] ?? "";
  return figure.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/** The amount inside the figure block headed `heading`, as a number. */
function figureAmount(html: string, heading: string): number {
  const amount = figureText(html, heading);
  expect(amount, `"${heading}" holds no amount`).toMatch(/[0-9]/);
  return Number(amount.replace(/[^0-9.-]/g, ""));
}

function purposeRows(html: string) {
  const page = new DOMParser().parseFromString(html, "text/html");
  const table = [...page.querySelectorAll("table")].find((entry) =>
    entry.getAttribute("aria-label") === MEASURE_OVERSIGHT_COPY.ordinanceHeading);
  expect(table, "missing the named purpose table").toBeDefined();
  expect([...table!.querySelectorAll("thead th[scope=col]")].map((cell) => cell.textContent))
    .toEqual(["Purpose", "Share", "Set aside", "Claimed against it"]);
  return [...table!.querySelectorAll("tbody tr")];
}

/** Read the dedicated column, independently of the claimed amount or the table's layout. */
function setAsideColumn(html: string): number[] {
  return purposeRows(html).map((row) => {
    const amount = row.querySelector("td:nth-child(3) .value")?.textContent ?? "";
    expect(amount).toMatch(/[0-9]+\.[0-9]{2}/);
    return Number(amount.replace(/[^0-9.-]/g, ""));
  });
}

beforeEach(() => {
  scenario = defaultScenario();
  capturedSelects = [];
  capturedUpdates = [];
  capturedFilters = [];
  mockAudit.info.mockClear();
  mockAudit.warn.mockClear();
  mockAudit.error.mockClear();
  createClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
    from: fromMock,
  });
  membershipMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role: scenario.role } });
});

describe("the public-share route", () => {
  it("mints a 40-character token the first time the page is published", async () => {
    const response = await setPublicShare(sharePost({ enabled: true }), measureContext());
    const body = (await response.json()) as { enabled: boolean; token: string; shareUrl: string };

    expect(response.status).toBe(200);
    expect(body.enabled).toBe(true);
    expect(body.token).toHaveLength(40);
    expect(body.token).toMatch(/^[0-9a-f]{40}$/);
    expect(body.shareUrl).toBe(`/measure/${body.token}`);

    expect(capturedUpdates).toHaveLength(1);
    expect(capturedUpdates[0].public_share_enabled).toBe(true);
    expect(capturedUpdates[0].public_share_token).toBe(body.token);
  });

  it("REUSES an existing token, so a link already in an agenda keeps working", async () => {
    scenario.fund = { ...(scenario.fund as Record<string, unknown>), public_share_token: "existing-token-0123456789abcdef0123" };

    const response = await setPublicShare(sharePost({ enabled: true }), measureContext());
    const body = (await response.json()) as { token: string };

    expect(body.token).toBe("existing-token-0123456789abcdef0123");
    // The mint is the mutation to watch for: rotating on every publish would
    // silently kill every previously published link.
    expect(capturedUpdates[0]).not.toHaveProperty("public_share_token");
  });

  it("keeps the token when the page is taken down, and offers no URL", async () => {
    scenario.fund = {
      ...(scenario.fund as Record<string, unknown>),
      public_share_enabled: true,
      public_share_token: "existing-token-0123456789abcdef0123",
    };
    scenario.updateReturns = [{ id: MEASURE_ID, public_share_enabled: false }];

    const response = await setPublicShare(sharePost({ enabled: false }), measureContext());
    const body = (await response.json()) as { enabled: boolean; token: string; shareUrl: string | null };

    expect(body.enabled).toBe(false);
    expect(body.token).toBe("existing-token-0123456789abcdef0123");
    expect(body.shareUrl).toBeNull();
    expect(capturedUpdates[0]).toEqual({ public_share_enabled: false });
  });

  it("scopes the write to the caller's own workspace as well as the fund", async () => {
    await setPublicShare(sharePost({ enabled: true }), measureContext());

    const updateFilters = capturedFilters.filter((filter) => filter.table === "measure_funds#update");
    expect(updateFilters).toEqual([
      { table: "measure_funds#update", column: "id", value: MEASURE_ID },
      { table: "measure_funds#update", column: "workspace_id", value: WORKSPACE_ID },
    ]);
  });

  it("refuses a viewer, through the real role matrix", async () => {
    membershipMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role: "viewer" } });

    const response = await setPublicShare(sharePost({ enabled: true }), measureContext());

    expect(response.status).toBe(403);
    expect(capturedUpdates).toHaveLength(0);
  });

  it("does not report success when the write changed no row", async () => {
    // PostgREST answers an update that matched nothing with a 200 and no error.
    // Unhandled, this route would tell an agency its oversight page is live.
    scenario.updateReturns = [];

    const response = await setPublicShare(sharePost({ enabled: true }), measureContext());
    const body = (await response.json()) as { error: string; details: string };

    expect(response.status).toBe(409);
    expect(body.error).toBe("Nothing was changed");
    expect(body.details).toContain("changed no row");
  });

  it("rejects a payload that does not say which way to set it", async () => {
    const response = await setPublicShare(sharePost({ enable: "yes" }), measureContext());
    expect(response.status).toBe(400);
    expect(capturedUpdates).toHaveLength(0);
  });
});

describe("the annual statement route", () => {
  function retainedYearClaims() {
    const base = scenario.claims[1];
    const claim = (id: string, amount: string, status: string, percent = "0", held = "0") => ({
      ...base, id, amount, status, retention_percent: percent, retention_amount: held,
      claim_reference: "PRIVATE-ANNUAL-RETENTION", description: "PRIVATE-ANNUAL-RETENTION",
      denial_reason: "PRIVATE-ANNUAL-RETENTION",
    });
    return [
      claim("paid", "100.00", "paid", "10"),
      claim("approved", "40.00", "approved", "25"),
      claim("pending", "20.00", "submitted", "10"),
      claim("review", "0.15", "under_review", "90", "0.02"),
      claim("paid-cent", "0.15", "paid", "90", "0.02"),
      claim("denied", "50.00", "denied", "90"),
      claim("draft", "500.00", "draft", "90"),
      claim("withdrawn", "500.00", "withdrawn", "90"),
      { ...claim("prior-year", "10.00", "paid", "10"), period_id: "p-2025", fiscal_year_label: "FY 2025" },
    ];
  }

  function recipientCells(html: string) {
    const page = new DOMParser().parseFromString(html, "text/html");
    const table = page.querySelector(`table[aria-label="${MEASURE_OVERSIGHT_COPY.recipientsHeading}"]`)!;
    expect(table).not.toBeNull();
    expect(table.querySelectorAll("thead th")).toHaveLength(4);
    return [...table.querySelectorAll("tbody tr td .value")].map((node) => node.textContent ?? "");
  }

  it("labels a later fiscal year without changing original net or allocation", async () => {
    amendYear();
    scenario.claims = [{ ...retainedYearClaims()[0], amount: "1000.00" }];
    scenario.periods.push({ ...scenario.periods[1], id: "next", period_start: "2026-07-01", period_end: "2026-09-30", fiscal_year_label: "FY 2027" });
    scenario.payments = [{ id: "later", claim_id: "paid", day: "2026-07-01", amount: "40.00", corrects: null, withdrawn: false, reference: "PRIVATE" }];
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll("\u00a0", " ");
    expect(figureAmount(html, "What the fund paid out")).toBe(900);
    expect(html).toContain("USD 100.00 is recorded as held back");
    expect(html).toContain("USD 40.00 paid since. USD 60.00 still held");
    expect(html).toContain("July 1, 2026 · FY 2027 · USD 40.00");
    expect(html).not.toContain("PRIVATE");
    expect(capturedSelects).toContainEqual({ table: "measure_retention_payments", columns: "id, claim_id, day, amount::text, corrects, withdrawn" });
    scenario.errors.measure_retention_payments = { message: "schema cache" };
    expect((await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext())).ok).toBe(false);
    expect(mockAudit.error).toHaveBeenCalledWith("retention_payments_read_failed", expect.objectContaining({ measureId: MEASURE_ID }));
    // Without anything held back there is no payment to miss.
    scenario.claims = [{ ...scenario.claims[0], retention_percent: "0" }];
    expect((await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext())).ok).toBe(true);
  });

  it.each(["failed", "incomplete"])("refuses a statement when the final correction check is %s", async (state) => {
    amendYear();
    scenario.claims = retainedYearClaims();
    scenario.payments = [{ id: "first", claim_id: "paid", day: "2026-07-01", amount: "0.50", corrects: null, withdrawn: false }];
    const lookup = "measure_retention_payments#corrects";
    if (state === "failed") scenario.errors[lookup] = { message: "PRIVATE-CORRECTION-READ" };
    else scenario.extraCount = lookup;
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(502);
    expect(response.headers.has("Content-Disposition")).toBe(false);
    expect(await response.text()).not.toMatch(/<html|PRIVATE-CORRECTION-READ/);
  });

  it.each(["other claim", "previous year", "following year", "cycle"])("refuses a statement with a broken retention correction (%s)", async kind => {
    amendYear();
    const claims = retainedYearClaims();
    scenario.claims = [claims[0], { ...claims[0], id: "other" }, claims.at(-1)!];
    const payment = { claim_id: "paid", day: "2026-07-01", amount: "0.50", withdrawn: false };
    scenario.payments = [
      { ...payment, id: "first", claim_id: kind === "cycle" ? "paid" : kind === "other claim" ? "other" : "prior-year",
        corrects: kind === "cycle" ? "revision" : null },
      { ...payment, id: "revision", corrects: "first" },
    ];
    const year = kind === "following year" ? "2025" : "2026";
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%20" + year), measureContext());
    expect(response.status).toBe(502);
    expect(response.headers.has("Content-Disposition")).toBe(false);
    if (kind === "following year") {
      expect(capturedFilters).toContainEqual({ table: "measure_retention_payments", column: "corrects", value: ["first"] });
      expect(capturedSelects).toContainEqual({ table: "measure_retention_payments", columns: "id" });
    }
    expect(await response.json()).toEqual({ error: "This year's claims could not be read, so no statement was produced." });
    expect(mockAudit.error).toHaveBeenCalledWith("claim_ledger_failed", expect.objectContaining({ measureId: MEASURE_ID }));
  });

  it("reconciles annual paid retention and unpaid decisions without importing another year", async () => {
    amendYear();
    scenario.claims = retainedYearClaims();
    scenario.fund!.currency_code = "EUR";
    scenario.pageSize = 1;
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = (await response.text()).replaceAll("\u00a0", " ");
    const [asked, paid, waiting] = recipientCells(html);
    expect(asked).toContain("EUR 160.30");
    expect(asked).toContain("5 claims");
    expect(paid).toContain("EUR 90.13");
    expect(paid).toContain("2 paid");
    expect(paid).toContain("EUR 10.02 recorded as held back on 2 paid claims.");
    expect(waiting).toContain("1 approved but not yet paid, EUR 30.00");
    expect(waiting).toContain("2 waiting on a decision, EUR 18.13");
    expect(waiting).toContain("EUR 12.02 in proposed retention on unpaid claims");
    expect(waiting).toContain("3 not counted");
    const amounts = (text: string) => [...text.matchAll(/[0-9][0-9,]*\.[0-9]{2}/g)]
      .map((match) => Number(match[0].replaceAll(",", "")));
    // The current balance repeats the original hold when there is no later payment.
    expect(amounts(paid)).toEqual([90.13, 10.02, 10.02]);
    const reconciled = [...amounts(paid).slice(0, 2), ...amounts(waiting)].reduce((sum, amount) => sum + amount, 0);
    expect(Number(reconciled.toFixed(2))).toBe(amounts(asked)[0]);
    expect(figureAmount(html, "What cities and districts asked for")).toBe(160.30);
    expect(figureAmount(html, "What the fund paid out")).toBe(90.13);
    expect(html).toContain("EUR 10.02 is recorded as held back on paid claims");
    expect(html).toContain("Claim payments exclude later retention payments. The records do not establish when payment is due");
    expect(html).not.toMatch(/PRIVATE-ANNUAL-RETENTION|Nothing outstanding|EUR 170.30|USD/);
    const reads = capturedSelects.filter((read) => read.table === "measure_claims");
    expect(reads.length).toBeGreaterThan(1);
    for (const read of reads) expect(read.columns.split(/,\s*/)).toEqual(expect.arrayContaining([
      "amount", "status", "retention_amount", "retention_percent", "fiscal_year_label",
    ]));
    expect(capturedFilters).toContainEqual({ table: "measure_claims", column: "fiscal_year_label", value: "FY 2026" });
  });

  it.each(["paid and denied", "approved only", "zero retention", "excluded only", "rounded percentage", "mixed paid retention"])(
    "states annual %s amounts without clearing recorded holds or unpaid claims", async (shape) => {
      amendYear();
      const claims = retainedYearClaims();
      scenario.claims = shape === "paid and denied" ? [claims[0], claims[5]]
        : shape === "approved only" ? [claims[1]]
        : shape === "zero retention" ? [{ ...claims[0], retention_percent: "0" }]
        : shape === "rounded percentage" ? [{ ...claims[0], amount: "0.15", retention_percent: "10" }]
        : shape === "mixed paid retention" ? [claims[0], { ...claims[0], id: "paid-no-hold", amount: "20.00", retention_percent: "0" }]
        : claims.slice(5, 8);
      const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
      expect(response.status).toBe(200);
      const html = (await response.text()).replaceAll("\u00a0", " ");
      const [asked, paid, waiting] = recipientCells(html);
      if (shape === "paid and denied") {
        expect(asked).toContain("USD 100.00");
        expect(paid).toContain("USD 90.00");
        expect(paid).toContain("USD 10.00 recorded as held back on 1 paid claim.");
        expect(waiting).toContain("1 not counted");
      } else if (shape === "approved only") {
        expect(asked).toContain("USD 40.00");
        expect(paid).toContain("USD 0.00");
        expect(waiting).toContain("1 approved but not yet paid, USD 30.00");
        expect(waiting).toContain("USD 10.00 in proposed retention on unpaid claims");
        expect(waiting).not.toContain("No claims waiting");
      } else if (shape === "zero retention") {
        expect(paid).toContain("USD 100.00");
        expect(paid).not.toContain("recorded as held back");
      } else if (shape === "rounded percentage") {
        expect(asked).toContain("USD 0.15");
        expect(paid).toContain("USD 0.13");
        expect(paid).toContain("USD 0.02 recorded as held back on 1 paid claim.");
      } else if (shape === "mixed paid retention") {
        expect(asked).toContain("USD 120.00");
        expect(paid).toContain("USD 110.00");
        expect(paid).toContain("2 paid");
        expect(paid).toContain("USD 10.00 recorded as held back on 1 paid claim.");
      } else {
        expect(asked).toContain("USD 0.00");
        expect(asked).toContain("0 claims");
        expect(paid).toContain("USD 0.00");
        expect(paid).not.toContain("recorded as held back");
        expect(waiting).toContain("3 not counted");
      }
      if (shape !== "approved only") expect(waiting).toContain("No claims waiting on a decision or payment.");
      expect(html).not.toContain("Nothing outstanding");
    }
  );

  it.each(["measure_claims", "measure_recipients"])(
    "refuses a retention statement when %s is unreadable", async (table) => {
      amendYear();
      scenario.claims = retainedYearClaims();
      scenario.errors[table] = { message: "PRIVATE-ANNUAL-RETENTION-FAILURE" };
      const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.text()).not.toMatch(/<html|Nothing outstanding|PRIVATE-ANNUAL-RETENTION/);
    }
  );

  it("explains an automated year with no deduction rows without claiming complete accounting", async () => {
    amendYear();
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = (await response.text()).replaceAll("\u00a0", " ");
    expect(figureText(html, MEASURE_OVERSIGHT_COPY.divisionTakenOutHeading)).toBe("Not recorded");
    expect(html).toContain("The ordinance may call for no deduction.");
    expect(html).toContain("Check the ordinance and period records to confirm which applies.");
    expect(html).toContain("A matching total does not show whether the agency recorded all receipts, deductions and reserves.");
    expect(html).toContain("Recorded receipts less recorded deductions and reserves.");
    expect(html).toContain("If a deduction or reserve is missing from these figures, the amount left could be lower.");
    expect(html).not.toMatch(/Because not everything taken out|the amount the purposes below were given/);
    expect(html).not.toMatch(/Either those amounts were worked out by hand|nothing these periods received is left unexplained/);
  });

  function amendYear() {
    const split = (id: string, label: string) => ({
      version: 1, offTheTop: [], reserves: [], basisDefinitions: [],
      categories: [{ id, label, percentOfAllocable: 100, distribution: { kind: "pooled" } }],
    });
    scenario.rules = [
      { id: "r2", rule: split("access", "Station access"), effective_from: "2025-10-01" },
      { id: "r1", rule: split("streets", "Street repairs"), effective_from: "2025-07-01" },
    ];
    for (const period of scenario.periods.slice(1)) period.received_amount = "1000.00";
    scenario.allocations = ["streets", "access"].map((category, i) => ({
      id: "line-" + i, period_id: scenario.periods[i + 1].id, category_id: category,
      amount: "1000.00", computation_basis: "descriptor", allocation_rule_id: "r" + (i + 1),
    }));
    const earlier = { ...scenario.claims[1], amount: "100.00", status: "paid", retention_amount: "10.00" };
    scenario.claims = [
      earlier,
      { ...earlier, id: "denied", period_id: "p-2026b", category_id: "access", amount: "50.00", status: "denied" },
    ];
  }

  function holdStreets() {
    scenario.rules![1].rule = { version: 1, offTheTop: [], reserves: [],
      basisDefinitions: [{ id: "population", label: "Population", statedSourceNote: "State estimate" }],
      categories: [{ id: "streets", label: "Street repairs", percentOfAllocable: 100,
        distribution: { kind: "return_to_source", basisId: "population" } }] };
    for (const line of scenario.allocations) {
      Object.assign(line, { recipient_id: null, created_at: "2025-10-02T09:00:00+00:00" });
    }
  }

  it("says a year with nothing reported is not reported yet, and keeps a reported zero", async () => {
    const revenue = async () => {
      const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
      expect(response.status).toBe(200);
      return figureText(await response.text(), "Measure revenue").replaceAll("\u00a0", " ");
    };
    for (const period of scenario.periods.slice(1)) period.received_amount = null;
    expect(await revenue()).toBe("Not reported yet");
    scenario.periods[1].received_amount = "0.00";
    expect(await revenue()).toBe("USD 0.00 At least this much");
    scenario.periods[2].received_amount = "0.00";
    expect(await revenue()).toBe("USD 0.00");
  });

  it("states what the year could not distribute, without moving any total", async () => {
    amendYear();
    for (const line of scenario.allocations) line.recipient_id = null;
    const before = await (await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext())).text();
    expect(before).not.toContain("Not distributed");
    expect(capturedSelects.some((read) => read.table === "measure_recipient_basis_values")).toBe(false);
    holdStreets();
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = await response.text();
    const [first, second] = purposeRows(html).map((row) => (row.textContent ?? "").replaceAll("\u00a0", " "));
    expect(first).toContain("Not distributed: USD 1,000.00. Missing Population figure in every edition: City of Example Falls.");
    expect(second).not.toContain("Not distributed");
    expect(html.replace(/ <strong class="undistributed">.*?<\/strong>/, "").replace(/\s+/g, " "))
      .toBe(before.replace(/\s+/g, " "));
  });

  it("refuses the statement when the figures behind undistributed money cannot be read", async () => {
    amendYear();
    holdStreets();
    scenario.errors.measure_recipient_basis_values = { message: "PRIVATE-FAILURE" };
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toMatch(/<html|PRIVATE-FAILURE/);
  });

  it("reconciles both period rules with the year even when the server returns only one row per page", async () => {
    amendYear();
    scenario.pageSize = 1;
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = (await response.text()).replaceAll("\u00a0", " ");
    expect(setAsideColumn(html)).toEqual([1000, 1000]);
    expect(html).toContain("The purposes below add up to USD 2,000.00, the same as the amount left for them");
    expect(figureAmount(html, "What the fund paid out")).toBe(90);
    const rows = purposeRows(html).map((row) => row.textContent ?? "");
    const first = rows.find((row) => row.includes("Street repairs"));
    const second = rows.find((row) => row.includes("Station access"));
    expect(first).toContain("FY26 Q1");
    expect(first).toContain("USD 100.00");
    expect(second).toContain("FY26 Q2");
    expect(second).toContain("USD 0.00");
    expect(second).not.toContain("USD 50.00");
    for (const [table, fields] of Object.entries({
      measure_fund_periods: ["id", "period_start", "period_label", "fiscal_year_label", "received_amount"],
      measure_allocation_rules: ["id", "effective_from", "rule"],
      measure_allocations: ["id", "allocation_rule_id", "period_id", "category_id", "computation_basis", "amount"],
      measure_claims: ["id", "period_id", "category_id", "fiscal_year_label", "amount", "status", "retention_amount"],
    })) {
      const reads = capturedSelects.filter((read) => read.table === table);
      expect(reads.length).toBeGreaterThanOrEqual(2);
      for (const read of reads) expect(read.columns.split(/,\s*/)).toEqual(expect.arrayContaining(fields));
    }
  });

  it("separates a reused category code and follows the recorded allocation before a backdated change", async () => {
    amendYear();
    const revised = { ...ORDINANCE_RULE, reserves: [], offTheTop: [] };
    scenario.rules = [
      { ...scenario.rules![1], effective_from: "2025-01-01" },
      { id: "r2", effective_from: "2025-10-01", rule: revised },
      { id: "r3", effective_from: "2025-06-01", rule: scenario.rules![0].rule },
    ];
    scenario.allocations[1].category_id = "streets";
    scenario.claims[1] = { ...scenario.claims[1], status: "submitted", category_id: "streets" };
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll("\u00a0", " ");
    const rows = purposeRows(html).map((row) => row.textContent ?? "");
    expect(rows.find((row) => row.includes("Street repairs"))).toContain("Uses the rule saved with the allocation");
    const original = rows.find((row) => row.includes("Street repairs"));
    expect(original).toContain("USD 1,000.00");
    expect(original).not.toContain("USD 100.00");
    const claim = rows.find((row) => row.includes("Claim purpose unconfirmed"));
    expect(claim).toContain("USD 100.00");
    expect(claim).toContain("The claim has no saved rule version");
    expect(claim).not.toMatch(/Street repairs|Station access/);
    expect(rows.filter(row => row.includes("USD 100.00"))).toHaveLength(1);
    expect(rows.find((row) => row.includes("Local streets"))).not.toContain("USD 50.00");
    const laterClaim = rows.find((row) => row.includes("FY26 Q2") && row.includes("Claim purpose unconfirmed"));
    expect(laterClaim).toContain("USD 50.00");
    expect(rows.filter((row) => row.includes("USD 50.00"))).toHaveLength(1);
    expect(rows.join(" ")).not.toContain("USD 150.00");
  });

  it("keeps the original claim separate after recalculation replaces the allocation rule", async () => {
    amendYear();
    const [later, prior] = scenario.rules!;
    const amended = { ...ORDINANCE_RULE, offTheTop: [], reserves: [],
      categories: [{ ...ORDINANCE_RULE.categories[0], label: "Station access", percentOfAllocable: 100 }] };
    scenario.rules = [later, { id: "recalculated", rule: amended, effective_from: "2025-07-01" },
      { ...prior, effective_from: "2025-01-01" }];
    scenario.allocations[0].allocation_rule_id = "recalculated";
    scenario.pageSize = 1;
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = (await response.text()).replaceAll("\u00a0", " ");
    const all = purposeRows(html).map((row) => row.textContent ?? "");
    const rows = all.filter((row) => row.includes("FY26 Q1"));
    expect(rows).toHaveLength(2);
    const setAside = rows.find((row) => row.includes("Station access"));
    expect(setAside).toContain("USD 1,000.00");
    expect(setAside).toContain("See separate claim amount");
    expect(setAside).not.toContain("USD 100.00");
    const claim = rows.find((row) => row.includes("Claim purpose unconfirmed"));
    expect(claim).toContain("USD 100.00");
    expect(claim).not.toMatch(/Station access|Street repairs/);
    expect(all.filter((row) => row.includes("USD 100.00"))).toHaveLength(1);
    expect(figureAmount(html, "What the fund paid out")).toBe(90);
  });

  it("keeps an unlinked manual allocation separate from a later rule using its code", async () => {
    amendYear();
    Object.assign(scenario.allocations[0], { allocation_rule_id: null, computation_basis: "manual" });
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = (await response.text()).replaceAll("\u00a0", " ");
    const manual = purposeRows(html).find((row) => row.textContent?.includes("FY26 Q1"));
    expect(manual?.textContent).toContain("streets");
    expect(manual?.textContent).toContain("No rule was saved with this allocation");
    expect(manual?.textContent).not.toContain("Street repairs");
    expect(manual?.textContent).not.toContain("100%");
    expect(manual?.textContent).toContain("USD 1,000.00");
    expect(manual?.textContent).toContain("USD 100.00");
    expect(html).toContain("Station access");
    expect(setAsideColumn(html)).toEqual([1000, 1000]);
  });

  it("keeps a narrative with the right period and escapes it in the staff statement", async () => {
    amendYear();
    const rule = { version: 1, kind: "narrative", text: "Reserve <b>the first block</b> & repair the bridge." };
    scenario.rules![1].rule = rule;
    Object.assign(scenario.allocations[0], { allocation_rule_id: null, computation_basis: "manual" });
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Reserve &lt;b&gt;the first block&lt;/b&gt; &amp; repair the bridge.");
    expect(html).not.toContain("<b>the first block</b>");
    const notes = new DOMParser().parseFromString(html, "text/html").querySelectorAll(".ordinance-text");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain("FY26 Q1");
    expect(notes[0].textContent).toContain("recorded for the period");
    expect(notes[0].textContent).not.toContain("FY26 Q2");
    expect(purposeRows(html).find((row) => row.textContent?.includes("FY26 Q1"))?.textContent)
      .toContain("No rule was saved with this allocation");
  });

  it("refuses to attribute a mixture of linked and unlinked allocations to the same rule", async () => {
    amendYear();
    scenario.allocations.push({ ...scenario.allocations[0], id: "manual-extra", computation_basis: "manual",
      allocation_rule_id: null, amount: "5.00" });
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(409);
  });

  it.each(["missing rule", "mixed rules", "unmatched claim period", "missing category"])(
    "stops a statement with a %s before printing any amounts", async (problem) => {
      amendYear();
      if (problem === "missing rule") scenario.allocations[0].allocation_rule_id = "not-on-file";
      if (problem === "mixed rules") scenario.allocations.push({
        ...scenario.allocations[0], id: "conflicting-line", allocation_rule_id: "r2",
      });
      if (problem === "unmatched claim period") scenario.claims[0].period_id = "p-2025";
      if (problem === "missing category") scenario.allocations[0].category_id = " ";
      const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
      expect(response.status).toBe(409);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect((await response.json()).error).toContain("claim periods and allocation rules");
    }
  );

  it("retains a manual purpose when no ordinance defines its share, without inventing a percentage", async () => {
    amendYear();
    scenario.rules = [];
    for (const line of scenario.allocations) {
      line.allocation_rule_id = null;
      line.computation_basis = "manual";
    }
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(setAsideColumn(html)).toEqual([1000, 1000]);
    for (const row of purposeRows(html)) {
      expect(row.textContent).toContain("No percentage on record");
      expect(row.textContent).toContain(MEASURE_OVERSIGHT_COPY.staffEnteredBadge);
      expect(row.textContent).not.toContain("%");
    }
  });

  it.each(["measure_allocations", "measure_claims", "measure_fund_periods", "measure_allocation_rules",
    "measure_period_off_the_top", "measure_period_reserve", "measure_moe_records", "measure_recipients"])(
    "refuses an incomplete %s read instead of filing a partial statement", async (table) => {
      amendYear();
      scenario.extraCount = table;
      const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toContain("application/json");
    }
  );
  it("insists on being told which year it covers", async () => {
    const response = await getStatement(statementGet(""), measureContext());
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("fiscal year");
  });

  it("cuts the year out in the QUERIES, before any figure is derived", async () => {
    await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());

    const yearFilters = capturedFilters.filter((filter) => filter.column === "fiscal_year_label");
    expect(yearFilters.map((filter) => filter.table).sort()).toEqual([
      "measure_claims",
      "measure_fund_periods",
      "measure_moe_records",
    ]);
    for (const filter of yearFilters) expect(filter.value).toBe("FY 2026");

    // And the allocations are scoped by THIS YEAR'S periods, not by the fund.
    const allocationScope = capturedFilters.find(
      (filter) => filter.table === "measure_allocations" && filter.column === "period_id"
    );
    expect(allocationScope?.value).toEqual(["p-2026a", "p-2026b"]);
  });

  it("reports only the requested year's money, and says which periods it has", async () => {
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll("\u00a0", " ");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("content-disposition")).toContain("annual-statement-fy-2026.html");

    // FY 2026 received 4,812,340.17 — the FY 2025 receipt of 2,000,000.00 must
    // not appear, and neither must the 6,812,340.17 that summing both gives.
    expect(html).toContain("USD 4,812,340.17");
    expect(html).not.toContain("2,000,000.00");
    expect(html).not.toContain("6,812,340.17");

    // FY26 Q2 is open and unreported, so the year is partial and says so.
    expect(html).toContain("Covers 1 reporting period in FY 2026: FY26 Q1");
    expect(html).toContain("1 further period has been opened for this year with no amount recorded yet (FY26 Q2)");

    // Claims and allocations are the year's too: 150,000.00 asked for against
    // 1,200,000.00 set aside — never the FY 2025 figures.
    expect(html).toContain("USD 150,000.00");
    expect(html).toContain("USD 1,200,000.00");
    expect(html).not.toContain("900,000.00");
    expect(html).not.toContain("700,000.00");
    expect(html).not.toContain("1,900,000.00");
  });

  /**
   * THE SENTENCE HAS TO SAY WHAT THE FIGURE COUNTED, and until 2026-08-12 it
   * said the opposite.
   *
   * Every read in this route is filtered to one `fiscal_year_label` — the test
   * above proves it — and the claim figures were then printed under "across
   * every year on the record". On a document a citizens' oversight committee
   * downloads and files, that told a reader the number spanned the measure's
   * whole life. Four annual statements added together would have looked like
   * four copies of a lifetime total.
   *
   * The figures were always right. The sentence describing them was wrong, and
   * on a surface whose entire honesty mechanism is "no total without a sentence
   * saying what it counted", a wrong sentence is the defect.
   */
  it("says the claim figures cover the requested year, not every year on the record", async () => {
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");

    expect(html).toContain("been filed and not taken back, in FY 2026.");
    expect(html).toContain("recorded as paid, in FY 2026.");
    // THE NEGATIVE ASSERTION IS THE ONE THAT MATTERS. A page that gained the
    // year and kept the old clause would still be lying, just at greater length.
    expect(html).not.toContain("across every year on the record");
  });

  /* ---------------- what the ordinance took out before the rest was divided ---------------- */

  /**
   * THE ARITHMETIC A COMMITTEE MEMBER DOES, CLOSED ON THE DOCUMENT THEY FILE.
   *
   * Until 2026-08-12 this statement printed received, asked for, paid out and
   * the category table with no line for the amount the ordinance takes first,
   * so the obvious subtraction found money that had vanished with nothing on
   * the page to say where. Later the same day the second half landed: what the
   * ordinance KEPT BACK was equally absent, so for any fund holding a reserve
   * the chain still did not close and the document had to name a cause it could
   * not show. Both halves are asserted here against the numbers the STATEMENT
   * printed, not against the model that produced them.
   */
  it("closes the arithmetic on the rendered statement: received − taken out − kept back = the headings", async () => {
    seedDividedYear();

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");
    expect(response.status).toBe(200);

    const received = figureAmount(html, MEASURE_OVERSIGHT_COPY.divisionReceivedHeading);
    const takenOut = figureAmount(html, MEASURE_OVERSIGHT_COPY.divisionTakenOutHeading);
    const heldBack = figureAmount(html, MEASURE_OVERSIGHT_COPY.divisionHeldBackHeading);
    const leftForPurposes = figureAmount(html, MEASURE_OVERSIGHT_COPY.divisionLeftHeading);

    expect(received).toBe(4812340.17);
    expect(takenOut).toBe(48123.4);
    // 96,246.80 rainy-day + 140,039.10 bus replacement.
    expect(heldBack).toBe(236285.9);
    expect(Number((received - takenOut - heldBack).toFixed(2))).toBe(leftForPurposes);
    expect(leftForPurposes).toBe(4527930.87);

    // And the ordinance's own headings add back up to it.
    expect(setAsideColumn(html)).toEqual([3267578.98, 1260351.89]);
    expect(Number(setAsideColumn(html).reduce((sum, value) => sum + value, 0).toFixed(2))).toBe(
      leftForPurposes
    );

    // In words too, for the reader who does not add the column up.
    expect(html).toContain("the same as the amount left for them");
    // Both clauses are named, so a reader can see WHAT was taken and kept and
    // not only how much. These are the labels the agency recorded.
    expect(html).toContain("Running the programme");
    expect(html).toContain("USD 48,123.40");
    expect(html).toContain("Rainy-day fund");
    expect(html).toContain("Bus replacement fund");
    // A purpose-level reserve says which purpose. Without that column a reader
    // cannot tell 140,039.10 held out of transit from the same amount held out
    // of the whole payment, and only one of those changes what transit got.
    expect(html).toContain("Everything that came in");
    // The rate and the figure it was applied to, so the line is checkable
    // rather than merely disclosed.
    expect(html).toContain("The ordinance sets this at 2% of USD 4,812,340.17.");
    expect(html).toContain("The ordinance sets this at 10% of USD 1,400,390.99.");
  });

  it("takes the same year off the top, and keeps back the same year, as it takes the receipts from", async () => {
    seedDividedYear();

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");

    // The join, recorded: takes are scoped by THIS year's periods, like the
    // allocations, because the table has no fiscal-year column of its own.
    const takeScope = capturedFilters.filter((filter) => filter.table === "measure_period_off_the_top");
    expect(takeScope).toEqual([
      { table: "measure_period_off_the_top", column: "measure_fund_id", value: MEASURE_ID },
      { table: "measure_period_off_the_top", column: "period_id", value: ["p-2026a", "p-2026b"] },
    ]);
    // AND THE RESERVES, THE SAME WAY. A third row set scoped a fourth way would
    // subtract one span from another — the failure this section exists to
    // prevent, arriving through the newest door.
    const reserveScope = capturedFilters.filter((filter) => filter.table === "measure_period_reserve");
    expect(reserveScope).toEqual([
      { table: "measure_period_reserve", column: "measure_fund_id", value: MEASURE_ID },
      { table: "measure_period_reserve", column: "period_id", value: ["p-2026a", "p-2026b"] },
    ]);

    // FY 2025 took 20,000.00 and kept 12,000.00 of its own. Neither, nor the
    // 68,123.40 and 108,246.80 that summing both years gives, may appear under
    // an FY 2026 heading.
    expect(html).not.toContain("20,000.00");
    expect(html).not.toContain("68,123.40");
    expect(html).not.toContain("12,000.00");
    expect(html).not.toContain("108,246.80");
  });

  it("says the section covers one fiscal year, not the measure's whole history", async () => {
    seedDividedYear();

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");

    // The shared builder's coverage sentences speak of "the periods this
    // measure has divided up". On a one-year document that phrase needs the
    // year said out loud, or four annual statements read as four lifetimes.
    expect(html).toContain("Everything in this section is limited to FY 2026.");
  });

  /**
   * A YEAR WITH NO RECORDED TAKES IS NOT A YEAR THE ORDINANCE TOOK NOTHING FROM.
   *
   * No deduction is recorded in the fixture. The ordinance might call for
   * no deduction, or staff might have calculated one outside this record.
   * The statement must say the record is absent, as the public page does, and
   * explain both possibilities beside it. It may not print a zero.
   */
  it("prints a year with no recorded takes as not recorded, not as an ordinance that took nothing", async () => {
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");

    expect(figureText(html, MEASURE_OVERSIGHT_COPY.divisionTakenOutHeading)).toBe("Not recorded");
    expect(html).toContain("no amount recorded as taken out");
    expect(html).toContain("The ordinance may call for no deduction.");
    expect(html).toContain("Staff may also have calculated a deduction by hand or before the agency began tracking it here.");
    expect(html).toContain("Check the ordinance and period records to confirm which applies.");
    expect(html).toContain("No deductions are recorded for these periods.");
    expect(html).not.toContain("The ordinance took nothing out");
    expect(html).toContain("At least this much");
    // And the difference is disclosed rather than the document looking balanced.
    expect(html).toContain("less than the amount left for them");
  });

  /**
   * A YEAR WITH NO RECORDED RESERVE IS NOT AUTOMATICALLY A DOUBTFUL YEAR.
   *
   * The default fixture has no reserve rows, which is what BOTH an ordinance
   * that keeps nothing back and a period divided up before 20260812000019 look
   * like. The figure is a real 0.00 and it does NOT carry a floor flag of its
   * own — a flag that fires for every fund without a reserve clause is a flag
   * nobody reads, and it would attach itself to the one number the whole
   * section exists to close.
   *
   * The honest half is that the possibility is still named — in the settlement
   * sentence, which fires exactly when the headings do not add up, i.e. exactly
   * when an unrecorded reserve would be doing harm.
   */
  it("prints a year with no recorded reserve as a real zero, and names the periods only when it matters", async () => {
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(String.fromCharCode(160), " ");

    expect(figureAmount(html, MEASURE_OVERSIGHT_COPY.divisionHeldBackHeading)).toBe(0);
    expect(html).toContain("No reserves are recorded for these periods.");
    // The headings do not add up in this fixture, so the cause IS named — by
    // period, not as a standing "some ordinances hold an amount back".
    expect(html).toContain("nothing recorded as kept back in reserve");
    expect(html).toContain("FY26 Q1");
  });

  /**
   * THE SENTENCE THAT WAS REPLACED, and must not come back.
   *
   * Before reserves were persisted the settlement had to offer "some ordinances
   * hold an amount back in reserve, and this page does not yet show what was
   * held back as its own line" on EVERY shortfall — a cause the product could
   * neither show nor rule out. It can now, so that sentence is a claim about a
   * missing capability that is no longer missing.
   */
  it("no longer offers a reserve as an unrecoverable cause", async () => {
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");

    expect(html).not.toContain("Some ordinances hold an amount back in reserve");
    expect(html).not.toContain("does not yet show what was held back");
    // The difference is still disclosed, and still not called money gone
    // astray — dropping the whole sentence would have been the other failure.
    expect(html).toContain("rather than as money that has gone astray");
  });

  it("produces no statement at all when what was taken out could not be read", async () => {
    seedDividedYear();
    scenario.errors.measure_period_off_the_top = {
      message: "permission denied for table measure_period_off_the_top",
    };

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());

    // A page can disclose the section it could not load. A document that gets
    // printed and filed cannot: a subtraction that silently does not close is
    // the artefact this section was added to prevent, and `?? []` would print
    // an ordinance that took nothing — the agency's word, put there by a failed
    // query.
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = (await response.json()) as { error: string; hint?: string };
    expect(body.error).toContain("what the ordinance took out first");
    expect(body.hint).toContain("not an empty result");
    expect(mockAudit.error).toHaveBeenCalledWith("off_the_top_read_failed", expect.anything());
  });

  it("tells an operator to migrate when the takes table is not there yet", async () => {
    // The table arrived in 20260812000014. On a deployment mid-upgrade the read
    // fails with a missing-relation message, which is transient and fixable —
    // 503 with the fix named, never a document with a zero in it.
    scenario.errors.measure_period_off_the_top = {
      message: 'relation "public.measure_period_off_the_top" does not exist',
    };

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());

    expect(response.status).toBe(503);
    expect((await response.json()).operatorDetail).toContain("Apply the latest Supabase migrations");
  });

  /**
   * THE SAME REFUSAL FOR THE RESERVES, and it is not redundant with the one
   * above: they are two reads of two tables that fail independently, and a
   * route that guarded one and defaulted the other to `[]` would print a
   * document whose chain is complete in the middle and wrong at the end.
   */
  it("produces no statement at all when what was kept back could not be read", async () => {
    seedDividedYear();
    scenario.errors.measure_period_reserve = {
      message: "permission denied for table measure_period_reserve",
    };

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());

    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = (await response.json()) as { error: string; hint?: string };
    expect(body.error).toContain("what the ordinance kept back in reserve");
    expect(body.hint).toContain("not an empty result");
    expect(mockAudit.error).toHaveBeenCalledWith("reserve_read_failed", expect.anything());
  });

  it("tells an operator to migrate when the reserve table is not there yet", async () => {
    // The table arrived in 20260812000019. Mid-upgrade the read fails with a
    // missing-relation message, which is transient and fixable — 503 with the
    // fix named, never a document that prints a reserve of zero.
    scenario.errors.measure_period_reserve = {
      message: 'relation "public.measure_period_reserve" does not exist',
    };

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());

    expect(response.status).toBe(503);
    expect((await response.json()).operatorDetail).toContain("Apply the latest Supabase migrations");
  });

  /**
   * THE PUBLIC CLAIM BOUNDARY ON THE RENDERED DOCUMENT.
   *
   * `public-page-claims-guardrails.test.ts` derives its corpus from
   * `src/app/(public)` and, since 2026-08-12, from the API routes that serve
   * HTML. This is the deep net over what a committee member actually receives:
   * the settlement sentence and the clause notes are assembled at runtime from
   * figures and exist in no source file to scan.
   */
  it("keeps the whole rendered statement inside the public-copy boundaries", async () => {
    seedDividedYear();

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = (await response.text()).replaceAll(" ", " ");

    // The runtime-assembled section is really in it, or both loops below pass
    // over copy that was never rendered.
    expect(html).toContain(MEASURE_OVERSIGHT_COPY.divisionHeading);
    expect(html).toContain("the same as the amount left for them");

    for (const { label, pattern } of PROHIBITED_PUBLIC_CLAIMS) {
      expect(
        sourceWithoutExplicitCaveats(html),
        `the rendered statement makes a prohibited claim: ${label}`
      ).not.toMatch(pattern);
    }
    for (const jargon of [
      "off the top",
      "off-the-top",
      "apportionment",
      "allocable",
      "residual",
      "computation basis",
      "descriptor",
    ]) {
      expect(html.toLowerCase(), `a committee-facing document must not say "${jargon}"`).not.toContain(jargon);
    }
    // And it still says in as many words what it is not.
    expect(html).toContain("not an audited financial statement");
  });

  it("refuses a year the fund has no periods for", async () => {
    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202099"), measureContext());

    expect(response.status).toBe(404);
    expect((await response.json()).error).toContain("FY 2099");
  });

  it("scopes each empty section to the statement's year instead of speaking for the measure", async () => {
    scenario.claims = scenario.claims.filter((claim) => claim.fiscal_year_label !== "FY 2026");
    scenario.allocations = scenario.allocations.filter((line) => line.period_id === "p-2025");
    expect(scenario.claims.length + scenario.allocations.length).toBeGreaterThan(1);

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain("No claims are recorded for FY 2026.");
    expect(html).toContain("No local-spending commitments are recorded for FY 2026.");
    expect(html).toContain("No reporting period in FY 2026 has been divided up under the ordinance");
    expect(html).not.toMatch(/claim against this measure|recorded for this measure|taken out of this measure/);
  });

  it("refuses to produce a document at all when a section could not be read", async () => {
    // A page can disclose a section it could not load. A document that gets
    // printed and filed cannot.
    scenario.errors.measure_claims = { message: "permission denied for table measure_claims" };

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());

    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(mockAudit.error).toHaveBeenCalledWith("claims_read_failed", expect.anything());
  });

  it("404s for a measure the caller cannot see, rather than confirming it exists", async () => {
    scenario.fund = null;

    const response = await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext());
    expect(response.status).toBe(404);
  });
});

/**
 * ============================================================================
 * MUTATION LOG — recorded after a GREEN BASELINE and a NEGATIVE CONTROL.
 * ============================================================================
 *
 * BASELINE: 13 passed before any mutation.
 * NEGATIVE CONTROL: a semantically neutral rename in the statement route
 * (`const fiscalYearLabel` -> `const requestedYear`) left it green.
 *
 * Applied to the source, RUN, and reverted:
 *
 *  T1 the share route mints a fresh token even when one exists -> "REUSES an
 *     existing token" fails. Unkilled, every publish would kill every
 *     previously printed link.
 *  T2 the disable path clears `public_share_token` -> the take-down test fails
 *     on the exact update payload.
 *  T3 `.eq("workspace_id", …)` dropped from the update -> the scope assertion
 *     fails.
 *  T4 the empty-`updated` branch removed -> "does not report success when the
 *     write changed no row" fails with a 200.
 *  T5 the statement route drops `.eq("fiscal_year_label", …)` from the periods
 *     read -> the year-scoping test fails, and the money test reports
 *     6,812,340.17, which is two years of receipts under one year's heading.
 *  T6 the allocations read scoped by `measure_fund_id` only -> FY 2025's
 *     700,000.00 appears in an FY 2026 statement. Fails.
 *  T7 the read-failure loop deleted -> a failed claims read produces a
 *     document reporting a year of nothing. Fails with a 200.
 *  T8 the coverage built from every line rather than the reported ones
 *     -> "Covers 2 reporting periods" for a year with one reported. Fails.
 *  T9 `assertStatementCoverage`'s catch mapped to a 500 instead of a 404
 *     -> "refuses a year the fund has no periods for" fails.
 *
 * 9 mutations, 9 killed.
 *
 * ============================================================================
 * SECOND ROUND — 2026-08-12, what the ordinance took out first
 * ============================================================================
 *
 * BASELINE: 392 passed across this file, `measure-oversight-statement`,
 * `measure-oversight-public-page` and `public-page-claims-guardrails`.
 * NEGATIVE CONTROL: a throwaway `expect(received).toBe(1)` inside the
 * reconciliation test below exited 1; removing it exited 0.
 *
 *  T10 the takes entry removed from the load-bearing read-failure loop. 2
 *      failed — a permission failure produced a 200 statement reporting an
 *      ordinance that took nothing, and a missing table produced the same
 *      instead of the 503 that names the migration.
 *  T11 the takes read scoped by `measure_fund_id` alone, without
 *      `.in("period_id", periodIds)`. 1 failed, on the recorded filters.
 *      WORTH READING: only the filter assertion killed it. The money figures
 *      stayed right, because `buildMeasureDivisionSummary` independently drops
 *      takes belonging to periods it has no allocation for — FY 2025's take
 *      never reached the total. That is real defence in depth and it is also
 *      exactly why the `.eq()`/`.in()` chain is asserted directly: the day a
 *      fund has an allocation in one year and a take in another, the builder's
 *      filter stops saving the route, and nothing else here would have noticed.
 *  T12 `division` dropped from the `buildMeasureAnnualStatementHtml` call.
 *      Killed by TSC, not by vitest: `MeasureAnnualStatementData.division` is
 *      required, so a statement cannot be built without the section at all.
 *      `tsc --noEmit` exits 2 with "Property 'division' is missing".
 *  T13 `!model.division || !model.division.ok` removed from the narrowing.
 *      SURVIVED under vitest and was KILLED BY TSC (exit 2, TS18047 +
 *      TS2339). Recorded rather than papered over: with the takes read already
 *      refused above, there is no runtime path that reaches an unbuilt
 *      division, so no assertion here could see it. The type system is what
 *      keeps the route from asserting the fact with a cast.
 *  T14 NEUTRAL, predicted and SURVIVED: passing the takes to the model as
 *      `{ ok: true, takes: takesResult.data ?? [] }` while LEAVING the loop in
 *      place changed nothing, because the loop refuses first. Said plainly
 *      because it matters: `?? []` is guarded here by the refusal loop and not
 *      by the model input, so T10 is the mutation that protects against it.
 *
 * 3 real mutations killed (2 by vitest, 1 by tsc), 1 killed only by tsc and
 * recorded as such, 1 declared-neutral survivor.
 */

/**
 * THE STATEMENT IS DATED ON THE AGENCY'S CALENDAR (KI-2026-10-12-016).
 * 01:00 UTC on Oct 13 is 6 p.m. Oct 12 in Los Angeles.
 */
describe("annual statement: the date it is prepared", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T01:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("prints the workspace's calendar day, and the UTC day when no zone is recorded", async () => {
    scenario.workspaceTimeZone = "America/Los_Angeles";
    const pacific = await (await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext())).text();
    expect(pacific).toContain("Prepared 2026-10-12");
    expect(capturedSelects).toContainEqual({ table: "workspaces", columns: "time_zone, home_country_code" });

    scenario.workspaceTimeZone = null;
    const utc = await (await getStatement(statementGet("?fiscalYearLabel=FY%202026"), measureContext())).text();
    expect(utc).toContain("Prepared 2026-10-13");
  });
});
