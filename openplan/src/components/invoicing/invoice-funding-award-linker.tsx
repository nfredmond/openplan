"use client";

import type { AwardCeilingReview } from "@/lib/invoicing/award-ceiling";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type FundingAwardOption = {
  id: string;
  title: string;
  projectId: string | null;
};

type InvoiceFundingAwardLinkerProps = {
  invoiceId: string;
  workspaceId: string;
  projectId: string | null;
  isFocusedRow?: boolean;
  currentFundingAwardId?: string | null;
  exactMatchFundingAwardId?: string | null;
  autoSelectExactMatch?: boolean;
  fundingAwards: FundingAwardOption[];
  canWrite: boolean;
};

export function InvoiceFundingAwardLinker({
  invoiceId,
  workspaceId,
  projectId,
  isFocusedRow = false,
  currentFundingAwardId = null,
  exactMatchFundingAwardId = null,
  autoSelectExactMatch = false,
  fundingAwards,
  canWrite,
}: InvoiceFundingAwardLinkerProps) {
  const router = useRouter();
  const [selectedFundingAwardId, setSelectedFundingAwardId] = useState(currentFundingAwardId ?? "");
  const [terms,setTerms]=useState<{award:{current_handoff_revision_id:string|null;latest_handoff_revision_id:string|null;currency_code:string|null};history:unknown}|null>(null);
  const [reviewed,setReviewed]=useState(false);
  const [error, setError] = useState<string | null>(null);
  // Review 95: relinking a claimed request can pass the new award's ceiling.
  // The route then asks why (422 over_award_ceiling); the reason waits here.
  const [ceilingWhy, setCeilingWhy] = useState<{ message: string; review: AwardCeilingReview } | null>(null);
  const [overCeilingNote, setOverCeilingNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedFundingAwardId, setLastSavedFundingAwardId] = useState<string | null>(null);
  const [lastSavedFundingAwardTitle, setLastSavedFundingAwardTitle] = useState<string | null>(null);

  const visibleFundingAwards = useMemo(
    () => fundingAwards.filter((award) => !projectId || !award.projectId || award.projectId === projectId),
    [fundingAwards, projectId]
  );

  useEffect(() => {
    setSelectedFundingAwardId(currentFundingAwardId ?? "");
  }, [currentFundingAwardId]);

  useEffect(() => {
    if (selectedFundingAwardId && !visibleFundingAwards.some((award) => award.id === selectedFundingAwardId)) {
      setSelectedFundingAwardId("");
    }
  }, [selectedFundingAwardId, visibleFundingAwards]);

  useEffect(() => {
    if ((selectedFundingAwardId || null) !== (lastSavedFundingAwardId || null)) {
      setLastSavedFundingAwardId(null);
      setLastSavedFundingAwardTitle(null);
    }
  }, [lastSavedFundingAwardId, selectedFundingAwardId]);

  const hasChanges = (selectedFundingAwardId || null) !== (currentFundingAwardId || null);
  const exactMatchAward = exactMatchFundingAwardId
    ? visibleFundingAwards.find((award) => award.id === exactMatchFundingAwardId) ?? null
    : null;
  const exactMatchSelected = Boolean(exactMatchAward && selectedFundingAwardId === exactMatchAward.id);
  const savedFundingAwardConfirmed = Boolean(
    lastSavedFundingAwardId && currentFundingAwardId && lastSavedFundingAwardId === currentFundingAwardId
  );

  useEffect(() => {
    if (!autoSelectExactMatch || currentFundingAwardId || !exactMatchAward || selectedFundingAwardId) {
      return;
    }

    setSelectedFundingAwardId(exactMatchAward.id);
  }, [autoSelectExactMatch, currentFundingAwardId, exactMatchAward, selectedFundingAwardId]);

  useEffect(()=>{let cancelled=false;setTerms(null);setReviewed(false);if(selectedFundingAwardId)void fetch(`/api/funding-awards/${selectedFundingAwardId}/handoff`,{cache:"no-store"}).then(async(r)=>{const data=await r.json();if(!r.ok)throw new Error(data.error);if(!cancelled)setTerms(data);}).catch((e)=>{if(!cancelled)setError(String(e));});return()=>{cancelled=true;};},[selectedFundingAwardId]);
  async function handleSave(note?: string) {
    if (!canWrite || !hasChanges) return;

    setError(null);
    setIsSaving(true);

    try {
      if(selectedFundingAwardId && !terms)throw new Error("Load award conditions before linking.");
      if(terms?.award.latest_handoff_revision_id && (!reviewed || !terms.award.current_handoff_revision_id))throw new Error("Review effective award terms before linking.");
      const response = await fetch(`/api/invoicing/invoices/${invoiceId}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          workspaceId,
          fundingAwardId: selectedFundingAwardId || null,
          awardHandoffRevisionId:terms?.award.current_handoff_revision_id ?? undefined,
          currencyCode:terms?.award.currency_code ?? undefined,
          ...(note ? { overCeilingNote: note, overCeilingReview: ceilingWhy?.review } : {}),
        }),
      });

      const payload = (await response.json()) as { error?: string; code?: string; overCeilingReview?: AwardCeilingReview };
      if (response.status === 422 && payload.code === "over_award_ceiling" && payload.overCeilingReview) {
        setCeilingWhy({ message: payload.error ?? "This would bring claims above the award ceiling.", review: payload.overCeilingReview });
        setOverCeilingNote("");
        return;
      }
      setCeilingWhy(null);
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update invoice funding award link");
      }

      const savedAward = visibleFundingAwards.find((award) => award.id === (selectedFundingAwardId || null)) ?? null;
      setLastSavedFundingAwardId(selectedFundingAwardId || null);
      setLastSavedFundingAwardTitle(savedAward?.title ?? null);
      if (typeof window !== "undefined") {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("focusInvoiceId", invoiceId);
        nextUrl.searchParams.set("relinkedInvoiceId", invoiceId);
        nextUrl.hash = `invoice-record-${invoiceId}`;
        window.history.replaceState(null, "", nextUrl.toString());
      }
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to update invoice funding award link");
    } finally {
      setIsSaving(false);
    }
  }

  if (!canWrite) {
    return null;
  }

  return (
    <div className="mt-3 rounded-[0.5rem] border border-border/60 bg-muted/15 px-3 py-3">
      <div className="flex flex-wrap items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-xl border border-border/60 bg-background/80 text-muted-foreground">
          <Link2 className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className="text-label font-semibold text-muted-foreground">Funding award link</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Attach this invoice to the correct award without leaving the billing register.
            </p>
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            {terms?.award.latest_handoff_revision_id?<details><summary>Review award terms for this binding</summary><pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(terms.history,null,2)}</pre><label><input type="checkbox" checked={reviewed} onChange={(e)=>setReviewed(e.target.checked)}/> I reviewed the current award conditions and currency.</label></details>:null}
      <select
              aria-label="Funding award link"
              className="module-select md:max-w-sm"
              value={selectedFundingAwardId}
              disabled={isSaving || Boolean(ceilingWhy)}
              onChange={(event) => setSelectedFundingAwardId(event.target.value)}
            >
              <option value="">No linked funding award</option>
              {visibleFundingAwards.map((award) => (
                <option key={award.id} value={award.id}>
                  {award.title}
                </option>
              ))}
            </select>

            <Button type="button" variant="outline" size="sm" onClick={() => void handleSave()} disabled={!hasChanges || isSaving || Boolean(ceilingWhy)}>
              {isSaving ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving link…
                </span>
              ) : (
                exactMatchSelected && !currentFundingAwardId
                  ? "Save exact funding link"
                  : "Save funding link"
              )}
            </Button>

            {exactMatchAward && !currentFundingAwardId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedFundingAwardId(exactMatchAward.id)}
                disabled={isSaving || Boolean(ceilingWhy)}
              >
                Use exact match
              </Button>
            ) : null}
          </div>

          {exactMatchAward && !currentFundingAwardId ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              {autoSelectExactMatch && exactMatchSelected
                ? `Exact match preloaded: ${exactMatchAward.title} is already selected because this focused invoice is the only active unlinked record on its project.`
                : `Exact match ready: this invoice is the only active unlinked record on its project, and ${exactMatchAward.title} is the only available funding award.`}
            </p>
          ) : null}

          {savedFundingAwardConfirmed && lastSavedFundingAwardTitle && !isFocusedRow ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              {`Funding link saved. This invoice is now attached to ${lastSavedFundingAwardTitle}.`}
            </p>
          ) : null}

          {visibleFundingAwards.length === 0 ? (
            <p className="text-xs text-muted-foreground">No funding awards are available for this invoice’s project yet.</p>
          ) : null}

          {ceilingWhy ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!overCeilingNote.trim()) return setError("Enter why this request is claimed above the award.");
                void handleSave(overCeilingNote.trim());
              }}
            >
              <p role="alert" className="text-xs text-foreground">{ceilingWhy.message}</p>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={`link-over-ceiling-note-${invoiceId}`}>
                Why claim above the award (required). This explanation appears on the worksheet.
                <Textarea id={`link-over-ceiling-note-${invoiceId}`} rows={2} maxLength={2000} required value={overCeilingNote} onChange={(event) => setOverCeilingNote(event.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={isSaving}>Save link with note</Button>
                <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setCeilingWhy(null)}>Cancel</Button>
              </div>
            </form>
          ) : null}

          {error ? <p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p> : null}
        </div>
      </div>
    </div>
  );
}
