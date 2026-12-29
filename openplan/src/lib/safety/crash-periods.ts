import { z } from "zod";
import { addDays } from "@/lib/dashboard/coming-up";
import { csvCellForValue } from "@/lib/export/csv";
import { calendarDayOf, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import { describeCrashesLeftOutOfTable } from "./caveats";
import { readFailedCrashSourceYears } from "./client-types";
import type { SafetyCrashEvidenceIngest } from "./crash-evidence";
import { CASUALTY_BLANK_NOTE, crashExportHeaderRows, describeCrashExportFilters, type CrashExportInput } from "./crash-export";
import {
  CRASH_FILTER_FACETS, crashFeatureMatchesFilters, facetAvailability, narrowedChoice, type CrashFilterSelection,
} from "./crash-filters";
import { crashAreaBasisLabel, readCrashStudyAreaCoverage } from "./crash-study-area";
import { describeCrashPublicationEvidence, readCrashPublicationEvidence } from "./publication-evidence";
import { isCrashSeverityCompleteness, separatesSeriousInjuries, seriousInjuryAvailabilityForRecord } from "./serious-injury-availability";

const day = z.iso.date().refine(value => value >= "1900-01-01" && value <= "2100-12-31");
export const periodDates = z.object({
  beforeStart: day, beforeEnd: day, afterStart: day, afterEnd: day,
}).refine(d => d.beforeStart <= d.beforeEnd && d.beforeEnd < d.afterStart && d.afterStart <= d.afterEnd);

function unavailableFilter(ingest: SafetyCrashEvidenceIngest, selection: CrashFilterSelection, fatalOnly: boolean) {
  if (!isCrashSeverityCompleteness(ingest.severityCompleteness)) return "The source's severity coverage is unknown.";
  const scope = ingest.severityCompleteness;
  for (const facet of CRASH_FILTER_FACETS) {
    const values = narrowedChoice(facet, selection[facet.id]);
    if (values === null) continue;
    if (!values.length) return "Choose at least one severity.";
    if (facet.id === "severity") {
      if (fatalOnly && !values.includes("fatal")) return "This source covers fatal crashes only.";
      if (!fatalOnly && !separatesSeriousInjuries(scope) && values.includes("severe_injury") !== values.includes("injury")) {
        return "This retrieval does not separate serious injuries from other injuries.";
      }
    } else if (facet.id === "involvement") {
      if (!["crash_flags", "party_rows"].includes(ingest.involvementBasis ?? "") || (values.includes("motorcyclist") && ingest.involvementBasis !== "party_rows")) {
        return "The source lacks the selected road user records.";
      }
    } else if (!["supplied", "partial"].includes(facetAvailability(facet, ingest.dimensionCoverage).state)) {
      return "The source does not confirm coverage for this filter: " + facet.label + ".";
    }
  }
  return null;
}

/** Use the whole stored footprint to check each year before applying the common filters. */
export function compareCrashPeriods(
  dates: z.infer<typeof periodDates>,
  ingest: SafetyCrashEvidenceIngest,
  input: CrashExportInput,
) {
  const { features, selection } = input;
  const { beforeStart, beforeEnd, afterStart, afterEnd } = dates;
  const omittedStart = addDays(beforeEnd, 1);
  const omittedEnd = addDays(afterStart, -1);
  const omitted = omittedStart <= omittedEnd ? omittedStart + " to " + omittedEnd : "None";
  const publication = readCrashPublicationEvidence(ingest.publishedThrough, ingest.publishedThroughProvenance);
  const retrieved = calendarDayOf(ingest.createdAt, UTC_TIME_ZONE);
  const failed = new Set(readFailedCrashSourceYears(ingest.publishedThroughProvenance).map(file => file.year));
  const observed = new Set(features.map(feature => feature.properties.collisionYear));
  const fatalOnly = ingest.severityCompleteness === "fatal_only" ||
    seriousInjuryAvailabilityForRecord({ sourceId: ingest.sourceId, severityCompleteness: ingest.severityCompleteness }).effective === "fatal_only";
  const unavailable = unavailableFilter(ingest, selection, fatalOnly);
  const matching = features.filter(feature => crashFeatureMatchesFilters(feature.properties, selection));
  const period = (start: string, end: string) => {
    const whole = start.endsWith("-01-01") && end.endsWith("-12-31");
    const first = Number(start.substring(0, 4));
    const last = Number(end.substring(0, 4));
    const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
    const missing = years.filter(year => {
      const through = year === last ? end : year + "-12-31";
      return !ingest.yearsRequested.includes(year) || failed.has(year) || !observed.has(year) ||
        !retrieved || through >= retrieved || (publication.publishedThrough && through > publication.publishedThrough);
    });
    let count = 0;
    let undated = false;
    for (const { properties: { collisionYear: year, collisionDate: date } } of matching) {
      if (year === null) { undated = true; continue; }
      if (year < first || year > last) continue;
      if (date && (!day.safeParse(date).success || !date.startsWith(year + "-"))) undated = true;
      if (whole) count++;
      else if (!date) undated = true;
      else if (date >= start && date <= end) count++;
    }
    const problem = unavailable ?? (missing.length ? "Coverage unconfirmed for " + missing.join(", ") + "."
      : undated ? "Some records lack a usable crash date." : null);
    return {
      label: start + " to " + end, years: years.length, whole, problem, count: problem ? null : count,
      covered: years.filter(year => !missing.includes(year)).join(", ") || "None confirmed",
    };
  };
  const before = period(beforeStart, beforeEnd);
  const after = period(afterStart, afterEnd);
  const whole = before.whole && after.whole;
  const unequal = whole ? before.years !== after.years :
    Date.parse(beforeEnd) - Date.parse(beforeStart) !== Date.parse(afterEnd) - Date.parse(afterStart);
  const gaps = [...new Set([before.problem, after.problem].filter(Boolean))].join(" ");
  // State files keep filling in after a period ends. Without a cutoff, a recent
  // period can read as a drop that is only late reporting.
  const noCutoff = !publication.publishedThrough;
  const tooRecent = noCutoff && retrieved !== null && addDays(afterEnd, 183) > retrieved;
  const cutoffNote = noCutoff ? "The source gives no publication cutoff, so recent months may be incomplete." : null;
  const reason = gaps || (fatalOnly
    ? "This source covers fatal crashes only."
    : unequal && !whole ? "Use whole calendar years to compare periods of different lengths."
    : unequal && noCutoff ? "Periods of different lengths need a source with a publication cutoff."
    : tooRecent ? "The after period ended less than six months before these records were retrieved." : null);
  const annual = !reason && unequal;
  const twoPlaces = (value: number) => Math.round(value * 100) / 100;
  const beforeRate = annual && before.count !== null ? twoPlaces(before.count / before.years) : null;
  const afterRate = annual && after.count !== null ? twoPlaces(after.count / after.years) : null;
  const difference = reason || before.count === null || after.count === null ? null :
    annual ? twoPlaces(after.count / after.years - before.count / before.years) : after.count - before.count;
  const caution = "Small counts vary by chance. Counts alone cannot show whether the project caused a change.";
  const filters = describeCrashExportFilters(selection).slice(0, -1);
  const source = ingest.sourceLabel || ingest.sourceId;
  const area = crashAreaBasisLabel(readCrashStudyAreaCoverage(ingest.dimensionCoverage));
  const note = [
    describeCrashPublicationEvidence(ingest.publishedThrough, ingest.publishedThroughProvenance),
    describeCrashesLeftOutOfTable(ingest.crashCount, ingest.geocodedCount),
  ].filter(Boolean).join(" ");
  // These describe the crash list. Each period below has its own years and count.
  const header = crashExportHeaderRows({
    ...input, provenance: { ...input.provenance, sourceLabel: source ?? null, attribution: ingest.attribution ?? null },
  }).filter(([label, value]) => label !== "Collisions in this file" && value !== CASUALTY_BLANK_NOTE &&
    (label !== "Filter" || filters.includes(value)));
  const rows = [
    ...header, ["Retrieved", ingest.createdAt], ["Area counted", area], ["Published data", note],
    ["Recorded crashes", "Mapped records only", caution],
    ["Construction dates omitted", omitted],
    ["Period", "Dates", "Crashes", "Years checked", "Coverage limits"],
    ["Before", before.label, before.count ?? "Withheld", before.covered, before.problem],
    ["After", after.label, after.count ?? "Withheld", after.covered, after.problem ?? cutoffNote],
    ...(annual ? [["Before per year", beforeRate], ["After per year", afterRate]] : []),
    [annual ? "Difference per year" : "Difference", "After minus before", difference ?? "Withheld", [reason, cutoffNote].filter(Boolean).join(" ")],
  ];
  return {
    before: before.count, after: after.count, beforeYears: before.covered, afterYears: after.covered,
    beforeRate, afterRate, difference, annual, reason, omitted, caution, cutoffNote, filters, source, area, note,
    csv: rows.map(row => row.map(csvCellForValue).join(",")).join("\n") + "\n",
  };
}

export type CrashPeriodResult = ReturnType<typeof compareCrashPeriods>;
