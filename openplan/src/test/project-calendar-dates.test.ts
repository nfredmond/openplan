import { describe, expect, it } from "vitest";
import { fmtDateTime } from "@/app/(app)/projects/[projectId]/_components/_helpers";

describe("project calendar dates", () => {
  it.each([
    ["2026-12-15", "Dec 15, 2026"],
    ["2026-01-01", "Jan 1, 2026"],
    ["2024-02-29", "Feb 29, 2024"],
    ["2026-03-08", "Mar 8, 2026"],
  ])("keeps the calendar day without inventing a time: %s", (value, expected) => {
    expect(fmtDateTime(value, "Pacific/Honolulu")).toBe(expected);
  });

  it.each(["2026-02-29", "2026-02-31", "unreadable", "2026-13-01"])("preserves invalid input for review: %s", value => {
    expect(fmtDateTime(value, "Pacific/Honolulu")).toBe(value);
  });

  it("retains unknown rather than inventing a date", () => {
    expect(fmtDateTime(null, "UTC")).toBe("Unknown");
    expect(fmtDateTime(undefined, "UTC")).toBe("Unknown");
    expect(fmtDateTime("", "UTC")).toBe("Unknown");
  });

  // The machine that runs this may sit in any zone. The answer may not depend on it.
  it.each([
    ["UTC", "Dec 15, 2026, 12:00 AM UTC"],
    ["America/Los_Angeles", "Dec 14, 2026, 4:00 PM PST"],
    ["America/New_York", "Dec 14, 2026, 7:00 PM EST"],
    ["Pacific/Kiritimati", "Dec 15, 2026, 2:00 PM GMT+14"],
  ])("prints a timestamp on the %s clock and names the zone", (zone, expected) => {
    expect(fmtDateTime("2026-12-15T00:00:00Z", zone)).toBe(expected);
    expect(fmtDateTime("2026-12-15T00:00:00+00:00", zone)).toBe(expected);
  });
});
