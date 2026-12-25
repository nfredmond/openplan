import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeProgramTables } from "./helpers/fake-program-tables";

const createClientMock = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { DELETE, POST } from "@/app/api/programs/[programId]/projects/route";
import { PATCH } from "@/app/api/programs/[programId]/route";

const uuid = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = uuid("1", 1);
const WORKSPACE = uuid("2", 1);
const OTHER_WORKSPACE = uuid("2", 2);
const PROGRAM = uuid("3", 1);
const OTHER_PROGRAM = uuid("3", 2);
const PLAN = uuid("4", 1);
const REPORT = uuid("5", 1);
const CAMPAIGN = uuid("6", 1);
const FOREIGN_PROJECT = uuid("7", 1);
const PROJECTS = Array.from({ length: 60 }, (_, index) => uuid("8", index + 1));

const OTHER_LINKS = [
  { linkType: "plan", linkedId: PLAN },
  { linkType: "report", linkedId: REPORT },
  { linkType: "engagement_campaign", linkedId: CAMPAIGN },
];

let db: ReturnType<typeof fakeProgramTables>;

function start(role = "member") {
  db = fakeProgramTables(
    {
      programs: [{ id: PROGRAM, workspace_id: WORKSPACE, project_id: null, title: "2027 TIP" }],
      workspace_members: [{ workspace_id: WORKSPACE, user_id: USER, role }],
      projects: [
        ...PROJECTS.map((id, index) => ({ id, workspace_id: WORKSPACE, name: `Project ${index + 1}` })),
        { id: FOREIGN_PROJECT, workspace_id: OTHER_WORKSPACE, name: "Someone else's" },
      ],
      plans: [{ id: PLAN, workspace_id: WORKSPACE, title: "Plan" }],
      reports: [{ id: REPORT, workspace_id: WORKSPACE, title: "Report" }],
      engagement_campaigns: [{ id: CAMPAIGN, workspace_id: WORKSPACE, title: "Campaign" }],
      program_links: [
        ...OTHER_LINKS.map((link, index) => ({
          id: `other-${index}`,
          program_id: PROGRAM,
          link_type: link.linkType,
          linked_id: link.linkedId,
          label: "Kept",
        })),
        { id: "neighbour", program_id: OTHER_PROGRAM, link_type: "project_record", linked_id: PROJECTS[0], label: null },
      ],
    },
    USER
  );
  createClientMock.mockResolvedValue(db.client);
}

const context = { params: Promise.resolve({ programId: PROGRAM }) };
const request = (method: string, body: unknown) =>
  new NextRequest(`http://localhost/api/programs/${PROGRAM}/projects`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const add = (projectIds: string[]) => POST(request("POST", { projectIds }), context);
const remove = (projectIds: string[]) => DELETE(request("DELETE", { projectIds }), context);

const links = (program = PROGRAM) => db.tables.program_links.filter((row) => row.program_id === program);
const projectLinks = () => links().filter((row) => row.link_type === "project_record").map((row) => row.linked_id);
const otherLinks = () => links().filter((row) => row.link_type !== "project_record");

describe("/api/programs/[programId]/projects", () => {
  beforeEach(() => start());

  it("adds 60 projects and leaves the plan, report and campaign links alone", async () => {
    const before = structuredClone(otherLinks());

    const response = await add(PROJECTS);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ added: 60, alreadyPresent: 0 });
    expect(projectLinks().sort()).toEqual([...PROJECTS].sort());
    expect(otherLinks()).toEqual(before);
    expect(links().find((row) => row.linked_id === PROJECTS[4])).toMatchObject({ label: "Project 5", created_by: USER });
  });

  it("adds nothing the second time, and counts a mix exactly", async () => {
    await add(PROJECTS.slice(0, 59));

    expect(await (await add(PROJECTS.slice(0, 59))).json()).toEqual({ added: 0, alreadyPresent: 59 });
    expect(await (await add(PROJECTS)).json()).toEqual({ added: 1, alreadyPresent: 59 });
    // The same id twice in one request is one project.
    expect(await (await add([PROJECTS[0], PROJECTS[0]])).json()).toEqual({ added: 0, alreadyPresent: 1 });
    expect(projectLinks()).toHaveLength(60);
  });

  it("removes only the named project from only this program", async () => {
    await add(PROJECTS);
    const before = structuredClone(otherLinks());

    const response = await remove([PROJECTS[0]]);

    expect(await response.json()).toEqual({ removed: 1 });
    expect(projectLinks().sort()).toEqual(PROJECTS.slice(1).sort());
    expect(otherLinks()).toEqual(before);
    expect(links(OTHER_PROGRAM)).toHaveLength(1);
    expect(await (await remove([PROJECTS[0]])).json()).toEqual({ removed: 0 });
  });

  it("does not remove a plan link whose id is sent as a project", async () => {
    expect(await (await remove([PLAN])).json()).toEqual({ removed: 0 });
    expect(otherLinks()).toHaveLength(3);
  });

  it("refuses the whole request when one project is in another workspace", async () => {
    const response = await add([...PROJECTS.slice(0, 5), FOREIGN_PROJECT]);

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("not in this workspace");
    expect(projectLinks()).toEqual([]);
  });

  it("refuses a viewer and a person outside the workspace", async () => {
    await add(PROJECTS.slice(0, 2));
    db.tables.workspace_members[0].role = "viewer";
    expect((await add([PROJECTS[5]])).status).toBe(403);
    expect((await remove([PROJECTS[0]])).status).toBe(403);

    db.tables.workspace_members.length = 0;
    expect((await add([PROJECTS[5]])).status).toBe(403);
    expect((await remove([PROJECTS[0]])).status).toBe(403);
    expect(projectLinks()).toEqual(PROJECTS.slice(0, 2));
  });

  it("takes 200 projects in one request and names the limit past that", async () => {
    const many = Array.from({ length: 201 }, (_, index) => uuid("9", index + 1));
    db.tables.projects.push(...many.map((id) => ({ id, workspace_id: WORKSPACE, name: id })));

    const refused = await add(many);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toContain("200 projects or fewer");
    expect(projectLinks()).toEqual([]);

    expect(await (await add(many.slice(0, 200))).json()).toEqual({ added: 200, alreadyPresent: 0 });
    expect(await (await remove(many.slice(0, 200))).json()).toEqual({ removed: 200 });
  });

  it("never grows a program past what saving its form accepts", async () => {
    db.tables.program_links.push(
      ...Array.from({ length: 496 }, (_, index) => ({
        id: `full-${index}`,
        program_id: PROGRAM,
        link_type: "project_record",
        linked_id: uuid("9", index + 1),
        label: null,
      }))
    );

    const refused = await add(PROJECTS.slice(0, 2));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("500 linked records");
    expect(links()).toHaveLength(499);
    expect((await add(PROJECTS.slice(0, 1))).status).toBe(200);
  });

  it.each([
    ["projects", "select"],
    ["program_links", "select"],
    ["program_links", "insert"],
  ] as const)("reports a failed %s %s and adds nothing", async (table, kind) => {
    db.fail(table, kind);

    const response = await add(PROJECTS.slice(0, 3));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain("Nothing was added");
    expect(projectLinks()).toEqual([]);
  });

  it("reports a failed removal", async () => {
    await add(PROJECTS.slice(0, 3));
    db.fail("program_links", "delete");

    const response = await remove(PROJECTS.slice(0, 3));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("Failed to remove the projects. 0 of 3 were removed.");
  });

  it("lets the edit form save a program with 60 projects and keeps every one", async () => {
    await add(PROJECTS);

    const response = await PATCH(
      request("PATCH", {
        title: "2027 TIP, amended",
        links: [...OTHER_LINKS, ...PROJECTS.map((linkedId) => ({ linkType: "project_record", linkedId }))],
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(db.tables.programs[0].title).toBe("2027 TIP, amended");
    expect(projectLinks().sort()).toEqual([...PROJECTS].sort());
    expect(otherLinks()).toHaveLength(3);
  });

  const savePlans = (linkIds: string[], replaceLinkTypes: string[] = ["plan"]) =>
    PATCH(
      request("PATCH", {
        title: "2027 TIP, amended",
        links: linkIds.map((linkedId) => ({ linkType: "plan", linkedId })),
        replaceLinkTypes,
      }),
      context
    );

  it("replaces only the named kinds of link", async () => {
    await add(PROJECTS);

    expect((await savePlans([])).status).toBe(200);

    expect(projectLinks().sort()).toEqual([...PROJECTS].sort());
    expect(otherLinks().map((row) => row.link_type).sort()).toEqual(["engagement_campaign", "report"]);
    expect(links(OTHER_PROGRAM)).toHaveLength(1);
  });

  it("puts back only the named kinds when a save fails part way", async () => {
    await add(PROJECTS);
    const before = links().map((row) => `${row.link_type}:${row.linked_id}`).sort();
    db.fail("programs", "update");

    expect((await savePlans([])).status).toBe(500);

    expect(links().map((row) => `${row.link_type}:${row.linked_id}`).sort()).toEqual(before);
  });

  it("refuses links outside the named kinds, and a total past the limit", async () => {
    expect((await savePlans([PLAN], ["report"])).status).toBe(400);

    db.tables.program_links.push(
      ...Array.from({ length: 498 }, (_, index) => ({
        id: `full-${index}`,
        program_id: PROGRAM,
        link_type: "project_record",
        linked_id: uuid("9", index + 1),
        label: null,
      }))
    );
    // 498 projects, a report and a campaign are 500 without any plan.
    const refused = await savePlans([PLAN]);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("500 linked records");
    expect(links()).toHaveLength(501);
    expect(db.tables.programs[0].title).toBe("2027 TIP");
  });
});
