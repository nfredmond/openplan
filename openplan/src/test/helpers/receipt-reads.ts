export const deposit = {
  id: "payment", kind: "payment", day: "2026-04-05", amount: "980.00", disallowed: "20.00",
  corrects: null, withdrawn: false,
};

// Supply these fields on an otherwise complete $1,000 paid request.
export const invalidHistories = [
  { fault: "omitted history", fields: {} },
  { fault: "malformed receipt", fields: { request_receipts: [{ ...deposit, day: "2026-02-30" }] } },
  { fault: "short settlement", fields: { request_receipts: [{ ...deposit, amount: "979.99" }] } },
];
