"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

import { calendarDayOf, formatRecordStamp, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";

/**
 * The workspace's time zone, for client components that print a saved time.
 *
 * `toLocaleString("en-US")` reads the clock of whatever runs it: the server in
 * UTC, then the reader's computer. The two disagree, so React rejects the page
 * (error 418), and neither names its zone. Outside the shell the zone is UTC,
 * which the stamp says.
 */
const WorkspaceTimeZoneContext = createContext<string>(UTC_TIME_ZONE);

export function WorkspaceTimeZoneProvider({ timeZone, children }: { timeZone: string; children: ReactNode }) {
  return <WorkspaceTimeZoneContext.Provider value={timeZone}>{children}</WorkspaceTimeZoneContext.Provider>;
}

/** Keep the clock named beside an input fixed while a person edits it. */
export function useWorkspaceInputZone() {
  const zone = useContext(WorkspaceTimeZoneContext);
  const [opened] = useState(zone);
  return opened;
}

/** Prints a saved time in the workspace's zone, named: "Dec 24, 2026, 5:10 PM PST". */
export function useRecordStamp(): (value: string | null | undefined, options?: { seconds?: boolean }) => string {
  const timeZone = useContext(WorkspaceTimeZoneContext);
  return useCallback((value, options) => formatRecordStamp(value, timeZone, options), [timeZone]);
}

/** Prints only the day a saved time fell on in the workspace: "Dec 24, 2026". */
export function useRecordDay(): (value: string | null | undefined) => string {
  const timeZone = useContext(WorkspaceTimeZoneContext);
  return useCallback((value) => formatRecordStamp(calendarDayOf(value, timeZone) ?? value, timeZone), [timeZone]);
}

/** The same stamp, for a server component that is not handed the calendar. */
export function RecordStamp({ value }: { value: string | null | undefined }) {
  return useRecordStamp()(value);
}
