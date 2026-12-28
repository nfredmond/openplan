import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProgramAccess } from "@/lib/programs/api";
import { PROGRAM_LINKS_MAX, PROGRAM_PROJECTS_PER_REQUEST, readLinkedRecords } from "@/lib/programs/links";
import { createClient } from "@/lib/supabase/server";
import { inBatches } from "@/lib/supabase/paged-read";

/**
 * Add projects to a program, or take them out, without sending the program's
 * other links. `PATCH /api/programs/[programId]` replaces the whole link set.
 */

const paramsSchema = z.object({ programId: z.string().uuid() });
const bodySchema = z.object({
  projectIds: z.array(z.string().uuid()).min(1).max(PROGRAM_PROJECTS_PER_REQUEST),
});

type RouteContext = { params: Promise<{ programId: string }> };
type Audit = ReturnType<typeof createApiAuditLogger>;

function isTooMany(body: unknown): boolean {
  const ids = (body as { projectIds?: unknown } | null)?.projectIds;
  return Array.isArray(ids) && ids.length > PROGRAM_PROJECTS_PER_REQUEST;
}

/** Everything both writes check first: a valid request, a signed-in user, and write access to this program. */
async function prepareWrite(request: NextRequest, context: RouteContext, audit: Audit) {
  const refuse = (error: string, status: number) => ({ refusal: NextResponse.json({ error }, { status }) });

  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return refuse("Invalid program id", 400);
  const { programId } = params.data;

  const body = await readJsonOrNullWithLimit(request, BODY_LIMITS.smallJson);
  if (!body.ok) return { refusal: body.response };
  const parsed = bodySchema.safeParse(body.data);
  if (!parsed.success) {
    audit.warn("validation_failed", { issues: parsed.error.issues });
    return refuse(
      isTooMany(body.data)
        ? `Choose ${PROGRAM_PROJECTS_PER_REQUEST} projects or fewer at a time. Nothing was changed.`
        : "Invalid input",
      400
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return refuse("Unauthorized", 401);

  const access = await loadProgramAccess(supabase, programId, user.id, "programs.write");
  if (access.error) {
    audit.error("program_access_failed", {
      programId,
      userId: user.id,
      message: access.error.message,
      code: access.error.code ?? null,
    });
    return refuse("Failed to load program", 500);
  }
  if (!access.program) return refuse("Program not found", 404);
  if (!access.membership || !access.allowed) return refuse("Workspace access denied", 403);

  return { refusal: null, supabase, user, program: access.program, projectIds: [...new Set(parsed.data.projectIds)] };
}

export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("programs.projects.add", request);
  const startedAt = Date.now();

  try {
    const prepared = await prepareWrite(request, context, audit);
    if (prepared.refusal) return prepared.refusal;
    const { supabase, user, program, projectIds } = prepared;

    const projects = await readLinkedRecords(projectIds, (ids) =>
      supabase.from("projects").select("id, name").eq("workspace_id", program.workspace_id).in("id", ids)
    );
    if (projects.error || !projects.data) {
      audit.error("program_projects_validation_failed", {
        programId: program.id,
        message: projects.error?.message ?? null,
        code: projects.error?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify the projects. Nothing was added." }, { status: 500 });
    }
    const nameById = new Map(projects.data.map((project) => [project.id, project.name] as const));
    if (projectIds.some((id) => !nameById.has(id))) {
      return NextResponse.json(
        { error: "One or more of these projects are not in this workspace. Nothing was added." },
        { status: 400 }
      );
    }

    const links = await supabase.from("program_links").select("link_type, linked_id").eq("program_id", program.id);
    if (links.error || !links.data) {
      audit.error("program_projects_links_read_failed", {
        programId: program.id,
        message: links.error?.message ?? null,
        code: links.error?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to read this program's links. Nothing was added." }, { status: 500 });
    }
    const linked = new Set(
      links.data.filter((link) => link.link_type === "project_record").map((link) => link.linked_id)
    );
    const newIds = projectIds.filter((id) => !linked.has(id));

    if (newIds.length > 0 && links.data.length + newIds.length > PROGRAM_LINKS_MAX) {
      return NextResponse.json(
        {
          error: `A program can hold ${PROGRAM_LINKS_MAX} linked records. This one has ${links.data.length}. Nothing was added.`,
        },
        { status: 409 }
      );
    }

    let added = 0;
    if (newIds.length > 0) {
      // A row someone else added since the read above is skipped, not an error.
      const insert = await supabase
        .from("program_links")
        .upsert(
          newIds.map((id) => ({
            program_id: program.id,
            link_type: "project_record",
            linked_id: id,
            label: nameById.get(id) ?? null,
            created_by: user.id,
          })),
          { onConflict: "program_id,link_type,linked_id", ignoreDuplicates: true }
        )
        .select("linked_id");
      if (insert.error || !insert.data) {
        audit.error("program_projects_insert_failed", {
          programId: program.id,
          message: insert.error?.message ?? null,
          code: insert.error?.code ?? null,
        });
        return NextResponse.json({ error: "Failed to add the projects. Nothing was added." }, { status: 500 });
      }
      added = insert.data.length;
    }

    audit.info("program_projects_added", {
      userId: user.id,
      programId: program.id,
      added,
      alreadyPresent: projectIds.length - added,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ added, alreadyPresent: projectIds.length - added });
  } catch (error) {
    audit.error("program_projects_add_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while adding projects" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("programs.projects.remove", request);
  const startedAt = Date.now();

  try {
    const prepared = await prepareWrite(request, context, audit);
    if (prepared.refusal) return prepared.refusal;
    const { supabase, user, program, projectIds } = prepared;

    let removed = 0;
    for (const ids of inBatches(projectIds)) {
      const result = await supabase
        .from("program_links")
        .delete()
        .eq("program_id", program.id)
        .eq("link_type", "project_record")
        .in("linked_id", ids)
        .select("linked_id");
      if (result.error || !result.data) {
        audit.error("program_projects_delete_failed", {
          programId: program.id,
          removed,
          message: result.error?.message ?? null,
          code: result.error?.code ?? null,
        });
        return NextResponse.json(
          { error: `Failed to remove the projects. ${removed} of ${projectIds.length} were removed.`, removed },
          { status: 500 }
        );
      }
      removed += result.data.length;
    }

    audit.info("program_projects_removed", {
      userId: user.id,
      programId: program.id,
      removed,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ removed });
  } catch (error) {
    audit.error("program_projects_remove_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while removing projects" }, { status: 500 });
  }
}
