import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// Every request below is refused before anyone is asked who they are.
vi.mock("@/lib/supabase/server", () => ({ createClient: () => { throw new Error("The form check let this through."); } }));

import { POST as createClientInvoice } from "@/app/api/invoicing/client-invoices/route";
import { PATCH as patchClientInvoice } from "@/app/api/invoicing/client-invoices/[invoiceId]/route";
import { POST as createBillingClient } from "@/app/api/invoicing/clients/route";
import { PATCH as patchBillingClient } from "@/app/api/invoicing/clients/[clientId]/route";
import { POST as createEngagement } from "@/app/api/invoicing/engagements/route";
import { PATCH as patchEngagement } from "@/app/api/invoicing/engagements/[engagementId]/route";
import { POST as createRequest } from "@/app/api/invoicing/invoices/route";
import { PATCH as patchRequest } from "@/app/api/invoicing/invoices/[invoiceId]/route";
import { POST as createRateTable } from "@/app/api/invoicing/rate-tables/route";
import { PATCH as patchRateTable } from "@/app/api/invoicing/rate-tables/[rateTableId]/route";
import { POST as createStaff } from "@/app/api/invoicing/staff/route";
import { PATCH as patchStaff } from "@/app/api/invoicing/staff/[staffId]/route";
import { POST as createTime } from "@/app/api/invoicing/time-entries/route";
import { PATCH as patchTime } from "@/app/api/invoicing/time-entries/[timeEntryId]/route";
import { ClientComposer } from "@/components/invoicing/client-composer";
import { ClientInvoiceComposer } from "@/components/invoicing/client-invoice-composer";
import { EngagementComposer } from "@/components/invoicing/engagement-composer";
import { StaffAndRatesPanel } from "@/components/invoicing/staff-and-rates-panel";
import { TimeEntryComposer } from "@/components/invoicing/time-entry-composer";
import { TimeEntryRowControls } from "@/components/invoicing/time-entry-row-controls";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Handler = (request: NextRequest, context: never) => Promise<Response>;
const routes: Record<string, Handler> = {
  "POST client-invoices": createClientInvoice, "PATCH client-invoices": patchClientInvoice, "POST clients": createBillingClient, "PATCH clients": patchBillingClient,
  "POST engagements": createEngagement, "PATCH engagements": patchEngagement, "POST invoices": createRequest, "PATCH invoices": patchRequest,
  "POST rate-tables": createRateTable, "PATCH rate-tables": patchRateTable, "POST staff": createStaff, "PATCH staff": patchStaff, "POST time-entries": createTime, "PATCH time-entries": patchTime,
};
/** The product's own route answers, with every id in its path a real one. */
function answer(method: string, resource: string, body: string) {
  const params = Promise.resolve(Object.fromEntries(["invoiceId", "clientId", "engagementId", "rateTableId", "staffId", "timeEntryId"].map((name) => [name, id(1)])));
  return routes[`${method} ${resource}`](new NextRequest(`http://localhost/api/invoicing/${resource}`, { method, body, headers: { "content-type": "application/json" } }), { params } as never);
}
const saves = vi.fn();
beforeEach(() => {
  saves.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json({ members: [] });
    saves(init.method, url);
    return answer(init.method, String(url).split("/api/invoicing/")[1].split("/")[0], String(init.body));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const long = (length: number) => "x".repeat(length);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const fill = (values: Record<string, string>) => { for (const [label, value] of Object.entries(values)) fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const clients = [{ id: id(2), name: "City" }], engagements = [{ id: id(3), title: "On-call", projectId: null }];
const row = <TimeEntryRowControls workspaceId={id(9)} timeEntryId={id(1)} entryDate="2026-08-01" hours={2} billable billed={false} canWrite />;
const panel = (
  <StaffAndRatesPanel
    workspaceId={id(9)} canWrite engagements={[]}
    staff={[{ id: id(4), name: "Sam", title: null, defaultLaborCategory: null, active: true, userId: null }]}
    rateTables={[{ id: id(5), name: "2026 rates", engagementId: null, engagementTitle: null, effectiveDate: null, entries: [{ laborCategory: "Planner", hourlyRate: 120 }] }]}
  />
);
const client = { id: id(2), name: "City", clientKind: "public_agency", billingAddress: null, contactName: null, contactEmail: null, notes: null };
const contract = { id: id(3), clientId: id(2), projectId: null, title: "On-call", referenceCode: null, engagementKind: "contract", billingBasis: null, notToExceedAmount: null, startDate: null, endDate: null, status: "active", notes: null };

it.each<[string, ReactElement, () => void, string, string, string]>([
  ["a corrected time entry", row, () => { press("Correct"); fill({ "Corrected hours": "25" }); }, "Save correction", "Corrected hours", "Enter 24 or less."],
  ["a time entry", <TimeEntryComposer key="t" workspaceId={id(9)} canWrite staff={[{ id: id(4), name: "Sam", defaultLaborCategory: null }]} engagements={engagements} deliverables={[]} />,
    () => fill({ Staff: id(4), Contract: id(3), Date: "2026-08-01", Hours: "2", Notes: long(4001) }), "Log time entry", "Notes", "Shorten this to 4,000 characters."],
  ["a new client", <ClientComposer key="c" workspaceId={id(9)} canWrite />, () => { press("Add client"); fill({ "Client name": long(201) }); }, "Create client", "Client name", "Shorten this to 200 characters."],
  ["a client", <ClientComposer key="e" workspaceId={id(9)} canWrite client={client} />, () => { press("Edit client"); fill({ "Billing address": long(1001) }); }, "Save client", "Billing address", "Shorten this to 1,000 characters."],
  ["a new contract", <EngagementComposer key="n" workspaceId={id(9)} canWrite clients={clients} projects={[]} />,
    () => { press("Add contract"); fill({ "Contract title": "On-call", Client: id(2), "Reference code": long(121) }); }, "Create contract", "Reference code", "Shorten this to 120 characters."],
  ["a contract", <EngagementComposer key="o" workspaceId={id(9)} canWrite clients={clients} projects={[]} engagement={contract} />,
    () => { press("Edit contract"); fill({ "Contract title": long(301) }); }, "Save contract", "Contract title", "Shorten this to 300 characters."],
  ["a new staff record", panel, () => { press("Add staff"); fill({ "Staff name": "   " }); }, "Create staff record", "Staff name", "Fill this in."],
  ["a staff record", panel, () => { press("Edit"); fill({ "Title for Sam": long(161) }); }, "Save staff record", "Title for Sam", "Shorten this to 160 characters."],
  ["a new rate table, past a blank row", panel, () => { press("Add rate table"); fill({ "Rate table name": "Rates" }); press("Add category"); fill({ "Labor category 2": "Planner", "Hourly rate 2": "100000000" }); }, "Create rate table", "Hourly rate 2", "Enter 99,999,999.99 or less."],
  ["a rate table", panel, () => { press("Reprice"); fill({ "Labor category 1 in 2026 rates": long(121) }); }, "Save rate table", "Labor category 1 in 2026 rates", "Shorten this to 120 characters."],
  ["a client invoice, past a blank line", <ClientInvoiceComposer key="i" workspaceId={id(9)} canWrite clients={clients} engagements={[]} projects={[]} deliverables={[]} rateTables={[]} staff={[]} />,
    () => { fill({ Client: id(2), "Invoice currency code": "USD", "Invoice number": "INV-1" }); press("Add line"); fill({ "Description (line 2)": long(2001) }); }, "Save client invoice", "Description (line 2)", "Shorten this to 2,000 characters."],
])("names the box and keeps what was typed when the server refuses %s", async (_name, ui, enter, button, label, problem) => {
  render(ui);
  enter();
  const box = screen.getByLabelText<HTMLInputElement>(label), typed = box.value, save = screen.getByRole<HTMLButtonElement>("button", { name: button });
  // Sent past the browser's own check, as a page opened before that check would.
  fireEvent.click(save);
  if (!saves.mock.calls.length) fireEvent.submit(save.form!);
  await waitFor(() => expect(box).toHaveAttribute("aria-invalid", "true"));
  expect(box).toHaveFocus();
  expect(screen.getByRole("alert")).toHaveTextContent(`${label}: ${problem}`);
  expect(box).toHaveValue(box.type === "number" ? Number(typed) : typed);
  fireEvent.change(box, { target: { value: "1" } });
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each([false, true])("keeps a delayed staff refusal with Staff name while editing rates (rate save pending: %s)", async (submitRates) => {
  const staffReply = Promise.withResolvers<void>();
  const rateReply = Promise.withResolvers<void>();
  const route = fetch;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) await (url.endsWith("/staff") ? staffReply : rateReply).promise;
    return route(url, init);
  }));
  render(panel);
  press("Add staff");
  press("Add rate table");
  fill({ "Staff name": long(161), "Rate table name": long(162) });
  const staff = screen.getByLabelText("Staff name"), rates = screen.getByLabelText("Rate table name");
  press("Create staff record");
  expect(staff).toBeDisabled();
  expect(rates).toBeEnabled();
  press("Add category");
  if (submitRates) {
    press("Create rate table");
    expect(staff).toBeDisabled();
    expect(rates).toBeDisabled();
  }
  staffReply.resolve();
  await waitFor(() => expect(staff).toBeEnabled());
  expect(staff).toHaveFocus();
  expect(staff).toHaveAttribute("aria-invalid", "true");
  expect(staff).toHaveAccessibleDescription("Staff name: Shorten this to 160 characters.");
  expect(rates).not.toHaveAttribute("aria-invalid");
  if (submitRates) {
    expect(rates).toBeDisabled();
    rateReply.resolve();
    await waitFor(() => expect(rates).toHaveFocus());
    expect(rates).toHaveAccessibleDescription("Rate table name: Shorten this to 160 characters.");
    expect(staff).toHaveAttribute("aria-invalid", "true");
  }
});

it("stops more than 24 hours at the Hours box before it is sent", () => {
  render(row);
  press("Correct");
  fill({ "Corrected hours": "25" });
  press("Save correction");
  expect(screen.getByLabelText("Corrected hours")).toBeInvalid();
  expect(saves).not.toHaveBeenCalled();
});

it.each<[string, string, object, string]>([
  ["POST", "invoices", { workspaceId: id(9), invoiceNumber: "R-1", amount: "1.001" }, "Amount: Enter an amount such as 1250.50."],
  ["PATCH", "invoices", { workspaceId: id(9), edit: { dueDate: "2027-02-30" }, editedFrom: "2026-08-01T00:00:00Z" }, "Due date: Use a valid calendar date."],
  ["PATCH", "invoices", { workspaceId: id(9), edit: { consultantName: long(161) }, editedFrom: "2026-08-01T00:00:00Z" }, "Consultant name: Shorten this to 160 characters."],
  ["PATCH", "client-invoices", { workspaceId: id(9), status: "sent", lineItems: [] }, "Line items: Add at least one."],
  ["PATCH", "engagements", { workspaceId: id(9), notToExceedAmount: -5 }, "Not to exceed amount: Enter 0 or more."],
  ["PATCH", "engagements", { workspaceId: id(9), billingBasis: "guess" }, "Billing basis: Choose one from the list."],
  ["PATCH", "engagements", { workspaceId: id(9), startDate: "2026-02-30" }, "Start date: Use a valid calendar date."],
  ["PATCH", "time-entries", { workspaceId: id(9) }, "This entry is incomplete. Check each box and try again."],
])("answers a %s to %s it cannot take in plain words", async (method, resource, body, error) => {
  const response = await answer(method, resource, JSON.stringify(body));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error });
});

it("never answers an invoicing save with the word payload", () => {
  const root = join(process.cwd(), "src/app/api/invoicing");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("route.ts"));
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((file) => /error: [^\n]*"[^"\n]*\bpayload\b/i.test(readFileSync(join(root, file), "utf8")))).toEqual([]);
});
