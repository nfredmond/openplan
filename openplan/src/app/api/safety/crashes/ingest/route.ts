import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import {
  checkWorkspaceMembership,
  type WorkspaceMembershipResult,
} from "@/lib/workspaces/membership";
import { ingestCrashesForStudyArea } from "@/lib/safety/ingest";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { studyAreaBboxesMatch } from "@/lib/models/study-area";
import { placeGeoidStringSchema, placeKindSchema, refinePlaceReference } from "@/lib/api/place-geographies";
import {
  confirmCrashStudyPlace,
  crashStatesFromPlaceOfRecord,
  crashStatesForTribalBoundary,
  crashStatesOfSavedTribalArea,
  type CrashTribalAreaStates,
} from "@/lib/safety/study-area-states";
import { corridorGeojsonSchema } from "@/lib/models/run-launch";
import { bboxOfGeometry, DRAWN_PLACE_SOURCE, UPLOADED_PLACE_SOURCE } from "@/lib/geographies/place-of-record";
import type { CrashStudyBoundary } from "@/lib/safety/crash-study-area";

// Paging a county-scale crash extract exceeds the default budget.
export const runtime = "nodejs";
export const maxDuration = 60;

/** Hard ceiling regardless of what the caller asks for. */
const MAX_RECORDS_CEILING = 50_000;
type ProjectStudyAreaBounds = {
  place_country_code?: string | null;
  place_subdivision_code?: string | null;
  place_min_lon: number | null;
  place_min_lat: number | null;
  place_max_lon: number | null;
  place_max_lat: number | null;
  place_source?: string | null;
  place_kind?: string | null;
  place_ref?: string | null;
  place_geometry_geojson?: unknown;
};

function compareWithProjectStudyArea(
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number },
  project: ProjectStudyAreaBounds,
): "match" | "different" | "no_project_area" {
  const expected = [
    project.place_min_lon,
    project.place_min_lat,
    project.place_max_lon,
    project.place_max_lat,
  ];
  if (!expected.every((value): value is number => typeof value === "number" && Number.isFinite(value))) {
    return "no_project_area";
  }
  return studyAreaBboxesMatch(bbox, {
    minLon: expected[0],
    minLat: expected[1],
    maxLon: expected[2],
    maxLat: expected[3],
  }) ? "match" : "different";
}

const ingestSchema = z.object({
  workspaceId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
  bbox: z.object({
    minLon: z.number().min(-180).max(180),
    minLat: z.number().min(-90).max(90),
    maxLon: z.number().min(-180).max(180),
    maxLat: z.number().min(-90).max(90),
  }),
  // Jurisdiction-neutral bounds. The transport layer must not encode one
  // source's calendar or one state's county count — the ADAPTER owns those
  // limits and clamps against its own live manifest (CCRS, for example, starts
  // in 2016 and numbers 58 California counties). Baking either here would mean
  // editing this route to add a state or a data source.
  years: z.array(z.number().int().min(1900).max(2100)).min(1).max(20),
  /** Source-specific subdivision code, validated by the adapter that uses it. */
  countyCode: z.number().int().positive().optional(),
  maxRecords: z.number().int().min(1).max(MAX_RECORDS_CEILING).optional(),
  /**
   * The picked place this bbox came from, when there is one. Only an identity:
   * the route re-resolves it and uses its state only when the resolved
   * boundary has this same bbox. The client never supplies a state.
   */
  place: z.object({ kind: placeKindSchema, geoid: placeGeoidStringSchema }).superRefine(refinePlaceReference).optional(),
  /**
   * A drawn or uploaded study area's polygon. Used only when the request names
   * neither a project nor a place, because those boundaries are read on the
   * server. It must have this request's bbox, and it can only narrow the
   * crashes the rectangle query returns.
   */
  boundary: corridorGeojsonSchema.optional(),
});

function membershipErrorResponse(result: Extract<WorkspaceMembershipResult, { ok: false }>) {
  if (result.kind === "schema_pending") {
    return NextResponse.json(
      {
        error: "Safety schema is not available yet",
        hint: "Apply the latest Supabase migrations before ingesting crash data.",
      },
      { status: 503 }
    );
  }
  if (result.kind === "not_member") {
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  }
  return NextResponse.json({ error: "Failed to verify workspace membership" }, { status: 500 });
}

export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("safety.crashes.ingest", request);
  const startedAt = Date.now();

  try {
    // Bounded read: every mutating route caps its body so an oversized payload
    // is a 413 rather than a memory spike. Enforced repo-wide by
    // src/test/body-limit-route-inventory.test.ts.
    // Sized for a drawn or uploaded boundary polygon; place and project
    // boundaries are read on the server and never ride in the body.
    const bodyResult = await readJsonWithLimit(request, BODY_LIMITS.documentJson);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    if (bodyResult.parseError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = ingestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ingest parameters" }, { status: 400 });
    }

    const { bbox } = parsed.data;
    if (bbox.minLon >= bbox.maxLon || bbox.minLat >= bbox.maxLat) {
      return NextResponse.json({ error: "Invalid study-area bounding box" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const membership = await checkWorkspaceMembership(supabase, user.id, parsed.data.workspaceId);
    if (!membership.ok) {
      return membershipErrorResponse(membership);
    }
    /*
     * A VIEWER IS NOT REFUSED AT THE DOOR, BECAUSE THIS DOOR HAS TWO ROOMS.
     *
     * This route is the only way into the crash lane, and the lane has two
     * outcomes. Where a STORABLE source covers the study area it writes
     * `safety_crash_ingests` and `safety_crashes` — a write, and one a viewer
     * must not make. Where none does, it falls through to the READ-ONLY path
     * (FARS today), which returns live points, writes nothing, and is the only
     * crash data available anywhere outside California.
     *
     * Refusing 403 on the role alone meant a viewer in Ohio saw no crashes at
     * all, from a request that would have stored nothing — restriction standing
     * in for a permission the request never needed. Disclose, never restrict.
     *
     * The capability is PASSED DOWN rather than predicted here. A gate built on
     * this route guessing which branch the lane would take would be a
     * permission decision resting on a comment claiming a branch is
     * unreachable, and `ingestCrashesForStudyArea` has a no-coverage path that
     * writes an acquisition row precisely where such a guess says it will not.
     * With `mayStore: false` the lane refuses at each write instead.
     */
    const mayStore = !isReadOnlyWorkspaceRole(membership.role);

    // A project link must name a project of THIS workspace — same posture as
    // the Knowledge Base upload route. RLS would hide a foreign project anyway;
    // the explicit check turns that into an honest 404 instead of a silent
    // null link.
    // The study area's states choose the crash source. They come from an
    // identity the server holds or re-resolves, never from the bbox.
    let stateFips: string[] | null = null;
    // The polygon the crashes are kept inside, when one is known. Null keeps
    // the rectangle, and the acquisition records that basis.
    let boundary: CrashStudyBoundary | null = null;
    // Set only when the study area is a tribal area: the Census Bureau's state
    // list for it. It is recorded with the acquisition; it is not a client value.
    let tribalArea: CrashTribalAreaStates | null = null;
    if (parsed.data.projectId) {
      const { data: project, error: projectError } = await supabase
        .from("projects")
        .select(
          "id, place_country_code, place_subdivision_code, place_min_lon, place_min_lat, place_max_lon, place_max_lat, place_source, place_kind, place_ref, place_geometry_geojson"
        )
        .eq("id", parsed.data.projectId)
        .eq("workspace_id", parsed.data.workspaceId)
        .maybeSingle();
      if (projectError) {
        return NextResponse.json({ error: "Failed to verify linked project" }, { status: 500 });
      }
      if (!project) {
        return NextResponse.json({ error: "Linked project not found" }, { status: 404 });
      }
      const areaMatch = compareWithProjectStudyArea(bbox, project as ProjectStudyAreaBounds);
      if (areaMatch !== "match") {
        return NextResponse.json(
          {
            areaMatch,
            error: areaMatch === "no_project_area"
              ? "This project has no study area. Set one on the project, or retrieve crashes without a project."
              : "This crash study area does not match the linked project's stored study area. Open Safety from that project, or clear the project context before retrieving crashes.",
          },
          { status: 409 },
        );
      }
      const projectPlace = project as ProjectStudyAreaBounds;
      stateFips = crashStatesFromPlaceOfRecord({
        countryCode: projectPlace.place_country_code,
        subdivisionCode: projectPlace.place_subdivision_code,
      });
      // A saved tribal area carries no state of its own, so the Census Bureau
      // is asked which states its saved id lies in. The resolved boundary can
      // distinguish a reservation from its out-of-state trust land.
      tribalArea = await crashStatesOfSavedTribalArea({
        source: projectPlace.place_source,
        kind: projectPlace.place_kind,
        ref: projectPlace.place_ref,
      }, projectPlace.place_geometry_geojson);
      if (tribalArea) stateFips = crashStatesForTribalBoundary(tribalArea);
      if (projectPlace.place_geometry_geojson) {
        const drawn = projectPlace.place_source === DRAWN_PLACE_SOURCE || projectPlace.place_source === UPLOADED_PLACE_SOURCE;
        boundary = { geometry: projectPlace.place_geometry_geojson, source: drawn ? "drawn_area" : "project_place" };
      }
    } else if (parsed.data.place) {
      const confirmed = await confirmCrashStudyPlace(parsed.data.place, bbox);
      stateFips = confirmed.stateFips;
      tribalArea = confirmed.tribalArea;
      if (confirmed.geometry) boundary = { geometry: confirmed.geometry, source: "picked_place" };
    } else if (parsed.data.boundary) {
      if (!studyAreaBboxesMatch(bbox, bboxOfGeometry(parsed.data.boundary))) {
        return NextResponse.json(
          { error: "The study area boundary does not match its bounding box. Redraw the area and retrieve again." },
          { status: 400 },
        );
      }
      boundary = { geometry: parsed.data.boundary, source: "drawn_area" };
    }

    audit.info("safety_crash_ingest_started", {
      workspaceId: parsed.data.workspaceId,
      userId: user.id,
      years: parsed.data.years,
      countyCode: parsed.data.countyCode ?? null,
      stateFips,
      tribalAreaStates: tribalArea ? tribalArea.censusStateFips : undefined,
      boundarySource: boundary?.source ?? null,
    });

    const result = await ingestCrashesForStudyArea({
      service: createServiceRoleClient(),
      workspaceId: parsed.data.workspaceId,
      projectId: parsed.data.projectId ?? null,
      bbox,
      stateFips,
      tribalArea,
      boundary,
      years: parsed.data.years,
      countyCode: parsed.data.countyCode,
      maxRecords: parsed.data.maxRecords,
      requestedBy: user.id,
      mayStore,
      signal: request.signal,
    });

    audit.info("safety_crash_ingest_finished", {
      workspaceId: parsed.data.workspaceId,
      ingestId: result.ingestId,
      status: result.status,
      crashCount: result.crashCount,
      geocodedCount: result.geocodedCount,
      outsideBoundaryCount: result.studyArea?.outsideBoundaryCount ?? null,
      durationMs: Date.now() - startedAt,
    });

    // `no_coverage` and `failed` are honest, expected outcomes — the caller
    // renders them, so they are 200s carrying a status, not HTTP errors.
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    audit.error("safety_crash_ingest_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json(
      { error: "Unexpected error while ingesting crash data" },
      { status: 500 }
    );
  }
}
