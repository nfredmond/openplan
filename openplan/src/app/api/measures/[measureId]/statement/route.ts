import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { todayInWorkspace } from "@/lib/time/workspace-calendar";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import {
  MEASURE_ALLOCATION_COLUMNS,
  MEASURE_FUND_COLUMNS,
  MEASURE_FUND_PERIOD_COLUMNS,
  MEASURE_OFF_THE_TOP_COLUMNS,
  MEASURE_RECEIPT_CADENCES,
  MEASURE_RECIPIENT_BASIS_VALUE_COLUMNS,
  MEASURE_RECIPIENT_KINDS,
  MEASURE_RESERVE_COLUMNS,
  type MeasureFundPeriodRecord,
  type MeasureAllocationRecord,
  type MeasureRecipientBasisValueRecord,
} from "@/lib/measures/fund";
import {
  MEASURE_CLAIM_COLUMNS,
  MEASURE_MOE_COLUMNS,
  buildMeasureClaimLedger,
  buildMeasureMoeSummary,
  type MeasureClaimRecord,
  type MeasureMoeRecord,
} from "@/lib/measures/claims";
import {
  buildMeasureReceiptLedger,
  toMeasureFundPeriodRead,
  type MeasureOffTheTopTakeRecord,
  type MeasureReserveRecord,
  toMeasureOffTheTopTakeRead,
  toMeasureReserveRead,
} from "@/lib/measures/receipts";
import { readRetentionPayments, readFundRecipients, readFundRules, readMeasureBatches, readMeasureLinks, readMeasureRows } from "@/lib/measures/fund-reads";
import { statementPurposes } from "@/lib/measures/statement-purposes";
import { undistributedMoney } from "@/lib/measures/undistributed";
import { buildMeasureOversightModel, formatOversightSpan } from "@/lib/measures/oversight";
import {
  buildMeasureAnnualStatementHtml,
  type MeasureStatementCoverage,
} from "@/lib/measures/oversight-statement";

/**
 * ONE FISCAL YEAR OF A MEASURE FUND, AS A DOCUMENT.
 *
 * ============================================================================
 * THE YEAR IS SCOPED IN THE QUERIES, NOT IN THE ARITHMETIC
 * ============================================================================
 *
 * Every read below is filtered to the requested `fiscalYearLabel` before it
 * reaches a ledger: the periods by their own label, the claims by theirs, and
 * the allocations by `period_id IN (the year's periods)`. The ledgers then see
 * exactly one year and derive their totals over it.
 *
 * The alternative — read everything and filter the ledger's output — was
 * rejected. `buildMeasureClaimLedger` reports
 * `allocationsWithUnknownPeriodCount` for allocation rows whose period it was
 * not given, and handing it the whole fund's allocations against one year's
 * periods would report every OTHER year's allocations as unmatched. The
 * statement would then carry a caveat about incompleteness that is an artefact
 * of how it was built rather than a fact about the fund.
 *
 * ============================================================================
 * A FAILED READ REFUSES THE DOCUMENT
 * ============================================================================
 *
 * Every list uses an exact count and stable order. An incomplete read or a
 * rule that cannot be matched to its distribution must stop the export.
 *
 * ============================================================================
 * HTML, NOT PDF, AND DELIBERATELY
 * ============================================================================
 *
 * `renderReportPdf` is the product's PDF pipeline and it is the right choice
 * for the reimbursement worksheet, which is a packet an agency hands a funder.
 * This is a document a committee member opens, reads and prints from a browser.
 * HTML costs no Chrome on a self-hosted box — CLAUDE.md makes self-hosting
 * first-class — reflows on a phone, and is what `Ctrl+P` already turns into
 * paper. `content-disposition: inline` so it opens rather than downloads.
 *
 * WHO MAY READ IT: any member of the workspace. The read runs through the
 * caller's own RLS client, so `measure_funds`' SELECT policy is the access
 * control and a non-member gets the same 404 as a measure that does not exist.
 * The PUBLIC route to the same facts is the share-token page, which is a
 * different surface with a different switch.
 */

const paramsSchema = z.object({ measureId: z.string().uuid() });
const querySchema = z.object({
  fiscalYearLabel: z.string().trim().min(1).max(120),
});

function cadenceLabel(value: string | null | undefined): string | null {
  return MEASURE_RECEIPT_CADENCES.find((cadence) => cadence.value === value)?.label ?? null;
}

function recipientKindLabel(value: string | null | undefined): string {
  return MEASURE_RECIPIENT_KINDS.find((kind) => kind.value === value)?.label ?? "";
}

/** A safe download filename: `annual-statement-fy-2026.html`. */
function statementFilename(fiscalYearLabel: string): string {
  const slug =
    fiscalYearLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "year";
  return `annual-statement-${slug}.html`;
}

export async function GET(request: NextRequest, context: { params: Promise<{ measureId: string }> }) {
  const audit = createApiAuditLogger("measures.statement", request);
  const startedAt = Date.now();

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) {
      return NextResponse.json({ error: "Invalid measure id" }, { status: 400 });
    }

    const query = querySchema.safeParse({
      fiscalYearLabel: request.nextUrl.searchParams.get("fiscalYearLabel") ?? "",
    });
    if (!query.success) {
      return NextResponse.json(
        { error: "Name the fiscal year this statement covers (fiscalYearLabel)." },
        { status: 400 }
      );
    }
    const fiscalYearLabel = query.data.fiscalYearLabel;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const fundResult = await supabase
      .from("measure_funds")
      .select(MEASURE_FUND_COLUMNS)
      .eq("id", routeParams.data.measureId)
      .maybeSingle();

    const fundFailure = classifyRouteReadFailure("the measure fund", fundResult);
    if (fundFailure) {
      audit.error("fund_read_failed", { message: fundFailure.message });
      return NextResponse.json(fundFailure.body, { status: fundFailure.status });
    }
    const fund = fundResult.data as
      | {
          id: string;
          workspace_id: string;
          program_id: string;
          currency_code: string;
          rate_label: string | null;
          ordinance_reference: string | null;
          receipt_cadence: string | null;
        }
      | null;
    if (!fund) return NextResponse.json({ error: "Measure fund not found" }, { status: 404 });

    const [periodsResult, programResult, workspaceResult, recipientsResult, rulesResult] = await Promise.all([
      readMeasureRows<MeasureFundPeriodRecord & { id: string }>((from, to) =>
        supabase.from("measure_fund_periods").select(MEASURE_FUND_PERIOD_COLUMNS, { count: "exact" })
          .eq("measure_fund_id", fund.id).eq("fiscal_year_label", fiscalYearLabel)
          .order("period_start").order("id").range(from, to)
      ),
      supabase.from("programs").select("id, title").eq("id", fund.program_id).maybeSingle(),
      supabase.from("workspaces").select("id, name").eq("id", fund.workspace_id).maybeSingle(),
      readFundRecipients(supabase, fund.id),
      readFundRules(supabase, fund.id),
    ]);

    // LOAD-BEARING. Every figure on the statement is scoped by these rows; a
    // failed read here would produce a document reporting a year of nothing.
    const periodsFailure = classifyRouteReadFailure("this year's reporting periods", periodsResult);
    if (periodsFailure) {
      audit.error("periods_read_failed", { measureId: fund.id, message: periodsFailure.message });
      return NextResponse.json(periodsFailure.body, { status: periodsFailure.status });
    }

    const periodRows = periodsResult.data ?? [];
    const periodIds = periodRows.map((period) => period.id);

    // The fiscal year lives on the period for all three parts of the distribution.
    const [claimsResult, allocationsResult, takesResult, reservesResult, moeResult] = await Promise.all([
      readMeasureRows<MeasureClaimRecord>((from, to) =>
        supabase.from("measure_claims").select(MEASURE_CLAIM_COLUMNS, { count: "exact" })
          .eq("measure_fund_id", fund.id).eq("fiscal_year_label", fiscalYearLabel)
          .order("id").range(from, to)
      ),
      readMeasureBatches<MeasureAllocationRecord>(periodIds, (batch, from, to) =>
        supabase.from("measure_allocations").select(MEASURE_ALLOCATION_COLUMNS, { count: "exact" })
          .eq("measure_fund_id", fund.id).in("period_id", batch).order("id").range(from, to)
      ),
      readMeasureBatches<MeasureOffTheTopTakeRecord>(periodIds, (batch, from, to) =>
        supabase.from("measure_period_off_the_top").select(MEASURE_OFF_THE_TOP_COLUMNS, { count: "exact" })
          .eq("measure_fund_id", fund.id).in("period_id", batch).order("id").range(from, to)
      ),
      readMeasureBatches<MeasureReserveRecord>(periodIds, (batch, from, to) =>
        supabase.from("measure_period_reserve").select(MEASURE_RESERVE_COLUMNS, { count: "exact" })
          .eq("measure_fund_id", fund.id).in("period_id", batch).order("id").range(from, to)
      ),
      readMeasureRows<MeasureMoeRecord>((from, to) =>
        supabase.from("measure_moe_records").select(MEASURE_MOE_COLUMNS, { count: "exact" })
          .eq("measure_fund_id", fund.id).eq("fiscal_year_label", fiscalYearLabel)
          .order("id").range(from, to)
      ),
    ]);

    /*
     * EVERY READ THIS DOCUMENT PRINTS FROM IS LOAD-BEARING.
     *
     * A page can disclose a section it could not load and let the reader
     * discount it. A DOCUMENT cannot: it is downloaded, printed and filed, and
     * a section silently absent from the copy in a committee packet has no way
     * to say it was ever meant to be there. So a statement is produced in full
     * or not at all, and the refusal names what failed.
     */
    for (const [subject, event, result] of [
      ["the allocation rules", "rules_read_failed", rulesResult],
      ["this year's claims", "claims_read_failed", claimsResult],
      ["this year's allocations", "allocations_read_failed", allocationsResult],
      /*
       * A FAILED TAKES READ REFUSES THE DOCUMENT rather than degrading it.
       *
       * The public page can show "what was taken out could not be loaded" and
       * let a reader discount that one section. This document gets printed and
       * filed, and a statement whose subtraction silently does not close is
       * the exact artefact the section was added to prevent. `?? []` here
       * would be worse still: it prints an ordinance that took nothing, which
       * for most measures is false and is the agency's word, not a failed
       * query's. A deployment that has not applied
       * 20260812000014 gets the 503 that names the missing migration.
       */
      ["what the ordinance took out first", "off_the_top_read_failed", takesResult],
      /*
       * AND WHAT IT KEPT BACK, refused just as hard and for the same reason.
       * Without it the document prints a chain whose middle is complete and
       * whose end is not: `received − taken out` over a fund that keeps money
       * back is more than the purposes were given, and a filed statement whose
       * arithmetic silently does not close is the artefact this section exists
       * to prevent. A deployment that has not applied 20260812000019 gets the
       * 503 that names the missing migration.
       */
      ["what the ordinance kept back in reserve", "reserve_read_failed", reservesResult],
      ["the local-spending commitments", "moe_read_failed", moeResult],
      ["the cities and districts this fund pays", "recipients_read_failed", recipientsResult],
      ["the measure's name", "program_read_failed", programResult],
      ["the agency's name", "workspace_read_failed", workspaceResult],
    ] as const) {
      const failure = classifyRouteReadFailure(subject, result);
      if (failure) {
        audit.error(event, { measureId: fund.id, fiscalYearLabel, message: failure.message });
        return NextResponse.json(failure.body, { status: failure.status });
      }
    }

    /* ---- The ledgers: pure, over rows already scoped to the year ---- */
    const receiptResult = buildMeasureReceiptLedger({
      periodRead: toMeasureFundPeriodRead(periodsResult),
      fiscalYearLabel,
    });
    const allocations = allocationsResult.data ?? [];
    const claims = claimsResult.data ?? [];
    const payments = await readRetentionPayments(supabase, claims, "report");
    const paymentFailure = classifyRouteReadFailure("retention payments", payments);
    if (paymentFailure) {
      audit.error("retention_payments_read_failed", { measureId: fund.id, fiscalYearLabel, message: paymentFailure.message });
      return NextResponse.json(paymentFailure.body, { status: paymentFailure.status });
    }
    // A payment may fall outside the claim year. Only use these dates to label it.
    const paymentPeriods = payments.data?.length
      ? await readMeasureRows<MeasureFundPeriodRecord>((from, to) =>
          supabase.from("measure_fund_periods").select("id, fiscal_year_label, period_start, period_end", { count: "exact" })
            .eq("measure_fund_id", fund.id).order("id").range(from, to))
      : periodsResult;
    const calendarFailure = classifyRouteReadFailure("retention payment periods", paymentPeriods);
    if (calendarFailure) {
      audit.error("retention_periods_read_failed", { measureId: fund.id, fiscalYearLabel, message: calendarFailure.message });
      return NextResponse.json(calendarFailure.body, { status: calendarFailure.status });
    }
    const claimResult = buildMeasureClaimLedger({
      payments: payments.data,
      paymentPeriods: paymentPeriods.data,
      claimRead: { ok: true, claims },
      allocations,
      periods: periodRows,
    });
    const moeSummary = buildMeasureMoeSummary({ records: moeResult.data ?? [] });

    if (!receiptResult.ok) {
      audit.error("receipt_ledger_failed", { measureId: fund.id, message: receiptResult.message });
      return NextResponse.json(
        { error: "This year's receipts could not be read, so no statement was produced." },
        { status: 502 }
      );
    }
    // A correction outside the selected claims, or one saved since the read,
    // would make the apparent final payment in a chain stale. Read only IDs.
    const corrected = new Set(payments.data?.map(row => row.corrects));
    const lastPayments = payments.data?.filter(row => !corrected.has(row.id)).map(row => row.id) ?? [];
    const later = await readMeasureBatches<{ id: string }>(lastPayments, (ids, from, to) =>
      supabase.from("measure_retention_payments").select("id", { count: "exact" })
        .in("corrects", ids).order("id").range(from, to));
    // The interactive page can show the annual net alone. A statement also
    // needs a complete history of payments against the year's retained amounts.
    if (!claimResult.ok || claimResult.ledger.retentionPaid === null || later.error || later.data?.length !== 0) {
      audit.error("claim_ledger_failed", {
        measureId: fund.id,
        message: claimResult.ok ? later.error?.message ?? "Retention payments could not be reconciled." : claimResult.message,
      });
      return NextResponse.json(
        { error: "This year's claims could not be read, so no statement was produced." },
        { status: 502 }
      );
    }

    // Which recipients had no figure is read only for a year that left money undistributed.
    const rules = rulesResult.data ?? [];
    let undistributed = undistributedMoney(allocations, rules);
    if (undistributed.length > 0) {
      const fundRecipients = recipientsResult.data ?? [];
      const basisResult = await readMeasureLinks<MeasureRecipientBasisValueRecord>(supabase,
        "measure_recipient_basis_values", MEASURE_RECIPIENT_BASIS_VALUE_COLUMNS, fundRecipients.map((recipient) => recipient.id));
      const basisFailure = classifyRouteReadFailure("the apportionment figures", basisResult);
      if (basisFailure) {
        audit.error("basis_read_failed", { measureId: fund.id, fiscalYearLabel, message: basisFailure.message });
        return NextResponse.json(basisFailure.body, { status: basisFailure.status });
      }
      undistributed = undistributedMoney(allocations, rules, { recipients: fundRecipients, basisValues: basisResult.data ?? [] });
    }

    const periodPurposes = statementPurposes({
      periods: periodRows,
      allocations,
      claims,
      rules,
      currencyCode: fund.currency_code || "USD",
      undistributed,
    });
    if (!periodPurposes) {
      audit.warn("period_rule_mismatch", { measureId: fund.id, fiscalYearLabel });
      return NextResponse.json(
        { error: "Check this year’s claim periods and allocation rules before preparing the statement." },
        { status: 409 }
      );
    }
    const recipients = (recipientsResult.data ?? []).map((recipient) => ({
      id: recipient.id,
      name: recipient.name,
      kindLabel: recipientKindLabel(recipient.recipient_kind),
    }));

    const program = programResult.data as { title: string } | null;
    const workspace = workspaceResult.data as { name: string } | null;

    const model = buildMeasureOversightModel({
      programTitle: program?.title ?? "This measure",
      currencyCode: fund.currency_code || "USD",
      rateLabel: fund.rate_label,
      ordinanceReference: fund.ordinance_reference,
      adoptedOn: null,
      sunsetOn: null,
      sunsetPosture: "not_recorded",
      receiptResult,
      claimResult,
      moeSummary,
      rule: null,
      ruleUnavailableSentence: null,
      periodPurposes,
      recipients,
      /*
       * THE YEAR THIS DOCUMENT IS ABOUT, so the coverage sentences say so.
       *
       * Every read above is filtered to `fiscalYearLabel` before it reaches a
       * ledger — and the claim figures were then printed under "across every
       * year on the record", which is the one thing they were not. On a
       * document a committee files, a reader adding four annual statements
       * together would have believed they were adding four copies of the same
       * lifetime total. The figures were right; the sentence describing them
       * was wrong, and on this surface the sentence is the figure's meaning.
       *
       * The three `*UnavailableSentence` inputs are deliberately not passed:
       * this route REFUSES on any failed read (see the header), so there is no
       * degraded state for a document to carry. A statement is produced in full
       * or not at all.
       */
      fiscalYearLabel,

      /*
       * THE SUBTRACTION, over this year's periods.
       *
       * `division` was left null here on purpose when the section was built for
       * the public page: the model distinguishes "the caller supplied no takes"
       * from "the read failed", so a statement that had never been wired up
       * could not print "this could not be loaded" about a database it was
       * never given. This is the wiring. The read is passed whole — never
       * `.data ?? []` — so the distinction survives, and the allocations go
       * with it because which of the year's periods have been divided up at all
       * is the scope all three figures span.
       */
      offTheTopRead: toMeasureOffTheTopTakeRead(takesResult),
      reserveRead: toMeasureReserveRead(reservesResult),
      allocations,
    });

    // Both branches are `ok` — the two failures were refused above — but the
    // model's section type is honest about that and the narrowing has to be
    // performed rather than asserted away. `division` is in the same list: it
    // is non-null because the takes were supplied, and `ok` because the reads
    // it depends on were refused above, and neither is a fact this route may
    // assert with a cast on a document somebody files.
    if (
      !model.receipts.ok ||
      !model.askedFor.ok ||
      !model.paidOut.ok ||
      !model.recipients.ok ||
      !model.division ||
      !model.division.ok
    ) {
      return NextResponse.json(
        { error: "This year's figures could not be assembled, so no statement was produced." },
        { status: 502 }
      );
    }

    /* ---- WHICH MONTHS THIS STATEMENT HAS ---- */
    const reportedLines = receiptResult.ledger.lines.filter((line) => line.receivedAmount !== null);
    const coverage: MeasureStatementCoverage = {
      periodsIncluded: reportedLines.map((line) => line.periodLabel),
      unreportedPeriods: [...receiptResult.ledger.coverage.missingPeriods],
      spanText: formatOversightSpan(
        reportedLines[0]?.periodStart ?? null,
        reportedLines[reportedLines.length - 1]?.periodEnd ?? null
      ),
      cadenceLabel: cadenceLabel(fund.receipt_cadence),
    };

    // The date printed on the statement is the agency's day, not the server's.
    const calendar = await todayInWorkspace(supabase, fund.workspace_id);
    if (calendar.readError) audit.warn("workspace_calendar_unreadable", { measureId: fund.id, message: calendar.readError });

    let html: string;
    try {
      html = buildMeasureAnnualStatementHtml({
        measureTitle: model.title,
        agencyName: workspace?.name ?? null,
        fiscalYearLabel,
        rateLabel: fund.rate_label,
        ordinanceReference: fund.ordinance_reference,
        coverage,
        received: model.receipts.value.total,
        askedFor: model.askedFor.value,
        paidOut: model.paidOut.value,
        division: model.division.value,
        categories: model.ordinance.kind === "categories" ? model.ordinance.rows : [],
        recipients: model.recipients.value,
        moe: model.moe,
        narratives: periodPurposes.narratives,
        hasStaffEnteredAmounts: model.hasStaffEnteredAmounts,
        generatedOnText: calendar.today,
      });
    } catch (error) {
      // `assertStatementCoverage` throws when no period belongs to the year.
      // That is a 404-shaped fact about the request, not a server fault.
      audit.warn("statement_refused", {
        measureId: fund.id,
        fiscalYearLabel,
        reason: error instanceof Error ? error.message : String(error),
      });
      return NextResponse.json(
        {
          error: `No reporting period has been opened for ${fiscalYearLabel}, so there is nothing to state for that year.`,
        },
        { status: 404 }
      );
    }

    audit.info("statement_generated", {
      measureId: fund.id,
      workspaceId: fund.workspace_id,
      userId: user.id,
      fiscalYearLabel,
      periodsIncluded: coverage.periodsIncluded.length,
      unreportedPeriods: coverage.unreportedPeriods.length,
      purposeRows: periodPurposes.rows.length,
      durationMs: Date.now() - startedAt,
    });

    return new NextResponse(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-disposition": `inline; filename="${statementFilename(fiscalYearLabel)}"`,
        // The statement is derived from tenant records and must never be
        // cached by a shared proxy or indexed.
        "cache-control": "private, no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Unexpected error while producing the statement" }, { status: 500 });
  }
}
