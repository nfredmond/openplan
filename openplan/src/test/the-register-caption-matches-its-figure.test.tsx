import { exactCountResult } from "./helpers/exact-count-result";
import { pagingFake } from "./helpers/paging-fake";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE CAPTION AND THE FIGURE UNDER IT MUST BE THE SAME CLAIM.
 *
 * The reimbursement lane's "Net requested" tile read:
 *
 *     $244,000.33
 *     All non-rejected invoice records in this workspace register.
 *
 * over a figure that summed `totalNetAmount` — the WHOLE register, rejected
 * claims included. The caption was right about what the number should mean and
 * the number was wrong, which is the worst arrangement of the two: a planner
 * reading the sentence has been told, in writing, that the refused $64,000.00
 * is not in there.
 *
 * This drives the REAL server component through a REAL Supabase call shape.
 * Nothing stubs the summariser — a test that doubles the arithmetic tests the
 * renderer.
 */

const createClientMock = vi.fn();
const authGetUserMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const membersEqMock = vi.fn();
const membersSelectMock = vi.fn(() => ({ eq: membersEqMock }));

const workspaceMaybeSingleMock = vi.fn();
const workspaceEqMock = vi.fn(() => ({ maybeSingle: workspaceMaybeSingleMock }));
const workspaceSelectMock = vi.fn(() => ({ eq: workspaceEqMock }));

const projectsOrderMock = vi.fn();
const projectsEqMock = vi.fn(() => ({ order: projectsOrderMock }));
const projectsSelectMock = vi.fn(() => ({ eq: projectsEqMock }));

const fundingAwardsOrderMock = vi.fn();
const fundingAwardsEqMock = vi.fn(() => ({ order: async () => exactCountResult(await fundingAwardsOrderMock()) }));
const fundingAwardsSelectMock = vi.fn(() => ({ eq: fundingAwardsEqMock }));

const invoicesLimitMock = vi.fn();
// The production register awaits order directly; count this complete fixture there.
const invoicesOrderMock = vi.fn(async () => exactCountResult(await invoicesLimitMock()));
const invoicesEqMock = vi.fn(() => ({ order: invoicesOrderMock }));
const invoicesSelectMock = vi.fn((_columns: string) => ({ eq: invoicesEqMock }));

const noEvidence = pagingFake(async () => ({ data: [], error: null }));

const fromMock = vi.fn((table: string) => {
  if (["funding_award_handoff_fulfillment", "active_project_milestones", "project_submittals"].includes(table)) return noEvidence.chain;
  if (table === "workspace_members") return { select: membersSelectMock };
  if (table === "workspaces") return { select: workspaceSelectMock };
  if (table === "projects") return { select: projectsSelectMock };
  if (table === "funding_awards") return { select: fundingAwardsSelectMock };
  if (table === "billing_invoice_records") return { select: invoicesSelectMock };
  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect");
  },
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/operations/workspace-summary", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations/workspace-summary")>(
    "@/lib/operations/workspace-summary"
  );

  return {
    ...actual,
    loadWorkspaceOperationsSummaryForWorkspace: (...args: unknown[]) =>
      loadWorkspaceOperationsSummaryForWorkspaceMock(...args),
  };
});

import { ReimbursementLane } from "@/app/(app)/invoicing/_components/reimbursement-lane";

const AWARD_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/** One row per status that matters, with cents, all linked to one award. */
function invoiceRow(overrides: Record<string, unknown>) {
  return {
    id: "invoice-x", request_receipts: [],
    project_id: "project-1",
    funding_award_id: AWARD_ID,
    invoice_number: "RB-000",
    consultant_name: "Sierra Counts LLC",
    billing_basis: "time_and_materials",
    status: "submitted",
    invoice_date: "2026-02-20",
    due_date: "2026-12-01",
    amount: "0.00",
    retention_percent: 0,
    retention_amount: 0,
    net_amount: "0.00",
    supporting_docs_status: "complete",
    submitted_to: null,
    caltrans_posture: "lapm_conformed",
    reimbursement_profile_id: null,
    reimbursement_posture: null,
    reimbursement_profile_selection: null,
    notes: null,
    created_at: "2026-02-20T12:00:00.000Z",
    funding_awards: { id: AWARD_ID, title: "Ridge Corridor Safety Improvements" },
    ...overrides,
  };
}

const INVOICE_ROWS = [
  invoiceRow({ id: "invoice-1", invoice_number: "RB-001", status: "paid", amount: "100000.50", net_amount: "100000.50" }),
  invoiceRow({ id: "invoice-2", invoice_number: "RB-002", status: "submitted", amount: "29999.83", net_amount: "29999.83" }),
  invoiceRow({ id: "invoice-3", invoice_number: "RB-003", status: "rejected", amount: "64000.00", net_amount: "64000.00" }),
  invoiceRow({ id: "invoice-4", invoice_number: "RB-004", status: "draft", amount: "50000.00", net_amount: "50000.00" }),
];

async function renderLane(resolvedParams: Record<string, string> = {}, canWriteInvoices = true) {
  render(
    await ReimbursementLane({
      workspaceId: "workspace-1",
      canWriteInvoices,
      resolvedParams,
    })
  );
}

describe("the reimbursement lane's 'Net requested' tile", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      posture: "under control",
      headline: "Workspace clear",
      detail: "No workspace command pressure in this fixture.",
      nextCommand: null,
      nextActions: [],
      commandQueue: [],
      fullCommandQueue: [],
      counts: {},
    });

    workspaceMaybeSingleMock.mockResolvedValue({
      data: {
        home_geography_source: null,
        home_geography_kind: null,
        home_geography_ref: null,
        home_country_code: null,
        home_subdivision_code: null,
      },
      error: null,
    });
    projectsOrderMock.mockResolvedValue({
      data: [{ id: "project-1", name: "Ridge Corridor", status: "active", delivery_phase: null }],
      error: null,
    });
    fundingAwardsOrderMock.mockResolvedValue({
      data: [{ spending_status: "active", closure_basis: null, latest_handoff_revision_id: null, current_handoff_revision_id: null, currency_code: null, id: AWARD_ID, project_id: "project-1", title: "Ridge Corridor Safety Improvements" }],
      error: null,
    });
    invoicesLimitMock.mockResolvedValue({ data: INVOICE_ROWS, error: null });
  });

  it("labels the invoice entry time in the same workspace calendar as the grant", async () => {
    workspaceMaybeSingleMock.mockResolvedValue({ data: { time_zone: "America/Denver", home_country_code: "US" }, error: null });
    invoicesLimitMock.mockResolvedValue({ data: [
      invoiceRow({ created_at: "2026-12-16T03:11:31Z", invoice_date: "2026-12-15", due_date: "2026-12-31" }),
    ], error: null });
    await renderLane();
    expect(workspaceSelectMock).toHaveBeenCalledWith("time_zone, home_country_code");
    expect(workspaceEqMock).toHaveBeenCalledWith("id", "workspace-1");
    expect(invoicesSelectMock.mock.calls[0][0].split(", ")).toContain("created_at");
    expect(screen.getByText("Recorded Dec 15, 2026, 8:11 PM MST")).toBeInTheDocument();
    expect(screen.getByText("Invoice date Dec 15, 2026")).toBeInTheDocument();
    expect(screen.getByText("Due Dec 31, 2026")).toBeInTheDocument();
  });

  it("keeps a missing invoice timestamp distinct from an unavailable workspace calendar", async () => {
    workspaceMaybeSingleMock.mockResolvedValue({ data: null, error: { message: "private calendar error" } });
    invoicesLimitMock.mockResolvedValue({ data: [
      invoiceRow({ id: "first", invoice_number: "A", created_at: "2026-12-16T03:11:31Z" }),
      invoiceRow({ id: "second", invoice_number: "B", created_at: null }),
    ], error: null });
    await renderLane();
    expect(screen.getByText("Recorded Dec 16, 2026, 3:11 AM UTC (workspace calendar unavailable)")).toBeInTheDocument();
    expect(screen.getByText("Entry time not recorded")).toBeInTheDocument();
    expect(screen.queryByText(/private calendar error/)).toBeNull();
  });

  it("shows what was claimed, not what the register totals", async () => {
    await renderLane();

    const label = screen.getByText("Net requested");
    const tile = label.parentElement;
    if (!tile) throw new Error("the Net requested tile has no container");

    // Claimed = paid $100,000.50 + submitted $29,999.83.
    expect(tile.textContent).toContain("$130,000.33");
    // The whole register, which is what the figure used to be.
    expect(tile.textContent).not.toContain("$244,000.33");
  });

  it("says in its caption exactly what it left out, and the amount", async () => {
    await renderLane();

    // The nearest block holding all three figures, which is how the award
    // journey finds them: the refused amount has to be inside it.
    let summary: HTMLElement | null = screen.getByText("Net requested");
    while (summary && !(/Paid/.test(summary.textContent ?? "") && /Outstanding/.test(summary.textContent ?? ""))) summary = summary.parentElement;
    if (!summary) throw new Error("the summary has no container");

    expect(summary.textContent).toContain("Not counted: 1 draft and 1 rejected");
    // An unreported amount is not zero: the refused money is named.
    expect(summary.textContent).toContain("holding $64,000.00 the funder refused");

    // The sentence that used to sit over a figure contradicting it.
    expect(summary.textContent).not.toContain("All non-rejected invoice records");
  });

  it("does not label unlinked requests in different currencies as one dollar figure", async () => {
    invoicesLimitMock.mockResolvedValue({
      data: ["USD", "CAD"].map((currency_code) => ({
        ...invoiceRow({ id: currency_code, invoice_number: currency_code, funding_award_id: null, funding_awards: null, status: "submitted", amount: "125.00", net_amount: "125.00" }),
        currency_code, award_handoff_revision_id: null, retention_amount: 0,
      })),
      error: null,
    });
    await renderLane();
    for (const label of ["Net requested without an award", "Without an award, drafts and rejected included"]) {
      const text = screen.getByText(label).parentElement?.textContent;
      expect(text).not.toContain("$250.00");
      expect(text).toContain("currency");
    }
  });

  it("separates claimed amounts from rejected and unlinked draft values", async () => {
    invoicesLimitMock.mockResolvedValue({
      data: [
        ...INVOICE_ROWS,
        invoiceRow({ id: "draft-probe", invoice_number: "OUT-1", funding_award_id: null, funding_awards: null, status: "draft", amount: "250000.00", net_amount: "250000.00" }),
        invoiceRow({ id: "claim", invoice_number: "OUT-2", funding_award_id: null, funding_awards: null, status: "submitted", amount: "125.00", net_amount: "125.00" }),
      ],
      error: null,
    });
    await renderLane();
    expect(screen.getByText("Net requested against awards").parentElement?.textContent).toContain("$130,000.33");
    expect(screen.getByText("Net requested without an award").parentElement?.textContent).toContain("$125.00");
    expect(screen.getByText("Without an award, drafts and rejected included").parentElement?.textContent).toContain("$250,125.00");
    expect(screen.getByText("2 requests without an award", { selector: "summary" })).toBeVisible();
    expect(screen.queryByText(/lower than what you are actually owed|posture is understated/)).toBeNull();
    const badge = screen.getAllByText("Award Ridge Corridor Safety Improvements")[0];
    expect(badge).toHaveClass("max-w-full", "whitespace-normal", "[overflow-wrap:anywhere]");
    expect(badge).not.toHaveClass("whitespace-nowrap");
  });

  it("the narrative under the filter row quotes the claimed total too", async () => {
    await renderLane({ linkage: "linked" });

    const narrative = screen.getByText(/net requested, .* outstanding/);
    expect(narrative.textContent).toContain("$130,000.33 net requested");
    expect(narrative.textContent).not.toContain("$244,000.33");
  });

  it("keeps settled history and resubmission while the follow-up queue contains active records only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T12:00:00.000Z"));
    try {
      await renderLane();
      const queue = screen.getByText("Follow up first: 2").closest("details");
      if (!queue) throw new Error("Missing follow-up queue");
      expect(queue).not.toHaveAttribute("open");
      queue.open = true;
      const followUps = within(queue).getAllByRole("listitem");
      // The sent request is overdue. The larger draft is past the same date, but nobody has been asked for it yet.
      expect(followUps.map((row) => within(row).getByText(/^RB-/).textContent)).toEqual(["RB-002", "RB-004"]);
      expect(within(followUps[0]).getByText("$29,999.83")).toBeInTheDocument();
      expect(within(followUps[0]).getByText("Submitted")).toBeVisible();
      expect(within(followUps[0]).getByText("Outstanding")).toBeVisible();
      expect(within(followUps[0]).getByText("Overdue")).toBeInTheDocument();
      expect(within(followUps[1]).getByText("$50,000.00")).toBeInTheDocument();
      expect(within(followUps[1]).getByText("Draft")).toBeVisible();
      expect(within(followUps[1]).queryByText("Outstanding")).toBeNull();
      expect(within(followUps[1]).queryByText("Overdue")).toBeNull();
      expect(within(queue).queryByText("RB-001")).toBeNull();
      expect(within(queue).queryByText("RB-003")).toBeNull();
      for (const [position, invoiceId, overdue] of [[0, "invoice-2", "overdue"], [1, "invoice-4", "all"]] as const) {
        const row = followUps[position];
        expect(within(row).getByText("Award-linked")).toBeInTheDocument();
        expect(within(row).getByText("Project Ridge Corridor · Due Dec 1, 2026")).toBeInTheDocument();
        expect(within(row).getByRole("link", { name: "Review in register" })).toHaveAttribute(
          "href",
          `/invoicing?workspaceId=workspace-1&linkage=linked${overdue === "all" ? "" : "&overdue=overdue"}&projectId=project-1&focusInvoiceId=${invoiceId}#invoice-record-${invoiceId}`
        );
      }
      expect(within(queue).queryByRole("link", { name: "Open in register" })).toBeNull();
      // Follow-up priority does not put the draft or refused request into claimed totals.
      expect(screen.getByText("Net requested").parentElement).toHaveTextContent("$130,000.33");
      expect(screen.getByText("Outstanding", { selector: "p" }).parentElement).toHaveTextContent("$29,999.83");
      // Every request here has an award, so there is no split to show.
      expect(screen.queryByText("Net requested against awards")).toBeNull();
      const paid = document.querySelector<HTMLElement>("#invoice-record-invoice-1");
      const rejected = document.querySelector<HTMLElement>("#invoice-record-invoice-3");
      if (!paid || !rejected) throw new Error("Missing settled history");
      expect(paid).toHaveTextContent("RB-001");
      expect(paid).toHaveTextContent("$100,000.50");
      expect(rejected).toHaveTextContent("RB-003");
      expect(rejected).toHaveTextContent("$64,000.00");
      expect(within(rejected).getByRole("link", { name: "Resubmit" })).toHaveAttribute("href", "/invoicing?resubmit=invoice-3#record-invoice");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses reimbursement copy on the funder register and its empty state", async () => {
    invoicesLimitMock.mockResolvedValue({ data: [], error: null });
    await renderLane();
    expect(screen.getByRole("heading", { name: "Funder reimbursement requests" })).toBeInTheDocument();
    expect(screen.getByText(/This register holds reimbursement requests your agency sends to its funders/)).toBeInTheDocument();
    expect(screen.queryByText(/Consulting invoices|Consulting invoice records|bills to your own clients/)).toBeNull();
    expect(screen.getByRole("link", { name: "Record an invoice" })).toHaveAttribute("href", "#record-invoice");
  });

  it("does not point a reader at a form they cannot use", async () => {
    invoicesLimitMock.mockResolvedValue({ data: [], error: null });
    await renderLane({}, false);
    expect(screen.getByText(/This register holds reimbursement requests/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Record an invoice" })).toBeNull();
    expect(screen.queryByTestId("invoice-record-composer-open")).toBeNull();
    expect(screen.queryByText("New reimbursement request")).toBeNull();
  });

  it("says each total once until the register is narrowed", async () => {
    await renderLane();
    expect(screen.getAllByText("$130,000.33")).toHaveLength(1);
    expect(screen.queryByText(/net requested, .* outstanding/)).toBeNull();
    expect(screen.queryByText(/Copies a shareable|Opens the matching/)).toBeNull();
  });

  it("keeps follow-up links and focused records within the user's project and workspace scope", async () => {
    projectsOrderMock.mockResolvedValue({ data: [
      { id: "project-1", name: "Ridge Corridor", status: "active", delivery_phase: null },
      { id: "project-2", name: "Other Corridor", status: "active", delivery_phase: null },
    ], error: null });
    invoicesLimitMock.mockResolvedValue({ data: [
      ...INVOICE_ROWS,
      invoiceRow({ id: "outside", project_id: "project-2", invoice_number: "OUTSIDE", amount: "999999.00" }),
    ], error: null });
    await renderLane({ projectId: "project-1", focusInvoiceId: "outside" }, false);
    expect(screen.queryByText("OUTSIDE")).toBeNull();
    expect(document.querySelector("#invoice-record-outside")).toBeNull();
    expect(screen.queryByRole("link", { name: "Review in register" })).toBeNull();
    const links = screen.getAllByRole("link", { name: "Open in register" });
    expect(links).toHaveLength(2);
    for (const link of links) {
      const url = new URL(link.getAttribute("href")!, "https://openplan.test");
      expect(url.searchParams.get("workspaceId")).toBe("workspace-1");
      expect(url.searchParams.get("projectId")).toBe("project-1");
      expect(["invoice-2", "invoice-4"]).toContain(url.searchParams.get("focusInvoiceId"));
      expect(url.hash).toBe(`#invoice-record-${url.searchParams.get("focusInvoiceId")}`);
    }
    expect(invoicesEqMock.mock.calls).toEqual([["workspace_id", "workspace-1"]]);
    expect(fundingAwardsEqMock.mock.calls).toEqual([["workspace_id", "workspace-1"]]);
    const columns = invoicesSelectMock.mock.calls[0][0].split(", ");
    for (const column of ["id", "project_id", "funding_award_id", "status", "due_date", "amount", "retention_amount", "retention_percent", "resubmits_invoice_id"]) {
      expect(columns).toContain(column);
    }
  });
});
