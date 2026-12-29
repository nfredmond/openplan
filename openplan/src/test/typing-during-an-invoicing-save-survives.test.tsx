import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn() }) }));

import { ClientInvoiceStatusControl } from "@/components/invoicing/client-invoice-status-control";
import { AccountingReconciliation } from "@/components/invoicing/contracts/accounting-reconciliation";
import { ContractAccessPanel, ReceivedInvoicePanel } from "@/components/invoicing/contracts/agency-reconciliation";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { DeliveryManagement } from "@/components/invoicing/contracts/delivery-management";
import { ContractImportForm } from "@/components/invoicing/contracts/import-form";
import { ManagementForm } from "@/components/invoicing/contracts/management-forms";
import { ManagementResponses } from "@/components/invoicing/contracts/management-responses";
import { MasterTermsPanel } from "@/components/invoicing/contracts/master-terms";
import { AcceptanceManagement, CloseoutManagement } from "@/components/invoicing/contracts/settlement-closeout";
import { InvoiceStatusAdvanceButton } from "@/components/invoicing/invoice-status-advance-button";
import { StaffAndRatesPanel } from "@/components/invoicing/staff-and-rates-panel";
import { TimeEntryComposer } from "@/components/invoicing/time-entry-composer";
import type { ContractState } from "@/lib/invoicing/contracts/schema";
import { deliveryFixture } from "./fixtures/contract-delivery";

/** A save that empties or closes its form took whatever was typed while it was on its way. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-09-01T00:00:00Z";
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function contract(change: (state: ContractState, fixture: ReturnType<typeof deliveryFixture>) => void = () => {}) {
  const fixture = deliveryFixture(), { state } = fixture;
  state.role = "owner";
  state.engagement.id = id(1);
  state.delivery = fixture.delivery;
  state.documents = [{ id: id(6), title: "Receipt", checksum: "a".repeat(64) }];
  state.originalDocumentIds = [id(6)];
  state.invoices = [{ id: id(2), invoice_number: "INV-1", status: "sent", subtotal_amount: "100.00", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: stamp }];
  state.closeout = { settlements: [], deliverableEvents: [], versions: [], inputHash: "c".repeat(64) };
  change(state, fixture);
  return state;
}
const received = (state: ContractState) => {
  state.receivedInvoices = [{ id: id(20), invoice_id: id(21), version: 1, state: "submitted", content: { number: "C-1", date: "2026-09-01", currency: "USD", lines: [], total: "10.00", fileId: id(22) }, review_note: "", created_at: stamp }];
};
const boxes = (form: HTMLFormElement) => [...form.querySelectorAll<HTMLInputElement>("input,select,textarea,button")];
const formOf = (button: string) => screen.getByRole<HTMLButtonElement>("button", { name: button }).form!;

type Props = { state: ContractState; send: () => Promise<boolean>; busy: boolean };
const manage = (kind: Parameters<typeof ManagementForm>[0]["kind"]) => function Form(props: Props) { return <ManagementForm kind={kind} {...props} />; };
const forms: [button: string, Form: (props: Props) => ReactElement | null, change?: Parameters<typeof contract>[0], tab?: string][] = [
  ["Approve baseline", manage("approve"), state => { state.baselines[0].state = "proposed"; }],
  ["Save rate", manage("rate")],
  ["Save estimate", manage("estimate")],
  ["Prepare draft invoice", manage("bill")],
  ["Save snapshot", manage("snapshot")],
  ["Compare", AccountingReconciliation],
  ["Save access", ContractAccessPanel],
  ["Save review", ReceivedInvoicePanel, received],
  ["Save comparison", ManagementResponses, state => { state.delivery!.forecasts = [{ id: id(30) } as never]; }],
  ["Propose master terms", MasterTermsPanel],
  ["Approve master terms", MasterTermsPanel, state => { state.masterTerms = [{ id: id(31), version: 1, state: "proposed", currency: "USD", ceiling: "10.00", starts_on: "2026-01-01", ends_on: "2026-12-31", terms: "Terms", approval_evidence: "", source_document_id: id(6) }]; }],
  ["Create task order", MasterTermsPanel],
  ["Save availability", DeliveryManagement, undefined, "Capacity"],
  ["Submit for review", DeliveryManagement, undefined, "Updates"],
  ["Save review", DeliveryManagement, state => { state.delivery!.workUpdates[0].state = "submitted"; }, "Updates"],
  ["Save delivery", AcceptanceManagement],
  ["Preview or save closeout", CloseoutManagement],
  ["Reopen contract", CloseoutManagement, state => { state.closeout!.versions = [{ id: id(32), version: 1, state: "closed", previous_id: null, input_hash: "c".repeat(64), content: { request: { obligations: [] } } as never, content_hash: "d".repeat(64), created_at: stamp }]; }],
];
describe("a contract form that empties or closes once saved", () => {
  it.each(forms)("takes no typing while it saves: %s", async (button, Form, change, tab) => {
    const state = contract(change), send = async () => true;
    const view = render(<Form state={state} send={send} busy={false} />);
    if (tab) fireEvent.click(screen.getByRole("button", { name: tab }));
    const open = boxes(formOf(button)).filter(box => !box.matches(":disabled"));
    expect(open.length).toBeGreaterThan(1);
    view.rerender(<Form state={state} send={send} busy />);
    for (const box of boxes(formOf(button))) expect(box).toBeDisabled();
    view.rerender(<Form state={state} send={send} busy={false} />);
    for (const box of open) expect(box).toBeEnabled();
  });
});

describe("a new settlement entry", () => {
  type Answer = (state: ContractState, content: Record<string, string>) => Response | Promise<Response>;
  const saved: Answer = (state, content) => { state.closeout!.settlements.push({ id: id(80), version: 1, created_at: stamp, content: content as never, source_receipt: { id: id(6), checksum: "", storageRef: "", bytes: null } }); return Response.json({}); };
  const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
  const submit = () => fireEvent.submit(box("Amount").form!);
  const MOVED = /A newer version was saved after you started this/;
  /** Enters a payment of 20.00 on a page whose server gives `answers` in turn. */
  function pay(...answers: Answer[]) {
    const state = contract(), sent: { requestId: string; expectedVersion: number; content: Record<string, string> }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json(String(url).endsWith("/jobs") ? [] : state);
      sent.push(JSON.parse(String(init.body)));
      return answers.shift()!(state, sent.at(-1)!.content);
    }));
    render(<ContractManagement userId="planner" initial={structuredClone(state)} />);
    fireEvent.click(screen.getByRole("button", { name: "Settlement" }));
    for (const [label, value] of [["Invoice", `outgoing:${id(2)}`], ["Transaction ID", "WIRE-7"], ["Settlement date", "2026-09-08"], ["Amount", "20.00"], ["Reference in your accounting system", "Ledger"], ["Supporting document", id(6)]]) type(label, value);
    submit();
    return sent;
  }
  /** The first save waits for the returned function. */
  function held() {
    let go!: () => void;
    const wait = new Promise<void>(resolve => { go = resolve; });
    return { answer: (async (state, content) => { await wait; return saved(state, content); }) as Answer, go };
  }

  it("reports a repeated save only when the latest settlement matches", async () => {
    pay((state, content) => {
      saved(state, content);
      return Response.json({ error: "Version changed" }, { status: 409 });
    });
    await waitFor(() => expect(box("Amount")).toHaveValue(""));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("keeps a conflicting payment open without claiming it was saved", async () => {
    pay((state, content) => {
      saved(state, { ...content, amount: "19.99" });
      return Response.json({ error: "Version changed" }, { status: 409 });
    });
    await screen.findByText(MOVED);
    expect(box("Amount")).toHaveValue("20.00");
    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it("empties once saved, and the next one is a new payment", async () => {
    const sent = pay(saved, saved);
    await waitFor(() => expect(box("Amount")).toHaveValue(""));
    expect(screen.queryByText(MOVED)).toBeNull();
    expect(screen.getByText("New settlement entry")).toBeInTheDocument();
    expect(screen.queryByLabelText("Reason for the correction")).toBeNull();
    expect(sent[0].content.correctionEvidence).toBe("");
    for (const [label, value] of [["Invoice", `outgoing:${id(2)}`], ["Transaction ID", "WIRE-8"], ["Amount", "5.00"], ["Reference in your accounting system", "Ledger"], ["Supporting document", id(6)]]) type(label, value);
    submit();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].content.eventId).not.toBe(sent[0].content.eventId);
  });

  it("keeps an amount typed while it saves, as a correction to that payment and not a second one", async () => {
    const { answer, go } = held(), sent = pay(answer, saved);
    await waitFor(() => expect(sent).toHaveLength(1));
    type("Amount", "25.00");
    await act(async () => go());
    expect(await screen.findByText(MOVED)).toHaveTextContent("Payment, $20.00, 2026-09-08");
    expect(box("Amount")).toHaveValue("25.00");
    expect(box("Reason for the correction")).toBeRequired();
    type("Reason for the correction", "Typing error");
    submit();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ expectedVersion: 1, content: { eventId: sent[0].content.eventId, amount: "25.00" } });
  });

  it("keeps another payment typed while it saves as a payment of its own", async () => {
    const { answer, go } = held(), sent = pay(answer, saved);
    await waitFor(() => expect(sent).toHaveLength(1));
    type("Transaction ID", "WIRE-8");
    type("Amount", "5.00");
    await act(async () => go());
    await screen.findByText("Saved.");
    expect(screen.queryByText(MOVED)).toBeNull();
    expect(box("Amount")).toHaveValue("5.00");
    submit();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ expectedVersion: 0, content: { sourceKey: "WIRE-8", amount: "5.00" } });
    expect(sent[1].content.eventId).not.toBe(sent[0].content.eventId);
  });

  it.each([true, false])("checks the current settlement after a cached 200 receipt (corrected: %s)", async (corrected) => {
    const receipt = { id: id(80), version: 1 };
    const sent = pay((state, content) => {
      saved(state, content);
      if (corrected) {
        const first = state.closeout!.settlements[0];
        state.closeout!.settlements.push({ ...first, id: id(81), version: 2,
          content: { ...first.content, amount: "19.99", correctionEvidence: "Bank statement" } });
      }
      throw new TypeError("Failed to fetch");
    }, () => Response.json(receipt));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Settlement history");
    expect(sent).toHaveLength(2);
    expect(sent[0].requestId).toBeTruthy();
    expect(sent[1]).toEqual(sent[0]);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    if (corrected) {
      expect(screen.getByText(MOVED)).toHaveTextContent("Payment, $19.99");
      expect(box("Amount")).toHaveValue("20.00");
      expect(screen.queryByText("Saved.")).toBeNull();
      expect(screen.getByText(/Your entry was saved and later changed/)).toBeInTheDocument();
      expect(screen.getByText(/Ledger Bank statement/)).toBeInTheDocument();
    } else {
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
      expect(box("Amount")).toHaveValue("");
      expect(screen.queryByText(MOVED)).toBeNull();
    }
  });

  it("empties after a retry that saved what is still in the form", async () => {
    const sent = pay(() => { throw new TypeError("Failed to fetch"); }, saved);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(box("Amount")).toHaveValue(""));
    expect(sent[1]).toEqual(sent[0]);
    expect(screen.queryByText(MOVED)).toBeNull();
  });
});

describe("a client invoice, staff or reimbursement form", () => {
  const staff = [{ id: id(40), name: "Ana", defaultLaborCategory: null }];
  const panel = <StaffAndRatesPanel workspaceId={id(9)} canWrite staff={[]} rateTables={[]} engagements={[]} />;
  it.each<[string, ReactElement, string | null, string, string, string]>([
    ["staff", panel, "Add staff", "Create staff record", "Staff name", "Ana"],
    ["rate table", panel, "Add rate table", "Create rate table", "Rate table name", "2026 rates"],
    ["time entry", <TimeEntryComposer key="time" workspaceId={id(9)} canWrite staff={staff} engagements={[{ id: id(1), title: "Contract", projectId: null }]} deliverables={[]} />, null, "Log time entry", "Hours", "2"],
    ["payment date", <ClientInvoiceStatusControl key="invoice" workspaceId={id(9)} invoiceId={id(2)} invoiceNumber="INV-1" status="sent" canWrite workspaceCalendar={{ timeZone: "UTC", source: "workspace_setting" }} invoiceDate="2026-01-05" dueDate="2026-02-05" sentDate="2026-01-05" />, "Mark paid", "Mark paid", "Paid date", "2026-01-09"],
    ["funder's reason", <InvoiceStatusAdvanceButton key="request" workspaceId={id(9)} invoiceId={id(2)} currentStatus="submitted" canWrite workspaceCalendar={null} />, "Mark rejected", "Mark rejected", "Reason the funder gave (required)", "No receipts"],
  ])("takes no typing while it saves, and keeps what was typed when it is refused: %s", async (_name, ui, opener, button, label, value) => {
    let answer!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => init?.method ? new Promise<Response>(resolve => { answer = resolve; }) : Promise.resolve(Response.json({ members: [] }))));
    render(ui);
    if (opener) fireEvent.click(screen.getByRole("button", { name: opener }));
    const box = screen.getByLabelText<HTMLInputElement>(label);
    fireEvent.change(box, { target: { value } });
    expect(formOf(button)).toBe(box.form);
    fireEvent.submit(box.form!);
    await waitFor(() => expect(answer).toBeDefined());
    for (const each of boxes(box.form!)) expect(each).toBeDisabled();
    await act(async () => answer(Response.json({ error: "Not saved." }, { status: 400 })));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved.");
    expect(box).toBeEnabled();
    expect(box).toHaveValue(box.type === "number" ? Number(value) : value);
  });
});

it("does not offer to import entries checked before the file's columns were changed", async () => {
  const state = contract();
  let answer!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { answer = resolve; })));
  const { container } = render(<ContractImportForm state={state} onSaved={async () => {}} />);
  const file = new File(["Key,Paid\nA,1\n"], "costs.csv", { type: "text/csv" });
  file.arrayBuffer = async () => new TextEncoder().encode("Key,Paid\nA,1\n").buffer as ArrayBuffer;
  fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [file] } });
  await screen.findByText("File: costs.csv");
  const check = async (during: () => void) => {
    fireEvent.click(screen.getByText("Preview entries"));
    during();
    await act(async () => answer(Response.json({ hash: "f".repeat(64), columns: [], rows: [{ row: 2, errors: [], command: { entryDate: "2026-09-08", description: "Synthetic row", amount: null, hours: null } }] })));
  };
  await check(() => fireEvent.change(screen.getByLabelText("Column for ID"), { target: { value: "Key" } }));
  expect(screen.queryByText(/Synthetic row/)).toBeNull();
  expect(screen.getByText("Import entries")).toBeDisabled();
  await check(() => {});
  expect(screen.getByText(/Synthetic row/)).toBeInTheDocument();
  expect(screen.getByText("Import entries")).toBeEnabled();
  fireEvent.click(screen.getByText("Import entries"));
  await act(async () => answer(Response.json({ count: 1 })));
  expect(screen.getByText(/1 draft entry saved/)).toHaveFocus();
  expect(screen.getByText("Import entries")).toBeDisabled();
});
