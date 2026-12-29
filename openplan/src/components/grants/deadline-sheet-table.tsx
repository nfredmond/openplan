import { STACKED_CELL, StackedCellLabel } from "@/components/ui/data-table";
import Link from "next/link";
import {
  matchZeroOrBlankText,
  NOT_RECORDED,
  recordedAwardAmount,
  recordedMatchAmount,
  type DeadlineSheetSection,
} from "@/lib/grants/deadline-sheet";
import { formatMoney } from "@/lib/money/format";
import { formatFundingAwardRiskFlagLabel } from "@/lib/programs/catalog";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

function money(value: number | string | null, currency: string | null, absent: string = NOT_RECORDED): string {
  const text = formatMoney(value, { precision: "auto", currency, absent });
  // No dollar sign on an amount whose currency is not known, as the file says.
  return currency || value === null ? text : `${text.replace("$", "")}, currency not recorded`;
}

/** A total, with what it leaves out. `absent` says what a left-out figure is. */
function Total({ label, value, missing, currency, absent }: {
  label: "Amount" | "Match";
  value: number | string | null;
  missing: number;
  currency: string | null;
  absent?: string;
}) {
  return (
    <td role="cell" className={`${STACKED_CELL} font-semibold tabular-nums @4xl:text-right`}>
      <StackedCellLabel>{label}</StackedCellLabel>
      <div>
        {money(value, currency, absent)}
        {value !== null && missing > 0 ? (
          <p className="text-xs font-normal text-muted-foreground">{absent ? `${missing} at ${absent}` : `${missing} not recorded`}</p>
        ) : null}
      </div>
    </td>
  );
}

/** One list on the deadline sheet: an award a line, then a total for each currency. */
export function DeadlineSheetTable({
  caption,
  dateHeading,
  section,
  timeZone,
}: {
  caption: string;
  /** The date column, or none for awards whose dates are in their award conditions. */
  dateHeading: "Obligate by" | "Spend by" | "Obligated on" | null;
  section: DeadlineSheetSection;
  timeZone: string;
}) {
  const { rows, subtotals } = section;
  const row = "grid gap-2 py-3 align-top @4xl:table-row @4xl:py-0";
  return (
    <div className="@container mt-4 overflow-x-auto [overflow-wrap:anywhere]">
      <table role="table" className="block w-full border-collapse text-sm @4xl:table">
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup" className="hidden @4xl:table-header-group">
          <tr role="row" className="border-b border-border/70 text-left text-label text-muted-foreground">
            <th role="columnheader" scope="col" className="py-2 pr-3 font-semibold">Project</th>
            <th role="columnheader" scope="col" className="py-2 pr-3 font-semibold">Award</th>
            <th role="columnheader" scope="col" className="py-2 pr-3 text-right font-semibold">Amount</th>
            <th role="columnheader" scope="col" className="py-2 pr-3 text-right font-semibold">Match</th>
            {dateHeading ? <th role="columnheader" scope="col" className="py-2 pr-3 font-semibold">{dateHeading}</th> : null}
            <th role="columnheader" scope="col" className="py-2 font-semibold">Risk</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @4xl:table-row-group">
          {rows.map(({ award, day, overdue, needsReview }) => (
            <tr role="row" key={award.id} className={`${row} border-b border-border/40`}>
              <td role="cell" className={STACKED_CELL}><StackedCellLabel>Project</StackedCellLabel>{award.projectName ?? "Project unavailable"}</td>
              <th role="rowheader" scope="row" className="block text-left font-normal @4xl:table-cell @4xl:py-3 @4xl:pr-4">
                <Link
                  href={award.conditions
                    ? `/grants/award-conditions?awardId=${award.id}`
                    : `/projects/${award.projectId}#project-funding-opportunities`}
                  className="font-medium text-foreground underline-offset-2 hover:underline"
                >
                  {award.title}
                </Link>
              </th>
              <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}><StackedCellLabel>Amount</StackedCellLabel>{money(recordedAwardAmount(award), award.currencyCode)}</td>
              <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                <StackedCellLabel>Match</StackedCellLabel>
                {money(recordedMatchAmount(award), award.currencyCode, matchZeroOrBlankText(award.currencyCode))}
              </td>
              {dateHeading ? (
                <td role="cell" className={STACKED_CELL}>
                  <StackedCellLabel>{dateHeading}</StackedCellLabel>
                  <div>
                    {formatWorkDeadlineDate(day ?? award.obligatedOn, timeZone) ?? NOT_RECORDED}
                    {overdue ? <p className="font-semibold text-red-700 dark:text-red-300">Overdue</p> : null}
                    {needsReview ? <p className="text-xs text-muted-foreground">Billing closed. Confirm it was obligated.</p> : null}
                  </div>
                </td>
              ) : null}
              <td role="cell" className={STACKED_CELL}>
                <StackedCellLabel>Risk</StackedCellLabel>
                {award.riskFlag === "none" ? "None" : formatFundingAwardRiskFlagLabel(award.riskFlag)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot role="rowgroup" className="block @4xl:table-footer-group">
          {subtotals.map(({ currency, amount, amountMissing, match, matchMissing }) => (
            <tr role="row" key={currency ?? "none"} className={row}>
              <th role="rowheader" scope="row" colSpan={2} className="block text-left font-semibold @4xl:table-cell @4xl:py-3">
                {currency ? `Total (${currency})` : "Total"}
              </th>
              <Total label="Amount" value={amount} missing={amountMissing} currency={currency} />
              <Total label="Match" value={match} missing={matchMissing} currency={currency} absent={matchZeroOrBlankText(currency)} />
              <td role="cell" className="hidden @4xl:table-cell" colSpan={dateHeading ? 2 : 1} />
            </tr>
          ))}
        </tfoot>
      </table>
    </div>
  );
}
