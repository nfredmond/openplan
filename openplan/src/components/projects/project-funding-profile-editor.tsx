"use client";

import { useEffect, useRef, useState } from "react";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { changedFields, sameAnswer } from "@/lib/api/changed-fields";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { buildGrantsFundingNeedSavedHref } from "@/lib/operations/grants-links";
import { readTypedAmount } from "@/lib/money/typed-amount";
import { describeRequestFailure } from "@/lib/http/request-failure";

/** Postgres can hand a numeric over as text. */
const storedAmount = (value: number | string | null | undefined) => (value == null ? null : Number(value));
/** A saved amount as it goes back in its box: 50000.5 reads 50000.50. */
const boxAmount = (value: number | string | null | undefined) => (value == null ? "" : Number(value).toFixed(2).replace(/\.00$/, ""));

export function ProjectFundingProfileEditor({
  projectId,
  initialFundingNeedAmount,
  initialLocalMatchNeedAmount,
  initialNotes,
  confirmInGrants = false,
}: {
  projectId: string;
  initialFundingNeedAmount?: number | null;
  initialLocalMatchNeedAmount?: number | null;
  initialNotes?: string | null;
  /**
   * Grants shows this form only while a project has no funding need, so a save
   * with a need takes the form away. There, the page names the project as well.
   */
  confirmInGrants?: boolean;
}) {
  const router = useRouter();
  const [fundingNeedAmount, setFundingNeedAmount] = useState(boxAmount(initialFundingNeedAmount));
  const [localMatchNeedAmount, setLocalMatchNeedAmount] = useState(boxAmount(initialLocalMatchNeedAmount));
  const [notes, setNotes] = useState(initialNotes ?? "");
  const onPage = {
    fundingNeedAmount: storedAmount(initialFundingNeedAmount),
    localMatchNeedAmount: storedAmount(initialLocalMatchNeedAmount),
    notes: initialNotes ?? null,
  };
  const [seen, setSeen] = useState(onPage);
  const [saved, setSaved] = useState(onPage);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState({ need: false, match: false });

  // "2,500,000" is not a number to JSON, which sends it as null: a saved
  // need was erased and the page said it had saved. Refuse it instead.
  const need = readTypedAmount(fundingNeedAmount, "funding need");
  const match = readTypedAmount(localMatchNeedAmount, "local match need");

  useLeaveWarning(
    !need.ok || !match.ok || need.value !== saved.fundingNeedAmount ||
    match.value !== saved.localMatchNeedAmount || !sameAnswer(notes, saved.notes)
  );

  // The page reloaded its data. A field shows what it brought, unless something typed there is not saved yet.
  const arrived = changedFields(seen, onPage);
  if (Object.keys(arrived).length > 0) {
    setSeen(onPage);
    setSaved({ ...saved, ...arrived });
    if ("fundingNeedAmount" in arrived && need.ok && need.value === saved.fundingNeedAmount) {
      setFundingNeedAmount(boxAmount(initialFundingNeedAmount));
    }
    if ("localMatchNeedAmount" in arrived && match.ok && match.value === saved.localMatchNeedAmount) {
      setLocalMatchNeedAmount(boxAmount(initialLocalMatchNeedAmount));
    }
    if ("notes" in arrived && sameAnswer(notes, saved.notes)) setNotes(initialNotes ?? "");
  }

  // The first save adds summary cards above this form when the page refreshes,
  // which pushed the button and its answer out of view.
  const answerRef = useRef<HTMLDivElement>(null);
  const awaitingRefresh = useRef(false);
  useEffect(() => {
    if (!awaitingRefresh.current) return;
    awaitingRefresh.current = false;
    answerRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [seen]);

  async function handleSave() {
    setMessage(null);
    setError(null);

    setRefused({ need: !need.ok, match: !match.ok });
    if (!need.ok || !match.ok) {
      // Both reasons when both are wrong, and the keyboard goes to the first.
      setError([need, match].flatMap((amount) => (amount.ok ? [] : [amount.message])).join(" "));
      document.getElementById(need.ok ? "project-local-match-need-amount" : "project-funding-need-amount")?.focus();
      return;
    }
    // Only what was changed here, so an older page does not undo a colleague's edit.
    const form = { fundingNeedAmount: need.value, localMatchNeedAmount: match.value, notes: notes || null };
    const changes = changedFields(saved, form);
    if (Object.keys(changes).length === 0) {
      setMessage("No changes to save.");
      return;
    }
    setIsSaving(true);

    try {
      const response = await fetch(`/api/projects/${projectId}/funding-profile`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to save funding profile");
      }

      setSaved(form);
      // Said at once: Grants takes a while to load, and the button is live again.
      setMessage("Funding profile saved.");
      awaitingRefresh.current = true;
      if (confirmInGrants) router.replace(buildGrantsFundingNeedSavedHref(projectId));
      else router.refresh();
    } catch (saveError) {
      setError(describeRequestFailure(saveError, "save the funding profile"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <fieldset disabled={isSaving} className="min-w-0 rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="project-funding-need-amount" className="text-label font-semibold text-muted-foreground">Funding need</label>
          <Input id="project-funding-need-amount" value={fundingNeedAmount} onChange={(event) => { setFundingNeedAmount(event.target.value); setRefused((current) => ({ ...current, need: false })); }} inputMode="decimal" placeholder="2500000" aria-invalid={refused.need || undefined} aria-describedby="project-funding-need-hint" />
          <p id="project-funding-need-hint" className="text-xs text-muted-foreground">What awards must cover. Leave out local match.</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="project-local-match-need-amount" className="text-label font-semibold text-muted-foreground">Local match need</label>
          <Input id="project-local-match-need-amount" value={localMatchNeedAmount} onChange={(event) => { setLocalMatchNeedAmount(event.target.value); setRefused((current) => ({ ...current, match: false })); }} inputMode="decimal" placeholder="500000" aria-invalid={refused.match || undefined} />
        </div>
      </div>

      <div className="mt-3 space-y-1.5">
        <label htmlFor="project-funding-profile-notes" className="text-label font-semibold text-muted-foreground">Notes</label>
        <Textarea id="project-funding-profile-notes" rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Assumptions behind these amounts" />
      </div>

      <div ref={answerRef} className="mt-3 flex scroll-my-6 flex-wrap items-center gap-3">
        <Button type="button" onClick={handleSave} disabled={isSaving}>
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save funding profile
        </Button>
        {/* One renderer for every save outcome in the product — and the roles
            it carries are why a screen reader now hears this one at all. */}
        <ActionFeedback state={{ busy: isSaving, error, details: null, message }} />
      </div>
    </fieldset>
  );
}
