import { area } from "./fixtures/comparison-area";
import { buildJurisdictionReadinessPayload } from "@/lib/jurisdiction-readiness/payload";
import { buildAssistantChatContextLines } from "@/lib/assistant/chat-context";
import { crashes } from "./fixtures/complete-crash-snapshot";
import { describe, expect, it } from "vitest";
import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";
import type {
  ProgramAssistantContext,
  ProjectAssistantContext,
  RunAssistantContext,
  WorkspaceAssistantContext,
} from "@/lib/assistant/context";

function buildProjectContextWithOverdue(overdueDecisionCount: number): ProjectAssistantContext {
  return {
    kind: "project",
    workspace: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Nevada County Vision Zero",
      role: "member",
    },
    project: {
      id: "22222222-2222-4222-8222-222222222222",
      name: "SR-49 Safety Program",
      summary: "Countywide multimodal safety package.",
      status: "active",
      planType: "safety_plan",
      deliveryPhase: "analysis",
      updatedAt: "2026-03-21T17:00:00.000Z",
    },
    counts: {
      deliverables: 0,
      risks: 0,
      issues: 0,
      decisions: 0,
      meetings: 0,
      linkedDatasets: 0,
      overlayReadyDatasets: 0,
      recentRuns: 0,
    },
    fundingSummary: {
      opportunityCount: 2,
      openCount: 2,
      closingSoonCount: 1,
      overdueDecisionCount,
      activePursueCount: 0,
      pursueCount: 0,
      awardCount: 0,
      awardRecordCount: 0,
      fundingNeedAmount: null,
      gapAmount: null,
      requestedReimbursementAmount: null,
      uninvoicedAwardAmount: null,
      reimbursementStatus: null,
      reimbursementPacketCount: 0,
      exactInvoiceAwardRelink: null,
      leadOpportunity: {
        hasSourceBackedIssuance: false,
        id: "opp-overdue",
        title: "ATP Cycle 8",
        status: "open",
        decisionState: "monitor",
        closesAt: null,
        decisionDueAt: "2026-03-01T12:00:00.000Z",
      },
      leadOverdueOpportunity:
        overdueDecisionCount > 0
          ? {
              id: "opp-overdue",
              title: "ATP Cycle 8",
              status: "open",
              decisionState: "monitor",
              closesAt: null,
              decisionDueAt: "2026-03-01T12:00:00.000Z",
            }
          : null,
      leadClosingOpportunity: {
        id: "opp-closing",
        title: "SB 1 LPP",
        status: "open",
        decisionState: null,
        closesAt: "2026-04-22T12:00:00.000Z",
        decisionDueAt: null,
      },
      leadAwardOpportunity: null,
    },
    stageGateSummary: {
      templateId: "template-default",
      templateName: "Test template",
      templateVersion: "1.0",
      jurisdiction: "test",
      jurisdictionLabel: "Test jurisdiction",
      totalGateCount: 0,
      gates: [],
      passCount: 0,
      holdCount: 0,
      notStartedCount: 0,
      unknownCount: 0,
      decisionsRead: { readable: true },
      blockedGate: null,
      nextGate: null,
    },
    linkedDatasets: [],
    recentRuns: [],
    reportSummary: {
      linkedReportCount: 0,
      evidenceBackedCount: 0,
      comparisonBackedCount: 0,
      noPacketCount: 0,
      refreshRecommendedCount: 0,
      recommendedReport: null,
    },
  };
}

function buildProgramContextWithOverdue(overdueDecisionCount: number): ProgramAssistantContext {
  return {
    kind: "program",
    workspace: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Nevada County Vision Zero",
      role: "owner",
    },
    project: {
      id: "project-linked",
      name: "Linked Project",
    },
    program: {
      id: "program-1",
      title: "2027 RTIP Package",
      summary: null,
      status: "assembling",
      programType: "rtip",
      cycleName: "2027 RTIP",
      sponsorAgency: null,
      updatedAt: "2026-04-11T18:00:00.000Z",
    },
    readiness: {
      label: "Incomplete",
      ready: false,
      missingCheckCount: 1,
    } as unknown as ProgramAssistantContext["readiness"],
    workflow: {
      label: "Assembling",
    } as unknown as ProgramAssistantContext["workflow"],
    linkageCounts: {
      plans: 0,
      reports: 0,
      engagementCampaigns: 0,
      relatedProjects: 1,
    },
    fundingSummary: {
      opportunityCount: 2,
      openCount: 2,
      closingSoonCount: 1,
      overdueDecisionCount,
      activePursueCount: 0,
      pursueCount: 0,
      awardCount: 0,
      awardRecordCount: 0,
      fundingNeedAmount: null,
      gapAmount: null,
      requestedReimbursementAmount: null,
      uninvoicedAwardAmount: null,
      reimbursementStatus: null,
      awardsOnPrimaryProject: true,
      projectNeedReadable: true,
      reimbursementPacketCount: 0,
      exactInvoiceAwardRelink: null,
      leadOpportunity: {
        hasSourceBackedIssuance: false,
        id: "opp-program-overdue",
        title: "RAISE 2026",
        status: "open",
        decisionState: "monitor",
        closesAt: null,
        decisionDueAt: "2026-03-04T12:00:00.000Z",
      },
      leadOverdueOpportunity:
        overdueDecisionCount > 0
          ? {
              id: "opp-program-overdue",
              title: "RAISE 2026",
              status: "open",
              decisionState: "monitor",
              closesAt: null,
              decisionDueAt: "2026-03-04T12:00:00.000Z",
            }
          : null,
      leadClosingOpportunity: {
        id: "opp-program-closing",
        title: "SS4A Planning",
        status: "open",
        decisionState: null,
        closesAt: "2026-04-20T12:00:00.000Z",
        decisionDueAt: null,
      },
      leadAwardOpportunity: null,
    },
    packetSummary: {
      linkedReportCount: 0,
      attentionCount: 0,
      noPacketCount: 0,
      refreshRecommendedCount: 0,
      recommendedReport: null,
    },
    operationsSummary: {
      posture: "active",
      headline: "Funding posture",
      detail: "Funding work is active.",
      counts: {
        projects: 1,
        activeProjects: 1,
        plans: 0,
        plansNeedingSetup: 0,
        programs: 1,
        activePrograms: 1,
        reports: 0,
        reportRefreshRecommended: 0,
        reportNoPacket: 0,
        reportPacketCurrent: 0,
        rtpFundingReviewPackets: 0,
        comparisonBackedReports: 0,
        fundingOpportunities: 2,
        openFundingOpportunities: 2,
        closingSoonFundingOpportunities: 1,
        projectFundingNeedAnchorProjects: 0,
        projectFundingSourcingProjects: 0,
        projectFundingDecisionProjects: 0,
        projectFundingAwardRecordProjects: 0,
        projectFundingReimbursementStartProjects: 0,
        projectFundingReimbursementActiveProjects: 0,
        projectFundingGapProjects: 0,
        queueDepth: 0,
      },
      nextCommand: null,
      commandQueue: [],
    } as unknown as ProgramAssistantContext["operationsSummary"],
  };
}

describe("assistant response builders", () => {
  it("builds project blocker responses from project control context", () => {
    const context: ProjectAssistantContext = {
      kind: "project",
      workspace: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Nevada County Vision Zero",
        role: "member",
      },
      project: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "SR-49 Safety Program",
        summary: "Countywide multimodal safety package.",
        status: "active",
        planType: "safety_plan",
        deliveryPhase: "analysis",
        updatedAt: "2026-03-21T17:00:00.000Z",
      },
      counts: {
        deliverables: 3,
        risks: 2,
        issues: 1,
        decisions: 4,
        meetings: 2,
        linkedDatasets: 2,
        overlayReadyDatasets: 1,
        recentRuns: 2,
      },
      fundingSummary: {
        opportunityCount: 0,
        openCount: 0,
        closingSoonCount: 0,
        overdueDecisionCount: 0,
        activePursueCount: 0,
        pursueCount: 0,
        awardCount: 0,
        awardRecordCount: 0,
        fundingNeedAmount: null,
        gapAmount: null,
        requestedReimbursementAmount: null,
        uninvoicedAwardAmount: null,
        reimbursementStatus: null,
        reimbursementPacketCount: 0,
        exactInvoiceAwardRelink: null,
        leadOpportunity: null,
        leadOverdueOpportunity: null,
        leadClosingOpportunity: null,
        leadAwardOpportunity: null,
      },
      stageGateSummary: {
        templateId: "template-default",
        templateName: "Test template",
        templateVersion: "1.0",
        jurisdiction: "test",
        jurisdictionLabel: "Test jurisdiction",
        totalGateCount: 5,
        gates: [],
        passCount: 1,
        holdCount: 1,
        notStartedCount: 3,
        unknownCount: 0,
        decisionsRead: { readable: true },
        blockedGate: {
          gateId: "G03",
          name: "Environmental readiness",
          sequence: 3,
          workflowState: "hold",
          decisionLabel: "Hold",
          rationale: "CEQA memo still missing.",
          citedRun: null,
          decidedAt: "2026-03-20T12:00:00.000Z",
          requiredEvidenceCount: 2,
          requiredEvidenceIds: ["ceqa_memo", "environmental_clearance"],
          operatorControlEvidenceCount: 0,
          missingArtifacts: ["CEQA memo"],
          lapmMappings: [],
          ceqaVmtMappings: [],
          outreachMappings: [],
          stipRtipMappings: [],
          evidencePreview: [],
        },
        nextGate: {
          gateId: "G03",
          name: "Environmental readiness",
          sequence: 3,
          workflowState: "hold",
          decisionLabel: "Hold",
          rationale: "CEQA memo still missing.",
          citedRun: null,
          decidedAt: null,
          requiredEvidenceCount: 2,
          requiredEvidenceIds: ["ceqa_memo", "environmental_clearance"],
          operatorControlEvidenceCount: 0,
          missingArtifacts: [],
          lapmMappings: [],
          ceqaVmtMappings: [],
          outreachMappings: [],
          stipRtipMappings: [],
          evidencePreview: [],
        },
      },
      linkedDatasets: [],
      recentRuns: [],
      reportSummary: {
        linkedReportCount: 0,
        evidenceBackedCount: 0,
        comparisonBackedCount: 0,
        noPacketCount: 0,
        refreshRecommendedCount: 0,
        recommendedReport: null,
      },
    };

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "project-blockers");

    expect(preview.title).toBe("SR-49 Safety Program");
    expect(response.title).toBe("What is blocking SR-49 Safety Program");
    expect(response.summary).toContain("Environmental readiness");
    expect(response.findings.join(" ")).toContain("CEQA memo");
  });

  it.each([
    "Risk: Drainage. Owner unknown. Risk: Bridge. Owner unknown.",
    "Safety: 4. No data. Access: 2. No data.",
    "J. J. Smith Bridge: decision was due March 3. W. W. Clyde Rd. repair costs $2.75.",
  ])("keeps every sentence a planner wrote: %s", (text) => {
    const context = buildProjectContextWithOverdue(0);
    context.project.summary = text;
    expect(buildAssistantResponse(context, "project-brief").findings[0]).toBe(text);
  });

  it("states each readiness result once, keeping every job and the run title's question mark", () => {
    const context = buildProjectContextWithOverdue(0);
    context.jurisdictionReadiness = buildJurisdictionReadinessPayload({ countryCode: null, subdivisionCode: null }, "a".repeat(64));
    const facts = buildAssistantPreview(context).facts.join(" ");
    expect(facts.match(/not assessed here/gi)).toHaveLength(1);
    for (const report of context.jurisdictionReadiness.reports) expect(facts).toContain(report.job.label);
    context.recentRuns = [{ id: "run", title: "Who can reach transit?", createdAt: "2026-03-20T12:00:00Z", summaryText: null }];
    const reply = buildAssistantResponse(context, "project-data");
    expect(reply.findings).toContain("Latest analysis for this project: Who can reach transit?");
  });

  it("answers about this project's own analysis runs, not the workspace's", () => {
    const context = buildProjectContextWithOverdue(0);
    const none = buildAssistantResponse({ ...context, recentRuns: [] }, "project-data");
    const one = buildAssistantResponse(
      { ...context, recentRuns: [{ id: "run-1", title: "Corridor screening", createdAt: "2026-03-20T12:00:00.000Z", summaryText: null }] },
      "project-data"
    );

    expect(none.findings).toContain("No analysis has been run for this project.");
    expect(one.findings).toContain("Latest analysis for this project: Corridor screening.");
    expect([...none.findings, ...one.findings].join(" ")).not.toContain("in this workspace");
  });

  it("builds run comparison responses from active and baseline run metrics", () => {
    const context: RunAssistantContext = {
      kind: "run",
      workspace: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Nevada County Vision Zero",
        role: "member",
      },
      run: {
        id: "33333333-3333-4333-8333-333333333333",
        title: "Protected bike lane concept",
        summary: "Safety and access improved.",
        createdAt: "2026-03-21T15:00:00.000Z",
        queryText: "Evaluate protected bike lane concept.",
        corridor_geojson: area,
        metrics: {
          overallScore: 67,
          accessibilityScore: 63,
          safetyScore: 72,
          equityScore: 59,
          confidence: "medium",
          dataQuality: { censusAvailable: true, transitDataAvailable: true, crashDataAvailable: true },
          // The transit provenance `/api/analysis` stamps on every run. Two runs
          // that cannot say how transit was measured are not subtractable on the
          // transit-sensitive metrics, so an ordinary comparison fixture has to
          // describe an ordinary run. See `analysis-compare.test.ts`.
          sourceSnapshots: { crashes, transit: { source: "osm-overpass", observed: true } },
        },
      },
      baselineRun: {
        id: "44444444-4444-4444-8444-444444444444",
        title: "Existing conditions",
        createdAt: "2026-03-20T15:00:00.000Z",
        corridor_geojson: area,
        metrics: {
          overallScore: 54,
          accessibilityScore: 56,
          safetyScore: 61,
          equityScore: 55,
          dataQuality: { censusAvailable: true, transitDataAvailable: true, crashDataAvailable: true },
          sourceSnapshots: { crashes, transit: { source: "osm-overpass", observed: true } },
        },
      },
    };

    const response = buildAssistantResponse(context, "run-compare");

    expect(response.title).toBe("Protected bike lane concept compared with its baseline");
    expect(response.summary).toContain("Change from Existing conditions:");
    expect(response.summary).toContain("+13");
    const legacy = { ...context, baselineRun: { ...context.baselineRun!, metrics: { safetyScore: 61 } } };
    const mismatch = buildAssistantResponse(legacy, "run-compare");
    expect(mismatch.summary).toContain("Safety Score not comparable");
    expect(mismatch.findings.join(" ")).toMatch(/no crash source recorded/i);
    const chat = buildAssistantChatContextLines(legacy).join(" ");
    expect(chat).toMatch(/no crash source recorded/i);
    expect(chat).not.toContain("safetyScore");
    expect(chat).toContain("equityScore");
    expect(response.findings).toContain("Confidence in this run: medium.");
  });

  it("keeps the saved corridor lines and limits separate in the opening and the brief", () => {
    const context: RunAssistantContext = {
      kind: "run", workspace: { id: "ws", name: "Test workspace", role: "member" }, baselineRun: null,
      run: {
        id: "run", title: "Main Street", createdAt: "2026-08-24T20:00:00Z", queryText: null, metrics: {},
        summary: "Length: 1.25 miles.\n\nAccessibility: unavailable., Safety: withheld..\nNo bands have been validated.",
      },
    };
    for (const facts of [buildAssistantPreview(context).facts, buildAssistantResponse(context, "run-brief").findings]) {
      expect(facts.slice(0, 3)).toEqual([
        "Length: 1.25 miles.", "Accessibility: unavailable. Safety: withheld.", "No bands have been validated.",
      ]);
      expect(facts).toContain("No confidence level was recorded.");
      expect(facts).toContain("No baseline is attached.");
    }
  });

  it("does not expose a score the shared presentation decision withheld", () => {
    const context: RunAssistantContext = {
      kind: "run",
      workspace: { id: "11111111-1111-4111-8111-111111111111", name: "Test workspace", role: "member" },
      run: {
        id: "33333333-3333-4333-8333-333333333333",
        title: "Unsupported corridor screen",
        summary: "Source evidence is incomplete.",
        createdAt: "2026-08-24T20:00:00.000Z",
        queryText: "Screen the corridor",
        metrics: {
          overallScore: 99,
          accessibilityScore: 98,
          safetyScore: 97,
          equityScore: 96,
          dataQuality: { censusAvailable: false, transitDataAvailable: false, crashDataAvailable: false },
        },
      },
      baselineRun: null,
    };
    const response = buildAssistantResponse(context, "run-brief");
    expect(response.summary).toBe("Overall score withheld, access withheld, safety withheld, equity withheld.");
    expect(response.nextSteps.join(" ")).toMatch(/^Open the run in \[Corridor analysis\]/);
    expect(response.summary).not.toMatch(/99|98|97|96/);
  });

  it("builds workspace responses that keep RTP funding-backed release review visible", () => {
    const context: WorkspaceAssistantContext = {
      kind: "workspace",
      workspace: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Nevada County Vision Zero",
        role: "owner",
      },
      recentProject: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "SR-49 Safety Program",
        status: "active",
        planType: "regional_transportation_plan",
        deliveryPhase: "review",
        updatedAt: "2026-04-12T18:00:00.000Z",
      },
      recentRuns: [],
      currentRun: null,
      baselineRun: null,
      // No transit feeds, and the read answered.
      transit: { readable: true, feeds: [], staleRefetchableFeed: null },
      operationsSummary: {
        posture: "attention",
        headline: "Run release review on current packets",
        detail: "A current RTP packet still carries linked-project funding follow-up.",
        counts: {
          projects: 1,
          activeProjects: 1,
          plans: 0,
          plansNeedingSetup: 0,
          programs: 0,
          activePrograms: 0,
          reports: 1,
          reportRefreshRecommended: 0,
          reportNoPacket: 0,
          reportPacketCurrent: 1,
          rtpFundingReviewPackets: 1,
          comparisonBackedReports: 0,
          fundingOpportunities: 1,
          openFundingOpportunities: 1,
          closingSoonFundingOpportunities: 0,
          overdueDecisionFundingOpportunities: 0,
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 0,
          projectFundingGapProjects: 0,
          queueDepth: 1,
          aerialMissions: 0,
          aerialActiveMissions: 0,
          aerialReadyPackages: 0,
        },
        nextCommand: {
          key: "review-current-report-packets",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Run release review on current packets",
          detail: "1 current RTP packet still carries funding follow-up from linked projects.",
          href: "/grants#grants-gap-resolution-lane",
          tone: "warning",
          priority: 2.5,
          badges: [
            { label: "Current", value: 1 },
            { label: "Funding review", value: 1 },
          ],
        },
        commandQueue: [
          {
            key: "review-current-report-packets",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Run release review on current packets",
            detail: "1 current RTP packet still carries funding follow-up from linked projects.",
            href: "/grants#grants-gap-resolution-lane",
            tone: "warning",
            priority: 2.5,
            badges: [
              { label: "Current", value: 1 },
              { label: "Funding review", value: 1 },
            ],
          },
        ],
        fullCommandQueue: [
          {
            key: "review-current-report-packets",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Run release review on current packets",
            detail: "1 current RTP packet still carries funding follow-up from linked projects.",
            href: "/grants#grants-gap-resolution-lane",
            tone: "warning",
            priority: 2.5,
            badges: [
              { label: "Current", value: 1 },
              { label: "Funding review", value: 1 },
            ],
          },
        ],
      },
    };

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "workspace-overview");

    expect(preview.operatorCue).toMatchObject({
      title: "Settle funding for RTP packets",
      href: "/grants#grants-gap-resolution-lane",
    });
    expect(response.summary).toBe("1 item needs attention. Start with: Settle funding for RTP packets.");
    expect(response.findings).toContain("1 RTP packet lists projects with funding still to settle.");
    expect(response.nextSteps).toEqual([
      "Open [Settle funding for RTP packets](/grants#grants-gap-resolution-lane).",
    ]);
  });

  it("names the lead grant decision in workspace funding responses when funding decisions lead the queue", () => {
    const context: WorkspaceAssistantContext = {
      kind: "workspace",
      workspace: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Nevada County Vision Zero",
        role: "owner",
      },
      recentProject: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Modeled Project",
        status: "active",
        planType: "regional_transportation_plan",
        deliveryPhase: "analysis",
        updatedAt: "2026-04-15T12:00:00.000Z",
      },
      recentRuns: [],
      currentRun: null,
      baselineRun: null,
      // No transit feeds, and the read answered.
      transit: { readable: true, feeds: [], staleRefetchableFeed: null },
      operationsSummary: {
        posture: "attention",
        headline: "Advance project funding decisions",
        detail: "ATP Cycle 8 is the first grant decision to advance for Modeled Project. Modeling posture: Appears decision-ready.",
        counts: {
          projects: 1,
          activeProjects: 1,
          plans: 0,
          plansNeedingSetup: 0,
          programs: 0,
          activePrograms: 0,
          reports: 0,
          reportRefreshRecommended: 0,
          reportNoPacket: 0,
          reportPacketCurrent: 0,
          rtpFundingReviewPackets: 0,
          comparisonBackedReports: 0,
          fundingOpportunities: 1,
          openFundingOpportunities: 1,
          closingSoonFundingOpportunities: 0,
          overdueDecisionFundingOpportunities: 0,
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 1,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 0,
          projectFundingGapProjects: 0,
          queueDepth: 1,
          aerialMissions: 0,
          aerialActiveMissions: 0,
          aerialReadyPackages: 0,
        },
        grantModelingSummary: {
          breakdown: { decisionReady: 1, refreshRecommended: 0, unassessed: 0, thin: 0, noVisibleSupport: 0 },
          breakdownSummary: "1 opportunity-linked project: 1 appears decision-ready, 0 refresh recommended, 0 appears thin, 0 without visible support.",
          operatorDetail: "Within grant decision work, opportunity-linked projects with modeling support that appears decision-ready rise ahead.",
          leadDecisionDetail: "ATP Cycle 8 for Modeled Project is rising because modeling posture appears decision-ready. Recommended next move: Advance to pursue now.",
        },
        nextCommand: {
          key: "advance-project-funding-decisions",
          title: "Advance project funding decisions",
          detail: "ATP Cycle 8 is the first grant decision to advance for Modeled Project.",
          href: "/projects/project-modeled#project-funding-opportunities",
          targetProjectId: "project-modeled",
          targetProjectName: "Modeled Project",
          targetOpportunityId: "opp-modeled-1",
          tone: "warning",
          priority: 5,
          badges: [
            { label: "Decision gaps", value: 1 },
            { label: "Modeling", value: "Appears decision-ready" },
          ],
        },
        commandQueue: [
          {
            key: "advance-project-funding-decisions",
            title: "Advance project funding decisions",
            detail: "ATP Cycle 8 is the first grant decision to advance for Modeled Project.",
            href: "/projects/project-modeled#project-funding-opportunities",
            targetProjectId: "project-modeled",
            targetProjectName: "Modeled Project",
            targetOpportunityId: "opp-modeled-1",
            tone: "warning",
            priority: 5,
            badges: [
              { label: "Decision gaps", value: 1 },
              { label: "Modeling", value: "Appears decision-ready" },
            ],
          },
        ],
        fullCommandQueue: [
          {
            key: "advance-project-funding-decisions",
            title: "Advance project funding decisions",
            detail: "ATP Cycle 8 is the first grant decision to advance for Modeled Project.",
            href: "/projects/project-modeled#project-funding-opportunities",
            targetProjectId: "project-modeled",
            targetProjectName: "Modeled Project",
            targetOpportunityId: "opp-modeled-1",
            tone: "warning",
            priority: 5,
            badges: [
              { label: "Decision gaps", value: 1 },
              { label: "Modeling", value: "Appears decision-ready" },
            ],
          },
        ],
      },
    };

    const preview = buildAssistantPreview(context);
    const overview = buildAssistantResponse(context, "workspace-overview");
    const response = buildAssistantResponse(context, "workspace-funding");

    expect(preview.operatorCue).toMatchObject({
      title: "Advance project funding decisions",
      detail: "ATP Cycle 8 is the first grant decision to advance for Modeled Project.",
    });
    expect(overview.findings).toContain("ATP Cycle 8 is the first grant decision to advance for Modeled Project.");
    expect(response.summary).toBe("ATP Cycle 8 is the first grant decision to advance for Modeled Project.");
    expect(response.nextSteps).toEqual([
      "Decide pursue or skip: [Modeled Project](/grants?focusOpportunityId=opp-modeled-1#funding-opportunity-opp-modeled-1).",
    ]);
  });

  it("prioritizes overdue funding decisions in project preview operator cue", () => {
    const context = buildProjectContextWithOverdue(2);

    const preview = buildAssistantPreview(context);

    expect(preview.operatorCue).toMatchObject({
      title: "Decide on ATP Cycle 8",
      detail: "2 funding decisions are overdue. Record the decisions.",
      href: expect.stringContaining("#project-funding-opportunities"),
    });
  });

  it("names the specific lead overdue opportunity in project preview narration", () => {
    const context = buildProjectContextWithOverdue(2);

    const preview = buildAssistantPreview(context);

    expect(preview.facts).toContain("2 funding decisions are overdue. Decide ATP Cycle 8 first.");
  });

  it("keeps overdue funding decisions singular in project preview when only one is lapsed", () => {
    const context = buildProjectContextWithOverdue(1);

    const preview = buildAssistantPreview(context);

    expect(preview.operatorCue?.detail).toBe("1 funding decision is overdue. Record the decision.");
    expect(preview.facts.join(" ")).toContain("1 funding decision is overdue.");
  });

  it.each(["project", "program"] as const)("distinguishes unknown reimbursement availability from zero on %s", (kind) => {
    const context = kind === "project" ? buildProjectContextWithOverdue(0) : buildProgramContextWithOverdue(0);
    for (const amount of [Number.NaN, null]) {
      Object.assign(context.fundingSummary, { awardCount: 1, uninvoicedAwardAmount: amount, reimbursementStatus: "unknown" });
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(response.findings.join(" ")).toContain("Reimbursement availability is unassessed");
      expect(response.findings.join(" ")).not.toContain("fully invoiced");
      expect(response.evidence).toContain("Uninvoiced awards: Unassessed");
      expect(buildAssistantPreview(context).facts.join(" ")).toContain("Reimbursement availability is unassessed");
    }
    context.fundingSummary.uninvoicedAwardAmount = 0;
    const assessed = buildAssistantResponse(context, `${kind}-funding`);
    expect(assessed.evidence).toContain("Uninvoiced awards: $0");
    expect(assessed.findings).toContain("Every linked award is fully invoiced.");
    expect(assessed.findings.join(" ")).not.toContain("Reimbursement availability is unassessed");
  });

  it("leads the project funding response summary with overdue decisions ahead of closing-soon count", () => {
    const context = buildProjectContextWithOverdue(1);

    const response = buildAssistantResponse(context, "project-funding");

    expect(response.findings[0]).toBe("1 funding decision is overdue. Decide ATP Cycle 8 first.");
    expect(response.findings[1]).toContain("1 window closes within 14 days");
    expect(response.nextSteps[0]).toMatch(/^Decide on ATP Cycle 8: open the \[funding opportunities\]/);
  });

  it("names the specific lead overdue opportunity in project funding response narration", () => {
    const context = buildProjectContextWithOverdue(1);

    const response = buildAssistantResponse(context, "project-funding");

    expect(response.findings.join(" ")).toContain("Decide ATP Cycle 8 first.");
    expect(response.nextSteps[0]).toContain("ATP Cycle 8");
  });

  it("falls back to closing-soon narration when no project funding decisions are overdue", () => {
    const context = buildProjectContextWithOverdue(0);

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "project-funding");

    expect(preview.operatorCue?.title).toBe("Check the deadline for SB 1 LPP");
    expect([response.summary, ...response.findings, ...response.nextSteps].join(" ")).not.toContain("overdue");
  });

  it("prioritizes overdue funding decisions in program funding response", () => {
    const context = buildProgramContextWithOverdue(2);

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "program-funding");

    expect(preview.facts.join(" ")).toContain("2 funding decisions are overdue.");
    expect(response.findings[0]).toContain("2 funding decisions are overdue.");
    expect(response.nextSteps[0]).toContain("Decide on RAISE 2026");
    expect(response.nextSteps[0]).toContain("/programs/program-1#program-funding-opportunities");
  });

  it("names the specific lead overdue opportunity in program preview and program funding response", () => {
    const context = buildProgramContextWithOverdue(2);

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "program-funding");

    expect(preview.facts.join(" ")).toContain("Decide RAISE 2026 first.");
    expect(response.findings.join(" ")).toContain("Decide RAISE 2026 first.");
    expect(response.nextSteps[0]).toContain("RAISE 2026");
  });

  it("names the specific lead closing opportunity in project preview and project funding findings", () => {
    const context = buildProjectContextWithOverdue(0);

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "project-funding");

    const line = "1 window closes within 14 days. SB 1 LPP closes first.";
    expect(preview.facts).toContain(line);
    expect(preview.operatorCue?.title).toContain("SB 1 LPP");
    expect(response.findings).toContain(line);
  });

  it("falls back to unnamed closing-soon narration when no lead closing opportunity is available on the project", () => {
    const context = buildProjectContextWithOverdue(0);
    const contextWithoutLead: ProjectAssistantContext = {
      ...context,
      fundingSummary: { ...context.fundingSummary, leadClosingOpportunity: null },
    };

    const preview = buildAssistantPreview(contextWithoutLead);
    const response = buildAssistantResponse(contextWithoutLead, "project-funding");

    expect(preview.facts.join(" ")).not.toContain("SB 1 LPP");
    expect(preview.operatorCue?.title).toBe("Check funding deadlines");
    expect(response.findings).toContain("1 window closes within 14 days.");
    expect(response.findings.join(" ")).not.toContain("closes first");
  });

  it("names a decision due soon as a decision, never as a closing window", () => {
    const context = buildProjectContextWithOverdue(0);
    const response = buildAssistantResponse({
      ...context,
      fundingSummary: { ...context.fundingSummary, closingSoonCount: 0, decisionSoonCount: 1, leadClosingOpportunity: null },
    }, "project-funding");

    expect(response.findings).toContain("1 decision is due within 14 days.");
    expect(response.findings.join(" ")).not.toMatch(/window/);
  });

  it("names the specific lead closing opportunity in program preview and program funding findings", () => {
    const context = buildProgramContextWithOverdue(0);

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "program-funding");

    const line = "1 window closes within 14 days. SS4A Planning closes first.";
    expect(preview.facts).toContain(line);
    expect(response.findings).toContain(line);
  });

  it.each(["awarded", "open"])("names the specific lead award opportunity in project preview and project funding narration, status %s", (status) => {
    const baseContext = buildProjectContextWithOverdue(0);
    const context: ProjectAssistantContext = {
      ...baseContext,
      fundingSummary: {
        ...baseContext.fundingSummary,
        opportunityCount: 3,
        openCount: 2,
        closingSoonCount: 0,
        awardRecordCount: 1,
        awardCount: 0,
        leadClosingOpportunity: null,
        leadAwardOpportunity: {
          id: "opp-awarded",
          title: "HSIP Cycle 11",
          status,
          decisionState: "pursue",
          closesAt: null,
          decisionDueAt: null,
        },
      },
    };

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "project-funding");
    expect(preview.operatorCue?.detail).toContain("marked awarded, or with award documents,");
    const conversion = response.quickLinks?.find((link) => link.id === "project-record-awarded-funding");
    expect(conversion?.reason).toContain("marked awarded or has documented issuance");

    const line = "1 grant marked awarded, or with award documents, has no award record. Start with HSIP Cycle 11.";
    expect(preview.facts).toContain(line);
    expect(preview.operatorCue?.title).toBe("Record the award for HSIP Cycle 11");
    expect(response.findings).toContain(line);
    expect(response.nextSteps.join(" ")).toContain("Record the award for HSIP Cycle 11");
  });

  it.each(["awarded", "open"])("names the specific lead award opportunity in program preview and program funding narration, status %s", (status) => {
    const baseContext = buildProgramContextWithOverdue(0);
    const context: ProgramAssistantContext = {
      ...baseContext,
      fundingSummary: {
        ...baseContext.fundingSummary,
        opportunityCount: 3,
        openCount: 2,
        closingSoonCount: 0,
        awardRecordCount: 1,
        awardCount: 0,
        leadClosingOpportunity: null,
        leadAwardOpportunity: {
          id: "opp-program-awarded",
          title: "Caltrans SCCP",
          status,
          decisionState: "pursue",
          closesAt: null,
          decisionDueAt: null,
        },
      },
    };

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "program-funding");
    expect(preview.operatorCue?.detail).toContain("marked awarded, or with award documents,");
    const conversion = response.quickLinks?.find((link) => link.id === "program-record-awarded-funding");
    expect(conversion?.reason).toContain("marked awarded or has documented issuance");

    const line = "1 grant marked awarded, or with award documents, has no award record. Start with Caltrans SCCP.";
    expect(preview.facts).toContain(line);
    expect(preview.operatorCue?.title).toBe("Record the award for Caltrans SCCP");
    expect(response.findings).toContain(line);
    expect(response.nextSteps.join(" ")).toContain("Record the award for Caltrans SCCP");
  });
});

/**
 * THE SENTENCE SIDE OF "A FAILED READ IS NOT AN ANSWER".
 *
 * `assistant-context.test.ts` proves the loader records a failed read by name.
 * These prove what this file does with that record — because a disclosure the
 * narration ignores is worse than no disclosure at all: the context would be
 * honest and the copilot would still say "0 deliverables are attached".
 *
 * The last test is the one that keeps this change safe. Every count sentence
 * must be BYTE-IDENTICAL when nothing failed; if the honest path leaked into
 * the ordinary one, the whole product's narration would change and the failure
 * disclosure would stop meaning anything.
 */
describe("a count whose read failed may not be spoken", () => {
  const readFailure = (label: string, message: string) => ({ label, message });

  it("marks the risk tile unknown rather than reporting zero open risks", () => {
    const base = buildProjectContextWithOverdue(0);
    const context: ProjectAssistantContext = {
      ...base,
      unreadable: [readFailure("project risks", "permission denied for table project_risks")],
    };

    const preview = buildAssistantPreview(context);

    expect(preview.stats).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Open risks", value: "Unknown" })])
    );
    expect(preview.stats).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Open risks", value: "0" })])
    );
  });

  it("refuses the 'no funding opportunities are linked' sentence when that read failed", () => {
    const base = buildProjectContextWithOverdue(0);
    const context: ProjectAssistantContext = {
      ...base,
      fundingSummary: { ...base.fundingSummary, opportunityCount: 0, closingSoonCount: 0, leadClosingOpportunity: null },
      unreadable: [readFailure("funding opportunities", "connection terminated unexpectedly")],
    };

    const facts = buildAssistantPreview(context).facts.join("\n");

    expect(facts).toContain("Unknown: the funding picture for this project.");
    expect(facts).not.toContain("No funding opportunities are linked to this project");
  });

  it("leads both the preview facts and the response findings with the disclosure, quoting the database", () => {
    const base = buildProjectContextWithOverdue(0);
    const context: ProjectAssistantContext = {
      ...base,
      unreadable: [readFailure("project deliverables", "statement timeout")],
    };

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "project-blockers");

    expect(preview.facts[0]).toContain("could not read project deliverables");
    expect(preview.facts[0]).toContain("statement timeout");
    expect(response.findings[0]).toContain("could not read project deliverables");
    expect(response.findings[0]).toContain("as unknown, not zero");
    expect(preview.facts.join("\n")).not.toContain("No deliverables, decisions or meetings");
  });

  it("changes nothing at all when every read answered", () => {
    const context = buildProjectContextWithOverdue(0);

    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "project-blockers");

    expect(preview.facts.join("\n")).toContain("No deliverables, decisions or meetings are on record.");
    expect(preview.stats).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Open risks", value: "0" })])
    );
    expect(preview.facts.some((fact) => fact.startsWith("Read failure:"))).toBe(false);
    expect(response.findings.some((finding) => finding.startsWith("Read failure:"))).toBe(false);
    expect(response.caution ?? "").not.toContain("Read failure");
  });
});

/*
  THE FUNDING ANSWERS COUNT PROJECTS (October 14, 2026). Planner Agent's
  workspace answers counted "project funding lanes" and "project reimbursement
  lanes", offered to "Create lead funding anchor now", and the preview said
  "3 missing a funding targets". A planner counts projects, so each count names
  projects, singular for one and plural otherwise. The words guard
  (planner-pages-carry-no-build-notes.test.ts) keeps the vocabulary out of the
  source; these pin the sentences as they are built, including the plurals the
  guard cannot read.
*/
describe("the workspace funding answers count projects in plain words", () => {
  type FundingCounts = Partial<WorkspaceAssistantContext["operationsSummary"]["counts"]>;
  type QueueItem = WorkspaceAssistantContext["operationsSummary"]["commandQueue"][number];

  function fundingWorkspace(counts: FundingCounts, commandQueue: QueueItem[] = []): WorkspaceAssistantContext {
    return {
      kind: "workspace",
      workspace: { id: "11111111-1111-4111-8111-111111111111", name: "Nevada County Vision Zero", role: "owner" },
      recentProject: null,
      recentRuns: [],
      currentRun: null,
      baselineRun: null,
      transit: { readable: true, feeds: [], staleRefetchableFeed: null },
      operationsSummary: {
        posture: "attention",
        headline: "Funding follow-through",
        detail: "Funding work is waiting.",
        counts: {
          projects: 3,
          activeProjects: 3,
          plans: 0,
          plansNeedingSetup: 0,
          programs: 0,
          activePrograms: 0,
          reports: 0,
          reportRefreshRecommended: 0,
          reportNoPacket: 0,
          reportPacketCurrent: 0,
          rtpFundingReviewPackets: 0,
          comparisonBackedReports: 0,
          fundingOpportunities: 3,
          openFundingOpportunities: 3,
          closingSoonFundingOpportunities: 0,
          overdueDecisionFundingOpportunities: 0,
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 0,
          projectFundingGapProjects: 0,
          queueDepth: commandQueue.length,
          aerialMissions: 0,
          aerialActiveMissions: 0,
          aerialReadyPackages: 0,
          ...counts,
        },
        nextCommand: commandQueue[0] ?? null,
        commandQueue,
        fullCommandQueue: commandQueue,
      },
    };
  }

  function relinkCommand(projectCount: number): QueueItem {
    return {
      key: "relink-project-invoice-awards",
      moduleKey: "grants",
      moduleLabel: "Grants",
      title: "Review possible invoice award links",
      detail: "Review the possible invoice award link and confirm eligibility, award terms and responsible approval.",
      href: "/projects/project-relink#project-invoices",
      targetProjectId: "project-relink",
      tone: "warning",
      priority: 4,
      badges: [{ label: "Possible links", value: projectCount }],
    };
  }

  /** Every sentence the panel shows for these answers, quick links included. */
  function everythingShown(context: WorkspaceAssistantContext): string {
    const preview = buildAssistantPreview(context);
    const answers = ["workspace-funding", "workspace-overview"].map((id) => buildAssistantResponse(context, id));
    const links = answers.flatMap((answer) => answer.quickLinks ?? []);
    return [
      preview.summary,
      ...preview.facts,
      ...answers.flatMap((answer) => [answer.summary, ...answer.findings, ...answer.nextSteps, ...answer.evidence]),
      ...links.flatMap((link) => [
        link.label,
        link.statusLabel,
        link.reason,
        link.prompt,
        link.promptLabel,
        link.executeAction && "postActionPrompt" in link.executeAction ? link.executeAction.postActionPrompt : undefined,
        link.executeAction && "notes" in link.executeAction ? link.executeAction.notes : undefined,
      ]),
    ]
      .filter((text): text is string => typeof text === "string")
      .join("\n");
  }

  it("counts projects with no funding target, one and many", () => {
    const one = fundingWorkspace({ projectFundingNeedAnchorProjects: 1 });
    const three = fundingWorkspace({ projectFundingNeedAnchorProjects: 3 });

    expect(buildAssistantPreview(one).facts).toContain("1 project has grant records but no funding target.");
    expect(buildAssistantResponse(one, "workspace-funding").summary).toBe("1 project has grant records but no funding target.");
    expect(buildAssistantResponse(three, "workspace-funding").summary).toBe("3 projects have grant records but no funding target.");
    expect(buildAssistantResponse(three, "workspace-overview").findings).toContain(
      "3 projects have grant records but no funding target."
    );
  });

  it("counts projects that need grant opportunities, a pursue decision, or reimbursement follow-through", () => {
    const answers = (counts: Parameters<typeof fundingWorkspace>[0]) => {
      const response = buildAssistantResponse(fundingWorkspace(counts), "workspace-funding");
      return [response.summary, ...response.findings];
    };
    expect(answers({ projectFundingSourcingProjects: 1 })).toEqual(["1 project has a funding target but no grants attached."]);
    expect(answers({ projectFundingSourcingProjects: 2 })).toEqual(["2 projects have a funding target but no grants attached."]);
    expect(answers({ projectFundingDecisionProjects: 2 })).toEqual(["2 projects have grants attached but none marked pursue."]);
    expect(answers({ projectFundingReimbursementActiveProjects: 1 })).toEqual(["1 project has awards not fully invoiced."]);
    // Several kinds of work are each named, and nothing with a zero count is.
    expect(answers({ projectFundingSourcingProjects: 1, projectFundingGapProjects: 4 })).toEqual([
      "1 project has a funding target but no grants attached.",
      "4 projects still have a gap after the grants being pursued.",
    ]);
  });

  it("says a gap count is at most that many when a pursued call has no amount", () => {
    const shown = (possibleGapProjectCount: number) => {
      const context = fundingWorkspace({ projectFundingGapProjects: 2 });
      context.operationsSummary.possibleGapProjectCount = possibleGapProjectCount;
      const answer = buildAssistantResponse(context, "workspace-funding");
      const link = answer.quickLinks?.find((item) => item.id === "workspace-funding-agent");
      return [
        answer.summary,
        buildAssistantPreview(context).stats.find((stat) => stat.label === "Gap projects")?.value,
        link?.statusLabel,
        link?.reason,
      ];
    };
    expect(shown(0)).toEqual(["2 projects still have a gap after the grants being pursued.", "2", "2 gap projects", "Some projects still have a funding gap."]);
    // One gap is certain, so only the count is a limit.
    expect(shown(1)).toEqual(["At most 2 projects still have a gap after the grants being pursued.", "At most 2", "At most 2 gap projects", "Some projects still have a funding gap."]);
    expect(shown(2)[3]).toBe("Some projects may still have a funding gap.");
  });

  it("keeps possible workspace invoice award links subject to review", () => {
    const one = fundingWorkspace({}, [relinkCommand(1)]);
    const two = fundingWorkspace({}, [relinkCommand(2)]);

    expect(buildAssistantResponse(one, "workspace-funding").summary).toMatch(
      /^1 project has a possible invoice award link to review\./
    );
    expect(buildAssistantResponse(two, "workspace-funding").summary).toMatch(
      /^2 projects have possible invoice award links to review\./
    );
    // The overview puts this item first, so it names the work instead of counting it.
    expect(buildAssistantResponse(two, "workspace-overview").findings.join(" ")).toContain(
      "Review the possible invoice award link and confirm eligibility"
    );
    for (const context of [one, two]) {
      const response = buildAssistantResponse(context, "workspace-funding");
      expect(response.summary).toContain("This suggestion does not authorize a link.");
      expect(response.nextSteps.join(" ")).toContain("responsible approval before linking");
      expect(buildAssistantPreview(context).operatorCue?.detail).toContain("possible invoice award link");
      expect(everythingShown(context)).not.toMatch(/exact and ready|relinks ready|can be linked|safely relinked/i);
    }
  });

  it("never shows a planner a funding lane or an anchor", () => {
    const states: WorkspaceAssistantContext[] = [
      fundingWorkspace({ projectFundingNeedAnchorProjects: 2 }),
      fundingWorkspace({ projectFundingSourcingProjects: 2 }),
      fundingWorkspace({ projectFundingDecisionProjects: 2 }),
      fundingWorkspace({ projectFundingReimbursementActiveProjects: 2 }),
      fundingWorkspace({}, [relinkCommand(2)]),
    ];
    for (const context of states) {
      const shown = everythingShown(context);
      expect(shown.length).toBeGreaterThan(200);
      expect(shown).not.toMatch(/\blanes?\b/i);
      expect(shown).not.toMatch(/\banchors?\b/i);
      expect(shown).not.toMatch(/missing a funding targets/);
    }
  });
});


describe("project and program invoice award suggestion wording", () => {
  it.each(["project", "program"] as const)("keeps %s proposed links subject to review and human approval", (kind) => {
    const context = kind === "project" ? buildProjectContextWithOverdue(0) : buildProgramContextWithOverdue(0);
    Object.assign(context.fundingSummary, {
      closingSoonCount: 0, activePursueCount: 1, pursueCount: 1, leadOpportunity: null, awardCount: 1,
      exactInvoiceAwardRelink: { invoiceId: "invoice-suggested", fundingAwardId: "award-suggested" },
    });
    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, `${kind}-funding`);
    const surfaces = [preview.facts.join(" "), response.findings.join(" "), ...response.nextSteps];
    expect(preview.operatorCue?.title).toBe("Review proposed invoice award link");
    for (const surface of surfaces) expect(surface).toContain("human approval before linking");
    expect(preview.facts.join(" ")).toContain("Verify eligibility and award terms");
    expect(preview.operatorCue?.detail).toContain("Verify eligibility and award terms");
    expect(response.findings.join(" ")).toContain("Verify eligibility and award terms");
    expect(response.nextSteps.join(" ")).toContain("Verify eligibility and award terms");
    const shown = JSON.stringify([preview, response]);
    expect(shown).not.toMatch(/exact (?:invoice|match|relink)|relink is ready|repaired directly|safe enough to auto-execute|eligible invoice/i);
  });

  it("does not attach another project's award or packet to the primary project in program advice", () => {
    const context = buildProgramContextWithOverdue(0);
    Object.assign(context.fundingSummary, {
      awardCount: 1, awardsOnPrimaryProject: false, reimbursementPacketCount: 9, uninvoicedAwardAmount: 400,
      exactInvoiceAwardRelink: { invoiceId: "old", fundingAwardId: "elsewhere" }, closingSoonCount: 0,
    });
    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, "program-funding");
    expect(preview.facts).toContain("$400 awarded and not yet invoiced.");
    expect(preview.operatorCue?.title).toBe("Invoice the remaining $400");
    expect(preview.operatorCue?.detail).toContain("each program award and its invoices in Grants");
    expect(response.findings).toContain("$400 awarded and not yet invoiced.");
    expect(response.findings.join(" ")).toContain("These awards are not all on the primary project.");
    expect(response.nextSteps.join(" ")).toContain("/grants#grants-awards-reimbursement");
    expect(JSON.stringify([preview, response])).not.toMatch(/#project-invoices|9 reimbursement packets|suggested invoice award link|No uncovered linked-project/i);
  });

  it.each(["project", "program"] as const)("describes absent %s suggestions without claiming execution eligibility", (kind) => {
    const context = kind === "project" ? buildProjectContextWithOverdue(0) : buildProgramContextWithOverdue(0);
    const response = buildAssistantResponse(context, `${kind}-funding`);
    expect([response.summary, ...response.findings, ...response.nextSteps].join(" ")).not.toMatch(/invoice award link/i);
    expect(JSON.stringify(response)).not.toMatch(/exact invoice relink ready|safe enough to auto-execute/i);
  });
});

describe("issuance guidance and unknown opportunity counts", () => {
  it.each(["project", "program"] as const)("does not advise a new %s decision when every issued opportunity already has an award", (kind) => {
    const context = kind === "project" ? buildProjectContextWithOverdue(0) : buildProgramContextWithOverdue(0);
    Object.assign(context.fundingSummary, {
      opportunityCount: 1, openCount: 1, closingSoonCount: 0, overdueDecisionCount: 0, pursueCount: 0,
      awardRecordCount: 0, awardCount: 1, leadOpportunity: null, leadAwardOpportunity: null,
      leadClosingOpportunity: null, leadOverdueOpportunity: null, exactInvoiceAwardRelink: null,
      uninvoicedAwardAmount: 0, gapAmount: null,
    });
    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, `${kind}-funding`);
    expect(response.nextSteps[0]).not.toMatch(/decide/i);
    expect(JSON.stringify([preview.facts, response])).not.toMatch(/Next to decide|Decide on|pursue or skip|marked pursue/);
    expect(response.summary).toBe("1 funding opportunity linked: 1 open or upcoming.");
  });

  it.each(["project", "program"] as const)("uses a short %s fallback for unknown counts in previews and funding responses", (kind) => {
    const context = kind === "project" ? buildProjectContextWithOverdue(0) : buildProgramContextWithOverdue(0);
    Object.assign(context.fundingSummary, {
      opportunityCount: null, openCount: null, closingSoonCount: null, overdueDecisionCount: null,
      activePursueCount: null,
      pursueCount: null, awardRecordCount: null, gapAmount: null, opportunitiesUnavailable: true,
      leadOpportunity: null, leadClosingOpportunity: null, leadOverdueOpportunity: null, leadAwardOpportunity: null,
    });
    const preview = buildAssistantPreview(context);
    const response = buildAssistantResponse(context, `${kind}-funding`);
    expect(preview.stats.find((stat) => stat.label === "Funding")?.value).toBe("Unknown");
    expect(preview.operatorCue?.title).toBe("Check the funding list");
    expect(preview.operatorCue?.detail).toBe("OpenPlan could not count the funding opportunities here. Check the full list before choosing what to pursue.");
    expect(response.summary).toBe(preview.operatorCue?.detail);
    expect(response.evidence).toContain("Funding opportunities: Unknown");
    expect(response.evidence).toContain("Award records needed: Unassessed");
    expect(response.evidence).toContain("Funding gap: Unknown");
    expect(JSON.stringify([preview.facts, response])).not.toMatch(/null opportunit|No funding opportunities|No open or upcoming|No awarded opportunity|At least one linked/);
  });
});

describe("supplied issued leads remain administrative facts", () => {
  it.each(["project", "program"] as const)("does not narrate a supplied issued or awarded %s lead as a new decision", (kind) => {
    for (const change of [
      { hasSourceBackedIssuance: true }, { hasSourceBackedIssuance: undefined },
      { status: "awarded" }, { status: "closed" }, { status: "archived" },
      { closesAt: "2000-01-01" }, { decisionState: "skip" }, { decisionState: null },
    ]) {
      const context = kind === "project" ? buildProjectContextWithOverdue(0) : buildProgramContextWithOverdue(0);
      context.fundingSummary.leadOpportunity = {
        ...context.fundingSummary.leadOpportunity!, ...change,
      };
      context.fundingSummary.closingSoonCount = 0;
      const preview = buildAssistantPreview(context);
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(preview.facts.join(" ")).not.toMatch(/Next to decide|Decide on/);
      expect(response.findings.join(" ")).not.toContain("Next to decide");
      expect(response.nextSteps[0]).not.toMatch(/decide/i);
    }
  });
});
