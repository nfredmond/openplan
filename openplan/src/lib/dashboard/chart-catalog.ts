/**
 * WHICH FIGURES EXIST, AND WHICH ONES THIS PERSON WANTS TO SEE.
 *
 * WHY THE PERSON PICKS. Nathaniel's call (2026-08-13): guessing which number a
 * planner watches is exactly the kind of guess this product keeps getting
 * wrong. A grants administrator wants drawdown; an engagement lead wants
 * comments arriving; a modeller wants runs. So the catalog is fixed and small,
 * and the SELECTION is theirs.
 *
 * FIVE FIGURES, NO MORE. A dashboard that shows everything shows nothing. Each
 * entry below answers a question a planner actually asks out loud, and every
 * one of them is drawn from rows this workspace really has — there is no
 * placeholder and no sample data anywhere in this module.
 *
 * THE DEFAULT IS FOUR, NEVER A BLANK SLATE. A first-time reader should see
 * what the dashboard can do before being asked to choose; a figure with nothing
 * behind it says so in one line rather than drawing an empty axis, so five
 * "nothing here yet" sentences is an honest and short first run. Trimming is
 * the point of the picker, not the price of entry.
 */

/**
 * ALSO THE DISPLAY ORDER. Since October 10, 2026 the charts sit on the main
 * dashboard under Needs you and Coming up, so the money and the calendar come
 * first. "Open work" was retired that day: Needs you lists the same work by
 * name, which a bar per module only summarised.
 */
export const DASHBOARD_CHART_IDS = [
  "award-drawdown",
  "comments-received",
  "deadlines-by-month",
  "runs-per-month",
  "composite-scores",
] as const;

export type DashboardChartId = (typeof DASHBOARD_CHART_IDS)[number];

/**
 * Retired ids and what replaced them, so a stored choice that names a retired
 * chart still shows its successor instead of nothing.
 */
const RETIRED_DASHBOARD_CHART_IDS: Record<string, DashboardChartId> = {
  "open-work": "deadlines-by-month",
};

/** How the figure is drawn. The form follows the data's job, not the author's mood. */
export type DashboardChartForm = "area" | "bars" | "rows" | "meter";

export type DashboardChartDescriptor = {
  id: DashboardChartId;
  /** The figure's own heading. */
  title: string;
  /** The period or measure shown in the chart picker. */
  summary: string;
  /** The caveat-carrying sentence under the heading. */
  caption: string;
  form: DashboardChartForm;
  /** Column heading for the number in the table view. */
  valueLabel: string;
  /**
   * Whether the figure takes the full width. The two time series sit side by
   * side; a list of named things needs the width for its labels.
   */
  fullWidth: boolean;
};

export const DASHBOARD_CHARTS: readonly DashboardChartDescriptor[] = [
  {
    id: "award-drawdown",
    title: "Invoiced amounts by award",
    summary: "Invoices compared with the award total",
    caption: "Submitted, approved or paid invoices, less disallowed amounts, compared with the award after any release at closeout.",
    form: "meter",
    valueLabel: "Drawn",
    fullWidth: true,
  },
  {
    id: "comments-received",
    title: "Cumulative public comments",
    summary: "Weekly totals across all campaigns",
    caption: "Running total across this workspace's campaigns, by week.",
    form: "area",
    valueLabel: "Comments so far",
    fullWidth: false,
  },
  {
    id: "deadlines-by-month",
    title: "Deadlines by month",
    summary: "This month and the next two months",
    caption: "Due from today through the next two calendar months.",
    form: "rows",
    valueLabel: "Due",
    fullWidth: false,
  },
  {
    id: "runs-per-month",
    title: "Corridor runs by month",
    summary: "Runs grouped by start date",
    caption: "Corridor analysis runs, by the month they started.",
    form: "area",
    valueLabel: "Runs",
    fullWidth: false,
  },
  {
    id: "composite-scores",
    title: "Composite score by run",
    summary: "Screening scores in date order",
    caption:
      "Screening-grade composite for each scored run, oldest first. Not a forecast, and not comparable across different study areas.",
    form: "bars",
    valueLabel: "Composite",
    fullWidth: false,
  },
];

/** Shown to someone who has never chosen. Never empty — see the module note. */
export const DEFAULT_DASHBOARD_CHART_IDS: readonly DashboardChartId[] = [
  "award-drawdown",
  "comments-received",
  "deadlines-by-month",
  "runs-per-month",
];

/**
 * WHERE THE CHOICE IS KEPT: this browser's local storage, keyed by user and
 * workspace.
 *
 * This is a deliberate choice between two options, made 2026-08-13 after
 * checking (again) that there is no user-preferences table or column anywhere
 * in this schema — the dashboard view switch and the getting-started card both
 * reached the same conclusion and both use local storage.
 *
 * THE COST, STATED PLAINLY: the selection does NOT follow the person to another
 * machine or another browser. They will pick again on their laptop. The
 * alternative was a migration adding a per-member preferences column, and it
 * was rejected because this is a display preference with no consequence — no
 * number changes, no record is written, and nothing downstream reads it. A
 * schema change is irreversible against a hosted database, and a column added
 * for one list of chart ids would be the third mechanism in this app for
 * remembering what a browser prefers. When a real preferences store arrives
 * (workspace defaults, notification settings — things where being wrong on a
 * second machine actually costs something), this moves into it and the parser
 * below is the only thing that has to change.
 */
export function dashboardChartStorageKey(userId: string, workspaceId: string): string {
  return `openplan:dashboard-charts:${userId}:${workspaceId}`;
}

const SEPARATOR = ",";

/**
 * Stored text → the ids to draw.
 *
 * `null` (nothing stored) means "never chosen", which is the DEFAULT set — not
 * an empty dashboard. An empty STRING is different: it is a person who
 * deliberately turned everything off, and that choice is honoured.
 * A retired id maps to its successor, and a value naming nothing current falls
 * back to the default. Unrecognized ids are dropped rather than rejected, so a figure retired in a
 * later release does not strand somebody on a blank dashboard.
 */
export function parseDashboardChartSelection(stored: string | null): DashboardChartId[] {
  if (stored === null) return [...DEFAULT_DASHBOARD_CHART_IDS];
  // The empty string is the one way to say "show none", and it is honoured.
  if (stored.trim() === "") return [];
  const known = new Set<string>(DASHBOARD_CHART_IDS);
  const chosen = stored
    .split(SEPARATOR)
    .map((part) => part.trim())
    .map((part) => RETIRED_DASHBOARD_CHART_IDS[part] ?? part)
    .filter((part): part is DashboardChartId => known.has(part));
  // A stored value that names nothing current is not a choice to show
  // nothing; it is a choice this release cannot read. Show the default.
  if (chosen.length === 0) return [...DEFAULT_DASHBOARD_CHART_IDS];
  // Catalog order, not the order they were clicked: the dashboard's layout is a
  // designed sequence, and letting click order rearrange it would put a
  // full-width list between the two side-by-side time series.
  return DASHBOARD_CHART_IDS.filter((id) => chosen.includes(id));
}

export function serializeDashboardChartSelection(ids: readonly DashboardChartId[]): string {
  return DASHBOARD_CHART_IDS.filter((id) => ids.includes(id)).join(SEPARATOR);
}
