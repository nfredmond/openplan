/**
 * The crash history table: years down, severity across, for a safety plan or a
 * grant appendix. Built from the same collisions and filters as the crash
 * export, by one pure builder that the route and the browser both call.
 *
 * EVERY CELL IS A WHOLE COUNT OR SAYS WHY IT IS NOT. A short read makes every
 * row wrong with nothing on the page to show it, so `crashHistoryRefusal`
 * withholds the file instead. A band the source does not separate, a band the
 * planner filtered out, and a flag the source never supplied each print words,
 * never 0.
 */

import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import { describeCrashesLeftOutOfTable } from "./caveats";
import { SEVERITY_LABELS, type SafetyCrashFeature } from "./client-types";
import {
  CASUALTY_BLANK_NOTE,
  crashExportHeaderRows,
  type CrashExportInput,
} from "./crash-export";
import { CRASH_FILTER_FACETS, narrowedChoice, type CrashFilterSelection } from "./crash-filters";
import { crashAreaBasisLabel, type CrashStudyAreaCoverage } from "./crash-study-area";
import { describeCrashPublicationEvidence } from "./publication-evidence";
import { seriousInjuryAvailabilityForRecord, type SeriousInjuryAvailability } from "./serious-injury-availability";
import { CRASH_SEVERITIES, type CrashSeverity } from "./vocabulary";

const NOT_IN_SOURCE = "Not in this source";
const FILTERED_OUT = "Filtered out";
const NOT_REPORTED = "Not reported";
const NO_PERSON_RECORDS = "No person records joined";

type CrashHistoryInput = CrashExportInput & {
  sourceId: string | null;
  /** Recorded completeness, after any serious-injury join. */
  severityCompleteness: string;
  studyArea: CrashStudyAreaCoverage;
  yearsRequested: readonly number[];
  /** `party_rows` when person records were joined. Only they name motorcyclists. */
  involvementBasis: string | null;
  /** Every crash in the retrieval, and those with coordinates. Only the latter can be in the table. */
  reportedCount: number;
  geocodedCount: number;
  /** How far the source's data runs, so a part-published year is not read as a full one. */
  publishedThrough: string | null;
  publishedThroughProvenance: Record<string, unknown> | null;
};

type Cell = string | number;

/**
 * Why no table can be given, or null. `readCount` is null before the crashes
 * are read, so a request over the limit is refused without reading any.
 */
export function crashHistoryRefusal(input: {
  /** Retrieval from the source stopped at its record cap. */
  truncated: boolean;
  matchedCount: number | null;
  readCount: number | null;
  /** Rows read whose stored severity or location is not valid. */
  unusableCount: number;
  limit: number | null;
}): string | null {
  const { matchedCount, readCount, unusableCount, limit } = input;
  if (input.truncated) {
    return "Retrieval stopped at the record cap, so this table would be short. Retrieve fewer years or a smaller area.";
  }
  if (matchedCount === null) return "The matching crashes could not be counted, so there is no table. Try again.";
  if (matchedCount === 0) return "No crashes match these filters, so there is no table.";
  if (limit !== null && matchedCount > limit) {
    return `${matchedCount.toLocaleString("en-US")} crashes match and this table can count ${limit.toLocaleString("en-US")}. Choose fewer years or a smaller area.`;
  }
  if (unusableCount > 0) {
    // Reading the same rows again cannot help.
    return `The stored severity or location of ${unusableCount.toLocaleString("en-US")} of ${matchedCount.toLocaleString("en-US")} matching crashes cannot be used, so there is no table. Retrieve the crashes again.`;
  }
  if (readCount !== null && readCount !== matchedCount) {
    return `Only ${readCount.toLocaleString("en-US")} of ${matchedCount.toLocaleString("en-US")} matching crashes could be read, so there is no table. Try again.`;
  }
  return null;
}

function chosenValues(selection: CrashFilterSelection, facetId: "severity" | "involvement"): readonly string[] | null {
  const facet = CRASH_FILTER_FACETS.find((candidate) => candidate.id === facetId);
  return facet ? narrowedChoice(facet, selection[facetId]) : null;
}

type HistoryColumn = { header: string; cell: (features: readonly SafetyCrashFeature[]) => Cell };

function historyColumns(input: CrashHistoryInput, seriousInjury: SeriousInjuryAvailability): HistoryColumn[] {
  const severities = chosenValues(input.selection, "severity");
  const involvement = chosenValues(input.selection, "involvement");
  const filteredOut = (chosen: readonly string[] | null, value: string) => chosen !== null && !chosen.includes(value);

  const severityCell = (band: CrashSeverity): HistoryColumn["cell"] => {
    if (seriousInjury.effective === "fatal_only" && band !== "fatal") return () => NOT_IN_SOURCE;
    const { absenceLabel } = seriousInjury;
    if (band === "severe_injury" && absenceLabel !== null) return () => absenceLabel;
    if (filteredOut(severities, band)) return () => FILTERED_OUT;
    return (features) => features.filter((feature) => feature.properties.severity === band).length;
  };

  const columns: HistoryColumn[] = [
    { header: "Crashes", cell: (features) => features.length },
    ...CRASH_SEVERITIES.map((band) => ({ header: SEVERITY_LABELS[band], cell: severityCell(band) })),
    {
      header: "People killed",
      cell: (features) => {
        // Deaths come only from fatal crashes. Without them, 0 would be a claim.
        if (filteredOut(severities, "fatal")) return FILTERED_OUT;
        let killed = 0;
        for (const feature of features) {
          if (feature.properties.killedCount === null) return NOT_REPORTED;
          killed += feature.properties.killedCount;
        }
        return killed;
      },
    },
  ];

  for (const facet of CRASH_FILTER_FACETS) {
    if (facet.kind !== "anyTrue") continue;
    for (const option of facet.options) {
      columns.push({
        header: `Involving a ${option.label.toLowerCase()}`,
        cell: (features) => {
          // No source publishes a crash-level motorcyclist flag; the stored
          // `false` is a gap, not an answer, until person records are joined.
          if (option.value === "motorcyclist" && input.involvementBasis !== "party_rows") return NO_PERSON_RECORDS;
          if (filteredOut(involvement, option.value)) return FILTERED_OUT;
          return features.filter(
            (feature) => (feature.properties as unknown as Record<string, unknown>)[option.property] === true
          ).length;
        },
      });
    }
  }
  return columns;
}

export function buildCrashHistoryCsv(input: CrashHistoryInput): string {
  const seriousInjury = seriousInjuryAvailabilityForRecord({
    sourceId: input.sourceId,
    severityCompleteness: input.severityCompleteness,
  });
  const columns = historyColumns(input, seriousInjury);
  const { yearFrom, yearTo } = input.selection;
  const leftOut = describeCrashesLeftOutOfTable(input.reportedCount, input.geocodedCount);

  const byYear = new Map<number, SafetyCrashFeature[]>();
  const withoutYear: SafetyCrashFeature[] = [];
  for (const feature of input.features) {
    const year = feature.properties.collisionYear;
    if (year === null) {
      withoutYear.push(feature);
      continue;
    }
    const sameYear = byYear.get(year);
    if (sameYear) sameYear.push(feature);
    else byYear.set(year, [feature]);
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  const emptyYears = [...new Set(input.yearsRequested)]
    .filter((year) => !byYear.has(year) && (yearFrom === undefined || year >= yearFrom) && (yearTo === undefined || year <= yearTo))
    .sort((a, b) => a - b);

  const heading: Array<[string, string]> = [
    // The blank-cell note describes the crash list. No cell here is blank.
    ...crashExportHeaderRows(input).filter(([, value]) => value !== CASUALTY_BLANK_NOTE),
    ...(leftOut ? [["Not in this table", leftOut] as [string, string]] : []),
    ["Published data", describeCrashPublicationEvidence(input.publishedThrough, input.publishedThroughProvenance)],
    ["Area counted", crashAreaBasisLabel(input.studyArea)],
    ["Serious injuries", seriousInjury.statement],
    ["People killed", `Reads "${NOT_REPORTED}" when the source gave no count for one or more crashes in the row.`],
    ["Pedestrians and bicyclists", "Crashes the source reports as involving one. The true number can be higher."],
    ...(emptyYears.length > 0
      ? [["Years with no matching crashes", `${emptyYears.join(", ")}. This does not show that none occurred.`] as [string, string]]
      : []),
  ];

  const table: Cell[][] = [
    ["Year", ...columns.map((column) => column.header)],
    ...years.map((year) => [year, ...columns.map((column) => column.cell(byYear.get(year) ?? []))]),
    [
      "Year not reported",
      // A year filter leaves these crashes out, so they were not counted.
      ...columns.map((column) =>
        yearFrom === undefined && yearTo === undefined ? column.cell(withoutYear) : FILTERED_OUT
      ),
    ],
    ["Total", ...columns.map((column) => column.cell(input.features))],
  ];

  return [
    ...heading.map(([label, value]) => `${escapeCsvField(label)},${escapeCsvField(value)}`),
    "",
    ...table.map((row) => row.map((cell) => csvCellForValue(cell)).join(",")),
    "",
  ].join("\n");
}
