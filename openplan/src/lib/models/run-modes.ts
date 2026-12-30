export const MANAGED_RUN_MODE_KEYS = [
  "deterministic_corridor_v1",
  "aequilibrae",
  "behavioral_demand",
  "sketch_abm",
  "ite_trip_generation",
] as const;

export type ManagedRunModeKey = (typeof MANAGED_RUN_MODE_KEYS)[number];

/**
 * Engines the modeling WORKER executes, and which a failed run can therefore be
 * re-queued to.
 *
 * DELIBERATELY AN ALLOWLIST, AND DELIBERATELY NARROWER THAN THE ROUTE.
 * `/api/models/[modelId]/runs/[modelRunId]/launch` refuses by DENYLIST — it
 * rejects `sketch_abm` and `ite_trip_generation` because re-queueing an
 * in-process engine would let the worker write assignment outputs onto a run
 * whose `engine_key` says otherwise. That asymmetry is intentional rather than
 * an oversight: a route should refuse only what it is certain about, while an
 * OFFER must appear only where it will actually work. An offer that cannot
 * succeed is the defect that shipped with `record_stage_gate_hold` — a control
 * no state could satisfy, whose reachability test passed anyway.
 *
 * `deterministic_corridor_v1` is absent because it is a rules-based in-app
 * scorecard, so nothing is offered for it. The route does not name it in its
 * denylist; whether it should is a separate question about that route's
 * behaviour, not about what to offer a planner.
 *
 * Guarded by `a-model-run-relaunch-is-offered-where-it-works.test.ts`, which
 * fails if this set ever includes an engine the route explicitly rejects.
 */
export const WORKER_EXECUTED_RUN_MODE_KEYS = ["aequilibrae", "behavioral_demand"] as const;

export function isWorkerExecutedRunMode(engineKey: string | null | undefined): boolean {
  return (WORKER_EXECUTED_RUN_MODE_KEYS as readonly string[]).includes(engineKey ?? "");
}

/**
 * Whether launching this method from a scenario entry attaches the finished run
 * to it. The launch route attaches the corridor analysis it runs itself. Every
 * other method saves the run with the model, and the scenario entry's own form
 * attaches it.
 */
export function launchAttachesToScenarioEntry(engineKey: string): boolean {
  return engineKey === "deterministic_corridor_v1";
}

export function scenarioAttachment(entry: { attached_model_run_id?: string | null; attached_run_id: string | null }) {
  if (entry.attached_model_run_id) return { kind: "model", id: entry.attached_model_run_id } as const;
  if (entry.attached_run_id) return { kind: "analysis", id: entry.attached_run_id } as const;
  return null;
}

/**
 * Statuses the launch route REFUSES, and the boundary every human control
 * shares with it.
 *
 * A run that is mid-flight cannot be re-queued underneath itself, and a
 * SUCCEEDED run must not be re-queued at all: that refusal is what stops a run
 * which already produced a screening gate being re-rolled until the numbers
 * land better. Never widen this.
 */
export const RUN_STATUSES_REFUSED_BY_RELAUNCH = ["running", "succeeded"] as const;

/** Whether the launch route will accept a relaunch of a run in this status. */
export function routeAcceptsRelaunchOfStatus(status: string | null | undefined): boolean {
  return !(RUN_STATUSES_REFUSED_BY_RELAUNCH as readonly string[]).includes(status ?? "");
}

/**
 * Statuses the assistant is OFFERED a relaunch for — deliberately narrower than
 * the route accepts.
 *
 * A `queued` run is one a person may reasonably retry by hand (it may be
 * waiting on a worker that will never come), but an agent offering to re-queue
 * something already queued is noise, not help. Narrowing an offer below a
 * route's boundary is always safe; widening it past one never is.
 */
export const RELAUNCHABLE_RUN_STATUSES = ["failed", "cancelled"] as const;

export function isRelaunchableRunStatus(status: string | null | undefined): boolean {
  return (RELAUNCHABLE_RUN_STATUSES as readonly string[]).includes(status ?? "");
}

export type ManagedRunModeDefinition = {
  key: ManagedRunModeKey;
  label: string;
  shortLabel: string;
  launchLabel: string;
  engineLabel: string;
  summaryDetail: string;
  runtimeExpectation: string;
  caveatSummary: string;
  comparisonMessage: string;
  // "launchable" = a full run. "preflight" — shown to planners as a "readiness
  // check" — is launchable, but produces an honest input-validation / model-prep
  // check, never a forecast (the UI badges it distinctly). "prototype" = shown
  // but launch disabled. These token values are API strings; do not rename them.
  availability: "launchable" | "prototype" | "preflight";
};

export const MANAGED_RUN_MODE_DEFINITIONS: ManagedRunModeDefinition[] = [
  {
    key: "deterministic_corridor_v1",
    label: "Corridor analysis",
    shortLabel: "Corridor analysis",
    launchLabel: "Corridor analysis (returns right away)",
    engineLabel: "Corridor analysis",
    summaryDetail: "The original corridor scorecard. Runs inside OpenPlan and returns right away.",
    runtimeExpectation: "Results usually appear in seconds for a corridor-scale study area.",
    caveatSummary: "A rules-based scorecard — not a network assignment and not a travel-behavior model.",
    comparisonMessage: "Comparison uses the deterministic scorecard and its map results.",
    availability: "launchable",
  },
  {
    key: "aequilibrae",
    label: "Fast Screening",
    shortLabel: "Fast Screening",
    launchLabel: "Fast Screening (prototype)",
    engineLabel: "Fast Screening",
    summaryDetail: "Screening-grade traffic assignment and accessibility review, run by AequilibraE outside this app.",
    runtimeExpectation: "Keeps working after you leave the page. Expect results in a few minutes.",
    caveatSummary: "Screening-grade prototype output. Do not treat it as behavioral demand or forecast-ready calibration.",
    comparisonMessage: "Direct KPI comparison is available when both runs report comparable screening KPIs.",
    availability: "launchable",
  },
  {
    key: "behavioral_demand",
    label: "Behavioral Demand",
    shortLabel: "Behavioral Demand",
    launchLabel: "Behavioral Demand (readiness check, not a forecast)",
    engineLabel: "Behavioral Demand",
    // What launching DOES depends on whether this OpenPlan has an ActivitySim
    // runtime configured, and the copy has to carry both cases. It described
    // only the second one until 2026-08-20, by which point a configured
    // instance had been running the activity model end to end and publishing a
    // two-method agreement map for two days — a shipped capability the product
    // was telling planners it did not have. The caveat below is unchanged and
    // must stay: the behaviour is still borrowed from another region's survey.
    summaryDetail: "Backed by ActivitySim. If this OpenPlan has an ActivitySim runtime set up, launching runs the activity model, puts its trips on the same road network the trip-based run used, and maps where the two methods agree and where they disagree. If it does not, the run stops after checking your inputs and tells you so. Neither one is a behavioral forecast.",
    runtimeExpectation:
      "The readiness check finishes in a few minutes and keeps working after you leave the page. A calibrated behavioral run takes materially longer (tens of minutes to hours) and needs a dedicated modeling computer.",
    caveatSummary:
      "Launching this checks inputs and prepares the ActivitySim model — it is NOT a behavioral forecast. Do not read readiness-check or uncalibrated output as calibrated behavioral forecasting, county-transferable validation, or client-ready demand prediction.",
    comparisonMessage:
      "Comparison shows behavioral outputs and KPI summaries when a run produced them. A run that only reached the readiness check or partial data ingestion is labeled that way, never shown as if it were a complete run.",
    availability: "preflight",
  },
  {
    key: "sketch_abm",
    label: "Sketch Activity Model",
    shortLabel: "Sketch Activity Model",
    launchLabel: "Sketch Activity Model (runs in this app)",
    engineLabel: "Sketch Activity Model",
    summaryDetail:
      "Runs inside this app: a sketch activity-based model over a synthetic population and distance-based screening skims.",
    runtimeExpectation:
      "Runs inside this app and usually finishes in seconds for corridor-scale study areas.",
    // The ~56% figure lives HERE, in the engine's own caveat, rather than in any
    // one surface that happens to cite this engine. It is a fact about the
    // engine, so it must travel with the engine everywhere the caveat renders —
    // reports, comparison boards, the runs API, and RTP citations alike. It was
    // previously hardcoded inside the RTP citation warning, which meant the one
    // concrete, decision-relevant number about this model reached exactly one
    // page.
    caveatSummary:
      "Screening-grade sketch output over a synthetic population and distance-based skims. In validation its VMT ran roughly 56% below the CARB reference. Do not treat it as a validated travel model, calibrated behavioral demand, or forecast-ready prediction.",
    comparisonMessage:
      "Comparison is limited to screening-grade sketch KPIs. Treat cross-run deltas as exploratory scenario contrasts, not calibrated run-to-run parity.",
    availability: "launchable",
  },
  {
    key: "ite_trip_generation",
    label: "Trip Generation (ITE-style)",
    shortLabel: "Trip Generation",
    launchLabel: "Trip Generation (screening worksheet, runs in this app)",
    engineLabel: "Trip Generation",
    summaryDetail:
      "Runs inside this app: average-rate trip generation over a scenario entry's land-use program, with a rate-based VMT screen.",
    runtimeExpectation: "Runs inside this app and finishes in under a second.",
    caveatSummary:
      "Screening-level trip-generation worksheet using published public-agency reference rates. NOT a traffic impact study and NOT a CEQA §15064.3 VMT determination; its rate-based VMT never feeds the CEQA screen. Verify rates against the locally adopted or licensed manual before regulatory, funding, or design use.",
    comparisonMessage:
      "Comparison is limited to screening-grade trip-generation KPIs saved as scenario comparison snapshots. Treat deltas as exploratory program contrasts, not modeled forecasts.",
    availability: "launchable",
  },
];

export function getManagedRunModeDefinition(runModeKey: string | null | undefined): ManagedRunModeDefinition {
  return (
    MANAGED_RUN_MODE_DEFINITIONS.find((definition) => definition.key === runModeKey) ?? {
      key: "deterministic_corridor_v1",
      label: runModeKey
        ? runModeKey
            .split(/[_-]+/)
            .filter(Boolean)
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(" ")
        : "Unknown mode",
      shortLabel: "Unknown mode",
      launchLabel: "Unknown mode",
      engineLabel: "Unknown mode",
      summaryDetail: "OpenPlan does not have a description for this run mode yet.",
      runtimeExpectation: "How long it takes is not known.",
      caveatSummary: "Interpret outputs conservatively until the run mode is documented.",
      comparisonMessage: "No comparison guidance is available for this run mode.",
      availability: "prototype",
    }
  );
}

export function getBehavioralDemandDefaultCaveats(): string[] {
  return [
    "Behavioral demand is a prototype: launching it runs a readiness check, not a forecast.",
    "Do not present this as calibrated behavioral forecasting or client-ready demand prediction.",
    "Partial county outputs may exist even where no full ActivitySim run ever succeeded.",
  ];
}
