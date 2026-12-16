import { describe, expect, it } from "vitest";
import { buildAssistantOperations } from "@/lib/assistant/operations";
import type { WorkspaceAssistantContext } from "@/lib/assistant/context";

type OperationsSummaryOverrides = Partial<Omit<WorkspaceAssistantContext["operationsSummary"], "counts">> & {
  counts?: Partial<WorkspaceAssistantContext["operationsSummary"]["counts"]>;
};

function buildWorkspaceContext(overrides?: OperationsSummaryOverrides): WorkspaceAssistantContext {
  const operationsSummary: WorkspaceAssistantContext["operationsSummary"] = {
    posture: "attention",
    headline: "Anchor project funding needs",
    detail: "A project has linked opportunities but no funding-need anchor.",
    counts: {
      projects: 2,
      activeProjects: 2,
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
      projectFundingNeedAnchorProjects: 1,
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
      key: "anchor-project-funding-needs",
      title: "Anchor project funding needs",
      detail: "Reopen Anchor Project first so the gap can be measured honestly.",
      href: "/projects/project-anchor#project-funding-opportunities",
      targetProjectId: "project-anchor",
      targetProjectName: "Anchor Project",
      tone: "warning",
      priority: 3,
      badges: [{ label: "Missing anchors", value: 1 }],
    },
    commandQueue: [
      {
        key: "anchor-project-funding-needs",
        title: "Anchor project funding needs",
        detail: "Reopen Anchor Project first so the gap can be measured honestly.",
        href: "/projects/project-anchor#project-funding-opportunities",
        targetProjectId: "project-anchor",
        targetProjectName: "Anchor Project",
        tone: "warning",
        priority: 3,
        badges: [{ label: "Missing anchors", value: 1 }],
      },
    ],
    fullCommandQueue: [
      {
        key: "anchor-project-funding-needs",
        title: "Anchor project funding needs",
        detail: "Reopen Anchor Project first so the gap can be measured honestly.",
        href: "/projects/project-anchor#project-funding-opportunities",
        targetProjectId: "project-anchor",
        targetProjectName: "Anchor Project",
        tone: "warning",
        priority: 3,
        badges: [{ label: "Missing anchors", value: 1 }],
      },
    ],
  };

  return {
    kind: "workspace",
    workspace: {
      id: "workspace-1",
      name: "Test Workspace",
      role: "owner",
    },
    recentProject: {
      id: "project-1",
      name: "Recent Project",
      status: "active",
      planType: "corridor_study",
      deliveryPhase: "scoping",
      updatedAt: "2026-04-11T18:00:00.000Z",
    },
    recentRuns: [],
    currentRun: null,
    baselineRun: null,
    operationsSummary: {
      ...operationsSummary,
      ...overrides,
      counts: {
        ...operationsSummary.counts,
        ...overrides?.counts,
      },
      nextCommand: overrides?.nextCommand ?? operationsSummary.nextCommand,
      commandQueue: overrides?.commandQueue ?? operationsSummary.commandQueue,
      fullCommandQueue: overrides?.fullCommandQueue ?? overrides?.commandQueue ?? operationsSummary.fullCommandQueue,
    },
    // No transit feeds, and the read answered. This file is about funding
    // quick links; a workspace with a stale feed would add one more link to
    // every list below, which is not what these assertions are measuring.
    transit: { readable: true, feeds: [], staleRefetchableFeed: null },
  };
}

describe("assistant funding operations", () => {
  it("specializes the workspace next-command link for RTP funding-backed release review", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Run release review on current packets",
        detail: "A current RTP packet still carries linked-project funding follow-up.",
        counts: {
          reports: 1,
          reportPacketCurrent: 1,
          rtpFundingReviewPackets: 1,
          projectFundingNeedAnchorProjects: 0,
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
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open RTP grants follow-through");
    expect(action?.statusLabel).toBe("1 funding-backed packet");
    expect(action?.href).toBe("/grants#grants-gap-resolution-lane");
  });

  it("specializes the workspace next-command link for overdue monitored funding decisions", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Resolve overdue funding decisions",
        detail:
          "2 monitored funding opportunities are past their decision deadline without a pursue or skip call. ATP Cycle 8 is the oldest lapsed decision.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          overdueDecisionFundingOpportunities: 2,
        },
        nextCommand: {
          key: "resolve-overdue-funding-decisions",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Resolve overdue funding decisions",
          detail:
            "2 monitored funding opportunities are past their decision deadline without a pursue or skip call. ATP Cycle 8 is the oldest lapsed decision.",
          href: "/grants?focusOpportunityId=opp-overdue-1#funding-opportunity-opp-overdue-1",
          targetOpportunityId: "opp-overdue-1",
          targetOpportunityTitle: "ATP Cycle 8",
          tone: "warning",
          priority: 1.8,
          badges: [
            { label: "Overdue decisions", value: 2 },
            { label: "Open", value: 3 },
          ],
        },
        commandQueue: [
          {
            key: "resolve-overdue-funding-decisions",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Resolve overdue funding decisions",
            detail:
              "2 monitored funding opportunities are past their decision deadline without a pursue or skip call. ATP Cycle 8 is the oldest lapsed decision.",
            href: "/grants?focusOpportunityId=opp-overdue-1#funding-opportunity-opp-overdue-1",
            targetOpportunityId: "opp-overdue-1",
            targetOpportunityTitle: "ATP Cycle 8",
            tone: "warning",
            priority: 1.8,
            badges: [
              { label: "Overdue decisions", value: 2 },
              { label: "Open", value: 3 },
            ],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open overdue grant decisions");
    expect(action?.statusLabel).toBe("2 overdue decisions");
    expect(action?.href).toBe("/grants?focusOpportunityId=opp-overdue-1#funding-opportunity-opp-overdue-1");
    expect(action?.reason).toContain("past their recorded decision deadline");
    expect(action?.reason).toContain("ATP Cycle 8 is the lead overdue monitor decision to resolve first.");
    expect(action?.auditNote).toContain("On the Grants page, resolve the lapsed decision");
    expect(action?.auditNote).toContain("Lead overdue monitor decision: ATP Cycle 8.");
  });

  it("falls back to generic overdue narration when no lead opportunity title is available", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Resolve overdue funding decisions",
        detail: "1 monitored funding opportunity is past its decision deadline.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          overdueDecisionFundingOpportunities: 1,
        },
        nextCommand: {
          key: "resolve-overdue-funding-decisions",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Resolve overdue funding decisions",
          detail: "1 monitored funding opportunity is past its decision deadline.",
          href: "/grants",
          tone: "warning",
          priority: 1.8,
          badges: [{ label: "Overdue decisions", value: 1 }],
        },
        commandQueue: [
          {
            key: "resolve-overdue-funding-decisions",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Resolve overdue funding decisions",
            detail: "1 monitored funding opportunity is past its decision deadline.",
            href: "/grants",
            tone: "warning",
            priority: 1.8,
            badges: [{ label: "Overdue decisions", value: 1 }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.reason).not.toContain("is the lead overdue monitor decision");
    expect(action?.auditNote).not.toContain("Lead overdue monitor decision:");
  });

  it("singularizes the overdue narration when a single decision has lapsed", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Resolve overdue funding decisions",
        detail: "1 monitored funding opportunity is past its decision deadline.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          overdueDecisionFundingOpportunities: 1,
        },
        nextCommand: {
          key: "resolve-overdue-funding-decisions",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Resolve overdue funding decisions",
          detail: "1 monitored funding opportunity is past its decision deadline.",
          href: "/grants?focusOpportunityId=opp-overdue-solo#funding-opportunity-opp-overdue-solo",
          targetOpportunityId: "opp-overdue-solo",
          tone: "warning",
          priority: 1.8,
          badges: [{ label: "Overdue decisions", value: 1 }],
        },
        commandQueue: [
          {
            key: "resolve-overdue-funding-decisions",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Resolve overdue funding decisions",
            detail: "1 monitored funding opportunity is past its decision deadline.",
            href: "/grants?focusOpportunityId=opp-overdue-solo#funding-opportunity-opp-overdue-solo",
            targetOpportunityId: "opp-overdue-solo",
            tone: "warning",
            priority: 1.8,
            badges: [{ label: "Overdue decisions", value: 1 }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.statusLabel).toBe("1 overdue decision");
  });

  it("exposes a workspace-level execute action for the lead missing funding anchor", () => {
    const links = buildAssistantOperations(buildWorkspaceContext());
    const action = links.find((link) => link.id === "workspace-create-funding-profile");

    expect(action).toBeDefined();
    expect(action?.href).toBe("/grants?focusProjectId=project-anchor#grants-funding-need-editor");
    expect(action?.executeAction?.kind).toBe("create_project_funding_profile");
    if (action?.executeAction?.kind === "create_project_funding_profile") {
      expect(action.executeAction.projectId).toBe("project-anchor");
    }
  });

  it("switches the workspace funding agent into sourcing posture when need exists but opportunities do not", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Source project funding opportunities",
        detail: "A project has recorded need but no linked opportunities.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 1,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingGapProjects: 0,
        },
        nextCommand: {
          key: "source-project-funding-opportunities",
          title: "Source project funding opportunities",
          detail: "Reopen Gap Project first and source candidate programs.",
          href: "/projects/project-gap#project-funding-opportunities",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 4,
          badges: [{ label: "Needs sourcing", value: 1 }],
        },
        commandQueue: [
          {
            key: "source-project-funding-opportunities",
            title: "Source project funding opportunities",
            detail: "Reopen Gap Project first and source candidate programs.",
            href: "/projects/project-gap#project-funding-opportunities",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 4,
            badges: [{ label: "Needs sourcing", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-funding-agent");

    expect(action?.label).toBe("Review funding sourcing gaps in panel");
    expect(action?.statusLabel).toBe("1 need sourcing");
  });

  it("exposes a workspace-level execute action for the lead sourcing project", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Source project funding opportunities",
        detail: "A project has recorded need but no linked opportunities.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 1,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingGapProjects: 0,
        },
        nextCommand: {
          key: "source-project-funding-opportunities",
          title: "Source project funding opportunities",
          detail: "Reopen Gap Project first and source candidate programs.",
          href: "/projects/project-gap#project-funding-opportunities",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 4,
          badges: [{ label: "Needs sourcing", value: 1 }],
        },
        commandQueue: [
          {
            key: "source-project-funding-opportunities",
            title: "Source project funding opportunities",
            detail: "Reopen Gap Project first and source candidate programs.",
            href: "/projects/project-gap#project-funding-opportunities",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 4,
            badges: [{ label: "Needs sourcing", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-create-funding-opportunity");

    expect(action).toBeDefined();
    expect(action?.href).toBe("/grants?focusProjectId=project-gap#grants-opportunity-creator");
    expect(action?.executeAction?.kind).toBe("create_funding_opportunity");
    if (action?.executeAction?.kind === "create_funding_opportunity") {
      expect(action.executeAction.projectId).toBe("project-gap");
      expect(action.executeAction.title).toBe("Gap Project funding opportunity");
    }
  });

  it("switches the workspace funding agent into decision posture when opportunities exist but nothing is pursue", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance project funding decisions",
        detail: "A project has linked opportunities but nothing marked pursue.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 1,
          projectFundingAwardRecordProjects: 0,
          projectFundingGapProjects: 0,
        },
        nextCommand: {
          key: "advance-project-funding-decisions",
          title: "Advance project funding decisions",
          detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
          href: "/projects/project-gap#project-funding-opportunities",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetOpportunityId: "opp-gap-1",
          tone: "warning",
          priority: 5,
          badges: [{ label: "Decision gaps", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-funding-decisions",
            title: "Advance project funding decisions",
            detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
            href: "/projects/project-gap#project-funding-opportunities",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetOpportunityId: "opp-gap-1",
            tone: "warning",
            priority: 5,
            badges: [{ label: "Decision gaps", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-funding-agent");

    expect(action?.label).toBe("Review funding decision gaps in panel");
    expect(action?.statusLabel).toBe("1 need decisions");
  });

  it("exposes a workspace-level execute action for the lead funding decision gap", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance project funding decisions",
        detail: "A project has linked opportunities but nothing marked pursue.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 1,
          projectFundingAwardRecordProjects: 0,
          projectFundingGapProjects: 0,
        },
        nextCommand: {
          key: "advance-project-funding-decisions",
          title: "Advance project funding decisions",
          detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
          href: "/projects/project-gap#project-funding-opportunities",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetOpportunityId: "opp-gap-1",
          tone: "warning",
          priority: 5,
          badges: [{ label: "Decision gaps", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-funding-decisions",
            title: "Advance project funding decisions",
            detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
            href: "/projects/project-gap#project-funding-opportunities",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetOpportunityId: "opp-gap-1",
            tone: "warning",
            priority: 5,
            badges: [{ label: "Decision gaps", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-advance-funding-opportunity");

    expect(action).toBeDefined();
    expect(action?.href).toBe("/grants?focusOpportunityId=opp-gap-1#funding-opportunity-opp-gap-1");
    expect(action?.executeAction?.kind).toBe("update_funding_opportunity_decision");
    if (action?.executeAction?.kind === "update_funding_opportunity_decision") {
      expect(action.executeAction.opportunityId).toBe("opp-gap-1");
      expect(action.executeAction.decisionState).toBe("pursue");
    }
  });

  it("switches the workspace funding agent into award-record posture when an opportunity is awarded but not yet recorded", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Record awarded funding",
        detail: "A project has an awarded opportunity but no funding-award record yet.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 1,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "record-awarded-funding",
          title: "Record awarded funding",
          detail: "Reopen Gap Project first and convert ATP Cycle 8 into a committed award entry.",
          href: "/projects/project-gap#project-funding-opportunities",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetOpportunityId: "opp-gap-1",
          tone: "warning",
          priority: 6,
          badges: [{ label: "Award records needed", value: 1 }],
        },
        commandQueue: [
          {
            key: "record-awarded-funding",
            title: "Record awarded funding",
            detail: "Reopen Gap Project first and convert ATP Cycle 8 into a committed award entry.",
            href: "/projects/project-gap#project-funding-opportunities",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetOpportunityId: "opp-gap-1",
            tone: "warning",
            priority: 6,
            badges: [{ label: "Award records needed", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-funding-agent");

    expect(action?.label).toBe("Review awarded funding records in panel");
    expect(action?.statusLabel).toBe("1 award record missing");
  });

  it("exposes a workspace-level execute action for the lead reimbursement packet start", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Start reimbursement packets",
        detail: "A project has committed awards but no reimbursement packet started yet.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 1,
          projectFundingReimbursementActiveProjects: 0,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "start-project-reimbursement-packets",
          title: "Start reimbursement packets",
          detail: "Reopen Gap Project first and start the packet against uninvoiced award dollars.",
          href: "/projects/project-gap#project-submittals",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 6.2,
          badges: [{ label: "Packets needed", value: 1 }],
        },
        commandQueue: [
          {
            key: "start-project-reimbursement-packets",
            title: "Start reimbursement packets",
            detail: "Reopen Gap Project first and start the packet against uninvoiced award dollars.",
            href: "/projects/project-gap#project-submittals",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 6.2,
            badges: [{ label: "Packets needed", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-create-reimbursement-record");

    expect(action).toBeDefined();
    expect(action?.executeAction?.kind).toBe("create_project_record");
    if (action?.executeAction?.kind === "create_project_record") {
      expect(action.executeAction.projectId).toBe("project-gap");
      expect(action.executeAction.recordType).toBe("submittal");
      expect(action.executeAction.submittalType).toBe("reimbursement");
    }
  });

  it("switches the workspace funding agent into reimbursement-start posture when packets are still missing", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Start reimbursement packets",
        detail: "A project has committed awards but no reimbursement packet started yet.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 1,
          projectFundingReimbursementActiveProjects: 0,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "start-project-reimbursement-packets",
          title: "Start reimbursement packets",
          detail: "Reopen Gap Project first and start the packet against uninvoiced award dollars.",
          href: "/projects/project-gap#project-submittals",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 6.2,
          badges: [{ label: "Packets needed", value: 1 }],
        },
        commandQueue: [
          {
            key: "start-project-reimbursement-packets",
            title: "Start reimbursement packets",
            detail: "Reopen Gap Project first and start the packet against uninvoiced award dollars.",
            href: "/projects/project-gap#project-submittals",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 6.2,
            badges: [{ label: "Packets needed", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-funding-agent");

    expect(action?.label).toBe("Review reimbursement packet starts in panel");
    expect(action?.href).toBe("/grants?focusProjectId=project-gap#grants-reimbursement-composer");
    expect(action?.statusLabel).toBe("1 need packet");
  });

  it("switches the workspace funding agent into reimbursement follow-through posture once packets exist", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance reimbursement invoicing",
        detail: "A project already has reimbursement work started but invoicing still trails the award stack.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 1,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "advance-project-reimbursement-invoicing",
          title: "Advance reimbursement invoicing",
          detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
          href: "/projects/project-gap#project-invoices",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 6.3,
          badges: [{ label: "Reimbursement active", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-reimbursement-invoicing",
            title: "Advance reimbursement invoicing",
            detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
            href: "/projects/project-gap#project-invoices",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 6.3,
            badges: [{ label: "Reimbursement active", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-funding-agent");

    expect(action?.label).toBe("Review reimbursement follow-through in panel");
    expect(action?.href).toBe("/grants#grants-reimbursement-triage");
    expect(action?.statusLabel).toBe("1 reimbursement active");
  });

  it("adds a direct workspace reimbursement-lane shortcut when follow-through is active", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance reimbursement invoicing",
        detail: "A project already has reimbursement work started but invoicing still trails the award stack.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 1,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "advance-project-reimbursement-invoicing",
          title: "Advance reimbursement invoicing",
          detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
          href: "/projects/project-gap#project-invoices",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 6.3,
          badges: [{ label: "Reimbursement active", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-reimbursement-invoicing",
            title: "Advance reimbursement invoicing",
            detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
            href: "/projects/project-gap#project-invoices",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 6.3,
            badges: [{ label: "Reimbursement active", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-open-reimbursement-lane");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Open lead reimbursement invoice");
    expect(action?.href).toBe("/grants#grants-reimbursement-triage");
    expect(action?.statusLabel).toBe("1 reimbursement active");
  });

  it("adds a billing-triage shortcut when reimbursement follow-through is active", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance reimbursement invoicing",
        detail: "A project already has reimbursement work started but invoicing still trails the award stack.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 1,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "advance-project-reimbursement-invoicing",
          title: "Advance reimbursement invoicing",
          detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
          href: "/projects/project-gap#project-invoices",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 6.3,
          badges: [{ label: "Reimbursement active", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-reimbursement-invoicing",
            title: "Advance reimbursement invoicing",
            detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
            href: "/projects/project-gap#project-invoices",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 6.3,
            badges: [{ label: "Reimbursement active", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-open-billing-reimbursement-triage");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Open billing reimbursement triage");
    expect(action?.href).toBe("/invoicing?workspaceId=workspace-1&linkage=linked&projectId=project-gap");
    expect(action?.statusLabel).toBe("1 reimbursement active");
  });

  it("preserves approval and navigation for a possible workspace invoice award link", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Review possible invoice award links",
        detail: "A project has a possible invoice award link to review.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 0,
          projectFundingAwardRecordProjects: 0,
          projectFundingReimbursementStartProjects: 0,
          projectFundingReimbursementActiveProjects: 1,
          projectFundingGapProjects: 0,
        },
        nextCommand: {
          key: "relink-project-invoice-awards",
          title: "Review possible invoice award links",
          detail: "Review the possible invoice award link for Gap Project and confirm eligibility, award terms and responsible approval.",
          href: "/projects/project-gap#project-invoices",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetInvoiceId: "invoice-1",
          targetFundingAwardId: "award-1",
          tone: "warning",
          priority: 6.25,
          badges: [{ label: "Possible links", value: 1 }],
        },
        commandQueue: [
          {
            key: "relink-project-invoice-awards",
            title: "Review possible invoice award links",
            detail: "Review the possible invoice award link for Gap Project and confirm eligibility, award terms and responsible approval.",
            href: "/projects/project-gap#project-invoices",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetInvoiceId: "invoice-1",
            targetFundingAwardId: "award-1",
            tone: "warning",
            priority: 6.25,
            badges: [{ label: "Possible links", value: 1 }],
          },
        ],
      })
    );
    const action = links.find((link) => link.id === "workspace-link-invoice-award");
    const fundingAgent = links.find((link) => link.id === "workspace-funding-agent");

    expect(action).toBeDefined();
    expect(action?.label).toBe("Review proposed invoice award link");
    expect(action?.approval).toBe("approval_required");
    expect(action?.reason).toContain("This suggestion does not authorize a link.");
    expect(action?.reason).toContain("Review eligibility, award terms and responsible approval");
    expect(action?.href).toBe("/invoicing?workspaceId=workspace-1&linkage=unlinked&projectId=project-gap&focusInvoiceId=invoice-1");
    expect(action?.executeAction?.kind).toBe("link_billing_invoice_funding_award");
    if (action?.executeAction?.kind === "link_billing_invoice_funding_award") {
      expect(action.executeAction.workspaceId).toBe("workspace-1");
      expect(action.executeAction.invoiceId).toBe("invoice-1");
      expect(action.executeAction.fundingAwardId).toBe("award-1");
    }

    expect(fundingAgent?.label).toBe("Review invoice award relinks in panel");
    expect(fundingAgent?.href).toBe("/grants?focusInvoiceId=invoice-1#grants-reimbursement-triage");
    expect(fundingAgent?.statusLabel).toBe("1 possible link");
    expect(fundingAgent?.reason).toContain("possible invoice award links to review");
    expect(fundingAgent?.prompt).not.toMatch(/safely relinked|right now/i);
  });

  it("specializes the next-command link for a funding decision when modeling posture is decision-ready", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance project funding decisions",
        detail: "ATP Cycle 8 is the first grant decision to advance for Modeled Project. Modeling posture: Appears decision-ready.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 1,
          projectFundingAwardRecordProjects: 0,
          projectFundingGapProjects: 0,
        },
        grantModelingSummary: {
          breakdown: { decisionReady: 1, refreshRecommended: 0, unassessed: 0, thin: 0, noVisibleSupport: 1 },
          breakdownSummary: "2 opportunity-linked projects: 1 appears decision-ready, 0 refresh recommended, 0 appears thin, 1 without visible support.",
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
          badges: [{ label: "Decision gaps", value: 1 }, { label: "Modeling", value: "Appears decision-ready" }],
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
            badges: [{ label: "Decision gaps", value: 1 }, { label: "Modeling", value: "Appears decision-ready" }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open decision-ready grants");
    expect(action?.statusLabel).toBe("1 decision-ready");
    expect(action?.reason).toContain("is rising because modeling posture appears decision-ready");
    expect(action?.reason).toContain("Advance to pursue now");
    expect(action?.auditNote).toContain("modeling evidence and recommended next move");
  });

  it("specializes the next-command link for a funding decision when modeling context exists but none are decision-ready", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance project funding decisions",
        detail: "A funding decision lane is visible. Modeling posture: Appears thin.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingSourcingProjects: 0,
          projectFundingDecisionProjects: 1,
          projectFundingAwardRecordProjects: 0,
          projectFundingGapProjects: 0,
        },
        grantModelingSummary: {
          breakdown: { decisionReady: 0, refreshRecommended: 0, unassessed: 0, thin: 1, noVisibleSupport: 0 },
          breakdownSummary: "1 opportunity-linked project: 0 appears decision-ready, 0 refresh recommended, 1 appears thin, 0 without visible support.",
          operatorDetail: "Within grant decision work, projects with thin modeling support are still visible in the queue.",
          leadDecisionDetail: "SB1 Local Partnership for Thin Project is still visible in the decision queue while modeling posture reads appears thin.",
        },
        nextCommand: {
          key: "advance-project-funding-decisions",
          title: "Advance project funding decisions",
          detail: "SB1 Local Partnership is the first grant decision to advance for Thin Project. Modeling posture for Thin Project: Appears thin.",
          href: "/projects/project-thin#project-funding-opportunities",
          targetProjectId: "project-thin",
          targetProjectName: "Thin Project",
          targetOpportunityId: "opp-thin-1",
          tone: "warning",
          priority: 5,
          badges: [{ label: "Decision gaps", value: 1 }, { label: "Modeling", value: "Appears thin" }],
        },
        commandQueue: [
          {
            key: "advance-project-funding-decisions",
            title: "Advance project funding decisions",
            detail: "SB1 Local Partnership is the first grant decision to advance for Thin Project. Modeling posture for Thin Project: Appears thin.",
            href: "/projects/project-thin#project-funding-opportunities",
            targetProjectId: "project-thin",
            targetProjectName: "Thin Project",
            targetOpportunityId: "opp-thin-1",
            tone: "warning",
            priority: 5,
            badges: [{ label: "Decision gaps", value: 1 }, { label: "Modeling", value: "Appears thin" }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open lead grant decision");
    expect(action?.statusLabel).toBe("Modeling context available");
    expect(action?.reason).toContain("still visible in the decision queue while modeling posture reads appears thin");
    expect(action?.auditNote).toContain("modeling evidence and recommended next move");
  });

  it("names the lead closing opportunity in the next-command link when funding windows are closing", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance near-term funding windows",
        detail: "1 open funding opportunity closes within 14 days. ATP Cycle 8 is the first deadline to reopen.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          closingSoonFundingOpportunities: 1,
          openFundingOpportunities: 1,
        },
        nextCommand: {
          key: "funding-windows-closing",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Advance near-term funding windows",
          detail: "1 open funding opportunity closes within 14 days. ATP Cycle 8 is the first deadline to reopen.",
          href: "/grants?focusOpportunityId=opp-closing-1#funding-opportunity-opp-closing-1",
          targetOpportunityId: "opp-closing-1",
          targetOpportunityTitle: "ATP Cycle 8",
          tone: "warning",
          priority: 2,
          badges: [{ label: "Closing soon", value: 1 }],
        },
        commandQueue: [
          {
            key: "funding-windows-closing",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Advance near-term funding windows",
            detail: "1 open funding opportunity closes within 14 days. ATP Cycle 8 is the first deadline to reopen.",
            href: "/grants?focusOpportunityId=opp-closing-1#funding-opportunity-opp-closing-1",
            targetOpportunityId: "opp-closing-1",
            targetOpportunityTitle: "ATP Cycle 8",
            tone: "warning",
            priority: 2,
            badges: [{ label: "Closing soon", value: 1 }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open lead closing funding window");
    expect(action?.reason).toContain("ATP Cycle 8 is the lead closing window to reopen first.");
    expect(action?.auditNote).toContain("Lead closing window: ATP Cycle 8.");
  });

  it("falls back to generic closing-window narration when no lead opportunity title is available", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance near-term funding windows",
        detail: "1 open funding opportunity closes within 14 days.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          closingSoonFundingOpportunities: 1,
          openFundingOpportunities: 1,
        },
        nextCommand: {
          key: "funding-windows-closing",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Advance near-term funding windows",
          detail: "1 open funding opportunity closes within 14 days.",
          href: "/grants",
          tone: "warning",
          priority: 2,
          badges: [{ label: "Closing soon", value: 1 }],
        },
        commandQueue: [
          {
            key: "funding-windows-closing",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Advance near-term funding windows",
            detail: "1 open funding opportunity closes within 14 days.",
            href: "/grants",
            tone: "warning",
            priority: 2,
            badges: [{ label: "Closing soon", value: 1 }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.reason).not.toContain("is the lead closing window to reopen first");
    expect(action?.auditNote).not.toContain("Lead closing window:");
  });

  it("names the lead awarded opportunity in the next-command link when an award record is missing", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Record awarded funding",
        detail: "Reopen Gap Project first and convert ATP Cycle 8 into a committed award entry.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingAwardRecordProjects: 1,
        },
        nextCommand: {
          key: "record-awarded-funding",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Record awarded funding",
          detail: "Reopen Gap Project first and convert ATP Cycle 8 into a committed award entry.",
          href: "/grants?focusOpportunityId=opp-award-1#grants-award-conversion-composer",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetOpportunityId: "opp-award-1",
          targetOpportunityTitle: "ATP Cycle 8",
          tone: "warning",
          priority: 6,
          badges: [{ label: "Award records needed", value: 1 }],
        },
        commandQueue: [
          {
            key: "record-awarded-funding",
            moduleKey: "grants",
            moduleLabel: "Grants",
            title: "Record awarded funding",
            detail: "Reopen Gap Project first and convert ATP Cycle 8 into a committed award entry.",
            href: "/grants?focusOpportunityId=opp-award-1#grants-award-conversion-composer",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetOpportunityId: "opp-award-1",
            targetOpportunityTitle: "ATP Cycle 8",
            tone: "warning",
            priority: 6,
            badges: [{ label: "Award records needed", value: 1 }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open lead awarded opportunity");
    expect(action?.reason).toContain("ATP Cycle 8 is the lead awarded opportunity to convert first.");
    expect(action?.auditNote).toContain("Lead awarded opportunity: ATP Cycle 8.");
  });

  it("names the lead funding-decision opportunity in the next-command link when modeling is absent", () => {
    const links = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance project funding decisions",
        detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
        counts: {
          projectFundingNeedAnchorProjects: 0,
          projectFundingDecisionProjects: 1,
        },
        nextCommand: {
          key: "advance-project-funding-decisions",
          title: "Advance project funding decisions",
          detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
          href: "/projects/project-gap#project-funding-opportunities",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetOpportunityId: "opp-decision-1",
          targetOpportunityTitle: "ATP Cycle 8",
          tone: "warning",
          priority: 5,
          badges: [{ label: "Decision gaps", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-funding-decisions",
            title: "Advance project funding decisions",
            detail: "ATP Cycle 8 is the first grant decision to advance for Gap Project.",
            href: "/projects/project-gap#project-funding-opportunities",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetOpportunityId: "opp-decision-1",
            targetOpportunityTitle: "ATP Cycle 8",
            tone: "warning",
            priority: 5,
            badges: [{ label: "Decision gaps", value: 1 }],
          },
        ],
      })
    );

    const action = links.find((link) => link.id === "workspace-next-command");

    expect(action?.label).toBe("Open lead grant decision");
    expect(action?.reason).toContain("ATP Cycle 8 is the lead opportunity decision to advance first.");
    expect(action?.auditNote).toContain("Lead opportunity decision: ATP Cycle 8.");
  });

  it("never generates an operation link into the deprecated /billing redirect", () => {
    // /billing survives only as a redirect stub for old saved deep links; the
    // assistant must generate /invoicing links directly. Drive the real builder
    // with the two scenarios that render invoice-register links (the exact
    // invoice-to-award relink and the reimbursement-triage jump) so the
    // assertion covers the operations that actually build those hrefs.
    const relinkLinks = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Review possible invoice award links",
        detail: "A project has a possible invoice award link to review.",
        counts: {
          projectFundingReimbursementActiveProjects: 1,
        },
        nextCommand: {
          key: "relink-project-invoice-awards",
          title: "Review possible invoice award links",
          detail: "Review the possible invoice award link for Gap Project and confirm eligibility, award terms and responsible approval.",
          href: "/projects/project-gap#project-invoices",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          targetInvoiceId: "invoice-1",
          targetFundingAwardId: "award-1",
          tone: "warning",
          priority: 6.25,
          badges: [{ label: "Possible links", value: 1 }],
        },
        commandQueue: [
          {
            key: "relink-project-invoice-awards",
            title: "Review possible invoice award links",
            detail: "Review the possible invoice award link for Gap Project and confirm eligibility, award terms and responsible approval.",
            href: "/projects/project-gap#project-invoices",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            targetInvoiceId: "invoice-1",
            targetFundingAwardId: "award-1",
            tone: "warning",
            priority: 6.25,
            badges: [{ label: "Possible links", value: 1 }],
          },
        ],
      })
    );
    const triageLinks = buildAssistantOperations(
      buildWorkspaceContext({
        headline: "Advance reimbursement invoicing",
        detail: "A project already has reimbursement work started but invoicing still trails the award stack.",
        counts: {
          projectFundingReimbursementActiveProjects: 1,
          projectFundingGapProjects: 1,
        },
        nextCommand: {
          key: "advance-project-reimbursement-invoicing",
          title: "Advance reimbursement invoicing",
          detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
          href: "/projects/project-gap#project-invoices",
          targetProjectId: "project-gap",
          targetProjectName: "Gap Project",
          tone: "warning",
          priority: 6.3,
          badges: [{ label: "Reimbursement active", value: 1 }],
        },
        commandQueue: [
          {
            key: "advance-project-reimbursement-invoicing",
            title: "Advance reimbursement invoicing",
            detail: "Reopen Gap Project first and move the existing reimbursement packet through invoicing.",
            href: "/projects/project-gap#project-invoices",
            targetProjectId: "project-gap",
            targetProjectName: "Gap Project",
            tone: "warning",
            priority: 6.3,
            badges: [{ label: "Reimbursement active", value: 1 }],
          },
        ],
      })
    );
    const allLinks = [...relinkLinks, ...triageLinks];

    // Guard against vacuity: both invoice-register operations must actually render.
    expect(allLinks.some((link) => link.id === "workspace-link-invoice-award")).toBe(true);
    expect(allLinks.some((link) => link.id === "workspace-open-billing-reimbursement-triage")).toBe(true);

    for (const link of allLinks) {
      expect(link.href.startsWith("/billing")).toBe(false);
    }
  });
});
