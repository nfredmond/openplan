import { MY_WORK_DATED_BLOCKS, type MyWorkItem, type MyWorkSourceId } from "@/lib/my-work/types";
import { calendarDayOf } from "@/lib/time/workspace-calendar";

export { addDays } from "@/lib/time/workspace-calendar";

/**
 * The dashboard's two lists, built from My Work and a few workspace dates.
 *
 * Needs you holds work that has no date (blocked projects, reviews waiting on a
 * person, undated tasks). Coming up holds dated work. An item lands in one list
 * only, so the same obligation never appears twice on one screen.
 *
 * Each item carries the overdue answer of the shared rule (`isDeadlinePast`),
 * and every list here splits on that answer rather than comparing days again.
 * The page uses one workspace day for the read boundaries, the rail and the
 * deadline chart.
 */

export type ComingUpKind =
  | "deliverable"
  | "milestone"
  | "submittal"
  | "grant"
  | "application-due"
  | "questions-due"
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
  /** Whether the deadline has passed (`isDeadlinePast`). It decides which list the item is in. */
  overdue: boolean;
  /** Said in place of a countdown when the date has passed and the work is not overdue (`MyWorkItem`). */
  datePassedNote?: string | null;
};

/** A date still to come, or due today. */
export const isDateAhead = (item: ComingUpItem) => !item.overdue && !item.datePassedNote;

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
  land_use_plan_actions: "plan-action",
  land_use_plan_process: "plan-action",
  land_use_plan_review_closing: "plan-review",
  grant_decisions: "grant",
  grant_application_due: "application-due",
  proposal_questions_due: "questions-due",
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
  "questions-due": "Questions due",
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

/** What kind of date a dated My Work item carries, in the words shown beside it. */
export function dueKindLabel(item: MyWorkItem): string {
  const kind = KIND_BY_SOURCE[item.sourceId];
  return kind ? COMING_UP_KIND_LABELS[kind] : item.badge.label;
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
        datePassedNote: item.datePassedNote ?? null,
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

/** Each project's soonest date that has not passed, whatever kind of work it is. */
export function nextDateByProject(items: readonly MyWorkItem[], timeZone: string): Map<string, ComingUpItem> {
  const projectByKey = new Map(items.map((item) => [`${item.sourceId}:${item.id}`, item.projectId]));
  const next = new Map<string, ComingUpItem>();
  for (const entry of sortComingUp(comingUpFromMyWork(items, timeZone))) {
    const projectId = projectByKey.get(entry.key);
    if (projectId && isDateAhead(entry) && !next.has(projectId)) next.set(projectId, entry);
  }
  return next;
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

/** Count the dates still ahead, from this month through the last month shown. */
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
    if (!isDateAhead(item)) continue;
    const bucket = byMonth.get(item.dueOn.slice(0, 7));
    if (bucket) bucket.count += 1;
  }
  return buckets;
}
