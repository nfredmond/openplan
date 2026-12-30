import { describeRecordAssignee, type ProjectAssigneeRoster } from "@/components/projects/record-assignee";
import { addDays, dueKindLabel } from "@/lib/dashboard/coming-up";
import { calendarDayNote, calendarDayOf, type LoadedWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

import { cappedSourceLabels } from "./query";
import { MY_WORK_DATED_BLOCKS, type MyWorkItem, type MyWorkResult } from "./types";

/**
 * The printed My Work sheet, built from the queue My Work already read.
 *
 * Days are the workspace's. A due date is placed on its calendar day there.
 * "Overdue" is what My Work already decided for the item, so the sheet and the
 * page it is printed from cannot disagree.
 *
 * The queue reads a capped number of rows from each source, earliest first, so
 * a long overdue backlog can hold back work due soon. When a source returned
 * its full cap the sheet says there may be more. My Work stops at the same cap,
 * so the sheet does not send the reader back there.
 */

/** "Due soon" is today and this many days after it. */
const WEEK_AHEAD_DAYS = 14;

export type WeekAheadRow = {
  key: string;
  title: string;
  /** What kind of date this is ("Questions due"). In the lists without dates, what the item is and its state. */
  about: string;
  project: string | null;
  /** The assignee as the page shows it, then the owner where one is recorded. */
  who: string | null;
  /** The due date as the page shows it. Null in the lists without dates. */
  due: string | null;
};

export type WeekAheadSheet = {
  /** Today on the workspace's calendar, as shown, and which calendar when it is not the workspace's own. */
  today: string;
  /** How many days after today "due soon" reaches. */
  days: number;
  overdue: WeekAheadRow[];
  /** Drafts whose due date has passed. */
  draftsPastDate: WeekAheadRow[];
  dueSoon: WeekAheadRow[];
  /** Open work with no deadline to meet, such as a returned submittal or an issue. */
  undated: WeekAheadRow[];
  blocked: WeekAheadRow[];
  reviews: WeekAheadRow[];
  /** Says there may be more than is listed, or null when every source was read in full. */
  mayBeMissing: string | null;
  /** True when a source is not set up in this installation, so its work is not listed. */
  sourceUnavailable: boolean;
  /** True when the Unassigned view could not include work left by people who have left the team. */
  departedWorkLeftOut: boolean;
};

export function buildWeekAhead(
  work: Pick<MyWorkResult, "items" | "rowsRead" | "perSource" | "limitPerSource" | "departedIncludedInUnassigned">,
  options: { today: string; calendar: LoadedWorkspaceCalendar; roster: ProjectAssigneeRoster }
): WeekAheadSheet {
  const { today, calendar, roster } = options;
  const { timeZone } = calendar;
  const zoneNote = !calendar.readError && calendar.source === "utc_fallback" ? " (UTC)" : calendarDayNote(calendar);
  const until = addDays(today, WEEK_AHEAD_DAYS);

  const row = (item: MyWorkItem, about: string): WeekAheadRow => ({
    key: `${item.sourceId}:${item.id}`,
    title: item.title,
    about,
    project: item.projectName,
    who:
      [describeRecordAssignee(roster, item.assigneeUserId)?.text, item.ownerLabel ? `Owner: ${item.ownerLabel}` : null]
        .filter(Boolean)
        .join(", ") || null,
    due: formatWorkDeadlineDate(item.dueOn, timeZone),
  });

  // The queue lists project work first and shared deadlines after it. Paper has one list by day.
  const dated = work.items
    .flatMap((item) => {
      const day = MY_WORK_DATED_BLOCKS.includes(item.block) ? calendarDayOf(item.dueOn, timeZone) : null;
      return day ? [{ item, day, row: row(item, dueKindLabel(item)) }] : [];
    })
    .sort((left, right) => left.day.localeCompare(right.day) || left.item.title.localeCompare(right.item.title));
  const inBlock = (block: MyWorkItem["block"], about: (item: MyWorkItem) => string) =>
    work.items.filter((item) => item.block === block).map((item) => row(item, about(item)));
  const state = (item: MyWorkItem) => [item.badge.label, item.detail].filter(Boolean).join(" · ");
  const capped = cappedSourceLabels(work);

  return {
    today: `${formatWorkDeadlineDate(today, timeZone) ?? today}${zoneNote}`,
    days: WEEK_AHEAD_DAYS,
    overdue: dated.filter(({ item }) => item.isOverdue).map((entry) => entry.row),
    draftsPastDate: dated.filter(({ item }) => item.datePassedNote).map((entry) => entry.row),
    dueSoon: dated.filter(({ item, day }) => !item.isOverdue && !item.datePassedNote && day <= until).map((entry) => entry.row),
    undated: inBlock("undated", state),
    blocked: inBlock("blocked_projects", (item) => item.detail ?? item.badge.label),
    reviews: inBlock("needs_review", state),
    mayBeMissing:
      capped.length > 0
        ? `There may be more than this sheet lists. It stops at ${work.limitPerSource} of each of these: ${capped.join(", ")}.`
        : null,
    sourceUnavailable: Object.values(work.perSource).some((outcome) => outcome?.pending),
    departedWorkLeftOut: !work.departedIncludedInUnassigned,
  };
}
