import { z } from "zod";
import { exactAmountSchema } from "@/lib/grants/award-handoff";
import { replacedEntries } from "@/lib/grants/correction-history";
import { computeInvoiceRetentionWithheld, computeNetInvoiceAmount } from "@/lib/invoicing/invoice-records";
import { requestDate } from "@/lib/invoicing/request-date-schema";
import { moneyCents } from "@/lib/money/optional-amount";

const receiptAmount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const receiptId = z.string().regex(/^\S+$/);
const receiptHistory = z.object({
  request_receipts: z.array(z.object({
    id: receiptId,
    corrects: receiptId.nullable(),
    withdrawn: z.boolean(),
    kind: z.enum(["payment", "retention"]),
    amount: receiptAmount,
    disallowed: receiptAmount,
    day: requestDate,
    reference: z.string().nullish(),
    note: z.string().nullish(),
  })),
});

const settlement = z.object({
  status: z.enum(["paid", "approved_for_payment"]),
  amount: exactAmountSchema,
  retention_amount: exactAmountSchema.nullish(),
  retention_percent: exactAmountSchema.nullish(),
});

/** Check the computed field before either award reader can treat missing
 * history as a legacy payment. A correction must resolve on its own invoice. */
export function hasValidReceiptHistories(invoices: readonly unknown[]): boolean {
  const ids = new Set<string>();
  for (const invoice of invoices) {
    const parsed = receiptHistory.safeParse(invoice);
    if (!parsed.success) return false;
    const rows = parsed.data.request_receipts;
    if (!rows.length) continue;
    const replaced = replacedEntries(rows, () => true);
    if (!replaced) return false;

    const settled: Partial<Record<"payment" | "retention", bigint>> = {};
    for (const row of rows) {
      if (ids.has(row.id)) return false;
      ids.add(row.id);
      if (row.withdrawn || replaced.has(row.id)) continue;
      settled[row.kind] = (settled[row.kind] ?? BigInt(0)) + moneyCents(row.amount) + moneyCents(row.disallowed);
    }
    const { payment, retention } = settled;
    if (payment === undefined && retention === undefined) continue;

    // An active deposit on a paid request must account for the whole net.
    // A manually paid request can have only a later retention release.
    const request = settlement.safeParse(invoice);
    if (!request.success) return false;
    const { status, amount, retention_amount, retention_percent } = request.data;
    const net = moneyCents(computeNetInvoiceAmount(amount, retention_amount, retention_percent));
    const held = moneyCents(computeInvoiceRetentionWithheld(amount, retention_amount, retention_percent));
    if (payment !== undefined && (status === "paid" ? payment !== net : payment >= net)) return false;
    if (retention !== undefined && (status !== "paid" || retention > held)) return false;
  }
  return true;
}
