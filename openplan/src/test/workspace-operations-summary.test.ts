import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";
import { buildAssistantOperations } from "@/lib/assistant/operations";
import { buildAssistantChatContextLines } from "@/lib/assistant/chat-context";
import type { WorkspaceAssistantContext } from "@/lib/assistant/context";
import { describe, expect, it, vi } from "vitest";
import { opportunityDecisionTiming } from "@/lib/grants/page-helpers";
import { buildWorkspaceOperationsSummary, buildWorkspaceOperationsSummaryFromSourceRows } from "@/lib/operations/workspace-summary";

const ordinaryAward = { latest_handoff_revision_id: null, current_handoff_revision_id: null, currency_code: null };
const ordinaryRequest = { award_handoff_revision_id: null, handoff_applicable_revision_id: null, currency_code: null };

describe("workspace operations summary", () => {
  function awardFollowThrough(basis: string, withOpenAward = false, withUnlinkedRequest = false, fundingNeed = 0) {
    const award = {
      id: "closed", project_id: "p", title: "Award", funding_opportunity_id: null, awarded_amount: 1000,
      spending_status: "fully_spent", closure_basis: basis, closed_at: "2026-12-01T12:00:00Z",
      closure_released_amount: basis === "reconciled_with_balance" ? 400 : null, updated_at: null,
    };
    const invoice = {
      id: "paid", project_id: "p", funding_award_id: award.id,
      status: "paid", amount: basis === "reconciled_with_balance" ? 600 : basis === "recorded_on_import" ? 400 : 1000,
      retention_percent: 0, retention_amount: 0, due_date: null,
    };
    return buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      plans: [], programs: [], reports: [], fundingOpportunities: [],
      projectFundingProfiles: [{ project_id: "p", funding_need_amount: fundingNeed, local_match_need_amount: 0 }],
      fundingAwards: withOpenAward ? [award, {
        ...award, id: "open", spending_status: "active", closure_basis: null,
        closure_released_amount: null, closed_at: null, awarded_amount: 250,
      }] : [award],
      fundingInvoices: withUnlinkedRequest ? [invoice, {
        ...invoice, id: "unlinked", status: "draft", funding_award_id: null,
      }] : [invoice],
    });
  }

  it.each(["earned_coverage", "reconciled_with_balance", "recorded_on_import"])(
    "keeps historical payments and unlinked requests off the billing queue for %s", (basis) => {
      const summary = awardFollowThrough(basis, false, true);
      expect(summary.counts.projectFundingReimbursementActiveProjects).toBe(0);
      expect(summary.counts.projectFundingReimbursementStartProjects).toBe(0);
      expect(summary.commandQueue.map((item) => item.key)).not.toContain("advance-project-reimbursement-invoicing");
      expect(summary.commandQueue.map((item) => item.key)).not.toContain("relink-project-invoice-awards");
    }
  );

  it.each([false, true])("discloses an unverified closure without offering billing, mixed awards = %s", (mixed) => {
    const summary = awardFollowThrough("recorded_on_import", mixed);
    expect(summary.nextCommand).toBeNull();
    expect(summary.counts.projectFundingReimbursementStartProjects).toBe(0);
    expect(summary.counts.projectFundingReimbursementActiveProjects).toBe(0);
    expect(summary.headline).toBe("Reimbursement follow-up needs review");
    expect(summary.posture).toBe("attention");
    expect(summary.detail).toMatch(/verify.*closeout/i);
    expect(summary.detail).not.toMatch(/no immediate|queue is clear/i);
  });

  it("keeps the closure limitation beside another valid command", () => {
    const summary = awardFollowThrough("recorded_on_import", true, false, 1000);
    expect(summary.nextCommand?.key).toBe("source-project-funding-opportunities");
    expect(summary.detail).toContain(summary.nextCommand?.detail);
    expect(summary.detail).toMatch(/verify.*closeout/i);
  });

  it("permits a clear queue after a verified release with no other work", () => {
    const summary = awardFollowThrough("reconciled_with_balance");
    expect(summary.posture).toBe("stable");
    expect(summary.headline).toBe("Workspace command queue is clear");
    expect(summary.detail).not.toMatch(/verify.*closeout/i);
  });

  it.each(["imported", "other command", "reconciled"])(
    "carries the actual award review through the workspace assistant for %s", (caseName) => {
      const verified = caseName === "reconciled";
      const otherCommand = caseName === "other command";
      const summary = awardFollowThrough(verified ? "reconciled_with_balance" : "recorded_on_import", !verified, false, otherCommand ? 1000 : 0);
      const context: WorkspaceAssistantContext = {
        kind: "workspace", workspace: { id: "workspace-1", name: "Planning", role: "owner" },
        recentProject: null, recentRuns: [], currentRun: null, baselineRun: null,
        transit: { readable: true, feeds: [], staleRefetchableFeed: null },
        operationsSummary: summary,
      };
      const preview = buildAssistantPreview(context);
      const chat = buildAssistantChatContextLines(context).join(" ");
      const answers = ["workspace-overview", "workspace-funding"].map((id) => buildAssistantResponse(context, id));
      if (verified) {
        expect(preview.summary).toBe("Nothing needs attention right now.");
        expect(chat).not.toMatch(/verify.*closeout/i);
        expect(answers[1].summary).toBe("No project shows a funding gap.");
        return;
      }
      expect(preview.facts.join(" ")).toMatch(/verify.*closeout/i);
      expect(chat).toMatch(/verify.*closeout/i);
      for (const answer of answers) {
        expect(answer.findings.join(" ")).toMatch(/verify.*closeout/i);
      }
      expect(JSON.stringify({ preview, chat, answers })).not.toMatch(/queue is (currently )?clear|nothing needs attention|No project shows a funding gap/i);
      if (otherCommand) {
        expect(preview.operatorCue?.title).toBe(summary.nextCommand?.title);
        expect(preview.operatorCue?.detail).toBe(summary.nextCommand?.detail);
        expect(chat).toContain(summary.nextCommand?.title);
        expect(answers[0].summary).toContain(summary.nextCommand?.title);
      }
    }
  );

  it("keeps the open award in the start queue without recycling the closed award's payments", () => {
    const summary = awardFollowThrough("reconciled_with_balance", true);
    expect(summary.counts.projectFundingReimbursementStartProjects).toBe(1);
    expect(summary.counts.projectFundingReimbursementActiveProjects).toBe(0);
    expect(summary.commandQueue.find((item) => item.key === "start-project-reimbursement-packets")?.detail).toContain("$250");
  });

  it("treats report write-back timestamps as source freshness for RTP packets", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-rtp",
          title: "RTP board packet",
          status: "generated",
          latest_artifact_kind: "html",
          generated_at: "2026-04-12T10:00:00.000Z",
          updated_at: "2026-04-14T10:00:00.000Z",
          metadata_json: {
            sourceContext: {
              rtpCycleUpdatedAt: "2026-04-11T10:00:00.000Z",
            },
          },
        },
      ],
      fundingOpportunities: [],
      now: new Date("2026-04-14T12:00:00.000Z"),
    });

    expect(summary.counts.reportRefreshRecommended).toBe(1);
    expect(summary.nextCommand?.key).toBe("refresh-report-packets");
    expect(summary.nextCommand?.href).toBe("/reports/report-rtp#drift-since-generation");
  });

  it("prioritizes missing funding-need anchors before measurable funding gaps", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-anchor",
          name: "Anchor Needed Project",
          status: "active",
          delivery_phase: "scoping",
          updated_at: "2026-04-11T18:00:00.000Z",
        },
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-anchor-1",
          title: "Anchor opportunity",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "pursue",
          expected_award_amount: 250000,
          closes_at: "2026-05-10T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-anchor",
          updated_at: "2026-04-11T18:00:00.000Z",
        },
        {
          id: "opp-gap-1",
          title: "Gap opportunity",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: "2026-05-12T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingNeedAnchorProjects).toBe(1);
    expect(summary.counts.projectFundingDecisionProjects).toBe(0);
    expect(summary.counts.projectFundingAwardRecordProjects).toBe(0);
    expect(summary.counts.projectFundingGapProjects).toBe(1);
    expect(summary.nextCommand?.key).toBe("anchor-project-funding-needs");
    expect(summary.nextCommand?.moduleKey).toBe("grants");
    expect(summary.nextCommand?.moduleLabel).toBe("Grants");
    expect(summary.nextCommand?.targetProjectId).toBe("project-anchor");
  });

  it("surfaces measurable funding gaps when anchors already exist", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingNeedAnchorProjects).toBe(0);
    expect(summary.counts.projectFundingSourcingProjects).toBe(1);
    expect(summary.counts.projectFundingDecisionProjects).toBe(0);
    expect(summary.counts.projectFundingAwardRecordProjects).toBe(0);
    expect(summary.counts.projectFundingGapProjects).toBe(0);
    expect(summary.nextCommand?.key).toBe("source-project-funding-opportunities");
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
  });

  it("surfaces pursue-decision pressure before true funding gaps when opportunities exist but none are pursued", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-gap-1",
          title: "ATP Cycle 8",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "monitor",
          expected_award_amount: 100000,
          closes_at: "2026-05-12T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingNeedAnchorProjects).toBe(0);
    expect(summary.counts.projectFundingSourcingProjects).toBe(0);
    expect(summary.counts.projectFundingDecisionProjects).toBe(1);
    expect(summary.counts.projectFundingAwardRecordProjects).toBe(0);
    expect(summary.counts.projectFundingGapProjects).toBe(1);
    expect(summary.nextCommand?.key).toBe("advance-project-funding-decisions");
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
  });

  it("does not say nothing is marked pursue when the pursued call already has a recorded award", () => {
    const call = (id: string, decisionState: string) => ({
      id,
      title: id,
      opportunity_status: "open",
      has_source_backed_issuance: false,
      decision_state: decisionState,
      expected_award_amount: 500000,
      closes_at: "2026-05-12T00:00:00.000Z",
      decision_due_at: null,
      program_id: null,
      project_id: "project-gap",
      updated_at: "2026-04-11T17:00:00.000Z",
    });
    const build = (pursuedDecision: string) =>
      buildWorkspaceOperationsSummaryFromSourceRows({
        projects: [{ id: "project-gap", name: "Gap Project", status: "active", delivery_phase: "delivery", updated_at: "2026-04-11T17:00:00.000Z" }],
        plans: [],
        programs: [],
        reports: [],
        fundingOpportunities: [call("call-a", pursuedDecision), call("call-b", "monitor")],
        fundingAwards: [
          {
            id: "award-a",
            project_id: "project-gap",
            funding_opportunity_id: "call-a",
            title: "Award for call A",
            awarded_amount: 500000,
            updated_at: "2026-04-11T17:10:00.000Z",
          },
        ],
        projectFundingProfiles: [{ project_id: "project-gap", funding_need_amount: 2000000, local_match_need_amount: 0 }],
        now: new Date("2026-04-11T12:00:00.000Z"),
      });

    const pursued = build("pursue");
    expect(pursued.counts.projectFundingDecisionProjects).toBe(0);
    expect(pursued.fullCommandQueue.map((item) => item.key)).not.toContain("advance-project-funding-decisions");

    // The same project with both calls still monitored does need a decision.
    const undecided = build("monitor");
    expect(undecided.counts.projectFundingDecisionProjects).toBe(1);
    expect(undecided.fullCommandQueue.map((item) => item.key)).toContain("advance-project-funding-decisions");
  });

  it("prefers decision-ready modeling support when funding decisions share the same timing posture", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-modeled",
          name: "Modeled Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
        {
          id: "project-unmodeled",
          name: "Unmodeled Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T16:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-modeled",
          packet_freshness: { label: "Packet current", tone: "success", detail: "Checked against the project and the writeback receipt." },
          project_id: "project-modeled",
          title: "Mobility Grant Packet",
          status: "generated",
          latest_artifact_kind: "html",
          generated_at: "2026-04-11T17:00:00.000Z",
          updated_at: "2026-04-11T17:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    {
                      status: "ready",
                      indicatorDeltaCount: 3,
                      updatedAt: "2026-04-11T16:45:00.000Z",
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      fundingOpportunities: [
        {
          id: "opp-modeled-1",
          title: "ATP Cycle 8",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "monitor",
          expected_award_amount: 100000,
          closes_at: "2026-05-12T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-modeled",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
        {
          id: "opp-unmodeled-1",
          title: "SB1 Local Partnership",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "monitor",
          expected_award_amount: 100000,
          closes_at: "2026-05-12T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-unmodeled",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      projectFundingProfiles: [
        {
          project_id: "project-modeled",
          funding_need_amount: 300000,
          local_match_need_amount: 30000,
        },
        {
          project_id: "project-unmodeled",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    const decisionCommand = summary.fullCommandQueue.find(
      (item) => item.key === "advance-project-funding-decisions"
    );

    expect(decisionCommand?.targetProjectId).toBe("project-modeled");
    expect(decisionCommand?.targetOpportunityId).toBe("opp-modeled-1");
    expect(decisionCommand?.targetOpportunityTitle).toBe("ATP Cycle 8");
    expect(decisionCommand?.detail).toContain("Modeling support for Modeled Project: Appears decision-ready.");
    expect(decisionCommand?.detail).toContain("Recommended next move: Advance to pursue now.");
    expect(decisionCommand?.detail).toContain(
      "Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review."
    );
    expect(decisionCommand?.badges).toContainEqual({
      label: "Modeling",
      value: "Appears decision-ready",
    });
    expect(decisionCommand?.badges).toContainEqual({
      label: "Next move",
      value: "Advance to pursue now",
    });
  });

  it.each([
    ["awarded", "pursue"],
    // The decision alone, with the call's own status never changed.
    ["upcoming", "awarded"],
  ])("surfaces awarded opportunities without award records before final gap closure (status %s, decision %s)", (opportunityStatus, decisionState) => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-gap-1",
          title: "ATP Cycle 8",
          opportunity_status: opportunityStatus,
          decision_state: decisionState,
          expected_award_amount: 250000,
          closes_at: null,
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      fundingAwards: [],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingDecisionProjects).toBe(0);
    expect(summary.counts.projectFundingAwardRecordProjects).toBe(1);
    expect(summary.counts.projectFundingGapProjects).toBe(1);
    expect(summary.nextCommand?.key).toBe("record-awarded-funding");
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
    expect(summary.nextCommand?.targetOpportunityId).toBe("opp-gap-1");
    expect(summary.nextCommand?.targetOpportunityTitle).toBe("ATP Cycle 8");
    expect(summary.nextCommand?.detail).toContain("which is marked awarded");
  });

  it("surfaces reimbursement packet creation before generic funding-gap cleanup", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-gap-1",
          title: "Gap opportunity",
          opportunity_status: "awarded",
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: null,
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      fundingAwards: [
        {
          id: "award-1",
          project_id: "project-gap",
          funding_opportunity_id: "opp-gap-1",
          title: "Gap award",
          awarded_amount: 100000,
          updated_at: "2026-04-11T17:10:00.000Z",
        },
      ],
      fundingInvoices: [],
      projectSubmittals: [],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingReimbursementStartProjects).toBe(1);
    expect(summary.counts.projectFundingReimbursementActiveProjects).toBe(0);
    expect(summary.nextCommand?.key).toBe("start-project-reimbursement-packets");
    expect(summary.nextCommand?.detail).toContain("1 project has awards with nothing claimed yet.");
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
    expect(summary.nextCommand?.href).toBe("/projects/project-gap#project-submittals");
  });

  it.each([
    { state: "awaiting payment", amount: 45000, draft: 0, outstanding: "$45,000.00", uninvoiced: "$95,000.00" },
    { state: "including a larger draft", amount: 45000.05, draft: 50000.09, outstanding: "$45,000.05", uninvoiced: "$94,999.95" },
    { state: "draft only", amount: 0, draft: 40000, outstanding: "$0.00", uninvoiced: "$140,000.00" },
  ])("separates outstanding requests, drafts and the uninvoiced balance when $state", ({ amount, draft, outstanding, uninvoiced }) => {
    const invoice = { project_id: "p", funding_award_id: "award", retention_percent: 0, retention_amount: 0, due_date: null };
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [{ id: "p", name: "Walking routes", status: "active", delivery_phase: "delivery", updated_at: null }],
      plans: [], programs: [], reports: [], fundingOpportunities: [],
      fundingAwards: [{ id: "award", project_id: "p", title: "Walking award", funding_opportunity_id: null,
        awarded_amount: 200000, spending_status: "active", updated_at: null }],
      fundingInvoices: [
        { ...invoice, id: "paid", amount: 60000, status: "paid" },
        { ...invoice, id: "rejected", amount: 45000, status: "rejected" },
        ...(amount ? [{ ...invoice, id: "replacement", amount, status: "submitted" }] : []),
        ...(draft ? [{ ...invoice, id: "draft", amount: draft, status: "draft" }] : []),
      ],
    });
    const action = summary.commandQueue.find((item) => item.key === "advance-project-reimbursement-invoicing");
    expect(action?.detail).toBe(
      `1 project needs reimbursement review. Check Walking routes first. Outstanding requests total ${outstanding}. The uninvoiced balance is ${uninvoiced}.` +
      (draft ? ` Drafts total ${draft === 40000 ? "$40,000.00" : "$50,000.09"} and have not been claimed.` : "")
    );
    expect(action?.badges).toEqual([
      { label: "Reimbursement active", value: 1 },
      { label: "Outstanding", value: outstanding },
      { label: "Uninvoiced", value: uninvoiced },
    ]);
    expect(action?.targetInvoiceId).toBe(amount && draft ? null : amount ? "replacement" : "draft");
    expect(action?.href).toBe("/projects/p#project-invoices");
  });

  it("identifies the project behind the figures when several projects need reimbursement review", () => {
    const projects = ["Creek", "Lake"].map((name) => ({
      id: name, name, status: "active", delivery_phase: "delivery", updated_at: null,
    }));
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects, plans: [], programs: [], reports: [], fundingOpportunities: [],
      fundingAwards: projects.map(({ id }) => ({
        id: "award-" + id, project_id: id, title: id + " award", funding_opportunity_id: null,
        awarded_amount: id === "Lake" ? 90000 : 30000, spending_status: "active", updated_at: null,
      })),
      fundingInvoices: projects.map(({ id }) => ({
        id: "request-" + id, project_id: id, funding_award_id: "award-" + id, status: "submitted",
        amount: id === "Lake" ? 9000 : 6000, retention_percent: 0, retention_amount: 0, due_date: null,
      })),
    });
    const action = summary.fullCommandQueue.find((item) => item.key === "advance-project-reimbursement-invoicing");
    expect(action).toMatchObject({ targetProjectId: "Lake", targetInvoiceId: "request-Lake" });
    expect(action?.detail).toBe(
      "2 projects need reimbursement review. Check Lake first. For that project, outstanding requests total $9,000.00. The uninvoiced balance is $81,000.00."
    );
    expect(action?.badges).toEqual([
      { label: "Reimbursement active", value: 2 },
      { label: "Outstanding", value: "$9,000.00" },
      { label: "Uninvoiced", value: "$81,000.00" },
    ]);
  });

  it("surfaces reimbursement invoice follow-through after a packet already exists", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-gap-1",
          title: "Gap opportunity",
          opportunity_status: "awarded",
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: null,
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      fundingAwards: [
        {
          id: "award-1",
          project_id: "project-gap",
          funding_opportunity_id: "opp-gap-1",
          title: "Gap award",
          awarded_amount: 100000,
          updated_at: "2026-04-11T17:10:00.000Z",
        },
      ],
      fundingInvoices: [],
      projectSubmittals: [
        {
          id: "submittal-1",
          project_id: "project-gap",
          submittal_type: "reimbursement",
          status: "draft",
          updated_at: "2026-04-11T17:20:00.000Z",
        },
      ],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingReimbursementStartProjects).toBe(0);
    expect(summary.counts.projectFundingReimbursementActiveProjects).toBe(1);
    expect(summary.nextCommand?.key).toBe("advance-project-reimbursement-invoicing");
    expect(summary.nextCommand?.detail).toContain("Outstanding requests total $0.00. The uninvoiced balance is $100,000.00.");
    expect(summary.nextCommand?.targetInvoiceId).toBeNull();
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
    expect(summary.nextCommand?.href).toBe("/projects/project-gap#project-invoices");
  });

  it("surfaces exact invoice-to-award relinks before generic reimbursement follow-through", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-gap-1",
          title: "Gap opportunity",
          opportunity_status: "awarded",
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: null,
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      fundingAwards: [
        {
          id: "award-1",
          project_id: "project-gap",
          funding_opportunity_id: "opp-gap-1",
          title: "Gap award",
          awarded_amount: 100000,
          spending_status: "active",
          ...ordinaryAward,
          updated_at: "2026-04-11T17:10:00.000Z",
        },
      ],
      fundingInvoices: [
        {
          id: "invoice-1",
          project_id: "project-gap",
          funding_award_id: null,
          amount: 25000,
          ...ordinaryRequest,
          retention_percent: null,
          retention_amount: null,
          status: "submitted",
          due_date: "2026-04-01T00:00:00.000Z",
        },
      ],
      projectSubmittals: [
        {
          id: "submittal-1",
          project_id: "project-gap",
          submittal_type: "reimbursement",
          status: "in_review",
          updated_at: "2026-04-11T17:20:00.000Z",
        },
      ],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.nextCommand?.key).toBe("relink-project-invoice-awards");
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
    expect(summary.nextCommand?.targetInvoiceId).toBe("invoice-1");
    expect(summary.nextCommand?.targetFundingAwardId).toBe("award-1");
    expect(summary.nextCommand?.href).toBe("/projects/project-gap#project-invoices");
  });

  it("names the next decision when one opportunity is overdue", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [], plans: [], programs: [], reports: [],
      fundingOpportunities: [{
        id: "overdue", title: "Safe streets", opportunity_status: "open", has_source_backed_issuance: false,
        decision_state: "monitor", expected_award_amount: null, closes_at: null, decision_due_at: "2026-04-10T12:00:00Z",
        program_id: null, project_id: null, updated_at: "2026-04-08T12:00:00Z",
      }],
      now: new Date("2026-04-16T12:00:00Z"),
    });
    expect(summary.fullCommandQueue.find((item) => item.key === "resolve-overdue-funding-decisions")?.detail)
      .toBe("1 decision is overdue. Start with Safe streets: decide whether to pursue or skip it.");
  });

  it("surfaces overdue monitored funding decisions as a focused grants queue command", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-overdue",
          name: "Overdue Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-overdue-older",
          title: "ATP Cycle 8",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "monitor",
          expected_award_amount: 100000,
          closes_at: "2026-05-20T00:00:00.000Z",
          decision_due_at: "2026-04-01T00:00:00.000Z",
          program_id: null,
          project_id: "project-overdue",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
        {
          id: "opp-overdue-newer",
          title: "SB1 Local Partnership",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "monitor",
          expected_award_amount: 100000,
          closes_at: "2026-05-25T00:00:00.000Z",
          decision_due_at: "2026-04-10T00:00:00.000Z",
          program_id: null,
          project_id: "project-overdue",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      now: new Date("2026-04-16T12:00:00.000Z"),
    });

    expect(summary.counts.overdueDecisionFundingOpportunities).toBe(2);

    const overdueCommand = summary.fullCommandQueue.find(
      (item) => item.key === "resolve-overdue-funding-decisions"
    );
    expect(overdueCommand).toBeDefined();
    expect(overdueCommand?.moduleKey).toBe("grants");
    expect(overdueCommand?.targetOpportunityId).toBe("opp-overdue-older");
    expect(overdueCommand?.targetOpportunityTitle).toBe("ATP Cycle 8");
    expect(overdueCommand?.href).toBe(
      "/grants?focusOpportunityId=opp-overdue-older#funding-opportunity-opp-overdue-older"
    );
    // One plain sentence and the grant to open. It read "is past their" for one, and "Reopen" a project that was never closed.
    expect(overdueCommand?.detail).toBe("2 decisions are overdue. Start with ATP Cycle 8: decide whether to pursue or skip it.");
  });

  it("carries the lead closing opportunity title on the funding-windows-closing queue item", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-closing",
          name: "Closing Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-closing-later",
          title: "SB1 Local Partnership",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: "2026-04-25T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-closing",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
        {
          id: "opp-closing-first",
          title: "ATP Cycle 8",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: "2026-04-20T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-closing",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      now: new Date("2026-04-16T12:00:00.000Z"),
    });

    const closingCommand = summary.fullCommandQueue.find((item) => item.key === "funding-windows-closing");
    expect(closingCommand).toBeDefined();
    expect(closingCommand?.targetOpportunityId).toBe("opp-closing-first");
    expect(closingCommand?.targetOpportunityTitle).toBe("ATP Cycle 8");
    // One place to start, and nothing to "reopen": these were never closed.
    expect(closingCommand?.detail).toBe("2 windows close within 14 days. Start with ATP Cycle 8.");
  });

  it("surfaces measurable funding gaps after sourcing exists", () => {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [
        {
          id: "project-gap",
          name: "Gap Project",
          status: "active",
          delivery_phase: "delivery",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [
        {
          id: "opp-gap-1",
          title: "Gap opportunity",
          opportunity_status: "open",
          has_source_backed_issuance: false,
          decision_state: "pursue",
          expected_award_amount: 100000,
          closes_at: "2026-05-12T00:00:00.000Z",
          decision_due_at: null,
          program_id: null,
          project_id: "project-gap",
          updated_at: "2026-04-11T17:00:00.000Z",
        },
      ],
      projectFundingProfiles: [
        {
          project_id: "project-gap",
          funding_need_amount: 500000,
          local_match_need_amount: 50000,
        },
      ],
      now: new Date("2026-04-11T12:00:00.000Z"),
    });

    expect(summary.counts.projectFundingNeedAnchorProjects).toBe(0);
    expect(summary.counts.projectFundingSourcingProjects).toBe(0);
    expect(summary.counts.projectFundingDecisionProjects).toBe(0);
    expect(summary.counts.projectFundingAwardRecordProjects).toBe(0);
    expect(summary.counts.projectFundingGapProjects).toBe(1);
    expect(summary.nextCommand?.key).toBe("close-project-funding-gaps");
    expect(summary.nextCommand?.targetProjectId).toBe("project-gap");
  });
});

/**
 * The Grants queue reads as plain words a planner can act on.
 *
 * It used to say "1 project funding lane has linked grant opportunities" and
 * "1 project reimbursement lane has an exact invoice-to-award relink". A planner
 * reads a lane as part of a road; the thing being counted is projects. These
 * pin the sentence for one project and for several, so a singular or plural
 * slip, or the old word coming back, fails here.
 */
describe("the Grants queue counts projects in plain words", () => {
  const NOW = new Date("2026-04-11T12:00:00.000Z");

  function projectRows(count: number) {
    return Array.from({ length: count }, (_, index) => ({
      id: `project-${index + 1}`,
      name: `Project ${index + 1}`,
      status: "active",
      delivery_phase: "delivery",
      updated_at: `2026-04-11T1${index}:00:00.000Z`,
    }));
  }

  function fundingTargetDetail(count: number) {
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: projectRows(count),
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: projectRows(count).map((project, index) => ({
        id: `opp-${index + 1}`,
        title: `Opportunity ${index + 1}`,
        opportunity_status: "open",
        decision_state: "pursue",
        expected_award_amount: 100000,
        closes_at: "2026-06-10T00:00:00.000Z",
        decision_due_at: null,
        program_id: null,
        project_id: project.id,
        updated_at: "2026-04-11T09:00:00.000Z",
      })),
      now: NOW,
    });
    return summary.commandQueue.find((item) => item.key === "anchor-project-funding-needs");
  }

  function invoiceLinkDetail(count: number) {
    const projects = projectRows(count);
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects,
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: [],
      fundingAwards: projects.map((project, index) => ({
        ...ordinaryAward,
        id: `award-${index + 1}`,
        project_id: project.id,
        funding_opportunity_id: null,
        title: `Award ${index + 1}`,
        awarded_amount: 100000,
        spending_status: "active",
        updated_at: "2026-04-11T09:00:00.000Z",
      })),
      fundingInvoices: projects.map((project, index) => ({
        ...ordinaryRequest,
        id: `invoice-${index + 1}`,
        project_id: project.id,
        funding_award_id: null,
        amount: 25000,
        retention_percent: null,
        retention_amount: null,
        status: "submitted",
        due_date: "2026-05-01T00:00:00.000Z",
      })),
      projectFundingProfiles: projects.map((project) => ({
        project_id: project.id,
        funding_need_amount: 500000,
        local_match_need_amount: 50000,
      })),
      now: NOW,
    });
    return summary.commandQueue.find((item) => item.key === "relink-project-invoice-awards");
  }

  it("says how many projects still need a funding target, for one and for several", () => {
    const one = fundingTargetDetail(1);
    expect(one?.detail).toBe(
      "1 project has grant opportunities but no funding target, so the funding gap cannot be measured. Start with Project 1."
    );
    expect(one?.badges?.[0]?.label).toBe("No funding target");

    const several = fundingTargetDetail(3);
    expect(several?.detail).toMatch(
      /^3 projects have grant opportunities but no funding target, so the funding gap cannot be measured\. Start with Project \d\.$/
    );
  });

  it("says how many projects have a possible invoice award link to review, for one and for several", () => {
    const one = invoiceLinkDetail(1);
    expect(one?.detail).toBe(
      "1 project has a possible invoice award link to review. Start with Project 1: review its invoice against Award 1. Confirm eligibility, award terms and responsible approval before linking. This suggestion does not authorize a link."
    );
    // A record id is not something a planner can read or search for.
    expect(one?.detail).not.toContain("invoice-1");

    const several = invoiceLinkDetail(2);
    expect(several?.detail).toMatch(
      /^2 projects have possible invoice award links to review\. Start with Project \d: review its invoice against Award \d\. Confirm eligibility, award terms and responsible approval before linking\. This suggestion does not authorize a link\.$/
    );
  });

  it("does not call a project a lane", () => {
    for (const item of [fundingTargetDetail(1), fundingTargetDetail(2), invoiceLinkDetail(1), invoiceLinkDetail(2)]) {
      expect(item, "the queue item was not produced").toBeDefined();
      expect(item?.detail).not.toMatch(/\blanes?\b/i);
    }
  });
});

/** Source-row tests cover advisory selection, not route permissions or legal eligibility. */
describe("workspace invoice award suggestions stay conservative", () => {
  type Input = Parameters<typeof buildWorkspaceOperationsSummaryFromSourceRows>[0];
  const project = { id: "review-project", name: "Bridge planning", status: "active", delivery_phase: "delivery", updated_at: null };
  const award: NonNullable<Input["fundingAwards"]>[number] = {
    ...ordinaryAward,
    id: "review-award", project_id: project.id, funding_opportunity_id: null,
    title: "Planning award", awarded_amount: 100000, spending_status: "active", updated_at: null,
  };
  const invoice: NonNullable<Input["fundingInvoices"]>[number] = {
    ...ordinaryRequest,
    id: "review-invoice", project_id: project.id, funding_award_id: null,
    status: "submitted", amount: 25000, retention_percent: 0, retention_amount: 0, due_date: "2026-12-01",
  };
  const build = (overrides: Partial<Input> = {}) => buildWorkspaceOperationsSummaryFromSourceRows({
    projects: [project], plans: [], programs: [], reports: [], fundingOpportunities: [],
    fundingAwards: [award], fundingInvoices: [invoice], now: new Date("2026-12-15T12:00:00Z"), ...overrides,
  });
  const suggestion = (overrides: Partial<Input> = {}) => build(overrides).commandQueue.find(
    (item) => item.key === "relink-project-invoice-awards"
  );
  const observations = (fundingReads: NonNullable<Input["moduleObservations"]>["fundingReads"]): NonNullable<Input["moduleObservations"]> => ({
    fundingReads,
    engagement: { campaigns: null, activeCampaigns: null, moderationActionableItems: null, approvedItems: null, leadActiveCampaign: null, leadActiveCampaignLiveSurveyQuestions: null },
    safety: { crashIngests: null, readyCrashIngests: null, failedCrashIngests: null, uncoveredCrashIngests: null },
    modeling: { modelRuns: null, activeModelRuns: null, failedModelRuns: null, succeededModelRuns: null, scenarioSets: null, activeScenarioSets: null, countyRuns: null, validatedScreeningCountyRuns: null },
    evidence: { datasets: null, datasetsNeedingAttention: null, knowledgeDocuments: null, readyKnowledgeDocuments: null, failedKnowledgeDocuments: null },
    receivables: { clientInvoices: null, draftClientInvoices: null, awaitingPaymentClientInvoices: null }, unreadable: [],
  });

  it.each(["active", "not_started", "delayed"])("offers only review for one known open award %s", (spendingStatus) => {
    for (const status of ["draft", "internal_review", "submitted", "approved_for_payment"]) {
      const item = suggestion({ fundingAwards: [{ ...award, spending_status: spendingStatus }], fundingInvoices: [{ ...invoice, status }] });
      expect(item).toMatchObject({
        targetProjectId: project.id, targetInvoiceId: invoice.id, targetFundingAwardId: award.id,
        href: `/projects/${project.id}#project-invoices`, priority: 6.25,
      });
      expect(item?.detail).toContain("possible invoice award link to review");
      expect(item?.detail).toContain("Confirm eligibility, award terms and responsible approval before linking.");
      expect(item?.detail).toContain("This suggestion does not authorize a link.");
      expect(item?.badges[0]).toEqual({ label: "Possible links", value: 1 });
    }
  });

  it("maps the summary fields into the shared matcher without requiring database column aliases", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [{ id: project.id, name: project.name, status: "active", deliveryPhase: "delivery", updatedAt: null }],
      plans: [], programs: [], reports: [], fundingOpportunities: [],
      fundingAwards: [{ ...ordinaryAward, id: award.id, projectId: project.id, fundingOpportunityId: null, title: award.title, awardedAmount: 100000, spending_status: "active", updatedAt: null }],
      fundingInvoices: [{ ...ordinaryRequest, id: invoice.id, projectId: project.id, fundingAwardId: null, status: "submitted", amount: 25000, retentionPercent: 0, retentionAmount: 0, dueDate: "2026-12-01" }],
      now: new Date("2026-12-15T12:00:00Z"),
    });
    expect(summary.commandQueue.find((item) => item.key === "relink-project-invoice-awards")).toMatchObject({ targetFundingAwardId: award.id, targetInvoiceId: invoice.id });
  });

  it.each(["fully_spent", "cancelled", "future_status", "", null, undefined])("withholds a closed or unknown sole award %s", (spendingStatus) => {
    expect(suggestion({ fundingAwards: [{ ...award, spending_status: spendingStatus }] })).toBeUndefined();
  });

  it.each(["fully_spent", "active", "not_started", "future_status", null])("counts every project award before suggesting a link, second status %s", (spendingStatus) => {
    expect(suggestion({ fundingAwards: [award, { ...award, id: "second-award", spending_status: spendingStatus }] })).toBeUndefined();
  });

  it.each(["paid", "rejected", "future_status", "", null])("withholds a settled or unknown sole invoice %s", (status) => {
    expect(suggestion({ fundingInvoices: [{ ...invoice, status }] })).toBeUndefined();
  });

  it.each(["draft", "submitted", "future_status", null])("does not hide an ambiguous second unlinked invoice %s", (status) => {
    expect(suggestion({ fundingInvoices: [invoice, { ...invoice, id: "second-invoice", status }] })).toBeUndefined();
  });

  it("keeps paid and rejected history from hiding the sole active invoice", () => {
    const item = suggestion({ fundingInvoices: [
      { ...invoice, id: "paid-history", status: "paid" },
      { ...invoice, id: "rejected-history", status: "rejected" }, invoice,
    ] });
    expect(item?.targetInvoiceId).toBe(invoice.id);
  });

  it.each(["", " ", " padded "])("requires reliable project, award and invoice identifiers %s", (id) => {
    expect(suggestion({ fundingAwards: [{ ...award, id }] })).toBeUndefined();
    expect(suggestion({ fundingInvoices: [{ ...invoice, id }] })).toBeUndefined();
    expect(suggestion({ projects: [{ ...project, id }], fundingAwards: [{ ...award, project_id: id }], fundingInvoices: [{ ...invoice, project_id: id }] })).toBeUndefined();
  });

  it("does not cross project boundaries or suggest an already linked invoice", () => {
    expect(suggestion({ fundingAwards: [{ ...award, project_id: "another-project" }] })).toBeUndefined();
    expect(suggestion({ fundingInvoices: [{ ...invoice, project_id: "another-project" }] })).toBeUndefined();
    expect(suggestion({ fundingInvoices: [{ ...invoice, funding_award_id: award.id }] })).toBeUndefined();
    expect(suggestion({
      fundingAwards: [award, { ...award, id: "other-award", project_id: "another-project", spending_status: "future_status" }],
      fundingInvoices: [{ ...invoice, id: "linked-history", funding_award_id: award.id }, invoice, { ...invoice, id: "other-invoice", project_id: "another-project", status: "future_status" }],
    })?.targetInvoiceId).toBe(invoice.id);
  });

  it("allows an explicit USD request against an ordinary dollar award", () => {
    expect(suggestion({ fundingInvoices: [{ ...invoice, currency_code: "USD" }] })).toMatchObject({
      targetInvoiceId: invoice.id, targetFundingAwardId: award.id,
    });
  });

  it("requires explicit evidence of ordinary terms before suggesting a link", () => {
    for (const value of ["handoff-revision", undefined]) {
      for (const key of ["latest_handoff_revision_id", "current_handoff_revision_id"] as const) {
        expect(suggestion({ fundingAwards: [{ ...award, [key]: value }] })).toBeUndefined();
      }
      for (const key of ["award_handoff_revision_id", "handoff_applicable_revision_id", "funding_award_id"] as const) {
        expect(suggestion({ fundingInvoices: [{ ...invoice, [key]: value }] })).toBeUndefined();
      }
    }
  });

  it.each([[null, "EUR"], ["USD", "USD"], ["CAD", "CAD"], [undefined, "USD"], [null, undefined]])(
    "withholds a workspace link for incompatible or missing currencies (%s, %s)", (awardCurrency, requestCurrency) => {
      const result = build({
        fundingAwards: [{ ...award, currency_code: awardCurrency }],
        fundingInvoices: [{ ...invoice, currency_code: requestCurrency }],
      });
      expect(result.fullCommandQueue.map(item => item.key)).not.toContain("relink-project-invoice-awards");
    });

  it("requires complete award and invoice reads without adding a packet requirement", () => {
    for (const key of ["awards", "invoices"] as const) {
      const fundingReads = { awards: true, invoices: true, packets: true, [key]: false };
      expect(suggestion({ moduleObservations: observations(fundingReads) })).toBeUndefined();
    }
    expect(suggestion({ moduleObservations: observations({ awards: true, invoices: true, packets: false }) })?.targetInvoiceId).toBe(invoice.id);
  });

  it.each(["owner", "admin", "member", "viewer"])("keeps a possible workspace link subject to approval for role %s", (role) => {
    const context: WorkspaceAssistantContext = {
      kind: "workspace", workspace: { id: "workspace-review", name: "Planning", role },
      recentProject: null, recentRuns: [], currentRun: null, baselineRun: null,
      transit: { readable: true, feeds: [], staleRefetchableFeed: null }, operationsSummary: build(),
    };
    const action = buildAssistantOperations(context).find((item) => item.id === "workspace-link-invoice-award");
    expect(action).toBeDefined();
    expect(action?.approval).toBe("approval_required");
    expect(action?.reason).toContain("This suggestion does not authorize a link.");
    expect(action?.executeAction).toMatchObject({ kind: "link_billing_invoice_funding_award", workspaceId: "workspace-review", invoiceId: invoice.id, fundingAwardId: award.id });
    const answer = buildAssistantResponse(context, "workspace-funding");
    expect(answer.summary).toContain("possible invoice award link to review");
    expect(answer.summary).toContain("This suggestion does not authorize a link.");
    expect(answer.nextSteps.join(" ")).toContain("responsible approval before linking");
  });

  const call: Input["fundingOpportunities"][number] = {
    id: "current", title: "Winter routes", project_id: project.id, program_id: null, updated_at: null,
    opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor",
    expected_award_amount: 100000, closes_at: "2026-12-24T18:00:00Z", decision_due_at: "2026-12-12T18:00:00Z",
  };
  const decisions = (fundingOpportunities: Input["fundingOpportunities"]) => build({
    fundingAwards: [], fundingInvoices: [], fundingOpportunities,
    projectFundingProfiles: [{ project_id: project.id, funding_need_amount: 150000, local_match_need_amount: 0 }],
  });

  it.each([
    // Its decision date is still past, so it is counted overdue, as its card says.
    { reason: "closed despite open status", change: { closes_at: "2026-12-15T11:59:59Z" }, overdue: 1 },
    { reason: "closed for applications", change: { opportunity_status: "closed" } },
    { reason: "already issued", change: { has_source_backed_issuance: true } },
    { reason: "issuance unassessed", change: { has_source_backed_issuance: undefined }, overdue: 1 },
    { reason: "skipped", change: { decision_state: "skip" } },
    { reason: "denied", change: { decision_state: "denied" } },
    { reason: "under review", change: { decision_state: "under_review" }, overdue: 1 },
    { reason: "awarded", change: { decision_state: "awarded" } },
  ])("retains a call in the register without recommending a pursuit when $reason", ({ change, overdue = 0 }) => {
    const summary = decisions([{ ...call, ...change }]);
    expect(summary.counts).toMatchObject({
      fundingOpportunities: 1, projectFundingDecisionProjects: 0,
      overdueDecisionFundingOpportunities: overdue, closingSoonFundingOpportunities: 0,
    });
    expect(summary.grantModelingSummary?.leadDecisionDetail).toBeNull();
    const keys = summary.fullCommandQueue.map((row) => row.key);
    expect(keys).not.toContain("advance-project-funding-decisions");
    expect(keys.includes("resolve-overdue-funding-decisions")).toBe(overdue > 0);
    expect(keys).not.toContain("funding-windows-closing");
  });

  it("keeps the current monitored call ahead of closed, issued and declined calls after an internal deadline", () => {
    const stale = { ...call, decision_due_at: "2026-12-01T00:00:00Z", closes_at: "2026-12-16T00:00:00Z" };
    const summary = decisions([
      { ...stale, id: "expired", title: "Expired", closes_at: "2026-12-10T00:00:00Z" },
      { ...stale, id: "issued", title: "Issued", has_source_backed_issuance: true },
      { ...stale, id: "declined", title: "Declined", decision_state: "skip" },
      call,
    ]);
    expect(summary.counts).toMatchObject({
      fundingOpportunities: 4, openFundingOpportunities: 4, projectFundingDecisionProjects: 1,
      overdueDecisionFundingOpportunities: 2, closingSoonFundingOpportunities: 1, projectFundingAwardRecordProjects: 1,
    });
    for (const key of ["advance-project-funding-decisions", "resolve-overdue-funding-decisions", "funding-windows-closing"]) {
      expect(summary.fullCommandQueue.find((row) => row.key === key)).toMatchObject({
        targetOpportunityId: "current", targetOpportunityTitle: "Winter routes", targetProjectId: project.id,
      });
    }
    expect(summary.fullCommandQueue.find((row) => row.key === "record-awarded-funding")?.targetOpportunityId).toBe("issued");
  });

  it("counts every call whose card says the decision is overdue, under review or past its closing", () => {
    const stale = { ...call, decision_due_at: "2026-12-01T00:00:00Z", closes_at: "2026-12-10T00:00:00Z" };
    const rows = [
      { ...stale, id: "review", title: "In review", decision_state: "under_review", opportunity_status: "closed" },
      { ...stale, id: "watched", title: "Watched", decision_due_at: "2026-12-02T00:00:00Z" },
      { ...stale, id: "issued", title: "Issued", decision_state: "under_review", has_source_backed_issuance: true },
      { ...stale, id: "pursued", title: "Pursued", decision_state: "pursue" },
      { ...stale, id: "ahead", title: "Ahead", decision_state: "under_review", decision_due_at: "2027-01-10T00:00:00Z" },
    ];
    const summary = decisions(rows);
    vi.useFakeTimers({ now: new Date("2026-12-15T12:00:00Z"), toFake: ["Date"] });
    const badged = rows.filter((row) => opportunityDecisionTiming(row as never) === "overdue");
    vi.useRealTimers();
    expect(badged.map((row) => row.id)).toEqual(["review", "watched"]);
    expect(summary.counts.overdueDecisionFundingOpportunities).toBe(2);
    const step = summary.fullCommandQueue.find((row) => row.key === "resolve-overdue-funding-decisions");
    expect(step?.targetOpportunityId).toBe("review");
    expect(step?.detail).toContain("record the funder's decision");
  });

  it("identifies an internal decision without claiming the funder closes that day", () => {
    const summary = decisions([
      { ...call, id: "later", title: "Later call", decision_due_at: null },
      { ...call, closes_at: null, decision_due_at: "2026-12-16T12:00:00Z" },
    ]);
    const window = summary.fullCommandQueue.find((row) => row.key === "funding-windows-closing");
    expect(window?.targetOpportunityId).toBe("current");
    expect(window?.detail).toContain("1 window closes within 14 days. 1 decision is due within 14 days.");
    expect(window?.detail).toContain("Winter routes");
    expect(window?.detail).not.toContain("2 open funding opportunities close");
  });

  it("counts only current pursuits against a pending project decision", () => {
    const future = { ...call, opportunity_status: "upcoming", closes_at: null, decision_due_at: null };
    const pursuit = { ...call, id: "pursued", decision_state: "pursue" };
    for (const historical of [
      { ...pursuit, closes_at: "2026-12-15T11:59:59Z" },
      { ...pursuit, has_source_backed_issuance: true },
    ]) {
      const summary = decisions([historical, future]);
      expect(summary.counts.projectFundingDecisionProjects).toBe(1);
      expect(summary.fullCommandQueue.find((row) => row.key === "advance-project-funding-decisions")?.targetOpportunityId).toBe("current");
    }
    const active = decisions([future, pursuit]);
    expect(active.counts.projectFundingDecisionProjects).toBe(0);
    expect(active.counts.closingSoonFundingOpportunities).toBe(1);
    expect(active.counts.overdueDecisionFundingOpportunities).toBe(0);
    expect(active.fullCommandQueue.find((row) => row.key === "funding-windows-closing")?.targetOpportunityId).toBe("pursued");
  });

  it.each(["monitor", "pursue"])("reports documented issuance while an opportunity remains open without inventing an awarded status, decision %s", (decisionState) => {
    const summary = build({
      fundingAwards: [], fundingInvoices: [],
      fundingOpportunities: [{
        id: "issued-opportunity", project_id: project.id, title: "Documented planning award",
        opportunity_status: "open", has_source_backed_issuance: true, decision_state: decisionState,
        expected_award_amount: 100000, closes_at: null, decision_due_at: null, program_id: null, updated_at: null,
      }],
      projectFundingProfiles: [{ project_id: project.id, funding_need_amount: 150000, local_match_need_amount: 0 }],
    });
    expect(summary.counts.projectFundingAwardRecordProjects).toBe(1);
    expect(summary.counts.projectFundingDecisionProjects).toBe(0);
    expect(summary.counts.openFundingOpportunities).toBe(1);
    const command = summary.commandQueue.find((item) => item.key === "record-awarded-funding");
    expect(command).toMatchObject({ targetOpportunityId: "issued-opportunity", priority: 6 });
    expect(command?.detail).toContain("which has documented issuance");
    expect(command?.detail).not.toContain("marked awarded");
    const context: WorkspaceAssistantContext = {
      kind: "workspace", workspace: { id: "workspace-review", name: "Planning", role: "owner" },
      recentProject: null, recentRuns: [], currentRun: null, baselineRun: null,
      transit: { readable: true, feeds: [], staleRefetchableFeed: null }, operationsSummary: summary,
    };
    const action = buildAssistantOperations({ ...context, operationsSummary: { ...summary, nextCommand: command ?? null } }).find((item) => item.id === "workspace-next-command");
    expect(action?.reason).toContain("has award documents");
    expect(action?.reason).not.toContain("already marked awarded");
    const answer = buildAssistantResponse(context, "workspace-funding");
    expect(answer.summary).toContain("marked awarded, or with award documents,");
  });
});
