import { redirect } from "next/navigation";

import { MyWorkByPerson } from "@/components/my-work/my-work-by-person";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { addDays } from "@/lib/dashboard/coming-up";
import { loadTeamWork } from "@/lib/my-work/query";
import { normalizeTeamWorkInterval } from "@/lib/my-work/types";
import { loadProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar, todayIn, workspaceCalendarNotice } from "@/lib/time/workspace-calendar";
import { moduleMetadata } from "@/lib/ui/page-title";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { loadWorkspaceContext } from "@/lib/workspaces/current";

export const metadata = moduleMetadata("Work by person");

type Query = { days?: string | string[]; who?: string | string[]; show?: string | string[] };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

/**
 * /my-work/by-person: the team's open work, counted for each person.
 *
 * The same two clients as /my-work, for the same reasons. The work is read
 * with the signed-in client, so row-level security decides what is counted.
 * The roster is read with the service role behind its own membership check,
 * because a member's own client can read only their own membership row.
 */
export default async function MyWorkByPersonPage({ searchParams }: { searchParams?: Promise<Query> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { membership } = await loadWorkspaceContext(supabase, user.id);
  if (!membership) {
    return <WorkspaceMembershipRequired moduleLabel="My work" />;
  }

  const workspaceId = membership.workspace_id;
  const query = (await searchParams) ?? {};
  const days = normalizeTeamWorkInterval(query.days);

  const [roster, calendar] = await Promise.all([
    loadProjectAssigneeRoster(createServiceRoleClient(), user.id, workspaceId, new ReadFailureLog()),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);
  const throughDay = addDays(todayIn(calendar.timeZone), days);
  const work = await loadTeamWork(supabase, { workspaceId, timeZone: calendar.timeZone, dueOnOrBefore: throughDay });

  return (
    <MyWorkByPerson
      items={work.items}
      unread={work.unread}
      unreadDetail={work.reads.messages()}
      roster={roster}
      viewerId={user.id}
      days={days}
      throughDay={throughDay}
      timeZone={calendar.timeZone}
      calendarNotice={workspaceCalendarNotice(calendar)}
      selected={query.who && query.show ? { who: first(query.who), bucket: first(query.show) } : null}
    />
  );
}
