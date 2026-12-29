import { redirect } from "next/navigation";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { roundCurrencyAmount } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary, countPossibleGaps } from "@/lib/projects/funding";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import {
  getReportNavigationHref,
  getRtpPacketPresetAlignment,
} from "@/lib/reports/catalog";
import { buildProjectGrantModelingEvidenceByProjectId } from "@/lib/grants/modeling-evidence";
import { loadNewestReportArtifacts } from "@/lib/reports/newest-artifact";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import {
  buildRtpCycleReadiness,
  buildRtpCycleWorkflowSummary,
  summarizeRtpPortfolioRoles,
} from "@/lib/rtp/catalog";
import { loadReportPacketFreshness, UNASSESSED_PACKET_FRESHNESS } from "@/lib/reports/packet-freshness-loader";
import { isPacketFreshnessLabel, PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import {
  loadCurrentWorkspaceMembership,
} from "@/lib/workspaces/current";
import { RtpCycleCreator } from "@/components/rtp/rtp-cycle-creator";
import { RtpRegistryOverview } from "./_components/rtp-registry-overview";
import { RtpCycleRegistryTable } from "./_components/rtp-cycle-registry-table";
import {
  BOARD_PACKET_FILTERS,
  boardPacketState,
  PLAN_STAGE_FILTERS,
  readFilter,
} from "./_components/_helpers";
import type { PacketAttention, RtpPacketReportRow } from "./_components/_types";
import { moduleMetadata } from "@/lib/ui/page-title";
import { countPlanCopiedText, groupByProject, readPlanFunding, readPlanProjectLinks } from "@/lib/rtp/plan-reads";
import { PUBLIC_COMMENT_CAMPAIGN_COLUMNS, type CampaignRow } from "@/lib/engagement/public-comment-link";
import { getPublicPortalState } from "@/lib/engagement/public-portal";
import { planReviewNow } from "@/lib/rtp/catalog";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";

export const metadata = moduleMetadata("Regional plan (RTP)");

type RtpPageSearchParams = Promise<{
  status?: string;
  packet?: string;
  archived?: string;
}>;

type RtpCycleRow = {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  geography_label: string | null;
  horizon_start_year: number | null;
  horizon_end_year: number | null;
  adoption_target_date: string | null;
  public_review_open_at: string | null;
  public_review_close_at: string | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
};

type ProjectRtpLinkRow = {
  id: string;
  project_id: string;
  rtp_cycle_id: string;
  portfolio_role: string;
};

type ReportSectionRow = {
  id: string;
  report_id: string;
  section_key: string;
  enabled: boolean;
  sort_order: number;
};

type ProjectReportRow = {
  id: string;
  project_id: string;
  title: string;
  updated_at: string;
  generated_at: string | null;
  latest_artifact_kind: string | null;
};

type ModelingClaimDecisionDefaultRow = {
  county_run_id: string | null;
};

/**
 * Classify first, collect what is left. `pending_schema` is a deployment that
 * has not run a migration — already classified, with its own fallback — so it
 * stays out of the failure log. Every other error is collected, because each of
 * these reads ends up as a number on the registry board and a zero from a
 * broken query is indistinguishable from a zero that is true.
 */
function classifyRead(
  reads: ReadFailureLog,
  label: string,
  result: { error?: { message?: string | null } | null } | null | undefined
): "ok" | "pending_schema" | "failed" {
  if (looksLikePendingSchema(result?.error?.message)) return "pending_schema";
  return reads.check(label, result) ? "failed" : "ok";
}

/** The failed reads, listed in a sentence. See the disclosure block for why this
 *  page composes its own notice instead of using `ReadFailureLog.describe()`. */
function listFailedReadLabels(reads: ReadFailureLog): string {
  const labels = reads.all.map((failure) => failure.label);
  if (labels.length <= 1) return labels[0] ?? "part of this registry";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

export default async function RtpPage({ searchParams }: { searchParams: RtpPageSearchParams }) {
  const filters = await searchParams;
  const stage = readFilter(PLAN_STAGE_FILTERS, filters.status);
  const packetFilter = readFilter(BOARD_PACKET_FILTERS, filters.packet);
  /*
    ARCHIVED PLANS ARE OFF BY DEFAULT (2026-08-11).

    A prior adopted plan lives in this registry as an ARCHIVED cycle — that is
    the whole of the vocabulary, and no fifth status was added for it: the four
    the schema has (draft, public_review, adopted, archived) already say what a
    previous plan is. What changed is the default view. An agency that loads its
    last three plan updates in to read figures out of them ends up with a
    registry where the plan they are actually writing is the fourth row down.
    They are one explicit click away, with their count beside the link, and
    `?status=archived` lists only them.
  */
  const showArchived = filters.archived === "1" || filters.status === "archived";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="RTP"
        title="Workspace membership required"
        description="RTP cycles only appear inside a workspace. You are signed in, but no workspace membership was found for this account. That is why the registry is empty here, not a missing cycle."
      />
    );
  }

  // plans.write, as the plan create route checks.
  const canCreateCycle = canAccessWorkspaceAction("plans.write", membership.role);

  const [rtpCyclesResult, defaultModelingClaimResult, calendar] = await Promise.all([
    // Scoped to the active workspace — RLS grants ALL memberships, so the
    // filter-free version merged every workspace's cycles into one registry
    // (2026-08-04: caught by the scoping guard after a hand review had
    // wrongly marked this page scoped, citing the NEIGHBORING query's .eq).
    supabase
      .from("rtp_cycles")
      .select(
        "id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year, adoption_target_date, public_review_open_at, public_review_close_at, summary, created_at, updated_at"
      )
      .eq("workspace_id", membership.workspace_id)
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

  // A read that failed may not be rendered as an answer. The page's own
  // empty state says "No regional plans yet" — a claim about the workspace that a
  // broken query cannot make, and one that would send a planner off to re-create
  // a plan update that already exists. Classify first (a pending migration has a
  // truer thing to say), then collect and disclose what is left.
  const reads = new ReadFailureLog();
  const rtpCyclesReadFailed = classifyRead(reads, "the RTP cycles in this workspace", rtpCyclesResult) === "failed";
  const rtpCyclesData = rtpCyclesResult.error ? [] : (rtpCyclesResult.data ?? []);
  classifyRead(reads, "the default modeling run for this workspace", defaultModelingClaimResult);
  const defaultModelingCountyRunId = defaultModelingClaimResult.error
    ? null
    : (((defaultModelingClaimResult.data ?? []) as ModelingClaimDecisionDefaultRow[])[0]?.county_run_id ?? null);
  const rtpCycleIds = ((rtpCyclesData ?? []) as RtpCycleRow[]).map((cycle) => cycle.id);
  const [projectRtpLinksResult, packetReportsResult, copiedTextResult, campaignRead] = await Promise.all([
    readPlanProjectLinks<ProjectRtpLinkRow>(supabase, rtpCycleIds, "id, project_id, rtp_cycle_id, portfolio_role"),
    readEveryPageByIds<RtpPacketReportRow>(
      rtpCycleIds,
      (ids, from, to) =>
        supabase
          .from("reports")
          .select("id, rtp_cycle_id, title, report_type, status, generated_at, latest_artifact_kind, updated_at")
          .in("rtp_cycle_id", ids)
          .eq("report_type", "board_packet")
          .order("updated_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      "these plans have more board packets than could be read"
    ),
    // What has been copied out of a plan DOCUMENT into each cycle: how many and
    // how many are waiting, never what any of them say.
    countPlanCopiedText(supabase, rtpCycleIds),
    readEveryPageByIds<CampaignRow>(
      (rtpCyclesData as RtpCycleRow[]).filter((plan) => plan.status === "public_review").map((plan) => plan.id),
      (ids, from, to) => supabase.from("engagement_campaigns").select(PUBLIC_COMMENT_CAMPAIGN_COLUMNS)
        .in("rtp_cycle_id", ids).eq("workspace_id", membership.workspace_id).order("id").range(from, to),
      "The campaigns for these plans could not all be read."
    ),
  ]);
  const campaignsFailed = reads.check("the public review campaigns", campaignRead);
  const campaignsByPlan = new Map<string, CampaignRow[]>();
  for (const row of campaignRead.data ?? []) {
    if (!row.rtp_cycle_id || row.workspace_id !== membership.workspace_id) continue;
    const group = campaignsByPlan.get(row.rtp_cycle_id) ?? [];
    group.push(row);
    campaignsByPlan.set(row.rtp_cycle_id, group);
  }
  const now = new Date();

  /*
    A read that FAILED leaves every cycle's transcription counts NULL, and the
    row then says the question could not be answered. Rendering zeroes would
    tell a planner nothing has been copied out of their documents, which is a
    finding this query is in no position to make.
  */
  const transcriptionReadFailed =
    classifyRead(reads, "what has been copied out of this workspace's plan documents", copiedTextResult) !== "ok";

  classifyRead(reads, "the projects linked to these cycles", projectRtpLinksResult);
  const projectRtpLinks = projectRtpLinksResult.data ?? [];
  const linkedProjectIds = projectRtpLinks.map((link) => link.project_id);

  const [funding, linkedProjectReportsResult] = await Promise.all([
    readPlanFunding(supabase, linkedProjectIds),
    readEveryPageByIds<ProjectReportRow>(
      linkedProjectIds,
      (ids, from, to) =>
        supabase
          .from("reports")
          .select("id, project_id, title, updated_at, generated_at, latest_artifact_kind")
          .in("project_id", ids)
          .order("updated_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      "the linked projects have more reports than could be read"
    ),
  ]);

  const fundingStates = [
    classifyRead(reads, "funding records for the linked projects", funding.profiles),
    classifyRead(reads, "committed awards for the linked projects", funding.awards),
    classifyRead(reads, "pursued funding for the linked projects", funding.opportunities),
    classifyRead(reads, "reimbursement invoices for the linked projects", funding.invoices),
  ];
  const fundingSchemaPending = fundingStates.includes("pending_schema");
  classifyRead(reads, "reports for the linked projects", linkedProjectReportsResult);

  const linkedProjectReports = linkedProjectReportsResult.data ?? [];
  const linkedProjectReportArtifactsResult = await loadNewestReportArtifacts(
    supabase,
    linkedProjectReports.map((report) => report.id)
  );
  classifyRead(reads, "the generated report artifacts", linkedProjectReportArtifactsResult);
  const projectGrantModelingEvidenceByProjectId = buildProjectGrantModelingEvidenceByProjectId(
    linkedProjectReports,
    linkedProjectReportArtifactsResult.data ?? []
  );

  const fundingProfileByProjectId = new Map(
    (funding.profiles.data ?? []).map((profile) => [profile.project_id, profile])
  );
  const fundingAwardsByProjectId = groupByProject(funding.awards.data);
  const fundingOpportunitiesByProjectId = groupByProject(funding.opportunities.data);
  const fundingInvoicesByProjectId = groupByProject(
    (funding.invoices.data ?? []).filter((invoice) => invoice.funding_award_id)
  );

  const fundingByProjectId = new Map([...new Set(linkedProjectIds)].map((projectId) => [
    projectId,
    buildProjectFundingStackSummary(
      fundingProfileByProjectId.get(projectId) ?? null,
      fundingAwardsByProjectId.get(projectId) ?? [],
      fundingOpportunitiesByProjectId.get(projectId) ?? [],
      fundingInvoicesByProjectId.get(projectId) ?? []
    ),
  ]));
  /** The linked projects' funding, each project once however many plans link it. */
  const fundingTotals = (links: ProjectRtpLinkRow[]) => {
    const summaries = [...new Set(links.map((link) => link.project_id))].flatMap((id) => fundingByProjectId.get(id) ?? []);
    const total = (key: "unfundedAfterLikelyAmount" | "paidReimbursementAmount" | "outstandingReimbursementAmount" | "uninvoicedAwardAmount") =>
      summaries.reduce((sum, summary) => roundCurrencyAmount(sum + summary[key]), 0);
    const { possibleGapProjectCount } = countPossibleGaps(summaries);
    return {
      linkedProjectCount: summaries.length,
      fundedProjectCount: summaries.filter((summary) => summary.status === "funded").length,
      likelyCoveredProjectCount: summaries.filter(
        (summary) => summary.status !== "funded" && summary.pipelineStatus === "likely_covered"
      ).length,
      unfundedProjectCount: summaries.filter(
        (summary) => summary.pipelineStatus === "unfunded" || summary.pipelineStatus === "partially_covered"
      ).length,
      possibleGapProjectCount,
      gapCountAtMost: possibleGapProjectCount > 0,
      unfundedAfterLikelyAmount: total("unfundedAfterLikelyAmount"),
      paidReimbursementAmount: total("paidReimbursementAmount"),
      outstandingReimbursementAmount: total("outstandingReimbursementAmount"),
      uninvoicedAwardAmount: total("uninvoicedAwardAmount"),
    };
  };

  const linksByCycleId = new Map<string, ProjectRtpLinkRow[]>();
  for (const link of projectRtpLinks) {
    const current = linksByCycleId.get(link.rtp_cycle_id) ?? [];
    current.push(link);
    linksByCycleId.set(link.rtp_cycle_id, current);
  }

  // Without this read nobody can say which plans have a packet, so the page
  // must not offer to make one: it could be a second copy.
  const packetsUnavailable =
    classifyRead(reads, "the board packet records for these cycles", packetReportsResult) !== "ok";
  const packetReports = packetReportsResult.data ?? [];
  const latestPacketReportByCycleId = new Map<string, RtpPacketReportRow>();
  for (const report of packetReports) {
    if (!latestPacketReportByCycleId.has(report.rtp_cycle_id)) {
      latestPacketReportByCycleId.set(report.rtp_cycle_id, report);
    }
  }

  const latestPacketReportIds = [...latestPacketReportByCycleId.values()].map((report) => report.id);
  const packetSectionsResult = await readEveryPageByIds<ReportSectionRow>(
    latestPacketReportIds,
    (ids, from, to) =>
      supabase
        .from("report_sections")
        .select("id, report_id, section_key, enabled, sort_order")
        .in("report_id", ids)
        .order("id", { ascending: true })
        .range(from, to),
    "these board packets have more sections than could be read"
  );

  classifyRead(reads, "the section layout of those packets", packetSectionsResult);
  const packetLoad = await loadReportPacketFreshness(supabase, {
    workspaceId: membership.workspace_id,
    reportIds: latestPacketReportIds,
  });
  classifyRead(reads, "the plan records those packets are compared with", { error: packetLoad.failures[0] });
  const packetFreshnessById = new Map(packetLoad.entries.map((entry) => [entry.reportId, entry.freshness]));
  const packetSectionsByReportId = new Map<string, ReportSectionRow[]>();
  for (const section of packetSectionsResult.data ?? []) {
    const current = packetSectionsByReportId.get(section.report_id) ?? [];
    current.push(section);
    packetSectionsByReportId.set(section.report_id, current);
  }

  const allCycles = ((rtpCyclesData ?? []) as RtpCycleRow[])
    .map((cycle) => {
      const campaigns = campaignsByPlan.get(cycle.id) ?? [];
      const cycleLinks = linksByCycleId.get(cycle.id) ?? [];
      const packetReport = latestPacketReportByCycleId.get(cycle.id) ?? null;
      const packetSectionsForReport = packetReport ? packetSectionsByReportId.get(packetReport.id) ?? [] : [];
      const readiness = buildRtpCycleReadiness({
        geographyLabel: cycle.geography_label,
        horizonStartYear: cycle.horizon_start_year,
        horizonEndYear: cycle.horizon_end_year,
        adoptionTargetDate: cycle.adoption_target_date,
        publicReviewOpenAt: cycle.public_review_open_at,
        publicReviewCloseAt: cycle.public_review_close_at,
      });
      // The packet page and the reports list ask the same loader, so all three give one answer.
      const packetFreshness = packetReport
        ? (packetFreshnessById.get(packetReport.id) ?? UNASSESSED_PACKET_FRESHNESS).label
        : null;
      // A layout that could not be read is not a changed layout. Only a layout
      // known to differ is put back to the standard one.
      const layoutChanged =
        packetReport && !packetSectionsResult.error
          ? !getRtpPacketPresetAlignment({
              cycleStatus: cycle.status,
              sections: packetSectionsForReport.map((section) => ({
                sectionKey: section.section_key,
                enabled: section.enabled,
                sortOrder: section.sort_order,
              })),
            }).aligned
          : false;
      const packetAttention: PacketAttention =
        packetFreshness === null
          ? "missing"
          : packetFreshness === PACKET_FRESHNESS_LABELS.NO_PACKET
            ? "generate"
            : packetFreshness === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
              ? layoutChanged
                ? "reset"
                : "refresh"
              : "current";
      const packetNavigationHref =
        packetReport && packetFreshness
          ? getReportNavigationHref(packetReport.id, packetFreshness)
          : `/rtp/${cycle.id}`;
      const cycleTotals = fundingTotals(cycleLinks);
      const grantsFollowThrough = resolveRtpFundingFollowThrough({
        ...cycleTotals,
        gapProjectCount: cycleTotals.unfundedProjectCount,
        gapAtMost: cycleTotals.gapCountAtMost,
      });

      return {
        ...cycle,
        ...cycleTotals,
        linkedProjectSummary: projectRtpLinksResult.error
          ? "Could not be loaded"
          : summarizeRtpPortfolioRoles(cycleLinks.map((link) => link.portfolio_role)),
        packetReport,
        packetAttention,
        packetCompared: packetFreshness === null || isPacketFreshnessLabel(packetFreshness),
        packetNavigationHref,
        grantsFollowThrough,
        readiness,
        workflow: buildRtpCycleWorkflowSummary({ status: cycle.status, readiness,
          reviewNow: planReviewNow({
            status: cycle.status, openAt: cycle.public_review_open_at, closeAt: cycle.public_review_close_at,
            calendar: verifiedCalendar(calendar), now, campaigns: campaignsFailed ? null : campaigns.map((row) => row.status),
            accepting: campaignsFailed ? null : campaigns.some((row) => getPublicPortalState(row, { now }).isAcceptingSubmissions),
          }),
        }),
        modelingCountyRunId: defaultModelingCountyRunId,
        comparisonBackedProjectCount: cycleLinks.filter(
          (link) => Boolean(projectGrantModelingEvidenceByProjectId.get(link.project_id))
        ).length,
        staleModelingProjectCount: cycleLinks.filter((link) => {
          const evidence = projectGrantModelingEvidenceByProjectId.get(link.project_id);
          return evidence?.leadComparisonReport.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED;
        }).length,
        transcription: copiedTextResult.data?.get(cycle.id) ?? null,
      };
    });

  // Each filter's counts say what choosing it would show, given the ones above it.
  const archivedCycleCount = allCycles.filter((cycle) => cycle.status === "archived").length;
  const listedCycles = showArchived ? allCycles : allCycles.filter((cycle) => cycle.status !== "archived");
  const stageCycles = stage ? listedCycles.filter((cycle) => cycle.status === stage) : listedCycles;
  // Newest change first, the order the query returned.
  const typedCycles =
    packetFilter && !packetsUnavailable
      ? stageCycles.filter((cycle) => boardPacketState(cycle.packetAttention) === packetFilter)
      : stageCycles;

  const draftCount = typedCycles.filter((cycle) => cycle.status === "draft").length;
  const publicReviewCount = typedCycles.filter((cycle) => cycle.status === "public_review").length;
  const adoptedCount = typedCycles.filter((cycle) => cycle.status === "adopted").length;
  const readyFoundationCount = typedCycles.filter((cycle) => cycle.readiness.ready).length;
  // Two plans can link one project, so the page's totals come from the projects and not from the rows.
  const listedTotals = fundingTotals(typedCycles.flatMap((cycle) => linksByCycleId.get(cycle.id) ?? []));
  const noPlansYet = !rtpCyclesReadFailed && allCycles.length === 0;

  return (
    <section className="module-page">
      {/*
        Disclosed above the registry, because everything below it is counted
        from these reads. "No regional plans yet" is a claim about this
        workspace, so when the cycle read is the one that failed the notice says
        so in its own words and that sentence is not shown. The database's message is
        on the page for an operator to act on, folded into OperatorDetail.

        WHY THIS DOES NOT USE `reads.describe()`. That sentence promises
        "anything below that depends on it is shown as unavailable rather than
        as zero", which is true of the two cycle pages and NOT true here: the
        summary cards below take `number` props, so a failed read still renders
        "Cycles 0", "Linked projects 0" and "$0 outstanding". Until those props
        can carry an unavailable state, the disclosure has to describe the page
        that exists rather than the one the shared copy assumes — a notice that
        over-claims is the same defect one level up.
      */}
      {reads.any ? (
        <StateBlock
          tone="danger"
          title={
            rtpCyclesReadFailed
              ? "RTP cycle list unavailable"
              : "Partial registry data unavailable"
          }
          description={`${
            rtpCyclesReadFailed
              ? "No cycle is listed below because the query failed, not because this workspace has none. "
              : ""
          }This registry could not read ${listFailedReadLabels(reads)}. The summary counts and dollar totals below are computed only from what did load, so a zero or an empty list there is not a finding about this workspace. Do not create a cycle, a link, or an invoice on the strength of this page until this notice clears. Reload the page to try again.`}
          detail={
            <OperatorDetail>
              <ul className="space-y-0.5">
                {reads.messages().map((message) => (
                  <li key={message} className="break-words font-mono">
                    {message}
                  </li>
                ))}
              </ul>
            </OperatorDetail>
          }
        />
      ) : null}

      {fundingSchemaPending ? (
        <StateBlock
          tone="warning"
          title="Funding records unavailable"
          description="Part of the linked-project funding record is pending a database update. Funding counts and dollar totals below use only what did load. A zero or an empty list is not a finding about this workspace."
        />
      ) : null}

      <RtpRegistryOverview
        actions={
          canCreateCycle ? (
            <div id="create-rtp-cycle" className="scroll-mt-24">
              <RtpCycleCreator calendar={verifiedCalendar(calendar)} />
            </div>
          ) : (
            <ReadOnlyAccessNote />
          )
        }
        showFigures={!noPlansYet}
        cycleCount={typedCycles.length}
        draftCount={draftCount}
        publicReviewCount={publicReviewCount}
        adoptedCount={adoptedCount}
        readyFoundationCount={readyFoundationCount}
        linkedProjectCount={listedTotals.linkedProjectCount}
        fundedProjectCount={listedTotals.fundedProjectCount}
        likelyCoveredProjectCount={listedTotals.likelyCoveredProjectCount}
        unfundedProjectCount={listedTotals.unfundedProjectCount}
        gapCountAtMost={listedTotals.gapCountAtMost}
        paidReimbursementTotal={listedTotals.paidReimbursementAmount}
        outstandingReimbursementTotal={listedTotals.outstandingReimbursementAmount}
        uninvoicedAwardTotal={listedTotals.uninvoicedAwardAmount}
      />

      {noPlansYet ? (
        <EmptyState
          title="No regional plans yet"
          description={canCreateCycle ? "Start one with a name." : "An owner, admin or member can start one."}
        />
      ) : rtpCyclesReadFailed ? null : (
        <RtpCycleRegistryTable
          typedCycles={typedCycles}
          listedCycles={listedCycles}
          stageCycles={stageCycles}
          stage={stage}
          packetFilter={packetFilter}
          showArchived={showArchived}
          archivedCycleCount={archivedCycleCount}
          packetsUnavailable={packetsUnavailable}
          canMakePackets={canAccessWorkspaceAction("reports.write", membership.role)}
          calendar={verifiedCalendar(calendar)}
          canSetTimeZone={canAccessWorkspaceAction("workspace.configure", membership.role)}
          transcriptionCountsUnavailable={transcriptionReadFailed}
        />
      )}
    </section>
  );
}
