import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/programs/[programId]/schedule/route";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";

const programId = crypto.randomUUID(), userId = crypto.randomUUID();
const context = { params: Promise.resolve({ programId }) };
const content = { years: [{ label: "One", start: "2026-01-01", end: "2026-12-31" }], lines: [], limits: [] };
const workspaceId = crypto.randomUUID();
const body = { workspaceId, requestId: crypto.randomUUID(), expected: 1, entry: { kind: "draft", content } };
const rpc = vi.fn(), getUser = vi.fn(), access = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser }, rpc }) }));
vi.mock("@/lib/programs/api", () => ({ loadProgramAccess: (...args: unknown[]) => access(...args) }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));
vi.mock("@/lib/assistant/action-approval-server", () => ({
  readAssistantExecutionSource: (request: Request) => request.headers.get("x-openplan-assistant-execution-source") ?? "manual",
}));
const request = (data?: object, headers = {}, query = `?workspaceId=${workspaceId}`) => new NextRequest(`http://localhost/api/programs/${programId}/schedule${query}`,
  { method: data ? "POST" : "GET", body: JSON.stringify(data), headers });

describe("program schedule route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: userId } } });
    access.mockResolvedValue({ allowed: true, program: { title: "Example", workspace_id: workspaceId }, membership: { role: "member" } });
    rpc.mockResolvedValue({ data: 2 });
  });

  it("checks execution source, session, membership and finance authority before writing", async () => {
    expect((await POST(request(body, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" }), context)).status).toBe(403);
    expect((await POST(request(body, expectedUserHeader("different")), context)).status).toBe(403);
    expect((await POST(request({ ...body, entry: { kind: "correction", decisionDay: "2025-01-01", decisionReference: "Minutes", decisionBody: "Council", reason: "Mistake", content } }), context)).status).toBe(404);
    access.mockResolvedValue({ allowed: false, program: {}, membership: { role: "viewer" } });
    expect((await POST(request(body), context)).status).toBe(404);
    expect(access).toHaveBeenCalledWith(expect.anything(), programId, userId, "programs.write");
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await POST(request(body), context)).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reads a legacy program UUID and refuses malformed paths before querying", async () => {
    const legacy = "00000000-0000-0000-0000-000000000001";
    const read = (id: string) => GET(request(), { params: Promise.resolve({ programId: id }) });
    expect((await read("new")).status).toBe(404);
    expect(access).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: { latest: 0, current: null, selected: null } });
    expect((await read(legacy)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("read_program_schedule", { p_program: legacy, p_workspace: workspaceId, p_revision: null });
  });

  it("accepts a legacy workspace UUID only for the stored identifier", async () => {
    const legacy = "00000000-0000-0000-0000-000000000002";
    access.mockResolvedValue({ allowed: true, program: { workspace_id: legacy }, membership: { role: "member" } });
    expect((await POST(request({ ...body, workspaceId: "bad" }), context)).status).toBe(422);
    expect((await POST(request({ ...body, workspaceId: legacy, requestId: legacy }), context)).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
    expect((await POST(request({ ...body, workspaceId: legacy }), context)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("save_program_schedule", expect.objectContaining({ p_workspace: legacy, p_request: body.requestId }));
  });

  it("rejects unbound and moved program requests before reading or saving an opening", async () => {
    const moved = crypto.randomUUID();
    access.mockResolvedValue({ allowed: true, program: { title: "Moved", workspace_id: moved }, membership: { role: "admin" } });
    expect((await GET(request(), context)).status).toBe(404);
    expect((await GET(request(undefined, {}, ""), context)).status).toBe(404);
    const opening = { ...body, expected: 0, entry: { kind: "opening", content, sourceNote: "Source",
      decisionBody: "Board", decisionDay: "2025-01-01", decisionReference: "Minutes" } };
    expect((await POST(request(opening), context)).status).toBe(404);
    expect((await POST(request({ ...opening, workspaceId: undefined }), context)).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses unsupported JSON text before the RPC and accepts a repaired entry", async () => {
    const line = { project: "Park", fund: "City", phase: "Final design", year: "One", amount: "1" };
    for (const change of [{ project: "Pa\0rk" }, { fund: "A\0B" }, { phase: "A\fB" },
      { project: "A\ud800" }, { year: "\u00a0One" }, { year: "A".repeat(201) }, { project: "🌲".repeat(501) }]) {
      const entry = { ...body.entry, content: { ...content, lines: [{ ...line, ...change }] } };
      const response = await POST(request({ ...body, entry }), context);
      expect(response.status).toBe(422);
      expect((await response.json()).field).toBe("content.lines.0." + Object.keys(change)[0]);
    }
    expect((await POST(request({ ...body, entry: { ...body.entry, sourceNote: "Exhibit\0A" } }), context)).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
    const repaired = { ...line, project: "🌲".repeat(500), projectId: "00000000-0000-0000-0000-000000000001" };
    const entry = { ...body.entry, content: { ...content, lines: [repaired] } };
    expect((await POST(request({ ...body, entry }), context)).status).toBe(200);
  });

  it("sends the signed-in save without an actor or client-supplied adoption content", async () => {
    for (const change of [{ actor: userId }, { entry: { ...body.entry, kind: "adopted" } },
      { entry: { ...body.entry, content: { ...content, limits: [{ fund: "A", year: "One", amount: 4 }] } } }]) {
      expect((await POST(request({ ...body, ...change }), context)).status).toBe(422);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(await (await POST(request(body), context)).json()).toEqual({ revision: 2 });
    expect(rpc).toHaveBeenCalledWith("save_program_schedule", { p_program: programId, p_workspace: workspaceId, p_expected: 1, p_request: body.requestId, p_entry: body.entry });
  });

  it.each([["PT404",404],["PT409",409],["22023",422],["23514",422],["other",503]] as const)("maps %s without leaking internal errors", async (code, status) => {
    rpc.mockResolvedValue({ error: { code, message: "Check this entry" } });
    const response = await POST(request(body), context);
    expect(response.status).toBe(status);
    expect((await response.json()).error === "Check this entry").toBe([409,422].includes(status));
  });

  it("releases a retry for project repair only after a definitive link refusal", async () => {
    const projectId = crypto.randomUUID();
    const line = { project: "Park", projectId, fund: "City", phase: "Design", year: "One", amount: "1" };
    const command = { ...body, entry: { ...body.entry, content: { ...content, lines: [line] } } };
    rpc.mockResolvedValue({ error: { code: "PT404", message: "Project not found" } });
    access.mockResolvedValueOnce({ allowed: false, program: null, membership: null });
    expect((await POST(request(command), context)).status).toBe(404);
    expect((await POST(request({ ...command, workspaceId: crypto.randomUUID() }), context)).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ error: { code: "PT404", message: "Record not found" } });
    expect((await POST(request(command), context)).status).toBe(404);

    const key = "schedule-link-" + command.requestId;
    localStorage.setItem(key, JSON.stringify(command));
    const send = vi.fn((_url: string, init: RequestInit) => POST(request(JSON.parse(String(init.body)), init.headers), context));
    vi.stubGlobal("fetch", send);
    try {
      const result = await sendRecoverableSave("/schedule", key, command, command, userId);
      expect((await send.mock.results[0].value).status).toBe(422);
      expect(result).toMatchObject({ outcome: "refused", body: { error: expect.stringContaining("Keep name only") } });
      expect(JSON.stringify(result)).not.toContain(projectId);
      expect(localStorage.getItem(key)).toBeNull();
      expect(rpc).toHaveBeenLastCalledWith("save_program_schedule", {
        p_program: programId, p_workspace: workspaceId, p_expected: command.expected, p_request: command.requestId, p_entry: command.entry,
      });
    } finally {
      localStorage.removeItem(key);
      vi.unstubAllGlobals();
    }
  });

  it("distinguishes an empty schedule from a failed read and fetches an older comparison only on request", async () => {
    for (const failure of [{ data: null }, { data: { latest: 1, current: null, selected: null } },
      { error: { message: "relation does not exist" } }]) {
      rpc.mockResolvedValueOnce(failure);
      expect((await GET(request(), context)).status).toBe(503);
    }
    rpc.mockResolvedValue({ data: { latest: 0, current: null, selected: null } });
    const response = await GET(request(), context);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect((await response.json()).latest).toBe(0);
    expect(rpc).toHaveBeenLastCalledWith("read_program_schedule", { p_program: programId, p_workspace: workspaceId, p_revision: null });
    expect((await GET(request(undefined, {}, `?workspaceId=${workspaceId}&revision=3`), context)).status).toBe(404);
    expect(rpc).toHaveBeenLastCalledWith("read_program_schedule", { p_program: programId, p_workspace: workspaceId, p_revision: 3 });
  });
});
