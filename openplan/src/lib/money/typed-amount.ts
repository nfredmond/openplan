/**
 * A money box as the planner typed it.
 *
 * Blank means "not set" and is the only entry that reads as null. Anything
 * else must be a plain figure to the cent, zero or more. A wrong entry is
 * refused with a reason and never read as blank: sent as null it would erase
 * the saved amount, and read by `parseFloat` "1,000,000" would be saved as 1.
 *
 * The box must be a text input. A `type="number"` input reports an entry it
 * cannot read as an empty string, which is the same erasure one step earlier.
 */
export type TypedAmount = { ok: true; value: number | null } | { ok: false; message: string };

const PLAIN_AMOUNT = /^(\d+\.?\d*|\.\d+)$/;

/** `label` names the box in the refusal, in lower case: "likely award amount". */
export function readTypedAmount(raw: string, label: string): TypedAmount {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  if (/^[-\u2212]/.test(text) && PLAIN_AMOUNT.test(text.slice(1).trim())) {
    return { ok: false, message: `The ${label} cannot be less than zero.` };
  }
  if (!PLAIN_AMOUNT.test(text)) {
    return { ok: false, message: `Give the ${label} as a plain number, with no commas or currency sign.` };
  }
  if ((text.split(".")[1] ?? "").length > 2) {
    return { ok: false, message: `Give the ${label} to the cent, with no more than two decimal places.` };
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    return { ok: false, message: `Give the ${label} as a plain number, with no commas or currency sign.` };
  }
  return { ok: true, value };
}
