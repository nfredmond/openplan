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
function Total({ value, missing, currency, absent }: {
  value: number | string | null;
  missing: number;
  currency: string | null;
  absent?: string;
}) {
  return (
    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
      {money(value, currency, absent)}
      {value !== null && missing > 0 ? (
        <p className="text-xs font-normal text-muted-foreground">{absent ? `${missing} at ${absent}` : `${missing} not recorded`}</p>
      ) : null}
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
  const cell = "py-2.5 pr-3";
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[46rem] border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border/70 text-left text-label text-muted-foreground">
            <th scope="col" className="py-2 pr-3 font-semibold">Project</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Award</th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">Amount</th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">Match</th>
            {dateHeading ? <th scope="col" className="py-2 pr-3 font-semibold">{dateHeading}</th> : null}
            <th scope="col" className="py-2 font-semibold">Risk</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ award, day, overdue, needsReview }) => (
            <tr key={award.id} className="border-b border-border/40 align-top">
              <td className={cell}>{award.projectName ?? "Project unavailable"}</td>
              <th scope="row" className={`${cell} text-left font-normal`}>
                <Link
                  href={award.conditions
                    ? `/grants/award-conditions?awardId=${award.id}`
                    : `/projects/${award.projectId}#project-funding-opportunities`}
                  className="font-medium text-foreground underline-offset-2 hover:underline"
                >
                  {award.title}
                </Link>
              </th>
              <td className={`${cell} text-right tabular-nums`}>{money(recordedAwardAmount(award), award.currencyCode)}</td>
              <td className={`${cell} text-right tabular-nums`}>
                {money(recordedMatchAmount(award), award.currencyCode, matchZeroOrBlankText(award.currencyCode))}
              </td>
              {dateHeading ? (
                <td className={cell}>
                  <span className="whitespace-nowrap">
                    {formatWorkDeadlineDate(day ?? award.obligatedOn, timeZone) ?? NOT_RECORDED}
                  </span>
                  {overdue ? <p className="font-semibold text-red-700 dark:text-red-300">Overdue</p> : null}
                  {needsReview ? <p className="text-xs text-muted-foreground">Billing closed. Confirm it was obligated.</p> : null}
                </td>
              ) : null}
              <td className="py-2.5">
                {award.riskFlag === "none" ? "None" : formatFundingAwardRiskFlagLabel(award.riskFlag)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {subtotals.map(({ currency, amount, amountMissing, match, matchMissing }) => (
            <tr key={currency ?? "none"} className="align-top">
              <th scope="row" colSpan={2} className={`${cell} text-left font-semibold`}>
                {currency ? `Total (${currency})` : "Total"}
              </th>
              <Total value={amount} missing={amountMissing} currency={currency} />
              <Total value={match} missing={matchMissing} currency={currency} absent={matchZeroOrBlankText(currency)} />
              <td colSpan={dateHeading ? 2 : 1} />
            </tr>
          ))}
        </tfoot>
      </table>
    </div>
  );
}
