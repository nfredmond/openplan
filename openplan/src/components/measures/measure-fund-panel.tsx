"use client";

import { moneyCents } from "@/lib/money/optional-amount";
import { readTypedDecimal } from "@/lib/money/typed-amount";
import { useEffect, useRef, useState } from "react";
import { counted } from "@/lib/text/words";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { STACKED_CELL, StackedCellLabel } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { MeasureField, MeasureSubmitFeedback, useMeasureSubmit } from "./measure-form-shell";
import { useReimbursementCalendarDay } from "@/components/invoicing/use-reimbursement-calendar-day";
import type { MeasureReceiptLedger } from "@/lib/measures/receipts";
import type { UndistributedMoney } from "@/lib/measures/undistributed";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { formatMoney } from "@/lib/money/format";
import { timeZoneInputLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * The fund's periods: what arrived, what did not, and applying the ordinance.
 *
 * ============================================================================
 * THE COVERAGE SENTENCE IS NOT OPTIONAL
 * ============================================================================
 *
 * `receivedTotal` is a FLOOR whenever any period in the span is unreported or
 * the periods leave a calendar hole, and `coverage.isFloor` is the one field
 * that says so. The total and its qualifier are rendered by the same block
 * below — deliberately not two adjacent elements one edit could separate,
 * because "this fund has received $4.8M" beside a missing quarter is a number
 * the reader will treat as complete.
 *
 * A CLEARED AMOUNT IS NOT ZERO, AND A BLANK BOX IS NOT A CLEARED AMOUNT. Every
 * row once carried three empty inputs and a Save that sent them as they stood,
 * so pressing Save beside a recorded receipt erased its amount, date and
 * source and answered "Receipt recorded." Now a period is edited in one form
 * that opens on the saved values and sends only what changed. A blank amount
 * is never sent. Clearing a receipt is its own confirmed step, and zero is
 * still an amount somebody recorded.
 *
 * ============================================================================
 * AND A BLANK VINTAGE IS NOT AN EMPTY DISTRIBUTION
 * ============================================================================
 *
 * Leaving the vintage box empty used to allocate the period anyway, with every
 * return-to-source category held undistributed because "" matches no recorded
 * figure — cities allocated nothing, and a green "Period allocated" beside it.
 * The route refuses that now, for every caller. This panel refuses it BEFORE
 * the request, because the planner is standing here and the ordinance's own
 * category names are the part they can act on.
 *
 * Each period uses its own rule and its own stated edition. An amendment
 * may change which categories need population, mileage or other figures.
 */

export type MeasurePanelPeriod = {
  id: string;
  periodLabel: string;
  fiscalYearLabel: string;
  periodStart: string | null;
  periodEnd: string | null;
  receivedAmount: number | null;
  receivedOn: string | null;
  receiptSourceNote: string | null;
  forecastAmount: number | null;
  forecastBasisNote: string | null;
  varianceAmount: number | null;
  allocationRowCount: number;
  /** Money the saved allocation holds that no recipient was given. */
  undistributed: UndistributedMoney[];
  allocation: { available: true; vintageDependentCategoryLabels: string[] } | { available: false; reason: string };
};

/**
 * Receipt-ledger figures are reconciled against the agency's own adopted
 * forecast, so they are written to the cent and in the currency the measure
 * profile declares — never the browser's locale.
 */
function formatLedgerMoney(value: number | null, currencyCode: string): string {
  return formatMoney(value, { precision: "cents", currency: currencyCode, absent: "Not reported" });
}

function undistributedText({ categoryLabel, amount, reason }: UndistributedMoney, currencyCode: string): string {
  return `Not distributed: ${categoryLabel}, ${formatLedgerMoney(amount, currencyCode)}.${reason ? ` ${reason}` : ""}`;
}

type PeriodDraft = { amount: string; on: string; note: string; forecast: string; forecastNote: string };

function draftFromPeriod(period: MeasurePanelPeriod): PeriodDraft {
  return {
    amount: period.receivedAmount === null ? "" : String(period.receivedAmount),
    on: period.receivedOn ?? "",
    note: period.receiptSourceNote ?? "",
    forecast: period.forecastAmount === null ? "" : String(period.forecastAmount),
    forecastNote: period.forecastBasisNote ?? "",
  };
}

/**
 * What an edit would send: only the fields that differ from the saved period.
 *
 * `receivedAmount` is set here from a non-blank box or not at all, so a blank
 * draft cannot reach the route as a cleared amount. An unchanged receipt is
 * left out too, which keeps its recorder when only the forecast is edited.
 *
 * `today` is the workspace's calendar day, or "" when it is not known. Only a
 * date typed now is held to it: a later date saved earlier is left as it is,
 * so the rest of that period can still be edited.
 */
export function measurePeriodEdit(
  period: MeasurePanelPeriod,
  draft: PeriodDraft,
  today = ""
): { changes: Record<string, string | null> | null; problem: string | null } {
  const receipt = readTypedDecimal(draft.amount, "amount received");
  const adopted = readTypedDecimal(draft.forecast, "forecast");
  if (!receipt.ok) return { changes: null, problem: receipt.message };
  if (!adopted.ok) return { changes: null, problem: adopted.message };
  const amount = receipt.value ?? "";
  const note = draft.note.trim();
  const noteChanged = note !== (period.receiptSourceNote ?? "").trim();
  if (amount === "" && period.receivedAmount !== null) {
    return { changes: null, problem: "Enter the amount received. To remove the receipt, mark it as not reported." };
  }
  // A source saved earlier with no amount may stay as it is or be removed.
  // Only a new date or new source wording needs the amount it describes.
  if (amount === "" && (draft.on || (note !== "" && noteChanged))) {
    return { changes: null, problem: "Enter the amount received." };
  }
  if (today && draft.on > today && draft.on !== (period.receivedOn ?? "")) {
    return { changes: null, problem: "The date received is in the future." };
  }

  const changes: Record<string, string | null> = {};
  const differs = (value: string | null, saved: number | null) =>
    value === null || saved === null ? value !== saved : moneyCents(value) !== moneyCents(saved);
  if (differs(receipt.value, period.receivedAmount)) changes.receivedAmount = amount;
  if (draft.on !== (period.receivedOn ?? "")) changes.receivedOn = draft.on || null;
  if (noteChanged) changes.receiptSourceNote = note || null;
  if (differs(adopted.value, period.forecastAmount)) changes.forecastAmount = adopted.value;
  if (draft.forecastNote.trim() !== (period.forecastBasisNote ?? "").trim()) {
    changes.forecastBasisNote = draft.forecastNote.trim() || null;
  }
  return { changes: Object.keys(changes).length > 0 ? changes : null, problem: null };
}

function forecastDifferenceText(variance: number, currencyCode: string): string {
  if (variance === 0) return "Matches forecast";
  return `${formatLedgerMoney(Math.abs(variance), currencyCode)} ${variance > 0 ? "over" : "under"} forecast`;
}

export function MeasureFundPanel({
  measureId,
  currencyCode,
  ledger,
  periods,
  canWrite,
  workspaceCalendar = null,
}: {
  measureId: string;
  currencyCode: string;
  ledger: MeasureReceiptLedger;
  periods: MeasurePanelPeriod[];
  canWrite: boolean;
  /** Absent when the workspace calendar could not be read. The server then decides whether a date is in the future. */
  workspaceCalendar?: WorkspaceCalendar | null;
}) {
  const { state, submit } = useMeasureSubmit();
  const [openingPeriod, setOpeningPeriod] = useState(false);
  const [periodLabel, setPeriodLabel] = useState("");
  const [fiscalYearLabel, setFiscalYearLabel] = useState("");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [periodForecast, setPeriodForecast] = useState("");
  const [periodForecastNote, setPeriodForecastNote] = useState("");
  // `period` is the period as it stood when Edit was pressed. The draft is
  // compared with that copy, never the live rows, so a refresh that lands
  // while the form is open cannot turn an untouched box into a change.
  // `acted` says the latest action came from this form, so the form shows
  // only its own outcome.
  const [editing, setEditing] = useState<{ period: MeasurePanelPeriod; draft: PeriodDraft; acted: boolean } | null>(null);
  const [vintages, setVintages] = useState<Record<string, string>>({});
  const { confirm, confirmDialog } = useConfirmDialog();
  const editAmountInput = useRef<HTMLInputElement | null>(null);
  // Which button is working, so only that one says so.
  const [working, setWorking] = useState<"open" | "save" | null>(null);
  // The period whose allocation is the latest action, so its outcome is said in its own row.
  const [allocatedId, setAllocatedId] = useState<string | null>(null);

  const editingPeriod =
    editing && periods.some((period) => period.id === editing.period.id) ? editing.period : null;
  // The workspace's day, followed only while the edit form is open.
  const { today, refreshToday } = useReimbursementCalendarDay(canWrite ? workspaceCalendar : null, editing !== null);
  const edit = editing && editingPeriod ? measurePeriodEdit(editingPeriod, editing.draft, today) : null;
  const outcomeInForm = Boolean(editing?.acted && editingPeriod && canWrite);
  const editingPeriodId = editingPeriod?.id ?? null;

  // The form opens above the table, so the keyboard goes to it.
  useEffect(() => {
    if (editingPeriodId) editAmountInput.current?.focus();
  }, [editingPeriodId]);

  const setDraft = (patch: Partial<PeriodDraft>) =>
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current));
  const setEditActed = (acted: boolean) => setEditing((current) => (current ? { ...current, acted } : current));

  // Said once above the table, not in every row, and kept while the boxes fill: they point at it.
  const editionCategories = canWrite
    ? [
        ...new Set(
          periods.flatMap((period) =>
            period.receivedAmount !== null && period.allocation.available
              ? period.allocation.vintageDependentCategoryLabels
              : []
          )
        ),
      ]
    : [];

  const forecast = readTypedDecimal(periodForecast, "forecast");

  const canOpenPeriod =
    !state.busy && Boolean(periodLabel.trim() && fiscalYearLabel.trim() && periodStart && periodEnd) && forecast.ok;

  async function openPeriod() {
    if (!canOpenPeriod) return;
    setWorking("open");
    setAllocatedId(null);
    const created = await submit({
      url: `/api/measures/${measureId}/periods`,
      method: "POST",
      successMessage: "Period opened. It has no receipt recorded yet.",
      body: {
        periodLabel,
        fiscalYearLabel,
        periodStart,
        periodEnd,
        // Left out when blank: no forecast is "none adopted", never zero.
        ...(forecast.value ? { forecastAmount: forecast.value } : {}),
        ...(periodForecastNote.trim() ? { forecastBasisNote: periodForecastNote.trim() } : {}),
      },
    });
    if (created) {
      setPeriodLabel("");
      setPeriodStart("");
      setPeriodEnd("");
      setPeriodForecast("");
      setPeriodForecastNote("");
      setOpeningPeriod(false);
    }
  }

  async function savePeriodEdit() {
    if (!editingPeriod || !edit?.changes) return;
    setWorking("save");
    setAllocatedId(null);
    setEditActed(true);
    const saved = await submit({
      url: `/api/measures/${measureId}/periods`,
      method: "PATCH",
      successMessage: `${editingPeriod.periodLabel} saved.`,
      body: { periodId: editingPeriod.id, ...edit.changes },
    });
    if (saved) setEditing(null);
  }

  async function markNotReported(period: MeasurePanelPeriod) {
    const confirmed = await confirm({
      headline: "Receipt removal",
      prompt: `Mark ${period.periodLabel} as not reported?`,
      consequence: "Its amount, date and source are removed, and the fund total stops counting this period.",
      confirmLabel: "Mark as not reported",
      cancelLabel: "Keep the receipt",
    });
    if (!confirmed) return;
    setWorking(null);
    setAllocatedId(null);
    setEditActed(true);
    const cleared = await submit({
      url: `/api/measures/${measureId}/periods`,
      method: "PATCH",
      successMessage: `${period.periodLabel} is marked as not reported.`,
      // An explicit null is the route's "clear it". Nothing else sends one.
      body: { periodId: period.id, receivedAmount: null, receiptSourceNote: null },
    });
    if (cleared) setEditing(null);
  }

  async function allocatePeriod(period: MeasurePanelPeriod) {
    if (!period.allocation.available) return;
    const needsFigures = period.allocation.vintageDependentCategoryLabels.length > 0;
    const vintage = needsFigures ? vintages[period.id]?.trim() : undefined;
    if (needsFigures && !vintage) return;
    setWorking(null);
    setAllocatedId(period.id);
    setEditActed(false);
    await submit({
      url: `/api/measures/${measureId}/periods/${period.id}/allocate`,
      method: "POST",
      successMessage: "Period allocated from the ordinance rule in force.",
      successDetails: (payload) =>
        ((payload as { undistributed?: UndistributedMoney[] }).undistributed ?? [])
          .map((held) => undistributedText(held, currencyCode)).join(" ") || null,
      body: { mode: "descriptor", basisVintageLabel: vintage },
    });
  }

  // A reported zero is a report, so this counts periods, not money.
  const nothingReported = ledger.coverage.reportedPeriodCount === 0;

  return (
    <section className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="measure-receipts" className="text-base font-semibold">Fund receipts</h2>
          {/* THE TOTAL AND ITS COVERAGE, in one block on purpose. */}
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {nothingReported ? "Not reported yet" : formatLedgerMoney(ledger.receivedTotal, currencyCode)}
            {ledger.coverage.isFloor && !nothingReported ? <span className="text-base font-normal text-muted-foreground"> or more</span> : null}
          </p>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {nothingReported
              ? ledger.coverage.openedPeriodCount > 0
                ? `No receipt has been reported for ${ledger.coverage.missingPeriods.join(", ")}.`
                : null
              : ledger.coverage.isFloor
              ? `This is a floor, not the total. ${ledger.coverage.reportedPeriodCount} of ` +
                `${ledger.coverage.openedPeriodCount} periods have a reported receipt` +
                (ledger.coverage.missingPeriodCount > 0
                  ? `; no receipt has been reported for ${ledger.coverage.missingPeriods.join(", ")}`
                  : "") +
                (ledger.coverage.calendarGaps.length > 0
                  ? `; ${counted(ledger.coverage.calendarGaps.length, "stretch of the calendar is", "stretches of the calendar are")} covered by no period at all`
                  : "") +
                ". An unreported amount is not zero."
              : `Every one of the ${ledger.coverage.openedPeriodCount} periods opened has a reported receipt.`}
          </p>
          {ledger.varianceTotal !== null ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Against the agency&rsquo;s own adopted forecast: {formatLedgerMoney(ledger.varianceTotal, currencyCode)} across{" "}
              {ledger.comparablePeriodCount} of {ledger.coverage.openedPeriodCount} periods where both figures are
              recorded. OpenPlan does not forecast receipts.
            </p>
          ) : null}
        </div>

        {canWrite ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing(null);
              setOpeningPeriod((open) => !open);
            }}
          >
            {openingPeriod ? "Cancel" : "Open a period"}
          </Button>
        ) : null}
      </div>

      {openingPeriod && canWrite ? (
        <form
          aria-label="Open a period"
          className="mt-4 grid gap-3 rounded-[0.5rem] border border-border/70 p-4 md:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            void openPeriod();
          }}
        >
          <MeasureField label="Period name" htmlFor="period-label" hint="The agency's own name for it.">
            <Input id="period-label" value={periodLabel} onChange={(event) => setPeriodLabel(event.target.value)} />
          </MeasureField>
          <MeasureField label="Fiscal year" htmlFor="period-fy" hint="Named, never derived from the dates.">
            <Input id="period-fy" value={fiscalYearLabel} onChange={(event) => setFiscalYearLabel(event.target.value)} />
          </MeasureField>
          <MeasureField label="Starts" htmlFor="period-start">
            <Input id="period-start" type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} />
          </MeasureField>
          <MeasureField label="Ends" htmlFor="period-end">
            <Input id="period-end" type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
          </MeasureField>
          <MeasureField label="Adopted forecast" htmlFor="period-forecast" hint="Optional. The agency's own figure.">
            <Input
              id="period-forecast"
              type="text"
              inputMode="decimal"
              aria-invalid={!forecast.ok}
              value={periodForecast}
              onChange={(event) => setPeriodForecast(event.target.value)}
            />
          </MeasureField>
          <div className="md:col-span-3">
            <MeasureField label="Forecast source" htmlFor="period-forecast-note">
              <Input
                id="period-forecast-note"
                maxLength={2000}
                value={periodForecastNote}
                onChange={(event) => setPeriodForecastNote(event.target.value)}
              />
            </MeasureField>
          </div>
          {!forecast.ok ? (
            <p role="status" className="text-sm text-foreground md:col-span-4">
              {forecast.message}
            </p>
          ) : null}
          <div className="md:col-span-4">
            <Button type="submit" disabled={!canOpenPeriod}>
              {state.busy && working === "open" ? "Opening…" : "Open the period"}
            </Button>
          </div>
        </form>
      ) : null}

      {editing && editingPeriod && edit && canWrite ? (
        <form
          aria-label={`Edit ${editingPeriod.periodLabel}`}
          className="mt-4 grid gap-3 rounded-[0.5rem] border border-border/70 p-4 md:grid-cols-3"
          onSubmit={(event) => {
            event.preventDefault();
            void savePeriodEdit();
          }}
        >
          <h3 className="text-sm font-semibold md:col-span-3">{editingPeriod.periodLabel}</h3>
          <MeasureField label="Amount received" htmlFor="edit-received-amount">
            <Input
              id="edit-received-amount"
              ref={editAmountInput}
              type="text"
              inputMode="decimal"
              value={editing.draft.amount}
              onChange={(event) => setDraft({ amount: event.target.value })}
            />
          </MeasureField>
          <MeasureField
            label="Date received"
            htmlFor="edit-received-on"
            hint={workspaceCalendar ? `Today or earlier (${timeZoneInputLabel(workspaceCalendar)}).` : undefined}
          >
            <Input
              id="edit-received-on"
              type="date"
              // No limit beside a later date saved earlier, or the browser would hold back every other change.
              max={today && (editingPeriod.receivedOn ?? "") <= today ? today : undefined}
              value={editing.draft.on}
              onFocus={refreshToday}
              onChange={(event) => setDraft({ on: event.target.value })}
            />
          </MeasureField>
          <MeasureField label="Receipt source" htmlFor="edit-receipt-source">
            <Input
              id="edit-receipt-source"
              maxLength={2000}
              value={editing.draft.note}
              onChange={(event) => setDraft({ note: event.target.value })}
            />
          </MeasureField>
          <MeasureField label="Adopted forecast" htmlFor="edit-forecast" hint="Optional. The agency's own figure.">
            <Input
              id="edit-forecast"
              type="text"
              inputMode="decimal"
              value={editing.draft.forecast}
              onChange={(event) => setDraft({ forecast: event.target.value })}
            />
          </MeasureField>
          <div className="md:col-span-2">
            <MeasureField label="Forecast source" htmlFor="edit-forecast-note">
              <Input
                id="edit-forecast-note"
                maxLength={2000}
                value={editing.draft.forecastNote}
                onChange={(event) => setDraft({ forecastNote: event.target.value })}
              />
            </MeasureField>
          </div>
          {edit.problem ? (
            <p role="status" className="text-sm text-foreground md:col-span-3">
              {edit.problem}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 md:col-span-3">
            <Button type="submit" size="sm" disabled={state.busy || edit.changes === null}>
              {state.busy && working === "save" ? "Saving…" : "Save"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={state.busy} onClick={() => setEditing(null)}>
              Cancel
            </Button>
            {editingPeriod.receivedAmount !== null ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={state.busy}
                onClick={() => void markNotReported(editingPeriod)}
              >
                Mark as not reported
              </Button>
            ) : null}
          </div>
          {outcomeInForm ? (
            <div className="md:col-span-3">
              <MeasureSubmitFeedback state={state} />
            </div>
          ) : null}
        </form>
      ) : null}

      {editionCategories.length > 0 ? (
        <p id="measure-edition-note" className="mt-4 max-w-2xl text-sm text-foreground">
          Enter the edition of the figures the ordinance names, written as it is under Apportionment values.
          Without a match, recipients would be allocated nothing from {editionCategories.join(", ")}.
        </p>
      ) : null}

      {/* Six columns do not fit a phone, so a narrow panel stacks each period. The roles are written out because a table shown as a block loses them. */}
      <div className="@container mt-4 overflow-x-auto" role="region" aria-labelledby="measure-receipts" tabIndex={0}>
        <table role="table" className="block w-full text-sm @4xl:table">
          <thead role="rowgroup" className="hidden @4xl:table-header-group">
            <tr role="row" className="border-b border-border/70 text-left text-label text-muted-foreground">
              <th role="columnheader" scope="col" className="py-2 pr-4">Period</th>
              <th role="columnheader" scope="col" className="py-2 pr-4">Fiscal year</th>
              <th role="columnheader" scope="col" className="py-2 pr-4 text-right">Adopted forecast</th>
              <th role="columnheader" scope="col" className="py-2 pr-4 text-right">Received</th>
              <th role="columnheader" scope="col" className="py-2 pr-4">Allocation</th>
              {canWrite ? (
                <th role="columnheader" scope="col" className="py-2">
                  <span className="sr-only">Edit</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block @4xl:table-row-group">
            {periods.map((period) => {
              const categories = period.allocation.available ? period.allocation.vintageDependentCategoryLabels : [];
              const vintage = vintages[period.id] ?? "";
              const allocated = allocatedId === period.id;
              const vintageMissing = categories.length > 0 && !vintage.trim();
              return (
                <tr
                  key={period.id}
                  role="row"
                  className="grid gap-2 border-b border-border/40 py-3 align-top @4xl:table-row @4xl:py-0"
                >
                  <th role="rowheader" scope="row" className="block text-left font-normal @4xl:table-cell @4xl:py-3 @4xl:pr-4">
                    <div className="font-medium">{period.periodLabel}</div>
                    <div className="text-xs text-muted-foreground">
                      <span className="whitespace-nowrap">{formatWorkDeadlineDate(period.periodStart) ?? "Not recorded"}</span> to <span className="whitespace-nowrap">{formatWorkDeadlineDate(period.periodEnd) ?? "Not recorded"}</span>
                    </div>
                  </th>
                  <td role="cell" className={STACKED_CELL}>
                    <StackedCellLabel>Fiscal year</StackedCellLabel>
                    <span className="@4xl:whitespace-nowrap">{period.fiscalYearLabel}</span>
                  </td>
                  <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                    <StackedCellLabel>Adopted forecast</StackedCellLabel>
                    <div>
                      {period.forecastAmount === null ? (
                        <span className="text-muted-foreground">None adopted</span>
                      ) : (
                        formatLedgerMoney(period.forecastAmount, currencyCode)
                      )}
                      {period.forecastBasisNote ? (
                        <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{period.forecastBasisNote}</div>
                      ) : null}
                    </div>
                  </td>
                  <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                    <StackedCellLabel>Received</StackedCellLabel>
                    <div>
                      {period.receivedAmount === null ? (
                        <StatusBadge tone="warning">Not reported</StatusBadge>
                      ) : (
                        formatLedgerMoney(period.receivedAmount, currencyCode)
                      )}
                      {period.receivedOn ? (
                        <div className="text-xs text-muted-foreground"><span className="whitespace-nowrap">Received {formatWorkDeadlineDate(period.receivedOn)}</span></div>
                      ) : null}
                      {period.receiptSourceNote ? (
                        <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{period.receiptSourceNote}</div>
                      ) : null}
                      {period.varianceAmount !== null ? (
                        <div className="text-xs text-muted-foreground">
                          {forecastDifferenceText(period.varianceAmount, currencyCode)}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td role="cell" className={STACKED_CELL}>
                    <StackedCellLabel>Allocation</StackedCellLabel>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        {period.allocationRowCount === 0 ? "Not allocated" : counted(period.allocationRowCount, "allocation")}
                      </span>
                      {/* The answer just given names the edition used, which the saved period does not, so it is said alone. */}
                      {allocated && state.message ? null : period.undistributed.map((held) => (
                        <p key={held.categoryId} className="mt-1 text-xs text-amber-700 dark:text-amber-300 [overflow-wrap:anywhere]">
                          {undistributedText(held, currencyCode)}
                        </p>
                      ))}
                      {canWrite && period.receivedAmount !== null ? !period.allocation.available ? (
                        <p className="mt-1 text-xs text-muted-foreground">{period.allocation.reason}</p>
                      ) : (
                        <div className="mt-1 space-y-2">
                          {categories.length > 0 ? (
                            <MeasureField label={`Edition for ${period.periodLabel}`} htmlFor={`basis-vintage-${period.id}`}>
                              <Input
                                id={`basis-vintage-${period.id}`}
                                aria-describedby="measure-edition-note"
                                value={vintage}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setVintages((current) => ({ ...current, [period.id]: value }));
                                }}
                              />
                            </MeasureField>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-auto min-h-9 max-w-full whitespace-normal"
                            disabled={state.busy || vintageMissing}
                            onClick={() => allocatePeriod(period)}
                          >
                            {state.busy && allocated ? "Applying…" : period.allocationRowCount > 0 ? "Recompute" : "Apply the ordinance"}
                          </Button>
                          {allocated ? <MeasureSubmitFeedback state={state} /> : null}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  {canWrite ? (
                    <td role="cell" className="block @4xl:table-cell @4xl:py-3">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Edit ${period.periodLabel}`}
                        disabled={state.busy}
                        onClick={() => {
                          setOpeningPeriod(false);
                          setEditing({ period, draft: draftFromPeriod(period), acted: false });
                        }}
                      >
                        Edit
                      </Button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
            {periods.length === 0 ? (
              <tr role="row" className="block @4xl:table-row">
                <td role="cell" colSpan={canWrite ? 6 : 5} className="block py-6 text-center text-sm text-muted-foreground @4xl:table-cell">
                  No periods have been opened yet. A fund with no periods has not been told anything, which is
                  not the same as a fund that has received nothing.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* An outcome is shown in the edit form or a period's row only when it came from there. */}
      {outcomeInForm || allocatedId ? null : (
        <div className="mt-3">
          <MeasureSubmitFeedback state={state} />
        </div>
      )}
      {confirmDialog}
    </section>
  );
}
