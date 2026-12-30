import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GrantsReimbursementTriageSection } from "@/components/grants/grants-reimbursement-triage-section";
import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import {
  buildBillingInvoicePriorityQueue,
  classifyBillingInvoiceAwardSuggestion,
  invoiceAwardOption,
  resolveExactBillingInvoiceAwardMatch,
  summarizeBillingInvoiceRecords,
} from "@/lib/invoicing/invoice-records";

const awardLinker = vi.fn();
const statusAdvance = vi.fn();
vi.mock("@/components/invoicing/invoice-funding-award-linker", () => ({
  InvoiceFundingAwardLinker: (props: Record<string, unknown>) => {
    awardLinker(props);
    return <div data-testid="award-linker" />;
  },
}));
vi.mock("@/components/invoicing/invoice-status-advance-button", () => ({
  InvoiceStatusAdvanceButton: (props: Record<string, unknown>) => {
    statusAdvance(props);
    return <div data-testid="status-advance" />;
  },
}));
vi.mock("@/components/invoicing/invoice-triage-link-copy", () => ({
  InvoiceTriageLinkCopy: (props: { href: string }) => <span data-testid="triage-copy" data-href={props.href} />,
}));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

type Props = ComponentProps<typeof GrantsReimbursementTriageSection>;
function invoice(overrides: Partial<BillingInvoiceRow> = {}): BillingInvoiceRow {
  return {
    id: "draft-1", invoice_number: "SYNTHETIC-DRAFT-1", project_id: "project-1", funding_award_id: null,
    status: "draft", due_date: null, amount: 1000, retention_amount: 0, retention_percent: 0, net_amount: 1000,
    ...overrides,
  };
}
function award(overrides: Partial<FundingAwardRow> = {}): FundingAwardRow {
  return {
    id: "award-1", project_id: "project-1", funding_opportunity_id: null, program_id: null,
    title: "Synthetic planning award", awarded_amount: 10000, match_amount: 0,
    obligation_due_at: null, spending_status: "active", risk_flag: null, notes: null,
    updated_at: "2026-12-15T12:00:00Z", created_at: "2026-12-15T12:00:00Z",
    funding_opportunities: null, programs: null, projects: null, ...overrides,
  };
}

// Use the production classifier and apply the display cap after removing terminal records.
// Write controls are mocked; these tests establish rendered copy and handoff props only.
function props(records = [invoice()], awards: FundingAwardRow[] = [], overrides: Partial<Props> = {}): Props {
  const awardRows = awards;
  const linked = records.filter((item) => Boolean(item.funding_award_id));
  const summary = summarizeBillingInvoiceRecords(linked);
  return {
    reimbursementPriorityQueue: buildBillingInvoicePriorityQueue(records, { calendar: null,
      limit: 5,
      classifyRecord: (record, all, now) => classifyBillingInvoiceAwardSuggestion(record, all, awardRows, now, null),
    }),
    awardLinkedInvoicesCount: linked.length, overdueLinkedInvoiceCount: summary.overdueCount,
    draftLinkedInvoiceCount: summary.draftCount, inFlightLinkedInvoiceCount: summary.submittedCount,
    exactRelinkReadyCount: records.filter((item) => resolveExactBillingInvoiceAwardMatch(item, records, awardRows)).length,
    fundingAwardById: new Map(awards.map((item) => [item.id, item])),
    projectNameById: new Map([["project-1", "Synthetic corridor"]]),
    fundingInvoices: records, fundingAwardProjectRows: awardRows,
    fundingAwardOptions: awards.map(invoiceAwardOption),
    activeFocusedInvoiceId: null, activeRelinkedInvoiceId: null, workspaceId: "workspace-1",
    workspaceCalendar: { timeZone: "UTC", source: "utc_fallback" }, canWriteInvoices: true,
    reimbursementCommandCallout: null, ...overrides,
  };
}
function card(label: string) {
  return screen.getByText(label, { selector: ".module-summary-label" }).parentElement!;
}
function row(id = "draft-1") {
  const element = document.getElementById(`invoice-record-${id}`);
  expect(element).not.toBeNull();
  return within(element!);
}

describe("Grants reimbursement triage counts and linkage copy", () => {
  it("passes the displayed version to the submission control", () => {
    const updatedAt = "2026-12-29T20:00:00.123456+00:00";
    const record = invoice({ updated_at: updatedAt, status: "internal_review", funding_award_id: "a" });
    render(<GrantsReimbursementTriageSection {...props([record], [award({ id: "a" })])} />);
    expect(statusAdvance).toHaveBeenCalledWith(expect.objectContaining({ currentStatus: "internal_review", updatedAt, canWrite: true }));
  });

  it("keeps the full award name, amount and actions together in a narrow queue row", () => {
    const title = "Pine Ridge Reservation transportation safety and walking improvements " + "A".repeat(65);
    const record = invoice({ status: "submitted", funding_award_id: "a", invoice_number: "INV-2A", amount: 45000, net_amount: 45000 });
    render(<GrantsReimbursementTriageSection {...props([record], [award({ id: "a", title })])} />);
    const name = row().getByText(title);
    expect(name).toHaveClass("max-w-full", "whitespace-normal");
    expect(name).not.toHaveClass("whitespace-nowrap");
    expect(name.closest(".module-record-main")).toHaveClass("grid-cols-1", "[overflow-wrap:anywhere]");
    expect(row().getByRole("heading", { name: "INV-2A" })).toHaveClass("min-w-0");
    expect(row().getByText("$45,000.00", { selector: ".module-record-stamp" })).toBeInTheDocument();
    const review = row().getByRole("link", { name: "Open billing triage" });
    expect(review.parentElement).toHaveClass("min-w-0", "flex-wrap", "[&>*]:max-w-full");
    expect(statusAdvance).toHaveBeenCalledWith(expect.objectContaining({ currentStatus: "submitted", invoiceId: "draft-1", canWrite: true }));
  });

  it("keeps date-only invoice deadlines on the recorded day without adding a time", () => {
    const records = [invoice({ due_date: "2026-12-01" })];
    const view = render(<GrantsReimbursementTriageSection {...props(records)}
      workspaceCalendar={{ timeZone: "America/Los_Angeles", source: "workspace_setting" }} />);
    expect(screen.getByText("Due Dec 1, 2026")).toBeInTheDocument();
    view.rerender(<GrantsReimbursementTriageSection {...props(records)} workspaceCalendar={null} />);
    expect(screen.getByText("Due Dec 1, 2026")).toBeInTheDocument();
    view.rerender(<GrantsReimbursementTriageSection {...props()} />);
    expect(screen.getByText("Due Not set")).toBeInTheDocument();
  });

  it("shows one unlinked draft as a displayed follow-up without claiming award money", () => {
    render(<GrantsReimbursementTriageSection {...props()} />);
    expect(screen.getByRole("heading", { name: "Reimbursement follow-up" })).toBeInTheDocument();
    expect(screen.getByText("1 follow-up shown")).toBeInTheDocument();
    expect(screen.getByText("Up to five invoices to deal with first. The counts cover every invoice loaded.")).toBeInTheDocument();
    expect(card("Possible award links")).toHaveTextContent("The link still needs confirmation.");
    expect(card("Drafting")).toHaveTextContent("These amounts remain unclaimed.");
    expect(card("Award-linked invoices").querySelector(".module-summary-value")).toHaveTextContent(/^0$/);
    expect(card("Award-linked invoices")).toHaveTextContent("Invoices with a saved award link, including drafts.");
    expect(card("Drafting").querySelector(".module-summary-value")).toHaveTextContent(/^0$/);
    expect(card("Drafting")).toHaveTextContent("Draft invoices linked to awards. These amounts remain unclaimed.");
    expect(card("Overdue")).toHaveTextContent("Linked invoices past their due date.");
    expect(row().getByText("Award Not linked")).toBeInTheDocument();
    expect(row().queryByText(/Possible award match/)).toBeNull();
    expect(row().getByText("Net $1,000.00")).toBeInTheDocument();
  });

  it("pluralizes displayed follow-ups without implying an overall count", () => {
    render(<GrantsReimbursementTriageSection {...props([invoice(), invoice({ id: "draft-2" })])} />);
    expect(screen.getByText("2 follow-ups shown")).toBeInTheDocument();
    expect(screen.queryByText(/active follow-ups/)).toBeNull();
  });

  it("keeps an unlinked draft separate from a closed award and its paid claim", () => {
    const closedAward = award({
      spending_status: "fully_spent", closure_basis: "reconciled_with_balance",
      closed_at: "2026-12-15T12:00:00Z", closure_released_amount: 95000, awarded_amount: 200000,
    });
    const draft = invoice({ amount: 95000, net_amount: 95000 });
    const paid = invoice({ id: "paid-1", funding_award_id: "award-1", status: "paid", amount: 105000, net_amount: 105000 });
    render(<GrantsReimbursementTriageSection {...props([draft, paid], [closedAward])} />);
    expect(screen.getByText("1 follow-up shown")).toBeInTheDocument();
    expect(card("Award-linked invoices").querySelector(".module-summary-value")).toHaveTextContent(/^1$/);
    expect(card("Drafting").querySelector(".module-summary-value")).toHaveTextContent(/^0$/);
    expect(row().getByText("Award Not linked")).toBeInTheDocument();
    expect(row().queryByText(/Possible award match|Possible award link|only eligible/)).toBeNull();
    expect(card("Possible award links").querySelector(".module-summary-value")).toHaveTextContent(/^0$/);
    expect(awardLinker).toHaveBeenCalledWith(expect.objectContaining({
      exactMatchFundingAwardId: null,
      fundingAwards: [expect.objectContaining({ spendingStatus: "fully_spent", closureBasis: "reconciled_with_balance" })],
    }));
    expect(row().getByText("Net $95,000.00")).toBeInTheDocument();
    expect(document.getElementById("invoice-record-paid-1")).toBeNull();
    expect(summarizeBillingInvoiceRecords([paid]).claimedGrossAmount).toBe(105000);
  });

  it("keeps the five displayed rows separate from all seven linked drafts", () => {
    const records = Array.from({ length: 7 }, (_, index) => invoice({
      id: `draft-${index}`, invoice_number: `SYNTHETIC-${index}`, funding_award_id: "award-1",
    }));
    render(<GrantsReimbursementTriageSection {...props(records, [award()])} />);
    expect(screen.getByText("5 follow-ups shown")).toBeInTheDocument();
    expect(document.querySelectorAll(".module-record-row")).toHaveLength(5);
    expect(card("Award-linked invoices").querySelector(".module-summary-value")).toHaveTextContent(/^7$/);
    expect(card("Drafting").querySelector(".module-summary-value")).toHaveTextContent(/^7$/);
    expect(screen.getByText(/Up to five invoices to deal with first/)).toBeInTheDocument();
    expect(screen.getByText(/The counts cover every invoice loaded/)).toBeInTheDocument();
  });

  it("keeps a linked draft visible when five larger paid invoices precede it", () => {
    const records = Array.from({ length: 5 }, (_, index) => invoice({
      id: `paid-${index}`, funding_award_id: "award-1", status: "paid", amount: 5000, net_amount: 5000,
    })).concat(invoice({ funding_award_id: "award-1" }));
    render(<GrantsReimbursementTriageSection {...props(records, [award()])} />);
    expect(screen.getByText("1 follow-up shown")).toBeInTheDocument();
    expect(row().getByText("SYNTHETIC-DRAFT-1")).toBeInTheDocument();
    expect(screen.queryByText("No reimbursement follow-up items")).toBeNull();
    expect(card("Award-linked invoices").querySelector(".module-summary-value")).toHaveTextContent(/^6$/);
    expect(card("Drafting").querySelector(".module-summary-value")).toHaveTextContent(/^1$/);
  });

  it("renders an empty input as zero displayed follow-ups", () => {
    render(<GrantsReimbursementTriageSection {...props([])} />);
    expect(screen.getByText("0 follow-ups shown")).toBeInTheDocument();
    expect(document.querySelectorAll(".module-record-row")).toHaveLength(0);
    expect(screen.getByText("No reimbursement follow-up items")).toBeInTheDocument();
    expect(screen.getByText("Paid and rejected invoices stay in the register. No active invoices appear in this queue.")).toBeInTheDocument();
  });

  it("labels a possible award match separately from a saved link and preserves the unlinked handoff", () => {
    render(<GrantsReimbursementTriageSection {...props([invoice()], [award()], { activeFocusedInvoiceId: "draft-1", canWriteInvoices: false })} />);
    expect(row().getByText("Award Not linked")).toBeInTheDocument();
    expect(row().getByText("Possible award match Synthetic planning award (not linked)")).toBeInTheDocument();
    expect(row().queryByText("Award Synthetic planning award")).toBeNull();
    expect(row().getByText("Possible award link")).toBeInTheDocument();
    expect(row().getByText(/Review a possible award link/)).toHaveTextContent("has an open spending status");
    expect(row().queryByText(/only eligible|exact relink|safe funding/i)).toBeNull();
    expect(card("Possible award links")).toHaveTextContent("Invoices with one possible award on the same project. The link still needs confirmation.");
    expect(awardLinker).toHaveBeenCalledWith(expect.objectContaining({
      invoiceId: "draft-1", workspaceId: "workspace-1", projectId: "project-1",
      currentFundingAwardId: null, exactMatchFundingAwardId: "award-1", autoSelectExactMatch: true, canWrite: false,
    }));
    const href = "/invoicing?workspaceId=workspace-1&linkage=unlinked&projectId=project-1&focusInvoiceId=draft-1#invoice-record-draft-1";
    expect(row().getByRole("link", { name: "Open billing triage" })).toHaveAttribute("href", href);
    expect(row().getByTestId("triage-copy")).toHaveAttribute("data-href", href);
    expect(row().getByRole("link", { name: "Open funding" })).toHaveAttribute("href", "/projects/project-1#project-funding-opportunities");
  });

  it("does not invent a suggestion when two awards match the project", () => {
    render(<GrantsReimbursementTriageSection {...props([invoice()], [award(), award({ id: "award-2" })])} />);
    expect(row().getByText("Award Not linked")).toBeInTheDocument();
    expect(row().queryByText(/Possible award match/)).toBeNull();
    expect(awardLinker).toHaveBeenCalledWith(expect.objectContaining({ exactMatchFundingAwardId: null }));
  });

  it("does not report an unsaved possible match as a saved relink from the URL alone", () => {
    render(<GrantsReimbursementTriageSection {...props([invoice()], [award()], { activeRelinkedInvoiceId: "draft-1" })} />);
    expect(row().getByText("Award Not linked")).toBeInTheDocument();
    expect(row().getByText("Possible award match Synthetic planning award (not linked)")).toBeInTheDocument();
    expect(row().queryByText("Award link saved")).toBeNull();
  });

  it("keeps unavailable linked names distinct from missing project and award links", () => {
    render(<GrantsReimbursementTriageSection {...props([invoice({ funding_award_id: "unread-award" })], [], { projectNameById: new Map() })} />);
    expect(row().getByText("Project Name unavailable")).toBeInTheDocument();
    expect(row().getByText("Award Name unavailable")).toBeInTheDocument();
    expect(row().queryByText("Project Not linked")).toBeNull();
    expect(row().queryByText("Award Not linked")).toBeNull();
    expect(row().queryByTestId("award-linker")).toBeNull();
    expect(row().getByRole("link", { name: "Open billing triage" })).toHaveAttribute("href", expect.stringContaining("linkage=linked"));
  });

  it("labels absent project and award IDs as not linked", () => {
    render(<GrantsReimbursementTriageSection {...props([invoice({ project_id: null })])} />);
    expect(row().getByText("Project Not linked")).toBeInTheDocument();
    expect(row().getByText("Award Not linked")).toBeInTheDocument();
    expect(row().queryByRole("link", { name: "Open funding" })).toBeNull();
  });

  it.each(["draft", "submitted"])("reports a saved %s award link without automatically claiming money", (status) => {
    const record = invoice({ funding_award_id: "award-1", status });
    render(<GrantsReimbursementTriageSection {...props([record], [award()], { activeRelinkedInvoiceId: record.id })} />);
    expect(row().getByText("Award link saved")).toBeInTheDocument();
    expect(row().getByText("This record is linked to Synthetic planning award. Linking an award does not change the invoice status or amount. Draft amounts remain outside claimed totals.")).toBeInTheDocument();
    expect(row().queryByText(/now counts toward workspace award totals/)).toBeNull();
    expect(row().getByText("Award Synthetic planning award")).toBeInTheDocument();
    expect(row().queryByText(/Possible award match/)).toBeNull();
    expect(statusAdvance).toHaveBeenCalledWith(expect.objectContaining({ currentStatus: status, invoiceId: record.id, canWrite: true }));
    expect(card("Awaiting review or payment")).toHaveTextContent("Linked invoices in internal review, submitted or approved for payment.");
    expect(row().getByRole("link", { name: "Open billing triage" })).toHaveAttribute("href", expect.stringContaining("relinkedInvoiceId=draft-1"));
    expect(summarizeBillingInvoiceRecords([record]).claimedGrossAmount).toBe(status === "draft" ? 0 : 1000);
  });
});
