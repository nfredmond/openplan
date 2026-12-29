"use client";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { inWords } from "@/lib/text/words";
import type { ActualVersion } from "@/lib/programs/work-program/reporting";
import { formatWorkspaceRecordTime, UTC_TIME_ZONE, workspaceZoneLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const WORDS: Record<string, string> = {
  not_prepared: "Not made yet", queued: "Waiting to start", running: "In progress", succeeded: "Finished",
  review: "In review", returned: "Returned for changes", pending: "Waiting for review", superseded: "Replaced by a newer version",
  correcting: "Being corrected", opening: "Opening balance", unresolved: "Not decided yet", fte: "FTE",
};
/** A stored status, entry kind or source role in words. An unlisted value keeps its own words. */
export function workProgramWord(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return WORDS[value] ?? inWords(value);
}

const EVENT_WORDS: Record<string, string> = {
  save: "Draft saved", review: "Reviewed", submit: "Submitted", return: "Returned for changes", accept: "Accepted",
};
/** What happened to a reimbursement packet, from its history. */
export const reimbursementEventWord = (kind: string) => EVENT_WORDS[kind] ?? workProgramWord(kind);

const CalendarContext = createContext<WorkspaceCalendar | null>(null);
/** Gives every part of the work program the workspace calendar its times are shown and entered on. Null when it could not be read. */
export function WorkProgramCalendar({ calendar, children }: { calendar: WorkspaceCalendar | null; children: ReactNode }) {
  return <CalendarContext.Provider value={calendar}>{children}</CalendarContext.Provider>;
}
/** Formats a saved time on the workspace calendar, naming its zone. */
export function useSavedTime(): (value: string) => string {
  const calendar = useContext(CalendarContext);
  return useCallback((value: string) => formatWorkspaceRecordTime(value, calendar), [calendar]);
}

/** The zone a date or time is entered in here, and how its label names it. UTC when the calendar could not be read. */
export function useEntryZone(): { timeZone: string; zoneLabel: string } {
  const calendar = useContext(CalendarContext);
  return { timeZone: calendar?.timeZone ?? UTC_TIME_ZONE, zoneLabel: workspaceZoneLabel(calendar) };
}

/** An entry by who, when and what, in place of its record ID. */
export function entryName(entry: ActualVersion, staff: readonly { id: string; name: string }[] = []): string {
  return [entry.staffName ?? staff.find((person) => person.id === entry.staff_id)?.name, entry.entry_date, entry.detail.description || workProgramWord(entry.kind)].filter(Boolean).join(" · ");
}

/** File checksums and record IDs: kept for anyone verifying a file, folded away for everyone else. */
export function TechnicalDetails({ children }: { children: ReactNode }) {
  return <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Technical details</summary><p className="mt-1 break-all">{children}</p></details>;
}
