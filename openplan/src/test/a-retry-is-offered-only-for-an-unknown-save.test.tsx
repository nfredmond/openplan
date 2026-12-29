import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { deliveryFixture } from "./fixtures/contract-delivery";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const KEY = `contract-pending:${id(1)}`;
const UNKNOWN = /Your last save may have gone through/;
type Payment = { requestId: string; content: { amount: string } };
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A contract whose server answers saves in turn, and once out of answers keeps one result per request, as the database does. */
function page(...answers: (() => Response)[]) {
  const { state } = deliveryFixture();
  state.role = "owner";
  state.engagement.id = id(1);
  state.closeout = { settlements: [], deliverableEvents: [], versions: [], inputHash: "c".repeat(64) };
  state.invoices = [{ id: id(2), invoice_number: "INV-7", status: "sent", subtotal_amount: "100.00", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: "2026-09-01T00:00:00Z" }];
  state.documents = [{ id: id(3), title: "Bank notice", checksum: "a".repeat(64) }];
  const sent: Payment[] = [], saved = new Map<string, Payment>();
  const read = { fails: false };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return read.fails ? Response.json({ error: "Down" }, { status: 503 }) : Response.json(String(url).endsWith("/jobs") ? [] : state);
    const command = JSON.parse(String(init.body)) as Payment;
    sent.push(command);
    const answer = answers.shift();
    if (answer) return answer();
    saved.set(command.requestId, command);
    return Response.json({ eventId: id(8) });
  }));
  return { state, sent, saved, read };
}
function pay(amount = "40.00") {
  fireEvent.click(screen.getByRole("button", { name: "Settlement" }));
  const form = document.querySelector<HTMLFormElement>("form")!;
  for (const [name, value] of Object.entries({ invoiceId: `outgoing:${id(2)}`, sourceKey: "WIRE-7", date: "2026-09-02", amount, sourceReference: "Bank notice", documentId: id(3) })) fireEvent.change(form.querySelector(`[name="${name}"]`)!, { target: { value } });
  fireEvent.submit(form);
}
const refused = (status = 400) => () => Response.json({ error: "This is more than the amount held or paid." }, { status });
const retry = () => screen.queryByRole("button", { name: "Retry" });

describe("a contract save", () => {
  it.each([400, 401, 403, 409, 422])("offers no retry after a plain refusal (%i), now or on the next visit", async (status) => {
    const { state } = page(refused(status));
    const view = render(<ContractManagement initial={state} />);
    pay();
    await screen.findByText("This is more than the amount held or paid.");
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    view.unmount();
    render(<ContractManagement initial={state} />);
    await waitFor(() => expect(retry()).toBeNull());
  });

  it.each<[string, () => Response]>([
    ["a lost connection", () => { throw new TypeError("Failed to fetch"); }],
    ["a timeout", () => new Response("<html>", { status: 504 })],
    ["a server error", () => Response.json({ error: "This may not have been saved. Retry it." }, { status: 503 })],
    ["an answer that cannot be read", () => new Response("{", { status: 200 })],
  ])("keeps the request after %s and sends the same one again, once", async (_name, answer) => {
    const { state, sent, saved } = page(answer);
    const view = render(<ContractManagement initial={state} />);
    pay();
    expect(await screen.findByText(UNKNOWN)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
    view.unmount();
    render(<ContractManagement initial={state} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(saved.size).toBe(1);
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("sends no second payment while the first is unknown", async () => {
    const { state, sent } = page(() => { throw new TypeError("Failed to fetch"); });
    render(<ContractManagement initial={state} />);
    pay();
    await screen.findByText(UNKNOWN);
    pay("41.00");
    expect(await screen.findByText("An earlier save may have gone through. Retry it at the top of the page first.")).toHaveAttribute("role", "alert");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(KEY)!).requestId).toBe(sent[0].requestId);
  });

  it("holds back for a save another tab left unknown", async () => {
    const { state, sent } = page();
    render(<ContractManagement initial={state} />);
    await waitFor(() => expect(retry()).toBeNull());
    localStorage.setItem(KEY, JSON.stringify({ kind: "settlement", requestId: id(7) }));
    pay();
    await screen.findByText(UNKNOWN);
    expect(sent).toEqual([]);
    expect(JSON.parse(localStorage.getItem(KEY)!).requestId).toBe(id(7));
  });

  it("clears one kept before this change once its retry is refused, and says to check the first try", async () => {
    localStorage.setItem(KEY, JSON.stringify({ kind: "settlement", requestId: id(7) }));
    const { state } = page(refused());
    render(<ContractManagement initial={state} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("The retry was refused: This is more than the amount held or paid. Check below whether the first try was saved.");
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps it when the retry says nothing about the first try", async () => {
    localStorage.setItem(KEY, JSON.stringify({ kind: "settlement", requestId: id(7) }));
    const { state } = page(() => Response.json({ error: "Sign in to manage this contract" }, { status: 401 }));
    render(<ContractManagement initial={state} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());
    expect(JSON.parse(localStorage.getItem(KEY)!).requestId).toBe(id(7));
  });

  it("does not call a saved entry unsaved when only the page could not be refreshed", async () => {
    const { state, read } = page();
    render(<ContractManagement initial={state} />);
    read.fails = true;
    pay();
    await screen.findByText("Saved. Reload the page to see it.");
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("sends nothing when this browser cannot keep a copy", async () => {
    const { state, sent } = page();
    render(<ContractManagement initial={state} />);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    pay();
    await screen.findByText(/nothing was sent/);
    expect(sent).toEqual([]);
  });
});
