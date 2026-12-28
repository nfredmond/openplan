import { z } from "zod";
import {
  UTC_TIME_ZONE,
  instantFromWallClock,
  isAfterToday,
  loadWorkspaceCalendar,
  type WorkspaceCalendarReader,
} from "@/lib/time/workspace-calendar";

/** A day that exists. `2026-02-31` has the right shape and is no day. */
export const recordDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => instantFromWallClock(`${value}T00:00`, UTC_TIME_ZONE) !== null);

/**
 * Why a milestone's completion date, a submittal's sent date or the date of a
 * decision with an outcome may not be saved, or null when it may. Each says
 * something has happened, so none can be a day the workspace has not reached.
 */
export async function futureOutcomeRefusal(
  supabase: WorkspaceCalendarReader,
  workspaceId: string,
  record: {
    recordType: string;
    status?: string;
    actualDate?: string | null;
    submittedOn?: string | null;
    submittedAt?: string | null;
    decidedAt?: string;
  }
): Promise<string | null> {
  const [day, refusal] =
    record.recordType === "milestone"
      ? [record.actualDate, "The completion date cannot be in the future."]
      : record.recordType === "decision"
        ? // A proposed decision has not been made, so its date may be ahead.
          [record.status === "approved" || record.status === "rejected" ? record.decidedAt : null, "Enter the date it was decided, today or earlier."]
        : [record.submittedOn ?? record.submittedAt, "The sent date cannot be in the future."];
  return day && isAfterToday(day, await loadWorkspaceCalendar(supabase, workspaceId)) ? refusal : null;
}
