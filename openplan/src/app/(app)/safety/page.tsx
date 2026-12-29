import Link from "next/link";
import { readReportSafetyActionPlan } from "@/lib/reports/safety-action-plan";
import { redirect } from "next/navigation";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import {
  HOME_GEOGRAPHY_COLUMNS,
  parseWorkspaceHomeGeography,
  placeOfRecordFromHomeGeography,
} from "@/lib/workspaces/home-geography";
import { placeOfRecordFromProject } from "@/lib/projects/project-place";
import {
  resolveStudyArea,
  STUDY_AREA_BBOX_TOLERANCE,
  studyAreaBboxesMatch,
  summarizeCorridorText,
} from "@/lib/models/study-area";
import { resolvePublicBasemapConfig } from "@/lib/cartographic/basemaps";
import { resolvePublicMapboxToken } from "@/lib/mapbox/public-token";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { StateBlock } from "@/components/ui/state-block";
import { OperatorDetail, ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { setupPendingSentence } from "@/lib/ui/setup-pending";
import { SafetyWorkspace } from "@/components/safety/safety-workspace";
import { PlanningContextStrip } from "@/components/projects/planning-context-strip";
import { resolvePlanningContext } from "@/lib/projects/planning-context";
import {
  crashAcquisitionHasResult,
  type SafetyIngestHistoryEntry,
  type SafetyIngestSummary,
  type SafetyProjectOption,
} from "@/lib/safety/client-types";

import { moduleMetadata } from "@/lib/ui/page-title";
import { readCrashStudyAreaCoverage } from "@/lib/safety/crash-study-area";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";

export const metadata = moduleMetadata("Safety");

const INGEST_SUMMARY_COLUMNS = "id,project_id,source_id,source_label,attribution,coverage_state,severity_completeness,status,crash_count,geocoded_count,truncated,years_requested,published_through,published_through_provenance,fetch_error,created_at,min_lon,min_lat,max_lon,max_lat,county_code,dimension_coverage";

/**
 * `?projectId=` is how this page is TOLD which project it was opened for.
 *
 * Before it existed, Safety had no way to know: it read the workspace's home
 * geography and nothing else, so an MPO whose workspace home is a county but
 * whose projects are corridors or cities retrieved crashes for the whole county
 * every time, without being told that a narrower area of record existed. The
 * parameter is optional — a planner who opens Safety directly still gets the
 * workspace-home behavior, disclosed as such.
 */
type SafetyPageSearchParams = Promise<{ projectId?: string | string[] }>;

/** First value of a repeatable query parameter, trimmed, or null. */
function singleParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first?.trim() || null;
}

type ProjectPlaceRowWithIdentity = Parameters<typeof placeOfRecordFromProject>[0] & {
  id: string;
  name: string | null;
};

/**
 * Column-level variant of `looksLikePendingSchema`, mirroring the one in
 * models/[modelId]/page.tsx.
 *
 * A deployment that has not applied the workspace home-geography
 * (20260723000005) or project place (20260728000009) migration answers 42703 for
 * the columns below. That is not a read failure worth disclosing by name — the
 * deployment simply cannot carry an area of record yet, and preselecting nothing
 * already says so. Classify first; collect what is left.
 */
function looksLikePendingPlaceColumns(message: string | null | undefined) {
  return /column .* does not exist|schema cache/i.test(message ?? "");
}

export default async function SafetyPage({
  searchParams,
}: {
  searchParams?: SafetyPageSearchParams;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);
  if (!membership) {
    return (
      <section className="module-page">
        <div className="module-intro-card">
          <h1 className="module-section-title">Workspace access required</h1>
          <p className="module-note">
            You need to belong to a workspace to review its crash data: reported collisions
            retrieved from the source agency, mapped for screening-level safety analysis.
          </p>
          <div className="module-inline-list">
            <Link className="module-inline-item" href="/projects">
              Projects
            </Link>
            <Link className="module-inline-item" href="/dashboard">
              Dashboard
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const workspaceId = membership.workspace_id;
  const requestedProjectId = singleParam((await searchParams)?.projectId);

  // The two reads that decide which area this page opens on. Both are registered
  // here, because an area that loaded from the wrong place — or failed to load
  // at all — must not arrive on screen as a plain preselection.
  const reads = new ReadFailureLog();

  // The workspace's stated home geography and, when this page was opened for a
  // project, that project's area of record. Read here rather than in the client
  // component so no map surface fetches geography ad hoc. A missing column
  // (migration not applied) yields an error and no row, which narrows to an
  // empty place — the un-prefilled behavior, not a guessed one.
  const [workspaceResult, projectResult] = await Promise.all([
    supabase.from("workspaces").select(HOME_GEOGRAPHY_COLUMNS).eq("id", workspaceId).maybeSingle(),
    requestedProjectId
      ? supabase
          .from("projects")
          // Spelled out rather than interpolating PROJECT_PLACE_COLUMNS: a
          // template literal breaks supabase-js inference, and a projection
          // this guard cannot read as a literal is one
          // reference-count-projection-guard.test.ts silently stops checking.
          // The full place row INCLUDING geometry — the scope variant omits it
          // deliberately, and geometry is what makes an area seedable.
          .select(
            "id, name, place_source, place_kind, place_ref, place_label, place_country_code, place_subdivision_code, place_min_lon, place_min_lat, place_max_lon, place_max_lat, place_geometry_geojson, place_set_at"
          )
          .eq("id", requestedProjectId)
          // Scoped to this workspace on purpose: the id arrives from the URL, so
          // "a project by that id exists somewhere" is not the question. RLS
          // would refuse another workspace's row anyway; saying it here makes
          // "not in this workspace" an answer the page can explain rather than
          // an empty result it has to guess at.
          .eq("workspace_id", workspaceId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (!looksLikePendingPlaceColumns(workspaceResult.error?.message)) {
    reads.check("this workspace's home geography", workspaceResult);
  }

  const projectSchemaPending =
    Boolean(requestedProjectId) && looksLikePendingPlaceColumns(projectResult.error?.message);
  const projectUnreadable =
    Boolean(requestedProjectId) && !projectSchemaPending
      ? reads.check("the project this page was opened for", projectResult)
      : false;

  const projectRow = (projectResult.data ?? null) as ProjectPlaceRowWithIdentity | null;
  const planningContext = resolvePlanningContext(
    requestedProjectId,
    projectRow,
    requestedProjectId && (projectUnreadable || projectSchemaPending)
      ? projectResult.error ?? { message: "Project context could not be read." }
      : null
  );

  // Precedence lives in `resolveStudyArea`, stated once for the whole app: the
  // project's own area outranks the workspace home, and nothing here can invent
  // a place when neither carries one.
  const studyArea = resolveStudyArea({
    project: placeOfRecordFromProject(projectRow),
    workspaceHome: placeOfRecordFromHomeGeography(parseWorkspaceHomeGeography(workspaceResult.data)),
  });

  /**
   * Why the requested project's area is NOT the one on screen, when it isn't.
   *
   * A planner who opened this page for a project intends to retrieve crashes for
   * that project's area. Falling through to the workspace's county is the
   * documented precedence and it is labeled as such below — but leaving the
   * fall-through unexplained would let a county-wide retrieval pass for a
   * corridor-scoped one. Each branch names a different thing to do about it.
   */
  const projectAreaNotice = !requestedProjectId
    ? null
    : projectSchemaPending
      ? setupPendingSentence("Nothing could be inherited from the project this page was opened for.")
      : projectUnreadable
        ? "This page was opened for a project whose record could not be read, so its study area could not be used. The area below is whatever this workspace had already stated, not that project's."
        : !projectRow
          ? "This page was opened for a project that is not in this workspace, so its study area could not be used. The area below is whatever this workspace had already stated."
          : studyArea.origin !== "project"
            ? `${projectRow.name ?? "That project"} has no study area of its own yet, so nothing could be inherited from it. Set one on the project record and this page will open on it.`
            : null;

  // Keep recent history separate from current-area coverage. Failed reads are
  // disclosed, rather than described as an agency with no crash acquisitions.
  const currentStudyAreaBbox = summarizeCorridorText(studyArea.corridorText).bbox;
  // Select current coverage before limiting the display history. Unrelated
  // acquisitions must not push this area's retained source out of its banner.
  // Built fresh for each read: a query builder is changed by every filter.
  const currentAreaIngests = (bbox: NonNullable<typeof currentStudyAreaBbox>) => {
    let query = supabase
      .from("safety_crash_ingests")
      .select(INGEST_SUMMARY_COLUMNS)
      .eq("workspace_id", workspaceId);
    query = requestedProjectId
      ? query.eq("project_id", requestedProjectId)
      : query.is("project_id", null);
    for (const [column, bound] of [
      ["min_lon", bbox.minLon],
      ["min_lat", bbox.minLat],
      ["max_lon", bbox.maxLon],
      ["max_lat", bbox.maxLat],
    ] as const) {
      query = query
        .gte(column, bound - STUDY_AREA_BBOX_TOLERANCE)
        .lte(column, bound + STUDY_AREA_BBOX_TOLERANCE);
    }
    return query;
  };
  const [ingestsResult, currentIngestResult, lastGoodIngestResult, projectsResult, reportsResult, calendar] = await Promise.all([
    supabase
      .from("safety_crash_ingests")
      .select(INGEST_SUMMARY_COLUMNS)
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(8),
    currentStudyAreaBbox
      ? currentAreaIngests(currentStudyAreaBbox).order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
    // The newest retrieval that succeeded for this same area. A newer attempt
    // that failed or never finished must not hide it.
    currentStudyAreaBbox
      ? currentAreaIngests(currentStudyAreaBbox).eq("status", "ready").order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("projects")
      .select("id, name, status")
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .limit(200),
    requestedProjectId
      ? supabase
          .from("reports")
          .select("id, title, report_type, land_use_plan_id, metadata_json")
          .eq("workspace_id", workspaceId)
          .eq("project_id", requestedProjectId)
          .order("updated_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [], error: null }),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);

  const historyReadFailed = reads.check("this workspace's crash imports", ingestsResult);
  const newestIngestReadFailed = reads.check("this study area's crash acquisition", currentIngestResult);
  reads.check("this workspace's projects", projectsResult);
  reads.check("this project's reports", reportsResult);
  const ingestRows = ingestsResult.data;
  const projectRows = projectsResult.data;

  /** Read the recorded extent, or null when the row has none. */
  function readIngestScope(row: Record<string, unknown>) {
    const numbers = [row.min_lon, row.min_lat, row.max_lon, row.max_lat].map((value) => {
      if (value === null || value === undefined || value === "") return Number.NaN;
      return typeof value === "number" ? value : Number(value);
    });
    if (!numbers.every((value) => Number.isFinite(value))) return null;
    const [minLon, minLat, maxLon, maxLat] = numbers;
    const countyCode = typeof row.county_code === "number" ? row.county_code : null;
    return { minLon, minLat, maxLon, maxLat, countyCode };
  }

  // The banner and map both describe ONE acquisition. Project attachment alone
  // is not enough: a project's area can change, and an unattached acquisition
  // can belong to an older workspace home. Only an acquisition whose recorded
  // extent matches the area currently on screen may become the banner.
  const currentAreaRow = (rows: unknown) => ((rows ?? []) as Array<Record<string, unknown>>).find((row) => {
    const contextMatches = requestedProjectId
      ? row.project_id === requestedProjectId
      : row.project_id === null;
    return contextMatches && studyAreaBboxesMatch(readIngestScope(row), currentStudyAreaBbox);
  }) ?? null;
  const newestRow = newestIngestReadFailed ? null : currentAreaRow(currentIngestResult.data);
  // A newest attempt that failed, or whose row still says it is running, holds
  // no crashes. Only then are the same area's earlier crashes needed, so only
  // then can a failure to read them withhold anything.
  const newestHasNoResult = Boolean(newestRow) && !crashAcquisitionHasResult(String(newestRow?.status));
  const lastGoodIngestReadFailed = newestHasNoResult
    ? reads.check("this study area's last retrieved crashes", lastGoodIngestResult)
    : false;
  const currentIngestReadFailed = newestIngestReadFailed || lastGoodIngestReadFailed;
  const ingestsReadFailed = historyReadFailed || currentIngestReadFailed;
  const toIngestSummary = (ingestRow: Record<string, unknown> | null): SafetyIngestSummary | null => ingestRow
    ? {
        id: ingestRow.id as string,
        sourceId: typeof ingestRow.source_id === "string" ? ingestRow.source_id : null,
        sourceLabel: (ingestRow.source_label as string | null) ?? null,
        attribution: (ingestRow.attribution as string | null) ?? null,
        coverageState: ingestRow.coverage_state as string,
        severityCompleteness: ingestRow.severity_completeness as string,
        status: ingestRow.status as string,
        crashCount: Number(ingestRow.crash_count ?? 0),
        geocodedCount: Number(ingestRow.geocoded_count ?? 0),
        truncated: Boolean(ingestRow.truncated),
        yearsRequested: (ingestRow.years_requested as number[] | null) ?? [],
        publishedThrough: (ingestRow.published_through as string | null) ?? null,
        publishedThroughProvenance:
          ingestRow.published_through_provenance && typeof ingestRow.published_through_provenance === "object"
            ? ingestRow.published_through_provenance as Record<string, unknown>
            : null,
        fetchError: (ingestRow.fetch_error as string | null) ?? null,
        createdAt: ingestRow.created_at as string,
        studyArea: readCrashStudyAreaCoverage(ingestRow.dimension_coverage),
      }
    : null;
  const latestIngest = currentIngestReadFailed ? null : toIngestSummary(newestRow);
  // The same area's earlier crashes stay on screen under a note about the
  // newer attempt.
  const lastGoodIngest = newestHasNoResult && !currentIngestReadFailed
    ? toIngestSummary(currentAreaRow(lastGoodIngestResult.data))
    : null;

  const ingestHistory: SafetyIngestHistoryEntry[] = ((ingestRows ?? []) as Array<
    Record<string, unknown>
  >).map((row) => ({
    id: row.id as string,
    projectId: (row.project_id as string | null) ?? null,
    sourceLabel: (row.source_label as string | null) ?? null,
    coverageState: row.coverage_state as string,
    status: row.status as string,
    crashCount: Number(row.crash_count ?? 0),
    geocodedCount: Number(row.geocoded_count ?? 0),
    yearsRequested: (row.years_requested as number[] | null) ?? [],
    publishedThrough: (row.published_through as string | null) ?? null,
    publishedThroughProvenance:
      row.published_through_provenance && typeof row.published_through_provenance === "object"
        ? row.published_through_provenance as Record<string, unknown>
        : null,
    // A row with no extent recorded yields null, never a zero-size box: "we did
    // not record where" and "it covered nothing" are different statements.
    scope: readIngestScope(row),
    createdAt: row.created_at as string,
  }));

  const projects = (projectRows ?? []) as SafetyProjectOption[];

  /**
   * The map backgrounds a planner may switch the crash map to.
   *
   * RESOLVED HERE, ON THE SERVER, and the component below never sees a style
   * URL — the same arrangement the public portal uses, and for the same reason:
   * twelve map call sites in this product each spell their own
   * `mapbox://styles/…`, none can see the others, and they have drifted. The
   * registry is the one place that knows them.
   *
   * It reads the operator's `OPENPLAN_PUBLIC_BASEMAPS` setting. The env var is
   * named "public" because the portal was where it landed first; what it
   * actually configures is which Mapbox-published backgrounds THIS DEPLOYMENT
   * offers, which is not a public-versus-internal question. Reusing it means an
   * operator sets the list once rather than discovering a second variable.
   */
  const basemaps = resolvePublicBasemapConfig({
    mapboxToken: resolvePublicMapboxToken(
      process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN,
      process.env.NEXT_PUBLIC_MAPBOX_TOKEN
    ),
  });

  return (
    /*
      `flex h-full` OVERRIDES `.module-page`'s grid, and it is what makes the map
      fill the surface. `.op-cart-surface__body` is a flex item of a fixed-height
      panel, so its height is definite and `h-full` here resolves against it;
      the workspace below then takes `flex-1 min-h-0` and scrolls its sidebar
      internally instead of growing the page. A page that scrolls as a whole
      cannot have a map that fills it.
    */
    <section className="module-page flex h-full min-h-0 flex-col gap-4">
      <PlanningContextStrip context={planningContext} />
      <ReadFailureNotice reads={reads} title="Some records unavailable" />

      {projectAreaNotice ? (
        <StateBlock
          tone="warning"
          title="Project study area unavailable"
          description={projectAreaNotice}
          detail={
            projectSchemaPending ? (
              <OperatorDetail>
                <p>
                  The projects table has no place-of-record columns. Apply migration 20260728000009,
                  then reload.
                </p>
              </OperatorDetail>
            ) : undefined
          }
          action={
            projectRow ? (
              <Link
                href={`/projects/${projectRow.id}`}
                className="inline-flex items-center rounded border border-border/70 px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-primary/35 hover:text-primary"
              >
                Open project record
              </Link>
            ) : undefined
          }
        />
      ) : null}

      <SafetyWorkspace
        workspaceId={workspaceId}
        canWriteReports={canAccessWorkspaceAction("reports.write", membership.role)}
        latestIngest={latestIngest}
        lastGoodIngest={lastGoodIngest}
        calendar={{ timeZone: calendar.timeZone, source: calendar.source }}
        ingestsReadFailed={ingestsReadFailed}
        currentIngestReadFailed={currentIngestReadFailed}
        studyArea={{
          corridorText: studyArea.corridorText,
          place: studyArea.place,
          label: studyArea.label,
          origin: studyArea.origin,
          originLabel: studyArea.originLabel,
        }}
        openedForProject={projectRow ? { id: projectRow.id, name: projectRow.name } : null}
        projects={projects}
        ingestHistory={ingestHistory}
        projectReports={((reportsResult.data ?? []) as Array<{ id: string; title: string; report_type?: string; land_use_plan_id?: string | null; metadata_json?: unknown }>).map(
          (report) => ({
            id: report.id,
            title: report.title,
            supportsSafetyComparison: report.report_type === "project_status" && report.land_use_plan_id === null,
            safetyActionPlan: readReportSafetyActionPlan(report.metadata_json),
          })
        )}
        basemapChoices={basemaps.choices}
        defaultBasemapId={basemaps.defaultId}
      />
    </section>
  );
}
