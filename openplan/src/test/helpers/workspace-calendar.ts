import { UTC_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/** The calendar of a workspace that set this zone, or of one with no zone for UTC, the fallback. */
export function calendarIn(timeZone: string): WorkspaceCalendar {
  return { timeZone, source: timeZone === UTC_TIME_ZONE ? "utc_fallback" : "workspace_setting" };
}

export const PACIFIC_CALENDAR = calendarIn("America/Los_Angeles");
export const TOKYO_CALENDAR = calendarIn("Asia/Tokyo");
export const NO_ZONE = calendarIn(UTC_TIME_ZONE);
