import Link from "next/link";
import { ActivitySquare, ArrowRight, GitBranch } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import type { ProjectSpineCrosslinkSummary } from "@/lib/projects/project-spine-crosslinks";
import {
  formatProjectSpineReadinessStatus,
  type ProjectSpineReadinessRollup,
} from "@/lib/projects/spine-readiness";
import { fmtDateTime } from "./_helpers";

// Links and freshness answer different questions. Keep both existing section anchors for saved links.

// Keep the status column aligned with its heading. Longer labels wrap within it.
const outputColumns = "md:grid-cols-[minmax(0,0.75fr)_8.5rem_minmax(0,1.25fr)]";

function readinessClass(readiness: string) {
  switch (readiness) {
    case "ready":
      return "border-emerald-500/35 bg-emerald-50/45 text-emerald-950 dark:border-emerald-900/70 dark:bg-emerald-950/20 dark:text-emerald-50";
    case "attention":
      return "border-amber-500/40 bg-amber-50/60 text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/25 dark:text-amber-50";
    default:
      return "border-border/80 bg-background/80 text-foreground";
  }
}

function readinessRailClass(readiness: string) {
  switch (readiness) {
    case "ready":
      return "bg-emerald-500/75";
    case "attention":
      return "bg-amber-500/85";
    default:
      return "bg-muted-foreground/35";
  }
}

export function ProjectSpineBoard({
  summary,
  rollup,
  timeZone,
}: {
  summary: ProjectSpineCrosslinkSummary;
  rollup: ProjectSpineReadinessRollup;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
}) {
  const firstCheck =
    rollup.lanes.find((lane) => lane.status === "stale_needs_review") ??
    rollup.lanes.find((lane) => lane.status === "unreadable") ??
    rollup.lanes.find((lane) => lane.status === "schema_pending") ??
    rollup.lanes.find((lane) => lane.status === "missing_not_linked");

  return (
    <article id="project-spine-crosslinks" tabIndex={-1} className="module-section-surface scroll-mt-24">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
            <GitBranch className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Linked project records</h2>
            <p className="module-section-description">
              Check which records are current, missing or due for review. Staff decide whether a change affects the project.
            </p>
          </div>
        </div>
        <StatusBadge tone={rollup.tone}>{rollup.label}</StatusBadge>
      </div>

      <div className="mt-5 rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(13rem,18rem)] md:items-start">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Link status</h3>
            <p className="mt-2 text-label font-semibold text-muted-foreground">
              {summary.boardState === "unreadable"
                ? "Could not load"
                : summary.boardState === "schema_pending"
                  ? "Not set up yet"
                  : summary.boardState === "empty"
                    ? "Nothing linked yet"
                    : "Next steps"}
            </p>
            <p className="mt-2 text-sm text-foreground">{summary.stateHeadline}</p>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {summary.stateDetail}
            </p>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {summary.stateNextAction}
          </p>
        </div>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)]">
        <div className="module-record-list">
          {summary.rows.map((row) => (
            <article key={row.id} className={`module-record-row min-w-0 ${readinessClass(row.readiness)}`}>
              <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${readinessRailClass(row.readiness)}`} />
              <div className="space-y-2 pl-2">
                <Link
                  href={row.href}
                  className="block rounded-sm underline-offset-4 hover:underline"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h3 className="module-record-title">{row.lane}</h3>
                    <span className="inline-flex items-center gap-1 text-sm font-medium underline">
                      {row.actionLabel}<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className="module-record-stamp">{row.statusLabel}</p>
                    <span className="text-xs font-medium">
                      {row.sourceState === "unreadable" ? "Unavailable"
                        : row.sourceState === "schema_pending" ? "Setup needed"
                          : row.readiness === "ready" ? "Ready" : row.readiness === "attention" ? "Needs review" : "Not linked"}
                    </span>
                  </div>
                </Link>
                <p className="text-sm leading-relaxed">{row.headline}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{row.detail}</p>
                <p className="text-sm leading-relaxed">{row.nextAction}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-semibold">Limits. </span>{row.caveat}
                </p>
                <details className="text-sm">
                  <summary className="cursor-pointer py-1 font-medium">
                    {row.sourceLabel}<span className="sr-only"> for {row.lane}</span>
                  </summary>
                  <div className="space-y-2 text-sm text-muted-foreground">
                    <p>{row.sourceDetail}</p>
                    <p>{row.evidence}</p>
                  </div>
                </details>
              </div>
            </article>
          ))}
        </div>

        <aside className="rounded-[0.5rem] border border-border/70 bg-background/75 p-4">
          <h3 className="text-sm font-semibold text-foreground">Record status</h3>
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <div><dt>Ready</dt><dd>{summary.readyCount}</dd></div>
            <div><dt>Review</dt><dd>{summary.attentionCount}</dd></div>
            <div><dt>Missing</dt><dd>{summary.missingCount}</dd></div>
            {summary.schemaPendingCount > 0 ? <div><dt>Pending setup</dt><dd>{summary.schemaPendingCount}</dd></div> : null}
            {summary.unreadableCount > 0 ? <div><dt>Unreadable</dt><dd>{summary.unreadableCount}</dd></div> : null}
          </dl>
          <Link
            href={summary.leadAction.href}
            className="mt-4 inline-flex items-center gap-2 text-sm font-semibold underline underline-offset-4"
          >
            {summary.leadAction.actionLabel}
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </aside>
      </div>

      <div id="project-spine-readiness" tabIndex={-1} className="mt-6 scroll-mt-24 border-t border-border/70 pt-6">
        <div className="grid gap-4 lg:grid-cols-[0.86fr_1.14fr]">
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.45rem] border border-border/70 bg-card text-muted-foreground">
                <ActivitySquare className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Record currency</h3>
                <p className="mt-1 text-sm text-muted-foreground">{rollup.headline}</p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{rollup.detail}</p>
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-3 gap-3 text-sm">
              <div className="border-l border-emerald-500/35 pl-3">
                <dt className="text-label font-semibold text-muted-foreground">Current</dt>
                <dd className="mt-1 text-xl font-semibold text-foreground">{rollup.readyCount}</dd>
              </div>
              <div className="border-l border-amber-500/45 pl-3">
                <dt className="text-label font-semibold text-muted-foreground">Review</dt>
                <dd className="mt-1 text-xl font-semibold text-foreground">{rollup.staleCount}</dd>
              </div>
              <div className="border-l border-slate-300 pl-3 dark:border-slate-700">
                <dt className="text-label font-semibold text-muted-foreground">Missing</dt>
                <dd className="mt-1 text-xl font-semibold text-foreground">{rollup.missingCount}</dd>
              </div>
            </dl>

            <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
              Latest source change: {rollup.latestSourceUpdatedAt ? fmtDateTime(rollup.latestSourceUpdatedAt, timeZone) : "Not available"}
              {rollup.reviewedAgainstAt ? ` · Reviewed against packet ${fmtDateTime(rollup.reviewedAgainstAt, timeZone)}` : " · No generated packet baseline yet"}
            </p>
            {firstCheck ? (
              <div className="mt-4 rounded-[0.55rem] border border-border/70 bg-card/70 p-3 text-sm leading-relaxed">
                <p className="text-label font-semibold text-muted-foreground">
                  First review
                </p>
                <p className="mt-1 font-semibold text-foreground">{firstCheck.label}</p>
                <p className="mt-1 text-muted-foreground">{firstCheck.detail}</p>
              </div>
            ) : null}
          </div>

          <div className="overflow-hidden rounded-[0.75rem] border border-border/70 bg-card/70">
            <div className={`hidden gap-3 border-b border-border/70 px-4 py-3 text-label font-semibold text-muted-foreground md:grid ${outputColumns}`}>
              <span>Output</span>
              <span>Status</span>
              <span className="hidden md:block">What changed</span>
            </div>
            <div className="divide-y divide-border/70">
              {rollup.lanes.map((lane) => (
                <div key={lane.key} className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 px-4 py-3 md:gap-3 ${outputColumns}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">{lane.label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{lane.countLabel}</p>
                  </div>
                  <div>
                    <StatusBadge tone={lane.tone} className="min-h-7 max-w-full whitespace-normal [overflow-wrap:anywhere]">
                      {formatProjectSpineReadinessStatus(lane.status)}
                    </StatusBadge>
                  </div>
                  <div className="col-span-2 min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere] md:col-span-1">
                    <p className="font-medium text-foreground/90">{lane.headline}</p>
                    <details className="mt-1">
                      <summary className="cursor-pointer py-1 text-xs font-medium">
                        Details<span className="sr-only"> for {lane.label}</span>
                      </summary>
                      <p className="text-muted-foreground">{lane.detail}</p>
                    </details>
                    <p className="mt-1 text-label text-muted-foreground">
                      Source {lane.latestSourceUpdatedAt ? fmtDateTime(lane.latestSourceUpdatedAt, timeZone) : "not recorded"}
                      {lane.reviewedAgainstAt ? ` · Baseline ${fmtDateTime(lane.reviewedAgainstAt, timeZone)}` : " · No packet baseline"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
