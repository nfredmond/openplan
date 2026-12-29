import { validTimeZone } from "@/lib/work/deadlines";

/**
 * Client-safe, so a screen and an export print the same instant the same way
 * (KI-2026-11-14-116). Evidence appendices, the Safety seed header and the
 * seed report picker all use it.
 */

/**
 * A stored timestamp as a planner reads it: "Nov 3, 2026, 05:42 UTC". A value
 * with no time of day prints as the date alone and is never moved into a
 * zone. A value that is not a date prints as stored, so nothing is invented.
 *
 * Given the agency's time zone, an instant prints on that zone's calendar and
 * clock with the zone named: "Nov 2, 2026, 21:42 PST". With no zone, UTC, or
 * a zone `Intl` rejects, it prints in UTC exactly as before.
 */
export function formatEvidenceTimestamp(value: string | null | undefined, timeZone?: string | null): string {
  const text = value?.trim() ?? "";
  if (!text) return "Not recorded";
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const parsed = new Date(dateOnly ? `${text}T00:00:00Z` : text);
  if (Number.isNaN(parsed.getTime()) || !/^\d{4}-\d{2}-\d{2}/.test(text)) return text;
  if (dateOnly && !parsed.toISOString().startsWith(text)) return text;
  const zone = dateOnly ? null : validTimeZone(timeZone);
  if (zone && zone !== "UTC") {
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone, timeZoneName: "short",
    }).formatToParts(parsed);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
    const zoneDay = parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone });
    return `${zoneDay}, ${part("hour")}:${part("minute")} ${part("timeZoneName")}`;
  }
  const day = parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (dateOnly) return day;
  const time = parsed.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
  return `${day}, ${time} UTC`;
}
