import type { ReactNode } from "react";
import { emptyYear, resultCells, resultHeadings, type PerformanceResult, type ResultYear } from "@/lib/rtp/performance-results";

export function PerformanceResultTable<T extends PerformanceResult>({ label, years, detail }: {
  label: string;
  years: ResultYear<T>[];
  detail?: (row: T) => ReactNode;
}) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="min-w-0 overflow-x-auto">
      <table className="w-full text-left text-sm tabular-nums [overflow-wrap:normal]">
        <caption className="py-2 text-left font-semibold [overflow-wrap:anywhere]">{label}</caption>
        <thead><tr>{resultHeadings.map((heading) => <th key={heading} scope="col" className="p-2">{heading}</th>)}</tr></thead>
        <tbody>{years.map(({ year, result, withdrawn }) => (
          <tr key={result?.id ?? year} className="border-t align-top">
            <th scope="row" className="p-2">{year}</th>
            {result ? resultCells(result).map((value, i) => (
              <td key={i} className={i === 3 ? "min-w-48 p-2 [overflow-wrap:anywhere]" : "p-2"}>
                {value}
                {i === 3 && detail?.(result)}
              </td>
            )) : <td colSpan={4} className="p-2 text-muted-foreground">{emptyYear({ withdrawn })}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
