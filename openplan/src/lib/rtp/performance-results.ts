/** The database returns exact decimal text. Private fields are selected only for the working page. */
export type PerformanceResult = {
  id: string;
  rtp_cycle_id: string;
  measure_id: string | null;
  label: string | null;
  plan_title: string;
  own_plan: boolean | null;
  yr: number;
  value: string;
  unit: string | null;
  target_value: string | null;
  target_year: number | null;
  unit_differs: boolean;
  difference: string | null;
  source: string;
  corrects: string | null;
  withdrawn: boolean;
};

export type ResultEntry = PerformanceResult & {
  measure_label: string;
  measure_key: string;
  recorded_at: string;
  reason: string | null;
  note: string | null;
};

export function currentResults<T extends PerformanceResult>(rows: readonly T[]) {
  const replaced = new Set(rows.map((row) => row.corrects));
  return rows.filter((row) => !row.withdrawn && !replaced.has(row.id));
}

/** The input is ordered by measure, year and record id. Multiple units may share a year. */
export function resultYears<T extends PerformanceResult>(rows: readonly T[]) {
  const years: { year: number; result: T | null }[] = [];
  for (const result of currentResults(rows)) {
    for (let year = (years.at(-1)?.year ?? result.yr) + 1; year < result.yr; year++) {
      years.push({ year, result: null });
    }
    years.push({ year: result.yr, result });
  }
  return years;
}

export function resultCells(row: PerformanceResult) {
  const unit = row.unit ? " " + row.unit : "";
  return [
    row.value + unit,
    row.target_value === null ? "No target" : row.target_value + unit + (row.target_year ? " (" + row.target_year + ")" : ""),
    row.unit_differs ? "Unit differs" : row.difference ?? "No target",
    row.own_plan ? row.source : row.source + " · " + row.plan_title,
  ];
}

export const resultHeadings = ["Year", "Result", "Target", "Difference", "Source"];

export function resultTables(rows: PerformanceResult[]) {
  const grouped = new Map<string, PerformanceResult[]>();
  for (const row of rows) {
    if (!row.measure_id) continue;
    if (!grouped.has(row.measure_id)) grouped.set(row.measure_id, []);
    grouped.get(row.measure_id)!.push(row);
  }
  return [...grouped].flatMap(([id, entries]) => {
    const years = resultYears(entries);
    return years.length ? [{ id, label: entries[0].label!, years }] : [];
  });
}
