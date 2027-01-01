import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/projects/[projectId]/records/[recordId]/steps/route";
import { expectedUserHeader } from "@/lib/http/expected-user";

const projectId = crypto.randomUUID();
const recordId = crypto.randomUUID();
const userId = crypto.randomUUID();
const workspaceId = crypto.randomUUID();
const seen = "2026-12-01T01:02:03.987654+00:00";
const context = { params: Promise.resolve({ projectId, recordId }) };
const url = `https://example.test/api/projects/${projectId}/records/${recordId}/steps`;
const save = { seen, requestId: crypto.randomUUID(), entry: { kind: "sent", day: "2026-12-01", reference: "A" } };
const post = (body: unknown = save, headers = {}) => POST(new NextRequest(url, { method: "POST", body: JSON.stringify(body), headers }), context);
const read = () => GET(new NextRequest(url), context);
const rpc = vi.fn();
const getUser = vi.fn();
const parent = vi.fn();
const range = vi.fn();
const select = vi.fn();
const eq = vi.fn();
let role = "member";

vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) }));
vi.mock("@/lib/assistant/action-approval-server", () => ({
  readAssistantExecutionSource: (req: NextRequest) => req.headers.get("x-openplan-assistant-execution-source") ?? "manual",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser }, rpc,
    from: (table: string) => {
      const chain = {
        select: (...args: unknown[]) => { select(table, ...args); return chain; },
        eq: (...args: unknown[]) => { eq(table, ...args); return chain; },
        order: () => chain, range,
        maybeSingle: () => table === "project_submittals" ? parent()
          : { data: table === "projects" ? { workspace_id: workspaceId } : { role }, error: null },
      };
      return chain;
    },
  }),
}));

describe("project submittal review route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role = "member";
    getUser.mockResolvedValue({ data: { user: { id: userId } } });
    parent.mockResolvedValue({ data: { id: recordId, updated_at: seen } });
    rpc.mockResolvedValue({ data: seen });
  });

  it("reads every page through the visible parent and asks for all displayed fields", async () => {
    range.mockResolvedValueOnce({ data: [{ step: 1 }], count: 2 }).mockResolvedValueOnce({ data: [{ step: 2 }], count: 2 });
    expect(await (await read()).json()).toEqual({ userId, seen, steps: [{ step: 1 }, { step: 2 }] });
    expect(select).toHaveBeenCalledWith("project_submittals", "id, updated_at");
    expect(select).toHaveBeenCalledWith("submittal_steps",
      "id, kind, step, cycle, from_cycle, from_submitted_at, day, agency, reference, return_reason, document_title, corrects, withdrawn, reason, recorded_at", { count: "exact" });
    expect(eq).toHaveBeenCalledWith("project_submittals", "project_id", projectId);
    expect(eq).toHaveBeenCalledWith("project_submittals", "id", recordId);
    expect(eq).toHaveBeenCalledWith("submittal_steps", "submittal_id", recordId);
    expect(range.mock.calls[1][0]).toBe(1);
  });

  it("distinguishes a missing table or answer from an empty history", async () => {
    range.mockResolvedValueOnce({ data: null, error: { code: "42P01", message: 'relation "public.submittal_steps" does not exist' } })
      .mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], count: 0 });
    const missing = await read();
    expect(missing.status).toBe(503);
    expect(await missing.json()).toEqual({ notInstalled: true, error: expect.stringContaining("database update") });
    const failed = await read();
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "Review history could not be loaded. Try again." });
    expect(await (await read()).json()).toMatchObject({ steps: [] });
    parent.mockResolvedValueOnce({ data: null });
    expect((await read()).status).toBe(404);
    expect(range).toHaveBeenCalledTimes(3);
  });

  it("passes the precise version and request through the signed-in client", async () => {
    expect((await post()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("record_submittal_step", {
      p_project: projectId, p_submittal: recordId, p_request: save.requestId, p_seen: seen, p_entry: save.entry,
    });
  });

  it("rejects an agent, another browser account, missing login and viewers before the write", async () => {
    expect((await post(save, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" })).status).toBe(403);
    expect((await post(save, expectedUserHeader(crypto.randomUUID()))).status).toBe(409);
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await post()).status).toBe(401);
    role = "viewer";
    expect((await post()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([{ withdrawn: true }, { corrects: crypto.randomUUID() }, { kind: "returned" }, { day: "2025-02-30" }, { actor: userId }])(
    "rejects invalid or incomplete entries %j", async change => {
      expect((await post({ ...save, entry: { ...save.entry, ...change } })).status).toBe(422);
      expect(rpc).not.toHaveBeenCalled();
    });

  it.each([["PT404", 404], ["PT409", 409], ["22023", 422], ["23514", 422], ["XX000", 503]] as const)(
    "maps %s to %i", async (code, status) => {
      rpc.mockResolvedValueOnce({ error: { code, message: "Reason" } });
      const response = await post();
      expect(response.status).toBe(status);
      if (status === 409 || status === 422) expect(await response.json()).toEqual({ error: "Reason" });
    });
});
