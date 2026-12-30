import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import type { SettlementEvent } from "@/lib/invoicing/contracts/closeout-schema";
import { deliveryFixture } from "./fixtures/contract-delivery";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const KEY = `contract-pending:planner:${id(1)}`;
const UNKNOWN = /Your last save may have gone through/;
type Payment = { requestId: string; content: SettlementEvent };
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
    if (init?.method !== "POST") {
      if (read.fails) return Response.json({ error: "Down" }, { status: 503 });
      if (String(url).endsWith("/jobs")) return Response.json([]);
      const settlements = [...saved.values()].map(({ content }) => ({
        id: id(8), version: 1, content, created_at: "2026-09-02T12:00:00Z",
        source_receipt: { id: id(3), checksum: "a".repeat(64), storageRef: "", bytes: null },
      }));
      return Response.json({ ...state, closeout: { ...state.closeout, settlements } });
    }
    const command = JSON.parse(String(init.body)) as Payment;
    sent.push(command);
    const answer = answers.shift();
    if (answer) return answer();
    saved.set(command.requestId, command);
    return Response.json({ id: id(8), version: 1 });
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
    const view = render(<ContractManagement userId="planner" initial={state} />);
    pay();
    await screen.findByText("This is more than the amount held or paid.");
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    view.unmount();
    render(<ContractManagement userId="planner" initial={state} />);
    await waitFor(() => expect(retry()).toBeNull());
  });

  it.each<[string, () => Response]>([
    ["a lost connection", () => { throw new TypeError("Failed to fetch"); }],
    ["a timeout", () => new Response("<html>", { status: 504 })],
    ["a server error", () => Response.json({ error: "This may not have been saved. Retry it." }, { status: 503 })],
    ["an answer that cannot be read", () => new Response("{", { status: 200 })],
  ])("keeps the request after %s and sends the same one again, once", async (_name, answer) => {
    const { state, sent, saved } = page(answer);
    const view = render(<ContractManagement userId="planner" initial={state} />);
    pay();
    expect(await screen.findByText(UNKNOWN)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
    view.unmount();
    render(<ContractManagement userId="planner" initial={state} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(saved.size).toBe(1);
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it.each(["the read fails", "the kept version is missing"])("distinguishes a successful retry from a verified current settlement when %s", async reason => {
    const { state, read, saved } = page(() => { throw new TypeError("Failed to fetch"); });
    const view = render(<ContractManagement userId="planner" initial={state} />);
    pay();
    await screen.findByRole("button", { name: "Retry" });
    if (reason === "the kept version is missing") {
      view.unmount();
      const kept = JSON.parse(localStorage.getItem(KEY)!);
      expect(kept.content.eventId).toBeTruthy();
      expect(kept.expectedVersion).toBe(0);
      delete kept.expectedVersion;
      localStorage.setItem(KEY, JSON.stringify(kept));
      render(<ContractManagement userId="planner" initial={state} />);
    } else read.fails = true;
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(retry()).toBeNull());
    expect(saved.size).toBe(1);
    expect(screen.getByText("Your entry was saved. Reload to check the current settlement.")).toBeInTheDocument();
    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it("sends no second payment while the first is unknown", async () => {
    const { state, sent } = page(() => { throw new TypeError("Failed to fetch"); });
    render(<ContractManagement userId="planner" initial={state} />);
    pay();
    await screen.findByText(UNKNOWN);
    pay("41.00");
    expect(await screen.findByText("An earlier save may have gone through. Retry it at the top of the page first.")).toHaveAttribute("role", "alert");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(KEY)!).requestId).toBe(sent[0].requestId);
  });

  it("holds back for a save another tab left unknown", async () => {
    const { state, sent } = page();
    render(<ContractManagement userId="planner" initial={state} />);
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
    render(<ContractManagement userId="planner" initial={state} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("The retry was refused: This is more than the amount held or paid. Check below whether the first try was saved.");
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps it when the retry says nothing about the first try", async () => {
    localStorage.setItem(KEY, JSON.stringify({ kind: "settlement", requestId: id(7) }));
    const { state } = page(() => Response.json({ error: "Sign in to manage this contract" }, { status: 401 }));
    render(<ContractManagement userId="planner" initial={state} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());
    expect(JSON.parse(localStorage.getItem(KEY)!).requestId).toBe(id(7));
  });

  it("does not call a saved entry unsaved when only the page could not be refreshed", async () => {
    const { state, read } = page();
    render(<ContractManagement userId="planner" initial={state} />);
    read.fails = true;
    pay();
    await screen.findByText("Saved. Reload the page to see it.");
    expect(retry()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("sends nothing when this browser cannot keep a copy", async () => {
    const { state, sent } = page();
    render(<ContractManagement userId="planner" initial={state} />);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    pay();
    await screen.findByText(/nothing was sent/);
    expect(sent).toEqual([]);
  });

  it("never offers one person's save or unfinished entry to the next person on this browser", async () => {
    const { state, sent } = page(() => { throw new TypeError("Failed to fetch"); });
    state.staff = [];
    const first = render(<ContractManagement userId="planner" initial={state} />);
    pay();
    await screen.findByText(UNKNOWN);
    fireEvent.click(screen.getByRole("button", { name: "Actuals" }));
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Half-typed by the first person" } });
    first.unmount();

    const second = render(<ContractManagement userId="colleague" initial={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Actuals" }));
    await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
    expect(retry()).toBeNull();
    expect(screen.getByLabelText("Description")).toHaveValue("");
    second.unmount();

    // It still waits for the person who made it.
    render(<ContractManagement userId="planner" initial={state} />);
    expect(await screen.findByRole("button", { name: "Retry" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Actuals" }));
    await waitFor(() => expect(screen.getByLabelText("Description")).toHaveValue("Half-typed by the first person"));
    expect(sent).toHaveLength(1);
  });

  it("says what a retry will send", async () => {
    const { state } = page(() => { throw new TypeError("Failed to fetch"); });
    state.invoices[0].subtotal_amount = "2000.00";
    render(<ContractManagement userId="planner" initial={state} />);
    pay("1240.50");
    await screen.findByText(UNKNOWN);
    expect(screen.getByRole("alert")).toHaveTextContent("Payment, WIRE-7, $1,240.50");
  });

  it("never sends a save kept before owners were recorded, and says to check for it", async () => {
    const old = `contract-pending:${id(1)}`, kept = JSON.stringify({ kind: "settlement", requestId: id(7), content: { amount: "99.00" } });
    localStorage.setItem(old, kept);
    const { state, sent } = page();
    render(<ContractManagement userId="planner" initial={state} />);
    const notice = await screen.findByText(/we cannot tell whose it is/);
    expect(retry()).toBeNull();
    expect(notice.parentElement).not.toHaveTextContent("99");
    pay();
    await screen.findByText("Saved.");
    expect(sent.map((command) => command.requestId)).not.toContain(id(7));
    expect(localStorage.getItem(old)).toBe(kept);
    fireEvent.click(screen.getByRole("button", { name: "I checked, dismiss it" }));
    expect(localStorage.getItem(old)).toBeNull();
    expect(screen.queryByText(/we cannot tell whose it is/)).toBeNull();
  });

  it("leaves a newer save from another tab in place when an older one is retried or dismissed", async () => {
    const older = { kind: "settlement", requestId: id(7) };
    const newer = { kind: "settlement", requestId: id(9), content: { kind: "refund", sourceKey: "WIRE-9", amount: "12.00", currency: "USD" } };
    for (const button of ["Retry", "I checked, dismiss it"]) {
      localStorage.setItem(KEY, JSON.stringify(older));
      const { state, sent } = page();
      const view = render(<ContractManagement userId="planner" initial={state} />);
      await screen.findByRole("button", { name: "Retry" });
      localStorage.setItem(KEY, JSON.stringify(newer));
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(await screen.findByText("Refund, WIRE-9, $12.00")).toBeInTheDocument();
      expect(sent).toEqual([]);
      expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(newer);
      view.unmount();
    }
  });

  it("keeps no copy of an entry form with nothing typed in it", async () => {
    const { state } = page();
    state.staff = [];
    render(<ContractManagement userId="planner" initial={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Actuals" }));
    const box = screen.getByLabelText("Description");
    fireEvent.change(box, { target: { value: "Typed" } });
    expect(JSON.stringify(localStorage)).toContain("Typed");
    fireEvent.change(box, { target: { value: "" } });
    expect(localStorage).toHaveLength(0);
  });
});
