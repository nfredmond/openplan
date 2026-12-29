import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { replacePublicShareToken } from "@/lib/api/public-share-token";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ rtpCycleId: z.string().uuid() });

/**
 * Replace the plan's public link. The old `/plan/<token>` pages stop working
 * at once. Same role check as the public-share route beside it, and it never
 * publishes or unpublishes. A person's action: not in the agent action registry.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ rtpCycleId: string }> }) {
  const audit = createApiAuditLogger("rtp_cycles.share_token.replace", request);

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) {
      return NextResponse.json({ error: "Invalid cycle id" }, { status: 400 });
    }

    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused", { rtpCycleId: routeParams.data.rtpCycleId });
      return NextResponse.json(
        { error: "Replacing a public link is not a registered Planner Agent action. Replace it on the plan's page." },
        { status: 403 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: cycle, error: cycleError } = await supabase
      .from("rtp_cycles")
      .select("id, workspace_id")
      .eq("id", routeParams.data.rtpCycleId)
      .single();
    if (cycleError || !cycle) {
      return NextResponse.json({ error: "RTP cycle not found" }, { status: 404 });
    }

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("user_id", user.id)
      .eq("workspace_id", cycle.workspace_id)
      .maybeSingle();
    if (membershipError) {
      audit.error("membership_lookup_failed", { error: membershipError.message });
      return NextResponse.json({ error: "Failed to resolve workspace membership" }, { status: 500 });
    }
    if (!membership || !canAccessWorkspaceAction("plans.write", membership.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const replaced = await replacePublicShareToken({
      request,
      supabase,
      audit,
      table: "rtp_cycles",
      id: cycle.id,
      workspaceId: cycle.workspace_id,
      userId: user.id,
    });
    if (!replaced.ok) return replaced.response;

    return NextResponse.json({
      enabled: replaced.enabled,
      token: replaced.token,
      shareUrl: replaced.enabled ? `/plan/${replaced.token}` : null,
    });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Unexpected error while replacing the public link" }, { status: 500 });
  }
}
