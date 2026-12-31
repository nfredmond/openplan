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

/** Commas go into the decimal text itself, so no digit passes through a float. */
export function resultNumber(value: string) {
  const [whole, fraction] = value.split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (fraction ? "." + fraction : "");
}
