import {
  invoiceNeedsAwardRelink,
  summarizeBillingInvoiceRecords,
  type BillingInvoiceLinkageFilter,
  type BillingInvoiceOverdueFilter,
  type BillingInvoiceRecordLike,
  type FundingAwardSubstantiationReadiness,
  type FundingAwardSubstantiationSummary,
} from "@/lib/invoicing/invoice-records";
import { managedInvoiceTotals } from "@/lib/grants/award-handoff";
import { formatMoney } from "@/lib/money/format";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { isDeadlinePast } from "@/lib/work/deadlines";

export function titleCase(input: string | null | undefined): string {
  if (!input) {
    return "Unknown";
  }

  return input
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function toneForInvoiceStatus(status: string): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "paid") return "success";
  if (status === "submitted" || status === "approved_for_payment") return "info";
  if (status === "internal_review") return "warning";
  if (status === "rejected") return "danger";
  return "neutral";
}

export function toneForSupportingDocs(status: string): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "accepted") return "success";
  if (status === "complete") return "info";
  if (status === "partial") return "warning";
  return "neutral";
}

export function requestCount(count: number): string {
  return `${count} request${count === 1 ? "" : "s"}`;
}

/** Unsettled and past its due date, by the shared {@link isDeadlinePast} rule. */
export function isInvoiceOverdue(
  status: string,
  dueDate: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (status === "paid" || status === "rejected") {
    return false;
  }

  return isDeadlinePast(dueDate, now);
}

export function billingRowRiskState(invoice: InvoiceRegisterRow): {
  tone: "warning" | "danger" | "info" | null;
  title: string | null;
  detail: string | null;
  rowClassName: string;
} {
  const overdue = isInvoiceOverdue(invoice.status, invoice.due_date);
  const needsRelink = invoiceNeedsAwardRelink(invoice.status, invoice.funding_award_id);

  if (needsRelink && overdue) {
    return {
      tone: "danger",
      title: "No award, overdue",
      detail: "The due date has passed and no award is linked. Only linked requests appear in an award’s figures.",
      rowClassName: "border-amber-300/80 bg-amber-50/40 dark:border-amber-700/60 dark:bg-amber-950/15",
    };
  }

  if (needsRelink) {
    return {
      tone: "warning",
      title: "No award",
      detail: "Check which award this invoice belongs to. Only linked requests appear in an award’s figures.",
      rowClassName: "border-amber-200/80 bg-amber-50/20 dark:border-amber-800/60 dark:bg-amber-950/10",
    };
  }

  if (overdue) {
    return {
      tone: "info",
      title: "Overdue",
      detail: null,
      rowClassName: "border-sky-200/80 bg-sky-50/20 dark:border-sky-800/60 dark:bg-sky-950/10",
    };
  }

  return {
    tone: null,
    title: null,
    detail: null,
    rowClassName: "border-border/60 bg-background/70",
  };
}

export function toneForSubstantiationReadiness(
  readiness: FundingAwardSubstantiationReadiness
): "success" | "warning" | "danger" {
  if (readiness === "substantiated") return "success";
  if (readiness === "partial") return "warning";
  return "danger";
}

export function substantiationReadinessLabel(readiness: FundingAwardSubstantiationReadiness): string {
  if (readiness === "unavailable") return "Fulfillment unavailable";
  if (readiness === "substantiated") return "Substantiated";
  if (readiness === "partial") return "Partially substantiated";
  return "No substantiation on record";
}

export function describeAwardSubstantiation(summary: FundingAwardSubstantiationSummary): string {
  if (summary.readiness === "unavailable") return "The complete managed occurrence/fulfillment set could not be read. This does not establish that no work was fulfilled.";
  const obligationPart = summary.obligationMilestoneStatus
    ? `Obligation milestone ${titleCase(summary.obligationMilestoneStatus).toLowerCase()}`
    : "No obligation deadline milestone recorded";
  const milestonePart = `${summary.milestoneCount} award milestone${summary.milestoneCount === 1 ? "" : "s"}`;
  const submittalPart = `${summary.submittalCount} project submittal${summary.submittalCount === 1 ? "" : "s"}${
    summary.latestSubmittalAt ? ` (latest submitted ${summary.latestSubmittalAt.slice(0, 10)})` : ""
  }`;

  const unlinked = summary.unlinkedSubmittalCount ?? 0;
  const unlinkedPart = unlinked > 0 ? ` · ${unlinked} more on the project, award not recorded` : "";

  return `${obligationPart} · ${milestonePart} · ${submittalPart}${unlinkedPart}`;
}

export function formatWorkspaceIdSnippet(workspaceId: string): string {
  return workspaceId.slice(0, 8);
}

/**
 * The invoicing register is the ledger of record — every figure here is one a
 * funder or a client reconciles against, so it is written to the cent. The RTP
 * cycle page summarises the SAME `billing_invoice_records` rounded to the
 * dollar and discloses that it rounds; see `src/lib/money/format.ts`.
 */
export function formatCurrency(value: number): string {
  return formatMoney(value, { precision: "cents" });
}

const UNASSESSED = "Unassessed";

type RegisterFigure = "requested" | "outstanding" | "paid" | "unsettled" | "rejected";

/**
 * Requests that can be added together: ordinary ones, which are in dollars, and
 * those bound to award terms, one group for each currency those terms name.
 */
function addableGroups(records: BillingInvoiceRecordLike[]): Map<string | null, BillingInvoiceRecordLike[]> {
  const groups = new Map<string | null, BillingInvoiceRecordLike[]>();
  for (const record of records) {
    const key = record.award_handoff_revision_id || record.currency_code ? record.currency_code ?? "" : null;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return groups.size > 0 ? groups : new Map([[null, []]]);
}

/**
 * A register figure, one entry for each group that can be added, ordinary
 * dollars first. All are net, except that award-bound refusals are gross.
 * "Unassessed" stands for a group whose amounts cannot be added.
 */
export function registerFigures(records: BillingInvoiceRecordLike[], figure: RegisterFigure): string[] {
  return [...addableGroups(records)]
    .sort(([a], [b]) => (a ?? "").localeCompare(b ?? ""))
    .map(([currency, group]) => {
      if (currency === null) {
        const totals = summarizeBillingInvoiceRecords(group);
        return formatCurrency({
          requested: totals.claimedNetAmount,
          outstanding: totals.outstandingNetAmount,
          paid: totals.paidNetAmount,
          unsettled: totals.outstandingNetAmount + totals.draftNetAmount,
          rejected: totals.rejectedNetAmount,
        }[figure]);
      }
      const totals = managedInvoiceTotals(group);
      const parts = {
        requested: [totals.paid, totals.outstanding],
        outstanding: [totals.outstanding],
        paid: [totals.paid],
        unsettled: [totals.outstanding, totals.draft],
        rejected: [totals.rejected],
      }[figure];
      let cents = BigInt(0);
      for (const part of parts) {
        if (part === null) return UNASSESSED;
        cents += moneyCents(part);
      }
      const amount = formatMoney(moneyFromCents(cents), { precision: "cents", currency, currencyDisplay: "code" });
      return figure === "rejected" ? `${amount} gross` : amount;
    });
}

/** Why a register shows more than one figure, or none, for the same label. */
export function registerFigureNotes(records: BillingInvoiceRecordLike[]): string[] {
  const figures = registerFigures(records, "requested");
  return [
    ...(figures.length > 1 ? ["Requests under recorded award terms are totaled separately, by currency."] : []),
    ...(figures.includes(UNASSESSED)
      ? ["Some requests have an amount, currency or status that cannot be used, so their total is not shown."]
      : []),
  ];
}

/** What the funder refused, or null when part of it cannot be added up. */
export function rejectedFigure(records: BillingInvoiceRecordLike[]): string | null {
  const figures = registerFigures(records.filter((record) => record.status === "rejected"), "rejected");
  return figures.includes(UNASSESSED) ? null : figures.join(" and ");
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "N/A";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "N/A";
  return parsed.toLocaleString("en-US");
}

/**
 * Compatibility re-export for the invoicing lanes, which import their helpers
 * from this one module. Point them at `@/lib/supabase/pending-schema` and delete
 * this line.
 */
export { looksLikePendingSchema } from "@/lib/supabase/pending-schema";

export function panelClass() {
  return "border border-border/70 bg-[linear-gradient(180deg,rgba(255,255,255,0.74),rgba(246,248,244,0.96))] px-5 py-5 shadow-[0_18px_40px_rgba(15,23,42,0.04)] dark:bg-[linear-gradient(180deg,rgba(15,23,32,0.86),rgba(11,18,26,0.96))]";
}

export function insetClass() {
  return "border border-border/60 bg-background/70";
}


export function noticeClass(tone: "info" | "success" | "warning") {
  const toneMap = {
    info: "border-sky-300/80 bg-sky-50/80 text-sky-950 dark:border-sky-800/60 dark:bg-sky-950/25 dark:text-sky-100",
    success: "border-emerald-300/80 bg-emerald-50/80 text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/25 dark:text-emerald-100",
    warning: "border-amber-300/80 bg-amber-50/80 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/25 dark:text-amber-100",
  } as const;

  return `border-l-2 px-4 py-3 text-sm ${toneMap[tone]}`;
}

export function billingRowNoticeClass(tone: "info" | "warning" | "danger") {
  const toneMap = {
    info: "border-sky-300/80 bg-sky-50/80 text-sky-950 dark:border-sky-800/60 dark:bg-sky-950/25 dark:text-sky-100",
    warning: "border-amber-300/80 bg-amber-50/80 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/25 dark:text-amber-100",
    danger: "border-rose-300/80 bg-rose-50/80 text-rose-950 dark:border-rose-700/60 dark:bg-rose-950/25 dark:text-rose-100",
  } as const;

  return `border-l-2 px-4 py-3 text-sm ${toneMap[tone]}`;
}

export type FundingAwardListRow = import("@/lib/grants/award-handoff").ComparableAward & {
  spending_status: string | null;
  closure_basis?: string | null;
  /** The date the award was obligated, authorized or allocated; null when not entered. */
  obligated_on?: string | null;
  id: string;
  project_id: string | null;
  title: string;
};

export type InvoiceRegisterRow = import("@/lib/grants/award-handoff").ManagedInvoice & {
  id: string;
  project_id: string | null;
  funding_award_id: string | null;
  invoice_number: string;
  consultant_name: string | null;
  billing_basis: string;
  status: string;
  period_start?: string | null;
  period_end?: string | null;
  invoice_date: string | null;
  due_date: string | null;
  amount: number | string | null;
  retention_percent: number | string | null;
  retention_amount: number | string | null;
  net_amount: number | string | null;
  supporting_docs_status: string;
  submitted_to: string | null;
  /** Legacy column, kept selected as the read fallback for rows that predate the profile backfill. */
  caltrans_posture: string;
  /**
   * Reimbursement-profile columns (20260727000009). Optional because the page
   * retries with the legacy select on a database that has not applied the
   * migration yet, and rows from that path do not carry them.
   */
  reimbursement_profile_id?: string | null;
  reimbursement_posture?: string | null;
  reimbursement_profile_selection?: string | null;
  /** Request custody columns (20261117000100); absent on the legacy select. */
  paid_date?: string | null;
  rejection_reason?: string | null;
  resubmits_invoice_id?: string | null;
  over_ceiling_note?: string | null;
  notes: string | null;
  created_at: string | null;
  /** The version an edit is made from. */
  updated_at?: string | null;
  funding_awards:
    | {
        id: string;
        title: string;
      }
    | Array<{
        id: string;
        title: string;
      }>
    | null;
};

export function normalizeJoin<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/**
 * The two directions money moves through the invoicing module:
 * - "reimbursement" — this workspace invoicing ITS FUNDERS for grant draws
 *   (billing_invoice_records); the original register, and the default.
 * - "receivables" — this workspace invoicing ITS OWN CLIENTS
 *   (client_invoices and the tables around them).
 */
export type InvoicingDirection = "reimbursement" | "receivables";

export function normalizeInvoicingDirection(value: string | string[] | undefined): InvoicingDirection {
  return value === "receivables" ? "receivables" : "reimbursement";
}

/**
 * Href for the direction tabs. Every other string search param is preserved so
 * switching direction never discards register filter state; `direction` itself
 * is omitted for the default direction to keep canonical URLs stable.
 */
export function buildInvoicingDirectionHref(
  resolvedParams: Record<string, string | string[] | undefined>,
  direction: InvoicingDirection
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(resolvedParams)) {
    if (key === "direction" || typeof value !== "string" || value.length === 0) continue;
    search.set(key, value);
  }
  if (direction !== "reimbursement") {
    search.set("direction", direction);
  }
  const query = search.toString();
  return query ? `/invoicing?${query}` : "/invoicing";
}

export function normalizeInvoiceLinkageFilter(value: string | string[] | undefined): BillingInvoiceLinkageFilter {
  return value === "linked" || value === "unlinked" ? value : "all";
}

export function normalizeInvoiceOverdueFilter(value: string | string[] | undefined): BillingInvoiceOverdueFilter {
  return value === "overdue" ? value : "all";
}

export function normalizeProjectFilterId(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function normalizeFocusedInvoiceId(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * The number a resubmission takes: the rejected number plus "A", or the next
 * letter when it already ends in one after a digit (1 becomes 1A, 1A becomes
 * 1B), the usual numbering for a returned request (KI-2026-11-16-135 cites
 * the source). A planner can still edit it.
 */
export function resubmissionInvoiceNumber(rejectedNumber: string): string {
  const trimmed = rejectedNumber.trim();
  const match = /^(.*\d)([A-Y])$/.exec(trimmed);
  if (match) return `${match[1]}${String.fromCharCode(match[2].charCodeAt(0) + 1)}`;
  return `${trimmed}A`;
}

export function normalizeRelinkedInvoiceId(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}
