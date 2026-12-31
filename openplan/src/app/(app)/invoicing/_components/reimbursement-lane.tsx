import { DepositRegisterRow } from "@/components/invoicing/request-deposits";
import { costMoney } from "@/lib/invoicing/request-costs";
import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { REQUEST_RECEIPT_COLUMNS, isOrdinaryUsdRequest, currentReceipts, depositReferenceTotals } from "@/lib/invoicing/invoice-records";
import { requestCurrency } from "@/lib/grants/award-currency";
import { CURRENT_TERMS_SELECT } from "@/lib/grants/award-handoff";
import { MILESTONE_AWARD_SELECT, withAwardObligation } from "@/lib/projects/award-obligation";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { isDeadlinePast, isInvoiceOverdue } from "@/lib/work/deadlines";
import { InvoiceRegisterAmounts } from "@/components/invoicing/invoice-register-amounts";
import Link from "next/link";
import { InvoiceTriageLinkCopy } from "@/components/invoicing/invoice-triage-link-copy";
import { InvoiceFundingAwardLinker } from "@/components/invoicing/invoice-funding-award-linker";
import { InvoiceRecordComposer } from "@/components/invoicing/invoice-record-composer";
import { RequestCosts } from "@/components/invoicing/request-costs";
import { InvoiceRequestEditor } from "@/components/invoicing/invoice-request-editor";
import { InvoiceStatusAdvanceButton } from "@/components/invoicing/invoice-status-advance-button";
import { RegisterWithNotice } from "@/components/invoicing/register-with-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  buildBillingInvoicePriorityQueue,
  classifyBillingInvoiceAwardSuggestion,
  invoiceAwardOption,
  filterBillingInvoiceRecordsByLinkage,
  filterBillingInvoiceRecordsByOverdueStatus,
  resolveExactBillingInvoiceAwardMatch,
  type BillingInvoiceOverdueFilter,
  type BillingInvoiceLinkageFilter,
  summarizeAwardSubstantiation,
  summarizeBillingInvoiceLinkage,
  summarizeBillingInvoiceRecords,
  type FundingAwardSubstantiationMilestoneLike,
  type FundingAwardSubstantiationSubmittalLike,
  type FundingAwardSubstantiationSummary,
  type ManagedAwardOccurrence,
} from "@/lib/invoicing/invoice-records";
import {
  interimDefaultNotice,
  postureLabel,
  resolveReimbursementProfile,
} from "@/lib/invoicing/reimbursement-profile-binding";
import { reimbursementProfileRegistry } from "@/lib/invoicing/reimbursement-profiles";
import { requestCostsBeforeObligation } from "@/lib/invoicing/request-dates";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { buildInvoicingHref, buildInvoiceTriageHref } from "@/lib/invoicing/triage-links";
import { buildFocusedInvoiceHref } from "@/lib/operations/grants-links";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";
import { createClient } from "@/lib/supabase/server";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { parseWorkspaceHomeGeography, resolveJurisdiction } from "@/lib/workspaces/home-geography";
import {
  billingRowNoticeClass,
  billingRowRiskState,
  requestCount,
  describeAwardSubstantiation,
  formatCurrency,
  insetClass,
  looksLikePendingSchema,
  normalizeFocusedInvoiceId,
  normalizeInvoiceLinkageFilter,
  normalizeInvoiceOverdueFilter,
  normalizeJoin,
  normalizeProjectFilterId,
  normalizeRelinkedInvoiceId,
  panelClass,
  registerFigureNotes,
  registerFigures,
  rejectedFigure,
  substantiationReadinessLabel,
  sentenceCase,
  toneForInvoiceStatus,
  toneForSubstantiationReadiness,
  toneForSupportingDocs,
  type FundingAwardListRow,
  type InvoiceRegisterRow,
  resubmissionInvoiceNumber,
} from "./invoicing-page-helpers";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";

/**
 * The reimbursement direction of the invoicing module: this agency invoicing
 * ITS FUNDERS for grant reimbursement (billing_invoice_records). Extracted
 * mechanically from the invoicing page when the receivables direction landed;
 * behavior is unchanged from the pre-split register body.
 */
export async function ReimbursementLane({
  owner,
  workspaceId,
  canWriteInvoices,
  resolvedParams,
}: {
  owner?: string;
  workspaceId: string;
  canWriteInvoices: boolean;
  resolvedParams: Record<string, string | string[] | undefined>;
}) {
  const linkageFilter = normalizeInvoiceLinkageFilter(resolvedParams.linkage);
  const overdueFilter = normalizeInvoiceOverdueFilter(resolvedParams.overdue);
  const requestedProjectFilterId = normalizeProjectFilterId(resolvedParams.projectId);
  const requestedFocusedInvoiceId = normalizeFocusedInvoiceId(resolvedParams.focusInvoiceId);
  const requestedRelinkedInvoiceId = normalizeRelinkedInvoiceId(resolvedParams.relinkedInvoiceId);

  const supabase = await createClient();

  // caltrans_posture stays selected as the legacy read fallback for rows that
  // predate the reimbursement-profile backfill (20260727000009).
  const invoiceRegisterSelectLegacy =
    `id, project_id, funding_award_id, invoice_number, consultant_name, billing_basis, status, period_start, period_end, invoice_date, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, original_terms:funding_award_handoff_revisions!award_handoff_revision_id(sequence), applicable_terms:funding_award_handoff_revisions!handoff_applicable_revision_id(sequence), supporting_docs_status, submitted_to, caltrans_posture, notes, over_ceiling_note, created_at, updated_at, funding_awards(id, title), ${REQUEST_RECEIPT_COLUMNS}`;
  const invoiceRegisterSelect = invoiceRegisterSelectLegacy.replace(
    "caltrans_posture,",
    "caltrans_posture, reimbursement_profile_id, reimbursement_posture, reimbursement_profile_selection, paid_date, rejection_reason, resubmits_invoice_id,"
  );

  // Cast to one loose shape: the two select strings would otherwise infer
  // different structural types, and this codebase's Supabase reads are cast
  // deliberately (clients are untyped by convention).
  type InvoiceRegisterQueryResult = { count:number|null; data: unknown[] | null; error: { message?: string } | null };

  const readInvoiceRegister = async () => {
    const read = (await supabase
      .from("billing_invoice_records")
      .select(invoiceRegisterSelect,{count:"exact"})
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })) as InvoiceRegisterQueryResult;
    if (!read.error || !looksLikePendingSchema(read.error.message)) return { ...read, paidDateSelected: true };
    // A database that has the register but not the profile columns yet still
    // gets its register; rows from this path simply carry no profile fields.
    const legacy = (await supabase
      .from("billing_invoice_records")
      .select(invoiceRegisterSelectLegacy,{count:"exact"})
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })) as InvoiceRegisterQueryResult;
    return { ...legacy, paidDateSelected: false };
  };

  // None of these needs another's answer, so the page waits for the slowest
  // one instead of the sum. Each failure is still classified on its own below.
  const [
    workspaceGeographyRead,
    calendar,
    workspaceProjectsResult,
    fundingAwardsResult,
    invoiceRecordsResult,
  ] = await Promise.all([
    supabase
      .from("workspaces")
      .select("home_geography_source, home_geography_kind, home_geography_ref, home_country_code, home_subdivision_code")
      .eq("id", workspaceId)
      .maybeSingle(),
    loadWorkspaceCalendar(supabase, workspaceId),
    supabase
      .from("projects")
      .select("id, name, status, delivery_phase")
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false }),
    supabase
      .from("funding_awards")
      .select(`id, project_id, title, spending_status, closure_basis, current_handoff_revision_id, latest_handoff_revision_id, currency_code, obligated_on, ${CURRENT_TERMS_SELECT}`, { count: "exact" })
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false }),
    readInvoiceRegister(),
  ]);

  // Which reimbursement profile governs this workspace's register: its own
  // home geography when a registered profile covers it, otherwise the labeled
  // interim default. A failed geography read (columns pending on an older
  // deployment) resolves as "jurisdiction unknown" — a disclosed fallback,
  // never a guess.
  const workspaceCalendar = verifiedCalendar(calendar);

  const reimbursementProfileResolution = resolveReimbursementProfile({
    workspaceJurisdiction: resolveJurisdiction(
      parseWorkspaceHomeGeography(workspaceGeographyRead.error ? null : workspaceGeographyRead.data)
    ),
  });
  const reimbursementProfile =
    reimbursementProfileResolution.kind === "resolved" ? reimbursementProfileResolution.binding : null;
  const profileNotice = interimDefaultNotice(reimbursementProfile);

  // Every read below that can fail without a truer classification of its own is
  // registered here, so an outage arrives on screen as an outage. On this lane
  // the alternative is specific and bad: a failed register read renders "No
  // invoice records recorded yet for this workspace" and a $0 outstanding
  // balance — an agency told it is owed nothing by its funder because a query
  // broke. Pending-schema failures are classified FIRST and stay out of this
  // log, because "apply the migration" is a truer thing to say than "could not
  // be read".
  const reads = new ReadFailureLog();

  reads.check("this workspace's projects", workspaceProjectsResult);

  const registerRows = invoiceRecordsResult.data;
  const registerError = invoiceRecordsResult.error ??
    (!Array.isArray(registerRows) || invoiceRecordsResult.count !== registerRows.length ||
      !hasValidReceiptHistories(registerRows, { paidDateSelected: invoiceRecordsResult.paidDateSelected })
      ? { message: "Complete invoice register unavailable. No partial totals are presented." }
      : null);
  const invoiceRegisterPending = looksLikePendingSchema(registerError?.message);
  const fundingAwardsPending = looksLikePendingSchema(fundingAwardsResult.error?.message);
  // One returned row cannot establish a unique match if the server capped the list.
  const awardReadError = fundingAwardsResult.error ??
    (!Array.isArray(fundingAwardsResult.data) || fundingAwardsResult.count !== fundingAwardsResult.data.length
      ? { message: "The full list of funding awards could not be read." }
      : null);
  const fundingAwardsUnavailable = Boolean(awardReadError);
  // Classified first, collected second: whatever is left after the pending-schema
  // check is a read that failed for a reason this page cannot name, and the
  // register is the one whose emptiness would be read as money.
  const invoiceRegisterUnreadable =
    !invoiceRegisterPending &&
    reads.check("this workspace's reimbursement invoice register", { error: registerError });
  if (!fundingAwardsPending) {
    reads.check("this workspace's funding awards", { error: awardReadError });
  }
  /**
   * Everything derived from the register — the totals, the linkage split, the
   * priority queue, the filter counts — is suppressed under either of these,
   * because each of those numbers is a statement about reimbursement posture
   * that an empty array cannot support.
   */
  const invoiceRegisterUnavailable = invoiceRegisterPending || invoiceRegisterUnreadable;
  const workspaceFundingAwards = fundingAwardsUnavailable ? [] : ((fundingAwardsResult.data ?? []) as FundingAwardListRow[]);
  const fundingAwardOptions = workspaceFundingAwards.map(invoiceAwardOption);
  const invoiceRecords = invoiceRegisterUnavailable
    ? []
    : ((registerRows ?? []) as InvoiceRegisterRow[]).map((invoice) => ({
        ...invoice,
        fundingAward: normalizeJoin(invoice.funding_awards),
      }));
  const referenceTotals = depositReferenceTotals(invoiceRecords);
  const substantiationAwardIds = workspaceFundingAwards.map((award) => award.id);
  const substantiationAwardProjectIds = Array.from(
    new Set(
      workspaceFundingAwards
        .map((award) => award.project_id)
        .filter((projectId): projectId is string => Boolean(projectId))
    )
  );
  // An award's only support can sit past the server's row limit, so each of
  // these reads every page or fails and shows no badge.
  const [awardMilestonesResult, awardSubmittalsResult, fulfillment] = await Promise.all([
    readEveryPageByIds<FundingAwardSubstantiationMilestoneLike>(
      substantiationAwardIds,
      (batch, from, to) =>
        supabase
          .from("active_project_milestones")
          .select(`funding_award_id, milestone_type, status, ${MILESTONE_AWARD_SELECT}`)
          .in("funding_award_id", batch)
          .order("id", { ascending: true })
          .range(from, to),
      "The award milestones could not be read to the end."
    ),
    readEveryPageByIds<FundingAwardSubstantiationSubmittalLike>(
      substantiationAwardProjectIds,
      (batch, from, to) =>
        supabase
          .from("project_submittals")
          .select("project_id, funding_award_id, submitted_at")
          .in("project_id", batch)
          .order("id", { ascending: true })
          .range(from, to),
      "The project submittals could not be read to the end."
    ),
    readEveryPageByIds<ManagedAwardOccurrence>(
      substantiationAwardIds,
      (batch, from, to) =>
        supabase
          .from("funding_award_handoff_fulfillment")
          .select("award_id, revision_id, submittal_status, submitted_at, fulfillment_evidence, milestone_status, actual_date")
          .in("award_id", batch)
          .order("id", { ascending: true })
          .range(from, to),
      "Complete managed fulfillment set unavailable. Fulfillment is unassessed, not absent."
    ),
  ]);
  const awardSubstantiationPending =
    looksLikePendingSchema(awardMilestonesResult.error?.message) ||
    looksLikePendingSchema(awardSubmittalsResult.error?.message);
  if (!awardSubstantiationPending) {
    reads.check("award milestone substantiation", awardMilestonesResult);
    reads.check("award submittal substantiation", awardSubmittalsResult);
  }
  const awardSubstantiationAvailable =
    !awardSubstantiationPending && !awardMilestonesResult.error && !awardSubmittalsResult.error;
  reads.check("managed award fulfillment",fulfillment);
  const awardSubstantiation = awardSubstantiationAvailable
    ? summarizeAwardSubstantiation({
        awards: workspaceFundingAwards,
        managedOccurrences: fulfillment.data ?? undefined,
        milestones: (awardMilestonesResult.data ?? []).map(withAwardObligation),
        submittals: awardSubmittalsResult.data ?? [],
      })
    : new Map<string, FundingAwardSubstantiationSummary>();
  const now = new Date();
  const invoiceSummary = summarizeBillingInvoiceRecords(invoiceRecords, now, calendar);
  const invoiceLinkageSummary = summarizeBillingInvoiceLinkage(invoiceRecords, now, calendar);
  // Only ordinary dollar requests can be totaled without an award to verify their terms.
  const unlinkedAmount = (amount: number) => Number.isFinite(amount)
    ? formatCurrency(amount)
    : "Check the currency and award terms before totaling these requests.";
  const workspaceProjects = (workspaceProjectsResult.data ?? []) as Array<{
    id: string;
    name: string;
    status: string;
    delivery_phase: string | null;
  }>;
  const projectNameById = new Map(workspaceProjects.map((project) => [project.id, project.name]));
  // "Resubmit" on a rejected request opens this page's composer prefilled with
  // the next number and linked to the request it replaces. Only a rejected
  // request on an award that still stands, with no resubmission yet, qualifies;
  // anything else leaves the composer empty.
  const resubmittedIds = new Set(invoiceRecords.map((invoice) => invoice.resubmits_invoice_id).filter(Boolean));
  const rescindedAwardIds = new Set(fundingAwardOptions.filter((award) => award.rescinded).map((award) => award.id));
  const canResubmit = (invoice: (typeof invoiceRecords)[number]) =>
    invoice.status === "rejected" &&
    Boolean(invoice.funding_award_id) &&
    !rescindedAwardIds.has(invoice.funding_award_id ?? "") &&
    !resubmittedIds.has(invoice.id);
  const requestedResubmitId = typeof resolvedParams.resubmit === "string" ? resolvedParams.resubmit : null;
  const resubmitSource =
    invoiceRecords.find((invoice) => invoice.id === requestedResubmitId && canResubmit(invoice)) ?? null;
  const invoiceNumberById = new Map(invoiceRecords.map((invoice) => [invoice.id, invoice.invoice_number]));
  const activeProjectFilterId = requestedProjectFilterId && projectNameById.has(requestedProjectFilterId) ? requestedProjectFilterId : null;
  const activeProjectFilterName = activeProjectFilterId ? projectNameById.get(activeProjectFilterId) ?? activeProjectFilterId : null;
  const registerScopedInvoiceRecords = activeProjectFilterId
    ? invoiceRecords.filter((invoice) => invoice.project_id === activeProjectFilterId)
    : invoiceRecords;
  const registerScopedInvoiceSummary = summarizeBillingInvoiceRecords(registerScopedInvoiceRecords, now, calendar);
  const registerScopedLinkageSummary = summarizeBillingInvoiceLinkage(registerScopedInvoiceRecords, now, calendar);
  const linkageFilteredInvoiceRecords = filterBillingInvoiceRecordsByLinkage(registerScopedInvoiceRecords, linkageFilter);
  const filteredInvoiceRecords = filterBillingInvoiceRecordsByOverdueStatus(linkageFilteredInvoiceRecords, overdueFilter, calendar, now);
  // Only paid requests with deposits can leave this filter through settlement.
  // Give the keyed editor the new history without counting that row as overdue.
  const settledForReview = overdueFilter === "overdue" && canWriteInvoices && owner
    ? linkageFilteredInvoiceRecords.filter(invoice => invoice.status === "paid" && invoice.request_receipts?.length
      && isDeadlinePast(invoice.due_date, now, calendar))
    : [];
  const linkageScopedInvoiceSummary = summarizeBillingInvoiceRecords(linkageFilteredInvoiceRecords, now, calendar);
  const invoicePriorityQueue = buildBillingInvoicePriorityQueue(registerScopedInvoiceRecords, {
    calendar,
    now,
    limit: 3,
    classifyRecord: (record, records) =>
      classifyBillingInvoiceAwardSuggestion(record, records, workspaceFundingAwards, now, calendar),
  });
  const exactRelinkCandidateCount = registerScopedInvoiceRecords.filter((invoice) =>
    Boolean(resolveExactBillingInvoiceAwardMatch(invoice, registerScopedInvoiceRecords, workspaceFundingAwards))
  ).length;
  const activeFocusedInvoiceId =
    requestedFocusedInvoiceId && registerScopedInvoiceRecords.some((invoice) => invoice.id === requestedFocusedInvoiceId)
      ? requestedFocusedInvoiceId
      : null;
  const activeRelinkedInvoiceId =
    requestedRelinkedInvoiceId &&
    registerScopedInvoiceRecords.some(
      (invoice) => invoice.id === requestedRelinkedInvoiceId && Boolean(invoice.funding_award_id || normalizeJoin(invoice.funding_awards)?.id)
    )
      ? requestedRelinkedInvoiceId
      : null;
  const focusedInvoiceRecord = activeFocusedInvoiceId
    ? registerScopedInvoiceRecords.find((invoice) => invoice.id === activeFocusedInvoiceId) ?? null
    : null;
  const focusedInvoiceExactMatchFundingAward = focusedInvoiceRecord
    ? resolveExactBillingInvoiceAwardMatch(focusedInvoiceRecord, registerScopedInvoiceRecords, workspaceFundingAwards)
    : null;
  const focusedInvoiceRelinkSaved = Boolean(
    activeRelinkedInvoiceId &&
      activeFocusedInvoiceId &&
      activeRelinkedInvoiceId === activeFocusedInvoiceId &&
      focusedInvoiceRecord?.fundingAward
  );
  const focusedTriageHref = activeFocusedInvoiceId
    ? buildInvoiceTriageHref({
        workspaceId,
        invoiceId: activeFocusedInvoiceId,
        linkage: linkageFilter,
        overdue: overdueFilter,
        projectId: activeProjectFilterId,
      })
    : null;
  const linkageFilterOptions = [
    {
      value: "all" as const,
      label: "All",
      count: registerScopedInvoiceSummary.totalCount,
      overdueCount: registerScopedInvoiceSummary.overdueCount,
    },
    {
      value: "linked" as const,
      label: "With an award",
      count: registerScopedLinkageSummary.linkedCount,
      overdueCount: registerScopedLinkageSummary.linkedOverdueCount,
    },
    {
      value: "unlinked" as const,
      label: "Without an award",
      count: registerScopedLinkageSummary.unlinkedCount,
      overdueCount: registerScopedLinkageSummary.unlinkedOverdueCount,
    },
  ] satisfies Array<{
    value: BillingInvoiceLinkageFilter;
    label: string;
    count: number;
    overdueCount: number;
  }>;
  const overdueFilterOptions = [
    {
      value: "all" as const,
      label: "Any due date",
      count: linkageScopedInvoiceSummary.totalCount,
    },
    {
      value: "overdue" as const,
      label: "Overdue only",
      count: linkageScopedInvoiceSummary.overdueCount,
    },
  ] satisfies Array<{
    value: BillingInvoiceOverdueFilter;
    label: string;
    count: number;
  }>;
  const rejectedAmount = rejectedFigure(invoiceRecords, workspaceFundingAwards);

  return (
    <section className="space-y-4">
      <ReadFailureNotice
        reads={reads}
        title="Reimbursement records partly unavailable"
        description={`${reads.describe()} Treat no figure here as a statement of what this workspace is owed or has claimed until the read succeeds.`}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">Funder reimbursement requests</h2>
        <div id="record-invoice" className="scroll-mt-24">
          {fundingAwardsUnavailable ? (
            <p role="status">The full award list is unavailable. Reload before adding a reimbursement or changing an award link.</p>
          ) : (
            <InvoiceRecordComposer
              {...(resubmitSource
                ? {
                    defaultProjectId: resubmitSource.project_id ?? undefined,
                    defaultFundingAwardId: resubmitSource.funding_award_id ?? undefined,
                    defaultInvoiceNumber: resubmissionInvoiceNumber(resubmitSource.invoice_number),
                    defaultAmount: resubmitSource.amount === null ? undefined : String(resubmitSource.amount),
                    resubmits: { invoiceId: resubmitSource.id, invoiceNumber: resubmitSource.invoice_number },
                  }
                : {})}
              buttonOnly
              titleLabel="New reimbursement request"
              workspaceId={workspaceId}
              workspaceCalendar={workspaceCalendar}
              projects={workspaceProjects.map((project) => ({ id: project.id, name: project.name }))}
              fundingAwards={fundingAwardOptions}
              canWrite={canWriteInvoices}
              reimbursementProfile={reimbursementProfile}
            />
          )}
        </div>
      </div>

      {invoiceRegisterUnavailable ? null : (
        <div className={`${insetClass()} px-4 py-4`}>
          <div className="grid gap-4 sm:grid-cols-3">
            {/* `claimedNetAmount`, never `totalNetAmount`: a draft has not been
                requested of anyone, and a rejected request was refused. */}
            {([["Net requested", "requested"], ["Outstanding", "outstanding"], ["Paid", "paid"]] as const).map(([label, figure]) => (
              <div key={figure}>
                <p className="text-xs font-semibold text-muted-foreground">{label}</p>
                {registerFigures(invoiceRecords, figure, workspaceFundingAwards).map((amount, index) => (
                  <p key={index} className="mt-1 text-2xl font-semibold tracking-tight text-foreground">{amount}</p>
                ))}
              </div>
            ))}
            {invoiceRecords.some(invoice => invoice.status === "approved_for_payment" && invoice.request_receipts?.length) &&
              <p className="text-sm sm:col-span-3">On open requests · Received so far {registerFigures(invoiceRecords, "received", workspaceFundingAwards).join(" and ")} · Still due {registerFigures(invoiceRecords, "due", workspaceFundingAwards).join(" and ")}</p>}
            {/* In the same block as the figures: the award journey reads all four from it. */}
            <p className="text-sm text-muted-foreground sm:col-span-3">
              {requestCount(invoiceSummary.totalCount)}. Not counted: {invoiceSummary.draftCount} draft and {invoiceSummary.rejectedCount} rejected
              {invoiceSummary.rejectedCount > 0 && rejectedAmount ? `, holding ${rejectedAmount} the funder refused` : ""}.
            </p>
          </div>
          {registerFigureNotes(invoiceRecords, workspaceFundingAwards).map((note) => (
            <p key={note} className="mt-2 text-sm text-muted-foreground">{note}</p>
          ))}
          {invoiceLinkageSummary.unlinkedCount > 0 ? (
            <details className="mt-3 text-sm text-muted-foreground">
              <summary className="cursor-pointer font-semibold text-foreground">
                {requestCount(invoiceLinkageSummary.unlinkedCount)} without an award
              </summary>
              <dl className="mt-2 grid gap-2 sm:grid-cols-3">
                <div>
                  <dt>Net requested against awards</dt>
                  <dd className="font-semibold text-foreground">{registerFigures(filterBillingInvoiceRecordsByLinkage(invoiceRecords, "linked"), "requested", workspaceFundingAwards).join(" and ")}</dd>
                </div>
                <div>
                  <dt>Net requested without an award</dt>
                  <dd className="font-semibold text-foreground">{unlinkedAmount(invoiceLinkageSummary.unlinkedClaimedNetAmount)}</dd>
                </div>
                <div>
                  <dt>Without an award, drafts and rejected included</dt>
                  <dd className="font-semibold text-foreground">{unlinkedAmount(invoiceLinkageSummary.unlinkedNetAmount)}</dd>
                </div>
              </dl>
              <p className="mt-2">Check each award link before using these figures.</p>
            </details>
          ) : null}
        </div>
      )}

      {!invoiceRegisterUnavailable && invoicePriorityQueue.length > 0 ? (
        <details className={`${insetClass()} px-4 py-3`}>
          <summary className="cursor-pointer text-sm font-semibold text-foreground">
            Follow up first: {invoicePriorityQueue.length}
          </summary>
          {exactRelinkCandidateCount > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {requestCount(exactRelinkCandidateCount)} with a possible award link. Review each before saving.
            </p>
          ) : null}
          <ul className="mt-3 space-y-3">
            {invoicePriorityQueue.map((entry) => {
              const invoice = entry.record;
              const triageHref = buildInvoiceTriageHref({
                workspaceId,
                invoiceId: invoice.id,
                linkage: entry.isLinked ? "linked" : "unlinked",
                overdue: entry.isOverdue ? "overdue" : "all",
                projectId: invoice.project_id,
              });
              return (
                <li key={invoice.id} className="border border-border/50 bg-background/80 px-3 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{invoice.invoice_number}</p>
                    <StatusBadge tone={toneForInvoiceStatus(invoice.status)} className="max-w-full whitespace-normal">
                      {sentenceCase(invoice.status)}
                    </StatusBadge>
                    <StatusBadge tone={entry.isLinked ? "neutral" : "warning"}>
                      {entry.isLinked ? "Award-linked" : "Unlinked"}
                    </StatusBadge>
                    {entry.isExactRelink ? <StatusBadge tone="info">Possible award link</StatusBadge> : null}
                    {entry.isOverdue ? <StatusBadge tone="danger">Overdue</StatusBadge> : null}
                    {entry.isOutstanding ? <StatusBadge tone="info">Outstanding</StatusBadge> : null}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {invoice.project_id ? `Project ${projectNameById.get(invoice.project_id) ?? "name unavailable"}` : "Workspace-level record"}
                      {invoice.due_date ? ` · Due ${formatWorkDeadlineDate(invoice.due_date)}` : ""}
                    </span>
                    <span className="font-semibold text-foreground">{registerFigures([invoice], "unsettled", workspaceFundingAwards)}</span>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">{entry.reason}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
                    <Link href={triageHref} className="openplan-inline-label">
                      {canWriteInvoices ? "Review in register" : "Open in register"}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}

      <RegisterWithNotice label="Reimbursement requests" className={panelClass()}>
        {!invoiceRegisterUnavailable && activeProjectFilterId && activeProjectFilterName ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 border border-border/60 bg-background/70 px-3 py-3 text-sm">
            <span className="font-semibold text-foreground">Only {activeProjectFilterName}</span>
            <Link
              href={buildInvoicingHref({
                workspaceId,
                linkage: linkageFilter,
                overdue: overdueFilter,
                projectId: null,
                focusedInvoiceId: activeFocusedInvoiceId,
                relinkedInvoiceId: activeRelinkedInvoiceId,
              })}
              className="openplan-inline-label"
            >
              Show all projects
            </Link>
          </div>
        ) : null}

        {!invoiceRegisterUnavailable && activeFocusedInvoiceId ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 border border-sky-300/70 bg-sky-50/70 px-3 py-3 text-sm text-sky-950 dark:border-sky-800/60 dark:bg-sky-950/25 dark:text-sky-100">
            <span>Showing <strong>{focusedInvoiceRecord?.invoice_number}</strong>.</span>
            {focusedInvoiceExactMatchFundingAward ? (
              <span>
                Review the suggested award, <strong>{focusedInvoiceExactMatchFundingAward.title}</strong>. This invoice has no saved award link.
              </span>
            ) : null}
            {focusedInvoiceRelinkSaved ? (
              <span>
                Award link saved for <strong>{focusedInvoiceRecord?.fundingAward?.title}</strong>. Linking does not change the invoice amount or status.
              </span>
            ) : null}
            <Link href={buildFocusedInvoiceHref(activeFocusedInvoiceId)} className="openplan-inline-label">
              Open reimbursement triage
            </Link>
            {focusedTriageHref ? <InvoiceTriageLinkCopy href={focusedTriageHref} /> : null}
            <Link
              href={buildInvoicingHref({
                workspaceId,
                linkage: linkageFilter,
                overdue: overdueFilter,
                projectId: activeProjectFilterId,
                focusedInvoiceId: null,
                relinkedInvoiceId: null,
              })}
              className="openplan-inline-label"
            >
              Clear selection
            </Link>
          </div>
        ) : null}

        {!invoiceRegisterUnavailable ? (
          <div className="flex flex-wrap items-center gap-2">
            {linkageFilterOptions.map((option) => {
              const active = linkageFilter === option.value;
              return (
                <Link
                  key={option.value}
                  href={buildInvoicingHref({
                    workspaceId,
                    linkage: option.value,
                    overdue: overdueFilter,
                    projectId: activeProjectFilterId,
                    focusedInvoiceId: activeFocusedInvoiceId,
                    relinkedInvoiceId: activeRelinkedInvoiceId,
                  })}
                  className={active ? "openplan-inline-label" : "openplan-inline-label openplan-inline-label-muted"}
                >
                  {option.label} · {option.count}
                  {option.overdueCount > 0 ? ` · ${option.overdueCount} overdue` : ""}
                </Link>
              );
            })}
            {overdueFilterOptions.map((option) => {
              const active = overdueFilter === option.value;
              return (
                <Link
                  key={option.value}
                  href={buildInvoicingHref({
                    workspaceId,
                    linkage: linkageFilter,
                    overdue: option.value,
                    projectId: activeProjectFilterId,
                    focusedInvoiceId: activeFocusedInvoiceId,
                    relinkedInvoiceId: activeRelinkedInvoiceId,
                  })}
                  className={active ? "openplan-inline-label" : "openplan-inline-label openplan-inline-label-muted"}
                >
                  {option.label} · {option.count}
                </Link>
              );
            })}
          </div>
        ) : null}

        {!invoiceRegisterUnavailable && filteredInvoiceRecords.length > 0 && (activeProjectFilterId || linkageFilter !== "all" || overdueFilter !== "all") ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {overdueFilter === "overdue"
              ? `${registerFigures(filteredInvoiceRecords, "outstanding", workspaceFundingAwards).join(" and ")} net overdue.`
              : `${registerFigures(filteredInvoiceRecords, "requested", workspaceFundingAwards).join(" and ")} net requested, ${registerFigures(filteredInvoiceRecords, "outstanding", workspaceFundingAwards).join(" and ")} outstanding.`}
          </p>
        ) : null}

        {invoiceRegisterPending ? (
          <p className="text-sm">
            Requests and deposits could not be loaded. Invoices need a database update on this installation. Ask whoever runs OpenPlan here to apply it.
          </p>
        ) : invoiceRegisterUnreadable ? (
          // NOT "no invoice records recorded yet". The register read failed, so
          // this workspace's reimbursement claims are UNKNOWN here — which is a
          // different fact from there being none, and the difference is money
          // an agency may be owed by its funder.
          <p className="mt-4 text-sm text-muted-foreground">
            The invoice register could not be read, so no requests or totals are shown. This is not a finding that this workspace has no reimbursement invoices.
          </p>
        ) : filteredInvoiceRecords.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            {overdueFilter !== "overdue" && linkageFilter === "all"
              ? "This register holds reimbursement requests your agency sends to its funders. Record your first invoice to start tracking what you are owed."
              : "No requests match these filters."}
            {canWriteInvoices && overdueFilter !== "overdue" && linkageFilter === "all" ? (
              <>
                {" "}
                <a href="#record-invoice" className="font-medium text-foreground underline underline-offset-4">
                  Record an invoice
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        {!invoiceRegisterUnavailable && (filteredInvoiceRecords.length > 0 || settledForReview.length > 0) && (
          <ul className="mt-4 space-y-3 empty:hidden">
            {[...filteredInvoiceRecords, ...settledForReview].map((invoice, index) => {
              const receipts = currentReceipts(invoice.request_receipts ?? []);
              const rowAward = invoice.funding_award_id
                ? workspaceFundingAwards.find((award) => award.id === invoice.funding_award_id)
                : undefined;
              const historicalDeposits = Boolean(invoice.request_receipts?.length &&
                (rowAward?.latest_handoff_revision_id || rowAward?.current_handoff_revision_id));
              const acceptsDeposits = isOrdinaryUsdRequest(invoice) &&
                (historicalDeposits || requestCurrency(invoice, rowAward) === "USD");
              const deposits = invoice.request_receipts?.length || (acceptsDeposits && (invoice.status === "approved_for_payment" || invoice.status === "paid"))
                ? {
                    calendar: workspaceCalendar, invoice,
                    owner: canWriteInvoices && acceptsDeposits && invoice.status !== "rejected" ? owner : undefined,
                    totals: Object.fromEntries(receipts.flatMap(row => row.reference
                      ? [[row.id, costMoney(referenceTotals.get(row.reference.toLowerCase())!)]] : [])),
                  } : undefined;
              const rowKey = `${owner}:${invoice.id}`;
              if (index >= filteredInvoiceRecords.length) {
                return deposits?.owner ? (
                  <DepositRegisterRow key={rowKey} id={`invoice-record-${invoice.id}`} className="border px-4 py-4" outsideFilter deposits={deposits}
                    before={<p className="font-medium">{invoice.invoice_number} · Paid. This request is no longer overdue.</p>}
                  />
                ) : null;
              }
              const riskState = billingRowRiskState(invoice, calendar);
              const isFocusedRow = activeFocusedInvoiceId === invoice.id;
              const isJustRelinkedRow = activeRelinkedInvoiceId === invoice.id;
              const exactMatchFundingAward = resolveExactBillingInvoiceAwardMatch(invoice, registerScopedInvoiceRecords, workspaceFundingAwards);
              const awardSubstantiationSummary = invoice.funding_award_id
                ? awardSubstantiation.get(invoice.funding_award_id) ?? null
                : null;
              const substantiationProjectId = invoice.project_id ?? rowAward?.project_id ?? null;
              // Checked on every read, not only when the request is logged: the
              // obligated date is often entered after the first requests exist.
              // A rejected request asks the funder for nothing.
              const obligationWarning =
                invoice.status === "rejected"
                  ? null
                  : requestCostsBeforeObligation({
                      obligatedOn: rowAward?.obligated_on,
                      periodStart: invoice.period_start,
                      invoiceDate: invoice.invoice_date,
                    })[0]?.message ?? null;
              const rowTriageHref = riskState.title
                ? buildInvoiceTriageHref({
                    workspaceId,
                    invoiceId: invoice.id,
                    linkage: invoice.funding_award_id ? "linked" : "unlinked",
                    overdue: isInvoiceOverdue(invoice.status, invoice.due_date, now, calendar) ? "overdue" : "all",
                    projectId: invoice.project_id,
                  })
                : null;
              // Label the posture with the row's OWN profile vocabulary —
              // never another profile's. A row whose profile this deployment
              // does not register gets the humanized raw value rather than
              // another profile's label; an un-backfilled row (no profile id
              // of its own — the legacy-select path) gets its raw legacy
              // caltrans_posture value humanized. The workspace's RESOLVED
              // profile vocabulary is deliberately not used in that fallback:
              // it belongs to a profile the row never recorded, and its
              // labels could misdescribe the stored value.
              const rowPostureOptions = invoice.reimbursement_profile_id
                ? reimbursementProfileRegistry.get(invoice.reimbursement_profile_id)?.postureOptions ?? null
                : null;
              const rowPostureId = invoice.reimbursement_posture ?? invoice.caltrans_posture;
              const rowPostureLabel = postureLabel(rowPostureOptions, rowPostureId);
              const rowPostureDescription = rowPostureOptions?.find(
                (option) => option.postureId === rowPostureId?.trim()
              )?.description;
              const rowProcess = rowPostureDescription
                ?? (rowPostureId?.trim() ? `${rowPostureLabel}. Process details are unavailable for this record.` : null);

              const requestDetails = (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={toneForInvoiceStatus(invoice.status)}>{sentenceCase(invoice.status)}</StatusBadge>
                    <StatusBadge tone="info">{sentenceCase(invoice.billing_basis)}</StatusBadge>
                    <StatusBadge tone={toneForSupportingDocs(invoice.supporting_docs_status)}>
                      Supporting documents: {invoice.supporting_docs_status ? sentenceCase(invoice.supporting_docs_status).toLowerCase() : "unavailable"}
                    </StatusBadge>
                    {invoice.funding_award_id ? <StatusBadge tone="neutral" className="max-w-full whitespace-normal [overflow-wrap:anywhere]">Award {invoice.fundingAward?.title ?? "name unavailable"}</StatusBadge> : null}
                    {isFocusedRow ? <StatusBadge tone="info">Selected</StatusBadge> : null}
                    {isJustRelinkedRow ? <StatusBadge tone="success">Relink just saved</StatusBadge> : null}
                    {exactMatchFundingAward ? <StatusBadge tone="info">Possible award link</StatusBadge> : null}
                    {riskState.title ? <StatusBadge tone={riskState.tone ?? "neutral"}>{riskState.title}</StatusBadge> : null}
                    <p className="min-w-0 break-words text-xs text-muted-foreground">
                      {invoice.created_at ? `Recorded ${formatWorkspaceRecordTime(invoice.created_at, workspaceCalendar)}` : "Entry time not recorded"}
                    </p>
                  </div>
                  <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{invoice.invoice_number}</p>
                      <p className="text-xs text-muted-foreground">
                        {invoice.project_id ? `Project ${projectNameById.get(invoice.project_id) ?? "name unavailable"}` : "Workspace-level record"}
                        {invoice.submitted_to ? ` · ${invoice.submitted_to}` : ""}
                      </p>
                    </div>
                    <div className="text-left md:text-right">
                      <InvoiceRegisterAmounts invoice={invoice} award={rowAward} />
                    </div>
                  </div>

                  {riskState.detail && !exactMatchFundingAward ? (
                    <div className={`mt-3 ${billingRowNoticeClass(riskState.tone ?? "info")}`}>
                      <p>{riskState.detail}</p>
                    </div>
                  ) : null}

                  {obligationWarning ? (
                    <div className={`mt-3 ${billingRowNoticeClass("warning")}`}>
                      <p>{obligationWarning}</p>
                    </div>
                  ) : null}

                  {exactMatchFundingAward ? (
                    <div className="mt-3 border-l-2 border-emerald-300/80 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/25 dark:text-emerald-100">
                      <p className="font-semibold tracking-tight">Review the suggested award</p>
                      <p className="mt-1">
                        This is the only active unlinked invoice on the project. Its only recorded award, {exactMatchFundingAward.title}, has an open spending status. Check the terms and eligible costs before linking.
                      </p>
                    </div>
                  ) : null}

                  {isJustRelinkedRow && invoice.fundingAward ? (
                    <div className="mt-3 border-l-2 border-emerald-300/80 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/25 dark:text-emerald-100">
                      <p className="font-semibold tracking-tight">Award link saved</p>
                      <p className="mt-1">This invoice is now linked to {invoice.fundingAward.title}.</p>
                    </div>
                  ) : null}

                  {invoice.notes ? <p className="mt-3 text-xs text-muted-foreground">{invoice.notes}</p> : null}
                  {rowProcess ? (
                    <details className="mt-3 text-xs text-muted-foreground">
                      <summary className="cursor-pointer">Reimbursement process</summary>
                      <p className="mt-1">{rowProcess}</p>
                    </details>
                  ) : (
                    <p className="mt-3 text-xs text-muted-foreground">No reimbursement process specified.</p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-border/50 pt-3 text-xs text-muted-foreground">
                    {invoice.period_start || invoice.period_end ? (
                      <span>Period {formatWorkDeadlineDate(invoice.period_start) ?? "start not recorded"} to {formatWorkDeadlineDate(invoice.period_end) ?? "end not recorded"}</span>
                    ) : null}
                    {invoice.invoice_date ? <span>Invoice date {formatWorkDeadlineDate(invoice.invoice_date)}</span> : null}
                    {invoice.due_date ? <span>Due {formatWorkDeadlineDate(invoice.due_date)}</span> : null}
                    {invoice.status === "paid" ? <span>Paid {formatWorkDeadlineDate(invoice.paid_date) ?? "date not recorded"}</span> : null}
                    {invoice.resubmits_invoice_id ? (
                      <span>Resubmits {invoiceNumberById.get(invoice.resubmits_invoice_id) ?? "a rejected request"}</span>
                    ) : null}
                    {invoice.consultant_name ? <span>Consultant {invoice.consultant_name}</span> : null}
                  </div>

                  {awardSubstantiationSummary ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
                      <StatusBadge tone={toneForSubstantiationReadiness(awardSubstantiationSummary.readiness)}>
                        {substantiationReadinessLabel(awardSubstantiationSummary.readiness)}
                      </StatusBadge>
                      <span className="text-xs text-muted-foreground">{describeAwardSubstantiation(awardSubstantiationSummary, calendar.timeZone)}</span>
                      {substantiationProjectId ? (
                        <Link href={`/projects/${substantiationProjectId}`} className="openplan-inline-label">
                          Open project milestones and submittals
                        </Link>
                      ) : null}
                    </div>
                  ) : null}

                  {rowTriageHref ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
                      <Link href={rowTriageHref} className="openplan-inline-label">
                        Open on its own
                      </Link>
                      <InvoiceTriageLinkCopy href={rowTriageHref} />
                    </div>
                  ) : null}

                  {historicalDeposits && <p>These deposits predate the award conditions and do not count toward managed coverage.</p>}
                </>
              );
              return (
                <DepositRegisterRow
                  id={`invoice-record-${invoice.id}`}
                  key={rowKey}
                  deposits={deposits}
                  className={`scroll-mt-24 border px-4 py-4 ${riskState.rowClassName} ${isFocusedRow ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]" : ""}`}
                  before={requestDetails}
                >
                  <RequestCosts
                    viewerId={owner}
                    calendar={workspaceCalendar}
                    updatedAt={invoice.updated_at}
                    invoiceId={invoice.id}
                    projectId={invoice.project_id}
                    canWrite={canWriteInvoices}
                  >
                    {invoice.over_ceiling_note ? (
                      <p className="mt-3 whitespace-pre-wrap break-words text-xs text-muted-foreground"><strong>Over-ceiling explanation:</strong> {invoice.over_ceiling_note}</p>
                    ) : null}
                    {invoice.status === "rejected" && invoice.rejection_reason ? (
                      <p className="mt-3 text-xs text-muted-foreground">Rejected: {invoice.rejection_reason}</p>
                    ) : null}

                    {/*
                      Every row, including rows bound to award conditions
                      (KI-2026-11-16-141): the handoff guard keeps their terms
                      fixed but allows a manual status move, as Grants' queue
                      already offers.
                    */}
                    <div className="mt-3 flex flex-wrap items-start gap-2">
                      <InvoiceStatusAdvanceButton
                        updatedAt={invoice.updated_at}
                        invoiceId={invoice.id}
                        workspaceId={workspaceId}
                        workspaceCalendar={workspaceCalendar}
                        currentStatus={invoice.status}
                        canWrite={canWriteInvoices && !receipts.length}
                        canResubmit={canResubmit(invoice)}
                      />
                      <InvoiceRequestEditor workspaceId={workspaceId} request={invoice} canWrite={canWriteInvoices} />
                    </div>
                  </RequestCosts>

                  <InvoiceFundingAwardLinker
                    invoiceId={invoice.id}
                    workspaceId={workspaceId}
                    projectId={invoice.project_id}
                    isFocusedRow={isFocusedRow}
                    currentFundingAwardId={invoice.funding_award_id}
                    hasRecordedTerms={Boolean(invoice.award_handoff_revision_id)}
                    requestStatus={invoice.status}
                    exactMatchFundingAwardId={exactMatchFundingAward?.id ?? null}
                    autoSelectExactMatch={isFocusedRow}
                    fundingAwards={fundingAwardOptions}
                    canWrite={canWriteInvoices && !fundingAwardsUnavailable}
                  />
                </DepositRegisterRow>
              );
            })}
          </ul>
        )}
      </RegisterWithNotice>

      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">About these requests</summary>
        <p className="mt-1">Staff prepare any required funder forms, exhibits and certified pay applications separately.</p>
        {profileNotice ? <p className="mt-1">{profileNotice}</p> : null}
      </details>
    </section>
  );
}
