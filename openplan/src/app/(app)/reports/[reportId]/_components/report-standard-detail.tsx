import { GAP_LEAVES_OUT } from "@/lib/projects/funding";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { comparableFundingDisclosure } from "@/lib/grants/award-handoff";
import { inWords } from "@/lib/text/words";
import { EngagementReviewFiles } from "@/components/engagement/engagement-review-files";
import type { ComponentProps } from "react";
import Link from "next/link";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import { PilotWorkflowHandoff } from "@/components/operations/pilot-workflow-handoff";
import { ReportDetailControls, type ReportSafetyIngestOption } from "@/components/reports/report-detail-controls";
import { DraftGroundingLine, ReportNarrativeDraftPanel } from "@/components/reports/report-narrative-draft-panel";
import { stripFactCitationTokens } from "@/lib/grants/narrative-grounding";
import { ReportReadOnlyDetails } from "@/components/reports/report-read-only-details";
import { ReportSavedEvidence } from "@/components/reports/report-saved-evidence";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  buildGrantDecisionModelingSupport,
  describeProjectGrantModelingReadiness,
} from "@/lib/grants/modeling-evidence";
import type { ReportFundingSnapshot } from "@/lib/reports/catalog";
import type { AgreementCorridorSelection, ReportAgreementEvidence } from "@/lib/reports/dual-demand-agreement";
import type { AerialOrthoCatalog } from "@/lib/aerial/ortho-map-layers";
import type { ReportAerialOrthoSelection } from "@/lib/reports/aerial-ortho-evidence";
import {
  formatReportStatusLabel,
  formatReportTypeLabel,
  reportStatusTone,
  type ReportComparisonSnapshotAggregate,
  type ReportComparisonSnapshotDigest,
  type ReportEvidenceChainDigest,
  type ReportFundingDigest,
} from "@/lib/reports/catalog";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { PAGE_TAB_QUERY_KEY, resolvePageTab, type PageTabDefinition } from "@/lib/ui/page-tabs";
import { formatCurrency } from "./_helpers";
import { ReportCompositionAudit } from "./report-composition-audit";
import { ReportNavigationPreview } from "./report-navigation-preview";
import { ReportPacketReview } from "./report-packet-review";
import { ReportProvenanceAudit } from "./report-provenance-audit";
import type {
  EngagementCampaignLinkRow,
  ReportArtifact,
  ReportProjectRow,
  ReportRow,
} from "./_types";

type ReportPacketReviewProps = ComponentProps<typeof ReportPacketReview>;
type ReportCompositionAuditProps = Omit<ComponentProps<typeof ReportCompositionAudit>, "calendar">;
type ReportProvenanceAuditProps = ComponentProps<typeof ReportProvenanceAudit>;
type ReportNavigationPreviewProps = Omit<ComponentProps<typeof ReportNavigationPreview>, "calendar">;
type StandardReportProvenanceProps = Omit<
  ReportProvenanceAuditProps,
  "driftActionByKey" | "comparisonDigest" | "calendar"
>;

/** The three tabs of a report record: the packet, what backs it, what it was. */
export type ReportDetailTabKey = "packet" | "evidence" | "history";

/**
 * Anchors on this page's header, which sits ABOVE the tab strip and is on
 * screen whichever tab is open.
 *
 * They belong to no tab, and saying so is load-bearing rather than tidy. The
 * Packet tab used to declare `report-controls` (and swept `detail-title`,
 * `detail-summary` and `detail-status` in with a `detail-` prefix), so
 * arriving at `?tab=history#report-controls` — a link this product mints in
 * `getReportNavigationHref` — did a `location.replace` onto the Packet tab and
 * threw away the tab the reader had asked for, to reach a control that was
 * already in front of them.
 */
const REPORT_HEADER_ANCHORS = [
  "report-controls",
  "detail-title",
  "detail-summary",
  "detail-status",
] as const;

type ReportStandardDetailProps = {
  calendar: WorkspaceCalendar | null;
  canWrite?: boolean;
  permissionsUnavailable?: boolean;
  guidedComparison?: ComponentProps<typeof ReportDetailControls>["guidedComparison"];
  /**
   * The page's query string. The active tab is read out of it here rather than
   * passed separately, so there is exactly one place that decides which tab a
   * URL means and the strip's links cannot disagree with the panels.
   */
  searchParams?: Record<string, string | string[] | undefined>;
  /**
   * Reads that failed, per tab, in the planner's words. Supplied by the page,
   * which is the only place that knows which lane fed which panel — a failure
   * behind a closed tab is named above the tab strip so it is not mistaken for
   * a tab nobody opened.
   */
  unreadableByTab?: Partial<Record<ReportDetailTabKey, readonly string[]>>;
  report: ReportRow;
  project: ReportProjectRow | null;
  workspace: { name: string | null } | null;
  savedRunCount: number;
  /** Succeeded worker model runs the attach control may cite (engine + status shown). */
  citeableModelRuns?: Array<{ id: string; title: string; engineKey: string; status: string }>;
  /** Model runs this report currently cites, in citation order. */
  citedModelRunIds?: string[];
  /** Saved labels only, never additional picker choices. */
  citedModelRunDetails?: ComponentProps<typeof ReportSavedEvidence>["citedModelRunDetails"];
  citationLinksUnreadable?: boolean;
  /** The sections that may name a campaign could not be read. */
  campaignLinkUnreadable?: boolean;
  agreementEvidence?: ReportAgreementEvidence[];
  agreementCorridorSelections?: AgreementCorridorSelection[];
  aerialOrthoCatalog?: AerialOrthoCatalog;
  aerialOrthoSelections?: ReportAerialOrthoSelection[];
  safetyIngestOptions?: ReportSafetyIngestOption[];
  safetyIngestSelections?: Array<{ ingestId: string }>;
  initialSafetyIngestId?: string | null;
  latestArtifact: ReportArtifact | null;
  fundingSnapshot: ReportFundingSnapshot | null;
  sourceReviewSummary: ComponentProps<typeof ReportDetailControls>["driftSummary"];
  evidenceSummaryDigest: ReportEvidenceChainDigest | null;
  fundingSummaryDigest: ReportFundingDigest | null;
  engagementCampaign: EngagementCampaignLinkRow | null;
  /** The campaign this report was saved with, whether or not its record loaded. */
  engagementCampaignId?: string | null;
  engagementPublicHref: string | null;
  currentReportPacketFreshness: ReportPacketReviewProps["packetFreshness"];
  generationReadiness: ReportPacketReviewProps["generationReadiness"];
  currentReportComparisonAggregate: ReportComparisonSnapshotAggregate | null;
  currentReportComparisonDigest: ReportComparisonSnapshotDigest | null;
  /** AI narrative assist for the whitelisted section(s); null hides the panel
   * (RTP/campaign targets, or no whitelisted section enabled). */
  narrativeDraftPanelProps?: (ComponentProps<typeof ReportNarrativeDraftPanel> & { draftsUnavailable?: boolean }) | null;
  compositionAuditProps: ReportCompositionAuditProps;
  provenanceAuditProps: StandardReportProvenanceProps;
  navigationPreviewProps: ReportNavigationPreviewProps;
};

export function ReportStandardDetail({
  calendar,
  canWrite = false,
  permissionsUnavailable = false,
  guidedComparison,
  searchParams,
  unreadableByTab,
  report,
  project,
  workspace,
  savedRunCount,
  citeableModelRuns = [],
  citedModelRunIds = [],
  citedModelRunDetails = [],
  citationLinksUnreadable = false,
  campaignLinkUnreadable = false,
  agreementEvidence = [],
  agreementCorridorSelections = [],
  aerialOrthoCatalog,
  aerialOrthoSelections = [],
  safetyIngestOptions = [],
  safetyIngestSelections = [],
  initialSafetyIngestId = null,
  latestArtifact,
  fundingSnapshot,
  sourceReviewSummary,
  evidenceSummaryDigest,
  fundingSummaryDigest,
  engagementCampaign,
  engagementCampaignId = engagementCampaign?.id ?? null,
  engagementPublicHref,
  currentReportPacketFreshness,
  generationReadiness,
  currentReportComparisonAggregate,
  currentReportComparisonDigest,
  narrativeDraftPanelProps = null,
  compositionAuditProps,
  provenanceAuditProps,
  navigationPreviewProps,
}: ReportStandardDetailProps) {
  const isCampaignTarget = Boolean(report.engagement_campaign_id);
  const currentReportGrantModelingEvidence =
    project && currentReportComparisonAggregate && currentReportComparisonDigest
      ? {
          projectId: project.id,
          comparisonBackedCount: 1,
          leadComparisonReport: {
            id: report.id,
            title: report.title,
            href: `/reports/${report.id}#packet-release-review`,
            packetFreshness: currentReportPacketFreshness,
            comparisonAggregate: currentReportComparisonAggregate,
            comparisonDigest: currentReportComparisonDigest,
          },
        }
      : null;
  const currentReportGrantModelingReadiness =
    describeProjectGrantModelingReadiness(currentReportGrantModelingEvidence);
  const currentReportGrantModelingSupport = buildGrantDecisionModelingSupport(
    currentReportGrantModelingEvidence,
    project?.name ?? null
  );
  const firstScenarioSetLink = provenanceAuditProps.scenarioSetLinks[0];
  const driftActionByKey: ReportProvenanceAuditProps["driftActionByKey"] = {
    engagement: engagementCampaign
      ? {
          href: `/engagement/${engagementCampaign.id}`,
          label: "Review engagement source",
        }
      : engagementPublicHref
        ? { href: engagementPublicHref, label: "Review public engagement" }
        : null,
    "scenario-basis": firstScenarioSetLink
      ? {
          href: `/scenarios/${firstScenarioSetLink.scenarioSetId}`,
          label: "Review scenario set",
        }
      : null,
    "project-records": project
      ? { href: `/projects/${project.id}`, label: "Review project records" }
      : null,
    "stage-gates": project
      ? {
          href: `/projects/${project.id}#project-governance`,
          label: "Review project settings",
        }
      : null,
  };

  const tabs: PageTabDefinition<ReportDetailTabKey>[] = [
    {
      key: "packet",
      label: "Packet",
      anchors: ["packet-release-review", "report-narrative-draft-panel"],
      // One grounding line per drafted section, so the id carries the section
      // key and the claim is a prefix.
      anchorPrefixes: ["narrative-grounding-line-"],
      unreadable: unreadableByTab?.packet ?? [],
    },
    {
      key: "evidence",
      label: "Evidence",
      anchorPrefixes: ["artifact-"],
      unreadable: unreadableByTab?.evidence ?? [],
    },
    {
      key: "history",
      label: "History",
      anchors: ["drift-since-generation", "evidence-chain-summary"],
      unreadable: unreadableByTab?.history ?? [],
    },
  ];
  const activeTab = resolvePageTab(tabs, searchParams?.[PAGE_TAB_QUERY_KEY], "packet");

  return (
    <section className="module-page space-y-6">
      {engagementCampaign ? <EngagementReviewFiles campaignId={engagementCampaign.id} reportId={report.id} readOnly={!canWrite} /> : null}
      <CartographicSurfaceWide />
      <RecordHubHeader
        parentHref="/reports"
        parentLabel="Reports"
        title={report.title}
        status={
          <>
            <StatusBadge tone={reportStatusTone(report.status)}>
              {formatReportStatusLabel(report.status)}
            </StatusBadge>
            <span className="module-record-chip">
              <span>Type</span>
              <strong>{isCampaignTarget ? "Engagement report" : formatReportTypeLabel(report.report_type)}</strong>
            </span>
            {isCampaignTarget && engagementCampaign ? (
              <Link
                href={`/engagement/${engagementCampaign.id}`}
                className="module-record-chip transition hover:text-primary"
              >
                <span>Campaign</span>
                <strong>{engagementCampaign.title}</strong>
              </Link>
            ) : null}
          </>
        }
        description={
          report.summary ||
          (canWrite ? "No summary yet. Say what this report is for, and OpenPlan can generate it as a web page you can send."
            : "No summary has been saved.")
        }
      />

      {/* Above the tab strip on purpose: generating the packet, and the
          drift it reports, apply to the whole report whichever tab is open. */}
      <div id="report-controls">
        {report.project_id && report.report_type === "project_status" && (safetyIngestOptions.length > 0 || safetyIngestSelections.length > 0) ? (
          <Link className="inline-block underline print:hidden" href={`/reports/${report.id}?safetyComparison=1`}>Open Safety evidence and applicability comparison</Link>
        ) : null}
        {citationLinksUnreadable ? <p role="alert">Saved run citations could not be read. Reload this report before changing its evidence selections. Existing downloads remain available.</p> : null}
        {canWrite && !citationLinksUnreadable ? <ReportDetailControls
          calendar={calendar}
          report={{
            id: report.id,
            title: report.title,
            summary: report.summary,
            status: report.status,
            hasGeneratedArtifact: Boolean(report.latest_artifact_kind),
          }}
          driftSummary={sourceReviewSummary}
          evidenceSummary={evidenceSummaryDigest}
          fundingSummary={fundingSummaryDigest}
          modelRunOptions={citeableModelRuns}
          citedModelRunIds={citedModelRunIds}
          guidedComparison={guidedComparison}
          agreementEvidence={agreementEvidence}
          agreementCorridorSelections={agreementCorridorSelections}
          aerialOrthoCatalog={aerialOrthoCatalog}
          aerialOrthoSelections={aerialOrthoSelections}
          safetyIngestOptions={safetyIngestOptions}
          safetyIngestSelections={safetyIngestSelections}
          initialSafetyIngestId={initialSafetyIngestId}
        /> : <>
          {canWrite ? <article className="module-section-surface" aria-label="Saved report details">
            <h2 className="module-section-title">Report details</h2>
            <dl><dt>Title</dt><dd>{report.title}</dd><dt>Summary</dt><dd>{report.summary || "No summary recorded."}</dd><dt>Status</dt><dd>{formatReportStatusLabel(report.status)}</dd></dl>
          </article> : <ReportReadOnlyDetails report={report} permissionsUnavailable={permissionsUnavailable} />}
          <ReportSavedEvidence calendar={calendar}
            modelRunOptions={citeableModelRuns} citedModelRunIds={citedModelRunIds}
            citedModelRunDetails={citedModelRunDetails} citationLinksUnreadable={citationLinksUnreadable}
            agreementEvidence={agreementEvidence} agreementCorridorSelections={agreementCorridorSelections}
            guidedComparison={guidedComparison}
            aerialOrthoCatalog={aerialOrthoCatalog} aerialOrthoSelections={aerialOrthoSelections}
            safetyIngestOptions={safetyIngestOptions} safetyIngestSelections={safetyIngestSelections}
            evidenceSummary={evidenceSummaryDigest} fundingSummary={fundingSummaryDigest}
          />
        </>}
      </div>

      <PageTabNav
        tabs={tabs}
        activeKey={activeTab}
        basePath={`/reports/${report.id}`}
        searchParams={searchParams}
        ariaLabel="Report sections"
        pageAnchors={REPORT_HEADER_ANCHORS}
      />

      <PageTabPanel tabKey="packet" active={activeTab === "packet"}>
      <div className="module-summary-grid cols-4">
        <div className="module-summary-card">
          <p className="module-summary-label">
            {isCampaignTarget ? "Engagement campaign" : "Project"}
          </p>
          <p className="module-summary-value whitespace-normal text-base leading-snug [overflow-wrap:anywhere]">
            {isCampaignTarget
              ? engagementCampaign?.title ?? "Unknown campaign"
              : project?.name ?? "Unknown"}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Workspace</p>
          <p className="module-summary-value whitespace-normal text-base leading-snug [overflow-wrap:anywhere]">
            {workspace?.name ?? "Unknown"}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Linked runs</p>
          <p className="module-summary-value text-xl tabular-nums">
            {citationLinksUnreadable ? "Unavailable" : savedRunCount}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Generated</p>
          <p className="module-summary-value text-base">
            {latestArtifact?.generated_at ?? report.generated_at
              ? formatWorkspaceRecordTime(
                  latestArtifact?.generated_at ?? report.generated_at, calendar
                )
              : "Not yet"}
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Funding</p>
          <p className="module-summary-value text-base">
            {fundingSnapshot?.label ?? "Not captured"}
          </p>
          <p className="module-summary-detail">
            {fundingSnapshot
              ? fundingSnapshot.comparableFunding ? comparableFundingDisclosure(fundingSnapshot.comparableFunding) : (fundingSnapshot.unfundedAfterLikelyAmount ?? 0) > 0
                ? `${fundingSnapshot.gapAtMost ? "At most " : ""}${formatCurrency(fundingSnapshot.unfundedAfterLikelyAmount)} still uncovered after likely dollars, ${GAP_LEAVES_OUT}.`
                : fundingSnapshot.hasTargetNeed && fundingSnapshot.unfundedAfterLikelyAmount === null
                  ? "Funding gap unknown."
                  : (fundingSnapshot.uninvoicedAwardAmount ?? 0) > 0
                    ? `${formatCurrency(fundingSnapshot.uninvoicedAwardAmount)} still uninvoiced.`
                    : fundingSnapshot.reimbursementLabel
              : "A generated report includes the funding information available at the time."}
          </p>
        </div>
      </div>

      <div className="module-inline-list mt-4">
        <span className="module-inline-item">
          Created {formatWorkspaceRecordTime(report.created_at, calendar)}
        </span>
        <span className="module-inline-item">
          Updated {formatWorkspaceRecordTime(report.updated_at, calendar)}
        </span>
        {report.latest_artifact_kind ? (
          <span className="module-inline-item">
            {report.latest_artifact_kind.toUpperCase()}
          </span>
        ) : null}
        {project?.updated_at ? (
          <span className="module-inline-item">
            Project snapshot {formatWorkspaceRecordTime(project.updated_at, calendar)}
          </span>
        ) : null}
      </div>

      <PilotWorkflowHandoff
        currentStep="packet"
        hasAnalysis={!citationLinksUnreadable && savedRunCount > 0}
        canGenerateReport={canWrite}
        projectId={report.project_id}
        reportId={report.id}
        engagementCampaignId={engagementCampaignId}
        unavailableSteps={[
          ...(report.project_id && !project ? ["context" as const] : []),
          ...(citationLinksUnreadable ? ["analysis" as const] : []),
          ...((engagementCampaignId ? !engagementCampaign : campaignLinkUnreadable) ? ["engagement" as const] : []),
        ]}
        publicEngagementHref={engagementPublicHref}
        title={canWrite ? "Report preparation" : "Report sources"}
        description="Review the project, analysis and public comments before sharing the report."
      />

      <ReportPacketReview
        canWrite={canWrite}
        report={report}
        projectId={project?.id ?? null}
        packetFreshness={currentReportPacketFreshness}
        generationReadiness={generationReadiness}
        grantModelingReadiness={currentReportGrantModelingReadiness}
        grantModelingSupport={currentReportGrantModelingSupport}
        grantModelingEvidence={currentReportGrantModelingEvidence}
        comparisonDigest={currentReportComparisonDigest}
      />

      {narrativeDraftPanelProps?.draftsUnavailable ? (
        <article id="report-narrative-draft-panel" className="module-section-surface" role="alert">
          <h2 className="module-section-title">Section narrative drafts</h2>
          <p>Saved drafts could not be verified. Reload this report before reviewing or editing drafts.</p>
        </article>
      ) : narrativeDraftPanelProps ? canWrite
        ? <ReportNarrativeDraftPanel calendar={calendar} {...narrativeDraftPanelProps} />
        : <article id="report-narrative-draft-panel" className="module-section-surface">
            <h2 className="module-section-title">Section narrative drafts</h2>
            <p>Only accepted drafts appear in the generated report.</p>
            {narrativeDraftPanelProps.sections.map((section) => {
              const draft = narrativeDraftPanelProps.initialDrafts[section.sectionKey];
              return <div key={section.sectionKey} className="mt-4 space-y-2">
                <h3>{section.title}</h3>
                {draft ? <>
                  <p>Saved draft status: {inWords(draft.status)}.</p>
                  {draft.model ? <p>Draft model: {draft.model}</p> : null}
                  <DraftGroundingLine draft={draft} anchorId={`narrative-grounding-line-${section.sectionKey}`} />
                  <p className="whitespace-pre-wrap">{stripFactCitationTokens(draft.accepted_markdown ?? draft.draft_markdown)}</p>
                </> : <p>No saved draft.</p>}
              </div>;
            })}
          </article>
        : null}

      <ReportNavigationPreview calendar={calendar} {...navigationPreviewProps} />
      </PageTabPanel>

      <PageTabPanel tabKey="evidence" active={activeTab === "evidence"}>
      <ReportCompositionAudit
        calendar={calendar}
        {...compositionAuditProps}
        savedRunCount={savedRunCount}
        canWrite={canWrite}
        citationLinksUnreadable={citationLinksUnreadable}
      />
      </PageTabPanel>

      <PageTabPanel tabKey="history" active={activeTab === "history"}>
      <ReportProvenanceAudit
        calendar={calendar}
        {...provenanceAuditProps}
        savedRunCount={savedRunCount}
        citationLinksUnreadable={citationLinksUnreadable}
        driftActionByKey={driftActionByKey}
        comparisonDigest={currentReportComparisonDigest}
      />
      </PageTabPanel>
    </section>
  );
}
