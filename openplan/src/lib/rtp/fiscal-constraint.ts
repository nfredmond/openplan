/**
 * Compare recorded RTP costs and revenue. The agency assesses funding
 * availability and financing under 23 CFR 450.324(f)(11). A positive
 * aggregate balance alone does not establish fiscal constraint.
 *
 * SEVEN THINGS THAT BLOCK A DETERMINATION, each a real failure mode:
 *
 *   1. A constrained project with no cost. NULL means unpriced, never zero.
 *   2. A constrained project in no horizon band — its cost belongs to no
 *      period, so no period's balance can include it.
 *   3. No revenue recorded, or missing revenue that could erase a shortfall.
 *      A recorded zero is different from no entry.
 *   4. Amounts in different base years with no inflation rate to reconcile
 *      them. Adding 2026 dollars to 2040 dollars produces a number that means
 *      nothing.
 *   5. An inflation rate, and an amount with no price year to apply it from.
 *   6. A period with no operations and maintenance cost. A missing cost cannot
 *      make a plan affordable, so recorded costs above revenue still say so.
 *   7. An inflation rate, and an amount priced in a later year than its period
 *      spends it. Nothing is discounted, so it is not in spending-year dollars
 *      and is left out of every total.
 *
 * ONLY `constrained` PROJECTS COUNT AS COST. 23 CFR 450.324(f)(11)(vii) and
 * paragraph (l) put illustrative projects explicitly outside the constrained
 * program — they are what the agency would build if more money appeared — and
 * a `candidate` is not yet in the plan at all. Counting either against revenue
 * would make every plan look over-committed and would punish an agency for
 * documenting its ambitions, which is the opposite of what the illustrative
 * list is for.
 */
import { decimalUnitsAtScale, moneyFromCents, parseExactDecimal, parseOptionalAmount } from "@/lib/money/optional-amount";
import { formatMoney } from "@/lib/money/format";
import { counted, joinList } from "@/lib/text/words";

export type RtpFiscalEntryKind = "revenue" | "operations_maintenance" | "other_cost";

/** Matches `project_rtp_cycle_links.portfolio_role`. */
export const RTP_CONSTRAINED_PORTFOLIO_ROLE = "constrained";

export interface RtpHorizonBandInput {
  id: string;
  label: string;
  startYear: number;
  endYear: number;
  /** Null means the midpoint is used AND the assumption is disclosed. */
  escalationTargetYear: number | null;
  costEstimateBasis: "itemized" | "banded";
  sortOrder: number;
}

export interface RtpFinancialLineInput {
  id: string;
  horizonBandId: string;
  entryKind: RtpFiscalEntryKind;
  sourceName: string;
  amount: number | string | null;
  amountBasisYear: number | null;
}

export interface RtpProgrammedProjectInput {
  linkId: string;
  projectId: string;
  projectName: string | null;
  portfolioRole: string | null;
  horizonBandId: string | null;
  estimatedCost: number | string | null;
  costBasisYear: number | null;
}

export interface RtpFiscalConstraintInput {
  /**
   * The plan's own declared horizon. Without these the check cannot tell that a
   * financial element covers ten years of a twenty-four-year plan — it would
   * report the ten covered years as the whole answer.
   */
  cycleHorizonStartYear?: number | null;
  cycleHorizonEndYear?: number | null;
  cycleFinancialBasisYear: number | null;
  annualInflationRate: number | string | null;
  bands: readonly RtpHorizonBandInput[];
  lines: readonly RtpFinancialLineInput[];
  projects: readonly RtpProgrammedProjectInput[];
}

export type RtpFiscalVerdict = "constrained" | "over_committed" | "not_determined";

/** Machine-readable reasons a determination could not be made. */
export type RtpFiscalBlockerCode =
  | "unpriced_constrained_project"
  | "unbanded_constrained_project"
  | "no_revenue_recorded"
  | "no_operations_cost_recorded"
  | "irreconcilable_base_years"
  | "missing_price_year"
  | "price_year_after_spending"
  | "no_horizon_bands"
  | "horizon_not_covered";

export interface RtpFiscalBlocker {
  code: RtpFiscalBlockerCode;
  /** A sentence a planner reads, naming what to do about it. */
  detail: string;
  /**
   * The same fact for a resident reading the published plan: what is missing,
   * with no instruction. A resident cannot add a period or record a rate, and
   * the public plan page used to print the planner's sentence to them. Required,
   * so a new blocker cannot reach the public page without public words.
   */
  publicDetail: string;
}

export type RtpFiscalAmountColumn = "revenue" | "capitalCost" | "operationsMaintenanceCost" | "otherCost";

export interface RtpFiscalBandResult {
  bandId: string;
  label: string;
  startYear: number;
  endYear: number;
  costEstimateBasis: "itemized" | "banded";
  /** The year this band's money is treated as spent. */
  expenditureYear: number;
  /** True when `expenditureYear` came from the midpoint rather than the agency. */
  expenditureYearAssumed: boolean;
  revenue: number;
  capitalCost: number;
  operationsMaintenanceCost: number;
  otherCost: number;
  totalCost: number;
  /** revenue − totalCost. Negative means this period is over-committed. */
  balance: number;
  verdict: RtpFiscalVerdict;
  constrainedProjectCount: number;
  unpricedProjectCount: number;
  /** Columns missing an amount priced after this period spends it, so what they hold is not the whole. */
  notComparable: RtpFiscalAmountColumn[];
  blockers: RtpFiscalBlocker[];
}

export interface RtpFiscalUnresolvedProject {
  linkId: string;
  projectId: string;
  projectName: string | null;
  reason: "unpriced" | "unbanded" | "priced_after_spending";
  /** Why the project is not counted, to follow its name. */
  detail: string;
}

export interface RtpFiscalConstraintSummary {
  /**
   * Whether the figures below are year-of-expenditure dollars — which
   * 23 CFR 450.324(f)(11)(iv) requires — or constant dollars, which they fall
   * back to when the agency has recorded no inflation rate. Every surface must
   * render this; presenting constant dollars as YOE is the misstatement this
   * field exists to prevent.
   */
  dollarBasis: "year_of_expenditure" | "constant";
  basisYear: number | null;
  /** The year every amount is priced in, or the plan's own when they do not all state one. */
  priceYear: number | null;
  inflationRate: number | null;
  bands: RtpFiscalBandResult[];
  revenue: number;
  capitalCost: number;
  operationsMaintenanceCost: number;
  otherCost: number;
  totalCost: number;
  balance: number;
  verdict: RtpFiscalVerdict;
  blockers: RtpFiscalBlocker[];
  constrainedProjectCount: number;
  illustrativeProjectCount: number;
  /** Every project linked to the plan, in any role. */
  linkedProjectCount: number;
  /** Constrained projects that could not be counted, and why. */
  unresolvedProjects: RtpFiscalUnresolvedProject[];
}

function parseRate(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return null;
  return parsed;
}

/**
 * Years of the declared horizon that no band accounts for.
 *
 * Returns [] when the plan has not declared a horizon — an undeclared horizon is
 * a different gap, already surfaced by the cycle readiness summary, and
 * inventing one here to measure against would be worse than not measuring.
 *
 * Bands are unioned rather than assumed disjoint: overlapping bands are refused
 * at the database now, but rows written before that constraint existed may
 * still overlap, and a coverage check that double-counted them could report a
 * covered horizon as uncovered.
 */
export function uncoveredHorizonSpans(
  bands: readonly RtpHorizonBandInput[],
  horizonStartYear: number | null | undefined,
  horizonEndYear: number | null | undefined
): Array<{ startYear: number; endYear: number }> {
  if (
    horizonStartYear === null ||
    horizonStartYear === undefined ||
    horizonEndYear === null ||
    horizonEndYear === undefined ||
    horizonEndYear < horizonStartYear
  ) {
    return [];
  }

  const sorted = [...bands]
    .map((band) => ({ start: band.startYear, end: band.endYear }))
    .sort((a, b) => a.start - b.start);

  const gaps: Array<{ startYear: number; endYear: number }> = [];
  let cursor = horizonStartYear;

  for (const band of sorted) {
    if (band.end < cursor) continue; // wholly before the uncovered remainder
    if (band.start > cursor) {
      gaps.push({ startYear: cursor, endYear: Math.min(band.start - 1, horizonEndYear) });
    }
    cursor = Math.max(cursor, band.end + 1);
    if (cursor > horizonEndYear) break;
  }

  if (cursor <= horizonEndYear) {
    gaps.push({ startYear: cursor, endYear: horizonEndYear });
  }

  return gaps.filter((gap) => gap.startYear <= gap.endYear);
}

function midpoint(startYear: number, endYear: number): number {
  return Math.floor((startYear + endYear) / 2);
}

/**
 * Escalate a constant-dollar amount to the year it is expected to be spent.
 *
 * Returns the amount unchanged when there is no rate — the caller has already
 * decided, via `dollarBasis`, that it is reporting constant dollars and will
 * say so.
 */
export function escalateToYearOfExpenditure(
  amount: number,
  basisYear: number | null,
  expenditureYear: number,
  annualInflationRate: number | null
): number {
  if (annualInflationRate === null || basisYear === null) return amount;
  const years = expenditureYear - basisYear;
  if (years <= 0) return amount;
  return amount * Math.pow(1 + annualInflationRate, years);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const missesRevenue = (blocker: RtpFiscalBlocker) => blocker.code === "no_revenue_recorded";
const missesOperationsCost = (blocker: RtpFiscalBlocker) => blocker.code === "no_operations_cost_recorded";

/**
 * Anything missing leaves a plan or period undetermined, which keeps an
 * incomplete plan from reporting itself affordable. The one exception: with only
 * operations costs missing, recorded costs above revenue are already too high.
 */
function fiscalVerdict(blockers: readonly RtpFiscalBlocker[], balance: number): RtpFiscalVerdict {
  if (balance < 0 && blockers.every(missesOperationsCost)) return "over_committed";
  return blockers.length > 0 ? "not_determined" : "constrained";
}

/**
 * The plan columns the check depends on. The horizon is required, so no surface
 * can leave it out and report part of a plan as the whole. The other two are
 * absent only on a database that predates them.
 */
export type RtpFiscalPlan = {
  horizon_start_year: number | null;
  horizon_end_year: number | null;
  financial_basis_year?: number | null;
  annual_inflation_rate?: number | string | null;
};

/** The one call every page, document and draft makes to compare a plan's costs and revenue. */
export function buildRtpPlanFiscalConstraint(
  plan: RtpFiscalPlan,
  { bands, lines }: Pick<RtpFiscalConstraintInput, "bands" | "lines">,
  projects: RtpFiscalConstraintInput["projects"]
): RtpFiscalConstraintSummary {
  return buildRtpFiscalConstraint({
    cycleHorizonStartYear: plan.horizon_start_year,
    cycleHorizonEndYear: plan.horizon_end_year,
    cycleFinancialBasisYear: plan.financial_basis_year ?? null,
    annualInflationRate: plan.annual_inflation_rate ?? null,
    bands,
    lines,
    projects,
  });
}

/** Where each kind of ledger line is added, and what a resident reads in place of its source. */
const LEDGER_COLUMNS: Record<RtpFiscalEntryKind, { column: RtpFiscalAmountColumn; publicName: string }> = {
  revenue: { column: "revenue", publicName: "Revenue" },
  operations_maintenance: { column: "operationsMaintenanceCost", publicName: "Operations and maintenance cost" },
  other_cost: { column: "otherCost", publicName: "Another cost" },
};

const shortList = (names: string[]) =>
  joinList(names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more`] : names);

type LatePricedAmount = { bandId: string; name: string; publicName: string; priceYear: number; spendingYear: number };

/** Which amounts are priced after they are spent, and that they are left out. */
function latePricedText(items: LatePricedAmount[], years: (item: LatePricedAmount) => string, spent: string) {
  const say = (name: "name" | "publicName") => {
    const names = [...new Set(items.map((item) => `${item[name]} (${years(item)})`))];
    return `${shortList(names)} ${names.length === 1 ? "is" : "are"} priced in dollars of a later year than ${spent}, so ${names.length === 1 ? "it is" : "they are"} not counted.`;
  };
  return { staff: say("name"), public: say("publicName") };
}

/**
 * The heart of it. Pure — no I/O, no clock — so it can be exercised over the
 * awkward cases (unpriced, unbanded, no revenue, mixed base years) directly.
 */
export function buildRtpFiscalConstraint(
  input: RtpFiscalConstraintInput
): RtpFiscalConstraintSummary {
  const rate = parseRate(input.annualInflationRate);
  const cycleBasisYear = input.cycleFinancialBasisYear;
  const dollarBasis: RtpFiscalConstraintSummary["dollarBasis"] =
    rate === null ? "constant" : "year_of_expenditure";

  const bands = [...input.bands].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.startYear - b.startYear || a.label.localeCompare(b.label)
  );
  const bandById = new Map(bands.map((band) => [band.id, band]));

  const constrained = input.projects.filter(
    (project) => project.portfolioRole === RTP_CONSTRAINED_PORTFOLIO_ROLE
  );
  const illustrativeProjectCount = input.projects.filter(
    (project) => project.portfolioRole === "illustrative"
  ).length;

  const unresolvedProjects: RtpFiscalUnresolvedProject[] = [];
  const summaryBlockers: RtpFiscalBlocker[] = [];

  // Base years in play, for the plan and for each period, so mixed constant
  // dollars can be detected in both.
  const observedBasisYears = new Set<number>();
  const undatedNames: string[] = [];
  const latePriced: LatePricedAmount[] = [];
  let anyUndated = false;
  /** The amount in the dollars the plan is compared in, or null when it cannot be stated in them. */
  const comparableAmount = (
    accumulator: Accumulator, band: RtpHorizonBandInput, column: RtpFiscalAmountColumn,
    year: number | null, amount: number, name: string, publicName: string
  ): number | null => {
    // Zero is zero in any year's dollars.
    if (!amount) return amount;
    const effective = year ?? cycleBasisYear;
    if (effective === null || effective === undefined) {
      anyUndated = true;
      // A zero rate converts nothing.
      if (rate) {
        accumulator.undatedCount += 1;
        undatedNames.push(name);
      }
      return amount;
    }
    observedBasisYears.add(effective);
    accumulator.basisYears.add(effective);
    const spendingYear = expenditureYearFor(band);
    if (rate && effective > spendingYear) {
      latePriced.push({ bandId: band.id, name, publicName, priceYear: effective, spendingYear });
      accumulator.notComparable.add(column);
      return null;
    }
    return escalateToYearOfExpenditure(amount, effective, spendingYear, rate);
  };

  type Accumulator = {
    revenue: number;
    revenueRecorded: boolean;
    capitalCost: number;
    operationsMaintenanceCost: number;
    operationsRecorded: boolean;
    otherCost: number;
    constrainedProjectCount: number;
    unpricedProjectCount: number;
    basisYears: Set<number>;
    /** Amounts the inflation rate cannot be applied to, because they have no price year. */
    undatedCount: number;
    notComparable: Set<RtpFiscalAmountColumn>;
  };
  const zero = (): Accumulator => ({
    revenue: 0,
    revenueRecorded: false,
    capitalCost: 0,
    operationsMaintenanceCost: 0,
    operationsRecorded: false,
    otherCost: 0,
    constrainedProjectCount: 0,
    unpricedProjectCount: 0,
    basisYears: new Set(),
    undatedCount: 0,
    notComparable: new Set(),
  });
  const perBand = new Map<string, Accumulator>(bands.map((band) => [band.id, zero()]));

  const expenditureYearFor = (band: RtpHorizonBandInput) =>
    band.escalationTargetYear ?? midpoint(band.startYear, band.endYear);

  // --- the ledger ---------------------------------------------------------
  let anyRevenueRecorded = false;
  for (const line of input.lines) {
    const band = bandById.get(line.horizonBandId);
    if (!band) continue; // a line whose band was removed contributes to nothing
    const accumulator = perBand.get(band.id);
    if (!accumulator) continue;

    const amount = parseOptionalAmount(line.amount);
    if (amount === null) continue; // unparseable is absent, never zero
    const { column, publicName } = LEDGER_COLUMNS[line.entryKind];
    accumulator[column] += comparableAmount(accumulator, band, column, line.amountBasisYear, amount, line.sourceName, publicName) ?? 0;

    if (line.entryKind === "revenue") {
      accumulator.revenueRecorded = true;
      anyRevenueRecorded = true;
    } else if (line.entryKind === "operations_maintenance") {
      accumulator.operationsRecorded = true;
    }
  }

  // --- the constrained program -------------------------------------------
  for (const project of constrained) {
    const band = project.horizonBandId ? bandById.get(project.horizonBandId) : undefined;
    if (!band) {
      unresolvedProjects.push({
        linkId: project.linkId,
        projectId: project.projectId,
        projectName: project.projectName,
        reason: "unbanded",
        detail: "not assigned to a period",
      });
      continue;
    }

    const accumulator = perBand.get(band.id);
    if (!accumulator) continue;
    accumulator.constrainedProjectCount += 1;

    const cost = parseOptionalAmount(project.estimatedCost);
    if (cost === null) {
      accumulator.unpricedProjectCount += 1;
      unresolvedProjects.push({
        linkId: project.linkId,
        projectId: project.projectId,
        projectName: project.projectName,
        reason: "unpriced",
        detail: "no cost recorded",
      });
      continue;
    }

    const name = project.projectName ?? "An unnamed project";
    const counts = comparableAmount(accumulator, band, "capitalCost", project.costBasisYear, cost, name, name);
    if (counts === null) {
      unresolvedProjects.push({
        linkId: project.linkId,
        projectId: project.projectId,
        projectName: project.projectName,
        reason: "priced_after_spending",
        detail: `not counted, because it is priced in ${project.costBasisYear ?? cycleBasisYear} dollars and spent in ${expenditureYearFor(band)}`,
      });
      continue;
    }
    accumulator.capitalCost += counts;
  }

  // --- blockers -----------------------------------------------------------
  if (bands.length === 0) {
    summaryBlockers.push({
      code: "no_horizon_bands",
      detail:
        "This plan has no planning periods, so its costs and revenue cannot be compared. Add its periods first.",
      publicDetail:
        "The agency has not published the periods this plan's money is planned across, so costs and revenue cannot be compared yet.",
    });
  }

  const uncovered = uncoveredHorizonSpans(bands, input.cycleHorizonStartYear, input.cycleHorizonEndYear);
  if (uncovered.length > 0) {
    const spans = uncovered.map((gap) => (gap.startYear === gap.endYear ? `${gap.startYear}` : `${gap.startYear}–${gap.endYear}`));
    summaryBlockers.push({
      code: "horizon_not_covered",
      detail: `This plan's horizon is not fully covered by its periods (${spans.join(", ")} ${uncovered.length === 1 ? "has" : "have"} no period). Costs and revenue in the uncovered years are counted by nothing, so the totals below describe only part of the plan.`,
      publicDetail: `Part of this plan's horizon (${spans.join(", ")}) has no funding period, so the totals below cover only part of the plan.`,
    });
  }

  const unpricedCount = unresolvedProjects.filter((item) => item.reason === "unpriced").length;
  if (unpricedCount > 0) {
    summaryBlockers.push({
      code: "unpriced_constrained_project",
      detail: `${unpricedCount} constrained ${unpricedCount === 1 ? "project has" : "projects have"} no cost recorded, so the constrained total is incomplete and cannot be compared with revenue.`,
      publicDetail: `${unpricedCount} ${unpricedCount === 1 ? "project in the constrained program has" : "projects in the constrained program have"} no published cost, so the total is incomplete and cannot be compared with revenue.`,
    });
  }

  const unbandedCount = unresolvedProjects.filter((item) => item.reason === "unbanded").length;
  if (unbandedCount > 0) {
    summaryBlockers.push({
      code: "unbanded_constrained_project",
      detail: `${unbandedCount} constrained ${unbandedCount === 1 ? "project is" : "projects are"} not assigned to a planning period, so ${unbandedCount === 1 ? "its cost belongs" : "their costs belong"} to no period.`,
      publicDetail: `${unbandedCount} ${unbandedCount === 1 ? "project in the constrained program is" : "projects in the constrained program are"} not assigned to a funding period, so ${unbandedCount === 1 ? "its cost is" : "their costs are"} not counted.`,
    });
  }

  if (!anyRevenueRecorded) {
    summaryBlockers.push({
      code: "no_revenue_recorded",
      detail:
        "No revenue assumptions have been recorded. Record the revenue for each period.",
      publicDetail:
        "The agency has not published expected revenue for this plan yet.",
    });
  }

  const withoutOperations = bands.filter((band) => !perBand.get(band.id)?.operationsRecorded).map((band) => band.label);
  if (withoutOperations.length === bands.length) {
    summaryBlockers.push({
      code: "no_operations_cost_recorded",
      detail:
        "No operations and maintenance costs are recorded, so the total cost is incomplete. Record them for each period, and enter 0 for a period with none.",
      publicDetail: "The agency has not published operations and maintenance costs, so the total cost is incomplete.",
    });
  } else if (withoutOperations.length > 0) {
    const have = `${joinList(withoutOperations)} ${withoutOperations.length === 1 ? "has" : "have"}`;
    summaryBlockers.push({
      code: "no_operations_cost_recorded",
      detail: `${have} no operations and maintenance costs recorded, so the total cost is incomplete. Enter 0 for a period with none.`,
      publicDetail: `${have} no published operations and maintenance costs, so the total cost is incomplete.`,
    });
  }

  // Mixed constant-dollar base years with no rate cannot be added together.
  if (rate === null && observedBasisYears.size > 1) {
    const years = [...observedBasisYears].sort((a, b) => a - b);
    summaryBlockers.push({
      code: "irreconcilable_base_years",
      detail: `Amounts are recorded in ${years.length} different base years (${years.join(", ")}) and no inflation rate is set, so they cannot be added together. Enter an annual inflation rate in the plan details, or restate the amounts in one base year.`,
      publicDetail: `Amounts are recorded in dollars of ${years.length} different years (${years.join(", ")}) with no inflation rate, so they cannot be added together.`,
    });
  }

  if (undatedNames.length > 0) {
    // One source has a line in each period. The period table counts them.
    const names = [...new Set(undatedNames)];
    const consequence = (count: number) =>
      `${count === 1 ? "has" : "have"} no price year, so ${count === 1 ? "it" : "they"} cannot be converted to year-of-expenditure dollars.`;
    summaryBlockers.push({
      code: "missing_price_year",
      detail: `${shortList(names)} ${consequence(names.length)} Record the price year for each amount.`,
      publicDetail: `${counted(undatedNames.length, "amount")} ${consequence(undatedNames.length)}`,
    });
  }

  if (latePriced.length > 0) {
    const says = latePricedText(latePriced, (item) => `${item.priceYear} dollars, spent in ${item.spendingYear}`, "the year the money is spent");
    summaryBlockers.push({
      code: "price_year_after_spending",
      detail: `${says.staff} Restate each amount in dollars of its spending year or earlier, or change the year its period's money is treated as spent.`,
      publicDetail: says.public,
    });
  }

  // --- roll up ------------------------------------------------------------
  const bandResults: RtpFiscalBandResult[] = bands.map((band) => {
    const accumulator = perBand.get(band.id) ?? zero();
    // Sum the same cents shown in each column, including after escalation.
    const totalCost = round2(round2(accumulator.capitalCost) +
      round2(accumulator.operationsMaintenanceCost) + round2(accumulator.otherCost));
    const balance = round2(round2(accumulator.revenue) - totalCost);

    const bandBlockers: RtpFiscalBlocker[] = [];
    if (accumulator.unpricedProjectCount > 0) {
      bandBlockers.push({
        code: "unpriced_constrained_project",
        detail: `${accumulator.unpricedProjectCount} constrained ${accumulator.unpricedProjectCount === 1 ? "project in this period has" : "projects in this period have"} no cost recorded.`,
        publicDetail: `${accumulator.unpricedProjectCount} ${accumulator.unpricedProjectCount === 1 ? "project in this period has" : "projects in this period have"} no published cost.`,
      });
    }
    if (!accumulator.revenueRecorded) {
      bandBlockers.push({
        code: "no_revenue_recorded",
        detail: "No revenue is assigned to this period.",
        publicDetail: "No revenue is assigned to this period.",
      });
    }
    if (!accumulator.operationsRecorded) {
      bandBlockers.push({
        code: "no_operations_cost_recorded",
        detail: "No operations and maintenance costs are recorded for this period.",
        publicDetail: "No operations and maintenance costs are published for this period.",
      });
    }
    if (rate === null && accumulator.basisYears.size > 1) {
      const years = [...accumulator.basisYears].sort((a, b) => a - b).join(", ");
      const detail = `Amounts in dollars of different years (${years}) cannot be added without an inflation rate.`;
      bandBlockers.push({ code: "irreconcilable_base_years", detail, publicDetail: detail });
    }
    if (accumulator.undatedCount > 0) {
      const detail = `${counted(accumulator.undatedCount, "amount")} in this period ${accumulator.undatedCount === 1 ? "has" : "have"} no price year.`;
      bandBlockers.push({ code: "missing_price_year", detail, publicDetail: detail });
    }
    const late = latePriced.filter((item) => item.bandId === band.id);
    if (late.length > 0) {
      const says = latePricedText(late, (item) => `${item.priceYear} dollars`, `this period's spending year, ${expenditureYearFor(band)}`);
      bandBlockers.push({ code: "price_year_after_spending", detail: says.staff, publicDetail: says.public });
    }

    return {
      bandId: band.id,
      label: band.label,
      startYear: band.startYear,
      endYear: band.endYear,
      costEstimateBasis: band.costEstimateBasis,
      expenditureYear: expenditureYearFor(band),
      expenditureYearAssumed: band.escalationTargetYear === null,
      revenue: round2(accumulator.revenue),
      capitalCost: round2(accumulator.capitalCost),
      operationsMaintenanceCost: round2(accumulator.operationsMaintenanceCost),
      otherCost: round2(accumulator.otherCost),
      totalCost: round2(totalCost),
      balance: round2(balance),
      verdict: fiscalVerdict(bandBlockers, balance),
      constrainedProjectCount: accumulator.constrainedProjectCount,
      unpricedProjectCount: accumulator.unpricedProjectCount,
      notComparable: [...accumulator.notComparable],
      blockers: bandBlockers,
    };
  });

  const revenue = bandResults.reduce((sum, band) => sum + band.revenue, 0);
  const capitalCost = bandResults.reduce((sum, band) => sum + band.capitalCost, 0);
  const operationsMaintenanceCost = bandResults.reduce(
    (sum, band) => sum + band.operationsMaintenanceCost,
    0
  );
  const otherCost = bandResults.reduce((sum, band) => sum + band.otherCost, 0);
  const totalCost = capitalCost + operationsMaintenanceCost + otherCost;
  const balance = round2(revenue - totalCost);

  // Missing revenue can erase a deficit. A total already covered by recorded
  // revenue still carries the warning for each period without an estimate.
  if (balance < 0 && anyRevenueRecorded && bandResults.some((band) => band.blockers.some(missesRevenue))) {
    const detail = "The plan balance is undetermined until each period has a revenue estimate.";
    summaryBlockers.push({ code: "no_revenue_recorded", detail, publicDetail: detail });
  }

  return {
    dollarBasis,
    basisYear: cycleBasisYear,
    priceYear: observedBasisYears.size === 1 && !anyUndated ? [...observedBasisYears][0] : cycleBasisYear,
    inflationRate: rate,
    bands: bandResults,
    revenue: round2(revenue),
    capitalCost: round2(capitalCost),
    operationsMaintenanceCost: round2(operationsMaintenanceCost),
    otherCost: round2(otherCost),
    totalCost: round2(totalCost),
    balance: round2(balance),
    verdict: fiscalVerdict(summaryBlockers, balance),
    blockers: summaryBlockers,
    constrainedProjectCount: constrained.length,
    illustrativeProjectCount,
    linkedProjectCount: input.projects.length,
    unresolvedProjects,
  };
}

/** The projects priced after their period spends the money, and why each is not counted, by link. */
export function projectsPricedAfterSpending(summary: RtpFiscalConstraintSummary | null | undefined): Map<string, string> {
  return new Map((summary?.unresolvedProjects ?? []).flatMap((item) =>
    item.reason === "priced_after_spending" ? [[item.linkId, item.detail] as const] : []));
}

export const RTP_PERIOD_COLUMNS = ["Revenue", "Projects", "O&M", "Other costs", "Total cost", "Balance", "Status"];

export function rtpPeriodCells(band: RtpFiscalBandResult): string[] {
  const money = (amount: number) => formatMoney(amount, { precision: "auto" });
  const blockedBy = (code: RtpFiscalBlockerCode) => band.blockers.some((blocker) => blocker.code === code);
  // Amounts in dollars of different or unknown years are not printed side by side
  // to be added up. Each is listed with its own year outside this table.
  const mixedYears = blockedBy("irreconcilable_base_years") || blockedBy("missing_price_year");
  const noOperationsCost = band.blockers.some(missesOperationsCost);
  const incomplete = band.unpricedProjectCount > 0 || (noOperationsCost && band.verdict === "not_determined");
  // A missing cost can only add to the total and to the shortfall.
  const atLeast = noOperationsCost && band.verdict === "over_committed";
  const sum = (amount: number, partial: boolean) => (partial || (mixedYears && amount !== 0) ? "Not comparable" : money(amount));
  const column = (name: RtpFiscalAmountColumn) => sum(band[name], band.notComparable.includes(name));
  return [
    blockedBy("no_revenue_recorded") ? "Not recorded" : column("revenue"),
    band.unpricedProjectCount ? "Incomplete" : column("capitalCost"),
    noOperationsCost ? "Not recorded" : column("operationsMaintenanceCost"),
    column("otherCost"),
    incomplete ? "Incomplete" : atLeast ? `At least ${money(band.totalCost)}` : sum(band.totalCost, band.notComparable.some((name) => name !== "revenue")),
    band.verdict === "not_determined" ? "Unknown" : atLeast ? `Short by at least ${money(-band.balance)}` : money(band.balance),
    rtpFiscalVerdictLabel(band),
  ];
}

/**
 * What a list of projects costs, in the words the staff page and the file both
 * print. Costs priced in different years get a subtotal each and are never
 * added. An amount with no price year counts with the others exactly when the
 * period table counts it: no inflation rate, and at most one price year.
 *
 * A project with no cost is counted as missing, never as $0. Adds the stored
 * decimal digits, so cents survive above the safe integer range.
 */
export function rtpProjectSubtotalText(
  projects: ReadonlyArray<Pick<RtpProgrammedProjectInput, "estimatedCost" | "costBasisYear">>,
  plan: Pick<RtpFiscalPlan, "financial_basis_year" | "annual_inflation_rate">
): string {
  const centsByYear = new Map<number | null, bigint>();
  let unpriced = 0;
  for (const project of projects) {
    const amount = parseExactDecimal(project.estimatedCost);
    const cents = amount && !amount.negative ? decimalUnitsAtScale(amount, 2, false) : null;
    if (cents === null) {
      unpriced += 1;
      continue;
    }
    const year = project.costBasisYear ?? plan.financial_basis_year ?? null;
    centsByYear.set(year, (centsByYear.get(year) ?? BigInt(0)) + cents);
  }

  const count = projects.length;
  // Never "$0" for a list nothing is priced in.
  if (unpriced === count) return `No costs recorded for ${count === 1 ? "this project" : `these ${count} projects`}`;

  const money = (cents: bigint) => formatMoney(moneyFromCents(cents), { precision: "auto" });
  const years = [...centsByYear.keys()].filter((year): year is number => year !== null).sort((a, b) => a - b);
  const undated = centsByYear.get(null);
  const separate = years.length > 1 || (undated !== undefined && Boolean(parseRate(plan.annual_inflation_rate)));
  const subtotal = separate
    ? joinList([
        ...years.map((year) => `${money(centsByYear.get(year)!)} in ${year} dollars`),
        ...(undated === undefined ? [] : [`${money(undated)} with no price year`]),
      ])
    : money([...centsByYear.values()].reduce((sum, cents) => sum + cents, BigInt(0)));

  // The plural belongs to the total and the verb agrees with the count:
  // "1 of 2 projects has", "2 of 3 projects have".
  return unpriced === 0
    ? `${subtotal} across ${counted(count, "project")}`
    : `${subtotal} so far, ${unpriced} of ${count} projects ${unpriced === 1 ? "has" : "have"} no cost recorded`;
}

function needsPeriodReview(summary: RtpFiscalConstraintSummary) {
  return summary.bands.some((band) => band.verdict !== "constrained");
}

export function rtpFiscalVerdictLabel(result: RtpFiscalConstraintSummary | RtpFiscalBandResult): string {
  if (result.verdict === "not_determined") return "Not determined";
  if (result.verdict === "over_committed") return "Costs exceed revenue";
  if (!("bands" in result)) return "Costs covered";
  if (!needsPeriodReview(result)) return "Recorded revenue covers total costs";
  // The total balances, so a period with no answer is one with no revenue recorded.
  const labels = (verdict: RtpFiscalVerdict) =>
    result.bands.filter((band) => band.verdict === verdict).map((band) => band.label);
  const short = labels("over_committed");
  const unknown = labels("not_determined");
  const gaps = [
    short.length ? `${joinList(short)} ${short.length === 1 ? "falls" : "fall"} short` : "",
    unknown.length ? `${joinList(unknown)} ${unknown.length === 1 ? "has" : "have"} no recorded revenue` : "",
  ].filter(Boolean);
  return `Balances in total, but ${gaps.join(", and ")}`;
}

export function rtpFiscalVerdictTone(summary: RtpFiscalConstraintSummary): "success" | "warning" | "neutral" {
  if (summary.verdict === "not_determined") return "neutral";
  return summary.verdict === "over_committed" || needsPeriodReview(summary) ? "warning" : "success";
}

/**
 * True when the agency has entered nothing at all: no periods and no projects.
 * Revenue needs a period to belong to, so no periods already means no revenue.
 * The public plan then says one plain line instead of a verdict box about a
 * comparison nobody has set up.
 *
 * A plan with a project is never "unpublished", whatever else is missing: the
 * same page lists that project with its cost, and one line saying no costs are
 * published would deny it.
 */
export function rtpFinancialElementIsUnpublished(summary: RtpFiscalConstraintSummary): boolean {
  return summary.bands.length === 0 && summary.linkedProjectCount === 0;
}

/** What the public plan page says when the financial element has not been entered. */
export const RTP_FINANCIAL_ELEMENT_UNPUBLISHED =
  "The agency has not published costs and revenue for this plan yet.";

/**
 * One sentence a board can read, which never claims more than was computed.
 * The dollar basis travels with the number because a constant-dollar total
 * presented as year-of-expenditure is exactly the misstatement 23 CFR
 * 450.324(f)(11)(iv) is about.
 *
 * `audience: "public"` is for the published plan a resident reads: the same
 * numbers and the same verdict, with each missing piece stated as a fact and no
 * instruction to staff. The default is the planner's sentence.
 */
export function describeRtpFiscalConstraint(
  summary: RtpFiscalConstraintSummary,
  { audience = "staff" }: { audience?: "staff" | "public" } = {}
): string {
  const basisPhrase =
    summary.dollarBasis === "year_of_expenditure"
      ? "in year-of-expenditure dollars"
      : summary.priceYear
        ? `in constant ${summary.priceYear} dollars (no inflation rate recorded, so these are not year-of-expenditure figures)`
        : "in constant dollars of an unstated base year (no inflation rate recorded, so these are not year-of-expenditure figures)";

  const money = (value: number) => formatMoney(value, { precision: "auto" });
  const short = (result: RtpFiscalConstraintSummary | RtpFiscalBandResult) =>
    `${result.blockers.some(missesOperationsCost) ? "at least " : ""}${money(-result.balance)}`;
  const shortfall = (band: RtpFiscalBandResult) => `${band.label} falls short by ${short(band)}.`;
  const limits = "This compares the amounts recorded in this plan. It is not the agency's fiscal constraint finding.";
  const reasons = summary.blockers.map((blocker) => (audience === "public" ? blocker.publicDetail : blocker.detail));

  // Only missing ledger entries allow a comparison of the figures on hand.
  const recordedDifference = summary.balance < 0 && summary.blockers.some(missesRevenue) &&
    summary.blockers.every((blocker) => missesRevenue(blocker) || missesOperationsCost(blocker));
  if (summary.verdict === "not_determined" && !recordedDifference) {
    if (audience === "public" && rtpFinancialElementIsUnpublished(summary)) {
      return RTP_FINANCIAL_ELEMENT_UNPUBLISHED;
    }
    // Amounts in different base years cannot be added, so no shortfall is known.
    const mixedYears = summary.blockers.some((blocker) => blocker.code === "irreconcilable_base_years");
    const shortfalls = mixedYears ? [] : summary.bands.filter((band) => band.verdict === "over_committed").map(shortfall);
    const basis = shortfalls.length ? [`Amounts are ${basisPhrase}.`] : [];
    // With no revenue in any period the reasons already say so.
    const noRevenue = summary.bands.filter((band) => band.blockers.some(missesRevenue)).map((band) => band.label);
    const missing = noRevenue.length && noRevenue.length < summary.bands.length
      ? [`${joinList(noRevenue)} ${noRevenue.length === 1 ? "has" : "have"} no recorded revenue.`]
      : [];
    return ["Recorded costs and revenue could not be compared yet.", ...reasons, ...missing, ...shortfalls, ...basis].join(" ");
  }

  const periods = summary.bands.flatMap((band) => {
    if (band.verdict === "over_committed") return [shortfall(band)];
    if (band.blockers.some(missesRevenue)) {
      // A known part of the costs is a floor. With none known there is no amount to state, and $0 would be one.
      const costs = band.blockers.some(missesOperationsCost)
        ? `, and its costs are incomplete${band.totalCost > 0 ? `: at least ${money(band.totalCost)}` : ""}`
        : ` and ${money(band.totalCost)} in costs`;
      return [`${band.label} has no recorded revenue${costs}. Its balance is undetermined.`];
    }
    return [];
  });
  if (recordedDifference) {
    return [
      `Recorded costs exceed recorded revenue by ${money(-summary.balance)} ${basisPhrase}.`,
      ...reasons,
      ...periods,
      limits,
    ].join(" ");
  }
  const other = summary.otherCost ? `${money(summary.otherCost)} in other costs` : "";
  const scope = summary.bands.every((band) => band.blockers.some(missesOperationsCost))
    ? `projects${other && ` and ${other}`}`
    : other ? `projects, operations and maintenance, and ${other}` : "projects plus operations and maintenance";
  return [
    `The constrained program totals ${money(summary.totalCost)} for ${scope} against ${money(summary.revenue)} of recorded revenue ${basisPhrase}.`,
    summary.balance < 0 ? `The total shortfall is ${short(summary)}.` : `The overall balance is ${money(summary.balance)}.`,
    ...reasons,
    ...periods,
    periods.length ? "The recorded amounts do not show how these gaps are covered." : "",
    limits,
  ].filter(Boolean).join(" ");
}
