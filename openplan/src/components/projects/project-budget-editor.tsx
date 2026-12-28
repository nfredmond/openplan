"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/money/format";
import { compareMoney, moneyCents, moneyFromCents, type ExactMoneyAmount } from "@/lib/money/optional-amount";

/** Dollars and whole cents, with or without a dollar sign and thousands commas. Null when it cannot be read exactly. */
function readBudgetAmount(text: string): number | null {
  const plain = text.trim().replace(/^\$\s*/, "");
  if (!/^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(plain)) return null;
  const amount = Number(plain.replaceAll(",", ""));
  return amount > 0 ? amount : null;
}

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
  const [reason, setReason] = useState("");
  const [approvedOn, setApprovedOn] = useState("");
  const [saving, setSaving] = useState<"save" | "clear" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canWrite) return null;

  const hasBudget = currentBudget !== null;
  const needsDecision = hasBudget || previouslyCleared;

  async function save(budgetAmount: number | null) {
    setError(null);
    setMessage(null);
    if (hasBudget && budgetAmount !== null && compareMoney(budgetAmount, currentBudget) === 0) {
      setError("That is already the project budget.");
      return;
    }
    if (needsDecision && (!reason.trim() || !approvedOn)) {
      setError("Enter the reason for the change and the date it was approved.");
      return;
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
      setError(saveError instanceof Error ? saveError.message : "The project budget was not saved. Try again.");
    } finally {
      setSaving(null);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = readBudgetAmount(amount);
    if (parsed === null) {
      setMessage(null);
      setError("Enter a positive budget in dollars and whole cents, such as 560,000.00.");
      return;
    }
    void save(parsed);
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
            <Input id={`${fieldId}-amount`} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" autoComplete="off" />
          </div>
          {needsDecision ? (
            <div className="space-y-1.5">
              <label htmlFor={`${fieldId}-approved-on`} className={labelClass}>Date approved</label>
              <Input id={`${fieldId}-approved-on`} type="date" min="1800-01-01" value={approvedOn} onChange={(event) => setApprovedOn(event.target.value)} />
            </div>
          ) : null}
        </div>
        {needsDecision ? (
          <div className="space-y-1.5">
            <label htmlFor={`${fieldId}-reason`} className={labelClass}>Reason for the change</label>
            <Textarea id={`${fieldId}-reason`} rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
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
