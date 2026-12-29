import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReadFailureLog } from "@/lib/ui/read-failures";

/**
 * /my-work/by-person, the wiring the component tests cannot see: which client
 * reads the work, who may open the page, and what the URL may ask for.
 *
 * Seen to fail without the line each protects: handing the work read the
 * service-role client, reading before the membership check, and passing the
 * URL's day count through unchecked.
 */

const USER_ID = "44444444-0000-4000-8000-000000000004";
const WORKSPACE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const RLS_CLIENT = {
  auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { time_zone: "America/Chicago", home_country_code: "US" }, error: null }) }),
    }),
  }),
};
const SERVICE_CLIENT = { serviceRole: true };

const loadWorkspaceContextMock = vi.fn();
const loadRosterMock = vi.fn();
const loadTeamWorkMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => RLS_CLIENT,
  createServiceRoleClient: () => SERVICE_CLIENT,
}));
vi.mock("@/lib/workspaces/current", () => ({
  loadWorkspaceContext: (...args: unknown[]) => loadWorkspaceContextMock(...args),
}));
vi.mock("@/lib/projects/assignee-roster", () => ({
  loadProjectAssigneeRoster: (...args: unknown[]) => loadRosterMock(...args),
}));
vi.mock("@/lib/my-work/query", () => ({
  loadTeamWork: (...args: unknown[]) => loadTeamWorkMock(...args),
}));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));

import MyWorkByPersonPage from "@/app/(app)/my-work/by-person/page";
import { MyWorkByPerson } from "@/components/my-work/my-work-by-person";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { addDays } from "@/lib/dashboard/coming-up";
import { todayIn } from "@/lib/time/workspace-calendar";

beforeEach(() => {
  vi.clearAllMocks();
  loadWorkspaceContextMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role: "member" }, options: [] });
  loadRosterMock.mockResolvedValue({ ok: true, members: [] });
  const reads = new ReadFailureLog();
  reads.check("project milestones", { error: { message: "permission denied" } });
  loadTeamWorkMock.mockResolvedValue({ items: [], unread: ["project milestones"], reads });
});

async function renderPage(query: Record<string, string> = {}) {
  return (await MyWorkByPersonPage({ searchParams: Promise.resolve(query) })) as { type: unknown; props: Record<string, unknown> };
}

describe("/my-work/by-person page", () => {
  it.each(["member", "viewer"])("reads the work with the signed-in client for a %s, and the roster with the service role", async (role) => {
    loadWorkspaceContextMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role }, options: [] });
    const page = await renderPage();

    expect(page.type).toBe(MyWorkByPerson);
    expect(loadTeamWorkMock).toHaveBeenCalledTimes(1);
    expect(loadTeamWorkMock.mock.calls[0][0]).toBe(RLS_CLIENT);
    expect(loadRosterMock.mock.calls[0].slice(0, 3)).toEqual([SERVICE_CLIENT, USER_ID, WORKSPACE_ID]);
    // The last day is counted on the workspace's calendar, 14 days out unless the URL says otherwise.
    const throughDay = addDays(todayIn("America/Chicago"), 14);
    expect(loadTeamWorkMock.mock.calls[0][1]).toEqual({ workspaceId: WORKSPACE_ID, calendar: expect.objectContaining({ timeZone: "America/Chicago", source: "workspace_setting" }), dueOnOrBefore: throughDay });
    expect(page.props).toMatchObject({ days: 14, throughDay, unread: ["project milestones"], unreadDetail: ["project milestones: permission denied"], viewerId: USER_ID, selected: null });
  });

  it("reads nothing for an account with no workspace", async () => {
    loadWorkspaceContextMock.mockResolvedValue({ membership: null, options: [] });
    const page = await renderPage();

    expect(page.type).toBe(WorkspaceMembershipRequired);
    expect(loadTeamWorkMock).not.toHaveBeenCalled();
    expect(loadRosterMock).not.toHaveBeenCalled();
  });

  it("takes the interval and the opened count from the URL, and only a listed interval", async () => {
    const page = await renderPage({ days: "30", who: "vacant", show: "overdue" });
    expect(page.props).toMatchObject({ days: 30, selected: { who: "vacant", bucket: "overdue" } });
    expect(loadTeamWorkMock.mock.calls[0][1].dueOnOrBefore).toBe(addDays(todayIn("America/Chicago"), 30));

    expect((await renderPage({ days: "36500" })).props.days).toBe(14);
  });
});
