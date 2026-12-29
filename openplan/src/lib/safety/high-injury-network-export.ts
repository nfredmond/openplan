/**
 * The listed high-injury network as two files: a map layer (GeoJSON) and a
 * table (CSV). Built in the browser from the network already on screen, so a
 * file cannot rank differently from the list beside it. Pure.
 */

import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import {
  describeHighInjuryNetworkCoverage,
  describeHighInjuryNetworkLocation,
  describeHighInjuryNetworkMethod,
  describeHighInjuryNetworkTie,
  highInjuryNetworkCrashWord,
  highInjuryNetworkMeasureLabel,
  joinCrashYears,
  unbrokenGeometry,
  type HighInjuryNetwork,
  type HighInjuryNetworkSegment,
} from "./high-injury-network";

type HighInjuryNetworkExportInput = {
  network: Extract<HighInjuryNetwork, { status: "computed" }>;
  /** The crash source's name, as printed beside the list. */
  sourceLabel: string | null;
  /** What bounds the crashes: a place boundary or a rectangle. */
  areaScope: string | null;
  /** Retrieval from the crash source stopped at its record cap. */
  retrievalTruncated: boolean;
  /** ISO timestamp, passed in so the output is testable. */
  generatedAt: string;
};

const SCREENING_NOTE = "Screening list. Adoption is the agency's decision.";
const TRUNCATED_NOTE = "Retrieval stopped at the record cap, so crashes are missing and the ranking may be wrong.";
const NOT_AVAILABLE = "Not available";

function describeListed(network: HighInjuryNetworkExportInput["network"]): string {
  const place = network.method === "road_segments" ? "road piece" : "grid square";
  const places = network.segmentsWithCrashes === 1 ? place : `${place}s`;
  return `Top ${network.segments.length.toLocaleString("en-US")} of ${network.segmentsWithCrashes.toLocaleString("en-US")} ${places} with crashes`;
}

function describeCrashesCounted(network: HighInjuryNetworkExportInput["network"]): string {
  return `${network.crashesConsidered.toLocaleString("en-US")} ${highInjuryNetworkCrashWord(network.basis)}. Only the year filter applies.`;
}

type Line = [number, number][];

/** The parts of a line on one side of a longitude, cut where it crosses. `side` 1 keeps the west, -1 the east. */
function lineBeside(line: Line, longitude: number, side: 1 | -1): Line[] {
  const parts: Line[] = [[]];
  const past = ([lon]: [number, number]) => (lon - longitude) * side;
  line.forEach((point, index) => {
    const before = line[index - 1];
    if (before && past(before) * past(point) < 0) {
      const share = (longitude - before[0]) / (point[0] - before[0]);
      parts.at(-1)!.push([longitude, before[1] + (point[1] - before[1]) * share]);
    }
    if (past(point) <= 0) parts.at(-1)!.push(point);
    else parts.push([]);
  });
  return parts.filter((part) => part.length > 0);
}

/** A segment's shape for a file. One that crosses 180 degrees is cut there, so every longitude stays within 180. */
function portableGeometry(whole: HighInjuryNetworkSegment["geometry"]) {
  const geometry = unbrokenGeometry(whole);
  const line = geometry.type === "LineString" ? geometry.coordinates : geometry.coordinates[0];
  const seam = line.some(([lon]) => lon > 180) ? 180 : line.some(([lon]) => lon < -180) ? -180 : null;
  if (seam === null) return geometry;
  const parts = ([1, -1] as const).flatMap((side) => {
    const cut = lineBeside(line, seam, side);
    if (geometry.type === "LineString") return cut.filter((part) => part.length > 1);
    // The cuts of a square's outline join along 180 degrees.
    const ring = cut.flat();
    return [ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring : [...ring, ring[0]]];
  }).map((part) => {
    const turn = part.some(([lon]) => lon > 180) ? -360 : part.some(([lon]) => lon < -180) ? 360 : 0;
    return part.map(([lon, lat]): [number, number] => [lon + turn, lat]);
  });
  return geometry.type === "LineString"
    ? { type: "MultiLineString" as const, coordinates: parts }
    : { type: "MultiPolygon" as const, coordinates: parts.map((ring) => [ring]) };
}

export function buildHighInjuryNetworkGeoJson(input: HighInjuryNetworkExportInput) {
  const { network } = input;
  return {
    type: "FeatureCollection" as const,
    features: network.segments.map((segment) => ({
      type: "Feature" as const,
      id: segment.id,
      geometry: portableGeometry(segment.geometry),
      properties: {
        rank: segment.rank,
        tied: segment.tied,
        label: segment.label,
        lengthMiles: segment.lengthMiles,
        crashCount: segment.crashCount,
        fatalCrashCount: segment.fatalCrashCount,
        seriousInjuryCrashCount: segment.seriousInjuryCrashCount,
        crashesPerMile: segment.crashesPerMile,
        roadSource: segment.roadSource,
      },
    })),
    openplan: {
      export: "high_injury_network",
      generatedAt: input.generatedAt,
      note: SCREENING_NOTE,
      incomplete: input.retrievalTruncated ? TRUNCATED_NOTE : null,
      listed: describeListed(network),
      tie: describeHighInjuryNetworkTie(network.segments),
      basis: network.basis,
      crashesCounted: describeCrashesCounted(network),
      measure: highInjuryNetworkMeasureLabel(network.basis, network.method),
      method: network.method,
      methodDescription: describeHighInjuryNetworkMethod(network.method, network.parameters),
      years: network.years,
      parameters: network.parameters,
      areaCounted: input.areaScope,
      sourceLabel: input.sourceLabel,
      roadSources: network.roadSources,
      coverage: describeHighInjuryNetworkCoverage(network),
    },
  };
}

/** Named for its crash years, so two pulls do not share a name. */
export function highInjuryNetworkFilename(years: readonly number[], extension: "csv" | "geojson"): string {
  return `openplan-high-injury-network-${joinCrashYears(years, "-", "_")}.${extension}`;
}

/** To the decimals the list on screen shows. The map layer keeps the full value. */
function rounded(value: number | null, decimals: number): string | number {
  return value === null ? NOT_AVAILABLE : Number(value.toFixed(decimals));
}

const COLUMNS: ReadonlyArray<{ header: string; cell: (segment: HighInjuryNetworkSegment) => string | number }> = [
  { header: "Rank", cell: (segment) => segment.rank },
  { header: "Tied", cell: (segment) => (segment.tied ? "Yes" : "No") },
  { header: "Road or area", cell: (segment) => segment.label },
  // Pieces of one road share its name. This tells them apart.
  { header: "Location", cell: (segment) => describeHighInjuryNetworkLocation(segment.geometry) ?? NOT_AVAILABLE },
  { header: "Miles", cell: (segment) => rounded(segment.lengthMiles, 2) },
  { header: "Crashes counted", cell: (segment) => segment.crashCount },
  { header: "Fatal crashes", cell: (segment) => segment.fatalCrashCount },
  { header: "Serious-injury crashes", cell: (segment) => segment.seriousInjuryCrashCount ?? NOT_AVAILABLE },
  { header: "Crashes per mile", cell: (segment) => rounded(segment.crashesPerMile, 1) },
  { header: "Road source", cell: (segment) => segment.roadSource ?? NOT_AVAILABLE },
];

export function buildHighInjuryNetworkCsv(input: HighInjuryNetworkExportInput): string {
  const { network } = input;
  const tie = describeHighInjuryNetworkTie(network.segments);
  const heading: Array<[string, string]> = [
    ["OpenPlan high-injury network", SCREENING_NOTE],
    ["Generated", input.generatedAt],
    ...(input.retrievalTruncated ? [["INCOMPLETE", TRUNCATED_NOTE] as [string, string]] : []),
    ["Listed", describeListed(network)],
    ...(tie ? [["Tie", tie] as [string, string]] : []),
    ["Measure", highInjuryNetworkMeasureLabel(network.basis, network.method)],
    ["Crashes counted", describeCrashesCounted(network)],
    ["Method", describeHighInjuryNetworkMethod(network.method, network.parameters)],
    ["Crash years requested", network.years.length === 0 ? "not recorded" : joinCrashYears(network.years, " to ", ", ")],
    ["Area counted", input.areaScope ?? "not recorded"],
    ["Source", input.sourceLabel ?? "not recorded"],
    ["Coverage", describeHighInjuryNetworkCoverage(network)],
  ];
  return [
    ...heading.map(([label, value]) => `${escapeCsvField(label)},${escapeCsvField(value)}`),
    "",
    COLUMNS.map((column) => escapeCsvField(column.header)).join(","),
    ...network.segments.map((segment) => COLUMNS.map((column) => csvCellForValue(column.cell(segment))).join(",")),
    "",
  ].join("\n");
}
