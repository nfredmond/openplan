import { describe, expect, it } from "vitest";
import {
  closingChangeBreaksOrder,
  enteredOpening,
  formatDeadline,
  fundingOpening,
  grantDeadlineDraft,
  grantDeadlinePatch,
} from "@/lib/grants/deadline-edit";
import { isTrackedGrantsGovListing, toFundingOpportunityDraft } from "@/lib/grants/grants-gov";
import { instantFromWallClock } from "@/lib/time/workspace-calendar";

const recorded = {
  opensAt: null as string | null,
  closesAt: "2026-10-19T18:23:45.123456+00:00",
  decisionDueAt: "2026-10-20T09:15:32.654321-04:00",
};

describe("deliberate recorded deadline edits", () => {
  it("displays offsets in the specified zone and omits both untouched microsecond values", () => {
    const draft = grantDeadlineDraft(recorded, "America/Los_Angeles");
    expect(draft).toEqual({ opensAt: "", closesAt: "2026-10-19T11:23", decisionDueAt: "2026-10-20T06:15" });
    expect(grantDeadlinePatch(recorded, draft, "America/Los_Angeles")).toEqual({});
    expect(recorded.closesAt).toBe("2026-10-19T18:23:45.123456+00:00");
  });

  it("changes only the deliberately edited field and preserves the other field's precision", () => {
    const draft = grantDeadlineDraft(recorded, "America/Los_Angeles");
    expect(grantDeadlinePatch(recorded, { ...draft, closesAt: "2026-10-19T11:24" }, "America/Los_Angeles"))
      .toEqual({ closesAt: "2026-10-19T18:24:00.000Z" });
    expect(grantDeadlinePatch(recorded, { ...draft, decisionDueAt: "" }, "America/Los_Angeles"))
      .toEqual({ decisionDueAt: null });
  });

  it("adds a missing date, clears an existing date, and leaves a missing untouched date absent", () => {
    const prior = { opensAt: null, closesAt: null, decisionDueAt: recorded.decisionDueAt };
    const draft = grantDeadlineDraft(prior, "UTC");
    expect(grantDeadlinePatch(prior, { ...draft, closesAt: "2026-10-21T10:05" }, "UTC"))
      .toEqual({ closesAt: "2026-10-21T10:05:00.000Z" });
    expect(grantDeadlinePatch(prior, { ...draft, decisionDueAt: "" }, "UTC")).toEqual({ decisionDueAt: null });
    expect(grantDeadlinePatch(recorded, { ...grantDeadlineDraft(recorded, "UTC"), closesAt: "" }, "UTC")).toEqual({ closesAt: null });
  });

  it.each([
    ["America/Los_Angeles", "2026-01-15T08:30", "2026-01-15T16:30:00.000Z"],
    ["America/Los_Angeles", "2026-07-15T08:30", "2026-07-15T15:30:00.000Z"],
    ["Asia/Kolkata", "2026-01-15T08:30", "2026-01-15T03:00:00.000Z"],
    ["America/Los_Angeles", "2026-11-01T01:30", "2026-11-01T08:30:00.000Z"],
  ])("converts %s local time %s with the existing earlier-offset convention", (zone, local, expected) => {
    expect(grantDeadlinePatch({ opensAt: null, closesAt: null, decisionDueAt: null }, { opensAt: "", closesAt: local, decisionDueAt: "" }, zone))
      .toEqual({ closesAt: expected });
  });

  it.each(["2026-02-30T10:00", "2026-03-08T02:30", "2026-10-19T11:24:00", " ", "not a time"])(
    "refuses invalid, nonexistent or unsupported local input %s", (local) => {
      expect(() => grantDeadlinePatch(recorded, { ...grantDeadlineDraft(recorded, "America/Los_Angeles"), closesAt: local }, "America/Los_Angeles")).toThrow();
    }
  );

  it("refuses an unavailable zone and unreadable current values without treating them as empty", () => {
    expect(() => grantDeadlineDraft(recorded, "Invalid/Zone")).toThrow(/time zone/);
    expect(() => grantDeadlineDraft({ ...recorded, closesAt: "unknown" }, "UTC")).toThrow(/could not be read/);
    expect(() => grantDeadlineDraft({ ...recorded, decisionDueAt: "2026-10-19T12:00" }, "UTC")).toThrow(/could not be read/);
  });

  it("refuses a new closing or opening that puts the closing first, and nothing else", () => {
    const opened = { ...recorded, opensAt: "2026-10-01T16:00:00Z" };
    const draft = grantDeadlineDraft(opened, "UTC");
    const order = "Applications close before they open. Check both dates.";
    expect(() => grantDeadlinePatch(opened, { ...draft, closesAt: "2026-10-01T15:59" }, "UTC")).toThrow(order);
    expect(() => grantDeadlinePatch(opened, { ...draft, opensAt: "2026-10-20T00:00" }, "UTC")).toThrow(order);
    expect(grantDeadlinePatch(opened, { ...draft, closesAt: "2026-10-01T16:00" }, "UTC")).toEqual({ closesAt: "2026-10-01T16:00:00.000Z" });
    // A record already saved in that order can still have its decision date edited.
    const backwards = { ...opened, opensAt: "2026-12-01T00:00:00Z" };
    expect(grantDeadlinePatch(backwards, { ...grantDeadlineDraft(backwards, "UTC"), decisionDueAt: "" }, "UTC")).toEqual({ decisionDueAt: null });
  });

  // grants.gov publishes days, kept as midnight and 23:59:59 UTC. Read on the
  // workspace's clock, a May 1 opening filled the field with April 30 at 17:00.
  it.each(["America/Los_Angeles", "Pacific/Guam", "UTC"])("keeps a published day on its own day in %s and leaves it alone", (zone) => {
    const opensAt = fundingOpening({ opens_at: "2027-05-01T00:00:00+00:00", summary: "grants.gov opportunity FTA-1 (posted)." });
    const listing = { opensAt, closesAt: "2027-06-30T23:59:59+00:00", decisionDueAt: null };
    const draft = grantDeadlineDraft(listing, zone);
    expect(draft).toEqual({ opensAt: "2027-05-01T00:00", closesAt: "2027-06-30T23:59", decisionDueAt: "" });
    expect(grantDeadlinePatch(listing, draft, zone)).toEqual({});

    // The whole published day counts, from its start to its end on the workspace's clock.
    const order = "Applications close before they open. Check both dates.";
    expect(Object.keys(grantDeadlinePatch(listing, { ...draft, closesAt: "2027-05-01T09:00" }, zone))).toEqual(["closesAt"]);
    expect(Object.keys(grantDeadlinePatch(listing, { ...draft, opensAt: "2027-06-30T20:00" }, zone))).toEqual(["opensAt"]);
    expect(() => grantDeadlinePatch(listing, { ...draft, closesAt: "2027-04-30T18:00" }, zone)).toThrow(order);
    expect(() => grantDeadlinePatch(listing, { ...draft, opensAt: "2027-07-01T00:00" }, zone)).toThrow(order);
  });
});

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/New_York", "UTC", "Pacific/Guam", "Asia/Tokyo"];

/** The local hour that is midnight UTC on January 5, 2027, the instant a listing's January 5 is stored as, and how it prints. */
const MIDNIGHT_UTC_LOCAL: Record<string, [string, string]> = {
  "Pacific/Honolulu": ["2027-01-04T14:00", "Jan 4, 2027, 2:00 PM HST"],
  "America/Los_Angeles": ["2027-01-04T16:00", "Jan 4, 2027, 4:00 PM PST"],
  "America/New_York": ["2027-01-04T19:00", "Jan 4, 2027, 7:00 PM EST"],
  UTC: ["2027-01-05T00:00", "Jan 5, 2027, 12:00 AM UTC"],
  "Pacific/Guam": ["2027-01-05T10:00", "Jan 5, 2027, 10:00 AM GMT+10"],
  "Asia/Tokyo": ["2027-01-05T09:00", "Jan 5, 2027, 9:00 AM GMT+9"],
};

describe.each(ZONES)("a date typed by a person and a day read from a listing, in %s", (zone) => {
  const [local, typedText] = MIDNIGHT_UTC_LOCAL[zone];
  const listing = toFundingOpportunityDraft({
    id: "1", number: "FTA-2027-001", title: "Bus grants", agencyCode: null, agencyName: null, status: "posted",
    openDate: "2027-01-05", closeDate: "2027-02-10", cfdaList: [], detailUrl: "https://www.grants.gov/1",
  });
  const listingRow = { opens_at: listing.opensAt!, cadence_label: listing.cadenceLabel, summary: listing.summary };

  it("keeps every typed date on the day and minute it was typed", () => {
    const instant = instantFromWallClock(local, zone)!;
    expect(instant).toBe("2027-01-05T00:00:00.000Z");
    const row = { opens_at: instant, summary: "Entered by hand" };
    const saved = { opensAt: fundingOpening(row), closesAt: instant, decisionDueAt: instant };
    expect(grantDeadlineDraft(saved, zone)).toEqual({ opensAt: local, closesAt: local, decisionDueAt: local });
    expect(formatDeadline(saved.opensAt, "opens", zone)).toBe(typedText);
    expect(formatDeadline(saved.closesAt, "closes", zone)).toBe(typedText);
    expect(formatDeadline(saved.decisionDueAt, "decision", zone)).toBe(typedText);

    // A closing one hour after the typed opening is in order, and one minute before it is not.
    const plus = (minutes: number) => new Date(Date.parse(instant) + minutes * 60_000).toISOString();
    expect(closingChangeBreaksOrder(saved, { closesAt: plus(60) }, zone)).toBe(false);
    expect(closingChangeBreaksOrder(saved, { closesAt: plus(-1) }, zone)).toBe(true);
  });

  it("keeps a typed 23:59 closing and decision as the times they are", () => {
    const instant = instantFromWallClock("2027-01-04T23:59", zone)!;
    expect(formatDeadline(instant, "closes", zone)).toBe(`Jan 4, 2027, 11:59 PM ${typedText.split(" ").at(-1)}`);
    expect(grantDeadlineDraft({ opensAt: null, closesAt: instant, decisionDueAt: instant }, zone))
      .toMatchObject({ closesAt: "2027-01-04T23:59", decisionDueAt: "2027-01-04T23:59" });
  });

  it("keeps a listing's days as days", () => {
    const opensAt = fundingOpening(listingRow);
    expect(formatDeadline(opensAt, "opens", zone)).toBe("Jan 5, 2027");
    expect(formatDeadline(listing.closesAt, "closes", zone)).toBe("Feb 10, 2027 (deadline time per NOFO)");
    const saved = { opensAt, closesAt: listing.closesAt!, decisionDueAt: null };
    expect(grantDeadlineDraft(saved, zone)).toMatchObject({ opensAt: "2027-01-05T00:00", closesAt: "2027-02-10T23:59" });
    expect(grantDeadlinePatch(saved, grantDeadlineDraft(saved, zone), zone)).toEqual({});
    expect(closingChangeBreaksOrder(saved, { closesAt: instantFromWallClock("2027-01-05T00:30", zone) }, zone)).toBe(false);
    expect(closingChangeBreaksOrder(saved, { closesAt: instantFromWallClock("2027-01-04T23:30", zone) }, zone)).toBe(true);
  });

  it("keeps an opening typed over a listing's day", () => {
    const stored = enteredOpening(listingRow, instantFromWallClock(local, zone));
    const reread = fundingOpening({ ...listingRow, opens_at: stored });
    expect(formatDeadline(reread, "opens", zone)).toBe(typedText);
    expect(grantDeadlineDraft({ opensAt: reread, closesAt: null, decisionDueAt: null }, zone).opensAt).toBe(local);
  });
});

describe("whether a record names its grants.gov listing", () => {
  it("reads either of the two texts tracking writes, and the older dash", () => {
    const summary = "grants.gov opportunity FTA-2027-001 (posted). Verify it.";
    expect(isTrackedGrantsGovListing({ cadence_label: "Annual", summary })).toBe(true);
    expect(isTrackedGrantsGovListing({ cadence_label: "grants.gov forecasted \u2014 verify current timing in the NOFO.", summary: null })).toBe(true);
    expect(isTrackedGrantsGovListing({ cadence_label: "Annual", summary: "See grants.gov opportunity FTA-2027-001 (posted)." })).toBe(false);
    expect(isTrackedGrantsGovListing({ cadence_label: "grants.gov cycle, yearly", summary: null })).toBe(false);
  });
});
