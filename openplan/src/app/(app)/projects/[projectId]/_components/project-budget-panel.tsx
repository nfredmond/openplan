import { compareMoney } from "@/lib/money/optional-amount";
import { Wallet } from "lucide-react";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { ProjectSpendEntryControls } from "@/components/projects/project-spend-entry-controls";
import { ProjectSpendEntryForm } from "@/components/projects/project-spend-entry-form";
import {
  DELIVERABLE_PACE_LABELS,
  deliverableBudgetPaceTone,
  type ProjectBudgetSnapshot,
} from "@/lib/projects/budget";
import type { ProjectSpendEntryRow } from "@/lib/projects/budget-queries";
import { compareDateValues, formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { fmtCurrency } from "./_helpers";
import { RecordRows } from "./record-rows";

export type ProjectBudgetPanelPendingSchema = {
  snapshot?: boolean;
  deliverableBudgetColumns: boolean;
  spendEntries: boolean;
  clientInvoices: boolean;
};

type ProjectBudgetPanelProps = {
  projectId: string;
  snapshot: ProjectBudgetSnapshot;
  pendingSchema: ProjectBudgetPanelPendingSchema;
  inputsUnavailable?: boolean;
  deliverableOptions: Array<{ id: string; title: string }>;
  /** Every entry the direct spend figure adds up. */
  spendEntries: ProjectSpendEntryRow[];
  /** Whether this member holds invoices.write, which the spend routes require. */
  canWriteSpend: boolean;
  canWriteBudget?: boolean;
};

/**
 * Complete direct-spend and client-billing measures, kept separate. Withhold
 * totals and pace when any required financial input is unavailable. Coverage
 * copy names deliverables with entered budgets; it does not imply full coverage.
 */
export function ProjectBudgetPanel({
  projectId,
  snapshot,
  pendingSchema,
  deliverableOptions,
  spendEntries,
  canWriteSpend,
  canWriteBudget = false,
  inputsUnavailable = false,
}: ProjectBudgetPanelProps) {
  const unavailable = inputsUnavailable || [pendingSchema.snapshot, pendingSchema.deliverableBudgetColumns,
    pendingSchema.spendEntries, pendingSchema.clientInvoices].some(Boolean);
  const budgetedCount = snapshot.deliverables.filter((summary) => summary.budgetAmount !== null).length;
  const deliverableCount = snapshot.deliverables.length;
  const coverageCopy =
    deliverableCount === 0
      ? "No deliverables recorded yet."
      : snapshot.budgetCoverage === "none"
        ? `0 of ${deliverableCount} deliverables budgeted.`
        : snapshot.budgetCoverage === "complete"
          ? `All ${deliverableCount} deliverables budgeted.`
          : `${budgetedCount} of ${deliverableCount} deliverables budgeted.`;

  const orderedEntries = [...spendEntries].sort(
    (left, right) => compareDateValues(right.entry_date, left.entry_date) || compareDateValues(right.created_at, left.created_at)
  );
  const deliverableTitles = new Map(deliverableOptions.map((deliverable) => [deliverable.id, deliverable.title]));

  return (
    <article id="project-budget-pace" className="module-section-surface scroll-mt-24">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
            <Wallet className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Budget and actual spending</h2>
            <p className="module-section-description">
              Direct spending compared with entered budgets and progress. Billing is shown separately.
              Contract management includes reviewed labor costs and remaining-work estimates.
            </p>
          </div>
        </div>
      </div>

      {pendingSchema.snapshot ? (
        <SetupPendingNotice className="mt-5" consequence="Complete project budget inputs are not available yet.">
          Apply the project budget complete-inputs migration before reading financial totals.
        </SetupPendingNotice>
      ) : null}
      {!pendingSchema.snapshot && pendingSchema.deliverableBudgetColumns ? (
        <SetupPendingNotice className="mt-5" consequence="Deliverable budgets are not shown.">
          Deliverable budget fields appear after the deliverable-budgets migration is applied to the database.
        </SetupPendingNotice>
      ) : null}
      {!pendingSchema.snapshot && pendingSchema.spendEntries ? (
        <SetupPendingNotice className="mt-5" consequence="Project spending is not shown.">
          The project spend ledger appears after the spend-ledger migration is applied to the database.
        </SetupPendingNotice>
      ) : null}
      {!pendingSchema.snapshot && pendingSchema.clientInvoices ? (
        <SetupPendingNotice className="mt-5" consequence="Billed client invoice lines are not shown.">
          Billed client-invoice lines appear after the client invoicing migration is applied to the database.
        </SetupPendingNotice>
      ) : null}

      {unavailable ? (
        <p className="module-alert mt-5 text-sm" role="status">
          Budget totals and pace are unavailable until every financial source can be read completely.
        </p>
      ) : <>
      <div className="module-summary-grid cols-5 mt-5">
        <div className="module-summary-card">
          <p className="module-summary-label">Stated project budget</p>
          <p className="module-summary-value text-base leading-tight">
            {snapshot.statedBudget !== null ? fmtCurrency(snapshot.statedBudget) : "Not entered"}
          </p>
          <p className="module-summary-detail">
            {snapshot.remainingAgainstStatedBudget !== null
              ? `${fmtCurrency(snapshot.remainingAgainstStatedBudget)} remaining against the stated budget.`
              : canWriteBudget ? "Enter a project budget to see remaining against it." : "No project budget entered."}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Deliverable budgets</p>
          <p className="module-summary-value text-base leading-tight">
            {snapshot.deliverableBudgetTotal !== null ? fmtCurrency(snapshot.deliverableBudgetTotal) : "None entered"}
          </p>
          <p className="module-summary-detail">{coverageCopy}</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Billed to date</p>
          <p className="module-summary-value text-base leading-tight">{fmtCurrency(snapshot.billedToDate)}</p>
          <p className="module-summary-detail">Sent or paid client-invoice lines attributed to this project.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Direct spend</p>
          <p className="module-summary-value text-base leading-tight">{fmtCurrency(snapshot.spendToDate)}</p>
          <p className="module-summary-detail">Ledger entries recorded on this project.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Direct spending</p>
          <p className="module-summary-value text-base leading-tight">{fmtCurrency(snapshot.actualToDate)}</p>
          <p className="module-summary-detail">Spending ledger amounts only. Labor valuation and source coverage are reviewed in contract management.</p>
        </div>
      </div>

      {snapshot.attention.length > 0 ? (
        <div className="module-alert mt-5 text-sm">
          <ul className="list-disc space-y-1 pl-5">
            {snapshot.attention.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr] mt-5">
        <div>
          {snapshot.deliverables.length === 0 ? (
            <div className="module-empty-state text-sm">
              Add deliverables and budgets to compare planned and actual spending.
            </div>
          ) : (
            <div className="module-record-list">
              {snapshot.deliverables.map((summary, index) => (
                <div key={summary.deliverableId ?? `deliverable-${index}`} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={deliverableBudgetPaceTone(summary.paceStatus)}>
                        {DELIVERABLE_PACE_LABELS[summary.paceStatus]}
                      </StatusBadge>
                      {summary.budgetAmount !== null ? (
                        <StatusBadge tone="neutral">Budget {fmtCurrency(summary.budgetAmount)}</StatusBadge>
                      ) : null}
                      {summary.percentComplete !== null ? (
                        <StatusBadge tone="info">{summary.percentComplete}% complete</StatusBadge>
                      ) : null}
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="module-record-title">{summary.title ?? "Untitled deliverable"}</h3>
                      <p className="module-record-summary">{summary.paceDetail}</p>
                    </div>
                    <p className="mt-1.5 text-label text-muted-foreground">
                      Billed {fmtCurrency(summary.billedToDate)} · Spend {fmtCurrency(summary.spendToDate)}
                      {summary.remaining !== null ? ` · Remaining ${fmtCurrency(summary.remaining)}` : ""}
                      {compareMoney(summary.draftedAmount, 0) > 0 ? ` · Drafted (not billed) ${fmtCurrency(summary.draftedAmount)}` : ""}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {canWriteSpend ? <ProjectSpendEntryForm projectId={projectId} deliverableOptions={deliverableOptions} /> : null}
      </div>

      <section aria-labelledby="project-spend-entries-heading" className="mt-6">
        <h3 id="project-spend-entries-heading" className="text-sm font-semibold text-foreground">Spending entries</h3>
        {orderedEntries.length === 0 ? (
          <div className="module-empty-state mt-3 text-sm">No spending yet.</div>
        ) : (
          <RecordRows rows={orderedEntries} visible={10}>
            {(entry) => (
              <div key={entry.id} className="module-record-row">
                <div className="module-record-main">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <h4 className="module-record-title min-w-0 break-words">{entry.description}</h4>
                    <p className="text-sm font-semibold tabular-nums text-foreground">{fmtCurrency(entry.amount)}</p>
                  </div>
                  <p className="mt-1 text-label text-muted-foreground">
                    {[
                      formatWorkDeadlineDate(entry.entry_date) ?? "No date",
                      entry.vendor_label,
                      entry.deliverable_id ? deliverableTitles.get(entry.deliverable_id) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {canWriteSpend ? (
                    <ProjectSpendEntryControls projectId={projectId} entry={entry} deliverableOptions={deliverableOptions} />
                  ) : null}
                </div>
              </div>
            )}
          </RecordRows>
        )}
      </section>

      <p className="mt-4 text-label text-muted-foreground">
        Draft client invoices are disclosed separately and never counted as billed.
      </p>
      </>}
    </article>
  );
}
