import { refuseOutOfScopeAgentRequest } from "@/lib/assistant/agent-request-scope";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { assistantActionAuditIdentity, withAssistantActionAudit } from "@/lib/observability/action-audit";
import {
  type AssistantApprovalVerification,
  readAssistantExecutionSource,
  verifyAssistantActionApproval,
} from "@/lib/assistant/action-approval-server";
import { loadFundingOpportunityAccess } from "@/lib/programs/api";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { type EditFields, editRefusal, replacesSchema, saveOverSeenValues } from "@/lib/api/replaced-fields";
import { isWriteFailure, linkedRecordRefusal, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";
import {
  FUNDING_OPPORTUNITY_DECISION_OPTIONS,
  FUNDING_OPPORTUNITY_STATUS_OPTIONS,
} from "@/lib/programs/catalog";
import { CLOSES_BEFORE_OPENS_MESSAGE, closingChangeBreaksOrder, enteredOpening, formatDeadline, fundingOpening } from "@/lib/grants/deadline-edit";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  checkOpportunityProjectLinkChange,
  describeOpportunityProjectLinkRefusal,
} from "@/lib/grants/opportunity-project-link";
import { PURSUIT_SCHEMA_PENDING_MESSAGE, looksLikePendingPursuitSchema } from "@/lib/grants/pursuit";

const FUNDING_OPPORTUNITY_STATUSES = FUNDING_OPPORTUNITY_STATUS_OPTIONS.map((option) => option.value) as [
  string,
  ...string[],
];
const FUNDING_OPPORTUNITY_DECISIONS = FUNDING_OPPORTUNITY_DECISION_OPTIONS.map((option) => option.value) as [
  string,
  ...string[],
];

const FUNDING_OPPORTUNITY_PROJECTION =
  "id, workspace_id, program_id, project_id, title, opportunity_status, decision_state, agency_name, owner_label, cadence_label, expected_award_amount, opens_at, closes_at, decision_due_at, fit_notes, readiness_notes, decision_rationale, decided_at, summary, created_at, updated_at";

const paramsSchema = z.object({
  opportunityId: z.string().uuid(),
});

const patchFundingOpportunitySchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    status: z.enum(FUNDING_OPPORTUNITY_STATUSES).optional(),
    decisionState: z.enum(FUNDING_OPPORTUNITY_DECISIONS).optional(),
    agencyName: z.union([z.string().trim().max(160), z.null()]).optional(),
    ownerLabel: z.union([z.string().trim().max(160), z.null()]).optional(),
    cadenceLabel: z.union([z.string().trim().max(160), z.null()]).optional(),
    expectedAwardAmount: z.union([z.number().min(0), z.null()]).optional(),
    opensAt: z.union([z.string().datetime(), z.null()]).optional(),
    closesAt: z.union([z.string().datetime(), z.null()]).optional(),
    decisionDueAt: z.union([z.string().datetime(), z.null()]).optional(),
    fitNotes: z.union([z.string().trim().max(4000), z.null()]).optional(),
    readinessNotes: z.union([z.string().trim().max(4000), z.null()]).optional(),
    decisionRationale: z.union([z.string().trim().max(4000), z.null()]).optional(),
    decidedAt: z.union([z.string().datetime(), z.null()]).optional(),
    summary: z.union([z.string().trim().max(4000), z.null()]).optional(),
    // What a solicitation sets. Same limits as the create route.
    solicitationNumber: z.union([z.string().trim().max(160), z.null()]).optional(),
    submissionFormatNote: z.union([z.string().trim().max(4000), z.null()]).optional(),
    questionsDueAt: z.union([z.string().datetime(), z.null()]).optional(),
    // Null unlinks. See opportunity-project-link.ts for when a change is refused.
    projectId: z.union([z.string().uuid(), z.null()]).optional(),
    /** The dates the form opened with. A sent date that holds something else now refuses the save. */
    replaces: replacesSchema,
  })
  .refine(({ replaces: _replaces, ...fields }) => Object.values(fields).some((item) => item !== undefined), {
    message: "At least one field must be updated",
  });

type RouteContext = {
  params: Promise<{ opportunityId: string }>;
};

/**
 * The update matched no rows. A decision update runs inside
 * `withAssistantActionAudit`, which learns the outcome only from a throw, so a
 * zero-row write still has to leave the body by throwing — it did fail, just
 * not the way a database error fails. This type carries that distinction back
 * out to the catch, which answers it as a refused write rather than a broken one.
 */
class FundingOpportunityUpdateMatchedNoRows extends Error {
  constructor() {
    super("funding_opportunity_update_matched_no_rows");
    this.name = "FundingOpportunityUpdateMatchedNoRows";
  }
}

/** A date somebody else changed after the form opened. Thrown for the same reason, with what to tell the planner. */
class FundingOpportunityDatesChanged extends Error {}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-opportunities.patch", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);
    if (!parsedParams.success) {
      audit.warn("params_validation_failed", { issues: parsedParams.error.issues });
      return NextResponse.json({ error: "Invalid funding opportunity id" }, { status: 400 });
    }

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);

    if (!payloadBody.ok) return payloadBody.response;

    const payload = payloadBody.data;
    const executionSource = readAssistantExecutionSource(request);
    const scopeRefusal = refuseOutOfScopeAgentRequest({
      executionSource,
      body: payload,
      allowedKeys: ["decisionState"],
      actionKind: "update_funding_opportunity_decision",
    });
    if (scopeRefusal) {
      return NextResponse.json({ error: scopeRefusal.error, details: scopeRefusal.details }, { status: 400 });
    }

    const parsed = patchFundingOpportunitySchema.safeParse(payload);
    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid funding opportunity payload" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await loadFundingOpportunityAccess(
      supabase,
      parsedParams.data.opportunityId,
      user.id,
      "programs.write"
    );

    if (access.error) {
      audit.error("funding_opportunity_access_failed", {
        opportunityId: parsedParams.data.opportunityId,
        userId: user.id,
        message: access.error.message,
        code: access.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load funding opportunity" }, { status: 500 });
    }

    if (!access.opportunity) {
      return NextResponse.json({ error: "Funding opportunity not found" }, { status: 404 });
    }

    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const { replaces } = parsed.data;
    const windowChange = parsed.data.opensAt !== undefined || parsed.data.closesAt !== undefined;
    const checksQuestions = replaces !== undefined && parsed.data.questionsDueAt !== undefined;
    let dateFields: EditFields = {};
    if (windowChange || parsed.data.decisionDueAt !== undefined || checksQuestions) {
      const { timeZone } = await loadWorkspaceCalendar(supabase, access.opportunity.workspace_id);
      const opportunity = access.opportunity;
      const windowFields = {
        opensAt: {
          column: "opens_at",
          label: "application opening date",
          kind: "instant",
          show: (saved) => formatDeadline(fundingOpening({ ...opportunity, opens_at: saved as string | null }), "opens", timeZone),
        },
        closesAt: {
          column: "closes_at",
          label: "application closing deadline",
          kind: "instant",
          show: (saved) => formatDeadline(saved as string | null, "closes", timeZone),
        },
      } satisfies EditFields;
      dateFields = {
        ...windowFields,
        decisionDueAt: {
          column: "decision_due_at",
          label: "grant decision deadline",
          kind: "instant",
          show: (saved) => formatDeadline(saved as string | null, "decision", timeZone),
        },
        questionsDueAt: {
          column: "questions_due_at",
          label: "questions deadline",
          kind: "instant",
          show: (saved) => formatDeadline(saved as string | null, "questions", timeZone),
        },
      };
      const recordedDates = { opensAt: fundingOpening(opportunity), closesAt: opportunity.closes_at };
      if (closingChangeBreaksOrder(recordedDates, parsed.data, timeZone)) {
        // The date left alone may be the one that moved, so it is checked here too.
        const { opensAt, closesAt } = parsed.data;
        const moved = replaces && editRefusal({
          fields: windowFields,
          edit: { opensAt: opensAt ?? replaces.opensAt, closesAt: closesAt ?? replaces.closesAt },
          replaces,
          stored: opportunity,
        });
        return NextResponse.json({ error: moved ? `${CLOSES_BEFORE_OPENS_MESSAGE} ${moved}` : CLOSES_BEFORE_OPENS_MESSAGE }, { status: moved ? 409 : 400 });
      }
    }

    // The questions deadline is read on its own, and only to check a save of it,
    // so a database without the column still takes every other edit.
    let storedQuestions: { questions_due_at?: string | null } = {};
    if (checksQuestions) {
      const { data, error } = await supabase
        .from("funding_opportunities")
        .select("questions_due_at")
        .eq("id", access.opportunity.id)
        .maybeSingle();
      if (error) {
        if (looksLikePendingPursuitSchema(error.message)) {
          return NextResponse.json({ error: PURSUIT_SCHEMA_PENDING_MESSAGE }, { status: 503 });
        }
        audit.error("funding_opportunity_questions_lookup_failed", { opportunityId: access.opportunity.id, message: error.message });
        return NextResponse.json({ error: "Failed to load funding opportunity" }, { status: 500 });
      }
      if (!data) return NextResponse.json({ error: "Funding opportunity not found" }, { status: 404 });
      storedQuestions = data;
    }

    const currentProjectId = access.opportunity.project_id ?? null;
    const projectLinkChange =
      parsed.data.projectId !== undefined && parsed.data.projectId !== currentProjectId
        ? { from: currentProjectId, to: parsed.data.projectId }
        : null;

    if (projectLinkChange?.to) {
      // Read through the caller's client: a project in a workspace they cannot
      // see comes back absent, and one they can see in another workspace comes
      // back with the wrong workspace_id. Both get the same 404, so the answer
      // never confirms that another workspace's project exists.
      const { data: project, error: projectError } = await supabase
        .from("projects")
        .select("id, workspace_id")
        .eq("id", projectLinkChange.to)
        .maybeSingle();

      if (projectError) {
        audit.error("funding_opportunity_project_lookup_failed", {
          opportunityId: access.opportunity.id,
          projectId: projectLinkChange.to,
          message: projectError.message,
          code: projectError.code ?? null,
        });
        return NextResponse.json({ error: "Failed to verify linked project" }, { status: 500 });
      }

      if (!project || project.workspace_id !== access.opportunity.workspace_id) {
        return NextResponse.json({ error: "Project not found in this workspace" }, { status: 404 });
      }
    }

    if (projectLinkChange) {
      const linkCheck = await checkOpportunityProjectLinkChange(supabase, access.opportunity, projectLinkChange.to);
      if (linkCheck.kind === "failed") {
        audit.error("funding_opportunity_project_link_check_failed", {
          opportunityId: access.opportunity.id,
          table: linkCheck.table,
          message: linkCheck.message,
        });
        return NextResponse.json({ error: "Failed to check what depends on this opportunity's project" }, { status: 500 });
      }
      if (linkCheck.kind === "refused") {
        audit.warn("funding_opportunity_project_link_refused", {
          opportunityId: access.opportunity.id,
          fromProjectId: projectLinkChange.from,
          toProjectId: projectLinkChange.to,
          blockers: linkCheck.blockers,
        });
        return NextResponse.json(
          {
            error: "The project link was not changed",
            details: describeOpportunityProjectLinkRefusal(linkCheck.blockers),
            blockers: linkCheck.blockers,
          },
          { status: 409 }
        );
      }
    }

    const updates: Record<string, string | number | null> = {};
    if (projectLinkChange) updates.project_id = projectLinkChange.to;

    if (parsed.data.title !== undefined) updates.title = parsed.data.title.trim();
    if (parsed.data.status !== undefined) updates.opportunity_status = parsed.data.status;
    if (parsed.data.decisionState !== undefined) updates.decision_state = parsed.data.decisionState;
    if (parsed.data.agencyName !== undefined) updates.agency_name = parsed.data.agencyName?.trim() || null;
    if (parsed.data.ownerLabel !== undefined) updates.owner_label = parsed.data.ownerLabel?.trim() || null;
    if (parsed.data.cadenceLabel !== undefined) updates.cadence_label = parsed.data.cadenceLabel?.trim() || null;
    if (parsed.data.expectedAwardAmount !== undefined) updates.expected_award_amount = parsed.data.expectedAwardAmount;
    if (parsed.data.opensAt !== undefined) updates.opens_at = enteredOpening(access.opportunity, parsed.data.opensAt);
    if (parsed.data.closesAt !== undefined) updates.closes_at = parsed.data.closesAt;
    if (parsed.data.decisionDueAt !== undefined) updates.decision_due_at = parsed.data.decisionDueAt;
    if (parsed.data.fitNotes !== undefined) updates.fit_notes = parsed.data.fitNotes?.trim() || null;
    if (parsed.data.readinessNotes !== undefined) updates.readiness_notes = parsed.data.readinessNotes?.trim() || null;
    if (parsed.data.decisionRationale !== undefined)
      updates.decision_rationale = parsed.data.decisionRationale?.trim() || null;

    if (parsed.data.decidedAt !== undefined) {
      updates.decided_at = parsed.data.decidedAt;
    } else if (parsed.data.decisionState !== undefined) {
      updates.decided_at = new Date().toISOString();
    }

    if (parsed.data.summary !== undefined) updates.summary = parsed.data.summary?.trim() || null;

    const { solicitationNumber, submissionFormatNote, questionsDueAt } = parsed.data;
    // Kept out of the shared column list, so a database without these columns
    // still takes every other edit. The saved values go back with the row.
    const solicitation: Record<string, string | null> = {};
    if (solicitationNumber !== undefined) solicitation.solicitation_number = solicitationNumber?.trim() || null;
    if (submissionFormatNote !== undefined) solicitation.submission_format_note = submissionFormatNote?.trim() || null;
    if (questionsDueAt !== undefined) solicitation.questions_due_at = questionsDueAt;
    Object.assign(updates, solicitation);

    const shouldAuditAsDecision = parsed.data.decisionState !== undefined;
    const serviceSupabase = shouldAuditAsDecision ? createServiceRoleClient() : null;
    let approval: AssistantApprovalVerification | null = null;
    if (shouldAuditAsDecision && serviceSupabase) {
      try {
        approval = await verifyAssistantActionApproval({
          request,
          serviceSupabase,
          userId: user.id,
          workspaceId: access.opportunity.workspace_id,
          action: {
            kind: "update_funding_opportunity_decision",
            opportunityId: access.opportunity.id,
            decisionState: parsed.data.decisionState as "monitor" | "pursue" | "skip",
          },
        });
      } catch (approvalError) {
        return NextResponse.json(
          { error: approvalError instanceof Error ? approvalError.message : "Planner Agent approval failed" },
          { status: 403 }
        );
      }
    }
    const checkedValues: Array<["project_id" | "opens_at" | "closes_at", string | null]> = [
      ...(projectLinkChange ? [["project_id", projectLinkChange.from] as ["project_id", string | null]] : []),
      // Both dates: one person can move the opening while another moves the
      // closing, and each is in order beside the other's old date.
      ...(windowChange
        ? (["opens_at", "closes_at"] as const).map(
            (column) => [column, access.opportunity![column] ?? null] as ["opens_at" | "closes_at", string | null]
          )
        : []),
    ];
    const runUpdate = async () => {
      // Compare and set: the checks above read the link or the dates they
      // allow a change to, so that change only lands if they are unchanged.
      const opportunity = access.opportunity!;
      const saved = await saveOverSeenValues({
        fields: dateFields,
        edit: { ...parsed.data, opensAt: updates.opens_at },
        replaces,
        stored: { ...opportunity, ...storedQuestions },
        write: (onlyAt) => {
          let query = supabase.from("funding_opportunities").update(updates).eq("id", opportunity.id);
          if (onlyAt) query = query.eq("updated_at", onlyAt);
          for (const [column, value] of checkedValues) query = query.filter(column, value === null ? "is" : "eq", value);
          return query.select(FUNDING_OPPORTUNITY_PROJECTION).single();
        },
        reread: () =>
          supabase
            .from("funding_opportunities")
            .select(checksQuestions ? `${FUNDING_OPPORTUNITY_PROJECTION}, questions_due_at` : FUNDING_OPPORTUNITY_PROJECTION)
            .eq("id", opportunity.id)
            .maybeSingle(),
      });
      if (saved.refused !== null) throw new FundingOpportunityDatesChanged(saved.refused);
      const { data, error } = saved.result;

      if (isWriteFailure(error)) {
        throw new Error(error?.message ?? "funding_opportunity_update_failed");
      }
      if (writeMatchedNoRows({ data, error })) {
        throw new FundingOpportunityUpdateMatchedNoRows();
      }
      return data;
    };

    let updatedOpportunity;
    try {
      updatedOpportunity = shouldAuditAsDecision
        ? await withAssistantActionAudit(
            serviceSupabase!,
            {
              actionKind: "update_funding_opportunity_decision",
              workspaceId: access.opportunity.workspace_id,
              userId: user.id,
              ...(approval ? assistantActionAuditIdentity(approval) : {}),
              inputSummary: {
                opportunityId: access.opportunity.id,
                decisionState: parsed.data.decisionState,
              },
            },
            runUpdate
          )
        : await runUpdate();
    } catch (updateErr) {
      if (updateErr instanceof FundingOpportunityDatesChanged) {
        audit.warn("funding_opportunity_dates_conflict", { opportunityId: access.opportunity.id, updatedFields: Object.keys(updates) });
        return NextResponse.json({ error: updateErr.message }, { status: 409 });
      }
      if (updateErr instanceof FundingOpportunityUpdateMatchedNoRows && checkedValues.length > 0) {
        // The compare-and-set is the likelier reason here: someone changed the
        // link or a date after this request read it. Say so only if a re-read
        // shows it; otherwise fall through to the database-refusal answer.
        const { data: current, error: rereadError } = await supabase
          .from("funding_opportunities")
          .select("id, project_id, opens_at, closes_at")
          .eq("id", access.opportunity.id)
          .maybeSingle();
        const changed = !rereadError && current && checkedValues.find(([column, value]) => (current[column] ?? null) !== value);
        if (changed) {
          const what = changed[0] === "project_id" ? "The project link" : "The application dates";
          return NextResponse.json({ error: `${what} changed while you were saving. Reload and try again.` }, { status: 409 });
        }
      }
      if (updateErr instanceof FundingOpportunityUpdateMatchedNoRows) {
        // `loadFundingOpportunityAccess` read this exact opportunity row through
        // the caller's own client and the write-access gate passed, so a write
        // that matches nothing is the database refusing what the application
        // allowed — not an opportunity that never existed.
        audit.error("funding_opportunity_update_matched_no_rows", {
          opportunityId: access.opportunity.id,
          workspaceId: access.opportunity.workspace_id,
          userId: user.id,
          role: access.membership.role,
        });
        return noRowsMatchedResponse({ subject: "funding opportunity", targetWasVerified: true });
      }
      const message = updateErr instanceof Error ? updateErr.message : String(updateErr);
      if (Object.keys(solicitation).length > 0 && looksLikePendingPursuitSchema(message)) {
        return NextResponse.json({ error: PURSUIT_SCHEMA_PENDING_MESSAGE }, { status: 503 });
      }
      audit.error("funding_opportunity_update_failed", {
        opportunityId: access.opportunity.id,
        userId: user.id,
        message,
      });
      return linkedRecordRefusal(updateErr as Error) ?? NextResponse.json({ error: "Failed to update funding opportunity" }, { status: 500 });
    }

    audit.info("funding_opportunity_updated", {
      opportunityId: access.opportunity.id,
      userId: user.id,
      workspaceId: access.opportunity.workspace_id,
      ...(projectLinkChange ? { fromProjectId: projectLinkChange.from, toProjectId: projectLinkChange.to } : {}),
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ opportunity: { ...updatedOpportunity, ...solicitation } });
  } catch (error) {
    audit.error("funding_opportunity_patch_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: "Unexpected error while updating funding opportunity" }, { status: 500 });
  }
}
