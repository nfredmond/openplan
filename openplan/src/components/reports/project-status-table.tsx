import Link from "next/link";
import { inWords } from "@/lib/text/words";
import { formatMoney } from "@/lib/money/format";
import type { ProjectPortfolioRow } from "@/lib/projects/portfolio";
import { projectPhaseText, projectStatusText } from "@/lib/projects/status-report";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

const HEADINGS = ["Project", "Phase", "Next due", "Open dated", "Overdue", "Budget", "Spent", "Used", "Updated"];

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
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[60rem] border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border/70 text-left text-label text-muted-foreground">
            {HEADINGS.map((heading) => (
              <th key={heading} scope="col" className="py-2 pr-3 font-semibold">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, name, status, deliveryPhase, updatedAt, deadlines, burn }) => (
            <tr key={id} className="border-b border-border/40 align-top">
              <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                <Link href={`/projects/${id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
                  {name}
                </Link>
                <p className="text-xs text-muted-foreground">{projectStatusText(status)}</p>
              </th>
              <td className="py-2.5 pr-3">{projectPhaseText(deliveryPhase)}</td>
              <td className="py-2.5 pr-3">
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
              </td>
              <td className="py-2.5 pr-3">{deadlines.available ? deadlines.openDatedCount : <NotAvailable />}</td>
              <td className={deadlines.overdueCount > 0 ? "py-2.5 pr-3 font-semibold text-red-700 dark:text-red-300" : "py-2.5 pr-3"}>
                {deadlines.available ? deadlines.overdueCount : <NotAvailable />}
              </td>
              <td className="py-2.5 pr-3">
                {burn.budgetAmount !== null ? formatMoney(burn.budgetAmount, { precision: "auto" }) : <NotAvailable reason={burn.unavailableReason} />}
              </td>
              <td className="py-2.5 pr-3">
                {burn.actualToDate !== null ? formatMoney(burn.actualToDate, { precision: "auto" }) : <NotAvailable />}
                {burn.unlinkedSpend !== null ? (
                  <p className="text-xs text-muted-foreground">
                    {formatMoney(burn.unlinkedSpend, { precision: "auto" })} more is not linked to a deliverable
                  </p>
                ) : null}
              </td>
              <td className="py-2.5 pr-3">
                {burn.burnPercent !== null ? (
                  <>
                    <p>{burn.burnPercent}%</p>
                    <p className="text-xs text-muted-foreground">{burn.basis === "deliverable_budgets" ? "of the deliverable budgets" : "of the project budget"}</p>
                  </>
                ) : (
                  <NotAvailable />
                )}
              </td>
              <td className="whitespace-nowrap py-2.5">
                {formatWorkDeadlineDate(calendarDayOf(updatedAt, timeZone)) ?? "Not available"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
