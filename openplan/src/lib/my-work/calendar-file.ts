import { addDays, COMING_UP_KIND_LABELS, type ComingUpItem } from "@/lib/dashboard/coming-up";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

/**
 * A calendar file (RFC 5545) of dated work, for Outlook, Google Calendar or
 * Apple Calendar.
 *
 * Every event is an all-day event on the day the app already shows. The day
 * arrives as `YYYY-MM-DD` on the workspace's calendar and is never parsed as
 * an instant here: a grant closing at 8 p.m. Pacific on the 14th is stored as
 * 03:00 UTC on the 15th, and reading it again would move it a day.
 *
 * The identifier of an event is its source and record id at this address, so a
 * second download carries the same identifiers and a calendar app can update
 * an event it already holds.
 */

export const DEADLINE_CALENDAR_CONTENT_TYPE = "text/calendar; charset=utf-8";
export const DEADLINE_CALENDAR_FILENAME = "openplan-deadlines.ics";

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;
const LINE_OCTETS = 75;
const encoder = new TextEncoder();

/** Escape a TEXT value: backslash, semicolon, comma and line breaks. Other control characters are dropped. */
function escapeCalendarText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/\p{Cc}/gu, "");
}

/**
 * Fold one content line at 75 octets. A continuation starts with one space,
 * which counts toward its 75. A character is never split between lines.
 */
export function foldCalendarLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (octets + size > LINE_OCTETS) {
      parts.push(current);
      current = " ";
      octets = 1;
    }
    current += character;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n");
}

const compactDay = (day: string) => day.replace(/-/g, "");

/** `20261224T235959Z`, the UTC form RFC 5545 uses for a timestamp. */
function utcStamp(instant: Date): string {
  return `${instant.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
}

export type DeadlineCalendarInput = {
  events: readonly ComingUpItem[];
  /** The address the app is served from, for record links and identifiers. */
  origin: string;
  generatedAt: Date;
  /** Says which calendar the days are on when it is not the workspace's own (`calendarDayNote`). */
  dayNote?: string;
};

/** Build the file. Throws on a day that is not `YYYY-MM-DD`, so a bad date never becomes a wrong event. */
export function buildDeadlineCalendar({ events, origin, generatedAt, dayNote }: DeadlineCalendarInput): string {
  const host = new URL(origin).host;
  const stamp = utcStamp(generatedAt);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//OpenPlan//Deadlines//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:OpenPlan deadlines",
  ];
  for (const event of events) {
    if (!CALENDAR_DAY.test(event.dueOn)) throw new Error("A deadline has no calendar day");
    const link = new URL(event.href, origin).toString();
    // One record can have two deadlines, so the name says which one this is.
    const name = `${COMING_UP_KIND_LABELS[event.kind]}: ${event.title}${event.projectName ? ` (${event.projectName})` : ""}`;
    const description = [dayNote ? `${formatWorkDeadlineDate(event.dueOn)}${dayNote}` : null, event.otherDate, link]
      .filter(Boolean)
      .join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeCalendarText(`${event.key}@${host}`)}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compactDay(event.dueOn)}`,
      // An all-day event ends at the start of the next day.
      `DTEND;VALUE=DATE:${compactDay(addDays(event.dueOn, 1))}`,
      `SUMMARY:${escapeCalendarText(name)}`,
      `DESCRIPTION:${escapeCalendarText(description)}`,
      `URL:${link}`,
      // A deadline does not block the day as busy.
      "TRANSP:TRANSPARENT",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldCalendarLine).join("\r\n")}\r\n`;
}
