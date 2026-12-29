import Link from "next/link";
import { FileClock } from "lucide-react";
import { CitedRunLine } from "@/components/projects/cited-run-line";
import { StatusBadge } from "@/components/ui/status-badge";
import type { CitedRuns } from "@/lib/stage-gates/project-runs";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { fmtDateTime } from "./_helpers";
import type { TimelineItem } from "./_types";

/**
 * The project's one activity feed, lifted out of the evidence panel so it sits
 * with the record it summarises — the risks, issues, decisions and meetings it
 * is largely built from — rather than under the aerial missions.
 *
 * The feed itself is unchanged: same ordering (the page still builds it with
 * `buildProjectTimelineItems`), same empty sentence, same two-column grid.
 */
export function ProjectActivityTimeline({ timelineItems, citedRuns, timeZone, deliverableReadState = "readable" }: {
  timelineItems: TimelineItem[];
  citedRuns?: CitedRuns;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
  deliverableReadState?: "readable" | "pending" | "unreadable";
}) {
  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <FileClock className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Project activity</h2>
          </div>
        </div>
      </div>
      {deliverableReadState !== "readable" ? (
        <p className="mt-5 text-sm" role="status">{deliverableReadState === "pending"
          ? "Deliverable activity is unavailable while project input setup is pending."
          : "Deliverable activity could not be read."} This feed may be incomplete.</p>
      ) : null}
      {timelineItems.length === 0 && deliverableReadState !== "readable" ? null : timelineItems.length === 0 ? (
        <div className="module-empty-state mt-5 text-sm">No project activity yet.</div>
      ) : (
        <div className="mt-5 grid gap-3 xl:grid-cols-2">
          {timelineItems.map((item) => (
            <div key={item.id} className="module-record-row">
              <div className="module-record-main">
                <div className="module-record-kicker">
                  <StatusBadge tone={item.tone}>{item.badge}</StatusBadge>
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h3 className="module-record-title">{item.title}</h3>
                    <p className="module-record-stamp">{item.dayOnly ? formatWorkDeadlineDate(item.at, timeZone) : fmtDateTime(item.at, timeZone)}</p>
                  </div>
                  <p className={item.runHref ? "module-record-summary line-clamp-3 whitespace-pre-line" : "module-record-summary"}>{item.description}</p>
                  {item.notMeasured ? <p className="module-record-summary">{item.notMeasured}</p> : null}
                  <CitedRunLine citation={item.citedRun} runs={citedRuns} />
                  {item.runHref ? <Link href={item.runHref} className="text-sm font-semibold underline">Open full run</Link> : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
