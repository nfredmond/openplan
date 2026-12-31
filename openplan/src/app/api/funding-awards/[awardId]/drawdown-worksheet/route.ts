import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BILLING_INVOICE_STATUSES } from "@/lib/invoicing/invoice-records";
import { hasValidReceiptHistories } from "@/lib/invoicing/request-receipt-history";
import { readRequestCosts } from "@/lib/invoicing/request-costs-server";
import { requestDate } from "@/lib/invoicing/request-date-schema";
import { requestsBeforeObligationNotice } from "@/lib/invoicing/request-dates";
import {
  DRAWDOWN_INVOICE_COLUMNS,
  buildAwardDrawdownLedger,
  toDrawdownInvoiceRead,
  type DrawdownAwardLike,
  type DrawdownInvoiceLike,
} from "@/lib/invoicing/drawdown-ledger";
import {
  buildReimbursementWorksheetHtml,
  summarizeWorksheetCostEntries,
  WORKSHEET_DOCUMENT_TITLE,
  buildWorksheetFooterLabel,
} from "@/lib/invoicing/reimbursement-worksheet";
import {
  INTERIM_DEFAULT_RATIONALE,
  resolveReimbursementProfile,
} from "@/lib/invoicing/reimbursement-profile-binding";
import { awardTermsSchema, exactAmountSchema } from "@/lib/grants/award-handoff";
import { moneyCents } from "@/lib/money/optional-amount";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProjectAccess } from "@/lib/programs/api";
import { renderReportPdf } from "@/lib/reports/pdf";
import { createClient } from "@/lib/supabase/server";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { calendarDayOf, loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { parseWorkspaceHomeGeography, resolveJurisdiction } from "@/lib/workspaces/home-geography";

/**
 * GET the reimbursement worksheet for one funding award, as a PDF.
 *
 * Generated on demand and never stored: the award row, its linked invoice
 * records and the project's cost ledger stay the single source of truth, so
 * every download reflects them as they are rather than as they were when
 * somebody last pressed a button.
 *
 * WHAT THIS ROUTE MAY NOT DO. It composes; it does not compute. Every money
 * figure on the packet is produced by `buildAwardDrawdownLedger` from rows read
 * here, and the document builder is handed the ledger rather than the rows —
 * so neither this route nor the document can arrive at a second answer for what
 * this award has claimed. The only arithmetic reachable from here that the
 * ledger does not own is the period cost total, which lives in one exported,
 * fixture-pinned function in the worksheet module.
 *
 * READ FAILURE IS NEVER A ZERO PACKET. If the invoice read fails, this refuses
 * with an error rather than rendering a worksheet showing $0 claimed against a
 * $250,000 award — a document that reads as an urgent, actionable fact and is a
 * database error. The cost ledger is different in kind: it is detail, not the
 * award position, so a failed cost read renders the packet WITH its failure
 * disclosed on the page, rather than blocking the deliverable.
 */

const paramsSchema = z.object({
  awardId: z.string().uuid(),
});

const querySchema = z.object({
  workspaceId: z.string().uuid(),
  periodStart: requestDate.optional(),
  periodEnd: requestDate.optional(),
});

type RouteContext = {
  params: Promise<{ awardId: string }>;
};

const AWARD_SELECT = "id, workspace_id, project_id, title, awarded_amount, match_amount, match_posture, latest_handoff_revision_id, current_handoff_revision_id, currency_code, obligated_on, spending_status, closure_basis, closed_at, closure_note, closure_released_amount";

type AwardRow = DrawdownAwardLike & {
  id: string;
  workspace_id: string;
  project_id: string;
  title: string | null;
  obligated_on?: string | null;
  spending_status?: string | null;
  closure_basis?: string | null;
  closed_at?: string | null;
  closure_note?: string | null;
  closure_released_amount?: number | string | null;
};

/** The award title as a safe download filename: `reimbursement-worksheet-corridor-study.pdf`. */
function worksheetFilename(title: string | null): string {
  const slug = (title ?? "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
  return `reimbursement-worksheet-${slug || "award"}.pdf`;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-awards.drawdown_worksheet", request);
  const startedAt = Date.now();

  try {
    const parsedParams = paramsSchema.safeParse(await context.params);
    if (!parsedParams.success) {
      audit.warn("params_validation_failed", { issues: parsedParams.error.issues });
      return NextResponse.json({ error: "Invalid award identifier" }, { status: 400 });
    }

    const url = new URL(request.url);
    const parsedQuery = querySchema.safeParse({
      workspaceId: url.searchParams.get("workspaceId") ?? undefined,
      periodStart: url.searchParams.get("periodStart") ?? undefined,
      periodEnd: url.searchParams.get("periodEnd") ?? undefined,
    });

    if (!parsedQuery.success) {
      audit.warn("query_validation_failed", { issues: parsedQuery.error.issues });
      return NextResponse.json({ error: "Invalid worksheet request" }, { status: 400 });
    }

    const { workspaceId, periodStart, periodEnd } = parsedQuery.data;

    if (periodStart && periodEnd && periodStart > periodEnd) {
      return NextResponse.json({ error: "Period start must not fall after period end" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", { durationMs: Date.now() - startedAt });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: awardData, error: awardError } = await supabase
      .from("funding_awards")
      .select(AWARD_SELECT)
      .eq("id", parsedParams.data.awardId)
      .maybeSingle();

    if (awardError) {
      audit.error("funding_award_load_failed", {
        awardId: parsedParams.data.awardId,
        message: awardError.message,
      });
      return NextResponse.json({ error: "Failed to load funding award" }, { status: 500 });
    }

    // The select string is not schema-checked (Supabase clients here are
    // deliberately untyped), so the row is cast once, where it enters typed code.
    const award = awardData as unknown as AwardRow | null;

    if (!award) {
      return NextResponse.json({ error: "Funding award not found" }, { status: 404 });
    }

    // The caller names the workspace it believes it is in. A mismatch answers
    // "not found" rather than "wrong workspace": which awards exist in another
    // workspace is not this caller's business.
    if (award.id !== parsedParams.data.awardId || award.workspace_id !== workspaceId) {
      audit.warn("workspace_mismatch", { awardId: award.id, requestedWorkspaceId: workspaceId });
      return NextResponse.json({ error: "Funding award not found" }, { status: 404 });
    }

    const access = await loadProjectAccess(supabase, award.project_id, user.id, "programs.read");
    if (access.error) {
      audit.error("funding_award_project_access_failed", {
        awardId: award.id,
        projectId: award.project_id,
        message: access.error.message,
      });
      return NextResponse.json({ error: "Failed to verify project access" }, { status: 500 });
    }

    if (!access.project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (!access.membership || !access.allowed || access.project.id !== award.project_id ||
        access.project.workspace_id !== award.workspace_id || access.membership.workspace_id !== award.workspace_id) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const assemblyNotices: string[] = [];
    let rescinded = false;

    // Some older installations lack the payment date. A missing date column
    // never permits dropping the rejection, resubmission or ceiling evidence.
    type InvoiceQueryResult = { count:number|null; data: unknown[] | null; error: { message?: string | null } | null };

    const readInvoices = (columns: string) =>
      supabase
        .from("billing_invoice_records")
        .select(`${columns}, updated_at, workspace_id, project_id`,{count:"exact"})
        .eq("funding_award_id", award.id)
        .eq("workspace_id", award.workspace_id)
        // Include older award-linked invoices without a project. Check conflicts below.
        // Read the full award register. Period selection belongs to the renderer.
        .order("invoice_date", { ascending: true }) as unknown as Promise<InvoiceQueryResult>;

    let invoiceResult = await readInvoices(DRAWDOWN_INVOICE_COLUMNS);
    let paidDateSelected = true;

    if (invoiceResult.error && looksLikePendingSchema(invoiceResult.error.message ?? "") &&
        /\bpaid_date\b/i.test(invoiceResult.error.message ?? "")) {
      // Retain over_ceiling_note on fallback: unavailable evidence must not become a complete packet.
      const retry = await readInvoices(DRAWDOWN_INVOICE_COLUMNS.replace(", paid_date", ""));

      if (!retry.error) {
        invoiceResult = retry;
        paidDateSelected = false;
        assemblyNotices.push(
          "Payment dates are unavailable on this installation. Paid status is shown without a payment date."
        );
      }
    }

    if (!invoiceResult.error) {
      const identity = z.object({
        id: z.string().uuid(), workspace_id: z.literal(award.workspace_id), funding_award_id: z.literal(award.id),
        project_id: z.literal(award.project_id).nullable(),
      });
      const rows = z.array(identity).safeParse(invoiceResult.data);
      if (!rows.success || !invoiceResult.data || invoiceResult.count !== rows.data.length ||
          !hasValidReceiptHistories(invoiceResult.data, { paidDateSelected }) ||
          new Set(rows.data.map((row) => row.id)).size !== rows.data.length) {
        return NextResponse.json({ error: "Complete invoice set unavailable. No partial worksheet total is accepted." }, { status: 503 });
      }
      if (!award.latest_handoff_revision_id && !award.current_handoff_revision_id) {
        // The ordinary ledger cannot classify unknown statuses or assign a value to missing money.
        const amounts = z.array(z.object({ status: z.enum(BILLING_INVOICE_STATUSES), amount: exactAmountSchema }));
        if (!amounts.safeParse(invoiceResult.data).success) {
          return NextResponse.json({ error: "Invoice status or amount unavailable. No partial worksheet total is accepted." }, { status: 503 });
        }
      }
    }
    const invoiceRead = toDrawdownInvoiceRead({
      data: (invoiceResult.data ?? null) as DrawdownInvoiceLike[] | null,
      error: invoiceResult.error,
    });

    // The obligated date is often entered after the first requests were logged.
    const earlyRequests = invoiceRead.ok ? requestsBeforeObligationNotice(award.obligated_on, invoiceRead.invoices) : null;
    if (earlyRequests) assemblyNotices.push(earlyRequests);

    const ledgerResult = buildAwardDrawdownLedger({ award, invoiceRead });

    if (!ledgerResult.ok) {
      if (ledgerResult.incompatible) {
        return NextResponse.json({ error: ledgerResult.message }, { status: 422 });
      }
      // A worksheet of zeros would be worse than no worksheet: it states that
      // this award has claimed nothing, which is a claim, not an outage.
      audit.error("drawdown_ledger_unavailable", {
        awardId: award.id,
        pending: ledgerResult.pending,
        message: ledgerResult.message,
      });
      return NextResponse.json(
        {
          error: ledgerResult.pending
            ? "The invoice register is not available on this deployment yet, so no worksheet can be produced."
            : "Failed to read this award's invoice records, so no worksheet can be produced.",
        },
        { status: ledgerResult.pending ? 503 : 500 }
      );
    }

    // Project spending has no terms or currency link for a versioned award.
    // For ordinary awards, omit all period costs if even one row cannot be accounted for.
    let costs: ReturnType<typeof summarizeWorksheetCostEntries> = {
      ok: false, pending: false, unassessed: true, message: "Project costs lack award terms and currency.",
    };
    if (!award.latest_handoff_revision_id && !award.current_handoff_revision_id) {
      let costQuery = supabase
        .from("project_spend_entries")
        .select("id, project_id, entry_date, description, vendor_label, amount", { count: "exact" })
        .eq("project_id", award.project_id);
      if (periodStart) costQuery = costQuery.gte("entry_date", periodStart);
      if (periodEnd) costQuery = costQuery.lte("entry_date", periodEnd);
      const costResult = await costQuery.order("entry_date", { ascending: true });
      const rows = z.array(z.object({
        id: z.string().uuid(), project_id: z.literal(award.project_id), entry_date: requestDate,
        description: z.string(), vendor_label: z.string().nullable(), amount: exactAmountSchema,
      })).safeParse(costResult.data);
      if (costResult.error || !rows.success || costResult.count !== rows.data.length ||
          new Set(rows.data.map((row) => row.id)).size !== rows.data.length ||
          rows.data.some((row) => (periodStart && row.entry_date < periodStart) || (periodEnd && row.entry_date > periodEnd))) {
        const message = costResult.error?.message ?? "Recorded project costs are incomplete.";
        costs = { ok: false, pending: looksLikePendingSchema(message), message };
        audit.warn("worksheet_cost_ledger_read_failed", { awardId: award.id, projectId: award.project_id, message });
      } else {
        costs = summarizeWorksheetCostEntries({ ok: true, entries: rows.data });
      }
    }

    // Which reimbursement process governs this packet. Every jurisdiction word
    // on the page comes off this binding; a failed geography read resolves as
    // "jurisdiction unknown", which is a disclosed fallback and never a guess.
    const workspaceRead = await supabase
      .from("workspaces")
      .select(
        "id, name, home_geography_source, home_geography_kind, home_geography_ref, home_country_code, home_subdivision_code"
      )
      .eq("id", award.workspace_id)
      .maybeSingle();

    if (workspaceRead.error) {
      audit.warn("worksheet_workspace_read_failed", {
        awardId: award.id,
        workspaceId: award.workspace_id,
        message: workspaceRead.error.message,
      });
      assemblyNotices.push(
        "This workspace's own record could not be read, so the reimbursement process shown is the interim default rather than one matched to where you work."
      );
    }

    const workspaceRow = (workspaceRead.error ? null : workspaceRead.data) as
      | ({ name?: string | null } & Record<string, unknown>)
      | null;

    const profileResolution = resolveReimbursementProfile({
      workspaceJurisdiction: resolveJurisdiction(parseWorkspaceHomeGeography(workspaceRow)),
    });

    // Nothing here requests a profile by id, so `unknown_profile` is
    // unreachable; the branch exists because the resolver's contract has it.
    if (profileResolution.kind !== "resolved") {
      audit.error("worksheet_profile_unresolved", { awardId: award.id });
      return NextResponse.json({ error: "Failed to resolve a reimbursement process" }, { status: 500 });
    }

    if (award.current_handoff_revision_id) {
      const unavailableTerms = () => NextResponse.json({ error: "Current award terms unavailable" }, { status: 503 });
      const current = await supabase.from("funding_award_handoff_revisions")
        .select("id, workspace_id, project_id, award_id, terms")
        .eq("id", award.current_handoff_revision_id)
        .eq("award_id", award.id)
        .eq("workspace_id", award.workspace_id)
        .eq("project_id", award.project_id)
        .maybeSingle();
      const revision = z.object({
        id: z.literal(award.current_handoff_revision_id), workspace_id: z.literal(award.workspace_id),
        project_id: z.literal(award.project_id), award_id: z.literal(award.id), terms: awardTermsSchema,
      }).safeParse(current.data);
      const ceiling = exactAmountSchema.safeParse(award.awarded_amount);
      const match = exactAmountSchema.safeParse(award.match_amount);
      if (current.error || !revision.success || !ceiling.success || !match.success) return unavailableTerms();
      const terms = revision.data.terms;
      if (!terms.effective ||
          terms.currency.code !== award.currency_code ||
          moneyCents(terms.ceiling) !== moneyCents(ceiling.data) ||
          moneyCents(terms.match) !== moneyCents(match.data)) return unavailableTerms();

      // Immutable retained source links carry the byte verification performed at handoff.
      // Check the complete current set without rendering source text or storage identities.
      const sources = await supabase.from("funding_award_handoff_sources")
        .select("revision_id, family, source_id", { count: "exact" })
        .eq("revision_id", award.current_handoff_revision_id);
      const retained = z.array(z.object({
        revision_id: z.literal(award.current_handoff_revision_id),
        family: z.enum(["kb_pdf", "application_pdf"]), source_id: z.string().uuid(),
      })).safeParse(sources.data);
      if (sources.error || !retained.success || sources.count !== retained.data.length ||
          retained.data.length !== terms.sources.length ||
          !terms.sources.every((source) => retained.data.some((row) => row.family === source.family && row.source_id === source.id))) return unavailableTerms();

      rescinded = terms.issuanceDisposition.state === "rescinded";
      const authorization = terms.authorization;
      const authorizationState = {
        authorized: "Spending is authorized in the current recorded terms.",
        not_authorized: "Spending is not authorized in the current recorded terms.",
        not_recorded: "Current spending authority is not recorded and remains unassessed.",
      }[authorization.state];
      // Exact cents preserve an explicit zero and the independently recorded currency.
      const amount = authorization.amount === null ? null : moneyCents(authorization.amount);
      const authorizationAmount = amount === null
        ? "Authorization amount is unassessed."
        : `Recorded authorization amount is ${amount / BigInt(100)}.${String(amount % BigInt(100)).padStart(2, "0")} ${authorization.amountCurrencyCode}.`;
      const acceptance = {
        accepted: "The recipient has accepted the current recorded terms.",
        declined: "The recipient has declined the current recorded terms.",
        pending: "Recipient acceptance of the current recorded terms is pending.",
        not_recorded: "Recipient acceptance of the current recorded terms is not recorded and remains unassessed.",
      }[terms.acceptance];
      assemblyNotices.push(
        `The grant ceiling is the recorded funding limit. It does not establish spending authority. ${authorizationState} ${authorizationAmount} ${acceptance} The reimbursement profile is process guidance. Its applicability to this award is unassessed.`
      );
      if (award.latest_handoff_revision_id && award.latest_handoff_revision_id !== award.current_handoff_revision_id) {
        assemblyNotices.push("Newer retained terms are not current. This worksheet uses the current recorded terms for spending authority and recipient acceptance.");
      }
    } else if (award.latest_handoff_revision_id) {
      assemblyNotices.push("Retained terms have no current applicable version. Current spending authority, authorization amount and recipient acceptance are unassessed. The grant ceiling does not establish spending authority. The reimbursement profile is process guidance. Its applicability to this award is unassessed.");
    }
    // The close-out date on the workspace's calendar, not the server's UTC day.
    const closedOn =
      award.spending_status === "fully_spent" && award.closed_at
        ? calendarDayOf(award.closed_at, (await loadWorkspaceCalendar(supabase, award.workspace_id)).timeZone)
        : null;
    const html = buildReimbursementWorksheetHtml({
      workspace: { name: workspaceRow?.name ?? null },
      award: {
        title: award.title,
        projectName: access.project.name,
        rescinded,
        obligatedOn: award.obligated_on ?? null,
        closure:
          award.spending_status === "fully_spent"
            ? {
                basis: award.closure_basis ?? null,
                closedOn,
                note: award.closure_note ?? null,
                releasedAmount: award.closure_released_amount ?? null,
              }
            : null,
      },
      period: periodStart || periodEnd ? { start: periodStart ?? null, end: periodEnd ?? null } : null,
      ledger: ledgerResult.ledger,
      requestCosts: ledgerResult.ledger.managed ? undefined : await readRequestCosts(
        supabase, invoiceResult.data as { id: string; updated_at: string }[], false,
      ),
      profile: profileResolution.binding,
      currencyCode: award.currency_code,
      interimDefaultRationale: INTERIM_DEFAULT_RATIONALE,
      costs,
      assemblyNotices,
    });

    const rendered = await renderReportPdf(html, {
      // The full award title stays in the body; the built-in running title cannot wrap.
      title: WORKSHEET_DOCUMENT_TITLE,
      generatedAt: null,
      // Both engines repeat this label. Hash only the server-side award ID so
      // duplicate titles stay distinct and a rename keeps the filing reference.
      // Never print the ID or use internal notes to identify a loose page.
      footerLabel: buildWorksheetFooterLabel({ ...award, rescinded }, createHash("sha256")
        .update(`openplan:reimbursement-worksheet:award:v1\0${award.id.toLowerCase()}`)
        .digest("hex").slice(0, 12).toUpperCase()),
    });

    if (rendered.engine === "builtin") {
      audit.warn("drawdown_worksheet_builtin_typesetter_used", {
        awardId: award.id,
        pageCount: rendered.pageCount,
      });
    }

    audit.info("drawdown_worksheet_generated", {
      awardId: award.id,
      workspaceId: award.workspace_id,
      projectId: award.project_id,
      userId: user.id,
      engine: rendered.engine,
      periodStart: periodStart ?? null,
      periodEnd: periodEnd ?? null,
      invoiceLineCount: ledgerResult.ledger.lines.length,
      costLineCount: costs.ok ? costs.lines.length : null,
      durationMs: Date.now() - startedAt,
    });

    const pdfBuffer = rendered.bytes.buffer.slice(
      rendered.bytes.byteOffset,
      rendered.bytes.byteOffset + rendered.bytes.byteLength
    ) as ArrayBuffer;

    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${worksheetFilename(award.title)}"`,
        "x-openplan-pdf-engine": rendered.engine,
      },
    });
  } catch (error) {
    audit.error("drawdown_worksheet_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json(
      { error: "Unexpected error while generating the reimbursement worksheet" },
      { status: 500 }
    );
  }
}
