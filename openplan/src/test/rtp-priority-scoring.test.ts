import { describe, expect, it } from "vitest";
import {
  buildPortfolioPriorityNarrative,
  buildRtpPriorityRationale,
  computeRtpPriorityScore,
  parsePriorityScores,
  tierForComposite,
} from "@/lib/rtp/priority-scoring";
import { RTP_PRIORITY_CRITERIA } from "@/lib/rtp/priority-criteria";

import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";
import { US_CA_RTP_PRIORITY_FRAMEWORK } from "@/lib/rtp/frameworks/us-ca";
import { US_FEDERAL_GENERIC_RTP_PRIORITY_FRAMEWORK } from "@/lib/rtp/frameworks/us-federal-generic";

// A real resolved framework, not a hand-written fixture: these builders are
// being asked to prove they render the basis they were GIVEN.
const CA_CRITERIA = resolveRtpPriorityCriteria(US_CA_RTP_PRIORITY_FRAMEWORK);


describe("parsePriorityScores", () => {
  it("keeps known criteria with integer ratings 1..3, drops the rest", () => {
    expect(
      parsePriorityScores({ vmt_reduction: 3, ghg_reduction: 2, safety: 0, bogus: 3, equity: 5, multimodal: 1.4 }),
    ).toEqual({ vmt_reduction: 3, ghg_reduction: 2, equity: 3, multimodal: 1 });
  });

  it("returns {} for non-object input", () => {
    expect(parsePriorityScores(null)).toEqual({});
    expect(parsePriorityScores([1, 2, 3])).toEqual({});
    expect(parsePriorityScores("nope")).toEqual({});
  });
});

describe("computeRtpPriorityScore", () => {
  it("is 0 / unscored when nothing is scored", () => {
    const summary = computeRtpPriorityScore({});
    expect(summary.composite).toBe(0);
    expect(summary.tier).toBe("unscored");
    expect(summary.scoredCriteria).toBe(0);
  });

  it("is 100 / high when every criterion is maxed", () => {
    const maxed = Object.fromEntries(RTP_PRIORITY_CRITERIA.map((c) => [c.key, 3]));
    const summary = computeRtpPriorityScore(maxed);
    expect(summary.composite).toBe(100);
    expect(summary.tier).toBe("high");
    expect(summary.scoredCriteria).toBe(RTP_PRIORITY_CRITERIA.length);
    expect(summary.byLevel.state).toBe(100);
    expect(summary.byLevel.federal).toBe(100);
  });

  it("weights by criterion — VMT+GHG+safety (all weight 3) = 50/100, medium", () => {
    const summary = computeRtpPriorityScore({ vmt_reduction: 3, ghg_reduction: 3, safety: 3 });
    // (3+3+3) weighted / 18 total weight = 50
    expect(summary.composite).toBe(50);
    expect(summary.tier).toBe("medium");
    expect(summary.scoredCriteria).toBe(3);
  });

  it("rolls up per priority level", () => {
    // Only VMT (state, weight 3). State weight total = vmt3 + ghg3 + multimodal2 = 8 → 3/8 = 38.
    const summary = computeRtpPriorityScore({ vmt_reduction: 3 });
    expect(summary.byLevel.state).toBe(38);
    expect(summary.byLevel.federal).toBe(0);
    expect(summary.tier).toBe("low");
  });
});

describe("tierForComposite", () => {
  it("maps composite + scored-count to a tier", () => {
    expect(tierForComposite(0, 0)).toBe("unscored");
    expect(tierForComposite(20, 2)).toBe("low");
    expect(tierForComposite(30, 2)).toBe("medium");
    expect(tierForComposite(60, 4)).toBe("high");
  });
});

describe("buildRtpPriorityRationale", () => {
  it("ranks drivers by weighted contribution and writes a narrative citing the top criteria", () => {
    const rationale = buildRtpPriorityRationale({ community_support: 3, vmt_reduction: 3, ghg_reduction: 2 }, CA_CRITERIA);
    // VMT contributes 3. Community support and GHG each contribute 2, in label order.
    expect(rationale.drivers[0].key).toBe("vmt_reduction");
    expect(rationale.narrative).toMatch(/Scores \d+\/100/);
    expect(rationale.narrative.toLowerCase()).toContain("reduces vmt");
    expect(rationale.summary.scoredCriteria).toBe(3);
  });

  it("explains one of eight ratings without treating missing ratings as assessments", () => {
    const rationale = buildRtpPriorityRationale({ safety: 2, equity: 0, unknown: 3 }, CA_CRITERIA);
    expect(rationale.summary).toMatchObject({ composite: 11, tier: "low", scoredCriteria: 1 });
    expect(rationale.drivers).toHaveLength(1);
    expect(rationale.drivers[0]).toMatchObject({
      key: "safety", rating: 2, ratingLabel: "Moderate", level: "federal", contribution: 2,
      policyBasis: US_CA_RTP_PRIORITY_FRAMEWORK.policyBasis.safety,
    });
    expect(rationale.narrative).toBe(
      'Scores 11/100 (partial score). Recorded ratings cover 1 of 8 criteria. The score includes the weight of every criterion. Unrated criteria remain unassessed and contribute no points. The largest contribution comes from "Improves safety" (moderate). This criterion addresses federal priorities (23 CFR 450.306(b)(2)).',
    );
    expect(rationale.narrative).not.toMatch(/strongest contributions|it advances|\bproves\b|eligib|complian|[\u2014:;]/i);
  });

  it("reports full coverage without implying any criterion is unrated", () => {
    const scores = Object.fromEntries(RTP_PRIORITY_CRITERIA.map((criterion) => [criterion.key, 3]));
    const rationale = buildRtpPriorityRationale(scores, CA_CRITERIA);
    expect(rationale.summary).toMatchObject({ composite: 100, tier: "high", scoredCriteria: 8 });
    expect(rationale.drivers).toHaveLength(8);
    expect(rationale.narrative).toContain("Scores 100/100 (a high-priority project).");
    expect(rationale.narrative).toContain("Recorded ratings cover 8 of 8 criteria. The score includes the weight of every criterion.");
    expect(rationale.narrative).not.toContain("Unrated criteria");
  });

  it("says unscored with empty coverage and no fabricated drivers", () => {
    const rationale = buildRtpPriorityRationale({}, CA_CRITERIA);
    expect(rationale.summary).toMatchObject({ composite: 0, tier: "unscored", scoredCriteria: 0 });
    expect(rationale.drivers).toEqual([]);
    expect(rationale.narrative).toMatch(/not yet been scored/i);
    expect(rationale.narrative).toContain("Recorded ratings cover 0 of 8 criteria. The score includes the weight of every criterion.");
    expect(rationale.narrative).toContain("Unrated criteria remain unassessed and contribute no points.");
    expect(rationale.narrative).not.toMatch(/Scores 0\/100|lower-priority|largest contribution|CFR/);
  });

  it("quotes leading criterion names with acronyms, ratings and priority levels intact", () => {
    const rationale = buildRtpPriorityRationale({ vmt_reduction: 3, ghg_reduction: 2, community_support: 3, regional_priority: 1 }, CA_CRITERIA);
    expect(rationale.drivers.map((driver) => driver.key)).toEqual([
      "vmt_reduction", "community_support", "ghg_reduction", "regional_priority",
    ]);
    expect(rationale.narrative).toContain('The largest contributions come from "Reduces VMT" (high), "Community-identified priority" (high), and "Reduces GHG emissions" (moderate).');
    expect(rationale.narrative).toContain("These criteria address state and local priorities");
    expect(rationale.narrative).not.toContain('"Regional / county priority"');
    expect(rationale.narrative).not.toContain(US_CA_RTP_PRIORITY_FRAMEWORK.policyBasis.regional_priority);
    expect(rationale.narrative).not.toMatch(/[\u2014:;]/);
  });

  it("uses only the supplied framework bases while preserving scores and deduplicating citations", () => {
    const scores = { vmt_reduction: 3, ghg_reduction: 3 };
    const federalCriteria = resolveRtpPriorityCriteria(US_FEDERAL_GENERIC_RTP_PRIORITY_FRAMEWORK);
    const ca = buildRtpPriorityRationale(scores, CA_CRITERIA);
    const federal = buildRtpPriorityRationale(scores, federalCriteria);
    expect(federal.summary).toEqual(ca.summary);
    expect(ca.narrative).toContain("SB 375 · CARB Scoping Plan, CEQA §15064.3 · SB 743");
    expect(federal.narrative).toContain("23 CFR 450.306(b)(5)");
    expect(federal.narrative.split("23 CFR 450.306(b)(5)")).toHaveLength(2);
    expect(federal.narrative).not.toMatch(/CEQA|SB 743|SB 375|CARB/);
  });

  it("withholds missing policy bases and preserves the no-basis priorities ending", () => {
    const rationale = buildRtpPriorityRationale({ vmt_reduction: 3 }, resolveRtpPriorityCriteria(null));
    expect(rationale.summary).toMatchObject({ composite: 17, tier: "low", scoredCriteria: 1 });
    expect(rationale.drivers[0].policyBasis).toBeNull();
    expect(rationale.narrative).toContain('"Reduces VMT" (high)');
    expect(rationale.narrative.endsWith("state priorities.")).toBe(true);
    expect(rationale.narrative).not.toMatch(/CFR|CEQA|SB |\(\)/);
  });
});

describe("buildPortfolioPriorityNarrative", () => {
  it("summarizes tier mix, average, and top collective priorities", () => {
    const portfolio = buildPortfolioPriorityNarrative([
      { vmt_reduction: 3, ghg_reduction: 3, safety: 3 },
      { vmt_reduction: 3, safety: 3, equity: 3, community_support: 3 },
      {},
    ], CA_CRITERIA);
    expect(portfolio.projectCount).toBe(3);
    expect(portfolio.scoredCount).toBe(2);
    expect(portfolio.tierCounts.unscored).toBe(1);
    expect(portfolio.topCriteria).toHaveLength(3);
    expect(portfolio.topCriteria.map((criterion) => criterion.key)).toContain("vmt_reduction");
    expect(portfolio.narrative).toContain("linked project");
    expect(portfolio.narrative.toLowerCase()).toContain("reduces vmt");
  });

  it("handles empty and all-unscored portfolios", () => {
    expect(buildPortfolioPriorityNarrative([], CA_CRITERIA).narrative).toMatch(/No projects are linked/i);
    expect(buildPortfolioPriorityNarrative([{}, {}], CA_CRITERIA).narrative).toMatch(/none scored/i);
  });
});
