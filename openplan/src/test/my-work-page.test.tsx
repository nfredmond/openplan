import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReadFailureLog } from "@/lib/ui/read-failures";

/**
 * /my-work PAGE WIRING — the seam the board tests cannot see.
 *
 * The board renders whatever it is handed, so its tests pass with a described
 * result whether or not the page ever loads the queue. This is the
 * shipped-invisible defect class: a complete, tested work queue no planner can
 * reach because the page forgot to call it, or called it with the wrong client,
 * or ignored the scope in the URL.
 *
 * THE BINDING THAT MATTERS MOST: `loadMyWork` must receive the SAME client the
 * page created for the signed-in caller — the RLS client. Four of the queue's
 * sources have no workspace_id column of their own; a service-role client here
 * would be a cross-tenant leak with nothing left to stop it. The roster is the
 * mirror image: it MUST get the service-role client, because
 * `members_read_own` makes an RLS roster read return one row and the page would
 * then report every teammate's work as belonging to somebody who left.
 *
 * MUTATION-VERIFIED (2026-08-11), each reverted after: handing the queue the
 * service-role client, hardcoding the scope to "assigned", and hardcoding
 * `isViewer` to false.
 */

// The workspace row the calendar reads. Each test sets it; null is a failed read.
let workspaceRow: { time_zone: string | null; home_country_code: string | null } | null = null;
const workspaceReads: Array<{ columns: string; id: unknown }> = [];
const RLS_CLIENT = {
  auth: { getUser: async () => ({ data: { user: { id: USER_ID() } } }) },
  from(table: string) {
    if (table !== "workspaces") throw new Error(`unexpected read of ${table}`);
    return {
      select: (columns: string) => ({
        eq: (_column: string, id: unknown) => ({
          maybeSingle: async () => {
            workspaceReads.push({ columns, id });
            return workspaceRow
              ? { data: workspaceRow, error: null }
              : { data: null, error: { message: "column workspaces.time_zone does not exist" } };
          },
        }),
      }),
    };
  },
};
function USER_ID() {
  return "44444444-0000-4000-8000-000000000004";
}
const SERVICE_CLIENT = { serviceRole: true };
const WORKSPACE_ID = "aaaaaaaa-0000-4000-8000-000000000001";

const createClientMock = vi.fn(async () => RLS_CLIENT);
const createServiceRoleClientMock = vi.fn(() => SERVICE_CLIENT);
const loadWorkspaceContextMock = vi.fn();
const loadRosterMock = vi.fn();
const loadParticipantWorkMock = vi.fn();
vi.mock("@/lib/invoicing/contracts/participant-work",()=>({loadParticipantWork:(...args:unknown[])=>loadParticipantWorkMock(...args)}));
const loadMyWorkMock = vi.fn();
const loadOtherWorkspaceDecisionPackageWorkMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...(args as [])),
  createServiceRoleClient: () => createServiceRoleClientMock(),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadWorkspaceContext: (...args: unknown[]) => loadWorkspaceContextMock(...args),
}));

vi.mock("@/lib/projects/assignee-roster", () => ({
  loadProjectAssigneeRoster: (...args: unknown[]) => loadRosterMock(...args),
}));

// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/my-work/query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/my-work/query")>()),
  loadMyWork: (...args: unknown[]) => loadMyWorkMock(...args),
  loadOtherWorkspaceDecisionPackageWork: (...args: unknown[]) =>
    loadOtherWorkspaceDecisionPackageWorkMock(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));

import MyWorkPage from "@/app/(app)/my-work/page";
import { MyWorkBoard } from "@/components/my-work/my-work-board";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";

function emptyResult(overrides: Record<string, unknown> = {}) {
  return {
    scope: "assigned",
    items: [],
    reads: new ReadFailureLog(),
    perSource: {},
    rowsRead: {},
    limitPerSource: 20,
    departedIncludedInUnassigned: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  workspaceRow = { time_zone: null, home_country_code: null };
  workspaceReads.length = 0;
  loadParticipantWorkMock.mockResolvedValue({rows:[],complete:true});
  createClientMock.mockResolvedValue(RLS_CLIENT);
  createServiceRoleClientMock.mockReturnValue(SERVICE_CLIENT);
  loadWorkspaceContextMock.mockResolvedValue({
    membership: { workspace_id: WORKSPACE_ID, role: "member" },
    options: [
      { id: WORKSPACE_ID, name: "Current workspace" },
      { id: "bbbbbbbb-0000-4000-8000-000000000002", name: "Review workspace" },
    ],
  });
  loadRosterMock.mockResolvedValue({ ok: true, members: [] });
  loadMyWorkMock.mockResolvedValue(emptyResult());
  loadOtherWorkspaceDecisionPackageWorkMock.mockResolvedValue({
    workspaces: [],
    reads: new ReadFailureLog(),
  });
});

async function renderPage(scope?: string) {
  return (await MyWorkPage({
    searchParams: Promise.resolve(scope === undefined ? {} : { scope }),
  })) as { type: unknown; props: Record<string, unknown> };
}

describe("/my-work page wiring", () => {
  it("reads the queue with the caller's RLS client and the roster with the service role", async () => {
    await renderPage();

    expect(loadMyWorkMock).toHaveBeenCalledTimes(1);
    expect(loadMyWorkMock.mock.calls[0][0]).toBe(RLS_CLIENT);
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({
      workspaceId: WORKSPACE_ID,
      userId: USER_ID(),
    });
    expect(loadOtherWorkspaceDecisionPackageWorkMock).toHaveBeenCalledWith(RLS_CLIENT, {
      currentWorkspaceId: WORKSPACE_ID,
      workspaces: [
        { id: WORKSPACE_ID, name: "Current workspace" },
        { id: "bbbbbbbb-0000-4000-8000-000000000002", name: "Review workspace" },
      ],
    });

    expect(loadRosterMock).toHaveBeenCalledTimes(1);
    expect(loadRosterMock.mock.calls[0][0]).toBe(SERVICE_CLIENT);
    expect(loadRosterMock.mock.calls[0][1]).toBe(USER_ID());
    expect(loadRosterMock.mock.calls[0][2]).toBe(WORKSPACE_ID);
  });

  it("carries the scope from the URL into the read, and falls back for anything else", async () => {
    // VARY THE BINDING: one fixture cannot tell "threads the scope" from
    // "hardcodes the default".
    await renderPage("unassigned");
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({ scope: "unassigned" });

    loadMyWorkMock.mockClear();
    await renderPage("all_projects");
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({ scope: "all_projects" });

    loadMyWorkMock.mockClear();
    await renderPage("../etc/passwd");
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({ scope: "assigned" });
  });

  it("puts the queue and the board on the workspace's calendar", async () => {
    // VARY THE BINDING: one zone cannot tell "threads the zone" from a constant.
    workspaceRow = { time_zone: "America/Los_Angeles", home_country_code: "US" };
    const pacific = await renderPage();
    expect(workspaceReads).toEqual([{ columns: "time_zone, home_country_code", id: WORKSPACE_ID }]);
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({ calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" } });
    expect(pacific.props.timeZone).toBe("America/Los_Angeles");

    loadMyWorkMock.mockClear();
    workspaceRow = { time_zone: "Asia/Tokyo", home_country_code: "JP" };
    const tokyo = await renderPage();
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({ calendar: { timeZone: "Asia/Tokyo" } });
    expect(tokyo.props.timeZone).toBe("Asia/Tokyo");

    // A failed read is UTC, as before the workspace had a zone.
    loadMyWorkMock.mockClear();
    workspaceRow = null;
    const unread = await renderPage();
    expect(loadMyWorkMock.mock.calls[0][1]).toMatchObject({ calendar: { timeZone: "UTC", source: "utc_fallback" } });
    expect(unread.props.timeZone).toBe("UTC");
    expect(unread.props.calendarNotice).toContain("workspace calendar is unavailable");
    expect(pacific.props.calendarNotice).toBeNull();
    workspaceRow = { time_zone: null, home_country_code: "US" };
    expect((await renderPage()).props.calendarNotice).toContain("no workspace time zone is set");
    // The printed sheet says its days may not be the workspace's.
    expect((unread.props.weekAhead as { today: string }).today).toContain("(UTC, workspace calendar unavailable)");
  });

  it("hands the board the roster it read, and the caller's role", async () => {
    const roster = { ok: true, members: [{ userId: USER_ID(), email: "a@b.gov", role: "member" }] };
    loadRosterMock.mockResolvedValue(roster);
    const element = await renderPage();

    expect(element.type).toBe(MyWorkBoard);
    expect(element.props.roster).toBe(roster);
    expect(element.props.isViewer).toBe(false);
    expect(loadMyWorkMock.mock.calls.at(-1)?.[1]).toMatchObject({ readOnly: false });

    // VARY THE BINDING on the role too.
    loadWorkspaceContextMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
      options: [{ id: WORKSPACE_ID, name: "Current workspace" }],
    });
    const viewerElement = await renderPage();
    expect(viewerElement.props.isViewer).toBe(true);
    expect(loadMyWorkMock.mock.calls.at(-1)?.[1]).toMatchObject({ readOnly: true });
  });

  it("hands the board a week-ahead sheet built from the same queue, and the workspace's name", async () => {
    loadWorkspaceContextMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      workspace: { id: WORKSPACE_ID, name: " Current workspace " },
      options: [{ id: WORKSPACE_ID, name: "Current workspace" }],
    });
    const hold = {
      sourceId: "stage_gate_holds", block: "blocked_projects", id: "g1", title: "Environmental review on hold",
      projectId: null, projectName: "Main Street", dueOn: null, isOverdue: false, ownerLabel: null,
      badge: { label: "Hold", tone: "warning" }, detail: null, href: "/projects/p1", dedupKey: null,
    };
    loadMyWorkMock.mockResolvedValue(emptyResult({ items: [hold] }));
    const element = await renderPage();
    const sheet = element.props.weekAhead as { blocked: Array<{ title: string; project: string }>; overdue: unknown[] };

    expect(sheet.blocked).toEqual([expect.objectContaining({ title: "Environmental review on hold", project: "Main Street" })]);
    expect(sheet.overdue).toEqual([]);
    expect(element.props.workspaceName).toBe("Current workspace");
    // Printing reads nothing more: the queue was read once.
    expect(loadMyWorkMock).toHaveBeenCalledTimes(1);
  });

  it("hands cross-workspace decision-package obligations to the visible board", async () => {
    loadOtherWorkspaceDecisionPackageWorkMock.mockResolvedValue({
      workspaces: [{
        workspaceId: "bbbbbbbb-0000-4000-8000-000000000002",
        workspaceName: "Review workspace",
      }],
      reads: new ReadFailureLog(),
    });

    const element = await renderPage();

    expect(element.props.otherWorkspaceDecisionPackageWork).toEqual([{
      workspaceId: "bbbbbbbb-0000-4000-8000-000000000002",
      workspaceName: "Review workspace",
    }]);
  });

  it("discloses the roster failure and the queue's failures in one sentence", async () => {
    loadRosterMock.mockImplementation(
      async (
        _service: unknown,
        _callerId: string,
        _workspaceId: string,
        reads: { check: (label: string, result: unknown) => boolean }
      ) => {
        reads.check("this workspace's team roster", { error: { message: "no service key" } });
        return { ok: false };
      }
    );
    const queueReads = new ReadFailureLog();
    queueReads.check("project deliverables", { error: { message: "permission denied" } });
    loadMyWorkMock.mockResolvedValue(emptyResult({ reads: queueReads }));

    const element = await renderPage();
    const summary = element.props.readFailureSummary as string;

    // ONE sentence naming both — two sentences each look like the whole story.
    expect(summary).toContain("this workspace's team roster");
    expect(summary).toContain("project deliverables");
    expect(summary.match(/This page could not read/g)).toHaveLength(1);
  });

  it("discloses a failed cross-workspace decision-package probe in the same visible summary", async () => {
    const crossWorkspaceReads = new ReadFailureLog();
    crossWorkspaceReads.check("decision packages in Review workspace", {
      error: { message: "permission denied" },
    });
    loadOtherWorkspaceDecisionPackageWorkMock.mockResolvedValue({
      workspaces: [],
      reads: crossWorkspaceReads,
    });

    const element = await renderPage();

    expect(element.props.readFailureSummary).toContain("decision packages in Review workspace");
  });

  it("asks for a workspace instead of an empty queue when the caller has none", async () => {
    loadWorkspaceContextMock.mockResolvedValue({ membership: null, options: [] });

    const element = await renderPage();

    expect(element.type).toBe(WorkspaceMembershipRequired);
    expect(loadMyWorkMock).not.toHaveBeenCalled();
    expect(loadOtherWorkspaceDecisionPackageWorkMock).not.toHaveBeenCalled();
    // And no service-role client is created for a caller with no workspace.
    expect(createServiceRoleClientMock).not.toHaveBeenCalled();
  });

  it("starts every read at once and holds only the queue for the roster and the calendar", async () => {
    const started: string[] = [];
    const release: Record<string, (value?: unknown) => void> = {};
    const hold = (name: string, answer: unknown) => () =>
      new Promise((resolve) => {
        started.push(name);
        release[name] = () => resolve(answer);
      });
    loadRosterMock.mockImplementation(hold("roster", { ok: true, members: [] }));
    loadParticipantWorkMock.mockImplementation(hold("participant", { rows: [], complete: true }));
    loadOtherWorkspaceDecisionPackageWorkMock.mockImplementation(
      hold("other", { workspaces: [], reads: new ReadFailureLog() })
    );
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    const page = renderPage();
    await settle();
    expect([...started].sort()).toEqual(["other", "participant", "roster"]);
    expect(workspaceReads).toHaveLength(1);
    // The calendar has answered. Without the roster the queue would misname teammates' work.
    expect(loadMyWorkMock).not.toHaveBeenCalled();

    release.roster();
    await settle();
    expect(loadMyWorkMock).toHaveBeenCalledTimes(1);

    release.participant();
    release.other();
    expect((await page).type).toBe(MyWorkBoard);
  });

  it("sends a signed-out visitor to sign in", async () => {
    createClientMock.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: null } }) },
    } as unknown as typeof RLS_CLIENT);

    await expect(renderPage()).rejects.toThrow("redirect:/sign-in");
    expect(loadMyWorkMock).not.toHaveBeenCalled();
  });
});

describe("external consultant My Work entry",()=>{
 it("loads explicitly shared assignments with the caller client before requiring workspace membership",async()=>{
  loadWorkspaceContextMock.mockResolvedValue({membership:null,options:[]});const assignments={rows:[{id:"contract-a",title:"Synthetic external assignment",returned_invoices:1}],complete:true};loadParticipantWorkMock.mockResolvedValue(assignments);
  const page=await renderPage();expect(loadParticipantWorkMock).toHaveBeenCalledWith(RLS_CLIENT);expect(page.props).toMatchObject({work:assignments,standalone:true});expect(loadMyWorkMock).not.toHaveBeenCalled();expect(loadRosterMock).not.toHaveBeenCalled();
 });
 it("retains scoped consultant work alongside a member queue and preserves read failure",async()=>{
  const assignments={rows:[],complete:false};loadParticipantWorkMock.mockResolvedValue(assignments);const page=await renderPage();expect(page.type).toBe(MyWorkBoard);expect(page.props.participantWork).toEqual(assignments);
  loadWorkspaceContextMock.mockResolvedValue({membership:null,options:[]});const external=await renderPage();expect(external.props.work).toEqual(assignments);expect(external.props.standalone).toBe(true);
 });
});
