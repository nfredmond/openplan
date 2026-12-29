import { compareMoney, moneyPercent, subtractMoney, sumMoney, type ExactMoneyAmount } from "@/lib/money/optional-amount";
/**
 * The portfolio table's shaping — one row per project, from the batched lanes
 * `./portfolio-queries.ts` read.
 *
 * PURE. No I/O and no clock of its own (the caller passes `now`), so every rule
 * below is testable by calling a function.
 *
 * WHY A TABLE. "Which of my fourteen projects is closest to a cliff" is a
 * comparative question, and a stack of cards cannot answer it. /projects had
 * both until December 24, 2026; it now has one list that carries both sets of
 * facts (`project-list-table.tsx`).
 *
 * ── EVERY COLUMN CARRIES THE OUTCOME OF THE LANES IT DEPENDS ON.
 *
 * This is the design decision worth stating twice. A summary table is the single
 * easiest place in a product to state a falsehood, because each cell is one
 * short value with no room for a caveat: an unreadable deliverables lane renders
 * as "0 overdue" beside a project that is months late, and a truncated read
 * renders the same way. So no cell is computed from a lane that did not answer.
 * A column whose lanes are pending, failed, or truncated is `available: false`
 * and carries the planner-voiced REASON, which the table renders as "—" with the
 * sentence attached. `laneAnswered` is the one predicate that decides this, so a
 * new column cannot accidentally invent a third rule.
 *
 * ── BURN, AND WHY THE DENOMINATOR IS THE HARD PART.
 *
 * Burn is `actual ÷ budget`, and `actual` is not the risk — it is a sum of rows.
 * The risk is the denominator, because a PARTIAL budget total presented as a
 * project total makes a project look comfortable exactly when it is not: five
 * deliverables, two of them budgeted, and the burn percentage silently measures
 * spending against 40% of the plan.
 *
 * So a basis is used only when it is a COMPLETE one:
 *
 *   1. `projects.budget_amount`, when a planner has entered it. It is the whole
 *      project's not-to-exceed figure by construction, so deliverable coverage
 *      does not change what it means. This is also what the project detail page
 *      measures against (`remainingAgainstStatedBudget`), and a portfolio table
 *      that refused a number the project's own page shows would read as a bug.
 *   2. Otherwise the sum of deliverable budgets, and ONLY when
 *      `budgetCoverage === "complete"` — every deliverable carries one.
 *
 * BOTH SIDES MUST COVER THE SAME WORK. A stated project budget covers all of
 * the project's spending. Deliverable budgets cover only the spending linked to
 * those deliverables, so basis 2 counts only that, and the rest is returned as
 * `unlinkedSpend` for the table to state. Measuring all project spending against
 * three deliverables' budgets printed "419.91%" for a project whose deliverables
 * had no spending at all.
 *
 * Anything else renders "—" with the reason, never a percentage. `coverage` is
 * returned alongside either way, so the table can flag a project whose
 * deliverable budgets are patchy even when a stated budget makes the percentage
 * itself sound. (Recorded divergence from the 2026-08-11 memo, which said burn
 * renders "—" unless coverage is complete: that rule is kept exactly for basis 2
 * and relaxed for basis 1, because a stated project budget IS complete coverage
 * of the project, and refusing it would put the portfolio table in disagreement
 * with the project page over the same money.)
 *
 * NOTHING HERE EXTRAPOLATES. No run-rate, no projected completion, no
 * estimate-at-complete — the same refusal `buildProjectBudgetSnapshot` makes,
 * whose arithmetic this module calls rather than re-implements.
 */

import {
  buildProjectBudgetSnapshot,
  type ProjectBudgetCoverage,
} from "@/lib/projects/budget";
import {
  laneAnswered,
  type PortfolioLaneOutcome,
  type ProjectPortfolioInputs,
} from "@/lib/projects/portfolio-queries";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  CLOSED_DELIVERABLE_STATUS,
  CLOSED_MILESTONE_STATUS,
  isDeadlinePast,
  isDraftInvoice,
  submittalDeadline,
} from "@/lib/work/deadlines";

/** The project facts the table shows that the page already has in hand. */
export type PortfolioProjectFacts = {
  id: string;
  name: string;
  status: string;
  deliveryPhase: string;
  updatedAt: string;
};

export type PortfolioDeadlineKind = "deliverable" | "milestone" | "submittal" | "invoice";

export type PortfolioNextDeadline = {
  kind: PortfolioDeadlineKind;
  title: string;
  dueOn: string;
  isOverdue: boolean;
};

export type PortfolioDeadlineColumn = {
  available: boolean;
  /** Planner-voiced, non-null exactly when `available` is false. */
  unavailableReason: string | null;
  next: PortfolioNextDeadline | null;
  openDatedCount: number;
  overdueCount: number;
};

export type PortfolioBurnBasis = "stated_budget" | "deliverable_budgets";

export type PortfolioBurnColumn = {
  available: boolean;
  unavailableReason: string | null;
  burnPercent: number | null;
  actualToDate: ExactMoneyAmount | null;
  budgetAmount: ExactMoneyAmount | null;
  basis: PortfolioBurnBasis | null;
  /**
   * Project spending that no deliverable carries, when the percentage is
   * measured against deliverable budgets. Null when there is none, and always
   * null against a stated project budget, which covers it.
   */
  unlinkedSpend: ExactMoneyAmount | null;
  /**
   * Deliverable-budget coverage, whenever the deliverables lane answered —
   * including when a stated budget carried the percentage. It is what lets the
   * table flag "this number is sound, the deliverable budgets under it are not".
   */
  coverage: ProjectBudgetCoverage | null;
};

export type ProjectPortfolioRow = PortfolioProjectFacts & {
  deadlines: PortfolioDeadlineColumn;
  burn: PortfolioBurnColumn;
};

export type ProjectPortfolioSummary = {
  rows: ProjectPortfolioRow[];
  /** Sentences the table prints about its own limits. Empty when it has none. */
  disclosures: string[];
};

/** Why a lane could not answer, in a planner's words rather than a database's. */
function laneReason(outcome: PortfolioLaneOutcome | undefined, subject: string): string | null {
  // ONE predicate decides whether a lane may be used, so a new column cannot
  // invent a third rule; the branches below only choose the wording.
  if (laneAnswered(outcome)) return null;
  if (!outcome) return `${subject} were not read.`;
  if (outcome.pending) {
    return `${subject} are not available on this deployment yet. A migration has not been applied. This is not a finding that there are none.`;
  }
  if (outcome.failed) {
    return `${subject} could not be read, so this is unavailable rather than zero.`;
  }
  if (outcome.truncated) {
    return `${subject} were read up to this page's row cap, so a per-project figure cannot be stated. Open the project for its own totals.`;
  }
  return null;
}

/** The first reason among several lanes, or null when all of them answered. */
function firstReason(reasons: Array<string | null>): string | null {
  return reasons.find((reason): reason is string => Boolean(reason)) ?? null;
}

type DatedCandidate = { kind: PortfolioDeadlineKind; title: string; dueOn: string };

function buildDeadlineColumn(
  inputs: ProjectPortfolioInputs,
  projectId: string,
  now: Date,
  calendar: WorkspaceCalendar
): PortfolioDeadlineColumn {
  const reason = firstReason([
    laneReason(inputs.deliverables.outcome, "This workspace's deliverables"),
    laneReason(inputs.milestones.outcome, "This workspace's milestones"),
    laneReason(inputs.submittals.outcome, "This workspace's submittals"),
    laneReason(inputs.projectInvoices.outcome, "This workspace's project invoices"),
  ]);

  // ALL OR NONE. A "next deadline" computed from some of the lanes is
  // not a smaller answer, it is a wrong one: the true next item may be the one
  // in the lane that failed, and the cell has no room to say so.
  if (reason) {
    return { available: false, unavailableReason: reason, next: null, openDatedCount: 0, overdueCount: 0 };
  }

  const candidates: DatedCandidate[] = [];

  for (const row of inputs.deliverables.byProjectId.get(projectId) ?? []) {
    if (row.status === CLOSED_DELIVERABLE_STATUS || !row.due_date) continue;
    candidates.push({ kind: "deliverable", title: row.title ?? "(untitled deliverable)", dueOn: row.due_date });
  }
  for (const row of inputs.milestones.byProjectId.get(projectId) ?? []) {
    if (row.status === CLOSED_MILESTONE_STATUS || row.withdrawn || !row.target_date) continue;
    candidates.push({ kind: "milestone", title: row.title ?? "(untitled milestone)", dueOn: row.target_date });
  }
  for (const row of inputs.submittals.byProjectId.get(projectId) ?? []) {
    // A sent or returned packet has no date this agency owes.
    const dueOn = submittalDeadline(row);
    if (!dueOn) continue;
    candidates.push({ kind: "submittal", title: row.title ?? "(untitled submittal)", dueOn });
  }

  for (const row of inputs.projectInvoices.byProjectId.get(projectId) ?? []) {
    // A draft past its date owes no payment, as on the project's own page.
    if (!row.due_date || (isDraftInvoice(row.status) && isDeadlinePast(row.due_date, now, calendar))) continue;
    candidates.push({ kind: "invoice", title: `Invoice ${row.invoice_number ?? "(unnumbered)"}`, dueOn: row.due_date });
  }

  const sorted = [...candidates].sort(
    (left, right) => new Date(left.dueOn).getTime() - new Date(right.dueOn).getTime()
  );
  const overdueCount = sorted.filter((item) => isDeadlinePast(item.dueOn, now, calendar)).length;
  const first = sorted[0] ?? null;

  return {
    available: true,
    unavailableReason: null,
    // SOONEST, NOT OVERDUE-FIRST. The queue on /my-work sorts overdue to the
    // top because a person works it top-down; one cell showing "next" means the
    // next date on the calendar, and re-ordering it would make a project with an
    // old miss appear to have nothing coming up.
    next: first ? { ...first, isOverdue: isDeadlinePast(first.dueOn, now, calendar) } : null,
    openDatedCount: sorted.length,
    overdueCount,
  };
}

function unavailableBurn(reason: string, coverage: ProjectBudgetCoverage | null): PortfolioBurnColumn {
  return {
    available: false,
    unavailableReason: reason,
    burnPercent: null,
    actualToDate: null,
    budgetAmount: null,
    basis: null,
    unlinkedSpend: null,
    coverage,
  };
}

function buildBurnColumn(inputs: ProjectPortfolioInputs, projectId: string): PortfolioBurnColumn {
  const reason = firstReason([
    laneReason(inputs.projectBudgets.outcome, "Project budgets"),
    laneReason(inputs.deliverables.outcome, "This workspace's deliverables"),
    laneReason(inputs.spendEntries.outcome, "This workspace's direct spend ledgers"),
    laneReason(inputs.billedLines.outcome, "Client invoices billed to these projects"),
  ]);
  if (reason) return unavailableBurn(reason, null);

  if (inputs.deliverableBudgetColumnsPending) {
    return unavailableBurn(
      "Deliverable budgets are not available on this deployment yet. A migration has not been applied. This is not a finding that no budgets were entered.",
      null
    );
  }

  const deliverables = inputs.deliverables.byProjectId.get(projectId) ?? [];
  const snapshot = buildProjectBudgetSnapshot({
    project: { budget_amount: inputs.projectBudgets.byProjectId.get(projectId)?.[0]?.budget_amount ?? null },
    deliverables,
    spendEntries: inputs.spendEntries.byProjectId.get(projectId) ?? [],
    billedLines: inputs.billedLines.byProjectId.get(projectId) ?? [],
  });

  const coverage = snapshot.budgetCoverage;
  const statedBudget = snapshot.statedBudget;

  const basisAmount =
    statedBudget !== null && compareMoney(statedBudget, 0) > 0
      ? { amount: statedBudget, basis: "stated_budget" as const }
      : coverage === "complete" && snapshot.deliverableBudgetTotal !== null && compareMoney(snapshot.deliverableBudgetTotal, 0) > 0
        ? { amount: snapshot.deliverableBudgetTotal, basis: "deliverable_budgets" as const }
        : null;

  if (!basisAmount) {
    const detail =
      coverage === "partial"
        ? "Only some deliverables have a budget"
        : "No budget entered";
    // What was spent is known even when there is no budget to measure it against.
    return { ...unavailableBurn(detail, coverage), actualToDate: snapshot.actualToDate };
  }

  const againstDeliverables = basisAmount.basis === "deliverable_budgets";
  const actualToDate = againstDeliverables
    ? sumMoney(snapshot.deliverables.map((deliverable) => deliverable.actualToDate))
    : snapshot.actualToDate;
  const unlinkedSpend = againstDeliverables ? subtractMoney(snapshot.actualToDate, actualToDate) : null;

  return {
    available: true,
    unavailableReason: null,
    burnPercent: moneyPercent(actualToDate, basisAmount.amount),
    actualToDate,
    budgetAmount: basisAmount.amount,
    basis: basisAmount.basis,
    unlinkedSpend: unlinkedSpend !== null && compareMoney(unlinkedSpend, 0) !== 0 ? unlinkedSpend : null,
    coverage,
  };
}

/** Everything read, and no budget that covers the project. Not the same as a read that failed. */
export function hasNoProjectBudget(burn: PortfolioBurnColumn): boolean {
  return burn.budgetAmount === null && burn.actualToDate !== null;
}

/** All the project's spending, including what no deliverable carries. */
export function projectSpend(burn: PortfolioBurnColumn): ExactMoneyAmount | null {
  return burn.actualToDate === null ? null : sumMoney([burn.actualToDate, burn.unlinkedSpend ?? 0]);
}

/** A whole percent that never rounds spending away or moves it across the budget. */
export function percentUsedText(percent: number): string {
  if (percent > 0 && percent < 1) return "Under 1%";
  if (percent > 99 && percent < 100) return "99%";
  if (percent > 100 && percent < 101) return "Over 100%";
  return `${Math.round(percent)}%`;
}

/**
 * One row per project, in the order the caller listed them.
 *
 * Projects the batch did not cover are simply absent — the caller capped the
 * list, and `describePortfolioDisclosures` is what says so on screen.
 */
export function buildProjectPortfolioSummary({
  projects,
  inputs,
  now,
  calendar,
}: {
  projects: readonly PortfolioProjectFacts[];
  inputs: ProjectPortfolioInputs;
  now: Date;
  /** The workspace's calendar. It decides when a due day has passed and which day a packet was sent. */
  calendar: WorkspaceCalendar;
}): ProjectPortfolioSummary {
  const covered = new Set(inputs.projectIds);
  const rows = projects
    .filter((project) => covered.has(project.id))
    .map((project) => ({
      ...project,
      deadlines: buildDeadlineColumn(inputs, project.id, now, calendar),
      burn: buildBurnColumn(inputs, project.id),
    }));

  return {
    rows,
    disclosures: describePortfolioDisclosures(inputs, rows.length),
  };
}

/**
 * What is wrong first: overdue work, then the soonest deadline, then projects
 * whose deadlines could not be read, then the rest. Ties keep the caller's order.
 */
function urgencyKey(row: ProjectPortfolioRow): [number, number] {
  const { deadlines } = row;
  if (!deadlines.available) return [2, 0];
  if (deadlines.overdueCount > 0) return [0, -deadlines.overdueCount];
  if (deadlines.next) return [1, new Date(deadlines.next.dueOn).getTime()];
  return [3, 0];
}

export function comparePortfolioUrgency(left: ProjectPortfolioRow, right: ProjectPortfolioRow): number {
  const [leftGroup, leftValue] = urgencyKey(left);
  const [rightGroup, rightValue] = urgencyKey(right);
  return leftGroup !== rightGroup ? leftGroup - rightGroup : leftValue - rightValue;
}

/**
 * "Needs attention": late work first, then projects whose reports need a
 * person, then the soonest deadline, then the rest. Ties keep the caller's
 * order.
 */
export function comparePortfolioAttention(
  left: { row: ProjectPortfolioRow; reportsNeedAttention: boolean },
  right: { row: ProjectPortfolioRow; reportsNeedAttention: boolean }
): number {
  const group = ({ row, reportsNeedAttention }: typeof left) =>
    row.deadlines.available && row.deadlines.overdueCount > 0 ? 0 : reportsNeedAttention ? 1 : 2;
  return group(left) - group(right) || comparePortfolioUrgency(left.row, right.row);
}

/** A row's next due date as a time, or infinity when it has none that can be ordered. */
function nextDueTime(row: ProjectPortfolioRow): number {
  const dueOn = row.deadlines.available ? row.deadlines.next?.dueOn : null;
  const time = dueOn ? new Date(dueOn).getTime() : Number.NaN;
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

/**
 * The date in the "Next due" column, earliest first, so the column reads in
 * order from top to bottom. A late date is still the earliest one. Projects
 * with nothing dated and open, a date that cannot be read, or deadlines that
 * could not be read go last. Ties keep the caller's order.
 *
 * Not `comparePortfolioUrgency`: that one ranks late projects by HOW MANY items
 * are late, so three items a week late came before one item two years late.
 */
export function comparePortfolioNextDue(left: ProjectPortfolioRow, right: ProjectPortfolioRow): number {
  const leftTime = nextDueTime(left);
  const rightTime = nextDueTime(right);
  return leftTime === rightTime ? 0 : leftTime < rightTime ? -1 : 1;
}

/**
 * What the table says about its own limits — the caps, in the plain terms a
 * planner can act on.
 *
 * A cap that binds silently is the same defect as a failed read rendered as
 * zero: the reader has no way to know the summary is partial. So both caps
 * announce themselves, and only when they actually bind.
 */
export function describePortfolioDisclosures(
  inputs: ProjectPortfolioInputs,
  renderedRowCount: number
): string[] {
  const disclosures: string[] = [];

  if (inputs.projectsTruncated) {
    disclosures.push(
      `Dates and budgets cover only the ${renderedRowCount} most recently updated projects.`
    );
  }

  const truncatedLanes = Object.entries({
    deliverables: inputs.deliverables.outcome,
    milestones: inputs.milestones.outcome,
    submittals: inputs.submittals.outcome,
    "project invoices": inputs.projectInvoices.outcome,
    "spend ledgers": inputs.spendEntries.outcome,
    "client invoices": inputs.billedLines.outcome,
  })
    .filter(([, outcome]) => outcome.truncated)
    .map(([label]) => label);

  if (truncatedLanes.length > 0) {
    disclosures.push(
      `This workspace has more ${truncatedLanes.join(", ")} than one page can summarize (${inputs.rowLimitPerLane} rows each), so the affected columns show a dash rather than a figure that could be wrong. Open a project for its own totals.`
    );
  }

  return disclosures;
}
