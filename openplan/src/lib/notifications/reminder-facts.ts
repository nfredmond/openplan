import { awardRowObligationMet, withAwardObligation } from "@/lib/projects/award-obligation";
import { CLOSED_MILESTONE_STATUS } from "@/lib/work/deadlines";

/**
 * What the records behind stored reminders say now.
 *
 * A reminder is written once and never edited, so the record it names can move
 * on while it waits unread. An obligated award has no obligation deadline left,
 * and its reminder is not shown. A failed read keeps the reminder: not being
 * able to check is no reason to drop a deadline.
 */

type Row = Record<string, unknown>;
type FactQuery = PromiseLike<{ data: unknown; error: { message?: string | null } | null }>;
type FactClient = {
  from(table: string): { select(columns: string): { in(column: string, values: readonly string[]): FactQuery } };
};

const subjectIds = (rows: readonly Row[], kind: string, table: string) => [
  ...new Set(
    rows
      .filter((row) => row.kind === kind && row.subject_table === table && typeof row.subject_id === "string")
      .map((row) => String(row.subject_id))
  ),
];

async function readRows(query: () => FactQuery): Promise<Row[]> {
  try {
    const { data, error } = await query();
    return error ? [] : ((data ?? []) as Row[]);
  } catch {
    return [];
  }
}

/** The stored reminders whose obligation is already met: the subject ids to leave out. */
export async function loadMetObligationSubjects(client: unknown, rows: readonly Row[]): Promise<ReadonlySet<string>> {
  const db = client as FactClient;
  const awardIds = subjectIds(rows, "award_obligation_due", "funding_awards");
  const milestoneIds = subjectIds(rows, "milestone_due", "project_milestones");
  const [awards, milestones] = await Promise.all([
    awardIds.length
      ? readRows(() =>
          db.from("funding_awards").select("id, obligated_on, project_milestones(milestone_type, status, actual_date)").in("id", awardIds)
        )
      : [],
    milestoneIds.length
      ? readRows(() =>
          db.from("project_milestones").select("id, milestone_type, status, actual_date, funding_awards(obligated_on)").in("id", milestoneIds)
        )
      : [],
  ]);
  return new Set([
    ...awards.filter(awardRowObligationMet).map((row) => `award_obligation_due:${row.id}`),
    ...milestones
      .filter((row) => row.milestone_type === "obligation" && withAwardObligation(row).status === CLOSED_MILESTONE_STATUS)
      .map((row) => `milestone_due:${row.id}`),
  ]);
}
