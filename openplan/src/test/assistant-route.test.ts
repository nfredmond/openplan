import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadAssistantContextMock = vi.fn();
const resolveAssistantWorkflowIdMock = vi.fn();
const buildAssistantResponseMock = vi.fn();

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

vi.mock("@/lib/assistant/catalog", async () => {
  const actual = await vi.importActual<typeof import("@/lib/assistant/catalog")>("@/lib/assistant/catalog");
  return {
    ...actual,
    resolveAssistantWorkflowId: (...args: unknown[]) => resolveAssistantWorkflowIdMock(...args),
  };
});

vi.mock("@/lib/assistant/respond", async () => {
  const actual = await vi.importActual<typeof import("@/lib/assistant/respond")>("@/lib/assistant/respond");
  return {
    ...actual,
    buildAssistantResponse: (...args: unknown[]) => buildAssistantResponseMock(...args),
  };
});

import { POST as postAssistant } from "@/app/api/assistant/route";
import { ASSISTANT_TARGET_KINDS } from "@/lib/assistant/catalog";

function jsonRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/assistant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("/api/assistant", () => {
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

    resolveAssistantWorkflowIdMock.mockReturnValue("workspace-overview");
    buildAssistantResponseMock.mockReturnValue({
      title: "Workspace overview",
      summary: "Run release review on current RTP packets.",
      findings: ["One current RTP packet still needs funding-backed release review."],
      nextSteps: ["Open the release review queue."],
      evidence: [],
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
    });
  });

  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });

    const response = await postAssistant(jsonRequest({ kind: "workspace" }));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "Unauthorized" });
  });

  it("returns 400 for invalid assistant requests", async () => {
    const response = await postAssistant(jsonRequest({ kind: "not-real" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Invalid assistant request" });
  });

  it.each(ASSISTANT_TARGET_KINDS)("answers a question asked from a %s page", async (kind) => {
    const response = await postAssistant(
      jsonRequest({ kind, workspaceId: WORKSPACE_ID, question: "What needs attention?" })
    );

    expect(response.status).toBe(200);
    expect(loadAssistantContextMock).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      expect.objectContaining({ kind, workspaceId: WORKSPACE_ID })
    );
  });

  it("says a typed question got a summary, and says nothing of the kind for a suggestion", async () => {
    const typed = await postAssistant(jsonRequest({ kind: "workspace", question: "Which stakeholders should we call?" }));
    expect((await typed.json()).response.note).toBe(
      "OpenPlan needs an AI key to answer that question. This is the closest built-in summary."
    );

    buildAssistantResponseMock.mockReturnValue({ title: "Workspace overview", summary: "", findings: [], nextSteps: [], evidence: [] });
    const suggested = await postAssistant(
      jsonRequest({ kind: "workspace", workflowId: "workspace-overview", question: "What needs doing next in this workspace?" })
    );
    expect((await suggested.json()).response).not.toHaveProperty("note");
  });

  it.each([
    ["grants", "Which grant deadline is next?", "grants-decision-queue", true],
    ["grants", "Which grant deadline is next in June?", "grants-decision-queue", false],
    ["report", "What is this report based on?", "report-audit", true],
    ["report", "Is this report ready to share?", "report-release", true],
    ["report", "Who should I share this report with?", "report-release", false],
    ["rtp_packet_report", "What is this report based on?", "rtp-packet-audit", true],
    ["rtp_packet_report", "Is this report ready to share?", "rtp-packet-release", true],
    ["rtp_packet_report", "Who should I share this report with?", "rtp-packet-release", false],
    ["rtp_cycle", "Is this report ready to share?", "rtp-packet-release", false],
    ["run", "What does this run show?", "run-brief", true],
  ] as const)("distinguishes a built-in answer from a nearby summary for %s: %s", async (kind, question, id, answered) => {
    resolveAssistantWorkflowIdMock.mockReturnValue(id);
    loadAssistantContextMock.mockResolvedValueOnce({ kind, workspace: { id: WORKSPACE_ID } });
    const result = await postAssistant(jsonRequest({ kind, question }));
    expect(buildAssistantResponseMock).toHaveBeenCalledWith(expect.anything(), id, null);
    const { response } = await result.json();
    if (answered) expect(response.note).toBeUndefined();
    else expect(response.note).toContain("AI key");
  });

  it("rejects oversized assistant requests before auth lookup", async () => {
    const response = await postAssistant(
      jsonRequest({
        kind: "workspace",
        localConsoleState: {
          oversized: "x".repeat(65 * 1024),
        },
      })
    );

    expect(response.status).toBe(413);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "request_body_too_large",
      expect.objectContaining({
        maxBytes: 64 * 1024,
      })
    );
  });

  it("returns 404 when no assistant context is found", async () => {
    loadAssistantContextMock.mockResolvedValueOnce(null);

    const response = await postAssistant(
      jsonRequest({
        kind: "report",
        id: REPORT_ID,
        workspaceId: WORKSPACE_ID,
      })
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Assistant context not found" });
  });

  it("returns an assistant response for a valid request", async () => {
    const response = await postAssistant(
      jsonRequest({
        kind: "report",
        id: REPORT_ID,
        workspaceId: WORKSPACE_ID,
        workflowId: "report-release-review",
        question: "What should move next?",
        localConsoleState: null,
      })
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
    expect(resolveAssistantWorkflowIdMock).toHaveBeenCalledWith(
      "workspace",
      "report-release-review",
      "What should move next?"
    );
    expect(buildAssistantResponseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "workspace",
        workspace: expect.objectContaining({ id: WORKSPACE_ID }),
      }),
      "workspace-overview",
      null
    );
    expect(await response.json()).toMatchObject({
      contextKind: "workspace",
      response: expect.objectContaining({
        title: "Workspace overview",
      }),
    });
  });

  /** One member-scoped head count per table. A table with no entry cannot be read. */
  function countingClient(rows: Record<string, number | null>) {
    const calls: Array<{ table: string; select: unknown[]; filter: unknown[] }> = [];
    const from = vi.fn((table: string) => ({
      select: (...select: unknown[]) => ({
        eq: async (...filter: unknown[]) => {
          calls.push({ table, select, filter });
          const count = rows[table] ?? null;
          return { count, error: count === null ? { message: "private" } : null };
        },
      }),
    }));
    createClientMock.mockResolvedValueOnce({ auth: { getUser: authGetUserMock }, from });
    return calls;
  }

  it.each([
    ["How many projects does this workspace have?", { projects: 13752 }, ["projects"], "Projects", "This workspace has 13,752 projects."],
    ["How many grants?", { funding_opportunities: 4, funding_awards: 1 }, ["funding_opportunities", "funding_awards"], "Grants",
      "This workspace has 4 funding opportunities and 1 funding award."],
    ["How many reports do we have?", { reports: 1 }, ["reports"], "Reports", "This workspace has 1 report."],
    ["How many programs are there?", { programs: 2 }, ["programs"], "Programming cycles", "This workspace has 2 programming cycles."],
    ["How many campaigns?", {}, ["engagement_campaigns"], "Engagement campaigns",
      "OpenPlan could not count the engagement campaigns. Try again in a few minutes."],
    // A planner's "plans" and "runs" each span several modules. Every kind is counted and named.
    ["How many plans does this workspace have?", { plans: 3, land_use_plans: 1, rtp_cycles: 5 }, ["plans", "land_use_plans", "rtp_cycles"], "Plans",
      "This workspace has 3 records in Plans, 1 land use plan and 5 regional plans."],
    ["How many plans are there?", { plans: 0, land_use_plans: 2, rtp_cycles: 0 }, ["plans", "land_use_plans", "rtp_cycles"], "Plans",
      "This workspace has 0 records in Plans, 2 land use plans and 0 regional plans."],
    ["How many runs are in this workspace?", { runs: 6, model_runs: 4 }, ["runs", "model_runs"], "Runs",
      "This workspace has 6 corridor analysis runs and 4 model runs."],
    ["How many runs?", { runs: 1 }, ["runs", "model_runs"], "Runs",
      "This workspace has 1 corridor analysis run. OpenPlan could not count the model runs. Try again in a few minutes."],
  ])("counts only authorized workspace records for %s", async (question, rows, tables, title, summary) => {
    const calls = countingClient(rows);
    const res = await postAssistant(jsonRequest({ kind: "workspace", workspaceId: REPORT_ID, question }));
    const body = await res.json();
    expect(calls.map((call) => call.table)).toEqual(tables);
    // Every count is the member's own read of the workspace the context resolved,
    // never the workspace id a request named.
    for (const call of calls) {
      expect(call.select).toEqual(["*", { count: "exact", head: true }]);
      expect(call.filter).toEqual(["workspace_id", WORKSPACE_ID]);
    }
    expect(body.response.title).toBe(title);
    expect(body.response.summary).toBe(summary);
    expect(body.response.summary).not.toContain("private");
    expect(body.response.note).toBeUndefined();
  });

  it("does not answer a filtered question with the workspace total", async () => {
    const response = await postAssistant(jsonRequest({ kind: "workspace", question: "How many active projects?" }));
    expect((await response.json()).response.title).toBe("Workspace overview");
  });

  it("returns 500 when assistant response building throws", async () => {
    buildAssistantResponseMock.mockImplementationOnce(() => {
      throw new Error("response build failed");
    });

    const response = await postAssistant(jsonRequest({ kind: "workspace" }));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "Unexpected error while building assistant response",
    });
  });
});
