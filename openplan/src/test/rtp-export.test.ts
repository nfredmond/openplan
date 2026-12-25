import { buildPortfolioFundingSnapshot } from "@/lib/projects/funding";
import { describe, expect, it } from "vitest";
import { buildRtpExportHtml, normalizeRtpLinkedProjects } from "@/lib/rtp/export";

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
    expect(html).toContain('<strong>0.03 USD</strong><br/><span class="muted">recorded award ceilings captured</span>');
    expect(html).toContain('<strong>Unassessed</strong><br/><span class="muted">uncovered after likely dollars</span>');
    const zero=buildPortfolioFundingSnapshot({projects:[{profile:null,awards:[{...award,awarded_amount:'0.00'}]}]});
    expect(render(zero)).toContain('<strong>0 USD</strong><br/><span class="muted">recorded award ceilings captured</span>');
  });

  it("adds a release-review scan summary before packet sections", () => {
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

    expect(html).toContain("Release-review scan summary");
    expect(html).toContain("Use this packet summary for a quick completeness pass");
    expect(html).toContain("1/1</strong><span>chapters complete or ready");
    expect(html).toContain("Included sections:</strong> Cycle Overview · Adoption Readiness");
    expect(html.indexOf("Release-review scan summary")).toBeLessThan(html.indexOf("Cycle overview"));
  });

  it("renders public review loop posture when provided", () => {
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
        titleSuffix: "OpenPlan RTP Packet",
        publicReviewSummary: {
          label: "Comment-response foundation ready",
          detail: "5 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
          tone: "success",
          actionItems: ["Carry approved comments into the board-ready response summary."],
          cycleLevelCampaignCount: 1,
          chapterLevelCampaignCount: 0,
          pendingCommentCount: 0,
          readyCommentCount: 5,
        },
      },
    });

    expect(html).toContain("Comment-response foundation ready");
    expect(html).toContain("5 approved comments are ready for packet handoff");
    expect(html).toContain("1 cycle targets · 0 chapter targets · 5 ready comments · 0 pending comments");
  });

  it("exports captured RTP funding source context with explicit operator-review caveats", () => {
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
        fundingProfileScans: [
          {
            projectId: "project-funding",
            projectName: "SR-49 safety package",
            portfolioRole: "constrained",
            priorityRationale: "Primary implementation package.",
            latestFundingSourceUpdatedAt: "2026-05-10T12:00:00.000Z",
            scan: {
              generatedAt: "2026-05-10T12:00:00.000Z",
              status: "attention",
              label: "Funding profile needs operator review",
              nextAction: "Review source context and funding-source criteria before reusing the evidence in a grant package.",
              lanes: [],
            },
          },
        ],
        fundingSourceContextReadiness: {
          capturedAt: "2026-05-10T12:00:00.000Z",
          status: "attention",
          label: "RTP funding source context needs operator review",
          detail: "1 linked project funding scan needs operator review before strong RTP funding language is reused.",
          linkedProjectScanCount: 1,
          readyProjectScanCount: 0,
          attentionProjectScanCount: 1,
          blockedProjectScanCount: 0,
          modelingEvidenceCount: 0,
          engagementReadyForHandoffCount: 0,
          enabledSectionCount: 1,
          operatorReviewCaveat:
            "Operator review required. This funding/source-context scan supports planning packet review only; it is not legal compliance automation, award prediction, or autonomous approval.",
        },
      },
    });

    expect(html).toContain("Funding source context");
    expect(html).toContain("Captured during packet generation");
    expect(html).toContain("Partially funded");
    expect(html).toContain("$500,000");
    expect(html).toContain("$250,000");
    expect(html).toContain("SR-49 safety package");
    expect(html).toContain("Funding profile needs operator review");
    expect(html).toContain("Operator-review caveat");
    expect(html).toContain("not legal compliance automation, award prediction, or autonomous approval");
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
      options: { titleSuffix: "OpenPlan RTP Packet" },
    });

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
        titleSuffix: "OpenPlan RTP Packet",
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

    expect(html).toContain("Assignment modeling claim posture");
    expect(html).toContain("Screening-grade modeling result");
    expect(html).toContain("Worst matched facility APE 237.62% exceeds the 50% claim-grade threshold.");
    expect(html).toContain("3 pass · 1 warning · 1 fail");
    expect(html).toContain("Observed count validation");
    expect(html).toContain("Export proof:");
    expect(html).toContain("No raw behavioral-onramp KPI rows are read by export metadata helpers.");
    expect(html).toContain("regenerate the packet if county-run evidence");
  });

  it("renders a scan-friendly adoption record checklist in adoption readiness", () => {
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

    expect(html).toContain("Adoption record checklist");
    expect(html).toContain("Board packet readiness, public-review dates");
    expect(html).toContain("<strong>Adoption/compliance chapter:</strong> Ready for Review");
    expect(html).toContain("Adoption package and compliance appendix is present in the chapter record.");
    expect(html).toContain("<strong>Chapter record:</strong> 1/1 complete or ready");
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
    expect(html).toContain("Unscored · 0 of 8 criteria rated");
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
    expect(html).toContain("2 linked projects (0 complete, 0 partial and 2 unrated)");
    expect(html).toContain("No priority tiers or average are available.");
    expect(html).not.toContain("average score");
    expect(html).not.toContain("Priority 0/100");
  });
});

describe("the dates and times in an exported plan", () => {
  const exportWith = (calendar: { timeZone: string; source: "workspace_setting" | "utc_fallback" } | null) =>
    buildRtpExportHtml({
      priorityCriteria: CA_CRITERIA,
      cycle: {
        id: "cycle-1", workspace_id: "workspace-1", title: "2050 RTP", status: "public_review", geography_label: null,
        horizon_start_year: 2027, horizon_end_year: 2050, adoption_target_date: "2026-10-01",
        // 11 p.m. on June 15 in Denver.
        public_review_open_at: "2026-05-01T15:00:00+00:00", public_review_close_at: "2026-06-16T05:00:00+00:00",
        summary: null, updated_at: "2026-04-24T02:30:00+00:00",
      },
      chapters: [], linkedProjects: [], campaigns: [], options: { calendar },
    });

  it("use the workspace's zone and name it beside every time", () => {
    const html = exportWith({ timeZone: "America/Denver", source: "workspace_setting" });
    expect(html).toContain("October 1, 2026");
    expect(html).toContain("May 1, 2026 to June 15, 2026");
    expect(html).not.toContain("June 16, 2026");
    expect(html).toContain("April 23, 2026 at 20:30 (America/Denver)");
    expect(html).toMatch(/Generated \w+ \d{1,2}, \d{4} at \d{2}:\d{2} \(America\/Denver\)/);
    expect(html).not.toMatch(/\d:\d{2}:\d{2} [AP]M/);
    expect(html).not.toContain("time zone");
  });

  it("say once why they are in UTC", () => {
    expect(exportWith({ timeZone: "UTC", source: "utc_fallback" }).match(/No workspace time zone is set\. Times are in UTC\./g)).toHaveLength(1);
    expect(exportWith(null)).toContain("The workspace time zone could not be read. Times are in UTC.");
  });
});
