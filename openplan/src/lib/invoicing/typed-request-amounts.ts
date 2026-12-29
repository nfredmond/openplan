import { exactInvoiceAmounts, storageMoney } from "@/lib/grants/award-handoff";
import { readTypedDecimal } from "@/lib/money/typed-amount";

type RequestAmounts =
  | { ok: true; amount: string; retentionPercent: string; exact: ReturnType<typeof exactInvoiceAmounts> }
  | { ok: false; field: "amount" | "retentionPercent"; message: string };

/**
 * A request's gross amount and retention as typed, held to the rules the API
 * saves with, so a form can refuse at the box instead of at Save.
 */
export function readRequestAmounts(amountText: string, retentionText: string): RequestAmounts {
  const gross = readTypedDecimal(amountText, "gross amount");
  if (!gross.ok) return { ok: false, field: "amount", message: gross.message };
  if (!(Number(gross.value) > 0)) return { ok: false, field: "amount", message: "Give a gross amount above zero." };
  const amount = gross.value ?? "";
  try {
    storageMoney(amount, "invoice");
  } catch {
    return { ok: false, field: "amount", message: "The gross amount is too large to record." };
  }
  const retentionPercent = retentionText.trim();
  try {
    return { ok: true, amount, retentionPercent, exact: exactInvoiceAmounts(amount, retentionPercent) };
  } catch {
    return {
      ok: false,
      field: "retentionPercent",
      message: /^\s*[-\u2212]/.test(retentionText)
        ? "The retention percentage cannot be less than zero."
        : "Give the retention as a percentage from 0 to 100, with no more than two decimal places.",
    };
  }
}
