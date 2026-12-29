import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildStageGateRunOptions, readStageGateRuns } from "@/app/(app)/projects/[projectId]/_components/_stage-gate-runs";
import { countyRunStageLabelFor } from "@/lib/models/county-onramp";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { projectMayCiteRun, readCitableProjectRuns, readCitedRuns } from "@/lib/stage-gates/project-runs";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";

/** Two projects in one workspace. A gate decision on one may not rest on the other's runs. */
const project = { id: "sidewalk", workspace_id: "ws" };
const neighbour = { id: "bridge", workspace_id: "ws" };

const modelRun = (id: string, links: Record<string, unknown>) => ({
  id, workspace_id: "ws", project_id: null, model_id: "model-none", scenario_set_id: null,
  run_title: id, status: "succeeded", created_at: "2026-12-01T00:00:00Z", ...links,
});
const db: Db = {
  scenario_sets: [
    { id: "set-sidewalk", project_id: "sidewalk" },
    { id: "set-bridge", project_id: "bridge" },
  ],
  scenario_entries: [
    { scenario_set_id: "set-sidewalk", attached_run_id: "study-attached", attached_model_run_id: "attached" },
    { scenario_set_id: "set-bridge", attached_run_id: "study-bridge", attached_model_run_id: "bridge-attached" },
  ],
  models: [
    { id: "model-sidewalk", project_id: "sidewalk" },
    { id: "model-shared", project_id: "bridge" },
  ],
  model_links: [{ model_id: "model-shared", link_type: "project_record", linked_id: "sidewalk" }],
  model_runs: [
    modelRun("made-for-it", { project_id: "sidewalk" }),
    modelRun("attached", {}),
    modelRun("in-its-set", { scenario_set_id: "set-sidewalk" }),
    modelRun("of-its-model", { model_id: "model-sidewalk" }),
    modelRun("of-a-shared-model", { model_id: "model-shared" }),
    modelRun("failed", { project_id: "sidewalk", status: "failed" }),
    modelRun("unfinished", { project_id: "sidewalk", status: "running" }),
    modelRun("bridge-attached", {}),
    modelRun("made-for-bridge", { project_id: "bridge" }),
    modelRun("linked-to-nothing", {}),
    modelRun("another-agency", { project_id: "sidewalk", workspace_id: "other" }),
  ],
  runs: [
    { id: "study", workspace_id: "ws", project_id: "sidewalk", title: "study", created_at: "2026-12-01T00:00:00Z" },
    { id: "study-attached", workspace_id: "ws", project_id: null, title: "study-attached", created_at: "2026-12-01T00:00:00Z" },
    { id: "study-bridge", workspace_id: "ws", project_id: "bridge", title: "study-bridge", created_at: "2026-12-01T00:00:00Z" },
  ],
  county_runs: [
    { id: "county-wide", workspace_id: "ws", project_id: null, run_name: "County check", stage: "validated-screening", created_at: "2026-12-01T00:00:00Z" },
    { id: "county-bridge", workspace_id: "ws", project_id: "bridge", run_name: "Bridge county check", stage: "validated-screening", created_at: "2026-12-01T00:00:00Z" },
  ],
};
const client = (failures: Record<string, string> = {}, tables: Db = db) =>
  createFakeSupabase(tables, failures).client as unknown as Pick<SupabaseClient, "from">;

describe("the runs a gate decision may cite", () => {
  it("offers the finished model runs linked to this project and no other", async () => {
    const { data, error } = await readCitableProjectRuns(client(), project, "modelRunId");
    expect(error).toBeNull();
    expect(data?.map((run) => run.title).sort()).toEqual(
      ["attached", "in-its-set", "made-for-it", "of-a-shared-model", "of-its-model"]
    );
  });

  it("offers a project with no runs of its own nothing", async () => {
    const empty = { id: "gap", workspace_id: "ws" };
    expect((await readCitableProjectRuns(client(), empty, "modelRunId")).data).toEqual([]);
    expect((await readCitableProjectRuns(client(), empty, "runId")).data).toEqual([]);
  });

  it("offers only this project's analysis runs", async () => {
    const { data } = await readCitableProjectRuns(client(), project, "runId");
    expect(data?.map((run) => run.id).sort()).toEqual(["study", "study-attached"]);
  });

  it("offers every run, the oldest included", async () => {
    const runs = Array.from({ length: 51 }, (_, index) => ({
      id: `study-${index}`, workspace_id: "ws", project_id: "sidewalk", title: `study-${index}`,
      created_at: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
    }));
    const { data } = await readCitableProjectRuns(client({}, { ...db, runs }), project, "runId");
    expect(data).toHaveLength(51);
    expect(data?.at(0)?.id).toBe("study-50");
    expect(data?.at(-1)?.id).toBe("study-0");
  });

  it("offers the county runs this project may cite, by name", async () => {
    const reads = await readStageGateRuns(client(), project);
    const options = buildStageGateRunOptions(new ReadFailureLog(), reads, "UTC");
    expect(options.countyRunId).toEqual([
      expect.objectContaining({ id: "county-wide", title: "County check", status: countyRunStageLabelFor("validated-screening") }),
    ]);
  });

  it.each([
    ["modelRunId", "attached", true],
    ["modelRunId", "made-for-bridge", false],
    ["modelRunId", "linked-to-nothing", false],
    ["modelRunId", "another-agency", false],
    ["runId", "study", true],
    ["runId", "study-bridge", false],
    ["countyRunId", "county-wide", true],
    ["countyRunId", "county-bridge", false],
  ] as const)("answers %s %s with %s", async (kind, id, allowed) => {
    expect(await projectMayCiteRun(client(), project, kind, id)).toEqual({ allowed, error: null });
  });

  it("follows the project it is asked about", async () => {
    expect((await projectMayCiteRun(client(), neighbour, "modelRunId", "made-for-bridge")).allowed).toBe(true);
    expect((await projectMayCiteRun(client(), neighbour, "modelRunId", "made-for-it")).allowed).toBe(false);
  });

  it.each(["scenario_sets", "models", "model_links", "model_runs"])("never allows a run when %s cannot be read", async (table) => {
    const failing = client({ [table]: "permission denied" });
    expect(await projectMayCiteRun(failing, project, "modelRunId", "attached")).toMatchObject({
      allowed: false, error: { message: "permission denied" },
    });
    expect((await readCitableProjectRuns(failing, project, "modelRunId")).data).toBeNull();
  });
});

describe("the runs recorded decisions cite", () => {
  const cited = [
    { kind: "modelRunId", id: "attached" },
    { kind: "modelRunId", id: "failed" },
    { kind: "modelRunId", id: "another-agency" },
    { kind: "runId", id: "study" },
    null,
    { kind: "countyRunId", id: "county-wide" },
  ] as const;

  it("names and links each one, and leaves out a run from another workspace", async () => {
    expect(await readCitedRuns(client(), "ws", [...cited])).toEqual({
      data: {
        "modelRunId:failed": { title: "failed", href: "/models/model-none?citedRunId=failed#model-run-failed" },
        "modelRunId:attached": { title: "attached", href: "/models/model-none?citedRunId=attached#model-run-attached" },
        "runId:study": { title: "study", href: "/explore?runId=study#analysis-run-result" },
        "countyRunId:county-wide": { title: "County check", href: "/county-runs/county-wide" },
      },
      error: null,
    });
  });

  it("reports a failed read and keeps the names it did get", async () => {
    const { data, error } = await readCitedRuns(client({ model_runs: "permission denied" }), "ws", [...cited]);
    expect(error).toMatchObject({ message: "permission denied" });
    expect(Object.keys(data)).toEqual(["runId:study", "countyRunId:county-wide"]);
  });
});
