import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const { createClientMock, updateSessionMock } = vi.hoisted(() => ({ createClientMock: vi.fn(), updateSessionMock: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock, createServiceRoleClient: createClientMock }));
vi.mock("@/lib/supabase/middleware", () => ({ updateSession: updateSessionMock }));

import { AGENT_WRITE_ROUTES, refuseUnregisteredAgentWrite } from "@/lib/assistant/agent-write-routes";
import { ACTION_METADATA } from "@/lib/runtime/action-metadata";
import { ACTION_REGISTRY } from "@/lib/runtime/action-registry";
import type { AssistantQuickLinkExecuteAction } from "@/lib/assistant/catalog";
import { proxy } from "@/proxy";
import { POST as createAward } from "@/app/api/funding-awards/route";
import { POST as closeAward } from "@/app/api/funding-awards/[awardId]/closeout/route";
import { PATCH as editRecord } from "@/app/api/projects/[projectId]/records/[recordId]/route";
import { POST as replaceMeasureLink } from "@/app/api/measures/[measureId]/share-token/route";
import { POST as replacePlanLink } from "@/app/api/rtp-cycles/[rtpCycleId]/share-token/route";
import { POST as replaceCampaignLink } from "@/app/api/engagement/campaigns/[campaignId]/share-token/route";
import { resolveActionApiPaths, resolveRouteFile } from "./helpers/action-route-resolution";

const ID = "33333333-3333-4333-8333-333333333333";
const AGENT = { "x-openplan-assistant-execution-source": "planner_agent_quick_link" };
const request = (method: string, path: string, headers: Record<string, string> = AGENT) =>
  new NextRequest(`http://localhost${path}`, { method, headers });

beforeEach(() => {
  vi.clearAllMocks();
  updateSessionMock.mockResolvedValue({ response: NextResponse.next(), user: null });
});

describe("the proxy's list of agent write endpoints", () => {
  it("is exactly what the action registry calls", () => {
    const kinds = Object.keys(ACTION_METADATA) as AssistantQuickLinkExecuteAction["kind"][];
    const registered = kinds.flatMap((kind) =>
      resolveActionApiPaths(kind).map((path) => {
        const method = /patchJson/.test(ACTION_REGISTRY[kind].effect.toString()) ? "PATCH" : "POST";
        expect(readFileSync(resolveRouteFile(path)!, "utf8")).toMatch(new RegExp(`export async function ${method}\\b`));
        return `${method} ${path}`;
      })
    );
    expect([...AGENT_WRITE_ROUTES].sort()).toEqual([...new Set(registered)].sort());
  });

  it("lets each one through, and refuses its neighbours", () => {
    for (const route of AGENT_WRITE_ROUTES) {
      const [method, path] = route.replaceAll("*", ID).split(" ");
      expect(refuseUnregisteredAgentWrite(request(method, path)), route).toBeNull();
      expect(refuseUnregisteredAgentWrite(request("DELETE", path))?.status, `DELETE ${path}`).toBe(403);
      expect(refuseUnregisteredAgentWrite(request(method, `${path}/more`))?.status, `${path}/more`).toBe(403);
    }
  });

  it("leaves people's writes and every read alone", () => {
    expect(refuseUnregisteredAgentWrite(request("DELETE", `/api/measures/${ID}`, {}))).toBeNull();
    expect(refuseUnregisteredAgentWrite(request("GET", "/api/funding-awards"))).toBeNull();
  });

  it("is applied before the session is read", async () => {
    const response = await proxy(request("PATCH", `/api/workspaces/members`));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("not a registered Planner Agent action");
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(updateSessionMock).not.toHaveBeenCalled();

    await proxy(request("PATCH", `/api/workspaces/members`, {}));
    expect(updateSessionMock).toHaveBeenCalledTimes(1);
  });
});

describe("routes only a person may call refuse an agent themselves, before anything is read", () => {
  it.each([
    ["recording an award", () => createAward(request("POST", "/api/funding-awards"))],
    ["closing an award", () => closeAward(request("POST", "/x"), { params: Promise.resolve({ awardId: ID }) })],
    ["editing a project record", () => editRecord(request("PATCH", "/x"), { params: Promise.resolve({ projectId: ID, recordId: ID }) })],
    ["replacing a measure's link", () => replaceMeasureLink(request("POST", "/x"), { params: Promise.resolve({ measureId: ID }) })],
    ["replacing a plan's link", () => replacePlanLink(request("POST", "/x"), { params: Promise.resolve({ rtpCycleId: ID }) })],
    ["replacing a campaign's link", () => replaceCampaignLink(request("POST", "/x"), { params: Promise.resolve({ campaignId: ID }) })],
  ])("%s", async (_name, call) => {
    const response = await call();
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("is not a registered Planner Agent action");
    expect(createClientMock).not.toHaveBeenCalled();
  });
});
