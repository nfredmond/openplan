import { matchRecordedStudyArea } from "@/lib/models/study-area";
import { readCrashStudyAreaCoverage } from "@/lib/safety/crash-study-area";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import {
  checkWorkspaceMembership,
  type WorkspaceMembershipResult,
} from "@/lib/workspaces/membership";
import {
  applyCrashFiltersToQuery,
  CRASH_FILTER_FACETS,
  CRASH_QUERY_PROJECTION,
  CRASH_SEVERITY_BANDS,
  facetAvailability,
  facetValues,
  parseFacetParam,
  restrictCrashQueryToSeverityBand,
  type CrashFilterSelection,
} from "@/lib/safety/crash-filters";
import { toStoredCrashProperties } from "@/lib/safety/crash-properties";
import {
  readSafetyKsiConcentrations,
  readSafetyKsiEquityTracts,
} from "@/lib/safety/ksi-concentrations";
import { CRASH_DIMENSION_COLUMNS, CRASH_KSI_SEVERITIES } from "@/lib/safety/vocabulary";
import { ACS_YEAR } from "@/lib/data-sources/census";
import {
  matchSafetyRoadIdentity,
  readCachedUsRoadContext,
  type SafetyRoadContextFeature,
} from "@/lib/safety/road-context";
import { retainedCrashRoadProvider } from "@/lib/safety/road-provider";
import {
  loadUsTigerRoadContext,
  loadUsTigerRoadLinesNearCrashes,
} from "@/lib/safety/us-road-context-adapter";
import {
  hasCompleteCrashCustody,
  readSafetyCrashEvidenceIngest,
  SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE,
  SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION,
} from "@/lib/safety/crash-evidence";
import {
  buildHighInjuryNetworkForIngest,
  type HighInjuryNetworkSupabaseLike,
} from "@/lib/safety/high-injury-network-loader";
import type { HighInjuryNetworkCrash } from "@/lib/safety/high-injury-network";

/**
 * Crash query for the Safety map and list.
 *
 * Deliberately NOT a `/api/map-features/*` sibling. Those seven routes take no
 * query parameters and hard-cap at `.limit(500)` under PostgREST
 * `max_rows = 1000`, which is fine for the hundreds of rows they serve — but a
 * county crash extract is 10^4-10^5 rows, so 500 arbitrary crashes would be a
 * meaningless map. This route takes an explicit bbox plus severity/mode/year
 * filters, and returns `returnedCount` alongside `matchedCount` so the UI can
 * say "showing N of M in view" instead of silently truncating.
 *
 * ═══ WHY THIS ROUTE ALSO COUNTS SEVERITY BANDS ═══
 *
 * The rows are capped and always will be — a map cannot draw 10^5 points. The
 * page's headline, however, is a count of crash records in the fatal and
 * suspected-serious-injury bands, which a planner may copy into a funding
 * application. It is not a casualty count. Adding it up from the rows this route
 * returned understated it by roughly an order of magnitude on a real run: 1,000
 * crashes drawn against 11,870 matching the study area.
 *
 * You cannot sum what you did not fetch, so the bands are counted in Postgres,
 * one exact HEAD count per band, all built through the SAME `applyFilters`
 * closure the rows and the matched count go through. That is what stops the
 * headline and the map disagreeing: there is one filter definition
 * (`crash-filters.ts`), one interpreter over it, and one scope closure here.
 *
 * NO GROUPED-COUNT MIGRATION, deliberately. `idx_safety_crashes_severity (workspace_id,
 * severity)` already serves this: measured against the local 32,650-row extract,
 * one band count is a 0.2 ms bitmap scan. The alternatives were both worse — a
 * PostgREST grouped aggregate depends on `db-aggregates-enabled`, which is an
 * operator setting a self-hosting agency controls and can turn off, and a new
 * SQL function would have to re-spell every filter in Postgres, which is the
 * second filter definition this module was refactored to eliminate. The two
 * spatial screening outputs below do use narrowly scoped SQL functions because
 * they must inspect every matched point rather than the capped map slice.
 */

const DEFAULT_LIMIT = 2000;
const MAX_LIMIT = 5000;

// The study-area lookup also restores the coverage banner. Keep this literal
// schema-checked and test it against the shared evidence projection.
const AREA_INGEST_COLUMNS = "id, project_id, min_lon, min_lat, max_lon, max_lat, status, source_id, source_label, attribution, severity_completeness, crash_count, geocoded_count, stored_count, truncated, years_requested, created_at, dimension_coverage, party_completeness, party_count, involvement_basis, published_through, published_through_provenance, coverage_state";

const querySchema = z.object({
  workspaceId: z.string().uuid(),
  /** Exact acquisition named by the coverage banner. */
  ingestId: z.string().uuid().optional(),
  matchArea: z.literal("true").optional(),
  /**
   * Optional project scope. Crashes carry no project link themselves — the
   * INGEST is the acquisition unit — so this filter resolves the project's
   * ingests first and returns only crashes stored by those acquisitions.
   */
  projectId: z.string().uuid().optional(),
  roadContextCountry: z.literal("US").optional(),
  minLon: z.coerce.number().min(-180).max(180),
  minLat: z.coerce.number().min(-90).max(90),
  maxLon: z.coerce.number().min(-180).max(180),
  maxLat: z.coerce.number().min(-90).max(90),
  yearFrom: z.coerce.number().int().min(1900).max(2100).optional(),
  yearTo: z.coerce.number().int().min(1900).max(2100).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  /**
   * Answer one part of the response instead of all of it. Only the crash-
   * location ranking can be asked for alone: it is the part a transient
   * upstream failure can drop while the totals load (KI-2026-09-05-027), and
   * the page retries it without another acquisition or a full reload.
   */
  part: z.literal("ksi_concentrations").optional(),
});

/**
 * THE FACET FILTERS ARE NOT SPELLED HERE.
 *
 * They used to be: a hand-written `severity` refinement and a `mode` enum, whose
 * twin lived in `safety-workspace.tsx` for the live lane and was documented as
 * having been "written to mirror" this one. Both are now generated from
 * `CRASH_FILTER_FACETS`, so a facet cannot be filterable in one lane and dead in
 * the other. `parseFacetParam` returns null — not an empty list — for a value
 * outside the vocabulary, which is what turns a typo into a 400 rather than into
 * a silently unfiltered total.
 *
 * `mode` is gone as a parameter name. It was a single-choice enum over two of
 * the three involvement flags; `involvement` is the multi-select over all three,
 * and motorcyclists are reachable for the first time.
 */
function parseFacetSelection(params: URLSearchParams): CrashFilterSelection | null {
  const selection: CrashFilterSelection = {};
  for (const facet of CRASH_FILTER_FACETS) {
    const parsed = parseFacetParam(facet, params.get(facet.id));
    if (parsed === null) return null;
    if (parsed.length > 0) selection[facet.id] = parsed;
  }
  return selection;
}

function membershipErrorResponse(result: Extract<WorkspaceMembershipResult, { ok: false }>) {
  if (result.kind === "schema_pending") {
    return NextResponse.json(
      {
        error: "Safety schema is not available yet",
        hint: "Apply the latest Supabase migrations before querying crash data.",
      },
      { status: 503 }
    );
  }
  if (result.kind === "not_member") {
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  }
  return NextResponse.json({ error: "Failed to verify workspace membership" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const audit = createApiAuditLogger("safety.crashes.list", request);
  const startedAt = Date.now();

  try {
    const parsed = querySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams.entries())
    );
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid crash query parameters" }, { status: 400 });
    }

    const query = parsed.data;
    if (query.minLon >= query.maxLon || query.minLat >= query.maxLat) {
      return NextResponse.json({ error: "Invalid bounding box" }, { status: 400 });
    }

    const facetSelection = parseFacetSelection(request.nextUrl.searchParams);
    if (facetSelection === null) {
      return NextResponse.json({ error: "Invalid crash query parameters" }, { status: 400 });
    }
    const selection: CrashFilterSelection = {
      ...facetSelection,
      ...(query.yearFrom === undefined ? {} : { yearFrom: query.yearFrom }),
      ...(query.yearTo === undefined ? {} : { yearTo: query.yearTo }),
    };

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const membership = await checkWorkspaceMembership(supabase, user.id, query.workspaceId);
    if (!membership.ok) {
      return membershipErrorResponse(membership);
    }

    const limit = query.limit ?? DEFAULT_LIMIT;

    // Resolve one exact acquisition. Repeated pulls commonly overlap, so a
    // union would double-count observed crashes while the banner describes one
    // source pull. The requested id is tenant- and project-scoped; without one,
    // fall back to the newest acquisition in the current context.
    const ingests = query.matchArea
      ? supabase.from("safety_crash_ingests").select(AREA_INGEST_COLUMNS)
      : supabase.from("safety_crash_ingests").select(SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION);
    let ingestLookup = ingests
      .eq("workspace_id", query.workspaceId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (query.ingestId) ingestLookup = ingestLookup.eq("id", query.ingestId);
    // Search the selected area before taking the newest row, as on page load.
    // Other map consumers can still request a viewport within a larger import.
    const matchingArea = !query.ingestId && query.matchArea;
    if (matchingArea) {
      ingestLookup = matchRecordedStudyArea(ingestLookup.eq("status", "ready"), query);
    }
    if (query.projectId) {
      ingestLookup = ingestLookup.eq("project_id", query.projectId);
    } else {
      ingestLookup = ingestLookup.is("project_id", null);
    }
    const { data: ingestRows, error: ingestError } = await ingestLookup;
    if (ingestError) {
        audit.warn("safety_crash_project_scope_failed", {
          workspaceId: query.workspaceId,
          error: ingestError.message,
        });
        return NextResponse.json(
          { error: "Failed to resolve the project's crash acquisitions" },
          { status: 500 }
        );
    }
    const acquisitionRow = (ingestRows as unknown as Record<string, unknown>[] | null)?.[0];
    const acquisition = acquisitionRow ? readSafetyCrashEvidenceIngest(acquisitionRow) : null;
    const activeIngestId = acquisition?.id;
    if (!activeIngestId) {
        return NextResponse.json(
          {
            type: "FeatureCollection",
            features: [],
            returnedCount: 0,
            matchedCount: 0,
            undrawableCount: 0,
            severityTotals: null,
            // A place picked for the first time has no import yet. That is where
            // the page starts, not a custody failure, so it carries no warning.
            ...(matchingArea
              ? { acquisition: null }
              : { custodyWarning: "No retrieved crashes are available here. No crash count has been established." }),
            ksiConcentrations: null,
            roadContext: [],
            roadContextCoverageLimit: "No crash acquisition is attached to this project, so no concentration can be matched to a road.",
            ksiEquityTracts: null,
            ksiEquityDemographicSource: { label: "U.S. Census ACS 5-year", vintage: ACS_YEAR },
            highInjuryNetwork: null,
            truncated: false,
            limit,
          },
          { status: 200 }
        );
    }

    const retained = await supabase.from("safety_crashes")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", query.workspaceId).eq("ingest_id", activeIngestId);
    if (!acquisition || acquisition.status !== "ready"
      || !hasCompleteCrashCustody(acquisition, retained.error ? null : retained.count)) {
      return NextResponse.json({
        type: "FeatureCollection", features: [], returnedCount: 0, matchedCount: 0,
        matchedCountIsExact: false, undrawableCount: 0, severityTotals: null,
        ksiConcentrations: null, ksiEquityTracts: null, roadContext: null,
        roadContextCoverageLimit: SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE,
        custodyWarning: SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE,
        highInjuryNetwork: { status: "unavailable", reason: "custody_unavailable", basis: null },
        truncated: false, limit,
      });
    }

    // RLS scopes reads to workspace members; the explicit workspace filter keeps
    // the query planner honest and the intent obvious. The two queries are built
    // separately so each `select()` stays a string literal — supabase-js infers
    // row types from it, and a conditional expression defeats that.
    type CrashFilterable = {
      eq: (column: string, value: unknown) => CrashFilterable;
      gte: (column: string, value: unknown) => CrashFilterable;
      lte: (column: string, value: unknown) => CrashFilterable;
      in: (column: string, values: readonly unknown[]) => CrashFilterable;
      or: (filter: string) => CrashFilterable;
    };

    // Scope first (workspace, viewport, project), then the shared facet
    // interpreter. The scope predicates stay here because they are not filters a
    // planner chooses — they are the boundary of what this request may see.
    const applyFilters = <T>(builder: T): T => {
      let q = builder as unknown as CrashFilterable;
      q = q
        .eq("workspace_id", query.workspaceId)
        .gte("longitude", query.minLon)
        .lte("longitude", query.maxLon)
        .gte("latitude", query.minLat)
        .lte("latitude", query.maxLat);

      q = q.eq("ingest_id", activeIngestId);

      return applyCrashFiltersToQuery(q, selection) as unknown as T;
    };

    // ONE band, counted in Postgres, under the planner's own filters. Built by
    // handing the same `applyFilters` closure a head-count query and appending
    // the registry's own severity predicate — never by rebuilding the filters.
    const countBand = (band: string) =>
      restrictCrashQueryToSeverityBand(
        applyFilters(supabase.from("safety_crashes").select("id", { count: "exact", head: true })),
        band
      );

    const roadContextResult = query.projectId
      ? await supabase
          .from("safety_road_context_features")
          .select("id, road_name, geometry_geojson, source_id, source_vintage, cached_at")
          .eq("workspace_id", query.workspaceId)
          .eq("project_id", query.projectId)
          .limit(2000)
      : { data: [], error: null };
    let networkRoadRows: Array<{
      id: string;
      name: string | null;
      geometry_geojson: unknown;
      source: string | null;
      vintage: string | null;
    }> = [];
    if (query.projectId) {
      try {
        const modelVersionsResult = await supabase
          .from("models")
          .select("network_package_version_id")
          .eq("workspace_id", query.workspaceId)
          .eq("project_id", query.projectId)
          .not("network_package_version_id", "is", null)
          .order("updated_at", { ascending: false })
          .limit(10);
        const versionIds = Array.from(new Set(
          (modelVersionsResult.data ?? []).flatMap((row) =>
            typeof row.network_package_version_id === "string"
              ? [row.network_package_version_id]
              : []
          )
        ));
        if (!modelVersionsResult.error && versionIds.length > 0) {
          const [versionsResult, corridorsResult] = await Promise.all([
            supabase
              .from("network_package_versions")
              .select("id, version_name, created_at, manifest_json")
              .in("id", versionIds),
            supabase
              .from("network_corridors")
              .select("id, package_version_id, corridor_name, geometry_geojson")
              .in("package_version_id", versionIds)
              .limit(2000),
          ]);
          if (!versionsResult.error && !corridorsResult.error) {
            const versions = new Map(
              (versionsResult.data ?? []).map((version) => [version.id, version])
            );
            networkRoadRows = (corridorsResult.data ?? []).map((corridor) => {
              const version = versions.get(corridor.package_version_id);
              const manifest = version?.manifest_json && typeof version.manifest_json === "object"
                ? version.manifest_json as Record<string, unknown>
                : {};
              const source = [
                manifest.network_source,
                manifest.source,
                manifest.provider,
              ].find((value): value is string => typeof value === "string") ?? null;
              const vintage = [
                manifest.source_vintage,
                manifest.downloaded_at,
                version?.version_name,
                version?.created_at,
              ].find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? null;
              return {
                id: corridor.id,
                name: corridor.corridor_name,
                geometry_geojson: corridor.geometry_geojson,
                source,
                vintage,
              };
            });
          }
        }
      } catch {
        // Optional cached model context. Absence or a pending schema never
        // blocks crash evidence; the response below discloses the missing road identity.
      }
    }
    const usableRoadContext = readCachedUsRoadContext([
      ...(roadContextResult.error ? [] : roadContextResult.data ?? []).map((row) => ({
        id: row.id,
        name: row.road_name,
        geometry_geojson: row.geometry_geojson,
        source: row.source_id,
        vintage: row.source_vintage,
        cached_at: row.cached_at,
      })),
      ...networkRoadRows,
    ]);
    let roadContext = roadContextResult.error && usableRoadContext.length === 0
      ? null
      : usableRoadContext;
    // The network ranks only the project's frozen Safety road lines, the same
    // ones a report reads back, so a segment saved here is found there. Model
    // network corridors stay road-name context only.
    let networkRoads: SafetyRoadContextFeature[] | null = roadContextResult.error
      ? null
      : readCachedUsRoadContext(
          (roadContextResult.data ?? []).map((row) => ({
            id: row.id,
            name: row.road_name,
            geometry_geojson: row.geometry_geojson,
            source: row.source_id,
            vintage: row.source_vintage,
            cached_at: row.cached_at,
          }))
        );
    let roadContextCoverageLimit = roadContext === null
      ? "Cached road evidence could not be read. Road identity is unavailable, not absent."
      : roadContext.length === 0
        ? "No cached named TIGER/Line or OpenStreetMap road geometry is attached to this project. Coordinates remain the source location."
        : "Road names are nearest-line matches within 150 meters against cached named roads only. Unnamed and uncached roads are outside this context.";
    if (roadContextResult.error) {
      audit.warn("safety_road_context_unavailable", {
        workspaceId: query.workspaceId,
        error: roadContextResult.error.message,
      });
    }

    // Built once and awaited by whichever branch below runs. A PostgREST
    // request is lazy, so building it here sends nothing on its own.
    const concentrationRequest = supabase.rpc("safety_ksi_concentrations_for_ingests", {
      p_workspace_id: query.workspaceId,
      p_min_lon: query.minLon,
      p_min_lat: query.minLat,
      p_max_lon: query.maxLon,
      p_max_lat: query.maxLat,
      p_project_id: query.projectId ?? null,
      p_severities: [...CRASH_KSI_SEVERITIES],
      p_radius_meters: 150,
      p_min_points: 2,
      p_result_limit: 10,
      p_ingest_ids: [activeIngestId],
    });

    const fetchesUsRoads = retainedCrashRoadProvider([acquisition], [activeIngestId]) === "us-census-tiger-line";

    /** Freeze fetched road lines in the project cache. False when the write failed. */
    const storeRoadLines = async (roads: readonly SafetyRoadContextFeature[]): Promise<boolean> => {
      if (!query.projectId || roads.length === 0) return false;
      try {
        const serviceSupabase = createServiceRoleClient();
        const { error: cacheError } = await serviceSupabase
          .from("safety_road_context_features")
          .upsert(
            roads.map((road) => ({
              workspace_id: query.workspaceId,
              project_id: query.projectId,
              country_code: "US",
              source_id: road.sourceId,
              source_label: road.sourceLabel,
              source_vintage: road.vintage,
              source_feature_id: road.id,
              road_name: road.name,
              geometry_geojson: road.geometry,
            })),
            { onConflict: "workspace_id,project_id,source_id,source_vintage,source_feature_id" },
          );
        if (cacheError) throw cacheError;
        return true;
      } catch (cacheError) {
        audit.warn("safety_road_context_cache_write_failed", {
          workspaceId: query.workspaceId,
          projectId: query.projectId,
          error: cacheError instanceof Error ? cacheError.message : "unknown",
        });
        return false;
      }
    };

    /**
     * US TIGER/Line roads near the ranked concentration points, read at most
     * once per request when the project has no cached road lines, and cached.
     */
    let roadLinesRequested = false;
    const fetchConcentrationRoads = async (
      concentrations: ReturnType<typeof readSafetyKsiConcentrations> | null
    ) => {
      if (
        roadLinesRequested
        || !fetchesUsRoads
        || !concentrations
        || concentrations.length === 0
        || roadContext === null
        || roadContext.length > 0
      ) return;
      roadLinesRequested = true;
      const tigerContext = await loadUsTigerRoadContext(concentrations);
      roadContext = tigerContext.roads;
      roadContextCoverageLimit = tigerContext.coverageLimit;
      if (networkRoads !== null && networkRoads.length === 0) networkRoads = tigerContext.roads;
      await storeRoadLines(tigerContext.roads);
    };

    /**
     * The ranking with each concentration's nearest named road. When the
     * project has no cached road lines, US TIGER/Line roads are read for the
     * ranked points and cached. Null when the ranking itself could not be read.
     */
    const rankConcentrations = async (
      concentrationResult: Awaited<typeof concentrationRequest>
    ) => {
      const parsedKsiConcentrations = concentrationResult.error
        ? null
        : readSafetyKsiConcentrations(concentrationResult.data);
      await fetchConcentrationRoads(parsedKsiConcentrations);
      if (concentrationResult.error) {
        audit.warn("safety_ksi_concentrations_unavailable", {
          workspaceId: query.workspaceId,
          part: query.part ?? "all",
          error: concentrationResult.error.message,
        });
      }
      return parsedKsiConcentrations?.map((concentration) => ({
        ...concentration,
        roadIdentity: matchSafetyRoadIdentity(
          concentration.longitude,
          concentration.latitude,
          roadContext ?? []
        ),
      })) ?? null;
    };

    // THE RANKING ALONE. No rows, totals, tract burden or high-injury network
    // are read, so a retry costs one ranking query and cannot change a figure
    // already on the page. A failure is an error status, never an empty list:
    // an empty ranking means no two severe crashes were close together.
    if (query.part === "ksi_concentrations") {
      const ksiConcentrations = await rankConcentrations(await concentrationRequest);
      if (ksiConcentrations === null) {
        return NextResponse.json(
          { error: "The crash-location ranking could not be read.", ksiConcentrations: null },
          { status: 503 }
        );
      }
      audit.info("safety_ksi_concentrations_loaded", {
        workspaceId: query.workspaceId,
        part: query.part,
        count: ksiConcentrations.length,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json(
        { part: query.part, ksiConcentrations, roadContext, roadContextCoverageLimit },
        { status: 200 }
      );
    }

    // Reuse the existing severity totals. Each other visible option adds one
    // predicate to the same scoped query, including overlapping involvement flags.
    const countFacets = () => Promise.all(CRASH_FILTER_FACETS
      .filter((facet) => facet.id !== "severity" && !facetAvailability(facet, acquisition.dimensionCoverage).disabled)
      .map(async (facet) => {
        const chosen = selection[facet.id];
        const values = facetValues(facet).filter((value) => !chosen?.length || chosen.includes(value));
        const counts = await Promise.all(values.map(async (value) => {
          const scoped = applyFilters(supabase.from("safety_crashes").select("id", { count: "exact", head: true }));
          const { count, error } = await applyCrashFiltersToQuery(scoped, { [facet.id]: [value] });
          return [value, !error && Number.isSafeInteger(count) ? count : null];
        }));
        return [facet.id, Object.fromEntries(counts)];
      }));

    const [countResult, rowsResult, bandResults, facetResults, concentrationResult, equityResult] = await Promise.all([
      applyFilters(supabase.from("safety_crashes").select("id", { count: "exact", head: true })),
      applyFilters(supabase.from("safety_crashes").select(CRASH_QUERY_PROJECTION))
        .order("collision_date", { ascending: false, nullsFirst: false })
        .limit(limit),
      Promise.all(CRASH_SEVERITY_BANDS.map((band) => countBand(band))),
      countFacets(),
      concentrationRequest,
      supabase.rpc("safety_ksi_tract_burden_for_ingests", {
        p_workspace_id: query.workspaceId,
        p_min_lon: query.minLon,
        p_min_lat: query.minLat,
        p_max_lon: query.maxLon,
        p_max_lat: query.maxLat,
        p_project_id: query.projectId ?? null,
        p_severities: [...CRASH_KSI_SEVERITIES],
        p_result_limit: 10,
        p_ingest_ids: [activeIngestId],
      }),
    ]);

    if (rowsResult.error) {
      audit.warn("safety_crash_list_failed", {
        workspaceId: query.workspaceId,
        error: rowsResult.error.message,
      });
      return NextResponse.json({ error: "Failed to load crash data" }, { status: 500 });
    }

    const rows = (rowsResult.data ?? []) as unknown as Array<Record<string, unknown>>;
    const exactMatchedCount =
      !countResult.error && typeof countResult.count === "number" && Number.isFinite(countResult.count)
        ? countResult.count
        : null;
    const matchedCount = exactMatchedCount ?? rows.length;
    // WHETHER THAT DENOMINATOR IS THE REAL ONE. When the count query fails the
    // fallback is the number of rows fetched, which is capped — so "showing
    // 1,000 of 1,000" would assert that the study area holds exactly a thousand
    // crashes, the same understatement this route's band counts exist to end.
    // The flag lets the page say "at least" instead of stating a total it does
    // not have.
    const matchedCountIsExact = exactMatchedCount !== null;

    /**
     * ONE TOTAL PER SEVERITY BAND, over every crash the filters matched.
     *
     * ALL OR NOTHING, and never a fabricated zero. If any band's count could not
     * be read, the whole map is `null` — a partial map would present a band that
     * failed to count as a band with no crashes in it, and on this page a zero in
     * the fatal row is the most damaging wrong number the product can publish.
     * `null` means "not counted"; it never means "none".
     */
    const bandCounts = CRASH_SEVERITY_BANDS.map((band, index) => {
      const result = bandResults[index];
      const count = result?.error ? null : result?.count;
      return typeof count === "number" && Number.isFinite(count)
        ? ([band, count] as const)
        : null;
    });
    const severityTotals = bandCounts.every((entry) => entry !== null)
      ? Object.fromEntries(bandCounts as ReadonlyArray<readonly [string, number]>)
      : null;
    if (severityTotals === null) {
      audit.warn("safety_crash_severity_totals_unavailable", {
        workspaceId: query.workspaceId,
        bands: CRASH_SEVERITY_BANDS.filter((_, index) => bandCounts[index] === null),
      });
    }

    const ksiEquityTracts = equityResult.error
      ? null
      : readSafetyKsiEquityTracts(equityResult.data);
    if (equityResult.error) {
      audit.warn("safety_ksi_equity_unavailable", {
        workspaceId: query.workspaceId,
        error: equityResult.error.message,
      });
    }

    // The high-injury network reads its own severe crashes rather than the
    // capped map rows, and uses only the year filters: it ranks road pieces by
    // every mode of fatal or serious-injury crash, not the facets on screen.
    const networkYears = (acquisition.yearsRequested ?? []).filter((year) =>
      (query.yearFrom === undefined || year >= query.yearFrom) &&
      (query.yearTo === undefined || year <= query.yearTo)
    );
    /**
     * ROAD LINES NEAR THE RANKED CRASHES, NOT ONLY NEAR CONCENTRATIONS. A
     * fatal-only source, or a rural place whose severe crashes never pair up,
     * has no concentration to fetch roads for, and its network fell back to
     * coordinate squares (D20). With no stored lines, US TIGER/Line roads are
     * read near every ranked crash and frozen; only frozen lines rank, so a
     * saved segment is found again in the report. Too many locations falls
     * back to the concentration points, as before. A failed read keeps the
     * grid and is not retried through the concentration lookup.
     */
    const loadNetworkRoads = fetchesUsRoads
      && query.projectId
      && networkRoads !== null
      && networkRoads.length === 0
      && roadContext !== null
      ? async (crashes: readonly HighInjuryNetworkCrash[]): Promise<SafetyRoadContextFeature[]> => {
          const load = await loadUsTigerRoadLinesNearCrashes(crashes);
          if (load.status === "too_many_locations" || load.status === "too_many_lines") {
            await fetchConcentrationRoads(
              concentrationResult.error ? null : readSafetyKsiConcentrations(concentrationResult.data)
            );
            return networkRoads ?? [];
          }
          roadLinesRequested = true;
          if (load.status !== "read" || load.roads.length === 0) {
            audit.warn("safety_road_lines_unavailable", { workspaceId: query.workspaceId, status: load.status });
            return [];
          }
          roadContext = [...(roadContext ?? []), ...load.roads];
          roadContextCoverageLimit = "Road names are nearest-line matches within 150 meters against cached U.S. Census TIGER/Line road responses. Unnamed roads and roads outside the queried crash buffers are excluded.";
          if (!(await storeRoadLines(load.roads))) return [];
          networkRoads = load.roads;
          return load.roads;
        }
      : undefined;
    const highInjuryNetwork = await buildHighInjuryNetworkForIngest(
      supabase as unknown as HighInjuryNetworkSupabaseLike,
      {
        workspaceId: query.workspaceId,
        ingestId: activeIngestId,
        severityCompleteness: acquisition.severityCompleteness,
        bbox: { minLon: query.minLon, minLat: query.minLat, maxLon: query.maxLon, maxLat: query.maxLat },
        years: networkYears,
        includePatterns: acquisition.severityCompleteness !== "fatal_only" &&
          CRASH_FILTER_FACETS.some(facet => facet.kind === "in" && facet.column === CRASH_DIMENSION_COLUMNS.collision_type &&
            ["supplied", "partial"].includes(facetAvailability(facet, acquisition.dimensionCoverage).state)),
        yearFrom: query.yearFrom,
        yearTo: query.yearTo,
        roads: networkRoads,
        loadRoads: loadNetworkRoads,
        namingRoads: roadContext ?? [],
      }
    );
    const ksiConcentrations = await rankConcentrations(concentrationResult);
    if (highInjuryNetwork.status === "unavailable") {
      audit.warn("safety_high_injury_network_unavailable", {
        workspaceId: query.workspaceId,
        reason: highInjuryNetwork.reason,
      });
    }

    // Built through the shared reader so this route and the shared backdrop
    // layer cannot disagree about what a row means — in particular about a
    // casualty count the source never supplied, which must stay null and never
    // become a zero that reads as "nobody was hurt".
    const features = rows.flatMap((row) => {
      const properties = toStoredCrashProperties(row);
      if (!properties) return [];
      const longitude = Number(row.longitude);
      const latitude = Number(row.latitude);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return [];
      return [
        {
          // GeoJSON so the map can consume it directly.
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [longitude, latitude] },
          properties,
        },
      ];
    });

    // Rows the response could not render honestly. Reported rather than
    // swallowed: silently returning fewer features than were matched is how a
    // count on screen stops agreeing with the record behind it.
    const undrawableCount = rows.length - features.length;

    audit.info("safety_crash_list_loaded", {
      workspaceId: query.workspaceId,
      returnedCount: features.length,
      matchedCount,
      undrawableCount,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      {
        type: "FeatureCollection",
        features,
        // Load-bearing for honest UI copy: "showing N of M crashes in view".
        returnedCount: features.length,
        matchedCount,
        matchedCountIsExact,
        undrawableCount,
        /**
         * THE STUDY-AREA TOTAL, per band — what the page's KSI headline is built
         * from. It is NOT derived from `features`: those are capped, and adding
         * them up is exactly the understatement this field exists to end.
         */
        severityTotals,
        facetTotals: Object.fromEntries(facetResults),
        acquisition: query.matchArea ? {
          ...acquisition,
          coverageState: acquisitionRow?.coverage_state,
          fetchError: null,
          studyArea: readCrashStudyAreaCoverage(acquisition.dimensionCoverage),
        } : undefined,
        ksiConcentrations,
        roadContext,
        roadContextCoverageLimit,
        ksiEquityTracts,
        ksiEquityDemographicSource: { label: "U.S. Census ACS 5-year", vintage: ACS_YEAR },
        highInjuryNetwork,
        truncated: features.length + undrawableCount < matchedCount,
        limit,
      },
      { status: 200 }
    );
  } catch (error) {
    audit.error("safety_crash_list_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json({ error: "Unexpected error while loading crash data" }, { status: 500 });
  }
}
