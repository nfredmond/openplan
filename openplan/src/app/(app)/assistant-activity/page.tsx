import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRecordStamp, loadWorkspaceCalendar, workspaceZoneLabel } from "@/lib/time/workspace-calendar";
import { redirect } from "next/navigation";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { ApprovedHoldRecovery, ApprovedSubmittalRecovery } from "@/components/assistant/approved-hold-recovery";
import { navLabel } from "@/components/nav/nav-registry";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, ErrorState } from "@/components/ui/state-block";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import type { StatusTone } from "@/lib/ui/status";
import {
  activityAuthor,
  activityFilters,
  approvalNeeded,
  formatActionKindLabel,
  loadActivityNames,
  loadActivityRecords,
  recordedApproval,
  type ActivitySearch,
  loadAssistantActivityRows,
  buildAssistantActivitySummary,
  type AssistantActionExecutionRow,
} from "@/lib/assistant/activity-summary";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Planner Agent activity");

const ACTIVITY_LIMIT = 50;

const APPROVAL_PRESENTATION: Record<
  AssistantActionExecutionRow["approval"],
  { label: string; tone: StatusTone }
> = {
  safe: { label: "Safe", tone: "neutral" },
  review: { label: "Review", tone: "info" },
  approval_required: { label: "Approval required", tone: "warning" },
};

function memberLabel(person: { email: string | null; former: boolean }) {
  return person.email ?? (person.former ? "a former member" : "a member (name unavailable)");
}

export default async function AssistantActivityPage({ searchParams }: {
  searchParams?: Promise<ActivitySearch>;
}) {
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
        description="Join a workspace to see its recorded actions."
      />
    );
  }

  const workspaceName = workspace.name ?? "Planning Workspace";

  const workspaceId = membership.workspace_id;
  const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
  const search = (await searchParams) ?? {};
  const { filters, error: filterError } = activityFilters(search, calendar.timeZone);
  const result = filters && !calendar.readError
    ? await loadAssistantActivityRows(supabase, { workspaceId, filters, limit: ACTIVITY_LIMIT, includeRecordNames: true })
    : null;
  const executionsError = !result || result.error;
  const executions = result?.data ?? [];
  const summary = buildAssistantActivitySummary(executions);
  const [memberName, { names: records }] = await Promise.all([
    loadActivityNames(user.id, workspaceId, executions),
    loadActivityRecords(supabase, workspaceId, executions),
  ]);
  const query = new URLSearchParams({
    from: filters?.from ?? "", to: filters?.to ?? "", outcome: filters?.outcome ?? "",
  });
  const download = new URLSearchParams(query);
  download.set("workspaceId", workspaceId);
  const last = executions.at(-1);
  const older = new URLSearchParams(query);
  if (last) {
    older.set("beforeStart", last.started_at);
    older.set("beforeId", last.id);
  }

  return (
    <section className="module-page grid-cols-1">
      <PageHeader
        title={navLabel("/assistant-activity")}
        description={`Recorded actions for ${workspaceName}.`}
      >
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          This list excludes chat and requests refused before an action started. An entry may also be missing if it failed to save. Check the affected project or document to confirm a change.
        </p>
        {executionsError || result?.authorshipAvailable ? null : (
          <SetupPendingNotice
            className="max-w-3xl"
            consequence="The records do not identify who drafted or approved these actions."
          >
            Authorship details are unavailable.
          </SetupPendingNotice>
        )}

        {executionsError ? null : (
          <div className="module-summary-grid cols-3">
            <div className="module-summary-card">
              <p className="module-summary-label">Actions on this page</p>
              <p className="module-summary-value">{summary.total}</p>
              <p className="module-summary-detail">{workspaceName}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Required approval</p>
              <p className="module-summary-value">{summary.approvalGated}</p>
              <p className="module-summary-detail">Includes failed actions.</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Failed</p>
              <p className="module-summary-value">{summary.failed}</p>
              <p className="module-summary-detail">Failed actions on this page.</p>
            </div>
          </div>
        )}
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
              Filter by start date ({workspaceZoneLabel(calendar.readError ? null : calendar)}). Both dates count.
              Approval does not mean the action succeeded.
            </p>
          </div>
          {!executionsError ? (
            <Button asChild variant="outline" className="print:hidden">
              <a href={`/api/assistant-activity/export?${download}`}>Download CSV for all matches</a>
            </Button>
          ) : null}
        </div>
        {filters ? (
          <p className="hidden print:block">
            {filters.from || "First record"} through {filters.to || "latest record"} · {filters.outcome || "All outcomes"}
          </p>
        ) : null}
        <form method="get" className="my-4 flex flex-wrap items-end gap-3 print:hidden">
          {(["from", "to"] as const).map((name) => (
            <label key={name} className="min-w-0 text-sm">
              {name === "from" ? "From" : "Through"}
              <Input type="date" name={name} defaultValue={typeof search[name] === "string" ? search[name] : ""} />
            </label>
          ))}
          <label className="text-sm">
            Outcome
            <select name="outcome" defaultValue={typeof search.outcome === "string" ? search.outcome : ""}
              className="block h-10 rounded-md border border-input bg-background px-3">
              <option value="">All outcomes</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option>
            </select>
          </label>
          <Button type="submit">Apply filters</Button>
          <Button variant="link" asChild><Link href="/assistant-activity">Clear</Link></Button>
        </form>
        {!executionsError ? (
          <p className="text-sm text-muted-foreground">
            On this page · {summary.total} action{summary.total === 1 ? "" : "s"} · {summary.approvalGated} required approval ·{" "}
            {summary.failed} failed
          </p>
        ) : null}

        {executionsError ? (
          <div className="mt-5">
            <ErrorState
              title="Action history unavailable"
              description={filterError ?? "The records could not be loaded. Reload the page or check your workspace access."}
            />
          </div>
        ) : executions.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              title="No matching actions"
              description="Try a wider date range or clear the filters. An empty list does not establish that no actions ran; check the affected project or document to confirm its state."
            />
          </div>
        ) : (
          <div className="mt-5 module-record-list">
            {executions.map((execution) => {
              const consent = recordedApproval(execution);
              const author = activityAuthor(execution);
              const authorText = author === "planner_agent" ? "Drafted by the Planner Agent"
                : author === "member"
                  ? `${execution.outcome === "succeeded" ? "Saved" : "Attempted"} by ${memberLabel(memberName(execution.user_id))}`
                  : "Authorship not recorded";
              const approval = APPROVAL_PRESENTATION[execution.approval] ?? {
                label: execution.approval,
                tone: "neutral" as StatusTone,
              };
              // A member's own save needed nobody's approval, so it says nothing about one.
              const approvalText = consent
                ? `Approved by ${memberLabel(memberName(consent.by))} at ${formatRecordStamp(consent.at, calendar.timeZone)}`
                : author === "member" ? null
                  : approvalNeeded(execution) === false ? "No approval needed" : "Approval not recorded";

              return (
                <div key={execution.id} className="module-record-row">
                  <div className="module-record-head">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        <StatusBadge tone={execution.outcome === "succeeded" ? "success" : "danger"}>
                          {execution.outcome === "succeeded" ? "Succeeded" : "Failed"}
                        </StatusBadge>
                        {author === "member" ? null : <StatusBadge tone={approval.tone}>{approval.label}</StatusBadge>}
                      </div>

                      <div className="space-y-1">
                        <h3 className="module-record-title [overflow-wrap:anywhere]">{formatActionKindLabel(execution.action_kind)}</h3>
                        <p className="text-sm [overflow-wrap:anywhere]">{records.get(execution.id) ?? "Record name unavailable"}</p>
                        <p className="text-label text-muted-foreground">
                          Started {formatRecordStamp(execution.started_at, calendar.timeZone)} ·
                          Completed {formatRecordStamp(execution.completed_at, calendar.timeZone)}
                        </p>
                        <p className="text-label text-muted-foreground [overflow-wrap:anywhere]">
                          {[authorText, approvalText].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {result?.hasMore || filters?.beforeStart ? (
          <nav aria-label="Action history" className="mt-4 flex flex-wrap gap-3 print:hidden">
            {filters?.beforeStart ? <Button asChild variant="outline"><Link href={`/assistant-activity?${query}`}>Newest</Link></Button> : null}
            {result?.hasMore ? <Button asChild variant="outline"><Link href={`/assistant-activity?${older}`}>Older</Link></Button> : null}
          </nav>
        ) : null}
      </article>
    </section>
  );
}
