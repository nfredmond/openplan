import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import type { createClient } from "@/lib/supabase/server";
import { CURRENT_TERMS_SELECT, assertCompleteFundingRead, readComparableFunding } from "@/lib/grants/award-handoff";
import type { ReportNarrativeDraftRow } from "@/components/reports/report-narrative-draft-panel";
import { amountsLeftOut, type PortfolioFundingSnapshot } from "@/lib/projects/funding";
import { sectionSupportsAiNarrative } from "@/lib/reports/catalog";
import type { ReportScenarioSetLink } from "@/lib/reports/scenario-provenance";
import type {
  ProjectStageGateSnapshot,
  StageGateSnapshotGateSummary,
  StageGateWorkflowState,
} from "@/lib/stage-gates/summary";
import type {
  DriftStatus,
  EngagementCampaignSnapshot,
  LinkedRunRow,
  ProjectRecordSnapshotEntry,
  ReportArtifact,
  ReportRow,
  RunAuditEntry,
  ScenarioSpineRow,
  StageGateSnapshotControlHealth,
} from "./_types";
import { formatMoney } from "@/lib/money/format";

export function driftTone(
  status: DriftStatus
): "success" | "warning" | "neutral" | "info" {
  if (status === "unchanged") return "success";
  if (status === "gate changed" || status === "count changed") return "warning";
  if (status === "updated") return "info";
  return "neutral";
}

export function asHtmlContent(
  metadata: Record<string, unknown> | null | undefined
): string | null {
  if (!metadata) return null;
  return typeof metadata.htmlContent === "string"
    ? metadata.htmlContent
    : null;
}

// A failed or partial detail read must leave the saved links in place.
// Order by the report's links, even when the database returns a different order.
export async function loadReportAnalysisRuns(
  supabase: Pick<Awaited<ReturnType<typeof createClient>>, "from">,
  workspaceId: string,
  runIds: string[]
): Promise<LinkedRunRow[]> {
  if (!runIds.length) return [];
  try {
    const { data, error } = await supabase
      .from("runs")
      .select("id, workspace_id, title, summary_text, metrics, created_at")
      .in("id", runIds);
    if (error || !Array.isArray(data)) return [];
    const byId = new Map<string, LinkedRunRow>();
    for (const run of data) {
      if (run?.workspace_id === workspaceId) byId.set(run.id, run);
    }
    return runIds.flatMap((id) => byId.get(id) ?? []);
  } catch {
    return [];
  }
}

// Older packets keep the count on the source context itself. An incomplete
// summary does not establish that the report cited zero runs.
export function retainedRunCount(sourceContext: Record<string, unknown> | null): number | null {
  const recorded = asRecord(sourceContext?.evidenceChainSummary)?.linkedRunCount;
  for (const value of [recorded, sourceContext?.linkedRunCount]) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  }
  return null;
}

export function asRunAudit(
  metadata: Record<string, unknown> | null | undefined
): RunAuditEntry[] {
  if (!metadata || !Array.isArray(metadata.runAudit)) {
    return [];
  }

  return metadata.runAudit.filter((item): item is RunAuditEntry => {
    if (!item || typeof item !== "object") {
      return false;
    }

    const record = item as Record<string, unknown>;
    const gate = record.gate;

    return (
      typeof record.runId === "string" &&
      Boolean(gate) &&
      typeof gate === "object"
    );
  });
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

export function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function asSourceContext(
  metadata: Record<string, unknown> | null | undefined
) {
  if (!metadata) return null;
  return asRecord(metadata.sourceContext);
}

export function asScenarioSetLinks(value: unknown): ReportScenarioSetLink[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(
    (item): item is ReportScenarioSetLink =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).scenarioSetId === "string" &&
      typeof (item as Record<string, unknown>).scenarioSetTitle === "string" &&
      Array.isArray((item as Record<string, unknown>).matchedEntries)
  );
}

export function asProjectRecordSnapshotEntry(
  value: unknown
): ProjectRecordSnapshotEntry | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  return {
    count: asNullableNumber(record.count) ?? 0,
    latestTitle: asNullableString(record.latestTitle),
    latestAt: asNullableString(record.latestAt),
  };
}

export function asStageGateSnapshotGateSummary(
  value: unknown
): StageGateSnapshotGateSummary | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  const workflowState = asNullableString(
    record.workflowState
  ) as StageGateWorkflowState | null;
  const missingArtifacts = Array.isArray(record.missingArtifacts)
    ? record.missingArtifacts.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0
      )
    : [];

  if (
    !workflowState ||
    !["pass", "hold", "not_started"].includes(workflowState)
  ) {
    return null;
  }

  return {
    gateId: asNullableString(record.gateId) ?? "Unknown gate",
    sequence: asNullableNumber(record.sequence) ?? 0,
    name: asNullableString(record.name) ?? "Unknown gate",
    workflowState,
    rationale: asNullableString(record.rationale) ?? "No rationale provided.",
    missingArtifacts,
    requiredEvidenceCount: asNullableNumber(record.requiredEvidenceCount) ?? 0,
    operatorControlEvidenceCount:
      asNullableNumber(record.operatorControlEvidenceCount) ?? 0,
  };
}

export function asStageGateSnapshotControlHealth(
  value: unknown
): StageGateSnapshotControlHealth {
  const record = asRecord(value);

  return {
    totalOperatorControlEvidenceCount:
      asNullableNumber(record?.totalOperatorControlEvidenceCount) ?? 0,
    gatesWithOperatorControlsCount:
      asNullableNumber(record?.gatesWithOperatorControlsCount) ?? 0,
  };
}

export function asStageGateSnapshot(
  value: unknown
): ProjectStageGateSnapshot | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  const templateId = asNullableString(record.templateId);
  const templateVersion = asNullableString(record.templateVersion);

  if (!templateId || !templateVersion) {
    return null;
  }

  return {
    templateId,
    templateVersion,
    passCount: asNullableNumber(record.passCount) ?? 0,
    holdCount: asNullableNumber(record.holdCount) ?? 0,
    notStartedCount: asNullableNumber(record.notStartedCount) ?? 0,
    blockedGate: asStageGateSnapshotGateSummary(record.blockedGate),
    nextGate: asStageGateSnapshotGateSummary(record.nextGate),
    controlHealth: asStageGateSnapshotControlHealth(record.controlHealth),
  };
}

export function asPortfolioFundingSnapshot(
  value: unknown
): PortfolioFundingSnapshot | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  return {
    comparableFunding: readComparableFunding(record.comparableFunding),
    capturedAt: asNullableString(record.capturedAt),
    latestSourceUpdatedAt: asNullableString(record.latestSourceUpdatedAt),
    linkedProjectCount: asNullableNumber(record.linkedProjectCount) ?? 0,
    trackedProjectCount: asNullableNumber(record.trackedProjectCount) ?? 0,
    fundedProjectCount: asNullableNumber(record.fundedProjectCount) ?? 0,
    likelyCoveredProjectCount:
      asNullableNumber(record.likelyCoveredProjectCount) ?? 0,
    gapProjectCount: asNullableNumber(record.gapProjectCount) ?? 0,
    committedFundingAmount:
      asNullableNumber(record.committedFundingAmount),
    likelyFundingAmount: asNullableNumber(record.likelyFundingAmount),
    totalPotentialFundingAmount:
      asNullableNumber(record.totalPotentialFundingAmount),
    unfundedAfterLikelyAmount:
      asNullableNumber(record.unfundedAfterLikelyAmount),
    ...amountsLeftOut({
      pursuedWithoutAmountCount: asNullableNumber(record.pursuedWithoutAmountCount) ?? 0,
      gapAtMost: record.gapAtMost === true,
      possibleGapProjectCount: asNullableNumber(record.possibleGapProjectCount) ?? 0,
      gapWithoutAmountCount: asNullableNumber(record.gapWithoutAmountCount) ?? 0,
    }),
    paidReimbursementAmount:
      asNullableNumber(record.paidReimbursementAmount),
    outstandingReimbursementAmount:
      asNullableNumber(record.outstandingReimbursementAmount),
    uninvoicedAwardAmount:
      asNullableNumber(record.uninvoicedAwardAmount),
    awardRiskCount: asNullableNumber(record.awardRiskCount) ?? 0,
    label: asNullableString(record.label) ?? "Unknown funding posture",
    reason:
      asNullableString(record.reason) ??
      "No RTP funding posture was captured on this packet artifact.",
    reimbursementLabel:
      asNullableString(record.reimbursementLabel) ??
      "Unknown reimbursement posture",
    reimbursementReason:
      asNullableString(record.reimbursementReason) ??
      "No RTP reimbursement posture was captured on this packet artifact.",
  };
}

export function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function maxTimestamp(
  ...values: Array<string | null | undefined>
): string | null {
  const timestamps = values
    .map((value) => parseTimestamp(value))
    .filter((value): value is number => value !== null);

  if (timestamps.length === 0) {
    return null;
  }

  return new Date(Math.max(...timestamps)).toISOString();
}

/** Only sources belonging to this scenario set can change its saved comparison. */
export function summarizeScenarioSources(scenarioSetId: string, rows: {
  assumptions: ScenarioSpineRow[];
  packages: ScenarioSpineRow[];
  indicators: ScenarioSpineRow[];
  comparisons: ScenarioSpineRow[];
}) {
  const belongsToSet = (row: ScenarioSpineRow) => row.scenario_set_id === scenarioSetId;
  const assumptionRows = rows.assumptions.filter(belongsToSet);
  const dataPackageRows = rows.packages.filter(belongsToSet);
  const indicatorRows = rows.indicators.filter(belongsToSet);
  const comparisonRows = rows.comparisons.filter(belongsToSet);

  return {
    assumptionSetCount: assumptionRows.length,
    dataPackageCount: dataPackageRows.length,
    indicatorSnapshotCount: indicatorRows.length,
    comparisonSnapshotCount: comparisonRows.length,
    latestAssumptionSetUpdatedAt: maxTimestamp(...assumptionRows.map((row) => row.updated_at ?? null)),
    latestDataPackageUpdatedAt: maxTimestamp(...dataPackageRows.map((row) => row.updated_at ?? null)),
    latestIndicatorSnapshotAt: maxTimestamp(...indicatorRows.map((row) => row.snapshot_at ?? null)),
    latestComparisonSnapshotUpdatedAt: maxTimestamp(...comparisonRows.map((row) => row.updated_at ?? null)),
  };
}

export function formatCompactDateTime(value: string | null | undefined, calendar: WorkspaceCalendar | null): string {
  return value ? formatWorkspaceRecordTime(value, calendar) : "Unavailable";
}

/** Report packets disclose rounding. Unavailable totals remain unassessed. */
export function formatCurrency(value: number | null | undefined): string {
  return formatMoney(value, { precision: "whole", absent:"Unassessed" });
}

export function asEngagementCampaignSnapshot(
  value: unknown
): EngagementCampaignSnapshot | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  const id = asNullableString(record.id);
  const title = asNullableString(record.title);

  if (!id || !title) {
    return null;
  }

  return {
    id,
    title,
    status: asNullableString(record.status),
    updatedAt: asNullableString(record.updatedAt),
  };
}

export function summarizeProjectRecordDrift(changes: string[]): string {
  if (changes.length === 0) {
    return "Snapshot counts and latest record timing still match live project records.";
  }

  return changes.join(" ");
}

const REPORT_DETAIL_COLUMNS =
  "id, workspace_id, project_id, rtp_cycle_id, engagement_campaign_id, land_use_plan_id, title, report_type, status, summary, generated_at, latest_artifact_url, latest_artifact_kind, metadata_json, created_at, updated_at, rtp_basis_stale, rtp_basis_stale_reason, rtp_basis_stale_run_id, rtp_basis_stale_marked_at";

type ReportDetailQueryResult = {
  data: ReportRow | null;
  error: { message?: string | null } | null;
};

type ReportDetailClientLike = {
  from: (table: string) => {
    select: (columns: string, options?: {count:"exact"}) => {
      eq: (
        column: string,
        value: string
      ) => { maybeSingle: () => Promise<ReportDetailQueryResult> };
    };
  };
};

type ProjectFundingQueryClientLike = {
  from: (table: string) => {
    select: (columns: string, options?: {count:"exact"}) => {
      eq: (
        column: string,
        value: string
      ) => {
        // `error` is narrowed to its message here — unlike the loose `unknown`
        // elsewhere in this file — because the caller has to be able to SAY
        // which read failed, and a page that cannot name the failure ends up
        // presenting the empty result instead.
        maybeSingle: () => Promise<{ data: unknown; error?: { message?: string | null } | null }>;
        order: (
          column: string,
          options: { ascending: boolean }
        ) => Promise<{ data: unknown; error?: { message?: string | null } | null }>;
      };
    };
  };
};

/**
 * The project's live funding source rows (profile, awards, opportunities,
 * award-linked invoices) in the exact shape `buildProjectFundingSnapshot`
 * consumes. A report without a project target resolves to the empty posture.
 */
export async function loadProjectFundingSourceRows(
  supabase: unknown,
  projectId: string | null
): Promise<{
  profile: { id: string; funding_need_amount: number | null; local_match_need_amount: number | null; notes?: string | null; updated_at: string | null } | null;
  awards: Array<Record<string, unknown>>;
  opportunities: Array<Record<string, unknown>>;
  invoices: Array<Record<string, unknown>>;
  unreadable: boolean;
  unreadableMessage: string | null;
}> {
  if (!projectId) {
    // No project target is a genuine ABSENCE, not a failed read: there is no
    // funding board to fail. `unreadable` stays false so the caller keeps
    // comparing, which is the honest thing to do here.
    return { profile: null, awards: [], opportunities: [], invoices: [], unreadable: false, unreadableMessage: null };
  }

  const client = supabase as ProjectFundingQueryClientLike;
  const [profileResult, awardsResult, opportunitiesResult, invoicesResult] = await Promise.all([
    client
      .from("project_funding_profiles")
      .select("id, funding_need_amount, local_match_need_amount, notes, updated_at")
      .eq("project_id", projectId)
      .maybeSingle(),
    client
      .from("funding_awards")
      .select(`id, awarded_amount, match_amount, risk_flag, obligation_due_at, obligated_on, updated_at, created_at, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at, funding_opportunity_id, ${CURRENT_TERMS_SELECT}`,{count:"exact"})
      .eq("project_id", projectId)
      .order("updated_at", { ascending: false }),
    client
      .from("funding_opportunities")
      .select("id, expected_award_amount, decision_state, opportunity_status, closes_at, updated_at, created_at, has_source_backed_issuance",{count:"exact"})
      .eq("project_id", projectId)
      .order("updated_at", { ascending: false }),
    client
      .from("billing_invoice_records")
      .select("id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, created_at, award_handoff_revision_id, currency_code, handoff_applicable_revision_id",{count:"exact"})
      .eq("project_id", projectId)
      .order("created_at", { ascending: false }),
  ]);

  // Failed reads keep their named disclosure below; successful partial sets still refuse.
  assertCompleteFundingRead(...[awardsResult, opportunitiesResult, invoicesResult].filter((result) => !result.error));
  return {
    profile: (profileResult.data ?? null) as Awaited<
      ReturnType<typeof loadProjectFundingSourceRows>
    >["profile"],
    awards: (awardsResult.data ?? []) as Array<Record<string, unknown>>,
    opportunities: (opportunitiesResult.data ?? []) as Array<Record<string, unknown>>,
    invoices: (invoicesResult.data ?? []) as Array<Record<string, unknown>>,
    /**
     * Whether any of the four reads FAILED, and the message if so.
     *
     * Added because the four `?? []` above are lossy in the one way that
     * matters: they turn a permission failure into a project with no money,
     * and the caller builds a funding snapshot from the result and publishes it
     * as drift against the packet's frozen one — "Committed awards: $8,000,000
     * -> $0." on a report an agency sends to a funder. The empty arrays are kept
     * (a page that 500s because a side panel failed is worse), so this flag is
     * how the caller learns not to treat them as an answer.
     */
    unreadable: [profileResult, awardsResult, opportunitiesResult, invoicesResult].some(
      (result) => Boolean(result?.error)
    ),
    unreadableMessage:
      [profileResult, awardsResult, opportunitiesResult, invoicesResult].find((result) =>
        Boolean(result?.error)
      )?.error?.message ?? null,
  };
}

type NarrativeDraftQueryClientLike = {
  from: (table: string) => {
    select: (columns: string, options: { count: "exact" }) => {
      eq: (
        column: string,
        value: string
      ) => {
        eq: (
          column: string,
          value: string
        ) => {
          order: (
            column: string,
            options: { ascending: boolean }
          ) => Promise<{ data: unknown; count: number | null; error: unknown }>;
        };
      };
    };
  };
};

/**
 * AI narrative assist props for the report detail page: which enabled sections
 * are on the AI-narrative whitelist for this report type, seeded with the
 * latest stored draft per section. Project-targeted reports only; returns
 * null when there are no eligible sections. A failed or partial read cannot
 * establish that a section has no draft, even on an older installation.
 */
export async function loadAiNarrativeDraftPanelInputs(
  supabase: unknown,
  report: { id: string; report_type: string | null; project_id: string | null; engagement_campaign_id?: string | null },
  sectionList: Array<{ section_key: string; title: string; enabled: boolean }>
): Promise<{
  reportId: string;
  sections: Array<{ sectionKey: string; title: string }>;
  draftsUnavailable?: boolean;
  initialDrafts: Record<string, ReportNarrativeDraftRow | null>;
} | null> {
  const sections =
    !report.engagement_campaign_id && report.project_id
      ? sectionList
          .filter(
            (section) =>
              section.enabled && sectionSupportsAiNarrative(report.report_type, section.section_key)
          )
          .map((section) => ({ sectionKey: section.section_key, title: section.title }))
      : [];

  if (sections.length === 0) {
    return null;
  }

  const client = supabase as NarrativeDraftQueryClientLike;
  const unavailable = { reportId: report.id, sections, draftsUnavailable: true, initialDrafts: {} };
  let rows: ReportNarrativeDraftRow[];
  try {
    const result = await client
      .from("document_narrative_drafts")
      .select(
        "id, section_key, draft_markdown, model, status, grounding_json, grounded_sentence_count, total_sentence_count, accepted_markdown, accepted_at, created_at",
        { count: "exact" }
      )
      .eq("target_kind", "report_section")
      .eq("target_id", report.id)
      .order("created_at", { ascending: false });
    if (result.error !== null || !Array.isArray(result.data) || result.count !== result.data.length) {
      return unavailable;
    }
    rows = result.data;
  } catch {
    return unavailable;
  }

  return {
    reportId: report.id,
    sections,
    initialDrafts: Object.fromEntries(
      sections.map((section) => [
        section.sectionKey,
        rows.find((row) => row.section_key === section.sectionKey) ?? null,
      ])
    ),
  };
}

/**
 * Load the report row for the detail page, preferring the campaign-target
 * column. Until migration 20260727000008 is applied that column does not
 * exist, and existing project/RTP reports must keep rendering — so a
 * pending-schema error falls back to the legacy column list.
 */
export async function loadReportDetailRow(
  supabase: unknown,
  reportId: string
): Promise<ReportDetailQueryResult> {
  const client = supabase as ReportDetailClientLike;
  const primary = await client
    .from("reports")
    .select(`${REPORT_DETAIL_COLUMNS}, engagement_campaign_id`)
    .eq("id", reportId)
    .maybeSingle();

  if (
    primary.error &&
    /column .* does not exist|schema cache/i.test(primary.error.message ?? "")
  ) {
    return client
      .from("reports")
      .select(REPORT_DETAIL_COLUMNS)
      .eq("id", reportId)
      .maybeSingle();
  }

  return primary;
}

/**
 * A report's files, newest first. Only the newest carries its contents: the
 * page previews that one, and each earlier file's contents can be megabytes.
 * Contents that cannot be read fail the whole read, so the page never shows a
 * file list beside an empty preview.
 */
export async function loadReportArtifacts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  reportId: string
): Promise<{ data: ReportArtifact[] | null; error: { message: string } | null }> {
  const list = await supabase
    .from("report_artifacts")
    .select("id, artifact_kind, generated_at, storage_path")
    .eq("report_id", reportId)
    .order("generated_at", { ascending: false });
  if (list.error) return { data: null, error: list.error };
  const newest = list.data?.[0];
  if (!newest) return { data: [], error: null };

  const contents = await supabase.from("report_artifacts").select("metadata_json").eq("id", newest.id).maybeSingle();
  if (contents.error || !contents.data) {
    return { data: null, error: contents.error ?? { message: "The newest file's contents could not be read." } };
  }
  const newestContents = contents.data.metadata_json as ReportArtifact["metadata_json"];
  return {
    data: list.data.map(({ id, artifact_kind, generated_at, storage_path }, index) => ({
      id, artifact_kind, generated_at, storage_path, metadata_json: index === 0 ? newestContents : null,
    })),
    error: null,
  };
}
