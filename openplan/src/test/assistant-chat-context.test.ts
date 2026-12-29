import { area } from "./fixtures/comparison-area";
import { crashes } from "./fixtures/complete-crash-snapshot";
import { describe, expect, it } from "vitest";

import {
  ASSISTANT_CHAT_CONTEXT_MAX_CHARS,
  ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER,
  buildAssistantChatContextLines,
  assistantTodayLine,
  buildAssistantChatSystemPrompt,
} from "@/lib/assistant/chat-context";
import type {
  ProjectAssistantContext,
  RtpAssistantContext,
  RunAssistantContext,
  WorkspaceAssistantContext,
} from "@/lib/assistant/context";
import { buildJurisdictionReadinessPayload } from "@/lib/jurisdiction-readiness/payload";

function buildOperationsSummary(
  overrides?: Partial<WorkspaceAssistantContext["operationsSummary"]["counts"]>
): WorkspaceAssistantContext["operationsSummary"] {
  return {
    posture: "attention",
    headline: "Two funding decisions are overdue.",
    detail: "Workspace pressure is concentrated in the funding queue.",
    counts: {
      projects: 4,
      activeProjects: 3,
      plans: 2,
      plansNeedingSetup: 1,
      programs: 1,
      activePrograms: 1,
      reports: 5,
      reportRefreshRecommended: 2,
      reportNoPacket: 1,
      reportPacketCurrent: 2,
      rtpFundingReviewPackets: 1,
      comparisonBackedReports: 2,
      fundingOpportunities: 6,
      openFundingOpportunities: 3,
      closingSoonFundingOpportunities: 1,
      overdueDecisionFundingOpportunities: 2,
      projectFundingNeedAnchorProjects: 1,
      projectFundingSourcingProjects: 1,
      projectFundingDecisionProjects: 1,
      projectFundingAwardRecordProjects: 0,
      projectFundingReimbursementStartProjects: 0,
      projectFundingReimbursementActiveProjects: 0,
      projectFundingGapProjects: 2,
      queueDepth: 7,
      aerialMissions: 0,
      aerialActiveMissions: 0,
      aerialReadyPackages: 0,
      ...overrides,
    },
    nextCommand: {
      key: "funding-decision",
      title: "Record the SS4A pursue decision",
      detail: "The decision window closes this week.",
      href: "/funding",
      tone: "warning",
      priority: 1,
      badges: [],
    } as unknown as WorkspaceAssistantContext["operationsSummary"]["nextCommand"],
    commandQueue: [],
    fullCommandQueue: [],
  };
}

function buildWorkspaceContext(): WorkspaceAssistantContext {
  return {
    kind: "workspace",
    workspace: { id: "ws-1", name: "Foothill COG", role: "admin" },
    recentProject: {
      id: "proj-1",
      name: "Elm Corridor Study",
      status: "active",
      planType: "corridor_plan",
      deliveryPhase: "discovery",
      updatedAt: "2026-07-01T12:00:00.000Z",
    },
    recentRuns: [
      { id: "run-1", title: "Elm St corridor scan", createdAt: "2026-07-02T08:00:00.000Z" },
      { id: "run-2", title: "Downtown transit access", createdAt: "2026-06-28T08:00:00.000Z" },
    ],
    currentRun: null,
    baselineRun: null,
    operationsSummary: buildOperationsSummary(),
    // A workspace that has ingested no transit feeds — a real state, and the
    // one this file's assertions are about. `readable: true` says the read
    // answered; an unreadable summary would be a different claim entirely.
    transit: { readable: true, feeds: [], staleRefetchableFeed: null },
  };
}

function buildProjectContext(): ProjectAssistantContext {
  return {
    kind: "project",
    workspace: { id: "ws-1", name: "Foothill COG", role: "member" },
    project: {
      id: "proj-1",
      name: "Elm Corridor Study",
      summary: "Multimodal corridor safety and access study.",
      status: "active",
      planType: "corridor_plan",
      deliveryPhase: "analysis",
      updatedAt: "2026-07-10T12:00:00.000Z",
    },
    counts: {
      deliverables: 4,
      risks: 2,
      issues: 1,
      decisions: 3,
      meetings: 5,
      linkedDatasets: 6,
      overlayReadyDatasets: 4,
      recentRuns: 2,
    },
    fundingSummary: {
      opportunityCount: 5,
      openCount: 3,
      closingSoonCount: 1,
      overdueDecisionCount: 1,
      activePursueCount: 1,
      pursueCount: 2,
      awardCount: 1,
      awardRecordCount: 1,
      fundingNeedAmount: 2400000,
      gapAmount: 800000,
      requestedReimbursementAmount: null,
      uninvoicedAwardAmount: 150000,
      reimbursementStatus: "sourcing",
      reimbursementPacketCount: 0,
      exactInvoiceAwardRelink: null,
      leadOpportunity: {
        id: "opp-1",
        title: "SS4A Implementation Grant",
        status: "open",
        decisionState: "pursue",
        closesAt: "2026-08-15T00:00:00.000Z",
        decisionDueAt: null,
      },
      leadOverdueOpportunity: {
        id: "opp-2",
        title: "ATP Cycle 7",
        status: "open",
        decisionState: null,
        closesAt: null,
        decisionDueAt: "2026-07-01T00:00:00.000Z",
      },
      leadClosingOpportunity: null,
      leadAwardOpportunity: null,
    },
    stageGateSummary: null as unknown as ProjectAssistantContext["stageGateSummary"],
    linkedDatasets: [],
    recentRuns: [
      {
        id: "run-1",
        title: "Elm St corridor scan",
        createdAt: "2026-07-02T08:00:00.000Z",
        summaryText: "Moderate density, limited transit access.",
      },
    ],
    reportSummary: {
      linkedReportCount: 3,
      evidenceBackedCount: 2,
      comparisonBackedCount: 1,
      noPacketCount: 1,
      refreshRecommendedCount: 1,
      recommendedReport: null,
    },
  };
}

function buildRtpCycleContext(): RtpAssistantContext {
  return {
    kind: "rtp_cycle",
    workspace: { id: "ws-1", name: "Foothill COG", role: "admin" },
    defaultModelingCountyRunId: null,
    rtpCycle: {
      id: "cycle-1",
      title: "2026 RTP Update",
      summary: null,
      status: "public_review",
      geographyLabel: "Tri-county region",
      horizonStartYear: 2026,
      horizonEndYear: 2046,
      adoptionTargetDate: "2026-12-01T00:00:00.000Z",
      publicReviewOpenAt: null,
      publicReviewCloseAt: null,
      updatedAt: "2026-07-05T00:00:00.000Z",
    },
    readiness: null as unknown as RtpAssistantContext["readiness"],
    workflow: null as unknown as RtpAssistantContext["workflow"],
    counts: {
      chapters: 8,
      readyForReviewChapters: 5,
      completeChapters: 2,
      linkedProjects: 12,
      engagementCampaigns: 2,
      packetReports: 3,
    },
    packetSummary: {
      linkedReportCount: 3,
      noPacketCount: 0,
      refreshRecommendedCount: 1,
      recommendedReport: null,
    },
    operationsSummary: buildOperationsSummary(),
  };
}

function buildRunContext(): RunAssistantContext {
  return {
    kind: "run",
    workspace: { id: "ws-1", name: "Foothill COG", role: "member" },
    run: {
      id: "run-1",
      title: "Elm St corridor scan",
      summary: "Screening-grade corridor scan.",
      createdAt: "2026-07-02T08:00:00.000Z",
      queryText: "Elm Street between 1st and 9th",
      corridor_geojson: area,
      metrics: { population: 5000, jobs: 1200, crashes: 14 },
    },
    baselineRun: {
      id: "run-0",
      title: "Baseline corridor scan",
      createdAt: "2026-06-01T08:00:00.000Z",
      corridor_geojson: area,
      metrics: { population: 4800, jobs: 1100 },
    },
  };
}

describe("buildAssistantChatContextLines", () => {
  it("serializes workspace context with surface, workspace, and operations posture lines", () => {
    const context = buildWorkspaceContext();
    const lines = buildAssistantChatContextLines(context);
    const joined = lines.join("\n");

    expect(lines[0]).toBe("Current surface: workspace");
    expect(joined).toContain("Workspace: Foothill COG · ");
    expect(joined).toContain('Most recent project: "Elm Corridor Study"');
    expect(joined).toContain("Operations posture: attention. Two funding decisions are overdue.");
    expect(joined).toContain("Funding queue: 6 opportunities (3 open, 1 closing soon, 2 overdue decisions)");
    expect(joined).toContain("· 2 projects with funding gaps");
    for (const readNotice of [null, "Some records could not be read."]) {
      Object.assign(context.operationsSummary, { possibleGapProjectCount: 1, readNotice });
      expect(buildAssistantChatContextLines(context).join("\n")).toContain("at most 2 projects with funding gaps");
    }
    expect(joined).toContain("Command queue depth: 7");
    expect(joined).toContain("Next queued command: Record the SS4A pursue decision");
  });

  it("serializes project context with counts and funding posture, including currency amounts", () => {
    const context = buildProjectContext();
    const lines = buildAssistantChatContextLines(context);
    const joined = lines.join("\n");

    expect(joined).toMatch(/· 2 recent runs$/m);
    // The read stops at five rows, so five is a floor and not a total.
    const full = buildAssistantChatContextLines({ ...context, counts: { ...context.counts, recentRuns: 5 } });
    expect(full.join("\n")).toMatch(/· at least 5 recent runs$/m);
    expect(lines[0]).toBe("Current surface: project");
    expect(joined).toContain('Project: "Elm Corridor Study", status active, type corridor_plan, phase analysis');
    expect(joined).toContain("Project counts: 4 deliverables · 2 risks · 1 issues · 3 decisions · 5 meetings");
    expect(joined).toContain(
      "Funding opportunities: 5 total · 3 open or upcoming · 1 closing soon · 1 overdue decision · 2 marked pursue · 1 active pursuit"
    );
    expect(joined).toContain("Award records needed: 1");
    expect(joined).not.toContain("1 award records");
    expect(joined).toContain("need $2,400,000");
    expect(joined).toContain("gap $800,000");
    Object.assign(context.fundingSummary, { pursuedWithoutAmountCount: 1, gapAtMost: true });
    expect(buildAssistantChatContextLines(context).join("\n")).toContain("gap at most $800,000 (no amount on 1 pursued call)");
    expect(joined).toContain('Lead funding opportunity: "SS4A Implementation Grant" (status open, decision pursue, closes 2026-08-15)');
    expect(joined).toContain('Overdue decision: "ATP Cycle 7"');
    expect(joined).toContain("Report posture: 3 linked reports (2 evidence-backed, 1 without packets, 1 refresh recommended)");
  });

  it.each(["opportunityCount", "openCount", "closingSoonCount", "overdueDecisionCount", "pursueCount", "activePursueCount", "opportunitiesUnavailable"] as const)(
    "withholds an incomplete funding summary and stale leads for %s", field => {
      const context = buildProjectContext();
      if (field === "opportunitiesUnavailable") context.fundingSummary[field] = true;
      else context.fundingSummary[field] = null;
      const lines = buildAssistantChatContextLines(context);
      expect(lines).toContain("Funding opportunities are unassessed. Review the register before recommending a decision.");
      expect(lines).toContain("The number of award records needed is unassessed.");
      expect(lines.join("\n")).toContain("need $2,400,000");
      expect(lines.join("\n")).not.toMatch(/Lead funding opportunity:|Overdue decision:|gap \$800,000|Award records needed:|null (?:total|open|closing|overdue|marked)/);
    }
  );

  it.each([0, null])("keeps a missing award record count of %s distinct from the opportunity count", count => {
    const context = buildProjectContext();
    context.fundingSummary.awardRecordCount = count;
    const lines = buildAssistantChatContextLines(context);
    expect(lines.join("\n")).toContain("Funding opportunities: 5 total");
    expect(lines).toContain(count === null ? "The number of award records needed is unassessed." : "Award records needed: 0");
    expect(lines.join("\n").includes("gap $800,000")).toBe(count !== null);
  });

  it.each(["issued", "awarded"])("does not promote an %s opportunity to a new decision in chat", kind => {
    const context = buildProjectContext();
    const indication = kind === "issued" ? { hasSourceBackedIssuance: true } : { status: "awarded" };
    Object.assign(context.fundingSummary.leadOpportunity!, indication);
    Object.assign(context.fundingSummary.leadOverdueOpportunity!, indication);
    const lines = buildAssistantChatContextLines(context);
    expect(lines.join("\n")).not.toMatch(/Lead funding opportunity:|Overdue decision:/);
    expect(lines).toContain("Award records needed: 1");
  });

  it("carries exact jurisdiction status, limits, registry hash, and evidence into assistant grounding", () => {
    const context = buildProjectContext();
    context.jurisdictionReadiness = buildJurisdictionReadinessPayload(
      { countryCode: "US", subdivisionCode: "OR", label: "Deschutes County, Oregon" },
      "e".repeat(64),
    );

    const joined = buildAssistantChatContextLines(context).join("\n");

    expect(joined).toContain("Local support for Deschutes County, Oregon:");
    expect(joined).toContain("Project record and evidence handoff: Partly supported");
    expect(joined).toContain("Land-use plan: Unavailable here");
    expect(joined).toContain("Safety analysis: Partly supported");
    expect(joined).toContain("Grants and reimbursement: Partly supported");
    expect(joined).toContain("Model validation evidence: Unavailable here");
    expect(joined).toContain("Deschutes County, Oregon");
    expect(joined).toContain("sha256:" + "e".repeat(64));
    expect(joined).toContain("One v0.42 Oregon start-to-handoff journey is frozen");
    expect(joined).toContain("docs/ops/2026-08-28-v0.37-governed-decision-handoff-correction-proof.md");
  });

  it("serializes RTP cycle context with horizon and packet posture", () => {
    const lines = buildAssistantChatContextLines(buildRtpCycleContext());
    const joined = lines.join("\n");

    expect(lines[0]).toBe("Current surface: rtp cycle");
    expect(joined).toContain('RTP cycle: "2026 RTP Update", status public_review, horizon 2026–2046');
    expect(joined).toContain("adoption target 2026-12-01");
    expect(joined).toContain("Cycle counts: 8 chapters (5 ready for review, 2 complete) · 12 linked projects");
    expect(joined).toContain("Packet posture: 3 linked reports · 0 without packets · 1 refresh recommended");
  });

  it("serializes run context with compact metrics JSON and the baseline run", () => {
    const lines = buildAssistantChatContextLines(buildRunContext());
    const joined = lines.join("\n");

    expect(joined).toContain('Analysis run: "Elm St corridor scan" (created 2026-07-02)');
    expect(joined).toContain("query: Elm Street between 1st and 9th");
    expect(joined).toContain("Both runs: no crash source recorded.");
    expect(joined).not.toContain('"crashes":14');
    expect(joined).toContain('Run metrics: {"population":5000,"jobs":1200}');
    expect(joined).toContain('Baseline run: "Baseline corridor scan", metrics {"population":4800,"jobs":1100}');
  });

  it("keeps the run summary beside a baseline unless the crash comparison is refused", () => {
    const context = buildRunContext();
    context.run.summary = "Transit reaches most homes.";
    expect(buildAssistantChatContextLines(context).join("\n")).not.toContain("Run summary:");
    context.run.metrics.sourceSnapshots = { crashes };
    context.baselineRun!.metrics.sourceSnapshots = { crashes };
    const joined = buildAssistantChatContextLines(context).join("\n");
    expect(joined).toContain("Run summary: Transit reaches most homes.");
    expect(joined).toContain('"crashes":14');
  });

  it("keeps the open run's own figures and drops the baseline's when the boundaries differ", () => {
    const square = (x: number) => ({ type: "Polygon", coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] });
    const context = buildRunContext();
    context.run.summary = "Transit reaches most homes.";
    context.run.corridor_geojson = square(0);
    context.baselineRun!.corridor_geojson = square(5);
    const joined = buildAssistantChatContextLines(context).join("\n");
    expect(joined).toContain("The study areas differ. The baseline's figures are left out.");
    expect(joined).toContain("Run summary: Transit reaches most homes.");
    expect(joined).toMatch(/Run metrics: \{[^}]*"population":5000/);
    expect(joined).toMatch(/Baseline run: "Baseline corridor scan"$/m);
    expect(joined).not.toContain("4800");
  });

  it("keeps the fatal counts it says it compared when only the safety score is refused", () => {
    const context = buildRunContext();
    const sourceSnapshots = { crashes: { ...crashes, unclassifiedCrashes: 6, unclassifiedPossiblyFatal: 0 } };
    context.run.metrics = { totalFatalCrashes: 5, safetyScore: 70, sourceSnapshots };
    context.baselineRun!.metrics = { totalFatalCrashes: 4, safetyScore: 60, sourceSnapshots };
    const joined = buildAssistantChatContextLines(context).join("\n");
    expect(joined).toContain("Both runs: 6 crashes have no severity.");
    expect(joined).toContain("Fatal Crashes 1");
    expect(joined).toContain('Run metrics: {"totalFatalCrashes":5}');
  });

  it("never gives the model a density of 0 beside a count", () => {
    const context = buildRunContext();
    const counted = { totalFatalCrashes: 21, crashesPerSquareMile: 0, totalTransitStops: 12, stopsPerSquareMile: 0 };
    const none = { totalFatalCrashes: 0, crashesPerSquareMile: 0, totalTransitStops: 0, stopsPerSquareMile: 0 };
    context.run.metrics = { ...counted };
    const zero = /PerSquareMile":0/;
    // Beside a baseline read another way, the count of stops is left out. It still decides how the density reads.
    context.baselineRun!.metrics = { ...counted, sourceSnapshots: { transit: { source: "gtfs" } } };
    const compared = buildAssistantChatContextLines(context).join("\n");
    expect(compared).not.toContain("totalTransitStops");
    expect(compared.match(/"stopsPerSquareMile":"less than 0.1"/g)).toHaveLength(2);
    expect(compared).not.toMatch(zero);

    context.baselineRun = null;
    const single = buildAssistantChatContextLines(context).join("\n");
    expect(single).toContain('"totalFatalCrashes":21,"crashesPerSquareMile":"less than 0.1"');
    expect(single).toContain('"totalTransitStops":12,"stopsPerSquareMile":"less than 0.1"');
    const surface = { ...buildWorkspaceContext(), kind: "analysis_studio" as const, currentRun: context.run };
    expect(buildAssistantChatContextLines(surface).join("\n")).not.toMatch(zero);

    context.run.metrics = none;
    expect(buildAssistantChatContextLines(context).join("\n")).toMatch(zero);
  });

  it("truncates oversized run metrics instead of dumping them", () => {
    const context = buildRunContext();
    context.run.metrics = { blob: "x".repeat(5000) };

    const lines = buildAssistantChatContextLines(context);
    const metricsLine = lines.find((line) => line.startsWith("Run metrics:"));

    expect(metricsLine).toBeDefined();
    expect(metricsLine!.length).toBeLessThan(1000);
    expect(metricsLine).toContain("…");
  });
});

describe("buildAssistantChatSystemPrompt", () => {
  it("puts today's date beside the instructions and says a date before it has passed", () => {
    const prompt = buildAssistantChatSystemPrompt(buildWorkspaceContext(), { today: "2026-10-11" });
    const [beforeContext] = prompt.split("WORKSPACE CONTEXT");
    expect(beforeContext).toContain("TODAY: 2026-10-11 (UTC calendar date).");
    expect(beforeContext).toContain("before today has passed");
    expect(assistantTodayLine("2027-01-05")).toContain("TODAY: 2027-01-05");
  });

  it("includes grounding, no-invention, screening-grade, tool-use, and propose-only rules", () => {
    const prompt = buildAssistantChatSystemPrompt(buildWorkspaceContext(), { today: "2026-10-11" });

    expect(prompt).toContain("copilot for city and regional transportation planners");
    expect(prompt).toContain("Never invent workspace data.");
    expect(prompt).toContain("screening-grade");
    expect(prompt).toContain("Never upgrade an unassessed, inconclusive or internal prototype result to screening-grade");
    expect(prompt).toContain("Report AequilibraE and ActivitySim separately");
    expect(prompt).toContain("Their agreement does not establish accuracy");
    expect(prompt).toContain("TOOLS:");
    expect(prompt).toContain("row-level security applies");
    expect(prompt).toContain("PROPOSALS:");
    expect(prompt).toContain("PROPOSE a write action, never execute one");
    expect(prompt).toContain("Never claim an action was performed");
    // The old blanket prohibition is gone — chat can now propose (not execute).
    expect(prompt).not.toContain("You cannot execute actions from chat.");
    expect(prompt).toContain("WORKSPACE CONTEXT (RLS-scoped, current surface):");
  });

  it("embeds the serialized context lines as bullet entries", () => {
    const prompt = buildAssistantChatSystemPrompt(buildProjectContext(), { today: "2026-10-11" });

    expect(prompt).toContain("- Current surface: project");
    expect(prompt).toContain('- Project: "Elm Corridor Study"');
  });

  it("caps the context portion and appends a truncation marker when over budget", () => {
    const context = buildProjectContext();
    context.project.summary = "A ".repeat(600);

    const prompt = buildAssistantChatSystemPrompt(context, { today: "2026-10-11", maxContextChars: 300 });
    const contextPortion = prompt.split("WORKSPACE CONTEXT (RLS-scoped, current surface):")[1];

    expect(prompt).toContain(ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER);
    expect(contextPortion.length).toBeLessThan(300 + ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER.length + 100);
    // Instructions always survive truncation.
    expect(prompt).toContain("Never invent workspace data.");
  });

  it("keeps the default prompt within the configured budget for a dense context", () => {
    const prompt = buildAssistantChatSystemPrompt(buildProjectContext(), { today: "2026-10-11" });
    const contextPortion = prompt.split("WORKSPACE CONTEXT (RLS-scoped, current surface):")[1];

    expect(contextPortion.length).toBeLessThanOrEqual(ASSISTANT_CHAT_CONTEXT_MAX_CHARS + ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER.length + 100);
    expect(prompt).not.toContain(ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER);
  });
});
