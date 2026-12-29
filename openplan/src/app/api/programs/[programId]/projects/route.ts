import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { changeProgramLinks, readLinkedRecords } from "@/lib/api/link-changes";
import { loadProgramAccess } from "@/lib/programs/api";
import { PROGRAM_PROJECTS_PER_REQUEST } from "@/lib/programs/catalog";
import { createClient } from "@/lib/supabase/server";

/**
 * Add projects to a program, or take them out. Every other link stays as stored.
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

/** Everything both writes check first: a person asking, a valid request, a signed-in user, and write access. */
async function prepareWrite(request: NextRequest, context: RouteContext, audit: Audit) {
  const refuse = (error: string, status: number) => ({ refusal: NextResponse.json({ error }, { status }) });

  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return refuse("Invalid program id", 400);
  const { programId } = params.data;

  if (readAssistantExecutionSource(request) !== "manual") {
    audit.warn("planner_agent_execution_refused", { programId });
    return refuse("Changing a program's projects is not a registered Planner Agent action. Open the program to change them.", 403);
  }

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

    const { added, failure } = await changeProgramLinks(supabase, {
      programId: program.id,
      userId: user.id,
      links: projectIds.map((id) => ({
        link_type: "project_record",
        linked_id: id,
        label: nameById.get(id) ?? null,
      })),
    });
    if (failure) {
      audit.error("program_projects_insert_failed", {
        programId: program.id,
        status: failure.status,
        message: failure.cause?.message ?? failure.message,
        code: failure.cause?.code ?? null,
      });
      return NextResponse.json({ error: failure.message }, { status: failure.status });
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

    const { removed, failure } = await changeProgramLinks(supabase, {
      userId: user.id,
      programId: program.id,
      removing: projectIds.map((id) => ({ link_type: "project_record", linked_id: id })),
    });
    if (failure) {
      audit.error("program_projects_delete_failed", {
        programId: program.id, removed, message: failure.cause?.message ?? failure.message,
        code: failure.cause?.code ?? null,
      });
      const error = failure.removalFailed
        ? `Failed to remove the projects. ${removed} of ${projectIds.length} were removed.`
        : failure.message;
      return NextResponse.json({ error, removed }, { status: failure.status });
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
