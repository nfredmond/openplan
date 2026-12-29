import { requireProviderBrowserOrigin } from "@/lib/assistant/provider-server";
import { projectJurisdictionInputSchema, resolveProjectJurisdiction } from "@/lib/projects/project-jurisdiction";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { projectEstimateDecimal, projectEstimateRequestData } from "@/lib/projects/estimated-cost";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProjectAccess } from "@/lib/programs/api";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { isWriteFailure, noRowsMatchedResponse, refusedByDatabase, writeMatchedNoRows } from "@/lib/http/write-outcome";
import { missingWriteRpc } from "@/lib/supabase/pending-schema";
import { CLEARED_BUDGET_IMPACT, readBudgetClear } from "@/lib/projects/budget-history";
import { formatMoney } from "@/lib/money/format";
import { compareMoney, parseOptionalMoney, subtractMoney, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { formatRecordedMoment, instantFromWallClock, isAfterToday, loadWorkspaceCalendar, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import {
  projectDeliveryPhaseSchema,
  projectNameSchema,
  projectPlanTypeSchema,
  projectStatusSchema,
  projectSummarySchema,
} from "@/lib/projects/project-record-schemas";
import {
  projectDeleteRefusalBody,
  readProjectDeleteOutcome,
} from "@/lib/projects/project-delete-outcome";
import { placeGeoidStringSchema, placeKindSchema, refinePlaceReference } from "@/lib/api/place-geographies";
import { corridorGeojsonSchema } from "@/lib/models/run-launch";
import { resolvePlaceBoundary } from "@/lib/geographies/place-resolver";
import {
  clearedProjectPlace,
  PROJECT_PLACE_COLUMNS,
  projectPlaceFromDrawnArea,
  projectPlaceFromPlaceBoundary,
  projectPlaceFromUploadedArea,
} from "@/lib/projects/project-place";

/**
 * The project record itself: edit it, or delete it.
 *
 * WHY THIS ROUTE EXISTS. Projects were the only top-level module with no detail
 * route at all. Plans, programs, reports, scenarios, campaigns and missions all
 * had a PATCH; a project had five sub-routes and no way to change its own row.
 * A planner who mistyped a project name was stuck with it permanently, and a
 * workspace could only ever grow — which, under the self-serve posture, is a
 * defect rather than a caveat.
 *
 * The sibling `location/route.ts` argued for sub-routes over a general PATCH so
 * that fixing the map would not "open a broad mutable surface on the project
 * record as a side effect". That reasoning was right about ITS change and is
 * left intact: location still lives in its own route, and this one does not
 * touch coordinates. Editing the record is not a side effect here; it is the
 * point.
 *
 * DELETE is the careful half. `projects` is the spine — 16 tables cascade from
 * it, 17 more get their `project_id` blanked — so this route refuses any
 * project that carries anything, naming what and where, and offers a status
 * change instead. There is no force flag; the reasoning is in
 * `project-delete-preconditions.ts`.
 */

// Setting a searched place re-resolves the boundary through TIGERweb.
export const runtime = "nodejs";

const paramsSchema = z.object({ projectId: z.string().uuid() });

const estimatedCostSchema = z.object({
  amount: z.union([z.number(), z.string()]).transform((value, context) => {
    try { return projectEstimateDecimal(value); }
    catch {
      context.addIssue({ code: "custom", message: "Use a positive decimal estimate with whole cents, at most 1000000000000000." });
      return z.NEVER;
    }
  }),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency code."),
  basisYear: z.number().int().min(1800).max(3000).nullable().optional(),
  sourceDocumentId: z.string().uuid().nullable().optional(),
});

const BUDGET_AMOUNT_MESSAGE = "Enter a budget from 0.01 to 999,999,999,999.99 in whole cents.";

/** NUMERIC(14,2). A fraction of a cent is refused, never rounded into a budget nobody entered. */
const budgetAmountSchema = z
  .number({ error: BUDGET_AMOUNT_MESSAGE })
  .min(0.01, BUDGET_AMOUNT_MESSAGE)
  .max(999_999_999_999.99, BUDGET_AMOUNT_MESSAGE)
  .refine((value) => Number(value.toFixed(2)) === value, BUDGET_AMOUNT_MESSAGE);

const budgetApprovedOnSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the approval date as a calendar day.")
  // The floor catches a mistyped year such as 0202, which is otherwise a real date.
  .refine((value) => value >= "1800-01-01" && instantFromWallClock(`${value}T12:00`, UTC_TIME_ZONE) !== null, "Enter a real approval date.");

/**
 * Every field optional, at least one required. A PATCH that names no field is a
 * caller bug worth reporting rather than a no-op worth pretending succeeded.
 *
 * `summary` accepts null to clear it; the three vocabulary fields do not,
 * because their columns are NOT NULL with defaults — clearing one has no
 * meaning, where blanking a summary does.
 */
const patchProjectSchema = z
  .object({
    jurisdiction: projectJurisdictionInputSchema.optional(),
    expectedRevision: z.string().datetime({ offset: true }).optional(),
    name: projectNameSchema.optional(),
    summary: projectSummarySchema.nullable().optional(),
    status: projectStatusSchema.optional(),
    planType: projectPlanTypeSchema.optional(),
    deliveryPhase: projectDeliveryPhaseSchema.optional(),
    estimatedCost: z.union([estimatedCostSchema, z.null()]).optional(),
    /** The stated project budget. Saved on its own; see `saveProjectBudget`. */
    budgetAmount: budgetAmountSchema.nullable().optional(),
    /** The budget the planner was looking at, or null when none was entered. */
    budgetReplaces: z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/, "Send the budget this one replaces.").nullable().optional(),
    budgetChangeReason: z.string().trim().min(1, "Enter the reason for the change.").max(2000, "Keep the reason to 2,000 characters.").optional(),
    budgetApprovedOn: budgetApprovedOnSchema.optional(),
    /**
     * The area this project studies (20260728000009) — not its map marker,
     * which stays with `location/route.ts`.
     *
     * A searched place is sent as a REFERENCE and re-resolved here, following
     * `/api/workspaces/home-geography`: a client-supplied bbox would be an
     * unverifiable geography wearing trusted-looking provenance. A drawn area
     * is sent as geometry, because there is nothing to look it up by.
     */
    place: z
      .union([
        z
          .object({
            mode: z.literal("place"),
            kind: placeKindSchema,
            geoid: placeGeoidStringSchema,
            label: z.string().trim().min(1).max(200).optional(),
          })
          .superRefine(refinePlaceReference),
        z.object({
          mode: z.literal("drawn"),
          geometry: corridorGeojsonSchema,
          label: z.string().trim().min(1).max(200).optional(),
        }),
        z.object({
          mode: z.literal("uploaded"),
          geometry: corridorGeojsonSchema,
          label: z.string().trim().min(1).max(200).optional(),
        }),
        z.null(),
      ])
      .optional(),
  })
  .strict()
  .refine((value) => value.jurisdiction ? Boolean(value.expectedRevision && Object.keys(value).length === 2) : value.expectedRevision === undefined, { message: "Save jurisdiction separately with the expected project revision." })
  .refine(
    (value) => {
      const { budgetAmount, budgetReplaces, budgetChangeReason, budgetApprovedOn, ...others } = value;
      if (budgetAmount === undefined) {
        return budgetReplaces === undefined && budgetChangeReason === undefined && budgetApprovedOn === undefined;
      }
      return Object.values(others).every((field) => field === undefined);
    },
    { message: "Save the project budget by itself." }
  )
  .refine((value) => value.budgetAmount === undefined || value.budgetReplaces !== undefined, {
    message: "Send the budget this one replaces.",
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "Provide at least one field to update.",
  });

type ProjectAccess = Awaited<ReturnType<typeof loadProjectAccess>>;

/** Shared auth + access resolution. Returns either a failure response or the access record. */
async function resolveAccess(
  request: NextRequest,
  projectId: string,
  audit: ReturnType<typeof createApiAuditLogger>
): Promise<{ response: NextResponse } | { access: ProjectAccess; userId: string; supabase: Awaited<ReturnType<typeof createClient>> }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const access = await loadProjectAccess(supabase, projectId, user.id, "programs.write");

  if (access.error) {
    audit.error("project_access_failed", {
      projectId,
      message: access.error.message,
      code: access.error.code ?? null,
    });
    return { response: NextResponse.json({ error: "Failed to verify project access" }, { status: 500 }) };
  }

  if (!access.project) {
    return { response: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
  }

  if (!access.membership || !access.allowed) {
    return { response: NextResponse.json({ error: "Workspace access denied" }, { status: 403 }) };
  }

  return { access, userId: user.id, supabase };
}

type ProjectSupabase = Awaited<ReturnType<typeof createClient>>;

function sameBudget(left: ExactMoneyAmount | null, right: ExactMoneyAmount | null): boolean {
  return left === null || right === null ? left === right : compareMoney(left, right) === 0;
}

/** Not "someone else": it may be this planner's own save whose reply was lost. */
function budgetChangedResponse() {
  return NextResponse.json(
    { error: "The project budget changed after you opened it. Check the current amount before saving yours." },
    { status: 409 }
  );
}

const BUDGET_SELECT = "id, budget_amount::text, updated_at";

function readStoredBudget(supabase: ProjectSupabase, projectId: string) {
  return supabase.from("projects").select(BUDGET_SELECT).eq("id", projectId).maybeSingle();
}

/** Write a budget only while the stored one is still `from`, so a concurrent change is never overwritten. */
async function writeBudget(supabase: ProjectSupabase, projectId: string, from: string | null, to: string | null) {
  const outcome = <T,>(written: { data: T; error: { code?: string; message: string } | null }) => ({
    data: written.data,
    error: isWriteFailure(written.error) ? written.error : null,
    matchedNoRows: writeMatchedNoRows(written),
  });
  if (from === null) {
    const entered = await supabase.from("projects").update({ budget_amount: to }).eq("id", projectId).is("budget_amount", null).select(BUDGET_SELECT).maybeSingle();
    return outcome(entered);
  }
  const changed = await supabase.from("projects").update({ budget_amount: to }).eq("id", projectId).eq("budget_amount", from).select(BUDGET_SELECT).maybeSingle();
  return outcome(changed);
}

/**
 * Enter, change or clear the stated project budget.
 *
 * The request names the budget the planner was looking at. When that is no
 * longer the stored one, nothing is saved: the recorded change would otherwise
 * start from an amount nobody approved leaving.
 *
 * The first amount is simply stored. Every later change also leaves one
 * approved project decision naming both amounts, the reason and the approval
 * date. Clears save both together. On an older installation or for other
 * changes the budget is written first and put back if the decision cannot be
 * saved. The reverse order would need to delete a decision, and
 * `project_decisions` has no delete policy for members: the row would survive
 * and claim an approved change that never took effect.
 */
async function saveProjectBudget({
  supabase,
  project,
  userId,
  role,
  requested,
  replaces,
  reason,
  approvedOn,
  audit,
  startedAt,
}: {
  supabase: ProjectSupabase;
  project: { id: string; workspace_id: string };
  userId: string;
  role: string | null;
  requested: number | null;
  replaces: string | null;
  reason: string | undefined;
  approvedOn: string | undefined;
  audit: ReturnType<typeof createApiAuditLogger>;
  startedAt: number;
}): Promise<NextResponse> {
  const stored = await readStoredBudget(supabase, project.id);
  if (stored.error || !stored.data) {
    audit.error("project_budget_read_failed", { projectId: project.id, message: stored.error?.message ?? "no row" });
    return NextResponse.json(
      { error: "The current budget could not be read, so nothing was saved. Try again." },
      { status: 500 }
    );
  }

  const from: string | null = stored.data.budget_amount;
  const to = requested === null ? null : requested.toFixed(2);
  const previous = parseOptionalMoney(from);
  if (!sameBudget(previous, replaces)) return budgetChangedResponse();
  if (sameBudget(previous, requested)) return NextResponse.json({ project: stored.data }, { status: 200 });

  let decision: Record<string, unknown> | null = null;
  const needsDecision = previous !== null || await readBudgetClear(supabase, project.id);
  if (needsDecision === null) {
    audit.error("project_budget_history_read_failed", { projectId: project.id });
    return NextResponse.json({ error: "Budget history could not be read. Nothing was saved. Try again." }, { status: 500 });
  }
  if (needsDecision) {
    if (!reason || !approvedOn) {
      return NextResponse.json(
        { error: "Enter the reason for the change and the date it was approved." },
        { status: 400 }
      );
    }
    const calendar = await loadWorkspaceCalendar(supabase, project.workspace_id);
    if (isAfterToday(approvedOn, calendar)) {
      return NextResponse.json({ error: "The approval date cannot be in the future." }, { status: 400 });
    }
    const money = (value: number | string | null) => formatMoney(value, { precision: "cents" });
    const approvedDay = formatRecordedMoment(approvedOn, UTC_TIME_ZONE);
    let title: string;
    let impact = "";
    if (previous !== null && requested !== null) {
      title = `Project budget changed from ${money(previous)} to ${money(requested)}`;
      const difference = subtractMoney(requested, previous);
      impact = compareMoney(difference, 0) > 0
        ? `Increase of ${money(difference)}.`
        : `Decrease of ${money(subtractMoney(0, difference))}.`;
    } else if (previous !== null) {
      title = `Project budget of ${money(previous)} cleared`;
      impact = CLEARED_BUDGET_IMPACT;
    } else {
      title = `Project budget set to ${money(requested)} after clearing`;
    }
    decision = {
      id: crypto.randomUUID(),
      project_id: project.id,
      title,
      rationale: reason,
      status: "approved",
      impact_summary: `${impact} Approved ${approvedDay}.`.trim(),
      // Midday on the workspace calendar, so the stored moment reads as that day.
      decided_at: instantFromWallClock(`${approvedOn}T12:00`, calendar.timeZone),
      created_by: userId,
    };
  }

  // Only a missing RPC allows the old two-write path. A lost reply may mean
  // both rows committed, so never replay the save on a transport error.
  const clear = decision && to === null
    ? await supabase.rpc("clear_project_budget", {
        p_project_id: project.id, p_workspace_id: project.workspace_id, p_from: from, p_decision: decision,
      })
    : null;
  const atomic = clear && !missingWriteRpc(clear.error, "clear_project_budget");
  const saved = atomic
    ? { data: clear.data, error: clear.error, matchedNoRows: clear.data === null }
    : await writeBudget(supabase, project.id, from, to);
  if (saved.error) {
    audit.error("project_budget_update_failed", { projectId: project.id, message: saved.error.message, code: saved.error.code ?? null });
    if (saved.error.code === "42501") {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }
    if (atomic && !refusedByDatabase(saved.error)) {
      return NextResponse.json(
        { error: "Could not confirm that the budget was cleared. Reload the page and check the current budget." },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: "Failed to save the project budget. Try again." }, { status: 500 });
  }
  if (saved.matchedNoRows) {
    const current = await readStoredBudget(supabase, project.id);
    if (current.data && current.data.budget_amount !== from) {
      return budgetChangedResponse();
    }
    audit.error("project_budget_update_matched_no_rows", { projectId: project.id, workspaceId: project.workspace_id, userId, role });
    return noRowsMatchedResponse({ subject: "project budget", targetWasVerified: true });
  }

  if (decision && !atomic) {
    const recorded = await supabase.from("project_decisions").insert(decision).select("id").single();
    if (recorded.error || !recorded.data) {
      audit.error("project_budget_decision_failed", { projectId: project.id, message: recorded.error?.message ?? "no row" });
      // A lost reply is not a lost row. Put the budget back only once the
      // decision is known to be absent.
      const check = await supabase.from("project_decisions").select("id").eq("id", decision.id).maybeSingle();
      if (check.error || !check.data) {
        const restored = check.error ? null : await writeBudget(supabase, project.id, to, from);
        if (restored && !restored.error && !restored.matchedNoRows) {
          return NextResponse.json(
            { error: "The change could not be recorded, so the budget was not changed. Try again." },
            { status: 500 }
          );
        }
        audit.error("project_budget_changed_without_decision", { projectId: project.id, workspaceId: project.workspace_id, userId, from, to });
        return NextResponse.json(
          { error: "The budget may have changed without a record. Check the current amount and the project decisions." },
          { status: 500 }
        );
      }
    }
  }

  audit.info("project_updated", {
    projectId: project.id,
    workspaceId: project.workspace_id,
    userId,
    fields: ["budget_amount"],
    decisionId: decision?.id ?? null,
    durationMs: Date.now() - startedAt,
  });
  return NextResponse.json({ project: saved.data }, { status: 200 });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const audit = createApiAuditLogger("projects.patch", request);
  const startedAt = Date.now();

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) {
      return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
    }

    const body = await readJsonWithLimit(request, BODY_LIMITS.normalJson);
    if (!body.ok) return body.response;

    const payload = patchProjectSchema.safeParse(projectEstimateRequestData(body.text, body.parseError ? null : body.data));
    if (!payload.success) {
      audit.warn("validation_failed", { issues: payload.error.issues });
      return NextResponse.json(
        { error: payload.error.issues[0]?.message ?? "Invalid project payload" },
        { status: 400 }
      );
    }

    const resolved = await resolveAccess(request, routeParams.data.projectId, audit);
    if ("response" in resolved) return resolved.response;
    const { access, userId, supabase } = resolved;
    const project = access.project!;

    if (payload.data.jurisdiction) {
      if (["x-openplan-assistant-execution-source", "x-openplan-assistant-input-hash", "x-openplan-assistant-approval-id"].some(key => request.headers.has(key))) {
        return NextResponse.json({ error: "Project jurisdiction requires a human decision." }, { status: 403 });
      }
      try { requireProviderBrowserOrigin(request); } catch {
        return NextResponse.json({ error: "Project jurisdiction requires the project browser form." }, { status: 403 });
      }
      if (request.headers.get("x-openplan-expected-user") !== userId || request.headers.get("x-openplan-expected-workspace") !== project.workspace_id) {
        return NextResponse.json({ error: "The account or workspace changed. Keep your draft." }, { status: 403 });
      }
      if (project.updated_at !== payload.data.expectedRevision) {
        return NextResponse.json({ error: "The project changed. Keep your draft and reload to compare before saving." }, { status: 409 });
      }
      let jurisdiction;
      try { jurisdiction = await resolveProjectJurisdiction(payload.data.jurisdiction, userId, resolvePlaceBoundary); }
      catch { return NextResponse.json({ error: "Jurisdiction identity could not be resolved. Keep your draft." }, { status: 503 }); }
      // Only this field crosses the service seam. Access was checked with the user
      // client above; workspace and revision remain predicates on the actual write.
      const saved = await createServiceRoleClient().from("projects").update({ jurisdiction_context: jurisdiction })
        .eq("id", project.id).eq("workspace_id", project.workspace_id).eq("updated_at", payload.data.expectedRevision!)
        .select("id, updated_at, jurisdiction_context").maybeSingle();
      if (saved.error) return NextResponse.json({ error: "Could not confirm jurisdiction save. Keep your draft." }, { status: 503 });
      if (!saved.data) return NextResponse.json({ error: "The project changed. Keep your draft and reload to compare before saving." }, { status: 409 });
      audit.info("project_jurisdiction_updated", { projectId: project.id, workspaceId: project.workspace_id, userId });
      return NextResponse.json({ project: saved.data }, { headers: { "Cache-Control": "private, no-store" } });
    }

    if (payload.data.budgetAmount !== undefined) {
      if (["x-openplan-assistant-execution-source", "x-openplan-assistant-input-hash", "x-openplan-assistant-approval-id"].some(key => request.headers.has(key))) {
        return NextResponse.json({ error: "The project budget requires a human decision." }, { status: 403 });
      }
      return await saveProjectBudget({
        supabase,
        project,
        userId,
        role: access.membership?.role ?? null,
        requested: payload.data.budgetAmount,
        // The schema refuses a budget without it.
        replaces: payload.data.budgetReplaces ?? null,
        reason: payload.data.budgetChangeReason,
        approvedOn: payload.data.budgetApprovedOn,
        audit,
        startedAt,
      });
    }

    const updates: Record<string, unknown> = {};
    if (payload.data.name !== undefined) updates.name = payload.data.name;
    if (payload.data.summary !== undefined) updates.summary = payload.data.summary;
    if (payload.data.status !== undefined) updates.status = payload.data.status;
    if (payload.data.planType !== undefined) updates.plan_type = payload.data.planType;
    if (payload.data.deliveryPhase !== undefined) updates.delivery_phase = payload.data.deliveryPhase;

    if (payload.data.estimatedCost !== undefined) {
      if (payload.data.estimatedCost === null) {
        Object.assign(updates, {
          estimated_cost_amount: null,
          estimated_cost_currency: null,
          estimated_cost_basis_year: null,
          estimated_cost_source_document_id: null,
          estimated_cost_recorded_by: null,
          estimated_cost_recorded_at: null,
        });
      } else {
        const sourceDocumentId = payload.data.estimatedCost.sourceDocumentId ?? null;
        if (sourceDocumentId) {
          const sourceResult = await supabase
            .from("kb_documents")
            .select("id")
            .eq("id", sourceDocumentId)
            .eq("workspace_id", project.workspace_id)
            .eq("project_id", project.id)
            .single();
          if (sourceResult.error || !sourceResult.data) {
            return NextResponse.json(
              { error: "Choose a source document attached to this project." },
              { status: 400 }
            );
          }
        }
        Object.assign(updates, {
          estimated_cost_amount: payload.data.estimatedCost.amount,
          estimated_cost_currency: payload.data.estimatedCost.currency,
          estimated_cost_basis_year: payload.data.estimatedCost.basisYear ?? null,
          estimated_cost_source_document_id: sourceDocumentId,
          estimated_cost_recorded_by: userId,
          estimated_cost_recorded_at: new Date().toISOString(),
        });
      }
    }

    if (payload.data.place !== undefined) {
      if (payload.data.place === null) {
        Object.assign(updates, clearedProjectPlace());
      } else if (payload.data.place.mode === "place") {
        const boundary = await resolvePlaceBoundary(payload.data.place.kind, payload.data.place.geoid);
        if (!boundary) {
          // Fail closed. Recording the id without a verified boundary would
          // leave an area that renders as an empty or wrong extent everywhere
          // it is inherited — and inheritance is the whole point of the column.
          audit.warn("project_place_unresolved", {
            projectId: routeParams.data.projectId,
            kind: payload.data.place.kind,
            geoid: payload.data.place.geoid,
          });
          return NextResponse.json(
            {
              error: "Could not resolve that place",
              message:
                "The boundary service did not return a boundary for that place. Search for it again and pick it from the list.",
            },
            { status: 404 }
          );
        }
        Object.assign(
          updates,
          projectPlaceFromPlaceBoundary(boundary, { label: payload.data.place.label ?? null })
        );
      } else {
        const unresolvedArea = payload.data.place.mode === "uploaded"
          ? projectPlaceFromUploadedArea(payload.data.place.geometry, {
              label: payload.data.place.label ?? null,
            })
          : projectPlaceFromDrawnArea(payload.data.place.geometry, {
              label: payload.data.place.label ?? null,
            });
        if (!unresolvedArea) {
          const sourceLabel = payload.data.place.mode === "uploaded" ? "uploaded" : "drawn";
          return NextResponse.json(
            { error: `That ${sourceLabel} area has no usable coordinates.` },
            { status: 400 }
          );
        }
        Object.assign(updates, unresolvedArea);
      }
    }

    // User (RLS) client: projects_update re-checks membership and, since
    // 20260728000006, the restrictive writer policy re-checks role — so the
    // explicit gate above is defence in depth rather than the only guard.
    const { data, error } = await supabase
      .from("projects")
      .update(updates)
      .eq("id", project.id)
      .select(`id, name, summary, status, plan_type, delivery_phase, estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year, estimated_cost_source_document_id, estimated_cost_recorded_at, updated_at, ${PROJECT_PLACE_COLUMNS}`)
      .single();

    if (isWriteFailure(error)) {
      audit.error("project_update_failed", {
        projectId: project.id,
        message: error?.message ?? "unknown",
        code: error?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to update project" }, { status: 500 });
    }

    if (writeMatchedNoRows({ data, error })) {
      // `resolveAccess` read this exact project row through the caller's own
      // client and passed the role gate, so a write that matches nothing is the
      // database refusing what the application allowed — not a missing project.
      audit.error("project_update_matched_no_rows", {
        projectId: project.id,
        workspaceId: project.workspace_id,
        userId,
        role: access.membership?.role ?? null,
      });
      return noRowsMatchedResponse({ subject: "project", targetWasVerified: true });
    }

    audit.info("project_updated", {
      projectId: project.id,
      workspaceId: project.workspace_id,
      userId,
      fields: Object.keys(updates),
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ project: data }, { status: 200 });
  } catch (error) {
    audit.error("project_patch_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while updating project" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const audit = createApiAuditLogger("projects.delete", request);
  const startedAt = Date.now();

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) {
      return NextResponse.json({ error: "Invalid project id" }, { status: 400 });
    }

    const resolved = await resolveAccess(request, routeParams.data.projectId, audit);
    if ("response" in resolved) return resolved.response;
    const { access, userId, supabase } = resolved;
    const project = access.project!;

    // Count every reference before touching anything, through the same reader
    // the pre-flight check uses — so what the dialog told the planner and what
    // this route enforces cannot drift apart. RLS scopes these counts to the
    // caller's workspace, which is the same scope the delete would act in.
    const outcome = await readProjectDeleteOutcome({
      supabase,
      projectId: project.id,
      onDegradedCount: (message) => {
        audit.warn("project_delete_constrained_costed_count_failed", {
          projectId: project.id,
          message,
        });
      },
    });

    if (outcome.kind === "unreadable") {
      // A relation we cannot read is not a relation that is empty. Refusing is
      // the only safe reading — the alternative is deleting rows we failed to
      // notice.
      audit.warn("project_delete_precondition_unreadable", {
        projectId: project.id,
        tables: outcome.tables,
        errors: outcome.messages,
      });
      return NextResponse.json(
        {
          error: "Cannot confirm what is attached to this project",
          message:
            "Some related records could not be read, so deleting could destroy work this check did not see. " +
            "Retry once the workspace schema is fully available.",
          unreadable: outcome.tables,
        },
        { status: 503 }
      );
    }

    if (outcome.kind === "refused") {
      audit.info("project_delete_refused", {
        projectId: project.id,
        workspaceId: project.workspace_id,
        userId,
        blockerCount: outcome.assessment.blockers.length,
        hasCommitments: outcome.assessment.hasCommitments,
      });
      return NextResponse.json(
        { error: "Project is not empty", ...projectDeleteRefusalBody(outcome.assessment) },
        { status: 409 }
      );
    }

    // `.select()` so the deleted row comes back. A DELETE that matches nothing
    // is a SUCCESSFUL statement that changed nothing — which is exactly what
    // happened before 20260728000008, when `projects` had no DELETE policy at
    // all and RLS silently filtered every row out. Reporting "deleted" on that
    // is worse than failing, because the planner believes the project is gone.
    const { data: removed, error } = await supabase
      .from("projects")
      .delete()
      .eq("id", project.id)
      .select("id");

    if (error) {
      audit.error("project_delete_failed", {
        projectId: project.id,
        message: error.message,
        code: error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to delete project" }, { status: 500 });
    }

    if (!removed || removed.length === 0) {
      audit.error("project_delete_removed_nothing", {
        projectId: project.id,
        workspaceId: project.workspace_id,
        userId,
      });
      return NextResponse.json(
        {
          error: "Project was not deleted",
          message:
            "The delete was accepted but removed no rows, so the project is still there. " +
            "This usually means the workspace delete policy is missing on this deployment.",
        },
        { status: 500 }
      );
    }

    audit.info("project_deleted", {
      projectId: project.id,
      workspaceId: project.workspace_id,
      userId,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ deleted: { id: project.id, name: project.name } }, { status: 200 });
  } catch (error) {
    audit.error("project_delete_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while deleting project" }, { status: 500 });
  }
}
