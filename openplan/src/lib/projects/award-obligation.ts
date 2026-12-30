import { latestTodayAnywhere, todayIn, verifiedTodayInWorkspace, type WorkspaceCalendarReader } from "@/lib/time/workspace-calendar";
import { FUNDING_AWARD_CLOSED_SPENDING_STATUS, fundingAwardObligationStanding } from "@/lib/programs/catalog";
import { isRescindedAward } from "@/lib/grants/award-handoff";
import type { FundingAwardLike } from "@/lib/projects/funding";
import { CLOSED_MILESTONE_STATUS } from "@/lib/work/deadlines";

/**
 * Whether an obligation is already met, for reads that carry one side of the
 * pair and embed the other. The rule is `awardObligationMetOn`: the award's
 * obligated date, or the date on its completed obligation milestone. Either
 * one ends the deadline on both records, so neither is listed as due. An award
 * the funder rescinded ends its milestones' dates too.
 */

/** Add this to every milestone read that lists or counts dates. It holds `CURRENT_TERMS_SELECT`, written out so the column check can read it. */
export const MILESTONE_AWARD_SELECT =
  "funding_awards(obligated_on, spending_status, title, current_handoff_revision_id, current_terms:funding_award_handoff_revisions!funding_awards_current_handoff_revision_id_id_project_id_w_fkey(state:terms->issuanceDisposition->>state))";

type Row = Record<string, unknown>;

export const OBLIGATION_DATE_MESSAGE = "Enter the date the award was obligated, today or earlier. Use the obligation deadline for a planned date.";

export async function checkObligationDate(db: WorkspaceCalendarReader, workspaceId: string, day: string) {
  const today = await verifiedTodayInWorkspace(db, workspaceId);
  if (today === null) {
    return { status: 503, error: "The workspace calendar could not be checked. Try again before recording the obligation." };
  }
  return day > today ? { status: 400, error: OBLIGATION_DATE_MESSAGE } : null;
}

// Exclude settled history before the row cap. The sweep spans time zones, so
// include dates after the last zone's day and recheck each workspace below.
export function unsettledObligationFilter(now: Date, zone = "Etc/GMT+12") {
  return 'obligated_on.is.null,obligated_on.gt."' + todayIn(zone, now) + '"';
}

/** A to-one embed arrives as an object, or as an array from an untyped client. */
function one(value: unknown): Row | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && typeof first === "object" ? (first as Row) : null;
}

/**
 * The date an award's obligation was met, or null (KI-2026-11-16-140). The
 * award's own obligated-on date wins, because the award row, the worksheet and
 * the pre-obligation warning read only that date (review 95); the completed
 * obligation milestone's date counts when the award has none. Completing the
 * milestone writes its date to an empty `obligated_on`, so the two agree. An
 * award with either no longer has an obligation deadline ahead of it.
 */
export function awardObligationMetOn(award: FundingAwardLike): { date: string; source: "milestone" | "award" } | null {
  if (!award.obligated_on && !award.obligation_completed_on) return null;
  const today = award.obligationToday ?? latestTodayAnywhere();
  if (award.obligated_on && award.obligated_on <= today) return { date: award.obligated_on, source: "award" };
  if (award.obligation_completed_on && award.obligation_completed_on <= today) return { date: award.obligation_completed_on, source: "milestone" };
  return null;
}

export function isClosedAward(status: unknown) {
  return status === FUNDING_AWARD_CLOSED_SPENDING_STATUS;
}

/** No upcoming work on a closed award. Keep a past date for review if the evidence is inconclusive. */
export function listedAwardObligation(award: Parameters<typeof fundingAwardObligationStanding>[0], now: Date) {
  const standing = fundingAwardObligationStanding(award, now);
  return standing.state === "open" || (standing.state === "review" && standing.pastDue) ? standing : null;
}

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/** For an award row selecting `project_milestones(milestone_type, status, actual_date)` and, unless filtered on, `obligated_on`: the date it was met, or null. */
export function awardRowObligationMetOn(row: Row, obligationToday?: string): string | null {
  const milestones = Array.isArray(row.project_milestones) ? (row.project_milestones as Row[]) : [];
  const done = milestones.find(
    (item) => item.milestone_type === "obligation" && item.status === CLOSED_MILESTONE_STATUS && text(item.actual_date)
  );
  return awardObligationMetOn({ obligationToday, obligated_on: text(row.obligated_on), obligation_completed_on: text(done?.actual_date) })?.date ?? null;
}

export function awardRowObligationMet(row: Row, obligationToday?: string): boolean {
  return awardRowObligationMetOn(row, obligationToday) !== null;
}

/** For a milestone row selecting `milestone_type` and `MILESTONE_AWARD_SELECT`: the award's obligated date, or null. */
export function milestoneObligationMetOn(row: Row, obligationToday?: string): string | null {
  if (row.milestone_type !== "obligation") return null;
  return awardObligationMetOn({ obligationToday, obligated_on: text(one(row.funding_awards)?.obligated_on) })?.date ?? null;
}

/** Closing the award ends only the obligation deadline. It does not establish when it was met. */
function withdrawalReason(row: Row) {
  const award = one(row.funding_awards);
  if (award && isRescindedAward(award)) return "rescinded";
  return row.milestone_type === "obligation" && isClosedAward(award?.spending_status)
    ? "closed" : null;
}

/** Whether the milestone's date no longer counts as due. An award whose state could not be read keeps its date. */
export function milestoneDateEnded(row: Row, obligationToday?: string): boolean {
  return milestoneObligationMetOn(row, obligationToday) !== null || withdrawalReason(row) !== null;
}

/**
 * The milestone as its award leaves it: complete once the award is obligated,
 * and withdrawn when the award closed or was rescinded. A completed one, or
 * one with no such award, is returned as it is.
 */
export function withAwardObligation<T extends Row>(row: T): T {
  if (row.status === CLOSED_MILESTONE_STATUS) return row;
  const metOn = milestoneObligationMetOn(row);
  if (!metOn) {
    const withdrawn = withdrawalReason(row);
    return withdrawn ? { ...row, withdrawn } : row;
  }
  return { ...row, status: CLOSED_MILESTONE_STATUS, actual_date: row.actual_date ?? metOn };
}
