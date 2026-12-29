import { fundingAwardEndsWork, fundingClosing, fundingDeadlineFacts, isApplicationOutstanding, isFundingDecisionOutstanding } from "@/lib/operations/funding-decision-status";
import { FUNDING_AWARD_CLOSED_SPENDING_STATUS, fundingAwardObligationStanding } from "@/lib/programs/catalog";
import { awardRowObligationMet, MILESTONE_AWARD_SELECT, milestoneDateEnded } from "@/lib/projects/award-obligation";
import { SUBMITTAL_AWARD_SELECT } from "@/lib/projects/submittal-award";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";
import { calendarDayOf, formatLongMoment, formatRecordedMoment, UTC_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { CLOSED_DELIVERABLE_STATUS, CLOSED_MILESTONE_STATUS, isDeadlinePast, isDraftInvoice, SETTLED_INVOICE_STATUSES, SUBMITTAL_STATUSES_NOT_OURS, validTimeZone } from "@/lib/work/deadlines";

import { INSTANT, parseDeadlineChange } from "./deadline-change-notice";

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
type FactSelection = {
  in(column: string, values: readonly string[]): FactQuery & {
    order(column: string, options: { ascending: boolean }): { range(from: number, to: number): FactQuery };
  };
};
type FactClient = {
  from(table: string): { select(columns: string, options?: { count: "exact" }): FactSelection };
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

/** Only a complete view read can establish that an occurrence was retired. */
async function activeRows(ids: string[], query: () => FactSelection) {
  try {
    const { data, error } = await readEveryPageByIds<Row>(ids, async (batch, from, to) => {
      const result = await query().in("id", batch).order("id", { ascending: true }).range(from, to);
      if (!result.error && !Array.isArray(result.data)) throw new Error("Missing active dates");
      return result;
    },
      "The active dates could not all be read.", { exactCount: true });
    return error ? null : data;
  } catch {
    return null;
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
 * Whether the date behind a reminder was moved or cleared since. A reminder
 * about a plain day is stored under that day, and one about a moment under its
 * UTC day. A date that was not read says nothing.
 */
const dateMoved = (row: Row, date: unknown) => date !== undefined && calendarDayOf(text(date), "UTC") !== row.due_on;

/**
 * The awards behind stored reminders as they stand now, and the award and
 * project reminders the sweep would no longer send. Any date since moved or
 * cleared, and also: an obligation already met, a milestone of an award the
 * funder rescinded, an award closed before its date, an award whose money is
 * all spent, dates now kept by a reviewed award notice, a finished milestone or
 * deliverable, a packet sent, returned or accepted, and an invoice paid,
 * rejected or past its date as a draft. My Work leaves out the same records.
 */
export async function loadRecordReminderFacts(
  client: unknown,
  rows: readonly Row[],
  now: Date,
  todayFor: (workspaceId: string) => string,
  calendarFor: (workspaceId: string) => WorkspaceCalendar | null
): Promise<{ byId: ReadonlyMap<string, Row>; reports: ReadonlyMap<string, Row>; obsoleteIds: ReadonlySet<string> }> {
  const db = client as FactClient;
  const awardIds = subjectIds(rows, Object.keys(AWARD_DATE_COLUMNS), "funding_awards");
  const milestoneIds = subjectIds(rows, ["milestone_due"], "project_milestones");
  const deliverableIds = subjectIds(rows, ["deliverable_due"], "project_deliverables");
  const submittalIds = subjectIds(rows, ["submittal_due"], "project_submittals");
  const invoiceIds = subjectIds(rows, ["invoice_due"], "billing_invoice_records");
  const [awards, milestones, deliverables, submittals, invoices] = await Promise.all([
    awardIds.length
      ? readRows(() =>
          db.from("funding_awards").select("id, obligated_on, obligation_due_at, expenditure_deadline_at, spending_status, closure_basis, closed_at, current_handoff_revision_id, project_milestones(milestone_type, status, actual_date)").in("id", awardIds)
        )
      : [],
    activeRows(milestoneIds, () => db.from("active_project_milestones")
      .select(`id, milestone_type, status, target_date, actual_date, ${MILESTONE_AWARD_SELECT}`, { count: "exact" })),
    deliverableIds.length
      ? readRows(() => db.from("project_deliverables").select("id, status, due_date").in("id", deliverableIds))
      : [],
    activeRows(submittalIds, () => db.from("active_project_submittals")
      .select(`id, status, due_date, ${SUBMITTAL_AWARD_SELECT}`, { count: "exact" })),
    invoiceIds.length
      ? readRows(() => db.from("billing_invoice_records").select("id, status, due_date").in("id", invoiceIds))
      : [],
  ]);
  const byId = new Map(awards.map((award) => [String(award.id), award]));
  const recordsByKind = new Map(
    Object.entries({ milestone_due: milestones, deliverable_due: deliverables, submittal_due: submittals, invoice_due: invoices })
      .map(([kind, records]) => [kind, new Map((records ?? []).map((record) => [String(record.id), record]))])
  );
  const isObsolete = (row: Row): boolean => {
    const workspaceId = String(row.workspace_id);
    const today = todayFor(workspaceId);
    const records = recordsByKind.get(String(row.kind));
    if (records) {
      const record = records.get(String(row.subject_id));
      if (!record) {
        return (row.kind === "milestone_due" && milestones !== null && row.subject_table === "project_milestones") ||
          (row.kind === "submittal_due" && submittals !== null && row.subject_table === "project_submittals");
      }
      const status = text(record.status);
      if (dateMoved(row, row.kind === "milestone_due" ? record.target_date : record.due_date)) return true;
      if (row.kind === "milestone_due") return status === CLOSED_MILESTONE_STATUS || milestoneDateEnded(record, today);
      if (row.kind === "deliverable_due") return status === CLOSED_DELIVERABLE_STATUS;
      if (row.kind === "submittal_due") return SUBMITTAL_STATUSES_NOT_OURS.includes(status ?? "");
      return SETTLED_INVOICE_STATUSES.includes(status ?? "") || (isDraftInvoice(status) && isDeadlinePast(text(row.due_on), now, calendarFor(workspaceId)));
    }
    const dateColumn = AWARD_DATE_COLUMNS[String(row.kind)];
    const award = dateColumn ? byId.get(String(row.subject_id)) : undefined;
    if (!award) return false;
    if (award.current_handoff_revision_id) return true;
    if (row.kind === "award_expenditure_due" && award.spending_status === FUNDING_AWARD_CLOSED_SPENDING_STATUS) return true;
    if (row.kind === "award_obligation_due" && (
      awardRowObligationMet(award, today) || awardObligationStanding(award, now).state === "closed_before_deadline"
    )) return true;
    return dateMoved(row, award[dateColumn]);
  };
  return { byId, reports: recordsByKind.get("submittal_due")!, obsoleteIds: new Set(rows.filter(isObsolete).map((row) => String(row.id))) };
}

/**
 * Whether a deadline had already passed when its record was entered. Entering
 * last year's grants for the file is not a reason to remind anyone of them.
 */
export function wasPastWhenEntered(deadline: string | null, enteredAt: string | null): boolean {
  if (!deadline || !enteredAt) return false;
  return Date.parse(deadline) < Date.parse(enteredAt);
}

/**
 * Whether a stored application reminder is about this closing, for the sweep
 * and the inbox alike. It is stored under the closing's UTC day. Until December
 * 2026 it was stored under the workspace's own day at the time, which its text
 * names with the time zone, or before that with the exact time. For a text that
 * names neither, the workspace's current calendar answers, and without one
 * nothing shows that the date moved. A listing that gave only a day keeps that
 * day in every zone, so another day is another closing, except in an older text
 * that read this same listing as a moment.
 */
export function isApplicationReminderFor(row: Row, closesAt: string, calendar: WorkspaceCalendar | null): boolean {
  if (!dateMoved(row, closesAt)) return true;
  const body = text(row.body) ?? "";
  const toldInstant = new RegExp(INSTANT).exec(body)?.[0];
  if (toldInstant && Date.parse(toldInstant) === Date.parse(closesAt)) return true;
  // "Jan 4, 2027, 5:00 PM PST" is newer than the UTC day, so the day it is stored under is one, and it moved.
  if (/\b[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s[AP]M\b/.test(body)) return false;
  const told = /([A-Z][a-z]+ \d{1,2}, \d{4}) at \d{2}:\d{2} \(([^)]+)\)/.exec(body);
  // Its text names another day than the one it is stored under, so that is a UTC day, and it moved.
  if (told && told[1] !== formatRecordedMoment(text(row.due_on), UTC_TIME_ZONE)) return false;
  const timeZone = told ? validTimeZone(told[2]) : calendar?.timeZone;
  if (fundingClosing(closesAt) !== closesAt) return Boolean(told && timeZone && told[0] === formatLongMoment(closesAt, timeZone, told[2]));
  return !timeZone || calendarDayOf(closesAt, timeZone) === row.due_on;
}

// Read the journal, including changes whose notices the recipient has read.
// Comparing just the date would revive an old notice if a date changed back.
async function latestGrantChanges(client: FactClient, ids: string[]) {
  const latest = new Map<string, Row>();
  if (!ids.length) return latest;
  const { data, error } = await readEveryPageByIds<Row>(ids, async (batch, from, to) =>
    client.from("funding_opportunity_deadline_changes")
      .select("id, opportunity_id, deadline_field, changed_at", { count: "exact" })
      .in("opportunity_id", batch).order("id", { ascending: true }).range(from, to),
    "The grant date changes could not all be read.", { exactCount: true });
  if (error) return latest;
  for (const change of data ?? []) {
    const key = `${change.opportunity_id}:${change.deadline_field}`;
    const previous = latest.get(key);
    if (!previous || String(change.changed_at) > String(previous.changed_at)) latest.set(key, change);
  }
  return latest;
}

const GRANT_DATE_KINDS = ["grant_deadline_changed", "grant_application_due", "grant_decision_due"];

/**
 * The grants behind stored reminders as they stand now, and the reminders to
 * leave out: completed work, a call no longer pursued, a date since moved or
 * cleared, dates already past on entry, and a second reminder of one closing.
 * Keep the last change to each date until read.
 */
export async function loadGrantReminderFacts(
  client: unknown,
  rows: readonly Row[],
  calendarFor: (workspaceId: string) => WorkspaceCalendar | null,
  shownApplications: Set<string>
): Promise<{ byId: ReadonlyMap<string, Row>; obsoleteIds: ReadonlySet<string> }> {
  const ids = subjectIds(rows, GRANT_DATE_KINDS, "funding_opportunities");
  if (ids.length === 0) return { byId: new Map(), obsoleteIds: new Set() };
  const [latest, grants] = await Promise.all([
    latestGrantChanges(client as FactClient, subjectIds(rows, ["grant_deadline_changed"], "funding_opportunities")),
    readRows(() =>
      (client as FactClient).from("funding_opportunities").select("id, created_at, agency_name, closes_at, decision_due_at, opportunity_status, decision_state, has_source_backed_issuance, funding_awards(id)").in("id", ids)
    ),
  ]);
  const byId = new Map(grants.map((grant) => [String(grant.id), grant]));
  const obsoleteIds = new Set(
    rows
      .filter((row) => {
        if (row.subject_table !== "funding_opportunities" || !GRANT_DATE_KINDS.includes(String(row.kind))) return false;
        const grant = byId.get(String(row.subject_id));
        if (!grant) return false;
        const facts = fundingDeadlineFacts(grant);
        if (fundingAwardEndsWork(facts)) return true;
        if (row.kind === "grant_deadline_changed") {
          if (facts.opportunityStatus === "archived" || facts.decisionState === "skip" || facts.decisionState === "denied") return true;
          const change = parseDeadlineChange(String(row.body ?? ""));
          if (!change) return false;
          const closing = change.field === "closing";
          if (facts.opportunityStatus && facts.decisionState && !isFundingDecisionOutstanding(facts)
            && !(closing && isApplicationOutstanding(facts))) return true;
          const field = closing ? "closes_at" : "decision_due_at";
          const last = latest.get(`${grant.id}:${field}`);
          if (last && last.id !== row.deadline_change_id) return true;
          const current = grant[field];
          if (current === null && change.nextAt) return true;
          if (typeof current === "string" && (!change.nextAt || Date.parse(current) !== Date.parse(change.nextAt))) return true;
          return Boolean(!change.previousAt && typeof grant.created_at === "string" && wasPastWhenEntered(change.nextAt, grant.created_at));
        }
        if (row.kind === "grant_decision_due" && facts.opportunityStatus && facts.decisionState && !isFundingDecisionOutstanding(facts)) return true;
        if (row.kind === "grant_decision_due" && dateMoved(row, grant.decision_due_at)) return true;
        const calendar = calendarFor(String(row.workspace_id));
        const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
        if (row.kind === "grant_application_due") {
          if (facts.opportunityStatus && facts.decisionState && !isApplicationOutstanding(facts)) return true;
          if (grant.closes_at !== undefined && (!facts.closesAt || !isApplicationReminderFor(row, facts.closesAt, calendar))) return true;
          // One closing could be stored under two days when the workspace's time zone changed.
          if (shownApplications.has(String(row.subject_id))) return true;
          shownApplications.add(String(row.subject_id));
        }
        const entered = grant.created_at;
        if (typeof entered !== "string") return false;
        const enteredOn = calendarDayOf(entered, timeZone);
        const dueOn = calendarDayOf(row.kind === "grant_decision_due" ? facts.decisionDueAt : fundingClosing(facts.closesAt), timeZone) ?? row.due_on;
        return typeof dueOn === "string" && enteredOn !== null && dueOn < enteredOn;
      })
      .map((row) => String(row.id))
  );
  return { byId, obsoleteIds };
}
