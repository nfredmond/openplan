import Link from "next/link";
import { ArrowRight, FileStack, FolderKanban, Target } from "lucide-react";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { ProjectRtpLinker } from "@/components/projects/project-rtp-linker";
import type { ResolvedRtpPriorityCriterion } from "@/lib/rtp/priority-frameworks";
import type { RtpSafetyEvidence } from "@/lib/rtp/safety-evidence";
import {
  ReportPacketCommandQueue,
  type ReportPacketCommandQueueItem,
} from "@/components/reports/report-packet-command-queue";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  buildGrantDecisionModelingSupport,
  describeProjectGrantModelingReadiness,
} from "@/lib/grants/modeling-evidence";
import type { ProjectControlsSummary } from "@/lib/projects/controls";
import { projectPlanTypeLabel } from "@/lib/projects/project-record-fields";
import { projectPhaseText, projectStatusText } from "@/lib/projects/status-report";
import { projectReviewLabels } from "@/lib/stage-gates/template-registry";
import {
  describeStageGateBinding,
  type StageGateTemplateBinding,
} from "@/lib/stage-gates/template-loader";
import {
  describeComparisonSnapshotAggregate,
  describeEvidenceChainSummary,
  formatReportStatusLabel,
  formatReportTypeLabel,
  getReportNavigationHref,
  getReportPacketActionLabel,
  getReportPacketFreshness,
  parseStoredComparisonSnapshotAggregate,
  reportStatusTone,
} from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { fmtDateTime, titleize, toneForStatus } from "./_helpers";
import { atLeast } from "./record-rows";
import type {
  AvailableModelRun,
  ExistingRtpLink,
  ProjectReportRow,
  ProjectRow,
  RtpCycleRow,
} from "./_types";

type ProjectReportEnriched = ProjectReportRow & {
  packetFreshness: ReturnType<typeof getReportPacketFreshness>;
  comparisonAggregate: ReturnType<typeof parseStoredComparisonSnapshotAggregate>;
  comparisonDigest: ReturnType<typeof describeComparisonSnapshotAggregate>;
  evidenceChainDigest: ReturnType<typeof describeEvidenceChainSummary>;
};

type ProjectGrantModelingEvidence = {
  projectId: string;
  comparisonBackedCount: number;
  leadComparisonReport: {
    id: string;
    title: string;
    href: string;
    packetFreshness: ReturnType<typeof getReportPacketFreshness>;
    comparisonAggregate: NonNullable<ReturnType<typeof parseStoredComparisonSnapshotAggregate>>;
    comparisonDigest: NonNullable<ReturnType<typeof describeComparisonSnapshotAggregate>>;
  };
};

type ProjectPostureHeaderProps = {
  project: ProjectRow;
  workspaceName: string | null;
  /** An unreadable workspace or an unsupported template leaves review unavailable. */
  stageGateBinding: StageGateTemplateBinding | null;
  projectControlsSummary: ProjectControlsSummary;
  linkedRtpCycleCount: number;
  constrainedRtpLinkCount: number;
  illustrativeRtpLinkCount: number;
  candidateRtpLinkCount: number;
  rtpReadState: "pending" | "unreadable" | "readable";
  workspaceRtpCycles: RtpCycleRow[];
  existingRtpLinks: ExistingRtpLink[];
  availableModelRuns: AvailableModelRun[];
  /**
   * Observed collisions from this project's newest ready crash acquisition, or
   * null when none is linked. Rendered beside the safety priority criterion.
   */
  rtpSafetyEvidence: RtpSafetyEvidence | null;
  rtpSafetyNotice: string | null;
  /** Priority criteria carrying this workspace's jurisdiction's policy bases. */
  rtpPriorityCriteria: readonly ResolvedRtpPriorityCriterion[];
  /** Whether this member may change the project. */
  canWriteProjects: boolean;
  deliverableCount: number | null;
  deliverableReadState?: "readable" | "pending" | "unreadable";
  /**
   * Open risks / open issues, or null when the underlying read FAILED.
   *
   * Null rather than 0 on purpose, and for the same reason `kbDocumentCount`
   * below is nullable: "0 open risks" is a claim about the project that a
   * broken query cannot support, and it is the reassuring direction of the
   * error — a planner who sees zero stops looking.
   */
  openRiskCount: number | null;
  openIssueCount: number | null;
  /** Lanes holding more rows than were read: their counts print as "At least". */
  countsTruncated?: { milestones: boolean; submittals: boolean; risks: boolean; issues: boolean };
  /** Knowledge Base documents attached to this project; null when the count is unavailable (schema pending / read failed). */
  kbDocumentCount: number | null;
  reportRecordCount: number;
  reportListReadState?: "readable" | "pending" | "unreadable";
  reportEvidenceReadUnavailable?: boolean;
  reportAttentionCount: number;
  evidenceBackedReportCount: number;
  refreshRecommendedReportCount: number;
  governanceHoldReportCount: number;
  comparisonBackedReportCount: number;
  projectReports: ProjectReportEnriched[];
  projectReportQueueItems: ReportPacketCommandQueueItem[];
  recommendedReport: ProjectReportEnriched | null;
  projectGrantModelingEvidence: ProjectGrantModelingEvidence | null;
  projectGrantModelingReadiness: ReturnType<typeof describeProjectGrantModelingReadiness>;
  projectGrantModelingSupport: ReturnType<typeof buildGrantDecisionModelingSupport>;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
};

export function ProjectPostureHeader({
  project,
  workspaceName,
  stageGateBinding,
  projectControlsSummary,
  linkedRtpCycleCount,
  constrainedRtpLinkCount,
  illustrativeRtpLinkCount,
  candidateRtpLinkCount,
  rtpReadState,
  workspaceRtpCycles,
  existingRtpLinks,
  availableModelRuns,
  rtpSafetyEvidence,
  rtpSafetyNotice,
  rtpPriorityCriteria,
  canWriteProjects,
  deliverableCount,
  deliverableReadState = "readable",
  openRiskCount,
  openIssueCount,
  countsTruncated,
  kbDocumentCount,
  reportRecordCount,
  reportListReadState = "readable",
  reportEvidenceReadUnavailable = false,
  reportAttentionCount,
  evidenceBackedReportCount,
  refreshRecommendedReportCount,
  governanceHoldReportCount,
  comparisonBackedReportCount,
  projectReports,
  projectReportQueueItems,
  recommendedReport,
  projectGrantModelingEvidence,
  projectGrantModelingReadiness,
  projectGrantModelingSupport,
  timeZone,
}: ProjectPostureHeaderProps) {
  // Rendered unconditionally when a binding exists, so the disclosure cannot be
  // lost by forgetting a branch; `isJurisdictionAssumed` decides how loudly.
  const review = stageGateBinding ? { ...stageGateBinding, ...projectReviewLabels(stageGateBinding) } : null;
  const stageGateDisclosure = review ? describeStageGateBinding(review) : null;
  const rtpReadable = rtpReadState === "readable";
  const reportListReadable = reportListReadState === "readable";
  const singleReport = reportListReadable && reportRecordCount === 1 && projectReports.length === 1;
  const recommendedReportUnassessed = recommendedReport && ![
    PACKET_FRESHNESS_LABELS.CURRENT, PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED,
    PACKET_FRESHNESS_LABELS.NO_PACKET,
  ].some((label) => label === recommendedReport.packetFreshness.label);
  const recommendedReportGovernanceHold = recommendedReport?.evidenceChainDigest?.blockedGateDetail ?? null;
  const recommendedReportPacketActionLabel = recommendedReport
    ? recommendedReportUnassessed
      ? "Review this report’s evidence before reusing its packet."
      : getReportPacketActionLabel(recommendedReport.packetFreshness.label)
    : "Open reports to create the first packet for this project.";
  const recommendedReportActionLabel = recommendedReportGovernanceHold
    ? recommendedReport?.packetFreshness.tone === "warning"
      ? `${recommendedReportPacketActionLabel.replace(/\.$/, "")}, then review the hold before sharing the packet.`
      : "Open this report and review the hold before sharing the packet."
    : recommendedReportPacketActionLabel;
  const recommendedReportDetail =
    recommendedReportGovernanceHold ??
    recommendedReport?.packetFreshness.detail ??
    "No reports are linked to this project yet.";

  return (
    <>
      <header className="module-header-grid">
        <article className="module-intro-card">
          <div className="module-intro-kicker">
            <StatusBadge tone={toneForStatus(project.status)}>{projectStatusText(project.status)}</StatusBadge>
            <span className="module-record-chip"><span>Type</span><strong>{projectPlanTypeLabel(project.plan_type)}</strong></span>
          </div>
          <p className="text-label text-muted-foreground">
            {projectPhaseText(project.delivery_phase)} · Delivery {titleize(projectControlsSummary.controlHealth)}{rtpReadable && linkedRtpCycleCount > 0 ? ` · RTP ${linkedRtpCycleCount} linked` : ""} · {workspaceName ?? "Unknown workspace"} · Updated {fmtDateTime(project.updated_at, timeZone)}
          </p>
          {/*
            No heading here. The project's name is the PAGE's `h1`, rendered
            above the tab strip by `projects/[projectId]/page.tsx` — this card
            only appears on the Overview tab, so a name that lived here left
            Delivery, Funding, Evidence and Record with no accessible name and
            a document that started at `h2`.
          */}
          <div className="module-intro-body">
            <p className="module-intro-description">
              {project.summary ||
                "Everything for this project in one place: analysis runs, milestones, submittals, invoices, deliverables, risks, issues, decisions, meetings, and the datasets it draws on."}
            </p>
            <Link
              href={`/grants?focusProjectId=${project.id}`}
              className="inline-flex min-h-11 items-center rounded-full border border-border/70 bg-background px-4 text-sm font-medium text-foreground transition hover:border-primary/35 hover:text-primary"
            >
              Open Grants for this project
            </Link>
          </div>

          <div className="module-summary-grid cols-6">
            <div className="module-summary-card">
              <p className="module-summary-label">Deliverables</p>
              <p className="module-summary-value">{deliverableCount ?? "Unavailable"}</p>
              <p className="module-summary-detail">{deliverableReadState === "pending"
                ? "Deliverable count unavailable while project input setup is pending."
                : deliverableReadState === "unreadable"
                  ? "Deliverable count unavailable because the source could not be read."
                  : "Things this project owes someone, tracked here."}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Open risks</p>
              <p className="module-summary-value">{openRiskCount === null ? "—" : atLeast(openRiskCount, countsTruncated?.risks)}</p>
              <p className="module-summary-detail">
                {openRiskCount === null
                  ? "Risk count unavailable: the risk register could not be read, so this is not zero."
                  : "Risks still requiring active attention or mitigation."}
              </p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Open issues</p>
              <p className="module-summary-value">{openIssueCount === null ? "—" : atLeast(openIssueCount, countsTruncated?.issues)}</p>
              <p className="module-summary-detail">
                {openIssueCount === null
                  ? "Issue count unavailable: the issue log could not be read, so this is not zero."
                  : "Things stopping work right now, on delivery or analysis."}
              </p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Milestones</p>
              <p className="module-summary-value">{atLeast(projectControlsSummary.milestoneCount, countsTruncated?.milestones)}</p>
              <p className="module-summary-detail">Phase checkpoints and deadlines on the record.</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Pending submittals</p>
              <p className="module-summary-value">{atLeast(projectControlsSummary.pendingSubmittalCount, countsTruncated?.submittals)}</p>
              <p className="module-summary-detail">Packets still in draft, in review, or sent and awaiting a reply.</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">RTP cycles</p>
              <p className="module-summary-value">{rtpReadable ? linkedRtpCycleCount : "Unavailable"}</p>
              <p className="module-summary-detail">Regional plan cycles this project is now attached to.</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Knowledge Base</p>
              <p className="module-summary-value">{kbDocumentCount ?? "—"}</p>
              <p className="module-summary-detail">
                {kbDocumentCount === null ? (
                  "Document count could not be read. Reload the page to try again."
                ) : (
                  <Link
                    href={`/knowledge-base?projectId=${project.id}`}
                    className="underline decoration-dotted underline-offset-2 transition hover:text-foreground"
                  >
                    {kbDocumentCount === 0
                      ? "Attach plans, letters, and studies to this project"
                      : "Open this project's documents in the Knowledge Base"}
                  </Link>
                )}
              </p>
            </div>
          </div>
        </article>

        <article className="module-operator-card">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] border border-white/10 bg-white/[0.05]">
              <FolderKanban className="h-5 w-5 text-emerald-200" />
            </span>
            <div>
              <p className="module-operator-eyebrow">Review process</p>
              <h2 className="module-operator-title">{review?.templateName ?? "Template unavailable"}</h2>
            </div>
          </div>
          {stageGateDisclosure && stageGateBinding ? (
            <>
              <p className="module-operator-copy">
                <strong>{stageGateDisclosure.headline}.</strong> {stageGateDisclosure.detail}
                {stageGateDisclosure.action ? ` ${stageGateDisclosure.action}` : ""}
              </p>
              <p className="module-operator-copy">Version {stageGateBinding.templateVersion}</p>
              {stageGateBinding.lapmFormIdsStatus ? (
                <p className="module-operator-copy">
                  Check the funding agreement for the required forms. The review steps below use local references.
                </p>
              ) : null}
            </>
          ) : (
            <p className="module-operator-copy">Review requirements and decisions are unavailable.</p>
          )}
        </article>
      </header>

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
              <Target className="h-5 w-5" />
            </span>
            <div className="module-section-heading">
              <h2 className="module-section-title">Regional plan links</h2>
              <p className="module-section-description">
                Each count covers regional transportation plan cycles for this project.
              </p>
            </div>
          </div>
        </div>

        <div className="module-summary-grid cols-4 mt-5">
          <div className="module-summary-card">
            <p className="module-summary-label">Linked cycles</p>
            <p className="module-summary-value">{rtpReadable ? linkedRtpCycleCount : "Unavailable"}</p>
            <p className="module-summary-detail">All cycles that include this project.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Constrained</p>
            <p className="module-summary-value">{rtpReadable ? constrainedRtpLinkCount : "Unavailable"}</p>
            <p className="module-summary-detail">Cycles that include this project in the fiscally constrained plan.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Illustrative</p>
            <p className="module-summary-value">{rtpReadable ? illustrativeRtpLinkCount : "Unavailable"}</p>
            <p className="module-summary-detail">Cycles that list this project for possible future funding.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Candidate</p>
            <p className="module-summary-value">{rtpReadable ? candidateRtpLinkCount : "Unavailable"}</p>
            <p className="module-summary-detail">Cycles that list this project for consideration.</p>
          </div>
        </div>

        <div className="mt-5">
          {rtpReadState === "pending" ? (
            <SetupPendingNotice consequence="Regional plan links and counts are unavailable until setup is complete.">
              Check the regional plan cycle and project link tables.
            </SetupPendingNotice>
          ) : !rtpReadable ? (
            <p className="module-alert text-sm" role="status">
              Regional plan links could not be read. Reload this project before changing links.
            </p>
          ) : (
            <ProjectRtpLinker
              projectId={project.id}
              availableCycles={workspaceRtpCycles.map((cycle) => ({
                id: cycle.id,
                title: cycle.title,
                status: cycle.status,
                geographyLabel: cycle.geography_label,
                horizonStartYear: cycle.horizon_start_year,
                horizonEndYear: cycle.horizon_end_year,
              }))}
              existingLinks={existingRtpLinks}
              availableRuns={availableModelRuns}
              safetyEvidence={rtpSafetyEvidence}
              safetyNotice={rtpSafetyNotice}
              criteria={rtpPriorityCriteria}
              canWrite={canWriteProjects}
            />
          )}
        </div>
      </article>

      <article id="project-reporting" tabIndex={-1} className="module-section-surface scroll-mt-24">
        <div className="module-section-header">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
              <FileStack className="h-5 w-5" />
            </span>
            <div className="module-section-heading">
              <h2 className="module-section-title">Report status</h2>
              <p className="module-section-description">
                {singleReport
                  ? "This check covers the only report linked to this project."
                  : "Checks cover up to four recent reports. Review the full list before sharing older reports."}
              </p>
            </div>
          </div>
        </div>

        <div className="module-summary-grid cols-6 mt-5">
          <div className="module-summary-card">
            <p className="module-summary-label">Report records</p>
            <p className="module-summary-value">{reportListReadable ? reportRecordCount : "Unavailable"}</p>
            <p className="module-summary-detail">Includes drafts linked to this project.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Needs attention</p>
            <p className="module-summary-value">{reportListReadable ? reportAttentionCount : "Unavailable"}</p>
            <p className="module-summary-detail">{singleReport ? "Checks whether this report needs an update or review." : "Recent reports needing refresh, evidence review or a release check."}</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">With evidence</p>
            <p className="module-summary-value">{reportListReadable && !reportEvidenceReadUnavailable ? evidenceBackedReportCount : "Unavailable"}</p>
            <p className="module-summary-detail">{singleReport ? "Checks for evidence in the saved source summary." : "Recent reports with linked evidence in the saved source summary."}</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Refresh recommended</p>
            <p className="module-summary-value">{reportListReadable ? refreshRecommendedReportCount : "Unavailable"}</p>
            <p className="module-summary-detail">Checks for source changes since the last review.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Awaiting sign-off</p>
            <p className="module-summary-value">{reportListReadable && !reportEvidenceReadUnavailable ? governanceHoldReportCount : "Unavailable"}</p>
            <p className="module-summary-detail">{singleReport ? "Checks for a hold on this report." : "Recent reports held back by a review check that did not pass."}</p>
          </div>
        </div>

        {!reportListReadable ? (
          <div className="module-empty-state mt-5 space-y-3 text-sm">
            <p>{reportListReadState === "pending"
              ? "The report list is unavailable while setup is pending. Report counts and reuse remain unassessed."
              : "The report list could not be read. Report counts and reuse remain unassessed. Reload the page to try again."}</p>
            <Link href={`/reports?projectId=${encodeURIComponent(project.id)}`} className="underline">Open reports</Link>
          </div>
        ) : projectReports.length === 0 ? (
          <div className="module-empty-state mt-5 text-sm">
            No reports are linked to this project yet. Create the first report packet to start a review trail.
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <ReportPacketCommandQueue
              title="Report review tasks"
              description={singleReport ? "Check the recommendation before sharing this report." : "Review actions for the reports listed below."}
              total={reportRecordCount}
              items={projectReportQueueItems}
              emptyLabel={singleReport ? "No action is pending for this report." : "Nothing is waiting on this project’s reports right now."}
            />

            <div className="grid gap-4 md:grid-cols-[0.92fr_1.08fr]">
            <div
              className={`rounded-[0.75rem] border p-5 ${
                reportAttentionCount > 0
                  ? "border-amber-400/40 bg-amber-50/80 dark:border-amber-900 dark:bg-amber-950/20"
                  : "border-emerald-400/35 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/20"
              }`}
            >
              <h3 className="text-sm font-semibold text-foreground">Report review status</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                {reportAttentionCount > 0 && recommendedReport
                  ? `${recommendedReport.title} needs attention`
                  : projectReports.length === 1
                    ? "The most recent packet is current"
                    : "The recent packets are current"}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {recommendedReportActionLabel}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {recommendedReportDetail}
              </p>
              {recommendedReport?.comparisonDigest ? (
                <div className="mt-3 rounded-[0.5rem] border border-border/60 bg-background/70 px-3 py-2.5">
                  <p className="text-label font-semibold text-muted-foreground">
                    Comparison
                  </p>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-foreground/90">
                    {recommendedReport.comparisonDigest.headline}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {recommendedReport.comparisonDigest.detail}
                  </p>
                </div>
              ) : null}
              {projectGrantModelingEvidence ? (
                <div
                  id="project-packet-release-review"
                  className="mt-3 rounded-2xl border border-border/60 bg-background/70 px-3 py-2.5"
                >
                  <p className="text-label font-semibold text-muted-foreground">
                    Packet release review
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <StatusBadge tone={projectGrantModelingReadiness?.tone ?? "neutral"}>
                      {projectGrantModelingReadiness?.label ?? "No visible support"}
                    </StatusBadge>
                    <StatusBadge tone={projectGrantModelingEvidence.leadComparisonReport.packetFreshness.tone}>
                      {projectGrantModelingEvidence.leadComparisonReport.packetFreshness.label}
                    </StatusBadge>
                    <StatusBadge tone="info">
                      Suggested {titleize(projectGrantModelingSupport.recommendedDecisionState)}
                    </StatusBadge>
                  </div>
                  <p className="mt-2 text-xs font-medium leading-relaxed text-foreground/90">
                    {projectGrantModelingSupport.recommendedNextActionTitle}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {projectGrantModelingSupport.recommendedNextActionSummary}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link
                      href={projectGrantModelingEvidence.leadComparisonReport.href}
                      className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-xs font-medium text-foreground transition hover:border-primary/35 hover:text-primary"
                    >
                      Open packet review
                    </Link>
                  </div>
                </div>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {recommendedReport ? (
                  <Link
                    href={getReportNavigationHref(
                      recommendedReport.id,
                      recommendedReport.packetFreshness.label
                    )}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-xs font-medium text-foreground transition hover:border-primary/35 hover:text-primary"
                  >
                    Open report
                  </Link>
                ) : null}
                <Link
                  href={`/reports?projectId=${encodeURIComponent(project.id)}`}
                  className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-xs font-medium text-foreground transition hover:border-primary/35 hover:text-primary"
                >
                  Open reports
                </Link>
              </div>
            </div>

            <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{singleReport ? "Linked report" : "Recent reports"}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {reportRecordCount > projectReports.length
                      ? `Showing ${projectReports.length} most recent of ${reportRecordCount}`
                      : projectReports.length === 1
                        ? "Showing the most recent report"
                        : `Showing ${projectReports.length} most recent reports`}
                  </p>
                </div>
                {reportAttentionCount > 0 ? (
                  <StatusBadge tone="warning">{reportAttentionCount} {reportAttentionCount === 1 ? "needs" : "need"} attention</StatusBadge>
                ) : (
                  <StatusBadge tone="success">{projectReports.length === 1 ? "Most recent packet current" : "Recent packets current"}</StatusBadge>
                )}
                {comparisonBackedReportCount > 0 ? (
                  <StatusBadge tone="info">{comparisonBackedReportCount} comparison-backed</StatusBadge>
                ) : null}
              </div>

              <div className="mt-4 space-y-3">
                {projectReports.map((report) => (
                  <Link
                    key={report.id}
                    id={`project-report-${report.id}`}
                    href={getReportNavigationHref(report.id, report.packetFreshness.label)}
                    className="block rounded-[0.5rem] border border-border/70 bg-card/70 p-4 transition-colors hover:border-primary/35 hover:bg-card"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <h4 className="text-sm font-semibold text-foreground">{report.title}</h4>
                        <p className="text-sm text-muted-foreground">
                          {report.summary || "No summary provided yet."}
                        </p>
                      </div>
                      <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <StatusBadge tone={reportStatusTone(report.status)}>
                        {formatReportStatusLabel(report.status)}
                      </StatusBadge>
                      <StatusBadge tone="info">
                        {formatReportTypeLabel(report.report_type)}
                      </StatusBadge>
                    </div>
                    <p className="mt-1.5 text-label text-muted-foreground">{report.packetFreshness.label}</p>
                    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                      {report.packetFreshness.detail}
                    </p>
                    {report.evidenceChainDigest ? (
                      <div className="mt-3 rounded-[0.5rem] border border-border/60 bg-background/70 px-3 py-2.5">
                        <p className="text-label font-semibold text-muted-foreground">
                          Evidence
                        </p>
                        <p className="mt-1 text-xs font-medium leading-relaxed text-foreground/90">
                          {report.evidenceChainDigest.headline}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {report.evidenceChainDigest.detail}
                        </p>
                        {report.evidenceChainDigest.blockedGateDetail ? (
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {report.evidenceChainDigest.blockedGateDetail}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                    {report.comparisonDigest ? (
                      <div className="mt-3 rounded-[0.5rem] border border-border/60 bg-background/70 px-3 py-2.5">
                        <p className="text-label font-semibold text-muted-foreground">
                          Comparison
                        </p>
                        <p className="mt-1 text-xs font-medium leading-relaxed text-foreground/90">
                          {report.comparisonDigest.headline}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {report.comparisonDigest.detail}
                        </p>
                      </div>
                    ) : null}
                  </Link>
                ))}
              </div>
            </div>
            </div>
          </div>
        )}
      </article>
    </>
  );
}
