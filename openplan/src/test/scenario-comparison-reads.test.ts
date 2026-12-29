import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { projectScenarioReadiness } from "@/app/(app)/projects/[projectId]/_components/_scenario-readiness";
import { createFakeSupabase } from "./helpers/fake-my-work-tables";

vi.mock("server-only", () => ({}));

const sets = [{ id: "set", status: "ready", baseline_entry_id: "base" }];
const entries = ["base", "alt"].map((id, index) => ({
  id, label: id, scenario_set_id: "set", entry_type: index ? "alternative" : "baseline",
  attached_model_run_id: id, attached_run_id: null,
}));
const runs = entries.map(({ id }) => ({
  id, model_id: "m", scenario_entry_id: id, workspace_id: "ws", engine_key: "ite_trip_generation",
  run_title: id, status: "succeeded", result_summary_json: {},
}));

describe("project comparison evidence", () => {
  it("reads the same trip evidence as the set and excludes foreign results", async () => {
    const { client, querySelects } = createFakeSupabase({ scenario_entries: entries, model_runs: runs });
    const result = await projectScenarioReadiness(client as unknown as SupabaseClient, "ws", sets);
    expect(result.data).toMatchObject([{ readyAlternatives: 1 }]);
    expect(querySelects).toContain("id, model_id, scenario_entry_id, status, engine_key");
    const other = createFakeSupabase({ scenario_entries: entries, model_runs: [runs[0], { ...runs[1], workspace_id: "other" }] });
    expect((await projectScenarioReadiness(other.client as unknown as SupabaseClient, "ws", sets)).data).toBeNull();
  });
  it.each([false, true])("withholds the count on a missing attachment or unread trip evidence (missing %s)", async (missing) => {
    const { client } = createFakeSupabase({
      scenario_entries: entries, model_runs: missing ? runs.slice(1) : runs,
    }, {}, (result, query) => query.table === "model_runs" && !missing && !result.error &&
      Array.isArray(result.data) && result.data.some(row => "scenario_entry_id" in row)
      ? { data: null, error: { message: "trip evidence unavailable" } } : result);
    const result = await projectScenarioReadiness(client as unknown as SupabaseClient, "ws", sets);
    expect(result.error).toBeTruthy();
    expect(result.data).toBeNull();
  });
});
