import { describe, expect, it } from "vitest";
import { grantDeadlineDraft, grantDeadlinePatch } from "@/lib/grants/deadline-edit";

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
    const listing = { opensAt: "2027-05-01T00:00:00+00:00", closesAt: "2027-06-30T23:59:59+00:00", decisionDueAt: null };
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
