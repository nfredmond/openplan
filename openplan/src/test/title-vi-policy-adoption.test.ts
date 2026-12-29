import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createRecordingSupabase, equalityFilters, type QueryResponse, type RecordedQuery } from "./helpers/fake-supabase-query-recorder";

/**
 * Recording an adoption retires the current policy and then inserts the new
 * one, in two requests. These tests keep a small table with the database's own
 * rule of one current policy per workspace, so what is left after a failure is
 * read from the rows and not from the calls.
 */
const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const SEEN = "22222222-2222-4222-8222-222222222222";
const THEIRS = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown> & { id: string; superseded_at: string | null };
let rows: Row[] = [];
let role = "admin";
/** Answers a query instead of the table, or runs a colleague's change before it. */
let intercept: (query: RecordedQuery) => QueryResponse | void = () => undefined;

const policyRow = (id: string, over: Partial<Row> = {}): Row => ({
  id, workspace_id: WORKSPACE, adopted_on: "2026-01-15", adopted_by: "Board", minority_definition_method: "service_area_average",
  low_income_definition_method: "service_area_average", superseded_at: null, ...over,
});
const current = () => rows.filter((row) => row.superseded_at === null).map((row) => row.id);
const has = (query: RecordedQuery, verb: string) => query.ops.find((op) => op.verb === verb);
const duplicate = { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };

function table(query: RecordedQuery): QueryResponse {
  const insert = has(query, "insert");
  if (insert) {
    if (current().length > 0) return duplicate;
    const row = policyRow(`new-${rows.length}`, insert.args[0] as Partial<Row>);
    rows.push(row);
    return { data: row, error: null };
  }
  const matched = rows.filter((row) =>
    Object.entries(equalityFilters(query)).every(([column, value]) => row[column] === value) &&
    query.ops.filter((op) => op.verb === "is").every((op) => row[String(op.args[0])] === op.args[1]));
  const update = has(query, "update");
  if (update) {
    const change = update.args[0] as Partial<Row>;
    if (change.superseded_at === null && matched.length > 0 && current().length > 0) return duplicate;
    for (const row of matched) Object.assign(row, change);
    return { data: matched.map(({ id }) => ({ id })), error: null };
  }
  return { data: matched[0] ?? null, error: null };
}

const recorder = createRecordingSupabase((query) => {
  if (query.table === "workspace_members") return { data: { role, workspace_id: WORKSPACE }, error: null };
  return intercept(query) ?? table(query);
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ ...recorder.client, auth: { getUser: async () => ({ data: { user: { id: "user" } } }) } }),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }),
}));

import { POST } from "@/app/api/title-vi/policy/route";

async function adopt(over: Record<string, unknown> = {}) {
  const response = await POST(new NextRequest("https://openplan.test/api/title-vi/policy", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      workspaceId: WORKSPACE, replacesPolicyId: SEEN, adoptedOn: "2026-12-01", adoptedBy: "Board",
      minorityDefinitionMethod: "service_area_average", lowIncomeDefinitionMethod: "service_area_average", ...over,
    }),
  }));
  const body = (await response.json()) as { error?: string; detail?: string };
  return { status: response.status, said: body.detail ?? body.error };
}
const wrote = () => recorder.queriesFor("title_vi_policies").some((query) => has(query, "update") || has(query, "insert"));

beforeEach(() => {
  recorder.queries.length = 0;
  rows = [policyRow(SEEN)];
  role = "admin";
  intercept = () => undefined;
});

describe("recording a Title VI adoption", () => {
  it("replaces the policy the planner saw and keeps it on the record", async () => {
    expect((await adopt({ disparateImpactThresholdPct: 999.99, disparateImpactMeasure: "relative_percent" })).status).toBe(201);
    expect(current()).toEqual(["new-1"]);
    expect(rows.map((row) => row.id)).toEqual([SEEN, "new-1"]);
    expect(rows[1].disparate_impact_threshold_pct).toBe(999.99);
  });

  it.each([
    [{ disparateImpactThresholdPct: 1000, disparateImpactMeasure: "relative_percent" }, /disparate-impact threshold must be a number from 0 to 999\.99/],
    [{ disproportionateBurdenThresholdPct: 12.345, disproportionateBurdenMeasure: "relative_percent" }, /disproportionate-burden threshold .*two decimals/],
    [{ disparateImpactThresholdPct: 100.5, disparateImpactMeasure: "percentage_points" }, /disparate-impact threshold must be a number from 0 to 100,/],
    [{ minorityDefinitionMethod: "fixed_threshold", minorityThresholdPct: 40.125 }, /minority threshold .*two decimals/],
    [{ standardSpanHours: 17.25 }, /span .*one decimal/],
    [{ standardPeakHeadwayMinutes: 7.5 }, /peak headway must be a whole number/],
    [{ adoptedOn: "2026-02-31" }, /adoption date/],
    [{ replacesPolicyId: undefined }, /out of date.*reload/],
  ])("refuses %o before touching the current policy", async (over, reason) => {
    const { status, said } = await adopt(over);
    expect(status).toBe(400);
    expect(said).toMatch(reason);
    expect(wrote()).toBe(false);
    expect(current()).toEqual([SEEN]);
  });

  it("refuses the second of two adoptions made from the same starting policy", async () => {
    expect((await adopt()).status).toBe(201);
    const second = await adopt();
    expect(second.status).toBe(409);
    expect(second.said).toMatch(/current policy changed after you opened this form\. Nothing was saved/);
    expect(current()).toEqual(["new-1"]);
    expect(rows).toHaveLength(2);
  });

  it("refuses a first adoption when a colleague already recorded one", async () => {
    expect((await adopt({ replacesPolicyId: null })).status).toBe(409);
    expect(current()).toEqual([SEEN]);
  });

  it("writes nothing when the policy is retired between the check and the write", async () => {
    intercept = (query) => {
      if (has(query, "update")) rows = [policyRow(SEEN, { superseded_at: "2026-12-01T00:00:00Z" }), policyRow(THEIRS)];
    };
    expect((await adopt()).status).toBe(409);
    expect(current()).toEqual([THEIRS]);
    expect(rows).toHaveLength(2);
  });

  it("puts the previous policy back when the new one cannot be recorded", async () => {
    rows.push(policyRow("older", { superseded_at: "2023-01-01T00:00:00Z" }));
    intercept = (query) => has(query, "insert") ? { data: null, error: { code: "22003", message: "numeric field overflow" } } : undefined;
    const { status, said } = await adopt();
    expect(status).toBe(500);
    expect(said).toMatch(/^The adoption was not recorded\. The previous policy is still current\./);
    expect(said).not.toContain("numeric");
    expect(current()).toEqual([SEEN]);
  });

  it("says that no policy is current when the previous one cannot be put back", async () => {
    intercept = (query) => {
      const update = has(query, "update")?.args[0] as { superseded_at: unknown } | undefined;
      return has(query, "insert") || update?.superseded_at === null ? { data: null, error: { code: "57014", message: "canceled" } } : undefined;
    };
    const { status, said } = await adopt();
    expect(status).toBe(500);
    expect(said).toMatch(/previous policy could not be put back\. No policy is current now/);
    expect(current()).toEqual([]);
  });

  it("leaves a colleague's newer policy current when both retire the same one", async () => {
    intercept = (query) => { if (has(query, "insert")) rows.push(policyRow(THEIRS)); };
    const { status, said } = await adopt();
    expect(status).toBe(409);
    expect(said).toMatch(/a newer policy is now current/);
    expect(current()).toEqual([THEIRS]);
  });

  it("does not claim which policy is current when it cannot read it", async () => {
    let failed = false;
    intercept = (query) => {
      if (has(query, "insert")) failed = true;
      return failed ? { data: null, error: { code: "", message: "fetch failed" } } : undefined;
    };
    expect((await adopt()).said).toMatch(/could not be confirmed, and the current policy could not be read/);
  });

  it("still refuses a viewer", async () => {
    role = "viewer";
    expect((await adopt()).status).toBe(403);
    expect(wrote()).toBe(false);
  });
});
