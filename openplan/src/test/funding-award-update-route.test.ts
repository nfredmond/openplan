import { deposit, invalidHistories } from "./helpers/request-receipt-rows";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
vi.mock("server-only", () => ({}));
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OBLIGATION_DATE_MESSAGE } from "@/lib/projects/award-obligation";

/**
 * PATCH /api/funding-awards/[awardId] — the route that ended two defects at
 * once.
 *
 * Before it existed, `funding_awards` had a create route, a close-out route, and
 * nothing else. `spendingStatus: "fully_spent"` was accepted verbatim at
 * creation, so an award could be born closed with the entire close-out contract
 * skipped — and it stayed that way forever, because close-out answers
 * `already_closed` to every subsequent attempt. What follows pins the three ways
 * this route may now move that field, and the fact that they stay three
 * different things on the record.
 */

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadProjectAccessMock = vi.fn();
const rebuildProjectRtpPostureMock = vi.fn();

const AWARD_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const VERSION = "2026-12-01T10:00:00.123456+00:00";

const awardMaybeSingleMock = vi.fn();
const awardUpdateMaybeSingleMock = vi.fn();
const awardUpdateSelectMock = vi.fn(() => ({ maybeSingle: awardUpdateMaybeSingleMock }));
const awardUpdateEqVersionMock = vi.fn(() => ({ select: awardUpdateSelectMock }));
const awardUpdateEqSecondMock = vi.fn(() => ({ eq: awardUpdateEqVersionMock }));
const awardUpdateEqFirstMock = vi.fn(() => ({ eq: awardUpdateEqSecondMock }));
const awardUpdateMock = vi.fn(() => ({ eq: awardUpdateEqFirstMock }));
const invoicesEqSecondMock = vi.fn();
// Model PostgREST's exact count for complete legacy fixtures; explicit counts
// remain untouched so truncated and missing-count reads can be tested.
const invoicesEqFirstMock = vi.fn(() => ({ eq: async (...args: unknown[]) => {
  const result = await invoicesEqSecondMock(...args);
  return { count: result.data?.length ?? null, ...result };
} }));
const invoicesSelectMock = vi.fn(() => ({ eq: invoicesEqFirstMock }));
/** The award's obligation milestone as it stands after the save. */
const milestoneReadMock = vi.fn();
const milestonesSelectMock = vi.fn(() => {
  const chain = { eq: () => chain, is: () => chain, maybeSingle: async () => milestoneReadMock() };
  return chain;
});
const milestonesInsertMock = vi.fn();
/** Each milestone update, with the filters that chose its rows, and what the write answers. */
const milestoneUpdates: Array<{ patch: Record<string, unknown>; where: unknown[][] }> = [];
const milestoneUpdateResultMock = vi.fn();
function updateMilestones(patch: Record<string, unknown>) {
  const update = { patch, where: [] as unknown[][] };
  milestoneUpdates.push(update);
  const chain = {
    eq: (...args: unknown[]) => { update.where.push(["eq", ...args]); return chain; },
    neq: (...args: unknown[]) => { update.where.push(["neq", ...args]); return chain; },
    is: (...args: unknown[]) => { update.where.push(["is", ...args]); return chain; },
    select: () => chain,
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(milestoneUpdateResultMock()).then(resolve, reject),
  };
  return chain;
}
const workspaceRowMock = vi.fn();
const closeoutCommandMock = vi.fn();

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/programs/api", () => ({
  loadProjectAccess: (...args: unknown[]) => loadProjectAccessMock(...args),
}));

// The SQL close-out command (20261117000000) is the only writer of closure
// columns: these tests check what the route sends it.
vi.mock("@/lib/grants/award-handoff-server", () => ({
  runFundingAwardCloseoutCommand: (...args: unknown[]) => closeoutCommandMock(...args),
  managedCloseout: vi.fn(),
}));

vi.mock("@/lib/projects/rtp-posture-writeback", () => ({
  rebuildProjectRtpPosture: (...args: unknown[]) => rebuildProjectRtpPostureMock(...args),
}));

import { PATCH as patchFundingAward } from "@/app/api/funding-awards/[awardId]/route";

/** The award a test last put on record, which is the one its form opened on. */
let onRecord: Record<string, unknown> = {};

/** What each field of that award shows, keyed as a form sends it. */
function shown(): Record<string, unknown> {
  const columns = {
    title: "title", awardedAmount: "awarded_amount", matchAmount: "match_amount", matchPosture: "match_posture",
    spendingStatus: "spending_status", currencyCode: "currency_code", obligationDueAt: "obligation_due_at",
    expenditureDeadlineAt: "expenditure_deadline_at", obligatedOn: "obligated_on", riskFlag: "risk_flag", notes: "notes",
  };
  return Object.fromEntries(Object.entries(columns).map(([field, column]) => [field, onRecord[column] ?? null]));
}

/** An edit made from the award these tests put on record, unless it says it opened on something else. */
function patchRequest(payload: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost/api/funding-awards/${AWARD_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ replaces: shown(), ...payload }),
  });
}

function context() {
  return { params: Promise.resolve({ awardId: AWARD_ID }) };
}

function awardRow(overrides: Record<string, unknown> = {}) {
  return (onRecord = {
    id: AWARD_ID,
    workspace_id: WORKSPACE_ID,
    project_id: PROJECT_ID,
    title: "ATP award",
    latest_handoff_revision_id: null,
    current_handoff_revision_id: null,
    currency_code: null,
    awarded_amount: 1_000_000,
    spending_status: "active",
    closure_basis: null,
    closed_at: null,
    closure_note: null,
    reopened_at: null,
    reopen_reason: null,
    updated_at: VERSION,
    ...overrides,
  });
}

/** The single patch object handed to `.update()` by whichever branch ran. */
function lastUpdatePatch(): Record<string, unknown> {
  expect(awardUpdateMock).toHaveBeenCalled();
  const calls = awardUpdateMock.mock.calls as unknown as Record<string, unknown>[][];
  return calls[calls.length - 1]?.[0] ?? {};
}

describe("PATCH /api/funding-awards/[awardId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });

    awardMaybeSingleMock.mockResolvedValue({ data: awardRow(), error: null });
    awardUpdateMaybeSingleMock.mockResolvedValue({ data: awardRow(), error: null });

    loadProjectAccessMock.mockResolvedValue({
      supabase: null,
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
      membership: { workspace_id: WORKSPACE_ID, role: "admin" },
      error: null,
      allowed: true,
    });

    // Nothing paid by default: the ordinary case for an award that has not been
    // reimbursed yet, and the case the earned close-out must refuse.
    invoicesEqSecondMock.mockResolvedValue({ data: [], error: null });
    milestoneReadMock.mockReturnValue({ data: null, error: null });
    milestonesInsertMock.mockResolvedValue({ error: null });
    milestoneUpdates.length = 0;
    milestoneUpdateResultMock.mockReturnValue({ data: [{ id: "milestone-1" }], error: null });
    workspaceRowMock.mockReturnValue({ data: { time_zone: null, home_country_code: null }, error: null });
    closeoutCommandMock.mockResolvedValue({ outcome: "done", result: { status: "closed", closedAt: "2026-11-17T03:00:00.000Z", reopenedAt: "2026-11-17T03:00:00.000Z" } });
    rebuildProjectRtpPostureMock.mockResolvedValue({
      posture: { status: "funded", pipelineStatus: "funded" },
      updatedAt: "2026-07-29T12:00:00.000Z",
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: vi.fn((table: string) => {
        if (table === "funding_awards") {
          return {
            select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: awardMaybeSingleMock })) })),
            update: awardUpdateMock,
          };
        }
        if (table === "billing_invoice_records") {
          return { select: invoicesSelectMock };
        }
        if (table === "project_milestones") {
          return {
            select: milestonesSelectMock,
            insert: (...args: unknown[]) => milestonesInsertMock(...args),
            update: updateMilestones,
          };
        }
        if (table === "workspaces") {
          return { select: vi.fn(() => ({ eq: vi.fn(() => ({
            maybeSingle: async () => workspaceRowMock(),
          })) })) };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    });
  });

  it("refuses held retention before generic coverage guidance", async () => {
    invoicesEqSecondMock.mockResolvedValue({
      data: [{ request_receipts: [], status: "paid", amount: "400.00", retention_percent: 10, retention_amount: 0, net_amount: 0 }],
      count: 1, error: null,
    });
    const response = await patchFundingAward(patchRequest({ spendingStatus: "fully_spent" }), context());
    expect(response.status).toBe(422);
    const payload = await response.json();
    expect(payload).toMatchObject({ code: "retention_held", retentionHeld: 40, coverage: { paidAmount: 360, retentionHeld: 40 } });
    expect(payload.details).toContain("$40.00 remains held on paid requests");
    expect(payload.details).toContain("The gross claim already includes this money.");
    expect(payload.details).toContain("read-only until the upgrade is complete");
    expect(payload.details).toContain("Do not remove retention or create another claim for it.");
    expect(payload.details).not.toContain("close it with the balance released");
    expect(closeoutCommandMock).not.toHaveBeenCalled();
    expect(awardUpdateMock).not.toHaveBeenCalled();
    expect(rebuildProjectRtpPostureMock).not.toHaveBeenCalled();
    expect(invoicesSelectMock).toHaveBeenCalledWith(
      `status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, paid_date, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" }
    );
  });

  it("names held retention even when another request remains open", async () => {
    invoicesEqSecondMock.mockResolvedValue({ data: [
      { request_receipts: [], status: "paid", amount: 400, retention_amount: 40 },
      { request_receipts: [], status: "draft", amount: 100 },
    ], count: 2, error: null });
    const response = await patchFundingAward(patchRequest({ spendingStatus: "fully_spent" }), context());
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "retention_held", retentionHeld: 40 });
    expect(closeoutCommandMock).not.toHaveBeenCalled();
  });

  it("refuses retained awards even when net paid meets the ceiling", async () => {
    invoicesEqSecondMock.mockResolvedValue({
      data: [{ request_receipts: [], status: "paid", amount: 1100000, retention_amount: 100000, net_amount: 0 }], count: 1, error: null,
    });
    const response = await patchFundingAward(patchRequest({ spendingStatus: "fully_spent" }), context());
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "retention_held", coverage: { paidAmount: 1000000, retentionHeld: 100000 } });
    expect(closeoutCommandMock).not.toHaveBeenCalled();
  });

  it.each([null, 2])("returns no partial totals when the invoice count is %s", async (count) => {
    invoicesEqSecondMock.mockResolvedValue({ data: [{ request_receipts: [], status: "paid", amount: 1000000 }], count, error: null });
    const response = await patchFundingAward(patchRequest({ spendingStatus: "fully_spent" }), context());
    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty("coverage");
    expect(closeoutCommandMock).not.toHaveBeenCalled();
  });

  it("keeps imported closure provenance when the invoice read would fail", async () => {
    awardMaybeSingleMock.mockResolvedValue({ data: awardRow({ spending_status: "fully_spent", closure_basis: "recorded_on_import" }), error: null });
    invoicesEqSecondMock.mockResolvedValue({ data: null, count: null, error: { message: "read unavailable" } });
    const response = await patchFundingAward(patchRequest({ spendingStatus: "fully_spent" }), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "already_closed", closureBasis: "recorded_on_import" });
    expect(invoicesSelectMock).not.toHaveBeenCalled();
    expect(closeoutCommandMock).not.toHaveBeenCalled();
  });

  it("edits ordinary fields without touching the closure columns", async () => {
    const response = await patchFundingAward(
      patchRequest({ title: "ATP Cycle 8 award", riskFlag: "watch" }),
      context()
    );

    expect(response.status).toBe(200);
    const patch = lastUpdatePatch();
    expect(patch).toEqual({ title: "ATP Cycle 8 award", risk_flag: "watch" });
    expect(patch).not.toHaveProperty("spending_status");
    expect(patch).not.toHaveProperty("closure_basis");
  });

  /**
   * THE LAPSE DATE, which used to be settable only at creation.
   *
   * `expenditure_deadline_at` had no PATCH branch, so every award already in a
   * database was permanently incapable of carrying one — and the expenditure
   * reminder built on that column could never fire for any of them.
   */
  it("sets a lapse date on an award that already exists", async () => {
    const response = await patchFundingAward(
      patchRequest({ expenditureDeadlineAt: "2027-06-30T00:00:00.000Z" }),
      context()
    );

    expect(response.status).toBe(200);
    expect(lastUpdatePatch()).toEqual({ expenditure_deadline_at: "2027-06-30T00:00:00.000Z" });
  });

  it("clears a lapse date on an explicit null, and leaves it alone when unmentioned", async () => {
    await patchFundingAward(patchRequest({ expenditureDeadlineAt: null }), context());
    // `null` is "this award has no lapse date", a real edit.
    expect(lastUpdatePatch()).toEqual({ expenditure_deadline_at: null });

    await patchFundingAward(patchRequest({ notes: "Scope note" }), context());
    // Absent is "do not touch it" — the column must not be written at all.
    expect(lastUpdatePatch()).not.toHaveProperty("expenditure_deadline_at");
  });

  it("does not confuse the lapse date with the obligation date", async () => {
    await patchFundingAward(
      patchRequest({
        obligationDueAt: "2027-01-31T00:00:00.000Z",
        expenditureDeadlineAt: "2027-06-30T00:00:00.000Z",
      }),
      context()
    );

    // Obligating is committing the money; expending is spending it. One
    // request, two columns, two different dates.
    expect(lastUpdatePatch()).toEqual({
      obligation_due_at: "2027-01-31T00:00:00.000Z",
      expenditure_deadline_at: "2027-06-30T00:00:00.000Z",
    });
  });

  it("refuses a lapse date that is not an instant", async () => {
    const response = await patchFundingAward(patchRequest({ expenditureDeadlineAt: "2027-06-30" }), context());
    expect(response.status).toBe(400);
  });

  it("rebuilds the funding posture only when the edit moves award money", async () => {
    await patchFundingAward(patchRequest({ notes: "Scope note" }), context());
    expect(rebuildProjectRtpPostureMock).not.toHaveBeenCalled();

    await patchFundingAward(patchRequest({ awardedAmount: 1_250_000 }), context());
    expect(rebuildProjectRtpPostureMock).toHaveBeenCalledTimes(1);
  });

  describe("correcting the award amount and match", () => {
    const claims = (...rows: Array<[status: string, amount: number]>) =>
      invoicesEqSecondMock.mockResolvedValue({ data: rows.map(([status, amount]) => ({ status, amount, request_receipts: [] })), error: null });

    const earlier = { id: "earlier", status: "paid", amount: 50, request_receipts: [], paid_date: null };
    const later = { id: "later", status: "paid", amount: 1000, paid_date: deposit.day };
    it.each(invalidHistories)("refuses an award edit for $problem history on a later claim", async ({ fields }) => {
      invoicesEqSecondMock.mockResolvedValue({ data: [earlier, { ...later, ...fields }], count: 2, error: null });
      const response = await patchFundingAward(patchRequest({ awardedAmount: 110_000 }), context());
      expect(response.status).toBe(500);
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });

    it("withholds the award edit if a settled deposit is missing its selected payment date", async () => {
      const data = [earlier, { ...later, paid_date: undefined, request_receipts: [deposit] }];
      invoicesEqSecondMock.mockResolvedValue({ data, count: data.length, error: null });
      const response = await patchFundingAward(patchRequest({ awardedAmount: 110_000 }), context());
      expect(invoicesSelectMock).toHaveBeenCalledWith(expect.stringContaining("paid_date"), { count: "exact" });
      expect(response.status).toBe(500);
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });

    it("checks gross claims including legacy payments and amounts disallowed by the funder", async () => {
      const data = [earlier, { ...later, request_receipts: [deposit] }, { ...later, id: "legacy", request_receipts: [] }];
      invoicesEqSecondMock.mockResolvedValue({ data, count: 3, error: null });
      const response = await patchFundingAward(patchRequest({ awardedAmount: 2000 }), context());
      expect(invoicesSelectMock).toHaveBeenCalledWith(expect.stringContaining("request_receipts:request_receipt_history"), { count: "exact" });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ claimedAmount: 2050 });
    });

    it("saves a higher amount and match, and only over the version it read", async () => {
      claims(["paid", 90_000]);
      const response = await patchFundingAward(patchRequest({ awardedAmount: 110_000, matchAmount: 12_000 }), context());
      expect(response.status).toBe(200);
      expect(lastUpdatePatch()).toEqual({ awarded_amount: 110_000, match_amount: 12_000 });
      expect(awardUpdateEqVersionMock).toHaveBeenCalledWith("updated_at", VERSION);
      expect(await response.json()).not.toHaveProperty("warning");
      expect(rebuildProjectRtpPostureMock).toHaveBeenCalled();
    });

    it("keeps the earlier amount and match in the audit record", async () => {
      claims();
      awardMaybeSingleMock.mockResolvedValue({
        data: awardRow({ awarded_amount: 100_000, match_amount: 10_000 }),
        error: null,
      });
      await patchFundingAward(patchRequest({ awardedAmount: 110_000, matchAmount: 12_000 }), context());
      expect(mockAudit.info).toHaveBeenCalledWith(
        "funding_award_updated",
        expect.objectContaining({
          awardedAmount: { from: 100_000, to: 110_000 },
          matchAmount: { from: 10_000, to: 12_000 },
        })
      );
    });

    it("names both amounts and saves nothing when the new amount is below gross claims", async () => {
      // Drafts and rejected requests are not claims.
      claims(["paid", 60_000], ["submitted", 30_000], ["draft", 5_000], ["rejected", 7_000]);
      const response = await patchFundingAward(patchRequest({ awardedAmount: 80_000 }), context());
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        code: "amount_below_claims",
        error: "$80,000.00 is less than the $90,000.00 already claimed on this award.",
        awardedAmount: 80_000,
        claimedAmount: 90_000,
      });
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });

    it("saves the lower amount once that claimed figure is confirmed, and asks again if it changed", async () => {
      claims(["paid", 90_000]);
      const confirmed = { awardedAmount: 80_000, confirmedClaimedAmount: 90_000 };
      expect((await patchFundingAward(patchRequest(confirmed), context())).status).toBe(200);
      expect(lastUpdatePatch()).toEqual({ awarded_amount: 80_000 });

      awardUpdateMock.mockClear();
      claims(["paid", 90_000], ["submitted", 1_000]);
      const stale = await patchFundingAward(patchRequest(confirmed), context());
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ claimedAmount: 91_000 });
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });

    describe("when a claim is added while the amount is being saved", () => {
      const read = (...rows: Array<[status: string, amount: number]>) => ({ data: rows.map(([status, amount]) => ({ status, amount, request_receipts: [] })), error: null });

      it("says the claims now exceed the new amount, though nobody was asked", async () => {
        invoicesEqSecondMock.mockResolvedValueOnce(read(["paid", 70])).mockResolvedValueOnce(read(["paid", 70], ["submitted", 20]));
        const response = await patchFundingAward(patchRequest({ awardedAmount: 80 }), context());
        expect(response.status).toBe(200);
        expect((await response.json()).warning).toBe(
          "Claims on this award changed while you saved. $90.00 is now claimed, more than its new amount of $80.00."
        );
      });

      it("says so when the confirmed figure moved during the save", async () => {
        invoicesEqSecondMock.mockResolvedValueOnce(read(["paid", 90])).mockResolvedValueOnce(read(["paid", 90], ["submitted", 5]));
        const response = await patchFundingAward(patchRequest({ awardedAmount: 80, confirmedClaimedAmount: 90 }), context());
        expect((await response.json()).warning).toContain("$95.00 is now claimed");
      });

      it("says nothing when the claims still fit or are the ones confirmed", async () => {
        invoicesEqSecondMock.mockResolvedValueOnce(read(["paid", 70])).mockResolvedValueOnce(read(["paid", 70], ["submitted", 10]));
        expect(await (await patchFundingAward(patchRequest({ awardedAmount: 80 }), context())).json()).not.toHaveProperty("warning");
        invoicesEqSecondMock.mockResolvedValue(read(["paid", 90]));
        expect(
          await (await patchFundingAward(patchRequest({ awardedAmount: 80, confirmedClaimedAmount: 90 }), context())).json()
        ).not.toHaveProperty("warning");
      });

      it("says the claims could not be checked again when the second read fails or is short", async () => {
        for (const second of [{ data: null, error: { message: "down" } }, { data: [], count: 1, error: null }]) {
          invoicesEqSecondMock.mockResolvedValueOnce(read(["paid", 70])).mockResolvedValueOnce(second);
          const response = await patchFundingAward(patchRequest({ awardedAmount: 80 }), context());
          expect(response.status).toBe(200);
          expect((await response.json()).warning).toContain("could not be checked again");
        }
      });
    });

    it("accepts an amount equal to gross claims without asking", async () => {
      claims(["paid", 90_000]);
      expect((await patchFundingAward(patchRequest({ awardedAmount: 90_000 }), context())).status).toBe(200);
    });

    it.each([
      ["the read fails", { data: null, error: { message: "down" } }],
      ["the read is short", { data: [], count: 1, error: null }],
    ])("changes nothing when claims cannot be checked because %s", async (_name, result) => {
      invoicesEqSecondMock.mockResolvedValue(result);
      const response = await patchFundingAward(patchRequest({ awardedAmount: 110_000 }), context());
      expect(response.status).toBe(500);
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });

    it.each([{ awardedAmount: 110_000 }, { matchAmount: 1 }, { matchPosture: "secured" }])(
      "refuses %o on a closed award",
      async (edit) => {
        awardMaybeSingleMock.mockResolvedValue({
          data: awardRow({ spending_status: "fully_spent", closure_basis: "earned_coverage" }),
          error: null,
        });
        const response = await patchFundingAward(patchRequest({ ...edit, notes: "With a note" }), context());
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe("Reopen the award first.");
        expect(awardUpdateMock).not.toHaveBeenCalled();
      }
    );

    it("still saves a title and notes on a closed award", async () => {
      awardMaybeSingleMock.mockResolvedValue({
        data: awardRow({ spending_status: "fully_spent", closure_basis: "earned_coverage" }),
        error: null,
      });
      const response = await patchFundingAward(patchRequest({ title: "Renamed", notes: "Audit letter filed" }), context());
      expect(response.status).toBe(200);
      expect(lastUpdatePatch()).toEqual({ title: "Renamed", notes: "Audit letter filed" });
    });

    it("saves nothing when the award closed after it was read", async () => {
      awardUpdateMaybeSingleMock.mockResolvedValue({ data: null, error: null });
      awardMaybeSingleMock
        .mockResolvedValueOnce({ data: awardRow(), error: null })
        .mockResolvedValueOnce({ data: { updated_at: "2026-12-01T10:00:05.000000+00:00" }, error: null });
      const response = await patchFundingAward(patchRequest({ matchAmount: 12_000 }), context());
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe("Someone else saved this award at the same moment, so nothing was saved. Try again.");
    });

    it.each([100.005, 1_000_000_000_000])("refuses %s, which the database would round or reject", async (awardedAmount) => {
      expect((await patchFundingAward(patchRequest({ awardedAmount }), context())).status).toBe(400);
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });
  });

  describe("moving the obligation date", () => {
    beforeEach(() => {
      workspaceRowMock.mockReturnValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
      awardMaybeSingleMock.mockResolvedValue({ data: awardRow({ obligation_due_at: "2027-01-31T01:00:00.000Z" }), error: null });
    });

    it("moves the unfinished milestone that still shows the old day, on the workspace's calendar", async () => {
      const response = await patchFundingAward(patchRequest({ obligationDueAt: "2027-03-01T01:00:00.000Z" }), context());
      expect(response.status).toBe(200);
      expect(await response.json()).not.toHaveProperty("warning");
      expect(milestoneUpdates).toHaveLength(1);
      expect(milestoneUpdates[0].patch).toEqual({ target_date: "2027-02-28" });
      expect(milestoneUpdates[0].where).toEqual([
        ["eq", "project_id", PROJECT_ID],
        ["eq", "funding_award_id", AWARD_ID],
        ["eq", "milestone_type", "obligation"],
        ["neq", "status", "complete"],
        ["eq", "target_date", "2027-01-30"],
      ]);
      expect(milestonesInsertMock).not.toHaveBeenCalled();
    });

    it.each([
      ["is unfinished on another day", { status: "scheduled", target_date: "2027-01-15", actual_date: null }, true],
      ["already shows the new day", { status: "scheduled", target_date: "2027-02-28", actual_date: null }, false],
      ["is complete", { status: "complete", target_date: "2027-01-15", actual_date: "2027-01-10" }, false],
      ["is gone", null, false],
    ])("adds no second milestone when the one there %s, and says when the dates differ", async (_name, milestone, warns) => {
      milestoneUpdateResultMock.mockReturnValue({ data: [], error: null });
      milestoneReadMock.mockReturnValue({ data: milestone, error: null });
      const response = await patchFundingAward(patchRequest({ obligationDueAt: "2027-03-01T01:00:00.000Z" }), context());
      expect("warning" in (await response.json())).toBe(warns);
      expect(milestonesInsertMock).not.toHaveBeenCalled();
    });

    it("does not call the dates matched when the milestone could not be read back", async () => {
      milestoneUpdateResultMock.mockReturnValue({ data: [], error: null });
      milestoneReadMock.mockReturnValue({ data: null, error: { message: "down" } });
      const response = await patchFundingAward(patchRequest({ obligationDueAt: null }), context());
      expect((await response.json()).warning).toContain("may show a different date");
    });

    describe("on an award with no date", () => {
      const setDate = async (edit: Record<string, unknown> = {}, row: Record<string, unknown> = {}) => {
        awardMaybeSingleMock.mockResolvedValue({ data: awardRow({ obligation_due_at: null, ...row }), error: null });
        return patchFundingAward(patchRequest({ obligationDueAt: "2027-03-01T01:00:00.000Z", ...edit }), context());
      };

      it("dates the unfinished milestone left undated when the date was cleared", async () => {
        await patchFundingAward(patchRequest({ obligationDueAt: null }), context());
        expect(milestoneUpdates[0].patch).toEqual({ target_date: null });

        expect(await (await setDate()).json()).not.toHaveProperty("warning");
        expect(milestoneUpdates[1].patch).toEqual({ target_date: "2027-02-28" });
        expect(milestoneUpdates[1].where).toEqual([
          ["eq", "project_id", PROJECT_ID],
          ["eq", "funding_award_id", AWARD_ID],
          ["eq", "milestone_type", "obligation"],
          ["neq", "status", "complete"],
          ["is", "target_date", null],
        ]);
        expect(milestonesInsertMock).not.toHaveBeenCalled();
      });

      it("files the milestone creation would have filed when there is none", async () => {
        milestoneUpdateResultMock.mockReturnValue({ data: [], error: null });
        expect(await (await setDate({ title: "Renamed" })).json()).not.toHaveProperty("warning");
        expect(milestonesInsertMock).toHaveBeenCalledTimes(1);
        const filed = milestonesInsertMock.mock.calls[0][0];
        expect(filed).toMatchObject({
          project_id: PROJECT_ID,
          funding_award_id: AWARD_ID,
          title: "Obligation: Renamed",
          milestone_type: "obligation",
          status: "scheduled",
          target_date: "2027-02-28",
          created_by: USER_ID,
        });
        expect(filed).not.toHaveProperty("actual_date");
      });

      it("files it as complete when the award is already obligated", async () => {
        milestoneUpdateResultMock.mockReturnValue({ data: [], error: null });
        await setDate({}, { obligated_on: "2026-04-10" });
        expect(milestonesInsertMock.mock.calls[0][0]).toMatchObject({ status: "complete", actual_date: "2026-04-10" });
      });

      it("adds no milestone to a closed award", async () => {
        milestoneUpdateResultMock.mockReturnValue({ data: [], error: null });
        await setDate({}, { spending_status: "fully_spent", closure_basis: "earned_coverage" });
        expect(milestonesInsertMock).not.toHaveBeenCalled();
      });

      it("keeps the one milestone the award already has, and warns on any other failure", async () => {
        milestoneUpdateResultMock.mockReturnValue({ data: [], error: null });
        milestonesInsertMock.mockResolvedValue({ error: { message: "duplicate key", code: "23505" } });
        expect(await (await setDate()).json()).not.toHaveProperty("warning");
        milestonesInsertMock.mockResolvedValue({ error: { message: "refused", code: "42501" } });
        expect((await (await setDate()).json()).warning).toContain("may show a different date");
      });
    });

    it("says so when the milestone could not be moved", async () => {
      milestoneUpdateResultMock.mockReturnValue({ data: null, error: { message: "refused" } });
      const response = await patchFundingAward(patchRequest({ obligationDueAt: null }), context());
      expect(response.status).toBe(200);
      expect((await response.json()).warning).toContain("may show a different date");
    });

    it("does not guess a day when the workspace calendar cannot be read", async () => {
      workspaceRowMock.mockReturnValue({ data: null, error: { message: "down" } });
      const response = await patchFundingAward(patchRequest({ obligationDueAt: null }), context());
      expect((await response.json()).warning).toBeTruthy();
      expect(milestoneUpdates).toEqual([]);
    });
  });

  describe("the obligated date", () => {
    const save = (obligatedOn: string | null, recorded: string | null) => {
      awardMaybeSingleMock.mockResolvedValue({ data: awardRow({ obligated_on: recorded }), error: null });
      return patchFundingAward(patchRequest({ obligatedOn }), context());
    };
    /** Only this award's own obligation milestone, completed on the date being replaced. */
    const completedOn = (date: string) => [
      ["eq", "funding_award_id", AWARD_ID],
      ["eq", "project_id", PROJECT_ID],
      ["eq", "milestone_type", "obligation"],
      ["eq", "status", "complete"],
      ["eq", "actual_date", date],
      ["is", "handoff_origin_revision_id", null],
    ];

    it.each(["2099-01-01", "2026-02-30"])("refuses %s before changing the award or its milestone", async (day) => {
      expect((await save(day, "2026-04-10")).status).toBe(400);
      expect(awardUpdateMock).not.toHaveBeenCalled();
      expect(milestoneUpdates).toEqual([]);
    });

    it("rebuilds the funding posture when it is recorded or cleared", async () => {
      expect((await save("2026-04-10", null)).status).toBe(200);
      expect(rebuildProjectRtpPostureMock).toHaveBeenCalledTimes(1);
      // Nothing was completed on an earlier date, so no milestone is touched.
      expect(milestoneUpdates).toEqual([]);

      await save(null, "2026-04-10");
      expect(rebuildProjectRtpPostureMock).toHaveBeenCalledTimes(2);
    });

    it("refuses a day still ahead, and lets one already on record stand", async () => {
      const response = await save("2999-01-01", null);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: OBLIGATION_DATE_MESSAGE });
      expect(awardUpdateMock).not.toHaveBeenCalled();

      expect((await save("2999-01-01", "2999-01-01")).status).toBe(200);
    });

    it("reopens the milestone completed on a date that is cleared", async () => {
      expect((await save(null, "2026-04-10")).status).toBe(200);
      expect(milestoneUpdates).toHaveLength(1);
      expect(milestoneUpdates[0].patch).toMatchObject({ status: "scheduled", actual_date: null });
      expect(milestoneUpdates[0].where).toEqual(completedOn("2026-04-10"));
      expect(lastUpdatePatch()).toEqual({ obligated_on: null });
    });

    it("moves the milestone with a corrected date and keeps it complete", async () => {
      await save("2026-04-20", "2026-04-10");
      expect(milestoneUpdates[0].patch).toMatchObject({ actual_date: "2026-04-20" });
      expect(milestoneUpdates[0].patch).not.toHaveProperty("status");
      expect(milestoneUpdates[0].where).toEqual(completedOn("2026-04-10"));
    });

    it("saves the award first and says so when the milestone cannot be reopened", async () => {
      milestoneUpdateResultMock.mockReturnValue({ data: null, error: { message: "connection reset" } });
      const response = await save(null, "2026-04-10");
      expect(response.status).toBe(200);
      expect((await response.json()).warning).toContain("may show a different date");
      expect(lastUpdatePatch()).toEqual({ obligated_on: null });
    });

    it("leaves the milestone alone when the award closed before a combined save landed", async () => {
      awardMaybeSingleMock
        .mockResolvedValueOnce({ data: awardRow({ obligated_on: "2026-04-10" }), error: null })
        .mockResolvedValueOnce({ data: { updated_at: "2026-12-01T10:00:05.000000+00:00" }, error: null });
      awardUpdateMaybeSingleMock.mockResolvedValue({ data: null, error: null });
      const response = await patchFundingAward(patchRequest({ obligatedOn: null, matchAmount: 5 }), context());
      expect(response.status).toBe(409);
      expect(milestoneUpdates).toEqual([]);
    });

    it("says when a milestone completed on some other date still shows it", async () => {
      milestoneReadMock.mockReturnValue({ data: { status: "complete", target_date: null, actual_date: "2026-04-12" }, error: null });
      expect((await (await save("2026-04-20", null)).json()).warning).toContain("may show a different date");
      milestoneReadMock.mockReturnValue({ data: { status: "complete", target_date: null, actual_date: "2026-04-20" }, error: null });
      expect(await (await save("2026-04-20", null)).json()).not.toHaveProperty("warning");
    });

    it("leaves milestones alone when the date is not part of the edit", async () => {
      awardMaybeSingleMock.mockResolvedValue({ data: awardRow({ obligated_on: "2026-04-10" }), error: null });
      await patchFundingAward(patchRequest({ notes: "Scope note" }), context());
      expect(milestoneUpdates).toEqual([]);
    });
  });

  describe("two people editing one award", () => {
    const openedOn = { title: "ATP award", awardedAmount: 1_000_000, matchAmount: 10_000, matchPosture: "partial", spendingStatus: "active", currencyCode: null, riskFlag: "none", notes: null };
    const colleague = (saved: Record<string, unknown>) =>
      awardMaybeSingleMock.mockResolvedValue({
        data: awardRow({ match_amount: "10000.00", match_posture: "partial", risk_flag: "none", updated_at: "2026-12-01T11:00:00.000000+00:00", ...saved }),
        error: null,
      });
    const pick = (...fields: Array<keyof typeof openedOn>) => Object.fromEntries(fields.map((field) => [field, openedOn[field]]));
    const terms = pick("awardedAmount", "matchAmount", "matchPosture", "spendingStatus", "currencyCode");

    it("keeps both when they changed different fields", async () => {
      colleague({ risk_flag: "critical", awarded_amount: 5 });
      const response = await patchFundingAward(patchRequest({ notes: "Mine", replaces: pick("notes") }), context());
      expect(response.status).toBe(200);
      // Only this person's field is written, and only over the row that was checked.
      expect(lastUpdatePatch()).toEqual({ notes: "Mine" });
      expect(awardUpdateEqVersionMock).toHaveBeenCalledWith("updated_at", "2026-12-01T11:00:00.000000+00:00");
    });

    it("refuses the same field, names it and shows the saved value", async () => {
      colleague({ title: "Their name" });
      const response = await patchFundingAward(patchRequest({ title: "My name", replaces: pick("title") }), context());
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe(
        "The award name was changed after you opened this form. Saved award name: Their name. Nothing was saved, and what you typed is still here. Copy what you need, then reload the page."
      );
      expect(awardUpdateMock).not.toHaveBeenCalled();
    });

    it.each([
      ["the match", { match_amount: 20_000 }, { awardedAmount: 1_200_000 }, "The local match was changed after you opened this form. Saved local match: $20,000.00."],
      ["the amount", { awarded_amount: 900_000 }, { spendingStatus: "delayed" }, "The award amount was changed after you opened this form. Saved award amount: $900,000.00."],
      ["the status", { spending_status: "delayed" }, { matchAmount: 5 }, "The spending status was changed after you opened this form. Saved spending status: "],
      ["the currency", { currency_code: "CAD" }, { awardedAmount: 1_200_000 }, "The currency was changed after you opened this form. Saved currency: CAD."],
      ["an amount in another currency", { awarded_amount: 900_000, currency_code: "CAD" }, { matchPosture: "secured", replaces: { ...terms, currencyCode: "CAD" } }, "Saved award amount: CA$900,000.00."],
    ])("saves no money term beside a change to %s this person did not see", async (_name, saved, edit, message) => {
      colleague(saved);
      const response = await patchFundingAward(patchRequest({ replaces: terms, ...edit }), context());
      expect(response.status).toBe(409);
      expect((await response.json()).error).toContain(message);
      expect(awardUpdateMock).not.toHaveBeenCalled();
      expect(invoicesSelectMock).not.toHaveBeenCalled();
    });

    it.each([
      ["obligationDueAt", "obligation_due_at", "2027-03-02T07:30:00.000Z", "Saved obligation due date: Mar 1, 2027, 11:30 PM PST."],
      ["expenditureDeadlineAt", "expenditure_deadline_at", "2028-06-30T00:00:00.000Z", "Saved lapse date: Jun 30, 2028."],
      ["obligatedOn", "obligated_on", "2026-04-10", "Saved obligated date: Apr 10, 2026."],
      ["obligatedOn", "obligated_on", null, "Saved obligated date: Not recorded."],
    ])("shows a colleague's %s as the project page does", async (field, column, saved, message) => {
      workspaceRowMock.mockReturnValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
      colleague({ [column]: saved });
      const response = await patchFundingAward(patchRequest({ [field]: null, replaces: { [field]: "2026-01-05T00:00:00.000Z" }, ...(saved ? {} : { obligatedOn: "2026-04-20" }) }), context());
      expect(response.status).toBe(409);
      expect((await response.json()).error).toContain(message);
    });

    it("saves a money term while a colleague changed only the note", async () => {
      colleague({ notes: "Theirs" });
      expect((await patchFundingAward(patchRequest({ awardedAmount: 1_200_000, replaces: terms }), context())).status).toBe(200);
      expect(lastUpdatePatch()).toEqual({ awarded_amount: 1_200_000 });
    });

    it.each([
      ["an older page, which sent a version", { expectedUpdatedAt: VERSION, replaces: undefined }],
      ["a form that left out the other money terms", { replaces: { awardedAmount: 1_000_000 } }],
    ])("refuses %s before it touches the award, its claims or its milestone", async (_name, seen) => {
      const response = await patchFundingAward(patchRequest({ obligatedOn: "2026-04-20", awardedAmount: 5, ...seen }), context());
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe("This form is out of date, so nothing was saved. Copy what you need, then reload the page.");
      expect(awardUpdateMock).not.toHaveBeenCalled();
      expect(invoicesSelectMock).not.toHaveBeenCalled();
      expect(milestoneUpdates).toEqual([]);
    });
  });

  it.each([
    { title: "Renamed" },
    { awardedAmount: 5 },
    { obligatedOn: "2026-04-10" },
    { recordClosedOnImport: { note: "Closed in FY22." } },
    { spendingStatus: "fully_spent" },
  ])("refuses a Planner Agent request to send %o before anything is read", async (edit) => {
    const response = await patchFundingAward(
      patchRequest(edit, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" }),
      context()
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("is not a registered Planner Agent action");
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("refuses to close an award that its paid invoices have not covered", async () => {
    invoicesEqSecondMock.mockResolvedValue({
      data: [
        {
          request_receipts: [],
          status: "paid",
          amount: 400_000,
          retention_percent: 0,
          retention_amount: 0,
          net_amount: 400_000,
          due_date: null,
        },
      ],
      error: null,
    });

    const response = await patchFundingAward(patchRequest({ spendingStatus: "fully_spent" }), context());

    // The same gate the close-out route runs, because both call
    // evaluateFundingAwardCloseoutCoverage. A PATCH that could set the status
    // without it would be the original defect wearing a different verb.
    expect(response.status).toBe(422);
    const json = await response.json();
    expect(json.coverage.paidAmount).toBe(400_000);
    expect(json.coverage.outstandingAmount).toBe(600_000);
    // The refusal names the one legitimate alternative rather than leaving a
    // planner with a genuinely historical award and no way to say so.
    expect(json.details).toContain("recordClosedOnImport");
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("runs the whole close-out contract when coverage is earned", async () => {
    invoicesEqSecondMock.mockResolvedValue({
      data: [
        {
          request_receipts: [],
          status: "paid",
          amount: 1_000_000,
          retention_percent: 0,
          retention_amount: 0,
          net_amount: 1_000_000,
          due_date: null,
        },
      ],
      error: null,
    });

    const response = await patchFundingAward(
      patchRequest({ spendingStatus: "fully_spent", closeoutNote: "Final invoice package signed." }),
      context()
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.closureBasis).toBe("earned_coverage");

    // The command closes the award and files the milestone in one transaction.
    // `closeoutNote`, not `notes`, becomes the milestone's summary.
    expect(closeoutCommandMock).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: USER_ID, awardId: AWARD_ID, event: "earned_coverage", note: "Final invoice package signed.", reviewed: { paid: "1000000.00", ceiling: "1000000.00" } })
    );
    expect(awardUpdateMock).not.toHaveBeenCalled();
    expect(milestonesInsertMock).not.toHaveBeenCalled();
    expect(rebuildProjectRtpPostureMock).toHaveBeenCalledTimes(1);
  });

  it("refuses to fold ordinary field edits into a close-out", async () => {
    invoicesEqSecondMock.mockResolvedValue({
      data: [
        { request_receipts: [], status: "paid", amount: 1_000_000, retention_percent: 0, retention_amount: 0, net_amount: 1_000_000, due_date: null },
      ],
      error: null,
    });

    const response = await patchFundingAward(
      patchRequest({ spendingStatus: "fully_spent", title: "Renamed while closing" }),
      context()
    );

    // The close-out writes through the shared close-out function, which owns its
    // own UPDATE. Merging edits into that would mean either a second statement
    // that can fail after the first landed, or edits silently dropped while the
    // response reports success.
    expect(response.status).toBe(400);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses to fold a lapse-date edit into a close-out either", async () => {
    invoicesEqSecondMock.mockResolvedValue({
      data: [
        { request_receipts: [], status: "paid", amount: 1_000_000, retention_percent: 0, retention_amount: 0, net_amount: 1_000_000, due_date: null },
      ],
      error: null,
    });

    const response = await patchFundingAward(
      patchRequest({ spendingStatus: "fully_spent", expenditureDeadlineAt: "2027-06-30T00:00:00.000Z" }),
      context()
    );

    // A field the refusal list forgets is a field that rides a close-out into
    // the database on the strength of a different decision. Every editable
    // column belongs in FIELD_EDIT_KEYS; this pins the newest one there.
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      details: expect.stringContaining("expenditureDeadlineAt"),
    });
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a close-out note on a request that is not closing anything", async () => {
    // Accepted, stored nowhere, reported as success is how a planner comes to
    // believe they filed a sign-off that does not exist.
    const response = await patchFundingAward(
      patchRequest({ closeoutNote: "Final invoice package signed" }),
      context()
    );

    expect(response.status).toBe(400);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("records an imported closure as an assertion, and files no close-out milestone for it", async () => {
    const response = await patchFundingAward(
      patchRequest({
        recordClosedOnImport: { note: "Closed by the county in FY22; final invoice on file with Caltrans." },
      }),
      context()
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.closureBasis).toBe("recorded_on_import");

    expect(closeoutCommandMock).toHaveBeenCalledWith(
      expect.objectContaining({ event: "recorded_on_import", note: expect.stringContaining("Closed by the county") })
    );
    expect(awardUpdateMock).not.toHaveBeenCalled();

    // A "Closeout / complete" milestone is a compliance sign-off on the
    // project's timeline, and nobody performed one — the workspace stated that
    // one happened elsewhere. Filing it anyway would manufacture the record this
    // whole change exists to prevent.
    expect(milestonesInsertMock).not.toHaveBeenCalled();
    expect(rebuildProjectRtpPostureMock).toHaveBeenCalledTimes(1);
    expect(mockAudit.info).toHaveBeenCalledWith(
      "funding_award_recorded_closed_on_import",
      expect.objectContaining({ awardId: AWARD_ID, closureBasis: "recorded_on_import" })
    );
  });

  it("never lets an imported closure be recorded without a stated basis", async () => {
    const response = await patchFundingAward(
      patchRequest({ recordClosedOnImport: { note: "   " } }),
      context()
    );

    expect(response.status).toBe(400);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses two instructions about the same field in one request", async () => {
    const response = await patchFundingAward(
      patchRequest({
        spendingStatus: "active",
        recordClosedOnImport: { note: "Closed in FY22." },
      }),
      context()
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.error).toBe("Conflicting spending-status intents");
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it.each(["earned_coverage", "reconciled_with_balance"])("will not re-open a closed award by a bare status edit for %s", async (basis) => {
    awardMaybeSingleMock.mockResolvedValue({
      data: awardRow({ spending_status: "fully_spent", closure_basis: basis }),
      error: null,
    });

    const response = await patchFundingAward(patchRequest({ spendingStatus: "active" }), context());

    expect(response.status).toBe(409);
    const json = await response.json();
    // The refusal names the intent that does the job, so the corrective path is
    // discoverable rather than merely closed.
    expect(json.details).toContain("reopen");
    expect(json.details).toContain("Billing is closed");
    expect(json.details).not.toMatch(/fully spent/i);
    expect(json.closureBasis).toBe(basis);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("re-opens a closed award, clearing the closure and keeping the fact it happened", async () => {
    awardMaybeSingleMock.mockResolvedValue({
      data: awardRow({
        spending_status: "fully_spent",
        closure_basis: "recorded_on_import",
        closed_at: "2026-07-01T00:00:00.000Z",
      }),
      error: null,
    });

    const response = await patchFundingAward(
      patchRequest({ reopen: { reason: "Funder de-obligated the final $200k.", spendingStatus: "delayed" } }),
      context()
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.status).toBe("reopened");
    expect(json.priorClosureBasis).toBe("recorded_on_import");

    // The command clears the closure and keeps the reopen's reason, author and
    // date (proved on a live stack in award-reimbursement-custody-rls.test.ts).
    expect(closeoutCommandMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: USER_ID,
        event: "reopen",
        note: "Funder de-obligated the final $200k.",
        reopenSpendingStatus: "delayed",
      })
    );
    expect(awardUpdateMock).not.toHaveBeenCalled();

    expect(mockAudit.info).toHaveBeenCalledWith(
      "funding_award_reopened",
      expect.objectContaining({ awardId: AWARD_ID, priorClosureBasis: "recorded_on_import" })
    );
    // The close-out milestone already on the project is deliberately left alone.
    expect(milestonesInsertMock).not.toHaveBeenCalled();
  });

  it("refuses a re-open with no written reason", async () => {
    awardMaybeSingleMock.mockResolvedValue({
      data: awardRow({ spending_status: "fully_spent", closure_basis: "earned_coverage" }),
      error: null,
    });

    const response = await patchFundingAward(
      patchRequest({ reopen: { reason: "  ", spendingStatus: "active" } }),
      context()
    );

    expect(response.status).toBe(400);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a re-open of an award that was never closed", async () => {
    const response = await patchFundingAward(
      patchRequest({ reopen: { reason: "Mistake", spendingStatus: "active" } }),
      context()
    );

    expect(response.status).toBe(409);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a second closure over an existing one instead of overwriting its provenance", async () => {
    awardMaybeSingleMock.mockResolvedValue({
      data: awardRow({ spending_status: "fully_spent", closure_basis: "earned_coverage" }),
      error: null,
    });

    const response = await patchFundingAward(
      patchRequest({ recordClosedOnImport: { note: "Closed in FY22." } }),
      context()
    );

    expect(response.status).toBe(409);
    const json = await response.json();
    expect(json.closureBasis).toBe("earned_coverage");
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("answers a write that matched no rows as a disclosed policy failure, not a generic 500", async () => {
    // This route read the row through the caller's own client and passed the
    // membership and role checks, so zero matched rows means the database
    // refused a write the application believed was allowed.
    awardUpdateMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    const response = await patchFundingAward(patchRequest({ title: "Renamed" }), context());

    expect(response.status).toBe(500);
    const json = await response.json();
    expect(json.error).toBe("The funding award was not saved");
    expect(json.details).toContain("not be allowed to make this change");
  });

  it("denies a reader whose role cannot write programs", async () => {
    loadProjectAccessMock.mockResolvedValue({
      supabase: null,
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
      error: null,
      allowed: false,
    });

    const response = await patchFundingAward(patchRequest({ title: "Renamed" }), context());

    expect(response.status).toBe(403);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });

  it("returns 404 for an award that does not exist", async () => {
    awardMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    const response = await patchFundingAward(patchRequest({ title: "Renamed" }), context());

    expect(response.status).toBe(404);
  });

  it("refuses a request that names no field to change", async () => {
    const response = await patchFundingAward(patchRequest({}), context());

    expect(response.status).toBe(400);
    expect(awardUpdateMock).not.toHaveBeenCalled();
  });
  describe("closure acts need awards.close (owner or admin)", () => {
    function asMember() {
      loadProjectAccessMock.mockResolvedValue({
        supabase: null,
        project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
        membership: { workspace_id: WORKSPACE_ID, role: "member" },
        error: null,
        allowed: true,
      });
    }

    it.each([
      ["a reopen", { reopen: { reason: "Funder de-obligated the final $200k.", spendingStatus: "delayed" } }],
      ["an imported closure", { recordClosedOnImport: { note: "Closed by the county in FY22." } }],
      ["a close-out by status", { spendingStatus: "fully_spent" }],
    ])("refuses %s from a member", async (_label, body) => {
      asMember();
      awardMaybeSingleMock.mockResolvedValue({
        data: awardRow({ spending_status: "fully_spent", closure_basis: "recorded_on_import", closed_at: "2026-07-01T00:00:00.000Z" }),
        error: null,
      });
      const response = await patchFundingAward(patchRequest(body), context());
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "Only a workspace owner or admin can close out, reconcile, record a closure for, or reopen an award." });
      expect(closeoutCommandMock).not.toHaveBeenCalled();
    });

    it("still lets a member edit an award's fields", async () => {
      asMember();
      const response = await patchFundingAward(patchRequest({ notes: "Updated by a member." }), context());
      expect(response.status).toBe(200);
    });
  });
});
