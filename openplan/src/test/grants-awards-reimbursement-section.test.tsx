import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import { summarizeGrantsReimbursement } from "@/lib/grants/reimbursement-summary";
import { registerFigureNotes, registerFigures } from "@/app/(app)/invoicing/_components/invoicing-page-helpers";
import { awardBalancesByAward } from "@/lib/invoicing/invoice-records";
import { awardForNextObligation, buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { matchLeftOutText } from "@/lib/grants/award-handoff";
import { GrantsAwardsReimbursementSection } from "@/components/grants/grants-awards-reimbursement-section";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// Keep the section, money calculations, badges, links and closeout panel real.
// The composer is a separate write workflow; expose the exact targets passed to it.
vi.mock("@/components/invoicing/invoice-record-composer", () => ({
  InvoiceRecordComposer: (props: { fundingAwards: { id: string; managed?: boolean }[]; defaultFundingAwardId: string; titleLabel: string; description: string }) => (
    <div data-testid="composer" data-default-award={props.defaultFundingAwardId} data-title={props.titleLabel} data-description={props.description}>
      {props.fundingAwards.map((award) => <span key={award.id} data-managed={String(award.managed)}>{award.id}</span>)}
    </div>
  ),
}));

afterEach(cleanup);

it("keeps the calculation beside Uninvoiced behind a disclosure", () => {
  render(<GrantsAwardsReimbursementSection {...props()} />);
  const rules = screen.getByText("How this is calculated").closest("details");
  expect(rules?.open).toBe(false);
  expect(rules?.textContent).toContain("Released balances");
});

const project = { id: "project-1", name: "Pine Ridge synthetic reimbursement" };
function award(overrides: Partial<FundingAwardRow> = {}): FundingAwardRow {
  return {
    id: "closed-award", project_id: project.id, funding_opportunity_id: null, program_id: null,
    title: "Synthetic planning award", awarded_amount: 200000, match_amount: 50000,
    obligation_due_at: null, spending_status: "fully_spent", risk_flag: null, notes: null,
    updated_at: "2026-12-12T01:00:00Z", created_at: "2026-12-01T01:00:00Z",
    funding_opportunities: null, programs: null, projects: project,
    closure_basis: "reconciled_with_balance", closed_at: "2026-12-12T01:00:00Z",
    closure_note: "Synthetic work finished under the ceiling", closure_released_amount: "95000.00", reopened_at: null,
    ...overrides,
  };
}
function invoice(overrides: Partial<BillingInvoiceRow> = {}): BillingInvoiceRow {
  return {
    id: "paid-request", project_id: project.id, funding_award_id: "closed-award",
    invoice_number: "SYNTHETIC-1", status: "paid", due_date: null,
    amount: 105000, retention_percent: 0, retention_amount: 0, net_amount: 105000,
    ...overrides,
  };
}
const requests = [invoice(), invoice({ id: "rejected-request", status: "rejected", amount: 45000, net_amount: 45000 })];
type Props = ComponentProps<typeof GrantsAwardsReimbursementSection>;
function stack(awards = [award()], linkedInvoices = requests): Props["fundingProjectStacks"][number] {
  const summary = buildProjectFundingStackSummary(null, awards, [], linkedInvoices);
  return {
    project, awards, linkedInvoices,
    summary: { ...summary, uninvoicedAwardAmount: awards.some((item) => item.latest_handoff_revision_id || item.current_handoff_revision_id)
      ? Number.NaN : awardBalancesByAward(awards, linkedInvoices).uninvoicedAmount },
    nextObligationAward: null, latestAwardUpdatedAt: "2026-12-12T01:00:00Z",
  };
}
function props(item = stack()): Props {
  return {
    fundingAwardsCount: item.awards.length, fundingProjectStacks: [item], committedAwardAmount: item.summary.committedFundingAmount,
    trackedMatchAmount: item.summary.recordedMatchRequirement, uninvoicedCommittedAmount: item.summary.uninvoicedAwardAmount,
    matchLeftOut: matchLeftOutText(item.awards), awardWatchCount: 0, linkedInvoices: item.linkedInvoices, fundingAwards: item.awards,
    reimbursementComposerStack: null, reimbursementProfile: null, activeFocusedProjectId: null,
    workspaceCalendar: { timeZone: "UTC", source: "utc_fallback" },
    workspaceId: "workspace-1", canWriteInvoices: true, canCloseOutAwards: true,
  };
}
function card(label: string): HTMLElement {
  return screen.getByText(label, { selector: ".module-summary-label" }).parentElement!;
}
function inline(label: string): HTMLElement {
  return screen.getByText((_, element) => element?.className === "module-inline-item" && element.textContent === label);
}

describe("Grants reimbursement closure presentation", () => {
  it("shows the same local close date as the worksheet across UTC midnight", () => {
    const closed = award({ closed_at: "2026-12-16T03:11:31Z", reopened_at: "2026-12-15T04:05:00Z" });
    render(<GrantsAwardsReimbursementSection {...props(stack([closed]))}
      workspaceCalendar={{ timeZone: "America/Los_Angeles", source: "workspace_setting" }} />);
    expect(screen.getByText("Closed Dec 15, 2026, 7:11 PM PST")).toBeInTheDocument();
    expect(screen.getByText("Re-opened Dec 14, 2026, 8:05 PM PST")).toBeInTheDocument();
    const updated = screen.getByText("Updated Dec 11, 2026, 5:00 PM PST");
    expect(updated).toBeInTheDocument();
    expect(updated).toHaveClass("min-w-0", "max-w-full", "shrink", "whitespace-normal", "[overflow-wrap:anywhere]");
    expect(updated).not.toHaveClass("truncate");
    expect(screen.getByText("Released balance $95,000.00")).toBeInTheDocument();
  });

  it("opens the award deadline sheet from its header", () => {
    render(<GrantsAwardsReimbursementSection {...props()} />);
    expect(screen.getByRole("link", { name: "Deadline sheet" })).toHaveAttribute("href", "/grants/deadlines");
  });

  it("distinguishes the UTC calendar from a failed workspace read on the award card", () => {
    const view = render(<GrantsAwardsReimbursementSection {...props()} />);
    expect(screen.getByText("Closed Dec 12, 2026, 1:00 AM UTC (no workspace time zone set)")).toBeInTheDocument();
    view.rerender(<GrantsAwardsReimbursementSection {...props()} workspaceCalendar={null} />);
    expect(screen.getByText("Closed Dec 12, 2026, 1:00 AM UTC (workspace calendar unavailable)")).toBeInTheDocument();
    expect(screen.queryByText(/no workspace time zone set/)).toBeNull();
  });

  it("places the next obligation on the workspace calendar and withholds an unavailable date", () => {
    const due = "2027-03-01T02:00:00Z";
    const grant = award({ spending_status: "active", closure_basis: null, closed_at: null, obligation_due_at: due });
    const item = stack([grant]);
    item.nextObligationAward = grant;
    item.summary.nextObligationAt = due;
    const calendar = { timeZone: "America/Denver", source: "workspace_setting" } as const;
    const view = render(<GrantsAwardsReimbursementSection {...props(item)} workspaceCalendar={calendar} />);
    expect(screen.getByText("Next obligation Synthetic planning award · Feb 28, 2027, 7:00 PM MST")).toBeInTheDocument();
    view.rerender(<GrantsAwardsReimbursementSection {...props({ ...item, obligationDatesUnavailable: true })} workspaceCalendar={calendar} />);
    expect(screen.getByText("Obligation dates unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/Next obligation Synthetic/)).toBeNull();
  });

  it("still names the next deadline when another award keeps its dates in its award conditions", () => {
    const open = award({ id: "open", title: "Open award", spending_status: "active", closure_basis: null, closed_at: null, obligation_due_at: "2027-01-07T17:00:00Z" });
    const managed = award({ id: "managed", title: "Award with terms", currency_code: "USD", current_handoff_revision_id: "revision", latest_handoff_revision_id: "revision", obligation_due_at: "2027-01-02T17:00:00Z" });
    const item = stack([managed, open]);
    item.nextObligationAward = awardForNextObligation(item.awards, item.summary.nextObligationAt);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("Next obligation Open award · Jan 7, 2027, 5:00 PM UTC (no workspace time zone set). Check the award conditions for other dates")).toBeInTheDocument();
  });

  it("does not repeat the awards left out of match beside the section's totals when an award has conditions", () => {
    const managed = award({ id: "managed", currency_code: "USD", current_handoff_revision_id: "revision", latest_handoff_revision_id: "revision" });
    render(<GrantsAwardsReimbursementSection {...props(stack([managed, award({ id: "blank", match_amount: 0, match_posture: "partial" })]))} />);
    // Once over the whole section and once in the project's own row.
    expect(document.body.textContent?.match(/1 award left out of match/g)).toHaveLength(2);
    expect(card("Required match")).not.toHaveTextContent("left out of match");
  });

  it.each([[false], [true]])("says to check a closed award that passed its recorded obligation date, beside an obligated one: %s", (mixed) => {
    const past = award({ obligation_due_at: "2026-11-01T17:00:00Z" });
    render(<GrantsAwardsReimbursementSection {...props(stack([past, ...(mixed ? [award({ id: "met", spending_status: "active", closure_basis: null, closed_at: null, obligated_on: "2026-10-01" })] : [])]))} />);
    expect(screen.getByText(/Check closed awards\. The closure record does not show when funds were obligated\./)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Next obligation date not recorded");
  });

  it("does not print $0.00 when no award states its match", () => {
    render(<GrantsAwardsReimbursementSection {...props(stack([award({ match_amount: 0, match_posture: "partial" })]))} trackedMatchAmount={Number.NaN} />);
    expect(card("Required match")).not.toHaveTextContent("$0.00");
    expect(card("Required match")).toHaveTextContent("1 award left out of match: zero or not entered.");
    expect(screen.queryByText("Required match $0.00")).toBeNull();
  });

  it("renders the released rehearsal as financially closed without changing requested or paid money", () => {
    render(<GrantsAwardsReimbursementSection {...props()} />);
    expect(screen.getByText("Financially closed")).toBeInTheDocument();
    expect(screen.getByText("Closed with balance released")).toBeInTheDocument();
    expect(screen.getByText("Committed $105,000.00 ($95,000.00 released at closeout)")).toBeInTheDocument();
    expect(screen.getByText("Required match $50,000.00")).toBeInTheDocument();
    expect(screen.queryByText(/Recorded award ceilings: Unassessed/)).toBeNull();
    expect(screen.getByText(/Award limits do not authorize spending/)).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("$0.00");
    expect(screen.getByText("Uninvoiced $0.00")).toBeInTheDocument();
    expect(screen.getByText("Released balance $95,000.00")).toBeInTheDocument();
    expect(card("Requested")).toHaveTextContent("$105,000.00");
    expect(card("Requested")).toHaveTextContent("$45,000.00 across 1 rejected record");
    expect(screen.getByText("Requested $105,000.00")).toBeInTheDocument();
    expect(screen.getByText("Paid $105,000.00")).toBeInTheDocument();
    expect(screen.getByText("Outstanding $0.00")).toBeInTheDocument();
    expect(inline("0 active reimbursement")).toBeInTheDocument();
    expect(inline("0 fully reimbursed")).toBeInTheDocument();
    expect(inline("1 financially closed")).toBeInTheDocument();
    expect(screen.queryByText("Partially reimbursed")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Close remaining reimbursement/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review closed reimbursement records" })).toHaveAttribute("href", `/projects/${project.id}#project-invoices`);
    expect(card("Uninvoiced")).not.toHaveTextContent("still available to re-invoice");
  });

  it("retains active reimbursement and exact triage on a mixed open/closed stack", () => {
    const open = award({ id: "open-award", title: "Open award", spending_status: "active", awarded_amount: 10000, closure_basis: null, closed_at: null });
    const item = stack([award(), open], [...requests, invoice({ id: "open-request", funding_award_id: open.id, status: "submitted", amount: 3000 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.queryByText("Financially closed")).not.toBeInTheDocument();
    expect(screen.getByText("Reimbursement in flight")).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("$7,000.00");
    expect(screen.getByText("Requested $108,000.00")).toBeInTheDocument();
    expect(inline("1 active reimbursement")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check the pending request in Invoicing" })).toHaveAttribute("href", expect.stringContaining("focusInvoiceId=open-request"));
  });

  it("counts a project whose award has recorded terms, so the line adds up to every project", () => {
    const plain = stack([award({ spending_status: "active", closure_basis: null, closed_at: null })], []);
    const managed = stack([award({ id: "terms-award", spending_status: "active", closure_basis: null, closed_at: null,
      current_handoff_revision_id: "revision-1", latest_handoff_revision_id: "revision-1" })], []);
    const other = { ...managed, project: { id: "project-2", name: "Second project" } };
    const view = render(<GrantsAwardsReimbursementSection {...props(plain)} fundingProjectStacks={[plain, other]} fundingAwardsCount={2} />);
    expect(inline("1 not started")).toBeInTheDocument();
    expect(inline("1 not assessed")).toBeInTheDocument();
    view.rerender(<GrantsAwardsReimbursementSection {...props(stack())} />);
    expect(inline("1 financially closed")).toBeInTheDocument();
    expect(screen.queryByText("not assessed", { exact: false, selector: ".module-inline-item" })).toBeNull();
    // Counted under the label its row shows, though its open award is active too.
    const unverified = stack([award({ closure_basis: null }), award({ id: "open-award", spending_status: "active", closure_basis: null, closed_at: null })],
      [invoice({ id: "open-request", funding_award_id: "open-award", status: "submitted", amount: 3000 })]);
    view.rerender(<GrantsAwardsReimbursementSection {...props(unverified)} />);
    expect(inline("1 closure needs verification")).toBeInTheDocument();
    expect(inline("0 active reimbursement")).toBeInTheDocument();
  });

  it("does not count money paid on closed awards as progress against an untouched open award", () => {
    const item = stack([award(), award({ id: "open-award", spending_status: "active", awarded_amount: 10000 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("No reimbursement requests yet")).toBeInTheDocument();
    expect(inline("1 not started")).toBeInTheDocument();
    expect(inline("0 active reimbursement")).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("$10,000.00");
    expect(screen.getByText("Paid $105,000.00")).toBeInTheDocument();
  });

  it.each(["recorded_on_import", "unrecorded_legacy", null, undefined, "unknown_basis"])("keeps closed %s evidence uncertain", (closure_basis) => {
    render(<GrantsAwardsReimbursementSection {...props(stack([award({ closure_basis })]))} />);
    expect(screen.getByText("Closure needs verification")).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("Unassessed");
    expect(screen.getByText("Uninvoiced Unassessed")).toBeInTheDocument();
    expect(inline("0 fully reimbursed")).toBeInTheDocument();
    expect(inline("0 active reimbursement")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review closure records" })).toBeInTheDocument();
    expect(screen.queryByText("Financially closed")).not.toBeInTheDocument();
  });

  it.each([null, undefined, "not-a-date"])("requires a loaded valid close date (%s)", (closed_at) => {
    expect(summarizeGrantsReimbursement(stack([award({ closed_at })])).financiallyClosed).toBe(false);
    expect(summarizeGrantsReimbursement(stack([award({ closed_at })])).uninvoicedAwardAmount).toBeNaN();
  });

  it.each(["2026-12-12T01:00:00Z", "2026-12-13T01:00:00Z", "not-a-date"])("does not promote stale/incoherent reopen evidence (%s)", (reopened_at) => {
    expect(summarizeGrantsReimbursement(stack([award({ reopened_at })])).closureUnassessed).toBe(true);
  });

  it("allows an earlier reopen followed by a later financial close", () => {
    expect(summarizeGrantsReimbursement(stack([award({ reopened_at: "2026-12-11T01:00:00Z" })])).financiallyClosed).toBe(true);
  });

  it.each(["draft", "internal_review", "submitted", "approved_for_payment", "unrecognized"])("does not hide a %s request beneath a closure finding", (status) => {
    const result = summarizeGrantsReimbursement(stack([award()], [...requests, invoice({ id: "stray-request", status, amount: 0 })]));
    expect(result.financiallyClosed).toBe(false);
    expect(result.closureUnassessed).toBe(true);
    expect(result.uninvoicedAwardAmount).toBeNaN();
  });

  it("keeps retained money separate from released balances", () => {
    const item = stack([award()], [invoice({ retention_percent: 10 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("Closure needs verification")).toBeInTheDocument();
    expect(screen.getByText("Paid $94,500.00")).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("Unassessed");
    expect(screen.queryByText("Released balance $95,000.00")).not.toBeInTheDocument();
  });

  it.each([null, undefined, "bad", -1, 0])("does not invent a missing or invalid released figure (%s)", (closure_released_amount) => {
    const result = summarizeGrantsReimbursement(stack([award({ closure_released_amount })]));
    expect(result.financiallyClosed).toBe(true);
    expect(result.uninvoicedAwardAmount).toBe(0);
    expect(result.releasedAmount).toBeNull();
  });

  it("does not require released money to verify an earned full-coverage close", () => {
    const item = stack([award({ closure_basis: "earned_coverage", closure_released_amount: null })], [invoice({ amount: 200000 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("Financially closed")).toBeInTheDocument();
    expect(screen.queryByText(/^Released balance /)).not.toBeInTheDocument();
    expect(screen.getByText("Paid $200,000.00")).toBeInTheDocument();
  });

  it("leaves a reopened award available without treating its old basis as a current close", () => {
    const item = stack([award({ spending_status: "active" })]);
    expect(summarizeGrantsReimbursement(item).hasClosedAwards).toBe(false);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("Partially reimbursed")).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("$95,000.00");
    expect(inline("1 active reimbursement")).toBeInTheDocument();
    expect(screen.queryByText("Financially closed")).not.toBeInTheDocument();
  });

  it.each(["current_handoff_revision_id", "latest_handoff_revision_id"] as const)("preserves managed uncertainty when %s is loaded", (field) => {
    const item = stack([award({ [field]: "revision-1", currency_code: "CAD" })]);
    // A stale finite legacy total cannot authorize comparison of version-bound terms.
    expect(summarizeGrantsReimbursement({ ...item, summary: { ...item.summary, outstandingReimbursementAmount: 0 } }).financiallyClosed).toBe(false);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("See each award's reimbursements")).toBeInTheDocument();
    expect(screen.getByText("Check obligation dates in the award conditions")).toBeInTheDocument();
    expect(screen.queryByText("Next obligation date not recorded")).toBeNull();
    expect(screen.queryByText(/Check currency, cost year and award terms/)).toBeNull();
    if (field === "current_handoff_revision_id") {
      expect(screen.getByText("Committed CA$105,000.00 (CA$95,000.00 released at closeout)")).toBeInTheDocument();
      expect(screen.getByText("Required match CA$50,000.00")).toBeInTheDocument();
    } else {
      expect(screen.getByText(/^Recorded award ceilings Unassessed/)).toBeInTheDocument();
    }
    expect(card("Uninvoiced")).toHaveTextContent("Unassessed");
    expect(screen.queryByText("Financially closed")).not.toBeInTheDocument();
  });

  it("preserves mixed version-bound invoice uncertainty", () => {
    const item = stack([award()], [invoice({ award_handoff_revision_id: "revision-1", currency_code: "CAD" })]);
    const result = summarizeGrantsReimbursement(item);
    expect(result.financiallyClosed).toBe(false);
    expect(result.reimbursementStatus).toBe(item.summary.reimbursementStatus);
    expect(result.releasedAmount).toBeNull();
    // Even a caller carrying stale finite legacy totals cannot compare this invoice.
    expect(summarizeGrantsReimbursement({ ...item, summary: { ...item.summary, outstandingReimbursementAmount: 0 } }).financiallyClosed).toBe(false);
  });

  it("preserves withheld reimbursement figures when the invoice read is incomplete", () => {
    const item = stack();
    const result = summarizeGrantsReimbursement({ ...item, summary: {
      ...item.summary, reimbursementStatus: "unknown", reimbursementLabel: "Reimbursement totals withheld",
      reimbursementReason: "Synthetic incomplete read", outstandingReimbursementAmount: Number.NaN, uninvoicedAwardAmount: Number.NaN,
    } });
    expect(result.financiallyClosed).toBe(false);
    expect(result.reimbursementLabel).toBe("Reimbursement totals withheld");
    expect(result.uninvoicedAwardAmount).toBeNaN();
  });

  it("keeps an unverified closed award uncertain alongside an open award", () => {
    const item = stack([award({ closure_basis: "recorded_on_import" }), award({ id: "open-award", spending_status: "active", awarded_amount: 10000 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(screen.getByText("No reimbursement requests yet")).toBeInTheDocument();
    expect(card("Uninvoiced")).toHaveTextContent("Unassessed");
    expect(screen.getByText(/Other awards have unverified closure evidence/)).toBeInTheDocument();
  });

  it("retains per-award availability when an open award is overclaimed", () => {
    const item = stack([award(), award({ id: "over-award", spending_status: "active", awarded_amount: 1000 }), award({ id: "free-award", spending_status: "active", awarded_amount: 2000 })], [...requests, invoice({ id: "over-request", funding_award_id: "over-award", status: "submitted", amount: 5000 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} overClaimedAwardAmount={4000} overClaimedAwardCount={1} />);
    expect(card("Uninvoiced")).toHaveTextContent("$2,000.00");
    expect(card("Claimed above awards")).toHaveTextContent("$4,000.00");
  });

  it("does not invent a workspace balance when some awards have no loaded project stack", () => {
    render(<GrantsAwardsReimbursementSection {...props()} fundingAwardsCount={2} />);
    expect(card("Uninvoiced")).toHaveTextContent("Unassessed");
    expect(screen.getByText("Uninvoiced $0.00")).toBeInTheDocument();
  });

  it("withholds the composer for a closed stack even when an upstream queue targets it", () => {
    const input = props();
    input.reimbursementComposerStack = { project, awards: [award()], summary: { uninvoicedAwardAmount: 95000 }, nextObligationAward: null };
    render(<GrantsAwardsReimbursementSection {...input} />);
    expect(screen.queryByTestId("composer")).not.toBeInTheDocument();
  });

  it.each(["current_handoff_revision_id", "latest_handoff_revision_id"])(
    "passes retained award identity to a directly supplied composer for %s", (field) => {
      const retained = award({
        id: "retained-award", spending_status: "active", closure_basis: null, closed_at: null,
        closure_note: null, closure_released_amount: null, [field]: "revision-1",
      });
      const input = props(stack([retained], []));
      input.reimbursementComposerStack = { project, awards: [retained], summary: { uninvoicedAwardAmount: Number.NaN }, nextObligationAward: null };
      render(<GrantsAwardsReimbursementSection {...input} />);
      expect(within(screen.getByTestId("composer")).getByText("retained-award")).toHaveAttribute("data-managed", "true");
    }
  );

  it("filters closed awards and the closed default target out of a mixed composer", () => {
    const closed = award();
    const open = award({ id: "open-award", spending_status: "active", awarded_amount: 10000 });
    const input = props(stack([closed, open]));
    input.reimbursementComposerStack = { project, awards: [closed, open], summary: { uninvoicedAwardAmount: 105000 }, nextObligationAward: { id: closed.id } };
    render(<GrantsAwardsReimbursementSection {...input} />);
    expect(screen.getByTestId("composer")).toHaveTextContent("open-award");
    expect(screen.getByTestId("composer")).not.toHaveTextContent("closed-award");
    expect(screen.getByTestId("composer")).toHaveAttribute("data-default-award", "open-award");
  });
});

/**
 * Grants > Awards said "Start reimbursement packet", "Advance draft
 * reimbursement in billing triage" and "Record the first invoice against this
 * award" above three awards, named none of them, quoted the registry's own
 * sentence about an "interim default profile", and printed the same close-out
 * paragraph in every card.
 */
describe("the awards list speaks plainly", () => {
  const open = (id: string, title: string) =>
    award({ id, title, spending_status: "active", closure_basis: null, closed_at: null, closure_note: null, closure_released_amount: null });
  const other = { id: "project-2", name: "Cedar Flat synthetic paving" };

  function twoProjects(): Props {
    const first = stack([open("award-a", "Trail award")], []);
    const second = { ...stack([open("award-b", "Paving award")], []), project: other };
    return { ...props(first), fundingAwardsCount: 2, fundingProjectStacks: [first, second] };
  }

  it("says the close-out guidance once, however many awards are listed", () => {
    render(<GrantsAwardsReimbursementSection {...twoProjects()} />);
    expect(screen.getAllByText("Award close-out")).toHaveLength(2);
    expect(screen.getAllByText(/Keep the award open while the funder holds retention/)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Close out award" })).toHaveLength(2);
  });

  it("names what a new request is against", () => {
    const input = twoProjects();
    const [first] = input.fundingProjectStacks;
    input.reimbursementComposerStack = { project, awards: first.awards, summary: { uninvoicedAwardAmount: 200000 }, nextObligationAward: null };
    const view = render(<GrantsAwardsReimbursementSection {...input} />);
    expect(screen.getByTestId("composer")).toHaveAttribute("data-title", "New reimbursement request");
    expect(screen.getByTestId("composer")).toHaveAttribute("data-description", `Trail award, ${project.name}`);

    const both = [...first.awards, open("award-c", "Bridge award")];
    input.fundingProjectStacks = [stack(both, []), input.fundingProjectStacks[1]];
    input.reimbursementComposerStack = { project, awards: both, summary: { uninvoicedAwardAmount: 400000 }, nextObligationAward: null };
    view.rerender(<GrantsAwardsReimbursementSection {...input} />);
    expect(screen.getByTestId("composer")).toHaveAttribute("data-description", project.name);
  });

  it("marks the selected project with one word and no build notes", () => {
    const input = twoProjects();
    input.reimbursementComposerStack = { project, awards: input.fundingProjectStacks[0].awards, summary: { uninvoicedAwardAmount: 200000 }, nextObligationAward: null };
    input.reimbursementProfile = {
      profileId: "generic", profileName: "Synthetic general process", postureOptions: [], defaultPostureId: "", selection: "interim_unconfigured_default",
      interimDefaultReason: "no_profile_for_jurisdiction", submittedToHint: null,
    } as unknown as Props["reimbursementProfile"];
    const { container } = render(<GrantsAwardsReimbursementSection {...input} activeFocusedProjectId={project.id} />);
    const text = container.textContent ?? "";
    for (const phrase of ["workspace priority", "pre-targeted", "command board", "packet", "postures", "interim default", "billing triage", "this award"]) {
      expect(text, phrase).not.toContain(phrase);
    }
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(container.querySelector("#grants-reimbursement-composer")?.className).toContain("ring-2");
    expect(screen.getByText("OpenPlan has no reimbursement process for where this workspace works yet, so stages follow Synthetic general process.")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Start a reimbursement request" })).toHaveLength(2);
  });

  it("gives someone who cannot write a request a place to look, not a task", () => {
    render(<GrantsAwardsReimbursementSection {...twoProjects()} canWriteInvoices={false} />);
    expect(screen.queryByRole("link", { name: "Start a reimbursement request" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "View reimbursement requests" })).toHaveLength(2);
  });
});

describe("Grants award project counts", () => {
  it.each([1, 2])("labels %i projects without implementation terms", (count) => {
    const input = props();
    if (count === 2) {
      const secondProject = { id: "project-2", name: "Second synthetic project" };
      input.fundingProjectStacks.push({
        ...stack([award({ id: "second-award", project_id: secondProject.id, projects: secondProject })], []), project: secondProject,
      });
      input.fundingAwardsCount = 2;
    }
    const { container } = render(<GrantsAwardsReimbursementSection {...input} />);
    const header = container.querySelector<HTMLElement>("#grants-awards-reimbursement > .module-section-header")!;
    expect(within(header).getByText(`${count} project${count === 1 ? "" : "s"}`)).toBeInTheDocument();
    expect(header).not.toHaveTextContent("stacks");
  });

  it("shows no recorded awards only after an empty award read", () => {
    const input = props(stack([], []));
    input.fundingProjectStacks = [];
    render(<GrantsAwardsReimbursementSection {...input} />);
    expect(screen.getByText("0 projects")).toBeInTheDocument();
    expect(screen.getByText("No recorded awards yet", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Record an award on a project's Funding tab to track its requests, invoices and obligation dates here.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Choose a project" })).toHaveAttribute("href", "/projects");
    expect(screen.queryByText("Projects unavailable")).toBeNull();
  });

  it("keeps an unavailable project summary distinct from no recorded awards", () => {
    const input = props();
    input.fundingProjectStacks = [];
    render(<GrantsAwardsReimbursementSection {...input} />);
    expect(card("Award records").querySelector(".module-summary-value")).toHaveTextContent("1");
    expect(screen.getByText("Projects unavailable")).toBeInTheDocument();
    expect(screen.getByText("Project award summaries unavailable", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Award records exist, but their project summaries are unavailable in this view.")).toBeInTheDocument();
    expect(screen.queryByText("No recorded awards yet")).toBeNull();
    expect(screen.queryByText("0 projects")).toBeNull();
  });

  const open = { spending_status: "active", closure_basis: null, closed_at: null, closure_released_amount: null };
  const terms = (state: string, currency_code: string | null) => ({
    ...open, current_handoff_revision_id: "revision-1", latest_handoff_revision_id: "revision-1", currency_code, current_terms: { state },
  });

  it("adds the awards that share a currency and names each one left out", () => {
    const item = stack([
      award({ ...terms("source_confirmed", "USD"), id: "with-terms", awarded_amount: "100000.00", match_amount: "10000.00" }),
      award({ ...open, id: "plain", awarded_amount: "50000.00", match_amount: "5000.00" }),
      award({ ...terms("source_confirmed", null), id: "no-currency", awarded_amount: "7000.00", match_amount: "0.00" }),
      award({ ...terms("rescinded", "USD"), id: "rescinded", title: "Rescinded award", awarded_amount: "900000.00", match_amount: "0.00" }),
    ], [invoice({ funding_award_id: "plain", amount: 20000, net_amount: 20000 })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} reimbursementComposerStack={item} />);
    for (const [label, total] of [["Committed dollars", "$150,000.00"], ["Uninvoiced", "$130,000.00"]]) {
      expect(card(label).querySelector(".module-summary-value")).toHaveTextContent(new RegExp(`^${total.replace(/[$.]/g, "\\$&")}$`));
      expect(card(label)).toHaveTextContent("1 award left out: rescinded by the funder.");
      expect(card(label)).toHaveTextContent("1 award left out: no currency in current award terms.");
    }
    expect(card("Required match")).toHaveTextContent("$15,000.00");
    expect(screen.getByText("1 rescinded")).toBeInTheDocument();
    expect(within(screen.getByTestId("composer")).queryByText("rescinded")).toBeNull();
  });

  it("names the missing comparison without changing the assessment", () => {
    expect(buildProjectFundingStackSummary(null, [award(terms("source_confirmed", "USD"))])).toMatchObject({
      status: "unknown", reason: "To compare awards with the funding target, confirm the target currency and which costs it covers.",
      reimbursementStatus: "unknown",
    });
  });

  it("totals requests by currency, names one it cannot add, and agrees with the invoicing register", () => {
    const bound = { award_handoff_revision_id: "revision-1", funding_award_id: "with-terms" };
    const linked = [
      invoice({ id: "ordinary", funding_award_id: "plain", status: "submitted", amount: "20000.10", net_amount: "20000.10" }),
      invoice({ ...bound, id: "bound-paid", currency_code: "USD", amount: "1000.00", retention_amount: "50.00", net_amount: "950.00" }),
      invoice({ ...bound, id: "bound-cad", currency_code: "CAD", status: "submitted", amount: "300.00", net_amount: "300.00" }),
      invoice({ ...bound, id: "bad", currency_code: "USD", status: "submitted", amount: "80.00", net_amount: "70.00" }),
      invoice({ ...bound, id: "refused", currency_code: "USD", status: "rejected", amount: "9.00", net_amount: "9.00" }),
    ];
    const item = stack([award({ ...terms("source_confirmed", "USD"), id: "with-terms" }), award({ ...open, id: "plain" })], linked);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    const figures = { requested: "CA$300.00 and $20,950.10", paid: "CA$0.00 and $950.00", outstanding: "CA$300.00 and $20,000.10" };
    expect(card("Requested").querySelector(".module-summary-value")).toHaveTextContent(figures.requested);
    expect(screen.getAllByText(/Award limits do not authorize spending/)).toHaveLength(1);
    expect(screen.queryByText(/^Recorded award ceilings:/)).toBeNull();
    expect(card("Requested")).toHaveTextContent("1 request left out: amount missing or not valid.");
    expect(card("Requested")).toHaveTextContent("CA$0.00 and $9.00 across 1 rejected record");
    expect(inline(`${figures.paid} paid`)).toBeInTheDocument();
    expect(inline(`${figures.outstanding} outstanding`)).toBeInTheDocument();
    expect(screen.getByText(`Requested ${figures.requested}`)).toBeInTheDocument();
    expect(screen.getByText(`Paid ${figures.paid}`)).toBeInTheDocument();
    expect(screen.getByText(`Outstanding ${figures.outstanding}`)).toBeInTheDocument();
    for (const figure of ["requested", "paid", "outstanding"] as const) {
      expect(registerFigures(linked, figure, item.awards).join(" and ")).toBe(figures[figure]);
    }
    expect(registerFigureNotes(linked, item.awards)).toContain("1 request left out: amount missing or not valid.");
  });

  it("leaves a request recorded before its award's terms out of the totals, and says so", () => {
    const item = stack([award({ ...terms("source_confirmed", "CAD"), id: "with-terms" })], [invoice({ funding_award_id: "with-terms", status: "submitted", amount: "300.00", net_amount: "300.00" })]);
    render(<GrantsAwardsReimbursementSection {...props(item)} />);
    expect(card("Requested")).toHaveTextContent("1 request left out: no award terms or currency to add it under.");
    expect(inline("Unassessed outstanding")).toBeInTheDocument();
    expect(screen.getByText("Outstanding Unassessed")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("$300.00");
  });

  it("shows a rescinded award as rescinded and does not offer to close it out", () => {
    const view = render(<GrantsAwardsReimbursementSection {...props(stack([award(terms("rescinded", "USD"))], []))} />);
    expect(screen.getByText("Rescinded by the funder")).toBeInTheDocument();
    expect(screen.getByText("No obligation dates to check. All awards were rescinded.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /close out award/i })).toBeNull();
    view.rerender(<GrantsAwardsReimbursementSection {...props(stack([award(terms("source_confirmed", "USD"))], []))} />);
    expect(screen.queryByText("Rescinded by the funder")).toBeNull();
    expect(screen.getByRole("button", { name: /close out award/i })).toBeInTheDocument();
  });
});
