import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelRunManager, type ModelRunStage } from "@/components/models/model-run-manager";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// Map rendering is outside this clock regression. The manager and progress
// component, including their timers, run without mocks.
vi.mock("@/components/models/study-area-picker", () => ({ StudyAreaPicker: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

const startedAt = "2026-10-18T05:30:09.000Z";

function manager(stage: ModelRunStage) {
  return (
    <ModelRunManager
      modelId="model-1"
      modelTitle="Elapsed clock regression"
      defaultQueryText=""
      defaultCorridorText=""
      scenarioEntries={[]}
      modelRuns={[{
        id: "run-1",
        status: stage.status,
        run_title: "Running assignment",
        engine_key: "aequilibrae",
        source_analysis_run_id: null,
        scenario_entry_id: null,
        result_summary_json: null,
        error_message: null,
        started_at: startedAt,
        completed_at: null,
        created_at: startedAt,
        stages: [stage],
        artifacts: [],
      }]}
      schemaPending={false}
    />
  );
}

describe("ModelRunManager elapsed clock across polling refreshes", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("advances while fresh stage objects arrive every five seconds", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-18T05:32:09.000Z"));
    const stage: ModelRunStage = {
      id: "stage-1",
      stage_name: "Network Assignment",
      status: "running",
      sort_order: 1,
      started_at: startedAt,
      completed_at: null,
      log_tail: null,
    };
    const view = render(manager(stage));
    expect(screen.getByTestId("run-progress-detail")).toHaveTextContent("2m in this stage");

    // A server refresh replaces the objects even when no stage fields change.
    // Later refreshes also carry new log text. Neither may starve the clock.
    for (let poll = 1; poll <= 24; poll += 1) {
      act(() => vi.advanceTimersByTime(5_000));
      view.rerender(manager({ ...stage, log_tail: poll > 12 ? `Worker update ${poll}` : null }));
      if (poll === 12) {
        expect(screen.getByTestId("run-progress-detail")).toHaveTextContent("3m in this stage");
      }
    }
    expect(screen.getByTestId("run-progress-detail")).toHaveTextContent("4m in this stage");
    expect(router.refresh).toHaveBeenCalledTimes(24);
  });
});
