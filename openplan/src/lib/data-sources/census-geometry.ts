import { fetchJsonWithRetry } from "./http";
import { evaluateProxyDisadvantage, proxyFlagIsKnown } from "./equity";
import { TIGER_ACS_TRACT_LAYER, type CensusTractOverlayAvailability } from "./census";

export type CensusTractOverlayMetrics = {
  overlayAvailability?: CensusTractOverlayAvailability;
  geoid: string;
  population: number;
  medianIncome: number | null;
  pctMinority: number;
  pctBelowPoverty: number;
  zeroVehicleHouseholds: number;
  totalHouseholds: number;
  transitCommuters?: number;
  totalCommuters?: number;
};

type BBox = {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
};

type TigerGeoJsonFeature = {
  type: "Feature";
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  properties?: Record<string, unknown>;
};

type TigerGeoJsonResponse = {
  type?: string;
  features?: TigerGeoJsonFeature[];
};

export async function fetchTractOverlayFeatures(
  bbox: BBox,
  tractMetrics: CensusTractOverlayMetrics[]
): Promise<GeoJSON.Feature[]> {
  if (!tractMetrics.length) {
    return [];
  }

  const tractMetricMap = new Map(tractMetrics.map((tract) => [tract.geoid, tract]));
  const params = new URLSearchParams({
    where: "1=1",
    geometry: `${bbox.minLon},${bbox.minLat},${bbox.maxLon},${bbox.maxLat}`,
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "GEOID,STATE,COUNTY,TRACT,BASENAME,NAME",
    outSR: "4326",
    returnGeometry: "true",
    f: "geojson",
  });

  const url = `${TIGER_ACS_TRACT_LAYER}?${params.toString()}`;

  const data = await fetchJsonWithRetry<TigerGeoJsonResponse>(url, undefined, {
    timeoutMs: 20000,
    retries: 1,
    cacheTtlMs: 30 * 60 * 1000,
    cacheKey: `tiger-tract-outlines:${bbox.minLon.toFixed(3)}:${bbox.minLat.toFixed(3)}:${bbox.maxLon.toFixed(3)}:${bbox.maxLat.toFixed(3)}`,
    // An empty list is asked again on the next try, not served for 30 minutes.
    cacheWhen: (payload) => Boolean((payload as TigerGeoJsonResponse | null)?.features?.length),
  }).catch(() => null);

  if (!data?.features?.length) {
    return [];
  }

  const overlays: GeoJSON.Feature[] = [];

  for (const feature of data.features) {
    if (!feature.geometry) {
      continue;
    }

    const geoid = String(feature.properties?.GEOID ?? feature.properties?.geoid ?? "").trim();
    const tract = tractMetricMap.get(geoid);
    if (!tract) {
      continue;
    }

    // The ACS income + burden PROXY — a screening heuristic, NOT the federal
    // CEJST/Justice40 designation. The property key stays `isDisadvantaged`
    // (wide paint/test blast radius); the map legend and hover label carry the
    // "proxy" qualifier.
    //
    // This used to be a hand-copied reimplementation of the rule in equity.ts,
    // with the five thresholds inlined as literals and a comment claiming they
    // were the "same thresholds as screenEquity". They agreed by luck, not by
    // construction: nothing failed if one moved. It now calls the one evaluator,
    // so the shading on the map and the count on the scorecard cannot disagree.
    const {
      disadvantaged: isDisadvantaged,
      zeroVehiclePct,
      transitCommutePct,
    } = evaluateProxyDisadvantage(tract);

    // Current ACS reads retain suppression and denominator availability.
    // Older inputs without that provenance retain their recorded values.
    const available = tract.overlayAvailability;
    const shares = {
      pctMinority: available?.pctMinority === false ? null : tract.pctMinority,
      pctBelowPoverty: available?.pctBelowPoverty === false ? null : tract.pctBelowPoverty,
      zeroVehiclePct: available?.zeroVehiclePct === false ? null : zeroVehiclePct,
      transitCommutePct: available?.transitCommutePct === false ? null : transitCommutePct,
    };

    overlays.push({
      type: "Feature",
      geometry: feature.geometry,
      properties: {
        kind: "census_tract",
        geoid,
        name: String(feature.properties?.NAME ?? feature.properties?.BASENAME ?? geoid),
        population: tract.population,
        medianIncome: tract.medianIncome,
        ...shares,
        isDisadvantaged: isDisadvantaged ? 1 : proxyFlagIsKnown(tract.medianIncome, Object.values(shares)) ? 0 : null,
      },
    });
  }

  return overlays;
}
