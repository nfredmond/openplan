import { describe, expect, it } from "vitest";

import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { buildRtpChapterFacts } from "@/lib/rtp/narrative-facts";
import { buildRtpFiscalConstraint, describeRtpFiscalConstraint } from "@/lib/rtp/fiscal-constraint";
import { buildRtpCycleReadiness, buildRtpCycleWorkflowSummary, planReviewNow } from "@/lib/rtp/catalog";

/**
 * THE CHAPTER ABOUT FISCAL CONSTRAINT WAS DRAFTED WITH NO FISCAL FACT.
 *
 * Found by driving the RTP module as a planner on 2026-08-08. A cycle with no
 * revenue rows, no horizon bands and no linked projects has the verdict
 * `not_determined`, and the export says so plainly — "Zero revenue is an empty
 * financial element, not an over-committed plan." The AI draft for the
 * "Financial element and fiscal constraint" chapter nonetheless asserted that
 *
 *     "the revenues anticipated over the twenty-four-year planning period are
 *      sufficient to cover the costs of projects and programs included in the
 *      constrained network"
 *
 * — a fiscal constraint certification, on the one chapter where that sentence
 * carries federal weight, for a plan with no revenue on record.
 *
 * The grounding checker DID flag it, but only as "no citation", because the
 * fact list contained nothing about fiscal constraint for it to contradict. A
 * procedural flag reads as "add a source"; a planner can reasonably keep a
 * sentence that looks like standard RTP language. The fix is not a better
 * warning, it is giving the model — and the checker — the finding the system
 * has already computed.
 */

const CYCLE = {
  title: "2050 Metropolitan Transportation Plan",
  status: "draft",
  geography_label: "Columbus, OH metropolitan planning area",
  horizon_start_year: 2026,
  horizon_end_year: 2050,
  adoption_target_date: null,
  public_review_open_at: null,
  public_review_close_at: null,
};

const CHAPTER = {
  title: "Financial element and fiscal constraint",
  section_type: "financial",
  status: "not_started",
  summary: null,
  guidance: null,
};

function factsWith(
  fiscalConstraint: Parameters<typeof buildRtpChapterFacts>[0]["fiscalConstraint"],
  overrides: Partial<Pick<Parameters<typeof buildRtpChapterFacts>[0], "cycle" | "calendar" | "portfolioFunding">> = {}
) {
  const cycle = overrides.cycle ?? CYCLE;
  const readiness = buildRtpCycleReadiness({
    geographyLabel: CYCLE.geography_label,
    horizonStartYear: CYCLE.horizon_start_year,
    horizonEndYear: CYCLE.horizon_end_year,
    adoptionTargetDate: CYCLE.adoption_target_date,
    publicReviewOpenAt: CYCLE.public_review_open_at,
    publicReviewCloseAt: CYCLE.public_review_close_at,
  });

  return buildRtpChapterFacts({
    chapter: CHAPTER,
    cycle: CYCLE,
    calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" },
    readiness,
    workflow: buildRtpCycleWorkflowSummary({
      status: cycle.status, readiness, reviewNow: planReviewNow(cycle, { calendar: null, campaigns: [] }),
    }),
    linkedProjects: [],
    portfolioFunding: null,
    engagement: null,
    modelingEvidence: [],
    fiscalConstraint,
    kbClaims: [],
    ...overrides,
  }).map((fact) => fact.claim_text);
}

/** The real verdict for an empty plan: no revenue, no bands, no projects. */
const EMPTY_PLAN_VERDICT = buildRtpFiscalConstraint({
  cycleHorizonStartYear: 2026,
  cycleHorizonEndYear: 2050,
  cycleFinancialBasisYear: null,
  annualInflationRate: null,
  bands: [],
  lines: [],
  projects: [],
});

describe("RTP chapter facts carry the cycle's fiscal verdict", () => {
  it("computes not_determined for a plan with no revenue at all", () => {
    // Guards the fixture itself: if this ever came back "constrained", every
    // assertion below would be testing the wrong world.
    expect(EMPTY_PLAN_VERDICT.verdict).toBe("not_determined");
  });

  it("states the verdict as a citable fact", () => {
    const claims = factsWith(EMPTY_PLAN_VERDICT);

    const fiscal = claims.find((claim) => claim.startsWith("Recorded costs and revenue"));
    expect(fiscal).toBeDefined();
    expect(fiscal).toMatch(/not determined/i);
  });

  it("tells the model not to claim constraint while the finding is undetermined", () => {
    const fiscal = factsWith(EMPTY_PLAN_VERDICT).find((claim) =>
      claim.startsWith("Recorded costs and revenue")
    );

    // The exact sentence the draft produced is what this prohibition exists to
    // stop, so the prohibition has to name that claim, not gesture at it.
    expect(fiscal).toMatch(/Do not state or imply that this plan is fiscally constrained/);
    expect(fiscal).toMatch(/revenues cover programmed costs/);
  });

  /*
    A chapter is written for the published plan. The fact used the planner's
    sentence, so "Add the periods this plan programs money across" could be
    drafted into a chapter while the packet and the public page said it in
    words for residents.
  */
  it("gives the model the sentence residents read, with no instruction to staff", () => {
    const fiscal = factsWith(EMPTY_PLAN_VERDICT).find((claim) =>
      claim.startsWith("Recorded costs and revenue")
    );

    expect(fiscal).toContain(describeRtpFiscalConstraint(EMPTY_PLAN_VERDICT, { audience: "public" }));
    expect(fiscal).not.toMatch(/Add the periods|Zero revenue/);
  });

  /**
   * A ledger that could not be READ is not an empty ledger. The route passes
   * null in that case, and a fabricated "not determined" would be the same
   * false certainty this fact exists to prevent.
   */
  it("says nothing about fiscal constraint when the finding is unavailable", () => {
    const claims = factsWith(null);

    expect(claims.some((claim) => claim.startsWith("Recorded costs and revenue"))).toBe(false);
    expect(claims.join(" ")).not.toMatch(/fiscally constrained/i);
  });

  it("keeps the constraint finding with the agency when recorded revenue covers costs", () => {
    const determined = { ...EMPTY_PLAN_VERDICT, verdict: "constrained" as const };

    const fiscal = factsWith(determined).find((claim) =>
      claim.startsWith("Recorded costs and revenue")
    );

    expect(fiscal).toBeDefined();
    expect(fiscal).toMatch(/Do not state or imply that this plan is fiscally constrained/);
    expect(fiscal).toMatch(/That finding is the agency's/);
    expect(fiscal).not.toMatch(/revenues cover programmed costs/);
  });

  /**
   * The funding fact once opened with the count of projects that had any
   * funding record and ended with a count over every linked project, so a plan
   * with 2 needs and 7 blanks read "Across 2 tracked project(s): ... 7 with no
   * funding need set".
   */
  it("counts the funding fact over every linked project, so its parts add up", () => {
    const short = { profile: { funding_need_amount: 100 }, awards: [] };
    const pursued = {
      ...short,
      opportunities: [{ decision_state: "pursue", opportunity_status: "open", expected_award_amount: 100 }],
    };
    const unset = { profile: null, awards: [] };
    const funding = (projects: Parameters<typeof buildPortfolioFundingSnapshot>[0]["projects"]) =>
      factsWith(null, { portfolioFunding: buildPortfolioFundingSnapshot({ projects }) }).find((claim) => claim.startsWith("Across "));

    const mixed = funding([short, short, ...Array.from({ length: 7 }, () => unset)]);
    expect(mixed).toMatch(/^Across 9 linked projects: /);
    expect(mixed).toContain("; 0 funded, 0 likely covered, 2 with a funding gap, 7 with no funding need set");

    const none = funding([{ ...unset, awards: [{ awarded_amount: 100 }] }]);
    expect(none).toContain("the amount uncovered after likely dollars not known; 0 funded");
    expect(none).toContain("1 with no funding need set");

    const known = funding([short, pursued]);
    expect(known).toMatch(/^Across 2 linked projects: /);
    expect(known).toMatch(/; 0 funded, 1 likely covered, 1 with a funding gap\.$/);

    const unpriced = funding([pursued, { ...short, opportunities: [{ decision_state: "pursue", expected_award_amount: null }] }]);
    expect(unpriced).toContain("pursued-likely at least $100 (no amount on 1 pursued call), at most $100 uncovered after likely dollars; 0 funded, 1 likely covered, at most 1 with a funding gap");
  });
});

describe("the dates a chapter draft may cite", () => {
  it("are the workspace's days, with the zone named for the review window", () => {
    const claims = factsWith(null, {
      cycle: {
        ...CYCLE,
        adoption_target_date: "2026-10-01",
        public_review_open_at: "2026-05-01T15:00:00+00:00",
        public_review_close_at: "2026-06-16T05:00:00+00:00",
      },
      calendar: { timeZone: "America/Denver", source: "workspace_setting" },
    });
    expect(claims).toContain("The target board adoption date on record is October 1, 2026.");
    expect(claims).toContain(
      "The public review window on record runs May 1, 2026 at 09:00 to June 15, 2026 at 23:00 (America/Denver)."
    );
  });
});

describe("RTP chapter facts state the public review window on the workspace clock", () => {
  // The drafting model read "through 8/1/2027" for a review closing at 5 p.m. Pacific on July 31.
  it("gives the closing day and time the planner entered, with the zone named", () => {
    const claims = factsWith(null, {
      cycle: {
        ...CYCLE,
        public_review_open_at: "2027-07-01T16:00:00.000Z",
        public_review_close_at: "2027-08-01T00:00:00.000Z",
      },
    });
    expect(claims).toContain(
      "The public review window on record runs July 1, 2027 at 09:00 to July 31, 2027 at 17:00 (America/Los_Angeles)."
    );
  });
});

describe("RTP chapter facts say where public review stands", () => {
  const dates = (open: string, close: string) => ({ ...CYCLE, status: "public_review", public_review_open_at: open, public_review_close_at: close });

  it.each([
    ["before the opening date", dates("2099-01-01T00:00:00Z", "2099-02-01T00:00:00Z"), /^Cycle workflow posture: Public review opens /],
    ["after the closing date", dates("2020-01-01T00:00:00Z", "2020-02-01T00:00:00Z"), /^Cycle workflow posture: Public review closed\. Review ended /],
    ["with no dates", { ...CYCLE, status: "public_review" }, /^Cycle workflow posture: Review dates not set\./],
  ])("%s", (_when, cycle, posture) => {
    const claims = factsWith(null, { cycle });
    expect(claims.filter((claim) => claim.startsWith("Cycle workflow posture"))).toEqual([expect.stringMatching(posture)]);
    expect(claims.join(" ")).not.toMatch(/Public review active|is in public review/);
  });
});
