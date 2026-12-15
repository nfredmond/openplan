import { describe, expect, it } from "vitest";
import { buildAwardDrawdownLedger, type DrawdownInvoiceLike } from "@/lib/invoicing/drawdown-ledger";
import { renderManagedWorksheetLedger } from "@/lib/invoicing/managed-worksheet-ledger";
import { buildReimbursementWorksheetHtml, type ReimbursementWorksheetData } from "@/lib/invoicing/reimbursement-worksheet";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";
import { htmlToPdfBlocks } from "@/lib/reports/pdf-text";
import { writeTextPdf } from "@/lib/reports/pdf-writer";

const AWARD = "11111111-1111-4111-8111-111111111111";
const CURRENT = "22222222-2222-4222-8222-222222222222";
const ORIGINAL = "22222222-2222-4222-8222-222222222223";
const FIRST = "33333333-3333-4333-8333-333333333331";
const UUID = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i;

function invoice(overrides: Partial<DrawdownInvoiceLike> = {}): DrawdownInvoiceLike {
  return {
    id: FIRST, funding_award_id: AWARD, award_handoff_revision_id: CURRENT,
    handoff_applicable_revision_id: null, currency_code: "EUR", status: "paid",
    amount: "100.01", retention_amount: "10.00", net_amount: "90.01",
    invoice_number: "SYN-01", invoice_date: "2026-11-15", due_date: "2026-12-15", paid_date: null,
    ...overrides,
  };
}

function rows(): DrawdownInvoiceLike[] {
  return [invoice(), ...[
    { status: "submitted", amount: "50.25", retention_amount: "5.00", net_amount: "45.25", award_handoff_revision_id: ORIGINAL, handoff_applicable_revision_id: CURRENT },
    { status: "approved_for_payment", amount: "20.02", retention_amount: "2.00", net_amount: "18.02" },
    { status: "internal_review", amount: "7.01", retention_amount: "0.00", net_amount: "7.01" },
    { status: "draft", amount: "8.01", retention_amount: "0.00", net_amount: "8.01" },
    { status: "rejected", amount: "9.01", retention_amount: "1.00", net_amount: "8.01" },
  ].map((overrides, index) => invoice({ ...overrides, id: `33333333-3333-4333-8333-33333333333${index + 2}`, invoice_number: `SYN-0${index + 2}`, invoice_date: "2026-12-10" }))];
}

function fixture(sourceRows = rows(), currency = "EUR", ceiling: string | number = "500.03"): ReimbursementWorksheetData {
  const built = buildAwardDrawdownLedger({
    award: { id: AWARD, current_handoff_revision_id: CURRENT, latest_handoff_revision_id: CURRENT, currency_code: currency, awarded_amount: ceiling, match_amount: "0.00" },
    invoiceRead: { ok: true, invoices: sourceRows },
  });
  const profile = resolveReimbursementProfile({ workspaceJurisdiction: null });
  if (!built.ok || profile.kind !== "resolved") throw new Error("Synthetic managed fixture did not resolve");
  return {
    workspace: { name: "Synthetic agency" }, award: { title: "Synthetic award", obligatedOn: "2026-01-02" },
    period: null, ledger: built.ledger, profile: profile.binding, currencyCode: currency,
    costs: { ok: false, pending: false, message: "Synthetic cost evidence unavailable" },
  };
}

function parse(data: ReimbursementWorksheetData): Document {
  return new DOMParser().parseFromString(renderManagedWorksheetLedger(data), "text/html");
}

function cell(root: ParentNode, label: string): string {
  const found = Array.from(root.querySelectorAll("tbody tr")).find((tr) => tr.querySelector("th")?.firstChild?.textContent === label);
  if (!found) throw new Error(`Missing semantic figure row: ${label}`);
  return found.querySelector("td")!.textContent!.replace(/\s+/g, " ").trim();
}

function position(doc: Document): HTMLTableElement {
  const table = doc.querySelector<HTMLTableElement>(".managed-ledger > table");
  if (!table) throw new Error("Missing award-position table");
  return table;
}

describe("managed worksheet ledger", () => {
  it("renders the real award-to-date ledger and each recorded status without changing inputs", () => {
    const data = fixture(), before = JSON.stringify(data);
    const doc = parse(data), summary = position(doc);
    const expected = {
      "Recorded award ceiling": "EUR 500.03", "Recorded required match": "EUR 0.00", "Claimed gross": "EUR 177.29",
      "Paid net": "EUR 90.01", "Outstanding net": "EUR 70.28", "Retention withheld on paid invoices": "EUR 10.00",
      "Proposed retention on unpaid claims": "EUR 7.00", "Draft net, not claimed": "EUR 8.01", "Rejected gross": "EUR 9.01",
      "Award ceiling minus gross claims": "EUR 322.74",
    };
    for (const [label, value] of Object.entries(expected)) expect(cell(summary, label)).toBe(value);
    const records = doc.querySelectorAll(".managed-invoice");
    expect(records).toHaveLength(6);
    expect(Array.from(records, (item) => cell(item, "Recorded status"))).toEqual(["Paid", "Submitted", "Approved for payment", "Internal review", "Draft", "Rejected"]);
    expect(cell(records[0], "Gross amount")).toBe("EUR 100.01");
    expect(cell(records[0], "Retention amount")).toBe("EUR 10.00");
    expect(cell(records[0], "Net amount")).toBe("EUR 90.01");
    expect(doc.body.textContent).toContain("Only records marked paid count as payments. Approval alone does not confirm payment.");
    expect(doc.body.textContent).toContain("They do not establish spending authorization, approval or eligibility.");
    expect(JSON.stringify(data)).toBe(before);
  });

  it("preserves explicit USD zero and maximum recorded cent amounts", () => {
    const zero = parse(fixture([invoice({ currency_code: "USD", amount: 0, retention_amount: "0.00", net_amount: 0 })], "USD", 0));
    expect(cell(position(zero), "Recorded award ceiling")).toBe("USD 0.00");
    expect(cell(zero.querySelector(".managed-invoice")!, "Gross amount")).toBe("USD 0.00");
    const large = parse(fixture([invoice({ currency_code: "USD", amount: "9999999999.99", retention_amount: "0.00", net_amount: "9999999999.99" })], "USD", "999999999999.99"));
    expect(cell(position(large), "Recorded award ceiling")).toBe("USD 999,999,999,999.99");
    expect(cell(position(large), "Award ceiling minus gross claims")).toBe("USD 990,000,000,000.00");
    expect(cell(large.querySelector(".managed-invoice")!, "Net amount")).toBe("USD 9,999,999,999.99");
    // An already-computed exact aggregate can exceed a single row's storage range.
    const aggregate = fixture();
    aggregate.ledger.managed!.invoices.paid = "900719925474099.99";
    expect(cell(position(parse(aggregate)), "Paid net")).toBe("EUR 900,719,925,474,099.99");
    const over = parse(fixture([invoice()], "EUR", "1.00"));
    expect(cell(position(over), "Award ceiling minus gross claims")).toBe("-EUR 99.01");
    expect(over.body.textContent).toContain("Check the award terms for spending authority. This difference does not establish eligibility.");
  });

  it("refuses missing incompatible or unsupported currencies without exchange or USD fallback", () => {
    for (const code of [null, "JPY", "KWD", "eur", '<img src=x onerror="bad()">']) {
      const doc = parse(fixture([invoice({ currency_code: code })]));
      expect(cell(position(doc), "Paid net")).toBe("Unassessed");
      expect(cell(doc.querySelector(".managed-invoice")!, "Net amount")).toBe("Unassessed");
      expect(doc.body.textContent).toContain("supported amount currency is missing");
      expect(doc.querySelector("img")).toBeNull();
      expect(doc.body.textContent).not.toMatch(/USD|\$/);
    }
    const mixed = parse(fixture([invoice({ currency_code: "CAD" })]));
    expect(cell(position(mixed), "Award ceiling minus gross claims")).toBe("Unassessed");
    expect(cell(mixed.querySelector(".managed-invoice")!, "Net amount")).toBe("CAD 90.01");
    expect(cell(mixed.querySelector(".managed-invoice")!, "Applicability to current terms")).toContain("unassessed");
    expect(mixed.body.textContent).toContain("No exchange is inferred.");
    const missingAward = fixture();
    missingAward.ledger.managed!.funding.currency = null;
    expect(cell(position(parse(missingAward)), "Recorded award ceiling")).toBe("Unassessed");
  });

  it("keeps missing malformed and contradictory money visible without coercion or repair", () => {
    for (const value of [null, undefined, "", "1.001", "1e2", "-1.00", "NaN", Number.NaN, Number.POSITIVE_INFINITY]) {
      const doc = parse(fixture([invoice({ amount: value })]));
      expect(cell(position(doc), "Paid net")).toBe("Unassessed");
      expect(cell(doc.querySelector(".managed-invoice")!, "Gross amount")).toBe("Unassessed");
      expect(doc.body.textContent).toContain("Missing amounts are not zero.");
    }
    const disagree = fixture([invoice({ net_amount: "80.01" })]);
    // An affirmative state supplied with contradictory source rows must not bypass the renderer's refusal.
    Object.assign(disagree.ledger.managed!.invoices, {
      state: "exact", reasons: [], grossClaimed: "100.01", paid: "80.01", outstanding: 0,
      draft: 0, rejected: 0, retentionHeld: "10.00", retentionPending: 0,
    });
    const before = JSON.stringify(disagree);
    const doc = parse(disagree);
    expect(JSON.stringify(disagree)).toBe(before);
    expect(cell(position(doc), "Paid net")).toBe("Unassessed");
    expect(cell(doc.querySelector(".managed-invoice")!, "Net amount")).toBe("EUR 80.01");
    expect(doc.body.textContent).toContain("Recorded gross, retention and net amounts disagree.");
    const missing = fixture();
    missing.ledger.managed!.funding.ceiling = null;
    expect(cell(position(parse(missing)), "Recorded award ceiling")).toBe("Unassessed");
    expect(parse(missing).body.textContent).toContain("award ceiling or required match is unavailable or invalid");
  });

  it("distinguishes original terms retained reconciliation and unresolved current applicability", () => {
    const doc = parse(fixture());
    const bound = doc.querySelectorAll(".managed-invoice")[1];
    expect(cell(bound, "Original terms")).toBe("Terms reference B927B1D07B8D2175B457");
    expect(cell(bound, "Current award terms")).toBe("Terms reference 1F83EBBB7CA32351EB6F");
    expect(cell(bound, "Retained reconciliation to terms")).toBe("Terms reference 1F83EBBB7CA32351EB6F");
    expect(cell(bound, "Applicability to current terms")).toBe("Applicable to current terms by explicit retained reconciliation.");
    for (const overrides of [
      { award_handoff_revision_id: ORIGINAL },
      { award_handoff_revision_id: null, handoff_applicable_revision_id: CURRENT },
      { funding_award_id: "11111111-1111-4111-8111-111111111112" },
      { handoff_applicable_revision_id: ORIGINAL, award_handoff_revision_id: ORIGINAL },
    ]) {
      const unknown = parse(fixture([invoice(overrides)]));
      expect(cell(unknown.querySelector(".managed-invoice")!, "Applicability to current terms")).toContain("unassessed");
      expect(cell(position(unknown), "Paid net")).toBe("Unassessed");
      if (overrides.award_handoff_revision_id === null) expect(cell(unknown.querySelector(".managed-invoice")!, "Net amount")).toBe("Unassessed");
    }
    const noVersion = fixture();
    noVersion.ledger.managed!.funding.versions = [];
    expect(cell(position(parse(noVersion)), "Recorded award ceiling")).toBe("Unassessed");
    expect(parse(noVersion).body.textContent).toContain("One current award and terms identity is not established.");
  });

  it("refuses unrecognized status classification and malformed register evidence", () => {
    for (const status of [null, "", "unexpected_status", "toString", "__proto__"]) {
      const data = fixture([invoice({ status })]);
      const doc = parse(data);
      expect(cell(position(doc), "Claimed gross")).toBe("Unassessed");
      expect(cell(doc.querySelector(".managed-invoice")!, "Recorded status")).toBe(status ? "Unrecognized recorded status" : "Not recorded");
      expect(doc.body.textContent).toContain("Aggregate classification is unassessed.");
      expect(doc.body.textContent).not.toContain("unexpected_status");
    }
    const data = fixture();
    Object.assign(data.ledger.managed!.invoices, { rows: null, reasons: { private: "not a reason" } });
    const doc = parse(data);
    expect(doc.body.textContent).toContain("Invoice register unavailable.");
    expect(doc.body.textContent).toContain("Evidence reasons are unavailable or malformed.");
    expect(cell(position(doc), "Paid net")).toBe("Unassessed");
    expect(doc.body.textContent).not.toContain("not a reason");
    const badRows = fixture();
    Object.assign(badRows.ledger.managed!.invoices, { rows: [null, 14, { id: false, amount: { value: "1.00" } }] });
    expect(parse(badRows).querySelectorAll(".managed-invoice")).toHaveLength(3);
    expect(cell(position(parse(badRows)), "Claimed gross")).toBe("Unassessed");
    const empty = parse(fixture([]));
    expect(empty.body.textContent).toContain("No invoice records in the supplied register.");
    expect(cell(position(empty), "Paid net")).toBe("EUR 0.00");
  });

  it("keeps all invoice details in an explicit date range and reports missing or invalid dates", () => {
    const data = fixture();
    data.period = { start: "2026-12-01", end: "2026-12-15" };
    const doc = parse(data), records = doc.querySelectorAll(".managed-invoice");
    expect(doc.querySelector("h2")?.textContent).toContain("award to date");
    expect(doc.body.textContent).toContain("Selected invoice-date range: 2026-12-01 to 2026-12-15.");
    expect(records).toHaveLength(6);
    expect(cell(position(doc), "Claimed gross")).toBe("EUR 177.29");
    expect(cell(records[0], "Invoice-date range")).toContain("Outside selected invoice-date range");
    expect(cell(records[1], "Invoice-date range")).toContain("Inside selected invoice-date range");
    expect(cell(records[0], "Payment date")).toBe("Not recorded");
    expect(records[0].textContent).toContain("No payment date is inferred.");
    const dated = fixture([invoice({ invoice_date: null, due_date: "2026-02-30", paid_date: "2026-12-01" })]);
    dated.period = data.period;
    const detail = parse(dated).querySelector(".managed-invoice")!;
    expect(cell(detail, "Invoice date")).toBe("Not recorded");
    expect(cell(detail, "Due date")).toBe("Unassessed: invalid recorded date");
    expect(cell(detail, "Payment date")).toBe("2026-12-01");
    expect(detail.querySelector('time[datetime="2026-12-01"]')).not.toBeNull();
    expect(cell(detail, "Invoice-date range")).toContain("membership is unassessed");
    dated.period = { start: "2026-02-30", end: null };
    expect(cell(parse(dated).querySelector(".managed-invoice")!, "Invoice-date range")).toContain("range is invalid");
  });

  it("separates closed awards documented releases imported closure and unknown evidence", () => {
    const data = fixture();
    data.award.closure = { basis: "reconciled_with_balance", closedOn: "2026-12-15", note: "Synthetic retained closeout basis", releasedAmount: 409.99 };
    let doc = parse(data);
    expect(cell(position(doc), "Award close-out")).toContain("Closed with a documented balance release.");
    expect(cell(position(doc), "Documented release at close-out")).toBe("EUR 409.99");
    expect(cell(position(doc), "Award ceiling minus gross claims")).toBe("EUR 322.74");
    expect(doc.body.textContent).toContain("Closed award. This difference is not available for new claims.");
    Object.assign(data.award.closure, { releasedAmount: "999999999999.99" });
    expect(cell(position(parse(data)), "Documented release at close-out")).toBe("EUR 999,999,999,999.99");
    data.award.closure.releasedAmount = 409.99;
    for (const basis of ["recorded_on_import", "earned_coverage", null, "unrecorded_legacy"]) {
      data.award.closure.basis = basis;
      doc = parse(data);
      expect(cell(position(doc), "Documented release at close-out")).toBe("Unassessed: no documented release established by this close-out basis.");
      expect(doc.body.textContent).not.toContain("EUR 409.99");
      if (basis === "recorded_on_import") expect(cell(position(doc), "Award close-out")).toContain("Recorded as closed on import.");
      if (basis === "earned_coverage") expect(cell(position(doc), "Award close-out")).toContain("Closed on recorded paid coverage.");
      if (!basis) expect(cell(position(doc), "Award close-out")).toContain("basis and any documented balance release are unassessed");
    }
    data.award.closure.basis = "reconciled_with_balance";
    data.award.closure.releasedAmount = null;
    expect(cell(position(parse(data)), "Documented release at close-out")).toBe("Unassessed");
    data.award.closure.releasedAmount = 0;
    expect(cell(position(parse(data)), "Documented release at close-out")).toBe("EUR 0.00");
  });

  it("escapes printable evidence and removes UUIDs from free text and record references", () => {
    const injected = '</h3><script>bad()</script><img src=x onerror="bad()"> & "quoted"';
    const data = fixture([invoice({ invoice_number: injected, rejection_reason: `See ${AWARD}`, over_ceiling_note: "ORDINARY-ONLY-NOTE", resubmits_invoice_id: FIRST })]);
    data.ledger.managed!.funding.reasons = [`Retained note ${CURRENT}: ${injected}`];
    data.award.closure = { basis: "recorded_on_import", closedOn: null, note: `${injected} ${AWARD}`, releasedAmount: null };
    const html = renderManagedWorksheetLedger(data), doc = parse(data);
    expect(doc.querySelector("script,img,[onerror],a,pre,code")).toBeNull();
    expect(doc.body.textContent).toContain(injected);
    expect(html).toContain("&lt;script&gt;");
    expect(doc.body.textContent).not.toMatch(UUID);
    expect(html).not.toMatch(UUID);
    expect(doc.body.textContent).not.toMatch(/awardId|revisionId|award_handoff_revision_id|handoff_applicable_revision_id|currency_code|\[object Object\]/);
    expect(doc.body.textContent).not.toContain("ORDINARY-ONLY-NOTE");
    expect(cell(doc.querySelector(".managed-invoice")!, "Recorded rejection reason")).toContain("See Record reference");
    expect(cell(doc.querySelector(".managed-invoice")!, "Replaces rejected invoice")).toBe("Invoice reference B2C54EDD203A5B594FCE");
  });

  it("uses stable distinct short references across renaming reordering and identifier families", () => {
    const data = fixture(), first = parse(data);
    expect(first.body.textContent).toContain("Award reference B3537BBB273E9C7EB1E8");
    expect(first.body.textContent).toContain("Terms reference 1F83EBBB7CA32351EB6F");
    const ids = Array.from(first.querySelectorAll(".managed-invoice .managed-identity"), (item) => item.textContent);
    expect(new Set(ids).size).toBe(6);
    expect(ids[0]).toBe("Invoice reference B2C54EDD203A5B594FCE");
    data.award.title = "A renamed synthetic award";
    data.ledger.managed!.invoices.rows.reverse();
    expect(Array.from(parse(data).querySelectorAll(".managed-invoice .managed-identity"), (item) => item.textContent)).toEqual([...ids].reverse());
    const shared = parse(fixture([invoice({ id: AWARD.toUpperCase(), funding_award_id: AWARD.toUpperCase(), award_handoff_revision_id: CURRENT.toUpperCase() })]));
    expect(shared.querySelector(".managed-invoice .managed-identity")!.textContent).not.toBe("Award reference B3537BBB273E9C7EB1E8");
    expect(cell(shared.querySelector(".managed-invoice")!, "Applicability to current terms")).toBe("Recorded against current terms.");
    expect(shared.body.textContent).toContain("They are not invoice numbers or an order of revisions.");
    const letterId = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    const lower = parse(fixture([invoice({ id: letterId })]));
    const upper = parse(fixture([invoice({ id: letterId.toUpperCase() })]));
    expect(upper.querySelector(".managed-invoice .managed-identity")!.textContent).toBe(lower.querySelector(".managed-invoice .managed-identity")!.textContent);
  });

  it("keeps observed status counts and locates missing payment dates without inventing payment totals", () => {
    const data = fixture([...rows(), invoice({ id: "next", paid_date: "2026-11-18" })]);
    expect(data.ledger).toMatchObject({
      claimedCount: 5, paidCount: 2, paidWithNoDateCount: 1, rejectedCount: 1, draftedCount: 1, outstandingCount: 3,
    });
    const html = buildReimbursementWorksheetHtml(data);
    expect(html).toContain("Marked paid, but a valid payment date is not recorded.");
    expect(html).not.toContain("included in paid totals");
    expect(html).toContain("Keep the award open while the funder holds retention.");
    expect(html).toContain("2026-11-18");
    data.ledger.managed!.invoices.retentionHeld = "not an amount";
    const invalid = buildReimbursementWorksheetHtml(data);
    expect(invalid).toContain("Withheld retention is unassessed.");
    expect(invalid).not.toContain("Keep the award open while the funder holds retention.");
    expect(invalid).not.toContain("not an amount");
  });

  it("does not give a year-zero date a place in an invoice range", () => {
    const data = fixture([invoice({ invoice_date: "0000-02-01" })]);
    data.period = { start: "2026-01-01", end: null };
    const detail = parse(data).querySelector(".managed-invoice")!;
    expect(cell(detail, "Invoice date")).toBe("Unassessed: invalid recorded date");
    expect(cell(detail, "Invoice-date range")).toContain("membership is unassessed");
  });

  it("retains late records and repeated invoice identity headers for printable continuation", () => {
    const many = Array.from({ length: 120 }, (_, index) => invoice({ id: `synthetic-continuation-${index}`, invoice_number: `SYN-LATE-${index}`, status: "submitted", paid_date: null }));
    const html = renderManagedWorksheetLedger(fixture(many)), doc = new DOMParser().parseFromString(html, "text/html");
    const records = doc.querySelectorAll(".managed-invoice");
    expect(records).toHaveLength(120);
    expect(records[119].querySelector("thead th[colspan='2'] h3")!.textContent).toContain("SYN-LATE-119");
    expect(records[119].querySelector("thead .managed-identity")!.textContent).toMatch(/^Invoice reference [A-F0-9]{20}$/);
    expect(cell(records[119], "Net amount")).toBe("EUR 90.01");
    for (const header of doc.querySelectorAll("tbody th")) expect(header.getAttribute("scope")).toBe("row");
    expect(position(doc).querySelector("caption")!.textContent).toBe("Award position, award to date");
    const blocks = htmlToPdfBlocks(html);
    const headers = blocks.filter((block) => block.kind === "row" && block.repeatOnBreak);
    expect(headers).toHaveLength(120);
    expect(headers.at(-1)).toMatchObject({ cells: [expect.stringContaining("SYN-LATE-119")] });
    const pdf = writeTextPdf({ title: "Synthetic managed ledger", generatedAt: null, blocks });
    expect(pdf.pageCount).toBeGreaterThan(1);
    expect(Buffer.from(pdf.bytes).toString("latin1")).toContain("SYN-LATE-119");
  });
});
