import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const failing = new Set<string>();
const ids = Object.fromEntries(
  ["plan", "workspace", "other", "adopted", "node", "mine", "foreign", "project", "foreignProject", "foreignProgram"].map(
    (name, n) => [name, `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`]
  )
);

/** Just the calls the route makes, kept in memory. */
function from(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let write: (() => Row[]) | null = null;
  const run = () => {
    if (failing.has(table)) return { data: null, error: { message: "statement timeout" } };
    return { data: write ? write() : (tables[table] ?? []).filter((row) => filters.every((keep) => keep(row))), error: null };
  };
  const first = async () => {
    const { data, error } = run();
    return { data: data?.[0] ?? null, error };
  };
  const filter = (keep: (row: Row) => boolean) => (filters.push(keep), builder);
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq: (column: string, value: unknown) => filter((row) => row[column] === value),
    neq: (column: string, value: unknown) => filter((row) => row[column] !== value),
    in: (column: string, values: unknown[]) => filter((row) => values.includes(row[column])),
    insert: (value: Row | Row[]) => {
      write = () => {
        const rows = [value].flat().map((row) => ({ id: "created", ...row }));
        (tables[table] ??= []).push(...rows);
        return rows;
      };
      return builder;
    },
    update: () => builder,
    delete: () => {
      write = () => {
        const gone = tables[table].filter((row) => filters.every((keep) => keep(row)));
        tables[table] = tables[table].filter((row) => !gone.includes(row));
        return gone;
      };
      return builder;
    },
    single: first,
    maybeSingle: first,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
  };
  return builder;
}

vi.mock("@/lib/land-use-plans/api", () => ({
  loadLandUsePlanAccess: async () => ({
    ok: true,
    access: {
      supabase: { from },
      userId: "person",
      plan: { id: ids.plan, workspace_id: ids.workspace, current_working_version_id: null },
    },
  }),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { POST as amendPlan } from "@/app/api/land-use-plans/[planId]/versions/route";
import { LINKED_RECORD_NOT_FOUND, linkedRecordRefusal } from "@/lib/http/write-outcome";

describe("a link the database refuses", () => {
  it("answers as a missing record, and says what was already saved", async () => {
    const refused = linkedRecordRefusal({ message: LINKED_RECORD_NOT_FOUND }, "The plan was created without its links. ");
    expect(refused?.status).toBe(404);
    expect(await refused?.json()).toEqual({
      error: "The plan was created without its links. A linked record was not found in this workspace.",
    });
  });

  it("leaves every other failure to the route", () => {
    expect(linkedRecordRefusal(null)).toBeNull();
    expect(linkedRecordRefusal({ message: 'violates foreign key constraint "plans_project_id_fkey"' })).toBeNull();
  });

  it("is recognised by the message the migration raises", () => {
    const migration = readFileSync("supabase/migrations/20261229000100_model_links_same_workspace.sql", "utf8");
    expect(migration).toContain(`'${LINKED_RECORD_NOT_FOUND}'`);
  });
});

describe("amending a plan whose adopted version links to another workspace", () => {
  const amend = () =>
    amendPlan(new NextRequest("http://localhost/api", { method: "POST", body: "{}" }), {
      params: Promise.resolve({ planId: ids.plan }),
    });
  const copied = (table: string) => tables[table].filter((row) => row.version_id === "created");

  beforeEach(() => {
    failing.clear();
    for (const table of Object.keys(tables)) delete tables[table];
    const action = { version_id: ids.adopted, content_node_id: null };
    Object.assign(tables, {
      land_use_plans: [{ id: ids.plan }],
      land_use_plan_versions: [{ id: ids.adopted, plan_id: ids.plan, version_number: 1, state: "adopted" }],
      land_use_plan_content_nodes: [
        { id: ids.node, version_id: ids.adopted, title: "Kept", evidence_document_id: ids.mine },
        { id: ids.other, version_id: ids.adopted, title: "Left out", evidence_document_id: ids.foreign },
        { id: ids.plan, version_id: ids.adopted, title: "None", evidence_document_id: null },
      ],
      land_use_plan_implementation_actions: [
        { ...action, title: "Kept", project_id: ids.project, program_id: null, evidence_document_id: ids.mine },
        {
          ...action,
          title: "Left out",
          project_id: ids.foreignProject,
          program_id: ids.foreignProgram,
          evidence_document_id: ids.foreign,
        },
      ],
      kb_documents: [
        { id: ids.mine, workspace_id: ids.workspace },
        { id: ids.foreign, workspace_id: ids.other },
      ],
      projects: [
        { id: ids.project, workspace_id: ids.workspace },
        { id: ids.foreignProject, workspace_id: ids.other },
      ],
      programs: [{ id: ids.foreignProgram, workspace_id: ids.other }],
    });
  });

  it("copies everything except the links the database would refuse", async () => {
    expect((await amend()).status).toBe(201);
    expect(copied("land_use_plan_content_nodes").map((row) => [row.title, row.evidence_document_id])).toEqual([
      ["Kept", ids.mine],
      ["Left out", null],
      ["None", null],
    ]);
    expect(
      copied("land_use_plan_implementation_actions").map((row) => [
        row.title,
        row.project_id,
        row.program_id,
        row.evidence_document_id,
      ])
    ).toEqual([
      ["Kept", ids.project, null, ids.mine],
      ["Left out", null, null, null],
    ]);
  });

  it("creates nothing when the linked records cannot be checked", async () => {
    failing.add("kb_documents");
    expect((await amend()).status).toBe(500);
    expect(tables.land_use_plan_versions).toHaveLength(1);
    expect(copied("land_use_plan_content_nodes")).toEqual([]);
  });
});
