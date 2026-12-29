import { NextRequest, NextResponse } from "next/server";

import { addDays, comingUpFromMyWork, isDateAhead, sortComingUp } from "@/lib/dashboard/coming-up";
import { loadWorkspaceDates, type WorkspaceDatesSupabaseLike } from "@/lib/dashboard/workspace-dates";
import {
  buildDeadlineCalendar,
  DEADLINE_CALENDAR_CONTENT_TYPE,
  DEADLINE_CALENDAR_FILENAME,
} from "@/lib/my-work/calendar-file";
import { cappedSourceLabels, loadMyWork, MY_WORK_MAX_LIMIT_PER_SOURCE, MY_WORK_SOURCES_BY_ID } from "@/lib/my-work/query";
import { MY_WORK_DATED_BLOCKS, type MyWorkSourceId } from "@/lib/my-work/types";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { calendarDayNote, loadWorkspaceCalendar, todayIn } from "@/lib/time/workspace-calendar";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

export const runtime = "nodejs";

/** How far ahead the file looks. */
const CALENDAR_DAYS_AHEAD = 365;
const NOT_MADE = "No calendar file was made, because it would be missing dates.";

const named = (labels: readonly string[]) => [...new Set(labels)].join(", ");

/**
 * The next twelve months of dated work as a calendar file.
 *
 * The reads are the caller's own: the queue through `loadMyWork` and the
 * review, adoption and comment-period dates through `loadWorkspaceDates`, both
 * with the caller's client, so row-level security decides what is in the file.
 * Only dated work from today forward is read, so an overdue backlog cannot
 * push a future date past a read cap.
 *
 * A calendar is trusted to be complete. If a read failed or returned its full
 * cap, the route answers with a sentence instead of a file with dates missing.
 *
 * The "Unassigned" view is not offered: it needs the team roster, which only
 * the page reads.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const audit = createApiAuditLogger("my_work.calendar", request);
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);
    if (!membership) return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    const workspaceId = membership.workspace_id;

    const scope = request.nextUrl.searchParams.get("scope") ?? "assigned";
    if (scope !== "assigned" && scope !== "all_projects") {
      return NextResponse.json(
        { error: "A calendar file can hold your own work or all projects." },
        { status: 400 }
      );
    }

    const now = new Date();
    const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
    if (calendar.readError) {
      audit.warn("my_work_calendar_time_zone_unread", { workspaceId });
      return NextResponse.json(
        { error: "Could not read this workspace's time zone, so no calendar file was made. Try again." },
        { status: 503 }
      );
    }
    const { timeZone } = calendar;
    const today = todayIn(timeZone, now);
    const until = addDays(today, CALENDAR_DAYS_AHEAD);

    const [work, dates] = await Promise.all([
      loadMyWork(supabase, {
        workspaceId,
        userId: user.id,
        scope,
        // Only the unassigned view consults the roster.
        roster: { ok: true, members: [] },
        limitPerSource: MY_WORK_MAX_LIMIT_PER_SOURCE,
        // An award's spend-by day is stored as midnight UTC, which is the evening
        // before in a US workspace. Reading from yesterday keeps one due today.
        dueOnOrAfter: addDays(today, -1),
        dueOnOrBefore: until,
        datedOnly: true,
        now,
        calendar,
      }),
      loadWorkspaceDates(
        supabase as unknown as WorkspaceDatesSupabaseLike,
        workspaceId,
        today,
        until,
        now,
        calendar,
        MY_WORK_MAX_LIMIT_PER_SOURCE
      ),
    ]);

    const sourceIds = Object.keys(work.perSource) as MyWorkSourceId[];
    const failed = [...work.reads.all.map((failure) => failure.label), ...dates.failed];
    const pending = [
      ...sourceIds.filter((id) => work.perSource[id]?.pending).map((id) => MY_WORK_SOURCES_BY_ID[id].readLabel),
      ...dates.pending,
    ];
    if (failed.length > 0 || pending.length > 0) {
      audit.warn("my_work_calendar_unread", { workspaceId, failed: failed.length, pending: pending.length });
      return NextResponse.json(
        {
          // Trying again helps after a failed read, not when the installation lacks the record.
          error: failed.length > 0
            ? `Could not read ${named(failed)}. ${NOT_MADE} Try again.`
            : `This installation does not yet include ${named(pending)}. ${NOT_MADE}`,
          code: "unread",
        },
        { status: 503 }
      );
    }

    const capped = [...cappedSourceLabels(work), ...dates.capped];
    if (capped.length > 0) {
      audit.warn("my_work_calendar_row_limit", { workspaceId, sources: capped.length });
      // A smaller view helps only when every full source is one a person is assigned to.
      const sharedCapped = [
        ...cappedSourceLabels(work, (source) => !("assigneeColumn" in source && source.assigneeColumn)),
        ...dates.capped,
      ];
      return NextResponse.json(
        {
          error: `The next 12 months hold ${work.limitPerSource} or more ${named(capped)}. ${NOT_MADE}${
            scope === "all_projects" && sharedCapped.length === 0 ? " Try the Assigned to me view." : ""
          }`,
          code: "row_limit",
        },
        { status: 409 }
      );
    }

    const datedWork = work.items.filter((item) => MY_WORK_DATED_BLOCKS.includes(item.block));
    const fromWork = comingUpFromMyWork(datedWork, timeZone);
    // Every dated row must land on a day. One that does not is a missing date.
    if (fromWork.length !== datedWork.length) {
      audit.error("my_work_calendar_unplaced_dates", { workspaceId, unplaced: datedWork.length - fromWork.length });
      return NextResponse.json(
        { error: `Some dates could not be placed on a day. ${NOT_MADE}`, code: "unplaced" },
        { status: 500 }
      );
    }

    // A date still open in a workspace with no time zone can sit just before today.
    const events = sortComingUp([...fromWork, ...dates.missed, ...dates.items]).filter(
      (event) => isDateAhead(event) && event.dueOn <= until
    );
    if (events.length === 0) {
      return NextResponse.json({ error: "Nothing is due in the next 12 months.", code: "no_dates" }, { status: 404 });
    }

    const body = buildDeadlineCalendar({
      events,
      origin: request.nextUrl.origin,
      generatedAt: now,
      dayNote: calendarDayNote(calendar),
    });
    audit.info("my_work_calendar_exported", { workspaceId, userId: user.id, scope, events: events.length });
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": DEADLINE_CALENDAR_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="${DEADLINE_CALENDAR_FILENAME}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    audit.error("my_work_calendar_failed", { code: error instanceof Error ? error.name : "unknown_error" });
    return NextResponse.json({ error: "The calendar file could not be made. Try again." }, { status: 500 });
  }
}
