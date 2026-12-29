import { PROXY_FLAG_PAINT, tractMeasurePaint } from "@/lib/cartographic/tract-measure-classes";
import { presentRunGeojson } from "@/lib/analysis/run-evidence";
import { describe, expect, it } from "vitest";

import {
  buildHoveredTract,
  buildTractMetricPaintExpression,
} from "@/app/(app)/explore/_components/explore-tract-layer-state";
import type { TractMetric } from "@/app/(app)/explore/_components/_types";

const expectedPaintExpressions: Record<TractMetric, unknown[]> = {
  minority: tractMeasurePaint("pctMinority"),
  poverty: tractMeasurePaint("pctBelowPoverty"),
  income: tractMeasurePaint("medianIncome"),
  disadvantaged: PROXY_FLAG_PAINT,
};

describe("explore tract layer state", () => {
  it("returns the existing Mapbox paint expression for each tract metric", () => {
    for (const metric of Object.keys(expectedPaintExpressions) as TractMetric[]) {
      expect(buildTractMetricPaintExpression(metric)).toEqual(expectedPaintExpressions[metric]);
    }
  });

  it("builds hovered tract state from feature properties", () => {
    expect(
      buildHoveredTract({
        name: "Downtown tract",
        geoid: "06061000100",
        population: "1200",
        medianIncome: "72500",
        pctMinority: "35",
        pctBelowPoverty: "12",
        zeroVehiclePct: "8",
        transitCommutePct: "4",
        isDisadvantaged: "1",
      })
    ).toEqual({
      name: "Downtown tract",
      geoid: "06061000100",
      population: 1200,
      medianIncome: 72500,
      pctMinority: 35,
      pctBelowPoverty: 12,
      zeroVehiclePct: 8,
      transitCommutePct: 4,
      isDisadvantaged: true,
    });
  });

  it("falls back for missing tract feature properties", () => {
    expect(buildHoveredTract({ NAME: "Fallback tract", GEOID: "06061000200" })).toEqual({
      name: "Fallback tract",
      geoid: "06061000200",
      population: null,
      medianIncome: null,
      pctMinority: null,
      pctBelowPoverty: null,
      zeroVehiclePct: null,
      transitCommutePct: null,
      isDisadvantaged: null,
    });
    expect(buildHoveredTract(null)).toBeNull();
  });

  it("says not flagged only when the figures the flag needs were measured", () => {
    const tract = { medianIncome: 40000, pctMinority: 10, pctBelowPoverty: 5, zeroVehiclePct: 2, transitCommutePct: 1, isDisadvantaged: 0 };
    // The popup, the shading and the exported file all read the presented map data.
    const flag = (over: Record<string, unknown>) => {
      const saved = { type: "Feature", geometry: null, properties: { kind: "census_tract", ...tract, ...over } };
      const shown = presentRunGeojson({ type: "FeatureCollection", features: [saved] } as unknown as GeoJSON.FeatureCollection, {});
      return buildHoveredTract(shown.features[0].properties)?.isDisadvantaged;
    };
    expect(flag({})).toBe(false);
    // A saved run recorded 0 for each of these, though nothing was compared.
    expect(flag({ medianIncome: null })).toBeNull();
    expect(flag({ pctBelowPoverty: null })).toBeNull();
    // Above the income line the flag cannot apply, whatever the burdens are.
    expect(flag({ medianIncome: 90000, pctBelowPoverty: null })).toBe(false);
    expect(flag({ isDisadvantaged: 1 })).toBe(true);
  });

  it("paints a tract with no value in the no-data grey, never as the lowest class", () => {
    for (const metric of ["minority", "poverty", "income", "disadvantaged"] as const) {
      const expression = buildTractMetricPaintExpression(metric) as unknown[];
      expect(expression[0]).toBe("case");
      expect(expression.at(-1)).toBe("#64748b");
      // `coalesce(..., 0)` is how a missing value became a zero.
      expect(JSON.stringify(expression)).not.toContain('"coalesce"');
    }
  });
});
