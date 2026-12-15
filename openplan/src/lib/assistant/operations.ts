import { getAssistantActions, type AssistantQuickLink } from "@/lib/assistant/catalog";
import { getActionMetadata } from "@/lib/runtime/action-metadata";
import { isRelaunchableRunStatus, isWorkerExecutedRunMode } from "@/lib/models/run-modes";
import type {
  AssistantContext,
  AssistantModuleLaneKind,
  ModelAssistantContext,
  PlanAssistantContext,
  ProgramAssistantContext,
  ProjectAssistantContext,
  RtpRegistryAssistantContext,
  RtpAssistantContext,
  ReportAssistantContext,
  RunAssistantContext,
  ScenarioAssistantContext,
  WorkspaceAssistantContext,
} from "@/lib/assistant/context";
import {
  resolveRtpPacketWorkPostureFromCounts,
  resolveRtpPacketWorkPostureFromFreshnessLabel,
} from "@/lib/assistant/rtp-packet-posture";
import { buildInvoiceTriageHref, buildInvoicingHref } from "@/lib/invoicing/triage-links";
import { resolveWorkspaceCommandHref } from "@/lib/operations/grants-links";
import { isDeadlinePast } from "@/lib/work/deadlines";
import { FUNDING_CLOSING_SOON_WINDOW_DAYS, isPendingFundingDecision } from "@/lib/operations/funding-decision-status";
import {
  buildRtpReleaseReviewSummary,
  parseStoredRtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import { getReportPacketFreshness } from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { formatMoney } from "@/lib/money/format";

function formatCurrency(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "$0";
  }
  return formatMoney(value, { precision: "whole" });
}

function buildAnalysisHref(runId: string, baselineRunId?: string | null): string {
  const params = new URLSearchParams({ runId });
  if (baselineRunId) params.set("baselineRunId", baselineRunId);
  return `/explore?${params.toString()}`;
}

function quickLink(
  id: string,
  label: string,
  href: string,
  options: {
    targetKind: AssistantQuickLink["targetKind"];
    actionClass: AssistantQuickLink["actionClass"];
    executionMode?: AssistantQuickLink["executionMode"];
    priority?: AssistantQuickLink["priority"];
    statusLabel?: string;
    reason?: string;
    approval?: AssistantQuickLink["approval"];
    auditEvent?: string;
    auditNote?: string;
    workflowId?: string;
    prompt?: string;
    promptLabel?: string;
    executeAction?: AssistantQuickLink["executeAction"];
  }
): AssistantQuickLink {
  const actionMetadata = options.executeAction ? getActionMetadata(options.executeAction.kind) : null;
  return {
    id,
    label,
    href,
    targetKind: options.targetKind,
    actionClass: options.actionClass,
    executionMode: options.executionMode ?? "navigate",
    priority: options.priority,
    statusLabel: options.statusLabel,
    reason: options.reason,
    approval: actionMetadata?.approval ?? options.approval,
    auditEvent: actionMetadata?.auditEvent ?? options.auditEvent,
    auditNote: options.auditNote,
    workflowId: options.workflowId,
    prompt: options.prompt,
    promptLabel: options.promptLabel,
    executeAction: options.executeAction,
  };
}

function compactQuickLinks(links: Array<AssistantQuickLink | null | undefined>): AssistantQuickLink[] {
  const seen = new Set<string>();
  const results: AssistantQuickLink[] = [];

  for (const link of links) {
    if (!link) continue;
    const key = `${link.id}::${link.href}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(link);
  }

  return results;
}

function describeWorkspaceNextCommandLink(context: {
  operationsSummary: {
    nextCommand: {
      key: string;
      title: string;
      moduleKey?: string;
      targetOpportunityTitle?: string | null;
    } | null;
    counts: { rtpFundingReviewPackets: number; overdueDecisionFundingOpportunities: number };
    grantModelingSummary?: {
      breakdown: { decisionReady: number };
      leadDecisionDetail: string | null;
    } | null;
  };
}) {
  const nextCommand = context.operationsSummary.nextCommand;
  if (!nextCommand) {
    return null;
  }

  if (
    nextCommand.key === "resolve-overdue-funding-decisions" &&
    context.operationsSummary.counts.overdueDecisionFundingOpportunities > 0
  ) {
    const overdueCount = context.operationsSummary.counts.overdueDecisionFundingOpportunities;
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open overdue grant decisions",
      statusLabel: `${overdueCount} overdue decision${overdueCount === 1 ? "" : "s"}`,
      reason: `Monitored funding opportunities are already past their recorded decision deadline while the window is still open, so these pursue or skip calls outrank newer closing-soon timing before less urgent cleanup.${leadOpportunityTitle ? ` ${leadOpportunityTitle} is the lead overdue monitor decision to resolve first.` : ""}`,
      auditNote: `On the Grants page, resolve the lapsed decision as pursue or skip before acting on newer closing windows.${leadOpportunityTitle ? ` Lead overdue monitor decision: ${leadOpportunityTitle}.` : ""}`,
    };
  }

  if (nextCommand.key === "review-current-report-packets" && context.operationsSummary.counts.rtpFundingReviewPackets > 0) {
    const count = context.operationsSummary.counts.rtpFundingReviewPackets;
    return {
      label: nextCommand.moduleKey === "grants" ? "Open RTP grants follow-through" : "Open RTP funding release review",
      statusLabel: `${count} funding-backed packet${count === 1 ? "" : "s"}`,
      reason:
        nextCommand.moduleKey === "grants"
          ? "Current RTP packets are aligned enough on freshness, but linked-project grant follow-through now outranks local packet polish before those packets are treated as fully settled."
          : "Current RTP packets are aligned enough for release review, but linked-project funding posture still needs verification before those packets are treated as fully settled.",
      auditNote:
        nextCommand.moduleKey === "grants"
          ? "Resolve the funding gaps, uninvoiced awards, or outstanding reimbursements in Grants before treating this packet as final."
          : "Use the release-review packet detail to verify funding gaps, uninvoiced awards, or reimbursement follow-through before finalizing packet freshness.",
    };
  }

  if (
    nextCommand.key === "advance-project-funding-decisions" &&
    context.operationsSummary.grantModelingSummary?.leadDecisionDetail
  ) {
    const modelingSummary = context.operationsSummary.grantModelingSummary;
    const decisionReadyCount = modelingSummary.breakdown.decisionReady;
    return {
      label: decisionReadyCount > 0 ? "Open decision-ready grants" : "Open lead grant decision",
      statusLabel: decisionReadyCount > 0 ? `${decisionReadyCount} decision-ready` : "Modeling context available",
      reason: modelingSummary.leadDecisionDetail ?? undefined,
      auditNote:
        "Review the lead project modeling evidence and recommended next move before advancing or adjusting pursue state for any linked opportunity.",
    };
  }

  if (nextCommand.key === "advance-project-funding-decisions") {
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open lead grant decision",
      statusLabel: "Workspace command",
      reason: `The shared workspace queue has a linked funding opportunity that still needs a pursue or skip call before it can count toward the project's funding.${leadOpportunityTitle ? ` ${leadOpportunityTitle} is the lead opportunity decision to advance first.` : ""}`,
      auditNote: `On the Grants page, decide pursue or skip before changing records.${leadOpportunityTitle ? ` Lead opportunity decision: ${leadOpportunityTitle}.` : ""}`,
    };
  }

  if (nextCommand.key === "funding-windows-closing") {
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open lead closing funding window",
      statusLabel: "Workspace command",
      reason: `Monitored funding windows are closing within the near-term timing horizon, so reopening the lead opportunity outranks less urgent cleanup before the window locks.${leadOpportunityTitle ? ` ${leadOpportunityTitle} is the lead closing window to reopen first.` : ""}`,
      auditNote: `On the Grants page, review the closing window before acting on later-dated entries.${leadOpportunityTitle ? ` Lead closing window: ${leadOpportunityTitle}.` : ""}`,
    };
  }

  if (nextCommand.key === "record-awarded-funding") {
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open lead awarded opportunity",
      statusLabel: "Workspace command",
      reason: `An opportunity is marked awarded or has documented issuance but still has no funding-award record, so closing that committed-dollar bookkeeping gap outranks further gap analysis.${leadOpportunityTitle ? ` ${leadOpportunityTitle} is the lead awarded opportunity to convert first.` : ""}`,
      auditNote: `On the Grants page, record the committed dollars before the shortfall math is treated as final.${leadOpportunityTitle ? ` Lead awarded opportunity: ${leadOpportunityTitle}.` : ""}`,
    };
  }

  return {
    label: `Open ${nextCommand.title}`,
    statusLabel: "Workspace command",
    reason: "Your workspace queue has the clearest guidance on what to do next here.",
    auditNote: "Check why the workspace queue ranks this first before changing records or regenerating artifacts.",
  };
}

function buildWorkspaceOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const fundingAnchorCommand = context.operationsSummary.commandQueue.find((item) => item.key === "anchor-project-funding-needs");
  const fundingSourcingCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "source-project-funding-opportunities"
  );
  const fundingDecisionCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "advance-project-funding-decisions"
  );
  const fundingAwardRecordCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "record-awarded-funding"
  );
  const invoiceRelinkCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "relink-project-invoice-awards"
  );
  const reimbursementStartCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "start-project-reimbursement-packets"
  );
  const reimbursementAdvanceCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "advance-project-reimbursement-invoicing"
  );
  const fundingGapCommand = context.operationsSummary.commandQueue.find((item) => item.key === "close-project-funding-gaps");
  const invoiceRelinkCount = typeof invoiceRelinkCommand?.badges[0]?.value === "number" ? invoiceRelinkCommand.badges[0].value : 0;
  const reimbursementStartCount = context.operationsSummary.counts.projectFundingReimbursementStartProjects;
  const reimbursementAdvanceCount = context.operationsSummary.counts.projectFundingReimbursementActiveProjects;
  const nextCommandLink = describeWorkspaceNextCommandLink(context);
  const workspaceId = context.workspace.id;
  /**
   * The transit refetch candidate, or null — and `readable` is what turns a
   * failed read into "no offer" rather than into a confident silence. See the
   * quick link below for the rest of the argument.
   */
  const staleTransitFeed = context.transit.readable ? context.transit.staleRefetchableFeed : null;

  /**
   * A CAMPAIGN THAT IS COLLECTING INPUT AND ASKS NOTHING.
   *
   * The offer is keyed on `=== 0`, not on falsiness, and the difference is the
   * whole discipline of these lanes: `leadActiveCampaignLiveSurveyQuestions` is
   * `null` when the count could not be read OR when there is no active campaign
   * to count for, and offering to write a survey for a campaign that may already
   * have one is the copilot acting on a state it never saw. A workspace whose
   * count failed gets no offer, and says so through `unreadable` instead.
   */
  const engagement = context.operationsSummary.moduleObservations?.engagement ?? null;
  const surveylessCampaign =
    engagement?.leadActiveCampaign && engagement.leadActiveCampaignLiveSurveyQuestions === 0
      ? engagement.leadActiveCampaign
      : null;

  return compactQuickLinks([
    quickLink("workspace-brief-agent", "Generate workspace brief", "/dashboard", {
      targetKind: "workspace",
      actionClass: "review_controls",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: "Answers here in Planner Agent, without moving you off this page.",
      approval: "safe",
      auditEvent: "assistant.operation.workspace.brief_agent",
      auditNote: "This reads and summarises only. It changes nothing.",
      workflowId: "workspace-overview",
      prompt: "Give me the key workspace brief and the next operator move.",
      promptLabel: "Generate workspace brief",
    }),
    context.operationsSummary.nextCommand && nextCommandLink
      ? quickLink("workspace-next-command", nextCommandLink.label, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "workspace",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: nextCommandLink.statusLabel,
          reason: nextCommandLink.reason,
          approval: "review",
          auditEvent: "assistant.operation.workspace.next_command",
          auditNote: nextCommandLink.auditNote,
        })
      : null,
    context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0 && fundingAnchorCommand?.targetProjectId
      ? quickLink(
          "workspace-create-funding-profile",
          "Create lead funding target now",
          resolveWorkspaceCommandHref(fundingAnchorCommand),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason: "The workspace already knows the lead project that has grant records but still lacks a funding target, so Planner Agent can record that target directly from the queue.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_funding_profile",
            auditNote: "Creates the lead project funding target through the normal route, and the change is recorded in the activity log without inventing any funding amounts.",
            executeAction: {
              kind: "create_project_funding_profile",
              projectId: fundingAnchorCommand.targetProjectId,
              notes: "Planner Agent created this funding target record from the workspace funding queue. Add funding need and local match next.",
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A funding target record was created for the lead project from the workspace queue. What funding work should come next, and what still needs to be filled in?",
              postActionPromptLabel: "Review workspace funding posture",
            },
          }
        )
      : null,
    context.operationsSummary.counts.projectFundingSourcingProjects > 0 && fundingSourcingCommand?.targetProjectId
      ? quickLink(
          "workspace-create-funding-opportunity",
          "Create lead funding opportunity now",
          resolveWorkspaceCommandHref(fundingSourcingCommand),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason: "The workspace queue already knows the lead project that has a recorded funding target but still no funding opportunity record, so Planner Agent can create that first grant record directly from the sourcing list.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_funding_opportunity",
            auditNote: "Creates the first funding opportunity record for the lead sourcing project through the normal route, and the change is recorded in the activity log.",
            executeAction: {
              kind: "create_funding_opportunity",
              projectId: fundingSourcingCommand.targetProjectId,
              title: `${fundingSourcingCommand.targetProjectName ?? "Project"} funding opportunity`,
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A lead workspace funding opportunity record was created from the sourcing list. What grant work should come next?",
              postActionPromptLabel: "Review workspace funding posture",
            },
          }
        )
      : null,
    context.operationsSummary.counts.projectFundingDecisionProjects > 0 && fundingDecisionCommand?.targetOpportunityId
      ? quickLink(
          "workspace-advance-funding-opportunity",
          "Mark lead opportunity pursue now",
          resolveWorkspaceCommandHref(fundingDecisionCommand),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason: "The workspace queue already knows the lead funding opportunity that still needs a pursue decision, so Planner Agent can advance it directly from the shared grants board.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.advance_funding_opportunity",
            auditNote: "Updates the lead funding opportunity decision through the normal route, and the change is recorded in the activity log so the workspace has a recorded decision to pursue or skip.",
            executeAction: {
              kind: "update_funding_opportunity_decision",
              opportunityId: fundingDecisionCommand.targetOpportunityId,
              decisionState: "pursue",
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A lead funding opportunity was marked pursue from the workspace queue. What grant work should come next?",
              postActionPromptLabel: "Review workspace funding posture",
            },
          }
        )
      : null,
    invoiceRelinkCommand?.targetInvoiceId && invoiceRelinkCommand?.targetFundingAwardId && context.workspace.id
      ? quickLink(
          "workspace-link-invoice-award",
          "Review proposed invoice award link",
          buildInvoicingHref({
            workspaceId: context.workspace.id,
            linkage: "unlinked",
            overdue: "all",
            projectId: invoiceRelinkCommand.targetProjectId,
            focusedInvoiceId: invoiceRelinkCommand.targetInvoiceId,
          }),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason: "The workspace queue found one active unlinked invoice and one known open award on the same project. Review eligibility, award terms and responsible approval before linking. This suggestion does not authorize a link.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.link_invoice_award",
            auditNote: "After human approval, updates the reviewed invoice award link through the normal billing route and records the change in the activity log.",
            executeAction: {
              kind: "link_billing_invoice_funding_award",
              workspaceId: context.workspace.id,
              invoiceId: invoiceRelinkCommand.targetInvoiceId,
              fundingAwardId: invoiceRelinkCommand.targetFundingAwardId,
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A lead invoice was relinked to its funding award from the workspace queue. What reimbursement or billing work should come next?",
              postActionPromptLabel: "Review workspace reimbursement status",
            },
          }
        )
      : null,
    reimbursementStartCommand?.targetProjectId
      ? quickLink(
          "workspace-create-reimbursement-record",
          "Create lead reimbursement record now",
          resolveWorkspaceCommandHref(reimbursementStartCommand),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason: "The workspace queue already knows the lead project that has committed awards but still no reimbursement packet, so Planner Agent can start that record directly from the shared funding board.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_reimbursement_record",
            auditNote: "Creates a reimbursement submittal record through the normal project route, and the change is recorded in the activity log without inventing invoice amounts or dates.",
            executeAction: {
              kind: "create_project_record",
              projectId: reimbursementStartCommand.targetProjectId,
              recordType: "submittal",
              title: `${reimbursementStartCommand.targetProjectName ?? "Project"} reimbursement packet`,
              submittalType: "reimbursement",
              status: "draft",
              notes: "Planner Agent created this reimbursement packet starter from the workspace funding queue. Link award-specific backup and invoice chain next.",
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A lead reimbursement packet was created from the workspace queue. What funding or invoicing work should come next?",
              postActionPromptLabel: "Review workspace reimbursement status",
            },
          }
        )
      : null,
    reimbursementAdvanceCommand?.targetProjectId
      ? quickLink(
          "workspace-open-reimbursement-lane",
          "Open lead reimbursement invoice",
          resolveWorkspaceCommandHref(reimbursementAdvanceCommand),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${reimbursementAdvanceCount} reimbursement active`,
            reason: "The workspace queue already knows the lead project where reimbursement work exists but the invoice register still trails the committed awards, so this jump should be one click from the shared board.",
            approval: "review",
            auditEvent: "assistant.operation.workspace.open_reimbursement_lane",
            auditNote: "Navigation only. Use the linked project invoice register to advance reimbursement follow-through.",
          }
        )
      : null,
    reimbursementAdvanceCommand?.targetProjectId && context.workspace.id
      ? quickLink(
          "workspace-open-billing-reimbursement-triage",
          "Open billing reimbursement triage",
          reimbursementAdvanceCommand.targetInvoiceId
            ? buildInvoiceTriageHref({
                workspaceId: context.workspace.id,
                invoiceId: reimbursementAdvanceCommand.targetInvoiceId,
                linkage: "linked",
                overdue: "all",
                projectId: reimbursementAdvanceCommand.targetProjectId,
              })
            : buildInvoicingHref({
                workspaceId: context.workspace.id,
                linkage: "linked",
                overdue: "all",
                projectId: reimbursementAdvanceCommand.targetProjectId,
              }),
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            priority: "secondary",
            statusLabel: `${reimbursementAdvanceCount} reimbursement active`,
            reason: "The invoice register is the truthful place to reconcile award-linked reimbursement follow-through once packet work already exists, so the assistant should offer a direct triage jump there too.",
            approval: "review",
            auditEvent: "assistant.operation.workspace.open_billing_reimbursement_triage",
            auditNote: "Navigation only. Opens the billing register narrowed to the lead project and invoices linked to an award.",
          }
        )
      : null,
    context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0 ||
    context.operationsSummary.counts.projectFundingSourcingProjects > 0 ||
    context.operationsSummary.counts.projectFundingDecisionProjects > 0 ||
    context.operationsSummary.counts.projectFundingAwardRecordProjects > 0 ||
    Boolean(invoiceRelinkCommand) ||
    Boolean(reimbursementStartCommand) ||
    Boolean(reimbursementAdvanceCommand) ||
    context.operationsSummary.counts.projectFundingGapProjects > 0
      ? quickLink(
          "workspace-funding-agent",
          context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0
            ? "Review missing funding targets in panel"
            : context.operationsSummary.counts.projectFundingSourcingProjects > 0
              ? "Review funding sourcing gaps in panel"
              : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Review funding decision gaps in panel"
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Review awarded funding records in panel"
                  : invoiceRelinkCommand
                    ? "Review invoice award relinks in panel"
                  : reimbursementStartCommand
                    ? "Review reimbursement packet starts in panel"
                    : reimbursementAdvanceCommand
                      ? "Review reimbursement follow-through in panel"
            : "Review funding gaps in panel",
          (fundingAnchorCommand
            ? resolveWorkspaceCommandHref(fundingAnchorCommand)
            : fundingSourcingCommand
              ? resolveWorkspaceCommandHref(fundingSourcingCommand)
              : fundingDecisionCommand
                ? resolveWorkspaceCommandHref(fundingDecisionCommand)
                : fundingAwardRecordCommand
                  ? resolveWorkspaceCommandHref(fundingAwardRecordCommand)
                  : invoiceRelinkCommand
                    ? resolveWorkspaceCommandHref(invoiceRelinkCommand)
                    : reimbursementStartCommand
                      ? resolveWorkspaceCommandHref(reimbursementStartCommand)
                      : reimbursementAdvanceCommand
                        ? resolveWorkspaceCommandHref(reimbursementAdvanceCommand)
                        : fundingGapCommand
                          ? resolveWorkspaceCommandHref(fundingGapCommand)
                          : "/projects"),
          {
          targetKind: "workspace",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: fundingAnchorCommand || fundingSourcingCommand || fundingDecisionCommand || fundingAwardRecordCommand || invoiceRelinkCommand || reimbursementStartCommand || reimbursementAdvanceCommand || fundingGapCommand ? "primary" : "secondary",
          statusLabel:
            context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0
              ? `${context.operationsSummary.counts.projectFundingNeedAnchorProjects} funding target${context.operationsSummary.counts.projectFundingNeedAnchorProjects === 1 ? "" : "s"} missing`
              : context.operationsSummary.counts.projectFundingSourcingProjects > 0
                ? `${context.operationsSummary.counts.projectFundingSourcingProjects} need sourcing`
                : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? `${context.operationsSummary.counts.projectFundingDecisionProjects} need decisions`
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? `${context.operationsSummary.counts.projectFundingAwardRecordProjects} award record${context.operationsSummary.counts.projectFundingAwardRecordProjects === 1 ? "" : "s"} missing`
                  : invoiceRelinkCommand
                    ? `${invoiceRelinkCount} possible link${invoiceRelinkCount === 1 ? "" : "s"}`
                  : reimbursementStartCommand
                    ? `${reimbursementStartCount} need packet${reimbursementStartCount === 1 ? "" : "s"}`
                    : reimbursementAdvanceCommand
                      ? `${reimbursementAdvanceCount} reimbursement active`
              : `${context.operationsSummary.counts.projectFundingGapProjects} gap project${context.operationsSummary.counts.projectFundingGapProjects === 1 ? "" : "s"}`,
          reason:
            context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0
              ? "Some projects already have funding opportunities but still lack a funding target, so the assistant should close that honesty gap before ranking dollars-to-go."
              : context.operationsSummary.counts.projectFundingSourcingProjects > 0
                ? "Some projects have a recorded funding target but no grants attached yet, so finding grants comes before talking about closing the gap."
                : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Some projects have grants attached but none marked pursue yet, so making those decisions comes before treating the funding as real."
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Some projects have opportunities marked awarded or backed by documented issuance but still no matching funding-award record, so the assistant should close that committed-dollar bookkeeping gap before treating the remaining shortfall as final."
                  : invoiceRelinkCommand
                    ? "Some projects have possible invoice award links to review. Confirm eligibility, award terms and responsible approval before making a link."
                  : reimbursementStartCommand
                    ? "Some projects already have committed awards logged but still no reimbursement packet started, so the assistant should open that audited reimbursement trail before it only talks about funding gaps."
                    : reimbursementAdvanceCommand
                      ? "Some projects already have reimbursement work started, but the invoice register still has not caught up to the committed awards, so follow-through deserves explicit triage."
              : "The workspace now shows real project funding gaps beyond deadline-only grant pressure, so the assistant should help rank which thinly funded project to reopen first.",
          approval: "safe",
          auditEvent: "assistant.operation.workspace.funding_agent",
          auditNote: "This reads and summarises only. It changes no funding record and no project assumption.",
          workflowId: "workspace-funding",
          prompt:
            context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0
              ? "Which projects have funding opportunities but still lack a funding target, and where should I start?"
              : context.operationsSummary.counts.projectFundingSourcingProjects > 0
                ? "Which projects already have funding need recorded but still no linked funding opportunities, and where should I start sourcing?"
                : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Which projects already have linked funding opportunities but still nothing marked pursue, and where should I start deciding?"
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Which projects already have awarded opportunities but still no funding-award record, and where should I start reconciling committed dollars?"
                  : invoiceRelinkCommand
                    ? "Which possible invoice award link needs review, what eligibility and award terms need checking, and what reimbursement work should come next?"
                  : reimbursementStartCommand
                    ? "Which projects already have committed awards but still need their first reimbursement packet, and where should I start?"
                    : reimbursementAdvanceCommand
                      ? "Which projects already have reimbursement work underway but still need invoice follow-through, and where should I start?"
              : "Which project funding gaps need attention across this workspace, and where should I start?",
          promptLabel:
            context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0
              ? "Review missing funding targets in panel"
              : context.operationsSummary.counts.projectFundingSourcingProjects > 0
                ? "Review funding sourcing gaps in panel"
                : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Review funding decision gaps in panel"
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Review awarded funding records in panel"
                  : invoiceRelinkCommand
                    ? "Review invoice award relinks in panel"
                  : reimbursementStartCommand
                    ? "Review reimbursement packet starts in panel"
                    : reimbursementAdvanceCommand
                      ? "Review reimbursement follow-through in panel"
              : "Review funding gaps in panel",
        }
        )
      : null,
    context.currentRun
      ? quickLink(
          "workspace-analysis",
          context.baselineRun ? "Open Analysis Studio compare" : "Open Analysis Studio",
          buildAnalysisHref(context.currentRun.id, context.baselineRun?.id ?? null),
          {
            targetKind: "analysis_studio",
            actionClass: "review_analysis",
            priority: "primary",
            statusLabel: context.baselineRun ? "Comparison ready" : "Run ready",
            reason: context.baselineRun
              ? "A baseline is attached, so this is the strongest evidence-backed analysis read available now."
              : "A live run is present, but it still needs operator interpretation before downstream use.",
            approval: "review",
            auditEvent: "assistant.operation.workspace.analysis",
            auditNote: "Inspect map settings, filters, and source quality before treating deltas as decision-ready.",
          }
        )
      : null,
    /**
     * A TRANSIT FEED WHOSE CALENDAR IS RUNNING OUT, AND AN ADDRESS ALREADY ON
     * RECORD TO FETCH IT FROM AGAIN.
     *
     * WHAT THE CONDITION KEYS ON, AND WHY IT IS THE SERVICE WINDOW. Not the
     * ingest date — `status = 'loaded'` and `fetched_at` describe the download
     * and say nothing about whether the schedule inside is still running. The
     * fact worth acting on is `service_end_date`, and
     * `buildWorkspaceTransitSummary` is the one place it is turned into a
     * verdict, so this clause reads a field rather than re-deriving one.
     *
     * `readable` IS CHECKED FIRST AND IS NOT DECORATION. An empty feed list is
     * what a failed read and a workspace with no transit data both produce, and
     * offering nothing is right in the second case and merely silent in the
     * first — but keying the offer on a summary that could not be read would be
     * the copilot acting on a state it never saw.
     *
     * THE OFFER IS DELIBERATELY SINGULAR. `staleRefetchableFeed` picks one feed
     * deterministically instead of this clause fanning out over every stale
     * feed: nine quick links that each fetch a different agency's archive is not
     * a queue a planner works, it is a wall, and each one is an outbound fetch
     * and a separate approval.
     */
    workspaceId && staleTransitFeed
      ? quickLink(
          "workspace-refresh-gtfs-feed",
          `Refetch ${staleTransitFeed.name}`,
          "/data-hub",
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason:
              (staleTransitFeed.serviceDaysRemaining ?? 0) < 0
                ? `The schedule OpenPlan analyses this feed with stopped covering days on ${staleTransitFeed.serviceEndDate}. Planner Agent can fetch it again from the address already recorded for this feed.`
                : `The schedule OpenPlan analyses this feed with runs out on ${staleTransitFeed.serviceEndDate}, in ${staleTransitFeed.serviceDaysRemaining} days. Planner Agent can fetch it again from the address already recorded for this feed.`,
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.refresh_gtfs_feed",
            auditNote:
              "Fetches this feed again from the stored address through the normal route, and the change is recorded in the activity log. It supplies no address of its own, and it cannot adopt a refetch the collapse check withholds. A materially smaller result is stored and left for a person to accept.",
            executeAction: {
              kind: "refresh_gtfs_feed",
              workspaceId,
              gtfsFeedId: staleTransitFeed.id,
              postActionWorkflowId: "workspace-overview",
              postActionPrompt:
                "A transit feed was fetched again. Was the new version adopted, and what does the workspace's transit data cover now?",
              postActionPromptLabel: "Review transit feed posture",
            },
          }
        )
      : null,
    /**
     * DRAFT A SURVEY QUESTION — the first offer whose content the model writes.
     *
     * It lands as a DRAFT, badged "not public" in the survey builder, invisible
     * to every participant, unanswerable, and untranslated, until a person opens
     * it and presses publish. That separation between approving and publishing
     * is the entire reason this action is registrable while the campaign
     * accessibility contact and the machine-translation accept are refused: in
     * those, consent and publication are one event, so review has to happen in a
     * dialog. Here it happens on the surface where the wording lives.
     *
     * ONE QUESTION, not a survey. The action's payload holds a single prompt,
     * and there is no batch shape anywhere in the seam — a planner reviewing one
     * question reads it; a planner handed twelve approves them.
     */
    workspaceId && surveylessCampaign
      ? quickLink(
          "workspace-draft-survey-question",
          `Draft a survey question for ${surveylessCampaign.title}`,
          `/engagement/${surveylessCampaign.id}`,
          {
            targetKind: "workspace",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "secondary",
            statusLabel: "Execute action",
            reason: `${surveylessCampaign.title} is collecting public input and asks no survey questions yet. Planner Agent can draft one for you to read and publish, or delete.`,
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_survey_question_draft",
            auditNote:
              "Writes an unpublished draft into the survey builder. No participant sees it, no answer can be recorded against it, and it is not sent for translation until a person publishes it.",
            executeAction: {
              kind: "create_survey_question_draft",
              workspaceId,
              campaignId: surveylessCampaign.id,
              questionType: "free_text",
              prompt: "What would you change about how you get around this area?",
              postActionWorkflowId: "workspace-overview",
              postActionPrompt:
                "A survey question was drafted. What is in this campaign's builder now, and what still needs a person to publish it?",
              postActionPromptLabel: "Review the campaign's survey drafts",
            },
          }
        )
      : null,
    /**
     * A WORKSPACE THAT HAS NEVER RUN A MODEL gets pointed at the guided first
     * run. Keyed on `=== 0`, not falsiness — `modelRuns` is `null` when the
     * count could not be measured, and inviting a first run over a failed read
     * would tell a workspace with a thousand runs it has none. The model page
     * itself carries the in-panel walkthrough (see `model-first-run-guide`).
     */
    context.operationsSummary.moduleObservations?.modeling?.modelRuns === 0
      ? quickLink("workspace-first-model-run", "Set up your first model run", "/models", {
          targetKind: "model",
          actionClass: "inspect_readiness",
          priority: "secondary",
          statusLabel: "No model runs yet",
          reason:
            "No model run is recorded in this workspace. The models page is where you pick a study area, an engine, and a zone geography, and its copilot can walk you through those choices before you launch.",
          approval: "safe",
          auditEvent: "assistant.operation.workspace.first_model_run",
          auditNote: "Navigation only. It creates no run and launches nothing.",
        })
      : null,
    context.recentProject
      ? quickLink("workspace-project", `Open ${context.recentProject.name}`, `/projects/${context.recentProject.id}`, {
          targetKind: "project",
          actionClass: "open_surface",
          priority: "secondary",
          statusLabel: "Freshest anchor",
          reason: "This is the most recent project in your workspace.",
          approval: "safe",
          auditEvent: "assistant.operation.workspace.project",
          auditNote: "Navigation only. Any change still happens on the page it opens.",
        })
      : null,
  ]);
}

/**
 * The most evidence ids a drafted gate hold may name.
 *
 * Matches `assistantApprovalActionSchema`'s own `.max(50)` on
 * `missingArtifacts`. A template with more required evidence than this on one
 * gate would otherwise mint approval evidence the schema rejects — the payload
 * a planner approved failing validation on its way to the route.
 */
const STAGE_GATE_HOLD_ARTIFACT_LIMIT = 50;

// Recheck the decision in supplied contexts before displaying a proposal or building an action.
export function pendingAssistantFundingLead(summary: ProjectAssistantContext["fundingSummary"] | ProgramAssistantContext["fundingSummary"]) {
  const lead = summary.leadOpportunity;
  return lead && lead.hasSourceBackedIssuance === false && !isDeadlinePast(lead.closesAt, new Date())
    && isPendingFundingDecision({ opportunityStatus: lead.status, decisionState: lead.decisionState })
    ? lead : null;
}

function buildProjectOperations(context: ProjectAssistantContext): AssistantQuickLink[] {
  const gateHoldEvidenceIds = (context.stageGateSummary.nextGate?.requiredEvidenceIds ?? []).slice(
    0,
    STAGE_GATE_HOLD_ARTIFACT_LIMIT
  );
  const projectGapAmount = context.fundingSummary.gapAmount;
  const opportunitiesAvailable = context.fundingSummary.opportunityCount !== null
    && !context.fundingSummary.opportunitiesUnavailable
    && !context.unreadable?.some((failure) => failure.label === "funding opportunities");
  const leadFundingOpportunity = opportunitiesAvailable
    ? pendingAssistantFundingLead(context.fundingSummary) : null;
  const leadAwardOpportunity = context.fundingSummary.leadAwardOpportunity;
  const awardRecordCount = opportunitiesAvailable ? context.fundingSummary.awardRecordCount : null;
  const awardCount = context.fundingSummary.awardCount;
  const uninvoicedAwardAmount = context.fundingSummary.uninvoicedAwardAmount;
  const reimbursementPacketCount = context.fundingSummary.reimbursementPacketCount;
  const exactInvoiceAwardRelink = context.fundingSummary.exactInvoiceAwardRelink;
  const comparisonBackedReportCount = context.reportSummary.comparisonBackedCount;
  const recommendedReport = context.reportSummary.recommendedReport;
  const comparisonEvidenceReason =
    comparisonBackedReportCount > 0
      ? ` Saved comparison context from ${recommendedReport?.title ?? "the project's reports"} can support grant planning language, but it does not prove award likelihood or replace funding source review.`
      : "";

  return compactQuickLinks([
    !opportunitiesAvailable
      ? quickLink("project-review-funding-register", "Review funding register", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project", actionClass: "review_controls", priority: "primary",
          statusLabel: "Unassessed",
          reason: "Funding opportunities are unassessed. Review the full register and issuance records before choosing the next decision.",
          approval: "review", auditEvent: "assistant.operation.project.review_funding_register",
          auditNote: "Navigation only. Incomplete opportunity records do not establish a new funding decision.",
        })
      : null,
    opportunitiesAvailable && context.fundingSummary.opportunityCount === 0
      ? quickLink("project-create-funding-record", "Create first funding opportunity", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: context.fundingSummary.fundingNeedAmount !== null ? "Needs sourcing" : "Missing grant record",
          reason:
            context.fundingSummary.fundingNeedAmount !== null
              ? "This project already has a recorded funding need but still no linked funding opportunities, so sourcing candidate programs is the next honest move."
              : "This project still has no linked funding opportunity records, so grant tracking has not started for it yet.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.create_funding_opportunity",
          auditNote: "Creates the first funding opportunity record on the project so grant tracking can start from the project control room.",
          executeAction: {
            kind: "create_funding_opportunity",
            projectId: context.project.id,
            title: `${context.project.name} funding opportunity`,
            postActionWorkflowId: "project-funding",
            postActionPrompt: "A funding opportunity record was created on this project. What should be filled in next before the project is truly grant-ready?",
            postActionPromptLabel: "Review project funding posture",
          },
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      && context.fundingSummary.fundingNeedAmount === null
      ? quickLink("project-create-funding-profile", "Create funding target", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Missing funding need",
          reason: "This project has funding opportunities but no recorded funding target yet, so Planner Agent cannot measure the gap honestly until that record exists.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.create_funding_profile",
          auditNote: "Creates the project funding target through the normal route, and the change is recorded in the activity log without inventing funding numbers.",
          executeAction: {
            kind: "create_project_funding_profile",
            projectId: context.project.id,
            notes: "Planner Agent created this funding target record. Add funding need and local match next.",
            postActionWorkflowId: "project-funding",
            postActionPrompt: "A funding target record was created for this project. What should be filled in next before this funding gap can be measured honestly?",
            postActionPromptLabel: "Review project funding posture",
          },
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0 && context.fundingSummary.activePursueCount === 0 && leadFundingOpportunity
      ? quickLink("project-advance-funding-opportunity", "Mark lead opportunity pursue", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: leadFundingOpportunity.status === "open" ? "Decision needed" : "Queue next grant",
          reason: `Review ${leadFundingOpportunity.title} before deciding whether to pursue it. No other active pursuit is recorded.`,
          approval: "approval_required",
          auditEvent: "assistant.operation.project.advance_funding_opportunity",
          auditNote: "Updates the lead funding opportunity decision through the normal route, and the change is recorded in the activity log so the project has a recorded decision to pursue or skip.",
          executeAction: {
            kind: "update_funding_opportunity_decision",
            opportunityId: leadFundingOpportunity.id,
            decisionState: "pursue",
            postActionWorkflowId: "project-funding",
            postActionPrompt: `The lead funding opportunity ${leadFundingOpportunity.title} was marked pursue. What should be reviewed next on this project's funding?`,
            postActionPromptLabel: "Review project funding posture",
          },
        })
      : null,
    (awardRecordCount ?? 0) > 0 && leadAwardOpportunity
      ? quickLink("project-record-awarded-funding", "Record awarded funding", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Award record needed",
          reason: `${leadAwardOpportunity.title} is marked awarded or has documented issuance, but this project still has no linked funding-award record for it.`,
          approval: "review",
          auditEvent: "assistant.operation.project.record_awarded_funding",
          auditNote: "Use the project funding section to convert awarded opportunities into committed award records before leaning on the remaining gap math.",
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && exactInvoiceAwardRelink
      ? quickLink("project-link-invoice-award", "Review proposed invoice award link", `/projects/${context.project.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Execute action",
          reason: "This project has a suggested invoice award link. Verify eligibility and award terms and obtain responsible human approval before linking. The suggestion does not authorize a link.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.link_invoice_award",
          auditNote: "After human approval, updates the reviewed invoice award link through the normal billing route and records the change in the activity log.",
          executeAction: {
            kind: "link_billing_invoice_funding_award",
            workspaceId: context.workspace.id,
            invoiceId: exactInvoiceAwardRelink.invoiceId,
            fundingAwardId: exactInvoiceAwardRelink.fundingAwardId,
            postActionWorkflowId: "project-funding",
            postActionPrompt: "An exact project invoice-to-award relink was completed. What reimbursement or funding step should move next on this project?",
            postActionPromptLabel: "Review project reimbursement status",
          },
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0 && reimbursementPacketCount === 0 && !exactInvoiceAwardRelink
      ? quickLink("project-create-reimbursement-record", "Create reimbursement record", `/projects/${context.project.id}#project-submittals`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`,
          reason: "Committed award dollars are logged on the project, but no reimbursement packet record has been started yet against part of that awards.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.create_reimbursement_record",
          auditNote: "Creates a reimbursement submittal record through the normal project route, and the change is recorded in the activity log without inventing payment dates or invoice amounts.",
          executeAction: {
            kind: "create_project_record",
            projectId: context.project.id,
            recordType: "submittal",
            title: `${context.project.name} reimbursement packet`,
            submittalType: "reimbursement",
            status: "draft",
            notes: "Planner Agent created this reimbursement packet starter from committed award posture. Link award-specific backup and invoice chain next.",
            postActionWorkflowId: "project-funding",
            postActionPrompt: "A reimbursement packet record was created for this project. What funding or reimbursement step should move next?",
            postActionPromptLabel: "Review reimbursement status",
          },
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
      ? quickLink("project-reimbursement-lane", reimbursementPacketCount > 0 ? "Open reimbursement invoices" : "Open invoice register", `/projects/${context.project.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`,
          reason:
            reimbursementPacketCount > 0
              ? "A reimbursement packet record exists, but committed award dollars are still not fully reflected in the invoice chain yet."
              : "Committed award dollars are now logged on the project, but part of that awards still has no linked invoice request recorded.",
          approval: "review",
          auditEvent: "assistant.operation.project.reimbursement_lane",
          auditNote: "Use the project invoice register to tie committed awards into reimbursement workflow before the closeout record falls behind.",
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      ? quickLink(
          "project-funding-agent",
          (context.fundingSummary.closingSoonCount ?? 0) > 0
            ? "Check funding deadline posture in panel"
            : (awardRecordCount ?? 0) > 0
              ? "Check awarded funding record posture in panel"
              : exactInvoiceAwardRelink
                ? "Check invoice award relink in panel"
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? "Check reimbursement status in panel"
                : "Check funding posture in panel",
          `/projects/${context.project.id}#project-funding-opportunities`,
        {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority:
            (context.fundingSummary.closingSoonCount ?? 0) > 0 ||
            (awardRecordCount ?? 0) > 0 ||
            Boolean(exactInvoiceAwardRelink) ||
            (uninvoicedAwardAmount ?? 0) > 0 ||
            (projectGapAmount ?? 0) > 0
              ? "primary"
              : "secondary",
          statusLabel:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? `${context.fundingSummary.closingSoonCount} closing soon`
              : (awardRecordCount ?? 0) > 0
                ? `${awardRecordCount} award record${awardRecordCount === 1 ? "" : "s"}`
                : exactInvoiceAwardRelink
                  ? "1 suggested link"
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`
                  : (projectGapAmount ?? 0) > 0
                    ? `Gap ${formatCurrency(projectGapAmount)}`
                    : `${context.fundingSummary.opportunityCount} linked`,
          reason:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? `This project has near-term funding deadlines, so grant timing should be checked before less urgent cleanup.${comparisonEvidenceReason}`
              : (awardRecordCount ?? 0) > 0
                ? `This project already has an awarded opportunity without a matching funding-award record, so committed-dollar bookkeeping should be reconciled before remaining gap claims harden.${comparisonEvidenceReason}`
                : exactInvoiceAwardRelink
                  ? `This project has a suggested invoice award link to review. Verify eligibility and award terms and obtain responsible human approval before linking.${comparisonEvidenceReason}`
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? `Committed awards are recorded, but reimbursement has not yet caught up to the full awards, so the invoice register deserves attention before routine cleanup.${comparisonEvidenceReason}`
                  : (projectGapAmount ?? 0) > 0
                    ? `This project still shows uncovered funding need after current pursued dollars, so grant work should stay in front of routine cleanup.${comparisonEvidenceReason}`
                    : `Funding opportunities are already linked to this project, so grant posture should stay visible in the control room.${comparisonEvidenceReason}`,
          approval: "review",
          auditEvent: "assistant.operation.project.funding_agent",
          auditNote: "Use the project funding section to verify pursue, monitor, skip, award, reimbursement, and funding gaps before changing delivery assumptions.",
          workflowId: "project-funding",
          prompt: "What funding opportunities, award records, reimbursements, or funding gaps need action on this project right now?",
          promptLabel:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? "Check funding deadline posture in panel"
              : (awardRecordCount ?? 0) > 0
                ? "Check awarded funding record posture in panel"
                : exactInvoiceAwardRelink
                  ? "Check invoice award relink in panel"
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? "Check reimbursement status in panel"
                  : "Check funding posture in panel",
        }
      )
    : null,
    quickLink("project-blockers-agent", "Check blockers in panel", `/projects/${context.project.id}`, {
      targetKind: "project",
      actionClass: "review_controls",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: "Answers here in Planner Agent, instead of sending you to the project page first.",
      approval: "safe",
      auditEvent: "assistant.operation.project.blockers_agent",
      auditNote: "This reads and summarises only. It changes no project data.",
      workflowId: "project-blockers",
      prompt: "What is blocking this project right now?",
      promptLabel: "Check blockers in panel",
    }),
    /**
     * A gate the board can name, with required evidence and no recorded verdict,
     * is the one place the agent can draft something a planner would otherwise
     * have to write from scratch — and the decision log is append-only, so a
     * hold it drafts is superseded rather than edited.
     *
     * WHAT THE CONDITION MAY NOT KEY ON. `missingArtifacts` is what a decider
     * WROTE DOWN as outstanding, so it is populated only by an existing decision
     * row — which means it is empty on precisely the gates this offer is for.
     * Keying on it made the whole clause unsatisfiable: `workflowState ===
     * "not_started"` holds exactly when no decision exists, and no decision means
     * no `missingArtifacts`, so the two conjuncts excluded each other and the
     * quick link could never render against a board `buildProjectStageGateSummary`
     * can actually produce. The template's own `requiredEvidenceIds` is the fact
     * that is knowable without a decision, and it is what the drafted hold names.
     *
     * Offered ONLY when the decision log was actually readable. `nextGate` is
     * derived from the template as well as the log, so it is non-null even when
     * the log failed to load — and proposing a hold on a gate whose real state is
     * unknown would be the agent recording a verdict about something it could not
     * see. It is also withheld when a gate is already on hold: the honest move
     * then is to clear the existing one, not to stack a second.
     */
    context.stageGateSummary.decisionsRead.readable
      && !context.stageGateSummary.blockedGate
      && context.stageGateSummary.nextGate
      && context.stageGateSummary.nextGate.workflowState === "not_started"
      && gateHoldEvidenceIds.length > 0
      ? quickLink("project-record-stage-gate-hold", "Record gate hold", `/projects/${context.project.id}#project-governance`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: `${gateHoldEvidenceIds.length} required evidence`,
          reason: `${context.stageGateSummary.nextGate.name} has no recorded decision, so the gate log says nothing about a gate the board is waiting on, and none of its required evidence is recorded as closed. Planner Agent can draft the hold and name what the template asks for; only a person records the pass that clears it.`,
          approval: "approval_required",
          auditEvent: "assistant.operation.project.record_stage_gate_hold",
          auditNote:
            "Appends one HOLD to the stage-gate decision log. It cannot record a pass or change an existing decision. Check the decision and its activity entry to confirm the outcome.",
          executeAction: {
            kind: "record_stage_gate_hold",
            workspaceId: context.workspace.id,
            projectId: context.project.id,
            gateId: context.stageGateSummary.nextGate.gateId,
            // States only what the log and the template establish: no verdict is
            // recorded, and therefore nothing is recorded as closed. It does not
            // assert that the agency lacks the evidence — only that the log does
            // not say it has it.
            rationale: `No decision is recorded for ${context.stageGateSummary.nextGate.name}, so none of the evidence its template requires is recorded as closed: ${gateHoldEvidenceIds.join(", ")}. Recorded as a hold so the gate board states this gate's real posture instead of leaving it blank.`,
            missingArtifacts: gateHoldEvidenceIds,
            postActionWorkflowId: "project-blockers",
            postActionPrompt: "A stage-gate hold was recorded. What evidence would clear it, and what is blocking this project next?",
            postActionPromptLabel: "Review project gate posture",
          },
        })
      : null,
    context.stageGateSummary.blockedGate
      ? quickLink("project-governance", "Open governance controls", `/projects/${context.project.id}#project-governance`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Gate attention",
          reason: "A blocked governance gate is the clearest recorded project control issue right now.",
          approval: "review",
          auditEvent: "assistant.operation.project.governance",
          auditNote: "Governance updates should preserve rationale, owners, and evidence trail integrity.",
        })
      : quickLink("project-controls", "Open project controls", `/projects/${context.project.id}#project-milestones`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Control queue live",
          reason: "When no gate is blocked, milestones, submittals, and invoices are the next thing to look at.",
          approval: "review",
          auditEvent: "assistant.operation.project.controls",
          auditNote: "Review milestones, submittals, and invoices before committing to anything.",
        }),
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      ? quickLink("project-funding-record", "Open project funding strategy", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "secondary",
          statusLabel:
            (awardRecordCount ?? 0) > 0
              ? `${awardRecordCount} award record${awardRecordCount === 1 ? "" : "s"}`
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`
                : (projectGapAmount ?? 0) > 0
                  ? `Gap ${formatCurrency(projectGapAmount)}`
                  : (context.fundingSummary.pursueCount ?? 0) > 0
                    ? `${context.fundingSummary.pursueCount} pursue`
                    : "Funding linked",
          reason:
            (awardRecordCount ?? 0) > 0
              ? `Use the project funding section to record awarded dollars before relying on remaining gap math.${comparisonEvidenceReason}`
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? `Use the project invoice register to move committed awards into reimbursement workflow before the delivery record falls behind.${comparisonEvidenceReason}`
                : (projectGapAmount ?? 0) > 0
                  ? `Use the project funding section to close the remaining uncovered gap before delivery scope drifts ahead of funding reality.${comparisonEvidenceReason}`
                  : `Keep this project's grant strategy in the project funding section.${comparisonEvidenceReason}`,
          approval: "review",
          auditEvent: "assistant.operation.project.funding_record",
          auditNote: "Confirm funding gap, opportunity status, award timing, and reimbursement status before promising delivery scope.",
        })
      : null,
    context.counts.overlayReadyDatasets > 0 || context.counts.recentRuns > 0
      ? quickLink("project-reporting", "Open reporting and analysis context", `/projects/${context.project.id}#project-reporting`, {
          targetKind: "project",
          actionClass: "review_analysis",
          priority: "secondary",
          statusLabel: "Evidence lane ready",
          reason: "This project already has enough data or run context to support a stronger reporting review pass.",
          approval: "review",
          auditEvent: "assistant.operation.project.reporting",
          auditNote: "Cross-check packet provenance and run basis before externalizing any narrative.",
        })
      : null,
  ]);
}

function buildRtpRegistryOperations(context: RtpRegistryAssistantContext): AssistantQuickLink[] {
  const nextCommandLink = describeWorkspaceNextCommandLink(context);
  const registryPosture = resolveRtpPacketWorkPostureFromCounts({
    noPacketCount: context.counts.noPacketCount,
    refreshRecommendedCount: context.counts.refreshRecommendedCount,
  });
  const primaryRegistryWorkflow =
    registryPosture === "generate"
      ? {
          label: "Plan first RTP packets in panel",
          reason: "Some RTP cycles still have no generated packet, so first-packet planning outranks refresh or release review.",
          workflowId: "rtp-registry-generate",
          prompt: "Which RTP cycles still need a first board packet, and where should I start?",
          promptLabel: "Plan first RTP packets in panel",
        }
      : registryPosture === "refresh"
        ? {
            label: "Plan RTP refresh queue in panel",
            reason: "The registry has stale RTP packets, so refresh planning outranks release review.",
            workflowId: "rtp-registry-refresh",
            prompt: "Which RTP packets are stale across the registry, and what should I refresh first?",
            promptLabel: "Plan RTP refresh queue in panel",
          }
        : {
            label: "Review RTP release-review queue in panel",
            reason: "The registry packet queue is materially current enough that release review is the next step.",
            workflowId: "rtp-registry-release",
            prompt: "Which RTP packet is most ready for release review right now, and what should I verify before release?",
            promptLabel: "Review RTP release-review queue in panel",
          };
  return compactQuickLinks([
    context.recommendedCycle?.packetFreshnessLabel === PACKET_FRESHNESS_LABELS.NO_PACKET && context.recommendedCycle.packetReportCount === 0
      ? quickLink("rtp-registry-create-first-packet", `Create first packet for ${context.recommendedCycle.title}`, `/rtp/${context.recommendedCycle.id}`, {
          targetKind: "rtp_registry",
          actionClass: "review_packet",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Create + generate",
          reason:
            "The registry's lead cycle is still missing its first RTP packet, so creating the record and generating the first artifact now is the highest-leverage direct action.",
          approval: "review",
          auditEvent: "assistant.operation.rtp_registry.create_first_packet",
          auditNote:
            "This creates one RTP board-packet record for the recommended cycle and immediately generates its first artifact through the normal report routes, and the change is recorded in the activity log.",
          executeAction: {
            kind: "create_rtp_packet_record",
            rtpCycleId: context.recommendedCycle.id,
            modelingCountyRunId: context.defaultModelingCountyRunId,
            generateAfterCreate: true,
            postActionWorkflowId: "rtp-registry-release",
            postActionPrompt: "Which RTP packet is most ready for release review right now, and what should I verify before release?",
            postActionPromptLabel: "Review updated RTP registry",
          },
        })
      : null,
    quickLink("rtp-registry-brief-agent", primaryRegistryWorkflow.label, "/rtp", {
      targetKind: "rtp_registry",
      actionClass: "review_controls",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: primaryRegistryWorkflow.reason,
      approval: "safe",
      auditEvent: "assistant.operation.rtp_registry.brief_agent",
      auditNote: "This reads and summarises only. It changes no cycle and no packet.",
      workflowId: primaryRegistryWorkflow.workflowId,
      prompt: primaryRegistryWorkflow.prompt,
      promptLabel: primaryRegistryWorkflow.promptLabel,
    }),
    context.recommendedCycle
      ? quickLink("rtp-registry-cycle", `Open ${context.recommendedCycle.title}`, `/rtp/${context.recommendedCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: context.recommendedCycle.packetFreshnessLabel,
          reason: "This cycle currently carries the strongest registry-level RTP packet or workflow signal.",
          approval: "review",
          auditEvent: "assistant.operation.rtp_registry.cycle",
          auditNote: "Use the cycle record to verify chapter, engagement, and packet freshness before acting.",
        })
      : null,
    context.operationsSummary.nextCommand && nextCommandLink
      ? quickLink("rtp-registry-next-command", nextCommandLink.label, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "rtp_registry",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: nextCommandLink.statusLabel,
          reason:
            context.operationsSummary.nextCommand.key === "review-current-report-packets" &&
            context.operationsSummary.counts.rtpFundingReviewPackets > 0
              ? nextCommandLink.reason
              : "The shared workspace queue currently has the clearest guidance for what should move around the RTP registry lane.",
          approval: "review",
          auditEvent: "assistant.operation.rtp_registry.next_command",
          auditNote:
            context.operationsSummary.nextCommand.key === "review-current-report-packets" &&
            context.operationsSummary.counts.rtpFundingReviewPackets > 0
              ? nextCommandLink.auditNote
              : "Check why the workspace queue ranks this first before changing cycle, report, or packet freshness.",
        })
      : null,
    quickLink("rtp-registry-surface", "Open RTP registry", "/rtp", {
      targetKind: "rtp_registry",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Registry open",
      reason: "Use the RTP registry when you need the full queue and cycle list rather than one cycle at a time.",
      approval: "safe",
      auditEvent: "assistant.operation.rtp_registry.surface",
      auditNote: "Navigation only. Registry actions still happen inside the destination screen.",
    }),
  ]);
}

function buildRtpOperations(context: RtpAssistantContext): AssistantQuickLink[] {
  const nextCommandLink = describeWorkspaceNextCommandLink(context);
  const cyclePosture = resolveRtpPacketWorkPostureFromCounts({
    linkedReportCount: context.packetSummary.linkedReportCount,
    noPacketCount: context.packetSummary.noPacketCount,
    refreshRecommendedCount: context.packetSummary.refreshRecommendedCount,
  });
  const primaryCycleWorkflow =
    cyclePosture === "generate"
      ? {
          label: "Plan first RTP packet in panel",
          reason: "This cycle still lacks a usable current packet artifact, so first-generation planning outranks refresh or release review.",
          workflowId: "rtp-packet-generate",
          prompt: "What does this RTP cycle need before creating its first board packet?",
          promptLabel: "Plan first RTP packet in panel",
        }
      : cyclePosture === "refresh"
        ? {
            label: "Plan RTP refresh in panel",
            reason: "This cycle's lead RTP packet is stale against current cycle state, so refresh planning outranks release review.",
            workflowId: "rtp-packet-refresh",
            prompt: "What changed in this RTP cycle, and what should I verify before refreshing its board packet?",
            promptLabel: "Plan RTP refresh in panel",
          }
        : {
            label: "Run RTP release review in panel",
            reason: "This cycle's lead RTP packet is current enough that release review is the next step.",
            workflowId: "rtp-packet-release",
            prompt: "Is this RTP cycle's current board packet ready for release review, and what should I verify first?",
            promptLabel: "Run RTP release review in panel",
          };
  /**
   * The scaffold is offered ONLY when the fiscal engine itself says the plan
   * has a declared horizon and no periods. Three gates, every one load-bearing:
   *
   *   - the horizon years must be non-null, because the route refuses a
   *     horizonless cycle (422) and offering an action that will be refused
   *     is the shipped-invisible defect inverted;
   *   - `fiscal.summary` must be NON-NULL, because a null summary means a
   *     read the verdict depends on FAILED — offering a scaffold over a
   *     failed read would treat "could not read the periods" as "there are
   *     none", the exact confusion the null exists to prevent;
   *   - the `no_horizon_bands` blocker must be PRESENT, which is the engine's
   *     own finding that the plan is periodless — the same fact the route
   *     re-proves server-side by counting before it writes.
   */
  const offerBandScaffold =
    context.rtpCycle.horizonStartYear !== null &&
    context.rtpCycle.horizonEndYear !== null &&
    context.fiscal?.summary != null &&
    context.fiscal.summary.blockers.some((blocker) => blocker.code === "no_horizon_bands");

  return compactQuickLinks([
    offerBandScaffold
      ? quickLink("rtp-scaffold-horizon-bands", "Scaffold horizon periods from this plan's horizon", `/rtp/${context.rtpCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Derived from the plan's own horizon",
          reason:
            `This plan declares a ${context.rtpCycle.horizonStartYear}–${context.rtpCycle.horizonEndYear} horizon but has no periods, ` +
            "so its financial element cannot place money in time. The scaffold derives periods from the declared horizon: " +
            "no year, label, or escalation target is authored, and every period stays yours to edit.",
          approval: "approval_required",
          auditEvent: "assistant.operation.rtp.scaffold_horizon_bands",
          auditNote:
            "Writes derived horizon periods into an empty plan only; escalation target years are never set, so the public document keeps its midpoint-assumed caveat.",
          executeAction: {
            kind: "create_rtp_horizon_bands_from_cycle_horizon",
            workspaceId: context.workspace.id,
            rtpCycleId: context.rtpCycle.id,
            bandingProfileKey: "near_term_then_outyears",
            // Deliberately NO postActionWorkflowId: the packet-generation
            // brief would point the follow-up at the NEXT registered write,
            // and the honest next step after a scaffold is a person reviewing
            // the derived periods in the band editor — which is what the
            // prompt asks about.
            postActionPrompt:
              "The plan's horizon periods were just scaffolded from its declared horizon. What should the agency verify or edit about them before programming money into the financial element?",
            postActionPromptLabel: "Review scaffolded periods",
          },
        })
      : null,
    cyclePosture === "generate" && context.packetSummary.linkedReportCount === 0
      ? quickLink("rtp-create-first-packet", "Create first RTP packet now", `/rtp/${context.rtpCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_packet",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Create + generate",
          reason:
            "Creates the first RTP board-packet record through the existing reports.create route, generates its first artifact, and then returns to in-panel review.",
          approval: "review",
          auditEvent: "assistant.operation.rtp.create_first_packet",
          auditNote:
            "This creates one RTP board-packet record for the cycle and immediately runs the existing packet generation route, preserving report auth and artifact provenance.",
          executeAction: {
            kind: "create_rtp_packet_record",
            rtpCycleId: context.rtpCycle.id,
            modelingCountyRunId: context.defaultModelingCountyRunId,
            generateAfterCreate: true,
            postActionWorkflowId: "rtp-packet-release",
            postActionPrompt: "Is this RTP board packet ready for release review, and what still needs verification before release?",
            postActionPromptLabel: "Review generated RTP packet",
          },
        })
      : null,
    quickLink("rtp-brief-agent", primaryCycleWorkflow.label, `/rtp/${context.rtpCycle.id}`, {
      targetKind: "rtp_cycle",
      actionClass: "review_controls",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: primaryCycleWorkflow.reason,
      approval: "safe",
      auditEvent: "assistant.operation.rtp.brief_agent",
      auditNote: "This reads and summarises only. It changes no cycle, chapter, or packet.",
      workflowId: primaryCycleWorkflow.workflowId,
      prompt: primaryCycleWorkflow.prompt,
      promptLabel: primaryCycleWorkflow.promptLabel,
    }),
    context.packetSummary.recommendedReport
      ? quickLink("rtp-recommended-packet", "Open RTP packet", `/reports/${context.packetSummary.recommendedReport.id}`, {
          targetKind: "rtp_packet_report",
          actionClass: "review_packet",
          priority: "primary",
          statusLabel: context.packetSummary.recommendedReport.packetFreshness.label,
          reason: "This RTP packet is the best packet to review for this cycle's board binder.",
          approval: "review",
          auditEvent: "assistant.operation.rtp.packet",
          auditNote: "Verify freshness, source drift, and section status before release or board use.",
        })
      : null,
    context.operationsSummary.nextCommand && nextCommandLink
      ? quickLink("rtp-next-command", nextCommandLink.label, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "rtp_cycle",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: nextCommandLink.statusLabel,
          reason:
            context.operationsSummary.nextCommand.key === "review-current-report-packets" &&
            context.operationsSummary.counts.rtpFundingReviewPackets > 0
              ? nextCommandLink.reason
              : "The shared workspace queue currently has the clearest guidance for what should move around this RTP cycle.",
          approval: "review",
          auditEvent: "assistant.operation.rtp.next_command",
          auditNote:
            context.operationsSummary.nextCommand.key === "review-current-report-packets" &&
            context.operationsSummary.counts.rtpFundingReviewPackets > 0
              ? nextCommandLink.auditNote
              : "Check why the workspace queue ranks this first before changing cycle, chapter, or packet freshness.",
        })
      : null,
    quickLink("rtp-record", "Open RTP cycle", `/rtp/${context.rtpCycle.id}`, {
      targetKind: "rtp_cycle",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Cycle anchor",
      reason: "Use the RTP cycle record for the authoritative chapter, portfolio, engagement, and adoption record.",
      approval: "safe",
      auditEvent: "assistant.operation.rtp.record",
      auditNote: "Navigation only. Cycle edits still happen on the page it opens.",
    }),
  ]);
}

function buildPlanOperations(context: PlanAssistantContext): AssistantQuickLink[] {
  return compactQuickLinks([
    quickLink("plan-gaps-agent", "Check plan gaps in panel", `/plans/${context.plan.id}`, {
      targetKind: "plan",
      actionClass: "inspect_readiness",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: "Answers here in Planner Agent, before you open the full plan record.",
      approval: "safe",
      auditEvent: "assistant.operation.plan.gaps_agent",
      auditNote: "This reads and summarises only. It changes nothing in the plan.",
      workflowId: "plan-gaps",
      prompt: "What is this plan still missing, and what should I fix next?",
      promptLabel: "Check plan gaps in panel",
    }),
    context.operationsSummary.nextCommand
      ? quickLink("plan-next-command", `Open ${context.operationsSummary.nextCommand.title}`, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "plan",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Workspace command",
          reason: "The shared workspace queue is currently the strongest guide for what should happen around this plan.",
          approval: "review",
          auditEvent: "assistant.operation.plan.next_command",
          auditNote: "Use the workspace command rationale before changing packet or plan status.",
        })
      : null,
    quickLink("plan-record", "Open plan record", `/plans/${context.plan.id}`, {
      targetKind: "plan",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Record open",
      reason: "Use the plan record when you need the authoritative record before packet or engagement work.",
      approval: "safe",
      auditEvent: "assistant.operation.plan.record",
      auditNote: "Navigation only. Plan edits still require action in the destination screen.",
    }),
    context.project
      ? quickLink("plan-project", `Open ${context.project.name}`, `/projects/${context.project.id}`, {
          targetKind: "project",
          actionClass: "open_surface",
          priority: "supporting",
          statusLabel: "Delivery anchor",
          reason: "This linked project is the best place to keep plan work tied to actual delivery status.",
          approval: "safe",
          auditEvent: "assistant.operation.plan.project_anchor",
          auditNote: "Use the linked project as the delivery anchor before widening scope.",
        })
      : null,
  ]);
}

// Program balances can include awards on other projects. Only the primary
// project's own awards can support a packet or invoice action on that project.
export function programReimbursementReview(context: ProgramAssistantContext) {
  const projectForAwards = context.fundingSummary.awardsOnPrimaryProject ? context.project : null;
  return {
    projectForAwards,
    reimbursementPacketCount: projectForAwards ? context.fundingSummary.reimbursementPacketCount : null,
    exactInvoiceAwardRelink: projectForAwards ? context.fundingSummary.exactInvoiceAwardRelink : null,
  };
}

function buildProgramOperations(context: ProgramAssistantContext): AssistantQuickLink[] {
  const programGapAmount = context.fundingSummary.gapAmount;
  const opportunitiesAvailable = context.fundingSummary.opportunityCount !== null
    && !context.fundingSummary.opportunitiesUnavailable
    && !context.unreadable?.some((failure) => failure.label === "funding opportunities");
  const leadFundingOpportunity = opportunitiesAvailable
    ? pendingAssistantFundingLead(context.fundingSummary) : null;
  const leadAwardOpportunity = context.fundingSummary.leadAwardOpportunity;
  const awardRecordCount = opportunitiesAvailable ? context.fundingSummary.awardRecordCount : null;
  const awardCount = context.fundingSummary.awardCount;
  const uninvoicedAwardAmount = context.fundingSummary.uninvoicedAwardAmount;
  const { projectForAwards, reimbursementPacketCount, exactInvoiceAwardRelink } = programReimbursementReview(context);

  return compactQuickLinks([
    !opportunitiesAvailable
      ? quickLink("program-review-funding-register", "Review funding register", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program", actionClass: "review_controls", priority: "primary",
          statusLabel: "Unassessed",
          reason: "Funding opportunities are unassessed. Review the full register and issuance records before choosing the next decision.",
          approval: "review", auditEvent: "assistant.operation.program.review_funding_register",
          auditNote: "Navigation only. Incomplete opportunity records do not establish a new funding decision.",
        })
      : null,
    opportunitiesAvailable && context.fundingSummary.opportunityCount === 0
      ? quickLink("program-create-funding-record", "Create first funding opportunity", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: context.fundingSummary.fundingNeedAmount !== null ? "Needs sourcing" : "Missing record",
          reason:
            context.fundingSummary.fundingNeedAmount !== null
              ? "This package already carries a linked project funding need but still no funding opportunities, so sourcing candidate programs is the next honest move."
              : "This package still has no linked funding opportunity records, so grant tracking has not started for it yet.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.create_funding_opportunity",
          auditNote: "Creates the first funding opportunity record for this package so grant tracking can start inside OpenPlan.",
          executeAction: {
            kind: "create_funding_opportunity",
            programId: context.program.id,
            projectId: context.project?.id,
            title: `${context.program.title} funding opportunity`,
            postActionWorkflowId: "program-funding",
            postActionPrompt: "A funding opportunity record was created. What fields should be filled next before this package is grant-ready?",
            postActionPromptLabel: "Review funding posture",
          },
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      && context.fundingSummary.projectNeedReadable && context.fundingSummary.fundingNeedAmount === null
      && context.project
      ? quickLink("program-create-funding-profile", "Create funding target", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Missing funding need",
          reason: "This package has funding opportunities but its linked project still lacks a funding target, so the gap cannot be measured yet.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.create_funding_profile",
          auditNote: "Creates the linked project funding target through the normal route, and the change is recorded in the activity log without inventing funding numbers.",
          executeAction: {
            kind: "create_project_funding_profile",
            projectId: context.project.id,
            notes: `Planner Agent created this funding target record from ${context.program.title}. Add funding need and local match next.`,
            postActionWorkflowId: "program-funding",
            postActionPrompt: "A funding target record was created for this package's project. What should be filled in next before the funding gap can be measured honestly?",
            postActionPromptLabel: "Review package funding posture",
          },
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0 && context.fundingSummary.activePursueCount === 0 && leadFundingOpportunity
      ? quickLink("program-advance-funding-opportunity", "Mark lead opportunity pursue", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: leadFundingOpportunity.status === "open" ? "Decision needed" : "Queue next grant",
          reason: `Review ${leadFundingOpportunity.title} before deciding whether to pursue it. No other active pursuit is recorded.`,
          approval: "approval_required",
          auditEvent: "assistant.operation.program.advance_funding_opportunity",
          auditNote: "Updates the lead funding opportunity decision through the normal route, and the change is recorded in the activity log so this package has a recorded decision to pursue or skip.",
          executeAction: {
            kind: "update_funding_opportunity_decision",
            opportunityId: leadFundingOpportunity.id,
            decisionState: "pursue",
            postActionWorkflowId: "program-funding",
            postActionPrompt: `The lead funding opportunity ${leadFundingOpportunity.title} was marked pursue. What should be reviewed next on this package's funding?`,
            postActionPromptLabel: "Review package funding posture",
          },
        })
      : null,
    (awardRecordCount ?? 0) > 0 && leadAwardOpportunity
      ? quickLink("program-record-awarded-funding", "Record awarded funding", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Award record needed",
          reason: `${leadAwardOpportunity.title} is marked awarded or has documented issuance, but this package still has no linked funding-award record for it.`,
          approval: "review",
          auditEvent: "assistant.operation.program.record_awarded_funding",
          auditNote: "Use the package funding section to convert awarded opportunities into committed award records before leaning on the remaining gap math.",
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && exactInvoiceAwardRelink && projectForAwards
      ? quickLink("program-link-invoice-award", "Review proposed invoice award link", `/projects/${projectForAwards.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "Execute action",
          reason: "The linked project has a suggested invoice award link. Verify eligibility and award terms and obtain responsible human approval before linking. The suggestion does not authorize a link.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.link_invoice_award",
          auditNote: "After human approval, updates the reviewed invoice award link on the linked project through the normal billing route and records the change in the activity log.",
          executeAction: {
            kind: "link_billing_invoice_funding_award",
            workspaceId: context.workspace.id,
            invoiceId: exactInvoiceAwardRelink.invoiceId,
            fundingAwardId: exactInvoiceAwardRelink.fundingAwardId,
            postActionWorkflowId: "program-funding",
            postActionPrompt: "An exact package invoice-to-award relink was completed on the linked project. What reimbursement or funding step should move next?",
            postActionPromptLabel: "Review package reimbursement status",
          },
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0 && reimbursementPacketCount === 0 && projectForAwards && !exactInvoiceAwardRelink
      ? quickLink("program-create-reimbursement-record", "Create reimbursement record", `/projects/${projectForAwards.id}#project-submittals`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`,
          reason: "The linked project has uninvoiced awards and no recorded reimbursement packet. Check the award terms and supporting records before starting one.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.create_reimbursement_record",
          auditNote: "Creates a reimbursement submittal record on the linked project through the normal project route, and the change is recorded in the activity log without inventing payment dates or invoice amounts.",
          executeAction: {
            kind: "create_project_record",
            projectId: projectForAwards.id,
            recordType: "submittal",
            title: `${context.program.title} reimbursement packet`,
            submittalType: "reimbursement",
            status: "draft",
            notes: `Planner Agent created this reimbursement packet starter from ${context.program.title}. Link award-specific backup and invoice chain next.`,
            postActionWorkflowId: "program-funding",
            postActionPrompt: "A reimbursement packet record was created for this package's linked project. What funding or reimbursement step should move next?",
            postActionPromptLabel: "Review package reimbursement status",
          },
        })
      : null,
    awardCount > 0 && !projectForAwards
      ? quickLink("program-reimbursement-lane", "Review program awards", "/grants#grants-awards-reimbursement", {
          targetKind: "program",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: Number.isFinite(uninvoicedAwardAmount)
            ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount)}`
            : "Balance unassessed",
          reason: "Check each program award and its invoices in Grants before choosing a project for reimbursement.",
          approval: "review",
          auditEvent: "assistant.operation.program.reimbursement_lane",
          auditNote: "Review only. The program awards cannot all be assigned to the primary project.",
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && projectForAwards
      ? quickLink("program-reimbursement-lane", (reimbursementPacketCount ?? 0) > 0 ? "Open reimbursement invoices" : "Open invoice register", `/projects/${projectForAwards.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: (uninvoicedAwardAmount ?? 0) > 0
            ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`
            : "Review project invoices",
          reason:
            !exactInvoiceAwardRelink
              ? "Package award records do not establish a unique project invoice award link. Review the project register without preselecting a pair. Verify eligibility and award terms and obtain responsible human approval before linking."
              : (reimbursementPacketCount ?? 0) > 0
              ? "A reimbursement packet record exists on the linked project, but committed award dollars are still not fully reflected in the invoice chain yet."
              : "Review the proposed link against the award and the invoice before making any change.",
          approval: "review",
          auditEvent: "assistant.operation.program.reimbursement_lane",
          auditNote: "Use the linked project invoice register to move committed package awards into reimbursement workflow before the delivery record falls behind.",
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      ? quickLink(
        "program-funding-agent",
          (context.fundingSummary.closingSoonCount ?? 0) > 0
            ? "Check funding deadline posture in panel"
            : (awardRecordCount ?? 0) > 0
              ? "Check awarded funding record posture in panel"
              : exactInvoiceAwardRelink
                ? "Check invoice award relink in panel"
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? "Check reimbursement status in panel"
                : "Check funding posture in panel",
          `/programs/${context.program.id}#program-funding-opportunities`,
        {
          targetKind: "program",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority:
            (context.fundingSummary.closingSoonCount ?? 0) > 0 ||
            (awardRecordCount ?? 0) > 0 ||
            Boolean(exactInvoiceAwardRelink) ||
            (uninvoicedAwardAmount ?? 0) > 0 ||
            (programGapAmount ?? 0) > 0
              ? "primary"
              : "secondary",
          statusLabel:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? `${context.fundingSummary.closingSoonCount} closing soon`
              : (awardRecordCount ?? 0) > 0
                ? `${awardRecordCount} award record${awardRecordCount === 1 ? "" : "s"}`
                : exactInvoiceAwardRelink
                  ? "1 suggested link"
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`
                  : (programGapAmount ?? 0) > 0
                    ? `Gap ${formatCurrency(programGapAmount)}`
                    : `${context.fundingSummary.opportunityCount} linked`,
          reason:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? "This package has near-term funding windows, so grant timing and pursue decisions should be checked before less urgent package cleanup."
              : (awardRecordCount ?? 0) > 0
                ? "This package already has an awarded opportunity without a matching funding-award record, so committed-dollar bookkeeping should be reconciled before remaining gap claims harden."
                : exactInvoiceAwardRelink
                  ? "The linked project has a suggested invoice award link to review. Verify eligibility and award terms and obtain responsible human approval before linking."
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? "Some program awards remain uninvoiced. Review each award and its invoices in Grants."
                  : (programGapAmount ?? 0) > 0
                    ? "This program's awards and expected funding do not cover the recorded project need. Check other funding on the project."
                    : "Funding opportunities are already linked to this package, so grant posture should stay visible alongside packet and readiness work.",
          approval: "review",
          auditEvent: "assistant.operation.program.funding_agent",
          auditNote: "Use the program funding section to verify pursue, monitor, skip, award, reimbursement, and gaps before changing linked package strategy.",
          workflowId: "program-funding",
          prompt: "Which funding opportunities, award records, reimbursements, or funding gaps tied to this package need action next, and why?",
          promptLabel:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? "Check funding deadline posture in panel"
              : (awardRecordCount ?? 0) > 0
                ? "Check awarded funding record posture in panel"
                : exactInvoiceAwardRelink
                  ? "Check invoice award relink in panel"
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? "Check reimbursement status in panel"
                  : "Check funding posture in panel",
        }
      )
      : null,
    quickLink("program-packet-agent", "Check packet freshness in panel", `/programs/${context.program.id}`, {
      targetKind: "program",
      actionClass: "review_packet",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: "Checks the packet here in Planner Agent, before you navigate away.",
      approval: "safe",
      auditEvent: "assistant.operation.program.packet_agent",
      auditNote: "This reads and summarises only. It changes no packet.",
      workflowId: "program-packet",
      prompt: "What packet or evidence work does this program need next?",
      promptLabel: "Check packet freshness in panel",
    }),
    context.packetSummary.recommendedReport
      ? quickLink("program-recommended-packet", "Open recommended packet", `/reports/${context.packetSummary.recommendedReport.id}`, {
          targetKind: "report",
          actionClass: "review_packet",
          priority: "primary",
          statusLabel: "Packet attention",
          reason: "This recommended packet is the strongest evidence this package currently has.",
          approval: "review",
          auditEvent: "assistant.operation.program.packet",
          auditNote: "Verify freshness, source drift, and packet provenance before release decisions.",
        })
      : null,
    context.operationsSummary.nextCommand
      ? quickLink("program-next-command", `Open ${context.operationsSummary.nextCommand.title}`, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "program",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Workspace command",
          reason: "The shared workspace queue currently has the clearest guidance for what should move around this package.",
          approval: "review",
          auditEvent: "assistant.operation.program.next_command",
          auditNote: "Keep program/package actions aligned with the shared workspace queue before changing records.",
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      ? quickLink("program-funding-record", "Open funding opportunities", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          priority: "secondary",
          statusLabel:
            (awardRecordCount ?? 0) > 0
              ? `${awardRecordCount} award record${awardRecordCount === 1 ? "" : "s"}`
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`
                : (programGapAmount ?? 0) > 0
                  ? `Gap ${formatCurrency(programGapAmount)}`
                  : (context.fundingSummary.pursueCount ?? 0) > 0
                    ? `${context.fundingSummary.pursueCount} pursue`
                    : "Funding linked",
          reason:
            (awardRecordCount ?? 0) > 0
              ? "Use the package funding section to record awarded dollars before relying on remaining gap math."
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? "Check program awards and their invoices in Grants before preparing the next reimbursement."
                : (programGapAmount ?? 0) > 0
                  ? "Compare the program's funding with the full project register before relying on the remaining gap."
                  : "Keep this package's grant status in the linked funding-opportunities section.",
          approval: "review",
          auditEvent: "assistant.operation.program.funding_record",
          auditNote: "Funding decisions should stay tied to this package before they ripple into the wider project or RTP record.",
        })
      : null,
    quickLink("program-record", "Open program record", `/programs/${context.program.id}`, {
      targetKind: "program",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Record open",
      reason: "Use the program record for the authoritative package record before changing funding or packet freshness.",
      approval: "safe",
      auditEvent: "assistant.operation.program.record",
      auditNote: "Navigation only. Funding and packet changes still happen inside the destination screen.",
    }),
  ]);
}

function buildScenarioOperations(context: ScenarioAssistantContext): AssistantQuickLink[] {
  return compactQuickLinks([
    quickLink("scenario-compare-agent", "Compare scenarios in panel", `/scenarios/${context.scenarioSet.id}`, {
      targetKind: "scenario_set",
      actionClass: "review_analysis",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: "Compares them here in Planner Agent, without moving you off this page.",
      approval: "safe",
      auditEvent: "assistant.operation.scenario.compare_agent",
      auditNote: "This reads and summarises only. It changes no scenario data.",
      workflowId: "scenario-compare",
      prompt: "Compare the ready alternatives against baseline and tell me what moved.",
      promptLabel: "Compare scenarios in panel",
    }),
    quickLink("scenario-record", "Open scenario set", `/scenarios/${context.scenarioSet.id}`, {
      targetKind: "scenario_set",
      actionClass: "review_analysis",
      priority: "primary",
      statusLabel: "Comparison review",
      reason: "Scenario assumptions and baseline pairing still need a person to review them before anything is claimed from them.",
      approval: "review",
      auditEvent: "assistant.operation.scenario.record",
      auditNote: "Check baseline pairing and assumptions before pushing scenario claims downstream.",
    }),
  ]);
}

function buildModelOperations(context: ModelAssistantContext): AssistantQuickLink[] {
  /**
   * The most recent run this planner could actually retry.
   *
   * BOTH CONDITIONS COME FROM WHAT THE ROUTE REFUSES, not from what reads well.
   * `record_stage_gate_hold` shipped an offer that required two mutually
   * exclusive conditions — a control no state could satisfy, whose reachability
   * test passed because the fixture described a board the product cannot build.
   * So: a relaunchable STATUS (never `succeeded`, which the route rejects with a
   * 400 and which is what stops a gate being re-rolled) and a WORKER-EXECUTED
   * engine (in-process engines get a 409).
   *
   * SINGULAR, deterministically the newest. A list of failed runs each with its
   * own approval is a wall, not a queue — and each one occupies the worker.
   */
  const relaunchableRun = context.recentModelRuns.find(
    (run) => isRelaunchableRunStatus(run.status) && isWorkerExecutedRunMode(run.engineKey)
  );

  return compactQuickLinks([
    relaunchableRun
      ? quickLink(
          "model-relaunch-failed-run",
          `Retry ${relaunchableRun.runTitle}`,
          `/models/${context.model.id}`,
          {
            targetKind: "model",
            actionClass: "review_controls",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: "Execute action",
            reason:
              `${relaunchableRun.runTitle} ended ${relaunchableRun.status} and can be re-queued to the ` +
              "modeling worker exactly as it was configured. Planner Agent cannot change the study area, " +
              "the engine or the zone resolution. A relaunch reruns the run a person set up, which is the " +
              "recovery once the reason it failed has been fixed.",
            approval: "approval_required",
            auditEvent: "assistant.operation.model.launch_model_run",
            auditNote:
              "Re-queues this existing run through the normal launch route, and the change is recorded in the activity log. It supplies no configuration of " +
              "its own, and it cannot relaunch a run that already succeeded, so it cannot re-roll a run " +
              "until its validation numbers land better.",
            executeAction: {
              kind: "launch_model_run",
              workspaceId: context.workspace.id,
              modelId: context.model.id,
              modelRunId: relaunchableRun.id,
              postActionWorkflowId: "model-readiness",
              postActionPrompt:
                "A model run was re-queued. Did it get further this time, and what does the result support?",
              postActionPromptLabel: "Review the relaunched run",
            },
          }
        )
      : null,
    /**
     * THE GUIDED FIRST RUN — an in-panel walkthrough, never a launch.
     *
     * Offered exactly when this model has NO recorded runs and the run tables
     * are readable (`schemaPending` false — an empty list behind a pending
     * migration is not evidence that nothing has run). The workflow it triggers
     * is the model-launch workflow, whose response becomes the guided
     * first-run walkthrough in that same zero-run state: it explains the study
     * area, engine, and zone geography choices in the launcher's own words and
     * links to the launcher.
     *
     * CREATION IS A RECORDED REFUSAL. `launch_model_run` is registered only for
     * re-queueing an EXISTING run; creating a NEW run (`POST /runs`) takes the
     * study area, the engine, and the zone geography in its body, and the
     * catalog's registration note refuses that shape deliberately — every
     * argument for the relaunch action depends on the agent supplying none of
     * those. So this quick link navigates and explains; the planner makes every
     * choice and presses launch themselves.
     */
    context.recentModelRuns.length === 0 && !context.schemaPending
      ? quickLink("model-first-run-guide", "Plan the first model run in panel", `/models/${context.model.id}`, {
          targetKind: "model",
          actionClass: "inspect_readiness",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "No runs yet",
          reason:
            "This model has no recorded runs. Planner Agent can walk through the study area, engine, and zone geography choices in the launcher's own words. You make each choice and launch it yourself.",
          approval: "safe",
          auditEvent: "assistant.operation.model.first_run_guide",
          auditNote: "This reads and explains only. It creates no run and launches nothing.",
          workflowId: laneWorkflow("model", "model-launch").workflowId,
          prompt: "Walk me through setting up and launching this model's first run.",
          promptLabel: "Plan the first model run in panel",
        })
      : null,
    quickLink("model-readiness-agent", "Check model readiness in panel", `/models/${context.model.id}`, {
      targetKind: "model",
      actionClass: "inspect_readiness",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: "Answers here in Planner Agent, before you open the full model page.",
      approval: "safe",
      auditEvent: "assistant.operation.model.readiness_agent",
      auditNote: "This reads and summarises only. It does not launch or change the model.",
      workflowId: "model-readiness",
      prompt: "Is this model ready for serious use, and what still needs work?",
      promptLabel: "Check model readiness in panel",
    }),
    quickLink("model-record", "Open model record", `/models/${context.model.id}`, {
      targetKind: "model",
      actionClass: "inspect_readiness",
      priority: "primary",
      statusLabel: "Readiness review",
      reason: "Model reuse or launch decisions should follow an explicit readiness and validation check.",
      approval: "review",
      auditEvent: "assistant.operation.model.record",
      auditNote: "Readiness and validation should be reviewed before launch or reuse.",
    }),
  ]);
}

function buildReportOperations(context: ReportAssistantContext): AssistantQuickLink[] {
  const reportTargetKind: AssistantQuickLink["targetKind"] = context.kind === "rtp_packet_report" ? "rtp_packet_report" : "report";
  const packetFreshness = getReportPacketFreshness({
    latestArtifactKind: context.report.latestArtifactKind,
    generatedAt: context.report.generatedAt,
    updatedAt: context.report.updatedAt,
  });
  const packetPosture = resolveRtpPacketWorkPostureFromFreshnessLabel(packetFreshness.label);
  const storedRtpPublicReviewSummary =
    context.kind === "rtp_packet_report"
      ? parseStoredRtpPublicReviewSummary({ sourceContext: context.sourceContext })
      : null;
  const rtpReleaseReviewSummary =
    context.kind === "rtp_packet_report" && storedRtpPublicReviewSummary
      ? buildRtpReleaseReviewSummary({
          packetFreshnessLabel: packetFreshness.label,
          publicReviewSummary: storedRtpPublicReviewSummary,
        })
      : null;
  const primaryPacketWorkflow =
    context.kind === "rtp_packet_report"
      ? packetPosture === "generate"
        ? {
            label: "Plan first RTP packet in panel",
            reason: "This RTP packet record still lacks its first generated artifact, so first-generation planning outranks release review.",
            workflowId: "rtp-packet-generate",
            prompt: "What does this RTP packet need before generating its first board packet artifact?",
            promptLabel: "Plan first RTP packet in panel",
          }
        : packetPosture === "refresh"
          ? {
              label: "Plan RTP packet refresh in panel",
              reason: "The RTP packet is stale against current cycle state, so refresh planning outranks release review.",
              workflowId: "rtp-packet-refresh",
              prompt: "What changed since the last RTP packet generation, and what should I verify before refreshing it?",
              promptLabel: "Plan RTP packet refresh in panel",
            }
          : rtpReleaseReviewSummary?.state === "review-loop-open"
            ? {
                label: "Close RTP review loop in panel",
                reason: rtpReleaseReviewSummary.detail,
                workflowId: "rtp-packet-release",
                prompt: "What is still open in this RTP packet's review loop, and what should close before release review is treated as settled?",
                promptLabel: "Close RTP review loop in panel",
              }
            : rtpReleaseReviewSummary?.state === "comment-basis-forming"
              ? {
                  label: "Check RTP comment basis in panel",
                  reason: rtpReleaseReviewSummary.detail,
                  workflowId: "rtp-packet-release",
                  prompt: "What comment-response basis is still missing from this RTP packet before release review is treated as settled?",
                  promptLabel: "Check RTP comment basis in panel",
                }
              : {
                  label: "Run RTP release check in panel",
                  reason: rtpReleaseReviewSummary?.detail ?? "The RTP packet is current enough that release review is the next step.",
                  workflowId: "rtp-packet-release",
                  prompt: "Is this RTP board packet ready for release review, and what still needs verification before release?",
                  promptLabel: "Run RTP release check in panel",
                }
      : {
          label: "Run release check in panel",
          reason: "Checks it here in Planner Agent, before you open the full report.",
          workflowId: "report-release",
          prompt: "Is this report ready for release review, and what still needs verification?",
          promptLabel: "Run release check in panel",
        };
  return compactQuickLinks([
    context.kind === "rtp_packet_report" && packetPosture !== "release"
      ? quickLink(
          packetPosture === "generate" ? "report-generate-artifact" : "report-refresh-artifact",
          packetPosture === "generate" ? "Generate RTP packet now" : "Refresh RTP packet now",
          `/reports/${context.report.id}`,
          {
            targetKind: reportTargetKind,
            actionClass: "review_packet",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: packetPosture === "generate" ? "Generate artifact" : "Refresh artifact",
            reason:
              packetPosture === "generate"
                ? "Uses the existing report generation route to create the first RTP packet artifact now, then returns a fresh in-panel review."
                : "Uses the existing report generation route to refresh the stale RTP packet now, then returns a fresh in-panel review.",
            approval: "review",
            auditEvent:
              packetPosture === "generate"
                ? "assistant.operation.report.generate_artifact"
                : "assistant.operation.report.refresh_artifact",
            auditNote:
              "This executes the existing report.generate route and keeps report auth, artifact provenance, and packet provenance intact.",
            executeAction: {
              kind: "generate_report_artifact",
              reportId: context.report.id,
              postActionWorkflowId: "rtp-packet-release",
              postActionPrompt: "Is this RTP board packet ready for release review, and what still needs verification before release?",
              postActionPromptLabel:
                packetPosture === "generate" ? "Review generated RTP packet" : "Review refreshed RTP packet",
            },
          }
        )
      : null,
    quickLink("report-release-agent", primaryPacketWorkflow.label, `/reports/${context.report.id}`, {
      targetKind: reportTargetKind,
      actionClass: "review_packet",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "In-panel action",
      reason: primaryPacketWorkflow.reason,
      approval: "safe",
      auditEvent: "assistant.operation.report.release_agent",
      auditNote: "This reads and summarises only. It does not publish or change the report.",
      workflowId: primaryPacketWorkflow.workflowId,
      prompt: primaryPacketWorkflow.prompt,
      promptLabel: primaryPacketWorkflow.promptLabel,
    }),
    quickLink("report-detail", context.kind === "rtp_packet_report" ? "Open RTP packet detail" : "Open report detail", `/reports/${context.report.id}`, {
      targetKind: reportTargetKind,
      actionClass: "review_packet",
      priority: "primary",
      statusLabel:
        context.kind === "rtp_packet_report"
          ? rtpReleaseReviewSummary?.label ?? packetFreshness.label
          : context.rtpCycle
            ? "RTP packet review"
            : "Packet review",
      reason: context.rtpCycle
        ? "The report itself is where you check cycle drift, where each figure came from, and the history of every generated file."
        : "The report itself is where you check where each figure came from, what has drifted, and the history of every generated file.",
      approval: "review",
      auditEvent: "assistant.operation.report.detail",
      auditNote: "Use report detail to inspect provenance, drift, and artifact history before sharing.",
    }),
    context.rtpCycle
      ? quickLink("report-rtp-cycle", `Open ${context.rtpCycle.title}`, `/rtp/${context.rtpCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_controls",
          priority: "secondary",
          statusLabel: "Cycle anchor",
          reason: "This report is tied to an RTP cycle, so the cycle record is the best cross-check for chapter and packet drift.",
          approval: "review",
          auditEvent: "assistant.operation.report.rtp_cycle",
          auditNote: "Use the RTP cycle as the authoritative source for chapter, portfolio, and board-packet context.",
        })
      : null,
    context.project
      ? quickLink("report-project", `Open ${context.project.name}`, `/projects/${context.project.id}#project-reporting`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "secondary",
          statusLabel: "Control-room trace",
          reason: "Project reporting remains the best cross-check when packet work needs delivery context.",
          approval: "review",
          auditEvent: "assistant.operation.report.project_anchor",
          auditNote: "Keep packet work tied back to the project control room and reporting lane.",
        })
      : null,
  ]);
}

function buildRunOperations(context: RunAssistantContext): AssistantQuickLink[] {
  return compactQuickLinks([
    quickLink(
      "run-brief-agent",
      context.baselineRun ? "Compare run in panel" : "Generate run brief",
      buildAnalysisHref(context.run.id, context.baselineRun?.id ?? null),
      {
        targetKind: "run",
        actionClass: "review_analysis",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason: context.baselineRun
          ? "Runs the grounded comparison read inside Planner Agent before you move into full Analysis Studio."
          : "Runs the grounded run brief inside Planner Agent without leaving the current screen.",
        approval: "safe",
        auditEvent: "assistant.operation.run.brief_agent",
        auditNote: "This reads and summarises only. It changes nothing about the run.",
        workflowId: context.baselineRun ? "run-compare" : "run-brief",
        prompt: context.baselineRun
          ? "Compare this run to baseline and tell me what changed."
          : "Give me a concise operator brief for this run.",
        promptLabel: context.baselineRun ? "Compare run in panel" : "Generate run brief",
      }
    ),
    quickLink(
      "run-analysis",
      context.baselineRun ? "Open Analysis Studio compare" : "Open Analysis Studio",
      buildAnalysisHref(context.run.id, context.baselineRun?.id ?? null),
      {
        targetKind: "analysis_studio",
        actionClass: "review_analysis",
        priority: "primary",
        statusLabel: context.baselineRun ? "Comparison ready" : "Run ready",
        reason: context.baselineRun
          ? "This run already has a baseline pair, so it is ready for a more defensible comparison read."
          : "This run is visible, but it still needs operator interpretation before it should shape decisions.",
        approval: "review",
        auditEvent: "assistant.operation.run.analysis",
        auditNote: "Inspect map settings, filters, and source quality before using the run in decisions.",
      }
    ),
  ]);
}

/**
 * An in-panel workflow trigger whose id PROVABLY resolves.
 *
 * `/api/assistant` gates every requested workflow through
 * `resolveAssistantWorkflowId`, which accepts an id only when the CATALOG lists
 * it for the context's kind — anything else silently falls back to a default
 * workflow. A quick link carrying a hand-typed id that drifted from the catalog
 * would therefore render, be clicked, and answer a different question than its
 * label promised, with nothing failing anywhere. Reading the id, prompt, and
 * label off the catalog action itself makes that drift unrepresentable: an id
 * the catalog does not know throws here, in the builder, where a test sees it.
 */
function laneWorkflow(kind: AssistantModuleLaneKind | "model", workflowId: string) {
  const action = getAssistantActions(kind).find((entry) => entry.id === workflowId);
  if (!action) {
    throw new Error(
      `Assistant operations offered workflow "${workflowId}" for kind "${kind}", but the catalog does not list it. The in-panel trigger would silently answer a different workflow.`
    );
  }
  return { workflowId: action.id, prompt: action.prompt, promptLabel: action.label };
}

/* ────────────────────────────────────────────────────────────────────────────
 * MODULE-LANE OPERATIONS — READS ONLY, BY DESIGN.
 *
 * None of these lanes carries an `executeAction`, and that is a phase
 * constraint, not an omission: this change adds grounding and navigation for
 * the seven module surfaces, and registering a write action is an eight-file
 * decision argued per action (see the catalog's refusal records). A quick link
 * here either NAVIGATES to the module surface or triggers an in-panel
 * read-and-summarise workflow. Guarded by
 * `assistant-module-lane-operations.test.ts`, which fails if any module-lane
 * link ever carries an `executeAction`.
 *
 * OFFER DISCIPLINE, inherited from the transit-refetch clause above: every
 * signal condition keys on a NON-NULL lane sub-summary. `null` means the read
 * FAILED (`context.ts` sets it for exactly that), and a failed read gets no
 * offer — silence plus the read-failure disclosure the response already
 * carries, never a link claiming pressure the copilot could not see.
 * ──────────────────────────────────────────────────────────────────────────── */

function buildGrantsLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "grants" ? context.moduleLane : null;
  const opportunities = lane?.opportunities ?? null;
  const workspaceId = context.workspace.id;
  const deadlineCount = opportunities ? opportunities.closingSoon + opportunities.overdueDecision : 0;
  /**
   * "Awards missing invoices" is the WORKSPACE summary's observation, not this
   * lane's: the grants lane counts awards but never reads the invoice register,
   * and the shared command queue already computes which project has committed
   * awards with no reimbursement packet started. Reuse it rather than
   * re-deriving a second version of the same judgement.
   */
  const reimbursementStartCommand = context.operationsSummary.commandQueue.find(
    (item) => item.key === "start-project-reimbursement-packets"
  );
  const primaryWorkflow =
    deadlineCount > 0 ? laneWorkflow("grants", "grants-decision-queue") : laneWorkflow("grants", "grants-brief");

  return compactQuickLinks([
    quickLink(
      "grants-lane-brief-agent",
      deadlineCount > 0 ? "Review grant decisions due in panel" : "Generate grants brief",
      "/grants",
      {
        targetKind: "grants",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          deadlineCount > 0
            ? "Opportunities are closing soon or already past their decision deadline, so the decision queue outranks a general brief."
            : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.grants.brief_agent",
        auditNote: "This reads and summarises only. It changes no funding record.",
        ...primaryWorkflow,
      }
    ),
    opportunities && deadlineCount > 0
      ? quickLink("grants-lane-deadlines", "Open closing funding windows", "/grants", {
          targetKind: "grants",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: `${opportunities.closingSoon} closing soon · ${opportunities.overdueDecision} overdue`,
          reason: `${opportunities.closingSoon} funding ${opportunities.closingSoon === 1 ? "window closes" : "windows close"} within ${FUNDING_CLOSING_SOON_WINDOW_DAYS} days and ${opportunities.overdueDecision} ${opportunities.overdueDecision === 1 ? "decision has" : "decisions have"} lapsed their recorded deadline.${opportunities.lead ? ` ${opportunities.lead.title} is the first deadline to reopen.` : ""}`,
          approval: "review",
          auditEvent: "assistant.operation.grants.deadlines",
          auditNote: "Navigation only. Pursue, monitor, and skip decisions still happen on the grants register.",
        })
      : null,
    workspaceId && reimbursementStartCommand?.targetProjectId
      ? quickLink(
          "grants-lane-award-invoicing",
          "Open uninvoiced awards",
          buildInvoicingHref({
            workspaceId,
            linkage: "unlinked",
            overdue: "all",
            projectId: reimbursementStartCommand.targetProjectId,
          }),
          {
            targetKind: "invoicing",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: "Awards without invoices",
            reason: `${reimbursementStartCommand.targetProjectName ?? "A project"} has committed award dollars recorded but no reimbursement invoicing started, so the award will sit unclaimed until the invoice trail opens.`,
            approval: "review",
            auditEvent: "assistant.operation.grants.award_invoicing",
            auditNote: "Navigation only. Opens the invoice register narrowed to unlinked invoices for the lead project.",
          }
        )
      : null,
    quickLink("grants-lane-surface", "Open grants register", "/grants", {
      targetKind: "grants",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Register open",
      reason: "Use the grants register for the full opportunity and award record.",
      approval: "safe",
      auditEvent: "assistant.operation.grants.surface",
      auditNote: "Navigation only. Any change still happens on the page it opens.",
    }),
  ]);
}

function buildInvoicingLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "invoicing" ? context.moduleLane : null;
  const reimbursements = lane?.reimbursements ?? null;
  const workspaceId = context.workspace.id;
  const unlinkedCount = reimbursements ? reimbursements.invoiceCount - reimbursements.linkedToAwardCount : 0;
  const outstandingCount = reimbursements ? reimbursements.submitted + reimbursements.approvedForPayment : 0;
  const primaryWorkflow =
    outstandingCount > 0
      ? laneWorkflow("invoicing", "invoicing-reimbursements")
      : laneWorkflow("invoicing", "invoicing-brief");

  return compactQuickLinks([
    quickLink(
      "invoicing-lane-brief-agent",
      outstandingCount > 0 ? "Review outstanding reimbursements in panel" : "Generate invoicing brief",
      buildInvoicingHref({ workspaceId, linkage: "all", overdue: "all" }),
      {
        targetKind: "invoicing",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          outstandingCount > 0
            ? `${outstandingCount} reimbursement invoice${outstandingCount === 1 ? " is" : "s are"} submitted or approved and not yet paid, so the outstanding queue outranks a general brief.`
            : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.invoicing.brief_agent",
        auditNote: "This reads and summarises only. It changes no invoice record.",
        ...primaryWorkflow,
      }
    ),
    workspaceId && reimbursements && unlinkedCount > 0
      ? quickLink(
          "invoicing-lane-unlinked",
          `Open ${unlinkedCount} unlinked invoice${unlinkedCount === 1 ? "" : "s"}`,
          buildInvoicingHref({ workspaceId, linkage: "unlinked", overdue: "all" }),
          {
            targetKind: "invoicing",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${unlinkedCount} unlinked`,
            reason:
              "Reimbursement invoices with no funding award attached cannot be reconciled against committed dollars, so the triage register narrowed to unlinked invoices is the honest place to start.",
            approval: "review",
            auditEvent: "assistant.operation.invoicing.unlinked",
            auditNote: "Navigation only. Opens the invoice register narrowed to invoices with no funding award linked.",
          }
        )
      : null,
    quickLink(
      "invoicing-lane-surface",
      "Open invoicing register",
      buildInvoicingHref({ workspaceId, linkage: "all", overdue: "all" }),
      {
        targetKind: "invoicing",
        actionClass: "open_surface",
        priority: "secondary",
        statusLabel: "Register open",
        reason: "Use the invoicing register for the full reimbursement and receivable record.",
        approval: "safe",
        auditEvent: "assistant.operation.invoicing.surface",
        auditNote: "Navigation only. Any change still happens on the page it opens.",
      }
    ),
  ]);
}

function buildEngagementLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "engagement" ? context.moduleLane : null;
  const campaigns = lane?.campaigns ?? null;
  const moderation = lane?.moderation ?? null;
  const moderationCount = moderation ? moderation.pending + moderation.flagged : 0;
  /**
   * The moderation link needs a campaign PAGE to land on and the lane summary
   * deliberately carries counts only, so the destination comes from the
   * workspace summary's own observation of the most recently updated active
   * campaign. When that observation is absent the register is the honest
   * fallback — never a guessed id.
   */
  const leadCampaign = context.operationsSummary.moduleObservations?.engagement?.leadActiveCampaign ?? null;
  const primaryWorkflow =
    moderationCount > 0
      ? laneWorkflow("engagement", "engagement-moderation")
      : laneWorkflow("engagement", "engagement-publication");

  return compactQuickLinks([
    quickLink(
      "engagement-lane-brief-agent",
      moderationCount > 0 ? "Review moderation queue in panel" : "Review publication state in panel",
      "/engagement",
      {
        targetKind: "engagement",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          moderationCount > 0
            ? "Public submissions are waiting on moderation, so the queue outranks a general brief."
            : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.engagement.brief_agent",
        auditNote: "This reads counts only. Submission text is not loaded, and no campaign changes.",
        ...primaryWorkflow,
      }
    ),
    campaigns && campaigns.publicOpen > 0 && moderation && moderationCount > 0
      ? quickLink(
          "engagement-lane-moderation",
          `Review ${moderationCount} waiting submission${moderationCount === 1 ? "" : "s"}`,
          leadCampaign ? `/engagement/${leadCampaign.id}` : "/engagement",
          {
            targetKind: "engagement",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${moderation.pending} pending · ${moderation.flagged} flagged`,
            reason: `${campaigns.publicOpen} campaign${campaigns.publicOpen === 1 ? " is" : "s are"} collecting public input right now while ${moderationCount} submission${moderationCount === 1 ? " waits" : "s wait"} in the moderation queue${leadCampaign ? `. ${leadCampaign.title} is the live campaign to open first` : ""}.`,
            approval: "review",
            auditEvent: "assistant.operation.engagement.moderation",
            auditNote: "Navigation only. Approving, flagging, or hiding a submission still happens in the campaign console.",
          }
        )
      : null,
    campaigns && campaigns.draft > 0
      ? quickLink(
          "engagement-lane-drafts",
          `Open ${campaigns.draft} staged campaign${campaigns.draft === 1 ? "" : "s"}`,
          "/engagement",
          {
            targetKind: "engagement",
            actionClass: "review_controls",
            priority: "secondary",
            statusLabel: `${campaigns.draft} draft${campaigns.draft === 1 ? "" : "s"}`,
            reason: `${campaigns.draft} campaign${campaigns.draft === 1 ? " is" : "s are"} staged as ${campaigns.draft === 1 ? "a draft" : "drafts"} and not collecting input yet. Each campaign's own page carries the guided publish flow when it is ready to go public.`,
            approval: "review",
            auditEvent: "assistant.operation.engagement.drafts",
            auditNote: "Navigation only. Publishing runs through the campaign page's own publish flow, never from here.",
          }
        )
      : null,
    quickLink("engagement-lane-surface", "Open engagement register", "/engagement", {
      targetKind: "engagement",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Register open",
      reason: "Use the engagement register for the full campaign list and publication record.",
      approval: "safe",
      auditEvent: "assistant.operation.engagement.surface",
      auditNote: "Navigation only. Any change still happens on the page it opens.",
    }),
  ]);
}

function buildSafetyLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "safety" ? context.moduleLane : null;
  const ingests = lane?.ingests ?? null;
  const latestFetchError =
    ingests?.latest && ingests.latest.status === "failed" ? ingests.latest.fetchError : null;
  const primaryWorkflow =
    lane?.severityMix != null ? laneWorkflow("safety", "safety-severity") : laneWorkflow("safety", "safety-brief");

  return compactQuickLinks([
    quickLink(
      "safety-lane-brief-agent",
      lane?.severityMix != null ? "Review severity mix in panel" : "Generate safety brief",
      "/safety",
      {
        targetKind: "safety",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          lane?.severityMix != null
            ? "A ready crash import has a countable severity mix, so the mix and its completeness caveat are the strongest read available."
            : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.safety.brief_agent",
        auditNote: "This reads and summarises only. It changes no crash data.",
        ...primaryWorkflow,
      }
    ),
    ingests && ingests.failed > 0
      ? quickLink(
          "safety-lane-failed-ingests",
          `Review ${ingests.failed} failed crash import${ingests.failed === 1 ? "" : "s"}`,
          "/safety",
          {
            targetKind: "safety",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${ingests.failed} failed`,
            reason: latestFetchError
              ? `The most recent import failed and the source reported: ${latestFetchError}. Until it is retried, coverage claims stop at the last ready import.`
              : `${ingests.failed} crash import${ingests.failed === 1 ? "" : "s"} failed, so coverage claims stop at the last ready import until ${ingests.failed === 1 ? "it is" : "they are"} retried.`,
            approval: "review",
            auditEvent: "assistant.operation.safety.failed_ingests",
            auditNote: "Navigation only. Retrying an import still happens on the safety page.",
          }
        )
      : null,
    quickLink("safety-lane-surface", "Open safety data", "/safety", {
      targetKind: "safety",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Surface open",
      reason: "Use the safety page for the full import history and coverage record.",
      approval: "safe",
      auditEvent: "assistant.operation.safety.surface",
      auditNote: "Navigation only. Any change still happens on the page it opens.",
    }),
  ]);
}

function buildAerialLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "aerial" ? context.moduleLane : null;
  const processing = lane?.processing ?? null;
  const packages = lane?.packages ?? null;
  const custodyPendingCount = processing ? processing.custodyPartial + processing.custodyNone : 0;
  const primaryWorkflow =
    (processing?.failed ?? 0) > 0 || custodyPendingCount > 0
      ? laneWorkflow("aerial", "aerial-jobs")
      : (packages?.ready ?? 0) > 0
        ? laneWorkflow("aerial", "aerial-packages")
        : laneWorkflow("aerial", "aerial-brief");

  return compactQuickLinks([
    quickLink(
      "aerial-lane-brief-agent",
      (processing?.failed ?? 0) > 0 || custodyPendingCount > 0
        ? "Review processing jobs in panel"
        : (packages?.ready ?? 0) > 0
          ? "Review package readiness in panel"
          : "Generate aerial brief",
      "/aerial",
      {
        targetKind: "aerial",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          (processing?.failed ?? 0) > 0 || custodyPendingCount > 0
            ? "Processing jobs have failed or hold incomplete artifact custody, so the job queue outranks a general brief."
            : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.aerial.brief_agent",
        auditNote: "This reads and summarises only. It changes no mission, job, or package.",
        ...primaryWorkflow,
      }
    ),
    packages && packages.ready > 0
      ? quickLink(
          "aerial-lane-ready-packages",
          `Review ${packages.ready} ready evidence package${packages.ready === 1 ? "" : "s"}`,
          "/aerial",
          {
            targetKind: "aerial",
            actionClass: "review_analysis",
            priority: "primary",
            statusLabel: `${packages.ready} ready`,
            reason: `${packages.ready} evidence package${packages.ready === 1 ? " has" : "s have"} cleared QA and ${packages.ready === 1 ? "is" : "are"} ready to review${packages.verificationReady > 0 ? `, ${packages.verificationReady} of them verification-ready` : ""}.`,
            approval: "review",
            auditEvent: "assistant.operation.aerial.ready_packages",
            auditNote: "Navigation only. Sharing or attaching a package still happens from the mission record.",
          }
        )
      : null,
    processing && custodyPendingCount > 0
      ? quickLink(
          "aerial-lane-custody",
          `Check artifact custody on ${custodyPendingCount} job${custodyPendingCount === 1 ? "" : "s"}`,
          "/aerial",
          {
            targetKind: "aerial",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${processing.custodyPartial} partial · ${processing.custodyNone} none`,
            reason:
              "Processing jobs finished without complete artifact custody, so the evidence they produced is not fully in OpenPlan's keeping yet. Each mission's record shows which artifacts are still outstanding.",
            approval: "review",
            auditEvent: "assistant.operation.aerial.custody",
            auditNote: "Navigation only. Custody follow-up runs from each mission's own record.",
          }
        )
      : null,
    quickLink("aerial-lane-surface", "Open aerial operations", "/aerial", {
      targetKind: "aerial",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Register open",
      reason: "Use the aerial register for the full mission, processing, and package record.",
      approval: "safe",
      auditEvent: "assistant.operation.aerial.surface",
      auditNote: "Navigation only. Any change still happens on the page it opens.",
    }),
  ]);
}

function buildKnowledgeBaseLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "knowledge_base" ? context.moduleLane : null;
  const documents = lane?.documents ?? null;
  const primaryWorkflow =
    (documents?.extractionFailed ?? 0) > 0
      ? laneWorkflow("knowledge_base", "knowledge-base-extraction")
      : laneWorkflow("knowledge_base", "knowledge-base-brief");

  return compactQuickLinks([
    quickLink(
      "knowledge-base-lane-brief-agent",
      (documents?.extractionFailed ?? 0) > 0 ? "Review extraction failures in panel" : "Generate knowledge base brief",
      "/knowledge-base",
      {
        targetKind: "knowledge_base",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          (documents?.extractionFailed ?? 0) > 0
            ? "Documents failed text extraction and cannot be retrieved from, so those failures outrank a general brief."
            : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.knowledge_base.brief_agent",
        auditNote: "This reads and summarises only. It changes no document.",
        ...primaryWorkflow,
      }
    ),
    documents && documents.extractionFailed > 0
      ? quickLink(
          "knowledge-base-lane-extraction-failures",
          `Review ${documents.extractionFailed} failed extraction${documents.extractionFailed === 1 ? "" : "s"}`,
          "/knowledge-base",
          {
            targetKind: "knowledge_base",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${documents.extractionFailed} failed`,
            reason: `${documents.extractionFailed} document${documents.extractionFailed === 1 ? "" : "s"} failed text extraction, so nothing can be retrieved from ${documents.extractionFailed === 1 ? "it" : "them"}. ${documents.extractionFailed === 1 ? "It is" : "They are"} invisible to every knowledge-base answer until re-uploaded or re-extracted.`,
            approval: "review",
            auditEvent: "assistant.operation.knowledge_base.extraction_failures",
            auditNote: "Navigation only. Re-uploading or re-extracting a document still happens on the knowledge base page.",
          }
        )
      : null,
    quickLink("knowledge-base-lane-surface", "Open knowledge base", "/knowledge-base", {
      targetKind: "knowledge_base",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Surface open",
      reason: "Use the knowledge base for the full document corpus and its project linkage.",
      approval: "safe",
      auditEvent: "assistant.operation.knowledge_base.surface",
      auditNote: "Navigation only. Any change still happens on the page it opens.",
    }),
  ]);
}

function buildDataHubLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const lane = context.moduleLane?.module === "data_hub" ? context.moduleLane : null;
  const datasets = lane?.datasets ?? null;
  const connectors = lane?.connectors ?? null;
  const refreshJobs = lane?.refreshJobs ?? null;
  const attentionCount = datasets ? datasets.stale + datasets.error : 0;
  const degradedConnectorCount = connectors ? connectors.degraded + connectors.offline : 0;
  const primaryWorkflow =
    (refreshJobs?.failed ?? 0) > 0
      ? laneWorkflow("data_hub", "data-hub-refresh")
      : degradedConnectorCount > 0
        ? laneWorkflow("data_hub", "data-hub-feeds")
        : laneWorkflow("data_hub", "data-hub-brief");

  return compactQuickLinks([
    quickLink(
      "data-hub-lane-brief-agent",
      (refreshJobs?.failed ?? 0) > 0
        ? "Review failed refresh jobs in panel"
        : degradedConnectorCount > 0
          ? "Review connector states in panel"
          : "Generate data hub brief",
      "/data-hub",
      {
        targetKind: "data_hub",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "In-panel action",
        reason:
          (refreshJobs?.failed ?? 0) > 0
            ? "Recent refresh jobs failed, so what did not refresh outranks a general brief."
            : degradedConnectorCount > 0
              ? "Connectors are degraded or offline, so their state outranks a general brief."
              : "Answers here in Planner Agent, without moving you off this page.",
        approval: "safe",
        auditEvent: "assistant.operation.data_hub.brief_agent",
        auditNote: "This reads and summarises only. It changes no dataset, connector, or feed.",
        ...primaryWorkflow,
      }
    ),
    datasets && attentionCount > 0
      ? quickLink(
          "data-hub-lane-stale-datasets",
          `Review ${attentionCount} dataset${attentionCount === 1 ? "" : "s"} needing refresh`,
          "/data-hub",
          {
            targetKind: "data_hub",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${datasets.stale} stale · ${datasets.error} error`,
            reason: `${attentionCount} dataset${attentionCount === 1 ? "'s own status says it is" : "s' own statuses say they are"} stale or erroring, so analyses drawing on ${attentionCount === 1 ? "it" : "them"} are working from data the hub itself no longer stands behind.`,
            approval: "review",
            auditEvent: "assistant.operation.data_hub.stale_datasets",
            auditNote: "Navigation only. Refreshing a dataset still happens on the data hub page.",
          }
        )
      : null,
    quickLink("data-hub-lane-surface", "Open data hub", "/data-hub", {
      targetKind: "data_hub",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Surface open",
      reason: "Use the data hub for the full dataset, connector, and transit feed record.",
      approval: "safe",
      auditEvent: "assistant.operation.data_hub.surface",
      auditNote: "Navigation only. Any change still happens on the page it opens.",
    }),
  ]);
}

function buildModuleLaneOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  switch (context.kind) {
    case "grants":
      return buildGrantsLaneOperations(context);
    case "invoicing":
      return buildInvoicingLaneOperations(context);
    case "engagement":
      return buildEngagementLaneOperations(context);
    case "safety":
      return buildSafetyLaneOperations(context);
    case "aerial":
      return buildAerialLaneOperations(context);
    case "knowledge_base":
      return buildKnowledgeBaseLaneOperations(context);
    case "data_hub":
      return buildDataHubLaneOperations(context);
    default:
      return buildWorkspaceOperations(context);
  }
}

export function buildAssistantOperations(context: AssistantContext): AssistantQuickLink[] {
  switch (context.kind) {
    case "project":
      return buildProjectOperations(context);
    case "rtp_registry":
      return buildRtpRegistryOperations(context);
    case "rtp_cycle":
      return buildRtpOperations(context);
    case "plan":
      return buildPlanOperations(context);
    case "program":
      return buildProgramOperations(context);
    case "scenario_set":
      return buildScenarioOperations(context);
    case "model":
      return buildModelOperations(context);
    case "report":
    case "rtp_packet_report":
      return buildReportOperations(context);
    case "run":
      return buildRunOperations(context);
    case "grants":
    case "invoicing":
    case "engagement":
    case "safety":
    case "aerial":
    case "knowledge_base":
    case "data_hub":
      return buildModuleLaneOperations(context);
    case "analysis_studio":
    case "workspace":
    default:
      return buildWorkspaceOperations(context);
  }
}
