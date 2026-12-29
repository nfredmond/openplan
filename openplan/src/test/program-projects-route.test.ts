import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeLinkTables } from "./helpers/fake-link-tables";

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

let db: ReturnType<typeof fakeLinkTables>;

function start(role = "member") {
  db = fakeLinkTables(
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
  createClientMock.mockResolvedValue({
    ...db.client,
    rpc: async () => ({ data: null, error: {
      code: "PGRST202",
      message: "Could not find the function public.change_program_links(p_add, p_program_id, p_remove) in the schema cache",
    } }),
  });
}

const context = { params: Promise.resolve({ programId: PROGRAM }) };
const request = (method: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost/api/programs/${PROGRAM}/projects`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const add = (projectIds: string[]) => POST(request("POST", { projectIds }), context);
const remove = (projectIds: string[]) => DELETE(request("DELETE", { projectIds }), context);
const save = (body: unknown) => PATCH(request("PATCH", body), context);
const plan = (linkedId: string) => ({ linkType: "plan", linkedId });
const report = (linkedId: string) => ({ linkType: "report", linkedId });

/** Fill the program with project links until it holds `total` links of every kind. */
function fillTo(total: number) {
  db.tables.program_links.push(
    ...Array.from({ length: total - links().length }, (_, index) => ({
      id: `full-${index}`,
      program_id: PROGRAM,
      link_type: "project_record",
      linked_id: uuid("9", index + 1),
      label: null,
    }))
  );
}

const links = (program = PROGRAM) => db.tables.program_links.filter((row) => row.program_id === program);
const projectLinks = () => links().filter((row) => row.link_type === "project_record").map((row) => row.linked_id);
const otherLinks = () => links().filter((row) => row.link_type !== "project_record");

describe("/api/programs/[programId]/projects", () => {
  beforeEach(() => start());

  it("sends one transaction per save, including a swap, without replaying it against the tables", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { added: 1, removed: 1 }, error: null });
    createClientMock.mockResolvedValue({ ...db.client, rpc });
    const before = structuredClone(links());
    expect((await save({ addLinks: [plan(PLAN)], removeLinks: [report(REPORT)] })).status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("change_program_links", {
      p_program_id: PROGRAM,
      p_add: [{ link_type: "plan", linked_id: PLAN, label: "Plan" }],
      p_remove: [{ link_type: "report", linked_id: REPORT }],
    });
    expect(await (await add(PROJECTS.slice(0, 2))).json()).toEqual({ added: 1, alreadyPresent: 1 });
    expect(await (await remove([PROJECTS[0]])).json()).toEqual({ removed: 1 });
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(links()).toEqual(before);
  });

  it.each([
    ["23514", "Program link limit exceeded", 409],
    ["23503", "Linked record not found in this workspace", 404],
    ["42501", "permission denied", 403],
    ["42883", "function public.helper() does not exist", 500],
    ["PGRST202", "Could not find the function public.other in the schema cache", 500],
  ])("does not retry a failed transaction through the old writer: %s %s", async (code, message, status) => {
    const rpc = async () => ({ data: null, error: { code, message } });
    createClientMock.mockResolvedValue({ ...db.client, rpc });
    expect((await add([PROJECTS[0]])).status).toBe(status);
    expect(projectLinks()).toEqual([]);
  });

  it("saves again once after a deadlock, then says nothing changed", async () => {
    const deadlock = { data: null, error: { code: "40P01", message: "deadlock detected" } };
    const rpc = vi.fn().mockResolvedValueOnce(deadlock).mockResolvedValueOnce({ data: { added: 1, removed: 0 }, error: null });
    createClientMock.mockResolvedValue({ ...db.client, rpc });
    expect(await (await add([PROJECTS[0]])).json()).toEqual({ added: 1, alreadyPresent: 0 });

    rpc.mockReset().mockResolvedValue(deadlock);
    const refused = await add([PROJECTS[0]]);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe("Nothing was changed. Save again.");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(projectLinks()).toEqual([]);
  });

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
    fillTo(499);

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

  it("keeps two people adding at once at the limit", async () => {
    fillTo(499);

    const responses = await Promise.all([add([PROJECTS[0]]), add([PROJECTS[1]])]);

    expect(links().length).toBeLessThanOrEqual(500);
    // Whoever was told yes has a link, and whoever was told no does not.
    for (const [index, response] of responses.entries()) {
      expect(projectLinks().includes(PROJECTS[index])).toBe(response.status === 200);
      if (response.status !== 200) expect((await response.json()).error).toContain("Nothing was added. Try again.");
    }
    expect((await add([PROJECTS[2]])).status).toBe(links().length <= 500 ? 200 : 409);
  });

  it("takes its links back out when the limit cannot be checked again", async () => {
    db.before("program_links", "insert", () => db.fail("program_links", "select"));

    const response = await add(PROJECTS.slice(0, 3));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain("Nothing was added");
    expect(projectLinks()).toEqual([]);
  });

  it("refuses a request marked as coming from the Planner Agent, even from a writer", async () => {
    await add(PROJECTS.slice(0, 2));
    const before = structuredClone(db.tables);
    const marked = { "x-openplan-assistant-execution-source": "planner_agent_quick_link" };

    const responses = [
      await POST(request("POST", { projectIds: [PROJECTS[5]] }, marked), context),
      await DELETE(request("DELETE", { projectIds: [PROJECTS[0]] }, marked), context),
      await PATCH(request("PATCH", { title: "Changed", removeLinks: [plan(PLAN)] }, marked), context),
    ];

    expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
    expect(db.tables).toEqual(before);
  });
});

describe("PATCH /api/programs/[programId]", () => {
  const PLAN_B = uuid("4", 2);
  const REPORT_B = uuid("5", 2);
  const REPORT_C = uuid("5", 3);
  const linkedReports = () => links().filter((row) => row.link_type === "report").map((row) => row.linked_id);

  beforeEach(() => {
    start();
    db.tables.plans.push({ id: PLAN_B, workspace_id: WORKSPACE, title: "Second plan" });
    db.tables.reports.push(
      { id: REPORT_B, workspace_id: WORKSPACE, title: "Report B" },
      { id: REPORT_C, workspace_id: WORKSPACE, title: "Report C" }
    );
  });

  it("changes only the links it names", async () => {
    await add(PROJECTS);

    const response = await save({ title: "2027 TIP, amended", addLinks: [plan(PLAN_B)], removeLinks: [report(REPORT)] });

    expect(response.status).toBe(200);
    expect(db.tables.programs[0].title).toBe("2027 TIP, amended");
    expect(projectLinks().sort()).toEqual([...PROJECTS].sort());
    expect(otherLinks().map((row) => row.linked_id).sort()).toEqual([PLAN, PLAN_B, CAMPAIGN].sort());
    expect(links().find((row) => row.linked_id === PLAN_B)).toMatchObject({ label: "Second plan", created_by: USER });
    expect(links(OTHER_PROGRAM)).toHaveLength(1);
  });

  it("keeps both reports when two people each add one", async () => {
    const responses = await Promise.all([save({ addLinks: [report(REPORT_B)] }), save({ addLinks: [report(REPORT_C)] })]);

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(linkedReports().sort()).toEqual([REPORT, REPORT_B, REPORT_C]);
  });

  it("accepts a link already added and one already taken out", async () => {
    expect((await save({ addLinks: [report(REPORT)], removeLinks: [report(REPORT_C)] })).status).toBe(200);
    expect(linkedReports()).toEqual([REPORT]);
  });

  it("refuses a whole link list, which an older page would send", async () => {
    expect((await save({ title: "Changed", links: [plan(PLAN)] })).status).toBe(400);
    expect(db.tables.programs[0].title).toBe("2027 TIP");
    expect(otherLinks()).toHaveLength(3);
  });

  it("does not report a save when the program is gone, and changes no link", async () => {
    db.before("programs", "update", () => { db.tables.programs.length = 0; });

    const response = await save({ title: "Changed", addLinks: [plan(PLAN_B)], removeLinks: [report(REPORT)] });

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("The program was not saved");
    expect(otherLinks().map((row) => row.linked_id)).toEqual([PLAN, REPORT, CAMPAIGN]);
  });

  it("does not write a program that moved to another workspace", async () => {
    db.before("programs", "update", () => { db.tables.programs[0].workspace_id = OTHER_WORKSPACE; });

    expect((await save({ title: "Changed" })).status).toBe(500);
    expect(db.tables.programs[0].title).toBe("2027 TIP");
  });

  it("changes no link when the details cannot be saved", async () => {
    db.fail("programs", "update");

    const response = await save({ title: "Changed", removeLinks: [plan(PLAN)] });

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("Failed to update program. Nothing was saved.");
    expect(otherLinks()).toHaveLength(3);
  });

  it("says the details were saved when the links were not", async () => {
    db.fail("program_links", "delete");

    const response = await save({ title: "2027 TIP, amended", removeLinks: [plan(PLAN)] });

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe(
      "The details were saved. Some linked records could not be removed. Save again to finish."
    );
    expect(db.tables.programs[0].title).toBe("2027 TIP, amended");
  });

  it("refuses to grow past the limit, and still lets a full program swap a link", async () => {
    fillTo(500);

    const refused = await save({ addLinks: [plan(PLAN_B)] });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("500 linked records");
    expect(links()).toHaveLength(500);

    expect((await save({ addLinks: [plan(PLAN_B)], removeLinks: [plan(PLAN)] })).status).toBe(200);
    expect(links()).toHaveLength(500);
    expect(links().some((row) => row.linked_id === PLAN_B)).toBe(true);
  });

  it("checks one fiscal year against the stored other one", async () => {
    Object.assign(db.tables.programs[0], { fiscal_year_start: 2027, fiscal_year_end: 2030 });

    expect((await save({ fiscalYearEnd: 2026 })).status).toBe(400);
    expect((await save({ fiscalYearStart: 2031 })).status).toBe(400);
    expect((await save({ fiscalYearStart: 2031, fiscalYearEnd: 2032 })).status).toBe(200);
    expect((await save({ fiscalYearStart: null, fiscalYearEnd: 2026 })).status).toBe(200);
  });
});
