import { redirect } from "next/navigation";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { ApprovedHoldRecovery, ApprovedSubmittalRecovery } from "@/components/assistant/approved-hold-recovery";
import { navLabel } from "@/components/nav/nav-registry";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, ErrorState } from "@/components/ui/state-block";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { createClient } from "@/lib/supabase/server";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import type { StatusTone } from "@/lib/ui/status";
import {
  loadAssistantActivityRows,
  buildAssistantActivitySummary,
  type AssistantActionExecutionRow,
} from "@/lib/assistant/activity-summary";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Planner Agent activity");

const ACTIVITY_LIMIT = 50;

const ACTION_KIND_LABELS: Record<string, string> = {
  generate_report_artifact: "Generate report artifact",
  create_rtp_packet_record: "Create RTP packet record",
  create_funding_opportunity: "Create funding opportunity",
  create_project_funding_profile: "Create project funding profile",
  update_funding_opportunity_decision: "Update funding opportunity decision",
  link_billing_invoice_funding_award: "Link billing invoice to funding award",
  create_project_record: "Create project record",
  record_stage_gate_hold: "Record stage-gate hold",
  refresh_gtfs_feed: "Refetch transit feed",
  launch_model_run: "Re-queue model run",
  create_survey_question_draft: "Draft a survey question (unpublished)",
  create_rtp_horizon_bands_from_cycle_horizon: "Scaffold plan horizon periods",
};

const APPROVAL_PRESENTATION: Record<
  AssistantActionExecutionRow["approval"],
  { label: string; tone: StatusTone }
> = {
  safe: { label: "Safe", tone: "neutral" },
  review: { label: "Review", tone: "info" },
  approval_required: { label: "Approval required", tone: "warning" },
};

function formatActionKindLabel(actionKind: string) {
  const known = ACTION_KIND_LABELS[actionKind];
  if (known) return known;

  const humanized = actionKind.split("_").filter(Boolean).join(" ");
  return humanized.length > 0 ? humanized.slice(0, 1).toUpperCase() + humanized.slice(1) : actionKind;
}

function formatInputHash(inputHash: string | null) {
  if (!inputHash) return "not recorded";
  return inputHash.length > 12 ? `${inputHash.slice(0, 12)}…` : inputHash;
}

/**
 * WHO WROTE IT, and who consented — as two facts, never merged into one name.
 *
 * The ledger used to answer both with `user_id`, so an action a model composed
 * read as one a planner wrote. Three states are distinguishable here and each
 * says something different:
 *   - agent-authored and approved: the agent drafted it, a person consented, at
 *     a stated time;
 *   - agent-authored, unapproved: nobody consented — because the action's tier
 *     did not ask anyone to, which is worth SEEING rather than inferring;
 *   - person-authored: a member composed it themselves.
 * A row whose deployment predates the authorship columns returns null and the
 * caller shows the absence, because "we do not know" and "a person did it" are
 * not the same answer.
 */
function describeRowAuthorship(execution: AssistantActionExecutionRow, calendar: WorkspaceCalendar | null): string | null {
  if (!execution.actor_kind) return null;
  if (execution.actor_kind !== "planner_agent") return "composed by a workspace member";

  const agentId = execution.actor_agent_id ?? "unidentified agent";
  if (!execution.approved_by_user_id || !execution.approved_at) {
    return `drafted by the Planner Agent (${agentId}) · no approval was required at this tier`;
  }
  return `drafted by the Planner Agent (${agentId}) · approved by a workspace member on ${formatWorkspaceRecordTime(execution.approved_at, calendar)}`;
}

export default async function AssistantActivityPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Planner Agent activity"
        title="Workspace access required"
        description="The Planner Agent audit trail is workspace-scoped. You are signed in, but no workspace membership was found for this account, so there is no action ledger to show yet."
      />
    );
  }

  const workspaceName = workspace.name ?? "Planning Workspace";

  const calendarRead = loadWorkspaceCalendar(supabase, membership.workspace_id);
  const {
    data: executionsData,
    error: executionsError,
    authorshipAvailable,
  } = await loadAssistantActivityRows(supabase, {
    workspaceId: membership.workspace_id,
    limit: ACTIVITY_LIMIT,
  });
  const workspaceCalendar = verifiedCalendar(await calendarRead);

  const executions = (executionsData ?? []) as AssistantActionExecutionRow[];
  const summary = buildAssistantActivitySummary(executions);

  return (
    <section className="module-page grid-cols-1">
      <PageHeader
        title={navLabel("/assistant-activity")}
        description="Recorded Planner Agent executions in this workspace, including their reported outcomes."
      >
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          This list can be incomplete if an audit write fails; check the affected record when confirming a change.
        </p>
        {authorshipAvailable ? null : (
          <SetupPendingNotice
            className="max-w-3xl"
            consequence="These rows cannot say whether a person or the Planner Agent composed each action, so they are shown without that attribution rather than defaulted to one."
          >
            This deployment has not applied the agent-principal migration.
          </SetupPendingNotice>
        )}

        <div className="module-summary-grid cols-3">
          <div className="module-summary-card">
            <p className="module-summary-label">Actions recorded</p>
            <p className="module-summary-value">{summary.total}</p>
            <p className="module-summary-detail">Most recent {ACTIVITY_LIMIT} audit rows for {workspaceName}.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Approval-gated</p>
            <p className="module-summary-value">{summary.approvalGated}</p>
            <p className="module-summary-detail">Executed only after a single-use operator approval.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Failed</p>
            <p className="module-summary-value">{summary.failed}</p>
            <p className="module-summary-detail">Failed executions among these retained audit rows.</p>
          </div>
        </div>
        <p className="module-note text-sm leading-relaxed text-muted-foreground">
          The Planner Agent cannot take an action that needs approval without one. Each approval covers
          one specific action, expires, and works once. Only members of this workspace can see these
          records.
        </p>
      </PageHeader>

      <ApprovedHoldRecovery key={`holds-${membership.workspace_id}`} workspaceId={membership.workspace_id} />
      <ApprovedSubmittalRecovery key={`submittals-${membership.workspace_id}`} workspaceId={membership.workspace_id} />

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Action history</h2>
            <p className="module-section-description">
              {summary.total} action{summary.total === 1 ? "" : "s"} · {summary.approvalGated} approval-gated ·{" "}
              {summary.failed} failed
            </p>
          </div>
          <StatusBadge tone={executionsError ? "warning" : "info"}>
            {executionsError ? "Audit read warning" : `${summary.total} recorded`}
          </StatusBadge>
        </div>

        <p className="module-note mt-4 text-sm leading-relaxed text-muted-foreground">
          Entries show the available approval and input-hash evidence. Approval-gated actions require
          a single-use, time-limited approval that is verified against the submitted action before it runs.
        </p>

        {executionsError ? (
          <div className="mt-5">
            <ErrorState
              title="Action history unavailable"
              description="The action history could not be read, so this list may be incomplete rather than empty. It is not a finding that no actions ran. Reload, and if this keeps happening, ask whoever runs your OpenPlan deployment to check your workspace access."
            />
          </div>
        ) : executions.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              title="No matching actions"
              description="No execution entries are available in this view. An empty list does not establish that no actions ran; check the affected project or document to confirm its state."
            />
          </div>
        ) : (
          <div className="mt-5 module-record-list">
            {executions.map((execution) => {
              const approval = APPROVAL_PRESENTATION[execution.approval] ?? {
                label: execution.approval,
                tone: "neutral" as StatusTone,
              };

              return (
                <div key={execution.id} className="module-record-row">
                  <div className="module-record-head">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        <StatusBadge tone={execution.outcome === "succeeded" ? "success" : "danger"}>
                          {execution.outcome === "succeeded" ? "Succeeded" : "Failed"}
                        </StatusBadge>
                        <StatusBadge tone={approval.tone}>{approval.label}</StatusBadge>
                      </div>

                      <div className="space-y-1">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <h3 className="module-record-title">{formatActionKindLabel(execution.action_kind)}</h3>
                          <p className="module-record-stamp shrink-0">
                            {formatWorkspaceRecordTime(execution.completed_at, workspaceCalendar)}
                          </p>
                        </div>
                        <p className="text-label text-muted-foreground">
                          {workspaceName}
                          {" · input hash "}
                          <code className="rounded border border-border/60 bg-muted/40 px-1 py-0.5 text-label">
                            {formatInputHash(execution.input_hash)}
                          </code>
                          {execution.execution_source ? ` · ${execution.execution_source}` : ""}
                        </p>
                        <p className="text-label text-muted-foreground">
                          {describeRowAuthorship(execution, workspaceCalendar) ??
                            "Authorship not recorded. This row predates the agent-principal columns, so it cannot say whether a person or the Planner Agent composed it."}
                        </p>
                        {execution.outcome === "failed" && execution.error_message ? (
                          <p className="text-label text-destructive">Failed with: {execution.error_message}</p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </article>
    </section>
  );
}
