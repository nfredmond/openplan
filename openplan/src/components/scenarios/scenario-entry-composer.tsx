"use client";

import { InlineFormError } from "@/components/ui/form";
import { useMemo, useState } from "react";
import { inWords } from "@/lib/text/words";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { sameAnswer } from "@/lib/api/changed-fields";
import { GitCompareArrows, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ScenarioAssumptionFields, useTripFields } from "@/components/scenarios/scenario-assumption-fields";
import { applyAssumptionDraft, assumptionDraft, TripFieldError } from "@/lib/scenarios/assumption-draft";
import { SCENARIO_ENTRY_STATUSES, SCENARIO_ENTRY_TYPES, type ScenarioEntryStatus, type ScenarioEntryType } from "@/lib/scenarios/catalog";

type RunOption = {
  id: string;
  title: string;
  created_at: string;
};

type ScenarioEntryComposerProps = {
  scenarioSetId: string;
  hasBaseline: boolean;
  runs: RunOption[];
};

export function ScenarioEntryComposer({ scenarioSetId, hasBaseline, runs }: ScenarioEntryComposerProps) {
  const router = useRouter();
  const [entryType, setEntryType] = useState<ScenarioEntryType>(hasBaseline ? "alternative" : "baseline");
  const [label, setLabel] = useState("");
  const [summary, setSummary] = useState("");
  const [status, setStatus] = useState<ScenarioEntryStatus>("draft");
  const [attachedRunId, setAttachedRunId] = useState("");
  const fields = useTripFields();
  const assumptionId = "scenario-entry-assumptions";
  const [assumptions, setAssumptions] = useState(() => assumptionDraft({}));
  const [isSubmitting, setIsSubmitting] = useState(false);
  useLeaveWarning(Boolean(label.trim() || summary.trim() || attachedRunId) || !sameAnswer(assumptions, assumptionDraft({})));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canCreateBaseline = !hasBaseline;
  const entryTypeOptions = useMemo(
    () => SCENARIO_ENTRY_TYPES.filter((value) => value !== "baseline" || canCreateBaseline),
    [canCreateBaseline]
  );

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setIsSubmitting(true);

    try {
      const response = await fetch(`/api/scenarios/${scenarioSetId}/entries`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entryType,
          label,
          summary,
          status,
          attachedRunId: attachedRunId || undefined,
          assumptions: applyAssumptionDraft({}, assumptions),
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to create scenario entry");
      }

      setSaved(true);
      router.refresh();
      if (entryType === "baseline") {
        setEntryType("alternative");
      }
      setLabel("");
      setSummary("");
      setStatus("draft");
      setAttachedRunId("");
      setAssumptions(assumptionDraft({}));
    } catch (submitError) {
      if (submitError instanceof TripFieldError) {
        fields.refuse(`${assumptionId}-trips-${submitError.field}`, submitError.message);
        return;
      }
      setError(submitError instanceof Error ? submitError.message : "Failed to create scenario entry");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Add a baseline or alternative</h2>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
          <GitCompareArrows className="h-5 w-5" />
        </span>
      </div>

      <form className="mt-5" onSubmit={handleSubmit} onChange={() => setSaved(false)}><fieldset disabled={isSubmitting} className="min-w-0 space-y-4">
        <div className="grid gap-4 md:grid-cols-[0.9fr_1.1fr]">
          <div className="space-y-1.5">
            <label htmlFor="scenario-entry-type" className="text-sm font-medium">
              Entry type
            </label>
            <select
              id="scenario-entry-type"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={entryType}
              onChange={(event) => setEntryType(event.target.value as ScenarioEntryType)}
            >
              {entryTypeOptions.map((option) => (
                <option key={option} value={option}>
                  {inWords(option)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="scenario-entry-status" className="text-sm font-medium">
              Entry status
            </label>
            <select
              id="scenario-entry-status"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={status}
              onChange={(event) => setStatus(event.target.value as ScenarioEntryStatus)}
            >
              {SCENARIO_ENTRY_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {inWords(option)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="scenario-entry-label" className="text-sm font-medium">
            Label
          </label>
          <Input
            id="scenario-entry-label"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder={entryType === "baseline" ? "Existing conditions baseline" : "Alternative A"}
            required
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="scenario-entry-summary" className="text-sm font-medium">
            Summary
          </label>
          <Textarea
            id="scenario-entry-summary"
            rows={3}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="scenario-entry-run" className="text-sm font-medium">
            Attached run
          </label>
          <select
            id="scenario-entry-run"
            className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={attachedRunId}
            onChange={(event) => setAttachedRunId(event.target.value)}
          >
            <option value="">No run attached yet</option>
            {runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.title}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            A comparison needs a different run on the baseline and the alternative.
          </p>
        </div>

        <ScenarioAssumptionFields fields={fields} idPrefix={assumptionId} draft={assumptions} onChange={(draft) => { setError(null); setSaved(false); setAssumptions(draft); }} />

        <InlineFormError role="alert" error={error} />
        {saved ? <p role="status" className="text-sm text-muted-foreground">Saved.</p> : null}

        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Add scenario entry
        </Button>
      </fieldset></form>
    </article>
  );
}
