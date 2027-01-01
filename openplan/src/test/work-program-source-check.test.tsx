import "./helpers/work-program-session";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { actualCommandSchema, type ActualCommand } from "@/lib/programs/work-program/reporting";

vi.mock("@/components/programs/work-program/reimbursement-panel", () => ({ ReimbursementPanel: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const click = (name: string) => fireEvent.click(screen.getByText(name, { selector: "button" }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("reviews current sources by project or contract, saves exact rows through Actual work and withdraws stale counts on failure", async () => {
 const period = { id: id(10), name: "August", starts_on: "2026-08-01", ends_on: "2026-08-31", source_cutoff: "2026-08-15T12:00:00Z", state: "issued", version: 3, progress: [], note: "", baseline_id: id(4) };
 const time = { id: id(5), staff_id: id(1), work_program_id: null as string | null, engagement_id: id(2), entry_date: period.starts_on, hours: 2, billable: true, notes: "Site walk" };
 const expense = { id: id(6), work_program_id: null as string | null, project_id: id(3), entry_date: period.ends_on, description: "Printing", amount: 18.7 };
 const actuals: Record<string, unknown>[] = [];
 const data = { canManage: true, periods: [period], reports: [], events: [], cutoff: "2026-09-03T00:00:00Z",
  staff: [{ id: id(1), name: "Synthetic staff", active: true }], projects: [{ id: id(3), name: "Network" }, { id: id(8), name: "Other project" }],
  contracts: [{ id: id(2), title: "Survey", project_id: id(3) }, { id: id(7), title: "Other contract", project_id: id(8) }],
  revisions: [{ id: id(4), revision: 1, content_json: { elements: [{ id: id(11), code: "10", title: "Network", projectId: id(3), tasks: [] }] } }],
  timeSources: [time, { ...time, id: id(12), engagement_id: id(7), notes: "Unrelated work" }, { ...time, id: id(13), entry_date: "2026-09-01", notes: "Later work" }],
  spendSources: [expense], actuals };
 const saved: ActualCommand[] = [];
 let fail = false;
 vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
  if (init?.method !== "POST") return fail ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json(data);
  const detail = actualCommandSchema.parse(JSON.parse(init.body));
  saved.push(detail);
  const source = detail.kind === "labor" ? time : expense;
  source.work_program_id = id(9);
  actuals.unshift({ id: detail.requestId, entry_id: detail.entryId, version: detail.expectedVersion + 1, status: detail.status, source_key: detail.sourceKey,
   kind: detail.kind, entry_date: detail.entryDate, detail, time_entry_id: detail.kind === "labor" ? time.id : null, spend_entry_id: detail.kind === "expense" ? expense.id : null });
  return Response.json({});
 }));
 render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(20)} userId={id(21)}/>);
 fireEvent.click(await screen.findByText("August · Issued", { selector: "button" }));
 click("Check for missing entries");
 expect(screen.getByText(/3 entries · 3 unassigned/)).toBeTruthy();
 expect(screen.getByText(/Expense · \$18\.70 · Printing/)).toBeTruthy();
 expect(screen.queryByText(/Later work/)).toBeNull();
 change("Project or contract", "contract/" + id(2));
 expect(screen.getByText(/1 entry · 1 unassigned/)).toBeTruthy();
 change("Project or contract", "project/" + id(3));
 expect(screen.queryByText(/Unrelated work/)).toBeNull();
 expect(screen.getByText(/2 entries · 2 unassigned/)).toBeTruthy();
 expect(screen.getByText(/no authority to charge/)).toBeTruthy();
 click("Open time entry");
 expect(screen.getByLabelText("Use existing time (optional)")).toHaveValue(time.id);
 click("Save entry");
 await screen.findByText(/2 entries · 1 unassigned · 1 draft/);
 expect(saved[0]).toMatchObject({ projectId: id(3), contractId: id(2), timeEntryId: time.id, hours: "2", billable: true, status: "draft" });
 click("Open expense entry");
 expect(screen.getByLabelText("Use an existing expense (optional)")).toHaveValue(expense.id);
 change("Status", "excluded");
 change("Reason for a correction or for leaving it out", "Paid by partner");
 click("Save entry");
 await screen.findByText(/Reason · Paid by partner/);
 expect(saved[1]).toMatchObject({ amount: "18.7", spendEntryId: expense.id, projectId: id(3), status: "excluded", correctionNote: "Paid by partner" });
 click("Open time entry");
 change("Status", "approved");
 change("Amount", "120.00");
 click("Add a work element");
 change("Element 1", id(11));
 change("Reason for a correction or for leaving it out", "Verified payroll");
 click("Save correction");
 await screen.findByText(/2 entries · 0 unassigned · 0 draft · 1 excluded · 1 approved/);
 expect(saved[2]).toMatchObject({ entryId: saved[0].entryId, expectedVersion: 1, status: "approved" });
 click("Hide check"); click("Check for missing entries");
 expect(screen.getByText(/Reason · Paid by partner/)).toBeTruthy();
 change("Description", "Keep typed text");
 fail = true;
 click("Reload entries");
 await waitFor(() => expect(screen.getByText(/The entries could not all be read/)).toBeTruthy());
 expect(screen.queryByText(/2 entries ·/)).toBeNull();
 expect(screen.getByLabelText("Description")).toHaveValue("Keep typed text");
});

it("counts this program's expenses that have no project or no amount yet, and keeps work whose project was deleted", async () => {
 const period = { id: id(10), name: "August", starts_on: "2026-08-01", ends_on: "2026-08-31", source_cutoff: "2026-08-15T12:00:00Z", state: "draft", version: 1, progress: [], note: "", baseline_id: id(4) };
 const actual = (n: number, kind: string, status: string, detail: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ id: id(n), entry_id: id(n + 100), version: 1, kind, status,
  source_key: "key-" + n, entry_date: "2026-08-10", staff_id: null, amount: null, hours: null, time_entry_id: null, spend_entry_id: null, detail: { projectId: null, contractId: null, allocations: [], ...detail }, ...more });
 const data = { canManage: true, periods: [period], reports: [], events: [], cutoff: "2026-09-03T00:00:00Z", staff: [{ id: id(1), name: "Synthetic staff", active: true }],
  projects: [{ id: id(3), name: "Network" }], contracts: [], revisions: [{ id: id(4), revision: 1, content_json: { elements: [] } }],
  timeSources: [{ id: id(5), staff_id: id(1), work_program_id: id(9), engagement_id: null, entry_date: "2026-08-10", hours: 3, billable: false, notes: "Counts" }], spendSources: [],
  actuals: [
   actual(30, "expense", "draft", { description: "Agency audit fee" }, { amount: "1200" }),
   actual(31, "expense", "draft", { description: "Quote pending", projectId: id(3) }),
   actual(32, "labor", "approved", { description: "Counts", projectId: id(40) }, { staff_id: id(1), hours: "3", time_entry_id: id(5) }),
   actual(33, "commitment", "draft", { description: "Purchase order" }, { amount: "50" }),
  ] };
 vi.stubGlobal("fetch", vi.fn(async () => Response.json(data)));
 render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(20)} userId={id(21)}/>);
 fireEvent.click(await screen.findByText("August · Draft", { selector: "button" }));
 click("Check for missing entries");
 expect(screen.getByText("3 entries · 0 unassigned · 2 draft · 0 excluded · 1 approved")).toBeTruthy();
 expect(screen.getByText("Draft · 2026-08-10 · Expense · $1,200.00 · Agency audit fee")).toBeTruthy();
 expect(screen.getByText("Draft · 2026-08-10 · Expense · No amount · Quote pending")).toBeTruthy();
 expect(screen.getByText("Approved · 2026-08-10 · Synthetic staff · 3 hours · Counts")).toBeTruthy();
 expect(screen.getByText("Project no longer available")).toBeTruthy();
 const check = screen.getByText("Hide check").closest("section")!;
 expect(within(check).getByText(/Agency audit fee/)).toBeTruthy();
 expect(within(check).queryByText(/Purchase order/)).toBeNull();
 change("Project or contract", "project/" + id(3));
 expect(screen.getByText("1 entry · 0 unassigned · 1 draft · 0 excluded · 0 approved")).toBeTruthy();
 fireEvent.click(screen.getByText("Open expense entry", { selector: "button" }));
 expect(screen.getByLabelText("Description")).toHaveValue("Quote pending");
 expect(screen.getByText("Save correction", { selector: "button" })).toBeTruthy();
});
