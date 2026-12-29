import { describe, expect, it } from "vitest";

import { isReceivableOverdue, summarizeReceivables } from "@/lib/invoicing/receivables";
import { calendarIn, NO_ZONE } from "./helpers/workspace-calendar";

/**
 * A CLIENT INVOICE AGES ON THE WORKSPACE'S CALENDAR.
 *
 * Days past due were `floor((now - due date at midnight UTC) / one day)`.
 * Servers run in UTC, so an invoice due October 13 became "1 day past due"
 * and overdue at 5 p.m. Pacific on October 13, the day it was due. Overdue now
 * follows the shared rule (`isDeadlinePast`): it begins the day AFTER the due
 * date in the workspace's zone.
 *
 * BLIND CATEGORY: these pass the zone in. Whether a screen loads the
 * workspace's zone and passes it is the lane's own test
 * (`receivables-lane-reads-the-workspace-calendar.test.ts`).
 */

const PACIFIC = calendarIn("America/Los_Angeles");
const HONOLULU = calendarIn("Pacific/Honolulu");
const TOKYO = calendarIn("Asia/Tokyo");

const sent = (dueDate: string | null, amount = 100) => ({ status: "sent", due_date: dueDate, total_amount: amount });

describe("an invoice due today in the workspace's zone is not overdue", () => {
  // 6 p.m. Pacific on October 13, already October 14 in UTC.
  const EVENING_PACIFIC = new Date("2026-10-14T01:00:00Z");

  it("waits for the Pacific day after the due date", () => {
    expect(isReceivableOverdue("sent", "2026-10-13", EVENING_PACIFIC, PACIFIC)).toBe(false);
    expect(isReceivableOverdue("sent", "2026-10-14", EVENING_PACIFIC, PACIFIC)).toBe(false);
    expect(isReceivableOverdue("sent", "2026-10-12", EVENING_PACIFIC, PACIFIC)).toBe(true);
    // Midnight Pacific on the 14th.
    expect(isReceivableOverdue("sent", "2026-10-13", new Date("2026-10-14T07:00:00Z"), PACIFIC)).toBe(true);
  });

  it("counts the same way the flag does", () => {
    const invoices = [sent("2026-10-13", 100), sent("2026-10-12", 200)];

    const summary = summarizeReceivables(invoices, EVENING_PACIFIC, PACIFIC);
    expect(summary.overdueCount).toBe(1);
    expect(summary.overdueAmount).toBe(200);
  });

  it("waits until the day has ended everywhere when the workspace has no zone", () => {
    for (const calendar of [null, NO_ZONE]) {
      expect(isReceivableOverdue("sent", "2026-10-13", EVENING_PACIFIC, calendar)).toBe(false);
      expect(isReceivableOverdue("sent", "2026-10-13", new Date("2026-10-14T11:59:59Z"), calendar)).toBe(false);
      expect(isReceivableOverdue("sent", "2026-10-13", new Date("2026-10-14T12:00:00Z"), calendar)).toBe(true);
      expect(summarizeReceivables([sent("2026-10-13")], EVENING_PACIFIC, calendar).overdueCount).toBe(0);
    }
  });
});

describe("zones far from UTC", () => {
  it("waits until midnight in Honolulu, ten hours behind UTC", () => {
    // 11:59 p.m. and midnight in Honolulu.
    expect(isReceivableOverdue("sent", "2026-10-13", new Date("2026-10-14T09:59:00Z"), HONOLULU)).toBe(false);
    expect(isReceivableOverdue("sent", "2026-10-13", new Date("2026-10-14T10:00:00Z"), HONOLULU)).toBe(true);
  });

  it("turns over at midnight in Tokyo, nine hours ahead of UTC", () => {
    // Midnight October 14 in Tokyo is 3 p.m. October 13 in UTC.
    const tokyoMidnight = new Date("2026-10-13T15:00:00Z");
    expect(isReceivableOverdue("sent", "2026-10-13", tokyoMidnight, TOKYO)).toBe(true);
    expect(isReceivableOverdue("sent", "2026-10-13", new Date("2026-10-13T14:59:00Z"), TOKYO)).toBe(false);
  });
});

describe("daylight saving time", () => {
  it("uses standard time after US DST ends on November 1", () => {
    // 11:30 p.m. PST on November 1. At the summer offset it would be November 2.
    expect(isReceivableOverdue("sent", "2026-11-01", new Date("2026-11-02T07:30:00Z"), PACIFIC)).toBe(false);
    expect(isReceivableOverdue("sent", "2026-11-01", new Date("2026-11-02T08:00:00Z"), PACIFIC)).toBe(true);
  });

  it("uses daylight time after US DST starts on March 8", () => {
    // 12:30 a.m. PDT on March 9. At the winter offset it would still be March 8.
    expect(isReceivableOverdue("sent", "2026-03-08", new Date("2026-03-09T07:30:00Z"), PACIFIC)).toBe(true);
    expect(isReceivableOverdue("sent", "2026-03-08", new Date("2026-03-09T06:59:00Z"), PACIFIC)).toBe(false);
  });
});

describe("a due date stored as an instant", () => {
  it("is overdue once that moment has come, whatever the zone", () => {
    const due = "2026-10-13T20:00:00-07:00";
    for (const calendar of [PACIFIC, TOKYO, null]) {
      expect(isReceivableOverdue("sent", due, new Date("2026-10-14T02:59:00Z"), calendar)).toBe(false);
      expect(isReceivableOverdue("sent", due, new Date("2026-10-14T03:00:00Z"), calendar)).toBe(true);
    }
  });

  it("does not call an unreadable due date overdue", () => {
    expect(isReceivableOverdue("sent", "not a date", new Date("2026-10-14T01:00:00Z"), PACIFIC)).toBe(false);
  });
});
