import Link from "next/link";
import { counted } from "@/lib/text/words";
import { ArrowLeft } from "lucide-react";
import { offerRecordWorkspaceSwitch } from "@/components/workspaces/linked-record-workspace";
import { notFound, redirect } from "next/navigation";
import { BasisValueEditor } from "@/components/measures/basis-value-editor";
import { ClaimActivity, ClaimListNote } from "@/components/measures/claim-activity";
import { ClaimComposer } from "@/components/measures/claim-composer";
import { moneyCents, subtractMoney } from "@/lib/money/optional-amount";
import { ClaimDecisionControls } from "@/components/measures/claim-decision-controls";
import { RetentionEntries } from "@/components/measures/retention-payments";
import { MeasureFundPanel, type MeasurePanelPeriod } from "@/components/measures/measure-fund-panel";
import { MeasureFundSetup } from "@/components/measures/measure-fund-setup";
import { MeasurePublicShareControl } from "@/components/measures/measure-public-share-control";
import { MoeEditor } from "@/components/measures/moe-editor";
import { RecipientComposer } from "@/components/measures/recipient-composer";
import { StateBlock } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { formatMoney } from "@/lib/money/format";
import {
  isNarrativeRule,
  measureCategoriesNeedingBasisVintage,
} from "@/lib/measures/allocation";
import {
  buildMeasureClaimLedger,
  buildMeasureMoeSummary,
  type MeasureClaimRecord,
  type MeasureMoeRecord,
  toMeasureClaimRead,
  MEASURE_CLAIM_COLUMNS,
  MEASURE_CLAIM_DOCUMENT_COLUMNS,
  MEASURE_MOE_COLUMNS,
} from "@/lib/measures/claims";
import {
  MEASURE_FUND_COLUMNS,
  MEASURE_FUND_PERIOD_COLUMNS,
  MEASURE_RECIPIENT_BASIS_VALUE_COLUMNS,
  type MeasureFundPeriodRecord,
  type MeasureRecipientBasisValueRecord,
} from "@/lib/measures/fund";
import { categoriesForPeriod, manualCategoriesByPeriod, readPeriodRule } from "@/lib/measures/claim-period";
import { readRetentionPayments, readFundAllocations, readFundRecipients, readFundRules, readMeasureLinks, readMeasureRows } from "@/lib/measures/fund-reads";
import { buildMeasureReceiptLedger, toMeasureFundPeriodRead } from "@/lib/measures/receipts";
import { measurePurposeResolver } from "@/lib/measures/statement-purposes";
import { undistributedMoney } from "@/lib/measures/undistributed";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { isUuid } from "@/lib/uuid";

/**
 * THE MEASURE FUND, in the workspace.
 *
 * A child of the program record, because the measure IS a program record
 * (product non-negotiable #2). The `local_measure` program type has existed
 * since 20260315000022; everything this page shows hangs off it.
 *
 * ============================================================================
 * WHAT THIS PAGE MAY NOT DO
 * ============================================================================
 *
 * 1. PRINT A TOTAL WITHOUT ITS COVERAGE. The receipt total is a floor whenever
 *    a period is unreported, and the panel renders the figure and the sentence
 *    in one block for that reason.
 * 2. SHOW A HAND-ENTERED ALLOCATION AS A COMPUTED ONE. `computation_basis`
 *    travels with every allocation and the ledger reports
 *    `hasManualAllocation`; the banner below says so in words.
 * 3. TREAT A FAILED READ AS AN EMPTY FUND. Every read is registered with
 *    `ReadFailureLog` and disclosed by name. "This measure has received $0" is
 *    an urgent, actionable fact and a database error must never wear it.
 *
 * ============================================================================
 * TWO ROLE GATES, MATCHING THE ROUTES
 * ============================================================================
 *
 * `canWrite` (programs.write) shows the clerical controls. `canDecide`
 * (invoices.write, owner/admin) shows the buttons that approve, deny or pay —
 * the same split the routes enforce, so a member never sees a control that
 * would 403. The gate is the server's; this only avoids offering the door.
 */

type PageProps = { params: Promise<{ programId: string }> };

export default async function MeasureFundPage({ params }: PageProps) {
  const { programId } = await params;
  if (!isUuid(programId)) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");

  const reads = new ReadFailureLog();

  const membershipResult = await loadCurrentWorkspaceMembership(supabase, user.id);
  const membership = membershipResult.membership;
  if (!membership) notFound();
  const canWrite = canAccessWorkspaceAction("programs.write", membership.role);
  const canDecide = canAccessWorkspaceAction("invoices.write", membership.role);

  const programResult = await supabase
    .from("programs")
    .select("id, workspace_id, title, program_type, summary")
    .eq("id", programId)
    .eq("workspace_id", membership.workspace_id)
    .maybeSingle();

  // The one load-bearing read: `notFound()` says this program does not exist,
  // and a policy failure is not evidence of that.
  if (programResult.error) {
    throw new Error(`Could not read this program: ${programResult.error.message}`);
  }
  const program = programResult.data as
    | { id: string; workspace_id: string; title: string; program_type: string | null }
    | null;
  if (!program) return offerRecordWorkspaceSwitch("programs", programId, user.id, membership.workspace_id);

  if (program.program_type !== "local_measure") {
    return (
      <div className="space-y-6 p-6">
        <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">{program.title}</h1>
        <Link href={`/programs/${programId}`} className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <ArrowLeft className="h-4 w-4" />
          Back to the program
        </Link>
        <StateBlock
          tone="warning"
          title="Local measure required"
          description="A measure fund records a voter-approved tax, what it receives, how the ordinance splits it, and the claims cities and districts make against it. Change this program's type to Local measure to set one up."
        />
      </div>
    );
  }

  // A failed read may hide the entire list, including the fund ID. Keep only this
  // operator's pending entries across those responses, never the old ledger.
  const paymentScope = JSON.stringify([user.id, program.workspace_id, program.id, canDecide]);
  const fundResult = await supabase
    .from("measure_funds")
    .select(MEASURE_FUND_COLUMNS)
    .eq("program_id", program.id)
    .maybeSingle();
  const fundUnreadable = reads.check("the measure fund", fundResult);
  const fund = fundResult.data as
    | {
        id: string;
        currency_code: string;
        rate_label: string | null;
        ordinance_reference: string | null;
        // The oversight lane's two columns. Already in MEASURE_FUND_COLUMNS —
        // named here so the share control can be handed its initial state.
        public_share_enabled: boolean | null;
        public_share_token: string | null;
      }
    | null;

  if (fundUnreadable) {
    return (
      <RetentionEntries key={paymentScope} unavailable>
        <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">{program.title}</h1>
        <StateBlock
          tone="danger"
          title="Measure fund unavailable"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      </RetentionEntries>
    );
  }

  if (!fund) {
    return (
      <div className="space-y-6 p-6">
        <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">{program.title}</h1>
        <Link href={`/programs/${programId}`} className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <ArrowLeft className="h-4 w-4" />
          Back to {program.title}
        </Link>
        {canWrite ? (
          <MeasureFundSetup programId={program.id} measureId={null} />
        ) : (
          <StateBlock
            tone="info"
            title="No measure fund recorded"
            description="Someone with edit access needs to record the ordinance behind this program before the fund can track receipts and claims."
          />
        )}
      </div>
    );
  }

  const currencyCode = fund.currency_code || "USD";

  type Period = MeasureFundPeriodRecord & {
    id: string;
    period_label: string;
    fiscal_year_label: string;
    period_start: string;
    period_end: string;
  };
  const [periodsResult, recipientsResult, rulesResult, allocationsResult, claimsResult, moeResult, calendar] = await Promise.all([
    readMeasureRows<Period>((from, to) => supabase
      .from("measure_fund_periods")
      .select(MEASURE_FUND_PERIOD_COLUMNS, { count: "exact" })
      .eq("measure_fund_id", fund.id)
      .order("period_start").order("id").range(from, to)),
    readFundRecipients(supabase, fund.id),
    readFundRules(supabase, fund.id),
    readFundAllocations(supabase, fund.id),
    readMeasureRows<MeasureClaimRecord & { id: string }>((from, to) => supabase
      .from("measure_claims")
      .select(MEASURE_CLAIM_COLUMNS, { count: "exact" })
      .eq("measure_fund_id", fund.id)
      .order("submitted_on", { ascending: false, nullsFirst: false }).order("id").range(from, to)),
    readMeasureRows<MeasureMoeRecord>((from, to) => supabase
      .from("measure_moe_records")
      .select(MEASURE_MOE_COLUMNS, { count: "exact" })
      .eq("measure_fund_id", fund.id)
      .order("id").range(from, to)),
    // Only people who can enter a date need the workspace's day.
    canWrite || canDecide ? loadWorkspaceCalendar(supabase, program.workspace_id) : null,
  ]);
  // The date fields limit to the workspace day only when that day is known. The routes check again.
  const workspaceCalendar = calendar && verifiedCalendar(calendar);

  reads.check("the fund's periods", periodsResult);
  reads.check("the recipients", recipientsResult);
  reads.check("the ordinance rule versions", rulesResult);
  reads.check("the recorded allocations", allocationsResult);
  reads.check("the claims", claimsResult);
  reads.check("the maintenance-of-effort records", moeResult);

  // Totals, filing choices and amendment warnings share these reads. A partial
  // result could show available funds or invite a second entry for a saved claim.
  if (reads.any) {
    return (
      <RetentionEntries key={paymentScope} unavailable>
        <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">{program.title}</h1>
        <Link href={`/programs/${programId}`}>Back to {program.title}</Link>
        <StateBlock
          tone="danger"
          title="Fund records unavailable"
          description={`${reads.describe()} Refresh records before filing a claim, reviewing balances or changing the ordinance.`}
        />
      </RetentionEntries>
    );
  }

  const periods = periodsResult.data ?? [];
  const recipients = recipientsResult.data ?? [];
  const claimsById = new Map((claimsResult.data ?? []).map((claim) => [claim.id, claim]));
  const claimIds = [...claimsById.keys()];
  const periodsById = new Map(periods.map((period) => [period.id, period]));
  const [payments, basisValuesResult, claimDocumentsResult, attachableDocumentsResult] = await Promise.all([
    readRetentionPayments(supabase, claimsResult.data ?? [], "workspace"),
    readMeasureLinks<MeasureRecipientBasisValueRecord>(supabase, "measure_recipient_basis_values", MEASURE_RECIPIENT_BASIS_VALUE_COLUMNS,
      recipients.map((recipient) => recipient.id)),
    readMeasureLinks(supabase, "measure_claim_documents", MEASURE_CLAIM_DOCUMENT_COLUMNS, claimIds),
    supabase
      .from("kb_documents")
      .select("id, title")
      .eq("workspace_id", membership.workspace_id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  reads.check("retention payments", payments);
  reads.check("the apportionment figures", basisValuesResult);
  reads.check("the claims' backup documents", claimDocumentsResult);
  reads.check("the workspace's documents", attachableDocumentsResult);

  const receiptLedgerResult = buildMeasureReceiptLedger({ periodRead: toMeasureFundPeriodRead(periodsResult) });
  const allocationRows = allocationsResult.data ?? [];
  const claimLedgerResult = buildMeasureClaimLedger({
    claimRead: toMeasureClaimRead(claimsResult),
    payments: payments.data,
    paymentPeriods: periodsResult.data,
    allocations: allocationRows,
    periods,
  });
  const references = new Map<string, bigint>();
  if (claimLedgerResult.ok) {
    for (const line of claimLedgerResult.ledger.lines) {
      for (const p of line.payments ?? []) {
        if (p.current && p.reference) references.set(p.reference, (references.get(p.reference) ?? BigInt(0)) + moneyCents(p.amount));
      }
    }
  }
  const moeSummary = buildMeasureMoeSummary({ records: moeResult.data ?? [] });

  const ruleRows = rulesResult.data ?? [];
  const purposes = measurePurposeResolver({ periods, allocations: allocationRows, rules: ruleRows });
  const undistributed = undistributedMoney(allocationRows, ruleRows,
    basisValuesResult.data ? { recipients, basisValues: basisValuesResult.data } : undefined);
  const manual = manualCategoriesByPeriod(allocationRows);
  const periodRules = new Map(periods.map((period) => [period.id, readPeriodRule(ruleRows, period.period_start)]));
  const claimPeriods = periods.map((period) => ({
    id: period.id,
    periodLabel: period.period_label,
    fiscalYearLabel: period.fiscal_year_label,
    categories: categoriesForPeriod(period.id, periodRules.get(period.id)!, manual),
  }));

  function allocationForPeriod(periodId: string): MeasurePanelPeriod["allocation"] {
    const result = periodRules.get(periodId);
    if (!result?.ok) return { available: false, reason: "Check the allocation rule for this period." };
    if (!result.rule) return { available: false, reason: "No rule is on record for the start of this period." };
    if (isNarrativeRule(result.rule)) return { available: false, reason: "This period requires manual allocations." };
    const vintageDependentCategoryLabels = measureCategoriesNeedingBasisVintage(result.rule).map((category) => category.label);
    if (vintageDependentCategoryLabels.length > 0 && basisValuesResult.error) {
      return { available: false, reason: "Refresh the apportionment figures before allocating this period." };
    }
    return { available: true, vintageDependentCategoryLabels };
  }

  // Summary notices describe the latest period. The editor retains each period's rule.
  const latest = periods.at(-1);
  const latestRule = latest ? periodRules.get(latest.id) : null;
  const rule = latestRule?.ok ? latestRule.rule : null;
  const ruleUnreadableMessage = latestRule && !latestRule.ok ? latestRule.message : null;

  /*
   * WHAT THE AMENDMENT FORM NEEDS, AND WHY IT IS COUNTED HERE.
   *
   * `latestRuleRow` is the agency's most recent reading of its own ordinance —
   * the LATEST version, not the one in force at the last period, because an
   * amendment is written on top of the newest reading even when it takes effect
   * later.
   *
   * `filedCategoryReferences` is every category reference the fund's recorded
   * allocations and claims already point at. A category reference is the only
   * link between a recorded figure and the ordinance clause it came from, so a
   * reference missing from a new version can still apply to earlier periods.
   * The form asks staff to check those omissions before saving. The count is made
   * here because it is a count of rows, and a browser cannot count rows it was
   * never sent.
   */
  const latestRuleRow = ruleRows.reduce<{ rule: unknown; effective_from: string } | null>(
    (latest, row) => (!latest || row.effective_from > latest.effective_from ? row : latest),
    null
  );

  const filedByReference = new Map<string, { reference: string; allocations: number; claims: number }>();
  const countFiled = (categoryId: string | null | undefined, kind: "allocations" | "claims") => {
    const reference = (categoryId ?? "").trim();
    if (!reference) return;
    const row = filedByReference.get(reference) ?? { reference, allocations: 0, claims: 0 };
    row[kind] += 1;
    filedByReference.set(reference, row);
  };
  for (const allocation of allocationRows) countFiled(allocation.category_id, "allocations");
  for (const claim of ((claimsResult.data as Array<{ category_id: string | null }> | null) ?? [])) {
    countFiled(claim.category_id, "claims");
  }
  const filedCategoryReferences = [...filedByReference.values()].sort((left, right) =>
    left.reference.localeCompare(right.reference)
  );

  const recipientNameById = new Map(recipients.map((recipient) => [recipient.id, recipient.name]));
  const documentsByClaim = new Map<string, Array<{ id: string; kbDocumentId: string; title: string; documentRole: string }>>();
  const documentTitleById = new Map(
    ((attachableDocumentsResult.data as Array<{ id: string; title: string }> | null) ?? []).map((row) => [
      row.id,
      row.title,
    ])
  );
  for (const link of ((claimDocumentsResult.data as Array<{
    id: string;
    claim_id: string;
    kb_document_id: string;
    document_role: string;
  }> | null) ?? [])) {
    const list = documentsByClaim.get(link.claim_id) ?? [];
    list.push({
      id: link.id,
      kbDocumentId: link.kb_document_id,
      title: documentTitleById.get(link.kb_document_id) ?? "Attached document",
      documentRole: link.document_role,
    });
    documentsByClaim.set(link.claim_id, list);
  }

  const allocationRowCountByPeriod = new Map<string, number>();
  for (const allocation of ((allocationsResult.data as Array<{ period_id: string }> | null) ?? [])) {
    allocationRowCountByPeriod.set(allocation.period_id, (allocationRowCountByPeriod.get(allocation.period_id) ?? 0) + 1);
  }

  // The claim ledger is what a recipient is paid against and what an auditor
  // reconciles, so it is written to the cent, in the measure's declared
  // currency — never the browser's locale.
  const money = (value: number | string) => formatMoney(value, { precision: "cents", currency: currencyCode });

  return (
    <RetentionEntries key={paymentScope} unavailable={!claimLedgerResult.ok}>
      <Link href={`/programs/${programId}`} className="inline-flex items-center gap-2 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" />
        Back to {program.title}
      </Link>

      {reads.any ? (
        <StateBlock
          tone="danger"
          title="Some measure records unavailable"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      ) : null}

      <header>
        <h1 className="text-xl font-semibold [overflow-wrap:anywhere]">{program.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {fund.rate_label ? `${fund.rate_label} · ` : ""}
          {fund.ordinance_reference ?? "No ordinance reference recorded"} · {currencyCode}
        </p>
      </header>

      {ruleUnreadableMessage ? (
        <StateBlock
          tone="warning"
          title="Latest allocation rule review"
          description={ruleUnreadableMessage}
        />
      ) : null}

      {rule && isNarrativeRule(rule) ? (
        <StateBlock
          tone="info"
          title="Written allocation rule for the latest period"
          description="For that period, enter the allocations by hand. Claims use the categories recorded for the period you select."
        />
      ) : null}

      {receiptLedgerResult.ok ? (
        <MeasureFundPanel
          measureId={fund.id}
          currencyCode={currencyCode}
          ledger={receiptLedgerResult.ledger}
          canWrite={canWrite}
          workspaceCalendar={workspaceCalendar}
          periods={receiptLedgerResult.ledger.lines.map((line) => {
            // The ledger keeps only whether a source was noted. The edit form
            // needs the words, so they come from the period row itself.
            const row = periodsById.get(line.periodId ?? "");
            return {
              id: line.periodId ?? "",
              periodLabel: line.periodLabel,
              fiscalYearLabel: line.fiscalYearLabel,
              periodStart: line.periodStart,
              periodEnd: line.periodEnd,
              receivedAmount: line.receivedAmount,
              receivedOn: line.receivedOn,
              receiptSourceNote: row?.receipt_source_note?.trim() || null,
              forecastAmount: line.forecastAmount,
              forecastBasisNote: row?.forecast_basis_note?.trim() || null,
              varianceAmount: line.varianceAmount,
              allocationRowCount: allocationRowCountByPeriod.get(line.periodId ?? "") ?? 0,
              undistributed: undistributed.filter((held) => held.periodId === line.periodId),
              allocation: allocationForPeriod(line.periodId ?? ""),
            };
          })}
        />
      ) : (
        <StateBlock
          tone="danger"
          title="Fund receipts unavailable"
          description={`${receiptLedgerResult.message} This is a read failure, not an empty fund.`}
        />
      )}

      <RecipientComposer
        measureId={fund.id}
        canWrite={canWrite}
        recipients={recipients.map((recipient) => ({
          id: recipient.id,
          name: recipient.name,
          recipientKind: recipient.recipient_kind,
          externalReference: recipient.external_reference,
          isActive: recipient.is_active,
          inactiveNote: recipient.inactive_note,
        }))}
      />

      {basisValuesResult.error ? (
        <StateBlock tone="warning" title="Apportionment figures unavailable" description="Refresh the page before editing the figures or relying on a distribution that uses them." />
      ) : (
      <BasisValueEditor
        measureId={fund.id}
        canWrite={canWrite}
        recipients={recipients.map((recipient) => ({
          id: recipient.id,
          name: recipient.name,
          isActive: recipient.is_active,
        }))}
        periods={periods.map((period) => {
          const result = periodRules.get(period.id)!;
          return {
            id: period.id,
            periodLabel: period.period_label,
            fiscalYearLabel: period.fiscal_year_label,
            // The rule supplies the vintage. Stored figures never choose it.
            basisDefinitions: result.ok && result.rule && !isNarrativeRule(result.rule)
              ? result.rule.basisDefinitions : [],
            ...(!result.ok ? { unavailableMessage: "This period's allocation rule could not be read. Check the recorded rule before entering figures." } : {}),
          };
        })}
        basisValues={((basisValuesResult.data as Array<{
          id: string;
          recipient_id: string;
          basis_id: string;
          vintage_label: string;
          basis_value: number | string;
          basis_source_note: string;
          stated_on: string | null;
        }> | null) ?? []).map((value) => ({
          id: value.id,
          recipientId: value.recipient_id,
          basisId: value.basis_id,
          vintageLabel: value.vintage_label,
          basisValue: Number(value.basis_value),
          basisSourceNote: value.basis_source_note,
          statedOn: value.stated_on,
        }))}
      />
      )}

      <ClaimActivity>
        {claimLedgerResult.ok ? (
          <section className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <h2 className="text-base font-semibold">Claims against the fund</h2>
            <div className="mt-2 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-label text-muted-foreground">Asked for</div>
                <div className="text-lg font-semibold tabular-nums">
                  {money(claimLedgerResult.ledger.claimedGrossTotal)}
                </div>
                <div className="text-xs text-muted-foreground">{claimLedgerResult.ledger.claimedCount} {claimLedgerResult.ledger.claimedCount === 1 ? "claim" : "claims"}</div>
              </div>
              <div>
                <div className="text-label text-muted-foreground">Paid out</div>
                <div className="text-lg font-semibold tabular-nums">
                  {claimLedgerResult.ledger.paidOutTotal === null ? "Total unavailable" : money(claimLedgerResult.ledger.paidOutTotal)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {claimLedgerResult.ledger.paidCount} paid
                  {claimLedgerResult.ledger.retentionPaid === null
                    ? ". Later payments could not be loaded."
                    : claimLedgerResult.ledger.retentionPaid !== 0 && `, including ${money(claimLedgerResult.ledger.retentionPaid)} paid later`}
                </div>
              </div>
              <div>
                <div className="text-label text-muted-foreground">Waiting on us</div>
                <div className="text-lg font-semibold tabular-nums">
                  {money(claimLedgerResult.ledger.outstandingNetTotal)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {claimLedgerResult.ledger.awaitingDecisionCount} awaiting a decision
                </div>
              </div>
              <div>
                <div className="text-label text-muted-foreground">Left of what was allocated</div>
                <div className="text-lg font-semibold tabular-nums">
                  {claimLedgerResult.ledger.remainingAllocatedTotal === null
                    ? "Not determined"
                    : money(claimLedgerResult.ledger.remainingAllocatedTotal)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {claimLedgerResult.ledger.allocatedTotal === null
                    ? "No period has been allocated yet, so there is no ceiling to measure against."
                    : `Of ${money(claimLedgerResult.ledger.allocatedTotal)} allocated`}
                </div>
              </div>
            </div>

            {/* THE FIGURES THAT ARE REPORTED AND FOLDED INTO NO TOTAL. */}
            {claimLedgerResult.ledger.draftCount +
              claimLedgerResult.ledger.deniedCount +
              claimLedgerResult.ledger.withdrawnCount >
            0 ? (
              <p className="mt-3 text-xs text-muted-foreground">
                Not counted above: {counted(claimLedgerResult.ledger.draftCount, "draft")} worth{" "}
                {money(claimLedgerResult.ledger.draftNetTotal)}, {claimLedgerResult.ledger.deniedCount} denied worth{" "}
                {money(claimLedgerResult.ledger.deniedGrossTotal)}, {claimLedgerResult.ledger.withdrawnCount} withdrawn
                worth {money(claimLedgerResult.ledger.withdrawnGrossTotal)}.
              </p>
            ) : null}

            {claimLedgerResult.ledger.hasManualAllocation ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Some of the allocation figures behind these ceilings were entered by staff rather than computed from
                the ordinance rule.
              </p>
            ) : null}

            {claimLedgerResult.ledger.allocationsWithUnknownPeriodCount > 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {counted(claimLedgerResult.ledger.allocationsWithUnknownPeriodCount, "allocation belongs", "allocations belong")}{" "}
                to a period this page could not read, so the ceiling above is incomplete.
              </p>
            ) : null}

            {claimLedgerResult.ledger.overClaimedBuckets.length > 0 ? (
              <div className="mt-3 rounded-[0.5rem] border border-destructive/50 bg-destructive/5 p-3 text-sm">
                <p className="font-medium">
                  {counted(claimLedgerResult.ledger.overClaimedBuckets.length, "recipient and category pair has", "recipient and category pairs have")}{" "}
                  claimed more than was allocated.
                </p>
                <ul className="mt-1 space-y-1 text-xs">
                  {claimLedgerResult.ledger.overClaimedBuckets.map((bucket) => (
                    <li key={`${bucket.recipientId}-${bucket.categoryId}-${bucket.fiscalYearLabel}`}>
                      {recipientNameById.get(bucket.recipientId) ?? bucket.recipientId} · {bucket.categoryId} ·{" "}
                      {bucket.fiscalYearLabel}: over by {money(subtractMoney(0, bucket.remainingAllocated ?? 0))}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <ClaimListNote />
            <div className="mt-4 space-y-3">
              {claimLedgerResult.ledger.lines.map((line) => {
                const record = claimsById.get(line.claimId ?? "");
                const claimPeriod = periodsById.get(record?.period_id ?? "");
                return (
                  <ClaimDecisionControls
                    key={line.claimId}
                    retention={line.isPaid && line.retentionWithheld > 0
                      ? { payments: line.payments, references, userId: user.id, workspaceId: program.workspace_id, canPay: canDecide } : undefined}
                    measureId={fund.id}
                    currencyCode={currencyCode}
                    canDecide={canDecide && !claimDocumentsResult.error && !attachableDocumentsResult.error}
                    canWrite={canWrite && !claimDocumentsResult.error && !attachableDocumentsResult.error}
                    workspaceCalendar={workspaceCalendar}
                    attachableDocuments={
                      ((attachableDocumentsResult.data as Array<{ id: string; title: string }> | null) ?? []).map(
                        (document) => ({ id: document.id, title: document.title })
                      )
                    }
                    claim={{
                      id: line.claimId ?? "",
                      updatedAt: record?.updated_at ?? null,
                      periodLabel: claimPeriod?.period_label ?? null,
                      recordMismatch: !claimPeriod || claimPeriod.fiscal_year_label !== record?.fiscal_year_label ||
                        !recipientNameById.has(line.recipientId ?? ""),
                      claimReference: record?.claim_reference ?? null,
                      description: record?.description ?? null,
                      status: line.status,
                      recipientName: recipientNameById.get(line.recipientId ?? "") ?? "Unknown recipient",
                      categoryId: line.categoryId,
                      purposeLabel: record ? purposes?.claimLabel(record) ?? null : null,
                      fiscalYearLabel: line.fiscalYearLabel,
                      grossAmount: line.grossAmount,
                      netAmount: line.netAmount,
                      retentionWithheld: line.retentionWithheld,
                      submittedOn: line.submittedOn,
                      paidOn: line.paidOn,
                      decidedAt: line.decidedAt,
                      decisionNote: record?.decision_note ?? null,
                      denialReason: record?.denial_reason ?? null,
                      documentCount: claimDocumentsResult.error ? null : (documentsByClaim.get(line.claimId ?? "") ?? []).length,
                      documents: documentsByClaim.get(line.claimId ?? "") ?? [],
                    }}
                  />
                );
              })}
              {claimLedgerResult.ledger.lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">No claims have been filed against this measure yet.</p>
              ) : null}
            </div>

            {claimLedgerResult.ledger.paidWithNoDateCount > 0 ? (
              <StatusBadge tone="danger" className="mt-3">
                {claimLedgerResult.ledger.paidWithNoDateCount === 1
                  ? "One paid claim has no payment date."
                  : `${claimLedgerResult.ledger.paidWithNoDateCount} paid claims have no payment date.`}{" "}
                Check the original payment records before reporting payment dates.
              </StatusBadge>
            ) : null}
          </section>
        ) : (
          <StateBlock
            tone="danger"
            title="Fund claims unavailable"
            description={`${claimLedgerResult.message} This is a read failure, not a fund with no claims.`}
          />
        )}

        <ClaimComposer
          measureId={fund.id}
          canWrite={canWrite}
          currencyCode={currencyCode}
          recipients={recipients.map((recipient) => ({
            id: recipient.id,
            name: recipient.name,
            isActive: recipient.is_active,
          }))}
          periods={claimPeriods}
        />
      </ClaimActivity>

      <MoeEditor
        measureId={fund.id}
        canWrite={canWrite}
        currencyCode={currencyCode}
        summary={moeSummary}
        recipients={recipients.map((recipient) => ({ id: recipient.id, name: recipient.name }))}
        fiscalYearLabels={[...new Set(periods.map((period) => period.fiscal_year_label))]}
      />

      {/*
        THE OVERSIGHT RECORD — the only two ways anything about this fund
        leaves the workspace. Rendered for every member, not just writers: a
        viewer needs to be able to see WHETHER the page is published and to open
        the annual statement, and the card hides only the toggle behind
        `canWrite` (the route enforces it either way).
      */}
      <MeasurePublicShareControl
        measureId={fund.id}
        initialEnabled={Boolean(fund.public_share_enabled)}
        initialToken={fund.public_share_token}
        canWrite={canWrite}
        fiscalYearLabels={[...new Set(periods.map((period) => period.fiscal_year_label))].sort().reverse()}
      />

      {canWrite ? (
        <MeasureFundSetup
          programId={program.id}
          measureId={fund.id}
          ruleInForce={latestRuleRow?.rule ?? null}
          filedCategoryReferences={filedCategoryReferences}
        />
      ) : null}
    </RetentionEntries>
  );
}
