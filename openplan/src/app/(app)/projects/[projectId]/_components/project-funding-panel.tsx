import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import type { PacketFreshnessStanding } from "@/lib/reports/packet-freshness-rules";
import type { ReportPacketFreshness } from "@/lib/reports/catalog";
import { comparableFundingTotals, isOrdinaryUsdAward, isRescindedAward, matchLeftOutText, releasedAtCloseoutText } from "@/lib/grants/award-handoff";
import { AwardFundingFacts, AwardFundingNote } from "@/components/grants/award-funding-facts";
import { formatCurrency, formatCurrencyTotals, REQUEST_AMOUNT_NOT_KNOWN, requestAmount, requestRetention } from "@/lib/grants/award-currency";
import { formatMoney } from "@/lib/money/format";
import { ManagedAwardLedgerFacts } from "@/components/grants/managed-award-ledger-facts";
import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";
import { ProjectFundingAwardCreator } from "@/components/projects/project-funding-award-creator";
import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { ReimbursementWorksheetDownload } from "@/components/invoicing/reimbursement-worksheet-download";
import { AwardExpenditureDeadlineControl } from "@/components/projects/award-expenditure-deadline-control";
import { AwardContributions } from "@/components/projects/award-contributions";
import type { ContributionRead } from "@/lib/grants/award-contributions";
import { AwardDetailsEditor } from "@/components/projects/award-details-editor";
import { AwardObligatedOnControl } from "@/components/projects/award-obligated-on-control";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDeadline } from "@/lib/grants/deadline-edit";
import { buildFocusedGrantsAwardConversionHref } from "@/lib/grants/page-helpers";
import { requestsLeftOutText, requestTotalsText } from "@/lib/grants/reimbursement-summary";
import type { BillingInvoiceSummary } from "@/lib/invoicing/invoice-records";
import {
  FUNDING_AWARD_CLOSED_SPENDING_STATUS,
  describeFundingAwardClosureBasis,
  formatFundingAwardClosureBasisLabel,
  formatFundingAwardMatchPostureLabel,
  formatFundingAwardRiskFlagLabel,
  formatFundingAwardSpendingStatusLabel,
  fundingOpportunityBadges,
  fundingAwardClosureBasisTone,
  fundingAwardMatchPostureTone,
  fundingAwardMatchZeroOrBlankText,
  fundingAwardRiskFlagTone,
  fundingAwardSpendingStatusTone,
  isFundingAwardMatchZeroOrBlank,
  summarizePursuedDollars,
} from "@/lib/programs/catalog";
import { buildAwardDrawdownLedger, type AwardDrawdownLedger } from "@/lib/invoicing/drawdown-ledger";
import {
  GAP_LEAVES_OUT,
  buildProjectFundingProfileScan,
  CLOSED_AWARD_REVIEW,
  buildProjectFundingStackSummary,
  projectFundingProfileScanTone,
  projectFundingReimbursementTone,
  projectFundingStackTone,
  fundingWords,
} from "@/lib/projects/funding";
import {
  fmtCurrency,
  fmtDateTime,
  recordCodeLabel,
  toneForInvoiceStatus,
} from "./_helpers";
import type {
  BillingInvoice,
  FundingAward,
  FundingOpportunity,
  ProjectFundingProfileRow,
} from "./_types";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type FundingStackSummary = ReturnType<typeof buildProjectFundingStackSummary>;

/**
 * The award row plus the closure-provenance columns from 20260729000001.
 *
 * An optional widening rather than a change to `FundingAward`, because whether
 * these arrive is a property of the page's `.select()` and not of the table:
 * `undefined` is a caller that did not ask for the column, `null` is a row that
 * carries no basis. Both are rendered as "not known" below, and neither is ever
 * rendered as an earned close-out — an award closed on a planner's say-so must
 * not become indistinguishable from one verified against paid invoices just
 * because a page forgot a column.
 */
type FundingAwardWithClosureProvenance = FundingAward & {
  closure_basis?: string | null;
  closed_at?: string | null;
  closure_note?: string | null;
  reopened_at?: string | null;
};

/**
 * How a closed award came to be closed, in the same words the close-out control
 * on /grants uses — both read the vocabulary out of the programs catalog, so a
 * planner meets one language for one fact rather than two.
 *
 * Rendered only for a closed award. An open one has no basis by construction
 * (the schema's coherence CHECK ties the two together), so showing this block
 * there would turn a legitimate NULL into an apparent gap in the record.
 */
function FundingAwardClosureProvenance({ award, timeZone }: { award: FundingAwardWithClosureProvenance; timeZone: string }) {
  return (
    <div className="mt-3 rounded-[0.5rem] border border-border/60 bg-background/70 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={fundingAwardClosureBasisTone(award.closure_basis)}>
          {formatFundingAwardClosureBasisLabel(award.closure_basis)}
        </StatusBadge>
        {award.closed_at ? (
          <span className="text-xs text-muted-foreground">Closed {fmtDateTime(award.closed_at, timeZone)}</span>
        ) : null}
        {award.reopened_at ? (
          <StatusBadge tone="warning">Re-opened {fmtDateTime(award.reopened_at, timeZone)}</StatusBadge>
        ) : null}
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {describeFundingAwardClosureBasis(award.closure_basis)}
      </p>
      {award.closure_note ? (
        <p className="mt-1.5 text-xs text-foreground">
          <span className="font-semibold">Stated basis:</span> {award.closure_note}
        </p>
      ) : null}
    </div>
  );
}

type ComparisonBackedFundingReport = {
  id: string;
  title: string;
  comparisonDigest: { headline: string; detail: string } | null;
  packetStanding?: PacketFreshnessStanding;
  packetFreshness?: ReportPacketFreshness;
  evidenceChainDigest?: { blockedGateDetail?: string | null } | null;
} | null;

type ProjectFundingPanelProps = {
  projectId: string;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
  /** The same calendar, for the new award form to enter its time on and name. */
  calendar: WorkspaceCalendar | null;
  /**
   * The workspace this project belongs to, needed by the per-award reimbursement
   * worksheet download (the route answers 404 on a workspace mismatch rather
   * than disclosing that an award exists elsewhere).
   *
   * Required, with no fallback to a lookup inside this component: a panel that
   * quietly guessed its own workspace would produce worksheet links that fail as
   * "award not found", which reads as missing data and is a wiring bug.
   */
  workspaceId: string;
  /**
   * Whether this reader may edit an award — `programs.write`, the action the
   * award PATCH route authorizes on. Required, not optional: an optional write
   * flag defaulting either way is how a control ends up offered to someone the
   * server will refuse, or hidden from someone it would have accepted.
   */
  canWriteAwards: boolean;
  projectFundingProfile: ProjectFundingProfileRow | null;
  projectFundingProfileReadFailed?: boolean;
  projectFundingProfilePending: boolean;
  fundingAwardsPending: boolean;
  /**
   * The award read FAILED for a reason that is not a pending migration.
   *
   * Distinct from `fundingAwardsPending` because the two are different facts
   * and only one of them is reassuring: "your database is behind a migration"
   * is fixable and expected, while "the award read was refused" means the
   * dollar figures on this panel are unknown. Both suppress the award stack,
   * because every number in it — committed, still unfunded, and the sentence
   * that combines them — is computed from rows that did not arrive, and a $0
   * committed total over an agency's real awards is the reassuring direction of
   * the error.
   */
  fundingAwardsReadFailed?: boolean;
  fundingOpportunitiesPending: boolean;
  /** True when the opportunity read FAILED for a reason the pending check does not own. */
  fundingOpportunitiesReadFailed?: boolean;
  fundingAwards: FundingAwardWithClosureProvenance[];
  fundingOpportunities: (FundingOpportunity & { awardRecorded?: boolean })[];
  fundingStackSummary: FundingStackSummary;
  fundingNeedAmount: number;
  committedFundingAmount: number;
  committedMatchAmount: number;
  likelyFundingAmount: number;
  remainingFundingGap: number;
  awardWatchCount: number;
  nextObligationAward: FundingAward | null;
  pursueFundingCount: number;
  monitorFundingCount: number;
  skipFundingCount: number;
  openFundingCount: number;
  invoiceSummaryByFundingAwardId: Map<string, BillingInvoiceSummary>;
  invoiceRecordsByFundingAwardId: Map<string, BillingInvoice[]>;
  unlinkedProjectInvoices: BillingInvoice[];
  unlinkedProjectInvoiceSummary: BillingInvoiceSummary;
  comparisonBackedFundingReport: ComparisonBackedFundingReport;
  reportEvidenceUnavailable?: boolean;
  reviewedReportCount?: number;
  /** Set when the award invoice read failed or its length differs from its exact count: every award reimbursement figure is withheld with this reason. */
  awardInvoiceTotalsWithheldReason?: string | null;
  /** Owner or admin (awards.close): may record an award as already closed. */
  canCloseAwards?: boolean;
  contributionRead?: ContributionRead & { userId: string };
  /** Set when the project invoice read failed or came back short: the unlinked total is withheld with this reason. */
  projectInvoiceTotalsWithheldReason?: string | null;
};

/**
 * The award's match as a planner reads it. A typed $0 match cannot be told
 * from a match nobody entered, and this line says both are possible rather
 * than calling a typed zero "not recorded".
 */
function awardMatchText(amount: number | string | null | undefined, posture: string | null | undefined): string {
  if (isFundingAwardMatchZeroOrBlank(amount, posture)) return fundingAwardMatchZeroOrBlankText();
  return Number(amount ?? 0) !== 0 ? `${fmtCurrency(amount)} required` : "not required";
}

/** A posture label is a phrase. It wraps inside its column instead of running over the next one. */
const WRAPPING_BADGE = "max-w-full whitespace-normal";

export function ProjectFundingPanel({
  projectId,
  timeZone,
  calendar,
  workspaceId,
  canWriteAwards,
  projectFundingProfile,
  projectFundingProfileReadFailed = false,
  projectFundingProfilePending,
  fundingAwardsPending,
  fundingAwardsReadFailed = false,
  fundingOpportunitiesPending,
  fundingOpportunitiesReadFailed = false,
  fundingAwards,
  fundingOpportunities,
  fundingStackSummary,
  fundingNeedAmount,
  committedFundingAmount,
  committedMatchAmount,
  likelyFundingAmount,
  remainingFundingGap,
  awardWatchCount,
  nextObligationAward,
  pursueFundingCount,
  monitorFundingCount,
  skipFundingCount,
  openFundingCount,
  invoiceSummaryByFundingAwardId,
  invoiceRecordsByFundingAwardId,
  unlinkedProjectInvoices,
  unlinkedProjectInvoiceSummary,
  comparisonBackedFundingReport,
  reportEvidenceUnavailable = false,
  reviewedReportCount,
  awardInvoiceTotalsWithheldReason = null,
  projectInvoiceTotalsWithheldReason = null,
  contributionRead,
  canCloseAwards = false,
}: ProjectFundingPanelProps) {
  const { obligationReviewCount, obligationMetCount, latestObligationMetOn, awardCount, comparableFunding } = fundingStackSummary;
  const emptyFunding = !projectFundingProfile && !projectFundingProfileReadFailed && !projectFundingProfilePending
    && !fundingAwardsPending && !fundingAwardsReadFailed && fundingAwards.length === 0
    && !fundingOpportunitiesPending && !fundingOpportunitiesReadFailed && fundingOpportunities.length === 0
    && !awardInvoiceTotalsWithheldReason && !projectInvoiceTotalsWithheldReason && !unlinkedProjectInvoices.length
    && !comparisonBackedFundingReport && !reportEvidenceUnavailable && !comparableFunding;
  const releasedText = comparableFunding ? null : releasedAtCloseoutText(fundingStackSummary);
  const awardMoneyRecorded = committedFundingAmount > 0 || Boolean(fundingStackSummary.committedReleasedAmount);
  const allObligated = obligationMetCount > 0 && obligationMetCount === awardCount;
  const obligationTitle = nextObligationAward?.title ?? (comparableFunding ? "Review award conditions" : obligationReviewCount > 0 ? CLOSED_AWARD_REVIEW.label : allObligated ? "Obligated" : obligationMetCount > 0 ? "Date missing" : "No obligation date recorded");
  const obligationDetail = nextObligationAward
    ? `Obligation due ${fmtDateTime(nextObligationAward.obligation_due_at, timeZone)}.${comparableFunding ? " Check the award conditions for other dates." : ""}`
    : comparableFunding ? "Check the obligation dates for each award version."
    : obligationReviewCount > 0 ? CLOSED_AWARD_REVIEW.detail
    : allObligated && !latestObligationMetOn ? "No obligation deadline is ahead."
    : allObligated ? `${awardCount === 1 ? "Obligated" : "All obligated, latest"} on ${formatWorkDeadlineDate(latestObligationMetOn)}. No obligation deadline is ahead.`
    : obligationMetCount > 0 ? `${obligationMetCount} of ${awardCount} awards obligated. Check the missing obligation date.`
    : "Add obligation dates to your awards and this will warn you before a deadline passes.";
  // A pursued call with no amount is counted apart, never added as $0.
  const pursuedDollars = summarizePursuedDollars(fundingOpportunities, fundingAwards);
  // Which calls are won, and so every figure below but the total, rests on the awards.
  const awardsUnread = fundingAwardsReadFailed || fundingAwardsPending;
  const likelyUnread = awardsUnread ? "The awards for these calls could not be read."
    : fundingOpportunitiesReadFailed || fundingOpportunitiesPending ? "Funding calls could not be read." : null;
  const { gapAtMost, pursuedWithoutAmountCount } = fundingStackSummary;
  const likelyPhrase = likelyUnread ? "likely amount unknown" : pursuedDollars.amount === null ? "likely amount not recorded"
    : `${pursuedWithoutAmountCount > 0 ? "at least " : ""}${fmtCurrency(likelyFundingAmount)} likely`;
  const usage = fundingStackSummary.reimbursementCoverageRatio;
  const percentOfCeilings = usage === null ? null
    : usage > 0 && usage < 0.01 ? "Less than 1%"
      : usage > 0.99 && usage < 1 ? "More than 99%" : `${Math.round(usage * 100)}%`;
  const fundingProfileScan = buildProjectFundingProfileScan({
    summary: fundingStackSummary,
    profileUnread: projectFundingProfileReadFailed,
    timeZone,
    hasComparisonEvidence: Boolean(comparisonBackedFundingReport?.comparisonDigest),
    comparisonStanding: comparisonBackedFundingReport?.packetStanding,
    comparisonGovernanceHold: Boolean(comparisonBackedFundingReport?.evidenceChainDigest?.blockedGateDetail),
    reportEvidenceUnavailable,
    reviewedReportCount,
    unlinkedInvoiceCount: unlinkedProjectInvoices.length,
    unlinkedInvoiceAmount: projectInvoiceTotalsWithheldReason ? undefined : unlinkedProjectInvoiceSummary.totalNetAmount,
  });
  /**
   * Per-award claim posture from the linked reimbursement invoices only —
   * unlinked project invoices deliberately never count toward an award here.
   *
   * `buildAwardDrawdownLedger`, and NOT a second summariser living in
   * `projects/funding.ts`. There were two: this line and the worksheet button
   * ten lines below it — which calls itself "the printable form of the two
   * lines above" — answered "how much has this award claimed" differently. The
   * panel summed NET over every non-rejected status including drafts; the
   * worksheet sums GROSS over the four claimed statuses. On an award with a
   * $50,000 draft the two disagreed by $50,000, and a planner comparing the
   * screen to the PDF they had just downloaded had no way to tell which was
   * right. The old function is deleted rather than fixed: two definitions of
   * claimed is the defect, and a corrected second definition is still a second
   * definition.
   */
  const awardDrawdownLedgers = new Map<string, AwardDrawdownLedger>(
    fundingAwards.flatMap((award) => {
      const built = buildAwardDrawdownLedger({
        award: {
          ...award,
          awarded_amount: award.awarded_amount,
          match_amount: award.match_amount,
          match_posture: award.match_posture,
        },
        invoiceRead: awardInvoiceTotalsWithheldReason
          ? { ok: false, pending: false, message: awardInvoiceTotalsWithheldReason }
          : { ok: true, invoices: invoiceRecordsByFundingAwardId.get(award.id) ?? [] },
      });
      return built.ok ? [[award.id, built.ledger] as const] : [];
    })
  );

  return (
    <article id="project-funding-opportunities" className="module-section-surface">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <CalendarClock className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Funding needs and awards</h2>
            {comparableFunding ? <AwardFundingNote /> : <p className="module-section-description">
              {emptyFunding ? "No funding needs, awards or opportunities recorded." : "What the project needs, what is committed and what you are pursuing."}
            </p>}
          </div>
        </div>
      </div>

      {fundingAwardsReadFailed ? (
        <div className="module-alert mt-5 text-sm">
          Funding awards could not be read, so awards and totals are unavailable, not zero. Reload the
          page to try again.
        </div>
      ) : projectFundingProfilePending || fundingAwardsPending ? (
        <SetupPendingNotice className="mt-5" consequence="Funding awards are not shown, which does not mean this project has none.">
          Funding stack and award records appear after the funding award migrations are applied to the database.
        </SetupPendingNotice>
      ) : (
        <>
          {!emptyFunding && <>
          <div className="module-summary-grid cols-6 mt-5">
            <div className="module-summary-card">
              <p className="module-summary-label">Funding need</p>
              {/* A need nobody entered is not a zero need (lane 84). */}
              <p className="module-summary-value text-base leading-tight">{projectFundingProfileReadFailed ? "Unavailable" : projectFundingProfile?.funding_need_amount == null ? "Not recorded" : fmtCurrency(comparableFunding ? projectFundingProfile.funding_need_amount : fundingNeedAmount)}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Committed awards</p>
              <p className="module-summary-value text-base leading-tight">{comparableFunding ? formatCurrencyTotals(comparableFundingTotals(comparableFunding, "ceiling")) : fmtCurrency(committedFundingAmount)}</p>
              {comparableFunding?.reasons.map((reason) => <p key={reason} className="module-summary-detail">{reason}</p>)}
              {releasedText ? <p className="module-summary-detail">{releasedText}.</p> : null}
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Likely pursued</p>
              <p className="module-summary-value text-base leading-tight">{likelyUnread ? "Unknown" : pursuedDollars.amount === null ? "Not recorded" : fmtCurrency(comparableFunding ? pursuedDollars.amount : likelyFundingAmount)}</p>
              <p className="module-summary-detail">{likelyUnread ?? pursuedDollars.note}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Still unfunded</p>
              <p className="module-summary-value text-base leading-tight">{!projectFundingProfileReadFailed && !comparableFunding && projectFundingProfile?.funding_need_amount != null ? `${gapAtMost ? "At most " : ""}${fmtCurrency(remainingFundingGap)}` : "Not assessed"}</p>
              <p className="module-summary-detail">After committed awards and likely dollars, {GAP_LEAVES_OUT}.</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Required match</p>
              <p className="module-summary-value text-base leading-tight">{comparableFunding ? formatCurrencyTotals(comparableFundingTotals(comparableFunding, "match")) : formatCurrency(fundingStackSummary.recordedMatchRequirement)}</p>
              {!comparableFunding && <p className="module-summary-detail">{Number.isFinite(committedMatchAmount) ? `Confirmed contributions ${formatCurrency(committedMatchAmount)}.` : "Contributions unverified."}</p>}
              {!comparableFunding && matchLeftOutText(fundingAwards) ? <p className="module-summary-detail">{matchLeftOutText(fundingAwards)}</p> : null}
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Award risk</p>
              <p className="module-summary-value">{awardWatchCount}</p>
              <p className="module-summary-detail">Flagged watch or critical.</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3 mt-5">
            <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
              <h3 className="text-sm font-semibold text-foreground">Committed and likely funding</h3>
              {projectFundingProfileReadFailed ? (
                <p className="mt-2 text-sm" role="alert">Funding profile unavailable. Reload the project to check the funding need and match target before editing.</p>
              ) : <>
                <div className="mt-2">
                  <StatusBadge className={WRAPPING_BADGE} tone={projectFundingStackTone(fundingStackSummary.pipelineStatus)}>{fundingWords(fundingStackSummary.pipelineLabel)}</StatusBadge>
                </div>
                {comparableFunding && projectFundingProfile?.funding_need_amount != null ? null : <p className="mt-2 text-sm text-muted-foreground">
                  {fundingStackSummary.hasTargetNeed
                    ? `${gapAtMost ? "At least " : ""}${Math.round((fundingStackSummary.pipelineCoverageRatio ?? 0) * 100)}% covered by committed + likely funding`
                    : "Funding target not set yet"}
                </p>}
                <p className="mt-2 text-sm text-muted-foreground">
                  {fundingStackSummary.hasTargetNeed
                    ? `${fmtCurrency(committedFundingAmount)} committed, ${likelyPhrase}, leaving ${gapAtMost ? "at most " : ""}${fmtCurrency(remainingFundingGap)} still unfunded, ${GAP_LEAVES_OUT}, against a ${fmtCurrency(fundingNeedAmount)} target need.`
                    : fundingWords(fundingStackSummary.pipelineReason)}
                </p>
              </>}
              {comparisonBackedFundingReport?.comparisonDigest ? (
                <div className="module-note mt-3 text-sm">
                  Saved comparison context from {comparisonBackedFundingReport.title} requires evidence review before reuse. It is planning evidence to review against each funding source, not proof of award likelihood.
                  {reportEvidenceUnavailable ? <p>Report evidence is unavailable. Retry the check before reuse.</p> : <>
                    {comparisonBackedFundingReport.packetFreshness ? <p>{comparisonBackedFundingReport.packetFreshness.label}. {comparisonBackedFundingReport.packetFreshness.detail}</p> : null}
                    {comparisonBackedFundingReport.evidenceChainDigest?.blockedGateDetail ? <p>{comparisonBackedFundingReport.evidenceChainDigest.blockedGateDetail}</p> : null}
                  </>}
                </div>
              ) : null}
            </div>
            <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
              <h3 className="text-sm font-semibold text-foreground">Reimbursement claims</h3>
              <div className="mt-2">
                <StatusBadge className={WRAPPING_BADGE} tone={projectFundingReimbursementTone(fundingStackSummary.reimbursementStatus)}>
                  {fundingWords(fundingStackSummary.reimbursementLabel)}
                </StatusBadge>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {awardInvoiceTotalsWithheldReason
                  ? "Totals withheld"
                  : fundingStackSummary.financiallyClosed ? "All awards closed"
                  : percentOfCeilings !== null
                    ? `${percentOfCeilings} of award ceilings used by gross claims`
                    : fundingStackSummary.awardCount ? "Claim coverage unassessed" : "No committed awards yet"}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {awardInvoiceTotalsWithheldReason
                  ? awardInvoiceTotalsWithheldReason
                  : fundingStackSummary.grossClaimedAmount !== null && awardMoneyRecorded
                    ? `${fmtCurrency(fundingStackSummary.grossClaimedAmount)} claimed gross. ${fmtCurrency(fundingStackSummary.requestedReimbursementAmount)} requested net, ${fmtCurrency(fundingStackSummary.paidReimbursementAmount)} paid and ${fmtCurrency(fundingStackSummary.outstandingReimbursementAmount)} outstanding.`
                    : fundingWords(fundingStackSummary.reimbursementReason)}
              </p>
              {fundingStackSummary.grossClaimedAmount !== null && awardMoneyRecorded ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {fundingStackSummary.closureUnassessed
                    ? "Check the closure records before using the remaining balance."
                    : `${fmtCurrency(fundingStackSummary.uninvoicedAwardAmount)} uninvoiced on open awards.`}
                  {fundingStackSummary.retentionHeld ? ` ${fmtCurrency(fundingStackSummary.retentionHeld)} held from paid requests.` : ""}
                  {fundingStackSummary.overClaimedAmount ? ` ${fmtCurrency(fundingStackSummary.overClaimedAmount)} above individual ceilings, excluded from the percentage.` : ""}
                  {fundingStackSummary.hasReleasedBalance
                    ? fundingStackSummary.releasedAmount === null ? " Released balance unassessed."
                      : ` ${fmtCurrency(fundingStackSummary.releasedAmount)} released at closeout.`
                    : ""}
                </p>
              ) : null}
              {unlinkedProjectInvoices.length > 0 ? (
                <div className="module-note mt-3 text-sm">
                  {unlinkedProjectInvoices.length} project invoice record{unlinkedProjectInvoices.length === 1 ? " is" : "s are"} still unlinked to a funding award{projectInvoiceTotalsWithheldReason ? "" : `, totaling ${fmtCurrency(unlinkedProjectInvoiceSummary.totalNetAmount)}`}. Until they are linked in the register below, they do not count toward the figures above.
                </div>
              ) : null}
            </div>
            <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
              <h3 className="text-sm font-semibold text-foreground">Next obligation</h3>
              <p className="mt-2 text-sm text-muted-foreground">{obligationTitle}</p>
              <p className="mt-2 text-sm text-muted-foreground">{obligationDetail}</p>
            </div>
          </div>

          <div className="mt-5 rounded-[0.75rem] border border-border/70 bg-background/80">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/60 px-5 py-4">
              <div>
                <h3 className="mt-1 text-base font-semibold text-foreground">Grant and RTP funding review</h3>
                <p className="mt-1 max-w-4xl text-sm text-muted-foreground">
                  This check does not establish legal compliance or predict an award.
                </p>
              </div>
              <div className="flex flex-col items-start gap-2 text-sm md:items-end">
                <StatusBadge tone={projectFundingProfileScanTone(fundingProfileScan.status)}>{fundingProfileScan.label}</StatusBadge>
                <p className="max-w-xl text-xs leading-relaxed text-muted-foreground md:text-right">Next action: {fundingProfileScan.nextAction}</p>
              </div>
            </div>
            <div className="divide-y divide-border/60">
              {fundingProfileScan.lanes.map((lane) => (
                <div key={lane.id} className="grid gap-3 px-5 py-4 md:grid-cols-[0.95fr_0.75fr_1.45fr_1.45fr] md:items-start">
                  <div>
                    <p className="text-sm font-semibold text-foreground">{lane.label}</p>
                    {lane.amount !== null ? <p className="mt-1 text-label text-muted-foreground">{[lane.amountLimit, fmtCurrency(lane.amount), lane.amountLabel].filter(Boolean).join(" ")}</p> : null}
                  </div>
                  <div>
                    {/* A grid child may be narrower than its content (globals.css), and a badge alone does not wrap. */}
                    <StatusBadge className={WRAPPING_BADGE} tone={projectFundingProfileScanTone(lane.status)}>{lane.statusLabel}</StatusBadge>
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">{lane.detail}</p>
                  <p className="text-sm leading-relaxed text-foreground">{lane.nextAction}</p>
                </div>
              ))}
            </div>
          </div>

          </>}
          {canWriteAwards ? (
            <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr] mt-5">
              {!projectFundingProfileReadFailed && <ProjectFundingProfileEditor
                projectId={projectId}
                initialFundingNeedAmount={projectFundingProfile?.funding_need_amount ?? null}
                initialLocalMatchNeedAmount={projectFundingProfile?.local_match_need_amount ?? null}
                initialNotes={projectFundingProfile?.notes ?? null}
              />}

              <ProjectFundingAwardCreator
                projectId={projectId}
                opportunityOptions={fundingOpportunities.map((opportunity) => ({ id: opportunity.id, title: opportunity.title }))}
                canRecordClosure={canCloseAwards}
                calendar={calendar}
              />
            </div>
          ) : null}

          {projectFundingProfile?.notes ? (
            <div className="module-note mt-5 text-sm">Funding notes: {projectFundingProfile.notes}</div>
          ) : null}

          {contributionRead?.problem ? <p role="alert" className="mt-5 text-sm">{contributionRead.problem}</p> : null}

          {emptyFunding ? null : fundingAwards.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">No funding awards are linked to this project yet.</div>
          ) : (
            <div className="mt-5 module-record-list">
              {fundingAwards.map((award) => {
                const awardInvoiceSummary = invoiceSummaryByFundingAwardId.get(award.id);
                const awardInvoices = invoiceRecordsByFundingAwardId.get(award.id) ?? [];
                const drawdownLedger = awardDrawdownLedgers.get(award.id) ?? null;
                const isClosedOut = award.spending_status === FUNDING_AWARD_CLOSED_SPENDING_STATUS;
                const rescinded = isRescindedAward(award);

                return (
                  <div key={award.id} id={`funding-award-${award.id}`} className="module-record-row scroll-mt-24">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        {rescinded ? <StatusBadge tone="danger">Rescinded by the funder</StatusBadge> : null}
                        <StatusBadge tone={fundingAwardMatchPostureTone(award.match_posture)}>
                          {formatFundingAwardMatchPostureLabel(award.match_posture)}
                        </StatusBadge>
                        {/*
                          A closed award is toned by HOW it closed, not by the
                          fact that it closed. Every "Fully spent" badge here was
                          the same success green whether the close-out was earned
                          against paid invoices, asserted by whoever imported the
                          award, or backfilled as unrecorded legacy — three
                          different facts wearing one reassuring colour, which is
                          how an assertion gets read as a finding. The green now
                          means what the earned basis means, and nothing else.
                        */}
                        <StatusBadge
                          tone={
                            isClosedOut
                              ? fundingAwardClosureBasisTone(award.closure_basis)
                              : fundingAwardSpendingStatusTone(award.spending_status)
                          }
                        >
                          {formatFundingAwardSpendingStatusLabel(award.spending_status)}
                        </StatusBadge>
                        <StatusBadge tone={fundingAwardRiskFlagTone(award.risk_flag)}>
                          {formatFundingAwardRiskFlagLabel(award.risk_flag)}
                        </StatusBadge>
                        {award.program ? <StatusBadge tone="info">{award.program.title}</StatusBadge> : null}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <h3 className="module-record-title">{award.title}</h3>
                          <Link className="text-sm underline" href={`/grants/award-conditions?awardId=${award.id}`}>Award conditions</Link>
                          <p className="module-record-stamp">Updated {fmtDateTime(award.updated_at, timeZone)}</p>
                        </div>
                        <p className="module-record-summary">{award.notes || "No award notes recorded yet."}</p>
                      </div>

                      {rescinded ? <p className="mt-1.5 text-label text-muted-foreground">
                        Ceiling before it was rescinded: {formatMoney(award.awarded_amount, { precision: "cents", currency: award.currency_code })}. Not counted in the totals.
                      </p> : !isOrdinaryUsdAward(award) ? <AwardFundingFacts award={award}/> : <p className="mt-1.5 text-label text-muted-foreground">
                        Awarded {fmtCurrency(award.awarded_amount)} · Match {awardMatchText(award.match_amount, award.match_posture)} · {awardInvoiceTotalsWithheldReason ? "Reimbursed and outstanding withheld" : `Reimbursed ${fmtCurrency(awardInvoiceSummary?.paidNetAmount ?? 0)} · Outstanding ${fmtCurrency(awardInvoiceSummary?.outstandingNetAmount ?? 0)}`}
                        {award.obligation_due_at ? ` · Obligation deadline ${fmtDateTime(award.obligation_due_at, timeZone)}` : ""}
                        {award.opportunity?.title ? ` · ${award.opportunity.title}` : ""}
                      </p>}

                      {/*
                        The lapse date sits with the obligation date because
                        they are the pair a planner confuses, and OpenPlan
                        cannot afford to help: obligating is committing the
                        money, expending is spending it, and the reminder lane
                        fires off this one. It renders even when unset — an
                        award with no lapse date gets no expenditure reminder,
                        and silence about that is indistinguishable from having
                        one.
                      */}
                      {award.latest_handoff_revision_id ? <Link className="text-sm underline" href={`/grants/award-conditions?awardId=${award.id}`}>Obligation, spending and report dates</Link> : <AwardExpenditureDeadlineControl
                        awardId={award.id}
                        expenditureDeadlineAt={award.expenditure_deadline_at}
                        canWrite={canWriteAwards}
                      />}
                      <AwardObligatedOnControl timeZone={timeZone} awardId={award.id} obligatedOn={award.obligated_on} canWrite={canWriteAwards} />
                      <AwardContributions award={award} calendar={calendar} workspaceId={workspaceId}
                        history={contributionRead?.histories ? contributionRead.histories.get(award.id) : null} writer={canCloseAwards ? contributionRead?.userId : undefined} />
                      {canWriteAwards ? <AwardDetailsEditor award={award} calendar={calendar} /> : null}

                      {/*
                        Gross claimed beside net paid, each labelled, because
                        that is what the ledger holds and what the worksheet
                        prints. Labelling them is not decoration: an unlabelled
                        "claimed" next to an unlabelled "paid" invites the
                        reader to subtract two figures that are not on the same
                        basis.
                      */}
                      {drawdownLedger?.managed ? <ManagedAwardLedgerFacts ledger={drawdownLedger.managed} rescinded={rescinded} /> : drawdownLedger ? (
                        <p className="mt-1 text-label text-muted-foreground">
                          Claim progress: recorded award ceiling {drawdownLedger.recordedAwardCeiling !== null ? fmtCurrency(drawdownLedger.recordedAwardCeiling) : "not entered"} · claimed {fmtCurrency(drawdownLedger.claimedGrossToDate)} gross · paid {fmtCurrency(drawdownLedger.paidToDate)} net
                          {drawdownLedger.remainingAgainstCeiling !== null
                            ? drawdownLedger.remainingAgainstCeiling >= 0
                              ? isClosedOut
                                ? ` · ${fmtCurrency(drawdownLedger.remainingAgainstCeiling)} below the recorded ceiling (closed to new claims)`
                                : ` · ${fmtCurrency(drawdownLedger.remainingAgainstCeiling)} not yet claimed`
                              : ` · claims exceed the award by ${fmtCurrency(Math.abs(drawdownLedger.remainingAgainstCeiling))}`
                            : ""}
                          {drawdownLedger.draftedCount > 0
                            ? ` · ${fmtCurrency(drawdownLedger.draftedNotClaimed)} drafted and not yet claimed, counted in none of the above`
                            : ""}
                        </p>
                      ) : null}

                      {isClosedOut ? <FundingAwardClosureProvenance award={award} timeZone={timeZone} /> : null}

                      {/*
                        The printable form of the two lines above. Offered on a
                        closed award as well as an open one: a close-out does not
                        end the need to evidence what was claimed, and audits
                        arrive after the money stops moving.
                      */}
                      <ReimbursementWorksheetDownload awardId={award.id} workspaceId={workspaceId} />

                      <div className="mt-4 rounded-[0.5rem] border border-border/60 bg-background/70 px-4 py-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="text-label font-semibold text-muted-foreground">
                              Linked invoice chain
                            </p>
                            <p className="mt-1 text-sm text-muted-foreground">
                              {awardInvoiceTotalsWithheldReason
                                ? awardInvoiceTotalsWithheldReason
                                : awardInvoices.length > 0
                                ? `${awardInvoices.length} linked invoice record${awardInvoices.length === 1 ? "" : "s"} totaling ${requestTotalsText(awardInvoices, "requested", [award])} net requested. ${requestsLeftOutText(awardInvoices, [award])}${(awardInvoiceSummary?.rejectedCount ?? 0) > 0 ? ` ${requestTotalsText(awardInvoices, "rejected", [award])} rejected, not counted.` : ""}`
                                : "No invoice records are linked to this award yet."}
                            </p>
                          </div>
                          <Link href="#project-invoices" className="module-inline-action w-fit">
                            Review billing register
                          </Link>
                        </div>

                        {awardInvoices.length > 0 ? (
                          <div className="mt-3 space-y-2">
                            {awardInvoices.map((invoice) => (
                              <div key={invoice.id} className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-3 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusBadge tone={toneForInvoiceStatus(invoice.status)}>{recordCodeLabel(invoice.status)}</StatusBadge>
                                  <StatusBadge tone="info">{recordCodeLabel(invoice.billing_basis)}</StatusBadge>
                                  <StatusBadge tone="neutral" className="max-w-full whitespace-normal">{requestAmount(invoice, award) ?? REQUEST_AMOUNT_NOT_KNOWN}</StatusBadge>
                                </div>
                                <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
                                  <div>
                                    <p className="text-sm font-semibold text-foreground">{invoice.invoice_number}</p>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                      {invoice.invoice_date ? `Invoice ${fmtDateTime(invoice.invoice_date, timeZone)}` : "Invoice date not set"}
                                      {invoice.due_date ? ` · Due ${fmtDateTime(invoice.due_date, timeZone)}` : ""}
                                      {invoice.submitted_to ? ` · ${invoice.submitted_to}` : ""}
                                    </p>
                                  </div>
                                  {requestAmount(invoice, award) ? <p className="text-xs text-muted-foreground">
                                    Gross {requestAmount(invoice, award, invoice.amount)}
                                    {Number(requestRetention(invoice)) > 0 ? ` · Retention ${requestAmount(invoice, award, requestRetention(invoice))}` : ""}
                                  </p> : null}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {emptyFunding ? null : fundingOpportunitiesPending ? (
        <SetupPendingNotice className="mt-5" consequence="Funding opportunities are not shown.">
          Funding opportunities appear after the funding catalog migrations are applied to the database.
        </SetupPendingNotice>
      ) : (
        <>
          <div className="module-summary-grid cols-6 mt-5">
            <div className="module-summary-card">
              <p className="module-summary-label">Tracked</p>
              <p className="module-summary-value">{fundingOpportunitiesReadFailed ? "Unknown" : fundingOpportunities.length}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Pursue</p>
              <p className="module-summary-value">{likelyUnread ? "Unknown" : pursueFundingCount}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Monitor</p>
              <p className="module-summary-value">{likelyUnread ? "Unknown" : monitorFundingCount}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Likely dollars</p>
              <p className="module-summary-value text-base leading-tight">{likelyUnread ? "Unknown" : pursuedDollars.amount === null ? "Not recorded" : fmtCurrency(pursuedDollars.amount)}</p>
              <p className="module-summary-detail">{likelyUnread ?? pursuedDollars.note}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Skip</p>
              <p className="module-summary-value">{likelyUnread ? "Unknown" : skipFundingCount}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Open now</p>
              <p className="module-summary-value">{likelyUnread ? "Unknown" : openFundingCount}</p>
            </div>
          </div>

          {fundingOpportunities.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">
              {fundingOpportunitiesReadFailed
                ? "Linked funding opportunities could not be read, so none are listed. This is a failed lookup, not a project pursuing nothing."
                : "No funding opportunities are linked to this project yet."}
            </div>
          ) : (
            <div className="mt-5 module-record-list">
              {fundingOpportunities.map((opportunity) => (
                <div key={opportunity.id} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      {fundingOpportunityBadges(opportunity).map((badge) => (
                        <StatusBadge key={badge.label} tone={badge.tone}>{badge.label}</StatusBadge>
                      ))}
                      {opportunity.program ? <StatusBadge tone="info">{opportunity.program.title}</StatusBadge> : null}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{opportunity.title}</h3>
                        <p className="module-record-stamp">Updated {fmtDateTime(opportunity.updated_at, timeZone)}</p>
                      </div>
                      <p className="module-record-summary">
                        {opportunity.summary || "No summary yet."}
                      </p>
                    </div>

                    <p className="mt-1.5 text-label text-muted-foreground">
                      {fmtCurrency(opportunity.expected_award_amount)} likely · Closes {formatDeadline(opportunity.closes_at, "closes", timeZone)}{opportunity.agency_name ? ` · ${opportunity.agency_name}` : ""}
                    </p>

                    <div className="mt-4 grid gap-3 md:grid-cols-3">
                      <div className="rounded-[0.5rem] border border-border/60 bg-background/70 px-4 py-3 text-sm text-muted-foreground">
                        <p className="text-label font-semibold text-foreground">Fit notes</p>
                        <p className="mt-2">{opportunity.fit_notes || "No fit notes recorded yet."}</p>
                      </div>
                      <div className="rounded-[0.5rem] border border-border/60 bg-background/70 px-4 py-3 text-sm text-muted-foreground">
                        <p className="text-label font-semibold text-foreground">Readiness notes</p>
                        <p className="mt-2">{opportunity.readiness_notes || "No readiness notes recorded yet."}</p>
                      </div>
                      <div className="rounded-[0.5rem] border border-border/60 bg-background/70 px-4 py-3 text-sm text-muted-foreground">
                        <p className="text-label font-semibold text-foreground">Decision rationale</p>
                        <p className="mt-2">{opportunity.decision_rationale || "No decision rationale recorded yet."}</p>
                      </div>
                    </div>

                    {canWriteAwards ? (
                      <div className="mt-4">
                        <FundingOpportunityDecisionControls
                          opportunityId={opportunity.id}
                          initialDecisionState={opportunity.decision_state as "monitor" | "pursue" | "skip"}
                          initialExpectedAwardAmount={opportunity.expected_award_amount}
                          initialFitNotes={opportunity.fit_notes}
                          initialReadinessNotes={opportunity.readiness_notes}
                          initialDecisionRationale={opportunity.decision_rationale}
                          awardHref={
                            awardsUnread || fundingAwards.some((award) => award.funding_opportunity_id === opportunity.id)
                              ? null
                              : buildFocusedGrantsAwardConversionHref(opportunity.id)
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}
