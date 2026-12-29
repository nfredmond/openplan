import { todayIn, verifiedTodayInWorkspace, type WorkspaceCalendarReader } from "@/lib/time/workspace-calendar";
import { awardObligationMetOn } from "@/lib/projects/funding";
import { CLOSED_MILESTONE_STATUS } from "@/lib/work/deadlines";

/**
 * Whether an obligation is already met, for reads that carry one side of the
 * pair and embed the other. The rule is `awardObligationMetOn`: the award's
 * obligated date, or the date on its completed obligation milestone. Either
 * one ends the deadline on both records, so neither is listed as due.
 */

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

/** For a milestone row selecting `milestone_type` and `funding_awards(obligated_on)`: the award's obligated date, or null. */
export function milestoneObligationMetOn(row: Row, obligationToday?: string): string | null {
  if (row.milestone_type !== "obligation") return null;
  return awardObligationMetOn({ obligationToday, obligated_on: text(one(row.funding_awards)?.obligated_on) })?.date ?? null;
}

/** The milestone as it stands once its award is obligated: complete on that date. Other milestones are returned as they are. */
export function withAwardObligation<T extends Row>(row: T): T {
  const metOn = milestoneObligationMetOn(row);
  if (!metOn || row.status === CLOSED_MILESTONE_STATUS) return row;
  return { ...row, status: CLOSED_MILESTONE_STATUS, actual_date: row.actual_date ?? metOn };
}
