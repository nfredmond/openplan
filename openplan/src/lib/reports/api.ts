import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { isUuid } from "@/lib/uuid";
import type { WorkspaceMembershipClient } from "@/lib/workspaces/current";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
/**
 * Shared report access resolution.
 *
 * Lifted out of `src/app/api/reports/[reportId]/route.ts`, where it was a
 * private helper: the App Router forbids non-handler exports from a `route.ts`,
 * so a second route that needs the same authorization cannot import it there.
 * This mirrors `src/lib/models/api.ts`'s `loadModelAccess`, which exists for
 * exactly the same reason.
 *
 * The membership read is scoped by BOTH workspace and user, which is what keeps
 * it inside `workspace-membership-query-guard`'s rule — an unscoped
 * `workspace_members` lookup is how a "current workspace" ends up being
 * whichever row came back first.
 */

type QueryError = { message: string; code?: string | null } | null;

export type ReportAccessRow = {
  id: string;
  workspace_id: string;
  project_id: string | null;
  land_use_plan_id: string | null;
  title: string | null;
  status: string | null;
  report_type: string | null;
  generated_at: string | null;
  latest_artifact_url: string | null;
  latest_artifact_kind: string | null;
  metadata_json: Record<string, unknown> | null;
  updated_at: string;
};

export type ReportMembershipRow = {
  workspace_id: string;
  role: string;
};

/** The columns every report-access caller needs. Derived, never retyped. */
export const REPORT_ACCESS_COLUMNS =
  "id, workspace_id, project_id, land_use_plan_id, title, status, report_type, generated_at, latest_artifact_url, latest_artifact_kind, metadata_json, updated_at";

type QueryBuilder = {
  eq: (column: string, value: string) => QueryBuilder;
  maybeSingle: () => Promise<{ data: unknown; error: QueryError }>;
};

type QueryClientLike = {
  from: (table: string) => { select: (columns: string) => QueryBuilder };
};

export type ReportRegistryRow = {
  metadata_json?: Record<string, unknown> | null;
  id: string;
  workspace_id: string;
  project_id: string | null;
  rtp_cycle_id: string | null;
  engagement_campaign_id?: string | null;
  land_use_plan_id?: string | null;
  title: string;
  report_type: string;
  status: string;
  summary: string | null;
  generated_at: string | null;
  latest_artifact_kind: string | null;
  created_at: string;
  updated_at: string;
  projects:
    | { id: string; name: string }
    | Array<{ id: string; name: string }>
    | null;
  rtp_cycles:
    | { id: string; title: string; updated_at?: string | null }
    | Array<{ id: string; title: string; updated_at?: string | null }>
    | null;
  engagement_campaigns?:
    | { id: string; title: string }
    | Array<{ id: string; title: string }>
    | null;
  land_use_plans?:
    | { id: string; title: string }
    | Array<{ id: string; title: string }>
    | null;
};

const REPORT_REGISTRY_COLUMNS =
  "id, workspace_id, project_id, rtp_cycle_id, title, report_type, status, summary, generated_at, latest_artifact_kind, metadata_json, created_at, updated_at, projects(id, name), rtp_cycles(id, title, updated_at)";

const REPORT_REGISTRY_COLUMNS_WITH_CAMPAIGN = `${REPORT_REGISTRY_COLUMNS}, engagement_campaign_id, engagement_campaigns(id, title), land_use_plan_id, land_use_plans(id, title)`;

/** Project links can come from another workspace the caller belongs to.
 * Resolve its owner through the caller's client, then check that specific
 * membership. This never writes the active workspace selection.
 */
export async function loadReportProjectScope(
  supabase: WorkspaceMembershipClient,
  userId: string,
  projectId: string,
) {
  const rejected = { status: "rejected" } as const;
  const unavailable = { status: "unavailable" } as const;
  if (!isUuid(projectId)) return rejected;
  try {
    const project = await supabase.from("projects").select("id, workspace_id").eq("id", projectId).maybeSingle();
    if (project.error) return unavailable;
    if (!project.data) return rejected;
    const workspaceId = project.data.workspace_id;
    if (project.data.id !== projectId || !isUuid(workspaceId)) return unavailable;

    const access = await supabase
      .from("workspace_members")
      .select("workspace_id, user_id, role, workspaces(id, name)")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .maybeSingle();
    if (access.error) return unavailable;
    const member = access.data;
    if (!member) return rejected;
    if (member.workspace_id !== workspaceId || member.user_id !== userId) return unavailable;
    if (typeof member.role !== "string" || !canAccessWorkspaceAction("reports.read", member.role)) return rejected;
    const linked = member.workspaces;
    if (Array.isArray(linked) && linked.length !== 1) return unavailable;
    const workspace = Array.isArray(linked) ? linked[0] : linked;
    if (workspace?.id !== workspaceId || typeof workspace.name !== "string" || !workspace.name.trim()) {
      return unavailable;
    }

    return {
      status: "ready",
      membership: { workspace_id: workspaceId, role: member.role },
      workspace: { name: workspace.name },
    } as const;
  } catch {
    return unavailable;
  }
}

type RegistryQuery = PromiseLike<{ data: unknown[] | null; error: QueryError }> & {
  eq(column: string, value: string): RegistryQuery;
  order(column: string, options: { ascending: boolean }): RegistryQuery;
  range(from: number, to: number): RegistryQuery;
};
type RegistryQueryClientLike = { from(table: string): { select(columns: string): RegistryQuery } };

/**
 * Load the workspace report registry, preferring the campaign-target column
 * and join. Until migration 20260727000008 is applied that column does not
 * exist, and existing project/RTP reports must keep rendering — so a
 * pending-schema error falls back to the legacy column list.
 */
export async function loadReportRegistryRows(
  supabase: unknown,
  // Required: RLS grants every workspace the user belongs to, so an
  // unscoped registry read merges workspaces (2026-08-03 review).
  workspaceId: string,
  projectId?: string | null,
): Promise<{ data: ReportRegistryRow[]; error: QueryError }> {
  const client = supabase as RegistryQueryClientLike;
  const read = (columns: string) => readEveryPageAsResult<ReportRegistryRow, NonNullable<QueryError>>(
    async (from, to) => {
      const registry = client.from("reports").select(columns).eq("workspace_id", workspaceId);
      const scoped = projectId ? registry.eq("project_id", projectId) : registry;
      const { data, error } = await scoped
        .order("updated_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
      if (error) return { data: null, error };
      const rows = data as ReportRegistryRow[] | null;
      if (projectId && (!Array.isArray(rows) || rows.some((row) =>
        row?.workspace_id !== workspaceId || row.project_id !== projectId || !row.id
      ))) {
        return { data: null, error: { message: "The reports for this project could not be verified." } };
      }
      return { data: rows, error: null };
    },
    "The report registry read stopped before its last page.",
  );
  const primary = await read(REPORT_REGISTRY_COLUMNS_WITH_CAMPAIGN);
  if (primary.error && /column .* does not exist|schema cache/i.test(primary.error.message ?? "")) {
    const fallback = await read(REPORT_REGISTRY_COLUMNS);
    return { data: fallback.data ?? [], error: fallback.error };
  }
  return { data: primary.data ?? [], error: primary.error };
}

export async function loadReportAccess(supabase: unknown, reportId: string, userId: string) {
  const client = supabase as QueryClientLike;

  const { data: reportData, error: reportError } = await client
    .from("reports")
    .select(REPORT_ACCESS_COLUMNS)
    .eq("id", reportId)
    .maybeSingle();

  if (reportError) {
    return { report: null, membership: null, error: reportError };
  }

  const report = (reportData ?? null) as ReportAccessRow | null;
  if (!report) {
    return { report: null, membership: null, error: null };
  }

  const { data: membershipData, error: membershipError } = await client
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("workspace_id", report.workspace_id)
    .eq("user_id", userId)
    .maybeSingle();

  if (membershipError) {
    return { report, membership: null, error: membershipError };
  }

  return {
    report,
    membership: (membershipData ?? null) as ReportMembershipRow | null,
    error: null,
  };
}
