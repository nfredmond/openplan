import { beforeEach, describe, expect, it, vi } from "vitest";
import { pagingFake } from "./helpers/paging-fake";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

const PROGRAM_ID = "11111111-1111-4111-8111-111111111111";
const PROGRAM_CREATED_ID = "99999999-9999-4999-8999-999999999999";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const SECONDARY_WORKSPACE_ID = "88888888-8888-4888-8888-888888888888";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";

const programsOrderMock = vi.fn();
const programsSelectMock = vi.fn(() => ({ order: programsOrderMock }));
const programsSingleMock = vi.fn();
const programsInsertSelectMock = vi.fn(() => ({ single: programsSingleMock }));
const programsInsertMock = vi.fn(() => ({ select: programsInsertSelectMock }));

const projectMaybeSingleMock = vi.fn();
const projectInMock = vi.fn();
const projectEqMock = vi.fn(() => ({ maybeSingle: projectMaybeSingleMock, in: projectInMock }));
const projectSelectMock = vi.fn(() => ({ eq: projectEqMock }));

const membershipMaybeSingleMock = vi.fn();
const membershipLimitMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipSelectMock = vi.fn(() => ({ eq: vi.fn((column: string) => (column === "workspace_id" ? { eq: membershipEqUserMock } : { limit: membershipLimitMock, maybeSingle: membershipMaybeSingleMock })) }));

const programLinksInMock = vi.fn();
// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const programLinksPaging = pagingFake(() => programLinksInMock(), { serverCap: 1000 });
const programLinksSelectMock = vi.fn(() => programLinksPaging.chain);
const programLinksInsertMock = vi.fn();

const plansProjectInMock = vi.fn();
const plansWorkspaceInMock = vi.fn();
const plansEqWorkspaceMock = vi.fn(() => ({ in: plansWorkspaceInMock }));
const plansSelectRouteMock = vi.fn((columns: string) => {
  if (columns === "id, project_id") {
    return { in: plansProjectInMock };
  }
  return { eq: plansEqWorkspaceMock };
});

const reportsProjectInMock = vi.fn();
const reportsWorkspaceInMock = vi.fn();
const reportsExplicitInMock = vi.fn();
const reportsEqWorkspaceMock = vi.fn(() => ({ in: reportsWorkspaceInMock }));
const reportsSelectRouteMock = vi.fn((columns: string) => {
  if (columns === "id, project_id, status") {
    return { in: reportsProjectInMock };
  }
  if (columns === "id, status") {
    return { in: reportsExplicitInMock };
  }
  return { eq: reportsEqWorkspaceMock };
});

const engagementProjectInMock = vi.fn();
const engagementWorkspaceInMock = vi.fn();
const engagementEqWorkspaceMock = vi.fn(() => ({ in: engagementWorkspaceInMock }));
const engagementSelectMock = vi.fn((columns: string) => {
  if (columns === "id, project_id") {
    return { in: engagementProjectInMock };
  }
  return { eq: engagementEqWorkspaceMock };
});

const reportArtifactsInMock = vi.fn();
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const engagementItemsInMock = vi.fn();
const engagementItemsPaging = pagingFake(() => engagementItemsInMock(), { serverCap: 1000 });
const engagementItemsSelectMock = vi.fn((...args: unknown[]) => {
  engagementItemsPaging.calls.push(["select", ...args]);
  return engagementItemsPaging.chain;
});

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const fromMock = vi.fn((table: string) => {
  if (table === "programs") {
    return {
      select: programsSelectMock,
      insert: programsInsertMock,
    };
  }
  if (table === "projects") {
    return {
      select: projectSelectMock,
    };
  }
  if (table === "workspace_members") {
    return {
      select: membershipSelectMock,
    };
  }
  if (table === "program_links") {
    return {
      select: programLinksSelectMock,
      insert: programLinksInsertMock,
    };
  }
  if (table === "plans") {
    return {
      select: plansSelectRouteMock,
    };
  }
  if (table === "reports") {
    return {
      select: reportsSelectRouteMock,
    };
  }
  if (table === "engagement_campaigns") {
    return {
      select: engagementSelectMock,
    };
  }
  if (table === "report_artifacts") {
    return {
      select: reportArtifactsSelectMock,
    };
  }
  if (table === "engagement_items") {
    return {
      select: engagementItemsSelectMock,
    };
  }

  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/workspaces/current", async () => {
  const actual = await vi.importActual<typeof import("@/lib/workspaces/current")>("@/lib/workspaces/current");
  return {
    ...actual,
    loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
  };
});

import { GET as getPrograms, POST as postPrograms } from "@/app/api/programs/route";

function jsonRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/programs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("/api/programs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    programLinksPaging.reset();
    engagementItemsPaging.reset();

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({
      data: {
        user: { id: "22222222-2222-4222-8222-222222222222" },
      },
    });

    programsOrderMock.mockResolvedValue({
      data: [
        {
          id: PROGRAM_ID,
          workspace_id: WORKSPACE_ID,
          project_id: PROJECT_ID,
          title: "2027 RTIP Downtown package",
          program_type: "rtip",
          status: "assembling",
          cycle_name: "2027 RTIP",
          sponsor_agency: "NCTC",
          fiscal_year_start: 2027,
          fiscal_year_end: 2030,
          nomination_due_at: "2026-06-01T17:00:00.000Z",
          adoption_target_at: "2026-09-01T17:00:00.000Z",
          summary: "Downtown package",
          projects: { id: PROJECT_ID, name: "Downtown safety project" },
        },
      ],
      error: null,
    });

    programLinksInMock.mockResolvedValue({
      data: [
        { id: "link-1", program_id: PROGRAM_ID, link_type: "plan", linked_id: "plan-1", label: "Linked plan" },
        { id: "link-2", program_id: PROGRAM_ID, link_type: "report", linked_id: "report-1", label: "Linked report" },
      ],
      error: null,
    });

    plansProjectInMock.mockResolvedValue({
      data: [{ id: "plan-2", project_id: PROJECT_ID }],
      error: null,
    });

    reportsProjectInMock.mockResolvedValue({
      data: [{ id: "report-2", project_id: PROJECT_ID, status: "generated" }],
      error: null,
    });

    engagementProjectInMock.mockResolvedValue({
      data: [{ id: "campaign-1", project_id: PROJECT_ID }],
      error: null,
    });

    reportsExplicitInMock.mockResolvedValue({
      data: [{ id: "report-1", status: "generated" }],
      error: null,
    });

    reportArtifactsInMock.mockResolvedValue({
      data: [{ report_id: "report-1" }],
      error: null,
    });

    engagementItemsInMock.mockResolvedValue({
      data: [],
      error: null,
    });

    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        workspace_id: WORKSPACE_ID,
        name: "Downtown safety project",
      },
      error: null,
    });

    membershipMaybeSingleMock.mockResolvedValue({
      data: {
        workspace_id: WORKSPACE_ID,
        role: "member",
      },
      error: null,
    });

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: {
        workspace_id: WORKSPACE_ID,
        role: "member",
        workspaces: {
          name: "Primary workspace",
          plan: "pilot",
          created_at: "2026-04-12T18:00:00.000Z",
        },
      },
      workspace: {
        name: "Primary workspace",
        plan: "pilot",
        created_at: "2026-04-12T18:00:00.000Z",
      },
    });

    programsSingleMock.mockResolvedValue({
      data: {
        id: PROGRAM_CREATED_ID,
        workspace_id: WORKSPACE_ID,
        project_id: PROJECT_ID,
        title: "2027 RTIP Downtown package",
        program_type: "rtip",
        status: "draft",
        cycle_name: "2027 RTIP",
      },
      error: null,
    });

    programLinksInsertMock.mockResolvedValue({ error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("GET returns the program catalog with readiness and linkage summaries", async () => {
    const response = await getPrograms(new NextRequest("http://localhost/api/programs"));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      programs: [
        expect.objectContaining({
          id: PROGRAM_ID,
          linkageCounts: {
            plans: 2,
            reports: 2,
            engagementCampaigns: 1,
            relatedProjects: 1,
            reportArtifacts: 1,
          },
          readiness: expect.objectContaining({
            ready: true,
            readyCheckCount: 8,
          }),
          workflow: expect.objectContaining({
            label: "Ready for package assembly",
          }),
        }),
      ],
      summary: {
        byStatus: { assembling: 1 },
        byType: { rtip: 1 },
      },
    });
  });

  it("GET counts every linked project past the 1,000-row cap, and the primary project once", async () => {
    programLinksInMock.mockResolvedValue({
      data: [PROJECT_ID, ...Array.from({ length: 1100 }, (_, index) => `project-${index}`)].map((linked_id, index) => ({
        id: `link-${index}`,
        program_id: PROGRAM_ID,
        link_type: "project_record",
        linked_id,
        label: null,
      })),
      error: null,
    });

    const response = await getPrograms(new NextRequest("http://localhost/api/programs"));

    const body = await response.json();
    expect(body.programs[0].linkageCounts.relatedProjects).toBe(1101);
  });

  /*
    PostgREST stops a response at 1,000 rows with no error. The linked
    campaign's comments were read in one request, so the workflow note counted
    1,234 approved comments as 1,000 and the 7 pending ones, which sort last,
    as none.
  */
  it("GET counts every comment on a linked campaign past the 1,000-row cap", async () => {
    programLinksInMock.mockResolvedValue({
      data: [
        { id: "link-1", program_id: PROGRAM_ID, link_type: "plan", linked_id: "plan-1", label: "Linked plan" },
        { id: "link-2", program_id: PROGRAM_ID, link_type: "report", linked_id: "report-1", label: "Linked report" },
        {
          id: "link-3",
          program_id: PROGRAM_ID,
          link_type: "engagement_campaign",
          linked_id: "campaign-9",
          label: "Linked campaign",
        },
      ],
      error: null,
    });
    engagementItemsInMock.mockResolvedValue({
      data: [
        ...Array.from({ length: 1234 }, () => ({ campaign_id: "campaign-9", status: "approved" })),
        ...Array.from({ length: 7 }, () => ({ campaign_id: "campaign-9", status: "pending" })),
      ],
      error: null,
    });

    const response = await getPrograms(new NextRequest("http://localhost/api/programs"));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.programs[0].workflow.reviewNotes).toContain("1234 approved engagement items and 7 pending.");
    expect(engagementItemsPaging.calls[0]).toEqual(["select", "campaign_id, status"]);
    expect(engagementItemsPaging.calls).toContainEqual(["in", "campaign_id", ["campaign-9"]]);
    expect(
      engagementItemsPaging.calls.filter(([method]) => method === "order").slice(0, 2).map(([, column]) => column)
    ).toEqual(["created_at", "id"]);
  });

  it("GET refuses the summary when a comment page fails part way", async () => {
    programLinksInMock.mockResolvedValue({
      data: [{ id: "link-3", program_id: PROGRAM_ID, link_type: "engagement_campaign", linked_id: "campaign-9", label: null }],
      error: null,
    });
    engagementItemsInMock.mockResolvedValue({
      data: Array.from({ length: 1234 }, () => ({ campaign_id: "campaign-9", status: "approved" })),
      error: null,
    });
    engagementItemsPaging.failPage(2, { message: "statement timeout", code: "57014" });

    const response = await getPrograms(new NextRequest("http://localhost/api/programs"));

    expect(response.status).toBe(500);
  });

  it("POST creates a program record", async () => {
    const response = await postPrograms(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "2027 RTIP Downtown package",
        programType: "rtip",
        cycleName: "2027 RTIP",
        fiscalYearStart: 2027,
        fiscalYearEnd: 2030,
      })
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      programId: PROGRAM_CREATED_ID,
    });
    expect(programsInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE_ID,
        project_id: PROJECT_ID,
        title: "2027 RTIP Downtown package",
        program_type: "rtip",
        cycle_name: "2027 RTIP",
      })
    );
    expect(loadCurrentWorkspaceMembershipMock).not.toHaveBeenCalled();
  });

  it("POST accepts a program with 60 linked projects", async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`);
    projectInMock.mockImplementation(async (_column: string, batch: string[]) => ({
      data: batch.map((id) => ({ id, workspace_id: WORKSPACE_ID, name: "Project" })),
      error: null,
    }));

    const response = await postPrograms(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "2027 TIP",
        programType: "rtip",
        cycleName: "2027",
        links: ids.map((linkedId) => ({ linkType: "project_record", linkedId })),
      })
    );

    expect(response.status).toBe(201);
    expect(programLinksInsertMock.mock.calls[0][0]).toHaveLength(60);
  });

  it("POST without projectId uses the helper-selected current workspace", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({
      membership: {
        workspace_id: SECONDARY_WORKSPACE_ID,
        role: "owner",
        workspaces: {
          name: "Newest workspace",
          plan: "pilot",
          created_at: "2026-04-13T01:00:00.000Z",
        },
      },
      workspace: {
        name: "Newest workspace",
        plan: "pilot",
        created_at: "2026-04-13T01:00:00.000Z",
      },
    });

    const response = await postPrograms(
      jsonRequest({
        title: "Unanchored RTIP",
        programType: "rtip",
        cycleName: "2029 RTIP",
      })
    );

    expect(response.status).toBe(201);
    expect(loadCurrentWorkspaceMembershipMock).toHaveBeenCalled();
    expect(programsInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: SECONDARY_WORKSPACE_ID,
        project_id: null,
        title: "Unanchored RTIP",
        cycle_name: "2029 RTIP",
      })
    );
  });
});
