import { describe, expect, it } from "vitest";

import { comingUpFromMyWork, type ComingUpItem } from "@/lib/dashboard/coming-up";
import { buildDeadlineCalendar, foldCalendarLine } from "@/lib/my-work/calendar-file";
import type { MyWorkItem } from "@/lib/my-work/types";

import { readCalendarFile, readCalendarText } from "./helpers/read-calendar-file";

/**
 * THE CALENDAR FILE READS BACK AS WHAT WENT IN, ON THE DAY THE APP SHOWS.
 *
 * Two defects end a calendar export. Outlook refuses a file with a bare line
 * feed or an unfolded long line, and a title with a comma in it is cut short
 * unless it is escaped. And a deadline stored as an instant lands a day late
 * when it is read as its UTC day. Each test here reads the built file back
 * with a strict reader instead of matching the builder's own text.
 */

const ORIGIN = "https://plan.example.org";
const GENERATED = new Date("2026-08-11T12:00:00Z");
const LA = "America/Los_Angeles";
const HONOLULU = "Pacific/Honolulu";
const TOKYO = "Asia/Tokyo";

function event(overrides: Partial<ComingUpItem> = {}): ComingUpItem {
  return {
    key: "milestones:m1",
    kind: "milestone",
    title: "Final design",
    dueOn: "2026-10-14",
    href: "/projects/p1#milestone-m1",
    projectName: "Main Street",
    overdue: false,
    ...overrides,
  };
}

function grantClosing(at: string): MyWorkItem {
  return {
    sourceId: "grant_application_due",
    block: "workspace_deadlines",
    id: "g1",
    title: "Safe streets call",
    projectId: null,
    projectName: null,
    dueOn: at,
    isOverdue: false,
    ownerLabel: null,
    badge: { label: "Application", tone: "neutral" },
    detail: null,
    href: "/grants?focusOpportunityId=g1",
    dedupKey: null,
  };
}

const build = (events: ComingUpItem[], generatedAt = GENERATED) =>
  buildDeadlineCalendar({ events, origin: ORIGIN, generatedAt });

describe("the deadline calendar file", () => {
  it("carries a long title with commas, a semicolon, a line break, a backslash and accents", () => {
    const title = `Review: Señor Núñez's memo, part 2; see C:\\plans\nthen ${"très long détour, ".repeat(11)}end`;
    expect(title.length).toBeGreaterThan(200);
    const { events } = readCalendarFile(build([event({ title, projectName: "Rue de l'Église, phase 2; east" })]));
    expect(events).toHaveLength(1);
    expect(readCalendarText(events[0].SUMMARY)).toBe(`Milestone: ${title} (Rue de l'Église, phase 2; east)`);
    expect(readCalendarText(events[0].DESCRIPTION)).toBe(`${ORIGIN}/projects/p1#milestone-m1`);
  });

  it("names the kind of deadline, and the project or plan where the record has one", () => {
    const { events } = readCalendarFile(
      build([
        event({ key: "land_use_plan_review_closing:r2", kind: "plan-review", title: "Close review round 2", projectName: "River plan" }),
        event({ key: "award_obligations:a1", kind: "award-obligation", title: "Trail grant", projectName: null }),
        event({ key: "award_expenditures:a1", kind: "award-spend-by", title: "Trail grant", projectName: null }),
      ])
    );
    expect(events.map((entry) => readCalendarText(entry.SUMMARY))).toEqual([
      "Plan review closes: Close review round 2 (River plan)",
      "Award obligation due: Trail grant",
      "Award spend-by date: Trail grant",
    ]);
  });

  it("gives a watched grant's closing day beside its decision day, with and without the day note", () => {
    const watched = event({
      key: "grant_decisions:g1",
      kind: "grant",
      href: "/grants?focusOpportunityId=g1",
      otherDate: "Call closes Jan 5, 2027",
    });
    const link = `${ORIGIN}/grants?focusOpportunityId=g1`;
    const described = (dayNote?: string) =>
      readCalendarText(
        readCalendarFile(buildDeadlineCalendar({ events: [watched], origin: ORIGIN, generatedAt: GENERATED, dayNote })).events[0].DESCRIPTION
      );
    expect(described()).toBe(`Call closes Jan 5, 2027\n${link}`);
    expect(described(" (UTC day)")).toBe(`Oct 14, 2026 (UTC day)\nCall closes Jan 5, 2027\n${link}`);
  });

  it("never splits a character across a fold", () => {
    const folded = foldCalendarLine(`SUMMARY:${"é".repeat(120)}`);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    expect(parts.map((part, index) => (index === 0 ? part : part.slice(1))).join("")).toBe(`SUMMARY:${"é".repeat(120)}`);
  });

  it("makes an all-day event that ends the next day, across a month and a year", () => {
    const { events } = readCalendarFile(build([event({ dueOn: "2026-12-31" })]));
    expect(events[0]["DTSTART;VALUE=DATE"]).toBe("20261231");
    expect(events[0]["DTEND;VALUE=DATE"]).toBe("20270101");
  });

  it("puts a call closing at 03:00 UTC on the 15th on the 14th in a Pacific workspace", () => {
    const dayIn = (zone: string) =>
      readCalendarFile(build(comingUpFromMyWork([grantClosing("2026-10-15T03:00:00+00:00")], zone))).events[0][
        "DTSTART;VALUE=DATE"
      ];
    expect(dayIn(LA)).toBe("20261014");
    expect(dayIn(HONOLULU)).toBe("20261014");
    // The same instant is the 15th where the day has already turned.
    expect(dayIn(TOKYO)).toBe("20261015");
  });

  it("gives an event the same identifier in two files made at different times", () => {
    const first = readCalendarFile(build([event(), event({ key: "rtp-adoption:c1", kind: "adoption" })]));
    const second = readCalendarFile(
      build([event(), event({ key: "rtp-adoption:c1", kind: "adoption" })], new Date("2026-09-01T08:30:00Z"))
    );
    expect(first.events.map((entry) => entry.UID)).toEqual(["milestones:m1@plan.example.org", "rtp-adoption:c1@plan.example.org"]);
    expect(second.events.map((entry) => entry.UID)).toEqual(first.events.map((entry) => entry.UID));
    expect(first.events[0].DTSTAMP).toBe("20260811T120000Z");
    expect(second.events[0].DTSTAMP).toBe("20260901T083000Z");
  });

  it("links each event to its record at the address the app is served from", () => {
    const { events, lines } = readCalendarFile(build([event({ href: "/grants?focusOpportunityId=g1" })]));
    expect(events[0].URL).toBe(`${ORIGIN}/grants?focusOpportunityId=g1`);
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines.at(-1)).toBe("END:VCALENDAR");
  });

  it("refuses a deadline that is not a calendar day instead of writing a wrong event", () => {
    expect(() => build([event({ dueOn: "2026-10-15T03:00:00+00:00" })])).toThrow("no calendar day");
  });
});
