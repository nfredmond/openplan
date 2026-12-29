"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inWords } from "@/lib/text/words";
import Link from "next/link";
import type mapboxgl from "mapbox-gl";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { StudyAreaPicker } from "@/components/models/study-area-picker";
// The BACKGROUND PICKER IS THE PORTAL LANE'S, IMPORTED, NOT COPIED. It holds no
// style ids, takes resolved choices, and renders nothing when a deployment
// offers fewer than two — all of which is exactly what this surface needs. Its
// name says "public" because the portal is where it was first mounted; nothing
// in it is portal-specific, and a second copy under a safety-shaped name would
// be the thirteenth hardcoded style list this product is trying to stop having.
// The LAYER picker beside it is not reused: it takes a campaign's published
// context layers, which this surface has none of. The WORKSPACE layer catalog
// is a different thing and it now has a panel here — see
// `SafetyWorkspaceLayersPanel`, and the note on `useWorkspaceGisMapBinding`
// below for why it stopped being the shell's job.
import { PublicBasemapPicker } from "@/components/engagement/public-map-picker-basemap";
import type { PublicBasemapChoice, PublicBasemapId } from "@/lib/cartographic/basemaps";
import {
  CRASH_SEVERITY_COLOR,
  CRASH_SEVERITY_LEGEND_ORDER,
} from "@/lib/cartographic/crash-severity-palette";
import { parseCorridorText, summarizeCorridorText, type StudyAreaOrigin } from "@/lib/models/study-area";
import {
  crashAreaBasisLabel,
  describeCrashStudyArea,
  readCrashStudyAreaCoverage,
} from "@/lib/safety/crash-study-area";
import { ccrsCountyCodeFromGeoid } from "@/lib/safety/county-code";
import {
  CRASH_ANALYSIS_YEAR_WINDOW,
  CRASH_YEAR_WINDOW_CHOICES,
  recentCrashYears,
} from "@/lib/safety/crash-years";
import { describeCrashPublicationEvidence } from "@/lib/safety/publication-evidence";
// The KSI composition and the "can this source express it" test, both from
// their single declarations. Writing `fatal + severe_injury` here again is how a
// measure ends up defined in three files and changed in one.
import { CRASH_KSI_SEVERITIES } from "@/lib/safety/vocabulary";
import { SAFETY_KSI_COVERAGE_UNAVAILABLE } from "@/lib/safety/crash-evidence";
import {
  separatesSeriousInjuries,
  seriousInjuryAvailabilityForRecord,
} from "@/lib/safety/serious-injury-availability";
import { placeBoundaryResponseSchema, type PlaceBoundaryResponse } from "@/lib/api/place-geographies";
import { SafetyCrashMap, safetyWorkspaceGisAnchorLayerId } from "./safety-crash-map";
import { SafetyWorkspaceLayersPanel } from "./safety-workspace-layers-panel";
import { SafetyLayerDeepLink } from "./safety-layer-deep-link";
import { SafetyMapFillsSurface } from "./safety-map-fills-surface";
import { MapViewFiles } from "@/components/cartographic/map-view-files";
import { mapViewCamera } from "@/lib/cartographic/map-view";
import { useWorkspaceGisMapBinding } from "@/components/cartographic/use-workspace-gis-map-binding";
import { useAerialOrthoMapBinding } from "@/components/cartographic/use-aerial-ortho-map-binding";
import type { FitInstruction } from "@/lib/cartographic/geometry-bbox";
import { useTheme } from "@/components/theme-provider";
import { CrashPeriodReview } from "./crash-period-review";
import { CrashExportButton } from "./crash-export-button";
import { SeriousInjuryCaveat } from "./serious-injury-caveat";
import {
  COVERAGE_STATE_COPY,
  CRASH_RETRIEVAL_TIME_LIMIT_SECONDS,
  CRASH_STORE_NEEDS_WRITE_ACCESS,
  crashAcquisitionHasResult,
  describeCrashRetrievalFailure,
  readFailedCrashSourceYears,
  SEVERITY_LABELS,
  type CrashSourceYearNotRead,
  type SafetyCrashCollection,
  type SafetyCrashFeature,
  type SafetyCrashQueryResponse,
  type SafetyIngestHistoryEntry,
  type SafetyIngestSummary,
  type SafetyLiveCrashRead,
  type SafetyProjectOption,
} from "@/lib/safety/client-types";
import { useFocusReturn } from "@/lib/ui/use-focus-return";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  describeGeocodingShortfall,
  describeUngeocodedCountyOption,
  SAFETY_CRASH_DATA_CAVEAT,
  SAFETY_LIVE_READ_CAVEAT,
  SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT,
} from "@/lib/safety/caveats";
import {
  CRASH_FILTER_DEFAULTS,
  CRASH_FILTER_FACETS,
  crashFeatureMatchesFilters,
  crashFilterSearchParams,
  describeCrashDimensions,
  facetValues,
  type CrashFilterSelection,
} from "@/lib/safety/crash-filters";
import { CrashFilterPanel, type CrashFacetCounts } from "./crash-filter-panel";
import { SafetyPrintableStreetContext } from "./safety-printable-street-context";
import { HighInjuryNetworkPanel, type HighInjuryNetworkReportTarget } from "./high-injury-network-panel";
import { HIGH_INJURY_NETWORK_COLOR, highInjuryNetworkFeatureCollection, unbrokenGeometry } from "@/lib/safety/high-injury-network";
import { describeMissingRoadName } from "@/lib/safety/road-context";
import { fitInstructionFromGeometry } from "@/lib/cartographic/geometry-bbox";

const NOTHING_MATCHES = "Nothing matches these filters in this area, so there is nothing to export.";
const PROJECT_HAS_NO_AREA = "This project has no study area yet. Set it on the project first, or choose No project.";

function CutoffProvenanceLink({
  provenance,
  short = false,
}: {
  provenance: Record<string, unknown> | null | undefined;
  short?: boolean;
}) {
  const sourceUrl = typeof provenance?.sourceUrl === "string" ? provenance.sourceUrl : null;
  const label = typeof provenance?.label === "string" ? provenance.label : "Source publication metadata";
  if (!sourceUrl) return null;
  return <> <a className="underline" href={sourceUrl} target="_blank" rel="noreferrer">{short ? "publication source" : label}</a>.</>;
}

/**
 * Keep only the LIVE crash points that match the current filters.
 *
 * Stored crashes are filtered by the query route in Postgres; a live read never
 * reaches Postgres, so the same filters have to be applied here or the controls
 * would be dead for exactly the planners the live lane exists for.
 *
 * WHAT THIS USED TO BE, AND WHY IT IS NOW ONE LINE. It was a hand-written set of
 * predicates whose own comment said they were "written to mirror" the route's.
 * That is a convention, and a convention only written down has already been
 * violated somewhere — a facet added to the route and not here is a filter that
 * silently answers differently depending on whether the planner acquired the
 * data or read it live. Both lanes now walk the single declaration in
 * `crash-filters.ts`, and `src/test/one-crash-filter-definition.test.ts` drives
 * both interpreters over the same corpus and asserts they select the same rows.
 */
function filterLiveCrashFeatures(
  features: SafetyCrashFeature[],
  filters: CrashFilterSelection
): SafetyCrashFeature[] {
  return features.filter((feature) => crashFeatureMatchesFilters(feature.properties, filters));
}

/** Only a live read has all its points in the browser. */
function countFacetValues(features: SafetyCrashFeature[]): CrashFacetCounts {
  const counts: CrashFacetCounts = {};
  for (const facet of CRASH_FILTER_FACETS) {
    const bucket: Record<string, number> = {};
    for (const value of facetValues(facet)) bucket[value] = 0;
    for (const feature of features) {
      const properties = feature.properties as unknown as Record<string, unknown>;
      if (facet.kind === "in") {
        const value = properties[facet.property];
        if (typeof value === "string" && value in bucket) bucket[value] += 1;
      } else {
        for (const option of facet.options) {
          if (properties[option.property] === true) bucket[option.value] += 1;
        }
      }
    }
    counts[facet.id] = bucket;
  }
  return counts;
}

/**
 * Split the years a live read ASKED FOR into the ones that came back with
 * records and the ones that came back with none.
 *
 * WHY THIS IS NOT COSMETIC. A crash source is not obliged to hold every year in
 * the rolling window, and a fatality census in particular publishes its annual
 * file well after the year ends — so a four-year window routinely returns two
 * years of records. The banner then shows one number, and a planner sizing a
 * safety problem reads it as four years of crashes when it is two. Halving a
 * study area's apparent crash burden is not a rounding error in a document that
 * competes for safety funding.
 *
 * The disclosure that was here could not say this: it fired only when the source
 * reported crashes AND no year carried a mappable record, which is very nearly
 * unreachable. The common case — some years answered, some did not — went
 * entirely unstated. This is the same defect class as the branch nothing can
 * satisfy, one level down.
 *
 * WHAT IT DELIBERATELY DOES NOT SAY IS *WHY* A YEAR IS SILENT. Nothing in the
 * adapter contract can distinguish "no crashes were reported", "records came
 * back but none could be mapped", and "this year is not published yet" — so the
 * copy names all three and asserts none. Guessing would turn an unpublished year
 * into a finding that the roads were safe.
 *
 * Jurisdiction- and source-neutral: it compares two lists of integers.
 */
export function splitLiveReadYears(
  yearsRequested: number[],
  yearsCovered: number[],
  /** Years whose file could not be read. The source did not answer for them at all. */
  yearsNotRead: CrashSourceYearNotRead[] = []
): { answered: number[]; silent: number[] } {
  const covered = new Set(yearsCovered);
  const notRead = new Set(yearsNotRead.map((entry) => entry.year));
  return {
    answered: yearsRequested.filter((year) => covered.has(year)),
    silent: yearsRequested.filter((year) => !covered.has(year) && !notRead.has(year)),
  };
}

/**
 * Which requested years came back empty, said beside the counts they qualify.
 * One wording for a live read and a stored acquisition.
 */
function SilentYearsNote({ years }: { years: { answered: number[]; silent: number[] } }) {
  if (years.silent.length === 0) return null;
  return (
    <p className="text-muted-foreground">
      {years.answered.length > 0
        ? `Records came back for ${years.answered.join(", ")}, and the counts above cover only ${years.answered.length === 1 ? "that year" : "those years"}. `
        : "No records came back for any year requested. "}
      {`The source returned nothing for ${years.silent.join(", ")}. That may mean no qualifying crashes were reported, that none could be mapped, or that the source has not published ${years.silent.length === 1 ? "that year" : "those years"} yet. It is not evidence that no crashes occurred.`}
    </p>
  );
}

/**
 * Years whose source file could not be read, said beside the counts they are
 * missing from, with the reason the source's receipt recorded. Read from the
 * acquisition's file receipts, so it is the same after a reload as right
 * after the retrieval.
 */
function YearsNotReadNote({
  years,
  onRetry,
  retrying,
  canRetry,
}: {
  years: CrashSourceYearNotRead[];
  /** Null when a newer attempt's own message already carries the retry. */
  onRetry: (() => void) | null;
  retrying: boolean;
  canRetry: boolean;
}) {
  if (years.length === 0) return null;
  const list = years.map((entry) => entry.year);
  const reasons = [...new Set(years.map((entry) => entry.reason).filter((reason) => reason !== null))];
  return (
    <div role="alert" data-testid="safety-years-not-read" className="flex flex-col items-start gap-2">
      <p className="font-medium text-destructive">
        {list.length === 1
          ? `The file for ${list[0]} could not be read, so ${list[0]} is not in these counts.`
          : `The files for ${list.join(", ")} could not be read, so those years are not in these counts.`}
      </p>
      {reasons.length === 0 ? null : (
        <p className="break-words text-muted-foreground">
          {reasons.length === 1
            ? `Reason: ${reasons[0]}.`
            : `${years.filter((entry) => entry.reason !== null).map((entry) => `${entry.year}: ${entry.reason}`).join("; ")}.`}
        </p>
      )}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying || !canRetry}
          className="rounded-md border px-3 py-1.5 text-xs font-semibold"
        >
          {retrying ? "Trying again…" : "Try again"}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A casualty count, or the honest absence of one.
 *
 * The one string this must never produce is "0" for a count the source did not
 * supply. A detail card saying nobody was killed in a collision whose outcome
 * was never recorded is the most consequential thing this page could get wrong,
 * and it is what the product did until the `unknown` severity band existed.
 */
function describeCasualty(value: number | null): string {
  return value === null ? "not reported" : value.toLocaleString("en-US");
}

function describeTractMetric(
  label: string,
  value: number | null,
  areaMedian: number | null
): string {
  if (value === null) return `${label} not available`;
  if (areaMedian === null) return `${label} ${value.toFixed(1)}%`;
  const comparison = value > areaMedian ? "above" : value < areaMedian ? "below" : "at";
  return `${label} ${value.toFixed(1)}% (${comparison} area median ${areaMedian.toFixed(1)}%)`;
}

/**
 * WHAT THE COLOURS ON THE MAP MEAN.
 *
 * The dots are painted from `CRASH_SEVERITY_COLOR` and this reads the same
 * constant, so a band added to the vocabulary cannot be painted on the map and
 * missing from the key. `unknown` is in the list on purpose: those points ARE
 * drawn, and a painted dot with no key entry leaves a reader guessing which rung
 * it belongs to — which for that band is the exact wrong guess, since it is not
 * a rung at all.
 *
 * It renders in two places and only ever one at a time: docked over the map from
 * `lg` up, and as a plain row at the top of the column below that. Measured at
 * 390×844, the docked version wrapped to three lines and covered a third of a
 * 256px-tall map — and the label it wraps on is the one that must not be
 * shortened ("Not classified — no casualty count reported" is a disclosure, not
 * a caption). Moving it rather than truncating it keeps both the map and the
 * sentence intact.
 */
function CrashSeverityKey({ className, showNetwork = false }: { className: string; showNetwork?: boolean }) {
  return (
    <div className={className} data-testid="safety-severity-key">
      {CRASH_SEVERITY_LEGEND_ORDER.map((severity) => (
        <span key={severity} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: CRASH_SEVERITY_COLOR[severity] }}
          />
          {SEVERITY_LABELS[severity]}
        </span>
      ))}
      {/* The network layer is drawn only while it is on and holds a segment,
          and its key entry follows it (D7). */}
      {showNetwork ? (
        <span className="flex items-center gap-1.5" data-testid="safety-hin-key">
          <span
            aria-hidden="true"
            className="inline-block h-1 w-4 shrink-0 rounded-full"
            style={{ backgroundColor: HIGH_INJURY_NETWORK_COLOR }}
          />
          High-injury network
        </span>
      ) : null}
    </div>
  );
}

/** One labelled fact on the collision card. Muted styling marks an absence. */
function CrashDetailLine({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={muted ? "italic text-muted-foreground" : ""}>{value}</dd>
    </div>
  );
}

/**
 * The area this page opens on, already resolved on the server.
 *
 * It is the flattened result of `resolveStudyArea` — the app's one statement of
 * study-area precedence — rather than a single owner's geography, because this
 * page can now be opened FOR a project (`/safety?projectId=…`) whose corridor is
 * a fraction of the workspace's county. `origin` is what makes the difference
 * visible: without it the picker would show a boundary with no account of why
 * that boundary and not the other one.
 *
 * The full `ResolvedStudyArea` is not passed as-is because its `geometry` is the
 * same polygon `corridorText` already carries, and a county boundary can be
 * megabytes on the wire.
 */
export type SafetyStudyAreaSeed = {
  /** The boundary, serialized — what the controlled picker takes. */
  corridorText: string;
  /** The resolved place identity, when the area has one. Null for a drawn area. */
  place: PlaceBoundaryResponse | null;
  /** The place's own name, when it has one. */
  label: string | null;
  origin: StudyAreaOrigin;
  originLabel: string | null;
};

/** Largest drawn boundary sent with a retrieval, below the route's body limit. */
const DRAWN_BOUNDARY_MAX_CHARS = 200_000;

// The Imports list says how each attempt ended in words, not the stored value.
const IMPORT_STATUS_LABELS: Record<string, string> = {
  ready: "Retrieved",
  no_coverage: "No source covers it",
  failed: "Failed",
  fetching: "Not finished",
};

const EMPTY_STUDY_AREA_SEED: SafetyStudyAreaSeed = {
  corridorText: "",
  place: null,
  label: null,
  origin: "none",
  originLabel: null,
};

type SafetyWorkspaceProps = {
  actorId?: string;
  workspaceId: string;
  /**
   * reports.write. Without it, retrieval is not offered: every registered
   * crash source is stored, so the route would refuse.
   */
  canWriteReports: boolean;
  latestIngest: SafetyIngestSummary | null;
  /** The same area's newest successful retrieval, sent when the newest attempt failed. */
  lastGoodIngest?: SafetyIngestSummary | null;
  /** The workspace clock, for the dates on a failed retrieval. */
  calendar?: WorkspaceCalendar | null;
  /** Failed history or current-area reads withhold an unverified map fallback. */
  ingestsReadFailed?: boolean;
  /** Identify a failed current-area lookup without mislabeling readable history. */
  currentIngestReadFailed?: boolean;
  /**
   * Where the picker STARTS, resolved on the server. Absent (or `origin: "none"`)
   * keeps the original behavior: nothing is preselected and nothing is fetched
   * until the user picks a study area.
   */
  studyArea?: SafetyStudyAreaSeed;
  /**
   * The project `/safety?projectId=…` was opened for, whether or not its area is
   * the one above — a project with no study area of its own is still the project
   * this visit is about, and the acquisition should still attach to it.
   */
  openedForProject?: { id: string; name: string | null } | null;
  /** Workspace projects for the attach-on-ingest selector. */
  projects?: SafetyProjectOption[];
  /** Recent acquisitions, newest first, with their project links. */
  ingestHistory?: SafetyIngestHistoryEntry[];
  /** Existing reports for the active project that can receive this pull. */
  projectReports?: Array<{ id: string; title: string; supportsSafetyComparison?: boolean; safetyActionPlan?: HighInjuryNetworkReportTarget["safetyActionPlan"] }>;
  /**
   * The map backgrounds this deployment offers, resolved on the server by
   * `resolvePublicBasemapConfig` — the same registry and the same operator
   * setting the public portal reads. Empty means no usable map key, in which
   * case the map component draws its own "no map key" notice and no picker is
   * offered for a map that is not there.
   */
  basemapChoices?: readonly PublicBasemapChoice[];
  defaultBasemapId?: PublicBasemapId | null;
};

/**
 * The rough ground area of a recorded extent, in square kilometres.
 *
 * Equirectangular, and that is honest enough for "is this my corridor or my
 * county" — the question this answers. It is deliberately prefixed with ≈
 * wherever it is rendered, and it is never presented as a measurement of the
 * area a planner drew: it is the box the pull used.
 */
function describeExtentKm2(scope: {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}): string {
  const midLat = ((scope.minLat + scope.maxLat) / 2) * (Math.PI / 180);
  const kmPerDegreeLat = 110.574;
  const kmPerDegreeLon = 111.32 * Math.cos(midLat);
  const km2 =
    Math.abs(scope.maxLat - scope.minLat) *
    kmPerDegreeLat *
    Math.abs(scope.maxLon - scope.minLon) *
    kmPerDegreeLon;
  return km2 >= 10 ? Math.round(km2).toLocaleString("en-US") : km2.toFixed(1);
}

export function SafetyWorkspace({
  actorId,
  workspaceId,
  canWriteReports,
  latestIngest,
  lastGoodIngest = null,
  calendar = null,
  ingestsReadFailed = false,
  currentIngestReadFailed = false,
  studyArea = EMPTY_STUDY_AREA_SEED,
  openedForProject = null,
  projects = [],
  ingestHistory = [],
  projectReports = [],
  basemapChoices = [],
  defaultBasemapId = null,
}: SafetyWorkspaceProps) {
  // The study area is still the user's to choose. Inheriting one only changes
  // where the picker STARTS — no place is ever invented here, and clearing the
  // area clears it fully.
  const [corridorText, setCorridorText] = useState(studyArea.corridorText);
  const [place, setPlace] = useState<PlaceBoundaryResponse | null>(studyArea.place);
  // An attempt that failed or never finished is never the acquisition on
  // screen: its zero counts describe nothing. It is kept apart, and only what
  // happened to it is shown.
  const newestHasResult = !latestIngest || crashAcquisitionHasResult(latestIngest.status);
  const [ingest, setIngest] = useState<SafetyIngestSummary | null>(
    newestHasResult ? latestIngest : lastGoodIngest
  );
  const [failedAttempt, setFailedAttempt] = useState<SafetyIngestSummary | null>(
    latestIngest?.status === "failed" ? latestIngest : null
  );
  // A row still marked as running: this visit's page load found it that way.
  // The host stops a retrieval at its time limit without marking the row, and
  // a colleague's retrieval looks the same while it runs.
  const [unfinishedAttempt, setUnfinishedAttempt] = useState<SafetyIngestSummary | null>(
    !newestHasResult && latestIngest?.status !== "failed" ? latestIngest : null
  );
  // Try again is offered once the row is older than the route may run. Kept
  // by id and set from a timer, so the server and first browser render agree.
  const [overdueAttemptId, setOverdueAttemptId] = useState<string | null>(null);
  useEffect(() => {
    if (!unfinishedAttempt) return;
    const limitMs = CRASH_RETRIEVAL_TIME_LIMIT_SECONDS * 1000;
    const remaining = Date.parse(unfinishedAttempt.createdAt) + limitMs - Date.now();
    const timer = window.setTimeout(
      () => setOverdueAttemptId(unfinishedAttempt.id),
      Number.isFinite(remaining) ? Math.min(Math.max(remaining, 0), limitMs) : 0
    );
    return () => window.clearTimeout(timer);
  }, [unfinishedAttempt]);
  const unfinishedIsOverdue = Boolean(unfinishedAttempt) && overdueAttemptId === unfinishedAttempt?.id;
  // Nothing stored to read for this area: its only attempt gave no result.
  const onlyAttemptHasNoResult = Boolean(failedAttempt || unfinishedAttempt) && !ingest;
  const [history, setHistory] = useState<SafetyIngestHistoryEntry[]>(ingestHistory);
  // Optional project the NEXT acquisition is attached to. "" = unattached.
  // A project named in the URL is context; a prior acquisition is history and
  // must never silently reattach a new, possibly different study area.
  const [projectId, setProjectId] = useState(() => {
    const offered = (candidate: string) =>
      Boolean(candidate) && projects.some((project) => project.id === candidate);
    if (openedForProject && offered(openedForProject.id)) return openedForProject.id;
    return "";
  });
  const [response, setResponse] = useState<SafetyCrashQueryResponse | null>(null);
  const previousCorridorTextRef = useRef(corridorText);
  /**
   * Crashes read live from a source this workspace may not store.
   *
   * Held separately from `ingest` because it is a different fact: nothing was
   * acquired, nothing is in `safety_crashes`, and nothing will survive this
   * visit. Merging it into the ingest summary would make the coverage banner
   * claim a stored record that does not exist.
   */
  const [liveRead, setLiveRead] = useState<SafetyLiveCrashRead | null>(null);
  // One selection object, shared by the query route and the live predicate.
  // Opens with property-damage-only withheld — see `CRASH_FILTER_DEFAULTS` for
  // the planner's reason and for why that default could not ship before the
  // `unknown` severity band existed.
  const [filters, setFilters] = useState<CrashFilterSelection>(CRASH_FILTER_DEFAULTS);
  /** The collision whose detail card is open, by feature id. */
  const [selectedCrashId, setSelectedCrashId] = useState<string | null>(null);
  // The panel's three groups (October 10, 2026 overhaul): what the crashes
  // say, which layers draw under them, and what was imported. Every caveat
  // lives in the default group, so none can be hidden behind a closed tab.
  const [panelTab, setPanelTab] = useState<"crashes" | "layers" | "history">("crashes");
  // A collision clicked on the map is read in the Crashes group.
  useEffect(() => {
    if (selectedCrashId) setPanelTab("crashes");
  }, [selectedCrashId]);
  const [loading, setLoading] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [ingestElapsedSeconds, setIngestElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retrievalHeader, returnFocus] = useFocusReturn<HTMLElement>();
  useEffect(() => {
    if (!ingesting) {
      setIngestElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(
      () => setIngestElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1_000,
    );
    return () => window.clearInterval(timer);
  }, [ingesting]);
  // Which background the map is drawn on. The picker renders nothing when the
  // deployment offers fewer than two, and this still resolves to something the
  // map can load — a map with no background is a grey rectangle.
  const [basemapId, setBasemapId] = useState<PublicBasemapId | null>(defaultBasemapId);
  const selectedBasemap =
    basemapChoices.find((choice) => choice.id === (basemapId ?? defaultBasemapId)) ??
    basemapChoices[0] ??
    null;

  /**
   * ═══ THE AGENCY'S OWN LAYERS, ON THE MAP THE PLANNER IS READING ═══
   *
   * Until 2026-08-13 this page carried TWO Mapbox instances. Safety drew the
   * crash map below, and the shell drew its cartographic backdrop behind the
   * whole page; the shell's layers panel and legend docked at the right edge and
   * drove the backdrop. Measured at 1600×900: a 1600×900 backdrop at (0,0)
   * behind an opaque panel, a 558×457 crash map at (305,350) in front of it, and
   * a 240×458 layers panel at x=1344 that governed the first and not the second.
   * Ticking a layer fetched it, painted it, and showed the planner nothing.
   *
   * `/safety` is now in `MAP_OWNING_ROUTES`, so the backdrop suppresses itself
   * and the shell's dock does not mount. This is what replaces it: the SAME hook
   * the backdrop and Corridor Analysis use, pointed at the crash map. The
   * catalog read, the viewport windowing, the retry bookkeeping and — the part
   * that matters most — the coverage notes come with it, rather than being
   * reimplemented here slightly differently. This repository's recorded rule is
   * that the second caller of a capability living inside the first will get it
   * wrong; this is the third caller, and it is why the capability was extracted.
   *
   * `theme` is the BASEMAP's, not the chrome's, and the registry answers it
   * directly: `PublicBasemapChoice.dark` exists precisely because "shapes drawn
   * on top are coloured against this background" is a question the caller has to
   * ask. A satellite background is dark whatever the app palette is doing, so
   * reading the app theme here would put dark casing on dark imagery for any
   * planner working in light mode over aerials. The app theme is the fallback
   * only for a deployment that offers no basemaps at all, where the map draws
   * its own "no map key" notice and nothing is painted anyway.
   */
  const crashMapRef = useRef<mapboxgl.Map | null>(null);
  const mapStageRef = useRef<HTMLDivElement>(null);
  const [crashMapReady, setCrashMapReady] = useState(false);
  /**
   * The crash map has finished building (or has been torn down).
   *
   * The ref is what the binding hook reads from inside its effects; the state is
   * what re-runs them. Both are needed and they are not redundant: a ref alone
   * would never wake the hook, and state alone would make every effect that
   * touches the map re-subscribe on each render.
   */
  const handleMapReady = useCallback((map: mapboxgl.Map | null) => {
    crashMapRef.current = map;
    setCrashMapReady(Boolean(map));
  }, []);
  const { resolvedTheme } = useTheme();
  const basemapInk: "light" | "dark" = selectedBasemap
    ? selectedBasemap.dark
      ? "dark"
      : "light"
    : resolvedTheme === "dark"
      ? "dark"
      : "light";

  const { catalog } = useWorkspaceGisMapBinding({
    mapRef: crashMapRef,
    ready: crashMapReady,
    // Not before the map has a workspace to ask about: a catalog read for a
    // missing id is a request that can only fail.
    enabled: Boolean(workspaceId) && (crashMapReady || panelTab === "layers"),
    workspaceId,
    theme: basemapInk,
    resolveAnchorLayerId: safetyWorkspaceGisAnchorLayerId,
  });
  useAerialOrthoMapBinding({
    mapRef: crashMapRef,
    ready: crashMapReady,
    enabled: crashMapReady && Boolean(workspaceId),
    resolveAnchorLayerId: (map) => safetyWorkspaceGisAnchorLayerId(map),
  });

  /**
   * Where a "Show on the map" link asked the camera to go, pending application.
   *
   * Held as state rather than pushed at the map directly because the map is a
   * child: this is the request, the child acts on it, and `onFocusApplied`
   * clears it. Nulling it is what stops the frame being re-applied on every
   * re-render — and this component re-renders on every filter press.
   */
  const [mapFocus, setMapFocus] = useState<FitInstruction | null>(null);
  /** Whether the high-injury network layer is drawn. On by default. */
  const [showHighInjuryNetwork, setShowHighInjuryNetwork] = useState(true);
  const highInjuryNetworkLayer = useMemo(
    () => (showHighInjuryNetwork ? highInjuryNetworkFeatureCollection(response?.highInjuryNetwork) : null),
    [showHighInjuryNetwork, response?.highInjuryNetwork]
  );
  const networkOnMap = (highInjuryNetworkLayer?.features.length ?? 0) > 0;

  // Whether the box still holds the area this page opened with. Everything that
  // explains where that area came from is gated on it: once the planner picks
  // somewhere else, the explanation describes a boundary that is gone.
  const inheritedAreaIsCurrent =
    studyArea.origin !== "none" &&
    studyArea.corridorText !== "" &&
    corridorText === studyArea.corridorText;

  // Bounding box of the user's selection, or null until they pick one.
  const bbox = useMemo(() => {
    const summary = summarizeCorridorText(corridorText);
    if (!summary.valid || !summary.bbox) return null;
    return summary.bbox;
  }, [corridorText]);

  /**
   * The framing bbox as a tuple — MEMOIZED, and that is not a micro-optimisation.
   *
   * This was rebuilt on every render. The map frames on `[bbox]`, so a fresh
   * array identity meant `fitBounds` ran after EVERY render of this component —
   * which on a page with a filter panel, a study-area picker and a loading flag
   * is constantly. Two consequences, one of which was invisible until
   * 2026-08-13:
   *
   *   1. The camera was snapped back to the study area whenever anything on this
   *      page changed, so a planner who zoomed into an intersection lost it on
   *      the next filter press.
   *   2. Once anything subscribed to the map's `moveend` — which is exactly what
   *      `useWorkspaceGisMapBinding` does, to know which window to read the
   *      agency's layers for — it became an infinite loop: render → fitBounds →
   *      moveend → setState → render. React caught it as "Maximum update depth
   *      exceeded", 176 times in one page load.
   *
   * The second is the reason this is written down. The bug was already here and
   * cost nothing observable; the fix that made the page correct in every other
   * way is what turned it into a hang. A latent identity bug is a trap laid for
   * whoever touches the file next.
   */
  const mapBbox = useMemo<[number, number, number, number] | null>(
    () => (bbox ? [bbox.minLon, bbox.minLat, bbox.maxLon, bbox.maxLat] : null),
    [bbox]
  );

  // Only a California COUNTY selection yields a lossless county filter. A city,
  // metro, drawn area, or out-of-state pick falls back to bbox-only, where
  // reported and mappable totals are equal by construction.
  const countyCode = useMemo(
    () => (place?.kind === "county" ? ccrsCountyCodeFromGeoid(place.geoid) : null),
    [place]
  );

  /**
   * The crash query for the current area, project, acquisition and filters.
   * The full load and the ranking retry both build from this, so a retry asks
   * about the same acquisition the totals on screen came from.
   */
  const resolvedQuery = useRef<string | null>(null);
  const buildCrashQueryParams = useCallback(() => {
    if (!bbox) return null;
    const params = new URLSearchParams({
      workspaceId,
      minLon: String(bbox.minLon),
      minLat: String(bbox.minLat),
      maxLon: String(bbox.maxLon),
      maxLat: String(bbox.maxLat),
    });
    if (projectId) params.set("projectId", projectId);
    // The coverage banner describes one acquisition, so every point and
    // every exact count beside it must come from that same acquisition.
    // Without this id, overlapping county and project pulls were added
    // together while the banner named only the newest pull.
    if (ingest?.id) params.set("ingestId", ingest.id);
    else params.set("matchArea", "true");
    // PlaceBoundaryResponse is produced only by the registered US Census
    // resolver. Drawn or uploaded geometry carries no country assertion, so
    // it does not activate the US-only road adapter.
    if (place) params.set("roadContextCountry", "US");
    // Serialized from the same declaration the route parses back, so a facet
    // cannot be sent under a name the route does not read.
    for (const [key, value] of crashFilterSearchParams(filters)) params.set(key, value);
    params.sort();
    return params;
  }, [workspaceId, filters, bbox, projectId, place, ingest?.id]);

  /**
   * `keepShown` looks up more roads for a list already on screen. It leaves that
   * list alone unless a new one arrives, and answers with the new list or null.
   */
  const loadCrashes = useCallback(async (signal: AbortSignal, keepShown = false) => {
    const params = buildCrashQueryParams();
    // Pinning the discovered import changes the URL but not the data just read.
    const loaded = resolvedQuery.current;
    resolvedQuery.current = null;
    if (params && loaded === params.toString()) return null;
    if (!params || (ingestsReadFailed && !ingest?.id) || onlyAttemptHasNoResult) {
      setResponse(null);
      setLoading(false);
      return null;
    }
    setLoading(true);
    if (!keepShown) {
      setResponse(null);
      setError(null);
    }
    try {
      const res = await fetch(`/api/safety/crashes?${params.toString()}`, { signal });
      if (!res.ok) throw new Error();
      const body = await res.json() as SafetyCrashQueryResponse;
      if (signal.aborted) return null;
      const ranked = body.highInjuryNetwork?.status === "computed" ? body.highInjuryNetwork : null;
      if (keepShown && !ranked && !body.custodyWarning) return null;
      if (params.has("matchArea") && body.acquisition?.status === "ready" && !body.custodyWarning) {
        params.delete("matchArea");
        params.set("ingestId", body.acquisition.id);
        params.sort();
        resolvedQuery.current = params.toString();
        setIngest(body.acquisition);
      }
      setResponse(body);
      return ranked;
    } catch {
      if (!signal.aborted && !keepShown) setError("OpenPlan could not load the stored crashes. Check your connection and reload the page.");
      return null;
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [buildCrashQueryParams, ingest?.id, ingestsReadFailed, onlyAttemptHasNoResult]);

  const crashLoad = useRef<AbortController | null>(null);
  const startCrashLoad = useCallback((keepShown = false) => {
    crashLoad.current?.abort();
    crashLoad.current = new AbortController();
    return loadCrashes(crashLoad.current.signal, keepShown);
  }, [loadCrashes]);

  useEffect(() => {
    void startCrashLoad();
    return () => crashLoad.current?.abort();
  }, [startCrashLoad]);

  /**
   * ═══ RETRYING THE CRASH-LOCATION RANKING ALONE (KI-2026-09-05-027) ═══
   *
   * A transient upstream failure can drop the ranking while the points and
   * totals load. Retrieving crashes again used to be the only way back, which
   * is a new acquisition for a read that failed once. The retry asks the route
   * for the ranking only, and the failure sentence stays on screen until a
   * ranking actually arrives: an in-flight, failed or malformed retry never
   * becomes an empty list, because an empty list reads as "no concentrations".
   *
   * A ranking is merged only into the response it was requested for. If the
   * planner moves the area or a filter while it is in flight, the page has
   * already started a new full load, and the late ranking is dropped.
   */
  // Tied to the response it is for, so a new load starts with no retry state.
  const [rankingRetry, setRankingRetry] = useState<{
    target: SafetyCrashQueryResponse | null;
    state: "retrying" | "failed";
  } | null>(null);
  const rankingRetryState =
    rankingRetry && rankingRetry.target === response ? rankingRetry.state : "idle";
  const rankingRetryAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => rankingRetryAbortRef.current?.abort(), []);

  const retryKsiRanking = useCallback(async () => {
    const target = response;
    const params = buildCrashQueryParams();
    if (!target || !params) return;
    params.set("part", "ksi_concentrations");
    rankingRetryAbortRef.current?.abort();
    const controller = new AbortController();
    rankingRetryAbortRef.current = controller;
    setRankingRetry({ target, state: "retrying" });
    try {
      const res = await fetch(`/api/safety/crashes?${params.toString()}`, { signal: controller.signal });
      const body = res.ok
        ? ((await res.json().catch(() => null)) as Partial<SafetyCrashQueryResponse> | null)
        : null;
      if (controller.signal.aborted) return;
      const ranking = Array.isArray(body?.ksiConcentrations) ? body.ksiConcentrations : null;
      if (!ranking) {
        setRankingRetry({ target, state: "failed" });
        return;
      }
      setResponse((current) =>
        current === target
          ? {
              ...current,
              ksiConcentrations: ranking,
              // Read with the ranking: the nearest-road matches come from it.
              ...(body?.roadContext !== undefined ? { roadContext: body.roadContext } : {}),
              ...(typeof body?.roadContextCoverageLimit === "string"
                ? { roadContextCoverageLimit: body.roadContextCoverageLimit }
                : {}),
            }
          : current
      );
      setRankingRetry(null);
    } catch {
      if (!controller.signal.aborted) setRankingRetry({ target, state: "failed" });
    }
  }, [response, buildCrashQueryParams]);

  // The rolling window every crash lane asks for, from the one shared helper.
  // It was a hardcoded `[2025, 2024, 2023, 2022, 2021]` here — already stale
  // when written, and silently wrong from each January onward — while the
  // corridor scorecard derived its window from the clock. The two lanes read the
  // same registry, so they must ask it the same question.
  // Try again asks for as many years as the attempt it sits under: one that
  // gave no result, or one with a year whose file could not be read.
  const [yearWindow, setYearWindow] = useState(() => {
    const retried =
      latestIngest &&
      (!newestHasResult || readFailedCrashSourceYears(latestIngest.publishedThroughProvenance).length > 0)
        ? new Set(latestIngest.yearsRequested).size
        : null;
    return retried !== null && CRASH_YEAR_WINDOW_CHOICES.includes(retried) ? retried : CRASH_ANALYSIS_YEAR_WINDOW;
  });
  // Retain the selection in this tab only. Always read the crashes and
  // coverage again under the current membership, never from browser storage.
  const [previousArea, setPreviousArea] = useState<{
    text: string; place: PlaceBoundaryResponse | null; years: number;
  } | null>(null);
  const areaKey = actorId ? ["openplan", "safety", actorId, workspaceId, projectId].join(":") : null;
  useEffect(() => {
    if (!areaKey) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(areaKey) ?? "null");
      if (!saved || !CRASH_YEAR_WINDOW_CHOICES.includes(saved.yearWindow)) return;
      const restored = placeBoundaryResponseSchema.nullable().safeParse(saved.place);
      if (!restored.success) return;
      const text = restored.data ? JSON.stringify(restored.data.geojson) : saved.corridorText;
      if (typeof text !== "string" || !parseCorridorText(text)) return;
      // A project or workspace area supplied on entry takes precedence.
      if (studyArea.corridorText && studyArea.corridorText !== text) {
        setPreviousArea({ text, place: restored.data, years: saved.yearWindow });
        return;
      }
      if (!studyArea.corridorText) {
        setCorridorText(text);
        setPlace(restored.data);
      }
      if (newestHasResult) setYearWindow(saved.yearWindow);
    } catch {
      // Storage may be disabled. The picker still works without it.
    }
  }, [areaKey, studyArea.corridorText, newestHasResult]);
  const years = useMemo(() => recentCrashYears(new Date(), yearWindow), [yearWindow]);

  // A drawn or uploaded area has no identity the server can re-read, so its
  // polygon travels with the request and the crashes are kept inside it. A
  // place or project boundary is read on the server instead. A polygon too
  // large for the request is left off, and the acquisition then says it was
  // counted by rectangle.
  const drawnBoundary = useMemo(() => {
    if (place || projectId !== "") return null;
    const geometry = parseCorridorText(corridorText);
    return geometry && corridorText.length <= DRAWN_BOUNDARY_MAX_CHARS ? geometry : null;
  }, [place, projectId, corridorText]);

  const runIngest = useCallback(async () => {
    if (!bbox) return;
    setIngesting(true);
    setError(null);
    try {
      const res = await fetch("/api/safety/crashes/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          bbox,
          years,
          ...(countyCode === null ? {} : { countyCode }),
          ...(projectId === "" ? {} : { projectId }),
          // The picked place's identity, so the server can confirm its state
          // and choose that state's crash source. The bbox alone cannot.
          ...(place ? { place: { kind: place.kind, geoid: place.geoid } } : {}),
          ...(drawnBoundary ? { boundary: drawnBoundary } : {}),
        }),
      });
      // A request the host stopped for running too long answers with no JSON.
      const body = await res.json().catch(() => null);
      if (res.status === 504 || res.status === 408) {
        setError(
          yearWindow > CRASH_ANALYSIS_YEAR_WINDOW
            ? "The retrieval ran out of time. Try fewer years."
            : "The retrieval ran out of time. Try a smaller area."
        );
        return;
      }
      if (!res.ok || !body) {
        if (res.status === 401 || res.status === 403) {
          setError("Check that you are signed in and have permission to save crashes. Then try again.");
        } else if (res.status === 409) {
          setError(body?.areaMatch === "no_project_area"
            ? PROJECT_HAS_NO_AREA
            : "The area does not match this project. Open Safety from the project or clear the project selection.");
        } else if (res.status === 400) {
          setError("Check the study boundary and years, then try again.");
        } else {
          setError("OpenPlan could not save the crash data. Try again in a few minutes.");
        }
        return;
      }

      if (areaKey && (body.status === "ready" || body.status === "read_only")) {
        try {
          sessionStorage.setItem(areaKey, JSON.stringify({
            place, corridorText: place ? undefined : corridorText, yearWindow,
          }));
        } catch {
          // An oversized boundary must not turn a successful retrieval into a failure.
        }
      }

      // A LIVE READ is a different outcome from an acquisition, and is kept as
      // one all the way to the screen. It writes no acquisition row, so it must
      // not enter the acquisition history or the stored-coverage banner — a
      // history entry for crashes no table holds would send a planner looking
      // for data that was never there.
      if (body.status === "read_only") {
        const collection =
          body.crashes && Array.isArray(body.crashes.features)
            ? (body.crashes as SafetyCrashCollection)
            : ({ type: "FeatureCollection", features: [] } as SafetyCrashCollection);
        const count = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
        setLiveRead({
          sourceId: typeof body.sourceId === "string" ? body.sourceId : null,
          sourceLabel: typeof body.sourceLabel === "string" ? body.sourceLabel : "Unnamed source",
          attribution: typeof body.attribution === "string" ? body.attribution : null,
          coverageState:
            typeof body.coverageState === "string" ? body.coverageState : "source_unavailable",
          severityCompleteness:
            typeof body.severityCompleteness === "string" ? body.severityCompleteness : "fatal_only",
          crashCount: count(body.crashCount),
          geocodedCount: count(body.geocodedCount),
          truncated: Boolean(body.truncated),
          yearsRequested: years,
          yearsCovered: Array.isArray(body.yearsCovered) ? (body.yearsCovered as number[]) : [],
          publishedThrough: typeof body.publishedThrough === "string" ? body.publishedThrough : null,
          publishedThroughProvenance:
            body.publishedThroughProvenance && typeof body.publishedThroughProvenance === "object"
              ? body.publishedThroughProvenance as Record<string, unknown>
              : null,
          collection,
          retrievedAt: new Date().toISOString(),
          // Carried even though a live read stores nothing: the SAME filter
          // panel renders both lanes, so without it the panel would offer a
          // fatality census facets it cannot answer and show the empty result as
          // if it were a finding.
          dimensionCoverage: body.dimensionCoverage,
          studyArea: readCrashStudyAreaCoverage(body.dimensionCoverage),
        });
        setFailedAttempt(null);
        setUnfinishedAttempt(null);
        return;
      }

      // Normalize at the boundary. The banner renders these directly, so a
      // malformed or unexpected response body must not be able to white-screen
      // the page (an absent count would throw on .toLocaleString("en-US")).
      const count = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
      const summary: SafetyIngestSummary = {
        id: String(body.ingestId ?? ""),
        sourceId: typeof body.sourceId === "string" ? body.sourceId : null,
        sourceLabel: typeof body.sourceLabel === "string" ? body.sourceLabel : null,
        attribution: null,
        coverageState: typeof body.coverageState === "string" ? body.coverageState : "source_unavailable",
        severityCompleteness:
          typeof body.severityCompleteness === "string" ? body.severityCompleteness : "fatal_injury_only",
        status: typeof body.status === "string" ? body.status : "failed",
        crashCount: count(body.crashCount),
        geocodedCount: count(body.geocodedCount),
        truncated: Boolean(body.truncated),
        yearsRequested: years,
        yearsCovered: Array.isArray(body.yearsCovered) ? (body.yearsCovered as number[]) : undefined,
        publishedThrough: typeof body.publishedThrough === "string" ? body.publishedThrough : null,
        publishedThroughProvenance:
          body.publishedThroughProvenance && typeof body.publishedThroughProvenance === "object"
            ? body.publishedThroughProvenance as Record<string, unknown>
            : null,
        fetchError: typeof body.error === "string" ? body.error : null,
        createdAt: new Date().toISOString(),
        // What the resolver actually consulted. Present only on a fresh
        // retrieval — the acquisition row does not store it — so a coverage gap
        // can name what was checked instead of asserting nothing exists.
        checkedSourceLabels: Array.isArray(body.checkedSources)
          ? (body.checkedSources as Array<{ label?: unknown }>)
              .map((entry) => (typeof entry?.label === "string" ? entry.label : null))
              .filter((label): label is string => Boolean(label))
          : undefined,
        dimensionCoverage: body.dimensionCoverage,
        partyCompleteness:
          typeof body.partyCompleteness === "string" ? body.partyCompleteness : undefined,
        // Null, not zero, whenever people were not retrieved. A zero would say
        // the collisions involved nobody.
        partyCount: typeof body.partyCount === "number" ? body.partyCount : null,
        involvementBasis:
          typeof body.involvementBasis === "string" ? body.involvementBasis : null,
        studyArea: readCrashStudyAreaCoverage(body.dimensionCoverage),
      };
      // This answer is newer than any attempt the page load found running.
      setUnfinishedAttempt(null);
      if (summary.status === "failed") {
        // The crashes already on screen for this area stay. Replacing them
        // with this attempt would show its zeros as a result.
        setFailedAttempt(summary);
        // A failed attempt can have a successful HTTP response. Keep its
        // timestamp and source details in coverage, with advice at the button.
        if (summary.fetchError === CRASH_STORE_NEEDS_WRITE_ACCESS) {
          // The note that replaces the button says who can do this.
          returnFocus("ask-editor");
        } else {
          setError(describeCrashRetrievalFailure(summary.fetchError).kind === "not_saved"
            ? "OpenPlan could not save the crash data. Try again in a few minutes."
            : "The source did not return the requested crash data. Try again in a few minutes.");
        }
      } else {
        // A live read must not survive alongside a stored acquisition.
        setLiveRead(null);
        setFailedAttempt(null);
        setIngest(summary);
      }
      setHistory((current) => [
        {
          id: summary.id,
          projectId: projectId === "" ? null : projectId,
          sourceLabel: summary.sourceLabel,
          coverageState: summary.coverageState,
          status: summary.status,
          crashCount: summary.crashCount,
          geocodedCount: summary.geocodedCount,
          yearsRequested: years,
          publishedThrough: summary.publishedThrough,
          publishedThroughProvenance: summary.publishedThroughProvenance,
          /*
            The extent this pull just used. The server records it; this row is
            built client-side, so without it the acquisition a planner has THIS
            SECOND created would be the one entry in the list with no area — the
            worst possible omission, since it is the one they are looking at.
          */
          scope: bbox
            ? {
                minLon: bbox.minLon,
                minLat: bbox.minLat,
                maxLon: bbox.maxLon,
                maxLat: bbox.maxLat,
                countyCode: null,
              }
            : null,
          createdAt: summary.createdAt,
        },
        ...current.filter((entry) => entry.id !== summary.id),
      ]);
      // Changing the acquisition triggers the read effect with its new id.
      // Calling loadCrashes here would query the previous acquisition.
    } catch {
      setError("OpenPlan could not reach the server. Check your connection and try again.");
    } finally {
      setIngesting(false);
    }
  }, [workspaceId, bbox, countyCode, projectId, years, yearWindow, place, drawnBoundary, areaKey, corridorText, returnFocus]);

  // Every acquisition and response belongs to the area it was retrieved for
  // and to no other. Keep the matching server-provided acquisition on initial
  // render, then clear all area-bound evidence whenever the picker moves.
  // Otherwise a California banner can sit above an Ohio boundary until the new
  // request finishes — a false current-geography claim even if no point moves.
  useEffect(() => {
    if (previousCorridorTextRef.current === corridorText) return;
    previousCorridorTextRef.current = corridorText;
    setLiveRead(null);
    setIngest(null);
    setFailedAttempt(null);
    setUnfinishedAttempt(null);
    setResponse(null);
  }, [corridorText]);

  // The points actually on screen. A live read supplies its own, filtered here
  // because they never passed through the query route that filters stored ones.
  const visibleFeatures: SafetyCrashFeature[] = useMemo(
    () =>
      liveRead
        ? filterLiveCrashFeatures(liveRead.collection.features, filters)
        : (response?.features ?? []),
    [liveRead, response, filters]
  );

  // Which of the requested years the source actually answered with records.
  // Computed even when there is no live read so the hook order never varies.
  // A year whose file could not be read is said on its own line, with its real
  // reason, and is left out of the years the source "returned nothing" for.
  const liveYearsNotRead = useMemo(
    () => readFailedCrashSourceYears(liveRead?.publishedThroughProvenance),
    [liveRead]
  );
  const liveYears = useMemo(
    () => splitLiveReadYears(liveRead?.yearsRequested ?? [], liveRead?.yearsCovered ?? [], liveYearsNotRead),
    [liveRead, liveYearsNotRead]
  );
  // The stored acquisition keeps its file receipts, so this is known after a
  // reload too.
  const storedYearsNotRead = useMemo(
    () => readFailedCrashSourceYears(ingest?.publishedThroughProvenance),
    [ingest]
  );
  // Which years answered is known only when this visit retrieved the
  // acquisition.
  const storedYears = useMemo(
    () =>
      ingest?.yearsCovered
        ? splitLiveReadYears(ingest.yearsRequested, ingest.yearsCovered, storedYearsNotRead)
        : null,
    [ingest, storedYearsNotRead]
  );

  const facetCounts = useMemo(() => {
    if (liveRead) return countFacetValues(visibleFeatures);
    if (!response || response.custodyWarning) return undefined;
    return { ...response.facetTotals, severity: response.severityTotals ?? {} };
  }, [liveRead, visibleFeatures, response]);

  const collection: SafetyCrashCollection | null =
    liveRead || response ? { type: "FeatureCollection", features: visibleFeatures } : null;

  // The coverage declaration of whichever source produced the points ON SCREEN.
  // Read off the live read first for the same reason `activeCompleteness` is: a
  // stale acquisition's capability describing a fatality census's points would
  // offer facets that source has no field for.
  const activeDimensionCoverage = liveRead
    ? liveRead.dimensionCoverage
    : (ingest?.dimensionCoverage ?? undefined);

  /**
   * The source behind the points ON SCREEN, by name, or null when none has
   * answered yet.
   *
   * Live read first, for the same reason `activeCompleteness` and
   * `activeDimensionCoverage` read that way: a stale acquisition's label
   * describing a live fatality census's points would attribute one source's
   * data to another. `checkedSourceLabels` is deliberately NOT used as a
   * fallback — those are the sources that were consulted, which on a
   * `no_coverage` result is precisely the list of sources that did NOT answer,
   * and naming one of them as though it had would be the strongest version of
   * the falsehood this whole module is built to avoid.
   */
  const activeSourceLabel: string | null =
    liveRead?.sourceLabel ??
    (ingest && ingest.status !== "no_coverage" ? (ingest.sourceLabel ?? null) : null);

  // Is there anything to filter? A planner in a state with no adapter must be
  // told that, not shown a panel of controls that can only return nothing.
  const sourceConfigured = Boolean(liveRead) || Boolean(ingest && ingest.status !== "no_coverage");

  // An attempt with no result and no earlier crashes for this area: one
  // message, and no counts, filters, footer or export for an attempt that
  // returned nothing.
  const nothingRetrieved = onlyAttemptHasNoResult && !liveRead;
  const retrievalFailure = failedAttempt ? describeCrashRetrievalFailure(failedAttempt.fetchError) : null;
  const refusedToStore = failedAttempt?.fetchError === CRASH_STORE_NEEDS_WRITE_ACCESS;
  // Every registered source is stored, so the route refuses a read-only member
  // wherever it finds crashes. A role lowered since the page loaded is refused too.
  const editorMustRetrieve = refusedToStore || !canWriteReports;
  const shownDataRetrievedAt = liveRead?.retrievedAt ?? ingest?.createdAt ?? null;

  const selectedCrash = useMemo(
    () => visibleFeatures.find((feature) => feature.properties.id === selectedCrashId) ?? null,
    [visibleFeatures, selectedCrashId]
  );

  // Collisions ON SCREEN the source never classified. The study-area equivalent
  // is `unclassifiedTotal` below; which of the two a sentence may use depends on
  // which lane produced the points, so they are paired with their scope in
  // `unclassifiedScope` rather than handed to a renderer as a bare number.
  const unclassifiedVisible = visibleFeatures.filter((feature) => feature.properties.severity === "unknown").length;

  const geocodingNote = ingest
    ? describeGeocodingShortfall(ingest.crashCount, ingest.geocodedCount)
    : null;

  const projectNameById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects]
  );

  // The completeness of the source behind the points ON SCREEN, which is the
  // live read whenever there is one. Reading it off `ingest` would let a stale
  // acquisition's `kabco_full` describe a fatality census's points and produce a
  // KSI figure from crashes whose source never recorded an injury.
  const activeCompleteness = liveRead ? liveRead.severityCompleteness : ingest?.severityCompleteness;

  /**
   * ═══ THE HEADLINE COUNTS THE STUDY AREA, NOT THE DOTS ═══
   *
   * WHAT WAS WRONG. This figure was `severityCounts.fatal + .severe_injury`,
   * added up from `visibleFeatures` — the crashes the query route RETURNED. That
   * query is capped (PostgREST `max_rows`), and a real run drew 1,000 crashes
   * against 11,870 matching the study area, so the headline understated by
   * roughly an order of magnitude. A planner glancing at this can copy it into
   * a grant application, so its unit must be explicit: these are CRASH RECORDS,
   * not a count of people killed or injured.
   *
   * WHAT IT IS NOW. `severityTotals` from the route: one exact count per band
   * over every crash the current filters match, counted in Postgres through the
   * same filter closure that built the row query. The map's own count stays on
   * screen beside it as "showing N of M", so both numbers are visible and each
   * says what it is. There is deliberately NO TOGGLE between the two readings —
   * a figure whose meaning depends on invisible state is the same defect in a
   * new coat, and this is the number that ends up in a funding application.
   *
   * `null` NEVER BECOMES A ZERO. Three separate things make it null, and each
   * one produces a sentence instead of a figure: a source that cannot separate
   * suspected serious injury (fatal crashes plus a fabricated zero for serious-
   * injury crashes reads as "none occurred"), a band the database could not
   * count, and a live read — whose
   * crashes are in this browser and were never counted by anything.
   */
  const studyAreaSeverityTotals = liveRead ? null : (response?.severityTotals ?? null);

  const ksiTotal = useMemo(() => {
    if (!studyAreaSeverityTotals) return null;
    if (!separatesSeriousInjuries(activeCompleteness ?? "")) return null;
    let total = 0;
    for (const band of CRASH_KSI_SEVERITIES) {
      const count = studyAreaSeverityTotals[band];
      // A band the response did not carry is not a band with nothing in it.
      if (typeof count !== "number") return null;
      total += count;
    }
    return total;
  }, [studyAreaSeverityTotals, activeCompleteness]);

  /**
   * What bounds the stored acquisition's counts, for the labels of both
   * fatal-or-serious totals: the place boundary, a drawn boundary, or only the
   * rectangle around the area. From the acquisition's own record, so an older
   * rectangle-only pull is never labelled with a boundary it was not clipped to.
   */
  const crashAreaScope = useMemo(() => {
    const label = crashAreaBasisLabel(ingest?.studyArea ?? readCrashStudyAreaCoverage(null));
    return label.charAt(0).toLowerCase() + label.slice(1);
  }, [ingest?.studyArea]);

  /**
   * How these crashes' serious injuries were counted, from the one shared
   * statement every Safety, corridor and report surface prints.
   */
  const seriousInjuryStatement = useMemo(
    () =>
      ingest
        ? seriousInjuryAvailabilityForRecord({
            sourceId: ingest.sourceId,
            severityCompleteness: ingest.severityCompleteness,
          }).statement
        : null,
    [ingest]
  );

  /**
   * Collisions in the WHOLE study area the source never classified.
   *
   * This travels with the severe-crash figure and is rendered in the same block, never in
   * a paragraph further down. It is the qualification that makes the figure
   * defensible: a collision whose casualty counts the source never supplied may
   * or may not have been a severe crash, so the total is a floor rather than a count. A
   * number separated from that sentence is a claim nobody can defend, and this
   * one feeds RTP chapters and grant narratives.
   */
  const unclassifiedTotal =
    studyAreaSeverityTotals && typeof studyAreaSeverityTotals.unknown === "number"
      ? studyAreaSeverityTotals.unknown
      : null;

  // True when the route counted the study area and the source simply cannot
  // separate serious-injury crashes — distinct from "the counts could not be read", which gets its
  // own sentence rather than silence.
  const severityTotalsUnavailable =
    !liveRead && Boolean(response) && studyAreaSeverityTotals === null;

  /**
   * The unclassified count AND the population it is a count OF, together.
   *
   * The study-area total is the honest one wherever the route could count it. A
   * live read has only the visible count, because its crashes are in this
   * browser and Postgres never saw them. Pairing the number with its scope is
   * what stops one denominator being described in the words of the other — the
   * exact mistake the KSI headline was making before it counted the study area.
   */
  const unclassifiedScope: { count: number; whole: boolean } =
    unclassifiedTotal !== null
      ? { count: unclassifiedTotal, whole: true }
      : { count: unclassifiedVisible, whole: false };

  /**
   * ═══ THE MAP IS THE PAGE NOW, AND THE READING GOES IN A SIDEBAR ═══
   *
   * WHAT THIS REPLACED. Safety was a stack of cards in a scrolling column with
   * a 520px-tall map two thirds of the way down it. On the 1366×768 laptops
   * planners actually use, the map was a letterbox below the fold on a page
   * whose entire subject is where the collisions are; every filter press meant
   * scrolling up, and every result meant scrolling back down. This is the same
   * shape the public portal was rebuilt into: a map that fills the surface, and
   * one column beside it carrying everything you do to the map.
   *
   * NOTHING WAS DROPPED, AND THAT IS THE PART THAT MATTERED MOST. Safety's
   * caveats are load-bearing for the RTP and grant lanes — the live-read
   * warning, the fatality-census warning, the severity-completeness warning, the
   * geocoding shortfall, the property-damage comparability sentence, the
   * unclassified-severity sentence, the silent-years disclosure, the undrawable
   * count, the "not evidence that no crashes occurred" sentences. Every one of
   * them is still rendered, still attached to the figure it qualifies, and
   * moving a panel must never be allowed to separate the two.
   *
   * WHAT NO TEST OF THIS FILE CAN PROVE. jsdom applies no stylesheet, has no box
   * model and does not run Mapbox GL, so "the map fills the surface" and "the
   * sidebar scrolls on its own" are browser facts. They were looked at in a real
   * browser at desktop width and at 390×844; the tests here can only prove that
   * every panel and every caveat is present and reachable.
   */
  const selectedCollisionCard = (
    <>
      {/* THE PER-COLLISION RECORD, FIRST IN THE COLUMN — because it is the
          answer to the click a planner just made on the map beside it. Every
          dimension appears, including the ones the source said nothing about: a
          row reading "not reported for this collision" and a row reading "this
          source does not record it" are different facts, and a blank slot would
          be read as neither. */}
      {selectedCrash && (
        <section className="rounded-lg border p-4 text-sm" aria-label="Selected collision">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">
              {SEVERITY_LABELS[selectedCrash.properties.severity]} collision
            </h2>
            <button
              type="button"
              onClick={() => setSelectedCrashId(null)}
              className="rounded-md border px-2 py-1 text-xs"
            >
              Close
            </button>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1">
            <CrashDetailLine
              label="Date"
              value={
                selectedCrash.properties.collisionDate ??
                (selectedCrash.properties.collisionYear !== null
                  ? String(selectedCrash.properties.collisionYear)
                  : "not reported")
              }
              muted={selectedCrash.properties.collisionDate === null}
            />
            {/* Never a zero for a count the source did not supply. */}
            <CrashDetailLine
              label="People killed"
              value={describeCasualty(selectedCrash.properties.killedCount)}
              muted={selectedCrash.properties.killedCount === null}
            />
            <CrashDetailLine
              label="People injured"
              value={describeCasualty(selectedCrash.properties.injuredCount)}
              muted={selectedCrash.properties.injuredCount === null}
            />
            {describeCrashDimensions(
              selectedCrash.properties as unknown as Record<string, unknown>,
              activeDimensionCoverage
            ).map((row) => (
              <CrashDetailLine
                key={row.label}
                label={row.label}
                value={row.value}
                muted={row.state !== "reported"}
              />
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">
            Source record {selectedCrash.properties.externalId} from{" "}
            {selectedCrash.properties.sourceId}. Fields shown as not reported are absent from the
            source record, not zero.
          </p>
        </section>
      )}
    </>
  );

  return (
    /*
      `flex-1 min-h-0`, NOT `h-full`. This component is one child of a page that
      may also be carrying read-failure and study-area notices above it, and
      `h-full` would claim the whole surface for itself and push those notices
      off the bottom. `min-h-0` is the half that is easy to forget: without it a
      flex child refuses to shrink below its content, the sidebar stops
      scrolling, and the map goes back to being a letterbox.
    */
    <div className="flex min-h-0 flex-1 flex-col" data-testid="safety-map-first">
      {/* Both render nothing. The first lets the map fill the route surface
          (see the component for the 340px it reclaims); the second answers the
          Data hub's "Show on the map" link, which the shell used to answer and
          cannot any more now that this route owns its map. */}
      <SafetyMapFillsSurface />
      <SafetyLayerDeepLink onFocus={setMapFocus} />

      {/*
        THE SHELL, AND IT IS TWO DIFFERENT LAYOUTS ON PURPOSE.

        FROM `lg` UP: one row that never scrolls — the map takes all the height
        the surface has, and the sidebar scrolls inside itself beside it. That is
        the shape a planner works in, and the map stops being a letterbox.

        BELOW `lg`: one column that DOES scroll, with the map a fixed 16rem at
        the top. This was measured rather than guessed. At 390×844 the shell gets
        about 386px in total — the app's own chrome takes the rest — and splitting
        that between a map and a scrolling sidebar gave the map 240px and the
        sidebar 146px against 2,697px of content: a 24px-tall scroll window, which
        is not a usable control panel by any reading. A phone gets the map first
        and the controls under it, one scroll, everything reachable.
      */}
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border lg:flex-row lg:overflow-hidden"
        data-testid="safety-map-first-shell"
      >
        <div
          /*
            PHONE HEIGHT IS A SHARE OF THE SCREEN, NOT A FIXED 16rem.

            16rem is 256px, which on a 390×844 phone measured 27.5% of the
            window — a map-first page whose map was a quarter of it. The column
            below scrolls (measured: 1181px of sidebar in a scrolling parent),
            so height taken here costs the controls nothing but a scroll. `svh`,
            not `vh`: mobile browser chrome is inside `vh`, and 45vh overflows on
            exactly the device this branch exists for. The 16rem floor keeps the
            old behaviour on a short window (a landscape phone, a split screen)
            where 45% of the height is less than the map needs to be a map.
          */
          className="relative h-[max(16rem,45svh)] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1"
          data-testid="safety-map-stage"
          ref={mapStageRef}
          role="region"
          aria-label="Safety map"
          tabIndex={-1}
          style={{ outlineOffset: "-3px" }}
        >
          <SafetyCrashMap
            collection={collection}
            bbox={mapBbox}
            // Empty only when this deployment has no usable map key, in which
            // case the map component draws its own notice and never reads this.
            styleUrl={selectedBasemap?.styleUrl ?? ""}
            onSelect={setSelectedCrashId}
            // The seam that makes this the only map on the page: the instance
            // goes up to `useWorkspaceGisMapBinding` above, and the camera
            // request from the Data Hub link comes back down.
            onMapReady={handleMapReady}
            focus={mapFocus}
            onFocusApplied={() => setMapFocus(null)}
            highInjuryNetwork={highInjuryNetworkLayer}
          />

          {/* The background picker, docked over the map. Top-LEFT, because
              Mapbox's own zoom and compass buttons are top-right; two controls
              in one corner is how a map ends up with no map left. It renders
              nothing at all when the deployment offers fewer than two
              backgrounds.

              NO RAIL OFFSET. The page now starts beside the nav rail (see "THE
              LEFT EDGE IS THE RAIL'S EDGE" in cartographic.css), so nothing
              covers the map's left margin and `left-3` is clear. */}
          <div
            className="pointer-events-none absolute left-3 top-3 z-10 flex flex-col gap-2"
            style={{
              // The width pays for Mapbox's own zoom and compass stack on the
              // right, measured 40px plus its margin. Without it, a 390px phone
              // put a 15rem pill straight through the ＋/− buttons.
              width: "min(15rem, calc(100% - 4.25rem))",
            }}
          >
            <PublicBasemapPicker
              className="pointer-events-auto"
              choices={basemapChoices}
              selectedId={selectedBasemap?.id ?? "streets"}
              onSelect={(choice) => setBasemapId(choice.id)}
            />
          </div>

          {/* Docked over the map on a screen with room for it; the column below
              carries the same key on anything smaller.

              BOTTOM-RIGHT, NOT BOTTOM-LEFT. The bottom-left corner of a
              full-bleed map is where the shell's account card floats (fixed,
              z-30), and the key would have been half underneath it. The right
              side of the map is the sidebar's edge and is otherwise empty;
              `bottom-8` keeps it clear of Mapbox's attribution strip. */}
          <CrashSeverityKey showNetwork={networkOnMap} className="pointer-events-none absolute bottom-8 right-3 z-10 hidden max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/60 bg-background/90 px-2.5 py-1.5 text-label text-muted-foreground shadow-sm backdrop-blur-sm lg:flex" />
        </div>

        {/* THE SIDEBAR. Everything a planner does to the map, in the order they
            do it: what they just clicked, where they are looking, what the
            source does and does not cover, the filters, and what is on screen
            right now. It scrolls on its own so the map never moves. */}
        <aside
          // `shrink-0` in BOTH directions. Below `lg` this is a row of a
          // scrolling column and a flex child that may shrink collapses to a
          // fraction of its content (measured: a 203px header inside a 69px
          // box); from `lg` it is the fixed-width column beside the map.
          className="flex shrink-0 flex-col border-t lg:h-full lg:min-h-0 lg:w-[27rem] lg:border-l lg:border-t-0"
          aria-label="Crash data controls"
          data-testid="safety-sidebar"
        >
          {/*
            THE MODULE HEADER LIVES AT THE TOP OF THE SIDEBAR, NOT ABOVE THE MAP.

            Measured in a real browser at 1600×900: as a full-width card above
            the shell it was 247px tall — a 44px display title, a description and
            the action row — and it left the map 210px, which is the letterbox
            this rebuild was supposed to end. Pinned here it costs the map
            nothing, and the primary action is still the first thing in the top
            corner of the panel rather than something found by scrolling.

            It keeps `.module-intro-card` / `.module-intro-actions` /
            `.module-intro-action`, because those classes are the product's one
            header-action pattern and `every-module-has-one-primary-header-action`
            walks up from the button to find them. The utilities beside them
            re-tune it for a 27rem column: Tailwind's utility layer wins over the
            component layer, so `p-4` and `text-xl` override the card's 1.8rem
            padding and its clamp(2rem,3vw,2.8rem) title without touching a
            shared stylesheet that twenty other modules render.
          */}
          <header ref={retrievalHeader} className="module-intro-card shrink-0 rounded-none border-0 border-b p-4">
            <div className="module-intro-body mt-0">
              <h1 className="module-intro-title text-xl">Safety</h1>
              <p className="module-intro-description text-xs">
                Reported crashes for the study area, retrieved from the source agency.
              </p>
            </div>
            {/* Safety's primary action was already near the top of its page, but in
                one-off markup of its own — the only module whose header action was
                not the shared slot. Two patterns means two things to keep working,
                so this is the same `.module-intro-actions` every other module now
                uses. The project selector rides in the slot beside the button
                because the attachment is part of the same press: choosing a project
                after the retrieval attaches nothing. */}
            <div className="module-intro-actions mt-3">
              {projects.length > 0 && (
                <form action="/safety" method="get" className="min-w-0 basis-full">
                  <label className="flex min-w-0 flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">Project context (optional)</span>
                  <select
                    data-nothing-to-save
                    name="projectId"
                    value={projectId}
                    onChange={(event) => {
                      setProjectId(event.target.value);
                      event.currentTarget.form?.requestSubmit();
                    }}
                    disabled={ingesting}
                    className="w-full min-w-0 rounded-md border px-2 py-2 text-sm"
                    aria-label="Project for this crash import"
                  >
                    <option value="">No project</option>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                  </label>
                </form>
              )}
              {editorMustRetrieve ? null : <><label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">Years</span>
                <select
                  value={yearWindow}
                  onChange={(event) => setYearWindow(Number(event.target.value))}
                  disabled={ingesting}
                  className="rounded-md border px-2 py-2 text-sm"
                  aria-label="Years of crashes to retrieve"
                >
                  {CRASH_YEAR_WINDOW_CHOICES.map((count) => (
                    <option key={count} value={count}>
                      Last {count}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => void runIngest()}
                disabled={ingesting || !bbox}
                className="module-intro-action"
              >
                {ingesting ? "Retrieving crashes…" : "Retrieve crash data"}
              </button></>}
            </div>
            {editorMustRetrieve && ingest?.status !== "no_coverage" ? (
              <p data-focus-key="ask-editor" tabIndex={-1} className="mt-2 text-xs text-muted-foreground">
                {ingest?.status === "ready" || (response?.matchedCount ?? 0) > 0
                  ? "See the saved crash results below."
                  : "Ask an editor to retrieve and save the crashes."}
              </p>
            ) : null}
            {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
            {error === PROJECT_HAS_NO_AREA && projectId ? (
              <Link href={`/projects/${projectId}#project-identity`} className="mt-1 inline-block text-sm underline underline-offset-2">
                Set the project&rsquo;s study area
              </Link>
            ) : null}
            {/* Said before the press (KI-2026-08-31-015): an acquisition is
                attached to a project when it is made, and only a project's
                acquisitions can be chosen as report evidence. */}
            {canWriteReports && projectId === "" && !ingesting ? (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="safety-no-project-warning">
                Without a project, these crashes cannot go into a report.
              </p>
            ) : null}
            {ingesting ? (
              <p className="mt-2 text-xs text-muted-foreground" role="status" aria-live="polite">
                The source is still working ({ingestElapsedSeconds}s elapsed). Large areas can take
                a minute or two; keep this page open. OpenPlan will show a source error if the request fails.
              </p>
            ) : null}
          </header>

          <div role="tablist" aria-label="Safety panel" className="safety-panel-tabs">
            {(
              [
                ["crashes", "Crashes"],
                ["layers", "Layers"],
                ...(history.length > 0 ? ([["history", "Imports"]] as const) : []),
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`safety-tab-${id}`}
                aria-controls={`safety-panel-${id}`}
                aria-selected={panelTab === id}
                onClick={() => setPanelTab(id)}
                className="safety-panel-tab"
              >
                {label}
              </button>
            ))}
          </div>

          {/* `overflow-y-auto` only from `lg`: on a phone this column is part of
              the one page scroll, and a nested scroll region inside it is how a
              panel ends up with a 24px window. */}
          <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 lg:overflow-y-auto">
            <CrashSeverityKey showNetwork={networkOnMap} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label text-muted-foreground lg:hidden" />

            {/* Kept mounted while closed: these switches drive layers on the
                map beside the panel, and unmounting them would drop the
                layers. */}
            <div
              role="tabpanel"
              id="safety-panel-layers"
              aria-labelledby="safety-tab-layers"
              hidden={panelTab !== "layers"}
              className="flex flex-col gap-3"
            >
              {crashMapReady && workspaceId && (
                <MapViewFiles key={workspaceId} workspaceId={workspaceId} module="safety" camera={mapViewCamera(crashMapRef)} />
              )}
              <SafetyWorkspaceLayersPanel catalog={catalog} />
            </div>

            <div
              role="tabpanel"
              id="safety-panel-crashes"
              aria-labelledby="safety-tab-crashes"
              hidden={panelTab !== "crashes"}
              className="flex flex-col gap-3"
            >
            {selectedCollisionCard}

      {/* Study area — the app's single geography front door, reused, not reinvented. */}
      <section className="rounded-lg border p-4" aria-label="Study area">
        <h2 className="mb-2 text-sm font-medium">Study area</h2>
        {previousArea && previousArea.text !== corridorText && (
          <button
            type="button"
            disabled={ingesting}
            className="mb-2 text-sm underline"
            onClick={() => {
              setCorridorText(previousArea.text);
              setPlace(previousArea.place);
              setYearWindow(previousArea.years);
              setPreviousArea(null);
            }}
          >
            Reopen {previousArea.place?.label ?? "last study area"} (last {previousArea.years} years)
          </button>
        )}
        <StudyAreaPicker
          corridorText={corridorText}
          onCorridorChange={setCorridorText}
          onPlaceResolved={setPlace}
          // Only while the inherited area is still the one in the box. The
          // moment a planner changes it, naming the OLD area would be labelling
          // a boundary that is no longer on screen.
          externalLabel={inheritedAreaIsCurrent ? studyArea.originLabel : place?.label ?? null}
          // Engine advice is for model runs, not crash retrieval.
          showRunEngineHint={false}
        />
        {inheritedAreaIsCurrent && (
          <p className="mt-2 text-xs text-muted-foreground">
            {/* Composed from `origin` rather than printed from `originLabel`,
                because `originLabel` collapses to the place NAME whenever the
                place has one. That says WHICH area is loaded but not WHY it is
                this one — and on this page the difference is the whole point: a
                county and a corridor inside it look equally plausible in the
                picker, and retrieving crashes for the wrong one of the two is
                not visible in the result. */}
            {studyArea.origin === "project" ? (
              <>
                Starting from the study area set on{" "}
                {openedForProject ? (
                  <Link
                    href={`/projects/${openedForProject.id}`}
                    className="underline underline-offset-2"
                  >
                    {openedForProject.name ?? "this project"}
                  </Link>
                ) : (
                  "this project"
                )}
                {studyArea.label ? <> ({studyArea.label})</> : null}.
              </>
            ) : studyArea.origin === "workspace_home" ? (
              <>
                Starting from this workspace&rsquo;s home geography
                {studyArea.label ? <> ({studyArea.label})</> : null}.
              </>
            ) : (
              <>Starting from {studyArea.originLabel}.</>
            )}{" "}
            Search or draw above to analyze somewhere else. This does not change the source.
          </p>
        )}
        {bbox && countyCode === null && (
          /* NO JURISDICTION IS NAMED HERE. This said "Pick a California county"
             to every workspace in the product — a Columbus, Ohio planner was
             told to pick a county in a state they do not work in. The limit is
             real (only a source publishing a county field can return the
             crashes it never geolocated) and it belongs to the SOURCE, so the
             sentence is composed from whichever source has actually answered
             for this study area. Before one has, it says only the half it can
             stand behind. */
          <p className="mt-2 text-xs text-muted-foreground" data-testid="safety-county-option-note">
            {describeUngeocodedCountyOption(activeSourceLabel)}
          </p>
        )}
      </section>

      {/* Controls generated from the one facet declaration in
          `crash-filters.ts`, so a facet cannot be filterable in the API and
          unreachable here. Facets the active source has no field for render
          disabled with the reason rather than returning an empty list. */}
      {nothingRetrieved ? null : <CrashFilterPanel
        selection={filters}
        onChange={setFilters}
        counts={facetCounts}
        live={Boolean(liveRead)}
        dimensionCoverage={activeDimensionCoverage}
        severityCompleteness={activeCompleteness}
        sourceConfigured={sourceConfigured}
        noSourceMessage={
          editorMustRetrieve
            ? "There are no retrieved crashes to filter yet."
            : bbox
            ? "No crash source has answered for this study area yet, so there is nothing to filter. Use the retrieval button at the top of the page; if no source covers this area, OpenPlan will say so rather than showing an empty map."
            : "Filters appear after you choose a study area and retrieve crashes."
        }
      />}

      {/* Coverage banner — source, attribution, and what the data does NOT establish. */}
      <section className="rounded-lg border p-4 text-sm" aria-label="Crash data coverage">
        {failedAttempt && retrievalFailure ? (
          <div
            role={error ? undefined : "alert"}
            data-testid="safety-retrieval-failed"
            className={`flex flex-col items-start gap-2${nothingRetrieved ? "" : " mb-3 border-b pb-3"}`}
          >
            <p className="font-medium text-destructive">{retrievalFailure.title}</p>
            {refusedToStore ? <p>{retrievalFailure.reason}</p> : retrievalFailure.reason ? (
              <OperatorDetail summary="Details for the site administrator">
                <p className="break-words">{retrievalFailure.reason}</p>
              </OperatorDetail>
            ) : null}
            <p className="text-muted-foreground">
              Tried {formatWorkspaceRecordTime(failedAttempt.createdAt, calendar)}.
              {nothingRetrieved
                ? ""
                : ` Still showing the crashes retrieved ${formatWorkspaceRecordTime(shownDataRetrievedAt, calendar)}.`}
            </p>
            {editorMustRetrieve ? null : (
              <button
                type="button"
                onClick={() => void runIngest()}
                disabled={ingesting || !bbox}
                className="rounded-md border px-3 py-1.5 text-xs font-semibold"
              >
                {ingesting ? "Trying again…" : "Try again"}
              </button>
            )}
          </div>
        ) : null}
        {unfinishedAttempt ? (
          <div
            role="status"
            data-testid="safety-retrieval-unfinished"
            className={`flex flex-col items-start gap-2${nothingRetrieved ? "" : " mb-3 border-b pb-3"}`}
          >
            <p className="font-medium">
              A retrieval started {formatWorkspaceRecordTime(unfinishedAttempt.createdAt, calendar)} and has
              not finished.
            </p>
            {nothingRetrieved ? null : (
              <p className="text-muted-foreground">
                Still showing the crashes retrieved {formatWorkspaceRecordTime(shownDataRetrievedAt, calendar)}.
              </p>
            )}
            {unfinishedIsOverdue && !editorMustRetrieve ? (
              <button
                type="button"
                onClick={() => void runIngest()}
                disabled={ingesting || !bbox}
                className="rounded-md border px-3 py-1.5 text-xs font-semibold"
              >
                {ingesting ? "Trying again…" : "Try again"}
              </button>
            ) : (
              <p className="text-muted-foreground">Reload to check.</p>
            )}
          </div>
        ) : null}
        {nothingRetrieved ? null : liveRead ? (
          /* A LIVE READ. Deliberately its own branch rather than a variant of
             the acquisition banner: every number here describes data that is in
             this browser and nowhere else, and the sentence that says so has to
             sit next to the counts, not under them. */
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{liveRead.sourceLabel}</span>
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">
                {liveRead.crashCount.toLocaleString("en-US")} reported ·{" "}
                {liveRead.geocodedCount.toLocaleString("en-US")} mappable
              </span>
              <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                Live read (not saved)
              </span>
            </div>
            <p className="text-muted-foreground" data-testid="safety-crash-area-basis">
              {describeCrashStudyArea(liveRead.studyArea ?? readCrashStudyAreaCoverage(null))}
            </p>
            <p className="text-muted-foreground">
              {COVERAGE_STATE_COPY[liveRead.coverageState] ?? liveRead.coverageState}
            </p>
            <p className="text-muted-foreground">{SAFETY_LIVE_READ_CAVEAT}</p>
            <p className="text-muted-foreground">
              {describeCrashPublicationEvidence(liveRead.publishedThrough, liveRead.publishedThroughProvenance)}
              <CutoffProvenanceLink provenance={liveRead.publishedThroughProvenance} />
            </p>
            <SeriousInjuryCaveat sourceId={liveRead.sourceId} severityCompleteness={liveRead.severityCompleteness} />
            {/* WHICH YEARS ACTUALLY ANSWERED. The counts above are a total over
                the years that came back, not over the years that were asked for,
                and those are routinely different — see `splitLiveReadYears`. A
                planner told "12 fatal crashes" for a four-year window has been
                told something false if two of those years returned nothing. */}
            <YearsNotReadNote
              years={liveYearsNotRead}
              onRetry={() => void runIngest()}
              retrying={ingesting}
              canRetry={Boolean(bbox)}
            />
            <SilentYearsNote years={liveYears} />
            {liveRead.truncated && (
              <p className="text-muted-foreground">
                Retrieval stopped at the record cap, so this is a partial extract of the study area.
              </p>
            )}
          </div>
        ) : ingest ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{ingest.sourceLabel ?? "No source"}</span>
              {/* Where no source covers the area nobody counted, so no zeros. */}
              {ingest.status === "ready" && <>
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">
                {ingest.crashCount.toLocaleString("en-US")} reported ·{" "}
                {ingest.geocodedCount.toLocaleString("en-US")} mappable
              </span>
              </>}
            </div>
            {ingest.status === "ready" && (
              <p className="text-muted-foreground" data-testid="safety-crash-area-basis">
                {describeCrashStudyArea(ingest.studyArea ?? readCrashStudyAreaCoverage(null))}
              </p>
            )}
            {ingest.status === "ready" && ingest.yearsRequested.length > 0 && (
              <p className="text-muted-foreground" data-testid="safety-years-requested">
                Years requested: {[...new Set(ingest.yearsRequested)].sort((a, b) => a - b).join(", ")}.
              </p>
            )}
            {ingest.status === "ready" ? (
              <YearsNotReadNote
                years={storedYearsNotRead}
                onRetry={failedAttempt || unfinishedAttempt || editorMustRetrieve ? null : () => void runIngest()}
                retrying={ingesting}
                canRetry={Boolean(bbox)}
              />
            ) : null}
            {ingest.status === "ready" && storedYears ? <SilentYearsNote years={storedYears} /> : null}
            <p className="text-muted-foreground">
              {COVERAGE_STATE_COPY[ingest.coverageState] ?? ingest.coverageState}
            </p>
            <p className="text-muted-foreground">
              {describeCrashPublicationEvidence(ingest.publishedThrough, ingest.publishedThroughProvenance)}
              <CutoffProvenanceLink provenance={ingest.publishedThroughProvenance} />
            </p>
            {/* Name what was consulted. A coverage gap that can list the sources
                it checked is a far more useful — and more falsifiable — statement
                than one that only asserts a gap, and it is the disclosure that
                stops "no source covers you" reading as "we did not look". */}
            {ingest.checkedSourceLabels && ingest.checkedSourceLabels.length > 0 && (
              <p className="text-muted-foreground">
                Sources checked for this study area: {ingest.checkedSourceLabels.join(", ")}.
              </p>
            )}
            {/* COMPUTED FROM THIS EXTRACT, not from a constant. The geocoded
                share is wildly local — 77.7% statewide and 99.6% in one rural
                county of the same state, probed the same day — so a fixed
                percentage would describe almost no real acquisition correctly.
                The acquisition row already stores both counts. */}
            {geocodingNote && <p className="text-muted-foreground">{geocodingNote}</p>}
            {/* ═══ THE HEADLINE, AND EVERYTHING THAT QUALIFIES IT, IN ONE BLOCK ═══

                The figure, what it counts, how much of it the map is drawing,
                and how many collisions the source never classified — together,
                because a number that has to be read alongside a paragraph
                elsewhere on the page is a number that will be quoted alone. */}
            {ksiTotal !== null && (
              <div data-testid="safety-ksi-headline" className="flex flex-col gap-1">
                {/* THE SCOPE IS PART OF THE LABEL (KI-2026-08-31-014). The
                    high-injury network below states a second fatal-or-serious
                    total over a different scope; each says its own. */}
                <p>
                  <span className="font-medium" data-testid="safety-ksi-headline-label">
                    <span>{ksiTotal.toLocaleString("en-US")} fatal or serious-injury {ksiTotal === 1 ? "crash" : "crashes"}</span>{" "}
                    <span>({crashAreaScope} · all your filters)</span>
                  </span>{" "}
                  <span className="text-muted-foreground">
                    Crash records by their most severe reported outcome, not people killed or injured.
                  </span>
                </p>
                {response && (
                  /* THE MAP'S OWN COUNT, BESIDE THE TOTAL. Two numbers, each
                     saying what it is. The figure above is counted in the
                     database; this one is what fits on the map. */
                  <p className="text-xs text-muted-foreground">
                    {`The map is drawing ${response.returnedCount.toLocaleString("en-US")} of ${
                      response.matchedCountIsExact === false ? "at least " : ""
                    }${response.matchedCount.toLocaleString("en-US")} matching crashes. The figure above counts all of them, not just the dots.`}
                  </p>
                )}
                {unclassifiedTotal !== null && unclassifiedTotal > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {`${unclassifiedTotal.toLocaleString("en-US")} of those crashes are in no severity band at all, so the figure above is a floor rather than a full count. `}
                    {SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT}
                  </p>
                )}
              </div>
            )}
            {response && !separatesSeriousInjuries(activeCompleteness ?? "") ? (
              <p className="text-muted-foreground">{SAFETY_KSI_COVERAGE_UNAVAILABLE}</p>
            ) : <>
            {Array.isArray(response?.ksiConcentrations) && response.ksiConcentrations.length > 0 ? (
              <section className="rounded-lg border border-border/70 bg-muted/20 p-3">
                <h2 className="text-sm font-semibold">Highest concentrations of killed or seriously injured (KSI) crashes</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Ranked from every stored fatal and serious-injury crash in this selected area,
                  not only the dots the map can draw. A concentration is two or more crashes within
                  150 meters. It is screening evidence, not an intersection, corridor, rate, causal
                  finding, or High Injury Network.
                </p>
                <ol className="mt-2 space-y-2">
                  {response.ksiConcentrations.map((concentration) => (
                    <li key={`${concentration.rank}:${concentration.longitude}:${concentration.latitude}`} className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-background/60 p-2 text-xs">
                      <div>
                        <p className="font-semibold">
                          {concentration.rank}. {concentration.crashCount.toLocaleString("en-US")} KSI crashes
                        </p>
                        <p className="text-muted-foreground">
                          {concentration.fatalCrashCount.toLocaleString("en-US")} fatal · {concentration.seriousInjuryCrashCount.toLocaleString("en-US")} serious injury
                        </p>
                        <p className="font-mono text-muted-foreground">
                          {concentration.latitude.toFixed(5)}, {concentration.longitude.toFixed(5)}
                        </p>
                        {concentration.roadIdentity?.status === "matched" ? (
                          <p className="text-muted-foreground">
                            Nearest named road: <strong className="text-foreground">{concentration.roadIdentity.name}</strong>
                            {` · ${concentration.roadIdentity.matchQuality} match, ${concentration.roadIdentity.distanceMeters} m · ${concentration.roadIdentity.sourceLabel} ${concentration.roadIdentity.vintage}`}
                          </p>
                        ) : (
                          <p className="text-muted-foreground">
                            {describeMissingRoadName(concentration.roadIdentity)}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        className="shrink-0 font-semibold underline underline-offset-2"
                        aria-label={`Show concentration ${concentration.rank} on map`}
                        onClick={() => setMapFocus({ kind: "center", center: [concentration.longitude, concentration.latitude] })}
                      >
                        Show on map
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            ) : response?.ksiConcentrations === null ? (
              <div className="flex flex-col gap-1" data-testid="safety-ksi-ranking-unavailable">
                <p className="text-muted-foreground">
                  OpenPlan could not rank severe-crash concentrations for this area. The crash points
                  and totals above still loaded; this location ranking did not.
                </p>
                {/* No retry for a missing or incomplete acquisition: the ranking
                    would fail the same way, and the custody warning says why. */}
                {!response.custodyWarning && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void retryKsiRanking()}
                      disabled={rankingRetryState === "retrying"}
                      className="rounded-md border px-2 py-1 font-semibold"
                    >
                      {rankingRetryState === "retrying" ? "Trying again…" : "Try the ranking again"}
                    </button>
                    {rankingRetryState === "failed" && (
                      <span role="status" className="text-muted-foreground">Still unavailable.</span>
                    )}
                  </div>
                )}
              </div>
            ) : response && Array.isArray(response.ksiConcentrations) && response.ksiConcentrations.length === 0 ? (
              <p className="text-muted-foreground">
                No pair of stored fatal or serious-injury crashes fell within the 150-meter
                screening radius. That is not a finding that the area is safe.
              </p>
            ) : null}
            {Array.isArray(response?.ksiEquityTracts) && response.ksiEquityTracts.length > 0 ? (
              <section className="rounded-lg border border-border/70 bg-muted/20 p-3">
                <h2 className="text-sm font-semibold">Community burden screen</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  The same mapped fatal and serious-injury crashes are grouped by Census tract and ranked by observed
                  count. Demographics come from {response.ksiEquityDemographicSource.label} {response.ksiEquityDemographicSource.vintage} and are compared with medians for tracts intersecting the selected area.
                  Counts per 100,000 residents are not adjusted for roadway exposure, travel, or
                  time. This is screening context, not a causal, protected-class, or legal disparity finding.
                </p>
                <ol className="mt-2 space-y-2">
                  {response.ksiEquityTracts.slice(0, 5).map((tract) => (
                    <li key={tract.geoid} className="rounded-md border border-border/60 bg-background/60 p-2 text-xs">
                      <p className="font-semibold">
                        {tract.rank}. {tract.tractName ?? `Census tract ${tract.geoid}`} · {tract.ksiCrashCount.toLocaleString("en-US")} fatal or serious-injury {tract.ksiCrashCount === 1 ? "crash" : "crashes"}
                      </p>
                      <p className="text-muted-foreground">
                        {tract.ksiPer100k === null
                          ? "Resident-normalized rate not available"
                          : `${tract.ksiPer100k.toFixed(1)} per 100,000 tract residents`} · {tract.fatalCrashCount.toLocaleString("en-US")} fatal · {tract.seriousInjuryCrashCount.toLocaleString("en-US")} serious injury
                      </p>
                      <p className="text-muted-foreground">
                        {describeTractMetric("Poverty", tract.pctPoverty, tract.areaMedianPctPoverty)} · {describeTractMetric("Nonwhite population", tract.pctNonwhite, tract.areaMedianPctNonwhite)} · {describeTractMetric("Zero-vehicle households", tract.pctZeroVehicle, tract.areaMedianPctZeroVehicle)}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>
            ) : response?.ksiEquityTracts === null ? (
              <p className="text-muted-foreground">
                OpenPlan could not compare mapped fatal and serious-injury crashes with community conditions. The crash
                counts still loaded; this demographic comparison did not.
              </p>
            ) : response && Array.isArray(response.ksiEquityTracts) && response.ksiEquityTracts.length === 0 ? (
              <p className="text-muted-foreground">
                No loaded Census tract demographics overlap the mapped fatal and serious-injury crashes in this area, so
                community burden is not determined here. The crash workflow remains available.
              </p>
            ) : null}
            </>}
            {ingest.status === "ready" && !liveRead && bbox && response && !response.custodyWarning && (
              <CrashPeriodReview key={ingest.id} workspaceId={workspaceId} projectId={projectId || null}
                ingestId={ingest.id} bbox={bbox} filters={filters} />
            )}
            {response ? (
              <HighInjuryNetworkPanel
                canWriteReports={canWriteReports}
                // A new acquisition or report list starts a fresh selection.
                key={`${ingest.id}:${projectId}`}
                network={response.highInjuryNetwork}
                sourceLabel={ingest.sourceLabel}
                areaScope={crashAreaScope}
                retrievalTruncated={ingest.truncated}
                // The headline's total, so the panel can reconcile its own
                // with it. Null whenever the headline is not on screen.
                filteredKsiTotal={ksiTotal}
                seriousInjuryStatement={seriousInjuryStatement}
                showOnMap={showHighInjuryNetwork}
                onShowOnMapChange={setShowHighInjuryNetwork}
                onFocusSegment={(segment) => {
                  const instruction = fitInstructionFromGeometry(unbrokenGeometry(segment.geometry));
                  if (!instruction) return;
                  setMapFocus(instruction);
                  // Reveal the map in the existing scroll containers. Nearest
                  // alignment leaves the desktop map in place; focus lets a
                  // keyboard user continue through its controls.
                  mapStageRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
                  mapStageRef.current?.focus({ preventScroll: true });
                }}
                // Each load looks up roads that are still missing.
                onLookUpMoreRoads={() => startCrashLoad(true)}
                lookingUpRoads={loading}
                ingestId={ingest.id ?? null}
                projectId={projectId || null}
                projectName={projects.find((project) => project.id === projectId)?.name ?? (openedForProject?.id === projectId ? openedForProject.name : null)}
                reports={projectId
                  ? projectReports.map((report) => ({
                      id: report.id,
                      title: report.title,
                      supportsSafetyComparison: report.supportsSafetyComparison,
                      safetyActionPlan: report.safetyActionPlan ?? null,
                    }))
                  : []}
              />
            ) : null}
            {response ? (
              <SafetyPrintableStreetContext
                projectName={openedForProject?.name ?? null}
                place={place}
                crashes={visibleFeatures}
                roads={response.roadContext ?? null}
                coverageLimit={response.roadContextCoverageLimit ?? "Road context coverage was not reported."}
              />
            ) : null}
            {projectId && ingest?.id && projectReports.length > 0 ? (
              <section className="rounded-lg border border-primary/25 bg-primary/5 p-3 text-xs">
                <h2 className="text-sm font-semibold">Safety report integration</h2>
                <p className="mt-1 text-muted-foreground">
                  Choose the exact crash acquisition in the report, save that evidence selection,
                  then generate the PDF. OpenPlan will freeze its counts, concentrations, road
                  matches, source, years, filters, and limits into the report.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {projectReports.map((report) => (
                    <Link
                      key={report.id}
                      href={`/reports/${report.id}?projectId=${encodeURIComponent(projectId)}&safetyIngestId=${encodeURIComponent(ingest.id)}#report-controls`}
                      className="rounded-md border border-primary/30 bg-background px-3 py-2 font-semibold text-primary"
                    >
                      Add to {report.title}
                    </Link>
                  ))}
                  <Link href={`/grants/bca/${encodeURIComponent(projectId)}`} className="rounded-md border border-primary/30 bg-background px-3 py-2 font-semibold text-primary">Benefit-cost analysis</Link>
                </div>
              </section>
            ) : null}
            {/* Counted and failed, which is not the same as a source that cannot
                separate serious-injury crashes (that gets the completeness caveat below). Said out
                loud rather than left as a missing figure, because a missing
                figure on this page reads as a zero. */}
            {severityTotalsUnavailable && (
              <p className="text-muted-foreground">
                The crashes on the map loaded, but OpenPlan could not count how many were fatal
                or serious across the whole area you picked, so no severe-crash figure is shown.
                That is a failed count, not a finding. Try loading the area
                again.
              </p>
            )}
            <SeriousInjuryCaveat sourceId={ingest.sourceId} severityCompleteness={ingest.severityCompleteness} />
            {ingest.truncated && (
              <p className="text-muted-foreground">
                Retrieval stopped at the record cap, so this is a partial extract of the study area.
              </p>
            )}
          </div>
        ) : bbox ? (
          <p className="text-muted-foreground">
            {currentIngestReadFailed
              ? "This study area's current crash acquisition could not be read, so nothing is shown on the map. That is a failed lookup, not a finding. Imports may exist."
              : ingestsReadFailed
                ? "This workspace's crash-import history could not be read, so nothing is shown on the map. That is a failed lookup, not a finding. Imports may exist."
                : "No crash data has been retrieved for this study area yet. Nothing is shown on the map. That is not evidence that no crashes occurred."}
          </p>
        ) : (
          /* NO JURISDICTION IS NAMED HERE. This sentence used to say crash
             coverage was "currently California-only", which was a hardcoded
             jurisdiction in UI copy and — once the national fatality adapter was
             registered — no longer true. Which sources cover a place is the
             registry's answer, given per study area, so the promise made here is
             the one the product can actually keep: it will name the source, or
             name the gap. */
          <p className="text-muted-foreground">
            {editorMustRetrieve ? "Choose a study area above to see its saved crashes." : <>
            Choose a study area above to retrieve reported crashes for it. What is available depends
            on where you are: OpenPlan names the source that covers your study area, says what that
            source does and does not record, and tells you plainly when nothing covers it, rather
            than showing an empty map.</>}
          </p>
        )}
      </section>


      {/* The severity bands never account for these, so the count is stated
          rather than left as the difference between two numbers.

          ONLY WHEN THERE IS NO SEVERE-CRASH FIGURE. When there is one, this same
          disclosure is rendered inside the headline block instead, against the
          study-area total rather than against the dots — a caveat has to sit
          with the number it qualifies, and two near-identical sentences on
          different denominators is worse than either alone. */}
      {ksiTotal === null && unclassifiedScope.count > 0 && (
        <p className="text-xs text-muted-foreground">
          {unclassifiedScope.count.toLocaleString("en-US")} of the collisions{" "}
          {unclassifiedScope.whole ? "in the area you picked" : "shown"} carry no casualty count
          from the source. {SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT}
        </p>
      )}

      {response?.custodyWarning && <p role="alert" className="text-sm text-destructive">{response.custodyWarning}</p>}


      {nothingRetrieved ? null : <p className="text-xs text-muted-foreground">
        {loading
          ? "Loading crashes…"
          : liveRead
            ? /* Counted off the LIVE points, and against the source's own
                 mappable total rather than the stored query's — mixing the two
                 would describe one dataset with another's denominator. */
              `Showing ${visibleFeatures.length.toLocaleString("en-US")} of ${liveRead.geocodedCount.toLocaleString("en-US")} mappable crashes from this live read, matching these filters.`
            : response?.acquisition === null
              ? /* Nothing is stored for this area yet. The coverage card says
                   so, and "0 of 0" would read as a count somebody made. */
                ""
            : response
              ? /* "AT LEAST" WHEN THE DENOMINATOR IS A FALLBACK. If the count
                   query failed, the route falls back to the number of rows it
                   fetched — which is capped — so stating it flat would claim the
                   study area holds exactly as many crashes as the map drew. */
                `Showing ${response.returnedCount.toLocaleString("en-US")} of ${
                  response.matchedCountIsExact === false ? "at least " : ""
                }${response.matchedCount.toLocaleString("en-US")} crashes matching these filters in view.`
              : bbox ? "No crashes loaded." : null}{" "}
        {/* Rows the query matched and could not render — an unusable coordinate
            pair or a severity outside the vocabulary. Named separately from the
            display cap, because "there are more beyond the cap" sends a planner
            to widen the view while "these are in the table and undrawable"
            sends them to the record. */}
        {response && response.undrawableCount > 0
          ? `${response.undrawableCount.toLocaleString("en-US")} matching ${
              response.undrawableCount === 1 ? "crash" : "crashes"
            } could not be drawn because the stored coordinates or severity value were unusable, so ${
              response.undrawableCount === 1 ? "it is" : "they are"
            } missing from the map rather than absent from the record. `
          : ""}
        {SAFETY_CRASH_DATA_CAVEAT}
      </p>}
            </div>

      {history.length > 0 && (
        <div role="tabpanel" id="safety-panel-history" aria-labelledby="safety-tab-history" hidden={panelTab !== "history"}>
        <section className="rounded-lg border p-4" aria-label="Import history">
          <h2 className="mb-2 text-sm font-medium">Imported crash data</h2>
          <ul className="flex flex-col gap-2 text-sm">
            {history.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{entry.createdAt.slice(0, 10)}</span>
                <span>{entry.sourceLabel ?? "No source"}</span>
                {/* Only a finished retrieval has counts. A failed or unfinished
                    attempt imported nothing, and where no source covers the
                    area nobody counted: those zeros are not counts. */}
                {entry.status !== "ready" ? null : (
                <span className="text-muted-foreground">
                  {/* Reported vs geocoded, always both — an ungeocoded crash is
                      a real crash that cannot be plotted. */}
                  {entry.crashCount.toLocaleString("en-US")} reported,{" "}
                  {entry.geocodedCount.toLocaleString("en-US")} mappable
                </span>
                )}
                <span className="text-muted-foreground">
                  {describeCrashPublicationEvidence(entry.publishedThrough, entry.publishedThroughProvenance)}
                  <CutoffProvenanceLink provenance={entry.publishedThroughProvenance} short />
                </span>
                <span className="text-muted-foreground">
                  {entry.yearsRequested.length === 0
                    ? "requested crash years not recorded"
                    : `Requested crash years: ${[...new Set(entry.yearsRequested)].sort((a, b) => a - b).join(", ")}`}
                  . Requested years do not establish source coverage.
                </span>
                {/*
                  WHERE THIS PULL LOOKED. A crash count with no stated area is a
                  number a planner cannot defend, and this list used to show
                  source, years, counts and status while saying nothing about
                  the place — so an acquisition covering one corridor read
                  identically to one covering a whole county. A tester filed it
                  as a blocker for exactly that reason.

                  It states the extent, which is what is actually recorded, and
                  does NOT invent a place name from a county code. Naming the
                  place means recording it when the pull is made.
                */}
                <span className="text-muted-foreground">
                  {entry.scope
                    ? `covers ≈ ${describeExtentKm2(entry.scope)} km²${
                        entry.scope.countyCode === null
                          ? ""
                          : ` · county code ${entry.scope.countyCode}`
                      }`
                    : "area not recorded for this import"}
                </span>
                <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                  {IMPORT_STATUS_LABELS[entry.status] ?? inWords(entry.status)}
                </span>
                {entry.projectId && (
                  <Link
                    href={`/projects/${entry.projectId}`}
                    className="rounded-full border px-2 py-0.5 text-xs underline-offset-2 hover:underline"
                    aria-label={`Open project ${projectNameById.get(entry.projectId) ?? "linked to this acquisition"}`}
                  >
                    {projectNameById.get(entry.projectId) ?? "Linked project"}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
        </div>
      )}
          </div>

          {/* THE EXPORT IS PINNED TO THE BOTTOM OF THE SIDEBAR, not left at the
              end of a scroll. It is the last thing a planner does with this page
              and it was previously below the map, the record card and the import
              history — a control found by scrolling past everything else.

              The collisions on screen, in a file. Not a re-query written here:
              the same filter selection is serialized through
              `crashFilterSearchParams`, and the file itself is built by the one
              pure builder both the stored route and this browser use, so an
              export can never describe a different query from the one that
              produced it. */}
          {nothingRetrieved ? null : <div className="shrink-0 border-t p-3">
            <CrashExportButton
              workspaceId={workspaceId}
              projectId={projectId || null}
              ingestId={ingest?.id ?? null}
              bbox={bbox}
              filters={filters}
              // A drawn area has no name; its raw geometry is not a label.
              studyAreaLabel={place?.label ?? null}
              liveFeatures={liveRead ? visibleFeatures : null}
              liveRead={liveRead}
              // No study area is the button's own message, unless the reader
              // cannot retrieve. No response is not
              // a count of zero. The route looks only for a finished retrieval
              // of exactly this area, so with none on screen a larger or
              // unfinished one may still hold crashes here. The note then names
              // the next step and claims nothing about storage.
              disabledReason={
                liveRead ? (liveRead.collection.features.length > 0 && visibleFeatures.length === 0 ? NOTHING_MATCHES : null) :
                !bbox ? (editorMustRetrieve ? "Choose a study area first." : null) :
                !response ? "Nothing to export until crashes load." :
                !ingest && response.matchedCount === 0 ? (editorMustRetrieve ? "An editor must retrieve crashes for this area first." : "Retrieve crashes for this area first.") :
                ingest?.status === "no_coverage" ? "No source covers this area, so there is nothing to export." :
                response.custodyWarning ? response.custodyWarning :
                response.matchedCount > 0 ? null :
                NOTHING_MATCHES
              }
            />
          </div>}
        </aside>
      </div>
    </div>
  );
}
