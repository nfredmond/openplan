import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/invoicing/invoice-status-advance-button", () => ({ InvoiceStatusAdvanceButton: () => null }));
vi.mock("@/components/invoicing/invoice-funding-award-linker", () => ({ InvoiceFundingAwardLinker: () => null }));
vi.mock("@/components/invoicing/invoice-triage-link-copy", () => ({ InvoiceTriageLinkCopy: () => null }));
vi.mock("@/components/projects/project-funding-profile-editor", () => ({ ProjectFundingProfileEditor: () => null }));
vi.mock("@/components/projects/project-funding-award-creator", () => ({ ProjectFundingAwardCreator: () => null }));

import { ProjectFundingPanel } from "@/app/(app)/projects/[projectId]/_components/project-funding-panel";
import { ProjectInvoiceRegister } from "@/app/(app)/projects/[projectId]/_components/project-invoice-register";
import { buildProjectTimelineItems } from "@/app/(app)/projects/[projectId]/_components/_timeline";
import { GrantsReimbursementTriageSection } from "@/components/grants/grants-reimbursement-triage-section";
import { InvoiceRegisterAmounts } from "@/components/invoicing/invoice-register-amounts";
import { requestsLeftOutText, requestTotalsText } from "@/lib/grants/reimbursement-summary";
import { summarizeBillingInvoiceRecords } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";

/**
 * A request for 300.00 under Canadian terms was totalled as CA$300.00 and
 * listed as $300.00: the rows never passed its currency to the formatter.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixture rows mirror the pages' loose row types
type Loose = any;

const LEFT_OUT = "1 request left out: no award terms or currency to add it under.";
const NOT_KNOWN = "Amount not known: award terms or currency missing";
const managedAward = { id: "award-1", title: "Rail grant", project_id: "project-1", awarded_amount: "900.00", match_amount: "0", currency_code: "CAD", latest_handoff_revision_id: "terms-1", current_handoff_revision_id: "terms-1", updated_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z", spending_status: "active", opportunity: null, program: null };
const ordinaryAward = { ...managedAward, currency_code: null, latest_handoff_revision_id: null, current_handoff_revision_id: null };
const request = {
  id: "request-1", invoice_number: "REQ-1", project_id: "project-1", funding_award_id: "award-1", status: "submitted", billing_basis: "time_and_materials",
  supporting_docs_status: "complete", submitted_to: null, invoice_date: null, due_date: null, notes: "Quarter one", caltrans_posture: "local_agency_consulting",
  created_at: "2026-12-01T00:00:00Z", amount: "300.00", retention_percent: "0", retention_amount: "0.00", net_amount: "300.00",
  award_handoff_revision_id: "terms-1", handoff_applicable_revision_id: null, currency_code: "CAD",
};

afterEach(cleanup);

/** What each list prints for one request, and whether the register knows its amount. */
function printed(invoice: typeof request | Loose, award: Loose) {
  const row = { ...invoice, fundingAward: award }, rows = [row];
  const text = (view: { container: HTMLElement }) => { const value = (view.container.textContent ?? "").replace(/\s/g, " "); cleanup(); return value; };
  const queue = text(render(<GrantsReimbursementTriageSection {...({
    reimbursementPriorityQueue: [{ record: row, reason: "submitted", isExactRelink: false }], awardLinkedInvoicesCount: 1, overdueLinkedInvoiceCount: 0,
    draftLinkedInvoiceCount: 0, inFlightLinkedInvoiceCount: 1, exactRelinkReadyCount: 0, fundingAwardById: new Map(award ? [[award.id, award]] : []), projectNameById: new Map(),
    fundingInvoices: rows, fundingAwardProjectRows: [], fundingAwardOptions: [], activeFocusedInvoiceId: null, activeRelinkedInvoiceId: null, workspaceId: "workspace-1",
    workspaceCalendar: null, canWriteInvoices: false, reimbursementCommandCallout: null,
  } as unknown as ComponentProps<typeof GrantsReimbursementTriageSection>)} />));
  const register = text(render(<InvoiceRegisterAmounts invoice={row} award={award ?? undefined} />));
  const [item] = buildProjectTimelineItems({
    milestones: [], submittals: [], projectInvoices: rows, deliverables: [], risks: [], issues: [], decisions: [], meetings: [], recentRuns: [], citedModelRuns: [], citedCountyRuns: [], recentGateDecisions: [],
  } as unknown as Parameters<typeof buildProjectTimelineItems>[0]);
  render(<ProjectInvoiceRegister invoiceSummary={summarizeBillingInvoiceRecords(rows)} projectInvoicesPending={false} projectInvoices={rows as Loose} prioritizedProjectInvoices={rows as Loose} />);
  const totals = screen.getByText(/^Outstanding/).parentElement!.textContent;
  const project = within(document.getElementById(`project-invoice-${row.id}`)!).getByText(/\$|not known/i, { selector: ".module-record-stamp" }).textContent!;
  cleanup();
  return { queue, project, totals, timeline: item.description, register };
}

function fundingTab(invoice: Loose, award: Loose) {
  const summary = buildProjectFundingStackSummary(null, [award], [] as Loose, [invoice]);
  render(<ProjectFundingPanel calendar={null} timeZone="UTC" projectId="project-1" workspaceId="workspace-1" canWriteAwards={false} projectFundingProfile={null} projectFundingProfilePending={false}
    fundingAwardsPending={false} fundingOpportunitiesPending={false} fundingAwards={[award]} fundingOpportunities={[]} fundingStackSummary={summary} fundingNeedAmount={null}
    committedFundingAmount={0} committedMatchAmount={0} likelyFundingAmount={0} remainingFundingGap={0} awardWatchCount={0} nextObligationAward={null} pursueFundingCount={0} monitorFundingCount={0}
    skipFundingCount={0} openFundingCount={0} invoiceSummaryByFundingAwardId={new Map([[award.id, summarizeBillingInvoiceRecords([invoice])]])} invoiceRecordsByFundingAwardId={new Map([[award.id, [invoice]]])}
    unlinkedProjectInvoices={[]} unlinkedProjectInvoiceSummary={summarizeBillingInvoiceRecords([])} comparisonBackedFundingReport={null} {...({} as Loose)} />);
  return { tab: screen.getByText("REQ-1").closest(".rounded-\\[0\\.5rem\\]")!.textContent!, linkedTotal: screen.getByText(/linked invoice record/).textContent };
}

describe("a reimbursement request in a list", () => {
  it("shows the currency of its own award terms, as its total does", () => {
    const shown = printed(request, managedAward);
    expect(requestTotalsText([request], "outstanding", [managedAward])).toBe("CA$300.00");
    expect(shown.queue).toContain("CA$300.00");
    expect(shown.queue).toContain("Net CA$300.00");
    expect(shown.project).toBe("CA$300.00");
    expect(shown.timeline).toBe("CA$300.00 net");
    expect(shown.register).toContain("Net CAD 300.00");
    expect(fundingTab({ ...request, retention_amount: "30.00", net_amount: "270.00" }, managedAward).tab).toMatch(/CA\$270\.00.*Gross CA\$300\.00 · Retention CA\$30\.00/);
    // No list also prints it as United States dollars.
    for (const text of [shown.queue, shown.project, shown.timeline]) expect(text.replaceAll("CA$300.00", "")).not.toContain("$300.00");
  });

  it.each([
    ["no currency", { currency_code: null }, managedAward],
    ["a currency OpenPlan does not know", { currency_code: "dollars" }, managedAward],
    ["a currency and no terms", { award_handoff_revision_id: null }, managedAward],
    ["no terms on an award that has them", { award_handoff_revision_id: null, currency_code: null }, managedAward],
    ["an award that could not be read", { award_handoff_revision_id: null, currency_code: null }, null],
  ])("shows no amount, and says why, with %s", (_label, change, award) => {
    const invoice = { ...request, ...change }, shown = printed(invoice, award);
    expect(shown.queue).toContain(NOT_KNOWN);
    expect(shown.project).toBe(NOT_KNOWN);
    // The card's own total leaves the request out, by the same rule.
    expect(shown.totals).toContain("Outstanding Unassessed");
    expect(shown.totals).toContain(LEFT_OUT);
    expect(requestsLeftOutText([invoice], [award])).toBe(LEFT_OUT);
    expect(shown.timeline).toBe(NOT_KNOWN);
    expect(shown.register).toContain("Net not known");
    for (const [name, text] of Object.entries(shown)) expect(text, name).not.toContain("300.00");
    if (award) { const { tab, linkedTotal } = fundingTab(invoice, award); expect(tab).toContain(NOT_KNOWN); expect(linkedTotal).toContain(`totaling Unassessed net requested. ${LEFT_OUT}`); expect(tab).not.toContain("300.00"); }
  });

  it.each([["on an ordinary award", request.funding_award_id, ordinaryAward], ["with no award", null, null]])("stays in dollars %s", (_label, awardId, award) => {
    const shown = printed({ ...request, funding_award_id: awardId, award_handoff_revision_id: null, currency_code: null }, award);
    expect(shown.project).toBe("$300.00");
    expect(shown.totals).toContain("Outstanding $300.00");
    expect(shown.totals).not.toContain("left out");
    expect(shown.timeline).toBe("$300.00 net");
    expect(shown.queue).toContain("Net $300.00");
    expect(shown.register).toContain("$300.00");
    expect(shown.queue).not.toContain("not known");
  });

  // The column has a database default of 0, and an ordinary request's total never reads it.
  it.each([
    ["left at its default of 0", { net_amount: "0.00" }],
    ["recorded", { net_amount: "90.00" }],
    ["left at 0 with retention kept as a percentage", { net_amount: "0.00", retention_amount: "0.00", retention_percent: "10.00" }],
  ])("shows an ordinary request the net its total adds, with the stored net %s", (_label, change) => {
    const invoice = { ...request, amount: "100.00", retention_amount: "10.00", award_handoff_revision_id: null, currency_code: null, ...change };
    expect(requestTotalsText([invoice], "outstanding", [ordinaryAward])).toBe("$90.00");
    const shown = printed(invoice, ordinaryAward);
    expect(shown.project).toBe("$90.00");
    expect(shown.totals).toContain("Outstanding $90.00");
    expect(shown.timeline).toBe("$90.00 net");
    expect(shown.queue).toContain("Net $90.00");
    expect(shown.register).toBe("$90.00Gross $100.00 · Retention $10.00");
    const { tab, linkedTotal } = fundingTab(invoice, ordinaryAward);
    expect(tab).toMatch(/\$90\.00.*Gross \$100\.00 · Retention \$10\.00/);
    expect(linkedTotal).toContain("totaling $90.00");
  });

  it("keeps the net recorded with a request's award terms, and leaves it out of a total it does not add up to", () => {
    const invoice = { ...request, amount: "100.00", retention_amount: "10.00", net_amount: "0.00" }, shown = printed(invoice, managedAward);
    expect(shown.project).toBe("CA$0.00");
    expect(shown.register).toContain("Net CAD 0.00");
    expect(shown.totals).toContain("1 request left out: amount missing or not valid.");
  });
});
