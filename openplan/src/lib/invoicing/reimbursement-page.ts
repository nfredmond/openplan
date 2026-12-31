import { isMissingPublicTable, looksLikePendingSchema } from "@/lib/supabase/pending-schema";

type InvoicePage = {
  data: unknown;
  error: { message?: string | null; code?: string | null } | null;
};

/** Only the first page can establish that invoicing has not been installed.
 * Once rows have arrived, a missing table means the list is incomplete. */
export async function readReimbursementPage(from: number, query: PromiseLike<InvoicePage>) {
  const page = await query;
  if (page?.error) {
    const failure = { ...page.error, message: page.error.message ?? "Invoice read failed." };
    if (looksLikePendingSchema(failure.message) && (from > 0 || !isMissingPublicTable(failure, "billing_invoice_records"))) {
      return { data: null, error: { message: "The reimbursement invoice details are unavailable." } };
    }
    return { data: null, error: failure };
  }
  if (!Array.isArray(page?.data)) {
    return { data: null, error: { message: "The reimbursement invoice list is incomplete." } };
  }
  return { data: page.data, error: null };
}
