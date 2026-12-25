import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { workspaceFileSlug } from "@/lib/export/workspace-slug";
import { selectGtfsCaveats } from "@/lib/gtfs/caveats";
import { filterToCurrentReadyVersion } from "@/lib/gtfs/persist";
import {
  buildRouteFrequencyTable,
  GTFS_ROUTE_FREQUENCY_COLUMNS,
  GTFS_ROUTE_FREQUENCY_ORDER,
  routeFrequencyCsv,
  routeServiceDayKey,
  type RouteServiceDayRow,
} from "@/lib/gtfs/route-frequency-table";
import {
  GTFS_FEED_VERSION_COLUMNS,
  gtfsCaveatContextFromVersionRow,
  type GtfsVersionCaveatFields,
} from "@/lib/gtfs/route-projections";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { createClient } from "@/lib/supabase/server";
import { todayInWorkspace } from "@/lib/time/workspace-calendar";
import { describeGtfsServiceWindow } from "@/lib/transit/feed-registry-card";
import { checkWorkspaceMembership } from "@/lib/workspaces/membership";

/**
 * THE ROUTE FREQUENCY TABLE OF ONE FEED, as JSON for the screen or, with
 * `format=csv`, as a file.
 *
 * A read, so viewers may ask. The feed and its version are found with the
 * workspace named in the query, as the sibling feed routes do: a feed with no
 * workspace is a shared preloaded one, and another workspace's feed answers
 * exactly as a missing one does.
 *
 * ALL OF THE TABLE OR NONE OF IT. One feed stores a row per route, direction
 * and day, which passes the 1,000 rows a single read returns for a mid-size
 * agency. The rows are read in pages until an empty page ends them, and then
 * checked against the count the import recorded on the version. A failed page,
 * a repeated row or a count that differs answers with an error and no rows, on
 * screen and in the file alike: a short table reads as a complete one.
 */

export const runtime = "nodejs";

const PAGE_SIZE = 1000;

const paramsSchema = z.object({ feedId: z.string().uuid() }).strict();
const querySchema = z
  .object({ workspaceId: z.string().uuid(), format: z.enum(["json", "csv"]).optional() })
  .strict();

const INCOMPLETE = {
  error: "The route table could not be read in full",
  hint: "Nothing is shown or downloaded, because a short table would read as a complete one. Try again.",
};

/** Every page was read and the rows still differ from the import's own count. Trying again cannot fix that. */
const MISMATCHED = {
  error: "The stored routes do not match what the import recorded",
  hint: "Nothing is shown or downloaded, because the table may be short. Import this feed again.",
};

function membershipResponse(kind: "schema_pending" | "not_member" | "error"): NextResponse {
  if (kind === "schema_pending") {
    return NextResponse.json(
      {
        error: "Transit feed schema is not available yet",
        hint: "Apply the latest Supabase migrations, then try again.",
      },
      { status: 503 }
    );
  }
  if (kind === "error") {
    return NextResponse.json({ error: "Failed to verify workspace membership" }, { status: 500 });
  }
  return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
}

export async function GET(request: NextRequest, context: { params: Promise<{ feedId: string }> }) {
  const audit = createApiAuditLogger("gtfs.feeds.routes", request);

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) {
      return NextResponse.json({ error: "Invalid feed id" }, { status: 400 });
    }
    const query = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams.entries()));
    if (!query.success) {
      return NextResponse.json({ error: "Invalid route table parameters" }, { status: 400 });
    }
    const { feedId } = routeParams.data;
    const { workspaceId, format } = query.data;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const membership = await checkWorkspaceMembership(supabase, user.id, workspaceId);
    if (!membership.ok) {
      if (membership.kind === "error") {
        audit.error("membership_lookup_failed", { message: membership.message });
      }
      return membershipResponse(membership.kind);
    }

    const feedResult = await supabase
      .from("gtfs_feeds")
      .select("id, agency_name")
      .eq("id", feedId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    const feedFailure = classifyRouteReadFailure("the transit feed", feedResult, {
      pendingError: "Transit feed schema is not available yet",
      pendingHint: "Apply the latest Supabase migrations, then try again.",
    });
    if (feedFailure) {
      audit.error("gtfs_feed_read_failed", { message: feedFailure.message });
      return NextResponse.json(feedFailure.body, { status: feedFailure.status });
    }
    if (!feedResult.data) {
      return NextResponse.json({ error: "Transit feed not found" }, { status: 404 });
    }

    const versionResult = await filterToCurrentReadyVersion(
      supabase
        .from("gtfs_feed_versions")
        .select(GTFS_FEED_VERSION_COLUMNS)
        .eq("feed_id", feedId)
        .eq("workspace_id", workspaceId)
    ).maybeSingle();

    const versionFailure = classifyRouteReadFailure("the transit feed version", versionResult);
    if (versionFailure) {
      audit.error("gtfs_current_version_read_failed", { message: versionFailure.message });
      return NextResponse.json(versionFailure.body, { status: versionFailure.status });
    }
    const version = versionResult.data as unknown as
      | (GtfsVersionCaveatFields & {
          id: string;
          service_start_date: string | null;
          service_end_date: string | null;
        })
      | null;
    if (!version) {
      return NextResponse.json(
        {
          error: "No version of this feed is in use",
          hint: "Review and adopt a completed version, then open its routes again.",
        },
        { status: 409 }
      );
    }

    const read = await readEveryPage<RouteServiceDayRow>(
      (from, toInclusive) => {
        let page = supabase
          .from("gtfs_route_service_levels")
          .select(GTFS_ROUTE_FREQUENCY_COLUMNS)
          .eq("feed_version_id", version.id)
          .eq("workspace_id", workspaceId);
        for (const column of GTFS_ROUTE_FREQUENCY_ORDER) page = page.order(column, { ascending: true });
        return page.range(from, toInclusive) as unknown as PromiseLike<{
          data: RouteServiceDayRow[] | null;
          error: { message: string } | null;
        }>;
      },
      { pageSize: PAGE_SIZE }
    );

    const readFailure = classifyRouteReadFailure("the route table", read);
    if (readFailure) {
      audit.error("gtfs_route_service_levels_read_failed", { feedId, message: readFailure.message });
      return NextResponse.json(readFailure.pending ? readFailure.body : INCOMPLETE, {
        status: readFailure.status,
      });
    }

    // What the import recorded it wrote for this version. A read that stops
    // early, returns a row twice or ends at any other number is not the table.
    const recorded = version.route_service_level_rows;
    const distinct = new Set(read.rows.map(routeServiceDayKey)).size;
    const unfinished = !read.complete || distinct !== read.rows.length;
    if (unfinished || (typeof recorded === "number" && recorded !== read.rows.length)) {
      audit.error("gtfs_route_service_levels_read_incomplete", {
        feedId,
        versionId: version.id,
        rowsRead: read.rows.length,
        distinctRows: distinct,
        rowsRecorded: recorded,
        reachedEnd: read.complete,
      });
      return NextResponse.json(unfinished ? INCOMPLETE : MISMATCHED, { status: 500 });
    }

    const table = buildRouteFrequencyTable(read.rows);
    // This table shows no frequent-service tier, so that note does not apply.
    const caveats = selectGtfsCaveats({
      ...gtfsCaveatContextFromVersionRow(version),
      showsFrequentServiceTier: false,
    });

    if (format !== "csv") {
      return NextResponse.json({ feedId, versionId: version.id, ...table, caveats }, { status: 200 });
    }

    const feedName = ((feedResult.data as { agency_name?: string | null }).agency_name ?? "").trim() || "Transit feed";
    const { today } = await todayInWorkspace(supabase, workspaceId);
    const csv = routeFrequencyCsv({
      feedName,
      serviceWindow: describeGtfsServiceWindow({
        startDate: version.service_start_date,
        endDate: version.service_end_date,
        today,
      }).text,
      caveats,
      table,
    });
    audit.info("gtfs_route_frequency_exported", {
      workspaceId,
      userId: user.id,
      feedId,
      versionId: version.id,
      lines: table.lines.length,
    });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="openplan-${workspaceFileSlug(feedName)}-route-frequency-${today}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    audit.error("gtfs_feed_routes_unhandled_error", { error });
    return NextResponse.json(
      { error: "Unexpected error while reading the route table" },
      { status: 500 }
    );
  }
}
