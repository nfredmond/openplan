/**
 * THE WORKSPACE CALENDAR: which calendar day it is for a workspace, and
 * whether a recorded close time has passed.
 *
 * Servers run in UTC. `new Date().toISOString().slice(0, 10)` is the UTC date,
 * which turns over at 5 p.m. Pacific, so a claim submitted that evening was
 * stamped the next day and a deadline due that day read as passed
 * (KI-2026-10-12-016). Every route that stamps or compares a planner's
 * calendar day asks this module instead, and
 * `src/test/calendar-day-slices-guard.test.ts` refuses new slices.
 *
 * WHERE THE ZONE COMES FROM, in order, and the caller is told which one:
 *
 *   1. `workspace_setting`: the IANA zone an owner or admin chose
 *      (`workspaces.time_zone`, 20261017000007).
 *   2. `home_country`: the workspace's recorded home country, only when the
 *      Unicode CLDR data built into `Intl` lists exactly one zone for it.
 *      A country with several zones (the United States, Canada, Mexico,
 *      Australia, Brazil and others) yields nothing; no zone is guessed from a
 *      subdivision or a bounding box.
 *   3. `utc_fallback`: UTC, said out loud so a caller can label it.
 *
 * Nothing here names a place. Each zone is either the workspace's own setting
 * or CLDR's answer for the workspace's own country.
 *
 * A date-only value (`YYYY-MM-DD`) is already a calendar day and is never
 * shifted into a zone. Whether a deadline has passed is one rule,
 * `isDeadlinePast` in `lib/work/deadlines.ts`, given this calendar.
 */

import { calendarDateInTimeZone, formatWorkDeadlineDate, isDeadlinePast, validTimeZone } from "@/lib/work/deadlines";

export const UTC_TIME_ZONE = "UTC";

/** The `workspaces` columns the calendar reads. */
export const WORKSPACE_CALENDAR_COLUMNS = "time_zone, home_country_code";

export type WorkspaceTimeZoneSource = "workspace_setting" | "home_country" | "utc_fallback";

export type WorkspaceCalendar = {
  /** A canonical IANA name `Intl` accepts. */
  timeZone: string;
  source: WorkspaceTimeZoneSource;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
// An instant names its offset: `Z`, `+00:00`, `-0700` or `+05`.
const EXPLICIT_OFFSET = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/** Shift a `YYYY-MM-DD` date by whole days. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return todayIn(UTC_TIME_ZONE, new Date(Date.UTC(year, month - 1, day + days)));
}

/** The same day some months later, or that month's last day when it is shorter. */
export function monthsAfter(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const lastOfMonth = new Date(Date.UTC(year, month - 1 + months + 1, 0));
  lastOfMonth.setUTCDate(Math.min(date, lastOfMonth.getUTCDate()));
  return todayIn(UTC_TIME_ZONE, lastOfMonth);
}

/** Today's calendar date, `YYYY-MM-DD`, in an IANA zone. Throws a RangeError on a zone `Intl` rejects. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return calendarDateInTimeZone(now, timeZone);
}

/**
 * The calendar day a stored value falls on in a zone.
 *
 * A date-only value is returned unchanged: `2026-10-11` read as an instant is
 * midnight UTC, which is the evening of the 10th in the Americas. An instant
 * without an explicit offset, or an unparseable value, is null.
 */
export function calendarDayOf(value: string | null | undefined, timeZone: string): string | null {
  if (!value) return null;
  const text = String(value).trim();
  if (DATE_ONLY.test(text)) return text;
  if (!EXPLICIT_OFFSET.test(text)) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return calendarDateInTimeZone(parsed, timeZone);
}

/** Compare day labels, so a short or long day at a clock change still counts once. */
export function calendarDaysUntil(value: string | null | undefined, now: Date, timeZone = UTC_TIME_ZONE): number | null {
  const day = calendarDayOf(value, timeZone);
  if (!day || !Number.isFinite(Date.parse(day))) return null;
  return (Date.parse(day) - Date.parse(todayIn(timeZone, now))) / DAY_MS;
}

/** The wall-clock time, `HH:MM` on a 24-hour clock, of an instant in a zone. Null for a date-only or unreadable value. */
export function wallClockTimeOf(value: string | null | undefined, timeZone: string): string | null {
  if (!value) return null;
  const text = String(value).trim();
  if (DATE_ONLY.test(text) || !EXPLICIT_OFFSET.test(text)) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")}`;
}

/**
 * A date a planner entered on a project record, ready for any formatter here.
 * One saved with no time of day sits at midnight on the workspace clock, and
 * comes back as the day alone. Anything else comes back as stored.
 */
export function enteredDayOrTime(value: string, timeZone: string): string {
  const day = calendarDayOf(value, timeZone);
  return day && new Date(value).getTime() % 60_000 === 0 && wallClockTimeOf(value, timeZone) === "00:00" ? day : value;
}

/**
 * A stored value as a planner reads it on the workspace calendar, written as
 * `formatRecordStamp` writes every time: "Oct 10, 2026, 4:00 PM PDT". A
 * date-only value is the day alone, never shifted. `zoneNote` says after a time
 * why it is in UTC. Null for an empty, offset-less or unreadable value, so the
 * caller decides what to print instead of a guess.
 */
export function formatRecordedMoment(
  value: string | null | undefined,
  timeZone: string,
  zoneNote: string | null = null
): string | null {
  const day = calendarDayOf(value, timeZone);
  if (!day) return null;
  if (!isDateOnly(value)) return `${formatRecordStamp(value, timeZone)}${zoneNote ? ` (${zoneNote})` : ""}`;
  const [year, month, date] = day.split("-").map(Number);
  // The day is already the workspace's; format it as a plain calendar day.
  return new Intl.DateTimeFormat("en-US", {
    timeZone: UTC_TIME_ZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

/**
 * The long form, "January 4, 2027 at 17:00 (America/Los_Angeles)": for an
 * application downloaded again, and to read reminders stored in December 2026.
 */
export function formatLongMoment(value: string | null | undefined, timeZone: string, zoneNote: string): string | null {
  const day = formatRecordedMoment(calendarDayOf(value, timeZone), timeZone);
  const time = wallClockTimeOf(value, timeZone);
  return day && time ? `${day} at ${time} (${zoneNote})` : day;
}

/**
 * The zone that reaches each calendar day first (UTC+14). POSIX `Etc/` names
 * invert the sign, so `Etc/GMT-14` is fourteen hours ahead of UTC.
 */
export const EARLIEST_TIME_ZONE = "Etc/GMT-14";

/**
 * The latest calendar date any zone has reached. A read that spans workspaces
 * (the reminder sweep) bounds its window with this, then decides each
 * workspace's own window on that workspace's calendar.
 */
export function latestTodayAnywhere(now: Date = new Date()): string {
  return todayIn(EARLIEST_TIME_ZONE, now);
}

// A `datetime-local` value: wall-clock date and time, no zone.
const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const DAY_MS = 86_400_000;

/** How far a zone's wall clock is ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs));
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value);
  const wallAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  const wholeSecond = instantMs - (((instantMs % 1000) + 1000) % 1000);
  return wallAsUtc - wholeSecond;
}

/**
 * An instant as a `datetime-local` input wants it (`YYYY-MM-DDTHH:MM`), on a
 * zone's calendar and clock. Empty for a missing, date-only, offset-less or
 * unreadable value, so the input shows nothing rather than a guess.
 */
export function dateTimeInputOf(value: string | null | undefined, timeZone: string): string {
  const time = wallClockTimeOf(value, timeZone);
  const day = calendarDayOf(value, timeZone);
  return day && time ? `${day}T${time}` : "";
}

/**
 * The UTC instant (ISO 8601) of a wall-clock date and time in a zone: what a
 * `datetime-local` input typed in the workspace's zone means.
 *
 * Daylight saving time is resolved the way `Temporal`'s "compatible" rule
 * does. A time that occurs twice (the autumn hour) is the earlier one; a time
 * that never occurs (the spring gap) moves forward by the gap, so 2:30 a.m. on
 * the spring-forward night is 3:30 a.m. Null for a value that is not a real
 * date and time, or a zone `Intl` rejects.
 */
export function instantFromWallClock(wallClock: string | null | undefined, timeZone: string): string | null {
  const match = WALL_CLOCK.exec(String(wallClock ?? "").trim());
  const zone = validTimeZone(timeZone);
  if (!match || !zone) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((field) => Number(field ?? 0));
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    return null;
  }
  const before = zoneOffsetMs(wall - DAY_MS, zone);
  const after = zoneOffsetMs(wall + DAY_MS, zone);
  const matching = [...new Set([wall - before, wall - after])]
    .filter((instant) => instant + zoneOffsetMs(instant, zone) === wall)
    .sort((left, right) => left - right);
  return new Date(matching[0] ?? wall - before).toISOString();
}

/**
 * What a form's `datetime-local` field holds, on a zone's clock: the instant,
 * or null for an empty field. Text that is not a real date and time throws,
 * naming the field, so a form refuses it. Read loosely, a year typed with five
 * digits saved the record with no date and said nothing. A time the clocks skip
 * throws too: saved, it would come back as a different time from the one typed.
 */
export function typedInstant(value: string, timeZone: string, field: string): string | null {
  if (!value.trim()) return null;
  const instant = instantFromWallClock(value, timeZone);
  if (!instant) throw new Error(`Enter a date and time for ${field}.`);
  if (dateTimeInputOf(instant, timeZone) !== value.trim().slice(0, 16)) {
    throw new Error(`The clocks skip that time in ${timeZone}. Choose another for ${field}.`);
  }
  return instant;
}

/**
 * How a date or time input names its zone: the zone itself, or UTC said out
 * loud when the workspace has none.
 */
export function timeZoneInputLabel(calendar: WorkspaceCalendar | null | undefined): string {
  if (!calendar || calendar.source === "utc_fallback") return "UTC, no workspace time zone set";
  return calendar.timeZone;
}

/** The same, for a caller whose calendar is missing only when it could not be read. */
export function workspaceZoneLabel(calendar: WorkspaceCalendar | null | undefined): string {
  return calendar ? timeZoneInputLabel(calendar) : "UTC, workspace calendar unavailable";
}

/** Why a single time is in UTC, or null when the workspace's zone is known. */
export function utcTimeNote(calendar: WorkspaceCalendar | null | undefined): string | null {
  if (!calendar) return "workspace calendar unavailable";
  return calendar.source === "utc_fallback" ? "no workspace time zone set" : null;
}

/** Explain a UTC fallback without mistaking a failed read for an unset zone. */
export function workspaceCalendarNotice(calendar: (WorkspaceCalendar & { readError?: string | null }) | null): string | null {
  if (!calendar || calendar.readError) return "Dates use UTC because the workspace calendar is unavailable.";
  return calendar.source === "utc_fallback" ? "Dates use UTC because no workspace time zone is set." : null;
}

/** What to add after a day that may not be the workspace's own. Empty when the workspace has its own calendar. */
export function calendarDayNote(calendar: LoadedWorkspaceCalendar): string {
  const verified = verifiedCalendar(calendar);
  return verified && verified.source !== "utc_fallback" ? "" : ` (${workspaceZoneLabel(verified)})`;
}

/** Label the clock used for an event, including when the workspace lookup failed. */
export function formatWorkspaceRecordTime(
  value: string | null | undefined,
  calendar: WorkspaceCalendar | null
): string {
  if (!value) return "date not recorded";
  return formatRecordedMoment(value, calendar?.timeZone ?? UTC_TIME_ZONE, utcTimeNote(calendar)) ?? "date unavailable";
}

/**
 * The same time with the zone's name alone. For a page or document that says
 * once, with `describeTimeZoneGap`, when the workspace has no zone.
 */
export function formatWorkspaceTime(
  value: string | null | undefined,
  calendar: WorkspaceCalendar | null
): string {
  if (!value) return "date not recorded";
  return formatRecordedMoment(value, calendar?.timeZone ?? UTC_TIME_ZONE) ?? "date unavailable";
}

/** Why a page's times are in UTC, or null when the workspace's zone is known. */
export function describeTimeZoneGap(calendar: WorkspaceCalendar | null): string | null {
  if (!calendar) return "The workspace time zone could not be read. Times are in UTC.";
  if (calendar.source === "utc_fallback") return "No workspace time zone is set. Times are in UTC.";
  return null;
}

/**
 * The day alone, for a sheet that is handed out: "December 24, 2026". With no
 * workspace zone the day is UTC's, which can be one off the reader's, so it
 * says "(UTC)". Setting a zone is a settings matter and is not mentioned.
 */
export function formatHandoutDay(value: string | null | undefined, calendar: WorkspaceCalendar | null): string {
  const timeZone = calendar && calendar.source !== "utc_fallback" ? calendar.timeZone : null;
  const day = formatRecordedMoment(calendarDayOf(value, timeZone ?? UTC_TIME_ZONE), UTC_TIME_ZONE);
  if (!day) return value ? "date unavailable" : "date not recorded";
  return timeZone ? day : `${day} (UTC)`;
}

/**
 * A short stamp for a list or a card: "Dec 24, 2026, 5:10 PM PST". The zone is
 * required and always named: the server's own clock printed a 2 p.m. meeting
 * as 10 p.m. A workspace with no zone says UTC. A date-only value is the day
 * alone. A missing value is "Unknown", and a value with no readable instant is
 * printed as stored. `seconds` is for a page that re-reads itself, where two
 * reads can fall in the same minute.
 */
export function formatRecordStamp(value: string | null | undefined, timeZone: string, { seconds = false } = {}): string {
  if (!value) return "Unknown";
  const text = String(value).trim();
  const parsed = new Date(text);
  if (DATE_ONLY.test(text)) {
    // "2026-02-31" would roll into March. Print an impossible day as stored.
    const real = !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(text);
    return real ? (formatWorkDeadlineDate(text) ?? value) : value;
  }
  if (!EXPLICIT_OFFSET.test(text) || Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US", {
    timeZone: validTimeZone(timeZone) ?? UTC_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    timeZoneName: "short",
  });
}

/** Whether a value is a calendar day (`YYYY-MM-DD`) rather than an instant. */
export function isDateOnly(value: string | null | undefined): boolean {
  return typeof value === "string" && DATE_ONLY.test(value.trim());
}

/**
 * Whether a recorded TIMESTAMPTZ (a close time, a decision deadline) has passed.
 *
 * An instant is compared as an instant: a call that closed at 09:00 UTC has
 * closed at 09:00 UTC, not at the end of that day anywhere, so no calendar is
 * needed. This is `isDeadlinePast` for a column that stores a moment. A
 * date-only value is past once the day has ended everywhere. A missing value, an
 * unparseable one, or a timestamp with no offset is not past: a record with no
 * readable deadline has not missed one.
 */
export function isTimestampPast(isoInstant: string | null | undefined, now: Date): boolean {
  if (!isoInstant) return false;
  const text = String(isoInstant).trim();
  return (DATE_ONLY.test(text) || EXPLICIT_OFFSET.test(text)) && isDeadlinePast(text, now, null);
}

type IntlLocaleWithTimeZones = Intl.Locale & { getTimeZones?: () => string[] | undefined };

/**
 * The zone for a home country, only when CLDR lists exactly one. Null for a
 * multi-zone country, an unknown code, or a runtime without
 * `Intl.Locale.prototype.getTimeZones`.
 */
export function singleTimeZoneForCountry(countryCode: unknown): string | null {
  if (typeof countryCode !== "string" || !/^[A-Za-z]{2}$/.test(countryCode)) return null;
  try {
    const locale = new Intl.Locale(`und-${countryCode.toUpperCase()}`) as IntlLocaleWithTimeZones;
    if (typeof locale.getTimeZones !== "function") return null;
    const zones = locale.getTimeZones();
    return Array.isArray(zones) && zones.length === 1 ? validTimeZone(zones[0]) : null;
  } catch {
    return null;
  }
}

/** The workspace's zone from its row, and which rule chose it. */
export function resolveWorkspaceTimeZone(
  row: { time_zone?: unknown; home_country_code?: unknown } | null | undefined
): WorkspaceCalendar {
  const stated = typeof row?.time_zone === "string" ? validTimeZone(row.time_zone) : null;
  if (stated) return { timeZone: stated, source: "workspace_setting" };
  const fromCountry = singleTimeZoneForCountry(row?.home_country_code);
  if (fromCountry) return { timeZone: fromCountry, source: "home_country" };
  return { timeZone: UTC_TIME_ZONE, source: "utc_fallback" };
}

// `PromiseLike`, not `Promise`: a PostgrestBuilder is thenable, not a Promise.
type WorkspaceRowQuery = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string
      ) => {
        maybeSingle: () => PromiseLike<{ data: unknown; error: { message: string } | null }>;
      };
    };
  };
};

/**
 * Any Supabase client. Typed loosely on purpose: comparing the real client's
 * generic `from` with a narrow structural type makes TypeScript give up
 * (TS2589) at every call site. The one query is typed inside.
 */
export type WorkspaceCalendarReader = { from: (table: string) => unknown };

export type LoadedWorkspaceCalendar = WorkspaceCalendar & {
  /** The saved `time_zone` exactly as stored, or null when none is saved or the read failed. */
  setting: string | null;
  /** What applies when no zone is saved: the home-country zone or UTC. */
  fallback: WorkspaceCalendar;
  /** The read's error, when the row could not be read. The calendar is then UTC. */
  readError: string | null;
};

const UTC_CALENDAR: WorkspaceCalendar = { timeZone: UTC_TIME_ZONE, source: "utc_fallback" };

/**
 * Read a workspace's calendar. Never throws and never blocks the caller's
 * write: a failed read (including a database where 20261017000007 is not yet
 * applied, so `time_zone` does not exist) answers UTC with the error attached,
 * which is what every caller did before this module existed.
 */
export async function loadWorkspaceCalendar(
  supabase: WorkspaceCalendarReader,
  workspaceId: string
): Promise<LoadedWorkspaceCalendar> {
  try {
    const { data, error } = await (supabase as WorkspaceRowQuery)
      .from("workspaces")
      .select(WORKSPACE_CALENDAR_COLUMNS)
      .eq("id", workspaceId)
      .maybeSingle();
    if (error || !data) {
      // A missing workspace is different from a workspace that has no saved zone.
      return { ...UTC_CALENDAR, setting: null, fallback: UTC_CALENDAR, readError: error?.message || "Workspace calendar unavailable" };
    }
    const row = data as { time_zone?: unknown; home_country_code?: unknown };
    return {
      ...resolveWorkspaceTimeZone(row),
      setting: typeof row?.time_zone === "string" && row.time_zone ? row.time_zone : null,
      fallback: resolveWorkspaceTimeZone({ home_country_code: row?.home_country_code }),
      readError: null,
    };
  } catch (error) {
    return {
      ...UTC_CALENDAR,
      setting: null,
      fallback: UTC_CALENDAR,
      readError: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Today in the workspace's zone, with the zone and its source. */
export async function todayInWorkspace(
  supabase: WorkspaceCalendarReader,
  workspaceId: string,
  now: Date = new Date()
): Promise<LoadedWorkspaceCalendar & { today: string }> {
  const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
  return { ...calendar, today: todayIn(calendar.timeZone, now) };
}

/**
 * Whether the day of something said to have already happened is still ahead of
 * the workspace. With no zone of its own to go by, a day is ahead only once it
 * is ahead everywhere, so a planner east of UTC can still record today. A value
 * that is no date is not ahead; the write itself answers for it.
 */
export function isAfterToday(value: string, calendar: WorkspaceCalendar, now: Date = new Date()): boolean {
  const timeZone = calendar.source === "utc_fallback" ? EARLIEST_TIME_ZONE : calendar.timeZone;
  const day = calendarDayOf(value, timeZone);
  return day !== null && day > todayIn(timeZone, now);
}

/** The calendar, or null when it cannot be verified: the read failed, or the saved zone is one `Intl` rejects. */
export function verifiedCalendar(calendar: LoadedWorkspaceCalendar): WorkspaceCalendar | null {
  if (calendar.readError !== null || (calendar.setting && calendar.source !== "workspace_setting")) return null;
  return { timeZone: calendar.timeZone, source: calendar.source };
}

/**
 * Today on the workspace calendar, or null when that calendar cannot be
 * verified. A route refusing a future date asks this, so an unreadable calendar is never read
 * as UTC and a planner ahead of UTC is not told today is the future.
 */
export async function verifiedTodayInWorkspace(
  supabase: WorkspaceCalendarReader,
  workspaceId: string,
  now: Date = new Date()
): Promise<string | null> {
  const calendar = verifiedCalendar(await loadWorkspaceCalendar(supabase, workspaceId));
  return calendar && todayIn(calendar.timeZone, now);
}

/** Today in the browser's own zone. For client code stamping a date the planner submits. */
export function browserToday(now: Date = new Date()): string {
  const zone = validTimeZone(Intl.DateTimeFormat("en-US").resolvedOptions().timeZone) ?? UTC_TIME_ZONE;
  return todayIn(zone, now);
}
