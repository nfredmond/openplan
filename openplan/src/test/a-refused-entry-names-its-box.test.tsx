import "./helpers/work-program-session";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { contractCommandSchema } from "@/lib/invoicing/contracts/schema";
import { actualCommandSchema, managementCommandSchema } from "@/lib/programs/work-program/reporting";
import { PLAIN_REFUSALS, plainRefusal, refusedForm } from "@/lib/programs/work-program/refusals";
import { deliveryFixture } from "./fixtures/contract-delivery";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/programs/work-program/reimbursement-panel", () => ({ ReimbursementPanel: () => null }));
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Answers every save the way the server does: the real form check, then `answer`. */
function server(state: unknown, answer?: () => Response, schema: { safeParse: typeof contractCommandSchema.safeParse } | typeof actualCommandSchema | typeof managementCommandSchema = contractCommandSchema) {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(String(_url).endsWith("/jobs") ? [] : state);
    const checked = schema.safeParse(JSON.parse(String(init.body)));
    if (!checked.success) return Response.json(refusedForm(checked.error.issues), { status: 400 });
    return answer?.() ?? Response.json({});
  }));
}
function contract() {
  const { state } = deliveryFixture();
  state.role = "owner";
  state.engagement.id = id(1);
  state.closeout = { settlements: [], deliverableEvents: [], versions: [], inputHash: "c".repeat(64) };
  state.invoices = [{ id: id(2), invoice_number: "INV-7", status: "sent", subtotal_amount: "100.00", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: "2026-09-01T00:00:00Z" }];
  state.originalDocumentIds = [id(3)];
    state.documents = [{ id: id(3), title: "Bank notice", checksum: "a".repeat(64) }];
  return state;
}
const tab = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const box = (scope: HTMLElement, name: string) => scope.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const type = (scope: HTMLElement, values: Record<string, string>) => { for (const [name, value] of Object.entries(values)) fireEvent.change(box(scope, name), { target: { value } }); };

describe("a refused contract entry", () => {
  it("offers only original documents for settlement", () => {
    const state=contract();
    state.documents.push({id:id(7),title:"Without a file",checksum:"b".repeat(64)});
    server(state);
    render(<ContractManagement userId="planner" initial={state}/>);
    tab("Settlement");
    expect(screen.getByRole("option",{name:"Bank notice"})).toBeTruthy();
    expect(screen.queryByRole("option",{name:"Without a file"})).toBeNull();
  });

  function settlement() {
    tab("Settlement");
    const form = document.querySelector<HTMLFormElement>("form")!;
    type(form, { invoiceId: `outgoing:${id(2)}`, sourceKey: "WIRE-7", date: "2026-09-02", amount: "1,250.123", sourceReference: "Bank notice", documentId: id(3) });
    return form;
  }

  it("names the box, says what is wrong there, moves focus to it and keeps what was typed", async () => {
    const state = contract();
    server(state);
    render(<ContractManagement userId="planner" initial={state} />);
    const form = settlement();
    fireEvent.submit(form);
    const alert = await within(form).findByRole("alert");
    const amount = box(form, "amount");
    expect(alert).toHaveTextContent(`${amount.labels![0].textContent}: Use at most two decimals.`);
    expect(amount).toHaveFocus();
    expect(amount).toHaveAttribute("aria-invalid", "true");
    expect(amount).toHaveAccessibleDescription(alert.textContent!);
    expect(amount).toHaveValue("1,250.123");
    expect(box(form, "sourceKey")).toHaveValue("WIRE-7");

    // Another box leaves it. Its own box clears it.
    type(form, { sourceKey: "WIRE-8" });
    expect(alert).toBeInTheDocument();
    type(form, { amount: "1250" });
    await waitFor(() => expect(document.querySelector("[aria-invalid]")).toBeNull());
  });

  it("says a refusal about no box by the button that was pressed, not at the top of the page", async () => {
    const state = contract();
    server(state, () => Response.json(plainRefusal("Contract delivery authority required"), { status: 403 }));
    render(<ContractManagement userId="planner" initial={state} />);
    const form = settlement();
    type(form, { amount: "50" });
    const button = form.querySelector<HTMLButtonElement>("button:not([type=button])")!;
    fireEvent.click(button);
    const alert = await screen.findByText("Only a project manager, a finance reviewer or a workspace owner can do this.");
    expect(button.nextElementSibling).toBe(alert);
    expect(alert).toHaveFocus();
  });

  it("asks before opening an excessive dispute and keeps the figures on cancellation",async()=>{
    const state=contract();
    server(state);
    render(<ContractManagement userId="planner" initial={state}/>);
    const form=settlement();
    type(form,{kind:"dispute_open",amount:"$5,000.00"});
    fireEvent.submit(form);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("$5,000.00 in dispute");
    tab("Go back");
    expect(box(form,"amount")).toHaveValue("$5,000.00");
    expect(vi.mocked(fetch).mock.calls.some(([,init])=>init?.method==="POST")).toBe(false);
  });

  it("asks before a payment over the balance, and says a refusal by the save button and not by the question", async () => {
    const state = contract();
    server(state, () => Response.json(plainRefusal("Contract delivery authority required"), { status: 403 }));
    render(<ContractManagement userId="planner" initial={state} />);
    const form = settlement();
    type(form, { amount: "$9,999.99" });
    const button = form.querySelector<HTMLButtonElement>("button:not([type=button])")!;
    const posts = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").length;
    fireEvent.click(button);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Invoice INV-7 has an open balance of $100.00.Saving this leaves it overpaid by $9,899.99.");
    tab("Go back");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(posts()).toBe(0);
    expect(box(form, "amount")).toHaveValue("$9,999.99");
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Save it" }));
    const alert = await screen.findByText("Only a project manager, a finance reviewer or a workspace owner can do this.");
    expect(button.nextElementSibling).toBe(alert);
    expect(posts()).toBe(1);
  });

  it("finds the invoice a payment is for", async () => {
    const state = contract();
    server(state, () => Response.json(plainRefusal("An approved received invoice or issued outgoing invoice is required"), { status: 400 }));
    render(<ContractManagement userId="planner" initial={state} />);
    const form = settlement();
    type(form, { amount: "50" });
    fireEvent.submit(form);
    expect(await within(form).findByText("Invoice: Choose an invoice that has been sent or approved.")).toHaveAttribute("role", "alert");
    expect(box(form, "invoiceId")).toHaveFocus();
  });

  it("finds the box in the row it belongs to", async () => {
    const state = contract();
    server(state);
    render(<ContractManagement userId="planner" initial={state} />);
    tab("Baselines");
    const form = document.querySelector<HTMLFormElement>("form")!;
    type(form, { "tasks.0.staff.0.hours": "ten" });
    fireEvent.submit(form);
    await waitFor(() => expect(box(form, "tasks.0.staff.0.hours")).toHaveFocus());
    expect(box(form, "hours")).not.toHaveAttribute("aria-invalid");
  });

  it("opens the closed section that holds the box", async () => {
    const state = contract();
    server(state, () => Response.json(plainRefusal("Time source mismatch or already mapped"), { status: 400 }));
    render(<ContractManagement userId="planner" initial={state} />);
    tab("Actuals");
    const form = box(document.body, "sourceKey").closest("form")!, time = box(form, "timeEntryId");
    expect(time.closest("details")).not.toHaveAttribute("open");
    type(form, { sourceKey: "T-1", sourceReference: "Timesheet", description: "Survey" });
    fireEvent.submit(form);
    await waitFor(() => expect(time).toHaveFocus());
    expect(time.closest("details")).toHaveAttribute("open");
  });

  it("finds the right cost of a received invoice when an earlier one was left blank", async () => {
    const state = contract();
    server(state);
    render(<ContractManagement userId="planner" initial={state} />);
    tab("Received invoices");
    const form = document.querySelector<HTMLFormElement>("form")!;
    type(form, { number: "S-1", date: "2026-09-02", currency: "USD", indirect: "20", indirectDescription: "Overhead" });
    const file = new File(["x"], "invoice.pdf", { type: "application/pdf" });
    file.arrayBuffer = async () => new TextEncoder().encode("x").buffer as ArrayBuffer;
    fireEvent.change(box(form, "file"), { target: { files: [file] } });
    // jsdom does not put a chosen file in FormData.
    const read = FormData.prototype.get;
    vi.spyOn(FormData.prototype, "get").mockImplementation(function (this: FormData, name) { return name === "file" ? file : read.call(this, name); });
    fireEvent.submit(form);
    await waitFor(() => expect(box(form, "indirectBasis")).toHaveFocus());
    vi.restoreAllMocks();
  });
});

describe("a saved entry", () => {
  const pressed = (form: HTMLElement) => form.querySelector<HTMLButtonElement>("button:not([type=button])")!;
  it("is confirmed by the button that was pressed, and leaves an empty form", async () => {
    const state = contract();
    server(state);
    render(<ContractManagement userId="planner" initial={state} />);
    tab("Settlement");
    const form = document.querySelector<HTMLFormElement>("form")!, today = box(form, "date").value;
    type(form, { invoiceId: `outgoing:${id(2)}`, sourceKey: "WIRE-7", date: "2026-09-02", amount: "50", sourceReference: "Bank notice", documentId: id(3) });
    fireEvent.click(pressed(form));
    const note = await screen.findByText("Saved.");
    expect(note).toHaveAttribute("role", "status");
    expect(pressed(form).nextElementSibling).toBe(note);
    expect(["invoiceId", "sourceKey", "date", "amount", "sourceReference", "documentId"].map((name) => box(form, name).value)).toEqual(["", "", today, "", "", ""]);
    // The next save clears it.
    type(form, { invoiceId: `outgoing:${id(2)}` });
    fireEvent.submit(form);
    expect(note).not.toBeInTheDocument();
  });

  it.each(["change", "invalid"] as const)("is no longer called saved once the next one is started or stopped (%s)", async (event) => {
    server(contract());
    render(<ContractManagement userId="planner" initial={contract()} />);
    tab("Settlement");
    const form = document.querySelector<HTMLFormElement>("form")!;
    type(form, { invoiceId: `outgoing:${id(2)}`, sourceKey: "WIRE-8", date: "2026-09-02", amount: "50", sourceReference: "Bank notice", documentId: id(3) });
    fireEvent.click(pressed(form));
    const note = await screen.findByText("Saved.");
    fireEvent[event](box(form, "sourceReference"), { target: { value: "Next notice" } });
    expect(note).not.toBeInTheDocument();
  });

  it("is confirmed at the top when its own form has closed", async () => {
    const state = contract(), approved = state.baselines.at(-1)!;
    const proposed = { ...approved, state: "proposed" as const };
    server({ ...state, baselines: [approved] });
    render(<ContractManagement userId="planner" initial={{ ...state, baselines: [proposed] }} />);
    tab("Baselines");
    const button = screen.getByRole("button", { name: "Approve baseline" });
    type(button.closest("form")!, { approvalEvidence: "Board, September 1" });
    fireEvent.click(button);
    const note = await screen.findByText("Saved.");
    expect(button).not.toBeInTheDocument();
    expect(note.parentElement).toHaveFocus();
  });

  it("is confirmed by the button in the work program too", async () => {
    server({ canManage: true, periods: [], reports: [], events: [], staff: [], projects: [], contracts: [], timeSources: [], spendSources: [], actuals: [], revisions: [{ id: id(4), revision: 1, content_json: { elements: [] } }] }, undefined, actualCommandSchema);
    render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(20)} userId={id(21)} />);
    const hours = await screen.findByLabelText("Hours"), form = hours.closest("form")!;
    type(form, { sourceKey: "T-1", sourceReference: "Timesheet", description: "Survey", hours: "1" });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    const note = await screen.findByText("Saved.");
    expect(screen.getByRole("button", { name: "Save entry" }).nextElementSibling).toBe(note);
    expect(hours).toHaveValue("");
  });
});

describe("a refused work program entry", () => {
  const data = { canManage: true, periods: [], reports: [], events: [], staff: [], projects: [], contracts: [], timeSources: [], spendSources: [], actuals: [], revisions: [{ id: id(4), revision: 1, content_json: { elements: [] } }] };
  it("names the box in the entry form", async () => {
    server(data, undefined, actualCommandSchema);
    render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(20)} userId={id(21)} />);
    const hours = await screen.findByLabelText("Hours");
    const form = hours.closest("form")!;
    type(form, { sourceKey: "T-1", sourceReference: "Timesheet", description: "Survey", hours: "1h" });
    fireEvent.submit(form);
    expect(await within(form).findByText("Hours: Enter a number such as 1250 or 1250.50.")).toHaveAttribute("role", "alert");
    expect(hours).toHaveFocus();
    expect(hours).toHaveValue("1h");
  });

  it("names the end date when a period ends before it starts", async () => {
    server(data, undefined, managementCommandSchema);
    render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(20)} userId={id(21)} />);
    const end = await screen.findByLabelText("Period end"), form = end.closest("form")!;
    type(form, { name: "August", startsOn: "2026-08-31", endsOn: "2026-08-01" });
    fireEvent.submit(form);
    expect(await within(form).findByText("Period end: This cannot be before the start date.")).toHaveAttribute("role", "alert");
    expect(end).toHaveFocus();
  });
});

describe("a refused row of a work program import", () => {
  const data = { canManage: true, periods: [], reports: [], events: [], staff: [], projects: [], contracts: [], timeSources: [], spendSources: [], actuals: [], revisions: [{ id: id(4), revision: 1, content_json: { elements: [] } }] };
  async function importRow(answer: () => Response) {
    server(data, answer, { safeParse: () => ({ success: true }) } as unknown as typeof actualCommandSchema);
    const save = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => url.endsWith("/import") ? Promise.resolve(Response.json({ rows: [{ row: 3, duplicate: false, errors: [], command: { requestId: id(30), entryId: id(31), entryDate: "2026-09-02", description: "Survey", hours: "30", status: "draft" } }] })) : save(url, init)));
    render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(20)} userId={id(21)} />);
    const file = Object.assign(new File(["x"], "hours.csv", { type: "text/csv" }), { text: async () => "source_key,hours\nT-1,30" });
    fireEvent.change(await screen.findByLabelText("CSV file"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview import" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    fireEvent.click(await screen.findByRole("button", { name: "Import valid rows" }));
  }

  it("is explained by the import button, not at a box of the entry form", async () => {
    await importRow(() => Response.json(plainRefusal("Daily labor requires hours greater than zero and at most 24"), { status: 400 }));
    const reason = await screen.findByText("Row 3 was not imported. Enter hours above 0 and up to 24. Correct the file or the choices above, then preview again. Rows already saved are skipped.");
    expect(screen.getByRole("button", { name: "Import valid rows" }).nextElementSibling).toBe(reason);
    expect(reason).toHaveFocus();
    expect(document.querySelector("[aria-invalid]")).toBeNull();
    expect(screen.queryByText(/Retry/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    await waitFor(() => expect(reason).not.toBeInTheDocument());
  });

  it("asks for a retry only when the row may have been saved", async () => {
    await importRow(() => new Response("<html>", { status: 504 }));
    expect(await screen.findByText(/^Import stopped at row 3\. Retry that save at the top/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText(/was not imported/)).toBeNull();
  });
});

describe("the sentences for refusals", () => {
  it("say what is wrong with each kind of entry", () => {
    const rate = { kind: "rate", requestId: id(1), rateId: id(2), staffId: id(3), basis: "cost", startsOn: "2026-01-01", endsOn: "2026-12-31", hourlyRate: "50", sourceReference: "Payroll" };
    const refused = (change: object) => refusedForm(contractCommandSchema.safeParse({ ...rate, ...change }).error!.issues);
    expect(refused({ staffId: "" })).toEqual({ error: "Staff id: Choose one from the list.", problem: "Choose one from the list.", field: "staffId" });
    expect(refused({ startsOn: "" })).toMatchObject({ field: "startsOn", problem: expect.stringMatching(/date/i) });
    expect(refused({ endsOn: "2025-12-31" })).toMatchObject({ field: "endsOn", problem: "This cannot be before the start date." });
    expect(contractCommandSchema.safeParse({ ...rate, endsOn: rate.startsOn }).success).toBe(true);
    expect(refused({ hourlyRate: "" })).toMatchObject({ field: "hourlyRate", problem: expect.stringMatching(/^Enter a number/) });
    expect(refused({ sourceReference: " " })).toMatchObject({ field: "sourceReference", problem: "Fill this in." });
    expect(refused({ sourceReference: "x".repeat(12001) })).toMatchObject({ problem: "Shorten this to 12,000 characters." });
    expect(refusedForm(contractCommandSchema.safeParse({ kind: "nothing" }).error!.issues).error).toBeTruthy();
    expect(refusedForm([])).toEqual({ error: "This entry is incomplete. Check each box and try again." });
  });

  it("keep a check's own words when no plain sentence is written for it", () => {
    expect(plainRefusal("A new check")).toEqual({ error: "A new check" });
    expect(plainRefusal("Duplicate financial source; correct its retained event")).toEqual({ error: "This transaction ID is already on another entry. Correct that entry instead.", field: "sourceKey" });
  });

  it("never show the database's own wording", () => {
    for (const message of ['new row for relation "work_program_reporting_periods" violates check constraint "work_program_reporting_periods_check"', 'null value in column "name" of relation "x" violates not-null constraint', 'invalid input syntax for type uuid: "x"', "date/time field value out of range"]) {
      expect(plainRefusal(message)).toEqual({ error: "This was not saved because something in it is not allowed. Check each box and try again." });
    }
  });

  it("are each written for a check that still exists", () => {
    const text = (folder: string, ending: string) => readdirSync(join(process.cwd(), folder)).filter((file) => file.endsWith(ending)).map((file) => readFileSync(join(process.cwd(), folder, file), "utf8")).join("\n");
    const checks = `${text("supabase/migrations", ".sql").replaceAll("''", "'")}\n${text("src/lib/invoicing/contracts", ".ts")}`;
    expect(Object.keys(PLAIN_REFUSALS).filter((message) => !checks.includes(message))).toEqual([]);
  });

  it("name a box that is on a form", () => {
    const forms = ["src/components/invoicing/contracts", "src/components/programs/work-program"].map((folder) => readdirSync(join(process.cwd(), folder)).map((file) => readFileSync(join(process.cwd(), folder, file), "utf8")).join("\n")).join("\n");
    const fields = [...new Set(Object.values(PLAIN_REFUSALS).flatMap((value) => typeof value === "string" ? [] : [value[1]]))];
    expect(fields.length).toBeGreaterThan(20);
    expect(fields.filter((field) => !new RegExp(`["'\`]${field}["'\`.]`).test(forms))).toEqual([]);
  });

  it("use no internal words", () => {
    const sentences = Object.values(PLAIN_REFUSALS).map((value) => typeof value === "string" ? value : value[0]);
    expect(sentences.filter((sentence) => /retain|foreign|custody|\bactor\b|identity|\bexact\b|basis points|legacy|unassessed|revision|\bOWP\b|—/i.test(sentence))).toEqual([]);
  });
});
