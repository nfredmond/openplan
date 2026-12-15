import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEASURE_CLAIM_COLUMNS, MEASURE_CLAIM_DOCUMENT_COLUMNS } from "@/lib/measures/claims";

const mocks = vi.hoisted(() => ({ client: vi.fn(), authorize: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/measures/write-authorization", () => ({ authorizeMeasureWrite: mocks.authorize }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { DELETE, POST } from "@/app/api/measures/[measureId]/claims/[claimId]/documents/route";
import { ClaimDecisionControls, type ClaimDecisionClaim } from "@/components/measures/claim-decision-controls";

const fund = "44444444-4444-4444-8444-444444444444";
const claim = "55555555-5555-4555-8555-555555555555";
const doc = "66666666-6666-4666-8666-666666666666";
const workspace = "33333333-3333-4333-8333-333333333333";
let status: string;
let missing: boolean;
let writeError: { code: string; message: string } | null;
let writes: Array<{ table: string; kind: string; row?: Record<string, unknown> }>;
let filters: Array<[string, string, unknown]>;
let selects: Array<[string, string]>;

beforeEach(() => {
  status = "draft"; missing = false; writeError = null; writes = []; filters = []; selects = [];
  mocks.authorize.mockResolvedValue({ ok: true, fund: { id: fund }, workspaceId: workspace, userId: doc });
  mocks.client.mockResolvedValue({ from: (table: string) => {
    let writing = false;
    const result = () => writing ? { data: writeError ? null : { id: doc }, error: writeError }
      : { data: table === "measure_claims" ? missing ? null : { id: claim, status } : { id: doc }, error: null };
    const chain = {
      select: (columns: string) => { selects.push([table, columns]); return chain; },
      eq: (column: string, value: unknown) => { filters.push([table, column, value]); return chain; },
      maybeSingle: async () => result(), single: async () => result(),
      insert: (row: Record<string, unknown>) => { writing = true; writes.push({ table, kind: "insert", row }); return chain; },
      delete: () => { writing = true; writes.push({ table, kind: "delete" }); return chain; },
    };
    return chain;
  } });
});

function request(method: "POST" | "DELETE") {
  return new NextRequest(`http://localhost/api/measures/${fund}/claims/${claim}/documents`, {
    method, body: JSON.stringify(method === "POST" ? { kbDocumentId: doc, documentRole: "invoice" } : { claimDocumentId: doc }),
  });
}
const context = () => ({ params: Promise.resolve({ measureId: fund, claimId: claim }) });

// These mocks verify route scope and error handling. The standalone native
// suite verifies actual locks, roles, constraints and historical upgrades.
function adviceFor(status: string) {
  if (status === "paid") return /do not file.*again/i;
  if (status === "approved") return /before payment/i;
  if (status === "denied" || status === "withdrawn") return /new reference.*original.*description/i;
  return /withdraw.*before/i;
}

describe("claim backup custody at the route", () => {
  it.each(["submitted", "under_review", "approved", "paid", "denied", "withdrawn"])("refuses attachment changes to %s", async value => {
    status = value;
    for (const [method, handler] of [["POST", POST], ["DELETE", DELETE]] as const) {
      filters = [];
      const response = await handler(request(method), context());
      expect(response.status).toBe(409);
      expect(filters).toContainEqual(["measure_claims", "measure_fund_id", fund]);
      const reply = await response.json();
      expect(reply.error).toMatch(/fixed after submission/i);
      expect(reply.details).toMatch(adviceFor(value));
    }
    expect(writes).toEqual([]);
    expect(selects).toContainEqual(["measure_claims", MEASURE_CLAIM_COLUMNS]);
    expect(filters).toContainEqual(["measure_claims", "measure_fund_id", fund]);
  });

  it("allows draft attach and detach with scoped projections and session attribution", async () => {
    expect((await POST(request("POST"), context())).status).toBe(201);
    expect(writes[0]).toMatchObject({ row: { workspace_id: workspace, claim_id: claim, attached_by: doc } });
    expect(selects).toContainEqual(["measure_claim_documents", MEASURE_CLAIM_DOCUMENT_COLUMNS]);
    expect((await DELETE(request("DELETE"), context())).status).toBe(200);
    expect(filters).toContainEqual(["measure_claim_documents", "claim_id", claim]);
    expect(filters).toContainEqual(["measure_claim_documents", "workspace_id", workspace]);
  });

  it("does not detach a link when the claim is outside this fund", async () => {
    missing = true;
    expect((await DELETE(request("DELETE"), context())).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it.each(["PT409", "23514", "23503", "40001", "40P01"])("reports a raced database refusal %s as a conflict", async code => {
    writeError = { code, message: "Database custody refusal" };
    expect((await POST(request("POST"), context())).status).toBe(409);
    expect((await DELETE(request("DELETE"), context())).status).toBe(409);
  });
  it("reports a current role refusal", async () => {
    writeError = { code: "42501", message: "Role removed" };
    expect((await DELETE(request("DELETE"), context())).status).toBe(403);
  });
});

const saved: ClaimDecisionClaim = {
  id: claim, updatedAt: "2026-12-14T00:00:00.123456+00:00", periodLabel: "Q1", claimReference: "C1", status: "draft",
  recipientName: "Synthetic City", categoryId: "streets", fiscalYearLabel: "FY26", grossAmount: 100, netAmount: 100,
  retentionWithheld: 0, submittedOn: null, paidOn: null, decidedAt: null, decisionNote: null, denialReason: null,
  documentCount: 1, documents: [{ id: doc, kbDocumentId: doc, title: "Synthetic invoice", documentRole: "invoice" }],
};
describe("claim backup controls", () => {
  it("lets a writer withdraw a historical mismatch without granting a decision", () => {
    render(<ClaimDecisionControls measureId={fund} claim={{ ...saved, status: "submitted", periodLabel: null }}
      currencyCode="USD" canDecide={false} canWrite attachableDocuments={[]} />);
    expect(screen.getByText(/does not match this fund/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Withdraw claim" })).toBeEnabled();
    for (const name of ["Approve claim", "Deny claim", "Start review"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it.each([
    ["Withdraw claim", "withdrawn", false, "Confirm withdrawal", "Withdrawn"],
    ["Deny claim", "denied", true, "Confirm denial", "Denied"],
  ] as const)("confirms %s for a missing period with the exact reviewed claim version", async (label, next, canDecide, confirmation, savedStatus) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    try {
      render(<ClaimDecisionControls measureId={fund} claim={{ ...saved, status: "submitted", periodLabel: null }}
        currencyCode="USD" canDecide={canDecide} canWrite attachableDocuments={[]} />);
      fireEvent.click(screen.getByRole("button", { name: label }));
      const confirm = screen.getByRole("button", { name: confirmation });
      const reason = "The period belongs to another fund.";
      if (next === "denied") {
        expect(confirm).toBeDisabled();
        const field = screen.getByLabelText("Why is this claim denied?");
        fireEvent.change(field, { target: { value: "  " } });
        expect(confirm).toBeDisabled();
        fireEvent.change(field, { target: { value: reason } });
      } else {
        expect(screen.queryByLabelText("Why is this claim denied?")).toBeNull();
      }
      expect(request).not.toHaveBeenCalled();
      expect(confirm).toBeEnabled();
      fireEvent.click(confirm);
      expect(await screen.findByText(`Claim set to ${savedStatus}.`)).toBeVisible();
      expect(request).toHaveBeenCalledTimes(1);
      const [url, options] = request.mock.calls[0];
      expect(url).toBe(`/api/measures/${fund}/claims/${claim}`);
      expect(options?.method).toBe("PATCH");
      expect(JSON.parse(String(options?.body))).toEqual({
        status: next, expectedUpdatedAt: saved.updatedAt, ...(next === "denied" ? { denialReason: reason } : {}),
      });
    } finally {
      request.mockRestore();
    }
  });

  it("keeps every transition closed without a saved version, even on a mismatch", () => {
    render(<ClaimDecisionControls measureId={fund} claim={{ ...saved, status: "submitted", periodLabel: null, updatedAt: null }}
      currencyCode="USD" canDecide canWrite attachableDocuments={[]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("identifies a claim without a reference by recipient, year and period", () => {
    render(<ClaimDecisionControls measureId={fund} claim={{ ...saved, claimReference: null }}
      currencyCode="USD" canDecide={false} canWrite={false} attachableDocuments={[]} />);
    const record = screen.getByRole("article", { name: "Claim for Synthetic City, FY26, Q1" });
    expect(within(record).getByText("Synthetic invoice")).toBeVisible();
    expect(within(record).queryByRole("button")).toBeNull();
  });

  it("offers backup editing in draft", () => {
    render(<ClaimDecisionControls measureId={fund} claim={saved} currencyCode="USD" canDecide canWrite attachableDocuments={[]} />);
    expect(screen.getByRole("button", { name: "Attach backup" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Detach" })).toBeVisible();
  });
  it.each(["submitted", "under_review", "approved", "paid", "denied", "withdrawn"])("retains %s backup without edit controls", value => {
    render(<ClaimDecisionControls measureId={fund} claim={{ ...saved, status: value }} currencyCode="USD" canDecide canWrite attachableDocuments={[]} />);
    const record = within(screen.getByRole("article", { name: "Claim C1 for Synthetic City" }));
    expect(record.getByText("Synthetic invoice")).toBeVisible();
    if (["paid", "denied", "withdrawn"].includes(value)) {
      expect(record.getByText(new RegExp(`^${value}$`, "i"))).toBeVisible();
      expect(record.queryByRole("button")).toBeNull();
    }
    expect(screen.queryByRole("button", { name: "Attach backup" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Detach" })).toBeNull();
    const note = screen.getByText(/Backup is fixed after submission/);
    expect(note).toBeVisible();
    expect(note).toHaveTextContent(adviceFor(value));
    if (value === "paid") expect(note).not.toHaveTextContent(/file a corrected claim/i);
  });
});
