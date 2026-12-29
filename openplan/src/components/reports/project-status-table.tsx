import type { ReactNode } from "react";
import Link from "next/link";
import { inWords } from "@/lib/text/words";
import { formatMoney } from "@/lib/money/format";
import { hasNoProjectBudget, percentUsedText, projectSpend, type ProjectPortfolioRow } from "@/lib/projects/portfolio";
import { projectPhaseText, projectStatusText } from "@/lib/projects/status-report";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

const COLUMNS = ["Phase", "Next due", "Open with a date", "Overdue", "Budget", "Spent", "Used", "Updated"] as const;

/**
 * A table on paper and where there is room for nine columns. Where there is
 * not, each project is a block and each cell carries its own column name, so no
 * figure sits off screen. As on the project list, the switch follows the width
 * of the report itself, and the roles are written out because a table element
 * shown as a block loses them.
 */
function Cell({ column, className = "", children }: { column: (typeof COLUMNS)[number]; className?: string; children: ReactNode }) {
  return (
    <td
      role="cell"
      data-label={column}
      className={`py-2.5 pr-3 not-print:@max-4xl:block not-print:@max-4xl:min-w-0 not-print:@max-4xl:p-0 not-print:@max-4xl:before:block not-print:@max-4xl:before:text-label not-print:@max-4xl:before:font-semibold not-print:@max-4xl:before:text-muted-foreground not-print:@max-4xl:before:content-[attr(data-label)] ${className}`}
    >
      {children}
    </td>
  );
}

function NotAvailable({ reason }: { reason?: string | null }) {
  return (
    <>
      <p className="text-muted-foreground">Not available</p>
      {reason ? <p className="text-xs text-muted-foreground">{reason}</p> : null}
    </>
  );
}

/** One line per project, in the order given. An unknown figure says so; it is never a zero. */
export function ProjectStatusTable({
  caption,
  rows,
  timeZone,
}: {
  caption: string;
  rows: readonly ProjectPortfolioRow[];
  timeZone: string;
}) {
  return (
    <div className="@container mt-4 print:[container-type:normal]">
      <table role="table" className="w-full border-collapse text-sm not-print:@max-4xl:block">
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup" className="not-print:@max-4xl:hidden">
          <tr role="row" className="border-b border-border/70 text-left text-label text-muted-foreground">
            {["Project", ...COLUMNS].map((heading) => (
              <th key={heading} role="columnheader" scope="col" className="py-2 pr-3 font-semibold">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="not-print:@max-4xl:block">
          {rows.map(({ id, name, status, deliveryPhase, updatedAt, deadlines, burn }) => {
            const spent = projectSpend(burn);
            return (
              <tr
                key={id}
                role="row"
                className="border-b border-border/40 align-top not-print:@max-4xl:grid not-print:@max-4xl:grid-cols-2 not-print:@max-4xl:gap-x-3 not-print:@max-4xl:gap-y-2 not-print:@max-4xl:py-3"
              >
                <th
                  role="rowheader"
                  scope="row"
                  className="py-2.5 pr-3 text-left font-normal not-print:@max-4xl:col-span-2 not-print:@max-4xl:block not-print:@max-4xl:p-0"
                >
                  <Link href={`/projects/${id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
                    {name}
                  </Link>
                  <p className="text-xs text-muted-foreground">{projectStatusText(status)}</p>
                </th>
                <Cell column="Phase">{projectPhaseText(deliveryPhase)}</Cell>
                <Cell column="Next due">
                  {!deadlines.available ? (
                    <NotAvailable reason={deadlines.unavailableReason} />
                  ) : deadlines.next ? (
                    <>
                      <p>{deadlines.next.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {inWords(deadlines.next.kind)} · {formatWorkDeadlineDate(deadlines.next.dueOn)}
                      </p>
                    </>
                  ) : (
                    "None"
                  )}
                </Cell>
                <Cell column="Open with a date">{deadlines.available ? deadlines.openDatedCount : <NotAvailable />}</Cell>
                <Cell column="Overdue" className={deadlines.overdueCount > 0 ? "font-semibold text-red-700 dark:text-red-300" : ""}>
                  {deadlines.available ? deadlines.overdueCount : <NotAvailable />}
                </Cell>
                <Cell column="Budget">
                  {burn.budgetAmount !== null ? (
                    formatMoney(burn.budgetAmount, { precision: "auto" })
                  ) : hasNoProjectBudget(burn) ? (
                    <span className="text-muted-foreground">{burn.unavailableReason}</span>
                  ) : (
                    <NotAvailable reason={burn.unavailableReason} />
                  )}
                </Cell>
                <Cell column="Spent">
                  {spent !== null ? formatMoney(spent, { precision: "auto" }) : <NotAvailable />}
                </Cell>
                <Cell column="Used">
                  {burn.burnPercent !== null ? (
                    <>
                      <p>{percentUsedText(burn.burnPercent)}</p>
                      <p className="text-xs text-muted-foreground">
                        {burn.basis === "deliverable_budgets" ? "of the deliverable budgets" : "of the project budget"}
                      </p>
                      {burn.unlinkedSpend !== null ? (
                        <p className="text-xs text-muted-foreground">
                          Leaves out {formatMoney(burn.unlinkedSpend, { precision: "auto" })} not linked to a deliverable
                        </p>
                      ) : null}
                    </>
                  ) : hasNoProjectBudget(burn) ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <NotAvailable />
                  )}
                </Cell>
                <Cell column="Updated" className="whitespace-nowrap">
                  {formatWorkDeadlineDate(calendarDayOf(updatedAt, timeZone)) ?? "Not available"}
                </Cell>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.some(({ burn }) => hasNoProjectBudget(burn)) ? (
        <p className="mt-3 text-xs text-muted-foreground">Used needs a budget for the project or for every deliverable.</p>
      ) : null}
    </div>
  );
}
