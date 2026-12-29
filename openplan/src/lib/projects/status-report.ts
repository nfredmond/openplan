import { addDays } from "@/lib/dashboard/coming-up";
import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import {
  hasNoProjectBudget,
  projectSpend,
  type PortfolioBurnBasis,
  type ProjectPortfolioRow,
} from "@/lib/projects/portfolio";
import {
  PROJECT_DELIVERY_PHASE_LABELS,
  PROJECT_STATUS_LABELS,
  type ProjectDeliveryPhase,
  type ProjectStatus,
} from "@/lib/projects/project-record-fields";
import { calendarDayOf } from "@/lib/time/workspace-calendar";

/**
 * The project status report as a page and as a file. Pure: both are built from
 * the same rows, and every figure is the Projects table's own
 * (`buildProjectPortfolioSummary`), so the three cannot disagree.
 */

export const STATUS_REPORT_BUDGET_BASIS: Record<PortfolioBurnBasis, string> = {
  stated_budget: "Project budget",
  deliverable_budgets: "Deliverable budgets",
};

export function projectStatusText(status: string): string {
  return PROJECT_STATUS_LABELS[status as ProjectStatus] ?? status.replace(/_/g, " ");
}

export function projectPhaseText(phase: string): string {
  return PROJECT_DELIVERY_PHASE_LABELS[phase as ProjectDeliveryPhase] ?? phase.replace(/_/g, " ");
}

function byName(left: ProjectPortfolioRow, right: ProjectPortfolioRow): number {
  return left.name.localeCompare(right.name, "en-US", { sensitivity: "base", numeric: true })
    || (left.id < right.id ? -1 : 1);
}

/** Projects with overdue work, most overdue first, and every project by name. */
export function arrangeProjectStatus(rows: readonly ProjectPortfolioRow[]): {
  overdue: ProjectPortfolioRow[];
  all: ProjectPortfolioRow[];
} {
  const all = [...rows].sort(byName);
  return {
    all,
    overdue: all
      .filter((row) => row.deadlines.available && row.deadlines.overdueCount > 0)
      .sort((left, right) => right.deadlines.overdueCount - left.deadlines.overdueCount),
  };
}

const CSV_COLUMNS = [
  "Project",
  "Status",
  "Phase",
  "Next due item",
  "Next due date",
  "Open items with a date",
  "Overdue items",
  "Budget",
  "Spent to date",
  "Spent outside any deliverable",
  "Percent used",
  "Budget basis",
  "Last updated",
  "As of",
] as const;

/** A figure that could not be read says why. A blank or a zero would read as an answer. */
function notAvailable(reason: string | null): string {
  return `Not available: ${reason ?? "no reason was recorded."}`;
}

function csvCells(row: ProjectPortfolioRow, today: string, timeZone: string): unknown[] {
  const { deadlines, burn } = row;
  const noDates = notAvailable(deadlines.unavailableReason);
  // With no budget the number columns stay empty and "Budget basis" says so once.
  const noBudget = hasNoProjectBudget(burn);
  const noFigure = noBudget ? null : notAvailable(burn.unavailableReason);
  return [
    row.name,
    projectStatusText(row.status),
    projectPhaseText(row.deliveryPhase),
    deadlines.available ? deadlines.next?.title ?? "None" : noDates,
    deadlines.available ? deadlines.next?.dueOn ?? "None" : noDates,
    deadlines.available ? deadlines.openDatedCount : noDates,
    deadlines.available ? deadlines.overdueCount : noDates,
    burn.budgetAmount ?? noFigure,
    projectSpend(burn) ?? noFigure,
    // Blank unless the budget is the deliverables' own and some spending names
    // none of them. "Percent used" leaves that part out.
    burn.actualToDate === null ? noFigure : burn.unlinkedSpend,
    burn.burnPercent ?? noFigure,
    burn.basis ? STATUS_REPORT_BUDGET_BASIS[burn.basis] : noBudget ? burn.unavailableReason : noFigure,
    calendarDayOf(row.updatedAt, timeZone) ?? notAvailable("the date could not be read."),
    today,
  ];
}

/** One line per project, by name. */
export function projectStatusCsv(
  rows: readonly ProjectPortfolioRow[],
  { today, timeZone }: { today: string; timeZone: string }
): string {
  const lines = arrangeProjectStatus(rows).all.map((row) =>
    csvCells(row, today, timeZone).map(csvCellForValue).join(",")
  );
  return [CSV_COLUMNS.map(escapeCsvField).join(","), ...lines].join("\n") + "\n";
}

/** A project decision as the report prints it. The rationale may be internal and is not read. */
export type StatusReportDecision = {
  id: string;
  title: string;
  status: string;
  decidedAt: string | null;
  projectId: string;
  projectName: string;
};

/** The first day of "Decided since": the date asked for, or 30 days before today. */
export function decisionsSince(requested: string | string[] | undefined, today: string): string {
  if (typeof requested === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    const parsed = new Date(`${requested}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && addDays(requested, 0) === requested) return requested;
  }
  return addDays(today, -30);
}

/**
 * Decisions still waiting, and those made on or after `since`, newest first. A
 * decided one with no date cannot be placed before `since`, so it is listed
 * last with a null day.
 */
export function arrangeDecisions(
  decisions: readonly StatusReportDecision[],
  { since, timeZone }: { since: string; timeZone: string }
) {
  const dated = decisions
    .map((decision) => ({ ...decision, decidedOn: calendarDayOf(decision.decidedAt, timeZone) }))
    .sort((left, right) => left.projectName.localeCompare(right.projectName, "en-US") || left.title.localeCompare(right.title, "en-US"));
  return {
    waiting: dated.filter((decision) => decision.status === "proposed"),
    decided: dated
      .filter((decision) => decision.status !== "proposed" && (decision.decidedOn === null || decision.decidedOn >= since))
      .sort((left, right) => (right.decidedOn ?? "").localeCompare(left.decidedOn ?? "")),
  };
}
