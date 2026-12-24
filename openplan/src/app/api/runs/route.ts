import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { isWriteFailure, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";

const workspaceIdSchema = z.string().uuid();
const runIdSchema = z.string().uuid();
const runLimitSchema = z.coerce.number().int().min(1).max(200);
const runOffsetSchema = z.coerce.number().int().min(0).default(0);

const RUN_COLUMNS =
  "id, workspace_id, project_id, title, query_text, corridor_geojson, metrics, result_geojson, summary_text, ai_interpretation, created_at";
/** The history list. The map data and written results load one run at a time, by id. */
const RUN_LIST_COLUMNS = "id, workspace_id, project_id, title, query_text, metrics, created_at";
/** PostgREST's answer when the offset is past the last row. */
const OFFSET_PAST_END = "PGRST103";

const mapViewStateSchema = z.object({
  tractMetric: z.enum(["minority", "poverty", "income", "disadvantaged"]).optional(),
  showTracts: z.boolean().optional(),
  showCrashes: z.boolean().optional(),
  crashSeverityFilter: z.enum(["all", "fatal", "severe_injury", "injury"]).optional(),
  crashUserFilter: z.enum(["all", "pedestrian", "bicycle", "vru"]).optional(),
  activeDatasetOverlayId: z.string().uuid().nullable().optional(),
  activeOverlayContext: z
    .object({
      datasetId: z.string().uuid(),
      datasetName: z.string().min(1).max(160),
      overlayMode: z.enum(["coverage_footprint", "thematic_overlay"]),
      geometryAttachment: z.string().max(80).nullable().optional(),
      thematicMetricKey: z.string().max(80).nullable().optional(),
      thematicMetricLabel: z.string().max(120).nullable().optional(),
      connectorLabel: z.string().max(160).nullable().optional(),
    })
    .nullable()
    .optional(),
});
const runUpdateSchema = z.object({
  id: z.string().uuid(),
  mapViewState: mapViewStateSchema,
});

export async function GET(request: NextRequest) {
  const audit = createApiAuditLogger("runs.get", request);
  const startedAt = Date.now();

  try {
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const parsed = workspaceIdSchema.safeParse(workspaceId);

    if (!parsed.success) {
      audit.warn("validation_failed", { workspaceId });
      return NextResponse.json({ error: "Invalid workspaceId" }, { status: 400 });
    }

    const requestedLimit = request.nextUrl.searchParams.get("limit");
    let limit = 50;

    if (requestedLimit !== null) {
      const parsedLimit = runLimitSchema.safeParse(requestedLimit);

      if (!parsedLimit.success) {
        audit.warn("validation_failed", {
          workspaceId: parsed.data,
          requestedLimit,
          issues: parsedLimit.error.issues,
        });
        return NextResponse.json({ error: "Invalid limit" }, { status: 400 });
      }

      limit = parsedLimit.data;
    }

    const requestedRunId = request.nextUrl.searchParams.get("id");
    if (requestedRunId !== null && !runIdSchema.safeParse(requestedRunId).success) {
      audit.warn("validation_failed", { workspaceId: parsed.data, requestedRunId });
      return NextResponse.json({ error: "Invalid run id" }, { status: 400 });
    }

    const view = request.nextUrl.searchParams.get("view");
    const parsedOffset = runOffsetSchema.safeParse(request.nextUrl.searchParams.get("offset") ?? undefined);
    if ((view !== null && view !== "list") || !parsedOffset.success) {
      audit.warn("validation_failed", { workspaceId: parsed.data, view });
      return NextResponse.json({ error: "Invalid run list request" }, { status: 400 });
    }
    const offset = parsedOffset.data;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", {
        workspaceId: parsed.data,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("workspace_id", parsed.data)
      .eq("user_id", user.id)
      .maybeSingle();

    if (membershipError) {
      audit.error("membership_lookup_failed", {
        workspaceId: parsed.data,
        userId: user.id,
        message: membershipError.message,
        code: membershipError.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to verify workspace access",
          details: membershipError.message,
        },
        { status: 500 }
      );
    }

    if (!membership) {
      audit.warn("forbidden_workspace", {
        workspaceId: parsed.data,
        userId: user.id,
      });
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    if (!canAccessWorkspaceAction("runs.list", membership.role)) {
      audit.warn("forbidden_role", {
        workspaceId: parsed.data,
        userId: user.id,
        role: membership.role ?? null,
      });
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    if (requestedRunId) {
      const { data: run, error: runError } = await supabase
        .from("runs")
        .select(RUN_COLUMNS)
        .eq("workspace_id", parsed.data)
        .eq("id", requestedRunId)
        .maybeSingle();

      if (runError) {
        audit.error("fetch_failed", {
          workspaceId: parsed.data,
          runId: requestedRunId,
          userId: user.id,
          message: runError.message,
          code: runError.code ?? null,
        });
        return NextResponse.json(
          { error: "Failed to fetch run", details: runError.message },
          { status: 500 }
        );
      }

      if (!run) {
        audit.warn("run_not_found", { workspaceId: parsed.data, runId: requestedRunId, userId: user.id });
        return NextResponse.json({ error: "Run not found" }, { status: 404 });
      }

      audit.info("run_fetched", {
        workspaceId: parsed.data,
        runId: requestedRunId,
        userId: user.id,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json({ run }, { status: 200 });
    }

    if (view === "list") {
      const { data: rows, error: listError, count } = await supabase
        .from("runs")
        .select(RUN_LIST_COLUMNS, { count: "exact" })
        .eq("workspace_id", parsed.data)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);

      if (listError && listError.code !== OFFSET_PAST_END) {
        audit.error("fetch_failed", {
          workspaceId: parsed.data,
          userId: user.id,
          message: listError.message,
          code: listError.code ?? null,
        });
        return NextResponse.json(
          { error: "Failed to fetch runs", details: listError.message },
          { status: 500 }
        );
      }

      audit.info("runs_fetched", {
        workspaceId: parsed.data,
        userId: user.id,
        runCount: rows?.length ?? 0,
        limit,
        offset,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json({ runs: rows ?? [], total: count ?? null }, { status: 200 });
    }

    const { data, error } = await supabase
      .from("runs")
      .select(RUN_COLUMNS)
      .eq("workspace_id", parsed.data)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      audit.error("fetch_failed", {
        workspaceId: parsed.data,
        userId: user.id,
        message: error.message,
        code: error.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to fetch runs",
          details: error.message,
        },
        { status: 500 }
      );
    }

    audit.info("runs_fetched", {
      workspaceId: parsed.data,
      userId: user.id,
      runCount: data?.length ?? 0,
      limit,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ runs: data ?? [] }, { status: 200 });
  } catch (error) {
    audit.error("runs_get_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });

    return NextResponse.json(
      { error: "Unexpected error while fetching runs" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const audit = createApiAuditLogger("runs.patch", request);
  const startedAt = Date.now();

  try {
    const bodyBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!bodyBody.ok) return bodyBody.response;
    const body = bodyBody.data;
    const parsed = runUpdateSchema.safeParse(body);

    if (!parsed.success) {
      audit.warn("validation_failed", {
        issues: parsed.error.issues,
      });
      return NextResponse.json({ error: "Invalid run update payload" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", {
        runId: parsed.data.id,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: run, error: runLookupError } = await supabase
      .from("runs")
      .select("id, workspace_id, metrics")
      .eq("id", parsed.data.id)
      .maybeSingle();

    if (runLookupError) {
      audit.error("run_lookup_failed", {
        runId: parsed.data.id,
        userId: user.id,
        message: runLookupError.message,
        code: runLookupError.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to verify run access",
          details: runLookupError.message,
        },
        { status: 500 }
      );
    }

    if (!run) {
      audit.warn("run_not_found", {
        runId: parsed.data.id,
        userId: user.id,
      });
      return NextResponse.json({ error: "Run not found" }, { status: 404 });
    }

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("workspace_id", run.workspace_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (membershipError) {
      audit.error("membership_lookup_failed", {
        runId: parsed.data.id,
        workspaceId: run.workspace_id,
        userId: user.id,
        message: membershipError.message,
        code: membershipError.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to verify workspace access",
          details: membershipError.message,
        },
        { status: 500 }
      );
    }

    if (!membership) {
      audit.warn("forbidden_workspace", {
        runId: parsed.data.id,
        workspaceId: run.workspace_id,
        userId: user.id,
      });
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    if (!canAccessWorkspaceAction("runs.update", membership.role)) {
      audit.warn("forbidden_role", {
        runId: parsed.data.id,
        workspaceId: run.workspace_id,
        userId: user.id,
        role: membership.role ?? null,
      });
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const existingMetrics =
      run.metrics && typeof run.metrics === "object" && !Array.isArray(run.metrics)
        ? (run.metrics as Record<string, unknown>)
        : {};

    const nextMetrics = {
      ...existingMetrics,
      mapViewState: parsed.data.mapViewState,
    };

    // `.select()` is not decoration here. With RLS on, an UPDATE that matches
    // no rows is a SUCCESSFUL statement — Postgres filters the row set before
    // the write, PostgREST answers 204, and supabase-js hands back
    // `error: null`. Until 20260728000010 this table had a RESTRICTIVE writer
    // gate and no PERMISSIVE UPDATE policy, so every save matched zero rows and
    // this route reported success over it while audit-logging `run_updated`.
    // Counting the affected rows is what makes the next such gap loud.
    const { data: updatedRows, error: updateError } = await supabase
      .from("runs")
      .update({ metrics: nextMetrics })
      .eq("id", parsed.data.id)
      .select("id");

    if (updateError) {
      audit.error("update_failed", {
        runId: parsed.data.id,
        workspaceId: run.workspace_id,
        userId: user.id,
        message: updateError.message,
        code: updateError.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to update run",
          details: updateError.message,
        },
        { status: 500 }
      );
    }

    if ((updatedRows?.length ?? 0) === 0) {
      // The run was readable a moment ago and the caller passed both the
      // membership and the role check, so reaching here means the database
      // refused a write the application believed was allowed — or the row was
      // deleted concurrently. Either way the save did not happen, and saying
      // otherwise is the defect this branch exists to prevent.
      audit.error("update_matched_no_rows", {
        runId: parsed.data.id,
        workspaceId: run.workspace_id,
        userId: user.id,
        role: membership.role ?? null,
      });

      return NextResponse.json(
        {
          error: "Run update did not apply",
          details:
            "The database matched no rows for this run, so nothing was saved. The run may have been deleted, or a row-level security policy refused the write.",
        },
        { status: 500 }
      );
    }

    audit.info("run_updated", {
      runId: parsed.data.id,
      workspaceId: run.workspace_id,
      userId: user.id,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    audit.error("runs_patch_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });

    return NextResponse.json(
      { error: "Unexpected error while updating run" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const audit = createApiAuditLogger("runs.delete", request);
  const startedAt = Date.now();

  try {
    const runId = request.nextUrl.searchParams.get("id");
    const parsed = runIdSchema.safeParse(runId);

    if (!parsed.success) {
      audit.warn("validation_failed", { runId });
      return NextResponse.json({ error: "Invalid run id" }, { status: 400 });
    }

    const confirmed = request.nextUrl.searchParams.get("confirm") === "true";
    if (!confirmed) {
      audit.warn("delete_confirmation_required", {
        runId: parsed.data,
      });

      return NextResponse.json(
        { error: "Run deletion requires explicit confirmation" },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", {
        runId: parsed.data,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: run, error: runLookupError } = await supabase
      .from("runs")
      .select("id, workspace_id")
      .eq("id", parsed.data)
      .maybeSingle();

    if (runLookupError) {
      audit.error("run_lookup_failed", {
        runId: parsed.data,
        userId: user.id,
        message: runLookupError.message,
        code: runLookupError.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to verify run access",
          details: runLookupError.message,
        },
        { status: 500 }
      );
    }

    if (!run) {
      audit.warn("run_not_found", {
        runId: parsed.data,
        userId: user.id,
      });
      return NextResponse.json({ error: "Run not found" }, { status: 404 });
    }

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("workspace_id", run.workspace_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (membershipError) {
      audit.error("membership_lookup_failed", {
        runId: parsed.data,
        workspaceId: run.workspace_id,
        userId: user.id,
        message: membershipError.message,
        code: membershipError.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to verify workspace access",
          details: membershipError.message,
        },
        { status: 500 }
      );
    }

    if (!membership) {
      audit.warn("forbidden_workspace", {
        runId: parsed.data,
        workspaceId: run.workspace_id,
        userId: user.id,
      });
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    if (!canAccessWorkspaceAction("runs.delete", membership.role)) {
      audit.warn("forbidden_role", {
        runId: parsed.data,
        workspaceId: run.workspace_id,
        userId: user.id,
        role: membership.role ?? null,
      });
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    // `.select()` is what makes "matched no rows" visible at all — see the
    // corridor DELETE and `write-outcome.ts`. Without it this route answered
    // `{ success: true }` for a run it did not delete, which is worse here than
    // almost anywhere else: a planner deleting a run is usually deleting one they
    // must not keep, and being told it is gone when it is not is a false
    // assurance, not a cosmetic bug.
    const { data: deletedRun, error } = await supabase
      .from("runs")
      .delete()
      .eq("id", parsed.data)
      .select("id")
      .maybeSingle();

    if (isWriteFailure(error)) {
      audit.error("delete_failed", {
        runId: parsed.data,
        workspaceId: run.workspace_id,
        userId: user.id,
        message: error?.message ?? "unknown",
        code: error?.code ?? null,
      });

      return NextResponse.json(
        {
          error: "Failed to delete run",
          details: error?.message ?? "Unknown delete failure",
        },
        { status: 500 }
      );
    }

    if (writeMatchedNoRows({ data: deletedRun, error })) {
      // The run row was read through this same client above and the role gate
      // passed, so nothing matching now is the database refusing what the
      // application allowed — a 500 that says so, not a 404 inventing a missing
      // run and not a 200 inventing a deletion.
      audit.error("run_delete_matched_no_rows", {
        runId: parsed.data,
        workspaceId: run.workspace_id,
        userId: user.id,
      });

      return noRowsMatchedResponse({ subject: "run", targetWasVerified: true });
    }

    audit.info("run_deleted", {
      runId: parsed.data,
      workspaceId: run.workspace_id,
      userId: user.id,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    audit.error("runs_delete_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });

    return NextResponse.json(
      { error: "Unexpected error while deleting run" },
      { status: 500 }
    );
  }
}
