"use client";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const WORDS: Record<string, string> = {
  not_prepared: "Not made yet", queued: "Waiting to start", running: "In progress", succeeded: "Finished",
  review: "In review", returned: "Returned for changes", pending: "Waiting for review", superseded: "Replaced by a newer version",
  correcting: "Being corrected", opening: "Opening balance",
};
/** A stored status, entry kind or source role in words. An unlisted value keeps its own words. */
export function workProgramWord(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return WORDS[value] ?? value.replace(/_/g, " ").replace(/^./, letter => letter.toUpperCase());
}

const EVENT_WORDS: Record<string, string> = {
  save: "Draft saved", review: "Reviewed", submit: "Submitted", return: "Returned for changes", accept: "Accepted",
};
/** What happened to a reimbursement packet, from its history. */
export const reimbursementEventWord = (kind: string) => EVENT_WORDS[kind] ?? workProgramWord(kind);

const CalendarContext = createContext<WorkspaceCalendar | null>(null);
/** Gives every part of the work program the workspace calendar its saved times are shown on. */
export function WorkProgramCalendar({ calendar, children }: { calendar: WorkspaceCalendar; children: ReactNode }) {
  return <CalendarContext.Provider value={calendar}>{children}</CalendarContext.Provider>;
}
/** Formats a saved time on the workspace calendar, naming its zone. */
export function useSavedTime(): (value: string) => string {
  const calendar = useContext(CalendarContext);
  return useCallback((value: string) => formatWorkspaceRecordTime(value, calendar), [calendar]);
}

/** File checksums and record IDs: kept for anyone verifying a file, folded away for everyone else. */
export function TechnicalDetails({ children }: { children: ReactNode }) {
  return <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Technical details</summary><p className="mt-1 break-all">{children}</p></details>;
}
