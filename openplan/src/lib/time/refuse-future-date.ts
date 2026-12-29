import { NextResponse } from "next/server";
import { verifiedTodayInWorkspace, type WorkspaceCalendarReader } from "@/lib/time/workspace-calendar";

/**
 * The refusal for a date the workspace has not reached, or null when every
 * date may stand. The day is the workspace's own, never the server's, and a
 * calendar that cannot be verified refuses too: 503 for that, 422 for a date
 * in the future.
 *
 * With no workspace time zone the day is UTC's. That is stricter than
 * `isAfterToday` on purpose: the database trigger that marks a reimbursement
 * request paid uses UTC too, so a later day allowed here would be refused there.
 *
 * Pass only dates being entered now. A future date saved before this rule
 * stays readable, and the rest of its record stays editable.
 */
export async function refuseFutureDate(
  supabase: WorkspaceCalendarReader,
  workspaceId: string,
  dates: readonly string[],
  label: "payment date" | "date received"
): Promise<NextResponse | null> {
  if (!dates.length) return null;
  const today = await verifiedTodayInWorkspace(supabase, workspaceId);
  if (today === null) {
    return NextResponse.json({ error: "Could not verify the workspace calendar. Check the time zone and try again." }, { status: 503 });
  }
  return dates.some((date) => date > today)
    ? NextResponse.json({ error: `The ${label} is in the future on the workspace calendar.` }, { status: 422 })
    : null;
}
