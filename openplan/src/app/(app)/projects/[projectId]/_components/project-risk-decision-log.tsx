import { AlertTriangle, MessagesSquare, Scale, Siren } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { RecordStatusAdvanceButton } from "@/components/projects/record-status-advance-button";
import {
  RecordAssigneeChip,
  type ProjectAssigneeRoster,
} from "@/components/projects/record-assignee";
import { RecordAssigneeControl } from "@/components/projects/record-assignee-control";
import { RecordEditControl } from "@/components/projects/record-edit-control";
import { DecisionOutcomeControl } from "@/components/projects/decision-outcome-control";
import { dateTimeInputOf, isDateOnly, todayIn, UTC_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import {
  fmtDateTime,
  recordCodeLabel,
  toneForDecision,
  toneForRiskSeverity,
} from "./_helpers";
import { RecordRows } from "./record-rows";
import type {
  DecisionRow,
  IssueRow,
  MeetingRow,
  RiskRow,
} from "./_types";

type ProjectRiskAndDecisionLogProps = {
  /**
   * Required, not optional, on purpose: the risk and issue status controls
   * PATCH `/api/projects/{projectId}/records/{recordId}`, so without it they
   * cannot render — and an optional prop the page forgot to pass is exactly how
   * a finished capability ships that no planner can reach. Making it required
   * puts that mistake in front of the compiler instead of in front of a planner.
   */
  projectId: string;
  /**
   * The PROJECT's workspace, for the issue lane's reassignment picker. Required
   * for the same reason `projectId` is — a roster cannot be loaded without it,
   * and an optional prop the page forgot to pass would render a picker that
   * silently never works.
   */
  workspaceId: string;
  /**
   * Whether this member may change records. Required, not optional: see the
   * delivery board's prop of the same name for why a default in either
   * direction is a defect.
   */
  canWrite: boolean;
  risks: RiskRow[] | null;
  issues: IssueRow[] | null;
  decisions: DecisionRow[] | null;
  meetings: MeetingRow[] | null;
  /**
   * Whether each lane's query FAILED, as opposed to returning nothing.
   *
   * Without these four the panel cannot tell the two apart — an empty array and
   * a broken read look identical here — so "No risks recorded yet." was printed
   * over projects whose risk register the database had simply refused to hand
   * over. A read that failed may not be rendered as an answer.
   */
  risksReadFailed?: boolean;
  issuesReadFailed?: boolean;
  decisionsReadFailed?: boolean;
  meetingsReadFailed?: boolean;
  /** Lanes holding more rows than were read. */
  truncated?: { risks: boolean; issues: boolean; decisions: boolean; meetings: boolean };
  /** The project's workspace calendar: decision days and meeting times are read and typed on it. Null when it could not be verified; UTC stands in. */
  calendar: WorkspaceCalendar | null;
  /**
   * The workspace roster, or an explicit failure, for the issue lane's
   * assignee. Required for the same reason `projectId` is: an optional prop the
   * page forgot to pass would render assigned issues as owned by nobody, and
   * nothing would fail. Risks, decisions and meetings carry no assignee — they
   * have no due date, so a personal queue could never surface them and an
   * assignee column on them would be an unread promise.
   */
  assigneeRoster: ProjectAssigneeRoster;
};

/** A risk that no longer counts as open — the same rule the page's Open risks figure uses. */
function isSettledRisk(risk: RiskRow): boolean {
  return risk.status === "closed" || risk.status === "mitigated";
}

/** The one sentence every unreadable lane shows, in the lane's own words. */
function readFailureCopy(label: string): string {
  return `${label} could not be read. This does not mean none are recorded. Reload the page to try again.`;
}

export function ProjectRiskAndDecisionLog({
  projectId,
  workspaceId,
  canWrite,
  risks,
  issues,
  decisions,
  meetings,
  risksReadFailed = false,
  issuesReadFailed = false,
  decisionsReadFailed = false,
  meetingsReadFailed = false,
  truncated,
  calendar,
  assigneeRoster,
}: ProjectRiskAndDecisionLogProps) {
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  // A UTC fallback turns over early across the Americas, so the browser's day stands in.
  const today = !calendar || calendar.source === "utc_fallback" ? undefined : todayIn(timeZone);
  // Open work first, newest change first within each; settled rows wait behind "Show all".
  const orderedRisks = [...(risks ?? [])].sort((left, right) => Number(isSettledRisk(left)) - Number(isSettledRisk(right)));
  const orderedIssues = [...(issues ?? [])].sort(
    (left, right) => Number(left.status === "resolved") - Number(right.status === "resolved")
  );

  return (
    <>
      <div className="grid gap-6 xl:grid-cols-2">
        <article id="project-risks" className="module-section-surface scroll-mt-24">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-amber-500/10 text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Risks and mitigation measures</h2>
              </div>
            </div>
          </div>
          {risksReadFailed ? (
            <div className="module-empty-state mt-5 text-sm">{readFailureCopy("Project risks")}</div>
          ) : !risks || risks.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">No risks recorded yet.</div>
          ) : (
            <RecordRows rows={orderedRisks} visible={6} truncated={truncated?.risks}>
              {(risk) => (
                <div key={risk.id} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={toneForRiskSeverity(risk.severity)}>{recordCodeLabel(risk.severity)}</StatusBadge>
                      <StatusBadge tone="neutral">{recordCodeLabel(risk.status)}</StatusBadge>
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="module-record-title">{risk.title}</h3>
                      <p className="module-record-summary">{risk.description || "No description yet."}</p>
                    </div>
                    {risk.mitigation ? (
                      <p className="mt-1.5 text-label text-muted-foreground">{risk.mitigation}</p>
                    ) : null}
                    {canWrite ? (
                      <div className="mt-3">
                        <RecordStatusAdvanceButton
                          projectId={projectId}
                          recordId={risk.id}
                          recordType="risk"
                          currentStatus={risk.status}
                        />
                      </div>
                    ) : null}
                    <RecordEditControl
                      projectId={projectId}
                      recordId={risk.id}
                      recordType="risk"
                      values={{ title: risk.title, description: risk.description, severity: risk.severity, mitigation: risk.mitigation }}
                      canWrite={canWrite}
                    />
                  </div>
                </div>
              )}
            </RecordRows>
          )}
        </article>

        <article id="project-issues" className="module-section-surface scroll-mt-24">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-rose-500/10 text-rose-700 dark:text-rose-300">
                <Siren className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Open issues</h2>
              </div>
            </div>
          </div>
          {issuesReadFailed ? (
            <div className="module-empty-state mt-5 text-sm">{readFailureCopy("Project issues")}</div>
          ) : !issues || issues.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">No issues logged yet.</div>
          ) : (
            <RecordRows rows={orderedIssues} visible={6} truncated={truncated?.issues}>
              {(issue) => (
                <div key={issue.id} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={toneForRiskSeverity(issue.severity)}>{recordCodeLabel(issue.severity)}</StatusBadge>
                      <StatusBadge tone="neutral">{recordCodeLabel(issue.status)}</StatusBadge>
                      {issue.owner_label ? <StatusBadge tone="neutral">{issue.owner_label}</StatusBadge> : null}
                      {/* The teammate lane, beside the free-text owner above —
                          both render, neither stands in for the other. */}
                      <RecordAssigneeChip roster={assigneeRoster} assigneeUserId={issue.assignee_user_id} />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="module-record-title">{issue.title}</h3>
                      <p className="module-record-summary">{issue.description || "No description yet."}</p>
                    </div>
                    {canWrite ? (
                      <div className="mt-3">
                        <RecordStatusAdvanceButton
                          projectId={projectId}
                          recordId={issue.id}
                          recordType="issue"
                          currentStatus={issue.status}
                        />
                      </div>
                    ) : null}
                    {/* Reassign or unassign — the chip above only READS. Risks
                        get no such control: they carry no assignee column. */}
                    <RecordAssigneeControl
                      projectId={projectId}
                      workspaceId={workspaceId}
                      recordId={issue.id}
                      recordType="issue"
                      currentAssigneeUserId={issue.assignee_user_id}
                      canWrite={canWrite}
                    />
                    <RecordEditControl
                      projectId={projectId}
                      recordId={issue.id}
                      recordType="issue"
                      values={{ title: issue.title, description: issue.description, severity: issue.severity, ownerLabel: issue.owner_label }}
                      canWrite={canWrite}
                    />
                  </div>
                </div>
              )}
            </RecordRows>
          )}
        </article>
      </div>

      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <article id="project-decisions" className="module-section-surface scroll-mt-24">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-violet-500/10 text-violet-700 dark:text-violet-300">
                <Scale className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Project decisions</h2>
              </div>
            </div>
          </div>
          {decisionsReadFailed ? (
            <div className="module-empty-state mt-5 text-sm">{readFailureCopy("Project decisions")}</div>
          ) : !decisions || decisions.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">No decisions logged yet.</div>
          ) : (
            <RecordRows rows={decisions} visible={6} truncated={truncated?.decisions}>
              {(decision) => (
                <div key={decision.id} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={toneForDecision(decision.status)}>{recordCodeLabel(decision.status)}</StatusBadge>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{decision.title}</h3>
                        {decision.decided_at ? <p className="module-record-stamp">{formatWorkDeadlineDate(decision.decided_at, timeZone)}</p> : null}
                      </div>
                      <p className="module-record-summary">{decision.rationale}</p>
                    </div>
                    {decision.impact_summary ? (
                      <p className="mt-1.5 text-label text-muted-foreground">{decision.impact_summary}</p>
                    ) : null}
                    {decision.status === "proposed" ? (
                      <DecisionOutcomeControl
                        projectId={projectId}
                        decisionId={decision.id}
                        title={decision.title}
                        rationale={decision.rationale}
                        impactSummary={decision.impact_summary}
                        canWrite={canWrite}
                        today={today}
                      />
                    ) : null}
                  </div>
                </div>
              )}
            </RecordRows>
          )}
        </article>

        <article id="project-meetings" className="module-section-surface scroll-mt-24">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
                <MessagesSquare className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Meeting notes</h2>
              </div>
            </div>
          </div>
          {meetingsReadFailed ? (
            <div className="module-empty-state mt-5 text-sm">{readFailureCopy("Project meetings")}</div>
          ) : !meetings || meetings.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">No meetings logged yet.</div>
          ) : (
            <RecordRows rows={meetings} visible={6} truncated={truncated?.meetings}>
              {(meeting) => (
                <div key={meeting.id} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone="info">Meeting</StatusBadge>
                      {meeting.attendees_summary ? <StatusBadge tone="neutral">Attendees logged</StatusBadge> : null}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{meeting.title}</h3>
                        {meeting.meeting_at ? <p className="module-record-stamp">{fmtDateTime(meeting.meeting_at, timeZone)}</p> : null}
                      </div>
                      {meeting.attendees_summary ? (
                        <p className="text-xs text-muted-foreground">Attendees: {meeting.attendees_summary}</p>
                      ) : null}
                      <p className="module-record-summary whitespace-pre-line">{meeting.notes || "No notes yet."}</p>
                    </div>
                    <RecordEditControl
                      projectId={projectId}
                      recordId={meeting.id}
                      recordType="meeting"
                      values={{
                        title: meeting.title,
                        meetingAt: isDateOnly(meeting.meeting_at) ? meeting.meeting_at : dateTimeInputOf(meeting.meeting_at, timeZone),
                        attendeesSummary: meeting.attendees_summary,
                        notes: meeting.notes,
                      }}
                      calendar={calendar}
                      canWrite={canWrite}
                    />
                  </div>
                </div>
              )}
            </RecordRows>
          )}
        </article>
      </div>
    </>
  );
}
