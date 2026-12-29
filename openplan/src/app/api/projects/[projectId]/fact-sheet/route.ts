import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProjectAccess } from "@/lib/programs/api";
import { MILESTONE_AWARD_SELECT, milestoneDateEnded } from "@/lib/projects/award-obligation";
import { buildProjectFactSheet, FACT_SHEET_UPCOMING_LIMIT } from "@/lib/projects/fact-sheet";
import { PROJECT_PLACE_COLUMNS, placeOfRecordFromProject, type ProjectPlaceRow } from "@/lib/projects/project-place";
import type { PacketGeographyCorridor } from "@/lib/reports/geography-figure";
import { renderReportPdf } from "@/lib/reports/pdf";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { earliestOpenDay } from "@/lib/work/deadlines";

export const runtime = "nodejs";

const paramsSchema = z.object({ projectId: z.string().uuid() });
const formatSchema = z.enum(["pdf", "html"]);
const CORRIDOR_LIMIT = 60;
const FACT_SHEET_PROJECT_COLUMNS = [
  "id",
  "workspace_id",
  "name",
  "summary",
  "status",
  "delivery_phase",
  "latitude",
  "longitude",
  "estimated_cost_amount::text",
  "estimated_cost_currency",
  "estimated_cost_basis_year",
  "estimated_cost_source_document_id",
  PROJECT_PLACE_COLUMNS,
].join(", ");

type FactSheetProjectRow = {
  id: string;
  workspace_id: string;
  name: string;
  summary: string | null;
  status: string;
  delivery_phase: string;
  latitude: unknown;
  longitude: unknown;
  estimated_cost_amount: string | null;
  estimated_cost_currency: string | null;
  estimated_cost_basis_year: number | null;
  estimated_cost_source_document_id: string | null;
} & ProjectPlaceRow;

function coordinate(value: unknown, limit: number): number | null {
  const parsed = typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(parsed) && Math.abs(parsed) <= limit ? parsed : null;
}

function factSheetFilename(name: string, extension: "pdf" | "html"): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `fact-sheet-${slug || "project"}.${extension}`;
}

/**
 * One project's fact sheet, made on request from the project record.
 *
 * Nothing is stored: the sheet is a view of the record at this moment, and it
 * says when it was made. Access is resolved against the project's own
 * workspace and every read is scoped to it again. A read that fails refuses the
 * sheet, because a handout that quietly lost its cost or its next steps would
 * read as a project that has none.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const audit = createApiAuditLogger("projects.fact-sheet", request);
  const startedAt = Date.now();
  let auditedProjectId: string | null = null;

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
    const format = formatSchema.safeParse(request.nextUrl.searchParams.get("format") ?? "pdf");
    if (!format.success) return NextResponse.json({ error: "Choose pdf or html" }, { status: 400 });
    auditedProjectId = routeParams.data.projectId;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const access = await loadProjectAccess(supabase, routeParams.data.projectId, user.id, "programs.read");
    if (access.error) {
      audit.error("project_access_failed", { projectId: routeParams.data.projectId, message: access.error.message });
      return NextResponse.json({ error: "Failed to verify project access" }, { status: 500 });
    }
    if (!access.project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }
    const scope = { projectId: access.project.id, workspaceId: access.project.workspace_id };
    const unreadable = (what: string, message: string | undefined) => {
      audit.error("project_fact_sheet_read_failed", { ...scope, what, message: message ?? "no row" });
      return NextResponse.json(
        { error: `The fact sheet was not made because the ${what} could not be read. Try again.` },
        { status: 500 }
      );
    };

    const generatedAt = new Date();
    const calendar = await loadWorkspaceCalendar(supabase, scope.workspaceId);

    const projectRead = await supabase
      .from("projects")
      .select(FACT_SHEET_PROJECT_COLUMNS)
      .eq("id", scope.projectId)
      .eq("workspace_id", scope.workspaceId)
      .maybeSingle();
    if (projectRead.error || !projectRead.data) return unreadable("project record", projectRead.error?.message);
    const project = projectRead.data as unknown as FactSheetProjectRow;

    const workspaceRead = await supabase.from("workspaces").select("id, name").eq("id", scope.workspaceId).maybeSingle();
    if (workspaceRead.error || !workspaceRead.data) return unreadable("workspace name", workspaceRead.error?.message);

    const corridorRead = await supabase
      .from("project_corridors")
      .select("id, name, corridor_type, geometry_geojson")
      .eq("project_id", scope.projectId)
      .eq("workspace_id", scope.workspaceId)
      .order("created_at", { ascending: true })
      // One row past the limit, so a project with exactly the limit is not told it has more.
      .limit(CORRIDOR_LIMIT + 1);
    if (corridorRead.error) return unreadable("project corridors", corridorRead.error.message);
    const corridorRows = (corridorRead.data ?? []) as Array<{
      id: string;
      name: string;
      corridor_type: string | null;
      geometry_geojson: unknown;
    }>;
    const corridors = corridorRows.slice(0, CORRIDOR_LIMIT);

    // Not finished and not overdue, by the rule every screen uses.
    const openFrom = earliestOpenDay(generatedAt, calendar);
    const deliverableRead = await supabase
      .from("project_deliverables")
      .select("id, title, due_date", { count: "exact" })
      .eq("project_id", scope.projectId)
      .neq("status", "complete")
      .gte("due_date", openFrom)
      .order("due_date", { ascending: true })
      .order("id", { ascending: true })
      .limit(FACT_SHEET_UPCOMING_LIMIT);
    if (deliverableRead.error || typeof deliverableRead.count !== "number") {
      return unreadable("project deliverables", deliverableRead.error?.message ?? "no count");
    }
    const deliverables = (deliverableRead.data ?? []) as Array<{ title: string; due_date: string }>;
    // Read in full, because an obligation already met on its award is finished
    // whatever the milestone says, one the funder rescinded has no date left, and
    // only the row can tell. The active view
    // leaves out milestones an award's current terms no longer hold.
    const milestoneRead = await readEveryPageAsResult<{ title: string; target_date: string }>(
      (from, to) =>
        supabase
          .from("active_project_milestones")
          .select(`id, title, target_date, milestone_type, ${MILESTONE_AWARD_SELECT}`)
          .eq("project_id", scope.projectId)
          .neq("status", "complete")
          .gte("target_date", openFrom)
          .order("target_date", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      "project milestones have more rows than could be read"
    );
    if (milestoneRead.error || !milestoneRead.data) {
      return unreadable("project milestones", milestoneRead.error?.message);
    }
    const milestones = milestoneRead.data.filter((row) => !milestoneDateEnded(row));
    const upcoming = [
      ...milestones.map((row) => ({ title: row.title, dueDate: row.target_date })),
      ...deliverables.map((row) => ({ title: row.title, dueDate: row.due_date })),
    ].sort((left, right) => (left.dueDate < right.dueDate ? -1 : left.dueDate > right.dueDate ? 1 : 0));

    let sourceTitle: string | null = null;
    if (project.estimated_cost_source_document_id) {
      const sourceRead = await supabase
        .from("kb_documents")
        .select("id, title")
        .eq("id", project.estimated_cost_source_document_id)
        .eq("workspace_id", scope.workspaceId)
        .maybeSingle();
      if (sourceRead.error) return unreadable("cost source document", sourceRead.error.message);
      sourceTitle = (sourceRead.data as { title?: string | null } | null)?.title?.trim() || null;
      // The sheet still prints, and says the linked source could not be read.
      if (!sourceTitle) audit.warn("project_fact_sheet_source_title_missing", scope);
    }

    const latitude = coordinate(project.latitude, 90);
    const longitude = coordinate(project.longitude, 180);
    const sheet = buildProjectFactSheet({
      agencyName: (workspaceRead.data as { name?: string | null }).name ?? null,
      project: { ...project, estimated_cost_source_title: sourceTitle },
      geography: {
        studyArea: placeOfRecordFromProject(project),
        studyAreaReadState: "ok",
        corridors: corridors.map(
          (row): PacketGeographyCorridor => ({
            id: row.id,
            name: row.name,
            corridorType: row.corridor_type,
            geometry: row.geometry_geojson,
          })
        ),
        corridorReadState: "ok",
        corridorLimitReached: corridorRows.length > CORRIDOR_LIMIT,
        marker: latitude !== null && longitude !== null ? { latitude, longitude } : null,
        workspaceFallbackLabel: null,
      },
      upcoming: upcoming.slice(0, FACT_SHEET_UPCOMING_LIMIT),
      upcomingCount: milestones.length + deliverableRead.count,
      generatedAt: generatedAt.toISOString(),
      // A calendar that could not be read prints its times as UTC and says so.
      calendar: verifiedCalendar(calendar),
    });

    const common = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (format.data === "html") {
      audit.info("project_fact_sheet_generated", { ...scope, userId: user.id, format: "html", durationMs: Date.now() - startedAt });
      return new NextResponse(sheet.html, {
        status: 200,
        headers: {
          ...common,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": `inline; filename="${factSheetFilename(project.name, "html")}"`,
          "Content-Security-Policy": "sandbox",
        },
      });
    }

    // The sheet prints its own dated footer, so no second "Generated" line or
    // running footer is added. Without a browser engine the built-in writer
    // sets the words only and opens with its own notice saying so.
    const rendered = await renderReportPdf(sheet.html, { title: sheet.title, generatedAt: null, format: "Letter" });
    audit.info("project_fact_sheet_generated", {
      ...scope,
      userId: user.id,
      format: "pdf",
      engine: rendered.engine,
      pageCount: rendered.pageCount,
      durationMs: Date.now() - startedAt,
    });
    const pdfBuffer = rendered.bytes.buffer.slice(
      rendered.bytes.byteOffset,
      rendered.bytes.byteOffset + rendered.bytes.byteLength
    ) as ArrayBuffer;
    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        ...common,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${factSheetFilename(project.name, "pdf")}"`,
        "x-openplan-pdf-engine": rendered.engine,
      },
    });
  } catch (error) {
    audit.error("project_fact_sheet_unhandled_error", { projectId: auditedProjectId, durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while making the fact sheet" }, { status: 500 });
  }
}
