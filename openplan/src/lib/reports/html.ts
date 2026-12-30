import { matchDescription } from "@/lib/projects/match-coverage";
import { planAwardAmounts } from "@/lib/grants/award-currency";
import { comparableFundingText, COMPARISON_BASIS_NOT_ESTABLISHED, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import type { AttemptInstrument } from "@/lib/models/attempt-instrument-read";
import { formatProjectEstimateForReading } from "@/lib/projects/estimated-cost";
import type { GuidedComparisonSelectionV1 } from "@/lib/reports/guided-comparison";
import { guidedComparisonReportMarkup } from "@/lib/reports/guided-comparison-html";
import { buildSourceTransparency, runNarrativeSource } from "@/lib/analysis/source-transparency";
import { getManagedRunModeDefinition } from "@/lib/models/run-modes";
import {
  AGREEMENT_METHOD_SENSITIVITY_STATEMENT,
  AGREEMENT_NO_AVERAGE_STATEMENT,
  type DualDemandAgreementSnapshotV1,
} from "@/lib/models/verified-dual-demand-agreement";
import { describeMissingArtifacts, evaluateReportArtifactGate } from "@/lib/stage-gates/report-artifacts";
import { type ProjectStageGateSnapshot } from "@/lib/stage-gates/summary";
import { listStageGateTemplates } from "@/lib/stage-gates/template-loader";
import { stageGateTemplateRegistry } from "@/lib/stage-gates/template-registry";
import {
  CAMPAIGN_HEARD_SECTION_KEY,
  CAMPAIGN_HEARD_SECTION_TITLE,
  CAMPAIGN_NOT_APPLICABLE_SECTION_KEYS,
  CAMPAIGN_OVERVIEW_SECTION_TITLE,
  campaignHeardSectionIndex,
  campaignReportAddsHeardSection,
  formatReportTypeLabel,
  titleize,
} from "@/lib/reports/catalog";
import { formatEvidenceTimestamp } from "@/lib/grants/evidence-timestamp";
import { enteredDayOrTime, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import { calendarDateInTimeZone } from "@/lib/work/deadlines";

/**
 * Every date and time a report prints, in the agency's time zone with the zone
 * named: "Nov 14, 2026, 09:33 PST". A stored date prints as the date alone
 * and is never moved into a zone. With no zone it prints UTC, "Nov 14, 2026,
 * 17:33 UTC". The cover used to print "11/14/2026, 5:33:55 PM" in the server's
 * zone with no zone named (KI-2026-11-14-304), and then every time in UTC,
 * which put an evening meeting on the next day. The SS4A packet's appendices
 * print through the same formatter.
 */
let reportTimeZone: string | null = null;
const formatDateTime = (value: string | null | undefined) => formatEvidenceTimestamp(value, reportTimeZone);

/**
 * Build one report with its times in the agency's zone. A build is one
 * synchronous call, so the zone cannot leak into another report's build.
 */
function inReportTimeZone<Result>(timeZone: string | null | undefined, build: () => Result): Result {
  const previous = reportTimeZone;
  reportTimeZone = timeZone ?? null;
  try {
    return build();
  } finally {
    reportTimeZone = previous;
  }
}
import {
  extractEngagementHandoffProvenance,
  type ReportEngagementSummary,
} from "@/lib/reports/engagement";
import { DEMOGRAPHIC_DIMENSIONS } from "@/lib/engagement/demographics";
import { JOINT_READING_LABELS } from "@/lib/engagement/joint-representativeness";
import { TRACT_AVERAGE_LABELS } from "@/lib/engagement/representativeness";
import type { ReportTraceDecision, ReportTraceResponse, ReportTraceSource } from "@/lib/reports/engagement-trace";
import {
  buildEvidenceChainSummary,
  type EvidenceChainSummary,
} from "@/lib/reports/evidence-chain";
import { GAP_LEAVES_OUT, fundingGapText, type ProjectFundingSnapshot } from "@/lib/projects/funding";
import {
  buildPacketSafetyEvidence,
  PROJECT_SAFETY_SECTION_KEY,
} from "@/lib/reports/safety-evidence-section";
import {
  buildPacketGeographyFigure,
  formatLatitude,
  formatLongitude,
  PROJECT_GEOGRAPHY_SECTION_KEY,
  PROJECT_GEOGRAPHY_SECTION_TITLE,
  type PacketGeographyFigure,
  type PacketGeographyInput,
} from "@/lib/reports/geography-figure";
import { SAFETY_KSI_COVERAGE_UNAVAILABLE, safetyEvidenceSeriousInjury, type SafetyCrashEvidence } from "@/lib/safety/crash-evidence";
import type { SafetyKsiConcentration, SafetyKsiEquityTract } from "@/lib/safety/client-types";
import type { SafetyRoadContextFeature } from "@/lib/safety/road-context";
import { describeHighInjuryNetworkTie } from "@/lib/safety/high-injury-network";
import { describeMissingRoadName, roadDisplayName } from "@/lib/safety/road-context";
import { renderSafetyStreetContextSvg, SAFETY_STREET_CONTEXT_MOVED_MARK_NOTE, SAFETY_STREET_CONTEXT_PROJECTION_NOTE } from "@/lib/safety/street-context-svg";
import {
  SAFETY_ACTION_PLAN_SECTION_TITLE,
  type SafetyActionPlanSectionDraft,
} from "@/lib/reports/safety-action-plan";
import type { SafetyPlanSupport } from "@/lib/reports/safety-plan-support";
import type { EvidenceAppendix } from "@/lib/grants/evidence-appendices";
import { formatSavedDate } from "@/lib/grants/bca-evidence";
import { corridorGeojsonSchema } from "@/lib/models/run-launch";
import { type ReportScenarioSetLink } from "@/lib/reports/scenario-provenance";
import { modelingClaimStatusLabel, type ModelingClaimStatus } from "@/lib/models/evidence-backbone";
import { countyRunStageLabelFor } from "@/lib/models/county-onramp";
import {
  buildReportModelingEvidenceExportProof,
  formatModelingValidationStatusLabel,
  type ReportModelingEvidence,
} from "@/lib/reports/modeling-evidence";
// Type-only import: keeps the narrative-drafts <-> html module edge one-way at
// runtime (narrative-drafts imports compactModelRunKpiLine from here).
import type { AcceptedSectionNarrative } from "@/lib/reports/narrative-drafts";
import { formatMoney } from "@/lib/money/format";
import { accessibilityLeftOutNote } from "@/lib/analysis/census-score-inputs";
import { scoreValueForPresentation, scoreWithheldReason, type HeadlineScoreKey } from "@/lib/analysis/score-presentation";
import { presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import { normalizeMapViewState, summarizeMapViewState } from "@/lib/analysis/map-view-state";
import { resolveSiteOrigin } from "@/lib/public-page-metadata";
import type { FrozenReportAerialOrthoSnapshotV1 } from "@/lib/reports/aerial-ortho-evidence";
import { buildEvidenceDescriptor, type EvidenceDescriptorV1 } from "@/lib/evidence/evidence-descriptor";
import type { JurisdictionReadinessPayload, ProjectJurisdictionReadinessPayload, ProjectJurisdictionReadinessExportPayload, LegacyProjectJurisdictionReadinessExportPayload } from "@/lib/jurisdiction-readiness/payload";
import type { ReportProjectJurisdictionSchemaPendingPayload } from "./project-jurisdiction";
import { esc } from "@/lib/export/html-escape";

/**
 * The disclosure label rendered over every included AI narrative block.
 * Verbatim, always — an AI-assisted block is never presented as unassisted
 * prose, and the label only ever appears on operator-ACCEPTED drafts.
 */
export const AI_NARRATIVE_ACCEPTED_LABEL = "Drafted with AI assistance, reviewed and accepted";

/**
 * The disclosure rendered when the fact list recomputed at generation time no
 * longer matches the one the accepted draft was grounded against. Disclosed,
 * never silently dropped, never silently regenerated.
 */
export const AI_NARRATIVE_STALE_NOTICE =
  "Underlying data changed since acceptance. The workspace facts this narrative was grounded against no longer match the current records. Re-review or regenerate the draft before relying on this block.";

type ProjectRecord = {
  id: string;
  name: string;
  summary: string | null;
  status: string;
  plan_type: string;
  delivery_phase: string;
  created_at: string;
  updated_at: string;
  estimated_cost_amount?: number | string | null;
  estimated_cost_currency?: string | null;
  estimated_cost_basis_year?: number | null;
  estimated_cost_source_document_id?: string | null;
  estimated_cost_source_title?: string | null;
};

type RunRecord = {
  id: string;
  title: string;
  query_text: string;
  summary_text: string | null;
  ai_interpretation: string | null;
  metrics: Record<string, unknown> | null;
  created_at: string;
};

/** A worker model run cited by the report (report_runs.model_run_id). */
export type ReportCitedModelRun = {
  id: string;
  run_title: string;
  engine_key: string;
  status: string;
  result_summary_json: Record<string, unknown> | null;
  /**
   * The run's recorded claim tier (`modeling_claim_decisions`), resolved by
   * `withCitedModelRunClaimTiers` in src/lib/reports/run-citations.ts.
   *
   * OPTIONAL ONLY FOR CALLERS THAT PREDATE THE LOOKUP. A packet whose cited runs
   * carry no tier renders no tier claim at all — it does NOT say "not recorded",
   * because the packet builder never asked. `null` here is the different, real
   * fact: the lookup ran and no claim decision exists.
   */
  claimStatus?: ModelingClaimStatus | null;
  /** True when the claim-tier read FAILED — distinct from `claimStatus: null`. */
  claimReadFailed?: boolean;
  validationAssessment?: {
    outcome: "pass" | "fail" | "inconclusive";
    reasons: string[];
    partition: Record<string, unknown>;
    planningUse: string;
    rulesVersion: number;
    comparisonBasisSha256: string;
  } | null;
  validationAssessmentReadFailed?: boolean;
  validationStructuralDiagnosis?: {
    assessmentSha256: string;
    diagnosisSha256: string;
    findings: string[];
    unknownFacts: string[];
    artifactUrl: string | null;
  } | null;
  validationStructuralDiagnosisReadFailed?: boolean;
  comparableObservationCustody?: {
    outcome: "inconclusive";
    inputBundleSha256: string;
    matchAuditSha256: string;
    comparisonBasisSha256: string;
    assessmentSha256: string;
    diagnosisSha256: string;
  } | null;
  comparableObservationCustodyReadFailed?: boolean;
  attemptInstrumentCustody?: AttemptInstrument[];
  attemptInstrumentCustodyReadFailed?: boolean;
  structuralDemandCustody?: {
    outcome: "inconclusive";
    method: "aequilibrae" | "activitysim";
    inputAuditSha256: string;
    diagnosisSha256: string;
  } | null;
  structuralDemandCustodyReadFailed?: boolean;
  distributedWorkLoadingCustody?: {
    outcome: "inconclusive";
    method: "aequilibrae" | "activitysim";
    loadingInputSha256: string;
    preOutputAuditSha256: string;
    developmentComparisonSha256: string;
  } | null;
  distributedWorkLoadingCustodyReadFailed?: boolean;
};

/** A county validation run cited by the report (report_runs.county_run_id). */
export type ReportCitedCountyRun = {
  id: string;
  run_name: string | null;
  stage: string | null;
  validation_summary_json: Record<string, unknown> | null;
};

type ProjectItem = {
  id: string;
  title: string;
  detail?: string | null;
  status?: string | null;
  at?: string | null;
};

type ProjectRecordSnapshotEntry = {
  count: number;
  latestTitle: string | null;
  latestAt: string | null;
};

type ReportSectionRecord = {
  id: string;
  section_key: string;
  title: string;
  enabled: boolean;
  sort_order: number;
  config_json: Record<string, unknown> | null;
};

export type ReportGenerationData = {
  report: {
    id: string;
    title: string;
    summary: string | null;
    report_type: string;
    created_at: string;
  };
  workspace: {
    id: string;
    name: string;
  } | null;
  project: ProjectRecord;
  /** When this copy was generated. Absent means now. */
  generatedAt?: string;
  /** The agency's time zone (IANA). Times print in it; absent prints UTC. */
  timeZone?: string | null;
  runs: RunRecord[];
  sections: ReportSectionRecord[];
  deliverables: ProjectItem[];
  risks: ProjectItem[];
  issues: ProjectItem[];
  decisions: ProjectItem[];
  meetings: ProjectItem[];
  engagement: ReportEngagementSummary | null;
  scenarioSetLinks: ReportScenarioSetLink[];
  projectFundingSnapshot: ProjectFundingSnapshot | null;
  projectRecordsSnapshot: {
    deliverables: ProjectRecordSnapshotEntry;
    risks: ProjectRecordSnapshotEntry;
    issues: ProjectRecordSnapshotEntry;
    decisions: ProjectRecordSnapshotEntry;
    meetings: ProjectRecordSnapshotEntry;
  };
  stageGateSnapshot: ProjectStageGateSnapshot;
  modelingEvidence: ReportModelingEvidence[];
  evidenceDescriptors?: EvidenceDescriptorV1[];
  /** The exact sparse registry reading frozen into this packet. */
  jurisdictionReadiness?: JurisdictionReadinessPayload | ProjectJurisdictionReadinessPayload | ProjectJurisdictionReadinessExportPayload | LegacyProjectJurisdictionReadinessExportPayload | ReportProjectJurisdictionSchemaPendingPayload;
  /**
   * The crash evidence attached to this project, or null when the read FAILED.
   * Optional so existing callers keep working — but `undefined` and `null` mean
   * different things here and the section says so: nothing attached versus
   * could not be read.
   */
  safetyEvidence?: readonly SafetyCrashEvidence[] | null;
  /** Ranked project-linked KSI clusters, or null when the database read failed. */
  safetyKsiConcentrations?: readonly SafetyKsiConcentration[] | null;
  safetyRoadContext?: readonly SafetyRoadContextFeature[] | null;
  safetyKsiEquityTracts?: readonly SafetyKsiEquityTract[] | null;
  safetyKsiEquityDemographicSource?: { label: string; vintage: string };
  /**
   * The safety action plan draft, when a planner saved one into this report.
   * `stale_acquisition` means the plan was saved against a crash acquisition
   * the report no longer cites; it renders as that notice, never as the old plan.
   */
  safetyActionPlan?: SafetyActionPlanSectionDraft | { kind: "stale_acquisition" } | null;
  /**
   * The engagement summary, benefit-cost summary and network map printed in
   * the safety action plan section. Rendered only, never frozen into the
   * Safety snapshot. Absent on callers that do not read them.
   */
  safetyActionPlanSupport?: SafetyPlanSupport | null;
  /** Optional so pre-typed-evidence callers keep working; absent reads as none. */
  citedModelRuns?: ReportCitedModelRun[];
  guidedComparison?: GuidedComparisonSelectionV1 | null;
  dualDemandAgreementSnapshotsV1?: DualDemandAgreementSnapshotV1[];
  aerialOrthoPreview?: {
    snapshot: FrozenReportAerialOrthoSnapshotV1;
    imageSrc: string;
  } | null;
  citedCountyRuns?: ReportCitedCountyRun[];
  /**
   * The project's geometry, for the "Where this project is" figure.
   *
   * OPTIONAL, AND ABSENCE IS SILENCE. A caller that never read the geometry
   * gets no figure and no claim about it — the same rule the cited runs'
   * `claimStatus` follows. `studyArea: null` inside a supplied input is the
   * different, real fact: the read ran and this project has no area.
   */
  geography?: PacketGeographyInput;
  /**
   * Operator-ACCEPTED AI narrative blocks, resolved by the generate route
   * (status='accepted' rows only, staleness recomputed against the live fact
   * list). Absent reads as none — the packet stays fully deterministic.
   */
  acceptedNarratives?: AcceptedSectionNarrative[];
};

function reportEvidenceDescriptorMarkup(data: ReportGenerationData): string {
  const modelingDescriptors = data.modelingEvidence.map((item) => {
    const source = item.evidence?.sourceManifests[0] ?? null;
    return buildEvidenceDescriptor({
      identity: { kind: "report_modeling_evidence", countyRunId: item.countyRunId },
      source: {
        kind: source?.sourceKind ?? null,
        label: source?.sourceLabel ?? item.runName ?? "Modeling evidence",
        citation: source?.citationText ?? null,
      },
      asOfDate: source?.sourceVintage ?? item.updatedAt,
      retrievedAt: item.updatedAt,
      evidenceStatus: "modeled",
      claimTier: item.evidence?.claimDecision?.claimStatus ?? null,
      uncertainty: item.evidence?.claimDecision?.reasons ?? [],
      limits: item.evidence?.reportLanguage ? [item.evidence.reportLanguage] : [],
      revisionToken: item.updatedAt,
      checksumSha256: null,
      numericClaim: true,
    });
  });
  const descriptors = [...(data.evidenceDescriptors ?? []), ...modelingDescriptors];
  if (descriptors.length === 0) return "";
  return `<section aria-labelledby="evidence-descriptor-title">
    <h2 class="section-title" id="evidence-descriptor-title">Point-of-use evidence register</h2>
    <p>Each consequential claim keeps the same source, date, claim tier, uncertainty, revision, and support verdict used by the project handoff.</p>
    <ul>${descriptors.map((descriptor) => `<li>
      <strong>${esc(descriptor.source.label)}</strong> · ${esc(descriptor.evidenceStatus)} · ${esc(descriptor.claimTier ?? "claim tier not recorded")} · ${esc(descriptor.support.status)}
      <br /><span class="muted">Evidence ${esc(descriptor.stableEvidenceId)} · as of ${esc(descriptor.asOfDate ?? "not recorded")} · ${esc(descriptor.source.citation ?? "citation not recorded")}</span>
      ${descriptor.support.reason ? `<br /><span class="muted">${esc(descriptor.support.reason)}</span>` : ""}
    </li>`).join("")}</ul>
  </section>`;
}

/**
 * The slice of report data the engagement markup reads. Narrowed so the
 * campaign packet builder can reuse the exact same rendering as the project
 * packet's engagement section.
 */
type EngagementMarkupContext = Pick<ReportGenerationData, "engagement" | "sections">;

/**
 * A campaign-targeted report (reports.engagement_campaign_id) renders from
 * engagement records and cited typed runs only. There is no project row, so
 * sections that read one are left out (`campaignReportSections`).
 */
export type CampaignReportGenerationData = {
  report: {
    id: string;
    title: string;
    summary: string | null;
    report_type: string;
    created_at: string;
  };
  workspace: {
    id: string;
    name: string;
  } | null;
  /** When this copy was generated. Absent means now. */
  generatedAt?: string;
  /** The agency's time zone (IANA). Times print in it; absent prints UTC. */
  timeZone?: string | null;
  /** Always present: the campaign is the report's target, not an attachment. */
  engagement: ReportEngagementSummary;
  sections: ReportSectionRecord[];
  citedModelRuns?: ReportCitedModelRun[];
  citedCountyRuns?: ReportCitedCountyRun[];
};

/**
 * A link into OpenPlan that still works in a downloaded file or a PDF. Without
 * a known site address there is nothing a saved copy could open, so no link is
 * printed.
 */
function appLinkMarkup(path: `/${string}`, label: string): string {
  const origin = resolveSiteOrigin();
  return origin ? `<a href="${esc(new URL(path, origin).toString())}">${esc(label)}</a>` : "";
}

function appLinkParagraph(path: `/${string}`, label: string): string {
  const link = appLinkMarkup(path, label);
  return link ? `<p>${link}</p>` : "";
}

function formatCurrency(value: number | null | undefined): string {
  return formatMoney(value, { precision: "auto", absent: "Unassessed" });
}

function formatRecordDate(value: string | null | undefined, decision: boolean): string {
  return formatDateTime(value && decision ? enteredDayOrTime(value, reportTimeZone ?? UTC_TIME_ZONE) : value);
}

/**
 * `total` is the count on the project. The report carries only the first few
 * rows of a long list, and says so above it.
 */
function listMarkup(items: ProjectItem[], emptyMessage: string, total = items.length, order = "most recently updated first", decision = false): string {
  if (items.length === 0) {
    return `<p class="empty">${esc(emptyMessage)}</p>`;
  }

  return `${total > items.length ? `<p>Showing ${items.length} of ${total}, ${esc(order)}.</p>` : ""}<ul class="record-list">${items
    .map((item) => {
      const meta = [item.status ? titleize(item.status) : null, item.at ? formatRecordDate(item.at, decision) : null]
        .filter(Boolean)
        .join(" • ");

      return `<li>
        <strong>${esc(item.title)}</strong>
        ${item.detail ? `<p>${esc(item.detail)}</p>` : ""}
        ${meta ? `<span class="meta">${esc(meta)}</span>` : ""}
      </li>`;
    })
    .join("")}</ul>`;
}

/**
 * What a jurisdiction checksum was taken over. A reviewer needs the schema,
 * its scope and the registry version to check the saved record against the
 * hash printed beside this line.
 */
function jurisdictionPayloadLine(payload: Exclude<NonNullable<ReportGenerationData["jurisdictionReadiness"]>, JurisdictionReadinessPayload>): string {
  return [
    `Payload schema: ${payload.schema}.`,
    "scope" in payload ? `Scope: ${payload.scope.replace(/_/g, " ")}.` : "",
    "registryVersion" in payload ? `Registry version: ${payload.registryVersion}.` : "",
  ].filter(Boolean).map(esc).join(" ");
}

function jurisdictionReadinessMarkup(payload: ReportGenerationData["jurisdictionReadiness"], nested = false): string {
  if (!payload) return "";

  if (payload.schema === "openplan.report-project-jurisdiction-schema-pending.v1") {
    return `<div id="project-jurisdiction-context"><h3>Project jurisdiction</h3>
      <p>The project jurisdiction could not be read. The adopting authority, legal requirements and local support remain unknown.</p>
      <p>Study area: ${payload.studyAreaReadState === "ok" ? "read" : "could not be read"}. Project revision: ${esc(payload.projectRevision ? formatDateTime(payload.projectRevision) : "Unavailable")}.</p>
      <p>Jurisdiction record SHA-256: ${esc(payload.payloadSha256)}<br/>Registry SHA-256: ${esc(payload.registrySha256)}<br/>${jurisdictionPayloadLine(payload)}</p></div>`;
  }

  if ("entries" in payload) {
    return `<div id="project-jurisdiction-context"><h3>Project jurisdiction</h3>
      <p>${payload.context
        ? "The recorded jurisdiction does not establish adopting authority or legal requirements."
        : "No separate jurisdiction has been declared. Adopting authority and legal requirements remain unresolved."}
        OpenPlan support is assessed at state level only, not for a local agency or authority.
        ${payload.context?.recordedAt ? `Recorded ${esc(formatDateTime(payload.context.recordedAt))}.` : ""}
        ${"projectRevision" in payload && payload.projectRevision ? `Project revision: ${esc(formatDateTime(payload.projectRevision))}.` : ""}</p>
      ${payload.entries.length ? payload.entries.map(entry => `<div>
        ${entry.declaration ? `<p><strong>${esc(entry.declaration.label)}</strong> · ${esc(entry.declaration.kind)} · ${esc(entry.declaration.scope)} · ${esc(entry.declaration.countryCode ?? "Country unspecified")} · ${esc(entry.declaration.subdivisionCode ?? "Subdivision unspecified")}. ${esc(entry.assessmentScope)}. Source reference: ${esc(entry.declaration.reference ?? "Not recorded")}.</p>` : ""}
        ${jurisdictionReadinessMarkup(entry.assessment, true)}
        ${entry.administrativeGuidance ? `<p>Separate state guidance only. Identity unverified.</p>${jurisdictionReadinessMarkup(entry.administrativeGuidance, true)}` : ""}</div>`).join("") : "<p>Jurisdiction explicitly unresolved.</p>"}
      <p>Jurisdiction record SHA-256: ${esc(payload.payloadSha256)}<br/>Registry SHA-256: ${esc(payload.registrySha256)}<br/>${jurisdictionPayloadLine(payload)}</p>
      </div>`;
  }
  // Jobs with the same answer share one card. A place OpenPlan has not
  // assessed gave the same card once per job, five times over two pages.
  const grouped = new Map<string, { report: (typeof payload.reports)[number]; labels: string[] }>();
  for (const report of payload.reports) {
    const key = JSON.stringify([report.statusLabel, report.applicability, report.limitations, report.authorities, report.sources]);
    const group = grouped.get(key);
    if (group) group.labels.push(report.job.label);
    else grouped.set(key, { report, labels: [report.job.label] });
  }
  const reports = [...grouped.values()]
    .map(({ report, labels }) => `<p>${esc(labels.join(", "))}: ${esc(report.statusLabel)}.
      ${report.status === "unassessed" ? "" : esc([report.applicability, ...report.limitations].join(" "))}
      ${report.authorities.map(authority => `${esc(authority.label)} (${esc(authority.agency)}) ${esc(authority.url)}`).join(" · ")}
      ${report.sources.map(source => `<br/>${esc(source.path)} · sha256:${esc(source.sha256)}`).join("")}</p>`)
    .join("");
  return `<div><h3>OpenPlan support for ${esc(payload.jurisdiction.label)}</h3>
    ${reports}
    ${nested ? "" : `<p>Registry ${esc(payload.registryVersion ?? "unknown")} · sha256:${esc(payload.registrySha256)}<br/>Payload schema: ${esc(payload.schema)}.</p>`}
  </div>`;
}

/** Whether a record's date is later than the moment (or, for a stored date, the agency's day) the report was generated. */
function isAfterGeneration(at: string | null | undefined, generatedAt: string | undefined): boolean {
  if (!at) return false;
  const generated = generatedAt ? new Date(generatedAt) : new Date();
  if (/^\d{4}-\d{2}-\d{2}$/.test(at.trim())) {
    return at.trim() > calendarDateInTimeZone(generated, reportTimeZone ?? UTC_TIME_ZONE);
  }
  const time = new Date(at).getTime();
  return Number.isFinite(time) && time > generated.getTime();
}

function timelineMarkup(data: ReportGenerationData): string {
  const items = [
    ...data.deliverables.map((item) => ({ ...item, kind: "Deliverable" })),
    ...data.risks.map((item) => ({ ...item, kind: "Risk" })),
    ...data.issues.map((item) => ({ ...item, kind: "Issue" })),
    ...data.decisions.map((item) => ({ ...item, kind: "Decision" })),
    ...data.meetings.map((item) => ({ ...item, kind: "Meeting" })),
  ]
    // Activity is what has happened. A deliverable due next month or a meeting
    // not yet held is listed in its own section, not here.
    .filter((item) => (item.kind !== "Meeting" || item.at) && !isAfterGeneration(item.at, data.generatedAt))
    .sort((left, right) => {
      const leftTime = left.at ? new Date(left.at).getTime() : 0;
      const rightTime = right.at ? new Date(right.at).getTime() : 0;
      return rightTime - leftTime;
    })
    .slice(0, 12);

  if (items.length === 0) {
    return `<p class="empty">No activity recorded to date.</p>`;
  }

  return `<ol class="timeline">${items
    .map(
      (item) => `<li>
        <span class="meta">${esc(item.kind)} • ${esc(formatRecordDate(item.at, item.kind === "Decision"))}</span>
        <strong>${esc(item.title)}</strong>
        ${item.detail ? `<p>${esc(item.detail)}</p>` : ""}
      </li>`
    )
    .join("")}</ol>`;
}

/** Why a run shows no overall score, or nothing when it has one. */
function withheldScoreNote(metrics: Record<string, unknown>): string {
  if (scoreValueForPresentation(metrics, "overallScore") !== null) return "";
  return `<p class="meta">Overall score withheld. ${esc(scoreWithheldReason(metrics, "overallScore") ?? "This run did not record why.")}</p>`;
}

function runMarkup(run: RunRecord): string {
  const metrics = run.metrics ?? {};
  const gate = evaluateReportArtifactGate(run);
  const transparency = buildSourceTransparency(metrics, runNarrativeSource(metrics, run.ai_interpretation));
  const presentedOverall = scoreValueForPresentation(metrics, "overallScore");
  const score = presentedOverall === null ? "Withheld" : `${presentedOverall}/100`;
  const confidence = typeof metrics.confidence === "string" ? titleize(metrics.confidence) : "Unknown";
  const summary = presentRunSummary(run.summary_text, metrics);
  const summaryMarkup = summary.withheld
    ? `<div class="warning-box"><p>${esc(summary.text)}</p></div>`
    : `<p>${esc(summary.text)}</p>`;

  return `<article class="run-card">
    <div class="run-head">
      <div>
        <h3>${esc(run.title)}</h3>
        <p class="meta">Run created ${esc(formatDateTime(run.created_at))}</p>
      </div>
      <span class="pill ${gate.decision === "PASS" ? "pill-pass" : "pill-hold"}">${gate.decision}</span>
    </div>
    ${summaryMarkup}
    <div class="metrics-grid">
      <div><span class="metric-label">Overall score</span><strong>${esc(score)}</strong></div>
      <div><span class="metric-label">Recorded run confidence (not validation)</span><strong>${esc(confidence)}</strong></div>
    </div>
    ${withheldScoreNote(metrics)}
    <p class="meta">The source status below belongs to this linked analysis run. It does not describe the separately selected project collision acquisition in the Reported collisions section.</p>
    <div class="transparency-grid">
      ${transparency
        .map(
          (item) => `<div class="transparency-item">
            <strong>${esc(item.label)}</strong>
            <span class="meta">${esc(item.status)}</span>
            <p>${esc(item.detail)}</p>
          </div>`
        )
        .join("")}
    </div>
    ${
      gate.missingArtifacts.length > 0
        ? `<div class="warning-box"><strong>On hold.</strong><p>Missing from this run: ${esc(describeMissingArtifacts(gate.missingArtifacts))}.</p></div>`
        : ""
    }
    <p><strong>Question asked:</strong> ${esc(run.query_text)}</p>
  </article>`;
}

/** The map settings saved with each run. The scores belong to "Key metrics". */
function runMapContextMarkup(runs: readonly RunRecord[]): string {
  const cards = runs.flatMap((run) => {
    const rows = summarizeMapViewState(normalizeMapViewState(run.metrics?.mapViewState));
    return rows.length === 0 ? [] : [`<article class="metric-card">
      <h3>${esc(run.title)}</h3>
      <p class="meta">Run created ${esc(formatDateTime(run.created_at))}</p>
      <dl class="facts">${rows.map((row) => `<div><dt>${esc(row.label)}</dt><dd>${esc(row.value)}</dd></div>`).join("")}</dl>
    </article>`];
  });
  return cards.length > 0
    ? `<p>Map settings saved with these runs.</p><div class="metrics-stack">${cards.join("")}</div>`
    : `<p class="empty">No map view is saved with the runs in this report.</p>`;
}

const MODEL_RUN_SCORECARD_KPI_LABELS: Array<{ key: HeadlineScoreKey; label: string }> = [
  { key: "overallScore", label: "Overall score" },
  { key: "accessibilityScore", label: "Accessibility" },
  { key: "safetyScore", label: "Safety" },
  { key: "equityScore", label: "Equity" },
];

/** Compact KPI line from model_runs.result_summary_json: the managed scorecard
 * keys when present, otherwise the first few finite numeric entries. Exported
 * so the narrative-draft fact builder states the same KPIs the packet renders. */
export function compactModelRunKpiLine(resultSummary: Record<string, unknown> | null): string | null {
  if (!resultSummary) {
    return null;
  }

  const scorecardEntries = MODEL_RUN_SCORECARD_KPI_LABELS.map(({ key, label }) => {
    if (typeof resultSummary[key] !== "number") return null;
    const value = scoreValueForPresentation(resultSummary, key);
    return `${label} ${value === null ? "Withheld" : `${value}/100`}`;
  }).filter((entry): entry is string => Boolean(entry));

  if (scorecardEntries.length > 0) {
    return scorecardEntries.join(" • ");
  }
  // A scorecard with no score has no KPI line. Its tract counts are not results.
  if (resultSummary.scorePresentation) return null;

  const numericEntries: string[] = [];
  for (const [key, value] of Object.entries(resultSummary)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      numericEntries.push(`${titleize(key)} ${Math.round(value * 100) / 100}`);
    }
    if (numericEntries.length >= 4) break;
  }

  return numericEntries.length > 0 ? numericEntries.join(" • ") : null;
}

/**
 * The claim-tier sentence for a cited model run, or null when this packet's
 * builder did not resolve one. Three states, three different facts:
 * read-failed, resolved-and-absent, resolved-to-a-tier. A fourth — "never
 * looked" — renders nothing rather than asserting absence.
 */
function citedModelRunClaimTierLine(run: ReportCitedModelRun): string | null {
  if (run.claimReadFailed) {
    return "Claim tier could not be read: a lookup failure, not evidence that no claim decision exists for this run.";
  }
  if (run.claimStatus === undefined && run.claimReadFailed === undefined) {
    return null;
  }
  return run.claimStatus
    ? `Claim tier: ${modelingClaimStatusLabel(run.claimStatus)}`
    : modelingClaimStatusLabel(null);
}

/** Preserve the exact method and attempt instead of choosing a newest parent-run result. */
function attemptInstrumentMarkup(run: ReportCitedModelRun): string {
  if (run.attemptInstrumentCustodyReadFailed) return '<p class="meta">Attempt-specific validation evidence could not be read. This is not evidence that no assessment exists.</p>';
  if (run.attemptInstrumentCustody === undefined) return '';
  if (run.attemptInstrumentCustody.length === 0) return '<p class="meta">No attempt-specific validation evidence is attached to this run.</p>';
  return '<p class="meta">Retained method-specific evidence follows. Every assessment remains inconclusive; custody does not establish model accuracy or select an accepted attempt.</p>' + run.attemptInstrumentCustody.map(record => {
    const artifacts = (["model_output", "input_bundle", "match_audit", "comparison_basis", "assessment", "diagnosis"] as const)
      .map(role => `${role}: artifact ${record[`${role}_artifact_id`]}, SHA-256 ${record[`${role}_sha256`]}.`).join(" ");
    return `<p class="meta" style="overflow-wrap:anywhere">${esc(`${record.demand_method}: ${record.scientific_outcome}. Custody ${record.id}; workspace ${record.workspace_id}; run ${record.model_run_id}; stage ${record.stage_id}; attempt ${record.attempt_id}; recorded ${record.created_at}. ${artifacts}`)}</p>`;
  }).join('');
}

function citedModelRunMarkup(run: ReportCitedModelRun): string {
  const runMode = getManagedRunModeDefinition(run.engine_key);
  const kpiLine = compactModelRunKpiLine(run.result_summary_json);
  const leftOut = accessibilityLeftOutNote(run.result_summary_json);
  // Engine and status are already on this card; the claim tier is the third
  // thing a reader needs before trusting the figures, and the packet is the
  // artifact an agency hands a funder. The public plan page has disclosed all
  // three beside every citation since the RTP lane settled it.
  const claimTierLine = citedModelRunClaimTierLine(run);
  const assessment = run.validationAssessment;
  const assessmentLine = run.validationAssessmentReadFailed
    ? "Scientific validation assessment could not be read; do not treat that lookup failure as an absent assessment."
    : assessment
      ? `Observed-count assessment: ${assessment.outcome} (rules v${assessment.rulesVersion}; planning use ${assessment.planningUse}; partition ${JSON.stringify(assessment.partition)}; comparison-basis SHA-256 ${assessment.comparisonBasisSha256}).${assessment.reasons.length > 0 ? ` ${assessment.reasons.slice(0, 3).join(" ")}` : ""}`
      : "No rules-v4 observed-count comparability assessment is attached; older point-count diagnostics do not establish same-basis validation.";
  const diagnosis = run.validationStructuralDiagnosis;
  const diagnosisLine = run.validationStructuralDiagnosisReadFailed
    ? "Structural diagnosis could not be read; do not treat that lookup failure as evidence that no diagnosis exists."
    : diagnosis
      ? `Why this is inconclusive: ${diagnosis.findings.length > 0 ? diagnosis.findings.slice(0, 3).join(" ") : "No structural finding sentence was recorded."} Diagnosis SHA-256 ${diagnosis.diagnosisSha256}.${diagnosis.unknownFacts.length > 0 ? ` Unknown basis facts: ${diagnosis.unknownFacts.join(", ")}.` : ""}`
      : "No structural diagnosis is attached to this assessment.";
  const comparable = run.comparableObservationCustody;
  const comparableLine = run.comparableObservationCustodyReadFailed
    ? "Comparable-observation custody could not be read; the run is scientifically unchecked for that instrument."
    : comparable
      ? `Rules-v5 comparable-observation assessment: ${comparable.outcome}. Repaired observation and full-geometry match coverage is not improved model accuracy; modeled quantity is synthetic expanded daily traffic, not AADT. Input ${comparable.inputBundleSha256}; match audit ${comparable.matchAuditSha256}; basis ${comparable.comparisonBasisSha256}; assessment ${comparable.assessmentSha256}; diagnosis ${comparable.diagnosisSha256}.`
      : "No rules-v5 comparable-observation custody is attached to this run.";
  const structuralDemand = run.structuralDemandCustody;
  const structuralDemandLine = run.structuralDemandCustodyReadFailed
    ? "Structural demand custody could not be read; the run is scientifically unchecked for that diagnosis."
    : structuralDemand
      ? `Structural demand and loading diagnosis: ${structuralDemand.outcome}, ${structuralDemand.method}. This records structural coverage and limitations, not improved accuracy. Input audit ${structuralDemand.inputAuditSha256}; diagnosis ${structuralDemand.diagnosisSha256}.`
      : "No structural demand and loading diagnosis custody is attached to this run.";
  const distributedWorkLoading = run.distributedWorkLoadingCustody;
  const distributedWorkLoadingLine = run.distributedWorkLoadingCustodyReadFailed
    ? "Distributed work-loading custody could not be read; the run is scientifically unchecked for that development checkpoint."
    : distributedWorkLoading
      ? `Distributed work-loading checkpoint: ${distributedWorkLoading.outcome}, ${distributedWorkLoading.method}. This is development evidence only; non-work loading is unchanged and no default is promoted. Input ${distributedWorkLoading.loadingInputSha256}; pre-output audit ${distributedWorkLoading.preOutputAuditSha256}; comparison ${distributedWorkLoading.developmentComparisonSha256}.`
      : "No distributed work-loading development custody is attached to this run.";

  return `<article class="run-card">
    <div class="run-head">
      <div>
        <h3>${esc(run.run_title)}</h3>
        <p class="meta">Worker model run • ${esc(runMode.engineLabel)}</p>
      </div>
      <span class="pill ${run.status === "succeeded" ? "pill-pass" : "pill-hold"}">${esc(titleize(run.status))}</span>
    </div>
    ${kpiLine ? `<p>${esc(kpiLine)}</p>` : `<p class="empty">No KPI summary is recorded for this run.</p>`}
    ${leftOut ? `<p class="meta">${esc(leftOut)}</p>` : ""}
    ${claimTierLine ? `<p class="meta">${esc(claimTierLine)}</p>` : ""}
    <p class="meta">${esc(assessmentLine)}</p>
    <p class="meta">${esc(diagnosisLine)}</p>
    <p class="meta">${esc(comparableLine)}</p>
    ${attemptInstrumentMarkup(run)}
    <p class="meta">${esc(structuralDemandLine)}</p>
    <p class="meta">${esc(distributedWorkLoadingLine)}</p>
    <p class="meta">${esc(runMode.caveatSummary)}</p>
  </article>`;
}

/**
 * A county run's stage, in the app's own words. No stage is a pass: the old
 * count gate that once set `validated-screening` is a diagnostic, and what a
 * run may claim is its claim tier.
 */
function countyRunStageText(stage: string | null | undefined): string {
  return countyRunStageLabelFor(stage) ?? titleize(stage || "unknown");
}

function citedCountyRunMarkup(run: ReportCitedCountyRun): string {
  const validation =
    run.validation_summary_json && typeof run.validation_summary_json === "object"
      ? run.validation_summary_json
      : null;
  const validationParts = [
    typeof validation?.passed === "number" ? `${validation.passed} pass` : null,
    typeof validation?.warned === "number" ? `${validation.warned} warning` : null,
    typeof validation?.failed === "number" ? `${validation.failed} fail` : null,
  ].filter((part): part is string => Boolean(part));

  return `<article class="run-card">
    <div class="run-head">
      <div>
        <h3>${esc(run.run_name?.trim() || "County run")}</h3>
        <p class="meta">County validation run</p>
      </div>
      <span class="pill pill-hold">${esc(countyRunStageText(run.stage))}</span>
    </div>
    ${
      validationParts.length > 0
        ? `<p>Validation posture: ${esc(validationParts.join(" • "))}</p>`
        : `<p class="empty">No validation summary is recorded for this run.</p>`
    }
  </article>`;
}

function engagementSynthesisMarkup(data: EngagementMarkupContext): string {
  const synthesis = data.engagement?.synthesis;
  if (!synthesis) {
    return "";
  }

  const method =
    synthesis.source === "ai"
      ? "AI-assisted synthesis"
      : "Keyword-based synthesis (computed while AI was offline)";
  const sentiment =
    synthesis.overallSentiment === "mixed"
      ? "mixed"
      : `predominantly ${synthesis.overallSentiment}`;

  // The export gate already ran in buildReportEngagementSynthesis: prose is
  // present only when every sentence is grounded and the faithfulness belt
  // ran. A withheld narrative is stated, never silently dropped.
  const narrativeMarkup = synthesis.narrative
    ? synthesis.narrative
        .split(/\n{2,}/)
        .map((paragraph) => `<p>${esc(paragraph.trim())}</p>`)
        .join("")
    : synthesis.narrativeWithheld
      ? `<p class="meta">The synthesis narrative is withheld from this artifact because not every sentence passed citation-grounding and faithfulness checks; review the flagged sentences on the campaign page before quoting it.</p>`
      : "";

  const themesMarkup =
    synthesis.themes.length > 0
      ? `<ul class="record-list">${synthesis.themes
          .map(
            (theme) => `<li>
          <strong>${esc(theme.label)}</strong>
          <span class="meta">${theme.itemCount} comment${theme.itemCount === 1 ? "" : "s"} • ${esc(theme.sentiment)}</span>
        </li>`
          )
          .join("")}</ul>`
      : "";

  return `<div style="margin-top: 18px;">
    <h3>Community input synthesis (screening)</h3>
    <p>${esc(method)} of ${synthesis.analyzedItemCount} approved comment${synthesis.analyzedItemCount === 1 ? "" : "s"} • ${esc(sentiment)} sentiment.</p>
    ${narrativeMarkup}
    ${themesMarkup}
    <p class="meta">${esc(synthesis.caveat)}</p>
  </div>`;
}

function engagementHotspotsMarkup(data: EngagementMarkupContext): string {
  const hotspots = data.engagement?.hotspots;
  if (!hotspots || hotspots.clusterCount === 0) {
    return "";
  }

  // Every flagged area prints, then others up to four in all. The saved order is
  // by raw score, which groups too small to test can lead.
  const flagged = hotspots.clusters.filter((cluster) => cluster.significant);
  const areas = [...flagged, ...hotspots.clusters.filter((cluster) => !cluster.significant).slice(0, Math.max(0, 4 - flagged.length))];
  const sentiment = hotspots.sentimentAvailable && hotspots.globalNegativeSharePct !== null
    ? ` AI estimated that ${hotspots.globalNegativeSharePct}% of mapped comments were negative. These estimates can be wrong. A higher share is flagged only when enough comments are available and the difference passes a test adjusted for the number of areas compared.`
    : "";
  return `<div class="comment-areas">
    <h3>Areas with nearby comments</h3>
    <p>Each group marks nearby pins on the map. The comments suggest places to investigate and do not represent the whole community.${esc(sentiment)}</p>
    ${areas.length < hotspots.clusterCount ? `<p>Showing ${areas.length} of ${hotspots.clusterCount} groups.</p>` : ""}
    <ul class="record-list">${areas.map(cluster => {
      const [lng, lat] = cluster.centroid ?? [NaN, NaN];
      const place = Math.abs(lat) <= 90 && Math.abs(lng) <= 180
        ? `Approximate center: ${formatLatitude(lat)}, ${formatLongitude(lng)}` : "Location unavailable";
      const share = sentiment && cluster.clusterNegativeSharePct !== null
        ? ` · ${cluster.clusterNegativeSharePct}% negative${cluster.significant ? " (higher than the campaign overall)" : ""}` : "";
      return `<li>${esc(place)} · ${plural(cluster.nItems, "comment", "comments")}${esc(share)}</li>`;
    }).join("")}</ul>
  </div>`;
}

function engagementRepresentativenessMarkup(data: EngagementMarkupContext): string {
  const representativeness = data.engagement?.representativeness;
  if (!representativeness || representativeness.respondentCount === 0) {
    return "";
  }

  const rows = representativeness.metrics.filter((metric) => metric.baselinePct !== null);
  const under = representativeness.underRepresented.length;
  const over = representativeness.metrics.filter((metric) => metric.status === "over").length;
  const informative = representativeness.metrics.filter((metric) => metric.status !== "insufficient").length;
  const heading =
    informative === 0
      ? "Not enough spatial spread to screen representativeness (screening)"
      : under > 0
        ? `${under} group${under === 1 ? "" : "s"} under-represented (screening)`
        : over > 0
          ? `${over} group${over === 1 ? "" : "s"} over-represented (screening)`
          : "Respondents broadly mirror the area (screening)";

  return `<div style="margin-top: 18px;">
    <h3>Representativeness (screening)</h3>
    <p>${esc(heading)} • ${representativeness.respondentCount} of ${representativeness.locatedRespondentCount} located respondents across ${representativeness.tractCount} tract${representativeness.tractCount === 1 ? "" : "s"}.</p>
    <ul class="record-list">${rows
      .map((metric) => {
        const ratio = metric.representationRatio !== null ? ` • ${metric.representationRatio.toFixed(2)}×` : "";
        const respondent = metric.respondentPct !== null ? `${metric.respondentPct}%` : "—";
        return `<li>
          <strong>${esc(metric.label)}</strong>
          <span class="meta">respondents ${respondent} vs ${TRACT_AVERAGE_LABELS[metric.key]} ${metric.baselinePct}%${esc(ratio)} • ${esc(metric.status)}</span>
        </li>`;
      })
      .join("")}</ul>
    <p class="meta">${esc(representativeness.caveat)}</p>
  </div>`;
}

/**
 * E5a — the k-anonymized self-reported respondent demographics, as they travel
 * into a report artifact.
 *
 * WHY THE NOTE AND THE COUNTS ARE ONE TEMPLATE. A suppressed aggregate that
 * arrives somewhere without its suppression note reads as a complete census of
 * respondents, and a reader who quotes "8 renters" into a funding narrative has
 * then published a number the data does not support. There is deliberately no
 * branch here that emits a band count without also emitting
 * `suppressionNote` and `caveat` — the note travels with the number or the
 * number does not travel.
 *
 * Silence is the honest output when `selfReported` is null: the builder returns
 * null both for a caller that never loaded the aggregate and for a campaign
 * that collected nothing, and a report may not assert "no demographics were
 * collected" on either. What IS said about a failed read is said by the joint
 * block below, which knows the difference.
 */
function engagementSelfReportedDemographicsMarkup(data: EngagementMarkupContext): string {
  const selfReported = data.engagement?.selfReported;
  if (!selfReported) {
    return "";
  }

  const dimensions = DEMOGRAPHIC_DIMENSIONS.map((dimension) => {
    const bands = selfReported.dimensions[dimension.key];
    if (bands.length === 0) {
      return "";
    }
    return `<li>
      <strong>${esc(dimension.label)}</strong>
      <span class="meta">${bands
        .map((band) => `${esc(band.label)} ${band.count}`)
        .join(" • ")}</span>
    </li>`;
  }).join("");

  return `<div style="margin-top: 18px;">
    <h3>Self-reported respondent demographics (screening)</h3>
    <p>${selfReported.respondentsWithDemographics} respondent${
      selfReported.respondentsWithDemographics === 1 ? "" : "s"
    } shared optional demographics. Counts only: no percentages, because suppression and multi-select answers make a share misleading.</p>
    <ul class="record-list">${dimensions}</ul>
    <p>${esc(selfReported.suppressionNote)}</p>
    <p class="meta">${esc(selfReported.caveat)}</p>
  </div>`;
}

/**
 * E5c — the joint reading across the area-based (ACS) screen and the
 * self-reported floor.
 *
 * WHY THE LIMITS ARE NOT OPTIONAL. The two screens share almost no vocabulary:
 * one speaks minority / poverty / zero-vehicle / transit over tracts, the other
 * age / language / tenure / race over the people who chose to answer. The
 * headline is a sentence about both, and without the population-mismatch
 * disclosure it becomes a comparison the data does not support — the exact
 * over-read the joint module was built to prevent. So the headline and the
 * limits are emitted together, and if a reading ever arrives with no limits at
 * all the block refuses and names why rather than printing the headline bare.
 */
function engagementJointRepresentativenessMarkup(data: EngagementMarkupContext): string {
  const joint = data.engagement?.joint;
  if (!joint) {
    return "";
  }

  if (joint.limits.length === 0) {
    return `<div class="warning-box" style="margin-top: 18px;">
      <strong>Joint representativeness reading withheld</strong>
      <p>This reading arrived without the disclosure of what it cannot say, and the headline is not publishable on its own. The two screenings count different people. Nothing is claimed here either way.</p>
    </div>`;
  }

  const readFailure = joint.readFailureMessage
    ? `<p>Reported cause: ${esc(joint.readFailureMessage)}</p>`
    : "";

  return `<div style="margin-top: 18px;">
    <h3>Joint representativeness reading (screening)</h3>
    <p><strong>${esc(JOINT_READING_LABELS[joint.reading])}</strong></p>
    <p>${esc(joint.headline)}</p>
    ${readFailure}
    <p class="meta">What this cannot say</p>
    <ul class="record-list">${joint.limits.map((limit) => `<li>${esc(limit)}</li>`).join("")}</ul>
    <p>${esc(joint.dimension.rationale)}</p>
    <p class="meta">${esc(joint.caveat)}</p>
  </div>`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function traceSourceMarkup(source: ReportTraceSource): string {
  if (source.kind === "approved") {
    return `<li>${esc(source.title?.trim() || "Untitled contribution")} <span class="meta">(${esc(source.id)})</span></li>`;
  }
  if (source.kind === "withheld") {
    return `<li>A contribution not approved for release <span class="meta">(${esc(source.id)}, ${esc(source.status ?? "status not recorded")}). Its words are left out of this packet.</span></li>`;
  }
  return `<li>A contribution no longer in this campaign's records <span class="meta">(${esc(source.id)})</span></li>`;
}

function traceThemeMarkup(themes: ReportTraceDecision["themes"]): string {
  if (themes.state === "not_captured") return "Staff review theme not captured in this earlier link format; unknown, not none.";
  if (themes.state === "unreadable") return "Staff review theme could not be read; unknown, not none.";
  if (themes.rows.length === 0) return "No staff review theme was linked when this decision link was saved.";
  return themes.rows
    .map((theme) =>
      theme.kind === "linked"
        ? `Staff review theme: ${esc(theme.label)} (approved revision ${theme.revision})`
        : `Staff review theme link withdrawn: ${esc(theme.label)}`
    )
    .join("<br />");
}

function traceDecisionMarkup(decision: ReportTraceDecision): string {
  const state = decision.withdrawn
    ? "Link withdrawn"
    : decision.sourceState === "changed"
      ? "The response or its sources changed after the last saved action"
      : decision.sourceState === "unavailable"
        ? "The current response or sources could not be compared"
        : "Unchanged since the last saved action";
  return `<li>
    <strong>${esc(decision.title)}</strong> · ${esc(titleize(decision.status))} · ${esc(decision.projectName)}${
      decision.onLinkedProject ? "" : " <span class=\"meta\">(as retained; the decision is no longer on a linked project)</span>"
    }
    <br /><span class="meta">Link record ${esc(decision.linkId)} · ${esc(decision.operations.join(", "))} · last saved ${esc(formatDateTime(decision.lastActionAt))} · ${esc(state)}</span>
    <br /><span class="meta">${traceThemeMarkup(decision.themes)}</span>
  </li>`;
}

function traceResponseMarkup(response: ReportTraceResponse, decisionReadFailed: boolean): string {
  const decisions = response.decisions === null || decisionReadFailed
    ? `<p class="meta">Decision links unknown: the read failed.</p>`
    : response.decisions.length > 0
      ? `<ul class="record-list">${response.decisions.map(traceDecisionMarkup).join("")}</ul>`
      : `<p class="meta">No decision link recorded.</p>`;
  return `<article style="margin-top: 12px;">
    <h4>${esc(response.themeTitle)}</h4>
    <p class="meta">Response ${esc(response.id)} · Published ${esc(response.publishedAt ? formatDateTime(response.publishedAt) : "time not recorded")}</p>
    <p><strong>You said:</strong> ${esc(response.youSaid)}</p>
    <p><strong>We did:</strong> ${esc(response.weDid)}</p>
    <p><strong>Answers ${plural(response.sources.length, "contribution", "contributions")}</strong></p>
    ${response.sources.length > 0 ? `<ul class="record-list">${response.sources.map(traceSourceMarkup).join("")}</ul>` : ""}
    <p><strong>Decision</strong></p>
    ${decisions}
  </article>`;
}

/**
 * The comment-to-decision trace. A failed read prints as unknown with its
 * cause, never as none. Withheld comments, names and review notes stay out.
 */
function engagementTraceMarkup(data: EngagementMarkupContext): string {
  const trace = data.engagement?.trace;
  if (!trace || trace.state !== "loaded") return "";
  const { counts } = trace;
  const responseCount = counts.publishedResponses === null
    ? "Published staff responses unknown"
    : plural(counts.publishedResponses, "published staff response", "published staff responses");
  const actionCount = counts.decisionLinkActions === null
    ? "Changes to decision links unknown"
    : counts.decisionLinkActions === 0
      ? "No changes to decision links were recorded"
      : plural(counts.decisionLinkActions, "change to decision links", "changes to decision links");
  const failures = [
    trace.responseReadError
      ? `<p><strong>Staff responses could not be read.</strong> They are unknown here, not zero. Reported cause: ${esc(trace.responseReadError)}</p>`
      : "",
    trace.decisionReadError
      ? `<p><strong>Decision links could not be read.</strong> They are unknown here, not none. Reported cause: ${esc(trace.decisionReadError)}</p>`
      : "",
  ].join("");
  const responses = trace.responses === null
    ? ""
    : trace.responses.length > 0
      ? trace.responses.map((response) => traceResponseMarkup(response, trace.decisionReadError !== null)).join("")
      : `<p class="empty">No staff response has been published for this campaign.</p>`;
  return `<div style="margin-top: 18px;">
    <h3>From comment to decision</h3>
    <p>${plural(counts.contributions, "contribution", "contributions")}: ${counts.byState.approved} approved, ${counts.byState.rejected} withheld, ${counts.byState.pending} pending, ${counts.byState.flagged} flagged. ${responseCount}. ${actionCount}.</p>
    <p>This list omits withheld comments, names, review notes and demographics.</p>
    ${failures}
    ${responses}
  </div>`;
}

function engagementHandoffMarkup(data: EngagementMarkupContext): string {
  const provenance = extractEngagementHandoffProvenance(data.sections);
  if (!provenance) {
    return "";
  }

  const currentCounts = data.engagement?.counts ?? null;

  return `<div class="warning-box" style="margin-top: 18px;">
    <strong>Campaign records</strong>
    <p>Records from <strong>${esc(provenance.campaign.title)}</strong> as of ${esc(
      formatDateTime(provenance.capturedAt)
    )}.</p>
    <p>When added to the report: ${provenance.counts.readyForHandoffCount} approved and categorized • ${provenance.counts.totalItems} total items • ${provenance.counts.actionableCount} pending or flagged • ${provenance.counts.uncategorizedItems} uncategorized.</p>
    ${
      currentCounts
        ? `<p>When the file was made: ${currentCounts.moderationQueue.readyForHandoffCount} approved and categorized • ${currentCounts.totalItems} total items.</p>`
        : ""
    }
  </div>`;
}

/**
 * Which award terms produced the recorded ceilings. The cover gives the
 * amounts without ids. A funder checks them against these references.
 */
function awardTermsMarkup(snapshot: ProjectFundingSnapshot | null): string {
  const versions = snapshot?.comparableFunding?.versions;
  if (!versions) return "";
  return `<h3>Award terms</h3>
    <p>${versions.length
      ? `Recorded award ceilings come from these terms: ${versions.map(version => `award ${esc(version.awardId)}, terms version ${esc(version.revisionId)}`).join("; ")}.`
      : "No award has current terms on record."}</p>`;
}

function fundingSnapshotMarkup(snapshot: ProjectFundingSnapshot | null): string {
  if (!snapshot) {
    return "";
  }

  if (snapshot.comparableFunding) {
    const facts = snapshot.comparableFunding;
    const amounts = facts.released?.length ? planAwardAmounts(facts)
      : `Recorded award ceilings: ${comparableFundingText(facts)}. Match: ${comparableFundingText(facts, "match")}.`;
    return `<div class="warning-box"><strong>Funding posture at generation</strong>
      <p>${esc(amounts)}
      ${COMPARISON_BASIS_NOT_ESTABLISHED} Target coverage and spending authorization remain unassessed.</p></div>`;
  }
  const match = snapshot.awardCount || snapshot.localMatchNeedAmount !== null ? matchDescription(snapshot) : null;
  return `<div class="warning-box" style="margin-top: 18px;">
    <strong>Funding posture at generation</strong>
    <p>${esc(snapshot.label)} • ${esc(snapshot.pipelineLabel)} • ${esc(snapshot.reimbursementLabel)}</p>
    <p>${snapshot.awardCount} award${snapshot.awardCount === 1 ? "" : "s"} • ${snapshot.pursuedOpportunityCount} pursued opportunit${snapshot.pursuedOpportunityCount === 1 ? "y" : "ies"} • ${esc(formatCurrency(snapshot.committedFundingAmount))} committed${esc(releasedAtCloseoutAside(snapshot))}${snapshot.fundingNeedAmount !== null && snapshot.fundingNeedAmount > 0 ? ` • ${esc(formatCurrency(snapshot.fundingNeedAmount))} need` : ""}</p>
    <p>${snapshot.unfundedAfterLikelyAmount !== null && snapshot.unfundedAfterLikelyAmount > 0 ? `Uncovered after likely dollars, ${GAP_LEAVES_OUT}: ${esc(fundingGapText(formatCurrency(snapshot.unfundedAfterLikelyAmount), snapshot))}` : snapshot.remainingFundingGap !== null && snapshot.remainingFundingGap > 0 ? `Current committed gap, ${GAP_LEAVES_OUT}: ${esc(formatCurrency(snapshot.remainingFundingGap))}` : snapshot.hasTargetNeed ? "No remaining funding gap was recorded in this snapshot." : "Funding need not set, so the remaining gap is not known."}${snapshot.uninvoicedAwardAmount !== null && snapshot.uninvoicedAwardAmount > 0 ? ` • Uninvoiced awards: ${esc(formatCurrency(snapshot.uninvoicedAwardAmount))}` : ""}</p>
    ${match ? `<p>${esc(match)}</p>` : ""}
    ${snapshot.latestSourceUpdatedAt ? `<p>Funding source records current through ${esc(formatDateTime(snapshot.latestSourceUpdatedAt))}.</p>` : ""}
  </div>`;
}

function estimatedProjectCostMarkup(project: ProjectRecord): string {
  if (project.estimated_cost_amount == null || !project.estimated_cost_currency) {
    return `<p><strong>Planning-level estimated project cost:</strong> Not recorded.</p>`;
  }
  const source = project.estimated_cost_source_title
    ? ` Source: ${esc(project.estimated_cost_source_title)}.`
    : project.estimated_cost_source_document_id
      ? " A source document is linked, but its title could not be read during generation."
      : " No source document is linked.";
  const priceYear = project.estimated_cost_basis_year
    ? ` Price year ${esc(String(project.estimated_cost_basis_year))}.`
    : " Price year not entered.";
  const amount = formatProjectEstimateForReading(project.estimated_cost_amount, project.estimated_cost_currency);
  return `<p><strong>Planning-level estimated project cost:</strong> ${esc(amount)}.${priceYear}${source} This is separate from the project-management budget, funding need, and awards.</p>`;
}

function projectRecordsProvenanceMarkup(data: ReportGenerationData): string {
  const entries: Array<{
    label: string;
    anchor: string;
    value: ProjectRecordSnapshotEntry;
  }> = [
    { label: "Deliverables", anchor: "project-deliverables", value: data.projectRecordsSnapshot.deliverables },
    { label: "Risks", anchor: "project-risks", value: data.projectRecordsSnapshot.risks },
    { label: "Issues", anchor: "project-issues", value: data.projectRecordsSnapshot.issues },
    { label: "Decisions", anchor: "project-decisions", value: data.projectRecordsSnapshot.decisions },
    { label: "Meetings", anchor: "project-meetings", value: data.projectRecordsSnapshot.meetings },
  ];

  return `<h3>Project records</h3>
    <ul class="record-list">${entries.map(({ label, anchor, value }) =>
      `<li>${appLinkMarkup(`/projects/${data.project.id}#${anchor}`, label) || label}: ${value.count}.
        ${value.latestTitle ? `Latest: ${esc(value.latestTitle)}${value.latestAt ? ` • ${esc(formatRecordDate(value.latestAt, anchor === "project-decisions"))}` : ""}` : ""}</li>`
    ).join("")}</ul>`;
}

/**
 * How the drawing is coloured. Exported with the drawing so the one-page fact
 * sheet prints the same map as the packet instead of a second copy of it.
 */
export const PACKET_GEOGRAPHY_SVG_STYLES = `      .geo-plate { fill: #fbf7ee; stroke: rgba(19, 34, 43, 0.16); stroke-width: 1; }
      .geo-area { fill: rgba(21, 101, 58, 0.14); stroke: #15653a; stroke-width: 2; stroke-linejoin: round; }
      .geo-extent-box { fill: none; stroke: #15653a; stroke-width: 2; stroke-dasharray: 9 7; stroke-linejoin: round; }
      .geo-corridor-halo { fill: none; stroke: #fbf7ee; stroke-width: 7; stroke-linecap: round; stroke-linejoin: round; }
      .geo-corridor { fill: none; stroke: #9a3412; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
      .geo-marker-halo { fill: #fbf7ee; stroke: #13222b; stroke-width: 1.5; }
      .geo-marker { fill: #13222b; }
      .geo-badge-disc { fill: #9a3412; stroke: #fbf7ee; stroke-width: 1.5; }
      .geo-badge-text { fill: #fffdf8; font: 700 11px/1 ui-sans-serif, system-ui, sans-serif; text-anchor: middle; }
      .geo-chrome-plate { fill: rgba(251, 247, 238, 0.88); stroke: rgba(19, 34, 43, 0.14); stroke-width: 1; }
      .geo-chrome-text { fill: #13222b; font: 600 11px/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: 0.08em; }
      .geo-north-arrow { fill: #13222b; }
      .geo-scale-line { stroke: #13222b; stroke-width: 2; }`;

/**
 * The drawing itself.
 *
 * Everything here is inline: no `<img>`, no tile request, no token. See
 * `geography-figure.ts` for why. The picture is the SECOND copy of what this
 * block says — `figcaption` and the lists beside it carry the same facts as
 * text, because the built-in PDF typesetter discards `<svg>` wholesale and a
 * board reading that tier must not lose the content along with the picture.
 */
export function packetGeographySvg(figure: PacketGeographyFigure): string {
  const width = figure.widthUnits;
  const height = figure.heightUnits;

  const areaPaths = figure.shapes
    .filter((shape) => shape.kind === "area")
    .map((shape) => `<path class="geo-area" d="${esc(shape.d ?? "")}" fill-rule="evenodd" />`)
    .join("");

  const extentPaths = figure.shapes
    .filter((shape) => shape.kind === "extent-box")
    .map((shape) => `<path class="geo-extent-box" d="${esc(shape.d ?? "")}" />`)
    .join("");

  const corridorPaths = figure.shapes
    .filter((shape) => shape.kind === "corridor")
    .map(
      (shape) =>
        `<path class="geo-corridor-halo" d="${esc(shape.d ?? "")}" /><path class="geo-corridor" d="${esc(shape.d ?? "")}" />`
    )
    .join("");

  const markerGlyphs = figure.shapes
    .filter((shape) => shape.kind === "marker" && shape.point)
    .map(
      (shape) =>
        `<circle class="geo-marker-halo" cx="${shape.point!.x.toFixed(1)}" cy="${shape.point!.y.toFixed(1)}" r="9" /><circle class="geo-marker" cx="${shape.point!.x.toFixed(1)}" cy="${shape.point!.y.toFixed(1)}" r="4.5" />`
    )
    .join("");

  const badges = figure.shapes
    .filter((shape) => shape.badge)
    .map(
      (shape) =>
        `<circle class="geo-badge-disc" cx="${shape.badge!.x.toFixed(1)}" cy="${shape.badge!.y.toFixed(1)}" r="9" /><text class="geo-badge-text" x="${shape.badge!.x.toFixed(1)}" y="${(shape.badge!.y + 3.6).toFixed(1)}">${esc(shape.badge!.text)}</text>`
    )
    .join("");

  // North is up by construction — the projection negates latitude and does
  // nothing else — so the arrow states a fact rather than decorating one.
  const northArrow = `<g class="geo-north">
      <rect x="${(width - 54).toFixed(1)}" y="14" width="40" height="52" rx="10" class="geo-chrome-plate" />
      <path class="geo-north-arrow" d="M${(width - 34).toFixed(1)} 22 L${(width - 27).toFixed(1)} 42 L${(width - 34).toFixed(1)} 37 L${(width - 41).toFixed(1)} 42 Z" />
      <text class="geo-chrome-text" x="${(width - 34).toFixed(1)}" y="60" text-anchor="middle">N</text>
    </g>`;

  const scaleBar = figure.scaleBar
    ? `<g class="geo-scale">
      <rect x="14" y="${(height - 48).toFixed(1)}" width="${(figure.scaleBar.lengthUnits + 28).toFixed(1)}" height="36" rx="10" class="geo-chrome-plate" />
      <line class="geo-scale-line" x1="28" y1="${(height - 20).toFixed(1)}" x2="${(28 + figure.scaleBar.lengthUnits).toFixed(1)}" y2="${(height - 20).toFixed(1)}" />
      <line class="geo-scale-line" x1="28" y1="${(height - 26).toFixed(1)}" x2="28" y2="${(height - 14).toFixed(1)}" />
      <line class="geo-scale-line" x1="${(28 + figure.scaleBar.lengthUnits).toFixed(1)}" y1="${(height - 26).toFixed(1)}" x2="${(28 + figure.scaleBar.lengthUnits).toFixed(1)}" y2="${(height - 14).toFixed(1)}" />
      <text class="geo-chrome-text" x="28" y="${(height - 31).toFixed(1)}">${esc(figure.scaleBar.label)}</text>
    </g>`
    : "";

  const description = [
    "Shape drawing of this project's geography.",
    ...figure.contents,
    figure.extentStatement ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return `<svg class="geo-svg" viewBox="0 0 ${width} ${height.toFixed(0)}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(description)}">
      <rect x="0.5" y="0.5" width="${(width - 1).toFixed(1)}" height="${(height - 1).toFixed(1)}" rx="16" class="geo-plate" />
      ${areaPaths}${extentPaths}${corridorPaths}${markerGlyphs}${badges}
      ${northArrow}${scaleBar}
    </svg>`;
}

function packetGeographyBodyMarkup(data: ReportGenerationData): string {
  // Never read: the packet builder was not given the geometry, so it states
  // nothing about it — the same silence the cited-run claim tier keeps.
  if (!data.geography) {
    return `<p class="empty">This packet was assembled without reading the project's geometry, so nothing is drawn here. It does not mean the project has none.</p>`;
  }

  const figure = buildPacketGeographyFigure(data.geography);
  const projectLink = appLinkParagraph(`/projects/${data.project.id}#project-identity`, "Open the project record");

  if (!figure.hasDrawing) {
    return `<div class="warning-box">
      <strong>Nothing to draw</strong>
      <p>${esc(figure.emptyStatement ?? "")}</p>
      <p>${esc(figure.emptyNextStep ?? "")}</p>
      ${figure.caveats.map((caveat) => `<p>${esc(caveat)}</p>`).join("")}
      ${projectLink}
    </div>`;
  }

  // The first caveat is printed under the drawing, so the list holds the rest.
  const furtherCaveats = figure.caveats.slice(1);

  return `<figure class="geo-figure">
      ${packetGeographySvg(figure)}
      <figcaption>
        <p><strong>What this drawing is.</strong> ${esc(figure.caveats[0] ?? "")}</p>
        <p>${esc(figure.orientationStatement ?? "")} ${esc(figure.scaleStatement ?? "")}</p>
        <p>${esc(figure.extentStatement ?? "")}</p>
      </figcaption>
    </figure>
    <div class="two-col" style="margin-top: 16px;">
      <div>
        <h3>What is drawn</h3>
        <ul class="record-list">
          ${figure.legend
            .map(
              (entry) =>
                `<li><strong>${esc(entry.label)}</strong><br /><span class="meta">${esc(entry.kind === "area" ? "Study area" : entry.kind === "extent-box" ? "Recorded extent" : entry.kind === "corridor" ? "Corridor" : "Project point")}</span> ${esc(entry.detail)}</li>`
            )
            .join("")}
        </ul>
      </div>
      <div>
        ${
          furtherCaveats.length > 0
            ? `<h3>Read it with these in mind</h3>
        <ul class="record-list">
          ${furtherCaveats.map((caveat) => `<li>${esc(caveat)}</li>`).join("")}
        </ul>`
            : ""
        }
        ${projectLink}
      </div>
    </div>`;
}

/**
 * The figure in the always-on band, for a packet whose section list predates
 * the geography section.
 *
 * WHY THIS EXISTS AS WELL AS THE SECTION. Sections are rows in
 * `report_sections`, written once when the report is created. Adding the
 * section to the templates therefore reaches NEW packets only — every report an
 * agency already has would regenerate without a map forever, which is the exact
 * defect this work was opened for. So the figure also prints ahead of every
 * section in a report whose list does not carry it, and stands down
 * the moment a real section carries it, so no packet prints it twice.
 */
/**
 * The packet's crash evidence.
 *
 * Every figure renders with the sentences that qualify it, and an absent figure
 * renders its REASON rather than a zero — a board reading "0 killed or
 * seriously injured" because a source cannot separate serious injuries has been
 * told the opposite of the truth.
 */
function packetSafetyBodyMarkup(data: ReportGenerationData): string {
  // `??` would collapse null into [] and render a FAILED READ as "no crash
  // data attached" — the two sentences this section exists to keep apart.
  // undefined means a caller that predates this field; null means the read failed.
  const built = buildPacketSafetyEvidence(
    data.safetyEvidence === undefined ? [] : data.safetyEvidence
  );

  if (built.kind === "unreadable") {
    return `<p>The crash evidence attached to this project could not be read while this packet was generated. That is a failed read, not a finding: it does not mean no crash data is attached. Regenerate the packet, and until it succeeds this section must not be read as evidence that there were no collisions.</p>`;
  }

  if (built.kind === "none") {
    return `<p>This report includes no crash data. This does not establish whether the project has crash data or whether collisions occurred.</p>`;
  }

  const acquisitionMarkup = built.acquisitions
    .map(
      (acquisition) => `<div class="packet-safety-acquisition">
      <h3>${esc(acquisition.sourceLabel)}</h3>
      <p>Years requested: ${esc(acquisition.years)}</p>
      <p>${acquisition.resourceUpdateNote ? `${esc(acquisition.resourceUpdateNote)}${acquisition.publishedThroughSourceUrl ? ` <a href="${esc(acquisition.publishedThroughSourceUrl)}">${esc(acquisition.publishedThroughSourceLabel ?? "source file metadata")}</a>` : ""}` : acquisition.publishedThrough
        ? `Source publication cutoff: ${esc(acquisition.publishedThrough)}${acquisition.publishedThroughSourceUrl ? `, <a href="${esc(acquisition.publishedThroughSourceUrl)}">${esc(acquisition.publishedThroughSourceLabel ?? "source publication metadata")}</a>` : ""}.`
        : "The source supplied no exact publication cutoff; requested and returned years are not substitutes."}</p>
      <dl class="detail-grid">
        ${acquisition.figures
          .map(
            (figure) => `<div><dt>${esc(figure.label)}</dt><dd>${
              figure.value === null
                ? `Not available: ${esc(figure.absentBecause ?? "no reason recorded")}`
                : esc(figure.value.toLocaleString("en-US"))
            }</dd></div>`
          )
          .join("")}
      </dl>
      <ul>
        ${acquisition.caveats.map((caveat) => `<li>${esc(caveat)}</li>`).join("")}
      </ul>
      <p>${esc(acquisition.citation)}</p>
    </div>`
    )
    .join("");

  const concentrations = data.safetyKsiConcentrations;
  const acquisitionCoverage = data.safetyEvidence ?? [];
  const ksiPresentationSupported = acquisitionCoverage.length > 0
    && acquisitionCoverage.every(item => safetyEvidenceSeriousInjury(item).separable);
  const concentrationMarkup = concentrations === undefined
    ? ""
    : !ksiPresentationSupported
    ? `<h3>Severe-crash coverage limit</h3><p>${esc(SAFETY_KSI_COVERAGE_UNAVAILABLE)}</p>`
    : concentrations === null
    ? `<h3>Highest concentrations of killed or seriously injured (KSI) crashes</h3><p>The project-linked severe-crash concentration ranking could not be read while this packet was generated. That is a failed calculation, not a finding that no concentration exists.</p>`
    : concentrations.length > 0
      ? `<h3>Highest concentrations of killed or seriously injured (KSI) crashes</h3>
        <p>These ranks use every mapped fatal and serious-injury crash in the project-linked acquisitions. A concentration is two or more records within 150 meters. These are screening locations, not named intersections, corridors, rates, causal findings, or a High Injury Network.</p>
        <ol>${concentrations.map((item) => `<li><strong>${esc(item.crashCount.toLocaleString("en-US"))} KSI crashes</strong> (${esc(item.fatalCrashCount.toLocaleString("en-US"))} fatal; ${esc(item.seriousInjuryCrashCount.toLocaleString("en-US"))} serious injury) near ${esc(item.latitude.toFixed(5))}, ${esc(item.longitude.toFixed(5))}. ${item.roadIdentity?.status === "matched" ? `Nearest named road: <strong>${esc(item.roadIdentity.name)}</strong>; ${esc(item.roadIdentity.matchQuality)} match at ${esc(item.roadIdentity.distanceMeters.toLocaleString("en-US"))} m; ${esc(item.roadIdentity.sourceLabel)} ${esc(item.roadIdentity.vintage)}.` : esc(describeMissingRoadName(item.roadIdentity))}</li>`).join("")}</ol>`
      : `<h3>Highest concentrations of killed or seriously injured (KSI) crashes</h3><p>No pair of mapped fatal or serious-injury crash records fell within the 150-meter screening radius. That is not a finding that the project area is safe.</p>`;

  const equityTracts = data.safetyKsiEquityTracts;
  const equitySource = data.safetyKsiEquityDemographicSource;
  const equityMarkup = equityTracts === undefined
    ? ""
    : !ksiPresentationSupported
      ? `<h3>Community burden screen</h3><p>${esc(SAFETY_KSI_COVERAGE_UNAVAILABLE)}</p>`
    : equityTracts === null
      ? `<h3>Community burden screen</h3><p>The mapped KSI-to-Census-tract comparison could not be read. That is a failed calculation, not a finding that harm is evenly distributed.</p>`
      : equityTracts.length === 0
        ? `<h3>Community burden screen</h3><p>No loaded Census tract demographics overlap the mapped KSI records, so community burden is not determined in this packet.</p>`
        : `<h3>Community burden screen</h3>
          <p>Mapped KSI records are grouped by Census tract and ranked by observed count. Demographics come from ${esc(equitySource?.label ?? "the loaded demographic source")} ${esc(equitySource?.vintage ?? "vintage not recorded")}. Counts per 100,000 residents are not adjusted for roadway exposure, travel, or time. This is screening context, not a causal, protected-class, or legal disparity finding.</p>
          <ol>${equityTracts.slice(0, 5).map((tract) => `<li><strong>${esc(tract.tractName ?? `Census tract ${tract.geoid}`)}: ${esc(tract.ksiCrashCount.toLocaleString("en-US"))} KSI crashes</strong>; poverty ${tract.pctPoverty === null ? "not available" : `${esc(tract.pctPoverty.toFixed(1))}%`}${tract.areaMedianPctPoverty === null ? "" : ` vs area median ${esc(tract.areaMedianPctPoverty.toFixed(1))}%`}; nonwhite population ${tract.pctNonwhite === null ? "not available" : `${esc(tract.pctNonwhite.toFixed(1))}%`}; zero-vehicle households ${tract.pctZeroVehicle === null ? "not available" : `${esc(tract.pctZeroVehicle.toFixed(1))}%`}.</li>`).join("")}</ol>`;

  const roadContext = data.safetyRoadContext;
  const parsedProjectGeometry = corridorGeojsonSchema.safeParse(data.geography?.studyArea?.geometry);
  const streetContextSvg = ksiPresentationSupported && concentrations && roadContext
    ? renderSafetyStreetContextSvg({
        roads: roadContext,
        crashLocations: concentrations.map(
          (item) => [item.longitude, item.latitude] as [number, number]
        ),
        projectGeometry: parsedProjectGeometry.success ? parsedProjectGeometry.data : null,
      })
    : null;
  const roadSources = roadContext
    ? Array.from(new Set(roadContext.map((road) => `${road.sourceLabel} ${road.vintage}`)))
    : [];
  const streetContextMarkup = !ksiPresentationSupported
    ? `<h3>Printable street context</h3><p>The combined fatal and serious-injury concentration map is withheld because source severity coverage is incomplete or unknown. This is not a finding that mapped crashes are absent.</p>`
    : roadContext === null
    ? `<h3>Printable street context</h3><p>Cached road evidence could not be read. Road identity and street context are unavailable, not absent.</p>`
    : streetContextSvg
      ? `<h3>Printable street context</h3>${streetContextSvg}<p>${esc(SAFETY_STREET_CONTEXT_PROJECTION_NOTE)}</p><p><strong>Road source:</strong> ${roadSources.length > 0 ? roadSources.map(esc).join("; ") : "Road identity unavailable"}. Red points are ranked KSI concentration centers; the dashed green line is the project area when available. North arrow and any scale bar are derived from the frozen vector extent. Coverage is limited to cached named TIGER/Line or OpenStreetMap roads attached to this project; no paid or live tile service was used.</p>`
      : `<h3>Printable street context</h3><p>No project-linked crash location and registered cached road geometry were available to draw. Road identity is unavailable; coordinates above remain the source locations.</p>`;

  return acquisitionMarkup + concentrationMarkup + streetContextMarkup + equityMarkup;
}

/**
 * The safety action plan draft, as its own section after the report's
 * sections. Rendered only when a planner saved a plan into this report. Every
 * figure keeps its source line, and the uncovered components are listed so the
 * draft cannot read as a finished plan.
 */
/**
 * One shared evidence block (the SS4A appendix model) inside the safety
 * action plan section. Absent records print "Missing", failed reads print
 * "Could not be read", and dates print as calendar dates.
 */
function safetyPlanEvidenceBlockMarkup(block: EvidenceAppendix): string {
  const heading = `<h3>${esc(block.title)}</h3>`;
  if (block.status !== "included") {
    return `${heading}<p><strong>${block.status === "unreadable" ? "Could not be read." : "Missing."}</strong> ${esc(block.statusNote ?? "")}</p>`;
  }
  const source = block.source
    ? `<p class="source-line">Source: ${esc(block.source.record)} ${esc(block.source.id)}. ${esc(block.source.dateLabel)} ${esc(block.source.date ? formatSavedDate(block.source.date) : "date not recorded")}. ${esc(block.source.hash ? `${block.source.hashLabel}: ${block.source.hash}.` : `${block.source.hashLabel}.`)}${block.source.details.length > 0 ? ` ${esc(block.source.details.join(" "))}` : ""}</p>`
    : "";
  const facts = block.facts.length > 0
    ? `<dl class="detail-grid">${block.facts.map((fact) => `<div><dt>${esc(fact.label)}</dt><dd>${esc(fact.value)}</dd></div>`).join("")}</dl>`
    : "";
  const table = block.table
    ? `<table class="wrap-cells"><thead><tr>${block.table.headers.map((header) => `<th>${esc(header)}</th>`).join("")}</tr></thead>
      <tbody>${block.table.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : "";
  return `${heading}${block.statusNote ? `<p>${esc(block.statusNote)}</p>` : ""}${facts}${table}${
    block.notes.length > 0 ? `<ul>${block.notes.map((note) => `<li>${esc(note)}</li>`).join("")}</ul>` : ""
  }${source}`;
}

export function safetyActionPlanMarkup(
  plan: ReportGenerationData["safetyActionPlan"],
  support: SafetyPlanSupport | null = null
): string {
  if (!plan) return "";
  const heading = `<h2 class="section-title">${esc(SAFETY_ACTION_PLAN_SECTION_TITLE)}</h2>`;
  if ("kind" in plan && plan.kind === "stale_acquisition") {
    return `<section id="safety_action_plan">${heading}<p>The saved action plan used a different crash acquisition than the one this report now cites, so it is not printed. Save the plan again from Safety.</p></section>`;
  }
  const draft = plan as SafetyActionPlanSectionDraft;

  const summary = draft.crashSummary.kind === "present"
    ? `<h3>Crash summary</h3>
      <p>${esc(draft.crashSummary.sourceLabel)}. Years requested: ${esc(draft.crashSummary.years)}.</p>
      <dl class="detail-grid">${draft.crashSummary.figures.map((figure) => `<div><dt>${esc(figure.label)}</dt><dd>${
        figure.value === null
          ? `Not available. ${esc(figure.absentBecause ?? "No reason recorded.")}`
          : esc(figure.value.toLocaleString("en-US"))
      }</dd></div>`).join("")}</dl>
      ${draft.crashSummary.caveats.length > 0 ? `<ul>${draft.crashSummary.caveats.map((caveat) => `<li>${esc(caveat)}</li>`).join("")}</ul>` : ""}
      <p class="source-line">${esc(draft.crashSummary.sourceLine)}</p>`
    : `<h3>Crash summary</h3><p>${esc(draft.crashSummary.reason)}</p>`;

  const network = draft.network;
  const locations = support?.segmentLocations ?? {};
  const rowNumbers = new Map(network.kind === "computed" ? network.rows.map((row, index) => [row.segmentId, index + 1]) : []);
  const networkMarkup = network.kind === "unavailable"
    ? `<h3>High-injury network</h3><p>${esc(network.reason)}</p>`
    : `<h3>High-injury network</h3>
      <p><strong>${esc(network.measureLabel)}</strong>, ${esc(network.years)}.</p>
      ${describeHighInjuryNetworkTie(network.rows) ? `<p>${esc(describeHighInjuryNetworkTie(network.rows) ?? "")}</p>` : ""}
      ${network.rows.length > 0 ? `<table>
        <thead><tr><th>No.</th><th>Rank</th><th>Location</th><th>Miles</th><th>Fatal</th><th>Serious injury</th><th>Per mile</th><th>Countermeasures</th></tr></thead>
        <tbody>${network.rows.map((row, index) => `<tr>
          <td>${index + 1}</td>
          <td>${esc(row.tied ? `${row.rank} (tie)` : String(row.rank))}</td>
          <td>${esc(roadDisplayName(row.label))}${locations[row.segmentId] ? `<br><span class="meta">${esc(locations[row.segmentId])}</span>` : ""}</td>
          <td>${row.lengthMiles === null ? "Not a road piece" : esc(row.lengthMiles.toFixed(2))}</td>
          <td>${esc(row.fatalCrashCount.toLocaleString("en-US"))}</td>
          <td>${row.seriousInjuryCrashCount === null ? "Not in source (fatal crashes only)" : esc(row.seriousInjuryCrashCount.toLocaleString("en-US"))}</td>
          <td>${row.crashesPerMile === null ? `${esc(row.crashCount.toLocaleString("en-US"))} in square` : esc(row.crashesPerMile.toFixed(1))}</td>
          <td>${row.countermeasureNames.length > 0 ? row.countermeasureNames.map(esc).join("; ") : "None attached"}</td>
        </tr>`).join("")}</tbody>
      </table>` : ""}
      ${networkMapMarkup(support?.networkMap ?? null, network.rows.length)}
      <p><strong>Method:</strong> ${esc(network.method)}</p>
      <p><strong>Coverage:</strong> ${esc(network.coverage)}</p>
      <p class="source-line">${esc(network.sourceLine)}</p>`;

  const treatments = draft.treatments.length === 0
    ? `<h3>Countermeasures</h3><p>No countermeasure is attached to a segment yet.</p>`
    : `<h3>Countermeasures</h3>
      <p>Proposed by staff for review. Attaching a countermeasure is not an engineering finding, and no crash reduction is estimated here.</p>
      <ul>${draft.treatments.map((treatment) => `<li><strong>${esc(roadDisplayName(treatment.segmentLabel))}</strong> (${treatment.rank === null ? "not among the listed segments for this report's years" : `${rowNumbers.has(treatment.segmentId) ? `No. ${rowNumbers.get(treatment.segmentId)}, ` : ""}rank ${treatment.rank}`}${locations[treatment.segmentId] ? `, ${esc(locations[treatment.segmentId])}` : ""}):
        <ul>${treatment.countermeasures.map((item) => `<li class="countermeasure-note">${esc(item.name)}.${item.listStatus ? `<span class="list-status">${esc(item.listStatus)}</span>` : ""} Addresses: ${esc(item.addresses)} Crash types: ${esc(item.crashTypes.join(", "))}. Source: <a class="source-url" href="${esc(item.sourceUrl)}">${esc(item.sourceUrl)}</a>. ${esc(item.cmfNote)}</li>`).join("")}</ul>
      </li>`).join("")}</ul>
      <p class="source-line">${esc(draft.countermeasureSourceLine)}</p>`;

  const components = `<h3>Action plan components not yet covered</h3>
    <ul>${draft.components.map((component) => `<li><strong>${esc(component.component)}:</strong> ${component.status === "partial" ? "Partly covered." : "Not covered."} ${esc(component.gap)}</li>`).join("")}</ul>
    <p class="source-line">${esc(draft.componentSourceLine)}</p>`;

  const evidence = support
    ? `${safetyPlanEvidenceBlockMarkup(support.engagement)}${safetyPlanEvidenceBlockMarkup(support.bca)}`
    : "";

  return `<section id="safety_action_plan">${heading}<p>${esc(draft.draftNotice)}</p>${summary}${networkMarkup}${treatments}${evidence}${components}</section>`;
}

/**
 * The ranked network as a figure. Its count comes from the same ranked list
 * as the table, so the text, the numbered marks and the rows agree.
 */
function networkMapMarkup(map: SafetyPlanSupport["networkMap"], rowCount: number): string {
  if (!map) return "";
  if (map.kind === "not_drawn") return `<p><strong>Map not drawn.</strong> ${esc(map.reason)}</p>`;
  return `<figure class="safety-network-map">${map.svg}<figcaption>High-injury network map. All ${esc(map.segmentCount.toLocaleString("en-US"))} ranked ${map.segmentCount === 1 ? "segment" : "segments"} in the table ${map.segmentCount === 1 ? "is" : "are"} drawn in red, each marked with its number from the table's No. column${map.segmentCount === rowCount ? "" : `; the table lists ${esc(rowCount.toLocaleString("en-US"))}`}.${map.svg.includes('data-anchor="') ? ` ${esc(SAFETY_STREET_CONTEXT_MOVED_MARK_NOTE)}` : ""} The dashed green line is the project area when one is saved. ${esc(SAFETY_STREET_CONTEXT_PROJECTION_NOTE)}</figcaption></figure>`;
}

function projectGeographyMarkup(data: ReportGenerationData, sectionListCarriesIt: boolean): string {
  // `sectionListCarriesIt` counts a DISABLED section too. A report whose
  // section list names geography has already been asked the question, and an
  // operator who switched it off must not have it reinstated from underneath.
  // Only a report that never heard of the section gets it from the band.
  if (sectionListCarriesIt || !data.geography) return "";

  return `<section id="${esc(PROJECT_GEOGRAPHY_SECTION_KEY)}">
    <h2 class="section-title">${esc(PROJECT_GEOGRAPHY_SECTION_TITLE)}</h2>
    ${packetGeographyBodyMarkup(data)}
  </section>`;
}

/**
 * The stage-gate template's name, as authored in the registry. The snapshot
 * stores only the template's id (for example `us_federal_aid_stage_gates_v0_1`),
 * which no reader should have to decode. An id this installation does not
 * register prints as such, never as a guessed name.
 */
function stageGateTemplateName(templateId: string): string {
  return listStageGateTemplates().find((descriptor) => descriptor.templateId === templateId)?.templateName
    ?? "A template this installation does not register";
}

/**
 * A missing artifact as its template titles it. Decisions store the template's
 * evidence id (for example `G02_E03`); a value the template does not list was
 * typed by staff and prints as stored.
 */
function stageGateEvidenceTitle(templateId: string, evidenceId: string): string {
  return stageGateTemplateRegistry.get(templateId)?.document.gates
    .flatMap((gate) => gate.required_evidence)
    .find((evidence) => evidence?.evidence_id === evidenceId)?.title ?? evidenceId;
}

function stageGateProvenanceMarkup(data: ReportGenerationData): string {
  const { stageGateSnapshot } = data;
  const blockedGate = stageGateSnapshot.blockedGate;
  const nextGate = stageGateSnapshot.nextGate;

  return `<h3>Project review</h3>
    <p>${esc(stageGateTemplateName(stageGateSnapshot.templateId))} (version ${esc(stageGateSnapshot.templateVersion)}).
      ${stageGateSnapshot.passCount} passed, ${stageGateSnapshot.holdCount} on hold, ${stageGateSnapshot.notStartedCount} not started.
      ${appLinkMarkup(`/projects/${data.project.id}#project-governance`, "Review record")}</p>
    ${blockedGate ? `<p>On hold: ${esc(blockedGate.name)}. ${esc(blockedGate.rationale)}
      ${blockedGate.missingArtifacts.length ? `Missing records: ${esc(blockedGate.missingArtifacts.map(id => stageGateEvidenceTitle(stageGateSnapshot.templateId, id)).join(", "))}.` : ""}</p>` : ""}
    ${nextGate ? `<p>Next review: ${esc(nextGate.name)}. Required records: ${nextGate.requiredEvidenceCount}.</p>` : ""}`;
}

function latestScenarioTimestamp(values: Array<string | null | undefined>): string | null {
  const timestamps = values
    .map((value) => (value ? new Date(value).getTime() : Number.NaN))
    .filter((value) => Number.isFinite(value));

  if (timestamps.length === 0) {
    return null;
  }

  return new Date(Math.max(...timestamps)).toISOString();
}

function buildScenarioSpineAggregate(data: ReportGenerationData) {
  const assumptionSetCount = data.scenarioSetLinks.reduce(
    (sum, link) => sum + (link.sharedSpine?.assumptionSetCount ?? 0),
    0
  );
  const dataPackageCount = data.scenarioSetLinks.reduce(
    (sum, link) => sum + (link.sharedSpine?.dataPackageCount ?? 0),
    0
  );
  const indicatorSnapshotCount = data.scenarioSetLinks.reduce(
    (sum, link) => sum + (link.sharedSpine?.indicatorSnapshotCount ?? 0),
    0
  );
  const pendingCount = data.scenarioSetLinks.filter(
    (link) => link.sharedSpine?.schemaPending
  ).length;

  return {
    assumptionSetCount,
    dataPackageCount,
    indicatorSnapshotCount,
    pendingCount,
    latestAssumptionSetUpdatedAt: latestScenarioTimestamp(
      data.scenarioSetLinks.map((link) => link.sharedSpine?.latestAssumptionSetUpdatedAt ?? null)
    ),
    latestDataPackageUpdatedAt: latestScenarioTimestamp(
      data.scenarioSetLinks.map((link) => link.sharedSpine?.latestDataPackageUpdatedAt ?? null)
    ),
    latestIndicatorSnapshotAt: latestScenarioTimestamp(
      data.scenarioSetLinks.map((link) => link.sharedSpine?.latestIndicatorSnapshotAt ?? null)
    ),
  };
}

function scenarioRecordsText(records: ReturnType<typeof buildScenarioSpineAggregate>): string {
  const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? "" : "s"}`;
  return records.pendingCount > 0
    ? `Not available for ${count(records.pendingCount, "set")}`
    : [
        count(records.assumptionSetCount, "assumption set"),
        count(records.dataPackageCount, "data package"),
        count(records.indicatorSnapshotCount, "indicator snapshot"),
      ].join(" • ");
}

function evidenceChainMarkup(summary: EvidenceChainSummary): string {
  return `<p>OpenPlan used the records available when this report was generated. Project records: ${summary.totalProjectRecordCount}.
    Analysis runs: ${summary.linkedRunCount}. Public input records: ${summary.engagementItemCount}.
    ${summary.modelingEvidenceCount ? `Model evidence: ${summary.modelingEvidenceCount} (${esc(summary.modelingEvidenceClaimLabel ?? "status unknown")}).` : ""}
    ${summary.safetyAcquisitionCount ? `Crash data sources: ${summary.safetyAcquisitionCount}.` : ""}
    ${summary.scenarioSharedSpinePendingCount ? `Scenario records were unavailable for ${plural(summary.scenarioSharedSpinePendingCount, "linked set", "linked sets")}.` : ""}</p>`;
}

function modelingEvidenceMarkup(modelingEvidence: ReportModelingEvidence[]): string {
  if (modelingEvidence.length === 0) {
    return "";
  }

  return `<section>
    <h2 class="section-title">Modeling evidence and claim posture</h2>
    <p>This packet includes structured assignment-model evidence captured from county-run records so model-backed project claims carry explicit source and validation context.</p>
    <div class="metrics-stack">
      ${modelingEvidence
        .map((item) => {
          const evidence = item.evidence;
          const claim = evidence?.claimDecision ?? null;
          const validationSummary = claim?.validationSummary ?? null;
          const validationRows = evidence?.validationResults ?? [];
          const sourceRows = evidence?.sourceManifests ?? [];
          const exportProof = buildReportModelingEvidenceExportProof(item);
          const validationSummaryText = validationSummary
            ? `${validationSummary.passed} pass • ${validationSummary.warned} warning • ${validationSummary.failed} fail`
            : `${validationRows.length} validation checks`;

          return `<article class="metric-card modeling-evidence-card">
            <h3>${esc(item.geographyLabel?.trim() || item.runName?.trim() || "County model run")}</h3>
            <p class="meta">${esc(item.runName?.trim() || "County run")} • ${esc(countyRunStageText(item.stage))} • updated ${esc(formatDateTime(item.updatedAt))}</p>
            ${
              claim
                ? `<p><strong>${esc(modelingClaimStatusLabel(claim.claimStatus))}:</strong> ${esc(
                    evidence?.reportLanguage ??
                      "Structured modeling evidence exists, but no report-language rule was recorded."
                  )}</p>
            <p>${esc(claim.statusReason)}</p>
            ${
              claim.reasons.length > 0
                ? `<ul class="record-list">${claim.reasons
                    .slice(0, 4)
                    .map((reason) => `<li>${esc(reason)}</li>`)
                    .join("")}</ul>`
                : ""
            }`
                : `<p><strong>Prototype-only:</strong> No structured claim decision is recorded for this county run, so model-backed language should not be used as an outward planning claim.</p>`
            }
            <div class="metrics-grid" style="margin-top: 14px;">
              <div><span class="metric-label">Source manifests</span><strong>${sourceRows.length}</strong></div>
              <div><span class="metric-label">Validation checks</span><strong>${esc(validationSummaryText)}</strong></div>
              <div><span class="metric-label">Export readiness</span><strong>${exportProof.exportReady ? "Ready with caveats" : "Hold"}</strong></div>
            </div>
            <p class="meta" style="margin-top: 14px;">${esc(exportProof.sourceContext)}</p>
            <p class="meta" style="margin-top: 8px;">${esc(exportProof.exportReadiness)}</p>
            <p class="meta" style="margin-top: 8px;">${esc(exportProof.stalePacketLanguage)}</p>
            ${
              validationRows.length > 0
                ? `<ul class="record-list" style="margin-top: 14px;">${validationRows
                    .map(
                      (result) =>
                        `<li><strong>${esc(result.metricLabel)}</strong><p>${esc(
                          formatModelingValidationStatusLabel(result.status)
                        )} • ${esc(result.detail)}</p></li>`
                    )
                    .join("")}</ul>`
                : `<p class="empty">No validation checks recorded.</p>`
            }
            ${
              sourceRows.length > 0
                ? `<p class="meta" style="margin-top: 14px;">Sources: ${esc(
                    sourceRows
                      .map((source) => source.sourceLabel)
                      .filter(Boolean)
                      .join("; ")
                  )}</p>`
                : `<p class="empty">No source manifests recorded.</p>`
            }
          </article>`;
        })
        .join("")}
    </div>
  </section>`;
}

function dualDemandAgreementMarkup(snapshots: readonly DualDemandAgreementSnapshotV1[]): string {
  if (snapshots.length === 0) return "";
  const format = (value: number | null, percent = false) =>
    value === null
      ? "Not available"
      : percent
        ? new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 }).format(value)
        : new Intl.NumberFormat("en", { maximumFractionDigits: 3 }).format(value);
  return `<section id="dual-demand-agreement">
    <h2 class="section-title">Dual-model agreement evidence</h2>
    <div class="warning-box">
      <strong>Methodological sensitivity, not accuracy</strong>
      <p>${esc(AGREEMENT_METHOD_SENSITIVITY_STATEMENT)} ${esc(AGREEMENT_NO_AVERAGE_STATEMENT)}</p>
    </div>
    ${snapshots.map((snapshot) => `<article class="metric-card">
      <h3>${esc(snapshot.methods.first)} compared with ${esc(snapshot.methods.second)}</h3>
      <p class="meta">Source run ${esc(snapshot.modelRunId)} · ${esc(snapshot.permittedAttributionScale)}-level attribution · evidence-file SHA-256 ${esc(snapshot.artifactSha256)}</p>
      <dl class="facts">
        <div><dt>Links compared</dt><dd>${snapshot.aggregate.linksCompared}</dd></div>
        <div><dt>Meaningful links</dt><dd>${snapshot.aggregate.linksCarryingMeaningfulTraffic}</dd></div>
        <div><dt>Agreement share, meaningful links</dt><dd>${esc(format(snapshot.aggregate.agreeShareMeaningfulLinks, true))}</dd></div>
        <div><dt>Median GEH, meaningful links</dt><dd>${esc(format(snapshot.aggregate.medianGehMeaningfulLinks))}</dd></div>
      </dl>
      ${snapshot.selectedCorridors.length > 0 ? `<table>
        <thead><tr><th>Named corridor</th><th>${esc(snapshot.methods.first)} volume</th><th>${esc(snapshot.methods.second)} volume</th><th>GEH</th><th>Classification</th></tr></thead>
        <tbody>${snapshot.selectedCorridors.map((row) => `<tr><td>${esc(row.corridor)}</td><td>${esc(format(row.firstVolume))}</td><td>${esc(format(row.secondVolume))}</td><td>${esc(format(row.geh))}</td><td>${esc(titleize(row.classification))}</td></tr>`).join("")}</tbody>
      </table>` : `<p class="empty">No named corridors were selected by the planner. Aggregate agreement evidence remains included.</p>`}
      <p class="meta">Assignment profile ${esc(snapshot.assignmentProfileSha256)} · network settings ${esc(snapshot.networkSettingsSha256)} · network state ${esc(snapshot.networkStateSha256)}</p>
      <ul>${snapshot.mandatoryCaveats.map((caveat) => `<li>${esc(caveat)}</li>`).join("")}</ul>
    </article>`).join("")}
  </section>`;
}

function aerialOrthoMarkup(preview: ReportGenerationData["aerialOrthoPreview"]): string {
  if (!preview) return "";
  const { snapshot } = preview;
  const [west, south, east, north] = snapshot.bounds;
  return `<section id="held-orthophoto-evidence">
    <h2 class="section-title">Aerial image</h2>
    <figure class="geo-figure">
      <img src="${esc(preview.imageSrc)}" alt="Frozen orthophoto preview from ${esc(snapshot.missionTitle)}" style="display:block;width:100%;height:auto;max-height:620px;object-fit:contain;border-radius:18px;background:#eef2f3" />
      <figcaption><p><strong>${esc(snapshot.missionTitle)}</strong></p><p>${esc(snapshot.caveat)}</p></figcaption>
    </figure>
    <dl class="facts" style="margin-top:16px">
      <div><dt>Mission</dt><dd>${esc(snapshot.missionTitle)}</dd></div>
      <div><dt>Captured</dt><dd>${esc(snapshot.collectedAt ? formatDateTime(snapshot.collectedAt) : "Not recorded")}</dd></div>
      <div><dt>Held</dt><dd>${esc(snapshot.heldAt ? formatDateTime(snapshot.heldAt) : "Not recorded")}</dd></div>
      <div><dt>Frozen into packet</dt><dd>${esc(formatDateTime(snapshot.frozenAt))}</dd></div>
      <div><dt>Resolution</dt><dd>${snapshot.pixelSizeM === null ? "Not recorded" : `${esc(snapshot.pixelSizeM.toLocaleString("en-US"))} m/pixel`}</dd></div>
      <div><dt>Map placement</dt><dd>${esc(`${west}, ${south}, ${east}, ${north}`)}</dd></div>
      <div><dt>Native CRS</dt><dd>${esc(snapshot.nativeCrs ?? "Not recorded")}</dd></div>
      <div><dt>Source SHA-256</dt><dd style="overflow-wrap:anywhere;font-size:12px">${esc(snapshot.sourceChecksumSha256)}</dd></div>
      <div><dt>Frozen SHA-256</dt><dd style="overflow-wrap:anywhere;font-size:12px">${esc(snapshot.frozenChecksumSha256)}</dd></div>
    </dl>
  </section>`;
}

function scenarioBasisMarkup(data: ReportGenerationData): string {
  if (data.scenarioSetLinks.length === 0) {
    return "";
  }

  return `<section>
    <h2 class="section-title">Scenario basis</h2>
    <p>This packet includes scenario provenance derived from report-linked runs and scenario entries.</p>
    <div class="metrics-stack">
      ${data.scenarioSetLinks
        .map((link) => {
          const matchedEntries = link.matchedEntries
            .map((entry) => {
              const runMeta = [entry.attachedRunTitle, entry.runCreatedAt ? `Run ${formatDateTime(entry.runCreatedAt)}` : null]
                .filter(Boolean)
                .join(" • ");

              return `<li>
                <strong>${esc(entry.label)}</strong>
                <p>${esc(titleize(entry.entryType))} • ${esc(entry.comparisonLabel)}</p>
                ${runMeta ? `<span class="meta">${esc(runMeta)}</span>` : ""}
              </li>`;
            })
            .join("");

          const snapshotMeta = [
            link.scenarioSetUpdatedAt ? `Scenario set updated ${formatDateTime(link.scenarioSetUpdatedAt)}` : null,
            link.latestMatchedEntryUpdatedAt ? `Matched entries updated ${formatDateTime(link.latestMatchedEntryUpdatedAt)}` : null,
            link.sharedSpine?.latestIndicatorSnapshotAt
              ? `Indicators updated ${formatDateTime(link.sharedSpine.latestIndicatorSnapshotAt)}`
              : null,
            link.sharedSpine?.latestComparisonSnapshotUpdatedAt
              ? `Comparisons updated ${formatDateTime(link.sharedSpine.latestComparisonSnapshotUpdatedAt)}`
              : null,
          ]
            .filter(Boolean)
            .join(" • ");

          const sharedSpineMeta = link.sharedSpine
            ? link.sharedSpine.schemaPending
              ? "Shared scenario spine schema pending at generation"
              : `${link.sharedSpine.assumptionSetCount} assumption set${link.sharedSpine.assumptionSetCount === 1 ? "" : "s"} • ${link.sharedSpine.dataPackageCount} data package${link.sharedSpine.dataPackageCount === 1 ? "" : "s"} • ${link.sharedSpine.indicatorSnapshotCount} indicator snapshot${link.sharedSpine.indicatorSnapshotCount === 1 ? "" : "s"} • ${link.sharedSpine.comparisonSnapshotCount} comparison snapshot${link.sharedSpine.comparisonSnapshotCount === 1 ? "" : "s"}`
            : null;

          const comparisonSnapshotsMarkup = (link.comparisonSnapshots ?? []).length > 0
            ? `<ul class="record-list" style="margin-top: 12px;">
                ${(link.comparisonSnapshots ?? [])
                  .slice(0, 3)
                  .map(
                    (snapshot) => {
                      const sourceContext = snapshot.sourceContext;
                      return `<li>
                        <strong>${esc(snapshot.label)}</strong>
                        <p>${esc(titleize(snapshot.status))} • ${sourceContext?.pairingLabel ? esc(sourceContext.pairingLabel) : snapshot.candidateEntryLabel ? `${esc(snapshot.candidateEntryLabel)} vs ${esc(link.baselineLabel ?? "Baseline")}` : "Saved comparison"}</p>
                        <span class="meta">${snapshot.indicatorDeltaCount} indicator delta${snapshot.indicatorDeltaCount === 1 ? "" : "s"}${snapshot.updatedAt ? ` • Updated ${esc(formatDateTime(snapshot.updatedAt))}` : ""}</span>
                        ${sourceContext?.caveatSummary ? `<p class="meta">${esc(sourceContext.caveatSummary)}</p>` : ""}
                        ${sourceContext?.exportReadiness ? `<p class="meta">${esc(sourceContext.exportReadiness)}</p>` : ""}
                      </li>`;
                    }
                  )
                  .join("")}
              </ul>`
            : "";

          return `<article class="metric-card">
            <h3>${esc(link.scenarioSetTitle)}</h3>
            <p>Comparison posture: <strong>${esc(link.comparisonSummary.label)}</strong></p>
            <p>Baseline: <strong>${esc(link.baselineLabel ?? "Not set")}</strong>${
              link.baselineRunTitle ? ` • ${esc(link.baselineRunTitle)}` : ""
            }</p>
            ${snapshotMeta ? `<p class="meta">${esc(snapshotMeta)}</p>` : ""}
            ${sharedSpineMeta ? `<p class="meta">${esc(sharedSpineMeta)}</p>` : ""}
            ${comparisonSnapshotsMarkup}
            ${appLinkParagraph(`/scenarios/${link.scenarioSetId}`, "Open scenario set")}
            <ul class="record-list" style="margin-top: 12px;">${matchedEntries}</ul>
          </article>`;
        })
        .join("")}
    </div>
  </section>`;
}

/** Grounding-stats line for one accepted narrative block. */
function acceptedNarrativeStatsLine(narrative: AcceptedSectionNarrative): string {
  return [
    `${narrative.groundedSentenceCount} of ${narrative.totalSentenceCount} draft sentences cited verifiable workspace facts`,
    narrative.operatorEdited ? "operator-edited before acceptance" : null,
    `model ${narrative.model}`,
    narrative.acceptedAt ? `accepted ${formatDateTime(narrative.acceptedAt)}` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" • ");
}

/**
 * The rendered form of one operator-accepted AI narrative block: the
 * disclosure label, a VISIBLE staleness notice when the underlying facts
 * moved after acceptance, the token-stripped prose, and the grounding stats.
 */
function acceptedNarrativeMarkup(narrative: AcceptedSectionNarrative): string {
  const paragraphs = narrative.bodyMarkdown
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .map((paragraph) => `<p>${esc(paragraph)}</p>`)
    .join("");

  return `<div class="ai-narrative" style="margin-top: 18px;">
    <p class="meta">${esc(AI_NARRATIVE_ACCEPTED_LABEL)}</p>
    ${
      narrative.stale
        ? `<div class="warning-box"><strong>Underlying data changed since acceptance.</strong><p>${esc(AI_NARRATIVE_STALE_NOTICE)}</p></div>`
        : ""
    }
    ${paragraphs}
    <p class="meta">${esc(acceptedNarrativeStatsLine(narrative))}</p>
  </div>`;
}

/**
 * The provenance/methods entry disclosing every AI-assisted block in the
 * packet with its grounding stats — reviewers see at a glance which sections
 * carry accepted narrative and how grounded each draft was.
 */
function acceptedNarrativeProvenanceMarkup(
  narratives: AcceptedSectionNarrative[],
  sections: ReportGenerationData["sections"]
): string {
  if (narratives.length === 0) {
    return "";
  }

  return `<div style="margin-top: 14px;">
    <strong>AI-assisted narrative blocks</strong>
    <p>${esc(AI_NARRATIVE_ACCEPTED_LABEL)} applies to ${narratives.length} section${narratives.length === 1 ? "" : "s"} in this packet. Each block was drafted against a numbered workspace fact list, validated sentence-by-sentence, and included only after operator acceptance.</p>
    <ul class="record-list">${narratives
      .map(
        (narrative) => `<li>
          <strong>${esc(sections.find((section) => section.section_key === narrative.sectionKey)?.title ?? titleize(narrative.sectionKey))}</strong>
          <p>${esc(acceptedNarrativeStatsLine(narrative))}${narrative.stale ? " • UNDERLYING DATA CHANGED SINCE ACCEPTANCE" : ""}</p>
        </li>`
      )
      .join("")}</ul>
  </div>`;
}

function sectionMarkup(sectionKey: string, data: ReportGenerationData): string {
  const scenarioSpineAggregate = buildScenarioSpineAggregate(data);

  if (sectionKey === "project_overview" || sectionKey === "cover_page") {
    return `<div class="two-col">
      <div>
        <h3>${esc(data.project.name)}</h3>
        <p>${esc(data.project.summary || "No project summary recorded yet.")}</p>
        ${fundingSnapshotMarkup(data.projectFundingSnapshot)}
      </div>
      <dl class="facts">
        <div><dt>Report type</dt><dd>${esc(formatReportTypeLabel(data.report.report_type))}</dd></div>
        <div><dt>Workspace</dt><dd>${esc(data.workspace?.name ?? "Unknown")}</dd></div>
        ${data.scenarioSetLinks.length > 0 ? `<div><dt>Based on</dt><dd>Project records and linked runs</dd></div>
        <div><dt>Scenario sets</dt><dd>${data.scenarioSetLinks.length}</dd></div>
        <div><dt>Scenario records</dt><dd>${scenarioRecordsText(scenarioSpineAggregate)}</dd></div>` : ""}
      </dl>
    </div>`;
  }

  if (sectionKey === "status_snapshot" || sectionKey === "executive_summary") {
    return `<div class="metrics-grid">
      <div><span class="metric-label">Project status</span><strong>${esc(titleize(data.project.status))}</strong></div>
      <div><span class="metric-label">Plan type</span><strong>${esc(titleize(data.project.plan_type))}</strong></div>
      <div><span class="metric-label">Delivery phase</span><strong>${esc(titleize(data.project.delivery_phase))}</strong></div>
      ${data.runs.length > 0 ? `<div><span class="metric-label">Linked runs</span><strong>${data.runs.length}</strong></div>` : ""}
    </div>
    ${data.projectFundingSnapshot ? `<div class="metrics-grid" style="margin-top: 14px;">
      <div><span class="metric-label">Funding posture</span><strong>${esc(data.projectFundingSnapshot.label)}</strong></div>
      <div><span class="metric-label">Committed awards</span><strong>${esc(formatCurrency(data.projectFundingSnapshot.committedFundingAmount))}${esc(releasedAtCloseoutAside(data.projectFundingSnapshot))}</strong></div>
      <div><span class="metric-label">Pipeline posture</span><strong>${esc(data.projectFundingSnapshot.pipelineLabel)}</strong></div>
      <div><span class="metric-label">Reimbursement</span><strong>${esc(data.projectFundingSnapshot.reimbursementLabel)}</strong></div>
    </div>` : ""}
    ${data.report.summary ? "" : `<p>${esc(data.project.summary || "No executive summary has been authored yet. This packet reflects current structured records and linked run evidence only.")}</p>`}
    ${engagementHandoffMarkup(data)}`;
  }

  if (sectionKey === PROJECT_GEOGRAPHY_SECTION_KEY) {
    return packetGeographyBodyMarkup(data);
  }

  if (sectionKey === PROJECT_SAFETY_SECTION_KEY) {
    return packetSafetyBodyMarkup(data);
  }




  if (sectionKey === "deliverables") {
    return listMarkup(data.deliverables, "No deliverables are attached yet.", data.projectRecordsSnapshot.deliverables.count);
  }

  if (sectionKey === "risks_issues") {
    return `<div class="two-col">
      <div>
        <h3>Risks</h3>
        ${listMarkup(data.risks, "No project risks recorded.", data.projectRecordsSnapshot.risks.count)}
      </div>
      <div>
        <h3>Issues</h3>
        ${listMarkup(data.issues, "No project issues recorded.", data.projectRecordsSnapshot.issues.count)}
      </div>
    </div>`;
  }

  if (sectionKey === "decisions_meetings" || sectionKey === "project_records_digest") {
    return `<div class="two-col">
      <div>
        <h3>Decisions</h3>
        ${listMarkup(data.decisions, "No project decisions recorded.", data.projectRecordsSnapshot.decisions.count, undefined, true)}
      </div>
      <div>
        <h3>Meetings</h3>
        ${listMarkup(data.meetings, "No project meetings recorded.", data.projectRecordsSnapshot.meetings.count, "latest meeting date first")}
      </div>
    </div>`;
  }

  if (sectionKey === "activity_timeline") {
    return timelineMarkup(data);
  }

  if (sectionKey === "run_summaries" || sectionKey === "analysis_summaries") {
    const guidedIds = new Set(data.guidedComparison?.payload.sources.map((source) => source.runId) ?? []);
    const citedModelRuns = (data.citedModelRuns ?? []).filter((run) => !guidedIds.has(run.id));
    const citedCountyRuns = data.citedCountyRuns ?? [];
    const runCards = [
      ...data.runs.map((run) => runMarkup(run)),
      ...citedModelRuns.map((run) => citedModelRunMarkup(run)),
      ...citedCountyRuns.map((run) => citedCountyRunMarkup(run)),
    ];

    return runCards.length > 0
      ? runCards.join("")
      : `<p class="empty">${guidedIds.size > 0
        ? "The runs in this report are in the saved baseline and build comparison below."
        : "No analysis runs are attached to this report yet."}</p>`;
  }

  if (sectionKey === "artifacts_context") {
    return runMapContextMarkup(data.runs);
  }

  if (sectionKey === "key_metrics") {
    return data.runs.length > 0
      ? `<div class="metrics-stack">${data.runs
          .map((run) => {
            const metrics = run.metrics ?? {};
            const metricsRows = [
              ["Overall score", scoreValueForPresentation(metrics, "overallScore") === null ? "Withheld" : `${scoreValueForPresentation(metrics, "overallScore")}/100`],
              ["Accessibility", scoreValueForPresentation(metrics, "accessibilityScore") === null ? "Withheld" : `${scoreValueForPresentation(metrics, "accessibilityScore")}/100`],
              ["Safety", scoreValueForPresentation(metrics, "safetyScore") === null ? "Withheld" : `${scoreValueForPresentation(metrics, "safetyScore")}/100`],
              ["Equity", scoreValueForPresentation(metrics, "equityScore") === null ? "Withheld" : `${scoreValueForPresentation(metrics, "equityScore")}/100`],
            ];
            const leftOut = accessibilityLeftOutNote(metrics);

            return `<article class="metric-card">
              <h3>${esc(run.title)}</h3>
              <dl class="facts">
                ${metricsRows
                  .map(
                    ([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`
                  )
                  .join("")}
              </dl>
              ${leftOut ? `<p class="meta">${esc(leftOut)}</p>` : ""}
            </article>`;
          })
          .join("")}</div>`
      : `<p class="empty">No linked analysis metrics are available.</p>`;
  }

  if (sectionKey === "methods_assumptions" || sectionKey === "assumptions_provenance" || sectionKey === "appendix_references") {
    const hasEvidence =
      data.runs.length > 0 ||
      data.scenarioSetLinks.length > 0 ||
      data.modelingEvidence.length > 0 ||
      (data.safetyEvidence?.length ?? 0) > 0 ||
      (data.engagement?.counts.totalItems ?? 0) > 0 ||
      Object.values(data.projectRecordsSnapshot).some((entry) => entry.count > 0) ||
      data.stageGateSnapshot.passCount > 0 ||
      data.stageGateSnapshot.holdCount > 0;
    // No "project last updated": the database moves that time whenever a linked record changes,
    // this report included, so it names the last generation and not a change a person made.
    return `<div class="warning-box">
      <strong>How to read this report</strong>
      <p>${hasEvidence
        ? "The cited records document the project as of the report date."
        : "This draft has no linked evidence to support a recommendation or decision."}</p>
      <p>Generated on ${esc(formatDateTime(data.generatedAt))}.</p>
      ${data.scenarioSetLinks.length > 0 ? `<p>Scenario sets linked: ${data.scenarioSetLinks.length}. Scenario records: ${scenarioRecordsText(scenarioSpineAggregate)}.</p>` : ""}
      ${(scenarioSpineAggregate.latestAssumptionSetUpdatedAt || scenarioSpineAggregate.latestDataPackageUpdatedAt || scenarioSpineAggregate.latestIndicatorSnapshotAt) ? `<p>Latest scenario records: ${scenarioSpineAggregate.latestAssumptionSetUpdatedAt ? `assumptions ${esc(formatDateTime(scenarioSpineAggregate.latestAssumptionSetUpdatedAt))}` : "assumptions unavailable"}${scenarioSpineAggregate.latestDataPackageUpdatedAt ? ` • packages ${esc(formatDateTime(scenarioSpineAggregate.latestDataPackageUpdatedAt))}` : ""}${scenarioSpineAggregate.latestIndicatorSnapshotAt ? ` • indicators ${esc(formatDateTime(scenarioSpineAggregate.latestIndicatorSnapshotAt))}` : ""}</p>` : ""}
      ${acceptedNarrativeProvenanceMarkup(data.acceptedNarratives ?? [], data.sections)}
    </div>`;
  }

  if (sectionKey === "engagement_summary") {
    return engagementSummaryMarkup(data);
  }

  return `<p class="empty">OpenPlan cannot print this section.</p>`;
}

/**
 * What people said, in their own words: the comments staff approved, under
 * their categories. Nothing when the comment text was not read.
 */
function engagementApprovedCommentsMarkup(data: EngagementMarkupContext): string {
  const approved = data.engagement?.approvedComments;
  if (!approved) return "";
  const staff = approved.staffNoteCount ?? 0;
  const other = (data.engagement?.counts.moderationQueue.approvedCount ?? 0) - approved.total - staff;
  const excluded = [
    staff ? `${plural(staff, "approved staff note is", "approved staff notes are")} not printed.` : "",
    other > 0 ? `${plural(other, "approved item has", "approved items have")} no public comment text available for this list.` : "",
  ].filter(Boolean).join(" ");
  if (approved.total === 0) {
    return `<h3 class="block-title">Approved comments</h3>
    <p class="empty">${excluded || "No comments have been approved yet."}</p>`;
  }

  const count =
    approved.printed < approved.total
      ? `The newest ${approved.printed} of ${approved.total} approved comments. Open the campaign to read the rest.`
      : `${plural(approved.total, "approved comment", "approved comments")}.`;
  return `<h3 class="block-title">Approved comments</h3>
    <p>${esc(count)}${excluded ? ` ${esc(excluded)}` : ""}</p>
    ${approved.groups
      .map(
        // The category's own total stays beside the number printed, so a
        // capped list never reads as everything people raised about it.
        (group) => `<h4>${esc(group.label)} (${
          group.comments.length < group.total ? `${group.comments.length} of ${group.total}` : group.total
        })</h4>
      ${
        group.comments.length > 0
          ? `<ul class="record-list">${group.comments
              .map(
                (comment) => `<li>
          ${comment.title ? `<strong>${esc(comment.title)}</strong>` : ""}
          <p class="comment-body">${esc(comment.body)}</p>
        </li>`
              )
              .join("")}</ul>`
          : ""
      }`
      )
      .join("")}`;
}

/**
 * The full engagement-summary section body. Shared verbatim between the
 * project packet (its `engagement_summary` section) and the campaign packet,
 * where the campaign is the report's target rather than an attachment.
 */
function engagementSummaryMarkup(data: EngagementMarkupContext): string {
    if (!data.engagement) {
      return `<p class="empty">No engagement campaign is configured for this report section.</p>`;
    }

    const { campaign, counts } = data.engagement;
    const categories = counts.categoryCounts.filter(category => category.categoryId !== null && category.count > 0);
    const sources = [...counts.sourceSummaries]
      .filter((source) => source.count > 0)
      .sort((left, right) => right.count - left.count);

    return `<div class="two-col">
      <div>
        <h3>${esc(campaign.title)}</h3>
        <p>${esc(campaign.summary || "No campaign summary recorded yet.")}</p>
        ${appLinkParagraph(`/engagement/${campaign.id}`, "Open engagement campaign")}
        ${campaign.share_token ? appLinkParagraph(`/engage/${campaign.share_token}`, "Open public engagement page") : ""}
        <div class="metrics-grid" style="margin-top: 14px;">
          <div><span class="metric-label">Campaign status</span><strong>${esc(titleize(campaign.status))}</strong></div>
          <div><span class="metric-label">Engagement type</span><strong>${esc(titleize(campaign.engagement_type))}</strong></div>
          <div><span class="metric-label">Total items</span><strong>${counts.totalItems}</strong></div>
          <div><span class="metric-label">Approved and categorized</span><strong>${counts.moderationQueue.readyForHandoffCount}</strong></div>
        </div>
      </div>
      <div>
        <h3>Review and locations</h3>
        <div class="metrics-grid">
          <div><span class="metric-label">Pending or flagged</span><strong>${counts.moderationQueue.actionableCount}</strong></div>
          <div><span class="metric-label">Uncategorized</span><strong>${counts.uncategorizedItems}</strong></div>
          <div><span class="metric-label">Share on the map</span><strong>${Math.round(
            counts.geographyCoverage.geolocatedShare * 100
          )}%</strong></div>
          <div><span class="metric-label">Recent activity</span><strong>${counts.recentActivity.count}</strong></div>
        </div>
        ${data.engagement.approvedComments ? "<p>Totals include staff records. The list below includes only approved public comments, with or without a category.</p>" : ""}
      </div>
    </div>
    ${engagementApprovedCommentsMarkup(data)}
    ${engagementTraceMarkup(data)}
    ${engagementSynthesisMarkup(data)}
    ${engagementHotspotsMarkup(data)}
    ${engagementRepresentativenessMarkup(data)}
    ${engagementSelfReportedDemographicsMarkup(data)}
    ${engagementJointRepresentativenessMarkup(data)}
    ${engagementHandoffMarkup(data)}
    <div class="two-col" style="margin-top: 18px;">
      <div>
        <h3>Categories</h3>
        ${
          categories.length > 0
            ? `<ul class="record-list">${categories
                .map(
                  (category) => `<li>
                    <strong>${esc(category.label)}</strong>
                    <p>${category.description ? esc(category.description) : "No description recorded."}</p>
                    <span class="meta">${category.count} total • ${category.approvedCount} approved • ${category.flaggedCount} flagged • ${category.pendingCount} pending</span>
                  </li>`
                )
                .join("")}</ul>`
            : `<p class="empty">No categorized engagement items are attached yet.</p>`
        }
      </div>
      <div>
        <h3>Sources</h3>
        ${
          sources.length > 0
            ? `<ul class="record-list">${sources
                .map(
                  (source) => `<li>
                    <strong>${esc(titleize(source.sourceType))}</strong>
                    <span class="meta">${source.count} items • ${source.geolocatedCount} on the map • ${source.flaggedCount} flagged</span>
                  </li>`
                )
                .join("")}</ul>`
            : `<p class="empty">No engagement items are attached yet.</p>`
        }
      </div>
    </div>`;
}

/**
 * On paper a heading, and up to two lines that introduce it, stay with the
 * first of what follows. A line that ends its box is left out: the rule would
 * reach past the box and tie it to the next one.
 */
export const KEEP_HEADINGS_WITH_CONTENT = `h1, h2, h3, h4, .eyebrow, :is(h1, h2, h3, h4) + p:not(:last-child), :is(h1, h2, h3, h4) + p + p:not(:last-child) { break-after: avoid; }`;

/**
 * The one report stylesheet, shared by the project and campaign builders so
 * both packet families stay visually coherent.
 *
 * Letter spacing stays under 0.1em: Poppler and most PDF readers start a new
 * word at a gap wider than a tenth of the font size, so wider tracking makes a
 * label read back as single letters and a search for it fails
 * (KI-2026-11-14-117). Table rows do not split across pages, so a long URL in
 * a cell prints, and copies, whole on one page. Cells are top-aligned and
 * padded: a one-line cell centered beside a two-line cell was read between
 * that cell's lines, and unpadded cells ran into each other.
 *
 * On paper a card, a list entry or a drawing stays on one page, and a heading
 * stays with what follows it. No rule forces a new page: the appendix once
 * did, and left a page holding one small box ahead of it.
 */
export const REPORT_DOCUMENT_STYLES = `
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body { margin: 0; background: #f3f0e8; color: #13222b; font-family: Georgia, "Times New Roman", serif; }
      main { overflow-wrap: anywhere; max-width: 1040px; margin: 0 auto; padding: 40px 24px 80px; }
      .hero { border: 1px solid rgba(19, 34, 43, 0.12); border-radius: 28px; padding: 32px; background: linear-gradient(180deg, #fefcf7, #f5efe3); box-shadow: 0 30px 70px rgba(19, 34, 43, 0.08); }
      .eyebrow { font: 600 11px/1.2 ui-sans-serif, system-ui, sans-serif; letter-spacing: 0.06em; text-transform: uppercase; color: #965c2a; }
      h1, h2, h3 { margin: 0; }
      h1 { margin-top: 12px; font-size: 42px; line-height: 1.05; }
      .hero p { max-width: 760px; font-size: 17px; line-height: 1.6; }
      section { margin-top: 24px; border: 1px solid rgba(19, 34, 43, 0.12); border-radius: 24px; padding: 24px; background: rgba(255, 255, 255, 0.8); }
      .section-title { margin-bottom: 16px; font-size: 24px; }
      .two-col { display: grid; gap: 20px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); }
      .facts, .metrics-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); }
      .facts div, .metrics-grid div, .transparency-item, .metric-card { border: 1px solid rgba(19, 34, 43, 0.1); border-radius: 18px; padding: 14px; background: #fffdf8; }
      dt, .metric-label, .meta { display: block; font: 600 11px/1.4 ui-sans-serif, system-ui, sans-serif; letter-spacing: 0.05em; text-transform: uppercase; color: #6d7479; }
      dd, strong { margin: 6px 0 0; font-size: 18px; }
      .record-list, .timeline { margin: 0; padding-left: 20px; display: grid; gap: 12px; }
      .record-list li, .timeline li { padding-left: 4px; }
      .run-card { border: 1px solid rgba(19, 34, 43, 0.12); border-radius: 22px; padding: 18px; background: #fffdf8; }
      .run-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 16px; align-items: flex-start; }
      .pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 6px 10px; font: 700 11px/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: 0.05em; text-transform: uppercase; }
      .pill-pass { background: #d8f3df; color: #15653a; }
      .pill-hold { background: #fde2d2; color: #9a3412; }
      .warning-box { border-radius: 18px; padding: 14px 16px; background: #fff3df; border: 1px solid rgba(150, 92, 42, 0.2); }
      .transparency-grid, .metrics-stack { display: grid; gap: 12px; margin-top: 14px; }
      .empty { color: #6d7479; font-style: italic; }
      .geo-figure { margin: 0; }
      .geo-svg { display: block; width: 100%; height: auto; border-radius: 18px; }
${PACKET_GEOGRAPHY_SVG_STYLES}
      .geo-figure figcaption { margin-top: 12px; font-size: 14px; line-height: 1.55; color: #3b4952; }
      .geo-figure figcaption p { margin: 6px 0 0; }
      .safety-network-map { margin: 14px 0; break-inside: avoid; }
      .safety-network-map figcaption { margin-top: 8px; font-size: 13px; line-height: 1.5; color: #3b4952; }
      ${KEEP_HEADINGS_WITH_CONTENT}
      tr, .countermeasure-note, figure, .facts div, .metrics-grid div, .transparency-item, .metric-card, .run-card, .warning-box, .record-list li, .timeline li { break-inside: avoid; }
      p, li { orphans: 3; widows: 3; }
      th, td { text-align: left; vertical-align: top; padding: 6px 8px; }
      table.wrap-cells { width: 100%; table-layout: fixed; }
      table.wrap-cells th, table.wrap-cells td { overflow-wrap: anywhere; }
      .list-status { display: block; margin: 2px 0; font-size: 14px; color: #3b4952; }
      .source-url, .source-line { overflow-wrap: anywhere; }
      .block-title { margin-top: 18px; }
      h4 { margin: 16px 0 8px; font-size: 16px; }
      .comment-areas { break-inside: avoid; margin-top: 18px; }
      .comment-body { margin: 4px 0 0; white-space: pre-line; }
      #records-appendix { font-size: 14px; line-height: 1.35; }
      #records-appendix h3 { margin: 10px 0 4px; font-size: 16px; }
      #records-appendix p { margin: 4px 0; font-size: inherit; }
      #records-appendix ul { gap: 4px; }
      .two-col, .facts { align-items: start; align-content: start; }
      @media print {
        main { padding: 0; }
        .hero, section { padding: 12px; margin-top: 10px; border-radius: 10px; }
        .hero { box-shadow: none; }
        h1 { font-size: 28px; }
        .hero p, p { margin: 6px 0; font-size: 11pt; line-height: 1.35; }
        .section-title { margin-bottom: 8px; font-size: 18px; }
        #records-appendix { font-size: 10pt; break-inside: avoid; }
        #project_overview, #cover_page { break-inside: avoid; }
        .facts, .metrics-grid, .two-col, .metrics-stack { gap: 8px; }
        .facts { margin: 0; }
        .facts div, .metrics-grid div, .metric-card, .warning-box { padding: 8px; border-radius: 8px; }
        dd, strong { font-size: 11pt; }
        .record-list, .timeline { display: block; }
        .record-list li, .timeline li { margin-bottom: 6px; }
      }
      @media screen and (max-width: 700px) {
        main { padding: 20px 14px 56px; }
        .hero, section { padding: 18px; }
        h1 { font-size: clamp(24px, 7.5vw, 34px); }
      }`;

/** Keep labels and values together in both exported report formats. */
function reportDocument(
  report: ReportGenerationData["report"],
  generatedAt: string,
  target: { project: ProjectRecord; runs: number } | { campaign: { id: string; title: string }; runs: number },
  body: string,
): string {
  const isProject = "project" in target;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(report.title)}</title>
    <style>${REPORT_DOCUMENT_STYLES}
    </style>
  </head>
  <body>
    <main>
      <header class="hero">
        <span class="eyebrow">OpenPlan Reports</span>
        <h1>${esc(report.title)}</h1>
        ${report.summary ? `<p>${esc(report.summary)}</p>` : ""}
        <dl class="facts" style="margin: 18px 0 0;">
          <div><dt>${isProject ? "Project" : "Engagement Campaign"}</dt><dd>${esc(isProject ? target.project.name : target.campaign.title)}</dd></div>
          <div><dt>Report Type</dt><dd>${esc(formatReportTypeLabel(report.report_type, isProject ? null : target.campaign.id))}</dd></div>
          <div><dt>Created</dt><dd>${esc(formatDateTime(report.created_at))}</dd></div>
          <div><dt>Generated</dt><dd>${esc(formatDateTime(generatedAt))}</dd></div>
          ${target.runs > 0 ? `<div><dt>${isProject ? "Linked Runs" : "Cited Runs"}</dt><dd>${target.runs}</dd></div>` : ""}
        </dl>
        ${isProject ? estimatedProjectCostMarkup(target.project) : ""}
      </header>
      ${body}
    </main>
  </body>
</html>`;
}

export function buildReportHtml(input: ReportGenerationData): string {
  return inReportTimeZone(input.timeZone, () => projectReportHtml(input));
}

function projectReportHtml(input: ReportGenerationData): string {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const data = { ...input, generatedAt };
  const enabledSections = data.sections
    .filter((section) => section.enabled)
    .sort((left, right) => left.sort_order - right.sort_order);
  const acceptedNarrativeBySection = new Map(
    (data.acceptedNarratives ?? []).map((narrative) => [
      narrative.sectionKey,
      acceptedNarrativeMarkup(narrative),
    ])
  );
  const evidenceChainSummary = buildEvidenceChainSummary({
    linkedRunCount: data.runs.length,
    scenarioSetLinks: data.scenarioSetLinks,
    projectRecordsSnapshot: data.projectRecordsSnapshot,
    engagementCampaignCurrent: data.engagement
      ? {
          status: data.engagement.campaign.status,
        }
      : null,
    engagementItemCount: data.engagement?.counts.totalItems ?? 0,
    engagementReadyForHandoffCount:
      data.engagement?.counts.moderationQueue.readyForHandoffCount ?? 0,
    stageGateSnapshot: data.stageGateSnapshot,
    modelingEvidenceCount: data.modelingEvidence.length,
    modelingEvidenceClaimStatuses: data.modelingEvidence
      .map((item) => item.evidence?.claimDecision?.claimStatus ?? null)
      .filter((status): status is NonNullable<typeof status> => Boolean(status)),
    safetyAcquisitionCount: data.safetyEvidence?.length ?? 0,
  });

  /**
   * Every project report opens with what a reader came for: the saved safety
   * action plan when there is one, then the project's own sections, then the
   * analysis evidence attached to the report. The OpenPlan records behind it
   * (evidence chain, readiness registry, stage-gate and project-record
   * snapshots, scenario basis) go in an appendix at the back. Safety action
   * plans moved first (KI-2026-11-14-304); on December 24, 2026 the same order
   * replaced the older one, which put those records ahead of every section, for
   * all project reports. The full supporting records stay in the saved metadata.
   */
  const projectGeography = projectGeographyMarkup(
    data,
    data.sections.some((section) => section.section_key === PROJECT_GEOGRAPHY_SECTION_KEY)
  );
  const sectionsMarkup = enabledSections
    .map(
      (section) => `<section id="${esc(section.section_key)}">
            <h2 class="section-title">${esc(section.title)}</h2>
            ${sectionMarkup(section.section_key, data)}
            ${acceptedNarrativeBySection.get(section.section_key) ?? ""}
          </section>`
    )
    .join("");
  const body = [
    safetyActionPlanMarkup(data.safetyActionPlan, data.safetyActionPlanSupport ?? null),
    projectGeography,
    sectionsMarkup,
    guidedComparisonReportMarkup(data.guidedComparison),
    modelingEvidenceMarkup(data.modelingEvidence),
    reportEvidenceDescriptorMarkup(data),
    dualDemandAgreementMarkup(data.dualDemandAgreementSnapshotsV1 ?? []),
    aerialOrthoMarkup(data.aerialOrthoPreview),
    recordsAppendixMarkup([
      evidenceChainMarkup(evidenceChainSummary),
      jurisdictionReadinessMarkup(data.jurisdictionReadiness),
      awardTermsMarkup(data.projectFundingSnapshot),
      stageGateProvenanceMarkup(data),
      projectRecordsProvenanceMarkup(data),
    ]),
    scenarioBasisMarkup(data),
  ].join("");
  return reportDocument(data.report, generatedAt, { project: data.project, runs: data.runs.length }, body);
}

/** Keep source links and checksums in the file. The full snapshots stay with the issued report. */
function recordsAppendixMarkup(blocks: readonly string[]): string {
  return `<section id="records-appendix">
    <h2 class="section-title">How this file was made</h2>
    ${blocks.join("")}
  </section>`;
}

/** One section of a campaign report, or null when it has nothing to print. */
function campaignSectionMarkup(sectionKey: string, data: CampaignReportGenerationData): string | null {
  const { campaign, counts } = data.engagement;
  const citedModelRuns = data.citedModelRuns ?? [];
  const citedCountyRuns = data.citedCountyRuns ?? [];

  if (sectionKey === "project_overview" || sectionKey === "cover_page") {
    return `<div class="two-col">
      <div>
        <h3>${esc(campaign.title)}</h3>
        <p>${esc(campaign.summary || "No campaign summary recorded yet.")}</p>
      </div>
      <dl class="facts">
        <div><dt>Report type</dt><dd>${esc(formatReportTypeLabel(data.report.report_type, campaign.id))}</dd></div>
        <div><dt>Workspace</dt><dd>${esc(data.workspace?.name ?? "Unknown")}</dd></div>
        <div><dt>Campaign status</dt><dd>${esc(titleize(campaign.status))}</dd></div>
        <div><dt>Engagement type</dt><dd>${esc(titleize(campaign.engagement_type))}</dd></div>
        <div><dt>Based on</dt><dd>Engagement records and cited runs</dd></div>
      </dl>
    </div>`;
  }

  if (sectionKey === "status_snapshot" || sectionKey === "executive_summary") {
    return `<div class="metrics-grid">
      <div><span class="metric-label">Campaign status</span><strong>${esc(titleize(campaign.status))}</strong></div>
      <div><span class="metric-label">Engagement type</span><strong>${esc(titleize(campaign.engagement_type))}</strong></div>
      <div><span class="metric-label">Total items</span><strong>${counts.totalItems}</strong></div>
      <div><span class="metric-label">Approved and categorized</span><strong>${counts.moderationQueue.readyForHandoffCount}</strong></div>
    </div>
    ${data.report.summary ? "" : `<p>${esc(campaign.summary || "No executive summary has been authored yet. This packet reflects current engagement records and cited run evidence only.")}</p>`}
    ${engagementHandoffMarkup(data)}`;
  }

  if (sectionKey === "engagement_summary") {
    return engagementSummaryMarkup(data);
  }

  // The run sections print only what was cited. With nothing cited they
  // answer null and the section is left out of the report.
  if (sectionKey === "run_summaries" || sectionKey === "analysis_summaries") {
    const runCards = [
      ...citedModelRuns.map((run) => citedModelRunMarkup(run)),
      ...citedCountyRuns.map((run) => citedCountyRunMarkup(run)),
    ];

    return runCards.length > 0 ? runCards.join("") : null;
  }

  if (sectionKey === "key_metrics") {
    const kpiCards = citedModelRuns
      .map((run) => {
        const kpiLine = compactModelRunKpiLine(run.result_summary_json);
        const leftOut = accessibilityLeftOutNote(run.result_summary_json);
        return kpiLine
          ? `<article class="metric-card">
              <h3>${esc(run.run_title)}</h3>
              <p>${esc(kpiLine)}</p>
              ${leftOut ? `<p class="meta">${esc(leftOut)}</p>` : ""}
            </article>`
          : null;
      })
      .filter((card): card is string => Boolean(card));

    return kpiCards.length > 0 ? `<div class="metrics-stack">${kpiCards.join("")}</div>` : null;
  }

  if (sectionKey === "methods_assumptions" || sectionKey === "assumptions_provenance" || sectionKey === "appendix_references") {
    return `<div class="warning-box">
      <strong>How to read this report</strong>
      <p>These comments describe the views of people who participated in this campaign.</p>
      <p>Generated on ${esc(formatDateTime(data.generatedAt))}. Campaign last updated ${esc(formatDateTime(campaign.updated_at))}.</p>
    </div>`;
  }

  return `<p class="empty">OpenPlan cannot print this section.</p>`;
}

/**
 * The sections a campaign report prints, in order. Sections that read a
 * project record are left out. What was heard is added to a list with no row
 * for it: a report made before campaigns had their own section list holds a
 * project's sections, and printed nothing anyone said. A row staff switched
 * off stays off.
 */
function campaignReportSections(
  sections: CampaignReportGenerationData["sections"]
): CampaignReportGenerationData["sections"] {
  const printed = sections
    .filter((section) => section.enabled && !CAMPAIGN_NOT_APPLICABLE_SECTION_KEYS.has(section.section_key))
    .sort((left, right) => left.sort_order - right.sort_order)
    .map((section) =>
      section.section_key === "project_overview" && section.title === "Project overview"
        ? { ...section, title: CAMPAIGN_OVERVIEW_SECTION_TITLE }
        : section
    );
  // Asked of the saved list, not the printed one: a row staff switched off is
  // gone from `printed`, and must not come back as though it were never there.
  if (!campaignReportAddsHeardSection(sections)) return printed;

  const heardAt = campaignHeardSectionIndex(printed.map((section) => section.section_key));
  const heard: CampaignReportGenerationData["sections"][number] = {
    id: CAMPAIGN_HEARD_SECTION_KEY,
    section_key: CAMPAIGN_HEARD_SECTION_KEY,
    title: CAMPAIGN_HEARD_SECTION_TITLE,
    enabled: true,
    sort_order: heardAt,
    config_json: null,
  };
  return [...printed.slice(0, heardAt), heard, ...printed.slice(heardAt)];
}

/**
 * The report for an engagement campaign. Same document shell and styles as
 * `buildReportHtml`, printing campaign records, what was heard and cited runs.
 */
export function buildCampaignReportHtml(input: CampaignReportGenerationData): string {
  return inReportTimeZone(input.timeZone, () => campaignReportHtml(input));
}

function campaignReportHtml(input: CampaignReportGenerationData): string {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const data = { ...input, generatedAt };
  const citedRunCount = (data.citedModelRuns?.length ?? 0) + (data.citedCountyRuns?.length ?? 0);

  const body = campaignReportSections(data.sections)
    .map((section) => {
      const markup = campaignSectionMarkup(section.section_key, data);
      return markup === null
        ? ""
        : `<section id="${esc(section.section_key)}">
        <h2 class="section-title">${esc(section.title)}</h2>
        ${markup}
      </section>`;
    })
    .join("");
  return reportDocument(data.report, generatedAt, { campaign: data.engagement.campaign, runs: citedRunCount }, body);
}
