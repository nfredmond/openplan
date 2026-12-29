import { comparableFundingDisclosure } from "@/lib/grants/award-handoff";
import type { RtpPacketChange, RtpPacketComparison } from "@/lib/reports/rtp-packet-plan";
import Link from "next/link";
import { ReportArtifactPreview } from "@/app/(app)/reports/[reportId]/_components/report-artifact-preview";
import { ArrowRight, BookOpenText, FileOutput, Route as RouteIcon } from "lucide-react";
import { ReportDetailControls } from "@/components/reports/report-detail-controls";
import { ReportReadOnlyDetails } from "@/components/reports/report-read-only-details";
import { RtpReportSectionControls } from "@/components/reports/rtp-report-section-controls";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { WorkspaceTimeZoneNote } from "@/components/workspaces/workspace-time-zone-note";
import { EmptyState } from "@/components/ui/state-block";
import { noAmountNote, portfolioNeedNotSetCount, type PortfolioFundingSnapshot } from "@/lib/projects/funding";
import {
  buildRtpReleaseReviewSummary,
  formatRtpCycleStatusLabel,
  rtpCycleStatusTone,
  type RtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import {
  formatReportStatusLabel,
  formatReportTypeLabel,
  reportStatusTone,
  rtpSectionTitle,
  type ReportPacketFreshness,
} from "@/lib/reports/catalog";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import { formatWorkspaceTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatMoney, ROUNDED_MONEY_NOTE_RECONCILES_TO_LEDGER } from "@/lib/money/format";

function driftStatusTone(status: RtpPacketChange["status"]) {
  if (status === "updated") return "warning" as const;
  if (status === "count_changed") return "info" as const;
  return "success" as const;
}

function driftStatusLabel(status: RtpPacketChange["status"]) {
  if (status === "updated") return "Updated";
  if (status === "count_changed") return "Count changed";
  return "Unchanged";
}

/** Report detail rounds to the dollar; the surface discloses that once. */
function formatCurrency(value: number | null | undefined) {
  return formatMoney(value, { precision: "whole", absent:"Unassessed" });
}

export function RtpReportDetail({
  canWrite = false,
  canConfigure = false,
  permissionsUnavailable = false,
  artifactsUnreadable = false,
  calendar,
  report,
  workspace,
  cycle,
  sections,
  artifacts,
  comparisonDigest,
  latestHtml,
  packetFreshness,
  planChanges,
  generationContext,
  currentContext,
}: {
  canWrite?: boolean;
  canConfigure?: boolean;
  permissionsUnavailable?: boolean;
  artifactsUnreadable?: boolean;
  /** The clock for every time on the page. Null when it could not be read. */
  calendar: WorkspaceCalendar | null;
  report: {
    id: string;
    title: string;
    report_type: string;
    status: string;
    summary: string | null;
    latest_artifact_kind: string | null;
    generated_at: string | null;
    updated_at: string;
    rtp_basis_stale: boolean | null;
    rtp_basis_stale_reason: string | null;
    rtp_basis_stale_run_id: string | null;
    rtp_basis_stale_marked_at: string | null;
  };
  workspace: { id: string; name: string | null; slug: string | null } | null;
  cycle: {
    id: string;
    title: string;
    status: string;
    summary: string | null;
    geography_label: string | null;
    horizon_start_year: number | null;
    horizon_end_year: number | null;
    updated_at: string;
  } | null;
  sections: Array<{
    id: string;
    section_key: string;
    title: string;
    enabled: boolean;
    sort_order: number;
    config_json?: Record<string, unknown>;
  }>;
  artifacts: Array<{
    id: string;
    artifact_kind: string;
    generated_at: string;
    metadata_json?: Record<string, unknown> | null;
  }>;
  comparisonDigest: {
    headline: string;
    detail: string;
  } | null;
  latestHtml: string | null;
  /** The answer the reports list and the plan list give for this packet. */
  packetFreshness: ReportPacketFreshness;
  /** What the packet printed beside the plan now. Null before a first packet or when it could not be read. */
  planChanges: RtpPacketComparison | null;
  generationContext: {
    generatedAt: string | null;
    enabledSectionKeys: string[];
    readinessLabel: string | null;
    readinessReason: string | null;
    workflowLabel: string | null;
    workflowDetail: string | null;
    chapterCount: number | null;
    chapterCompleteCount: number | null;
    chapterReadyForReviewCount: number | null;
    linkedProjectCount: number | null;
    engagementCampaignCount: number | null;
    presetLabel: string | null;
    presetStatusLabel: string | null;
    presetDetail: string | null;
    fundingSnapshot: PortfolioFundingSnapshot | null;
    publicReviewLabel: string | null;
    publicReviewDetail: string | null;
    publicReviewTone: "success" | "warning" | "neutral" | "info" | null;
  };
  currentContext: {
    /**
     * `null` means the live section list could not be READ — a different fact
     * from an empty list, and the two must not render the same sentence.
     */
    enabledSectionKeys: string[] | null;
    cycleUpdatedAt: string | null;
    presetLabel: string | null;
    presetStatusLabel: string | null;
    presetDetail: string | null;
    fundingSnapshot: PortfolioFundingSnapshot | null;
    publicReview: RtpPublicReviewSummary | null;
    campaignCounts: { wholePlan: number; oneChapter: number } | null;
    comments: { pending: number; ready: number } | null;
  };
}) {
  const enabledSections = sections.filter((section) => section.enabled).length;
  const latestArtifactGeneratedAt = artifacts[0]?.generated_at ?? report.generated_at;
  const grantsFollowThrough = resolveRtpFundingFollowThrough(
    currentContext.fundingSnapshot ?? generationContext.fundingSnapshot
  );
  const sectionTitle = (key: string) =>
    rtpSectionTitle(key, sections.find((section) => section.section_key === key)?.title);
  const driftItems = planChanges?.items ?? [];
  const changedDriftItems = driftItems.filter((item) => item.status !== "unchanged");
  const { campaignCounts } = currentContext;
  const releaseReviewSummary = buildRtpReleaseReviewSummary({
    packetFreshnessLabel: packetFreshness.label,
    publicReviewSummary: currentContext.publicReview,
  });

  return (
    <section className="module-page grid-cols-1">
      <RecordHubHeader
        parentHref="/reports"
        parentLabel="Reports"
        title={report.title}
        status={
          <>
            <StatusBadge tone={reportStatusTone(report.status)}>{formatReportStatusLabel(report.status)}</StatusBadge>
            <StatusBadge tone="info">{formatReportTypeLabel(report.report_type)}</StatusBadge>
            <StatusBadge tone={packetFreshness.tone}>{packetFreshness.label}</StatusBadge>
          </>
        }
        description={
          report.summary?.trim() ||
          cycle?.summary?.trim() ||
          "No packet summary yet. Use this record to track the RTP cycle packet and generation history."
        }
      />

      <WorkspaceTimeZoneNote calendar={calendar} canSet={canConfigure} />

      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {cycle ? <StatusBadge tone={rtpCycleStatusTone(cycle.status)}>{formatRtpCycleStatusLabel(cycle.status)}</StatusBadge> : null}
          {report.latest_artifact_kind ? <StatusBadge tone="neutral">{report.latest_artifact_kind.toUpperCase()}</StatusBadge> : null}
          <StatusBadge tone={releaseReviewSummary.tone}>{releaseReviewSummary.label}</StatusBadge>
        </div>
        <div className="flex flex-wrap gap-3">
          {cycle ? (
            <>
              <Link href={`/rtp/${cycle.id}`} className="module-inline-action">
                Open regional plan
              </Link>
              <Link href={`/rtp/${cycle.id}/document`} className="module-inline-action">
                Open plan document
              </Link>
              <Link href={`/api/rtp-cycles/${cycle.id}/export?format=html`} target="_blank" className="module-inline-action">
                Open HTML export
              </Link>
              <Link href={`/api/rtp-cycles/${cycle.id}/export?format=pdf`} target="_blank" className="module-inline-action">
                Open PDF export
              </Link>
            </>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <div id="report-controls">
          {canWrite ? <ReportDetailControls
            calendar={calendar}
            report={{
              id: report.id,
              title: report.title,
              summary: report.summary,
              status: report.status,
              hasGeneratedArtifact: Boolean(report.latest_artifact_kind),
            }}
            evidenceChainApplies={false}
            reviewSummary={{
              headline: releaseReviewSummary.label,
              detail: releaseReviewSummary.detail,
              nextActionLabel: releaseReviewSummary.nextActionLabel,
            }}
          /> : <ReportReadOnlyDetails report={report} permissionsUnavailable={permissionsUnavailable} />}
          </div>

          <article className="module-operator-card">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] border border-white/10 bg-white/[0.05]">
                <RouteIcon className="h-5 w-5 text-emerald-200" />
              </span>
              <div>
                <h2 className="module-operator-title">RTP packet record</h2>
              </div>
            </div>
            <p className="module-operator-copy">
              The sections and files for one regional plan.
            </p>
            <div className="module-operator-list">
              <div className="module-operator-item">Workspace: {workspace?.name ?? "Unknown workspace"}</div>
              <div className="module-operator-item">Sections: {currentContext.enabledSectionKeys === null ? "Unavailable" : enabledSections}</div>
              <div className="module-operator-item">Files: {artifactsUnreadable ? "Unavailable" : artifacts.length}</div>
            </div>
          </article>

          <article id="packet-release-review" className="module-section-surface">
            {report.rtp_basis_stale ? (
              <div className="mb-4 rounded-[18px] border border-amber-400/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="text-label font-semibold">
                  Model run changed
                </p>
                <p className="mt-1 font-semibold">
                  {report.rtp_basis_stale_reason ?? "An upstream model run succeeded after this packet was last generated."}
                </p>
                <p className="mt-1 text-xs text-amber-800/90 dark:text-amber-200/90">
                  {report.rtp_basis_stale_marked_at
                    ? `Noted ${formatWorkspaceTime(report.rtp_basis_stale_marked_at, calendar)}. Generate the report again to use the new run.`
                    : "Generate the report again to use the new run."}
                </p>
              </div>
            ) : null}
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">RTP packet status</h2>
                <p className="module-section-description">Compare the latest packet with the current RTP cycle.</p>
              </div>
            </div>
            <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={packetFreshness.tone}>{packetFreshness.label}</StatusBadge>
                <StatusBadge tone={releaseReviewSummary.tone}>{releaseReviewSummary.label}</StatusBadge>
                {cycle ? <StatusBadge tone="neutral" className="max-w-full shrink whitespace-normal">Cycle updated {formatWorkspaceTime(cycle.updated_at, calendar)}</StatusBadge> : null}
                {latestArtifactGeneratedAt ? <StatusBadge tone="neutral" className="max-w-full shrink whitespace-normal">Packet generated {formatWorkspaceTime(latestArtifactGeneratedAt, calendar)}</StatusBadge> : null}
                {comparisonDigest ? <StatusBadge tone="info">Comparison-backed</StatusBadge> : null}
              </div>
              <p className="mt-3 text-sm text-muted-foreground">{releaseReviewSummary.detail}</p>
              <p className="mt-2 text-xs text-muted-foreground">Next step: {releaseReviewSummary.nextActionLabel}.</p>
              <p className="mt-2 text-xs text-muted-foreground">{packetFreshness.detail}</p>
              {comparisonDigest ? (
                <div className="mt-4 rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">
                    Comparison status
                  </p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{comparisonDigest.headline}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{comparisonDigest.detail}</p>
                </div>
              ) : null}
              {generationContext.readinessLabel || generationContext.workflowLabel ? (
                <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Readiness at generation</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.readinessLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{generationContext.readinessReason ?? "No readiness reason captured."}</p>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Workflow at generation</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.workflowLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{generationContext.workflowDetail ?? "No workflow detail captured."}</p>
                  </div>
                </div>
              ) : null}
              {generationContext.publicReviewLabel || currentContext.publicReview?.label ? (
                <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Review at generation</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.publicReviewLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{generationContext.publicReviewDetail ?? "No public-review summary was captured on this packet artifact."}</p>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Current review</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.publicReview?.label ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{currentContext.publicReview?.detail ?? "No live public-review summary is available for this RTP packet yet."}</p>
                  </div>
                </div>
              ) : null}
              {generationContext.presetStatusLabel || currentContext.presetStatusLabel ? (
                <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Generated packet layout</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.presetStatusLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{generationContext.presetDetail ?? "No packet preset alignment captured."}</p>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Current packet layout</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.presetStatusLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{currentContext.presetDetail ?? "No current packet preset alignment available."}</p>
                  </div>
                </div>
              ) : null}
              {generationContext.fundingSnapshot || currentContext.fundingSnapshot ? (
                <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Funding at generation</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.fundingSnapshot?.label ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{generationContext.fundingSnapshot?.comparableFunding ? comparableFundingDisclosure(generationContext.fundingSnapshot.comparableFunding) : generationContext.fundingSnapshot?.reason ?? "No RTP funding posture was captured on this artifact."}</p>
                    <p className="mt-2 text-xs text-muted-foreground">{generationContext.fundingSnapshot?.reimbursementLabel ?? "Unknown reimbursement posture"}</p>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Current funding</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.fundingSnapshot?.label ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{currentContext.fundingSnapshot?.comparableFunding ? comparableFundingDisclosure(currentContext.fundingSnapshot.comparableFunding) : currentContext.fundingSnapshot?.reason ?? "No current RTP funding posture is available."}</p>
                    <p className="mt-2 text-xs text-muted-foreground">{currentContext.fundingSnapshot?.reimbursementLabel ?? "Unknown reimbursement posture"}</p>
                  </div>
                </div>
              ) : null}
              {grantsFollowThrough ? (
                <div className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-500/[0.08] px-4 py-4">
                  <p className="text-label font-semibold text-amber-900/80 dark:text-amber-200/80">
                    Grant actions
                  </p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{grantsFollowThrough.title}</p>
                  <Link
                    href={grantsFollowThrough.href}
                    className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
                  >
                    {grantsFollowThrough.actionLabel}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              ) : null}
            </div>
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Public comments and responses</h2>
              </div>
            </div>
            <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={currentContext.publicReview?.tone ?? "neutral"}>{currentContext.publicReview?.label ?? "Review status unknown"}</StatusBadge>
                {campaignCounts ? (
                  <>
                    <StatusBadge tone="neutral">{campaignCounts.wholePlan} cycle target{campaignCounts.wholePlan === 1 ? "" : "s"}</StatusBadge>
                    <StatusBadge tone="neutral">{campaignCounts.oneChapter} chapter target{campaignCounts.oneChapter === 1 ? "" : "s"}</StatusBadge>
                  </>
                ) : null}
              </div>
              <p className="mt-3 text-sm text-muted-foreground">{currentContext.publicReview?.detail ?? "No live public-review summary is available for this RTP packet yet."}</p>
              <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Whole-cycle campaigns</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{campaignCounts?.wholePlan ?? "Unavailable"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">On the whole plan.</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Chapter campaigns</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{campaignCounts?.oneChapter ?? "Unavailable"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">On one chapter.</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Ready comments</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.comments?.ready ?? "Unavailable"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Approved and sorted by topic.</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Pending comments</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.comments?.pending ?? "Unavailable"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Waiting for staff review.</p>
                </div>
              </div>
            </div>
          </article>

          <article id="drift-since-generation" className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Changes since packet generation</h2>
                <p className="module-section-description">The comparison shows changes to the RTP since the last packet was generated.</p>
              </div>
            </div>
            <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={changedDriftItems.length ? "warning" : !planChanges || planChanges.unread ? "neutral" : "success"}>
                  {changedDriftItems.length
                    ? `${changedDriftItems.length} ${changedDriftItems.length === 1 ? "change" : "changes"}`
                    : !planChanges ? "Not compared" : planChanges.unread ? "Partly compared" : "No changes found"}
                </StatusBadge>
                {currentContext.cycleUpdatedAt ? (
                  <StatusBadge tone="neutral" className="max-w-full shrink whitespace-normal">Current source updated {formatWorkspaceTime(currentContext.cycleUpdatedAt, calendar)}</StatusBadge>
                ) : null}
              </div>
              <div className="mt-4 space-y-2">
                {driftItems.map((item, index) => (
                  <div key={`${index}-${item.label}`} className="module-row-card gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={driftStatusTone(item.status)}>{driftStatusLabel(item.status)}</StatusBadge>
                    </div>
                    <p className="text-sm font-semibold tracking-tight text-foreground">{item.label}</p>
                    <p className="text-xs text-muted-foreground">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Packet sources</h2>
                <p className="module-section-description">These values reflect the RTP cycle when the packet was generated.</p>
              </div>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
              <div className="module-metric-card">
                <p className="module-metric-label">Packet generated</p>
                <p className="module-metric-value text-sm">{formatWorkspaceTime(generationContext.generatedAt, calendar)}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Chapters in scope</p>
                <p className="module-metric-value text-sm">{generationContext.chapterCount ?? 0}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Review-ready chapters</p>
                <p className="module-metric-value text-sm">{generationContext.chapterReadyForReviewCount ?? 0}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Complete chapters</p>
                <p className="module-metric-value text-sm">{generationContext.chapterCompleteCount ?? 0}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Linked projects</p>
                <p className="module-metric-value text-sm">{generationContext.linkedProjectCount ?? 0}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Engagement targets</p>
                <p className="module-metric-value text-sm">{generationContext.engagementCampaignCount ?? 0}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Funding posture</p>
                <p className="module-metric-value text-sm">{generationContext.fundingSnapshot?.label ?? "Not captured"}</p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Funding gap after likely</p>
                <p className="module-metric-value text-sm">{generationContext.fundingSnapshot?.gapAtMost ? "At most " : ""}{formatCurrency(generationContext.fundingSnapshot?.unfundedAfterLikelyAmount)}</p>
                {generationContext.fundingSnapshot?.gapAtMost ? (
                  <p className="mt-1 text-xs text-muted-foreground">{noAmountNote(generationContext.fundingSnapshot.gapWithoutAmountCount ?? 0)}.</p>
                ) : null}
                {generationContext.fundingSnapshot && portfolioNeedNotSetCount(generationContext.fundingSnapshot) > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Not counting {portfolioNeedNotSetCount(generationContext.fundingSnapshot)} with no funding need set
                  </p>
                ) : null}
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Outstanding reimbursement</p>
                <p className="module-metric-value text-sm">{formatCurrency(generationContext.fundingSnapshot?.outstandingReimbursementAmount)}</p>
              </div>
            </div>
            {/*
              "Outstanding reimbursement" is the same `billing_invoice_records`
              total the invoicing register renders to the cent. Rounded here;
              said so here. See `src/lib/money/format.ts`.
            */}
            <p className="mt-2 text-xs text-muted-foreground">{ROUNDED_MONEY_NOTE_RECONCILES_TO_LEDGER}</p>
            <div className="mt-4 rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <p className="text-label font-semibold text-muted-foreground">Sections at generation</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {generationContext.enabledSectionKeys.length > 0
                  ? generationContext.enabledSectionKeys.map(sectionTitle).join(", ")
                  : "Sections were not recorded for this file."}
              </p>
            </div>
            <div className="mt-4 rounded-[0.5rem] border border-border/70 bg-background px-4 py-4">
              <p className="text-label font-semibold text-muted-foreground">Current sections</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {currentContext.enabledSectionKeys === null
                  ? "This packet's sections could not be read, so its current composition is unknown. That is a failed read, not a finding that no sections are enabled."
                  : currentContext.enabledSectionKeys.length > 0
                    ? currentContext.enabledSectionKeys.map(sectionTitle).join(", ")
                    : "No sections are turned on."}
              </p>
            </div>
            <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
              <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
                <p className="text-label font-semibold text-muted-foreground">Saved preset</p>
                <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.presetLabel ?? "Unknown preset"}</p>
                <p className="mt-1 text-xs text-muted-foreground">{generationContext.presetStatusLabel ?? "Unknown status"}</p>
              </div>
              <div className="rounded-[0.5rem] border border-border/70 bg-background px-4 py-4">
                <p className="text-label font-semibold text-muted-foreground">Current preset</p>
                <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.presetLabel ?? "Unknown preset"}</p>
                <p className="mt-1 text-xs text-muted-foreground">{currentContext.presetStatusLabel ?? "Unknown status"}</p>
              </div>
            </div>
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Packet structure</h2>
                {currentContext.enabledSectionKeys === null || !canWrite ? (
                  <p className="module-section-description">{currentContext.enabledSectionKeys === null
                    ? "Section order and inclusion could not be read."
                    : "Review the saved section order and inclusion below."}</p>
                ) : null}
              </div>
            </div>
            {currentContext.enabledSectionKeys === null ? (
              <p>Saved report sections could not be read. Reload this page to try again.</p>
            ) : sections.length === 0 ? (
              <EmptyState title="No sections configured" description="This packet record has no sections yet." compact />
            ) : canWrite ? (
              <RtpReportSectionControls
                reportId={report.id}
                cycleStatus={cycle?.status ?? null}
                sections={sections.map((section) => ({
                  id: section.id,
                  sectionKey: section.section_key,
                  title: sectionTitle(section.section_key),
                  enabled: section.enabled,
                  sortOrder: section.sort_order,
                  configJson: section.config_json ?? {},
                }))}
              />
            ) : null}
            {!canWrite && sections.length > 0 ? (
              <div className="mt-4 space-y-2 border-t border-border/50 pt-4">
                {sections.map((section) => (
                  <div key={`${section.id}-descriptor`} className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{sectionTitle(section.section_key)}</span>
                    {" · "}{section.enabled ? "Included" : "Excluded"}
                  </div>
                ))}
              </div>
            ) : null}
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Generation history</h2>
              </div>
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/12 text-sky-700 dark:text-sky-300">
                <FileOutput className="h-5 w-5" />
              </span>
            </div>
            {artifactsUnreadable ? (
              <p>Saved report files could not be read. Reload this page to try again.</p>
            ) : artifacts.length === 0 ? (
              <EmptyState title="No generated packets" description={canWrite
                ? "Use the generation control to save the first packet file."
                : "A workspace editor can generate the first packet file."} compact />
            ) : (
              <div className="space-y-2">
                {artifacts.map((artifact, index) => (
                  <div key={artifact.id} id={`artifact-${artifact.id}`} className="module-row-card gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone="neutral">{artifact.artifact_kind.toUpperCase()}</StatusBadge>
                      {index === 0 ? <StatusBadge tone="success">Latest</StatusBadge> : null}
                    </div>
                    <p className="text-sm text-muted-foreground">Generated {formatWorkspaceTime(artifact.generated_at, calendar)}</p>
                    <a
                      href={`/api/reports/${report.id}/artifacts/${artifact.id}/download`}
                      className="module-inline-action w-fit"
                    >
                      Download {artifact.artifact_kind.toUpperCase()}
                    </a>
                  </div>
                ))}
              </div>
            )}
          </article>
        </div>

        <div className="min-w-0 space-y-6">
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">RTP cycle source</h2>
                <p className="module-section-description">This packet uses the following RTP cycle.</p>
              </div>
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                <BookOpenText className="h-5 w-5" />
              </span>
            </div>
            {cycle ? (
              <div className="space-y-4">
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 [overflow-wrap:anywhere]">
                  <div className="module-metric-card">
                    <p className="module-metric-label">Geography</p>
                    <p className="module-metric-value text-sm">{cycle.geography_label?.trim() || "Not set"}</p>
                  </div>
                  <div className="module-metric-card">
                    <p className="module-metric-label">Horizon</p>
                    <p className="module-metric-value text-sm">
                      {typeof cycle.horizon_start_year === "number" && typeof cycle.horizon_end_year === "number"
                        ? `${cycle.horizon_start_year}–${cycle.horizon_end_year}`
                        : "Not set"}
                    </p>
                  </div>
                </div>
                <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
                  <p className="text-label font-semibold text-muted-foreground">Cycle summary</p>
                  <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">
                    {cycle.summary?.trim() || "No cycle summary recorded yet."}
                  </p>
                  <p className="mt-3 text-xs text-muted-foreground">Updated {formatWorkspaceTime(cycle.updated_at, calendar)}</p>
                </div>
              </div>
            ) : (
              <EmptyState title="Cycle source missing" description="The RTP cycle attached to this packet record could not be loaded." compact />
            )}
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Latest HTML packet</h2>
              </div>
            </div>
            {latestHtml ? (
              <div className="overflow-hidden rounded-[0.5rem] border border-border/70 bg-background">
                <ReportArtifactPreview html={latestHtml} />
              </div>
            ) : artifactsUnreadable ? (
              <p>The HTML preview is unavailable because saved report files could not be read. Reload this page to try again.</p>
            ) : artifacts.length > 0 ? (
              <EmptyState title="HTML preview unavailable" description="Saved packet files remain available in Generation history." compact />
            ) : (
              <EmptyState title="No HTML preview" description={canWrite
                ? "Use the generation control to save an HTML packet preview."
                : "A workspace editor can generate an HTML packet preview."} compact />
            )}
          </article>
        </div>
      </div>
    </section>
  );
}
