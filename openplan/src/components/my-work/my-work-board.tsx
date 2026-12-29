import {ContractParticipantWork} from "./contract-participant-work";
import type {ParticipantWork} from "@/lib/invoicing/contracts/participant-work";
import Link from "next/link";

import { RecordAssigneeChip, type ProjectAssigneeRoster } from "@/components/projects/record-assignee";
import { navLabel } from "@/components/nav/nav-registry";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { MyWorkCalendarDownload } from "@/components/my-work/my-work-calendar-download";
import { MyWorkPrintSheet } from "@/components/my-work/my-work-print-sheet";
import { MyWorkScopeToggles } from "@/components/my-work/my-work-scope-toggles";
import {
  describeMyWorkOrdering,
  groupMyWorkItemsByBlock,
  MY_WORK_BLOCK_HEADINGS,
  MY_WORK_SCOPE_LABELS,
  type MyWorkBlockId,
  type MyWorkItem,
  type MyWorkResult,
  type MyWorkScope,
  type MyWorkSourceId,
  type OtherWorkspaceDecisionPackageWork,
} from "@/lib/my-work/types";
import type { WeekAheadSheet } from "@/lib/my-work/week-ahead";
import { EVIDENCE_REVIEW_SOURCES, FAILED_RUN_QUEUE_WINDOW_DAYS, MY_WORK_SOURCES } from "@/lib/my-work/sources";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { WorkspaceSwitchButton } from "@/components/workspaces/workspace-switcher";

/**
 * The personal work queue, rendered.
 *
 * WHAT THIS COMPONENT IS CAREFUL ABOUT, in order of how badly it goes wrong:
 *
 * 1. AN EMPTY BLOCK UNDER A FAILED READ IS NOT A FINDING. Every block asks its
 *    own sources' outcomes before it says "nothing here". A queue that answers
 *    "you're all caught up" because a query broke is the worst sentence this
 *    page could produce — a planner acts on it by going home.
 * 2. THE EMPTY STATE OFFERS THE OTHER SCOPES (Nathaniel's decision, 2026-08-11).
 *    "Nothing assigned to you" is a dead end; the useful next question is
 *    whether anything is unassigned, and the answer is one link away.
 * 3. A DEPARTED ASSIGNEE SAYS SO. Never a blank, never a stale name —
 *    `RecordAssigneeChip` owns that sentence and this page reuses it rather
 *    than writing a second one (the recorded "reimplemented wrongly by the
 *    other caller" defect class).
 * 4. NOTHING IN THE WORKSPACE BLOCK IS PRESENTED AS ASSIGNED. Those tables have
 *    no assignee column, so those items carry no assignee key and no chip. The
 *    same holds for the review queue: a comment waiting for moderation belongs
 *    to whoever reaches it, and a chip claiming otherwise would be invented.
 * 5. THE REVIEW QUEUE NAMES THE LANE THAT BROKE. Three different modules feed
 *    that block, so "could not be read" without saying which one is a sentence
 *    a planner cannot act on.
 */

export type MyWorkBoardProps = {
  participantWork?:ParticipantWork;
  scope: MyWorkScope;
  items: MyWorkItem[];
  perSource: MyWorkResult["perSource"];
  limitPerSource: number;
  /** The sources that filled their share of the list, so more may exist (`cappedSourceLabels`). */
  mayHaveMore?: readonly string[];
  /** The queue's read-failure sentence, or null when everything loaded. */
  readFailureSummary: string | null;
  roster: ProjectAssigneeRoster;
  departedIncludedInUnassigned: boolean;
  /**
   * Viewers are read-only and are never given project work, so their assigned
   * block is empty by construction. The page says that in words instead of
   * leaving them looking at a blank panel wondering what they did wrong.
   */
  isViewer: boolean;
  /** Caller-specific package work that is waiting behind another active workspace. */
  otherWorkspaceDecisionPackageWork?: OtherWorkspaceDecisionPackageWork[];
  /** The workspace's IANA zone; a TIMESTAMPTZ due date is shown as its day there. */
  timeZone: string;
  calendarNotice?: string | null;
  /** The printed sheet. The Print button appears when it is given. */
  weekAhead?: WeekAheadSheet;
  /** Printed at the top of the sheet. */
  workspaceName?: string | null;
};

const BLOCK_NOTES: Record<MyWorkBlockId, string> = {
  deadlines: "Overdue first, then soonest.",
  undated: "Open work with no deadline to meet, including returned submittals.",
  blocked_projects:
    "These projects have a review step on hold. Everyone in the workspace sees the same holds.",
  needs_review:
    "Work awaiting a review or decision. Contract items appear only when your designated role can take that next step.",
  workspace_deadlines:
    "Plan reviews and process steps, grant applications and decisions, award and invoice deadlines.",
};

// Use the same sources as the loader, including reports that require several reads.
// A task or review with an optional due date can appear in either personal list.
function sourcesForBlock(block: MyWorkBlockId): MyWorkSourceId[] {
  return [
    ...MY_WORK_SOURCES.filter((source) =>
      source.block === block || (source.dueColumn && (block === "deadlines" || block === "undated"))
    ),
    ...Object.values(EVIDENCE_REVIEW_SOURCES).filter((source) => source.block === block),
  ].map((source) => source.id);
}

/**
 * What each review-queue lane is called when its read fails. Three separate
 * modules feed one block here, so an unreadable lane is named: "comments to
 * moderate could not be read" tells a moderator to go look in the campaign
 * console, and "this block is unavailable" tells them nothing.
 */
const NEEDS_REVIEW_SOURCE_LABELS: Record<string, string> = {
  contract_work_reviews:"remaining-work updates awaiting PM review",
  contract_pending_reviews:"contract approvals and accounting or invoice reviews",
  engagement_moderation: "comments to moderate",
  failed_model_runs: "failed model runs",
  stalled_model_runs: "running model runs",
  failed_county_runs: "county runs",
  aerial_processing: "aerial processing jobs",
  stale_report_packets: "report packets",
  stale_ss4a_seeds: "SS4A applications with linked safety evidence",
  narrative_drafts: "narrative drafts awaiting review",
  decision_package_reviews: "decision packages awaiting review or replacement",
};

/** The person-scoped sources — the ones the scope toggles actually move. */
const PERSON_SCOPED_SOURCES: readonly MyWorkSourceId[] = [
  "deliverables",
  "milestones",
  "submittals",
  "returned_submittals",
  "issues",
];

export function WorkItemRow({ item, roster, timeZone }: { item: MyWorkItem; roster: ProjectAssigneeRoster; timeZone: string }) {
  const due = formatWorkDeadlineDate(item.dueOn, timeZone);
  return (
    <div className="module-record-row scroll-mt-24">
      <div className="module-record-main">
        <div className="module-record-head">
          <Link href={item.href} className="module-record-title">
            {item.title}
          </Link>
          <StatusBadge tone={item.badge.tone}>{item.badge.label}</StatusBadge>
          {due ? <span className="module-record-stamp">{due}</span> : null}
        </div>
        {item.detail ? <p className="module-record-summary">{item.detail}</p> : null}
        <div className="module-record-meta">
          {item.projectId ? (
            <Link href={`/projects/${item.projectId}`} className="module-record-chip">
              {item.projectName ?? "Project"}
            </Link>
          ) : (
            <span className="module-record-chip">Workspace record</span>
          )}
          <RecordAssigneeChip roster={roster} assigneeUserId={item.assigneeUserId} />
          {item.ownerLabel ? (
            <span className="module-record-chip">Owner: {item.ownerLabel}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function MyWorkBoard({
  scope,
  items,
  perSource,
  limitPerSource,
  mayHaveMore,
  readFailureSummary,
  roster,
  departedIncludedInUnassigned,
  isViewer,
  otherWorkspaceDecisionPackageWork = [],
  participantWork,
  timeZone,
  calendarNotice,
  weekAhead,
  workspaceName = null,
}: MyWorkBoardProps) {
  const blocks = groupMyWorkItemsByBlock(items);

  const sourceUnavailable = (sourceId: MyWorkSourceId) => {
    const outcome = perSource[sourceId];
    return Boolean(outcome?.failed || outcome?.pending);
  };
  const blockHasUnreadableSource = (blockId: MyWorkBlockId) =>
    sourcesForBlock(blockId).some(sourceUnavailable);

  // A deployment behind 20260811000006 has no assignee_user_id column, so the
  // four person-scoped reads fail as "pending schema". That is an operator move
  // with a name, not an outage, and saying which migration is missing is the
  // difference between a fixable message and a mystery.
  const assigneeColumnPending = PERSON_SCOPED_SOURCES.some(
    (sourceId) => perSource[sourceId]?.pending
  );

  const personalIsUnreadable = blockHasUnreadableSource("deadlines");

  const unreadableReviewLanes = sourcesForBlock("needs_review")
    .filter(sourceUnavailable)
    .map((sourceId) => NEEDS_REVIEW_SOURCE_LABELS[sourceId] ?? "additional reviews");

  return (
    <section className="module-page">
      <PageHeader
        title={navLabel("/my-work")}
        description="Assignments, reviews and deadlines in this workspace."
        actions={
          <>
            {/* The calendar file covers your own work or all projects. The unassigned view has none. */}
            {scope === "unassigned" ? null : <MyWorkCalendarDownload scope={scope} />}
            {weekAhead ? (
              <MyWorkPrintSheet
                sheet={weekAhead}
                workspaceName={workspaceName}
                scopeLabel={MY_WORK_SCOPE_LABELS[scope]}
                readFailureSummary={readFailureSummary}
              />
            ) : null}
          </>
        }
      >
        <p className="module-section-description">{describeMyWorkOrdering(limitPerSource, mayHaveMore)}</p>
        {calendarNotice && <p className="module-note">{calendarNotice}</p>}
        {readFailureSummary ? (
          <p className="module-alert" role="status">
            {readFailureSummary}
          </p>
        ) : null}
        {otherWorkspaceDecisionPackageWork.length > 0 ? (
          <div className="module-alert" role="status">
            <p className="font-medium">Decision-package work is waiting in another workspace.</p>
            <p className="mt-1">
              My work stays scoped to the active workspace. Open the workspace below to review or replace its exact package.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {otherWorkspaceDecisionPackageWork.map((workspace) => (
                <WorkspaceSwitchButton
                  key={workspace.workspaceId}
                  workspaceId={workspace.workspaceId}
                  workspaceName={workspace.workspaceName}
                />
              ))}
            </div>
          </div>
        ) : null}
        {/* The planner learns that assignment is unavailable and who can make it
            available. The migration number is the operator's business and waits
            underneath — kept, not dropped. */}
        {assigneeColumnPending ? (
          <div className="module-alert" role="status">
            <p>
              This copy of OpenPlan cannot yet tell whose work is whose. That part of the
              database is not set up. Whoever installed OpenPlan for your agency can finish the
              setup, and then assignment will work here.
            </p>
            <OperatorDetail>
              <p>Migration 20260811000006 adds the assignee column. Apply the pending migrations and reload.</p>
            </OperatorDetail>
          </div>
        ) : null}
        {scope === "unassigned" && !departedIncludedInUnassigned ? (
          <p className="module-note">
            This list shows work with nobody assigned to it. Work left behind by someone who has
            since left the team could not be included: the team roster was unavailable, or the
            team is larger than this filter can carry. Switch to{" "}
            {MY_WORK_SCOPE_LABELS.all_projects} to see it.
          </p>
        ) : null}
      </PageHeader>

      {participantWork&&<ContractParticipantWork work={participantWork}/>}

      <MyWorkScopeToggles scope={scope} />

      <article className="module-section-surface">
        <h2 className="module-section-title">{MY_WORK_BLOCK_HEADINGS.deadlines}</h2>
        <p className="module-section-description">{BLOCK_NOTES.deadlines}</p>
        {blocks.deadlines.length > 0 ? (
          <div className="module-record-list">
            {blockHasUnreadableSource("deadlines") ? <p className="module-note">Some due dates are unavailable.</p> : null}
              {blocks.deadlines.map((item) => (
              <WorkItemRow key={`${item.sourceId}-${item.id}`} item={item} roster={roster} timeZone={timeZone} />
            ))}
          </div>
        ) : personalIsUnreadable ? (
          <p className="module-empty-state">
            We could not check all due dates. You may still have work due.
          </p>
        ) : (
          <div className="module-empty-state">
            <p>
              {scope === "assigned"
                ? isViewer
                  ? "Nothing is assigned to you. Viewers can read everything here but are not given project work. The shared deadlines below are what this page can show you."
                  : "Nothing dated is assigned to you right now."
                : scope === "unassigned"
                  ? "Every piece of dated project work here has someone on it."
                  : "No project here has any dated work open."}
            </p>
            <p className="module-note">
              Try another view. Unassigned work and other people&apos;s deadlines are one click
              away, and work is assigned from its own project page.
            </p>
            <MyWorkScopeToggles scope={scope} label="Deadline filters" />
          </div>
        )}
      </article>

      {/*
        The issues block appears only when it has something to say: either
        issues, or the fact that it could not be read. An empty issues panel
        under an already-empty deadline panel is two ways of saying nothing.
      */}
      {blocks.undated.length > 0 || blockHasUnreadableSource("undated") ? (
        <article className="module-section-surface">
          <h2 className="module-section-title">{MY_WORK_BLOCK_HEADINGS.undated}</h2>
          <p className="module-section-description">{BLOCK_NOTES.undated}</p>
          {blocks.undated.length > 0 ? (
            <div className="module-record-list">
              {blockHasUnreadableSource("undated") ? <p className="module-note">Some work without a due date is unavailable.</p> : null}
                {blocks.undated.map((item) => (
                <WorkItemRow key={`${item.sourceId}-${item.id}`} item={item} roster={roster} timeZone={timeZone} />
              ))}
            </div>
          ) : blockHasUnreadableSource("undated") ? (
            <p className="module-empty-state">
              We could not check all work without a due date.
            </p>
          ) : (
            <p className="module-empty-state">No undated work is on this list.</p>
          )}
        </article>
      ) : null}

      <article className="module-section-surface">
        <h2 className="module-section-title">{MY_WORK_BLOCK_HEADINGS.blocked_projects}</h2>
        <p className="module-section-description">{BLOCK_NOTES.blocked_projects}</p>
        {blocks.blocked_projects.length > 0 ? (
          <div className="module-record-list">
            {blocks.blocked_projects.map((item) => (
              <WorkItemRow key={`${item.sourceId}-${item.id}`} item={item} roster={roster} timeZone={timeZone} />
            ))}
          </div>
        ) : blockHasUnreadableSource("blocked_projects") ? (
          <p className="module-empty-state">
            The decision history is unavailable. We could not check for holds.
          </p>
        ) : (
          <p className="module-empty-state">
            No review step has a recorded hold in effect.
          </p>
        )}
      </article>

      <article className="module-section-surface" data-testid="my-work-needs-review">
        <h2 className="module-section-title">{MY_WORK_BLOCK_HEADINGS.needs_review}</h2>
        <p className="module-section-description">{BLOCK_NOTES.needs_review}</p>
        {blocks.needs_review.length > 0 ? (
          <div className="module-record-list">
            {blocks.needs_review.map((item) => (
              <WorkItemRow key={`${item.sourceId}-${item.id}`} item={item} roster={roster} timeZone={timeZone} />
            ))}
          </div>
        ) : null}
        {unreadableReviewLanes.length > 0 ? (
          <p className="module-empty-state" data-testid="my-work-needs-review-unreadable">
            {`${unreadableReviewLanes.join(" and ")} could not be read, so `}
            {blocks.needs_review.length > 0
              ? "this list is incomplete."
              : "we could not check for pending reviews."}
          </p>
        ) : blocks.needs_review.length === 0 ? (
          <p className="module-empty-state">
            {isViewer
              ? "Nothing is waiting for your decision. Comments, drafts and failed runs are listed only for people who can edit."
              : `No items are listed for review. Failed model runs appear here for ${FAILED_RUN_QUEUE_WINDOW_DAYS} days.`}
          </p>
        ) : null}
      </article>

      <article className="module-section-surface">
        <h2 className="module-section-title">{MY_WORK_BLOCK_HEADINGS.workspace_deadlines}</h2>
        <p className="module-section-description">{BLOCK_NOTES.workspace_deadlines}</p>
        {blocks.workspace_deadlines.length > 0 ? (
          <div className="module-record-list">
            {blockHasUnreadableSource("workspace_deadlines") ? <p className="module-note">Some shared deadlines are unavailable.</p> : null}
              {blocks.workspace_deadlines.map((item) => (
              <WorkItemRow key={`${item.sourceId}-${item.id}`} item={item} roster={roster} timeZone={timeZone} />
            ))}
          </div>
        ) : blockHasUnreadableSource("workspace_deadlines") ? (
          <p className="module-empty-state">
            We could not check all shared deadlines.
          </p>
        ) : (
          <p className="module-empty-state">
            No shared deadlines are listed.
          </p>
        )}
      </article>
    </section>
  );
}
