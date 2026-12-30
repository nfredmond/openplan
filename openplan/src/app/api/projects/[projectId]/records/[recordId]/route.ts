import { checkObligationDate } from "@/lib/projects/award-obligation";
import { submittalAwardRefusal } from "@/lib/projects/submittal-award";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { SIGNED_IN_AS_ANOTHER, signedInAsAnother } from "@/lib/http/expected-user";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { requireWorkspaceWriteAccess } from "@/lib/auth/workspace-write-gate";
import { isWriteFailure, noRowsMatchedResponse, writeMatchedNoRows, saveFailedResponse } from "@/lib/http/write-outcome";
import { isOnRoster, loadWorkspaceRoster, type RosterServiceClient } from "@/lib/workspaces/roster";
import { instantFromWallClock, isAfterToday, isDateOnly, loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { decisionImpact, meetingNotes, readDecision, readMeeting } from "@/lib/projects/meeting-date";
import { futureOutcomeRefusal, recordDaySchema } from "@/lib/projects/record-outcome-day";

const paramsSchema = z.object({
  projectId: z.string().uuid(),
  recordId: z.string().uuid(),
});

/**
 * STATUS IS NOW OPTIONAL ON THE FOUR ASSIGNABLE TYPES, and that is the one
 * subtle thing about this schema.
 *
 * It was required, because a transition was the only edit this route made. With
 * assignment added, requiring it would force the reassignment UI to send the
 * status it happens to be holding — which is a stale-write hazard by
 * construction: two planners open the same board, one advances the status, the
 * other reassigns, and the second write silently rolls the first one back.
 *
 * THE REASSIGNMENT UI IS `src/components/projects/record-assignee-control.tsx`,
 * named here because this sentence asserted it for a while before it existed:
 * `assigneeUserId` shipped with route tests and no sender, so assignment was
 * create-time only and a departed member's work could be handed to nobody.
 * `every-api-route-has-a-caller` could not see it — the route had callers, the
 * FIELD had none — which is why
 * `src/test/every-record-patch-field-is-sent-by-a-caller.test.ts` now derives
 * this schema's accepted fields and requires each one to have a sender.
 *
 * So each field is written ONLY when present, and `atLeastOneFieldToWrite`
 * below refuses a body that would otherwise be an expensive no-op.
 *
 * WORDING AND DATES arrived last (title, summary or description, target or due
 * date, owner, agency, reference number, severity, mitigation). Until then a
 * slipped date or a typo could only be answered with a duplicate record. They
 * follow the same rule: written only when named, a blank text field clears it,
 * `null` clears a date, and a title can never be blank. See `EDIT_FIELDS` for
 * who may send them.
 */

/**
 * Wording and dates, plus the day a submittal was sent, its review cycle and
 * the day a decision was made: naming any one of them is a real edit.
 */
const EDIT_FIELDS = [
  "title", "summary", "description", "mitigation", "severity",
  "ownerLabel", "agencyLabel", "referenceNumber", "targetDate", "dueDate",
  "notes", "meetingAt", "attendeesSummary", "fundingAwardId",
  "submittedOn", "reviewCycle", "decidedOn",
] as const;

/**
 * What the award's terms own on a milestone or submittal made from them. The
 * database refuses these too (`guard_handoff_record`), with a message no
 * planner should have to read, so the route answers first. Owner, notes,
 * status and the outcome dates stay editable there.
 */
const AWARD_OWNED_FIELDS = ["title", "summary", "targetDate", "dueDate", "agencyLabel", "referenceNumber", "fundingAwardId"] as const;

function namesAny(data: object, fields: readonly string[]): boolean {
  return fields.some((field) => (data as Record<string, unknown>)[field] !== undefined);
}

const updateRecordSchema = z.discriminatedUnion("recordType", [
  z.object({
    recordType: z.literal("milestone"),
    title: z.string().trim().min(1).max(160).optional(),
    summary: z.string().trim().max(2000).optional(),
    targetDate: recordDaySchema.nullable().optional(),
    ownerLabel: z.string().trim().max(120).optional(),
    actualDate: recordDaySchema.nullable().optional(),
    status: z.enum(["not_started", "scheduled", "in_progress", "blocked", "complete"]).optional(),
    note: z.string().trim().max(2000).optional(),
    assigneeUserId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    recordType: z.literal("submittal"),
    seen: z.string().datetime({ offset: true }).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    dueDate: recordDaySchema.nullable().optional(),
    agencyLabel: z.string().trim().max(160).optional(),
    referenceNumber: z.string().trim().max(160).optional(),
    fundingAwardId: z.string().uuid().nullable().optional(),
    submittedAt:z.string().datetime({offset:true}).nullable().optional(),
    // The day it was sent, as the planner names it. Stored as noon that day on
    // the workspace's calendar, so it reads as the same day there.
    submittedOn: recordDaySchema.optional(),
    reviewCycle: z.number().int().min(1).max(99).optional(),
    status: z.enum(["draft", "internal_review", "submitted", "accepted", "revise_and_resubmit"]).optional(),
    note: z.string().trim().max(4000).optional(),
    assigneeUserId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    recordType: z.literal("deliverable"),
    title: z.string().trim().min(1).max(160).optional(),
    summary: z.string().trim().max(2000).optional(),
    dueDate: recordDaySchema.nullable().optional(),
    ownerLabel: z.string().trim().max(120).optional(),
    status: z.enum(["not_started", "in_progress", "blocked", "complete"]).optional(),
    // NUMERIC(14,2) not-to-exceed budget; only written when provided.
    budgetAmount: z.number().min(0).max(999_999_999_999.99).nullable().optional(),
    percentComplete: z.number().min(0).max(100).nullable().optional(),
    assigneeUserId: z.string().uuid().nullable().optional(),
  }),
  // Risks and issues were creatable from day one and movable by nobody: the
  // create route accepted both vocabularies, this route knew neither, so a
  // register filled up with `open` rows that no planner could retire. Status
  // came first; wording, severity, mitigation and the issue's owner followed.
  z.object({
    recordType: z.literal("risk"),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    severity: z.enum(["low", "medium", "high", "critical"]).optional(),
    mitigation: z.string().trim().max(2000).optional(),
    status: z.enum(["open", "watch", "mitigated", "closed"]).optional(),
  }),
  z.object({
    recordType: z.literal("issue"),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    severity: z.enum(["low", "medium", "high", "critical"]).optional(),
    ownerLabel: z.string().trim().max(120).optional(),
    status: z.enum(["open", "in_progress", "blocked", "resolved"]).optional(),
    assigneeUserId: z.string().uuid().nullable().optional(),
  }),
  // The outcome of a proposed decision, once. There is no way back to
  // "proposed" and no second outcome: a changed decision is a new decision, so
  // the log keeps what was decided and when.
  z.object({
    recordType: z.literal("decision"),
    status: z.enum(["approved", "rejected"]),
    decidedOn: recordDaySchema,
    rationale: z.string().trim().min(1).max(2000).optional(),
    impactSummary: z.string().trim().max(2000).optional(),
  }),
  z.object({
    recordType: z.literal("meeting"),
    title: z.string().trim().min(1).max(160).optional(),
    notes: z.string().trim().max(4000).optional(),
    meetingAt: recordDaySchema.or(z.string().datetime({ offset: true })).nullable().optional(),
    attendeesSummary: z.string().trim().max(500).optional(),
  }),
]).superRefine((value, ctx) => {
  // A PATCH that names no field is not a partial update, it is a request that
  // would answer 200 having changed nothing but `updated_at`. Say so instead.
  const writes =
    ("status" in value && value.status !== undefined) ||
    ("submittedAt" in value && value.submittedAt !== undefined) ||
    ("actualDate" in value && value.actualDate !== undefined) ||
    ("assigneeUserId" in value && value.assigneeUserId !== undefined) ||
    ("note" in value && value.note !== undefined) ||
    ("budgetAmount" in value && value.budgetAmount !== undefined) ||
    ("percentComplete" in value && value.percentComplete !== undefined) ||
    namesAny(value, EDIT_FIELDS);

  // Two answers to "when was it sent" in one request is a request to guess.
  if ("submittedOn" in value && value.submittedOn !== undefined && value.submittedAt !== undefined) {
    ctx.addIssue({ code: "custom", message: "Send the day it was sent or the exact time, not both." });
  }

  if (!writes) {
    ctx.addIssue({
      code: "custom",
      message: "Nothing to update: send a status, an assignee, or a field this record type accepts.",
    });
  }
});

type RouteContext = {
  params: Promise<{ projectId: string; recordId: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("projects.records.update", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);

    if (!parsedParams.success) {
      audit.warn("params_validation_failed", { issues: parsedParams.error.issues });
      return NextResponse.json({ error: "Invalid record id" }, { status: 400 });
    }

    // The registered action only creates a submittal. No action changes a record.
    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused", { ...parsedParams.data });
      return NextResponse.json(
        { error: "Editing a project record is not a registered Planner Agent action. Edit it on the project." },
        { status: 403 }
      );
    }

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);

    if (!payloadBody.ok) return payloadBody.response;

    const payload = payloadBody.data;
    const parsed = updateRecordSchema.safeParse(payload);

    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid input" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", { durationMs: Date.now() - startedAt });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (signedInAsAnother(request.headers, user.id)) return NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 409 });

    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("id, workspace_id, name")
      .eq("id", parsedParams.data.projectId)
      .single();

    if (projectError || !project) {
      audit.warn("project_not_found", {
        projectId: parsedParams.data.projectId,
        message: projectError?.message ?? null,
      });
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    // Seeing the project is not permission to advance its records: the write
    // policy behind every table below asks only for membership.
    const writeAccess = await requireWorkspaceWriteAccess(supabase, user.id, project.workspace_id);
    if (!writeAccess.ok) return writeAccess.response;

    let recordFundingAwardId: string | null = null;
    if (parsed.data.recordType === "milestone" || parsed.data.recordType === "submittal") {
      const table = parsed.data.recordType === "milestone" ? "project_milestones" : "project_submittals";
      const origin = await supabase.from(table).select("id, project_id, funding_award_id, handoff_origin_revision_id").eq("id",parsedParams.data.recordId).eq("project_id",project.id).maybeSingle();
      if (origin.error) return NextResponse.json({error:"Record origin unavailable"},{status:503});
      if (!origin.data) return NextResponse.json({error:"Record not found"},{status:404});
      if (origin.data.handoff_origin_revision_id && namesAny(parsed.data, AWARD_OWNED_FIELDS)) {
        return NextResponse.json({ error: "This record comes from the award terms, so its title, dates and award cannot be edited here." }, { status: 409 });
      }
      recordFundingAwardId = origin.data.funding_award_id ?? null;
    }

    if (parsed.data.recordType === "submittal" && parsed.data.fundingAwardId) {
      const refusal = await submittalAwardRefusal(supabase, project, parsed.data.fundingAwardId);
      if (refusal) {
        audit.warn("submittal_award_refused", { projectId: project.id, recordId: parsedParams.data.recordId, fundingAwardId: parsed.data.fundingAwardId, status: refusal.status });
        return NextResponse.json({ error: refusal.error }, { status: refusal.status });
      }
    }

    // KI-2026-11-16-140: completing an award's obligation milestone records the
    // date it was obligated, so the Funding scan can stop counting its due date.
    let checkedObligationDay: string | null = null;
    if (parsed.data.recordType === "milestone" && (parsed.data.status === "complete" || parsed.data.actualDate)) {
      const kind = await supabase
        .from("project_milestones")
        .select("milestone_type, actual_date")
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .maybeSingle();
      if (kind.error) return NextResponse.json({ error: "Record origin unavailable" }, { status: 503 });
      if (kind.data?.milestone_type === "obligation") {
        const day = parsed.data.actualDate === undefined ? kind.data.actual_date : parsed.data.actualDate;
        if (!day) {
          return NextResponse.json({ error: "Completing an obligation milestone needs the date the award was obligated." }, { status: 400 });
        }
        const refusal = await checkObligationDate(supabase, project.workspace_id, day);
        if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
        checkedObligationDay = day;
      }
    }

    const futureOutcome = await futureOutcomeRefusal(supabase, project.workspace_id, parsed.data);
    if (futureOutcome) return NextResponse.json({ error: futureOutcome }, { status: 400 });

    // Reassignment carries the same membership rule as first assignment, and
    // for the same reason it is enforced here rather than by a CHECK: the
    // question spans projects, workspace_members and the record itself.
    // Clearing an assignee (explicit null) needs no lookup — nobody is being
    // named. See the POST route's header for why the roster is read with the
    // service role.
    const nextAssigneeUserId =
      "assigneeUserId" in parsed.data ? parsed.data.assigneeUserId ?? null : null;
    if (nextAssigneeUserId) {
      const roster = await loadWorkspaceRoster(
        createServiceRoleClient() as unknown as RosterServiceClient,
        user.id,
        project.workspace_id,
        { resolveEmails: false }
      );

      if (!roster.ok) {
        audit.error("assignee_roster_read_failed", {
          projectId: project.id,
          workspaceId: project.workspace_id,
          reason: roster.reason,
          message: roster.message,
        });
        return NextResponse.json(
          { error: "Could not verify that the assignee is a member of this workspace" },
          { status: 500 }
        );
      }

      if (!isOnRoster(roster.members, nextAssigneeUserId)) {
        audit.warn("assignee_not_a_member", {
          projectId: project.id,
          workspaceId: project.workspace_id,
          assigneeUserId: nextAssigneeUserId,
        });
        return NextResponse.json(
          { error: "The assignee is not a member of this project's workspace" },
          { status: 400 }
        );
      }
    }

    const updatedAt = new Date().toISOString();
    /** Which fields this request named, for the audit line. Never their values. */
    const namedFields = Object.entries(parsed.data)
      .filter(([key, value]) => key !== "recordType" && value !== undefined)
      .map(([key]) => key);
    /**
     * Only the fields the request actually named. `assigneeUserId: null` is a
     * real instruction ("unassign"), which is why the test is against
     * `undefined` and never against falsiness.
     */
    const assigneeUpdate =
      "assigneeUserId" in parsed.data && parsed.data.assigneeUserId !== undefined
        ? { assignee_user_id: parsed.data.assigneeUserId }
        : {};

    if (parsed.data.recordType === "milestone") {
      const { data, error } = await supabase
        .from("project_milestones")
        .update({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.summary !== undefined ? { summary: parsed.data.summary || null } : {}),
          ...(parsed.data.targetDate !== undefined ? { target_date: parsed.data.targetDate } : {}),
          ...(parsed.data.ownerLabel !== undefined ? { owner_label: parsed.data.ownerLabel || null } : {}),
          ...(parsed.data.actualDate !== undefined ? {actual_date:parsed.data.actualDate}:{}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          ...(parsed.data.note !== undefined ? { notes: parsed.data.note.trim() || null } : {}),
          ...assigneeUpdate,
          updated_at: updatedAt,
        })
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .select("id, title, summary, milestone_type, phase_code, status, owner_label, assignee_user_id, target_date, actual_date, notes, created_at, updated_at")
        .maybeSingle();

      if (error && isWriteFailure(error)) {
        audit.error("project_record_update_failed", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "milestone",
          message: error.message,
        });
        return saveFailedResponse(error, "Failed to update milestone");
      }

      // The read above verified the PROJECT, never this record: the recordId
      // arrives from the URL and is written straight at. So zero rows is the
      // ordinary answer to "does this record exist here", not a policy defect.
      if (writeMatchedNoRows({ data, error }) || !data) {
        audit.warn("project_record_update_matched_no_rows", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "milestone",
        });
        return noRowsMatchedResponse({ subject: "milestone", targetWasVerified: false });
      }

      // Review 95: a completed obligation milestone writes its date to the
      // award's `obligated_on` when that is empty, so the Funding tab, the award
      // row, the worksheet and the pre-obligation warning read one date. A date
      // already on the award is never overwritten.
      let awardObligatedOn: { saved: boolean; date: string } | null = null;
      if (data.milestone_type === "obligation" && data.status === "complete" && checkedObligationDay && data.actual_date === checkedObligationDay && recordFundingAwardId) {
        const awardWrite = await supabase
          .from("funding_awards")
          .update({ obligated_on: data.actual_date })
          .eq("id", recordFundingAwardId)
          .eq("project_id", project.id)
          .is("obligated_on", null)
          .select("id");
        if (awardWrite.error) {
          audit.warn("obligation_date_award_write_failed", { projectId: project.id, recordId: data.id, message: awardWrite.error.message });
        }
        awardObligatedOn = { saved: !awardWrite.error && (awardWrite.data ?? []).length > 0, date: data.actual_date };
      }

      audit.info("project_record_updated", {
        projectId: project.id,
        recordId: data.id,
        recordType: "milestone",
        status: parsed.data.status ?? null,
        fields: namedFields,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json({ recordType: "milestone", record: data, ...(awardObligatedOn ? { awardObligatedOn } : {}) });
    }

    if (parsed.data.recordType === "deliverable") {
      const { data, error } = await supabase
        .from("project_deliverables")
        .update({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.summary !== undefined ? { summary: parsed.data.summary || null } : {}),
          ...(parsed.data.dueDate !== undefined ? { due_date: parsed.data.dueDate } : {}),
          ...(parsed.data.ownerLabel !== undefined ? { owner_label: parsed.data.ownerLabel || null } : {}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          ...(parsed.data.budgetAmount !== undefined ? { budget_amount: parsed.data.budgetAmount } : {}),
          ...(parsed.data.percentComplete !== undefined ? { percent_complete: parsed.data.percentComplete } : {}),
          ...assigneeUpdate,
          updated_at: updatedAt,
        })
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .select("id, title, summary, owner_label, assignee_user_id, due_date, status, budget_amount, percent_complete, created_at, updated_at")
        .maybeSingle();

      if (error && isWriteFailure(error)) {
        audit.error("project_record_update_failed", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "deliverable",
          message: error.message,
        });
        return saveFailedResponse(error, "Failed to update deliverable");
      }

      if (writeMatchedNoRows({ data, error }) || !data) {
        audit.warn("project_record_update_matched_no_rows", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "deliverable",
        });
        return noRowsMatchedResponse({ subject: "deliverable", targetWasVerified: false });
      }

      audit.info("project_record_updated", {
        projectId: project.id,
        recordId: data.id,
        recordType: "deliverable",
        status: parsed.data.status ?? null,
        fields: namedFields,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json({ recordType: "deliverable", record: data });
    }

    if (parsed.data.recordType === "risk") {
      const { data, error } = await supabase
        .from("project_risks")
        .update({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description || null } : {}),
          ...(parsed.data.severity !== undefined ? { severity: parsed.data.severity } : {}),
          ...(parsed.data.mitigation !== undefined ? { mitigation: parsed.data.mitigation || null } : {}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          updated_at: updatedAt,
        })
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        // The same columns the risk lane renders. Keeping the projections
        // aligned is why the panel can re-render from this response.
        .select("id, title, description, severity, status, mitigation, created_at, updated_at")
        .maybeSingle();

      if (error && isWriteFailure(error)) {
        audit.error("project_record_update_failed", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "risk",
          message: error.message,
        });
        return saveFailedResponse(error, "Failed to update risk");
      }

      if (writeMatchedNoRows({ data, error }) || !data) {
        audit.warn("project_record_update_matched_no_rows", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "risk",
        });
        return noRowsMatchedResponse({ subject: "risk", targetWasVerified: false });
      }

      audit.info("project_record_updated", {
        projectId: project.id,
        recordId: data.id,
        recordType: "risk",
        status: parsed.data.status ?? null,
        fields: namedFields,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json({ recordType: "risk", record: data });
    }

    if (parsed.data.recordType === "issue") {
      const { data, error } = await supabase
        .from("project_issues")
        .update({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description || null } : {}),
          ...(parsed.data.severity !== undefined ? { severity: parsed.data.severity } : {}),
          ...(parsed.data.ownerLabel !== undefined ? { owner_label: parsed.data.ownerLabel || null } : {}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          ...assigneeUpdate,
          updated_at: updatedAt,
        })
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .select("id, title, description, severity, status, owner_label, assignee_user_id, created_at, updated_at")
        .maybeSingle();

      if (error && isWriteFailure(error)) {
        audit.error("project_record_update_failed", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "issue",
          message: error.message,
        });
        return saveFailedResponse(error, "Failed to update issue");
      }

      if (writeMatchedNoRows({ data, error }) || !data) {
        audit.warn("project_record_update_matched_no_rows", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "issue",
        });
        return noRowsMatchedResponse({ subject: "issue", targetWasVerified: false });
      }

      audit.info("project_record_updated", {
        projectId: project.id,
        recordId: data.id,
        recordType: "issue",
        status: parsed.data.status ?? null,
        fields: namedFields,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json({ recordType: "issue", record: data });
    }

    if (parsed.data.recordType === "decision") {
      const current = await supabase
        .from("project_decisions")
        .select("id, status, impact_summary, decided_at, updated_at")
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .maybeSingle();
      if (current.error) return NextResponse.json({ error: "The decision could not be read. Try again." }, { status: 503 });
      if (!current.data) return NextResponse.json({ error: "Decision not found" }, { status: 404 });
      const alreadyDecided = () =>
        NextResponse.json({ error: "This decision already has an outcome. Add a new decision to change it." }, { status: 409 });
      if (current.data.status !== "proposed") return alreadyDecided();

      const calendar = await loadWorkspaceCalendar(supabase, project.workspace_id);
      const decidedAt = instantFromWallClock(`${parsed.data.decidedOn}T12:00`, calendar.timeZone);
      if (!decidedAt || isAfterToday(parsed.data.decidedOn, calendar)) {
        return NextResponse.json({ error: "Enter the date it was decided, today or earlier." }, { status: 400 });
      }

      const existing = readDecision(current.data);
      const impact = parsed.data.impactSummary === undefined ? existing.impact_summary : parsed.data.impactSummary || null;
      const { data, error } = await supabase
        .from("project_decisions")
        .update({
          status: parsed.data.status,
          decided_at: decidedAt,
          ...(parsed.data.rationale !== undefined ? { rationale: parsed.data.rationale } : {}),
          impact_summary: decisionImpact(existing.id, impact, parsed.data.decidedOn, decidedAt),
          updated_at: updatedAt,
        })
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        // Only the first outcome lands when two people save at once.
        .eq("status", "proposed")
        .eq("updated_at", current.data.updated_at)
        .select("id, title, rationale, status, impact_summary, decided_at, created_at")
        .maybeSingle();

      if (error && isWriteFailure(error)) {
        audit.error("project_record_update_failed", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "decision",
          message: error.message,
        });
        return NextResponse.json({ error: "The outcome was not saved. Try again." }, { status: 500 });
      }

      if (writeMatchedNoRows({ data, error }) || !data) {
        audit.warn("project_record_update_matched_no_rows", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "decision",
        });
        return NextResponse.json({ error: "This decision changed. Reload it before saving the outcome." }, { status: 409 });
      }

      audit.info("project_record_updated", {
        projectId: project.id,
        recordId: data.id,
        recordType: "decision",
        status: parsed.data.status,
        fields: namedFields,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json({ recordType: "decision", record: readDecision(data) });
    }

    if (parsed.data.recordType === "meeting") {
      // A day and its notes share a row. Keep the other field, and refuse a
      // concurrent change instead of writing back a stale copy.
      const { data: stored, error: readError } = await supabase.from("project_meetings")
        .select("id, notes, meeting_at, updated_at")
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .maybeSingle();
      if (readError) return NextResponse.json({ error: "The meeting could not be read. Try again." }, { status: 500 });
      if (!stored) return noRowsMatchedResponse({ subject: "meeting", targetWasVerified: false });
      const existing = readMeeting(stored);
      const { meetingAt, notes } = parsed.data;
      const when = meetingAt === undefined ? existing.meeting_at : meetingAt;
      let instant = meetingAt === undefined ? stored.meeting_at : meetingAt;
      if (meetingAt && isDateOnly(meetingAt)) {
        const calendar = await loadWorkspaceCalendar(supabase, project.workspace_id);
        instant = instantFromWallClock(meetingAt + "T00:00", calendar.timeZone);
        if (!instant) return NextResponse.json({ error: "Enter a valid meeting date." }, { status: 400 });
      }
      const savedNotes = meetingNotes(stored.id, notes === undefined ? existing.notes : notes || null, when, instant);
      const { data, error } = await supabase
        .from("project_meetings")
        .update({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(savedNotes !== stored.notes ? { notes: savedNotes } : {}),
          ...(meetingAt !== undefined ? { meeting_at: instant } : {}),
          ...(parsed.data.attendeesSummary !== undefined ? { attendees_summary: parsed.data.attendeesSummary || null } : {}),
          updated_at: updatedAt,
        })
        .eq("id", parsedParams.data.recordId)
        .eq("project_id", project.id)
        .eq("updated_at", stored.updated_at)
        .select("id, title, notes, meeting_at, attendees_summary, created_at")
        .maybeSingle();

      if (error && isWriteFailure(error)) {
        audit.error("project_record_update_failed", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "meeting",
          message: error.message,
        });
        return NextResponse.json({ error: "The meeting was not saved. Try again." }, { status: 500 });
      }

      if (writeMatchedNoRows({ data, error }) || !data) {
        audit.warn("project_record_update_matched_no_rows", {
          projectId: project.id,
          recordId: parsedParams.data.recordId,
          recordType: "meeting",
        });
        return noRowsMatchedResponse({ subject: "meeting", targetWasVerified: true });
      }

      audit.info("project_record_updated", {
        projectId: project.id,
        recordId: data.id,
        recordType: "meeting",
        status: null,
        fields: namedFields,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json({ recordType: "meeting", record: readMeeting(data) });
    }

    // A day becomes an instant on the workspace's calendar. A calendar that
    // cannot be read answers UTC, as it does everywhere else.
    let sentAt: string | null | undefined = parsed.data.submittedAt;
    if (parsed.data.submittedOn !== undefined) {
      const calendar = await loadWorkspaceCalendar(supabase, project.workspace_id);
      sentAt = instantFromWallClock(`${parsed.data.submittedOn}T12:00`, calendar.timeZone);
      if (!sentAt) return NextResponse.json({ error: "Enter the date it was sent." }, { status: 400 });
    }

    // History and plain outcome edits share the parent version. Compare it
    // in the write itself, including when the sent day is cleared.
    const { seen } = parsed.data;
    const conflict = () => NextResponse.json({ error: "Reload this submittal before saving the change." }, { status: 409 });
    if (!seen && namesAny(parsed.data, ["status", "submittedOn", "submittedAt", "reviewCycle", "note"])) return conflict();

    const { data, error } = await supabase
      .from("project_submittals")
      .update({
        ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
        ...(parsed.data.dueDate !== undefined ? { due_date: parsed.data.dueDate } : {}),
        ...(parsed.data.agencyLabel !== undefined ? { agency_label: parsed.data.agencyLabel || null } : {}),
        ...(parsed.data.referenceNumber !== undefined ? { reference_number: parsed.data.referenceNumber || null } : {}),
        ...(parsed.data.fundingAwardId !== undefined ? { funding_award_id: parsed.data.fundingAwardId } : {}),
        ...(sentAt !== undefined ? { submitted_at: sentAt } : {}),
        ...(parsed.data.reviewCycle !== undefined ? { review_cycle: parsed.data.reviewCycle } : {}),
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.note !== undefined ? { notes: parsed.data.note.trim() || null } : {}),
        ...assigneeUpdate,
        updated_at: updatedAt,
      })
      .eq("id", parsedParams.data.recordId)
      .eq("project_id", project.id)
      .match(seen ? { updated_at: seen } : {})
      .select("id, title, submittal_type, status, agency_label, assignee_user_id, reference_number, funding_award_id, due_date, submitted_at, review_cycle, notes, created_at, updated_at")
      .maybeSingle();

    if (error && isWriteFailure(error)) {
      audit.error("project_record_update_failed", {
        projectId: project.id,
        recordId: parsedParams.data.recordId,
        recordType: "submittal",
        message: error.message,
      });
      return saveFailedResponse(error, "Failed to update submittal");
    }

    if (writeMatchedNoRows({ data, error }) || !data) {
      audit.warn("project_record_update_matched_no_rows", {
        projectId: project.id,
        recordId: parsedParams.data.recordId,
        recordType: "submittal",
      });
      if (seen) return conflict();
      return noRowsMatchedResponse({ subject: "submittal", targetWasVerified: false });
    }

    audit.info("project_record_updated", {
      projectId: project.id,
      recordId: data.id,
      recordType: "submittal",
      status: parsed.data.status ?? null,
      fields: namedFields,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ recordType: "submittal", record: data });
  } catch (error) {
    audit.error("projects_records_update_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });

    return NextResponse.json({ error: "Unexpected error while updating project record" }, { status: 500 });
  }
}
