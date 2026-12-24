import { type SupabaseClient } from "@supabase/supabase-js";
import { readActiveWorkspaceId } from "./active-workspace";

export type WorkspaceRecord = {
  name?: string | null;
  created_at?: string | null;
};

export type WorkspaceMembershipRow = {
  workspace_id: string;
  role: string;
  joined_at?: string | null;
  workspaces: WorkspaceRecord | WorkspaceRecord[] | null;
};

export type WorkspaceShellState = {
  workspaceName: string;
  workspaceRole: string;
  membershipStatus: "provisioned" | "not_provisioned" | "guest";
};

export const CURRENT_WORKSPACE_MEMBERSHIP_SELECT =
  "workspace_id, role, joined_at, workspaces(name, created_at)";

export function unwrapWorkspaceRecord<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

export type WorkspaceMembershipClient = Pick<SupabaseClient, "from">;

export type WorkspaceMembershipSelection = {
  memberships: WorkspaceMembershipRow[];
  membership: WorkspaceMembershipRow | undefined;
  workspace: WorkspaceRecord | null;
  hasMultipleMemberships: boolean;
  requiresExplicitSelection: boolean;
  invalidWorkspaceId: boolean;
};

/**
 * When this person joined, or when the workspace was made if that is unknown.
 *
 * The join date decides because every account gets a workspace of its own at
 * sign-up. Ordering by the workspace's age put an invited planner in that empty
 * one at each sign-in from a new browser, not in the agency they joined.
 */
function membershipStartedAt(membership: WorkspaceMembershipRow): number {
  const startedAt = membership.joined_at ?? unwrapWorkspaceRecord(membership.workspaces)?.created_at;
  return startedAt ? Date.parse(startedAt) : Number.NaN;
}

function compareWorkspaceMemberships(a: WorkspaceMembershipRow, b: WorkspaceMembershipRow): number {
  const workspaceA = unwrapWorkspaceRecord(a.workspaces);
  const workspaceB = unwrapWorkspaceRecord(b.workspaces);

  const startedAtA = membershipStartedAt(a);
  const startedAtB = membershipStartedAt(b);

  if (Number.isFinite(startedAtA) && Number.isFinite(startedAtB) && startedAtA !== startedAtB) {
    return startedAtB - startedAtA;
  }

  if (Number.isFinite(startedAtA) && !Number.isFinite(startedAtB)) {
    return -1;
  }

  if (!Number.isFinite(startedAtA) && Number.isFinite(startedAtB)) {
    return 1;
  }

  const nameA = workspaceA?.name ?? "";
  const nameB = workspaceB?.name ?? "";
  const nameCompare = nameA.localeCompare(nameB, undefined, { sensitivity: "base" });
  if (nameCompare !== 0) {
    return nameCompare;
  }

  return a.workspace_id.localeCompare(b.workspace_id);
}

export function resolveWorkspaceMembershipSelection(
  memberships: WorkspaceMembershipRow[] | null | undefined,
  options?: {
    requestedWorkspaceId?: string | null;
    requireExplicitSelectionForMultiWorkspace?: boolean;
  }
): WorkspaceMembershipSelection {
  const normalizedMemberships = [...(memberships ?? [])].sort(compareWorkspaceMemberships);
  const requestedWorkspaceId = options?.requestedWorkspaceId ?? null;
  const requireExplicitSelectionForMultiWorkspace = options?.requireExplicitSelectionForMultiWorkspace ?? false;

  if (normalizedMemberships.length === 0) {
    return {
      memberships: [],
      membership: undefined,
      workspace: null,
      hasMultipleMemberships: false,
      requiresExplicitSelection: false,
      invalidWorkspaceId: false,
    };
  }

  if (requestedWorkspaceId) {
    const selectedMembership = normalizedMemberships.find((membership) => membership.workspace_id === requestedWorkspaceId);
    return {
      memberships: normalizedMemberships,
      membership: selectedMembership,
      workspace: unwrapWorkspaceRecord(selectedMembership?.workspaces),
      hasMultipleMemberships: normalizedMemberships.length > 1,
      requiresExplicitSelection: false,
      invalidWorkspaceId: !selectedMembership,
    };
  }

  if (requireExplicitSelectionForMultiWorkspace && normalizedMemberships.length > 1) {
    return {
      memberships: normalizedMemberships,
      membership: undefined,
      workspace: null,
      hasMultipleMemberships: true,
      requiresExplicitSelection: true,
      invalidWorkspaceId: false,
    };
  }

  const membership = normalizedMemberships[0];
  return {
    memberships: normalizedMemberships,
    membership,
    workspace: unwrapWorkspaceRecord(membership?.workspaces),
    hasMultipleMemberships: normalizedMemberships.length > 1,
    requiresExplicitSelection: false,
    invalidWorkspaceId: false,
  };
}

/** A workspace a user can switch into: id + display name, sorted for the picker. */
export type WorkspaceOption = { id: string; name: string };

export function workspaceOptionsFromMemberships(
  memberships: WorkspaceMembershipRow[] | null | undefined
): WorkspaceOption[] {
  return [...(memberships ?? [])].sort(compareWorkspaceMemberships).map((membership) => ({
    id: membership.workspace_id,
    name: unwrapWorkspaceRecord(membership.workspaces)?.name ?? "Workspace",
  }));
}

/**
 * The full active-workspace context for a user: the resolved current
 * membership/workspace AND the list of workspaces they can switch to.
 *
 * The current workspace honors the persisted selection cookie
 * (active-workspace.ts) when it still names a workspace the user belongs to;
 * otherwise it falls back to the workspace joined last, so a stale cookie never
 * strands the user. This is the one place that reads the selection, so every
 * caller of loadCurrentWorkspaceMembership inherits it for free.
 */
export async function loadWorkspaceContext(
  supabase: WorkspaceMembershipClient,
  userId: string
): Promise<{
  membership: WorkspaceMembershipRow | undefined;
  workspace: WorkspaceRecord | null;
  options: WorkspaceOption[];
}> {
  const { data, error } = await supabase
    .from("workspace_members")
    .select(CURRENT_WORKSPACE_MEMBERSHIP_SELECT)
    .eq("user_id", userId);

  if (error) {
    throw new Error(error.message ?? "Failed to load workspace membership");
  }

  const memberships = (data as WorkspaceMembershipRow[] | null | undefined) ?? [];
  const activeWorkspaceId = await readActiveWorkspaceId();
  // Only honor the cookie when it is still a real membership; a deleted or
  // revoked workspace resolves to the default rather than to nothing.
  const requestedWorkspaceId =
    activeWorkspaceId && memberships.some((membership) => membership.workspace_id === activeWorkspaceId)
      ? activeWorkspaceId
      : null;

  const selection = resolveWorkspaceMembershipSelection(memberships, { requestedWorkspaceId });

  return {
    membership: selection.membership,
    workspace: selection.workspace,
    options: workspaceOptionsFromMemberships(memberships),
  };
}

export async function loadCurrentWorkspaceMembership(
  supabase: WorkspaceMembershipClient,
  userId: string
): Promise<{ membership: WorkspaceMembershipRow | undefined; workspace: WorkspaceRecord | null }> {
  const { membership, workspace } = await loadWorkspaceContext(supabase, userId);
  return { membership, workspace };
}

export function resolveWorkspaceShellState({
  membership,
  workspace,
  isAuthenticated,
}: {
  membership?: WorkspaceMembershipRow | null;
  workspace?: WorkspaceRecord | null;
  isAuthenticated: boolean;
}): WorkspaceShellState {
  if (!isAuthenticated) {
    return {
      workspaceName: "Planning Workspace",
      workspaceRole: "Guest",
      membershipStatus: "guest",
    };
  }

  if (!membership || !workspace) {
    // workspaceName is rendered as the workspace label in the header, so it is
    // read by planners; the membershipStatus literals are internal identifiers
    // several call sites branch on and are deliberately left alone.
    return {
      workspaceName: "No workspace yet",
      workspaceRole: "No membership",
      membershipStatus: "not_provisioned",
    };
  }

  return {
    workspaceName: workspace.name ?? "Planning Workspace",
    workspaceRole: membership.role,
    membershipStatus: "provisioned",
  };
}
