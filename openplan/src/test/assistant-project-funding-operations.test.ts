import { describe, expect, it } from "vitest";
import { buildAssistantOperations } from "@/lib/assistant/operations";
import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";
import type { ProjectAssistantContext, ProgramAssistantContext } from "@/lib/assistant/context";

function buildProjectContext(): ProjectAssistantContext {
  return {
    kind: "project",
    workspace: {
      id: "workspace-1",
      name: "Test Workspace",
      role: "owner",
    },
    project: {
      id: "project-1",
      name: "Test Project",
      summary: null,
      status: "active",
      planType: "corridor_study",
      deliveryPhase: "scoping",
      updatedAt: "2026-04-11T18:00:00.000Z",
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
      opportunityCount: 1,
      openCount: 1,
      closingSoonCount: 0,
      overdueDecisionCount: 0,
      activePursueCount: 0,
      pursueCount: 0,
      awardCount: 0,
      awardRecordCount: 0,
      fundingNeedAmount: 500000,
      gapAmount: 500000,
      requestedReimbursementAmount: null,
      uninvoicedAwardAmount: null,
      reimbursementStatus: null,
      reimbursementPacketCount: 0,
      exactInvoiceAwardRelink: null,
      leadOpportunity: {
        hasSourceBackedIssuance: false,
        id: "opp-1",
        title: "ATP Cycle 8",
        status: "open",
        decisionState: "monitor",
        closesAt: null,
        decisionDueAt: null,
      },
      leadOverdueOpportunity: null,
      leadClosingOpportunity: null,
      leadAwardOpportunity: null,
    },
    stageGateSummary: {
      blockedGate: null,
      // The gate board reads three states, not two: a readable-but-empty log and
      // an unreadable one are different facts, and a fixture that omits
      // `decisionsRead` describes neither. It was previously cast past, which
      // hid the omission until a consumer read it.
      decisionsRead: { readable: true, reason: null },
      nextGate: null,
      holdCount: 0,
      passCount: 0,
      notStartedCount: 0,
      decisionCount: 0,
    } as unknown as ProjectAssistantContext["stageGateSummary"],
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

function buildProgramContext(): ProgramAssistantContext {
  return {
    kind: "program",
    workspace: {
      id: "workspace-1",
      name: "Test Workspace",
      role: "owner",
    },
    project: {
      id: "project-1",
      name: "Test Project",
    },
    program: {
      id: "program-1",
      title: "Test Program",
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
      opportunityCount: 1,
      openCount: 1,
      closingSoonCount: 0,
      overdueDecisionCount: 0,
      activePursueCount: 0,
      pursueCount: 0,
      awardCount: 0,
      awardRecordCount: 0,
      fundingNeedAmount: 500000,
      gapAmount: 500000,
      requestedReimbursementAmount: null,
      uninvoicedAwardAmount: null,
      reimbursementStatus: null,
      awardsOnPrimaryProject: true,
      projectNeedReadable: true,
      reimbursementPacketCount: 0,
      exactInvoiceAwardRelink: null,
      leadOpportunity: {
        hasSourceBackedIssuance: false,
        id: "opp-2",
        title: "RAISE 2026",
        status: "open",
        decisionState: "monitor",
        closesAt: null,
        decisionDueAt: null,
      },
      leadOverdueOpportunity: null,
      leadClosingOpportunity: null,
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
        projectFundingGapProjects: 1,
        queueDepth: 1,
        aerialMissions: 0,
        aerialActiveMissions: 0,
        aerialReadyPackages: 0,
      },
      nextCommand: null,
      commandQueue: [],
      fullCommandQueue: [],
    },
  };
}

describe("project and program funding operations", () => {
  it("says a gap that leaves out a call's amount is at most that figure", () => {
    for (const context of [buildProjectContext(), buildProgramContext()]) {
      const id = `${context.kind}-funding-record`;
      const label = () => buildAssistantOperations(context).find((link) => link.id === id)?.statusLabel;
      expect(label()).toBe("Gap $500,000");
      context.fundingSummary.gapAtMost = true;
      expect(label()).toBe("Gap at most $500,000");
    }
  });

  it("writes the same limit in its answers, next step and reason", () => {
    for (const context of [buildProjectContext(), buildProgramContext()]) {
      context.fundingSummary.activePursueCount = 1;
      const shown = () => {
        const answer = buildAssistantResponse(context, `${context.kind}-funding`);
        const link = buildAssistantOperations(context).find((item) => item.id === `${context.kind}-funding-agent`);
        return [answer.summary, ...answer.findings, ...answer.nextSteps, buildAssistantPreview(context).operatorCue?.detail, link?.reason, link?.statusLabel].join("\n");
      };
      const certain = shown();
      expect(certain).toMatch(/grants being pursued, not counting local match: \$500,000\./);
      expect(certain).toContain("Close the $500,000 funding gap, not counting local match");
      expect(certain).toContain(" do not cover ");
      expect(certain).not.toMatch(/at most|no amount/i);

      Object.assign(context.fundingSummary, { gapAtMost: true, pursuedWithoutAmountCount: 1 });
      const possible = shown();
      expect(possible).toContain("grants being pursued, not counting local match: at most $500,000 (no amount on 1 pursued call).");
      expect(possible).toContain("Close a funding gap of at most $500,000, not counting local match");
      expect(possible).toContain("after awards and grants being pursued. No amount on 1 pursued call.");
      expect(possible).toContain(" may not cover ");
      expect(possible).toContain("Gap at most $500,000");
    }
  });

  it("limits the gap in the project overview answer", () => {
    const context = buildProjectContext();
    const findings = () => buildAssistantResponse(context, "project-overview").findings.join("\n");
    expect(findings()).toContain("linked. $500,000 is still uncovered, not counting local match.");
    context.fundingSummary.gapAtMost = true;
    expect(findings()).toContain("linked. At most $500,000 is still uncovered, not counting local match.");
  });

  it("adds a project execute action to mark the lead funding opportunity pursue", () => {
    const links = buildAssistantOperations(buildProjectContext());
    const action = links.find((link) => link.id === "project-advance-funding-opportunity");

    expect(action).toBeDefined();
    expect(action?.executeAction?.kind).toBe("update_funding_opportunity_decision");
    if (action?.executeAction?.kind === "update_funding_opportunity_decision") {
      expect(action.executeAction.opportunityId).toBe("opp-1");
      expect(action.executeAction.decisionState).toBe("pursue");
    }
  });

  it("adds a program execute action to mark the lead funding opportunity pursue", () => {
    const links = buildAssistantOperations(buildProgramContext());
    const action = links.find((link) => link.id === "program-advance-funding-opportunity");

    expect(action).toBeDefined();
    expect(action?.executeAction?.kind).toBe("update_funding_opportunity_decision");
    if (action?.executeAction?.kind === "update_funding_opportunity_decision") {
      expect(action.executeAction.opportunityId).toBe("opp-2");
      expect(action.executeAction.decisionState).toBe("pursue");
    }
  });

  it("surfaces a project award-record action when an awarded opportunity is not yet recorded", () => {
    const context = buildProjectContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardRecordCount = 1;
    context.fundingSummary.leadOpportunity = null;
    context.fundingSummary.leadAwardOpportunity = {
      id: "opp-award-1",
      title: "ATP Cycle 8 Award",
      status: "awarded",
      decisionState: "pursue",
      closesAt: null,
      decisionDueAt: null,
    };

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "project-record-awarded-funding");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Record awarded funding");
    expect(action?.statusLabel).toBe("Award record needed");
  });

  it("surfaces a program award-record action when an awarded opportunity is not yet recorded", () => {
    const context = buildProgramContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardRecordCount = 1;
    context.fundingSummary.leadOpportunity = null;
    context.fundingSummary.leadAwardOpportunity = {
      id: "opp-award-2",
      title: "RAISE 2026 Award",
      status: "awarded",
      decisionState: "pursue",
      closesAt: null,
      decisionDueAt: null,
    };

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "program-record-awarded-funding");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Record awarded funding");
    expect(action?.statusLabel).toBe("Award record needed");
  });

  it("surfaces a project reimbursement action when awards are recorded but uninvoiced", () => {
    const context = buildProjectContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardCount = 1;
    context.fundingSummary.uninvoicedAwardAmount = 180000;
    context.fundingSummary.reimbursementPacketCount = 1;

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "project-reimbursement-lane");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Open reimbursement invoices");
    expect(action?.href).toBe("/projects/project-1#project-invoices");
    expect(links.find((link) => link.id === "project-create-reimbursement-record")).toBeUndefined();
  });

  it("creates a project reimbursement record from uninvoiced award posture", () => {
    const context = buildProjectContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardCount = 1;
    context.fundingSummary.uninvoicedAwardAmount = 180000;

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "project-create-reimbursement-record");

    expect(action).toBeDefined();
    expect(action?.executeAction?.kind).toBe("create_project_record");
    if (action?.executeAction?.kind === "create_project_record") {
      expect(action.executeAction.projectId).toBe("project-1");
      expect(action.executeAction.recordType).toBe("submittal");
      expect(action.executeAction.submittalType).toBe("reimbursement");
    }
  });

  it("surfaces a program reimbursement action when linked-project awards are uninvoiced", () => {
    const context = buildProgramContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardCount = 1;
    context.fundingSummary.uninvoicedAwardAmount = 225000;
    context.fundingSummary.reimbursementPacketCount = 1;

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "program-reimbursement-lane");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Open reimbursement invoices");
    expect(action?.href).toBe("/projects/project-1#project-invoices");
    expect(links.find((link) => link.id === "program-create-reimbursement-record")).toBeUndefined();
  });

  it("creates a program reimbursement record on the linked project from uninvoiced award posture", () => {
    const context = buildProgramContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardCount = 1;
    context.fundingSummary.uninvoicedAwardAmount = 225000;

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "program-create-reimbursement-record");

    expect(action).toBeDefined();
    expect(action?.executeAction?.kind).toBe("create_project_record");
    if (action?.executeAction?.kind === "create_project_record") {
      expect(action.executeAction.projectId).toBe("project-1");
      expect(action.executeAction.recordType).toBe("submittal");
      expect(action.executeAction.submittalType).toBe("reimbursement");
    }
  });

  it("offers a project invoice award suggestion subject to human approval", () => {
    const context = buildProjectContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardCount = 1;
    context.fundingSummary.uninvoicedAwardAmount = 180000;
    context.fundingSummary.exactInvoiceAwardRelink = {
      invoiceId: "invoice-1",
      fundingAwardId: "award-1",
    };

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "project-link-invoice-award");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Review proposed invoice award link");
    expect(action?.approval).toBe("approval_required");
    expect(action?.reason).toContain("suggested invoice award link");
    expect(action?.reason).toContain("Verify eligibility and award terms");
    expect(action?.reason).toContain("responsible human approval before linking");
    expect(action?.reason).toContain("does not authorize a link");
    const panel = links.find((link) => link.id === `${context.kind}-funding-agent`);
    expect(panel?.statusLabel).toBe("1 suggested link");
    expect(panel?.reason).toContain("suggested invoice award link");
    expect(panel?.reason).toContain("responsible human approval before linking");
    expect(action?.executeAction?.kind).toBe("link_billing_invoice_funding_award");
    expect(links.find((link) => link.id === "project-create-reimbursement-record")).toBeUndefined();
    if (action?.executeAction?.kind === "link_billing_invoice_funding_award") {
      expect(action.executeAction.workspaceId).toBe("workspace-1");
      expect(action.executeAction.invoiceId).toBe("invoice-1");
      expect(action.executeAction.fundingAwardId).toBe("award-1");
    }
  });

  it("offers a supplied project suggestion from a program subject to human approval", () => {
    const context = buildProgramContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.awardCount = 1;
    context.fundingSummary.uninvoicedAwardAmount = 225000;
    context.fundingSummary.exactInvoiceAwardRelink = {
      invoiceId: "invoice-2",
      fundingAwardId: "award-2",
    };

    const links = buildAssistantOperations(context);
    const action = links.find((link) => link.id === "program-link-invoice-award");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Review proposed invoice award link");
    expect(action?.approval).toBe("approval_required");
    expect(action?.reason).toContain("suggested invoice award link");
    expect(action?.reason).toContain("Verify eligibility and award terms");
    expect(action?.reason).toContain("responsible human approval before linking");
    expect(action?.reason).toContain("does not authorize a link");
    const panel = links.find((link) => link.id === `${context.kind}-funding-agent`);
    expect(panel?.statusLabel).toBe("1 suggested link");
    expect(panel?.reason).toContain("suggested invoice award link");
    expect(panel?.reason).toContain("responsible human approval before linking");
    expect(action?.executeAction?.kind).toBe("link_billing_invoice_funding_award");
    expect(links.find((link) => link.id === "program-create-reimbursement-record")).toBeUndefined();
    if (action?.executeAction?.kind === "link_billing_invoice_funding_award") {
      expect(action.executeAction.workspaceId).toBe("workspace-1");
      expect(action.executeAction.invoiceId).toBe("invoice-2");
      expect(action.executeAction.fundingAwardId).toBe("award-2");
    }
  });

  it("surfaces comparison-backed packet evidence in project funding posture as planning support", () => {
    const context = buildProjectContext();
    context.fundingSummary.pursueCount = 1;
    context.fundingSummary.activePursueCount = 1;
    context.fundingSummary.leadOpportunity = null;
    context.reportSummary = {
      linkedReportCount: 1,
      evidenceBackedCount: 1,
      comparisonBackedCount: 1,
      noPacketCount: 0,
      refreshRecommendedCount: 0,
      recommendedReport: {
        id: "report-1",
        title: "Grant Planning Packet",
        packetFreshness: {
          label: "Packet current",
          tone: "success",
          detail: "The packet is current with saved report context.",
        },
        comparisonDigest: {
          headline: "1 saved comparison · 1 ready",
          detail: "3 indicator deltas · Latest comparison updated Apr 11, 2026, 11:00 AM",
        },
      },
    };

    const links = buildAssistantOperations(context);
    const fundingAgent = links.find((link) => link.id === "project-funding-agent");
    const fundingRecord = links.find((link) => link.id === "project-funding-record");

    expect(fundingAgent?.reason).toContain("Saved comparison context from Grant Planning Packet can support grant planning language");
    expect(fundingAgent?.reason).toContain("does not prove award likelihood");
    expect(fundingRecord?.reason).toContain("Saved comparison context from Grant Planning Packet can support grant planning language");
  });
});


describe("program funding review without a project pair", () => {
  it.each([true, false])("withholds project actions for other program awards even with a proposed pair %s", (pair) => {
    const context = buildProgramContext();
    Object.assign(context.fundingSummary, {
      awardCount: 1, awardsOnPrimaryProject: false, uninvoicedAwardAmount: 125,
      exactInvoiceAwardRelink: pair ? { invoiceId: "old", fundingAwardId: "elsewhere" } : null,
    });
    const actions = buildAssistantOperations(context);
    const review = actions.find((link) => link.id === "program-reimbursement-lane");
    expect(review).toMatchObject({ href: "/grants#grants-awards-reimbursement", approval: "review",
      targetKind: "program", executionMode: "navigate", statusLabel: "Uninvoiced $125" });
    expect(review?.reason).toContain("each program award and its invoices");
    expect(review?.executeAction).toBeUndefined();
    expect(actions.some((link) => ["program-link-invoice-award", "program-create-reimbursement-record"].includes(link.id))).toBe(false);
    expect(actions.find((link) => link.id === "program-funding-agent")?.reason).toContain("Some program awards remain uninvoiced");
    expect(actions.find((link) => link.id === "program-funding-record")?.reason).toContain("Check program awards and their invoices in Grants");
  });

  it("preserves a recorded positive balance in project review navigation", () => {
    const context = buildProgramContext();
    Object.assign(context.fundingSummary, { awardCount: 1, activePursueCount: 1, pursueCount: 1, uninvoicedAwardAmount: 100 });
    const review = buildAssistantOperations(context).find((link) => link.id === "program-reimbursement-lane");
    expect(review?.statusLabel).toBe("Uninvoiced $100");
    expect(review?.executeAction).toBeUndefined();
  });

  it.each([null, 0])("keeps review navigation with an unassessed or zero uninvoiced balance %s", (uninvoicedAwardAmount) => {
    const context = buildProgramContext();
    Object.assign(context.fundingSummary, { awardCount: 1, activePursueCount: 1, pursueCount: 1, uninvoicedAwardAmount });
    const links = buildAssistantOperations(context);
    const review = links.find((link) => link.id === "program-reimbursement-lane");
    expect(review?.href).toBe("/projects/project-1#project-invoices");
    expect(review?.executionMode).toBe("navigate");
    expect(review?.statusLabel).toBe("Review project invoices");
    expect(review?.approval).toBe("review");
    expect(review?.executeAction).toBeUndefined();
    expect(review?.reason).toContain("do not establish a unique project invoice award link");
    expect(review?.reason).toContain("without preselecting a pair");
    expect(links.find((link) => link.id === "program-link-invoice-award")).toBeUndefined();
  });
});

describe("issuance-aware project and program operations", () => {
  it.each(["project", "program"] as const)("withholds %s pursuit of a supplied issued or awarded lead and preserves unrelated actions", (kind) => {
    for (const change of [
      { hasSourceBackedIssuance: true }, { hasSourceBackedIssuance: undefined },
      { status: "awarded" }, { status: "closed" }, { status: "archived" },
      { closesAt: "2000-01-01" }, { decisionState: "skip" }, { decisionState: null },
    ]) {
      const context = kind === "project" ? buildProjectContext() : buildProgramContext();
      const unrelated = (links: ReturnType<typeof buildAssistantOperations>) => links.filter((link) => !/funding|award|reimbursement|invoice/.test(link.id));
      const before = unrelated(buildAssistantOperations(context));
      context.fundingSummary.leadOpportunity = {
        ...context.fundingSummary.leadOpportunity!, ...change,
      };
      const links = buildAssistantOperations(context);
      expect(links.find((link) => link.id === `${kind}-advance-funding-opportunity`)).toBeUndefined();
      expect(unrelated(links)).toEqual(before);
    }
  });

  it.each(["project", "program"] as const)("withholds %s opportunity actions when counts are unknown and retains navigation", (kind) => {
    const context = kind === "project" ? buildProjectContext() : buildProgramContext();
    Object.assign(context.fundingSummary, {
      opportunityCount: null, openCount: null, closingSoonCount: null, overdueDecisionCount: null,
      activePursueCount: null,
      pursueCount: null, awardRecordCount: null, opportunitiesUnavailable: true,
    });
    const links = buildAssistantOperations(context);
    expect(links.find((link) => link.id === `${kind}-create-funding-record`)).toBeUndefined();
    expect(links.find((link) => link.id === `${kind}-advance-funding-opportunity`)).toBeUndefined();
    expect(links.find((link) => link.id === `${kind}-record-awarded-funding`)).toBeUndefined();
    expect(links.find((link) => link.id === `${kind}-review-funding-register`)).toMatchObject({
      href: kind === "project" ? "/projects/project-1#project-funding-opportunities" : "/programs/program-1#program-funding-opportunities",
      approval: "review", statusLabel: "Unassessed",
    });
    expect(links.find((link) => link.id === `${kind}-review-funding-register`)?.executeAction).toBeUndefined();
  });
});
