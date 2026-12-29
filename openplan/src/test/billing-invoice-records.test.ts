import { describe, expect, it, vi } from "vitest";
import {
  BILLING_INVOICE_STATUSES,
  buildBillingInvoicePriorityQueue,
  classifyBillingInvoiceAwardSuggestion,
  CLAIMED_INVOICE_STATUSES,
  computeInvoiceRetentionWithheld,
  computeNetInvoiceAmount,
  computeRetentionAmount,
  isClaimedInvoiceStatus,
  filterBillingInvoiceRecordsByLinkage,
  filterBillingInvoiceRecordsByOverdueStatus,
  resolveExactBillingInvoiceAwardMatch,
  summarizeAwardSubstantiation,
  summarizeBillingInvoiceLinkage,
  summarizeBillingInvoiceRecords,
  uninvoicedCommittedAwardAmount,
} from "@/lib/invoicing/invoice-records";
import { buildAwardDrawdownLedger } from "@/lib/invoicing/drawdown-ledger";

describe("billing invoice record helpers", () => {
  it("computes retention and net amount from percentage", () => {
    expect(computeRetentionAmount(12000, 5)).toBe(600);
    expect(computeNetInvoiceAmount(12000, null, 5)).toBe(11400);
  });

  it.each([
    ["1280.15", "10", 128.02, 1152.13],
    [1280.15, 10, 128.02, 1152.13],
    ["1000.10", "5", 50.01, 950.09],
    ["999999999999.99", "12.345", 123450000000, 876549999999.99],
    ["1280.14", "10", 128.01, 1152.13],
  ])("rounds an exact half cent of %s at %s%% up, as the database does", (amount, percent, withheld, net) => {
    expect(computeInvoiceRetentionWithheld(amount, 0, percent)).toBe(withheld);
    expect(computeNetInvoiceAmount(amount, 0, percent)).toBe(net);
  });

  it("prefers explicit retention amount when present", () => {
    expect(computeNetInvoiceAmount("8000", "250", 5)).toBe(7750);
    expect(computeInvoiceRetentionWithheld("8000", "250", 5)).toBe(250);
  });

  it("partitions the status vocabulary into claimed and not claimed", () => {
    // Derived from BILLING_INVOICE_STATUSES so a status added to the CHECK
    // constraint cannot land on neither side of the partition unnoticed.
    expect([...CLAIMED_INVOICE_STATUSES]).toEqual([
      "internal_review",
      "submitted",
      "approved_for_payment",
      "paid",
    ]);
    expect(BILLING_INVOICE_STATUSES.filter((status) => !isClaimedInvoiceStatus(status))).toEqual([
      "draft",
      "rejected",
    ]);
  });

  it("summarizes drafts, submitted invoices, overdue items, and paid totals", () => {
    const summary = summarizeBillingInvoiceRecords(
      [
        { status: "draft", amount: 10000, retention_percent: 10, due_date: "2026-03-10" },
        { status: "submitted", amount: 7500, retention_percent: 5, due_date: "2026-03-01" },
        { status: "approved_for_payment", amount: 5000, retention_amount: 0, due_date: "2026-03-20" },
        { status: "paid", amount: 1200, retention_percent: 0, due_date: "2026-02-20" },
        { status: "rejected", amount: 900, retention_percent: 0, due_date: "2026-02-10" },
      ],
      "2026-03-15T12:00:00.000Z"
    );

    // Hand-derived from the five rows above:
    //   draft      10,000 less 10% =  9,000
    //   submitted   7,500 less  5% =  7,125
    //   approved    5,000 less  0  =  5,000
    //   paid        1,200 less  0  =  1,200
    //   rejected      900 less  0  =    900
    // total 23,225; claimed (all but draft and rejected) 7,125 + 5,000 + 1,200
    // = 13,325; rejected 900.
    expect(summary).toEqual({
      totalCount: 5,
      draftCount: 1,
      submittedCount: 2,
      paidCount: 1,
      // The draft is past its date too, but nobody has been asked for it yet.
      overdueCount: 1,
      overdueNetAmount: 7125,
      totalNetAmount: 23225,
      claimedNetAmount: 13325,
      // Σ GROSS over the same claimed rows — what was asked of the funder,
      // before retention. The gap to the net above IS the retention withheld.
      claimedGrossAmount: 13700,
      outstandingNetAmount: 12125,
      paidNetAmount: 1200,
      draftNetAmount: 9000,
      rejectedCount: 1,
      rejectedNetAmount: 900,
    });
  });

  /**
   * THE DEFECT THIS PINS. `totalNetAmount` includes rejected invoices, and two
   * surfaces captioned it "all non-rejected invoice records" / "already in
   * reimbursement flow" while /grants subtracted it from committed award
   * dollars to show what was left to bill. A rejected claim therefore both
   * inflated what an agency appeared to have requested and removed the same
   * money from what it appeared able to still request. `claimedNetAmount` is
   * the figure those captions describe.
   */
  it("separates what was actually claimed from the register total when a claim was rejected", () => {
    const summary = summarizeBillingInvoiceRecords(
      [
        { status: "paid", amount: 20000, retention_percent: 0 },
        { status: "submitted", amount: 10000, retention_percent: 0 },
        { status: "draft", amount: 4000, retention_percent: 0 },
        { status: "rejected", amount: 55000, retention_percent: 0 },
      ],
      "2026-03-15T12:00:00.000Z"
    );

    expect(summary.totalNetAmount).toBe(89000);
    expect(summary.claimedNetAmount).toBe(30000);
    expect(summary.rejectedNetAmount).toBe(55000);
    expect(summary.rejectedCount).toBe(1);
    // Every dollar is in exactly one of the three buckets.
    expect(summary.claimedNetAmount + summary.draftNetAmount + summary.rejectedNetAmount).toBe(
      summary.totalNetAmount
    );
  });

  /**
   * TWO MONEY FIGURES FOR ONE AUTHORIZATION, ON ONE PANEL, DISAGREEING BY THE
   * RETENTION.
   *
   * The project funding panel prints "$X still not yet invoiced" from
   * `uninvoicedCommittedAwardAmount` and "$Y not yet claimed" from the award's
   * own `AwardDrawdownLedger.remainingAgainstCeiling`. The first subtracted NET and
   * the second subtracts GROSS, so on a $500,000 award with one paid $200,000
   * invoice at 10% retention they read $320,000 and $300,000 on the same
   * screen.
   *
   * $300,000 is the correct one. Retention is withheld from PAYMENT, not from
   * the claim: the $20,000 was invoiced, is released at close-out, and is not
   * billable again as new work. The old figure overstated remaining billing
   * authority — the direction that invites an agency to over-commit an award.
   *
   * Asserted as AGREEMENT between the two functions rather than as two
   * literals, because the defect was never a wrong constant; it was two
   * definitions of one concept drifting apart.
   */
  it("agrees with the award ledger on what is left to claim, retention included", () => {
    const invoices = [{ status: "paid", amount: 200000, retention_percent: 10 }];
    const summary = summarizeBillingInvoiceRecords(invoices, "2026-03-15T12:00:00.000Z");

    // The retention really is withheld from payment in this fixture.
    expect(summary.claimedNetAmount).toBe(180000);
    expect(summary.claimedGrossAmount).toBe(200000);

    const uninvoiced = uninvoicedCommittedAwardAmount(500000, summary);
    const ledger = buildAwardDrawdownLedger({
      award: { awarded_amount: 500000 },
      invoiceRead: { ok: true, invoices },
    });

    expect(ledger.ok).toBe(true);
    if (!ledger.ok) return;

    expect(uninvoiced).toBe(300000);
    expect(ledger.ledger.remainingAgainstCeiling).toBe(300000);
    // The invariant, not the number: one authorization, one answer.
    expect(uninvoiced).toBe(ledger.ledger.remainingAgainstCeiling);
  });

  it("counts approved-for-payment as claimed but not as paid", () => {
    const summary = summarizeBillingInvoiceRecords(
      [{ status: "approved_for_payment", amount: 5000, retention_percent: 0 }],
      "2026-03-15T12:00:00.000Z"
    );

    // A funder's approval is a promise, not a deposit.
    expect(summary.claimedNetAmount).toBe(5000);
    expect(summary.paidNetAmount).toBe(0);
  });

  it("separates linked versus unlinked invoice dollars for reimbursement mismatch review", () => {
    const summary = summarizeBillingInvoiceLinkage(
      [
        { funding_award_id: "award-1", status: "paid", amount: 5000, retention_percent: 0, due_date: "2026-03-01" },
        { funding_award_id: "award-2", status: "submitted", amount: 3000, retention_percent: 10, due_date: "2026-03-10" },
        { funding_award_id: null, status: "internal_review", amount: 2000, retention_percent: 0, due_date: "2026-03-09" },
        { funding_award_id: null, status: "draft", amount: 1500, retention_percent: 0, due_date: "2026-03-12" },
      ],
      "2026-03-15T12:00:00.000Z"
    );

    expect(summary).toEqual({
      linkedCount: 2,
      unlinkedCount: 2,
      linkedNetAmount: 7700,
      unlinkedNetAmount: 3500,
      // The $1,500 draft is not a claim.
      unlinkedClaimedNetAmount: 2000,
      linkedPaidNetAmount: 5000,
      unlinkedPaidNetAmount: 0,
      linkedOverdueCount: 1,
      unlinkedOverdueCount: 1,
      linkedOverdueNetAmount: 2700,
      unlinkedOverdueNetAmount: 2000,
    });
  });

  it("filters invoice records by linkage mode", () => {
    const records = [
      { funding_award_id: "award-1", invoice_number: "OP-001" },
      { funding_award_id: null, invoice_number: "OP-002" },
      { funding_award_id: "award-2", invoice_number: "OP-003" },
    ];

    expect(filterBillingInvoiceRecordsByLinkage(records, "all")).toHaveLength(3);
    expect(filterBillingInvoiceRecordsByLinkage(records, "linked").map((record) => record.invoice_number)).toEqual([
      "OP-001",
      "OP-003",
    ]);
    expect(filterBillingInvoiceRecordsByLinkage(records, "unlinked").map((record) => record.invoice_number)).toEqual([
      "OP-002",
    ]);
  });

  it("filters invoice records down to overdue items only", () => {
    const records = [
      { invoice_number: "OP-001", status: "submitted", due_date: "2026-03-01" },
      { invoice_number: "OP-002", status: "draft", due_date: "2026-03-20" },
      { invoice_number: "OP-003", status: "paid", due_date: "2026-02-15" },
      { invoice_number: "OP-004", status: "internal_review", due_date: "2026-03-10" },
      { invoice_number: "OP-005", status: "draft", due_date: "2026-03-01" },
    ];

    expect(filterBillingInvoiceRecordsByOverdueStatus(records, "all", null, "2026-03-15T12:00:00.000Z")).toHaveLength(5);
    expect(
      filterBillingInvoiceRecordsByOverdueStatus(records, "overdue", null, "2026-03-15T12:00:00.000Z").map(
        (record) => record.invoice_number
      )
    ).toEqual(["OP-001", "OP-004"]);
  });

  it("builds a priority follow-up queue with unlinked overdue invoices first", () => {
    const queue = buildBillingInvoicePriorityQueue(
      [
        { invoice_number: "OP-001", funding_award_id: "award-1", status: "submitted", amount: 5000, due_date: "2026-03-02" },
        { invoice_number: "OP-002", funding_award_id: null, status: "submitted", amount: 3200, due_date: "2026-03-01" },
        { invoice_number: "OP-003", funding_award_id: null, status: "draft", amount: 9000, due_date: "2026-03-20" },
        { invoice_number: "OP-004", funding_award_id: null, status: "internal_review", amount: 7800, due_date: "2026-03-05" },
        { invoice_number: "OP-005", funding_award_id: "award-2", status: "approved_for_payment", amount: 6100, due_date: "2026-03-04" },
      ],
      { calendar: null, now: "2026-03-15T12:00:00.000Z", limit: 3 }
    );

    expect(queue.map((entry) => entry.record.invoice_number)).toEqual(["OP-004", "OP-002", "OP-003"]);
    expect(queue.map((entry) => entry.priorityTier)).toEqual([1, 1, 3]);
    expect(queue[0]?.reason).toContain("Overdue, with no award linked");
  });

  it("allows exact relink candidates to override default queue posture", () => {
    const queue = buildBillingInvoicePriorityQueue(
      [
        { invoice_number: "OP-001", funding_award_id: null, status: "submitted", amount: 3200, due_date: "2026-03-01", project_id: "project-1" },
        { invoice_number: "OP-002", funding_award_id: null, status: "internal_review", amount: 7800, due_date: "2026-03-05", project_id: "project-2" },
      ],
      {
        calendar: null,
        now: "2026-03-15T12:00:00.000Z",
        limit: 2,
        classifyRecord: (record) =>
          record.invoice_number === "OP-001"
            ? {
                priorityTier: 0.5,
                reason: "Exact award relink is ready now.",
                isExactRelink: true,
              }
            : null,
      }
    );

    expect(queue.map((entry) => entry.record.invoice_number)).toEqual(["OP-001", "OP-002"]);
    expect(queue[0]).toMatchObject({
      priorityTier: 0.5,
      reason: "Exact award relink is ready now.",
      isExactRelink: true,
    });
    expect(queue[1]?.isExactRelink).toBe(false);
  });

  it.each(["paid", "rejected"])("excludes %s records before classification and the queue limit", (status) => {
    const records = [
      { invoice_number: "SETTLED-UNLINKED", status, funding_award_id: null, amount: 90000 },
      { invoice_number: "SETTLED-LINKED", status, funding_award_id: "award-1", amount: 80000 },
      { invoice_number: "ACTIVE-DRAFT", status: "draft", funding_award_id: "award-1", amount: 100 },
    ];
    const classifyRecord = vi.fn(() => ({ priorityTier: 0 }));
    const now = new Date("2026-03-15T12:00:00.000Z");
    const queue = buildBillingInvoicePriorityQueue(records, { calendar: null, limit: 1, classifyRecord, now });

    expect(queue.map(({ record }) => record.invoice_number)).toEqual(["ACTIVE-DRAFT"]);
    // Classification sees only active rows, but its match context is the full scoped register.
    expect(classifyRecord.mock.calls).toEqual([[records[2], records, now]]);
    expect(records.map((record) => record.status)).toEqual([status, status, "draft"]);
  });

  it("keeps drafts and every in-flight status with overdue ordering and full exact-match context", () => {
    const records = [
      { invoice_number: "DRAFT", project_id: "p1", status: "draft", funding_award_id: null, amount: 100 },
      { invoice_number: "REVIEW", project_id: "p1", status: "internal_review", funding_award_id: null, amount: 200 },
      { invoice_number: "SUBMITTED", project_id: "p2", status: "submitted", funding_award_id: "a2", amount: 300 },
      { invoice_number: "APPROVED", project_id: "p2", status: "approved_for_payment", funding_award_id: "a2", amount: 400 },
      { invoice_number: "OVERDUE", project_id: "p3", status: "submitted", funding_award_id: "a3", amount: 10, due_date: "2026-01-01" },
    ];
    const classifyRecord = (record: (typeof records)[number], context: typeof records) =>
      resolveExactBillingInvoiceAwardMatch(record, context, [{ id: "a1", project_id: "p1" }])
        ? { priorityTier: 0, isExactRelink: true }
        : null;
    const queue = buildBillingInvoicePriorityQueue(records, { calendar: null, now: "2026-03-15T12:00:00Z", limit: 5, classifyRecord });
    expect(queue.map(({ record }) => record.invoice_number)).toEqual(["REVIEW", "DRAFT", "OVERDUE", "APPROVED", "SUBMITTED"]);
    expect(queue.map(({ isOutstanding }) => isOutstanding)).toEqual([true, false, true, true, true]);
    expect(queue.map(({ isOverdue }) => isOverdue)).toEqual([false, false, true, false, false]);
    expect(queue.every(({ isExactRelink }) => !isExactRelink)).toBe(true);
    expect(buildBillingInvoicePriorityQueue(records, { calendar: null, limit: 1, classifyRecord })[0]).toMatchObject({
      record: { invoice_number: "REVIEW" }, isExactRelink: false,
    });
  });
});

describe("invoice award suggestions and active follow-ups", () => {
  const now = "2026-12-15T12:00:00.000Z";
  const invoice = {
    id: "invoice-1", project_id: "project-1", funding_award_id: null as string | null,
    status: "draft", due_date: null as string | null, amount: 1000,
  };
  const award = {
    id: "award-1", project_id: "project-1", spending_status: "active", title: "Synthetic planning award",
  };

  it("keeps paid and rejected records out before classification and the queue limit", () => {
    const records = [
      { ...invoice, id: "paid", status: "paid", amount: 900000 },
      { ...invoice, id: "rejected", status: "rejected", amount: 800000 },
      { ...invoice, id: "late", funding_award_id: "award-1", status: "submitted", amount: 300, due_date: "2026-12-01" },
      { ...invoice, id: "pending", funding_award_id: "award-1", status: "internal_review", amount: 200 },
      { ...invoice, id: "draft", funding_award_id: "award-1", amount: 100 },
    ];
    const classifiedIds: string[] = [];
    const clock = new Date(now);
    const expectedRegister = records.map((row) => ({ ...row }));
    const queue = buildBillingInvoicePriorityQueue(records, { calendar: null,
      now: clock,
      classifyRecord: (record, allRecords, queueNow) => {
        classifiedIds.push(record.id);
        expect(allRecords).toStrictEqual(expectedRegister);
        expect(queueNow.toISOString()).toBe(now);
        return null;
      },
    });
    expect(records).toStrictEqual(expectedRegister);
    expect(clock.toISOString()).toBe(now);
    expect(classifiedIds).toEqual(["late", "pending", "draft"]);
    expect(queue.map((entry) => entry.record.id)).toEqual(["late", "pending", "draft"]);
    expect(queue.map((entry) => entry.priorityTier)).toEqual([4, 5, 6]);
    expect(queue.map((entry) => entry.netAmount)).toEqual([300, 200, 100]);
    expect(queue[2]?.reason).toBe("Not sent yet.");
    // The follow-up filter does not change the register census or its money.
    expect(summarizeBillingInvoiceLinkage(records, now)).toMatchObject({
      linkedCount: 3, unlinkedCount: 2, linkedNetAmount: 600, unlinkedNetAmount: 1700000,
      unlinkedPaidNetAmount: 900000,
    });
  });

  it("returns no follow-ups for terminal-only records or a zero limit", () => {
    expect(buildBillingInvoicePriorityQueue([{ ...invoice, status: "paid" }, { ...invoice, status: "rejected" }], { calendar: null })).toEqual([]);
    expect(buildBillingInvoicePriorityQueue([invoice], { calendar: null, limit: 0 })).toEqual([]);
    expect(buildBillingInvoicePriorityQueue(null, { calendar: null })).toEqual([]);
  });

  it("preserves the priority order across suggestions and ordinary follow-ups", () => {
    const records = [
      { ...invoice, id: "linked-draft", project_id: "other", funding_award_id: "old" },
      { ...invoice, id: "linked-outstanding", project_id: "other", funding_award_id: "old", status: "submitted" },
      { ...invoice, id: "linked-overdue", project_id: "other", funding_award_id: "old", status: "submitted", due_date: "2026-12-01" },
      { ...invoice, id: "unlinked-draft", project_id: "other" },
      { ...invoice, id: "suggested-draft", project_id: "draft-project" },
      { ...invoice, id: "unlinked-outstanding", project_id: "other", status: "submitted" },
      { ...invoice, id: "suggested-outstanding", project_id: "outstanding-project", status: "approved_for_payment" },
      { ...invoice, id: "unlinked-overdue", project_id: "other", status: "submitted", due_date: "2026-12-01" },
      { ...invoice, id: "suggested-overdue", project_id: "overdue-project", status: "submitted", due_date: "2026-12-01" },
    ];
    const awards = ["draft-project", "outstanding-project", "overdue-project"].map((project_id) => ({ ...award, id: project_id, project_id }));
    const queue = buildBillingInvoicePriorityQueue(records, { calendar: null,
      now, limit: 9,
      classifyRecord: (record, allRecords, queueNow) => classifyBillingInvoiceAwardSuggestion(record, allRecords, awards, queueNow, null),
    });
    expect(queue.map((entry) => entry.record.id)).toEqual([
      "suggested-overdue", "unlinked-overdue", "suggested-outstanding", "unlinked-outstanding",
      "suggested-draft", "unlinked-draft", "linked-overdue", "linked-outstanding", "linked-draft",
    ]);
    expect(queue.map((entry) => entry.priorityTier)).toEqual([0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6]);
    expect(queue.filter((entry) => entry.isExactRelink).map((entry) => entry.record.id)).toEqual([
      "suggested-overdue", "suggested-outstanding", "suggested-draft",
    ]);
  });

  it("preserves net amount, due date and stable input order within a tier", () => {
    const records = [
      { ...invoice, id: "later", due_date: "2026-12-22", amount: 500 },
      { ...invoice, id: "first-tie", due_date: "2026-12-20", amount: 500 },
      { ...invoice, id: "second-tie", due_date: "2026-12-20", amount: 500 },
      { ...invoice, id: "largest-net", amount: 900, retention_percent: 10 },
      { ...invoice, id: "largest-gross", amount: 1000, retention_percent: 60 },
    ];
    const queue = buildBillingInvoicePriorityQueue(records, { calendar: null, now, limit: 5 });
    expect(queue.map((entry) => entry.record.id)).toEqual(["largest-net", "first-tie", "second-tie", "later", "largest-gross"]);
    expect(queue.map((entry) => entry.netAmount)).toEqual([810, 500, 500, 500, 400]);
  });

  it.each(["active", "not_started", "delayed"])("suggests the sole project award with open status %s", (spending_status) => {
    const openAward = { ...award, spending_status };
    const records = [
      { ...invoice },
      { ...invoice, id: "historical-paid", status: "paid" },
      { ...invoice, id: "historical-rejected", status: "rejected" },
      { ...invoice, id: "already-linked", funding_award_id: "old" },
      { ...invoice, id: "other-project", project_id: "other" },
    ];
    expect(resolveExactBillingInvoiceAwardMatch(invoice, records, [openAward, { ...award, id: "other-award", project_id: "other" }])).toBe(openAward);
  });

  it.each(["fully_spent", "unknown", "ACTIVE", "", null, undefined])("withholds a suggestion for award status %s", (spending_status) => {
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [{ ...award, spending_status }])).toBeNull();
  });

  it("withholds a suggestion for an award the funder rescinded", () => {
    const withTerms = (state: string) => ({ ...award, current_handoff_revision_id: "terms", current_terms: { state } });
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [withTerms("rescinded")])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [withTerms("issued")])).not.toBeNull();
  });

  it.each(["fully_spent", "unknown", null, undefined])("does not discard a second project award with status %s", (spending_status) => {
    const secondAward = { ...award, id: "second-award", spending_status };
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [award, secondAward])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [secondAward, award])).toBeNull();
  });

  it("withholds suggestions with no project award or multiple open project awards", () => {
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [{ ...award, project_id: "other" }])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [award, { ...award, id: "second-award" }])).toBeNull();
  });

  it.each(["draft", "internal_review", "submitted", "approved_for_payment"])("allows a suggestion for active invoice status %s", (status) => {
    const activeInvoice = { ...invoice, status };
    expect(resolveExactBillingInvoiceAwardMatch(activeInvoice, [activeInvoice], [award])).toBe(award);
  });

  it.each(["paid", "rejected", "unknown", "", null, undefined])("withholds a suggestion for inactive or unknown invoice status %s", (status) => {
    const inactiveInvoice = { ...invoice, status };
    expect(resolveExactBillingInvoiceAwardMatch(inactiveInvoice, [inactiveInvoice], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(inactiveInvoice, [invoice], [award])).toBeNull();
  });

  it("withholds a suggestion when the invoice already has an award link", () => {
    const linkedInvoice = { ...invoice, funding_award_id: "existing-award" };
    expect(resolveExactBillingInvoiceAwardMatch(linkedInvoice, [linkedInvoice], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(linkedInvoice, [invoice], [award])).toBeNull();
  });

  it.each([null, undefined, "", "   ", " invoice-1 "])("requires a reliable invoice identifier %s", (id) => {
    const missingId = { ...invoice, id };
    expect(resolveExactBillingInvoiceAwardMatch(missingId, [missingId], [award])).toBeNull();
  });

  it.each([null, undefined, "", "   ", " project-1 "])("requires a reliable project identifier %s", (project_id) => {
    const missingProject = { ...invoice, project_id };
    const matchingAward = { ...award, project_id };
    expect(resolveExactBillingInvoiceAwardMatch(missingProject, [missingProject], [matchingAward])).toBeNull();
  });

  it.each(["", "   ", " award-1 "])("requires a reliable award identifier %s", (id) => {
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice], [{ ...award, id }])).toBeNull();
  });

  it("requires the requested invoice to be the sole matching active unlinked record", () => {
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [{ ...invoice, id: "different-invoice" }], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [{ ...invoice, project_id: "other" }], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [{ ...invoice, funding_award_id: "saved-link" }], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [{ ...invoice, status: "paid" }], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice, { ...invoice, id: "second-invoice" }], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice, { ...invoice }], [award])).toBeNull();
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [{ ...invoice, status: "unknown" }], [award])).toBeNull();
    // A record of unknown status on the same project cannot be assumed inactive.
    expect(resolveExactBillingInvoiceAwardMatch(invoice, [invoice, { ...invoice, id: "unknown-invoice", status: null }], [award])).toBeNull();
  });

  it.each([
    ["draft", null, 2.5, "This invoice is the only active unlinked invoice on the project."],
    ["internal_review", null, 1.5, "This invoice is the only active unlinked invoice on the project and is still in review or payment flow."],
    ["submitted", null, 1.5, "This invoice is the only active unlinked invoice on the project and is still in review or payment flow."],
    ["approved_for_payment", null, 1.5, "This invoice is the only active unlinked invoice on the project and is still in review or payment flow."],
    ["draft", "2026-12-01", 2.5, "This invoice is the only active unlinked invoice on the project."],
    ["submitted", "2026-12-01", 0.5, "This overdue invoice is the only active unlinked invoice on the project."],
  ] as const)("classifies a possible %s award link due %s for review", (status, due_date, priorityTier, sentence) => {
    const activeInvoice = { ...invoice, status, due_date };
    expect(classifyBillingInvoiceAwardSuggestion(activeInvoice, [activeInvoice], [award], now, null)).toEqual({
      priorityTier,
      reason: `Review a possible award link: Synthetic planning award is the only award recorded on this project and has an open spending status. ${sentence}`,
      isExactRelink: true,
    });
  });

  it("returns no classification without a conservative project suggestion", () => {
    expect(classifyBillingInvoiceAwardSuggestion(invoice, [invoice], [], now, null)).toBeNull();
    expect(classifyBillingInvoiceAwardSuggestion(invoice, [invoice], [{ ...award, spending_status: "fully_spent" }], now, null)).toBeNull();
  });

  it("uses a plain award label when the recorded title is missing or blank", () => {
    for (const title of [null, undefined, "   "]) {
      expect(classifyBillingInvoiceAwardSuggestion(invoice, [invoice], [{ ...award, title }], now, null)?.reason)
        .toBe("Review a possible award link: The award is the only award recorded on this project and has an open spending status. This invoice is the only active unlinked invoice on the project.");
    }
  });

  it("uses the same supplied clock for suggestion priority and the queue overdue flag", () => {
    const records = [{ ...invoice, status: "submitted", due_date: "2026-12-14" }];
    for (const [queueNow, overdue, priorityTier] of [
      ["2026-12-15T11:59:59.999Z", false, 1.5],
      ["2026-12-15T12:00:00.000Z", true, 0.5],
    ] as const) {
      const queue = buildBillingInvoicePriorityQueue(records, { calendar: null,
        now: queueNow,
        classifyRecord: (record, allRecords, clock) => classifyBillingInvoiceAwardSuggestion(record, allRecords, [award], clock, null),
      });
      expect(queue).toHaveLength(1);
      expect(queue[0]).toMatchObject({ isOverdue: overdue, priorityTier, isExactRelink: true });
      expect(queue[0]?.reason.includes("This overdue invoice")).toBe(overdue);
    }
  });
});

describe("summarizeAwardSubstantiation", () => {
  it("counts the recorded milestone independently of evidence for the current terms", () => {
    const award = { id: "award", latest_handoff_revision_id: "terms", current_handoff_revision_id: "terms" };
    const milestones = ["award", "other"].map(funding_award_id => ({ funding_award_id, milestone_type: "obligation", status: "scheduled" }));
    for (const managedOccurrences of [undefined, []]) {
      expect(summarizeAwardSubstantiation({ awards: [award], milestones, managedOccurrences }).get("award"))
        .toMatchObject({ obligationMilestoneStatus: "scheduled", milestoneCount: 1, readiness: managedOccurrences ? "none" : "unavailable" });
    }
  });

  const awards = [
    { id: "award-1", project_id: "project-1" },
    { id: "award-2", project_id: "project-2" },
    { id: "award-3", project_id: null },
  ];

  const milestones = [
    { funding_award_id: "award-1", milestone_type: "obligation", status: "in_progress" },
    { funding_award_id: "award-1", milestone_type: "closeout", status: "not_started" },
    { funding_award_id: "award-2", milestone_type: "invoice", status: "scheduled" },
    { funding_award_id: null, milestone_type: "schedule", status: "complete" },
  ];

  const submittals = [
    { project_id: "project-1", submitted_at: "2026-04-01T10:00:00.000Z" },
    { project_id: "project-1", submitted_at: "2026-04-20T10:00:00.000Z" },
    { project_id: "project-1", submitted_at: null },
  ];

  it("marks an award substantiated when it has an obligation milestone and project submittals", () => {
    expect(summarizeAwardSubstantiation({ awards, milestones, submittals }).get("award-1")).toEqual({
      obligationMilestoneStatus: "in_progress",
      milestoneCount: 2,
      submittalCount: 3,
      latestSubmittalAt: "2026-04-20T10:00:00.000Z",
      readiness: "substantiated",
    });
  });

  it("marks an award partial when only milestones back it", () => {
    expect(summarizeAwardSubstantiation({ awards, milestones, submittals }).get("award-2")).toEqual({
      obligationMilestoneStatus: null,
      milestoneCount: 1,
      submittalCount: 0,
      latestSubmittalAt: null,
      readiness: "partial",
    });
  });

  it("marks an award with no linked milestones and no project submittals as none", () => {
    expect(summarizeAwardSubstantiation({ awards, milestones, submittals }).get("award-3")).toEqual({
      obligationMilestoneStatus: null,
      milestoneCount: 0,
      submittalCount: 0,
      latestSubmittalAt: null,
      readiness: "none",
    });
  });

  it("leaves unknown award ids absent from the map", () => {
    const map = summarizeAwardSubstantiation({ awards, milestones, submittals });
    expect(map.has("award-9")).toBe(false);
    expect(map.get("award-9")).toBeUndefined();
  });

  it("lets an explicit submittal award link override project-level attribution", () => {
    const map = summarizeAwardSubstantiation({
      awards,
      milestones: [],
      submittals: [
        { funding_award_id: "award-2", project_id: "project-1", submitted_at: "2026-05-01T09:00:00.000Z" },
      ],
    });

    expect(map.get("award-1")?.submittalCount).toBe(0);
    expect(map.get("award-1")?.readiness).toBe("none");
    expect(map.get("award-2")).toEqual({
      obligationMilestoneStatus: null,
      milestoneCount: 0,
      submittalCount: 1,
      latestSubmittalAt: "2026-05-01T09:00:00.000Z",
      readiness: "partial",
    });
  });
});
