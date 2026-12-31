import { z } from "zod";
import type { CloseoutReview } from "@/lib/grants/award-closeout-review";
import { isOrdinaryUsdAward } from "@/lib/grants/award-handoff";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requestDate } from "@/lib/invoicing/request-date-schema";
import { RECEIPT_ENTRY_NOTICE } from "@/lib/invoicing/receipt-entry";

import {
  runFundingAwardCloseoutCommand,
  type FundingAwardCloseoutEvent,
} from "@/lib/grants/award-handoff-server";
import {
  isOrdinaryUsdRequest,
  REQUEST_RECEIPT_COLUMNS,
  requestRetentionHeld,
  parseCurrencyAmount,
  summarizeBillingInvoiceRecords,
  type BillingInvoiceSummary,
} from "@/lib/invoicing/invoice-records";
import { moneyCents, moneyFromCents, moneyTextFromCents } from "@/lib/money/optional-amount";
import { formatCurrency } from "@/lib/grants/award-currency";
import { rebuildProjectRtpPosture } from "@/lib/projects/rtp-posture-writeback";
import { loadWorkspaceCalendar, todayIn, todayInWorkspace, timeZoneInputLabel, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { FUNDING_AWARD_CLOSED_SPENDING_STATUS } from "@/lib/programs/catalog";

/**
 * ONE DEFINITION OF WHAT CLOSING AN AWARD MEANS, shared by the two routes that
 * can do it: `POST /api/funding-awards/[awardId]/closeout` and the `PATCH` on
 * the award itself.
 *
 * WHY THIS MODULE EXISTS. Close-out is not a status change. It is a contract:
 * paid invoices must cover the awarded amount, the award is marked fully spent
 * WITH the basis on which it was closed, a close-out milestone is filed on the
 * project, and the project's RTP funding posture is rebuilt so every surface
 * that reports on this project's funding agrees with the change. When PATCH was
 * added, the alternative was to re-implement the coverage arithmetic there —
 * which is how two paths end up disagreeing about whether the same award is
 * covered, and how one of them ends up skipping the milestone. Both routes call
 * the two functions below instead, so there is exactly one answer to "is this
 * covered" and exactly one act of closing.
 *
 * The ordinary award command checks paid coverage and the ceiling under lock.
 * Older callers cannot close an award financially once a request has deposit
 * history. Awards with conditions use the separate managed command.
 */

/**
 * A funding-award row, in the shape the close-out needs it. Selected through the
 * caller's own client, so having one in hand already proves the caller can see
 * the row.
 */
export type CloseableFundingAward = {
  id: string;
  workspace_id: string;
  project_id: string;
  title: string;
  latest_handoff_revision_id?: string|null; current_handoff_revision_id?:string|null; currency_code?:string|null;
  awarded_amount: number | string | null;
  spending_status: string | null;
  updated_at?: string;
  /** Selected by `CLOSEABLE_FUNDING_AWARD_COLUMNS`; other readers may not ask for it. */
  match_amount?: number | string | null;
  obligation_due_at?: string | null;
  obligated_on?: string | null;
  /**
   * Optional in the type even though the schema's coherence CHECK guarantees it
   * is set on every closed award, because whether it ARRIVES depends on the
   * caller's `.select()` — the routes here always ask for it via
   * `CLOSEABLE_FUNDING_AWARD_COLUMNS`, but the page-level reads that feed the
   * grants surfaces choose their own column lists. Readers must treat a missing
   * basis as "not known", never as "earned".
   *
   * Note what this optionality does NOT buy: it is not tolerance for a database
   * without 20260729000001 applied. A `.select()` naming a column the table
   * lacks fails outright at PostgREST, so this code REQUIRES the migration —
   * ship it first.
   */
  closure_basis?: string | null;
  closed_at?: string | null;
  reopened_at?: string | null;
};

/** The columns every read of an award-for-closure must select. */
export const CLOSEABLE_FUNDING_AWARD_COLUMNS =
  "id, workspace_id, project_id, title, latest_handoff_revision_id, current_handoff_revision_id, currency_code, awarded_amount, match_amount, match_posture, risk_flag, notes, spending_status, obligation_due_at, expenditure_deadline_at, closure_basis, closed_at, closed_by, closure_note, closure_released_amount, obligated_on, reopened_at, reopened_by, reopen_reason, created_at, updated_at";

/** The project milestone that mirrors an award's obligation deadline: one per award, enforced by the database. */
export function obligationMilestoneRow(input: {
  projectId: string;
  awardId: string;
  awardTitle: string;
  targetDate: string | null;
  obligatedOn: string | null;
  userId: string;
}) {
  return {
    project_id: input.projectId,
    funding_award_id: input.awardId,
    title: `Obligation: ${input.awardTitle}`,
    summary: "Auto-generated from funding award obligation deadline.",
    milestone_type: "obligation",
    phase_code: "programming",
    // An award already obligated has met this deadline.
    status: input.obligatedOn ? "complete" : "scheduled",
    target_date: input.targetDate,
    ...(input.obligatedOn ? { actual_date: input.obligatedOn } : {}),
    created_by: input.userId,
  };
}

export type FundingAwardAuditLogger = {
  info: (event: string, context?: Record<string, unknown>) => void;
  warn: (event: string, context?: Record<string, unknown>) => void;
  error: (event: string, context?: Record<string, unknown>) => void;
};

/** The subset of the Supabase client these functions use. */
export type FundingAwardClosureSupabaseLike = Pick<SupabaseClient, "from">;

export function toFundingAwardNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? "0"));
  return Number.isFinite(parsed) ? parsed : 0;
}

export type CloseoutInvoiceCoverageBreakdown = {
  paidCount: number;
  paidAmount: number;
  activeCount: number;
  activeAmount: number;
  draftCount: number;
  draftAmount: number;
};

export type FundingAwardCloseoutCoverage = {
  awardedAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  coverageRatio: number;
  retentionHeld: number;
  invoiceStatusBreakdown: CloseoutInvoiceCoverageBreakdown;
};

/** Held retention is claimed money, until the funder settles it. */
export function fundingAwardRetentionRefusal(coverage: FundingAwardCloseoutCoverage) {
  return {
    code: "retention_held",
    error: "Close-out is blocked by held retention on paid requests",
    details: `${formatCurrency(coverage.retentionHeld)} remains held on paid requests. The gross claim already includes this money. ${RECEIPT_ENTRY_NOTICE ?? "Record released retention on the original request."} Keep the award open. Do not remove retention or create another claim for it.`,
    retentionHeld: coverage.retentionHeld,
    coverage,
  };
}

/**
 * The three buckets a close-out refusal explains itself with, read off the
 * invoicing module's own summary of the same rows rather than re-derived here.
 *
 * This was a second, hand-rolled pass over the invoices, and it was wrong twice.
 * It bucketed on the status `"approved"`, which `billing_invoice_records` has
 * never permitted — the column's CHECK constraint allows
 * `draft | internal_review | submitted | approved_for_payment | paid | rejected`
 * — so every approved-for-payment invoice fell through to the residual bucket
 * and was reported back to the planner as money that had not even been submitted
 * for payment. And it valued each row as `net_amount ?? amount` while the
 * coverage figure printed beside it came from `computeNetInvoiceAmount`.
 * `net_amount` is a plain stored column with a `DEFAULT 0`, not a generated one:
 * any row written by something other than the invoicing composer can carry a
 * zero there, and the same invoice would then be worth $0 in the breakdown and
 * its full retention-net value in the coverage figure — two different amounts
 * for one planner's money, in one response.
 *
 * Deriving both from `summarizeBillingInvoiceRecords` makes that class of
 * disagreement impossible: the breakdown's paid bucket IS the coverage figure,
 * and "in the payment flow" means here exactly what it means on /grants,
 * /invoicing and the project funding lane.
 *
 * Approved-for-payment sits with the in-flight invoices rather than the paid
 * ones because the agency has not been reimbursed yet — a funder's approval is a
 * promise, not a deposit, and counting it as paid would let an award close on
 * money that never arrived. Rejected invoices are in no bucket at all, so the
 * three counts deliberately need not add up to every invoice linked to the
 * award: a rejected invoice is not money in this pipeline and never will be.
 */
function buildCloseoutInvoiceCoverageBreakdown(
  summary: BillingInvoiceSummary
): CloseoutInvoiceCoverageBreakdown {
  return {
    paidCount: summary.paidCount,
    paidAmount: summary.paidNetAmount,
    // `submittedCount` is the summary's count of the outstanding triad
    // (internal review / submitted / approved for payment), incremented in the
    // same branch as `outstandingNetAmount`, so the count and the amount can
    // never describe different sets of rows.
    activeCount: summary.submittedCount,
    activeAmount: summary.outstandingNetAmount,
    draftCount: summary.draftCount,
    draftAmount: summary.draftNetAmount,
  };
}

export type FundingAwardCoverageEvaluation =
  | { outcome: "read_failed"; message: string; code: string | null }
  | FundingAwardClosureRefusal
  | {
      outcome: "evaluated";
      /** Paid covers a positive ceiling, with no open requests or held retention. */
      earned: boolean;
      /** Paid is below a positive ceiling, with no open requests or held retention. */
      reconcilable: boolean;
      openCount: number;
      hasReceiptHistory: boolean;
      coverage: FundingAwardCloseoutCoverage;
    };

// The computed field always returns an array, including for a legacy payment.
// A missing projection cannot certify that the award has no deposit history.
const receiptAmount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const receiptHistory = z.array(z.object({
  id: z.string().min(1),
  corrects: z.string().min(1).nullable(),
  withdrawn: z.boolean(),
  kind: z.enum(["payment", "retention"]),
  amount: receiptAmount,
  disallowed: receiptAmount,
}));

/**
 * Paid-coverage arithmetic, optionally checked against a verified calendar day.
 * Write routes enter through `evaluateFundingAwardFinancialCloseout`; a read-only
 * summary can compare money without certifying payment chronology.
 *
 * `earned` requires a positive awarded amount as well as full coverage, because
 * an award with no awarded amount recorded has no denominator: paid $0 of $0 is
 * arithmetically 100% and means nothing at all. The two refusals read
 * differently to the planner (see the close-out control), which is why the
 * coverage object carries both amounts rather than only the ratio.
 */
export async function evaluateFundingAwardCloseoutCoverage({
  supabase,
  award,
  calendarDate,
}: {
  supabase: FundingAwardClosureSupabaseLike;
  award: CloseableFundingAward;
  /** Supplied by the financial-close pre-check; read-only money summaries need no calendar. */
  calendarDate?: string;
}): Promise<FundingAwardCoverageEvaluation> {
  const { data: invoiceRows, error: invoiceError, count } = await supabase
    .from("billing_invoice_records")
    .select(`status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, paid_date, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" })
    .eq("workspace_id", award.workspace_id)
    .eq("funding_award_id", award.id);

  if (invoiceError) {
    return {
      outcome: "read_failed",
      message: invoiceError.message,
      code: invoiceError.code ?? null,
    };
  }

  if (!invoiceRows || count === null || count !== invoiceRows.length ||
      invoiceRows.some(row => !receiptHistory.safeParse(row.request_receipts).success)) {
    return {
      outcome: "read_failed",
      message: "The complete linked request set could not be verified; close-out totals are unavailable.",
      code: "incomplete_invoice_read",
    };
  }

  if (!isOrdinaryUsdAward(award) || !invoiceRows.every(isOrdinaryUsdRequest)) {
    return {
      outcome: "refused", status: 422,
      message: "The award and its linked requests cannot be compared in US dollars",
      detail: "Check the currency and conditions on the award and each request before closing this award.",
    };
  }

  if (calendarDate) {
    for (const invoice of invoiceRows) {
      // Older paid rows can have no recorded payment day. Do not invent one.
      if (invoice.status !== "paid" || invoice.paid_date == null) continue;
      if (
        !requestDate.safeParse(invoice.paid_date).success ||
        invoice.paid_date > calendarDate ||
        (invoice.invoice_date != null &&
          (!requestDate.safeParse(invoice.invoice_date).success || invoice.paid_date < invoice.invoice_date))
      ) {
        return {
          outcome: "refused",
          status: 422,
          message: "Close-out is blocked by a paid request's recorded dates",
          detail: "A payment date is invalid, after today on the workspace calendar or before its request date. Check the request and payment records before closing the award.",
        };
      }
    }
  }

  // One read of the rows, one set of money numbers. The stored `net_amount`
  // column is selected above for shape parity with the other invoice reads but
  // deliberately not trusted here: the summary recomputes net from `amount`
  // and the retention fields, which is the module's single definition of what
  // an invoice is worth.
  const invoiceSummary = summarizeBillingInvoiceRecords(invoiceRows ?? []);
  const awardedAmount = toFundingAwardNumber(award.awarded_amount);
  const paidAmount = invoiceSummary.paidNetAmount;
  const retentionHeldCents = invoiceRows.reduce<bigint>((total, invoice) => {
    if (invoice.status !== "paid") return total;
    // Follow the ledger's precedence and clamp legacy retention to gross.
    const held = Math.min(
      Math.max(0, parseCurrencyAmount(invoice.amount)),
      requestRetentionHeld(invoice)
    );
    return total + moneyCents(held);
  }, BigInt(0));
  const retentionHeld = Number(moneyFromCents(retentionHeldCents));

  // Draft, in internal review, submitted or approved for payment: the SQL
  // command refuses every close while any of these is linked.
  const openCount = invoiceSummary.draftCount + invoiceSummary.submittedCount;

  return {
    outcome: "evaluated",
    earned: awardedAmount > 0 && paidAmount >= awardedAmount && openCount === 0 && retentionHeldCents === BigInt(0),
    reconcilable: awardedAmount > 0 && paidAmount < awardedAmount && openCount === 0 && retentionHeldCents === BigInt(0),
    openCount,
    hasReceiptHistory: invoiceRows.some(row => row.request_receipts.length > 0),
    coverage: {
      awardedAmount,
      paidAmount,
      outstandingAmount: Math.max(awardedAmount - paidAmount, 0),
      coverageRatio: awardedAmount > 0 ? paidAmount / awardedAmount : 0,
      retentionHeld,
      invoiceStatusBreakdown: buildCloseoutInvoiceCoverageBreakdown(invoiceSummary),
    },
  };
}

type FundingAwardClosureRefusal = {
  outcome: "refused";
  status: 403 | 404 | 409 | 422 | 503;
  message: string;
  detail: string | null;
  closeoutReview?: CloseoutReview;
};

type CloseoutCalendar = { outcome: "calendar_ready"; calendarDate: string; calendarLabel: string };

export function financialCloseoutRefusal(act: FundingAwardClosureRefusal, coverage: FundingAwardCloseoutCoverage) {
  return {
    error: act.message, details: act.detail ?? undefined, coverage,
    ...(act.closeoutReview && { code: "closeout_review_required", closeoutReview: act.closeoutReview }),
  };
}

/** A financial close needs a readable calendar; an existing row may legitimately use UTC. */
async function loadFinancialCloseoutCalendar(
  supabase: FundingAwardClosureSupabaseLike,
  workspaceId: string,
  instant: Date
): Promise<CloseoutCalendar | FundingAwardClosureRefusal> {
  const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
  if (!verifiedCalendar(calendar)) {
    return {
      outcome: "refused",
      status: 503,
      message: "The workspace calendar could not be verified for close-out",
      detail: "No close-out was recorded. Reload the page. If the problem continues, ask a workspace owner or admin to check the time zone.",
    };
  }
  return {
    outcome: "calendar_ready",
    calendarDate: todayIn(calendar.timeZone, instant),
    calendarLabel: timeZoneInputLabel(calendar),
  };
}

/** Both ordinary write routes use one calendar day for payment evidence and the close command. */
export async function evaluateFundingAwardFinancialCloseout({
  supabase,
  award,
  now = () => new Date(),
}: {
  supabase: FundingAwardClosureSupabaseLike;
  award: CloseableFundingAward;
  now?: () => Date;
}): Promise<Exclude<FundingAwardCoverageEvaluation, { outcome: "evaluated" }> |
  (Extract<FundingAwardCoverageEvaluation, { outcome: "evaluated" }> & { calendarDate: string; calendarLabel: string })> {
  const calendar = await loadFinancialCloseoutCalendar(supabase, award.workspace_id, now());
  if (calendar.outcome === "refused") return calendar;
  const evaluation = await evaluateFundingAwardCloseoutCoverage({ supabase, award, calendarDate: calendar.calendarDate });
  if (evaluation.outcome === "refused") {
    return { ...evaluation, detail: `${evaluation.detail} Today is ${calendar.calendarDate} (${calendar.calendarLabel}).` };
  }
  return evaluation.outcome === "evaluated"
    ? { ...evaluation, calendarDate: calendar.calendarDate, calendarLabel: calendar.calendarLabel }
    : evaluation;
}

export type FundingAwardClosureActResult =
  | { outcome: "done"; result: Record<string, unknown> }
  | FundingAwardClosureRefusal;

/**
 * Close, reconcile, record an imported closure or reopen an ordinary award.
 * SQL files the first financial milestone on the workspace day. Imported
 * closures file none. Audit the returned figures because ordinary awards
 * keep no closure receipt. Rebuild posture through the caller's session.
 */
export async function actOnFundingAwardClosure({
  supabase,
  award,
  userId,
  event,
  note,
  reopenSpendingStatus,
  audit,
  now = () => new Date(),
  evaluation,
  closeoutReview,
}: {
  evaluation?: Extract<Awaited<ReturnType<typeof evaluateFundingAwardFinancialCloseout>>, { outcome: "evaluated" }>;
  closeoutReview?: CloseoutReview;
  supabase: FundingAwardClosureSupabaseLike;
  award: CloseableFundingAward;
  userId: string;
  event: FundingAwardCloseoutEvent;
  note: string | null;
  reopenSpendingStatus?: string | null;
  audit: FundingAwardAuditLogger;
  now?: () => Date;
}): Promise<FundingAwardClosureActResult> {
  let commandCalendarDate = evaluation?.calendarDate;
  const financialClose = (event === "earned_coverage" || event === "reconciled_with_balance") &&
    award.spending_status !== FUNDING_AWARD_CLOSED_SPENDING_STATUS;
  if (!commandCalendarDate && financialClose) {
    const calendar = await loadFinancialCloseoutCalendar(supabase, award.workspace_id, now());
    if (calendar.outcome === "refused") return calendar;
    commandCalendarDate = calendar.calendarDate;
  }
  if (!commandCalendarDate) {
    const calendar = await todayInWorkspace(supabase, award.workspace_id, now());
    if (calendar.readError) {
      audit.warn("funding_award_closeout_calendar_unreadable", { awardId: award.id, message: calendar.readError });
    }
    commandCalendarDate = calendar.today;
  }
  let reviewed: { paid: string; ceiling: string } | undefined;
  if (financialClose) {
    if (!evaluation) {
      return { outcome: "refused", status: 409, message: "Review the award amounts before closing.", detail: null };
    }
    reviewed = {
      paid: moneyTextFromCents(moneyCents(evaluation.coverage.paidAmount)),
      ceiling: moneyTextFromCents(moneyCents(evaluation.coverage.awardedAmount)),
    };
    // A fresh read by this server is not evidence that the browser saw it.
    // Check any supplied confirmation even if the last request has been unlinked.
    if (closeoutReview
      ? closeoutReview.awardId !== award.id || closeoutReview.basis !== event ||
        closeoutReview.paid !== reviewed.paid || closeoutReview.ceiling !== reviewed.ceiling
      : evaluation.hasReceiptHistory) {
      return {
        outcome: "refused", status: 409, detail: null,
        message: closeoutReview
          ? "The close-out figures changed. Review the current amounts and check your note."
          : "Review the deposit and award amounts before closing. Reload the page if you cannot see them.",
        closeoutReview: { awardId: award.id, basis: event, ...reviewed },
      };
    }
  }
  const command = await runFundingAwardCloseoutCommand({
    ...(reviewed && { reviewed }),
    actorId: userId,
    awardId: award.id,
    event,
    note,
    calendarDate: commandCalendarDate,
    reopenSpendingStatus: reopenSpendingStatus ?? null,
  });
  if (command.outcome === "refused") {
    audit.warn("funding_award_closure_refused", { awardId: award.id, event, status: command.status, message: command.message });
    return command;
  }
  if (command.result.status !== "already_closed") {
    await rebuildFundingAwardProjectPosture({ supabase, award, audit });
  }
  audit.info("funding_award_closure_recorded", {
    awardId: award.id,
    projectId: award.project_id,
    userId,
    event,
    status: command.result.status ?? null,
    basis: command.result.basis ?? null,
  });
  return command;
}

/**
 * Rebuild the project's RTP funding posture after an award changed.
 *
 * Shared because every write that moves award money has to do it — a create, an
 * earned close-out, an asserted import closure, a re-open, an edit to the
 * awarded amount. The posture is what /projects, /rtp and the grants queue all
 * report from, so an award change that skips it leaves those surfaces stating a
 * funding position that is no longer true.
 */
export async function rebuildFundingAwardProjectPosture({
  supabase,
  award,
  audit,
}: {
  supabase: FundingAwardClosureSupabaseLike;
  award: Pick<CloseableFundingAward, "id" | "project_id" | "workspace_id">;
  audit: FundingAwardAuditLogger;
}): Promise<void> {
  const postureResult = await rebuildProjectRtpPosture({
    supabase,
    projectId: award.project_id,
    workspaceId: award.workspace_id,
  });

  if (postureResult.error) {
    audit.warn("rtp_posture_rebuild_failed", {
      awardId: award.id,
      projectId: award.project_id,
      workspaceId: award.workspace_id,
      message: postureResult.error.message,
      code: postureResult.error.code ?? null,
    });
    return;
  }

  audit.info("rtp_posture_rebuilt", {
    awardId: award.id,
    projectId: award.project_id,
    workspaceId: award.workspace_id,
    status: postureResult.posture?.status ?? "unknown",
    pipelineStatus: postureResult.posture?.pipelineStatus ?? "unknown",
  });
}
