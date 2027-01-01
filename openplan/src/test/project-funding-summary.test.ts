import { describe, expect, it } from "vitest";
import {
  buildPortfolioFundingSnapshot,
  buildProjectFundingProfileScan,
  awardForNextObligation,
  buildProjectFundingSnapshot,
  buildProjectFundingStackSummary,
  projectFundingReimbursementTone,
  projectFundingStackTone,
} from "@/lib/projects/funding";
import { parseStoredFundingSnapshot } from "@/lib/reports/catalog";

it.each(["CAD", "USD", "ZZZ"])("does not count an unresolved %s award toward a project or portfolio", currency_code => {
  const project = { profile: { funding_need_amount: 1000, local_match_need_amount: 200 },
    awards: [{ awarded_amount: 1000, match_amount: 200, currency_code }] };
  const snapshot = buildProjectFundingSnapshot(project);
  expect(snapshot).toMatchObject({ committedFundingAmount: null, committedMatchAmount: null,
    remainingFundingGap: null, remainingMatchGap: null, unfundedAfterLikelyAmount: null,
    comparableFunding: { state: "unassessed", ceiling: null, match: null } });
  expect(buildPortfolioFundingSnapshot({ projects: [project] })).toMatchObject({
    fundedProjectCount: 0, committedFundingAmount: null, comparableFunding: snapshot.comparableFunding,
  });
  expect(buildProjectFundingStackSummary(project.profile, [{ ...project.awards[0], currency_code: null }]))
    .toMatchObject({ committedFundingAmount: 1000, recordedMatchRequirement: 200, committedMatchAmount: Number.NaN, coverageRatio: 1, remainingMatchGap: Number.NaN });
});

describe("the next obligation date", () => {
  const closed = { title: "A", awarded_amount: 100, obligation_due_at: "2027-01-03T17:00:00Z", spending_status: "fully_spent", closure_basis: "recorded_on_import", closed_at: "2026-12-20T17:00:00Z" };
  const open = { title: "B", awarded_amount: 100, obligation_due_at: "2027-01-07T17:00:00Z", spending_status: "active" };
  const next = (awards: Array<typeof open>) => {
    const summary = buildProjectFundingStackSummary(null, awards, [], []);
    return { title: awardForNextObligation(awards, summary.nextObligationAt)?.title ?? null, met: summary.obligationMetCount, on: summary.latestObligationMetOn };
  };

  it("counts workspace dates across midnight and the autumn time change", () => {
    const detail = (now: string, obligation_due_at: string) => buildProjectFundingProfileScan({
      summary: buildProjectFundingStackSummary({ funding_need_amount: 100, local_match_need_amount: 0 }, [{ ...open, obligation_due_at }], [], []),
      now, timeZone: "America/Los_Angeles",
    }).lanes.find(lane => lane.id === "obligation")?.detail;
    expect(detail("2026-12-29T16:00:00Z", "2027-01-04T01:00:00Z")).toContain("in 5 days");
    expect(detail("2026-11-01T07:15:00Z", "2026-11-02T07:45:00Z")).toContain("today");
    expect(detail("2026-11-02T07:50:00Z", "2026-11-02T07:45:00Z")).toContain("has passed");
  });

  it("skips an award closed before its date, as the deadline sheet does", () => {
    expect(next([closed, open])).toEqual({ title: "B", met: 1, on: null });
    expect(next([closed])).toEqual({ title: null, met: 1, on: null });
    // Two awards due the same day: the open one is named.
    expect(next([closed, { ...open, obligation_due_at: closed.obligation_due_at }]).title).toBe("B");
  });

  it("never calls a closed award the next obligation, even with no closure date", () => {
    expect(next([{ ...closed, closed_at: "2027-01-04T17:00:00Z" }, open] as Array<typeof open>).title).toBe("B");
    expect(next([{ ...closed, closed_at: null }, open] as unknown as Array<typeof open>).title).toBe("B");
  });

  it("asks for evidence when closure does not establish whether the date was met", () => {
    const summary = buildProjectFundingStackSummary({ funding_need_amount: 100, local_match_need_amount: 0 }, [{ ...closed, closed_at: null }], [], []);
    expect(buildProjectFundingProfileScan({ summary }).lanes.find(lane => lane.id === "obligation")).toMatchObject({ status: "unknown", statusLabel: "Check closed awards" });
  });

  it.each([
    ["one closed award", [], "Check closed awards"],
    ["a closed award beside an obligated one", [{ ...open, obligated_on: "2026-12-01" }], "Check closed awards"],
    ["only an obligated award", null, "Obligated"],
  ])("reads the same from a saved report as on the project: %s", (_case, others, statusLabel) => {
    const past = { ...closed, closed_at: "2027-01-04T17:00:00Z" };
    const awards = others ? [past, ...others] : [{ ...open, obligated_on: "2026-12-01" }];
    const profile = { funding_need_amount: 100, local_match_need_amount: 0 };
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({
      sourceContext: { projectFundingSnapshot: buildProjectFundingSnapshot({ profile, awards }) },
    })))!;
    const lane = (summary: Parameters<typeof buildProjectFundingProfileScan>[0]["summary"]) =>
      buildProjectFundingProfileScan({ summary }).lanes.find((item) => item.id === "obligation");
    expect(lane(saved)).toEqual(lane(buildProjectFundingStackSummary(profile, awards, [], [])));
    expect(lane(saved)).toMatchObject({ statusLabel });
    expect(lane(saved)?.nextAction).not.toContain("Add the next obligation date");
  });

  it("adds no obligation counts to a snapshot of an award still ahead of its date", () => {
    expect(Object.keys(buildProjectFundingSnapshot({ profile: null, awards: [open] })).filter((key) => /^(obligation|latestObligation)/.test(key))).toEqual([]);
  });

  it("keeps the date of an award with no current terms beside one that has them", () => {
    const managed = { ...open, title: "Terms", awarded_amount: "100.00", match_amount: "0.00", currency_code: "USD", obligation_due_at: "2027-01-02T17:00:00Z", current_handoff_revision_id: "revision", latest_handoff_revision_id: "revision" };
    expect(next([managed, closed, open] as unknown as Array<typeof open>).title).toBe("B");
    expect(next([managed] as unknown as Array<typeof open>).title).toBeNull();
  });
});

describe("project funding stack summary", () => {
  it("retains recorded row counts when managed funding comparability is unassessed", () => {
    const summary = buildProjectFundingStackSummary(null,
      [{ latest_handoff_revision_id: "revision", currency_code: "EUR", awarded_amount: "100.01" }],
      [{ decision_state: "pursue" }, { decision_state: "monitor" }],
      [{ amount: "0.00", status: "draft" }]);
    expect(summary).toMatchObject({ awardCount: 1, opportunityCount: 2, reimbursementPacketCount: 1 });
    expect(summary.comparableFunding).toBeDefined();
    expect(Number.isNaN(summary.committedFundingAmount)).toBe(true);
  });

  it("counts a call as awarded by its status, its decision or its notice, once each", () => {
    const snapshot = buildProjectFundingSnapshot({
      profile: null,
      awards: [],
      opportunities: [
        { opportunity_status: "awarded", decision_state: "awarded" },
        { opportunity_status: "open", decision_state: "awarded" },
        { opportunity_status: "open", decision_state: "monitor", has_source_backed_issuance: true },
        { opportunity_status: "open", decision_state: "pursue" },
        { opportunity_status: "closed", decision_state: "denied" },
      ],
    });
    expect(snapshot.awardedOpportunityCount).toBe(3);
  });

  it("does not call an unrelated project edit a funding-source update", () => {
    const snapshot = buildProjectFundingSnapshot({
      profile: null,
      awards: [],
      opportunities: [],
      invoices: [],
      capturedAt: "2026-09-04T23:20:38.869Z",
      projectUpdatedAt: "2026-09-04T23:20:39.661Z",
    });

    expect(snapshot.projectUpdatedAt).toBe("2026-09-04T23:20:39.661Z");
    expect(snapshot.latestSourceUpdatedAt).toBeNull();
  });

  it("still reports the latest actual funding-row update", () => {
    const snapshot = buildProjectFundingSnapshot({
      profile: {
        funding_need_amount: 1_000_000,
        updated_at: "2026-09-04T22:00:00.000Z",
      },
      awards: [
        {
          awarded_amount: 250_000,
          updated_at: "2026-09-04T22:30:00.000Z",
        },
      ],
      projectUpdatedAt: "2026-09-04T23:20:39.661Z",
    });

    expect(snapshot.latestSourceUpdatedAt).toBe("2026-09-04T22:30:00.000Z");
  });

  it("marks a project funded when awards meet the target need", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 2_000_000, local_match_need_amount: 250_000 },
      [
        { id: "bridge", awarded_amount: 1_500_000, match_amount: 150_000, risk_flag: "none" },
        { id: "path", awarded_amount: 500_000, match_amount: 100_000, risk_flag: "watch" },
      ],
      [],
      [
        { funding_award_id: "bridge", status: "paid", amount: 900_000, retention_percent: 0, retention_amount: 0, due_date: null },
        { funding_award_id: "path", status: "submitted", amount: 300_000, retention_percent: 0, retention_amount: 0, due_date: null },
      ]
    );

    expect(summary).toMatchObject({
      status: "funded",
      pipelineStatus: "funded",
      committedFundingAmount: 2_000_000,
      remainingFundingGap: 0,
      recordedMatchRequirement: 250_000,
      committedMatchAmount: Number.NaN,
      remainingMatchGap: Number.NaN,
      awardRiskCount: 1,
      requestedReimbursementAmount: 1_200_000,
      paidReimbursementAmount: 900_000,
      outstandingReimbursementAmount: 300_000,
      uninvoicedAwardAmount: 800_000,
      reimbursementStatus: "in_review",
    });
    expect(projectFundingStackTone(summary.status)).toBe("success");
    expect(projectFundingReimbursementTone(summary.reimbursementStatus)).toBe("info");
  });

  it("marks a project partially funded when a gap remains", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 2_000_000 },
      [{ awarded_amount: 500_000, match_amount: 0, risk_flag: "none" }]
    );

    expect(summary).toMatchObject({
      status: "partially_funded",
      pipelineStatus: "partially_covered",
      remainingFundingGap: 1_500_000,
    });
    expect(projectFundingStackTone(summary.status)).toBe("warning");
  });

  it("marks a project unfunded when it has a target need and no awards", () => {
    const summary = buildProjectFundingStackSummary({ funding_need_amount: 800_000 }, []);

    expect(summary).toMatchObject({
      status: "unfunded",
      pipelineStatus: "unfunded",
      committedFundingAmount: 0,
      remainingFundingGap: 800_000,
    });
    expect(projectFundingStackTone(summary.status)).toBe("danger");
  });

  it("marks a project likely covered when pursued opportunities close the remaining gap", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 1_000_000 },
      [{ awarded_amount: 250_000, match_amount: 0, risk_flag: "none" }],
      [
        { decision_state: "pursue", opportunity_status: "open", expected_award_amount: 600_000 },
        { decision_state: "monitor", opportunity_status: "upcoming", expected_award_amount: 300_000 },
        { decision_state: "pursue", opportunity_status: "upcoming", expected_award_amount: 200_000 },
      ]
    );

    expect(summary).toMatchObject({
      status: "partially_funded",
      likelyFundingAmount: 800_000,
      totalPotentialFundingAmount: 1_050_000,
      unfundedAfterLikelyAmount: 0,
      pipelineStatus: "likely_covered",
      pursuedOpportunityCount: 2,
    });
    expect(projectFundingStackTone(summary.pipelineStatus)).toBe("info");
  });

  it("marks reimbursement as paid when linked paid invoices fully cover committed awards", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 500_000 },
      [{ awarded_amount: 500_000, match_amount: 0, risk_flag: "none" }],
      [],
      [{ status: "paid", amount: 500_000, retention_percent: 0, retention_amount: 0, due_date: null }]
    );

    expect(summary).toMatchObject({
      reimbursementStatus: "paid",
      requestedReimbursementAmount: 500_000,
      paidReimbursementAmount: 500_000,
      uninvoicedAwardAmount: 0,
    });
    expect(projectFundingReimbursementTone(summary.reimbursementStatus)).toBe("success");
  });

  it("marks reimbursement as not started when awards exist but no linked invoices do", () => {
    const summary = buildProjectFundingStackSummary(
      { funding_need_amount: 750_000 },
      [{ awarded_amount: 300_000, match_amount: 0, risk_flag: "none" }],
      []
    );

    expect(summary).toMatchObject({
      reimbursementStatus: "not_started",
      requestedReimbursementAmount: 0,
      uninvoicedAwardAmount: 300_000,
    });
    expect(projectFundingReimbursementTone(summary.reimbursementStatus)).toBe("warning");
  });
});
