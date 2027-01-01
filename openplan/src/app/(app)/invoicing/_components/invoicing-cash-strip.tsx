import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import {
  filterBillingInvoiceRecordsByOverdueStatus,
  summarizeBillingInvoiceRecords,
  type BillingInvoiceRecordLike,
} from "@/lib/invoicing/invoice-records";
import type { RequestAward } from "@/lib/grants/award-currency";
import { ContractCashPosition } from "@/components/invoicing/contracts/cash-position";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { insetClass, looksLikePendingSchema, registerFigureNotes, registerFigures } from "./invoicing-page-helpers";

/**
 * The cross-direction cash position, rendered above BOTH invoicing lanes:
 * what this workspace's clients owe it (client_invoices, the receivable
 * direction) beside what it has claimed from its funders
 * (billing_invoice_records, the reimbursement direction).
 *
 * Each side is honest about absence: a database whose tables are still
 * pending, or a workspace with no records yet, says so plainly instead of
 * presenting $0.00 as a computed position.
 */

// A capped or incomplete register cannot establish the workspace balance.
export async function InvoicingCashStrip({ workspaceId }: { workspaceId: string }) {
  const supabase = await createClient();
  const [reimbursementRead, calendar] = await Promise.all([
    supabase
      .from("billing_invoice_records")
      .select(`id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, funding_awards(id, latest_handoff_revision_id, current_handoff_revision_id), ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" })
      .eq("workspace_id", workspaceId),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);

  const reimbursementPending = Boolean(reimbursementRead.error) && looksLikePendingSchema(reimbursementRead.error?.message);
  const reimbursementUnavailable =
    Boolean(reimbursementRead.error) || !Array.isArray(reimbursementRead.data) ||
    reimbursementRead.count !== reimbursementRead.data.length ||
    !hasValidReceiptHistories(reimbursementRead.data);
  const reimbursementRecords = reimbursementUnavailable
    ? []
    : ((reimbursementRead.data ?? []) as Array<BillingInvoiceRecordLike & { funding_awards?: RequestAward | RequestAward[] }>);
  const awards = reimbursementRecords.flatMap((record) => record.funding_awards ?? []);
  const reimbursementSummary = summarizeBillingInvoiceRecords(reimbursementRecords);
  const overdue = filterBillingInvoiceRecordsByOverdueStatus(reimbursementRecords, "overdue", calendar);

  return (
    <div className={`${insetClass()} grid gap-px bg-border/80 sm:grid-cols-2`}>
      <div className="bg-background/70 px-4 py-4">
        <ContractCashPosition workspaceId={workspaceId}/>
      </div>

      <div className="bg-background/70 px-4 py-4">
        <p className="text-label font-semibold text-muted-foreground">
          Outstanding reimbursements
        </p>
        {reimbursementUnavailable ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {reimbursementPending
              ? "Not set up yet. This installation needs a database update before funder draws can be tracked; ask whoever runs OpenPlan here."
              : "The complete reimbursement register could not be read. The outstanding amount is unknown."}
          </p>
        ) : reimbursementRecords.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No reimbursement invoices in this workspace yet. Funder draws are logged as reimbursement invoices.
          </p>
        ) : (
          <>
            {registerFigures(reimbursementRecords, "outstanding", awards).map((figure, index) => (
              <p key={index} className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{figure}</p>
            ))}
            <p className="mt-1 text-sm text-muted-foreground">
              {reimbursementSummary.submittedCount} request{reimbursementSummary.submittedCount === 1 ? "" : "s"} in review, submitted or approved for payment
              {overdue.length > 0
                ? ` · ${overdue.length} overdue totaling ${registerFigures(overdue, "outstanding", awards).join(" and ")}`
                : " · none overdue"}
              .
            </p>
            {reimbursementRecords.some(row => row.status === "approved_for_payment" && row.request_receipts?.length) &&
              <p className="text-sm">Received so far {registerFigures(reimbursementRecords, "received", awards).join(" and ")} · Still due {registerFigures(reimbursementRecords, "due", awards).join(" and ")}</p>}
            {registerFigureNotes(reimbursementRecords, awards).map((note) => (
              <p key={note} className="mt-1 text-sm text-muted-foreground">{note}</p>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
