import type { ReactNode } from "react";
import { resultCells, resultHeadings, type PerformanceResult } from "@/lib/rtp/performance-results";

export function PerformanceResultTable<T extends PerformanceResult>({ label, years, detail }: {
  label: string;
  years: { year: number; result: T | null }[];
  detail?: (row: T) => ReactNode;
}) {
  if (!years.length) return null;
  return (
    <div role="region" aria-label={label} tabIndex={0} className="min-w-0 overflow-x-auto">
      <table className="w-full text-left text-sm tabular-nums">
        <caption className="py-2 text-left font-semibold">{label}</caption>
        <thead><tr>{resultHeadings.map((heading) => <th key={heading} scope="col" className="p-2">{heading}</th>)}</tr></thead>
        <tbody>{years.map(({ year, result }) => (
          <tr key={result?.id ?? year} className="border-t align-top">
            <th scope="row" className="p-2">{year}</th>
            {result ? resultCells(result).map((value, i) => (
              <td key={i} className="p-2 [overflow-wrap:anywhere]">
                {value}
                {i === 3 && detail?.(result)}
              </td>
            )) : <td colSpan={4} className="p-2 text-muted-foreground">No result</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
