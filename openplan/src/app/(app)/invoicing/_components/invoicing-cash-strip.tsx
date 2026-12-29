import {
  filterBillingInvoiceRecordsByOverdueStatus,
  isOutstandingStatus,
  summarizeBillingInvoiceRecords,
  type BillingInvoiceRecordLike,
} from "@/lib/invoicing/invoice-records";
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
      .select("id, status, amount, retention_percent, retention_amount, net_amount, due_date, award_handoff_revision_id, currency_code", { count: "exact" })
      .eq("workspace_id", workspaceId),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);

  const reimbursementPending = Boolean(reimbursementRead.error) && looksLikePendingSchema(reimbursementRead.error?.message);
  const reimbursementUnavailable =
    Boolean(reimbursementRead.error) || !Array.isArray(reimbursementRead.data) ||
    reimbursementRead.count !== reimbursementRead.data.length;
  const reimbursementRecords = reimbursementUnavailable
    ? []
    : ((reimbursementRead.data ?? []) as BillingInvoiceRecordLike[]);
  const reimbursementSummary = summarizeBillingInvoiceRecords(reimbursementRecords);
  // The amount and the count beside it cover outstanding requests only, so the
  // overdue ones are split the same way: a draft past its due date is in neither.
  const overdueRecords = filterBillingInvoiceRecordsByOverdueStatus(reimbursementRecords, "overdue", calendar);
  const overdueOutstanding = overdueRecords.filter((record) => isOutstandingStatus(record.status ?? ""));
  const overdueDrafts = overdueRecords.filter((record) => !isOutstandingStatus(record.status ?? ""));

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
            {registerFigures(reimbursementRecords, "outstanding").map((figure, index) => (
              <p key={index} className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{figure}</p>
            ))}
            <p className="mt-1 text-sm text-muted-foreground">
              {reimbursementSummary.submittedCount} request{reimbursementSummary.submittedCount === 1 ? "" : "s"} in review, submitted or approved for payment
              {overdueOutstanding.length > 0
                ? ` · ${overdueOutstanding.length} overdue totaling ${registerFigures(overdueOutstanding, "outstanding").join(" and ")}`
                : " · none overdue"}
              {overdueDrafts.length > 0
                ? ` · ${overdueDrafts.length} draft${overdueDrafts.length === 1 ? "" : "s"} past due totaling ${registerFigures(overdueDrafts, "unsettled").join(" and ")}`
                : ""}
              .
            </p>
            {registerFigureNotes(reimbursementRecords).map((note) => (
              <p key={note} className="mt-1 text-sm text-muted-foreground">{note}</p>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
