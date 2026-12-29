import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getUserMock = vi.fn();
const membershipMaybeSingleMock = vi.fn();
const pendingPage = vi.fn();
const invitationsSelectMock = vi.fn();
const revokeMaybeSingleMock = vi.fn();
const invitationColumnsMock = vi.fn();

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: getUserMock },
    from: (table: string) => {
      if (table === "workspace_members") {
        // Only the actor guard (.eq().eq().maybeSingle()) may use the RLS
        // client here: members_read_own limits it to the caller's own row, so
        // a member COUNT read through it would always be 1. That count moved
        // to the service role — see the mock below.
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({ maybeSingle: membershipMaybeSingleMock }),
              limit: () => {
                throw new Error(
                  "The member count must use the service role — RLS (members_read_own) always counts 1"
                );
              },
            }),
          }),
        };
      }
      return {
        select: (columns: string) => {
          invitationColumnsMock(columns);
          return { eq: (column: string, scope: string) => ({
            or: () => ({ order: () => ({ order: () => ({ limit: invitationsSelectMock }) }) }),
            eq: (field: string, status: string) => ({
              gt: (expires: string, at: string) => ({
                order: (order: string) => ({ order: (tie: string) => ({
                  range: (from: number, to: number) => {
                    expect([column, scope, field, status, expires, order, tie]).toEqual([
                      "workspace_id", WORKSPACE_ID, "status", "pending", "expires_at", "created_at", "id",
                    ]);
                    return pendingPage(from, to, at);
                  },
                }) }),
              }),
            }),
          }) };
        },
      };
    },
  }),
  createServiceRoleClient: () => ({
    from: () => ({
      // The authoritative member count: a head+exact select, awaited after
      // one .eq(workspace_id).
      select: (_columns: string, options?: { head?: boolean }) =>
        options?.head
          ? { eq: async () => ({ count: 2, error: null }) }
          : { eq: async () => ({ data: [], error: null }) },
      update: () => ({
        eq: () => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: revokeMaybeSingleMock }) }) }) }),
      }),
    }),
  }),
}));

import { DELETE, GET } from "@/app/api/workspaces/invitations/route";

const WORKSPACE_ID = "550e8400-e29b-41d4-a716-446655440000";
const INVITATION_ID = "660e8400-e29b-41d4-a716-446655440111";

function listRequest(query = `?workspaceId=${WORKSPACE_ID}`) {
  return new NextRequest(`http://localhost/api/workspaces/invitations${query}`);
}

function revokeRequest(body: unknown) {
  return new NextRequest("http://localhost/api/workspaces/invitations", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("workspace invitation management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "owner" }, error: null });
    pendingPage.mockResolvedValue({ data: [], error: null });
    invitationsSelectMock.mockResolvedValue({ data: [], error: null });
    revokeMaybeSingleMock.mockResolvedValue({ data: { id: INVITATION_ID }, error: null });
  });

  it("400s without a workspace id", async () => {
    expect((await GET(listRequest(""))).status).toBe(400);
  });

  it("401s when unauthenticated", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    expect((await GET(listRequest())).status).toBe(401);
  });

  it("404s for a non-member rather than revealing the workspace exists", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    expect((await GET(listRequest())).status).toBe(404);
  });

  it("403s for a plain member — managing access is owner/admin only", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });
    expect((await GET(listRequest())).status).toBe(403);
    expect(
      (await DELETE(revokeRequest({ workspaceId: WORKSPACE_ID, invitationId: INVITATION_ID }))).status
    ).toBe(403);
  });

  it("lists invitations for an owner", async () => {
    invitationsSelectMock.mockResolvedValue({
      data: [{ id: INVITATION_ID, email: "a@b.gov", role: "member", status: "pending" }],
      error: null,
    });
    const res = await GET(listRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.invitations).toHaveLength(1);
    expect(body.memberCount).toBe(2);
  });

  it("keeps older live links once, beyond 100 closed and 1,000 pending invitations", async () => {
    const live = Array.from({ length: 1002 }, (_, id) => ({ id, status: "pending", email: id + "@example.org" }));
    pendingPage.mockImplementation(async (from, to) => ({
      data: live.slice(from, to + 1), count: live.length, error: null,
    }));
    invitationsSelectMock.mockResolvedValue({
      data: Array.from({ length: 100 }, (_, i) => ({ id: 2000 + i, status: "revoked" })), error: null,
    });
    const review = () => GET(listRequest(`?workspaceId=${WORKSPACE_ID}&pendingOnly=1`));
    const res = await review();
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.json();
    expect(body.invitations).toEqual(live);
    expect(pendingPage.mock.calls.every(call => call[2] === body.reviewedAt)).toBe(true);
    expect(invitationColumnsMock.mock.calls[0][0]).toBe("id, email, role, status, expires_at, created_at");
    expect((await (await GET(listRequest())).json()).invitations).toHaveLength(1102);
    pendingPage.mockResolvedValueOnce({ data: [live[0]], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    expect((await review()).status).toBe(500);
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });
    expect((await review()).status).toBe(403);
    membershipMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    expect((await review()).status).toBe(404);
  });

  it("reads when each invitation was answered, so the team panel can say what happened", async () => {
    await GET(listRequest());
    const columns = String(invitationColumnsMock.mock.calls[1]?.[0]).split(", ");
    expect(columns).toEqual(
      expect.arrayContaining(["status", "expires_at", "accepted_at", "declined_at", "revoked_at"])
    );
  });

  it("never returns the token hash", async () => {
    // The raw token is shown once at creation; nothing may hand back a value
    // that could be replayed into workspace access.
    const source = readFileSync(
      path.join(process.cwd(), "src/app/api/workspaces/invitations/route.ts"),
      "utf8"
    );
    const selects = source.match(/\.select\("([^"]*)"\)/g) ?? [];
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      expect(select).not.toContain("token_hash");
      expect(select).not.toContain("token_prefix");
    }
  });

  it("revokes a pending invitation", async () => {
    const res = await DELETE(revokeRequest({ workspaceId: WORKSPACE_ID, invitationId: INVITATION_ID }));
    expect(res.status).toBe(200);
    expect((await res.json()).revoked).toBe(true);
  });

  it("404s when no pending invitation matched", async () => {
    // Guards the cross-workspace case: an id from another workspace must not
    // be cancellable, and an already-accepted invitation is not revocable.
    revokeMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    expect(
      (await DELETE(revokeRequest({ workspaceId: WORKSPACE_ID, invitationId: INVITATION_ID }))).status
    ).toBe(404);
  });

  it("400s on a malformed revoke payload", async () => {
    expect((await DELETE(revokeRequest({ workspaceId: WORKSPACE_ID }))).status).toBe(400);
  });
});

describe("team panel honesty", () => {
  it("says invitations are not emailed instead of implying they were sent", () => {
    // The API reports delivery: "manual". Claiming "invite sent" would be an
    // overclaim of exactly the kind this codebase guards against.
    const source = readFileSync(
      path.join(process.cwd(), "src/components/workspaces/workspace-team-panel.tsx"),
      "utf8"
    );
    expect(source).toContain("does not email invitations");
    expect(source).toMatch(/shown once/i);
  });
});
