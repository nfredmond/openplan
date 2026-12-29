import { readDecision } from "@/lib/projects/meeting-date";
import { buildProjectPortfolioSummary, type ProjectPortfolioRow } from "@/lib/projects/portfolio";
import { loadProjectPortfolioInputs } from "@/lib/projects/portfolio-queries";
import type { StatusReportDecision } from "@/lib/projects/status-report";
import type { createClient } from "@/lib/supabase/server";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { todayInWorkspace, type LoadedWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { ReadFailureLog } from "@/lib/ui/read-failures";

/** The most projects one report covers. Past it the report is refused, never cut. */
export const STATUS_REPORT_MAX_PROJECTS = 500;

export const STATUS_REPORT_UNREADABLE = "The project list could not be read, so no report was made. Try again.";

type ProjectRow = {
  id: string;
  name: string;
  status: string;
  delivery_phase: string;
  updated_at: string;
};

export type ProjectStatusReport =
  | {
      state: "ready";
      rows: ProjectPortfolioRow[];
      calendar: LoadedWorkspaceCalendar & { today: string };
      /** Records behind some columns that could not be read. */
      reads: ReadFailureLog;
    }
  | { state: "unreadable"; code: string | null }
  | { state: "over_limit"; projectCount: number };

export function statusReportOverLimit(projectCount: number): string {
  return `This report covers up to ${STATUS_REPORT_MAX_PROJECTS} projects. This workspace has ${projectCount.toLocaleString("en-US")}, so no report was made.`;
}

/**
 * Every project in one workspace with the Projects table's own figures. The
 * caller passes its signed-in client and the workspace it checked.
 */
export async function loadProjectStatusReport(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string,
  now: Date = new Date()
): Promise<ProjectStatusReport> {
  const [projectsRead, calendar] = await Promise.all([
    readEveryPageAsResult<ProjectRow, { message: string; code?: string | null }>(
      (from, to) =>
        supabase
          .from("projects")
          .select("id, name, status, delivery_phase, updated_at")
          .eq("workspace_id", workspaceId)
          .order("id", { ascending: true })
          .range(from, to),
      "the project list has more rows than could be read"
    ),
    todayInWorkspace(supabase, workspaceId, now),
  ]);
  if (projectsRead.error || !projectsRead.data) {
    return { state: "unreadable", code: projectsRead.error?.code ?? null };
  }

  const projects = projectsRead.data.map((project) => ({
    id: project.id,
    name: project.name,
    status: project.status,
    deliveryPhase: project.delivery_phase,
    updatedAt: project.updated_at,
  }));
  if (projects.length > STATUS_REPORT_MAX_PROJECTS) {
    return { state: "over_limit", projectCount: projects.length };
  }

  const inputs = await loadProjectPortfolioInputs(supabase, {
    workspaceId,
    projectIds: projects.map((project) => project.id),
    maxProjects: STATUS_REPORT_MAX_PROJECTS,
  });
  // A record type read only in part leaves its columns blank, so the report names it too.
  const { deliverables, milestones, submittals, projectInvoices, spendEntries, billedLines } = inputs;
  for (const [label, lane] of Object.entries({
    "project deliverables": deliverables,
    "project milestones": milestones,
    "project submittals": submittals,
    "project invoices": projectInvoices,
    "project spend ledgers": spendEntries,
    "client invoices billed to these projects": billedLines,
  })) {
    if (lane.outcome.truncated) inputs.reads.check(label, { error: { message: "more rows than could be read" } });
  }
  const { rows } = buildProjectPortfolioSummary({ projects, inputs, now, calendar });
  return { state: "ready", rows, calendar, reads: inputs.reads };
}

type DecisionRow = {
  impact_summary: string | null;
  id: string;
  title: string;
  status: string;
  decided_at: string | null;
  projects: { id: string; name: string } | Array<{ id: string; name: string }>;
};

/** Every project decision in the workspace, or the error when they could not all be read. */
export async function loadStatusReportDecisions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string
): Promise<{ decisions: StatusReportDecision[] | null; error: { message: string } | null }> {
  const { data, error } = await readEveryPageAsResult<DecisionRow>(
    (from, to) =>
      supabase
        .from("project_decisions")
        .select("id, title, status, impact_summary, decided_at, projects!inner(id, name, workspace_id)")
        .eq("projects.workspace_id", workspaceId)
        .order("id", { ascending: true })
        .range(from, to),
    "project decisions have more rows than could be read"
  );
  if (error || !data) return { decisions: null, error: error ?? { message: "no rows were returned" } };
  const decisions = data.map((row) => {
    const project = Array.isArray(row.projects) ? row.projects[0] : row.projects;
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      decidedAt: readDecision(row).decided_at,
      projectId: project.id,
      projectName: project.name,
    };
  });
  return { decisions, error: null };
}
