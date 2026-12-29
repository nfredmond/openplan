import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PATCH, POST } from "@/app/api/measures/[measureId]/periods/route";
import { MEASURE_FUND_PERIOD_COLUMNS } from "@/lib/measures/fund";

const fund = "44444444-4444-4444-8444-444444444444";
const workspace = "33333333-3333-4333-8333-333333333333";
const period = "11111111-1111-4111-8111-111111111111";
const context = () => ({ params: Promise.resolve({ measureId: fund }) });
let failure: { code: string; message: string } | null;
let calls: { action: string; filters: Record<string, string>; columns: string; row?: Record<string, unknown> }[];
let workspaceRow: { time_zone: string | null; home_country_code: string | null } | "unreadable";
let savedReceipt: { received_amount: number | null; received_on?: string | null };

vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/measures/write-authorization", () => ({
  authorizeMeasureWrite: async () => ({ ok: true, workspaceId: workspace, fund: { id: fund }, userId: "author" }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: table }) }));

// Exercise actual JSON parsing, scoping and responses. Live tests cover SQL and membership.
function table(name: string) {
  if (name === "workspaces") {
    const filters: Record<string, string> = {};
    return {
      select() { return this; },
      eq(key: string, value: string) { filters[key] = value; return this; },
      maybeSingle: async () => {
        expect(filters).toEqual({ id: workspace });
        return workspaceRow === "unreadable"
          ? { data: null, error: { message: "Private database detail" } }
          : { data: workspaceRow, error: null };
      },
    };
  }
  expect(name).toBe("measure_fund_periods");
  const call: (typeof calls)[number] = { action: "read", filters: {}, columns: "" };
  calls.push(call);
  const finish = async () => {
    const error = call.action === "read" ? null : failure;
    return {
      data: error ? null : { id: period, period_start: "2026-07-01", period_end: "2026-09-30", ...savedReceipt, ...call.row },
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

function send(method: "POST" | "PATCH", data: Record<string, unknown>) {
  failure = null;
  const request = new NextRequest("https://example.org/api/measures/" + fund + "/periods", {
    method, headers: { "content-type": "application/json" },
    body: JSON.stringify(method === "POST"
      ? { periodLabel: "Q1", fiscalYearLabel: "FY27", periodStart: "2026-07-01", periodEnd: "2026-09-30", ...data }
      : { periodId: period, ...data }),
  });
  return (method === "POST" ? POST : PATCH)(request, context());
}

beforeEach(() => {
  calls = [];
  workspaceRow = { time_zone: null, home_country_code: null };
  savedReceipt = { received_amount: null };
});

/**
 * 01:00 UTC on October 13 is still October 12 in Los Angeles and already
 * October 13 in Tokyo. Each case names the workspace's zone, so a route that
 * compared with the server's day would fail one of them.
 */
describe("the date a receipt arrived", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T01:00:00Z"));
  });
  afterEach(() => { vi.useRealTimers(); });

  const writes = () => calls.filter((call) => call.action !== "read");

  it.each(["POST", "PATCH"] as const)("refuses a day the workspace has not reached on %s", async (method) => {
    workspaceRow = { time_zone: "America/Los_Angeles", home_country_code: "US" };
    const refused = await send(method, { receivedAmount: "100", receivedOn: "2026-10-13" });
    expect(refused.status).toBe(422);
    expect((await refused.json()).error).toBe("The date received is in the future on the workspace calendar.");
    expect(writes()).toEqual([]);

    const accepted = await send(method, { receivedAmount: "100", receivedOn: "2026-10-12" });
    expect(accepted.status).toBe(method === "POST" ? 201 : 200);
    expect(writes()[0].row?.received_on).toBe("2026-10-12");
  });

  it("accepts the same day in a workspace that has reached it", async () => {
    workspaceRow = { time_zone: "Asia/Tokyo", home_country_code: null };
    const accepted = await send("PATCH", { receivedAmount: "100", receivedOn: "2026-10-13" });
    expect(accepted.status).toBe(200);
    expect(writes()[0].row?.received_on).toBe("2026-10-13");
  });

  it("does not guess the day when the workspace calendar cannot be read", async () => {
    workspaceRow = "unreadable";
    const response = await send("PATCH", { receivedAmount: "100", receivedOn: "2026-10-01" });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toMatch(/workspace calendar/i);
    expect(JSON.stringify(body)).not.toContain("Private database detail");
    expect(writes()).toEqual([]);
  });

  it("keeps a period saved with a future date editable, and still refuses a new future date", async () => {
    workspaceRow = { time_zone: "America/Los_Angeles", home_country_code: "US" };
    savedReceipt = { received_amount: 98765.43, received_on: "2031-12-31" };

    // The amount alone, and the amount with the date as it already stands.
    expect((await send("PATCH", { receivedAmount: "500" })).status).toBe(200);
    expect((await send("PATCH", { receivedAmount: "500", receivedOn: "2031-12-31" })).status).toBe(200);
    expect(writes().map((call) => call.row?.received_amount)).toEqual([500, 500]);

    expect((await send("PATCH", { receivedOn: "2032-01-01" })).status).toBe(422);
    const corrected = await send("PATCH", { receivedOn: "2026-10-12" });
    expect(corrected.status).toBe(200);
    expect(writes()).toHaveLength(3);
  });
});

describe("changes to a fund period", () => {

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
