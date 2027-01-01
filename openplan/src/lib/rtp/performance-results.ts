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

export type ResultYear<T extends PerformanceResult> = { year: number; result: T | null; withdrawn: boolean };

/**
 * The input is ordered by measure, year and record id. Multiple units may share a year.
 * A year whose last entry was withdrawn is told apart from a year nobody entered.
 */
export function resultYears<T extends PerformanceResult>(rows: readonly T[]) {
  const replaced = new Set(rows.map((row) => row.corrects));
  const latest = rows.filter((row) => !replaced.has(row.id));
  const current = new Set(latest.filter((row) => !row.withdrawn).map((row) => row.yr));
  const years: ResultYear<T>[] = [];
  for (const row of latest) {
    const last = years.at(-1)?.year ?? row.yr;
    if (row.withdrawn && (current.has(row.yr) || years.at(-1)?.year === row.yr)) continue;
    for (let year = last + 1; year < row.yr; year++) years.push({ year, result: null, withdrawn: false });
    years.push({ year: row.yr, result: row.withdrawn ? null : row, withdrawn: row.withdrawn });
  }
  return years;
}

/** What a year with no current result prints. */
export function emptyYear({ withdrawn }: { withdrawn: boolean }) {
  return withdrawn ? "Withdrawn" : "No result";
}

/** NUMERIC(18,4) as decimal text, with no rounding at the JSON boundary. */
export function measureDecimal(value: number | string | null | undefined): string | null {
  return decimalText(value, /^-?\d{1,14}(?:\.\d{1,4})?$/);
}

/** Earlier transcriptions can contain more digits than a plan accepts.
 * Keep the source figure intact when comparing it with the stored measure. */
export function sourceMeasureDecimal(value: number | string) {
  if (typeof value === "number" && Number.isFinite(value) && String(value).includes("e")) return String(value);
  return decimalText(value, /^-?\d+(?:\.\d+)?$/);
}

function decimalText(value: number | string | null | undefined, pattern: RegExp): string | null {
  const raw = String(value ?? "").trim().replace(/^−/, "-");
  if (raw.includes(",") && !/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(raw)) return null;
  const text = raw.replaceAll(",", "").replace(/^(-?)\./, (_, sign) => sign + "0.");
  if (!pattern.test(text)) return null;
  const [integer, fraction] = text.split(".");
  const whole = integer.replace(/^(-?)0+(?=\d)/, "$1");
  const digits = fraction?.replace(/0+$/, "");
  return digits ? whole + "." + digits : whole === "-0" ? "0" : whole;
}

/** Older clients send numbers. At 2^39 their spacing exceeds one ten-thousandth. */
export function measureInput(value: unknown): string | null {
  if (typeof value === "string") return measureDecimal(value);
  return typeof value === "number" && Math.abs(value) < 2 ** 39 ? measureDecimal(value) : null;
}

/** Compute the change in ten-thousandths, including across zero. */
export function measureChange(baseline: string, target: string) {
  function scaled(text: string) {
    const [whole, digits = ""] = text.split(".");
    return BigInt(whole + digits.padEnd(4, "0"));
  }
  const delta = scaled(target) - scaled(baseline);
  const parts = String(delta).replace(/^-/, "").padStart(5, "0");
  const fraction = parts.slice(-4).replace(/0+$/, "");
  return { delta, magnitude: resultNumber(parts.slice(0, -4) + (fraction ? "." + fraction : "")) };
}

/** Commas go into the decimal text itself, so no digit passes through a float. */
export function resultNumber(value: string) {
  const [whole, fraction] = value.split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (fraction ? "." + fraction : "");
}

/** The target is the one in force when the result was entered, which the measure may since have changed. */
export function resultCells(row: PerformanceResult) {
  const unit = row.unit ? " " + row.unit : "";
  return [
    resultNumber(row.value) + unit,
    row.target_value === null ? "None" : resultNumber(row.target_value) + unit + (row.target_year ? " (" + row.target_year + ")" : ""),
    row.unit_differs ? "Unit differs" : row.difference === null ? "Not compared" : resultNumber(row.difference),
    row.own_plan ? row.source : row.source + " · " + row.plan_title,
  ];
}

export const resultHeadings = ["Year", "Result", "Target when recorded", "Difference", "Source"];

/** Printed and public copies show a measure only while it has a current result. */
export function resultTables(rows: PerformanceResult[]) {
  const grouped = new Map<string, PerformanceResult[]>();
  for (const row of rows) {
    if (!row.measure_id) continue;
    if (!grouped.has(row.measure_id)) grouped.set(row.measure_id, []);
    grouped.get(row.measure_id)!.push(row);
  }
  return [...grouped].flatMap(([id, entries]) => {
    const years = resultYears(entries);
    return years.some(({ result }) => result) ? [{ id, label: entries[0].label!, years }] : [];
  });
}
