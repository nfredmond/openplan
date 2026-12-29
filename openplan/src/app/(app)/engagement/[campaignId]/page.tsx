import { EngagementSetupReuse } from "@/components/engagement/engagement-setup-reuse";
import { EngagementCategoryEditor } from "@/components/engagement/engagement-category-editor";
import { SurveyReviewQueue } from "@/components/engagement/survey-review-queue";
import { EngagementReviewFiles } from "@/components/engagement/engagement-review-files";
import { readEveryPage } from "@/lib/supabase/paged-read";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import { MapPinned } from "lucide-react";
import { EngagementOperatorActions } from "@/components/engagement/engagement-operator-actions";
import { CampaignPublishFlow } from "@/components/engagement/campaign-publish-flow";
import { EngagementSurveyBuilder } from "@/components/engagement/survey-builder";
import { EngagementCloseLoopBuilder } from "@/components/engagement/close-loop-builder";
import { SetupAdvancedGroup } from "@/components/engagement/setup-advanced-group";
import { EngagementCategoryCreator } from "@/components/engagement/engagement-category-creator";
import { EngagementItemRegistry, type ItemRecord } from "@/components/engagement/engagement-item-registry";
import { EngagementSurveyResults } from "@/components/engagement/survey-results-panel";
import { EngagementNotificationsInbox } from "@/components/engagement/notifications-inbox";
import { EngagementPublicLinkCompact } from "@/components/engagement/engagement-public-link-compact";
import { EngagementCampaignCreatedNotice } from "@/components/engagement/campaign-created-notice";
import { EngagementBulkModeration, type BulkItem } from "@/components/engagement/engagement-bulk-moderation";
import { CampaignTranslationsPanelLazy } from "@/components/engagement/campaign-translations-panel-lazy";
import { CampaignLinkedReportsSection } from "@/components/engagement/campaign-linked-reports-section";
import { CampaignHandoffReadinessSection } from "@/components/engagement/campaign-handoff-readiness-section";
import { loadCampaignReportProjects, loadCoveredProjectReports } from "@/lib/engagement/campaign-projects";
import { CampaignAccessibilityEditor } from "@/components/engagement/campaign-accessibility-editor";
import { CommentImportPanel } from "@/components/engagement/comment-import-panel";
import {
  MACHINE_TRANSLATION_BATCH_MAX,
  TRANSLATION_ACCEPT_BATCH_MAX,
  loadCampaignTranslationState,
} from "@/lib/engagement/campaign-translations";
import { hasAnthropicAccess } from "@/lib/integrations/anthropic-access";
import { withWorkspaceIntegrationContext } from "@/lib/integrations/workspace-keys";
import { MetaItem, MetaList } from "@/components/ui/meta-item";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { CrashCorroborationPanel } from "@/components/engagement/crash-corroboration-panel";
import {
  buildCrashCorroborationView,
  clampCrashProximityMeters,
  readNearbyCrashes,
} from "@/lib/engagement/crash-corroboration";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { PAGE_TAB_QUERY_KEY, pageTabHref, resolvePageTab } from "@/lib/ui/page-tabs";
import { buildCampaignTabs } from "./_tabs";
import { CampaignModerationSummary } from "./_components/campaign-moderation-summary";
import { loadCampaignRowForRequest } from "./_components/campaign-row-for-request";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { engagementStatusTone, titleizeEngagementValue } from "@/lib/engagement/catalog";
import { buildEngagementCommentMatrixPreview } from "@/lib/engagement/comment-matrix";
import { getEngagementHandoffReadiness, getEngagementPublicReviewCopyGuard } from "@/lib/engagement/readiness";
import { loadSurveyBuilderDefinition, aggregateCampaignSurvey, countWaitingSurveyResponses } from "@/lib/engagement/survey-responses";
import { loadCloseLoopEntries } from "@/lib/engagement/close-loop";
import { loadOperatorNotifications } from "@/lib/notifications/engagement";
import { summarizeEngagementItems } from "@/lib/engagement/summary";
import { getReportPacketFreshness, getReportPacketPriority } from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { collectReportIdsLinkedToEngagementCampaign } from "@/lib/reports/engagement";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { LocationDisplayMap } from "@/components/engagement/location-display-map";
import { EngagementContextLayersPanel } from "@/components/engagement/engagement-context-layers-panel";
import { loadCampaignContextLayerSummaries, loadParticipantContextLayers } from "@/lib/engagement/context-layers";
import { getPublicPortalState } from "@/lib/engagement/public-portal";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { loadPortalPlaceCandidates, publishChecklistMapArea } from "@/lib/engagement/public-portal-data";
import { loadCampaignAccess } from "@/lib/engagement/api";
import { EngagementSynthesisSources } from "@/components/engagement/engagement-synthesis-sources";
import { EngagementSynthesisPanel } from "@/components/engagement/engagement-synthesis-panel";
import type { HeatmapPoint } from "@/components/engagement/participation-heatmap-map";
import { SpatialHotspotTuner } from "@/components/engagement/spatial-hotspot-tuner";
import { DemographicsPanel } from "@/components/engagement/demographics-panel";
import { loadSelfReportedDemographicsSource } from "@/lib/engagement/demographics";
import { RepresentativenessPanel } from "@/components/engagement/representativeness-panel";
import { JointRepresentativenessPanel } from "@/components/engagement/joint-representativeness-panel";
import {
  buildJointRepresentativeness,
  jointReadingIsPresentable,
} from "@/lib/engagement/joint-representativeness";
import type { CampaignRepresentativeness } from "@/lib/engagement/representativeness";
import { NearDuplicatesPanel } from "@/components/engagement/near-duplicates-panel";
import { loadNearDuplicates } from "@/lib/engagement/near-duplicates";
import { AiModerationPanel } from "@/components/engagement/ai-moderation-panel";
import { buildModerationQueueView } from "@/lib/engagement/ai-moderation-shared";
import {
  loadSentimentHotspots,
  negativeItemIdsFromSyntheses,
} from "@/lib/engagement/hotspots";
import { buildDailyIntake } from "@/lib/engagement/participation-dashboard";
import type { EngagementSynthesis } from "@/lib/engagement/ai-synthesis";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { PlanningContextStripForProject } from "@/components/projects/planning-context-strip";
import { isUuid } from "@/lib/uuid";

type CampaignRow = {
  configuration_version_id: string | null;
  participation_starts_at: string | null;
  participation_ends_at: string | null;
  id: string;
  workspace_id: string;
  project_id: string | null;
  rtp_cycle_id: string | null;
  rtp_cycle_chapter_id: string | null;
  title: string;
  summary: string | null;
  status: string;
  engagement_type: string;
  share_token: string | null;
  public_description: string | null;
  allow_public_submissions: boolean;
  submissions_closed_at: string | null;
  demographics_enabled: boolean;
  representativeness_json: CampaignRepresentativeness | null;
  accessibility_contact_label: string | null;
  accessibility_contact_email: string | null;
  accessibility_contact_phone: string | null;
  accessibility_alternate_formats: string | null;
  ai_synthesis_json: EngagementSynthesis | null;
  ai_synthesized_at: string | null;
  created_at: string;
  updated_at: string;
};

type ReportRow = {
  id: string;
  project_id: string;
  title: string;
  report_type: string;
  status: string;
  generated_at: string | null;
  updated_at: string;
  latest_artifact_kind: string | null;
};

type ReportSectionLinkRow = {
  report_id: string;
  section_key: string;
  enabled: boolean;
  config_json: Record<string, unknown> | null;
};

function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("en-US");
}

function fmtPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export default async function EngagementCampaignDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ campaignId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { campaignId } = await params;
  if (!isUuid(campaignId)) notFound();
  const query = searchParams ? await searchParams : {}; const requestedTab = query[PAGE_TAB_QUERY_KEY];
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { data: campaignData, error: campaignError } = await loadCampaignRowForRequest(campaignId);

  // A failed read used to render a 404, telling a moderator the campaign did not exist when OpenPlan had failed to
  // look. On this page that is expensive: the next move is to re-create a
  // campaign whose share token is already published and whose comments are
  // still being collected. "Could not be read" and "not there" are different
  // facts and the page now says whichever is true.
  if (campaignError) {
    return (
      <section className="module-page grid-cols-[minmax(0,1fr)]">
        <div className="mx-auto w-full max-w-2xl">
          <StateBlock
            tone="danger"
            titleAs="h1"
            title="Campaign unavailable"
            description={`The database refused the query for this campaign: ${
              campaignError.message ?? "no reason was returned"
            }. That is not the same as the campaign not existing. OpenPlan cannot tell you either way right now, so do not treat this page as evidence the record is gone.`}
          />
          <p className="mt-4 text-sm">
            <Link href="/engagement" className="underline underline-offset-2 hover:text-foreground">
              Back to campaigns
            </Link>
          </p>
        </div>
      </section>
    );
  }

  if (!campaignData) {
    notFound();
  }

  const campaign = campaignData as CampaignRow;

  // Report missing reads separately so a failed query never suggests that
  // nobody commented. The URL preserves the comparison radius for reviewers.
  const crashRadiusMeters = clampCrashProximityMeters(query.crashRadius);

  const reads = new ReadFailureLog();
  // Made before any read starts: an install without its service key stops here, with nothing left running.
  const surveyReader = createServiceRoleClient();

  // ONE WAVE. Every read on this page needs only the campaign row, which the
  // caller's own client has already returned, so they all start together. Two
  // chains wait for an earlier answer: the reports on the covered projects
  // (then their sections and packets), and the near-duplicate check, which
  // needs two comments. Failed reads are still named below in the same order.
  const reportProjectsRead = loadCampaignReportProjects(supabase, campaign);
  const reportsRead = reportProjectsRead.then(async (coverage) => {
    const reportsResult = await loadCoveredProjectReports(supabase, campaign.workspace_id, coverage);
    const reportIds = ((reportsResult.data ?? []) as ReportRow[]).map((report) => report.id);
    const [reportSectionLinksResult, reportArtifactsResult] = reportIds.length
      ? await Promise.all([
          supabase.from("report_sections").select("report_id, section_key, enabled, config_json").in("report_id", reportIds),
          supabase.from("report_artifacts").select("report_id, generated_at").in("report_id", reportIds),
        ])
      : [
          { data: [], error: null },
          { data: [], error: null },
        ];
    return { reportsResult, reportSectionLinksResult, reportArtifactsResult };
  });
  const itemsRead = readEveryPage((from, to) => supabase
    .from("engagement_items")
    .select(
      "id, campaign_id, category_id, title, body, submitted_by, status, source_type, moderation_notes, latitude, longitude, geometry, photo_path, votes_count, parent_item_id, metadata_json, created_at, updated_at"
    )
    .eq("campaign_id", campaign.id)
    .order("updated_at", { ascending: false }).order("id", { ascending: true }).range(from, to)).then((result) => ({ data: result.complete ? result.rows : [], error: result.complete ? null : result.error ?? { message: "The complete contribution list could not be loaded." } }));
  const recordsRead = Promise.all([
    campaign.project_id
      ? supabase
          .from("projects")
          .select("id, workspace_id, name, summary, status, plan_type, delivery_phase, updated_at")
          .eq("id", campaign.project_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("engagement_categories")
      .select("id, campaign_id, label, slug, description, sort_order, color, icon, created_at, updated_at")
      .eq("campaign_id", campaign.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    itemsRead,
    supabase.from("projects").select("id, name").eq("workspace_id", campaign.workspace_id).order("updated_at", { ascending: false }),
    reportsRead,
    // The RTP cycle (and chapter, when one is targeted) this campaign feeds.
    // Until the console read these, the attachment was set only from the RTP
    // side and was invisible here — a moderator classifying plan comments had
    // no way to see which plan they were collected for.
    campaign.rtp_cycle_id
      ? supabase.from("rtp_cycles").select("id, title, status").eq("id", campaign.rtp_cycle_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    campaign.rtp_cycle_chapter_id
      ? supabase.from("rtp_cycle_chapters").select("id, title").eq("id", campaign.rtp_cycle_chapter_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // The printable public address (20260810000002). Read on its own rather
    // than added to the main campaign select for the same deploy-before-migrate
    // reason as the geofence flag on the campaign API route: a column that does
    // not exist yet must degrade to one named failed read, not 404 the whole
    // console. The share controls only SEND the slug when the planner edits it,
    // so a failed read here can never silently clear a live address.
    supabase.from("engagement_campaigns").select("public_slug").eq("id", campaign.id).maybeSingle(),
    // The engagement <-> safety seam. SECURITY INVOKER, so the caller's RLS
    // scopes both the comments and the crash record; the workspace argument is
    // a second, explicit scope. Returns counts and distances only — the
    // arithmetic lives in `crash-corroboration.ts` and the pairing judgement
    // lives with the planner.
    readNearbyCrashes(supabase, campaign.workspace_id, campaign.id, crashRadiusMeters),
  ]);
  // Participation insights (E3): sentiment for the hotspot test is AI-derived
  // from the campaign's E1 synthesis (a proxy), never a column.
  const negativeItemIds = negativeItemIdsFromSyntheses([campaign.ai_synthesis_json]);
  const [
    reportProjects,
    [projectResult, categoriesResult, itemsResult, projectsResult, { reportsResult, reportSectionLinksResult, reportArtifactsResult }, rtpCycleResult, rtpChapterResult, publicSlugResult, crashCorroborationResult],
    surveyQuestions,
    surveyResults,
    surveyWaiting,
    closeLoopEntries,
    notifications,
    [layerAccess, contextLayers, publishedContextLayers, portalPlaceCandidates, workspaceCalendar],
    { analysis: hotspots },
    demographicsSource,
    nearDuplicates,
    translationState,
    machineTranslationAvailable,
  ] = await Promise.all([
    reportProjectsRead,
    recordsRead,
    loadSurveyBuilderDefinition(supabase, campaign.id),
    // Survey RESULTS read the sensitive response tables → service-role (RLS proven
    // by the campaign membership check above). Reads stay confined to survey-responses.ts.
    aggregateCampaignSurvey(surveyReader, campaign.id, campaign.configuration_version_id),
    countWaitingSurveyResponses(surveyReader, campaign.id),
    // Close-loop entries are operator-authored (RLS client is fine — membership proven above).
    loadCloseLoopEntries(supabase, campaign.id),
    // Operator inbox — engagement_notifications has a member SELECT policy, so the
    // RLS client reads it directly (defense-in-depth with the membership proof above).
    loadOperatorNotifications(supabase, campaign.id, { limit: 30 }),
    // THE CAMPAIGN'S GIS CONTEXT, AND WHO MAY CHANGE IT.
    //
    // Role comes from `loadCampaignAccess` — the SAME function the upload route
    // gates on, called with the same action — so the panel and the API cannot
    // disagree about who gets a button. RLS proved this user is IN the workspace;
    // it did not prove their role. A viewer shown a control the route will 403 is
    // a worse screen than no control, and a member denied one they are allowed to
    // press is a capability nobody can reach.
    //
    // Two reads of the layer table, deliberately. The summary projection carries
    // no geometry, because a campaign with a dozen parcel layers must not ship
    // every polygon to a management list. The participant projection carries the
    // geometry and only PUBLISHED layers, and it is the same call the portal
    // makes, so a moderator reviews located comments against exactly what the
    // resident was looking at when they wrote them — "move it to the other side"
    // is no more reviewable over a blank basemap than it was writable over one.
    // The publish flow's campaign-area advisory reads the SAME candidates the
    // public portal and the campaign GET route read (`loadPortalPlaceCandidates`),
    // so what the flow says about the campaign's area is the fact residents get,
    // not a second calculation. Its three-state answer already keeps a failed
    // read from arriving as "no area". The workspace calendar names the
    // participation dates in staff sentences; a failed read answers UTC and the
    // sentence names the zone.
    Promise.all([
      loadCampaignAccess(supabase, campaign.id, user.id, "engagement.write"),
      loadCampaignContextLayerSummaries(supabase, campaign.id),
      loadParticipantContextLayers(supabase, campaign.id),
      loadPortalPlaceCandidates(supabase, {
        id: campaign.id,
        workspace_id: campaign.workspace_id,
        project_id: campaign.project_id,
      }),
      loadWorkspaceCalendar(supabase, campaign.workspace_id),
    ]),
    loadSentimentHotspots(supabase, {
      workspaceId: campaign.workspace_id,
      campaignId: campaign.id,
      negativeItemIds,
    }),
    // E5a — k-anonymized self-reported demographics (only when the campaign opted
    // in). The SOURCE, not the summary: a failed aggregate read used to arrive here
    // as an empty one and render as "no respondents have shared demographics yet".
    loadSelfReportedDemographicsSource(supabase, campaign.id, {
      collectionEnabled: campaign.demographics_enabled,
    }),
    // E9 — fuzzy near-duplicate groups (pg_trgm) to help moderators collapse
    // paraphrased/re-posted comments the exact fingerprint check misses.
    itemsRead.then(async (itemsResult) =>
      itemsResult.data.length >= 2
        ? (await loadNearDuplicates(supabase, { workspaceId: campaign.workspace_id, campaignId: campaign.id })).analysis
        : null
    ),
    // LANGUAGE ACCESS — what this campaign says in each of the languages the
    // portal can be read in, and what may honestly be claimed about that.
    //
    // Read through the CALLER's client on purpose: `engagement_content_translations`
    // has a member SELECT policy, so this is defense-in-depth with the membership
    // the campaign read above already proved, and a viewer sees the same coverage
    // an editor does (they simply get no controls).
    //
    // The reads inside are independently failure-tolerant, and one of those
    // failures is a REAL state right now rather than a hypothesis: the migration
    // that creates the table is not applied in every environment, and a select
    // against a missing relation errors. `coverage` then arrives NULL and the panel
    // says the answer is unknown — it must never draw a "not translated" card for
    // every language out of a database failure, because that is a claim about the
    // agency.
    loadCampaignTranslationState(supabase, campaign),
    // Whether the MODEL is reachable, asked inside the workspace's own integration
    // context so a workspace holding its own key is not told the deployment has
    // none. With no key the panel drops the suggestion controls and says why —
    // hand authoring is the capability, the model is only an accelerator.
    withWorkspaceIntegrationContext(campaign.workspace_id, async () => hasAnthropicAccess()),
  ]);
  const projectCoverageUnreadable = reads.check("the projects this campaign covers", reportProjects);

  // Named in the moderator's words, because these labels are read back in a
  // sentence at the top of the page.
  const projectUnreadable = reads.check("the project this campaign is linked to", projectResult);
  const categoriesUnreadable = reads.check("this campaign's comment categories", categoriesResult);
  const itemsUnreadable = reads.check("the comments on this campaign", itemsResult);
  reads.check("the workspace's project list", projectsResult);
  const reportsUnreadable = reads.check("reports on the linked project", reportsResult);
  const rtpCycleUnreadable = reads.check("the RTP cycle this campaign is attached to", rtpCycleResult);
  const rtpChapterUnreadable = reads.check("the RTP chapter this campaign is targeted at", rtpChapterResult);
  reads.check("this campaign's easy link name", publicSlugResult);
  const publicSlug =
    (publicSlugResult.data as { public_slug?: string | null } | null)?.public_slug ?? null;
  const rtpCycle = rtpCycleResult.data as { id: string; title: string; status: string } | null;
  const rtpChapter = rtpChapterResult.data as { id: string; title: string } | null;

  const project = projectResult.data;
  const categories = categoriesResult.data;
  const items = itemsResult.data;
  const projects = projectsResult.data;
  const reports = reportsResult.data;

  // A count that came back with an error is not a count. One failed read left
  // "N approved responses" above "No active survey questions", and another
  // took the whole panel away as if nobody had answered.
  const surveyResultsUnreadable = reads.check("this campaign's survey results", surveyResults);
  // Survey responses wait for review as comments do, and only the Responses tab
  // listed them. An unread count is named above and shown nowhere as zero.
  reads.check("how many survey responses wait for review", surveyWaiting);
  const surveyWaitingLabel = `${surveyWaiting.count} survey ${surveyWaiting.count === 1 ? "response" : "responses"} waiting`;
  const builderCategories = ((categories ?? []) as Array<{ id: string; label: string }>).map((category) => ({
    id: category.id,
    label: category.label,
  }));

  const counts = summarizeEngagementItems(categories ?? [], items ?? []);
  const categoryColorById = new Map(
    ((categories ?? []) as Array<{ id: string; color?: string | null }>).map((c) => [c.id, c.color ?? null])
  );
  const handoffReadiness = getEngagementHandoffReadiness({
    campaignStatus: campaign.status,
    projectLinked: Boolean(project),
    categoryCount: (categories ?? []).length,
    counts,
  });
  const appendixReadiness = counts.appendixReadiness;
  const publicReviewCopyGuard = getEngagementPublicReviewCopyGuard({
    campaignStatus: campaign.status,
    allowPublicSubmissions: campaign.allow_public_submissions,
    shareToken: campaign.share_token,
    submissionsClosedAt: campaign.submissions_closed_at,
    appendixReadyCount: appendixReadiness.appendixReadyCount,
    actionableCount: counts.moderationQueue.actionableCount,
  });
  const commentMatrixPreview = buildEngagementCommentMatrixPreview(categories ?? [], items ?? [], { rowLimit: 8 });
  const categorySummaries = counts.categoryCounts.filter((category) => category.categoryId !== null);
  const uncategorizedSummary = counts.categoryCounts.find((category) => category.categoryId === null) ?? null;
  const reportRecords = (reports ?? []) as ReportRow[];
  // These two decide whether a report is labelled "Campaign source linked" or
  // "Project-linked only", and how fresh its packet is. A failed section read
  // silently demotes every report to project-linked — a statement that the
  // campaign is sourced nowhere, made out of a query that never returned.
  const reportSectionLinksUnreadable = reads.check(
    "which reports name this campaign as a source",
    reportSectionLinksResult
  );
  reads.check("the generated packets for those reports", reportArtifactsResult);
  const reportIdsExplicitlyLinkedToCampaign = collectReportIdsLinkedToEngagementCampaign(
    (reportSectionLinksResult.data ?? []) as ReportSectionLinkRow[],
    campaign.id
  );
  const latestArtifactGeneratedAtByReportId = new Map<string, string | null>();
  for (const row of (reportArtifactsResult.data ?? []) as Array<{ report_id: string; generated_at: string | null }>) {
    const current = latestArtifactGeneratedAtByReportId.get(row.report_id);
    const rowTime = row.generated_at ? new Date(row.generated_at).getTime() : Number.NEGATIVE_INFINITY;
    const currentTime = current ? new Date(current).getTime() : Number.NEGATIVE_INFINITY;
    if (!latestArtifactGeneratedAtByReportId.has(row.report_id) || rowTime > currentTime) {
      latestArtifactGeneratedAtByReportId.set(row.report_id, row.generated_at);
    }
  }
  const campaignLinkedReports = reportRecords
    .map((report) => ({
      ...report,
      projectName: reportProjects.data.find((project) => project.id === report.project_id)?.name ?? null,
      isExplicitCampaignSource: reportIdsExplicitlyLinkedToCampaign.has(report.id),
      packetFreshness: getReportPacketFreshness({
        latestArtifactKind: report.latest_artifact_kind,
        generatedAt: latestArtifactGeneratedAtByReportId.get(report.id) ?? report.generated_at,
        updatedAt: report.updated_at,
      }),
    }))
    .sort((left, right) => {
      const explicitSourcePriority = Number(right.isExplicitCampaignSource) - Number(left.isExplicitCampaignSource);
      if (explicitSourcePriority !== 0) {
        return explicitSourcePriority;
      }

      const freshnessPriority =
        getReportPacketPriority(left.packetFreshness.label) -
        getReportPacketPriority(right.packetFreshness.label);
      if (freshnessPriority !== 0) {
        return freshnessPriority;
      }

      return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
    });
  const explicitlyLinkedReportCount = campaignLinkedReports.filter((report) => report.isExplicitCampaignSource).length;
  const projectOnlyReportCount = campaignLinkedReports.length - explicitlyLinkedReportCount;
  const refreshRecommendedReportCount = campaignLinkedReports.filter(
    (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
  ).length;
  const noPacketReportCount = campaignLinkedReports.filter(
    (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
  ).length;
  const packetAttentionCount = refreshRecommendedReportCount + noPacketReportCount;
  const recommendedCampaignReport =
    campaignLinkedReports.find((report) => report.isExplicitCampaignSource) ?? campaignLinkedReports[0] ?? null;
  const sourceSummaries = [...counts.sourceSummaries].sort((left, right) => right.count - left.count);
  const primarySource = sourceSummaries.find((source) => source.count > 0) ?? null;

  // Every image read rechecks current staff access, including after revocation.
  const photoUrlByItemId = new Map<string,string>();
  for(const item of items ?? [])if(item.photo_path)photoUrlByItemId.set(item.id,`/api/engagement/campaigns/${campaign.id}/attachments?itemId=${item.id}`);

  type ItemGeometryRef = {
    id: string;
    title: string | null;
    body: string;
    latitude: number | null;
    longitude: number | null;
    geometry: unknown;
    votes_count: number | null;
    category_id: string | null;
  };
  const locatedItems = ((items ?? []) as ItemGeometryRef[]).filter(
    (item) => item.geometry !== null || (item.latitude !== null && item.longitude !== null)
  );

  const canManageContextLayers = "allowed" in layerAccess && Boolean(layerAccess.allowed);

  // Participation insights (E3): the heatmap, the intake trend, and the
  // screening-grade spatial hotspot test.
  const negativeItemIdSet = new Set(negativeItemIds);
  const heatmapPoints: HeatmapPoint[] = (
    (items ?? []) as Array<{
      id: string;
      status: string | null;
      latitude: number | null;
      longitude: number | null;
      votes_count: number | null;
    }>
  )
    .filter((it) => it.status === "approved" && typeof it.latitude === "number" && typeof it.longitude === "number")
    .map((it) => ({
      lng: it.longitude as number,
      lat: it.latitude as number,
      weight: (it.votes_count ?? 0) + 1,
      negative: negativeItemIdSet.has(it.id),
    }));
  const intakeTrend = buildDailyIntake(
    (items ?? []) as Array<{ created_at?: string | null; updated_at?: string | null }>,
    { timeZone: workspaceCalendar.timeZone }
  );
  // E5c — read the two representativeness screens against each other. Pure over
  // caches the page already holds, so it costs nothing extra to compute and
  // degrades in both directions: no self-reported side never reads as
  // unrepresentative, no ACS baseline never reads as representative.
  const jointRepresentativeness = buildJointRepresentativeness({
    ecological: campaign.representativeness_json,
    selfReported: demographicsSource,
  });
  const nearDuplicateSnippetById = new Map(
    ((items ?? []) as Array<{ id: string; body: string; status: string | null }>).map((item) => [
      item.id,
      { snippet: item.body.trim().replace(/\s+/g, " ").slice(0, 120), status: item.status ?? "pending" },
    ])
  );

  // E9 part 2 — AI moderation assist: the queue (pending/flagged) plus whatever
  // the last scan persisted into metadata_json.ai_moderation. Read back by the
  // module that owns the write shape, so a stored value this build does not
  // recognize cannot be cast into one it does.
  const moderationQueue = buildModerationQueueView(
    (items ?? []) as Array<{ id: string; body: string; status: string | null; metadata_json?: unknown }>
  );

  // MODERATION HONESTY. A live portal shows APPROVED comments only, so a
  // campaign that is live with submissions waiting and nothing yet approved is
  // publicly indistinguishable from a campaign nobody responded to — "0
  // published feedback" on the resident page while the queue fills. The banner
  // states that plainly, near the top, from the same portal-state function the
  // publish gate uses. It is withheld when the comments could not be read: a
  // failed read licenses no count, in either direction.
  const portalStateNow = getPublicPortalState(campaign, { timeZone: workspaceCalendar.timeZone });
  const awaitingReviewCount = counts.moderationQueue.actionableCount;
  const showModerationHonestyBanner =
    !itemsUnreadable &&
    portalStateNow.isPubliclyReachable &&
    awaitingReviewCount > 0 &&
    counts.statusCounts.approved === 0;

  // WHY THE DISCLOSURE BLOCK IS FIRST. The readiness checks, the moderation
  // counts and half the panels below are computed over the reads above, so what
  // failed is stated once, before any of it. This is an operator surface, so the
  // database's own message is shown — it is what makes the failure actionable,
  // and no member of the public sees this page. The handoff verdict repeats the
  // caveat where it is read, because a failed read makes a readiness check FAIL:
  // an open check nothing established.
  //
  // WHY THE TRANSLATIONS PANEL SITS BESIDE THE MAP-LAYER PANEL. Both answer the
  // same operator question — what does a member of the public actually get on
  // this campaign's portal — and a translation surface filed anywhere else is a
  // surface nobody finds. `canManageContextLayers` is reused rather than
  // re-derived: it is the SAME `engagement.write` decision from the SAME
  // `loadCampaignAccess` call the translations route gates on, so the panel and
  // the API cannot disagree about who gets a button. A viewer still sees every
  // language's coverage — "what have we published in Spanish" is a question a
  // viewer is entitled to answer.
  //
  // Its three readability flags are passed STRAIGHT THROUGH rather than derived
  // at the render site from `coverage !== null`. Deriving them there collapsed
  // three different unknowns into one fact, and the panel says a different
  // sentence about each: translations unreadable is "unknown, not none"; a short
  // inventory means coverage is withheld because the list it would be measured
  // against is known to be incomplete; and a source language that could not be
  // READ must never be reported as a language nobody recorded — that is a
  // finding about the agency, and a failed query does not establish it.

  const crashCorroboration = buildCrashCorroborationView({
    campaignId: campaign.id,
    query,
    radiusMeters: crashRadiusMeters,
    rpcResult: crashCorroborationResult,
    items,
    checkRead: (label, result) => reads.check(label, result),
  });

  const campaignTabs = buildCampaignTabs({
    categoriesUnreadable,
    itemsUnreadable,
    projectUnreadable,
    reportsUnreadable,
    reportSectionLinksUnreadable,
    rtpCycleUnreadable,
    rtpChapterUnreadable,
    crashCorroborationUnreadable: crashCorroboration.unreadable,
  });

  const activeTab = resolvePageTab(
    campaignTabs,
    requestedTab,
    campaign.status === "draft" ? "setup" : "responses",
  );
  // Keeps the rest of the query, as the tab strip does.
  const responsesHref = pageTabHref(`/engagement/${campaign.id}`, "responses", query);
  return (
    <section className="module-page grid-cols-[minmax(0,1fr)]">
      <CartographicSurfaceWide /><PlanningContextStripForProject requestedProjectId={query.projectId} project={project} error={projectResult.error} />
      <RecordHubHeader
        parentHref="/engagement"
        parentLabel="Engagement"
        title={campaign.title}
        status={
          <>
            <StatusBadge tone={engagementStatusTone(campaign.status)}>
              {titleizeEngagementValue(campaign.status)}
            </StatusBadge>
            <span className="module-record-chip"><span>Type</span><strong>{titleizeEngagementValue(campaign.engagement_type)}</strong></span>
            <span className="text-label text-muted-foreground">
              {itemsUnreadable
                ? "Flagged count unavailable: the comments could not be read"
                : counts.statusCounts.flagged > 0
                  ? `${counts.statusCounts.flagged} flagged`
                  : "No flagged items"}
            </span>
            {!surveyWaiting.count ? null : canManageContextLayers ? (
              // To the review list itself, so it also moves a reader already on Responses.
              <Link
                href={`${responsesHref}#survey-review`}
                className="text-label text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                {surveyWaitingLabel}
              </Link>
            ) : (
              // A viewer has no review list to open, so this is not a link.
              <span className="text-label text-muted-foreground">{surveyWaitingLabel}</span>
            )}
          </>
        }
        description={
          campaign.summary ||
          "This campaign is ready for categories, incoming comments, and moderation."
        }
      />

      <ReadFailureNotice
        reads={reads}
        title="Partial campaign data unavailable"
      />

      {showModerationHonestyBanner ? (
        <div data-testid="moderation-honesty-banner">
          <StateBlock
            tone="warning"
            title="Submissions awaiting review"
            description={`${awaitingReviewCount} ${
              awaitingReviewCount === 1 ? "submission is" : "submissions are"
            } waiting for review. Residents currently see none of them. The public page shows approved comments only.`}
            action={
              activeTab === "responses" ? null : (
                <Link href={responsesHref} className="module-inline-action w-fit">
                  Review comments
                </Link>
              )
            }
          />
        </div>
      ) : null}

      {query.created ? <EngagementCampaignCreatedNotice campaign={campaign} /> : null}

      {/* Above the tab strip on purpose: whether residents can reach this
          campaign, and the link they use, matters on every tab. */}
      <EngagementPublicLinkCompact campaign={campaign} publicSlug={publicSlug} timeZone={workspaceCalendar.timeZone} />

      <PageTabNav
        tabs={campaignTabs}
        activeKey={activeTab}
        basePath={`/engagement/${campaign.id}`}
        searchParams={query}
        ariaLabel="Campaign sections"
      />

      <PageTabPanel tabKey="setup" active={activeTab === "setup"}>
        <div className="mt-6 min-w-0 space-y-6">
        {/*
          TWO GROUPS, IN THE ORDER A PLANNER WORKS. "Before publishing" holds
          only what a first public page needs: the publish checklist (link,
          description, where the map opens, comments, preview, go live), then
          the categories, then the questions that use those categories. The
          two-month review (October 12, 2026) found twelve sections here with
          the map area and public access last. Everything else is in Advanced,
          collapsed but still on the page, so no capability moved out of reach.
          Reporting back moved to Responses, where the comments it answers are.
        */}
        <section aria-labelledby="setup-before-publishing" className="min-w-0 space-y-6">
          <h2 id="setup-before-publishing" className="text-xl font-semibold tracking-tight text-foreground">
            {portalStateNow.isPubliclyReachable ? "Public page setup" : "Publication setup"}
          </h2>
          <CampaignPublishFlow
            campaign={campaign}
            campaignArea={publishChecklistMapArea(portalPlaceCandidates)}
            projectArea={portalPlaceCandidates.projectReference ?? null}
            timeZone={workspaceCalendar.timeZone}
          />

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h3 className="module-section-title">Comment categories</h3>
              </div>
            </div>

            <div className="mt-5">
              {canManageContextLayers ? <EngagementCategoryCreator campaignId={campaign.id} /> : null}
            </div>

            {categoriesUnreadable ? (
              <div className="mt-5">
                <StateBlock
                  tone="danger"
                  title="Comment categories unavailable"
                  description="OpenPlan cannot say whether this campaign has categories. Do not add duplicates on the strength of this screen. The list is missing, not empty."
                  compact
                />
              </div>
            ) : !(categories?.length) ? (
              <div className="mt-5">
                <EmptyState
                  title="No categories yet"
                  description="Add a few categories so comments can be sorted before you report on them."
                  compact
                />
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {categorySummaries.map((category) => (
                  <div key={category.categoryId} className="module-record-row">
                    <div className="module-record-head">
                      <div className="module-record-main">
                        <div className="module-record-kicker">
                          <StatusBadge tone="info">{category.label}</StatusBadge>
                          <StatusBadge tone={category.flaggedCount > 0 ? "warning" : "neutral"}>
                            {category.count} items
                          </StatusBadge>
                          {category.flaggedCount > 0 ? (
                            <StatusBadge tone="warning">{category.flaggedCount} flagged</StatusBadge>
                          ) : null}
                        </div>
                        <p className="module-record-summary">
                          {category.description || "No description yet. This category is available for classification."}
                        </p>
                      </div>
                    </div>
                    <MetaList>
                      <MetaItem>{Math.round(category.shareOfItems * 100)}% of campaign items</MetaItem>
                      <MetaItem>{category.pendingCount} pending</MetaItem>
                      <MetaItem>{category.approvedCount} approved</MetaItem>
                      <MetaItem>Last activity {fmtDateTime(category.lastActivityAt)}</MetaItem>
                    </MetaList>
                    {canManageContextLayers && categories?.find(row => row.id === category.categoryId) ? <EngagementCategoryEditor key={categories.find(row => row.id === category.categoryId)!.updated_at} campaignId={campaign.id} category={categories.find(row => row.id === category.categoryId)!} /> : null}
                  </div>
                ))}

                {uncategorizedSummary && uncategorizedSummary.count > 0 ? (
                  <div className="module-record-row">
                    <div className="module-record-head">
                      <div className="module-record-main">
                        <div className="module-record-kicker">
                          <StatusBadge tone="warning">{uncategorizedSummary.label}</StatusBadge>
                          <StatusBadge tone="warning">{uncategorizedSummary.count} items</StatusBadge>
                        </div>
                        <p className="module-record-summary">{uncategorizedSummary.description}</p>
                      </div>
                    </div>
                    <MetaList>
                      <MetaItem>{uncategorizedSummary.pendingCount} pending</MetaItem>
                      <MetaItem>{uncategorizedSummary.flaggedCount} flagged</MetaItem>
                      <MetaItem>Last activity {fmtDateTime(uncategorizedSummary.lastActivityAt)}</MetaItem>
                    </MetaList>
                  </div>
                ) : null}
              </div>
            )}
          </article>

          <EngagementSurveyBuilder
            campaignId={campaign.id}
            categories={builderCategories}
            initialQuestions={surveyQuestions}
            canWrite={canManageContextLayers}
          />
        </section>

        <SetupAdvancedGroup summary="Map layers, translations, offline comments, alternative participation methods, RTP, settings and public access.">
          <EngagementContextLayersPanel
            campaignId={campaign.id}
            layers={contextLayers.layers}
            readFailure={contextLayers.readFailure}
            canWrite={canManageContextLayers}
          />

          <CampaignTranslationsPanelLazy
            key={`${user.id}:${campaign.workspace_id}:${campaign.id}`}
            userId={user.id}
            workspaceId={campaign.workspace_id}
            snapshot={translationState.snapshot}
            campaignId={campaign.id}
            fields={translationState.fields}
            entries={translationState.entries}
            coverage={translationState.coverage}
            sourceLocale={translationState.sourceLocale}
            sourceLocaleStated={translationState.sourceLocaleStated}
            readFailures={translationState.readFailures}
            translationsReadable={translationState.translationsReadable}
            inventoryComplete={translationState.inventoryComplete}
            sourceLocaleReadable={translationState.sourceLocaleReadable}
            machineTranslationAvailable={machineTranslationAvailable}
            machineBatchMax={MACHINE_TRANSLATION_BATCH_MAX}
            acceptBatchMax={TRANSLATION_ACCEPT_BATCH_MAX}
            canWrite={canManageContextLayers}
          />

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Offline comments</p>
                <h2 className="module-section-title">Comments from other channels</h2>
                <p className="module-section-description">
                  Open house notes, comment cards, the project inbox. Comments not entered here are missing
                  from every summary on this page, and portal comments lean toward people with a device
                  and a data plan.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <CommentImportPanel campaignId={campaign.id} />
            </div>
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Taking part another way</p>
                <h2 className="module-section-title">Alternative participation methods</h2>
                <p className="module-section-description">
                  The contact a resident reaches when the page does not work for them, in your
                  agency&apos;s words, shown on the public portal in the resident&apos;s language.
                  OpenPlan makes no claim that the portal meets any accessibility standard, and this is
                  not one.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <CampaignAccessibilityEditor
                campaignId={campaign.id}
                portalIsLive={Boolean(campaign.share_token) && campaign.allow_public_submissions && !campaign.submissions_closed_at}
                initial={{
                  contactLabel: campaign.accessibility_contact_label,
                  contactEmail: campaign.accessibility_contact_email,
                  contactPhone: campaign.accessibility_contact_phone,
                  alternateFormats: campaign.accessibility_alternate_formats,
                }}
              />
            </div>
          </article>

          {/*
            THE RTP ATTACHMENT, VISIBLE FROM THE CAMPAIGN SIDE. These two columns
            were written only by the RTP cycle page's campaign creator and read by
            nothing on this console, so a moderator triaging comments collected
            for a plan could not see which plan. The display lives here; the edit
            lives in Campaign metadata below (the same PATCH the rest of the
            metadata uses).
          */}
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Regional plan</p>
                <h2 className="module-section-title">RTP attachment</h2>
                <p className="module-section-description">
                  The Regional Transportation Plan these comments feed, so they reach its comment
                  responses without being sorted again by hand.
                </p>
              </div>
            </div>
            <div className="mt-5">
              {campaign.rtp_cycle_id === null ? (
                <p className="text-sm text-muted-foreground">
                  This campaign is not attached to an RTP cycle. If its comments belong to a plan,
                  attach one under Campaign metadata below.
                </p>
              ) : rtpCycleUnreadable ? (
                <StateBlock
                  tone="danger"
                  title="Linked RTP cycle unavailable"
                  description="This campaign is attached to an RTP cycle, but that record could not be loaded. The attachment is still in place. This is a failed read, not a missing attachment."
                  compact
                />
              ) : !rtpCycle ? (
                <StateBlock
                  tone="warning"
                  title="Linked RTP cycle not found"
                  description="This campaign records an attachment to an RTP cycle, but no such cycle came back. It may have been deleted; the attachment can be cleared or repointed under Campaign metadata below."
                  compact
                />
              ) : (
                <div className="module-record-row">
                  <div className="module-record-head">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        <StatusBadge tone="info">{titleizeEngagementValue(rtpCycle.status)}</StatusBadge>
                        <span className="text-sm font-semibold text-foreground">{rtpCycle.title}</span>
                      </div>
                      <p className="module-record-summary">
                        {campaign.rtp_cycle_chapter_id === null
                          ? "Comments land on the whole plan. No specific chapter is targeted."
                          : rtpChapterUnreadable
                            ? "A specific chapter is targeted, but its record could not be read."
                            : rtpChapter
                              ? `Targeted chapter: ${rtpChapter.title}`
                              : "A specific chapter is targeted, but it could not be found. It may have been deleted."}
                      </p>
                    </div>
                  </div>
                  <MetaList>
                    <MetaItem>
                      <Link
                        href={`/rtp/${rtpCycle.id}`}
                        className="underline underline-offset-2 transition hover:text-foreground"
                      >
                        Open the RTP cycle
                      </Link>
                    </MetaItem>
                  </MetaList>
                </div>
              )}
            </div>
          </article>

          <EngagementSetupReuse campaignId={campaign.id} configurationVersionId={campaign.configuration_version_id} canWrite={canManageContextLayers} />
          <EngagementOperatorActions
            campaign={{ ...campaign, public_slug: publicSlug }}
            projects={(projects ?? []) as Array<{ id: string; name: string }>}
            categories={builderCategories}
            timeZone={workspaceCalendar.timeZone}
            calendar={{ timeZone: workspaceCalendar.timeZone, source: workspaceCalendar.source }}
          />
        </SetupAdvancedGroup>
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="responses" active={activeTab === "responses"}>
        <CampaignModerationSummary
          projectName={project?.name ?? null}
          projectUnreadable={projectUnreadable}
          itemsUnreadable={itemsUnreadable}
          reportsUnreadable={reportsUnreadable}
          counts={counts}
          handoffReadiness={handoffReadiness}
          reportCount={reportRecords.length}
          updatedAt={campaign.updated_at}
        />
        {canManageContextLayers ? <SurveyReviewQueue campaignId={campaign.id} calendar={{ timeZone: workspaceCalendar.timeZone, source: workspaceCalendar.source }} /> : null}
        <div className="mt-6 min-w-0 space-y-6">
        {/* Refresh Activity each time its tab opens. */}
        {activeTab === "responses" && <EngagementNotificationsInbox campaignId={campaign.id} initialNotifications={notifications} />}

        {locatedItems.length > 0 ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Geometry review</p>
                <h2 className="module-section-title">Mapped comments</h2>
                <p className="module-section-description">
                  Every item with a point, line, or area renders here, including pending and flagged items, so moderators can review geometry before approval.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <LocationDisplayMap
                privateAerialOrthos
                contextLayers={publishedContextLayers}
                items={locatedItems.map((item) => ({
                  id: item.id,
                  latitude: item.latitude,
                  longitude: item.longitude,
                  title: item.title,
                  body: item.body,
                  geometry: item.geometry,
                  votesCount: item.votes_count ?? 0,
                  color: item.category_id ? categoryColorById.get(item.category_id) ?? null : null,
                }))}
              />
            </div>
          </article>
        ) : null}

        {nearDuplicates && nearDuplicates.groupCount > 0 ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Moderation</p>
                <h2 className="module-section-title">Near-duplicate comments</h2>
                <p className="module-section-description">
                  Fuzzy trigram look-alikes the exact-duplicate check misses (paraphrases, typos, re-posts), a
                  screening aid to help collapse duplicates. Nothing is merged automatically.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <NearDuplicatesPanel analysis={nearDuplicates} snippetById={nearDuplicateSnippetById} />
            </div>
          </article>
        ) : null}

        {moderationQueue.queueItemCount > 0 ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Moderation</p>
                <h2 className="module-section-title">AI moderation assistance</h2>
                <p className="module-section-description">
                  A Claude pass over the review queue that flags possible toxicity, personal info, off-topic, or
                  spam with a rationale, a triage aid. It never changes a comment&rsquo;s status; a moderator
                  decides. Falls back to a deterministic PII/spam check when AI is offline.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <AiModerationPanel campaignId={campaign.id} queue={moderationQueue} />
            </div>
          </article>
        ) : null}

        {/*
          ONLY THE FIELDS EACH LIST DECLARES CROSS TO THE BROWSER. The saved rows
          also carry metadata_json, which holds each resident's connection code
          and browser string for the flood checks. Staff have no use for either.
        */}
        {canManageContextLayers && (items?.length ?? 0) > 0 && (
          <EngagementBulkModeration
            campaignId={campaign.id}
            items={((items ?? []) as BulkItem[]).map((item) => ({
              id: item.id,
              campaign_id: item.campaign_id,
              category_id: item.category_id,
              title: item.title,
              body: item.body,
              status: item.status,
              source_type: item.source_type,
              updated_at: item.updated_at,
            }))}
            categories={((categories ?? []) as Array<{ id: string; label: string }>).map((c) => ({
              id: c.id,
              label: c.label,
            }))}
          />
        )}

        {items?.length ? (
          <EngagementItemRegistry
            canWrite={canManageContextLayers}
            items={((items ?? []) as ItemRecord[]).map((item) => ({
              id: item.id,
              campaign_id: item.campaign_id,
              category_id: item.category_id,
              title: item.title,
              body: item.body,
              submitted_by: item.submitted_by,
              status: item.status,
              source_type: item.source_type,
              moderation_notes: item.moderation_notes,
              latitude: item.latitude,
              longitude: item.longitude,
              geometry: item.geometry,
              votes_count: item.votes_count,
              parent_item_id: item.parent_item_id,
              photo_url: photoUrlByItemId.get(item.id) ?? null,
              updated_at: item.updated_at,
            }))}
            categories={((categories ?? []) as Array<{ id: string; label: string }>).map((category) => ({
              id: category.id,
              label: category.label,
            }))}
            counts={counts}
          />
        ) : (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Moderation</p>
                <h2 className="module-section-title">Recent comments</h2>
                <p className="module-section-description">
                  {itemsUnreadable
                    ? "The comments on this campaign could not be read, so none can be listed here."
                    : "Create the first item to open moderation state inside this campaign."}
                </p>
              </div>
            </div>
            <div className="mt-5">
              {itemsUnreadable ? (
                // NOT "No comments yet". On a live campaign that sentence
                // says nobody in the community responded — the loudest false
                // claim this console can make, and a broken query cannot make
                // it.
                <StateBlock
                  tone="danger"
                  title="Campaign comments unavailable"
                  description="OpenPlan cannot say how much input this campaign has received. Nothing here means the campaign is empty. Reload, and if it keeps failing the error is reported at the top of this page."
                />
              ) : (
                <EmptyState
                  title="No comments yet"
                  description="Add internal notes, meeting observations, or moderated public input to start the campaign record."
                />
              )}
            </div>
          </article>
        )}

        {surveyResultsUnreadable ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Survey results</p>
                <h2 className="module-section-title">Response summary</h2>
              </div>
            </div>
            <div className="mt-5">
              <StateBlock
                tone="danger"
                title="Survey results unavailable"
                description="OpenPlan could not read this campaign's survey answers, so no count is shown. Reload the page. If it keeps failing, the error is at the top of this page."
                compact
              />
            </div>
          </article>
        ) : surveyResults.approvedResponseCount > 0 ? (
          <EngagementSurveyResults
            approvedResponseCount={surveyResults.approvedResponseCount}
            questions={surveyResults.questions}
          />
        ) : null}

        {/*
          REPORTING BACK, after the comments it answers. It sat on Setup, above
          the categories, before any comment existed; its sources are the
          approved comments listed above.
        */}
        <EngagementCloseLoopBuilder
          workspaceId={campaign.workspace_id}
          key={`${user.id}:${campaign.id}`}
          userId={user.id}
          campaignId={campaign.id}
          categories={builderCategories}
          initialEntries={closeLoopEntries.rows}
          initialReadError={Boolean(closeLoopEntries.error)}
          sourceItems={(items ?? []).filter(item => item.status === "approved").map(item => ({id:item.id,title:item.title || item.body.slice(0,120)}))}
        />
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="analysis" active={activeTab === "analysis"}>
        <div className="mt-6 min-w-0 space-y-6">
        <CrashCorroborationPanel
          {...crashCorroboration}
          moderationHref={`/engagement/${campaign.id}?tab=responses`}
        />
        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <p className="module-section-label">Analytics</p>
              <h2 className="module-section-title">Source and geography breakdown</h2>
              <p className="module-section-description">
                Review comment sources, location coverage and outstanding moderation needs.
              </p>
            </div>
          </div>

          {itemsUnreadable ? (
            <div className="mt-5">
              <StateBlock
                tone="danger"
                title="Source and geography breakdown unavailable"
                description="Every number in this panel comes from the campaign's comments, and that read failed. No mix is shown rather than a mix of zero."
                compact
              />
            </div>
          ) : sourceSummaries.every((source) => source.count === 0) ? (
            <div className="mt-5">
              <EmptyState title="No comment sources yet" description="Add comments to see where input comes from and how coverage looks on the map." compact />
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              {sourceSummaries
                .filter((source) => source.count > 0)
                .map((source) => (
                  <div key={source.sourceType} className="module-record-row">
                    <div className="module-record-head">
                      <div className="module-record-main">
                        <div className="module-record-kicker">
                          <StatusBadge tone="info">{titleizeEngagementValue(source.sourceType)}</StatusBadge>
                          <StatusBadge tone={source.flaggedCount > 0 ? "warning" : "neutral"}>{source.count} items</StatusBadge>
                          <StatusBadge tone={source.geolocatedCount > 0 ? "success" : "neutral"}>
                            <MapPinned className="h-3 w-3" />
                            {source.geolocatedCount} mapped
                          </StatusBadge>
                        </div>
                        <p className="module-record-summary">
                          {fmtPercent(source.shareOfItems)} of campaign intake. {source.pendingCount} pending, {source.approvedCount} approved, {source.rejectedCount} rejected.
                        </p>
                      </div>
                    </div>
                    <MetaList>
                      <MetaItem>{source.categorizedCount} categorized</MetaItem>
                      <MetaItem>{source.nonGeolocatedCount} non-geolocated</MetaItem>
                      <MetaItem>{source.flaggedCount} flagged</MetaItem>
                      <MetaItem>Last activity {fmtDateTime(source.lastActivityAt)}</MetaItem>
                    </MetaList>
                  </div>
                ))}
            </div>
          )}
        </article>

        {/*
          ANALYSIS PANELS LAST IN THIS COLUMN, deliberately. Every one of
          them is computed over responses, so before responses exist they are
          blank space between a planner and the moderation queue. Setup and
          moderation surfaces sit above them.
        */}
        {canManageContextLayers ? <EngagementSynthesisSources userId={user.id} workspaceId={campaign.workspace_id} campaignId={campaign.id} categories={builderCategories} /> : null}
        {campaign.ai_synthesis_json ? (
          <article className="module-section-surface" aria-label="Earlier synthesis record">
            <EngagementSynthesisPanel
              initialSynthesis={campaign.ai_synthesis_json}
              initialSynthesizedAt={campaign.ai_synthesized_at}
            />
          </article>
        ) : null}

        {(items?.length ?? 0) > 0 ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Participation insights</p>
                <h2 className="module-section-title">Heatmap and spatial hotspots</h2>
                <p className="module-section-description">
                  Where residents engaged, the mix of what they said, and a screening-grade test for
                  statistically elevated clusters of negative sentiment, the spatial signal no pure
                  comment tool surfaces. Not an inferential or representativeness finding.
                </p>
              </div>
            </div>
            <div className="mt-5">
              {/*
                The clustering radius is adjustable rather than fixed at 250 m.
                A single default is a claim about geographic scale, and this
                page serves a downtown block and a rural county equally — see
                `SpatialHotspotTuner`. The first render is still the server's,
                so this surface is complete before any JavaScript runs.
              */}
              <SpatialHotspotTuner
                campaignId={campaign.id}
                points={heatmapPoints}
                initialHotspots={hotspots}
                counts={counts}
                categories={
                  (categories ?? []) as Array<{ id: string; label: string | null; color?: string | null }>
                }
                intake={intakeTrend}
              />
            </div>
          </article>
        ) : null}

        {jointReadingIsPresentable(jointRepresentativeness) ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Representativeness</p>
                <h2 className="module-section-title">Participation screening comparison</h2>
                <p className="module-section-description">
                  The area-based screening infers who was reached from the tracts comments came from; the
                  self-reported screening asks respondents directly. They can disagree, and when they do the
                  area-based inference is the one that can be wrong about individuals. Only race / ethnicity is
                  comparable across the two. The rest of each vocabulary has no counterpart.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <JointRepresentativenessPanel
                joint={jointRepresentativeness}
                spatialScreeningAvailable={heatmapPoints.length > 0}
              />
            </div>
          </article>
        ) : null}

        {demographicsSource.state !== "not_collected" && demographicsSource.state !== "not_loaded" ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Representativeness</p>
                <h2 className="module-section-title">Respondent demographics (screening)</h2>
                <p className="module-section-description">
                  Optional, self-reported demographics of respondents, shown only as k-anonymized aggregates. A
                  screening cue to check whether outreach reached the whole community, not a statistical sample or a
                  civil-rights finding.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <DemographicsPanel source={demographicsSource} />
            </div>
          </article>
        ) : null}

        {heatmapPoints.length > 0 ? (
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <p className="module-section-label">Representativeness</p>
                <h2 className="module-section-title">Participation by area (screening)</h2>
                <p className="module-section-description">
                  An ecological, area-based check: did comments come disproportionately from higher- or lower-need
                  tracts than the study area as a whole? Inferred from geography over a self-selected sample. A cue
                  to check outreach reach, not a statistical sample or a civil-rights finding.
                </p>
              </div>
            </div>
            <div className="mt-5">
              <RepresentativenessPanel campaignId={campaign.id} initialResult={campaign.representativeness_json} />
            </div>
          </article>
        ) : null}
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="record" active={activeTab === "record"}>
        <EngagementReviewFiles
          campaignId={campaign.id}
          categories={categories ?? []}
          calendar={{ timeZone: workspaceCalendar.timeZone, source: workspaceCalendar.source }}
        />
        <div className="mt-6 min-w-0 space-y-6">
        <CampaignHandoffReadinessSection
          handoffReadiness={handoffReadiness}
          publicReviewCopyGuard={publicReviewCopyGuard}
          counts={counts}
          appendixReadiness={appendixReadiness}
          commentMatrixPreview={commentMatrixPreview}
          campaign={campaign}
          project={project}
          coveredProjects={reportProjects.data}
          projectCoverageUnreadable={projectCoverageUnreadable}
          projectUnreadable={projectUnreadable}
          readsIncomplete={projectUnreadable || categoriesUnreadable || itemsUnreadable}
          itemsUnreadable={itemsUnreadable}
          primarySource={primarySource}
          reportCount={reportRecords.length}
          linkedReportCount={campaignLinkedReports.length}
          packetAttentionCount={packetAttentionCount}
          recommendedReport={recommendedCampaignReport}
        />

        <CampaignLinkedReportsSection
          projectUnreadable={projectUnreadable}
          reportsUnreadable={reportsUnreadable || projectCoverageUnreadable}
          reportSectionLinksUnreadable={reportSectionLinksUnreadable}
          projectLinked={reportProjects.data.length > 0}
          reports={campaignLinkedReports}
          explicitlyLinkedReportCount={explicitlyLinkedReportCount}
          projectOnlyReportCount={projectOnlyReportCount}
          packetAttentionCount={packetAttentionCount}
          recommendedReport={recommendedCampaignReport}
          latestArtifactGeneratedAtByReportId={latestArtifactGeneratedAtByReportId}
        />
        </div>
      </PageTabPanel>

    </section>
  );
}
