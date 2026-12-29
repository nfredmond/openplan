/**
 * Crash data for the Explore corridor scorecard.
 *
 * ONE CRASH LANE (Wave 8.2). This module used to be a second, parallel crash
 * implementation: a containment-tested local SWITRS CSV reader (which could not
 * exist on Vercel and silently dropped any study area straddling a state line),
 * a FARS tier that read no coordinates, and an `fars-estimate` tier that
 * fabricated every field — fatalities, pedestrian deaths, crash density — from
 * the bounding box's area. It is now a *summarizer* over the crash-source
 * registry in `src/lib/safety/sources/`, which is the same lane the Safety
 * module ingests from. The scorecard and the safety analysis can no longer
 * disagree about a place's crash history.
 *
 * WHY THE ESTIMATE TIER IS GONE. It was disclosed (`isEstimatedSource()` flagged
 * it), and disclosure is what made it defensible when there was no national
 * alternative. Three things make it indefensible now:
 *
 *   1. Its numbers were manufactured from ratios that assume a US urban crash
 *      profile (1.3 crashes/sq-mi/yr, 17% pedestrian, 4.5 injuries per fatal).
 *      Those constants are a jurisdiction baked into core code, which is
 *      exactly what the platform's non-negotiables forbid, and they are
 *      meaningless outside the country they were fitted to.
 *   2. The disclosure stopped at the badge. The fabricated crash density flowed
 *      unlabeled into `computeSafety()`, into the overall score, and from there
 *      into grant narratives — where a reviewer sees a number, not a badge.
 *   3. A real national-capable registry now exists (CCRS + FARS), so the honest
 *      answer for an uncovered area is "no crash source covers this study area",
 *      and that answer is now *reachable*.
 *
 * Nothing renders blank as a result: an unobserved run reports `observed:false`
 * and the analysis route emits null crash metrics, which every consumer already
 * renders as "N/A" (see `explore-results-board`, `api/report`'s `fmt`). Because
 * `buildInterpretationFacts` skips null metrics, the AI narrative loses the
 * ability to cite a crash figure at all when there is no crash source.
 */

import { densityFigure } from "@/lib/analysis/density-figure";
import {
  crashSourcesForStudyArea,
  knownStudyAreaStates,
  type CrashStudyAreaStates,
} from "@/lib/safety/sources/registry";
import { readCrashPublicationEvidence } from "@/lib/safety/publication-evidence";
import type { StudyAreaBbox } from "@/lib/models/study-area";
import {
  boundaryAreaSquareMiles,
  clipCrashRecordsToBoundary,
  crashCountsForStudyArea,
  describeCrashStudyArea,
  withCrashTribalArea,
  type CrashStudyAreaCoverage,
  type CrashStudyBoundary,
} from "@/lib/safety/crash-study-area";
import type { CrashTribalAreaStates } from "@/lib/safety/study-area-states";
import type {
  CrashFetchResult,
  CrashRecord,
  CrashSeverityCompleteness,
  CrashSourceAdapter,
  KeptSourceFileStore,
} from "@/lib/safety/sources/types";
import {
  seriousInjuryAvailability,
  seriousInjuryAvailabilityForRecord,
  type SeriousInjuryEnrichment,
  type SeriousInjuryInputs,
} from "@/lib/safety/serious-injury-availability";
import { enrichSeriousInjuries, seriousInjuryInputsForAdapter } from "@/lib/safety/sources/serious-injury";

/**
 * What a crash figure on the scorecard is made of.
 *
 * `observed:false` is the honest state — either no adapter covers the study
 * area, or the covering adapter's source could not be reached. In that state
 * every count is zero-by-schema and MUST NOT be presented as a measurement;
 * callers key off `observed`, not off the numbers.
 */
export type CrashSummarySourceState = "out-of-coverage" | "source-unavailable";

/**
 * What `crashesPerSquareMile` counts.
 *
 * Sources differ in what they even record, so the density basis has to travel
 * with the number. `injury_and_fatal` is the reportable-crash density planners
 * expect; `fatal_only` is all a fatality census can offer and is roughly two
 * orders of magnitude smaller — comparing the two would be meaningless.
 */
export type CrashDensityBasis = "injury_and_fatal" | "fatal_only" | "none";

export interface CrashSummary {
  /** True only when a source actually answered. The gate for every figure below. */
  observed: boolean;
  /** Registry adapter id when observed; otherwise an explicit no-data state. */
  source: string | CrashSummarySourceState;
  sourceLabel: string;
  attribution: string | null;
  /** What these crashes can express, after any serious-injury join. */
  severityCompleteness: CrashSeverityCompleteness | null;
  /**
   * Whether the source's serious-injury join ran for these crashes. With the
   * source's declared completeness it decides `severeInjuryCrashes` and the
   * sentence about it, through the same function the Safety page uses.
   * Null when nothing was observed; undefined on summaries built before this
   * field existed, which are then read from their source and completeness.
   */
  seriousInjuryEnrichment?: SeriousInjuryEnrichment | null;
  totalFatalCrashes: number;
  totalFatalities: number;
  /** Fatal crashes INVOLVING a pedestrian — not the number of pedestrians killed. */
  pedestrianFatalities: number;
  bicyclistFatalities: number;
  /** null when these crashes do not separate KABCO A (suspected serious injury). */
  severeInjuryCrashes: number | null;
  /** null when the source is fatal-only and therefore never saw an injury crash. */
  totalInjuryCrashes: number | null;
  yearsQueried: number[];
  crashesPerSquareMile: number;
  crashDensityBasis: CrashDensityBasis;
  /**
   * Mappable crashes the source reported WITHOUT any casualty count, so they
   * could not be placed in a severity band at all.
   *
   * Not a rounding error: it is 4.7% of one state's 2025 records statewide and
   * 9.5% in one rural county of it. These crashes are in `reportedTotal` and in
   * no severity tally, which is the honest arrangement — but only if the number
   * is visible, because otherwise the severity counts silently fail to add up to
   * the total and a reader assumes the difference is property damage.
   */
  unclassifiedCrashes: number;
  /**
   * Of those, the crashes whose source does not say that nobody died. Only
   * these can hide a fatal crash: an Iowa crash with only unknown injuries has
   * no severity either, and was not fatal.
   */
  unclassifiedPossiblyFatal: number;
  /** Crashes the source matched, geocoded or not. */
  reportedTotal: number;
  /** Of those, how many carried usable coordinates and could be mapped. */
  mappedTotal: number;
  truncated: boolean;
  /**
   * Mappable crash points from the SAME fetch that produced the counts above.
   * They used to come from a second, independent read, so the map and the
   * scorecard could describe different data.
   */
  points: CrashPointFeature[];
  /** Adapters consulted when nothing covered the study area. */
  checkedSources: string[];
  /** Why the source could not answer, when it could not. */
  unavailableReason: string | null;
  /** Exact source-published cutoff, when the adapter supplied one. */
  publishedCutoff?: import("@/lib/safety/sources/types").CrashPublishedCutoff;
  resourceUpdates?: import("@/lib/safety/sources/types").CrashResourceUpdates;
  /**
   * The state FIPS codes that chose the source, from a place identity the
   * server confirmed. NULL means the run could not establish its state (a drawn
   * or uploaded area, a metro area, a place whose boundary did not match), so
   * only a national source was allowed to answer. Undefined on summaries built
   * before this field existed.
   */
  studyAreaStates?: string[] | null;
  /**
   * Whether the counts are bounded by the study area's polygon or only by its
   * rectangle, and how many crashes the polygon left out. Undefined on
   * summaries built before the boundary check, and when no boundary was passed.
   */
  studyArea?: CrashStudyAreaCoverage;
  /**
   * Richer sources for this study area that could not be reached this run,
   * when a later source in registry order did answer. The figures then come
   * from the source that answered, and the narrative says which one failed.
   */
  unavailableSources?: Array<{ id: string; label: string }>;
  /**
   * The run's `sourceSnapshots.crashes` entry and the safety line of its
   * narrative, built here rather than at the call site.
   *
   * Disclosure travels WITH the figures on purpose: a caller that renders crash
   * numbers cannot forget to say where they came from, or fail to say that they
   * do not exist. `buildCrashSourceSnapshot` / `describeCrashSafety` remain
   * exported so the wording is unit-testable on its own.
   */
  sourceSnapshot: Record<string, unknown>;
  narrativeLine: string;
}

function publicationCutoffNote(crashes: Pick<CrashSummaryCore, "publishedCutoff" | "resourceUpdates">): string {
  const publication = readCrashPublicationEvidence(crashes.publishedCutoff?.publishedThrough, crashes.publishedCutoff?.provenance ?? crashes.resourceUpdates);
  return publication.resourceUpdateNote ? ` ${publication.resourceUpdateNote}` : publication.publishedThrough
    ? ` Source publication cutoff: ${publication.publishedThrough}; provenance is recorded with this run.`
    : " The source supplied no exact publication cutoff; requested and returned years are not substitutes.";
}

/**
 * Says why only a national source was read when the run could not confirm
 * the study area's state. Empty when the state was confirmed, or when the
 * summary predates the field.
 */
function unconfirmedStateNote(crashes: Pick<CrashSummaryCore, "studyAreaStates">): string {
  return crashes.studyAreaStates === null
    ? " The study area's state was not confirmed from a picked place, so only a national crash source was read."
    : "";
}

/** Which area the counts describe, when the run recorded it. Empty otherwise. */
function studyAreaNote(crashes: Pick<CrashSummaryCore, "studyArea" | "truncated">): string {
  return crashes.studyArea ? ` ${describeCrashStudyArea(crashes.studyArea)}` : "";
}

/** A summary before its own disclosure is attached. */
type CrashSummaryCore = Omit<CrashSummary, "sourceSnapshot" | "narrativeLine">;

export type CrashPointSeverityBucket = "fatal" | "severe_injury" | "injury";

export type CrashPointFeature = GeoJSON.Feature<
  GeoJSON.Point,
  {
    kind: "crash_point";
    /** Registry adapter id, so a point always carries its provenance. */
    source: string;
    severityBucket: CrashPointSeverityBucket;
    severityLabel: string;
    collisionYear: number | null;
    /**
     * NULL when the source supplied no count. A fatality census, for instance,
     * records no injury count at all — reporting 0 there would say nobody was
     * hurt in a fatal crash.
     */
    fatalCount: number | null;
    injuryCount: number | null;
    pedestrianInvolved: boolean;
    bicyclistInvolved: boolean;
  }
>;

/**
 * How many recent calendar years the scorecard asks for.
 *
 * Deliberately a window rather than a vintage: national fatality files publish
 * roughly two years in arrears while state files run closer to real time, so a
 * hardcoded year list (the retired implementation pinned 2022/2021/2020) rots
 * into "no crashes found". Adapters clamp this to what they actually hold.
 */
const ANALYSIS_YEAR_WINDOW = 4;

/** Cap on points returned to a single corridor run; truncation is disclosed. */
const ANALYSIS_MAX_RECORDS = 5_000;

export function recentCrashYears(now: Date = new Date()): number[] {
  const mostRecentComplete = now.getUTCFullYear() - 1;
  return Array.from({ length: ANALYSIS_YEAR_WINDOW }, (_, index) => mostRecentComplete - index);
}

function bboxAreaSquareMiles(bbox: StudyAreaBbox): number {
  const latMid = (bbox.minLat + bbox.maxLat) / 2;
  const latDist = Math.abs(bbox.maxLat - bbox.minLat) * 69.0;
  const lonDist = Math.abs(bbox.maxLon - bbox.minLon) * 69.0 * Math.cos((latMid * Math.PI) / 180);
  return Math.max(0.01, latDist * lonDist);
}

function labelForSeverityBucket(severity: CrashPointSeverityBucket): string {
  if (severity === "fatal") return "Fatal";
  if (severity === "severe_injury") return "Severe injury";
  return "Injury";
}

/**
 * Property-damage-only crashes are dropped from the map layer: they are the
 * bulk of any record-level file and would bury the KSI points the layer exists
 * to show. They remain in `reportedTotal`.
 *
 * UNCLASSIFIED crashes are dropped too, and for the opposite reason: this layer
 * paints a severity, and a collision whose casualty counts the source never
 * supplied has none to paint. Plotting it in any of the three colours would
 * assert an outcome nobody reported. They remain in `reportedTotal` and are
 * counted separately in `unclassifiedCrashes`, so the corridor scorecard can say
 * how much of the record it could not classify instead of quietly shrinking.
 */
function toPointFeature(record: CrashRecord, sourceId: string): CrashPointFeature | null {
  if (record.severity === "pdo" || record.severity === "unknown") return null;
  const severityBucket: CrashPointSeverityBucket = record.severity;

  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [record.longitude, record.latitude] },
    properties: {
      kind: "crash_point",
      // Prefer the record's OWN source when it carries one, so a point never
      // inherits a different source's id.
      source: record.sourceId ?? sourceId,
      severityBucket,
      severityLabel: labelForSeverityBucket(severityBucket),
      collisionYear: record.collisionYear,
      fatalCount: record.killedCount,
      injuryCount: record.injuredCount,
      pedestrianInvolved: record.pedestrianInvolved,
      bicyclistInvolved: record.bicyclistInvolved,
    },
  };
}

function emptySummary(
  base: Pick<CrashSummary, "source" | "sourceLabel" | "checkedSources" | "unavailableReason">
): CrashSummaryCore {
  return {
    observed: false,
    attribution: null,
    severityCompleteness: null,
    seriousInjuryEnrichment: null,
    totalFatalCrashes: 0,
    totalFatalities: 0,
    pedestrianFatalities: 0,
    bicyclistFatalities: 0,
    severeInjuryCrashes: null,
    totalInjuryCrashes: null,
    yearsQueried: [],
    crashesPerSquareMile: 0,
    crashDensityBasis: "none",
    unclassifiedCrashes: 0,
    unclassifiedPossiblyFatal: 0,
    reportedTotal: 0,
    mappedTotal: 0,
    truncated: false,
    points: [],
    ...base,
  };
}

export function summarizeCrashFetch(
  adapter: CrashSourceAdapter,
  fetched: CrashFetchResult,
  bbox: StudyAreaBbox,
  requestedYears: number[],
  boundary?: CrashStudyBoundary | null,
  /** Whether the serious-injury join ran on `fetched.records`. Defaults to not run. */
  seriousInjury: SeriousInjuryInputs = seriousInjuryInputsForAdapter(adapter, false)
): CrashSummaryCore {
  // The corridor's own polygon, when it is passed: crashes outside it are left
  // out of every tally and point, and the density divides by its area rather
  // than the rectangle's.
  const clipped = boundary === undefined ? null : clipCrashRecordsToBoundary(fetched.records, bbox, boundary);
  const records = clipped ? clipped.records : fetched.records;
  const counts = clipped
    ? crashCountsForStudyArea(clipped, { ...fetched, retrievedCount: fetched.records.length })
    : null;
  let totalFatalCrashes = 0;
  let totalFatalities = 0;
  let pedestrianFatalities = 0;
  let bicyclistFatalities = 0;
  let severeInjuryCrashes = 0;
  let injuryCrashes = 0;
  let unclassifiedCrashes = 0;
  let unclassifiedPossiblyFatal = 0;

  const points: CrashPointFeature[] = [];

  for (const record of records) {
    // Counted, never silently skipped. These are collisions the source reported
    // and did not classify; leaving them out of every tally would make the
    // scorecard's own numbers unaccountable against `reportedTotal`.
    if (record.severity === "unknown") {
      unclassifiedCrashes += 1;
      if (record.killedCount !== 0) unclassifiedPossiblyFatal += 1;
    }

    if (record.severity === "fatal") {
      totalFatalCrashes += 1;
      // A fatal record has a positive, readable killed count by construction —
      // that is what made it fatal. The floor of 1 is belt-and-braces for a
      // source that flags fatality without a count.
      totalFatalities += Math.max(1, record.killedCount ?? 1);
      if (record.pedestrianInvolved) pedestrianFatalities += 1;
      if (record.bicyclistInvolved) bicyclistFatalities += 1;
    }

    if (record.severity === "severe_injury") severeInjuryCrashes += 1;
    if (record.severity === "severe_injury" || record.severity === "injury") injuryCrashes += 1;

    const point = toPointFeature(record, adapter.id);
    if (point) points.push(point);
  }

  const availability = seriousInjuryAvailability(seriousInjury);
  const fatalOnly = availability.effective === "fatal_only";
  // Crashes that do not separate KABCO A must report null, never 0: "0 serious
  // injuries" and "serious injuries are not distinguishable here" are opposite
  // findings, and the second one is the true one.
  const severeInjury = availability.separable ? severeInjuryCrashes : null;
  const totalInjuryCrashes = fatalOnly ? null : injuryCrashes;

  const polygonArea = clipped?.studyArea.basis === "place_boundary" ? boundaryAreaSquareMiles(boundary?.geometry) : null;
  const area = polygonArea ?? bboxAreaSquareMiles(bbox);
  // The years the source answered for, including years with no crash in the
  // study area. Dividing by only the years that returned a crash raised the
  // annual rate whenever a year was empty: one crash in four years read as one
  // a year.
  const yearsQueried = fetched.yearsQueried ?? fetched.yearsCovered;
  const annualBasis = Math.max(1, yearsQueried.length || requestedYears.length);
  const densityCount = totalInjuryCrashes ?? totalFatalCrashes;

  return {
    observed: true,
    source: adapter.id,
    sourceLabel: adapter.label,
    attribution: adapter.attribution,
    severityCompleteness: availability.effective,
    seriousInjuryEnrichment: availability.enrichment,
    totalFatalCrashes,
    totalFatalities,
    pedestrianFatalities,
    bicyclistFatalities,
    severeInjuryCrashes: severeInjury,
    totalInjuryCrashes,
    yearsQueried,
    crashesPerSquareMile: Math.round((densityCount / annualBasis / area) * 10) / 10,
    crashDensityBasis: fatalOnly ? "fatal_only" : "injury_and_fatal",
    unclassifiedCrashes,
    unclassifiedPossiblyFatal,
    reportedTotal: counts ? counts.reported : fetched.matchedTotal,
    mappedTotal: counts ? counts.mappable : fetched.geocodedTotal,
    truncated: fetched.truncated,
    ...(counts ? { studyArea: counts.studyArea } : {}),
    points,
    checkedSources: [adapter.id],
    unavailableReason: null,
    publishedCutoff: fetched.publishedCutoff,
    resourceUpdates: fetched.resourceUpdates,
  };
}

function withDisclosure(core: CrashSummaryCore): CrashSummary {
  return {
    ...core,
    // The moment the source was read, which is what provenance actually means
    // here — not the moment the surrounding analysis finished assembling.
    sourceSnapshot: buildCrashSourceSnapshot(core, new Date().toISOString()),
    narrativeLine: describeCrashSafety(core),
  };
}

/**
 * The study area a corridor run reads crashes for.
 *
 * `stateFips` is REQUIRED, and null is a real answer: the caller must say
 * whether a confirmed place identity gave it the area's states. The bbox alone
 * never chooses a state source, because the California rectangle contains most
 * of Nevada.
 */
export type CorridorCrashStudyArea = {
  bbox: StudyAreaBbox;
  stateFips: CrashStudyAreaStates;
  /** The corridor's polygon. Crashes outside it are left out. */
  boundary?: CrashStudyBoundary | null;
  /**
   * Set when the corridor is a tribal area: the Census Bureau's state list for
   * it. Recorded with the counts beside which kind of crash file answered. It
   * never chooses the source; `stateFips` does.
   */
  tribalArea?: CrashTribalAreaStates | null;
};

/**
 * Crash figures for a corridor run, from the source its STATE selects.
 *
 * The same rule as a Safety acquisition (`crashSourcesForStudyArea`): a known
 * state gets the richest source that reads every one of its states; an unknown
 * or multi-state area gets only a national source, labeled fatal-only. Every
 * candidate the registry returns serves the whole study area, so there is
 * nothing to merge: the first candidate that answers drives the summary, and
 * a richer candidate that failed first is named in `unavailableSources`.
 */
export async function fetchCrashesForStudyArea(
  area: CorridorCrashStudyArea,
  options: { now?: Date; signal?: AbortSignal; keptFiles?: KeptSourceFileStore } = {}
): Promise<CrashSummary> {
  const { bbox } = area;
  const studyAreaStates = knownStudyAreaStates(area.stateFips);
  // "read_only": the scorecard reports crash figures but never writes crash
  // rows, so it may use sources the `safety_crashes` CHECK domain has not been
  // widened for yet.
  const { candidates, checked } = crashSourcesForStudyArea({ bbox, stateFips: studyAreaStates }, "read_only");

  if (candidates.length === 0) {
    return withDisclosure({
      ...emptySummary({
        source: "out-of-coverage",
        sourceLabel: "No covering crash source",
        checkedSources: checked.map((adapter) => adapter.id),
        unavailableReason: null,
      }),
      studyAreaStates,
    });
  }

  // Richest first. A later candidate is read only when every earlier one failed.
  const failures: Array<{ adapter: CrashSourceAdapter; error: Error }> = [];
  for (const adapter of candidates) {
    const years = recentCrashYears(options.now).filter((year) => year >= adapter.earliestYear);
    try {
      const fetched = await adapter.fetch({
        bbox,
        years,
        maxRecords: ANALYSIS_MAX_RECORDS,
        signal: options.signal,
        keptFiles: options.keptFiles,
      });
      // The same serious-injury join a Safety acquisition runs, over the
      // crashes inside the corridor. Without it CCRS crashes read "serious
      // injury not separable" here and "12 serious-injury crashes" on the
      // Safety page (KI-2026-11-02-046).
      const inArea =
        area.boundary === undefined
          ? fetched.records
          : clipCrashRecordsToBoundary(fetched.records, bbox, area.boundary).records;
      const joined = await enrichSeriousInjuries(adapter, inArea, { signal: options.signal });
      const joinedById = new Map(joined.records.map((record) => [record.externalId, record]));
      const records = fetched.records.map((record) => joinedById.get(record.externalId) ?? record);
      const summary = summarizeCrashFetch(adapter, { ...fetched, records }, bbox, years, area.boundary, joined.seriousInjury);
      // A tribal corridor records the Census state list and whether one
      // state's file answered, so its narrative carries the same sentence a
      // Safety acquisition of the same area does.
      const core: CrashSummaryCore =
        summary.studyArea && area.tribalArea
          ? {
              ...summary,
              studyArea: withCrashTribalArea(summary.studyArea, {
                ...area.tribalArea,
                stateFileUsed: adapter.coversStateFips !== undefined,
              }),
            }
          : summary;
      return withDisclosure({
        ...core,
        studyAreaStates,
        ...(failures.length > 0
          ? { unavailableSources: failures.map(({ adapter: failed }) => ({ id: failed.id, label: failed.label })) }
          : {}),
      });
    } catch (error) {
      failures.push({
        adapter,
        error: error instanceof Error ? error : new Error("Unknown crash source failure"),
      });
    }
  }

  // Every candidate was down. An outage is a state, not a number.
  return withDisclosure({
    ...emptySummary({
      source: "source-unavailable",
      sourceLabel: candidates[0].label,
      checkedSources: candidates.map((adapter) => adapter.id),
      unavailableReason: failures[0]?.error.message ?? "Unknown crash source failure",
    }),
    studyAreaStates,
  });
}

/**
 * The `sourceSnapshots.crashes` entry for a run's metrics.
 *
 * `source` is deliberately OMITTED when nothing was observed. That is not
 * evasion — it is how the existing disclosure seam is wired:
 * `crashEvidenceState()` reads a snapshot with a `state` and no `source` as
 * unavailable, and a token there would make it read the run as measured.
 * The honest identifier still travels, in `state`.
 */
export function buildCrashSourceSnapshot(
  crashes: CrashSummaryCore,
  fetchedAt: string
): Record<string, unknown> {
  const cutoffNote = publicationCutoffNote(crashes);
  const publication = readCrashPublicationEvidence(crashes.publishedCutoff?.publishedThrough, crashes.publishedCutoff?.provenance ?? crashes.resourceUpdates);
  const shared = {
    state: crashes.source,
    label: crashes.sourceLabel,
    attribution: crashes.attribution,
    yearsQueried: crashes.yearsQueried,
    fetchedAt,
    ...(publication.publishedThrough
      ? {
          publishedThrough: publication.publishedThrough,
          publishedThroughProvenance: publication.provenance,
        }
      : { publishedThroughNote: "The source supplied no exact publication cutoff." }),
    ...(publication.resourceUpdateNote ? { resourceUpdateNote: publication.resourceUpdateNote, sourceResourceUpdates: publication.provenance } : {}),
  };

  if (!crashes.observed) {
    // Defensive: a summary can reach here from a persisted run or a partially
    // shaped caller, and a snapshot builder must never be the thing that fails
    // an analysis.
    const checked = Array.isArray(crashes.checkedSources) ? crashes.checkedSources : [];
    return {
      ...shared,
      note:
        crashes.source === "out-of-coverage"
          ? `No crash source covers this study area. Checked: ${
              checked.join(", ") || "none registered"
            }. Crash metrics are not available for this run and were not estimated.`
          : `${crashes.sourceLabel} could not be reached${
              crashes.unavailableReason ? ` (${crashes.unavailableReason})` : ""
            }. Crash metrics are not available for this run and were not estimated.`,
      checkedSources: checked,
    };
  }

  const severityNote =
    (crashes.severityCompleteness === "fatal_only"
      ? " Fatal crashes only: this source records no injury or property-damage crashes, so injury figures are unavailable rather than zero."
      : "") + ` ${crashSeriousInjury(crashes).statement}`;

  const ungeocoded = Math.max(0, crashes.reportedTotal - crashes.mappedTotal);
  const mappingNote =
    ungeocoded > 0
      ? ` ${crashes.reportedTotal.toLocaleString("en-US")} crashes matched, ${crashes.mappedTotal.toLocaleString("en-US")} carried coordinates and are mappable.`
      : "";

  // Say the number, or the severity counts quietly fail to add up to the total
  // and a reader fills the gap in with "property damage".
  const unclassifiedNote =
    !crashes.truncated && crashes.unclassifiedCrashes > 0
      ? ` ${crashes.unclassifiedCrashes.toLocaleString("en-US")} of the mapped crashes carry no casualty count from the source and are not classified by severity. They are counted in the total and in no severity band.`
      : "";

  const truncationNote = crashes.truncated
    ? ` The record extract reached OpenPlan's analysis cap. Severity totals and density derived from that partial extract are incomplete and are withheld from the narrative and safety score.`
    : "";

  const unavailable = crashes.unavailableSources ?? [];
  const unavailableNote =
    unavailable.length > 0
      ? ` ${unavailable.map((s) => s.label).join(" and ")} could not be reached this run, so these figures come from ${crashes.sourceLabel}.`
      : "";
  const stateNote = unconfirmedStateNote(crashes);
  const areaNote = studyAreaNote(crashes);

  return {
    ...shared,
    source: crashes.source,
    severityCompleteness: crashes.severityCompleteness,
    seriousInjuryEnrichment: crashes.seriousInjuryEnrichment,
    crashDensityBasis: crashes.crashDensityBasis,
    reportedTotal: crashes.reportedTotal,
    mappedTotal: crashes.mappedTotal,
    truncated: crashes.truncated,
    ...(crashes.studyAreaStates !== undefined ? { studyAreaStates: crashes.studyAreaStates } : {}),
    ...(unavailable.length > 0 ? { unavailableSources: unavailable } : {}),
    ...(crashes.studyArea ? { studyArea: crashes.studyArea } : {}),
    unclassifiedCrashes: crashes.unclassifiedCrashes,
    unclassifiedPossiblyFatal: crashes.unclassifiedPossiblyFatal,
    note: `Observed crash records from ${crashes.sourceLabel}.${areaNote}${cutoffNote}${severityNote}${mappingNote}${unclassifiedNote}${truncationNote}${unavailableNote}${stateNote}`,
  };
}

/**
 * The serious-injury statement for an observed summary. Read back from the
 * summary's own fields, so a summary built before `seriousInjuryEnrichment`
 * existed is described from its source and recorded completeness.
 */
function crashSeriousInjury(crashes: CrashSummaryCore) {
  return seriousInjuryAvailabilityForRecord({
    sourceId: crashes.source,
    severityCompleteness: crashes.severityCompleteness,
    enrichment: crashes.seriousInjuryEnrichment,
  });
}

/** The safety line of the deterministic corridor narrative. */
export function describeCrashSafety(crashes: CrashSummaryCore): string {
  if (!crashes.observed) {
    const reason =
      crashes.source === "out-of-coverage"
        ? "no crash source covers this study area"
        : `${crashes.sourceLabel} could not be reached`;
    return `**Safety:** Crash data is not available for this study area (${reason}). No crash figures were estimated, and the safety score below is therefore not supported by observed crash data.`;
  }

  if (crashes.truncated) {
    return (
      `**Safety (${crashes.yearsQueried.length > 0 ? crashes.yearsQueried.join(", ") : "requested years"}, ${crashes.sourceLabel}):** ` +
      `${crashes.reportedTotal.toLocaleString("en-US")} crashes matched the study area, but the record extract reached OpenPlan's analysis cap. ` +
      "Severity totals, crash density, and the safety score are withheld because the extract is incomplete." +
      studyAreaNote(crashes)
    );
  }

  const yearsStr =
    crashes.yearsQueried.length > 0 ? crashes.yearsQueried.join(", ") : "no years with matching records";
  const densityLabel =
    crashes.crashDensityBasis === "fatal_only" ? "Fatal crash density" : "Reportable crash density";

  // A richer source that failed means these figures come from a thinner one.
  // Say which, so a fatal-only count is not read as the state's full record.
  const unavailable = crashes.unavailableSources ?? [];
  const unavailableNote =
    unavailable.length > 0
      ? ` ${unavailable.map((s) => s.label).join(" and ")} could not be reached this run, so these figures come from ${crashes.sourceLabel}.`
      : "";
  const stateNote = unconfirmedStateNote(crashes);

  // The unclassified share belongs in the deterministic narrative, not only in
  // the snapshot: this line is what the AI narrative and the report read, and a
  // severity breakdown that does not account for every reported crash invites
  // the reader to assume the remainder was minor.
  const unclassifiedNote =
    crashes.unclassifiedCrashes > 0
      ? ` ${crashes.unclassifiedCrashes} mapped crashes carry no casualty count from the source and are not classified by severity.`
      : "";
  const cutoffNote = publicationCutoffNote(crashes);

  // The injury count belongs in this line for the same reason: the Planner
  // Agent reads it, and without the count it told a planner that injury
  // crashes were not recorded when the run held them (2026-10-11). A
  // fatal-only source never saw an injury crash, so it says nothing here.
  const injuryNote =
    crashes.totalInjuryCrashes === null
      ? ""
      : ` ${crashes.totalInjuryCrashes} non-fatal injury crashes` +
        (crashes.severeInjuryCrashes === null ? "" : ` (${crashes.severeInjuryCrashes} with a suspected serious injury)`) +
        ` of ${crashes.reportedTotal.toLocaleString("en-US")} crashes reported.`;

  return (
    `**Safety (${yearsStr}, ${crashes.sourceLabel}):** ${crashes.totalFatalCrashes} fatal crashes, ` +
    `${crashes.totalFatalities} fatalities (${crashes.pedestrianFatalities} involving a pedestrian, ` +
    `${crashes.bicyclistFatalities} involving a bicyclist).${injuryNote} ${crashSeriousInjury(crashes).statement} ${densityLabel}: ` +
    `${densityFigure(crashes.crashesPerSquareMile, crashes.totalInjuryCrashes ?? crashes.totalFatalCrashes)}/sq mi/yr.${studyAreaNote(crashes)}${cutoffNote}${unclassifiedNote}${unavailableNote}${stateNote}`
  );
}
