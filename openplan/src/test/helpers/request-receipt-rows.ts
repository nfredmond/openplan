import type { RequestReceipt } from "@/lib/invoicing/invoice-records";

export const deposit: RequestReceipt = {
  id: "payment", kind: "payment", day: "2026-06-02", amount: "980", disallowed: "20",
  corrects: null, withdrawn: false, reference: null, note: "Excluded costs", reason: null,
  recorded_at: "2026-06-02T12:00:00Z", line: 1,
};

export const paidClaim = {
  id: "paid", invoice_number: "PAID-1", project_id: "project-1", funding_award_id: "award-1",
  status: "paid", amount: 1000, retention_percent: 0, retention_amount: 0, net_amount: 1000,
  currency_code: "USD", award_handoff_revision_id: null, handoff_applicable_revision_id: null,
  due_date: null,
};

// Spread onto a second $1,000 paid request. Keep the first one valid and
// the invoice count unchanged so a count check alone cannot pass.
export const invalidHistories = [
  { problem: "omitted", fields: {} },
  { problem: "fractional-cent", fields: { request_receipts: [{ ...deposit, amount: "980.001" }] } },
  { problem: "undated", fields: { request_receipts: [{ ...deposit, day: null }] } },
  { problem: "short by one cent", fields: { request_receipts: [{ ...deposit, amount: "979.99" }] } },
];
