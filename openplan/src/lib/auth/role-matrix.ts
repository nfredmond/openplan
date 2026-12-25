/**
 * Workspace roles, strongest first. "viewer" is the read-only tier: it appears
 * in every read/list action below and in NO mutating action. Anything that
 * changes workspace content — creates, writes, deletes, generation, member and
 * configuration management — is owner/admin/member at most.
 */
export const WORKSPACE_ROLES = ["owner", "admin", "member", "viewer"] as const;

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

/**
 * WHAT EACH ROLE ACTUALLY GRANTS, in words the person affected can act on.
 *
 * Lives here, beside the role vocabulary itself, so the sentence and the
 * authority it describes are edited together — a role whose powers change and
 * whose description does not is a consent screen that misinforms. It is also
 * the only place both the invitation page (server) and the team panel (client)
 * can share it from: `lib/workspaces/invitations.ts` imports `node:crypto`, so
 * a client component that reached for it there would fail the build.
 *
 * `Record<WorkspaceRole, …>` rather than `Record<string, …>` makes a new role a
 * build error here rather than a blank space where the grant should be stated.
 */
export const WORKSPACE_ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner: "Full control, including workspace settings and ownership transfer.",
  admin: "Manage the team and all workspace content.",
  member: "Create and edit workspace content.",
  viewer: "Read everything, change nothing.",
};

/**
 * How a role is written on screen. The stored value is lowercase, and pages
 * printed it as stored beside a menu that said "Owner", so one screen spelled
 * the same role two ways. A legacy value outside the vocabulary is still shown,
 * capitalised, rather than hidden.
 */
export const WORKSPACE_ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  viewer: "Viewer",
};

export function workspaceRoleLabel(role: string | null | undefined): string {
  const known = normalizeWorkspaceRole(role);
  if (known) return WORKSPACE_ROLE_LABELS[known];
  const text = role?.trim() ?? "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const WORKSPACE_ACTIONS = [
  "analysis.create",
  "analysis.context.read",
  "engagement.read",
  "engagement.write",
  "models.read",
  "models.write",
  "plans.read",
  "plans.write",
  "programs.read",
  "programs.write",
  "reports.read",
  "reports.write",
  "scenarios.read",
  "scenarios.write",
  "runs.list",
  "runs.update",
  "runs.delete",
  "report.generate",
  "workspace.configure",
  "invoices.read",
  "invoices.write",
  "stage_gates.decisions.read",
  "stage_gates.decisions.write",
  "decision_packages.approve",
  "awards.close",
] as const;

export type WorkspaceAction = (typeof WORKSPACE_ACTIONS)[number];

export const WORKSPACE_ACTION_ROLE_MATRIX: Record<WorkspaceAction, readonly WorkspaceRole[]> = {
  "analysis.create": ["owner", "admin", "member"],
  "analysis.context.read": ["owner", "admin", "member", "viewer"],
  "engagement.read": ["owner", "admin", "member", "viewer"],
  "engagement.write": ["owner", "admin", "member"],
  "models.read": ["owner", "admin", "member", "viewer"],
  "models.write": ["owner", "admin", "member"],
  "plans.read": ["owner", "admin", "member", "viewer"],
  "plans.write": ["owner", "admin", "member"],
  "programs.read": ["owner", "admin", "member", "viewer"],
  "programs.write": ["owner", "admin", "member"],
  "reports.read": ["owner", "admin", "member", "viewer"],
  "reports.write": ["owner", "admin", "member"],
  "scenarios.read": ["owner", "admin", "member", "viewer"],
  "scenarios.write": ["owner", "admin", "member"],
  "runs.list": ["owner", "admin", "member", "viewer"],
  "runs.update": ["owner", "admin", "member"],
  "runs.delete": ["owner", "admin", "member"],
  "report.generate": ["owner", "admin", "member"],
  "workspace.configure": ["owner", "admin"],
  "invoices.read": ["owner", "admin", "member", "viewer"],
  "invoices.write": ["owner", "admin"],
  "stage_gates.decisions.read": ["owner", "admin", "member", "viewer"],
  "stage_gates.decisions.write": ["owner", "admin", "member"],
  "decision_packages.approve": ["owner", "admin"],
  // Closing an award ends the funder's record: close-out, reconciled close-out,
  // a closure recorded on import, and reopen. Owner and admin, as reimbursement
  // requests already are (the lead's decision, November 17, 2026).
  "awards.close": ["owner", "admin"],
};

export function normalizeWorkspaceRole(role: string | null | undefined): WorkspaceRole | null {
  const normalized = role?.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  if ((WORKSPACE_ROLES as readonly string[]).includes(normalized)) {
    return normalized as WorkspaceRole;
  }

  return null;
}

export function canAccessWorkspaceAction(
  action: WorkspaceAction | string,
  role: string | null | undefined
): boolean {
  if (!(action in WORKSPACE_ACTION_ROLE_MATRIX)) {
    return false;
  }

  const normalizedRole = normalizeWorkspaceRole(role);
  if (!normalizedRole) {
    return false;
  }

  const allowedRoles = WORKSPACE_ACTION_ROLE_MATRIX[action as WorkspaceAction];
  return allowedRoles.includes(normalizedRole);
}

/**
 * True when the role may never mutate workspace content. Some routes authorize
 * writes by bare membership because their module has no matrix action yet;
 * they call this before writing so the viewer tier stays read-only everywhere,
 * while the matrix above remains the single policy table for what "viewer"
 * means. Unknown/legacy role strings return false — bare-membership routes
 * keep their historical behavior for them.
 */
export function isReadOnlyWorkspaceRole(role: string | null | undefined): boolean {
  return normalizeWorkspaceRole(role) === "viewer";
}

export function getWorkspaceRoleMatrixProofRows(): Array<{
  action: WorkspaceAction;
  allowedRoles: readonly WorkspaceRole[];
}> {
  return WORKSPACE_ACTIONS.map((action) => ({
    action,
    allowedRoles: WORKSPACE_ACTION_ROLE_MATRIX[action],
  }));
}
