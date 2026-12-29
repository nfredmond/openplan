/**
 * THE ONE deadline convention: how OpenPlan decides what is overdue, what is
 * next, and in what order dated work is presented.
 *
 * WHY THIS MODULE EXISTS (2026-08-11). The same shaping had grown twice, in two
 * places that could not see each other:
 *
 *   - `src/lib/projects/controls.ts` — `isPast`, `sortByEarliestDate` and
 *     `sortDeadlineItems`, feeding one project's control room;
 *   - `src/app/(app)/projects/[projectId]/_components/_ordering.ts` —
 *     `parseSortableDate`, `milestonePriority`, `submittalPriority`,
 *     `invoicePriority`, feeding the same page's record lanes.
 *
 * A third caller then arrived — the personal work queue (`/my-work`), which
 * merges dated records ACROSS projects — and a third copy is how the product
 * ends up calling a milestone overdue on one screen and upcoming on another.
 * This repository's recorded defect class states it exactly: a shared capability
 * that lives inside one of its two callers will be reimplemented wrongly by the
 * third. So the shaping moved here and both original modules became importers;
 * `_ordering.ts` re-exports what its own callers import from it, so no call site
 * had to move at the same time as the logic.
 *
 * NOTHING IN HERE CHANGED IN THE MOVE. Every function is the original body, and
 * the existing tests of both callers (`project-controls-summary.test.ts`,
 * `project-detail-page.test.tsx`, `the-deliverable-update-control-is-reachable.test.tsx`)
 * pass unchanged — that is the proof the extraction is behaviour-preserving, and
 * it is worth more than any assertion written specially for it.
 *
 * TWO NOTIONS OF "UNPARSEABLE" LIVE HERE, DELIBERATELY UNMERGED.
 * {@link parseSortableDate} answers `+Infinity` for a missing or broken date, so
 * an undated record sorts LAST. {@link isDeadlinePast} answers `false` for the
 * same input, so an undated record is never called overdue. Both are right for
 * their question and merging them would be a behaviour change wearing the
 * clothes of a cleanup — the same warning `_ordering.ts` already carried about
 * `latestKnownDate` vs the spine rollup's `latestDate`.
 */

import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * A sortable timestamp, with a missing or unparseable date sorting LAST.
 *
 * `Number.POSITIVE_INFINITY` rather than 0 is load-bearing: an undated milestone
 * sorted as the epoch would render as the most overdue item on the project.
 */
export function parseSortableDate(value: string | null | undefined): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

export function compareDateValues(left: string | null | undefined, right: string | null | undefined): number {
  return parseSortableDate(left) - parseSortableDate(right);
}

/** The most recent of the dates that parse, or null when none of them do. */
export function latestKnownDate(...values: Array<string | null | undefined>): string | null {
  const valid = values
    .map((value) => {
      if (!value) return null;
      const time = new Date(value).getTime();
      return Number.isNaN(time) ? null : { value, time };
    })
    .filter((item): item is { value: string; time: number } => Boolean(item));

  if (valid.length === 0) return null;

  valid.sort((left, right) => right.time - left.time);
  return valid[0].value;
}

/** The zone where each calendar day ends last (UTC-12). POSIX `Etc/` names invert the sign. */
const LAST_TIME_ZONE = "Etc/GMT+12";

/** The earliest due day that has not passed: today on the workspace's calendar, or on the last one with no time zone. */
export function earliestOpenDay(now: Date, calendar: WorkspaceCalendar | null): string {
  const known = calendar && calendar.source !== "utc_fallback";
  return calendarDateInTimeZone(now, known ? calendar.timeZone : LAST_TIME_ZONE);
}

/**
 * Whether a due date has already passed. Every screen, file and reminder asks
 * this one question, so a record is never overdue on one and due on another:
 *
 *   - A stored day is past once that day has ended on the workspace's
 *     calendar. It is not midnight UTC, which called a deadline of the 14th
 *     overdue at 5 pm Pacific on the 13th.
 *   - With no workspace time zone (a null calendar, or the UTC fallback), a
 *     stored day is past only once it has ended everywhere. That can be up to
 *     a day late and is never early.
 *   - A stored moment is past once that moment has come, in every zone.
 *
 * A missing date is NOT overdue, and neither is an unparseable one: "overdue" is
 * a claim about a deadline, and a record with no deadline has not missed one.
 */
export function isDeadlinePast(
  dateInput: string | null | undefined,
  now: Date,
  calendar: WorkspaceCalendar | null
): boolean {
  if (!dateInput) return false;
  const parsed = new Date(dateInput).getTime();
  if (Number.isNaN(parsed)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return parsed <= now.getTime();
  return dateInput < earliestOpenDay(now, calendar);
}

/**
 * A browser-reported IANA time zone in its canonical spelling, or null when the
 * value is missing or `Intl` rejects it. Only the canonical name leaves this
 * function, so a caller can quote it without quoting what the client sent.
 */
export function validTimeZone(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The calendar date, `YYYY-MM-DD`, in a time zone {@link validTimeZone} accepted. */
export function calendarDateInTimeZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * Soonest first, across the two date columns the project record types use
 * (`target_date` on milestones, `due_date` on submittals, invoices and
 * deliverables). Undated records sort last via the far-future sentinel.
 */
export function sortByEarliestDate<T extends { target_date?: string | null; due_date?: string | null }>(
  records: T[]
): T[] {
  return [...records].sort((left, right) => {
    const leftDate = new Date(left.target_date ?? left.due_date ?? "9999-12-31").getTime();
    const rightDate = new Date(right.target_date ?? right.due_date ?? "9999-12-31").getTime();
    return leftDate - rightDate;
  });
}

/** The minimum an item needs in order to take its place in a deadline queue. */
export type DeadlineOrderable = {
  deadlineAt: string;
  isOverdue: boolean;
};

/**
 * Overdue first, then soonest first.
 *
 * The two-key order is the whole point: a deadline queue sorted by date alone
 * buries a two-week-old miss under tomorrow's work, and a queue sorted by
 * overdue alone loses the order within each half.
 */
export function sortDeadlineItems<T extends DeadlineOrderable>(items: T[]): T[] {
  return sortDeadlineItemsBy(items, (item) => item);
}

/**
 * The same order for items that spell their deadline differently.
 *
 * The personal work queue calls its column `dueOn` and merges four record types
 * that each name their date column something else; it would otherwise need its
 * own copy of the comparator, which is the exact thing this module was created
 * to stop. ONE comparator, two entry points.
 */
export function sortDeadlineItemsBy<T>(
  items: readonly T[],
  toOrderable: (item: T) => DeadlineOrderable
): T[] {
  return [...items].sort((left, right) => {
    const leftOrder = toOrderable(left);
    const rightOrder = toOrderable(right);
    if (leftOrder.isOverdue !== rightOrder.isOverdue) {
      return leftOrder.isOverdue ? -1 : 1;
    }

    return new Date(leftOrder.deadlineAt).getTime() - new Date(rightOrder.deadlineAt).getTime();
  });
}

/**
 * Milestone lanes: blocked, then overdue, then open, then complete.
 *
 * Overdue is {@link isDeadlinePast}, the rule the overdue counts use. These
 * three priorities once compared midnight UTC with now, which put a record due
 * on the 14th in the overdue tier at 5 p.m. Pacific on the 13th.
 */
export function milestonePriority(
  milestone: { status?: string | null; target_date?: string | null; withdrawn?: boolean | "rescinded" | "closed" },
  now: Date,
  calendar: WorkspaceCalendar | null
): number {
  if (milestone.withdrawn) return 4;
  if (milestone.status === "blocked") return 0;
  if (milestone.status !== "complete" && isDeadlinePast(milestone.target_date, now, calendar)) return 1;
  if (milestone.status !== "complete") return 2;
  return 3;
}

/** Who holds a submittal now: this agency (first send or revision), its reviewer, or nobody. */
export type SubmittalHolder = "ours" | "returned" | "reviewer" | "closed";

/** The reviewer sent the packet back. */
export const RETURNED_SUBMITTAL_STATUS = "revise_and_resubmit";

/** The `project_submittals.status` CHECK (20260321000033), by who holds the packet. */
const SUBMITTAL_HOLDER_BY_STATUS: ReadonlyMap<string, SubmittalHolder> = new Map([
  ["draft", "ours"],
  ["internal_review", "ours"],
  [RETURNED_SUBMITTAL_STATUS, "returned"],
  ["submitted", "reviewer"],
  ["accepted", "closed"],
]);

/**
 * Who a submittal is waiting on.
 *
 * A due date is the day the packet must be sent. Once it is sent the packet
 * is with the reviewer, and a passed due date no longer means this agency is
 * late. A returned packet needs revision. {@link submittalDeadline} says why
 * its date does not count.
 * A missing or unknown status is still this agency's, so a record is
 * never dropped from the overdue count by a status this file has not learned.
 */
export function submittalHolder(status: string | null | undefined): SubmittalHolder {
  return SUBMITTAL_HOLDER_BY_STATUS.get(status ?? "") ?? "ours";
}

/** The statuses whose due date is not a deadline ({@link submittalDeadline}), for a database filter. */
export const SUBMITTAL_STATUSES_NOT_OURS: readonly string[] = [...SUBMITTAL_HOLDER_BY_STATUS]
  .filter(([, holder]) => holder !== "ours")
  .map(([status]) => status);

/**
 * The day this agency must send a submittal by, or null when it owes no date.
 *
 * A returned packet owes none. Its one due date column may hold the first due
 * date or a day to resubmit by, and nothing stored tells them apart: no return
 * day and no earlier value is kept, and a packet sent early has a later due
 * date either way. So the date is shown and never counted as late. A separate
 * `resubmit_by` column would be read here.
 */
export function submittalDeadline(
  submittal: { status?: string | null; due_date?: string | null }
): string | null {
  return submittalHolder(submittal.status) === "ours" ? submittal.due_date || null : null;
}

/** Submittal lanes: overdue to send, then open, then accepted. */
export function submittalPriority(
  submittal: { status?: string | null; due_date?: string | null; withdrawn?: boolean },
  now: Date,
  calendar: WorkspaceCalendar | null
): number {
  if (submittal.withdrawn) return 3;
  if (isDeadlinePast(submittalDeadline(submittal), now, calendar)) return 0;
  if (submittalHolder(submittal.status) !== "closed") return 1;
  return 2;
}

/** Not sent, so no payment is late. A request with no status counts as a draft, as in the register's totals. */
export function isDraftInvoice(status: string | null | undefined): boolean {
  return (status || "draft") === "draft";
}

/** Who a request goes to: "Submitted to" only once it has gone to the agency. Null when no agency is recorded. */
export function invoiceRecipient(status: string | null | undefined, agency: string | null | undefined): string | null {
  const name = agency?.trim();
  if (!name) return null;
  return isDraftInvoice(status) || status === "internal_review" ? `For ${name}` : `Submitted to ${name}`;
}

/**
 * Past its due date and still owed, by the shared {@link isDeadlinePast} rule.
 * A draft is never overdue. Its money is not outstanding in the register
 * either. A request in internal review is, so it can be.
 */
export function isInvoiceOverdue(
  status: string | null | undefined,
  dueDate: string | null | undefined,
  now: Date,
  calendar: WorkspaceCalendar | null
): boolean {
  return !isDraftInvoice(status) && !SETTLED_INVOICE_STATUSES.includes(status ?? "") && isDeadlinePast(dueDate, now, calendar);
}

/** How a draft reads once its due date has passed. Nobody is late, so it is never "overdue" or "due". */
export const DRAFT_DATE_PASSED = "Due date passed, still a draft";

/** {@link DRAFT_DATE_PASSED} for a draft past its due date, else null. */
export function invoiceDatePassedNote(
  status: string | null | undefined,
  dueDate: string | null | undefined,
  now: Date,
  calendar: WorkspaceCalendar | null
): string | null {
  return isDraftInvoice(status) && isDeadlinePast(dueDate, now, calendar) ? DRAFT_DATE_PASSED : null;
}

/**
 * Invoice lanes: overdue, then in the review/payment lane, then draft, then
 * settled (paid or rejected).
 */
export function invoicePriority(
  invoice: { status?: string | null; due_date?: string | null },
  now: Date,
  calendar: WorkspaceCalendar | null
): number {
  const status = invoice.status ?? "";
  if (isInvoiceOverdue(status, invoice.due_date, now, calendar)) return 0;
  if (["internal_review", "submitted", "approved_for_payment"].includes(status)) return 1;
  if (status === "draft") return 2;
  return 3;
}

/**
 * How a deadline reads on screen — ONE rendering, so a date does not appear as
 * `2026-08-20` in one place and `8/20/2026, 12:00:00 AM` in another.
 *
 * Half these columns are `DATE` (deliverables, milestones, submittals,
 * invoices) and half are `TIMESTAMPTZ` (grant decisions, award obligations).
 * A `DATE` is already a calendar day and is shown as that day in every zone;
 * read as an instant it would be midnight UTC, the evening before in the
 * Americas. A `TIMESTAMPTZ` is shown on the calendar of `timeZone`, the
 * workspace's zone (`lib/time/workspace-calendar.ts`), so an obligation due
 * at 11 p.m. Pacific on the 20th reads as the 20th. A caller with no workspace
 * calendar gets UTC, as before. An unparseable value is returned verbatim
 * rather than swallowed.
 */
export function formatWorkDeadlineDate(value: string | null | undefined, timeZone: string = "UTC"): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const calendarDay = /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: calendarDay ? "UTC" : (validTimeZone(timeZone) ?? "UTC"),
  });
}

/** The statuses that take a record out of the queue entirely, per record type. */
export const CLOSED_DELIVERABLE_STATUS = "complete";
export const CLOSED_MILESTONE_STATUS = "complete";
export const SETTLED_INVOICE_STATUSES: readonly string[] = ["paid", "rejected"];
