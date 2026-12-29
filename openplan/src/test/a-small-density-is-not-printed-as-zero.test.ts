import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { classifyWalkBikeAccess } from "@/lib/accessibility/isochrone";
import { buildInterpretationFacts } from "@/lib/ai/interpret";
import { densityFigure, printedMetric } from "@/lib/analysis/density-figure";
import { plainRunText, presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import { describeCrashSafety } from "@/lib/data-sources/crashes";
import { describeTransitAccess } from "@/lib/data-sources/transit";
import { serializeMetricsToCsv } from "@/lib/export/download";

/**
 * A run over a large rural area said "21 fatal crashes" and then "Fatal crash
 * density: 0/sq mi/yr". Runs store a density to one decimal, and scores and
 * saved records are built on that number, so only the printing changes.
 */
const crashes = {
  observed: true,
  source: "fars-national",
  sourceLabel: "FARS",
  severityCompleteness: "fatal_only",
  totalFatalCrashes: 21,
  totalFatalities: 22,
  pedestrianFatalities: 1,
  bicyclistFatalities: 0,
  severeInjuryCrashes: null,
  totalInjuryCrashes: null,
  yearsQueried: [2022, 2023],
  crashesPerSquareMile: 0,
  crashDensityBasis: "fatal_only",
  unclassifiedCrashes: 0,
  unclassifiedPossiblyFatal: 0,
  reportedTotal: 21,
  mappedTotal: 21,
  truncated: false,
  points: [],
  checkedSources: ["fars-national"],
  unavailableReason: null,
};
const line = (over: Record<string, unknown> = {}) => describeCrashSafety({ ...crashes, ...over } as never);

describe("a density rounded to 0", () => {
  it("is printed as less than 0.1 only when something was counted", () => {
    expect(densityFigure(0, 21)).toBe("less than 0.1");
    expect(densityFigure(0, 0)).toBe(0);
    expect(densityFigure(0, null)).toBe(0);
    expect(densityFigure(0.1, 21)).toBe(0.1);
    expect(densityFigure(null, 21)).toBeNull();
  });

  it("reads that way in a new run's safety, transit and walking lines", () => {
    expect(line()).toContain("Fatal crash density: less than 0.1/sq mi/yr.");
    expect(line({ totalFatalCrashes: 0 })).toContain("Fatal crash density: 0/sq mi/yr.");
    expect(line({ crashDensityBasis: "injury_and_fatal", totalInjuryCrashes: 4 })).toContain("Reportable crash density: less than 0.1/sq mi/yr.");
    const transit = { observed: true, source: "none", totalStops: 3, stopsPerSqMile: 0, accessTier: "low", contributingSources: [] };
    expect(describeTransitAccess(transit as never)).toContain("3 stops (less than 0.1/sq mi)");
    const walking = { pctWalk: 1, pctBike: 1, pctZeroVehicle: 1, transitStopsPerSqMile: 0 };
    expect(classifyWalkBikeAccess({ ...walking, transitStops: 3 }).rationale).toContain("less than 0.1/sq mi");
    expect(classifyWalkBikeAccess({ ...walking, transitStops: 0 }).rationale).toContain(" 0/sq mi");
  });

  it("reads that way in the metrics file and the facts given to the AI, and leaves the stored number alone", () => {
    const metrics = { totalFatalCrashes: 21, totalInjuryCrashes: null, crashesPerSquareMile: 0, totalTransitStops: 3, stopsPerSquareMile: 0, pctWalk: 0 };
    expect(serializeMetricsToCsv(metrics)).toBe(
      "crashesPerSquareMile,pctWalk,stopsPerSquareMile,totalFatalCrashes,totalInjuryCrashes,totalTransitStops\nless than 0.1,0,less than 0.1,21,,3\n"
    );
    expect(buildInterpretationFacts(metrics, "").map((fact) => fact.claim_text)).toContain("crashesPerSquareMile: less than 0.1");
    expect(metrics.crashesPerSquareMile).toBe(0);
    // The injury count decides when the source has one.
    expect(printedMetric({ ...metrics, totalInjuryCrashes: 0 }, "crashesPerSquareMile")).toBe(0);
  });

  it("is corrected in a summary saved before, and nowhere else in it", () => {
    const saved = (count: number) => `**Safety (2022, FARS):** ${count} fatal crashes, 22 fatalities. Fatal crash density: 0/sq mi/yr.`;
    expect(plainRunText(saved(21))).toBe("Safety (2022, FARS): 21 fatal crashes, 22 fatalities. Fatal crash density: less than 0.1/sq mi/yr.");
    expect(plainRunText(saved(0))).toContain("Fatal crash density: 0/sq mi/yr.");
    expect(plainRunText(saved(21).replace("0/sq", "0.4/sq"))).toContain("Fatal crash density: 0.4/sq mi/yr.");
    expect(plainRunText("**Safety:** 2 fatal crashes. 0 non-fatal injury crashes. Reportable crash density: 0/sq mi/yr.")).toContain(": 0/sq mi/yr.");
    expect(plainRunText("**Safety:** 0 fatal crashes. 12 non-fatal injury crashes. Reportable crash density: 0/sq mi/yr.")).toContain(": less than 0.1/sq mi/yr.");
    expect(plainRunText("**Transit Access:** 1,020 stops (0/sq mi). Access tier: low.")).toContain("1,020 stops (less than 0.1/sq mi)");
  });

  it("is corrected in a saved walking line, by the count of stops beside it", () => {
    const rationale = "Proxy signals: walk+bike mode share 2%, zero-vehicle households 4%, transit stop density 0/sq mi.";
    const saved = (stops: number, density = 0) =>
      `**Transit Access:** ${stops} stops (${density}/sq mi). Access tier: low.\n**Walk/Bike Access (baseline):** Tier low. ${rationale}`;
    expect(plainRunText(saved(12))).toBe(
      "Transit Access: 12 stops (less than 0.1/sq mi). Access tier: low.\n" +
        "Walk/Bike Access (baseline): Tier low. Proxy signals: walk+bike mode share 2%, zero-vehicle households 4%, transit stop density less than 0.1/sq mi."
    );
    expect(plainRunText(saved(0))).toContain("transit stop density 0/sq mi.");
    const metrics = { totalTransitStops: 12, walkBikeAccessRationale: rationale };
    expect(printedMetric(metrics, "walkBikeAccessRationale")).toContain("transit stop density less than 0.1/sq mi.");
    expect(serializeMetricsToCsv(metrics)).toContain("transit stop density less than 0.1/sq mi.");
    expect(printedMetric({ ...metrics, totalTransitStops: 0 }, "walkBikeAccessRationale")).toBe(rationale);
    const measured = rationale.replace("density 0/", "density 0.4/");
    expect(printedMetric({ ...metrics, walkBikeAccessRationale: measured }, "walkBikeAccessRationale")).toBe(measured);
  });

  it("still counts as a reading the run must support", () => {
    expect(presentRunSummary("Fatal crash density: less than 0.1/sq mi/yr.", { crashesPerSquareMile: null }).withheld).toBe(true);
  });
});
