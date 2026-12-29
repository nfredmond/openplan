import { contractDateProblem } from "@/lib/invoicing/request-dates";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { isWriteFailure, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";

const ENGAGEMENT_SELECT =
  "id, workspace_id, client_id, project_id, parent_engagement_id, title, reference_code, engagement_kind, billing_basis, not_to_exceed_amount, start_date, end_date, status, notes, created_by, created_at, updated_at";

const paramsSchema = z.object({
  engagementId: z.string().uuid(),
});

const patchEngagementSchema = z
  .object({
    workspaceId: z.string().uuid(),
    clientId: z.string().uuid().optional(),
    projectId: z.union([z.string().uuid(), z.null()]).optional(),
    title: z.string().trim().min(1).max(300).optional(),
    referenceCode: z.union([z.string().trim().max(120), z.null()]).optional(),
    engagementKind: z.enum(["contract", "task_order", "on_call", "other"]).optional(),
    billingBasis: z
      .union([z.enum(["lump_sum", "time_and_materials", "cost_plus", "milestone", "progress_payment"]), z.null()])
      .optional(),
    // z.null() must be tried FIRST: z.coerce.number() would coerce null to 0,
    // silently turning "clear the ceiling" into "set a zero ceiling".
    notToExceedAmount: z.union([z.null(), z.coerce.number().min(0)]).optional(),
    startDate: z.string().trim().date().or(z.literal("")).nullable().optional(),
    endDate: z.string().trim().date().or(z.literal("")).nullable().optional(),
    status: z.enum(["pending", "active", "closed"]).optional(),
    notes: z.union([z.string().trim().max(4000), z.null()]).optional(),
  })
  .refine(
    (value) =>
      value.clientId !== undefined ||
      value.projectId !== undefined ||
      value.title !== undefined ||
      value.referenceCode !== undefined ||
      value.engagementKind !== undefined ||
      value.billingBasis !== undefined ||
      value.notToExceedAmount !== undefined ||
      value.startDate !== undefined ||
      value.endDate !== undefined ||
      value.status !== undefined ||
      value.notes !== undefined,
    { message: "Change at least one contract field", path: ["title"] }
  );

type RouteContext = {
  params: Promise<{ engagementId: string }>;
};

/** A nullable text patch: null clears, a blank string also clears, text stores trimmed. */
function nullableText(value: string | null): string | null {
  return value === null ? null : value.trim() || null;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("invoicing.engagements.patch", request);
  const startedAt = Date.now();

  try {
    const parsedParams = paramsSchema.safeParse(await context.params);
    if (!parsedParams.success) {
      audit.warn("params_validation_failed", { issues: parsedParams.error.issues });
      return NextResponse.json({ error: "Invalid contract id" }, { status: 400 });
    }

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!payloadBody.ok) return payloadBody.response;
    const parsed = patchEngagementSchema.safeParse(payloadBody.data);

    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid contract details" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", { durationMs: Date.now() - startedAt });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("workspace_id", parsed.data.workspaceId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (membershipError || !membership) {
      audit.warn("workspace_membership_missing", {
        workspaceId: parsed.data.workspaceId,
        userId: user.id,
        message: membershipError?.message ?? null,
      });
      return NextResponse.json({ error: "Workspace access not found" }, { status: 403 });
    }

    if (!canAccessWorkspaceAction("invoices.write", membership.role)) {
      audit.warn("forbidden", { workspaceId: parsed.data.workspaceId, userId: user.id, role: membership.role });
      return NextResponse.json({ error: "Owner or admin role required for invoice writes" }, { status: 403 });
    }

    const { data: engagement, error: engagementError } = await supabase
      .from("invoicing_engagements")
      .select("id, workspace_id, client_id, start_date, end_date, updated_at")
      .eq("id", parsedParams.data.engagementId)
      .single();

    if (engagementError || !engagement || engagement.workspace_id !== parsed.data.workspaceId) {
      audit.warn("engagement_workspace_mismatch", {
        engagementId: parsedParams.data.engagementId,
        workspaceId: parsed.data.workspaceId,
        message: engagementError?.message ?? null,
      });
      return NextResponse.json({ error: "Contract is not available in the requested workspace" }, { status: 404 });
    }

    // Dates already saved in the wrong order do not hold back the other fields.
    const { startDate = engagement.start_date, endDate = engagement.end_date } = parsed.data;
    const datesSent = parsed.data.startDate !== undefined || parsed.data.endDate !== undefined;
    const dateProblem = datesSent ? contractDateProblem(startDate, endDate) : null;
    if (dateProblem) return NextResponse.json({ error: dateProblem }, { status: 400 });

    if (parsed.data.clientId) {
      const { data: clientRow, error: clientError } = await supabase
        .from("invoicing_clients")
        .select("id, workspace_id")
        .eq("id", parsed.data.clientId)
        .single();

      if (clientError || !clientRow || clientRow.workspace_id !== parsed.data.workspaceId) {
        audit.warn("client_workspace_mismatch", {
          workspaceId: parsed.data.workspaceId,
          clientId: parsed.data.clientId,
          message: clientError?.message ?? null,
        });
        return NextResponse.json({ error: "Client is not available in the requested workspace" }, { status: 400 });
      }

      // Repointing an engagement to a different client while non-void
      // invoices reference it would leave those invoices billing the OLD
      // client under an engagement the NEW client owns — the exact coherence
      // the invoice create path enforces. Refuse until they are voided.
      if ((engagement as { client_id: string }).client_id !== parsed.data.clientId) {
        const { data: liveInvoices, error: liveInvoicesError } = await supabase
          .from("client_invoices")
          .select("id")
          .eq("engagement_id", parsedParams.data.engagementId)
          .neq("status", "void")
          .limit(1);

        if (liveInvoicesError) {
          audit.error("engagement_repoint_invoice_check_failed", {
            engagementId: parsedParams.data.engagementId,
            message: liveInvoicesError.message,
          });
          return NextResponse.json({ error: "Failed to verify the contract's invoices" }, { status: 500 });
        }

        if ((liveInvoices ?? []).length > 0) {
          return NextResponse.json(
            {
              error:
                "This contract has non-void invoices billed to its current client; void them before moving the contract to another client",
            },
            { status: 409 }
          );
        }
      }
    }

    if (parsed.data.projectId) {
      const { data: project, error: projectError } = await supabase
        .from("projects")
        .select("id, workspace_id")
        .eq("id", parsed.data.projectId)
        .single();

      if (projectError || !project || project.workspace_id !== parsed.data.workspaceId) {
        audit.warn("project_workspace_mismatch", {
          workspaceId: parsed.data.workspaceId,
          projectId: parsed.data.projectId,
          message: projectError?.message ?? null,
        });
        return NextResponse.json({ error: "Project is not available in the requested workspace" }, { status: 400 });
      }
    }

    const update: Record<string, unknown> = {};
    if (parsed.data.clientId !== undefined) update.client_id = parsed.data.clientId;
    if (parsed.data.projectId !== undefined) update.project_id = parsed.data.projectId;
    if (parsed.data.title !== undefined) update.title = parsed.data.title;
    if (parsed.data.referenceCode !== undefined) update.reference_code = nullableText(parsed.data.referenceCode);
    if (parsed.data.engagementKind !== undefined) update.engagement_kind = parsed.data.engagementKind;
    if (parsed.data.billingBasis !== undefined) update.billing_basis = parsed.data.billingBasis;
    if (parsed.data.notToExceedAmount !== undefined) update.not_to_exceed_amount = parsed.data.notToExceedAmount;
    if (parsed.data.startDate !== undefined) update.start_date = nullableText(parsed.data.startDate);
    if (parsed.data.endDate !== undefined) update.end_date = nullableText(parsed.data.endDate);
    if (parsed.data.status !== undefined) update.status = parsed.data.status;
    if (parsed.data.notes !== undefined) update.notes = nullableText(parsed.data.notes);

    // A concurrent change to the other date must not invalidate the pair we checked.
    const checksStoredDate =
      (parsed.data.startDate && parsed.data.endDate === undefined) ||
      (parsed.data.endDate && parsed.data.startDate === undefined);
    const { data, error } = await supabase
      .from("invoicing_engagements")
      .update(update)
      .match({ id: engagement.id, ...(checksStoredDate ? { updated_at: engagement.updated_at } : {}) })
      .select(ENGAGEMENT_SELECT)
      .single();

    if (isWriteFailure(error)) {
      audit.error("invoicing_engagement_update_failed", {
        engagementId: engagement.id,
        workspaceId: parsed.data.workspaceId,
        message: error?.message ?? "invoicing_engagement_update_returned_no_row",
      });
      return NextResponse.json({ error: "Failed to update contract" }, { status: 500 });
    }

    if (writeMatchedNoRows({ data, error })) {
      // The engagement row itself was read back through the caller's own client
      // above and the role check passed, so a zero-row update is the database
      // refusing a write the application had already allowed.
      audit.error("invoicing_engagement_update_matched_no_rows", {
        engagementId: engagement.id,
        workspaceId: parsed.data.workspaceId,
        userId: user.id,
      });
      return noRowsMatchedResponse({ subject: "contract", targetWasVerified: true });
    }

    audit.info("invoicing_engagement_updated", {
      engagementId: engagement.id,
      workspaceId: parsed.data.workspaceId,
      userId: user.id,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ engagement: data });
  } catch (error) {
    audit.error("invoicing_engagement_patch_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while updating contract" }, { status: 500 });
  }
}
