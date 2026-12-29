import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { emptyActual } from "@/components/invoicing/contracts/actual-form";
import { deliveryFixture } from "./fixtures/contract-delivery";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DRAFT = `contract-draft:planner:contract-actual:${id(1)}:new`, PENDING = `contract-pending:planner:${id(1)}`;
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** A server that answers saves in turn, and once out of answers saves. */
function page(...answers: (() => Response | Promise<Response>)[]) {
  const { state } = deliveryFixture();
  state.role = "owner";
  state.engagement.id = id(1);
  state.actuals = [];
  const sent: { hours: string; description: string }[] = [], headers: Headers[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(String(url).endsWith("/jobs") ? [] : state);
    sent.push(JSON.parse(String(init.body)));
    headers.push(new Headers(init.headers));
    return (await answers.shift()?.()) ?? Response.json({ entryId: id(8) });
  }));
  const open = () => render(<ContractManagement userId="planner" initial={state} />);
  return { state, sent, headers, open };
}
const lost = () => { throw new TypeError("Failed to fetch"); };
const settle = () => act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
async function openActuals() { fireEvent.click(screen.getByRole("button", { name: "Actuals" })); await settle(); }
const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
function entry(description: string, hours: string) {
  for (const [label, value] of [["ID in your own books", description], ["Where this comes from", "Timesheet"], ["Description", description], ["Hours, empty if unknown", hours]]) type(label, value);
}
const save = () => fireEvent.submit(box("Description").form!);
const kept = () => JSON.parse(localStorage.getItem(DRAFT) ?? "null");

describe("an unfinished entry beside a save", () => {
  it("keeps a newer entry when the older one is retried", async () => {
    const { sent, open } = page(lost);
    open();
    await openActuals();
    entry("Entry A", "2");
    save();
    await screen.findByText(/may have gone through/);
    entry("Entry B", "3");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(sent.map((command) => command.description)).toEqual(["Entry A", "Entry A"]);
    expect(box("Description")).toHaveValue("Entry B");
    expect(kept()).toMatchObject({ description: "Entry B", hours: "3" });
  });

  it("keeps a newer entry when the page is reopened before the retry, and offers it", async () => {
    const { open } = page(lost);
    const first = open();
    await openActuals();
    entry("Entry A", "2");
    save();
    await screen.findByText(/may have gone through/);
    entry("Entry B", "3");
    first.unmount();
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    await openActuals();
    expect(box("Description")).toHaveValue("Entry B");
    expect(box("Hours, empty if unknown")).toHaveValue("3");
  });

  it("clears the entry the retry was made from, whether or not its form is open", async () => {
    for (const formOpen of [true, false]) {
      const { open } = page(lost);
      const first = open();
      await openActuals();
      entry("Entry A", "2");
      save();
      await screen.findByText(/may have gone through/);
      first.unmount();
      const second = open();
      if (formOpen) { await openActuals(); expect(box("Description")).toHaveValue("Entry A"); }
      fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
      await screen.findByText("Saved.");
      if (!formOpen) await openActuals();
      expect(box("Description")).toHaveValue("");
      expect(kept()).toBeNull();
      expect(localStorage.getItem(PENDING)).toBeNull();
      second.unmount();
    }
  });

  it("keeps what is typed while a save is on its way", async () => {
    let answer!: (response: Response) => void;
    const { open } = page(() => new Promise<Response>((resolve) => { answer = resolve; }));
    open();
    await openActuals();
    entry("Entry A", "2");
    save();
    await waitFor(() => expect(answer).toBeDefined());
    entry("Entry B", "3");
    await act(async () => answer(Response.json({ entryId: id(8) })));
    await screen.findByText("Saved.");
    expect(box("Description")).toHaveValue("Entry B");
    expect(kept()).toMatchObject({ description: "Entry B" });
  });

  it("offers the newer entry another tab kept when this tab's save finishes, so typing does not replace it", async () => {
    const { open } = page(() => { localStorage.setItem(DRAFT, JSON.stringify({ ...kept(), description: "Entry B", hours: "3" })); return Response.json({ entryId: id(8) }); });
    open();
    await openActuals();
    entry("Entry A", "2");
    save();
    await screen.findByText("Saved.");
    expect(box("Description")).toHaveValue("Entry B");
    expect(kept()).toMatchObject({ description: "Entry B", hours: "3" });
    type("Hours, empty if unknown", "4");
    expect(kept()).toMatchObject({ description: "Entry B", hours: "4" });
  });
});

describe("a correction", () => {
  it("closes its form and clears its own copy once saved, by the form or by a retry", async () => {
    for (const answers of [[], [lost]]) {
      const { state, sent, open } = page(...answers);
      state.actuals = [{ id: id(5), entry_id: id(4), version: 1, command: { ...emptyActual(null), requestId: id(3), entryId: id(4), sourceKey: "T-1", sourceReference: "Timesheet", description: "Saved entry", hours: "2" }, amount: null, hours: "2", allocations: [], time_entry_id: null, spend_entry_id: null, created_at: "2026-09-08T00:00:00Z" }];
      const view = open();
      await openActuals();
      fireEvent.click(screen.getByRole("button", { name: /^Correct / }));
      await settle();
      type("Hours, empty if unknown", "3");
      type("Correction reason", "Typing error");
      const copy = `contract-draft:planner:contract-actual:${id(1)}:${id(5)}`;
      expect(localStorage.getItem(copy)).not.toBeNull();
      save();
      if (answers.length) fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
      await screen.findByText("Saved.");
      expect(sent.at(-1)).toMatchObject({ entryId: id(4), expectedVersion: 1, hours: "3" });
      expect(screen.getByRole("button", { name: "Save entry" })).toBeInTheDocument();
      expect(localStorage.getItem(copy)).toBeNull();
      view.unmount();
    }
  });
});

describe("a save sent after someone else signs in", () => {
  const unsure = () => screen.queryByText(/may have gone through/), dismiss = () => screen.queryByRole("button", { name: "I checked, dismiss it" });
  const other = () => Response.json({ code: "signed_in_as_another", error: "Someone else is now signed in on this browser, so this was refused." }, { status: 409 });
  it("says whose save it is, apart from the entry, and keeps it for its owner when it is refused", async () => {
    const { sent, headers, open } = page(other, other);
    const first = open();
    await openActuals();
    entry("Entry A", "2");
    save();
    await screen.findByText("Someone else is now signed in on this browser, so this was refused. The save is kept here for them.");
    // Refused before anything was saved, and the copy is not this person's to delete.
    expect(unsure()).toBeNull();
    expect(dismiss()).toBeNull();
    expect(headers[0].get("x-openplan-expected-user")).toBe("planner");
    expect(JSON.stringify(sent[0])).not.toContain("planner");
    const copy = localStorage.getItem(PENDING);
    expect(JSON.parse(copy!)).toEqual(sent[0]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    await screen.findByText(/^Someone else is now signed in/);
    expect(localStorage.getItem(PENDING)).toBe(copy);
    expect(kept()).toMatchObject({ description: "Entry A" });
    // The same person signs in again and the page is reopened.
    first.unmount();
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(sent[2]).toEqual(sent[0]);
    expect(localStorage.getItem(PENDING)).toBeNull();
  });

  it("still says an earlier try may have gone through, and keeps the copy from being dismissed until its owner's try is answered", async () => {
    const { open } = page(lost, other, lost);
    open();
    await openActuals();
    entry("Entry A", "2");
    save();
    await screen.findByText(/may have gone through/);
    expect(dismiss()).toBeInTheDocument();
    for (const answer of [/^Someone else is now signed in/, null]) {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      if (answer) await screen.findByText(answer);
      else await waitFor(() => expect(screen.queryByText(/^Someone else is now signed in/)).toBeNull());
      await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());
      expect(unsure()).toBeInTheDocument();
      expect(dismiss()).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("names the owner of a save kept before this change, from the key it was kept under", async () => {
    localStorage.setItem(PENDING, JSON.stringify({ kind: "settlement", requestId: id(7) }));
    const { sent, headers, open } = page();
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(sent).toEqual([{ kind: "settlement", requestId: id(7) }]);
    expect(headers[0].get("x-openplan-expected-user")).toBe("planner");
  });
});
