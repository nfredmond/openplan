import { describe, expect, it } from "vitest";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import { parseStoredRtpFundingReview } from "@/lib/operations/workspace-summary";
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
    expect(describeFundingSnapshot(snapshot)?.headline).toBe("1 award · $200,000 committed · $200,000 uncovered");
  });

  it("does not read calls that failed to load as no calls", () => {
    const summary = buildProjectFundingStackSummary(need, [award], [], [], { opportunitiesUnread: true });
    expect(summary).toMatchObject({ likelyFundingAmount: Number.NaN, gapAtMost: true, pipelineLabel: "Possible gap" });
  });

  it("asks for the missing amount in the funding review", () => {
    const lane = (amounts: Array<number | null>) =>
      buildProjectFundingProfileScan({ summary: summarize(amounts) }).lanes.find((item) => item.id === "funding_target");
    expect(lane([100_000, null])).toMatchObject({
      detail: "$200,000 committed and at least $100,000 likely against a $500,000 target.",
      nextAction: "No amount on 1 pursued call. Add amounts to confirm the gap.",
      amountLabel: "still unfunded at most",
    });
    expect(lane([null])?.detail).toBe("$200,000 committed and no likely amount recorded against a $500,000 target.");
  });

  it("carries the limit into a saved report and back out", () => {
    const snapshot = buildProjectFundingSnapshot({ profile: need, awards: [award], opportunities: [call(null)] });
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: snapshot } })));
    expect(saved).toMatchObject({ likelyFundingAmount: null, pursuedWithoutAmountCount: 1, gapAtMost: true });
    expect(isCompleteFundingSnapshot(saved!)).toBe(true);
    expect(describeFundingSnapshot(saved)?.headline).toContain("at most $300,000 (no amount on 1 pursued call) uncovered");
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
    expect(resolveRtpFundingFollowThrough({ ...portfolio })?.title).toBe("Linked RTP projects may still have funding gaps.");
    expect(parseStoredRtpFundingReview({ sourceContext: { rtpFundingSnapshot: portfolio } })?.detail).toMatch(/^At most 2 linked/);
  });

  it("records no likely total made only of missing amounts", () => {
    const portfolio = buildPortfolioFundingSnapshot({ projects: [project([null]), project([], [{ awarded_amount: 500_000 }])] });
    expect(portfolio.likelyFundingAmount).toBeNull();
    expect(portfolio.totalPotentialFundingAmount).toBe(700_000);
    const alone = buildPortfolioFundingSnapshot({ projects: [project([null])] });
    expect(alone.label).toBe("Possible funding gaps across linked projects");
  });

  it("changes nothing when a missing amount cannot move a gap", () => {
    const portfolio = buildPortfolioFundingSnapshot({ projects: [project([null], [{ awarded_amount: 500_000 }]), project([100_000])] });
    expect(portfolio).not.toHaveProperty("gapAtMost");
    expect(portfolio.reason).toBe("1 funded, 0 likely covered, and 1 still carrying a gap.");
  });
});
