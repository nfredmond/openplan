"use client";

import { readTypedAmount } from "@/lib/money/typed-amount";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { sameAnswer } from "@/lib/api/changed-fields";
import { Loader2 } from "lucide-react";
import { useFieldRefusal } from "@/components/projects/use-field-refusal";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/money/format";
import { compareMoney, moneyCents, moneyFromCents, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { describeRequestFailure } from "@/lib/http/request-failure";

function budgetText(amount: ExactMoneyAmount | null): string {
  return amount === null ? "" : String(moneyFromCents(moneyCents(amount)));
}

/**
 * Enter the stated project budget, or change it with the reason and approval
 * date the route records as a project decision.
 */
export function ProjectBudgetEditor({
  projectId,
  currentBudget,
  previouslyCleared = false,
  canWrite,
}: {
  projectId: string;
  currentBudget: ExactMoneyAmount | null;
  canWrite: boolean;
  previouslyCleared?: boolean;
}) {
  const router = useRouter();
  const fieldId = useId();
  const [amount, setAmount] = useState(budgetText(currentBudget));
  const [savedAmount, setSavedAmount] = useState(amount);
  const [reason, setReason] = useState("");
  const [approvedOn, setApprovedOn] = useState("");
  const [saving, setSaving] = useState<"save" | "clear" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refusal = useFieldRefusal((field: "amount" | "reason" | "approved-on") => `${fieldId}-${field}`);

  useLeaveWarning(!sameAnswer(amount, savedAmount, "number") || Boolean(reason.trim() || approvedOn));

  if (!canWrite) return null;

  const hasBudget = currentBudget !== null;
  const needsDecision = hasBudget || previouslyCleared;

  async function save(budgetAmount: number | null) {
    setError(null);
    setMessage(null);
    refusal.clear();
    if (hasBudget && budgetAmount !== null && compareMoney(budgetAmount, currentBudget) === 0) {
      return refusal.refuse("amount", "That is already the project budget.");
    }
    if (needsDecision && (!reason.trim() || !approvedOn)) {
      return refusal.refuse(approvedOn ? "reason" : "approved-on", "Enter the reason for the change and the date it was approved.");
    }

    setSaving(budgetAmount === null ? "clear" : "save");
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          budgetAmount,
          budgetReplaces: hasBudget ? budgetText(currentBudget) : null,
          ...(needsDecision ? { budgetChangeReason: reason.trim(), budgetApprovedOn: approvedOn } : {}),
        }),
      }).catch(() => {
        throw new Error("The save could not be confirmed. Check your connection and try again.");
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      // Also after a refusal: another person's change is why most of them happen.
      router.refresh();
      if (!response.ok) throw new Error(body.error || "The project budget was not saved. Try again.");
      setAmount(budgetText(budgetAmount));
      setSavedAmount(budgetText(budgetAmount));
      setReason("");
      setApprovedOn("");
      setMessage(
        !needsDecision
          ? "Project budget saved."
          : budgetAmount === null
            ? "Project budget cleared and recorded in project decisions."
            : "Project budget changed and recorded in project decisions."
      );
    } catch (saveError) {
      setError(describeRequestFailure(saveError, "save the budget"));
    } finally {
      setSaving(null);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = readTypedAmount(amount, "budget");
    if (!parsed.ok || parsed.value === null || parsed.value <= 0 || parsed.value >= 1e12) {
      setMessage(null);
      setError(null);
      return refusal.refuse("amount", "Enter a positive budget in dollars and whole cents, such as 560,000.00.");
    }
    void save(parsed.value);
  }

  const labelClass = "text-label font-semibold text-muted-foreground";

  return (
    <article className="module-section-surface min-w-0 max-w-full" aria-labelledby={`${fieldId}-heading`}>
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 id={`${fieldId}-heading`} className="module-section-title">Project budget</h2>
          {hasBudget ? (
            <p className="module-section-description">
              Current budget {formatMoney(currentBudget, { precision: "cents" })}. OpenPlan does not verify the approval.
            </p>
          ) : null}
        </div>
      </div>

      <form className="mt-4 space-y-3" onSubmit={handleSubmit}>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={`${fieldId}-amount`} className={labelClass}>Budget amount</label>
            <Input id={`${fieldId}-amount`} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" autoComplete="off" {...refusal.propsFor("amount")} />
            {refusal.noteFor("amount")}
          </div>
          {needsDecision ? (
            <div className="space-y-1.5">
              <label htmlFor={`${fieldId}-approved-on`} className={labelClass}>Date approved</label>
              <Input id={`${fieldId}-approved-on`} type="date" min="1800-01-01" value={approvedOn} onChange={(event) => setApprovedOn(event.target.value)} {...refusal.propsFor("approved-on")} />
              {refusal.noteFor("approved-on")}
            </div>
          ) : null}
        </div>
        {needsDecision ? (
          <div className="space-y-1.5">
            <label htmlFor={`${fieldId}-reason`} className={labelClass}>Reason for the change</label>
            <Textarea id={`${fieldId}-reason`} rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} {...refusal.propsFor("reason")} />
            {refusal.noteFor("reason")}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={saving !== null}>
            {saving === "save" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {saving === "save" ? "Saving…" : hasBudget ? "Change budget" : "Save budget"}
          </Button>
          {hasBudget ? (
            <Button type="button" variant="outline" disabled={saving !== null} onClick={() => void save(null)}>
              {saving === "clear" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {saving === "clear" ? "Clearing…" : "Clear budget"}
            </Button>
          ) : null}
        </div>
        <ActionFeedback state={{ busy: saving !== null, error, details: null, message }} />
      </form>
    </article>
  );
}
