import type { DeadlineSheetAward } from "@/lib/grants/deadline-sheet";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar, type LoadedWorkspaceCalendar } from "@/lib/time/workspace-calendar";

export const DEADLINE_SHEET_UNREADABLE = "The award records could not all be read, so no sheet was made. Try again.";

type AwardRow = {
  id: string;
  project_id: string;
  title: string;
  awarded_amount: number | string | null;
  match_amount: number | string | null;
  match_posture: string | null;
  currency_code: string | null;
  obligation_due_at: string | null;
  obligated_on: string | null;
  expenditure_deadline_at: string | null;
  spending_status: string | null;
  closure_basis: string | null;
  closed_at: string | null;
  risk_flag: string | null;
  latest_handoff_revision_id: string | null;
  current_handoff_revision_id: string | null;
  projects: { name: string } | Array<{ name: string }> | null;
};

type ObligationMilestoneRow = { id: string; funding_award_id: string | null; actual_date: string | null };

type ReadError = { message: string; code?: string | null };

export type DeadlineSheetData =
  | { ok: true; awards: DeadlineSheetAward[]; calendar: LoadedWorkspaceCalendar }
  | { ok: false; message: string; code: string | null };

/**
 * Every award in one workspace, or nothing. A missing award, a missing
 * obligation date or the wrong calendar would each print a wrong sheet, so any
 * failed or unfinished read refuses the whole of it. The caller passes its
 * signed-in client and the workspace it checked.
 */
export async function loadDeadlineSheetData(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string
): Promise<DeadlineSheetData> {
  const [awardsRead, milestonesRead, calendar] = await Promise.all([
    readEveryPageAsResult<AwardRow, ReadError>(
      (from, to) =>
        supabase
          .from("funding_awards")
          .select(
            "id, project_id, title, awarded_amount, match_amount, match_posture, currency_code, obligation_due_at, obligated_on, expenditure_deadline_at, spending_status, closure_basis, closed_at, risk_flag, latest_handoff_revision_id, current_handoff_revision_id, projects(name)"
          )
          .eq("workspace_id", workspaceId)
          .order("id", { ascending: true })
          .range(from, to),
      "funding awards have more rows than could be read"
    ),
    // An award whose obligation milestone is complete has met its date, as the
    // project's own page counts it, even when the award row has no date.
    readEveryPageAsResult<ObligationMilestoneRow, ReadError>(
      (from, to) =>
        supabase
          .from("project_milestones")
          .select("id, funding_award_id, actual_date, projects!inner(workspace_id)")
          .eq("projects.workspace_id", workspaceId)
          .eq("milestone_type", "obligation")
          .eq("status", "complete")
          .order("id", { ascending: true })
          .range(from, to),
      "obligation milestones have more rows than could be read"
    ),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);

  const error: ReadError | null = awardsRead.error
    ?? milestonesRead.error
    ?? (calendar.readError ? { message: calendar.readError } : null);
  if (error || !awardsRead.data || !milestonesRead.data) {
    return { ok: false, message: error?.message ?? "no rows were returned", code: error?.code ?? null };
  }

  const completedOn = new Map(milestonesRead.data.map((row) => [row.funding_award_id, row.actual_date]));
  const awards = awardsRead.data.map((row) => {
    const project = Array.isArray(row.projects) ? row.projects[0] : row.projects;
    return {
      id: row.id,
      projectId: row.project_id,
      projectName: project?.name ?? null,
      title: row.title,
      awardedAmount: row.awarded_amount,
      matchAmount: row.match_amount,
      matchPosture: row.match_posture,
      currencyCode: row.currency_code,
      obligationDueAt: row.obligation_due_at,
      obligatedOn: row.obligated_on ?? completedOn.get(row.id) ?? null,
      expenditureDeadlineAt: row.expenditure_deadline_at,
      spendingStatus: row.spending_status,
      closureBasis: row.closure_basis,
      closedAt: row.closed_at,
      riskFlag: row.risk_flag,
      hasConditions: Boolean(row.latest_handoff_revision_id || row.current_handoff_revision_id),
    };
  });
  return { ok: true, awards, calendar };
}
