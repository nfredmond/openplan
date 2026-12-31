import { z } from "zod";
import { exactAmountSchema } from "@/lib/grants/award-handoff";
import { replacedEntries } from "@/lib/grants/correction-history";
import { computeInvoiceRetentionWithheld, computeNetInvoiceAmount } from "@/lib/invoicing/invoice-records";
import { requestDate } from "@/lib/invoicing/request-date-schema";
import { moneyCents } from "@/lib/money/optional-amount";

const receiptAmount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).transform(value => moneyCents(value));
const receiptId = z.string().regex(/^\S+$/);
const receiptHistory = z.object({
  award_handoff_revision_id: z.string().nullish(),
  handoff_applicable_revision_id: z.string().nullish(),
  request_receipts: z.array(z.object({
    id: receiptId,
    recorded_at: z.iso.datetime({ offset: true }),
    line: z.number().int().positive(),
    corrects: receiptId.nullable(),
    withdrawn: z.boolean(),
    kind: z.enum(["payment", "retention"]),
    amount: receiptAmount,
    disallowed: receiptAmount,
    day: requestDate,
    reference: z.string().nullish(),
    note: z.string().nullish(),
    reason: z.string().nullish(),
  })),
});

const settlement = z.object({
  status: z.enum(["paid", "approved_for_payment"]),
  amount: exactAmountSchema,
  retention_amount: exactAmountSchema.nullish(),
  retention_percent: exactAmountSchema.nullish(),
  invoice_date: requestDate.nullish(),
  paid_date: requestDate.nullish(),
});

/** Validate the computed field before treating an empty history as a manual payment.
 * Readers selecting paid_date must also reject an omitted date on a settled deposit. */
export function hasValidReceiptHistories(invoices: readonly unknown[], options?: { paidDateSelected: boolean }): boolean {
  const ids = new Set<string>();
  for (const invoice of invoices) {
    const parsed = receiptHistory.safeParse(invoice);
    if (!parsed.success) return false;
    const rows = parsed.data.request_receipts;
    if (!rows.length) continue;
    // A request with deposits cannot be bound to award terms. Its award
    // may have acquired terms later, leaving the original ledger intact.
    if (parsed.data.award_handoff_revision_id != null || parsed.data.handoff_applicable_revision_id != null) return false;
    // The writer copies the original entry on withdrawal. A correction can
    // change the day or amounts, but can never turn a deposit into retention.
    const replaced = replacedEntries(rows, (row, prior) => {
      if (row.kind !== prior.kind || !row.reason?.trim()) return false;
      return !row.withdrawn || (row.day === prior.day && row.amount === prior.amount &&
        row.disallowed === prior.disallowed && row.reference === prior.reference && row.note === prior.note);
    });
    if (!replaced) return false;

    const activeReferences = new Set<string>();
    let payment = BigInt(0), retention = BigInt(0);
    let firstPayment: string | undefined;
    let lastPayment: string | undefined;
    let firstRelease: string | undefined;
    for (const row of rows) {
      if (row.corrects === null && row.reason != null) return false;
      if (ids.has(row.id)) return false;
      ids.add(row.id);
      const total = row.amount + row.disallowed;
      if (total === BigInt(0) || (row.disallowed > 0 && !row.note?.trim())) return false;
      if (row.withdrawn || replaced.has(row.id)) continue;
      // The writer allows one bank reference across requests, or for
      // different deposits on one request. Only active rows count.
      if (row.reference != null) {
        const key = `${row.kind}:${row.day}:${row.amount}:${row.reference.toLowerCase()}`;
        if (activeReferences.has(key)) return false;
        activeReferences.add(key);
      }
      if (row.kind === "payment") {
        payment += total;
        if (!firstPayment || row.day < firstPayment) firstPayment = row.day;
        if (row.amount > 0 && (!lastPayment || row.day > lastPayment)) lastPayment = row.day;
      } else {
        retention += total;
        if (!firstRelease || row.day < firstRelease) firstRelease = row.day;
      }
    }
    if (!firstPayment && !firstRelease) continue;

    const request = settlement.safeParse(invoice);
    if (!request.success) return false;
    const { status, amount, retention_amount, retention_percent, paid_date, invoice_date } = request.data;
    if (firstPayment) {
      if (invoice_date && firstPayment < invoice_date) return false;
      const net = moneyCents(computeNetInvoiceAmount(amount, retention_amount, retention_percent));
      if (status === "paid") {
        // Only cash against the original net sets the payment date.
        if (payment !== net || !lastPayment) return false;
        if ((options?.paidDateSelected || paid_date !== undefined) && paid_date !== lastPayment) return false;
      } else if (payment >= net) return false;
    }
    if (firstRelease) {
      const held = moneyCents(computeInvoiceRetentionWithheld(amount, retention_amount, retention_percent));
      const earliest = lastPayment ?? paid_date ?? invoice_date;
      if (status !== "paid" || retention > held || (earliest && firstRelease < earliest)) return false;
    }
  }
  return true;
}
