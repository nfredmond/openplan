import { compareExactDecimals, moneyCents, moneyFromCents, parseExactDecimal } from "./optional-amount";

type AmountResult<T> = { ok: true; value: T | null } | { ok: false; message: string };
export type TypedAmount = AmountResult<number>;

// One spelling for every typed figure: plain digits, or commas in groups of three.
const FIGURE = "(?:\\d+|\\d{1,3}(?:,\\d{3})+)(?:\\.\\d+)?|\\.\\d+";
const MONEY = new RegExp("^([-\u2212]?)\\s*\\$?\\s*(" + FIGURE + ")$");
const NUMBER = new RegExp("^([-\u2212]?)(" + FIGURE + ")$");

/** A count, share or measure, which takes no dollar sign. Null when the entry cannot be read. */
export function readTypedNumber(raw: string): number | null {
  const match = NUMBER.exec(raw.trim());
  if (!match) return null;
  const value = Number((match[1] && "-") + match[2].replaceAll(",", ""));
  return Number.isFinite(value) ? value : null;
}

// Use text inputs. A number input can turn an invalid entry into a request to clear it.
// Check grouping before removing punctuation and keep exact digits for decimal APIs.
export function readTypedDecimal(raw: string, label: string, precision: "cents" | "unitRate" = "cents"): AmountResult<string> {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  const match = MONEY.exec(text);
  if (!match) {
    const example = precision === "unitRate" ? " as a dollar rate, such as $0.0125." : " in dollars and cents, such as $1,250.50.";
    return { ok: false, message: "Give the " + label + example };
  }
  if (match[1]) return { ok: false, message: "The " + label + " cannot be less than zero." };
  const digits = match[2].replaceAll(",", "").replace(/^0+(?=\d)/, "");
  if (precision === "cents" && (digits.split(".")[1] ?? "").length > 2) {
    return { ok: false, message: "Give the " + label + " to the cent, with no more than two decimal places." };
  }
  return { ok: true, value: digits.startsWith(".") ? "0" + digits : digits };
}

export function readTypedAmount(raw: string, label: string, precision: "cents" | "unitRate" = "cents"): TypedAmount {
  const parsed = readTypedDecimal(raw, label, precision);
  if (!parsed.ok) return parsed;
  if (parsed.value === null) return { ok: true, value: null };
  // A per-unit rate (for example, dollars per mile) can be less than a cent.
  if (precision === "unitRate") {
    const value = Number(parsed.value);
    const supplied = parseExactDecimal(parsed.value);
    const stored = parseExactDecimal(value);
    if (!supplied || !stored || compareExactDecimals(supplied, stored) !== 0) {
      return { ok: false, message: "The " + label + " cannot be saved accurately." };
    }
    return { ok: true, value };
  }
  const value = moneyFromCents(moneyCents(parsed.value));
  if (typeof value !== "number") return { ok: false, message: "The " + label + " is too large to save accurately." };
  return { ok: true, value };
}

/** For submit handlers that already report errors and keep the draft. */
export function typedAmountOrThrow(raw: string, label: string): number | null {
  const parsed = readTypedAmount(raw, label);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}
