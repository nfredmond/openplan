import type { SupabaseClient } from "@supabase/supabase-js";
import { CAMPAIGN_ITEM_SUMMARY_COLUMNS } from "@/lib/engagement/campaign-item-reads";
import { summarizeEngagementItems } from "@/lib/engagement/summary";
import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { getRtpPacketPresetAlignment } from "@/lib/reports/catalog";
import { buildRtpPlanRows, type RtpLivePlan } from "@/lib/reports/rtp-packet-plan";
import { buildRtpCycleReadiness, buildRtpCycleWorkflowSummary, buildRtpPublicReviewSummary } from "@/lib/rtp/catalog";
import {
  normalizeRtpLinkedProjects,
  type RtpExportCampaign,
  type RtpExportChapter,
  type RtpExportLinkedProject,
} from "@/lib/rtp/export";
import {
  RTP_EXPORT_CAMPAIGN_COLUMNS,
  RTP_EXPORT_CHAPTER_COLUMNS,
  RTP_EXPORT_CYCLE_COLUMNS,
  RTP_EXPORT_LINKED_PROJECT_COLUMNS,
  type RtpExportInputCycleRow,
} from "@/lib/rtp/export-input";
import {
  RTP_FINANCIAL_ASSUMPTION_COLUMNS,
  RTP_HORIZON_BAND_COLUMNS,
  toRtpFinancialLine,
  toRtpHorizonBand,
  type RtpFinancialAssumptionRow,
  type RtpHorizonBandRow,
} from "@/lib/rtp/financial-element-queries";
import { groupByProject, readPlanFunding, readPlanProjectLinks, type PlanReadError } from "@/lib/rtp/plan-reads";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";

type OfPlan = { rtp_cycle_id: string; updated_at: string | null };
type SectionRow = { report_id: string; section_key: string; enabled: boolean; sort_order: number };
type CommentRow = Parameters<typeof summarizeEngagementItems>[1][number] & { campaign_id: string };

/** One board packet and the plan it belongs to. */
export type RtpPacketTarget = { reportId: string; rtpCycleId: string; generated: boolean };

/**
 * Read what these packets' plans say now, in one batch for every packet on a
 * page. A read that failed leaves its part null and is named, so no page takes
 * an unread list for an empty one.
 */
export async function loadRtpLivePlans(
  supabase: unknown,
  workspaceId: string,
  targets: readonly RtpPacketTarget[]
): Promise<{ plans: Map<string, RtpLivePlan>; failures: Array<{ label: string; error: PlanReadError }> }> {
  if (targets.length === 0) return { plans: new Map(), failures: [] };
  const client = supabase as Pick<SupabaseClient, "from">;
  const cycleIds = targets.map((target) => target.rtpCycleId);
  const incomplete = "this plan has more records than could be read";
  const readChildren = <Row>(table: string, columns: string) =>
    readEveryPageByIds<Row & OfPlan>(cycleIds, (ids, from, to) => client.from(table)
      .select(`${columns}, rtp_cycle_id, updated_at`).in("rtp_cycle_id", ids).order("id", { ascending: true }).range(from, to), incomplete);

  const [cycles, chapters, links, campaigns, bands, lines, sections] = await Promise.all([
    readEveryPageByIds<RtpExportInputCycleRow>(cycleIds, (ids, from, to) => client.from("rtp_cycles")
      .select(RTP_EXPORT_CYCLE_COLUMNS).eq("workspace_id", workspaceId).in("id", ids).order("id", { ascending: true }).range(from, to), incomplete),
    readChildren<RtpExportChapter>("rtp_cycle_chapters", RTP_EXPORT_CHAPTER_COLUMNS),
    readPlanProjectLinks<RtpExportLinkedProject & OfPlan>(client, cycleIds, `${RTP_EXPORT_LINKED_PROJECT_COLUMNS}, rtp_cycle_id, updated_at`),
    readChildren<RtpExportCampaign>("engagement_campaigns", RTP_EXPORT_CAMPAIGN_COLUMNS),
    readChildren<RtpHorizonBandRow>("rtp_horizon_bands", RTP_HORIZON_BAND_COLUMNS),
    readChildren<RtpFinancialAssumptionRow>("rtp_financial_assumptions", RTP_FINANCIAL_ASSUMPTION_COLUMNS),
    readEveryPageByIds<SectionRow>(targets.map((target) => target.reportId), (ids, from, to) => client.from("report_sections")
      .select("id, report_id, section_key, enabled, sort_order").in("report_id", ids).order("id", { ascending: true }).range(from, to), incomplete),
  ]);
  const [comments, funding] = await Promise.all([
    readEveryPageByIds<CommentRow>((campaigns.data ?? []).map((campaign) => campaign.id), (ids, from, to) => client.from("engagement_items")
      .select(CAMPAIGN_ITEM_SUMMARY_COLUMNS).in("campaign_id", ids).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to), incomplete),
    readPlanFunding(client, (links.data ?? []).map((link) => link.project_id)),
  ]);

  const failures = ([
    ["the RTP cycle this packet reports on", cycles.error],
    ["the chapters of this RTP cycle", chapters.error],
    ["the projects linked to this RTP cycle", links.error],
    ["the engagement campaigns on this RTP cycle", campaigns.error],
    ["the plan periods of this RTP cycle", bands.error],
    ["the financial lines of this RTP cycle", lines.error],
    ["this report's sections", sections.error],
    ["the public comments on this RTP cycle", comments.error],
    ["the funding needs of the projects in this RTP cycle", funding.profiles.error],
    ["the funding awards on the projects in this RTP cycle", funding.awards.error],
    ["the funding opportunities on the projects in this RTP cycle", funding.opportunities.error],
    ["the reimbursement invoices on the projects in this RTP cycle", funding.invoices.error],
  ] as const).flatMap(([label, error]) => (error ? [{ label, error }] : []));
  const fundingUnread = links.error || funding.profiles.error || funding.awards.error || funding.opportunities.error || funding.invoices.error;
  const profileByProject = new Map((funding.profiles.data ?? []).map((profile) => [profile.project_id, profile]));
  const awards = groupByProject(funding.awards.data);
  const opportunities = groupByProject(funding.opportunities.data);
  const invoices = groupByProject(funding.invoices.data);

  const plans = new Map<string, RtpLivePlan>();
  for (const { reportId, rtpCycleId, generated } of targets) {
    const ofPlan = <Row extends OfPlan>(rows: Row[] | null) => rows && rows.filter((entry) => entry.rtp_cycle_id === rtpCycleId);
    const cycle = cycles.data?.find((entry) => entry.id === rtpCycleId) ?? null;
    const planLinks = ofPlan(links.data);
    const planCampaigns = ofPlan(campaigns.data);
    const campaignIds = new Set(planCampaigns?.map((campaign) => campaign.id));
    const planSections = sections.data && sections.data.filter((section) => section.report_id === reportId)
      .sort((left, right) => left.sort_order - right.sort_order);
    const counts = planCampaigns && comments.data
      ? summarizeEngagementItems([], comments.data.filter((item) => campaignIds.has(item.campaign_id))).moderationQueue
      : null;
    const oneChapter = planCampaigns?.filter((campaign) => campaign.rtp_cycle_chapter_id).length ?? 0;
    const wholePlan = (planCampaigns?.length ?? 0) - oneChapter;
    const readiness = cycle && buildRtpCycleReadiness({
      geographyLabel: cycle.geography_label,
      horizonStartYear: cycle.horizon_start_year,
      horizonEndYear: cycle.horizon_end_year,
      adoptionTargetDate: cycle.adoption_target_date,
      publicReviewOpenAt: cycle.public_review_open_at,
      publicReviewCloseAt: cycle.public_review_close_at,
    });
    plans.set(reportId, {
      rows: buildRtpPlanRows({
        cycle,
        chapters: ofPlan(chapters.data)?.sort((left, right) => left.sort_order - right.sort_order) ?? null,
        horizonBands: ofPlan(bands.data)?.map((band) => ({ ...toRtpHorizonBand(band), updated_at: band.updated_at })) ?? null,
        financialLines: ofPlan(lines.data)?.map((line) => ({ ...toRtpFinancialLine(line), updated_at: line.updated_at })) ?? null,
        linkedProjects: planLinks && normalizeRtpLinkedProjects(planLinks),
        campaigns: planCampaigns,
      }),
      cycleUpdatedAt: cycle?.updated_at ?? null,
      sectionKeys: planSections && planSections.filter((section) => section.enabled).map((section) => section.section_key),
      preset: planSections && cycle && getRtpPacketPresetAlignment({
        cycleStatus: cycle.status,
        sections: planSections.map((section) => ({ sectionKey: section.section_key, enabled: section.enabled, sortOrder: section.sort_order })),
      }),
      readiness,
      workflow: cycle && readiness && buildRtpCycleWorkflowSummary({ status: cycle.status, readiness }),
      publicReview: cycle && counts && planCampaigns && buildRtpPublicReviewSummary({
        status: cycle.status,
        publicReviewOpenAt: cycle.public_review_open_at,
        publicReviewCloseAt: cycle.public_review_close_at,
        cycleLevelCampaignCount: wholePlan,
        chapterCampaignCount: oneChapter,
        campaigns: planCampaigns,
        packets: { examined: true, recordCount: 1, generatedCount: generated ? 1 : 0 },
        waitingCommentCount: counts.actionableCount,
        approvedCommentCount: counts.approvedCount,
        readyCommentCount: counts.readyForHandoffCount,
      }),
      campaignCounts: planCampaigns && { wholePlan, oneChapter },
      comments: counts && { pending: counts.pendingCount, flagged: counts.flaggedCount, approved: counts.approvedCount, ready: counts.readyForHandoffCount },
      funding: fundingUnread || !planLinks ? null : buildPortfolioFundingSnapshot({
        projects: planLinks.map(({ project_id: projectId }) => ({
          profile: profileByProject.get(projectId) ?? null,
          awards: awards.get(projectId) ?? [],
          opportunities: opportunities.get(projectId) ?? [],
          invoices: invoices.get(projectId) ?? [],
        })),
        capturedAt: null,
      }),
    });
  }
  return { plans, failures };
}
