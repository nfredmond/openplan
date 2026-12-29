import { type SupabaseClient } from "@supabase/supabase-js";
import { readActiveWorkspaceId, readPageWorkspaceId } from "./active-workspace";
import { LEFT_PAGE_WORKSPACE } from "./page-workspace";

export type WorkspaceRecord = {
  name?: string | null;
  created_at?: string | null;
  time_zone?: string | null;
  home_country_code?: string | null;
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
  "workspace_id, role, joined_at, workspaces(name, created_at, time_zone, home_country_code)";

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

/** Newest first. A missing or unreadable time sorts after a real one. */
function compareTimesNewestFirst(a: string | null | undefined, b: string | null | undefined): number {
  const timeA = a ? Date.parse(a) : Number.NaN;
  const timeB = b ? Date.parse(b) : Number.NaN;

  if (Number.isFinite(timeA) && Number.isFinite(timeB)) {
    return timeB - timeA;
  }

  return Number(Number.isFinite(timeB)) - Number(Number.isFinite(timeA));
}

/**
 * The workspace a person joined last comes first. Everyone's personal
 * workspace is joined at sign-up, before any invitation can be accepted, so an
 * invited person opens the agency's workspace and not their own empty one.
 */
function compareWorkspaceMemberships(a: WorkspaceMembershipRow, b: WorkspaceMembershipRow): number {
  const workspaceA = unwrapWorkspaceRecord(a.workspaces);
  const workspaceB = unwrapWorkspaceRecord(b.workspaces);

  const timeCompare =
    compareTimesNewestFirst(a.joined_at, b.joined_at) ||
    compareTimesNewestFirst(workspaceA?.created_at, workspaceB?.created_at);
  if (timeCompare !== 0) {
    return timeCompare;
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
      invalidWorkspaceId: requestedWorkspaceId !== null,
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
 * Apply the selection to this user's already checked memberships. A request
 * from an open tab says which workspace it is showing, and that one is used
 * or nothing is: another tab may have changed the shared choice since.
 */
export async function selectActiveWorkspace(memberships: WorkspaceMembershipRow[]) {
  const pageWorkspaceId = await readPageWorkspaceId();
  if (pageWorkspaceId) {
    return resolveWorkspaceMembershipSelection(memberships, { requestedWorkspaceId: pageWorkspaceId });
  }

  const activeWorkspaceId = await readActiveWorkspaceId();
  // Only honor the cookie when it is still a real membership; a deleted or
  // revoked workspace resolves to the default rather than to nothing.
  const requestedWorkspaceId =
    activeWorkspaceId && memberships.some((membership) => membership.workspace_id === activeWorkspaceId)
      ? activeWorkspaceId
      : null;

  return resolveWorkspaceMembershipSelection(memberships, { requestedWorkspaceId });
}

/**
 * The full active-workspace context for a user: the resolved current
 * membership/workspace AND the list of workspaces they can switch to.
 *
 * The current workspace honors the persisted selection cookie
 * (active-workspace.ts) when it still names a workspace the user belongs to;
 * otherwise it falls back to the workspace the user joined last, so a stale
 * cookie never strands the user. This is the one place that reads the selection, so every
 * caller of loadCurrentWorkspaceMembership inherits it for free.
 *
 * `refusal` says why there is no membership when the person has left the
 * workspace their page was showing. A write must answer with it.
 */
export async function loadWorkspaceContext(
  supabase: WorkspaceMembershipClient,
  userId: string
): Promise<{
  membership: WorkspaceMembershipRow | undefined;
  workspace: WorkspaceRecord | null;
  options: WorkspaceOption[];
  refusal: string | null;
}> {
  const { data, error } = await supabase
    .from("workspace_members")
    .select(CURRENT_WORKSPACE_MEMBERSHIP_SELECT)
    .eq("user_id", userId);

  if (error) {
    throw new Error(error.message ?? "Failed to load workspace membership");
  }

  const memberships = (data as WorkspaceMembershipRow[] | null | undefined) ?? [];
  const selection = await selectActiveWorkspace(memberships);

  return {
    membership: selection.membership,
    workspace: selection.workspace,
    options: workspaceOptionsFromMemberships(memberships),
    refusal: selection.invalidWorkspaceId ? LEFT_PAGE_WORKSPACE : null,
  };
}

export async function loadCurrentWorkspaceMembership(
  supabase: WorkspaceMembershipClient,
  userId: string
): Promise<{ membership: WorkspaceMembershipRow | undefined; workspace: WorkspaceRecord | null; refusal: string | null }> {
  const { membership, workspace, refusal } = await loadWorkspaceContext(supabase, userId);
  return { membership, workspace, refusal };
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
