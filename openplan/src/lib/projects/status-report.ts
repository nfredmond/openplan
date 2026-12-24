import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import type { PortfolioBurnBasis, ProjectPortfolioRow } from "@/lib/projects/portfolio";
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
  "Open dated items",
  "Overdue items",
  "Budget",
  "Spent to date",
  "Percent used",
  "Budget basis",
  "Last updated",
  "As of",
] as const;

/** An unknown figure says why. A blank or a zero would read as an answer. */
function notAvailable(reason: string | null): string {
  return `Not available: ${reason ?? "no reason was recorded."}`;
}

function csvCells(row: ProjectPortfolioRow, today: string, timeZone: string): unknown[] {
  const { deadlines, burn } = row;
  const noDates = notAvailable(deadlines.unavailableReason);
  const noBudget = notAvailable(burn.unavailableReason);
  return [
    row.name,
    projectStatusText(row.status),
    projectPhaseText(row.deliveryPhase),
    deadlines.available ? deadlines.next?.title ?? "None" : noDates,
    deadlines.available ? deadlines.next?.dueOn ?? "None" : noDates,
    deadlines.available ? deadlines.openDatedCount : noDates,
    deadlines.available ? deadlines.overdueCount : noDates,
    burn.budgetAmount ?? noBudget,
    burn.actualToDate ?? noBudget,
    burn.burnPercent ?? noBudget,
    burn.basis ? STATUS_REPORT_BUDGET_BASIS[burn.basis] : noBudget,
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
