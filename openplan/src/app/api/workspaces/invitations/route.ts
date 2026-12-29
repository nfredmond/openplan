import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createWorkspaceInvitation, normalizeInvitationRole } from "@/lib/workspaces/invitations";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { noRowsMatchedResponse } from "@/lib/http/write-outcome";
import { workspaceHasMemberEmail, type MemberEmailServiceClient } from "@/lib/workspaces/roster";

export const runtime = "nodejs";

const invitationSchema = z.object({
  workspaceId: z.string().uuid(),
  email: z.string().trim().email(),
  role: z.enum(["admin", "member", "viewer"]).optional().default("member"),
});

function canManageWorkspaceMembers(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

const workspaceQuerySchema = z.object({ workspaceId: z.string().uuid() });
const revokeSchema = z.object({
  workspaceId: z.string().uuid(),
  invitationId: z.string().uuid(),
});

/**
 * Shared owner/admin gate. Managing who can reach a workspace is exactly the
 * authority that must not be inferred loosely, so every verb here runs the same
 * explicit membership lookup rather than trusting a caller-supplied role.
 */
async function requireManagerMembership(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  workspaceId: string
): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  const { data: membership, error } = await supabase
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    return { ok: false, response: NextResponse.json({ error: "Failed to verify workspace access" }, { status: 500 }) };
  }
  if (!membership) {
    // 404 rather than 403: a non-member should not learn the workspace exists.
    return { ok: false, response: NextResponse.json({ error: "Workspace not found" }, { status: 404 }) };
  }
  if (!canManageWorkspaceMembers(membership.role)) {
    return { ok: false, response: NextResponse.json({ error: "Owner/admin access is required" }, { status: 403 }) };
  }
  return { ok: true };
}

/** Invitations in every status, and the member count, for the workspace team panel. */
export async function GET(request: NextRequest) {
  const audit = createApiAuditLogger("workspaces.invitations.list", request);

  const parsed = workspaceQuerySchema.safeParse(
    Object.fromEntries(request.nextUrl.searchParams.entries())
  );
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid workspace id" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const guard = await requireManagerMembership(supabase, user.id, parsed.data.workspaceId);
  if (!guard.ok) return guard.response;

  // RLS scopes the invitations read to the caller's workspaces; the explicit
  // filter keeps the intent obvious. Note token_hash is never selected — the
  // raw token is shown once at creation and is not recoverable afterwards by
  // design.
  //
  // The member COUNT goes through the service role deliberately: the only
  // SELECT policy on workspace_members is members_read_own (user_id =
  // auth.uid(), migration 20260316000024), so an RLS count is always 1 no
  // matter how large the team is. The manager guard above authorizes it.
  // The recent history is a convenience. Never let closed invitations crowd
  // a live one out of the review or the controls for withdrawing it.
  const reviewedAt = new Date().toISOString();
  const [pending, history, membersResult] = await Promise.all([
    readEveryPageAsResult(
      (from, to) => supabase
        .from("workspace_invitations")
        .select("id, email, role, status, expires_at, created_at", { count: "exact" })
        .eq("workspace_id", parsed.data.workspaceId)
        .eq("status", "pending")
        .gt("expires_at", reviewedAt)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
      "Incomplete invitation list",
      { exactCount: true }
    ),
    request.nextUrl.searchParams.get("pendingOnly") === "1"
      ? { data: [], error: null }
      : supabase
          .from("workspace_invitations")
          .select("id, email, role, status, expires_at, created_at, accepted_at, declined_at, revoked_at")
          .eq("workspace_id", parsed.data.workspaceId)
          .or(`status.neq.pending,expires_at.lte.${reviewedAt}`)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .limit(100),
    createServiceRoleClient()
      .from("workspace_members")
      // The column is joined_at (20260219000002); selecting created_at errored
      // at runtime and silently nulled the member count.
      .select("user_id", { count: "exact", head: true })
      .eq("workspace_id", parsed.data.workspaceId),
  ]);

  if (pending.error || history.error) {
    audit.warn("workspace_invitation_list_failed", { message: pending.error?.message ?? history.error?.message });
    return NextResponse.json({ error: "Failed to load invitations" }, { status: 500 });
  }

  return NextResponse.json({
    reviewedAt,
    invitations: [...(pending.data ?? []), ...(history.data ?? [])],
    memberCount: membersResult.error ? null : membersResult.count ?? null,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Revoke a pending invitation so its link stops working. */
export async function DELETE(request: NextRequest) {
  const audit = createApiAuditLogger("workspaces.invitations.revoke", request);

  const body = await readJsonOrNullWithLimit(request, BODY_LIMITS.smallJson);
  if (!body.ok) return body.response;
  const parsed = revokeSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Could not withdraw the invitation. Reload the page and try again." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const guard = await requireManagerMembership(supabase, user.id, parsed.data.workspaceId);
  if (!guard.ok) return guard.response;

  // Only a still-pending invitation can be revoked, and the workspace filter is
  // repeated in the write so an id from another workspace cannot be cancelled.
  const service = createServiceRoleClient();
  const { data, error } = await service
    .from("workspace_invitations")
    .update({ status: "revoked", revoked_at: new Date().toISOString() })
    .eq("id", parsed.data.invitationId)
    .eq("workspace_id", parsed.data.workspaceId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) {
    audit.error("workspace_invitation_revoke_failed", { message: error.message });
    return NextResponse.json({ error: "Could not withdraw the invitation. Try again." }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "This invitation is no longer pending. Reload the page to see what happened." }, { status: 404 });
  }

  audit.info("workspace_invitation_revoked", {
    workspaceId: parsed.data.workspaceId,
    invitationId: parsed.data.invitationId,
    userId: user.id,
  });
  return NextResponse.json({ revoked: true, invitationId: parsed.data.invitationId });
}

export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("workspaces.invitations", request);
  const startedAt = Date.now();
  const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.smallJson);
  if (!payloadBody.ok) return payloadBody.response;
  const payload = payloadBody.data;
  const parsed = invitationSchema.safeParse(payload);

  if (!parsed.success) {
    audit.warn("workspace_invitation_validation_failed", { issues: parsed.error.issues.length });
    const wrongEmail = parsed.error.issues.some((issue) => issue.path[0] === "email");
    return NextResponse.json(
      {
        error: wrongEmail
          ? "Check the email address and try again."
          : "Could not create the invitation. Reload the page and try again.",
      },
      { status: 400 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    audit.warn("workspace_invitation_unauthorized");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const input = parsed.data;
  const { data: membership, error: membershipError } = await supabase
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("workspace_id", input.workspaceId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (membershipError) {
    audit.error("workspace_invitation_membership_lookup_failed", {
      workspaceId: input.workspaceId,
      userId: user.id,
      message: membershipError.message,
      code: membershipError.code ?? null,
    });
    return NextResponse.json({ error: "Failed to verify workspace access" }, { status: 500 });
  }

  if (!membership || !canManageWorkspaceMembers(membership.role)) {
    audit.warn("workspace_invitation_forbidden", {
      workspaceId: input.workspaceId,
      userId: user.id,
      role: membership?.role ?? null,
    });
    return NextResponse.json({ error: "Owner/admin access is required" }, { status: 403 });
  }

  const role = normalizeInvitationRole(input.role);
  if (!role || role === "owner") {
    return NextResponse.json(
      { error: "Workspace invitations may target admin, member, or viewer roles" },
      { status: 400 }
    );
  }

  try {
    const serviceSupabase = createServiceRoleClient();
    const alreadyMember = await workspaceHasMemberEmail(
      serviceSupabase as unknown as MemberEmailServiceClient,
      input.workspaceId,
      input.email
    );
    if (alreadyMember !== "no") {
      audit.warn(
        alreadyMember === "yes" ? "workspace_invitation_already_member" : "workspace_invitation_member_check_failed",
        { workspaceId: input.workspaceId, userId: user.id }
      );
      return alreadyMember === "yes"
        ? NextResponse.json({ error: `${input.email} is already on this team.` }, { status: 409 })
        : NextResponse.json(
            { error: "Could not check who is already on the team. Try again." },
            { status: 500 }
          );
    }

    const invitation = await createWorkspaceInvitation({
      supabase: serviceSupabase,
      workspaceId: input.workspaceId,
      email: input.email,
      role,
      invitedByUserId: user.id,
      origin: request.nextUrl.origin,
    });

    if (!invitation.ok) {
      // The pending invitation was read and written through the SAME service
      // client moments apart, so nothing matching is not "no such invitation" —
      // it is the row going away, or a policy refusing a write the application
      // had already allowed. Either way no fresh token exists to hand back.
      audit.error("workspace_invitation_reissue_matched_no_rows", {
        workspaceId: input.workspaceId,
        userId: user.id,
        role,
        durationMs: Date.now() - startedAt,
      });
      return noRowsMatchedResponse({ subject: "workspace invitation", targetWasVerified: true });
    }

    audit.info(invitation.reissued ? "workspace_invitation_reissued" : "workspace_invitation_created", {
      workspaceId: input.workspaceId,
      invitedByUserId: user.id,
      invitationId: invitation.invitation.id,
      emailNormalized: invitation.invitation.email_normalized,
      role,
      expiresAt: invitation.invitation.expires_at,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      {
        invitationId: invitation.invitation.id,
        workspaceId: input.workspaceId,
        email: invitation.invitation.email,
        role: invitation.invitation.role,
        status: invitation.invitation.status,
        expiresAt: invitation.invitation.expires_at,
        invitationUrl: invitation.invitationUrl,
        reissued: invitation.reissued,
        delivery: "manual",
      },
      { status: invitation.reissued ? 200 : 201 }
    );
  } catch (error) {
    audit.error("workspace_invitation_create_failed", {
      workspaceId: input.workspaceId,
      userId: user.id,
      message: error instanceof Error ? error.message : "unknown",
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: "Could not create the invitation. Try again." }, { status: 500 });
  }
}
