/**
 * THE ONE deadline convention for funding opportunities — shared by the
 * workspace operations summary (`workspace-summary.ts`) and the assistant
 * grants module lane (`assistant/context.ts`).
 *
 * Why this module exists (2026-08-11): `funding_opportunities.decision_state`
 * is TEXT NOT NULL DEFAULT 'monitor' (migration 20260410000042; vocabulary
 * expanded to monitor/pursue/under_review/awarded/denied/skip in
 * 20260418000056), so `!row.decision_state` is not a row the schema can
 * produce. The assistant grants lane keyed its "undecided" and "overdue
 * decision" counters on exactly that, which made both permanently 0 in
 * production, while the workspace summary correctly keyed on
 * `decision_state === 'monitor'`. The two surfaces also disagreed on the
 * closing-soon window (30 days vs 14). Extracting the predicates here makes
 * the divergence impossible rather than merely fixed.
 *
 * "Awaiting a decision" means: an open or upcoming opportunity still marked
 * 'monitor' — nobody has made the pursue-or-skip call yet. It never means a
 * null decision_state.
 */

import { calendarDayOf, isTimestampPast, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate, isDeadlinePast } from "@/lib/work/deadlines";

export const FUNDING_CLOSING_SOON_WINDOW_DAYS = 14;
const FUNDING_CLOSING_SOON_WINDOW_MS = FUNDING_CLOSING_SOON_WINDOW_DAYS * 86400000;

const PENDING_DECISION_OPPORTUNITY_STATUSES: readonly string[] = ["open", "upcoming"];

/**
 * A call's saved closing as it was given: the moment somebody entered, or the
 * plain day (`YYYY-MM-DD`) of a listing that published no time. That day is
 * stored as its last second in UTC. Every form saves whole minutes, so nothing
 * typed can match it. Read as a moment, the day turned into the next one in
 * Guam and Tokyo.
 */
export function fundingClosing(value: string | null | undefined): string | null {
  if (!value) return null;
  const at = new Date(value);
  const wholeDay = [at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds(), at.getUTCMilliseconds()].join(":") === "23:59:59:0";
  return wholeDay ? calendarDayOf(value, "UTC") : value;
}

const hasLinkedAward = (awards: unknown) => Array.isArray(awards) && awards.length > 0;

/** A linked award ends outstanding work without changing the saved decision or certifying an award notice. */
export function fundingDeadlineFacts(row: Record<string, unknown>) {
  return {
    awardRecorded: hasLinkedAward(row.funding_awards),
    has_source_backed_issuance: typeof row.has_source_backed_issuance === "boolean" ? row.has_source_backed_issuance : undefined,
    opportunityStatus: typeof row.opportunity_status === "string" ? row.opportunity_status : null,
    decisionState: typeof row.decision_state === "string" ? row.decision_state : null,
    closesAt: typeof row.closes_at === "string" ? row.closes_at : null,
    decisionDueAt: typeof row.decision_due_at === "string" ? row.decision_due_at : null,
  };
}

export type FundingOpportunityDeadlineFacts = {
  awardRecorded?: boolean;
  has_source_backed_issuance?: boolean;
  opportunityStatus?: string | null;
  decisionState?: string | null;
  closesAt?: string | null;
  decisionDueAt?: string | null;
};

/** Either a linked award or a retained notice ends pending work on this call. */
export function fundingAwardEndsWork(facts: FundingOpportunityDeadlineFacts): boolean {
  return facts.awardRecorded === true || isAwardedFundingOpportunity(facts);
}

/** A call that is still work in hand: neither won nor archived, whatever decision was saved on it. */
export function isActiveFundingCall(call: {
  awardRecorded?: boolean;
  /** The linked awards, where the read brings them in place of `awardRecorded`. */
  funding_awards?: unknown;
  has_source_backed_issuance?: boolean;
  opportunity_status?: string | null;
  decision_state?: string | null;
}): boolean {
  return call.opportunity_status !== "archived" && !fundingAwardEndsWork({
    awardRecorded: call.awardRecorded ?? hasLinkedAward(call.funding_awards),
    has_source_backed_issuance: call.has_source_backed_issuance,
    opportunityStatus: call.opportunity_status,
    decisionState: call.decision_state,
  });
}

/** An open call on Grants, Programs, a project and its funding snapshot: marked open, with no award yet. */
export function isOpenFundingCall(call: Parameters<typeof isActiveFundingCall>[0]): boolean {
  return call.opportunity_status === "open" && isActiveFundingCall(call);
}

/** Calls still in hand, by the decision saved on each: the counts Grants, a project and the Planner Agent all give. */
export function countFundingDecisions(calls: readonly Parameters<typeof isActiveFundingCall>[0][]) {
  const active = calls.filter(isActiveFundingCall);
  const count = (decision: string) => active.filter((call) => call.decision_state === decision).length;
  return { monitor: count("monitor"), pursue: count("pursue"), skip: count("skip") };
}

/** Keep the register intact. Only unissued calls still being monitored or pursued need deadline reminders. */
export function isCurrentFundingCall(
  facts: FundingOpportunityDeadlineFacts,
  now: Date,
  calendar: WorkspaceCalendar | null = null
): boolean {
  return !fundingAwardEndsWork(facts) && facts.has_source_backed_issuance === false
    && PENDING_DECISION_OPPORTUNITY_STATUSES.includes(facts.opportunityStatus ?? "")
    && (facts.decisionState === "monitor" || facts.decisionState === "pursue")
    && !isDeadlinePast(fundingClosing(facts.closesAt), now, calendar);
}

/**
 * Marked awarded, decided awarded, or backed by a stored award notice. Each one
 * calls for an award record. A decision saved as "awarded" counts on its own,
 * because the call's status is a separate field that may still say otherwise.
 * None of these says that a notice is on file.
 */
export function isAwardedFundingOpportunity(
  facts: Pick<FundingOpportunityDeadlineFacts, "opportunityStatus" | "decisionState"> & { has_source_backed_issuance?: boolean }
): boolean {
  return facts.has_source_backed_issuance === true
    || facts.opportunityStatus === "awarded"
    || facts.decisionState === "awarded";
}

/** Count each kind of deadline. A single call can have both a coming close and an overdue decision. */
export function describeFundingDeadlines(counts: {
  closingSoon: number;
  decisionSoon?: number;
  overdueDecision: number;
}) {
  const windows = counts.closingSoon;
  const internal = counts.decisionSoon ?? 0;
  return [
    windows ? `${windows} ${windows === 1 ? "window closes" : "windows close"} within ${FUNDING_CLOSING_SOON_WINDOW_DAYS} days.` : null,
    internal ? `${internal} ${internal === 1 ? "decision is" : "decisions are"} due within ${FUNDING_CLOSING_SOON_WINDOW_DAYS} days.` : null,
    counts.overdueDecision ? `${counts.overdueDecision} ${counts.overdueDecision === 1 ? "decision is" : "decisions are"} overdue.` : null,
  ].filter(Boolean).join(" ");
}

/** An open or upcoming opportunity still marked 'monitor' — the pursue-or-skip call has not been made. */
export function isPendingFundingDecision(
  facts: FundingOpportunityDeadlineFacts
): boolean {
  if (fundingAwardEndsWork(facts)) return false;
  if (!PENDING_DECISION_OPPORTUNITY_STATUSES.includes(facts.opportunityStatus ?? "")) return false;
  return (facts.decisionState ?? "") === "monitor";
}

/** A call we decided to pursue and have not archived or won: its closing is our deadline, before and after it passes. */
export function isApplicationOutstanding(facts: FundingOpportunityDeadlineFacts): boolean {
  return facts.decisionState === "pursue" && facts.opportunityStatus !== "archived" && !fundingAwardEndsWork(facts);
}

/** The decision states that can still wait on a decision. The others record one. */
export const UNDECIDED_FUNDING_STATES: readonly string[] = ["monitor", "under_review"];

/**
 * A decision still to come: ours to pursue or skip, or the funder's on an
 * application under review. The grants page, My Work (and so the dashboard)
 * and the daily reminders all list a decision date by this one rule. A call
 * under review has usually closed, so only a call set aside or won ends it.
 */
export function isFundingDecisionOutstanding(
  facts: FundingOpportunityDeadlineFacts
): boolean {
  if (facts.decisionState === "under_review") {
    return !fundingAwardEndsWork(facts) && facts.opportunityStatus !== "archived";
  }
  return isPendingFundingDecision(facts);
}

/**
 * The one name for `decision_due_at`, whichever decision it is: ours to pursue
 * or skip, or the funder's on an application under review. The date editor, My
 * Work and every reminder use it, so one stored date has one name.
 */
export const GRANT_DECISION_LABEL = "Grant decision";

/**
 * The call's closing date, said beside a pursue-or-skip decision date wherever
 * one is listed. The decision is ours and the closing is the funder's, so a row
 * dated by one must name the other. Null once the application is in, and when
 * no closing date is recorded.
 */
export function fundingClosingText(
  facts: FundingOpportunityDeadlineFacts,
  now: Date,
  timeZone: string,
  calendar: WorkspaceCalendar | null = null
): string | null {
  const closing = fundingClosing(facts.closesAt);
  if (!closing || !isPendingFundingDecision(facts)) return null;
  return `Call ${isDeadlinePast(closing, now, calendar) ? "closed" : "closes"} ${formatWorkDeadlineDate(closing, timeZone)}`;
}

/**
 * A decision still to come whose date has passed: the one rule behind the
 * "Decision overdue" badge, My Work and every count of overdue decisions. Ask
 * it of every call. A call under review has usually closed, so counting only
 * the calls still taking applications reported fewer than the cards show.
 */
export function isOverdueFundingDecision(facts: FundingOpportunityDeadlineFacts, now: Date): boolean {
  return isFundingDecisionOutstanding(facts) && isTimestampPast(facts.decisionDueAt, now);
}

/**
 * A call whose application window closes within the shared window, for a
 * planner who could still apply: one being watched or pursued. Once a call is
 * awarded, denied, submitted for review, skipped, closed or archived there is
 * nothing left to send in, however near its closing date is. A grant already
 * awarded was badged "Closing soon", listed first and was the only call in
 * the "Closing in 14 days" figure, because only the date was read.
 */
export function isFundingWindowClosingSoon(
  facts: FundingOpportunityDeadlineFacts,
  now: Date,
  calendar: WorkspaceCalendar | null = null
): boolean {
  // A missing notice flag reads as no notice, as on a database that predates it.
  if (!isCurrentFundingCall({ ...facts, has_source_backed_issuance: facts.has_source_backed_issuance === true }, now, calendar)) {
    return false;
  }
  // A current call's close has not passed, by the shared rule.
  const ahead = facts.closesAt ? new Date(facts.closesAt).getTime() - now.getTime() : Number.NaN;
  return ahead <= FUNDING_CLOSING_SOON_WINDOW_MS;
}

/**
 * A decision still to come whose recorded date is ahead and inside the shared
 * window: the rule behind the "Decision due soon" badge on the Grants page and
 * every count of decisions due. It is never the closing date: a call with only
 * a decision date was once counted as closing, and a decision due in twelve
 * days on a call that closes in March was reported as no deadline at all.
 */
export function isFundingDecisionDueSoon(
  facts: FundingOpportunityDeadlineFacts,
  now: Date
): boolean {
  if (!isFundingDecisionOutstanding(facts) || isTimestampPast(facts.decisionDueAt, now)) return false;
  const ahead = facts.decisionDueAt ? new Date(facts.decisionDueAt).getTime() - now.getTime() : Number.NaN;
  return ahead <= FUNDING_CLOSING_SOON_WINDOW_MS;
}

/** Grants and the Planner Agent start with the oldest overdue decision on a
 * live call. Keep the next future date for the separate upcoming queue too.
 * The count is every overdue decision, as the cards show it, so a call under
 * review or past its closing is counted, and is named only after the live ones. */
export function fundingDeadlineQueue<T extends { id: string }>(
  calls: readonly T[],
  factsOf: (call: T) => FundingOpportunityDeadlineFacts,
  now: Date,
  calendar: WorkspaceCalendar | null = null
) {
  type Deadline = { call: T; kind: "close" | "decision"; at: number };
  let upcoming: Deadline | null = null;
  let overdue: Deadline | null = null;
  let otherOverdue: Deadline | null = null;
  let overdueCount = 0;
  const earlier = (a: Deadline, b: Deadline | null) =>
    !b || a.at < b.at || (a.at === b.at && a.call.id < b.call.id) ? a : b;
  for (const call of calls) {
    const facts = factsOf(call);
    const current = isCurrentFundingCall(facts, now, calendar);
    if (current && facts.closesAt) {
      // A current call's close has not passed, even in the last hours of a listing's plain day.
      const at = Date.parse(facts.closesAt);
      if (!Number.isNaN(at)) upcoming = earlier({ call, kind: "close", at }, upcoming);
    }
    if (facts.decisionDueAt && isFundingDecisionOutstanding(facts)) {
      const decision = { call, kind: "decision" as const, at: Date.parse(facts.decisionDueAt) };
      if (isOverdueFundingDecision(facts, now)) {
        overdueCount++;
        if (current) overdue = earlier(decision, overdue);
        else otherOverdue = earlier(decision, otherOverdue);
      } else if (decision.at >= now.getTime()) {
        upcoming = earlier(decision, upcoming);
      }
    }
  }
  return { lead: overdue ?? upcoming ?? otherOverdue, upcoming, overdue: overdue ?? otherOverdue, overdueCount };
}
