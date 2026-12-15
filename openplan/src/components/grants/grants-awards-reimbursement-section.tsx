import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { comparableAwardFunding, comparableFundingText } from "@/lib/grants/award-handoff";
import { AwardFundingFacts } from "@/components/grants/award-funding-facts";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InvoiceTriageLinkCopy } from "@/components/invoicing/invoice-triage-link-copy";
import { InvoiceRecordComposer } from "@/components/invoicing/invoice-record-composer";
import { FundingAwardCloseoutPanel } from "@/components/grants/funding-award-closeout-control";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/state-block";
import {
  INTERIM_DEFAULT_RATIONALE,
  type ReimbursementProfileBinding,
} from "@/lib/invoicing/reimbursement-profile-binding";
import {
  projectFundingReimbursementTone,
  type ProjectFundingReimbursementStatus,
} from "@/lib/projects/funding";
import { buildInvoiceTriageHref } from "@/lib/invoicing/triage-links";
import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import { summarizeGrantsReimbursement } from "@/lib/grants/reimbursement-summary";
import {
  formatCurrency,
  formatDateTime,
  getReimbursementActionLabel,
  isDecisionSoon,
  isInvoiceOverdue,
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
    obligationMetCount?: number;
    latestObligationMetOn?: string | null;
    committedFundingAmount: number;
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
  awards: { id: string; title: string }[];
  summary: { uninvoicedAwardAmount: number };
  nextObligationAward: { id: string } | null;
};

function obligationLabel({ awards, summary, nextObligationAward, obligationDatesUnavailable }: ProjectFundingStack) {
  if (obligationDatesUnavailable) return "Obligation dates unavailable";
  if (awards.some((award) => award.latest_handoff_revision_id || award.current_handoff_revision_id)) {
    return "Check obligation dates in the award conditions";
  }
  if (nextObligationAward && summary.nextObligationAt) {
    return `Next obligation ${nextObligationAward.title} · ${formatDateTime(summary.nextObligationAt)}`;
  }
  if (summary.obligationMetCount === awards.length && summary.latestObligationMetOn) {
    return `${awards.length === 1 ? "Obligated" : "All obligated, latest"} on ${summary.latestObligationMetOn}`;
  }
  return "Next obligation date not recorded";
}

export function GrantsAwardsReimbursementSection({
  fundingAwardsCount,
  fundingProjectStacks,
  committedAwardAmount,
  trackedMatchAmount,
  uninvoicedCommittedAmount,
  overClaimedAwardAmount = 0,
  overClaimedAwardCount = 0,
  awardWatchCount,
  linkedInvoiceSummary,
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
  trackedMatchAmount: number;
  uninvoicedCommittedAmount: number;
  /** Claimed gross above each award's ceiling, summed award by award; never netted into Uninvoiced. */
  overClaimedAwardAmount?: number;
  overClaimedAwardCount?: number;
  awardWatchCount: number;
  /**
   * `claimedNetAmount`, not `totalNetAmount`. The register total includes
   * rejected claims; a "Requested" figure that counts money the funder refused
   * overstates what has been drawn and understates what is left to invoice.
   * `rejectedNetAmount`/`rejectedCount` are carried so the refused amount can be
   * DISCLOSED rather than merely dropped — an unreported amount is not zero.
   */
  linkedInvoiceSummary: {
    claimedNetAmount: number;
    paidNetAmount: number;
    outstandingNetAmount: number;
    rejectedNetAmount: number;
    rejectedCount: number;
  };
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
  /**
   * Whether this reader may record an award close-out — a different permission
   * from `canWriteInvoices`, not a shade of it. The close-out route authorizes
   * on `programs.write` (owner/admin/member); invoice writing is `invoices.write`
   * (owner/admin).
   *
   * Required — not optional with a fallback to `canWriteInvoices` — because that
   * fallback is exactly how this shipped broken: the only caller omitted the
   * prop, the narrower invoice permission quietly stood in, and no member ever
   * saw the control for an action the server would have accepted from them. A
   * silent narrowing reads as caution and behaves as a defect; a required prop
   * makes a caller that has not thought about it fail to compile.
   */
  canCloseOutAwards: boolean;
}) {
  const awardProjectsUnavailable = fundingProjectStacks.length === 0 && fundingAwardsCount > 0;
  const awards = fundingProjectStacks.flatMap((stack)=>stack.awards);
  const managed = awards.some((award)=>award.latest_handoff_revision_id || award.current_handoff_revision_id);
  const comparable = managed ? comparableAwardFunding(awards) : null;
  const stacks = fundingProjectStacks.map((stack) => ({ ...stack, reimbursement: summarizeGrantsReimbursement(stack) }));
  const hasClosedAwards = stacks.some((stack) => stack.reimbursement.hasClosedAwards);
  const displayedUninvoiced = hasClosedAwards
    ? managed || awards.length !== fundingAwardsCount ? Number.NaN
      : stacks.reduce((sum, stack) => sum + stack.reimbursement.uninvoicedAwardAmount, 0)
    : uninvoicedCommittedAmount;
  const reimbursementNotStartedCount = stacks.filter((stack) => stack.reimbursement.reimbursementStatus === "not_started").length;
  const reimbursementActiveCount = stacks.filter((stack) => ["drafting", "in_review", "partially_paid"].includes(stack.reimbursement.reimbursementStatus)).length;
  const reimbursementPaidCount = stacks.filter((stack) => stack.reimbursement.reimbursementStatus === "paid").length;
  const financiallyClosedCount = stacks.filter((stack) => stack.reimbursement.financiallyClosed).length;
  const closureUnassessedCount = stacks.filter((stack) => stack.reimbursement.closureUnassessed).length;
  const composerStack = reimbursementComposerStack ? (() => {
    const stack = stacks.find((item) => item.project.id === reimbursementComposerStack.project.id);
    if (!stack) return reimbursementComposerStack;
    const openIds = new Set(stack.reimbursement.openAwardIds);
    const composerAwards = reimbursementComposerStack.awards.filter((award) => openIds.has(award.id));
    if (!composerAwards.length) return null;
    return {
      ...reimbursementComposerStack, awards: composerAwards,
      nextObligationAward: openIds.has(reimbursementComposerStack.nextObligationAward?.id ?? "")
        ? reimbursementComposerStack.nextObligationAward : null,
    };
  })() : null;
  return (
    <article id="grants-awards-reimbursement" className="module-section-surface">
      {comparable ? <AwardFundingFacts snapshot={comparable} /> : null}
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Workspace awards and reimbursement status</h2>
          <p className="module-section-description">
            The same funding records shown on each project, brought together in one workspace view so you can see where award dollars are still uninvoiced, in flight, or fully reimbursed.
          </p>
        </div>
        <StatusBadge tone={fundingProjectStacks.length > 0 ? "info" : "neutral"}>
          {awardProjectsUnavailable
            ? "Projects unavailable"
            : `${fundingProjectStacks.length} project${fundingProjectStacks.length === 1 ? "" : "s"}`}
        </StatusBadge>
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
          <p className="module-summary-detail">Committed awards recorded in the current workspace.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Committed dollars</p>
          <p className="module-summary-value text-base leading-tight">{comparable ? comparableFundingText(comparable) : formatCurrency(committedAwardAmount)}</p>
          <p className="module-summary-detail">Awarded funding already committed to projects.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Match tracked</p>
          <p className="module-summary-value text-base leading-tight">{comparable ? comparableFundingText(comparable,'match') : formatCurrency(trackedMatchAmount)}</p>
          <p className="module-summary-detail">Local or partner match attached to committed awards.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Requested</p>
          <p className="module-summary-value text-base leading-tight">{formatCurrency(linkedInvoiceSummary.claimedNetAmount)}</p>
          <p className="module-summary-detail">
            Award-linked invoice dollars claimed from funders: in review, submitted, approved, or paid. Drafts are not yet claims.
            {linkedInvoiceSummary.rejectedCount > 0
              ? ` ${formatCurrency(linkedInvoiceSummary.rejectedNetAmount)} across ${linkedInvoiceSummary.rejectedCount} rejected record${linkedInvoiceSummary.rejectedCount === 1 ? "" : "s"} is excluded here and from Uninvoiced.`
              : ""}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Uninvoiced</p>
          <p className="module-summary-value text-base leading-tight">{formatCurrency(displayedUninvoiced)}</p>
          <p className="module-summary-detail">Open award ceilings less gross claims, summed award by award. Released balances are excluded. A rejected claim is not counted as requested; any replacement still depends on the award&apos;s open status and terms. Imported or unverified closures leave availability unassessed.</p>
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
          <p className="module-summary-detail">Award records currently flagged watch or critical.</p>
        </div>
      </div>

      <div className="module-inline-list">
        <span className="module-inline-item"><strong>{reimbursementNotStartedCount}</strong> not started</span>
        <span className="module-inline-item"><strong>{reimbursementActiveCount}</strong> active reimbursement</span>
        <span className="module-inline-item"><strong>{reimbursementPaidCount}</strong> fully reimbursed</span>
        {financiallyClosedCount > 0 ? <span className="module-inline-item"><strong>{financiallyClosedCount}</strong> financially closed</span> : null}
        {closureUnassessedCount > 0 ? <span className="module-inline-item"><strong>{closureUnassessedCount}</strong> closure needs verification</span> : null}
        <span className="module-inline-item"><strong>{formatCurrency(linkedInvoiceSummary.paidNetAmount)}</strong> paid</span>
        <span className="module-inline-item"><strong>{formatCurrency(linkedInvoiceSummary.outstandingNetAmount)}</strong> outstanding</span>
      </div>

      {fundingProjectStacks.length === 0 ? (
        <div className="mt-5">
          <EmptyState
            title={awardProjectsUnavailable ? "Project award summaries unavailable" : "No recorded awards yet"}
            description={awardProjectsUnavailable
              ? "Award records exist in this workspace, but their project summaries are unavailable in this view."
              : "Record an award to track its project's reimbursement requests, invoices and obligation dates here."}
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
              {activeFocusedProjectId === composerStack.project.id ? (
                <div className="mb-3 rounded-2xl border border-sky-300/70 bg-sky-50/80 px-4 py-3 text-sm text-sky-950 dark:border-sky-700/60 dark:bg-sky-950/25 dark:text-sky-100">
                  <p className="font-semibold tracking-tight">Focused from workspace queue</p>
                  <p className="mt-1">This reimbursement composer is pre-targeted to {composerStack.project.name} so the grants command board can start the exact packet it flagged next.</p>
                </div>
              ) : null}
              {reimbursementProfile?.selection === "interim_unconfigured_default" ? (
                <div className="mb-3 rounded-2xl border-l-2 border-sky-300/80 bg-sky-50/80 px-4 py-3 text-sm text-sky-950 dark:border-sky-800/60 dark:bg-sky-950/25 dark:text-sky-100">
                  Reimbursement postures here come from the {reimbursementProfile.profileName} profile as an
                  interim default: {INTERIM_DEFAULT_RATIONALE}
                </div>
              ) : null}
              <InvoiceRecordComposer
                workspaceCalendar={workspaceCalendar}
                workspaceId={workspaceId}
                projects={[composerStack.project]}
                fundingAwards={composerStack.awards.map((award) => ({
                  id: award.id,
                  title: award.title,
                  projectId: composerStack.project.id,
                }))}
                canWrite={canWriteInvoices}
                defaultProjectId={composerStack.project.id}
                defaultFundingAwardId={composerStack.nextObligationAward?.id ?? composerStack.awards[0]?.id ?? null}
                defaultInvoiceNumber={`${composerStack.project.name.replace(/\s+/g, " ").trim().slice(0, 32)} reimbursement`}

                titleLabel="Start the lead reimbursement record now"
                description="Record the first invoice against this award right here in Grants, so reimbursement tracking starts immediately. Deeper invoice work can continue from the project's own page."
                reimbursementProfile={reimbursementProfile}
              />
            </div>
          ) : null}

          <div className="mt-5 module-record-list">
            {stacks.map((item) => {
              const presentation = item.reimbursement;
              const terms = item.awards.some((award) => award.latest_handoff_revision_id || award.current_handoff_revision_id)
                ? comparableAwardFunding(item.awards) : null;
              const exactBillingTriageInvoice = resolveProjectExactBillingTriageTarget(item.linkedInvoices.filter((invoice) => presentation.openAwardIds.includes(invoice.funding_award_id ?? "")));
              const actionLabel = presentation.financiallyClosed ? "Review closed reimbursement records"
                : presentation.closureUnassessed && presentation.openAwardIds.length === 0 ? "Review closure records"
                  : getReimbursementActionLabel(presentation.reimbursementStatus);
              const exactBillingTriageHref = exactBillingTriageInvoice
                ? buildInvoiceTriageHref({
                    workspaceId,
                    invoiceId: exactBillingTriageInvoice.id,
                    linkage: "linked",
                    overdue: isInvoiceOverdue(exactBillingTriageInvoice.status, exactBillingTriageInvoice.due_date) ? "overdue" : "all",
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
                      {activeFocusedProjectId === item.project.id ? <StatusBadge tone="info">Focused from workspace queue</StatusBadge> : null}
                      <StatusBadge tone="info">{item.awards.length} award{item.awards.length === 1 ? "" : "s"}</StatusBadge>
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
                        <p className="module-record-stamp">Updated {formatDateTime(item.latestAwardUpdatedAt)}</p>
                      </div>
                      <p className="module-record-summary">{presentation.reimbursementReason}</p>
                    </div>

                    {terms ? <AwardFundingFacts snapshot={terms} /> : null}
                    <div className="module-record-meta">
                      {item.awards.map((award) => <Link key={award.id} className="module-record-chip underline" href={`/grants/award-conditions?awardId=${award.id}`}>Conditions: {award.title}</Link>)}
                      <span className="module-record-chip">Recorded award ceilings {terms ? comparableFundingText(terms) : formatCurrency(item.summary.committedFundingAmount)}</span>
                      <span className="module-record-chip">Match {terms ? comparableFundingText(terms, "match") : formatCurrency(item.summary.committedMatchAmount)}</span>
                      <span className="module-record-chip">Requested {formatCurrency(item.summary.requestedReimbursementAmount)}</span>
                      <span className="module-record-chip">Paid {formatCurrency(item.summary.paidReimbursementAmount)}</span>
                      <span className="module-record-chip">Outstanding {formatCurrency(item.summary.outstandingReimbursementAmount)}</span>
                      <span className="module-record-chip">Uninvoiced {formatCurrency(presentation.uninvoicedAwardAmount)}</span>
                      {presentation.retentionHeld ? <span className="module-record-chip">Held from paid requests {formatCurrency(presentation.retentionHeld)}</span> : null}
                      {presentation.overClaimedAmount ? <span className="module-record-chip">Above individual ceilings {formatCurrency(presentation.overClaimedAmount)}</span> : null}
                      {presentation.hasReleasedBalance ? <span className="module-record-chip">Released balance {presentation.releasedAmount === null ? "Unassessed" : formatCurrency(presentation.releasedAmount)}</span> : null}
                      <span className="module-record-chip">{obligationLabel(item)}</span>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
                      <Link
                        href={exactBillingTriageHref ?? `/projects/${item.project.id}#project-invoices`}
                        className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
                      >
                        {exactBillingTriageHref
                          ? `${actionLabel} in billing triage`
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
                      projectName={item.project.name}
                      awards={item.awards.map((award) => ({
                        id: award.id,
                        title: award.title,
                        currentRevisionId:award.current_handoff_revision_id,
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
