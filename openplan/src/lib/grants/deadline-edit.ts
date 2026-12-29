import { isTrackedGrantsGovListing } from "@/lib/grants/grants-gov";
import { fundingClosing } from "@/lib/operations/funding-decision-status";
import { UTC_TIME_ZONE, calendarDayOf, dateTimeInputOf, formatRecordedMoment, instantFromWallClock, isDateOnly } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate, validTimeZone } from "@/lib/work/deadlines";

/** `opensAt` is what `fundingOpening` gives: a moment, or a listing's plain day. */
export type RecordedGrantDeadlines = { opensAt: string | null; closesAt: string | null; decisionDueAt: string | null };
export type GrantDeadlineDraft = { opensAt: string; closesAt: string; decisionDueAt: string };
export type GrantDeadlinePatch = Partial<RecordedGrantDeadlines>;

export const GRANT_DEADLINE_FIELDS = [
  { name: "opensAt", label: "Application opening date" },
  { name: "closesAt", label: "Application closing deadline" },
  { name: "decisionDueAt", label: "Grant decision deadline" },
] as const;

/** Midnight UTC, which is how a listing's opening day is stored. */
function isMidnightUtc(value: string): boolean {
  return new Date(value).getTime() % 86_400_000 === 0;
}

/**
 * An opportunity's saved opening as it was given: the moment somebody entered,
 * or the plain day (`YYYY-MM-DD`) a grants.gov listing published. The listing
 * has no time, so its day is stored as midnight UTC. That is also 4 p.m. the
 * day before in Los Angeles and 9 a.m. in Tokyo, so the time alone cannot say
 * which it is, and only a record that still names its listing is read as a day.
 * `fundingClosing` is the same answer for a closing.
 */
export function fundingOpening(row: {
  opens_at?: string | null;
  cadence_label?: string | null;
  summary?: string | null;
}): string | null {
  if (!row.opens_at) return null;
  return isMidnightUtc(row.opens_at) && isTrackedGrantsGovListing(row) ? calendarDayOf(row.opens_at, UTC_TIME_ZONE) : row.opens_at;
}

/**
 * An opening somebody entered, as it is stored. On a record tracked from a
 * listing, one that lands on midnight UTC is kept a millisecond later, or it
 * would read back as the listing's day.
 */
export function enteredOpening(row: Parameters<typeof isTrackedGrantsGovListing>[0], opensAt: string | null): string | null {
  if (!opensAt || !isMidnightUtc(opensAt) || !isTrackedGrantsGovListing(row)) return opensAt;
  return new Date(new Date(opensAt).getTime() + 1).toISOString();
}

/**
 * An opportunity date with its time. grants.gov publishes days with no time,
 * and a precise local time would fabricate one, so `fundingOpening` and
 * `fundingClosing` give those as plain days, and a closing day says to check
 * the NOFO.
 *
 * A time a planner entered is shown on the workspace's clock with the zone
 * named: "March 4, 2027 at 17:00 (America/Chicago)". Printed on the server's
 * own clock with no zone, a 5:00 PM deadline read as 3:00 PM on one machine
 * and 11:00 PM on a UTC host, which is after the real deadline. A caller with
 * no workspace zone gets UTC, said out loud.
 *
 * A pursue-or-skip decision date ("decision") and a proposal's questions
 * deadline ("questions") are always ones a planner entered, so each
 * always carries its time and zone. Shown as a day alone, 6:00 PM on January 20 in Chicago read "Jan 21" in a workspace with
 * no saved zone, with nothing to say the day was a UTC one.
 */
export function formatDeadline(
  value: string | null | undefined,
  kind: "opens" | "closes" | "decision" | "questions",
  timeZone: string = UTC_TIME_ZONE
) {
  const given = kind === "closes" ? fundingClosing(value) : value;
  if (!given) return "Not set";
  if (!isDateOnly(given)) return formatRecordedMoment(given, validTimeZone(timeZone) ?? UTC_TIME_ZONE) ?? given;
  const day = formatWorkDeadlineDate(given) ?? given;
  return kind === "closes" ? `${day} (deadline time per NOFO)` : day;
}

/** A saved date as its field shows it: minutes on the workspace's clock, or the whole of a listing's published day. */
function deadlineInputOf(name: keyof RecordedGrantDeadlines, value: string | null | undefined, timeZone: string): string {
  const given = name === "closesAt" ? fundingClosing(value) : value;
  if (name === "decisionDueAt" || !isDateOnly(given)) return dateTimeInputOf(given, timeZone);
  return `${given}T${name === "opensAt" ? "00:00" : "23:59"}`;
}

/** Display minutes on the workspace's clock without replacing the original timestamp strings. */
export function grantDeadlineDraft(recorded: RecordedGrantDeadlines, timeZone: string): GrantDeadlineDraft {
  if (!validTimeZone(timeZone)) throw new Error("The workspace time zone could not be read. Reload before editing dates.");
  const draft: GrantDeadlineDraft = { opensAt: "", closesAt: "", decisionDueAt: "" };
  for (const { name, label } of GRANT_DEADLINE_FIELDS) {
    const value = recorded[name];
    draft[name] = deadlineInputOf(name, value, timeZone);
    if (value !== null && !draft[name]) throw new Error(`${label} could not be read. Reload before editing dates.`);
  }
  return draft;
}

/** A refused entry, and the box it is about, so the form can say it there. */
export class GrantDeadlineEntryError extends Error {
  constructor(readonly field: keyof RecordedGrantDeadlines, message: string) {
    super(message);
  }
}

/** Omit untouched fields so displaying minutes never rewrites retained precision. */
export function grantDeadlinePatch(
  recorded: RecordedGrantDeadlines,
  draft: GrantDeadlineDraft,
  timeZone: string
): GrantDeadlinePatch {
  const original = grantDeadlineDraft(recorded, timeZone);
  const patch: GrantDeadlinePatch = {};
  for (const { name, label } of GRANT_DEADLINE_FIELDS) {
    const local = draft[name];
    if (local === original[name]) continue;
    if (local === "") {
      patch[name] = null;
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) throw new GrantDeadlineEntryError(name, `Enter a valid date and time for ${label.toLowerCase()}.`);
    const instant = instantFromWallClock(local, timeZone);
    // The shared helper advances a nonexistent daylight-saving time. An edit
    // must instead ask the person for a time that exists in the displayed zone.
    if (!instant || dateTimeInputOf(instant, timeZone) !== local) {
      throw new GrantDeadlineEntryError(name, `${label} is not a valid time in ${timeZone}. Choose another time.`);
    }
    patch[name] = instant;
  }
  if (closingChangeBreaksOrder(recorded, patch, timeZone)) throw new GrantDeadlineEntryError("closesAt", CLOSES_BEFORE_OPENS_MESSAGE);
  return patch;
}

export const CLOSES_BEFORE_OPENS_MESSAGE = "Applications close before they open. Check both dates.";

/** Both values must be written the same way, two instants or two local entries. */
export function closesBeforeOpens(dates: { opensAt?: string | null; closesAt?: string | null }): boolean {
  if (!dates.opensAt || !dates.closesAt) return false;
  return new Date(dates.closesAt).getTime() < new Date(dates.opensAt).getTime();
}

/**
 * Whether an edit to either date leaves the closing before the opening. An edit
 * to anything else passes, so a record saved in that order can still be worked on.
 * A listing's day counts as that whole day on the workspace's clock.
 */
export function closingChangeBreaksOrder(
  recorded: { opensAt?: string | null; closesAt?: string | null },
  patch: { opensAt?: string | null; closesAt?: string | null },
  timeZone: string
): boolean {
  if (patch.opensAt === undefined && patch.closesAt === undefined) return false;
  return closesBeforeOpens({
    opensAt: patch.opensAt === undefined ? deadlineInputOf("opensAt", recorded.opensAt, timeZone) : dateTimeInputOf(patch.opensAt, timeZone),
    closesAt: patch.closesAt === undefined ? deadlineInputOf("closesAt", recorded.closesAt, timeZone) : dateTimeInputOf(patch.closesAt, timeZone),
  });
}

/** Said in the form and again with the save, so the order is not missed. */
export const DECISION_AFTER_CLOSING_NOTE = "The decision deadline is after applications close.";

/**
 * A pursue-or-skip decision dated after the application closes comes too late
 * to act on. Nothing compared the two dates, so January 20 was saved against a
 * call closing January 4 without a word. It is a warning, not a refusal: once
 * an application is in, the same date records when the funder decides, which
 * does fall after closing. Both values must be written the same way, two saved
 * instants or two local entries.
 */
export function decisionFallsAfterClosing(
  dates: { closesAt: string | null; decisionDueAt: string | null },
  decisionState?: string | null
): boolean {
  if (decisionState === "under_review" || decisionState === "awarded" || decisionState === "denied") return false;
  if (!dates.closesAt || !dates.decisionDueAt) return false;
  return new Date(dates.decisionDueAt).getTime() > new Date(dates.closesAt).getTime();
}
