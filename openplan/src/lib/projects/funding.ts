import type { ContributionRead } from "@/lib/grants/award-contributions";
import { hasMatchConflict, matchDescription, matchShortfall, projectMatch, type MatchFacts } from "./match-coverage";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { calendarDaysUntil, isTimestampPast } from "@/lib/time/workspace-calendar";
import { reportReviewSuffix } from "@/lib/projects/report-review-scope";
import type { PacketFreshnessStanding } from "@/lib/reports/packet-freshness-rules";
import { moneyFromCents, parseOptionalMoney } from "@/lib/money/optional-amount";
import { assessedFundingNumber, sumAssessedFunding, comparableAwardFunding, isOrdinaryUsdAward, type ComparableFunding, type ComparableAward, awardReleasedCents, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { summarizeAwardBalances, type AwardClosureFacts } from "@/lib/grants/reimbursement-summary";
import { roundCurrencyAmount, summarizeBillingInvoiceRecords, uninvoicedCommittedAwardAmount, type BillingInvoiceRecordLike } from "@/lib/invoicing/invoice-records";
import { formatMoney } from "@/lib/money/format";
import { fundingAwardEndsWork, isActiveFundingCall, isFundingWindowClosingSoon, isOpenFundingCall } from "@/lib/operations/funding-decision-status";
import { awardObligationMetOn, isClosedAward } from "@/lib/projects/award-obligation";
import { fundingAwardObligationStanding } from "@/lib/programs/catalog";
import { counted } from "@/lib/text/words";

export type ProjectFundingProfileLike = {
  funding_need_amount?: number | string | null;
  local_match_need_amount?: number | string | null;
  updated_at?: string | null;
};

export type FundingAwardLike = ComparableAward & AwardClosureFacts & {
  /** The call this award was recorded for. A pursued call named here is no longer likely money. */
  funding_opportunity_id?: string | null;
  awarded_amount?: number | string | null;
  match_amount?: number | string | null;
  risk_flag?: string | null;
  obligation_due_at?: string | null;
  /** The date the award was obligated, authorized or allocated (20261117000200). */
  obligated_on?: string | null;
  obligationToday?: string;
  /** The actual date on the award's completed obligation milestone, when the caller read it. */
  obligation_completed_on?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
};

/** Recorded closed before its obligation date, so it met that date, on a day nobody recorded. */
function closedBeforeObligationDate(award: FundingAwardLike): boolean {
  return fundingAwardObligationStanding({
    spendingStatus: award.spending_status,
    closureBasis: award.closure_basis,
    closedAt: award.closed_at,
    obligationDueAt: award.obligation_due_at,
  }, new Date()).state === "closed_before_deadline";
}

/**
 * The obligation date an award still has to meet, by the rule the deadline
 * sheet and My Work use. An award with current terms keeps its dates in its
 * award conditions, so the date on its own row is not a deadline.
 */
function openObligationDueAt(award: FundingAwardLike): string | null {
  if (award.current_handoff_revision_id || awardObligationMetOn(award) || isClosedAward(award.spending_status)) return null;
  return award.obligation_due_at || null;
}

function earliestOpenObligation(awards: readonly FundingAwardLike[]): string | null {
  return awards
    .map(openObligationDueAt)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => new Date(left).getTime() - new Date(right).getTime())[0] ?? null;
}

/** Shown for awards closed with no evidence that they met their obligation date. */
export const CLOSED_AWARD_REVIEW = {
  label: "Check closed awards",
  detail: "The closure record does not show when funds were obligated.",
};

/** A missing deadline matches no award. A finished award can share the next deadline. */
export function awardForNextObligation<T extends FundingAwardLike>(awards: readonly T[], dueAt: string | null) {
  if (!dueAt) return null;
  return awards.find((award) => openObligationDueAt(award) === dueAt) ?? null;
}

export type FundingOpportunityLike = {
  awardRecorded?: boolean;
  /** Lets a recorded award name this call, so its expected amount is not counted again. */
  id?: string;
  has_source_backed_issuance?: boolean;
  expected_award_amount?: number | string | null;
  decision_state?: string | null;
  opportunity_status?: string | null;
  closes_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
};

export type FundingInvoiceLike = BillingInvoiceRecordLike & {
  created_at?: string | null;
  invoice_date?: string | null;
};

export type ProjectFundingStackStatus = "funded" | "partially_funded" | "unfunded" | "unknown";
export type ProjectFundingPipelineStatus = "funded" | "likely_covered" | "partially_covered" | "unfunded" | "unknown";
export type ProjectFundingReimbursementStatus =
  | "unknown"
  | "not_started"
  | "drafting"
  | "in_review"
  | "partially_paid"
  | "paid";

export type ProjectFundingProfileScanStatus = "ready" | "attention" | "blocked" | "not_started" | "unknown";

export type ProjectFundingProfileScanLane = {
  id: "funding_target" | "local_match" | "obligation" | "reimbursement" | "closeout" | "evidence_support";
  label: string;
  status: ProjectFundingProfileScanStatus;
  statusLabel: string;
  detail: string;
  nextAction: string;
  amount: number | null;
  /** Set when a missing amount could move the figure. Printed before it. */
  amountLimit?: "At most" | "At least";
  /** What the amount is, printed beside it (KI-2026-11-16-143). */
  amountLabel?: string;
};

export type ProjectFundingProfileScan = {
  generatedAt: string;
  status: ProjectFundingProfileScanStatus;
  label: string;
  nextAction: string;
  lanes: ProjectFundingProfileScanLane[];
};

/** What the funding figures leave out. A snapshot has these only when something is left out. */
export type FundingAmountsLeftOut = {
  /** Pursued calls behind the likely total with no expected amount. Not known is not $0. */
  pursuedWithoutAmountCount?: number;
  /** The gap after likely money leaves out an amount, so it is the most the gap can be. */
  gapAtMost?: boolean;
  /** For several projects: how many of the gaps are `gapAtMost`. */
  possibleGapProjectCount?: number;
  /** For several projects: the calls with no amount on the projects behind those gaps. */
  gapWithoutAmountCount?: number;
  /** What closeouts gave back to funders. It is already off the committed total. */
  committedReleasedAmount?: number;
};

export type ProjectFundingSnapshot = FundingAmountsLeftOut & MatchFacts & {
  comparableFunding?: ComparableFunding;
  capturedAt: string | null;
  projectUpdatedAt: string | null;
  latestSourceUpdatedAt: string | null;
  fundingNeedAmount: number | null;
  committedFundingAmount: number | null;
  likelyFundingAmount: number | null;
  totalPotentialFundingAmount: number | null;
  remainingFundingGap: number | null;
  unfundedAfterLikelyAmount: number | null;
  /**
   * Σ net over the CLAIMED statuses — what has actually been asked of a funder
   * and not withdrawn. Drafts have not been sent and rejected claims never will
   * be paid, so neither counts here, and neither is subtracted from
   * `uninvoicedAwardAmount` below.
   */
  requestedReimbursementAmount: number | null;
  paidReimbursementAmount: number | null;
  outstandingReimbursementAmount: number | null;
  draftReimbursementAmount: number | null;
  uninvoicedAwardAmount: number | null;
  nextObligationAt: string | null;
  /** The obligation facts behind an empty `nextObligationAt`. Files saved earlier have none. */
  obligationReviewCount?: number;
  obligationMetCount?: number;
  latestObligationMetOn?: string | null;
  awardRiskCount: number;
  awardCount: number;
  opportunityCount: number;
  openOpportunityCount: number;
  /**
   * Calls decided "pursue" with no award notice on file. This counts the
   * decision, so a pursued call stays in it after an award is recorded, while
   * `likelyFundingAmount` leaves that call's money out. The stack summary's
   * count of the same name counts only the calls behind likely money.
   */
  pursuedOpportunityCount: number;
  awardedOpportunityCount: number;
  closingSoonOpportunityCount: number;
  reimbursementPacketCount: number;
  status: ProjectFundingStackStatus;
  label: string;
  reason: string;
  pipelineStatus: ProjectFundingPipelineStatus;
  pipelineLabel: string;
  pipelineReason: string;
  reimbursementStatus: ProjectFundingReimbursementStatus;
  reimbursementLabel: string;
  reimbursementReason: string;
  hasTargetNeed: boolean;
  coverageRatio: number | null;
  pipelineCoverageRatio: number | null;
  /** Older retained summaries have no award-level closure or exception facts. */
  grossClaimedAmount?: number | null;
  overClaimedAmount?: number | null;
  retentionHeld?: number | null;
  releasedAmount?: number | null;
  financiallyClosed?: boolean;
  closureUnassessed?: boolean;
  hasReleasedBalance?: boolean;
  reimbursementCoverageRatio: number | null;
  paidReimbursementCoverageRatio: number | null;
};

export type PortfolioFundingSnapshot = FundingAmountsLeftOut & {
  comparableFunding?: ComparableFunding;
  capturedAt: string | null;
  latestSourceUpdatedAt: string | null;
  linkedProjectCount: number;
  trackedProjectCount: number;
  fundedProjectCount: number;
  likelyCoveredProjectCount: number;
  gapProjectCount: number;
  committedFundingAmount: number | null;
  likelyFundingAmount: number | null;
  totalPotentialFundingAmount: number | null;
  unfundedAfterLikelyAmount: number | null;
  paidReimbursementAmount: number | null;
  outstandingReimbursementAmount: number | null;
  uninvoicedAwardAmount: number | null;
  awardRiskCount: number;
  label: string;
  reason: string;
  reimbursementLabel: string;
  reimbursementReason: string;
};

function toNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? "0"));
  return Number.isFinite(parsed) ? parsed : 0;
}

function maxTimestamp(values: Array<string | null | undefined>): string | null {
  const timestamps = values
    .map((value) => (value ? new Date(value).getTime() : Number.NaN))
    .filter((value) => Number.isFinite(value));

  if (timestamps.length === 0) {
    return null;
  }

  return new Date(Math.max(...timestamps)).toISOString();
}

/**
 * The pursued calls whose expected amount still counts as likely money: decided
 * "pursue", with no award notice on file, not awarded or archived, and not
 * named by a recorded award. Once an award is recorded for a call, that grant
 * is committed money, and its expected amount would count the same grant twice.
 * A reader that does not load the call id or the award's link keeps the call.
 */
export function likelyFundingOpportunities<T extends FundingOpportunityLike>(
  opportunities: readonly T[],
  awards: ReadonlyArray<Pick<FundingAwardLike, "funding_opportunity_id">>
): T[] {
  const awardedOpportunityIds = new Set(
    awards.map((award) => award.funding_opportunity_id).filter((id): id is string => Boolean(id))
  );
  return opportunities.filter(
    (opportunity) =>
      opportunity.decision_state === "pursue" &&
      isActiveFundingCall(opportunity) &&
      !(opportunity.id && awardedOpportunityIds.has(opportunity.id))
  );
}

/**
 * The expected amounts of `likelyFundingOpportunities`. A call with no amount
 * is counted, never added as $0: `amount` is null when calls are pursued and
 * none has one.
 */
export function sumLikelyFunding(
  opportunities: readonly FundingOpportunityLike[],
  awards: ReadonlyArray<Pick<FundingAwardLike, "funding_opportunity_id">>
): { amount: number | null; pursuedCount: number; withoutAmountCount: number } {
  const pursued = likelyFundingOpportunities(opportunities, awards);
  const amounts = pursued
    .map((opportunity) => Number.parseFloat(String(opportunity.expected_award_amount ?? "")))
    .filter(Number.isFinite);
  return {
    amount: pursued.length > 0 && amounts.length === 0 ? null : amounts.reduce((sum, value) => sum + value, 0),
    pursuedCount: pursued.length,
    withoutAmountCount: pursued.length - amounts.length,
  };
}

/** The one wording for pursued calls nobody entered an amount for. */
export function noAmountNote(count: number): string {
  return `No amount on ${counted(count, "pursued call")}`;
}

const noAmountAside = (count = 0) => (count > 0 ? ` (n${noAmountNote(count).slice(1)})` : "");

/**
 * What every printed gap leaves out. The gap is the funding need less awards
 * and pursued calls. Local match has its own need and its own gap
 * (`remainingMatchGap`), so secured match never closes this one.
 */
export const GAP_LEAVES_OUT = "not counting local match";

/** A printed gap: "$5", or "at most $5 (no amount on 1 pursued call)". */
export function fundingGapText(amount: string, leftOut: FundingAmountsLeftOut): string {
  return leftOut.gapAtMost ? `at most ${amount}${noAmountAside(leftOut.pursuedWithoutAmountCount)}` : amount;
}

/** Which of several projects' gaps could be smaller or closed, and the calls with no amount behind them. */
export function countPossibleGaps(summaries: readonly FundingAmountsLeftOut[]) {
  const possible = summaries.filter((summary) => summary.gapAtMost);
  return {
    possibleGapProjectCount: possible.length,
    gapWithoutAmountCount: possible.reduce((sum, summary) => sum + (summary.pursuedWithoutAmountCount ?? 0), 0),
  };
}

/** A printed likely total: "$5", "at least $5 (no amount on 1 pursued call)", or "not recorded" with the same note. */
export function likelyFundingText(
  amount: string,
  summary: FundingAmountsLeftOut & { likelyFundingAmount: number | null }
): string {
  if (!summary.pursuedWithoutAmountCount) return amount;
  const known = summary.likelyFundingAmount !== null && Number.isFinite(summary.likelyFundingAmount);
  return `${known ? `at least ${amount}` : "not recorded"}${noAmountAside(summary.pursuedWithoutAmountCount)}`;
}

/** Award ceilings less what closeouts gave back to the funder, which is no longer committed. */
export function committedAwardTotals(awards: readonly FundingAwardLike[]): { ceiling: number; released: number; committed: number } {
  const ceiling = awards.reduce((sum, award) => roundCurrencyAmount(sum + toNumber(award.awarded_amount)), 0);
  const released = Number(moneyFromCents(awards.reduce((sum, award) => sum + awardReleasedCents(award), BigInt(0))));
  return { ceiling, released, committed: roundCurrencyAmount(ceiling - released) };
}

export function buildProjectFundingStackSummary(
  profile: ProjectFundingProfileLike | null | undefined,
  awards: FundingAwardLike[],
  opportunities: FundingOpportunityLike[] = [],
  invoices: FundingInvoiceLike[] = [],
  options: {
    contributions?: ContributionRead;
    reimbursementWithheldReason?: string | null;
    /** The project's calls did not load, so `opportunities` being empty says nothing. */
    opportunitiesUnread?: boolean;
  } = {}
) {
  if (!awards.every(isOrdinaryUsdAward)) {
    const comparableFunding = comparableAwardFunding(awards);
    return {
      grossClaimedAmount: null, overClaimedAmount: null, retentionHeld: null, releasedAmount: null,
      financiallyClosed: false, closureUnassessed: false, hasReleasedBalance: false,
      awardMatches: undefined, matchLeftOut: false, recordedMatchRequirement: Number.NaN, latestContributionAt: null, repeatedMatchCount: 0,
      comparableFunding, fundingNeedAmount: Number.NaN, localMatchNeedAmount: Number.NaN,
      awardCount: awards.length, opportunityCount: opportunities.length, reimbursementPacketCount: invoices.length,
      committedFundingAmount: Number.NaN, committedMatchAmount: Number.NaN, remainingFundingGap: Number.NaN, remainingMatchGap: Number.NaN,
      likelyFundingAmount: Number.NaN, totalPotentialFundingAmount: Number.NaN, unfundedAfterLikelyAmount: Number.NaN,
      requestedReimbursementAmount: Number.NaN, paidReimbursementAmount: Number.NaN, outstandingReimbursementAmount: Number.NaN,
      draftReimbursementAmount: Number.NaN, uninvoicedAwardAmount: Number.NaN,
      obligationReviewCount: 0,
      nextObligationAt: earliestOpenObligation(awards), obligationMetCount: 0, latestObligationMetOn: null as string | null, awardRiskCount: awards.filter((a) => a.risk_flag === "watch" || a.risk_flag === "critical").length,
      pursuedOpportunityCount: likelyFundingOpportunities(opportunities, awards).length,
      status: "unknown" as ProjectFundingStackStatus, label: "Award limits recorded. Coverage unknown",
      reason: "To compare awards with the funding target, confirm the target currency and which costs it covers.",
      pipelineStatus: "unknown" as ProjectFundingPipelineStatus, pipelineLabel: "Expected funding not compared", pipelineReason: "Estimates for awards already issued are excluded. Document any additional funding separately.",
      reimbursementStatus: "unknown" as ProjectFundingReimbursementStatus, reimbursementLabel: "See each award's reimbursements", reimbursementReason: awards.some(a => a.latest_handoff_revision_id || a.current_handoff_revision_id)
        ? "These awards have conditions, so reimbursement is tracked on each award."
        : options.reimbursementWithheldReason ?? "Check the award currency before comparing reimbursements.",
      pursuedWithoutAmountCount: 0, gapAtMost: false, committedReleasedAmount: 0,
      hasTargetNeed: false, coverageRatio:null, pipelineCoverageRatio:null, reimbursementCoverageRatio:null, paidReimbursementCoverageRatio:null,
    };
  }
  const fundingNeedAmount = toNumber(profile?.funding_need_amount);
  const target = profile?.local_match_need_amount;
  const exactTarget = typeof target === "string" && !target.trim() ? null : parseOptionalMoney(target);
  const localMatchNeedAmount = typeof exactTarget === "number" ? exactTarget : Number.NaN;
  const { ceiling: awardCeilingAmount, released: committedReleasedAmount, committed: committedFundingAmount } = committedAwardTotals(awards);
  const remainingFundingGap = Math.max(fundingNeedAmount - committedFundingAmount, 0);
  const likely = sumLikelyFunding(opportunities, awards);
  const likelyFundingAmount = options.opportunitiesUnread ? Number.NaN : likely.amount ?? Number.NaN;
  // The dollars on record. An amount nobody entered could only add to them.
  const recordedFundingAmount = committedFundingAmount + (likely.amount ?? 0);
  const totalPotentialFundingAmount =
    recordedFundingAmount > 0 || Number.isFinite(likelyFundingAmount) ? recordedFundingAmount : Number.NaN;
  const unfundedAfterLikelyAmount = Math.max(fundingNeedAmount - recordedFundingAmount, 0);
  const gapAtMost = unfundedAfterLikelyAmount > 0 && (likely.withoutAmountCount > 0 || Boolean(options.opportunitiesUnread));
  const awardRiskCount = awards.filter((award) => award.risk_flag === "watch" || award.risk_flag === "critical").length;
  const balances = options.reimbursementWithheldReason ? null : summarizeAwardBalances(awards, invoices);
  const withheld = options.reimbursementWithheldReason ?? (balances ? null
    : "Check each award ceiling and request link before using reimbursement totals.");
  const requestedReimbursementAmount = balances?.totals.claimedNetAmount ?? Number.NaN;
  const paidReimbursementAmount = balances?.totals.paidNetAmount ?? Number.NaN;
  const outstandingReimbursementAmount = balances?.totals.outstandingNetAmount ?? Number.NaN;
  const draftReimbursementAmount = balances?.totals.draftNetAmount ?? Number.NaN;
  const uninvoicedAwardAmount = balances?.uninvoicedAwardAmount ?? Number.NaN;
  const obligationMetDates = awards
    .map((award) => awardObligationMetOn(award)?.date ?? null)
    .filter((value): value is string => Boolean(value))
    .sort();
  const metOnUnknownDateCount = awards.filter((award) => !awardObligationMetOn(award) && closedBeforeObligationDate(award)).length;
  const nextObligationAt = earliestOpenObligation(awards);

  let status: ProjectFundingStackStatus = "unknown";
  let label = "Funding posture unknown";
  let reason = "Add a project funding need or award records to compute funding posture.";
  let pipelineStatus: ProjectFundingPipelineStatus = "unknown";
  let pipelineLabel = "Funding pipeline unknown";
  let pipelineReason = "Add a project funding need, pursued opportunity amount, or award records to compute pipeline posture.";
  let reimbursementStatus: ProjectFundingReimbursementStatus = "unknown";
  let reimbursementLabel = "Reimbursement posture unknown";
  let reimbursementReason = "Link award-backed invoice requests to compute reimbursement posture.";

  if (fundingNeedAmount > 0) {
    if (committedFundingAmount >= fundingNeedAmount) {
      status = "funded";
      label = "Funded";
      reason = "Committed awards meet or exceed the current project funding need.";
    } else if (committedFundingAmount > 0) {
      status = "partially_funded";
      label = "Partially funded";
      reason = "Committed awards cover part of the current project funding need, but a gap remains.";
    } else {
      status = "unfunded";
      label = "Unfunded";
      reason = "No committed award dollars are attached against the current project funding need.";
    }
  } else if (awardCeilingAmount > 0) {
    status = "unknown";
    label = "Awards recorded";
    reason = "Awards are recorded, but no project funding need exists yet to classify posture.";
  }

  if (fundingNeedAmount > 0) {
    if (committedFundingAmount >= fundingNeedAmount) {
      pipelineStatus = "funded";
      pipelineLabel = "Funded";
      pipelineReason = "Committed awards meet or exceed the current project funding need.";
    } else if (recordedFundingAmount >= fundingNeedAmount && likelyFundingAmount > 0) {
      pipelineStatus = "likely_covered";
      pipelineLabel = "Likely covered";
      pipelineReason = "Committed awards plus actively pursued opportunities now cover the current project funding need, pending award outcomes.";
    } else if (recordedFundingAmount > 0) {
      pipelineStatus = "partially_covered";
      pipelineLabel = "Gap remains";
      pipelineReason = "Committed awards plus pursued opportunities cover part of the current funding need, but a gap still remains.";
    } else {
      pipelineStatus = "unfunded";
      pipelineLabel = "Unfunded";
      pipelineReason = "No committed awards or pursued opportunity dollars are attached against the current project funding need.";
    }
    if (gapAtMost) {
      pipelineLabel = "Possible gap";
      pipelineReason = likely.withoutAmountCount > 0
        ? `${noAmountNote(likely.withoutAmountCount)}, so the gap could be smaller.`
        : "Funding calls could not be read, so the gap could be smaller.";
    }
  } else if (awardCeilingAmount > 0 || recordedFundingAmount > 0) {
    pipelineStatus = "unknown";
    pipelineLabel = "Funding pipeline logged";
    pipelineReason = "Funding dollars are recorded in awards or pursued opportunities, but no project funding need exists yet to classify posture.";
  }

  // Keep historic payments in the totals. Only the open awards determine
  // whether a planner should start, advance or review a request.
  if (balances?.financiallyClosed) {
    reimbursementLabel = "Financially closed";
    reimbursementReason = "Every award has a financial closeout. Released balances are excluded from uninvoiced funds and payments.";
  } else if (balances?.closureUnassessed && !balances.openAwardIds.length) {
    reimbursementLabel = "Closure needs verification";
    reimbursementReason = "Check the closure records before treating a balance as released or available.";
  } else if (balances && awardCeilingAmount > 0) {
    const open = balances.openTotals;
    // Accepted report narratives hash this wording. Keep it when the underlying
    // facts still agree, and explain closures and exceptions separately.
    if (open.submittedCount > 0) {
      reimbursementStatus = "in_review";
      reimbursementLabel = "Reimbursement in flight";
      reimbursementReason = "Linked award invoices are currently under review, submitted, or approved for payment.";
    } else if (open.draftCount > 0) {
      reimbursementStatus = "drafting";
      reimbursementLabel = "Invoice drafting started";
      reimbursementReason = open.paidCount > 0 || open.rejectedCount > 0 || balances.hasClosedAwards
        ? "Review the draft requests before closeout."
        : "Linked award invoices exist, but none have reached submitted or paid status yet.";
    } else if (open.paidCount > 0 && balances.closureUnassessed) {
      // A missing closure record cannot establish full or partial coverage.
      reimbursementLabel = "Closure needs verification";
      reimbursementReason = "Payments are recorded on open awards. Check the closure records before assessing the project balance.";
    } else if (open.paidCount > 0 && open.paidNetAmount >= open.claimedGrossAmount && balances.retentionHeld === 0 && balances.overClaimedAmount === 0 && uninvoicedAwardAmount === 0) {
      reimbursementStatus = "paid";
      reimbursementLabel = "Awarded dollars reimbursed";
      reimbursementReason = balances.hasClosedAwards
        ? "Paid requests cover each open award ceiling."
        : "Linked award invoices marked paid now match or exceed the committed award total.";
    } else if (open.paidCount > 0) {
      reimbursementStatus = "partially_paid";
      reimbursementLabel = "Partially reimbursed";
      reimbursementReason = balances.hasClosedAwards || balances.overClaimedAmount > 0 || balances.retentionHeld > 0 || open.paidNetAmount < open.claimedGrossAmount
        ? "Review payments and the remaining balance on each open award."
        : "Some linked award invoices are already paid, but additional committed award dollars remain uninvoiced or unpaid.";
    } else {
      reimbursementStatus = "not_started";
      reimbursementLabel = open.totalCount ? "No active reimbursement requests" : "No reimbursement requests yet";
      reimbursementReason = open.totalCount || balances.hasClosedAwards
        ? "No open award has a draft, outstanding or paid request."
        : "Committed awards exist, but no linked invoice requests have been recorded against them yet.";
    }
    if (balances.retentionHeld > 0) {
      reimbursementReason += " Keep awards with held retention open until the funder settles it.";
    }
    if (balances.overClaimedAmount > 0) {
      reimbursementReason += " Review excess claims against their own award ceilings.";
    }
    if (balances.hasClosedAwards) {
      reimbursementReason += balances.closureUnassessed
        ? " Other awards have unverified closure evidence. Their remaining availability is unassessed."
        : " Closed awards are excluded from follow-up and uninvoiced funds.";
    }
  } else if (requestedReimbursementAmount > 0) {
    reimbursementLabel = "Linked invoices recorded";
    reimbursementReason = "Linked invoice requests exist, but no committed award total is available to classify reimbursement posture.";
  }

  if (withheld) {
    reimbursementStatus = "unknown";
    reimbursementLabel = "Reimbursement totals withheld";
    reimbursementReason = withheld;
  }
  return {
    fundingNeedAmount,
    localMatchNeedAmount,
    ...projectMatch(awards, localMatchNeedAmount, options.contributions),
    committedFundingAmount,
    likelyFundingAmount,
    totalPotentialFundingAmount,
    remainingFundingGap,
    unfundedAfterLikelyAmount,
    pursuedWithoutAmountCount: likely.withoutAmountCount,
    gapAtMost,
    committedReleasedAmount,
    awardCount: awards.length,
    opportunityCount: opportunities.length,
    reimbursementPacketCount: invoices.length,
    awardRiskCount,
    grossClaimedAmount: balances?.grossClaimedAmount ?? null,
    overClaimedAmount: balances?.overClaimedAmount ?? null,
    retentionHeld: balances?.retentionHeld ?? null,
    releasedAmount: balances?.releasedAmount ?? null,
    financiallyClosed: balances?.financiallyClosed ?? false,
    closureUnassessed: balances?.closureUnassessed ?? false,
    hasReleasedBalance: balances?.hasReleasedBalance ?? false,
    requestedReimbursementAmount,
    paidReimbursementAmount,
    outstandingReimbursementAmount,
    draftReimbursementAmount,
    uninvoicedAwardAmount,
    nextObligationAt,
    obligationReviewCount: awards.filter(award => isClosedAward(award.spending_status) && !awardObligationMetOn(award) && !closedBeforeObligationDate(award)).length,
    obligationMetCount: obligationMetDates.length + metOnUnknownDateCount,
    // The latest is not known while one of the dates is not.
    latestObligationMetOn: metOnUnknownDateCount > 0 ? null : obligationMetDates[obligationMetDates.length - 1] ?? null,
    status,
    label,
    reason,
    // The calls behind likelyFundingAmount, not every call decided "pursue".
    pursuedOpportunityCount: likely.pursuedCount,
    pipelineStatus,
    pipelineLabel,
    pipelineReason,
    reimbursementStatus,
    reimbursementLabel,
    reimbursementReason,
    hasTargetNeed: fundingNeedAmount > 0,
    coverageRatio: fundingNeedAmount > 0 ? Math.min(committedFundingAmount / fundingNeedAmount, 1) : null,
    pipelineCoverageRatio: fundingNeedAmount > 0 ? Math.min(recordedFundingAmount / fundingNeedAmount, 1) : null,
    reimbursementCoverageRatio:
      balances && awardCeilingAmount > 0 ? balances.coveredGross / awardCeilingAmount : null,
    paidReimbursementCoverageRatio:
      balances && awardCeilingAmount > 0 ? balances.coveredPaid / awardCeilingAmount : null,
  };
}

export type ProjectFundingStackSummary = ReturnType<typeof buildProjectFundingStackSummary>;

function scanStatusPriority(status: ProjectFundingProfileScanStatus): number {
  if (status === "blocked") return 0;
  if (status === "attention") return 1;
  if (status === "not_started") return 2;
  if (status === "unknown") return 3;
  return 4;
}

function formatScanCurrency(value: number): string {
  return formatMoney(value, { precision: "auto" });
}

export function projectFundingProfileScanTone(
  status: ProjectFundingProfileScanStatus
): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "ready") return "success";
  if (status === "blocked") return "danger";
  if (status === "attention") return "warning";
  if (status === "not_started") return "neutral";
  return "neutral";
}

/**
 * Saved funding words, said plainly on screen. The saved words themselves stay:
 * an accepted report narrative hashes them and would read as out of date.
 */
const PLAIN_FUNDING_WORDS: Record<string, string> = {
  "Recorded ceilings; portfolio coverage unassessed": "Award limits recorded. Coverage unknown",
  "Reimbursement comparability requires award-version review": "Reimbursements not assessed",
  "Unknown or unbound invoice coverage cannot establish a portfolio total.": "Requests in different currencies or terms are not added together.",
  "Reimbursement availability unassessed": "Reimbursements not assessed",
  "No linked projects are attached to this RTP packet yet, so no portfolio funding posture can be reviewed.": "No projects are linked to this plan.",
  "No reimbursement posture is available for this linked project portfolio yet.": "There are no linked projects to check.",
  "No reimbursement packets yet": "No requests yet",
  "No linked reimbursement packets are recorded for the current RTP project portfolio.": "No reimbursement requests are linked to these projects.",
  "Reimbursement in flight": "Payment pending",
  "Linked projects still have reimbursement packets outstanding against committed awards.": "Some requests are still awaiting payment.",
  "Awards awaiting reimbursement start": "Award balances remain",
  "Committed awards exist, but some reimbursement packets have not been started yet.": "Some award funds have not been claimed.",
  "Linked reimbursement packets have been paid against the current award stack.": "Payments are recorded on the linked awards.",
  "Funding posture unknown": "Funding need not set",
  "Add a project funding need or award records to compute funding posture.": "Set the funding need or record an award.",
  "Awards are recorded, but no project funding need exists yet to classify posture.": "Awards are recorded, but no funding need is set.",
  "Funding pipeline unknown": "Funding need not set",
  "Add a project funding need, pursued opportunity amount, or award records to compute pipeline posture.": "Set the funding need, then record awards and the funding you are pursuing.",
  "Funding pipeline logged": "Funding need not set",
  "Funding dollars are recorded in awards or pursued opportunities, but no project funding need exists yet to classify posture.": "Funding is recorded, but no funding need is set to compare it with.",
  "Reimbursement posture unknown": "Nothing to claim yet",
  "Link award-backed invoice requests to compute reimbursement posture.": "Record an award and its amount first.",
  "Linked invoice requests exist, but no committed award total is available to classify reimbursement posture.": "Invoices are linked, but no award amount is recorded.",
};
export const fundingWords = (saved: string): string => PLAIN_FUNDING_WORDS[saved] ?? saved;

export function buildProjectFundingProfileScan(input: {
  summary: ProjectFundingStackSummary | ProjectFundingSnapshot;
  profileUnread?: boolean;
  hasComparisonEvidence?: boolean;
  comparisonStanding?: PacketFreshnessStanding;
  comparisonGovernanceHold?: boolean;
  reportEvidenceUnavailable?: boolean;
  reviewedReportCount?: number;
  unlinkedInvoiceCount?: number;
  unlinkedInvoiceAmount?: number;
  now?: Date | string;
  timeZone?: string;
}): ProjectFundingProfileScan {
  const retained = input.summary;
  if (retained.comparableFunding) return { generatedAt:new Date().toISOString(),status:"unknown",label:"Award coverage unassessed",nextAction:"Check that the awards and the funding need use the same currency and cost basis.",lanes:[{id:"funding_target",label:"Award funding",status:"unknown",statusLabel:"Unassessed",detail:retained.reason,nextAction:"Review current award conditions.",amount:null}] };
  const requiredFigures = [retained.fundingNeedAmount, retained.committedFundingAmount, retained.unfundedAfterLikelyAmount, retained.outstandingReimbursementAmount];
  if (!retained.awardMatches) requiredFigures.push(retained.localMatchNeedAmount);
  if (requiredFigures.some(value => !Number.isFinite(value))) return {generatedAt:new Date().toISOString(),status:"unknown",label:"Funding not checked",nextAction:"Some funding figures could not be totaled. Check the award and invoice records.",lanes:[{id:"funding_target",label:"Funding figures",status:"unknown",statusLabel:"Not checked",detail:"A missing figure is not zero.",nextAction:"Check the award and invoice records.",amount:null}]};
  const summary = { ...retained,
    fundingNeedAmount: retained.fundingNeedAmount ?? Number.NaN,
    localMatchNeedAmount: retained.localMatchNeedAmount ?? Number.NaN,
    committedFundingAmount: retained.committedFundingAmount ?? Number.NaN,
    committedMatchAmount: retained.committedMatchAmount ?? Number.NaN,
    likelyFundingAmount: retained.likelyFundingAmount ?? Number.NaN,
    totalPotentialFundingAmount: retained.totalPotentialFundingAmount ?? Number.NaN,
    remainingFundingGap: retained.remainingFundingGap ?? Number.NaN,
    remainingMatchGap: retained.remainingMatchGap ?? Number.NaN,
    unfundedAfterLikelyAmount: retained.unfundedAfterLikelyAmount ?? Number.NaN,
    requestedReimbursementAmount: retained.requestedReimbursementAmount ?? Number.NaN,
    paidReimbursementAmount: retained.paidReimbursementAmount ?? Number.NaN,
    outstandingReimbursementAmount: retained.outstandingReimbursementAmount ?? Number.NaN,
    draftReimbursementAmount: retained.draftReimbursementAmount ?? Number.NaN,
    uninvoicedAwardAmount: retained.uninvoicedAwardAmount ?? Number.NaN,
  };
  const now = input.now instanceof Date ? input.now : new Date(input.now ?? Date.now());
  const obligationDaysUntil = calendarDaysUntil(summary.nextObligationAt, now, input.timeZone);
  const lanes: ProjectFundingProfileScanLane[] = [];

  if (input.profileUnread) {
    lanes.push({
      id: "funding_target", label: "Funding target", status: "unknown", statusLabel: "Funding profile unavailable",
      detail: "The project funding need could not be read.", nextAction: "Reload the project to check the funding target.", amount: null,
    });
  } else if (!summary.hasTargetNeed) {
    lanes.push({
      id: "funding_target",
      label: "Funding target",
      status: "not_started",
      statusLabel: "Target not set",
      detail: "No funding need is recorded.",
      nextAction: "Set the funding need and local match.",
      amount: null,
    });
  } else if (summary.unfundedAfterLikelyAmount > 0) {
    const likely = summary.gapAtMost && !Number.isFinite(summary.likelyFundingAmount)
      ? `, likely amount ${summary.pursuedWithoutAmountCount ? "not recorded" : "unknown"},`
      : ` and ${summary.gapAtMost ? "at least " : ""}${formatScanCurrency(summary.likelyFundingAmount)} likely`;
    lanes.push({
      id: "funding_target",
      label: "Funding target",
      status: summary.committedFundingAmount > 0 || summary.likelyFundingAmount > 0 ? "attention" : "blocked",
      statusLabel: summary.pipelineLabel,
      detail: `${formatScanCurrency(summary.committedFundingAmount)} committed${releasedAtCloseoutAside(summary)}${likely} against a ${formatScanCurrency(summary.fundingNeedAmount)} target.`,
      nextAction: summary.pursuedWithoutAmountCount
        ? `${noAmountNote(summary.pursuedWithoutAmountCount)}. Add amounts to confirm the gap.`
        : summary.gapAtMost
          ? "Funding calls could not be read. Reload the page to confirm the gap."
          : `Find the remaining ${formatScanCurrency(summary.unfundedAfterLikelyAmount)} (${GAP_LEAVES_OUT}), or state the gap in the plan and applications.`,
      amount: summary.unfundedAfterLikelyAmount,
      ...(summary.gapAtMost ? { amountLimit: "At most" as const } : {}),
      amountLabel: `still unfunded, ${GAP_LEAVES_OUT}`,
    });
  } else {
    lanes.push({
      id: "funding_target",
      label: "Funding target",
      status: "ready",
      statusLabel: summary.pipelineLabel,
      detail: Number.isFinite(summary.likelyFundingAmount)
        ? `${formatScanCurrency(summary.committedFundingAmount)} committed${releasedAtCloseoutAside(summary)} plus ${summary.pursuedWithoutAmountCount ? "at least " : ""}${formatScanCurrency(summary.likelyFundingAmount)} likely covers the current target need.`
        : `${formatScanCurrency(summary.committedFundingAmount)} committed${releasedAtCloseoutAside(summary)} covers the current target need.`,
      nextAction: "Update these figures when an award, the scope or the estimate changes.",
      amount: summary.totalPotentialFundingAmount,
      ...(summary.pursuedWithoutAmountCount ? { amountLimit: "At least" as const } : {}),
      amountLabel: "committed and likely",
    });
  }

  const match = { id: "local_match", label: "Local match", amount: null } as const;
  const detail = matchDescription(summary, { targetUnread: input.profileUnread });
  const missingTarget = !Number.isFinite(summary.localMatchNeedAmount)
    || (!summary.awardMatches && summary.localMatchNeedAmount === 0);
  const conflict = hasMatchConflict(summary);
  const { gap, minimum } = matchShortfall(summary);
  if (detail && gap > 0) {
    const none = summary.committedMatchAmount === 0;
    lanes.push({
      ...match, status: none ? "blocked" : "attention",
      statusLabel: none ? "No match committed" : "Match gap", detail,
      nextAction: conflict ? "Reconcile the award status with confirmed contributions."
        : minimum ? "Check the missing requirements and contributions before relying on the total."
        : "Find an eligible match source, or state the gap in the application.",
      amount: gap, amountLabel: "match still missing", ...(minimum ? { amountLimit: "At least" as const } : {}),
    });
  } else if (input.profileUnread) {
    lanes.push({
      ...match, status: "unknown", statusLabel: "Match target unavailable",
      detail: detail ?? "Project match target unavailable.",
      nextAction: "Reload the project to check the match target.",
    });
  } else if (missingTarget && (!summary.awardCount || !summary.awardMatches)) {
    lanes.push({
      ...match, status: "unknown", statusLabel: "Match target not set",
      detail: "No local match need is recorded.",
      nextAction: "Record the match need if a funder requires one.",
    });
  } else if (!detail || !Number.isFinite(summary.committedMatchAmount)) {
    lanes.push({
      ...match, status: "unknown", statusLabel: "Match unverified",
      detail: detail ?? "This packet predates separate contribution records.",
      nextAction: "Check confirmed contributions on each award.",
    });
  } else if (conflict && !summary.matchLeftOut) {
    lanes.push({
      ...match, status: "attention", statusLabel: "Review match status", detail,
      nextAction: "Reconcile the award status with confirmed contributions.",
    });
  } else if (missingTarget && !summary.matchLeftOut && !Number.isFinite(summary.remainingMatchGap)) {
    lanes.push({
      ...match, status: "unknown", statusLabel: "Match target not set", detail,
      nextAction: "Record the match need if a funder requires one.",
    });
  } else if (summary.matchLeftOut || !Number.isFinite(summary.recordedMatchRequirement) || !Number.isFinite(summary.remainingMatchGap)) {
    lanes.push({
      ...match, status: "attention", statusLabel: "Match not recorded", detail,
      nextAction: "Enter each award's match, or mark it not required.",
    });
  } else {
    lanes.push({
      ...match, status: "ready", statusLabel: "Match covered", detail,
      nextAction: "Keep a note of where the match comes from.",
      amount: summary.committedMatchAmount, amountLabel: "match committed",
    });
  }

  const matchLane = lanes[lanes.length - 1];
  if (summary.awardCount === 0) {
    lanes.push({
      id: "obligation",
      label: "Obligation timing",
      status: "unknown",
      statusLabel: "No awards yet",
      detail: "No awards are recorded, so there is no obligation date.",
      nextAction: "Record an award and its obligation date when funding is committed.",
      amount: null,
    });
  } else if (!summary.nextObligationAt && summary.obligationReviewCount) {
    lanes.push({
      id: "obligation", label: "Obligation timing", status: "unknown", statusLabel: CLOSED_AWARD_REVIEW.label,
      detail: CLOSED_AWARD_REVIEW.detail,
      nextAction: "Check the obligation evidence for the closed awards.", amount: null,
    });
  } else if (!summary.nextObligationAt && summary.obligationMetCount) {
    // Every award with an obligation date has met it (KI-2026-11-16-140).
    const metAll = summary.obligationMetCount >= summary.awardCount;
    lanes.push({
      id: "obligation",
      label: "Obligation timing",
      status: metAll ? "ready" : "attention",
      statusLabel: metAll ? "Obligated" : "Date missing",
      detail: metAll && !summary.latestObligationMetOn
        ? "Every award was obligated, or closed before its obligation date."
        : metAll
        ? `${summary.obligationMetCount === 1 ? "Obligated" : `All ${summary.obligationMetCount} awards obligated; latest`} on ${formatWorkDeadlineDate(summary.latestObligationMetOn)}.`
        : `${summary.obligationMetCount} of ${summary.awardCount} awards obligated; the rest have no obligation date.`,
      nextAction: metAll
        ? "No obligation deadline is ahead."
        : "Add the next obligation date.",
      amount: null,
    });
  } else if (!summary.nextObligationAt || obligationDaysUntil === null) {
    lanes.push({
      id: "obligation",
      label: "Obligation timing",
      status: "attention",
      statusLabel: "Date missing",
      detail: `No obligation date is recorded on the ${summary.awardCount === 1 ? "award" : `${summary.awardCount} awards`}.`,
      nextAction: "Add the next obligation date.",
      amount: null,
    });
  } else if (isTimestampPast(summary.nextObligationAt, now)) {
    lanes.push({
      id: "obligation",
      label: "Obligation timing",
      status: "blocked",
      statusLabel: "Overdue",
      detail: obligationDaysUntil < 0
        ? `Next obligation date is ${Math.abs(obligationDaysUntil)} day${Math.abs(obligationDaysUntil) === 1 ? "" : "s"} overdue.`
        : "The next obligation date has passed.",
      nextAction: "Check the award, then record the date it was obligated or its new obligation date.",
      amount: null,
    });
  } else if (obligationDaysUntil <= 30) {
    lanes.push({
      id: "obligation",
      label: "Obligation timing",
      status: "attention",
      statusLabel: "Due soon",
      detail: obligationDaysUntil === 0 ? "The next obligation is due today." : `Next obligation date is due in ${obligationDaysUntil} day${obligationDaysUntil === 1 ? "" : "s"}.`,
      nextAction: "Confirm who is handling the obligation and what the funder still needs.",
      amount: null,
    });
  } else {
    lanes.push({
      id: "obligation",
      label: "Obligation timing",
      status: "ready",
      statusLabel: "Scheduled",
      detail: `Next obligation date is ${obligationDaysUntil} day${obligationDaysUntil === 1 ? "" : "s"} out.`,
      nextAction: "Update the date if the agreement or schedule changes.",
      amount: null,
    });
  }

  const held = summary.retentionHeld ?? 0;
  const excess = summary.overClaimedAmount ?? 0;
  const balanceReview = held > 0 || excess > 0 || summary.closureUnassessed;
  const releaseDetail = summary.hasReleasedBalance
    ? summary.releasedAmount == null ? " The released amount needs verification."
      : ` The workspace recorded ${formatMoney(summary.releasedAmount, { precision: "cents" })} in released balances.`
    : "";

  lanes.push({
    id: "reimbursement",
    label: "Reimbursement",
    status:
      summary.financiallyClosed || (summary.reimbursementStatus === "paid" && !balanceReview)
        ? "ready"
        : summary.reimbursementStatus === "not_started"
          ? "blocked"
          : summary.reimbursementStatus === "unknown"
            ? "unknown"
            : "attention",
    statusLabel: fundingWords(summary.reimbursementLabel),
    detail:
      input.unlinkedInvoiceCount && input.unlinkedInvoiceCount > 0
        ? `${formatScanCurrency(summary.requestedReimbursementAmount)} requested on linked award invoices; ${input.unlinkedInvoiceCount} project invoice record${input.unlinkedInvoiceCount === 1 ? " is" : "s are"} not linked to an award and not counted here.`
        : `${formatScanCurrency(summary.requestedReimbursementAmount)} requested, ${formatScanCurrency(summary.paidReimbursementAmount)} paid, and ${formatScanCurrency(summary.outstandingReimbursementAmount)} outstanding.`,
    nextAction:
      input.unlinkedInvoiceCount && input.unlinkedInvoiceCount > 0
        ? "Link these invoices to their awards."
        : fundingWords(summary.reimbursementReason),
    amount:
      input.unlinkedInvoiceAmount && input.unlinkedInvoiceAmount > 0
        ? input.unlinkedInvoiceAmount
        : balanceReview || summary.financiallyClosed ? null : roundCurrencyAmount(summary.outstandingReimbursementAmount + summary.uninvoicedAwardAmount),
    // KI-2026-11-16-143: outstanding plus not yet invoiced is what the funder
    // has not yet paid; the figure printed bare before.
    amountLabel: input.unlinkedInvoiceAmount && input.unlinkedInvoiceAmount > 0 ? "on unlinked invoices"
      : balanceReview || summary.financiallyClosed ? undefined : "not yet paid",
  });

  if (held > 0 || excess > 0) {
    const detail = [
      held > 0 ? `The funder still holds ${formatMoney(held, { precision: "cents" })} in retention on paid requests.` : "",
      excess > 0 ? `Claims exceed individual award ceilings by ${formatMoney(excess, { precision: "cents" })}. Other awards cannot cover the excess.` : "",
    ].filter(Boolean).join(" ");
    lanes.push({
      id: "closeout", label: "Closeout", status: "blocked", statusLabel: "Closeout blocked",
      detail, amount: null,
      nextAction: held > 0
        ? "Keep the affected award open. Verify settlement of retention with the funder before closeout."
        : "Review the excess and reconcile the affected requests with the funder before closeout.",
    });
  } else if (summary.closureUnassessed || !Number.isFinite(summary.uninvoicedAwardAmount)) {
    lanes.push({
      id: "closeout", label: "Closeout", status: "unknown", statusLabel: "Closure needs verification",
      detail: "The records do not establish the available or released balance.",
      nextAction: "Check each closure record before using these totals.", amount: null,
    });
  } else if (summary.financiallyClosed) {
    lanes.push({
      id: "closeout", label: "Closeout", status: "ready", statusLabel: "Financially closed",
      detail: `Every award has a financial closeout.${releaseDetail}`,
      nextAction: "Keep the payment and closure records with the award file.", amount: null,
    });
  } else if (summary.awardRiskCount > 0) {
    lanes.push({
      id: "closeout",
      label: "Closeout",
      status: "attention",
      statusLabel: "Award risk flagged",
      detail: `${summary.awardRiskCount} award record${summary.awardRiskCount === 1 ? " has" : "s have"} watch or critical risk flags.`,
      nextAction: "Resolve each award risk flag, or record why it stands.",
      amount: null,
    });
  } else if (summary.awardCount > 0 && summary.reimbursementStatus === "paid" && summary.uninvoicedAwardAmount === 0 && summary.outstandingReimbursementAmount === 0) {
    lanes.push(matchLane.status !== "ready" ? {
      id: "closeout", label: "Closeout", status: matchLane.status, statusLabel: "Check match before closeout",
      detail: matchLane.statusLabel + ".", nextAction: matchLane.nextAction, amount: null,
    } : {
      id: "closeout",
      label: "Closeout",
      status: "ready",
      statusLabel: "Ready to close out",
      detail: `Paid requests cover each open award, with no award risk flags.${releaseDetail}`,
      nextAction: "Attach the final records and have a responsible person review them before closeout.",
      amount: summary.paidReimbursementAmount,
      amountLabel: "paid",
    });
  } else if (summary.awardCount > 0) {
    lanes.push({
      id: "closeout",
      label: "Closeout",
      status: "attention",
      statusLabel: "Closeout not ready",
      detail: `${formatScanCurrency(summary.uninvoicedAwardAmount)} remains uninvoiced and ${formatScanCurrency(summary.outstandingReimbursementAmount)} remains outstanding.`,
      nextAction: "Finish the invoices and reimbursements before closeout.",
      amount: summary.uninvoicedAwardAmount + summary.outstandingReimbursementAmount,
      amountLabel: "not yet paid",
    });
  } else {
    lanes.push({
      id: "closeout",
      label: "Closeout",
      status: "unknown",
      statusLabel: "No awards yet",
      detail: "Closeout starts after an award has invoices.",
      nextAction: "Record the award and its invoices.",
      amount: null,
    });
  }

  lanes.push({
    id: "evidence_support",
    label: "Planning evidence",
    status: input.reportEvidenceUnavailable || input.comparisonStanding?.state === "unassessed" ||
      input.comparisonStanding?.state === "stale" || input.comparisonStanding?.state === "no_packet" || input.comparisonGovernanceHold
      ? "attention" : input.hasComparisonEvidence ? "ready" : "attention",
    statusLabel: input.reportEvidenceUnavailable ? "Evidence unavailable"
      : input.comparisonStanding?.state === "unassessed" ? "Evidence unassessed"
      : input.comparisonStanding?.state === "stale" ? "Refresh recommended"
      : input.comparisonStanding?.state === "no_packet" ? "No packet"
      : input.comparisonGovernanceHold ? "Awaiting sign-off"
      : input.hasComparisonEvidence ? "Evidence linked" : "Evidence not linked",
    detail: input.reportEvidenceUnavailable
      ? "Reports could not be read, so whether a comparison exists is not known."
      : input.comparisonStanding?.state === "unassessed" || input.comparisonStanding?.state === "stale"
        ? input.comparisonStanding.reasons.join(" ")
        : input.comparisonStanding?.state === "no_packet" ? "Generate a report packet before citing comparison evidence."
        : input.comparisonGovernanceHold ? "Check why sign-off is pending before reusing the comparison."
        : input.hasComparisonEvidence
          ? "A report with a comparison is available. It is not an award prediction."
          : input.reviewedReportCount === 0
            ? "No recent reports were checked for a comparison."
            : input.reviewedReportCount === 1
              ? "The most recent report has no comparison."
              : `No report with a comparison is visible${reportReviewSuffix(input.reviewedReportCount)}.`,
    nextAction: input.reportEvidenceUnavailable ? "Retry the report evidence check before deciding whether comparison support is linked."
      : input.comparisonStanding?.state === "unassessed" ? "Review unavailable evidence or missing baselines before deciding whether to regenerate or reuse the comparison packet."
      : input.comparisonStanding?.state === "stale" ? "Refresh the comparison packet before reusing its evidence in a grant package."
      : input.comparisonStanding?.state === "no_packet" ? "Generate the first comparison packet before reuse."
      : input.comparisonGovernanceHold ? "Get sign-off or document why it is pending before reusing comparison evidence."
      : input.hasComparisonEvidence
        ? "Check the source and the funder's criteria before reusing it in an application."
        : "Link a current report, analysis or engagement record.",
    amount: null,
  });

  const firstActionLane = [...lanes].sort(
    (left, right) => scanStatusPriority(left.status) - scanStatusPriority(right.status)
  )[0];
  const hasBlocked = lanes.some((lane) => lane.status === "blocked");
  const hasAttention = lanes.some((lane) => lane.status === "attention");
  const hasNotStarted = lanes.some((lane) => lane.status === "not_started");
  const allReady = lanes.every((lane) => lane.status === "ready");

  return {
    generatedAt: now.toISOString(),
    status: hasBlocked ? "blocked" : hasAttention ? "attention" : hasNotStarted ? "not_started" : allReady ? "ready" : "unknown",
    label: hasBlocked
      ? "Funding has problems to fix"
      : hasAttention
        ? "Funding needs a check"
        : hasNotStarted
          ? "Funding not set up"
          : allReady
            ? "Nothing to fix"
            : "Some items not checked",
    nextAction: firstActionLane?.nextAction ?? "Check these figures before you use them.",
    lanes,
  };
}

/** Adds nothing when every amount is on record, so such a snapshot is saved exactly as before. */
export function amountsLeftOut(facts: FundingAmountsLeftOut): FundingAmountsLeftOut {
  return {
    ...(facts.pursuedWithoutAmountCount ? { pursuedWithoutAmountCount: facts.pursuedWithoutAmountCount } : {}),
    ...(facts.gapAtMost ? { gapAtMost: true } : {}),
    ...(facts.possibleGapProjectCount ? { possibleGapProjectCount: facts.possibleGapProjectCount } : {}),
    ...(facts.gapWithoutAmountCount ? { gapWithoutAmountCount: facts.gapWithoutAmountCount } : {}),
    ...(facts.committedReleasedAmount ? { committedReleasedAmount: facts.committedReleasedAmount } : {}),
  };
}

/** Adds nothing when no award is obligated or closed, so such a snapshot is saved exactly as before. */
export function obligationFacts(
  facts: Pick<ProjectFundingSnapshot, "obligationReviewCount" | "obligationMetCount" | "latestObligationMetOn">
) {
  return {
    ...(facts.obligationReviewCount ? { obligationReviewCount: facts.obligationReviewCount } : {}),
    ...(facts.obligationMetCount ? { obligationMetCount: facts.obligationMetCount, latestObligationMetOn: facts.latestObligationMetOn ?? null } : {}),
  };
}

export function buildProjectFundingSnapshot(input: {
  contributions?: ContributionRead;
  profile: ProjectFundingProfileLike | null | undefined;
  awards: FundingAwardLike[];
  opportunities?: FundingOpportunityLike[];
  invoices?: FundingInvoiceLike[];
  capturedAt?: string | null;
  projectUpdatedAt?: string | null;
}): ProjectFundingSnapshot {
  // The awards themselves say which calls are won, so every count below uses the
  // same fact as the dollars. A saved decision stays "pursue" after the award.
  const awardedCallIds = new Set(input.awards.map((award) => award.funding_opportunity_id));
  const opportunities = (input.opportunities ?? []).map((opportunity) => ({
    ...opportunity,
    awardRecorded: opportunity.awardRecorded || Boolean(opportunity.id && awardedCallIds.has(opportunity.id)),
  }));
  const invoices = input.invoices ?? [];
  const summary = buildProjectFundingStackSummary(
    input.profile,
    input.awards,
    opportunities,
    invoices,
    { contributions: input.contributions }
  );

  const openOpportunityCount = opportunities.filter(isOpenFundingCall).length;
  const awardedOpportunityCount = opportunities.filter((opportunity) =>
    fundingAwardEndsWork({
      awardRecorded: opportunity.awardRecorded,
      opportunityStatus: opportunity.opportunity_status,
      decisionState: opportunity.decision_state,
      has_source_backed_issuance: opportunity.has_source_backed_issuance,
    })
  ).length;
  const now = new Date();
  const closingSoonOpportunityCount = opportunities.filter((opportunity) =>
    isFundingWindowClosingSoon(
      {
        opportunityStatus: opportunity.opportunity_status,
        decisionState: opportunity.decision_state,
        awardRecorded: opportunity.awardRecorded,
        closesAt: opportunity.closes_at,
        has_source_backed_issuance: opportunity.has_source_backed_issuance,
      },
      now
    )
  ).length;
  const reimbursementPacketCount = invoices.length;

  const latestFundingRecordAt = maxTimestamp([
    input.profile?.updated_at ?? null,
    ...input.awards.map((award) => award.updated_at ?? award.created_at ?? null),
    ...opportunities.map((opportunity) => opportunity.updated_at ?? opportunity.created_at ?? null),
    ...invoices.map((invoice) => invoice.invoice_date ?? invoice.created_at ?? invoice.due_date ?? null),
  ]);
  return {
    comparableFunding: summary.comparableFunding,
    capturedAt: input.capturedAt ?? null,
    projectUpdatedAt: input.projectUpdatedAt ?? null,
    latestFundingRecordAt,
    latestSourceUpdatedAt: maxTimestamp([latestFundingRecordAt, summary.latestContributionAt]),
    awardMatches: summary.awardMatches,
    fundingNeedAmount: assessedFundingNumber(summary.fundingNeedAmount),
    localMatchNeedAmount: assessedFundingNumber(summary.localMatchNeedAmount),
    committedFundingAmount: assessedFundingNumber(summary.committedFundingAmount),
    recordedMatchRequirement: assessedFundingNumber(summary.recordedMatchRequirement),
    ...(summary.repeatedMatchCount ? { repeatedMatchCount: summary.repeatedMatchCount } : {}),
    ...(summary.latestContributionAt ? { latestContributionAt: summary.latestContributionAt } : {}),
    committedMatchAmount: assessedFundingNumber(summary.committedMatchAmount),
    likelyFundingAmount: assessedFundingNumber(summary.likelyFundingAmount),
    totalPotentialFundingAmount: assessedFundingNumber(summary.totalPotentialFundingAmount),
    remainingFundingGap: assessedFundingNumber(summary.remainingFundingGap),
    remainingMatchGap: assessedFundingNumber(summary.remainingMatchGap),
    unfundedAfterLikelyAmount: assessedFundingNumber(summary.unfundedAfterLikelyAmount),
    ...amountsLeftOut(summary),
    ...(summary.matchLeftOut ? { matchLeftOut: true } : {}),
    requestedReimbursementAmount: assessedFundingNumber(summary.requestedReimbursementAmount),
    paidReimbursementAmount: assessedFundingNumber(summary.paidReimbursementAmount),
    outstandingReimbursementAmount: assessedFundingNumber(summary.outstandingReimbursementAmount),
    draftReimbursementAmount: assessedFundingNumber(summary.draftReimbursementAmount),
    uninvoicedAwardAmount: assessedFundingNumber(summary.uninvoicedAwardAmount),
    nextObligationAt: summary.nextObligationAt,
    ...obligationFacts(summary),
    awardRiskCount: summary.awardRiskCount,
    awardCount: input.awards.length,
    opportunityCount: opportunities.length,
    openOpportunityCount,
    pursuedOpportunityCount: summary.pursuedOpportunityCount,
    awardedOpportunityCount,
    closingSoonOpportunityCount,
    reimbursementPacketCount,
    status: summary.status,
    label: summary.label,
    reason: summary.reason,
    pipelineStatus: summary.pipelineStatus,
    pipelineLabel: summary.pipelineLabel,
    pipelineReason: summary.pipelineReason,
    reimbursementStatus: summary.reimbursementStatus,
    reimbursementLabel: summary.reimbursementLabel,
    reimbursementReason: summary.reimbursementReason,
    hasTargetNeed: summary.hasTargetNeed,
    coverageRatio: summary.coverageRatio,
    pipelineCoverageRatio: summary.pipelineCoverageRatio,
    grossClaimedAmount: summary.grossClaimedAmount,
    overClaimedAmount: summary.overClaimedAmount,
    retentionHeld: summary.retentionHeld,
    releasedAmount: summary.releasedAmount,
    financiallyClosed: summary.financiallyClosed,
    closureUnassessed: summary.closureUnassessed,
    hasReleasedBalance: summary.hasReleasedBalance,
    reimbursementCoverageRatio: summary.reimbursementCoverageRatio,
    paidReimbursementCoverageRatio: summary.paidReimbursementCoverageRatio,
  };
}

/**
 * Linked projects with no funding need on record. A stored snapshot carries no
 * count of its own, but every project with a need is funded, likely covered or
 * short, so the rest are the ones whose gap nobody can work out.
 */
export function portfolioNeedNotSetCount(
  snapshot: Pick<
    PortfolioFundingSnapshot,
    "comparableFunding" | "linkedProjectCount" | "fundedProjectCount" | "likelyCoveredProjectCount" | "gapProjectCount"
  >
): number {
  if (snapshot.comparableFunding) return 0;
  return Math.max(
    snapshot.linkedProjectCount -
      snapshot.fundedProjectCount -
      snapshot.likelyCoveredProjectCount -
      snapshot.gapProjectCount,
    0
  );
}

/** No linked project has a need to compare with, so a gap of $0 would be a finding nobody made. */
export function portfolioGapNotKnown(
  snapshot: Parameters<typeof portfolioNeedNotSetCount>[0] & Pick<PortfolioFundingSnapshot, "unfundedAfterLikelyAmount">
): boolean {
  // An older packet can hold a gap with no count beside it. That gap was found.
  if ((snapshot.unfundedAfterLikelyAmount ?? 0) > 0) return false;
  return snapshot.linkedProjectCount > 0 && portfolioNeedNotSetCount(snapshot) === snapshot.linkedProjectCount;
}

/** "at most 2 with a gap, 7 with no funding need set, 1 not assessed": every linked project falls in one group. */
export function gapCountText(counts: {
  linkedProjectCount: number;
  fundedProjectCount: number;
  likelyCoveredProjectCount: number;
  unfundedProjectCount: number;
  gapCountAtMost: boolean;
  needNotSetProjectCount: number;
}): string {
  const needs = counts.needNotSetProjectCount > 0 ? `, ${counts.needNotSetProjectCount} with no funding need set` : "";
  const notAssessed = counts.linkedProjectCount - counts.fundedProjectCount - counts.likelyCoveredProjectCount
    - counts.unfundedProjectCount - counts.needNotSetProjectCount;
  return `${counts.gapCountAtMost ? "at most " : ""}${counts.unfundedProjectCount} with a gap${needs}${notAssessed > 0 ? `, ${notAssessed} not assessed` : ""}`;
}

type ReimbursementTotals = Pick<PortfolioFundingSnapshot, "paidReimbursementAmount" | "outstandingReimbursementAmount" | "uninvoicedAwardAmount">;

/** The status and reason the totals alone support, before closeouts, retention and excess claims are considered. */
function reimbursementFromTotals(totals: ReimbursementTotals): [label: string, reason: string] {
  if ((totals.outstandingReimbursementAmount ?? 0) > 0) {
    return ["Reimbursement in flight", "Linked projects still have reimbursement packets outstanding against committed awards."];
  }
  if ((totals.uninvoicedAwardAmount ?? 0) > 0) {
    return ["Awards awaiting reimbursement start", "Committed awards exist, but some reimbursement packets have not been started yet."];
  }
  if ((totals.paidReimbursementAmount ?? 0) > 0) {
    return ["Reimbursement paid", "Linked reimbursement packets have been paid against the current award stack."];
  }
  return ["No reimbursement packets yet", "No linked reimbursement packets are recorded for the current RTP project portfolio."];
}

/**
 * How a portfolio's reimbursement was counted before December 12, 2026: each
 * project's requests against all its awards together, closed awards and unlinked requests included.
 */
export function portfolioReimbursementAsFirstCounted(
  projects: Array<{ awards: FundingAwardLike[]; invoices: FundingInvoiceLike[] }>
): ReimbursementTotals & { reimbursementLabel: string } {
  const byProject = projects.map(({ awards, invoices }) => {
    const requests = summarizeBillingInvoiceRecords(invoices);
    const awarded = awards.reduce((sum, award) => sum + toNumber(award.awarded_amount), 0);
    return { requests, uninvoiced: uninvoicedCommittedAwardAmount(awarded, requests) };
  });
  const totals = {
    paidReimbursementAmount: sumAssessedFunding(byProject.map(({ requests }) => requests.paidNetAmount)),
    outstandingReimbursementAmount: sumAssessedFunding(byProject.map(({ requests }) => requests.outstandingNetAmount)),
    uninvoicedAwardAmount: sumAssessedFunding(byProject.map(({ uninvoiced }) => uninvoiced)),
  };
  return { ...totals, reimbursementLabel: reimbursementFromTotals(totals)[0] };
}

export function buildPortfolioFundingSnapshot(input: {
  projects: Array<Parameters<typeof buildProjectFundingSnapshot>[0] | { snapshot: ProjectFundingSnapshot; awards: FundingAwardLike[] }>;
  capturedAt?: string | null;
}): PortfolioFundingSnapshot {
  // Exports also retain a scan of each project. Total those same dated snapshots.
  const projectSnapshots = input.projects.map((project) => "snapshot" in project
    ? project.snapshot : buildProjectFundingSnapshot({ ...project, capturedAt: input.capturedAt }));

  const linkedProjectCount = projectSnapshots.length;
  const trackedProjectCount = projectSnapshots.filter(
    (snapshot) =>
      snapshot.hasTargetNeed ||
      snapshot.awardCount > 0 ||
      snapshot.opportunityCount > 0 ||
      snapshot.reimbursementPacketCount > 0
  ).length;
  const fundedProjectCount = projectSnapshots.filter((snapshot) => snapshot.status === "funded").length;
  const likelyCoveredProjectCount = projectSnapshots.filter(
    (snapshot) => snapshot.status !== "funded" && snapshot.pipelineStatus === "likely_covered"
  ).length;
  const gapProjectCount = projectSnapshots.filter(
    (snapshot) => snapshot.pipelineStatus === "unfunded" || snapshot.pipelineStatus === "partially_covered"
  ).length;
  const committedFundingAmount = sumAssessedFunding(projectSnapshots.map((snapshot)=>snapshot.committedFundingAmount));
  const committedReleasedAmount = projectSnapshots.reduce((sum, snapshot) => roundCurrencyAmount(sum + (snapshot.committedReleasedAmount ?? 0)), 0);
  const pursuedWithoutAmountCount = projectSnapshots.reduce((sum, snapshot) => sum + (snapshot.pursuedWithoutAmountCount ?? 0), 0);
  const { possibleGapProjectCount, gapWithoutAmountCount } = countPossibleGaps(projectSnapshots);
  const gapAtMost = possibleGapProjectCount > 0;
  // A project whose calls all lack an amount adds nothing. The count says so.
  const sumOnRecord = (key: "likelyFundingAmount" | "totalPotentialFundingAmount") => {
    const total = sumAssessedFunding(projectSnapshots.map((snapshot) => snapshot[key] ?? (snapshot.pursuedWithoutAmountCount ? 0 : null)));
    return total === 0 && pursuedWithoutAmountCount > 0 ? null : total;
  };
  const likelyFundingAmount = sumOnRecord("likelyFundingAmount");
  const totalPotentialFundingAmount = sumOnRecord("totalPotentialFundingAmount");
  const unfundedAfterLikelyAmount = sumAssessedFunding(projectSnapshots.map((snapshot)=>snapshot.unfundedAfterLikelyAmount));
  const paidReimbursementAmount = sumAssessedFunding(projectSnapshots.map((snapshot)=>snapshot.paidReimbursementAmount));
  const outstandingReimbursementAmount = sumAssessedFunding(projectSnapshots.map((snapshot)=>snapshot.outstandingReimbursementAmount));
  const uninvoicedAwardAmount = sumAssessedFunding(projectSnapshots.map((snapshot)=>snapshot.uninvoicedAwardAmount));
  const awardRiskCount = projectSnapshots.reduce((sum, snapshot) => sum + snapshot.awardRiskCount, 0);
  const latestSourceUpdatedAt = maxTimestamp(
    projectSnapshots.map((snapshot) => snapshot.latestSourceUpdatedAt)
  );

  let label = "No linked project funding";
  let reason = "No linked projects are attached to this RTP packet yet, so no portfolio funding posture can be reviewed.";

  if (linkedProjectCount > 0) {
    const needNotSetCount = linkedProjectCount - fundedProjectCount - likelyCoveredProjectCount - gapProjectCount;
    if (gapProjectCount === 0 && likelyCoveredProjectCount === 0 && fundedProjectCount === linkedProjectCount) {
      label = "All linked projects funded";
      reason = `${fundedProjectCount} of ${linkedProjectCount} linked projects are fully funded on committed dollars.`;
    } else if (gapProjectCount === 0 && needNotSetCount > 0) {
      // No gap was found only because some projects have no need to compare with.
      label = "Funding needs not set";
      reason = `${needNotSetCount} of ${linkedProjectCount} linked projects have no funding need set, so any gap is not known.`;
    } else if (gapProjectCount === 0) {
      label = "Cycle funding covered through pipeline";
      reason = `${fundedProjectCount} linked projects are fully funded and ${likelyCoveredProjectCount} more look covered through pursued funding.`;
    } else if (fundedProjectCount === 0 && likelyCoveredProjectCount === 0) {
      label = "Funding gaps across linked projects";
      reason = `${gapProjectCount} of ${linkedProjectCount} linked projects still show unresolved funding gaps.`;
    } else {
      label = "Mixed funding posture across linked projects";
      reason = `${fundedProjectCount} funded, ${likelyCoveredProjectCount} likely covered, and ${gapProjectCount} still carrying a gap.`;
    }
    if (gapProjectCount > 0 && needNotSetCount > 0) {
      reason += ` ${needNotSetCount} ${needNotSetCount === 1 ? "has" : "have"} no funding need set.`;
    }
    if (gapAtMost) {
      if (label === "Funding gaps across linked projects" && possibleGapProjectCount === gapProjectCount) {
        label = "Possible funding gaps across linked projects";
      }
      reason += ` ${noAmountNote(gapWithoutAmountCount)}, so gaps could be fewer or smaller.`;
    }
  }

  let reimbursementLabel = "No reimbursement tracking yet";
  let reimbursementReason = "No reimbursement posture is available for this linked project portfolio yet.";

  if (linkedProjectCount > 0) {
    if (projectSnapshots.some((snapshot) => (snapshot.retentionHeld ?? 0) > 0 || (snapshot.overClaimedAmount ?? 0) > 0)) {
      reimbursementLabel = "Review reimbursement exceptions";
      reimbursementReason = "Check withheld retention and claims above individual award ceilings before closing the affected awards.";
    } else if (uninvoicedAwardAmount === null || paidReimbursementAmount === null || outstandingReimbursementAmount === null) {
      reimbursementLabel = "Reimbursement availability unassessed";
      reimbursementReason = projectSnapshots.some((snapshot) => snapshot.closureUnassessed)
        ? "Verify the closeout records before using the remaining balance. Recorded payments alone cannot establish a financial closeout."
        : "Check individual award links and request amounts before using reimbursement totals.";
    } else if (projectSnapshots.some((snapshot) => snapshot.financiallyClosed) && projectSnapshots.every((snapshot) => snapshot.financiallyClosed || snapshot.awardCount === 0)) {
      reimbursementLabel = "Financially closed";
      reimbursementReason = "All recorded awards have financial closeouts. Paid amounts exclude released balances.";
    } else {
      [reimbursementLabel, reimbursementReason] = reimbursementFromTotals({ paidReimbursementAmount, outstandingReimbursementAmount, uninvoicedAwardAmount });
    }
  }

  const compareByCurrency = projectSnapshots.some((p) => p.comparableFunding);
  if (compareByCurrency) { label="Recorded ceilings; portfolio coverage unassessed"; reason="Use exact version/currency totals. Target currency and cost basis remain unestablished."; reimbursementLabel="Reimbursement comparability requires award-version review"; reimbursementReason="Unknown or unbound invoice coverage cannot establish a portfolio total."; }
  return {
    capturedAt: input.capturedAt ?? null,
    latestSourceUpdatedAt,
    comparableFunding: compareByCurrency ? comparableAwardFunding(input.projects.flatMap((p) => p.awards)) : undefined,
    linkedProjectCount,
    trackedProjectCount,
    fundedProjectCount,
    likelyCoveredProjectCount,
    gapProjectCount,
    committedFundingAmount,
    likelyFundingAmount,
    totalPotentialFundingAmount,
    unfundedAfterLikelyAmount,
    ...amountsLeftOut({ pursuedWithoutAmountCount, gapAtMost, possibleGapProjectCount, gapWithoutAmountCount, committedReleasedAmount }),
    paidReimbursementAmount,
    outstandingReimbursementAmount,
    uninvoicedAwardAmount,
    awardRiskCount,
    label,
    reason,
    reimbursementLabel,
    reimbursementReason,
  };
}

export function projectFundingStackTone(
  status: ProjectFundingStackStatus | ProjectFundingPipelineStatus
): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "funded") return "success";
  if (status === "likely_covered") return "info";
  if (status === "partially_covered") return "warning";
  if (status === "partially_funded") return "warning";
  if (status === "unfunded") return "danger";
  return "neutral";
}

export function projectFundingReimbursementTone(
  status: ProjectFundingReimbursementStatus
): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "paid") return "success";
  if (status === "in_review") return "info";
  if (status === "partially_paid") return "warning";
  if (status === "not_started") return "warning";
  if (status === "drafting") return "neutral";
  return "neutral";
}
