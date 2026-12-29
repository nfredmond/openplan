import { MY_WORK_DATED_BLOCKS, type MyWorkItem, type MyWorkSourceId } from "@/lib/my-work/types";
import { calendarDayOf } from "@/lib/time/workspace-calendar";

/**
 * The dashboard's two lists, built from My Work and a few workspace dates.
 *
 * Needs you holds work that has no date (blocked projects, reviews waiting on a
 * person, undated tasks). Coming up holds dated work. An item lands in one list
 * only, so the same obligation never appears twice on one screen.
 *
 * Dates are compared as calendar days. A due date of the 14th is not overdue
 * until the 14th has ended on the workspace's calendar. The page uses one
 * workspace day for the read boundaries, the rail and the deadline chart.
 */

export type ComingUpKind =
  | "deliverable"
  | "milestone"
  | "submittal"
  | "grant"
  | "application-due"
  | "award-obligation"
  | "award-spend-by"
  | "invoice"
  | "plan-action"
  | "plan-review"
  | "public-review"
  | "adoption"
  | "nominations"
  | "comment-period"
  | "contract-task"
  | "work-program-review";

export type ComingUpItem = {
  key: string;
  kind: ComingUpKind;
  title: string;
  /** Calendar date, `YYYY-MM-DD`. */
  dueOn: string;
  /** The record's other date in words, as My Work says it ("Call closes Jan 5, 2027"). */
  otherDate?: string | null;
  href: string;
  projectName: string | null;
  /** The source's deadline status. The rail groups items by the workspace day. */
  overdue: boolean;
};

export type NeedsYouItem = {
  key: string;
  title: string;
  /** Short word for what kind of work this is ("Stage gate", "Review"). */
  label: string;
  href: string;
  projectName: string | null;
};

/** A source that returned its full read cap, so more rows may exist. */
export type CappedSource = { label: string; shown: number };

const KIND_BY_SOURCE: Partial<Record<MyWorkSourceId, ComingUpKind>> = {
  deliverables: "deliverable",
  milestones: "milestone",
  submittals: "submittal",
  returned_submittals: "submittal",
  land_use_plan_actions: "plan-action",
  land_use_plan_process: "plan-action",
  land_use_plan_review_closing: "plan-review",
  grant_decisions: "grant",
  grant_application_due: "application-due",
  award_obligations: "award-obligation",
  award_expenditures: "award-spend-by",
  invoice_windows: "invoice",
  contract_tasks: "contract-task",
  work_program_reviews: "work-program-review",
};

/** The word shown beside each date. */
export const COMING_UP_KIND_LABELS: Record<ComingUpKind, string> = {
  deliverable: "Deliverable",
  milestone: "Milestone",
  submittal: "Submittal",
  grant: "Grant decision",
  "application-due": "Application due",
  "award-obligation": "Award obligation due",
  "award-spend-by": "Award spend-by date",
  invoice: "Invoice window",
  "plan-action": "Plan action",
  "plan-review": "Plan review closes",
  "public-review": "Public review closes",
  adoption: "Adoption target",
  nominations: "Nominations due",
  "comment-period": "Comment period ends",
  "contract-task": "Contract task",
  "work-program-review": "Work program review",
};

/** Whether a calendar date is before today. String order is date order for `YYYY-MM-DD`. */
export function isCalendarDayPast(dueOn: string, today: string): boolean {
  return dueOn < today;
}

/** Shift a `YYYY-MM-DD` date by whole days. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/**
 * My Work items with a date become Coming up items; everything else is left out.
 *
 * A due date may be a DATE (`2026-10-14`, kept as it is) or a TIMESTAMPTZ (a
 * grant's close time), which is placed on the workspace's calendar: a call
 * closing at 8 p.m. Pacific on the 14th is stored as 03:00 UTC on the 15th and
 * is due on the 14th in a Pacific workspace.
 */
export function comingUpFromMyWork(items: readonly MyWorkItem[], timeZone: string): ComingUpItem[] {
  return items.flatMap((item) => {
    const dueOn = calendarDayOf(item.dueOn, timeZone);
    const kind = KIND_BY_SOURCE[item.sourceId];
    if (!MY_WORK_DATED_BLOCKS.includes(item.block) || !dueOn || !kind) return [];
    return [
      {
        key: `${item.sourceId}:${item.id}`,
        kind,
        title: item.title,
        dueOn,
        otherDate: item.otherDate ?? null,
        href: item.href,
        projectName: item.projectName,
        overdue: item.isOverdue,
      },
    ];
  });
}

const NEEDS_YOU_BLOCK_ORDER = ["blocked_projects", "needs_review", "undated"] as const;

/** My Work items without a date become Needs you items, blocked work first. */
export function needsYouFromMyWork(items: readonly MyWorkItem[]): NeedsYouItem[] {
  return NEEDS_YOU_BLOCK_ORDER.flatMap((block) =>
    items
      .filter((item) => item.block === block)
      .map((item) => ({
        key: `${item.sourceId}:${item.id}`,
        title: item.title,
        label: item.badge.label,
        href: item.href,
        projectName: item.projectName,
      }))
  );
}

/**
 * Add workspace-level next actions that My Work does not already list. Matched
 * on the link, because two lists that send the planner to the same record are
 * the same item.
 */
export function withCommandActions(
  needsYou: readonly NeedsYouItem[],
  commands: ReadonlyArray<{ key: string; title: string; href: string; moduleLabel?: string }>
): NeedsYouItem[] {
  const seen = new Set(needsYou.map((item) => item.href));
  const extra = commands
    .filter((command) => !seen.has(command.href))
    .map((command) => ({
      key: `command:${command.key}`,
      title: command.title,
      label: command.moduleLabel ?? "Next step",
      href: command.href,
      projectName: null,
    }));
  return [...needsYou, ...extra];
}

/** Soonest first; ties keep a stable order by title. Duplicate keys keep the first. */
export function sortComingUp(items: readonly ComingUpItem[]): ComingUpItem[] {
  const seen = new Set<string>();
  return [...items]
    .filter((item) => (seen.has(item.key) ? false : (seen.add(item.key), true)))
    .sort((left, right) =>
      left.dueOn === right.dueOn ? left.title.localeCompare(right.title) : left.dueOn < right.dueOn ? -1 : 1
    );
}

/** Items due on or before `until`, inclusive. */
export function withinWindow(items: readonly ComingUpItem[], until: string): ComingUpItem[] {
  return items.filter((item) => item.dueOn <= until);
}

/**
 * The sentence that says a list may be incomplete, or null when every source
 * returned fewer rows than its cap. A list that silently stops at a cap reads
 * as "nothing else is due", which is the empty-queue failure the roadmap (M2c)
 * forbids.
 */
export function cappedSourcesSentence(capped: readonly CappedSource[]): string | null {
  if (capped.length === 0) return null;
  const named = [...new Set(capped.map((source) => source.label))].join(", ");
  return `More ${named} may be due than are shown here. Check My Work for additional items.`;
}

/** Count from the workspace's current day through the last month shown. */
export function deadlinesByMonth(
  items: readonly ComingUpItem[],
  from: string,
  months: number
): Array<{ month: string; label: string; count: number }> {
  const [year, month] = from.split("-").map(Number);
  const buckets = Array.from({ length: months }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 + index, 1));
    return {
      month: date.toISOString().slice(0, 7),
      label: date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }),
      count: 0,
    };
  });
  const byMonth = new Map(buckets.map((bucket) => [bucket.month, bucket]));
  for (const item of items) {
    if (item.dueOn < from) continue;
    const bucket = byMonth.get(item.dueOn.slice(0, 7));
    if (bucket) bucket.count += 1;
  }
  return buckets;
}
