import { fundingCommands } from "@/lib/assistant/workspace-queue";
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
import { isTimestampPast } from "@/lib/time/workspace-calendar";
import { describeFundingDeadlines, fundingClosing, isPendingFundingDecision } from "@/lib/operations/funding-decision-status";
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

export function buildAnalysisHref(runId: string, baselineRunId?: string | null): string {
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
      reason: `A grant still open is past its decision date.${leadOpportunityTitle ? ` ${leadOpportunityTitle} comes first.` : ""}`,
    };
  }

  if (nextCommand.key === "review-current-report-packets" && context.operationsSummary.counts.rtpFundingReviewPackets > 0) {
    const count = context.operationsSummary.counts.rtpFundingReviewPackets;
    return {
      label: nextCommand.moduleKey === "grants" ? "Open grants for RTP projects" : "Check RTP project funding",
      statusLabel: `${count} packet${count === 1 ? "" : "s"}`,
      reason:
        nextCommand.moduleKey === "grants"
          ? "The RTP packets are current, but grants for their projects still need work."
          : "The RTP packets are current, but funding for their projects still needs a check.",
    };
  }

  if (
    nextCommand.key === "advance-project-funding-decisions" &&
    context.operationsSummary.grantModelingSummary?.leadDecisionDetail
  ) {
    const modelingSummary = context.operationsSummary.grantModelingSummary;
    const decisionReadyCount = modelingSummary.breakdown.decisionReady;
    return {
      label: decisionReadyCount > 0 ? "Open grants ready to decide" : "Open lead grant decision",
      statusLabel: decisionReadyCount > 0 ? `${decisionReadyCount} ready to decide` : "Has model results",
      reason: modelingSummary.leadDecisionDetail ?? undefined,
    };
  }

  if (nextCommand.key === "advance-project-funding-decisions") {
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open lead grant decision",
      statusLabel: "Suggested next",
      reason: `A linked grant still needs a pursue or skip decision.${leadOpportunityTitle ? ` ${leadOpportunityTitle} comes first.` : ""}`,
    };
  }

  if (nextCommand.key === "funding-windows-closing") {
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open lead closing funding window",
      statusLabel: "Suggested next",
      reason: `A grant you are watching closes soon.${leadOpportunityTitle ? ` ${leadOpportunityTitle} comes first.` : ""}`,
    };
  }

  if (nextCommand.key === "record-awarded-funding") {
    const leadOpportunityTitle = nextCommand.targetOpportunityTitle ?? null;
    return {
      label: "Open lead awarded opportunity",
      statusLabel: "Suggested next",
      reason: `A grant is marked awarded, or has award documents, but has no award record.${leadOpportunityTitle ? ` ${leadOpportunityTitle} comes first.` : ""}`,
    };
  }

  return {
    label: `Open ${nextCommand.title}`,
    statusLabel: "Suggested next",
    reason: "This comes first in your workspace right now.",
  };
}

function buildWorkspaceOperations(context: WorkspaceAssistantContext): AssistantQuickLink[] {
  const {
    fundingAnchorCommand,
    fundingSourcingCommand,
    fundingDecisionCommand,
    fundingAwardRecordCommand,
    invoiceRelinkCommand,
    reimbursementStartCommand,
    reimbursementAdvanceCommand,
    fundingGapCommand,
  } = fundingCommands(context.operationsSummary);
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
    quickLink("workspace-brief-agent", "Summarize this workspace", "/dashboard", {
      targetKind: "workspace",
      actionClass: "review_controls",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "Answers here",
      approval: "safe",
      auditEvent: "assistant.operation.workspace.brief_agent",
      workflowId: "workspace-overview",
      prompt: "What needs doing next in this workspace?",
      promptLabel: "Summarize this workspace",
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
            reason: "The first project has grant records but no funding target.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_funding_profile",
            executeAction: {
              kind: "create_project_funding_profile",
              projectId: fundingAnchorCommand.targetProjectId,
              notes: "Planner Agent created this funding target record from the workspace funding queue. Add funding need and local match next.",
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A funding target record was created for the lead project from the workspace queue. What funding work should come next, and what still needs to be filled in?",
              postActionPromptLabel: "Review workspace funding",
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
            reason: "The first project has a funding target but no grants attached.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_funding_opportunity",
            executeAction: {
              kind: "create_funding_opportunity",
              projectId: fundingSourcingCommand.targetProjectId,
              title: `${fundingSourcingCommand.targetProjectName ?? "Project"} funding opportunity`,
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A lead workspace funding opportunity record was created from the sourcing list. What grant work should come next?",
              postActionPromptLabel: "Review workspace funding",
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
            reason: "This grant still needs a pursue or skip decision.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.advance_funding_opportunity",
            executeAction: {
              kind: "update_funding_opportunity_decision",
              opportunityId: fundingDecisionCommand.targetOpportunityId,
              decisionState: "pursue",
              postActionWorkflowId: "workspace-funding",
              postActionPrompt: "A lead funding opportunity was marked pursue from the workspace queue. What grant work should come next?",
              postActionPromptLabel: "Review workspace funding",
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
            reason: "One unlinked invoice may match an open award on the same project. Review eligibility, award terms and responsible approval before linking. This suggestion does not authorize a link.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.link_invoice_award",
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
            reason: "The first project has awards but no reimbursement packet.",
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_reimbursement_record",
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
            reason: "Reimbursement has started, but the invoices do not cover the awards yet.",
            approval: "review",
            auditEvent: "assistant.operation.workspace.open_reimbursement_lane",
          }
        )
      : null,
    reimbursementAdvanceCommand?.targetProjectId && context.workspace.id
      ? quickLink(
          "workspace-open-billing-reimbursement-triage",
          "Open linked invoices",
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
            reason: "Compare the invoices linked to this project's awards.",
            approval: "review",
            auditEvent: "assistant.operation.workspace.open_billing_reimbursement_triage",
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
            ? "Review missing funding targets"
            : context.operationsSummary.counts.projectFundingSourcingProjects > 0
              ? "Review projects with no grants"
              : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Review grant decisions"
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Review awarded funding records"
                  : invoiceRelinkCommand
                    ? "Review invoice award link"
                  : reimbursementStartCommand
                    ? "Review reimbursements to start"
                    : reimbursementAdvanceCommand
                      ? "Review reimbursements in progress"
            : "Review funding gaps",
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
                ? `${context.operationsSummary.counts.projectFundingSourcingProjects} with no grants`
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
              : `${context.operationsSummary.possibleGapProjectCount ? "At most " : ""}${context.operationsSummary.counts.projectFundingGapProjects} gap project${context.operationsSummary.counts.projectFundingGapProjects === 1 ? "" : "s"}`,
          reason:
            context.operationsSummary.counts.projectFundingNeedAnchorProjects > 0
              ? "Some projects have grants attached but no funding target."
              : context.operationsSummary.counts.projectFundingSourcingProjects > 0
                ? "Some projects have a funding target but no grants attached."
                : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Some projects have grants attached but none marked pursue."
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Some projects have a grant marked awarded, or with award documents, but no award record."
                  : invoiceRelinkCommand
                    ? "Some projects have possible invoice award links to review. Confirm eligibility, award terms and responsible approval before making a link."
                  : reimbursementStartCommand
                    ? "Some projects have awards but no reimbursement packet."
                    : reimbursementAdvanceCommand
                      ? "Some projects have started reimbursement, but their invoices do not cover the awards yet."
              : (context.operationsSummary.possibleGapProjectCount ?? 0) >= context.operationsSummary.counts.projectFundingGapProjects
                ? "Some projects may still have a funding gap."
                : "Some projects still have a funding gap.",
          approval: "safe",
          auditEvent: "assistant.operation.workspace.funding_agent",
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
              ? "Review missing funding targets"
              : context.operationsSummary.counts.projectFundingSourcingProjects > 0
                ? "Review projects with no grants"
                : context.operationsSummary.counts.projectFundingDecisionProjects > 0
                ? "Review grant decisions"
                : context.operationsSummary.counts.projectFundingAwardRecordProjects > 0
                  ? "Review awarded funding records"
                  : invoiceRelinkCommand
                    ? "Review invoice award link"
                  : reimbursementStartCommand
                    ? "Review reimbursements to start"
                    : reimbursementAdvanceCommand
                      ? "Review reimbursements in progress"
              : "Review funding gaps",
        }
        )
      : null,
    context.currentRun
      ? quickLink(
          "workspace-analysis",
          context.baselineRun ? "Compare in Corridor analysis" : "Open Corridor analysis",
          buildAnalysisHref(context.currentRun.id, context.baselineRun?.id ?? null),
          {
            targetKind: "analysis_studio",
            actionClass: "review_analysis",
            priority: "primary",
            statusLabel: context.baselineRun ? "Comparison ready" : "Run ready",
            reason: context.baselineRun
              ? "Compare this run with its baseline."
              : "Read this run before you use it.",
            approval: "review",
            auditEvent: "assistant.operation.workspace.analysis",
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
            reason:
              (staleTransitFeed.serviceDaysRemaining ?? 0) < 0
                ? `This feed's schedule ended on ${staleTransitFeed.serviceEndDate}. Planner Agent can fetch it again from the saved address.`
                : `This feed's schedule ends on ${staleTransitFeed.serviceEndDate}, in ${staleTransitFeed.serviceDaysRemaining} days. Planner Agent can fetch it again from the saved address.`,
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.refresh_gtfs_feed",
            executeAction: {
              kind: "refresh_gtfs_feed",
              workspaceId,
              gtfsFeedId: staleTransitFeed.id,
              postActionWorkflowId: "workspace-overview",
              postActionPrompt:
                "A transit feed was fetched again. Was the new version adopted, and what does the workspace's transit data cover now?",
              postActionPromptLabel: "Review transit feeds",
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
            reason: `${surveylessCampaign.title} is collecting public input and asks no survey questions yet. Planner Agent can draft one for you to read and publish, or delete.`,
            approval: "approval_required",
            auditEvent: "assistant.operation.workspace.create_survey_question_draft",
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
            "On the Models page, choose a study area, an engine and zones.",
          approval: "safe",
          auditEvent: "assistant.operation.workspace.first_model_run",
        })
      : null,
    context.recentProject
      ? quickLink("workspace-project", `Open ${context.recentProject.name}`, `/projects/${context.recentProject.id}`, {
          targetKind: "project",
          actionClass: "open_surface",
          priority: "secondary",
          statusLabel: "Most recent",
          reason: "This is the most recent project in your workspace.",
          approval: "safe",
          auditEvent: "assistant.operation.workspace.project",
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
  return lead && lead.hasSourceBackedIssuance === false && !isTimestampPast(fundingClosing(lead.closesAt), new Date())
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
      ? quickLink("project-review-funding-register", "Review funding opportunities", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project", actionClass: "review_controls", priority: "primary",
          statusLabel: "Unassessed",
          reason: "OpenPlan could not check every funding opportunity. Review the full list and award documents before deciding.",
          approval: "review", auditEvent: "assistant.operation.project.review_funding_register",
        })
      : null,
    opportunitiesAvailable && context.fundingSummary.opportunityCount === 0
      ? quickLink("project-create-funding-record", "Create first funding opportunity", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "No grants",
          reason:
            context.fundingSummary.fundingNeedAmount !== null
              ? "This project has a funding need but no grants attached."
              : "This project has no grants attached.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.create_funding_opportunity",
          executeAction: {
            kind: "create_funding_opportunity",
            projectId: context.project.id,
            title: `${context.project.name} funding opportunity`,
            postActionWorkflowId: "project-funding",
            postActionPrompt: "A funding opportunity record was created on this project. What should be filled in next before the project is truly grant-ready?",
            postActionPromptLabel: "Review project funding",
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
          reason: "This project has grants attached but no funding target, so its gap is unknown.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.create_funding_profile",
          executeAction: {
            kind: "create_project_funding_profile",
            projectId: context.project.id,
            notes: "Planner Agent created this funding target record. Add funding need and local match next.",
            postActionWorkflowId: "project-funding",
            postActionPrompt: "A funding target record was created for this project. What should be filled in next before this funding gap can be measured honestly?",
            postActionPromptLabel: "Review project funding",
          },
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0 && context.fundingSummary.activePursueCount === 0 && leadFundingOpportunity
      ? quickLink("project-advance-funding-opportunity", "Mark lead opportunity pursue", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: leadFundingOpportunity.status === "open" ? "Decision needed" : "Upcoming grant",
          reason: `Review ${leadFundingOpportunity.title} before deciding whether to pursue it. No other active pursuit is recorded.`,
          approval: "approval_required",
          auditEvent: "assistant.operation.project.advance_funding_opportunity",
          executeAction: {
            kind: "update_funding_opportunity_decision",
            opportunityId: leadFundingOpportunity.id,
            decisionState: "pursue",
            postActionWorkflowId: "project-funding",
            postActionPrompt: `The lead funding opportunity ${leadFundingOpportunity.title} was marked pursue. What should be reviewed next on this project's funding?`,
            postActionPromptLabel: "Review project funding",
          },
        })
      : null,
    (awardRecordCount ?? 0) > 0 && leadAwardOpportunity
      ? quickLink("project-record-awarded-funding", "Record awarded funding", `/projects/${context.project.id}#project-funding-opportunities`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Award record needed",
          reason: `${leadAwardOpportunity.title} is marked awarded or has documented issuance, but this project has no award record for it.`,
          approval: "review",
          auditEvent: "assistant.operation.project.record_awarded_funding",
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && exactInvoiceAwardRelink
      ? quickLink("project-link-invoice-award", "Review proposed invoice award link", `/projects/${context.project.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          reason: "This project has a suggested invoice award link. Verify eligibility and award terms and obtain responsible human approval before linking. The suggestion does not authorize a link.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.link_invoice_award",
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
          reason: "This project has awards not yet invoiced and no reimbursement packet.",
          approval: "approval_required",
          auditEvent: "assistant.operation.project.create_reimbursement_record",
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
      ? quickLink("project-reimbursement-lane", reimbursementPacketCount > 0 ? "Open reimbursement invoices" : "Open invoices", `/projects/${context.project.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`,
          reason:
            reimbursementPacketCount > 0
              ? "Reimbursement has started, but the invoices do not cover the awards yet."
              : "Part of this project's awards has no linked invoice.",
          approval: "review",
          auditEvent: "assistant.operation.project.reimbursement_lane",
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      ? quickLink(
          "project-funding-agent",
          (context.fundingSummary.closingSoonCount ?? 0) > 0
            ? "Check funding deadlines"
            : (awardRecordCount ?? 0) > 0
              ? "Check awarded funding records"
              : exactInvoiceAwardRelink
                ? "Check invoice award link"
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? "Check reimbursement status"
                : "Check funding",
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
                    ? `Gap ${context.fundingSummary.gapAtMost ? "at most " : ""}${formatCurrency(projectGapAmount)}`
                    : `${context.fundingSummary.opportunityCount} linked`,
          reason:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? `This project has funding deadlines coming up.${comparisonEvidenceReason}`
              : (awardRecordCount ?? 0) > 0
                ? `This project has a grant to turn into an award record.${comparisonEvidenceReason}`
                : exactInvoiceAwardRelink
                  ? `This project has a suggested invoice award link to review. Verify eligibility and award terms and obtain responsible human approval before linking.${comparisonEvidenceReason}`
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? `Part of this project's awards is not invoiced yet.${comparisonEvidenceReason}`
                  : (projectGapAmount ?? 0) > 0
                    ? `Awards and grants being pursued ${context.fundingSummary.gapAtMost ? "may" : "do"} not cover this project's funding need.${comparisonEvidenceReason}`
                    : `Grants are linked to this project.${comparisonEvidenceReason}`,
          approval: "review",
          auditEvent: "assistant.operation.project.funding_agent",
          workflowId: "project-funding",
          prompt: "What funding opportunities, award records, reimbursements, or funding gaps need action on this project right now?",
          promptLabel:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? "Check funding deadlines"
              : (awardRecordCount ?? 0) > 0
                ? "Check awarded funding records"
                : exactInvoiceAwardRelink
                  ? "Check invoice award link"
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? "Check reimbursement status"
                  : "Check funding",
        }
      )
    : null,
    quickLink("project-blockers-agent", "Check blockers", `/projects/${context.project.id}`, {
      targetKind: "project",
      actionClass: "review_controls",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "Answers here",
      approval: "safe",
      auditEvent: "assistant.operation.project.blockers_agent",
      workflowId: "project-blockers",
      prompt: "What is blocking this project right now?",
      promptLabel: "Check blockers",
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
          statusLabel: "No decision recorded",
          reason: `${context.stageGateSummary.nextGate.name} has no recorded decision, and none of its required evidence is recorded as closed. Only a person can record the pass that clears a hold.`,
          approval: "approval_required",
          auditEvent: "assistant.operation.project.record_stage_gate_hold",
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
            postActionPromptLabel: "Review stage gates",
          },
        })
      : null,
    context.stageGateSummary.blockedGate
      ? quickLink("project-governance", "Open stage gates", `/projects/${context.project.id}#project-governance`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "On hold",
          reason: "A stage gate is on hold.",
          approval: "review",
          auditEvent: "assistant.operation.project.governance",
        })
      : quickLink("project-controls", "Open project controls", `/projects/${context.project.id}#project-milestones`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Project records",
          reason: "Check milestones, submittals and invoices.",
          approval: "review",
          auditEvent: "assistant.operation.project.controls",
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
                  ? `Gap ${context.fundingSummary.gapAtMost ? "at most " : ""}${formatCurrency(projectGapAmount)}`
                  : (context.fundingSummary.pursueCount ?? 0) > 0
                    ? `${context.fundingSummary.pursueCount} pursue`
                    : "Funding linked",
          reason:
            (awardRecordCount ?? 0) > 0
              ? `Record the award before relying on the remaining gap.${comparisonEvidenceReason}`
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? `Invoice the awards that are not invoiced yet.${comparisonEvidenceReason}`
                : (projectGapAmount ?? 0) > 0
                  ? `Find funding for the remaining gap.${comparisonEvidenceReason}`
                  : `See the grants attached to this project.${comparisonEvidenceReason}`,
          approval: "review",
          auditEvent: "assistant.operation.project.funding_record",
        })
      : null,
    context.counts.overlayReadyDatasets > 0 || context.counts.recentRuns > 0
      ? quickLink("project-reporting", "Open reports and analysis", `/projects/${context.project.id}#project-reporting`, {
          targetKind: "project",
          actionClass: "review_analysis",
          priority: "secondary",
          statusLabel: "Data or runs on record",
          reason: "This project has linked data or analysis runs to report on.",
          approval: "review",
          auditEvent: "assistant.operation.project.reporting",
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
          label: "Plan first RTP packets",
          reason: "Some RTP cycles have no board packet.",
          workflowId: "rtp-registry-generate",
          prompt: "Which RTP cycles still need a first board packet, and where should I start?",
          promptLabel: "Plan first RTP packets",
        }
      : registryPosture === "refresh"
        ? {
            label: "Plan board packet updates",
            reason: "Some board packets are out of date.",
            workflowId: "rtp-registry-refresh",
            prompt: "Which RTP packets are stale across the registry, and what should I refresh first?",
            promptLabel: "Plan board packet updates",
          }
        : {
            label: "Review board packets for release",
            reason: "Every board packet is current.",
            workflowId: "rtp-registry-release",
            prompt: "Which RTP packet is most ready for release review right now, and what should I verify before release?",
            promptLabel: "Review board packets for release",
          };
  return compactQuickLinks([
    context.recommendedCycle?.packetFreshnessLabel === PACKET_FRESHNESS_LABELS.NO_PACKET && context.recommendedCycle.packetReportCount === 0
      ? quickLink("rtp-registry-create-first-packet", `Create first packet for ${context.recommendedCycle.title}`, `/rtp/${context.recommendedCycle.id}`, {
          targetKind: "rtp_registry",
          actionClass: "review_packet",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "No packet",
          reason:
            "This RTP cycle has no board packet. This creates one and its first file.",
          approval: "review",
          auditEvent: "assistant.operation.rtp_registry.create_first_packet",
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
      statusLabel: "Answers here",
      reason: primaryRegistryWorkflow.reason,
      approval: "safe",
      auditEvent: "assistant.operation.rtp_registry.brief_agent",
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
          reason: "This RTP cycle comes first for board packet work.",
          approval: "review",
          auditEvent: "assistant.operation.rtp_registry.cycle",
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
              : "This comes first in your workspace right now.",
          approval: "review",
          auditEvent: "assistant.operation.rtp_registry.next_command",
        })
      : null,
    quickLink("rtp-registry-surface", "Open RTP cycles", "/rtp", {
      targetKind: "rtp_registry",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every RTP cycle.",
      approval: "safe",
      auditEvent: "assistant.operation.rtp_registry.surface",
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
          label: "Plan first RTP packet",
          reason: "This cycle has no finished board packet.",
          workflowId: "rtp-packet-generate",
          prompt: "What does this RTP cycle need before creating its first board packet?",
          promptLabel: "Plan first RTP packet",
        }
      : cyclePosture === "refresh"
        ? {
            label: "Plan RTP refresh",
            reason: "The board packet is out of date.",
            workflowId: "rtp-packet-refresh",
            prompt: "What changed in this RTP cycle, and what should I verify before refreshing its board packet?",
            promptLabel: "Plan RTP refresh",
          }
        : {
            label: "Run RTP release review",
            reason: "The board packet is current.",
            workflowId: "rtp-packet-release",
            prompt: "Is this RTP cycle's current board packet ready for release review, and what should I verify first?",
            promptLabel: "Run RTP release review",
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
      ? quickLink("rtp-scaffold-horizon-bands", "Create horizon periods for this plan", `/rtp/${context.rtpCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "From the plan's years",
          reason:
            `This plan declares a ${context.rtpCycle.horizonStartYear}–${context.rtpCycle.horizonEndYear} horizon but has no periods. ` +
            "This adds them from those years, and you can edit every one.",
          approval: "approval_required",
          auditEvent: "assistant.operation.rtp.scaffold_horizon_bands",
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
      ? quickLink("rtp-create-first-packet", "Create first RTP packet", `/rtp/${context.rtpCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_packet",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "No packet",
          reason:
            "This cycle has no board packet. This creates one and its first file.",
          approval: "review",
          auditEvent: "assistant.operation.rtp.create_first_packet",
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
      statusLabel: "Answers here",
      reason: primaryCycleWorkflow.reason,
      approval: "safe",
      auditEvent: "assistant.operation.rtp.brief_agent",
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
          reason: "Review this packet first for this cycle.",
          approval: "review",
          auditEvent: "assistant.operation.rtp.packet",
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
              : "This comes first in your workspace right now.",
          approval: "review",
          auditEvent: "assistant.operation.rtp.next_command",
        })
      : null,
    quickLink("rtp-record", "Open RTP cycle", `/rtp/${context.rtpCycle.id}`, {
      targetKind: "rtp_cycle",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "RTP cycle",
      reason: "See this cycle's chapters, projects, engagement and adoption.",
      approval: "safe",
      auditEvent: "assistant.operation.rtp.record",
    }),
  ]);
}

function buildPlanOperations(context: PlanAssistantContext): AssistantQuickLink[] {
  return compactQuickLinks([
    quickLink("plan-gaps-agent", "Check plan gaps", `/plans/${context.plan.id}`, {
      targetKind: "plan",
      actionClass: "inspect_readiness",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "Answers here",
      approval: "safe",
      auditEvent: "assistant.operation.plan.gaps_agent",
      workflowId: "plan-gaps",
      prompt: "What is this plan still missing, and what should I fix next?",
      promptLabel: "Check plan gaps",
    }),
    context.operationsSummary.nextCommand
      ? quickLink("plan-next-command", `Open ${context.operationsSummary.nextCommand.title}`, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "plan",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Suggested next",
          reason: "This comes first in your workspace right now.",
          approval: "review",
          auditEvent: "assistant.operation.plan.next_command",
        })
      : null,
    quickLink("plan-record", "Open plan record", `/plans/${context.plan.id}`, {
      targetKind: "plan",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See the full plan.",
      approval: "safe",
      auditEvent: "assistant.operation.plan.record",
    }),
    context.project
      ? quickLink("plan-project", `Open ${context.project.name}`, `/projects/${context.project.id}`, {
          targetKind: "project",
          actionClass: "open_surface",
          priority: "supporting",
          statusLabel: "Linked project",
          reason: "See the status of the project this plan belongs to.",
          approval: "safe",
          auditEvent: "assistant.operation.plan.project_anchor",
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
      ? quickLink("program-review-funding-register", "Review funding opportunities", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program", actionClass: "review_controls", priority: "primary",
          statusLabel: "Unassessed",
          reason: "OpenPlan could not check every funding opportunity. Review the full list and award documents before deciding.",
          approval: "review", auditEvent: "assistant.operation.program.review_funding_register",
        })
      : null,
    opportunitiesAvailable && context.fundingSummary.opportunityCount === 0
      ? quickLink("program-create-funding-record", "Create first funding opportunity", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "No grants",
          reason:
            context.fundingSummary.fundingNeedAmount !== null
              ? "The linked project has a funding need but no grants attached."
              : "This program has no grants attached.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.create_funding_opportunity",
          executeAction: {
            kind: "create_funding_opportunity",
            programId: context.program.id,
            projectId: context.project?.id,
            title: `${context.program.title} funding opportunity`,
            postActionWorkflowId: "program-funding",
            postActionPrompt: "A funding opportunity record was created. What fields should be filled next before this package is grant-ready?",
            postActionPromptLabel: "Review funding",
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
          reason: "The linked project has no funding target, so its gap is unknown.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.create_funding_profile",
          executeAction: {
            kind: "create_project_funding_profile",
            projectId: context.project.id,
            notes: `Planner Agent created this funding target record from ${context.program.title}. Add funding need and local match next.`,
            postActionWorkflowId: "program-funding",
            postActionPrompt: "A funding target record was created for this package's project. What should be filled in next before the funding gap can be measured honestly?",
            postActionPromptLabel: "Review program funding",
          },
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0 && context.fundingSummary.activePursueCount === 0 && leadFundingOpportunity
      ? quickLink("program-advance-funding-opportunity", "Mark lead opportunity pursue", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: leadFundingOpportunity.status === "open" ? "Decision needed" : "Upcoming grant",
          reason: `Review ${leadFundingOpportunity.title} before deciding whether to pursue it. No other active pursuit is recorded.`,
          approval: "approval_required",
          auditEvent: "assistant.operation.program.advance_funding_opportunity",
          executeAction: {
            kind: "update_funding_opportunity_decision",
            opportunityId: leadFundingOpportunity.id,
            decisionState: "pursue",
            postActionWorkflowId: "program-funding",
            postActionPrompt: `The lead funding opportunity ${leadFundingOpportunity.title} was marked pursue. What should be reviewed next on this package's funding?`,
            postActionPromptLabel: "Review program funding",
          },
        })
      : null,
    (awardRecordCount ?? 0) > 0 && leadAwardOpportunity
      ? quickLink("program-record-awarded-funding", "Record awarded funding", `/programs/${context.program.id}#program-funding-opportunities`, {
          targetKind: "program",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Award record needed",
          reason: `${leadAwardOpportunity.title} is marked awarded or has documented issuance, but this program has no award record for it.`,
          approval: "review",
          auditEvent: "assistant.operation.program.record_awarded_funding",
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && exactInvoiceAwardRelink && projectForAwards
      ? quickLink("program-link-invoice-award", "Review proposed invoice award link", `/projects/${projectForAwards.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          executionMode: "future_agent_action",
          priority: "primary",
          reason: "The linked project has a suggested invoice award link. Verify eligibility and award terms and obtain responsible human approval before linking. The suggestion does not authorize a link.",
          approval: "approval_required",
          auditEvent: "assistant.operation.program.link_invoice_award",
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
        })
      : null,
    awardRecordCount === 0 && awardCount > 0 && projectForAwards
      ? quickLink("program-reimbursement-lane", (reimbursementPacketCount ?? 0) > 0 ? "Open reimbursement invoices" : "Open invoices", `/projects/${projectForAwards.id}#project-invoices`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: (uninvoicedAwardAmount ?? 0) > 0
            ? `Uninvoiced ${formatCurrency(uninvoicedAwardAmount ?? 0)}`
            : "Review project invoices",
          reason:
            !exactInvoiceAwardRelink
              ? "Program award records do not establish a unique project invoice award link. Review the invoices without preselecting a pair."
              : (reimbursementPacketCount ?? 0) > 0
              ? "Reimbursement has started, but the invoices do not cover the awards yet."
              : "Review the proposed link against the award and the invoice before making any change.",
          approval: "review",
          auditEvent: "assistant.operation.program.reimbursement_lane",
        })
      : null,
    opportunitiesAvailable && (context.fundingSummary.opportunityCount ?? 0) > 0
      ? quickLink(
        "program-funding-agent",
          (context.fundingSummary.closingSoonCount ?? 0) > 0
            ? "Check funding deadlines"
            : (awardRecordCount ?? 0) > 0
              ? "Check awarded funding records"
              : exactInvoiceAwardRelink
                ? "Check invoice award link"
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? "Check reimbursement status"
                : "Check funding",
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
                    ? `Gap ${context.fundingSummary.gapAtMost ? "at most " : ""}${formatCurrency(programGapAmount)}`
                    : `${context.fundingSummary.opportunityCount} linked`,
          reason:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? "This program has funding deadlines coming up."
              : (awardRecordCount ?? 0) > 0
                ? "This program has a grant to turn into an award record."
                : exactInvoiceAwardRelink
                  ? "The linked project has a suggested invoice award link to review. Verify eligibility and award terms and obtain responsible human approval before linking."
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? "Some program awards remain uninvoiced. Review each award and its invoices in Grants."
                  : (programGapAmount ?? 0) > 0
                    ? `This program's awards and expected funding ${context.fundingSummary.gapAtMost ? "may" : "do"} not cover the recorded project need. Check other funding on the project.`
                    : "Grants are linked to this program.",
          approval: "review",
          auditEvent: "assistant.operation.program.funding_agent",
          workflowId: "program-funding",
          prompt: "Which funding opportunities, award records, reimbursements, or funding gaps tied to this package need action next, and why?",
          promptLabel:
            (context.fundingSummary.closingSoonCount ?? 0) > 0
              ? "Check funding deadlines"
              : (awardRecordCount ?? 0) > 0
                ? "Check awarded funding records"
                : exactInvoiceAwardRelink
                  ? "Check invoice award link"
                : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                  ? "Check reimbursement status"
                  : "Check funding",
        }
      )
      : null,
    quickLink("program-packet-agent", "Check packet freshness", `/programs/${context.program.id}`, {
      targetKind: "program",
      actionClass: "review_packet",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "Answers here",
      approval: "safe",
      auditEvent: "assistant.operation.program.packet_agent",
      workflowId: "program-packet",
      prompt: "What packet or evidence work does this program need next?",
      promptLabel: "Check packet freshness",
    }),
    context.packetSummary.recommendedReport
      ? quickLink("program-recommended-packet", "Open recommended packet", `/reports/${context.packetSummary.recommendedReport.id}`, {
          targetKind: "report",
          actionClass: "review_packet",
          priority: "primary",
          statusLabel: "Check this packet",
          reason: "Review this packet first for this program.",
          approval: "review",
          auditEvent: "assistant.operation.program.packet",
        })
      : null,
    context.operationsSummary.nextCommand
      ? quickLink("program-next-command", `Open ${context.operationsSummary.nextCommand.title}`, resolveWorkspaceCommandHref(context.operationsSummary.nextCommand), {
          targetKind: "program",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: "Suggested next",
          reason: "This comes first in your workspace right now.",
          approval: "review",
          auditEvent: "assistant.operation.program.next_command",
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
                  ? `Gap ${context.fundingSummary.gapAtMost ? "at most " : ""}${formatCurrency(programGapAmount)}`
                  : (context.fundingSummary.pursueCount ?? 0) > 0
                    ? `${context.fundingSummary.pursueCount} pursue`
                    : "Funding linked",
          reason:
            (awardRecordCount ?? 0) > 0
              ? "Record the award before relying on the remaining gap."
              : awardCount > 0 && (uninvoicedAwardAmount ?? 0) > 0
                ? "Check program awards and their invoices in Grants before preparing the next reimbursement."
                : (programGapAmount ?? 0) > 0
                  ? "Check other funding on the project before relying on the remaining gap."
                  : "See the grants attached to this program.",
          approval: "review",
          auditEvent: "assistant.operation.program.funding_record",
        })
      : null,
    quickLink("program-record", "Open program record", `/programs/${context.program.id}`, {
      targetKind: "program",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See the full program.",
      approval: "safe",
      auditEvent: "assistant.operation.program.record",
    }),
  ]);
}

function buildScenarioOperations(context: ScenarioAssistantContext): AssistantQuickLink[] {
  return compactQuickLinks([
    quickLink("scenario-compare-agent", "Compare scenarios", `/scenarios/${context.scenarioSet.id}`, {
      targetKind: "scenario_set",
      actionClass: "review_analysis",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "Answers here",
      approval: "safe",
      auditEvent: "assistant.operation.scenario.compare_agent",
      workflowId: "scenario-compare",
      prompt: "Compare the ready alternatives against baseline and tell me what moved.",
      promptLabel: "Compare scenarios",
    }),
    quickLink("scenario-record", "Open scenario set", `/scenarios/${context.scenarioSet.id}`, {
      targetKind: "scenario_set",
      actionClass: "review_analysis",
      priority: "primary",
      statusLabel: "Comparison review",
      reason: "Check the assumptions and baseline before using a comparison.",
      approval: "review",
      auditEvent: "assistant.operation.scenario.record",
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
            reason:
              `${relaunchableRun.runTitle} ended ${relaunchableRun.status}. This runs it again with the same setup. Fix what made it fail first.`,
            approval: "approval_required",
            auditEvent: "assistant.operation.model.launch_model_run",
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
      ? quickLink("model-first-run-guide", "Plan the first model run", `/models/${context.model.id}`, {
          targetKind: "model",
          actionClass: "inspect_readiness",
          executionMode: "future_agent_action",
          priority: "primary",
          statusLabel: "No runs yet",
          reason:
            "Planner Agent explains the study area, engine and zone choices. You choose and launch.",
          approval: "safe",
          auditEvent: "assistant.operation.model.first_run_guide",
          workflowId: laneWorkflow("model", "model-launch").workflowId,
          prompt: "Walk me through setting up and launching this model's first run.",
          promptLabel: "Plan the first model run",
        })
      : null,
    quickLink("model-readiness-agent", "Check model readiness", `/models/${context.model.id}`, {
      targetKind: "model",
      actionClass: "inspect_readiness",
      executionMode: "future_agent_action",
      priority: "primary",
      statusLabel: "Answers here",
      approval: "safe",
      auditEvent: "assistant.operation.model.readiness_agent",
      workflowId: "model-readiness",
      prompt: "Is this model ready for serious use, and what still needs work?",
      promptLabel: "Check model readiness",
    }),
    quickLink("model-record", "Open model record", `/models/${context.model.id}`, {
      targetKind: "model",
      actionClass: "inspect_readiness",
      priority: "primary",
      statusLabel: "Page",
      reason: "Check setup and validation before you use or run this model.",
      approval: "review",
      auditEvent: "assistant.operation.model.record",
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
            label: "Plan first RTP packet",
            reason: "No file has been generated yet.",
            workflowId: "rtp-packet-generate",
            prompt: "What does this RTP packet need before generating its first board packet artifact?",
            promptLabel: "Plan first RTP packet",
          }
        : packetPosture === "refresh"
          ? {
              label: "Plan RTP packet refresh",
              reason: "The packet is out of date.",
              workflowId: "rtp-packet-refresh",
              prompt: "What changed since the last RTP packet generation, and what should I verify before refreshing it?",
              promptLabel: "Plan RTP packet refresh",
            }
          : rtpReleaseReviewSummary?.state === "review-loop-open"
            ? {
                label: "Finish the public review",
                reason: rtpReleaseReviewSummary.detail,
                workflowId: "rtp-packet-release",
                prompt: "What is still open in this RTP packet's review loop, and what should close before release review is treated as settled?",
                promptLabel: "Finish the public review",
              }
            : rtpReleaseReviewSummary?.state === "comment-basis-forming"
              ? {
                  label: "Check comment responses",
                  reason: rtpReleaseReviewSummary.detail,
                  workflowId: "rtp-packet-release",
                  prompt: "What comment-response basis is still missing from this RTP packet before release review is treated as settled?",
                  promptLabel: "Check comment responses",
                }
              : {
                  label: "Run RTP release check",
                  reason: rtpReleaseReviewSummary?.detail ?? "The packet is current. Review it before release.",
                  workflowId: "rtp-packet-release",
                  prompt: "Is this RTP board packet ready for release review, and what still needs verification before release?",
                  promptLabel: "Run RTP release check",
                }
      : {
          label: "Run release check",
          reason: "Check this report before you share it.",
          workflowId: "report-release",
          prompt: "Is this report ready for release review, and what still needs verification?",
          promptLabel: "Run release check",
        };
  return compactQuickLinks([
    context.kind === "rtp_packet_report" && packetPosture !== "release"
      ? quickLink(
          packetPosture === "generate" ? "report-generate-artifact" : "report-refresh-artifact",
          packetPosture === "generate" ? "Create RTP packet file" : "Update RTP packet file",
          `/reports/${context.report.id}`,
          {
            targetKind: reportTargetKind,
            actionClass: "review_packet",
            executionMode: "future_agent_action",
            priority: "primary",
            statusLabel: packetPosture === "generate" ? "No packet file" : "Out of date",
            reason:
              packetPosture === "generate"
                ? "This packet has no file yet."
                : "The packet file is older than its records.",
            approval: "review",
            auditEvent:
              packetPosture === "generate"
                ? "assistant.operation.report.generate_artifact"
                : "assistant.operation.report.refresh_artifact",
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
      statusLabel: "Answers here",
      reason: primaryPacketWorkflow.reason,
      approval: "safe",
      auditEvent: "assistant.operation.report.release_agent",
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
      reason: "See what changed, the source of each figure and past files.",
      approval: "review",
      auditEvent: "assistant.operation.report.detail",
    }),
    context.rtpCycle
      ? quickLink("report-rtp-cycle", `Open ${context.rtpCycle.title}`, `/rtp/${context.rtpCycle.id}`, {
          targetKind: "rtp_cycle",
          actionClass: "review_controls",
          priority: "secondary",
          statusLabel: "RTP cycle",
          reason: "See the cycle this report belongs to.",
          approval: "review",
          auditEvent: "assistant.operation.report.rtp_cycle",
        })
      : null,
    context.project
      ? quickLink("report-project", `Open ${context.project.name}`, `/projects/${context.project.id}#project-reporting`, {
          targetKind: "project",
          actionClass: "review_controls",
          priority: "secondary",
          statusLabel: "Linked project",
          reason: "See the project this report belongs to.",
          approval: "review",
          auditEvent: "assistant.operation.report.project_anchor",
        })
      : null,
  ]);
}

function buildRunOperations(context: RunAssistantContext): AssistantQuickLink[] {
  return compactQuickLinks([
    quickLink(
      "run-brief-agent",
      context.baselineRun ? "Compare run" : "Summarize this run",
      buildAnalysisHref(context.run.id, context.baselineRun?.id ?? null),
      {
        targetKind: "run",
        actionClass: "review_analysis",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        approval: "safe",
        auditEvent: "assistant.operation.run.brief_agent",
        workflowId: context.baselineRun ? "run-compare" : "run-brief",
        prompt: context.baselineRun
          ? "Compare this run to baseline and tell me what changed."
          : "What does this run show?",
        promptLabel: context.baselineRun ? "Compare run" : "Summarize this run",
      }
    ),
    quickLink(
      "run-analysis",
      context.baselineRun ? "Compare in Corridor analysis" : "Open Corridor analysis",
      buildAnalysisHref(context.run.id, context.baselineRun?.id ?? null),
      {
        targetKind: "analysis_studio",
        actionClass: "review_analysis",
        priority: "primary",
        statusLabel: context.baselineRun ? "Comparison ready" : "Run ready",
        reason: context.baselineRun
          ? "This run has a baseline to compare with."
          : "Read this run before you use it in a decision.",
        approval: "review",
        auditEvent: "assistant.operation.run.analysis",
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
  const dueSoonCount = opportunities ? opportunities.closingSoon + (opportunities.decisionSoon ?? 0) : 0;
  const deadlineCount = dueSoonCount + (opportunities?.overdueDecision ?? 0);
  /**
   * "Awards missing invoices" is the WORKSPACE summary's observation, not this
   * lane's: the grants lane counts awards but never reads the invoice register,
   * and the shared command queue already computes which project has committed
   * awards with no reimbursement packet started. Reuse it rather than
   * re-deriving a second version of the same judgement.
   */
  const { reimbursementStartCommand } = fundingCommands(context.operationsSummary);
  const primaryWorkflow =
    deadlineCount > 0 ? laneWorkflow("grants", "grants-decision-queue") : laneWorkflow("grants", "grants-brief");

  return compactQuickLinks([
    quickLink(
      "grants-lane-brief-agent",
      deadlineCount > 0 ? "Show decisions and deadlines" : "Summarize grants",
      "/grants",
      {
        targetKind: "grants",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          deadlineCount > 0
            ? "Lists what is due soon or overdue."
            : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.grants.brief_agent",
        ...primaryWorkflow,
      }
    ),
    opportunities && deadlineCount > 0
      ? quickLink("grants-lane-deadlines", "Review grant deadlines", "/grants", {
          targetKind: "grants",
          actionClass: "review_controls",
          priority: "primary",
          statusLabel: [
            dueSoonCount > 0 ? `${dueSoonCount} due soon` : null,
            opportunities.overdueDecision > 0 ? `${opportunities.overdueDecision} overdue` : null,
          ].filter(Boolean).join(" · "),
          reason: `${describeFundingDeadlines(opportunities)}${opportunities.lead ? ` Review ${opportunities.lead.title} first.` : ""}`,
          approval: "review",
          auditEvent: "assistant.operation.grants.deadlines",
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
            reason: `${reimbursementStartCommand.targetProjectName ?? "A project"} has an award but no reimbursement started.`,
            approval: "review",
            auditEvent: "assistant.operation.grants.award_invoicing",
          }
        )
      : null,
    quickLink("grants-lane-surface", "Open Grants", "/grants", {
      targetKind: "grants",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every grant and award.",
      approval: "safe",
      auditEvent: "assistant.operation.grants.surface",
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
      outstandingCount > 0 ? "Review outstanding reimbursements" : "Summarize invoicing",
      buildInvoicingHref({ workspaceId, linkage: "all", overdue: "all" }),
      {
        targetKind: "invoicing",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          outstandingCount > 0
            ? `${outstandingCount} reimbursement invoice${outstandingCount === 1 ? " is" : "s are"} submitted or approved and not yet paid.`
            : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.invoicing.brief_agent",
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
              "These reimbursement invoices have no award attached.",
            approval: "review",
            auditEvent: "assistant.operation.invoicing.unlinked",
          }
        )
      : null,
    quickLink(
      "invoicing-lane-surface",
      "Open invoicing",
      buildInvoicingHref({ workspaceId, linkage: "all", overdue: "all" }),
      {
        targetKind: "invoicing",
        actionClass: "open_surface",
        priority: "secondary",
        statusLabel: "Page",
        reason: "See every invoice.",
        approval: "safe",
        auditEvent: "assistant.operation.invoicing.surface",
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
      moderationCount > 0 ? "Review waiting comments" : "Summarize engagement",
      "/engagement",
      {
        targetKind: "engagement",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          moderationCount > 0
            ? "Public comments are waiting for review."
            : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.engagement.brief_agent",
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
            reason: `${campaigns.publicOpen} campaign${campaigns.publicOpen === 1 ? " is" : "s are"} collecting public input, and ${moderationCount} submission${moderationCount === 1 ? " waits" : "s wait"} for review${leadCampaign ? `. Open ${leadCampaign.title} first` : ""}.`,
            approval: "review",
            auditEvent: "assistant.operation.engagement.moderation",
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
            reason: `${campaigns.draft} campaign${campaigns.draft === 1 ? " is" : "s are"} staged as ${campaigns.draft === 1 ? "a draft" : "drafts"} and not collecting input yet. Publish from the campaign's own page.`,
            approval: "review",
            auditEvent: "assistant.operation.engagement.drafts",
          }
        )
      : null,
    quickLink("engagement-lane-surface", "Open engagement", "/engagement", {
      targetKind: "engagement",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every campaign.",
      approval: "safe",
      auditEvent: "assistant.operation.engagement.surface",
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
      lane?.severityMix != null ? "Review severity mix" : "Summarize safety",
      "/safety",
      {
        targetKind: "safety",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          lane?.severityMix != null
            ? "See how severe the imported crashes are, and what the data leaves out."
            : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.safety.brief_agent",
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
              ? `The last import failed. The source reported: ${latestFetchError}. Crash data stops at the last finished import.`
              : `${ingests.failed} crash import${ingests.failed === 1 ? "" : "s"} failed. Crash data stops at the last finished import.`,
            approval: "review",
            auditEvent: "assistant.operation.safety.failed_ingests",
          }
        )
      : null,
    quickLink("safety-lane-surface", "Open safety data", "/safety", {
      targetKind: "safety",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every crash import and what it covers.",
      approval: "safe",
      auditEvent: "assistant.operation.safety.surface",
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
        ? "Review processing jobs"
        : (packages?.ready ?? 0) > 0
          ? "Review evidence packages"
          : "Summarize aerial",
      "/aerial",
      {
        targetKind: "aerial",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          (processing?.failed ?? 0) > 0 || custodyPendingCount > 0
            ? "Some jobs failed or are missing files."
            : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.aerial.brief_agent",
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
          }
        )
      : null,
    processing && custodyPendingCount > 0
      ? quickLink(
          "aerial-lane-custody",
          `Check missing files on ${custodyPendingCount} job${custodyPendingCount === 1 ? "" : "s"}`,
          "/aerial",
          {
            targetKind: "aerial",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${processing.custodyPartial} missing some · ${processing.custodyNone} missing all`,
            reason:
              "These jobs finished, but some of their files are not saved in OpenPlan. The mission page lists what is missing.",
            approval: "review",
            auditEvent: "assistant.operation.aerial.custody",
          }
        )
      : null,
    quickLink("aerial-lane-surface", "Open aerial operations", "/aerial", {
      targetKind: "aerial",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every mission, job and evidence package.",
      approval: "safe",
      auditEvent: "assistant.operation.aerial.surface",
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
      (documents?.extractionFailed ?? 0) > 0 ? "Review unreadable documents" : "Summarize knowledge base",
      "/knowledge-base",
      {
        targetKind: "knowledge_base",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          (documents?.extractionFailed ?? 0) > 0
            ? "OpenPlan could not read some documents."
            : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.knowledge_base.brief_agent",
        ...primaryWorkflow,
      }
    ),
    documents && documents.extractionFailed > 0
      ? quickLink(
          "knowledge-base-lane-extraction-failures",
          `Review ${documents.extractionFailed} unreadable document${documents.extractionFailed === 1 ? "" : "s"}`,
          "/knowledge-base",
          {
            targetKind: "knowledge_base",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${documents.extractionFailed} failed`,
            reason: `OpenPlan could not read ${documents.extractionFailed === 1 ? "this document" : "these documents"}, so answers leave ${documents.extractionFailed === 1 ? "it" : "them"} out. Try again or upload a readable copy.`,
            approval: "review",
            auditEvent: "assistant.operation.knowledge_base.extraction_failures",
          }
        )
      : null,
    quickLink("knowledge-base-lane-surface", "Open knowledge base", "/knowledge-base", {
      targetKind: "knowledge_base",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every document.",
      approval: "safe",
      auditEvent: "assistant.operation.knowledge_base.surface",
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
        ? "Review failed updates"
        : degradedConnectorCount > 0
          ? "Review data connections"
          : "Summarize data hub",
      "/data-hub",
      {
        targetKind: "data_hub",
        actionClass: "review_controls",
        executionMode: "future_agent_action",
        priority: "primary",
        statusLabel: "Answers here",
        reason:
          (refreshJobs?.failed ?? 0) > 0
            ? "Some recent data updates failed."
            : degradedConnectorCount > 0
              ? "Some data connections are having trouble."
              : undefined,
        approval: "safe",
        auditEvent: "assistant.operation.data_hub.brief_agent",
        ...primaryWorkflow,
      }
    ),
    datasets && attentionCount > 0
      ? quickLink(
          "data-hub-lane-stale-datasets",
          `Review ${attentionCount} dataset${attentionCount === 1 ? "" : "s"} needing an update`,
          "/data-hub",
          {
            targetKind: "data_hub",
            actionClass: "review_controls",
            priority: "primary",
            statusLabel: `${datasets.stale} out of date · ${datasets.error} failed`,
            reason: `${attentionCount} dataset${attentionCount === 1 ? " is" : "s are"} out of date or failed to update.`,
            approval: "review",
            auditEvent: "assistant.operation.data_hub.stale_datasets",
          }
        )
      : null,
    quickLink("data-hub-lane-surface", "Open data hub", "/data-hub", {
      targetKind: "data_hub",
      actionClass: "open_surface",
      priority: "secondary",
      statusLabel: "Page",
      reason: "See every dataset, connection and transit feed.",
      approval: "safe",
      auditEvent: "assistant.operation.data_hub.surface",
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
