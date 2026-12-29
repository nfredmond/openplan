import { assertCompleteFundingRead } from "@/lib/grants/award-handoff";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import { ArrowLeft, FileStack, FolderKanban, MessageSquare } from "lucide-react";
import { RtpChapterControls } from "@/components/rtp/rtp-chapter-controls";
import { RtpCycleDetailsEditor } from "@/components/rtp/rtp-cycle-details-editor";
import { RtpFinancialElementSection } from "./_components/rtp-financial-element-section";
import { RtpCycleProjectMap } from "@/components/rtp/rtp-cycle-project-map";
import { RtpCommentResponseSection } from "./_components/rtp-comment-response-section";
import { RtpProgrammeLists } from "./_components/rtp-programme-lists";
import { RtpAddProjects } from "@/components/rtp/rtp-add-projects";
import { loadRtpAddableProjects } from "@/lib/rtp/addable-projects";
import type {
  BillingInvoiceRow,
  EngagementCampaignRow,
  EngagementItemSummaryRow,
  FundingAwardRow,
  FundingOpportunityRow,
  ModelingClaimDecisionDefaultRow,
  ProjectFundingProfileRow,
  ProjectRtpLinkRow,
  ReportArtifactRow,
  RtpCycleChapterRow,
  RtpCycleRow,
  RtpPacketReportRow,
} from "./_components/_types";
import { RtpCyclePhaseControls } from "@/components/rtp/rtp-cycle-phase-controls";
import { RtpEngagementCampaignCreator } from "@/components/rtp/rtp-engagement-campaign-creator";
import { RtpReportCreator } from "@/components/rtp/rtp-report-creator";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { WorkspaceTimeZoneNote } from "@/components/workspaces/workspace-time-zone-note";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { engagementStatusTone, titleizeEngagementValue } from "@/lib/engagement/catalog";
import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";
import { summarizeEngagementItems } from "@/lib/engagement/summary";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";
import {
  buildRtpAdoptionRecordProofSummary,
  buildRtpCycleReadiness,
  buildRtpCycleWorkflowSummary,
  buildRtpPublicReviewSummary,
  formatRtpChapterStatusLabel,
  formatRtpCycleStatusLabel,
  RTP_CHAPTER_TEMPLATES,
  rtpChapterStatusTone,
  rtpCycleStatusTone,
  titleizeRtpValue,
} from "@/lib/rtp/catalog";
import {
  buildPortfolioPriorityNarrative,
  buildRtpPriorityRationale,
  compareRtpPriorityAssessments,
} from "@/lib/rtp/priority-scoring";
import { describeRtpPriorityFrameworkBinding } from "@/lib/rtp/priority-framework-binding";
import {
  loadRtpPriorityFrameworkBinding,
  type RtpPriorityFrameworkQuerySupabaseLike,
} from "@/lib/rtp/priority-framework-queries";
import { RtpPublicShareControls } from "@/components/rtp/rtp-public-share-controls";
import {
  describeComparisonSnapshotAggregate,
  parseStoredComparisonSnapshotAggregate,
} from "@/lib/reports/catalog";
import {
  loadScenarioComparisonSummaryForProjects,
  totalReadySnapshotCount,
} from "@/lib/scenarios/comparison-summary";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import {
  indexTranscriptions,
  loadRtpTranscriptionProvenance,
  type RtpTranscriptionSupabaseLike,
} from "@/lib/rtp/extraction/provenance-queries";
import type { TranscriptionRecord } from "@/lib/rtp/extraction/display";
import {
  loadRtpFinancialElement,
  type RtpFinancialElementSupabaseLike,
} from "@/lib/rtp/financial-element-queries";
import {
  buildRtpCommentResponseRecord,
  loadRtpCommentResponseRecord,
  rtpCommentResponseUnreadableFrom,
  type RtpCommentResponseSupabaseLike,
} from "@/lib/rtp/comment-response";
import { formatMoney, ROUNDED_MONEY_NOTE_RECONCILES_TO_LEDGER } from "@/lib/money/format";
import { createClient } from "@/lib/supabase/server";
import { formatWorkspaceTime, loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { PAGE_TAB_QUERY_KEY, resolvePageTab } from "@/lib/ui/page-tabs";
import { buildRtpCycleTabs } from "./_tabs";
import { RtpCycleOverviewSummary } from "./_components/rtp-cycle-overview-summary";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { CAMPAIGN_ITEM_SUMMARY_COLUMNS, readEveryCampaignItem } from "@/lib/engagement/campaign-item-reads";
import { isUuid } from "@/lib/uuid";
import { loadPublicCommentLinks, type PublicCommentLinkSupabaseLike } from "@/lib/engagement/public-comment-link";
import { publicPlanInvitesComments } from "@/lib/rtp/public-review-window";
import { loadRtpCycleRecordForRequest } from "./_components/rtp-cycle-record-for-request";

type RouteContext = {
  params: Promise<{ rtpCycleId: string }>;
  /** Optional so a caller that renders the page with no query string still type-checks. */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * What happened to one read on this page.
 *
 * `pending_schema` is a deployment that has not run a migration yet — already
 * classified, and it has a truer thing to say than "could not be read", so it
 * keeps its existing fallback and stays out of the failure log. Everything else
 * is collected, because a read that failed may not be rendered as an answer:
 * without this, a 400 on `project_rtp_cycle_links` renders "No linked projects
 * yet", which is this page telling a planner their portfolio is empty.
 */
type SectionReadState = "ok" | "pending_schema" | "failed";

function classifyRead(
  reads: ReadFailureLog,
  label: string,
  result: { error?: { message?: string | null } | null } | null | undefined
): SectionReadState {
  if (looksLikePendingSchema(result?.error?.message)) return "pending_schema";
  return reads.check(label, result) ? "failed" : "ok";
}

/** NUMERIC columns arrive as strings from PostgREST; an unparseable one is absent, not zero. */
function toOptionalNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export default async function RtpCycleDetailPage({ params, searchParams }: RouteContext) {
  const { rtpCycleId } = await params;
  if (!isUuid(rtpCycleId)) notFound();
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const supabase = await createClient();
  // The user, the workspace membership and the cycle row come from one
  // request-cached read shared with `layout.tsx`, which answers 404 for an
  // absent cycle before `loading.tsx` starts the stream.
  const { user, membership, workspace, cycleResult } = await loadRtpCycleRecordForRequest(rtpCycleId);

  if (!user) {
    redirect("/sign-in");
  }

  if (!membership || !workspace || !cycleResult) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="RTP"
        title="Workspace membership required"
        description="An RTP cycle belongs to the workspace preparing it. You are signed in, but no workspace membership was found for this account."
      />
    );
  }

  // A FAILED READ IS NOT A MISSING CYCLE. The error and the empty row were one
  // branch, so any database failure on `rtp_cycles` rendered the 404 page — this
  // page telling a planner that their RTP cycle does not exist, which is the one
  // sentence that makes someone re-create a plan update that is still there. A
  // genuine absence still 404s; a read that failed says it failed.
  if (cycleResult.error) {
    return (
      <section className="module-page grid-cols-1">
        <div className="mx-auto w-full max-w-2xl px-2 py-10">
          <StateBlock
            tone="danger"
            title="RTP cycle unavailable"
            description={`The query for this cycle did not complete: ${
              cycleResult.error.message ?? "no reason was returned"
            }. That is not the same as the cycle not existing. OpenPlan cannot tell you either way right now, so do not treat this page as evidence the cycle is gone.`}
          />
          <div className="mt-4">
            <Link href="/rtp" className="module-inline-action w-fit">
              <ArrowLeft className="h-4 w-4" />
              Back to RTP registry
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const cycle = cycleResult.data as RtpCycleRow | null;
  if (!cycle) {
    notFound();
  }

  // Every read below is classified and, where it is a real failure, collected —
  // so the page can render what loaded and disclose the rest by name instead of
  // presenting the gaps as findings. See src/lib/ui/read-failures.ts.
  const reads = new ReadFailureLog();

  const [chaptersResult, projectLinksResult, campaignsResult, packetReportsResult, defaultModelingClaimResult, loadedCalendar] = await Promise.all([
    supabase
      .from("rtp_cycle_chapters")
      .select("id, chapter_key, title, section_type, status, sort_order, required, guidance, summary, content_markdown, updated_at")
      .eq("rtp_cycle_id", cycle.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("project_rtp_cycle_links")
      .select("id, project_id, portfolio_role, priority_rationale, priority_scores, horizon_band_id, estimated_cost, cost_basis_year, created_at, updated_at, projects(id, name, status, delivery_phase, summary, rtp_posture_updated_at)")
      .eq("rtp_cycle_id", cycle.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("engagement_campaigns")
      .select("id, title, summary, status, engagement_type, rtp_cycle_chapter_id, updated_at, projects(id, name)")
      .eq("rtp_cycle_id", cycle.id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("reports")
      .select("id, title, report_type, updated_at")
      .eq("rtp_cycle_id", cycle.id)
      .eq("report_type", "board_packet")
      .order("updated_at", { ascending: false }),
    supabase
      .from("modeling_claim_decisions")
      .select("county_run_id")
      .eq("workspace_id", membership.workspace_id)
      .eq("track", "assignment")
      .not("county_run_id", "is", null)
      .order("decided_at", { ascending: false })
      .limit(1),
    loadWorkspaceCalendar(supabase, membership.workspace_id),
  ]);
  const { timeZone } = loadedCalendar;
  const calendar = loadedCalendar.readError ? null : loadedCalendar;
  classifyRead(reads, "the default modeling run for this workspace", defaultModelingClaimResult);
  const defaultModelingCountyRunId = defaultModelingClaimResult.error
    ? null
    : (((defaultModelingClaimResult.data ?? []) as ModelingClaimDecisionDefaultRow[])[0]?.county_run_id ?? null);

  const chaptersState = classifyRead(reads, "the chapter sections of this cycle", chaptersResult);
  const chapters = chaptersState === "pending_schema"
    ? RTP_CHAPTER_TEMPLATES.map((template) => ({
        id: `template-${template.chapterKey}`,
        chapter_key: template.chapterKey,
        title: template.title,
        section_type: template.sectionType,
        status: "not_started",
        sort_order: template.sortOrder,
        required: template.required,
        guidance: template.guidance,
        summary: null,
        content_markdown: null,
        updated_at: cycle.updated_at,
      }))
    : ((chaptersResult.data ?? []) as RtpCycleChapterRow[]);

  const projectLinksState = classifyRead(reads, "the projects linked to this cycle", projectLinksResult);
  const projectLinks = projectLinksResult.error
    ? []
    : ((projectLinksResult.data ?? []) as ProjectRtpLinkRow[]).map((link) => ({
        ...link,
        project: Array.isArray(link.projects) ? (link.projects[0] ?? null) : link.projects,
      }));

  // THE FINANCIAL ELEMENT. The loader is shared with the export and the public
  // draft-review surfaces; it returns the raw results too, so THIS page decides
  // how each failure is disclosed. A failed read here may not render as "this
  // plan has recorded no revenue".
  const financialElement = await loadRtpFinancialElement(
    supabase as unknown as RtpFinancialElementSupabaseLike,
    cycle.id
  );
  const horizonBandsState = classifyRead(reads, "the horizon periods of this plan", financialElement.results.bands);
  const financialAssumptionsState = classifyRead(
    reads,
    "the revenue and cost assumptions of this plan",
    financialElement.results.lines
  );
  const performanceMeasuresState = classifyRead(
    reads,
    "the performance measures of this plan",
    financialElement.results.measures
  );

  /*
    WHICH OF THOSE FIGURES WERE COPIED OUT OF A DOCUMENT, and from which page.

    A SEPARATE READ, deliberately, rather than a column added to the three
    shared projections above: those strings are read by this page, the public
    plan document, the export, the board packet and the assistant context, and
    naming a not-yet-migrated column in them would take the whole financial
    element down across a deploy window. This read fails on its own, and the
    only consequence of its failing is that the page citations are missing —
    which is disclosed by name rather than left to look like figures nobody
    transcribed.
  */
  const transcriptionProvenance = await loadRtpTranscriptionProvenance(
    supabase as unknown as RtpTranscriptionSupabaseLike,
    cycle.id
  );
  classifyRead(
    reads,
    "which figures in this plan were copied out of a document",
    transcriptionProvenance.results.candidates
  );
  classifyRead(
    reads,
    "the documents those figures were copied from",
    transcriptionProvenance.results.runs
  );

  // Row id -> the citation that row carries. `indexTranscriptions` compares
  // each accepted transcription against the row it became, so a figure a
  // planner corrected after accepting shows a chip that says the agency changed
  // it rather than one that goes on citing a page for a number that page does
  // not contain. A row with no entry here was typed by hand and shows nothing.
  const transcriptionsByRowId: Record<string, TranscriptionRecord> = Object.fromEntries(
    indexTranscriptions(transcriptionProvenance.transcriptions, {
      lines: financialElement.lines,
      measures: financialElement.measures,
      bands: financialElement.bands,
      programmedProjects: projectLinks.map((link) => ({
        id: link.id,
        projectId: link.project_id,
        projectName: link.project?.name ?? null,
        horizonBandId: link.horizon_band_id,
        portfolioRole: link.portfolio_role,
        estimatedCost: link.estimated_cost,
        costBasisYear: link.cost_basis_year,
      })),
      cycle: { id: cycle.id, financialBasisYear: cycle.financial_basis_year },
    })
  );

  // Whether this planner may change any of it. The editors take it as a prop so
  // a viewer sees the plan's finances and no controls, rather than controls that
  // 403 when used.
  const canWritePlans = canAccessWorkspaceAction("plans.write", membership.role);
  // Offered only when this page knows which projects the plan already lists.
  const addableProjects =
    canWritePlans && projectLinksState === "ok" && cycle.status !== "archived"
      ? await loadRtpAddableProjects(supabase, {
          workspaceId: cycle.workspace_id,
          linkedProjectIds: projectLinks.map((link) => link.project_id),
        })
      : null;
  if (addableProjects) reads.check("the projects that can be added to this plan", addableProjects);

  const linkedProjectIds = projectLinks.map((link) => link.project_id);
  const [fundingProfilesResult, fundingAwardsResult, fundingOpportunitiesResult, billingInvoicesResult] = await Promise.all([
    linkedProjectIds.length
      ? supabase
          .from("project_funding_profiles")
          .select("project_id, funding_need_amount, local_match_need_amount")
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("funding_awards")
          .select("project_id, awarded_amount, match_amount, risk_flag, obligation_due_at, obligated_on, id, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at",{count:"exact"})
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("funding_opportunities")
          .select("project_id, decision_state, opportunity_status, expected_award_amount, has_source_backed_issuance",{count:"exact"})
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("billing_invoice_records")
          .select("project_id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, award_handoff_revision_id, currency_code, handoff_applicable_revision_id",{count:"exact"})
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // One label for the four funding reads: the planner reads them as one number,
  // and naming four tables in the disclosure sentence would tell them nothing
  // they can act on that "funding records" does not.
  const fundingStates = [
    classifyRead(reads, "funding records for the linked projects", fundingProfilesResult),
    classifyRead(reads, "committed awards for the linked projects", fundingAwardsResult),
    classifyRead(reads, "pursued funding for the linked projects", fundingOpportunitiesResult),
    classifyRead(reads, "reimbursement invoices for the linked projects", billingInvoicesResult),
  ];
  const fundingSchemaPending = fundingStates.includes("pending_schema");
  const fundingReadFailed = fundingStates.some((state) => state !== "ok");
  const fundingProfiles = fundingProfilesResult.error
    ? []
    : ((fundingProfilesResult.data ?? []) as ProjectFundingProfileRow[]);
  // Failed reads keep their disclosure; successful reads still require complete source sets.
  if (linkedProjectIds.length) {
    assertCompleteFundingRead(
      ...[fundingAwardsResult, fundingOpportunitiesResult, billingInvoicesResult].filter((result) => !result.error)
    );
  }
  const fundingAwards = fundingAwardsResult.error
    ? []
    : ((fundingAwardsResult.data ?? []) as FundingAwardRow[]);
  const fundingOpportunities = fundingOpportunitiesResult.error
    ? []
    : ((fundingOpportunitiesResult.data ?? []) as FundingOpportunityRow[]);
  const billingInvoices = billingInvoicesResult.error
    ? []
    : ((billingInvoicesResult.data ?? []) as BillingInvoiceRow[]);
  const fundingProfileByProjectId = new Map(fundingProfiles.map((profile) => [profile.project_id, profile]));
  const fundingAwardsByProjectId = new Map<string, FundingAwardRow[]>();
  const fundingOpportunitiesByProjectId = new Map<string, FundingOpportunityRow[]>();
  const fundingInvoicesByProjectId = new Map<string, BillingInvoiceRow[]>();
  for (const award of fundingAwards) {
    const current = fundingAwardsByProjectId.get(award.project_id) ?? [];
    current.push(award);
    fundingAwardsByProjectId.set(award.project_id, current);
  }
  for (const opportunity of fundingOpportunities) {
    const current = fundingOpportunitiesByProjectId.get(opportunity.project_id) ?? [];
    current.push(opportunity);
    fundingOpportunitiesByProjectId.set(opportunity.project_id, current);
  }
  for (const invoice of billingInvoices) {
    if (!invoice.funding_award_id) continue;
    const current = fundingInvoicesByProjectId.get(invoice.project_id) ?? [];
    current.push(invoice);
    fundingInvoicesByProjectId.set(invoice.project_id, current);
  }

  const campaignsState = classifyRead(reads, "the engagement campaigns for this cycle", campaignsResult);

  /*
    NOWHERE TO COMMENT. The public plan page tells residents review is open and
    then looks for a comment page. When it finds none, staff are told here. Both
    the question and the answer come from the same helpers the public page uses,
    so the two cannot disagree. A failed read is not "none": it gives no warning
    and is disclosed with the page's other failed reads.
  */
  const commentPlaceNow = new Date();
  const commentPlaceRead = publicPlanInvitesComments({
    status: cycle.status,
    openAt: cycle.public_review_open_at,
    closeAt: cycle.public_review_close_at,
    now: commentPlaceNow,
  })
    ? await loadPublicCommentLinks(supabase as unknown as PublicCommentLinkSupabaseLike, {
        cycleId: cycle.id,
        workspaceId: cycle.workspace_id,
        now: commentPlaceNow,
      })
    : null;
  const residentsHaveNowhereToComment =
    commentPlaceRead !== null &&
    !reads.check("where residents can comment on this plan", commentPlaceRead.result) &&
    campaignsState !== "failed" &&
    commentPlaceRead.links.length === 0;
  const engagementCampaigns = campaignsResult.error
    ? []
    : ((campaignsResult.data ?? []) as EngagementCampaignRow[]).map((campaign) => ({
        ...campaign,
        project: Array.isArray(campaign.projects) ? (campaign.projects[0] ?? null) : campaign.projects,
      }));
  const engagementCampaignIds = engagementCampaigns.map((campaign) => campaign.id);
  // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
  const engagementItemsResult = await readEveryCampaignItem<EngagementItemSummaryRow>(
    supabase,
    engagementCampaignIds,
    CAMPAIGN_ITEM_SUMMARY_COLUMNS
  );
  const engagementItemsState = classifyRead(reads, "public comments on this cycle", engagementItemsResult);
  const engagementItems = engagementItemsResult.error
    ? []
    : ((engagementItemsResult.data ?? []) as EngagementItemSummaryRow[]);

  const packetReportsState = classifyRead(reads, "the board packet records for this cycle", packetReportsResult);
  const packetReports = packetReportsResult.error ? [] : ((packetReportsResult.data ?? []) as RtpPacketReportRow[]);
  const packetReportIds = packetReports.map((report) => report.id);
  const packetArtifactsResult = packetReportIds.length
    ? await supabase
        .from("report_artifacts")
        .select("report_id, generated_at, metadata_json")
        .in("report_id", packetReportIds)
        .order("generated_at", { ascending: false })
    : { data: [], error: null };
  const packetArtifactsState = classifyRead(reads, "the generated packet artifacts", packetArtifactsResult);
  const packetArtifactsData = packetArtifactsResult.error ? [] : packetArtifactsResult.data;
  const latestArtifactByReportId = new Map<string, ReportArtifactRow>();
  for (const artifact of (packetArtifactsData ?? []) as ReportArtifactRow[]) {
    if (!latestArtifactByReportId.has(artifact.report_id)) {
      latestArtifactByReportId.set(artifact.report_id, artifact);
    }
  }
  const packetReportsWithComparison = packetReports.map((report) => ({
    ...report,
    comparisonDigest: describeComparisonSnapshotAggregate(
      parseStoredComparisonSnapshotAggregate(
        latestArtifactByReportId.get(report.id)?.metadata_json ?? null
      )
    ),
    generatedAt: latestArtifactByReportId.get(report.id)?.generated_at ?? null,
  }));

  const campaignsByChapterId = new Map<string, Array<(typeof engagementCampaigns)[number]>>();
  const cycleLevelCampaigns: Array<(typeof engagementCampaigns)[number]> = [];
  for (const campaign of engagementCampaigns) {
    if (campaign.rtp_cycle_chapter_id) {
      const current = campaignsByChapterId.get(campaign.rtp_cycle_chapter_id) ?? [];
      current.push(campaign);
      campaignsByChapterId.set(campaign.rtp_cycle_chapter_id, current);
    } else {
      cycleLevelCampaigns.push(campaign);
    }
  }

  const engagementSummary = summarizeEngagementItems([], engagementItems);
  const generatedPacketCount = packetReportsWithComparison.filter((report) => Boolean(report.generatedAt)).length;

  // Which of the public-review numbers below are answers and which are only the
  // shape of a failed query. `generatedPacketCount` is derived from the packet
  // ARTIFACT read as well as the packet record read, so both invalidate it.
  const packetRecordsUnavailable = packetReportsState === "failed" || packetArtifactsState === "failed";
  // The comment counts are filtered by campaign id, so a failed CAMPAIGN read
  // leaves the item query nothing to ask for: it then succeeds and answers
  // "none", which is true about the query and false about the cycle.
  const commentCountsUnavailable = engagementItemsState === "failed" || campaignsState === "failed";
  // The recommendations are computed from the same reads, and they are phrased
  // as instructions ("Create one whole-cycle engagement campaign…"). Acting on
  // one that a failed read produced creates a duplicate of a record that is
  // already there, which is worse than a wrong number.
  // `commentCountsUnavailable` already covers a failed campaign read — the
  // compiler proves the extra clause unreachable, which is the honest signal
  // that the campaign read is what makes the comment counts unanswerable.
  const publicReviewInputsUnavailable = packetRecordsUnavailable || commentCountsUnavailable;

  const readiness = buildRtpCycleReadiness({
    geographyLabel: cycle.geography_label,
    horizonStartYear: cycle.horizon_start_year,
    horizonEndYear: cycle.horizon_end_year,
    adoptionTargetDate: cycle.adoption_target_date,
    publicReviewOpenAt: cycle.public_review_open_at,
    publicReviewCloseAt: cycle.public_review_close_at,
  });
  const workflow = buildRtpCycleWorkflowSummary({ status: cycle.status, readiness });
  const publicReviewSummary = buildRtpPublicReviewSummary({
    status: cycle.status,
    publicReviewOpenAt: cycle.public_review_open_at,
    publicReviewCloseAt: cycle.public_review_close_at,
    cycleLevelCampaignCount: cycleLevelCampaigns.length,
    chapterCampaignCount: engagementCampaigns.length - cycleLevelCampaigns.length,
    // A failed packet read is NOT "no packets": counting it as zero would have
    // this card tell a cycle that already has a generated packet to create one.
    packets: packetRecordsUnavailable
      ? { examined: false }
      : {
          examined: true,
          recordCount: packetReportsWithComparison.length,
          generatedCount: generatedPacketCount,
        },
    pendingCommentCount: engagementSummary.moderationQueue.pendingCount,
    approvedCommentCount: engagementSummary.moderationQueue.approvedCount,
    readyCommentCount: engagementSummary.moderationQueue.readyForHandoffCount,
  });

  // What the public said about this plan and what the agency said back. The
  // loader deliberately does NOT swallow its errors, so the read state is
  // threaded through rather than collapsed — a caller that ignored it would
  // publish a failed read as "no comment was received".
  const commentResponseLoad = await loadRtpCommentResponseRecord(
    supabase as unknown as RtpCommentResponseSupabaseLike,
    cycle.id
  );
  classifyRead(reads, "the consultations attached to this plan", commentResponseLoad.results.campaigns);
  classifyRead(reads, "the public comments on this plan", commentResponseLoad.results.comments);
  classifyRead(reads, "the agency's responses to public comments", commentResponseLoad.results.responses);
  const commentResponseSummary = buildRtpCommentResponseRecord({
    campaigns: commentResponseLoad.campaigns,
    comments: commentResponseLoad.comments,
    responses: commentResponseLoad.responses,
    unreadable: rtpCommentResponseUnreadableFrom(commentResponseLoad.results),
  });

  // Which body of law this workspace may cite for its priorities. Loaded from
  // the workspace's home geography — never assumed — so a plan outside
  // California stops publishing California statutes as its policy basis.
  const priorityFramework = await loadRtpPriorityFrameworkBinding(
    supabase as unknown as RtpPriorityFrameworkQuerySupabaseLike,
    membership.workspace_id
  );
  reads.check("the policy framework for this workspace", priorityFramework.result);

  const projectLinksWithFunding = projectLinks
    .map((link) => ({
      ...link,
      fundingStack: buildProjectFundingStackSummary(
        fundingProfileByProjectId.get(link.project_id) ?? null,
        fundingAwardsByProjectId.get(link.project_id) ?? [],
        fundingOpportunitiesByProjectId.get(link.project_id) ?? [],
        fundingInvoicesByProjectId.get(link.project_id) ?? []
      ),
      priority: buildRtpPriorityRationale(link.priority_scores ?? {}, priorityFramework.binding.criteria),
    }))
    // Only complete assessments are ranked. Incomplete entries retain their source order.
    .sort((a, b) => compareRtpPriorityAssessments(a.priority.summary, b.priority.summary));

  const portfolioPriority = buildPortfolioPriorityNarrative(
    projectLinks.map((link) => link.priority_scores ?? {}),
    priorityFramework.binding.criteria
  );
  const priorityFrameworkDisclosure = describeRtpPriorityFrameworkBinding(priorityFramework.binding);

  const fiscalReadFailed =
    horizonBandsState === "failed" || financialAssumptionsState === "failed" || projectLinksState === "failed";

  const fundedProjectCount = projectLinksWithFunding.filter((link) => link.fundingStack.status === "funded").length;
  const likelyCoveredProjectCount = projectLinksWithFunding.filter(
    (link) => link.fundingStack.status !== "funded" && link.fundingStack.pipelineStatus === "likely_covered"
  ).length;
  const unfundedProjectCount = projectLinksWithFunding.filter(
    (link) => link.fundingStack.pipelineStatus === "unfunded" || link.fundingStack.pipelineStatus === "partially_covered"
  ).length;
  const needNotSetProjectCount = projectLinksWithFunding.filter(
    (link) => !link.fundingStack.comparableFunding && !link.fundingStack.hasTargetNeed
  ).length;
  const paidReimbursementTotal = projectLinksWithFunding.reduce(
    (sum, link) => sum + link.fundingStack.paidReimbursementAmount,
    0
  );
  const outstandingReimbursementTotal = projectLinksWithFunding.reduce(
    (sum, link) => sum + link.fundingStack.outstandingReimbursementAmount,
    0
  );
  const uninvoicedAwardTotal = projectLinksWithFunding.reduce(
    (sum, link) => sum + link.fundingStack.uninvoicedAwardAmount,
    0
  );

  const scenarioComparisonSummary = linkedProjectIds.length
    ? await loadScenarioComparisonSummaryForProjects({
        supabase,
        projectIds: linkedProjectIds,
      })
    : { rows: [], scenarioSetProjectMap: new Map<string, string>(), error: null };
  const scenarioComparisonState = classifyRead(
    reads,
    "scenario comparisons for the linked projects",
    scenarioComparisonSummary
  );
  const scenarioComparisonRows = scenarioComparisonSummary.rows;
  const scenarioComparisonIndicatorCount = new Set(scenarioComparisonRows.map((row) => row.indicator_key)).size;
  const scenarioComparisonReadyCount = totalReadySnapshotCount(scenarioComparisonRows);

  const chapterReadyForReviewCount = chapters.filter((chapter) => chapter.status === "ready_for_review").length;
  const chapterCompleteCount = chapters.filter((chapter) => chapter.status === "complete").length;
  const requiredChapterCount = chapters.filter((chapter) => chapter.required).length;
  const requiredChapterReadyForReviewCount = chapters.filter((chapter) => chapter.required && chapter.status === "ready_for_review").length;
  const requiredChapterCompleteCount = chapters.filter((chapter) => chapter.required && chapter.status === "complete").length;
  const adoptionRecordProof = buildRtpAdoptionRecordProofSummary({
    status: cycle.status,
    adoptionTargetDate: cycle.adoption_target_date,
    publicReviewOpenAt: cycle.public_review_open_at,
    publicReviewCloseAt: cycle.public_review_close_at,
    requiredChapterCount,
    requiredChaptersReadyForReviewCount: requiredChapterReadyForReviewCount,
    requiredChaptersCompleteCount: requiredChapterCompleteCount,
    packetRecordCount: packetReportsWithComparison.length,
    generatedPacketCount,
    calendar,
  });

  const cycleTabs = buildRtpCycleTabs({
    overview: { packetReports: packetReportsState === "failed", packetArtifacts: packetArtifactsState === "failed" },
    projects: { links: projectLinksState === "failed" },
    financial: { horizonBands: horizonBandsState === "failed", assumptions: financialAssumptionsState === "failed", measures: performanceMeasuresState === "failed" },
    document: { chapters: chaptersState === "failed" },
    comments: { campaigns: campaignsState === "failed", items: engagementItemsState === "failed" },
  });

  const activeTab = resolvePageTab(cycleTabs, resolvedSearchParams[PAGE_TAB_QUERY_KEY], "overview");

  return (
    <section className="module-page grid-cols-1">
      <CartographicSurfaceWide />

      <RecordHubHeader
        parentHref="/rtp"
        parentLabel="Regional plan (RTP)"
        title={cycle.title}
        status={
          <>
            <StatusBadge tone={rtpCycleStatusTone(cycle.status)}>{formatRtpCycleStatusLabel(cycle.status)}</StatusBadge>
            <StatusBadge tone={readiness.tone}>{readiness.label}</StatusBadge>
          </>
        }
        description={
          cycle.summary?.trim() ||
          "No cycle summary yet. Add the planning scope, board posture, and intended public-facing narrative for this update."
        }
      />

      {/*
        Disclosed, not logged. This is an internal page, so the database's own
        message is shown — an operator can act on it, and without it the notice
        only says something is wrong. The point of the sentence is that the empty
        lists and zero counts below are NOT findings about this cycle.
      */}
      {reads.any ? (
        <StateBlock
          tone="danger"
          title="Partial cycle data unavailable"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      ) : null}

      {fundingSchemaPending ? (
        <StateBlock
          tone="warning"
          title="Funding records unavailable"
          description="Part of the linked-project funding record is pending a database update. Funding posture is unavailable. Empty lists and zero totals below are not findings about this cycle."
        />
      ) : null}

      {canWritePlans ? null : (
        <p className="text-sm text-muted-foreground">You can view this plan but not change it.</p>
      )}

      <WorkspaceTimeZoneNote
        calendar={calendar}
        canSet={canAccessWorkspaceAction("workspace.configure", membership.role)}
      />

      {residentsHaveNowhereToComment ? (
        <StateBlock
          tone="warning"
          title="Residents have nowhere to comment online"
          description="Public review is open, but no campaign for this plan is taking comments."
          action={
            activeTab === "comments" ? undefined : (
              <Link href={`/rtp/${cycle.id}?${PAGE_TAB_QUERY_KEY}=comments`} className="module-inline-action">
                Open Comments
              </Link>
            )
          }
        />
      ) : null}

      <PageTabNav tabs={cycleTabs} activeKey={activeTab} basePath={`/rtp/${cycle.id}`} searchParams={resolvedSearchParams} ariaLabel="RTP cycle sections" />

      <PageTabPanel tabKey="overview" active={activeTab === "overview"} className="mt-6 space-y-4">
        <RtpCycleOverviewSummary
          chaptersState={chaptersState}
          chapterCount={chapters.length}
          chapterReadyForReviewCount={chapterReadyForReviewCount}
          chapterCompleteCount={chapterCompleteCount}
          projectLinksState={projectLinksState}
          projectLinkCount={projectLinks.length}
          fundingReadFailed={fundingReadFailed}
          fundedProjectCount={fundedProjectCount}
          likelyCoveredProjectCount={likelyCoveredProjectCount}
          unfundedProjectCount={unfundedProjectCount}
          needNotSetProjectCount={needNotSetProjectCount}
          scenarioComparisonState={scenarioComparisonState}
          scenarioComparisonIndicatorCount={scenarioComparisonIndicatorCount}
          scenarioComparisonReadyCount={scenarioComparisonReadyCount}
          workflow={workflow}
          cycle={cycle}
          calendar={calendar}
        />

        {canWritePlans ? (
          <>
            <RtpCycleDetailsEditor
              rtpCycleId={cycle.id}
              initialTitle={cycle.title}
              initialGeographyLabel={cycle.geography_label}
              initialHorizonStartYear={cycle.horizon_start_year}
              initialHorizonEndYear={cycle.horizon_end_year}
              initialAdoptionTargetDate={cycle.adoption_target_date}
              initialPublicReviewOpenAt={cycle.public_review_open_at}
              initialPublicReviewCloseAt={cycle.public_review_close_at}
              initialSummary={cycle.summary}
              initialAnchorLatitude={toOptionalNumber(cycle.anchor_latitude)}
              initialAnchorLongitude={toOptionalNumber(cycle.anchor_longitude)}
              timeZone={timeZone}
            />

            <RtpCyclePhaseControls
              cycle={{ id: cycle.id, status: cycle.status }}
              linkedPacketReports={packetReports.map((report) => ({ id: report.id, title: report.title }))}
            />
          </>
        ) : null}

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Reports and downloads</h2>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-amber-500/12 text-amber-700 dark:text-amber-300">
              <FileStack className="h-5 w-5" />
            </span>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {canAccessWorkspaceAction("reports.write", membership.role) ? (
              <RtpReportCreator
                rtpCycleId={cycle.id}
                defaultTitle={`${cycle.title} Board / Binder`}
                cycleStatus={cycle.status}
                modelingCountyRunId={defaultModelingCountyRunId}
              />
            ) : null}
            <Link href={`/rtp/${cycle.id}/document`} className="module-inline-action">
              Open plan document
            </Link>
            <Link href={`/api/rtp-cycles/${cycle.id}/export?format=html`} target="_blank" className="module-inline-action">
              Open printable page
            </Link>
            <Link href={`/api/rtp-cycles/${cycle.id}/export?format=pdf`} target="_blank" className="module-inline-action">
              Open PDF
            </Link>
          </div>

          {packetReportsWithComparison.length > 0 ? (
            <div className="mt-4 space-y-3 rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-4">
              <div>
                <p className="text-label font-semibold text-muted-foreground">
                  Board reports
                </p>
              </div>
              <div className="space-y-2">
                {packetReportsWithComparison.map((report) => (
                  <Link
                    key={report.id}
                    href={`/reports/${report.id}`}
                    className="block rounded-xl border border-border/70 bg-background px-3 py-3 transition hover:border-primary/35"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-foreground">{report.title}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {report.generatedAt
                            ? `Last generated ${formatWorkspaceTime(report.generatedAt, calendar)}`
                            : `Report updated ${formatWorkspaceTime(report.updated_at, calendar)}`}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {report.comparisonDigest ? (
                          <StatusBadge tone="info">Includes scenario comparisons</StatusBadge>
                        ) : (
                          <StatusBadge tone="neutral">No scenario comparisons</StatusBadge>
                        )}
                      </div>
                    </div>
                    {report.comparisonDigest ? (
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        {report.comparisonDigest.headline} · {report.comparisonDigest.detail}
                      </p>
                    ) : null}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </article>
      </PageTabPanel>

      <PageTabPanel tabKey="projects" active={activeTab === "projects"} className="mt-6 space-y-4">
        {/* The map reads its own projects, so a changed list needs a new one. */}
        <RtpCycleProjectMap key={projectLinks.length} rtpCycleId={cycle.id} />

        <RtpProgrammeLists
          cycleId={cycle.id}
          entries={projectLinksWithFunding.map((link) => ({
            id: link.id,
            portfolioRole: link.portfolio_role,
            horizonBandId: link.horizon_band_id,
            estimatedCost: link.estimated_cost,
            costBasisYear: link.cost_basis_year,
            priorityRationale: link.priority_rationale,
            project: link.project
              ? {
                  id: link.project.id,
                  name: link.project.name,
                  status: link.project.status,
                  summary: link.project.summary,
                }
              : null,
            priority: link.priority,
            funding: {
              comparableFunding: link.fundingStack.comparableFunding,
              pipelineLabel: link.fundingStack.pipelineLabel,
              pipelineStatus: link.fundingStack.pipelineStatus,
              hasTargetNeed: link.fundingStack.hasTargetNeed,
              committedFundingAmount: link.fundingStack.committedFundingAmount,
              unfundedAfterLikelyAmount: link.fundingStack.unfundedAfterLikelyAmount,
            },
          }))}
          bands={financialElement.bands}
          readFailed={projectLinksState === "failed"}
          fundingReadFailed={fundingReadFailed}
          canAddProjects={(addableProjects?.projects.length ?? 0) > 0}
          addProjects={
            addableProjects ? (
              <RtpAddProjects
                rtpCycleId={cycle.id}
                projects={addableProjects.projects}
                workspaceProjectCount={addableProjects.workspaceProjectCount}
                bands={financialElement.bands}
                bandsLoadFailed={horizonBandsState === "failed"}
                loadFailed={Boolean(addableProjects.error)}
                adopted={cycle.status === "adopted"}
              />
            ) : null
          }
        />

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Cycle-linked projects</h2>
              <p className="module-section-description">
                The RTP chapter workflow and project portfolio now sit under the same cycle record, with real funding posture pulled from project funding profiles and awards.
              </p>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
              <FolderKanban className="h-5 w-5" />
            </span>
          </div>

          <div className="space-y-3">
          {projectLinksState === "failed" ? (
            <StateBlock
              tone="danger"
              title="Linked projects unavailable"
              description="The projects attached to this cycle could not be loaded, so none are listed and the funding posture above is unavailable. This is not a finding that the cycle has no portfolio. Do not re-attach projects on the strength of this page."
            />
          ) : projectLinks.length === 0 ? (
            <EmptyState
              title="No linked projects yet"
              description="No projects are in this plan yet."
            />
          ) : (
            <div className="space-y-3">
              {portfolioPriority.projectCount > 0 ? (
                <div className="rounded-[0.5rem] border border-border/60 bg-muted/25 px-4 py-3 text-sm">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Portfolio assessment coverage
                  </p>
                  <p className="mt-1 text-muted-foreground">{portfolioPriority.narrative}</p>
                </div>
              ) : null}
              {fundingReadFailed ? (
                <StateBlock
                  tone="warning"
                  title="Project funding summary unavailable"
                  description="Funding counts and reimbursement totals are unavailable because part of the linked-project funding record could not be read."
                />
              ) : (
                <>
                  <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-3">
                    <div className="module-metric-card">
                      <p className="module-metric-label">Funded</p>
                      <p className="module-metric-value text-sm">{fundedProjectCount}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Committed awards meet target need.</p>
                    </div>
                    <div className="module-metric-card">
                      <p className="module-metric-label">Likely covered</p>
                      <p className="module-metric-value text-sm">{likelyCoveredProjectCount}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Pursued opportunities appear able to close the remaining gap.</p>
                    </div>
                    <div className="module-metric-card">
                      <p className="module-metric-label">Still unfunded</p>
                      <p className="module-metric-value text-sm">{unfundedProjectCount}</p>
                      <p className="mt-1 text-xs text-muted-foreground">A real gap remains even after committed and likely funding.</p>
                    </div>
                    <div className="module-metric-card">
                      <p className="module-metric-label">Paid reimbursements</p>
                      <p className="module-metric-value text-sm">{formatMoney(paidReimbursementTotal, { precision: "whole" })}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Linked award invoices already marked paid.</p>
                    </div>
                    <div className="module-metric-card">
                      <p className="module-metric-label">Outstanding requests</p>
                      <p className="module-metric-value text-sm">{formatMoney(outstandingReimbursementTotal, { precision: "whole" })}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Submitted or approved requests still awaiting payment.</p>
                    </div>
                    <div className="module-metric-card">
                      <p className="module-metric-label">Uninvoiced awards</p>
                      <p className="module-metric-value text-sm">{formatMoney(uninvoicedAwardTotal, { precision: "whole" })}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Committed award dollars not yet tied to linked invoice requests.</p>
                    </div>
                  </div>

                  {/*
                    THE RECONCILIATION DISCLOSURE. The three reimbursement cards
                    above restate the SAME `billing_invoice_records` the invoicing
                    register renders to the cent. Rounding them to the dollar is
                    the right call for a plan summary, but a planner reconciling a
                    draw against the plan and finding two different numbers for one
                    fact has no way to tell which is the rounding. So the surface
                    says that it rounds, once, beside the figures, and names where
                    the exact figure lives. Do not delete this line while those
                    cards round.
                  */}
                  <p className="text-xs text-muted-foreground">{ROUNDED_MONEY_NOTE_RECONCILES_TO_LEDGER}</p>
                </>
              )}

              <p className="text-xs text-muted-foreground">
                {/*
                  The per-project cards that used to live here moved to the
                  "Project lists" section in the wide column, where they are
                  grouped by period and carry their programmed cost. Two lists
                  of the same projects, one of them without costs, is how a
                  planner ends up reading the wrong one.
                */}
                {projectLinksWithFunding.length} project{projectLinksWithFunding.length === 1 ? "" : "s"} in
                this plan. The full lists, grouped by period with their costs, are in “What this plan
                commits to, and when”.
              </p>
            </div>
          )}
          {/*
            The policy-basis disclosure describes the CYCLE, not its project
            list, so it sits OUTSIDE the ternary above rather than inside its
            third branch — a failed links read must not take the disclosure
            down with it. The publish control was hoisted out of that same
            branch for the same reason and has since moved further, to the
            Document tab; the reasoning is recorded at its new site.
          */}
          <div className="rounded-[0.5rem] border border-border/60 bg-muted/30 px-4 py-3 text-sm">
            <p className="text-xs font-semibold text-muted-foreground">
              {priorityFrameworkDisclosure.headline}
            </p>
            <p className="mt-1 text-muted-foreground">{priorityFrameworkDisclosure.detail}</p>
            {priorityFrameworkDisclosure.action ? (
              <p className="mt-1 text-muted-foreground">{priorityFrameworkDisclosure.action}</p>
            ) : null}
          </div>
          </div>
        </article>
      </PageTabPanel>

      <PageTabPanel tabKey="financial" active={activeTab === "financial"} className="mt-6 space-y-4">
        <RtpFinancialElementSection
          rtpCycleId={cycle.id}
          cycleHorizonStartYear={cycle.horizon_start_year}
          cycleHorizonEndYear={cycle.horizon_end_year}
          cycleFinancialBasisYear={cycle.financial_basis_year}
          annualInflationRate={cycle.annual_inflation_rate}
          projects={projectLinks.map((link) => ({
            linkId: link.id,
            projectId: link.project_id,
            projectName: link.project?.name ?? null,
            portfolioRole: link.portfolio_role,
            horizonBandId: link.horizon_band_id,
            estimatedCost: link.estimated_cost,
            costBasisYear: link.cost_basis_year,
          }))}
          readFailed={fiscalReadFailed}
          bands={financialElement.bands}
          lines={financialElement.lines}
          measures={financialElement.measures}
          measuresReadFailed={performanceMeasuresState === "failed"}
          canWrite={canWritePlans}
          lineTranscriptions={transcriptionsByRowId}
          measureTranscriptions={transcriptionsByRowId}
        />
      </PageTabPanel>

      <PageTabPanel tabKey="document" active={activeTab === "document"} className="mt-6 space-y-4">
        {/*
          PUBLISHING THE DRAFT LIVES WITH THE DOCUMENT.

          This control was deliberately hoisted out of the project-list ternary
          it started in, because a cycle with drafted chapters and no projects
          linked yet — exactly the cycle a public draft review needs — had no
          way to be published at all, and a failed links read hid the control
          too. Tabbing the page reintroduced the same fault in a new shape: the
          control was still inside the Projects panel, so it was reachable only
          from the tab whose content it has nothing to do with. That reasoning
          now argues for the Document tab, which is where a planner goes to put
          a draft plan in front of the public, and where nothing about the
          projects read can hide it.
        */}
        <RtpPublicShareControls
          rtpCycleId={cycle.id}
          initialEnabled={cycle.public_share_enabled ?? false}
          initialToken={cycle.public_share_token ?? null}
          canWrite={canWritePlans}
        />

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Chapters</h2>
              <p className="module-section-description">Each chapter has a status, a working summary and guidance.</p>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/12 text-sky-700 dark:text-sky-300">
              <FileStack className="h-5 w-5" />
            </span>
          </div>

          {chaptersState === "failed" ? (
            <StateBlock
              tone="danger"
              title="Chapters unavailable"
              description="The chapters of this cycle could not be loaded, so none are shown. This is not the same as the cycle having no chapters. Nothing here should be read as evidence that the shell is missing or that work was lost."
            />
          ) : chapters.length === 0 ? (
            <EmptyState
              title="No chapters yet"
              description="This cycle has no chapters. A database update on this installation adds them; ask whoever runs OpenPlan here."
            />
          ) : (
            <div className="space-y-4">
              {chapters.map((chapter) => {
                const chapterCampaigns = campaignsByChapterId.get(chapter.id) ?? [];
                return (
                  <article key={chapter.id} className="module-row-card gap-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-base font-semibold tracking-tight">{chapter.title}</h3>
                          <StatusBadge tone={rtpChapterStatusTone(chapter.status)}>
                            {formatRtpChapterStatusLabel(chapter.status)}
                          </StatusBadge>
                          <span className="module-record-chip"><span>Section</span><strong>{titleizeRtpValue(chapter.section_type)}</strong></span>
                        </div>
                        <p className="mt-1 text-label text-muted-foreground">{chapter.required ? "Required" : "Optional"} · {chapterCampaigns.length} campaign{chapterCampaigns.length === 1 ? "" : "s"}</p>
                        <p className="mt-1 text-sm text-muted-foreground">{chapter.guidance?.trim() || "No guidance yet."}</p>
                      </div>
                      <div className="text-right text-xs text-muted-foreground">
                        <div>Updated {formatWorkspaceTime(chapter.updated_at, calendar)}</div>
                        <div>Key {chapter.chapter_key}</div>
                      </div>
                    </div>

                    <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-3">
                      <h4 className="min-w-0 break-words [overflow-wrap:anywhere] text-label font-semibold text-muted-foreground">Chapter status</h4>
                      <p className="mt-2 text-sm text-muted-foreground">
                        {chapter.summary?.trim() || "No summary yet."}
                      </p>
                    </div>

                    <div className="rounded-[0.5rem] border border-border/70 bg-background px-4 py-3">
                      <h4 className="min-w-0 break-words [overflow-wrap:anywhere] text-label font-semibold text-muted-foreground">Draft content</h4>
                      {chapter.content_markdown?.trim() ? (
                        <div
                          className="chapter-markdown mt-2 text-sm text-muted-foreground"
                          dangerouslySetInnerHTML={{
                            __html: renderChapterMarkdownToHtml(chapter.content_markdown, 4),
                          }}
                        />
                      ) : (
                        <p className="mt-2 text-sm text-muted-foreground">No text yet.</p>
                      )}
                    </div>

                    {chapterCampaigns.length > 0 ? (
                      <div className="space-y-2 rounded-[0.5rem] border border-border/70 bg-background px-4 py-3">
                        <h4 className="min-w-0 break-words [overflow-wrap:anywhere] text-label font-semibold text-muted-foreground">Public engagement for this chapter</h4>
                        {chapterCampaigns.map((campaign) => (
                          <div key={campaign.id} className="rounded-xl border border-border/70 bg-muted/20 px-3 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link href={`/engagement/${campaign.id}`} className="text-sm font-semibold tracking-tight hover:text-foreground/80">
                                {campaign.title}
                              </Link>
                              <StatusBadge tone={engagementStatusTone(campaign.status)}>{titleizeEngagementValue(campaign.status)}</StatusBadge>
                              <StatusBadge tone="neutral">{titleizeEngagementValue(campaign.engagement_type)}</StatusBadge>
                            </div>
                            <p className="mt-1 text-sm text-muted-foreground">
                              {campaign.summary?.trim() || "No campaign summary yet."}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {String(chapter.id).startsWith("template-") || !canWritePlans ? null : (
                      <RtpChapterControls
                        rtpCycleId={cycle.id}
                        userId={user.id}
                        chapter={{
                          id: chapter.id,
                          title: chapter.title,
                          status: chapter.status,
                          guidance: chapter.guidance,
                          summary: chapter.summary,
                          contentMarkdown: chapter.content_markdown,
                          updatedAt: chapter.updated_at,
                        }}
                      />
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </article>
      </PageTabPanel>

      <PageTabPanel tabKey="comments" active={activeTab === "comments"} className="mt-6 space-y-4">
        <RtpCommentResponseSection summary={commentResponseSummary} />

        {canAccessWorkspaceAction("engagement.write", membership.role) ? (
          <RtpEngagementCampaignCreator
            rtpCycleId={cycle.id}
            chapterOptions={chapters
              .filter((chapter) => !String(chapter.id).startsWith("template-"))
              .map((chapter) => ({ id: chapter.id, title: chapter.title }))}
          />
        ) : null}

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Comment-response records</h2>
              <p className="module-section-description">
                Keep the RTP packet, planwide review target, and moderated public input tied to the same cycle before board closeout.
              </p>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-amber-500/12 text-amber-700 dark:text-amber-300">
              <MessageSquare className="h-5 w-5" />
            </span>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <StatusBadge tone={publicReviewSummary.tone}>{publicReviewSummary.label}</StatusBadge>
              <StatusBadge tone={rtpCycleStatusTone(cycle.status)}>{formatRtpCycleStatusLabel(cycle.status)}</StatusBadge>
            </div>

            <p className="text-sm text-muted-foreground">{publicReviewSummary.detail}</p>

            {publicReviewInputsUnavailable ? (
              <p className="rounded-[0.5rem] border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                This public-review posture, and the recommendations below it, are computed from records that could
                not be read. Do not act on a recommendation to create a campaign or a packet from this page. It may
                already exist and this page cannot currently see it.
              </p>
            ) : null}

            {/*
              The SECOND count grid on this page. The six cards in the header
              were gated against a failed read; these four were not, and they
              are the ones a planner reads during public-review closeout —
              "Pending comments 0" from a broken query is the page telling
              someone the comment record is clear.

              The comment counts depend on the CAMPAIGN read as well as their
              own: campaign ids are what the item query is filtered by, so a
              failed campaign read leaves the item query with nothing to ask
              for and it succeeds with an empty answer. A zero here would then
              be honest about the query and false about the world.
            */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="module-metric-card">
                <p className="module-metric-label">Generated packets</p>
                <p className="module-metric-value text-sm">
                  {packetRecordsUnavailable ? "—" : `${generatedPacketCount}/${packetReportsWithComparison.length}`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {packetRecordsUnavailable
                    ? "The packet records could not be read, so this is not a count of zero. A packet may already be generated."
                    : "Current rendered packet artifacts available for review and export."}
                </p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Review targets</p>
                <p className="module-metric-value text-sm">
                  {campaignsState === "failed" ? "—" : cycleLevelCampaigns.length}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {campaignsState === "failed"
                    ? "The engagement campaigns could not be read, so this is not a count of zero."
                    : `Whole-cycle campaigns, plus ${engagementCampaigns.length - cycleLevelCampaigns.length} chapter-targeted campaigns.`}
                </p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Approved comments</p>
                <p className="module-metric-value text-sm">
                  {commentCountsUnavailable ? "—" : engagementSummary.moderationQueue.readyForHandoffCount}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {commentCountsUnavailable
                    ? "Public comments could not be read, so this is not a count of zero."
                    : "Categorized items ready for packet handoff and response summary work."}
                </p>
              </div>
              <div className="module-metric-card">
                <p className="module-metric-label">Pending comments</p>
                <p className="module-metric-value text-sm">
                  {commentCountsUnavailable ? "—" : engagementSummary.moderationQueue.pendingCount}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {commentCountsUnavailable
                    ? "Public comments could not be read, so an empty moderation queue here is not a finding that nothing is waiting."
                    : "Items still waiting for operator review before packet closeout."}
                </p>
              </div>
            </div>

            <div className="rounded-[0.5rem] border border-border/70 bg-background px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-label font-semibold text-muted-foreground">
                    Adoption record proof
                  </p>
                  <p className="mt-2 text-sm font-medium">{adoptionRecordProof.label}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{adoptionRecordProof.detail}</p>
                </div>
                <div className="flex flex-col items-end gap-2 text-right">
                  <StatusBadge tone={adoptionRecordProof.tone}>{adoptionRecordProof.label}</StatusBadge>
                  <p className="text-xs text-muted-foreground">
                    {adoptionRecordProof.readyCheckCount}/{adoptionRecordProof.totalCheckCount} proof checks ready
                  </p>
                </div>
              </div>

              {/*
                These checks are computed from the chapter, packet and comment
                reads above. When one of those failed, a check reading "Needs
                operator" may only mean OpenPlan could not look — and this
                block is what a planner shows a board, so the difference has to
                be on the same screen as the verdict.
              */}
              {chaptersState === "failed" ||
              packetReportsState === "failed" ||
              packetArtifactsState === "failed" ||
              engagementItemsState === "failed" ? (
                <p className="mt-3 rounded-[0.5rem] border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  Some records these checks depend on could not be read, so a check shown as “Needs operator” may
                  only mean OpenPlan could not look. Do not treat this block as an adoption record until the notice
                  at the top of this page clears.
                </p>
              ) : null}

              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {adoptionRecordProof.checks.map((check) => (
                  <div key={check.key} className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-muted-foreground">{check.label}</p>
                      <StatusBadge tone={check.ready ? "success" : "warning"}>{check.ready ? "Ready" : "Needs operator"}</StatusBadge>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">{check.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="module-operator-list">
              {publicReviewSummary.actionItems.map((item) => (
                <div key={item} className="module-operator-item">{item}</div>
              ))}
            </div>
          </div>
        </article>

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Planwide public engagement</h2>
              <p className="module-section-description">
                Use this section for public review of the entire plan. You can also link a separate review to a specific chapter.
              </p>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-violet-500/12 text-violet-700 dark:text-violet-300">
              <MessageSquare className="h-5 w-5" />
            </span>
          </div>

          {campaignsState === "failed" ? (
            <StateBlock
              tone="danger"
              title="Engagement campaigns unavailable"
              description="The campaigns attached to this cycle could not be loaded, so none are listed here or against the chapters above. This is not a finding that no public review target exists. Creating a second one from this page would duplicate it."
            />
          ) : cycleLevelCampaigns.length === 0 ? (
            <EmptyState
              title="No whole-cycle campaigns yet"
              description={
                canWritePlans
                  ? "Create one above if you want a planwide comment or review target for this RTP update."
                  : undefined
              }
            />
          ) : (
            <div className="space-y-3">
              {cycleLevelCampaigns.map((campaign) => (
                <article key={campaign.id} className="module-row-card gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={engagementStatusTone(campaign.status)}>{titleizeEngagementValue(campaign.status)}</StatusBadge>
                    <StatusBadge tone="neutral">{titleizeEngagementValue(campaign.engagement_type)}</StatusBadge>
                  </div>
                  <div>
                    <Link href={`/engagement/${campaign.id}`} className="text-sm font-semibold tracking-tight hover:text-foreground/80">
                      {campaign.title}
                    </Link>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {campaign.summary?.trim() || "No campaign summary yet."}
                    </p>
                  </div>
                  {campaign.project ? (
                    <p className="text-xs text-muted-foreground">Linked project: {campaign.project.name}</p>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </article>
      </PageTabPanel>

    </section>
  );
}
