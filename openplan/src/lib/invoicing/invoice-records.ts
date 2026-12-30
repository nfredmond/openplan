import { isRescindedAward, type ComparableAward, type ManagedInvoice } from "@/lib/grants/award-handoff";
import { moneyCents, moneyFromCents, decimalUnitsAtScale, parseExactDecimal } from "@/lib/money/optional-amount";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { isInvoiceOverdue } from "@/lib/work/deadlines";

export const BILLING_BASIS_OPTIONS = [
  { value: "time_and_materials", label: "Time and materials" },
  { value: "lump_sum", label: "Lump sum" },
  { value: "cost_plus", label: "Cost plus" },
  { value: "milestone", label: "Milestone" },
  { value: "progress_payment", label: "Progress payment" },
];

export const SUPPORTING_DOCS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "partial", label: "Partial" },
  { value: "complete", label: "Complete" },
  { value: "accepted", label: "Accepted" },
];

export const BILLING_INVOICE_STATUSES = [
  "draft",
  "internal_review",
  "submitted",
  "approved_for_payment",
  "paid",
  "rejected",
] as const;

export type BillingInvoiceStatus = (typeof BILLING_INVOICE_STATUSES)[number];

/**
 * The statuses that mean "this has been claimed from the funder".
 *
 * `draft` has not been sent and `rejected` never will be paid, so neither is a
 * claim against an award's authorization. Everything else — including
 * `approved_for_payment`, which is a promise rather than a deposit — is.
 *
 * Exported because the drawdown ledger and the invoice register must partition
 * the same rows the same way. Two definitions of "claimed" is two answers to
 * how much of an award has been drawn down.
 */
export const CLAIMED_INVOICE_STATUSES = [
  "internal_review",
  "submitted",
  "approved_for_payment",
  "paid",
] as const satisfies readonly BillingInvoiceStatus[];

export function isClaimedInvoiceStatus(status: string): boolean {
  return (CLAIMED_INVOICE_STATUSES as readonly string[]).includes(status);
}

export type BillingInvoiceRecordLike = ManagedInvoice & {
  status?: string | null;
  amount?: number | string | null;
  retention_percent?: number | string | null;
  retention_amount?: number | string | null;
  net_amount?: number | string | null;
  due_date?: string | null;
};

// One computed JSON value per invoice keeps the API row cap from splitting corrections.
export const REQUEST_RECEIPT_COLUMNS = "request_receipts:request_receipt_history";

export function isOrdinaryUsdRequest(row: ManagedInvoice) {
  return !row.award_handoff_revision_id && !row.handoff_applicable_revision_id
    && (row.currency_code == null || row.currency_code === "USD");
}

export type RequestReceipt = {
  id: string;
  kind: "payment" | "retention";
  day: string;
  amount: string;
  disallowed: string;
  reference: string | null;
  note: string | null;
  corrects: string | null;
  withdrawn: boolean;
  reason: string | null;
  recorded_at: string;
  line: number;
};

export function currentReceipts(history: readonly RequestReceipt[]) {
  const replaced = new Set(history.map(row => row.corrects));
  return history.filter(row => !row.withdrawn && !replaced.has(row.id));
}

/** A single bank reference can cover several requests in this workspace. */
export function depositReferenceTotals(records: BillingInvoiceRecordLike[]) {
  const totals = new Map<string, bigint>();
  for (const record of records) {
    for (const row of currentReceipts(record.request_receipts ?? [])) {
      if (!row.reference) continue;
      const key = row.reference.toLowerCase();
      totals.set(key, (totals.get(key) ?? BigInt(0)) + moneyCents(row.amount));
    }
  }
  return totals;
}

/** Only settled requests count toward close-out. A partial deposit reduces
 * the balance due, but the full net stays in the open claims register. */
export function requestPosition(record: BillingInvoiceRecordLike) {
  const rows = currentReceipts(record.request_receipts ?? []);
  const net = moneyCents(computeNetInvoiceAmount(record.amount, record.retention_amount, record.retention_percent));
  const retained = moneyCents(computeInvoiceRetentionWithheld(record.amount, record.retention_amount, record.retention_percent));
  let deposited = BigInt(0), denied = BigInt(0), released = BigInt(0), cut = BigInt(0);
  for (const row of rows) {
    if (row.kind === "payment") {
      deposited += moneyCents(row.amount);
      denied += moneyCents(row.disallowed);
    } else {
      released += moneyCents(row.amount);
      cut += moneyCents(row.disallowed);
    }
  }
  const paid = record.status === "paid";
  const dollars = (value: bigint) => Number(moneyFromCents(value));
  return {
    rows,
    paid: paid ? dollars(net - denied + released) : 0,
    held: paid ? dollars(retained - released - cut) : 0,
    received: dollars(paid ? net - denied + released : deposited),
    stillDue: paid || record.status === "rejected" ? 0 : dollars(net - deposited - denied),
    disallowed: dollars(denied + cut),
    released: dollars(released),
  };
}

export function requestPaidAmount(record: BillingInvoiceRecordLike) {
  return requestPosition(record).paid;
}

export function requestRetentionHeld(record: BillingInvoiceRecordLike) {
  return requestPosition(record).held;
}

export type BillingInvoiceLinkageRecordLike = BillingInvoiceRecordLike & {
  funding_award_id?: string | null;
};

export type BillingInvoiceLinkageFilter = "all" | "linked" | "unlinked";
export type BillingInvoiceOverdueFilter = "all" | "overdue";

export type BillingInvoiceSummary = {
  totalCount: number;
  draftCount: number;
  submittedCount: number;
  paidCount: number;
  overdueCount: number;
  overdueNetAmount: number;
  /**
   * EVERY record's net, rejected and draft included.
   *
   * Read the name literally: it is the total of the register, not the total
   * that was requested from a funder. It was captioned "all non-rejected
   * invoice records" on two surfaces while including rejected ones, and fed a
   * "money left to bill" subtraction, so a rejected $55,000 claim silently
   * removed $55,000 from what an agency believed it could still invoice. Use
   * `claimedNetAmount` for any figure that means "asked for and not withdrawn";
   * this one stays as it is so that nothing else silently changes meaning.
   */
  totalNetAmount: number;
  /**
   * Σ net over CLAIMED_INVOICE_STATUSES — what was actually claimed from a
   * funder and has not been rejected. This is the figure "net requested" means.
   */
  claimedNetAmount: number;
  /**
   * Σ GROSS over the same claimed statuses — what was ASKED of the funder,
   * before retention.
   *
   * The distinction is not cosmetic and it is the one thing separating this
   * from `claimedNetAmount`: retention is withheld from PAYMENT, not from the
   * claim. It has already been invoiced and is released at close-out, so it is
   * not billable again as new work. Any figure meaning "how much of this award
   * may still be claimed" must subtract the gross; subtracting the net counts
   * the funder's withholding as though it were still available to bill.
   *
   * Same concept as `AwardDrawdownLedger.claimedGrossToDate`, deliberately
   * named to match it — the two used to be computed on different bases and
   * printed on the same panel.
   */
  claimedGrossAmount: number;
  outstandingNetAmount: number;
  paidNetAmount: number;
  draftNetAmount: number;
  /** Reported, never folded in: an unreported amount is not zero. */
  rejectedCount: number;
  rejectedNetAmount: number;
};

export type BillingInvoiceLinkageSummary = {
  linkedCount: number;
  unlinkedCount: number;
  /** Register totals for the linkage census: every record, rejected included. */
  linkedNetAmount: number;
  unlinkedNetAmount: number;
  /**
   * Σ net over CLAIMED, per side of the linkage split. Any sentence that says
   * "requested" or "claimed" must read this; `unlinkedNetAmount` above counts
   * money the funder refused and is a census figure only.
   */
  unlinkedClaimedNetAmount: number;
  linkedPaidNetAmount: number;
  unlinkedPaidNetAmount: number;
  linkedOverdueCount: number;
  unlinkedOverdueCount: number;
  linkedOverdueNetAmount: number;
  unlinkedOverdueNetAmount: number;
};

export type BillingInvoicePriorityQueueEntry<T extends BillingInvoiceLinkageRecordLike> = {
  record: T;
  netAmount: number;
  priorityTier: number;
  reason: string;
  isLinked: boolean;
  isOutstanding: boolean;
  isOverdue: boolean;
  isExactRelink: boolean;
};

export type BillingInvoicePriorityQueueClassifierResult = {
  priorityTier?: number;
  reason?: string;
  isExactRelink?: boolean;
};

export type FundingAwardSubstantiationReadiness = "unavailable" | "substantiated" | "partial" | "none";

export type FundingAwardSubstantiationAwardLike = {
  current_handoff_revision_id?: string | null; latest_handoff_revision_id?: string | null;
  id?: string | null;
  project_id?: string | null;
};

export type FundingAwardSubstantiationMilestoneLike = {
  withdrawn?: "closed" | "rescinded";
  funding_award_id?: string | null;
  milestone_type?: string | null;
  status?: string | null;
};

export type FundingAwardSubstantiationSubmittalLike = {
  funding_award_id?: string | null;
  project_id?: string | null;
  submitted_at?: string | null;
};

/** One current condition of a managed award, with what fulfilled it. */
export type ManagedAwardOccurrence = {
  award_id: string;
  revision_id: string;
  submittal_status: string | null;
  submitted_at: string | null;
  fulfillment_evidence: string | null;
  milestone_status?: string | null;
  actual_date?: string | null;
};

export type FundingAwardSubstantiationSummary = {
  obligationMilestoneStatus: string | null;
  milestoneCount: number;
  submittalCount: number;
  /** Submittals on the award's project that name no award while the project has several. Present only when there are some. */
  unlinkedSubmittalCount?: number;
  latestSubmittalAt: string | null;
  readiness: FundingAwardSubstantiationReadiness;
};

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Round to the cent. Exported so every module that accumulates invoice money
 * rounds at the same points and the totals on two surfaces agree exactly.
 */
export const roundCurrencyAmount = roundCurrency;

export function parseCurrencyAmount(value: number | string | null | undefined): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

/**
 * Worked in decimal digits and rounded half up, as `reimbursement_request_net` does. Binary
 * multiplication puts 10% of 1,280.15 a hair under 128.015, a cent less than the database holds.
 */
export function computeRetentionAmount(amount: number, retentionPercent: number): number {
  const gross = parseExactDecimal(amount);
  const percent = parseExactDecimal(retentionPercent);
  if (!gross || !percent || gross.units <= BigInt(0) || percent.units <= BigInt(0)) return 0;
  const exact = { units: gross.units * percent.units, scale: gross.scale + percent.scale + BigInt(2), negative: false };
  return Number(decimalUnitsAtScale(exact, 2, true)) / 100;
}

/**
 * How much of this invoice the funder is withholding as retention.
 *
 * The precedence — an explicit `retention_amount` when it is positive, the
 * percentage otherwise — is the one `computeNetInvoiceAmount` has always
 * applied; it is extracted here so the withheld amount and the net amount can
 * never be computed from two different rules. Without it, a ledger reporting
 * "retention held" beside "paid to date" would be doing that arithmetic a
 * second time.
 *
 * Clamped into `[0, max(0, gross)]` so the identity the ledger relies on holds
 * for every row the schema permits (`amount >= 0` and `retention_amount >= 0`
 * are CHECKed independently, so a retention larger than the invoice is
 * storable):
 *
 *     computeNetInvoiceAmount(a, ra, rp) === round2(max(0, a) - computeInvoiceRetentionWithheld(a, ra, rp))
 *
 * A worksheet that printed gross, retention and net from an unclamped
 * retention would show three numbers that do not add up.
 */
export function computeInvoiceRetentionWithheld(
  amountInput: number | string | null | undefined,
  retentionAmountInput?: number | string | null,
  retentionPercentInput?: number | string | null
): number {
  const amount = Math.max(0, parseCurrencyAmount(amountInput));
  const explicitRetentionAmount = parseCurrencyAmount(retentionAmountInput);

  if (explicitRetentionAmount > 0) {
    return roundCurrency(Math.min(explicitRetentionAmount, amount));
  }

  return computeRetentionAmount(amount, parseCurrencyAmount(retentionPercentInput));
}

export function computeNetInvoiceAmount(
  amountInput: number | string | null | undefined,
  retentionAmountInput?: number | string | null,
  retentionPercentInput?: number | string | null
): number {
  const amount = parseCurrencyAmount(amountInput);
  const explicitRetentionAmount = parseCurrencyAmount(retentionAmountInput);

  if (explicitRetentionAmount > 0) {
    return roundCurrency(Math.max(0, amount - explicitRetentionAmount));
  }

  const retentionPercent = parseCurrencyAmount(retentionPercentInput);
  return roundCurrency(Math.max(0, amount - computeRetentionAmount(amount, retentionPercent)));
}

/** In review, submitted or approved for payment: sent on its way and not yet settled. */
export function isOutstandingStatus(status: string): boolean {
  return ["internal_review", "submitted", "approved_for_payment"].includes(status);
}

export function invoiceNeedsAwardRelink(status: string, fundingAwardId: string | null | undefined) {
  return !fundingAwardId && status !== "paid" && status !== "rejected";
}

/**
 * A request that is approved for payment or paid counts toward its award's
 * paid coverage, so it can no longer be unlinked or moved to another award
 * (KI-2026-11-17-011). A request with no award yet can still be linked.
 */
export function invoiceAwardLinkIsFixed(status: string | null | undefined, fundingAwardId: string | null | undefined): boolean {
  return Boolean(fundingAwardId) && (status === "approved_for_payment" || status === "paid");
}

/** The one sentence a planner reads when that link is refused. */
export function fixedAwardLinkMessage(status: string | null | undefined): string {
  return `This request is ${status === "paid" ? "paid" : "approved for payment"}, so it stays on its award.`;
}

function hasReliableIdentifier(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0 && value === value.trim();
}

export function isActiveInvoiceStatus(status: string | null | undefined): boolean {
  return status === "draft" || isOutstandingStatus(status ?? "");
}

/** Keep the same closure and retained-terms information at every invoice entry point. */
export function invoiceAwardOption(award: {
  id: string;
  title: string;
  project_id: string | null;
  spending_status: string | null;
  closure_basis?: string | null;
} & Pick<ComparableAward, "latest_handoff_revision_id" | "current_handoff_revision_id" | "current_terms">) {
  const managed = Boolean(award.latest_handoff_revision_id || award.current_handoff_revision_id);
  return {
    id: award.id,
    title: award.title,
    projectId: award.project_id,
    spendingStatus: award.spending_status,
    closureBasis: award.closure_basis,
    // Missing columns cannot establish that a historical closure is unmanaged.
    managed: award.latest_handoff_revision_id === null && award.current_handoff_revision_id === null
      ? false : managed || undefined,
    rescinded: isRescindedAward(award),
  };
}

/** A project suggestion for review, without establishing cost or legal eligibility. */
export function resolveExactBillingInvoiceAwardMatch<
  TInvoice extends BillingInvoiceLinkageRecordLike & { project_id?: string | null },
  TAward extends { id: string; project_id?: string | null; spending_status?: string | null } & Pick<ComparableAward, "current_handoff_revision_id" | "current_terms">
>(invoice: TInvoice, invoices: TInvoice[], fundingAwards: TAward[]): TAward | null {
  if (
    !hasReliableIdentifier(invoice.id) ||
    !hasReliableIdentifier(invoice.project_id) ||
    !isActiveInvoiceStatus(invoice.status) ||
    !invoiceNeedsAwardRelink(invoice.status ?? "", invoice.funding_award_id)
  ) {
    return null;
  }

  const projectUnlinkedInvoices = invoices.filter(
    (candidate) =>
      candidate.project_id === invoice.project_id &&
      invoiceNeedsAwardRelink(typeof candidate.status === "string" ? candidate.status : "draft", candidate.funding_award_id)
  );
  // Count every project award before checking status. A closed or unknown second
  // award still prevents inferring which award belongs to the invoice.
  const projectFundingAwards = fundingAwards.filter((award) => award.project_id === invoice.project_id);

  if (
    projectUnlinkedInvoices.length !== 1 ||
    projectUnlinkedInvoices[0]?.id !== invoice.id ||
    !isActiveInvoiceStatus(projectUnlinkedInvoices[0]?.status) ||
    projectFundingAwards.length !== 1
  ) {
    return null;
  }

  const award = projectFundingAwards[0];
  if (
    !hasReliableIdentifier(award.id) ||
    isRescindedAward(award) ||
    !["active", "not_started", "delayed"].includes(award.spending_status ?? "")
  ) {
    return null;
  }

  return award;
}

/** Assistant actions need an explicitly unlinked dollar request with no retained terms.
 * Keep all project rows in the match so even a closed second award prevents a guess. */
export function resolveOrdinaryInvoiceAwardRelink<
  TInvoice extends ManagedInvoice & { id: string; project_id: string | null },
  TAward extends ComparableAward & { id: string; project_id: string | null },
>(projectId: string, awards: TAward[], invoices: TInvoice[]) {
  if (awards.some(row => row.project_id !== projectId) || invoices.some(row => row.project_id !== projectId)) return null;
  const invoice = invoices.find(row => row.funding_award_id === null && isActiveInvoiceStatus(row.status));
  if (!invoice || invoice.award_handoff_revision_id !== null || invoice.handoff_applicable_revision_id !== null
    || invoice.currency_code === undefined || !isOrdinaryUsdRequest(invoice)) return null;
  const award = resolveExactBillingInvoiceAwardMatch(invoice, invoices, awards);
  if (!award || award.latest_handoff_revision_id !== null || award.current_handoff_revision_id !== null
    || award.currency_code !== null) return null;
  return { invoice, award };
}

/** Use the queue's clock so the suggestion tier and overdue flag agree. */
export function classifyBillingInvoiceAwardSuggestion<
  TInvoice extends BillingInvoiceLinkageRecordLike & { project_id?: string | null },
  TAward extends { id: string; project_id?: string | null; spending_status?: string | null; title?: string | null } & Pick<ComparableAward, "current_handoff_revision_id" | "current_terms">
>(
  invoice: TInvoice,
  invoices: TInvoice[],
  fundingAwards: TAward[],
  nowInput: Date | string,
  calendar: WorkspaceCalendar | null
): BillingInvoicePriorityQueueClassifierResult | null {
  const award = resolveExactBillingInvoiceAwardMatch(invoice, invoices, fundingAwards);
  if (!award) return null;

  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const overdue = isInvoiceOverdue(invoice.status, invoice.due_date, now, calendar);
  const outstanding = isOutstandingStatus(invoice.status ?? "");
  const title = award.title?.trim() || "The award";
  const invoiceReason = overdue
    ? "This overdue invoice is the only active unlinked invoice on the project."
    : outstanding
      ? "This invoice is the only active unlinked invoice on the project and is still in review or payment flow."
      : "This invoice is the only active unlinked invoice on the project.";

  return {
    priorityTier: overdue ? 0.5 : outstanding ? 1.5 : 2.5,
    reason: `Review a possible award link: ${title} is the only award recorded on this project and has an open spending status. ${invoiceReason}`,
    isExactRelink: true,
  };
}

/** Pass the workspace calendar wherever an overdue figure is shown: it decides when a due day has ended. */
export function summarizeBillingInvoiceRecords(
  records: BillingInvoiceRecordLike[] | null | undefined,
  nowInput: Date | string = new Date(),
  calendar: WorkspaceCalendar | null = null
): BillingInvoiceSummary {
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);

  if (records?.some((r) => !isOrdinaryUsdRequest(r))) {
    return { totalCount:records.length,draftCount:records.filter((r) => r.status==='draft').length,submittedCount:records.filter((r) => isOutstandingStatus(r.status ?? '')).length,paidCount:records.filter((r) => r.status==='paid').length,overdueCount:records.filter((r) => isInvoiceOverdue(r.status,r.due_date,now,calendar)).length,rejectedCount:records.filter((r) => r.status==='rejected').length,
      overdueNetAmount:Number.NaN,totalNetAmount:Number.NaN,claimedNetAmount:Number.NaN,claimedGrossAmount:Number.NaN,outstandingNetAmount:Number.NaN,paidNetAmount:Number.NaN,draftNetAmount:Number.NaN,rejectedNetAmount:Number.NaN };
  }
  return (records ?? []).reduce<BillingInvoiceSummary>(
    (summary, record) => {
      const status = typeof record.status === "string" ? record.status : "draft";
      const netAmount = computeNetInvoiceAmount(record.amount, record.retention_amount, record.retention_percent);
      // `max(0, amount)` is the same clamp `computeNetInvoiceAmount` applies, so
      // gross − retention === net holds row by row. Deriving gross any other way
      // would let a worksheet print three numbers that do not add up.
      const grossAmount = roundCurrency(Math.max(0, parseCurrencyAmount(record.amount)));

      summary.totalCount += 1;
      summary.totalNetAmount = roundCurrency(summary.totalNetAmount + netAmount);

      if (status === "draft") {
        summary.draftCount += 1;
        summary.draftNetAmount = roundCurrency(summary.draftNetAmount + netAmount);
      }

      if (status === "paid") {
        summary.paidCount += 1;
        summary.paidNetAmount = roundCurrency(summary.paidNetAmount + requestPaidAmount(record));
      }

      if (isOutstandingStatus(status)) {
        summary.submittedCount += 1;
        summary.outstandingNetAmount = roundCurrency(summary.outstandingNetAmount + netAmount);
      }

      if (isClaimedInvoiceStatus(status)) {
        summary.claimedNetAmount = roundCurrency(summary.claimedNetAmount + netAmount);
        summary.claimedGrossAmount = roundCurrency(summary.claimedGrossAmount + grossAmount);
      }

      if (status === "rejected") {
        summary.rejectedCount += 1;
        summary.rejectedNetAmount = roundCurrency(summary.rejectedNetAmount + netAmount);
      }

      if (isInvoiceOverdue(status, record.due_date, now, calendar)) {
        summary.overdueCount += 1;
        summary.overdueNetAmount = roundCurrency(summary.overdueNetAmount + netAmount);
      }

      return summary;
    },
    {
      totalCount: 0,
      draftCount: 0,
      submittedCount: 0,
      paidCount: 0,
      overdueCount: 0,
      overdueNetAmount: 0,
      totalNetAmount: 0,
      claimedNetAmount: 0,
      claimedGrossAmount: 0,
      outstandingNetAmount: 0,
      paidNetAmount: 0,
      draftNetAmount: 0,
      rejectedCount: 0,
      rejectedNetAmount: 0,
    }
  );
}

/**
 * Committed award dollars a workspace or project may still claim.
 *
 * Extracted because it had two definitions in two callers — the grants page and
 * `buildProjectFundingStackSummary` — and BOTH subtracted `totalNetAmount`,
 * which counts claims the funder REFUSED. A rejected $64,000 invoice therefore
 * removed $64,000 from what an agency believed it could still invoice, in the
 * one direction of error that causes an award to lapse unspent. Drafts are
 * excluded for the same reason from the other side: nothing has been asked of
 * anyone yet, so those dollars are still claimable.
 *
 * SUBTRACTS GROSS, NOT NET, and that was the second half of the same defect.
 * Retention is withheld from PAYMENT, not from the claim: it has been invoiced
 * already and is released at close-out, so it is not billable again as new
 * work. Subtracting the net counted the funder's withholding as still
 * claimable — on a $500,000 award with one paid $200,000 invoice at 10%
 * retention, this line read $320,000 "still not yet invoiced" while the award's
 * own ledger read $300,000 "not yet claimed", on the SAME panel. Two money
 * figures for one authorization, disagreeing by exactly the retention, in the
 * direction that overstates remaining billing authority.
 * `AwardDrawdownLedger.remainingAuthorized` has always used gross; this now
 * agrees with it by construction rather than by coincidence.
 *
 * Clamped at zero deliberately. This is a PORTFOLIO figure spanning many
 * awards, where a negative would be a meaningless mixture; per award,
 * `AwardDrawdownLedger.remainingAuthorized` is unclamped so that an over-claim
 * against a single authorization stays visible.
 */
export function uninvoicedCommittedAwardAmount(
  committedAwardAmount: number,
  summary: Pick<BillingInvoiceSummary, "claimedGrossAmount">
): number {
  return Math.max(roundCurrency(committedAwardAmount - summary.claimedGrossAmount), 0);
}

/**
 * Uninvoiced and over-claimed dollars summed award by award (KI-2026-11-16-133).
 *
 * `uninvoicedCommittedAwardAmount` nets one total against another, so one
 * award's over-claim hid another award's unclaimed balance: a $200,000 award
 * with $95,000 unclaimed beside a $10,000 award over-claimed by $241,300 read
 * "Uninvoiced $0.00". Here each award contributes `max(0, ceiling - claimed)`
 * to the uninvoiced figure and `max(0, claimed - ceiling)` to its own
 * over-claimed figure, with claimed meaning gross over the claimed statuses,
 * the drawdown ledger's definition. A request is counted only on the award it
 * is linked to; requests on awards outside `awards` are ignored.
 */
export function awardBalancesByAward(
  awards: Array<{ id: string; awarded_amount?: number | string | null }>,
  invoices: Array<Pick<BillingInvoiceLinkageRecordLike, "funding_award_id" | "status" | "amount">>
): { uninvoicedAmount: number; overClaimedAmount: number; overClaimedAwardCount: number } {
  const claimedByAward = new Map<string, number>();
  for (const invoice of invoices) {
    if (!invoice.funding_award_id || !isClaimedInvoiceStatus(typeof invoice.status === "string" ? invoice.status : "draft")) continue;
    const gross = roundCurrency(Math.max(0, parseCurrencyAmount(invoice.amount)));
    claimedByAward.set(invoice.funding_award_id, roundCurrency((claimedByAward.get(invoice.funding_award_id) ?? 0) + gross));
  }
  let uninvoicedAmount = 0;
  let overClaimedAmount = 0;
  let overClaimedAwardCount = 0;
  for (const award of awards) {
    const remaining = roundCurrency(parseCurrencyAmount(award.awarded_amount) - (claimedByAward.get(award.id) ?? 0));
    if (remaining >= 0) {
      uninvoicedAmount = roundCurrency(uninvoicedAmount + remaining);
    } else {
      overClaimedAmount = roundCurrency(overClaimedAmount - remaining);
      overClaimedAwardCount += 1;
    }
  }
  return { uninvoicedAmount, overClaimedAmount, overClaimedAwardCount };
}

export function summarizeBillingInvoiceLinkage(
  records: BillingInvoiceLinkageRecordLike[] | null | undefined,
  nowInput: Date | string = new Date(),
  calendar: WorkspaceCalendar | null = null
): BillingInvoiceLinkageSummary {
  const linkedRecords = (records ?? []).filter((record) => Boolean(record.funding_award_id));
  const unlinkedRecords = (records ?? []).filter((record) => !record.funding_award_id);
  const linkedSummary = summarizeBillingInvoiceRecords(linkedRecords, nowInput, calendar);
  const unlinkedSummary = summarizeBillingInvoiceRecords(unlinkedRecords, nowInput, calendar);

  return {
    linkedCount: linkedSummary.totalCount,
    unlinkedCount: unlinkedSummary.totalCount,
    linkedNetAmount: linkedSummary.totalNetAmount,
    unlinkedNetAmount: unlinkedSummary.totalNetAmount,
    unlinkedClaimedNetAmount: unlinkedSummary.claimedNetAmount,
    linkedPaidNetAmount: linkedSummary.paidNetAmount,
    unlinkedPaidNetAmount: unlinkedSummary.paidNetAmount,
    linkedOverdueCount: linkedSummary.overdueCount,
    unlinkedOverdueCount: unlinkedSummary.overdueCount,
    linkedOverdueNetAmount: linkedSummary.overdueNetAmount,
    unlinkedOverdueNetAmount: unlinkedSummary.overdueNetAmount,
  };
}

/**
 * What backs each award. A submittal that names an award backs that award only.
 * One that names none backs its project's award when the project has exactly
 * one; with several, nothing says which award it belongs to, so it is counted
 * apart and never supports a badge. `awards` must therefore be every award on
 * those projects, and `submittals` must carry `funding_award_id`.
 */
export function summarizeAwardSubstantiation({
  awards,
  milestones,
  submittals,
  managedOccurrences,
}: {
  awards: FundingAwardSubstantiationAwardLike[] | null | undefined;
  managedOccurrences?: ManagedAwardOccurrence[];
  milestones?: FundingAwardSubstantiationMilestoneLike[] | null;
  submittals?: FundingAwardSubstantiationSubmittalLike[] | null;
}): Map<string, FundingAwardSubstantiationSummary> {
  const summaries = new Map<string, FundingAwardSubstantiationSummary>();
  const milestoneRecords = milestones ?? [];
  const submittalRecords = submittals ?? [];
  const awardCountByProject = new Map<string, number>();
  for (const { project_id: projectId } of awards ?? []) {
    if (projectId) awardCountByProject.set(projectId, (awardCountByProject.get(projectId) ?? 0) + 1);
  }

  for (const award of awards ?? []) {
    if (!award.id) {
      continue;
    }

    const awardMilestones = milestoneRecords.filter((milestone) => milestone.funding_award_id === award.id);
    const obligation = awardMilestones.find((milestone) => milestone.milestone_type === "obligation");
    const milestoneCount = awardMilestones.length;
    const obligationMilestoneStatus = obligation?.withdrawn === "closed" ? "award closed"
      : obligation?.withdrawn === "rescinded" ? "award rescinded" : obligation?.status ?? null;

    if (award.latest_handoff_revision_id) {
      const current = (managedOccurrences ?? []).filter((o) => o.award_id === award.id && o.revision_id === award.current_handoff_revision_id);
      const fulfilled = current.filter((o) => ((o.submittal_status === "accepted" && o.submitted_at)
        || (o.milestone_status === "complete" && o.actual_date)) && o.fulfillment_evidence?.trim());
      summaries.set(award.id, {
        obligationMilestoneStatus, milestoneCount,
        submittalCount: fulfilled.length,
        latestSubmittalAt: fulfilled.map((o) => o.submitted_at).filter(Boolean).sort().at(-1) ?? null,
        readiness: !managedOccurrences ? "unavailable" : !fulfilled.length ? "none"
          : fulfilled.length === current.length ? "substantiated" : "partial",
      });
      continue;
    }
    const unlinkedSubmittals = submittalRecords.filter(
      (submittal) => !submittal.funding_award_id && Boolean(award.project_id) && submittal.project_id === award.project_id
    );
    const onlyAwardOnProject = awardCountByProject.get(award.project_id ?? "") === 1;
    const awardSubmittals = submittalRecords
      .filter((submittal) => submittal.funding_award_id === award.id)
      .concat(onlyAwardOnProject ? unlinkedSubmittals : []);

    let latestSubmittalAt: string | null = null;
    let latestSubmittalAtMs = Number.NEGATIVE_INFINITY;
    for (const submittal of awardSubmittals) {
      if (!submittal.submitted_at) {
        continue;
      }
      const submittedAtMs = new Date(submittal.submitted_at).getTime();
      if (Number.isNaN(submittedAtMs) || submittedAtMs <= latestSubmittalAtMs) {
        continue;
      }
      latestSubmittalAt = submittal.submitted_at;
      latestSubmittalAtMs = submittedAtMs;
    }

    const submittalCount = awardSubmittals.length;
    const readiness: FundingAwardSubstantiationReadiness =
      milestoneCount > 0 && submittalCount > 0
        ? "substantiated"
        : milestoneCount > 0 || submittalCount > 0
          ? "partial"
          : "none";

    summaries.set(award.id, {
      obligationMilestoneStatus,
      milestoneCount,
      submittalCount,
      ...(!onlyAwardOnProject && unlinkedSubmittals.length > 0 ? { unlinkedSubmittalCount: unlinkedSubmittals.length } : {}),
      latestSubmittalAt,
      readiness,
    });
  }

  return summaries;
}

export function filterBillingInvoiceRecordsByLinkage<T extends BillingInvoiceLinkageRecordLike>(
  records: T[] | null | undefined,
  filter: BillingInvoiceLinkageFilter
): T[] {
  const items = records ?? [];

  if (filter === "linked") {
    return items.filter((record) => Boolean(record.funding_award_id));
  }

  if (filter === "unlinked") {
    return items.filter((record) => !record.funding_award_id);
  }

  return items;
}

export function filterBillingInvoiceRecordsByOverdueStatus<T extends BillingInvoiceRecordLike>(
  records: T[] | null | undefined,
  filter: BillingInvoiceOverdueFilter,
  calendar: WorkspaceCalendar | null,
  nowInput: Date | string = new Date()
): T[] {
  const items = records ?? [];

  if (filter !== "overdue") {
    return items;
  }

  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  return items.filter((record) => isInvoiceOverdue(record.status, record.due_date, now, calendar));
}

function priorityTierForRecord(record: BillingInvoiceLinkageRecordLike, now: Date, calendar: WorkspaceCalendar | null): number {
  const status = typeof record.status === "string" ? record.status : "draft";
  const linked = Boolean(record.funding_award_id);
  const overdue = isInvoiceOverdue(status, record.due_date, now, calendar);
  const outstanding = isOutstandingStatus(status);

  if (!linked && overdue) return 1;
  if (!linked && outstanding) return 2;
  if (!linked) return 3;
  if (linked && overdue) return 4;
  if (linked && outstanding) return 5;
  return 6;
}

function priorityReasonForTier(tier: number): string {
  switch (tier) {
    case 1:
      return "Overdue, with no award linked.";
    case 2:
      return "In review or awaiting payment, with no award linked.";
    case 3:
      return "No award linked yet.";
    case 4:
      return "Past its due date. Check where it stands.";
    case 5:
      return "In review or awaiting payment.";
    default:
      return "Not sent yet.";
  }
}

function parseDateValue(dateInput: string | null | undefined): number {
  if (!dateInput) return Number.POSITIVE_INFINITY;
  const parsed = new Date(dateInput);
  return Number.isNaN(parsed.getTime()) ? Number.POSITIVE_INFINITY : parsed.getTime();
}

/** Follow-ups exclude settled history; classifiers retain the full scoped register as match context. */
export function buildBillingInvoicePriorityQueue<T extends BillingInvoiceLinkageRecordLike>(
  records: T[] | null | undefined,
  options: {
    calendar: WorkspaceCalendar | null;
    now?: Date | string;
    limit?: number;
    classifyRecord?: (record: T, records: T[], now: Date) => BillingInvoicePriorityQueueClassifierResult | null | undefined;
  }
): BillingInvoicePriorityQueueEntry<T>[] {
  const items = records ?? [];
  const nowInput = options.now ?? new Date();
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const limit = options.limit ?? 3;
  const { calendar } = options;

  return items
    .filter((record) => record.status !== "paid" && record.status !== "rejected")
    .map((record) => {
      const status = typeof record.status === "string" ? record.status : "draft";
      const isLinked = Boolean(record.funding_award_id);
      const isOutstanding = isOutstandingStatus(status);
      const overdue = isInvoiceOverdue(status, record.due_date, now, calendar);
      const netAmount = computeNetInvoiceAmount(record.amount, record.retention_amount, record.retention_percent);
      const basePriorityTier = priorityTierForRecord(record, now, calendar);
      const classified = options.classifyRecord?.(record, items, now) ?? null;
      const priorityTier = classified?.priorityTier ?? basePriorityTier;

      return {
        record,
        netAmount,
        priorityTier,
        reason: classified?.reason ?? priorityReasonForTier(priorityTier),
        isLinked,
        isOutstanding,
        isOverdue: overdue,
        isExactRelink: classified?.isExactRelink ?? false,
      };
    })
    .sort((left, right) => {
      if (left.priorityTier !== right.priorityTier) {
        return left.priorityTier - right.priorityTier;
      }

      if (left.netAmount !== right.netAmount) {
        return right.netAmount - left.netAmount;
      }

      const dueDateDelta = parseDateValue(left.record.due_date) - parseDateValue(right.record.due_date);
      if (dueDateDelta !== 0) {
        return dueDateDelta;
      }

      return 0;
    })
    .slice(0, Math.max(0, limit));
}
