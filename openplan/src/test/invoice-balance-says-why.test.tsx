import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({ contractAccess: vi.fn(), settlementPosition: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/invoicing/contracts/server", () => ({ contractAccess: mocks.contractAccess }));
vi.mock("@/lib/invoicing/contracts/closeout", async (original) => ({ ...(await original<typeof import("@/lib/invoicing/contracts/closeout")>()), settlementPosition: mocks.settlementPosition }));

import { paidButOpen } from "@/lib/invoicing/contracts/closeout";
import { InvoiceBalance } from "@/components/invoicing/contracts/invoice-balance";
import {
  assignmentInvoicePositionRestricted,
  readAssignmentInvoicePosition,
} from "@/lib/invoicing/contracts/invoice-position-server";

/**
 * An invoice balance a person may not see used to read "unassessed or requires
 * designated contract access", which is two different things. A refusal now
 * says it is a refusal, and a failed read or calculation is never called one.
 */

const position = {
  id: "invoice-1", direction: "outgoing", currency: "USD", open: "4032.45", currentlyDue: "1000.00", payments: "0.00", refunds: "0.00",
  retention: "403.25", disputed: "0.00", warnings: [],
};
const allowed = (role: string) => ({ state: { role } });
const refused = { response: new Response(null, { status: 403 }), refusedReader: true };
const failed = { response: new Response(null, { status: 500 }), refusedReader: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.settlementPosition.mockReturnValue([position]);
});

describe("who may see a contract's invoice balances", () => {
  it.each([
    ["a refused reader", refused, true],
    ["a member without a finance role on the contract", allowed("staff"), true],
    ["a failed read", failed, false],
  ])("gives %s no balance, and says whether it was a refusal", async (_label, access, restricted) => {
    mocks.contractAccess.mockResolvedValue(access);
    expect(await readAssignmentInvoicePosition("engagement-1")).toBeNull();
    expect(await assignmentInvoicePositionRestricted("engagement-1")).toBe(restricted);
    expect(mocks.settlementPosition).not.toHaveBeenCalled();
  });

  it.each(["owner", "admin", "pm", "finance"])("gives the %s role the balances", async (role) => {
    mocks.contractAccess.mockResolvedValue(allowed(role));
    expect(await readAssignmentInvoicePosition("engagement-1")).toEqual([position]);
    expect(await assignmentInvoicePositionRestricted("engagement-1")).toBe(false);
  });

  it("does not call a calculation that failed a refusal", async () => {
    mocks.contractAccess.mockResolvedValue(allowed("finance"));
    mocks.settlementPosition.mockImplementation(() => { throw new Error("synthetic"); });
    expect(await readAssignmentInvoicePosition("engagement-1")).toBeNull();
    expect(await assignmentInvoicePositionRestricted("engagement-1")).toBe(false);
  });
});

describe("the balance under an invoice", () => {
  const render = async () => renderToStaticMarkup(await InvoiceBalance({ engagementId: "engagement-1", invoiceId: "invoice-1" }));
  const settlementLink = '<a href="/invoicing/engagements/engagement-1?tab=settlement">Review invoice settlement</a>';

  it("shows money the way the rest of the page does", async () => {
    mocks.contractAccess.mockResolvedValue(allowed("finance"));
    const html = await render();
    expect(html).toContain("Documented open balance $4,032.45; currently due $1,000.00; retained $403.25; disputed $0.00.");
    expect(html).toContain(settlementLink);
    expect(html).not.toContain("USD");
  });

  it("says an overpaid invoice is overpaid, with nothing due", async () => {
    mocks.contractAccess.mockResolvedValue(allowed("finance"));
    mocks.settlementPosition.mockReturnValue([{ ...position, open: "-9548.11", currentlyDue: null, payments: "13580.56" }]);
    expect(await render()).toContain("Documented open balance $0.00; overpaid by $9,548.11; currently due $0.00;");
  });

  it("says once that an invoice marked paid still has money open", async () => {
    mocks.contractAccess.mockResolvedValue(allowed("finance"));
    const short = { ...position, open: "899.95", currentlyDue: "899.95", retention: "0.00", warnings: [paidButOpen] };
    mocks.settlementPosition.mockReturnValue([short]);
    const html = await render();
    expect(html).toContain("Marked paid, but $899.95 is still open; retained $0.00; disputed $0.00.");
    expect(html).not.toMatch(/currently due|marked paid, but its payments/);
    // Money held back makes the two amounts differ, so both are said.
    mocks.settlementPosition.mockReturnValue([{ ...short, currentlyDue: "800.00", retention: "99.95" }]);
    expect(await render()).toContain("Marked paid, but $899.95 is still open; currently due $800.00; retained $99.95;");
  });

  it("keeps plain figures when the currency is not a known code", async () => {
    mocks.contractAccess.mockResolvedValue(allowed("finance"));
    mocks.settlementPosition.mockReturnValue([{ ...position, currency: "", currentlyDue: null }]);
    const html = await render();
    expect(html).toContain("Documented open balance 4,032.45 (no currency stated); currently due not known yet;");
    expect(html).not.toContain("$");
    // The settlement calculation stands "unassessed" in for a currency the invoice never stated.
    mocks.settlementPosition.mockReturnValue([{ ...position, currency: "unassessed", currentlyDue: null }]);
    expect(await render()).not.toContain("unassessed");
  });

  it.each([["a refused reader", refused], ["a member without a finance role on the contract", allowed("staff")]])(
    "tells %s that it is access, and offers no settlement link", async (_label, access) => {
      mocks.contractAccess.mockResolvedValue(access);
      const html = await render();
      expect(html).toContain("You do not have access to this contract&#x27;s invoice balance, so your PDF leaves out payments.");
      expect(html).not.toContain("unassessed");
      // The settlement page answers a refused reader with a 404.
      expect(html).not.toContain("<a");
    });

  it.each([["read", failed], ["calculation", allowed("finance")]])(
    "says the balance could not be read when the %s fails, and never that none is recorded", async (_label, access) => {
      mocks.contractAccess.mockResolvedValue(access);
      mocks.settlementPosition.mockImplementation(() => { throw new Error("synthetic"); });
      const html = await render();
      expect(html).toContain("This invoice&#x27;s balance could not be read. Reload to try again.");
      expect(html).not.toContain("No balance is recorded");
      expect(html).toContain(settlementLink);
      expect(html).not.toContain("access");
    });

  it("says no balance is recorded when a successful read does not hold the invoice", async () => {
    // A draft or void invoice has no settlement position.
    mocks.contractAccess.mockResolvedValue(allowed("finance"));
    mocks.settlementPosition.mockReturnValue([{ ...position, id: "invoice-2" }]);
    const html = await render();
    expect(html).toContain("No balance is recorded for this invoice yet.");
    expect(html).not.toContain("could not be read");
    expect(html).toContain(settlementLink);
  });
});
