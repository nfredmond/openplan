import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { checkObligationDate } from "@/lib/projects/award-obligation";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { managedCloseout } from "@/lib/grants/award-handoff-server";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { closeoutReviewSchema } from "@/lib/grants/award-closeout-review";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProjectAccess } from "@/lib/programs/api";
import { columnUpdates, editRefusal, replacesSchema, type EditFields } from "@/lib/api/replaced-fields";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { isWriteFailure, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";
import {
  FUNDING_AWARD_CLOSED_SPENDING_STATUS,
  FUNDING_AWARD_MATCH_POSTURE_OPTIONS,
  FUNDING_AWARD_OPEN_SPENDING_STATUS_OPTIONS,
  FUNDING_AWARD_RISK_FLAG_OPTIONS,
  FUNDING_AWARD_SPENDING_STATUS_OPTIONS,
  formatFundingAwardClosureBasisLabel,
  formatFundingAwardMatchPostureLabel,
  formatFundingAwardRiskFlagLabel,
  formatFundingAwardSpendingStatusLabel,
} from "@/lib/programs/catalog";
import { formatMoney } from "@/lib/money/format";
import { buildAwardDrawdownLedger, DRAWDOWN_INVOICE_COLUMNS, type DrawdownInvoiceLike } from "@/lib/invoicing/drawdown-ledger";
import { compareMoney, decimalUnitsAtScale, parseExactDecimal } from "@/lib/money/optional-amount";
import { calendarDayOf, formatRecordStamp, loadWorkspaceCalendar, UTC_TIME_ZONE, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import {
  CLOSEABLE_FUNDING_AWARD_COLUMNS,
  actOnFundingAwardClosure,
  evaluateFundingAwardFinancialCloseout,
  fundingAwardRetentionRefusal,
  financialCloseoutRefusal,
  obligationMilestoneRow,
  rebuildFundingAwardProjectPosture,
  type CloseableFundingAward,
} from "./award-closure";

/**
 * EDITING AN AWARD, including the one field that used to be a one-way door.
 *
 * THE DEFECT THIS ROUTE EXISTS FOR. `funding_awards` had a create route, a
 * close-out route, and nothing else. `spending_status` was accepted verbatim at
 * creation, `fully_spent` among its values, so an award could be born closed —
 * no coverage check, no close-out milestone, no RTP posture rebuild, the whole
 * close-out contract skipped. And with no PATCH, that was permanent: the
 * close-out route answers `already_closed` to every subsequent attempt, so a
 * mis-click on a dropdown closed an award forever, in a product whose entire
 * grants lane reports off that field.
 *
 * THE THREE WAYS THIS ROUTE CHANGES `spending_status`, and why they are three
 * and not one:
 *
 *   1. `spendingStatus` to an OPEN value (not started / active / delayed).
 *      An ordinary edit. Refused on an award that is currently closed — see 3.
 *
 *   2. `spendingStatus: "fully_spent"`. The earned close-out, and it runs
 *      through exactly the gate `POST .../closeout` runs through, because both
 *      call `evaluateFundingAwardFinancialCloseout` and then
 *      `actOnFundingAwardClosure`. There is no second definition of
 *      "covered" and no second, lighter way to close an award: a PATCH that set
 *      the status without filing the close-out milestone would be the original
 *      defect wearing a different verb.
 *
 *   3. `recordClosedOnImport`. The one path that closes an award WITHOUT
 *      coverage, and the reason this route was allowed to exist at all: a
 *      workspace adopting OpenPlan carries awards that closed years ago, whose
 *      invoices were never in this system. Refusing to let them say so forces a
 *      worse lie — every historical award parked permanently "active", or
 *      invented invoice rows to satisfy a gate. So it is permitted, but never as
 *      a bare status value: it is its own named intent, it requires a written
 *      basis, it gets its own audit event, and it stamps
 *      `closure_basis = 'recorded_on_import'` on the row so that no later reader
 *      can mistake it for an earned close-out.
 *
 *   4. `reopen`. Discussed at `reopenIntentSchema` below.
 *
 * ROLE GATING is `programs.write` (owner, admin, member) for field edits,
 * through the same `loadProjectAccess` loader the write-role guard recognises.
 * Close-out, import-closure and re-open are `awards.close` (owner and admin),
 * the lead's November 17, 2026 decision: closing an award ends the funder's
 * record, and reimbursement requests are already owner-and-admin only. The
 * earlier reason for one role (a member who mis-closes must be able to undo
 * it) no longer applies, because a member can no longer close.
 */

const awardIdSchema = z.object({
  awardId: z.string().uuid(),
});

const FUNDING_AWARD_MATCH_POSTURES = FUNDING_AWARD_MATCH_POSTURE_OPTIONS.map((option) => option.value) as [
  string,
  ...string[],
];
const FUNDING_AWARD_SPENDING_STATUSES = FUNDING_AWARD_SPENDING_STATUS_OPTIONS.map((option) => option.value) as [
  string,
  ...string[],
];
const FUNDING_AWARD_OPEN_SPENDING_STATUSES = FUNDING_AWARD_OPEN_SPENDING_STATUS_OPTIONS.map(
  (option) => option.value
) as [string, ...string[]];
const FUNDING_AWARD_RISK_FLAGS = FUNDING_AWARD_RISK_FLAG_OPTIONS.map((option) => option.value) as [
  string,
  ...string[],
];

/**
 * The asserted closure. The note is REQUIRED and must not be blank, matching the
 * `funding_awards_imported_closure_states_its_basis` CHECK: this is the only way
 * to declare an award closed with no evidence, and the minimum price of that is
 * a sentence saying on whose authority. A blank one would leave a later reader
 * with a closure, an author, a date — and no account of any of it.
 */
const recordClosedOnImportSchema = z.object({
  note: z.string().trim().min(1).max(2000),
});

/**
 * THE RE-OPEN, and the argument for allowing it.
 *
 * The case against is real: a close-out is a compliance statement, and letting
 * it be undone means the statement can be withdrawn. The case for is stronger,
 * on two counts.
 *
 * First, the defect being fixed here is that a closure was uncorrectable. Adding
 * a way to assert a closure without earning it, and NOT adding a way to undo
 * one, would leave the trap exactly where it was and add a faster route into it.
 *
 * Second, and more importantly, awards genuinely do re-open. A funder
 * de-obligates. An audit claws money back. An amendment adds scope to a closed
 * phase. A final invoice is rejected after sign-off. A system that cannot
 * represent that forces the planner to falsify something else — usually a
 * duplicate award record — which is a worse corruption of the register than the
 * one it avoids.
 *
 * So it is allowed, and it is expensive on purpose: its own named intent, a
 * required written reason, a required destination status (the route will not
 * guess whether a re-opened award is "active" or "delayed" — that is a claim
 * about the work, and only the planner knows it), its own audit event, and three
 * columns on the row that SURVIVE a later re-close. The close-out milestone
 * already filed on the project is deliberately left in place: it records that a
 * close-out happened on a date, which stays true, and deleting it would erase
 * the very history this is trying to preserve.
 */
const reopenIntentSchema = z.object({
  reason: z.string().trim().min(1).max(2000),
  spendingStatus: z.enum(FUNDING_AWARD_OPEN_SPENDING_STATUSES),
});

/** Whole cents that fit the NUMERIC(14,2) column, so the database never rounds what was typed. */
const awardMoneySchema = z
  .number()
  .min(0)
  .max(999_999_999_999.99)
  .refine((value) => {
    const decimal = parseExactDecimal(value);
    return decimal !== null && decimalUnitsAtScale(decimal, 2, false) !== null;
  });

const patchFundingAwardSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    awardedAmount: awardMoneySchema.optional(),
    /**
     * The gross claimed total the person saw when they confirmed an award
     * amount below it. A confirmation holds only for that figure: if another
     * claim lands first, the route asks again.
     */
    confirmedClaimedAmount: z.number().min(0).optional(),
    matchAmount: awardMoneySchema.optional(),
    matchPosture: z.enum(FUNDING_AWARD_MATCH_POSTURES).optional(),
    // Nullable, not merely optional: clearing an obligation date is a real edit,
    // and `undefined` (leave alone) has to stay distinguishable from `null`
    // (there is no obligation deadline).
    obligationDueAt: z.string().datetime().nullable().optional(),
    /**
     * The lapse date — when an unspent balance goes back to the funder
     * (`expenditure_deadline_at`, 20260812000010).
     *
     * It was accepted at creation and NOWHERE ELSE, which made the whole
     * expenditure-reminder lane unreachable for every award that already
     * existed: there was no request that could give one a lapse date, ever.
     * Nullable for the same reason `obligationDueAt` is — clearing a deadline
     * that no longer applies is a real edit, and `undefined` (leave alone) must
     * stay distinguishable from `null` (there is none).
     */
    expenditureDeadlineAt: z.string().datetime().nullable().optional(),
    /** What each edited field showed when the form opened. Every field edit needs it. */
    replaces: replacesSchema,
    /** Sent by pages loaded before `replaces`. Read here so they are told to reload. */
    expectedUpdatedAt: z.string().optional(),
    /** The date the award was obligated, authorized or allocated (20261117000200). */
    obligatedOn: z.string().date().nullable().optional(),
    expectedCurrentRevisionId:z.string().uuid().optional(),
    spendingStatus: z.enum(FUNDING_AWARD_SPENDING_STATUSES).optional(),
    riskFlag: z.enum(FUNDING_AWARD_RISK_FLAGS).optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    /**
     * The close-out note, which is NOT `notes`. `notes` is a column on the
     * award; this becomes the close-out milestone's summary. They were briefly
     * the same field, which meant a planner editing an award's notes while
     * closing it wrote a compliance sign-off they never composed.
     */
    closeoutNote: z.string().trim().max(4000).optional(),
    closeoutReview: closeoutReviewSchema.optional(),
    recordClosedOnImport: recordClosedOnImportSchema.optional(),
    reopen: reopenIntentSchema.optional(),
  })
  .strict();

/** Payload keys that describe an ordinary column edit rather than an intent. */
const FIELD_EDIT_KEYS = [
  "title",
  "awardedAmount",
  "matchAmount",
  "matchPosture",
  "obligationDueAt",
  "expenditureDeadlineAt",
  "obligatedOn",
  "riskFlag",
  "notes",
] as const;

const savedMoney = (value: unknown, award: Record<string, unknown>) =>
  formatMoney(Number(value ?? 0), { precision: "cents", currency: award.currency_code as string | null });
const savedDay = (value: unknown) => formatWorkDeadlineDate(value as string | null) ?? "Not recorded";

/**
 * Two people can change different fields of one award, and both are kept. The
 * money terms are one group: an amount, match or status is saved only while
 * the rest of them, and the currency, still read as the form showed them.
 * `timeZone` is the clock a refusal prints the obligation due date on.
 */
const awardEditFields = (timeZone: string): EditFields => ({
  title: { column: "title", label: "award name", show: String },
  awardedAmount: { column: "awarded_amount", label: "award amount", kind: "number", group: "terms", show: savedMoney },
  matchAmount: { column: "match_amount", label: "local match", kind: "number", group: "terms", show: savedMoney },
  matchPosture: {
    column: "match_posture", label: "matching funds", group: "terms",
    show: (value) => formatFundingAwardMatchPostureLabel(value as string | null),
  },
  spendingStatus: {
    column: "spending_status", label: "spending status", group: "terms",
    show: (value) => formatFundingAwardSpendingStatusLabel(value as string | null),
  },
  /** Checked with the terms. This route never changes it. */
  currencyCode: { column: "currency_code", label: "currency", group: "terms", show: (value) => String(value ?? "Not recorded") },
  obligationDueAt: {
    column: "obligation_due_at", label: "obligation due date", kind: "instant",
    show: (value) => (value ? formatRecordStamp(String(value), timeZone) : "Not recorded"),
  },
  expenditureDeadlineAt: { column: "expenditure_deadline_at", label: "lapse date", kind: "instant", show: savedDay },
  obligatedOn: { column: "obligated_on", label: "obligated date", show: savedDay },
  riskFlag: {
    column: "risk_flag", label: "risk flag",
    show: (value) => formatFundingAwardRiskFlagLabel(value as string | null),
  },
  notes: { column: "notes", label: "note" },
});

/** The award's ceiling and match. A closed award's final figures rest on them. */
const CLOSED_AWARD_LOCKED_KEYS = ["awardedAmount", "matchAmount", "matchPosture"] as const;

type RouteContext = {
  params: Promise<{ awardId: string }>;
};

/** The columns every response echoes back, so a client never has to re-read. */
const PATCH_RESPONSE_COLUMNS = CLOSEABLE_FUNDING_AWARD_COLUMNS;

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-awards.update", request);
  const startedAt = Date.now();

  try {
    const params = await context.params;
    const parsedParams = awardIdSchema.safeParse(params);

    if (!parsedParams.success) {
      audit.warn("validation_failed", { issues: parsedParams.error.issues });
      return NextResponse.json({ error: "Invalid award identifier" }, { status: 400 });
    }

    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused", { awardId: parsedParams.data.awardId });
      return NextResponse.json(
        { error: "Changing an award is not a registered Planner Agent action. Change it on the project." },
        { status: 403 }
      );
    }

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!payloadBody.ok) return payloadBody.response;

    const parsed = patchFundingAwardSchema.safeParse(payloadBody.data ?? {});
    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid funding award payload" }, { status: 400 });
    }

    const payload = parsed.data;

    // Two statements about the same field in one request. Picking a winner would
    // mean guessing which one the caller meant, and the field in question is the
    // one that decides whether an award reads as closed.
    const closureIntents = [
      payload.spendingStatus !== undefined ? "spendingStatus" : null,
      payload.recordClosedOnImport ? "recordClosedOnImport" : null,
      payload.reopen ? "reopen" : null,
    ].filter((intent): intent is string => intent !== null);

    if (closureIntents.length > 1) {
      audit.warn("funding_award_conflicting_closure_intents", { intents: closureIntents });
      return NextResponse.json(
        {
          error: "Conflicting spending-status intents",
          details: `This request carries more than one instruction about the award's spending status (${closureIntents.join(
            ", "
          )}). Send exactly one, so the record states what was actually decided.`,
        },
        { status: 400 }
      );
    }

    if (payload.closeoutReview && payload.spendingStatus !== FUNDING_AWARD_CLOSED_SPENDING_STATUS) {
      return NextResponse.json({ error: "Reviewed amounts belong only to a financial close-out." }, { status: 400 });
    }

    // A close-out note with no close-out would be accepted, stored nowhere, and
    // reported as success — which is how a planner ends up believing they filed
    // a sign-off that does not exist.
    if (payload.closeoutNote !== undefined && payload.spendingStatus !== FUNDING_AWARD_CLOSED_SPENDING_STATUS) {
      return NextResponse.json(
        {
          error: "A close-out note belongs to a close-out",
          details:
            "`closeoutNote` becomes the close-out milestone's summary, and this request is not closing " +
            "the award. Use `notes` for the award's own notes, or send `spendingStatus: \"fully_spent\"`.",
        },
        { status: 400 }
      );
    }

    if (Object.keys(payload).length === 0) {
      return NextResponse.json(
        {
          error: "Nothing to change",
          details: "This request named no field to update, so nothing was saved.",
        },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: awardRow, error: awardError } = await supabase
      .from("funding_awards")
      .select(CLOSEABLE_FUNDING_AWARD_COLUMNS)
      .eq("id", parsedParams.data.awardId)
      .maybeSingle();

    if (awardError) {
      audit.error("funding_award_load_failed", {
        awardId: parsedParams.data.awardId,
        message: awardError.message,
        code: awardError.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load funding award" }, { status: 500 });
    }

    if (!awardRow) {
      return NextResponse.json({ error: "Funding award not found" }, { status: 404 });
    }

    // The `.select()` string above is not checked against the schema — Supabase
    // clients here are deliberately untyped — so the row is cast once, where it
    // enters typed code, rather than at each use.
    const award = awardRow as unknown as CloseableFundingAward;

    const access = await loadProjectAccess(supabase, award.project_id, user.id, "programs.write");
    if (access.error) {
      audit.error("funding_award_project_access_failed", {
        awardId: award.id,
        projectId: award.project_id,
        message: access.error.message,
        code: access.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify project access" }, { status: 500 });
    }

    if (!access.project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    // Close-out, a closure recorded on import, and reopen are closure acts:
    // owner or admin only (awards.close). Other field edits stay programs.write.
    const closureAct =
      Boolean(payload.reopen) ||
      Boolean(payload.recordClosedOnImport) ||
      payload.spendingStatus === FUNDING_AWARD_CLOSED_SPENDING_STATUS;
    if (closureAct && !canAccessWorkspaceAction("awards.close", access.membership.role)) {
      audit.warn("funding_award_closure_role_refused", { awardId: award.id, userId: user.id, role: access.membership.role });
      return NextResponse.json({ error: "Only a workspace owner or admin can close out, reconcile, record a closure for, or reopen an award." }, { status: 403 });
    }

    if (award.latest_handoff_revision_id) {
      if (payload.recordClosedOnImport) return NextResponse.json({error:"Managed award closure requires version-bound paid coverage. The original closure stays in its history."},{status:422});
      if (payload.spendingStatus === FUNDING_AWARD_CLOSED_SPENDING_STATUS || payload.reopen) {
        if(FIELD_EDIT_KEYS.some((key)=>payload[key]!==undefined)) return NextResponse.json({error:"Closeout/reopen is a separate operation from field edits."},{status:422});
        return managedCloseout({actorId:user.id,awardId:award.id,expectedRevisionId:payload.expectedCurrentRevisionId,event:payload.reopen?"reopen":"earned_coverage",note:payload.reopen?.reason ?? payload.closeoutNote ?? null,reopenSpendingStatus:payload.reopen?.spendingStatus});
      }
      if ([payload.awardedAmount,payload.matchAmount,payload.obligationDueAt,payload.expenditureDeadlineAt].some((v)=>v!==undefined)) return NextResponse.json({error:"Revise the award handoff to change source-controlled money or deadlines.",href:`/grants/award-conditions?awardId=${award.id}`},{status:422});
    }
    const isClosed = award.spending_status === FUNDING_AWARD_CLOSED_SPENDING_STATUS;

    if (payload.reopen || payload.recordClosedOnImport) {
      const alsoEditing = FIELD_EDIT_KEYS.filter((key) => payload[key] !== undefined);
      if (alsoEditing.length > 0) {
        return NextResponse.json(
          {
            error: "Closing or re-opening an award is its own act",
            details: `This request also edits ${alsoEditing.join(", ")}. Send those edits first, then the closure change.`,
          },
          { status: 400 }
        );
      }
    }

    if (payload.reopen) {
      return await handleReopen({ supabase, audit, award, isClosed, user, payload, startedAt });
    }

    if (payload.recordClosedOnImport) {
      return await handleRecordClosedOnImport({
        supabase,
        audit,
        award,
        isClosed,
        user,
        payload,
        startedAt,
      });
    }

    if (payload.spendingStatus === FUNDING_AWARD_CLOSED_SPENDING_STATUS) {
      // Field edits are refused ALONGSIDE an earned close-out rather than merged
      // into it. The close-out writes through the SQL close-out command,
      // which owns its own UPDATE, so
      // carrying edits into it would mean either a second write (two statements,
      // one of which can fail after the other landed) or edits quietly dropped.
      // A refusal that names the two requests is better than either.
      const alsoEditing = FIELD_EDIT_KEYS.filter((key) => payload[key] !== undefined);
      if (alsoEditing.length > 0) {
        audit.warn("funding_award_closeout_with_field_edits_refused", { fields: alsoEditing });
        return NextResponse.json(
          {
            error: "Closing an award is its own act",
            details: `This request also edits ${alsoEditing.join(
              ", "
            )}. Send those edits first, then close the award, so neither is applied on the strength of the other.`,
          },
          { status: 400 }
        );
      }

      return await handleEarnedCloseout({ supabase, audit, award, isClosed, user, payload, startedAt });
    }

    // A bare status change AWAY from closed. Refused, and the refusal names the
    // intent that does the job: silently letting a status edit reverse a
    // compliance sign-off would leave an award that had been closed, then
    // wasn't, with nothing on the row to say a close-out ever happened.
    if (isClosed && payload.spendingStatus !== undefined) {
      audit.warn("funding_award_bare_reopen_refused", {
        awardId: award.id,
        requestedStatus: payload.spendingStatus,
        closureBasis: award.closure_basis ?? null,
      });
      return NextResponse.json(
        {
          error: "A closed award cannot be re-opened by a status edit",
          details:
            "Billing is closed on this award. Send a `reopen` intent with a written reason and the status the " +
            "award returns to, so the re-opening is on the record.",
          closureBasis: award.closure_basis ?? null,
        },
        { status: 409 }
      );
    }

    return await handleFieldEdit({ supabase, audit, award, isClosed, user, payload, startedAt });
  } catch (error) {
    audit.error("funding_award_update_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: "Unexpected error while updating funding award" }, { status: 500 });
  }
}

type HandlerInput = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  audit: ReturnType<typeof createApiAuditLogger>;
  award: CloseableFundingAward;
  isClosed: boolean;
  user: { id: string };
  payload: z.infer<typeof patchFundingAwardSchema>;
  startedAt: number;
};

/**
 * Whether this patch moves money, and therefore whether the project's RTP
 * funding posture is now stale.
 *
 * Only the amounts and the risk/obligation signals feed the posture
 * (`buildProjectFundingStackSummary`), so a title or notes edit does not need a
 * rebuild. Rebuilding on every edit would be harmless but dishonest in a
 * different way: the audit log would claim a posture recomputation happened
 * because of a typo fix.
 */
function patchAffectsFundingPosture(patch: Record<string, unknown>): boolean {
  return (
    "awarded_amount" in patch ||
    "match_amount" in patch ||
    "risk_flag" in patch ||
    "obligation_due_at" in patch ||
    "obligated_on" in patch
  );
}

/** Writes only over the version this request read, so an edit or a closure that landed since is never overwritten. */
async function applyFundingAwardPatch({
  supabase,
  audit,
  award,
  patch,
  auditContext,
}: Pick<HandlerInput, "supabase" | "audit" | "award"> & {
  patch: Record<string, unknown>;
  auditContext: Record<string, unknown>;
}): Promise<{ outcome: "failed"; response: NextResponse } | { outcome: "saved"; award: unknown }> {
  const updateResult = await supabase
    .from("funding_awards")
    .update(patch)
    .eq("id", award.id)
    .eq("workspace_id", award.workspace_id)
    .eq("updated_at", award.updated_at)
    .select(PATCH_RESPONSE_COLUMNS)
    .maybeSingle();

  if (isWriteFailure(updateResult.error)) {
    audit.error("funding_award_update_failed", {
      awardId: award.id,
      message: updateResult.error?.message ?? "unknown",
      code: updateResult.error?.code ?? null,
    });
    return {
      outcome: "failed",
      response: NextResponse.json({ error: "Failed to update funding award" }, { status: 500 }),
    };
  }

  if (writeMatchedNoRows(updateResult)) {
    const current = await supabase.from("funding_awards").select("updated_at").eq("id", award.id).maybeSingle();
    if (current.error || current.data?.updated_at !== award.updated_at) {
      audit.warn("funding_award_changed_before_save", { awardId: award.id, message: current.error?.message ?? null });
      return {
        outcome: "failed",
        response: NextResponse.json(
          { error: "Someone else saved this award at the same moment, so nothing was saved. Try again." },
          { status: 409 }
        ),
      };
    }
    // The version still stands, so this is the database refusing a write the
    // application believed was allowed, which write-outcome.ts answers as a
    // disclosed 500.
    audit.error("funding_award_update_matched_no_rows", {
      awardId: award.id,
      workspaceId: award.workspace_id,
    });
    return {
      outcome: "failed",
      response: noRowsMatchedResponse({ subject: "funding award", targetWasVerified: true }),
    };
  }

  audit.info("funding_award_updated", auditContext);

  return { outcome: "saved", award: updateResult.data };
}

/** Gross claims on the award, drafts and rejected requests left out. Null when they could not all be read. */
async function readClaimedGross({
  supabase,
  audit,
  award,
}: Pick<HandlerInput, "supabase" | "audit" | "award">): Promise<number | null> {
  const { data, error, count } = await supabase
    .from("billing_invoice_records")
    .select(DRAWDOWN_INVOICE_COLUMNS, { count: "exact" })
    .eq("workspace_id", award.workspace_id)
    .eq("funding_award_id", award.id);
  const invoices = (data ?? null) as unknown as DrawdownInvoiceLike[] | null;
  const built =
    error || !Array.isArray(invoices) || count !== invoices.length ||
      !hasValidReceiptHistories(invoices, { paidDateSelected: true })
      ? null
      : buildAwardDrawdownLedger({ award, invoiceRead: { ok: true, invoices } });
  if (built?.ok) return built.ledger.claimedGrossToDate;

  audit.error("funding_award_claims_read_failed", {
    awardId: award.id,
    message: error?.message ?? "incomplete invoice read",
    code: error?.code ?? null,
  });
  return null;
}

/**
 * An award amount below what has already been claimed is sometimes right (a
 * funder cut the award) and often a typing mistake, so it needs a yes that
 * names the claimed figure. Null when the amount may be saved.
 */
async function refuseUnconfirmedAmountBelowClaims({
  supabase,
  audit,
  award,
  awardedAmount,
  confirmedClaimedAmount,
}: Pick<HandlerInput, "supabase" | "audit" | "award"> & {
  awardedAmount: number;
  confirmedClaimedAmount: number | undefined;
}): Promise<NextResponse | null> {
  const claimedAmount = await readClaimedGross({ supabase, audit, award });
  if (claimedAmount === null) {
    return NextResponse.json(
      {
        error: "The award was not changed.",
        details: "Its reimbursement claims could not be read, so the new amount could not be checked. Try again.",
      },
      { status: 500 }
    );
  }

  if (compareMoney(awardedAmount, claimedAmount) >= 0 || confirmedClaimedAmount === claimedAmount) return null;

  audit.warn("funding_award_amount_below_claims_unconfirmed", {
    awardId: award.id,
    awardedAmount,
    claimedAmount,
  });
  return NextResponse.json(
    {
      code: "amount_below_claims",
      error: `${formatMoney(awardedAmount, { precision: "cents" })} is less than the ${formatMoney(claimedAmount, { precision: "cents" })} already claimed on this award.`,
      details: "Confirm the lower amount to save it.",
      awardedAmount,
      claimedAmount,
    },
    { status: 409 }
  );
}

/**
 * A claim can land between the check above and the save: the two are separate
 * requests to the database. Nobody confirmed that figure, so say it. Null when
 * the claims are within the new amount or are the ones the person confirmed.
 */
async function claimsAfterSaveWarning({
  supabase,
  audit,
  award,
  awardedAmount,
  confirmedClaimedAmount,
}: Parameters<typeof refuseUnconfirmedAmountBelowClaims>[0]): Promise<string | null> {
  const claimedAmount = await readClaimedGross({ supabase, audit, award });
  if (claimedAmount === null) {
    return "Its claims could not be checked again after the save. Reload the page and compare them with the new amount.";
  }
  if (compareMoney(awardedAmount, claimedAmount) >= 0 || confirmedClaimedAmount === claimedAmount) return null;
  audit.warn("funding_award_claim_landed_during_save", { awardId: award.id, awardedAmount, claimedAmount });
  return `Claims on this award changed while you saved. ${formatMoney(claimedAmount, { precision: "cents" })} is now claimed, more than its new amount of ${formatMoney(awardedAmount, { precision: "cents" })}.`;
}

/** This award's own obligation milestone. Milestones set by award conditions are entered by hand. */
async function readObligationMilestone(supabase: HandlerInput["supabase"], award: CloseableFundingAward) {
  const { data, error } = await supabase
    .from("project_milestones")
    .select("status, target_date, actual_date")
    .eq("funding_award_id", award.id)
    .eq("project_id", award.project_id)
    .eq("milestone_type", "obligation")
    .is("handoff_origin_revision_id", null)
    .maybeSingle();
  return { milestone: data as { status: string; target_date: string | null; actual_date: string | null } | null, error };
}

/**
 * Creating an award files an obligation milestone on the same day. Move it with
 * the award's date, but only while it is unfinished and still on the old day: a
 * milestone somebody re-dated is theirs. An open award given its first date, or
 * a date after it was cleared, gets the milestone creation would have filed.
 * False when the unfinished milestone does not show the award's day afterwards.
 */
async function moveObligationMilestone({
  supabase,
  audit,
  award,
  isClosed,
  user,
  payload,
}: Pick<HandlerInput, "supabase" | "audit" | "award" | "isClosed" | "user" | "payload">): Promise<boolean> {
  const obligationDueAt = payload.obligationDueAt ?? null;
  if (!award.obligation_due_at && !obligationDueAt) return true;
  const calendar = verifiedCalendar(await loadWorkspaceCalendar(supabase, award.workspace_id));
  const previousDay = calendar && calendarDayOf(award.obligation_due_at, calendar.timeZone);
  if (!calendar || (award.obligation_due_at && !previousDay)) {
    audit.warn("funding_award_obligation_milestone_not_moved", { awardId: award.id, message: "calendar unavailable" });
    return false;
  }
  const targetDate = calendarDayOf(obligationDueAt, calendar.timeZone);
  const unfinished = supabase
    .from("project_milestones")
    .update({ target_date: targetDate })
    .eq("project_id", award.project_id)
    .eq("funding_award_id", award.id)
    .eq("milestone_type", "obligation")
    .neq("status", "complete")
    .select("id");
  const { data, error } = await (
    previousDay ? unfinished.eq("target_date", previousDay) : unfinished.is("target_date", null)
  );
  if (error) {
    audit.warn("funding_award_obligation_milestone_not_moved", { awardId: award.id, message: error.message });
    return false;
  }
  if (data.length > 0) return true;

  if (!previousDay && !isClosed) {
    const { error: insertError } = await supabase.from("project_milestones").insert(
      obligationMilestoneRow({
        projectId: award.project_id,
        awardId: award.id,
        awardTitle: payload.title ?? award.title,
        targetDate,
        obligatedOn: payload.obligatedOn === undefined ? (award.obligated_on ?? null) : payload.obligatedOn,
        userId: user.id,
      })
    );
    if (!insertError) {
      audit.info("funding_award_obligation_milestone_created", {
        awardId: award.id,
        projectId: award.project_id,
        targetDate,
      });
      return true;
    }
    // 23505: the award already has its one obligation milestone, finished or dated by hand.
    if (insertError.code !== "23505") {
      audit.warn("funding_award_obligation_milestone_failed", {
        awardId: award.id,
        projectId: award.project_id,
        message: insertError.message,
        code: insertError.code ?? null,
      });
      return false;
    }
  }

  const { milestone, error: readError } = await readObligationMilestone(supabase, award);
  if (readError) {
    audit.warn("funding_award_obligation_milestone_unread", { awardId: award.id, message: readError.message });
    return false;
  }
  return !milestone || milestone.status === "complete" || milestone.target_date === targetDate;
}

/**
 * Keeps the award's own obligation milestone with an obligated date that was
 * changed or cleared. A milestone completed on the old date takes the new one,
 * or reopens when the date is cleared. Left alone, it would go on saying the
 * obligation was met. False when a completed milestone still shows another date.
 */
async function followObligatedDate({
  supabase,
  audit,
  award,
  user,
  obligatedOn,
}: Pick<HandlerInput, "supabase" | "audit" | "award" | "user"> & { obligatedOn: string | null }): Promise<boolean> {
  if (award.obligated_on && award.obligated_on !== obligatedOn) {
    const { data, error } = await supabase
      .from("project_milestones")
      .update({
        ...(obligatedOn ? {} : { status: "scheduled" }),
        actual_date: obligatedOn,
        updated_at: new Date().toISOString(),
      })
      .eq("funding_award_id", award.id)
      .eq("project_id", award.project_id)
      .eq("milestone_type", "obligation")
      .eq("status", "complete")
      .eq("actual_date", award.obligated_on)
      .is("handoff_origin_revision_id", null)
      .select("id");
    if (error) {
      audit.error("funding_award_obligation_milestone_update_failed", {
        awardId: award.id,
        message: error.message,
        code: error.code ?? null,
      });
      return false;
    }
    if (data.length > 0) {
      audit.info("funding_award_obligation_milestone_updated", {
        awardId: award.id,
        projectId: award.project_id,
        userId: user.id,
        milestoneIds: data.map((row) => String(row.id)),
        obligatedOn,
      });
      return true;
    }
  }

  const { milestone, error: readError } = await readObligationMilestone(supabase, award);
  if (readError) {
    audit.warn("funding_award_obligation_milestone_unread", { awardId: award.id, message: readError.message });
    return false;
  }
  return milestone?.status !== "complete" || milestone.actual_date === obligatedOn;
}

async function handleFieldEdit({
  supabase,
  audit,
  award,
  isClosed,
  user,
  payload,
  startedAt,
}: HandlerInput): Promise<NextResponse> {
  // `null` clears a field and `undefined` leaves it alone, all the way to the write.
  const edit = { ...payload, ...(payload.notes === "" ? { notes: null } : {}) };
  const { timeZone } = payload.obligationDueAt === undefined
    ? { timeZone: UTC_TIME_ZONE }
    : await loadWorkspaceCalendar(supabase, award.workspace_id);
  const fields = awardEditFields(timeZone);
  const patch = columnUpdates(fields, edit);

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(
      {
        error: "Nothing to change",
        details: "This request named no field to update, so nothing was saved.",
      },
      { status: 400 }
    );
  }

  const editsLockedTerms = CLOSED_AWARD_LOCKED_KEYS.some((key) => payload[key] !== undefined);
  if (isClosed && editsLockedTerms) {
    audit.warn("funding_award_closed_terms_edit_refused", { awardId: award.id, fields: Object.keys(patch) });
    return NextResponse.json(
      {
        error: "Reopen the award first.",
        details: "The award amount and match cannot change while the award is closed. Nothing was saved.",
        closureBasis: award.closure_basis ?? null,
      },
      { status: 409 }
    );
  }

  // Checked before the claims and the milestone. The write then lands only on
  // the row read here, so everything checked below still holds when it is saved.
  const refused = editRefusal({ fields, edit, replaces: payload.replaces, stored: award });
  if (refused) {
    audit.warn("funding_award_stale_edit_refused", { awardId: award.id, fields: Object.keys(patch) });
    return NextResponse.json({ error: refused }, { status: 409 });
  }

  // A later date saved before this rule stays, so the rest of the award can still be edited.
  if (payload.obligatedOn && payload.obligatedOn !== award.obligated_on) {
    const refusal = await checkObligationDate(supabase, award.workspace_id, payload.obligatedOn);
    if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }

  if (payload.awardedAmount !== undefined) {
    const refusal = await refuseUnconfirmedAmountBelowClaims({
      supabase,
      audit,
      award,
      awardedAmount: payload.awardedAmount,
      confirmedClaimedAmount: payload.confirmedClaimedAmount,
    });
    if (refusal) return refusal;
  }

  const result = await applyFundingAwardPatch({
    supabase,
    audit,
    award,
    patch,
    auditContext: {
      awardId: award.id,
      projectId: award.project_id,
      userId: user.id,
      fields: Object.keys(patch),
      ...(patch.awarded_amount === undefined
        ? {}
        : { awardedAmount: { from: award.awarded_amount, to: patch.awarded_amount } }),
      ...(patch.match_amount === undefined ? {} : { matchAmount: { from: award.match_amount, to: patch.match_amount } }),
      durationMs: Date.now() - startedAt,
    },
  });

  if (result.outcome === "failed") return result.response;

  const warnings: string[] = [];
  if (payload.awardedAmount !== undefined) {
    const warning = await claimsAfterSaveWarning({
      supabase,
      audit,
      award,
      awardedAmount: payload.awardedAmount,
      confirmedClaimedAmount: payload.confirmedClaimedAmount,
    });
    if (warning) warnings.push(warning);
  }

  // After the award, so a refused save never moves the milestone. The saved
  // award stands whatever happens here, and the answer says what did not follow.
  const obligatedDateFollowed =
    payload.obligatedOn === undefined ||
    (await followObligatedDate({ supabase, audit, award, user, obligatedOn: payload.obligatedOn }));
  const dueDateFollowed =
    payload.obligationDueAt === undefined ||
    (await moveObligationMilestone({ supabase, audit, award, isClosed, user, payload }));
  if (!obligatedDateFollowed || !dueDateFollowed) {
    warnings.push("The obligation milestone in the project schedule may show a different date. Check it there.");
  }

  if (patchAffectsFundingPosture(patch)) {
    await rebuildFundingAwardProjectPosture({ supabase, award, audit });
  }

  return NextResponse.json(
    {
      awardId: award.id,
      award: result.award,
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    },
    { status: 200 }
  );
}

async function handleEarnedCloseout({
  supabase,
  audit,
  award,
  isClosed,
  user,
  payload,
  startedAt,
}: HandlerInput): Promise<NextResponse> {
  if (isClosed) {
    audit.info("funding_award_closeout_already_complete", {
      awardId: award.id,
      projectId: award.project_id,
      closureBasis: award.closure_basis ?? null,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      {
        awardId: award.id,
        status: "already_closed",
        closureBasis: award.closure_basis ?? null,
      },
      { status: 200 }
    );
  }

  const evaluation = await evaluateFundingAwardFinancialCloseout({ supabase, award });

  if (evaluation.outcome === "read_failed") {
    audit.error("funding_award_invoice_load_failed", {
      awardId: award.id,
      message: evaluation.message,
      code: evaluation.code,
    });
    return NextResponse.json({ error: "Failed to load linked invoices" }, { status: 500 });
  }

  if (evaluation.outcome === "refused") {
    return NextResponse.json({ error: evaluation.message, details: evaluation.detail ?? undefined }, { status: evaluation.status });
  }

  const { coverage } = evaluation;

  if (coverage.retentionHeld > 0) {
    return NextResponse.json(fundingAwardRetentionRefusal(coverage), { status: 422 });
  }

  if (evaluation.openCount > 0) {
    return NextResponse.json(
      {
        error: "Close-out needs every linked request paid or rejected",
        openCount: evaluation.openCount,
        coverage,
      },
      { status: 422 }
    );
  }

  if (!evaluation.earned) {
    audit.warn("funding_award_closeout_blocked", {
      awardId: award.id,
      projectId: award.project_id,
      awardedAmount: coverage.awardedAmount,
      paidAmount: coverage.paidAmount,
      outstandingAmount: coverage.outstandingAmount,
    });
    return NextResponse.json(
      {
        error: "Closeout requires 100% paid invoice coverage against the awarded amount",
        details:
          "If the award finished under its ceiling, close it with the balance released on the close-out " +
          "route. If it closed outside OpenPlan and its requests were never recorded here, send a " +
          "`recordClosedOnImport` intent with a written basis instead.",
        coverage,
      },
      { status: 422 }
    );
  }

  const note = payload.closeoutNote?.trim() || null;
  const act = await actOnFundingAwardClosure({
    supabase,
    award,
    userId: user.id,
    event: "earned_coverage",
    evaluation,
    closeoutReview: payload.closeoutReview,
    note,
    audit,
  });

  if (act.outcome === "refused") {
    return NextResponse.json(financialCloseoutRefusal(act, coverage), { status: act.status });
  }

  audit.info("funding_award_closed_via_patch", {
    awardId: award.id,
    projectId: award.project_id,
    userId: user.id,
    closureBasis: "earned_coverage",
    durationMs: Date.now() - startedAt,
  });

  return NextResponse.json(
    {
      awardId: award.id,
      closureBasis: "earned_coverage",
      coverage,
      calendarDate: evaluation.calendarDate,
      calendarLabel: evaluation.calendarLabel,
      closedAt: act.result.closedAt ?? null,
    },
    { status: 200 }
  );
}

async function handleRecordClosedOnImport({
  supabase,
  audit,
  award,
  isClosed,
  user,
  payload,
  startedAt,
}: HandlerInput): Promise<NextResponse> {
  const intent = payload.recordClosedOnImport;
  if (!intent) {
    return NextResponse.json({ error: "Missing import-closure intent" }, { status: 400 });
  }

  if (isClosed) {
    audit.warn("funding_award_import_closure_refused_already_closed", {
      awardId: award.id,
      closureBasis: award.closure_basis ?? null,
    });
    return NextResponse.json(
      {
        error: "Billing is already closed on this award",
        details: `Its closure is on record as “${formatFundingAwardClosureBasisLabel(
          award.closure_basis
        )}”. Recording a second closure over it would overwrite that provenance. Re-open the award first if the existing closure is wrong.`,
        closureBasis: award.closure_basis ?? null,
      },
      { status: 409 }
    );
  }

  const act = await actOnFundingAwardClosure({
    supabase,
    award,
    userId: user.id,
    event: "recorded_on_import",
    note: intent.note,
    audit,
  });

  if (act.outcome === "refused") {
    return NextResponse.json({ error: act.message, details: act.detail ?? undefined }, { status: act.status });
  }

  audit.info("funding_award_recorded_closed_on_import", {
    awardId: award.id,
    projectId: award.project_id,
    workspaceId: award.workspace_id,
    userId: user.id,
    closureBasis: "recorded_on_import",
    closureNote: intent.note,
    closedAt: act.result.closedAt ?? null,
    durationMs: Date.now() - startedAt,
  });

  return NextResponse.json(
    {
      awardId: award.id,
      closureBasis: "recorded_on_import",
      closedAt: act.result.closedAt ?? null,
      closureNote: intent.note,
      details:
        "Recorded as closed on your statement. No invoice coverage was checked and no close-out " +
        "milestone was filed, and this award reads \"Recorded as already closed\" wherever it is shown.",
    },
    { status: 200 }
  );
}

async function handleReopen({
  supabase,
  audit,
  award,
  isClosed,
  user,
  payload,
  startedAt,
}: HandlerInput): Promise<NextResponse> {
  const intent = payload.reopen;
  if (!intent) {
    return NextResponse.json({ error: "Missing reopen intent" }, { status: 400 });
  }

  if (!isClosed) {
    return NextResponse.json(
      {
        error: "This award is not closed",
        details:
          "Re-opening withdraws a close-out, and this award has none to withdraw. Change its spending " +
          "status directly instead.",
        spendingStatus: award.spending_status,
      },
      { status: 409 }
    );
  }

  const priorClosureBasis = award.closure_basis ?? null;
  const act = await actOnFundingAwardClosure({
    supabase,
    award,
    userId: user.id,
    event: "reopen",
    note: intent.reason,
    reopenSpendingStatus: intent.spendingStatus,
    audit,
  });

  if (act.outcome === "refused") {
    return NextResponse.json({ error: act.message, details: act.detail ?? undefined }, { status: act.status });
  }

  audit.info("funding_award_reopened", {
    awardId: award.id,
    projectId: award.project_id,
    workspaceId: award.workspace_id,
    userId: user.id,
    priorClosureBasis,
    priorClosedAt: award.closed_at ?? null,
    reopenReason: intent.reason,
    reopenedAt: act.result.reopenedAt ?? null,
    spendingStatus: intent.spendingStatus,
    durationMs: Date.now() - startedAt,
  });

  return NextResponse.json(
    {
      awardId: award.id,
      status: "reopened",
      priorClosureBasis,
      reopenedAt: act.result.reopenedAt ?? null,
      spendingStatus: intent.spendingStatus,
      details:
        "Re-opened. Any close-out milestone already filed on this project is left in place. It records " +
        "that a close-out happened, which re-opening does not undo.",
    },
    { status: 200 }
  );
}
