import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import type { createClient } from "@/lib/supabase/server";

type Client = Pick<Awaited<ReturnType<typeof createClient>>, "from">;

export type ReportPermissions = { canWrite: boolean; permissionsUnavailable: boolean };

/** Resolve editing rights in the report's workspace with the caller's authenticated client. */
export async function loadReportPermissions(
  client: Client,
  workspaceId: string,
  userId: string,
): Promise<ReportPermissions> {
  const unavailable = { canWrite: false, permissionsUnavailable: true };
  if (typeof workspaceId !== "string" || !workspaceId.trim() || typeof userId !== "string" || !userId.trim()) {
    return unavailable;
  }
  try {
    const result = await client.from("workspace_members")
      .select("workspace_id, user_id, role")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!result || result.error !== null) return unavailable;
    const member = result.data;
    if (member === null) return { canWrite: false, permissionsUnavailable: false };
    if (!member || typeof member !== "object" || Array.isArray(member) ||
      member.workspace_id !== workspaceId || member.user_id !== userId || typeof member.role !== "string") {
      return unavailable;
    }
    return { canWrite: canAccessWorkspaceAction("reports.write", member.role), permissionsUnavailable: false };
  } catch {
    return unavailable;
  }
}
