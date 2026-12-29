import { fundingAwardEndsWork, fundingDeadlineFacts, isFundingDecisionOutstanding } from "@/lib/operations/funding-decision-status";
import { awardRowObligationMet, milestoneObligationMetOn } from "@/lib/projects/award-obligation";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import { CLOSED_MILESTONE_STATUS } from "@/lib/work/deadlines";

import { parseDeadlineChange } from "./deadline-change-notice";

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

const subjectIds = (rows: readonly Row[], kinds: readonly string[], table: string) => [
  ...new Set(
    rows
      .filter((row) => kinds.includes(String(row.kind)) && row.subject_table === table && typeof row.subject_id === "string")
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
export async function loadMetObligationSubjects(client: unknown, rows: readonly Row[], todayFor: (workspaceId: string) => string): Promise<ReadonlySet<string>> {
  const db = client as FactClient;
  const days = new Map(rows.map((row) => [row.subject_id, todayFor(String(row.workspace_id))]));
  const awardIds = subjectIds(rows, ["award_obligation_due"], "funding_awards");
  const milestoneIds = subjectIds(rows, ["milestone_due"], "project_milestones");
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
    ...awards.filter((row) => awardRowObligationMet(row, days.get(row.id))).map((row) => `award_obligation_due:${row.id}`),
    ...milestones
      .filter((row) => row.milestone_type === "obligation" && (
        milestoneObligationMetOn(row, days.get(row.id)) ||
        (row.status === CLOSED_MILESTONE_STATUS && typeof row.actual_date === "string" && row.actual_date <= (days.get(row.id) ?? ""))
      ))
      .map((row) => `milestone_due:${row.id}`),
  ]);
}

/**
 * Whether a deadline had already passed when its record was entered. Entering
 * last year's grants for the file is not a reason to remind anyone of them.
 */
export function wasPastWhenEntered(deadline: string | null, enteredAt: string | null): boolean {
  if (!deadline || !enteredAt) return false;
  return Date.parse(deadline) < Date.parse(enteredAt);
}

const GRANT_DATE_KINDS = ["grant_deadline_changed", "grant_application_due", "grant_decision_due"];

/**
 * The grants behind stored reminders as they stand now, and the reminders to
 * leave out: completed work, a decision date since moved or cleared, and dates
 * already past on entry. Notices of changed dates stay.
 */
export async function loadGrantReminderFacts(
  client: unknown,
  rows: readonly Row[],
  timeZoneFor: (workspaceId: string) => string
): Promise<{ byId: ReadonlyMap<string, Row>; obsoleteIds: ReadonlySet<string> }> {
  const ids = subjectIds(rows, GRANT_DATE_KINDS, "funding_opportunities");
  if (ids.length === 0) return { byId: new Map(), obsoleteIds: new Set() };
  const grants = await readRows(() =>
    (client as FactClient).from("funding_opportunities").select("id, created_at, agency_name, closes_at, decision_due_at, opportunity_status, decision_state, has_source_backed_issuance, funding_awards(id)").in("id", ids)
  );
  const byId = new Map(grants.map((grant) => [String(grant.id), grant]));
  const obsoleteIds = new Set(
    rows
      .filter((row) => {
        if (row.subject_table !== "funding_opportunities" || !GRANT_DATE_KINDS.includes(String(row.kind))) return false;
        const grant = byId.get(String(row.subject_id));
        if (!grant) return false;
        const facts = fundingDeadlineFacts(grant);
        if (row.kind !== "grant_deadline_changed" && fundingAwardEndsWork(facts)) return true;
        if (row.kind === "grant_decision_due" && facts.opportunityStatus && facts.decisionState && !isFundingDecisionOutstanding(facts)) return true;
        // A decision reminder is stored under the UTC day of the date it was about.
        if (row.kind === "grant_decision_due" && grant.decision_due_at !== undefined && calendarDayOf(facts.decisionDueAt, "UTC") !== row.due_on) return true;
        const entered = grant.created_at;
        if (typeof entered !== "string") return false;
        if (row.kind === "grant_deadline_changed") {
          const change = parseDeadlineChange(String(row.body ?? ""));
          // A date that replaced or cleared another one is still news.
          return Boolean(change && !change.previousAt && wasPastWhenEntered(change.nextAt, entered));
        }
        const timeZone = timeZoneFor(String(row.workspace_id));
        const enteredOn = calendarDayOf(entered, timeZone);
        const dueOn = (row.kind === "grant_decision_due" && calendarDayOf(facts.decisionDueAt, timeZone)) || row.due_on;
        return typeof dueOn === "string" && enteredOn !== null && dueOn < enteredOn;
      })
      .map((row) => String(row.id))
  );
  return { byId, obsoleteIds };
}
