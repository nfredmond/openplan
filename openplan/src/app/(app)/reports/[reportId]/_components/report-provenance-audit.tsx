import { enteredDayOrTime, formatWorkspaceRecordTime, UTC_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { inWords } from "@/lib/text/words";
import Link from "next/link";
import { Link2, ShieldCheck } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/state-block";
import {
  parseStoredScenarioSpineSummary,
  titleize,
  type ReportComparisonSnapshotDigest,
} from "@/lib/reports/catalog";
import {
  describeReportAerialEvidenceDisplayState,
  type ReportAerialEvidenceSourceContext,
} from "@/lib/reports/aerial-source-context";
import { buildEvidenceChainSummary } from "@/lib/reports/evidence-chain";
import type { ReportScenarioSetLink } from "@/lib/reports/scenario-provenance";
import { describeMissingArtifacts } from "@/lib/stage-gates/report-artifacts";
import type { ProjectStageGateSnapshot } from "@/lib/stage-gates/summary";
import { projectReviewLabels, stageGateEvidenceTitle } from "@/lib/stage-gates/template-registry";
import { driftTone, retainedRunCount } from "./_helpers";
import type {
  DriftAction,
  DriftItem,
  EngagementCampaignLinkRow,
  LinkedRunRow,
  ProjectRecordSnapshotListItem,
  RunAuditEntry,
} from "./_types";

type EvidenceChainSummary = ReturnType<typeof buildEvidenceChainSummary>;
type StoredScenarioSpineSummary = ReturnType<typeof parseStoredScenarioSpineSummary>;

type Props = {
  calendar: WorkspaceCalendar | null;
  runAudit: RunAuditEntry[];
  citationLinksUnreadable?: boolean;
  runs: LinkedRunRow[];
  savedRunCount?: number;
  runTitleById: Map<string, string>;
  sourceContext: Record<string, unknown> | null;
  engagementCampaign: EngagementCampaignLinkRow | null;
  engagementPublicHref: string | null;
  engagementSummaryText: string | null;
  reportOrigin: string | null;
  reportReason: string | null;
  engagementSnapshotCapturedAt: string | null;
  engagementSnapshotTotalItems: number | null;
  engagementSnapshotReadyForHandoff: number | null;
  aerialEvidenceSourceContext: ReportAerialEvidenceSourceContext | null;
  evidenceChainSummary: EvidenceChainSummary;
  storedScenarioSpineSummary: StoredScenarioSpineSummary;
  projectId: string | null;
  projectUpdatedAt: string | null;
  driftItems: DriftItem[];
  driftActionByKey: Record<string, DriftAction>;
  stageGateSnapshot: ProjectStageGateSnapshot | null;
  projectRecordsSnapshot: ProjectRecordSnapshotListItem[];
  scenarioSetLinks: ReportScenarioSetLink[];
  comparisonDigest: ReportComparisonSnapshotDigest | null;
};

export function ReportProvenanceAudit({
  calendar,
  runAudit,
  citationLinksUnreadable = false,
  runs,
  savedRunCount = runs.length,
  runTitleById,
  sourceContext,
  engagementCampaign,
  engagementPublicHref,
  engagementSummaryText,
  reportOrigin,
  reportReason,
  engagementSnapshotCapturedAt,
  engagementSnapshotTotalItems,
  engagementSnapshotReadyForHandoff,
  aerialEvidenceSourceContext,
  evidenceChainSummary,
  storedScenarioSpineSummary,
  projectId,
  projectUpdatedAt,
  driftItems,
  driftActionByKey,
  stageGateSnapshot,
  projectRecordsSnapshot,
  scenarioSetLinks,
  comparisonDigest,
}: Props) {
  const savedLinkedRunCount = retainedRunCount(sourceContext);
  const hasLinkedRun = savedRunCount > 0 || (savedLinkedRunCount ?? 0) > 0;
  const displayedLinkedRunCount = savedLinkedRunCount ?? (citationLinksUnreadable ? "Unavailable" : savedRunCount);
  const aerialEvidenceDisplayState = describeReportAerialEvidenceDisplayState(
    aerialEvidenceSourceContext
  );
  const matchedComparison = driftItems.find((item) => item.key === "guided_comparison" && item.status === "unchanged");
  const changes = driftItems.filter((item) => item.status !== "unchanged");
  const shouldShowAerialEvidenceState = Boolean(
    sourceContext || engagementCampaign || aerialEvidenceSourceContext
  );

  return (
    // "Refresh this report" links name the change list. With no list to show, they land here.
    <article id={driftItems.length > 0 ? undefined : "drift-since-generation"} className="module-section-surface">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.5rem] bg-amber-500/10 text-amber-700 dark:text-amber-300">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div>
          <p className="text-label font-semibold text-muted-foreground">
            Provenance
          </p>
          <h2 className="text-xl font-semibold tracking-tight">Audit trail</h2>
        </div>
      </div>
      <div className="mt-4 space-y-2.5">
        <p className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3 text-sm leading-relaxed text-muted-foreground">
          Each model run this report cites, and whether its files were
          complete.
        </p>
        {citationLinksUnreadable && runAudit.length === 0 ? <p>The run audit is unavailable. The saved citation links could not be read, and this file has no retained run audit.</p> : runAudit.length === 0 ? (
          <EmptyState
            title={hasLinkedRun ? "Linked-run audit unavailable" : "No linked model run"}
            description={
              !hasLinkedRun
                ? sourceContext
                  ? "This packet does not cite a model run, so there is no run gate to list. Its project, safety, engagement, and other source provenance remains below."
                  : "No model run is cited in this report."
                : "The report cites analysis, but this file has no saved run audit. Review the source records before relying on the results."
            }
            compact
          />
        ) : (
          runAudit.map((item) => (
            <div
              key={item.runId}
              className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold tracking-tight">
                    {runTitleById.get(item.runId) ?? `Run ${item.runId.slice(0, 8)}`}
                  </h3>
                  <p className="text-label text-muted-foreground">
                    Gate decision: {item.gate.decision}
                  </p>
                </div>
                <StatusBadge
                  tone={item.gate.decision === "PASS" ? "success" : "warning"}
                >
                  {item.gate.decision}
                </StatusBadge>
              </div>
              {item.gate.missingArtifacts.length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {item.gate.missingArtifacts.map((missingArtifact) => (
                    <li
                      key={missingArtifact}
                      className="rounded-xl border border-border/70 bg-card px-3 py-2 text-sm text-muted-foreground"
                    >
                      Missing: {describeMissingArtifacts([missingArtifact])}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2.5 text-sm text-muted-foreground">
                  Every required file was present for this run.
                </p>
              )}
            </div>
          ))
        )}
      </div>
      {sourceContext || engagementCampaign || aerialEvidenceSourceContext ? (
        <div id="evidence-chain-summary" className="mt-4 space-y-3">
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
            <p className="text-label font-semibold text-muted-foreground">
              Evidence chain summary
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Quick scan of the source surfaces captured in the latest packet.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Linked runs
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {displayedLinkedRunCount}
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Scenario basis
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {evidenceChainSummary.scenarioSetLinkCount} linked set
                {evidenceChainSummary.scenarioSetLinkCount === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Linked scenarios
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {(storedScenarioSpineSummary?.pendingCount ??
                  evidenceChainSummary.scenarioSharedSpinePendingCount) > 0
                  ? `${storedScenarioSpineSummary?.pendingCount ?? evidenceChainSummary.scenarioSharedSpinePendingCount} pending set${(storedScenarioSpineSummary?.pendingCount ?? evidenceChainSummary.scenarioSharedSpinePendingCount) === 1 ? "" : "s"}`
                  : `${storedScenarioSpineSummary?.assumptionSetCount ?? evidenceChainSummary.scenarioAssumptionSetCount} assumptions · ${storedScenarioSpineSummary?.dataPackageCount ?? evidenceChainSummary.scenarioDataPackageCount} packages · ${storedScenarioSpineSummary?.indicatorSnapshotCount ?? evidenceChainSummary.scenarioIndicatorSnapshotCount} indicators`}
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Project records
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {evidenceChainSummary.totalProjectRecordCount} across{" "}
                {evidenceChainSummary.projectRecordGroupCount} group
                {evidenceChainSummary.projectRecordGroupCount === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Governance
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {evidenceChainSummary.stageGateLabel} ·{" "}
                {evidenceChainSummary.stageGatePassCount} pass /{" "}
                {evidenceChainSummary.stageGateHoldCount} hold
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3 sm:col-span-2 xl:col-span-2">
              <p className="text-label font-semibold text-muted-foreground">
                Public input
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {evidenceChainSummary.engagementLabel} ·{" "}
                {evidenceChainSummary.engagementReadyForHandoffCount}/
                {evidenceChainSummary.engagementItemCount} handoff-ready items
              </p>
              {evidenceChainSummary.stageGateBlockedGateLabel ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Blocked gate at generation:{" "}
                  {evidenceChainSummary.stageGateBlockedGateLabel}
                </p>
              ) : null}
            </div>
            {comparisonDigest ? (
              <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3 sm:col-span-2 xl:col-span-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-label font-semibold text-muted-foreground">
                      Scenario comparison sources
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {comparisonDigest.headline}
                    </p>
                  </div>
                  <StatusBadge tone="info">Staff review</StatusBadge>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {comparisonDigest.detail}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Treat this as report provenance for planning-analysis support only. Confirm assumptions,
                  source context, export readiness, and caveats before using the packet externally.
                </p>
              </div>
            ) : null}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Linked evidence
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {displayedLinkedRunCount} {displayedLinkedRunCount === 1 ? "run" : "runs"},{" "}
                {String(sourceContext?.deliverableCount ?? 0)} deliverables,{" "}
                {String(sourceContext?.decisionCount ?? 0)} decisions
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Source snapshot
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {formatWorkspaceRecordTime(
                  typeof sourceContext?.projectUpdatedAt === "string"
                    ? sourceContext.projectUpdatedAt
                    : projectUpdatedAt,
                  calendar
                )}
              </p>
            </div>
            {engagementCampaign ? (
              <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3 sm:col-span-2 xl:col-span-1">
                <p className="text-label font-semibold text-muted-foreground">
                  Engagement source
                </p>
                <p className="mt-1 text-sm font-semibold text-foreground">
                  {engagementCampaign.title}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {titleize(engagementCampaign.status)} ·{" "}
                  {titleize(engagementCampaign.engagement_type)} ·{" "}
                  {String(sourceContext?.engagementReadyForHandoffCount ?? 0)} ready for handoff ·{" "}
                  {String(sourceContext?.engagementItemCount ?? 0)} items
                </p>
                {engagementSummaryText ? (
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {engagementSummaryText}
                  </p>
                ) : null}
                {reportOrigin ? (
                  <div className="mt-3 rounded-xl border border-border/60 bg-muted/35 p-3">
                    <p className="text-label font-semibold text-muted-foreground">
                      Report origin
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {titleize(reportOrigin)}
                    </p>
                    {reportReason ? (
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {reportReason}
                      </p>
                    ) : null}
                    {engagementSnapshotCapturedAt ||
                    engagementSnapshotReadyForHandoff !== null ||
                    engagementSnapshotTotalItems !== null ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {engagementSnapshotCapturedAt
                          ? `Snapshot captured ${formatWorkspaceRecordTime(engagementSnapshotCapturedAt, calendar)}`
                          : "Snapshot timing unavailable"}
                        {engagementSnapshotReadyForHandoff !== null
                          ? ` · ${engagementSnapshotReadyForHandoff} ready for handoff`
                          : ""}
                        {engagementSnapshotTotalItems !== null
                          ? ` · ${engagementSnapshotTotalItems} items`
                          : ""}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <p className="mt-2 text-xs text-muted-foreground">
                  Updated {formatWorkspaceRecordTime(engagementCampaign.updated_at, calendar)} ·{" "}
                  {engagementPublicHref ? "Public page available" : "Public page unavailable"}
                  {engagementCampaign.allow_public_submissions
                    ? engagementCampaign.submissions_closed_at
                      ? " · Submissions closed"
                      : " · Submissions open"
                    : " · Public submissions disabled"}
                </p>
              </div>
            ) : null}
            {shouldShowAerialEvidenceState ? (
              <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3 sm:col-span-2 xl:col-span-1">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-label font-semibold text-muted-foreground">
                      Aerial evidence
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {aerialEvidenceDisplayState.label}
                    </p>
                  </div>
                  <StatusBadge
                    tone={
                      aerialEvidenceDisplayState.posture === "ready"
                        ? "success"
                        : aerialEvidenceDisplayState.posture === "needs_source_context"
                          ? "warning"
                          : aerialEvidenceDisplayState.posture === "absent"
                            ? "neutral"
                            : "danger"
                    }
                  >
                    {aerialEvidenceDisplayState.posture === "absent"
                      ? "Absent"
                      : titleize(aerialEvidenceDisplayState.posture)}
                  </StatusBadge>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {aerialEvidenceDisplayState.detail}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {aerialEvidenceDisplayState.missionCount} mission
                  {aerialEvidenceDisplayState.missionCount === 1 ? "" : "s"} ·{" "}
                  {aerialEvidenceDisplayState.packageCount} package
                  {aerialEvidenceDisplayState.packageCount === 1 ? "" : "s"} ·{" "}
                  {aerialEvidenceDisplayState.sourceContextPackageCount} source-context package
                  {aerialEvidenceDisplayState.sourceContextPackageCount === 1 ? "" : "s"}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {aerialEvidenceDisplayState.caveat}
                </p>
                {aerialEvidenceDisplayState.blockers.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-muted-foreground">
                    {aerialEvidenceDisplayState.blockers.slice(0, 2).map((blocker) => (
                      <li key={blocker}>• {blocker}</li>
                    ))}
                  </ul>
                ) : null}
                {aerialEvidenceDisplayState.missionHref ? (
                  <Link
                    href={aerialEvidenceDisplayState.missionHref}
                    className="mt-3 inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-label font-medium text-foreground transition-colors hover:border-primary/35 hover:text-primary"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Open aerial mission
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {driftItems.length > 0 ? (
        <div id="drift-since-generation" className="mt-4 space-y-3">
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
            <p className="text-label font-semibold text-muted-foreground">
              Changes since generation
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {driftItems.length - changes.length} unchanged
              {matchedComparison ? `. ${matchedComparison.detail}` : null}
            </p>
          </div>
          <div className="grid gap-2">
            {changes.map((item) => {
              const driftAction = driftActionByKey[item.key] ?? null;

              return (
                <div
                  key={item.key}
                  className="flex flex-col gap-2 rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold tracking-tight text-foreground">
                        {item.label}
                      </p>
                      <StatusBadge tone={driftTone(item.status)}>
                        {inWords(item.status)}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {item.detail}
                    </p>
                  </div>
                  {driftAction ? (
                    <Link
                      href={driftAction.href}
                      className="inline-flex items-center gap-1 self-start rounded-full border border-border/70 bg-background px-3 py-1 text-label font-medium text-foreground transition-colors hover:border-primary/35 hover:text-primary"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      {driftAction.label}
                    </Link>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {stageGateSnapshot ? (
        <div className="mt-4 space-y-3">
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
            <p className="text-label font-semibold text-muted-foreground">
              Project review gates
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Where the gates stood when this file was generated.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-label font-semibold text-muted-foreground">
                    Checklist
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {projectReviewLabels({
                      templateId: stageGateSnapshot.templateId,
                      templateName: "Review checklist no longer in OpenPlan",
                      jurisdictionLabel: "",
                    }).templateName}
                  </p>
                </div>
                {projectId ? (
                  <Link
                    href={`/projects/${projectId}#project-governance`}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-label font-medium text-foreground transition-colors hover:border-primary/35 hover:text-primary"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Open project settings
                  </Link>
                ) : null}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Version {stageGateSnapshot.templateVersion} ·{" "}
                {stageGateSnapshot.passCount} pass · {stageGateSnapshot.holdCount} hold ·{" "}
                {stageGateSnapshot.notStartedCount} not started
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Staff checks
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {stageGateSnapshot.controlHealth.totalOperatorControlEvidenceCount} checklist item
                {stageGateSnapshot.controlHealth.totalOperatorControlEvidenceCount === 1 ? "" : "s"} with staff checks
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Across {stageGateSnapshot.controlHealth.gatesWithOperatorControlsCount} gate
                {stageGateSnapshot.controlHealth.gatesWithOperatorControlsCount === 1 ? "" : "s"}.
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Awaiting sign-off
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {stageGateSnapshot.blockedGate
                  ? stageGateSnapshot.blockedGate.name
                  : "None"}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {stageGateSnapshot.blockedGate
                  ? `${stageGateSnapshot.blockedGate.rationale}${
                      stageGateSnapshot.blockedGate.missingArtifacts.length > 0
                        ? ` Missing: ${stageGateSnapshot.blockedGate.missingArtifacts
                            .map((item) => stageGateEvidenceTitle(stageGateSnapshot.templateId, item))
                            .join(", ")}.`
                        : ""
                    }`
                  : "No hold was recorded when this file was generated."}
              </p>
            </div>
            <div className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3">
              <p className="text-label font-semibold text-muted-foreground">
                Next gate
              </p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {stageGateSnapshot.nextGate
                  ? stageGateSnapshot.nextGate.name
                  : "All gates passed"}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {stageGateSnapshot.nextGate
                  ? `${stageGateSnapshot.nextGate.requiredEvidenceCount} required evidence item${
                      stageGateSnapshot.nextGate.requiredEvidenceCount === 1 ? "" : "s"
                    } · ${stageGateSnapshot.nextGate.operatorControlEvidenceCount} with staff checks`
                  : "Every gate had a recorded pass when this file was generated."}
              </p>
            </div>
          </div>
        </div>
      ) : null}
      {projectRecordsSnapshot.length > 0 ? (
        <div className="mt-4 space-y-3">
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
            <p className="text-label font-semibold text-muted-foreground">
              Project record sources
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Records attached to the project when this file was generated.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {projectRecordsSnapshot.map((item) => (
              <div
                key={item.key}
                className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-label font-semibold text-muted-foreground">
                      {item.label}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {item.value.count} attached
                    </p>
                  </div>
                  {projectId ? (
                    <Link
                      href={`/projects/${projectId}#${item.anchor}`}
                      className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-label font-medium text-foreground transition-colors hover:border-primary/35 hover:text-primary"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Open {item.label.toLowerCase()}
                    </Link>
                  ) : null}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {item.value.latestTitle
                    ? `Latest: ${item.value.latestTitle}${
                        item.value.latestAt
                          ? ` · ${formatWorkspaceRecordTime(item.key === "decisions" ? enteredDayOrTime(item.value.latestAt, calendar?.timeZone ?? UTC_TIME_ZONE) : item.value.latestAt, calendar)}`
                          : ""
                      }`
                    : "None attached when this file was generated."}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {scenarioSetLinks.length > 0 ? (
        <div className="mt-4 space-y-3">
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
            <p className="text-label font-semibold text-muted-foreground">
              Scenario basis
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Scenario-set provenance was derived from report-linked runs and persisted with this artifact.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Shared spine totals at generation:{" "}
              {storedScenarioSpineSummary?.assumptionSetCount ??
                evidenceChainSummary.scenarioAssumptionSetCount}{" "}
              assumption set
              {(storedScenarioSpineSummary?.assumptionSetCount ?? evidenceChainSummary.scenarioAssumptionSetCount) === 1 ? "" : "s"}{" "}
              ·{" "}
              {storedScenarioSpineSummary?.dataPackageCount ??
                evidenceChainSummary.scenarioDataPackageCount}{" "}
              data package
              {(storedScenarioSpineSummary?.dataPackageCount ?? evidenceChainSummary.scenarioDataPackageCount) === 1 ? "" : "s"}{" "}
              ·{" "}
              {storedScenarioSpineSummary?.indicatorSnapshotCount ??
                evidenceChainSummary.scenarioIndicatorSnapshotCount}{" "}
              indicator snapshot
              {(storedScenarioSpineSummary?.indicatorSnapshotCount ?? evidenceChainSummary.scenarioIndicatorSnapshotCount) === 1 ? "" : "s"}
              {(storedScenarioSpineSummary?.pendingCount ?? evidenceChainSummary.scenarioSharedSpinePendingCount) > 0
                ? ` · ${storedScenarioSpineSummary?.pendingCount ?? evidenceChainSummary.scenarioSharedSpinePendingCount} pending schema-backed set${(storedScenarioSpineSummary?.pendingCount ?? evidenceChainSummary.scenarioSharedSpinePendingCount) === 1 ? "" : "s"}`
                : ""}
            </p>
          </div>
          <div className="grid gap-3">
            {scenarioSetLinks.map((link) => (
              <div
                key={link.scenarioSetId}
                className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">
                      {link.scenarioSetTitle}
                    </h3>
                    <p className="mt-1 text-label text-muted-foreground">
                      {link.comparisonSummary.label} · {link.matchedEntries.length} matched entr
                      {link.matchedEntries.length === 1 ? "y" : "ies"}
                    </p>
                  </div>
                  <StatusBadge
                    tone={
                      link.comparisonSummary.readyAlternatives > 0
                        ? "success"
                        : link.comparisonSummary.baselineEntryPresent
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {link.comparisonSummary.label}
                  </StatusBadge>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  Baseline:{" "}
                  <span className="font-medium text-foreground">
                    {link.baselineLabel ?? "Not set"}
                  </span>
                  {link.baselineRunTitle ? ` · ${link.baselineRunTitle}` : ""}
                </p>
                {link.sharedSpine ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {link.sharedSpine.schemaPending
                      ? "Shared scenario spine schema was still pending when this artifact was generated."
                      : `${link.sharedSpine.assumptionSetCount} assumption set${link.sharedSpine.assumptionSetCount === 1 ? "" : "s"} · ${link.sharedSpine.dataPackageCount} data package${link.sharedSpine.dataPackageCount === 1 ? "" : "s"} · ${link.sharedSpine.indicatorSnapshotCount} indicator snapshot${link.sharedSpine.indicatorSnapshotCount === 1 ? "" : "s"} · ${link.sharedSpine.comparisonSnapshotCount} comparison snapshot${link.sharedSpine.comparisonSnapshotCount === 1 ? "" : "s"}`}
                  </p>
                ) : null}
                {link.scenarioSetUpdatedAt || link.latestMatchedEntryUpdatedAt ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {link.scenarioSetUpdatedAt
                      ? `Scenario set updated ${formatWorkspaceRecordTime(link.scenarioSetUpdatedAt, calendar)}`
                      : "Scenario set timing unavailable"}
                    {link.latestMatchedEntryUpdatedAt
                      ? ` · Matched entries updated ${formatWorkspaceRecordTime(link.latestMatchedEntryUpdatedAt, calendar)}`
                      : ""}
                    {link.sharedSpine?.latestIndicatorSnapshotAt
                      ? ` · Indicators updated ${formatWorkspaceRecordTime(link.sharedSpine.latestIndicatorSnapshotAt, calendar)}`
                      : ""}
                    {link.sharedSpine?.latestComparisonSnapshotUpdatedAt
                      ? ` · Comparisons updated ${formatWorkspaceRecordTime(link.sharedSpine.latestComparisonSnapshotUpdatedAt, calendar)}`
                      : ""}
                  </p>
                ) : null}
                {link.comparisonSnapshots && link.comparisonSnapshots.length > 0 ? (
                  <div className="mt-3 grid gap-2">
                    {link.comparisonSnapshots.slice(0, 3).map((snapshot) => (
                      <div
                        key={snapshot.comparisonSnapshotId}
                        className="rounded-xl border border-border/70 bg-card px-3 py-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-medium text-foreground">
                            {snapshot.label}
                          </p>
                          <StatusBadge
                            tone={
                              snapshot.status === "ready"
                                ? "success"
                                : snapshot.status === "archived"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {titleize(snapshot.status)}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {snapshot.candidateEntryLabel
                            ? `${snapshot.candidateEntryLabel} vs ${link.baselineLabel ?? "Baseline"}`
                            : "Saved comparison snapshot"}
                          {snapshot.updatedAt
                            ? ` · Updated ${formatWorkspaceRecordTime(snapshot.updatedAt, calendar)}`
                            : ""}
                          {` · ${snapshot.indicatorDeltaCount} indicator delta${snapshot.indicatorDeltaCount === 1 ? "" : "s"}`}
                        </p>
                        {snapshot.summary ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {snapshot.summary}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href={`/scenarios/${link.scenarioSetId}`}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-3 py-1 text-label font-medium text-foreground transition-colors hover:border-primary/35 hover:text-primary"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Open scenario set
                  </Link>
                </div>
                <div className="mt-3 grid gap-2">
                  {link.matchedEntries.map((entry) => (
                    <div
                      key={entry.entryId}
                      className="rounded-xl border border-border/70 bg-card px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium text-foreground">
                          {entry.label}
                        </p>
                        <StatusBadge
                          tone={entry.comparisonReady ? "success" : "warning"}
                        >
                          {entry.comparisonLabel}
                        </StatusBadge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {titleize(entry.entryType)}
                        {entry.attachedRunTitle
                          ? ` · ${entry.attachedRunTitle}`
                          : " · Run unavailable"}
                        {entry.runCreatedAt
                          ? ` · Run ${formatWorkspaceRecordTime(entry.runCreatedAt, calendar)}`
                          : ""}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </article>
  );
}
