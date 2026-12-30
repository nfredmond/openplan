"use client";

import { readTypedDecimal } from "@/lib/money/typed-amount";
import { useState } from "react";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import type { PeriodClaimCategories } from "@/lib/measures/claim-period";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useClaimActivity } from "./claim-activity";
import { MeasureField, MeasureSubmitFeedback, useMeasureSubmit } from "./measure-form-shell";

/** Staff choose a period before a category. Only the server authorizes filing. */
export function ClaimComposer({
  measureId,
  recipients,
  periods,
  currencyCode,
  canWrite,
}: {
  measureId: string;
  recipients: Array<{ id: string; name: string; isActive: boolean }>;
  periods: Array<{
    id: string;
    periodLabel: string;
    fiscalYearLabel: string;
    categories: PeriodClaimCategories;
  }>;
  currencyCode: string;
  canWrite: boolean;
}) {
  const { state, submit } = useMeasureSubmit();
  const { latest, report } = useClaimActivity();
  const [recipientId, setRecipientId] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [retentionPercent, setRetentionPercent] = useState("");
  const [claimReference, setClaimReference] = useState("");
  const [description, setDescription] = useState("");

  useLeaveWarning([amount, claimReference, description].some((value) => value.trim()));

  const activeRecipients = recipients.filter((recipient) => recipient.isActive);
  const selection = periods.find((period) => period.id === periodId)?.categories;
  const categories = selection?.ok ? selection.categories : [];
  const currentCategory = categories.some((category) => category.id === categoryId) ? categoryId : "";
  const entered = readTypedDecimal(amount, "claim amount");
  const canFile = canWrite && !state.busy && activeRecipients.some((recipient) => recipient.id === recipientId)
    && Boolean(currentCategory && entered.ok && entered.value);
  const guidance = !selection
    ? "Choose the period when the spending occurred to see its categories."
    : !selection.ok
      ? selection.message
      : selection.source === "ordinance_rule"
        ? "These categories come from the ordinance rule in effect at the start of this period."
        : "These categories come from allocations staff entered for this period. Check the recipient's funding before filing.";

  async function fileClaim(status: "draft" | "submitted") {
    if (!canFile || !entered.ok) return;
    report({ by: "form" });
    const created = await submit({
      url: `/api/measures/${measureId}/claims`,
      method: "POST",
      successMessage: status === "draft" ? "Draft claim saved." : "Claim submitted for review.",
      body: {
        recipientId,
        periodId,
        categoryId,
        amount: entered.value,
        retentionPercent: retentionPercent || undefined,
        claimReference: claimReference || undefined,
        description: description || undefined,
        status,
      },
    });
    if (created) {
      setAmount("");
      setClaimReference("");
      setDescription("");
    }
  }

  if (!canWrite) return null;

  if (!periods.length) {
    return (
      <section className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
        <h2 className="text-base font-semibold">New fund claim</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Open a period for the spending before filing a claim.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
      <h2 className="text-base font-semibold">New fund claim</h2>
      <p id="claim-category-source" role="status" className="mt-1 text-sm text-muted-foreground">
        {guidance}
      </p>
      {activeRecipients.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">An active recipient is required to file a claim.</p>
      ) : null}

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <MeasureField label="Recipient" htmlFor="claim-recipient">
          <select
            id="claim-recipient"
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
            value={recipientId}
            onChange={(event) => setRecipientId(event.target.value)}
          >
            <option value="">Choose…</option>
            {activeRecipients.map((recipient) => (
              <option key={recipient.id} value={recipient.id}>
                {recipient.name}
              </option>
            ))}
          </select>
        </MeasureField>

        <MeasureField label="Period" htmlFor="claim-period" hint="Which period the spending belongs to.">
          <select
            id="claim-period"
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
            value={periodId}
            onChange={(event) => {
              setPeriodId(event.target.value);
              setCategoryId("");
            }}
          >
            <option value="">Choose…</option>
            {periods.map((period) => (
              <option key={period.id} value={period.id}>
                {period.periodLabel} ({period.fiscalYearLabel})
              </option>
            ))}
          </select>
        </MeasureField>

        <MeasureField label="Category" htmlFor="claim-category">
          <select
            id="claim-category"
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
            value={currentCategory}
            disabled={categories.length === 0}
            aria-describedby="claim-category-source"
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">Choose…</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
        </MeasureField>

        {!entered.ok && <p role="alert">{entered.message}</p>}
        <MeasureField label={`Amount (${currencyCode})`} htmlFor="claim-amount">
          <Input
            id="claim-amount"
            type="text"
            inputMode="decimal"
            aria-invalid={!entered.ok}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </MeasureField>

        <MeasureField
          label="Retention %"
          htmlFor="claim-retention"
          hint="Leave empty if this fund withholds nothing."
        >
          <Input
            id="claim-retention"
            type="number"
            min="0"
            max="100"
            step="0.001"
            value={retentionPercent}
            onChange={(event) => setRetentionPercent(event.target.value)}
          />
        </MeasureField>

        <MeasureField label="Claimant's reference" htmlFor="claim-reference">
          <Input
            id="claim-reference"
            value={claimReference}
            onChange={(event) => setClaimReference(event.target.value)}
          />
        </MeasureField>

        <div className="md:col-span-3">
          <MeasureField label="What this claim is for" htmlFor="claim-description">
            <Textarea
              id="claim-description"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </MeasureField>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={!canFile}
          onClick={() => fileClaim("draft")}
        >
          Save as draft
        </Button>
        <Button
          type="button"
          disabled={!canFile}
          onClick={() => fileClaim("submitted")}
        >
          Submit the claim
        </Button>
        {/* A saved claim changed or discarded since makes "Draft claim saved." out of date. */}
        <MeasureSubmitFeedback state={latest?.by === "list" ? { ...state, message: null } : state} />
      </div>
    </section>
  );
}
