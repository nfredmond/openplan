import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const user = crypto.randomUUID();
const invoiceId = crypto.randomUUID();
const rpc = vi.fn();
const getUser = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ rpc, auth: { getUser } }) }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ warn: vi.fn(), info: vi.fn() }) }));
const { POST, GET } = await import("@/app/api/invoicing/invoices/[invoiceId]/costs/route");
const context = { params: Promise.resolve({ invoiceId }) };
const url = `http://localhost/api/invoicing/invoices/${invoiceId}/costs`;
const seen = "2026-04-21T02:03:04.123456+00:00";
const requestId = crypto.randomUUID();
const lines = [{ spendEntryId: crypto.randomUUID(), amount: "60.01" }];
function save(entry: unknown = { lines }, headers: Record<string, string> = {}) {
  return POST(new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ requestId, seen, entry }) }), context);
}

beforeEach(() => {
  rpc.mockReset();
  getUser.mockResolvedValue({ data: { user: { id: user } } });
});

describe("request costs route", () => {
  it("refuses malformed record IDs before reading or writing", async () => {
    const invalid = { params: Promise.resolve({ invoiceId: "new" }) };
    expect((await GET(new NextRequest(url), invalid)).status).toBe(400);
    expect((await POST(new NextRequest(url, { method: "POST" }), invalid)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the original timestamp and amounts to the signed-in function", async () => {
    rpc.mockResolvedValue({ data: seen });
    expect((await save()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("set_request_costs", {
      p_invoice: invoiceId, p_request: requestId, p_seen: seen, p_entry: { lines },
    });
    expect((await save({ release: "Returned" })).status).toBe(200);
  });

  it("rejects a changed login, assistant execution, numeric money and ambiguous releases", async () => {
    expect((await save(undefined, { "x-openplan-expected-user": crypto.randomUUID() })).status).toBe(403);
    expect((await save(undefined, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" })).status).toBe(403);
    expect((await save({ lines: [{ ...lines[0], amount: 60.01 }] })).status).toBe(422);
    expect((await save({ release: " ", lines })).status).toBe(422);
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await save()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([["PT404", 404], ["PT409", 409], ["22023", 422], ["23514", 422]] as const)("reports %s", async (code, status) => {
    rpc.mockResolvedValue({ error: { code, message: "Record not found" } });
    const response = await save();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: "Record not found" });
  });

  it("requires a complete answer from the reader, including on a pending migration", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "PGRST202" } }).mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [{ id: invoiceId, seen, gross: "60", status: "draft", costs: [], history: [],
        canEdit: false, canRelease: false, readOnly: null }] });
    for (const status of [503, 503, 200]) expect((await GET(new NextRequest(url), context)).status).toBe(status);
  });
});
