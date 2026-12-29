import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/reports/[reportId]/deliveries/route";
import { expectedUserHeader } from "@/lib/http/expected-user";

const reportId = crypto.randomUUID(), userId = crypto.randomUUID();
const context = { params: Promise.resolve({ reportId }) };
const entry = { organization: "Transit Board", day: "2026-02-01", note: "Office copy" };
const ids = { requestId: crypto.randomUUID(), artifactId: crypto.randomUUID() };
const getUser = vi.fn(), rpc = vi.fn(), access = vi.fn(), range = vi.fn();
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range };
const from = vi.fn(() => query);
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser }, from, rpc }) }));
vi.mock("@/lib/reports/api", () => ({ loadReportAccess: (...args: unknown[]) => access(...args) }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock("@/lib/assistant/action-approval-server", () => ({
  readAssistantExecutionSource: (request: Request) => request.headers.get("x-openplan-assistant-execution-source") ?? "manual",
}));
function request(body?: object, headers = {}) {
  return new NextRequest(`http://localhost/api/reports/${reportId}/deliveries`, {
    method: body ? "POST" : "GET", body: JSON.stringify(body), headers,
  });
}

describe("report delivery routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: userId } } });
    access.mockResolvedValue({ report: { id: reportId }, membership: { role: "member" } });
    rpc.mockResolvedValue({ data: "saved" });
  });

  it("refuses agent calls, a different person retrying, viewers and signed-out users before touching deliveries", async () => {
    const agent = { "x-openplan-assistant-execution-source": "planner_agent_quick_link" };
    const body = { ...entry, ...ids };
    expect((await GET(request(undefined, agent), context)).status).toBe(403);
    expect((await POST(request(body, agent), context)).status).toBe(403);
    expect((await POST(request(body, expectedUserHeader("another")), context)).status).toBe(403);
    access.mockResolvedValue({ report: { id: reportId }, membership: { role: "viewer" } });
    expect((await GET(request(), context)).status).toBe(404);
    expect((await POST(request(body), context)).status).toBe(404);
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await GET(request(), context)).status).toBe(401);
    expect((await POST(request(body), context)).status).toBe(401);
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reads one report through a short page, without request or actor details", async () => {
    range.mockResolvedValueOnce({ data: [{ id: "one" }], count: 2 }).mockResolvedValueOnce({ data: [{ id: "two" }], count: 2 });
    const response = await GET(request(), context);
    expect(await response.json()).toEqual({ userId, rows: [{ id: "one" }, { id: "two" }] });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(from).toHaveBeenCalledWith("report_deliveries");
    expect(query.select).toHaveBeenCalledWith("id, artifact_id, organization, day, note, corrects, withdrawn, reason, recorded_at", { count: "exact" });
    expect(query.eq).toHaveBeenCalledWith("report_id", reportId);
    expect(range.mock.calls[1][0]).toBe(1);
  });

  it("never treats missing schema, a null answer or a partial read as an empty history", async () => {
    range.mockResolvedValueOnce({ error: { message: 'relation "report_deliveries" does not exist' } })
      .mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: [{ id: "one" }], count: 2 })
      .mockResolvedValueOnce({ data: [], count: 2 });
    for (let i = 0; i < 3; i++) expect((await GET(request(), context)).status).toBe(503);
  });

  it("validates the change and sends only the entry and scoped identifiers", async () => {
    const corrects = crypto.randomUUID();
    for (const bad of [{ ...entry, recorded_by: userId }, { ...entry, corrects }, { ...entry, organization: "   " },
      { withdrawn: true, reason: "Oops" }, { withdrawn: true, corrects, reason: " " }]) {
      expect((await POST(request({ ...ids, ...bad }), context)).status).toBe(422);
    }
    expect(rpc).not.toHaveBeenCalled();
    for (const valid of [entry, { ...entry, corrects, reason: "Spelling" }, { withdrawn: true, corrects, reason: "Duplicate" }]) {
      expect((await POST(request({ ...ids, ...valid }), context)).status).toBe(200);
      expect(rpc).toHaveBeenLastCalledWith("record_report_delivery", {
        p_report: reportId, p_artifact: ids.artifactId, p_request: ids.requestId, p_entry: valid,
      });
    }
  });

  it.each([["PT404", 404], ["PT409", 409], ["22023", 422], ["23514", 422], ["other", 503]] as const)(
    "maps %s without exposing internal errors", async (code, status) => {
      rpc.mockResolvedValue({ error: { code, message: "Database answer" } });
      const result = await POST(request({ ...entry, ...ids }), context);
      expect(result.status).toBe(status);
      expect((await result.json()).error === "Database answer").toBe(status === 409 || status === 422);
    });
});
