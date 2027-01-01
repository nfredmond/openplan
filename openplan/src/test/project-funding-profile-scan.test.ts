import type { Contribution, ContributionRead } from "@/lib/grants/award-contributions";
import { describe, expect, it } from "vitest";
import {
  buildProjectFundingProfileScan,
  buildProjectFundingStackSummary,
  projectFundingProfileScanTone,
} from "@/lib/projects/funding";

function ledger(...amounts: number[]): { contributions: ContributionRead } {
  return { contributions: { histories: new Map(amounts.map((amount, index) => {
    const id = String(index);
    const row: Contribution = {
      id, award_id: id, amount: String(amount), received_amount: "0", status: "confirmed", currency_code: "USD",
      form: "cash", contributor: "Town", evidence: "Agreement", received_on: null, withdrawn: false,
      reference: null, corrects: null, reason: null, recorded_at: "2026-12-01T00:00:00Z",
    };
    return [id, { current: amount ? [row] : [], past: [], repeated: [] }];
  })) } };
}

describe("project funding profile scan", () => {
  it("keeps secured match out of the gap, and says so beside the covered match", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 1_840_000, local_match_need_amount: 368_000 },
      [{ id: "0", awarded_amount: 1_472_000, match_amount: 368_000, risk_flag: "none" }], [], [], ledger(368_000)
    );
    const lanes = buildProjectFundingProfileScan({ summary }).lanes;
    expect(lanes.find((lane) => lane.id === "funding_target")).toMatchObject({
      amount: 368_000,
      amountLabel: "still unfunded, not counting local match",
      nextAction: expect.stringContaining("Find the remaining $368,000 (not counting local match)"),
    });
    expect(lanes.find((lane) => lane.id === "local_match")).toMatchObject({ statusLabel: "Match covered" });
  });

  it("retains the project minimum when an award's zero may be a blank field", () => {
    const lane = (...awards: Array<{ match_amount: number; match_posture: string }>) =>
      buildProjectFundingProfileScan({
        summary: buildProjectFundingStackSummary(
          { funding_need_amount: 500_000, local_match_need_amount: 50_000 },
          awards.map((award, i) => ({ ...award, id: String(i), awarded_amount: 100_000, risk_flag: "none" })), [], [], ledger(0, 20_000)
        ),
      }).lanes.find((item) => item.id === "local_match");
    const blank = { match_amount: 0, match_posture: "partial" };

    expect(lane(blank)).toMatchObject({
      status: "blocked", statusLabel: "No match committed",
      detail: expect.stringContaining("Some awards lack a stated requirement."),
      amount: 50_000, amountLimit: "At least",
    });
    expect(lane(blank, { match_amount: 20_000, match_posture: "partial" })).toMatchObject({
      status: "attention", statusLabel: "Match gap", amount: 30_000, amountLimit: "At least", detail: expect.stringContaining("Confirmed contributions $20,000."),
    });
    expect(lane(blank, { match_amount: 55_000, match_posture: "partial" })).toMatchObject({
      amount: 35_000, amountLimit: "At least", detail: expect.stringContaining("Still needed at least $35,000."),
    });
    // No match required is a recorded zero, and no award at all is no match.
    for (const none of [lane({ match_amount: 0, match_posture: "not_required" }), lane()]) {
      expect(none).toMatchObject({ statusLabel: "No match committed", amount: 50_000 });
      expect(none).not.toHaveProperty("amountLimit");
    }
  });

  it("surfaces target, match, obligation, reimbursement, closeout, and evidence lanes", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 2_000_000, local_match_need_amount: 400_000 },
      [
        {
          id: "0",
          awarded_amount: 900_000,
          match_amount: 150_000,
          risk_flag: "none",
          obligation_due_at: "2026-05-20T00:00:00.000Z",
        },
      ],
      [
        {
          decision_state: "pursue",
          opportunity_status: "open",
          expected_award_amount: 500_000,
        },
      ],
      [
        {
          funding_award_id: "0", status: "submitted",
          amount: 250_000,
          retention_percent: 0,
          retention_amount: 0,
          due_date: null,
        },
      ], ledger(150_000)
    );

    const scan = buildProjectFundingProfileScan({
      summary,
      hasComparisonEvidence: true,
      now: "2026-05-10T00:00:00.000Z",
    });

    expect(scan).toMatchObject({
      status: "attention",
      label: "Funding needs a check",
    });
    expect(scan.lanes.map((lane) => lane.id)).toEqual([
      "funding_target",
      "local_match",
      "obligation",
      "reimbursement",
      "closeout",
      "evidence_support",
    ]);
    expect(scan.lanes.find((lane) => lane.id === "funding_target")).toMatchObject({
      status: "attention",
      amount: 600_000,
    });
    expect(scan.lanes.find((lane) => lane.id === "local_match")).toMatchObject({
      status: "attention",
      amount: 250_000,
    });
    expect(scan.lanes.find((lane) => lane.id === "obligation")).toMatchObject({
      status: "attention",
      statusLabel: "Due soon",
    });
    expect(scan.lanes.find((lane) => lane.id === "evidence_support")?.detail).toContain("not an award prediction");
    expect(projectFundingProfileScanTone(scan.status)).toBe("warning");
  });

  it("shows the cents a figure has, and says nothing of an amount when there is none", () => {
    const scan = (need: number) => buildProjectFundingProfileScan({
      summary: buildProjectFundingStackSummary({ funding_need_amount: need, local_match_need_amount: 0 }, [], [], []),
      now: "2026-05-10T00:00:00.000Z",
    });
    expect(scan(500_000.5).nextAction).toBe("Find the remaining $500,000.50 (not counting local match), or state the gap in the plan and applications.");
    expect(scan(500_000).nextAction).toContain("$500,000 (");
    const lanes = scan(500_000.5).lanes;
    expect(lanes.find((lane) => lane.id === "obligation")!.amount).toBeNull();
    expect(lanes.find((lane) => lane.id === "reimbursement")).toMatchObject({ statusLabel: "Nothing to claim yet", detail: expect.any(String), nextAction: "Record an award and its amount first." });
    expect(JSON.stringify(scan(500_000.5))).not.toMatch(/posture|packet language|operator|blockers/i);
  });

  it("blocks profiles with no committed award reimbursement chain", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 750_000, local_match_need_amount: 0 },
      [
        {
          awarded_amount: 300_000,
          match_amount: 0,
          risk_flag: "none",
          obligation_due_at: "2026-04-01T00:00:00.000Z",
        },
      ],
      [],
      []
    );

    const scan = buildProjectFundingProfileScan({
      summary,
      now: "2026-05-10T00:00:00.000Z",
    });

    expect(scan.status).toBe("blocked");
    expect(scan.nextAction).toContain("new obligation date");
    expect(scan.lanes.find((lane) => lane.id === "obligation")).toMatchObject({
      status: "blocked",
      statusLabel: "Overdue",
    });
    expect(scan.lanes.find((lane) => lane.id === "reimbursement")).toMatchObject({
      status: "blocked",
      statusLabel: "No reimbursement requests yet",
    });
  });

  it("marks fully paid profiles ready while keeping formal closeout human-reviewed", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 500_000, local_match_need_amount: 100_000 },
      [
        {
          id: "0",
          awarded_amount: 500_000,
          match_amount: 100_000,
          risk_flag: "none",
          obligation_due_at: "2026-09-01T00:00:00.000Z",
        },
      ],
      [],
      [
        {
          funding_award_id: "0", status: "paid",
          amount: 500_000,
          retention_percent: 0,
          retention_amount: 0,
          due_date: null,
        },
      ], ledger(100_000)
    );

    const scan = buildProjectFundingProfileScan({
      summary,
      hasComparisonEvidence: true,
      now: "2026-05-10T00:00:00.000Z",
    });

    expect(scan).toMatchObject({ status: "ready", label: "Nothing to fix" });
    expect(projectFundingProfileScanTone(scan.status)).toBe("success");
    expect(scan.lanes.find((lane) => lane.id === "closeout")).toMatchObject({
      status: "ready",
      statusLabel: "Ready to close out",
    });
    expect(scan.lanes.find((lane) => lane.id === "closeout")?.nextAction).toContain("a responsible person review them");
  });

  it.each([
    ["a closed award has no closeout evidence", { local: 100_000, spending: "fully_spent", paid: 400_000 }, "closeout", "Check the closure records before treating a balance as released or available."],
    ["the match need is not set", { local: null, spending: "active", paid: 500_000 }, "local_match", "Record the match need if a funder requires one."],
  ])("does not say there is nothing to fix when %s", (_name, facts, laneId, nextAction) => {
    const scan = buildProjectFundingProfileScan({
      summary: buildProjectFundingStackSummary(
        { funding_need_amount: 500_000, local_match_need_amount: facts.local },
        [{ id: "0", awarded_amount: 500_000, match_amount: 100_000, risk_flag: "none", obligation_due_at: "2026-09-01T00:00:00.000Z", spending_status: facts.spending, obligated_on: facts.spending === "fully_spent" ? "2026-04-01" : null }],
        [],
        [{ funding_award_id: "0", status: "paid", amount: facts.paid, retention_percent: 0, retention_amount: 0, due_date: null }], ledger(100_000)
      ),
      hasComparisonEvidence: true,
      now: "2026-05-10T00:00:00.000Z",
    });
    expect(scan.lanes.filter((lane) => lane.status !== "ready" && lane.status !== "unknown")).toEqual([]);
    expect(scan.lanes.find((lane) => lane.id === laneId)?.status).toBe("unknown");
    expect(scan).toMatchObject({ status: "unknown", label: "Some items not checked", nextAction });
    expect(projectFundingProfileScanTone(scan.status)).toBe("neutral");
  });
});


describe("shared report advice funding evidence", () => {
  const summary = () => buildProjectFundingStackSummary({ funding_need_amount: 500_000, local_match_need_amount: 0 }, [], [], []);

  it.each([
    { state: "unassessed", statusLabel: "Evidence unassessed", next: "Review unavailable evidence" },
    { state: "stale", statusLabel: "Refresh recommended", next: "Refresh the comparison packet" },
    { state: "no_packet", statusLabel: "No packet", next: "Generate the first comparison packet" },
    { state: "current", statusLabel: "Evidence linked", next: "Check the source and the funder's criteria" },
  ] as const)("retains $state comparison standing", ({ state, statusLabel, next }) => {
    const comparisonStanding = state === "unassessed" || state === "stale" ? { state, reasons: ["The saved source could not be compared."] } : { state };
    const evidence = buildProjectFundingProfileScan({ summary: summary(), hasComparisonEvidence: true, comparisonStanding }).lanes.find((lane) => lane.id === "evidence_support");
    expect(evidence?.statusLabel).toBe(statusLabel);
    expect(evidence?.status).toBe(state === "current" ? "ready" : "attention");
    expect(evidence?.nextAction).toContain(next);
    if (state === "unassessed" || state === "stale") expect(evidence?.detail).toBe("The saved source could not be compared.");
  });

  it.each([false, true])("keeps unreadable comparison evidence distinct from absent with retained support %s", (hasComparisonEvidence) => {
    const evidence = buildProjectFundingProfileScan({ summary: summary(), hasComparisonEvidence, reportEvidenceUnavailable: true,
      comparisonStanding: { state: "current" } }).lanes.find((lane) => lane.id === "evidence_support");
    expect(evidence).toMatchObject({ status: "attention", statusLabel: "Evidence unavailable" });
    expect(evidence?.detail).toBe("Reports could not be read, so whether a comparison exists is not known.");
    expect(evidence?.nextAction).toContain("Retry the report evidence check");
  });

  it("keeps a governance hold on current comparison evidence", () => {
    const evidence = buildProjectFundingProfileScan({ summary: summary(), hasComparisonEvidence: true,
      comparisonStanding: { state: "current" }, comparisonGovernanceHold: true }).lanes.find((lane) => lane.id === "evidence_support");
    expect(evidence).toMatchObject({ status: "attention", statusLabel: "Awaiting sign-off" });
    expect(evidence?.nextAction).toContain("Get sign-off or document why it is pending");
  });

  it("limits absent comparison evidence to the four most recent reports", () => {
    const evidence = buildProjectFundingProfileScan({ summary: summary(), reviewedReportCount: 4 }).lanes.find((lane) => lane.id === "evidence_support");
    expect(evidence?.statusLabel).toBe("Evidence not linked");
    expect(evidence?.detail).toContain("among the 4 most recent reports");
  });
});


describe("an obligation date on the day it passes", () => {
  const laneAt = (now: string) => {
    const award = { awarded_amount: 900_000, match_amount: 0, risk_flag: "none", obligation_due_at: "2026-05-20T17:00:00.000Z" };
    const summary = buildProjectFundingStackSummary({ funding_need_amount: 900_000, local_match_need_amount: 0 }, [award], [], []);
    return buildProjectFundingProfileScan({ summary, now }).lanes.find((lane) => lane.id === "obligation");
  };

  it("is due until the moment comes and overdue from then on", () => {
    expect(laneAt("2026-05-20T16:59:59.999Z")).toMatchObject({ statusLabel: "Due soon" });
    expect(laneAt("2026-05-20T17:00:00.000Z")).toMatchObject({ statusLabel: "Overdue", detail: "The next obligation date has passed." });
    expect(laneAt("2026-05-23T17:00:00.000Z")?.detail).toBe("Next obligation date is 3 days overdue.");
  });
});

describe("report review scope wording", () => {
  it.each([
    { reviewedReportCount: undefined, detail: "No report with a comparison is visible." },
    { reviewedReportCount: 0, detail: "No recent reports were checked for a comparison." },
    { reviewedReportCount: 1, detail: "The most recent report has no comparison." },
    { reviewedReportCount: 4, detail: "No report with a comparison is visible among the 4 most recent reports." },
  ])("labels funding report scope for $reviewedReportCount reviewed reports", ({ reviewedReportCount, detail }) => {
    const summary = buildProjectFundingStackSummary({ funding_need_amount: 500_000, local_match_need_amount: 0 }, [], [], []);
    const evidence = buildProjectFundingProfileScan({ summary, reviewedReportCount }).lanes.find((lane) => lane.id === "evidence_support");
    expect(evidence).toMatchObject({ status: "attention", statusLabel: "Evidence not linked", detail });
    expect(evidence?.nextAction).toBe("Link a current report, analysis or engagement record.");
  });
});
