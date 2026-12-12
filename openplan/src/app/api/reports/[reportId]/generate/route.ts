import { assertCompleteFundingRead } from "@/lib/grants/award-handoff";
import { persistSafetyPlanGeneration } from "@/lib/reports/safety-plan-persistence";
import { buildSafetyPlanSnapshot, readSafetyPlanEvidenceFence, type SafetyPlanFenceClient, type SafetyPlanSnapshot } from "@/lib/reports/safety-plan-snapshot";
import {
  buildSafetyPlanNetworkMap,
  buildSafetyPlanSupport,
  loadSafetyPlanSupportReads,
  safetyPlanEngagementInput,
  type SafetyPlanSupport,
} from "@/lib/reports/safety-plan-support";
import { corridorGeojsonSchema } from "@/lib/models/run-launch";
import { finishReportGeneration } from "@/lib/reports/generation-writeback";
import {
  loadSafetyCrashEvidence,
  readSafetyCrashEvidenceIngest,
  SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION,
  type SafetyCrashEvidence,
  type SafetyCrashEvidenceSupabaseLike,
} from "@/lib/safety/crash-evidence";
import {
  readSafetyKsiBounds,
  readSafetyKsiConcentrations,
  readSafetyKsiEquityTracts,
} from "@/lib/safety/ksi-concentrations";
import { CRASH_KSI_SEVERITIES } from "@/lib/safety/vocabulary";
import type { SafetyKsiConcentration, SafetyKsiEquityTract } from "@/lib/safety/client-types";
import {
  matchSafetyRoadIdentity,
  readCachedUsRoadContext,
  type SafetyRoadContextFeature,
} from "@/lib/safety/road-context";
import { loadUsTigerRoadContext, roadContextForFrozenPacket } from "@/lib/safety/us-road-context-adapter";
import { retainedCrashRoadProvider } from "@/lib/safety/road-provider";
import { readReportSafetyIngestSelections } from "@/lib/reports/safety-evidence-selection";
import {
  buildSafetyActionPlanSection,
  readReportSafetyActionPlan,
  type SafetyActionPlanSectionDraft,
} from "@/lib/reports/safety-action-plan";
import {
  buildHighInjuryNetworkForIngest,
  type HighInjuryNetworkSupabaseLike,
} from "@/lib/safety/high-injury-network-loader";
import { ACS_YEAR } from "@/lib/data-sources/census";
import { NextRequest, NextResponse } from "next/server";
import { generateSafetyComparison, safetyComparisonGenerateSchema } from "@/lib/reports/safety-comparison-server";
import { readGuidedComparisonSelection, includeGuidedScenarioBasis, type GuidedComparisonSelectionV1 } from "@/lib/reports/guided-comparison";
import { verifyGuidedComparisonReport } from "@/lib/reports/guided-comparison-server";
import { z } from "zod";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { checkWorkspaceStorageRoom, workspaceStorageRefusal } from "@/lib/workspaces/storage-quota";
import { assistantActionAuditIdentity, recordAssistantActionExecution } from "@/lib/observability/action-audit";
import { verifyAssistantActionApproval } from "@/lib/assistant/action-approval-server";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import {
  checkMonthlyRunCap,
  isRunCapExceeded,
  isRunCapLookupError,
  RUN_WEIGHTS,
} from "@/lib/config/run-cap";
import { buildSourceTransparency } from "@/lib/analysis/source-transparency";
import { evaluateReportArtifactGate } from "@/lib/stage-gates/report-artifacts";
import {
  buildRtpCycleExportInput,
  classifyModelingEvidenceReadFailure,
  loadReportModelingEvidence,
  renderRtpExportDocumentHtml,
  RTP_EXPORT_CYCLE_COLUMNS,
  type RtpExportInputCycleRow,
} from "@/lib/rtp/export-input";
import {
  buildProjectFundingProfileScan,
  buildProjectFundingSnapshot,
  buildProjectFundingStackSummary,
} from "@/lib/projects/funding";
import { getRtpPacketPresetAlignment } from "@/lib/reports/catalog";
import {
  looksLikePendingStageGateProjectScope,
  PROJECT_STAGE_GATE_DECISION_COLUMNS,
  type ProjectStageGateDecisionRow,
} from "@/lib/stage-gates/decision-queries";
import { STAGE_GATE_BINDING_WORKSPACE_COLUMNS } from "@/lib/stage-gates/rebind";
import { resolveBoundStageGateTemplate } from "@/lib/stage-gates/bound-template";
import {
  buildProjectStageGateSnapshot,
  buildProjectStageGateSummary,
} from "@/lib/stage-gates/summary";
import {
  buildReportEngagementSummary,
  buildReportEngagementSynthesis,
  extractEngagementHandoffProvenance,
  extractEngagementCampaignId,
  type ReportEngagementItemRecord,
} from "@/lib/reports/engagement";
import { loadReportEngagementTrace } from "@/lib/reports/engagement-trace";
import { readEveryPage } from "@/lib/supabase/paged-read";
import {
  buildCampaignReportHtml,
  buildReportHtml,
  CAMPAIGN_NOT_APPLICABLE_SECTION_KEYS,
} from "@/lib/reports/html";
import { renderReportPdf, type ReportPdfEngine } from "@/lib/reports/pdf";
import { buildEvidenceChainSummary } from "@/lib/reports/evidence-chain";
import { loadSentimentHotspots, negativeItemIdsFromSyntheses } from "@/lib/engagement/hotspots";
import { loadSelfReportedDemographicsSource } from "@/lib/engagement/demographics";
import type { EngagementSynthesis } from "@/lib/engagement/ai-synthesis";
import type { CampaignRepresentativeness } from "@/lib/engagement/representativeness";
import {
  loadReportScenarioSetLinks,
  type ReportScenarioSupabaseLike,
} from "@/lib/reports/scenario-provenance";
import {
  extractReportModelingEvidenceClaimStatuses,
  summarizeReportModelingEvidenceForMetadata,
} from "@/lib/reports/modeling-evidence";
import {
  buildAcceptedSectionNarratives,
  buildReportSectionFacts,
  factsHash,
  type ReportSectionFactsInput,
  type ReportSectionFactsRun,
} from "@/lib/reports/narrative-drafts";
import {
  buildReportAerialEvidenceReadFailureContext,
  buildReportAerialEvidenceSourceContext,
} from "@/lib/reports/aerial-source-context";
// Aerial rows are loaded through the aerial module's own provider, never a raw
// `.from("aerial_missions")` here — see the separability boundary in
// `src/lib/aerial/public.ts`.
import { loadAerialSourceContextRowsForProject } from "@/lib/aerial/queries";
import type { ReportCitedCountyRun, ReportCitedModelRun } from "@/lib/reports/html";
import { withCitedModelRunClaimTiers } from "@/lib/reports/run-citations";
import {
  freezeReportDualDemandAgreements,
  loadReportDualDemandAgreements,
  readAgreementCorridorSelections,
  validateAgreementCorridorSelections,
} from "@/lib/reports/dual-demand-agreement";
import { readReportAerialOrthoSelections, reportAerialOrthoPreviewHref } from "@/lib/reports/aerial-ortho-evidence";
import { freezeSelectedReportAerialOrtho } from "@/lib/reports/aerial-ortho-evidence-server";
import { looksLikePendingSchema, readPendingSchemaMissingColumn } from "@/lib/supabase/pending-schema";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import {
  PROJECT_PLACE_COLUMN_NAMES,
  placeOfRecordFromProject,
  type ProjectPlaceRow,
} from "@/lib/projects/project-place";
import type {
  PacketGeographyCorridor,
  PacketGeographyReadState,
} from "@/lib/reports/geography-figure";
import { buildProjectJurisdictionReadinessExportPayload } from "@/lib/jurisdiction-readiness/payload";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { buildReportProjectJurisdictionSchemaPendingPayload } from "@/lib/reports/project-jurisdiction";

const PACKET_PROJECT_OPTIONAL_COLUMN_GROUPS = [
  { kind: "jurisdiction", columns: ["jurisdiction_context"] },
  { kind: "geography", columns: PROJECT_PLACE_COLUMN_NAMES },
  { kind: "estimate", columns: ["estimated_cost_amount", "estimated_cost_currency", "estimated_cost_basis_year", "estimated_cost_source_document_id"] },
  { kind: "site", columns: ["latitude", "longitude"] },
] as const;
// Keep the initial projection literal so the source guard checks every column.
// Route tests pin parity with the four independently removable groups above.
const PACKET_PROJECT_COLUMNS = "id, workspace_id, name, summary, status, plan_type, delivery_phase, created_at, updated_at, jurisdiction_context, place_source, place_kind, place_ref, place_label, place_country_code, place_subdivision_code, place_min_lon, place_min_lat, place_max_lon, place_max_lat, place_geometry_geojson, place_set_at, estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year, estimated_cost_source_document_id, latitude, longitude";

/**
 * A read whose ABSENCE is honest when the schema is genuinely not there: no
 * table means no rows, so substituting the empty fallback states nothing the
 * deployment has not established.
 *
 * THE `Unexpected table:` BRANCH IS GONE, and its removal is the point. That
 * phrasing is not a database message — it is the string this route's own test
 * harness throws for a table its `from()` double does not know about
 * (`throw new Error(\`Unexpected table: ${table}\`)`). Production code was
 * classifying a TEST FIXTURE'S wording as a benign absence, which had two costs:
 * any real thrown error containing that phrase would have been laundered into an
 * empty result, and — the one that actually bit — the accepted-narrative read
 * (`document_narrative_drafts`) was never mocked at all, so every test in this
 * file exercised it as "no accepted narratives" while believing it had exercised
 * the feature. A harness that cannot fail a named read proves nothing about the
 * failure path, and this branch is what made that harness impossible.
 *
 * The remaining classification is `looksLikePendingSchema` alone. Its widening
 * (see `src/lib/supabase/pending-schema.ts`) does reach this wrapper: a missing
 * TABLE now classifies here where the older reports-route pattern only matched a
 * missing column. That direction is accepted for the reads still routed through
 * here — a missing table means the rows genuinely do not exist — but it is NOT
 * accepted for anything the packet TOTALS or COUNTS. Those reads were moved off
 * this wrapper below and refuse instead, because a total is a number a reader
 * cannot see a gap in.
 */
/**
 * The project's site point, when it has one that is usable.
 *
 * `latitude`/`longitude` are NUMERIC in Postgres and reach an untyped client as
 * either a number or a string depending on driver plumbing — the same
 * normalisation `/api/map-features/projects` does, for the same reason. An
 * out-of-range or unparseable value yields NO point rather than a point in the
 * wrong hemisphere.
 */
/**
 * The project row as this route reads it: the packet fields, the place columns,
 * and the site point. The place half is `Partial` because a pre-20260728000009
 * database answers the narrow re-query, which carries none of it.
 */
type PacketProjectRow = {
  jurisdiction_context?: unknown;
  id: string;
  workspace_id: string;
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
  latitude?: unknown;
  longitude?: unknown;
} & Partial<ProjectPlaceRow>;

function packetGeographyMarker(
  row: unknown
): { latitude: number; longitude: number } | null {
  const project = row as { latitude?: unknown; longitude?: unknown } | null;
  const toNumber = (value: unknown): number | null => {
    const parsed =
      typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : NaN;
    return Number.isFinite(parsed) ? parsed : null;
  };

  const latitude = toNumber(project?.latitude);
  const longitude = toNumber(project?.longitude);
  if (latitude === null || longitude === null) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

async function safeOptionalQuery<T>(
  run: () => PromiseLike<{ data: T; error: { message: string; code?: string | null } | null }>,
  fallbackData: T
) {
  try {
    const result = await run();
    if (result.error && looksLikePendingSchema(result.error.message)) {
      return { data: fallbackData, error: null };
    }

    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (looksLikePendingSchema(message)) {
      return { data: fallbackData, error: null };
    }

    throw error;
  }
}

type EngagementItemsReadError = { message: string; code?: string | null };

/**
 * Every comment on one campaign, for a packet's engagement counts, or an error.
 *
 * PostgREST caps a response at `max_rows` (1,000 here) with `error = null`, so
 * the single read this replaces counted a campaign with more than 1,000
 * comments as 1,000 in a published packet, with nothing looking wrong. Both packet
 * paths read through here. An unfinished read comes back as an error so the
 * callers' existing refusal covers it: a packet that cannot count every comment
 * is not generated. The `id` tiebreak makes the order total across pages.
 */
async function readEveryReportEngagementItem(
  supabase: Awaited<ReturnType<typeof createClient>>,
  campaignId: string
): Promise<{ data: ReportEngagementItemRecord[] | null; error: EngagementItemsReadError | null }> {
  const read = await readEveryPage<ReportEngagementItemRecord, EngagementItemsReadError>(
    (from, toInclusive) =>
      supabase
        .from("engagement_items")
        .select(
          "id, campaign_id, category_id, title, status, source_type, latitude, longitude, moderation_notes, created_at, updated_at"
        )
        .eq("campaign_id", campaignId)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, toInclusive) as PromiseLike<{
        data: ReportEngagementItemRecord[] | null;
        error: EngagementItemsReadError | null;
      }>
  );

  if (read.complete) return { data: read.rows, error: null };
  return {
    data: null,
    error: read.error ?? {
      message: "the engagement comment read could not be completed, so any count from it would understate participation",
      code: null,
    },
  };
}

const paramsSchema = z.object({
  reportId: z.string().uuid(),
});

const REPORT_GENERATE_MAX_BODY_BYTES = BODY_LIMITS.documentJson;

const generateSchema = z.object({
  format: z.enum(["html", "pdf"]).default("html"),
});

type RouteContext = {
  params: Promise<{ reportId: string }>;
};

type ProjectRecordSnapshotEntry = {
  count: number;
  latestTitle: string | null;
  latestAt: string | null;
};

type FundingSourceContextReadinessStatus = "ready" | "attention" | "blocked";

const FUNDING_SOURCE_CONTEXT_OPERATOR_CAVEAT =
  "Operator review required. This funding/source-context scan supports planning packet review only; it is not legal compliance automation, award prediction, or autonomous approval.";



type ArtifactHistoryEntry = {
  artifactId: string;
  artifactKind: string;
  generatedAt: string;
  generatedBy: string;
  generationMode: string;
  sourceContextSummary: {
    reportOrigin: string | null;
    reportReason: string | null;
    linkedRunCount: number | null;
    modelingEvidenceCount: number | null;
    engagementItemCount: number | null;
  };
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const REPORT_ARTIFACT_BUCKET = "report-artifacts";

/**
 * Refuse with the planner-facing storage message when the workspace has no
 * room for `incomingBytes` more (0: refuse only a workspace already at its
 * limit). Returns null when there is room.
 */
async function refuseWhenReportStorageFull(input: {
  serviceSupabase: ReturnType<typeof createServiceRoleClient>;
  audit: ReturnType<typeof createApiAuditLogger>;
  reportId: string;
  workspaceId: string;
  incomingBytes: number;
}): Promise<NextResponse | null> {
  const room = await checkWorkspaceStorageRoom(input.serviceSupabase, input.workspaceId, input.incomingBytes);
  if (room.status === "room") return null;
  input.audit.warn("report_artifact_storage_refused", {
    reportId: input.reportId,
    workspaceId: input.workspaceId,
    incomingBytes: input.incomingBytes,
    status: room.status,
    ...(room.status === "full"
      ? { usedBytes: room.usedBytes, quotaBytes: room.quotaBytes }
      : { detail: room.detail }),
  });
  return workspaceStorageRefusal(room);
}

/**
 * Store one generated report file after checking the workspace storage limit.
 *
 * Writes with the service role: members have no direct INSERT on
 * report-artifacts (migration 20261017000013), so this route, which has
 * already checked the caller's report.generate role, is the only way a
 * generated file gets there. Returns null once stored, or the response to send.
 */
async function storeReportArtifactFile(input: {
  serviceSupabase: ReturnType<typeof createServiceRoleClient>;
  audit: ReturnType<typeof createApiAuditLogger>;
  reportId: string;
  workspaceId: string;
  storagePath: string;
  bytes: Buffer;
  contentType: "application/pdf" | "text/html";
}): Promise<NextResponse | null> {
  const refusal = await refuseWhenReportStorageFull({ ...input, incomingBytes: input.bytes.byteLength });
  if (refusal) return refusal;
  const { error: uploadError } = await input.serviceSupabase.storage
    .from(REPORT_ARTIFACT_BUCKET)
    .upload(input.storagePath, input.bytes, { contentType: input.contentType, upsert: false });
  if (!uploadError) return null;
  const pdf = input.contentType === "application/pdf";
  input.audit.error(pdf ? "report_pdf_upload_failed" : "report_html_upload_failed", {
    reportId: input.reportId,
    message: uploadError.message,
  });
  return NextResponse.json(
    { error: pdf ? "Failed to upload PDF artifact" : "Failed to upload HTML artifact" },
    { status: 500 }
  );
}

function buildArtifactHistoryEntry(input: {
  artifactId: string;
  artifactKind: string;
  generatedAt: string;
  generatedBy: string;
  generationMode: string;
  sourceContext: Record<string, unknown>;
}): ArtifactHistoryEntry {
  const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const stringOrNull = (value: unknown) => (typeof value === "string" && value.trim().length > 0 ? value : null);

  return {
    artifactId: input.artifactId,
    artifactKind: input.artifactKind,
    generatedAt: input.generatedAt,
    generatedBy: input.generatedBy,
    generationMode: input.generationMode,
    sourceContextSummary: {
      reportOrigin: stringOrNull(input.sourceContext.reportOrigin),
      reportReason: stringOrNull(input.sourceContext.reportReason),
      linkedRunCount: numberOrNull(input.sourceContext.linkedRunCount),
      modelingEvidenceCount: numberOrNull(input.sourceContext.modelingEvidenceCount),
      engagementItemCount: numberOrNull(input.sourceContext.engagementItemCount),
    },
  };
}

function appendArtifactHistory(metadata: unknown, entry: ArtifactHistoryEntry) {
  const metadataRecord = asRecord(metadata) ?? {};
  const existingHistory = Array.isArray(metadataRecord.artifactHistory)
    ? metadataRecord.artifactHistory.filter((item) => asRecord(item))
    : [];

  return {
    ...metadataRecord,
    artifactHistory: [...existingHistory, entry].slice(-10),
  };
}

function maxTimestamp(values: Array<string | null | undefined>) {
  const timestamps = values
    .map((value) => (value ? new Date(value).getTime() : Number.NaN))
    .filter((value) => Number.isFinite(value));

  if (timestamps.length === 0) {
    return null;
  }

  return new Date(Math.max(...timestamps)).toISOString();
}

function buildProjectRecordSnapshot(entries: {
  deliverables: Array<{ title: string; due_date: string | null; created_at: string }>;
  risks: Array<{ title: string; created_at: string }>;
  issues: Array<{ title: string; created_at: string }>;
  decisions: Array<{ title: string; decided_at: string | null; created_at: string }>;
  meetings: Array<{ title: string; meeting_at: string | null; created_at: string }>;
}) {
  const buildEntry = <T extends { title: string; created_at: string }>(
    items: T[],
    getAt: (item: T) => string | null
  ): ProjectRecordSnapshotEntry => ({
    count: items.length,
    latestTitle: items[0]?.title ?? null,
    latestAt: items[0] ? getAt(items[0]) : null,
  });

  return {
    deliverables: buildEntry(entries.deliverables, (item) => item.due_date ?? item.created_at),
    risks: buildEntry(entries.risks, (item) => item.created_at),
    issues: buildEntry(entries.issues, (item) => item.created_at),
    decisions: buildEntry(entries.decisions, (item) => item.decided_at ?? item.created_at),
    meetings: buildEntry(entries.meetings, (item) => item.meeting_at ?? item.created_at),
  };
}

function hasReadyScenarioComparisonEvidence(
  scenarioSetLinks: Array<{
    comparisonSummary?: { readyAlternatives?: number } | null;
    matchedEntries?: Array<{ comparisonReady?: boolean }> | null;
    comparisonSnapshots?: Array<{ status?: string; sourceContext?: { exportReady?: boolean } | null }> | null;
  }>
) {
  return scenarioSetLinks.some((link) => {
    if ((link.comparisonSummary?.readyAlternatives ?? 0) > 0) {
      return true;
    }

    if ((link.matchedEntries ?? []).some((entry) => entry.comparisonReady === true)) {
      return true;
    }

    return (link.comparisonSnapshots ?? []).some(
      (snapshot) => snapshot.status === "ready" || snapshot.sourceContext?.exportReady === true
    );
  });
}

function buildFundingSourceContextReadiness(input: {
  hasComparisonEvidence: boolean;
  linkedRunCount: number;
  modelingEvidenceCount: number;
  engagementReadyForHandoffCount: number;
  stageGateHoldCount?: number;
  fundingScanStatus?: string | null;
}) {
  const stageGateHoldCount = input.stageGateHoldCount ?? 0;
  const sourceEvidenceCount =
    (input.hasComparisonEvidence ? 1 : 0) +
    input.linkedRunCount +
    input.modelingEvidenceCount +
    input.engagementReadyForHandoffCount;
  const fundingBlocked = input.fundingScanStatus === "blocked" || input.fundingScanStatus === "not_started";

  let status: FundingSourceContextReadinessStatus = "ready";
  let label = "Funding source context ready for operator review";
  let detail =
    "Generation captured funding posture together with linked analysis, scenario, engagement, and governance context for a supervised review packet.";

  if (fundingBlocked || stageGateHoldCount > 0) {
    status = "blocked";
    label = "Funding source context has review blockers";
    detail =
      "Generation captured the funding scan, but unresolved funding setup or governance holds must be reviewed before relying on the packet outside OpenPlan.";
  } else if (sourceEvidenceCount === 0 || input.fundingScanStatus === "attention") {
    status = "attention";
    label = "Funding source context needs operator review";
    detail =
      "Generation captured the funding scan, but source context is incomplete or mixed; keep grant and RTP language provisional until an operator reviews the basis.";
  }

  return {
    capturedAt: new Date().toISOString(),
    status,
    label,
    detail,
    hasComparisonEvidence: input.hasComparisonEvidence,
    linkedRunCount: input.linkedRunCount,
    modelingEvidenceCount: input.modelingEvidenceCount,
    engagementReadyForHandoffCount: input.engagementReadyForHandoffCount,
    stageGateHoldCount,
    fundingScanStatus: input.fundingScanStatus ?? null,
    operatorReviewCaveat: FUNDING_SOURCE_CONTEXT_OPERATOR_CAVEAT,
  };
}

export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("reports.generate", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);

    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid report id" }, { status: 400 });
    }

    const bodyRead = await readJsonWithLimit(request, REPORT_GENERATE_MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      audit.warn("request_body_too_large", {
        reportId: parsedParams.data.reportId,
        byteLength: bodyRead.byteLength,
        maxBytes: REPORT_GENERATE_MAX_BODY_BYTES,
      });
      return bodyRead.response;
    }

    const payload = bodyRead.data ?? {};
    if (payload && typeof payload === "object" && "safetyComparison" in payload) {
      const comparison = z.object({ safetyComparison: safetyComparisonGenerateSchema }).strict().safeParse(payload);
      if (!comparison.success) return NextResponse.json({ error: "Use an exclusive Safety comparison generation command", outcome: "refused" }, { status: 400 });
      return generateSafetyComparison(request, parsedParams.data.reportId, comparison.data.safetyComparison);
    }
    const parsed = generateSchema.safeParse(payload);

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid generation request" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let reportLookupResult = await supabase
      .from("reports")
      .select("id, workspace_id, project_id, rtp_cycle_id, engagement_campaign_id, modeling_county_run_id, title, summary, report_type, status, created_at, updated_at, generated_at, metadata_json")
      .eq("id", parsedParams.data.reportId)
      .maybeSingle();

    if (reportLookupResult.error && looksLikePendingSchema(reportLookupResult.error.message)) {
      // The campaign-target column (migration 20260727000008) is the newest;
      // retry without it before falling back to the oldest column set.
      reportLookupResult = await supabase
        .from("reports")
        .select("id, workspace_id, project_id, rtp_cycle_id, modeling_county_run_id, title, summary, report_type, status, created_at, updated_at, generated_at, metadata_json")
        .eq("id", parsedParams.data.reportId)
        .maybeSingle();
    }

    if (reportLookupResult.error && looksLikePendingSchema(reportLookupResult.error.message)) {
      // Evidence selection must remain readable even on the oldest projection.
      // A missing metadata column fails this read instead of discarding a seal.
      reportLookupResult = await supabase
        .from("reports")
        .select("id, workspace_id, project_id, rtp_cycle_id, title, summary, report_type, status, created_at, updated_at, generated_at, metadata_json")
        .eq("id", parsedParams.data.reportId)
        .maybeSingle();
    }

    const { data: report, error: reportError } = reportLookupResult;

    if (reportError) {
      audit.error("report_lookup_failed", {
        reportId: parsedParams.data.reportId,
        message: reportError.message,
        code: reportError.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify report" }, { status: 500 });
    }

    if (!report) {
      return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }

    if (report.metadata_json?.safetyComparisonV2 !== undefined) {
      return NextResponse.json({ error: "Generate this frozen Safety comparison through its explicit revision command. Legacy generation is unavailable." }, { status: 422 });
    }

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("workspace_id", report.workspace_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (membershipError) {
      audit.error("membership_lookup_failed", {
        reportId: report.id,
        userId: user.id,
        message: membershipError.message,
        code: membershipError.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify workspace access" }, { status: 500 });
    }

    if (!membership || !canAccessWorkspaceAction("report.generate", membership.role)) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    // The workspace billing lookup that stood here is gone with the plan
    // concept: report generation is free, so there was nothing for it to
    // decide and it cost a round trip on every export.
    const runCap = await checkMonthlyRunCap(supabase, {
      workspaceId: report.workspace_id,
      tableName: "runs",
      weight: RUN_WEIGHTS.DEFAULT,
    });

    if (isRunCapLookupError(runCap)) {
      audit.error("run_cap_count_failed", {
        workspaceId: report.workspace_id,
        userId: user.id,
        message: runCap.message,
        code: runCap.code,
      });
      return NextResponse.json({ error: "Failed to validate the run limit" }, { status: 500 });
    }

    if (isRunCapExceeded(runCap)) {
      audit.warn("run_cap_reached", {
        workspaceId: report.workspace_id,
        userId: user.id,
        usedRuns: runCap.usedRuns,
        cap: runCap.cap,
      });
      return NextResponse.json({ error: runCap.message }, { status: 429 });
    }

    const serviceSupabase = createServiceRoleClient();
    let approval: Awaited<ReturnType<typeof verifyAssistantActionApproval>>;
    try {
      approval = await verifyAssistantActionApproval({
        request,
        serviceSupabase,
        userId: user.id,
        workspaceId: report.workspace_id,
        action: { kind: "generate_report_artifact", reportId: report.id },
      });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Planner Agent approval could not be verified." },
        { status: 403 }
      );
    }

    let guidedComparison: GuidedComparisonSelectionV1 | null = null;
    try {
      const saved = readGuidedComparisonSelection(report.metadata_json);
      if (saved) {
        if (!report.project_id || report.rtp_cycle_id || report.engagement_campaign_id) throw new Error("Guided comparisons require a project analysis summary.");
        guidedComparison = await verifyGuidedComparisonReport({ client: supabase, workspaceId: report.workspace_id,
          projectId: report.project_id, reportType: report.report_type, snapshotId: saved.snapshotId, saved });
      }
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "The selected guided comparison could not be verified." }, { status: 409 });
    }

    if (report.rtp_cycle_id) {
      const [workspaceResult, cycleResult, sectionsResult] = await Promise.all([
        supabase.from("workspaces").select("id, name").eq("id", report.workspace_id).maybeSingle(),
        supabase
          .from("rtp_cycles")
          .select(RTP_EXPORT_CYCLE_COLUMNS)
          .eq("id", report.rtp_cycle_id)
          .maybeSingle(),
        supabase
          .from("report_sections")
          .select("id, section_key, title, enabled, sort_order, config_json")
          .eq("report_id", report.id)
          .order("sort_order", { ascending: true }),
      ]);

      const loadErrors = [workspaceResult.error, cycleResult.error, sectionsResult.error].filter(Boolean);

      if (loadErrors.length > 0 || !cycleResult.data) {
        const firstError = loadErrors[0];
        audit.error("rtp_report_generation_load_failed", {
          reportId: report.id,
          message: firstError?.message ?? "RTP cycle not found",
          code: firstError?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to load RTP packet source records" }, { status: 500 });
      }

      const cycle = cycleResult.data as RtpExportInputCycleRow;
      const sections = sectionsResult.data ?? [];
      const enabledSectionKeys = sections.filter((section) => section.enabled).map((section) => section.section_key);
      const packetPresetAlignment = getRtpPacketPresetAlignment({
        cycleStatus: cycle.status,
        sections: sections.map((section) => ({
          sectionKey: section.section_key,
          enabled: section.enabled,
          sortOrder: section.sort_order,
        })),
      });
      const format = parsed.data.format;

      // ONE builder, both routes. Everything the packet contains — the source
      // records, the modeling evidence, the funding basis, the engagement
      // counts, the financial element and the comment record — is assembled by
      // `buildRtpCycleExportInput`, which is also what the "Export HTML/PDF"
      // button a planner clicks now calls. For most of this route's life the
      // packet loaded ten things and that button loaded three, and neither
      // document said so. This route decides only WHICH document this is; it
      // may not assemble the options bag itself.
      const built = await buildRtpCycleExportInput({
        supabase,
        audit,
        cycle,
        presentation: {
          titleSuffix: "OpenPlan RTP Packet",
          composition: { kind: "report_sections", sectionKeys: enabledSectionKeys },
        },
        // This request IS the packet record it describes, and it is generating
        // that record's artifact below, so one record and one generated packet
        // is what this caller established.
        packetRecords: { examined: true, recordCount: 1, generatedCount: 1 },
        reportId: report.id,
        modelingCountyRunId: report.modeling_county_run_id,
        capturedAt: report.generated_at ?? null,
      });

      if (!built.ok) {
        audit.error(built.refusal.auditEvent, {
          reportId: report.id,
          message: built.refusal.message,
          code: built.refusal.code,
          pendingSchema: built.refusal.pending,
        });
        return NextResponse.json(built.refusal.body, { status: built.refusal.status });
      }

      const {
        chapters,
        linkedProjects,
        campaigns,
        chapterCompleteCount,
        chapterReadyForReviewCount,
        cycleLevelCampaignCount,
        chapterLevelCampaignCount,
        engagementCounts,
        publicReviewSummary,
        readiness,
        workflow,
        modelingEvidence,
        portfolioFundingSnapshot,
        fundingProfileScans: rtpFundingProfileScans,
        fundingSourceContextReadiness: rtpFundingSourceContextReadiness,
      } = built.context;
      const modelingEvidenceMetadata = summarizeReportModelingEvidenceForMetadata(modelingEvidence);
      const modelingEvidenceClaimStatuses = extractReportModelingEvidenceClaimStatuses(modelingEvidence);

      const html = renderRtpExportDocumentHtml(built.document);
      const generatedAt = new Date().toISOString();
      const artifactId = crypto.randomUUID();
      let rtpPdfStoragePath: string | null = null;
      let pdfEngine: ReportPdfEngine | null = null;
      const reportTitleForPdf = typeof report.title === "string" && report.title.trim()
        ? report.title.trim()
        : "OpenPlan report";
      if (format === "pdf") {
        // `renderReportPdf` falls back to the built-in typesetter rather than
        // throwing, so a deployment with no browser engine still produces a
        // COMPLETE packet. Only an upload failure below is fatal now — a
        // missing Chrome is a typesetting tier, not a failed deliverable.
        const rendered = await renderReportPdf(html, {
          title: reportTitleForPdf,
          generatedAt,
          footerLabel: "OpenPlan",
        });
        pdfEngine = rendered.engine;
        if (rendered.engine === "builtin") {
          audit.warn("report_pdf_builtin_typesetter_used", {
            reportId: report.id,
            pageCount: rendered.pageCount,
          });
        }
        const pdfBuffer = Buffer.from(rendered.bytes);
        const storagePath = `${report.workspace_id}/${report.id}/${artifactId}.pdf`;
        const notStored = await storeReportArtifactFile({
          serviceSupabase,
          audit,
          reportId: report.id,
          workspaceId: report.workspace_id,
          storagePath,
          bytes: pdfBuffer,
          contentType: "application/pdf",
        });
        if (notStored) return notStored;
        rtpPdfStoragePath = storagePath;
      }
      const artifactMetadata = {
      generationWriteback: null,
        htmlContent: html,
        generatedAt,
        // Which typesetting tier produced the stored file, so the record can
        // answer "why does this PDF look different" without re-rendering it.
        pdfEngine,
        auditability: {
          posture: "rtp_packet_v1",
          note: "This output assembles RTP cycle narrative, portfolio posture, and engagement targets into a packet record artifact.",
        },
        sourceContext: {
          reportOrigin: "rtp_cycle_packet",
          reportReason: "board_packet_record",
          rtpCycleId: cycle.id,
          rtpCycleTitle: cycle.title,
          rtpCycleUpdatedAt: cycle.updated_at,
          chapterCount: chapters.length,
          chapterCompleteCount,
          chapterReadyForReviewCount,
          linkedProjectCount: linkedProjects.length,
          engagementCampaignCount: campaigns.length,
          cycleLevelCampaignCount,
          chapterLevelCampaignCount,
          engagementPendingCommentCount: engagementCounts.moderationQueue.pendingCount,
          engagementApprovedCommentCount: engagementCounts.moderationQueue.approvedCount,
          engagementReadyCommentCount: engagementCounts.moderationQueue.readyForHandoffCount,
          publicReviewSummary,
          rtpFundingSnapshot: portfolioFundingSnapshot,
          rtpFundingProfileScans,
          rtpFundingSourceContextReadiness,
          readiness,
          workflow,
          modelingEvidence: modelingEvidenceMetadata,
          modelingEvidenceCount: modelingEvidenceMetadata.length,
          modelingEvidenceClaimStatuses,
          enabledSectionCount: sections.filter((section) => section.enabled).length,
          enabledSectionKeys,
          packetPresetAlignment,
        },
        generationMode: format === "pdf" ? "rtp_pdf_packet" : "rtp_html_packet",
      };

      const { data: artifact, error: artifactError } = await supabase
        .from("report_artifacts")
        .insert({
          id: artifactId,
          report_id: report.id,
          artifact_kind: format,
          storage_path: rtpPdfStoragePath,
          generated_by: user.id,
          generated_at: generatedAt,
          metadata_json: artifactMetadata,
        })
        .select("id, report_id, artifact_kind, generated_at, metadata_json")
        .single();

      if (artifactError || !artifact) {
        audit.error("artifact_insert_failed", {
          reportId: report.id,
          message: artifactError?.message ?? "unknown",
          code: artifactError?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to persist report artifact" }, { status: 500 });
      }

      // A link to the FILE when there is one. This was an in-app anchor to a
      // row in the composition-audit table, which meant a generated PDF sat in
      // private storage with nothing able to retrieve it.
      const latestArtifactUrl = rtpPdfStoragePath
        ? `/api/reports/${report.id}/artifacts/${artifact.id}/download`
        : `/reports/${report.id}#artifact-${artifact.id}`;
      const artifactHistoryEntry = buildArtifactHistoryEntry({
        artifactId: artifact.id,
        artifactKind: format,
        generatedAt,
        generatedBy: user.id,
        generationMode: artifactMetadata.generationMode,
        sourceContext: artifactMetadata.sourceContext,
      });
      const nextMetadataJson = {
        ...appendArtifactHistory(report.metadata_json, artifactHistoryEntry),
        queueTrace: {
          action: report.generated_at ? "refresh_artifact" : "generate_first_artifact",
          actedAt: generatedAt,
          actorUserId: user.id,
          source: "reports.generate",
          detail: report.generated_at ? "Refreshed RTP packet artifact." : "Generated first RTP packet artifact.",
        },
      };

      const reportUpdateResult = await finishReportGeneration({
        client: supabase, reportId: report.id, reportUpdatedAt: report.updated_at,
        artifactId: artifact.id, artifactMetadata,
        update: {
          status: "generated", generated_at: generatedAt,
          latest_artifact_kind: format, latest_artifact_url: latestArtifactUrl,
          metadata_json: nextMetadataJson,
          rtp_basis_stale: false, rtp_basis_stale_reason: null, rtp_basis_stale_run_id: null, rtp_basis_stale_marked_at: null,
        },
        legacyUpdate: { status: "generated", generated_at: generatedAt, latest_artifact_kind: format, latest_artifact_url: latestArtifactUrl },
      });
      const { error: reportUpdateError } = reportUpdateResult;
      if (reportUpdateError) {
        audit.error("report_update_failed", { reportId: report.id, message: reportUpdateError.message, code: reportUpdateError.code ?? null });
        return NextResponse.json({ error: reportUpdateResult.status === 409 ? reportUpdateError.message : "Failed to update report generation status" }, { status: reportUpdateResult.status });
      }

      audit.info("rtp_report_generated", {
        reportId: report.id,
        artifactId: artifact.id,
        format,
        storagePath: rtpPdfStoragePath,
        userId: user.id,
        linkedProjectCount: linkedProjects.length,
        modelingEvidenceCount: modelingEvidenceMetadata.length,
        modelingEvidenceClaimStatuses,
        durationMs: Date.now() - startedAt,
      });

      const { error: executionAuditError } = await recordAssistantActionExecution(serviceSupabase, {
        workspaceId: report.workspace_id,
        userId: user.id,
        actionKind: "generate_report_artifact",
        auditEvent: "planner_agent.generate_report_artifact",
        approval: "safe",
        regrounding: "refresh_preview",
        outcome: "succeeded",
        ...assistantActionAuditIdentity(approval),
        inputSummary: { reportId: report.id, artifactId: artifact.id, rtpCycleId: report.rtp_cycle_id },
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date().toISOString(),
      }).catch((error: unknown) => ({
        error: { message: error instanceof Error ? error.message : "The report action audit could not be saved.", code: null },
      }));
      if (executionAuditError) {
        audit.warn("assistant_action_execution_audit_failed", {
          reportId: report.id, artifactId: artifact.id, message: executionAuditError.message,
        });
      }

      return NextResponse.json(
        {
          reportId: report.id,
          artifactId: artifact.id,
          format,
          latestArtifactUrl,
          storagePath: rtpPdfStoragePath,
          warnings: [],
        },
        { status: 200 }
      );
    }

    // A campaign-targeted report (project_id and rtp_cycle_id both null)
    // generates from the campaign's own engagement records and cited typed
    // runs. Before this branch existed, every non-RTP report fell through to
    // the project loader below and a standalone campaign packet answered 500.
    const campaignTargetId: string | null =
      !report.project_id && !report.rtp_cycle_id
        ? ((report as { engagement_campaign_id?: string | null }).engagement_campaign_id ?? null)
        : null;

    if (campaignTargetId) {
      const [workspaceResult, campaignResult, sectionsResult, campaignReportRunsResult] = await Promise.all([
        supabase.from("workspaces").select("id, name").eq("id", report.workspace_id).maybeSingle(),
        supabase
          .from("engagement_campaigns")
          // demographics_enabled is the campaign's own opt-in switch, and it has
          // to be SELECTED to be read: these clients are untyped, so a column
          // left out of this string is silently `undefined` at runtime, which
          // would charge every campaign with "not collecting demographics".
          .select(
            "id, workspace_id, title, summary, status, engagement_type, share_token, updated_at, ai_synthesis_json, representativeness_json, demographics_enabled"
          )
          .eq("workspace_id", report.workspace_id)
          .eq("id", campaignTargetId)
          .maybeSingle(),
        supabase
          .from("report_sections")
          .select("id, section_key, title, enabled, sort_order, config_json")
          .eq("report_id", report.id)
          .order("sort_order", { ascending: true }),
        // Typed citations only: campaign targets refuse legacy runIds at
        // create, so run_id is always null on these rows. safeOptionalQuery
        // keeps a pre-typed-evidence database honest — no columns means no
        // citations, not a failed packet.
        safeOptionalQuery(
          () =>
            supabase
              .from("report_runs")
              .select("id, run_id, model_run_id, county_run_id, sort_order")
              .eq("report_id", report.id)
              .order("sort_order", { ascending: true }),
          [] as Array<Record<string, unknown>>
        ),
      ]);

      const campaignLoadErrors = [
        workspaceResult.error,
        campaignResult.error,
        sectionsResult.error,
        campaignReportRunsResult.error,
      ].filter(Boolean);

      if (campaignLoadErrors.length > 0) {
        const firstError = campaignLoadErrors[0];
        audit.error("report_generation_load_failed", {
          reportId: report.id,
          message: firstError?.message ?? "unknown",
          code: firstError?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to load report source records" }, { status: 500 });
      }

      if (!campaignResult.data) {
        audit.error("report_campaign_target_missing", {
          reportId: report.id,
          engagementCampaignId: campaignTargetId,
        });
        return NextResponse.json({ error: "Engagement campaign not found for this report" }, { status: 404 });
      }

      const campaignRow = campaignResult.data as {
        id: string;
        workspace_id: string;
        title: string;
        summary: string | null;
        status: string;
        engagement_type: string;
        share_token: string | null;
        updated_at: string;
        ai_synthesis_json?: unknown;
        representativeness_json?: CampaignRepresentativeness | null;
        // Not optional: the column is NOT NULL since 20260719000094 and is named
        // in the select above, so PostgREST errors the whole read rather than
        // omitting it. Declaring it optional would invite a `?? false` that
        // turns a schema problem into "this campaign collects no demographics".
        demographics_enabled: boolean;
      };

      const [campaignCategoriesResult, campaignItemsResult] = await Promise.all([
        supabase
          .from("engagement_categories")
          .select("id, label, slug, description, sort_order, created_at, updated_at")
          .eq("campaign_id", campaignRow.id)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
        readEveryReportEngagementItem(supabase, campaignRow.id),
      ]);

      if (campaignCategoriesResult.error || campaignItemsResult.error) {
        const firstError = campaignCategoriesResult.error ?? campaignItemsResult.error;
        audit.error("report_engagement_load_failed", {
          reportId: report.id,
          campaignId: campaignRow.id,
          message: firstError?.message ?? "unknown",
          code: firstError?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to load engagement campaign records" }, { status: 500 });
      }

      // E3 spatial hotspots are screening-grade extras; a hotspot failure
      // never blocks the packet (mirrors the project path).
      let campaignHotspots = null;
      try {
        const storedSynthesis = (campaignRow.ai_synthesis_json ?? null) as EngagementSynthesis | null;
        const { analysis } = await loadSentimentHotspots(supabase, {
          workspaceId: report.workspace_id,
          campaignId: campaignRow.id,
          negativeItemIds: negativeItemIdsFromSyntheses([storedSynthesis]),
        });
        campaignHotspots = analysis;
      } catch {
        campaignHotspots = null;
      }

      // E5a — the k-anonymized self-reported aggregate. Read through the RLS
      // client on purpose: engagement_demographics_summary is SECURITY DEFINER
      // and answers a non-member with zero rows rather than an error, so the
      // service-role client (auth.uid() null) would hand back an empty summary
      // that reads exactly like "nobody answered". This client carries the
      // generating user, whose workspace membership the route already proved.
      const campaignSelfReported = await loadSelfReportedDemographicsSource(supabase, campaignRow.id, {
        collectionEnabled: campaignRow.demographics_enabled,
      });

      // The comment-to-decision trace (KI-2026-11-02-010), read with the
      // generating staff member's client. A failed read is disclosed in the
      // packet as unknown; it does not block generation.
      const campaignTrace = await loadReportEngagementTrace(
        supabase,
        { campaignId: campaignRow.id, workspaceId: report.workspace_id },
        campaignItemsResult.data ?? []
      );

      const engagement = buildReportEngagementSummary({
        campaign: campaignRow,
        categories: campaignCategoriesResult.data ?? [],
        items: campaignItemsResult.data ?? [],
        trace: campaignTrace,
        hotspots: campaignHotspots,
        // Cached E5b screening only (never recomputed in the report path).
        representativeness: campaignRow.representativeness_json ?? null,
        // E5a/E5c — the self-reported side and the joint reading across both.
        // A failed read arrives here as `unreadable` and is disclosed as
        // unknown; it must never reach the packet as an absence.
        selfReported: campaignSelfReported,
        // E1 synthesis prose is export-gated inside the builder.
        synthesis: buildReportEngagementSynthesis(campaignRow.ai_synthesis_json ?? null),
      });

      if (!engagement) {
        // Unreachable with a loaded campaign row; kept for type narrowing.
        return NextResponse.json({ error: "Failed to assemble engagement summary" }, { status: 500 });
      }

      const campaignRunLinkRows = (campaignReportRunsResult.data ?? []) as Array<{
        id: string;
        run_id?: string | null;
        model_run_id?: string | null;
        county_run_id?: string | null;
        sort_order: number;
      }>;
      const campaignCitedModelRunIds = campaignRunLinkRows
        .map((item) => item.model_run_id ?? null)
        .filter((value): value is string => Boolean(value));
      const campaignCitedCountyRunIds = campaignRunLinkRows
        .map((item) => item.county_run_id ?? null)
        .filter((value): value is string => Boolean(value));

      const [campaignModelRunsResult, campaignCountyRunsResult] = await Promise.all([
        campaignCitedModelRunIds.length
          ? safeOptionalQuery(
              () =>
                supabase
                  .from("model_runs")
                  .select("id, run_title, engine_key, status, result_summary_json")
                  .in("id", campaignCitedModelRunIds),
              [] as Array<Record<string, unknown>>
            )
          : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
        campaignCitedCountyRunIds.length
          ? safeOptionalQuery(
              () =>
                supabase
                  .from("county_runs")
                  .select("id, run_name, stage, validation_summary_json")
                  .in("id", campaignCitedCountyRunIds),
              [] as Array<Record<string, unknown>>
            )
          : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
      ]);

      if (campaignModelRunsResult.error || campaignCountyRunsResult.error) {
        const firstRunError = campaignModelRunsResult.error ?? campaignCountyRunsResult.error;
        audit.error("report_runs_load_failed", {
          reportId: report.id,
          message: firstRunError?.message ?? "unknown",
          code: firstRunError?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to load cited runs" }, { status: 500 });
      }

      const campaignModelRunMap = new Map(
        ((campaignModelRunsResult.data ?? []) as Array<{
          id: string;
          run_title: string;
          engine_key: string;
          status: string;
          result_summary_json: Record<string, unknown> | null;
        }>).map((run) => [run.id, run])
      );
      const campaignCountyRunMap = new Map(
        ((campaignCountyRunsResult.data ?? []) as Array<{
          id: string;
          run_name: string | null;
          stage: string | null;
          validation_summary_json: Record<string, unknown> | null;
        }>).map((run) => [run.id, run])
      );
      // Same shared claim-tier lookup as the standard packet below. A campaign
      // packet citing a model run is still a packet an agency hands someone.
      const citedModelRuns = await withCitedModelRunClaimTiers(
        supabase,
        campaignRunLinkRows
          .map((item) => (item.model_run_id ? campaignModelRunMap.get(item.model_run_id) ?? null : null))
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
      );
      const citedCountyRuns = campaignRunLinkRows
        .map((item) => (item.county_run_id ? campaignCountyRunMap.get(item.county_run_id) ?? null : null))
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      const sections = (sectionsResult.data ?? []) as Array<{
        id: string;
        section_key: string;
        title: string;
        enabled: boolean;
        sort_order: number;
        config_json: Record<string, unknown> | null;
      }>;
      const engagementProvenance = extractEngagementHandoffProvenance(sections);
      const enabledSectionKeys = sections
        .filter((section) => section.enabled)
        .map((section) => section.section_key);

      const html = buildCampaignReportHtml({
        report,
        workspace: workspaceResult.data,
        engagement,
        sections,
        citedModelRuns,
        citedCountyRuns,
      });

      const format = parsed.data.format;
      const generatedAt = new Date().toISOString();
      const artifactId = crypto.randomUUID();
      let campaignPdfStoragePath: string | null = null;
      let pdfEngine: ReportPdfEngine | null = null;
      const reportTitleForPdf = typeof report.title === "string" && report.title.trim()
        ? report.title.trim()
        : "OpenPlan report";
      if (format === "pdf") {
        // See the RTP branch above: a missing browser engine is a typesetting
        // tier, not a failed deliverable.
        const rendered = await renderReportPdf(html, {
          title: reportTitleForPdf,
          generatedAt,
          footerLabel: "OpenPlan",
        });
        pdfEngine = rendered.engine;
        if (rendered.engine === "builtin") {
          audit.warn("report_pdf_builtin_typesetter_used", {
            reportId: report.id,
            pageCount: rendered.pageCount,
          });
        }
        const pdfBuffer = Buffer.from(rendered.bytes);
        const storagePath = `${report.workspace_id}/${report.id}/${artifactId}.pdf`;
        const notStored = await storeReportArtifactFile({
          serviceSupabase,
          audit,
          reportId: report.id,
          workspaceId: report.workspace_id,
          storagePath,
          bytes: pdfBuffer,
          contentType: "application/pdf",
        });
        if (notStored) return notStored;
        campaignPdfStoragePath = storagePath;
      }

      const artifactMetadata = {
      generationWriteback: null,
        metadata_schema_version: "2026-04",
        htmlContent: html,
        generatedAt,
        // Which typesetting tier produced the stored file, so the record can
        // answer "why does this PDF look different" without re-rendering it.
        pdfEngine,
        auditability: {
          posture: "campaign_packet_v1",
          note: "This output assembles a single engagement campaign's structured records and cited run evidence as a review packet with explicit provenance.",
        },
        sourceContext: {
          reportOrigin: engagementProvenance?.origin ?? "report_builder",
          reportReason: engagementProvenance?.reason ?? null,
          engagementCampaignId: campaignRow.id,
          engagementCampaignTitle: campaignRow.title,
          engagementCampaignStatus: campaignRow.status,
          engagementCampaignUpdatedAt: campaignRow.updated_at,
          engagementItemCount: engagement.counts.totalItems,
          engagementReadyForHandoffCount: engagement.counts.moderationQueue.readyForHandoffCount,
          engagementActionableCount: engagement.counts.moderationQueue.actionableCount,
          engagementUncategorizedCount: engagement.counts.uncategorizedItems,
          engagementSnapshotCapturedAt: engagementProvenance?.capturedAt || null,
          engagementCountsSnapshot: engagementProvenance?.counts ?? null,
          citedModelRunCount: citedModelRuns.length,
          citedCountyRunCount: citedCountyRuns.length,
          citedModelRuns: citedModelRuns.map((run) => ({
            id: run.id,
            runTitle: run.run_title,
            engineKey: run.engine_key,
            status: run.status,
          })),
          citedCountyRuns: citedCountyRuns.map((run) => ({
            id: run.id,
            runName: run.run_name,
            stage: run.stage,
          })),
          enabledSectionCount: enabledSectionKeys.length,
          enabledSectionKeys,
          // Sections the campaign packet disclosed as not applicable, so the
          // record can answer "why is this section a notice" later.
          notApplicableSectionKeys: enabledSectionKeys.filter((key) =>
            CAMPAIGN_NOT_APPLICABLE_SECTION_KEYS.has(key)
          ),
        },
        generationMode: format === "pdf" ? "campaign_pdf_packet" : "campaign_html_packet",
      };

      const { data: artifact, error: artifactError } = await supabase
        .from("report_artifacts")
        .insert({
          id: artifactId,
          report_id: report.id,
          artifact_kind: format,
          storage_path: campaignPdfStoragePath,
          generated_by: user.id,
          generated_at: generatedAt,
          metadata_json: artifactMetadata,
        })
        .select("id, report_id, artifact_kind, generated_at, metadata_json")
        .single();

      if (artifactError || !artifact) {
        audit.error("artifact_insert_failed", {
          reportId: report.id,
          message: artifactError?.message ?? "unknown",
          code: artifactError?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to persist report artifact" }, { status: 500 });
      }

      // See the RTP branch: a link to the FILE when one was stored.
      const latestArtifactUrl = campaignPdfStoragePath
        ? `/api/reports/${report.id}/artifacts/${artifact.id}/download`
        : `/reports/${report.id}#artifact-${artifact.id}`;
      const artifactHistoryEntry = buildArtifactHistoryEntry({
        artifactId: artifact.id,
        artifactKind: format,
        generatedAt,
        generatedBy: user.id,
        generationMode: artifactMetadata.generationMode,
        sourceContext: artifactMetadata.sourceContext,
      });
      const nextMetadataJson = {
        ...appendArtifactHistory(report.metadata_json, artifactHistoryEntry),
        queueTrace: {
          action: report.generated_at ? "refresh_artifact" : "generate_first_artifact",
          actedAt: generatedAt,
          actorUserId: user.id,
          source: "reports.generate",
          detail: report.generated_at
            ? "Refreshed campaign packet artifact."
            : "Generated first campaign packet artifact.",
        },
      };

      const reportUpdateResult = await finishReportGeneration({
        client: supabase, reportId: report.id, reportUpdatedAt: report.updated_at,
        artifactId: artifact.id, artifactMetadata,
        update: {
          status: "generated", generated_at: generatedAt,
          latest_artifact_kind: format, latest_artifact_url: latestArtifactUrl,
          metadata_json: nextMetadataJson,
        },
        legacyUpdate: { status: "generated", generated_at: generatedAt, latest_artifact_kind: format, latest_artifact_url: latestArtifactUrl },
      });
      const { error: reportUpdateError } = reportUpdateResult;
      if (reportUpdateError) {
        audit.error("report_update_failed", { reportId: report.id, message: reportUpdateError.message, code: reportUpdateError.code ?? null });
        return NextResponse.json({ error: reportUpdateResult.status === 409 ? reportUpdateError.message : "Failed to update report generation status" }, { status: reportUpdateResult.status });
      }

      audit.info("campaign_report_generated", {
        reportId: report.id,
        artifactId: artifact.id,
        format,
        storagePath: campaignPdfStoragePath,
        userId: user.id,
        engagementCampaignId: campaignRow.id,
        engagementItemCount: engagement.counts.totalItems,
        citedModelRunCount: citedModelRuns.length,
        citedCountyRunCount: citedCountyRuns.length,
        durationMs: Date.now() - startedAt,
      });

      const executionCompletedAt = new Date().toISOString();
      const executionStartedAt = new Date(startedAt).toISOString();
      const { error: executionAuditError } = await recordAssistantActionExecution(serviceSupabase, {
        workspaceId: report.workspace_id,
        userId: user.id,
        actionKind: "generate_report_artifact",
        auditEvent: "planner_agent.generate_report_artifact",
        approval: "safe",
        regrounding: "refresh_preview",
        outcome: "succeeded",
        ...assistantActionAuditIdentity(approval),
        inputSummary: {
          reportId: report.id,
          artifactId: artifact.id,
          engagementCampaignId: campaignRow.id,
        },
        startedAt: executionStartedAt,
        completedAt: executionCompletedAt,
      }).catch((error: unknown) => ({
        error: { message: error instanceof Error ? error.message : "The report action audit could not be saved.", code: null },
      }));

      if (executionAuditError) {
        audit.warn("assistant_action_execution_audit_failed", {
          reportId: report.id,
          artifactId: artifact.id,
          message: executionAuditError.message,
          code: executionAuditError.code ?? null,
        });
      }

      return NextResponse.json(
        {
          reportId: report.id,
          artifactId: artifact.id,
          format,
          latestArtifactUrl,
          storagePath: campaignPdfStoragePath,
          warnings: [],
        },
        { status: 200 }
      );
    }

    if (!report.project_id) {
      // Exactly one target exists per report (reports_target_presence), and
      // the project and RTP branches did not claim this row — so it targets a
      // campaign the lookup could not see: the campaign-target migration is
      // pending or the schema cache is stale. Say so instead of failing on a
      // project load that can never succeed.
      audit.warn("report_campaign_target_schema_pending", { reportId: report.id });
      return NextResponse.json(
        {
          error: "This report targets an engagement campaign, but the database does not expose campaign targets yet.",
          hint: "Apply migration 20260727000008_reports_engagement_campaign_target (or wait for the schema cache to refresh), then generate again.",
        },
        { status: 503 }
      );
    }

    const projectModelingEvidencePromise = loadReportModelingEvidence({
      supabase,
      audit,
      reportId: report.id,
      workspaceId: report.workspace_id,
      modelingCountyRunId: report.modeling_county_run_id,
      auditEventPrefix: "report_modeling",
    });

    const [
      workspaceResult,
      projectResult,
      sectionsResult,
      reportRunsResult,
      stageGateDecisionsResult,
      deliverablesResult,
      risksResult,
      issuesResult,
      decisionsResult,
      meetingsResult,
      fundingProfileResult,
      fundingAwardsResult,
      fundingOpportunitiesResult,
      billingInvoicesResult,
    ] = await Promise.all([
      // The binding columns come along so the frozen gate snapshot below is
      // built on the template this workspace is BOUND to, never the registry
      // default — a packet must not print another jurisdiction's gate names as
      // this agency's. The projection constant is imported, not retyped.
      supabase
        .from("workspaces")
        // `home_geography_label` is here only to EXPLAIN a project with no study
        // area of its own ("anything that needs a place falls back to …"). It is
        // never drawn and never inherited by the figure: the packet must not
        // show the agency's home county as if it were this project's extent.
        .select(`id, name, home_geography_label, ${STAGE_GATE_BINDING_WORKSPACE_COLUMNS}`)
        .eq("id", report.workspace_id)
        .maybeSingle(),
      supabase
        .from("projects")
        // The geography columns ride the project read rather than a second one:
        // `place_geometry_geojson` is the boundary the packet DRAWS, and a
        // TIGERweb county polygon is exactly what it is for here. A pre-
        // 20260728000009 database answers this widened projection with a
        // missing-column error, which the narrow re-query below recovers from —
        // the same shape the `report_runs` typed-evidence fallback uses.
        .select(
          PACKET_PROJECT_COLUMNS
        )
        .eq("id", report.project_id)
        .maybeSingle(),
      supabase
        .from("report_sections")
        .select("id, section_key, title, enabled, sort_order, config_json")
        .eq("report_id", report.id)
        .order("sort_order", { ascending: true }),
      supabase
        .from("report_runs")
        .select("id, run_id, model_run_id, county_run_id, sort_order")
        .eq("report_id", report.id)
        .order("sort_order", { ascending: true }),
      // Scoped to the project, and this is the most consequential of the three
      // reads that were not: the snapshot built from these rows is frozen into
      // a packet an agency sends to a funder or a board, where a gate that
      // passed on a NEIGHBOURING project in the same workspace would be
      // asserted, permanently, as this project's. `report.project_id` is
      // non-null here — the RTP and campaign targets returned above.
      //
      // The read stays inline rather than going through
      // `loadProjectStageGateBoard` on purpose: a failure must reach
      // `loadErrors` below and refuse the whole generation with its audit
      // event, not be softened into an "unreadable" board that a packet would
      // then have to decide what to do with.
      supabase
        .from("stage_gate_decisions")
        .select(PROJECT_STAGE_GATE_DECISION_COLUMNS)
        .eq("workspace_id", report.workspace_id)
        .eq("project_id", report.project_id)
        .order("decided_at", { ascending: false })
        .limit(200),
      supabase
        .from("project_deliverables")
        .select("id, title, summary, status, due_date, created_at")
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false })
        .limit(8),
      supabase
        .from("project_risks")
        .select("id, title, description, status, created_at")
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false })
        .limit(8),
      supabase
        .from("project_issues")
        .select("id, title, description, status, created_at")
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false })
        .limit(8),
      supabase
        .from("project_decisions")
        .select("id, title, rationale, status, decided_at, created_at")
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false })
        .limit(8),
      supabase
        .from("project_meetings")
        .select("id, title, notes, meeting_at, created_at")
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false })
        .limit(8),
      // THESE FOUR ARE NO LONGER OPTIONAL, and the reason is the sibling branch:
      // the RTP packet reads the same four tables and refuses on any failure,
      // because the rows are TOTALLED. This branch wrapped them in
      // `safeOptionalQuery`, so a classified failure produced `$0 committed` and
      // a fully unfunded project in a packet a funder keeps — the identical
      // falsehood, one code path over. The classification also widened when
      // `looksLikePendingSchema` was consolidated, so the set of failures that
      // silently zeroed this project's funding had quietly GROWN. Refuse
      // instead; a pending migration still gets its own 503 below.
      supabase
        .from("project_funding_profiles")
        .select("id, funding_need_amount, local_match_need_amount, updated_at")
        .eq("project_id", report.project_id)
        .maybeSingle(),
      supabase
        .from("funding_awards")
        .select("id, awarded_amount, match_amount, risk_flag, obligation_due_at, updated_at, created_at, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at",{count:"exact"})
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false }),
      supabase
        .from("funding_opportunities")
        .select("id, expected_award_amount, decision_state, opportunity_status, closes_at, updated_at, created_at, has_source_backed_issuance",{count:"exact"})
        .eq("project_id", report.project_id)
        .order("updated_at", { ascending: false }),
      supabase
        .from("billing_invoice_records")
        .select("id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, created_at, award_handoff_revision_id, currency_code, handoff_applicable_revision_id",{count:"exact"})
        .eq("project_id", report.project_id)
        .order("created_at", { ascending: false }),
    ]);

    // Remove only the named unavailable field group. Place, jurisdiction, cost
    // and site migrations can be at different stages; one gap proves nothing
    // about the others. Unknown schema errors and non-schema failures refuse.
    let projectGeographyReadState: PacketGeographyReadState = "ok";
    let projectJurisdictionSchemaPending = false;
    let projectResultForPacket = projectResult;
    let projectColumnsForPacket = PACKET_PROJECT_COLUMNS.split(", ");
    for (let attempt = 0; attempt < PACKET_PROJECT_OPTIONAL_COLUMN_GROUPS.length; attempt += 1) {
      const message = projectResultForPacket.error?.message;
      const missingColumn = readPendingSchemaMissingColumn(message, "projects");
      const missing = PACKET_PROJECT_OPTIONAL_COLUMN_GROUPS.find(group => group.columns.some(column =>
        column === missingColumn && projectColumnsForPacket.some(selected => selected.split("::")[0] === column)
      ));
      if (!missing) break;
      if (missing.kind === "geography") projectGeographyReadState = "schema_pending";
      if (missing.kind === "jurisdiction") projectJurisdictionSchemaPending = true;
      projectColumnsForPacket = projectColumnsForPacket.filter(column => !missing.columns.some(unavailable => unavailable === column.split("::")[0]));
      audit.warn("report_project_columns_schema_pending", {
        reportId: report.id,
        projectId: report.project_id,
        fieldGroup: missing.kind,
        message,
      });
      projectResultForPacket = (await supabase
        .from("projects")
        .select(projectColumnsForPacket.join(", "))
        .eq("id", report.project_id)
        .maybeSingle()) as unknown as typeof projectResult;
    }

    // Corridors. A failure here NEVER blocks the packet — a board deserves the
    // rest of the document — but it is never laundered into "this project has
    // no corridors" either. The throw branch matters: this route's own test
    // harness throws for a table its `from()` double does not know, and a real
    // deployment throws on a dropped connection; both are failed reads and the
    // figure says so.
    const PACKET_CORRIDOR_LIMIT = 60;
    let projectCorridorReadState: PacketGeographyReadState = "ok";
    let projectCorridorRows: Array<{
      id: string;
      name: string;
      corridor_type: string | null;
      geometry_geojson: unknown;
    }> = [];
    try {
      const corridorResult = await supabase
        .from("project_corridors")
        .select("id, name, corridor_type, geometry_geojson")
        .eq("workspace_id", report.workspace_id)
        .eq("project_id", report.project_id)
        .order("created_at", { ascending: true })
        .limit(PACKET_CORRIDOR_LIMIT);

      if (corridorResult.error) {
        projectCorridorReadState = looksLikePendingSchema(corridorResult.error.message)
          ? "schema_pending"
          : "unreadable";
        audit.warn("report_project_corridors_read_failed", {
          reportId: report.id,
          projectId: report.project_id,
          message: corridorResult.error.message,
          code: corridorResult.error.code ?? null,
        });
      } else {
        projectCorridorRows = (corridorResult.data ?? []) as typeof projectCorridorRows;
      }
    } catch (corridorError) {
      const message =
        corridorError instanceof Error ? corridorError.message : String(corridorError);
      projectCorridorReadState = looksLikePendingSchema(message) ? "schema_pending" : "unreadable";
      audit.warn("report_project_corridors_read_threw", {
        reportId: report.id,
        projectId: report.project_id,
        message,
      });
    }

    // Typed-evidence fallback: a database without the report_runs typed-
    // evidence migration answers the widened select with a missing-column
    // error, so re-query with the legacy column set.
    let reportRunLinksResult = reportRunsResult;
    if (reportRunLinksResult.error && looksLikePendingSchema(reportRunLinksResult.error.message)) {
      reportRunLinksResult = (await supabase
        .from("report_runs")
        .select("id, run_id, sort_order")
        .eq("report_id", report.id)
        .order("sort_order", { ascending: true })) as unknown as typeof reportRunLinksResult;
    }

    const loadErrors = [
      workspaceResult.error,
      projectResultForPacket.error,
      sectionsResult.error,
      reportRunLinksResult.error,
      stageGateDecisionsResult.error,
      deliverablesResult.error,
      risksResult.error,
      issuesResult.error,
      decisionsResult.error,
      meetingsResult.error,
    ].filter(Boolean);

    // The gate read is scoped by `project_id`, a column 20260728000011 added, and
    // code deploys ahead of migrations. Refusing generation is still correct in
    // that window — falling back to a workspace-wide read would freeze another
    // project's gate verdict into a funder-facing packet — but the refusal names
    // the missing migration instead of arriving as a generic 500, in the same
    // shape as the campaign-target branch above.
    if (looksLikePendingStageGateProjectScope(stageGateDecisionsResult.error?.message)) {
      audit.warn("report_stage_gate_project_scope_schema_pending", {
        reportId: report.id,
        message: stageGateDecisionsResult.error?.message ?? null,
        code: stageGateDecisionsResult.error?.code ?? null,
      });
      return NextResponse.json(
        {
          error:
            "This packet's stage-gate snapshot cannot be built yet, because the database cannot say which project a gate decision belongs to.",
          hint: "Apply migration 20260728000011_stage_gate_decisions_project_scope (or wait for the schema cache to refresh), then generate again. Generating without it could record another project's gate decision as this one's.",
        },
        { status: 503 }
      );
    }

    // The funding reads get their OWN gate rather than joining `loadErrors`, so
    // an unapplied migration answers 503 with a migration hint instead of a
    // generic 500 an operator cannot act on — the shape this route already uses
    // for the campaign target and the stage-gate project scope.
    const fundingReadFailure =
      classifyRouteReadFailure("this project's funding records", fundingProfileResult) ??
      classifyRouteReadFailure("this project's funding records", fundingAwardsResult) ??
      classifyRouteReadFailure("this project's funding records", fundingOpportunitiesResult) ??
      classifyRouteReadFailure("this project's funding records", billingInvoicesResult);

    if (fundingReadFailure) {
      audit.error("report_funding_load_failed", {
        reportId: report.id,
        projectId: report.project_id,
        message: fundingReadFailure.message,
        pendingSchema: fundingReadFailure.pending,
      });
      return NextResponse.json(fundingReadFailure.body, { status: fundingReadFailure.status });
    }

    assertCompleteFundingRead(fundingAwardsResult,fundingOpportunitiesResult,billingInvoicesResult);

    if (loadErrors.length > 0 || !projectResultForPacket.data) {
      const firstError = loadErrors[0];
      audit.error("report_generation_load_failed", {
        reportId: report.id,
        message: firstError?.message ?? "Project not found",
        code: firstError?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load report source records" }, { status: 500 });
    }

    // Cast: the projection is a template literal (the place columns interpolated
    // from PACKET_PROJECT_COLUMNS), which supabase-js's string parser cannot
    // type — the same reason the workspace read above is cast. Guaranteed
    // non-null here; a failed or empty project read returned already.
    const projectRow = projectResultForPacket.data as unknown as PacketProjectRow;
    const registrySha256 = jurisdictionReadinessRegistrySha256();
    const jurisdictionReadiness = projectJurisdictionSchemaPending
      ? buildReportProjectJurisdictionSchemaPendingPayload(projectRow, registrySha256, projectGeographyReadState)
      : buildProjectJurisdictionReadinessExportPayload(projectRow, registrySha256);
    let estimatedCostSourceTitle: string | null = null;
    if (projectRow.estimated_cost_source_document_id) {
      // The recorded FK is the source of this estimate. Portfolio imports are
      // deliberately workspace-level documents because one file can create
      // many projects; requiring kb_documents.project_id here made every such
      // source unreadable even though the project carried its exact id.
      const sourceResult = await supabase
        .from("kb_documents")
        .select("id, title")
        .eq("id", projectRow.estimated_cost_source_document_id)
        .eq("workspace_id", report.workspace_id)
        .maybeSingle();
      const sourceFailure = classifyRouteReadFailure("the project cost source document", sourceResult);
      estimatedCostSourceTitle = sourceFailure
        ? null
        : ((sourceResult.data as { title?: string | null } | null)?.title ?? null);
    }

    // Which stage-gate template the frozen snapshot is built on is a fact about
    // the WORKSPACE row (the binding of record reconciled against the
    // workspace's own geography). The workspace read is guaranteed good here —
    // a failed one refused generation above — so an unresolved binding can only
    // mean the workspace names a template this deployment does not register.
    // Refuse rather than substitute: a packet that freezes another
    // jurisdiction's gate names as this agency's cannot be corrected once sent.
    const boundStageGateTemplate = resolveBoundStageGateTemplate(workspaceResult.data);
    if (!boundStageGateTemplate.templateId) {
      const unresolvedTemplateId = boundStageGateTemplate.unregisteredTemplateId;
      audit.warn("report_stage_gate_template_unresolved", {
        reportId: report.id,
        workspaceId: report.workspace_id,
        requestedTemplateId: unresolvedTemplateId,
      });
      return NextResponse.json(
        {
          error: unresolvedTemplateId
            ? `This packet's stage-gate snapshot cannot be built: the workspace is bound to stage-gate template "${unresolvedTemplateId}", which this deployment does not register.`
            : "This packet's stage-gate snapshot cannot be built: no stage-gate template is registered in this deployment.",
          hint: "Rebind the workspace to a registered stage-gate template from the workspace dashboard, then generate again. Generating anyway would print another template's gate names as this agency's.",
        },
        { status: 409 }
      );
    }
    const boundStageGateTemplateId = boundStageGateTemplate.templateId;

    const engagementCampaignId = extractEngagementCampaignId(sectionsResult.data ?? []);
    const engagementProvenance = extractEngagementHandoffProvenance(sectionsResult.data ?? []);
    const [engagementCampaignResult, engagementCategoriesResult, engagementItemsResult] =
      engagementCampaignId
        ? await Promise.all([
            supabase
              .from("engagement_campaigns")
              // demographics_enabled must be selected to be read — see the
              // campaign-packet path above; an unselected column comes back
              // `undefined` on these untyped clients, not as an error.
              .select(
                "id, title, summary, status, engagement_type, share_token, updated_at, ai_synthesis_json, representativeness_json, demographics_enabled"
              )
              .eq("workspace_id", report.workspace_id)
              .eq("id", engagementCampaignId)
              .maybeSingle(),
            supabase
              .from("engagement_categories")
              .select("id, label, slug, description, sort_order, created_at, updated_at")
              .eq("campaign_id", engagementCampaignId)
              .order("sort_order", { ascending: true })
              .order("created_at", { ascending: true }),
            readEveryReportEngagementItem(supabase, engagementCampaignId),
          ])
        : [
            { data: null, error: null },
            { data: [], error: null },
            { data: [], error: null },
          ];

    const engagementLoadErrors = [
      engagementCampaignResult.error,
      engagementCategoriesResult.error,
      engagementItemsResult.error,
    ].filter(Boolean);

    if (engagementLoadErrors.length > 0) {
      const firstError = engagementLoadErrors[0];
      audit.error("report_engagement_load_failed", {
        reportId: report.id,
        campaignId: engagementCampaignId,
        message: firstError?.message ?? "unknown",
        code: firstError?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load engagement handoff context" }, { status: 500 });
    }

    // E3 — screening-grade spatial hotspots for the report's engagement section.
    // Sentiment is AI-derived from the campaign's E1 synthesis (a proxy). Never
    // let a hotspot failure block report generation.
    let engagementHotspots = null;
    if (engagementCampaignId && engagementCampaignResult.data) {
      try {
        const synthesis =
          (engagementCampaignResult.data as { ai_synthesis_json?: EngagementSynthesis | null }).ai_synthesis_json ??
          null;
        const { analysis } = await loadSentimentHotspots(supabase, {
          workspaceId: report.workspace_id,
          campaignId: engagementCampaignId,
          negativeItemIds: negativeItemIdsFromSyntheses([synthesis]),
        });
        engagementHotspots = analysis;
      } catch {
        engagementHotspots = null;
      }
    }

    // E5a — the self-reported aggregate for the linked campaign, when there is
    // one. A project report with no linked campaign stays at `not_loaded`, which
    // is silence: this path has read nothing, so it may not say a campaign
    // collected nothing. Same RLS-client reasoning as the campaign packet above.
    const linkedCampaign = engagementCampaignResult.data as { id: string; demographics_enabled: boolean } | null;
    const engagementSelfReported = linkedCampaign
      ? await loadSelfReportedDemographicsSource(supabase, linkedCampaign.id, {
          collectionEnabled: linkedCampaign.demographics_enabled,
        })
      : ({ state: "not_loaded" } as const);

    // The comment-to-decision trace for the linked campaign (KI-2026-11-02-010).
    const engagementTrace = linkedCampaign
      ? await loadReportEngagementTrace(
          supabase,
          { campaignId: linkedCampaign.id, workspaceId: report.workspace_id },
          engagementItemsResult.data ?? []
        )
      : ({ state: "not_loaded" } as const);

    const engagement = buildReportEngagementSummary({
      campaign: engagementCampaignResult.data,
      categories: engagementCategoriesResult.data ?? [],
      items: engagementItemsResult.data ?? [],
      trace: engagementTrace,
      hotspots: engagementHotspots,
      // Read the cached E5b screening (never recompute in the report path).
      representativeness:
        (engagementCampaignResult.data as { representativeness_json?: CampaignRepresentativeness | null } | null)
          ?.representativeness_json ?? null,
      // E5a/E5c — the self-reported side and the joint reading across both, so
      // the half of the representativeness picture that describes actual people
      // reaches the packet instead of stopping at the campaign page.
      selfReported: engagementSelfReported,
      // E1 synthesis prose is export-gated inside the builder (a report
      // artifact is an export path; ungrounded narratives are withheld).
      synthesis: buildReportEngagementSynthesis(
        (engagementCampaignResult.data as { ai_synthesis_json?: unknown } | null)?.ai_synthesis_json ??
          null
      ),
    });

    const reportRunLinkRows = (reportRunLinksResult.data ?? []) as Array<{
      id: string;
      run_id: string | null;
      model_run_id?: string | null;
      county_run_id?: string | null;
      sort_order: number;
    }>;
    const runIds = reportRunLinkRows
      .map((item) => item.run_id)
      .filter((value): value is string => Boolean(value));
    const manualModelRunIds = reportRunLinkRows
      .map((item) => item.model_run_id ?? null)
      .filter((value): value is string => Boolean(value));
    const guidedRunIds = new Set(guidedComparison?.payload.sources.map((source) => source.runId) ?? []);
    const citedModelRunIds = [...new Set([...manualModelRunIds, ...guidedRunIds])];
    const citedCountyRunIds = reportRunLinkRows
      .map((item) => item.county_run_id ?? null)
      .filter((value): value is string => Boolean(value));
    const [runsResult, citedModelRunsResult, citedCountyRunsResult] = await Promise.all([
      runIds.length
        ? supabase
            .from("runs")
            .select("id, title, query_text, summary_text, ai_interpretation, metrics, created_at")
            .in("id", runIds)
        : Promise.resolve({ data: [], error: null }),
      citedModelRunIds.length
        ? safeOptionalQuery(
            () =>
              supabase
                .from("model_runs")
                .select("id, run_title, engine_key, status, result_summary_json")
                .eq("workspace_id", report.workspace_id)
                .eq("project_id", report.project_id)
                .in("id", citedModelRunIds),
            [] as Array<Record<string, unknown>>
          )
        : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
      citedCountyRunIds.length
        ? safeOptionalQuery(
            () =>
              supabase
                .from("county_runs")
                .select("id, run_name, stage, validation_summary_json")
                .in("id", citedCountyRunIds),
            [] as Array<Record<string, unknown>>
          )
        : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    ]);

    if (runsResult.error || citedModelRunsResult.error || citedCountyRunsResult.error) {
      const firstRunError = runsResult.error ?? citedModelRunsResult.error ?? citedCountyRunsResult.error;
      audit.error("report_runs_load_failed", {
        reportId: report.id,
        message: firstRunError?.message ?? "unknown",
        code: firstRunError?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load linked runs" }, { status: 500 });
    }
    if ((citedModelRunsResult.data ?? []).length !== new Set(citedModelRunIds).size) {
      return NextResponse.json(
        { error: "A cited model run does not belong to this report's project." },
        { status: 400 },
      );
    }

    const runMap = new Map((runsResult.data ?? []).map((run) => [run.id, run]));
    const linkedRuns = reportRunLinkRows
      .map((item) => (item.run_id ? runMap.get(item.run_id) ?? null : null))
      .filter((item): item is NonNullable<(typeof runsResult.data)[number]> => Boolean(item));
    // Cited typed evidence, in citation order. The document renders these
    // alongside legacy run cards with their honest engine/status framing.
    const citedModelRunMap = new Map(
      ((citedModelRunsResult.data ?? []) as Array<{
        id: string;
        run_title: string;
        engine_key: string;
        status: string;
        result_summary_json: Record<string, unknown> | null;
      }>).map((run) => [run.id, run])
    );
    const citedCountyRunMap = new Map(
      ((citedCountyRunsResult.data ?? []) as Array<{
        id: string;
        run_name: string | null;
        stage: string | null;
        validation_summary_json: Record<string, unknown> | null;
      }>).map((run) => [run.id, run])
    );
    // A CITED RUN TRAVELS WITH ITS CLAIM TIER — including into the packet, which
    // is the artifact an agency hands a funder and therefore the surface where an
    // undisclosed tier costs the most. This route cannot reuse `resolveCitedRuns`
    // (it needs `result_summary_json`, which that resolver does not select), so it
    // wraps its own rows in the SAME shared lookup rather than growing a second,
    // weaker one here. Best-effort: a failed claim read marks every row
    // `claimReadFailed`, so the packet says the tier COULD NOT BE READ rather
    // than that no claim decision exists.
    const manualCitedModelRuns = await withCitedModelRunClaimTiers(
      supabase,
      reportRunLinkRows
        .map((item) => (item.model_run_id && !guidedRunIds.has(item.model_run_id) ? citedModelRunMap.get(item.model_run_id) ?? null : null))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
    );
    const citedModelRuns = [...manualCitedModelRuns, ...(guidedComparison?.payload.sources ?? []).map((source) => ({
      ...citedModelRunMap.get(source.runId)!,
      claimStatus: source.decision.claim_status as import("@/lib/models/evidence-backbone").ModelingClaimStatus,
      claimReadFailed: false,
    }))];
    const citedCountyRuns = reportRunLinkRows
      .map((item) => (item.county_run_id ? citedCountyRunMap.get(item.county_run_id) ?? null : null))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    const agreementStates = await loadReportDualDemandAgreements({
      supabase,
      modelRunIds: citedModelRunIds,
      workspaceId: report.workspace_id,
      projectId: report.project_id,
    });
    const verifiedAgreements = [];
    for (const modelRunId of citedModelRunIds) {
      const state = agreementStates.get(modelRunId);
      if (!state || state.status === "absent") continue;
      if (state.status !== "verified") {
        return NextResponse.json(
          { error: `Attached dual-model agreement evidence is ${state.status}: ${state.reason}` },
          { status: state.status === "unreadable" ? 500 : 422 },
        );
      }
      verifiedAgreements.push(state.agreement);
    }
    const agreementCorridorSelections = readAgreementCorridorSelections(report.metadata_json);
    const agreementSelectionValidation = validateAgreementCorridorSelections({
      selections: agreementCorridorSelections,
      citedModelRunIds,
      agreementStates,
    });
    if (!agreementSelectionValidation.ok) {
      return NextResponse.json({ error: agreementSelectionValidation.reason }, { status: 400 });
    }
    const dualDemandAgreementSnapshotsV1 = freezeReportDualDemandAgreements({
      agreements: verifiedAgreements,
      selections: agreementCorridorSelections,
    });
    const format = parsed.data.format;
    const generatedAt = new Date().toISOString();
    const artifactId = crypto.randomUUID();
    const aerialSelections = readReportAerialOrthoSelections(report.metadata_json);
    // Freezing the selected aerial preview copies its PNG into this
    // workspace's report-artifacts folder before the packet itself is stored.
    // A workspace already at its limit is refused here, before the preview is
    // read; the freeze then checks the PNG's actual byte count before copying
    // it, and the packet's own check below counts the frozen copy.
    if (aerialSelections.length === 1) {
      const refusal = await refuseWhenReportStorageFull({
        serviceSupabase,
        audit,
        reportId: report.id,
        workspaceId: report.workspace_id,
        incomingBytes: 0,
      });
      if (refusal) return refusal;
    }
    const frozenAerial = aerialSelections.length === 1
      ? await freezeSelectedReportAerialOrtho({
          supabase,
          serviceSupabase,
          workspaceId: report.workspace_id,
          projectId: report.project_id,
          reportId: report.id,
          artifactId,
          custodyId: aerialSelections[0].custodyId,
          frozenAt: generatedAt,
          storageRoom: (incomingBytes) => checkWorkspaceStorageRoom(serviceSupabase, report.workspace_id, incomingBytes),
        })
      : null;
    if (frozenAerial?.status === "storage_refused") {
      const room = frozenAerial.room;
      audit.warn("report_artifact_storage_refused", {
        reportId: report.id,
        workspaceId: report.workspace_id,
        stage: "aerial_preview",
        status: room.status,
        ...(room.status === "full" ? { usedBytes: room.usedBytes, quotaBytes: room.quotaBytes } : { detail: room.detail }),
      });
      return workspaceStorageRefusal(room);
    }
    if (frozenAerial && frozenAerial.status !== "verified") {
      return NextResponse.json(
        { error: `Selected aerial evidence could not be frozen: ${frozenAerial.reason}` },
        { status: frozenAerial.status === "unreadable" ? 500 : 422 },
      );
    }
    const aerialOrthoSnapshotsV1 = frozenAerial?.status === "verified" ? [frozenAerial.snapshot] : [];

    const runAudit = linkedRuns.map((run) => ({
      runId: run.id,
      gate: evaluateReportArtifactGate(run),
      transparency: buildSourceTransparency(run.metrics ?? {}, typeof run.ai_interpretation === "string" ? "ai" : "fallback"),
    }));
    const linkedRunContext = linkedRuns.map((run) => ({
      id: run.id,
      title: run.title ?? "Untitled run",
      created_at: run.created_at ?? report.created_at,
    }));
    const scenarioSetLinksResult = await loadReportScenarioSetLinks({
      supabase: supabase as unknown as ReportScenarioSupabaseLike,
      linkedRuns: linkedRunContext,
      onSchemaPending: (warning) => {
        audit.warn("scenario_spine_schema_pending", {
          reportId: report.id,
          source: warning.source,
          message: warning.message,
        });
      },
    });

    if (scenarioSetLinksResult.error) {
      audit.error("report_scenario_context_load_failed", {
        reportId: report.id,
        message: scenarioSetLinksResult.error.message,
        code: scenarioSetLinksResult.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load scenario provenance" }, { status: 500 });
    }

    const scenarioSetLinks = includeGuidedScenarioBasis(scenarioSetLinksResult.data, guidedComparison);
    // Same refusal as the RTP branch, for the same reason: `modelingEvidence`
    // becomes a COUNT and a claim-tier list in a packet an agency hands a
    // funder, and a zero derived from a failed read is indistinguishable from a
    // zero that is true.
    const modelingEvidenceRead = await projectModelingEvidencePromise;
    const modelingEvidenceFailure = classifyModelingEvidenceReadFailure(modelingEvidenceRead);

    if (modelingEvidenceFailure) {
      audit.error("report_modeling_evidence_load_failed", {
        reportId: report.id,
        message: modelingEvidenceFailure.message,
        pendingSchema: modelingEvidenceFailure.pending,
      });
      return NextResponse.json(modelingEvidenceFailure.body, { status: modelingEvidenceFailure.status });
    }

    const modelingEvidence = modelingEvidenceRead.items;
    const modelingEvidenceMetadata = summarizeReportModelingEvidenceForMetadata(modelingEvidence);
    const modelingEvidenceClaimStatuses = extractReportModelingEvidenceClaimStatuses(modelingEvidence);

    const projectRecordsSnapshot = buildProjectRecordSnapshot({
      deliverables: deliverablesResult.data ?? [],
      risks: risksResult.data ?? [],
      issues: issuesResult.data ?? [],
      decisions: decisionsResult.data ?? [],
      meetings: meetingsResult.data ?? [],
    });
    const projectFundingSnapshot = buildProjectFundingSnapshot({
      profile: fundingProfileResult.data,
      awards: fundingAwardsResult.data ?? [],
      opportunities: fundingOpportunitiesResult.data ?? [],
      invoices: billingInvoicesResult.data ?? [],
      capturedAt: new Date().toISOString(),
      projectUpdatedAt: projectRow.updated_at,
    });
    const projectFundingStackSummary = buildProjectFundingStackSummary(
      fundingProfileResult.data,
      fundingAwardsResult.data ?? [],
      fundingOpportunitiesResult.data ?? [],
      billingInvoicesResult.data ?? []
    );
    const billingInvoices = (billingInvoicesResult.data ?? []) as Array<{
      funding_award_id?: string | null;
      amount?: number | string | null;
      net_amount?: number | string | null;
    }>;
    const unlinkedFundingInvoices = billingInvoices.filter((invoice) => !invoice.funding_award_id);
    const unlinkedInvoiceAmount = unlinkedFundingInvoices.reduce((sum, invoice) => {
      const value = invoice.net_amount ?? invoice.amount ?? 0;
      const parsed = typeof value === "number" ? value : Number.parseFloat(String(value));
      return sum + (Number.isFinite(parsed) ? parsed : 0);
    }, 0);
    const hasComparisonEvidence = hasReadyScenarioComparisonEvidence(scenarioSetLinks);
    const projectFundingProfileScan = buildProjectFundingProfileScan({
      summary: projectFundingStackSummary,
      hasComparisonEvidence,
      unlinkedInvoiceCount: unlinkedFundingInvoices.length,
      unlinkedInvoiceAmount,
    });
    const stageGateSnapshot = buildProjectStageGateSnapshot(
      buildProjectStageGateSummary(
        (stageGateDecisionsResult.data ?? []) as ProjectStageGateDecisionRow[],
        // The workspace's BOUND template, resolved above — never the registry
        // default, which after a second template registered would freeze this
        // workspace's decisions against the wrong gate vocabulary.
        { templateId: boundStageGateTemplateId, projectId: report.project_id }
      )
    );

    let evidenceChainSummary = buildEvidenceChainSummary({
      linkedRunCount: linkedRuns.length,
      scenarioSetLinks,
      projectRecordsSnapshot,
      engagementCampaignCurrent: engagement
        ? {
            status: engagement.campaign.status,
          }
        : null,
      engagementItemCount: engagement?.counts.totalItems ?? 0,
      engagementReadyForHandoffCount:
        engagement?.counts.moderationQueue.readyForHandoffCount ?? 0,
      stageGateSnapshot,
      modelingEvidenceCount: modelingEvidence.length,
      modelingEvidenceClaimStatuses,
    });

    // Aerial provenance for the packet. The report detail page already parses
    // and renders this key; until it was written here the read side always
    // parsed `undefined` and every packet reported "no aerial evidence source
    // context captured", including packets whose project had operator-reviewed
    // evidence packages sitting right there.
    //
    // A failed read is recorded AS a failed read. Both a project with no aerial
    // work and a database that could not answer produce zero rows, and only one
    // of them means "there is none"; conflating them would let the artifact
    // state an absence it never established.
    const aerialSourceRows = await loadAerialSourceContextRowsForProject(
      supabase,
      report.project_id
    );
    if (aerialSourceRows.unreadableReason) {
      audit.warn("report_aerial_source_context_unreadable", {
        reportId: report.id,
        projectId: report.project_id,
        reason: aerialSourceRows.unreadableReason,
      });
    }
    const aerialEvidenceSourceContext = aerialSourceRows.unreadableReason
      ? buildReportAerialEvidenceReadFailureContext(aerialSourceRows.unreadableReason)
      : buildReportAerialEvidenceSourceContext({
          missions: aerialSourceRows.missions,
          packages: aerialSourceRows.packages,
        });

    const scenarioSpineSummary = {
      assumptionSetCount: scenarioSetLinks.reduce(
        (sum, link) => sum + (link.sharedSpine?.assumptionSetCount ?? 0),
        0
      ),
      dataPackageCount: scenarioSetLinks.reduce(
        (sum, link) => sum + (link.sharedSpine?.dataPackageCount ?? 0),
        0
      ),
      indicatorSnapshotCount: scenarioSetLinks.reduce(
        (sum, link) => sum + (link.sharedSpine?.indicatorSnapshotCount ?? 0),
        0
      ),
      pendingCount: scenarioSetLinks.filter((link) => link.sharedSpine?.schemaPending).length,
      latestAssumptionSetUpdatedAt: maxTimestamp(
        scenarioSetLinks.map((link) => link.sharedSpine?.latestAssumptionSetUpdatedAt ?? null)
      ),
      latestDataPackageUpdatedAt: maxTimestamp(
        scenarioSetLinks.map((link) => link.sharedSpine?.latestDataPackageUpdatedAt ?? null)
      ),
      latestIndicatorSnapshotAt: maxTimestamp(
        scenarioSetLinks.map((link) => link.sharedSpine?.latestIndicatorSnapshotAt ?? null)
      ),
    };
    const fundingSourceContextReadiness = buildFundingSourceContextReadiness({
      hasComparisonEvidence,
      linkedRunCount: linkedRuns.length,
      modelingEvidenceCount: modelingEvidenceMetadata.length,
      engagementReadyForHandoffCount:
        engagement?.counts.moderationQueue.readyForHandoffCount ?? 0,
      stageGateHoldCount: stageGateSnapshot.holdCount,
      fundingScanStatus: projectFundingProfileScan.status,
    });

    // Operator-ACCEPTED AI narrative blocks. Generation stays deterministic:
    // only status='accepted' rows are read (drafts and dismissed rows are
    // ignored), staleness is recomputed against the LIVE fact list via
    // facts_hash, and a mismatch renders a visible disclosure in the packet —
    // never a silent drop and never a silent regeneration. safeOptionalQuery
    // keeps a pre-20260727000013 database honest: no table means no blocks.
    const acceptedNarrativeRowsResult = await safeOptionalQuery(
      () =>
        supabase
          .from("document_narrative_drafts")
          .select(
            "id, workspace_id, target_kind, target_id, section_key, draft_markdown, model, grounding_json, grounded_sentence_count, total_sentence_count, facts_hash, status, accepted_markdown, accepted_by, accepted_at, created_by, created_at"
          )
          .eq("target_kind", "report_section")
          .eq("target_id", report.id)
          .eq("status", "accepted")
          .order("accepted_at", { ascending: true }),
      [] as Array<Record<string, unknown>>
    );

    if (acceptedNarrativeRowsResult.error) {
      audit.error("report_narrative_drafts_load_failed", {
        reportId: report.id,
        message: acceptedNarrativeRowsResult.error.message,
        code: acceptedNarrativeRowsResult.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load accepted narrative drafts" }, { status: 500 });
    }

    const sectionFactsInput: ReportSectionFactsInput = {
      report: {
        title: report.title,
        summary: report.summary ?? null,
        report_type: report.report_type,
      },
      project: projectRow,
      runs: linkedRuns as ReportSectionFactsRun[],
      citedModelRuns: citedModelRuns as ReportCitedModelRun[],
      citedCountyRuns: citedCountyRuns as ReportCitedCountyRun[],
      projectFundingSnapshot,
    };
    const acceptedNarratives = buildAcceptedSectionNarratives(
      acceptedNarrativeRowsResult.data ?? [],
      (sectionKey) => factsHash(buildReportSectionFacts(sectionFactsInput, sectionKey))
    );

    /**
     * The crash evidence attached to this project.
     *
     * A tester attached real crash data, named the project "Safety Study",
     * regenerated the packet, and got zero safety content — because nothing
     * here ever asked. The read is deliberately allowed to FAIL to null rather
     * than throw: a packet that cannot be generated is worse than one that says
     * this section could not be read, and the section distinguishes the two.
     */
    const selectedSafetyIngestIds = readReportSafetyIngestSelections(report.metadata_json)
      .map(({ ingestId }) => ingestId);
    let safetyEvidence: SafetyCrashEvidence[] | null = [];
    let safetyKsiConcentrations: SafetyKsiConcentration[] | null = [];
    let safetyKsiEquityTracts: SafetyKsiEquityTract[] | null = [];
    let safetyIngestRowsForConcentrations: unknown[] = [];
    let safetyRoadProvider: string | null = null;
    try {
      const safetyIngestResult = selectedSafetyIngestIds.length > 0
        ? await supabase
            .from("safety_crash_ingests")
            .select(SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION)
            .eq("workspace_id", report.workspace_id)
            .eq("project_id", projectRow.id)
            .in("id", selectedSafetyIngestIds)
            .order("created_at", { ascending: false })
        : { data: [], error: null };
      const { data: safetyIngestRows, error: safetyIngestError } = safetyIngestResult;

      if (safetyIngestError) {
        safetyEvidence = null;
        safetyKsiConcentrations = null;
      } else {
        safetyIngestRowsForConcentrations = safetyIngestRows ?? [];
        const ingests = (safetyIngestRows ?? [])
          .map((row) => readSafetyCrashEvidenceIngest(row as unknown as Record<string, unknown>))
          .filter((ingest): ingest is NonNullable<typeof ingest> => ingest !== null);
        safetyRoadProvider = retainedCrashRoadProvider(ingests, selectedSafetyIngestIds);
        const evidenceByIngest = await loadSafetyCrashEvidence(
          supabase as unknown as SafetyCrashEvidenceSupabaseLike,
          report.workspace_id,
          ingests
        );
        safetyEvidence = [...evidenceByIngest.values()];
      }
    } catch {
      safetyEvidence = null;
    }

    try {
      const concentrationBounds = readSafetyKsiBounds(safetyIngestRowsForConcentrations);
      if (concentrationBounds && safetyIngestRowsForConcentrations.length > 0) {
        const concentrationResult = await supabase.rpc("safety_ksi_concentrations_for_ingests", {
          p_workspace_id: report.workspace_id,
          p_min_lon: concentrationBounds.minLon,
          p_min_lat: concentrationBounds.minLat,
          p_max_lon: concentrationBounds.maxLon,
          p_max_lat: concentrationBounds.maxLat,
          p_project_id: projectRow.id,
          p_severities: [...CRASH_KSI_SEVERITIES],
          p_radius_meters: 150,
          p_min_points: 2,
          p_result_limit: 10,
          p_ingest_ids: selectedSafetyIngestIds,
        });
        const concentrationFailure = classifyRouteReadFailure(
          "the packet's KSI concentration screen",
          concentrationResult
        );
        safetyKsiConcentrations = concentrationFailure
          ? null
          : readSafetyKsiConcentrations(concentrationResult.data);
      }
    } catch {
      safetyKsiConcentrations = null;
    }

    try {
      const equityBounds = readSafetyKsiBounds(safetyIngestRowsForConcentrations);
      if (equityBounds && safetyIngestRowsForConcentrations.length > 0) {
        const equityResult = await supabase.rpc("safety_ksi_tract_burden_for_ingests", {
          p_workspace_id: report.workspace_id,
          p_min_lon: equityBounds.minLon,
          p_min_lat: equityBounds.minLat,
          p_max_lon: equityBounds.maxLon,
          p_max_lat: equityBounds.maxLat,
          p_project_id: projectRow.id,
          p_severities: [...CRASH_KSI_SEVERITIES],
          p_result_limit: 10,
          p_ingest_ids: selectedSafetyIngestIds,
        });
        const equityFailure = classifyRouteReadFailure(
          "the packet's community burden screen",
          equityResult
        );
        safetyKsiEquityTracts = equityFailure
          ? null
          : readSafetyKsiEquityTracts(equityResult.data);
      }
    } catch {
      safetyKsiEquityTracts = null;
    }

    let safetyRoadContext: SafetyRoadContextFeature[] | null = [];
    try {
      const roadContextResult = await supabase
        .from("safety_road_context_features")
        .select("id, road_name, geometry_geojson, source_id, source_vintage")
        .eq("workspace_id", report.workspace_id)
        .eq("project_id", projectRow.id)
        .limit(2000);
      const roadContextFailure = classifyRouteReadFailure(
        "the packet's cached road context",
        roadContextResult
      );
      safetyRoadContext = roadContextFailure
        ? null
        : readCachedUsRoadContext((roadContextResult.data ?? []).map((row) => ({
            id: row.id,
            name: row.road_name,
            geometry_geojson: row.geometry_geojson,
            source: row.source_id,
            vintage: row.source_vintage,
          })));
    } catch {
      safetyRoadContext = null;
    }
    if (
      safetyRoadContext
      && safetyRoadContext.length === 0
      && safetyKsiConcentrations
      && safetyKsiConcentrations.length > 0
      && safetyRoadProvider === "us-census-tiger-line"
    ) {
      const tigerContext = await loadUsTigerRoadContext(safetyKsiConcentrations);
      if (tigerContext.roads.length > 0) {
        try {
          const serviceSupabase = createServiceRoleClient();
          const { error: cacheError } = await serviceSupabase
            .from("safety_road_context_features")
            .upsert(
              tigerContext.roads.map((road) => ({
                workspace_id: report.workspace_id,
                project_id: projectRow.id,
                country_code: "US",
                source_id: road.sourceId,
                source_label: road.sourceLabel,
                source_vintage: road.vintage,
                source_feature_id: road.id,
                road_name: road.name,
                geometry_geojson: road.geometry,
              })),
              { onConflict: "workspace_id,project_id,source_id,source_vintage,source_feature_id" },
            );
          safetyRoadContext = roadContextForFrozenPacket(tigerContext.roads, cacheError);
        } catch {
          // A packet may use only road geometry that was frozen successfully.
          safetyRoadContext = [];
        }
      }
    }
    if (safetyKsiConcentrations) {
      safetyKsiConcentrations = safetyKsiConcentrations.map((concentration) => ({
        ...concentration,
        roadIdentity: matchSafetyRoadIdentity(
          concentration.longitude,
          concentration.latitude,
          safetyRoadContext ?? []
        ),
      }));
    }
    /**
     * The safety action plan draft, only when a planner saved one. It must use
     * the acquisition this report cites; a plan saved against another one is
     * reported as stale rather than printed.
     */
    const savedSafetyActionPlan = readReportSafetyActionPlan(report.metadata_json);
    let safetyPlanSnapshotV1: SafetyPlanSnapshot | null = null;
    let safetyActionPlan: SafetyActionPlanSectionDraft | { kind: "stale_acquisition" } | null = null;
    let safetyActionPlanSupport: SafetyPlanSupport | null = null;
    if (savedSafetyActionPlan) {
      if (!selectedSafetyIngestIds.includes(savedSafetyActionPlan.ingestId)) {
        safetyActionPlan = { kind: "stale_acquisition" };
      } else {
        const planEvidence = safetyEvidence?.find((item) => item.ingestId === savedSafetyActionPlan.ingestId) ?? null;
        const planIngestRow = safetyIngestRowsForConcentrations.find(
          (row) => (row as { id?: unknown } | null)?.id === savedSafetyActionPlan.ingestId
        );
        const planBounds = planIngestRow ? readSafetyKsiBounds([planIngestRow]) : null;
        const network = planEvidence && planBounds
          ? await buildHighInjuryNetworkForIngest(
              supabase as unknown as HighInjuryNetworkSupabaseLike,
              {
                workspaceId: report.workspace_id,
                ingestId: savedSafetyActionPlan.ingestId,
                severityCompleteness: planEvidence.severityCompleteness,
                bbox: planBounds,
                years: planEvidence.years,
                roads: safetyRoadContext,
              }
            )
          : { status: "unavailable" as const, reason: "crash_read_failed" as const, basis: null };
        // The project's engagement and benefit-cost records, printed beside
        // the plan and read the same way the SS4A appendices read them.
        const supportReads = await loadSafetyPlanSupportReads(supabase, {
          projectId: projectRow.id,
          workspaceId: report.workspace_id,
        });
        safetyActionPlan = buildSafetyActionPlanSection({
          plan: savedSafetyActionPlan,
          evidence: planEvidence,
          network,
          engagement: safetyPlanEngagementInput(supportReads.engagement),
        });
        const planStudyArea = corridorGeojsonSchema.safeParse(
          projectGeographyReadState === "ok" ? placeOfRecordFromProject(projectRow).geometry : null
        );
        safetyActionPlanSupport = buildSafetyPlanSupport({
          reads: supportReads,
          projectId: projectRow.id,
          projectName: typeof projectRow.name === "string" && projectRow.name.trim() ? projectRow.name : null,
          networkMap: buildSafetyPlanNetworkMap({
            network,
            roads: safetyRoadContext,
            projectGeometry: planStudyArea.success ? planStudyArea.data : null,
          }),
          network,
        });
        if (planEvidence?.status === "ready" && planIngestRow && typeof planIngestRow === "object") {
          const evidenceFence = await readSafetyPlanEvidenceFence(supabase as unknown as SafetyPlanFenceClient, {
            workspaceId: report.workspace_id, projectId: projectRow.id, ingestId: savedSafetyActionPlan.ingestId,
            project: projectRow as unknown as Record<string, unknown>,
          });
          safetyPlanSnapshotV1 = buildSafetyPlanSnapshot({
            artifactId, reportId: report.id, workspaceId: report.workspace_id,
            projectId: projectRow.id, generatedAt, reportUpdatedAt: report.updated_at,
            projectUpdatedAt: projectRow.updated_at,
            acquisition: planIngestRow as Record<string, unknown>, selection: savedSafetyActionPlan, draft: safetyActionPlan,
            evidenceFence: evidenceFence ?? undefined,
          });
        }
      }
    }

    evidenceChainSummary = {
      ...evidenceChainSummary,
      safetyAcquisitionCount: safetyEvidence?.length ?? 0,
    };

    const reportHtmlInput = {
      report,
      // Cast: the projection is a template literal (binding columns
      // interpolated from STAGE_GATE_BINDING_WORKSPACE_COLUMNS), which the
      // client's string-parser cannot type.
      workspace: workspaceResult.data as { id: string; name: string } | null,
      project: { ...projectRow, estimated_cost_source_title: estimatedCostSourceTitle },
      jurisdictionReadiness,
      runs: linkedRuns,
      sections: sectionsResult.data ?? [],
      safetyEvidence,
      safetyKsiConcentrations,
      safetyRoadContext,
      safetyKsiEquityTracts,
      safetyKsiEquityDemographicSource: { label: "U.S. Census ACS 5-year", vintage: ACS_YEAR },
      safetyActionPlan,
      safetyActionPlanSupport,
      deliverables: (deliverablesResult.data ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        detail: item.summary,
        status: item.status,
        at: item.due_date ?? item.created_at,
      })),
      risks: (risksResult.data ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        detail: item.description,
        status: item.status,
        at: item.created_at,
      })),
      issues: (issuesResult.data ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        detail: item.description,
        status: item.status,
        at: item.created_at,
      })),
      decisions: (decisionsResult.data ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        detail: item.rationale,
        status: item.status,
        at: item.decided_at ?? item.created_at,
      })),
      meetings: (meetingsResult.data ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        detail: item.notes,
        at: item.meeting_at ?? item.created_at,
      })),
      engagement,
      scenarioSetLinks,
      projectFundingSnapshot,
      projectRecordsSnapshot,
      stageGateSnapshot,
      modelingEvidence,
      citedModelRuns,
      dualDemandAgreementSnapshotsV1,
      guidedComparison,
      aerialOrthoPreview: frozenAerial?.status === "verified"
        ? { snapshot: frozenAerial.snapshot, imageSrc: "" }
        : null,
      citedCountyRuns,
      // What the packet DRAWS. The place row is narrowed through the shared
      // owner-agnostic reader rather than re-derived here, so the packet's idea
      // of "drawn area" and "resolved place" is the project page's idea of it.
      geography: {
        studyArea:
          projectGeographyReadState === "ok"
            ? placeOfRecordFromProject(projectRow)
            : null,
        studyAreaReadState: projectGeographyReadState,
        corridors: projectCorridorRows.map(
          (row): PacketGeographyCorridor => ({
            id: row.id,
            name: row.name,
            corridorType: row.corridor_type,
            geometry: row.geometry_geojson,
          })
        ),
        corridorReadState: projectCorridorReadState,
        corridorLimitReached: projectCorridorRows.length >= PACKET_CORRIDOR_LIMIT,
        marker: packetGeographyMarker(projectRow),
        workspaceFallbackLabel:
          (workspaceResult.data as { home_geography_label?: string | null } | null)
            ?.home_geography_label ?? null,
      },
      acceptedNarratives,
    };
    const frozenAerialRoute = frozenAerial?.status === "verified"
      ? reportAerialOrthoPreviewHref({ reportId: report.id, artifactId, custodyId: frozenAerial.snapshot.custodyId })
      : null;
    const html = buildReportHtml({
      ...reportHtmlInput,
      aerialOrthoPreview: frozenAerial?.status === "verified" && frozenAerialRoute
        ? { snapshot: frozenAerial.snapshot, imageSrc: frozenAerialRoute }
        : null,
    });
    const exportHtml = buildReportHtml({
      ...reportHtmlInput,
      aerialOrthoPreview: frozenAerial?.status === "verified"
        ? { snapshot: frozenAerial.snapshot, imageSrc: `data:image/png;base64,${Buffer.from(frozenAerial.bytes).toString("base64")}` }
        : null,
    });

    let artifactStoragePath: string | null = null;
    let pdfEngine: ReportPdfEngine | null = null;
    // The frozen preview belongs to this packet alone. When the packet is not
    // stored (storage limit, upload error, changed comparison), remove the copy
    // so the refusal leaves nothing in the workspace's storage.
    const frozenAerialReportId = report.id;
    async function discardFrozenAerial(response: NextResponse): Promise<NextResponse> {
      if (frozenAerial?.status !== "verified") return response;
      try {
        const removed = await serviceSupabase.storage.from(REPORT_ARTIFACT_BUCKET).remove([frozenAerial.snapshot.storagePath]);
        if (removed.error) throw new Error(removed.error.message);
      } catch (error) {
        audit.error("report_aerial_preview_cleanup_failed", {
          reportId: frozenAerialReportId,
          storagePath: frozenAerial.snapshot.storagePath,
          message: error instanceof Error ? error.message : "remove failed",
        });
      }
      return response;
    }
    const authorizedReportForGuidedRecheck = report;
    async function recheckGuidedBeforeStorage(): Promise<NextResponse | null> {
      if (!guidedComparison) return null;
      try {
        await verifyGuidedComparisonReport({ client: supabase, workspaceId: authorizedReportForGuidedRecheck.workspace_id,
          projectId: authorizedReportForGuidedRecheck.project_id!, reportType: authorizedReportForGuidedRecheck.report_type, snapshotId: guidedComparison.snapshotId, saved: guidedComparison });
        return null;
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "The selected comparison changed before storage." }, { status: 409 });
      }
    }
    const reportTitleForPdf = typeof report.title === "string" && report.title.trim()
      ? report.title.trim()
      : "OpenPlan report";
    if (format === "pdf") {
      // See the RTP branch above: a missing browser engine is a typesetting
      // tier, not a failed deliverable.
      const rendered = await renderReportPdf(exportHtml, {
        title: reportTitleForPdf,
        generatedAt,
        footerLabel: "OpenPlan",
      });
      pdfEngine = rendered.engine;
      if (rendered.engine === "builtin") {
        audit.warn("report_pdf_builtin_typesetter_used", {
          reportId: report.id,
          pageCount: rendered.pageCount,
        });
      }
      const pdfBuffer = Buffer.from(rendered.bytes);
      const guidedRefusal = await recheckGuidedBeforeStorage();
      if (guidedRefusal) return discardFrozenAerial(guidedRefusal);
      const storagePath = `${report.workspace_id}/${report.id}/${artifactId}.pdf`;
      const notStored = await storeReportArtifactFile({
        serviceSupabase,
        audit,
        reportId: report.id,
        workspaceId: report.workspace_id,
        storagePath,
        bytes: pdfBuffer,
        contentType: "application/pdf",
      });
      if (notStored) return discardFrozenAerial(notStored);
      artifactStoragePath = storagePath;
    } else {
      const storagePath = `${report.workspace_id}/${report.id}/${artifactId}.html`;
      const guidedRefusal = await recheckGuidedBeforeStorage();
      if (guidedRefusal) return discardFrozenAerial(guidedRefusal);
      // Storage bucket allowlists compare the media type literally. Charset
      // belongs on the download response, not in the stored object's type.
      const notStored = await storeReportArtifactFile({
        serviceSupabase,
        audit,
        reportId: report.id,
        workspaceId: report.workspace_id,
        storagePath,
        bytes: Buffer.from(exportHtml, "utf8"),
        contentType: "text/html",
      });
      if (notStored) return discardFrozenAerial(notStored);
      artifactStoragePath = storagePath;
    }
    const artifactMetadata = {
      ...(guidedComparison ? { guidedComparisonSelectionV1: guidedComparison } : {}),
      safetyPlanSnapshotV1,
      generationWriteback: null,
      metadata_schema_version: "2026-04",
      htmlContent: html,
      generatedAt,
      dualDemandAgreementSnapshotsV1,
      aerialOrthoSnapshotsV1,
      // Which typesetting tier produced the stored file, so the record can
      // answer "why does this PDF look different" without re-rendering it.
      pdfEngine,
      auditability: {
        posture: "structured_packet_v1",
        note: "This output assembles structured records and linked run evidence as a review packet with explicit provenance.",
      },
      sourceContext: {
        reportOrigin: engagementProvenance?.origin ?? "report_builder",
        reportReason: engagementProvenance?.reason ?? null,
        projectUpdatedAt: projectRow.updated_at,
        projectGeographyReadState,
        jurisdictionReadiness,
        linkedRunCount: linkedRuns.length,
        citedModelRunCount: citedModelRuns.length,
        citedCountyRunCount: citedCountyRuns.length,
        citedModelRuns: citedModelRuns.map((run) => ({
          id: run.id,
          runTitle: run.run_title,
          engineKey: run.engine_key,
          status: run.status,
        })),
        citedCountyRuns: citedCountyRuns.map((run) => ({
          id: run.id,
          runName: run.run_name,
          stage: run.stage,
        })),
        guidedComparisonSelectionV1: guidedComparison,
        scenarioSetLinkCount: scenarioSetLinks.length,
        scenarioSetLinks,
        scenarioSpineSummary,
        deliverableCount: deliverablesResult.data?.length ?? 0,
        riskCount: risksResult.data?.length ?? 0,
        issueCount: issuesResult.data?.length ?? 0,
        decisionCount: decisionsResult.data?.length ?? 0,
        meetingCount: meetingsResult.data?.length ?? 0,
        stageGateSnapshot,
        projectRecordsSnapshot,
        projectFundingSnapshot,
        projectFundingProfileScan,
        fundingSourceContextReadiness,
        evidenceChainSummary,
        safetyEvidenceReadStatus: safetyEvidence === null ? "failed" : "readable",
        safetyKsiConcentrationReadStatus:
          safetyKsiConcentrations === null ? "failed" : "readable",
        safetyKsiEquityReadStatus: safetyKsiEquityTracts === null ? "failed" : "readable",
        safetyAcquisitionCount: safetyEvidence?.length ?? null,
        aerialEvidenceSourceContext,
        modelingEvidence: modelingEvidenceMetadata,
        modelingEvidenceCount: modelingEvidenceMetadata.length,
        modelingEvidenceClaimStatuses,
        // Which sections carry an operator-accepted AI narrative, with the
        // grounding stats and the staleness verdict computed at THIS
        // generation — the artifact record can answer "was that block
        // AI-assisted, and was it current?" without re-deriving anything.
        acceptedAiNarratives: acceptedNarratives.map((narrative) => ({
          draftId: narrative.draftId,
          sectionKey: narrative.sectionKey,
          model: narrative.model,
          groundedSentenceCount: narrative.groundedSentenceCount,
          totalSentenceCount: narrative.totalSentenceCount,
          acceptedAt: narrative.acceptedAt,
          operatorEdited: narrative.operatorEdited,
          staleAtGeneration: narrative.stale,
        })),
        acceptedAiNarrativeCount: acceptedNarratives.length,
        engagementCampaignId:
          engagement?.campaign.id ?? engagementProvenance?.campaign.id ?? null,
        engagementCampaignSnapshot: engagementProvenance?.campaign ?? null,
        engagementSnapshotCapturedAt: engagementProvenance?.capturedAt || null,
        engagementCountsSnapshot: engagementProvenance?.counts ?? null,
        engagementCampaignCurrent:
          engagement?.campaign
            ? {
                id: engagement.campaign.id,
                title: engagement.campaign.title,
                summary: engagement.campaign.summary,
                status: engagement.campaign.status,
                engagementType: engagement.campaign.engagement_type,
                updatedAt: engagement.campaign.updated_at,
              }
            : null,
        engagementItemCount: engagement?.counts.totalItems ?? 0,
        engagementReadyForHandoffCount:
          engagement?.counts.moderationQueue.readyForHandoffCount ?? 0,
        auditWarningCount: runAudit.reduce(
          (count, item) => count + item.gate.missingArtifacts.length,
          0
        ),
      },
      runAudit,
      generationMode: format === "pdf" ? "structured_pdf_packet" : "structured_html_packet",
    };

    const artifactInsert = {
      id: artifactId, report_id: report.id, artifact_kind: format,
      storage_path: artifactStoragePath, generated_by: user.id, generated_at: generatedAt,
      metadata_json: artifactMetadata,
    };
    // Selected comparison artifacts require the server-only insert guard after
    // both verifier passes. Report writeback stays caller-scoped; Safety keeps
    // its separate atomic persistence RPC.
    const artifactClient = guidedComparison ? serviceSupabase : supabase;
    const { data: artifact, error: artifactError } = safetyPlanSnapshotV1
      ? { data: artifactInsert, error: null }
      : await artifactClient.from("report_artifacts").insert(artifactInsert)
          .select("id, report_id, artifact_kind, generated_at, metadata_json").single();

    if (artifactError || !artifact) {
      audit.error("artifact_insert_failed", {
        reportId: report.id,
        message: artifactError?.message ?? "unknown",
        code: artifactError?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to persist report artifact" }, { status: 500 });
    }

    // See the RTP branch: a link to the FILE when one was stored.
    const latestArtifactUrl = artifactStoragePath
      ? `/api/reports/${report.id}/artifacts/${artifact.id}/download`
      : `/reports/${report.id}#artifact-${artifact.id}`;
    const artifactHistoryEntry = buildArtifactHistoryEntry({
      artifactId: artifact.id,
      artifactKind: format,
      generatedAt,
      generatedBy: user.id,
      generationMode: artifactMetadata.generationMode,
      sourceContext: artifactMetadata.sourceContext,
    });
    const nextMetadataJson = {
      ...appendArtifactHistory(report.metadata_json, artifactHistoryEntry),
      queueTrace: {
        action: report.generated_at ? "refresh_artifact" : "generate_first_artifact",
        actedAt: generatedAt,
        actorUserId: user.id,
        source: "reports.generate",
        detail: report.generated_at ? "Refreshed report artifact." : "Generated first report artifact.",
      },
    };

    const reportUpdate = {
      status: "generated" as const, generated_at: generatedAt,
      latest_artifact_kind: format, latest_artifact_url: latestArtifactUrl,
      metadata_json: nextMetadataJson,
      rtp_basis_stale: false as const, rtp_basis_stale_reason: null,
      rtp_basis_stale_run_id: null, rtp_basis_stale_marked_at: null,
    };
    const reportUpdateResult = safetyPlanSnapshotV1
      ? await persistSafetyPlanGeneration({
          client: createServiceRoleClient(), actorId: user.id, snapshot: safetyPlanSnapshotV1,
          artifact: artifactInsert, reportUpdate,
        })
      : await finishReportGeneration({
          client: supabase, reportId: report.id, reportUpdatedAt: report.updated_at,
          artifactId: artifact.id, artifactMetadata, update: reportUpdate,
          legacyUpdate: { status: "generated", generated_at: generatedAt, latest_artifact_kind: format, latest_artifact_url: latestArtifactUrl },
        });
    const { error: reportUpdateError } = reportUpdateResult;
    if (reportUpdateError) {
      audit.error("report_update_failed", { reportId: report.id, message: reportUpdateError.message, code: reportUpdateError.code ?? null });
      let cleanupPending = false;
      if (safetyPlanSnapshotV1 && "storageDisposition" in reportUpdateResult && reportUpdateResult.storageDisposition === "remove_unpersisted" && artifactStoragePath) {
        try {
          const removed = await serviceSupabase.storage.from(REPORT_ARTIFACT_BUCKET).remove([artifactStoragePath]);
          if (removed.error) throw new Error(removed.error.message);
        } catch {
          cleanupPending = true;
          audit.error("refused_safety_artifact_cleanup_failed", { reportId: report.id, artifactId: artifact.id });
        }
      }
      return NextResponse.json({ error: reportUpdateResult.status === 409 ? reportUpdateError.message : "Failed to update report generation status", ...(cleanupPending ? { cleanupPending: true } : {}) }, { status: reportUpdateResult.status });
    }

    audit.info("report_generated", {
      reportId: report.id,
      artifactId: artifact.id,
      format,
      storagePath: artifactStoragePath,
      userId: user.id,
      linkedRunCount: linkedRuns.length,
      modelingEvidenceCount: modelingEvidenceMetadata.length,
      modelingEvidenceClaimStatuses,
      durationMs: Date.now() - startedAt,
    });

    const executionCompletedAt = new Date().toISOString();
    const executionStartedAt = new Date(startedAt).toISOString();
    const { error: executionAuditError } = await recordAssistantActionExecution(serviceSupabase, {
      workspaceId: report.workspace_id,
      userId: user.id,
      actionKind: "generate_report_artifact",
      auditEvent: "planner_agent.generate_report_artifact",
      approval: "safe",
      regrounding: "refresh_preview",
      outcome: "succeeded",
      ...assistantActionAuditIdentity(approval),
      inputSummary: {
        reportId: report.id,
        artifactId: artifact.id,
        linkedRunCount: linkedRuns.length,
      },
      startedAt: executionStartedAt,
      completedAt: executionCompletedAt,
    }).catch((error: unknown) => ({
      error: { message: error instanceof Error ? error.message : "The report action audit could not be saved.", code: null },
    }));

    if (executionAuditError) {
      audit.warn("assistant_action_execution_audit_failed", {
        reportId: report.id,
        artifactId: artifact.id,
        message: executionAuditError.message,
        code: executionAuditError.code ?? null,
      });
    }

    return NextResponse.json(
      {
        reportId: report.id,
        artifactId: artifact.id,
        format,
        latestArtifactUrl,
        storagePath: artifactStoragePath,
        warnings: runAudit.flatMap((item) =>
          item.gate.missingArtifacts.map((missingArtifact) => ({
            runId: item.runId,
            missingArtifact,
          }))
        ),
      },
      { status: 200 }
    );
  } catch (error) {
    audit.error("reports_generate_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json({ error: "Unexpected error while generating report" }, { status: 500 });
  }
}
