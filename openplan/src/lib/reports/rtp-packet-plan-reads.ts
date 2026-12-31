import { loadMatchEvidence, matchFacts, type MatchFacts } from "@/lib/projects/match-coverage";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildProjectFundingSnapshot, buildPortfolioFundingSnapshot, portfolioReimbursementAsFirstCounted } from "@/lib/projects/funding";
import { getRtpPacketPresetAlignment, rtpPacketSectionKeys } from "@/lib/reports/catalog";
import { savedMatchScans, buildRtpPacketPlanRecord, commentRevision, readPacketRecord, reportFacts, savedSections, type PacketKey, type RtpLivePlan } from "./rtp-packet-plan";
import { buildRtpCycleReadiness, buildRtpCycleWorkflowSummary, buildRtpPublicReviewSummary, planReviewNow } from "@/lib/rtp/catalog";
import {
  modelingEvidenceMarkup, normalizeRtpLinkedProjects, resolveEnabledSectionKeys,
  type RtpExportCampaign, type RtpExportChapter, type RtpExportLinkedProject, type RtpExportSectionKey,
} from "@/lib/rtp/export";
import {
  loadReportModelingEvidence, packetCitations, packetFiscalConstraint,
  RTP_EXPORT_CAMPAIGN_COLUMNS, RTP_EXPORT_LINKED_PROJECT_COLUMNS, RTP_EXPORT_PORTFOLIO_COLUMNS, type RtpExportInputCycleRow,
} from "@/lib/rtp/export-input";
import {
  readPerformanceResults, resultsNotInstalled, RTP_FINANCIAL_ASSUMPTION_COLUMNS, RTP_HORIZON_BAND_COLUMNS, toRtpFinancialLine, toRtpHorizonBand,
  type RtpFinancialAssumptionRow, type RtpHorizonBandRow,
} from "@/lib/rtp/financial-element-queries";
import {
  buildRtpCommentResponseRecord, countPlanComments, PUBLIC_COMMENT_FIELDS, type CountedComment, toPublicComment, toPublicResponse, type CommentRow, type ResponseRow,
} from "@/lib/rtp/comment-response";
import { loadedTranscriptions, TRANSCRIPTION_CANDIDATE_COLUMNS, TRANSCRIPTION_RUN_COLUMNS, type JoinedCandidate } from "@/lib/rtp/extraction/provenance-queries";
import { groupByProject, readPlanFunding, readPlanProjectLinks, type PlanFundingAwardRow, type PlanFundingProfileRow, type PlanFundingReads, type PlanReadError } from "@/lib/rtp/plan-reads";
import { resolveRtpPriorityFrameworkForWorkspace } from "@/lib/rtp/priority-framework-binding";
import { parseWorkspaceHomeGeography } from "@/lib/workspaces/home-geography";
import { resolveWorkspaceTimeZone } from "@/lib/time/workspace-calendar";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";

type OfPlan = { rtp_cycle_id: string; updated_at: string | null };
type CommentBody = Pick<CommentRow, "id" | "campaign_id" | "updated_at" | "body">;
type SectionRow = { report_id: string; section_key: string; enabled: boolean; sort_order: number };
type Cycle = RtpExportInputCycleRow & { workspaces?: Record<string, unknown> | null };
export type RtpPacketTarget = {
  reportId: string; cycle: Cycle; generated: boolean; title: string | null;
  modelId: string | null; source: Record<string, unknown> | null;
};

const counted = { exactCount: true };
const count = { count: "exact" } as const;
const incomplete = "This plan has more records than could be read.";
const financial = ["financial_element", "project_lists"] as const;
const engagement = ["engagement_posture", "comment_response"] as const;

/** The projects and campaigns of these plans, with every column a packet comparison needs, so the plan list and the comparison share one answer. */
export async function readRegionalPlanRows(client: Pick<SupabaseClient, "from">, workspaceId: string, planIds: readonly string[]) {
  const [links, campaigns] = await Promise.all([
    readPlanProjectLinks<RtpExportLinkedProject & OfPlan>(client, planIds, RTP_EXPORT_LINKED_PROJECT_COLUMNS + ", rtp_cycle_id, updated_at"),
    readRegionalCampaigns(client, workspaceId, planIds),
  ]);
  return { planIds: new Set(planIds), links, campaigns };
}
export type RegionalPlanReads = Awaited<ReturnType<typeof readRegionalPlanRows>> & { funding: Promise<PlanFundingReads> };

const readRegionalCampaigns = (client: Pick<SupabaseClient, "from">, workspaceId: string, planIds: readonly string[]) =>
  readEveryPageByIds<RtpExportCampaign & OfPlan>(planIds, (ids, from, to) => client.from("engagement_campaigns")
    .select(RTP_EXPORT_CAMPAIGN_COLUMNS + ", rtp_cycle_id, updated_at", count).in("rtp_cycle_id", ids).eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false }).order("id", { ascending: true }).range(from, to), incomplete, counted);

/** The same project can appear on several plans, each with the same one-to-one profile. */
function portfolioProfiles(links: ReturnType<typeof normalizeRtpLinkedProjects>): PlanFundingReads["profiles"] {
  const byProject = new Map<string, PlanFundingProfileRow | null>();
  const unread = { data: null, error: { message: "The linked project match targets could not be verified." } };
  for (const { project_id, project } of links) {
    const joined = (project as { project_funding_profiles?: PlanFundingProfileRow | PlanFundingProfileRow[] | null } | null)?.project_funding_profiles;
    if (project?.id !== project_id || joined === undefined || (Array.isArray(joined) && (joined.length > 1 || (joined.length === 1 && !joined[0])))) return unread;
    const profile = Array.isArray(joined) ? joined[0] ?? null : joined;
    if (profile && profile.project_id !== project_id) return unread;
    const prior = byProject.get(project_id);
    if (prior !== undefined && (prior?.local_match_need_amount !== profile?.local_match_need_amount
      || prior?.funding_need_amount !== profile?.funding_need_amount || prior?.updated_at !== profile?.updated_at)) return unread;
    byProject.set(project_id, profile);
  }
  return { data: [...byProject.values()].flatMap(row => row ?? []), error: null };
}

/** The registry already reads each report's cycle. A shared cycle needs one set of section inputs. */
export async function loadRtpLivePlans(
  supabase: unknown, workspaceId: string, targets: readonly RtpPacketTarget[], detail = false, regional?: RegionalPlanReads
) {
  const plans = new Map<string, RtpLivePlan>();
  const failures: Array<{ label: string; error: PlanReadError }> = [];
  if (!targets.length) return { plans, failures };
  const client = supabase as Pick<SupabaseClient, "from">;
  const cycles = new Map(targets.map(({ cycle }) => [cycle.id, cycle]));
  const all = [...cycles.keys()];
  const shared = regional && all.every((id) => regional.planIds.has(id)) ? regional : undefined;
  const wanted = new Map(all.map((id) => [id, new Set<RtpExportSectionKey>()]));
  const cached: ReturnType<typeof buildRtpPacketPlanRecord>["chapters"] = Object.create(null);
  const records = new Set<string>();
  const generated = new Set<string>();
  const matchIds = new Set<string>();
  // Each plan's comment text, by the revisions it was digested at. A plan with those revisions needs no text read.
  const commentTexts = new Map<string, string>();
  for (const target of targets) {
    const keys = savedSections(target.source);
    const saved = readPacketRecord(target.source);
    if (keys && resolveEnabledSectionKeys(keys).includes("portfolio_posture")) {
      for (const scan of savedMatchScans(target.source)) matchIds.add(scan.projectId);
    }
    if (saved) records.add(target.cycle.id);
    if (saved?.commentRevision && saved.commentText && target.source?.rtpCycleId === target.cycle.id) {
      commentTexts.set(target.cycle.id + saved.commentRevision, saved.commentText);
    }
    if (keys) for (const key of resolveEnabledSectionKeys(keys)) wanted.get(target.cycle.id)!.add(key);
    if (target.generated) generated.add(target.cycle.id);
    if (detail) for (const key of ["portfolio_posture", "engagement_posture"] as const) wanted.get(target.cycle.id)!.add(key);
    // Only accept a witness from the same cycle. Match the full database timestamp, including microseconds.
    if (saved && target.source?.rtpCycleId === target.cycle.id && !saved.unavailable.includes("chapter_digest")) {
      for (const [id, value] of Object.entries(saved.chapters)) {
        if (value.revision && Number.isFinite(Date.parse(value.revision)) && (!cached[id]?.revision || value.revision > cached[id].revision!)) cached[id] = value;
      }
    }
  }
  const needs = (...keys: RtpExportSectionKey[]) => all.filter((id) => keys.some((key) => wanted.get(id)!.has(key)));
  const printed = (...keys: RtpExportSectionKey[]) => needs(...keys).filter((id) => records.has(id));
  const costed = needs(...financial);
  const hasPortfolio = needs("portfolio_posture").length > 0;
  const linkColumns = hasPortfolio ? RTP_EXPORT_PORTFOLIO_COLUMNS
    : costed.length ? "id, project_id, portfolio_role, horizon_band_id, estimated_cost, cost_basis_year, projects(id, name, updated_at)"
    : "id, project_id";
  const children = <Row>(ids: string[], table: string, columns: string, sort?: string) =>
    readEveryPageByIds<Row & OfPlan>(ids, (batch, from, to) => {
      let query = client.from(table).select(columns + ", rtp_cycle_id, updated_at", count).in("rtp_cycle_id", batch);
      if (sort) query = query.order(sort, { ascending: true });
      if (table === "rtp_horizon_bands") query = query.order("start_year", { ascending: true });
      return query.order("id", { ascending: true }).range(from, to);
    }, incomplete, counted);
  const [chapters, links, campaigns, bands, lines, sections, citations, results] = await Promise.all([
    children<RtpExportChapter>(all, "rtp_cycle_chapters", needs("chapter_digest", "adoption_readiness").length
      ? "id, title, section_type, status, sort_order" : "id, status, sort_order", "sort_order"),
    shared ? shared.links : readPlanProjectLinks<RtpExportLinkedProject & OfPlan>(client, all, linkColumns + ", rtp_cycle_id, updated_at"),
    shared ? shared.campaigns : readRegionalCampaigns(client, workspaceId, all),
    children<RtpHorizonBandRow>(costed, "rtp_horizon_bands", RTP_HORIZON_BAND_COLUMNS, "sort_order"),
    children<RtpFinancialAssumptionRow>(needs("financial_element"), "rtp_financial_assumptions", RTP_FINANCIAL_ASSUMPTION_COLUMNS, "created_at"),
    readEveryPageByIds<SectionRow>(targets.map((t) => t.reportId), (ids, from, to) => client.from("report_sections")
      .select("id, report_id, section_key, enabled, sort_order", count).in("report_id", ids)
      .order("sort_order", { ascending: true }).order("id", { ascending: true }).range(from, to), incomplete, counted),
    readEveryPageByIds<JoinedCandidate & OfPlan>(printed(...financial), (ids, from, to) => client.from("rtp_extraction_candidates")
      .select("rtp_cycle_id, " + TRANSCRIPTION_CANDIDATE_COLUMNS + ", rtp_extraction_runs!run_id(" + TRANSCRIPTION_RUN_COLUMNS + ")", count)
      .in("rtp_cycle_id", ids).eq("status", "accepted").order("id", { ascending: true }).range(from, to), incomplete, counted),
    readPerformanceResults(client, workspaceId, printed("financial_element"), "document"),
  ]);

  const resultsError = resultsNotInstalled(results.error) ? null : results.error;
  const campaignIds = (ids: string[]) => (campaigns.data ?? []).filter((c) => ids.includes(c.rtp_cycle_id)).map((c) => c.id);
  const funded = needs("portfolio_posture");
  const portfolio = normalizeRtpLinkedProjects((links.data ?? []).filter((link) => funded.includes(link.rtp_cycle_id)));
  // trg_rtp_cycle_chapters_updated_at runs before every UPDATE (20260409000037).
  // The id is read on every pass so inserts, removals and changed revisions cannot disappear.
  const digests = printed("chapter_digest");
  const changed = (chapters.data ?? []).filter((c) => digests.includes(c.rtp_cycle_id) &&
    (!c.updated_at || cached[c.id]?.revision !== c.updated_at));
  const models = new Map<string, Awaited<ReturnType<typeof loadReportModelingEvidence>>>();
  const modelIds = [...new Set(targets.flatMap((t) => t.modelId && records.has(t.cycle.id) ? [t.modelId] : []))];
  // Comments can arrive after generation. Count them once per plan for release review,
  // without adding a disabled section to the packet or reading comment bodies.
  const reviewPlans = new Set([...generated, ...needs(...engagement)]);
  const [comments, responses, funding, texts] = await Promise.all([
    readEveryPageByIds<CountedComment>(campaignIds([...reviewPlans]), (ids, from, to) => client.from("engagement_items")
      .select(PUBLIC_COMMENT_FIELDS, count)
      .in("campaign_id", ids).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to), incomplete, counted),
    readEveryPageByIds<ResponseRow>(campaignIds(printed("comment_response")), (ids, from, to) => client.from("engagement_closeloop_entries")
      .select("id, campaign_id, you_said, we_did, status, source_item_ids, sort_order, published_at, created_at", count)
      .in("campaign_id", ids).order("id", { ascending: true }).range(from, to), incomplete, counted),
    shared && portfolio.length ? shared.funding : readPlanFunding(client, portfolio.map((l) => l.project_id), workspaceId, portfolioProfiles(portfolio)),
    readEveryPageByIds<RtpExportChapter & OfPlan>(changed.map((c) => c.id), (ids, from, to) => client.from("rtp_cycle_chapters")
      .select("id, rtp_cycle_id, updated_at, summary, content_markdown", count).in("id", ids)
      .order("id", { ascending: true }).range(from, to), incomplete, counted),
    Promise.all(modelIds.map(async (id) => {
      models.set(id, await loadReportModelingEvidence({
        supabase: client, audit: { warn() {} }, workspaceId, reportId: targets.find((t) => t.modelId === id)!.reportId,
        modelingCountyRunId: id, auditEventPrefix: "rtp_modeling",
      }));
    })),
  ]);

  // A vote or a translation moves a comment's revision and leaves its text alone, so the text decides.
  const responseOf = (id: string, bodies?: ReadonlyMap<string, CommentBody>) => {
    const linked = (campaigns.data ?? []).filter((c) => c.rtp_cycle_id === id);
    const own = new Set(linked.map((c) => c.id));
    return buildRtpCommentResponseRecord({
      campaigns: linked.map((c) => ({ id: c.id, title: c.title, summary: c.summary, status: c.status,
        engagementType: c.engagement_type, chapterId: c.rtp_cycle_chapter_id, updatedAt: c.updated_at })),
      comments: (comments.data ?? []).filter((c) => own.has(c.campaign_id) && c.status === "approved").map((c) => toPublicComment({
        ...c, body: bodies?.get(c.id)?.body ?? null, submitted_by: null, title: null, parent_item_id: null,
        metadata_json: { visibility: c.visibility, private_note: c.private_note, internal_note: c.internal_note },
      })),
      responses: (responses.data ?? []).filter((r) => own.has(r.campaign_id)).map(toPublicResponse),
      unreadable: { campaigns: !!campaigns.error, comments: !!comments.error, responses: !!responses.error },
    });
  };
  const moved = printed("comment_response").flatMap((id) => {
    const { entries } = responseOf(id);
    return entries.length && !commentTexts.has(id + commentRevision(entries)) ? [{ id, entries }] : [];
  });
  const bodies = await readEveryPageByIds<CommentBody>(moved.flatMap(({ entries }) => entries.map(({ comment }) => comment.id)), (ids, from, to) =>
    client.from("engagement_items").select("id, campaign_id, updated_at, body", count).in("id", ids)
      .order("id", { ascending: true }).range(from, to), incomplete, counted);
  const bodyById = new Map(bodies.data?.map((c) => [c.id, c]));

  for (const [label, error] of [
    ["the chapters of this RTP cycle", chapters.error ?? texts.error],
    ["the projects linked to this RTP cycle", links.error],
    ["the engagement campaigns on this RTP cycle", campaigns.error],
    ["the plan periods of this RTP cycle", bands.error],
    ["the financial lines of this RTP cycle", lines.error],
    ["the performance results of this RTP cycle", resultsError],
    ["this report's sections", sections.error],
    ["the public comments on this RTP cycle", comments.error ?? bodies.error],
    ["the published responses", responses.error],
    ["the sources of project costs", citations.error],
    ["the funding records of the linked projects", funding.profiles.error],
    ["the funding awards on the projects in this RTP cycle", funding.awards.error],
    ["the funding opportunities on the projects in this RTP cycle", funding.opportunities.error],
    ["the reimbursement invoices on the projects in this RTP cycle", funding.invoices.error],
    ...[...models.values()].map((m) => ["the model evidence", m.error] as const),
  ] as const) if (error) failures.push({ label, error });
  const textById = new Map(texts.data?.map((t) => [t.id, t]));
  const profileById = new Map(funding.profiles.data?.map((p) => [p.project_id, p]));
  const awards = groupByProject(funding.awards.data);
  const opportunities = groupByProject(funding.opportunities.data);
  const invoices = groupByProject(funding.invoices.data);
  const fundingUnread = links.error || funding.profiles.error || funding.awards.error || funding.opportunities.error || funding.invoices.error;
  const matchAwards = new Map<string, PlanFundingAwardRow[]>();
  for (const { project } of portfolio) {
    if (project && matchIds.has(project.id)) matchAwards.set(project.id, awards.get(project.id) ?? []);
  }
  const snapshots = new Map<string, ReturnType<typeof buildProjectFundingSnapshot>>();
  const matchByProject = new Map<string, MatchFacts>();
  if (!fundingUnread && matchAwards.size) {
    const contributions = await loadMatchEvidence(client, workspaceId, matchAwards);
    if (contributions.problem) failures.push({ label: "match contributions", error: { message: contributions.problem } });
    for (const [id, rows] of matchAwards) {
      const snapshot = buildProjectFundingSnapshot({ profile: profileById.get(id), awards: rows, contributions,
        opportunities: opportunities.get(id), invoices: invoices.get(id) });
      snapshots.set(id, snapshot);
      if (!snapshot.comparableFunding) matchByProject.set(id, matchFacts(snapshot));
    }
  }
  /** Null when the text could not be read, or was saved again while it was being read. */
  const readText = (id: string, entries: ReturnType<typeof responseOf>["entries"]) => {
    if (!entries.length) return undefined;
    const known = commentTexts.get(id + commentRevision(entries));
    if (known) return known;
    return entries.every(({ comment }) => {
      const read = bodyById.get(comment.id);
      return read && read.updated_at === comment.updatedAt && read.campaign_id === comment.campaignId;
    }) ? undefined : null;
  };
  const workspace = targets[0].cycle.workspaces;
  const calendar = workspace ? resolveWorkspaceTimeZone(workspace) : null;
  const priorityCriteria = resolveRtpPriorityFrameworkForWorkspace(parseWorkspaceHomeGeography(workspace)).criteria;

  const now = new Date();
  for (const [id, cycle] of cycles) {
    const ofPlan = <Row extends { rtp_cycle_id: string }>(rows: Row[] | null) => rows?.filter((r) => r.rtp_cycle_id === id) ?? [];
    const keys = wanted.get(id)!;
    const contents = ofPlan(chapters.data);
    let textMissing = false;
    for (const c of contents) {
      if (!digests.includes(id) || (c.updated_at && cached[c.id]?.revision === c.updated_at)) continue;
      const full = textById.get(c.id);
      if (!full || full.rtp_cycle_id !== id || full.updated_at !== c.updated_at) textMissing = true;
      else Object.assign(c, full);
    }
    const projects = normalizeRtpLinkedProjects(ofPlan(links.data));
    const periodRows = ofPlan(bands.data);
    const lineRows = ofPlan(lines.data);
    const periods = periodRows.map(toRtpHorizonBand);
    const ledger = lineRows.map(toRtpFinancialLine);
    const copied = ofPlan(citations.data);
    const linked = ofPlan(campaigns.data);
    const ids = new Set(linked.map((c) => c.id));
    const items = comments.data?.filter((c) => ids.has(c.campaign_id)) ?? [];
    const oneChapter = linked.filter((c) => c.rtp_cycle_chapter_id).length;
    const wholePlan = linked.length - oneChapter;
    const counts = !campaigns.error && !comments.error && reviewPlans.has(id) ? countPlanComments(items) : null;
    const readiness = buildRtpCycleReadiness({
      geographyLabel: cycle.geography_label, horizonStartYear: cycle.horizon_start_year, horizonEndYear: cycle.horizon_end_year,
      adoptionTargetDate: cycle.adoption_target_date, publicReviewOpenAt: cycle.public_review_open_at, publicReviewCloseAt: cycle.public_review_close_at,
    });
    const reviewNow = planReviewNow(cycle, { calendar, now, campaigns: campaigns.error ? null : linked });
    const publicReview = counts && buildRtpPublicReviewSummary({
      status: cycle.status, publicReviewOpenAt: cycle.public_review_open_at, publicReviewCloseAt: cycle.public_review_close_at,
      cycleLevelCampaignCount: wholePlan, chapterCampaignCount: oneChapter, reviewNow,
      packets: { examined: true, recordCount: 1, generatedCount: generated.has(id) ? 1 : 0 },
      waitingCommentCount: counts.pending + counts.flagged, approvedCommentCount: counts.approved, readyCommentCount: counts.ready,
    });
    const fund = (historic = false) => fundingUnread || !keys.has("portfolio_posture") ? null : buildPortfolioFundingSnapshot({
      projects: projects.flatMap(({ project }) => {
        if (!project) return [];
        const rows = awards.get(project.id) ?? [];
        const saved = !historic && snapshots.get(project.id);
        return [saved ? { snapshot: saved, awards: rows } : {
          profile: profileById.get(project.id),
          awards: historic ? rows.map(award => ({ ...award, funding_opportunity_id: null })) : rows,
          opportunities: opportunities.get(project.id), invoices: invoices.get(project.id),
        }];
      }), capturedAt: null,
    });
    const snapshot = fund();
    const oldGap = targets.some((t) => t.cycle.id === id && t.source && t.source.planRecord === undefined) ? fund(true) : null;
    const firstCounted = oldGap && { ...oldGap, ...portfolioReimbursementAsFirstCounted(projects.flatMap(({ project }) =>
      project ? [{ awards: awards.get(project.id) ?? [], invoices: invoices.get(project.id) ?? [] }] : [])) };
    const unavailable: PacketKey[] = [];
    if (!workspace) unavailable.push("cycle_overview", "adoption_readiness", "appendix_references", "portfolio_posture", "traffic_modeling");
    if (chapters.error || links.error || campaigns.error) unavailable.push("counts");
    if (chapters.error) unavailable.push("chapter_digest", "adoption_readiness");
    if (textMissing) unavailable.push("chapter_digest");
    if (links.error || campaigns.error) unavailable.push("cycle_overview");
    if (links.error || bands.error || citations.error) unavailable.push(...financial);
    if (lines.error || resultsError) unavailable.push("financial_element");
    if (!snapshot) unavailable.push("portfolio_posture");
    if (campaigns.error) unavailable.push("chapter_digest");
    if (!counts) unavailable.push(...engagement);
    if (responses.error) unavailable.push("comment_response");
    const commentResponse = records.has(id) && keys.has("comment_response") ? responseOf(id, bodyById) : null;
    const facts = records.has(id) ? buildRtpPacketPlanRecord({
      cycle, chapters: contents, linkedProjects: projects, campaigns: linked, priorityCriteria,
      options: {
        performanceResults: ofPlan(results.data),
        sectionKeys: [...keys], calendar, fundingSnapshot: snapshot, financialLines: ledger, horizonBands: periods,
        publicReviewSummary: publicReview && counts && { ...publicReview, waitingCommentCount: counts.pending + counts.flagged, readyCommentCount: counts.ready, heldCommentCount: counts.held },
        fiscalConstraint: costed.includes(id) ? packetFiscalConstraint(cycle, projects, periods, ledger) : null,
        transcriptions: packetCitations(loadedTranscriptions(copied, copied.flatMap((c) => c.rtp_extraction_runs ?? [])), cycle, projects, periods, ledger),
        commentResponse,
      },
    }, unavailable, { chapters: cached, commentText: commentResponse ? readText(id, commentResponse.entries) : null }) : undefined;
    const rows: RtpLivePlan["rows"] = {
      plan: [{ name: cycle.title, changedAt: cycle.updated_at }],
      chapters: chapters.error ? null : contents.map((c) => ({ name: c.title, changedAt: c.updated_at, status: c.status })),
      periods: bands.error ? null : periodRows.map((b) => ({ name: b.label, changedAt: b.updated_at })),
      financialLines: lines.error ? null : lineRows.map((l) => ({ name: l.source_name, changedAt: l.updated_at })),
      campaigns: campaigns.error ? null : linked.map((c) => ({ name: c.title, changedAt: c.updated_at })),
      projects: links.error ? null : ofPlan(links.data).map((link, i) => {
        const project = projects[i].project;
        const edited = project?.updated_at;
        return { name: project?.name ?? "Linked project", changedAt: edited && (!link.updated_at ||
          Date.parse(edited) > Date.parse(link.updated_at)) ? edited : link.updated_at };
      }),
    };
    for (const target of targets.filter((t) => t.cycle.id === id)) {
      const choices = sections.data?.filter((s) => s.report_id === target.reportId)
        .map((s) => ({ sectionKey: s.section_key, enabled: s.enabled, sortOrder: s.sort_order }));
      const model = target.modelId ? models.get(target.modelId) : null;
      plans.set(target.reportId, {
        rows, matchByProject, sectionKeys: choices ? rtpPacketSectionKeys(choices) ?? [] : null,
        facts: facts && reportFacts(facts, cycle, target.title,
          model && !model.error ? modelingEvidenceMarkup(model.items, calendar) : null,
          model?.error ? [...unavailable, "traffic_modeling"] : unavailable),
        preset: choices ? getRtpPacketPresetAlignment({ cycleStatus: cycle.status, sections: choices }) : null,
        readiness, workflow: buildRtpCycleWorkflowSummary({ status: cycle.status, readiness, reviewNow }),
        reviewNow, publicReview, campaignCounts: campaigns.error ? null : { wholePlan, oneChapter }, comments: counts, funding: snapshot, fundingAsFirstCounted: firstCounted,
      });
    }
  }
  return { plans, failures };
}
