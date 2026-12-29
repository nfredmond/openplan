"use client";

import { useRef, useState } from "react";
import { counted } from "@/lib/text/words";
import { Button } from "@/components/ui/button";
import { STACKED_CELL, StackedCellLabel } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import type { MeasureMoeSummary } from "@/lib/measures/claims";
import { formatMoney } from "@/lib/money/format";
import { readTypedAmount } from "@/lib/money/typed-amount";
import { MeasureField, MeasureSubmitFeedback, useMeasureSubmit } from "./measure-form-shell";
import { browserToday } from "@/lib/time/workspace-calendar";

/**
 * Maintenance of effort — and the "not determined" that outranks.
 *
 * Most self-help ordinances forbid a recipient from replacing its own local
 * spending with measure money. This panel shows what the ordinance requires of
 * each body and what that body reported, and the DIFFERENCE ONLY WHERE BOTH ARE
 * PRESENT. Where either side is missing it says so and stops.
 *
 * The temptation this design refuses is the obvious one: treating a missing
 * reported figure as zero would print every quiet city as having abandoned its
 * local spending entirely, and treating a missing required figure as zero would
 * print every one of them as compliant. Both are statements about a public
 * body's finances that nothing in the database supports.
 *
 * NO VERDICT IS STORED. The status chips below are derived at read time from
 * the two figures; there is no compliance column for anything to promote, and
 * that is deliberate (see the migration header).
 *
 * The net figure is shown with its caveat attached, because one city's surplus
 * does not cover another city's shortfall — maintenance of effort binds each
 * body separately.
 */

export function MoeEditor({
  measureId,
  summary,
  recipients,
  fiscalYearLabels,
  currencyCode,
  canWrite,
}: {
  measureId: string;
  summary: MeasureMoeSummary;
  recipients: Array<{ id: string; name: string }>;
  fiscalYearLabels: string[];
  currencyCode: string;
  canWrite: boolean;
}) {
  const { state, submit } = useMeasureSubmit();
  const [recipientId, setRecipientId] = useState("");
  const [fiscalYearLabel, setFiscalYearLabel] = useState("");
  const [requiredAmount, setRequiredAmount] = useState("");
  const [reportedAmount, setReportedAmount] = useState("");
  const [basisNote, setBasisNote] = useState("");
  const [refused, setRefused] = useState<{ box: "required" | "reported"; message: string } | null>(null);
  const requiredInput = useRef<HTMLInputElement>(null);
  const reportedInput = useRef<HTMLInputElement>(null);

  const nameById = new Map(recipients.map((recipient) => [recipient.id, recipient.name]));
  // Maintenance-of-effort figures are compared against a required amount a
  // recipient is held to, so they are written to the cent, in the measure's
  // declared currency — never the browser's locale.
  const money = (value: number | null) =>
    formatMoney(value, { precision: "cents", currency: currencyCode });

  function refuse(box: "required" | "reported", message: string) {
    setRefused({ box, message });
    (box === "required" ? requiredInput : reportedInput).current?.focus();
  }

  async function record() {
    // A wrong entry is refused here. Read as blank it would be sent as a
    // withdrawal and erase the saved figure.
    const required = readTypedAmount(requiredAmount, "required amount");
    if (!required.ok) return refuse("required", required.message);
    const reported = readTypedAmount(reportedAmount, "reported amount");
    if (!reported.ok) return refuse("reported", reported.message);
    setRefused(null);
    const saved = await submit({
      url: `/api/measures/${measureId}/moe`,
      method: "POST",
      successMessage: "Maintenance-of-effort figures recorded.",
      body: {
        recipientId,
        fiscalYearLabel,
        // A blank side is left out, so the route keeps the figure already
        // saved for it. The two arrive months apart.
        ...(required.value === null ? {} : { requiredAmount: required.value }),
        ...(reported.value === null ? {} : { reportedAmount: reported.value }),
        basisNote,
        statedOn: browserToday(),
      },
    });
    if (saved) {
      setRequiredAmount("");
      setReportedAmount("");
    }
  }

  return (
    <section className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
      <h2 id="measure-moe" className="text-base font-semibold">Maintenance of effort</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        Whether each recipient kept spending its own money alongside the measure&rsquo;s. Compared only where both
        figures are recorded: {summary.comparableCount} of {summary.recordCount} records can be compared,
        {" "}{summary.notDeterminedCount} cannot.
        {summary.shortfallTotal !== null
          ? ` ${counted(summary.shortfallCount, "recipient")} reported less than required, totaling ${money(summary.shortfallTotal)}.`
          : summary.comparableCount > 0
            ? " No comparable record is short."
            : ""}
      </p>

      <div className="@container mt-4 overflow-x-auto" role="region" aria-labelledby="measure-moe" tabIndex={0}>
        <table role="table" className="block w-full text-sm @4xl:table">
          <thead role="rowgroup" className="hidden @4xl:table-header-group">
            <tr role="row" className="border-b border-border/70 text-left text-label text-muted-foreground">
              <th role="columnheader" scope="col" className="py-2 pr-4">Recipient</th>
              <th role="columnheader" scope="col" className="py-2 pr-4">Fiscal year</th>
              <th role="columnheader" scope="col" className="py-2 pr-4 text-right">Required</th>
              <th role="columnheader" scope="col" className="py-2 pr-4 text-right">Reported</th>
              <th role="columnheader" scope="col" className="py-2 pr-4 text-right">Difference</th>
              <th role="columnheader" scope="col" className="py-2">Status</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="block @4xl:table-row-group">
            {summary.lines.map((line) => (
              <tr
                key={`${line.recipientId}-${line.fiscalYearLabel}`}
                role="row"
                className="grid gap-2 border-b border-border/40 py-3 align-top @4xl:table-row @4xl:py-0"
              >
                <th role="rowheader" scope="row" className="block text-left font-medium [overflow-wrap:anywhere] @4xl:table-cell @4xl:py-3 @4xl:pr-4">
                  {nameById.get(line.recipientId ?? "") ?? line.recipientId}
                </th>
                <td role="cell" className={STACKED_CELL}>
                  <StackedCellLabel>Fiscal year</StackedCellLabel>
                  <span className="@4xl:whitespace-nowrap">{line.fiscalYearLabel}</span>
                </td>
                <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                  <StackedCellLabel>Required</StackedCellLabel>
                  <span>{money(line.requiredAmount)}</span>
                </td>
                <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                  <StackedCellLabel>Reported</StackedCellLabel>
                  <span>{money(line.reportedAmount)}</span>
                </td>
                <td role="cell" className={`${STACKED_CELL} tabular-nums @4xl:text-right`}>
                  <StackedCellLabel>Difference</StackedCellLabel>
                  <span>{line.differenceAmount === null ? "—" : money(line.differenceAmount)}</span>
                </td>
                <td role="cell" className={STACKED_CELL}>
                  <StackedCellLabel>Status</StackedCellLabel>
                  <div>
                    {line.status === "not_determined" ? (
                      <>
                        <StatusBadge tone="neutral">Not determined</StatusBadge>
                        <div className="mt-1 text-xs text-muted-foreground">{line.notDeterminedReason}</div>
                      </>
                    ) : line.status === "shortfall" ? (
                      <StatusBadge tone="danger">Short of the requirement</StatusBadge>
                    ) : (
                      <StatusBadge tone="success">Met</StatusBadge>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {summary.lines.length === 0 ? (
              <tr role="row" className="block @4xl:table-row">
                <td role="cell" colSpan={6} className="block py-4 text-muted-foreground @4xl:table-cell">
                  No maintenance-of-effort figures recorded yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {summary.netDifferenceTotal !== null ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Across the comparable records the difference nets to {money(summary.netDifferenceTotal)}. That number is
          not a compliance figure: maintenance of effort binds each body separately, so one recipient&rsquo;s
          surplus does not cover another&rsquo;s shortfall.
        </p>
      ) : null}

      {canWrite ? (
        <div className="mt-4 grid gap-3 rounded-[0.5rem] border border-border/70 p-4 md:grid-cols-5">
          <MeasureField label="Recipient" htmlFor="moe-recipient">
            <select
              id="moe-recipient"
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              value={recipientId}
              onChange={(event) => setRecipientId(event.target.value)}
            >
              <option value="">Choose…</option>
              {recipients.map((recipient) => (
                <option key={recipient.id} value={recipient.id}>
                  {recipient.name}
                </option>
              ))}
            </select>
          </MeasureField>

          <MeasureField label="Fiscal year" htmlFor="moe-year">
            <select
              id="moe-year"
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              value={fiscalYearLabel}
              onChange={(event) => setFiscalYearLabel(event.target.value)}
            >
              <option value="">Choose…</option>
              {fiscalYearLabels.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          </MeasureField>

          <MeasureField label="Required" htmlFor="moe-required" hint="Leave empty until the ordinance figure is known.">
            <Input
              id="moe-required"
              ref={requiredInput}
              inputMode="decimal"
              value={requiredAmount}
              aria-invalid={refused?.box === "required" || undefined}
              onChange={(event) => {
                setRequiredAmount(event.target.value);
                setRefused(null);
              }}
            />
          </MeasureField>

          <MeasureField label="Reported" htmlFor="moe-reported" hint="Leave empty until the recipient reports.">
            <Input
              id="moe-reported"
              ref={reportedInput}
              inputMode="decimal"
              value={reportedAmount}
              aria-invalid={refused?.box === "reported" || undefined}
              onChange={(event) => {
                setReportedAmount(event.target.value);
                setRefused(null);
              }}
            />
          </MeasureField>

          <MeasureField label="Where these come from" htmlFor="moe-basis">
            <Input id="moe-basis" value={basisNote} onChange={(event) => setBasisNote(event.target.value)} />
          </MeasureField>

          <div className="md:col-span-5 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={record}
              disabled={
                state.busy ||
                !recipientId ||
                !fiscalYearLabel ||
                !basisNote.trim() ||
                (!requiredAmount.trim() && !reportedAmount.trim())
              }
            >
              Record
            </Button>
            {refused ? (
              <p role="alert" className="text-sm text-destructive">
                {refused.message}
              </p>
            ) : (
              <MeasureSubmitFeedback state={state} />
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
