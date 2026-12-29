import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const createWorkspaceInvitationMock = vi.fn();

const authGetUserMock = vi.fn();
const membershipMaybeSingleMock = vi.fn();
const membershipEqMock = vi.fn();
const membershipSelectMock = vi.fn();
const fromMock = vi.fn();

/** The team as the service role reads it. RLS would show only the caller. */
const teamPageMock = vi.fn();
const teamFilterMock = vi.fn();
const getUserByIdMock = vi.fn();

function serviceClient() {
  const query = {
    eq: (...args: unknown[]) => {
      teamFilterMock(...args);
      return query;
    },
    order: () => query,
    range: teamPageMock,
  };
  return {
    from: (table: string) => {
      if (table !== "workspace_members") throw new Error(`Unexpected table: ${table}`);
      return { select: () => query };
    },
    auth: { admin: { getUserById: getUserByIdMock } },
  };
}

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: (...args: unknown[]) => createServiceRoleClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/workspaces/invitations", async () => {
  const actual = await vi.importActual<typeof import("@/lib/workspaces/invitations")>(
    "@/lib/workspaces/invitations"
  );
  return {
    ...actual,
    createWorkspaceInvitation: (...args: unknown[]) => createWorkspaceInvitationMock(...args),
  };
});

import { POST as postWorkspaceInvitation } from "@/app/api/workspaces/invitations/route";

function invitationRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/workspaces/invitations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("POST /api/workspaces/invitations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({
      data: { user: { id: "22222222-2222-4222-8222-222222222222" } },
    });

    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: "11111111-1111-4111-8111-111111111111", role: "owner" },
      error: null,
    });
    const membershipChain = {
      eq: membershipEqMock,
      maybeSingle: membershipMaybeSingleMock,
    };
    membershipEqMock.mockReturnValue(membershipChain);
    membershipSelectMock.mockReturnValue(membershipChain);
    fromMock.mockImplementation((table: string) => {
      if (table === "workspace_members") return { select: membershipSelectMock };
      throw new Error(`Unexpected table: ${table}`);
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
    createServiceRoleClientMock.mockImplementation(serviceClient);
    const team = ["22222222-2222-4222-8222-222222222222", "44444444-4444-4444-8444-444444444444"];
    teamPageMock.mockImplementation(async (from: number) => ({
      data: from === 0 ? team.map((user_id) => ({ user_id })) : [],
      error: null,
    }));
    getUserByIdMock.mockImplementation(async (id: string) => ({
      data: { user: { email: id === team[0] ? "owner@nctc.ca.gov" : "Desmond@nctc.ca.gov" } },
      error: null,
    }));
    createWorkspaceInvitationMock.mockResolvedValue({
      ok: true,
      invitation: {
        id: "33333333-3333-4333-8333-333333333333",
        email: "planner@nctc.ca.gov",
        email_normalized: "planner@nctc.ca.gov",
        role: "member",
        status: "pending",
        expires_at: "2026-05-08T12:00:00.000Z",
      },
      invitationUrl: "http://localhost/sign-up?invite=token&redirect=%2Fdashboard",
      reissued: false,
    });
  });

  it("returns 401 when the current user is not authenticated", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "planner@nctc.ca.gov",
      })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "Unauthorized" });
    expect(createWorkspaceInvitationMock).not.toHaveBeenCalled();
  });

  it("returns 403 when a non-admin member attempts to invite", async () => {
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: "11111111-1111-4111-8111-111111111111", role: "member" },
      error: null,
    });

    const response = await postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "planner@nctc.ca.gov",
      })
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Owner/admin access is required" });
    expect(createWorkspaceInvitationMock).not.toHaveBeenCalled();
  });

  it("creates a manual-delivery invitation for owner/admin users", async () => {
    const response = await postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "planner@nctc.ca.gov",
        role: "member",
      })
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      invitationId: "33333333-3333-4333-8333-333333333333",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      email: "planner@nctc.ca.gov",
      role: "member",
      delivery: "manual",
      reissued: false,
    });
    expect(createWorkspaceInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "planner@nctc.ca.gov",
        role: "member",
        invitedByUserId: "22222222-2222-4222-8222-222222222222",
        origin: "http://localhost",
      })
    );
  });

  it("creates a viewer invitation — the read-only tier is invitable", async () => {
    createWorkspaceInvitationMock.mockResolvedValue({
      ok: true,
      invitation: {
        id: "33333333-3333-4333-8333-333333333333",
        email: "auditor@nctc.ca.gov",
        email_normalized: "auditor@nctc.ca.gov",
        role: "viewer",
        status: "pending",
        expires_at: "2026-05-08T12:00:00.000Z",
      },
      invitationUrl: "http://localhost/sign-up?invite=token&redirect=%2Fdashboard",
      reissued: false,
    });

    const response = await postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "auditor@nctc.ca.gov",
        role: "viewer",
      })
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ role: "viewer" });
    expect(createWorkspaceInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "viewer" })
    );
  });

  it("says the invitation was not saved when the reissue matched no rows", async () => {
    // Read and written through the same service client, so this is not "no such
    // invitation" — nothing was saved and there is no token to hand back.
    createWorkspaceInvitationMock.mockResolvedValue({ ok: false, reason: "reissue_matched_no_rows" });

    const response = await postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "planner@nctc.ca.gov",
        role: "member",
      })
    );

    expect(response.status).toBe(500);
    const payload = (await response.json()) as { error: string; details: string };
    expect(payload.error).toBe("The workspace invitation was not saved");
    expect(payload.details).toContain("Nothing was saved.");
    expect(payload.details).not.toMatch(/matched no rows|row-level|schema/i);
    expect(mockAudit.error).toHaveBeenCalledWith(
      "workspace_invitation_reissue_matched_no_rows",
      expect.objectContaining({ workspaceId: "11111111-1111-4111-8111-111111111111" })
    );
  });

  const inviteDesmond = () =>
    postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "desmond@NCTC.ca.gov",
        role: "member",
      })
    );

  it("refuses to invite someone who is already on the team", async () => {
    const response = await inviteDesmond();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "desmond@NCTC.ca.gov is already on this team." });
    expect(teamFilterMock).toHaveBeenCalledWith("workspace_id", "11111111-1111-4111-8111-111111111111");
    expect(createWorkspaceInvitationMock).not.toHaveBeenCalled();
  });

  it("finds a member on a later page of a large team", async () => {
    teamPageMock.mockImplementation(async (from: number) => ({
      data:
        from === 0
          ? [{ user_id: "22222222-2222-4222-8222-222222222222" }]
          : from === 1
            ? [{ user_id: "44444444-4444-4444-8444-444444444444" }]
            : [],
      error: null,
    }));

    expect((await inviteDesmond()).status).toBe(409);
  });

  it.each([
    ["the team list", () => teamPageMock.mockResolvedValue({ data: null, error: { message: "offline" } })],
    ["an account", () => getUserByIdMock.mockResolvedValue({ data: { user: null }, error: { status: 500 } })],
  ])("creates nothing when it cannot read %s", async (_what, breakRead) => {
    breakRead();
    const response = await inviteDesmond();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Could not check who is already on the team. Try again." });
    expect(createWorkspaceInvitationMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ email: "a@b" }, "Check the email address and try again."],
    [{ email: "a@b.gov", role: "superuser" }, "Could not create the invitation. Reload the page and try again."],
  ])("explains a refused form in plain words: %j", async (fields, error) => {
    const response = await postWorkspaceInvitation(
      invitationRequest({ workspaceId: "11111111-1111-4111-8111-111111111111", ...fields })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  });

  it("still invites when a listed account was deleted a moment ago", async () => {
    getUserByIdMock.mockResolvedValue({ data: { user: null }, error: { status: 404 } });
    expect((await inviteDesmond()).status).toBe(201);
  });

  it("still refuses to mint an owner invitation", async () => {
    const response = await postWorkspaceInvitation(
      invitationRequest({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        email: "planner@nctc.ca.gov",
        role: "owner",
      })
    );

    expect(response.status).toBe(400);
    expect(createWorkspaceInvitationMock).not.toHaveBeenCalled();
  });
});
