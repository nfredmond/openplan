import { fundingAwardEndsWork, fundingDeadlineFacts, isFundingDecisionOutstanding } from "@/lib/operations/funding-decision-status";
import { FUNDING_AWARD_CLOSED_SPENDING_STATUS, fundingAwardObligationStanding } from "@/lib/programs/catalog";
import { awardRowObligationMet, MILESTONE_AWARD_SELECT, milestoneDateEnded } from "@/lib/projects/award-obligation";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import { CLOSED_MILESTONE_STATUS, isDraftInvoice, SETTLED_INVOICE_STATUSES, SUBMITTAL_STATUSES_NOT_OURS } from "@/lib/work/deadlines";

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

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/** `fundingAwardObligationStanding` for an award row as the database returns it. */
export function awardObligationStanding(award: Row, now: Date) {
  return fundingAwardObligationStanding(
    {
      spendingStatus: text(award.spending_status),
      closureBasis: text(award.closure_basis),
      closedAt: text(award.closed_at),
      obligationDueAt: text(award.obligation_due_at),
    },
    now
  );
}

/** The date column each award reminder was about. */
const AWARD_DATE_COLUMNS: Readonly<Record<string, string>> = {
  award_obligation_due: "obligation_due_at",
  award_expenditure_due: "expenditure_deadline_at",
};

/**
 * The awards behind stored reminders as they stand now, and the reminders to
 * leave out: an obligation already met, a milestone of an award the funder rescinded, an award closed before its date, an
 * award whose money is all spent, dates now kept by a reviewed award notice, or
 * a date since moved or cleared. My Work leaves out the same awards. So does a
 * submittal reminder once the packet is sent, returned or accepted, and an
 * invoice reminder once it is paid or rejected, or its date passes as a draft.
 */
export async function loadAwardReminderFacts(
  client: unknown,
  rows: readonly Row[],
  todayFor: (workspaceId: string) => string
): Promise<{ byId: ReadonlyMap<string, Row>; obsoleteIds: ReadonlySet<string> }> {
  const db = client as FactClient;
  const awardIds = subjectIds(rows, Object.keys(AWARD_DATE_COLUMNS), "funding_awards");
  const milestoneIds = subjectIds(rows, ["milestone_due"], "project_milestones");
  const submittalIds = subjectIds(rows, ["submittal_due"], "project_submittals");
  const invoiceIds = subjectIds(rows, ["invoice_due"], "billing_invoice_records");
  const [awards, milestones, submittals, invoices] = await Promise.all([
    awardIds.length
      ? readRows(() =>
          db.from("funding_awards").select("id, obligated_on, obligation_due_at, expenditure_deadline_at, spending_status, closure_basis, closed_at, current_handoff_revision_id, project_milestones(milestone_type, status, actual_date)").in("id", awardIds)
        )
      : [],
    milestoneIds.length
      ? readRows(() =>
          db.from("project_milestones").select(`id, milestone_type, status, actual_date, ${MILESTONE_AWARD_SELECT}`).in("id", milestoneIds)
        )
      : [],
    submittalIds.length
      ? readRows(() => db.from("project_submittals").select("id, status").in("id", submittalIds))
      : [],
    invoiceIds.length
      ? readRows(() => db.from("billing_invoice_records").select("id, status").in("id", invoiceIds))
      : [],
  ]);
  const byId = new Map(awards.map((award) => [String(award.id), award]));
  const milestoneById = new Map(milestones.map((milestone) => [String(milestone.id), milestone]));
  const settledSubmittalIds = new Set(
    submittals.filter((packet) => SUBMITTAL_STATUSES_NOT_OURS.includes(String(packet.status))).map((packet) => String(packet.id))
  );
  const invoiceStatusById = new Map(invoices.map((invoice) => [String(invoice.id), text(invoice.status)]));
  const isObsolete = (row: Row): boolean => {
    if (row.kind === "submittal_due") return settledSubmittalIds.has(String(row.subject_id));
    const today = todayFor(String(row.workspace_id));
    if (row.kind === "invoice_due") {
      const status = invoiceStatusById.get(String(row.subject_id));
      if (status === undefined) return false;
      return SETTLED_INVOICE_STATUSES.includes(status ?? "") || (isDraftInvoice(status) && String(row.due_on) < today);
    }
    const milestone = row.kind === "milestone_due" ? milestoneById.get(String(row.subject_id)) : undefined;
    if (milestone) {
      return milestoneDateEnded(milestone, today) || (milestone.milestone_type === "obligation" &&
        milestone.status === CLOSED_MILESTONE_STATUS && typeof milestone.actual_date === "string" && milestone.actual_date <= today);
    }
    const dateColumn = AWARD_DATE_COLUMNS[String(row.kind)];
    const award = dateColumn ? byId.get(String(row.subject_id)) : undefined;
    if (!award) return false;
    if (award.current_handoff_revision_id) return true;
    if (row.kind === "award_expenditure_due" && award.spending_status === FUNDING_AWARD_CLOSED_SPENDING_STATUS) return true;
    if (row.kind === "award_obligation_due" && (
      awardRowObligationMet(award, today) || awardObligationStanding(award, new Date()).state === "closed_before_deadline"
    )) return true;
    // An award reminder is stored under the UTC day of the date it was about.
    const date = award[dateColumn];
    return date !== undefined && calendarDayOf(text(date), "UTC") !== row.due_on;
  };
  return { byId, obsoleteIds: new Set(rows.filter(isObsolete).map((row) => String(row.id))) };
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
