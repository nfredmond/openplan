import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { LINK_OWNERS } from "@/lib/api/link-changes";
import { LINKED_RECORD_NOT_FOUND } from "@/lib/http/write-outcome";
import { fakeLinkTables } from "./helpers/fake-link-tables";

const createClientMock = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { PATCH as patchModel } from "@/app/api/models/[modelId]/route";
import { PATCH as patchPlan } from "@/app/api/plans/[planId]/route";
import { PATCH as patchProgram } from "@/app/api/programs/[programId]/route";
import { PATCH as patchReport } from "@/app/api/reports/[reportId]/route";

const uuid = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = uuid("1", 1);
const WORKSPACE = uuid("2", 1);
const OTHER_WORKSPACE = uuid("2", 2);
const RECORD = uuid("3", 1);
const PROJECT = uuid("4", 1);
const [MINE, COLLEAGUES, NEW] = [1, 2, 3].map((n) => uuid("5", n));
const FOREIGN = uuid("5", 9);

const report = (linkedId: string) => ({ linkType: "report", linkedId });

/** The plan route and the model route apply link changes the same way, so each case runs on both. */
const ROUTES = [
  {
    kind: "plan" as const,
    patch: (request: NextRequest) => patchPlan(request, { params: Promise.resolve({ planId: RECORD }) }),
  },
  {
    kind: "model" as const,
    patch: (request: NextRequest) => patchModel(request, { params: Promise.resolve({ modelId: RECORD }) }),
  },
];

describe.each(ROUTES)("saving link changes on a $kind", ({ kind, patch }) => {
  const { table, column, max } = LINK_OWNERS[kind];
  const records = `${kind}s`;
  let db: ReturnType<typeof fakeLinkTables>;

  const link = (linkedId: string, id = `link-${linkedId}`) => ({
    id,
    [column]: RECORD,
    link_type: "report",
    linked_id: linkedId,
    label: null,
  });
  const linked = () => db.tables[table].map((row) => row.linked_id).sort();
  const title = () => db.tables[records][0].title;
  const save = (body: unknown) =>
    patch(
      new NextRequest(`http://localhost/api/${records}/${RECORD}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    );

  function start(role = "member") {
    db = fakeLinkTables(
      {
        [records]: [{ id: RECORD, workspace_id: WORKSPACE, project_id: PROJECT, scenario_set_id: null, title: "Before" }],
        workspace_members: [{ workspace_id: WORKSPACE, user_id: USER, role }],
        projects: [{ id: PROJECT, workspace_id: WORKSPACE, name: "Main Street" }],
        reports: [
          ...[MINE, COLLEAGUES, NEW].map((id) => ({ id, workspace_id: WORKSPACE, title: "Report" })),
          { id: FOREIGN, workspace_id: OTHER_WORKSPACE, title: "Someone else's" },
        ],
        [table]: [link(MINE)],
      },
      USER
    );
    createClientMock.mockResolvedValue(db.client);
  }

  beforeEach(() => start());

  it("answers plainly when the database refuses a link", async () => {
    db.fail(table, "insert", { message: LINKED_RECORD_NOT_FOUND, code: "23503" });

    const response = await save({ title: "After", addLinks: [report(NEW)] });
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe(
      "The details were saved. A linked record was not found in this workspace. Nothing was added."
    );
    expect(linked()).toEqual([MINE]);
  });

  it("answers plainly when the database refuses the project in the details", async () => {
    db.fail(records, "update", { message: LINKED_RECORD_NOT_FOUND, code: "23503" });

    const response = await save({ projectId: PROJECT, title: "After", addLinks: [report(NEW)] });
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("A linked record was not found in this workspace.");
    expect(linked()).toEqual([MINE]);
  });

  it("keeps the link a colleague added, and the one a colleague's older page never saw", async () => {
    // A colleague links a report after this planner's page loaded.
    db.tables[table].push(link(COLLEAGUES));

    expect((await save({ title: "After", addLinks: [report(NEW)] })).status).toBe(200);
    expect(linked()).toEqual([MINE, COLLEAGUES, NEW].sort());
    expect(db.tables[table].find((row) => row.linked_id === NEW)).toMatchObject({ label: "Report", created_by: USER });

    // The colleague's page, loaded before NEW existed, takes out only what they unselected.
    expect((await save({ removeLinks: [report(MINE)] })).status).toBe(200);
    expect(linked()).toEqual([COLLEAGUES, NEW].sort());
    expect(title()).toBe("After");
  });

  it("accepts an add that is already stored and a removal that is already gone", async () => {
    expect((await save({ addLinks: [report(MINE), report(MINE)] })).status).toBe(200);
    expect(linked()).toEqual([MINE]);

    expect((await save({ removeLinks: [report(MINE)] })).status).toBe(200);
    expect((await save({ removeLinks: [report(MINE)] })).status).toBe(200);
    expect(linked()).toEqual([]);
  });

  it("refuses a record from another workspace and saves nothing", async () => {
    const response = await save({ title: "After", addLinks: [report(NEW), report(FOREIGN)] });

    expect(response.status).toBe(400);
    expect(linked()).toEqual([MINE]);
    expect(title()).toBe("Before");
  });

  it("removes nothing from another record when given its link", async () => {
    db.tables[table].push({ ...link(COLLEAGUES), [column]: uuid("3", 2) });

    expect((await save({ removeLinks: [report(COLLEAGUES)] })).status).toBe(200);
    expect(linked()).toEqual([MINE, COLLEAGUES].sort());
  });

  it("refuses a viewer", async () => {
    start("viewer");

    expect((await save({ addLinks: [report(NEW)], removeLinks: [report(MINE)] })).status).toBe(403);
    expect(linked()).toEqual([MINE]);
  });

  it("refuses a whole list, which would overwrite a colleague's links", async () => {
    expect((await save({ title: "After", links: [report(NEW)] })).status).toBe(400);
    expect(linked()).toEqual([MINE]);
    expect(title()).toBe("Before");
  });

  it("changes no link when the details cannot be saved", async () => {
    db.fail(records, "update");

    const response = await save({ title: "After", addLinks: [report(NEW)], removeLinks: [report(MINE)] });

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe(`Failed to update ${kind}. Nothing was saved.`);
    expect(linked()).toEqual([MINE]);
  });

  it("holds the limit, says how many are stored, and still lets a full record swap one link", async () => {
    db.tables[table].push(...Array.from({ length: max - 1 }, (_, index) => link(uuid("6", index), `full-${index}`)));

    const refused = await save({ title: "After", addLinks: [report(NEW)] });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(
      `The details were saved. A ${kind} can hold ${max} linked records. This one has ${max}. Nothing was added.`
    );
    expect(linked()).not.toContain(NEW);

    expect((await save({ addLinks: [report(NEW)], removeLinks: [report(MINE)] })).status).toBe(200);
    expect(linked()).toContain(NEW);
    expect(linked()).toHaveLength(max);
  });

  it("reads every stored link, past the first 1,000, before deciding what is new", async () => {
    // More links than one response holds. The one named below sorts last.
    db.tables[table] = [
      ...Array.from({ length: 1200 }, (_, index) => link(uuid("6", index), `a-${String(index).padStart(4, "0")}`)),
      link(COLLEAGUES, "z-last"),
    ];

    // Already stored, so there is nothing to add and nothing to refuse.
    expect((await save({ addLinks: [report(COLLEAGUES)] })).status).toBe(200);
    expect(db.tables[table]).toHaveLength(1201);

    const refused = await save({ addLinks: [report(NEW)] });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("This one has 1201.");
  });
});

const id = <Key extends string>(key: Key) => ({ params: Promise.resolve({ [key]: RECORD } as Record<Key, string>) });
describe.each([
  ["plans", "active", (request: NextRequest) => patchPlan(request, id("planId"))],
  ["programs", "submitted", (request: NextRequest) => patchProgram(request, id("programId"))],
  ["reports", "archived", (request: NextRequest) => patchReport(request, id("reportId"))],
] as const)("saving details of %s over what the person was looking at", (records, status, patch) => {
  let db: ReturnType<typeof fakeLinkTables>;
  const stored = () => db.tables[records][0];
  const save = async (body: unknown) => {
    const response = await patch(
      new NextRequest(`http://localhost/api/${records}/${RECORD}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    );
    return { status: response.status, error: ((await response.json()) as { error?: string }).error };
  };

  beforeEach(() => {
    db = fakeLinkTables(
      {
        [records]: [{ id: RECORD, workspace_id: WORKSPACE, title: "Before", status: "draft", summary: null, updated_at: "2027-01-01T00:00:00Z" }],
        workspace_members: [{ workspace_id: WORKSPACE, user_id: USER, role: "member" }],
        plan_links: [],
        report_sections: [{ id: "section", report_id: RECORD }],
      },
      USER
    );
    createClientMock.mockResolvedValue(db.client);
  });

  /** A colleague's save that lands between this request's check and its write. */
  const colleagueSaves = (values: Record<string, unknown>) =>
    db.before(records, "update", () => {
      db.tables[records][0] = { ...stored(), ...values, updated_at: "2027-01-01T00:05:00Z" };
    });

  it("refuses the same field saved by someone else a moment earlier", async () => {
    colleagueSaves({ title: "Theirs" });
    const response = await save({ title: "Mine", status, replaces: { title: "Before", status: "draft" } });
    expect(response.status).toBe(409);
    expect(response.error).toMatch(/^The title was changed after you opened this form\. Nothing was saved/);
    expect(stored()).toMatchObject({ title: "Theirs", status: "draft" });
  });

  it("still saves when the colleague changed something else", async () => {
    colleagueSaves({ status });
    expect((await save({ title: "Mine", replaces: { title: "Before" } })).status).toBe(200);
    expect(stored()).toMatchObject({ title: "Mine", status });
  });

  it("accepts the same save sent twice", async () => {
    const body = { title: "Mine", summary: "Text", replaces: { title: "Before", summary: "" } };
    expect((await save(body)).status).toBe(200);
    expect((await save(body)).status).toBe(200);
  });

  it("refuses a title a colleague changed before this save was sent", async () => {
    db.tables[records][0] = { ...stored(), title: "Theirs" };
    expect((await save({ title: "Mine", replaces: { title: "Before" } })).status).toBe(409);
    expect(stored().title).toBe("Theirs");
  });

  it("does not say it saved a record deleted meanwhile", async () => {
    db.before(records, "update", () => { db.tables[records] = []; });
    expect((await save({ title: "Mine", replaces: { title: "Before" } })).status).toBe(500);
  });

  it("needs a field to change, not only what it replaces", async () => {
    expect((await save({ replaces: { title: "Before" } })).status).toBe(400);
  });
});

describe("saving a program's dates", () => {
  // The form shows minutes, so it cannot say which second was stored.
  it("compares them to the minute the form showed", async () => {
    const stored = { id: RECORD, workspace_id: WORKSPACE, nomination_due_at: "2027-06-01T17:00:37+00:00", updated_at: "2027-01-01T00:00:00Z" };
    const db = fakeLinkTables({ programs: [stored], workspace_members: [{ workspace_id: WORKSPACE, user_id: USER, role: "member" }] }, USER);
    createClientMock.mockResolvedValue(db.client);
    const save = async (replaced: string) => (await patchProgram(new NextRequest(`http://localhost/api/programs/${RECORD}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nominationDueAt: "2027-07-01T17:00:00.000Z", replaces: { nominationDueAt: replaced } }),
    }), id("programId"))).status;
    expect(await save("2027-06-01T17:01:00.000Z")).toBe(409);
    expect(db.tables.programs[0].nomination_due_at).toBe("2027-06-01T17:00:37+00:00");
    expect(await save("2027-06-01T17:00:00.000Z")).toBe(200);
    expect(db.tables.programs[0].nomination_due_at).toBe("2027-07-01T17:00:00.000Z");
  });
});
