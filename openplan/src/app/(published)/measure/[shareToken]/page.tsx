import { notFound } from "next/navigation";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import {
  MEASURE_RECIPIENT_KINDS,
  type MeasureAllocationRecord,
  type MeasureAllocationRuleRecord,
  type MeasureFundPeriodRecord,
  type MeasureRecipientBasisValueRecord,
  type MeasureRecipientRecord,
} from "@/lib/measures/fund";
import {
  type MeasureClaimRecord,
  type MeasureMoeRecord,
  buildMeasureClaimLedger,
  buildMeasureMoeSummary,
  toMeasureClaimRead,
} from "@/lib/measures/claims";
import {
  type MeasureOffTheTopTakeRecord,
  type MeasureReserveRecord,
  buildMeasureReceiptLedger,
  toMeasureFundPeriodRead,
  toMeasureOffTheTopTakeRead,
  toMeasureReserveRead,
} from "@/lib/measures/receipts";
import { readMeasureLinks, readMeasureRows } from "@/lib/measures/fund-reads";
import { statementPurposes } from "@/lib/measures/statement-purposes";
import { undistributedMoney } from "@/lib/measures/undistributed";
import {
  MEASURE_OVERSIGHT_COPY,
  buildMeasureOversightModel,
  noClaimsSentence,
  type MeasureOversightModel,
  type OversightFigure,
  type OversightSection,
} from "@/lib/measures/oversight";

/**
 * THE PUBLIC OVERSIGHT RECORD for one voter-approved local measure.
 *
 * ============================================================================
 * THE URL IS THE CREDENTIAL
 * ============================================================================
 *
 * The `/plan/[shareToken]` posture, copied line for line where it matters: a
 * service-role read matched on BOTH `public_share_token` and
 * `public_share_enabled`, `robots: { index: false, follow: false }` because an
 * indexed token-bearing URL hands anyone who searches a link the agency chose
 * to give to specific people, and a 404 that means "no such published record"
 * and never "the query failed".
 *
 * ============================================================================
 * FIVE THINGS THIS PAGE MAY NOT DO
 * ============================================================================
 *
 * 0. LEAVE THE OBVIOUS ARITHMETIC OPEN. A committee member subtracts what was
 *    set aside from what came in and expects the difference to be explained.
 *    Until 2026-08-12 the amount the ordinance takes before the categories are
 *    cut appeared NOWHERE on this page, so the subtraction found money that had
 *    vanished with nothing to say where it went. Later the same day the other
 *    half closed: an ordinance can also KEEP an amount back — out of the whole
 *    payment or out of one purpose — and that was computed by the allocator and
 *    stored nowhere, so for any fund holding a reserve the subtraction still
 *    did not come out and the page had to name a cause it could not show.
 *    "What was taken out and kept back before the rest was divided" is now both
 *    amounts, clause by clause, and the section ends with the difference
 *    between what was left for the purposes and what the headings below add up
 *    to — stated as a figure whenever it is not zero, never as a verdict that
 *    the page balances.
 *
 * 1. PRINT A TOTAL WITHOUT SAYING WHAT IT COUNTED. Structural rather than
 *    remembered: every headline number arrives as an `OversightFigure`, whose
 *    `coverageSentence` is a required non-empty string, and `<Figure>` below is
 *    the only thing that renders one. There is no path from this file to a bare
 *    amount. `measure-oversight-public-page.test.tsx` renders the real page and
 *    fails if the sentence stops appearing.
 *
 * 2. SHOW A STAFF-ENTERED FIGURE AS A COMPUTED ONE. Ordinances that the
 *    descriptor cannot express are recorded as text and their allocations are
 *    typed in by hand. Those rows carry `isStaffEntered` and are badged, and
 *    the page leads with a sentence saying so.
 *
 * 3. TREAT A FAILED READ AS AN EMPTY FUND. Every read is registered with
 *    `ReadFailureLog` and every section is `{ ok } | { sentence }`. "This
 *    measure has received nothing" is an urgent, actionable fact and a dropped
 *    column must never wear it — least of all in front of a reader who has no
 *    way to check.
 *
 * 4. ANSWER A COMPLIANCE VERDICT IT DOES NOT HAVE. Where either side of a
 *    local-spending commitment is missing, the page says so. There is no
 *    "compliant" badge anywhere on this surface and no stored verdict for one
 *    to disagree with.
 *
 * ============================================================================
 * WHOSE WORDS THESE ARE
 * ============================================================================
 *
 * Every heading and every standing sentence comes from `MEASURE_OVERSIGHT_COPY`
 * and is written for a resident: "Where the money came from", "What the
 * ordinance says it must pay for", "Who asked for it and what they got". No
 * "off-the-top", no "apportionment basis", no "sub-recipient", no "maintenance
 * of effort", and no instruction addressed to agency staff — nobody reading
 * this page can act on one.
 */

export const metadata = {
  title: "Local measure oversight",
  description:
    "A public, read-only record of a voter-approved local measure: what the fund has received, what the ordinance says it must pay for, and who has claimed against it.",
  // The share token IS the authorization. See the `/plan` page, which learned
  // this the same way.
  robots: { index: false, follow: false },
};

function recipientKindLabel(value: string | null | undefined): string {
  return MEASURE_RECIPIENT_KINDS.find((kind) => kind.value === value)?.label ?? "";
}

/* ------------------------------------------------------------------ *
 * The only way a number reaches this page
 * ------------------------------------------------------------------ */

/**
 * A headline amount and the sentence it may not appear without.
 *
 * Deliberately the ONLY renderer of a money figure on this surface. A second
 * one — even a small "just this once" span — is how the coverage sentence
 * becomes optional again, so the test asserts the sentence for every figure the
 * real page produces rather than for this component in isolation.
 */
function Figure({ heading, figure }: { heading: string; figure: OversightFigure }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-xs font-semibold text-muted-foreground">{heading}</h3>
      <p className="mt-1 flex flex-wrap items-baseline gap-2">
        {/* The currency code may sit on its own line, but the number is never cut. */}
        <span className="min-w-0 text-2xl font-semibold tabular-nums text-foreground">
          {figure.amountText.replaceAll("\u00a0", " ")}
        </span>
        {figure.isFloor ? (
          <span className="rounded-full border border-amber-500/50 px-2 py-0.5 text-label font-medium text-amber-700 dark:text-amber-300">
            At least this much
          </span>
        ) : null}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">{figure.coverageSentence}</p>
    </div>
  );
}

/** A section whose read failed says so where the content would have been. */
function Unavailable({ heading, sentence }: { heading: string; sentence: string }) {
  return (
    <div className="rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
      <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-xs font-semibold text-amber-900/80 dark:text-amber-200/80">
        {heading}
      </h3>
      <p className="mt-1 text-sm text-amber-900/90 dark:text-amber-200/90">{sentence}</p>
    </div>
  );
}

function FigureSection({
  heading,
  section,
}: {
  heading: string;
  section: OversightSection<OversightFigure>;
}) {
  return section.ok ? (
    <Figure heading={heading} figure={section.value} />
  ) : (
    <Unavailable heading={heading} sentence={section.sentence} />
  );
}

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

export default async function PublicMeasureOversightPage({
  params,
  searchParams,
}: {
  searchParams?: Promise<{ fiscalYearLabel?: string | string[] }>;
  params: Promise<{ shareToken: string }>;
}) {
  const { shareToken } = await params;
  if (!shareToken || shareToken.length < 8) {
    notFound();
  }

  const supabase = createServiceRoleClient();

  // A read that failed may not be rendered as an answer. The reader here is a
  // member of the public with no way to tell an empty fund from a broken query.
  const reads = new ReadFailureLog();

  const fundResult = await supabase
    .from("measure_funds")
    // NOT `MEASURE_FUND_COLUMNS`: the token is a credential and there is no
    // reason for it to travel into a public render, so this surface names the
    // narrower list it actually shows. The other public reads below likewise
    // omit private descriptions, references, authors and decision notes.
    .select(
      "id, workspace_id, program_id, ordinance_reference, rate_label, adopted_on, sunset_posture, sunset_on, receipt_cadence, currency_code"
    )
    .eq("public_share_token", shareToken)
    .eq("public_share_enabled", true)
    .maybeSingle();

  // "This record does not exist" and "this record could not be read" are
  // DIFFERENT FACTS. A wrong, revoked or switched-off token is a genuine
  // absence and still 404s. A failed read tells us nothing about whether the
  // measure exists, so it may not borrow that page: answering 404 over a
  // dropped column would tell a resident their county's published oversight
  // record is gone.
  if (reads.check("this measure", fundResult)) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:py-14">
        <header className="border-b border-border pb-6">
          <p className="text-xs font-semibold text-muted-foreground">
            {MEASURE_OVERSIGHT_COPY.pageEyebrow}
          </p>
          <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-2 text-2xl font-semibold text-foreground sm:text-3xl">
            Measure record unavailable
          </h1>
        </header>
        {/*
          The database's own message is deliberately NOT rendered — that is
          operator detail and this page is public. What a resident needs is the
          fact that the page failed, stated so it cannot be mistaken for the
          record being withdrawn or the fund being empty.
        */}
        <section
          role="status"
          className="mt-6 rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/30"
        >
          <p className="text-sm text-amber-900/90 dark:text-amber-200/90">
            Something went wrong loading this measure&rsquo;s record, so none of it is shown. This is a
            problem loading the page. It does not mean the record is missing, unpublished, or that the
            fund has received nothing.
          </p>
          <p className="mt-1 text-sm text-amber-900/90 dark:text-amber-200/90">
            Please try again shortly, or contact the agency that published this link.
          </p>
        </section>
      </main>
    );
  }

  const fund = fundResult.data as
    | {
        id: string;
        workspace_id: string;
        program_id: string;
        ordinance_reference: string | null;
        rate_label: string | null;
        adopted_on: string | null;
        sunset_posture: string;
        sunset_on: string | null;
        currency_code: string;
      }
    | null;
  if (!fund) {
    notFound();
  }

  const [
    programResult,
    periodHistory,
    recipientsResult,
    rulesResult,
    allocationsResult,
    takesResult,
    reservesResult,
    claimsResult,
    moeResult,
  ] = await Promise.all([
    supabase.from("programs").select("id, title").eq("id", fund.program_id)
      .eq("workspace_id", fund.workspace_id).maybeSingle(),
    readMeasureRows<MeasureFundPeriodRecord & { id: string }>((from, to) =>
      supabase.from("measure_fund_periods")
        .select("id, measure_fund_id, period_label, fiscal_year_label, period_start, period_end, forecast_amount, forecast_basis_note, received_amount, received_on, receipt_source_note", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("period_start").order("id").range(from, to)),
    readMeasureRows<MeasureRecipientRecord>((from, to) =>
      supabase.from("measure_recipients").select("id, name, recipient_kind, is_active", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
    readMeasureRows<MeasureAllocationRuleRecord>((from, to) =>
      supabase.from("measure_allocation_rules").select("id, measure_fund_id, rule, effective_from", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
    readMeasureRows<MeasureAllocationRecord>((from, to) =>
      supabase.from("measure_allocations")
        .select("id, measure_fund_id, period_id, category_id, recipient_id, allocation_rule_id, amount, computation_basis", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
    readMeasureRows<MeasureOffTheTopTakeRecord>((from, to) =>
      supabase.from("measure_period_off_the_top")
        .select("id, measure_fund_id, period_id, off_the_top_id, label, amount, uncapped_amount, cap_amount, cap_basis, cap_status, allocation_rule_id", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
    readMeasureRows<MeasureReserveRecord>((from, to) =>
      supabase.from("measure_period_reserve")
        .select("id, measure_fund_id, period_id, reserve_id, label, basis_kind, basis_category_id, basis_category_label, basis_amount, percent, amount, computed_amount, allocation_rule_id", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
    readMeasureRows<MeasureClaimRecord>((from, to) =>
      supabase.from("measure_claims")
        .select("id, measure_fund_id, recipient_id, period_id, fiscal_year_label, category_id, amount, retention_percent, retention_amount, status, submitted_on, decided_at, paid_on", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
    readMeasureRows<MeasureMoeRecord>((from, to) =>
      supabase.from("measure_moe_records")
        .select("id, recipient_id, fiscal_year_label, required_amount, reported_amount, basis_note, stated_on", { count: "exact" })
        .eq("measure_fund_id", fund.id).order("id").range(from, to)),
  ]);

  // A year exists for the statement when the fund has opened a reporting
  // period. Validate against this published fund before calculating any total.
  const requested = (await searchParams)?.fiscalYearLabel;
  const years = [...new Set((periodHistory.data ?? []).flatMap((period) =>
    period.fiscal_year_label ? [period.fiscal_year_label] : []
  ))].reverse();
  if (requested !== undefined && (typeof requested !== "string" || !years.includes(requested))) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-10">
        <h1 className="text-2xl font-semibold">Fiscal year unavailable</h1>
        <p className="my-3" role="status">
          {periodHistory.error
            ? "The reporting periods could not be loaded. Please try again."
            : "Choose a fiscal year from this measure’s reporting periods."}
        </p>
        <a className="underline" href="?">All years</a>
      </main>
    );
  }

  // Filter each complete public read before either ledger sees it. Retain
  // failed reads as failures and keep rule history for amendment checks.
  const fiscalYearLabel = requested ?? null;
  const periodsResult = fiscalYearLabel && periodHistory.data
    ? { ...periodHistory, data: periodHistory.data.filter((period) => period.fiscal_year_label === fiscalYearLabel) }
    : periodHistory;
  if (fiscalYearLabel) {
    const ids = new Set(periodsResult.data?.map((period) => period.id));
    const inYear = (row: { period_id?: string | null }) => ids.has(row.period_id ?? "");
    if (allocationsResult.data) allocationsResult.data = allocationsResult.data.filter(inYear);
    if (takesResult.data) takesResult.data = takesResult.data.filter(inYear);
    if (reservesResult.data) reservesResult.data = reservesResult.data.filter(inYear);
    if (claimsResult.data) claimsResult.data = claimsResult.data.filter((row) => row.fiscal_year_label === fiscalYearLabel);
    if (moeResult.data) moeResult.data = moeResult.data.filter((row) => row.fiscal_year_label === fiscalYearLabel);
  }

  // The measure's own name. Checked like everything else: a failed read here
  // would fall back to "This measure", which reads as an agency that never
  // named its own ordinance rather than as a page that could not load.
  reads.check("the measure's name", programResult);
  reads.check("what the measure has received", periodsResult);
  reads.check("the cities and districts it pays", recipientsResult);
  reads.check("what the ordinance says", rulesResult);
  reads.check("what has been set aside", allocationsResult);
  reads.check("what the ordinance took out first", takesResult);
  reads.check("what the ordinance kept back in reserve", reservesResult);
  reads.check("the claims made against it", claimsResult);
  reads.check("the local-spending commitments", moeResult);

  const program = programResult.data as { title: string } | null;

  const receiptResult = buildMeasureReceiptLedger({
    periodRead: toMeasureFundPeriodRead(periodsResult as unknown as Parameters<typeof toMeasureFundPeriodRead>[0]),
  });
  /*
   * ============================================================================
   * `?? []` IS AN ANSWER, AND THESE THREE READS MAY NOT GIVE ONE
   * ============================================================================
   *
   * Each of these used to be `result.data ?? []`, which turned a failed query
   * into a sentence about the agency:
   *
   *   allocations -> every ordinance heading printed "Nothing set aside on the
   *                  record"
   *   moe         -> "No local-spending commitments have been recorded"
   *   recipients  -> every row named "An area the agency has not named"
   *
   * Meanwhile the banner above told the reader that sections which failed to
   * load are "shown as unavailable rather than as zero". The page was
   * contradicting itself, and the half a resident could see was the false half.
   *
   * The reads are still passed through the ledgers on the failure path, because
   * the claim ledger's OTHER inputs may have loaded fine and its own figures are
   * still worth showing. What changes is that the model is told which sections
   * are unavailable, and prints that instead of an amount.
   */
  const allocationsUnavailableSentence = allocationsResult.error
    ? "What has been set aside under each heading could not be loaded, so those amounts are not shown. " +
      "That is a problem loading the page. It does not mean nothing has been set aside."
    : null;
  const moeUnavailableSentence = moeResult.error
    ? "The record of what each area promised to keep spending could not be loaded, so it is not shown " +
      "here. That is a problem loading the page. It does not mean no area promised anything."
    : null;
  const recipientsUnavailableSentence = recipientsResult.error
    ? "The list of cities and districts this measure pays could not be loaded, so who asked for what " +
      "cannot be shown. That is a problem loading the page. It does not mean nobody has asked."
    : null;

  const claimResult = buildMeasureClaimLedger({
    claimRead: toMeasureClaimRead(claimsResult as unknown as Parameters<typeof toMeasureClaimRead>[0]),
    allocations: allocationsResult.data ?? [],
    periods: periodsResult.data ?? [],
  });
  const moeSummary = buildMeasureMoeSummary({ records: moeResult.data ?? [] });

  // Money a purpose holds that no city or district was given. Which of them has
  // no figure is read only when there is some.
  const allocations = allocationsResult.data ?? [];
  const rules = rulesResult.data ?? [];
  let undistributed = undistributedMoney(allocations, rules);
  if (undistributed.length > 0 && recipientsResult.data) {
    const recipients = recipientsResult.data;
    const basisResult = await readMeasureLinks<MeasureRecipientBasisValueRecord>(supabase, "measure_recipient_basis_values",
      "id, recipient_id, basis_id, vintage_label, basis_value", recipients.map((recipient) => recipient.id));
    if (!reads.check("which cities and districts have the figures the split needs", basisResult)) {
      undistributed = undistributedMoney(allocations, rules, { recipients, basisValues: basisResult.data ?? [] });
    }
  }

  // Each reporting period keeps the purpose and percentage from its saved
  // allocation rule. A later amendment must not relabel earlier amounts.
  const purposes = !periodsResult.error && !rulesResult.error
    ? statementPurposes({
        periods: periodsResult.data ?? [],
        allocationsAvailable: !allocationsResult.error,
        allocations,
        claims: claimsResult.data ?? [],
        rules,
        currencyCode: fund.currency_code || "USD",
        undistributed,
      })
    : null;
  const purposeAmountsUnavailable = Boolean(
    purposes && purposes.rows.length === 0 && (allocationsResult.error || claimsResult.error)
  );
  const periodPurposes = purposes && !purposeAmountsUnavailable ? {
    rows: purposes.rows.map((row) => ({
      ...row,
      // The shared staff statement may fall back to a category code. Public
      // readers get a plain label, never an internal identifier or raw text.
      label: row.claimPurposeUnconfirmed
        ? "Claim purpose unconfirmed"
        : row.purposeUnconfirmed ? "Purpose not named in the recorded rule" : row.label,
      ruleNote: row.claimPurposeUnconfirmed
        ? (allocationsResult.error ? "The allocations for this period could not be loaded." : "The claim does not identify which rule applied.")
        : row.purposeUnconfirmed ? "This purpose could not be matched to a recorded rule." : row.ruleNote,
      setAsideText: allocationsResult.error ? null : row.setAsideText,
      setAsideUnavailable: Boolean(allocationsResult.error),
      claimedText: claimsResult.error ? "Could not be loaded" : row.claimedText,
    })),
    setAsideShownTotal: allocationsResult.error ? null : purposes.setAsideShownTotal,
  } : undefined;
  const ruleUnavailableSentence = rulesResult.error
    ? "What the ordinance says about dividing this money could not be loaded, so it is not shown here. That is a problem loading the page, not an ordinance that says nothing."
    : purposeAmountsUnavailable
      ? "The amounts by purpose could not be loaded, so they are not shown. This does not mean nothing has been set aside or claimed."
      : periodsResult.error
        ? "The reporting periods could not be loaded, so the purposes and amounts for each period are not shown. This does not mean nothing has been set aside or claimed."
        : !purposes
          ? "The purposes and amounts could not be matched to their reporting periods and recorded rules, so they are not shown. This does not mean nothing has been set aside or claimed."
          : null;

  const model: MeasureOversightModel = buildMeasureOversightModel({
    programTitle: program?.title ?? "This measure",
    currencyCode: fund.currency_code || "USD",
    rateLabel: fund.rate_label,
    ordinanceReference: fund.ordinance_reference,
    adoptedOn: fund.adopted_on,
    sunsetOn: fund.sunset_on,
    sunsetPosture: fund.sunset_posture,
    receiptResult,
    claimResult,
    moeSummary,
    rule: null,
    periodPurposes,
    ruleUnavailableSentence,
    allocationsUnavailableSentence,
    moeUnavailableSentence,
    recipientsUnavailableSentence,
    /*
     * THE READ ITSELF, not `.data ?? []`. The section that closes this page's
     * arithmetic is the last place a failed query may arrive as an empty set:
     * "nothing was taken out" and "we could not find out what was taken out"
     * differ by the whole amount, and only one of them is a fact about the
     * agency. The allocations go with it because which periods have been
     * divided up at all is what the three figures span.
     */
    offTheTopRead: toMeasureOffTheTopTakeRead(
      takesResult as unknown as Parameters<typeof toMeasureOffTheTopTakeRead>[0]
    ),
    reserveRead: toMeasureReserveRead(
      reservesResult as unknown as Parameters<typeof toMeasureReserveRead>[0]
    ),
    allocations: allocationsResult.data ?? [],
    fiscalYearLabel,
    recipients: ((recipientsResult.data as Array<{ id: string; name: string; recipient_kind: string }> | null) ?? []).map(
      (recipient) => ({
        id: recipient.id,
        name: recipient.name,
        kindLabel: recipientKindLabel(recipient.recipient_kind),
      })
    ),
  });

  if (model.ordinance.kind === "categories") {
    model.ordinance.setAsideUnavailableSentence = allocationsUnavailableSentence;
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-10 sm:py-14">
      <header className="border-b border-border pb-6">
        <p className="text-xs font-semibold text-muted-foreground">
          {MEASURE_OVERSIGHT_COPY.pageEyebrow}
        </p>
        <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-2 text-2xl font-semibold text-foreground sm:text-3xl">{model.title}</h1>
        <p className="mt-2 font-semibold [overflow-wrap:anywhere]">
          {fiscalYearLabel ? `Fiscal year · ${fiscalYearLabel}` : "All fiscal years"}
        </p>
        {years.length > 0 ? (
          <nav aria-label="Fiscal year" className="mt-2 flex flex-wrap gap-x-4 print:hidden">
            {[null, ...years].map((year) => (
              <a
                key={year ?? ""}
                href={year ? `?fiscalYearLabel=${encodeURIComponent(year)}` : "?"}
                aria-current={year === fiscalYearLabel ? "page" : undefined}
                className="py-2 underline underline-offset-4 [overflow-wrap:anywhere] aria-[current=page]:font-bold"
              >
                {year ?? "All years"}
              </a>
            ))}
          </nav>
        ) : null}
        {model.subtitleParts.length > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{model.subtitleParts.join(" · ")}</p>
        ) : null}
        <p className="mt-4 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          {MEASURE_OVERSIGHT_COPY.preparedNote}
        </p>
      </header>

      {reads.any ? (
        <section
          role="status"
          className="mt-6 rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/30"
        >
          <p className="text-sm text-amber-900/90 dark:text-amber-200/90">
            {MEASURE_OVERSIGHT_COPY.readFailureNote}
          </p>
        </section>
      ) : null}

      {model.hasStaffEnteredAmounts ? (
        <section className="mt-6 rounded-lg border border-border bg-muted/30 p-4">
          <p className="text-sm text-muted-foreground">{MEASURE_OVERSIGHT_COPY.staffEnteredNote}</p>
        </section>
      ) : null}

      {/* ---- Where the money came from ---- */}
      <section className="mt-8">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-lg font-semibold text-foreground">{MEASURE_OVERSIGHT_COPY.receiptsHeading}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {model.receipts.ok ? (
            <Figure heading="Recorded receipts" figure={model.receipts.value.total} />
          ) : (
            <Unavailable heading="Recorded receipts" sentence={model.receipts.sentence} />
          )}
          <FigureSection heading="Recipient claims" section={model.askedFor} />
          <FigureSection heading="Fund payments" section={model.paidOut} />
        </div>

        {model.receipts.ok ? (
          <div className="mt-4 overflow-x-auto">
            <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-sm font-medium text-foreground">{MEASURE_OVERSIGHT_COPY.periodsHeading}</h3>
            <table className="mt-2 w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Period</th>
                  <th className="py-2 pr-3 font-medium">Covering</th>
                  <th className="py-2 pr-3 text-right font-medium">Amount received</th>
                  <th className="py-2 font-medium">Recorded</th>
                </tr>
              </thead>
              <tbody>
                {model.receipts.value.periods.map((period) => (
                  <tr key={`${period.periodLabel}-${period.fiscalYearLabel}`} className="border-b border-border/60">
                    <td className="py-2 pr-3">{period.periodLabel}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{period.spanText ?? "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {/* NEVER a dash and never a zero: an unreported amount is
                          not zero, and a blank cell reads as one. */}
                      {period.receivedText ?? (
                        <span className="text-muted-foreground">Not reported yet</span>
                      )}
                    </td>
                    <td className="py-2 text-muted-foreground">{period.receivedOnText ?? "—"}</td>
                  </tr>
                ))}
                {model.receipts.value.periods.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-3 text-muted-foreground">
                      No reporting period has been opened for this measure yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {/* ---- What was taken out before the rest was divided ----

           BETWEEN the receipts and the ordinance's purposes, because that is
           where the money is: a reader who has just seen what came in reaches
           the amount that never made it to a purpose before they reach the
           purposes. Placed anywhere after the category table, the subtraction
           still fails on first read. */}
      {model.division ? (
        <section className="mt-10">
          <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-lg font-semibold text-foreground">{MEASURE_OVERSIGHT_COPY.divisionHeading}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{MEASURE_OVERSIGHT_COPY.divisionExplainer}</p>
          {!model.division.ok ? (
            <div className="mt-3">
              <Unavailable heading="Deductions and reserves" sentence={model.division.sentence} />
            </div>
          ) : model.division.value.kind === "none" ? (
            <p className="mt-3 text-sm text-muted-foreground">{model.division.value.sentence}</p>
          ) : (
            <>
              {/* THE CHAIN, in the order the arithmetic runs. Four figures
                  rather than a total and a footnote: the two in the middle are
                  the amounts that were missing from this page, and a reader has
                  to be able to see each as a number of its own. */}
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Figure
                  heading={MEASURE_OVERSIGHT_COPY.divisionReceivedHeading}
                  figure={model.division.value.received}
                />
                <Figure
                  heading={MEASURE_OVERSIGHT_COPY.divisionTakenOutHeading}
                  figure={model.division.value.takenOut}
                />
                <Figure
                  heading={MEASURE_OVERSIGHT_COPY.divisionHeldBackHeading}
                  figure={model.division.value.heldBack}
                />
                <Figure
                  heading={MEASURE_OVERSIGHT_COPY.divisionLeftHeading}
                  figure={model.division.value.leftToDivide}
                />
              </div>

              {model.division.value.noClausesSentence ? (
                <p className="mt-4 text-sm text-muted-foreground">{model.division.value.noClausesSentence}</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[34rem] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">{MEASURE_OVERSIGHT_COPY.divisionClauseColumn}</th>
                        <th className="py-2 pr-3 text-right font-medium">
                          {MEASURE_OVERSIGHT_COPY.divisionAmountColumn}
                        </th>
                        <th className="py-2 font-medium">{MEASURE_OVERSIGHT_COPY.divisionNoteColumn}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {model.division.value.clauses.map((clause, index) => (
                        <tr key={index} className="border-b border-border/60">
                          <td className="py-2 pr-3">{clause.label}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{clause.amountText}</td>
                          <td className="py-2 text-muted-foreground">{clause.noteSentence ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* WHAT WAS KEPT BACK, its own table rather than more rows in the
                  one above. Money taken out of the fund and money kept inside
                  it are different facts, and a shared table with a "kind"
                  column would make the difference something a reader has to
                  notice. The third column is what a purpose-level reserve needs
                  and a take never has: which purpose it came out of. */}
              {model.division.value.noReservesSentence ? (
                <p className="mt-4 text-sm text-muted-foreground">{model.division.value.noReservesSentence}</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[34rem] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">
                          {MEASURE_OVERSIGHT_COPY.divisionReserveClauseColumn}
                        </th>
                        <th className="py-2 pr-3 text-right font-medium">
                          {MEASURE_OVERSIGHT_COPY.divisionReserveAmountColumn}
                        </th>
                        <th className="py-2 pr-3 font-medium">
                          {MEASURE_OVERSIGHT_COPY.divisionReserveSourceColumn}
                        </th>
                        <th className="py-2 font-medium">{MEASURE_OVERSIGHT_COPY.divisionNoteColumn}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {model.division.value.reserves.map((reserve, index) => (
                        <tr key={index} className="border-b border-border/60">
                          <td className="py-2 pr-3">{reserve.label}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{reserve.amountText}</td>
                          <td className="py-2 pr-3 text-muted-foreground">{reserve.heldOutOfText}</td>
                          <td className="py-2 text-muted-foreground">{reserve.noteSentence ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* THE SENTENCE THAT CLOSES IT, or says by how much it does not. */}
              <p className="mt-3 text-sm text-muted-foreground">{model.division.value.settlementSentence}</p>
            </>
          )}
        </section>
      ) : null}

      {/* ---- What the ordinance says it must pay for ---- */}
      <section className="mt-10">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-lg font-semibold text-foreground">{MEASURE_OVERSIGHT_COPY.ordinanceHeading}</h2>
        {model.ordinance.kind === "unavailable" ? (
          <p className="mt-2 text-sm text-muted-foreground">{model.ordinance.sentence}</p>
        ) : model.ordinance.kind === "narrative" ? (
          <div className="mt-3 rounded-lg border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">
              The ordinance&rsquo;s split is recorded as text rather than as a formula, so the amounts on this
              page were worked out by agency staff and are marked where they appear.
            </p>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            {/* A column of unexplained amber is worse than no column. */}
            {model.ordinance.setAsideUnavailableSentence ? (
              <p className="mb-3 rounded-lg border border-amber-300/60 bg-amber-50/60 p-3 text-sm text-amber-900/90 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200/90">
                {model.ordinance.setAsideUnavailableSentence}
              </p>
            ) : null}
            {model.ordinance.rows.length === 0 ? (
              <p className="mb-3 text-sm text-muted-foreground">No allocations or claims have been recorded by purpose for these periods.</p>
            ) : null}
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Purpose and period</th>
                  <th className="py-2 pr-3 font-medium">Share</th>
                  <th className="py-2 pr-3 text-right font-medium">Set aside</th>
                  <th className="py-2 text-right font-medium">Claimed against it</th>
                </tr>
              </thead>
              <tbody>
                {model.ordinance.rows.map((row, index) => (
                  <tr key={index} className="border-b border-border/60">
                    <td className="py-2 pr-3">
                      {row.label}
                      {row.periodLabel ? <span className="block text-xs text-muted-foreground">{row.periodLabel}</span> : null}
                      {row.ruleNote ? <span className="block text-xs text-muted-foreground">{row.ruleNote}</span> : null}
                      {row.undistributedText ? (
                        <span className="block text-xs font-medium text-amber-700 dark:text-amber-300 [overflow-wrap:anywhere]">
                          {row.undistributedText}
                        </span>
                      ) : null}
                      {row.isStaffEntered ? (
                        <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-label text-muted-foreground">
                          {MEASURE_OVERSIGHT_COPY.staffEnteredBadge}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">{row.shareText ?? "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {/* THREE STATES, and the first two are not the same fact.
                          "Could not be loaded" is the page failing; "Nothing set
                          aside" is the agency's record. */}
                      {row.setAsideUnavailable ? (
                        <span className="text-amber-700 dark:text-amber-300">Could not be loaded</span>
                      ) : (
                        row.setAsideText ?? (
                          <span className="text-muted-foreground">Nothing set aside on the record</span>
                        )
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">{row.claimedText}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ---- Who asked for it and what they got ---- */}
      <section className="mt-10">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-lg font-semibold text-foreground">{MEASURE_OVERSIGHT_COPY.recipientsHeading}</h2>
        {model.recipients.ok ? (
          model.recipients.value.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{noClaimsSentence(fiscalYearLabel)}</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <p className="mb-3 text-sm text-muted-foreground">{MEASURE_OVERSIGHT_COPY.recipientPaymentNote}</p>
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Who</th>
                    <th className="py-2 pr-3 text-right font-medium">Asked for</th>
                    <th className="py-2 pr-3 text-right font-medium">Paid</th>
                    <th className="py-2 font-medium">Awaiting decision or payment</th>
                  </tr>
                </thead>
                <tbody>
                  {model.recipients.value.map((row, index) => (
                    <tr key={index} className="border-b border-border/60">
                      <td className="py-2 pr-3">
                        <span className="font-medium text-foreground">{row.name}</span>
                        {row.kindLabel ? (
                          <span className="block text-xs text-muted-foreground">{row.kindLabel}</span>
                        ) : null}
                        {row.yearsText ? (
                          <span className="block text-xs text-muted-foreground">Years: {row.yearsText}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {row.askedForText}
                        <span className="block text-xs text-muted-foreground">
                          {row.askedForCount} {row.askedForCount === 1 ? "claim" : "claims"}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {row.paidText}
                        <span className="block text-xs text-muted-foreground">{row.paidCount} paid</span>
                        {row.paidNotes.map((note, noteIndex) => (
                          <span key={noteIndex} className="block text-xs text-muted-foreground">{note}</span>
                        ))}
                      </td>
                      <td className="py-2 text-muted-foreground">
                        {row.waitingNotes.map((note, noteIndex) => (
                          <span key={noteIndex} className="block text-xs">{note}</span>
                        ))}
                        {row.notCountedCount > 0 ? (
                          <span className="block text-xs">
                            {row.notCountedCount} not counted (being prepared, turned down or withdrawn)
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <Unavailable heading="Recipient records unavailable" sentence={model.recipients.sentence} />
        )}
      </section>

      {/* ---- What each area promised to keep spending ---- */}
      <section className="mt-10">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-lg font-semibold text-foreground">{MEASURE_OVERSIGHT_COPY.moeHeading}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{MEASURE_OVERSIGHT_COPY.moeExplainer}</p>
        {model.moe.unavailableSentence ? (
          <div className="mt-3">
            <Unavailable
              heading="Local spending commitments"
              sentence={model.moe.unavailableSentence}
            />
          </div>
        ) : model.moe.rows.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">{model.moe.summarySentence}</p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Who</th>
                    <th className="py-2 pr-3 font-medium">Year</th>
                    <th className="py-2 pr-3 text-right font-medium">Required</th>
                    <th className="py-2 pr-3 text-right font-medium">Spent</th>
                    <th className="py-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {model.moe.rows.map((row, index) => (
                    <tr key={`${row.recipientName}-${row.fiscalYearLabel}-${index}`} className="border-b border-border/60">
                      <td className="py-2 pr-3">{row.recipientName}</td>
                      <td className="py-2 pr-3">{row.fiscalYearLabel}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {row.requiredText ?? <span className="text-muted-foreground">Not recorded</span>}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {row.reportedText ?? <span className="text-muted-foreground">Not recorded</span>}
                      </td>
                      <td className="py-2">
                        {row.notDeterminedSentence ? (
                          <span className="text-muted-foreground">
                            {MEASURE_OVERSIGHT_COPY.notDeterminedLabel}: {row.notDeterminedSentence}
                          </span>
                        ) : row.isShortfall ? (
                          <span>Spent {row.differenceText} less than required</span>
                        ) : (
                          <span>Spent {row.differenceText} more than required</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">{model.moe.summarySentence}</p>
          </>
        )}
      </section>
    </main>
  );
}
