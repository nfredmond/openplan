import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { emptyActual } from "@/components/invoicing/contracts/actual-form";
import { changes } from "@/components/invoicing/contracts/changed-since";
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

type State = ReturnType<typeof page>["state"];
type Actual = State["actuals"][number];
const actual = (version: number, hours: string, more: Partial<Actual["command"]> = {}): Actual => ({ id: id(50 + version), entry_id: id(4), version, command: { ...emptyActual(null), requestId: id(60 + version), entryId: id(4), expectedVersion: version - 1, sourceKey: "T-1", sourceReference: "Timesheet", description: "Saved entry", hours, ...more }, amount: null, hours, allocations: [], time_entry_id: null, spend_entry_id: null, created_at: "2026-09-08T00:00:00Z" });
const COPY = `contract-draft:planner:contract-actual:${id(1)}:${id(4)}`, OLD_COPY = `contract-draft:planner:contract-actual:${id(1)}:${id(51)}`;
async function correct() { fireEvent.click(screen.getByRole("button", { name: /^Correct / })); await settle(); }
const HOURS = "Hours, empty if unknown", MOVED = /A newer version was saved after you started this/;

describe("a correction", () => {
  it("closes its form and clears its own copy once saved, by the form or by a retry", async () => {
    for (const answers of [[], [lost]]) {
      const { state, sent, open } = page(...answers);
      state.actuals = [actual(1, "2")];
      const view = open();
      await openActuals();
      await correct();
      type(HOURS, "3");
      type("Correction reason", "Typing error");
      expect(localStorage.getItem(COPY)).not.toBeNull();
      save();
      if (answers.length) fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
      await screen.findByText("Saved.");
      expect(sent.at(-1)).toMatchObject({ entryId: id(4), expectedVersion: 1, hours: "3" });
      expect(screen.getByRole("button", { name: "Save entry" })).toBeInTheDocument();
      expect(localStorage.getItem(COPY)).toBeNull();
      view.unmount();
    }
  });

  /** Corrects 2 hours to 3, loses the reply, types 4, then retries the 3 hours. */
  async function typedPastARetry() {
    const { state, sent, open } = page(lost, () => { state.actuals = [...state.actuals, actual(2, "3", { correctionNote: "Typing error" })]; return Response.json({ entryId: id(4) }); });
    state.actuals = [actual(1, "2")];
    const view = open();
    await openActuals();
    await correct();
    type(HOURS, "3");
    type("Correction reason", "Typing error");
    save();
    await screen.findByText(/may have gone through/);
    type(HOURS, "4");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    expect(sent.map((command) => command.hours)).toEqual(["3", "3"]);
    return { sent, open, view };
  }

  it("shows figures typed after the retried save against the version it made, and saves them over that one", async () => {
    const { sent } = await typedPastARetry();
    expect(screen.getByText(MOVED).parentElement).toHaveTextContent("Hours: saved 3, yours 4");
    expect(box(HOURS)).toHaveValue("4");
    save();
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).toMatchObject({ entryId: id(4), expectedVersion: 2, hours: "4" });
  });

  it("still offers them after the page is reopened, until they are discarded", async () => {
    const { open, view } = await typedPastARetry();
    view.unmount();
    open();
    await openActuals();
    await correct();
    expect(screen.getByText(MOVED).parentElement).toHaveTextContent("Hours: saved 3, yours 4");
    expect(box(HOURS)).toHaveValue("4");
    fireEvent.click(screen.getByRole("button", { name: "Discard mine" }));
    expect(box("ID in your own books")).toHaveFocus();
    expect(screen.queryByText(MOVED)).toBeNull();
    expect(box(HOURS)).toHaveValue("3");
    expect(localStorage.getItem(COPY)).toBeNull();
  });

  it("finds a copy kept under the name of an earlier version once, and not one that was saved", async () => {
    for (const [hours, note, found] of [["4", "Typing error", true], ["3", "Typing error", false]] as const) {
      localStorage.setItem(OLD_COPY, JSON.stringify({ ...actual(1, "2").command, expectedVersion: 1, hours, correctionNote: note }));
      const { state, open } = page();
      state.actuals = [actual(1, "2"), actual(2, "3", { correctionNote: "Typing error" })];
      const view = open();
      await openActuals();
      await correct();
      expect(box(HOURS)).toHaveValue(found ? "4" : "3");
      expect(!!screen.queryByText(MOVED)).toBe(found);
      expect(localStorage.getItem(OLD_COPY)).toBeNull();
      expect(localStorage.getItem(COPY) !== null).toBe(found);
      view.unmount();
      localStorage.clear();
    }
  });

  it("does not save from a page older than what was typed", async () => {
    localStorage.setItem(COPY, JSON.stringify({ ...actual(2, "3").command, hours: "4", draftVersion: 2 }));
    const { state, open } = page();
    state.actuals = [actual(1, "2")];
    open();
    await openActuals();
    await correct();
    expect(screen.getByText(/This page is older than what you typed/)).toBeInTheDocument();
    expect(box(HOURS)).toHaveValue("4");
    expect(screen.getByRole("button", { name: "Save correction" })).toBeDisabled();
  });

  it("does not offer a kept entry whose amount was saved with commas", async () => {
    for (const [amount, offered] of [["$1,000.00", false], ["$1,000.01", true]] as const) {
      const { state, open } = page(), expense = { category: "expense" as const, hours: null };
      state.actuals = [actual(1, "0", { ...expense, amount: "20.00" }), actual(2, "0", { ...expense, amount: "1000.00" })];
      localStorage.setItem(COPY, JSON.stringify({ ...state.actuals[1].command, amount, draftVersion: 1 }));
      const view = open();
      await openActuals();
      await correct();
      expect(!!screen.queryByText(MOVED)).toBe(offered);
      expect(localStorage.getItem(COPY) !== null).toBe(offered);
      view.unmount();
      localStorage.clear();
    }
  });

  it.each(["retry", "edited again", "another tab"])("compares a settlement correction with the saved version after %s", async (scenario) => {
    const conflict=scenario==="another tab", edited=scenario==="edited again";
    const { state, sent } = page(...(conflict?[]:[lost]), () => {
      state.closeout!.settlements.push({ ...first, id: id(72), version: 2, content: { ...first.content, amount: conflict?"25.50":"30.00", correctionEvidence:"Typing error" } });
      return conflict?Response.json({error:"The entry changed."},{status:409}):Response.json({});
    });
    const first = { id: id(71), version: 1, content: { eventId: id(70), sourceKey: "P-1", direction: "outgoing" as const, invoiceId: id(2), invoiceVersion: "v", date: "2026-09-08", kind: "payment" as const, amount: "20.00", currency: "USD", state: "recorded" as const, documentId: id(6), sourceReference: "Ledger", correctionEvidence: "", legacyActualId: null }, source_receipt: { id: id(6), checksum: "a", storageRef: "", bytes: null }, created_at: "2026-09-08T00:00:00Z" };
    state.originalDocumentIds = [id(6)];
    state.documents = [{ id: id(6), title: "Receipt", checksum: "a".repeat(64) }];
    state.invoices = [{ id: id(2), invoice_number: "INV-1", status: "sent", subtotal_amount: "100.00", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: "v" }];
    state.closeout = { settlements: [first], deliverableEvents: [], versions: [], inputHash: "c".repeat(64) };
    render(<ContractManagement userId="planner" initial={structuredClone(state)}/>);
    fireEvent.click(screen.getByRole("button", { name: "Settlement" }));
    fireEvent.click(screen.getByRole("button", { name: /^Correct payment/ }));
    expect(screen.getByLabelText("Invoice")).toHaveFocus();
    type("Amount", "30.00");
    type("Reason for the correction", "Typing error");
    type("Supporting document", id(6));
    const submit = () => fireEvent.submit(box("Amount").form!);
    submit();
    if(conflict){
      expect(await screen.findByText(MOVED)).toHaveTextContent("$25.50");
      expect(box("Amount")).toHaveValue("30.00");
      fireEvent.click(screen.getByRole("button",{name:"Discard mine"}));
      expect(box("Amount")).toHaveValue("25.50");
      expect(screen.getByLabelText("Invoice")).toHaveFocus();
      expect(sent).toHaveLength(1);
      return;
    }
    await screen.findByText(/may have gone through/);
    if(edited)type("Amount", "40.00");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    if(!edited){
      await waitFor(()=>expect(screen.queryByText("Correct a settlement entry")).toBeNull());
      expect(screen.queryByText(MOVED)).toBeNull();
      expect(box("Amount")).toHaveValue("");
      return;
    }
    expect(await screen.findByText(MOVED)).toHaveTextContent("Payment, $30.00, 2026-09-08");
    await screen.findByText("Saved.");
    submit();
    await waitFor(() => expect(sent).toHaveLength(3));
    // Said beside the button that opened the form, which keeps focus.
    const correct=screen.getByRole("button",{name:/^Correct payment/});
    await waitFor(()=>expect(correct.nextElementSibling).toHaveTextContent("Saved."));
    await settle();
    expect(correct).toHaveFocus();
    expect(screen.getAllByText("Saved.")).toHaveLength(1);
    expect(sent[2]).toMatchObject({ expectedVersion: 2, content: { eventId: id(70), amount: "40.00" } });
  });
});

describe("an unfinished baseline or schedule", () => {
  const kinds = {
    baseline: { copy: `contract-draft:planner:contract-baseline:${id(1)}`, label: "Agreed scope", difference: "Scope: saved Scope A, yours Scope B",
      async show() { fireEvent.click(screen.getByRole("button", { name: "Baselines" })); await settle(); },
      add: (state: State, scope: string) => { const last = state.baselines.at(-1)!; state.baselines = [...state.baselines, { ...last, id: id(80), version: 2, state: "proposed", content: { ...last.content, scope } }]; } },
    schedule: { copy: `contract-draft:planner:contract-schedule:${id(1)}`, label: "Assumptions behind this schedule", difference: "Assumptions: saved Scope A, yours Scope B",
      async show() { fireEvent.click(screen.getByRole("button", { name: "Remaining work" })); fireEvent.click(screen.getByRole("button", { name: "Schedule" })); await settle(); },
      add: (state: State, assumptions: string) => { const delivery = state.delivery!, last = delivery.scheduleVersions.at(-1)!; state.delivery = { ...delivery, scheduleVersions: [...delivery.scheduleVersions, { ...last, id: id(80), version: 2, content: { ...last.content, assumptions } }] }; } },
  };
  it.each(["baseline", "schedule"] as const)("keeps what is typed in a %s while an earlier try is saved, and saves it over that version", async (kind) => {
    const { copy, label, difference, show, add } = kinds[kind];
    const { state, sent, open } = page(lost, () => { add(state, "Scope A"); return Response.json({}); });
    state.delivery = deliveryFixture().delivery;
    const submit = () => fireEvent.submit(box(label).form!);
    const first = open();
    await show();
    type(label, "Scope A");
    submit();
    await screen.findByText(/may have gone through/);
    type(label, "Scope B");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Saved.");
    first.unmount();
    open();
    await show();
    expect(box(label)).toHaveValue("Scope B");
    expect(screen.getByText(MOVED).parentElement).toHaveTextContent(difference);
    submit();
    await screen.findByText("Saved.");
    expect(sent[2]).toMatchObject({ kind, expectedVersion: 2 });
    expect(localStorage.getItem(copy)).toBeNull();
  });

  it.each(["baseline", "schedule"] as const)("finds a %s copy kept under a version once, and lets go of one that was saved", async (kind) => {
    const { copy, label, show, add } = kinds[kind];
    for (const [typedText, found] of [["Scope B", true], ["Scope A", false]] as const) {
      const { state, open } = page();
      state.delivery = deliveryFixture().delivery;
      const before = kind === "baseline" ? state.baselines[0].content : state.delivery.scheduleVersions[0].content;
      localStorage.setItem(`${copy}:1`, JSON.stringify({ ...before, [kind === "baseline" ? "scope" : "assumptions"]: typedText }));
      add(state, "Scope A");
      const view = open();
      await show();
      expect(box(label)).toHaveValue(typedText);
      expect(!!screen.queryByText(MOVED)).toBe(found);
      expect(localStorage.getItem(`${copy}:1`)).toBeNull();
      expect(localStorage.getItem(copy) !== null).toBe(found);
      view.unmount();
      localStorage.clear();
    }
  });
});

describe("what differs from the saved version", () => {
  const names = new Map([[id(1), "Ana"], [id(2), "Ben"]]);
  it("names each box that differs once, by its label and in words", () => {
    const task = { id: id(9), title: "Report", fee: "10.00", staff: [{ staffId: id(1), hours: "2" }] };
    expect(changes({ sourceKey: "7", billable: true, status: "draft", amount: "3.00", description: "Same", tasks: [task] }, { sourceKey: "007", billable: false, status: "approved", amount: "3", description: "Same ", tasks: [{ ...task, fee: null, staff: [{ staffId: id(2), hours: "2.0" }] }, { id: id(8), title: "Survey" }] }, names)).toEqual([
      { label: "ID in your own books", saved: "7", mine: "007" },
      { label: "Bill to the client", saved: "yes", mine: "no" },
      { label: "Review status", saved: "Draft", mine: "Approved" },
      { label: "Task 1, fee", saved: "10.00", mine: "empty" },
      { label: "Task 1, person 1, staff", saved: "Ana", mine: "Ben" },
      { label: "Task 2", saved: "not there", mine: "Survey" },
    ]);
  });
  it("reads a typed amount as the figure it is, and still lists a cent of difference", () => {
    const saved = { amount: "1000.00", hours: "3.00", description: "1000.00" };
    expect(changes(saved, { ...saved, amount: "$1,000", hours: "3" }, names)).toEqual([]);
    expect(changes(saved, { ...saved, amount: "$1,000.01", description: "$1,000" }, names)).toEqual([
      { label: "Amount", saved: "1000.00", mine: "$1,000.01" },
      { label: "Description", saved: "1000.00", mine: "$1,000" },
    ]);
  });
  it("leaves out what the form sends with a save", () => {
    const sentWith = (n: number, version: number) => ({ requestId: id(n), entryId: id(n), expectedVersion: version, draftVersion: version });
    expect(changes({ ...sentWith(1, 1), hours: "2" }, { ...sentWith(2, 2), hours: "3" }, names)).toEqual([{ label: "Hours", saved: "2", mine: "3" }]);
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

  it.each([
    [200, "Your entry was saved. Reload to check the current settlement."],
    [409, "The retry was refused: Version changed. Check below whether the first try was saved."],
  ] as const)("identifies the owner of a legacy retry without claiming its current settlement (%i)", async (status, message) => {
    const command = { kind: "settlement", requestId: id(7) };
    localStorage.setItem(PENDING, JSON.stringify(command));
    const { sent, headers, open } = page(() => Response.json(status === 200 ? { version: 1 } : { error: "Version changed." }, { status }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText(message);
    expect(screen.queryByText("Saved.")).toBeNull();
    expect(localStorage.getItem(PENDING)).toBeNull();
    expect(sent).toEqual([command]);
    expect(headers[0].get("x-openplan-expected-user")).toBe("planner");
  });
});
