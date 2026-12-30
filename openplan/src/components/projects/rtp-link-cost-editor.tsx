"use client";

/**
 * What this project costs in one plan, and which period of that plan pays for it.
 *
 * Without this control the whole fiscal-constraint check is unusable: the
 * migration and the route both accept a programmed cost, and nothing could
 * send one, so every plan in the product would have reported "not determined —
 * constrained projects have no cost recorded" forever. A complete engine no
 * planner can feed is the same defect as a complete feature no planner can
 * reach.
 *
 * The cost lives on the LINK, not on the project, because it is a property of
 * this project's placement in THIS plan. The same project can sit in two
 * cycles, in different periods, at different costs. That is also why the
 * control appears once per linked cycle rather than once on the project.
 */
import { readTypedAmount } from "@/lib/money/typed-amount";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2 } from "lucide-react";
import { useFieldRefusal } from "@/components/projects/use-field-refusal";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { changedFields, sameAnswer } from "@/lib/api/changed-fields";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/money/format";
import { describeRequestFailure } from "@/lib/http/request-failure";

export type RtpLinkCostBandOption = {
  id: string;
  label: string;
  startYear: number;
  endYear: number;
};

function numberToInput(value: number | string | null): string {
  if (value === null || value === undefined) return "";
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? String(value).trim() : "";
}

export function RtpLinkCostEditor({
  projectId,
  linkId,
  bands,
  initialEstimatedCost,
  initialCostBasisYear,
  initialHorizonBandId,
  canWrite,
}: {
  projectId: string;
  linkId: string;
  /** The periods declared by THIS link's cycle. Empty means the plan has none yet. */
  bands: ReadonlyArray<RtpLinkCostBandOption>;
  initialEstimatedCost: number | string | null;
  initialCostBasisYear: number | null;
  initialHorizonBandId: string | null;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [estimatedCost, setEstimatedCost] = useState(numberToInput(initialEstimatedCost));
  const [costBasisYear, setCostBasisYear] = useState(numberToInput(initialCostBasisYear));
  const [horizonBandId, setHorizonBandId] = useState(initialHorizonBandId ?? "");
  const storedCost = numberToInput(initialEstimatedCost);
  const [saved, setSaved] = useState({
    estimatedCost: storedCost ? Number(storedCost) : null,
    costBasisYear: initialCostBasisYear,
    horizonBandId: initialHorizonBandId,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refusal = useFieldRefusal((field: "cost") => `rtp-${field}-${linkId}`);

  useLeaveWarning(
    isOpen &&
      !(
        sameAnswer(estimatedCost, saved.estimatedCost, "number") &&
        sameAnswer(costBasisYear, saved.costBasisYear, "number") &&
        sameAnswer(horizonBandId, saved.horizonBandId)
      )
  );

  const band = bands.find((option) => option.id === initialHorizonBandId) ?? null;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    refusal.clear();

    const cost = readTypedAmount(estimatedCost, "programmed cost");
    if (!cost.ok) {
      return refusal.refuse("cost", cost.message);
    }

    const typed = {
      estimatedCost: cost.value,
      costBasisYear: costBasisYear.trim() ? Number(costBasisYear) : null,
      horizonBandId: horizonBandId || null,
    };
    const changed = changedFields(saved, typed);
    if (Object.keys(changed).length === 0) {
      setIsOpen(false);
      return;
    }

    setIsSaving(true);
    try {
      // An emptied field sends null, which means UNPRICED — deliberately not 0.
      // A zero here would make the plan's constrained total look complete while
      // this project's real cost was simply never entered. A field left alone
      // is not named, so an older page does not undo a colleague's edit.
      const response = await fetch(`/api/projects/${projectId}/rtp-links`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ linkId, ...changed }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Failed to save this project's programmed cost");

      setSaved(typed);
      setIsOpen(false);
      router.refresh();
    } catch (caught) {
      setError(describeRequestFailure(caught, "save the cost"));
    } finally {
      setIsSaving(false);
    }
  }

  const focus = useInlineFormFocus<HTMLButtonElement>(isOpen, () => {
    if (!isSaving) setIsOpen(false);
  });

  if (!isOpen) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs [overflow-wrap:anywhere]">
        <span className="text-muted-foreground">
          {storedCost ? (
            <>
              <span className="font-medium text-foreground">{formatMoney(storedCost, { precision: "auto" })}</span>
              {initialCostBasisYear ? ` in ${initialCostBasisYear} dollars` : null}
              {band ? ` · ${band.label}` : " · no period assigned"}
            </>
          ) : (
            // "Not priced" rather than "$0" — the distinction the whole fiscal
            // check turns on, stated where a planner will act on it.
            "No cost recorded for this plan, so it is not counted in the plan's total costs."
          )}
        </span>
        {canWrite ? (
          <Button ref={focus.triggerRef} type="button" variant="outline" size="sm" onClick={() => setIsOpen(true)}>
            {storedCost ? "Edit cost" : "Add cost"}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <form ref={focus.formRef} onKeyDown={focus.onKeyDown} onSubmit={handleSubmit} className="rounded-[0.5rem] border border-border/60 bg-muted/20 p-3"><fieldset disabled={isSaving} className="min-w-0 space-y-3">
      {error ? (
        <p role="alert" className="rounded-[0.4rem] border border-red-300/80 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`rtp-cost-${linkId}`} className="text-xs font-medium text-foreground">
            Programmed cost in this plan
          </label>
          <Input
            id={`rtp-cost-${linkId}`}
            type="text"
            inputMode="decimal"
            value={estimatedCost}
            onChange={(event) => setEstimatedCost(event.target.value)}
            {...refusal.propsFor("cost")}
          />
          {refusal.noteFor("cost")}
          <p className="text-label text-muted-foreground">Leave blank if the cost is not known yet.</p>
        </div>
        <div className="space-y-1">
          <label htmlFor={`rtp-cost-year-${linkId}`} className="text-xs font-medium text-foreground">
            Cost is in dollars of year
          </label>
          <Input
            id={`rtp-cost-year-${linkId}`}
            type="number"
            value={costBasisYear}
            onChange={(event) => setCostBasisYear(event.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor={`rtp-band-${linkId}`} className="text-xs font-medium text-foreground">
          Period of the plan that pays for it
        </label>
        {bands.length === 0 ? (
          <p className="text-label text-muted-foreground">
            This plan has no periods declared yet, so a cost cannot be assigned to one. Add the plan&apos;s
            horizon periods on the plan page first.
          </p>
        ) : (
          <select
            id={`rtp-band-${linkId}`}
            value={horizonBandId}
            onChange={(event) => setHorizonBandId(event.target.value)}
            className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">No period assigned</option>
            {bands.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label} ({option.startYear}–{option.endYear})
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={isSaving}>
          {isSaving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
          Save cost
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setIsOpen(false)} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </fieldset></form>
  );
}
