export const settlement = {
  id: "deposit", kind: "payment", amount: "980.00", disallowed: "20.00",
  day: "2026-08-01", withdrawn: false, corrects: null,
};

// Spread these onto a second $1,000 invoice with no other receipt fields.
export const invalidHistories = [
  { problem: "omitted", fields: {} },
  { problem: "malformed", fields: { request_receipts: [{ ...settlement, amount: "980.001" }] } },
  { problem: "undated", fields: { request_receipts: [{ ...settlement, day: null }] } },
  { problem: "short", fields: { request_receipts: [{ ...settlement, disallowed: "0" }] } },
];
