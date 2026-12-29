"use client";

import { useState } from "react";
import { inWords } from "@/lib/text/words";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { changedFields } from "@/lib/api/changed-fields";
import { SCENARIO_SET_STATUSES, type ScenarioSetStatus } from "@/lib/scenarios/catalog";

type ScenarioSetControlsProps = {
  scenarioSetId: string;
  title: string;
  summary: string | null;
  planningQuestion: string | null;
  status: string;
};

function FormError({ error }: { error: string | null }) {
  if (!error) return null;

  return (
    <p className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
      {error}
    </p>
  );
}

export function ScenarioSetControls({
  scenarioSetId,
  title: initialTitle,
  summary: initialSummary,
  planningQuestion: initialPlanningQuestion,
  status: initialStatus,
}: ScenarioSetControlsProps) {
  const router = useRouter();
  const [title, setTitle] = useState(initialTitle);
  const [summary, setSummary] = useState(initialSummary ?? "");
  const [planningQuestion, setPlanningQuestion] = useState(initialPlanningQuestion ?? "");
  const [status, setStatus] = useState(initialStatus as ScenarioSetStatus);
  const details = { title, summary: summary || null, planningQuestion: planningQuestion || null, status };
  const [savedDetails, setSavedDetails] = useState(details);
  // Only what was changed here, so an older page does not undo a colleague's edit.
  const changes = changedFields(savedDetails, details);
  useLeaveWarning(Object.keys(changes).length > 0);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (Object.keys(changes).length === 0) {
      setMessage("No changes to save.");
      return;
    }
    setMessage(null);
    setIsSaving(true);

    try {
      const response = await fetch(`/api/scenarios/${scenarioSetId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update scenario set");
      }

      setSavedDetails(details);
      setMessage("Saved.");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to update scenario set");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-heading">
        <h2 className="module-section-title">Edit scenario set</h2>
      </div>

      <form className="mt-5" onSubmit={handleSubmit}><fieldset disabled={isSaving} className="min-w-0 space-y-4">
        <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-1.5">
            <label htmlFor="scenario-set-title" className="text-sm font-medium">
              Title
            </label>
            <Input
              id="scenario-set-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="scenario-set-status" className="text-sm font-medium">
              Status
            </label>
            <select
              id="scenario-set-status"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={status}
              onChange={(event) => setStatus(event.target.value as ScenarioSetStatus)}
            >
              {SCENARIO_SET_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {inWords(option)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="scenario-set-summary" className="text-sm font-medium">
            Summary
          </label>
          <Textarea
            id="scenario-set-summary"
            rows={3}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="scenario-set-question" className="text-sm font-medium">
            Planning question
          </label>
          <Textarea
            id="scenario-set-question"
            rows={4}
            value={planningQuestion}
            onChange={(event) => setPlanningQuestion(event.target.value)}
          />
        </div>

        <FormError error={error} />

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="lg" disabled={isSaving}>
            {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save scenario set
          </Button>
          {message && Object.keys(changes).length === 0 ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
        </div>
      </fieldset></form>
    </article>
  );
}
