import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * THE ROUTE FREQUENCY TABLE OF ONE FEED, OVER HTTP.
 *
 * The fake below is a small PostgREST: it applies the `.eq()` filters it is
 * given, records the order and the ranges asked for, and RETURNS AT MOST 1,000
 * ROWS A REQUEST, as the real one does with no error. A table of 1,500 stored
 * rows therefore comes back whole only if the route keeps asking, and a fake
 * that handed over its whole fixture could not see the paging loop removed.
 */

const createClientMock = vi.fn();
const authGetUserMock = vi.fn();
const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), requestId: "test" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: () => {
    throw new Error("the route table is read as the member, never with the service role");
  },
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => mockAudit }));

import { GET } from "@/app/api/gtfs/feeds/[feedId]/routes/route";
import { GTFS_FREQUENT_SERVICE_TIER_CAVEAT, GTFS_HOURLY_AVERAGE_HEADWAY_CAVEAT } from "@/lib/gtfs/caveats";
import {
  GTFS_ROUTE_FREQUENCY_COLUMNS,
  GTFS_ROUTE_FREQUENCY_ORDER,
  type RouteFrequencyLine,
} from "@/lib/gtfs/route-frequency-table";
import { GTFS_FEED_VERSION_COLUMNS } from "@/lib/gtfs/route-projections";
import { GTFS_SERVICE_DAY_NAMES } from "@/lib/gtfs/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const FEED_ID = "44444444-4444-4444-8444-444444444444";
const FOREIGN_FEED_ID = "55555555-5555-4555-8555-555555555555";
const VERSION_ID = "77777777-7777-4777-8777-777777777777";
const OLD_VERSION_ID = "88888888-8888-4888-8888-888888888888";
const FOREIGN_VERSION_ID = "99999999-9999-4999-8999-999999999999";

/** What PostgREST returns for one request, whatever range was asked for. */
const SERVER_MAX_ROWS = 1000;
const STORED_ROWS = 1500;

type Row = Record<string, unknown>;
type Recorded = { table: string; columns: string | null; filters: Array<[string, unknown]>; orders: string[]; range: [number, number] | null };

let tables: Record<string, Row[]> = {};
let recorded: Recorded[] = [];
/** Fail the Nth ranged request (0-based) on the service-level table. */
let failRangedRequest: number | null = null;
let rangedRequests = 0;

function makeChain(table: string) {
  const query: Recorded = { table, columns: null, filters: [], orders: [], range: null };
  const matched = () => (tables[table] ?? []).filter((row) => query.filters.every(([column, value]) => row[column] === value));

  const chain = {
    select(columns: string) {
      query.columns = columns;
      return chain;
    },
    eq(column: string, value: unknown) {
      query.filters.push([column, value]);
      return chain;
    },
    order(column: string) {
      query.orders.push(column);
      return chain;
    },
    async range(from: number, toInclusive: number) {
      query.range = [from, toInclusive];
      recorded.push(query);
      const index = rangedRequests;
      rangedRequests += 1;
      if (failRangedRequest === index) return { data: null, error: { message: "connection reset" } };
      const end = Math.min(toInclusive + 1, from + SERVER_MAX_ROWS);
      return { data: matched().slice(from, end), error: null };
    },
    async maybeSingle() {
      recorded.push(query);
      return { data: matched()[0] ?? null, error: null };
    },
  };
  return chain;
}

/** 1,500 stored rows: 214 routes and directions with all seven days, and one more with two. */
function serviceLevelRows(versionId: string, workspaceId: string, count: number): Row[] {
  const rows: Row[] = [];
  for (let index = 0; rows.length < count; index += 1) {
    const routeId = `route-${String(Math.floor(index / 2)).padStart(4, "0")}`;
    for (const serviceDay of [...GTFS_SERVICE_DAY_NAMES].sort()) {
      if (rows.length === count) break;
      rows.push({
        workspace_id: workspaceId,
        feed_version_id: versionId,
        route_id: routeId,
        direction_id: index % 2,
        route_short_name: String(Math.floor(index / 2) + 1),
        route_long_name: null,
        service_day: serviceDay,
        representative_date: `2026-10-${String(5 + GTFS_SERVICE_DAY_NAMES.indexOf(serviceDay)).padStart(2, "0")}`,
        trips_per_day: 24,
        peak_headway_seconds: 1800,
        peak_headway_is_lower_bound: false,
        peak_window_start_seconds: 8 * 3600,
        served_hours: 12,
        span_hours: 12,
        stops_served: 20,
      });
    }
  }
  return rows;
}

function versionRow(overrides: Row = {}): Row {
  return {
    id: VERSION_ID,
    feed_id: FEED_ID,
    workspace_id: WORKSPACE_ID,
    status: "ready",
    is_current: true,
    service_start_date: "2026-01-05",
    service_end_date: "2027-06-30",
    route_service_level_rows: STORED_ROWS,
    frequency_trip_count: 0,
    parse_warnings: [],
    ...overrides,
  };
}

function seed() {
  tables = {
    workspace_members: [{ workspace_id: WORKSPACE_ID, user_id: USER_ID, role: "member" }],
    workspaces: [{ id: WORKSPACE_ID, time_zone: "America/Denver", home_country_code: "US" }],
    gtfs_feeds: [
      { id: FEED_ID, workspace_id: WORKSPACE_ID, agency_name: "Mountain Transit" },
      { id: FOREIGN_FEED_ID, workspace_id: OTHER_WORKSPACE_ID, agency_name: "Valley Transit" },
    ],
    gtfs_feed_versions: [
      versionRow(),
      versionRow({ id: OLD_VERSION_ID, is_current: false, route_service_level_rows: 7 }),
      versionRow({ id: FOREIGN_VERSION_ID, feed_id: FOREIGN_FEED_ID, workspace_id: OTHER_WORKSPACE_ID, route_service_level_rows: 7 }),
    ],
    gtfs_route_service_levels: [
      ...serviceLevelRows(OLD_VERSION_ID, WORKSPACE_ID, 7),
      ...serviceLevelRows(VERSION_ID, WORKSPACE_ID, STORED_ROWS),
      ...serviceLevelRows(FOREIGN_VERSION_ID, OTHER_WORKSPACE_ID, 7),
    ],
  };
}

function call(feedId: string, query: Record<string, string> = { workspaceId: WORKSPACE_ID }) {
  const url = new URL(`http://localhost/api/gtfs/feeds/${feedId}/routes`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return GET(new NextRequest(url), { params: Promise.resolve({ feedId }) });
}

function serviceLevelReads(): Recorded[] {
  return recorded.filter((query) => query.table === "gtfs_route_service_levels");
}

beforeEach(() => {
  vi.clearAllMocks();
  recorded = [];
  failRangedRequest = null;
  rangedRequests = 0;
  seed();
  authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
  createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: (table: string) => makeChain(table) });
});

describe("GET /api/gtfs/feeds/[feedId]/routes", () => {
  it("returns every stored row of a feed with 1,500 of them", async () => {
    const response = await call(FEED_ID);
    const body = (await response.json()) as { lines: RouteFrequencyLine[]; groups: unknown[]; versionId: string };

    expect(response.status).toBe(200);
    expect(body.versionId).toBe(VERSION_ID);
    // 214 routes and directions with seven days each, and one with two.
    expect(body.lines).toHaveLength(215);
    expect(body.groups).toHaveLength(3);
    // The last stored rows sit past the first 1,000.
    const last = body.lines.find((line) => line.routeId === "route-0107" && line.directionId === 0);
    expect(last?.groups.map((group) => group.tripsPerDay)).toEqual([24, null, null]);
    const daysCounted = body.lines.flatMap((line) => line.groups).filter((group) => group.tripsPerDay !== null);
    expect(daysCounted).toHaveLength(214 * 3 + 1);

    // It kept asking until a request came back empty.
    expect(serviceLevelReads().map((query) => query.range)).toEqual([
      [0, 999],
      [1000, 1999],
      [1500, 2499],
    ]);
  });

  it("reads the version in use, in this workspace, in a total order", async () => {
    await call(FEED_ID);

    for (const query of serviceLevelReads()) {
      expect(query.columns).toBe(GTFS_ROUTE_FREQUENCY_COLUMNS);
      expect(query.filters).toEqual(
        expect.arrayContaining([
          ["feed_version_id", VERSION_ID],
          ["workspace_id", WORKSPACE_ID],
        ])
      );
      expect(query.orders).toEqual([...GTFS_ROUTE_FREQUENCY_ORDER]);
    }

    const version = recorded.find((query) => query.table === "gtfs_feed_versions");
    expect(version?.columns).toBe(GTFS_FEED_VERSION_COLUMNS);
    expect(version?.filters).toEqual(
      expect.arrayContaining([
        ["feed_id", FEED_ID],
        ["workspace_id", WORKSPACE_ID],
        ["is_current", true],
        ["status", "ready"],
      ])
    );
  });

  it("answers a viewer, because it is a read", async () => {
    tables.workspace_members = [{ workspace_id: WORKSPACE_ID, user_id: USER_ID, role: "viewer" }];

    expect((await call(FEED_ID)).status).toBe(200);
  });

  it("carries the notes that qualify a headway, and not the one about tiers it does not show", async () => {
    const body = (await (await call(FEED_ID)).json()) as { caveats: string[] };

    expect(body.caveats).toContain(GTFS_HOURLY_AVERAGE_HEADWAY_CAVEAT);
    expect(body.caveats).not.toContain(GTFS_FREQUENT_SERVICE_TIER_CAVEAT);
  });

  it("refuses another workspace's feed exactly as it refuses a missing one", async () => {
    const foreign = await call(FOREIGN_FEED_ID);
    const missing = await call("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual(await missing.json());
    expect(serviceLevelReads()).toHaveLength(0);
  });

  it("refuses a workspace the caller does not belong to, before reading anything about the feed", async () => {
    const response = await call(FOREIGN_FEED_ID, { workspaceId: OTHER_WORKSPACE_ID });

    expect(response.status).toBe(404);
    expect(recorded.map((query) => query.table)).toEqual(["workspace_members"]);
  });

  it("refuses a signed-out caller", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    expect((await call(FEED_ID)).status).toBe(401);
    expect(recorded).toHaveLength(0);
  });

  it.each(["json", "csv"])("answers a failed page with an error and no rows (%s)", async (format) => {
    failRangedRequest = 1;

    const response = await call(FEED_ID, { workspaceId: WORKSPACE_ID, format });
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(500);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(body.error).toBe("The route table could not be read in full");
    expect(body.hint).toMatch(/Try again/);
    expect(body).not.toHaveProperty("lines");
    expect(body).not.toHaveProperty("groups");
  });

  it.each(["json", "csv"])("refuses rows that fall short of what the import recorded (%s)", async (format) => {
    tables.gtfs_route_service_levels = tables.gtfs_route_service_levels.filter(
      (row) => !(row.feed_version_id === VERSION_ID && row.route_id === "route-0003" && row.service_day === "friday")
    );

    const response = await call(FEED_ID, { workspaceId: WORKSPACE_ID, format });
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(500);
    // Every page was read, so trying again is not the advice.
    expect(body.error).toBe("The stored routes do not match what the import recorded");
    expect(body.hint).toMatch(/Import this feed again/);
    expect(body).not.toHaveProperty("lines");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "gtfs_route_service_levels_read_incomplete",
      expect.objectContaining({ rowsRead: STORED_ROWS - 2, rowsRecorded: STORED_ROWS })
    );
  });

  it("refuses a read that returns a row twice", async () => {
    const levels = tables.gtfs_route_service_levels;
    const own = levels.filter((row) => row.feed_version_id === VERSION_ID);
    // Same count as recorded, one row repeated in place of another.
    tables.gtfs_route_service_levels = [...levels.filter((row) => row !== own[1]), { ...own[0] }];

    const response = await call(FEED_ID);
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(500);
    expect(body.error).toBe("The route table could not be read in full");
    expect(body).not.toHaveProperty("lines");
  });

  it("says so when no version of the feed is in use", async () => {
    tables.gtfs_feed_versions = [versionRow({ is_current: false })];

    const response = await call(FEED_ID);

    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe("No version of this feed is in use");
    expect(serviceLevelReads()).toHaveLength(0);
  });

  it("dates the download on the workspace clock even after midnight UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
      tables.workspaces = [{ id: WORKSPACE_ID, time_zone: "America/Chicago", home_country_code: "US" }];
      const local = await call(FEED_ID, { workspaceId: WORKSPACE_ID, format: "csv" });
      expect(local.headers.get("Content-Disposition")).toContain("route-frequency-2026-12-24.csv");
      tables.workspaces = [{ id: WORKSPACE_ID, time_zone: null, home_country_code: null }];
      const fallback = await call(FEED_ID, { workspaceId: WORKSPACE_ID, format: "csv" });
      expect(fallback.headers.get("Content-Disposition")).toContain("route-frequency-2026-12-25.csv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("serves the same table as a file, under its notes", async () => {
    const json = (await (await call(FEED_ID)).json()) as { lines: RouteFrequencyLine[]; caveats: string[] };
    const response = await call(FEED_ID, { workspaceId: WORKSPACE_ID, format: "csv" });
    const rows = (await response.text()).trimEnd().split("\n");

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="openplan-mountain-transit-route-frequency-\d{4}-\d{2}-\d{2}\.csv"$/
    );

    expect(rows[0]).toBe("Route frequency,Mountain Transit");
    expect(rows[1]).toMatch(/^Service window,"?2026-01-05 to 2027-06-30/);
    const notes = rows.filter((row) => row.startsWith("Note,"));
    expect(notes).toHaveLength(json.caveats.length);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.join("\n")).toContain("Headways are hourly averages");

    // The date each day was counted on, which one of the notes says is reported.
    expect(serviceLevelReads()[0].columns?.split(", ")).toContain("representative_date");
    expect(rows[2]).toBe(
      "Busiest date counted for each day,Monday 2026-10-05; Tuesday 2026-10-06; Wednesday 2026-10-07; " +
        "Thursday 2026-10-08; Friday 2026-10-09; Saturday 2026-10-10; Sunday 2026-10-11"
    );
    expect(notes.join("\n")).toContain("that date is reported");
    expect(rows[3]).toMatch(/^Weekday median,/);

    const blank = rows.indexOf("");
    expect(blank).toBe(4 + notes.length);
    expect(rows[blank + 1].startsWith("Route,Route name,Route ID,Direction,")).toBe(true);
    expect(rows.slice(blank + 2)).toHaveLength(json.lines.length);
    expect(mockAudit.info).toHaveBeenCalledWith(
      "gtfs_route_frequency_exported",
      expect.objectContaining({ feedId: FEED_ID, lines: json.lines.length })
    );
  });

  it("rejects an id or a format it does not know", async () => {
    expect((await call("not-a-uuid")).status).toBe(400);
    expect((await call(FEED_ID, { workspaceId: WORKSPACE_ID, format: "xlsx" })).status).toBe(400);
    expect((await call(FEED_ID, {})).status).toBe(400);
  });
});
