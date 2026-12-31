import Link from "next/link";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { loadReportPacketFreshness, packetEvidenceUnavailable } from "@/lib/reports/packet-freshness-loader";
import { formatMoney } from "@/lib/money/format";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { redirect } from "next/navigation";
import { GrantsFundingGapsSection } from "@/components/grants/grants-funding-gaps-section";
import { GrantsFundingNeedEditorSection } from "@/components/grants/grants-funding-need-editor-section";
import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { GrantsOpportunityCreatorSection } from "@/components/grants/grants-opportunity-creator-section";
import { GrantsOpportunityRegistrySection } from "@/components/grants/grants-opportunity-registry-section";
import { loadWorkspaceCalendar, todayIn, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { GrantsAwardsReimbursementSection } from "@/components/grants/grants-awards-reimbursement-section";
import { GrantsModelingTriageSection } from "@/components/grants/grants-modeling-triage-section";
import { GrantsReimbursementTriageSection } from "@/components/grants/grants-reimbursement-triage-section";
import { GrantsAwardConversionSection } from "@/components/grants/grants-award-conversion-section";
import { GrantsBcaScreeningSection } from "@/components/grants/grants-bca-screening-section";
import { GrantsGovLiveSection } from "@/components/grants/grants-gov-live-section";
import { GrantsPageIntroHeader } from "@/components/grants/grants-page-intro-header";
import { GrantsProgramCatalogSection } from "@/components/grants/program-catalog-section";
import { GrantsSavedNotice } from "@/components/grants/grants-saved-notice";
import { GrantsQueueCallout } from "@/components/grants/grants-queue-callout";
import type { FundingOpportunityNarrativeDraftRow } from "@/components/grants/funding-opportunity-narrative-draft-panel";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { linkedRecordElsewhere } from "@/components/workspaces/linked-record-workspace";
import { canAccessWorkspaceAction, isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import {
  loadWorkspaceOperationsSummaryForWorkspace,
  type WorkspaceOperationsSupabaseLike,
} from "@/lib/operations/workspace-summary";
import {
  buildBillingInvoicePriorityQueue,
  classifyBillingInvoiceAwardSuggestion,
  invoiceAwardOption,
  resolveExactBillingInvoiceAwardMatch,
  awardBalancesByAward,
  isOrdinaryUsdRequest,
} from "@/lib/invoicing/invoice-records";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";
import { parseWorkspaceHomeGeography, resolveJurisdiction } from "@/lib/workspaces/home-geography";
import {
  isGrantsAwardCommand,
  isGrantsCommand,
  isGrantsDecisionCommand,
  isGrantsModelingCommand,
  isGrantsReimbursementCommand,
  isGrantsSourcingCommand,
} from "@/lib/operations/grants-links";
import {
  awardForNextObligation,
  buildProjectFundingStackSummary,
  committedAwardTotals,
} from "@/lib/projects/funding";
import {
  buildLatestBcaScreeningByProjectId,
  type ProjectBcaScreeningRowLike,
} from "@/lib/grants/bca-evidence";
import {
  buildProjectEngagementEvidenceByProjectId,
  type ProjectEngagementCampaignRowLike,
} from "@/lib/grants/engagement-evidence";
import { bcaAnalysisInputsSchema } from "@/lib/bca/schema";
import { buildBcaCrashInputSuggestion } from "@/lib/safety/bca-evidence";
import {
  SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION,
  latestReadyIngestByProject,
  loadSafetyCrashEvidence,
  readSafetyCrashEvidenceIngest,
  type SafetyCrashEvidenceSupabaseLike,
} from "@/lib/safety/crash-evidence";
import {
  buildProjectGrantDualDemandAgreementEvidenceByProjectId,
  buildProjectGrantModelingEvidenceByProjectId,
  describeProjectGrantModelingReadiness,
} from "@/lib/grants/modeling-evidence";
import { getRenderUser, getRenderWorkspace } from "@/lib/workspaces/render";
import { hasUniqueKeys, readEveryPageAsResult } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";

import {
  type BillingInvoiceRow,
  type FundingAwardRow,
  type FundingOpportunityRow,
  type GrantsModelingTriageProject,
  type GrantsPageSearchParams,
  type ProgramOption,
  type ProjectFundingProfileRow,
  type ProjectGrantModelingReportRow,
  type ProjectOption,
  type ReportArtifactRow,
  compareFundingOpportunitiesForGrantsQueue,
  compareGrantModelingTriageProjects,
  getReimbursementPriority,
  isOpportunityClosingSoon,
  normalizeDecisionFilter,
  normalizeFocusedInvoiceId,
  normalizeFocusedOpportunityId,
  normalizeFocusedProjectId,
  normalizeJoinedRecord,
  normalizeKindFilter,
  normalizeRelinkedInvoiceId,
  normalizeStatusFilter,
  resolveOpportunityPursuitKind,
  resolveGrantsQueueHref,
  resolveProjectExactBillingTriageTarget,
} from "@/lib/grants/page-helpers";
import { moduleMetadata } from "@/lib/ui/page-title";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { resolvePageTab } from "@/lib/ui/page-tabs";
import { GRANTS_TABS, defaultGrantsTab } from "../_tabs";
import { countFundingDecisions, fundingAwardEndsWork, isAwardedFundingOpportunity, isOpenFundingCall } from "@/lib/operations/funding-decision-status";
import { isInvoiceOverdue } from "@/lib/work/deadlines";
import { PlanningContextStrip } from "@/components/projects/planning-context-strip";
import { resolvePlanningContext } from "@/lib/projects/planning-context";
import { loadMatchEvidence, matchDescription, projectMatch } from "@/lib/projects/match-coverage";
import { CURRENT_TERMS_SELECT, isOrdinaryUsdAward, matchLeftOutText } from "@/lib/grants/award-handoff";

export const metadata = moduleMetadata("Grants");

/**
 * What PostgREST says back when a select names a column the deployed schema does
 * not carry yet. Two column-tolerance fallbacks below depend on recognising it,
 * and a second hand-written test would drift from this one â€” which would show up
 * as a lane that silently renders empty on a database that is merely behind.
 */
function looksLikePendingColumn(message: string | null | undefined): boolean {
  return /column .* does not exist|could not find the .* column|schema cache/i.test(message ?? "");
}

/**
 * The funding-award column list, and the pre-20260729000001 fallback it is
 * derived from.
 *
 * Derived by insertion rather than written out twice: the two lists must differ
 * only in obligation and closure details, and a hand-maintained second literal
 * drifts. `closure_basis`, `closed_at`, `closure_note`, `closure_released_amount` and `reopened_at` are
 * what let the close-out panel tell an earned close-out from one asserted on
 * import â€” without them in the select the panel truthfully says it does not
 * know, which is honest but useless to the planner, since it would say that
 * about every closed award forever.
 */
const FUNDING_AWARD_SELECT_LEGACY =
  `id, funding_opportunity_id, project_id, program_id, title, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, awarded_amount, match_amount, match_posture, obligation_due_at, spending_status, risk_flag, notes, updated_at, created_at, funding_opportunities(id, title), programs(id, title), projects(id, name), ${CURRENT_TERMS_SELECT}`;
const FUNDING_AWARD_SELECT = FUNDING_AWARD_SELECT_LEGACY.replace(
  "spending_status,",
  "spending_status, obligated_on, closure_basis, closed_at, closure_note, closure_released_amount, reopened_at,"
);

/**
 * Crash-evidence prefill for the BCA screen: the latest READY project-linked
 * crash acquisition per project, plus the observed severity mix of its stored
 * (geocoded) crash points. Any read failure â€” including a pending safety
 * schema â€” simply offers no suggestion; nothing here invents a count.
 *
 * THIS USED TO BE AN N+1. Four `count(*)` HEAD requests PER PROJECT, so a
 * twenty-project workspace opened this page with eighty round-trips whose only
 * product was eighty integers, and it got worse exactly as a workspace got
 * more useful. `safety_crash_evidence_counts` (20260812000003) groups all of
 * them into one call. It is SECURITY INVOKER, so this reader's own RLS still
 * scopes every counted row.
 *
 * It also used to count only four bands, which silently dropped the `unknown`
 * band the same release introduced â€” the collisions a source reported no
 * casualty count for. Those are now counted and disclosed by the shared
 * evidence shape rather than vanishing between the total and its parts.
 */
async function loadProjectCrashEvidence(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string
) {
  // An older project may first appear beyond the gateway's row cap.
  const projectCrashIngestResult = await readEveryPageAsResult<Record<string, unknown>>(
    (from, to) => supabase.from("safety_crash_ingests")
      .select(SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION, { count: "exact" })
      .eq("workspace_id", workspaceId)
      .eq("status", "ready")
      .not("project_id", "is", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
    "The crash history could not be read in full.",
    { exactCount: true }
  );
  const projectCrashIngests = (projectCrashIngestResult.data ?? []).flatMap((row) => {
    const ingest = readSafetyCrashEvidenceIngest(row);
    return ingest ? [ingest] : [];
  });
  const latestCrashIngestByProjectId = latestReadyIngestByProject(projectCrashIngests);
  const crashEvidenceByIngestId = await loadSafetyCrashEvidence(
    supabase as unknown as SafetyCrashEvidenceSupabaseLike,
    workspaceId,
    Array.from(latestCrashIngestByProjectId.values())
  );
  return { latestCrashIngestByProjectId, crashEvidenceByIngestId, crashReadError: projectCrashIngestResult.error };
}

export default async function GrantsPage({
  searchParams,
}: {
  searchParams: GrantsPageSearchParams;
}) {
  const filters = await searchParams;
  const selectedStatus = normalizeStatusFilter(filters.status);
  const selectedDecision = normalizeDecisionFilter(filters.decision);
  const selectedKind = normalizeKindFilter(filters.kind);
  const activeFocusedProjectId = normalizeFocusedProjectId(
    filters.projectId ?? filters.focusProjectId
  );
  const activeFocusedOpportunityId = normalizeFocusedOpportunityId(filters.focusOpportunityId);
  const activeFocusedInvoiceId = normalizeFocusedInvoiceId(filters.focusInvoiceId);
  const activeRelinkedInvoiceId = normalizeRelinkedInvoiceId(filters.relinkedInvoiceId);
  const { supabase, user } = await getRenderUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership, workspace } = await getRenderWorkspace(supabase, user.id);
  const canWriteInvoices = canAccessWorkspaceAction("invoices.write", membership?.role);

  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Grants"
        title="Grant workspace required"
        description="Funding opportunities, awards, and reimbursements only mean something once they sit in a workspace next to the projects they pay for. You are signed in, but this account is not in one yet."
      />
    );
  }

  const calendarRead = loadWorkspaceCalendar(supabase, membership.workspace_id);
  const [
    opportunitiesRead,
    projectsRead,
    programsRead,
    fundingAwardsRead,
    fundingInvoicesRead,
    projectFundingProfilesRead,
    projectBcaScreeningsRead,
    engagementCampaignsRead,
    workspaceGeographyRead,
    operationsSummary,
    calendar,
    packetLoad,
    { latestCrashIngestByProjectId, crashEvidenceByIngestId, crashReadError },
  ] = await Promise.all([
    supabase
      .from("funding_opportunities")
      .select(
        "id, workspace_id, program_id, project_id, title, opportunity_status, decision_state, agency_name, owner_label, cadence_label, expected_award_amount, opens_at, closes_at, decision_due_at, fit_notes, readiness_notes, decision_rationale, decided_at, summary, pursuit_kind, solicitation_number, submission_format_note, questions_due_at, updated_at, created_at, programs(id, title, funding_classification), projects(id, name), has_source_backed_issuance", {count:"exact"}
      )
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    // Read in full: a project or need left out would read as no funding gap.
    readEveryPageAsResult<ProjectOption>(
      (from, to) =>
        supabase
          .from("projects")
          .select("id, name, estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year")
          .eq("workspace_id", membership.workspace_id)
          .order("updated_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      "this workspace has more projects than could be read"
    ),
    supabase
      .from("programs")
      .select("id, title")
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("funding_awards")
      .select(FUNDING_AWARD_SELECT, {count:"exact"})
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("billing_invoice_records")
      .select(`id, project_id, funding_award_id, invoice_number, status, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, over_ceiling_note, updated_at, ${REQUEST_RECEIPT_COLUMNS}`, {count:"exact"})
      .eq("workspace_id", membership.workspace_id)
      .order("due_date", { ascending: true }),
    readEveryPageAsResult<ProjectFundingProfileRow>(
      (from, to) =>
        supabase
          .from("project_funding_profiles")
          .select("project_id, funding_need_amount, local_match_need_amount, notes", { count: "exact" })
          .eq("workspace_id", membership.workspace_id)
          .order("project_id", { ascending: true })
          .range(from, to),
      "The project funding profiles could not be read in full.", { exactCount: "required", uniqueBy: "project_id" }
    ),
    // Latest screening per project via the DISTINCT ON view â€” bounded by
    // project count, so no workspace-wide row cap can drop an older project's
    // newest save (which would falsely flip its bca-support cue to "none").
    supabase
      .from("project_bca_screenings_latest")
      .select("id, project_id, inputs_json, result_json, engine_version, created_at")
      .eq("workspace_id", membership.workspace_id),
    // Project-linked engagement campaigns feed the community-engagement
    // evidence cue (the lane reads the E1/E5b caches, never recomputes them).
    supabase
      .from("engagement_campaigns")
      .select(
        "id, project_id, title, status, updated_at, ai_synthesis_json, ai_synthesized_at, representativeness_json, representativeness_computed_at"
      )
      .eq("workspace_id", membership.workspace_id)
      .not("project_id", "is", null)
      .neq("status", "archived")
      .order("updated_at", { ascending: false }),
    // The workspace's home geography drives which reimbursement profile the
    // /grants composer offers â€” same resolution as the /invoicing page, so
    // the posture select renders identically on both surfaces.
    supabase
      .from("workspaces")
      .select("home_geography_source, home_geography_kind, home_geography_ref, home_country_code, home_subdivision_code")
      .eq("id", membership.workspace_id)
      .maybeSingle(),
    loadWorkspaceOperationsSummaryForWorkspace(
      supabase as unknown as WorkspaceOperationsSupabaseLike,
      membership.workspace_id,
      undefined,
      calendarRead
    ),
    calendarRead,
    // Neither needs anything read above, so neither waits for it.
    loadReportPacketFreshness(supabase, { workspaceId: membership.workspace_id }),
    loadProjectCrashEvidence(supabase, membership.workspace_id),
  ]);

  const workspaceCalendar = verifiedCalendar(calendar);

  // Pursuit-column tolerance: a deployment that predates migration
  // 20260727000015 rejects the extended select. Fall back to the legacy
  // column list â€” on that schema every opportunity is truthfully a grant.
  type MoneyRead = { data: unknown[] | null; count: number | null; error: { message: string } | null };
  let opportunityResult: MoneyRead = opportunitiesRead;
  if (opportunitiesRead.error && looksLikePendingColumn(opportunitiesRead.error.message)) {
    const legacyRead = await supabase
      .from("funding_opportunities")
      .select(
        "id, workspace_id, program_id, project_id, title, opportunity_status, decision_state, agency_name, owner_label, cadence_label, expected_award_amount, opens_at, closes_at, decision_due_at, fit_notes, readiness_notes, decision_rationale, decided_at, summary, updated_at, created_at, programs(id, title, funding_classification), projects(id, name), has_source_backed_issuance", {count:"exact"}
      )
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false });
    opportunityResult = legacyRead;
  }

  // Closure-provenance tolerance, for the same reason and with a sharper edge:
  // this read used to drop its error on the floor, so a schema that rejected the
  // select left `fundingAwards` empty and every award lane on the page reading
  // "none" â€” an absence rendered as a fact. A deployment behind 20260729000001
  // now gets its awards back from the legacy column list, and the close-out
  // panel says the closure basis was not loaded rather than painting an imported
  // closure as an earned one.
  let awardResult: MoneyRead = fundingAwardsRead;
  if (fundingAwardsRead.error && looksLikePendingColumn(fundingAwardsRead.error.message)) {
    const legacyAwardsRead = await supabase
      .from("funding_awards")
      .select(FUNDING_AWARD_SELECT_LEGACY, {count:"exact"})
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false });
    awardResult = legacyAwardsRead;
  }

  // Check the final response, including a legacy retry. Neither a failed read nor
  // a capped success can establish that a workspace has no claims against it.
  const reads = new ReadFailureLog();
  reads.check("this workspace's funding opportunities", opportunityResult);
  reads.check("this workspace's funding awards", awardResult);
  const depositsPending = looksLikePendingSchema(fundingInvoicesRead.error?.message)
    && /request_receipt_history|request_receipts/i.test(fundingInvoicesRead.error?.message ?? "");
  if (!depositsPending) reads.check("reimbursement invoices", fundingInvoicesRead);
  const financialReads = [opportunityResult, awardResult, ...(depositsPending ? [] : [fundingInvoicesRead])];
  if (reads.any || financialReads.some(({ data, count }) => !Array.isArray(data) || count !== data.length)
    || (!depositsPending && (!fundingInvoicesRead.data || !hasValidReceiptHistories(fundingInvoicesRead.data)))
    || !hasUniqueKeys(awardResult.data ?? [], "id")) {
    return (
      <section className="module-page">
        <ReadFailureNotice className="mb-4" reads={reads} />
        <p role="status">Complete grant funding details are unavailable. Totals remain unassessed.</p>
      </section>
    );
  }
  const opportunitiesData: unknown = opportunityResult.data;
  const fundingAwardsData: unknown = awardResult.data;
  const projectsReadFailed = reads.check("this workspace's projects", projectsRead);
  reads.check("this workspace's programs", programsRead);
  const fundingNeedsUnread = reads.check("project funding profiles", projectFundingProfilesRead);
  reads.check("benefit-cost screenings", projectBcaScreeningsRead);
  reads.check("linked engagement campaigns", engagementCampaignsRead);
  reads.check("project crash history", { error: crashReadError });

  const projectsData = projectsRead.data;
  const programsData = programsRead.data;
  const fundingInvoicesData = depositsPending ? null : fundingInvoicesRead.data;
  const projectFundingProfilesData = projectFundingProfilesRead.data;
  const projectBcaScreeningsData = projectBcaScreeningsRead.data;
  const engagementCampaignsData = engagementCampaignsRead.data;

  // Where this workspace works, as one answer for every jurisdiction-aware lane
  // on the page. A failed geography read (columns pending on an older
  // deployment) resolves as "jurisdiction unknown" â€” a disclosed fallback,
  // never a guess.
  const workspaceJurisdiction = resolveJurisdiction(
    parseWorkspaceHomeGeography(workspaceGeographyRead.error ? null : workspaceGeographyRead.data)
  );

  // Which reimbursement profile governs this workspace's composer: its own
  // home geography when a registered profile covers it, otherwise the labeled
  // interim default.
  const reimbursementProfileResolution = resolveReimbursementProfile({
    workspaceJurisdiction,
  });
  const reimbursementProfile =
    reimbursementProfileResolution.kind === "resolved" ? reimbursementProfileResolution.binding : null;

  const projectOptions = projectsData ?? [];
  const planningContext = resolvePlanningContext(
    activeFocusedProjectId,
    activeFocusedProjectId
      ? projectOptions.find((project) => project.id === activeFocusedProjectId) ?? null
      : null,
    activeFocusedProjectId && projectsReadFailed
      ? projectsRead.error ?? { message: "Project context could not be read." }
      : null
  );
  const programOptions = (programsData ?? []) as ProgramOption[];
  const projectIdsWithVisibleFundingOpportunities = Array.from(
    new Set(
      ((opportunitiesData ?? []) as FundingOpportunityRow[])
        .map((opportunity) => opportunity.project_id)
        .filter((value): value is string => Boolean(value))
    )
  );
  for (const failure of packetLoad.failures) reads.check(failure.label, { error: failure });
  const fundingProjectIds = new Set(projectIdsWithVisibleFundingOpportunities);
  const fundingPackets = packetLoad.entries.filter((entry) => entry.projectId && fundingProjectIds.has(entry.projectId));
  const projectGrantReportsData = fundingPackets.map((entry) => ({ ...entry.report, title: entry.title }));
  const projectGrantReportArtifactsData = fundingPackets.flatMap((entry) => entry.latestArtifact
    ? [{ ...entry.latestArtifact, report_id: entry.reportId }] : []);
  const projectGrantModelingEvidenceByProjectId = buildProjectGrantModelingEvidenceByProjectId(
    projectGrantReportsData as ProjectGrantModelingReportRow[],
    projectGrantReportArtifactsData as ReportArtifactRow[],
    new Map(fundingPackets.map((entry) => [entry.reportId, entry.freshness])),
  );
  // A generated report with an unreadable export cannot establish that this project lacks support.
  const unavailableModelingProjects = new Set(packetLoad.reportsUnavailable ? fundingProjectIds : []);
  for (const entry of fundingPackets) {
    if (!entry.projectId || projectGrantModelingEvidenceByProjectId.has(entry.projectId)) continue;
    if (packetEvidenceUnavailable(entry)) unavailableModelingProjects.add(entry.projectId);
  }
  const { evidenceByProjectId: projectGrantDualDemandAgreementEvidenceByProjectId } =
    buildProjectGrantDualDemandAgreementEvidenceByProjectId(
      (projectGrantReportsData ?? []) as ProjectGrantModelingReportRow[],
      (projectGrantReportArtifactsData ?? []) as ReportArtifactRow[],
    );


  const obligationToday = todayIn(calendar.timeZone);
  const fundingAwards = ((fundingAwardsData ?? []) as FundingAwardRow[]).map((award) => ({
    ...award,
    obligationToday,
    opportunity: normalizeJoinedRecord(award.funding_opportunities),
    program: normalizeJoinedRecord(award.programs),
    project: normalizeJoinedRecord(award.projects),
  }));
  const fundingInvoices = (fundingInvoicesData ?? []) as BillingInvoiceRow[];
  const projectFundingProfiles = projectFundingProfilesData ?? [];

  const fundingAwardOpportunityIds = new Set(
    fundingAwards.map((award) => award.funding_opportunity_id).filter((value): value is string => Boolean(value))
  );
  const opportunities = ((opportunitiesData ?? []) as FundingOpportunityRow[])
    .map((opportunity) => ({
      ...opportunity,
      awardRecorded: fundingAwardOpportunityIds.has(opportunity.id),
      program: normalizeJoinedRecord(opportunity.programs),
      project: normalizeJoinedRecord(opportunity.projects),
    }))
    .sort((left, right) =>
      compareFundingOpportunitiesForGrantsQueue(left, right, projectGrantModelingEvidenceByProjectId, unavailableModelingProjects)
    );

  const projectFundingProfileByProjectId = new Map(projectFundingProfiles.map((profile) => [profile.project_id, profile]));
  const projectBcaScreeningRows = (projectBcaScreeningsData ?? []) as Array<
    ProjectBcaScreeningRowLike & { inputs_json: unknown }
  >;
  const latestBcaScreeningByProjectId = buildLatestBcaScreeningByProjectId(projectBcaScreeningRows);

  const crashEvidenceByProjectId = new Map<
    string,
    { ingestId: string; suggestion: NonNullable<ReturnType<typeof buildBcaCrashInputSuggestion>> }
  >();
  for (const [crashProjectId, ingest] of latestCrashIngestByProjectId) {
    const evidence = crashEvidenceByIngestId.get(ingest.id);
    if (!evidence) continue;
    // Null means "offer nothing" â€” a failed count, a zero-crash retrieval, or an
    // acquisition whose stored collisions are all unclassified. Never zeros.
    const suggestion = buildBcaCrashInputSuggestion(evidence);
    if (suggestion) crashEvidenceByProjectId.set(crashProjectId, { ingestId: ingest.id, suggestion });
  }
  const engagementEvidenceByProjectId = buildProjectEngagementEvidenceByProjectId(
    (engagementCampaignsData ?? []) as ProjectEngagementCampaignRowLike[]
  );
  const canWritePrograms = canAccessWorkspaceAction("programs.write", membership.role);
  const bcaScreeningProjects = projectOptions.map((project) => {
    const latest = latestBcaScreeningByProjectId.get(project.id) ?? null;
    // The client body gets serializable props only; saved inputs are re-parsed
    // through the wire schema so a malformed stored payload prefills nothing.
    const latestRow = latest
      ? projectBcaScreeningRows.find((row) => row.id === latest.id) ?? null
      : null;
    const parsedInputs = latestRow ? bcaAnalysisInputsSchema.safeParse(latestRow.inputs_json) : null;
    return {
      id: project.id,
      name: project.name,
      // The screen works in dollars, so an estimate in another currency is not offered.
      estimatedCostAmount: project.estimated_cost_currency === "USD" ? project.estimated_cost_amount ?? null : null,
      estimatedCostYear: project.estimated_cost_basis_year ?? null,
      latestScreening: latest
        ? {
            createdAt: latest.createdAt,
            netPresentValue: latest.netPresentValue,
            benefitCostRatio: latest.benefitCostRatio,
            analysisHorizonYears: latest.analysisHorizonYears,
            inputs: parsedInputs?.success ? parsedInputs.data : null,
          }
        : null,
      crashEvidence: crashEvidenceByProjectId.get(project.id) ?? null,
    };
  });
  const opportunitiesByProjectId = new Map<string, typeof opportunities>();
  const fundingAwardsByProjectId = new Map<string, typeof fundingAwards>();
  const awardLinkedInvoicesByProjectId = new Map<string, BillingInvoiceRow[]>();

  for (const opportunity of opportunities) {
    if (!opportunity.project?.id) continue;
    const current = opportunitiesByProjectId.get(opportunity.project.id) ?? [];
    current.push(opportunity);
    opportunitiesByProjectId.set(opportunity.project.id, current);
  }

  for (const award of fundingAwards) {
    const projectId = award.project?.id ?? award.project_id;
    if (!projectId) continue;
    const current = fundingAwardsByProjectId.get(projectId) ?? [];
    current.push(award);
    fundingAwardsByProjectId.set(projectId, current);
  }

  for (const invoice of fundingInvoices) {
    if (!invoice.project_id || !invoice.funding_award_id) continue;
    const current = awardLinkedInvoicesByProjectId.get(invoice.project_id) ?? [];
    current.push(invoice);
    awardLinkedInvoicesByProjectId.set(invoice.project_id, current);
  }

  const fundingProjectStacks = projectOptions
    .map((project) => {
      const awards = fundingAwardsByProjectId.get(project.id) ?? [];
      if (awards.length === 0) return null;

      const summary = buildProjectFundingStackSummary(
        projectFundingProfileByProjectId.get(project.id),
        awards,
        opportunitiesByProjectId.get(project.id) ?? [],
        awardLinkedInvoicesByProjectId.get(project.id) ?? []
      );
      const nextObligationAward = fundingAwardsRead.error
        ? null
        : awardForNextObligation(awards, summary.nextObligationAt);
      const latestAwardUpdatedAt = awards.reduce<string | null>((latest, award) => {
        if (!latest) return award.updated_at;
        return new Date(award.updated_at).getTime() > new Date(latest).getTime() ? award.updated_at : latest;
      }, null);

      return {
        project,
        awards,
        summary,
        linkedInvoices: awardLinkedInvoicesByProjectId.get(project.id) ?? [],
        nextObligationAward,
        obligationDatesUnavailable: Boolean(fundingAwardsRead.error),
        latestAwardUpdatedAt,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((left, right) => {
      const reimbursementDifference =
        getReimbursementPriority(left.summary.reimbursementStatus) -
        getReimbursementPriority(right.summary.reimbursementStatus);
      if (reimbursementDifference !== 0) return reimbursementDifference;
      if (left.summary.awardRiskCount !== right.summary.awardRiskCount) {
        return right.summary.awardRiskCount - left.summary.awardRiskCount;
      }
      return new Date(right.latestAwardUpdatedAt ?? 0).getTime() - new Date(left.latestAwardUpdatedAt ?? 0).getTime();
    });

  const exactBillingTriageInvoiceByProjectId = new Map(
    fundingProjectStacks
      .map((item) => {
        const invoice = resolveProjectExactBillingTriageTarget(item.linkedInvoices);
        return invoice ? [item.project.id, invoice] : null;
      })
      .filter((entry): entry is [string, BillingInvoiceRow] => Boolean(entry))
  );
  const invoiceById = new Map(fundingInvoices.map((invoice) => [invoice.id, invoice]));
  const ordinaryAwards = fundingAwards.every(isOrdinaryUsdAward);
  const awardTotals = ordinaryAwards ? committedAwardTotals(fundingAwards) : null;
  const committedAwardAmount = awardTotals?.committed ?? Number.NaN;
  const trackedMatchAmount = !ordinaryAwards ? Number.NaN
    : projectMatch(fundingAwards, 0).recordedMatchRequirement;
  const awardLinkedInvoices = fundingInvoices.filter((invoice) => Boolean(invoice.funding_award_id));
  // Per award, never netted across awards (KI-2026-11-16-133): one award's
  // over-claim may not hide another award's unclaimed balance.
  const awardBalances = !depositsPending && ordinaryAwards && awardLinkedInvoices.every(isOrdinaryUsdRequest)
    ? awardBalancesByAward(fundingAwards, awardLinkedInvoices) : null;
  const uninvoicedCommittedAmount = awardBalances ? awardBalances.uninvoicedAmount : Number.NaN;
  const awardWatchCount = fundingAwards.filter((award) => award.risk_flag === "watch" || award.risk_flag === "critical").length;
  // Needs that did not load are not needs nobody entered.
  const fundingNeedAnchorProjects = (fundingNeedsUnread ? [] : projectOptions)
    .map((project) => {
      const fundingProfile = projectFundingProfileByProjectId.get(project.id) ?? null;
      const fundingNeedAmount = Number(fundingProfile?.funding_need_amount ?? 0);
      const projectOpportunities = opportunitiesByProjectId.get(project.id) ?? [];
      if (projectOpportunities.length === 0) {
        return null;
      }
      if (Number.isFinite(fundingNeedAmount) && fundingNeedAmount > 0) {
        return null;
      }
      return {
        project,
        opportunityCount: projectOpportunities.length,
        localMatchNeedAmount:
          fundingProfile?.local_match_need_amount == null ? null : Number(fundingProfile.local_match_need_amount),
        notes: fundingProfile?.notes ?? null,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((left, right) => right.opportunityCount - left.opportunityCount);
  const fundingSourcingProjects = projectOptions
    .map((project) => {
      const fundingProfile = projectFundingProfileByProjectId.get(project.id) ?? null;
      const fundingNeedAmount = Number(fundingProfile?.funding_need_amount ?? 0);
      if (!Number.isFinite(fundingNeedAmount) || fundingNeedAmount <= 0) {
        return null;
      }
      if ((opportunitiesByProjectId.get(project.id) ?? []).length > 0) {
        return null;
      }
      return {
        project,
        fundingNeedAmount,
        localMatchNeedAmount: Number(fundingProfile?.local_match_need_amount ?? 0),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((left, right) => right.fundingNeedAmount - left.fundingNeedAmount);
  const projectFundingSummaries = projectOptions
    .map((project) => {
      const awards = fundingAwardsByProjectId.get(project.id) ?? [];
      const opportunities = opportunitiesByProjectId.get(project.id) ?? [];
      const linkedInvoices = awardLinkedInvoicesByProjectId.get(project.id) ?? [];
      const summary = buildProjectFundingStackSummary(
        projectFundingProfileByProjectId.get(project.id),
        awards,
        opportunities,
        linkedInvoices
      );
      return {
        project,
        awards,
        opportunities,
        linkedInvoices,
        summary,
      };
    });
  const unfundedProjects = projectFundingSummaries
    .filter(({ summary }) => summary.hasTargetNeed && summary.unfundedAfterLikelyAmount > 0)
    .sort((left, right) => right.summary.unfundedAfterLikelyAmount - left.summary.unfundedAfterLikelyAmount);
  const hasFundingNeed = (projectId: string) =>
    Number(projectFundingProfileByProjectId.get(projectId)?.funding_need_amount ?? 0) > 0;
  const unassessedFundingProjects = projectFundingSummaries.filter(
    ({ project, summary }) => summary.comparableFunding && hasFundingNeed(project.id)
  );
  const fundingGapProjects = unfundedProjects.filter(({ opportunities }) => opportunities.length > 0);
  const canStartReimbursement = (item: (typeof fundingProjectStacks)[number]) =>
    item.summary.reimbursementStatus === "not_started" && item.awards.some((award) => award.spending_status !== "fully_spent");
  const leadReimbursementStack =
    fundingProjectStacks.find(canStartReimbursement) ?? null;
  const focusedReimbursementStack =
    (activeFocusedProjectId
      ? fundingProjectStacks.find(
          (item) => item.project.id === activeFocusedProjectId && canStartReimbursement(item)
        )
      : null) ?? null;
  const reimbursementComposerStack = focusedReimbursementStack ?? leadReimbursementStack;
  const leadFundingNeedProject = fundingNeedAnchorProjects[0] ?? null;
  const focusedFundingNeedProject =
    (activeFocusedProjectId
      ? fundingNeedAnchorProjects.find((item) => item.project.id === activeFocusedProjectId)
      : null) ?? null;
  const fundingNeedEditorProject = focusedFundingNeedProject ?? leadFundingNeedProject;
  const focusedFundingSourcingProject =
    (activeFocusedProjectId
      ? fundingSourcingProjects.find((item) => item.project.id === activeFocusedProjectId)
      : null) ?? null;
  const focusedFundingGapProject =
    (activeFocusedProjectId
      ? fundingGapProjects.find((item) => item.project.id === activeFocusedProjectId)
      : null) ?? null;
  const fundingOpportunityCreatorProject = focusedFundingSourcingProject?.project ?? focusedFundingGapProject?.project ?? null;
  const fundingOpportunityCreatorMode = focusedFundingSourcingProject
    ? "sourcing"
    : focusedFundingGapProject
      ? "gap"
      : "default";
  const fundingAwardById = new Map(fundingAwards.map((award) => [award.id, award]));
  const fundingAwardOptions = fundingAwards.map(invoiceAwardOption);
  const fundingAwardProjectRows = fundingAwards;
  const projectNameById = new Map(projectOptions.map((project) => [project.id, project.name]));
  const reimbursementPriorityQueue = buildBillingInvoicePriorityQueue(fundingInvoices, {
    calendar,
    limit: 5,
    classifyRecord: (record, records, now) =>
      classifyBillingInvoiceAwardSuggestion(record, records, fundingAwardProjectRows, now, calendar),
  });
  const exactRelinkReadyCount = fundingInvoices.filter((invoice) =>
    Boolean(resolveExactBillingInvoiceAwardMatch(invoice, fundingInvoices, fundingAwardProjectRows))
  ).length;
  const overdueLinkedInvoiceCount = awardLinkedInvoices.filter((invoice) => isInvoiceOverdue(invoice.status, invoice.due_date, new Date(), calendar)).length;
  const draftLinkedInvoiceCount = awardLinkedInvoices.filter((invoice) => invoice.status === "draft").length;
  const inFlightLinkedInvoiceCount = awardLinkedInvoices.filter((invoice) =>
    ["internal_review", "submitted", "approved_for_payment"].includes(invoice.status)
  ).length;

  const filteredOpportunities = opportunities.filter((opportunity) => {
    if (selectedStatus !== "all" && (opportunity.awardRecorded ? "awarded" : opportunity.opportunity_status) !== selectedStatus) {
      return false;
    }
    if (selectedDecision !== "all" && (opportunity.awardRecorded ? "awarded" : opportunity.decision_state) !== selectedDecision) {
      return false;
    }
    if (selectedKind !== "all" && resolveOpportunityPursuitKind(opportunity) !== selectedKind) {
      return false;
    }
    return true;
  });

  const trackedCount = opportunities.length;
  const openCount = opportunities.filter(isOpenFundingCall).length;
  const { pursue: pursueCount, monitor: monitorCount } = countFundingDecisions(opportunities);
  const now = new Date();
  const closingSoonCount = opportunities.filter((opportunity) => isOpportunityClosingSoon(opportunity, now, workspaceCalendar)).length;
  const awardedOpportunities = opportunities.filter((opportunity) =>
    isAwardedFundingOpportunity({
      opportunityStatus: opportunity.opportunity_status,
      decisionState: opportunity.decision_state,
      has_source_backed_issuance: opportunity.has_source_backed_issuance,
    })
  );
  // The cards that say "Awarded" or "Award linked", counted by the rule that badges them.
  const awardedCount = opportunities.filter((opportunity) => fundingAwardEndsWork({
    awardRecorded: opportunity.awardRecorded,
    has_source_backed_issuance: opportunity.has_source_backed_issuance,
    opportunityStatus: opportunity.opportunity_status,
    decisionState: opportunity.decision_state,
  })).length;
  const awardedOpportunitiesMissingRecords = awardedOpportunities.filter(
    (opportunity) => !fundingAwardOpportunityIds.has(opportunity.id)
  );
  const leadAwardConversionOpportunity =
    awardedOpportunitiesMissingRecords.find((opportunity) => Boolean(opportunity.project?.id)) ?? null;
  const focusedAwardConversionOpportunity =
    (activeFocusedOpportunityId
      ? awardedOpportunitiesMissingRecords.find(
          (opportunity) => opportunity.id === activeFocusedOpportunityId && Boolean(opportunity.project?.id)
        )
      : null) ?? null;
  const awardConversionOpportunity = focusedAwardConversionOpportunity ?? leadAwardConversionOpportunity;
  const trackedOpportunityTitles = opportunities.map((opportunity) => opportunity.title);
  const focusedDraftRead = activeFocusedOpportunityId && opportunities.some(({ id }) => id === activeFocusedOpportunityId)
    ? await supabase
        .from("funding_opportunity_narrative_drafts")
        .select(
          "id, opportunity_id, draft_markdown, model, source, created_at, grounding_json, grounded_sentence_count, total_sentence_count"
        )
        .eq("workspace_id", membership.workspace_id)
        .eq("opportunity_id", activeFocusedOpportunityId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null, error: null };
  const focusedDraftUnavailable = reads.check("the saved grant narrative", focusedDraftRead);
  const focusedOpportunityNarrativeDraft = focusedDraftUnavailable
    ? null
    : (focusedDraftRead.data as FundingOpportunityNarrativeDraftRow | null) ?? null;
  const grantsQueue = operationsSummary.fullCommandQueue
    .filter((item) => isGrantsCommand(item) && !(depositsPending && isGrantsReimbursementCommand(item)))
    .map((item) => ({
      ...item,
      href: resolveGrantsQueueHref(item, membership.workspace_id, exactBillingTriageInvoiceByProjectId, invoiceById, calendar),
    }));
  const leadGrantsCommand = grantsQueue[0] ?? null;
  // A tab repeats the header's "Where to start" only when it names a
  // different step; the same sentence twice on one screen was noise.
  const unlessLead = <T extends { key: string }>(command: T | null) =>
    command && command.key === leadGrantsCommand?.key ? null : command;
  const leadReimbursementCommand = unlessLead(grantsQueue.find((item) => isGrantsReimbursementCommand(item)) ?? null);
  const leadAwardCommand = unlessLead(grantsQueue.find((item) => isGrantsAwardCommand(item)) ?? null);
  const leadDecisionCommand = unlessLead(grantsQueue.find((item) => isGrantsDecisionCommand(item)) ?? null);
  const leadSourcingCommand = unlessLead(grantsQueue.find((item) => isGrantsSourcingCommand(item)) ?? null);
  const leadModelingCommand = grantsQueue.find((item) => isGrantsModelingCommand(item)) ?? null;
  const opportunityLinkedModelingProjects = projectOptions
    .map((project) => {
      const projectOpportunities = opportunitiesByProjectId.get(project.id) ?? [];
      if (projectOpportunities.length === 0) {
        return null;
      }

      const modelingEvidence = projectGrantModelingEvidenceByProjectId.get(project.id) ?? null;
      return {
        project,
        opportunityCount: projectOpportunities.length,
        leadOpportunityId: projectOpportunities[0]!.id,
        modelingEvidence,
        modelingReadiness: describeProjectGrantModelingReadiness(modelingEvidence, unavailableModelingProjects.has(project.id)),
      } satisfies GrantsModelingTriageProject;
    })
    .filter((item): item is GrantsModelingTriageProject => Boolean(item));
  const decisionReadyModelingProjects = opportunityLinkedModelingProjects
    .filter((item) => item.modelingReadiness?.key === "decision-ready")
    .sort(compareGrantModelingTriageProjects);
  const staleModelingProjects = opportunityLinkedModelingProjects
    .filter((item) => item.modelingReadiness?.key === "stale")
    .sort(compareGrantModelingTriageProjects);
  const thinModelingProjects = opportunityLinkedModelingProjects
    .filter((item) => item.modelingReadiness?.key === "thin")
    .sort(compareGrantModelingTriageProjects);
  const missingModelingProjects = opportunityLinkedModelingProjects.filter((item) => !item.modelingReadiness);
  const strongestModelingProject = decisionReadyModelingProjects[0] ?? null;
  const stalestModelingProject = staleModelingProjects[0] ?? null;
  const thinnestModelingProject = thinModelingProjects[0] ?? null;
  const missingModelingProject = missingModelingProjects[0] ?? null;

  // Both lists are complete here: a failed or capped read of either returned above.
  const linkedRecordLine =
    activeFocusedOpportunityId && !opportunities.some(({ id }) => id === activeFocusedOpportunityId)
      ? await linkedRecordElsewhere("opportunity", "funding_opportunities", activeFocusedOpportunityId, user.id, membership.workspace_id)
      : activeFocusedInvoiceId && !invoiceById.has(activeFocusedInvoiceId)
        ? await linkedRecordElsewhere("invoice", "billing_invoice_records", activeFocusedInvoiceId, user.id, membership.workspace_id)
        : null;

  // Named from the saved records, so a stale or edited link announces nothing.
  const savedAward = fundingAwards.find((award) => award.id === filters.savedAwardId) ?? null;
  const savedAwardProject = savedAward?.project ?? null;
  const savedNeedProject = projectOptions.find((project) => project.id === filters.savedNeedProjectId) ?? null;
  const savedNeed = savedNeedProject ? projectFundingProfileByProjectId.get(savedNeedProject.id) ?? null : null;

  const activeTab = resolvePageTab(
    GRANTS_TABS,
    filters.tab,
    defaultGrantsTab({
      invoiceId: activeFocusedInvoiceId,
      fundingNeedProjectFocused: Boolean(focusedFundingNeedProject || focusedFundingSourcingProject || focusedFundingGapProject),
      awardConversionFocused: Boolean(focusedAwardConversionOpportunity),
    })
  );

  const contributions = activeTab === "awards" && !depositsPending
    ? await loadMatchEvidence(supabase, membership.workspace_id, fundingAwardsByProjectId) : null;

  return (
    <section className="module-page">
      <PlanningContextStrip context={planningContext} className="mb-4" />
      {/* This is an internal, membership-gated page, so the database's own words
          belong on it â€” behind the notice's operator disclosure, not inside the
          sentence a planner reads. */}
      <ReadFailureNotice className="mb-4" reads={reads} />
      {depositsPending && (
        <p role="status">Requests and deposits could not be loaded. Reimbursement totals need a database update on this installation.</p>
      )}
      {linkedRecordLine}
      <GrantsPageIntroHeader
        trackedCount={trackedCount}
        openCount={openCount}
        pursueCount={pursueCount}
        monitorCount={monitorCount}
        closingSoonCount={closingSoonCount}
        awardedCount={awardedCount}
        fundingAwardsCount={fundingAwards.length}
        operationsSummary={operationsSummary}
        workspaceCommandCallout={
          leadGrantsCommand ? (
            <GrantsQueueCallout
              canAct={isGrantsReimbursementCommand(leadGrantsCommand) ? canWriteInvoices : canWritePrograms}
              kind="workspace" command={leadGrantsCommand} className=""
            />
          ) : null
        }
      />

      {isReadOnlyWorkspaceRole(membership.role) ? <ReadOnlyAccessNote /> : null}

      <PageTabNav
        tabs={GRANTS_TABS}
        activeKey={activeTab}
        basePath="/grants"
        searchParams={{ ...filters, savedAwardId: undefined, savedNeedProjectId: undefined }}
        ariaLabel="Grants sections"
      />

      <PageTabPanel tabKey="opportunities" active={activeTab === "opportunities"} className="grid gap-6">
          <GrantsOpportunityRegistrySection
            creator={canWritePrograms ? (
              <FundingOpportunityCreator compact programs={programOptions} projects={projectOptions} calendar={workspaceCalendar} />
            ) : null}
            filteredOpportunities={filteredOpportunities}
            opportunitiesCount={opportunities.length}
            selectedStatus={selectedStatus}
            selectedDecision={selectedDecision}
            selectedKind={selectedKind}
            showModelingCaveat={opportunityLinkedModelingProjects.length > 0}
            activeFocusedOpportunityId={activeFocusedOpportunityId}
            projectGrantModelingEvidenceByProjectId={projectGrantModelingEvidenceByProjectId}
            unavailableModelingProjects={unavailableModelingProjects}
            projectGrantDualDemandAgreementEvidenceByProjectId={projectGrantDualDemandAgreementEvidenceByProjectId}
            latestBcaScreeningByProjectId={latestBcaScreeningByProjectId}
            engagementEvidenceByProjectId={engagementEvidenceByProjectId}
            focusedOpportunityNarrativeDraft={focusedOpportunityNarrativeDraft}
            focusedDraftUnavailable={focusedDraftUnavailable}
            projectLinkOptions={canWritePrograms ? projectOptions : null}
            calendar={workspaceCalendar}
            viewerId={user.id}
            decisionCommandCallout={
              leadDecisionCommand ? (
                <GrantsQueueCallout canAct={canWritePrograms} kind="decision" command={leadDecisionCommand} />
              ) : null
            }
          />
          <GrantsProgramCatalogSection
            trackedOpportunities={opportunities.map(({ id, title, project }) => ({ id, title, project }))}
            canTrack={canWritePrograms}
            projectOptions={projectOptions.map(({ id, name }) => ({ id, name }))}
            workspaceJurisdiction={workspaceJurisdiction}
            focusedProjectId={activeFocusedProjectId}
          />
          <GrantsGovLiveSection trackedTitles={trackedOpportunityTitles} canTrack={canWritePrograms} calendar={workspaceCalendar} />
      </PageTabPanel>

      <PageTabPanel tabKey="gaps" active={activeTab === "gaps"} className="grid gap-6">
          {savedNeedProject && savedNeed ? (
            <GrantsSavedNotice
              id="grants-need-saved"
              savedId={savedNeedProject.id}
              title={`Funding profile saved for ${savedNeedProject.name}.`}
              detail={`Need ${formatMoney(savedNeed.funding_need_amount, { precision: "cents", absent: "not set" })}. Local match ${formatMoney(savedNeed.local_match_need_amount, { precision: "cents", absent: "not set" })}.`}
              href={`/projects/${savedNeedProject.id}#project-funding-opportunities`}
              linkLabel="Open project funding"
            />
          ) : null}
          <GrantsFundingGapsSection
            gaps={unfundedProjects}
            notAssessed={unassessedFundingProjects}
            needsRecorded={projectOptions.some((project) => hasFundingNeed(project.id))}
            needsUnread={fundingNeedsUnread || projectsReadFailed}
          />
          {canWritePrograms && fundingNeedEditorProject ? (
            <GrantsFundingNeedEditorSection
              fundingNeedEditorProject={fundingNeedEditorProject}
              fundingNeedAnchorProjectsCount={fundingNeedAnchorProjects.length}
              activeFocusedProjectId={activeFocusedProjectId}
            />
          ) : null}
          <div
            id="grants-gap-resolution-lane"
            className={activeFocusedProjectId === fundingOpportunityCreatorProject?.id ? "scroll-mt-24" : "scroll-mt-24"}
          >
            {leadSourcingCommand ? (
              <GrantsQueueCallout canAct={canWritePrograms} kind="sourcing" command={leadSourcingCommand} className="mb-5" />
            ) : null}
            {canWritePrograms ? (
              <GrantsOpportunityCreatorSection
                fundingOpportunityCreatorProject={fundingOpportunityCreatorProject}
                fundingOpportunityCreatorMode={fundingOpportunityCreatorMode}
                focusedFundingGapProject={focusedFundingGapProject}
                focusedFundingSourcingProject={focusedFundingSourcingProject}
                activeFocusedProjectId={activeFocusedProjectId}
                programOptions={programOptions}
                projectOptions={projectOptions}
                calendar={workspaceCalendar}
              />
            ) : (
              // Links from the dashboard, the assistant and a plan still land here.
              <p id="grants-opportunity-creator" className="scroll-mt-24 text-sm text-muted-foreground">
                Your role cannot add funding opportunities.
              </p>
            )}
          </div>
          {leadModelingCommand || opportunityLinkedModelingProjects.length > 0 ? (
            <GrantsModelingTriageSection
              opportunityLinkedModelingProjects={opportunityLinkedModelingProjects}
              decisionReadyModelingProjects={decisionReadyModelingProjects}
              staleModelingProjects={staleModelingProjects}
              thinModelingProjects={thinModelingProjects}
              missingModelingProjects={missingModelingProjects}
              strongestModelingProject={strongestModelingProject}
              stalestModelingProject={stalestModelingProject}
              thinnestModelingProject={thinnestModelingProject}
              missingModelingProject={missingModelingProject}
              leadModelingCommand={leadModelingCommand}
            />
          ) : null}
          <GrantsBcaScreeningSection projects={bcaScreeningProjects} canSave={canWritePrograms} />
      </PageTabPanel>

      <PageTabPanel tabKey="awards" active={activeTab === "awards"} className="grid gap-6">
          {savedAward ? (
            <GrantsSavedNotice
              id="grants-award-saved"
              savedId={savedAward.id}
              title={`${savedAward.title} saved.`}
              detail={`${formatMoney(savedAward.awarded_amount, { precision: "cents", absent: "No amount" })}${savedAwardProject ? ` for ${savedAwardProject.name}` : ""}.${
                savedAward.closure_basis === "recorded_on_import"
                  ? " Recorded as closed on your statement. No invoices were checked."
                  : ""
              }`}
              href={savedAwardProject ? `/grants?tab=awards#award-stack-${savedAwardProject.id}` : "/grants?tab=awards#grants-awards-reimbursement"}
              linkLabel="See the award"
            />
          ) : null}
          <GrantsAwardConversionSection
            workspaceCalendar={workspaceCalendar}
            canRecordClosure={canAccessWorkspaceAction("awards.close", membership.role)}
            canWriteGrants={canWritePrograms}
            awardedOpportunitiesMissingRecords={awardedOpportunitiesMissingRecords}
            awardConversionOpportunity={awardConversionOpportunity}
            activeFocusedOpportunityId={activeFocusedOpportunityId}
            awardCommandCallout={
              leadAwardCommand ? (
                <GrantsQueueCallout canAct={canWritePrograms} kind="award" command={leadAwardCommand} className="mb-5" />
              ) : null
            }
          />
          {/*
            Two permissions, each the route's own. Writing invoices is
            `invoices.write`; closing, reconciling and reopening an award is
            `awards.close`. Both are owner and admin today, but they are
            separate actions in the role matrix and the section takes each.
          */}
          {depositsPending ? (
            <section id="grants-awards-reimbursement" className="space-y-3">
              <h2 className="module-section-title">Funding awards</h2>
              <Link href="/grants/deadlines" className="openplan-inline-label">Deadline sheet</Link>
              <ul className="space-y-2">
                {fundingAwards.map((award) => (
                  <li key={award.id} className="break-words">
                    <Link className="underline" href={`/grants/award-conditions?awardId=${award.id}`}>{award.title}</Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <>
              <GrantsAwardsReimbursementSection
                workspaceCalendar={workspaceCalendar}
                fundingAwardsCount={fundingAwards.length}
                fundingProjectStacks={fundingProjectStacks.map(item => {
                  const localMatchNeedAmount = fundingNeedsUnread ? Number.NaN : item.summary.localMatchNeedAmount;
                  const matchDetail = contributions && !item.summary.comparableFunding ? matchDescription({
                    localMatchNeedAmount, ...projectMatch(item.awards, localMatchNeedAmount, contributions),
                  }, { targetUnread: fundingNeedsUnread }) : null;
                  return { ...item, matchDetail };
                })}
                committedAwardAmount={committedAwardAmount}
                committedReleasedAmount={awardTotals?.released}
                trackedMatchAmount={trackedMatchAmount}
                matchLeftOut={matchLeftOutText(fundingAwards)}
                uninvoicedCommittedAmount={uninvoicedCommittedAmount}
                overClaimedAwardAmount={awardBalances?.overClaimedAmount ?? 0}
                overClaimedAwardCount={awardBalances?.overClaimedAwardCount ?? 0}
                awardWatchCount={awardWatchCount}
                linkedInvoices={awardLinkedInvoices}
                fundingAwards={fundingAwards}
                reimbursementComposerStack={reimbursementComposerStack}
                reimbursementProfile={reimbursementProfile}
                activeFocusedProjectId={activeFocusedProjectId}
                workspaceId={membership.workspace_id}
                canWriteInvoices={canWriteInvoices}
                canCloseOutAwards={canAccessWorkspaceAction("awards.close", membership.role)}
              />
              <GrantsReimbursementTriageSection
                viewerId={user.id}
                workspaceCalendar={workspaceCalendar}
                reimbursementPriorityQueue={reimbursementPriorityQueue}
                awardLinkedInvoicesCount={awardLinkedInvoices.length}
                overdueLinkedInvoiceCount={overdueLinkedInvoiceCount}
                draftLinkedInvoiceCount={draftLinkedInvoiceCount}
                inFlightLinkedInvoiceCount={inFlightLinkedInvoiceCount}
                exactRelinkReadyCount={exactRelinkReadyCount}
                fundingAwardById={fundingAwardById}
                projectNameById={projectNameById}
                fundingInvoices={fundingInvoices}
                fundingAwardProjectRows={fundingAwardProjectRows}
                fundingAwardOptions={fundingAwardOptions}
                activeFocusedInvoiceId={activeFocusedInvoiceId}
                activeRelinkedInvoiceId={activeRelinkedInvoiceId}
                workspaceId={membership.workspace_id}
                canWriteInvoices={canWriteInvoices}
                reimbursementCommandCallout={
                  leadReimbursementCommand ? (
                    <GrantsQueueCallout canAct={canWriteInvoices} kind="reimbursement" command={leadReimbursementCommand} />
                  ) : null
                }
              />
            </>
          )}
      </PageTabPanel>
    </section>
  );
}
