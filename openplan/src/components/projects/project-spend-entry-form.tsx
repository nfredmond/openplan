"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ReceiptText } from "lucide-react";
import type { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { decimalUnitsAtScale, parseExactDecimal } from "@/lib/money/optional-amount";
import type { ProjectSpendEntryRow } from "@/lib/projects/budget-queries";

/**
 * Inline form that records a direct-cost entry in the project spend ledger
 * (POST /api/projects/[projectId]/spend-entries). Attribution to a
 * deliverable is optional — an unattributed entry still counts at the
 * project level.
 *
 * Given an `entry`, the same fields correct that entry instead (PATCH), and
 * only the ones that changed since the form opened are sent.
 */
export function ProjectSpendEntryForm({
  projectId,
  deliverableOptions,
  entry,
  onClose,
  focus,
}: {
  projectId: string;
  deliverableOptions: Array<{ id: string; title: string }>;
  /** The saved entry to correct. Left out, the form records a new one. */
  entry?: ProjectSpendEntryRow;
  /** Called when a correction is saved or cancelled. */
  onClose?: () => void;
  /** Keyboard focus for a correction, which opens in place of its Edit button. */
  focus?: Pick<ReturnType<typeof useInlineFormFocus>, "formRef" | "onKeyDown">;
}) {
  const router = useRouter();
  const fieldId = useId();
  /** What the form showed when it opened. The page can refresh under it. */
  const [initial] = useState({
    amount: entry ? String(entry.amount) : "",
    description: entry?.description ?? "",
    entryDate: entry?.entry_date ?? "",
    vendorLabel: entry?.vendor_label ?? "",
    deliverableId: entry?.deliverable_id ?? "",
  });
  const [amount, setAmount] = useState(initial.amount);
  const [description, setDescription] = useState(initial.description);
  const [entryDate, setEntryDate] = useState(initial.entryDate);
  const [vendorLabel, setVendorLabel] = useState(initial.vendorLabel);
  const [deliverableId, setDeliverableId] = useState(initial.deliverableId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);

    // Fractions of a cent would be rounded by the ledger, so they are refused here.
    const exactAmount = parseExactDecimal(amount);
    if (!exactAmount || exactAmount.negative || decimalUnitsAtScale(exactAmount, 2, false) === null) {
      setError("Enter the amount as a number, such as 1250.00.");
      return;
    }
    const parsedAmount = Number(amount);
    if (!description.trim()) {
      setError("Enter a description.");
      return;
    }
    if (entry && !entryDate) {
      setError("Enter the date of this entry.");
      return;
    }
    const correction = {
      ...(parsedAmount !== Number(initial.amount) ? { amount: parsedAmount } : {}),
      ...(description.trim() !== initial.description.trim() ? { description } : {}),
      ...(entryDate !== initial.entryDate ? { entryDate } : {}),
      ...(vendorLabel.trim() !== initial.vendorLabel.trim() ? { vendorLabel: vendorLabel.trim() || null } : {}),
      ...(deliverableId !== initial.deliverableId ? { deliverableId: deliverableId || null } : {}),
    };
    if (entry && Object.keys(correction).length === 0) return onClose?.();

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/spend-entries`, {
        method: entry ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          entry
            ? { entryId: entry.id, ...correction }
            : {
                amount: parsedAmount,
                description,
                entryDate: entryDate || undefined,
                vendorLabel: vendorLabel || undefined,
                deliverableId: deliverableId || undefined,
              }
        ),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "The entry was not saved. Try again.");
      }

      if (entry) {
        onClose?.();
        router.refresh();
        return;
      }

      setAmount("");
      setDescription("");
      setEntryDate("");
      setVendorLabel("");
      setDeliverableId("");
      setMessage("Spend entry recorded.");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The entry was not saved. Try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const form = (
    <form
      ref={focus?.formRef}
      onKeyDown={isSubmitting ? undefined : focus?.onKeyDown}
      className={entry ? "mt-3 space-y-3 rounded-[0.5rem] border border-border/70 bg-background/80 p-3" : "mt-4 space-y-3"}
      onSubmit={handleSubmit}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${fieldId}-amount`} className="text-label font-semibold text-muted-foreground">Amount</label>
          <Input id={`${fieldId}-amount`} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="1250.00" required />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${fieldId}-entry-date`} className="text-label font-semibold text-muted-foreground">Entry date</label>
          <Input id={`${fieldId}-entry-date`} type="date" value={entryDate} onChange={(event) => setEntryDate(event.target.value)} />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${fieldId}-description`} className="text-label font-semibold text-muted-foreground">Description</label>
        <Input
          id={`${fieldId}-description`}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Traffic counts subconsultant, June progress"
          maxLength={2000}
          required
        />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${fieldId}-vendor`} className="text-label font-semibold text-muted-foreground">Vendor</label>
          <Input id={`${fieldId}-vendor`} value={vendorLabel} onChange={(event) => setVendorLabel(event.target.value)} placeholder="Optional vendor or subconsultant" maxLength={160} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${fieldId}-deliverable`} className="text-label font-semibold text-muted-foreground">Deliverable</label>
          <select
            id={`${fieldId}-deliverable`}
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={deliverableId}
            onChange={(event) => setDeliverableId(event.target.value)}
          >
            <option value="">Project level (no deliverable)</option>
            {deliverableOptions.map((deliverable) => (
              <option key={deliverable.id} value={deliverable.id}>
                {deliverable.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size={entry ? "sm" : undefined} disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : entry ? null : <ReceiptText className="h-4 w-4" />}
          {entry ? (isSubmitting ? "Saving…" : "Save changes") : "Record spend"}
        </Button>
        {entry ? (
          <Button type="button" variant="ghost" size="sm" disabled={isSubmitting} onClick={onClose}>
            Cancel
          </Button>
        ) : null}
      </div>
      {/* One renderer for every save outcome in the product — and the roles
          it carries are why a screen reader now hears this one at all. */}
      <ActionFeedback state={{ busy: isSubmitting, error, details: null, message }} />
    </form>
  );
  if (entry) return form;

  return (
    <article className="rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
          <ReceiptText className="h-4 w-4" />
        </span>
        <div>
          <p className="text-label font-semibold text-muted-foreground">Spend ledger</p>
          <h3 className="text-sm font-semibold text-foreground">New expenditure</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Direct costs such as subconsultant charges or expenses. Attributing a deliverable is optional.
          </p>
        </div>
      </div>

      {form}
    </article>
  );
}
