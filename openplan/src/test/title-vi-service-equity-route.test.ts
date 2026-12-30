import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRecordingSupabase,
  equalityFilters,
  type QueryResponse,
  type RecordedQuery,
} from "./helpers/fake-supabase-query-recorder";

/**
 * THE ROUTE BEHIND A CIVIL-RIGHTS FINDING, WHICH HAD NO TEST AT ALL.
 *
 * Found 2026-08-07 while widening its projection. `src/app/api/title-vi/
 * service-equity/route.ts` says of itself:
 *
 *   "There is no RLS net under a service-role read, so the `.eq()` chain IS the
 *    access control and is asserted as such by this route's tests."
 *
 * There were no such tests. `title-vi-service-equity.test.ts` covers the pure
 * comparison and the policy parser; nothing imported the route. So the sentence
 * was true about the design and false about the repository — the most expensive
 * kind of comment, because it stops anyone from looking.
 *
 * What is asserted here is what a mocked Supabase client CANNOT otherwise catch:
 *
 *   - the `.eq()` arguments on every service-role read, because a chain double
 *     answers its fixture whether the workspace filter is there or not;
 *   - the projection string, because a column dropped from a `.select()` leaves
 *     every assertion green and the surface rendering `undefined`;
 *   - that a read FAILURE is never answered as an empty result, which on this
 *     surface would read as "no tract here has any transit service".
 */

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "99999999-9999-4999-8999-999999999999";
const VERSION_ID = "33333333-3333-4333-8333-333333333333";

let respond: (query: RecordedQuery) => QueryResponse;
let recorder: ReturnType<typeof createRecordingSupabase>;
let serviceRecorder: ReturnType<typeof createRecordingSupabase>;
let currentUser: { id: string } | null = { id: USER_ID };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...recorder.client,
    auth: { getUser: async () => ({ data: { user: currentUser } }) },
  }),
  createServiceRoleClient: () => serviceRecorder.client,
}));

const auditError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({
    error: auditError,
    failure: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  }),
}));

import { NextRequest } from "next/server";
import { POST as adopt } from "@/app/api/title-vi/policy/route";
import { GET } from "@/app/api/title-vi/service-equity/route";
import { DEFAULT_PAGED_READ_MAX_PAGES, ID_FILTER_BATCH_SIZE } from "@/lib/supabase/paged-read";

/** A tract that is 30% minority on its own universe and 20% below poverty on its. */
function tractServiceRow(geoid: string, over: Record<string, unknown> = {}) {
  return {
    tract_geoid: geoid,
    service_day: "monday",
    stops_in_tract: 4,
    stop_events_per_day: 100,
    best_peak_headway_seconds: 900,
    best_span_seconds: 18 * 3600,
    routes_serving: 3,
    ...over,
  };
}

function censusRow(geoid: string, over: Record<string, unknown> = {}) {
  return {
    geoid,
    pop_total: 1000,
    pop_white: 700,
    pop_below_poverty: 100,
    poverty_universe: 900,
    race_universe: 1000,
    ...over,
  };
}

const POLICY_ROW = {
  id: "44444444-4444-4444-8444-444444444444",
  workspace_id: WORKSPACE_ID,
  adopted_on: "2026-01-15",
  adopted_by: "Board of Directors",
  board_action_reference: "Res. 2026-04",
  document_url: null,
  minority_definition_method: "fixed_threshold",
  minority_threshold_pct: "25.00",
  low_income_definition_method: "fixed_threshold",
  low_income_threshold_pct: "15.00",
  disparate_impact_threshold_pct: "20.00",
  disproportionate_burden_threshold_pct: "20.00",
  standard_peak_headway_minutes: 30,
  standard_offpeak_headway_minutes: 60,
  standard_span_hours: 18,
  standard_on_time_performance_pct: 85,
  standard_vehicle_load_note: null,
  standard_service_availability_note: null,
  policy_amenity_distribution_note: null,
  policy_vehicle_assignment_note: null,
  superseded_at: null,
};

/** The default happy path: two minority tracts and two comparison tracts. */
function defaultTables(): Record<string, unknown> {
  return {
    workspace_members: { role: "admin" },
    title_vi_policies: POLICY_ROW,
    gtfs_feed_versions: [
      {
        id: VERSION_ID,
        feed_id: "feed-1",
        feed: { agency_name: "River Bus" },
        tract_service_rows: 4,
        tract_service_computed_at: "2026-08-01T00:00:00Z",
        service_start_date: "2026-01-01",
        service_end_date: "2026-12-31",
      },
    ],
    gtfs_tract_service: [
      tractServiceRow("focus-1"),
      tractServiceRow("focus-2"),
      tractServiceRow("comparison-1", { stop_events_per_day: 400 }),
      tractServiceRow("comparison-2", { stop_events_per_day: 400 }),
    ],
    census_tracts: [
      censusRow("focus-1", { pop_white: 400 }),
      censusRow("focus-2", { pop_white: 400 }),
      censusRow("comparison-1", { pop_white: 900 }),
      censusRow("comparison-2", { pop_white: 900 }),
    ],
  };
}

/**
 * Answers a list read the way the server does: only the rows an `.in()` asked
 * for, only the slice a `.range()` asked for, and never more rows than the
 * server's own cap, with no error when it cuts the answer short.
 */
function listAnswer(query: RecordedQuery, rows: Array<Record<string, unknown>>, serverCap: number): QueryResponse {
  const inFilter = query.ops.find((op) => op.verb === "in");
  const range = query.ops.find((op) => op.verb === "range");
  const matching = inFilter
    ? rows.filter((row) => (inFilter.args[1] as unknown[]).includes(row[String(inFilter.args[0])]))
    : rows;
  const from = range ? Number(range.args[0]) : 0;
  const asked = range ? Number(range.args[1]) - from + 1 : Number.POSITIVE_INFINITY;
  return { data: matching.slice(from, from + Math.min(asked, serverCap)), error: null };
}

function install(
  tables: Record<string, unknown>,
  overrides: Record<string, QueryResponse | ((query: RecordedQuery) => QueryResponse | null)> = {},
  serverCap = 1000
) {
  respond = (query) => {
    const override = overrides[query.table];
    const forced = typeof override === "function" ? override(query) : override;
    if (forced) return forced;
    // An update answers with the list of rows it changed.
    if (query.ops.some((op) => op.verb === "update")) return { data: [{ id: POLICY_ROW.id }], error: null };
    const rows = tables[query.table] ?? null;
    return Array.isArray(rows) ? listAnswer(query, rows, serverCap) : { data: rows, error: null };
  };
  recorder = createRecordingSupabase((query) => respond(query));
  serviceRecorder = createRecordingSupabase((query) => respond(query));
}

async function get(search = `workspaceId=${WORKSPACE_ID}&serviceDay=monday`) {
  const request = {
    nextUrl: new URL(`https://openplan.test/api/title-vi/service-equity?${search}`),
    headers: new Headers(),
  } as unknown as Parameters<typeof GET>[0];
  const response = await GET(request);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

beforeEach(() => {
  currentUser = { id: USER_ID };
  install(defaultTables());
});

describe("the source of the comparison", () => {
  /** One answer for every unfinished feed list, in the shape the tract reads use. */
  const expectFeedListRefused = async (message: string) => {
    auditError.mockClear();
    const { status, body } = await get();
    expect(status).toBe(503);
    expect(body).toEqual({
      error: "Could not read every current transit feed",
      hint: "This is a read failure, not a finding that a feed is missing. Try again.",
    });
    expect(auditError).toHaveBeenCalledExactlyOnceWith("version_read_failed", { message });
    expect(serviceRecorder.queries).toHaveLength(0);
  };

  it("names the feed used and all others for a viewer, including later pages", async () => {
    const tables = defaultTables();
    const versions = tables.gtfs_feed_versions as Record<string, unknown>[];
    const rows = [...versions, ...Array.from({ length: 1001 }, (_, i) => ({
      ...versions[0], id: "version-" + i, feed_id: "other-" + i, feed: { agency_name: "Transit " + i },
    }))];
    install({ ...tables, gtfs_feed_versions: rows, workspace_members: { role: "viewer" } }, {}, 400);
    const { body } = await get();
    expect(body.feedName).toBe("River Bus");
    expect(body.excludedFeeds).toHaveLength(1001);
    expect(body.excludedFeeds).toContain("Transit 1000");
    expect(body.feedVersionId).toBe(VERSION_ID);
    for (const query of recorder.queriesFor("gtfs_feed_versions")) {
      expect(query.projection).toContain("feed:gtfs_feeds!gtfs_feed_versions_feed_same_workspace(agency_name)");
      expect(query.ops.filter(op => op.verb === "order").map(op => op.args[0])).toEqual(["created_at", "id"]);
      expect(equalityFilters(query)).toEqual({ workspace_id: WORKSPACE_ID, status: "ready", is_current: true });
    }
  });

  it("distinguishes two feeds with the same name and refuses missing source records", async () => {
    const tables = defaultTables();
    const first = (tables.gtfs_feed_versions as Record<string, unknown>[])[0];
    install({ ...tables, gtfs_feed_versions: [first, { ...first, id: "v2", feed_id: "feed-2" }] });
    expect((await get()).body).toMatchObject({ feedName: "River Bus (feed-1)", excludedFeeds: ["River Bus (feed-2)"] });
    install({ ...tables, gtfs_feed_versions: [{ ...first, feed: null }] });
    await expectFeedListRefused("a current feed was unnamed or repeated");
    install({ ...tables, gtfs_feed_versions: [first, { ...first, id: "v2" }] });
    await expectFeedListRefused("a current feed was unnamed or repeated");
  });

  it("withholds the comparison when a later feed page fails", async () => {
    const original = respond;
    respond = query => query.table === "gtfs_feed_versions" && query.ops.some(op => op.verb === "range" && Number(op.args[0]) > 0)
      ? { data: null, error: { message: "connection reset" } } : original(query);
    await expectFeedListRefused("connection reset");
  });
});

describe("the tenant boundary is the .eq() chain, because nothing else is there", () => {
  it("scopes both service-role reads to the workspace, the feed version and the service day", async () => {
    await get();

    const tractService = serviceRecorder.queriesFor("gtfs_tract_service");
    expect(tractService.length).toBeGreaterThan(0);
    // Recorded ARGUMENTS, not the presence of a filter: a double returns the
    // same rows for the wrong workspace as for the right one.
    expect(equalityFilters(tractService[0])).toEqual({
      workspace_id: WORKSPACE_ID,
      feed_version_id: VERSION_ID,
      service_day: "monday",
    });
  });

  it("reads the feed version scoped to the workspace and to a ready current version", async () => {
    await get();

    const versions = recorder.queriesFor("gtfs_feed_versions");
    expect(equalityFilters(versions[0])).toEqual({
      workspace_id: WORKSPACE_ID,
      is_current: true,
      status: "ready",
    });
  });

  it("confirms membership before reading anything with the service role", async () => {
    install({ ...defaultTables(), workspace_members: null });

    const { status, body } = await get();

    expect(status).toBe(404);
    expect(body.error).toBe("Workspace not found");
    // The service-role client must not have been used at all: a 404 that still
    // read another tenant's rows has already leaked them into this process.
    expect(serviceRecorder.queries).toHaveLength(0);
  });

  it("answers 401 before any query when there is no session", async () => {
    currentUser = null;

    const { status } = await get();

    expect(status).toBe(401);
    expect(recorder.queries).toHaveLength(0);
    expect(serviceRecorder.queries).toHaveLength(0);
  });
});

describe("it asks the database for the columns it computes with", () => {
  it("projects both ACS universes, not just the counts", async () => {
    await get();

    const projection = serviceRecorder.queriesFor("census_tracts")[0].projection ?? "";
    for (const column of [
      "geoid",
      "pop_total",
      "pop_white",
      "pop_below_poverty",
      // THE TWO THAT MATTER. Without them every share is divided by pop_total,
      // which understates poverty and moves tracts out of the protected group.
      "poverty_universe",
      "race_universe",
    ]) {
      expect(projection, `projection is missing ${column}`).toContain(column);
    }
  });

  it("projects every service column the comparison reads", async () => {
    await get();

    const projection = serviceRecorder.queriesFor("gtfs_tract_service")[0].projection ?? "";
    for (const column of [
      "tract_geoid",
      "stops_in_tract",
      "stop_events_per_day",
      "best_peak_headway_seconds",
      "best_span_seconds",
      "routes_serving",
    ]) {
      expect(projection, `projection is missing ${column}`).toContain(column);
    }
  });

  it("projects the flag that says whether the tract join ever ran", async () => {
    await get();

    const projection = recorder.queriesFor("gtfs_feed_versions")[0].projection ?? "";
    // Dropping this column would make every feed look computed, and an empty
    // tract table would then be reported as an absence of service.
    expect(projection).toContain("tract_service_computed_at");
  });
});

describe("a failed read is never answered as a finding", () => {
  it("answers 503 when tract service cannot be read", async () => {
    install(defaultTables(), {
      gtfs_tract_service: { data: null, error: { message: "connection reset" } },
    });

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(String(body.hint)).toMatch(/not a finding that tracts have no service/i);
  });

  it("answers 503 when the demographics cannot be read", async () => {
    install(defaultTables(), {
      census_tracts: { data: null, error: { message: "connection reset" } },
    });

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(String(body.hint)).toMatch(/not a finding about the population/i);
  });

  it("names the migration when the deployment predates the universe columns", async () => {
    install(defaultTables(), {
      census_tracts: {
        data: null,
        error: { message: 'column census_tracts.poverty_universe does not exist' },
      },
    });

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(String(body.error)).toMatch(/predates the census tract universe columns/i);
    expect(String(body.hint)).toContain("20260805000010");
    // It must say what it will NOT do instead: a poverty rate over total
    // population is the defect that migration removes, not a fallback.
    expect(String(body.hint)).toMatch(/understates it/i);
  });

  it("does not mistake an ordinary column failure for a pending migration", async () => {
    // The narrow predicate exists so a permission failure or a typo in another
    // column surfaces as itself. Answering 503-with-a-migration-name here would
    // tell an operator to apply a migration that changes nothing.
    install(defaultTables(), {
      census_tracts: {
        data: null,
        error: { message: "permission denied for table census_tracts" },
      },
    });

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(String(body.error)).toBe("Could not read census tract demographics");
  });
});

describe("a short read is never answered as a whole one", () => {
  const tractCount = (body: Record<string, unknown>) => {
    const comparison = (body.result as { comparison: Record<string, { tracts: number }> }).comparison;
    return comparison.minorityFocus.tracts + comparison.minorityComparison.tracts;
  };
  /** The first page answers; any later one is a failed request. */
  const failAfterFirstPage = (query: RecordedQuery) =>
    Number(query.ops.find((op) => op.verb === "range")?.args[0]) > 0
      ? { data: null, error: { message: "connection reset" } }
      : null;

  it("compares every tract when the server returns fewer rows than a page asks for", async () => {
    // Four tracts and a server that hands back three at a time. Stopping at the
    // first short page would compare three tracts and call it the service area.
    install(defaultTables(), {}, 3);

    const { status, body } = await get();

    expect(status).toBe(200);
    expect(tractCount(body)).toBe(4);
    expect(serviceRecorder.queriesFor("gtfs_tract_service").length).toBeGreaterThan(1);
  });

  it("reads every tract's demographics under the same small cap", async () => {
    install(defaultTables(), {}, 1);

    const { status, body } = await get();

    expect(status).toBe(200);
    expect(tractCount(body)).toBe(4);
    const comparison = (body.result as { comparison: Record<string, unknown> }).comparison;
    expect(comparison.minorityFocus).toMatchObject({ tracts: 2 });
  });

  it("refuses when a later page of tract service fails", async () => {
    install(defaultTables(), { gtfs_tract_service: failAfterFirstPage }, 3);

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(body.error).toBe("Could not read tract-level service for this feed");
    expect(body.result).toBeUndefined();
    // Nothing is compared, so the demographics are never asked for.
    expect(serviceRecorder.queriesFor("census_tracts")).toHaveLength(0);
  });

  it("refuses when a later page of demographics fails", async () => {
    install(defaultTables(), { census_tracts: failAfterFirstPage }, 3);

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(body.error).toBe("Could not read census tract demographics");
    expect(body.result).toBeUndefined();
  });

  it("refuses when tract service is still coming at the page ceiling", async () => {
    // One row a page: the ceiling is reached with rows still to read.
    const many = Array.from({ length: DEFAULT_PAGED_READ_MAX_PAGES + 1 }, (_, index) =>
      tractServiceRow(`tract-${String(index).padStart(4, "0")}`)
    );
    install({ ...defaultTables(), gtfs_tract_service: many }, {}, 1);

    const { status, body } = await get();

    expect(status).toBe(503);
    expect(body.error).toBe("Could not read tract-level service for this feed");
  });

  it("orders each read on its unique key before it ranges", async () => {
    await get();

    for (const [table, key] of [
      ["gtfs_tract_service", "tract_geoid"],
      ["census_tracts", "geoid"],
    ]) {
      const verbs = serviceRecorder.queriesFor(table)[0].ops.map((op) => op.verb);
      const order = serviceRecorder.queriesFor(table)[0].ops.find((op) => op.verb === "order");
      expect(order?.args[0], table).toBe(key);
      expect(verbs.indexOf("order"), table).toBeLessThan(verbs.indexOf("range"));
      expect(verbs.indexOf("order"), table).toBeGreaterThan(-1);
    }
  });

  it("asks for demographics a short list of tracts at a time", async () => {
    const many = Array.from({ length: ID_FILTER_BATCH_SIZE + 1 }, (_, index) =>
      tractServiceRow(`tract-${String(index).padStart(4, "0")}`)
    );
    install({ ...defaultTables(), gtfs_tract_service: many });

    await get();

    const lists = serviceRecorder
      .queriesFor("census_tracts")
      .map((query) => query.ops.find((op) => op.verb === "in")?.args[1] as string[]);
    expect(Math.max(...lists.map((list) => list.length))).toBe(ID_FILTER_BATCH_SIZE);
    expect(new Set(lists.flat()).size).toBe(ID_FILTER_BATCH_SIZE + 1);
  });
});

describe("what it computes with what it read", () => {
  it.each([
    [4, "no_service_day"],
    [0, "no_tract_coverage"],
    [null, "tract_service_not_computed"],
  ] as const)("distinguishes an empty Sunday with %s stored tract rows", async (count, code) => {
    const tables = defaultTables();
    const version = (tables.gtfs_feed_versions as Record<string, unknown>[])[0];
    install({ ...tables, gtfs_feed_versions: [{ ...version, tract_service_rows: count }], gtfs_tract_service: [] });
    const { body } = await get(`workspaceId=${WORKSPACE_ID}&serviceDay=sunday`);
    expect(body.result).toMatchObject({ ok: false, refusal: { code } });
    if (count) {
      expect(body.result).toMatchObject({ refusal: { message: expect.stringContaining("no Sunday service") } });
      expect(JSON.stringify(body.result)).not.toContain("Load tract");
    }
    expect(recorder.queriesFor("gtfs_feed_versions")[0].projection).toContain("tract_service_rows");
  });

  it("classifies on each share's own universe and returns a comparison", async () => {
    const { status, body } = await get();

    expect(status).toBe(200);
    const result = body.result as { ok: boolean; comparison: Record<string, unknown> };
    // The download cites the policy the result was measured under.
    expect(body.policy).toMatchObject({ id: POLICY_ROW.id, adoptedBy: "Board of Directors", disparateImpactThresholdPct: 20 });
    expect(result.ok).toBe(true);
    // 600 of a race universe of 1,000 → 60%, above the adopted 25%.
    expect(result.comparison.minorityFocus).toMatchObject({ tracts: 2 });
    expect(result.comparison.minorityComparison).toMatchObject({ tracts: 2 });
    // 100 below poverty on a poverty universe of 900 → 11.1%, below the adopted
    // 15%. Against pop_total it would be 10% — the same side here, which is why
    // the denominator is pinned by its own test rather than by this one.
    expect(result.comparison.lowIncomeFocus).toMatchObject({ tracts: 0 });
  });

  it("refuses without recording a finding when no policy is adopted", async () => {
    install({ ...defaultTables(), title_vi_policies: null });

    const { status, body } = await get();

    expect(status).toBe(200);
    const result = body.result as { ok: boolean; refusal: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.refusal.code).toBe("no_adopted_policy");
    expect(result.refusal.message).toMatch(/OpenPlan will not supply one/i);
  });

  it("refuses when the workspace has no feed rather than reporting no service", async () => {
    install({ ...defaultTables(), gtfs_feed_versions: [] });

    const { body } = await get();

    const result = body.result as { ok: boolean; refusal: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.refusal.code).toBe("no_feed");
    // Nothing further was read: there is no version to scope a read to.
    expect(serviceRecorder.queriesFor("gtfs_tract_service")).toHaveLength(0);
  });
});

describe("the two adopted threshold measures", () => {
  const post = (over = {}) => adopt(new NextRequest("https://openplan.test/api/title-vi/policy", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      workspaceId: WORKSPACE_ID, replacesPolicyId: POLICY_ROW.id, adoptedOn: "2026-01-15", adoptedBy: "Board",
      minorityDefinitionMethod: "service_area_average", lowIncomeDefinitionMethod: "service_area_average",
      disparateImpactThresholdPct: 10, disparateImpactMeasure: "percentage_points",
      disproportionateBurdenThresholdPct: 120, disproportionateBurdenMeasure: "relative_percent", ...over,
    }),
  }));
  it("reads and records independent units", async () => {
    const row = { ...POLICY_ROW, disparate_impact_measure: "percentage_points", disproportionate_burden_measure: "relative_percent" };
    install({ ...defaultTables(), title_vi_policies: row });
    expect((await get()).body.policy).toMatchObject({ disparateImpactMeasure: "percentage_points", disproportionateBurdenMeasure: "relative_percent" });
    expect((await post()).status).toBe(201);
    const inserted = recorder.queriesFor("title_vi_policies").flatMap(q => q.ops).find(op => op.verb === "insert");
    expect(inserted?.args[0]).toMatchObject({ disparate_impact_measure: "percentage_points", disproportionate_burden_measure: "relative_percent" });
  });
  it("refuses invalid or missing units before touching a current adoption", async () => {
    for (const over of [{ disparateImpactMeasure: null }, { disparateImpactMeasure: "minutes" },
      { disproportionateBurdenMeasure: "percentage_points" }, { disparateImpactThresholdPct: null }]) {
      expect((await post(over)).status).toBe(400);
    }
    expect(recorder.queriesFor("title_vi_policies")).toHaveLength(0);
  });
  it("reads a lagging installation and never supersedes its policy for an unsupported points adoption", async () => {
    install(defaultTables(), { title_vi_policies: q => q.projection?.includes("disparate_impact_measure")
      ? { data: null, error: { code: "42703", message: "column disparate_impact_measure does not exist" } } : null });
    expect((await get()).body.policy).toMatchObject({ disparateImpactMeasure: null });
    expect((await post()).status).toBe(503);
    expect(recorder.queriesFor("title_vi_policies").flatMap(q => q.ops).some(op => ["update","insert"].includes(op.verb))).toBe(false);
    expect((await post({ disparateImpactMeasure: "relative_percent" })).status).toBe(201);
    const write = recorder.queriesFor("title_vi_policies").flatMap(q => q.ops).find(op => op.verb === "insert");
    expect(write?.args[0]).not.toHaveProperty("disparate_impact_measure");
    expect(write?.args[0]).toMatchObject({ disparate_impact_threshold_pct: 10 });
  });
});
