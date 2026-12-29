import Link from "next/link";

import { formatCurrency } from "@/lib/grants/award-currency";
import { fundingGapText, GAP_LEAVES_OUT, type ProjectFundingStackSummary } from "@/lib/projects/funding";

export type ProjectFundingGap = {
  project: { id: string; name: string };
  summary: ProjectFundingStackSummary;
};

/**
 * The projects still short of their funding need, as the project page works it
 * out. A project whose award amounts cannot be added up yet is listed after
 * them, so its absence is not read as fully funded.
 */
export function GrantsFundingGapsSection({
  gaps,
  notAssessed,
  needsRecorded,
  needsUnread,
}: {
  /** Largest first. */
  gaps: ProjectFundingGap[];
  notAssessed: ProjectFundingGap[];
  /** Whether any project has a funding need entered. */
  needsRecorded: boolean;
  needsUnread: boolean;
}) {
  const href = (projectId: string) => `/projects/${projectId}#project-funding-opportunities`;
  return (
    <article id="grants-funding-gaps" className="module-section-surface scroll-mt-24">
      <div className="module-section-heading">
        <h2 className="module-section-title">Projects with a funding gap</h2>
        <p className="module-section-description">Funding need less awards and pursued grants, {GAP_LEAVES_OUT}.</p>
      </div>
      {needsUnread ? (
        <p className="mt-4 text-sm" role="status">Funding needs could not be loaded, so gaps are not shown.</p>
      ) : gaps.length + notAssessed.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {needsRecorded ? "No project with a funding need has a gap." : "No project has a funding need yet."}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border/70 border-y border-border/70">
          {[...gaps, ...notAssessed].map(({ project, summary }) => (
            <li key={project.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
              <Link href={href(project.id)} className="min-w-0 font-semibold underline [overflow-wrap:anywhere]">
                {project.name}
              </Link>
              {summary.hasTargetNeed ? (
                <span className="text-muted-foreground">
                  <strong className="font-semibold tabular-nums text-foreground">
                    {fundingGapText(formatCurrency(summary.unfundedAfterLikelyAmount), summary)}
                  </strong>{" "}
                  of {formatCurrency(summary.fundingNeedAmount)}
                </span>
              ) : (
                <span className="text-muted-foreground">Not assessed</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
