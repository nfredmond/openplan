import { moneyCents, moneyFromCents } from "./optional-amount";

type AmountResult<T> = { ok: true; value: T | null } | { ok: false; message: string };
export type TypedAmount = AmountResult<number>;

// Use text inputs. A number input can turn an invalid entry into a request to clear it.
// Check grouping before removing punctuation and keep exact digits for decimal APIs.
export function readTypedDecimal(raw: string, label: string): AmountResult<string> {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  const match = /^([-\u2212]?)\s*\$?\s*((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/.exec(text);
  if (!match) return { ok: false, message: "Give the " + label + " in dollars and cents, such as $1,250.50." };
  if (match[1]) return { ok: false, message: "The " + label + " cannot be less than zero." };
  const digits = match[2].replaceAll(",", "");
  if ((digits.split(".")[1] ?? "").length > 2) {
    return { ok: false, message: "Give the " + label + " to the cent, with no more than two decimal places." };
  }
  return { ok: true, value: digits.startsWith(".") ? "0" + digits : digits };
}

export function readTypedAmount(raw: string, label: string): TypedAmount {
  const parsed = readTypedDecimal(raw, label);
  if (!parsed.ok) return parsed;
  if (parsed.value === null) return { ok: true, value: null };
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
