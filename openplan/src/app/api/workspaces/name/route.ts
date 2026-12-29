/**
 * Rename a workspace.
 *
 * The name typed at sign-up becomes the workspace name and is printed on
 * exports and statements, so a typo needs a way out. This writes the name
 * alone. The slug is an identifier and stays as it was.
 *
 * NOT AN ASSISTANT ACTION. The name stands for the agency on its documents, so
 * a person changes it.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { checkWorkspaceMembership } from "@/lib/workspaces/membership";

const RENAME_ACTION = "workspace.configure";

const NAME_LENGTH = "Enter a name of 1 to 120 characters.";

/** Each rule names itself, so the refusal says what to change. */
const renameSchema = z.object({
  workspaceId: z.string().uuid(),
  // 120 is the limit workspace creation uses. A name must hold a letter or a
  // number: invisible characters alone would leave a blank name everywhere.
  name: z
    .string({ error: NAME_LENGTH })
    .trim()
    .min(1, NAME_LENGTH)
    .max(120, NAME_LENGTH)
    .regex(/[\p{L}\p{N}]/u, "Use at least one letter or number.")
    .regex(/^[^\p{Cc}\u2028\u2029]*$/u, "Put the name on one line, without tabs."),
});

export async function PATCH(request: NextRequest) {
  const audit = createApiAuditLogger("workspaces.name.set", request);
  const startedAt = Date.now();

  try {
    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused");
      return NextResponse.json(
        { error: "Renaming a workspace is not a registered Planner Agent action. Rename it in workspace settings." },
        { status: 403 }
      );
    }

    const bodyResult = await readJsonWithLimit(request, BODY_LIMITS.smallJson);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    if (bodyResult.parseError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = renameSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      const nameIssue = parsed.error.issues.find((issue) => issue.path[0] === "name");
      return NextResponse.json({ error: nameIssue?.message ?? "Invalid workspace id" }, { status: 400 });
    }
    const { workspaceId, name } = parsed.data;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const membership = await checkWorkspaceMembership(supabase, user.id, workspaceId);
    if (!membership.ok) {
      return membership.kind === "not_member"
        ? NextResponse.json({ error: "Workspace not found" }, { status: 404 })
        : NextResponse.json({ error: "Failed to verify workspace membership" }, { status: 500 });
    }

    if (!canAccessWorkspaceAction(RENAME_ACTION, membership.role)) {
      return NextResponse.json(
        { error: "Only a workspace owner or admin can change the name" },
        { status: 403 }
      );
    }

    const { data, error } = await createServiceRoleClient()
      .from("workspaces")
      .update({ name })
      .eq("id", workspaceId)
      .select("name")
      .maybeSingle();

    if (error) {
      audit.error("workspace_name_write_failed", { workspaceId, userId: user.id, error });
      return NextResponse.json({ error: "Could not save the name. Try again." }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }

    audit.info("workspace_name_set", {
      workspaceId,
      userId: user.id,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ workspaceId, name: data.name }, { status: 200 });
  } catch (error) {
    audit.error("workspace_name_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Could not save the name. Try again." }, { status: 500 });
  }
}
