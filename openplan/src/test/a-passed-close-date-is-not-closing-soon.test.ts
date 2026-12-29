import { describe, expect, it } from "vitest";

import { fundingDeadlineQueue, isFundingDecisionDueSoon, isFundingWindowClosingSoon } from "@/lib/operations/funding-decision-status";

/**
 * In a live Planner Agent test on 2026-10-11 the agent reported that the
 * workspace counted "Open call 001128" as closing soon, though its close date
 * had passed on 2026-09-30. The rule checked only that the close date was at
 * most 14 days away, and a date 11 days in the past is "at most 14 days
 * away". A passed deadline is not closing soon. A date-only close date counts
 * as passed only once that calendar day has ended, the same rule My Work and
 * the dashboard use for every other deadline.
 */

const NOW = new Date("2026-10-11T18:00:00Z");
const open = (closesAt: string | null, decisionDueAt: string | null = null) => ({
  opportunityStatus: "open",
  decisionState: "monitor",
  closesAt,
  decisionDueAt,
});

describe("a passed close date is not closing soon", () => {
  it("does not count a close date eleven days past", () => {
    expect(isFundingWindowClosingSoon(open("2026-09-30"), NOW)).toBe(false);
    expect(isFundingWindowClosingSoon(open("2026-09-30T23:59:00Z"), NOW)).toBe(false);
  });

  it("still counts a close date inside the 14-day window", () => {
    expect(isFundingWindowClosingSoon(open("2026-10-16"), NOW)).toBe(true);
  });

  it("counts a date-only close date of today until the day has ended", () => {
    expect(isFundingWindowClosingSoon(open("2026-10-11"), NOW)).toBe(true);
  });

  it("does not count a close date outside the window", () => {
    expect(isFundingWindowClosingSoon(open("2026-10-31"), NOW)).toBe(false);
  });

  it("never counts our own decision date as the funder's closing date", () => {
    // A decision date is its own deadline: due soon, overdue, or neither.
    expect(isFundingWindowClosingSoon(open(null, "2026-10-08"), NOW)).toBe(false);
    expect(isFundingWindowClosingSoon(open(null, "2026-10-20"), NOW)).toBe(false);
    expect(isFundingDecisionDueSoon(open(null, "2026-10-20"), NOW)).toBe(true);
    expect(isFundingDecisionDueSoon(open(null, "2026-10-08"), NOW)).toBe(false);
    expect(isFundingDecisionDueSoon(open(null, "2026-10-31"), NOW)).toBe(false);
    expect(isFundingDecisionDueSoon({ ...open(null, "2026-10-20"), decisionState: "pursue" }, NOW)).toBe(false);
  });

  it("counts an upcoming call that closes inside the window, like an open one", () => {
    expect(isFundingWindowClosingSoon({ ...open("2026-10-16"), opportunityStatus: "upcoming" }, NOW)).toBe(true);
    expect(isFundingWindowClosingSoon({ ...open("2026-10-16"), opportunityStatus: "closed" }, NOW)).toBe(false);
  });
});

describe("the first grant deadline on a listing's closing day", () => {
  const call = (id: string, closesAt: string | null) => ({
    id, closesAt, opportunityStatus: "open", decisionState: "monitor", decisionDueAt: null, has_source_backed_issuance: false,
  });
  const lead = (now: string) => fundingDeadlineQueue(
    [call("later", "2026-09-10T17:00:00Z"), call("listing", "2026-08-31T23:59:59Z"), call("unreadable", "soon")],
    (row) => row, new Date(now)
  ).lead?.call.id;

  it("names the listing until its day has ended everywhere, then the next close", () => {
    expect(lead("2026-08-31T20:00:00Z")).toBe("listing");
    expect(lead("2026-09-01T02:00:00Z")).toBe("listing");
    expect(lead("2026-09-01T13:00:00Z")).toBe("later");
  });
});
