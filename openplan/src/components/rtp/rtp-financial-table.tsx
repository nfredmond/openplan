import { STACKED_CELL, StackedCellLabel } from "@/components/ui/data-table";
import { RTP_PERIOD_COLUMNS, rtpPeriodCells, type RtpFiscalBandResult } from "@/lib/rtp/fiscal-constraint";

/**
 * Eight columns when its container is wide enough. Anywhere narrower, a phone
 * or a printed page included, each period is a labeled block, so no amount is
 * ever off to the side.
 */
export function RtpFinancialTable({ bands, audience }: {
  bands: RtpFiscalBandResult[];
  audience: "staff" | "public";
}) {
  if (!bands.length) return null;
  return (
    <div role="region" aria-label="Revenue and costs by period" tabIndex={0} className="@container mt-4 overflow-x-auto">
      <table role="table" className="block w-full border-collapse text-sm @4xl:table">
        <caption className="sr-only">Revenue, cost, and balance for each period of this plan</caption>
        <thead role="rowgroup" className="hidden @4xl:table-header-group">
          <tr role="row" className="border-b border-border text-xs text-muted-foreground">
            <th role="columnheader" scope="col" className="py-2 pr-4 text-left font-medium">Period</th>
            {RTP_PERIOD_COLUMNS.map((label) => (
              <th role="columnheader" key={label} scope="col" className="whitespace-nowrap py-2 pr-4 text-right font-medium">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @4xl:table-row-group">
          {bands.map((band) => (
            <tr
              key={band.bandId}
              role="row"
              className="grid break-inside-avoid gap-x-6 gap-y-2 border-b border-border/50 py-3 align-top @md:grid-cols-2 @4xl:table-row @4xl:py-0"
            >
              <th role="rowheader" scope="row" className="block text-left font-normal [overflow-wrap:anywhere] @md:col-span-2 @4xl:table-cell @4xl:min-w-36 @4xl:py-3 @4xl:pr-4">
                <span className="font-medium text-foreground">{band.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {band.startYear}–{band.endYear}
                  {audience === "staff" && band.expenditureYearAssumed ? " · midpoint assumed for escalation" : null}
                </span>
              </th>
              {rtpPeriodCells(band).map((cell, index) => (
                <td role="cell" key={RTP_PERIOD_COLUMNS[index]} className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                  <StackedCellLabel>{RTP_PERIOD_COLUMNS[index]}</StackedCellLabel>
                  <div>
                    {cell}
                    {index === RTP_PERIOD_COLUMNS.length - 1 && band.blockers.map((blocker) => (
                      <span key={blocker.code} className="block text-xs text-muted-foreground @4xl:min-w-36">
                        {audience === "public" ? blocker.publicDetail : blocker.detail}
                      </span>
                    ))}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
