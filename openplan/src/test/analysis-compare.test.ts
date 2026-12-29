import { crashes } from "./fixtures/complete-crash-snapshot";
import { describe, expect, it } from "vitest";
import { buildMetricDeltas, compareCrashCoverage, deltaTone, formatDelta } from "@/lib/analysis/compare";
import {
  OSM_STOP_INVENTORY_METHOD,
  gtfsServiceLevelMethod,
} from "@/lib/data-sources/transit/method";

/**
 * The transit provenance `/api/analysis` writes on every run it stores.
 *
 * A fixture without it describes a run from before that record existed, and the
 * transit-sensitive metrics of such a run are deliberately not subtractable —
 * see the last test in this file. An ordinary comparison test should describe an
 * ordinary run.
 */
const transitProvenance = { crashes, transit: { source: "osm-overpass", observed: true, method: OSM_STOP_INVENTORY_METHOD } };

describe("analysis comparison utilities", () => {
  it("compares only matching, complete crash extracts and preserves independent measures", () => {
    const run = (snapshot: unknown) => ({
      sourceSnapshots: { ...transitProvenance, crashes: snapshot },
      overallScore: 64, safetyScore: 70, totalFatalCrashes: 0, equityScore: 54, totalTransitStops: 7,
    });
    for (const other of [undefined, {}, { ...crashes, source: "another" }, { ...crashes, yearsQueried: [2022] },
      { ...crashes, severityCompleteness: "fatal_only" }, { ...crashes, truncated: true },
      { ...crashes, truncated: undefined }, { ...crashes, severityCompleteness: null },
      { ...crashes, publishedThrough: "2022-09-30" }, { ...crashes, yearsQueried: [2020, 2022] }]) {
      const rows = buildMetricDeltas(run(crashes), { ...run(other), totalFatalCrashes: 1 });
      for (const key of ["overallScore", "safetyScore", "totalFatalCrashes"]) {
        expect(rows.find(row => row.key === key)).toMatchObject({
          delta: null, deltaPct: null, incomparable: true, incomparableReason: expect.stringMatching(/crash/i),
        });
      }
      expect(rows.filter(row => !row.incomparable)).toHaveLength(5);
      expect(rows.find(row => row.key === "equityScore")?.delta).toBe(0);
    }
    const same = buildMetricDeltas(run(crashes), run({ ...crashes, yearsQueried: [2022, 2021], label: "Revised label" }));
    expect(same.find(row => row.key === "totalFatalCrashes")?.delta).toBe(0);
  });

  it("says exactly why two crash reads cannot be compared", () => {
    const reason = (current: object, baseline: object) => compareCrashCoverage(
      { sourceSnapshots: { crashes: { ...crashes, ...current } } }, { sourceSnapshots: { crashes: { ...crashes, ...baseline } } });
    // A crash whose death count is blank may have been fatal, so four fatal
    // crashes on each side is not evidence that nothing changed.
    const noSource = { source: "unavailable", label: "Unavailable" };
    expect(reason(noSource, noSource).reason).toContain("no crash source recorded");
    expect(reason(noSource, {}).current).not.toMatch(/Unavailable|complete read/);
    const open = { unclassifiedCrashes: 6, unclassifiedPossiblyFatal: 6 };
    expect(reason(open, { source: "fars", yearsQueried: [2022], severityCompleteness: "fatal_only" }).fatalReason)
      .toBe("The runs use different crash sources. The runs cover different crash years. The crash sources cover different severities. This run: 6 crashes have no severity and could be fatal.");
    expect(reason(open, open)).toEqual({
      reason: "Both runs: 6 crashes have no severity and could be fatal.",
      fatalReason: "Both runs: 6 crashes have no severity and could be fatal.",
      current: "State records · 2021, 2022 · all severities · 6 crashes have no severity and could be fatal",
      baseline: "State records · 2021, 2022 · all severities · 6 crashes have no severity and could be fatal",
    });
    expect(reason({ unclassifiedCrashes: 6, unclassifiedPossiblyFatal: 2 }, {}).fatalReason)
      .toBe("This run: 6 crashes have no severity, 2 could be fatal.");
    // A run from before the split was recorded makes no claim about deaths, and still compares nothing.
    const older = reason({ unclassifiedCrashes: 6 }, { unclassifiedCrashes: 6 });
    expect(older.reason).toBe("Both runs: 6 crashes have no severity.");
    expect(older.fatalReason).toBe(older.reason);
    expect(reason({ unclassifiedCrashes: 1, unclassifiedPossiblyFatal: 1 }, { publishedThrough: "2022-09-30" }).reason)
      .toBe("This run: 1 crash has no severity and could be fatal. Baseline: crash records stop at 2022-09-30.");
    expect(reason({}, { truncated: true }).reason).toBe("Baseline: not every crash record was read.");
    expect(reason({}, { yearsQueried: [2020, 2022] }).reason).toBe("The runs cover different crash years. Baseline: crash year 2021 is missing.");
    expect(reason({ ...open, truncated: true, publishedThrough: "2022-09-30" }, {}).reason)
      .toBe("This run: not every crash record was read. This run: crash records stop at 2022-09-30. This run: 6 crashes have no severity and could be fatal.");
    expect(reason({ unclassifiedCrashes: 0 }, {}).reason).toBeNull();
  });

  it("compares fatal crashes when no crash without a severity can hide one", () => {
    const run = (fatal: number, snapshot: object = {}) => ({
      totalFatalCrashes: fatal, safetyScore: 70, overallScore: 64,
      sourceSnapshots: { ...transitProvenance, crashes: { ...crashes, unclassifiedCrashes: 6, unclassifiedPossiblyFatal: 0, ...snapshot } },
    });
    const row = (rows: ReturnType<typeof buildMetricDeltas>, key: string) => rows.find((entry) => entry.key === key);
    const rows = buildMetricDeltas(run(5), run(4));
    expect(row(rows, "totalFatalCrashes")).toMatchObject({ delta: 1, incomparable: false });
    for (const key of ["safetyScore", "overallScore"]) {
      expect(row(rows, key)).toMatchObject({
        delta: null, incomparableReason: "Both runs: 6 crashes have no severity.",
      });
    }
    // Any other gap still refuses the fatal count.
    for (const gap of [{ publishedThrough: "2022-09-30" }, { yearsQueried: [2020, 2022] }, { truncated: true }, { source: "another" }]) {
      expect(row(buildMetricDeltas(run(5), run(4, gap)), "totalFatalCrashes")?.delta, JSON.stringify(gap)).toBeNull();
    }
  });

  it("never reads a legacy run's stored zero as a crash count, and names an estimate", () => {
    const row = (baseline: Record<string, unknown>) => buildMetricDeltas(
      { sourceSnapshots: transitProvenance, totalFatalCrashes: 0 }, baseline).find(({ key }) => key === "totalFatalCrashes");
    expect(row({ totalFatalCrashes: 0 })).toMatchObject({
      currentLabel: "0", baseline: null, baselineLabel: "Not recorded", delta: null, incomparable: true,
    });
    expect(row({ totalFatalCrashes: 3 })).toMatchObject({ baseline: 3, baselineLabel: "3", delta: null, incomparable: true });
    expect(row({ totalFatalCrashes: 3, sourceSnapshots: { crashes: { source: "fars-estimate" } } })?.incomparableReason)
      .toBe("The runs use different crash sources. The baseline estimated its crash figures from area. Baseline: crash severities covered not recorded.");
  });

  it("computes numeric deltas for known metrics", () => {
    const deltas = buildMetricDeltas(
      { overallScore: 72, accessibilityScore: 80, safetyScore: 60, sourceSnapshots: transitProvenance },
      { overallScore: 64, accessibilityScore: 75, safetyScore: 65, sourceSnapshots: transitProvenance }
    );

    const overall = deltas.find((d) => d.key === "overallScore");
    const safety = deltas.find((d) => d.key === "safetyScore");

    expect(overall?.delta).toBe(8);
    expect(overall?.deltaPct).toBe(12.5);
    expect(safety?.delta).toBe(-5);
  });

  /**
   * A RUN THAT NEVER STATED ITS MEASUREMENT IS NOT COMPARABLE, EVEN TO ANOTHER
   * SILENT RUN.
   *
   * Two `not-recorded` methods produce the same comparability key, so a plain
   * key comparison permitted the subtraction — which is how two model runs
   * measured two different ways subtracted cleanly on the scenario board, both
   * being equally silent. Matching keys are evidence of a matching measurement
   * only when both runs stated one.
   *
   * Note what is NOT refused: `safetyScore` and the census metrics, which no
   * transit source moves. Flagging those would train a reader to skip the badge.
   */
  it("refuses the transit-sensitive metrics of a run that recorded no transit method", () => {
    const deltas = buildMetricDeltas(
      { overallScore: 72, accessibilityScore: 80, safetyScore: 60, sourceSnapshots: { crashes } },
      { overallScore: 64, accessibilityScore: 75, safetyScore: 65, sourceSnapshots: { crashes } }
    );

    const overall = deltas.find((d) => d.key === "overallScore")!;
    expect(overall.incomparable).toBe(true);
    expect(overall.delta).toBeNull();
    expect(overall.incomparableReason).toMatch(/did not record how transit was measured/i);
    // Both values survive, so a reader still sees the evidence side by side.
    expect(overall.current).toBe(72);
    expect(overall.baseline).toBe(64);

    const safety = deltas.find((d) => d.key === "safetyScore")!;
    expect(safety.incomparable).toBe(false);
    expect(safety.delta).toBe(-5);
  });

  /**
   * COMPARABILITY IS A PROPERTY OF THE PAIR, AND EVERY FIXTURE ABOVE IS
   * SYMMETRIC — WHICH IS WHY NOTHING HERE COULD SEE IT.
   *
   * Either both runs carry `transitProvenance` or neither does, so
   * `baselineMetrics` was never distinguishable from `currentMetrics`. Mutation
   * proved the consequence: `resolveTransitMethod(baselineMetrics)` changed to
   * `resolveTransitMethod(currentMetrics)` — comparing the run's method against
   * ITSELF, so the "measured differently" refusal can never fire — left all four
   * tests green, and a probe against the mutated module rendered
   * `Transit Stops −412` and `Overall Score +8` with `incomparable: false`.
   * That is verbatim the defect `compare.ts` and `transit/method.ts` exist to
   * prevent: it reads as SERVICE SHRANK and means THE MEASUREMENT CHANGED.
   *
   * The three transit-sensitive keys are asserted individually on purpose. Two
   * further mutations, dropping `accessibilityScore` and dropping
   * `totalTransitStops` from `TRANSIT_SENSITIVE_METRIC_KEYS`, also survived —
   * only `overallScore` was ever exercised.
   */
  it("refuses to subtract the transit-sensitive metrics of a GTFS run from an OSM run", () => {
    const gtfs = { transit: { source: "gtfs-feed", observed: true, method: gtfsServiceLevelMethod(true) } };
    const osm = { transit: { source: "osm-overpass", observed: true, method: OSM_STOP_INVENTORY_METHOD } };

    const deltas = buildMetricDeltas(
      {
        overallScore: 72,
        accessibilityScore: 80,
        totalTransitStops: 1084,
        safetyScore: 60,
        sourceSnapshots: { crashes, ...gtfs },
      },
      {
        overallScore: 64,
        accessibilityScore: 75,
        totalTransitStops: 1496,
        safetyScore: 65,
        sourceSnapshots: { crashes, ...osm },
      }
    );

    for (const key of ["totalTransitStops", "accessibilityScore", "overallScore"]) {
      const metric = deltas.find((d) => d.key === key)!;
      expect(metric.incomparable, `${key} must not be subtractable across methods`).toBe(true);
      expect(metric.delta, `${key} must render no delta`).toBeNull();
      expect(metric.deltaPct).toBeNull();
      expect(metric.incomparableReason).toMatch(/measured differently/i);
    }

    // Both figures still show, side by side — the refusal withholds the
    // subtraction, not the evidence.
    expect(deltas.find((d) => d.key === "totalTransitStops")!.current).toBe(1084);
    expect(deltas.find((d) => d.key === "totalTransitStops")!.baseline).toBe(1496);

    // And nothing a transit source cannot move is flagged. Marking these would
    // train a reader to skip the badge, which is how a caveat stops working.
    const safety = deltas.find((d) => d.key === "safetyScore")!;
    expect(safety.incomparable).toBe(false);
    expect(safety.delta).toBe(-5);
  });

  /** The same pair the other way round: the refusal is symmetric. */
  it("refuses in the other direction too (OSM current, GTFS baseline)", () => {
    const gtfs = { transit: { source: "gtfs-feed", observed: true, method: gtfsServiceLevelMethod(true) } };
    const osm = { transit: { source: "osm-overpass", observed: true, method: OSM_STOP_INVENTORY_METHOD } };

    const deltas = buildMetricDeltas(
      { overallScore: 64, totalTransitStops: 1496, sourceSnapshots: osm },
      { overallScore: 72, totalTransitStops: 1084, sourceSnapshots: gtfs }
    );

    expect(deltas.find((d) => d.key === "overallScore")!.incomparable).toBe(true);
    expect(deltas.find((d) => d.key === "totalTransitStops")!.incomparable).toBe(true);
  });

  /** Two runs measured the SAME way still subtract — the refusal is not blanket. */
  it("still subtracts two runs that recorded the same method", () => {
    const gtfs = { transit: { source: "gtfs-feed", observed: true, method: gtfsServiceLevelMethod(true) } };

    const deltas = buildMetricDeltas(
      { totalTransitStops: 1100, sourceSnapshots: gtfs },
      { totalTransitStops: 1000, sourceSnapshots: gtfs }
    );

    const stops = deltas.find((d) => d.key === "totalTransitStops")!;
    expect(stops.incomparable).toBe(false);
    expect(stops.delta).toBe(100);
  });

  /**
   * A county-scale run and a touching-tract run counted different people. The
   * shares, the equity score, and the two scores that read census figures are
   * refused. Safety, transit stops and fatal crashes read none and still subtract.
   */
  it("refuses the census figures of two runs that counted different areas", () => {
    const run = (clipStatus: string) => ({
      overallScore: 70,
      accessibilityScore: 60,
      safetyScore: 50,
      equityScore: 40,
      totalTransitStops: 12,
      totalFatalCrashes: 3,
      pctDisadvantaged: 25,
      pctZeroVehicle: 8,
      sourceSnapshots: { ...transitProvenance, census: { clipStatus } },
    });
    const baseline = { ...run("unclipped_county_fallback"), equityScore: 30, pctDisadvantaged: 10, pctZeroVehicle: 4, safetyScore: 45, totalTransitStops: 10, totalFatalCrashes: 1 };

    const deltas = buildMetricDeltas(run("touching_tracts"), baseline);
    const byKey = (key: string) => deltas.find((d) => d.key === key)!;

    for (const key of ["pctDisadvantaged", "pctZeroVehicle", "equityScore", "accessibilityScore", "overallScore"]) {
      expect(byKey(key).incomparable, key).toBe(true);
      expect(byKey(key).delta, key).toBeNull();
      expect(byKey(key).deltaPct, key).toBeNull();
      expect(byKey(key).incomparableReason, key).toBe(
        "Different census areas: this run counted every tract the corridor touches, the baseline counted the whole county set. " +
          "A difference between them is a change in the area counted, not a change in the corridor, so no delta is shown."
      );
    }
    // Both figures stay on the card, side by side.
    expect(byKey("pctDisadvantaged").current).toBe(25);
    expect(byKey("pctDisadvantaged").baseline).toBe(10);

    expect(byKey("safetyScore").incomparable).toBe(false);
    expect(byKey("safetyScore").delta).toBe(5);
    expect(byKey("totalTransitStops").incomparable).toBe(false);
    expect(byKey("totalTransitStops").delta).toBe(2);
    expect(byKey("totalFatalCrashes").incomparable).toBe(false);
    expect(byKey("totalFatalCrashes").delta).toBe(2);
  });

  it("still subtracts two runs that counted the same kind of area", () => {
    const snapshots = { ...transitProvenance, census: { clipStatus: "touching_tracts" } };
    const deltas = buildMetricDeltas(
      { pctZeroVehicle: 8, equityScore: 40, sourceSnapshots: snapshots },
      { pctZeroVehicle: 6, equityScore: 30, sourceSnapshots: snapshots }
    );

    expect(deltas.find((d) => d.key === "pctZeroVehicle")!.delta).toBe(2);
    expect(deltas.find((d) => d.key === "equityScore")!.incomparable).toBe(false);
  });

  it("refuses a run that stated its census area beside one that did not, and names which", () => {
    const deltas = buildMetricDeltas(
      { pctZeroVehicle: 8, sourceSnapshots: { ...transitProvenance, census: { clipStatus: "clipped" } } },
      { pctZeroVehicle: 6, sourceSnapshots: transitProvenance }
    );

    const zeroVehicle = deltas.find((d) => d.key === "pctZeroVehicle")!;
    expect(zeroVehicle.incomparable).toBe(true);
    expect(zeroVehicle.incomparableReason).toBe(
      "Census area not recorded: the baseline did not record what area its census figures cover, so no delta is shown."
    );
  });

  it("gives both reasons for a score refused on both counts", () => {
    const osm = { transit: { source: "osm-overpass", observed: true, method: OSM_STOP_INVENTORY_METHOD } };
    const gtfs = { transit: { source: "gtfs-feed", observed: true, method: gtfsServiceLevelMethod(true) } };
    const deltas = buildMetricDeltas(
      { overallScore: 64, equityScore: 40, sourceSnapshots: { ...osm, census: { clipStatus: "clipped" } } },
      { overallScore: 72, equityScore: 30, sourceSnapshots: { ...gtfs, census: { clipStatus: "touching_tracts" } } }
    );

    const overall = deltas.find((d) => d.key === "overallScore")!.incomparableReason;
    expect(overall).toMatch(/^Both runs: no crash source recorded\. Measured differently: /);
    expect(overall).toMatch(/Different census areas: this run counted tracts centered inside the corridor, the baseline counted every tract the corridor touches\./);
    // The equity score reads no transit figure, so it carries the census reason alone.
    expect(deltas.find((d) => d.key === "equityScore")!.incomparableReason).toMatch(/^Different census areas: /);
  });

  it("handles missing values gracefully", () => {
    const deltas = buildMetricDeltas({ accessibilityScore: 70 }, { accessibilityScore: "n/a" });
    const accessibility = deltas.find((d) => d.key === "accessibilityScore");

    expect(accessibility?.delta).toBeNull();
    expect(accessibility?.deltaPct).toBeNull();
    expect(formatDelta(accessibility?.delta ?? null)).toBe("No comparison");
    expect(accessibility?.baselineLabel).toBe("Withheld");
  });

  it("returns expected tone labels", () => {
    expect(deltaTone(3)).toBe("up");
    expect(deltaTone(-1)).toBe("down");
    expect(deltaTone(0)).toBe("flat");
    expect(deltaTone(null)).toBe("na");
  });
});
