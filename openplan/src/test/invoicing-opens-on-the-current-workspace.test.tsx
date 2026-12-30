import { use } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
  INVOICES OPEN ON THE WORKSPACE THE HEADER SHOWS (October 10, 2026).

  The page stopped every planner with more than one workspace at "Choose a
  workspace", although the header already named their current one. It now
  opens that workspace's register and names it; an explicit ?workspaceId
  still wins. The registers themselves are stood in for here: their reads
  are covered by invoicing-read-failures.test.tsx.
*/
const membershipsEqMock = vi.fn();
const loadCurrentMock = vi.fn();
const stripRead = vi.hoisted(() => ({ pending: null as Promise<void> | null }));

vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect"); }), useRouter: () => ({}) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      if (table !== "workspace_members") throw new Error(`Unexpected table: ${table}`);
      return { select: () => ({ eq: membershipsEqMock }) };
    },
  }),
}));
vi.mock("@/lib/workspaces/active-workspace", () => ({
  readActiveWorkspaceId: () => loadCurrentMock(),
  readPageWorkspaceId: async () => null,
}));
vi.mock("@/app/(app)/invoicing/_components/invoicing-cash-strip", () => ({
  InvoicingCashStrip: ({ workspaceId }: { workspaceId: string }) => {
    if (stripRead.pending) use(stripRead.pending);
    return <div data-testid="cash-strip">{workspaceId}</div>;
  },
}));
vi.mock("@/app/(app)/invoicing/_components/reimbursement-lane", () => ({
  ReimbursementLane: () => <div data-testid="reimbursement-lane" />,
}));
vi.mock("@/app/(app)/invoicing/_components/receivables-lane", () => ({
  ReceivablesLane: ({ canOpenContracts }: { canOpenContracts: boolean }) => <div data-testid="receivables-lane" data-contracts={String(canOpenContracts)} />,
}));

import InvoicingPage from "@/app/(app)/invoicing/page";
import { ReaderWorkspacesProvider } from "@/components/workspaces/record-workspace-gate";

const MEMBERSHIPS = [
  { workspace_id: "ws-a", role: "owner", workspaces: { name: "County Transportation", created_at: "2026-01-01" } },
  { workspace_id: "ws-b", role: "owner", workspaces: { name: "City Streets", created_at: "2026-02-01" } },
];

beforeEach(() => {
  vi.clearAllMocks();
  stripRead.pending = null;
  membershipsEqMock.mockResolvedValue({ data: MEMBERSHIPS, error: null });
  loadCurrentMock.mockResolvedValue("ws-b");
});

describe("invoices open on the current workspace", () => {
  it.each(["reimbursement", "receivables"])("explains review and editing access in plain language for %s", async (direction) => {
    render(await InvoicingPage({ searchParams: Promise.resolve({ direction }) }));
    expect(screen.getByText(/Only workspace owners and administrators can add or change these records/)).toBeInTheDocument();
    expect(screen.queryByText(/All workspace members/)).toBeNull();
    if(direction==="receivables")expect(screen.getByText(/Invoice balances depend on your contract access/)).toBeInTheDocument();
    expect(screen.queryByText(/Reads are workspace-wide|Nothing here bills you|OpenPlan is free and open source/)).toBeNull();
  });

  it.each([["viewer", "false"], ["member", "true"], ["owner", "true"]])("tells the register whether a %s can open contracts", async (role, expected) => {
    membershipsEqMock.mockResolvedValue({ data: [{ ...MEMBERSHIPS[1], role }], error: null });
    render(await InvoicingPage({ searchParams: Promise.resolve({ direction: "receivables" }) }));
    expect(screen.getByTestId("receivables-lane")).toHaveAttribute("data-contracts", expected);
  });

  it("shows the register while the client balances are still being read", async () => {
    stripRead.pending = new Promise(() => {});
    render(await InvoicingPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByTestId("reimbursement-lane")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Loading balances…");
    expect(screen.queryByTestId("cash-strip")).toBeNull();
  });

  it("opens the header's workspace instead of asking which one", async () => {
    render(await InvoicingPage({ searchParams: Promise.resolve({}) }));

    expect(screen.queryByText("Choose a workspace")).not.toBeInTheDocument();
    expect(screen.getByTestId("cash-strip")).toHaveTextContent("ws-b");
    expect(screen.getByText("City Streets")).toBeInTheDocument();
  });

  it.each([["ws-a", "ws-a"], ["revoked", "ws-b"], [null, "ws-b"]])("selects %s with one membership read", async (cookie, expected) => {
    loadCurrentMock.mockResolvedValue(cookie);
    render(await InvoicingPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByTestId("cash-strip")).toHaveTextContent(expected);
    expect(membershipsEqMock.mock.calls).toEqual([["user_id", "user-1"]]);
  });

  it("lets an explicit workspace in the address win", async () => {
    render(await InvoicingPage({ searchParams: Promise.resolve({ workspaceId: "ws-a" }) }));

    expect(screen.getByTestId("cash-strip")).toHaveTextContent("ws-a");
    expect(loadCurrentMock).not.toHaveBeenCalled();
  });

  it("waits behind a switch when the header names another workspace", async () => {
    const workspaces = [{ id: "ws-a", name: "County Transportation" }, { id: "ws-b", name: "City Streets" }];
    render(
      <ReaderWorkspacesProvider currentWorkspaceId="ws-b" workspaces={workspaces}>
        {await InvoicingPage({ searchParams: Promise.resolve({ workspaceId: "ws-a" }) })}
      </ReaderWorkspacesProvider>,
    );
    expect(screen.getByRole("button", { name: "Open County Transportation" })).toBeInTheDocument();
    expect(screen.queryByTestId("cash-strip")).toBeNull();
  });

  it("still stops on an address naming a workspace this account is not in", async () => {
    render(await InvoicingPage({ searchParams: Promise.resolve({ workspaceId: "ws-unknown" }) }));

    expect(screen.queryByTestId("cash-strip")).not.toBeInTheDocument();
    // The list of workspaces to choose from names each role, not its stored value.
    expect(screen.getAllByText(/· Role Owner$/)).toHaveLength(2);
  });
});
