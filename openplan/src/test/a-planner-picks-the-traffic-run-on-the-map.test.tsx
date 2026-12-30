import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelRunManager } from "@/components/models/model-run-manager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/models/study-area-picker", () => ({ StudyAreaPicker: () => null }));
// The map itself is covered in remaining-maps-draw-without-a-mapbox-key.test.tsx.
vi.mock("next/dynamic", () => ({
  default: () => function FakeMap(props: { geojsonUrl?: string; runLabel?: string }) {
    return props.geojsonUrl ? <div data-testid="volume-map" data-url={props.geojsonUrl}>{props.runLabel}</div> : null;
  },
}));

type Runs = Parameters<typeof ModelRunManager>[0]["modelRuns"];

function run(id: string, title: string, completedAt: string, overrides: Partial<Runs[number]> = {}): Runs[number] {
  return {
    id,
    status: "succeeded",
    run_title: title,
    engine_key: "aequilibrae",
    source_analysis_run_id: null,
    scenario_entry_id: null,
    result_summary_json: null,
    error_message: null,
    started_at: completedAt,
    completed_at: completedAt,
    created_at: completedAt,
    stages: [],
    artifacts: ["link_volumes", "volumes_geojson"].map((artifact_type) => ({
      id: `${id}-${artifact_type}`, artifact_type, file_size_bytes: 10, content_hash: "a".repeat(64), metadata_json: {},
    })) as unknown as Runs[number]["artifacts"],
    ...overrides,
  };
}

const BUILD = run("build", "Build", "2026-12-20T18:00:00Z");
const BASELINE = run("baseline", "Baseline", "2026-12-01T18:00:00Z");

function show(modelRuns: Runs, runTotal?: number | null, linkedRun?: Runs[number]) {
  return render(
    <ModelRunManager canWrite
      modelId="model-1" modelTitle="Corridor model" defaultQueryText="" defaultCorridorText=""
      scenarioEntries={[]} modelRuns={modelRuns} linkedRun={linkedRun} runTotal={runTotal} schemaPending={false}
    />,
  );
}

afterEach(cleanup);

describe("the traffic run on the volume map", () => {
  it("opens on the newest finished traffic run and draws an older one when chosen", () => {
    show([
      run("active", "Still going", "2026-12-22T18:00:00Z", { status: "failed" }),
      run("other", "Other method", "2026-12-21T18:00:00Z", { engine_key: "deterministic_corridor_v1" }),
      BUILD, BASELINE,
    ]);
    const picker = screen.getByRole("combobox", { name: "Run on the map" });
    expect(within(picker).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Build · Dec 20, 2026, 6:00 PM UTC",
      "Baseline · Dec 1, 2026, 6:00 PM UTC",
    ]);
    expect(screen.getByTestId("volume-map")).toHaveAttribute("data-url", "/api/models/model-1/runs/build/volumes");

    fireEvent.change(picker, { target: { value: "baseline" } });
    expect(screen.getByTestId("volume-map")).toHaveAttribute("data-url", "/api/models/model-1/runs/baseline/volumes");
    expect(screen.getByTestId("volume-map")).toHaveTextContent("Baseline · Dec 1, 2026, 6:00 PM UTC");
    expect(screen.getByRole("link", { name: "Download volumes for Baseline: All links (CSV)" }))
      .toHaveAttribute("href", "/api/models/model-1/runs/baseline/artifacts/baseline-link_volumes/download");
    expect(screen.getByRole("link", { name: "Download volumes for Baseline: Mapped links with traffic, rounded (GeoJSON)" }))
      .toHaveAttribute("href", "/api/models/model-1/runs/baseline/artifacts/baseline-volumes_geojson/download");
  });

  it("offers no picker for one run and no download for a run without files", () => {
    show([run("only", "Only run", "2026-12-01T18:00:00Z", { artifacts: [] })]);
    expect(screen.queryByRole("combobox", { name: "Run on the map" })).toBeNull();
    expect(screen.queryByText("Download volumes")).toBeNull();
    expect(screen.getByTestId("volume-map")).toHaveTextContent(/^Only run/);
  });

  it("shows an older citation without calling it one of the latest runs", () => {
    show([BUILD], 15, BASELINE);
    expect(document.getElementById("model-run-baseline")).toHaveTextContent("Baseline");
    expect(screen.getByText(/plus the linked run/i)).toBeInTheDocument();
    expect(screen.getByTestId("volume-map")).toHaveTextContent(/^Build/);
  });

  it("counts every run, not only the ones loaded", () => {
    show([BUILD, BASELINE], 15);
    expect(screen.getByText("15 stored")).toBeInTheDocument();
    expect(screen.getByText("The latest 2 of 15 runs.")).toBeInTheDocument();
  });

  it("does not call an unread list empty", () => {
    show([], null);
    expect(screen.getByText("Count unavailable")).toBeInTheDocument();
    expect(screen.getByText(/The runs could not be read/)).toBeInTheDocument();
    expect(screen.queryByText(/No runs yet/)).toBeNull();
  });
});
