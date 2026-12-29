import { isRescindedAward } from "@/lib/grants/award-handoff";

/**
 * Which award a submittal went out under.
 *
 * The planner names it. The award has to sit on the same project and in the
 * same workspace, which no database constraint checks, so both record routes
 * ask here before they write it. Null when the award may be saved.
 */
type AwardReader = { from: (table: string) => unknown };

type AwardQuery = {
  select: (columns: string) => AwardQuery;
  eq: (column: string, value: string) => AwardQuery;
  maybeSingle: () => PromiseLike<{ data: { id: string } | null; error: { message: string } | null }>;
};

export async function submittalAwardRefusal(
  supabase: AwardReader,
  project: { id: string; workspace_id: string },
  awardId: string
): Promise<{ status: number; error: string } | null> {
  const { data, error } = await (supabase.from("funding_awards") as AwardQuery)
    .select("id")
    .eq("id", awardId)
    .eq("project_id", project.id)
    .eq("workspace_id", project.workspace_id)
    .maybeSingle();
  if (error) return { status: 503, error: "The award could not be checked. Try again." };
  return data ? null : { status: 400, error: "Choose an award recorded on this project." };
}

/** Add this to every submittal read that names the award. It holds `CURRENT_TERMS_SELECT`, written out so the column check can read it. */
export const SUBMITTAL_AWARD_SELECT =
  "funding_awards(title, current_handoff_revision_id, current_terms:funding_award_handoff_revisions!funding_awards_current_handoff_revision_id_id_project_id_w_fkey(state:terms->issuanceDisposition->>state))";

type SubmittalAward = { funding_award_id?: unknown; funding_awards?: unknown };

function submittalAward(submittal: SubmittalAward) {
  const award = Array.isArray(submittal.funding_awards) ? submittal.funding_awards[0] : submittal.funding_awards;
  return award as (Parameters<typeof isRescindedAward>[0] & { title?: string }) | null | undefined;
}

/**
 * Whether the funder rescinded the submittal's award. Its due date still counts:
 * a final report can be owed after a rescission, and only the agency can say it
 * is not, by withdrawing it in the award's terms. So it stays listed, and marked.
 */
export function submittalAwardRescinded(submittal: SubmittalAward): boolean {
  return isRescindedAward(submittalAward(submittal) ?? {});
}

/** The name of the award a submittal row carries, saying when the funder rescinded it, or null when it names none. */
export function submittalAwardTitle(submittal: SubmittalAward): string | null {
  if (!submittal.funding_award_id) return null;
  const title = submittalAward(submittal)?.title ?? "name unavailable";
  return submittalAwardRescinded(submittal) ? `${title} (rescinded)` : title;
}
