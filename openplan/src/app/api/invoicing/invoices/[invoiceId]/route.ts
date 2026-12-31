import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { refuseOutOfScopeAgentRequest } from "@/lib/assistant/agent-request-scope";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { assistantActionAuditIdentity, withAssistantActionAudit } from "@/lib/observability/action-audit";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import {
  type AssistantApprovalVerification,
  readAssistantExecutionSource,
  verifyAssistantActionApproval,
} from "@/lib/assistant/action-approval-server";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { isNoRowsMatchedError, isWriteFailure, noRowsMatchedResponse, saveFailureDetails, writeMatchedNoRows } from "@/lib/http/write-outcome";
import { CURRENT_TERMS_SELECT, exactInvoiceAmounts, requestOnAwardRefusal } from "@/lib/grants/award-handoff";
import { type AwardCeilingReview, checkClaimAgainstAwardCeiling } from "@/lib/invoicing/award-ceiling";
import { fixedAwardLinkMessage, invoiceAwardLinkIsFixed, isActiveInvoiceStatus, isClaimedInvoiceStatus } from "@/lib/invoicing/invoice-records";
import { refuseFutureDate } from "@/lib/time/refuse-future-date";
import { optionalRequestDate, requestDate, refusedInvoice } from "@/lib/invoicing/request-date-schema";
import { type RequestDateWarning, invoiceDateOrderProblem, requestCostsBeforeObligation } from "@/lib/invoicing/request-dates";
import { formatMoney } from "@/lib/money/format";

const currencyReview = "Check the currency and award conditions before claiming. The award and its claims cannot be compared in US dollars.";

const paramsSchema = z.object({
  invoiceId: z.string().uuid(),
});

const deleteDraftQuerySchema = z.object({
  workspaceId: z.string().uuid(),
  /** The request's `updated_at` when the planner confirmed the deletion. */
  updatedAt: z.string().datetime({ offset: true }),
});

const INVOICE_SELECT_LEGACY =
  `id, workspace_id, project_id, funding_award_id, invoice_number, consultant_name, billing_basis, status, period_start, period_end, invoice_date, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, supporting_docs_status, submitted_to, caltrans_posture, notes, created_at, updated_at, ${REQUEST_RECEIPT_COLUMNS}`;

// Keep both projections literal so the schema guard checks every selected
// column. Older rows still use caltrans_posture before the profile backfill.
const INVOICE_SELECT =
  `id, workspace_id, project_id, funding_award_id, invoice_number, consultant_name, billing_basis, status, period_start, period_end, invoice_date, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, supporting_docs_status, submitted_to, caltrans_posture, notes, created_at, updated_at, reimbursement_profile_id, reimbursement_posture, reimbursement_profile_selection, rejection_reason, resubmits_invoice_id, paid_date, over_ceiling_note, ${REQUEST_RECEIPT_COLUMNS}`;

// Read before a change, and read again when the change matched nothing.
const INVOICE_REVIEW_SCALARS =
  "id, workspace_id, project_id, funding_award_id, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, status, amount, retention_percent, retention_amount, period_start, period_end, invoice_date, due_date, updated_at";
const INVOICE_REVIEW_FIELDS = INVOICE_REVIEW_SCALARS.split(", ");
const INVOICE_REVIEW_SELECT = `${INVOICE_REVIEW_SCALARS}, ${REQUEST_RECEIPT_COLUMNS}`;

const REQUEST_CHANGED = "This request changed. Reload and try again.";

/** PostgREST's shapes for "this deployment has not applied the profile-columns migration yet". */
function looksLikePendingProfileSchema(message: string | null | undefined): boolean {
  return /could not find the .* column|column .* does not exist|schema cache/i.test(message ?? "");
}

const misplacedPaymentDate = "Enter a payment date only when marking a request paid.";

const editMoney = z.union([z.number(), z.string().trim()]);

/** The fields a draft may correct. Only the ones sent change; "" clears an optional one. */
const draftEditSchema = z
  .object({
    invoiceNumber: z.string().trim().min(1).max(120).optional(),
    consultantName: z.string().trim().max(160).optional(),
    billingBasis: z.enum(["lump_sum", "time_and_materials", "cost_plus", "milestone", "progress_payment"]).optional(),
    amount: editMoney.optional(),
    retentionPercent: editMoney.optional(),
    periodStart: optionalRequestDate,
    periodEnd: optionalRequestDate,
    invoiceDate: optionalRequestDate,
    dueDate: optionalRequestDate,
    submittedTo: z.string().trim().max(160).optional(),
    notes: z.string().trim().max(4000).optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined), { message: "An edit changes at least one field" });

const patchBillingInvoiceSchema = z
  .object({
    workspaceId: z.string().uuid(),
    awardHandoffRevisionId: z.string().uuid().optional(),
    currencyCode: z.string().regex(/^[A-Z]{3}$/).optional(),
    fundingAwardId: z.union([z.string().uuid(), z.null()]).optional(),
    reviewedLink: z.object({
      projectId: z.string().uuid().nullable(),
      fundingAwardId: z.string().uuid().nullable(),
      awardProjectId: z.string().uuid().nullable(),
    }).strict().optional(),
    status: z.enum(["draft", "internal_review", "submitted", "approved_for_payment", "paid", "rejected"]).optional(),
    /** The exact request version, including listed costs, seen before claiming or submitting. */
    reviewedAt: z.string().datetime({ offset: true }).optional(),
    /** Required with `status: "rejected"`: why the funder returned the request. */
    rejectionReason: z.string().trim().min(1).max(2000).optional(),
    /** Required with `status: "paid"`: the date the funder paid, YYYY-MM-DD. */
    paidDate: requestDate.optional(),
    /**
     * Why this request is claimed above the award's ceiling. Required only when
     * the move would take the award's claimed gross above its awarded amount
     * (KI-2026-11-16-131); saved to a dedicated worksheet field for this award.
     */
    overCeilingNote: z.string().trim().min(1).max(2000).optional(),
    overCeilingReview: z.object({
      awardId: z.string().uuid(),
      requestId: z.string().uuid(),
      gross: z.number().nonnegative(),
      ceiling: z.number().positive(),
      claimedAfter: z.number().positive(),
    }).strict().optional(),
    /** Corrections to a draft. Sent on their own, never with a status or award change. */
    edit: draftEditSchema.optional(),
    /** Required with `edit`: the request's `updated_at` when the planner opened the form. */
    editedFrom: z.string().datetime({ offset: true }).optional(),
    /** Sent on its own, on any request that is not paid or rejected. */
    supportingDocsStatus: z.enum(["pending", "partial", "complete", "accepted"]).optional(),
  })
  .refine((value) => [
    value.fundingAwardId !== undefined || value.status !== undefined,
    value.edit !== undefined,
    value.supportingDocsStatus !== undefined,
  ].filter(Boolean).length === 1, {
    message: "Send one kind of invoice change",
    path: ["fundingAwardId"],
  })
  .refine((value) => (value.edit === undefined) === (value.editedFrom === undefined), {
    message: "An edit names the version it was made from",
    path: ["editedFrom"],
  })
  .refine((value) => (value.status === "internal_review" || value.status === "submitted") === (value.reviewedAt !== undefined), {
    message: "Review the current request before moving it to internal review or submitting it",
    path: ["reviewedAt"],
  })
  .refine((value) => value.reviewedLink === undefined || value.fundingAwardId !== undefined, {
    message: "A reviewed link requires an award link or unlink",
    path: ["reviewedLink"],
  })
  .refine((value) => value.status === "rejected" || value.rejectionReason === undefined, {
    message: "A rejection reason belongs to marking a request rejected",
    path: ["rejectionReason"],
  })
  .refine((value) => value.status === "paid" || value.paidDate === undefined, {
    message: misplacedPaymentDate,
    path: ["paidDate"],
  })
  // A relink of a claimed request to another award can pass that award's
  // ceiling too, so the note may come with an award change (review 95).
  .refine((value) => value.status !== undefined || value.fundingAwardId !== undefined || value.overCeilingNote === undefined, {
    message: "A note on claiming above the ceiling belongs to a status change or an award link",
    path: ["overCeilingNote"],
  });

/** A refusal from the database's request rules (20261117000100), answered as the planner's mistake. */
class InvoiceUpdateRefusedError extends Error {
  constructor(message: string, readonly status: 409 | 422, readonly code?: "over_award_ceiling" | "duplicate_invoice_number") {
    super(message);
    this.name = "InvoiceUpdateRefusedError";
  }
}

/**
 * The update changed nothing — carried out of the update body as its own error
 * so the handler can tell it apart from a database failure. It has to travel as
 * a throw rather than a return value because the update runs inside
 * `withAssistantActionAudit`, which records a *failed* execution only when the
 * body throws, and a patch that saved nothing is not a successful action.
 */
class InvoiceUpdateMatchedNoRowsError extends Error {
  constructor() {
    super("billing_invoice_update_matched_no_rows");
    this.name = "InvoiceUpdateMatchedNoRowsError";
  }
}

type RouteContext = {
  params: Promise<{ invoiceId: string }>;
};

/** The signed-in owner or admin of the workspace, or the refusal to answer with. */
async function authorizeInvoiceWrite(
  supabase: Awaited<ReturnType<typeof createClient>>,
  audit: ReturnType<typeof createApiAuditLogger>,
  workspaceId: string
) {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    audit.warn("unauthorized", { workspaceId });
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const { data: membership, error: membershipError } = await supabase
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (membershipError || !membership) {
    audit.warn("workspace_membership_missing", {
      workspaceId,
      userId: user.id,
      message: membershipError?.message ?? null,
    });
    return { response: NextResponse.json({ error: "Workspace access not found" }, { status: 403 }) };
  }

  if (!canAccessWorkspaceAction("invoices.write", membership.role)) {
    audit.warn("forbidden", { workspaceId, userId: user.id, role: membership.role });
    return { response: NextResponse.json({ error: "Owner or admin role required for invoice writes" }, { status: 403 }) };
  }

  return { user };
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("billing.invoices.patch", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);
    if (!parsedParams.success) {
      audit.warn("params_validation_failed", { issues: parsedParams.error.issues });
      return NextResponse.json({ error: "Invalid invoice id" }, { status: 400 });
    }

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);

    if (!payloadBody.ok) return payloadBody.response;

    const payload = payloadBody.data;
    const executionSource = readAssistantExecutionSource(request);
    const scopeRefusal = refuseOutOfScopeAgentRequest({
      executionSource,
      body: payload,
      allowedKeys: ["workspaceId", "fundingAwardId"],
      actionKind: "link_billing_invoice_funding_award",
    });
    if (scopeRefusal) {
      return NextResponse.json({ error: scopeRefusal.error, details: scopeRefusal.details }, { status: 400 });
    }

    const parsed = patchBillingInvoiceSchema.safeParse(payload);
    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      const paymentDateIssue = parsed.error.issues.find((issue) => issue.path[0] === "paidDate");
      if (paymentDateIssue) {
        const error = paymentDateIssue.message === misplacedPaymentDate
          ? misplacedPaymentDate
          : "Use a valid payment date.";
        return NextResponse.json({ error }, { status: 400 });
      }
      return NextResponse.json(refusedInvoice(parsed.error.issues), { status: 400 });
    }
    if (parsed.data.status === "rejected" && !parsed.data.rejectionReason) {
      return NextResponse.json({ error: "Marking a request rejected needs the reason the funder gave." }, { status: 400 });
    }
    if (parsed.data.status === "paid" && !parsed.data.paidDate) {
      return NextResponse.json({ error: "Marking a request paid needs the payment date." }, { status: 400 });
    }

    if (executionSource !== "manual" && !parsed.data.fundingAwardId) {
      return NextResponse.json({ error: "Planner Agent approval can link a funding award, not remove one." }, { status: 403 });
    }

    const supabase = await createClient();
    const authorization = await authorizeInvoiceWrite(supabase, audit, parsed.data.workspaceId);
    if (authorization.response) return authorization.response;
    const { user } = authorization;

    const { data: invoice, error: invoiceError } = await supabase
      .from("billing_invoice_records")
      .select(INVOICE_REVIEW_SELECT)
      .eq("id", parsedParams.data.invoiceId)
      .single();

    if (invoiceError || !invoice || invoice.workspace_id !== parsed.data.workspaceId) {
      audit.warn("invoice_workspace_mismatch", {
        invoiceId: parsedParams.data.invoiceId,
        workspaceId: parsed.data.workspaceId,
        message: invoiceError?.message ?? null,
      });
      return NextResponse.json({ error: "Invoice is not available in the requested workspace" }, { status: 404 });
    }

    if (!hasValidReceiptHistories([invoice])) {
      audit.warn("billing_invoice_receipts_read_incomplete", { invoiceId: invoice.id });
      return NextResponse.json({ error: "The deposit history could not be verified. Nothing was changed. Try again." }, { status: 503 });
    }

    const { edit, editedFrom, reviewedAt, supportingDocsStatus } = parsed.data;
    const expectedVersion = editedFrom ?? reviewedAt;
    if (reviewedAt && invoice.updated_at !== reviewedAt) return NextResponse.json({ error: REQUEST_CHANGED }, { status: 409 });
    if (supportingDocsStatus && ["paid", "rejected"].includes(invoice.status)) {
      return NextResponse.json({ error: `The document status of a ${invoice.status} request cannot change.` }, { status: 409 });
    }

    // The database fixes the money once a request leaves draft (20261117000100).
    // The other fields print on what the funder was sent, so they wait for the
    // same correction: reject and resubmit.
    let draftEdit: Record<string, unknown> | undefined;
    let editWarnings: RequestDateWarning[] = [];
    if (edit) {
      if (invoice.status !== "draft") {
        return NextResponse.json(
          { error: "Only a draft can be edited. A submitted request is corrected by marking it rejected and resubmitting it." },
          { status: 409 }
        );
      }
      if (invoice.updated_at !== editedFrom) return NextResponse.json({ error: REQUEST_CHANGED }, { status: 409 });

      const periodStart = edit.periodStart === undefined ? invoice.period_start : edit.periodStart || null;
      const periodEnd = edit.periodEnd === undefined ? invoice.period_end : edit.periodEnd || null;
      const invoiceDate = edit.invoiceDate === undefined ? invoice.invoice_date : edit.invoiceDate || null;
      const dueDate = edit.dueDate === undefined ? invoice.due_date : edit.dueDate || null;
      // A due date saved before its invoice date does not hold back the other fields.
      const datesEntered = edit.invoiceDate !== undefined || edit.dueDate !== undefined;
      const dateOrderProblem = invoiceDateOrderProblem({ periodStart, periodEnd, ...(datesEntered ? { invoiceDate, dueDate } : {}) });
      if (dateOrderProblem) return NextResponse.json({ error: dateOrderProblem }, { status: 422 });

      let money: Record<string, unknown> = {};
      if (edit.amount !== undefined || edit.retentionPercent !== undefined) {
        const retentionPercent = edit.retentionPercent ?? invoice.retention_percent;
        try {
          const exact = exactInvoiceAmounts(edit.amount ?? invoice.amount, retentionPercent);
          money = {
            amount: exact.amount,
            retention_percent: retentionPercent,
            retention_amount: exact.retentionAmount,
            net_amount: exact.netAmount,
          };
        } catch (moneyError) {
          return NextResponse.json({ error: moneyError instanceof Error ? moneyError.message : "Check the amount and retention." }, { status: 422 });
        }
        if (Number(money.amount) <= 0) return NextResponse.json({ error: "Give a gross amount above zero." }, { status: 400 });
      }

      if (invoice.funding_award_id) {
        const { data: award, error: awardError } = await supabase
          .from("funding_awards")
          .select("id, obligated_on")
          .eq("id", invoice.funding_award_id)
          .single();
        if (awardError || !award) {
          audit.warn("edit_award_read_failed", { invoiceId: invoice.id, message: awardError?.message ?? null });
          return NextResponse.json({ error: "The award could not be read, so nothing was saved. Try again." }, { status: 503 });
        }
        editWarnings = requestCostsBeforeObligation({
          obligatedOn: award.obligated_on,
          periodStart,
          invoiceDate,
        });
      }

      const cleared = (value: string | undefined) => (value === undefined ? undefined : value || null);
      draftEdit = {
        ...money,
        invoice_number: edit.invoiceNumber,
        consultant_name: cleared(edit.consultantName),
        billing_basis: edit.billingBasis,
        period_start: cleared(edit.periodStart),
        period_end: cleared(edit.periodEnd),
        invoice_date: cleared(edit.invoiceDate),
        due_date: cleared(edit.dueDate),
        submitted_to: cleared(edit.submittedTo),
        notes: cleared(edit.notes),
      };
    }

    // KI-2026-11-17-011: unlinking or moving an approved or paid request would
    // change both awards' paid coverage after the fact. Refused here for every
    // caller of this route. The database does not hold this rule yet.
    if (
      parsed.data.fundingAwardId !== undefined &&
      parsed.data.fundingAwardId !== invoice.funding_award_id &&
      invoiceAwardLinkIsFixed(invoice.status, invoice.funding_award_id)
    ) {
      audit.warn("fixed_award_link_refused", {
        invoiceId: invoice.id,
        workspaceId: parsed.data.workspaceId,
        userId: user.id,
        status: invoice.status,
      });
      return NextResponse.json({ error: fixedAwardLinkMessage(invoice.status) }, { status: 409 });
    }

    const reviewedLink = parsed.data.reviewedLink;
    const staleLinkResponse = () => NextResponse.json(
      { error: "The request or award link has changed. Review the current project and award before saving." },
      { status: 409 }
    );
    if (reviewedLink && (
      reviewedLink.projectId !== invoice.project_id ||
      reviewedLink.fundingAwardId !== invoice.funding_award_id ||
      (parsed.data.fundingAwardId === null && reviewedLink.awardProjectId !== null)
    )) return staleLinkResponse();
    // Supplied version terms must never silently become an ordinary link or unlink.
    const hasReviewedTerms = parsed.data.awardHandoffRevisionId !== undefined || parsed.data.currencyCode !== undefined;
    if (parsed.data.fundingAwardId === null && hasReviewedTerms) return staleLinkResponse();

    if (invoice.award_handoff_revision_id && executionSource !== "manual") return NextResponse.json({error:"Managed reimbursement writes require a manual operation."},{status:403});
    // Approval covers a first link only. A saved link or a new project needs manual review.
    if (executionSource !== "manual" && (
      invoice.funding_award_id !== null || !invoice.project_id || !isActiveInvoiceStatus(invoice.status)
    )) return staleLinkResponse();
    const markingPaid = parsed.data.status === "paid";
    if (markingPaid && parsed.data.paidDate) {
      const futurePayment = await refuseFutureDate(supabase, invoice.workspace_id, [parsed.data.paidDate], "payment date");
      if (futurePayment) return futurePayment;
      if (invoice.invoice_date != null && !requestDate.safeParse(invoice.invoice_date).success) {
        return NextResponse.json({ error: "Check the recorded invoice date before marking this request paid." }, { status: 422 });
      }
      if (invoice.invoice_date && parsed.data.paidDate < invoice.invoice_date) {
        return NextResponse.json({ error: "The payment date cannot be before the invoice date." }, { status: 422 });
      }
    }
    let handoffBinding: {award_handoff_revision_id:string;currency_code:string} | undefined;
    let effectiveProjectId = invoice.project_id ?? null;
    let effectiveFundingAwardId: string | null =
      parsed.data.fundingAwardId === undefined ? invoice.funding_award_id ?? null : parsed.data.fundingAwardId;

    if (parsed.data.fundingAwardId) {
      const { data: fundingAward, error: fundingAwardError } = await supabase
        .from("funding_awards")
        .select(`id, workspace_id, project_id, latest_handoff_revision_id, current_handoff_revision_id, currency_code, spending_status, ${CURRENT_TERMS_SELECT}`)
        .eq("id", parsed.data.fundingAwardId)
        .single();

      if (fundingAwardError || !fundingAward || fundingAward.workspace_id !== parsed.data.workspaceId) {
        audit.warn("funding_award_workspace_mismatch", {
          workspaceId: parsed.data.workspaceId,
          fundingAwardId: parsed.data.fundingAwardId,
          message: fundingAwardError?.message ?? null,
        });
        if (reviewedLink) return staleLinkResponse();
        return NextResponse.json({ error: "Funding award is not available in the requested workspace" }, { status: 400 });
      }

      // A request already on a rescinded award keeps its link; no other may be moved there.
      const refusal = invoice.funding_award_id === fundingAward.id ? null : requestOnAwardRefusal(fundingAward);
      if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });

      if (reviewedLink && reviewedLink.awardProjectId !== fundingAward.project_id) return staleLinkResponse();
      // An older form also sent the stored currency for ordinary awards without a revision.
      const previousFormCurrency = !reviewedLink && parsed.data.awardHandoffRevisionId === undefined &&
        parsed.data.currencyCode !== undefined && parsed.data.currencyCode === fundingAward.currency_code &&
        fundingAward.latest_handoff_revision_id === null && fundingAward.current_handoff_revision_id === null;
      if (hasReviewedTerms && !previousFormCurrency && (!fundingAward.latest_handoff_revision_id ||
          !fundingAward.current_handoff_revision_id ||
          parsed.data.awardHandoffRevisionId !== fundingAward.current_handoff_revision_id ||
          parsed.data.currencyCode !== fundingAward.currency_code)) return staleLinkResponse();

      if (effectiveProjectId && fundingAward.project_id && effectiveProjectId !== fundingAward.project_id) {
        if (reviewedLink) return staleLinkResponse();
        return NextResponse.json({ error: "Funding award must match the linked invoice project" }, { status: 400 });
      }

      effectiveProjectId = effectiveProjectId ?? fundingAward.project_id ?? null;
      if (fundingAward.latest_handoff_revision_id && invoice.funding_award_id !== fundingAward.id) {
        if (executionSource !== "manual") return NextResponse.json({error:"Managed award binding has no registered agent action."},{status:403});
        if (!fundingAward.current_handoff_revision_id || parsed.data.awardHandoffRevisionId !== fundingAward.current_handoff_revision_id || parsed.data.currencyCode !== fundingAward.currency_code) return NextResponse.json({error:"Review current award terms before binding this invoice."},{status:409});
        if (invoice.request_receipts?.length) {
          return NextResponse.json({ error: "A request with deposit history cannot be linked to award conditions." }, { status: 409 });
        }
        handoffBinding={award_handoff_revision_id:fundingAward.current_handoff_revision_id,currency_code:fundingAward.currency_code};
      }
      if (executionSource !== "manual" && (
        fundingAward.project_id !== invoice.project_id ||
        fundingAward.current_handoff_revision_id !== null || fundingAward.latest_handoff_revision_id !== null ||
        !["active", "not_started", "delayed"].includes(fundingAward.spending_status ?? "")
      )) return staleLinkResponse();
      effectiveFundingAwardId = fundingAward.id;
    }

    // KI-2026-11-16-131: a move that newly counts this request as claimed on an
    // award (into a claimed status, or a claimed request linked to a new award)
    // is refused when it would take the award's claimed gross above its
    // ceiling, unless the planner says why. Managed awards keep their own
    // version-bound ledger and are not checked here.
    const nextStatus = parsed.data.status ?? invoice.status ?? "draft";
    const newlyClaimedOnAward =
      Boolean(effectiveFundingAwardId) &&
      isClaimedInvoiceStatus(nextStatus) &&
      (!isClaimedInvoiceStatus(invoice.status ?? "") || invoice.funding_award_id !== effectiveFundingAwardId);
    let exception: { over_ceiling_input: AwardCeilingReview & { note: string } } | undefined;
    if (newlyClaimedOnAward && effectiveFundingAwardId) {
      const { data: ceilingAward, error: ceilingAwardError } = await supabase
        .from("funding_awards")
        .select("id, awarded_amount, latest_handoff_revision_id, current_handoff_revision_id, currency_code")
        .eq("id", effectiveFundingAwardId)
        .eq("workspace_id", invoice.workspace_id)
        .single();
      if (ceilingAwardError || !ceilingAward) {
        audit.warn("award_ceiling_read_failed", { invoiceId: invoice.id, message: ceilingAwardError?.message ?? null });
        return NextResponse.json({ error: "The award could not be read to check its ceiling. Try again." }, { status: 503 });
      }
      if (!ceilingAward.latest_handoff_revision_id) {
        const awardInvoices = await supabase
          .from("billing_invoice_records")
          .select(`id, status, amount, retention_percent, retention_amount, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" })
          .eq("funding_award_id", effectiveFundingAwardId)
          .eq("workspace_id", invoice.workspace_id)
          .limit(1000);
        if (awardInvoices.error || !Array.isArray(awardInvoices.data) || awardInvoices.count !== awardInvoices.data.length ||
          !hasValidReceiptHistories(awardInvoices.data)) {
          audit.warn("award_ceiling_claims_read_incomplete", {
            invoiceId: invoice.id,
            count: awardInvoices.count ?? null,
            loaded: (awardInvoices.data ?? []).length,
            message: awardInvoices.error?.message ?? null,
          });
          return NextResponse.json(
            { error: "The award's other requests could not all be read, so its ceiling was not checked. Try again." },
            { status: 503 }
          );
        }
        const over = checkClaimAgainstAwardCeiling({
          award: ceilingAward,
          invoice,
          otherInvoices: awardInvoices.data,
        });
        if (over === "incompatible") return NextResponse.json({ error: currencyReview }, { status: 422 });
        const review: AwardCeilingReview | null = over && {
          awardId: effectiveFundingAwardId,
          requestId: invoice.id,
          gross: Number(invoice.amount),
          ceiling: over.ceiling,
          claimedAfter: over.claimedAfter,
        };
        if (over && !parsed.data.overCeilingNote) {
          audit.warn("award_ceiling_exceeded", { invoiceId: invoice.id, fundingAwardId: effectiveFundingAwardId, ...over });
          return NextResponse.json(
            {
              error: `This would bring claims on the award to ${formatMoney(over.claimedAfter, { precision: "cents" })}, ${formatMoney(over.excess, { precision: "cents" })} above its ${formatMoney(over.ceiling, { precision: "cents" })} ceiling. Add a note saying why to claim above the award.`,
              code: "over_award_ceiling",
              overCeiling: over,
              overCeilingReview: review,
            },
            { status: 422 }
          );
        }
        const seen = parsed.data.overCeilingReview;
        if (review && seen && parsed.data.overCeilingNote &&
            seen.awardId === review.awardId && seen.requestId === review.requestId &&
            seen.gross === review.gross && seen.ceiling === review.ceiling && seen.claimedAfter === review.claimedAfter) {
          exception = { over_ceiling_input: { ...review, note: parsed.data.overCeilingNote } };
        }
      }
    }

    if ((parsed.data.overCeilingNote || parsed.data.overCeilingReview) && !exception) {
      return NextResponse.json(
        { error: "The request or the award has changed. Review the current claim before recording an explanation." },
        { status: 409 }
      );
    }

    const runUpdate = async () => {
      const updatePayload = draftEdit ?? (supportingDocsStatus ? { supporting_docs_status: supportingDocsStatus } : {
        ...exception,
        ...handoffBinding,
        project_id: effectiveProjectId,
        funding_award_id: effectiveFundingAwardId,
        status: parsed.data.status ?? undefined,
        rejection_reason: parsed.data.rejectionReason ?? undefined,
        paid_date: parsed.data.paidDate ?? undefined,
      });
      // Both projections must compare the same invoice fields and confirm a
      // single changed row. A concurrent date edit also invalidates the review.
      const guardedUpdate = async (columns: typeof INVOICE_SELECT | typeof INVOICE_SELECT_LEGACY) => {
        const result = await supabase.from("billing_invoice_records").update(updatePayload)
          .eq("id", invoice.id)
          .filter("project_id", invoice.project_id == null ? "is" : "eq", invoice.project_id ?? null)
          .filter("funding_award_id", invoice.funding_award_id == null ? "is" : "eq", invoice.funding_award_id ?? null)
          .filter("status", invoice.status == null ? "is" : "eq", invoice.status ?? null)
          .filter("workspace_id", invoice.workspace_id == null ? "is" : "eq", invoice.workspace_id ?? null)
          .filter("amount", invoice.amount == null ? "is" : "eq", invoice.amount ?? null)
          .filter("invoice_date", invoice.invoice_date == null ? "is" : "eq", invoice.invoice_date ?? null)
          // A concurrent cost replacement can leave the gross and all other fields unchanged.
          .match(expectedVersion ? { updated_at: expectedVersion } : {})
          .select(columns)
          .single();
        if (writeMatchedNoRows(result)) {
          if (exception || markingPaid || reviewedLink) {
            throw new InvoiceUpdateRefusedError(
              "The reviewed request no longer matches or cannot be updated. Reload the request and check the award before trying again.",
              409
            );
          }
          // KI-2026-12-24-001: someone else's change is a conflict to reload,
          // not a server fault. An unchanged row means the database refused it.
          const now = await supabase.from("billing_invoice_records").select(INVOICE_REVIEW_SELECT).eq("id", invoice.id).single();
          const before: Record<string, unknown> = invoice;
          const after: Record<string, unknown> | null = now.data;
          if (isNoRowsMatchedError(now.error) || (after && INVOICE_REVIEW_FIELDS.some((key) => before[key] !== after[key]))) {
            throw new InvoiceUpdateRefusedError(REQUEST_CHANGED, 409);
          }
          throw new InvoiceUpdateMatchedNoRowsError();
        }
        return result;
      };
      let { data, error } = await guardedUpdate(INVOICE_SELECT);
      if (error && looksLikePendingProfileSchema(error.message)) {
        if (markingPaid) throw new InvoiceUpdateRefusedError("The payment could not be saved. Check the installed database version.", 409);
        // Never retry an exception against a schema that may lack its custody rules.
        if (exception) throw new InvoiceUpdateRefusedError("The award explanation could not be saved. Check the installed database version.", 409);
        ({ data, error } = await guardedUpdate(INVOICE_SELECT_LEGACY));
      }
      if (error?.code === "23514" && error.hint === "ceiling_review_changed") {
        throw new InvoiceUpdateRefusedError(error.message, 409);
      }
      if (error?.code === "23514" && error.hint === "over_award_ceiling") {
        throw new InvoiceUpdateRefusedError("Claims changed while you were saving. Nothing was saved. Try the action again to review the current figures.", 422, "over_award_ceiling");
      }
      if (error?.code === "23514") {
        audit.warn("billing_invoice_update_check_refused", { invoiceId: invoice.id, message: error.message });
        throw new InvoiceUpdateRefusedError(saveFailureDetails(error), 422);
      }
      if (error?.code === "23505") {
        throw new InvoiceUpdateRefusedError("Another request on that award already uses this number.", 409, "duplicate_invoice_number");
      }
      if (isWriteFailure(error)) {
        throw new Error(error?.message ?? "billing_invoice_update_failed");
      }
      return data;
    };

    const shouldAuditAsLink = parsed.data.fundingAwardId !== undefined;
    const shouldVerifyAssistantLink = parsed.data.fundingAwardId !== undefined && parsed.data.fundingAwardId !== null;
    const serviceSupabase = shouldAuditAsLink ? createServiceRoleClient() : null;
    let approval: AssistantApprovalVerification | null = null;
    if (shouldVerifyAssistantLink && serviceSupabase) {
      try {
        approval = await verifyAssistantActionApproval({
          request,
          serviceSupabase,
          userId: user.id,
          workspaceId: parsed.data.workspaceId,
          action: {
            kind: "link_billing_invoice_funding_award",
            workspaceId: parsed.data.workspaceId,
            invoiceId: invoice.id,
            fundingAwardId: parsed.data.fundingAwardId!,
          },
        });
      } catch (approvalError) {
        return NextResponse.json(
          { error: approvalError instanceof Error ? approvalError.message : "Planner Agent approval failed" },
          { status: 403 }
        );
      }
    }

    let updatedInvoice;
    try {
      updatedInvoice = shouldAuditAsLink
        ? await withAssistantActionAudit(
            serviceSupabase!,
            {
              actionKind: "link_billing_invoice_funding_award",
              workspaceId: parsed.data.workspaceId,
              userId: user.id,
              ...(approval ? assistantActionAuditIdentity(approval) : {}),
              inputSummary: {
                invoiceId: invoice.id,
                fundingAwardId: parsed.data.fundingAwardId,
              },
            },
            runUpdate
          )
        : await runUpdate();
    } catch (updateErr) {
      if (updateErr instanceof InvoiceUpdateRefusedError) {
        audit.warn("billing_invoice_update_refused", { invoiceId: invoice.id, message: updateErr.message });
        return NextResponse.json({ error: updateErr.message, code: updateErr.code }, { status: updateErr.status });
      }
      if (updateErr instanceof InvoiceUpdateMatchedNoRowsError) {
        // The invoice row was read back through the caller's own client above
        // and cleared the membership and role checks, so an update that changes
        // nothing is the database refusing a write the application had allowed.
        audit.error("billing_invoice_update_matched_no_rows", {
          invoiceId: invoice.id,
          workspaceId: parsed.data.workspaceId,
          userId: user.id,
        });
        return noRowsMatchedResponse({ subject: "invoice", targetWasVerified: true });
      }

      audit.error("billing_invoice_update_failed", {
        invoiceId: invoice.id,
        workspaceId: parsed.data.workspaceId,
        userId: user.id,
        message: updateErr instanceof Error ? updateErr.message : String(updateErr),
      });
      return NextResponse.json({ error: "Failed to update invoice record" }, { status: 500 });
    }

    audit.info("billing_invoice_updated", {
      invoiceId: invoice.id,
      workspaceId: parsed.data.workspaceId,
      userId: user.id,
      ...(edit ? { editedFields: Object.keys(edit) } : {}),
      ...(supportingDocsStatus ? { supportingDocsStatus } : {}),
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ invoice: updatedInvoice, ...(editWarnings.length ? { warnings: editWarnings } : {}) });
  } catch (error) {
    audit.error("billing_invoice_patch_unhandled_error", {
      error,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ error: "Unexpected error while updating invoice record" }, { status: 500 });
  }
}

/**
 * Remove a draft that will never be sent. The table has no delete policy, so
 * the service role deletes after the checks here, and the filters repeat them:
 * a request that left draft, or changed since the planner read it, stays. The
 * database also refuses while the award is closed (20261212022752). The service
 * role skips the membership rules, and a role change does not touch the draft's
 * timestamp, so the caller's role is read again immediately before the delete.
 * Only a database command that locks that membership closes the instant between.
 */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("billing.invoices.delete", request);

  try {
    const parsedParams = paramsSchema.safeParse(await context.params);
    const parsed = deleteDraftQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams.entries()));
    if (!parsedParams.success || !parsed.success) {
      audit.warn("validation_failed", { issues: parsedParams.error?.issues ?? parsed.error?.issues });
      return NextResponse.json({ error: "Invalid invoice delete query" }, { status: 400 });
    }
    if (readAssistantExecutionSource(request) !== "manual") {
      return NextResponse.json({ error: "The Planner Agent cannot delete a reimbursement request." }, { status: 403 });
    }

    const { invoiceId } = parsedParams.data;
    const { workspaceId, updatedAt } = parsed.data;
    const supabase = await createClient();
    const authorization = await authorizeInvoiceWrite(supabase, audit, workspaceId);
    if (authorization.response) return authorization.response;
    const { user } = authorization;

    const { data: invoice, error: invoiceError } = await supabase
      .from("billing_invoice_records")
      .select(INVOICE_REVIEW_SELECT)
      .eq("id", invoiceId)
      .single();
    if (invoiceError && !isNoRowsMatchedError(invoiceError)) {
      audit.error("billing_invoice_delete_read_failed", { invoiceId, workspaceId, message: invoiceError.message });
      return NextResponse.json({ error: "The request could not be read, so nothing was deleted. Try again." }, { status: 503 });
    }
    if (!invoice || invoice.workspace_id !== workspaceId) {
      audit.warn("invoice_workspace_mismatch", { invoiceId, workspaceId });
      return NextResponse.json({ error: "Invoice is not available in the requested workspace" }, { status: 404 });
    }
    if (invoice.status !== "draft") {
      return NextResponse.json({ error: "Only a draft can be deleted. This request has left draft." }, { status: 409 });
    }

    const stillAllowed = await authorizeInvoiceWrite(supabase, audit, workspaceId);
    if (stillAllowed.response) return stillAllowed.response;

    const { data: deleted, error } = await createServiceRoleClient()
      .from("billing_invoice_records")
      .delete()
      .eq("id", invoiceId)
      .eq("workspace_id", workspaceId)
      .eq("status", "draft")
      .eq("updated_at", updatedAt)
      .select(`id, project_id, funding_award_id, invoice_number, amount, retention_amount, net_amount, invoice_date, period_start, period_end, resubmits_invoice_id, created_at, ${REQUEST_RECEIPT_COLUMNS}`)
      .maybeSingle();
    if (error?.code === "23514") {
      audit.warn("billing_invoice_delete_refused", { invoiceId, workspaceId, message: error.message });
      return NextResponse.json({ error: "This award is closed. Reopen it before deleting the draft." }, { status: 409 });
    }
    if (error) {
      audit.error("billing_invoice_delete_failed", { invoiceId, workspaceId, userId: user.id, message: error.message });
      return NextResponse.json({ error: "The draft was not deleted. Try again." }, { status: 500 });
    }
    if (!deleted) return NextResponse.json({ error: REQUEST_CHANGED }, { status: 409 });

    // The row is gone, so the audit record keeps what it held.
    audit.info("billing_invoice_draft_deleted", { invoiceId, workspaceId, userId: user.id, deleted });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    audit.error("billing_invoice_delete_unhandled_error", { error });
    return NextResponse.json({ error: "Unexpected error while deleting the draft" }, { status: 500 });
  }
}
