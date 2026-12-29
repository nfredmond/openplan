import { EngagementAppendixReadinessNote } from "@/components/engagement/engagement-appendix-readiness-note";
import { EngagementReportCreateButton } from "@/components/engagement/engagement-report-create-button";
import { MetaItem, MetaList } from "@/components/ui/meta-item";
import { StateBlock } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { titleizeEngagementValue } from "@/lib/engagement/catalog";
import type { EngagementCommentMatrixPreview } from "@/lib/engagement/comment-matrix";
import type {
  getEngagementHandoffReadiness,
  getEngagementPublicReviewCopyGuard,
} from "@/lib/engagement/readiness";
import type { summarizeEngagementItems } from "@/lib/engagement/summary";
import { getReportPacketActionLabel } from "@/lib/reports/catalog";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * "Is this campaign ready to hand to planning" — the readiness verdict, the
 * coverage tiles, the copy guard and the packet button, lifted OUT of the
 * campaign detail page.
 *
 * WHY IT MOVED. `src/app/(app)/**\/page.tsx` carries a 1200-line eslint ceiling
 * and the console had run out of headroom, the same reason
 * `EngagementAppendixReadinessNote` moved before it. The ceiling exists to be
 * extracted against rather than raised. Behaviour is unchanged: same markup,
 * same copy, over values the page had already computed.
 *
 * WHAT IS NOT COSMETIC HERE. `readsIncomplete` is the honesty seam. Every check
 * in this verdict is computed over reads the page performed, and a read that
 * FAILED produces exactly the same "open check" as work that was never done —
 * so when any of them failed the verdict says it is incomplete rather than
 * letting a moderator act on a finding nothing established. Likewise
 * `itemsUnreadable` is threaded in rather than inferred from an empty
 * `counts`: "No intake items yet" out of a broken query tells an agency its
 * community did not respond.
 *
 * A SERVER COMPONENT on purpose; only the packet button inside it is a client
 * component, and it already was.
 */
export function CampaignHandoffReadinessSection({
  handoffReadiness,
  publicReviewCopyGuard,
  counts,
  appendixReadiness,
  commentMatrixPreview,
  campaign,
  coveredProjects,
  projectCoverageUnreadable = false,
  project,
  projectUnreadable,
  readsIncomplete,
  itemsUnreadable,
  primarySource,
  reportCount,
  linkedReportCount,
  packetAttentionCount,
  recommendedReport,
  canCreateReport,
  calendar,
}: {
  calendar: WorkspaceCalendar | null;
  /** reports.write, as the report create route checks. */
  canCreateReport: boolean;
  handoffReadiness: ReturnType<typeof getEngagementHandoffReadiness>;
  publicReviewCopyGuard: ReturnType<typeof getEngagementPublicReviewCopyGuard>;
  counts: ReturnType<typeof summarizeEngagementItems>;
  appendixReadiness: ReturnType<typeof summarizeEngagementItems>["appendixReadiness"];
  commentMatrixPreview: EngagementCommentMatrixPreview;
  campaign: {
    id: string;
    title: string;
    summary: string | null;
    status: string;
    engagement_type: string;
    project_id: string | null;
    allow_public_submissions: boolean;
    submissions_closed_at: string | null;
    created_at: string;
    updated_at: string;
  };
  coveredProjects?: Array<{ id: string; name: string }>;
  projectCoverageUnreadable?: boolean;
  project: { name?: string | null; status?: string | null; summary?: string | null } | null;
  projectUnreadable: boolean;
  readsIncomplete: boolean;
  itemsUnreadable: boolean;
  primarySource: ReturnType<typeof summarizeEngagementItems>["sourceSummaries"][number] | null;
  reportCount: number;
  linkedReportCount: number;
  packetAttentionCount: number;
  recommendedReport: { id: string; title: string; packetFreshness: { label: string; detail: string } } | null;
}) {
  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Handoff readiness</p>
          <h2 className="module-section-title">Planning handoff readiness</h2>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        <div className="module-record-row">
          <div className="module-record-head">
            <div className="module-record-main">
              <div className="module-record-kicker">
                <StatusBadge tone={handoffReadiness.tone}>{handoffReadiness.label}</StatusBadge>
                <StatusBadge tone="neutral">{handoffReadiness.completeCount}/{handoffReadiness.totalChecks} checks complete</StatusBadge>
              </div>
              <h3 className="module-record-title text-[1rem]">Handoff checks</h3>
              <p className="module-record-summary">{handoffReadiness.nextAction}</p>
              {readsIncomplete ? (
                <p className="module-record-summary">
                  Some records could not be read, so these checks are incomplete. An open check here
                  may not mean work is missing.
                </p>
              ) : null}
            </div>
          </div>
          <MetaList>
            {handoffReadiness.checks.map((check) => (
              <MetaItem key={check.id}>
                {check.passed ? "Pass" : "Open"} · {check.label}
              </MetaItem>
            ))}
          </MetaList>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {handoffReadiness.checks.map((check) => (
            <div key={check.id} className="module-summary-card">
              <p className="module-summary-label">{check.label}</p>
              <p className="module-summary-value text-lg">{check.passed ? "Ready" : "Open"}</p>
              <p className="module-summary-detail">{check.detail}</p>
            </div>
          ))}
        </div>

        <div className="module-record-row">
          <div className="module-record-head">
            <div className="module-record-main">
              <div className="module-record-kicker">
                <StatusBadge tone={projectUnreadable ? "warning" : project ? "success" : "neutral"}>
                  {projectUnreadable ? "Project unavailable" : project ? "Linked project" : "No linked project"}
                </StatusBadge>
                {project?.status ? <StatusBadge tone="neutral">{titleizeEngagementValue(project.status)}</StatusBadge> : null}
              </div>
              <h3 className="module-record-title text-[1rem]">
                {projectUnreadable
                  ? "The linked project could not be read"
                  : project?.name ?? "No project linked yet"}
              </h3>
              <p className="module-record-summary">
                {projectUnreadable
                  ? "This campaign is linked to a project, but that project could not be read."
                  : project
                    ? project.summary || "This project has no summary yet."
                    : "Link the project this campaign supports."}
              </p>
            </div>
          </div>
          <MetaList>
            <MetaItem>Campaign status {titleizeEngagementValue(campaign.status)}</MetaItem>
            {itemsUnreadable ? null : (
              <>
                <MetaItem>Recent activity {counts.recentActivity.count} items</MetaItem>
                <MetaItem>{counts.geographyCoverage.geolocatedItems} with a location</MetaItem>
              </>
            )}
            <MetaItem>{reportCount} linked reports</MetaItem>
          </MetaList>
        </div>

        {/*
          EVERY FIGURE BELOW IS COUNTED FROM THE CAMPAIGN'S COMMENTS, so when
          that read failed they are withheld as a block rather than gated one at
          a time. Gating them one at a time is how the first pass left "0
          uncategorized" rendering with a SUCCESS tone on a campaign whose
          comments could not be read — a green verdict that the backlog is clean,
          produced by a query that never returned. It also made the page's own
          disclosure sentence false: it promises that anything depending on a
          failed read "is shown as unavailable rather than as zero".
        */}
        {itemsUnreadable ? (
          <StateBlock
            tone="danger"
            title="Comment counts unavailable"
            description="This campaign's comments could not be read, so nothing here can be counted. This does not mean nobody commented."
          />
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <div className="module-summary-card">
                <p className="module-summary-label">To review</p>
                <p className="module-summary-value">{counts.moderationQueue.actionableCount}</p>
                <p className="module-summary-detail">
                  {counts.moderationQueue.pendingCount} pending and {counts.moderationQueue.flaggedCount} flagged.
                </p>
              </div>
              <div className="module-summary-card">
                <p className="module-summary-label">With a category</p>
                <p className="module-summary-value">{counts.categorizedItems}</p>
                <p className="module-summary-detail">
                  {counts.uncategorizedItemsNeedingCategory} item{counts.uncategorizedItemsNeedingCategory === 1 ? " still needs" : "s still need"} a category.
                </p>
              </div>
              <div className="module-summary-card">
                <p className="module-summary-label">With a location</p>
                <p className="module-summary-value">{Math.round(counts.geographyCoverage.geolocatedShare * 100)}%</p>
                <p className="module-summary-detail">
                  {counts.geographyCoverage.geolocatedItems} with a location, {counts.geographyCoverage.nonGeolocatedItems} without.
                </p>
              </div>
            </div>

            <div className="module-note border-sky-300/40 bg-sky-50/70 dark:border-sky-900 dark:bg-sky-950/20">
              <h3 className="text-sm font-semibold text-foreground">Items for map export</h3>
              <p className="mt-2 text-sm font-semibold text-foreground">
                {counts.exportCoverage.mapReadyItems} approved item{counts.exportCoverage.mapReadyItems === 1 ? "" : "s"} ready for map export
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {counts.exportCoverage.handoffReadyWithoutLocation > 0
                  ? `${counts.exportCoverage.handoffReadyWithoutLocation} approved item${counts.exportCoverage.handoffReadyWithoutLocation === 1 ? " needs" : "s need"} a location to appear in map exports.`
                  : counts.moderationQueue.readyForHandoffCount > 0
                    ? "Every approved item with a category has a location."
                    : "Approve and categorize items that have a location to export them."}
              </p>
            </div>

            <EngagementAppendixReadinessNote
              appendixReadiness={appendixReadiness}
              commentMatrixPreview={commentMatrixPreview}
              calendar={calendar}
            />
          </>
        )}

        <div className="module-note border-slate-300/50 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/30">
          <div className="module-record-kicker">
            <StatusBadge tone={publicReviewCopyGuard.tone}>{publicReviewCopyGuard.label}</StatusBadge>
            <StatusBadge tone={campaign.submissions_closed_at ? "neutral" : campaign.allow_public_submissions ? "warning" : "neutral"}>
              {campaign.submissions_closed_at ? "Submissions closed" : campaign.allow_public_submissions ? "Submissions may be open" : "Public submissions off"}
            </StatusBadge>
          </div>
          <h3 className="mt-3 text-sm font-semibold text-foreground">Before you publish</h3>
          <p className="mt-2 text-sm text-muted-foreground">{publicReviewCopyGuard.summary}</p>
          <p className="mt-2 text-sm text-muted-foreground">{publicReviewCopyGuard.nextCopyAction}</p>
          <div className="mt-3">
            <MetaList>
              {publicReviewCopyGuard.guardrails.map((guardrail) => (
                <MetaItem key={guardrail}>{guardrail}</MetaItem>
              ))}
            </MetaList>
          </div>
        </div>

        <div className="grid gap-3 xl:grid-cols-2">
          {/*
            The "0 uncategorized" badge here is the sharpest case in the whole
            section: its tone is SUCCESS when the count is zero, so an unread
            comment table rendered a green verdict that the moderation backlog is
            clean. A tone is a finding, not a number, and a failed read cannot
            reach one.
          */}
          {itemsUnreadable ? null : (
            <article className="module-record-row">
              <div className="module-record-head">
                <div className="module-record-main">
                  <div className="module-record-kicker">
                    <StatusBadge tone={counts.moderationQueue.readyForHandoffCount > 0 ? "success" : "neutral"}>
                      {counts.moderationQueue.readyForHandoffCount} ready for a report
                    </StatusBadge>
                    <StatusBadge tone={counts.moderationQueue.uncategorizedCount > 0 ? "warning" : "success"}>
                      {counts.moderationQueue.uncategorizedCount} uncategorized
                    </StatusBadge>
                  </div>
                  <h3 className="module-record-title text-[1rem]">Comments for planning review</h3>
                  <p className="module-record-summary">
                    Approved items with a category can go in a report.
                  </p>
                </div>
              </div>
              <MetaList>
                <MetaItem>{counts.statusCounts.approved} approved total</MetaItem>
                <MetaItem>{counts.moderationQueue.readyForHandoffCount} approved with a category</MetaItem>
                <MetaItem>{counts.moderationQueue.itemsWithNotesCount} with review notes</MetaItem>
              </MetaList>
            </article>
          )}

          <article className="module-record-row">
            <div className="module-record-head">
              <div className="module-record-main">
                <div className="module-record-kicker">
                  <StatusBadge tone="info">
                    {itemsUnreadable
                      ? "Sources unavailable"
                      : primarySource
                        ? `Top source: ${titleizeEngagementValue(primarySource.sourceType).toLowerCase()}`
                        : "No comments yet"}
                  </StatusBadge>
                  {itemsUnreadable ? null : (
                    <StatusBadge tone="neutral">{counts.recentActivity.count} recent items</StatusBadge>
                  )}
                </div>
                <h3 className="module-record-title text-[1rem]">Recent comment sources</h3>
                <p className="module-record-summary">
                  {itemsUnreadable
                    ? "The comments could not be read, so their sources are unknown."
                    : primarySource
                      ? `${titleizeEngagementValue(primarySource.sourceType)} is the largest source, with ${primarySource.count} item${primarySource.count === 1 ? "" : "s"}.`
                      : "Nothing has been submitted yet."}
                </p>
              </div>
            </div>
            {itemsUnreadable ? null : (
              <MetaList>
                <MetaItem>{counts.recentActivity.byStatus.pending} recent and pending</MetaItem>
                <MetaItem>{counts.recentActivity.byStatus.flagged} recent and flagged</MetaItem>
                <MetaItem>Last activity {formatWorkspaceRecordTime(counts.lastActivityAt, calendar)}</MetaItem>
              </MetaList>
            )}
          </article>
        </div>

        <article className="module-record-row">
          <div className="module-record-head">
            <div className="module-record-main">
              <div className="module-record-kicker">
                <StatusBadge tone={campaign.project_id ? "success" : "warning"}>
                  {campaign.project_id ? "Linked project" : "No linked project"}
                </StatusBadge>
                {itemsUnreadable ? null : (
                  <StatusBadge tone={counts.moderationQueue.readyForHandoffCount > 0 ? "success" : "neutral"}>
                    {counts.moderationQueue.readyForHandoffCount} ready for a report
                  </StatusBadge>
                )}
              </div>
              <h3 className="module-record-title text-[1rem]">Handoff report</h3>
              <p className="module-record-summary">
                Create a project report that lists this campaign as a source.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <MetaList>
              {itemsUnreadable ? null : (
                <>
                  <MetaItem>{counts.totalItems} total items</MetaItem>
                  <MetaItem>{counts.moderationQueue.actionableCount} to review</MetaItem>
                </>
              )}
              <MetaItem>{reportCount} existing project reports</MetaItem>
              <MetaItem>{packetAttentionCount} report{packetAttentionCount === 1 ? " needs" : "s need"} attention</MetaItem>
            </MetaList>
            {/*
              THE ONE PLACE A FAILED READ WOULD OUTLIVE THE RENDER. This button
              does not merely display `counts` — it writes them, through
              `buildEngagementHandoffProvenance`, into the packet's stored
              provenance. Seeded from an unread comment table, the report would
              carry "0 total items, 0 ready for handoff" as a captured fact about
              this campaign at this timestamp, and that record travels to whoever
              the packet is handed to. Withholding the seed is not withholding
              the planner's data: the comments are unavailable to this render,
              the packet can be created the moment the read succeeds, and every
              other route to reporting is untouched.
            */}
            {!canCreateReport ? null : projectCoverageUnreadable ? (
              <p role="status">A report cannot be created because this campaign&apos;s projects could not be read. Refresh and try again.</p>
            ) : itemsUnreadable ? (
              <p className="max-w-md text-sm text-muted-foreground">
                A report cannot be created until the comments can be read, because it would record zero
                comments.
              </p>
            ) : (
              <EngagementReportCreateButton
                campaign={campaign}
                coveredProjects={coveredProjects}
                counts={counts}
                existingReportGuidance={
                  recommendedReport && (coveredProjects?.length ?? 0) <= 1
                    ? {
                        reportCount: linkedReportCount,
                        packetAttentionCount,
                        recommendedReportId: recommendedReport.id,
                        recommendedReportTitle: recommendedReport.title,
                        recommendedAction: getReportPacketActionLabel(recommendedReport.packetFreshness.label),
                        recommendedDetail: recommendedReport.packetFreshness.detail,
                      }
                    : null
                }
              />
            )}
          </div>
        </article>
      </div>
    </article>
  );
}
