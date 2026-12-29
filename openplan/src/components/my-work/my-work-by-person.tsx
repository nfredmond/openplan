import Link from "next/link";

import { WorkItemRow } from "@/components/my-work/my-work-board";
import { MyWorkScopeToggles } from "@/components/my-work/my-work-scope-toggles";
import { ASSIGNEE_EMAIL_UNAVAILABLE_LABEL, type ProjectAssigneeRoster } from "@/components/projects/record-assignee";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { ErrorState } from "@/components/ui/state-block";
import {
  groupTeamWorkByPerson,
  TEAM_WORK_BUCKETS,
  TEAM_WORK_INTERVALS,
  type MyWorkItem,
  type TeamWorkBucket,
  type TeamWorkLine,
} from "@/lib/my-work/types";
import { DRAFT_DATE_PASSED, formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { WORKSPACE_ROSTER_LIMIT } from "@/lib/workspaces/roster";

/**
 * The team's open work, counted for each person. Read-only.
 *
 * A count is a number of records. It says nothing about hours or about how
 * much anyone can take on, and this page does not suggest it does.
 *
 * Five lines are never merged: a team member, people who have left, contract
 * staff with no account, work with nobody on it, and shared deadlines whose
 * records have no assignee at all.
 * When a source could not be read, every count is marked as a floor and the
 * source is named, because a short count looks exactly like a complete one.
 *
 * The team list stops at a fixed number of people. A full list may be cut
 * short, and anyone cut from it would be shown as gone, so a list that long
 * gets no table.
 */

export type MyWorkByPersonProps = {
  /** Open records through `throughDay`, from the sources that were read whole. */
  items: readonly MyWorkItem[];
  /** Sources that were not read whole. Counts leave them out. */
  unread: readonly string[];
  /** What the server said about each, for whoever runs this install. */
  unreadDetail?: readonly string[];
  roster: ProjectAssigneeRoster;
  /** The signed-in reader, marked on their own line. */
  viewerId: string;
  days: number;
  /** The last calendar day counted as due. */
  throughDay: string;
  timeZone: string;
  calendarNotice?: string | null;
  /** The count the reader opened, if any. */
  selected?: { who: string; bucket: string } | null;
};

const BUCKET_LABELS: Record<TeamWorkBucket, string> = {
  overdue: "Overdue",
  date_passed: DRAFT_DATE_PASSED,
  due: "Due",
  undated: "No date",
};

function lineLabel(line: TeamWorkLine, viewerId: string): string {
  const { owner } = line;
  if (owner.kind === "departed") return "No longer on the team";
  if (owner.kind === "unlinked_staff") return "Contract staff without an account";
  if (owner.kind === "vacant") return "Unassigned";
  if (owner.kind === "shared") return "Shared deadlines";
  const name = owner.email ?? ASSIGNEE_EMAIL_UNAVAILABLE_LABEL;
  return owner.userId === viewerId ? `${name} (you)` : name;
}

function listInWords(labels: readonly string[]): string {
  return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

export function MyWorkByPerson({
  items,
  unread,
  unreadDetail = [],
  roster,
  viewerId,
  days,
  throughDay,
  timeZone,
  calendarNotice,
  selected,
}: MyWorkByPersonProps) {
  const incomplete = unread.length > 0;
  const teamTooLarge = roster.ok && roster.members.length >= WORKSPACE_ROSTER_LIMIT;
  const lines = roster.ok && !teamTooLarge ? groupTeamWorkByPerson(items, roster.members) : [];
  const href = (query: string) => `/my-work/by-person?days=${days}${query}`;

  const countColumn = (bucket: TeamWorkBucket): DataTableColumn<TeamWorkLine> => ({
    id: bucket,
    header: BUCKET_LABELS[bucket],
    align: "right",
    cell: (line) => {
      const count = line.items[bucket].length;
      // With a source missing, a zero is not known to be zero either.
      const shown = incomplete ? `${count}+` : String(count);
      if (count === 0) {
        if (!incomplete) return shown;
        return (
          <>
            <span aria-hidden="true">{shown}</span>
            <span className="sr-only">0 or more</span>
          </>
        );
      }
      return (
        <Link
          href={href(`&who=${line.key}&show=${bucket}#records`)}
          className="font-semibold underline"
          aria-label={`${count}${incomplete ? " or more" : ""} ${BUCKET_LABELS[bucket].toLowerCase()}, ${lineLabel(line, viewerId)}`}
        >
          {shown}
        </Link>
      );
    },
  });

  const columns: DataTableColumn<TeamWorkLine>[] = [
    { id: "who", header: "Assigned to", cell: (line) => <span className="[overflow-wrap:anywhere]">{lineLabel(line, viewerId)}</span> },
    // Only drafts can be past their date and not overdue, so that column shows when there are some.
    ...TEAM_WORK_BUCKETS.filter((bucket) => bucket !== "date_passed" || lines.some((line) => line.items[bucket].length > 0)).map(countColumn),
  ];

  const openLine = selected ? lines.find((line) => line.key === selected.who) : undefined;
  const openBucket = TEAM_WORK_BUCKETS.find((bucket) => bucket === selected?.bucket);
  const openItems = openLine && openBucket ? openLine.items[openBucket] : null;
  const through = formatWorkDeadlineDate(throughDay, timeZone);

  return (
    <section className="module-page">
      <PageHeader title="Work by person" description="Open work, counted for each person.">
        {calendarNotice ? <p className="module-note">{calendarNotice}</p> : null}
        {incomplete ? (
          <div className="module-alert" role="status">
            <p>{`Could not read ${listInWords(unread)}. Every count below leaves them out and may be short. Reload to try again.`}</p>
            {unreadDetail.length > 0 ? (
              <OperatorDetail>
                {unreadDetail.map((detail) => (
                  <p key={detail}>{detail}</p>
                ))}
              </OperatorDetail>
            ) : null}
          </div>
        ) : null}
      </PageHeader>

      <MyWorkScopeToggles scope="by_person" />

      <nav className="module-filter-rail" aria-label="Due within">
        {TEAM_WORK_INTERVALS.map((option) => (
          <Link
            key={option}
            href={`/my-work/by-person?days=${option}`}
            aria-current={option === days ? "page" : undefined}
            className={["module-filter-link", option === days ? "is-active" : ""].filter(Boolean).join(" ")}
          >
            <span className="module-filter-label">{`${option} days`}</span>
          </Link>
        ))}
      </nav>

      {teamTooLarge ? (
        <ErrorState
          title="This team is too large to count by person"
          description={`This view lists fewer than ${WORKSPACE_ROSTER_LIMIT} people. Use All my projects to see the work.`}
        />
      ) : roster.ok ? (
        <article className="module-section-surface">
          <h2 className="module-section-title">{`Due through ${through}`}</h2>
          <p className="module-section-description">Only work you can open is counted. Reviews and holds are not.</p>
          <DataTable columns={columns} rows={lines} getRowId={(line) => line.key} caption="Open work by person" className="mt-4" />
        </article>
      ) : (
        <ErrorState
          title="The team list could not be read"
          description="Work cannot be counted for each person without it. Reload to try again."
        />
      )}

      {openLine && openBucket && openItems ? (
        <article id="records" className="module-section-surface scroll-mt-24">
          <h2 className="module-section-title">
            {`${lineLabel(openLine, viewerId)}: ${BUCKET_LABELS[openBucket].toLowerCase()} (${openItems.length}${incomplete ? "+" : ""})`}
          </h2>
          {openItems.length > 0 ? (
            <div className="module-record-list">
              {openItems.map((item) => (
                <WorkItemRow key={`${item.sourceId}-${item.id}`} item={item} roster={roster} timeZone={timeZone} />
              ))}
            </div>
          ) : (
            <p className="module-empty-state">Nothing is here now.</p>
          )}
          <p className="module-note">
            <Link href={href("")} className="underline">
              Close this list
            </Link>
          </p>
        </article>
      ) : null}
    </section>
  );
}
