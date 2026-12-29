import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/funding-awards/[awardId]/contributions/route";
import { expectedUserHeader } from "@/lib/http/expected-user";

const userId = crypto.randomUUID(), awardId = crypto.randomUUID(), requestId = crypto.randomUUID();
const context = { params: Promise.resolve({ awardId }) };
const version = { projectId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), expectedCount: 1, expectedUpdatedAt: "2026-01-01T01:00:00.000037+00:00" };
const entry = { ...version, contributor: "Road fund", status: "proposed", form: "cash", amount: "100.01" };
const getUser = vi.fn(), rpc = vi.fn(), access = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser }, rpc }) }));
vi.mock("@/lib/programs/api", () => ({ loadProjectAccess: (...args: unknown[]) => access(...args) }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock("@/lib/assistant/action-approval-server", () => ({
  readAssistantExecutionSource: (request: Request) => request.headers.get("x-openplan-assistant-execution-source") ?? "manual",
}));
const post = (body: object = entry, headers = {}) => POST(new NextRequest(`http://localhost/api/funding-awards/${awardId}/contributions`, {
  method: "POST", headers, body: JSON.stringify({ requestId, ...body }),
}), context);
const permission = (role: string) => ({ allowed: true, membership: { role }, project: { workspace_id: version.workspaceId } });

describe("recording award contributions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: userId } } });
    access.mockResolvedValue(permission("admin"));
    rpc.mockResolvedValue({ data: "saved" });
  });
  it("passes the signed-in client exact money and the original microseconds", async () => {
    expect((await post()).status).toBe(200);
    expect(access).toHaveBeenCalledWith(expect.objectContaining({ rpc }), version.projectId, userId, "programs.write");
    expect(rpc).toHaveBeenCalledWith("record_award_contribution", { p_award: awardId, p_request: requestId, p_entry: entry });
    const withdrawal = { ...version, corrects: crypto.randomUUID(), reason: "Cancelled", withdrawn: true };
    expect((await post(withdrawal)).status).toBe(200);
    expect(rpc.mock.calls[1][1].p_entry).toEqual(withdrawal);
  });
  it("refuses agent execution, switched accounts, wrong workspace, members and viewers", async () => {
    const malformed = new NextRequest("http://localhost/api/funding-awards/bad/contributions", { method: "POST" });
    expect((await POST(malformed, { params: Promise.resolve({ awardId: "bad" }) })).status).toBe(404);
    expect((await post(entry, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" })).status).toBe(403);
    expect((await post(entry, expectedUserHeader("another"))).status).toBe(403);
    expect((await post({ ...entry, workspaceId: crypto.randomUUID() })).status).toBe(404);
    for (const role of ["viewer", "member"]) {
      access.mockResolvedValue(permission(role));
      expect((await post()).status).toBe(404);
    }
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await post()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects a missing target or reason, forged actor and numeric or sub-cent amounts", async () => {
    for (const body of [{ ...version, withdrawn: true, reason: "Cancelled" }, { ...entry, corrects: crypto.randomUUID() },
      { ...entry, actor: userId }, { ...entry, amount: 12 }, { ...entry, amount: "0.001" }]) {
      expect((await post(body)).status).toBe(422);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([["PT404", 404], ["PT409", 409], ["22023", 422], ["23514", 422], ["PGRST202", 503]] as const)(
    "maps %s without exposing private errors", async (code, status) => {
      rpc.mockResolvedValue({ error: { code, message: "Database message" } });
      const result = await post();
      expect(result.status).toBe(status);
      expect((await result.json()).error === "Database message").toBe(status === 422 || status === 409);
    });
});
