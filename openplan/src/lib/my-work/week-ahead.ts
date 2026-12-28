import { describeRecordAssignee, type ProjectAssigneeRoster } from "@/components/projects/record-assignee";
import { addDays, cappedSourcesSentence } from "@/lib/dashboard/coming-up";
import { calendarDayOf } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

import { MY_WORK_SOURCES_BY_ID } from "./query";
import type { MyWorkItem, MyWorkResult, MyWorkSourceId } from "./types";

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
export const WEEK_AHEAD_DAYS = 14;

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
  /** Today on the workspace's calendar, as shown. */
  today: string;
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

/**
 * Sources that returned as many rows as they were allowed, so more may exist.
 * Sources that feed only the undated list are left out: the sheet has no such list.
 */
function cappedLabels(work: Pick<MyWorkResult, "rowsRead" | "perSource" | "limitPerSource">): string[] {
  return (Object.keys(work.rowsRead) as MyWorkSourceId[]).flatMap((id) => {
    const source = MY_WORK_SOURCES_BY_ID[id];
    const rows = work.rowsRead[id] ?? 0;
    if (!source || (source.block === "undated" && !("dueColumn" in source && source.dueColumn))) return [];
    const capped =
      "load" in source
        ? // A loader counts every match before it cuts the list.
          rows > work.limitPerSource
        : id === "stage_gate_holds"
          ? // The hold read stops once it has this many held gates, however long the history.
            (work.perSource[id]?.count ?? 0) >= work.limitPerSource
          : rows >= (source.readLimit ? source.readLimit(work.limitPerSource) : work.limitPerSource);
    return capped ? [source.label.toLowerCase()] : [];
  });
}

export function buildWeekAhead(
  work: Pick<MyWorkResult, "items" | "rowsRead" | "perSource" | "limitPerSource">,
  options: { today: string; timeZone: string; roster: ProjectAssigneeRoster }
): WeekAheadSheet {
  const { today, timeZone, roster } = options;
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
  const capped = cappedLabels(work);

  return {
    today: formatWorkDeadlineDate(today, timeZone) ?? today,
    overdue: dated.filter(({ day }) => day < today).map(({ item }) => row(item)),
    dueSoon: dated.filter(({ day }) => day >= today && day <= until).map(({ item }) => row(item)),
    blocked: work.items.filter((item) => item.block === "blocked_projects").map(row),
    reviews: work.items.filter((item) => item.block === "needs_review").map(row),
    mayBeMissing: cappedSourcesSentence(capped.map((label) => ({ label, shown: work.limitPerSource }))),
    sourceUnavailable: Object.values(work.perSource).some((outcome) => outcome?.pending),
  };
}
