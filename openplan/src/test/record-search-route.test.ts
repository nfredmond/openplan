import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { buildFocusedOpportunityCardHref } from "@/lib/grants/page-helpers";
import { RECORD_SEARCH_CANDIDATE_LIMIT, RECORD_SEARCH_KINDS } from "@/lib/search/record-search";

/**
 * NAME SEARCH STAYS INSIDE THE OPEN WORKSPACE, AND A FAILED READ IS NEVER "NOTHING".
 *
 * The fake database below applies what the route sends: the workspace filter,
 * each ILIKE pattern with SQL's own escaping rules (and PostgREST's `*` alias),
 * the order and the row limit. A test here can therefore only pass when the
 * route really sent the filter, not because the fixture happened to be clean.
 */

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const authGetUserMock = vi.fn();
const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));
vi.mock("@/lib/workspaces/current", async () => {
  const actual = await vi.importActual<typeof import("@/lib/workspaces/current")>("@/lib/workspaces/current");
  return {
    ...actual,
    loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
  };
});

import { GET as search } from "@/app/api/search/route";

const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_WORKSPACE_ID = "44444444-4444-4444-8444-444444444444";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const POSTGREST_ROW_CAP = 1000;

type Row = { id: string; workspace_id: string; name?: string; title?: string; updated_at: string };
type Call = { table: string; op: "eq" | "ilike" | "limit"; column?: string; value: unknown };

let tables: Record<string, Row[]>;
let failingTables: Set<string>;
let calls: Call[];

/** SQL LIKE as Postgres reads it after PostgREST has turned `*` into `%`. */
function likePattern(pattern: string): RegExp {
  let source = "";
  const sql = pattern.replace(/\*/g, "%");
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    if (char === "\\" && index + 1 < sql.length) {
      index += 1;
      source += sql[index].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (char === "%") source += ".*";
    else if (char === "_") source += ".";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "is");
}

function fakeFrom(table: string) {
  if (!(table in tables)) throw new Error(`Unexpected table: ${table}`);
  const filters: Array<(row: Row) => boolean> = [];
  let limit = POSTGREST_ROW_CAP;
  let newestFirst = false;
  const builder = {
    select: () => builder,
    eq(column: keyof Row, value: string) {
      calls.push({ table, op: "eq", column, value });
      filters.push((row) => row[column] === value);
      return builder;
    },
    ilike(column: keyof Row, pattern: string) {
      calls.push({ table, op: "ilike", column, value: pattern });
      const matcher = likePattern(pattern);
      filters.push((row) => matcher.test(String(row[column] ?? "")));
      return builder;
    },
    order(column: string, options: { ascending: boolean }) {
      newestFirst = column === "updated_at" && options.ascending === false;
      return builder;
    },
    limit(count: number) {
      calls.push({ table, op: "limit", value: count });
      limit = Math.min(count, POSTGREST_ROW_CAP);
      return builder;
    },
    then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
      const result = failingTables.has(table)
        ? { data: null, error: { message: `permission denied for table ${table}` } }
        : {
            data: tables[table]
              .filter((row) => filters.every((filter) => filter(row)))
              .sort((left, right) => (newestFirst ? right.updated_at.localeCompare(left.updated_at) : 0))
              .slice(0, limit),
            error: null,
          };
      return Promise.resolve(result).then(onFulfilled, onRejected);
    },
  };
  return builder;
}

function request(query?: string) {
  const url = new URL("http://localhost/api/search");
  if (query !== undefined) url.searchParams.set("q", query);
  return new NextRequest(url, { method: "GET" });
}

function row(id: string, title: string, updatedAt: string, workspaceId = WORKSPACE_ID): Row {
  return { id, workspace_id: workspaceId, title, name: title, updated_at: updatedAt };
}

type Payload = { results: Array<{ kind: string; title: string; href: string }>; unsearched: string[]; more: boolean };

describe("GET /api/search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tables = Object.fromEntries(RECORD_SEARCH_KINDS.map((entry) => [entry.table, [] as Row[]]));
    failingTables = new Set();
    calls = [];
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fakeFrom });
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
      workspace: { id: WORKSPACE_ID },
    });
  });

  it("refuses a signed-out caller before reading anything", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await search(request("main"));

    expect(response.status).toBe(401);
    expect(loadCurrentWorkspaceMembershipMock).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("asks for two characters before searching names", async () => {
    const response = await search(request(" m "));

    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("answers with nothing, and reads nothing, for someone with no workspace", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: undefined, workspace: null });

    const response = await search(request("main"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ results: [], unsearched: [], more: false });
    expect(calls).toEqual([]);
  });

  it("filters every table to the open workspace, so a second workspace's match never appears", async () => {
    tables.projects.push(row("p-mine", "Main Street paving", "2026-12-01T00:00:00Z"));
    for (const entry of RECORD_SEARCH_KINDS) {
      tables[entry.table].push(row(`${entry.kind}-theirs`, "Main Street secret", "2026-12-20T00:00:00Z", OTHER_WORKSPACE_ID));
    }

    const response = await search(request("main street"));
    const payload = (await response.json()) as Payload;

    expect(payload.results).toEqual([{ kind: "project", title: "Main Street paving", href: "/projects/p-mine" }]);
    for (const entry of RECORD_SEARCH_KINDS) {
      expect(calls).toContainEqual({ table: entry.table, op: "eq", column: "workspace_id", value: WORKSPACE_ID });
    }
  });

  it("finds partial words in any order, and opens each kind where the app opens it", async () => {
    tables.projects.push(row("p1", "Main Street safety plan", "2026-12-01T00:00:00Z"));
    tables.reports.push(row("r1", "Safety report for Main St", "2026-12-02T00:00:00Z"));
    tables.plans.push(row("pl1", "Downtown parking plan", "2026-12-03T00:00:00Z"));
    tables.funding_opportunities.push(row("g1", "Main St safety grant", "2026-11-01T00:00:00Z"));

    const payload = (await (await search(request("saf mai"))).json()) as Payload;

    expect(payload.results.map((result) => result.href).sort()).toEqual(
      ["/projects/p1", "/reports/r1", buildFocusedOpportunityCardHref("g1")].sort()
    );
    expect(payload.unsearched).toEqual([]);
  });

  it("puts a name that starts with the typed text ahead of a newer one that only contains it", async () => {
    tables.reports.push(row("r-new", "Draft for Main Street", "2026-12-20T00:00:00Z"));
    tables.projects.push(row("p-old", "Main Street paving", "2026-01-01T00:00:00Z"));

    const payload = (await (await search(request("main"))).json()) as Payload;

    expect(payload.results.map((result) => result.href)).toEqual(["/projects/p-old", "/reports/r-new"]);
    expect(payload.more).toBe(false);
  });

  it("finds an older project named exactly what was typed behind newer, longer names", async () => {
    tables.projects.push(row("exact", "Main Street", "2026-01-01T00:00:00Z"));
    for (let phase = 0; phase < 6; phase += 1) {
      tables.projects.push(row(`phase-${phase}`, `Main Street phase ${phase}`, `2026-12-1${phase}T00:00:00Z`));
    }

    const payload = (await (await search(request("main street"))).json()) as Payload;

    // Seven match and five are shown: the exact name leads, then the newest.
    expect(payload.results.map((result) => result.title)).toEqual([
      "Main Street",
      "Main Street phase 5",
      "Main Street phase 4",
      "Main Street phase 3",
      "Main Street phase 2",
    ]);
    expect(payload.more).toBe(true);
    expect(payload.unsearched).toEqual([]);
  });

  it("counts a typed name with a hyphen as starting a word", async () => {
    tables.projects.push(row("route", "Safety on SR-49", "2026-01-01T00:00:00Z"));
    tables.projects.push(row("inside", "OSR-49 storage lot", "2026-06-01T00:00:00Z"));

    const payload = (await (await search(request("sr-49"))).json()) as Payload;

    expect(payload.results.map((result) => result.title)).toEqual([
      "Safety on SR-49",
      "OSR-49 storage lot",
    ]);
  });

  it("still finds the exact name when more names match than it reads at once", async () => {
    tables.projects.push(row("exact", "Main Street", "2026-01-01T00:00:00Z"));
    for (let phase = 0; phase < RECORD_SEARCH_CANDIDATE_LIMIT + 5; phase += 1) {
      const day = String((phase % 28) + 1).padStart(2, "0");
      tables.projects.push(row(`phase-${phase}`, `Main Street phase ${phase}`, `2026-0${(phase % 8) + 2}-${day}T00:00:00Z`));
    }

    const payload = (await (await search(request("Main  street"))).json()) as Payload;

    expect(payload.results).toHaveLength(5);
    expect(payload.results[0]).toEqual({ kind: "project", title: "Main Street", href: "/projects/exact" });
    expect(new Set(payload.results.map((result) => result.href)).size).toBe(5);
    expect(payload.more).toBe(true);
  });

  it("says matches were left out only when some were", async () => {
    const more = async (query?: string) => ((await (await search(request(query))).json()) as Payload).more;
    for (let index = 0; index < 5; index += 1) {
      tables.projects.push(row(`p${index}`, `Main Street phase ${index}`, `2026-12-1${index}T00:00:00Z`));
    }
    expect(await more("main")).toBe(false);

    // Five kinds with five each is 25 matches, and 20 are returned.
    for (const table of ["plans", "reports", "programs", "models"]) {
      for (let index = 0; index < 5; index += 1) {
        tables[table].push(row(`${table}-${index}`, `Main Street item ${index}`, `2026-11-1${index}T00:00:00Z`));
      }
    }
    const cut = (await (await search(request("main"))).json()) as Payload;
    expect(cut.results).toHaveLength(20);
    expect(cut.more).toBe(true);

    // The recent list is a short list by design, not a search that left things out.
    expect(await more()).toBe(false);
  });

  it("reads %, _ and * as the characters typed, not as wildcards", async () => {
    tables.plans.push(
      row("pct", "100% affordable housing", "2026-12-05T00:00:00Z"),
      row("thousand", "1000 homes", "2026-12-04T00:00:00Z"),
      row("underscore", "route_9 corridor", "2026-12-03T00:00:00Z"),
      row("no-underscore", "routes 9 corridor", "2026-12-02T00:00:00Z"),
      row("marathon", "Marathon route", "2026-12-01T00:00:00Z")
    );

    const hrefs = async (query: string) =>
      ((await (await search(request(query))).json()) as Payload).results.map((result) => result.href);

    expect(await hrefs("100%")).toEqual(["/plans/pct"]);
    expect(await hrefs("route_9")).toEqual(["/plans/underscore"]);
    // Unescaped, PostgREST would read this as "ma, anything, n".
    expect(await hrefs("ma*n")).toEqual([]);
  });

  it("returns what it could read and names the kind it could not", async () => {
    tables.projects.push(row("p1", "Main Street paving", "2026-12-01T00:00:00Z"));
    tables.reports.push(row("r1", "Main Street report", "2026-12-02T00:00:00Z"));
    failingTables.add("reports");

    const response = await search(request("main"));
    const payload = (await response.json()) as Payload;

    expect(response.status).toBe(200);
    expect(payload.results).toEqual([{ kind: "project", title: "Main Street paving", href: "/projects/p1" }]);
    expect(payload.unsearched).toEqual(["Reports"]);
    expect(mockAudit.error).toHaveBeenCalledWith(
      "record_search_read_failed",
      expect.objectContaining({ failures: [{ table: "reports", message: "permission denied for table reports" }] })
    );
  });

  it("fails outright when no table could be read", async () => {
    for (const entry of RECORD_SEARCH_KINDS) failingTables.add(entry.table);

    const response = await search(request("main"));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Search failed" });
  });

  it("lists the eight most recently updated across kinds when nothing is typed", async () => {
    for (let day = 1; day <= 9; day += 1) {
      tables.projects.push(row(`p${day}`, `Project ${day}`, `2026-12-0${day}T00:00:00Z`));
    }
    tables.reports.push(row("r-newest", "Newest report", "2026-12-20T00:00:00Z"));
    tables.plans.push(row("pl-other", "Their plan", "2026-12-21T00:00:00Z", OTHER_WORKSPACE_ID));

    const payload = (await (await search(request())).json()) as Payload;

    expect(payload.results.map((result) => result.href)).toEqual([
      "/reports/r-newest",
      "/projects/p9",
      "/projects/p8",
      "/projects/p7",
      "/projects/p6",
      "/projects/p5",
      "/projects/p4",
      "/projects/p3",
    ]);
    expect(calls.filter((call) => call.op === "ilike")).toEqual([]);
  });

  it("shows five of a kind at most, reads a bounded number, and cuts a pasted paragraph to 80 characters", async () => {
    for (let index = 0; index < 7; index += 1) {
      tables.projects.push(row(`p${index}`, `Main Street phase ${index}`, `2026-12-1${index}T00:00:00Z`));
    }

    const payload = (await (await search(request("main"))).json()) as Payload;
    expect(payload.results).toHaveLength(5);
    expect(payload.more).toBe(true);
    // One past the fifty it ranks, so it can tell when even those were not all.
    expect(calls.filter((call) => call.op === "limit").map((call) => call.value)).toEqual(
      RECORD_SEARCH_KINDS.map(() => RECORD_SEARCH_CANDIDATE_LIMIT + 1)
    );

    calls = [];
    await search(request("x".repeat(200)));
    const patterns = calls.filter((call) => call.op === "ilike").map((call) => String(call.value));
    expect(patterns.length).toBe(RECORD_SEARCH_KINDS.length);
    expect(new Set(patterns)).toEqual(new Set([`%${"x".repeat(80)}%`]));
  });

  it("keeps the typed text out of the log", async () => {
    tables.projects.push(row("p1", "Confidential settlement site", "2026-12-01T00:00:00Z"));

    await search(request("confidential"));

    expect(mockAudit.info).toHaveBeenCalledWith("record_search_answered", expect.objectContaining({ count: 1 }));
    expect(JSON.stringify([mockAudit.info.mock.calls, mockAudit.error.mock.calls]).toLowerCase()).not.toContain(
      "confidential"
    );
  });

  it("searches names in the column each table really has", () => {
    expect(RECORD_SEARCH_KINDS.filter((entry) => entry.titleColumn === "name").map((entry) => entry.table)).toEqual([
      "projects",
    ]);
    expect(new Set(RECORD_SEARCH_KINDS.map((entry) => entry.table)).size).toBe(RECORD_SEARCH_KINDS.length);
  });
});
