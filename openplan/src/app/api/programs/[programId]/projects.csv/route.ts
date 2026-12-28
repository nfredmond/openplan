import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProgramAccess } from "@/lib/programs/api";
import { buildProgramProjectCsv, programProjectCsvFilename } from "@/lib/programs/project-list";
import { readProgramProjectRows } from "@/lib/programs/project-list-read";
import { createClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ programId: z.string().uuid() });

/** Download the program's project table, whole or not at all. */
export async function GET(request: NextRequest, context: { params: Promise<{ programId: string }> }) {
  const audit = createApiAuditLogger("programs.projects.csv", request);
  const startedAt = Date.now();

  try {
    const params = paramsSchema.safeParse(await context.params);
    if (!params.success) return NextResponse.json({ error: "Invalid program id" }, { status: 400 });

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const access = await loadProgramAccess(supabase, params.data.programId, user.id, "programs.read");
    if (access.error) {
      audit.error("program_access_failed", {
        programId: params.data.programId,
        userId: user.id,
        message: access.error.message,
        code: access.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load program" }, { status: 500 });
    }
    if (!access.program) return NextResponse.json({ error: "Program not found" }, { status: 404 });
    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const rows = await readProgramProjectRows(supabase, access.program);
    if (rows.error || !rows.data) {
      audit.error("program_projects_csv_read_failed", {
        programId: access.program.id,
        message: rows.error?.message ?? null,
        code: rows.error?.code ?? null,
      });
      return NextResponse.json(
        { error: "The project list could not be read in full, so no file was made. Try again." },
        { status: 500 }
      );
    }

    audit.info("program_projects_csv_exported", {
      userId: user.id,
      programId: access.program.id,
      rowCount: rows.data.length,
      durationMs: Date.now() - startedAt,
    });
    return new NextResponse(buildProgramProjectCsv(rows.data), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${programProjectCsvFilename(access.program.title)}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    audit.error("program_projects_csv_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while making the project file" }, { status: 500 });
  }
}
