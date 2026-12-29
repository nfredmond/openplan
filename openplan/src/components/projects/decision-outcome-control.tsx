"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { changedFields } from "@/lib/api/changed-fields";
import { Loader2 } from "lucide-react";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { browserToday } from "@/lib/time/workspace-calendar";
import { describeRequestFailure } from "@/lib/http/request-failure";

/**
 * Record what became of a proposed project decision, and the day it was made.
 *
 * A decision logged as proposed had no way forward, so the board's vote became
 * a second decision that contradicted the first. This saves one outcome, once:
 * the route refuses a decision that already has one, and the row stops offering
 * the control. The reason and effects are prefilled and sent only when edited,
 * because nothing can edit them after the outcome is saved.
 */
export function DecisionOutcomeControl({
  projectId,
  decisionId,
  title,
  rationale,
  impactSummary,
  canWrite,
  today,
}: {
  projectId: string;
  decisionId: string;
  title: string;
  rationale: string;
  impactSummary: string | null;
  /** False for the read-only viewer tier. The route refuses them as well. */
  canWrite: boolean;
  /** Today on the workspace's calendar, or left out when it has none of its own. */
  today?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  /** What the form showed when it opened, so a refresh under it is never read as an edit. */
  const [initial, setInitial] = useState({ rationale: "", impactSummary: "" });
  const [draft, setDraft] = useState({ status: "", decidedOn: "", rationale: "", impactSummary: "" });
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Escape closes the form only while there is no typed reason or effect to lose.
  const focus = useInlineFormFocus<HTMLButtonElement>(open, () => {
    if (!isSaving && draft.rationale === initial.rationale && draft.impactSummary === initial.impactSummary) setOpen(false);
  });

  useLeaveWarning(open && Object.keys(changedFields({ status: "", decidedOn: "", ...initial }, draft)).length > 0);

  if (!canWrite) return null;

  if (!open) {
    return (
      <div className="mt-3">
        <Button
          ref={focus.triggerRef}
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Add outcome for ${title}`}
          onClick={() => {
            const words = { rationale, impactSummary: impactSummary ?? "" };
            setInitial(words);
            setDraft({ status: "", decidedOn: "", ...words });
            setError(null);
            setOpen(true);
          }}
        >
          Add outcome
        </Button>
      </div>
    );
  }

  const set = (change: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...change }));
  const id = (field: string) => `decision-outcome-${decisionId}-${field}`;
  const labelClassName = "text-label font-medium text-muted-foreground";

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.status) return setError("Choose approved or rejected.");
    if (!draft.decidedOn) return setError("Enter the date it was decided.");
    if (!draft.rationale.trim()) return setError("Enter the reason.");

    setIsSaving(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/records/${decisionId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recordType: "decision",
          status: draft.status,
          decidedOn: draft.decidedOn,
          ...(draft.rationale.trim() !== initial.rationale.trim() ? { rationale: draft.rationale.trim() } : {}),
          ...(draft.impactSummary.trim() !== initial.impactSummary.trim() ? { impactSummary: draft.impactSummary.trim() } : {}),
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "The outcome was not saved. Try again.");
      }

      setOpen(false);
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the outcome"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form
      ref={focus.formRef}
      onKeyDown={focus.onKeyDown}
      onSubmit={save}
      noValidate
      aria-label={`Outcome of ${title}`}
      className="mt-3 grid gap-3 rounded-[0.5rem] border border-border/70 bg-background/80 p-3 sm:grid-cols-2"
    >
      <div className="space-y-1">
        <label htmlFor={id("status")} className={labelClassName}>
          Outcome
        </label>
        <select
          id={id("status")}
          className="module-select"
          value={draft.status}
          disabled={isSaving}
          onChange={(event) => set({ status: event.target.value })}
        >
          <option value="">Choose one</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor={id("decidedOn")} className={labelClassName}>
          Date decided
        </label>
        <Input
          id={id("decidedOn")}
          type="date"
          max={today ?? browserToday()}
          value={draft.decidedOn}
          disabled={isSaving}
          onChange={(event) => set({ decidedOn: event.target.value })}
        />
      </div>
      <div className="space-y-1 sm:col-span-2">
        <label htmlFor={id("rationale")} className={labelClassName}>
          Reason
        </label>
        <Textarea
          id={id("rationale")}
          rows={3}
          maxLength={2000}
          value={draft.rationale}
          disabled={isSaving}
          onChange={(event) => set({ rationale: event.target.value })}
        />
      </div>
      <div className="space-y-1 sm:col-span-2">
        <label htmlFor={id("impactSummary")} className={labelClassName}>
          Expected effects
        </label>
        <Textarea
          id={id("impactSummary")}
          rows={2}
          maxLength={2000}
          value={draft.impactSummary}
          disabled={isSaving}
          onChange={(event) => set({ impactSummary: event.target.value })}
        />
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">An outcome cannot be changed once saved.</p>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={isSaving}>
          {isSaving ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </span>
          ) : (
            "Save outcome"
          )}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive sm:col-span-2">
          {error}
        </p>
      ) : null}
    </form>
  );
}
