import { buildAwardDrawdownLedger, DRAWDOWN_INVOICE_COLUMNS } from "@/lib/invoicing/drawdown-ledger";
vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/grants/award-handoff-server", () => ({ runFundingAwardCloseoutCommand: vi.fn() }));
vi.mock("@/lib/projects/rtp-posture-writeback", () => ({ rebuildProjectRtpPosture: vi.fn() }));

import {
  evaluateFundingAwardCloseoutCoverage,
  type CloseableFundingAward,
  type FundingAwardClosureSupabaseLike,
} from "@/app/api/funding-awards/[awardId]/award-closure";
import type { BillingInvoiceRecordLike } from "@/lib/invoicing/invoice-records";

const award: CloseableFundingAward = {
  id: "award-1", workspace_id: "workspace-1", project_id: "project-1",
  title: "Synthetic award", awarded_amount: 1000, spending_status: "active",
};

function read(rows: BillingInvoiceRecordLike[] | null, count: number | null = rows?.length ?? null) {
  const data = rows?.map(row => ({ request_receipts: [], ...row })) ?? null;
  const secondEq = vi.fn().mockResolvedValue({ data, count, error: null });
  const firstEq = vi.fn(() => ({ eq: secondEq }));
  const select = vi.fn(() => ({ eq: firstEq }));
  const from = vi.fn(() => ({ select }));
  return { supabase: { from } as unknown as FundingAwardClosureSupabaseLike, select, firstEq, secondEq };
}

describe("ordinary award close-out coverage", () => {
  it.each([
    ["explicit retention wins", 400, 25, 10, 25],
    ["percentage fallback", 400, 0, 10, 40],
    ["missing explicit retention", 400, null, 10, 40],
    ["excessive explicit retention is clamped", 400, 500, 10, 400],
    ["excessive legacy percentage is clamped", 400, 0, 150, 400],
    ["one cent remains held", 400, 0.01, 0, 0.01],
  ])("blocks both financial bases when %s", async (_label, amount, retention_amount, retention_percent, held) => {
    const db = read([{ status: "paid", amount, retention_amount, retention_percent, net_amount: 0 }]);
    const result = await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award });
    expect(result).toMatchObject({ outcome: "evaluated", earned: false, reconcilable: false, coverage: { retentionHeld: held } });
  });

  it.each([["100", "0", true, 1000], ["80", "20", false, 980]] as const)(
    "closes with the right basis when the funder releases %s and denies %s", async (amount, disallowed, earned, paidAmount) => {
      const db = read([{ status: "paid", amount: 1000, retention_amount: 100, request_receipts: [{
        id: "release", kind: "retention", day: "2025-04-15", amount, disallowed, reference: null,
        note: "Checked", corrects: null, withdrawn: false, reason: null, recorded_at: "2025-04-15T12:00:00Z", line: 1,
      }] }]);
      expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award }))
        .toMatchObject({ outcome: "evaluated", earned, reconcilable: !earned, coverage: { paidAmount, retentionHeld: 0 } });
    }
  );

  const deposit = {
    id: "short", kind: "payment", day: "2025-04-15", amount: "980", disallowed: "20", reference: null,
    note: "Excluded", corrects: null, withdrawn: false, reason: null, recorded_at: "2025-04-15T12:00:00Z", line: 1,
  } as const;

  it("keeps disallowed money out of paid coverage and partial deposits open", async () => {
    const settled = read([{ status: "paid", paid_date: deposit.day, amount: 1000, request_receipts: [deposit] }]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: settled.supabase, award })).toMatchObject({
      outcome: "evaluated", earned: false, reconcilable: true, coverage: { paidAmount: 980, outstandingAmount: 20 },
    });
    const partial = read([{ status: "approved_for_payment", amount: 1000,
      request_receipts: [{ ...deposit, amount: "400", disallowed: "0" }] }]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: partial.supabase, award })).toMatchObject({
      outcome: "evaluated", earned: false, reconcilable: false, openCount: 1, coverage: { paidAmount: 0 },
    });
  });

  it.each([
    ["omitted history", undefined],
    ["missing original", [{ ...deposit, corrects: "missing", reason: "Updated amount" }]],
    ["incomplete settlement", [{ ...deposit, amount: "400" }]],
    ["fractional cent", [{ ...deposit, disallowed: "20.001" }]],
    ["excess retention", [{ ...deposit, kind: "retention" }]],
  ] as const)("withholds close-out coverage on %s", async (_label, history) => {
    const db = read([{ status: "paid", paid_date: deposit.day, amount: 1000, request_receipts: history && [...history] }]);
    const result = await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award });
    expect(result).toMatchObject({ outcome: "read_failed", code: "incomplete_invoice_read" });
    expect(result).not.toHaveProperty("coverage");
  });

  it.each([
    ["draft", "payment", "400"],
    ["approved_for_payment", "payment", "900"],
    ["approved_for_payment", "retention", "50"],
  ] as const)("rejects inconsistent %s status with a %s receipt", async (status, kind, amount) => {
    const db = read([{ status, amount: 1000, retention_amount: 100,
      request_receipts: [{ ...deposit, kind, amount, disallowed: "0" }] }]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award }))
      .toMatchObject({ outcome: "read_failed", code: "incomplete_invoice_read" });
  });

  it("requires every money and status field with an exact count and both scope predicates", async () => {
    const db = read([]);
    await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award });
    expect(db.select).toHaveBeenCalledWith(
      "status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, paid_date, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, request_receipts:request_receipt_history", { count: "exact" }
    );
    expect(db.firstEq).toHaveBeenCalledWith("workspace_id", award.workspace_id);
    expect(db.secondEq).toHaveBeenCalledWith("funding_award_id", award.id);
  });

  it.each([
    [null, null, null, true], ["USD", null, null, true], ["CAD", null, null, false],
    ["USD", "revision", null, false], ["USD", null, "unresolved", false],
  ] as const)("checks comparable coverage and worksheet amounts for %s / %s / %s", async (currency_code, award_handoff_revision_id, handoff_applicable_revision_id, comparable) => {
    const rows: BillingInvoiceRecordLike[] = [
      { status: "paid", paid_date: deposit.day, currency_code: "USD", amount: 980, request_receipts: [{ ...deposit, amount: "960" }] },
      { status: "paid", currency_code, award_handoff_revision_id, handoff_applicable_revision_id, amount: 40 },
    ];
    const preview = await evaluateFundingAwardCloseoutCoverage({ supabase: read(rows).supabase, award });
    const worksheet = buildAwardDrawdownLedger({ award, invoiceRead: { ok: true, invoices: rows } });
    expect(preview).toMatchObject(comparable
      ? { outcome: "evaluated", earned: true, coverage: { paidAmount: 1000 } }
      : { outcome: "refused", status: 422 });
    expect(worksheet).toMatchObject(comparable ? { ok: true, ledger: { paidToDate: 1000 } } : { ok: false, pending: false });
    for (const field of ["currency_code", "award_handoff_revision_id", "handoff_applicable_revision_id"]) {
      expect(DRAWDOWN_INVOICE_COLUMNS.split(", ")).toContain(field);
    }
  });

  it.each(["CAD", "USD", "ZZZ", null])("checks the ordinary award currency %s before comparing USD payments", async currency_code => {
    const target = { ...award, currency_code };
    for (const amount of [1000, 980, 0]) {
      const rows = amount ? [{ status: "paid", currency_code: "USD", amount }] : [];
      const preview = await evaluateFundingAwardCloseoutCoverage({ supabase: read(rows).supabase, award: target });
      const worksheet = buildAwardDrawdownLedger({ award: target, invoiceRead: { ok: true, invoices: rows } });
      if (currency_code === null) {
        expect(preview).toMatchObject({ outcome: "evaluated", earned: amount === 1000, reconcilable: amount < 1000 });
        expect(worksheet).toMatchObject({ ok: true, ledger: { paidToDate: amount } });
      } else {
        expect(preview).toMatchObject({ outcome: "refused", status: 422 });
        expect(preview).not.toHaveProperty("coverage");
        expect(worksheet).toMatchObject({ ok: false, incompatible: true });
      }
    }
  });

  it.each([null, 0, 2])("refuses unverified or truncated totals when count is %s", async (count) => {
    const db = read([{ status: "paid", amount: 1000 }], count);
    const result = await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award });
    expect(result).toMatchObject({ outcome: "read_failed", code: "incomplete_invoice_read" });
    expect(result).not.toHaveProperty("coverage");
  });

  it("does not treat missing rows as an empty complete set", async () => {
    const db = read(null, 0);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award }))
      .toMatchObject({ outcome: "read_failed" });
  });

  it("keeps earned zero-retention coverage and ignores retention on rejected requests", async () => {
    const db = read([{ status: "paid", amount: 1000, net_amount: 0 }, { status: "rejected", amount: 100, retention_amount: 10 }]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award })).toMatchObject({
      outcome: "evaluated", earned: true, reconcilable: false, coverage: { paidAmount: 1000, retentionHeld: 0 },
    });
  });

  it("does not earn closure merely because other paid money covers held retention", async () => {
    const db = read([{ status: "paid", amount: 1100, retention_amount: 100 }]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award }))
      .toMatchObject({ outcome: "evaluated", earned: false, reconcilable: false, coverage: { paidAmount: 1000, retentionHeld: 100 } });
  });

  it("sums held cents without floating-point drift", async () => {
    const db = read([
      { status: "paid", amount: 1, retention_amount: 0.1 },
      { status: "paid", amount: 1, retention_amount: 0.2 },
    ]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award }))
      .toMatchObject({ outcome: "evaluated", coverage: { retentionHeld: 0.3 } });
  });

  it("keeps zero-retention under-ceiling reconciliation available", async () => {
    const db = read([{ status: "paid", amount: 400 }]);
    expect(await evaluateFundingAwardCloseoutCoverage({ supabase: db.supabase, award }))
      .toMatchObject({ outcome: "evaluated", earned: false, reconcilable: true, coverage: { retentionHeld: 0 } });
  });
});
