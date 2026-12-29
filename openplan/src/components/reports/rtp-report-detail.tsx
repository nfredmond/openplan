import { comparableFundingDisclosure } from "@/lib/grants/award-handoff";
import { artifactGenerationWritebackIsCurrent, resolveTrackedReportSourceUpdatedAt } from "@/lib/reports/report-registry-freshness";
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
import { portfolioNeedNotSetCount, type PortfolioFundingSnapshot } from "@/lib/projects/funding";
import {
  buildRtpReleaseReviewSummary,
  formatRtpCycleStatusLabel,
  rtpCycleStatusTone,
} from "@/lib/rtp/catalog";
import {
  describeReportSectionKey,
  formatReportStatusLabel,
  formatReportTypeLabel,
  getReportPacketFreshness,
  reportStatusTone,
} from "@/lib/reports/catalog";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import { formatWorkspaceTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatMoney, ROUNDED_MONEY_NOTE_RECONCILES_TO_LEDGER } from "@/lib/money/format";

/**
 * `current === null` means the LIVE side is UNKNOWN — the read that would have
 * produced it failed — and there is no comparison to publish against an unknown.
 * Without this the page rendered `current ?? 0` and told a funder "generated
 * with 42, current source is 0": an outage reported as records deleted since the
 * packet was generated. The page discloses which read failed; this withholds the
 * verdict that read cannot support.
 *
 * `generated === null` is the opposite and stays: that is a packet generated
 * before the metric was captured, which is genuinely "not recorded" rather than
 * "could not be read", and comparing against it is honest.
 */
function compareCountMetric(label: string, generated: number | null, current: number | null) {
  if (current === null) {
    return null;
  }

  if (generated === current) {
    return {
      label,
      status: "unchanged" as const,
      detail: `Still ${current ?? generated ?? 0}.`,
    };
  }

  return {
    label,
    status: "count_changed" as const,
    detail: `Generated with ${generated ?? 0}, current source is ${current ?? 0}.`,
  };
}

function normalizeKeys(keys: string[]) {
  return [...new Set(keys.map((key) => key.trim()).filter(Boolean))].sort();
}

function areKeySetsEqual(left: string[], right: string[]) {
  const leftKeys = normalizeKeys(left);
  const rightKeys = normalizeKeys(right);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every((key, index) => key === rightKeys[index]);
}

function driftStatusTone(status: "unchanged" | "updated" | "count_changed") {
  if (status === "updated") return "warning" as const;
  if (status === "count_changed") return "info" as const;
  return "success" as const;
}

function driftStatusLabel(status: "unchanged" | "updated" | "count_changed") {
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
    presetStage: string | null;
    presetLabel: string | null;
    presetStatusLabel: string | null;
    presetDetail: string | null;
    fundingSnapshot: PortfolioFundingSnapshot | null;
    publicReviewLabel: string | null;
    publicReviewDetail: string | null;
    publicReviewTone: "success" | "warning" | "neutral" | "info" | null;
    cycleLevelCampaignCount: number | null;
    chapterLevelCampaignCount: number | null;
    pendingCommentCount: number | null;
    approvedCommentCount: number | null;
    readyCommentCount: number | null;
  };
  currentContext: {
    /**
     * `null` means the live section list could not be READ — a different fact
     * from an empty list, and the two must not render the same sentence.
     */
    enabledSectionKeys: string[] | null;
    readinessLabel: string | null;
    readinessReason: string | null;
    workflowLabel: string | null;
    workflowDetail: string | null;
    chapterCount: number | null;
    chapterCompleteCount: number | null;
    chapterReadyForReviewCount: number | null;
    linkedProjectCount: number | null;
    engagementCampaignCount: number | null;
    cycleUpdatedAt: string | null;
    presetStage: string | null;
    presetLabel: string | null;
    presetStatusLabel: string | null;
    presetDetail: string | null;
    fundingSnapshot: PortfolioFundingSnapshot | null;
    publicReviewLabel: string | null;
    publicReviewDetail: string | null;
    publicReviewTone: "success" | "warning" | "neutral" | "info" | null;
    cycleLevelCampaignCount: number | null;
    chapterLevelCampaignCount: number | null;
    pendingCommentCount: number | null;
    approvedCommentCount: number | null;
    readyCommentCount: number | null;
  };
}) {
  const enabledSections = sections.filter((section) => section.enabled).length;
  const latestArtifactGeneratedAt = artifacts[0]?.generated_at ?? report.generated_at;
  const writebackCurrent = artifactGenerationWritebackIsCurrent(artifacts[0]?.metadata_json, report.updated_at);
  const packetFreshness = getReportPacketFreshness({
    latestArtifactKind: report.latest_artifact_kind,
    generatedAt: latestArtifactGeneratedAt,
    generationWritebackCurrent: writebackCurrent,
    updatedAt: writebackCurrent === undefined ? cycle?.updated_at ?? report.updated_at : resolveTrackedReportSourceUpdatedAt({ generatedAt: latestArtifactGeneratedAt,
      reportUpdatedAt: report.updated_at, cycleUpdatedAt: cycle?.updated_at ?? null,
      artifactMetadata: artifacts[0]?.metadata_json ?? null }),
  });
  const currentPublicReviewSummary = currentContext.publicReviewLabel
    ? {
        label: currentContext.publicReviewLabel,
        detail: currentContext.publicReviewDetail ?? "No live public-review summary is available for this RTP packet yet.",
        tone: currentContext.publicReviewTone ?? "neutral",
        actionItems: [],
      }
    : null;
  const releaseReviewSummary = buildRtpReleaseReviewSummary({
    packetFreshnessLabel: packetFreshness.label,
    publicReviewSummary: currentPublicReviewSummary,
  });
  const grantsFollowThrough = resolveRtpFundingFollowThrough(
    currentContext.fundingSnapshot ?? generationContext.fundingSnapshot
  );
  const driftItems = [
    compareCountMetric("Chapters in scope", generationContext.chapterCount, currentContext.chapterCount),
    compareCountMetric(
      "Review-ready chapters",
      generationContext.chapterReadyForReviewCount,
      currentContext.chapterReadyForReviewCount
    ),
    compareCountMetric(
      "Complete chapters",
      generationContext.chapterCompleteCount,
      currentContext.chapterCompleteCount
    ),
    compareCountMetric("Linked projects", generationContext.linkedProjectCount, currentContext.linkedProjectCount),
    compareCountMetric(
      "Engagement targets",
      generationContext.engagementCampaignCount,
      currentContext.engagementCampaignCount
    ),
    compareCountMetric(
      "Cycle review targets",
      generationContext.cycleLevelCampaignCount,
      currentContext.cycleLevelCampaignCount
    ),
    compareCountMetric(
      "Chapter review targets",
      generationContext.chapterLevelCampaignCount,
      currentContext.chapterLevelCampaignCount
    ),
    compareCountMetric(
      "Pending comments",
      generationContext.pendingCommentCount,
      currentContext.pendingCommentCount
    ),
    compareCountMetric(
      "Ready comments",
      generationContext.readyCommentCount,
      currentContext.readyCommentCount
    ),
    generationContext.readinessLabel || currentContext.readinessLabel
      ? {
          label: "Readiness posture",
          status:
            generationContext.readinessLabel === currentContext.readinessLabel &&
            generationContext.readinessReason === currentContext.readinessReason
              ? ("unchanged" as const)
              : ("updated" as const),
          detail:
            generationContext.readinessLabel === currentContext.readinessLabel &&
            generationContext.readinessReason === currentContext.readinessReason
              ? `Still ${currentContext.readinessLabel ?? generationContext.readinessLabel ?? "unknown"}.`
              : `Generated as ${generationContext.readinessLabel ?? "unknown"}; current source is ${currentContext.readinessLabel ?? "unknown"}.`,
        }
      : null,
    generationContext.workflowLabel || currentContext.workflowLabel
      ? {
          label: "Workflow posture",
          // The label only. The detail is wording, and rewording it is not a change to the plan.
          status:
            generationContext.workflowLabel === currentContext.workflowLabel
              ? ("unchanged" as const)
              : ("updated" as const),
          detail:
            generationContext.workflowLabel === currentContext.workflowLabel
              ? `Still ${currentContext.workflowLabel ?? generationContext.workflowLabel ?? "unknown"}.`
              : `Generated as ${generationContext.workflowLabel ?? "unknown"}; current source is ${currentContext.workflowLabel ?? "unknown"}.`,
        }
      : null,
    // `enabledSectionKeys === null` is the live section list being UNKNOWN, not
    // empty: comparing a generated packet against it would report every section
    // as removed since generation.
    currentContext.enabledSectionKeys !== null &&
    (generationContext.enabledSectionKeys.length > 0 || currentContext.enabledSectionKeys.length > 0)
      ? {
          label: "Section composition",
          status: areKeySetsEqual(generationContext.enabledSectionKeys, currentContext.enabledSectionKeys)
            ? ("unchanged" as const)
            : ("updated" as const),
          detail: areKeySetsEqual(generationContext.enabledSectionKeys, currentContext.enabledSectionKeys)
            ? "Enabled section set still matches the packet artifact."
            : `Generated with ${generationContext.enabledSectionKeys.length} sections; current source has ${currentContext.enabledSectionKeys.length}.`,
        }
      : null,
    generationContext.presetStatusLabel || currentContext.presetStatusLabel
      ? {
          label: "Preset alignment",
          status:
            generationContext.presetStatusLabel === currentContext.presetStatusLabel &&
            generationContext.presetLabel === currentContext.presetLabel
              ? ("unchanged" as const)
              : ("updated" as const),
          detail:
            generationContext.presetStatusLabel === currentContext.presetStatusLabel &&
            generationContext.presetLabel === currentContext.presetLabel
              ? generationContext.presetDetail ?? currentContext.presetDetail ?? "Preset alignment unchanged."
              : `Generated as ${generationContext.presetStatusLabel ?? "unknown"}; current source is ${currentContext.presetStatusLabel ?? "unknown"}.`,
        }
      : null,
    generationContext.publicReviewLabel || currentContext.publicReviewLabel
      ? {
          label: "Public review foundation",
          status:
            generationContext.publicReviewLabel === currentContext.publicReviewLabel &&
            generationContext.publicReviewDetail === currentContext.publicReviewDetail &&
            generationContext.pendingCommentCount === currentContext.pendingCommentCount &&
            generationContext.readyCommentCount === currentContext.readyCommentCount
              ? ("unchanged" as const)
              : generationContext.pendingCommentCount !== currentContext.pendingCommentCount ||
                  generationContext.readyCommentCount !== currentContext.readyCommentCount ||
                  generationContext.cycleLevelCampaignCount !== currentContext.cycleLevelCampaignCount ||
                  generationContext.chapterLevelCampaignCount !== currentContext.chapterLevelCampaignCount
                ? ("count_changed" as const)
                : ("updated" as const),
          detail:
            generationContext.publicReviewLabel === currentContext.publicReviewLabel &&
            generationContext.publicReviewDetail === currentContext.publicReviewDetail &&
            generationContext.pendingCommentCount === currentContext.pendingCommentCount &&
            generationContext.readyCommentCount === currentContext.readyCommentCount
              ? `Still ${currentContext.publicReviewLabel ?? generationContext.publicReviewLabel ?? "unknown"}.`
              : `Generated as ${generationContext.publicReviewLabel ?? "unknown"} with ${generationContext.readyCommentCount ?? 0} ready and ${generationContext.pendingCommentCount ?? 0} pending comments; current source is ${currentContext.publicReviewLabel ?? "unknown"} with ${currentContext.readyCommentCount ?? 0} ready and ${currentContext.pendingCommentCount ?? 0} pending comments.`,
        }
      : null,
    // Withheld outright when the LIVE funding snapshot is unknown while the
    // generated one exists. This row is the fiscal claim on an RTP packet — gap
    // projects, reimbursement posture, uncovered dollars — and a live snapshot
    // built from four reads that failed describes a cycle with no money in it.
    // Publishing that as drift tells a funder the awards went away.
    currentContext.fundingSnapshot === null && generationContext.fundingSnapshot
      ? null
      : generationContext.fundingSnapshot || currentContext.fundingSnapshot
      ? {
          label: "Funding posture",
          status:
            generationContext.fundingSnapshot?.linkedProjectCount === currentContext.fundingSnapshot?.linkedProjectCount &&
            generationContext.fundingSnapshot?.fundedProjectCount === currentContext.fundingSnapshot?.fundedProjectCount &&
            generationContext.fundingSnapshot?.likelyCoveredProjectCount === currentContext.fundingSnapshot?.likelyCoveredProjectCount &&
            generationContext.fundingSnapshot?.gapProjectCount === currentContext.fundingSnapshot?.gapProjectCount &&
            generationContext.fundingSnapshot?.label === currentContext.fundingSnapshot?.label &&
            generationContext.fundingSnapshot?.reimbursementLabel === currentContext.fundingSnapshot?.reimbursementLabel &&
            generationContext.fundingSnapshot?.unfundedAfterLikelyAmount === currentContext.fundingSnapshot?.unfundedAfterLikelyAmount &&
            generationContext.fundingSnapshot?.outstandingReimbursementAmount === currentContext.fundingSnapshot?.outstandingReimbursementAmount
              ? ("unchanged" as const)
              : generationContext.fundingSnapshot?.linkedProjectCount !== currentContext.fundingSnapshot?.linkedProjectCount ||
                  generationContext.fundingSnapshot?.fundedProjectCount !== currentContext.fundingSnapshot?.fundedProjectCount ||
                  generationContext.fundingSnapshot?.likelyCoveredProjectCount !== currentContext.fundingSnapshot?.likelyCoveredProjectCount ||
                  generationContext.fundingSnapshot?.gapProjectCount !== currentContext.fundingSnapshot?.gapProjectCount
                ? ("count_changed" as const)
                : ("updated" as const),
          detail:
            generationContext.fundingSnapshot && currentContext.fundingSnapshot
              ? generationContext.fundingSnapshot.label === currentContext.fundingSnapshot.label &&
                generationContext.fundingSnapshot.reimbursementLabel === currentContext.fundingSnapshot.reimbursementLabel &&
                generationContext.fundingSnapshot.gapProjectCount === currentContext.fundingSnapshot.gapProjectCount &&
                generationContext.fundingSnapshot.outstandingReimbursementAmount === currentContext.fundingSnapshot.outstandingReimbursementAmount
                ? `Still ${currentContext.fundingSnapshot.label}. ${currentContext.fundingSnapshot.reimbursementLabel}.`
                : `Generated as ${generationContext.fundingSnapshot.label} with ${generationContext.fundingSnapshot.gapProjectCount} gap project${generationContext.fundingSnapshot.gapProjectCount === 1 ? "" : "s"}; current source is ${currentContext.fundingSnapshot.label} with ${currentContext.fundingSnapshot.gapProjectCount} gap project${currentContext.fundingSnapshot.gapProjectCount === 1 ? "" : "s"}. Reimbursement shifted from ${generationContext.fundingSnapshot.reimbursementLabel} to ${currentContext.fundingSnapshot.reimbursementLabel}.`
              : "Funding posture was not captured on both sides of the RTP packet comparison yet.",
        }
      : null,
  ].filter(
    (
      item
    ): item is {
      label: string;
      status: "unchanged" | "updated" | "count_changed";
      detail: string;
    } => Boolean(item)
  );
  const changedDriftItems = driftItems.filter((item) => item.status !== "unchanged");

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
        <p className="text-sm text-muted-foreground">
          This report record is anchored to an RTP cycle and points at the compiled digital document and export surfaces.
        </p>
        <div className="flex flex-wrap gap-3">
          {cycle ? (
            <>
              <Link href={`/rtp/${cycle.id}`} className="module-inline-action">
                Open RTP cycle control room
              </Link>
              <Link href={`/rtp/${cycle.id}/document`} className="module-inline-action">
                Open compiled digital RTP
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
        <div className="space-y-6">
          <div id="report-controls">
          {canWrite ? <ReportDetailControls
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
              This record tracks the sections, files and generation history for one RTP cycle.
            </p>
            <div className="module-operator-list">
              <div className="module-operator-item">Workspace: {workspace?.name ?? "Unknown workspace"}</div>
              <div className="module-operator-item">Enabled sections: {currentContext.enabledSectionKeys === null ? "Unavailable" : enabledSections}</div>
              <div className="module-operator-item">Artifacts: {artifactsUnreadable ? "Unavailable" : artifacts.length}</div>
            </div>
          </article>

          <article id="packet-release-review" className="module-section-surface">
            {report.rtp_basis_stale ? (
              <div className="mb-4 rounded-[18px] border border-amber-400/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="text-label font-semibold">
                  Basis stale
                </p>
                <p className="mt-1 font-semibold">
                  {report.rtp_basis_stale_reason ?? "An upstream model run succeeded after this packet was last generated."}
                </p>
                <p className="mt-1 text-xs text-amber-800/90 dark:text-amber-200/90">
                  {report.rtp_basis_stale_marked_at
                    ? `Marked stale on ${formatWorkspaceTime(report.rtp_basis_stale_marked_at, calendar)}. Regenerate the packet to re-ground it on the new run.`
                    : "Regenerate the packet to re-ground it on the new run."}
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
              <p className="mt-2 text-xs text-muted-foreground">Next operator move: {releaseReviewSummary.nextActionLabel}.</p>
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
                <div className="mt-4 grid gap-3 md:grid-cols-2">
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
              {generationContext.publicReviewLabel || currentContext.publicReviewLabel ? (
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Review at generation</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{generationContext.publicReviewLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{generationContext.publicReviewDetail ?? "No public-review summary was captured on this packet artifact."}</p>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                    <p className="text-label font-semibold text-muted-foreground">Current review</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.publicReviewLabel ?? "Unknown"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{currentContext.publicReviewDetail ?? "No live public-review summary is available for this RTP packet yet."}</p>
                  </div>
                </div>
              ) : null}
              {generationContext.presetStatusLabel || currentContext.presetStatusLabel ? (
                <div className="mt-4 grid gap-3 md:grid-cols-2">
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
                <div className="mt-4 grid gap-3 md:grid-cols-2">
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
                  <p className="mt-1 text-sm text-muted-foreground">
                    Funding posture changed outside the packet itself, so release review should reopen Grants before this RTP report is treated as fully settled.
                  </p>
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
                <p className="module-section-description">Current cycle review readiness, engagement targeting, and moderated public-input basis for this RTP packet.</p>
              </div>
            </div>
            <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={currentContext.publicReviewTone ?? "neutral"}>{currentContext.publicReviewLabel ?? "Review status unknown"}</StatusBadge>
                <StatusBadge tone="neutral">{currentContext.cycleLevelCampaignCount ?? 0} cycle target{(currentContext.cycleLevelCampaignCount ?? 0) === 1 ? "" : "s"}</StatusBadge>
                <StatusBadge tone="neutral">{currentContext.chapterLevelCampaignCount ?? 0} chapter target{(currentContext.chapterLevelCampaignCount ?? 0) === 1 ? "" : "s"}</StatusBadge>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">{currentContext.publicReviewDetail ?? "No live public-review summary is available for this RTP packet yet."}</p>
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Whole-cycle campaigns</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.cycleLevelCampaignCount ?? 0}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Planwide review targets tied directly to this RTP cycle.</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Chapter campaigns</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.chapterLevelCampaignCount ?? 0}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Section-specific comment targets feeding the same cycle review loop.</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Ready comments</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.readyCommentCount ?? 0}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Approved categorized items ready for packet handoff.</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-background px-3 py-3">
                  <p className="text-label font-semibold text-muted-foreground">Pending comments</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{currentContext.pendingCommentCount ?? 0}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Items still waiting for operator review before review closeout.</p>
                </div>
              </div>
            </div>
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Changes since packet generation</h2>
                <p className="module-section-description">The comparison shows changes to the RTP since the last packet was generated.</p>
              </div>
            </div>
            <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={changedDriftItems.length === 0 ? "success" : "warning"}>
                  {changedDriftItems.length === 0
                    ? "No source drift detected"
                    : `${changedDriftItems.length} drift ${changedDriftItems.length === 1 ? "signal" : "signals"}`}
                </StatusBadge>
                {currentContext.cycleUpdatedAt ? (
                  <StatusBadge tone="neutral" className="max-w-full shrink whitespace-normal">Current source updated {formatWorkspaceTime(currentContext.cycleUpdatedAt, calendar)}</StatusBadge>
                ) : null}
              </div>
              <div className="mt-4 space-y-2">
                {driftItems.map((item) => (
                  <div key={item.label} className="module-row-card gap-2">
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
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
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
                <p className="module-metric-value text-sm">{formatCurrency(generationContext.fundingSnapshot?.unfundedAfterLikelyAmount)}</p>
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
                  ? generationContext.enabledSectionKeys.join(", ")
                  : "No section composition captured on this artifact."}
              </p>
            </div>
            <div className="mt-4 rounded-[0.5rem] border border-border/70 bg-background px-4 py-4">
              <p className="text-label font-semibold text-muted-foreground">Current sections</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {currentContext.enabledSectionKeys === null
                  ? "This packet's sections could not be read, so its current composition is unknown. That is a failed read, not a finding that no sections are enabled."
                  : currentContext.enabledSectionKeys.length > 0
                    ? currentContext.enabledSectionKeys.join(", ")
                    : "No enabled section composition is currently configured on this packet record."}
              </p>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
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
                <p className="module-section-description">{currentContext.enabledSectionKeys === null
                  ? "Section order and inclusion could not be read."
                  : canWrite ? "Tune packet structure here, then reset back to the current cycle-stage preset when needed." : "Review the saved section order and inclusion below."}</p>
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
                  title: section.title,
                  enabled: section.enabled,
                  sortOrder: section.sort_order,
                  configJson: section.config_json ?? {},
                }))}
              />
            ) : null}
            {sections.length > 0 ? (
              <div className="mt-4 space-y-2 border-t border-border/50 pt-4">
                {sections.map((section) => (
                  <div key={`${section.id}-descriptor`} className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{section.title}</span>, {describeReportSectionKey(section.section_key)}
                    {!canWrite ? <span> | {section.enabled ? "Included" : "Excluded"} | Order {section.sort_order + 1}</span> : null}
                  </div>
                ))}
              </div>
            ) : null}
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Generation history</h2>
                <p className="module-section-description">Generated packet artifacts attached to this RTP cycle report record.</p>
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
                      {index === 0 ? <StatusBadge tone="success">Latest packet artifact</StatusBadge> : null}
                    </div>
                    <p className="text-sm font-medium text-foreground">Artifact {artifact.id.slice(0, 12)}</p>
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

        <div className="space-y-6">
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
                <div className="grid gap-3 md:grid-cols-2">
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
                <p className="module-section-description">Most recent generated packet artifact preview.</p>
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
