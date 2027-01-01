import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { readReimbursementPage } from "@/lib/invoicing/reimbursement-page";
import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { awardRowObligationMet, MILESTONE_AWARD_SELECT, milestoneDateEnded, unsettledObligationFilter } from "@/lib/projects/award-obligation";
import { SUBMITTAL_AWARD_SELECT, submittalAwardRescinded } from "@/lib/projects/submittal-award";
/**
 * THE DAILY DEADLINE SWEEP — the one place OpenPlan tells a planner that
 * something is due.
 *
 * Nathaniel's decision (2026-08-11): one digest per person per day, covering
 * everything due within a week plus everything already overdue; in-app always,
 * email as well when a transport is configured.
 *
 * ================================================== WHAT THIS MODULE IS NOT
 *
 * It does NOT decide what "overdue" means. That lives in `@/lib/work/deadlines`
 * — the module extracted precisely because the same shaping had grown twice and
 * a third copy is how a milestone reads as overdue on one screen and upcoming on
 * another. `isDeadlinePast` is imported and asked, with the workspace's calendar; the
 * only thing this file adds is the WINDOW (seven days ahead), which is a
 * question about reminders, not about lateness.
 *
 * It does not decide who is on a team either: `loadWorkspaceRoster` does, with
 * the service role behind its own caller-membership check, because
 * `members_read_own` makes an RLS roster read return exactly one row. The sweep
 * NEVER reads `workspace_members` itself.
 *
 * ============================== HOW A SERVICE-ROLE SWEEP STAYS AUTHORIZED
 *
 * A cron has no signed-in caller, so there is nobody for the roster helper's
 * membership check to be about — and the temptation is to read the roster
 * "as the system" and be done. This module does not: for each workspace it
 * asks the roster ON BEHALF OF a candidate recipient it found on that
 * workspace's own rows, and takes the first one the helper accepts. Every
 * roster this sweep sees is therefore one that a real member of that workspace
 * would have been allowed to see, and the check that establishes it is the
 * helper's own rather than a second copy written here.
 *
 * It also gets a needed answer for free. A recipient the helper REFUSES
 * (`caller_not_member`) is someone who has left, and a departed member's
 * assignment is nobody's to-do list (`assigneeCountsAsUnassigned`). They are
 * skipped and counted, never mailed.
 *
 * ====================================================== IDEMPOTENCY, EXACTLY
 *
 * The service-only batch RPC uses targetless ON CONFLICT DO NOTHING and
 * classifies every request. Only rows actually inserted form the digest.
 * The email uses those rows, rather than the candidate list. A second run on
 * the same day inserts nothing and sends nothing, and the guarantee is a
 * database constraint rather than a timestamp comparison somebody has to keep
 * getting right. {@link WORK_NOTIFICATION_IDEMPOTENCY_COLUMNS} is pinned
 * against the migration's index by `work-notification-sweep.test.ts`.
 *
 * ================================================ THE OUTBOX ROW IS ALWAYS
 *
 * Email goes out through `enqueueEmail`, which writes the
 * `engagement_email_outbox` row BEFORE it attempts delivery and marks it
 * `skipped` when no transport is configured — the honest $0 default. This
 * module therefore never touches that table by name; the reader-inventory guard
 * confines it to one module and this one reaches it through the export. The
 * `campaign_id` is NULL, which that column has allowed since 20260722000009:
 * a deadline digest is not a public-engagement broadcast and must not be
 * attributed to a campaign.
 *
 * A row with NO email address (the auth lookup failed) is reported as
 * `emailUnavailable`, never as a delivery.
 *
 * ================ NO ASSISTANT ACTION WAS REGISTERED. Refused, argued here.
 *
 * The standing rule is that every new write capability gets an action-registry
 * entry when it ships, so the eventual agentic layer is a switch and not a
 * retrofit. Two writes land in this lane and both are refused, for reasons a
 * future session should inherit rather than re-derive:
 *
 * RUNNING THE SWEEP is refused, and the payload shape is exactly why it LOOKS
 * safe: there is no payload at all. But the id test is a PROXY for "the model
 * authors nothing consequential", and what this authors is an EMAIL TO EVERY
 * PLANNER IN A WORKSPACE. An agent that can run it can run it repeatedly — the
 * idempotency index stops a second run on the same DAY, and stops nothing on
 * the next one — and an agent working a queue of overdue items has a standing
 * incentive to prompt people about them, which is the completion-signal shape
 * that refused the RTP band assignment. Reminders are a scheduled fact about
 * dates, not a lever. It stays a cron.
 *
 * MARKING A REMINDER READ is refused for the opposite reason: it is too small
 * to be worth an entry, and it is not too small to be harmful. `is_read` is the
 * record that a PERSON has seen a deadline; an agent that clears it removes the
 * one signal that says nobody has looked, and it does so on a row whose whole
 * purpose is to prove somebody was told. Agent proposes, evidence decides —
 * and being told is evidence.
 *
 * SETTING AN AWARD'S LAPSE DATE (2026-08-12, the seventh source below) is
 * refused too: it is a term of an executed funding agreement, recorded nowhere
 * OpenPlan can read, and a plausible wrong date is indistinguishable from a
 * correct one on an approval sheet. All three refusals are now EXECUTABLE, in
 * `src/test/refused-award-deadline-actions-stay-refused.test.ts` — prose in a
 * header is a convention, and every convention only written down has been
 * violated at least once.
 */

import {
  buildAwardDrawdownLedger,
  toDrawdownInvoiceRead,
  type AwardDrawdownLedger,
  type DrawdownInvoiceLike,
} from "@/lib/invoicing/drawdown-ledger";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";
import {
  MEASURE_CLAIM_AWAITING_DECISION_STATUSES,
  MEASURE_CLAIM_STATUSES,
  MEASURE_CLAIM_SWEEP_COLUMNS,
} from "@/lib/measures/claims";
import { parseWorkspaceHomeGeography, resolveJurisdiction } from "@/lib/workspaces/home-geography";
import { buildInvoiceTriageHref } from "@/lib/invoicing/triage-links";
import { GRANT_DECISION_LABEL, fundingClosing, fundingClosingText, fundingDeadlineFacts, isApplicationOutstanding, isFundingDecisionOutstanding } from "@/lib/operations/funding-decision-status";
import { awardSpendByDue } from "@/lib/my-work/sources";
import { ID_FILTER_BATCH_SIZE, inBatches, readEveryPage, readEveryPageByIds, type PagedReadPage } from "@/lib/supabase/paged-read";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import {
  CLOSED_DELIVERABLE_STATUS,
  CLOSED_MILESTONE_STATUS,
  formatWorkDeadlineDate,
  isDeadlinePast,
  isDraftInvoice,
  isInvoiceOverdue,
  SETTLED_INVOICE_STATUSES,
  SUBMITTAL_STATUSES_NOT_OURS,
} from "@/lib/work/deadlines";
import {
  isOnRoster,
  loadWorkspaceRoster,
  WORKSPACE_ROSTER_LIMIT,
  type RosterMember,
  type RosterServiceClient,
  type WorkspaceRosterResult,
} from "@/lib/workspaces/roster";

import { addDays } from "@/lib/dashboard/coming-up";
import {
  calendarDayOf,
  formatRecordedMoment,
  isTimestampPast,
  latestTodayAnywhere,
  resolveWorkspaceTimeZone,
  type WorkspaceCalendar,
  todayIn,
  UTC_TIME_ZONE,
} from "@/lib/time/workspace-calendar";

import { enqueueEmail } from "./engagement";
import { describeDeadlineChange, parseDeadlineChange, withReadableTimes } from "./deadline-change-notice";
import { awardObligationStanding, isApplicationReminderFor, loadRecordReminderFacts, loadGrantReminderFacts, wasPastWhenEntered } from "./reminder-facts";
import { formatMoney } from "@/lib/money/format";
import { REMINDER_KIND_LABELS } from "./reminder-kinds";
import {
  DEFAULT_REMINDER_ADVANCE_DAYS,
  parseReminderPreference,
  type WorkspaceReminderPreference,
} from "./reminder-preferences";

/**
 * The `kind` vocabulary, matching the CHECK constraint as the migration corpus
 * leaves it — 20260811000007 created six, 20260812000010 added the seventh,
 * 20260812000013 the eighth; 20261018000001 adds application reminders and recorded changes.
 */
export const WORK_NOTIFICATION_KINDS = [
  "deliverable_due",
  "milestone_due",
  "submittal_due",
  "invoice_due",
  "grant_decision_due",
  "grant_application_due",
  "grant_deadline_changed",
  "award_obligation_due",
  "award_expenditure_due",
  "measure_claim_review_due",
] as const;

export type WorkNotificationKind = (typeof WORK_NOTIFICATION_KINDS)[number];
export type WorkReminderKind = Exclude<WorkNotificationKind, "grant_deadline_changed">;

/**
 * The full reminder identity enforced after activation. The batch RPC handles
 * both indexes without choosing an arbiter. An opposite kind suppressed by the
 * old key is explicitly deferred; a same-kind duplicate is already present.
 */
export const WORK_NOTIFICATION_IDEMPOTENCY_COLUMNS = [
  "subject_table",
  "subject_id",
  "recipient_user_id",
  "due_on",
  "kind",
] as const;

/** How far ahead a reminder looks. Everything already overdue is included regardless. */
export const WORK_DEADLINE_HORIZON_DAYS = 7;

/** Reminders per write, so a long backlog is not one very large request. */
const REMINDER_WRITE_BATCH = 500;

/** A record left out once would be left out every day, so no sweep read has a page ceiling. */
const TO_THE_END = { untilEnd: true };

export type WorkNotificationRow = {
  workspace_id: string;
  recipient_user_id: string;
  kind: WorkReminderKind;
  subject_table: string;
  subject_id: string;
  project_id: string | null;
  due_on: string;
  title: string;
  body: string;
};

/** Exact nested outcome fields; the scalar RPC has no table projection. */
export const WORK_NOTIFICATION_WRITE_COLUMNS =
  "workspace_id, recipient_user_id, kind, subject_table, subject_id, project_id, due_on, title, body, classification, blocking_kind";
export const WORK_NOTIFICATION_WRITE_PROTOCOL = "work_reminder_batch_v1";

type ReminderWriteOutcome = WorkNotificationRow & {
  classification: "inserted" | "duplicate" | "deferred_old_key";
  blocking_kind: WorkReminderKind | null;
};

export type DeferredWorkReminder = Pick<WorkNotificationRow,
  "workspace_id" | "recipient_user_id" | "kind" | "subject_table" | "subject_id" | "due_on"
> & { blockingKind: WorkReminderKind };

function reminderIdentity(row: WorkNotificationRow): string {
  return JSON.stringify([row.workspace_id, row.subject_table, row.subject_id, row.recipient_user_id, row.due_on, row.kind]);
}

/** Refuse incomplete, duplicated, foreign or altered response rows before counting or sending. */
function readReminderWriteOutcomes(data: unknown, requested: readonly WorkNotificationRow[]): ReminderWriteOutcome[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("The reminder write returned an invalid scalar envelope.");
  const envelope = data as Record<string, unknown>;
  const envelopeFields = ["protocol", "requested_count", "inserted_count", "duplicate_count", "deferred_count", "outcomes"];
  const countFields = ["requested_count", "inserted_count", "duplicate_count", "deferred_count"] as const;
  if (Object.keys(envelope).length !== envelopeFields.length || envelopeFields.some((field) => !Object.hasOwn(envelope, field)) ||
    envelope.protocol !== WORK_NOTIFICATION_WRITE_PROTOCOL || countFields.some((field) =>
      typeof envelope[field] !== "number" || !Number.isSafeInteger(envelope[field]) || (envelope[field] as number) < 0)) {
    throw new Error("The reminder write returned an invalid envelope protocol or count.");
  }
  const counts = {
    requested: envelope.requested_count as number, inserted: envelope.inserted_count as number,
    duplicate: envelope.duplicate_count as number, deferred: envelope.deferred_count as number,
  };
  if (counts.requested !== requested.length || counts.inserted + counts.duplicate + counts.deferred !== counts.requested) {
    throw new Error("The reminder write returned inconsistent envelope counts.");
  }
  const rows = envelope.outcomes;
  const expected = new Map(requested.map((row) => [reminderIdentity(row), row]));
  if (expected.size !== requested.length || !Array.isArray(rows) || rows.length !== requested.length) {
    throw new Error("The reminder write returned an incomplete or ambiguous batch classification.");
  }
  const fields = WORK_NOTIFICATION_WRITE_COLUMNS.split(", ");
  const seen = new Set<string>();
  const outcomes = rows.map((value: unknown): ReminderWriteOutcome => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The reminder write returned an invalid row.");
    const row = value as Record<string, unknown>;
    if (Object.keys(row).length !== fields.length || fields.some((field) => !Object.hasOwn(row, field))) {
      throw new Error("The reminder write returned an invalid projection.");
    }
    const original = expected.get(JSON.stringify([row.workspace_id, row.subject_table, row.subject_id, row.recipient_user_id, row.due_on, row.kind]));
    if (!original || seen.has(reminderIdentity(original)) ||
      (Object.keys(original) as Array<keyof WorkNotificationRow>).some((field) => row[field] !== original[field])) {
      throw new Error("The reminder write returned a duplicate, foreign or altered identity or fact.");
    }
    const classification = row.classification;
    const blocker = WORK_NOTIFICATION_KINDS.find((kind): kind is WorkReminderKind => kind !== "grant_deadline_changed" && kind === row.blocking_kind);
    if (classification !== "inserted" && classification !== "duplicate" && classification !== "deferred_old_key") {
      throw new Error("The reminder write returned an invalid conflict classification.");
    }
    if (classification === "deferred_old_key" ? !blocker || blocker === original.kind : row.blocking_kind !== null) {
      throw new Error("The reminder write returned an invalid conflict classification.");
    }
    seen.add(reminderIdentity(original));
    return { ...original, classification, blocking_kind: blocker ?? null };
  });
  if (outcomes.filter((row) => row.classification === "inserted").length !== counts.inserted ||
    outcomes.filter((row) => row.classification === "duplicate").length !== counts.duplicate ||
    outcomes.filter((row) => row.classification === "deferred_old_key").length !== counts.deferred) {
    throw new Error("The reminder write returned counts that disagree with its outcomes.");
  }
  return outcomes;
}

/**
 * A candidate before the roster has been consulted. `needsReview` marks a
 * closed award whose obligation deadline a person must check: it is listed for
 * review, never counted as overdue or as due.
 */
type Candidate = WorkNotificationRow & {
  isOverdue: boolean;
  needsReview?: boolean;
  /**
   * The day the reminder names, when it is not `due_on`. A grant or an award
   * date is said on the workspace's calendar but stored under its UTC day:
   * `due_on` is part of the reminder's identity, and a day that moved with the
   * workspace's time zone, or with one failed calendar read, would send it again.
   */
  dueDay?: string;
  /** The record's other date, in words. The body already says it; the email line repeats it. */
  otherDate?: string | null;
};

export type WorkSweepSourceOutcome = {
  /** Rows the database returned. */
  scanned: number;
  /** Of those, rows that became a notification candidate. */
  candidates: number;
  /** The source needs a migration or the separate reminder-kind activation. */
  pending: boolean;
  failed: boolean;
  message: string | null;
  /**
   * A source that needs a SECOND read (see `loadContext`) could not get it, so
   * its reminders went out without the figure that read would have carried.
   * Reported rather than absorbed, for the same reason
   * `workspaceNamesUnavailable` is: the reminder is worth more than its
   * detail, and a swallowed read is how a page starts stating things nobody
   * established. False for every source that needs no second read.
   */
  contextUnavailable: boolean;
};

export type WorkSweepResult = {
  /** When the sweep considered itself to be running. */
  now: string;
  horizonDays: number;
  perSource: Record<WorkReminderKind, WorkSweepSourceOutcome>;
  /** Notification rows the database actually created (duplicates are not counted). */
  notificationsCreated: number;
  notificationsAlreadyPresent: number;
  /** Exact suppressed identities, never counted as inserted or delivered. */
  deferredByOldKey: DeferredWorkReminder[];
  /** Digest emails composed — one per recipient with at least one new notification. */
  digestsComposed: number;
  emailsDelivered: number;
  /** Recorded in the outbox but not sent, because no transport is configured. */
  emailsSkipped: number;
  emailsFailed: number;
  /** Recipients with new reminders whose email address could not be resolved. */
  emailUnavailable: number;
  /** Candidates dropped because the recipient is no longer a member of that workspace. */
  departedRecipients: number;
  /** Workspaces skipped because no roster read succeeded — named, never silent. */
  workspacesWithoutRoster: string[];
  /** A refused write or untrusted response. Reminders in that batch and later ones are not counted or mailed. */
  writeError: string | null;
  /**
   * The digest names the workspace it is about. True when that read failed, so
   * the emails went out WITHOUT the name — the reminder still matters more than
   * its heading, but a swallowed read is how a page starts stating things
   * nobody established, and this one is reported instead.
   */
  workspaceNamesUnavailable: boolean;
  /**
   * The saved settings could not all be read. A workspace whose own settings
   * were not among them got no reminder and no email: the next sweep sends them.
   */
  reminderPreferencesUnavailable: boolean;
  /**
   * Each workspace's window ("due in the next N days") and a claim's days
   * waiting are counted on that workspace's calendar. True when the calendars
   * could not be read, so those workspaces were counted on UTC days instead.
   */
  workspaceCalendarsUnavailable: boolean;
  /** Application reminders not sent because their workspace's calendar could not be read. */
  applicationRemindersLeftForNextSweep: number;
  emailDigestsDisabled: number;
};

// ── the seven sources ───────────────────────────────────────────────────────

type StaticFilter =
  | { kind: "eq"; column: string; value: string }
  | { kind: "neq"; column: string; value: string }
  | { kind: "isNull"; column: string }
  | { kind: "notIn"; column: string; values: readonly string[] };

/**
 * What a SECOND read gives a source, when one row is not enough to say the
 * thing the reminder has to say.
 *
 * Exactly one source needs this today: an expenditure deadline is only
 * actionable next to the money it threatens, and that money is a position over
 * an award's whole invoice register rather than a column on the award. Rather
 * than let the sweep compute it — a second definition of a figure the ledger
 * already owns — the context read hands `buildAwardDrawdownLedger` its rows and
 * the source quotes the result.
 *
 * `unavailable` is the honest middle: the reminder still goes out, and it says
 * the amount could not be read instead of printing a number that would be
 * wrong. A capped read counts as unavailable too — a truncated invoice list
 * UNDERSTATES what has been claimed and therefore OVERSTATES what is left,
 * which is the direction that would tell an agency it has money it does not.
 */
export type SweepSourceContext = {
  /** Null means incompatible amounts. A missing entry means no ledger was read. */
  awardLedgers: ReadonlyMap<string, AwardDrawdownLedger | null>;
  /**
   * Award id → the ISO-4217 code its workspace's reimbursement process
   * declares. Absent means no profile declared one; the sentence then says USD
   * and says that it is an assumption. Never defaulted silently — a reminder
   * whose whole purpose is a dollar figure must not name the wrong unit.
   */
  awardCurrencyCodes: ReadonlyMap<string, string>;
  /**
   * Measure fund id → the currency the ordinance's fund is denominated in.
   *
   * `measure_funds.currency_code` is NOT NULL with NO DEFAULT (20260812000011),
   * deliberately, so the code exists for every fund that exists — which means
   * an absence here is a FAILED READ and never a fund with no currency. The
   * claim-review reminder therefore states the amount only when the code is
   * present, and says the amount could not be read otherwise. It does not fall
   * back to USD: a reminder about a Canadian county's fund that prints a US
   * figure is worse than one that prints none, and this architecture may not
   * assume the US.
   */
  measureCurrencyCodes: ReadonlyMap<string, string>;
  unavailable: boolean;
};

const EMPTY_SWEEP_CONTEXT: SweepSourceContext = {
  awardLedgers: new Map(),
  awardCurrencyCodes: new Map(),
  measureCurrencyCodes: new Map(),
  unavailable: false,
};

type SweepSource = {
  kind: WorkReminderKind;
  table: string;
  select: string;
  /** The column holding the deadline. */
  dateColumn: string;
  /**
   * `date` columns and `timestamptz` columns cannot take the same upper bound:
   * PostgREST passes the literal through to Postgres, and a full ISO timestamp
   * compared against a `date` column is an invalid date literal, not a wider
   * window. Four of these six are `date`; two are `timestamptz`.
   */
  dateColumnKind: "date" | "timestamptz";
  /** The column naming the person this reminder is for. */
  recipientColumn: string;
  staticFilters: readonly StaticFilter[];
  /**
   * An optional second read, run only when the first returned rows. It may
   * fail without failing the source: what it carries is detail, and the
   * deadline is the reminder.
   */
  loadContext?: (
    client: WorkSweepClient,
    rows: Array<Record<string, unknown>>
  ) => Promise<SweepSourceContext>;
  /**
   * Rows → candidates. Per-source because two sources filter on shared
   * predicates. `context` is `EMPTY_SWEEP_CONTEXT` for every source that
   * declares no `loadContext`, so the six original sources ignore it.
   */
  toCandidates: (
    rows: Array<Record<string, unknown>>,
    now: Date,
    context: SweepSourceContext,
    todayFor: WorkspaceToday,
    calendarFor?: WorkspaceCalendarFor
  ) => Candidate[];
};

/** Today's calendar date, `YYYY-MM-DD`, on one workspace's calendar. */
type WorkspaceToday = (workspaceId: string) => string;

/** One workspace's calendar, or null when it could not be read. */
type WorkspaceCalendarFor = (workspaceId: string) => WorkspaceCalendar | null;

const zoneOf = (calendar: WorkspaceCalendar | null) => calendar?.timeZone ?? UTC_TIME_ZONE;

function asString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/** A to-one PostgREST embed, normalized (supabase-js can hand back an array). */
function embedded(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return (value[0] as Record<string, unknown>) ?? null;
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return null;
}

/**
 * The calendar day a deadline falls on, in UTC.
 *
 * UTC for the same reason `formatWorkDeadlineDate` renders in it: half these
 * columns are plain `DATE`, and resolving them through a server's local zone
 * moves a deadline of the 20th to the 19th for anyone west of UTC — which here
 * would also change the idempotency key and re-send the digest.
 */
export function workDeadlineDueOn(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * The upper bound of the reminder window, in the literal the column accepts.
 *
 * The read spans every workspace, so it reaches the last day of the window in
 * the zone furthest ahead (UTC+14). Each workspace's own window is decided
 * afterwards, on its own calendar. A `timestamptz` bound runs to the end of that
 * day at UTC-12, so an evening deadline in the Americas is not read a day late.
 */
export function horizonBound(now: Date, horizonDays: number, kind: "date" | "timestamptz"): string {
  const lastDay = addDays(latestTodayAnywhere(now), horizonDays);
  return kind === "date" ? lastDay : `${addDays(lastDay, 1)}T12:00:00.000Z`;
}

function projectContext(row: Record<string, unknown>): { workspaceId: string | null; projectName: string | null } {
  const project = embedded(row.projects);
  return {
    workspaceId: asString(project?.workspace_id),
    projectName: asString(project?.name),
  };
}

/** The sentence in the notification body. Planner voice, and never a bare date. */
function deadlineSentence(
  noun: string,
  context: string | null,
  dueOn: string,
  isOverdue: boolean
): string {
  const where = context ? ` on ${context}` : "";
  const when = formatWorkDeadlineDate(dueOn) ?? dueOn;
  return isOverdue
    ? `${noun}${where} was due ${when} and is now overdue.`
    : `${noun}${where}, due ${when}.`;
}

const deliverablesSource: SweepSource = {
  kind: "deliverable_due",
  table: "project_deliverables",
  select: "id, project_id, title, due_date, status, assignee_user_id, projects!inner(id, name, workspace_id)",
  dateColumn: "due_date",
  dateColumnKind: "date",
  recipientColumn: "assignee_user_id",
  staticFilters: [{ kind: "neq", column: "status", value: CLOSED_DELIVERABLE_STATUS }],
  toCandidates: (rows, now, _context, _todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      const { workspaceId, projectName } = projectContext(row);
      const dueOn = workDeadlineDueOn(asString(row.due_date));
      const recipient = asString(row.assignee_user_id);
      if (!workspaceId || !dueOn || !recipient) return [];
      const isOverdue = isDeadlinePast(asString(row.due_date), now, calendarFor(workspaceId));
      const title = asString(row.title) ?? "(untitled deliverable)";
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "deliverable_due" as const,
          subject_table: "project_deliverables",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title,
          body: deadlineSentence("Deliverable", projectName, dueOn, isOverdue),
          isOverdue,
        },
      ];
    }),
};

const milestonesSource: SweepSource = {
  kind: "milestone_due",
  table: "active_project_milestones",
  select: `id, project_id, title, target_date, status, milestone_type, assignee_user_id, ${MILESTONE_AWARD_SELECT}, projects!inner(id, name, workspace_id)`,
  dateColumn: "target_date",
  dateColumnKind: "date",
  recipientColumn: "assignee_user_id",
  staticFilters: [{ kind: "neq", column: "status", value: CLOSED_MILESTONE_STATUS }],
  toCandidates: (rows, now, _context, todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      const { workspaceId, projectName } = projectContext(row);
      const dueOn = workDeadlineDueOn(asString(row.target_date));
      const recipient = asString(row.assignee_user_id);
      if (!workspaceId || !dueOn || !recipient || milestoneDateEnded(row, todayFor(workspaceId))) return [];
      const isOverdue = isDeadlinePast(asString(row.target_date), now, calendarFor(workspaceId));
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "milestone_due" as const,
          subject_table: "project_milestones",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title: asString(row.title) ?? "(untitled milestone)",
          body: deadlineSentence("Milestone", projectName, dueOn, isOverdue),
          isOverdue,
        },
      ];
    }),
};

const RESCISSION_NOTICE = " The funder rescinded its award.";

const submittalsSource: SweepSource = {
  kind: "submittal_due",
  table: "active_project_submittals",
  select: `id, project_id, title, due_date, agency_label, assignee_user_id, ${SUBMITTAL_AWARD_SELECT}, projects!inner(id, name, workspace_id)`,
  dateColumn: "due_date",
  dateColumnKind: "date",
  recipientColumn: "assignee_user_id",
  // A sent or returned packet has no date this agency owes, so no reminder.
  staticFilters: [{ kind: "notIn", column: "status", values: SUBMITTAL_STATUSES_NOT_OURS }],
  toCandidates: (rows, now, _context, _todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      const { workspaceId, projectName } = projectContext(row);
      const dueOn = workDeadlineDueOn(asString(row.due_date));
      const recipient = asString(row.assignee_user_id);
      if (!workspaceId || !dueOn || !recipient) return [];
      const isOverdue = isDeadlinePast(asString(row.due_date), now, calendarFor(workspaceId));
      const agency = asString(row.agency_label);
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "submittal_due" as const,
          subject_table: "project_submittals",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title: asString(row.title) ?? "(untitled submittal)",
          body: deadlineSentence(
            agency ? `Submittal to ${agency}` : "Submittal",
            projectName,
            dueOn,
            isOverdue
          ) + (submittalAwardRescinded(row) ? RESCISSION_NOTICE : ""),
          isOverdue,
        },
      ];
    }),
};

/**
 * What a decision reminder says, on the workspace's calendar. The sweep stores
 * and mails it. The inbox says it again from the grant as it stands now, so an
 * unread reminder keeps up with a closing that has passed or been changed. The
 * stored sentence is shown only when the grant cannot be read.
 */
function grantDecisionReminder(row: Record<string, unknown>, now: Date, calendar: WorkspaceCalendar | null) {
  const timeZone = zoneOf(calendar);
  const facts = fundingDeadlineFacts(row);
  const dueDay = calendarDayOf(facts.decisionDueAt, timeZone);
  if (!dueDay) return null;
  const isOverdue = isTimestampPast(facts.decisionDueAt, now);
  const agency = asString(row.agency_name);
  const otherDate = fundingClosingText(facts, now, timeZone, calendar);
  const sentence = deadlineSentence(
    agency ? `${GRANT_DECISION_LABEL} on the ${agency} opportunity` : GRANT_DECISION_LABEL,
    null,
    dueDay,
    isOverdue
  );
  return {
    dueDay,
    isOverdue,
    otherDate,
    body: `${sentence}${otherDate ? ` ${otherDate}.` : ""} You recorded this opportunity; grant deadlines carry no assignee.`,
  };
}

/**
 * ── THE THREE WORKSPACE-SCOPED SOURCES, AND WHO THEY GO TO ────────────────
 *
 * `funding_opportunities`, `funding_awards` and `billing_invoice_records` carry
 * no assignee column, and /my-work is careful never to present them as
 * belonging to anyone. A REMINDER still has to reach a person, though, or the
 * deadline nobody owns is exactly the one that is missed.
 *
 * It goes to `created_by` — the person who put the record into OpenPlan. That
 * is a fact the database already holds, not an owner this module invented, and
 * the body says so in words: the reminder tells them they recorded it and that
 * nobody is assigned. Fanning it out to the whole team instead would mail every
 * viewer about every invoice, and picking "the owners and admins" would be this
 * module inventing an accountability rule the product does not otherwise have.
 * If the author has left the workspace the roster refuses them and nobody is
 * mailed, which is honest — and visible in `departedRecipients`.
 */
const grantDecisionsSource: SweepSource = {
  kind: "grant_decision_due",
  table: "funding_opportunities",
  select:
    "id, workspace_id, project_id, title, agency_name, decision_due_at, closes_at, opportunity_status, decision_state, funding_awards(id), has_source_backed_issuance, created_by, created_at",
  dateColumn: "decision_due_at",
  dateColumnKind: "timestamptz",
  recipientColumn: "created_by",
  staticFilters: [],
  toCandidates: (rows, now, _context, _todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      // The shared predicate, used verbatim. `decision_state` is TEXT NOT NULL
      // DEFAULT 'monitor', so "undecided" is `=== 'monitor'` and never a null
      // check — two surfaces had already got that wrong in opposite ways.
      if (!isFundingDecisionOutstanding(fundingDeadlineFacts(row))) return [];
      const workspaceId = asString(row.workspace_id);
      const dueOn = workDeadlineDueOn(asString(row.decision_due_at));
      const recipient = asString(row.created_by);
      if (!workspaceId || !dueOn || !recipient) return [];
      if (wasPastWhenEntered(asString(row.decision_due_at), asString(row.created_at), calendarFor(workspaceId))) return [];
      const reminder = grantDecisionReminder(row, now, calendarFor(workspaceId));
      if (!reminder) return [];
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "grant_decision_due" as const,
          subject_table: "funding_opportunities",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title: asString(row.title) ?? "(untitled opportunity)",
          ...reminder,
        },
      ];
    }),
};

/**
 * What an application reminder says, on the workspace's calendar. Like `grantDecisionReminder`, the sweep
 * stores it and the inbox says it again from the call as it stands, so a new time on the same day is shown.
 */
function grantApplicationReminder(row: Record<string, unknown>, now: Date, calendar: WorkspaceCalendar | null) {
  const timeZone = zoneOf(calendar);
  const closesAt = fundingClosing(asString(row.closes_at));
  const dueDay = calendarDayOf(closesAt, timeZone);
  if (!closesAt || !dueDay) return null;
  const isOverdue = isDeadlinePast(closesAt, now, calendar);
  const closes = formatRecordedMoment(closesAt, timeZone) ?? dueDay;
  return {
    dueDay,
    isOverdue,
    body: `${isOverdue ? `The call closed ${closes}. Set the decision to Under review if it went in, or Skip.` : `Application closes ${closes}. Check the official notice before submitting.`} You recorded this opportunity; grant deadlines carry no assignee.`,
  };
}

/** The existing live My Work pursuit semantics, with creator-only reminders. Off before 20261229040000. */
const grantApplicationsSource: SweepSource = {
  kind: "grant_application_due",
  table: "funding_opportunities",
  select: "id, workspace_id, project_id, title, opportunity_status, decision_state, funding_awards(id), has_source_backed_issuance, closes_at, agency_name, created_by, created_at",
  dateColumn: "closes_at",
  dateColumnKind: "timestamptz",
  recipientColumn: "created_by",
  staticFilters: [
    { kind: "eq", column: "decision_state", value: "pursue" },
    { kind: "notIn", column: "opportunity_status", values: ["archived", "awarded"] },
  ],
  toCandidates: (rows, now, _context, _todayFor, calendarFor = () => null) => rows.flatMap((row) => {
    if (!isApplicationOutstanding(fundingDeadlineFacts(row))) return [];
    const workspaceId = asString(row.workspace_id);
    const dueOn = workDeadlineDueOn(asString(row.closes_at));
    const recipient = asString(row.created_by);
    if (!workspaceId || !dueOn || !recipient) return [];
    if (wasPastWhenEntered(fundingClosing(asString(row.closes_at)), asString(row.created_at), calendarFor(workspaceId))) return [];
    const reminder = grantApplicationReminder(row, now, calendarFor(workspaceId));
    if (!reminder) return [];
    return [{
      workspace_id: workspaceId,
      recipient_user_id: recipient,
      kind: "grant_application_due" as const,
      subject_table: "funding_opportunities",
      subject_id: String(row.id),
      project_id: asString(row.project_id),
      due_on: dueOn,
      title: asString(row.title) ?? "(untitled opportunity)",
      ...reminder,
    }];
  }),
};

/**
 * What an obligation reminder says, on the workspace's calendar. Like
 * `grantDecisionReminder`, the sweep stores it and the inbox says it again from
 * the award as it stands. Null when the award closed before its date: the date
 * was met and there is nothing to send.
 */
function awardObligationReminder(row: Record<string, unknown>, now: Date, timeZone: string) {
  const dueDay = calendarDayOf(asString(row.obligation_due_at), timeZone);
  if (!dueDay) return null;
  const standing = awardObligationStanding(row, now);
  if (!standing) return null;
  const review = standing.state === "review" ? standing.sentence : null;
  // A closed award past its date is a past-due record listed for review,
  // not counted with the overdue deadlines (see `digestBody`).
  const isOverdue = standing.pastDue;
  return {
    dueDay,
    isOverdue,
    needsReview: Boolean(review),
    body: review
      ? `Review recorded obligation deadline ${formatWorkDeadlineDate(dueDay) ?? dueDay}${isOverdue ? ", which has passed" : ""}. ${review}`
      : `${deadlineSentence("Obligation deadline", null, dueDay, isOverdue)} You recorded this award; obligation deadlines carry no assignee.`,
  };
}

const awardObligationsSource: SweepSource = {
  kind: "award_obligation_due",
  // The base table with the calendar view's own filter: the view predates
  // `obligated_on` and does not carry it.
  table: "funding_awards",
  select: "id, workspace_id, project_id, title, obligation_due_at, obligated_on, spending_status, closure_basis, closed_at, created_by, project_milestones(milestone_type, status, actual_date)",
  dateColumn: "obligation_due_at",
  dateColumnKind: "timestamptz",
  recipientColumn: "created_by",
  // Closed awards are filtered by `fundingAwardObligationStanding`, the rule
  // My Work uses, after the read: the test compares two columns.
  staticFilters: [
    { kind: "isNull", column: "current_handoff_revision_id" },
  ],
  toCandidates: (rows, now, _context, todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      const workspaceId = asString(row.workspace_id);
      if (!workspaceId || awardRowObligationMet(row, todayFor(workspaceId))) return [];
      const dueOn = workDeadlineDueOn(asString(row.obligation_due_at));
      const recipient = asString(row.created_by);
      if (!dueOn || !recipient) return [];
      const reminder = awardObligationReminder(row, now, zoneOf(calendarFor(workspaceId)));
      if (!reminder) return [];
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "award_obligation_due" as const,
          subject_table: "funding_awards",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title: asString(row.title) ?? "(untitled award)",
          ...reminder,
        },
      ];
    }),
};

/**
 * ── THE LAPSE DEADLINE, AND THE MONEY IT THREATENS ────────────────────────
 *
 * `expenditure_deadline_at` (20260812000010) is the date an unspent balance
 * goes back to the funder. It is NOT a near-duplicate of the obligation
 * deadline above: obligating is committing the money and expending is spending
 * it, and a planner told the wrong one of the two is worse off than one told
 * nothing. Two columns, two kinds, two sentences.
 *
 * WHY THIS ONE CARRIES A FIGURE when no other reminder does. "A deadline is
 * coming" is enough for a deliverable; for a lapse it is not, because the
 * action it should trigger depends entirely on whether there is $2,000 or
 * $2,000,000 left to draw down. The figure is the drawdown ledger's
 * `remainingAuthorized` — authorized minus claimed — and it is QUOTED, never
 * recomputed: `buildAwardDrawdownLedger` is the one definition of what an award
 * has claimed, and a second one written here would be a number that disagrees
 * with the ledger panel on the same award.
 *
 * A ZERO IS NEVER PRINTED AS THE AMOUNT AT RISK. Unread invoices, a capped
 * read, and an award with no amount recorded each get their own sentence saying
 * so. "$0 at risk" is the one thing this reminder must never say when what it
 * means is "we could not tell".
 */
const AWARD_LEDGER_INVOICE_COLUMNS =
  `id, funding_award_id, status, amount, retention_percent, retention_amount, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`;

async function loadAwardDrawdownLedgers(
  client: WorkSweepClient,
  rows: Array<Record<string, unknown>>
): Promise<SweepSourceContext> {
  const unavailable: SweepSourceContext = {
    awardLedgers: new Map(),
    awardCurrencyCodes: new Map(),
    measureCurrencyCodes: new Map(),
    unavailable: true,
  };
  const awardIds = [...new Set(rows.map((row) => asString(row.id)).filter((id): id is string => !!id))];
  if (awardIds.length === 0) return EMPTY_SWEEP_CONTEXT;

  try {
    const result = await readEveryPageByIds<Record<string, unknown>>(
      awardIds,
      (batch, from, to) => readReimbursementPage(from,
        client.from("billing_invoice_records")
          .select(AWARD_LEDGER_INVOICE_COLUMNS)
          .in("funding_award_id", batch)
          .order("id", { ascending: true })
          .range(from, to)
      ),
      "award invoices have more rows than could be read",
      TO_THE_END
    );

    const read = toDrawdownInvoiceRead({
      data: (result.data ?? null) as DrawdownInvoiceLike[] | null,
      error: result.error,
    });
    // An unfinished invoice read understates what has been claimed and
    // therefore OVERSTATES what is left to spend. Wrong in the direction that
    // tells an agency it has money it does not, so it is reported as unread.
    if (!read.ok || !hasValidReceiptHistories(read.invoices)) return unavailable;

    const byAward = new Map<string, DrawdownInvoiceLike[]>();
    for (const invoice of read.invoices) {
      const awardId = asString((invoice as Record<string, unknown>).funding_award_id);
      if (!awardId) continue;
      const existing = byAward.get(awardId) ?? [];
      existing.push(invoice);
      byAward.set(awardId, existing);
    }

    const awardLedgers = new Map<string, AwardDrawdownLedger | null>();
    for (const row of rows) {
      const awardId = asString(row.id);
      if (!awardId) continue;
      const built = buildAwardDrawdownLedger({
        award: {
          id: awardId,
          latest_handoff_revision_id: asString(row.latest_handoff_revision_id),
          current_handoff_revision_id: asString(row.current_handoff_revision_id),
          currency_code: asString(row.currency_code),
          awarded_amount: (row.awarded_amount ?? null) as number | string | null,
          match_amount: (row.match_amount ?? null) as number | string | null,
          match_posture: asString(row.match_posture),
        },
        invoiceRead: { ok: true, invoices: byAward.get(awardId) ?? [] },
      });
      if (built.ok) awardLedgers.set(awardId, built.ledger);
      else if (built.incompatible) awardLedgers.set(awardId, null);
    }

    return {
      awardLedgers,
      awardCurrencyCodes: await loadAwardCurrencyCodes(client, rows),
      measureCurrencyCodes: new Map(),
      unavailable: false,
    };
  } catch {
    return unavailable;
  }
}

/**
 * The currency each award's reminder should name, from its workspace's bound
 * reimbursement process.
 *
 * WHY THIS READS THE WORKSPACE. The currency is a property of the funding
 * process, and the process is resolved from where the workspace operates — the
 * same resolution the reimbursement worksheet performs. Without it this
 * reminder formatted the figure as US dollars unconditionally, so an agency
 * outside the US was told a plausible number in the wrong unit, on the one
 * notification in the product whose entire point is the amount.
 *
 * A FAILURE HERE IS NOT A FAILURE OF THE SWEEP. An unreadable workspace row
 * costs the reminder its currency label, not its existence: the sentence falls
 * back to naming USD as an assumption. Losing a lapse warning entirely because
 * a name lookup failed would be far worse than labelling it conservatively.
 */
async function loadAwardCurrencyCodes(
  client: WorkSweepClient,
  rows: Array<Record<string, unknown>>
): Promise<Map<string, string>> {
  const byAward = new Map<string, string>();
  const workspaceIds = [
    ...new Set(rows.map((row) => asString(row.workspace_id)).filter((id): id is string => !!id)),
  ];
  if (workspaceIds.length === 0) return byAward;

  try {
    const result = await readEveryPageByIds<Record<string, unknown>>(workspaceIds, (batch, from, to) => client
      .from("workspaces")
      .select("id, home_geography_source, home_geography_kind, home_geography_ref, home_country_code, home_subdivision_code")
      .in("id", batch)
      .order("id", { ascending: true })
      .range(from, to), "workspaces have more rows than could be read");

    if (result.error || !result.data) return byAward;

    const codeByWorkspace = new Map<string, string>();
    for (const workspace of result.data as Array<Record<string, unknown>>) {
      const workspaceId = asString(workspace.id);
      if (!workspaceId) continue;
      const resolution = resolveReimbursementProfile({
        workspaceJurisdiction: resolveJurisdiction(parseWorkspaceHomeGeography(workspace)),
      });
      const code = resolution.kind === "resolved" ? resolution.binding.currencyCode : null;
      if (code) codeByWorkspace.set(workspaceId, code);
    }

    for (const row of rows) {
      const awardId = asString(row.id);
      const workspaceId = asString(row.workspace_id);
      if (!awardId || !workspaceId) continue;
      const code = codeByWorkspace.get(workspaceId);
      if (code) byAward.set(awardId, code);
    }
  } catch {
    // Deliberately swallowed: see the note above. The reminder still goes out.
  }

  return byAward;
}

/**
 * Money in a reminder, to the cent.
 *
 * Not `formatCurrency` from the grants page helper: that one rounds to whole
 * dollars and renders a null as `$0`. Both are wrong here — this figure is the
 * reason the reminder exists, and a null that reads as zero is the defect this
 * whole lane is written against.
 */
function reminderMoney(value: number, currencyCode: string | null | undefined): string {
  // The CODE, not the symbol. This sentence is one line in an inbox with no
  // room for a currency footnote, and "$119,999.67" is the same string for US,
  // Canadian, Australian and a dozen other dollars. The figure is the whole
  // reason the reminder exists; naming its unit costs four characters. An
  // unrecognized code falls back inside `formatMoney` to the code beside the
  // number — it must not cost a planner their lapse warning.
  return formatMoney(value, { precision: "cents", currency: currencyCode, currencyDisplay: "code" });
}

/**
 * What is at stake on the lapse date — or, honestly, why that cannot be said.
 *
 * An unread register, incompatible amounts and an absent ceiling need
 * different follow-up. Only a measured zero means every dollar was claimed.
 */
export function expenditureAtRiskSentence(
  ledger: AwardDrawdownLedger | null | undefined,
  contextUnavailable: boolean,
  currencyCode?: string | null
): string {
  // The legacy calendar excludes current terms. A pending revision cannot establish a balance.
  if (ledger === null || ledger?.managed) {
    return "Check the currency and award conditions. The amount at risk could not be assessed.";
  }
  if (contextUnavailable || !ledger) {
    return "OpenPlan could not read this award's invoices, so the amount at risk is not stated here.";
  }
  const remaining = ledger.remainingAgainstCeiling;
  if (remaining === null) {
    return "No awarded amount is recorded on this award, so OpenPlan cannot say how much is at risk.";
  }
  if (remaining > 0) {
    return `${reminderMoney(remaining, currencyCode)} of this award remains unclaimed.`;
  }
  if (remaining === 0) {
    return "The full award amount has been claimed.";
  }
  return `Claims against this award already exceed the recorded award ceiling by ${reminderMoney(
    Math.abs(remaining),
    currencyCode
  )}.`;
}

function spendBySentence(day: string, isOverdue: boolean) {
  const when = formatWorkDeadlineDate(day) ?? day;
  return isOverdue ? `The spend-by deadline was ${when}. It is overdue.` : `The spend-by deadline is ${when}.`;
}

function spendByBody(due: { dueDay: string; isOverdue: boolean }, awardId: string, context: SweepSourceContext) {
  const atRisk = expenditureAtRiskSentence(
    context.awardLedgers.get(awardId), context.unavailable, context.awardCurrencyCodes.get(awardId)
  );
  return `${spendBySentence(due.dueDay, due.isOverdue)} ${atRisk} You recorded this award; expenditure deadlines carry no assignee.`;
}

/** The day an award's money lapses and whether it has passed, as My Work reads the same column. */
function awardSpendBy(row: Record<string, unknown>, now: Date, calendar: WorkspaceCalendar | null) {
  const dueAt = awardSpendByDue(asString(row.expenditure_deadline_at));
  const dueDay = calendarDayOf(dueAt, zoneOf(calendar));
  return dueDay ? { dueDay, isOverdue: isDeadlinePast(dueAt, now, calendar) } : null;
}

const awardExpendituresSource: SweepSource = {
  kind: "award_expenditure_due",
  table: "legacy_calendar_funding_awards",
  select:
    "id, workspace_id, project_id, title, expenditure_deadline_at, spending_status, awarded_amount, match_amount, match_posture, latest_handoff_revision_id, current_handoff_revision_id, currency_code, created_by",
  dateColumn: "expenditure_deadline_at",
  dateColumnKind: "timestamptz",
  recipientColumn: "created_by",
  // This source reports unclaimed expenditure balances. Obligation review
  // remains separate and does not infer timing from the spending status.
  staticFilters: [{ kind: "neq", column: "spending_status", value: "fully_spent" }],
  loadContext: loadAwardDrawdownLedgers,
  toCandidates: (rows, now, context, _todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      const workspaceId = asString(row.workspace_id);
      const dueOn = workDeadlineDueOn(asString(row.expenditure_deadline_at));
      const recipient = asString(row.created_by);
      if (!workspaceId || !dueOn || !recipient) return [];
      const due = awardSpendBy(row, now, calendarFor(workspaceId));
      if (!due) return [];
      const title = asString(row.title) ?? "(untitled award)";
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "award_expenditure_due" as const,
          subject_table: "funding_awards",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title,
          body: spendByBody(due, String(row.id), context),
          ...due,
        },
      ];
    }),
};

const invoiceWindowsSource: SweepSource = {
  kind: "invoice_due",
  table: "billing_invoice_records",
  select: "id, workspace_id, project_id, invoice_number, due_date, status, submitted_to, created_by",
  dateColumn: "due_date",
  dateColumnKind: "date",
  recipientColumn: "created_by",
  staticFilters: [{ kind: "notIn", column: "status", values: SETTLED_INVOICE_STATUSES }],
  toCandidates: (rows, now, _context, _todayFor, calendarFor = () => null) =>
    rows.flatMap((row) => {
      const workspaceId = asString(row.workspace_id);
      const dueOn = workDeadlineDueOn(asString(row.due_date));
      const recipient = asString(row.created_by);
      if (!workspaceId || !dueOn || !recipient) return [];
      const calendar = calendarFor(workspaceId);
      // A draft past its date is not a late payment, so nobody is reminded of it.
      if (isDraftInvoice(asString(row.status)) && isDeadlinePast(asString(row.due_date), now, calendar)) return [];
      const isOverdue = isInvoiceOverdue(asString(row.status), asString(row.due_date), now, calendar);
      const submittedTo = asString(row.submitted_to);
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "invoice_due" as const,
          subject_table: "billing_invoice_records",
          subject_id: String(row.id),
          project_id: asString(row.project_id),
          due_on: dueOn,
          title: `Invoice ${asString(row.invoice_number) ?? "(unnumbered)"}`,
          body: `${deadlineSentence(
            submittedTo ? `Reimbursement invoice to ${submittedTo}` : "Reimbursement invoice",
            null,
            dueOn,
            isOverdue
          )} You recorded this invoice; invoice windows carry no assignee.`,
          isOverdue,
        },
      ];
    }),
};

/* ── the eighth source: a measure claim nobody has answered ─────────────── */

/**
 * The statuses a claim must NOT be in to be waiting on the agency.
 *
 * Derived by SUBTRACTION from the two vocabularies `claims.ts` exports, never
 * retyped. `staticFilters` can express `notIn` but not `in`, and the obvious
 * fix — writing out `['draft','approved','paid','denied','withdrawn']` here —
 * would be a third copy of the lifecycle that goes stale the day a status is
 * added. Adding one there now automatically excludes it here, which is the safe
 * direction: a new status the sweep has never heard of should not start
 * generating reminders on its own.
 */
const MEASURE_CLAIM_SETTLED_STATUSES: readonly string[] = MEASURE_CLAIM_STATUSES.filter(
  (status) => !(MEASURE_CLAIM_AWAITING_DECISION_STATUSES as readonly string[]).includes(status)
);

/** Whole days from the submission date to today, both calendar dates on the workspace's calendar. Never negative. */
function daysWaiting(submittedOn: string, today: string): number {
  const submitted = Date.parse(`${submittedOn}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(submitted) || Number.isNaN(current)) return 0;
  return Math.max(0, Math.round((current - submitted) / 86400000));
}

/**
 * The sentence in a claim-review reminder. Exported because it is the only
 * place this lane states an amount, and a sentence reachable only through the
 * whole sweep is a sentence no fixture ever produces.
 *
 * THE AMOUNT IS OMITTED RATHER THAN GUESSED. `measure_funds.currency_code` is
 * NOT NULL, so a missing code means the second read failed — and a figure with
 * the wrong unit on it is worse than no figure at all.
 */
export function measureClaimWaitingSentence(input: {
  amount: number | null;
  currencyCode: string | null;
  submittedOn: string;
  waitedDays: number;
}): string {
  const when = formatWorkDeadlineDate(input.submittedOn) ?? input.submittedOn;
  const howLong =
    input.waitedDays === 0
      ? "It arrived today."
      : `It has been waiting ${input.waitedDays} ${input.waitedDays === 1 ? "day" : "days"}.`;
  const money =
    input.amount !== null && input.currencyCode
      ? `The claim is for ${reminderMoney(input.amount, input.currencyCode)}.`
      : "OpenPlan could not read this fund's currency, so the amount is not stated here.";
  return (
    `Submitted ${when} and still waiting on a decision. ${howLong} ${money} ` +
    "No review deadline is recorded for this measure, so this is not an overdue notice. It is a claim " +
    "nobody has answered yet."
  );
}

/**
 * The currency each measure fund is denominated in, for the claims just read.
 *
 * A second read rather than an embed: `measure_claims` reaches `measure_funds`
 * through a COMPOSITE foreign key `(measure_fund_id, workspace_id)`
 * (20260812000011), and PostgREST's embed resolution over composite keys is not
 * something a cron should depend on. One `in()` over the handful of funds in
 * the batch is cheaper to reason about and fails visibly.
 */
async function loadMeasureFundCurrencies(
  client: WorkSweepClient,
  rows: Array<Record<string, unknown>>
): Promise<SweepSourceContext> {
  const unavailable: SweepSourceContext = {
    awardLedgers: new Map(),
    awardCurrencyCodes: new Map(),
    measureCurrencyCodes: new Map(),
    unavailable: true,
  };
  const fundIds = [
    ...new Set(rows.map((row) => asString(row.measure_fund_id)).filter((id): id is string => !!id)),
  ];
  if (fundIds.length === 0) return EMPTY_SWEEP_CONTEXT;

  try {
    const result = await readEveryPageByIds<Record<string, unknown>>(fundIds, (batch, from, to) => client
      .from("measure_funds")
      .select("id, currency_code")
      .in("id", batch)
      .order("id", { ascending: true })
      .range(from, to), "measure funds have more rows than could be read", TO_THE_END);
    if (result.error) return unavailable;

    const measureCurrencyCodes = new Map<string, string>();
    for (const row of (result.data ?? []) as Array<Record<string, unknown>>) {
      const id = asString(row.id);
      const code = asString(row.currency_code);
      if (id && code) measureCurrencyCodes.set(id, code);
    }
    return {
      awardLedgers: new Map(),
      awardCurrencyCodes: new Map(),
      measureCurrencyCodes,
      unavailable: false,
    };
  } catch {
    return unavailable;
  }
}

/**
 * A CLAIM AGAINST A LOCAL MEASURE FUND THAT NOBODY HAS DECIDED.
 *
 * ============================================================================
 * THIS SOURCE IS THE ONE THAT IS NOT ABOUT A DEADLINE
 * ============================================================================
 *
 * Nothing OpenPlan holds says when a decision on a claim is DUE. There is no
 * review-window column on `measure_funds` and no ordinance text this product
 * parses. So `isOverdue` is FALSE unconditionally — not "false for now", not
 * "false unless the claim is old". A 30-day default invented here would be
 * OpenPlan telling an agency it had missed a standard nobody adopted, printed
 * in a digest subject line as "1 overdue".
 *
 * What the reminder does instead is state the facts it has: the day the claim
 * arrived, how long it has waited, and how much it is for. Those are enough for
 * the person who recorded it to act, and none of them is invented.
 *
 * `due_on` is `submitted_on`, which never changes once a claim leaves draft
 * (`measure_claims_left_draft_has_a_date`), so the idempotency index produces
 * exactly ONE reminder per claim per person, ever. This is deliberately not a
 * daily nag: a queue somebody is already working through does not need to be
 * re-announced, and a reminder that arrives every morning is one people filter.
 *
 * THE RECIPIENT is `created_by`, the invoice-window posture: sub-recipients do
 * not have OpenPlan accounts, so the person who recorded the claim is the one
 * who will chase it. Claims carry no assignee and the reminder says so.
 */
const measureClaimReviewsSource: SweepSource = {
  kind: "measure_claim_review_due",
  table: "measure_claims",
  // SEAM L2 -> L3: the narrow sweep projection Lane 2 exports, plus the one
  // column it does not carry. `created_by` is appended rather than added to
  // that constant because the constant is Lane 2's and the recipient question
  // is this module's — but the append is the whole extent of the re-spelling,
  // and `measure-claim-review-reminder.test.ts` asserts the composed string.
  select: `${MEASURE_CLAIM_SWEEP_COLUMNS}, created_by`,
  dateColumn: "submitted_on",
  dateColumnKind: "date",
  recipientColumn: "created_by",
  staticFilters: [{ kind: "notIn", column: "status", values: MEASURE_CLAIM_SETTLED_STATUSES }],
  loadContext: loadMeasureFundCurrencies,
  toCandidates: (rows, _now, context, todayFor) =>
    rows.flatMap((row) => {
      const workspaceId = asString(row.workspace_id);
      const submittedOn = workDeadlineDueOn(asString(row.submitted_on));
      const recipient = asString(row.created_by);
      if (!workspaceId || !submittedOn || !recipient) return [];

      const fundId = asString(row.measure_fund_id);
      const currencyCode = fundId ? context.measureCurrencyCodes.get(fundId) ?? null : null;
      const rawAmount = row.amount;
      const amount =
        typeof rawAmount === "number"
          ? rawAmount
          : typeof rawAmount === "string" && rawAmount.trim() && Number.isFinite(Number(rawAmount))
            ? Number(rawAmount)
            : null;

      const reference = asString(row.id);
      const year = asString(row.fiscal_year_label);
      return [
        {
          workspace_id: workspaceId,
          recipient_user_id: recipient,
          kind: "measure_claim_review_due" as const,
          subject_table: "measure_claims",
          subject_id: String(reference ?? ""),
          // Measure claims belong to a fund, not to a project. NULL rather than
          // a guess: `work_notifications.project_id` is a real foreign key and
          // attaching an unrelated project would file the reminder under the
          // wrong piece of work on /my-work.
          project_id: null,
          due_on: submittedOn,
          title: `Measure claim awaiting a decision${year ? ` · ${year}` : ""}`,
          body: `${measureClaimWaitingSentence({
            amount,
            currencyCode,
            submittedOn,
            waitedDays: daysWaiting(submittedOn, todayFor(workspaceId)),
          })} You recorded this claim; measure claims carry no assignee.`,
          // NOT A DEADLINE. See the source header — this is the one deliberate
          // constant in the file, and changing it to `isDeadlinePast(...)` would
          // report every claim submitted before today as overdue.
          isOverdue: false,
        },
      ];
    }),
};

export const WORK_SWEEP_SOURCES: readonly SweepSource[] = [
  deliverablesSource,
  milestonesSource,
  submittalsSource,
  grantDecisionsSource,
  grantApplicationsSource,
  awardObligationsSource,
  awardExpendituresSource,
  invoiceWindowsSource,
  measureClaimReviewsSource,
];

// ── the client slice ────────────────────────────────────────────────────────

type SweepReadResult = { data: unknown; error: { message?: string | null } | null };

type SweepQuery = PromiseLike<SweepReadResult> & {
  eq(column: string, value: string): SweepQuery;
  neq(column: string, value: string): SweepQuery;
  is(column: string, value: null): SweepQuery;
  or(filter: string): SweepQuery;
  not(column: string, operator: string, value: unknown): SweepQuery;
  gt(column: string, value: string): SweepQuery;
  lte(column: string, value: string): SweepQuery;
  in(column: string, values: readonly string[]): SweepQuery;
  order(column: string, options: { ascending: boolean }): SweepQuery;
  range(from: number, toInclusive: number): SweepQuery;
};

/**
 * Declared standalone rather than as `RosterServiceClient & {…}`: an
 * intersection of two object types that both declare `from` resolves to the
 * FIRST signature, so every sweep query would have been type-checked against
 * the roster helper's much narrower chain. The roster half is reached by an
 * explicit cast at the one call site instead — the repo's untyped-client
 * convention, and visible where it happens.
 */
export type WorkSweepClient = {
  rpc(name: "work_notification_kind_activation"): PromiseLike<SweepReadResult>;
  rpc(name: "insert_work_notification_reminders", args: { p_rows: readonly WorkNotificationRow[] }): PromiseLike<SweepReadResult>;
  from(table: string): {
    select(columns: string): SweepQuery;
  };
  auth: RosterServiceClient["auth"];
};

export type SweepWorkDeadlinesOptions = {
  now?: Date;
  horizonDays?: number;
  /** Rows asked for at a time. Production uses the shared default. */
  pageSize?: number;
  /** Where the email's link points. Taken from the cron request, so no new env var. */
  appOrigin?: string | null;
  /** Injected by the tests; production uses the real roster helper. */
  loadRoster?: typeof loadWorkspaceRoster;
};

function emptyOutcome(): WorkSweepSourceOutcome {
  return {
    scanned: 0,
    candidates: 0,
    pending: false,
    failed: false,
    message: null,
    contextUnavailable: false,
  };
}

/**
 * Every row of one source that is due by the horizon, whichever workspace it
 * belongs to, or a failure. Any part of them in place of all of them would leave
 * the same records unreminded every day.
 */
async function readSource(
  client: WorkSweepClient,
  source: SweepSource,
  now: Date,
  horizonDays: number,
  pageSize: number | undefined
): Promise<{ rows: Array<Record<string, unknown>>; outcome: WorkSweepSourceOutcome }> {
  const outcome = emptyOutcome();
  const dueByHorizon = () => {
    let query = client
      .from(source.table)
      .select(source.select)
      .not(source.dateColumn, "is", null)
      .lte(source.dateColumn, horizonBound(now, horizonDays, source.dateColumnKind))
      .not(source.recipientColumn, "is", null);

    for (const filter of source.staticFilters) {
      query =
        filter.kind === "eq"
          ? query.eq(filter.column, filter.value)
          : filter.kind === "neq"
            ? query.neq(filter.column, filter.value)
            : filter.kind === "isNull"
              ? query.is(filter.column, null)
              : query.not(filter.column, "in", `(${filter.values.join(",")})`);
    }
    return source.kind === "award_obligation_due" ? query.or(unsettledObligationFilter(now)) : query;
  };
  try {
    const read = await readEveryPage<Record<string, unknown>, { message?: string | null }>(
      (from, to) =>
        dueByHorizon()
          .order(source.dateColumn, { ascending: true })
          .order("id", { ascending: true })
          .range(from, to) as PromiseLike<PagedReadPage<Record<string, unknown>, { message?: string | null }>>,
      { pageSize, ...TO_THE_END }
    );
    if (!read.complete) {
      const message = read.error ? read.error.message ?? "the database returned no reason" : "the database kept returning the same page";
      if (looksLikePendingSchema(message)) outcome.pending = true;
      else outcome.failed = true;
      outcome.message = message;
      return { rows: [], outcome };
    }
    // A record added while the pages were read can put one row on two of them.
    const rows = [...new Map(read.rows.map((row) => [String(row.id), row])).values()];
    outcome.scanned = rows.length;
    return { rows, outcome };
  } catch (error) {
    // A thrown read is a failed read, not an empty source.
    outcome.failed = true;
    outcome.message = error instanceof Error ? error.message : "read threw";
    return { rows: [], outcome };
  }
}

/**
 * The roster for one workspace, asked on behalf of a member of it.
 *
 * Candidates are tried in order until the helper accepts one. A refusal
 * (`caller_not_member`) is not a failure — it is the answer that this candidate
 * has left — so the next candidate is tried. When every candidate has left, the
 * answer is an empty roster: nobody here is reminded, and each counts as a
 * departed recipient. A genuine read failure returns null and stops the
 * workspace, because continuing would mean guessing at membership.
 */
async function rosterForWorkspace(
  client: WorkSweepClient,
  workspaceId: string,
  candidateIds: readonly string[],
  loadRoster: typeof loadWorkspaceRoster
): Promise<readonly RosterMember[] | null> {
  for (const candidateId of candidateIds) {
    const result = await loadRoster(client as unknown as RosterServiceClient, candidateId, workspaceId, { everyMember: true });
    if (result.ok) return result.members;
    if (result.reason !== "caller_not_member") return null;
  }
  return [];
}

/**
 * Each digest item belongs to exactly one section. A closed award listed for
 * review stays in the review section even when its date has passed.
 */
function digestBuckets(items: readonly Candidate[]): { toReview: Candidate[]; overdue: Candidate[]; upcoming: Candidate[] } {
  return {
    toReview: items.filter((item) => item.needsReview),
    overdue: items.filter((item) => item.isOverdue && !item.needsReview),
    upcoming: items.filter((item) => !item.isOverdue && !item.needsReview),
  };
}

function digestSubject(overdue: number, upcoming: number, toReview: number, horizonDays: number): string {
  const review = toReview > 0 ? `${toReview} closed ${toReview === 1 ? "award" : "awards"} to review` : null;
  let due: string | null = null;
  if (overdue > 0 && upcoming > 0) {
    due = `${overdue} overdue, ${upcoming} due in the next ${horizonDays} days`;
  } else if (overdue > 0) {
    due = `${overdue} overdue ${overdue === 1 ? "deadline" : "deadlines"}`;
  } else if (upcoming > 0 || !review) {
    due = `${upcoming} due in the next ${horizonDays} days`;
  }
  return `OpenPlan: ${[due, review].filter(Boolean).join(", ")}`;
}

function digestBody(
  items: readonly Candidate[],
  workspaceName: string | null,
  horizonDays: number,
  appOrigin: string | null
): string {
  const { toReview, overdue, upcoming } = digestBuckets(items);
  for (const section of [toReview, overdue, upcoming]) {
    section.sort((a, b) => (a.dueDay ?? a.due_on).localeCompare(b.dueDay ?? b.due_on));
  }
  // One record can have two dates, so the line says which one this is.
  const dates = new Map<string, string>();
  const date = (item: Candidate) => {
    const day = item.dueDay ?? item.due_on;
    if (!dates.has(day)) dates.set(day, formatWorkDeadlineDate(day) ?? day);
    return dates.get(day);
  };
  const line = (item: Candidate) =>
    `  - ${REMINDER_KIND_LABELS[item.kind]}, ${date(item)}: ${item.title}${item.otherDate ? `. ${item.otherDate}` : ""}`;
  const reviewLine = (item: Candidate) =>
    `  - ${item.title}, obligation deadline ${date(item)}${item.isOverdue ? " (passed)" : ""}`;

  const parts: string[] = [
    workspaceName
      ? `Here is what is on your plate in ${workspaceName}.`
      : "Here is what is on your plate.",
    "",
  ];
  if (overdue.length > 0) {
    parts.push(`Overdue (${overdue.length}):`);
    for (const item of overdue) parts.push(line(item));
    parts.push("");
  }
  if (upcoming.length > 0) {
    parts.push(`Due in the next ${horizonDays} days (${upcoming.length}):`);
    for (const item of upcoming) parts.push(line(item));
    parts.push("");
  }
  if (toReview.length > 0) {
    parts.push(`Closed awards to review (${toReview.length}):`);
    for (const item of toReview) parts.push(reviewLine(item));
    parts.push(
      "Closing an award does not show whether this deadline was met. Check the award terms and obligation records.",
      ""
    );
  }
  parts.push(
    appOrigin ? `See everything: ${appOrigin}/my-work` : "See everything on the My Work page in OpenPlan.",
    "",
    `This is a once-a-day summary of deadlines recorded in OpenPlan. It is sent only when something is due within the next ${horizonDays} ${horizonDays === 1 ? "day" : "days"}, is overdue, or needs review.`
  );
  return parts.join("\n");
}

/**
 * True only when the database answers that it sends no application closing reminders,
 * or has no such function yet. An outage or any other failed read claims nothing.
 */
export async function applicationRemindersAreOff(client: unknown): Promise<boolean> {
  try {
    const { data, error } = await (client as {
      rpc(name: string): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
    }).rpc("work_notification_kind_activation");
    return error ? error.code === "PGRST202" : data === false;
  } catch {
    return false;
  }
}

/**
 * Run one sweep.
 *
 * Returns what it did in enough detail for an operator to tell "nothing was
 * due" from "three sources could not be read" — the two answers a reminder
 * system must never merge.
 */
export async function sweepWorkDeadlines(
  client: WorkSweepClient,
  options: SweepWorkDeadlinesOptions = {}
): Promise<WorkSweepResult> {
  const now = options.now ?? new Date();
  let preferencesUnavailable = false;
  const preferences = new Map<string, WorkspaceReminderPreference>();
  if (options.horizonDays === undefined) {
    try {
      // Deleting an earlier workspace must never shift an opt-out past the next page.
      let after: string | null = null;
      const read = await readEveryPage<Record<string, unknown>>(async (from, to) => {
        let query = client.from("workspace_reminder_preferences")
          .select("workspace_id, advance_days, email_digest_enabled");
        if (after) query = query.gt("workspace_id", after);
        const page = (await query.order("workspace_id", { ascending: true })
          .range(0, to - from)) as PagedReadPage<Record<string, unknown>>;
        if (page.error || !Array.isArray(page.data)) throw new Error("Reminder settings could not be read.");
        // Kept as each page arrives: a later page that fails does not unsay these.
        for (const row of page.data ?? []) {
          const workspaceId = asString(row.workspace_id);
          if (!workspaceId || (after && workspaceId <= after)) throw new Error("Reminder settings are out of order.");
          preferences.set(workspaceId, parseReminderPreference(row, workspaceId));
          after = workspaceId;
        }
        return page;
      }, { pageSize: options.pageSize, ...TO_THE_END });
      preferencesUnavailable = !read.complete;
    } catch {
      preferencesUnavailable = true;
    }
  }
  let horizonDays = options.horizonDays ?? DEFAULT_REMINDER_ADVANCE_DAYS;
  for (const preference of preferences.values()) horizonDays = Math.max(horizonDays, preference.advanceDays);
  const appOrigin = options.appOrigin ?? null;
  const loadRoster = options.loadRoster ?? loadWorkspaceRoster;

  const perSource = Object.fromEntries(
    WORK_SWEEP_SOURCES.map((source) => [source.kind, emptyOutcome()])
  ) as Record<WorkReminderKind, WorkSweepSourceOutcome>;

  const reads: Array<{
    source: SweepSource;
    rows: Array<Record<string, unknown>>;
    outcome: WorkSweepSourceOutcome;
    context: SweepSourceContext;
  }> = [];
  for (const source of WORK_SWEEP_SOURCES) {
    if (source.kind === "grant_application_due") {
      const outcome = emptyOutcome();
      try {
        const activation = await client.rpc("work_notification_kind_activation");
        if (activation.error) {
          outcome.message = activation.error.message ?? "The reminder activation read failed.";
          outcome.pending = looksLikePendingSchema(outcome.message);
          outcome.failed = !outcome.pending;
        } else if (activation.data === false) {
          outcome.pending = true;
          outcome.message = "Application reminders await the separate reminder-kind activation after older sweep writers retire.";
        } else if (activation.data !== true) {
          outcome.failed = true;
          outcome.message = "The reminder activation read returned an invalid value.";
        }
      } catch (error) {
        outcome.failed = true;
        outcome.message = error instanceof Error ? error.message : "The reminder activation read threw.";
      }
      if (outcome.pending || outcome.failed) {
        reads.push({ source, rows: [], outcome, context: EMPTY_SWEEP_CONTEXT });
        continue;
      }
    }
    const { rows, outcome } = await readSource(client, source, now, horizonDays, options.pageSize);
    // The second read, when a source declares one, and only when the first
    // found something: a failure here costs the reminder its figure, never the
    // reminder itself.
    const context =
      source.loadContext && rows.length > 0
        ? await source.loadContext(client, rows)
        : EMPTY_SWEEP_CONTEXT;
    outcome.contextUnavailable = context.unavailable;
    reads.push({ source, rows, outcome, context });
  }

  const calendars = await loadSweepCalendars(
    client,
    [...new Set(reads.flatMap(({ rows }) => rows.map(rowWorkspaceId)).filter((id): id is string => !!id))],
    now
  );

  const candidates: Candidate[] = [];
  let applicationsLeft = 0;
  let applicationsAlreadyTold = 0;
  for (const { source, rows, outcome, context } of reads) {
    const produced = source.toCandidates(rows, now, context, calendars.todayFor, calendars.calendarFor);
    let filtered = produced.filter((candidate) => {
      const preference = preferences.get(candidate.workspace_id);
      // No saved row means the defaults only once every saved row has been read.
      if (!preference && preferencesUnavailable) return false;
      if (candidate.isOverdue) return true;
      const advanceDays = options.horizonDays ?? preference?.advanceDays ?? DEFAULT_REMINDER_ADVANCE_DAYS;
      // Calendar dates, so string order is date order.
      return (candidate.dueDay ?? candidate.due_on) <= addDays(calendars.todayFor(candidate.workspace_id), advanceDays);
    });
    if (source.kind === "grant_application_due") {
      const told = await loadToldApplications(client, filtered, rows, calendars.calendarFor);
      if (told.error) {
        outcome.failed = true;
        outcome.message = told.error;
      }
      const owed = filtered.filter((candidate) => !told.candidates.has(candidate));
      const readable = owed.filter((candidate) => calendars.calendarFor(candidate.workspace_id));
      applicationsLeft = owed.length - readable.length;
      filtered = told.error ? [] : readable;
      applicationsAlreadyTold = told.candidates.size;
    }
    outcome.candidates = filtered.length;
    perSource[source.kind] = outcome;
    for (const candidate of filtered) candidates.push(candidate);
  }

  const result: WorkSweepResult = {
    now: now.toISOString(),
    horizonDays,
    perSource,
    notificationsCreated: 0,
    notificationsAlreadyPresent: applicationsAlreadyTold,
    deferredByOldKey: [],
    digestsComposed: 0,
    emailsDelivered: 0,
    emailsSkipped: 0,
    emailsFailed: 0,
    emailUnavailable: 0,
    departedRecipients: 0,
    workspacesWithoutRoster: [],
    writeError: null,
    workspaceNamesUnavailable: false,
    reminderPreferencesUnavailable: preferencesUnavailable,
    workspaceCalendarsUnavailable: calendars.unavailable,
    applicationRemindersLeftForNextSweep: applicationsLeft,
    emailDigestsDisabled: 0,
  };

  if (candidates.length === 0) return result;

  // ── membership: only a current member of THAT workspace is reminded ──
  const byWorkspace = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const existing = byWorkspace.get(candidate.workspace_id) ?? [];
    existing.push(candidate);
    byWorkspace.set(candidate.workspace_id, existing);
  }

  const rosters = new Map<string, readonly RosterMember[]>();
  for (const [workspaceId, workspaceCandidates] of byWorkspace) {
    const candidateIds = [...new Set(workspaceCandidates.map((item) => item.recipient_user_id))];
    const members = await rosterForWorkspace(client, workspaceId, candidateIds, loadRoster);
    if (!members) {
      result.workspacesWithoutRoster.push(workspaceId);
      continue;
    }
    rosters.set(workspaceId, members);
  }

  const eligible = candidates.filter((candidate) => {
    const members = rosters.get(candidate.workspace_id);
    if (!members) return false;
    if (isOnRoster(members, candidate.recipient_user_id)) return true;
    result.departedRecipients += 1;
    return false;
  });

  if (eligible.length === 0) return result;

  // Classify each complete batch before trusting any inserted count or digest.
  // A batch that fails stops the write, and the reminders already stored are
  // still mailed: the next sweep finds them present and would never mail them.
  const outcomes: ReminderWriteOutcome[] = [];
  try {
    // Each RPC gets a later creation time. Write the earliest overdue work last
    // so even a full inbox starts with it. Equal priorities keep source order.
    if (eligible.length > REMINDER_WRITE_BATCH) {
      eligible.sort((a, b) => Number(a.isOverdue) - Number(b.isOverdue)
        || (b.dueDay ?? b.due_on).localeCompare(a.dueDay ?? a.due_on));
    }
    const requested = eligible.map(({ isOverdue: _isOverdue, needsReview: _needsReview, dueDay: _dueDay, otherDate: _otherDate, ...row }) => row);
    if (new Set(requested.map(reminderIdentity)).size !== requested.length) {
      throw new Error("The reminder request contains duplicate identities.");
    }
    for (const batch of inBatches(requested, REMINDER_WRITE_BATCH)) {
      const write = await client.rpc("insert_work_notification_reminders", { p_rows: batch });
      if (write.error) {
        result.writeError = write.error.message ?? "the database returned no reason";
        break;
      }
      for (const outcome of readReminderWriteOutcomes(write.data, batch)) outcomes.push(outcome);
    }
  } catch (error) {
    result.writeError = error instanceof Error ? error.message : "the reminder write threw";
  }

  const created = outcomes.filter((row) => row.classification === "inserted");
  result.notificationsAlreadyPresent += outcomes.filter((row) => row.classification === "duplicate").length;
  result.deferredByOldKey = outcomes.flatMap((row) => row.classification === "deferred_old_key" && row.blocking_kind ? [{
    workspace_id: row.workspace_id, recipient_user_id: row.recipient_user_id, kind: row.kind,
    subject_table: row.subject_table, subject_id: row.subject_id, due_on: row.due_on, blockingKind: row.blocking_kind,
  }] : []);
  for (const kind of new Set(result.deferredByOldKey.map((row) => row.kind))) {
    result.perSource[kind].pending = true;
    result.perSource[kind].message = "Reminders blocked by an existing opposite kind await the separate reminder-kind activation.";
  }
  result.notificationsCreated = created.length;
  if (created.length === 0) return result;

  // ── the digest: one email per recipient, for the rows just created ──
  const createdKeys = new Set(
    created.map(
      (row) =>
        `${asString(row.subject_table)}::${asString(row.subject_id)}::${asString(row.recipient_user_id)}::${asString(row.kind)}::${asString(row.due_on)}`
    )
  );
  const newlyNotified = eligible.filter((candidate) =>
    createdKeys.has(
      `${candidate.subject_table}::${candidate.subject_id}::${candidate.recipient_user_id}::${candidate.kind}::${candidate.due_on}`
    )
  );

  const workspaceNames = await loadWorkspaceNames(client, [
    ...new Set(newlyNotified.map((item) => item.workspace_id)),
  ]);
  result.workspaceNamesUnavailable = workspaceNames.failed;

  const byRecipient = new Map<string, Candidate[]>();
  for (const item of newlyNotified) {
    const key = `${item.workspace_id}::${item.recipient_user_id}`;
    const existing = byRecipient.get(key) ?? [];
    existing.push(item);
    byRecipient.set(key, existing);
  }

  for (const [key, items] of byRecipient) {
    const [workspaceId, recipientId] = key.split("::");
    const preference = preferences.get(workspaceId) ?? {
      workspaceId,
      advanceDays: options.horizonDays ?? DEFAULT_REMINDER_ADVANCE_DAYS,
      emailDigestEnabled: true,
    };
    if (!preference.emailDigestEnabled) {
      result.emailDigestsDisabled += 1;
      continue;
    }
    result.digestsComposed += 1;
    const member = rosters.get(workspaceId)?.find((candidate) => candidate.userId === recipientId);
    const email = member?.email ?? null;
    if (!email) {
      // In-app only. NOT a delivery, and not a failure of the transport —
      // there was no address to send to.
      result.emailUnavailable += 1;
      continue;
    }

    const buckets = digestBuckets(items);
    const toReview = buckets.toReview.length;
    const overdue = buckets.overdue.length;
    const upcoming = buckets.upcoming.length;
    // The cast is the repo's untyped-client convention (`service as
    // RosterServiceClient`): every Supabase client here is structural, and the
    // outbox helper declares the slice it needs rather than the whole client.
    const outcome = await enqueueEmail(client as unknown as Parameters<typeof enqueueEmail>[0], {
      campaignId: null,
      to: email,
      subject: digestSubject(overdue, upcoming, toReview, preference.advanceDays),
      text: digestBody(items, workspaceNames.names.get(workspaceId) ?? null, preference.advanceDays, appOrigin),
      template: "work_deadline_digest",
      payload: { workspaceId, recipientUserId: recipientId, itemCount: items.length, overdue, toReview },
    });
    if (outcome.status === "sent") result.emailsDelivered += 1;
    else if (outcome.status === "skipped") result.emailsSkipped += 1;
    else result.emailsFailed += 1;
  }

  return result;
}

// ── the inbox read ──────────────────────────────────────────────────────────

/**
 * ONE MODULE OWNS THIS TABLE, reads included.
 *
 * The read below uses the CALLER'S RLS client, not the service role, and that
 * asymmetry with the sweep above is the point: `work_notifications`' SELECT
 * policy is `recipient_user_id = auth.uid() AND <member>`, so the database is
 * already the access control and a service-role read here would replace it with
 * an `.eq()` nobody checks. The sweep needs the service role because a cron has
 * no `auth.uid()`; the inbox has one.
 */
export type WorkNotificationInboxRow = {
  id: string;
  title: string;
  body: string;
  opportunity?: { id: string; workspaceId: string };
  record?: { label: "award" | "invoice"; workspaceId: string; href: string };
  projectId: string | null;
  createdAt: string | null;
  calendar?: WorkspaceCalendar | null;
} & (
  | { kind: "grant_deadline_changed"; dueOn: null; eventId: string }
  | { kind: WorkReminderKind | "unknown"; dueOn: string }
);

export type WorkNotificationInbox =
  | { ok: true; rows: WorkNotificationInboxRow[]; truncated: boolean }
  /**
   * A failed read is NEVER an empty inbox. "You have no reminders" is a claim
   * about the world; a broken query establishes nothing, and a planner who
   * reads the first sentence acts on it by going home.
   */
  | { ok: false; pending: boolean; message: string };

/** The columns the panel renders — asserted as a projection by its test. */
export const WORK_NOTIFICATION_INBOX_COLUMNS =
  "id, kind, title, body, due_on, project_id, created_at, subject_table, subject_id, workspace_id, deadline_change_id";

export const WORK_NOTIFICATION_INBOX_LIMIT = 50;

/** Bound the scan even if a server keeps returning the same unread page. */
const INBOX_MAX_PAGES = 100;

type InboxReadClient = {
  from(table: string): { select(columns: string, options: { count: "exact" }): InboxQuery };
};

type InboxQuery = PromiseLike<PagedReadPage<Record<string, unknown>>> & {
  eq(column: string, value: string | boolean): InboxQuery;
  order(column: string, options: { ascending: boolean }): InboxQuery;
  range(from: number, to: number): InboxQuery;
};

/**
 * Read through the dates that can sort into the last place on screen. A scan
 * stopped by its page limit keeps what it found and says there is more.
 */
async function currentNotices(supabase: unknown, recipientUserId: string, limit: number, now: Date) {
  const client = supabase as InboxReadClient;
  const shownApplications = new Set<string>();
  const seen = new Set<string>();
  const current = [];
  let from = 0;
  let total = 0;
  let through: string | null = null;
  let run: unknown;
  for (let page = 0; page < INBOX_MAX_PAGES; page++) {
    const { data, error, count } = await client
      .from("work_notifications")
      .select(WORK_NOTIFICATION_INBOX_COLUMNS, { count: "exact" })
      .eq("recipient_user_id", recipientUserId)
      .eq("is_read", false)
      .order("created_at", { ascending: false })
      .order("due_on", { ascending: true })
      .order("id", { ascending: false })
      .range(from, from + ID_FILTER_BATCH_SIZE - 1);
    if (error || !data) throw new Error(error?.message ?? "The reminder read returned no records.");
    // Fewer unread than a page ago: later rows moved up past `from`, so start again.
    if (typeof count === "number" && count < total) {
      shownApplications.clear();
      seen.clear();
      current.length = 0;
      through = null;
      from = total = 0;
      continue;
    }
    total = count ?? total;
    if (!data.length) return { current, truncated: current.length > limit };
    const stored = data.filter(row => !seen.has(String(row.id)));
    const { todayFor, calendarFor } = await loadSweepCalendars(
      supabase as WorkSweepClient,
      [...new Set(stored.map(rowWorkspaceId).filter((id): id is string => !!id))],
      now
    );
    const [awards, grants] = await Promise.all([
      loadRecordReminderFacts(supabase, stored, now, todayFor, calendarFor),
      loadGrantReminderFacts(supabase, stored, calendarFor, shownApplications),
    ]);
    for (const row of stored) {
      const id = String(row.id);
      seen.add(id);
      if (awards.obsoleteIds.has(id) || grants.obsoleteIds.has(id)) continue;
      // UTC keys can move a day in either direction on the displayed calendar.
      // Finish that overlap within this run before choosing which rows to show.
      if (current.length >= limit && (!through || row.created_at !== run
        || !row.due_on || String(row.due_on) > through)) return { current, truncated: true };
      const subject = String(row.subject_id);
      current.push({
        row, calendar: calendarFor(rowWorkspaceId(row) ?? ""),
        grant: grants.byId.get(subject), award: awards.byId.get(subject), report: awards.reports.get(subject), invoice: awards.invoices.get(subject),
      });
      if (current.length === limit && row.due_on) {
        run = row.created_at;
        through = addDays(String(row.due_on), 2);
      }
    }
    from += data.length;
    if (from === count) return { current, truncated: current.length > limit };
  }
  if (current.length) return { current, truncated: true };
  throw new Error("The unread reminders could not all be checked.");
}

/**
 * This person's UNREAD notices, newest first so cleared dates stay visible.
 *
 * Unread only, deliberately: the queue on the same page already lists every
 * deadline that exists, so a reminder that has been read has nothing left to
 * add. What the panel is for is the one thing the queue cannot say — "you were
 * told about this".
 */
export async function loadWorkNotifications(
  supabase: unknown,
  recipientUserId: string,
  options: {
    limit?: number;
    /** Names the person behind a recorded change. Without it, a teammate is only "a teammate". */
    loadRoster?: (workspaceId: string) => Promise<WorkspaceRosterResult>;
  } = {}
): Promise<WorkNotificationInbox> {
  const limit = options.limit ?? WORK_NOTIFICATION_INBOX_LIMIT;
  try {
    const now = new Date();
    const { current, truncated } = await currentNotices(supabase, recipientUserId, limit, now);
    // A later claim can change the balance without changing the stored deadline.
    // Read it with the recipient's permissions, including ties at the page boundary.
    const [actorName, balances] = await Promise.all([
      loadActorNames(current.map(item => item.row), recipientUserId, options.loadRoster),
      loadAwardDrawdownLedgers(supabase as WorkSweepClient, current.flatMap(({ row, award }) =>
        row.kind === "award_expenditure_due" && award ? [award] : [])),
    ]);
    const overdue = new Set<string>();
    const rows = current.map(({ row, calendar, grant, award, report, invoice }): WorkNotificationInboxRow => {
      const kind = asString(row.kind);
      const timeZone = zoneOf(calendar);
      const said = grant && kind === "grant_decision_due"
        ? grantDecisionReminder(grant, now, calendar)
        : grant && kind === "grant_application_due"
        ? grantApplicationReminder(grant, now, calendar)
        : award && kind === "award_obligation_due"
          ? awardObligationReminder(award, now, timeZone)
          : null;
      const spendBy = award && kind === "award_expenditure_due" ? awardSpendBy(award, now, calendar) : null;
      const dueOn = said?.dueDay ?? spendBy?.dueDay ?? asString(row.due_on);
      if (said?.isOverdue ?? spendBy?.isOverdue ?? isDeadlinePast(dueOn, now, calendar)) overdue.add(String(row.id));
      let body = kind === "award_expenditure_due"
        ? spendBy
          ? spendByBody(spendBy, String(row.subject_id), balances)
          : "Check the expenditure deadline and balance on this award."
        : said?.body ?? reminderBody(row, timeZone, actorName);
      if (kind === "submittal_due" && report) {
        if (body.endsWith(RESCISSION_NOTICE)) body = body.slice(0, -RESCISSION_NOTICE.length);
        if (submittalAwardRescinded(report)) body += RESCISSION_NOTICE;
      }
      // Only a current record returned by the recipient's own client can supply a destination.
      const workspaceId = asString(row.workspace_id);
      const subjectId = asString(row.subject_id);
      const projectId = asString(award?.project_id);
      let record: WorkNotificationInboxRow["record"];
      if (workspaceId && subjectId && row.subject_table === "funding_awards" && award?.workspace_id === workspaceId
          && projectId && (kind === "award_obligation_due" || kind === "award_expenditure_due")) {
        record = { label: "award", workspaceId, href: `/projects/${encodeURIComponent(projectId)}?tab=funding#funding-award-${encodeURIComponent(subjectId)}` };
      }
      if (workspaceId && subjectId && row.subject_table === "billing_invoice_records" && invoice?.workspace_id === workspaceId && kind === "invoice_due") {
        record = { label: "invoice", workspaceId, href: buildInvoiceTriageHref({ workspaceId, invoiceId: subjectId, linkage: "all", overdue: "all" }) };
      }
      const common = {
        id: String(row.id),
        title: (record?.label === "award" && asString(award?.title)) || asString(row.title) || "(untitled reminder)",
        ...(record ? { record } : {}),
        calendar,
        body,
        ...(row.subject_table === "funding_opportunities" && asString(row.subject_id) && asString(row.workspace_id)
          ? { opportunity: { id: String(row.subject_id), workspaceId: String(row.workspace_id) } } : {}),
        projectId: asString(row.project_id),
        createdAt: asString(row.created_at),
      };
      if (kind === "grant_deadline_changed") {
        const eventId = asString(row.deadline_change_id);
        if (row.due_on !== null || !eventId) throw new Error("Recorded deadline change has invalid event identity or due date.");
        return { ...common, kind, dueOn: null, eventId };
      }
      if (!dueOn) throw new Error("Deadline reminder has no recorded due date.");
      const reminderKind = WORK_NOTIFICATION_KINDS.find((value): value is WorkReminderKind => value !== "grant_deadline_changed" && value === kind) ?? "unknown";
      return { ...common, kind: reminderKind, dueOn };
    });

    // Keep new runs first. A timed closing can already be overdue on a day that is still open.
    rows.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
      || Number(overdue.has(b.id)) - Number(overdue.has(a.id)) || (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31"));
    return { ok: true, rows: rows.slice(0, limit), truncated };
  } catch (error) {
    const message = error instanceof Error ? error.message : "the reminder read threw";
    return { ok: false, pending: looksLikePendingSchema(message), message };
  }
}

type ActorName = (workspaceId: string | null, actorUserId: string) => string;

/** Who made each recorded change: "you", a teammate's email address, or what is known without it. */
async function loadActorNames(
  rows: ReadonlyArray<Record<string, unknown>>,
  recipientUserId: string,
  loadRoster?: (workspaceId: string) => Promise<WorkspaceRosterResult>
): Promise<ActorName> {
  const workspaceIds = new Set<string>();
  for (const row of rows) {
    const actorId = parseDeadlineChange(asString(row.body) ?? "")?.actorUserId;
    const workspaceId = asString(row.workspace_id);
    if (workspaceId && actorId && actorId !== recipientUserId) workspaceIds.add(workspaceId);
  }
  const rosters = new Map<string, readonly RosterMember[]>();
  await Promise.all([...workspaceIds].map(async (workspaceId) => {
    const roster = await loadRoster?.(workspaceId).catch(() => null);
    if (roster?.ok) rosters.set(workspaceId, roster.members);
  }));
  return (workspaceId, actorUserId) => {
    if (actorUserId === recipientUserId) return "you";
    const members = workspaceId ? rosters.get(workspaceId) : undefined;
    const member = members?.find((candidate) => candidate.userId === actorUserId);
    if (member?.email) return member.email;
    // A full roster read that lacks the person means they have left.
    return members && !member && members.length < WORKSPACE_ROSTER_LIMIT ? "a former member" : "a teammate";
  };
}

/** A stored reminder's sentence, with dates on the workspace's calendar and people by name. */
function reminderBody(row: Record<string, unknown>, timeZone: string, actorName: ActorName): string {
  const body = asString(row.body) ?? "";
  const change = row.kind === "grant_deadline_changed" ? parseDeadlineChange(body) : null;
  if (!change) return withReadableTimes(body, timeZone, row.kind === "grant_application_due");
  return describeDeadlineChange(
    change,
    timeZone,
    change.actorUserId ? actorName(asString(row.workspace_id), change.actorUserId) : null
  );
}

/** The workspace a source row belongs to: its own column, or its project's. */
function rowWorkspaceId(row: Record<string, unknown>): string | null {
  return asString(row.workspace_id) ?? projectContext(row).workspaceId;
}

/**
 * The application reminders already stored for the same closing, under whichever
 * day. The database only refuses a second one stored under the same day.
 */
async function loadToldApplications(
  client: WorkSweepClient,
  candidates: readonly Candidate[],
  grants: ReadonlyArray<Record<string, unknown>>,
  calendarFor: WorkspaceCalendarFor
): Promise<{ candidates: ReadonlySet<Candidate>; error: string | null }> {
  const { data, error } = await readEveryPageByIds<Record<string, unknown>>(
    candidates.map((candidate) => candidate.subject_id),
    (batch, from, to) =>
      client
        .from("work_notifications")
        .select("id, recipient_user_id, subject_id, due_on, body")
        .eq("kind", "grant_application_due")
        .in("subject_id", batch)
        .order("id", { ascending: true })
        .range(from, to),
    "stored reminders have more rows than could be read",
    TO_THE_END
  ).catch((thrown: unknown) => ({ data: null, error: { message: thrown instanceof Error ? thrown.message : "the stored reminder read threw" } }));
  if (error || !data) return { candidates: new Set(), error: error?.message ?? "the stored reminder read returned nothing" };
  const closings = new Map(grants.map((grant) => [String(grant.id), asString(grant.closes_at)]));
  const byRecipient = new Map<string, Record<string, unknown>[]>();
  for (const row of data) {
    const key = `${row.subject_id}::${row.recipient_user_id}`;
    const previous = byRecipient.get(key) ?? [];
    previous.push(row);
    byRecipient.set(key, previous);
  }
  const told = candidates.filter((candidate) => {
    const closesAt = closings.get(candidate.subject_id);
    const previous = byRecipient.get(`${candidate.subject_id}::${candidate.recipient_user_id}`);
    return closesAt && previous?.some(row => isApplicationReminderFor(row, closesAt, calendarFor(candidate.workspace_id)));
  });
  return { candidates: new Set(told), error: null };
}

/**
 * Each workspace's calendar, for the window and the days a claim has waited.
 *
 * After a failed read those workspaces are counted on UTC days, which is what
 * the sweep did before it read calendars, and the sweep reports
 * `workspaceCalendarsUnavailable` instead of absorbing it. Only application
 * reminders wait for the next sweep: they tell a planner when a call closes.
 */
async function loadSweepCalendars(
  client: WorkSweepClient,
  workspaceIds: readonly string[],
  now: Date
): Promise<{
  todayFor: WorkspaceToday;
  calendarFor: WorkspaceCalendarFor;
  unavailable: boolean;
}> {
  const todays = new Map<string, string>();
  const calendars = new Map<string, WorkspaceCalendar>();
  let unavailable = false;
  for (const batch of inBatches(workspaceIds)) {
    try {
      const read = await readEveryPage<Record<string, unknown>>((from, to) => client
        .from("workspaces")
        // A literal, so the projection guard checks it against the schema.
        .select("id, time_zone, home_country_code")
        .in("id", batch)
        .order("id", { ascending: true })
        .range(from, to) as PromiseLike<PagedReadPage<Record<string, unknown>>>, TO_THE_END);
      for (const row of read.rows) {
        const id = asString(row.id);
        if (id) {
          const calendar = resolveWorkspaceTimeZone(row);
          calendars.set(id, calendar);
          todays.set(id, todayIn(calendar.timeZone, now));
        }
      }
      // An omitted workspace is still an unavailable calendar, even without an error.
      if (batch.some((id) => !todays.has(id))) unavailable = true;
    } catch {
      unavailable = true;
    }
  }
  const utcToday = todayIn("UTC", now);
  return {
    todayFor: (workspaceId) => todays.get(workspaceId) ?? utcToday,
    calendarFor: (workspaceId) => calendars.get(workspaceId) ?? null,
    unavailable,
  };
}

/**
 * Workspace names for the digest's opening line.
 *
 * The error is BOUND and returned, not destructured away. A reminder is worth
 * more than its heading, so a failed read here does not withhold anybody's
 * digest — but "the emails went out without naming the workspace" is a fact the
 * sweep reports rather than absorbs, which is the rule
 * `a-library-may-not-discard-a-read-error` exists to keep.
 */
async function loadWorkspaceNames(
  client: WorkSweepClient,
  workspaceIds: readonly string[]
): Promise<{ names: Map<string, string>; failed: boolean }> {
  const names = new Map<string, string>();
  if (workspaceIds.length === 0) return { names, failed: false };
  try {
    const { data, error } = await readEveryPageByIds<Record<string, unknown>>(
      workspaceIds,
      (batch, from, to) =>
        client.from("workspaces").select("id, name").in("id", batch).order("id", { ascending: true }).range(from, to),
      "workspaces have more rows than could be read"
    );
    if (error || !data) return { names, failed: true };
    for (const row of data) {
      const id = asString(row.id);
      const name = asString(row.name);
      if (id && name) names.set(id, name);
    }
  } catch {
    return { names, failed: true };
  }
  return { names, failed: false };
}
