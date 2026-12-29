import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DeploymentHealthPanel } from "@/components/dashboard/deployment-health-panel";
import { evaluateDeploymentHealth, type DeploymentHealthFacts } from "@/lib/config/deployment-health";
import { reduceModelingWorkerHealth, type ModelingWorkerHeartbeatRow } from "@/lib/models/worker-health";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const STAGES = {
  aequilibrae: ["AequilibraE Setup", "Network Assignment", "Artifact Extraction"],
  activitysim: ["ActivitySim Bundle & Preflight"],
};

function heartbeat(kind: keyof typeof STAGES, overrides: Partial<ModelingWorkerHeartbeatRow> = {}): ModelingWorkerHeartbeatRow {
  return {
    worker_kind: kind,
    instance_id: kind,
    supported_stages: STAGES[kind],
    runtime_mode: "poll",
    worker_version: "1.0.0",
    current_work: null,
    started_at: null,
    last_successful_heartbeat_at: new Date(NOW - 30_000).toISOString(),
    ...overrides,
  };
}

const HEALTHY: DeploymentHealthFacts = {
  mapbox: { hasValidToken: true, hasInvalidToken: false },
  censusApiKeyPresent: true,
  anthropicApiKeyPresent: true,
  pdfRendering: { browserEngineAvailable: true },
  modelingWorker: {
    declaration: "deployed",
    nonTerminalRunCount: 0,
    stalledRunCount: 0,
    pushDispatch: { configured: false, configurationProblem: null },
  },
};

function show(
  facts: Partial<DeploymentHealthFacts>,
  rows: ModelingWorkerHeartbeatRow[],
  declaration: DeploymentHealthFacts["modelingWorker"]["declaration"] = "deployed",
  { schemaAvailable = true, canSaveWorkspaceKeys = true } = {}
) {
  render(
    <DeploymentHealthPanel
      health={evaluateDeploymentHealth({
        ...HEALTHY,
        modelingWorker: { ...HEALTHY.modelingWorker, declaration },
        ...facts,
      })}
      workerHealth={reduceModelingWorkerHealth({ rows, now: NOW, declaration, schemaAvailable })}
      canSaveWorkspaceKeys={canSaveWorkspaceKeys}
    />
  );
  const panel = screen.getByRole("region", { name: "Server checks" });
  const control = panel.querySelector("details")!;
  const lines = within(panel).queryAllByRole("listitem").map((item) => item.textContent);
  return { panel, control, lines };
}

describe("the server checks on Workspace setup & health", () => {
  it("gives an unconfigured server one line per thing that is off and one closed control for the settings", () => {
    const { panel, control, lines } = show(
      {
        mapbox: { hasValidToken: false, hasInvalidToken: false },
        censusApiKeyPresent: false,
        anthropicApiKeyPresent: false,
      },
      [],
      "undeclared"
    );

    expect(lines).toEqual([
      "Maps: No page can draw its map. Your saved work is not affected.",
      "Census and equity data: Demographics and equity layers stay empty, even where the Census has data. Add your own key",
      "AI assistance: AI drafting, comment summaries, translation and the assistant are off. Add your own key",
      "Fast Screening and Behavioral Demand: New runs may wait and then fail, because the modeling service they need is not confirmed ready.",
    ]);

    // One control, closed, holding every setting name and worker report.
    expect(panel.querySelectorAll("details")).toHaveLength(1);
    expect(control.open).toBe(false);
    for (const name of [
      "NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN",
      "CENSUS_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENPLAN_MODELING_WORKER",
      "No compatible heartbeat was observed",
    ]) {
      expect(control).toHaveTextContent(name);
    }
    control.remove();
    expect(panel.textContent).not.toMatch(/[A-Z]+_[A-Z]+|heartbeat|AequilibraE|deployment/);
  });

  it("sends the owner to add a workspace key only for what one turns on, and only where one can be saved", () => {
    const off = {
      mapbox: { hasValidToken: false, hasInvalidToken: false },
      censusApiKeyPresent: false,
      anthropicApiKeyPresent: false,
    };
    const linked = () =>
      screen.queryAllByRole("link", { name: "Add your own key" }).map((link) => [
        link.closest("li")!.textContent!.split(":")[0],
        link.getAttribute("href"),
      ]);

    show(off, []);
    expect(linked()).toEqual([
      ["Census and equity data", "#workspace-integrations"],
      ["AI assistance", "#workspace-integrations"],
    ]);

    cleanup();
    show(off, [], "deployed", { canSaveWorkspaceKeys: false });
    expect(linked()).toEqual([]);
  });

  it("says nothing is off when every check passes, and keeps the worker reports", () => {
    const { control, lines } = show({}, [heartbeat("aequilibrae"), heartbeat("activitysim")]);
    expect(screen.getByRole("heading", { name: "Server checks found nothing off" })).toBeInTheDocument();
    expect(lines).toEqual([]);
    expect(control).toHaveTextContent("AequilibraE reported within the last two minutes.");
  });

  it("does not warn a planner about an undeclared worker that is reporting", () => {
    const { control, lines } = show({}, [heartbeat("aequilibrae"), heartbeat("activitysim")], "undeclared");
    expect(lines).toEqual([]);
    // The planner has lost nothing, and whoever runs the server is told to look.
    expect(
      screen.getByRole("heading", { name: "Nothing is off for your work, but a server setting needs attention" })
    ).toBeInTheDocument();
    expect(control).toHaveTextContent("Nothing declares whether this deployment runs an AequilibraE worker");
  });

  it("says what the launch button will do, for each run type when they differ", () => {
    const stale = { last_successful_heartbeat_at: new Date(NOW - 3_600_000).toISOString() };
    const { lines } = show({}, [heartbeat("aequilibrae", stale), heartbeat("activitysim", { supported_stages: [] })]);
    expect(lines).toEqual([
      "Fast Screening: New runs ask you to confirm first, because the modeling service is not reporting.",
      "Behavioral Demand: New runs are refused.",
    ]);
  });

  it("says runs are refused where the server declares no worker, and names stopped runs", () => {
    const { lines } = show(
      {
        modelingWorker: { ...HEALTHY.modelingWorker, declaration: "absent", nonTerminalRunCount: 1, stalledRunCount: 1 },
      },
      [],
      "absent"
    );
    expect(lines).toEqual([
      "Model runs: 1 model run has stopped making progress and may never finish.",
      "Fast Screening and Behavioral Demand: New runs are refused.",
    ]);
  });

  it("still says runs are refused when the worker reports cannot be read", () => {
    const { lines } = show({}, [], "absent", { schemaAvailable: false });
    expect(lines).toEqual(["Fast Screening and Behavioral Demand: New runs are refused."]);
  });
});
