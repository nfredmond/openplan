import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as availability from "@/lib/invoicing/receipt-entry";

vi.mock("server-only", () => ({}));
const user = crypto.randomUUID();
const invoiceId = crypto.randomUUID();
const rpc = vi.fn();
const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ rpc, auth: { getUser } }) }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ warn: vi.fn(), info: vi.fn() }) }));
const { POST } = await import("@/app/api/invoicing/invoices/[invoiceId]/receipts/route");
const context = { params: Promise.resolve({ invoiceId }) };
const url = `http://localhost/api/invoicing/invoices/${invoiceId}/receipts`;
const seen = "2026-04-21T02:03:04.123456+00:00";
const requestId = crypto.randomUUID();
const rows = [{ kind: "payment", day: "2026-04-20", amount: "60.01" }];
function save(entry: unknown = { rows }, headers: Record<string, string> = {}) {
  return POST(new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ requestId, seen, entry }) }), context);
}

beforeEach(() => {
  rpc.mockReset();
  getUser.mockResolvedValue({ data: { user: { id: user } } });
});

afterEach(() => vi.restoreAllMocks());

describe("deposit route", () => {
  it("keeps a valid save out of the database during the reader upgrade", async () => {
    rpc.mockResolvedValue({ data: seen });
    const response = await save();
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("read-only until the upgrade is complete");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses malformed record IDs before reading or writing", async () => {
    const invalid = { params: Promise.resolve({ invoiceId: "new" }) };
    expect((await POST(new NextRequest(url, { method: "POST" }), invalid)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the original timestamp and amounts to the signed-in function", async () => {
    vi.spyOn(availability, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
    rpc.mockResolvedValue({ data: seen });
    expect((await save()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("record_request_receipts", {
      p_invoice: invoiceId, p_request: requestId, p_seen: seen, p_entry: { rows },
    });
    expect((await save({ rows: [{ corrects: crypto.randomUUID(), withdrawn: true, reason: "Returned" }] })).status).toBe(200);
  });

  it("rejects a changed login, assistant execution, numeric money and unlinked withdrawals", async () => {
    vi.spyOn(availability, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
    expect((await save(undefined, { "x-openplan-expected-user": crypto.randomUUID() })).status).toBe(403);
    expect((await save(undefined, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" })).status).toBe(403);
    expect((await save({ rows: [{ ...rows[0], amount: 60.01 }] })).status).toBe(422);
    expect((await save({ rows: [{ withdrawn: true, reason: "Returned" }] })).status).toBe(422);
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await save()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([["PT404", 404], ["PT409", 409], ["22023", 422], ["23514", 422]] as const)("reports %s", async (code, status) => {
    vi.spyOn(availability, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
    rpc.mockResolvedValue({ error: { code, message: "Record not found" } });
    const response = await save();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: "Record not found" });
  });

});
