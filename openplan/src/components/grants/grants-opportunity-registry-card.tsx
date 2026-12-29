import Link from "next/link";
import { formatMoney } from "@/lib/money/format";
import { ArrowRight } from "lucide-react";
import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";
import { FundingOpportunityDetailsEditor } from "@/components/grants/funding-opportunity-details-editor";
import { FundingOpportunityDeadlineEditor } from "@/components/grants/funding-opportunity-deadline-editor";
import {
  FundingOpportunityNarrativeDraftPanel,
  type FundingOpportunityNarrativeDraftRow,
} from "@/components/grants/funding-opportunity-narrative-draft-panel";
import { FundingOpportunityApplicationWorkspace } from "@/components/grants/funding-opportunity-application-workspace";
import { catalogKeyTrackedAs } from "@/lib/grants/application-templates";
import { grantProgramTrackedAs } from "@/lib/grants/program-catalog";
import { FundingOpportunityProjectLink } from "@/components/grants/funding-opportunity-project-link";
import { StatusBadge } from "@/components/ui/status-badge";
import type { ProjectBcaScreeningSummary } from "@/lib/grants/bca-evidence";
import type { ProjectEngagementEvidence } from "@/lib/grants/engagement-evidence";
import {
  fundingOpportunityBadges,
} from "@/lib/programs/catalog";
import {
  buildGrantDecisionModelingSupport,
  describeProjectGrantModelingReadiness,
  type ProjectGrantModelingEvidence,
  type ProjectGrantDualDemandAgreementEvidence,
} from "@/lib/grants/modeling-evidence";
import { AGREEMENT_METHOD_SENSITIVITY_STATEMENT } from "@/lib/models/verified-dual-demand-agreement";
import { formatDeadline, fundingOpening } from "@/lib/grants/deadline-edit";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  buildGrantEvidenceReadinessCues,
  summarizeGrantEvidenceReadiness,
} from "@/lib/grants/evidence-readiness";
import {
  type FundingOpportunityRow,
  PURSUIT_KIND_LABELS,
  buildRecordAwardHref,
  isOpportunityClosingSoon,
  opportunityDecisionTiming,
  resolveOpportunityPursuitKind,
} from "@/lib/grants/page-helpers";
import { fundingClosing, isApplicationOutstanding } from "@/lib/operations/funding-decision-status";
import { isDeadlinePast, formatWorkDeadlineDate } from "@/lib/work/deadlines";

type NormalizedOpportunity = FundingOpportunityRow & {
  program: { id: string; title: string; funding_classification: string | null } | null;
  project: { id: string; name: string } | null;
};

function formatEvidenceCueStatusLabel(tone: "neutral" | "info" | "success" | "warning" | "danger") {
  switch (tone) {
    case "success":
      return "Documented";
    case "info":
      return "Mentioned";
    case "warning":
    case "danger":
      return "Needs review";
    default:
      return "Boundary";
  }
}

export function GrantsOpportunityRegistryCard({
  opportunity,
  activeFocusedOpportunityId,
  projectGrantModelingEvidence,
  modelingReadUnavailable = false,
  projectGrantDualDemandAgreementEvidence = null,
  latestBcaScreening = null,
  engagementEvidence = null,
  latestNarrativeDraft = null,
  draftUnavailable = false,
  projectLinkOptions = null,
  calendar,
  viewerId = null,
}: {
  opportunity: NormalizedOpportunity;
  activeFocusedOpportunityId: string | null;
  projectGrantModelingEvidence: ProjectGrantModelingEvidence | null;
  modelingReadUnavailable?: boolean;
  projectGrantDualDemandAgreementEvidence?: ProjectGrantDualDemandAgreementEvidence | null;
  latestBcaScreening?: ProjectBcaScreeningSummary | null;
  engagementEvidence?: ProjectEngagementEvidence | null;
  latestNarrativeDraft?: FundingOpportunityNarrativeDraftRow | null;
  draftUnavailable?: boolean;
  /** Workspace projects for the link control; null means the caller may not write grants, and hides every control that would. */
  projectLinkOptions?: Array<{ id: string; name: string }> | null;
  /** The workspace's calendar. Dates and times are shown and edited on its clock. */
  calendar?: WorkspaceCalendar | null;
  /** The signed-in person, so unsaved application text can be kept for them alone. */
  viewerId?: string | null;
}) {
  const timeZone = calendar?.timeZone;
  const projectHref = opportunity.project
    ? `/projects/${opportunity.project.id}#project-funding-opportunities`
    : null;
  const programHref = opportunity.program
    ? `/programs/${opportunity.program.id}#program-funding-opportunities`
    : null;
  const now = new Date();
  const closesSoon = isOpportunityClosingSoon(opportunity, now, calendar);
  const overdue = isApplicationOutstanding({
    decisionState: opportunity.decision_state, opportunityStatus: opportunity.opportunity_status,
    awardRecorded: opportunity.awardRecorded, has_source_backed_issuance: opportunity.has_source_backed_issuance,
  }) && isDeadlinePast(fundingClosing(opportunity.closes_at), now, calendar ?? null);
  const decisionTiming = opportunityDecisionTiming(opportunity);
  const pursuitKind = resolveOpportunityPursuitKind(opportunity);
  const formatRules = pursuitKind === "proposal" ? opportunity.submission_format_note : null;
  const modelingReadiness = describeProjectGrantModelingReadiness(projectGrantModelingEvidence, modelingReadUnavailable);
  const decisionModelingSupport = buildGrantDecisionModelingSupport(
    projectGrantModelingEvidence,
    opportunity.project?.name ?? null,
    modelingReadUnavailable
  );
  const evidenceReadinessCues = buildGrantEvidenceReadinessCues(
    opportunity,
    projectGrantModelingEvidence,
    latestBcaScreening,
    engagementEvidence,
    modelingReadUnavailable
  );
  const evidenceReadinessSummary = summarizeGrantEvidenceReadiness(evidenceReadinessCues);
  const trackedCatalogKey =
    pursuitKind === "grant"
      ? catalogKeyTrackedAs({ title: opportunity.title, agencyName: opportunity.agency_name })
      : null;
  const canWrite = projectLinkOptions !== null;
  const isFocused =
    activeFocusedOpportunityId === opportunity.id && opportunity.opportunity_status !== "awarded";

  return (
    <div
      id={`funding-opportunity-${opportunity.id}`}
      className={`module-record-row scroll-mt-24 ${
        isFocused
          ? "ring-2 ring-sky-400/80 ring-offset-2 ring-offset-background shadow-[0_0_0_1px_rgba(56,189,248,0.15)]"
          : ""
      }`}
    >
      <div className="module-record-main">
        <div className="module-record-kicker">
          <StatusBadge tone={pursuitKind === "proposal" ? "info" : "neutral"}>
            {PURSUIT_KIND_LABELS[pursuitKind]}
          </StatusBadge>
          {fundingOpportunityBadges(overdue ? { ...opportunity, opportunity_status: "closed" } : opportunity).map((badge) => (
            <StatusBadge key={badge.label} tone={badge.tone}>{badge.label}</StatusBadge>
          ))}
          {isFocused ? <StatusBadge tone="info">Selected</StatusBadge> : null}
          {overdue ? <StatusBadge tone="danger">Application overdue</StatusBadge> : null}
          {closesSoon ? <StatusBadge tone="warning">Closing soon</StatusBadge> : null}
          {decisionTiming === "soon" ? <StatusBadge tone="warning">Decision due soon</StatusBadge> : null}
          {decisionTiming === "overdue" ? <StatusBadge tone="danger">Decision overdue</StatusBadge> : null}
          {projectGrantModelingEvidence ? <StatusBadge tone="info">Modeling-backed</StatusBadge> : null}
          {opportunity.program ? <StatusBadge tone="info">{opportunity.program.title}</StatusBadge> : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h3 className="module-record-title">{opportunity.title}</h3>
            <p className="module-record-stamp">Updated {formatWorkDeadlineDate(opportunity.updated_at, timeZone) ?? "Not set"}</p>
          </div>
          {/* Beside the title: one program can be tracked for several projects. */}
          <p className="text-sm font-semibold text-foreground">Project {opportunity.project?.name ?? "Not linked"}</p>
          <p className="module-record-summary">
            {opportunity.summary || "No summary yet."}
          </p>
        </div>

        <div className="module-record-meta">
          {pursuitKind === "proposal" && opportunity.solicitation_number ? (
            <span className="module-record-chip">Solicitation {opportunity.solicitation_number}</span>
          ) : null}
          {pursuitKind === "proposal" && opportunity.questions_due_at ? (
            <span className="module-record-chip">Questions due {formatDeadline(opportunity.questions_due_at, "questions", timeZone)}</span>
          ) : null}
          <span className="module-record-chip">Agency {opportunity.agency_name ?? "Not set"}</span>
          <span className="module-record-chip">Lead contact {opportunity.owner_label ?? "Not set"}</span>
          <span className="module-record-chip">Application frequency {opportunity.cadence_label ?? "Not set"}</span>
          <span className="module-record-chip">Likely {formatMoney(opportunity.expected_award_amount, { precision: "auto", absent: "Not set" })}</span>
          <span className="module-record-chip">Opens {formatDeadline(fundingOpening(opportunity), "opens", timeZone)}</span>
          <span className="module-record-chip">Closes {formatDeadline(opportunity.closes_at, "closes", timeZone)}</span>
          <span className="module-record-chip">{opportunity.awardRecorded ? "Decision date" : "Decision due"} {formatDeadline(opportunity.decision_due_at, "decision", timeZone)}</span>
          {projectGrantModelingEvidence ? (
            <>
              <span className="module-record-chip">
                Modeling {projectGrantModelingEvidence.leadComparisonReport.comparisonDigest.headline}
              </span>
              {modelingReadiness ? (
                <span className="module-record-chip">{modelingReadiness.label}</span>
              ) : null}
            </>
          ) : null}
        </div>

        {projectLinkOptions ? (
          <FundingOpportunityProjectLink
            opportunityId={opportunity.id}
            workspaceId={opportunity.workspace_id}
            currentProject={opportunity.project}
            projectOptions={projectLinkOptions}
          />
        ) : null}

        {/*
          LABELED ROWS, NOT THREE MORE BOXES. These sat as boxed tiles inside the
          opportunity card inside the registry section, five frames deep; the
          card-nesting audit measured 16 boxes past the three-frame limit on this
          page. A row with a label carries the same three notes.
        */}
        {/* Only the notes someone wrote. Three "No … recorded yet" rows on
            every card said nothing a planner could act on; the decision form
            below is where the notes are written. */}
        {formatRules || opportunity.fit_notes || opportunity.readiness_notes || opportunity.decision_rationale ? (
          <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm md:grid-cols-[10rem_minmax(0,1fr)]">
            {formatRules ? (
              <>
                <dt className="font-semibold text-foreground">Format rules</dt>
                <dd className="whitespace-pre-wrap break-words text-muted-foreground">{formatRules}</dd>
              </>
            ) : null}
            {opportunity.fit_notes ? (
              <>
                <dt className="font-semibold text-foreground">Fit notes</dt>
                <dd className="text-muted-foreground">{opportunity.fit_notes}</dd>
              </>
            ) : null}
            {opportunity.readiness_notes ? (
              <>
                <dt className="font-semibold text-foreground">Readiness notes</dt>
                <dd className="text-muted-foreground">{opportunity.readiness_notes}</dd>
              </>
            ) : null}
            {opportunity.decision_rationale ? (
              <>
                <dt className="font-semibold text-foreground">Decision rationale</dt>
                <dd className="text-muted-foreground">{opportunity.decision_rationale}</dd>
              </>
            ) : null}
          </dl>
        ) : null}

        {modelingReadUnavailable ? (
          <p role="status" className="mt-3 text-sm text-muted-foreground">{modelingReadiness?.detail}</p>
        ) : null}
        {projectGrantModelingEvidence ? (
          <div className="mt-4 border-t border-border/60 pt-4 text-sm">
            <p className="font-semibold text-foreground">Project modeling evidence</p>
            <p className="mt-1 text-muted-foreground">
              {modelingReadiness?.detail ??
                `Saved comparison context from ${projectGrantModelingEvidence.leadComparisonReport.title} can support readiness and prioritization language for this opportunity. ${projectGrantModelingEvidence.leadComparisonReport.comparisonDigest.detail}`}{" "}
              Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {modelingReadiness ? (
                <StatusBadge tone={modelingReadiness.tone}>{modelingReadiness.label}</StatusBadge>
              ) : null}
              <StatusBadge tone={projectGrantModelingEvidence.leadComparisonReport.packetFreshness.tone}>
                {projectGrantModelingEvidence.leadComparisonReport.packetFreshness.label}
              </StatusBadge>
              <StatusBadge tone="neutral">
                {projectGrantModelingEvidence.leadComparisonReport.comparisonAggregate.readyComparisonSnapshotCount} ready comparison
                {projectGrantModelingEvidence.leadComparisonReport.comparisonAggregate.readyComparisonSnapshotCount === 1 ? "" : "s"}
              </StatusBadge>
              <StatusBadge tone="neutral">
                {projectGrantModelingEvidence.leadComparisonReport.comparisonAggregate.indicatorDeltaCount} indicator delta
                {projectGrantModelingEvidence.leadComparisonReport.comparisonAggregate.indicatorDeltaCount === 1 ? "" : "s"}
              </StatusBadge>
              {projectGrantModelingEvidence.comparisonBackedCount > 1 ? (
                <StatusBadge tone="neutral">
                  {projectGrantModelingEvidence.comparisonBackedCount} packets with comparisons
                </StatusBadge>
              ) : null}
            </div>
          </div>
        ) : null}

        {projectGrantDualDemandAgreementEvidence ? (
          <div className="mt-4 border-t border-border/60 pt-4 text-sm">
            <p className="font-semibold text-foreground">Two-model comparison</p>
            <p className="mt-1 text-muted-foreground">
              {projectGrantDualDemandAgreementEvidence.leadReport.title} carries {projectGrantDualDemandAgreementEvidence.leadReport.agreements.length} verified comparison{projectGrantDualDemandAgreementEvidence.leadReport.agreements.length === 1 ? "" : "s"}. {AGREEMENT_METHOD_SENSITIVITY_STATEMENT}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <StatusBadge tone={projectGrantDualDemandAgreementEvidence.leadReport.packetFreshness.tone}>
                {projectGrantDualDemandAgreementEvidence.leadReport.packetFreshness.label}
              </StatusBadge>
              <StatusBadge tone="neutral">
                {projectGrantDualDemandAgreementEvidence.leadReport.agreements.reduce((total, agreement) => total + agreement.namedCorridors.length, 0)} selected corridor{projectGrantDualDemandAgreementEvidence.leadReport.agreements.reduce((total, agreement) => total + agreement.namedCorridors.length, 0) === 1 ? "" : "s"}
              </StatusBadge>
            </div>
          </div>
        ) : null}

        {/* The checks fold behind their own summary, which keeps the count
            and "Final review required" in view (October 10, 2026). */}
        <details className="mt-4 border-t border-border/60 pt-4 text-sm" open={isFocused || undefined}>
          <summary className="flex cursor-pointer flex-wrap items-start justify-between gap-3">
            <span>
              <span className="block font-semibold text-foreground">Application readiness checks</span>
              <span className="mt-1 block text-muted-foreground">{evidenceReadinessSummary}</span>
            </span>
            <StatusBadge
              tone={evidenceReadinessCues.some((cue) => cue.tone === "warning" || cue.tone === "danger") ? "warning" : "success"}
            >
              Final review required
            </StatusBadge>
          </summary>
          <div className="mt-3 grid gap-x-6 md:grid-cols-2">
            {evidenceReadinessCues.map((cue) => (
              <div key={cue.key} className="border-t border-border/40 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-foreground">{cue.label}</p>
                  <StatusBadge tone={cue.tone}>{formatEvidenceCueStatusLabel(cue.tone)}</StatusBadge>
                </div>
                <p className="mt-1 text-muted-foreground">{cue.detail}</p>
                <p className="mt-2 text-compact font-semibold text-foreground/70">
                  Next: <span className="normal-case tracking-normal text-muted-foreground">{cue.nextAction}</span>
                </p>
              </div>
            ))}
          </div>
        </details>

        {activeFocusedOpportunityId === opportunity.id ? (
          draftUnavailable ? (
            <p className="module-note mt-4 text-sm" role="status">
              The saved narrative could not be checked. Reload this opportunity before starting another draft.
            </p>
          ) : (
            <FundingOpportunityNarrativeDraftPanel
              opportunityId={opportunity.id}
              initialDraft={latestNarrativeDraft}
              canGenerate={canWrite}
              calendar={calendar ?? null}
            />
          )
        ) : null}

        {(projectLinkOptions || opportunity.awardRecorded) && pursuitKind === "grant" && opportunity.project ? <Link className="text-sm font-semibold underline" href={`/grants/award-conditions?opportunityId=${opportunity.id}`}>Award conditions</Link> : null}
        {opportunity.has_source_backed_issuance ? <p className="text-sm">An award notice is on file. It does not change the status or decision above.</p> : null}
        <FundingOpportunityApplicationWorkspace
          opportunityId={opportunity.id}
          pursuitKind={pursuitKind}
          linkedProjectId={opportunity.project?.id ?? null}
          // A proposal has no template picker and its set-up refuses a catalog key (review 76).
          trackedCatalogKey={trackedCatalogKey}
          viewerId={viewerId}
          canWrite={canWrite}
          calendar={calendar ?? null}
        />

        {projectHref || programHref || projectGrantModelingEvidence || projectGrantDualDemandAgreementEvidence ? (
          <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
            {projectGrantModelingEvidence ? (
              <Link
                href={projectGrantModelingEvidence.leadComparisonReport.href}
                className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
              >
                Open supporting packet
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
            {!projectGrantModelingEvidence && projectGrantDualDemandAgreementEvidence ? (
              <Link
                href={projectGrantDualDemandAgreementEvidence.leadReport.href}
                className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
              >
                Open agreement report
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
            {projectHref ? (
              <Link
                href={projectHref}
                className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
              >
                Open project funding
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
            {canWrite && opportunity.project ? (
              <Link
                href={`/maps?projectId=${opportunity.project.id}&opportunityId=${opportunity.id}&new=1`}
                className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
              >
                Make maps for this application
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
            {opportunity.project ? (
              <Link
                href={`/grants/bca/${opportunity.project.id}`}
                className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
              >
                Benefit-cost analysis
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
            {programHref ? (
              <Link
                href={programHref}
                className="inline-flex items-center gap-2 text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
              >
                Open program funding
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
          </div>
        ) : null}

        {projectLinkOptions ? (
          <FundingOpportunityDetailsEditor
            opportunityId={opportunity.id}
            workspaceId={opportunity.workspace_id}
            details={{
              status: opportunity.opportunity_status,
              title: opportunity.title,
              agencyName: opportunity.agency_name,
              ownerLabel: opportunity.owner_label,
              cadenceLabel: opportunity.cadence_label,
              summary: opportunity.summary,
              solicitationNumber: opportunity.solicitation_number ?? null,
              submissionFormatNote: opportunity.submission_format_note ?? null,
              questionsDueAt: opportunity.questions_due_at ?? null,
            }}
            isProposal={pursuitKind === "proposal"}
            calendar={calendar ?? null}
            fromCatalog={trackedCatalogKey !== null}
            catalogProgramName={grantProgramTrackedAs(opportunity.title)?.name ?? null}
          />
        ) : null}

        {canWrite ? (
        <FundingOpportunityDeadlineEditor
          opportunityId={opportunity.id}
          workspaceId={opportunity.workspace_id}
          opensAt={fundingOpening(opportunity)}
          closesAt={opportunity.closes_at}
          decisionDueAt={opportunity.decision_due_at}
          decisionState={opportunity.decision_state}
          calendar={calendar ?? null}
        />
        ) : null}

        {canWrite ? (
        <details className="mt-4" open={isFocused || undefined}>
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Record a decision and notes</summary>
          <div className="mt-3">
          <FundingOpportunityDecisionControls
            opportunityId={opportunity.id}
            initialDecisionState={opportunity.decision_state}
            initialExpectedAwardAmount={opportunity.expected_award_amount}
            initialFitNotes={opportunity.fit_notes}
            initialReadinessNotes={opportunity.readiness_notes}
            initialDecisionRationale={opportunity.decision_rationale}
            modelingSupport={decisionModelingSupport}
            awardHref={
              opportunity.awardRecorded
                ? null
                : buildRecordAwardHref(opportunity.id, opportunity.project?.id ?? null)
            }
          />
          </div>
        </details>
        ) : null}
      </div>
    </div>
  );
}
