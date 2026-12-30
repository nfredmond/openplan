import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { describe, expect, it } from "vitest";
import { buildRtpExportHtml, DEFAULT_RTP_EXPORT_SECTION_KEYS, normalizeRtpLinkedProjects, packetCountMarkup } from "@/lib/rtp/export";

import { buildRtpFiscalConstraint } from "@/lib/rtp/fiscal-constraint";
import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";
import { RTP_PRIORITY_CRITERIA } from "@/lib/rtp/priority-criteria";
import { US_CA_RTP_PRIORITY_FRAMEWORK } from "@/lib/rtp/frameworks/us-ca";

// A real resolved framework, not a hand-written fixture: these builders are
// being asked to prove they render the basis they were GIVEN.
const CA_CRITERIA = resolveRtpPriorityCriteria(US_CA_RTP_PRIORITY_FRAMEWORK);


describe("buildRtpExportHtml", () => {
  it('renders exact managed cents and unassessed gaps after a stored JSON round trip',()=>{
    const award={id:'00000000-0000-4000-8000-000000000001',latest_handoff_revision_id:'00000000-0000-4000-8000-000000000002',current_handoff_revision_id:'00000000-0000-4000-8000-000000000002',currency_code:'USD',awarded_amount:'0.01',match_amount:'0.00'};
    const snapshot=buildPortfolioFundingSnapshot({projects:[{profile:null,awards:[award,{...award,id:'00000000-0000-4000-8000-000000000003',awarded_amount:'0.02'}]}]});
    const render=(fundingSnapshot:ReturnType<typeof buildPortfolioFundingSnapshot>)=>buildRtpExportHtml({priorityCriteria:CA_CRITERIA,cycle:{id:'synthetic-cycle',workspace_id:'synthetic-workspace',title:'Synthetic RTP',status:'draft',geography_label:null,horizon_start_year:2027,horizon_end_year:2050,adoption_target_date:null,public_review_open_at:null,public_review_close_at:null,summary:null,updated_at:'2026-10-18T00:00:00Z'},chapters:[],linkedProjects:[],campaigns:[],options:{fundingSnapshot}});
    const html=render(JSON.parse(JSON.stringify(snapshot)));
    expect(html).not.toContain("awardId");
    expect(html).not.toContain("revisionId");
    // The saved reason tells staff which totals to use. The plan states the limit instead.
    expect(snapshot.reason).toContain("Use exact version");
    expect(html).not.toContain("Use exact version");
    expect(html).toContain("$0.03 awarded");
    expect(html).not.toMatch(/award-version|unbound invoice|0.03 USD/);
    expect(html).toContain("Reimbursements not assessed");
    expect(html).toContain('<strong>Not assessed</strong><br/><span class="muted">uncovered after likely dollars, not counting local match</span>');
    for (const [release, net] of [[50, "$50"], [100, "$0"]] as const) {
      const closed = { ...award, awarded_amount: 100, spending_status: "fully_spent",
        closure_basis: "reconciled_with_balance", closure_released_amount: release };
      const plan = buildPortfolioFundingSnapshot({ projects: [{ profile: null, awards: [closed] }] });
      const exported = render(JSON.parse(JSON.stringify(plan)));
      const legacy = render(buildPortfolioFundingSnapshot({ projects: [{ profile: null, awards: [{
        awarded_amount: 100, spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: release,
      }] }] }));
      expect(legacy).toContain("Committed ($" + release + ".00 released at closeout)");
      expect(legacy).toContain("$100 in recorded award limits before releases");
      expect(exported).toContain(net + " committed");
      expect(exported).toContain("$100 in recorded award limits before releases");
      expect(exported).toContain("$" + release + ".00 released at closeout");
    }
    const unset=buildPortfolioFundingSnapshot({projects:[{profile:{funding_need_amount:100},awards:[]},{profile:null,awards:[]}]});
    expect(render(unset)).toContain('uncovered after likely dollars, not counting local match or 1 project with no funding need set</span>');
    const none=render(buildPortfolioFundingSnapshot({projects:[{profile:null,awards:[]},{profile:null,awards:[]}]}));
    expect(none).toContain('<strong>Not known</strong><br/><span class="muted">uncovered after likely dollars, not counting local match or 2 projects with no funding need set</span>');
    const call=(amount:number|null)=>render(buildPortfolioFundingSnapshot({projects:[{profile:{funding_need_amount:100},awards:[],opportunities:[{decision_state:'pursue',expected_award_amount:amount}]}]}));
    expect(call(40)).toContain('<strong>$60</strong><br/><span class="muted">uncovered');
    expect(call(null)).toContain('<strong>At most $100</strong><br/><span class="muted">uncovered');
    expect(call(null)).toContain('No amount on 1 pursued call, so gaps could be fewer or smaller.');
    const zero=buildPortfolioFundingSnapshot({projects:[{profile:null,awards:[{...award,awarded_amount:'0.00'}]}]});
    expect(render(zero)).toContain("$0 awarded");
  });

  it("opens with the plan at a glance before its sections", () => {
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-scan",
        workspace_id: "workspace-scan",
        title: "2027 RTP",
        status: "draft",
        geography_label: "Nevada County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: "2026-06-01T00:00:00.000Z",
        public_review_open_at: "2026-04-20T00:00:00.000Z",
        public_review_close_at: "2026-05-20T00:00:00.000Z",
        summary: "Cycle summary",
        updated_at: "2026-04-16T00:00:00.000Z",
      },
      chapters: [
        {
          id: "chapter-scan",
          title: "Financial plan",
          section_type: "financial_plan",
          status: "ready_for_review",
          summary: "Chapter summary",
          guidance: "",
          content_markdown: "Draft content",
          sort_order: 10,
        },
      ],
      linkedProjects: normalizeRtpLinkedProjects([
        {
          id: "link-scan",
          project_id: "project-scan",
          portfolio_role: "constrained",
          priority_rationale: "Priority rationale",
          projects: {
            id: "project-scan",
            name: "Main Street Safety",
            status: "active",
            delivery_phase: "analysis",
            summary: "Project summary",
          },
        },
      ]),
      campaigns: [
        {
          id: "campaign-scan",
          title: "Planwide comments",
          status: "active",
          engagement_type: "comment_collection",
          summary: "Collect planwide feedback",
          rtp_cycle_chapter_id: null,
        },
      ],
      options: { sectionKeys: ["cycle_overview", "adoption_readiness"] },
    });

    expect(html).toContain('<p class="eyebrow">At a glance</p>');
    // A note to staff does not belong on a board copy.
    expect(html).not.toContain("completeness pass");
    expect(html).toContain("1/1</strong> chapter complete or ready");
    expect(html).toContain("Sections:</strong> Plan overview · Adoption status");
    expect(html.indexOf("At a glance")).toBeLessThan(html.indexOf("Plan overview</h2>"));
  });

  it("prints the comment counts and leaves the advice to staff out", () => {
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-1",
        workspace_id: "workspace-1",
        title: "2027 RTP",
        status: "public_review",
        geography_label: "Nevada County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: "2026-06-01T00:00:00.000Z",
        public_review_open_at: "2026-04-20T00:00:00.000Z",
        public_review_close_at: "2026-05-20T00:00:00.000Z",
        summary: "Cycle summary",
        updated_at: "2026-04-16T00:00:00.000Z",
      },
      chapters: [
        {
          id: "chapter-1",
          title: "Consultation and engagement",
          section_type: "engagement",
          status: "ready_for_review",
          summary: "Chapter summary",
          guidance: "Chapter guidance",
          content_markdown: "Draft content",
          sort_order: 10,
        },
      ],
      linkedProjects: normalizeRtpLinkedProjects([
        {
          id: "link-1",
          project_id: "project-1",
          portfolio_role: "constrained",
          priority_rationale: "Priority rationale",
          projects: {
            id: "project-1",
            name: "Main Street Safety",
            status: "active",
            delivery_phase: "analysis",
            summary: "Project summary",
          },
        },
      ]),
      campaigns: [
        {
          id: "campaign-1",
          title: "Planwide comments",
          status: "active",
          engagement_type: "comment_collection",
          summary: "Collect planwide feedback",
          rtp_cycle_chapter_id: null,
        },
      ],
      options: {
        documentTitle: "Board packet",
        publicReviewSummary: {
          label: "Comment-response foundation ready",
          detail: "5 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
          tone: "success",
          actionItems: ["Carry approved comments into the board-ready response summary."],
          cycleLevelCampaignCount: 1,
          chapterLevelCampaignCount: 0,
          waitingCommentCount: 0,
          readyCommentCount: 5,
        },
      },
    });

    expect(html).toContain("Comments: 5 approved and sorted by topic, 0 waiting for review");
    expect(html).not.toContain("Comment-response foundation ready");
    expect(html).not.toContain("ready for packet handoff");
    // The drafting instruction would read as plan text.
    expect(html).not.toContain("Chapter guidance");
    expect(html).toContain("Draft content");
  });

  it("exports the funding figures and keeps the staff review of them out", () => {
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-funding",
        workspace_id: "workspace-funding",
        title: "2027 RTP",
        status: "draft",
        geography_label: "Nevada County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: "2026-06-01T00:00:00.000Z",
        public_review_open_at: "2026-04-20T00:00:00.000Z",
        public_review_close_at: "2026-05-20T00:00:00.000Z",
        summary: "Cycle summary",
        updated_at: "2026-05-10T00:00:00.000Z",
      },
      chapters: [],
      linkedProjects: normalizeRtpLinkedProjects([
        {
          id: "link-funding",
          project_id: "project-funding",
          portfolio_role: "constrained",
          priority_rationale: "Primary implementation package.",
          projects: {
            id: "project-funding",
            name: "SR-49 safety package",
            status: "active",
            delivery_phase: "programming",
            summary: "Safety implementation package.",
            updated_at: "2026-05-09T10:00:00.000Z",
          },
        },
      ]),
      campaigns: [],
      options: {
        sectionKeys: ["portfolio_posture"],
        fundingSnapshot: {
          capturedAt: "2026-05-10T12:00:00.000Z",
          latestSourceUpdatedAt: "2026-05-10T12:00:00.000Z",
          linkedProjectCount: 1,
          trackedProjectCount: 1,
          fundedProjectCount: 0,
          likelyCoveredProjectCount: 1,
          gapProjectCount: 1,
          committedFundingAmount: 500000,
          likelyFundingAmount: 750000,
          totalPotentialFundingAmount: 1250000,
          unfundedAfterLikelyAmount: 250000,
          paidReimbursementAmount: 0,
          outstandingReimbursementAmount: 500000,
          uninvoicedAwardAmount: 500000,
          awardRiskCount: 0,
          label: "Partially funded",
          reason: "Likely dollars do not yet cover the full RTP implementation need.",
          reimbursementLabel: "Reimbursement not complete",
          reimbursementReason: "A paid reimbursement record is not yet complete.",
        },
      },
    });

    expect(html).toContain("<h3>Project funding</h3>");
    expect(html).toContain("Partially funded");
    expect(html).toContain("$500,000<");
    expect(html).toContain("$250,000<");
    expect(html).toContain("SR-49 safety package");
    expect(html).not.toMatch(/operator/i);
    expect(html).toContain("does not promise or predict an award");
    expect(html).toContain("establish legal compliance or authorize spending");
    expect(html).not.toMatch(/grant-award/i);
    expect(html).not.toMatch(/legal (?:sign-off|approval|determination) (?:is|was) (?:ready|complete|granted)/i);
    expect(html).not.toMatch(/autonomous (?:approval|planning|decision) (?:is|was) (?:ready|complete|granted)/i);
  });

  it("embeds .chapter-markdown styles and wraps tables in standalone exports", () => {
    const chapterMarkdown = [
      "## Existing conditions",
      "",
      "> Screening-grade only — not for regulatory use.",
      "",
      "| Facility | Observed | Modeled |",
      "| --- | ---: | ---: |",
      "| SR-174 | 73,666 | 34,775 |",
    ].join("\n");

    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-standalone",
        workspace_id: "workspace-standalone",
        title: "2027 RTP",
        status: "draft",
        geography_label: "Nevada County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: null,
        public_review_open_at: null,
        public_review_close_at: null,
        summary: "Cycle summary",
        updated_at: "2026-04-16T00:00:00.000Z",
      },
      chapters: [
        {
          id: "chapter-standalone",
          title: "Existing conditions",
          section_type: "performance",
          status: "ready_for_review",
          summary: "",
          guidance: "",
          content_markdown: chapterMarkdown,
          sort_order: 10,
        },
      ],
      linkedProjects: [],
      campaigns: [],
      options: { documentTitle: "Board packet" },
    });

    expect(html).not.toContain("No editorial guidance");
    expect(html).not.toContain("Chapter campaigns");
    expect(html).toMatch(/<style>[\s\S]*\.chapter-markdown\s*\{/);
    expect(html).toMatch(/<style>[\s\S]*\.chapter-markdown-table-wrap\s*\{/);
    expect(html).toContain('<div class="chapter-markdown-table-wrap">');
    expect(html).toMatch(/<div class="chapter-markdown-table-wrap">\s*<table/);
    expect(html).toMatch(/<td[^>]*>73,666<\/td>/);
  });

  it("renders assignment modeling evidence beside model-backed RTP language", () => {
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-modeling",
        workspace_id: "workspace-modeling",
        title: "2027 RTP",
        status: "draft",
        geography_label: "Nevada County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: null,
        public_review_open_at: null,
        public_review_close_at: null,
        summary: "Cycle summary",
        updated_at: "2026-04-24T00:00:00.000Z",
      },
      chapters: [
        {
          id: "chapter-modeling",
          title: "Existing conditions",
          section_type: "performance",
          status: "ready_for_review",
          summary: "Model-backed existing conditions.",
          guidance: "",
          content_markdown: "The screening run identifies capacity stress on SR-174.",
          sort_order: 10,
        },
      ],
      linkedProjects: [],
      campaigns: [],
      options: {
        documentTitle: "Board packet",
        modelingEvidence: [
          {
            countyRunId: "county-run-1",
            runName: "Nevada County assignment screening",
            geographyLabel: "Nevada County, CA",
            stage: "validated-screening",
            updatedAt: "2026-04-24T01:00:00.000Z",
            evidence: {
              claimDecision: {
                track: "assignment",
                claimStatus: "screening_grade",
                statusReason: "Worst matched facility APE 237.62% exceeds the 50% claim-grade threshold.",
                reasons: ["Worst matched facility APE 237.62% exceeds the 50% claim-grade threshold."],
                validationSummary: {
                  passed: 3,
                  warned: 1,
                  failed: 1,
                  missingRequiredMetricKeys: [],
                  requiredMetricKeys: ["assignment_final_gap", "critical_absolute_percent_error"],
                },
                decidedAt: "2026-04-24T01:00:00.000Z",
              },
              reportLanguage:
                "Screening-grade modeling result. Use for planning context only, and include the validation caveats before making any outward claim.",
              sourceManifests: [
                {
                  id: "source-1",
                  sourceKey: "observed_count_validation",
                  sourceKind: "local_public_counts",
                  sourceLabel: "Observed count validation",
                  sourceUrl: null,
                  sourceVintage: "2026",
                  geographyId: "06057",
                  geographyLabel: "Nevada County, CA",
                  licenseNote: "Public agency count data.",
                  citationText: "Observed public count validation for Nevada County.",
                },
              ],
              validationResults: [
                {
                  id: "validation-1",
                  track: "assignment",
                  metricKey: "critical_absolute_percent_error",
                  metricLabel: "Critical facility absolute percent error",
                  observedValue: 237.62,
                  thresholdValue: 50,
                  thresholdMaxValue: null,
                  thresholdComparator: "lte",
                  status: "fail",
                  blocksClaimGrade: true,
                  detail: "Worst matched facility APE 237.62% exceeds the 50% claim-grade threshold.",
                  sourceManifestId: "source-1",
                  evaluatedAt: "2026-04-24T01:00:00.000Z",
                },
              ],
            },
          },
        ],
      },
    });

    expect(html).toContain("Traffic modeling</h2>");
    expect(html).toContain("Screening-grade modeling result");
    expect(html).toContain("Worst matched facility APE 237.62% exceeds the 50% claim-grade threshold.");
    expect(html).toContain("3 pass · 1 warning · 1 fail");
    expect(html).toContain("Observed count validation");
    expect(html).not.toContain("Export proof");
    expect(html).not.toContain("KPI rows");
  });

  it("renders the adoption record checklist in adoption readiness", () => {
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-adoption",
        workspace_id: "workspace-adoption",
        title: "2027 RTP",
        status: "public_review",
        geography_label: "Nevada County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: "2026-06-15T00:00:00.000Z",
        public_review_open_at: "2026-04-20T00:00:00.000Z",
        public_review_close_at: "2026-05-20T00:00:00.000Z",
        summary: "Cycle summary",
        updated_at: "2026-05-09T00:00:00.000Z",
      },
      chapters: [
        {
          id: "chapter-adoption",
          title: "Adoption package and compliance appendix",
          section_type: "compliance",
          status: "ready_for_review",
          summary: "Resolution and findings are staged for board review.",
          guidance: "Keep final resolution references attached after adoption.",
          content_markdown: "Draft adoption record",
          sort_order: 70,
        },
      ],
      linkedProjects: [],
      campaigns: [],
      options: { sectionKeys: ["adoption_readiness"] },
    });

    expect(html).not.toContain("Board packet readiness, public-review dates");
    expect(html).toContain(
      '<strong>Adoption and compliance chapter:</strong> Ready for Review<br/><span class="muted">Adoption package and compliance appendix</span>'
    );
    // A row with nothing missing prints its value and no sentence under it.
    expect(html).toContain("<li><strong>Chapters:</strong> 1 of 1 complete or ready for review</li>");
  });

  it("renders structured priority scores + generated rationale in the portfolio posture packet", () => {
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-why",
        workspace_id: "ws-why",
        title: "2027 RTP",
        status: "draft",
        geography_label: "Yolo County",
        horizon_start_year: 2027,
        horizon_end_year: 2050,
        adoption_target_date: null,
        public_review_open_at: null,
        public_review_close_at: null,
        summary: null,
        updated_at: "2026-04-16T00:00:00.000Z",
      },
      chapters: [],
      linkedProjects: normalizeRtpLinkedProjects([
        {
          id: "link-why",
          project_id: "project-why",
          portfolio_role: "constrained",
          priority_rationale: "free text fallback",
          priority_scores: { vmt_reduction: 3, ghg_reduction: 3, safety: 3 },
          projects: {
            id: "project-why",
            name: "SR-49 Complete Street",
            status: "active",
            delivery_phase: "analysis",
            summary: "Project summary",
          },
        },
      ]),
      campaigns: [],
      options: { sectionKeys: ["portfolio_posture"] },
    });

    expect(html).toContain("Priority mix");
    expect(html).toContain("Partial score 50/100 · 3 of 8 criteria rated");
    expect(html).not.toContain("Moderate priority");
    expect(html).toContain("0 high · 0 moderate · 0 lower · 1 partial · 0 unscored");
    // A scored project shows the generated structured narrative, not the free-text fallback.
    expect(html).toContain("Reduces VMT");
    expect(html).not.toContain("free text fallback");
  });

});

describe("export assessment coverage", () => {
  function exportScores(scores: Record<string, number>[]) {
    return buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-coverage", workspace_id: "workspace-coverage", title: "Assessment fixture",
        status: "draft", geography_label: null, horizon_start_year: null, horizon_end_year: null,
        adoption_target_date: null, public_review_open_at: null, public_review_close_at: null,
        summary: null, updated_at: "2026-12-15T00:00:00Z",
      },
      chapters: [], campaigns: [],
      linkedProjects: normalizeRtpLinkedProjects(scores.map((priority_scores, index) => ({
        id: `link-${index}`, project_id: `project-${index}`, portfolio_role: "candidate",
        priority_scores, priority_rationale: `Saved rationale ${index}`,
        projects: { id: `project-${index}`, name: `Project ${index}`, status: "draft", delivery_phase: null, summary: null },
      }))),
      options: { sectionKeys: ["portfolio_posture"] },
    });
  }

  it("exports partial coverage without granting a tier or inventing a complete average", () => {
    const html = exportScores([{ safety: 2 }, {}]);
    expect(html).toContain("Partial score 11/100 · 1 of 8 criteria rated");
    expect(html).toContain("Candidate · Draft · Not scored");
    expect(html).toContain("0 high · 0 moderate · 0 lower · 1 partial · 1 unscored");
    expect(html).toContain("Priority tiers and averages require ratings on all 8 criteria. No complete assessments are available.");
    expect(html).toContain("Unrated criteria remain unassessed and contribute no points");
    expect(html).toContain("Saved rationale 1");
    expect(html).not.toMatch(/Lower priority|a lower-priority project|average score/i);
  });

  it("exports complete-only tier counts and average alongside partial and unrated records", () => {
    const full = Object.fromEntries(RTP_PRIORITY_CRITERIA.map((criterion) => [criterion.key, 3]));
    const html = exportScores([{ safety: 2 }, full, {}]);
    expect(html).toContain("1 high · 0 moderate · 0 lower · 1 partial · 1 unscored");
    expect(html).toContain("Priority 100/100 (High priority) · 8 of 8 criteria rated");
    expect(html).toContain("The average score for complete assessments (1 of 3) is 100/100.");
    expect(html).toContain("Partial scores carry no rank.");
  });

  it("exports unrated coverage even when no project has a score", () => {
    const html = exportScores([{}, { safety: 0 }]);
    // Once for the plan, not once under every project.
    expect(html.match(/scored/gi)).toEqual(["scored"]);
    expect(html).toContain("No project in this plan is scored against the priority criteria.");
    expect(html).not.toContain("average score");
    expect(html).not.toContain("Priority 0/100");
  });
});

describe("the document a board reads", () => {
  const cycle = {
    id: "cycle-board", workspace_id: "workspace-board", title: "2050 Regional Transportation Plan",
    status: "public_review", geography_label: "Example region", horizon_start_year: 2027, horizon_end_year: 2050,
    adoption_target_date: null, public_review_open_at: null, public_review_close_at: null,
    summary: "A plan for the region.", updated_at: "2026-12-15T00:00:00Z",
  };
  const bands = [
    { id: "near", label: "Near term", startYear: 2027, endYear: 2030 },
    { id: "long", label: "Long term", startYear: 2041, endYear: 2050 },
  ];
  const project = (id: string, role: string, band: string | null, cost: number | string) => ({
    id: `link-${id}`, project_id: id, portfolio_role: role, priority_rationale: null,
    horizon_band_id: band, estimated_cost: cost, cost_basis_year: 2026,
    projects: { id, name: `Project ${id}`, status: "active", delivery_phase: null, summary: null },
  });

  function render(options: Parameters<typeof buildRtpExportHtml>[0]["options"] = {}) {
    return buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA, cycle, chapters: [], campaigns: [],
      linkedProjects: normalizeRtpLinkedProjects([
        project("d", "candidate", null, 5),
        project("c", "illustrative", "long", "2100000.55"),
        project("b", "candidate", "near", 900000),
        project("a", "constrained", "near", 1840000),
      ]),
      options: { horizonBands: bands, ...options },
    });
  }

  it("is headed with the report's own title over the plan's, and with the plan's alone when there is no report", () => {
    const packet = render({ documentTitle: "2050 plan board packet" });
    expect(packet).toContain("<title>2050 plan board packet</title>");
    expect(packet).toContain("<h1>2050 plan board packet</h1>");
    expect(packet).toContain("<p>2050 Regional Transportation Plan</p>");
    const exported = render({ documentTitle: null });
    expect(exported).toContain("<h1>2050 Regional Transportation Plan</h1>");
    expect(exported).not.toContain("<p>2050 Regional Transportation Plan</p>");
  });

  it("prints whole-dollar costs without cents and keeps the cents a cost really has", () => {
    const html = render();
    expect(html).toContain("Project a: $1,840,000 (2026 dollars)");
    expect(html).toContain("Project c: $2,100,000.55 (2026 dollars)");
    expect(html).not.toContain(".00");
  });

  it.each([
    ["the whole plan", undefined],
    ["a packet in its own order, with no appendix", ["project_lists", "cycle_overview", "comment_response"]],
  ])("lists the sections of %s exactly as it prints them", (_name, sectionKeys) => {
    const doc = new DOMParser().parseFromString(render(sectionKeys ? { sectionKeys } : {}), "text/html");
    const printed = [...doc.querySelectorAll("h2.section-title")].map((heading) => heading.textContent);
    const listed = [...doc.querySelectorAll("p")].find((p) => p.textContent?.startsWith("Sections:"))!;
    expect(listed.textContent).toBe(`Sections: ${printed.join(" · ")}`);
    expect(printed).toContain("Traffic modeling");
    expect(printed).toHaveLength(sectionKeys ? sectionKeys.length + 1 : DEFAULT_RTP_EXPORT_SECTION_KEYS.length + 1);
    for (const heading of doc.querySelectorAll("h2.section-title")) {
      expect(heading.nextElementSibling, `${heading.textContent} prints nothing`).toBeTruthy();
    }
    expect(doc.body.textContent).not.toContain("undefined");
  });

  it("keeps a printed project card whole, and lets a chapter run over pages", () => {
    const html = render();
    expect(html).toContain(".card, li { break-inside: avoid; }");
    expect(html).toContain(".card.chapter, .card.funding { break-inside: auto; }");
  });

  it("keeps a heading and its introduction with the table or card after them", () => {
    const fiscalConstraint = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026, annualInflationRate: null,
      bands: [{ ...bands[0], escalationTargetYear: null, costEstimateBasis: "itemized", sortOrder: 0 }], lines: [], projects: [],
    });
    const doc = new DOMParser().parseFromString(render({ fiscalConstraint }), "text/html");
    const rule = doc.querySelector("style")!.textContent!.match(/([^{}]+)\{ break-after: avoid; \}/)![1].trim();
    const financial = [...doc.querySelectorAll("h2")].find((heading) => heading.textContent === "Financial element")!;
    const verdict = financial.nextElementSibling!;
    const explanation = verdict.nextElementSibling!;
    expect(explanation.nextElementSibling!.className).toBe("financial-table-wrap");
    for (const element of [financial, verdict, explanation]) expect(element.matches(rule), element.textContent!).toBe(true);
    // The last line of a card must not tie the card to the next one.
    const card = new DOMParser().parseFromString('<div class="card"><h3>Trail</h3><p>Cost</p></div>', "text/html");
    expect(card.querySelector("h3")!.matches(rule)).toBe(true);
    expect(card.querySelector("p")!.matches(rule)).toBe(false);
  });

  it("counts one project as one project", () => {
    const summary = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent;
    expect(summary(packetCountMarkup({ chapterCompleteCount: 1, chapterReadyForReviewCount: 0 } as never, [{}] as never, [], []))).toContain("1/1 chapter complete or ready");
    expect(summary(packetCountMarkup({} as never, [], [{}] as never, [{}] as never))).toMatch(/1 project\s+1 engagement campaign\s/);
    expect(summary(packetCountMarkup({} as never, [], [{}, {}] as never, []))).toMatch(/2 projects\s+0 engagement campaigns\s/);
  });

  it("lists periods in order, projects with no period last, and candidates after the plan's own lists", () => {
    const html = render();
    const headings = [...html.matchAll(/<h3>([^<]*·[^<]*)<\/h3>/g)].map((match) => match[1]);
    expect(headings).toEqual([
      "Near term (2027–2030) · Constrained",
      "Near term (2027–2030) · Candidate",
      "Long term (2041–2050) · Illustrative",
      "No period assigned · Candidate",
    ]);
  });

  it("gives costs priced in different years a subtotal each, as the period table refuses to add them", () => {
    const priced = (id: string, cost: number, year: number | null) =>
      ({ ...project(id, "constrained", "near", cost), cost_basis_year: year });
    const html = (rate: number | null) => buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA, chapters: [], campaigns: [],
      cycle: { ...cycle, financial_basis_year: 2025, annual_inflation_rate: rate },
      linkedProjects: normalizeRtpLinkedProjects([priced("a", 100, 2020), priced("b", 199.5, 2025), priced("c", 0.5, null)]),
      options: { horizonBands: bands, sectionKeys: ["project_lists"] },
    });
    for (const rate of [null, 0.05]) {
      expect(html(rate)).toContain("$100 in 2020 dollars and $200 in 2025 dollars across 3 projects");
      expect(html(rate)).not.toContain("$300");
    }
  });

  it("reconciles every cost to the cent and lists each ledger source in its period", () => {
    const financialLines = [
      { id: "r", entryKind: "revenue" as const, sourceName: "Sales tax", amount: 100 },
      { id: "m", entryKind: "operations_maintenance" as const, sourceName: "Operations", amount: 10.25 },
      { id: "d", entryKind: "other_cost" as const, sourceName: "Debt & reserves", amount: "5.55" },
    ].map((line) => ({ ...line, horizonBandId: "near", amountBasisYear: 2026 }));
    const fiscalConstraint = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026, annualInflationRate: null,
      bands: [{ ...bands[0], escalationTargetYear: null, costEstimateBasis: "itemized", sortOrder: 0 }],
      lines: financialLines, projects: [{ linkId: "a", projectId: "a", projectName: "Trail",
        portfolioRole: "constrained", horizonBandId: "near", estimatedCost: 30, costBasisYear: 2026 }],
    });
    const html = render({ fiscalConstraint, financialLines });
    expect(html).toContain("<th>Other costs</th><th>Total cost</th>");
    expect(html).toContain("<td>$100</td><td>$30</td><td>$10.25</td><td>$5.55</td><td>$45.80</td><td>$54.20</td>");
    expect(html).toContain("Other costs: Debt &amp; reserves, $5.55 (2026 dollars)");
    expect(html).toContain("Revenue: Sales tax, $100 (2026 dollars)");
    expect(html).not.toMatch(/before escalation|Expenditure year/);
    const inflated = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026, annualInflationRate: 0.03,
      bands: [{ ...bands[0], escalationTargetYear: 2029, costEstimateBasis: "itemized", sortOrder: 0 }],
      lines: financialLines, projects: [],
    });
    expect(render({ fiscalConstraint: inflated, financialLines })).toContain("Recorded amounts before escalation. Expenditure year 2029.");
  });

  it("says which project is not counted because it is priced after its period spends the money", () => {
    const fiscalConstraint = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026, annualInflationRate: 0.03,
      bands: [{ ...bands[0], escalationTargetYear: 2027, costEstimateBasis: "itemized", sortOrder: 0 }], lines: [],
      projects: [["a", "Trail", 2030], ["b", "Bridge", 2026]].map(([id, projectName, costBasisYear]) => ({ linkId: `link-${id}`, projectId: String(id),
        projectName: String(projectName), portfolioRole: "constrained", horizonBandId: "near", estimatedCost: 30, costBasisYear: Number(costBasisYear) })),
    });
    const html = buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA, chapters: [], campaigns: [], cycle,
      linkedProjects: normalizeRtpLinkedProjects([
        { ...project("a", "constrained", "near", 30), cost_basis_year: 2030 }, { ...project("b", "constrained", "near", 30), cost_basis_year: 2026 },
      ]),
      options: { horizonBands: bands, fiscalConstraint, sectionKeys: ["financial_element", "project_lists"] },
    });
    expect(html).toContain("Trail (2030 dollars, spent in 2027) is priced in dollars of a later year");
    expect(html).toContain('<td class="words">Not comparable</td>');
    expect(html).toContain("(2030 dollars), not counted, because it is priced in 2030 dollars and spent in 2027</li>");
    expect(html).toContain("(2026 dollars)</li>");
  });

  it("keeps the period column readable and scrolls the money table inside its own box", () => {
    const fiscalConstraint = buildRtpFiscalConstraint({
      cycleHorizonStartYear: 2027, cycleHorizonEndYear: 2050, cycleFinancialBasisYear: 2026, annualInflationRate: 0.03,
      bands: bands.map((band, index) => ({
        ...band, escalationTargetYear: null, costEstimateBasis: "itemized" as const, sortOrder: index,
      })),
      lines: [{ id: "r", entryKind: "revenue", sourceName: "Tax", amount: 130477318.38,
        amountBasisYear: 2028, horizonBandId: "near" }], projects: [],
    });
    const html = render({ fiscalConstraint });
    expect(html).toContain('<td class="words">Not determined</td>');
    expect(html).toContain("<td>$130,477,318.38</td>");
    expect(html).toMatch(/<div class="financial-table-wrap" role="region" aria-label="[^"]+" tabindex="0"><table class="financial-table">/);
    expect(html).toContain('Near term <span class="period-years">(2027–2030)</span>');
    expect(html).toMatch(/\.financial-table-wrap \{ overflow-x: auto/);
    // Until the page reaches its full width, as on paper, each period is a block of labeled amounts.
    expect(html).toContain("@media print, (max-width: 1040px)");
    // Without a floor the money columns take the width and the labels break
    // one or two letters to a line.
    expect(html).toMatch(/td:first-child \{ min-width: 8\.5em/);
    expect(html).not.toContain("Dollar figures here are rounded to the nearest dollar.");
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1" />');
  });
});
