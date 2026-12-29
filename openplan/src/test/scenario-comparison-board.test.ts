import { area } from "./fixtures/comparison-area";
import { buildModelRunResultSummary } from "@/lib/models/run-launch";
import { crashes } from "./fixtures/complete-crash-snapshot";
import { describe, expect, it } from "vitest";
import { buildScenarioComparisonBoard, modelRunComparisonMetrics } from "@/lib/scenarios/comparison-board";
import {
  OSM_STOP_INVENTORY_METHOD,
  gtfsServiceLevelMethod,
} from "@/lib/data-sources/transit/method";

/**
 * THE TRANSIT PROVENANCE EVERY REAL RUN CARRIES.
 *
 * `/api/analysis` writes `sourceSnapshots.transit` on every run it stores, and
 * `buildMetricDeltas` refuses to subtract the transit-sensitive metrics of two
 * runs that were not measured the same way. A fixture without it describes a run
 * from before that record existed — which is a real case, and the wrong default
 * for a test about ordinary comparison.
 */
const osmTransit = () => ({ source: "osm-overpass", observed: true, method: OSM_STOP_INVENTORY_METHOD });
const gtfsTransit = () => ({ source: "gtfs-feed", observed: true, method: gtfsServiceLevelMethod(true) });

describe("buildScenarioComparisonBoard", () => {
  it("matches rotated and reversed rings, but never infers an area from the title", () => {
    const entry = (id: string, corridor_geojson: unknown) => ({
      id, entry_type: id, label: id, attached_run_id: id,
      attachedRun: { id, title: "Main", corridor_geojson, metrics: { equityScore: 50 } },
    });
    const [same, missing] = buildScenarioComparisonBoard({
      scenarioSetId: "set", baselineEntry: entry("baseline", area),
      alternativeEntries: [entry("alt", { type: "MultiPolygon", coordinates: [[[[1, 0], [0, 0], [1, 1], [1, 0]]]] }),
        entry("unknown", null)],
    });
    expect(same.comparedMetricCount).toBe(1);
    expect(missing.comparedMetricCount).toBe(0);
    expect(missing.notComparedReason).toMatch(/^Cannot tell/);
  });

  it("builds comparison cards for alternatives with distinct attached runs", () => {
    const cards = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry: {
        id: "baseline-entry",
        entry_type: "baseline",
        label: "Baseline",
        assumptions_json: { horizonYear: 2045, network_source: "County public network" },
        attached_run_id: "run-baseline",
        attachedRun: {
          corridor_geojson: area,
          id: "run-baseline",
          title: "Baseline run",
          metrics: {
            overallScore: 50,
            accessibilityScore: 45,
            safetyScore: 60,
            equityScore: 55,
            sourceSnapshots: { crashes, transit: osmTransit() },
          },
        },
      },
      alternativeEntries: [
        {
          id: "alt-entry",
          entry_type: "alternative",
          label: "Protected bike lane",
          assumptions_json: {
            horizonYear: 2045,
            projectPackage: "Protected bike network",
            internalSolverKey: "do-not-leak",
          },
          attached_run_id: "run-alt",
          attachedRun: {
            corridor_geojson: area,
            id: "run-alt",
            title: "Alt run",
            metrics: {
              overallScore: 61,
              accessibilityScore: 58,
              safetyScore: 64,
              equityScore: 59,
              sourceSnapshots: { crashes, transit: osmTransit() },
            },
          },
        },
        {
          id: "same-run",
          entry_type: "alternative",
          label: "Bad comparison",
          attached_run_id: "run-baseline",
          attachedRun: {
            corridor_geojson: area,
            id: "run-baseline",
            title: "Baseline reused",
            metrics: {
              overallScore: 50,
            },
          },
        },
      ],
    });

    expect(cards).toHaveLength(1);
    expect(cards[0]?.candidateLabel).toBe("Protected bike lane");
    expect(cards[0]?.baselineRunTitle).toBe("Baseline run");
    // Legacy-only entries stay attributed to Analysis Studio runs.
    expect(cards[0]?.evidenceSource).toBe("analysis_run");
    expect(cards[0]?.baselineEvidenceSource).toBe("analysis_run");
    expect(cards[0]?.candidateModelRun).toBeNull();
    expect(cards[0]?.changedMetricCount).toBeGreaterThan(0);
    expect(cards[0]?.movementLabel).toMatch(new RegExp(`^${cards[0]?.changedMetricCount} of ${cards[0]?.comparedMetricCount} `));
    expect(cards[0]?.headlineMetrics[0]?.deltaLabel).toBe("+11");
    // A higher screening score is not "better": no validated bands exist, so a
    // score change carries no success or warning tone.
    for (const metric of cards[0]?.headlineMetrics ?? []) {
      if (["overallScore", "accessibilityScore", "safetyScore", "equityScore"].includes(metric.key)) {
        expect(metric.tone, metric.key).toBe("neutral");
      }
    }
    expect(cards[0]?.analysisHref).toContain("runId=run-alt");
    expect(cards[0]?.analysisHref).toContain("baselineRunId=run-baseline");
  });

  it("adds planner-readable caveat and source context without leaking raw assumption keys", () => {
    const [card] = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry: {
        id: "baseline-entry",
        entry_type: "baseline",
        label: "Existing conditions",
        assumptions_json: {
          horizonYear: 2045,
          network_source: "County public network",
          hidden_raw_key: "raw",
        },
        attached_run_id: "run-baseline",
        attachedRun: {
          corridor_geojson: area,
          id: "run-baseline",
          title: "Existing conditions run",
          metrics: {
            overallScore: 50,
            accessibilityScore: 45,
            safetyScore: 60,
            equityScore: 55,
            sourceSnapshots: { crashes, transit: osmTransit() },
          },
        },
      },
      alternativeEntries: [
        {
          id: "alt-entry",
          entry_type: "alternative",
          label: "Protected bike package",
          assumptions_json: {
            horizonYear: 2045,
            projectPackage: "Protected bike network",
            internalSolverKey: "do-not-leak",
          },
          attached_run_id: "run-alt",
          attachedRun: {
            corridor_geojson: area,
            id: "run-alt",
            title: "Protected bike run",
            metrics: {
              overallScore: 61,
              accessibilityScore: 58,
              safetyScore: 64,
              equityScore: 59,
              sourceSnapshots: { crashes, transit: osmTransit() },
            },
          },
        },
      ],
    });

    expect(card?.sourceContext.pairingLabel).toBe("Protected bike package compared against Existing conditions");
    expect(card?.sourceContext.sourceSummary).toBe("Runs: “Protected bike run” and “Existing conditions run”.");
    expect(card?.sourceContext.baselineAssumptions).toContain("Horizon year: 2045");
    expect(card?.sourceContext.baselineAssumptions).toContain("Network source: County public network");
    expect(card?.sourceContext.alternativeAssumptions).toContain("Project package: Protected bike network");
    expect(card?.sourceContext.caveatSummary).toMatch(/^Planning analysis .*not a validated behavioral forecast/);
    expect(card?.sourceContext.exportReadiness).toContain("ready for a draft comparison packet");
    expect(card?.sourceContext.evidenceLabels).toEqual([
      "Overall Score",
      "Accessibility Score",
      "Safety Score",
      "Equity Score",
    ]);

    const renderedContext = Object.values(card?.sourceContext ?? {}).flat().join(" ");
    expect(renderedContext).not.toContain("internalSolverKey");
    expect(renderedContext).not.toContain("hidden_raw_key");
    expect(renderedContext).not.toContain("overallScore");
  });

  it("returns no cards when baseline evidence is missing", () => {
    const cards = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry: null,
      alternativeEntries: [],
    });

    expect(cards).toEqual([]);
  });

  it("resolves a model-run-backed alternative with evidenceSource model_run and screening framing", () => {
    const [card] = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry: {
        id: "baseline-entry",
        entry_type: "baseline",
        label: "Baseline",
        assumptions_json: { horizonYear: 2045 },
        attached_run_id: "run-baseline",
        attachedRun: {
          corridor_geojson: area,
          id: "run-baseline",
          title: "Baseline run",
          metrics: { overallScore: 50, accessibilityScore: 45, sourceSnapshots: { crashes, transit: osmTransit() } },
        },
      },
      alternativeEntries: [
        {
          id: "alt-entry",
          entry_type: "alternative",
          label: "Screening alternative",
          assumptions_json: {},
          attached_run_id: null,
          attachedRun: null,
          attached_model_run_id: "model-run-1",
          attachedModelRun: {
            corridor_geojson: area,
            id: "model-run-1",
            run_title: "Fast screening run",
            engine_key: "aequilibrae",
            status: "succeeded",
            // A model run stamped by `buildModelRunResultSummary` carries the
            // transit provenance of the analysis run behind it. Without it the
            // board refused every mixed pairing and permitted every model-to-model
            // one — the refusal inverted in both directions at once.
            result_summary_json: {
              overallScore: 63,
              accessibilityScore: 52,
              runId: "abc",
              sourceSnapshots: { crashes, transit: osmTransit() },
            },
          },
        },
      ],
    });

    expect(card?.evidenceSource).toBe("model_run");
    expect(card?.baselineEvidenceSource).toBe("analysis_run");
    expect(card?.candidateRunId).toBe("model-run-1");
    expect(card?.candidateRunTitle).toBe("Fast screening run");
    expect(card?.candidateModelRun).toEqual({ engineKey: "aequilibrae", status: "succeeded" });
    expect(card?.headlineMetrics[0]?.deltaLabel).toBe("+13");
    // The run-mode caveat rides along verbatim — no new claim language.
    expect(card?.sourceContext.caveatSummary).toContain("Screening-grade prototype output");
    expect(card?.sourceContext.caveatSummary).toContain("not a validated behavioral forecast");
  });

  it("prefers the model run over a legacy run, but falls back when its summary has no comparable metrics", () => {
    const baselineEntry = {
      id: "baseline-entry",
      entry_type: "baseline",
      label: "Baseline",
      attached_run_id: "run-baseline",
      attachedRun: {
        corridor_geojson: area,
        id: "run-baseline",
        title: "Baseline run",
        metrics: { overallScore: 50 },
      },
    };

    const [preferredCard] = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry,
      alternativeEntries: [
        {
          id: "alt-both",
          entry_type: "alternative",
          label: "Both attachments resolved",
          attached_run_id: "run-alt",
          attachedRun: { corridor_geojson: area, id: "run-alt", title: "Legacy alt run", metrics: { overallScore: 58 } },
          attached_model_run_id: "model-run-1",
          attachedModelRun: {
            corridor_geojson: area,
            id: "model-run-1",
            run_title: "Model alt run",
            engine_key: "deterministic_corridor_v1",
            status: "succeeded",
            result_summary_json: { overallScore: 61 },
          },
        },
      ],
    });

    expect(preferredCard?.evidenceSource).toBe("model_run");
    expect(preferredCard?.candidateRunTitle).toBe("Model alt run");

    const [fallbackCard] = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry,
      alternativeEntries: [
        {
          id: "alt-fallback",
          entry_type: "alternative",
          label: "Model run without comparable KPIs",
          attached_run_id: "run-alt",
          attachedRun: { corridor_geojson: area, id: "run-alt", title: "Legacy alt run", metrics: { overallScore: 58 } },
          attached_model_run_id: "model-run-2",
          attachedModelRun: {
            corridor_geojson: area,
            id: "model-run-2",
            run_title: "Sketch run",
            engine_key: "sketch_abm",
            status: "succeeded",
            result_summary_json: { total_trips: 1200, zone_count: 12 },
          },
        },
      ],
    });

    expect(fallbackCard?.evidenceSource).toBe("analysis_run");
    expect(fallbackCard?.candidateRunTitle).toBe("Legacy alt run");
  });

  /* ------------------------------------------------------------------------ */
  /* The comparability refusal, and which way round it points                   */
  /* ------------------------------------------------------------------------ */

  /**
   * Build a one-card board from two pieces of evidence, so these assertions run
   * through the REAL `buildScenarioComparisonBoard` rather than through
   * `buildMetricDeltas` directly. The defect lived in the board's own adapter —
   * `modelRunComparisonMetrics` dropped the provenance — so a test that drove the
   * delta builder would have proved nothing about it.
   */
  function boardFor(
    baselineMetrics: Record<string, unknown>,
    candidate: { modelRunSummary?: Record<string, unknown>; runMetrics?: Record<string, unknown> },
    baseline: { asModelRun?: boolean } = {}
  ) {
    const [card] = buildScenarioComparisonBoard({
      scenarioSetId: "11111111-1111-1111-1111-111111111111",
      baselineEntry: {
        id: "baseline-entry",
        entry_type: "baseline",
        label: "Baseline",
        ...(baseline.asModelRun
          ? {
              attached_run_id: null,
              attachedRun: null,
              attached_model_run_id: "model-baseline",
              attachedModelRun: {
                corridor_geojson: area,
                id: "model-baseline",
                run_title: "Baseline model run",
                engine_key: "deterministic_corridor_v1",
                status: "succeeded",
                result_summary_json: baselineMetrics,
              },
            }
          : {
              attached_run_id: "run-baseline",
              attachedRun: { corridor_geojson: area, id: "run-baseline", title: "Baseline run", metrics: baselineMetrics },
            }),
      },
      alternativeEntries: [
        {
          id: "alt-entry",
          entry_type: "alternative",
          label: "Alternative",
          ...(candidate.modelRunSummary
            ? {
                attached_run_id: null,
                attachedRun: null,
                attached_model_run_id: "model-alt",
                attachedModelRun: {
                  corridor_geojson: area,
                  id: "model-alt",
                  run_title: "Alt model run",
                  engine_key: "deterministic_corridor_v1",
                  status: "succeeded",
                  result_summary_json: candidate.modelRunSummary,
                },
              }
            : {
                attached_run_id: "run-alt",
                attachedRun: { corridor_geojson: area, id: "run-alt", title: "Alt run", metrics: candidate.runMetrics! },
              }),
        },
      ],
    });

    return card!;
  }

  it("keeps crash provenance through model summaries and refuses a legacy baseline", () => {
    const metrics = { safetyScore: 57, sourceSnapshots: { crashes } };
    const modelRunSummary = buildModelRunResultSummary({ runId: "candidate", metrics });
    const same = boardFor(metrics, { modelRunSummary });
    expect(same.headlineMetrics[2].delta).toBe(0);
    expect(same.sourceContext.exportReadiness).toContain("no headline scorecard movement is detected");
    const legacy = boardFor({ safetyScore: 53 }, { modelRunSummary });
    expect(legacy.headlineMetrics[2].deltaLabel).toBe("Not comparable");
    // Nothing compared is not the same finding as nothing changed.
    expect(legacy.comparedMetricCount).toBe(0);
    expect(legacy.sourceContext.exportReadiness).toBe(
      "Export readiness: nothing could be compared between these runs, so there is no difference to report.");
    expect(legacy.sourceContext.caveatSummary).toMatch(/no crash source recorded/i);
  });

  it("carries which crashes could be fatal through a model summary", () => {
    const metrics = { totalFatalCrashes: 4, safetyScore: 57, sourceSnapshots: { crashes: { ...crashes, unclassifiedCrashes: 6, unclassifiedPossiblyFatal: 0 } } };
    const card = boardFor(metrics, { modelRunSummary: buildModelRunResultSummary({ runId: "candidate", metrics }) });
    expect(card.sourceContext.caveatSummary).toContain("Both runs: 6 crashes have no severity.");
  });

  it("REFUSES a corridor's census figures against a whole county's, direct or through a model summary", () => {
    const run = (equityScore: number, clipStatus?: string) => ({
      equityScore,
      sourceSnapshots: { crashes, transit: osmTransit(), ...(clipStatus ? { census: { clipStatus } } : {}) },
    });
    const summary = (metrics: Record<string, unknown>) => buildModelRunResultSummary({ runId: "run", metrics });
    const equity = (card: ReturnType<typeof boardFor>) => card.headlineMetrics.find((metric) => metric.key === "equityScore");
    const corridor = run(60, "clipped");
    const county = run(30, "unclipped_county_fallback");

    for (const card of [
      boardFor(county, { runMetrics: corridor }),
      boardFor(county, { modelRunSummary: summary(corridor) }),
      boardFor(summary(county), { modelRunSummary: summary(corridor) }, { asModelRun: true }),
    ]) {
      expect(equity(card)).toMatchObject({ current: 60, baseline: 30, delta: null, deltaLabel: "Not comparable" });
      expect(equity(card)?.incomparableReason).toMatch(/^Different census areas: /);
    }

    // The same area still compares.
    expect(equity(boardFor(summary(run(30, "clipped")), { modelRunSummary: summary(corridor) }, { asModelRun: true }))?.delta).toBe(30);
    // A summary saved before the area was kept says so beside one that kept it, and two such summaries compare as before.
    expect(equity(boardFor(summary(run(30)), { modelRunSummary: summary(corridor) }, { asModelRun: true }))?.incomparableReason)
      .toMatch(/^Census area not recorded: the baseline /);
    expect(equity(boardFor(summary(run(30)), { modelRunSummary: summary(run(60)) }, { asModelRun: true }))?.delta).toBe(30);
  });

  it("says how many tracts each accessibility score leaves out, for either kind of run", () => {
    const run = (tracts: Record<string, number>) => ({ accessibilityScore: 45, sourceSnapshots: { crashes, transit: osmTransit() }, ...tracts });
    const summary = (metrics: Record<string, unknown>) => buildModelRunResultSummary({ runId: "run", metrics });
    const some = run({ accessibilityTractsLeftOut: 2, tractCount: 12 });
    const other = run({ accessibilityTractsLeftOut: 1, tractCount: 12 });
    const every = run({ tractCount: 12 });
    const notes = (card: ReturnType<typeof boardFor>) => card.sourceContext.caveats.filter((caveat) => caveat.includes("left out of"));

    const both = [
      "Alternative: 2 of 12 census tracts have a withheld commute count and are left out of the accessibility score.",
      "Baseline: 1 of 12 census tracts has a withheld commute count and is left out of the accessibility score.",
    ];
    expect(notes(boardFor(other, { runMetrics: some }))).toEqual(both);
    expect(notes(boardFor(summary(other), { modelRunSummary: summary(some) }, { asModelRun: true }))).toEqual(both);
    expect(notes(boardFor(summary(every), { modelRunSummary: summary(some) }, { asModelRun: true }))).toEqual(both.slice(0, 1));
    // A run that leaves none out saves the summary it always did.
    expect(notes(boardFor(every, { modelRunSummary: summary(every) }))).toEqual([]);
    expect(Object.keys(summary(every))).not.toEqual(expect.arrayContaining(["tractCount"]));
  });

  const accessibility = (card: { headlineMetrics: Array<{ key: string }> }) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (card.headlineMetrics as any[]).find((metric) => metric.key === "accessibilityScore");

  it("PERMITS a model run against an analysis run measured the same way", () => {
    // THE POLARITY, HALF ONE. Every mixed pairing used to be refused, because a
    // model run's summary carried no transit provenance at all and so resolved to
    // "not recorded" whatever the analysis run behind it had actually used.
    const card = boardFor(
      { overallScore: 50, accessibilityScore: 45, sourceSnapshots: { crashes, transit: gtfsTransit() } },
      {
        modelRunSummary: {
          overallScore: 61,
          accessibilityScore: 58,
          sourceSnapshots: { crashes, transit: gtfsTransit() },
        },
      }
    );

    expect(card.evidenceSource).toBe("model_run");
    const metric = accessibility(card);
    expect(metric.incomparable).toBe(false);
    expect(metric.incomparableReason).toBeNull();
    expect(metric.deltaLabel).toBe("+13");
  });

  it("REFUSES two model runs whose transit was measured differently", () => {
    // THE POLARITY, HALF TWO — the pairing that actually misleads. Both sides
    // used to be equally silent, so their comparability keys matched and the
    // board printed a delta that describes the measurement.
    const card = boardFor(
      { overallScore: 50, accessibilityScore: 45, sourceSnapshots: { crashes, transit: osmTransit() } },
      {
        modelRunSummary: {
          overallScore: 61,
          accessibilityScore: 58,
          sourceSnapshots: { crashes, transit: gtfsTransit() },
        },
      },
      { asModelRun: true }
    );

    expect(card.evidenceSource).toBe("model_run");
    expect(card.baselineEvidenceSource).toBe("model_run");

    const metric = accessibility(card);
    expect(metric.incomparable).toBe(true);
    expect(metric.deltaLabel).toBe("Not comparable");
    expect(metric.delta).toBeNull();
    // Both values survive: it is the SUBTRACTION that is refused, not the evidence.
    expect(metric.current).toBe(58);
    expect(metric.baseline).toBe(45);
  });

  it("REFUSES a run that never recorded how transit was measured, including against another silent run", () => {
    // Matching keys are evidence of a matching measurement only when both runs
    // stated one. Two `not-recorded` methods produce the same key, which is how a
    // pair of provenance-less runs subtracted cleanly.
    const card = boardFor(
      { overallScore: 50, accessibilityScore: 45 },
      { runMetrics: { overallScore: 61, accessibilityScore: 58 } }
    );

    const metric = accessibility(card);
    expect(metric.incomparable).toBe(true);
    expect(metric.incomparableReason).toMatch(/did not record how transit was measured/i);
  });

  it("carries the REASON onto the card, not just a bare badge", () => {
    // A refusal a planner cannot act on reads as a defect in OpenPlan, and the
    // first thing anyone does with an unexplained refusal is work around it. The
    // board dropped this field entirely: the delta builder produced the sentence
    // and no surface had anywhere to put it.
    const card = boardFor(
      { overallScore: 50, accessibilityScore: 45, sourceSnapshots: { crashes, transit: osmTransit() } },
      {
        runMetrics: {
          overallScore: 61,
          accessibilityScore: 58,
          sourceSnapshots: { crashes, transit: gtfsTransit() },
        },
      }
    );

    const metric = accessibility(card);
    expect(metric.deltaLabel).toBe("Not comparable");
    expect(metric.incomparableReason).toMatch(/change in how transit was measured/i);
    expect(metric.incomparableReason).toMatch(/baseline counted the stops mapped in OpenStreetMap/);

    // And a comparable metric carries no reason, so the sentence cannot become
    // decoration that appears on every tile.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const safety = (card.headlineMetrics as any[]).find((entry) => entry.key === "safetyScore");
    expect(safety.incomparable).toBe(false);
    expect(safety.incomparableReason).toBeNull();
  });

  it("says nothing could be compared, and why, when no figure could be", () => {
    const refused = boardFor(
      { accessibilityScore: 45, sourceSnapshots: { transit: osmTransit() } },
      { runMetrics: { accessibilityScore: 58, sourceSnapshots: { transit: gtfsTransit() } } }
    );
    expect(refused.changedMetricCount).toBe(0);
    expect(refused.notComparedReason).toMatch(/^Measured differently: /);
    expect(refused.sourceContext.exportReady).toBe(false);
    expect(refused.sourceContext.exportReadiness).toMatch(/nothing could be compared/);

    // Overall scores are withheld on both sides, so only the safety score carries the crash reason.
    const otherYears = { ...crashes, yearsQueried: [2019] };
    const twoReasons = boardFor(
      { accessibilityScore: 45, safetyScore: 50, sourceSnapshots: { crashes, transit: osmTransit() } },
      { runMetrics: { accessibilityScore: 58, safetyScore: 50, sourceSnapshots: { crashes: otherYears, transit: gtfsTransit() } } }
    ).notComparedReason;
    expect(twoReasons).toMatch(/^The runs cover different crash years\. Measured differently: /);
    expect(twoReasons?.match(/Measured differently/g)).toHaveLength(1);

    const measuredTheSame = { sourceSnapshots: { crashes, transit: osmTransit() } };
    expect(boardFor({ ...measuredTheSame, overallScore: 50 }, { runMetrics: { ...measuredTheSame, pctZeroVehicle: 4 } }).notComparedReason)
      .toBe("These two runs have no figure in common.");
    // Equal figures were compared.
    expect(boardFor({ ...measuredTheSame, safetyScore: 50 }, { runMetrics: { ...measuredTheSame, safetyScore: 50 } }).notComparedReason).toBeNull();
  });

  describe("modelRunComparisonMetrics", () => {
    it("maps managed scorecard keys onto the board metric shape", () => {
      expect(
        modelRunComparisonMetrics({
          runId: "abc",
          overallScore: 61,
          accessibilityScore: 58,
          safetyScore: null,
          confidence: "medium",
        })
      ).toEqual({ overallScore: 61, accessibilityScore: 58 });
    });

    it("returns null when there is nothing comparable", () => {
      expect(modelRunComparisonMetrics(null)).toBeNull();
      expect(modelRunComparisonMetrics(undefined)).toBeNull();
      expect(modelRunComparisonMetrics({})).toBeNull();
      // Engine-specific KPI namespaces never fake comparison readiness.
      expect(modelRunComparisonMetrics({ total_trips: 1200, daily_vmt_screen: 40000 })).toBeNull();
      expect(modelRunComparisonMetrics({ overallScore: Number.NaN })).toBeNull();
    });
  });
});
