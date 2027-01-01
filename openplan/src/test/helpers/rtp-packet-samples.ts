import { MODELING_CLAIM_STATUSES, modelingClaimReportLanguage } from "@/lib/models/evidence-backbone";
import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { RTP_CHAPTER_STATUS_OPTIONS, RTP_CYCLE_STATUS_OPTIONS, RTP_PORTFOLIO_ROLE_OPTIONS } from "@/lib/rtp/catalog";
import { buildRtpCommentResponseRecord } from "@/lib/rtp/comment-response";
import type { RtpExportHtmlInput, RtpExportModelingEvidence } from "@/lib/rtp/export";
import { buildRtpFiscalConstraint } from "@/lib/rtp/fiscal-constraint";
import { RTP_PRIORITY_CRITERIA } from "@/lib/rtp/priority-criteria";
import { rtpPriorityFrameworkRegistry } from "@/lib/rtp/priority-framework-binding";
import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";

const AT = "2026-01-02T03:04:05Z";
const MARKDOWN = "# One\n\n## Two\n\n### Three\n\nText with **bold**, *italics*, `code` and [a link](https://example.org).\n\n- item\n\n1. first\n\n> quote\n\n```\nblock\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n---\n";

/**
 * Made-up plans that together print every sentence, label and number format a
 * packet can. Each fact is drawn from its possible states by a fixed sequence,
 * so the plans are varied and always the same.
 */
export function samplePackets(): RtpExportHtmlInput[] {
  let seed = 7;
  const any = <T,>(...values: readonly T[]): T => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return values[((mixed ^ (mixed >>> 14)) >>> 0) % values.length];
  };
  const list = <T,>(length: number, make: (index: number) => T) => Array.from({ length }, (_, index) => make(index));
  const rate = (rating: () => number | undefined) => Object.fromEntries(RTP_PRIORITY_CRITERIA.map(({ key }) => [key, rating() ?? 0]));

  const plans = list(200, (index): RtpExportHtmlInput => {
    const calendar = any({ timeZone: "America/New_York", source: "workspace_setting" } as const, { timeZone: "UTC", source: "utc_fallback" } as const, null);
    const basisYear = any(2026, null);
    const inflation = any(0.03, null);
    const amountYears = any([null], [2026], [2024, 2026]);
    const cycle: RtpExportHtmlInput["cycle"] = {
      id: "plan", workspace_id: "workspace", title: "Plan", status: any(...RTP_CYCLE_STATUS_OPTIONS.map((o) => o.value), "other_status"),
      geography_label: any("Region", null), horizon_start_year: any(2026, null), horizon_end_year: 2050, adoption_target_date: any("2027-02-03", null),
      public_review_open_at: any(AT, null), public_review_close_at: any("2026-02-03", AT, null), summary: any("Summary", null), updated_at: AT,
    };
    const horizonBands = list(any(0, 1, 2, 3), (n) => ({ id: `band-${n}`, label: `Period ${n}`, startYear: 2026 + n * 9, endYear: 2034 + n * 9,
      escalationTargetYear: any(null, 2030), costEstimateBasis: "itemized" as const, sortOrder: n }));
    const revenues = any([9e7], [9e7, null], [100.5, 9e7, null], [100.5], [null]);
    const financialLines = horizonBands.flatMap((band) => [["revenue", any(...revenues)], ["operations_maintenance", any(null, 2000, 2000, 0)], ["other_cost", any(null, 300)]].flatMap(([kind, amount]) =>
      amount === null ? [] : [{ id: `${band.id}-${kind}`, horizonBandId: band.id, entryKind: kind as "revenue", sourceName: "Line", amount: Number(amount), amountBasisYear: any(...amountYears) }]));
    const complete = any(true, false);
    const linkedProjects = list(any(0, 1, 2, 4), (n) => {
      const row = { id: `project-${n}`, name: `Project ${n}`, status: any("active", null), delivery_phase: null, summary: any("Project summary", null) };
      const project = index % 10 === 0 ? null : row;
      return { id: `link-${n}`, project_id: row.id, portfolio_role: any("constrained", ...RTP_PORTFOLIO_ROLE_OPTIONS.map((o) => o.value), "other_role"),
        priority_rationale: any("Reason", null), priority_scores: any(null, rate(() => 5), rate(() => 2), rate(() => 1), { safety: 4 }, rate(() => any(undefined, undefined, 1, 2, 3, 4, 5))),
        horizon_band_id: (complete ? horizonBands[0] : any(...horizonBands, undefined))?.id ?? null, estimated_cost: complete ? 1234567 : any(1000.25, null),
        cost_basis_year: any(...amountYears), projects: project, project };
    });
    const campaigns = list(any(0, 1, 2), (n) => ({ id: `campaign-${n}`, title: "Campaign", status: "active", engagement_type: "comment_collection",
      summary: any("Campaign summary", null), rtp_cycle_chapter_id: any("chapter-0", null) }));
    const chapters = list(any(0, 1, 4), (n) => ({ id: `chapter-${n}`, title: any("Policy", "Adoption"), section_type: "policy", sort_order: n,
      status: any(...RTP_CHAPTER_STATUS_OPTIONS.map((o) => o.value), "other_status"), summary: any("Chapter summary", null), content_markdown: any(index ? "Text" : MARKDOWN, null) }));

    const comments = campaigns.length ? list(any(0, 1, 2, 4), (n) => ({ id: `comment-${n}`, campaignId: campaigns[0].id, parentCommentId: null, categoryId: null, title: null, body: "Comment",
      submittedBy: null, sourceType: any("public", "public", "internal"), status: "approved", metadata: null, createdAt: AT })) : [];
    const answered = any(true, false);
    const responses = list(any(1, 2, 4), (n) => ({ id: `response-${n}`, campaignId: "campaign-0", themeTitle: null, youSaid: "Heard", weDid: any("Done", null), aiAssisted: false,
      status: answered ? "published" : any("published", "draft"), citedCommentIds: any([`comment-${n}`], [`comment-${n}`], []), sortOrder: n, publishedAt: null, createdAt: AT }));
    const unread = any("campaigns", "comments", "responses", ...list(9, () => null));

    const claim = { track: "assignment" as const, claimStatus: any(...MODELING_CLAIM_STATUSES), statusReason: "Status reason", reasons: any(["Reason"], []), decidedAt: null,
      validationSummary: { passed: 1, warned: 2, failed: 3, missingRequiredMetricKeys: [], requiredMetricKeys: [] } };
    const graded = any(true, true, false);
    const modelingEvidence = list(any(0, 1, 1), () => ({
      countyRunId: "run", runName: any("Run", null), geographyLabel: any("Area", null), stage: any("assignment", null), updatedAt: any(AT, null),
      evidence: {
        claimDecision: graded ? claim : null, reportLanguage: any(modelingClaimReportLanguage(claim), modelingClaimReportLanguage(claim), null), sourceManifests: any([{ sourceLabel: "Source" }], []),
        validationResults: any(["pass", "warn", "fail"].map((status) => ({ metricLabel: "Check", detail: "Detail", status })), []),
      },
    })) as unknown as RtpExportModelingEvidence[];

    // Most plans repeat one funding case, because some sentences need every project to agree.
    const fundingCase = () => any(
      { need: 5000, awarded: 0, expected: null }, { need: 5000, awarded: 0 }, { need: 5000, awarded: 1000, expected: 4000 }, { need: 0, awarded: 0 }, { need: 5000, awarded: 5000 },
      { need: 5000, awarded: 5000, invoice: ["paid", 5000] }, { need: 5000, awarded: 5000, invoice: ["submitted", 1000] }, { need: 5000, awarded: 1000, invoice: ["paid", 9000] },
      { need: 5000, awarded: 5000, invoice: ["submitted", null] }, { need: 5000, awarded: 5000, award: { latest_handoff_revision_id: "revision" } },
      { need: 5000, awarded: 5000, award: { current_handoff_revision_id: "revision" } }, { need: 5000, awarded: 5000, award: { spending_status: "fully_spent" } },
      { need: 5000, awarded: 5000, award: { spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: 5000, closed_at: AT } },
    ) as { need: number; awarded: number; expected?: number | null; award?: object; invoice?: [string, number | null] };
    const shared = any(fundingCase(), fundingCase(), null);
    const fundingSnapshot = any(true, true, true, false) ? buildPortfolioFundingSnapshot({ projects: linkedProjects.map((_, n) => {
      const facts = shared ?? fundingCase();
      const [status, amount] = facts.invoice ?? [];
      return {
        profile: { funding_need_amount: facts.need, local_match_need_amount: 0 },
        awards: facts.awarded ? [{ id: `award-${n}`, awarded_amount: facts.awarded, match_amount: 0, ...facts.award }] : [],
        opportunities: facts.expected === undefined ? [] : [{ decision_state: "pursue", opportunity_status: "open", expected_award_amount: facts.expected }],
        invoices: facts.invoice ? [{ funding_award_id: `award-${n}`, status, amount, net_amount: amount, retention_percent: 0, retention_amount: 0 }] : [],
      };
    }) }) : null;
    const citation = () => ({ candidateId: "copy", kbDocumentId: null, documentTitle: any("Budget", null), page: 3, quote: "Quote", divergentFields: any([], [{}]) as never });

    return {
      cycle, chapters, linkedProjects, campaigns, priorityCriteria: resolveRtpPriorityCriteria(any(null, ...rtpPriorityFrameworkRegistry.descriptors)),
      options: {
        performanceResults: [],
        documentTitle: any("Plan", "Packet"), sectionKeys: [], calendar, horizonBands, financialLines, fundingSnapshot, modelingEvidence,
        publicReviewSummary: any({ label: "", detail: "", tone: "info", actionItems: [], waitingCommentCount: 1, readyCommentCount: 2, heldCommentCount: comments.filter(c => c.sourceType === "internal").length } as const, null) as never,
        fiscalConstraint: any(true, true, true, false) ? buildRtpFiscalConstraint({
          cycleHorizonStartYear: cycle.horizon_start_year, cycleHorizonEndYear: cycle.horizon_end_year, cycleFinancialBasisYear: basisYear,
          annualInflationRate: inflation, bands: horizonBands, lines: financialLines,
          projects: linkedProjects.map((link) => ({ linkId: link.id, projectId: link.project_id, projectName: link.project?.name ?? null, portfolioRole: link.portfolio_role,
            horizonBandId: link.horizon_band_id, estimatedCost: link.estimated_cost, costBasisYear: link.cost_basis_year })),
        }) : null,
        transcriptions: any(true, true, false) ? Object.fromEntries([...linkedProjects, ...financialLines].map(({ id }) => [id, any(citation(), undefined)])) as never : null,
        commentResponse: any(true, true, true, false) ? buildRtpCommentResponseRecord({
          campaigns: campaigns.map((c) => ({ id: c.id, title: c.title, summary: null, status: null, engagementType: null, chapterId: null, updatedAt: null })),
          comments, responses, unreadable: { campaigns: unread === "campaigns", comments: unread === "comments", responses: unread === "responses" },
        }) : null,
      },
    };
  });
  return [...plans, pricedAfterSpending()];
}

/** A project in one period and revenue in the next, each priced in a later year than its money is spent. */
function pricedAfterSpending(): RtpExportHtmlInput {
  const horizonBands = [2027, 2036].map((year, n) => ({ id: `band-${n}`, label: `Period ${n}`, startYear: year, endYear: year + 8,
    escalationTargetYear: year, costEstimateBasis: "itemized" as const, sortOrder: n }));
  const financialLines = [{ id: "late-revenue", horizonBandId: "band-1", entryKind: "revenue" as const, sourceName: "Line", amount: 9e7, amountBasisYear: 2040 }];
  const project = { id: "project", name: "Project", status: "active", delivery_phase: null, summary: null };
  const link = { id: "link", project_id: project.id, portfolio_role: "constrained", priority_rationale: null, priority_scores: null,
    horizon_band_id: "band-0", estimated_cost: 1000, cost_basis_year: 2030, projects: project, project };
  return {
    cycle: { id: "plan", workspace_id: "workspace", title: "Plan", status: "draft", geography_label: null, horizon_start_year: 2027, horizon_end_year: 2044,
      adoption_target_date: null, public_review_open_at: null, public_review_close_at: null, summary: null, updated_at: AT },
    chapters: [], linkedProjects: [link], campaigns: [], priorityCriteria: resolveRtpPriorityCriteria(null),
    options: {
      sectionKeys: [], horizonBands, financialLines,
      fiscalConstraint: buildRtpFiscalConstraint({
        cycleHorizonStartYear: 2027, cycleHorizonEndYear: 2044, cycleFinancialBasisYear: 2026, annualInflationRate: 0.03, bands: horizonBands, lines: financialLines,
        projects: [{ linkId: link.id, projectId: project.id, projectName: project.name, portfolioRole: link.portfolio_role,
          horizonBandId: link.horizon_band_id, estimatedCost: link.estimated_cost, costBasisYear: link.cost_basis_year }],
      }),
    },
  };
}

/** One plan with yearly results. Kept out of the plans above, so files made before results existed keep their full comparison. */
export function sampleResultsPacket(): RtpExportHtmlInput {
  const [plan] = samplePackets();
  return { ...plan, options: { ...plan.options!, fiscalConstraint: null, performanceResults: [2021, 2023, 2024, 2025].map((yr) => ({
    id: String(yr), yr, rtp_cycle_id: "plan", measure_id: "measure", label: "Travel", plan_title: "Earlier plan",
    own_plan: yr !== 2021, value: "1234.5", source: "Survey", unit: "minutes", target_value: yr === 2024 ? null : "1247",
    target_year: 2030, unit_differs: yr === 2021, difference: yr === 2023 ? "-12.5" : null, corrects: null, withdrawn: yr === 2025,
  })) } };
}
