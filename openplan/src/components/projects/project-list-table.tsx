import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { CartographicSelectionLink } from "@/components/cartographic/cartographic-selection-link";
import type { AerialProjectPosture } from "@/lib/aerial/public";
import { formatMoney } from "@/lib/money/format";
import { percentUsedText, type ProjectPortfolioRow } from "@/lib/projects/portfolio";
import { titleize } from "@/lib/reports/catalog";
import { projectPlanTypeLabel } from "@/lib/projects/project-record-fields";
import { projectPhaseText, projectStatusText } from "@/lib/projects/status-report";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

/**
 * The one project list on /projects: a table where there is room for its four
 * columns, compact rows where there is not. It is one set of markup, so the two
 * layouts cannot disagree about a fact or an order. The switch follows the width
 * of the list itself, because the side panel can narrow it on a wide screen.
 * The roles are written out because a table element shown as a block loses them.
 *
 * "—" IS A REAL ANSWER HERE, AND IT CARRIES ITS REASON. A deadline that could
 * not be read is a dash with the reason as its `title`; the page's banner or the
 * note under the count says the same in full. No cell falls back to zero.
 *
 * The page orders the rows. Nothing here sorts.
 */

export type ProjectListTableRow = {
  id: string;
  name: string;
  summary: string | null;
  status: string;
  plan_type: string;
  delivery_phase: string;
  created_at: string;
  updated_at: string;
  portfolio: ProjectPortfolioRow;
  reportSummary: {
    totalCount: number;
    attentionCount: number;
    evidenceUnavailable: boolean;
    evidenceBackedCount: number;
    comparisonBackedCount: number;
    governanceHoldCount: number;
  };
  /** What the reports need next. `href` is null when there is no report to open. */
  packetCommand: { label: string; detail: string; href: string | null };
  grantModelingReadiness: { label: string } | null;
  rtpSummary: { totalCount: number; constrainedCount: number };
  aerialPosture: AerialProjectPosture | null;
};

function Chip({ children, value }: { children: string; value: string | number }) {
  return (
    <span className="module-record-chip">
      <span>{children}</span>
      <strong>{value}</strong>
    </span>
  );
}

const CELL =
  "grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-x-3 text-left @4xl:table-cell @4xl:py-3 @4xl:pr-4";

/** The column's name, repeated in the cell only where the header row is hidden. */
function CellLabel({ children }: { children: string }) {
  return <span className="text-label font-semibold leading-5 text-muted-foreground @4xl:hidden">{children}</span>;
}

function NextDue({ deadlines }: { deadlines: ProjectPortfolioRow["deadlines"] }) {
  if (!deadlines.available) {
    return (
      // Above the row-wide link, so the reason still shows on hover.
      <span className="relative z-10 text-muted-foreground" title={deadlines.unavailableReason ?? undefined}>
        —
      </span>
    );
  }
  if (!deadlines.next) return <span className="text-muted-foreground">No open delivery dates</span>;
  return (
    <div className="space-y-1">
      <p className="text-foreground">{deadlines.next.title}</p>
      <p className="text-xs text-muted-foreground">
        {titleize(deadlines.next.kind)} · {formatWorkDeadlineDate(deadlines.next.dueOn)}
      </p>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{deadlines.openDatedCount} open with a date</span>
        {deadlines.overdueCount > 0 ? (
          // The word is in the label, not only in the color.
          <span className="inline-flex items-center gap-1 rounded bg-red-500/10 px-1.5 py-0.5 text-label font-semibold text-red-700 dark:text-red-300">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            {deadlines.overdueCount} overdue
          </span>
        ) : null}
      </p>
    </div>
  );
}

function BudgetUsed({ burn }: { burn: ProjectPortfolioRow["burn"] }) {
  if (!burn.available || burn.burnPercent === null) {
    return <p className="text-muted-foreground">{burn.unavailableReason ?? "—"}</p>;
  }
  const spent = formatMoney(burn.actualToDate, { precision: "auto" });
  const budget = formatMoney(burn.budgetAmount, { precision: "auto" });
  return (
    <div className="space-y-0.5">
      <p className="text-foreground">{percentUsedText(burn.burnPercent)}</p>
      <p className="text-xs text-muted-foreground">
        {burn.basis === "deliverable_budgets"
          ? `${spent} of ${budget} in deliverable budgets`
          : `${spent} of the ${budget} project budget`}
      </p>
      {burn.coverage === "partial" ? (
        <p className="text-xs text-muted-foreground">Some deliverables have no budget</p>
      ) : null}
      {burn.unlinkedSpend !== null ? (
        <p className="text-xs text-muted-foreground">
          {formatMoney(burn.unlinkedSpend, { precision: "auto" })} more is not linked to a deliverable
        </p>
      ) : null}
    </div>
  );
}

function Reports({ project, readFailed }: { project: ProjectListTableRow; readFailed: boolean }) {
  const { reportSummary, packetCommand, grantModelingReadiness } = project;
  if (reportSummary.totalCount === 0 && !reportSummary.evidenceUnavailable) {
    return <p className="text-muted-foreground">{packetCommand.label}</p>;
  }
  return (
    <div className="space-y-1.5">
      {packetCommand.href ? (
        <Link
          href={packetCommand.href}
          className="relative z-10 inline-flex min-h-11 items-center text-foreground underline underline-offset-2 hover:text-primary @4xl:min-h-0"
        >
          {packetCommand.label}
        </Link>
      ) : (
        <p className="text-foreground">{packetCommand.label}</p>
      )}
      {/* Only when a read failed: that is a warning, not detail. */}
      {reportSummary.evidenceUnavailable ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{packetCommand.detail}</p>
      ) : null}
      <div className="module-record-meta">
        {/* "—", not 0: the count is unknown when the read failed. */}
        <Chip value={readFailed ? "—" : reportSummary.totalCount}>Reports</Chip>
        {reportSummary.attentionCount > 0 ? <Chip value={reportSummary.attentionCount}>To update or check</Chip> : null}
        {reportSummary.governanceHoldCount > 0 ? (
          <Chip value={reportSummary.governanceHoldCount}>Awaiting sign-off</Chip>
        ) : null}
        {reportSummary.evidenceBackedCount > 0 ? (
          <Chip value={reportSummary.evidenceBackedCount}>With evidence</Chip>
        ) : null}
        {reportSummary.comparisonBackedCount > 0 ? (
          <Chip value={reportSummary.comparisonBackedCount}>With comparisons</Chip>
        ) : null}
        {grantModelingReadiness ? <Chip value={grantModelingReadiness.label}>Grant review</Chip> : null}
      </div>
    </div>
  );
}

function ProjectCell({
  project,
  reportsReadFailed,
  timeZone,
}: {
  project: ProjectListTableRow;
  reportsReadFailed: boolean;
  timeZone: string;
}) {
  const { rtpSummary, aerialPosture, reportSummary } = project;
  const missionCount = aerialPosture?.missionCount ?? 0;
  const verification =
    aerialPosture?.verificationReadiness === "ready"
      ? "Ready"
      : aerialPosture?.verificationReadiness === "partial"
        ? "Partial"
        : null;
  return (
    <div className="space-y-1">
      {/* The link covers the compact row, and only this cell in the table: Safari
          lets a cell hold it in place but not a table row, and there every
          project's link would cover the whole list. */}
      <CartographicSelectionLink
        href={`/projects/${project.id}`}
        className="module-record-title inline-block no-underline underline-offset-2 after:absolute after:inset-0 after:content-[''] hover:underline"
        selection={{
          kind: "project",
          title: project.name,
          kicker: `${projectPlanTypeLabel(project.plan_type)} · ${projectPhaseText(project.delivery_phase)}`,
          avatarChar: project.name[0],
          meta: [
            { label: "status", value: projectStatusText(project.status) },
            { label: "reports", value: reportsReadFailed ? "—" : String(reportSummary.totalCount) },
            ...(reportSummary.attentionCount > 0
              ? [{ label: "need attention", value: String(reportSummary.attentionCount), tone: "warn" as const }]
              : []),
            ...(rtpSummary.totalCount > 0 ? [{ label: "RTP cycles", value: String(rtpSummary.totalCount) }] : []),
            ...(missionCount > 0 ? [{ label: "missions", value: String(missionCount) }] : []),
          ],
        }}
      >
        {project.name}
      </CartographicSelectionLink>
      <p className="text-xs font-semibold text-foreground">
        {projectStatusText(project.status)} · {projectPhaseText(project.delivery_phase)} · {projectPlanTypeLabel(project.plan_type)}
      </p>
      {project.summary ? <p className="line-clamp-2 text-sm text-muted-foreground">{project.summary}</p> : null}
      <p className="text-xs text-muted-foreground">
        Updated {formatWorkDeadlineDate(project.updated_at, timeZone)} · Created{" "}
        {formatWorkDeadlineDate(project.created_at, timeZone)}
      </p>
      {rtpSummary.totalCount > 0 || missionCount > 0 || verification ? (
        <div className="module-record-meta pt-1">
          {rtpSummary.totalCount > 0 ? <Chip value={rtpSummary.totalCount}>RTP cycles</Chip> : null}
          {rtpSummary.constrainedCount > 0 ? <Chip value={rtpSummary.constrainedCount}>Constrained</Chip> : null}
          {missionCount > 0 ? (
            <Chip value={`${missionCount} mission${missionCount === 1 ? "" : "s"}`}>Aerial</Chip>
          ) : null}
          {verification ? <Chip value={verification}>Verification</Chip> : null}
        </div>
      ) : null}
    </div>
  );
}

export function ProjectListTable({
  projects,
  reportsReadFailed,
  timeZone,
}: {
  projects: readonly ProjectListTableRow[];
  reportsReadFailed: boolean;
  /** The workspace's zone, for the days a project was updated and created. */
  timeZone: string;
}) {
  return (
    <div className="@container mt-3">
      <table
        role="table"
        aria-label="Projects"
        className="block w-full border-collapse text-sm @4xl:table @4xl:table-fixed"
      >
        <thead role="rowgroup" className="hidden @4xl:table-header-group">
          <tr role="row" className="border-b border-border/70 text-left text-label text-muted-foreground">
            <th role="columnheader" scope="col" className="w-[38%] py-2 pr-4 font-semibold">Project</th>
            <th role="columnheader" scope="col" className="w-[22%] py-2 pr-4 font-semibold">Next delivery date</th>
            <th role="columnheader" scope="col" className="w-[18%] py-2 pr-4 font-semibold">Budget used</th>
            <th role="columnheader" scope="col" className="w-[22%] py-2 font-semibold">Reports</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @4xl:table-row-group">
          {projects.map((project) => (
            <tr
              key={project.id}
              role="row"
              className="relative grid break-inside-avoid gap-2 border-t border-border/60 py-4 transition-colors hover:bg-muted/30 @4xl:static @4xl:table-row @4xl:py-0 @4xl:align-top"
            >
              <th role="rowheader" scope="row" className="block min-w-0 text-left font-normal @4xl:relative @4xl:table-cell @4xl:py-3 @4xl:pr-4">
                <ProjectCell project={project} reportsReadFailed={reportsReadFailed} timeZone={timeZone} />
              </th>
              <td role="cell" className={CELL}>
                <CellLabel>Next delivery date</CellLabel>
                <NextDue deadlines={project.portfolio.deadlines} />
              </td>
              <td role="cell" className={CELL}>
                <CellLabel>Budget used</CellLabel>
                <BudgetUsed burn={project.portfolio.burn} />
              </td>
              <td role="cell" className={CELL}>
                <CellLabel>Reports</CellLabel>
                <Reports project={project} readFailed={reportsReadFailed} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
