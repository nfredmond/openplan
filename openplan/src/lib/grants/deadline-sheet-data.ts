import type { DeadlineSheetAward } from "@/lib/grants/deadline-sheet";
import { awardRowObligationMetOn } from "@/lib/projects/award-obligation";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar, todayIn, type LoadedWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { awardIssuance, awardMoneyCurrency, CURRENT_TERMS_SELECT, type ComparableAward } from "@/lib/grants/award-handoff";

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
  current_terms: ComparableAward["current_terms"];
  project_milestones: unknown;
  projects: { name: string } | Array<{ name: string }> | null;
};

type ReadError = { message: string; code?: string | null };

export type DeadlineSheetData =
  | { ok: true; awards: DeadlineSheetAward[]; calendar: LoadedWorkspaceCalendar }
  | { ok: false; message: string; code: string | null };

/**
 * Every award in one workspace, or nothing. A missing award or the wrong
 * calendar would each print a wrong sheet, so any failed or unfinished read
 * refuses the whole of it. The caller passes its signed-in client and the
 * workspace it checked.
 */
export async function loadDeadlineSheetData(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string
): Promise<DeadlineSheetData> {
  const [awardsRead, calendar] = await Promise.all([
    readEveryPageAsResult<AwardRow, ReadError>(
      (from, to) =>
        supabase
          .from("funding_awards")
          .select(
            `id, project_id, title, awarded_amount, match_amount, match_posture, currency_code, obligation_due_at, obligated_on, expenditure_deadline_at, spending_status, closure_basis, closed_at, risk_flag, latest_handoff_revision_id, current_handoff_revision_id, project_milestones(milestone_type, status, actual_date), projects(name), ${CURRENT_TERMS_SELECT}`
          )
          .eq("workspace_id", workspaceId)
          .order("id", { ascending: true })
          .range(from, to),
      "funding awards have more rows than could be read"
    ),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);

  const error: ReadError | null = awardsRead.error ?? (calendar.readError ? { message: calendar.readError } : null);
  if (error || !awardsRead.data) {
    return { ok: false, message: error?.message ?? "no rows were returned", code: error?.code ?? null };
  }

  // A rescinded award listed as open would be a wrong sheet, so its terms must be read.
  if (awardsRead.data.some((row) => awardIssuance(row) === "unread")) {
    return { ok: false, message: "the current terms of an award could not be read", code: null };
  }

  const today = todayIn(calendar.timeZone);
  const awards = awardsRead.data.map((row): DeadlineSheetAward => {
    const project = Array.isArray(row.projects) ? row.projects[0] : row.projects;
    return {
      id: row.id,
      projectId: row.project_id,
      projectName: project?.name ?? null,
      title: row.title,
      awardedAmount: row.awarded_amount,
      matchAmount: row.match_amount,
      matchPosture: row.match_posture,
      currencyCode: awardMoneyCurrency(row),
      obligationDueAt: row.obligation_due_at,
      // The award's own date, or its completed obligation milestone's: the
      // rule My Work and the reminder email use.
      obligatedOn: awardRowObligationMetOn(row, today),
      expenditureDeadlineAt: row.expenditure_deadline_at,
      spendingStatus: row.spending_status,
      closureBasis: row.closure_basis,
      closedAt: row.closed_at,
      riskFlag: row.risk_flag,
      rescinded: awardIssuance(row) === "rescinded",
      conditions: row.current_handoff_revision_id ? "current" : row.latest_handoff_revision_id ? "pending" : null,
    };
  });
  return { ok: true, awards, calendar };
}
