import { NextRequest } from "next/server";
import { createElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/reports/[reportId]/deliveries/route";
import { DeliveryHistory, FileDeliveries } from "@/components/reports/report-deliveries";
import { expectedUserHeader } from "@/lib/http/expected-user";

const reportId = crypto.randomUUID(), userId = crypto.randomUUID();
const context = { params: Promise.resolve({ reportId }) };
const entry = { organization: "Transit Board", day: "2026-02-01", note: "Office copy" };
const workspaceId = crypto.randomUUID();
const fileIdentity = { kind: "pdf", generatedAt: "2025-01-01T00:00:00+00:00", digest: "a".repeat(64) };
const ids = { workspaceId, fileIdentity, requestId: crypto.randomUUID(), artifactId: crypto.randomUUID() };
const getUser = vi.fn(), rpc = vi.fn(), access = vi.fn(), range = vi.fn();
const query = { maybeSingle: vi.fn(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range };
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
    range.mockReset();
    getUser.mockResolvedValue({ data: { user: { id: userId } } });
    access.mockResolvedValue({ report: { id: reportId, workspace_id: workspaceId }, membership: { role: "member" } });
    rpc.mockResolvedValue({ data: "saved" });
  });

  it("refuses agent calls, a different person retrying, viewers and signed-out users before touching deliveries", async () => {
    const agent = { "x-openplan-assistant-execution-source": "planner_agent_quick_link" };
    const body = { ...entry, ...ids };
    expect((await GET(request(undefined, agent), context)).status).toBe(403);
    expect((await POST(request(body, agent), context)).status).toBe(403);
    expect((await POST(request(body, expectedUserHeader("another")), context)).status).toBe(403);
    access.mockResolvedValue({ report: { id: reportId, workspace_id: workspaceId }, membership: { role: "viewer" } });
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
    expect(await response.json()).toEqual({ userId, workspaceId, rows: [{ id: "one" }, { id: "two" }] });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(from).toHaveBeenCalledWith("report_deliveries");
    expect(query.select).toHaveBeenCalledWith("id, artifact_id, file_identity, organization, day, note, corrects, withdrawn, reason, recorded_at", { count: "exact" });
    expect(query.eq).toHaveBeenCalledWith("report_id", reportId);
    expect(query.eq).toHaveBeenCalledWith("workspace_id", workspaceId);
    expect(range.mock.calls[1][0]).toBe(1);
  });

  it("keeps a correction through a failed history page only for the same editor", async () => {
    const file = { id: ids.artifactId, artifact_kind: fileIdentity.kind, generated_at: fileIdentity.generatedAt, deliveryDigest: fileIdentity.digest };
    const props = { reportId, calendar: null, children: createElement(FileDeliveries, { artifactId: file.id }) };
    const history = () => createElement(DeliveryHistory, { ...props, files: [file] });
    const data = [{ ...entry, id: crypto.randomUUID(), artifact_id: file.id, file_identity: fileIdentity }];
    range.mockResolvedValueOnce({ data, count: 1 }).mockImplementation((start: number) =>
      start === 0 ? { data, count: 2 } : { error: { message: "Second page unavailable" } });
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      GET(new NextRequest(new URL(url, "http://localhost"), { headers: init.headers }), context));
    const page = render(history());
    fireEvent.click(await screen.findByText("Correct"));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Private correction" } });
    page.rerender(history());
    await screen.findByText("Retry history");
    expect(screen.getByLabelText("Reason")).toHaveValue("Private correction");
    expect(screen.getByText("Save record")).toBeDisabled();

    getUser.mockResolvedValue({ data: { user: { id: crypto.randomUUID() } } });
    fireEvent.click(screen.getByText("Retry history"));
    await screen.findByText("Retry history");
    expect(screen.queryByLabelText("Reason")).toBeNull();
    expect(range).toHaveBeenCalledTimes(3);
    range.mockResolvedValueOnce({ data, count: 1 });
    fireEvent.click(screen.getByText("Retry history"));
    await screen.findByText("Correct");
    expect(screen.queryByLabelText("Reason")).toBeNull();
  });

  it("reads only the chosen file identity under its report and refuses a missing answer", async () => {
    const url = `${request().url}?artifactId=${ids.artifactId}`;
    query.maybeSingle.mockResolvedValueOnce({ data: { report_delivery_identity: fileIdentity } })
      .mockResolvedValueOnce({ data: null });
    const response = await GET(new NextRequest(url), context);
    expect(await response.json()).toEqual({ workspaceId, fileIdentity });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(from).toHaveBeenCalledWith("report_artifacts");
    expect(query.select).toHaveBeenCalledWith("report_delivery_identity");
    expect(query.eq.mock.calls).toEqual([["report_id", reportId], ["id", ids.artifactId]]);
    expect((await GET(new NextRequest(url), context)).status).toBe(503);
  });

  it("never treats missing schema, a null answer or a partial read as an empty history", async () => {
    range.mockResolvedValueOnce({ error: { message: 'relation "report_deliveries" does not exist' } })
      .mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: [{ id: "one" }], count: 2 })
      .mockResolvedValueOnce({ data: [], count: 2 });
    for (let i = 0; i < 3; i++) expect((await GET(request(), context)).status).toBe(503);
  });

  it("refuses a request from the previous workspace even for an editor of both", async () => {
    expect((await POST(request({ ...ids, ...entry, workspaceId: crypto.randomUUID() }), context)).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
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
        p_report: reportId, p_artifact: ids.artifactId, p_request: ids.requestId, p_entry: { workspaceId, fileIdentity, ...valid },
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
