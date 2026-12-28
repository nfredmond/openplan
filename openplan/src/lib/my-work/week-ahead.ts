import { describeRecordAssignee, type ProjectAssigneeRoster } from "@/components/projects/record-assignee";
import { addDays, cappedSourcesSentence } from "@/lib/dashboard/coming-up";
import { calendarDayNote, calendarDayOf, type LoadedWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

import { cappedSourceLabels } from "./query";
import type { MyWorkItem, MyWorkResult } from "./types";

/**
 * The printed week-ahead sheet, built from the queue My Work already read.
 *
 * Days are the workspace's. A due date is placed on its calendar day there,
 * and "overdue" means that day is before today, the same rule the dashboard's
 * rail uses.
 *
 * The queue reads a capped number of rows from each source, earliest first, so
 * a long overdue backlog can hold back work due soon. When a source returned
 * its full cap the sheet says more may be due. It never reads as complete
 * when it may not be.
 */

/** "Due soon" is today and this many days after it. */
const WEEK_AHEAD_DAYS = 14;

export type WeekAheadRow = {
  key: string;
  title: string;
  project: string | null;
  /** The assignee as the page shows it, then the owner where one is recorded. */
  who: string | null;
  /** The due date as the page shows it. Null in the undated lists. */
  due: string | null;
};

export type WeekAheadSheet = {
  /** Today on the workspace's calendar, as shown, and which calendar when it is not the workspace's own. */
  today: string;
  /** How many days after today "due soon" reaches. */
  days: number;
  overdue: WeekAheadRow[];
  dueSoon: WeekAheadRow[];
  blocked: WeekAheadRow[];
  reviews: WeekAheadRow[];
  /** Says more may be due than is listed, or null when every source was read in full. */
  mayBeMissing: string | null;
  /** True when a source is not set up in this installation, so its work is not listed. */
  sourceUnavailable: boolean;
};

const DATED_BLOCKS: readonly string[] = ["deadlines", "workspace_deadlines"];

export function buildWeekAhead(
  work: Pick<MyWorkResult, "items" | "rowsRead" | "perSource" | "limitPerSource">,
  options: { today: string; calendar: LoadedWorkspaceCalendar; roster: ProjectAssigneeRoster }
): WeekAheadSheet {
  const { today, calendar, roster } = options;
  const { timeZone } = calendar;
  const until = addDays(today, WEEK_AHEAD_DAYS);

  const row = (item: MyWorkItem): WeekAheadRow => ({
    key: `${item.sourceId}:${item.id}`,
    title: item.title,
    project: item.projectName,
    who:
      [describeRecordAssignee(roster, item.assigneeUserId)?.text, item.ownerLabel ? `Owner: ${item.ownerLabel}` : null]
        .filter(Boolean)
        .join(", ") || null,
    due: formatWorkDeadlineDate(item.dueOn, timeZone),
  });

  const dated = work.items.flatMap((item) => {
    const day = DATED_BLOCKS.includes(item.block) ? calendarDayOf(item.dueOn, timeZone) : null;
    return day ? [{ item, day }] : [];
  });
  // The sheet has no undated list, so sources that feed only that one are left out.
  const capped = cappedSourceLabels(work, (source) => source.block !== "undated" || "dueColumn" in source);

  return {
    today: `${formatWorkDeadlineDate(today, timeZone) ?? today}${calendarDayNote(calendar)}`,
    days: WEEK_AHEAD_DAYS,
    overdue: dated.filter(({ day }) => day < today).map(({ item }) => row(item)),
    dueSoon: dated.filter(({ day }) => day >= today && day <= until).map(({ item }) => row(item)),
    blocked: work.items.filter((item) => item.block === "blocked_projects").map(row),
    reviews: work.items.filter((item) => item.block === "needs_review").map(row),
    mayBeMissing: cappedSourcesSentence(capped.map((label) => ({ label, shown: work.limitPerSource }))),
    sourceUnavailable: Object.values(work.perSource).some((outcome) => outcome?.pending),
  };
}
