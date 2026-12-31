export const invoicePageFailures = [
  { problem: "missing column", from: 0, data: null, error: { message: "column billing_invoice_records.request_receipt_history does not exist" } },
  { problem: "missing cached column", from: 0, data: null, error: { message: "Could not find the 'request_receipt_history' column of 'billing_invoice_records' in the schema cache" } },
  ...[0, 1].flatMap(from => [
    { problem: "null body", from, data: null, error: null },
    { problem: "object body", from, data: {}, error: null },
  ]),
];
