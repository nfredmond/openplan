import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { NextRequest, NextResponse } from "next/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { portfolioRoundTripFilename } from "@/lib/projects/portfolio-export";
import {
  buildPortfolioGeoJson,
  PORTFOLIO_GEOJSON_CONTENT_TYPE,
  PORTFOLIO_GEOJSON_MAX_BYTES,
  PORTFOLIO_GEOJSON_MAX_PROJECTS,
  type PortfolioGeoJsonArea,
  type PortfolioGeoJsonCorridor,
  type PortfolioGeoJsonProject,
} from "@/lib/projects/portfolio-geojson";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

export const runtime = "nodejs";

const PROJECT_COLUMNS =
  "id, name, status, plan_type, delivery_phase, estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year, latitude, longitude, place_label, place_kind";
const AREA_COLUMNS = "id, place_geometry_geojson";
const CORRIDOR_COLUMNS = "id, project_id, name, corridor_type, geometry_geojson";

const PROJECT_PAGE_SIZE = 1_000;
/** Small on purpose: one stored area can be hundreds of kilobytes. */
const AREA_PAGE_SIZE = 20;
const CORRIDOR_PAGE_SIZE = 200;

type Page<Row> = { data: Row[] | null; error: { code?: string; message: string } | null };
type KeysetRead<Row> =
  | { ok: true; rows: Row[]; stoppedEarly: boolean }
  | { ok: false; code: string | null };

/**
 * Read every row by id, a page at a time. Paging by identity means an edit
 * between pages cannot move an unread row behind an offset, and only an empty
 * page ends the read, so a short answer from the server is never mistaken for
 * the end. `keepGoing` lets a caller stop once it knows the result is too big.
 */
async function readById<Row extends { id: string }>(
  fetchPage: (afterId: string | null, limit: number) => PromiseLike<Page<Row>>,
  pageSize: number,
  keepGoing: (rows: Row[]) => boolean
): Promise<KeysetRead<Row>> {
  const rows: Row[] = [];
  let lastId: string | null = null;
  for (;;) {
    const result = await fetchPage(lastId, pageSize);
    if (result.error || !result.data) return { ok: false, code: result.error?.code ?? null };
    if (result.data.length === 0) return { ok: true, rows, stoppedEarly: false };
    rows.push(...result.data);
    lastId = result.data[result.data.length - 1].id;
    if (!keepGoing(rows)) return { ok: true, rows, stoppedEarly: true };
  }
}

/** Download the active workspace's projects as one GeoJSON map layer, whole or not at all. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const audit = createApiAuditLogger("projects.export.geojson", request);
  const startedAt = Date.now();
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
    if (!membership || !workspace) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }
    const workspaceId = membership.workspace_id;
    const readFailed = (table: string, code: string | null) => {
      audit.error("portfolio_geojson_read_failed", { workspaceId, table, code });
      return NextResponse.json({ error: "Failed to read the project list" }, { status: 500 });
    };
    const tooLarge = (reason: "project_limit" | "size_limit", detail: Record<string, unknown>) => {
      audit.warn("portfolio_geojson_refused", { workspaceId, reason, ...detail });
      return NextResponse.json(
        {
          error: reason === "project_limit"
            ? `This workspace has more than ${PORTFOLIO_GEOJSON_MAX_PROJECTS.toLocaleString("en-US")} projects, so the map layer was not generated. Nothing was left out of a partial file.`
            : "This project list is too large for one map layer file, so it was not generated. Nothing was left out of a partial file. Download a project's own map data from its page.",
          code: reason,
        },
        { status: 409 }
      );
    };

    const projects = await readById<PortfolioGeoJsonProject>(
      (afterId, limit) => {
        let query = supabase.from("projects").select(PROJECT_COLUMNS)
          .eq("workspace_id", workspaceId).order("id", { ascending: true });
        if (afterId !== null) query = query.gt("id", afterId);
        return query.limit(limit) as unknown as PromiseLike<Page<PortfolioGeoJsonProject>>;
      },
      PROJECT_PAGE_SIZE,
      (rows) => rows.length <= PORTFOLIO_GEOJSON_MAX_PROJECTS
    );
    if (!projects.ok) return readFailed("projects", projects.code);
    if (projects.stoppedEarly) return tooLarge("project_limit", { minimumRows: projects.rows.length });

    // The size of what has been read so far. Reading stops as soon as the file
    // could not fit, so a workspace of large outlines is refused early instead
    // of being pulled into memory first.
    let geometryBytes = 0;
    const withinBudget = <Row,>(geometry: (row: Row) => unknown) => {
      let counted = 0;
      return (rows: Row[]) => {
        for (; counted < rows.length; counted += 1) {
          geometryBytes += JSON.stringify(geometry(rows[counted]) ?? null).length;
        }
        return geometryBytes <= PORTFOLIO_GEOJSON_MAX_BYTES;
      };
    };

    const areas = await readById<PortfolioGeoJsonArea>(
      (afterId, limit) => {
        let query = supabase.from("projects").select(AREA_COLUMNS)
          .eq("workspace_id", workspaceId).not("place_geometry_geojson", "is", null)
          .order("id", { ascending: true });
        if (afterId !== null) query = query.gt("id", afterId);
        return query.limit(limit) as unknown as PromiseLike<Page<PortfolioGeoJsonArea>>;
      },
      AREA_PAGE_SIZE,
      withinBudget<PortfolioGeoJsonArea>((row) => row.place_geometry_geojson)
    );
    if (!areas.ok) return readFailed("projects", areas.code);
    if (areas.stoppedEarly) return tooLarge("size_limit", { minimumBytes: geometryBytes });

    const corridors = await readById<PortfolioGeoJsonCorridor>(
      (afterId, limit) => {
        let query = supabase.from("project_corridors").select(CORRIDOR_COLUMNS)
          .eq("workspace_id", workspaceId).order("id", { ascending: true });
        if (afterId !== null) query = query.gt("id", afterId);
        return query.limit(limit) as unknown as PromiseLike<Page<PortfolioGeoJsonCorridor>>;
      },
      CORRIDOR_PAGE_SIZE,
      withinBudget<PortfolioGeoJsonCorridor>((row) => row.geometry_geojson)
    );
    if (!corridors.ok) return readFailed("project_corridors", corridors.code);
    if (corridors.stoppedEarly) return tooLarge("size_limit", { minimumBytes: geometryBytes });

    const { timeZone } = await loadWorkspaceCalendar(supabase, workspaceId);
    const generatedAt = new Date();
    const workspaceName = workspace.name?.trim() || "Workspace";
    const collection = buildPortfolioGeoJson({
      workspaceName,
      generatedAt,
      projects: projects.rows,
      areas: areas.rows,
      corridors: corridors.rows,
    });
    const body = new TextEncoder().encode(JSON.stringify(collection));
    if (body.byteLength > PORTFOLIO_GEOJSON_MAX_BYTES) {
      return tooLarge("size_limit", { minimumBytes: body.byteLength });
    }

    const filename = portfolioRoundTripFilename(workspaceName, generatedAt, timeZone).replace(/\.xlsx$/, ".geojson");
    audit.info("portfolio_geojson_exported", {
      workspaceId,
      userId: user.id,
      projectCount: collection.project_count,
      featureCount: collection.features.length,
      projectsWithoutLocation: collection.projects_without_location,
      featuresDropped: collection.features_dropped,
      bytes: body.byteLength,
      durationMs: Date.now() - startedAt,
    });

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": PORTFOLIO_GEOJSON_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    audit.error("portfolio_geojson_export_failed", {
      code: error instanceof Error ? error.name : "unknown_error",
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: "Unexpected error while exporting the project map layer" }, { status: 500 });
  }
}
