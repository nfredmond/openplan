import "server-only";
import { cache } from "react";
/** One source-aware packet decision for Reports, Projects and My Work. Reads write nothing. */

import { isOrdinaryUsdAward, type ComparableAward } from "@/lib/grants/award-handoff";
import { awardMatchFields, matchTargetFields } from "@/lib/projects/funding-read-fields";
import { compareMatchFacts, loadMatchEvidence, matchTargetChanged, projectMatch, savedMatchLimitation, type MatchFacts } from "@/lib/projects/match-coverage";
import { groupByProject } from "@/lib/rtp/plan-reads";
import { parseStoredFundingSnapshot, getReportPacketFreshness, type ReportJurisdictionState, type ReportPacketFreshness } from "./catalog";
import { readScopedGuidedComparisonBinding } from "./guided-comparison-binding";
import { reportJurisdictionState } from "./jurisdiction-freshness";
import { PACKET_FRESHNESS_LABELS } from "./packet-labels";
import {
  classifyPacketFreshness,
  RTP_BASIS_STALE_FALLBACK_REASON,
  type PacketArtifact,
  type PacketFreshnessStanding,
  type RtpBasisStaleFlag,
} from "./packet-freshness-rules";
import {
  artifactGenerationWritebackIsCurrent,
  artifactSafetyEvidenceReadFailed,
  buildReportRegistryDriftSummary,
  resolveTrackedReportSourceUpdatedAt,
} from "./report-registry-freshness";
import { compareRtpPacketWithPlan, type RtpLivePlan, type RtpPacketComparison } from "./rtp-packet-plan";
import { loadRtpLivePlans, type RtpPacketTarget, type RegionalPlanReads } from "./rtp-packet-plan-reads";
import { packetSafetyStanding, type PacketSafetyStanding } from "./packet-safety-standing";
import { describeUncomparedSources, formatDriftLabelList, reportUncomparedSourceLabel, type ReportDriftSummary } from "./source-review-posture";
import type { ProjectJurisdictionRow } from "@/lib/projects/project-jurisdiction";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { hasUniqueKeys, inBatches, readEveryPageAsResult, type PagedReadOptions } from "@/lib/supabase/paged-read";

/** The report columns the registry rule reads. */
export type RegistryFreshnessReport = {
  id: string;
  workspace_id: string;
  project_id: string | null;
  report_type: string;
  rtp_cycle_id?: string | null;
  engagement_campaign_id?: string | null;
  rtp_basis_stale?: boolean;
  rtp_basis_stale_reason?: string | null;
  latest_artifact_kind: string | null;
  generated_at: string | null;
  updated_at: string;
  metadata_json?: Record<string, unknown> | null;
};

export type RegistryPacketFreshnessEvaluation = {
  packetGeneratedAt: string | null;
  safetyUpdatedAt: string | null;
  jurisdictionState: ReportJurisdictionState;
  generationWritebackCurrent: boolean | undefined;
  /** Freshness before the guided comparison is applied; the drift summary reads this one. */
  trackedPacketFreshness: ReportPacketFreshness;
  /** What the registry shows. */
  packetFreshness: ReportPacketFreshness;
  guidedComparison: { liveEvidenceStatus?: "unassessed"; problem: string | null } | undefined;
  sourceReviewDriftSummary: ReportDriftSummary;
  /** What a regional plan's packet printed beside the plan now. Null for other reports and before a first packet. */
  planComparison: RtpPacketComparison | null;
};

/** A denied profile must not hide a verified withdrawal, or vice versa. */
function projectMatchStanding(saved: MatchFacts | undefined, live: MatchFacts | undefined, target: number | null | undefined) {
  const changed: string[] = [], unassessed: string[] = [];
  if (!saved) return { changed, unassessed };
  const limitation = savedMatchLimitation(saved);
  if (limitation) unassessed.push(limitation);
  if (target === undefined && (saved.awardMatches || saved.localMatchNeedAmount !== null)) unassessed.push("Project match target unavailable");
  let requirementsChanged = target !== undefined && matchTargetChanged(saved, target);
  if (saved.recordedMatchRequirement !== undefined) {
    if (!live) {
      unassessed.push("Award match requirements unavailable");
      if (!limitation) unassessed.push("Match contributions unavailable");
    } else {
      const match = compareMatchFacts(saved, target === undefined
        ? { ...live, localMatchNeedAmount: saved.localMatchNeedAmount, remainingMatchGap: null } : live);
      requirementsChanged ||= match.requirementsChanged;
      if (!limitation && !match.contributionsChecked) unassessed.push("Match contributions unavailable");
      if (match.contributionsChanged || match.historyChanged) changed.push("Match contributions");
    }
  }
  if (requirementsChanged) changed.push("Match requirements");
  return { changed, unassessed };
}

/** A plan rewritten from end to end names its first changes and counts the rest. */
function nameChanges(labels: string[]) {
  return formatDriftLabelList(labels.length > 6 ? [...labels.slice(0, 5), `${labels.length - 5} more`] : labels);
}

/** Compare the registry's tracked sources, receipt, jurisdiction and saved comparison for every surface. */
export function evaluateRegistryPacketFreshness(input: {
  report: RegistryFreshnessReport;
  latestArtifact: PacketArtifact | null;
  rtpCycleUpdatedAt: string | null;
  /** The report's project as read from this workspace, or undefined when absent. */
  project: ProjectJurisdictionRow | undefined;
  artifactsReadFailed: boolean;
  safetyStanding: PacketSafetyStanding;
  matchStanding: { changed: string[]; unassessed: string[] };
  safetyReadFailed: boolean;
  /** The regional plan as it is now. Null for a report that is not a plan's packet. */
  livePlan: RtpLivePlan | null;
}): RegistryPacketFreshnessEvaluation {
  const { report, latestArtifact } = input;
  const packetGeneratedAt = latestArtifact?.generated_at ?? report.generated_at;
  const safetyUpdatedAt = null;
  const generationWritebackCurrent = artifactGenerationWritebackIsCurrent(latestArtifact?.metadata_json, report.updated_at);
  // Report targets are mutually exclusive. Cycle packets record the cycle revision,
  // not the jurisdiction fingerprint of any single project in the regional plan.
  const cycleOnly = Boolean(report.rtp_cycle_id && !report.project_id && !report.engagement_campaign_id);
  const source = asRecord(latestArtifact?.metadata_json?.sourceContext);
  const planComparison = cycleOnly && latestArtifact && input.livePlan &&
    (source?.rtpCycleId === report.rtp_cycle_id || (source?.rtpCycleId == null && source?.planRecord === undefined))
    ? compareRtpPacketWithPlan({ metadata: latestArtifact.metadata_json, generatedAt: latestArtifact.generated_at, live: input.livePlan })
    : null;
  // A compared packet names what changed. The plan row's own timestamp moves for edits the packet never showed.
  const rtpCycleUpdatedAt = planComparison ? null : input.rtpCycleUpdatedAt;
  const cycleUnverified = cycleOnly && (
    input.artifactsReadFailed || !planComparison || generationWritebackCurrent !== true ||
    source?.reportOrigin !== "rtp_cycle_packet" || source.rtpCycleId !== report.rtp_cycle_id ||
    !input.rtpCycleUpdatedAt || !Number.isFinite(Date.parse(input.rtpCycleUpdatedAt)) ||
    // Without a full record, the plan's saved date must be one the current plan could follow.
    (planComparison.countsOnly && !(Date.parse(String(source.rtpCycleUpdatedAt)) <= Date.parse(input.rtpCycleUpdatedAt))) ||
    !latestArtifact || !Number.isFinite(Date.parse(latestArtifact.generated_at))
  );
  const jurisdictionState: ReportJurisdictionState = input.artifactsReadFailed
    ? "unavailable"
    // A campaign packet has no project either, so it has no baseline to have lost.
    : !report.project_id ? "not-applicable" : reportJurisdictionState(latestArtifact?.metadata_json, input.project);
  const computedPacketFreshness = getReportPacketFreshness({
    latestArtifactKind: report.latest_artifact_kind,
    jurisdictionState,
    generationWritebackCurrent,
    generatedAt: packetGeneratedAt,
    updatedAt: resolveTrackedReportSourceUpdatedAt({
      generatedAt: packetGeneratedAt,
      reportUpdatedAt: report.updated_at,
      cycleUpdatedAt: rtpCycleUpdatedAt,
      artifactMetadata: latestArtifact?.metadata_json ?? null,
      safetyUpdatedAt,
    }),
  });
  const packetSafetyEvidenceReadFailed = artifactSafetyEvidenceReadFailed(latestArtifact?.metadata_json);
  let guidedComparison: { liveEvidenceStatus?: "unassessed"; problem: string | null } | undefined;
  let guidedSelectionChanged = false;
  try {
    const scope = { ...report, metadata_json: report.metadata_json ?? null };
    const projectScope = report.project_id ? { id: report.project_id, workspace_id: report.workspace_id } : null;
    const saved = readScopedGuidedComparisonBinding({ reportId: report.id, report: scope, project: projectScope });
    const retained = readScopedGuidedComparisonBinding({ reportId: report.id,
      report: { ...scope, metadata_json: latestArtifact?.metadata_json ?? null }, project: projectScope });
    guidedSelectionChanged = Boolean(packetGeneratedAt && saved?.bindingSha256 !== retained?.bindingSha256);
    if (saved || retained) guidedComparison = { liveEvidenceStatus: "unassessed" as const, problem: null };
  } catch (error) {
    guidedComparison = { problem: error instanceof Error ? error.message : "The saved comparison binding cannot be checked." };
  }
  const { matchStanding } = input;
  const safetyReadLimitation = packetSafetyEvidenceReadFailed
    ? "This packet recorded a failed project crash-evidence read. Review the unavailable evidence; that failure does not establish a source change."
    : input.safetyReadFailed && report.project_id
      ? "Project-linked crash evidence could not be checked. This is an unassessed source, not an observed change."
      : null;
  const readLimitations = [safetyReadLimitation, ...matchStanding.unassessed.map(label => label + ".")].filter(Boolean).join(" ");
  const trackedPacketFreshness: ReportPacketFreshness = readLimitations && computedPacketFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET
    ? { ...computedPacketFreshness,
        label: computedPacketFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT ? "Source evidence unassessed" : computedPacketFreshness.label,
        tone: "warning" as const,
        detail: `${computedPacketFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT ? "" : `${computedPacketFreshness.detail} `}${readLimitations}` }
    : computedPacketFreshness;
  let packetFreshness: ReportPacketFreshness = (trackedPacketFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT || trackedPacketFreshness.label === "Source evidence unassessed") && guidedComparison
    ? guidedComparison.problem || guidedSelectionChanged
      ? { label: guidedComparison.problem ? "Comparison evidence unassessed" : PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning" as const,
          detail: guidedComparison.problem ?? "The saved guided comparison differs from the retained artifact." }
      : { label: "Comparison evidence unassessed", tone: "warning" as const,
          detail: "The saved comparison binding is checked. Live files and their source history remain unassessed; save and generation check them again." }
    : trackedPacketFreshness;
  const limits = [
    planComparison?.unchecked.length ? "Could not check: " + nameChanges(planComparison.unchecked) + "." : "",
    planComparison?.countsOnly ? "This file was made by a different version of OpenPlan, so only its saved counts were compared." : "",
    planComparison?.savedSince.length ? "Saved since: " + nameChanges(planComparison.savedSince) + "." : "",
    planComparison?.countsOnly ? "Make a new file to check everything." : "",
  ];
  const explain = (first: string) => [first, ...limits].filter(Boolean).join(" ");
  if (planComparison?.changedLabels.length && packetFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET) {
    packetFreshness = { label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning",
      detail: explain("Changed since this packet was made: " + nameChanges(planComparison.changedLabels) + ".") };
  } else if ((cycleUnverified || planComparison?.unread) && packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT) {
    packetFreshness = { label: "Source evidence unassessed", tone: "warning",
      detail: explain(cycleUnverified ? "The RTP cycle and report revision could not be fully checked." : "") };
  } else if (planComparison && packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT) {
    packetFreshness = { ...packetFreshness, detail: "The printed plan details and sections match the current plan." };
  }
  if (report.rtp_basis_stale && packetFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET) {
    const reason = report.rtp_basis_stale_reason?.trim() || RTP_BASIS_STALE_FALLBACK_REASON;
    packetFreshness = { label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning",
      detail: packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT ? reason : `${packetFreshness.detail} ${reason}` };
  }
  const sourceReviewDriftSummary = buildReportRegistryDriftSummary({
    packetFreshnessLabel: packetFreshness.label,
    generatedAt: packetGeneratedAt,
    reportUpdatedAt: report.updated_at,
    rtpCycleUpdatedAt,
    safetyUpdatedAt,
    safetyEvidenceReadFailed: packetSafetyEvidenceReadFailed,
    jurisdictionState,
    generationWritebackCurrent,
    unassessedLabels: [
      ...matchStanding.unassessed,
      ...(input.safetyReadFailed && report.project_id ? ["Live crash evidence unavailable"] : []),
      ...(cycleUnverified ? [input.rtpCycleUpdatedAt ? "Linked RTP cycle cannot be verified" : "Linked RTP cycle unavailable"] : []),
      ...(planComparison?.unchecked ?? []),
      ...(planComparison?.countsOnly ? ["Only the saved counts were compared"] : []),
      ...(planComparison?.savedSince.map((label) => label + " saved since") ?? []),
      ...input.safetyStanding.unassessed,
    ],
  });
  if (report.rtp_basis_stale && packetFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET) {
    sourceReviewDriftSummary.reviewLabels = [...(sourceReviewDriftSummary.reviewLabels ?? []), report.rtp_basis_stale_reason?.trim() || RTP_BASIS_STALE_FALLBACK_REASON];
  }
  sourceReviewDriftSummary.labels.push(...(planComparison?.changedLabels ?? []), ...matchStanding.changed, ...input.safetyStanding.changed);
  if (matchStanding.changed.length && packetFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET) {
    const prior = packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT ? "" : " " + packetFreshness.detail;
    packetFreshness = { label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning",
      detail: nameChanges(matchStanding.changed) + " changed since this packet was made." + prior };
  }
  sourceReviewDriftSummary.changedCount = sourceReviewDriftSummary.labels.length;
  if (input.safetyStanding.changed.length && packetFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET) {
    packetFreshness = { label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning",
      detail: `${input.safetyStanding.changed.join("; ")} changed after generation. Review the selected evidence before regenerating. ${packetFreshness.detail}` };
  } else if (input.safetyStanding.unassessed.length && packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT) {
    packetFreshness = { label: "Source evidence unassessed", tone: "warning", detail: `${input.safetyStanding.unassessed.join("; ")}. Review the retained source revision before release use.` };
  }
  if (guidedSelectionChanged) {
    sourceReviewDriftSummary.labels.push("Selected guided comparison");
    sourceReviewDriftSummary.changedCount = sourceReviewDriftSummary.labels.length;
    sourceReviewDriftSummary.totalCount = sourceReviewDriftSummary.labels.length;
  }
  sourceReviewDriftSummary.totalCount = sourceReviewDriftSummary.labels.length + (sourceReviewDriftSummary.unassessedLabels?.length ?? 0) + (sourceReviewDriftSummary.reviewLabels?.length ?? 0);
  // No read here covers a campaign's comments or a land use plan, so the packet is not called current.
  const uncomparedSource = reportUncomparedSourceLabel(report);
  if (uncomparedSource && packetFreshness.label !== PACKET_FRESHNESS_LABELS.NO_PACKET) {
    sourceReviewDriftSummary.uncomparedLabels = [uncomparedSource];
    if (packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT) {
      packetFreshness = { label: "Source evidence unassessed", tone: "neutral", detail: describeUncomparedSources([uncomparedSource]) };
    }
  }
  return {
    packetGeneratedAt,
    safetyUpdatedAt,
    jurisdictionState,
    generationWritebackCurrent,
    trackedPacketFreshness,
    packetFreshness,
    guidedComparison,
    sourceReviewDriftSummary,
    planComparison,
  };
}

// ── The reader ──────────────────────────────────────────────────────────────

/**
 * One row per report, its latest artifact embedded. The `!report_id` hint names
 * the foreign key, so the embed stays unambiguous whatever join tables later
 * reference both tables.
 */
// Keep this projection literal so the schema scanner checks the report columns.
// A separate test compares the embedded place fields with the project scope list.
export const PACKET_FRESHNESS_REPORT_SELECT =
  `id, workspace_id, project_id, rtp_cycle_id, engagement_campaign_id, title, report_type, status, generated_at, latest_artifact_kind, updated_at, metadata_json, rtp_basis_stale, rtp_basis_stale_reason, rtp_basis_stale_marked_at, modeling_county_run_id, rtp_cycles(id, workspace_id, updated_at, title, status, geography_label, horizon_start_year, horizon_end_year, adoption_target_date, public_review_open_at, public_review_close_at, summary, financial_basis_year, annual_inflation_rate, workspaces(time_zone, home_geography_source, home_geography_kind, home_geography_ref, home_geography_label, home_country_code, home_subdivision_code)), projects(id, workspace_id, name, updated_at, jurisdiction_context, place_source, place_kind, place_ref, place_label, place_country_code, place_subdivision_code, place_min_lon, place_min_lat, place_max_lon, place_max_lat, place_set_at), report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text, generationWriteback:metadata_json->generationWriteback::text, guidedComparisonSelectionV1:metadata_json->guidedComparisonSelectionV1::text, safetyPlanSnapshotV1:metadata_json->safetyPlanSnapshotV1::text, safetyPlanSnapshotV2:metadata_json->safetyPlanSnapshotV2::text, dualDemandAgreementSnapshotsV1:metadata_json->dualDemandAgreementSnapshotsV1::text, aerialOrthoSnapshotsV1:metadata_json->aerialOrthoSnapshotsV1::text)`;

/**
 * Artifact metadata also holds the whole report document, which no list needs,
 * so only the keys a reader uses are selected. Add a key above before reading
 * it from an entry. Each is cast to text because the readers tell an explicit
 * null from a missing key: the cast answers "null" for one and NULL for the other.
 */
const ARTIFACT_METADATA_KEYS = [...PACKET_FRESHNESS_REPORT_SELECT.matchAll(/(\w+):metadata_json->\1::text/g)].map((match) => match[1]);

/** The selected keys the artifact stores, or null when it stores none of them. */
function readArtifactMetadata(artifactRow: Record<string, unknown>): Record<string, unknown> | null {
  const stored = ARTIFACT_METADATA_KEYS.flatMap((key) => {
    const text = artifactRow[key];
    return typeof text === "string" ? [[key, JSON.parse(text) as unknown]] : [];
  });
  return stored.length ? Object.fromEntries(stored) : null;
}

/** Selected-source comparisons need the acquisition identity and its statement revision. */
export const PACKET_FRESHNESS_SAFETY_SELECT = "id, project_id, created_at, evidence_revision";

/** Retained source context can be large, so report pages are small. */
const REPORT_PAGE_SIZE = 100;

type ReadError = { message: string; code?: string | null };
type PageResult = { data: unknown[] | null; error: ReadError | null; count?: number | null };
type FreshnessQuery = PromiseLike<PageResult> & {
  eq(column: string, value: string): FreshnessQuery;
  in(column: string, values: readonly string[]): FreshnessQuery;
  contains(column: string, value: Record<string, unknown>): FreshnessQuery;
  not(column: string, operator: string, value: unknown): FreshnessQuery;
  order(column: string, options: { ascending: boolean; referencedTable?: string }): FreshnessQuery;
  limit(count: number, options?: { referencedTable?: string }): FreshnessQuery;
  range(from: number, toInclusive: number): FreshnessQuery;
};
type PacketFreshnessClient = { from(table: string): { select(columns: string, options?: { count: "exact" }): FreshnessQuery } };
/** Each paged read asks for its exact total, so it ends without a further empty page. */
const COUNTED = { count: "exact" } as const;

export type ReportPacketFreshnessEntry = {
  reportId: string;
  report: RegistryFreshnessReport;
  title: string;
  status: string | null;
  projectId: string | null;
  projectName: string | null;
  updatedAt: string;
  freshness: ReportPacketFreshness;
  basisStale: RtpBasisStaleFlag | null;
  standing: PacketFreshnessStanding;
  latestArtifact: PacketArtifact | null;
  evaluation: RegistryPacketFreshnessEvaluation;
  /** The regional plan behind a board packet as it is now, when it was read. */
  livePlan: RtpLivePlan | null;
};

type PacketFreshnessReadFailure = { label: string; message: string; pending: boolean };

/** A generated packet with no readable metadata cannot establish absent support. */
export function packetEvidenceUnavailable(entry: ReportPacketFreshnessEntry | undefined) {
  if (!entry) return true;
  const generated = entry.report.generated_at || entry.report.latest_artifact_kind || entry.latestArtifact;
  return Boolean(generated && !entry.latestArtifact?.metadata_json);
}

export type ReportPacketFreshnessLoad = {
  entries: ReportPacketFreshnessEntry[];
  /** An empty list after a failed report page cannot establish absence. */
  reportsUnavailable: boolean;
  /** Each read that failed or was cut short, named. An entry list beside a failure is partial. */
  failures: PacketFreshnessReadFailure[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return asRecord(value[0]);
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function failure(label: string, error: ReadError): PacketFreshnessReadFailure {
  return { label, message: error.message, pending: looksLikePendingSchema(error.message) };
}

async function readPaged(
  label: string,
  build: (from: number, toInclusive: number) => PromiseLike<PageResult>,
  { inScope, ...options }: PagedReadOptions & { inScope?: (row: Record<string, unknown>) => boolean } = {},
): Promise<{ rows: Array<Record<string, unknown>>; failure: PacketFreshnessReadFailure | null }> {
  try {
    const result = await readEveryPageAsResult<unknown, ReadError>(build, `The ${label} read stopped before its last page.`, { exactCount: true, ...options });
    if (result.error) return { rows: [], failure: failure(label, result.error) };
    const rows = (result.data ?? []) as Array<Record<string, unknown>>;
    if (inScope && rows.some(row => !row || !inScope(row))) {
      return { rows: [], failure: failure(label, { message: "The returned records did not match the request." }) };
    }
    return { rows, failure: null };
  } catch (error) {
    return { rows: [], failure: failure(label, { message: error instanceof Error ? error.message : "read threw" }) };
  }
}

type PacketRead = Awaited<ReturnType<typeof readPaged>>;

/** Share three slots across the batch reads, keeping the caller's order even on failure. */
async function readPacketBatches(jobs: Array<() => Promise<PacketRead>>) {
  const results: PacketRead[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await jobs[index]();
    }
  }));
  return results;
}

function completeRead(batches: PacketRead[], identity?: { key: string; label: string }): PacketRead {
  const failed = batches.find((batch) => batch.failure);
  if (failed) return failed;
  const rows = batches.flatMap((batch) => batch.rows);
  if (identity && !hasUniqueKeys(rows, identity.key)) {
    return { rows: [], failure: failure(identity.label, { message: "The records could not be verified." }) };
  }
  return { rows, failure: null };
}

/**
 * Read every report in a workspace (or one project) and judge each packet by
 * the shared rule. Reads: the reports with their latest artifact, RTP cycle
 * and project embedded, relevant crash acquisitions and retained project match sources. Reads are paged to completion.
 */
export async function loadReportPacketFreshness(
  supabase: unknown,
  options: PacketFreshnessScope
): Promise<ReportPacketFreshnessLoad> {
  return options.projectId || options.reportIds
    ? readReportPacketFreshness(supabase, options)
    : workspacePacketFreshnessForRequest(supabase, options.workspaceId);
}

type PacketFreshnessScope = {
  workspaceId: string; projectId?: string | null; reportIds?: readonly string[];
  /** Also read the plan behind a board packet that has no file yet, for a page that shows the plan. */
  plansWithoutPacket?: boolean;
  /** What the plan list has already read for these plans, so the packets are compared with the same rows. */
  regional?: RegionalPlanReads;
};

/** Dashboard and Grants ask about the whole workspace more than once per page. The client is part of the key, so no caller sees another's read. */
const workspacePacketFreshnessForRequest = cache((supabase: unknown, workspaceId: string) =>
  readReportPacketFreshness(supabase, { workspaceId }));

async function readReportPacketFreshness(
  supabase: unknown,
  options: PacketFreshnessScope
): Promise<ReportPacketFreshnessLoad> {
  const client = supabase as PacketFreshnessClient;
  const projectId = options.projectId ?? null;

  if (options.reportIds?.length === 0) return { entries: [], failures: [], reportsUnavailable: false };
  // Bound each id filter as well as each response, including a portfolio's report list.
  const idBatches = options.reportIds ? inBatches([...new Set(options.reportIds)], REPORT_PAGE_SIZE) : [null];
  const reportsRead = completeRead(await readPacketBatches(idBatches.map((ids) => () =>
    readPaged("report packets", (from, to) => {
      let query = client.from("reports").select(PACKET_FRESHNESS_REPORT_SELECT, COUNTED).eq("workspace_id", options.workspaceId);
      if (projectId) query = query.eq("project_id", projectId);
      if (ids) query = query.in("id", ids);
      return query.order("generated_at", { ascending: false, referencedTable: "report_artifacts" })
        .order("id", { ascending: false, referencedTable: "report_artifacts" })
        .limit(1, { referencedTable: "report_artifacts" })
        .order("updated_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
    }, {
      pageSize: REPORT_PAGE_SIZE, exactCount: "required",
      inScope: row => row.workspace_id === options.workspaceId && (!projectId || row.project_id === projectId)
        && (!ids || ids.includes(row.id as string)),
    })
  )), { key: "id", label: "report packets" });
  const verifiedCycle = (row: Record<string, unknown>) => {
    const cycle = asRecord(row.rtp_cycles);
    return cycle && cycle.workspace_id === row.workspace_id && cycle.id === row.rtp_cycle_id ? cycle : null;
  };
  const artifacts = new Map(reportsRead.rows.map((row) => {
    const artifactRow = asRecord(row.report_artifacts);
    const latestArtifact: PacketArtifact | null = artifactRow && typeof artifactRow.generated_at === "string"
      ? {
          id: asText(artifactRow.id) ?? undefined,
          generated_at: artifactRow.generated_at,
          metadata_json: readArtifactMetadata(artifactRow),
        }
      : null;
    return [row.id, latestArtifact] as const;
  }));
  // Needs only the reports, so it does not wait for the reads below. Its own catch keeps a failure from going unhandled meanwhile.
  const livePlansRead = loadRtpLivePlans(supabase, options.workspaceId, reportsRead.rows.flatMap((row) => {
    const artifact = artifacts.get(row.id);
    const cycle = verifiedCycle(row) as RtpPacketTarget["cycle"] | null;
    return cycle && (artifact || options.plansWithoutPacket) ? [{
      reportId: String(row.id), cycle, generated: !!artifact, title: asText(row.title),
      modelId: asText(row.modeling_county_run_id), source: asRecord(artifact?.metadata_json?.sourceContext),
    }] : [];
  }), options.plansWithoutPacket, options.regional).catch(() => ({
    plans: new Map<string, RtpLivePlan>(),
    failures: [{ label: "the regional plan records", error: { message: "The regional plan could not be read in full." } }],
  }));
  // Stored metadata that is not an object answers no key at all, as an empty object does.
  // Ask which it is, so an unreadable packet is never taken for one that recorded nothing.
  const keylessArtifactIds = reportsRead.rows.flatMap((row) => {
    const artifactRow = asRecord(row.report_artifacts);
    return artifactRow && ARTIFACT_METADATA_KEYS.every((key) => typeof artifactRow[key] !== "string") ? [String(artifactRow.id)] : [];
  });
  const metadataReads = inBatches(keylessArtifactIds).map((ids) => () =>
    readPaged("report packets", (from, to) => client.from("report_artifacts").select("id", COUNTED)
      .in("id", ids).contains("metadata_json", {}).order("id", { ascending: true }).range(from, to))
  );
  const relevantProjectIds = [...new Set(reportsRead.rows.flatMap((row) => typeof row.project_id === "string" ? [row.project_id] : []))];
  const safetyReads = inBatches(relevantProjectIds).map((ids) => () =>
    readPaged("project crash evidence used for packet freshness", (from, to) => {
      let query = client.from("safety_crash_ingests").select(PACKET_FRESHNESS_SAFETY_SELECT, COUNTED).eq("workspace_id", options.workspaceId);
      query = projectId ? query.eq("project_id", projectId) : query.in("project_id", ids);
      return query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
    })
  );
  // Read only what a saved project scan can compare. Several reports can share one project.
  const saved = new Map<string, MatchFacts>();
  const profiles = new Set<string>(), awards = new Set<string>(), ledgers = new Set<string>();
  for (const row of reportsRead.rows) {
    if (typeof row.id !== "string" || typeof row.project_id !== "string") continue;
    const facts = parseStoredFundingSnapshot(artifacts.get(row.id)?.metadata_json);
    if (!facts || facts.comparableFunding) continue;
    saved.set(row.id, facts);
    if (facts.awardMatches || facts.localMatchNeedAmount !== null) profiles.add(row.project_id);
    if (facts.recordedMatchRequirement === undefined) continue;
    awards.add(row.project_id);
    if (!savedMatchLimitation(facts)) ledgers.add(row.project_id);
  }
  const profileReads = inBatches([...profiles]).map(ids => () =>
    readPaged("project match targets", (from, to) => client.from("project_funding_profiles")
      .select("project_id, local_match_need_amount", COUNTED).eq("workspace_id", options.workspaceId)
      .in("project_id", ids).order("id", { ascending: true }).range(from, to),
      { exactCount: "required", inScope: row => ids.includes(row.project_id as string) && matchTargetFields.safeParse(row).success }));
  const awardReads = inBatches([...awards]).map(ids => () =>
    readPaged("award match requirements", (from, to) => client.from("funding_awards")
      .select("id, project_id, match_amount, match_posture, currency_code, latest_handoff_revision_id, current_handoff_revision_id", COUNTED)
      .eq("workspace_id", options.workspaceId).in("project_id", ids).order("id", { ascending: true }).range(from, to),
      { exactCount: "required", inScope: row => ids.includes(row.project_id as string) && awardMatchFields.safeParse(row).success }));
  const batches = await readPacketBatches([...metadataReads, ...safetyReads, ...profileReads, ...awardReads]);
  const { rows: metadataRows, failure: metadataFailure } = completeRead(batches.splice(0, metadataReads.length));
  const { rows: safetyRows, failure: safetyFailure } = completeRead(batches.splice(0, safetyReads.length));
  const profileRead = completeRead(batches.splice(0, profileReads.length), { key: "project_id", label: "project match targets" });
  const awardRead = completeRead(batches, { key: "id", label: "award match requirements" });
  const targets = new Map(profileRead.rows.map(row => [row.project_id, row.local_match_need_amount === null ? null : Number(row.local_match_need_amount)]));
  const byProject = groupByProject(awardRead.rows as (ComparableAward & { project_id: string })[]);
  const contributions = await loadMatchEvidence(supabase as Parameters<typeof loadMatchEvidence>[0], options.workspaceId,
    new Map([...byProject].filter(([id]) => ledgers.has(id))));
  const current = new Map<string, MatchFacts>();
  for (const id of awards) {
    if (awardRead.failure) break;
    const rows = byProject.get(id) ?? [];
    if (!rows.every(isOrdinaryUsdAward)) continue;
    const target = targets.get(id) ?? null;
    current.set(id, { localMatchNeedAmount: target, ...projectMatch(rows, target ?? Number.NaN, contributions) });
  }
  const emptyObjectArtifactIds = new Set(metadataRows.map((row) => row.id));
  for (const artifact of artifacts.values()) {
    if (artifact && emptyObjectArtifactIds.has(artifact.id)) artifact.metadata_json = {};
  }
  const livePlans = await livePlansRead;
  const failures = [reportsRead.failure, metadataFailure, safetyFailure, profileRead.failure, awardRead.failure,
    contributions.problem ? failure("match contributions", { message: contributions.problem }) : null,
    ...livePlans.failures.map(({ label, error }) => failure(label, error))].filter(
    (entry): entry is PacketFreshnessReadFailure => entry !== null
  );

  const entries = reportsRead.rows.map((row): ReportPacketFreshnessEntry => {
    const report = row as unknown as RegistryFreshnessReport & { title: string | null; status: string | null };
    const latestArtifact = artifacts.get(row.id) ?? null;
    const projectRow = asRecord(row.projects);
    // The registry looks the project up among this workspace's projects.
    const project = projectRow && projectRow.workspace_id === report.workspace_id && projectRow.id === report.project_id
      ? (projectRow as ProjectJurisdictionRow)
      : undefined;
    const rtpCycleUpdatedAt = asText(verifiedCycle(row)?.updated_at);
    const livePlan = livePlans.plans.get(report.id) ?? null;
    const evaluation = evaluateRegistryPacketFreshness({
      report, latestArtifact, rtpCycleUpdatedAt, project,
      matchStanding: projectMatchStanding(saved.get(report.id), report.project_id ? current.get(report.project_id) : undefined,
        profileRead.failure ? undefined : targets.get(report.project_id) ?? null),
      artifactsReadFailed: false, safetyReadFailed: safetyFailure !== null,
      safetyStanding: packetSafetyStanding({ report, artifact: latestArtifact, project: project as Record<string, unknown> | undefined,
        acquisitions: safetyFailure ? [] : safetyRows, readFailed: safetyFailure !== null }),
      livePlan,
    });
    const freshness = evaluation.packetFreshness;
    const basisStale: RtpBasisStaleFlag | null = row.rtp_basis_stale === true
      ? { reason: asText(row.rtp_basis_stale_reason), markedAt: asText(row.rtp_basis_stale_marked_at) }
      : null;
    return {
      reportId: report.id,
      report,
      title: report.title ?? "(untitled report)",
      status: report.status,
      projectId: report.project_id,
      projectName: asText(projectRow?.name),
      updatedAt: report.updated_at,
      freshness,
      basisStale,
      standing: classifyPacketFreshness(freshness, null),
      latestArtifact,
      evaluation,
      livePlan,
    };
  });

  return { entries, failures, reportsUnavailable: reportsRead.failure !== null };
}

/** A displayed report missing from a failed, partial or RLS-filtered evidence read stays unassessed. */
export const UNASSESSED_PACKET_FRESHNESS: ReportPacketFreshness = {
  label: "Source evidence unassessed", tone: "warning",
  detail: "The retained packet and its sources could not be checked. This is unassessed, not a finding that the packet is current or absent.",
};
