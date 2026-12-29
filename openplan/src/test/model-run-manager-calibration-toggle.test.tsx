import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelRunManager, type ModelRunStage, type ModelRunArtifact } from "@/components/models/model-run-manager";
import { modelingClaimStatusLabel, type ModelingClaimStatus } from "@/lib/models/evidence-backbone";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

// The study-area picker mounts Mapbox; stub it out for this unit test.
vi.mock("@/components/models/study-area-picker", () => ({
  StudyAreaPicker: () => <div data-testid="study-area-picker" />,
}));

const MODEL_ID = "11111111-1111-4111-8111-111111111111";

function renderManager(props: Partial<ComponentProps<typeof ModelRunManager>> = {}) {
  return render(
    <ModelRunManager canWrite
      modelId={MODEL_ID}
      modelTitle="Davis screening"
      defaultQueryText="Screening run"
      defaultCorridorText='{"type":"Polygon","coordinates":[[[-121.8,38.5],[-121.7,38.5],[-121.7,38.6],[-121.8,38.5]]]}'
      scenarioEntries={[]}
      modelRuns={[]}
      schemaPending={false}
      {...props}
    />
  );
}

function selectRunMode(value: string) {
  fireEvent.change(screen.getByLabelText(/Run mode/i), { target: { value } });
}

// Matches the checkbox by what it OFFERS rather than by a phrase, so a
// rewording does not read as a missing control.
const CALIBRATION_LABEL = /Tune the assignment to local traffic counts/i;

describe("ModelRunManager per-run calibration toggle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the question and study area only for methods that use them", () => {
    renderManager();
    selectRunMode("ite_trip_generation");
    expect(screen.queryByTestId("study-area-picker")).toBeNull();
    expect(document.getElementById("managed-run-query")).toBeNull();
    selectRunMode("aequilibrae");
    expect(screen.getByTestId("study-area-picker")).toBeInTheDocument();
    expect(document.getElementById("managed-run-query")).toHaveValue("Screening run");
  });

  it("offers to attach the result only for the method that attaches it", () => {
    renderManager();
    const attach = () => screen.queryByRole("checkbox", { name: /Attach completed run/i });
    expect(attach()).toBeInTheDocument();
    for (const method of ["ite_trip_generation", "sketch_abm", "aequilibrae", "behavioral_demand"]) {
      selectRunMode(method);
      expect(attach(), method).toBeNull();
    }
  });

  it("distinguishes launch provenance from the evidence still attached after refresh", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    const attachment = { kind: "model" as const, id: "old" };
    renderManager({
      scenarioEntries: [{ id: "first", label: "First", entryType: "alternative", status: "ready", assumptionCount: 0, attachment }],
      modelRuns: [{
        id: "run", status: "succeeded", run_title: "Saved analysis", engine_key: "deterministic_corridor_v1",
        scenario_entry_id: "first", source_analysis_run_id: "new", result_summary_json: null, error_message: null,
        started_at: null, completed_at: null, created_at: null, stages: [], artifacts: [],
      }],
    });
    expect(screen.queryByText("Attached: First")).toBeNull();
    expect(screen.getByText("Launched from First")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Replace attached evidence" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ scenarioEntryId: "first", replaceAttachment: attachment });
  });

  it("shows all confirmed attachments separately from the launch and ignores a missing launch option", () => {
    renderManager({
      scenarioEntries: ["B", "C"].map(label => ({
        id: label, label, entryType: "alternative", status: "ready", assumptionCount: 0,
        attachment: { kind: "analysis" as const, id: "analysis" },
      })),
      modelRuns: [{
        id: "run", status: "succeeded", run_title: "Saved analysis", engine_key: "deterministic_corridor_v1",
        scenario_entry_id: "A", source_analysis_run_id: "analysis", result_summary_json: null, error_message: null,
        started_at: null, completed_at: null, created_at: null, stages: [], artifacts: [],
      }],
    });
    expect(screen.getByText("Attached: B")).toBeInTheDocument();
    expect(screen.getByText("Attached: C")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Attach to scenario" })).toBeDisabled();
  });

  it("does not replace existing evidence by default or reuse permission for another entry", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => Response.json({ notice: "Could not confirm the attachment." }));
    vi.stubGlobal("fetch", fetchMock);
    const entry = { entryType: "alternative", status: "draft", assumptionCount: 0, attachment: { kind: "model" as const, id: "old" } };
    renderManager({ initialScenarioEntryId: "first", scenarioEntries: [
      { ...entry, id: "first", label: "First" }, { ...entry, id: "second", label: "Second" },
    ] });
    const replace = () => screen.getByRole("checkbox", { name: /Replace attached evidence/ });
    expect(replace()).not.toBeChecked();
    fireEvent.click(replace());
    fireEvent.click(screen.getByRole("button", { name: /Launch run/i }));
    expect(await screen.findByText("Could not confirm the attachment.")).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ attachToScenarioEntry: true, replaceAttachment: entry.attachment });
    fireEvent.change(screen.getByRole("combobox", { name: /Scenario entry/ }), { target: { value: "second" } });
    expect(replace()).not.toBeChecked();
  });

  it("stops a Trip Generation launch beside the scenario entry until one with land uses is chosen", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => ({ ok: true, json: async () => ({ modelRunId: "r" }) }));
    vi.stubGlobal("fetch", fetchMock);
    const entry = { entryType: "alternative", status: "draft", assumptionCount: 0 };
    renderManager({
      scenarioEntries: [
        { ...entry, id: "bare", label: "No land uses", hasTripGeneration: false },
        { ...entry, id: "shops", label: "Shops", hasTripGeneration: true },
      ],
    });
    selectRunMode("ite_trip_generation");
    const field = screen.getByRole("combobox", { name: "Scenario entry (required)" });
    const launch = () => fireEvent.click(screen.getByRole("button", { name: /Launch run/i }));

    launch();
    expect(field).toHaveFocus();
    expect(field).toHaveAccessibleDescription(/Choose the scenario entry/);
    fireEvent.change(field, { target: { value: "bare" } });
    launch();
    expect(field).toHaveAccessibleDescription(/no trip generation land uses/);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "shops" } });
    launch();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ scenarioEntryId: "shops", attachToScenarioEntry: false });
  });

  it("says where Trip Generation gets its entries when there are none", () => {
    const { unmount } = renderManager({ initialEngineKey: "ite_trip_generation" });
    expect(screen.getByRole("link", { name: /Choose a scenario set/ })).toHaveAttribute("href", `/models/${MODEL_ID}?tab=edit`);
    unmount();
    renderManager({ initialEngineKey: "ite_trip_generation", scenarioSetId: "set-1" });
    expect(screen.getByRole("link", { name: /Open the scenario set/ })).toHaveAttribute("href", "/scenarios/set-1");
  });

  it("hides the calibration checkbox for engines that cannot calibrate", () => {
    renderManager();
    // Default engine is the deterministic corridor engine — no calibration.
    expect(screen.queryByRole("checkbox", { name: CALIBRATION_LABEL })).toBeNull();
  });

  it("shows an honest calibration checkbox for aequilibrae and behavioral_demand", () => {
    renderManager();

    selectRunMode("aequilibrae");
    const box = screen.getByRole("checkbox", { name: CALIBRATION_LABEL });
    expect(box).toBeInTheDocument();
    // The tuning holdout chooses parameters; it cannot also establish their
    // accuracy. The launch form says that before the planner starts the run.
    expect(screen.getByText(/candidate-selection evidence, not an independent accuracy test/i)).toBeInTheDocument();
    expect(screen.getByText(/requires a separate untouched validation result/i)).toBeInTheDocument();
    expect(screen.getByText(/CEQA VMT input is unchanged/i)).toBeInTheDocument();

    selectRunMode("behavioral_demand");
    expect(screen.getByRole("checkbox", { name: CALIBRATION_LABEL })).toBeInTheDocument();
  });

  it("opens a guided method record on its own engine and saved baseline", () => {
    render(
      <ModelRunManager canWrite
        modelId={MODEL_ID}
        modelTitle="Davis build comparison"
        defaultQueryText="Compare baseline and build"
        defaultCorridorText='{"type":"Polygon","coordinates":[[[-121.8,38.5],[-121.7,38.5],[-121.7,38.6],[-121.8,38.5]]]}'
        scenarioEntries={[
          { id: "baseline-1", label: "No-build baseline", entryType: "baseline", status: "draft", assumptionCount: 0 },
          { id: "build-1", label: "Build scenario", entryType: "alternative", status: "draft", assumptionCount: 0 },
        ]}
        modelRuns={[]}
        schemaPending={false}
        initialEngineKey="behavioral_demand"
        initialScenarioEntryId="baseline-1"
      />,
    );

    expect(screen.getByLabelText(/Run mode/i)).toHaveValue("behavioral_demand");
    expect(screen.getByRole("combobox", { name: /^Scenario entry \(optional\)$/i })).toHaveValue("baseline-1");
  });

  it("sends calibrate:true in the launch payload when checked", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ modelRunId: "r", status: "queued" }) }));
    vi.stubGlobal("fetch", fetchMock);

    renderManager();
    selectRunMode("aequilibrae");
    fireEvent.click(screen.getByRole("checkbox", { name: CALIBRATION_LABEL }));
    fireEvent.click(screen.getByRole("button", { name: /Launch run/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    const body = JSON.parse(init.body) as { engineKey: string; calibrate?: boolean };
    expect(body.engineKey).toBe("aequilibrae");
    expect(body.calibrate).toBe(true);
  });

  it("sends calibrate:false when left unchecked (per-run opt-out beats the worker env)", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ modelRunId: "r", status: "queued" }) }));
    vi.stubGlobal("fetch", fetchMock);

    renderManager();
    selectRunMode("aequilibrae");
    fireEvent.click(screen.getByRole("button", { name: /Launch run/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    const body = JSON.parse(init.body) as { calibrate?: boolean };
    expect(body.calibrate).toBe(false);
  });

  // Integration guard for the honesty fix (commit 3c51b609): the run's REAL claim
  // tier must survive the page → manager → panel prop threading, not just render
  // when injected straight into the panel.
  it("threads a run's real claim tier through to the evidence panel badge", async () => {
    // The evidence panel fetches its packet on "Inspect evidence".
    const packet = {
      engine: "behavioral_demand",
      provenance: { engine_version: "aeq-1.6.2" },
      inputs: { zone_count: 42 },
      assumptions: {},
      caveats: [],
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => packet })));

    const run = {
      id: "33333333-3333-4333-8333-333333333333",
      status: "succeeded",
      run_title: "Davis calibrated run",
      // behavioral_demand (not aequilibrae) so no sibling CEQA/map panels mount.
      engine_key: "behavioral_demand",
      source_analysis_run_id: null,
      scenario_entry_id: null,
      result_summary_json: null,
      error_message: null,
      started_at: null,
      completed_at: null,
      created_at: null,
      stages: [] as ModelRunStage[],
      artifacts: [] as ModelRunArtifact[],
      // The recorded decision, tier AND reason. The reason travels with the
      // tier so the panel can say WHY a run carries it — three unrelated
      // findings otherwise share one badge.
      claimDecision: {
        status: "calibrated_to_counts" as ModelingClaimStatus,
        reason: "Model calibrated to observed counts (6 fit / 3 holdout stations).",
      },
    };

    render(
      <ModelRunManager canWrite
        modelId={MODEL_ID}
        modelTitle="Davis screening"
        defaultQueryText="Screening run"
        defaultCorridorText=""
        scenarioEntries={[]}
        modelRuns={[run]}
        schemaPending={false}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /inspect evidence/i }));
    const block = await screen.findByTestId("evidence-run-honesty");
    expect(block).toHaveTextContent(modelingClaimStatusLabel("calibrated_to_counts"));
    expect(block).not.toHaveTextContent("Uncalibrated by default");
    // ...and the recorded justification threads through with it.
    expect(screen.getByTestId("evidence-claim-status-reason")).toHaveTextContent(
      "6 fit / 3 holdout stations"
    );
  });
});
