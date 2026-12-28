import { isAfterToday, loadWorkspaceCalendar, type WorkspaceCalendarReader } from "@/lib/time/workspace-calendar";

/**
 * Why a milestone's completion date or a submittal's sent date may not be
 * saved, or null when it may. Both say something has happened, so neither can
 * be a day the workspace has not reached.
 */
export async function futureOutcomeRefusal(
  supabase: WorkspaceCalendarReader,
  workspaceId: string,
  record: { recordType: string; actualDate?: string | null; submittedOn?: string | null; submittedAt?: string | null }
): Promise<string | null> {
  const milestone = record.recordType === "milestone";
  const day = milestone ? record.actualDate : record.submittedOn ?? record.submittedAt;
  if (!day || !isAfterToday(day, await loadWorkspaceCalendar(supabase, workspaceId))) return null;
  return milestone ? "The completion date cannot be in the future." : "The sent date cannot be in the future.";
}
