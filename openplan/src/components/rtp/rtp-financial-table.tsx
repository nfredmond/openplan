import { RTP_PERIOD_COLUMNS, rtpPeriodCells, type RtpFiscalBandResult } from "@/lib/rtp/fiscal-constraint";

/**
 * Eight columns when its container is wide enough. Anywhere narrower, a phone
 * or a printed page included, each period is a labeled block, so no amount is
 * ever off to the side. It stays stacked longer than the shared tables do:
 * escalated amounts carry cents, and six of them with a status need 64rem.
 */
export function RtpFinancialTable({ bands, audience }: {
  bands: RtpFiscalBandResult[];
  audience: "staff" | "public";
}) {
  if (!bands.length) return null;
  return (
    <div role="region" aria-label="Revenue and costs by period" tabIndex={0} className="@container mt-4 overflow-x-auto">
      <table role="table" className="block w-full border-collapse text-sm @5xl:table">
        <caption className="sr-only">Revenue, cost, and balance for each period of this plan</caption>
        <thead role="rowgroup" className="hidden @5xl:table-header-group">
          <tr role="row" className="border-b border-border text-xs text-muted-foreground">
            <th role="columnheader" scope="col" className="py-2 pr-3 text-left font-medium">Period</th>
            {RTP_PERIOD_COLUMNS.map((label) => (
              <th role="columnheader" key={label} scope="col" className="whitespace-nowrap py-2 pr-3 text-right font-medium">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @5xl:table-row-group">
          {bands.map((band) => (
            <tr
              key={band.bandId}
              role="row"
              className="grid break-inside-avoid gap-x-6 gap-y-2 border-b border-border/50 py-3 align-top @md:grid-cols-2 @5xl:table-row @5xl:py-0"
            >
              <th role="rowheader" scope="row" className="block text-left font-normal [overflow-wrap:anywhere] @md:col-span-2 @5xl:table-cell @5xl:min-w-32 @5xl:py-3 @5xl:pr-3">
                <span className="font-medium text-foreground">{band.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {band.startYear}–{band.endYear}
                  {audience === "staff" && band.expenditureYearAssumed ? " · midpoint assumed for escalation" : null}
                </span>
              </th>
              {rtpPeriodCells(band).map((cell, index) => (
                // Words may wrap between them. An amount alone stays on one line.
                <td role="cell" key={RTP_PERIOD_COLUMNS[index]} className={`grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-x-3 text-left tabular-nums @5xl:table-cell @5xl:py-3 @5xl:pr-3 @5xl:text-right ${cell.includes(" ") ? "" : "@5xl:whitespace-nowrap"}`}>
                  <span className="text-label font-semibold leading-5 text-muted-foreground @5xl:hidden">{RTP_PERIOD_COLUMNS[index]}</span>
                  <div>
                    {cell}
                    {index === RTP_PERIOD_COLUMNS.length - 1 && band.blockers.map((blocker) => (
                      <span key={blocker.code} className="block text-xs whitespace-normal text-muted-foreground @5xl:min-w-28">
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
