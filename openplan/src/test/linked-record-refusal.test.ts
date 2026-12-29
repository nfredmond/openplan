import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const ids = Object.fromEntries(
  ["plan", "workspace", "other", "adopted", "node", "mine", "foreign", "project", "foreignProject", "foreignProgram"].map(
    (name, n) => [name, `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`]
  )
);

/** Where each linked record really belongs, whoever is asking. */
const homes: Record<string, string> = {
  [ids.mine]: ids.workspace, [ids.project]: ids.workspace,
  [ids.foreign]: ids.other, [ids.foreignProject]: ids.other, [ids.foreignProgram]: ids.other,
};
let namesLink = true;

/** Just the calls the route makes, kept in memory. */
function from(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let write: (() => Row[]) | null = null;
  let refusedLink: string | null = null;
  const run = () => {
    const link = refusedLink;
    refusedLink = null;
    if (link !== null) return { data: null, error: { code: "23503", message: LINKED_RECORD_NOT_FOUND, details: link } };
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
      // As the trigger does: the first link that leaves the workspace refuses every row.
      const crossed = [value].flat().flatMap((row) =>
        ["evidence_document_id", "project_id", "program_id"]
          .filter((column) => row[column] && homes[row[column] as string] !== row.workspace_id)
          .map((column) => `${column}=${row[column]}`)
      )[0];
      if (crossed) {
        refusedLink = namesLink ? crossed : "";
        return builder;
      }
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
    // The amend route reads the refused link from the detail.
    expect(migration).toContain("DETAIL = link_column || '=' || (new_row ->> link_column)");
  });
});

describe("amending a plan whose adopted version links to another workspace", () => {
  const amend = () =>
    amendPlan(new NextRequest("http://localhost/api", { method: "POST", body: "{}" }), {
      params: Promise.resolve({ planId: ids.plan }),
    });
  const copied = (table: string) => tables[table].filter((row) => row.version_id === "created");

  beforeEach(() => {
    namesLink = true;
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
      // This person can read none of the linked records, as a member cannot read a contract document.
      kb_documents: [],
      projects: [],
      programs: [],
    });
  });

  it("copies every link the database accepts, readable or not, and counts the ones it refuses", async () => {
    const response = await amend();
    expect(response.status).toBe(201);
    expect((await response.json()).linksLeftOut).toBe(4);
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

  it("creates nothing when a refusal does not say which link", async () => {
    namesLink = false;
    expect((await amend()).status).toBe(500);
    expect(tables.land_use_plan_versions).toHaveLength(1);
    expect(copied("land_use_plan_content_nodes")).toEqual([]);
  });
});
