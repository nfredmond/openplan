import { currentReceipts, requestPosition } from "@/lib/invoicing/invoice-records";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate, isInvoiceOverdue } from "@/lib/work/deadlines";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InvoiceTriageLinkCopy } from "@/components/invoicing/invoice-triage-link-copy";
import { InvoiceFundingAwardLinker } from "@/components/invoicing/invoice-funding-award-linker";
import { InvoiceStatusAdvanceButton } from "@/components/invoicing/invoice-status-advance-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/state-block";
import {
  invoiceNeedsAwardRelink,
  resolveExactBillingInvoiceAwardMatch,
} from "@/lib/invoicing/invoice-records";
import { buildInvoiceTriageHref } from "@/lib/invoicing/triage-links";
import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import { REQUEST_AMOUNT_NOT_KNOWN, requestAmount } from "@/lib/grants/award-currency";
import {
  formatInvoiceQueueReason,
  titleize,
  toneForInvoiceStatus,
} from "@/lib/grants/page-helpers";

type PriorityQueueEntry = {
  record: BillingInvoiceRow;
  reason: string;
  isExactRelink: boolean;
};

type FundingAwardOption = {
  id: string;
  title: string;
  projectId: string | null;
  spendingStatus?: string | null;
  closureBasis?: string | null;
  managed?: boolean;
  rescinded?: boolean;
};

type FundingAwardProjectRow = {
  id: string;
  project_id: string | null;
  title: string;
  spending_status: string | null;
};

export function GrantsReimbursementTriageSection({
  viewerId,
  reimbursementPriorityQueue,
  awardLinkedInvoicesCount,
  overdueLinkedInvoiceCount,
  draftLinkedInvoiceCount,
  inFlightLinkedInvoiceCount,
  exactRelinkReadyCount,
  fundingAwardById,
  projectNameById,
  fundingInvoices,
  fundingAwardProjectRows,
  fundingAwardOptions,
  activeFocusedInvoiceId,
  activeRelinkedInvoiceId,
  workspaceId,
  workspaceCalendar,
  canWriteInvoices,
  reimbursementCommandCallout,
}: {
  reimbursementPriorityQueue: PriorityQueueEntry[];
  viewerId?: string;
  awardLinkedInvoicesCount: number;
  overdueLinkedInvoiceCount: number;
  draftLinkedInvoiceCount: number;
  inFlightLinkedInvoiceCount: number;
  exactRelinkReadyCount: number;
  fundingAwardById: Map<string, FundingAwardRow>;
  projectNameById: Map<string, string>;
  fundingInvoices: BillingInvoiceRow[];
  fundingAwardProjectRows: FundingAwardProjectRow[];
  fundingAwardOptions: FundingAwardOption[];
  activeFocusedInvoiceId: string | null;
  activeRelinkedInvoiceId: string | null;
  workspaceId: string;
  workspaceCalendar: WorkspaceCalendar | null;
  canWriteInvoices: boolean;
  reimbursementCommandCallout: ReactNode | null;
}) {
  return (
    <article id="grants-reimbursement-triage" className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Reimbursement follow-up</h2>
          <p className="module-section-description">
            Up to five invoices to deal with first. The counts cover every invoice loaded.
          </p>
        </div>
        <StatusBadge tone={reimbursementPriorityQueue.length > 0 ? "warning" : "success"}>
          {`${reimbursementPriorityQueue.length} follow-up${reimbursementPriorityQueue.length === 1 ? "" : "s"} shown`}
        </StatusBadge>
      </div>

      {reimbursementCommandCallout}

      <div className="module-summary-grid cols-5 mt-5">
        <div className="module-summary-card">
          <p className="module-summary-label">Award-linked invoices</p>
          <p className="module-summary-value">{awardLinkedInvoicesCount}</p>
          <p className="module-summary-detail">Invoices with a saved award link, including drafts.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Overdue</p>
          <p className="module-summary-value">{overdueLinkedInvoiceCount}</p>
          <p className="module-summary-detail">Linked invoices past their due date.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Drafting</p>
          <p className="module-summary-value">{draftLinkedInvoiceCount}</p>
          <p className="module-summary-detail">Draft invoices linked to awards. These amounts remain unclaimed.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Awaiting review or payment</p>
          <p className="module-summary-value">{inFlightLinkedInvoiceCount}</p>
          <p className="module-summary-detail">Linked invoices in internal review, submitted or approved for payment.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Possible award links</p>
          <p className="module-summary-value">{exactRelinkReadyCount}</p>
          <p className="module-summary-detail">Invoices with one possible award on the same project. The link still needs confirmation.</p>
        </div>
      </div>

      {reimbursementPriorityQueue.length === 0 ? (
        <div className="mt-5">
          <EmptyState
            title="No reimbursement follow-up items"
            description="Paid and rejected invoices stay in the register. No active invoices appear in this queue."
          />
        </div>
      ) : (
        <div className="mt-5 module-record-list">
          {reimbursementPriorityQueue.map((entry) => {
            const invoice = entry.record;
            const award = invoice.funding_award_id ? fundingAwardById.get(invoice.funding_award_id) ?? null : null;
            const net = requestAmount(invoice, award);
            const projectName = invoice.project_id ? projectNameById.get(invoice.project_id) ?? null : null;
            const overdue = isInvoiceOverdue(invoice.status, invoice.due_date, new Date(), workspaceCalendar);
            const exactMatchFundingAward = resolveExactBillingInvoiceAwardMatch(invoice, fundingInvoices, fundingAwardProjectRows);
            const isFocusedRow = activeFocusedInvoiceId === invoice.id;
            const isJustRelinkedRow = activeRelinkedInvoiceId === invoice.id;
            const triageHref = buildInvoiceTriageHref({
              workspaceId,
              invoiceId: invoice.id,
              linkage: invoice.funding_award_id ? "linked" : "unlinked",
              overdue: overdue ? "overdue" : "all",
              projectId: invoice.project_id,
              relinkedInvoiceId: isJustRelinkedRow ? invoice.id : null,
            });

            return (
              <div
                id={`invoice-record-${invoice.id}`}
                key={`reimbursement-queue-${invoice.id}`}
                className={`module-record-row scroll-mt-24 ${isFocusedRow ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]" : ""}`}
              >
                <div className="module-record-main grid-cols-1 [overflow-wrap:anywhere]">
                  <div className="module-record-kicker">
                    <StatusBadge tone={toneForInvoiceStatus(invoice.status)}>{titleize(invoice.status)}</StatusBadge>
                    {overdue ? <StatusBadge tone="danger">Overdue</StatusBadge> : null}
                    {entry.isExactRelink ? <StatusBadge tone="info">Possible award link</StatusBadge> : null}
                    {award ? <StatusBadge tone="info" className="max-w-full whitespace-normal">{award.title}</StatusBadge> : null}
                    {isFocusedRow ? <StatusBadge tone="info">Selected</StatusBadge> : null}
                    {isJustRelinkedRow && invoice.funding_award_id && !award ? <StatusBadge tone="success">Award link saved</StatusBadge> : null}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <h3 className="module-record-title min-w-0">{invoice.invoice_number ?? "Draft reimbursement record"}</h3>
                      <p className="module-record-stamp">{net ?? REQUEST_AMOUNT_NOT_KNOWN}</p>
                    </div>
                    <p className="module-record-summary">{formatInvoiceQueueReason(entry.reason)}</p>
                  </div>

                  {invoice.over_ceiling_note ? (
                    <p className="mt-3 whitespace-pre-wrap break-words text-xs text-muted-foreground"><strong>Over-ceiling explanation:</strong> {invoice.over_ceiling_note}</p>
                  ) : null}

                  {isJustRelinkedRow && award ? (
                    <div className="mt-3 border-l-2 border-emerald-300/80 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/25 dark:text-emerald-100">
                      <p className="font-semibold tracking-tight">Award link saved</p>
                      <p className="mt-1">This record is linked to {award.title}. Linking an award does not change the invoice status or amount. Draft amounts remain outside claimed totals.</p>
                    </div>
                  ) : null}

                  <div className="module-record-meta">
                    <span className="module-record-chip">Project {invoice.project_id ? projectName ?? "Name unavailable" : "Not linked"}</span>
                    <span className="module-record-chip">Award {invoice.funding_award_id ? award?.title ?? "Name unavailable" : "Not linked"}</span>
                    {!invoice.funding_award_id && exactMatchFundingAward ? (
                      <span className="module-record-chip">Possible award match {exactMatchFundingAward.title} (not linked)</span>
                    ) : null}
                    <span className="module-record-chip">Due {formatWorkDeadlineDate(invoice.due_date) ?? "Not set"}</span>
                    {net ? <span className="module-record-chip">Net {net}</span> : null}
                    {invoice.request_receipts?.length && invoice.status === "approved_for_payment" ?
                      <span className="module-record-chip">Still due {requestAmount(invoice, award, requestPosition(invoice).stillDue)}</span> : null}
                  </div>

                  <div className="mt-4 flex min-w-0 flex-wrap items-start gap-3 text-sm font-semibold [&>*]:max-w-full">
                    {invoice.project_id && invoiceNeedsAwardRelink(invoice.status, invoice.funding_award_id) ? (
                      <div className="min-w-0 flex-1 basis-[280px]">
                        <InvoiceFundingAwardLinker
                          invoiceId={invoice.id}
                          workspaceId={workspaceId}
                          projectId={invoice.project_id}
                          currentFundingAwardId={invoice.funding_award_id}
                          hasRecordedTerms={Boolean(invoice.award_handoff_revision_id)}
                          exactMatchFundingAwardId={exactMatchFundingAward?.id ?? null}
                          autoSelectExactMatch={isFocusedRow}
                          fundingAwards={fundingAwardOptions}
                          canWrite={canWriteInvoices}
                        />
                      </div>
                    ) : (
                      <InvoiceStatusAdvanceButton
                        viewerId={viewerId}
                        updatedAt={invoice.updated_at}
                        workspaceCalendar={workspaceCalendar}
                        invoiceId={invoice.id}
                        workspaceId={workspaceId}
                        currentStatus={invoice.status}
                        canWrite={canWriteInvoices && !currentReceipts(invoice.request_receipts ?? []).length}
                      />
                    )}
                    <Link href={triageHref} className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]">
                      Open billing triage
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                    <InvoiceTriageLinkCopy href={triageHref} />
                    {invoice.project_id ? (
                      <Link href={`/projects/${invoice.project_id}#project-funding-opportunities`} className="inline-flex items-center gap-2 text-muted-foreground transition hover:text-foreground">
                        Open funding
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
