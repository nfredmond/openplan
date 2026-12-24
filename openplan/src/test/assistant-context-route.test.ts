import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadAssistantContextMock = vi.fn();
const buildAssistantPreviewMock = vi.fn();
const loadWorkspaceKeysMock = vi.fn();

const USER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const REPORT_ID = "33333333-3333-4333-8333-333333333333";

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/assistant/context", async () => {
  const actual = await vi.importActual<typeof import("@/lib/assistant/context")>("@/lib/assistant/context");
  return {
    ...actual,
    loadAssistantContext: (...args: unknown[]) => loadAssistantContextMock(...args),
  };
});

vi.mock("@/lib/assistant/respond", async () => {
  const actual = await vi.importActual<typeof import("@/lib/assistant/respond")>("@/lib/assistant/respond");
  return {
    ...actual,
    buildAssistantPreview: (...args: unknown[]) => buildAssistantPreviewMock(...args),
  };
});

// The real key context and the real access check run. Only the one read at
// the edge are stood in: the read of the workspace's saved keys.
vi.mock("@/lib/integrations/workspace-keys", async () => {
  const { runWithWorkspaceIntegrationKeys } = await vi.importActual<typeof import("@/lib/integrations/context")>("@/lib/integrations/context");
  return {
    withWorkspaceIntegrationContext: async <T,>(workspaceId: string, fn: () => Promise<T>) =>
      runWithWorkspaceIntegrationKeys(workspaceId, await loadWorkspaceKeysMock(workspaceId), fn),
  };
});

import { GET as getAssistantContext } from "@/app/api/assistant/context/route";

function request(url: string) {
  return new NextRequest(url);
}

describe("/api/assistant/context", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: USER_ID,
        },
      },
    });

    loadAssistantContextMock.mockResolvedValue({
      kind: "workspace",
      workspace: {
        id: WORKSPACE_ID,
      },
    });

    buildAssistantPreviewMock.mockReturnValue({
      title: "Nevada County workspace",
      summary: "Run release review on current RTP packets.",
      prompts: ["What needs attention?"],
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
    });
    loadWorkspaceKeysMock.mockResolvedValue(new Map());
    vi.stubEnv("ANTHROPIC_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("chatAvailable", () => {
    const workspaceUrl = `http://localhost/api/assistant/context?kind=workspace&workspaceId=${WORKSPACE_ID}`;
    const SECRET = "sk-ant-synthetic-never-in-a-response";

    it("is false when neither the workspace nor the deployment has a key", async () => {
      const response = await getAssistantContext(request(workspaceUrl));
      expect(response.status).toBe(200);
      expect((await response.json()).chatAvailable).toBe(false);
      expect(loadWorkspaceKeysMock).toHaveBeenCalledWith(WORKSPACE_ID);
    });

    it("is true for the workspace's own key, read for the workspace the context resolved to", async () => {
      loadAssistantContextMock.mockResolvedValueOnce({ kind: "workspace", workspace: { id: "44444444-4444-4444-8444-444444444444" } });
      loadWorkspaceKeysMock.mockImplementation(async (workspaceId: string) =>
        workspaceId === "44444444-4444-4444-8444-444444444444" ? new Map([["anthropic", SECRET]]) : new Map());
      const response = await getAssistantContext(request(workspaceUrl));
      const text = await response.text();
      expect(JSON.parse(text).chatAvailable).toBe(true);
      expect(text, "only a yes or no leaves the server").not.toContain(SECRET);
    });

    it("is true for a key the deployment shares", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
      const response = await getAssistantContext(request(workspaceUrl));
      const text = await response.text();
      expect(JSON.parse(text).chatAvailable).toBe(true);
      expect(text).not.toContain(SECRET);
    });

    it("answers from the deployment alone when the context has no workspace", async () => {
      loadAssistantContextMock.mockResolvedValue({ kind: "workspace", workspace: { id: null } });
      expect((await (await getAssistantContext(request(workspaceUrl))).json()).chatAvailable).toBe(false);
      vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
      expect((await (await getAssistantContext(request(workspaceUrl))).json()).chatAvailable).toBe(true);
      expect(loadWorkspaceKeysMock, "no workspace, so no saved keys to read").not.toHaveBeenCalled();
    });
  });

  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });

    const response = await getAssistantContext(request("http://localhost/api/assistant/context?kind=workspace"));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "Unauthorized" });
  });

  it("returns 400 for invalid assistant context queries", async () => {
    const response = await getAssistantContext(request("http://localhost/api/assistant/context?kind=not-real"));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Invalid assistant context query" });
  });

  it("returns 404 when no assistant context is found", async () => {
    loadAssistantContextMock.mockResolvedValueOnce(null);

    const response = await getAssistantContext(
      request(`http://localhost/api/assistant/context?kind=report&id=${REPORT_ID}&workspaceId=${WORKSPACE_ID}`)
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Assistant context not found" });
  });

  it("returns preview data for a valid assistant context", async () => {
    const response = await getAssistantContext(
      request(`http://localhost/api/assistant/context?kind=report&id=${REPORT_ID}&workspaceId=${WORKSPACE_ID}`)
    );

    expect(response.status).toBe(200);
    expect(loadAssistantContextMock).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      expect.objectContaining({
        kind: "report",
        id: REPORT_ID,
        workspaceId: WORKSPACE_ID,
        runId: null,
        baselineRunId: null,
      })
    );
    expect(buildAssistantPreviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "workspace",
        workspace: expect.objectContaining({ id: WORKSPACE_ID }),
      })
    );
    expect(await response.json()).toMatchObject({
      contextKind: "workspace",
      preview: expect.objectContaining({
        title: "Nevada County workspace",
      }),
    });
  });

  it("returns 500 when assistant context loading throws", async () => {
    loadAssistantContextMock.mockRejectedValueOnce(new Error("context load failed"));

    const response = await getAssistantContext(request("http://localhost/api/assistant/context?kind=workspace"));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "Unexpected error while loading assistant context",
    });
  });
});
