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

/** The name of the award a submittal row carries as `funding_awards(title)`, or null when it names none. */
export function submittalAwardTitle(submittal: {
  funding_award_id?: unknown;
  funding_awards?: unknown;
}): string | null {
  if (!submittal.funding_award_id) return null;
  const award = Array.isArray(submittal.funding_awards) ? submittal.funding_awards[0] : submittal.funding_awards;
  return (award as { title?: string } | null | undefined)?.title ?? "name unavailable";
}
