import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
vi.mock("server-only", () => ({}));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  client: vi.fn(), access: vi.fn(), command: vi.fn(), managed: vi.fn(), posture: vi.fn(),
  audit: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/programs/api", () => ({ loadProjectAccess: mocks.access }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => mocks.audit }));
vi.mock("@/lib/grants/award-handoff-server", () => ({
  runFundingAwardCloseoutCommand: mocks.command, managedCloseout: mocks.managed,
}));
vi.mock("@/lib/projects/rtp-posture-writeback", () => ({ rebuildProjectRtpPosture: mocks.posture }));

import { PATCH } from "@/app/api/funding-awards/[awardId]/route";
import { POST } from "@/app/api/funding-awards/[awardId]/closeout/route";
import {
  actOnFundingAwardClosure, CLOSEABLE_FUNDING_AWARD_COLUMNS,
  type CloseableFundingAward, type FundingAwardClosureSupabaseLike,
} from "@/app/api/funding-awards/[awardId]/award-closure";

const AWARD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROJECT = "44444444-4444-4444-8444-444444444444";
const WORKSPACE = "33333333-3333-4333-8333-333333333333";
const USER = "22222222-2222-4222-8222-222222222222";
const INVOICE_COLUMNS = `status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, paid_date, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`;
const context = () => ({ params: Promise.resolve({ awardId: AWARD }) });
type Invoice = { status: string; amount: number; paid_date: string | null; invoice_date: string | null; request_receipts?: unknown };
const deposit = {
  id: USER, day: "2026-12-14", kind: "payment", amount: "1000.00", disallowed: "0.00", withdrawn: false,
  corrects: null, note: "Funder review", recorded_at: "2026-12-14T12:00:00Z", line: 1,
};
let award: CloseableFundingAward;
let rows: Invoice[];
let workspace: { time_zone: string | null; home_country_code: string | null } | null;
let calendarError: { message: string } | null;
let throwCalendar: boolean;
let invoiceError: { message: string; code: string } | null;
let invoiceCount: number | null | undefined;
let moveClockDuringInvoiceRead: boolean;
const awardSelect = vi.fn();
const invoiceSelect = vi.fn();
const invoiceWorkspace = vi.fn();
const invoiceAward = vi.fn();
const calendarSelect = vi.fn();
const calendarWorkspace = vi.fn();
const calendarRead = vi.fn();
let client: { from: ReturnType<typeof vi.fn>; auth: { getUser: () => Promise<{ data: { user: { id: string } } }> } };
const localeZoneDescriptor = Object.getOwnPropertyDescriptor(Intl.Locale.prototype, "getTimeZones");

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // December 14, 22:36 in LA; already December 15 in UTC.
  vi.setSystemTime(new Date("2026-12-15T06:36:00Z"));
  award = { id: AWARD, workspace_id: WORKSPACE, project_id: PROJECT, title: "Synthetic award",
    awarded_amount: 1000, spending_status: "active", latest_handoff_revision_id: null };
  rows = [{ status: "paid", amount: 1000, paid_date: "2026-12-14", invoice_date: "2026-12-01", request_receipts: [] }];
  workspace = { time_zone: "America/Los_Angeles", home_country_code: "US" };
  calendarError = null;
  throwCalendar = false;
  invoiceError = null;
  invoiceCount = undefined;
  moveClockDuringInvoiceRead = false;
  awardSelect.mockImplementation(() => ({ eq: () => ({ maybeSingle: async () => ({ data: award, error: null }) }) }));
  invoiceAward.mockImplementation(async () => {
    if (moveClockDuringInvoiceRead) vi.setSystemTime(new Date("2026-12-15T08:01:00Z"));
    return { data: rows, error: invoiceError, count: invoiceCount === undefined ? rows.length : invoiceCount };
  });
  invoiceWorkspace.mockImplementation(() => ({ eq: invoiceAward }));
  invoiceSelect.mockImplementation(() => ({ eq: invoiceWorkspace }));
  calendarRead.mockImplementation(async () => {
    if (throwCalendar) throw new Error("PRIVATE calendar transport detail");
    return { data: workspace, error: calendarError };
  });
  calendarWorkspace.mockImplementation(() => ({ maybeSingle: calendarRead }));
  calendarSelect.mockImplementation(() => ({ eq: calendarWorkspace }));
  client = {
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    from: vi.fn((table: string) => {
      if (table === "funding_awards") return { select: awardSelect };
      if (table === "billing_invoice_records") return { select: invoiceSelect };
      if (table === "workspaces") return { select: calendarSelect };
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  mocks.client.mockResolvedValue(client);
  mocks.access.mockResolvedValue({ project: { id: PROJECT, workspace_id: WORKSPACE },
    membership: { role: "admin" }, allowed: true, error: null });
  mocks.command.mockResolvedValue({ outcome: "done", result: { status: "closed", milestoneFiled: true } });
  mocks.posture.mockResolvedValue({ posture: { status: "funded" }, error: null });
});
afterEach(() => {
  vi.useRealTimers();
  if (localeZoneDescriptor) Object.defineProperty(Intl.Locale.prototype, "getTimeZones", localeZoneDescriptor);
  else Reflect.deleteProperty(Intl.Locale.prototype, "getTimeZones");
});

function homeCountryZones() {
  // A fixed CLDR response keeps the home-country branch independent of runtime ICU versions.
  Object.defineProperty(Intl.Locale.prototype, "getTimeZones", { configurable: true,
    value: function (this: Intl.Locale) { return this.region === "JP" ? ["Asia/Tokyo"] : ["America/Los_Angeles", "America/New_York"]; },
  });
}

const lanes = ["PATCH earned", "POST earned", "POST reconciled"] as const;
describe.each(lanes)("ordinary close-out payment calendar: %s", (lane) => {
  beforeEach(() => {
    if (lane === "POST reconciled") award.awarded_amount = 2000;
  });

  function send(extra: Record<string, unknown> = {}) {
    const patch = lane === "PATCH earned";
    const body = patch ? { spendingStatus: "fully_spent" } : {
      basis: lane === "POST reconciled" ? "reconciled_with_balance" : "earned_coverage", notes: "Synthetic final reconciliation",
    };
    const request = new NextRequest(`http://localhost/api/funding-awards/${AWARD}${patch ? "" : "/closeout"}`, {
      method: patch ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, ...extra }),
    });
    return patch ? PATCH(request, context()) : POST(request, context());
  }

  function assertScopedReads() {
    expect(awardSelect).toHaveBeenCalledWith(CLOSEABLE_FUNDING_AWARD_COLUMNS);
    expect(invoiceSelect).toHaveBeenCalledWith(INVOICE_COLUMNS, { count: "exact" });
    expect(invoiceWorkspace).toHaveBeenCalledWith("workspace_id", WORKSPACE);
    expect(invoiceAward).toHaveBeenCalledWith("funding_award_id", AWARD);
    expect(calendarSelect).toHaveBeenCalledExactlyOnceWith("time_zone, home_country_code");
    expect(calendarWorkspace).toHaveBeenCalledWith("id", WORKSPACE);
  }

  it("requires the administrator to confirm the actual deposit and ceiling on this award and basis", async () => {
    const reconciled = lane === "POST reconciled";
    const basis = reconciled ? "reconciled_with_balance" : "earned_coverage";
    award.awarded_amount = 1000;
    rows[0].amount = reconciled ? 900 : 1050;
    rows[0].request_receipts = [{ ...deposit, amount: reconciled ? "850.00" : "1000.00", disallowed: "50.00" }];
    const review = { awardId: AWARD, basis, paid: reconciled ? "850.00" : "1000.00", ceiling: "1000.00" };
    const old = await send(reconciled ? { notes: "Release the remaining $100." } : {});
    expect(old.status).toBe(409);
    expect(await old.json()).toMatchObject({ code: "closeout_review_required", closeoutReview: review });
    for (const wrong of [
      { awardId: PROJECT }, { basis: reconciled ? "earned_coverage" : "reconciled_with_balance" },
      { paid: "900.00" }, { ceiling: "999.99" },
    ]) {
      const conflict = await send({ closeoutReview: { ...review, ...wrong } });
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ code: "closeout_review_required", closeoutReview: review });
    }
    expect((await send({ closeoutReview: { ...review, paid: 1000 } })).status).toBe(400);
    expect(mocks.command).not.toHaveBeenCalled();
    expect(mocks.posture).not.toHaveBeenCalled();
    const confirmed = await send({ closeoutReview: review });
    expect(confirmed.status).toBe(200);
    expect(mocks.command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      awardId: AWARD, event: basis, reviewed: { paid: review.paid, ceiling: review.ceiling },
    }));
  });

  it("requires fresh confirmation after a one-cent correction, even when the same basis still applies", async () => {
    const reconciled = lane === "POST reconciled";
    rows[0].amount = 1001;
    award.awarded_amount = reconciled ? 2000 : 1000;
    rows[0].request_receipts = [{ ...deposit, disallowed: "1.00" }];
    const initial = await send({ closeoutNote: "Amended amount" });
    expect(initial.status).toBe(409);
    const { closeoutReview } = await initial.json();
    expect(closeoutReview.paid).toBe("1000.00");
    rows[0].request_receipts = [{ ...deposit, amount: "1000.01", disallowed: "0.99" }];
    const conflict = await send({ closeoutReview, closeoutNote: "Amended amount" });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ closeoutReview: { paid: "1000.01" } });
    rows[0].request_receipts = [];
    expect((await send({ closeoutReview })).status).toBe(409);
    expect(mocks.command).not.toHaveBeenCalled();
    expect(mocks.posture).not.toHaveBeenCalled();
  });

  it("does not treat withdrawn deposits as absent history", async () => {
    rows.push({ ...rows[0], status: "rejected", request_receipts: [
      deposit, { ...deposit, id: PROJECT, corrects: USER, withdrawn: true, reason: "Wrong request" },
    ] });
    expect((await send()).status).toBe(409);
    expect(mocks.command).not.toHaveBeenCalled();
  });

  it.each([undefined, null, {}, [null], [{}]].map(history => ({ history })))("fails closed on an unreadable receipt projection %j", async ({ history }) => {
    rows[0].request_receipts = history;
    const result = await send();
    expect(result.status).toBe(500);
    expect(await result.json()).toEqual({ error: "Failed to load linked invoices" });
    expect(mocks.audit.error).toHaveBeenCalledWith("funding_award_invoice_load_failed",
      expect.objectContaining({ code: "incomplete_invoice_read" }));
    expect(mocks.command).not.toHaveBeenCalled();
  });

  it("refuses UTC tomorrow while LA is still on the prior day", async () => {
    rows[0].paid_date = "2026-12-15";
    const response = await send();
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error).toBe("Close-out is blocked by a paid request's recorded dates");
    expect(body.details).toContain("after today on the workspace calendar");
    expect(body.details).toContain("Today is 2026-12-14 (America/Los_Angeles)");
    expect(body).not.toHaveProperty("coverage");
    expect(mocks.command).not.toHaveBeenCalled();
    expect(mocks.posture).not.toHaveBeenCalled();
    assertScopedReads();
  });

  it("prevents a client-supplied calendar day from allowing a future payment", async () => {
    rows[0].paid_date = "2026-12-15";
    const response = await send({ calendarDate: "2026-12-20", today: "2026-12-20", timeZone: "UTC" });
    if (lane === "PATCH earned") {
      // Award edits reject unknown fields before any financial review.
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("Invalid funding award payload");
      expect(calendarRead).not.toHaveBeenCalled();
      expect(invoiceSelect).not.toHaveBeenCalled();
    } else {
      // The dedicated closeout endpoint ignores unrecognized fields.
      expect(response.status).toBe(422);
      expect((await response.json()).details).toContain("Today is 2026-12-14 (America/Los_Angeles)");
      assertScopedReads();
    }
    expect(mocks.command).not.toHaveBeenCalled();
    expect(mocks.posture).not.toHaveBeenCalled();
  });

  it.each(["infinity", "-infinity", "2026-02-30", "2025-02-29", "0000-01-01", "2026-12-14T00:00:00Z", "", "10000-01-01"])(
    "refuses invalid non-null payment day %j", async (paidDate) => {
      rows[0].paid_date = paidDate;
      rows[0].invoice_date = null;
      const response = await send();
      expect(response.status).toBe(422);
      expect((await response.json()).error).toBe("Close-out is blocked by a paid request's recorded dates");
      expect(mocks.command).not.toHaveBeenCalled();
    }
  );

  it("refuses payment before a present request day", async () => {
    rows[0].paid_date = "2026-12-13";
    rows[0].invoice_date = "2026-12-14";
    const response = await send();
    expect(response.status).toBe(422);
    expect((await response.json()).details).toContain("before its request date");
    expect(mocks.command).not.toHaveBeenCalled();
    assertScopedReads();
  });

  it("refuses an unreadable present request day on dated payment evidence", async () => {
    rows[0].invoice_date = "2026-02-30";
    expect((await send()).status).toBe(422);
    expect(mocks.command).not.toHaveBeenCalled();
  });

  it.each(["2026-12-14", "2026-12-01", "2024-02-29"])("accepts valid payment day %s without changing it", async (paidDate) => {
    rows[0].paid_date = paidDate;
    rows[0].invoice_date = paidDate;
    const snapshot = JSON.stringify(rows);
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ calendarDate: "2026-12-14", calendarLabel: "America/Los_Angeles" });
    expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ calendarDate: "2026-12-14" }));
    expect(JSON.stringify(rows)).toBe(snapshot);
    assertScopedReads();
  });

  it("does not require a missing historical payment day or invent one", async () => {
    rows[0].paid_date = null;
    rows[0].invoice_date = "2026-12-20";
    const snapshot = JSON.stringify(rows);
    expect((await send()).status).toBe(200);
    expect(JSON.stringify(rows)).toBe(snapshot);
    expect(mocks.command).toHaveBeenCalledTimes(1);
  });

  it("allows a dated payment when the historical request day is absent", async () => {
    rows[0].invoice_date = null;
    expect((await send()).status).toBe(200);
    expect(mocks.command).toHaveBeenCalledTimes(1);
  });

  it("ignores rejected request dates while keeping the paid set valid", async () => {
    rows.push({ status: "rejected", amount: 100, paid_date: "infinity", invoice_date: "2026-12-20", request_receipts: [] });
    expect((await send()).status).toBe(200);
    expect(mocks.command).toHaveBeenCalledTimes(1);
  });

  it("uses and discloses UTC when an existing multi-zone workspace has no saved zone", async () => {
    homeCountryZones();
    workspace = { time_zone: null, home_country_code: "US" };
    rows[0].paid_date = "2026-12-15";
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ calendarDate: "2026-12-15", calendarLabel: "UTC, no workspace time zone set" });
    expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ calendarDate: "2026-12-15" }));
    assertScopedReads();
  });

  it("preserves the single-country calendar instead of forcing UTC", async () => {
    homeCountryZones();
    vi.setSystemTime(new Date("2026-12-14T16:36:00Z"));
    workspace = { time_zone: null, home_country_code: "JP" };
    rows[0].paid_date = "2026-12-15";
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ calendarDate: "2026-12-15", calendarLabel: "Asia/Tokyo" });
    expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ calendarDate: "2026-12-15" }));
  });

  it("allows the current day in a saved UTC+14 zone", async () => {
    vi.setSystemTime(new Date("2026-12-14T16:36:00Z"));
    workspace = { time_zone: "Pacific/Kiritimati", home_country_code: null };
    rows[0].paid_date = "2026-12-15";
    expect((await send()).status).toBe(200);
    expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ calendarDate: "2026-12-15" }));
  });

  it.each(["read failure", "missing row", "thrown read", "invalid saved zone"])("refuses %s without exposing calendar internals", async (failure) => {
    if (failure === "read failure") calendarError = { message: "PRIVATE database detail" };
    if (failure === "missing row") workspace = null;
    if (failure === "thrown read") throwCalendar = true;
    if (failure === "invalid saved zone") {
      homeCountryZones();
      workspace = { time_zone: "PRIVATE/unreadable-zone", home_country_code: "JP" };
    }
    const response = await send();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toBe("The workspace calendar could not be verified for close-out");
    expect(body.details).toContain("workspace owner or admin");
    expect(JSON.stringify(body)).not.toContain("PRIVATE");
    expect(body).not.toHaveProperty("coverage");
    expect(invoiceSelect).not.toHaveBeenCalled();
    expect(mocks.command).not.toHaveBeenCalled();
    expect(mocks.posture).not.toHaveBeenCalled();
  });

  it("retains one decision day when the invoice read crosses workspace midnight", async () => {
    // Migration 20261215000300 returns PT409 if the calendar turns after review.
    const message = "The workspace day changed. Review the closeout again";
    mocks.command.mockResolvedValueOnce({ outcome: "refused", status: 409, message, detail: null });
    moveClockDuringInvoiceRead = true;
    const stale = await send();
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: message });
    expect(mocks.command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ calendarDate: "2026-12-14" }));
    expect(calendarRead).toHaveBeenCalledTimes(1);
    expect(mocks.posture).not.toHaveBeenCalled();

    moveClockDuringInvoiceRead = false;
    const fresh = await send();
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({ calendarDate: "2026-12-15", calendarLabel: "America/Los_Angeles" });
    expect(mocks.command).toHaveBeenCalledTimes(2);
    expect(mocks.command).toHaveBeenLastCalledWith(expect.objectContaining({ calendarDate: "2026-12-15" }));
    expect(calendarRead).toHaveBeenCalledTimes(2);
    expect(invoiceSelect).toHaveBeenCalledTimes(2);
    expect(mocks.posture).toHaveBeenCalledTimes(1);
  });

  it("does not let an invoice read across midnight rescue a future payment", async () => {
    rows[0].paid_date = "2026-12-15";
    moveClockDuringInvoiceRead = true;
    expect((await send()).status).toBe(422);
    expect(mocks.command).not.toHaveBeenCalled();
  });

  it.each([null, 2])("still refuses incomplete invoice coverage with exact count %s", async (count) => {
    invoiceCount = count;
    expect((await send()).status).toBe(500);
    expect(mocks.command).not.toHaveBeenCalled();
  });

  it("still refuses an invoice read error without exposing its internal detail", async () => {
    invoiceError = { message: "PRIVATE invoice read detail", code: "fixture_error" };
    const response = await send();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("PRIVATE");
    expect(mocks.command).not.toHaveBeenCalled();
  });

  it.each(["recorded_on_import", "unrecorded_legacy", "earned_coverage"])("keeps already_closed ahead of new date and calendar gates for %s", async (basis) => {
    award.spending_status = "fully_spent";
    award.closure_basis = basis;
    rows[0].paid_date = "infinity";
    calendarError = { message: "PRIVATE historical calendar unavailable" };
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "already_closed", closureBasis: basis });
    expect(invoiceSelect).not.toHaveBeenCalled();
    expect(calendarSelect).not.toHaveBeenCalled();
    expect(mocks.command).not.toHaveBeenCalled();
  });
});

describe("ordinary nonfinancial closure history", () => {
  it.each(["import", "reopen"])("does not impose financial date gates on %s", async (event) => {
    calendarError = { message: "PRIVATE calendar unavailable" };
    rows[0].paid_date = "infinity";
    if (event === "reopen") {
      award.spending_status = "fully_spent";
      award.closure_basis = "recorded_on_import";
    }
    const body = event === "import" ? { recordClosedOnImport: { note: "Synthetic historical closure" } } :
      { reopen: { reason: "Synthetic funding correction", spendingStatus: "active" } };
    const request = new NextRequest(`http://localhost/api/funding-awards/${AWARD}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const response = await PATCH(request, context());
    expect(response.status).toBe(200);
    expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ event: event === "import" ? "recorded_on_import" : "reopen" }));
    expect(invoiceSelect).not.toHaveBeenCalled();
  });

  it("refuses an unreadable calendar on a financial act without a prior route pre-check", async () => {
    calendarError = { message: "PRIVATE read detail" };
    const result = await actOnFundingAwardClosure({ supabase: client as unknown as FundingAwardClosureSupabaseLike,
      award, userId: USER, event: "earned_coverage", note: null, audit: mocks.audit });
    expect(result).toMatchObject({ outcome: "refused", status: 503 });
    expect(mocks.command).not.toHaveBeenCalled();
  });
});
