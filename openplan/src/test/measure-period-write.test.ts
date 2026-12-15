import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PATCH, POST } from "@/app/api/measures/[measureId]/periods/route";
import { MEASURE_FUND_PERIOD_COLUMNS } from "@/lib/measures/fund";

const fund = "44444444-4444-4444-8444-444444444444";
const workspace = "33333333-3333-4333-8333-333333333333";
const period = "11111111-1111-4111-8111-111111111111";
const context = () => ({ params: Promise.resolve({ measureId: fund }) });
let failure: { code: string; message: string } | null;
let calls: { action: string; filters: Record<string, string>; columns: string; row?: Record<string, unknown> }[];

vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/measures/write-authorization", () => ({
  authorizeMeasureWrite: async () => ({ ok: true, workspaceId: workspace, fund: { id: fund }, userId: "author" }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: table }) }));

// Exercise actual JSON parsing, scoping and responses. Live tests cover SQL and membership.
function table(name: string) {
  expect(name).toBe("measure_fund_periods");
  const call: (typeof calls)[number] = { action: "read", filters: {}, columns: "" };
  calls.push(call);
  const finish = async () => {
    const error = call.action === "read" ? null : failure;
    return {
      data: error ? null : { id: period, period_start: "2026-07-01", period_end: "2026-09-30", received_amount: null, ...call.row },
      error,
    };
  };
  return {
    select(columns: string) { call.columns = columns; return this; },
    eq(key: string, value: string) { call.filters[key] = value; return this; },
    update(row: Record<string, unknown>) { call.action = "update"; call.row = row; return this; },
    insert(row: Record<string, unknown>) { call.action = "insert"; call.row = row; return this; },
    maybeSingle: finish,
    single: finish,
  };
}

function write(method: "POST" | "PATCH", code?: string) {
  failure = code ? { code, message: "Private database detail" } : null;
  const data = method === "POST"
    ? { periodLabel: "Q1", fiscalYearLabel: "FY27", periodStart: "2026-07-01", periodEnd: "2026-09-30" }
    : { periodId: period, fiscalYearLabel: "FY27" };
  const request = new NextRequest("https://example.org/api/measures/" + fund + "/periods", {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  });
  return (method === "POST" ? POST : PATCH)(request, context());
}

describe("changes to a fund period", () => {
  beforeEach(() => { calls = []; });

  it("keeps the verified workspace and fund on both the read and the change", async () => {
    const response = await write("PATCH");
    expect(response.status).toBe(200);
    expect((await response.json()).period.fiscal_year_label).toBe("FY27");
    const filters = { id: period, measure_fund_id: fund, workspace_id: workspace };
    expect(calls).toEqual([
      { action: "read", filters, columns: MEASURE_FUND_PERIOD_COLUMNS },
      { action: "update", filters, columns: MEASURE_FUND_PERIOD_COLUMNS, row: { fiscal_year_label: "FY27" } },
    ]);
  });

  it.each([
    ["23503", /claims.*fiscal year/i],
    ["P0CAP", /deductions.*start date.*fiscal year/i],
    ["23505", /already uses/i],
  ] as const)("explains why the period change failed (%s)", async (code, message) => {
    const response = await write("PATCH", code);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toMatch(message);
    expect(JSON.stringify(body)).not.toContain("Private database detail");
  });

  it.each(["POST", "PATCH"] as const)("distinguishes concurrent work, lost permission and other errors on %s", async method => {
    for (const code of ["40001", "40P01"]) {
      const response = await write(method, code);
      expect(response.status).toBe(409);
      expect((await response.json()).error).toMatch(/refresh.*try again/i);
    }
    expect((await write(method, "42501")).status).toBe(403);
    expect((await write(method, "XX000")).status).toBe(500);
  });
});
