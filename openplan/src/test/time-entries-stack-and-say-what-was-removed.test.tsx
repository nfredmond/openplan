import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmDestructiveAction } from "./helpers/confirm-dialog";

const { refresh, rows } = vi.hoisted(() => ({ refresh: vi.fn(), rows: new Map<string, unknown[]>() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: null, error: { message: "not under test" } }),
    from: (table: string) => {
      const answer = () => ({ data: rows.get(table) ?? [], error: null });
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
        range: async (from: number, to: number) => ({ ...answer(), data: answer().data.slice(from, to + 1) }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      };
      for (const method of ["select", "eq", "in", "is", "gt", "neq", "not", "order", "limit"]) chain[method] = () => chain;
      return chain;
    },
  }),
}));
import { ReceivablesLane } from "@/app/(app)/invoicing/_components/receivables-lane";
import { RegisterWithNotice } from "@/components/invoicing/register-with-notice";

const entry = {
  id: "time-1", staff_id: "staff-1", engagement_id: "eng-1", deliverable_id: null, work_program_id: null, entry_date: "2026-12-01",
  hours: 2, labor_category: "Planner II", billable: true, billed_line_item_id: null,
};

function findRegister(node: ReactNode): ReactElement | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    const found = child.type === RegisterWithNotice ? child : findRegister(child.props.children);
    if (found) return found;
  }
}

/** The time entries as the page draws them, without the rest of the page. */
async function timeEntries(entries: unknown[]) {
  rows.set("invoicing_time_entries", entries);
  return findRegister(await ReceivablesLane({ workspaceId: "w1", canWriteInvoices: true, canOpenContracts: true }))!;
}

// Walk the server-rendered labels without mounting unrelated client controls.
function labels(node: ReactNode): string {
  return Children.toArray(node).map(child => isValidElement<{ children?: ReactNode }>(child) ? labels(child.props.children) : String(child)).join(" ");
}

it("shows an undated sent invoice in the viewer's register", async () => {
  rows.set("client_invoices", [{ id: "invoice-1", client_id: "client-1", invoice_number: "INV-1", status: "sent", due_date: null, total_amount: 500 }]);
  const text = labels(await ReceivablesLane({ workspaceId: "w1", canWriteInvoices: false, canOpenContracts: true }));
  expect(text).toContain("INV-1");
  expect(text).toContain("No due date");
  expect(text).not.toContain("Members review this register");
});

beforeEach(() => {
  rows.clear();
  refresh.mockReset();
  rows.set("invoicing_clients", [{ id: "client-1", name: "City", client_kind: "agency" }]);
  rows.set("invoicing_engagements", [{ id: "eng-1", client_id: "client-1", title: "On-call", status: "active", engagement_kind: "contract" }]);
  rows.set("invoicing_staff", [{ id: "staff-1", name: "Ana Ruiz", title: null, default_labor_category: null, user_id: null, active: true }]);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("names every column inside the row, for a phone, and offers no correction on billed time", async () => {
  render(await timeEntries([entry, { ...entry, id: "time-2", entry_date: "2026-12-02", billed_line_item_id: "line-1" }]));
  const [open, billed] = screen.getAllByRole("row").slice(1);
  expect(within(open).getByRole("rowheader")).toHaveTextContent("Ana Ruiz");
  expect(within(open).getAllByRole("cell").map((cell) => [...cell.children].slice(0, 2).map((part) => part.textContent))).toEqual([
    ["Date", "Dec 1, 2026"], ["Hours", "2"], ["Contract", "On-call"], ["Deliverable", "None"], ["Billable", "Yes"], ["Billing state", "Unbilled"],
    ["Correction", "CorrectRemove"],
  ]);
  // The empty cell keeps its column on a wide screen and leaves no bare label on a phone.
  expect(within(billed).queryByRole("button")).toBeNull();
  expect(within(billed).getAllByRole("cell").at(-1)).toHaveClass("hidden");
});

it("says a removed entry is gone, and keeps the keyboard there when the last row leaves", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  const view = render(await timeEntries([entry]));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await confirmDestructiveAction("Remove entry");
  await waitFor(() => expect(screen.getByText("Time entry removed.")).toHaveFocus());
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();

  view.rerender(await timeEntries([]));
  expect(screen.getByText("No time entries logged yet.")).toBeInTheDocument();
  expect(screen.getByText("Time entry removed.")).toHaveFocus();
});

it("says nothing was removed when the server refuses", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "This entry is on an invoice." }), { status: 409 })));
  render(await timeEntries([entry]));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await confirmDestructiveAction("Remove entry");
  expect(await screen.findByRole("alert")).toHaveTextContent("This entry is on an invoice.");
  expect(screen.queryByText("Time entry removed.")).toBeNull();
  expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled();
});
