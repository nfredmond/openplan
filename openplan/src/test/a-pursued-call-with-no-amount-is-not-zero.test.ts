import { describe, expect, it } from "vitest";
import { buildFundingPostureDriftItem } from "@/app/(app)/reports/[reportId]/_components/_funding-drift";
import { asPortfolioFundingSnapshot } from "@/app/(app)/reports/[reportId]/_components/_helpers";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import { buildWorkspaceOperationsSummaryFromSourceRows, parseStoredRtpFundingReview } from "@/lib/operations/workspace-summary";
import {
  buildPortfolioFundingSnapshot,
  buildProjectFundingProfileScan,
  buildProjectFundingSnapshot,
  buildProjectFundingStackSummary,
} from "@/lib/projects/funding";
import { describeFundingSnapshot, isCompleteFundingSnapshot, parseStoredFundingSnapshot } from "@/lib/reports/catalog";

const need = { funding_need_amount: 500_000 };
const award = { awarded_amount: 200_000 };
const call = (amount: number | string | null) => ({ decision_state: "pursue", expected_award_amount: amount });

const summarize = (amounts: Array<number | string | null>, awards = [award]) =>
  buildProjectFundingStackSummary(need, awards, amounts.map(call));

describe("a pursued call with no amount is not $0", () => {
  it("counts it apart, and says the gap is at most the figure", () => {
    expect(summarize([100_000, null, ""])).toMatchObject({
      likelyFundingAmount: 100_000,
      totalPotentialFundingAmount: 300_000,
      unfundedAfterLikelyAmount: 200_000,
      pursuedWithoutAmountCount: 2,
      gapAtMost: true,
      pipelineStatus: "partially_covered",
      pipelineLabel: "Possible gap",
      pipelineReason: "No amount on 2 pursued calls, so the gap could be smaller.",
    });
  });

  it("records no likely total when every amount is missing", () => {
    expect(summarize([null])).toMatchObject({ likelyFundingAmount: Number.NaN, totalPotentialFundingAmount: 200_000, pipelineLabel: "Possible gap" });
    expect(summarize([null], [])).toMatchObject({ totalPotentialFundingAmount: Number.NaN, unfundedAfterLikelyAmount: 500_000, pipelineLabel: "Possible gap" });
  });

  it("keeps a covered need covered, and a call that is already awarded out of the count", () => {
    expect(summarize([300_000, null])).toMatchObject({ gapAtMost: false, pipelineLabel: "Likely covered", unfundedAfterLikelyAmount: 0 });
    const awarded = buildProjectFundingStackSummary(need, [{ ...award, funding_opportunity_id: "a" }], [{ id: "a", ...call(null) }]);
    expect(awarded).toMatchObject({ likelyFundingAmount: 0, pursuedWithoutAmountCount: 0, gapAtMost: false, pipelineLabel: "Gap remains" });
  });

  it("changes nothing when every call has an amount, a typed $0 included", () => {
    expect(summarize([100_000, 0])).toMatchObject({ likelyFundingAmount: 100_000, gapAtMost: false, pipelineLabel: "Gap remains" });
    const snapshot = buildProjectFundingSnapshot({ profile: need, awards: [award], opportunities: [call(100_000), call(0)] });
    expect(snapshot).not.toHaveProperty("pursuedWithoutAmountCount");
    expect(snapshot).not.toHaveProperty("gapAtMost");
    expect(describeFundingSnapshot(snapshot)?.headline).toBe("1 award · $200,000 committed · $200,000 uncovered, not counting local match");
  });

  it("does not read calls that failed to load as no calls", () => {
    const summary = buildProjectFundingStackSummary(need, [award], [], [], { opportunitiesUnread: true });
    expect(summary).toMatchObject({ likelyFundingAmount: Number.NaN, gapAtMost: true, pipelineLabel: "Possible gap" });
    expect(buildProjectFundingProfileScan({ summary }).lanes[0].detail).toBe("$200,000 committed, likely amount unknown, against a $500,000 target.");
  });

  it("asks for the missing amount in the funding review", () => {
    const lane = (amounts: Array<number | null>) =>
      buildProjectFundingProfileScan({ summary: summarize(amounts) }).lanes.find((item) => item.id === "funding_target");
    expect(lane([100_000, null])).toMatchObject({
      detail: "$200,000 committed and at least $100,000 likely against a $500,000 target.",
      nextAction: "No amount on 1 pursued call. Add amounts to confirm the gap.",
      amountLimit: "At most",
      amountLabel: "still unfunded, not counting local match",
    });
    expect(lane([null])?.detail).toBe("$200,000 committed, likely amount not recorded, against a $500,000 target.");
    expect(lane([300_000, null])).toMatchObject({ amountLimit: "At least", amountLabel: "committed and likely" });
    expect(lane([100_000])).toMatchObject({ detail: "$200,000 committed and $100,000 likely against a $500,000 target.", amountLabel: "still unfunded, not counting local match" });
    expect(lane([100_000])).not.toHaveProperty("amountLimit");
  });

  it("carries the limit into a saved report and back out", () => {
    const snapshot = buildProjectFundingSnapshot({ profile: need, awards: [award], opportunities: [call(null)] });
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: snapshot } })));
    expect(saved).toMatchObject({ likelyFundingAmount: null, pursuedWithoutAmountCount: 1, gapAtMost: true });
    expect(isCompleteFundingSnapshot(saved!)).toBe(true);
    expect(describeFundingSnapshot(saved)?.headline).toContain("at most $300,000 (no amount on 1 pursued call) uncovered, not counting local match");
  });
});

describe("a plan's linked projects", () => {
  const project = (amounts: Array<number | null>, awards = [award]) => ({ profile: need, awards, opportunities: amounts.map(call) });

  it("adds the amounts on record and says the gap is at most the total", () => {
    const portfolio = buildPortfolioFundingSnapshot({ projects: [project([100_000]), project([null])] });
    expect(portfolio).toMatchObject({
      likelyFundingAmount: 100_000,
      unfundedAfterLikelyAmount: 500_000,
      gapProjectCount: 2,
      pursuedWithoutAmountCount: 1,
      gapAtMost: true,
      // One gap is certain, so the label still says so.
      label: "Funding gaps across linked projects",
    });
    expect(portfolio.reason).toContain("No amount on 1 pursued call, so gaps could be fewer or smaller.");
    expect(resolveRtpFundingFollowThrough({ ...portfolio })?.title).toBe("Linked RTP projects still have funding gaps.");
    // A report saved with the plan keeps which gaps are certain.
    const saved = asPortfolioFundingSnapshot(JSON.parse(JSON.stringify(portfolio)));
    expect(saved).toMatchObject({ gapAtMost: true, possibleGapProjectCount: 1, gapWithoutAmountCount: 1 });
    expect(parseStoredRtpFundingReview({ sourceContext: { rtpFundingSnapshot: portfolio } })?.detail).toMatch(/^At most 2 linked/);
  });

  it("records no likely total made only of missing amounts", () => {
    const portfolio = buildPortfolioFundingSnapshot({ projects: [project([null]), project([], [{ awarded_amount: 500_000 }])] });
    expect(portfolio.likelyFundingAmount).toBeNull();
    expect(portfolio.totalPotentialFundingAmount).toBe(700_000);
    const alone = buildPortfolioFundingSnapshot({ projects: [project([null])] });
    expect(alone.label).toBe("Possible funding gaps across linked projects");
    expect(resolveRtpFundingFollowThrough(alone)?.title).toBe("Linked RTP projects may still have funding gaps.");
  });

  it("counts only the calls that could move a gap", () => {
    const portfolio = buildPortfolioFundingSnapshot({
      projects: [project([null, null], [{ awarded_amount: 500_000 }]), project([null])],
    });
    expect(portfolio).toMatchObject({ pursuedWithoutAmountCount: 3, gapWithoutAmountCount: 1 });
    expect(portfolio.reason).toBe("1 funded, 0 likely covered, and 1 still carrying a gap. No amount on 1 pursued call, so gaps could be fewer or smaller.");
  });

  it("changes nothing when a missing amount cannot move a gap", () => {
    const portfolio = buildPortfolioFundingSnapshot({ projects: [project([null], [{ awarded_amount: 500_000 }]), project([100_000])] });
    expect(portfolio).not.toHaveProperty("gapAtMost");
    expect(portfolio.reason).toBe("1 funded, 0 likely covered, and 1 still carrying a gap.");
  });
});

describe("other places that print a gap", () => {
  it("limits the uncovered amount on each side of a report's change row", () => {
    const snapshot = (amounts: Array<number | null>) =>
      buildProjectFundingSnapshot({ profile: need, awards: [award], opportunities: amounts.map(call) });
    const detail = (before: Array<number | null>, after: Array<number | null>) =>
      buildFundingPostureDriftItem(snapshot(before), snapshot(after), null)?.detail;
    expect(detail([null], [100_000])).toContain("Uncovered after likely dollars, not counting local match: at most $300,000 -> $200,000.");
    expect(detail([100_000], [50_000, null])).toContain("Uncovered after likely dollars, not counting local match: $200,000 -> at most $250,000.");
  });

  const queue = (amountsByProject: Array<Array<number | null>>) => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: amountsByProject.map((_, index) => ({ id: `p${index}`, name: `Project ${index}`, status: "active", delivery_phase: "delivery", updated_at: null })),
      plans: [], programs: [], reports: [],
      fundingOpportunities: amountsByProject.flatMap((amounts, index) => amounts.map((amount, item) => ({
        id: `call-${index}-${item}`, title: "Call", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "pursue",
        expected_award_amount: amount, closes_at: null, decision_due_at: null, program_id: null, project_id: `p${index}`, updated_at: null,
      }))),
      projectFundingProfiles: amountsByProject.map((_, index) => ({ project_id: `p${index}`, funding_need_amount: 500_000, local_match_need_amount: 0 })),
    });
    return { summary, item: summary.fullCommandQueue.find((entry) => entry.key === "close-project-funding-gaps") };
  };

  it("says the queue's gap count and largest gap are the most they can be", () => {
    const { summary, item } = queue([[null], [100_000]]);
    expect(summary).toMatchObject({ possibleGapProjectCount: 1, counts: { projectFundingGapProjects: 2 } });
    expect(item?.detail).toBe("At most 2 project funding stacks still show an uncovered gap after current pursued dollars. Project 0 still carries at most $500,000 (no amount on 1 pursued call) uncovered, not counting local match.");
    expect(item?.badges).toEqual([{ label: "Gap projects", value: "At most 2" }, { label: "Largest gap", value: "At most $500,000" }]);
  });

  it("leaves the queue as it was when every call has an amount", () => {
    const { summary, item } = queue([[100_000]]);
    expect(summary.possibleGapProjectCount).toBe(0);
    expect(item?.detail).toBe("1 project funding stack still shows an uncovered gap after current pursued dollars. Project 0 still carries $400,000 uncovered, not counting local match.");
    expect(item?.badges).toEqual([{ label: "Gap projects", value: 1 }, { label: "Largest gap", value: "$400,000" }]);
  });
});
