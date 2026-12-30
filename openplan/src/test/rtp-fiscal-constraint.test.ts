/**
 * The fiscal-constraint check must refuse to compute through a hole.
 *
 * This is the number a funder verifies and a board votes on. The failure mode
 * that matters is not an arithmetic slip — it is a plan with missing data
 * summing to a total that LOOKS complete and reporting itself affordable. Most
 * of these tests are about that: what the check says when it does not know.
 */
import { describe, expect, it } from "vitest";
import {
  buildRtpFiscalConstraint,
  describeRtpFiscalConstraint,
  rtpFiscalVerdictLabel,
  rtpFiscalVerdictTone,
  escalateToYearOfExpenditure,
  RTP_FINANCIAL_ELEMENT_UNPUBLISHED,
  rtpFinancialElementIsUnpublished,
  rtpPeriodCells,
  type RtpFinancialLineInput,
  type RtpHorizonBandInput,
  type RtpProgrammedProjectInput,
} from "@/lib/rtp/fiscal-constraint";

const BAND: RtpHorizonBandInput = {
  id: "band-1",
  label: "First ten years",
  startYear: 2026,
  endYear: 2035,
  escalationTargetYear: 2030,
  costEstimateBasis: "itemized",
  sortOrder: 0,
};

function revenue(amount: number | string | null, overrides: Partial<RtpFinancialLineInput> = {}): RtpFinancialLineInput {
  return {
    id: `rev-${Math.abs(Number(amount) || 0)}-${overrides.id ?? ""}`,
    horizonBandId: BAND.id,
    entryKind: "revenue",
    sourceName: "Programme revenue",
    amount,
    amountBasisYear: 2026,
    ...overrides,
  };
}

/** A recorded zero unless a test says otherwise: a plan with no operations line at all has no answer. */
function operations(amount: number | string | null = 0, overrides: Partial<RtpFinancialLineInput> = {}): RtpFinancialLineInput {
  return revenue(amount, { id: "om", entryKind: "operations_maintenance", sourceName: "Upkeep", ...overrides });
}

function project(
  cost: number | string | null,
  overrides: Partial<RtpProgrammedProjectInput> = {}
): RtpProgrammedProjectInput {
  return {
    linkId: `link-${overrides.projectId ?? cost}`,
    projectId: `project-${overrides.projectId ?? cost}`,
    projectName: "Corridor upgrade",
    portfolioRole: "constrained",
    horizonBandId: BAND.id,
    estimatedCost: cost,
    costBasisYear: 2026,
    ...overrides,
  };
}

const BASE = {
  cycleFinancialBasisYear: 2026,
  annualInflationRate: null,
  bands: [BAND],
};

describe("a plan that can be paid for", () => {
  it("is fiscally constrained when revenue covers the whole programme", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000), operations()],
      projects: [project(40_000_000, { projectId: "a" }), project(30_000_000, { projectId: "b" })],
    });

    expect(summary.verdict).toBe("constrained");
    expect(summary.capitalCost).toBe(70_000_000);
    expect(summary.revenue).toBe(100_000_000);
    expect(summary.balance).toBe(30_000_000);
    expect(summary.blockers).toEqual([]);
  });

  it("is over-committed when the programme costs more than the revenue", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(50_000_000)],
      projects: [project(80_000_000, { projectId: "a" })],
    });

    expect(summary.verdict).toBe("over_committed");
    expect(summary.balance).toBe(-30_000_000);
  });
});

describe("operations and maintenance is part of what the plan must pay for", () => {
  /**
   * 23 CFR 450.324(f)(11)(i). The approved spec for this feature summed only
   * project capital, which would have declared this exact plan affordable —
   * the defect this test exists to prevent.
   */
  it("turns an otherwise-affordable plan over-committed once O&M is counted", () => {
    const withoutOm = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000), operations(0)],
      projects: [project(90_000_000, { projectId: "a" })],
    });
    expect(withoutOm.verdict).toBe("constrained");
    expect(describeRtpFiscalConstraint(withoutOm)).toContain("The constrained program totals $90,000,000 for projects plus operations and maintenance");

    const withOm = buildRtpFiscalConstraint({
      ...BASE,
      lines: [
        revenue(100_000_000),
        {
          id: "om-1",
          horizonBandId: BAND.id,
          entryKind: "operations_maintenance",
          sourceName: "Operate and maintain the system",
          amount: 40_000_000,
          amountBasisYear: 2026,
        },
      ],
      projects: [project(90_000_000, { projectId: "a" })],
    });

    expect(withOm.verdict).toBe("over_committed");
    expect(describeRtpFiscalConstraint(withOm)).toContain("projects plus operations and maintenance");
    expect(withOm.operationsMaintenanceCost).toBe(40_000_000);
    expect(withOm.totalCost).toBe(130_000_000);
    expect(withOm.balance).toBe(-30_000_000);

    // The PER-BAND totals must include O&M too. Asserted separately because
    // the summary re-sums the bands' individually-reported cost fields, so a
    // band whose own totalCost omitted O&M still produced a correct summary —
    // found by mutation, which passed all eighteen tests until these four
    // lines existed.
    expect(withOm.bands[0].operationsMaintenanceCost).toBe(40_000_000);
    expect(withOm.bands[0].totalCost).toBe(130_000_000);
    expect(withOm.bands[0].balance).toBe(-30_000_000);
    expect(withOm.bands[0].verdict).toBe("over_committed");
  });

  it("gives no good verdict while a period has no operations cost, and names what is missing", () => {
    const later = { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045, sortOrder: 1 };
    const plan = (lines: RtpFinancialLineInput[]) => buildRtpFiscalConstraint({
      ...BASE, bands: [BAND, later], lines: [revenue(100), revenue(100, { horizonBandId: "late" }), ...lines], projects: [project(90)],
    });

    // An amount that cannot be read is not a recorded zero either.
    for (const none of [plan([]), plan([operations(null)])]) {
      expect([none.verdict, ...none.bands.map((band) => band.verdict)]).toEqual(["not_determined", "not_determined", "not_determined"]);
      expect(rtpFiscalVerdictLabel(none)).toBe("Not determined");
      expect(rtpPeriodCells(none.bands[0])).toEqual(["$100", "$90", "Not recorded", "$0", "Incomplete", "Unknown", "Not determined"]);
      expect(describeRtpFiscalConstraint(none)).toBe(
        "Recorded costs and revenue could not be compared yet. No operations and maintenance costs are recorded, so the total cost is incomplete. Record them for each period, and enter 0 for a period with none."
      );
      expect(describeRtpFiscalConstraint(none, { audience: "public" })).toBe(
        "Recorded costs and revenue could not be compared yet. The agency has not published operations and maintenance costs, so the total cost is incomplete."
      );
    }

    const some = plan([operations(5)]);
    expect([some.verdict, ...some.bands.map((band) => band.verdict)]).toEqual(["not_determined", "constrained", "not_determined"]);
    expect(describeRtpFiscalConstraint(some)).toContain("Later has no operations and maintenance costs recorded, so the total cost is incomplete.");
    expect(some.bands[1].blockers[0].detail).toBe("No operations and maintenance costs are recorded for this period.");

    // A recorded zero is an amount, whatever year it is priced in.
    const zeros = plan([operations(0, { amountBasisYear: 2020 }), operations(0, { horizonBandId: "late" })]);
    expect(zeros.verdict).toBe("constrained");
    expect(rtpPeriodCells(zeros.bands[0])).toEqual(["$100", "$90", "$0", "$0", "$90", "$10", "Costs covered"]);
  });

  it("still says costs exceed revenue when only the operations cost is missing", () => {
    const short = buildRtpFiscalConstraint({ ...BASE, lines: [revenue(100)], projects: [project(150)] });
    expect([short.verdict, short.bands[0].verdict]).toEqual(["over_committed", "over_committed"]);
    expect(rtpPeriodCells(short.bands[0])).toEqual(["$100", "$150", "Not recorded", "$0", "At least $150", "Short by at least $50", "Costs exceed revenue"]);
    // A recorded zero makes both amounts exact.
    const exact = buildRtpFiscalConstraint({ ...BASE, lines: [revenue(100), operations()], projects: [project(150)] });
    expect(rtpPeriodCells(exact.bands[0])).toEqual(["$100", "$150", "$0", "$0", "$150", "-$50", "Costs exceed revenue"]);
    const words = describeRtpFiscalConstraint(short, { audience: "public" });
    expect(words).toContain("totals $150 for projects against $100 of recorded revenue");
    expect(words).toContain("The total shortfall is at least $50. The agency has not published operations and maintenance costs");
    expect(words).toContain("First ten years falls short by at least $50.");

    // Another period with revenue and no operations cost is not said to have no revenue.
    const later = buildRtpFiscalConstraint({
      ...BASE, bands: [BAND, { ...BAND, id: "late", label: "Later" }],
      lines: [revenue(100), revenue(10, { horizonBandId: "late" }), operations()], projects: [project(150)],
    });
    expect(later.verdict).toBe("over_committed");
    expect(describeRtpFiscalConstraint(later)).toContain("Later has no operations and maintenance costs recorded");
    expect(describeRtpFiscalConstraint(later)).not.toContain("no recorded revenue");

    // Missing revenue can erase a shortfall even when costs are incomplete.
    const noRevenue = buildRtpFiscalConstraint({
      ...BASE, bands: [BAND, { ...BAND, id: "mid", label: "Middle" }, { ...BAND, id: "late", label: "Later" }],
      lines: [revenue(100), revenue(10, { horizonBandId: "mid" })],
      projects: [project(50), project(30, { horizonBandId: "mid" }), project(500, { horizonBandId: "late" })],
    });
    for (const audience of ["public", "staff"] as const) {
      const gap = describeRtpFiscalConstraint(noRevenue, { audience });
      expect(noRevenue.verdict).toBe("not_determined");
      expect(gap).toContain("Recorded costs exceed recorded revenue by $470");
      expect(gap).not.toContain("total shortfall");
      expect(gap).toContain("Middle falls short by at least $20.");
      expect(gap).toContain("Later has no recorded revenue, and its costs are incomplete: at least $500. Its balance is undetermined.");
      expect(gap).toContain("It is not the agency's fiscal constraint finding.");
    }

    // A project with no cost leaves the plan undetermined, as before.
    expect(buildRtpFiscalConstraint({ ...BASE, lines: [revenue(100)], projects: [project(150), project(null)] }).verdict).toBe("not_determined");
  });

  it("distinguishes missing revenue from zero and from revenue that covers the costs", () => {
    const later = { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045 };
    const plan = (amount: number | null) => buildRtpFiscalConstraint({
      ...BASE, bands: [BAND, later], projects: [],
      lines: [revenue(100), operations(), operations(200, { horizonBandId: later.id }), revenue(amount, { horizonBandId: later.id })],
    });
    const missing = plan(null);
    expect(rtpFiscalVerdictLabel(missing)).toBe("Not determined");
    expect(missing.blockers.map(({ code }) => code)).toEqual(["no_revenue_recorded"]);
    for (const audience of ["staff", "public"] as const) {
      const words = describeRtpFiscalConstraint(missing, { audience });
      expect(words).toContain("Recorded costs exceed recorded revenue by $100");
      expect(words).toContain("Later has no recorded revenue and $200 in costs.");
      expect(words).not.toMatch(/shortfall|at least/);
    }
    expect(plan(0).verdict).toBe("over_committed");
    expect(describeRtpFiscalConstraint(plan(0))).toContain("The total shortfall is $100.");
    expect(plan(200)).toMatchObject({ verdict: "constrained", balance: 100 });

    const none = buildRtpFiscalConstraint({ ...BASE, lines: [operations(200)], projects: [] });
    expect(none.verdict).toBe("not_determined");
    expect(describeRtpFiscalConstraint(none)).toContain("Recorded costs exceed recorded revenue by $200");
    expect(describeRtpFiscalConstraint(none)).toContain("First ten years has no recorded revenue");
  });

  it("never states $0 in costs for a period whose costs were not all entered, in the sentence or the table", () => {
    const later = { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045 };
    const plan = (projectCost: number, ...lines: ReturnType<typeof revenue>[]) => buildRtpFiscalConstraint({
      ...BASE, bands: [BAND, later], projects: [project(projectCost)], lines: [revenue(50), operations(), ...lines],
    });
    for (const audience of ["staff", "public"] as const) {
      const unestimated = plan(100), words = describeRtpFiscalConstraint(unestimated, { audience });
      expect(words).toContain("Later has no recorded revenue, and its costs are incomplete. Its balance is undetermined.");
      expect(words).not.toContain("$0 ");
      const [recorded, , operationsCost, , total, balance] = rtpPeriodCells(unestimated.bands[1]);
      expect([recorded, operationsCost, total, balance]).toEqual(["Not recorded", "Not recorded", "Incomplete", "Unknown"]);

      // Every cost entered, and every one of them zero.
      const zeros = plan(100, operations(0, { horizonBandId: later.id }));
      expect(describeRtpFiscalConstraint(zeros, { audience })).toContain("Later has no recorded revenue and $0 in costs.");
      expect(rtpPeriodCells(zeros.bands[1])[4]).toBe("$0");

      // Revenue covers the costs that are recorded, so no difference is stated, but the gap still is.
      const covered = plan(10);
      expect(covered.verdict).toBe("not_determined");
      expect(describeRtpFiscalConstraint(covered, { audience })).toContain("the total cost is incomplete.");
      expect(describeRtpFiscalConstraint(covered, { audience })).toContain("Later has no recorded revenue.");
    }
  });

  it("keeps capital, O&M and other costs separately visible so a planner sees which binds", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [
        revenue(100_000_000),
        { id: "om", horizonBandId: BAND.id, entryKind: "operations_maintenance", sourceName: "O&M", amount: 20_000_000, amountBasisYear: 2026 },
        { id: "dbt", horizonBandId: BAND.id, entryKind: "other_cost", sourceName: "Debt service", amount: 5_000_000, amountBasisYear: 2026 },
      ],
      projects: [project(10_000_000, { projectId: "a" })],
    });

    expect(summary.capitalCost).toBe(10_000_000);
    expect(summary.operationsMaintenanceCost).toBe(20_000_000);
    expect(summary.otherCost).toBe(5_000_000);
    expect(describeRtpFiscalConstraint(summary)).toContain("operations and maintenance, and $5,000,000 in other costs");
    expect(summary.totalCost).toBe(35_000_000);
  });
});

describe("the check refuses to compute through missing data", () => {
  it("does NOT report a plan constrained while a constrained project is unpriced", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000)],
      projects: [
        project(40_000_000, { projectId: "a" }),
        project(null, { projectId: "b", projectName: "Unpriced bridge" }),
      ],
    });

    // The arithmetic alone would have said "constrained" — 40M against 100M.
    expect(summary.balance).toBeGreaterThan(0);
    expect(summary.verdict).toBe("not_determined");
    expect(summary.blockers.map((blocker) => blocker.code)).toContain("unpriced_constrained_project");
    // And it names the project, so the planner knows what to go and enter.
    expect(summary.unresolvedProjects).toEqual([
      expect.objectContaining({ projectId: "b", projectName: "Unpriced bridge", reason: "unpriced" }),
    ]);
  });

  it("treats an unparseable or negative cost as unpriced, never as zero", () => {
    for (const bad of ["", "not a number", -5] as Array<string | number>) {
      const summary = buildRtpFiscalConstraint({
        ...BASE,
        lines: [revenue(100_000_000)],
        projects: [project(bad, { projectId: "a" })],
      });
      expect(summary.verdict).toBe("not_determined");
      expect(summary.capitalCost).toBe(0);
      expect(summary.unresolvedProjects[0]?.reason).toBe("unpriced");
    }
  });

  it("does not determine a plan whose constrained project belongs to no period", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000)],
      projects: [project(10_000_000, { projectId: "a", horizonBandId: null })],
    });

    expect(summary.verdict).toBe("not_determined");
    expect(summary.blockers.map((blocker) => blocker.code)).toContain("unbanded_constrained_project");
  });

  it("calls an empty financial element undetermined rather than over-committed", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [],
      projects: [project(10_000_000, { projectId: "a" })],
    });

    // Zero revenue against real cost is not a finding about affordability.
    expect(summary.verdict).toBe("not_determined");
    expect(summary.blockers.map((blocker) => blocker.code)).toContain("no_revenue_recorded");
  });

  it("refuses to add different base years together with no inflation rate", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000, { amountBasisYear: 2026 })],
      projects: [project(10_000_000, { projectId: "a", costBasisYear: 2040 })],
    });

    expect(summary.verdict).toBe("not_determined");
    expect(summary.blockers.map((blocker) => blocker.code)).toContain("irreconcilable_base_years");
  });

  it("has no bands to compare against when none are declared", () => {
    const summary = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026,
      annualInflationRate: null,
      bands: [],
      lines: [],
      projects: [],
    });

    expect(summary.verdict).toBe("not_determined");
    expect(summary.blockers.map((blocker) => blocker.code)).toContain("no_horizon_bands");
  });
});

describe("a financial element that covers only part of the plan's horizon", () => {
  /**
   * Found by adversarial review AFTER this engine shipped: the input carried no
   * horizon at all, so a plan declaring 2026–2050 whose only period was
   * 2026–2035 reported "fiscally constrained" over ten of twenty-four years —
   * the engine computing through a hole, which is the one thing it exists not
   * to do. Nothing about an agent was involved; it was a live defect.
   */
  it("refuses to determine a plan whose later years belong to no period", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      cycleHorizonStartYear: 2026,
      cycleHorizonEndYear: 2050,
      lines: [revenue(100_000_000)],
      projects: [project(40_000_000, { projectId: "a" })],
    });

    expect(summary.verdict).toBe("not_determined");
    const blocker = summary.blockers.find((item) => item.code === "horizon_not_covered");
    expect(blocker).toBeTruthy();
    // It names the uncovered span so a planner knows what to add.
    expect(blocker?.detail).toContain("2036–2050");
  });

  it("is satisfied when the periods cover the declared horizon end to end", () => {
    const later = { ...BAND, id: "band-2", label: "Later", startYear: 2036, endYear: 2050, sortOrder: 1 };
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      bands: [BAND, later],
      cycleHorizonStartYear: 2026,
      cycleHorizonEndYear: 2050,
      lines: [revenue(100_000_000), revenue(50_000_000, { id: "later", horizonBandId: later.id }), operations(), operations(0, { horizonBandId: later.id })],
      projects: [project(40_000_000, { projectId: "a" })],
    });

    expect(summary.blockers.map((item) => item.code)).not.toContain("horizon_not_covered");
    expect(summary.verdict).toBe("constrained");
  });

  it("finds a gap in the MIDDLE, not only at the end", () => {
    const later = { ...BAND, id: "band-2", label: "Later", startYear: 2041, endYear: 2050, sortOrder: 1 };
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      bands: [BAND, later],
      cycleHorizonStartYear: 2026,
      cycleHorizonEndYear: 2050,
      lines: [revenue(100_000_000)],
      projects: [project(40_000_000, { projectId: "a" })],
    });

    expect(summary.blockers.find((item) => item.code === "horizon_not_covered")?.detail).toContain("2036–2040");
  });

  it("does not invent a horizon to measure against when none is declared", () => {
    // An undeclared horizon is a different gap, surfaced elsewhere. Measuring
    // against a guessed one would be worse than not measuring.
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000)],
      projects: [project(40_000_000, { projectId: "a" })],
    });

    expect(summary.blockers.map((item) => item.code)).not.toContain("horizon_not_covered");
  });

  it("unions overlapping periods rather than double-counting them", () => {
    // Overlap is refused at the database now, but rows written before that
    // constraint may still overlap, and a naive walk could report a covered
    // horizon as uncovered.
    const overlapping = { ...BAND, id: "band-2", label: "Overlaps", startYear: 2030, endYear: 2050, sortOrder: 1 };
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      bands: [BAND, overlapping],
      cycleHorizonStartYear: 2026,
      cycleHorizonEndYear: 2050,
      lines: [revenue(100_000_000)],
      projects: [project(40_000_000, { projectId: "a" })],
    });

    expect(summary.blockers.map((item) => item.code)).not.toContain("horizon_not_covered");
  });
});

describe("only the constrained programme counts as cost", () => {
  it("excludes illustrative and candidate projects from the total", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000), operations()],
      projects: [
        project(50_000_000, { projectId: "a" }),
        project(400_000_000, { projectId: "b", portfolioRole: "illustrative" }),
        project(300_000_000, { projectId: "c", portfolioRole: "candidate" }),
      ],
    });

    // 23 CFR 450.324(f)(11)(vii) and (l): the illustrative list is what the
    // agency would build if more money appeared. Counting it would make every
    // plan look over-committed and punish an agency for documenting ambition.
    expect(summary.capitalCost).toBe(50_000_000);
    expect(summary.verdict).toBe("constrained");
    expect(summary.illustrativeProjectCount).toBe(1);
    expect(summary.constrainedProjectCount).toBe(1);
  });

  it("does not treat an UNPRICED illustrative project as a blocker", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000), operations()],
      projects: [
        project(50_000_000, { projectId: "a" }),
        project(null, { projectId: "b", portfolioRole: "illustrative" }),
      ],
    });

    // An illustrative project is outside the constrained programme, so its
    // missing cost cannot make the constrained total incomplete.
    expect(summary.verdict).toBe("constrained");
    expect(summary.unresolvedProjects).toEqual([]);
  });
});

describe("year-of-expenditure dollars", () => {
  it("escalates to the band's expenditure year when a rate is recorded", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      annualInflationRate: 0.03,
      lines: [revenue(100_000_000)],
      projects: [project(10_000_000, { projectId: "a" })],
    });

    // 2026 dollars spent in 2030: four years at 3%.
    const expected = 10_000_000 * Math.pow(1.03, 4);
    expect(summary.dollarBasis).toBe("year_of_expenditure");
    expect(summary.capitalCost).toBeCloseTo(expected, 0);
    expect(summary.capitalCost).toBeGreaterThan(10_000_000);
  });

  it("reports CONSTANT dollars, and says so, when no rate is recorded", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000), operations()],
      projects: [project(10_000_000, { projectId: "a" })],
    });

    expect(summary.dollarBasis).toBe("constant");
    expect(summary.capitalCost).toBe(10_000_000);
    // The sentence a board reads must not present constant dollars as YOE.
    const sentence = describeRtpFiscalConstraint(summary);
    expect(sentence).toContain("constant 2026 dollars");
    expect(sentence).toContain("not year-of-expenditure");
  });

  it("uses the band midpoint when the agency has not named an expenditure year, and flags the assumption", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      annualInflationRate: 0.03,
      bands: [{ ...BAND, escalationTargetYear: null }],
      lines: [revenue(100_000_000)],
      projects: [project(10_000_000, { projectId: "a" })],
    });

    expect(summary.bands[0].expenditureYear).toBe(2030); // midpoint of 2026–2035
    expect(summary.bands[0].expenditureYearAssumed).toBe(true);
  });

  it("never discounts backwards for an expenditure year before the basis year", () => {
    expect(escalateToYearOfExpenditure(1000, 2030, 2026, 0.03)).toBe(1000);
    expect(escalateToYearOfExpenditure(1000, null, 2030, 0.03)).toBe(1000);
    expect(escalateToYearOfExpenditure(1000, 2026, 2030, null)).toBe(1000);
  });
});

describe("per-period results", () => {
  it("calls out deficits and absent revenue even when the recorded total balances", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      bands: [BAND, { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045 },
        { ...BAND, id: "last", label: "Final", startYear: 2046, endYear: 2050 }],
      lines: [revenue(100), revenue(1, { horizonBandId: "late" }), operations(), operations(0, { horizonBandId: "late" }), operations(0, { horizonBandId: "last" })],
      projects: [project(70), project(12.5, { horizonBandId: "late" }), project(9, { horizonBandId: "last" })],
    });
    expect(summary.balance).toBe(9.5);
    expect(rtpFiscalVerdictTone(summary)).toBe("warning");
    expect(rtpFiscalVerdictLabel(summary)).toBe(
      "Balances in total, but Later falls short, and Final has no recorded revenue"
    );
    for (const audience of ["public", "staff"] as const) {
      const words = describeRtpFiscalConstraint(summary, { audience });
      expect(words).toContain("Later falls short by $11.50");
      expect(words).toContain("Final has no recorded revenue");
      expect(words).toContain("$9 in costs");
      expect(words).toContain("do not show how these gaps are covered");
      expect(words).toContain("It is not the agency's fiscal constraint finding.");
      expect(words).not.toMatch(/must|needs to/);
      expect(words).not.toMatch(/reasonably available|unprogrammed/i);
    }
  });

  it("names every period that falls short in the heading", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      bands: [BAND, { ...BAND, id: "mid", label: "Middle", startYear: 2036, endYear: 2045 },
        { ...BAND, id: "last", label: "Final", startYear: 2046, endYear: 2050 }],
      lines: [revenue(100), revenue(1, { horizonBandId: "mid" }), revenue(1, { horizonBandId: "last" }),
        operations(), operations(0, { horizonBandId: "mid" }), operations(0, { horizonBandId: "last" })],
      projects: [project(10), project(5, { horizonBandId: "mid" }), project(5, { horizonBandId: "last" })],
    });
    expect(rtpFiscalVerdictLabel(summary)).toBe("Balances in total, but Middle and Final fall short");
  });

  it("distinguishes an explicit zero from missing revenue and reconciles escalated cents", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE, annualInflationRate: 0.04,
      lines: [revenue(0), revenue(0.02, { entryKind: "other_cost" })], projects: [project(0.02)],
    });
    expect(summary.bands[0]).toMatchObject({ revenue: 0, totalCost: 0.04, balance: -0.04, verdict: "over_committed" });
  });

  it("prints no sum or balance for a period that mixes base years with no inflation rate", () => {
    const mixed = {
      ...BASE,
      lines: [revenue(100, { amountBasisYear: 2020 }), operations()],
      projects: [project(90, { costBasisYear: 2025 })],
    };
    const [band] = buildRtpFiscalConstraint(mixed).bands;
    expect(band.verdict).toBe("not_determined");
    expect(band.blockers.map((blocker) => blocker.publicDetail).join(" ")).toContain("2020, 2025");
    expect(rtpPeriodCells(band)).toEqual(
      ["Not comparable", "Not comparable", "$0", "$0", "Not comparable", "Unknown", "Not determined"]);

    // An inflation rate reconciles them, and one year in each period needs none.
    expect(buildRtpFiscalConstraint({ ...mixed, annualInflationRate: 0.03 }).bands[0].verdict).not.toBe("not_determined");
    const split = buildRtpFiscalConstraint({
      ...BASE,
      bands: [BAND, { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045 }],
      lines: [revenue(100), revenue(100, { horizonBandId: "late", amountBasisYear: 2025 }), operations(), operations(0, { horizonBandId: "late" })],
      projects: [project(90), project(80, { horizonBandId: "late", costBasisYear: 2025 })],
    });
    expect(split.verdict).toBe("not_determined");
    expect(split.bands.map((period) => rtpPeriodCells(period).slice(-2))).toEqual([["$10", "Costs covered"], ["$20", "Costs covered"]]);
  });

  /*
    With a rate, revenue in 2020 dollars grew to 2030 dollars and a cost with no
    price year did not. $100 against $150 then read "covered by $12.89".
  */
  it("answers nothing when a rate has to convert an amount with no price year, and names the amount", () => {
    const plan = {
      ...BASE,
      cycleFinancialBasisYear: null,
      annualInflationRate: 0.05,
      lines: [revenue(100, { amountBasisYear: 2020 }), operations()],
      projects: [project(150, { projectName: "Main Street", costBasisYear: null })],
    };
    const summary = buildRtpFiscalConstraint(plan);
    expect([summary.verdict, summary.bands[0].verdict]).toEqual(["not_determined", "not_determined"]);
    expect(summary.blockers.map((blocker) => blocker.code)).toEqual(["missing_price_year"]);
    expect(describeRtpFiscalConstraint(summary)).toContain(
      "Main Street has no price year, so it cannot be converted to year-of-expenditure dollars. Record the price year for each amount."
    );
    expect(describeRtpFiscalConstraint(summary, { audience: "public" })).toContain("1 amount has no price year");
    expect(describeRtpFiscalConstraint(summary)).not.toContain("$");
    expect(rtpPeriodCells(summary.bands[0])).toEqual(
      ["Not comparable", "Not comparable", "$0", "$0", "Not comparable", "Unknown", "Not determined"]);

    // One source recorded in each period is named once, and each amount is counted.
    const repeated = buildRtpFiscalConstraint({
      ...plan, bands: [BAND, { ...BAND, id: "late", label: "Later" }], projects: [],
      lines: [revenue(100, { amountBasisYear: null }), revenue(1, { horizonBandId: "late", amountBasisYear: null }), operations(), operations(0, { horizonBandId: "late" })],
    });
    expect(describeRtpFiscalConstraint(repeated)).toContain("yet. Programme revenue has no price year, so it cannot");
    expect(describeRtpFiscalConstraint(repeated, { audience: "public" })).toContain("2 amounts have no price year, so they cannot");

    // Revenue with no price year is the same gap, and the other period keeps its answer.
    const revenueSide = buildRtpFiscalConstraint({
      ...plan,
      bands: [BAND, { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045 }],
      lines: [revenue(100, { amountBasisYear: null }), revenue(1, { horizonBandId: "late" })],
      projects: [project(90), project(5, { horizonBandId: "late" })],
    });
    expect(revenueSide.bands.map((band) => band.verdict)).toEqual(["not_determined", "over_committed"]);
    expect(describeRtpFiscalConstraint(revenueSide)).toContain("Programme revenue has no price year");
    expect(describeRtpFiscalConstraint(revenueSide)).toContain("Later falls short by");

    // A year on the amount or on the plan, a zero amount and a zero rate each need nothing more.
    for (const answered of [
      { ...plan, projects: [project(150, { costBasisYear: 2024 })] },
      { ...plan, cycleFinancialBasisYear: 2024 },
      { ...plan, projects: [project(0, { costBasisYear: null })] },
      { ...plan, annualInflationRate: 0 },
    ]) {
      expect(buildRtpFiscalConstraint(answered).verdict).not.toBe("not_determined");
    }
  });

  /*
    A plan base year later than the first period's spending year kept $1,000 of
    2030 dollars at $1,000 in 2026, called it year-of-expenditure dollars and
    counted it in the balance.
  */
  it("leaves out an amount priced after its period spends it, names it, and keeps the other amounts", () => {
    const plan = {
      ...BASE, annualInflationRate: 0.03,
      bands: [{ ...BAND, escalationTargetYear: 2026 }, { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045, escalationTargetYear: 2036 }],
      lines: [revenue(5000), revenue(5000, { horizonBandId: "late" }), operations(), operations(0, { horizonBandId: "late" })],
      projects: [
        project(400),
        project(1000, { projectName: "Main Street", costBasisYear: 2030 }),
        // The same price year before its own period's spending year is compared as always.
        project(100, { projectId: "ok", horizonBandId: "late", costBasisYear: 2030 }),
        project(70, { projectName: "Ideas only", costBasisYear: 2030, portfolioRole: "illustrative" }),
      ],
    };
    const summary = buildRtpFiscalConstraint(plan);
    expect(summary.blockers.map((blocker) => blocker.code)).toEqual(["price_year_after_spending"]);
    expect([summary.verdict, ...summary.bands.map((band) => band.verdict)]).toEqual(["not_determined", "not_determined", "constrained"]);
    expect(summary.bands.map((band) => band.capitalCost)).toEqual([400, 119.41]);
    expect(rtpPeriodCells(summary.bands[0])).toEqual(["$5,000", "Not comparable", "$0", "$0", "Not comparable", "Unknown", "Not determined"]);
    for (const audience of ["public", "staff"] as const) {
      const words = describeRtpFiscalConstraint(summary, { audience });
      expect(words).toContain("Main Street (2030 dollars, spent in 2026) is priced in dollars of a later year than the year the money is spent, so it is not counted.");
      expect(words).not.toMatch(/\$|year-of-expenditure/);
    }
    const [reason] = summary.bands[0].blockers;
    expect(reason.detail).toBe("Main Street (2030 dollars) is priced in dollars of a later year than this period's spending year, 2026, so it is not counted.");
    expect(reason.publicDetail).toBe(reason.detail);
    expect(summary.unresolvedProjects).toEqual([expect.objectContaining({
      projectName: "Main Street", reason: "priced_after_spending", detail: "not counted, because it is priced in 2030 dollars and spent in 2026",
    })]);

    // Revenue the same, under a public name, and a period with nothing else in the column never prints $0.
    const revenueSide = buildRtpFiscalConstraint({ ...plan, projects: [], lines: [revenue(5000, { amountBasisYear: 2031 }), ...plan.lines.slice(1)] });
    expect(rtpPeriodCells(revenueSide.bands[0])).toEqual(["Not comparable", "$0", "$0", "$0", "$0", "Unknown", "Not determined"]);
    expect(describeRtpFiscalConstraint(revenueSide)).toContain("Programme revenue (2031 dollars, spent in 2026) is priced");
    expect(describeRtpFiscalConstraint(revenueSide, { audience: "public" })).toContain("yet. Revenue (2031 dollars, spent in 2026) is priced");

    // The plan's own base year counts when an amount names none.
    expect(buildRtpFiscalConstraint({ ...plan, cycleFinancialBasisYear: 2030, projects: [project(1, { costBasisYear: null })] }).verdict).toBe("not_determined");

    // The spending year itself, a zero amount, a zero rate and constant dollars each need nothing more.
    for (const answered of [
      { ...plan, projects: [project(1000, { costBasisYear: 2026 })] },
      { ...plan, projects: [project(0, { costBasisYear: 2030 })] },
      { ...plan, annualInflationRate: 0 },
      { ...plan, annualInflationRate: null, lines: plan.lines.map((line) => ({ ...line, amountBasisYear: 2030 })), projects: [project(1000, { costBasisYear: 2030 })] },
    ]) {
      expect(buildRtpFiscalConstraint(answered).verdict).toBe("constrained");
    }
  });

  it("reads a plan with no inflation rate and no price years as it always has", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      cycleFinancialBasisYear: null,
      lines: [revenue(100, { amountBasisYear: null }), operations(0, { amountBasisYear: null })],
      projects: [project(90, { costBasisYear: null })],
    });
    expect(describeRtpFiscalConstraint(summary)).toBe(
      "The constrained program totals $90 for projects plus operations and maintenance against $100 of recorded revenue in constant dollars of an unstated base year (no inflation rate recorded, so these are not year-of-expenditure figures). The overall balance is $10. This compares the amounts recorded in this plan. It is not the agency's fiscal constraint finding."
    );
    expect(rtpPeriodCells(summary.bands[0])).toEqual(["$100", "$90", "$0", "$0", "$90", "$10", "Costs covered"]);
  });

  it("names the price year every amount states, whatever year the plan sets", () => {
    const words = (years: Array<number | null>, cycleFinancialBasisYear: number | null = null) => describeRtpFiscalConstraint(buildRtpFiscalConstraint({
      ...BASE, cycleFinancialBasisYear,
      lines: [revenue(100, { amountBasisYear: years[0] }), operations(5, { amountBasisYear: years[1] })],
      projects: [project(80, { costBasisYear: years[2] })],
    }));
    expect(words([2030, 2030, 2030])).toContain("in constant 2030 dollars");
    expect(words([2030, 2030, 2030], 2026)).toContain("in constant 2030 dollars");
    expect(words([2030, 2030, null])).toContain("in constant dollars of an unstated base year");
    expect(words([null, null, null], 2026)).toContain("in constant 2026 dollars");
  });

  it("uses the plan's base year for an amount that names none", () => {
    const [band] = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100, { amountBasisYear: null })],
      projects: [project(90, { costBasisYear: 2025 })],
    }).bands;
    expect(band.verdict).toBe("not_determined");
  });

  it("reports each band separately so a planner sees which period is short", () => {
    const later: RtpHorizonBandInput = {
      id: "band-2",
      label: "2036–2050",
      startYear: 2036,
      endYear: 2050,
      escalationTargetYear: 2043,
      costEstimateBasis: "banded",
      sortOrder: 1,
    };

    const summary = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026,
      annualInflationRate: null,
      bands: [BAND, later],
      lines: [revenue(100_000_000), revenue(20_000_000, { id: "later", horizonBandId: later.id }), operations(), operations(0, { horizonBandId: later.id })],
      projects: [
        project(50_000_000, { projectId: "a" }),
        project(80_000_000, { projectId: "b", horizonBandId: later.id }),
      ],
    });

    expect(summary.bands.map((band) => band.verdict)).toEqual(["constrained", "over_committed"]);
    expect(summary.bands[1].balance).toBe(-60_000_000);
    // The plan as a whole is over-committed even though its first period is not.
    expect(summary.verdict).toBe("over_committed");
  });
});

describe("the sentence a board reads", () => {
  it("states what is missing rather than a number, when nothing was determined", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(100_000_000)],
      projects: [project(null, { projectId: "a" })],
    });

    const sentence = describeRtpFiscalConstraint(summary);
    expect(sentence).toContain("could not be compared yet");
    expect(sentence).toContain("no cost recorded");
    // It must not quote a total it does not stand behind.
    expect(sentence).not.toContain("$");
  });

  it("still names a period known to run short, but not one that adds mixed base years", () => {
    const short = {
      ...BASE,
      bands: [BAND, { ...BAND, id: "late", label: "Later", startYear: 2036, endYear: 2045 }],
      lines: [revenue(100), revenue(1, { horizonBandId: "late" }), operations(), operations(0, { horizonBandId: "late" })],
      projects: [project(null), project(12.5, { horizonBandId: "late" })],
    };
    for (const audience of ["public", "staff"] as const) {
      const words = describeRtpFiscalConstraint(buildRtpFiscalConstraint(short), { audience });
      expect(words).toContain("Later falls short by $11.50. Amounts are in constant 2026 dollars");
      const mixed = { ...short, lines: [revenue(100), revenue(1, { horizonBandId: "late", amountBasisYear: 2020 })] };
      expect(describeRtpFiscalConstraint(buildRtpFiscalConstraint(mixed), { audience })).not.toContain("falls short");
    }
  });
});

/**
 * A RESIDENT IS NEVER HANDED THE PLANNER'S INSTRUCTIONS.
 *
 * The published plan printed the engine's planner sentences to the public:
 * "Add the periods this plan programmes money across" and "Zero revenue is an
 * empty financial element, not an over-committed plan." Each blocker now also
 * carries the fact in words for a resident, and the public sentence uses them.
 */
describe("the public wording of what is missing", () => {
  const INSTRUCTION = /\b(Add|Record|Restate|Set|Assign|Enter)\b|restate the amounts|Zero revenue|horizon band/;
  const BRITISH = /programmes?\b|colour|recognis/i;

  // One plan per blocker the engine can raise, so each public sentence is read.
  const plans = {
    "no periods and no revenue": buildRtpFiscalConstraint({ ...BASE, bands: [], lines: [], projects: [] }),
    "no revenue": buildRtpFiscalConstraint({ ...BASE, lines: [], projects: [project(100)] }),
    "an unpriced project": buildRtpFiscalConstraint({ ...BASE, lines: [revenue(500)], projects: [project(null)] }),
    "a project with no period": buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(500)],
      projects: [project(100, { horizonBandId: null })],
    }),
    "amounts in different base years": buildRtpFiscalConstraint({
      ...BASE,
      lines: [revenue(500, { amountBasisYear: 2020 })],
      projects: [project(100, { costBasisYear: 2026 })],
    }),
    "an amount with no price year": buildRtpFiscalConstraint({
      ...BASE,
      cycleFinancialBasisYear: null,
      annualInflationRate: 0.03,
      lines: [revenue(500)],
      projects: [project(100, { costBasisYear: null })],
    }),
    "an amount priced after it is spent": buildRtpFiscalConstraint({
      ...BASE,
      annualInflationRate: 0.03,
      lines: [revenue(500)],
      projects: [project(100, { costBasisYear: 2040 })],
    }),
    "a horizon its periods do not cover": buildRtpFiscalConstraint({
      ...BASE,
      cycleHorizonStartYear: 2026,
      cycleHorizonEndYear: 2050,
      lines: [revenue(500)],
      projects: [project(100)],
    }),
  };

  it.each(Object.entries(plans))("states %s as a fact, with no instruction and in American spelling", (_name, summary) => {
    const blockers = [...summary.blockers, ...summary.bands.flatMap((band) => band.blockers)];
    expect(blockers.length).toBeGreaterThan(0);
    for (const blocker of blockers) {
      expect(blocker.publicDetail.trim().length).toBeGreaterThan(20);
      expect(blocker.publicDetail).not.toMatch(INSTRUCTION);
      expect(blocker.publicDetail).not.toMatch(BRITISH);
    }
    const sentence = describeRtpFiscalConstraint(summary, { audience: "public" });
    expect(sentence).not.toMatch(INSTRUCTION);
    expect(sentence).not.toMatch(BRITISH);
  });

  it("covers every reason the engine can give", () => {
    const seen = new Set(Object.values(plans).flatMap((summary) => summary.blockers.map((blocker) => blocker.code)));
    expect([...seen].sort()).toEqual([
      "horizon_not_covered",
      "irreconcilable_base_years",
      "missing_price_year",
      "no_horizon_bands",
      "no_operations_cost_recorded",
      "no_revenue_recorded",
      "price_year_after_spending",
      "unbanded_constrained_project",
      "unpriced_constrained_project",
    ]);
  });

  it("says one plain line when nothing has been entered, and keeps the planner's instruction for staff", () => {
    const empty = plans["no periods and no revenue"];
    expect(rtpFinancialElementIsUnpublished(empty)).toBe(true);
    expect(describeRtpFiscalConstraint(empty, { audience: "public" })).toBe(RTP_FINANCIAL_ELEMENT_UNPUBLISHED);
    // Staff still read what to do about it.
    expect(describeRtpFiscalConstraint(empty)).toMatch(/no planning periods.*Add its periods first/);
  });

  it("does not call a plan with periods or revenue unpublished", () => {
    expect(rtpFinancialElementIsUnpublished(plans["no revenue"])).toBe(false);
    expect(rtpFinancialElementIsUnpublished(plans["an unpriced project"])).toBe(false);
    expect(describeRtpFiscalConstraint(plans["no revenue"], { audience: "public" })).toMatch(
      /has not published expected revenue for this plan yet/
    );
  });

  /*
    The one line used to show for any plan with no periods, because revenue
    needs a period and so "no periods" always brought "no revenue" with it. A
    plan with no periods and priced projects then said "has not published
    costs" above a project list with dollar costs in it.
  */
  it.each([
    ["a constrained and an illustrative project", [project(12_000_000, { projectId: "a", horizonBandId: null }), project(5_000_000, { projectId: "b", horizonBandId: null, portfolioRole: "illustrative" })]],
    ["only a candidate project", [project(5_000_000, { horizonBandId: null, portfolioRole: "candidate" })]],
    ["a project with no cost", [project(null, { horizonBandId: null })]],
  ])("does not say no costs are published when a plan with no periods has %s", (_name, projects) => {
    const summary = buildRtpFiscalConstraint({ ...BASE, bands: [], lines: [], projects });

    expect(summary.blockers.map((blocker) => blocker.code)).toEqual(
      expect.arrayContaining(["no_horizon_bands", "no_revenue_recorded"])
    );
    expect(rtpFinancialElementIsUnpublished(summary)).toBe(false);
    const sentence = describeRtpFiscalConstraint(summary, { audience: "public" });
    expect(sentence).not.toContain(RTP_FINANCIAL_ELEMENT_UNPUBLISHED);
    expect(sentence).toContain("The agency has not published the periods this plan's money is planned across");
    expect(sentence).not.toMatch(INSTRUCTION);
  });

  it("says a project with no period is not counted, in the public sentence", () => {
    const summary = buildRtpFiscalConstraint({
      ...BASE,
      bands: [],
      lines: [],
      projects: [project(12_000_000, { horizonBandId: null })],
    });

    expect(summary.linkedProjectCount).toBe(1);
    expect(describeRtpFiscalConstraint(summary, { audience: "public" })).toContain(
      "1 project in the constrained program is not assigned to a funding period, so its cost is not counted."
    );
  });

  it("says the same numbers to the public as to staff when the verdict is known", () => {
    const known = buildRtpFiscalConstraint({ ...BASE, lines: [revenue(500), operations()], projects: [project(100)] });
    expect(known.verdict).toBe("constrained");
    expect(describeRtpFiscalConstraint(known, { audience: "public" })).toBe(describeRtpFiscalConstraint(known));
    expect(describeRtpFiscalConstraint(known)).not.toMatch(BRITISH);
  });
});
