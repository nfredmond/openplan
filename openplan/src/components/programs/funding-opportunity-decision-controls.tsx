"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { changedFields } from "@/lib/api/changed-fields";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { moneyCents, moneyTextFromCents } from "@/lib/money/optional-amount";
import { readTypedAmount } from "@/lib/money/typed-amount";
import {
  FUNDING_OPPORTUNITY_DECISION_OPTIONS,
  type FundingOpportunityDecision,
} from "@/lib/programs/catalog";

function appendSuggestedText(existing: string, suggestion: string) {
  const normalizedExisting = existing.trim();
  const normalizedSuggestion = suggestion.trim();

  if (!normalizedSuggestion) {
    return existing;
  }

  if (normalizedExisting.includes(normalizedSuggestion)) {
    return existing;
  }

  return normalizedExisting ? `${normalizedExisting}\n\n${normalizedSuggestion}` : normalizedSuggestion;
}

export type FundingOpportunityDecisionModelingSupport = {
  title: string;
  summary: string;
  readinessNoteSuggestion: string;
  decisionRationaleSuggestion: string;
  recommendedNextActionTitle: string;
  recommendedNextActionSummary: string;
  recommendedDecisionState: FundingOpportunityDecision;
};

/**
 * The modeling advice helps make the pursue-or-skip call. Once an application
 * is under review, awarded or denied that call is behind it: an awarded grant
 * was still told to "keep monitoring" and offered "Set decision to Monitor".
 */
const PAST_THE_PURSUIT_CALL: readonly FundingOpportunityDecision[] = ["under_review", "awarded", "denied"];

function getDecisionLabel(value: FundingOpportunityDecision) {
  return (
    FUNDING_OPPORTUNITY_DECISION_OPTIONS.find((option) => option.value === value)?.label ?? value
  );
}

export function FundingOpportunityDecisionControls({
  opportunityId,
  initialDecisionState,
  initialExpectedAwardAmount,
  initialFitNotes,
  initialReadinessNotes,
  initialDecisionRationale,
  modelingSupport,
  awardHref = null,
}: {
  opportunityId: string;
  initialDecisionState: (typeof FUNDING_OPPORTUNITY_DECISION_OPTIONS)[number]["value"];
  initialExpectedAwardAmount?: number | string | null;
  initialFitNotes?: string | null;
  initialReadinessNotes?: string | null;
  initialDecisionRationale?: string | null;
  modelingSupport?: FundingOpportunityDecisionModelingSupport | null;
  /** Where to record the award once the decision is Awarded; null when an award record exists. */
  awardHref?: string | null;
}) {
  const router = useRouter();
  const [decisionState, setDecisionState] = useState(initialDecisionState);
  const [expectedAwardAmount, setExpectedAwardAmount] = useState(() => {
    if (initialExpectedAwardAmount == null) return "";
    try { return moneyTextFromCents(moneyCents(initialExpectedAwardAmount)); }
    catch { return String(initialExpectedAwardAmount); }
  });
  const [fitNotes, setFitNotes] = useState(initialFitNotes ?? "");
  const [readinessNotes, setReadinessNotes] = useState(initialReadinessNotes ?? "");
  const [decisionRationale, setDecisionRationale] = useState(initialDecisionRationale ?? "");
  const details = { decisionState, expectedAwardAmount, fitNotes, readinessNotes, decisionRationale };
  const [savedDetails, setSavedDetails] = useState(details);
  useLeaveWarning(Object.keys(changedFields(savedDetails, details, { expectedAwardAmount: "number" })).length > 0);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amountRefused, setAmountRefused] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const recommendedDecisionLabel = modelingSupport
    ? getDecisionLabel(modelingSupport.recommendedDecisionState)
    : null;
  const recommendationAlreadyApplied =
    modelingSupport?.recommendedDecisionState === decisionState;
  // Read from the form, so the advice returns if the planner moves the decision back.
  const adviceApplies = !PAST_THE_PURSUIT_CALL.includes(decisionState);

  async function handleSave() {
    setMessage(null);
    setError(null);

    // A wrong amount is refused here. Sent as null it would erase the saved one.
    const amount = readTypedAmount(expectedAwardAmount, "likely award amount");
    if (!amount.ok) {
      setError(amount.message);
      setAmountRefused(true);
      amountInput.current?.focus();
      return;
    }
    // Only what was changed here, so an older page does not undo a colleague's edit.
    const savedAmount = readTypedAmount(savedDetails.expectedAwardAmount, "likely award amount");
    const changed = changedFields(
      { ...savedDetails, expectedAwardAmount: savedAmount.ok ? savedAmount.value : undefined },
      { ...details, expectedAwardAmount: amount.value }
    );
    if (Object.keys(changed).length === 0) {
      setMessage("No changes to save.");
      return;
    }
    setIsSaving(true);

    try {
      const response = await fetch(`/api/funding-opportunities/${opportunityId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...changed,
          // Newly awarded: the call's own status follows. Saving notes later
          // must not undo a status the planner has since changed.
          ...(changed.decisionState === "awarded" ? { status: "awarded" } : {}),
        }),
      });

      const payload = (await response.json()) as {
        error?: string;
        opportunity?: { opportunity_status?: string };
      };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to save funding decision");
      }

      setSavedDetails(details);
      setMessage(
        decisionState !== "awarded" && payload.opportunity?.opportunity_status === "awarded"
          ? "Funding decision saved. The status is still Awarded. Change it under Edit details in Grants."
          : "Funding decision saved."
      );
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save funding decision");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <fieldset disabled={isSaving} className="min-w-0 rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
      <div className="space-y-3">
        <div className="grid gap-3 md:grid-cols-[180px_220px_minmax(0,1fr)] md:items-start">
          <div className="space-y-1.5">
            <label htmlFor={`funding-decision-${opportunityId}`} className="text-label font-semibold text-muted-foreground">
              Decision state
            </label>
            <select
              id={`funding-decision-${opportunityId}`}
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={decisionState}
              onChange={(event) =>
                setDecisionState(event.target.value as (typeof FUNDING_OPPORTUNITY_DECISION_OPTIONS)[number]["value"])
              }
            >
              {FUNDING_OPPORTUNITY_DECISION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`funding-expected-award-${opportunityId}`} className="text-label font-semibold text-muted-foreground">
              Likely award amount
            </label>
            <Input
              ref={amountInput}
              id={`funding-expected-award-${opportunityId}`}
              inputMode="decimal"
              placeholder="250000"
              value={expectedAwardAmount}
              aria-invalid={amountRefused || undefined}
              onChange={(event) => {
                setExpectedAwardAmount(event.target.value);
                setAmountRefused(false);
              }}
            />
          </div>
        </div>

        {modelingSupport && adviceApplies ? (
          <div className="border-l-2 border-sky-400/60 pl-4 text-sm">
            <div className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 text-sky-950 dark:text-sky-100">
                  <p className="text-label font-semibold text-sky-700 dark:text-sky-300">
                    Modeling-aware decision support
                  </p>
                  <p className="font-semibold">{modelingSupport.title}</p>
                  <p className="text-muted-foreground dark:text-sky-100/85">{modelingSupport.summary}</p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setReadinessNotes((current) =>
                        appendSuggestedText(current, modelingSupport.readinessNoteSuggestion)
                      )
                    }
                  >
                    Use in readiness notes
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setDecisionRationale((current) =>
                        appendSuggestedText(current, modelingSupport.decisionRationaleSuggestion)
                      )
                    }
                  >
                    Use in rationale
                  </Button>
                </div>
              </div>

              <div className="border-t border-sky-400/30 pt-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 text-sky-950 dark:text-sky-100">
                    <p className="text-label font-semibold text-sky-700 dark:text-sky-300">
                      Recommended next action
                    </p>
                    <p className="font-semibold">{modelingSupport.recommendedNextActionTitle}</p>
                    <p className="text-muted-foreground dark:text-sky-100/85">
                      {modelingSupport.recommendedNextActionSummary}
                    </p>
                    <p className="text-xs text-muted-foreground dark:text-sky-100/75">
                      This only updates the form until you save the decision.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={recommendationAlreadyApplied}
                      onClick={() => setDecisionState(modelingSupport.recommendedDecisionState)}
                    >
                      {recommendationAlreadyApplied
                        ? `Decision already set to ${recommendedDecisionLabel}`
                        : `Set decision to ${recommendedDecisionLabel}`}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1.5">
            <label htmlFor={`funding-fit-notes-${opportunityId}`} className="text-label font-semibold text-muted-foreground">
              Fit notes
            </label>
            <Textarea
              id={`funding-fit-notes-${opportunityId}`}
              rows={3}
              value={fitNotes}
              onChange={(event) => setFitNotes(event.target.value)}
              placeholder="Why this opportunity fits the project."
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`funding-readiness-notes-${opportunityId}`} className="text-label font-semibold text-muted-foreground">
              Readiness notes
            </label>
            <Textarea
              id={`funding-readiness-notes-${opportunityId}`}
              rows={3}
              value={readinessNotes}
              onChange={(event) => setReadinessNotes(event.target.value)}
              placeholder="What is ready, missing, or risky."
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`funding-decision-rationale-${opportunityId}`} className="text-label font-semibold text-muted-foreground">
              Decision rationale
            </label>
            <Textarea
              id={`funding-decision-rationale-${opportunityId}`}
              rows={3}
              value={decisionRationale}
              onChange={(event) => setDecisionRationale(event.target.value)}
              placeholder="Record why the team chose this decision state (monitor, pursue, under review, awarded, denied, or skip)."
            />
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={handleSave} disabled={isSaving}>
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save decision
        </Button>
        {message ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {awardHref && savedDetails.decisionState === "awarded" ? (
          <Link href={awardHref} className="text-sm font-semibold underline">
            Record the award
          </Link>
        ) : null}
      </div>
    </fieldset>
  );
}
