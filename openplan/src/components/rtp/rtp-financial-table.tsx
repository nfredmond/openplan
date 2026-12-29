import { RTP_PERIOD_COLUMNS, rtpPeriodCells, type RtpFiscalBandResult } from "@/lib/rtp/fiscal-constraint";

export function RtpFinancialTable({ bands, audience }: {
  bands: RtpFiscalBandResult[];
  audience: "staff" | "public";
}) {
  if (!bands.length) return null;
  return (
    <div role="region" aria-label="Revenue and costs by period" tabIndex={0} className="mt-4 overflow-x-auto print:overflow-visible">
      <table className="w-full border-collapse text-sm print:block">
        <caption className="sr-only">Revenue, cost, and balance for each period of this plan</caption>
        <thead className="print:hidden">
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th scope="col" className="py-2 pr-3 text-left font-medium">Period</th>
            {RTP_PERIOD_COLUMNS.map((label) => (
              <th key={label} scope="col" className="whitespace-nowrap py-2 pr-3 text-right font-medium">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="print:block">
          {bands.map((band) => (
            <tr key={band.bandId} className="border-b border-border/50 align-top print:grid print:break-inside-avoid print:grid-cols-2">
              <th scope="row" className="min-w-36 py-2 pr-3 text-left font-normal [overflow-wrap:anywhere] print:col-span-2">
                <span className="font-medium text-foreground">{band.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {band.startYear}–{band.endYear}
                  {audience === "staff" && band.expenditureYearAssumed ? " · midpoint assumed for escalation" : null}
                </span>
              </th>
              {rtpPeriodCells(band).map((cell, index) => (
                <td key={RTP_PERIOD_COLUMNS[index]} className="py-2 pr-3 text-right tabular-nums print:text-left">
                  <span className="hidden print:inline">{RTP_PERIOD_COLUMNS[index]}: </span>
                  {cell}
                  {index === RTP_PERIOD_COLUMNS.length - 1 && band.blockers.map((blocker) => (
                    <span key={blocker.code} className="block min-w-36 text-xs text-muted-foreground">
                      {audience === "public" ? blocker.publicDetail : blocker.detail}
                    </span>
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
