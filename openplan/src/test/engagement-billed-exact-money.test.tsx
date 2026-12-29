import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildEngagementBilledSummary } from "@/lib/invoicing/receivables";
import { EngagementNteBar } from "@/components/invoicing/engagement-nte-bar";
import { formatInvoiceMoney } from "@/lib/invoicing/invoice-currency";
import { currencyMix, groupByCurrency } from "@/lib/money/currency-mix";

const engagement = { id: "eng-1", not_to_exceed_amount: "999999999999.99" };
// Independent literal-cent expectations. This does not call production parsing,
// arithmetic or formatting to decide the expected answer.
function literalCents(value: number | string | null): bigint {
  const text = String(value);
  expect(text).toMatch(/^-?\d+(?:\.\d{1,2})?$/);
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  return BigInt(whole + fraction.padEnd(2, "0")) * (text.startsWith("-") ? BigInt(-1) : BigInt(1));
}
function rows(count: number, draft = false, numeric = false) {
  return Array.from({ length: count }, (_, i) => ({
    engagement_id: "eng-1", status: draft ? "draft" : i % 2 ? "paid" : "sent",
    subtotal_amount: numeric ? 999999999999.99 : "999999999999.99",
    retention_amount: "0.00", total_amount: "999999999999.99",
  }));
}

describe("engagement exact money", () => {
  for (const numeric of [false, true]) {
    for (const [count, billed, remaining] of [
      [45, "4499999999999955", "-4399999999999956"],
      [91, "9099999999999909", "-8999999999999910"],
      [100, "9999999999999900", "-9899999999999901"],
    ] as const) {
      it(`retains literal cents for ${count} billed rows, numeric=${numeric}`, () => {
        const result = buildEngagementBilledSummary(engagement, rows(count, false, numeric));
        const transported = JSON.parse(JSON.stringify(result));
        expect(literalCents(transported.billedToDate)).toBe(BigInt(billed));
        expect(literalCents(transported.remaining)).toBe(BigInt(remaining));
        expect(result.isOverNte).toBe(true);
        expect(result.draftedUnbilled).toBe(0);
      });
      it(`retains literal cents for ${count} draft rows, numeric=${numeric}`, () => {
        const result = buildEngagementBilledSummary(engagement, rows(count, true, numeric));
        expect(literalCents(result.draftedUnbilled)).toBe(BigInt(billed));
        expect(result.billedToDate).toBe(0);
        expect(result.notToExceed).toBe(999999999999.99);
        expect(result.remaining).toBe(999999999999.99);
        expect(result.isOverNte).toBe(false);
      });
    }
  }
  it("keeps ordinary numeric output and legitimate ceiling equality and one-cent overrun", () => {
    const base = [{ engagement_id: "eng-1", status: "sent", subtotal_amount: "999999999999.98" }];
    const equal = buildEngagementBilledSummary(engagement, [...base, { engagement_id: "eng-1", status: "paid", subtotal_amount: "0.01" }]);
    expect(equal.billedToDate).toBe(999999999999.99);
    expect(equal.remaining).toBe(0);
    expect(equal.isOverNte).toBe(false);
    const over = buildEngagementBilledSummary(engagement, [...base, { engagement_id: "eng-1", status: "paid", subtotal_amount: "0.02" }]);
    expect(over.remaining).toBe(-0.01);
    expect(over.isOverNte).toBe(true);
  });
  it("keeps gross retention, status and strict attribution independent", () => {
    const result = buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: 10 }, [
      { engagement_id: "eng-1", status: "sent", subtotal_amount: 11, total_amount: 8.8, retention_amount: 2.2 },
      { engagement_id: "eng-1", status: "draft", subtotal_amount: 2.5 },
      { engagement_id: "eng-1", status: "void", subtotal_amount: null },
      { engagement_id: "foreign", status: "paid", subtotal_amount: "broken" },
      { engagement_id: null, status: "sent", subtotal_amount: 100 },
    ]);
    expect(result).toEqual({ billedToDate: 11, draftedUnbilled: 2.5, notToExceed: 10, remaining: -1, isOverNte: true });
  });
  it("preserves empty supplied sets, absent identity and recorded zero", () => {
    for (const invoices of [null, undefined, []]) {
      expect(buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: 0 }, invoices))
        .toEqual({ billedToDate: 0, draftedUnbilled: 0, notToExceed: 0, remaining: 0, isOverNte: false });
    }
    expect(buildEngagementBilledSummary({}, rows(45))).toEqual({ billedToDate: 0, draftedUnbilled: 0, notToExceed: null, remaining: null, isOverNte: false });
  });
  it("preserves buckets when the ceiling is absent or invalid", () => {
    const invoices = [{ engagement_id: "eng-1", status: "sent", subtotal_amount: 7 }, { engagement_id: "eng-1", status: "draft", subtotal_amount: 2 }];
    expect(buildEngagementBilledSummary({ id: "eng-1" }, invoices)).toEqual({ billedToDate: 7, draftedUnbilled: 2, notToExceed: null, remaining: null, isOverNte: false });
    for (const invalid of ["bad", "", "1.001", -1, NaN, Infinity]) {
      expect(buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: invalid }, invoices))
        .toEqual({ billedToDate: 7, draftedUnbilled: 2, notToExceed: null, remaining: null, isOverNte: null, unavailable: { notToExceed: "invalid" } });
    }
  });
  it("isolates missing and invalid billed or draft buckets", () => {
    for (const value of [null, undefined, "bad", "2junk", "1.001", -1, NaN, Infinity]) {
      for (const badDraft of [false, true]) {
        const result = buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: 10 }, [
          { engagement_id: "eng-1", status: "sent", subtotal_amount: badDraft ? 7 : value },
          { engagement_id: "eng-1", status: "draft", subtotal_amount: badDraft ? value : 2 },
        ]);
        expect(result.billedToDate).toBe(badDraft ? 7 : null);
        expect(result.draftedUnbilled).toBe(badDraft ? null : 2);
        expect(result.remaining).toBe(badDraft ? 3 : null);
        expect(result.isOverNte).toBe(badDraft ? false : null);
        expect(result.unavailable).toEqual({ [badDraft ? "draftedUnbilled" : "billedToDate"]: value == null ? "missing" : "invalid" });
      }
    }
  });
  it("renders exact summary markup with stated or unassessed currency", () => {
    const summary = buildEngagementBilledSummary(engagement, [...rows(45), ...rows(45, true)]);
    const html = renderToStaticMarkup(<EngagementNteBar summary={{ ...summary, currencies: currencyMix(["EUR"]) }} />);
    expect(html).toContain("€44,999,999,999,999.55 gross billed before retention");
    expect(html).toContain("€44,999,999,999,999.55 gross remains in draft");
    expect(html).toContain("Not-to-exceed 999,999,999,999.99 (no currency stated). Check it against the agreement in contract management.");
    expect(html).not.toMatch(/unassessed|legacy/i);
    // With no shared currency the figures stay plain and the bar says so once.
    const plain = renderToStaticMarkup(<EngagementNteBar summary={summary} />);
    expect(plain).toContain("44,999,999,999,999.55 gross billed before retention. Not-to-exceed 999,999,999,999.99. Check it");
    expect(plain.match(/no currency stated/gi)).toHaveLength(1);
    expect(plain).not.toMatch(/[$€]|unassessed|legacy/i);
    expect(formatInvoiceMoney("-0.01", null)).toBe("-0.01 (no currency stated)");
    expect(formatInvoiceMoney("90999999999999.09", "local-unit")).toBe("90,999,999,999,999.09 local-unit");
    expect(formatInvoiceMoney("90999999999999.09", "EUR")).toBe("€90,999,999,999,999.09");
    expect(formatInvoiceMoney("bad", null)).toBe("Amount unavailable");
    expect(formatInvoiceMoney(null, null)).toBe("Not recorded");
  });
  // The bar once read "4032.45 (currency unassessed) ... Legacy ceiling 60000.00 (currency unassessed)"
  // beside invoices that all said USD.
  it("writes the bar in the currency the engagement's invoices share", () => {
    const invoices = [
      { engagement_id: "eng-1", status: "sent", currency_code: "USD", subtotal_amount: "4032.45" },
      { engagement_id: "eng-1", status: "draft", currency_code: "usd", subtotal_amount: "10.00" },
      { engagement_id: "eng-1", status: "void", currency_code: "EUR", subtotal_amount: "1.00" },
      { engagement_id: "eng-2", status: "sent", currency_code: "CAD", subtotal_amount: "7.00" },
    ];
    const currencies = currencyMix(invoices.filter((invoice) => invoice.engagement_id === "eng-1" && invoice.status !== "void").map((invoice) => invoice.currency_code));
    expect(currencies).toEqual({ addable: true, currency: "USD", stated: ["USD"] });
    const summary = buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: "60000" }, invoices);
    const html = renderToStaticMarkup(<EngagementNteBar summary={{ ...summary, currencies }} />);
    // The not-to-exceed is the engagement's own figure and states no currency, so it is given none.
    expect(html).toContain("$4,032.45 gross billed before retention. Not-to-exceed 60,000.00 (no currency stated). Check it against the agreement in contract management. $10.00 gross remains in draft.");
    expect(html).not.toMatch(/unassessed|legacy/i);
    // The bar and the invoice rows on the same page write a currency with no minor unit the same way.
    expect(formatInvoiceMoney("4032.45", "JPY")).toBe("¥4,032");
    expect(renderToStaticMarkup(<EngagementNteBar summary={{ ...summary, currencies: currencyMix(["JPY"]) }} />)).toContain("¥4,032 gross billed before retention.");
  });

  it("adds amounts only when the records that state a currency state the same one", () => {
    expect(currencyMix(["USD", " usd "])).toEqual({ addable: true, currency: "USD", stated: ["USD"] });
    // Two stated currencies never add, whatever else is beside them.
    expect(currencyMix(["USD", "CAD"])).toEqual({ addable: false, currency: null, stated: ["CAD", "USD"] });
    expect(currencyMix(["USD", null, "CAD"]).addable).toBe(false);
    expect(currencyMix(["USD", "local-unit"]).addable).toBe(false);
    // Older records state none. They still add, and the total then names no currency.
    expect(currencyMix(["USD", null])).toEqual({ addable: true, currency: null, stated: ["USD"] });
    expect(currencyMix([null, undefined, " "])).toEqual({ addable: true, currency: null, stated: [] });
    expect(currencyMix([])).toEqual({ addable: true, currency: null, stated: [] });
    expect(groupByCurrency([["a", "usd"], ["b", null], ["c", "CAD"], ["d", "USD"]], ([, code]) => code).map((group) => [group.currency, group.rows.map(([id]) => id)]))
      .toEqual([["CAD", ["c"]], ["USD", ["a", "d"]], [null, ["b"]]]);
    const summary = buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: null }, []);
    const html = renderToStaticMarkup(<EngagementNteBar summary={{ ...summary, currencies: currencyMix([]) }} />);
    expect(html).toContain("0.00 gross billed before retention. No not-to-exceed recorded. No currency stated.");
  });

  it("renders unavailable fields independently without inventing zero", () => {
    const summary = buildEngagementBilledSummary({ id: "eng-1", not_to_exceed_amount: "bad" }, [{ engagement_id: "eng-1", status: "sent" }, { engagement_id: "eng-1", status: "draft", subtotal_amount: 2 }]);
    const html = renderToStaticMarkup(<EngagementNteBar summary={summary} />);
    expect(html).toContain("Gross billed calculation unavailable (missing amount)");
    expect(html).toContain("The not-to-exceed on record is not a valid amount.");
    expect(html).toContain("2.00 gross remains in draft. No currency stated.");
    expect(html).not.toContain("0.00");
  });
});
