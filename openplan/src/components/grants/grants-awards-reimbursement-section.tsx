import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { isInvoiceOverdue } from "@/lib/work/deadlines";
import { awardsLeftOutText, comparableAwardFunding, comparableFundingTotals, isRescindedAward, matchLeftOutText, statedMatchTotal, releasedAtCloseoutAside, releasedAtCloseoutText } from "@/lib/grants/award-handoff";
import { AwardFundingFacts } from "@/components/grants/award-funding-facts";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InvoiceTriageLinkCopy } from "@/components/invoicing/invoice-triage-link-copy";
import { invoiceAwardOption } from "@/lib/invoicing/invoice-records";
import { InvoiceRecordComposer } from "@/components/invoicing/invoice-record-composer";
import { FundingAwardCloseoutGuidance, FundingAwardCloseoutPanel } from "@/components/grants/funding-award-closeout-control";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/state-block";
import {
  interimDefaultNotice,
  type ReimbursementProfileBinding,
} from "@/lib/invoicing/reimbursement-profile-binding";
import {
  CLOSED_AWARD_REVIEW,
  projectFundingReimbursementTone,
  type ProjectFundingReimbursementStatus,
} from "@/lib/projects/funding";
import { buildInvoiceTriageHref } from "@/lib/invoicing/triage-links";
import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import { requestsLeftOutText, requestTotalsText, summarizeGrantsReimbursement, uninvoicedByCurrency } from "@/lib/grants/reimbursement-summary";
import { formatCurrency, formatCurrencyTotals } from "@/lib/grants/award-currency";
import {
  getReimbursementActionLabel,
  isDecisionSoon,
  resolveProjectExactBillingTriageTarget,
} from "@/lib/grants/page-helpers";



type ProjectFundingStack = {
  project: { id: string; name: string };
  awards: FundingAwardRow[];
  summary: {
    reimbursementStatus: ProjectFundingReimbursementStatus;
    reimbursementLabel: string;
    reimbursementReason: string;
    awardRiskCount: number;
    nextObligationAt: string | null;
    obligationReviewCount?: number;
    obligationMetCount?: number;
    latestObligationMetOn?: string | null;
    committedFundingAmount: number;
    committedReleasedAmount?: number;
    committedMatchAmount: number;
    requestedReimbursementAmount: number;
    paidReimbursementAmount: number;
    outstandingReimbursementAmount: number;
    uninvoicedAwardAmount: number;
  };
  linkedInvoices: BillingInvoiceRow[];
  nextObligationAward: { id: string; title: string } | null;
  obligationDatesUnavailable?: boolean;
  latestAwardUpdatedAt: string | null;
};

export type ReimbursementComposerStack = {
  project: { id: string; name: string };
  awards: FundingAwardRow[];
  summary: { uninvoicedAwardAmount: number };
  nextObligationAward: { id: string } | null;
};

function obligationLabel(
  { awards, summary, nextObligationAward, obligationDatesUnavailable }: ProjectFundingStack,
  workspaceCalendar: WorkspaceCalendar | null
) {
  if (awards.length && awards.every(isRescindedAward)) return "No obligation dates to check. All awards were rescinded.";
  if (obligationDatesUnavailable) return "Obligation dates unavailable";
  const inConditions = awards.some((award) => award.latest_handoff_revision_id || award.current_handoff_revision_id);
  if (nextObligationAward && summary.nextObligationAt) {
    return `Next obligation ${nextObligationAward.title} · ${formatWorkspaceRecordTime(summary.nextObligationAt, workspaceCalendar)}${inConditions ? ". Check the award conditions for other dates" : ""}`;
  }
  if (inConditions) return "Check obligation dates in the award conditions";
  if (summary.obligationReviewCount) return `${CLOSED_AWARD_REVIEW.label}. ${CLOSED_AWARD_REVIEW.detail}`;
  if (summary.obligationMetCount === awards.length && summary.latestObligationMetOn) {
    return `${awards.length === 1 ? "Obligated" : "All obligated, latest"} on ${formatWorkDeadlineDate(summary.latestObligationMetOn)}`;
  }
  if (summary.obligationMetCount === awards.length) return "No obligation deadline is ahead";
  return "Next obligation date not recorded";
}

export function GrantsAwardsReimbursementSection({
  fundingAwardsCount,
  fundingProjectStacks,
  committedAwardAmount,
  committedReleasedAmount = 0,
  trackedMatchAmount,
  matchLeftOut,
  uninvoicedCommittedAmount,
  overClaimedAwardAmount = 0,
  overClaimedAwardCount = 0,
  awardWatchCount,
  linkedInvoices,
  fundingAwards,
  reimbursementComposerStack,
  reimbursementProfile,
  activeFocusedProjectId,
  workspaceId,
  workspaceCalendar,
  canWriteInvoices,
  canCloseOutAwards,
}: {
  fundingAwardsCount: number;
  fundingProjectStacks: ProjectFundingStack[];
  committedAwardAmount: number;
  /** What closeouts took off `committedAwardAmount`. */
  committedReleasedAmount?: number;
  trackedMatchAmount: number;
  /** The awards whose match is zero or was left blank, in words. Null when there are none. */
  matchLeftOut: string | null;
  uninvoicedCommittedAmount: number;
  /** Claimed gross above each award's ceiling, summed award by award; never netted into Uninvoiced. */
  overClaimedAwardAmount?: number;
  overClaimedAwardCount?: number;
  awardWatchCount: number;
  /** Every request linked to an award, totaled here by the rule the invoicing register uses. */
  linkedInvoices: BillingInvoiceRow[];
  /** Every award, including one whose project could not be read. */
  fundingAwards: FundingAwardRow[];
  reimbursementComposerStack: ReimbursementComposerStack | null;
  /**
   * The workspace's resolved reimbursement profile, resolved server-side where
   * this section's data is loaded (the grants page). Required — not optional
   * with a null default — so the composer's posture select cannot silently
   * disappear from this surface again by a caller simply forgetting the prop.
   */
  reimbursementProfile: ReimbursementProfileBinding | null;
  activeFocusedProjectId: string | null;
  workspaceId: string;
  workspaceCalendar: WorkspaceCalendar | null;
  canWriteInvoices: boolean;
  /** The route checks awards.close separately from invoices.write. Both require an owner or administrator. */
  canCloseOutAwards: boolean;
}) {
  const awardProjectsUnavailable = fundingProjectStacks.length === 0 && fundingAwardsCount > 0;
  const awards = fundingProjectStacks.flatMap((stack)=>stack.awards);
  const managed = awards.some((award)=>award.latest_handoff_revision_id || award.current_handoff_revision_id);
  // Every award must be here before any are added up.
  const comparable = managed && awards.length === fundingAwardsCount ? comparableAwardFunding(awards) : null;
  const releasedText = releasedAtCloseoutText(comparable ?? { committedReleasedAmount });
  const uninvoiced = comparable ? uninvoicedByCurrency(awards, fundingProjectStacks.flatMap((stack) => stack.linkedInvoices)) : null;
  const requestsLeftOut = requestsLeftOutText(linkedInvoices, fundingAwards);
  const rejectedCount = linkedInvoices.filter((invoice) => invoice.status === "rejected").length;
  const stacks = fundingProjectStacks.map((stack) => ({ ...stack, reimbursement: summarizeGrantsReimbursement(stack) }));
  const hasClosedAwards = stacks.some((stack) => stack.reimbursement.hasClosedAwards);
  const displayedUninvoiced = hasClosedAwards
    ? awards.length !== fundingAwardsCount ? Number.NaN
      : stacks.reduce((sum, stack) => sum + stack.reimbursement.uninvoicedAwardAmount, 0)
    : uninvoicedCommittedAmount;
  // Each project is counted once, under the label its own row shows.
  const running = stacks.filter(({ reimbursement }) => !reimbursement.financiallyClosed && !reimbursement.closureUnassessed);
  const countOf = (...statuses: string[]) => running.filter((stack) => statuses.includes(stack.reimbursement.reimbursementStatus)).length;
  const reimbursementNotStartedCount = countOf("not_started");
  const reimbursementActiveCount = countOf("drafting", "in_review", "partially_paid");
  const reimbursementPaidCount = countOf("paid");
  const financiallyClosedCount = stacks.filter((stack) => stack.reimbursement.financiallyClosed).length;
  const closureUnassessedCount = stacks.filter((stack) => stack.reimbursement.closureUnassessed).length;
  const notAssessedCount = countOf("unknown");
  const composerStack = reimbursementComposerStack ? (() => {
    const stack = stacks.find((item) => item.project.id === reimbursementComposerStack.project.id);
    if (!stack) return reimbursementComposerStack;
    const openIds = new Set(stack.reimbursement.openAwardIds);
    const composerAwards = reimbursementComposerStack.awards.filter((award) => openIds.has(award.id) && !isRescindedAward(award));
    if (!composerAwards.length) return null;
    return {
      ...reimbursementComposerStack, awards: composerAwards,
      nextObligationAward: openIds.has(reimbursementComposerStack.nextObligationAward?.id ?? "")
        ? reimbursementComposerStack.nextObligationAward : null,
    };
  })() : null;
  const profileNotice = interimDefaultNotice(reimbursementProfile);
  return (
    <article id="grants-awards-reimbursement" className="module-section-surface">
      {comparable ? <AwardFundingFacts snapshot={comparable} /> : null}
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Awards and reimbursement status</h2>
          <p className="module-section-description">
            Every project&apos;s awards, and what has been claimed and paid on them.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/grants/deadlines" className="openplan-inline-label min-h-11">Deadline sheet</Link>
          <StatusBadge tone={fundingProjectStacks.length > 0 ? "info" : "neutral"}>
            {awardProjectsUnavailable
              ? "Projects unavailable"
              : `${fundingProjectStacks.length} project${fundingProjectStacks.length === 1 ? "" : "s"}`}
          </StatusBadge>
        </div>
      </div>

      {!managed && awards.length > 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          The dollar amounts come from the awards. A ceiling does not establish spending authority or cash on hand.
          Check currency, cost year and award terms before comparing funding gaps.
        </p>
      ) : null}

      <div className="module-summary-grid cols-6 mt-5">
        <div className="module-summary-card">
          <p className="module-summary-label">Award records</p>
          <p className="module-summary-value">{fundingAwardsCount}</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Committed dollars</p>
          <p className="module-summary-value text-base leading-tight">{comparable ? formatCurrencyTotals(comparableFundingTotals(comparable, "ceiling")) : formatCurrency(committedAwardAmount)}</p>
          {releasedText ? <p className="module-summary-detail">{releasedText}.</p> : null}
          {comparable?.leftOut?.map((item) => <p key={item.reason} className="module-summary-detail">{awardsLeftOutText(item)}</p>)}
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Match tracked</p>
          <p className="module-summary-value text-base leading-tight">{comparable ? formatCurrencyTotals(comparableFundingTotals(comparable, "match")) : formatCurrency(trackedMatchAmount)}</p>
          {!comparable && matchLeftOut ? <p className="module-summary-detail">{matchLeftOut}</p> : null}
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Requested</p>
          <p className="module-summary-value text-base leading-tight">{requestTotalsText(linkedInvoices, "requested", fundingAwards)}</p>
          {requestsLeftOut ? <p className="module-summary-detail">{requestsLeftOut}</p> : null}
          <p className="module-summary-detail">
            Award-linked invoice dollars claimed from funders: in review, submitted, approved, or paid. Drafts are not yet claims.
            {rejectedCount > 0
              ? ` ${requestTotalsText(linkedInvoices, "rejected", fundingAwards)} across ${rejectedCount} rejected record${rejectedCount === 1 ? "" : "s"} is excluded here and from Uninvoiced.`
              : ""}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Uninvoiced</p>
          <p className="module-summary-value text-base leading-tight">{uninvoiced ? formatCurrencyTotals(uninvoiced.totals) : formatCurrency(displayedUninvoiced)}</p>
          {uninvoiced?.leftOut.map((item) => <p key={item.reason} className="module-summary-detail">{awardsLeftOutText(item)}</p>)}
          <p className="module-summary-detail">Open awards less gross claims.</p>
          <details className="module-summary-detail">
            <summary className="cursor-pointer">How this is calculated</summary>
            We subtract gross claims from each award limit, then add the balances. Released balances and rejected claims are excluded.
            Check the award is open and its terms allow a replacement claim. We cannot assess awards already closed when entered or missing a reason for closure.
          </details>
        </div>
        {overClaimedAwardAmount > 0 ? (
          <div className="module-summary-card">
            <p className="module-summary-label">Claimed above awards</p>
            <p className="module-summary-value text-base leading-tight">{formatCurrency(overClaimedAwardAmount)}</p>
            <p className="module-summary-detail">
              Claims above the award amount on {overClaimedAwardCount} award{overClaimedAwardCount === 1 ? "" : "s"}. Not subtracted from Uninvoiced.
            </p>
          </div>
        ) : null}
        <div className="module-summary-card">
          <p className="module-summary-label">Award risk</p>
          <p className="module-summary-value">{awardWatchCount}</p>
          <p className="module-summary-detail">Flagged watch or critical.</p>
        </div>
      </div>

      <div className="module-inline-list mt-4">
        <span className="module-inline-item"><strong>{reimbursementNotStartedCount}</strong> not started</span>
        <span className="module-inline-item"><strong>{reimbursementActiveCount}</strong> active reimbursement</span>
        <span className="module-inline-item"><strong>{reimbursementPaidCount}</strong> fully reimbursed</span>
        {financiallyClosedCount > 0 ? <span className="module-inline-item"><strong>{financiallyClosedCount}</strong> financially closed</span> : null}
        {closureUnassessedCount > 0 ? <span className="module-inline-item"><strong>{closureUnassessedCount}</strong> closure needs verification</span> : null}
        {notAssessedCount > 0 ? <span className="module-inline-item"><strong>{notAssessedCount}</strong> not assessed</span> : null}
        <span className="module-inline-item"><strong>{requestTotalsText(linkedInvoices, "paid", fundingAwards)}</strong> paid</span>
        <span className="module-inline-item"><strong>{requestTotalsText(linkedInvoices, "outstanding", fundingAwards)}</strong> outstanding</span>
      </div>

      {fundingProjectStacks.length === 0 ? (
        <div className="mt-5">
          <EmptyState
            title={awardProjectsUnavailable ? "Project award summaries unavailable" : "No recorded awards yet"}
            description={awardProjectsUnavailable
              ? "Award records exist, but their project summaries are unavailable in this view."
              : "Record an award on a project's Funding tab to track its requests, invoices and obligation dates here."}
            action={awardProjectsUnavailable ? undefined : (
              <Link href="/projects" className="inline-flex items-center rounded border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted/40">
                Choose a project
              </Link>
            )}
          />
        </div>
      ) : (
        <>
          {composerStack ? (
            <div
              id="grants-reimbursement-composer"
              className={`mt-5 scroll-mt-24 rounded-3xl ${
                activeFocusedProjectId === composerStack.project.id
                  ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]"
                  : ""
              }`}
            >
              {profileNotice ? <p className="mb-3 text-sm text-muted-foreground">{profileNotice}</p> : null}
              <InvoiceRecordComposer
                workspaceCalendar={workspaceCalendar}
                workspaceId={workspaceId}
                projects={[composerStack.project]}
                fundingAwards={composerStack.awards.map(invoiceAwardOption)}
                canWrite={canWriteInvoices}
                defaultProjectId={composerStack.project.id}
                defaultFundingAwardId={composerStack.nextObligationAward?.id ?? composerStack.awards[0]?.id ?? null}
                defaultInvoiceNumber={`${composerStack.project.name.replace(/\s+/g, " ").trim().slice(0, 32)} reimbursement`}
                titleLabel="New reimbursement request"
                // Names what the request is against: the box sits above every award card.
                description={composerStack.awards.length === 1
                  ? `${composerStack.awards[0].title}, ${composerStack.project.name}`
                  : composerStack.project.name}
                reimbursementProfile={reimbursementProfile}
              />
            </div>
          ) : null}

          <FundingAwardCloseoutGuidance canClose={canCloseOutAwards} />

          <div className="mt-5 module-record-list">
            {stacks.map((item) => {
              const presentation = item.reimbursement;
              const terms = item.awards.some((award) => award.latest_handoff_revision_id || award.current_handoff_revision_id)
                ? comparableAwardFunding(item.awards) : null;
              const rescindedCount = item.awards.filter(isRescindedAward).length;
              const exactBillingTriageInvoice = resolveProjectExactBillingTriageTarget(item.linkedInvoices.filter((invoice) => presentation.openAwardIds.includes(invoice.funding_award_id ?? "")));
              const actionLabel = presentation.financiallyClosed ? "Review closed reimbursement records"
                : presentation.closureUnassessed && presentation.openAwardIds.length === 0 ? "Review closure records"
                  : getReimbursementActionLabel(presentation.reimbursementStatus, canWriteInvoices);
              const exactBillingTriageHref = exactBillingTriageInvoice
                ? buildInvoiceTriageHref({
                    workspaceId,
                    invoiceId: exactBillingTriageInvoice.id,
                    linkage: "linked",
                    overdue: isInvoiceOverdue(exactBillingTriageInvoice.status, exactBillingTriageInvoice.due_date, new Date(), workspaceCalendar) ? "overdue" : "all",
                    projectId: item.project.id,
                  })
                : null;

              return (
                <div
                  key={`award-stack-${item.project.id}`}
                  id={`award-stack-${item.project.id}`}
                  className={`module-record-row scroll-mt-24 ${
                    activeFocusedProjectId === item.project.id
                      ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]"
                      : ""
                  }`}
                >
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={presentation.financiallyClosed ? "success" : presentation.closureUnassessed ? "warning" : projectFundingReimbursementTone(presentation.reimbursementStatus)}>
                        {presentation.reimbursementLabel}
                      </StatusBadge>
                      {activeFocusedProjectId === item.project.id ? <StatusBadge tone="info">Selected</StatusBadge> : null}
                      <StatusBadge tone="info">{item.awards.length} award{item.awards.length === 1 ? "" : "s"}</StatusBadge>
                      {rescindedCount > 0 ? <StatusBadge tone="danger">{rescindedCount} rescinded</StatusBadge> : null}
                      {item.summary.awardRiskCount > 0 ? (
                        <StatusBadge tone="warning">{item.summary.awardRiskCount} at risk</StatusBadge>
                      ) : null}
                      {item.nextObligationAward && item.summary.nextObligationAt && isDecisionSoon(item.summary.nextObligationAt) ? (
                        <StatusBadge tone="warning">Obligation soon</StatusBadge>
                      ) : null}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{item.project.name}</h3>
                        <p className="module-record-stamp min-w-0 max-w-full shrink whitespace-normal [overflow-wrap:anywhere]">Updated {formatWorkspaceRecordTime(item.latestAwardUpdatedAt, workspaceCalendar)}</p>
                      </div>
                      <p className="module-record-summary">{presentation.reimbursementReason}</p>
                    </div>

                    {terms ? <AwardFundingFacts snapshot={terms} /> : null}
                    <div className="module-record-meta">
                      {item.awards.map((award) => <Link key={award.id} className="module-record-chip underline" href={`/grants/award-conditions?awardId=${award.id}`}>Conditions: {award.title}</Link>)}
                      <span className="module-record-chip">{terms ? `${terms.released ? "Committed" : "Recorded award ceilings"} ${formatCurrencyTotals(comparableFundingTotals(terms, "ceiling"))}` : `Committed ${formatCurrency(item.summary.committedFundingAmount)}`}{releasedAtCloseoutAside(terms ?? item.summary)}</span>
                      <span className="module-record-chip">Match {terms ? formatCurrencyTotals(comparableFundingTotals(terms, "match")) : formatCurrency(statedMatchTotal(item.awards, item.summary.committedMatchAmount))}</span>
                      {!terms && matchLeftOutText(item.awards) ? <span className="module-record-chip">{matchLeftOutText(item.awards)}</span> : null}
                      <span className="module-record-chip">Requested {terms ? requestTotalsText(item.linkedInvoices, "requested", item.awards) : formatCurrency(item.summary.requestedReimbursementAmount)}</span>
                      <span className="module-record-chip">Paid {terms ? requestTotalsText(item.linkedInvoices, "paid", item.awards) : formatCurrency(item.summary.paidReimbursementAmount)}</span>
                      <span className="module-record-chip">Outstanding {terms ? requestTotalsText(item.linkedInvoices, "outstanding", item.awards) : formatCurrency(item.summary.outstandingReimbursementAmount)}</span>
                      {terms && requestsLeftOutText(item.linkedInvoices, item.awards) ? <span className="module-record-chip">{requestsLeftOutText(item.linkedInvoices, item.awards)}</span> : null}
                      <span className="module-record-chip">Uninvoiced {terms ? formatCurrencyTotals(uninvoicedByCurrency(item.awards, item.linkedInvoices).totals) : formatCurrency(presentation.uninvoicedAwardAmount)}</span>
                      {presentation.retentionHeld ? <span className="module-record-chip">Held from paid requests {formatCurrency(presentation.retentionHeld)}</span> : null}
                      {presentation.overClaimedAmount ? <span className="module-record-chip">Above individual ceilings {formatCurrency(presentation.overClaimedAmount)}</span> : null}
                      {presentation.hasReleasedBalance ? <span className="module-record-chip">Released balance {presentation.releasedAmount === null ? "Unassessed" : formatCurrency(presentation.releasedAmount)}</span> : null}
                      <span className="module-record-chip">{obligationLabel(item, workspaceCalendar)}</span>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
                      <Link
                        href={exactBillingTriageHref ?? `/projects/${item.project.id}#project-invoices`}
                        className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
                      >
                        {exactBillingTriageHref
                          ? `${actionLabel} in Invoicing`
                          : actionLabel}
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                      {exactBillingTriageHref ? <InvoiceTriageLinkCopy href={exactBillingTriageHref} /> : null}
                      <Link href={`/projects/${item.project.id}#project-funding-opportunities`} className="inline-flex items-center gap-2 text-muted-foreground transition hover:text-foreground">
                        Open project funding
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </div>

                    {/*
                      The last step of the money lifecycle, in the same place the
                      first three already are. Without it an award that has been
                      reimbursed to the dollar stays open forever, because the
                      close-out route had no caller anywhere in the app.
                    */}
                    <FundingAwardCloseoutPanel
                      workspaceCalendar={workspaceCalendar}
                      projectName={item.project.name}
                      awards={item.awards.map((award) => ({
                        id: award.id,
                        title: award.title,
                        currentRevisionId:award.current_handoff_revision_id,
                        rescinded: isRescindedAward(award),
                        spendingStatus: award.spending_status,
                        closureBasis: award.closure_basis,
                        closedAt: award.closed_at,
                        closureNote: award.closure_note,
                        reopenedAt: award.reopened_at,
                      }))}
                      canClose={canCloseOutAwards}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </article>
  );
}
