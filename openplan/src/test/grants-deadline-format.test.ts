import { describe, expect, it } from "vitest";
import { formatDeadline, fundingOpening } from "@/lib/grants/deadline-edit";
import { formatWorkspaceRecordTime } from "@/lib/time/workspace-calendar";

// grants.gov publishes days only, stored as 00:00:00Z (opens) and 23:59:59Z
// (closes). Printing those as local times would state a deadline time
// grants.gov never gave, so a tracked listing's dates print as days.
const listing = { opens_at: "2026-07-06T00:00:00.000Z", cadence_label: "grants.gov posted: closes Aug 31, 2026; verify the NOFO." };
describe("formatDeadline", () => {
  it("uses the same named zone for updates and deadlines", () => {
    const moment = "2027-03-04T23:00:00.000Z";
    expect(formatWorkspaceRecordTime(moment, { timeZone: "America/Chicago", source: "workspace_setting" })).toBe(
      formatDeadline(moment, "closes", "America/Chicago")
    );
  });

  it("renders the closes sentinel date-only with the NOFO pointer", () => {
    expect(formatDeadline("2026-08-31T23:59:59.000Z", "closes")).toBe(
      "Aug 31, 2026 (deadline time per NOFO)"
    );
  });

  it("renders the opens sentinel date-only without a pointer", () => {
    expect(formatDeadline(fundingOpening(listing), "opens")).toBe("Jul 6, 2026");
  });

  // A planner entered 5:00 PM in Chicago. The card printed the server's own
  // clock with no zone: 3:00 PM on one machine, 11:00 PM on a UTC host.
  it("shows an entered time on the workspace clock with the zone named", () => {
    const fivePmChicago = "2027-03-04T23:00:00.000Z";
    expect(formatDeadline(fivePmChicago, "closes", "America/Chicago")).toBe(
      "March 4, 2027 at 17:00 (America/Chicago)"
    );
    expect(formatDeadline("2027-03-05T04:30:00+00:00", "opens", "America/Los_Angeles")).toBe(
      "March 4, 2027 at 20:30 (America/Los_Angeles)"
    );
  });

  it("does not follow the clock of the machine it runs on", () => {
    const before = process.env.TZ;
    try {
      for (const serverZone of ["Pacific/Kiritimati", "America/Los_Angeles", "UTC"]) {
        process.env.TZ = serverZone;
        expect(formatDeadline("2027-03-04T23:00:00.000Z", "closes", "America/Chicago"), serverZone).toBe(
          "March 4, 2027 at 17:00 (America/Chicago)"
        );
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it("says UTC when the caller has no workspace zone or an unreadable one", () => {
    expect(formatDeadline("2026-08-31T17:00:00.000Z", "closes")).toBe("August 31, 2026 at 17:00 (UTC)");
    expect(formatDeadline("2026-08-31T17:00:00.000Z", "closes", "Not/AZone")).toBe("August 31, 2026 at 17:00 (UTC)");
  });

  it("keeps a date-only sentinel on its own day in every workspace zone", () => {
    expect(formatDeadline("2026-08-31T23:59:59.000Z", "closes", "Pacific/Kiritimati")).toBe(
      "Aug 31, 2026 (deadline time per NOFO)"
    );
    expect(formatDeadline(fundingOpening(listing), "opens", "America/Los_Angeles")).toBe("Jul 6, 2026");
  });

  // Entered as January 20, 6:00 PM in Chicago. As a day alone it read
  // "Jan 21, 2027" in a workspace with no saved zone, a day late and unmarked.
  it("shows a decision date with its time and zone, and names UTC when that is the clock", () => {
    const sixPmChicago = "2027-01-21T00:00:00.000Z";
    expect(formatDeadline(sixPmChicago, "decision", "America/Chicago")).toBe(
      "January 20, 2027 at 18:00 (America/Chicago)"
    );
    // Midnight UTC is a real entered time here, never a date-only sentinel.
    expect(formatDeadline(sixPmChicago, "decision")).toBe("January 21, 2027 at 00:00 (UTC)");
    expect(formatDeadline("2027-01-20T23:59:59.000Z", "decision")).toBe("January 20, 2027 at 23:59 (UTC)");
    expect(formatDeadline(null, "decision", "America/Chicago")).toBe("Not set");
  });

  it("says not set for null and repeats an unparseable value", () => {
    expect(formatDeadline(null, "closes")).toBe("Not set");
    expect(formatDeadline(undefined, "opens")).toBe("Not set");
    expect(formatDeadline("not-a-date", "closes")).toBe("not-a-date");
  });
});
