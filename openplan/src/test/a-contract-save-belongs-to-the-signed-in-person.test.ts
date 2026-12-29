import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { deliveryFixture } from "./fixtures/contract-delivery";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn(), snapshot: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser }, from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: mocks.snapshot }) }) }) }) }),
  createServiceRoleClient: () => ({ rpc: mocks.rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { time_zone: "UTC", home_country_code: "US" }, error: null }) }) }) }) }),
}));
import { POST as save } from "@/app/api/invoicing/engagements/[engagementId]/management/route";
import { POST as retryCalculation } from "@/app/api/invoicing/engagements/[engagementId]/management/jobs/route";
import { POST as importEntries } from "@/app/api/invoicing/engagements/[engagementId]/management/import/route";
import { POST as prepareReport } from "@/app/api/invoicing/engagements/[engagementId]/management/reports/route";

const A = randomUUID(), B = randomUUID();
const WRITES = ["record_contract_command", "enqueue_contract_calculation", "retry_contract_calculation", "record_contract_import", "enqueue_contract_snapshot"];
const written = () => mocks.rpc.mock.calls.filter(([name]) => WRITES.includes(name));
function setup() {
  const f = deliveryFixture(), invoice = randomUUID(), stamp = "2026-09-08T00:00:00Z";
  f.state.role = "finance";
  f.state.delivery = f.delivery;
  f.state.closeout = { settlements: [], deliverableEvents: [], versions: [], inputHash: "c".repeat(64) };
  f.state.invoices = [{ id: invoice, invoice_number: "SYNTH-01", status: "sent", subtotal_amount: "100.00", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: stamp }];
  mocks.rpc.mockImplementation(async () => ({ data: f.state, error: null }));
  mocks.snapshot.mockResolvedValue({ data: { id: randomUUID() }, error: null });
  const params = { params: Promise.resolve({ engagementId: f.state.engagement.id }) };
  const post = (body: unknown, owner?: string, query = "") => new NextRequest(`http://m11.localhost/api/x${query}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...(owner ? { "x-openplan-expected-user": owner } : {}) } });
  const payment = { kind: "settlement", requestId: randomUUID(), expectedVersion: 0, content: { eventId: randomUUID(), sourceKey: "SYNTH-PAYMENT", direction: "outgoing", invoiceId: invoice, invoiceVersion: stamp, date: "2026-09-08", kind: "payment", amount: "40.00", currency: "USD", state: "recorded", documentId: randomUUID(), sourceReference: "Synthetic", correctionEvidence: "", legacyActualId: null } };
  const forecast = { kind: "forecast", requestId: randomUUID(), expectedInputHash: f.delivery.inputHash, ...f.options, coverageEvidence: "Synthetic", reviewEvidence: "Synthetic" };
  const writes: [string, (owner?: string) => Promise<Response>][] = [
    ["a payment", (owner) => save(post(payment, owner), params)],
    ["a calculation", (owner) => save(post(forecast, owner), params)],
    ["a calculation started again", (owner) => retryCalculation(post({ kind: "retry_calculation", jobId: randomUUID() }, owner), params)],
    ["a report", (owner) => prepareReport(post({}, owner, `?reportId=${randomUUID()}&format=pdf`), params)],
  ];
  return { params, post, payment, writes };
}

describe("a contract save made by one person and sent as another", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.getUser.mockResolvedValue({ data: { user: { id: B } } }); });

  it("is refused in plain words before anything is saved or queued", async () => {
    for (const [name, write] of setup().writes) {
      mocks.rpc.mockClear();
      const response = await write(A);
      expect(response.status, name).toBe(409);
      expect(await response.json(), name).toEqual({ code: "signed_in_as_another", error: "Someone else is now signed in on this browser, so this was refused. Sign in as the person who made it, then try again." });
      expect(mocks.rpc, name).not.toHaveBeenCalled();
    }
    const { params, post } = setup();
    expect((await importEntries(post({}, A), params)).status).toBe(409);
  });

  it("goes through for its owner, and for a page that does not say whose it is", async () => {
    for (const owner of [B, undefined]) {
      for (const [name, write] of setup().writes) {
        mocks.rpc.mockClear();
        expect((await write(owner)).ok, name).toBe(true);
        expect(written(), name).toHaveLength(1);
        expect(written()[0][1].p_actor_id, name).toBe(B);
      }
    }
  });

  it("is saved as the session's person, with no owner in what is stored", async () => {
    const { params, post, payment } = setup();
    await save(post(payment, B), params);
    expect(JSON.stringify(written()[0][1].p_command)).not.toContain(B);
    expect(written()[0][1].p_command._request ?? payment).toEqual(payment);
  });

  it("opens nothing for a person who is not signed in", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    for (const [name, write] of setup().writes) {
      expect((await write(A)).status, name).toBe(401);
      expect(mocks.rpc, name).not.toHaveBeenCalled();
    }
  });
});
