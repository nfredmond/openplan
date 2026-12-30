"use client";

import type { AwardCeilingReview } from "@/lib/invoicing/award-ceiling";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fixedAwardLinkMessage, invoiceAwardLinkIsFixed } from "@/lib/invoicing/invoice-records";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import { InvoiceAwardTermsReview, readInvoiceAwardTerms, type InvoiceAwardTerms } from "./invoice-award-terms";

type FundingAwardOption = {
  id: string;
  title: string;
  projectId: string | null;
  spendingStatus?: string | null;
  closureBasis?: string | null;
  managed?: boolean;
  /** The funder rescinded it: a saved link stays readable, and no other request may be put on it. */
  rescinded?: boolean;
};

type InvoiceFundingAwardLinkerProps = {
  invoiceId: string;
  workspaceId: string;
  projectId: string | null;
  isFocusedRow?: boolean;
  currentFundingAwardId?: string | null;
  /** The request was made under recorded award terms, so it keeps its award. */
  hasRecordedTerms?: boolean;
  /** The request's status. An approved or paid request keeps the award it is on. */
  requestStatus?: string | null;
  exactMatchFundingAwardId?: string | null;
  autoSelectExactMatch?: boolean;
  fundingAwards: FundingAwardOption[];
  canWrite: boolean;
};

function isOpenAward(award: FundingAwardOption) {
  return ["active", "not_started", "delayed"].includes(award.spendingStatus ?? "");
}

/** Only explicitly historical, unmanaged closures allow manual record entry. */
function isLinkProtected(award: FundingAwardOption) {
  return award.spendingStatus === "fully_spent" && (
    award.managed !== false || !["recorded_on_import", "unrecorded_legacy"].includes(award.closureBasis ?? "")
  );
}

function awardLabel(award: FundingAwardOption) {
  if (award.rescinded) return `${award.title} (rescinded)`;
  if (award.spendingStatus === "fully_spent") {
    return `${award.title} (closed${isLinkProtected(award) ? "" : "; historical entry"})`;
  }
  return isOpenAward(award) ? award.title : `${award.title} (spending status unknown)`;
}

/** A different invoice or workspace must not inherit an earlier selection or review. */
export function InvoiceFundingAwardLinker(props: InvoiceFundingAwardLinkerProps) {
  const scope = JSON.stringify([props.invoiceId, props.workspaceId, props.projectId, props.canWrite]);
  return <InvoiceFundingAwardLinkerSession key={scope} {...props} />;
}

function InvoiceFundingAwardLinkerSession({
  invoiceId,
  workspaceId,
  projectId,
  isFocusedRow = false,
  currentFundingAwardId = null,
  hasRecordedTerms = false,
  requestStatus = null,
  exactMatchFundingAwardId = null,
  autoSelectExactMatch = false,
  fundingAwards,
  canWrite,
}: InvoiceFundingAwardLinkerProps) {
  const router = useRouter();
  const selectedLabelId = useId();
  const recoveryId = useId();
  const conflictAlert = useRef<HTMLParagraphElement>(null);
  const [selectedFundingAwardId, setSelectedFundingAwardId] = useState(currentFundingAwardId ?? "");
  const managedAwards = useRef(new Set<string>());
  const [termsRead, setTermsRead] = useState<{ key: string; data: InvoiceAwardTerms } | null>(null);
  const [reviewedTermsKey, setReviewedTermsKey] = useState<string | null>(null);
  const [hasManualSelection, setHasManualSelection] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Review 95: relinking a claimed request can pass the new award's ceiling.
  // The route then asks why (422 over_award_ceiling); the reason waits here.
  const [ceilingWhy, setCeilingWhy] = useState<{ message: string; review: AwardCeilingReview } | null>(null);
  const [overCeilingNote, setOverCeilingNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [linkConflict, setLinkConflict] = useState(false);
  const [lastSavedFundingAwardId, setLastSavedFundingAwardId] = useState<string | null>(null);
  const [lastSavedFundingAwardTitle, setLastSavedFundingAwardTitle] = useState<string | null>(null);

  const visibleFundingAwards = useMemo(
    () => fundingAwards.filter((award) => award.id === currentFundingAwardId || !projectId || !award.projectId || award.projectId === projectId),
    [fundingAwards, projectId, currentFundingAwardId]
  );

  useEffect(() => {
    setSelectedFundingAwardId(currentFundingAwardId ?? "");
    setHasManualSelection(false);
    setLinkConflict(false);
    setTermsRead(null);
    setReviewedTermsKey(null);
    setError(null);
    setCeilingWhy(null);
    setOverCeilingNote("");
  }, [currentFundingAwardId]);

  const currentAward = fundingAwards.find((award) => award.id === currentFundingAwardId);
  const currentAwardUnavailable = Boolean(currentFundingAwardId && !currentAward);
  const selectedAward = visibleFundingAwards.find((award) => award.id === selectedFundingAwardId);
  const cannotBeChosen = (award: FundingAwardOption) => isLinkProtected(award) || Boolean(award.rescinded && award.id !== currentFundingAwardId);
  const currentAwardClosed = Boolean(currentAward && isLinkProtected(currentAward));
  const linkFixed = hasRecordedTerms || invoiceAwardLinkIsFixed(requestStatus, currentFundingAwardId);
  const currentLinkProtected = currentAwardClosed || linkFixed;
  const selectedLinkProtected = Boolean(selectedAward && cannotBeChosen(selectedAward));
  const linkChangeBlocked = currentAwardUnavailable || currentLinkProtected || selectedLinkProtected || Boolean(selectedFundingAwardId && !selectedAward);

  useEffect(() => {
    if (currentLinkProtected || (selectedFundingAwardId !== currentFundingAwardId && selectedFundingAwardId && (!selectedAward || selectedLinkProtected))) {
      setSelectedFundingAwardId(currentFundingAwardId ?? "");
      setTermsRead(null);
      setReviewedTermsKey(null);
      setCeilingWhy(null);
      setOverCeilingNote("");
    }
  }, [currentFundingAwardId, currentLinkProtected, selectedFundingAwardId, selectedAward, selectedLinkProtected]);

  useEffect(() => {
    if ((selectedFundingAwardId || null) !== (lastSavedFundingAwardId || null)) {
      setLastSavedFundingAwardId(null);
      setLastSavedFundingAwardTitle(null);
    }
  }, [lastSavedFundingAwardId, selectedFundingAwardId]);

  const hasChanges = (selectedFundingAwardId || null) !== (currentFundingAwardId || null);
  const exactMatchAward = exactMatchFundingAwardId
    ? visibleFundingAwards.find((award) => award.id === exactMatchFundingAwardId && isOpenAward(award) && !award.rescinded) ?? null
    : null;
  const exactMatchSelected = Boolean(exactMatchAward && selectedFundingAwardId === exactMatchAward.id);
  const showSelectedAward = hasChanges && (!exactMatchSelected || Boolean(currentFundingAwardId));
  const savedFundingAwardConfirmed = Boolean(
    lastSavedFundingAwardId && currentFundingAwardId && lastSavedFundingAwardId === currentFundingAwardId
  );

  useEffect(() => {
    if (currentFundingAwardId || hasManualSelection) return;
    setSelectedFundingAwardId(autoSelectExactMatch && isFocusedRow && exactMatchAward ? exactMatchAward.id : "");
  }, [autoSelectExactMatch, isFocusedRow, currentFundingAwardId, exactMatchAward, hasManualSelection]);

  const selectedManaged = selectedAward?.managed;
  const awardProjectId = selectedAward?.projectId ?? null;
  const termsSourceKey = JSON.stringify([workspaceId, projectId, selectedFundingAwardId, awardProjectId, selectedManaged]);
  const terms = termsRead?.key === termsSourceKey ? termsRead.data : null;
  const termsReviewKey = terms ? JSON.stringify([
    selectedFundingAwardId, terms.award.current_handoff_revision_id,
    terms.award.latest_handoff_revision_id, terms.award.currency_code, terms.effectiveTerms,
  ]) : null;
  const reviewed = Boolean(termsReviewKey && reviewedTermsKey === termsReviewKey);
  const termsBlocked = linkConflict || Boolean(selectedFundingAwardId && (!terms || (terms.award.latest_handoff_revision_id && (!terms.effectiveTerms || !reviewed))));

  useEffect(() => {
    let cancelled = false;
    setTermsRead(null);
    setReviewedTermsKey(null);
    setError(null);
    setCeilingWhy(null);
    setOverCeilingNote("");
    if (canWrite && selectedFundingAwardId && !linkChangeBlocked) {
      void fetch(`/api/funding-awards/${selectedFundingAwardId}/handoff`, { cache: "no-store" })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Award conditions could not be loaded.");
          const validated = readInvoiceAwardTerms(data, workspaceId, { fundingAwardId: selectedFundingAwardId, projectId, awardProjectId, managed: selectedManaged === true || managedAwards.current.has(selectedFundingAwardId) });
          if (!cancelled) {
            if (validated.award.latest_handoff_revision_id) managedAwards.current.add(selectedFundingAwardId);
            setTermsRead({ key: termsSourceKey, data: validated });
          }
        })
        .catch((loadError) => {
          if (!cancelled) setError(describeReadFailure(loadError, "load the award conditions"));
        });
    }
    return () => { cancelled = true; };
  }, [canWrite, selectedFundingAwardId, linkChangeBlocked, workspaceId, projectId, awardProjectId, selectedManaged, termsSourceKey]);

  // The disabled Save button loses focus. Keep the conflict and the next step in view.
  useEffect(() => {
    if (!linkConflict || !error) return;
    const alert = conflictAlert.current;
    alert?.focus({ preventScroll: true });
    alert?.scrollIntoView?.({ block: "center", behavior: "instant" });
  }, [linkConflict, error]);

  function selectAward(awardId: string) {
    if (linkConflict || isSaving || ceilingWhy || currentLinkProtected || currentAwardUnavailable) return;
    const nextAward = visibleFundingAwards.find((award) => award.id === awardId);
    if (awardId && (!nextAward || cannotBeChosen(nextAward))) return;
    setHasManualSelection(true);
    if (awardId === selectedFundingAwardId) return;
    setSelectedFundingAwardId(awardId);
    setTermsRead(null);
    setReviewedTermsKey(null);
    setError(null);
    setCeilingWhy(null);
    setOverCeilingNote("");
  }

  async function handleSave(note?: string) {
    if (!canWrite || !hasChanges || isSaving || linkChangeBlocked || linkConflict) return;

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
          reviewedLink: {
            projectId,
            fundingAwardId: currentFundingAwardId,
            awardProjectId: terms?.award.project_id ?? null,
          },
          ...(terms?.award.current_handoff_revision_id ? {
            awardHandoffRevisionId: terms.award.current_handoff_revision_id,
            currencyCode: terms.award.currency_code,
          } : {}),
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
        // Reloading cannot fix a number already in use, so the form stays open.
        if (response.status === 409 && payload.code !== "duplicate_invoice_number") {
          setLinkConflict(true);
          setReviewedTermsKey(null);
        }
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
      setError(describeRequestFailure(submitError, "update the award link"));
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
              Choose an award, review its conditions, then save the link. A project match does not establish reimbursement eligibility.
            </p>
          </div>

          {!projectId && terms?.award.project_id && hasChanges ? (
            <p className="text-sm">Saving this link will also assign this invoice to the award’s project.</p>
          ) : null}
          {selectedFundingAwardId && !linkChangeBlocked && !terms && !error ? <p role="status" className="text-xs text-muted-foreground">Loading award conditions.</p> : null}
          {terms && !terms.award.latest_handoff_revision_id ? <p className="text-xs text-muted-foreground">No award conditions are recorded. Reimbursement eligibility remains unassessed.</p> : null}
          {terms?.award.latest_handoff_revision_id && !terms.effectiveTerms ? <p role="alert">No effective award terms are available. Reimbursement cannot be saved against this managed award.</p> : null}

          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            {terms?.effectiveTerms ? (
              <details>
                <summary>Review current award conditions</summary>
                <p className="text-xs">Current version: {terms.names.get(terms.award.current_handoff_revision_id ?? "")}.</p>
                <p className="text-xs">Currency: {terms.award.currency_code ?? "not recorded"}.</p>
                <InvoiceAwardTermsReview terms={terms.effectiveTerms} names={terms.names} />
                <label><input type="checkbox" checked={reviewed} disabled={linkConflict} onChange={(event) => setReviewedTermsKey(event.target.checked ? termsReviewKey : null)} /> I reviewed the current award conditions and currency.</label>
              </details>
            ) : null}
            <select
              aria-label="Funding award link"
              aria-describedby={selectedAward ? selectedLabelId : undefined}
              className="module-select md:max-w-sm"
              value={selectedFundingAwardId}
              disabled={linkConflict || isSaving || Boolean(ceilingWhy) || currentLinkProtected || currentAwardUnavailable}
              onChange={(event) => selectAward(event.target.value)}
            >
              <option value="">No linked funding award</option>
              {currentFundingAwardId && !currentAward ? <option value={currentFundingAwardId}>Saved award details unavailable</option> : null}
              {visibleFundingAwards.map((award) => (
                <option key={award.id} value={award.id} disabled={cannotBeChosen(award)}>
                  {awardLabel(award)}
                </option>
              ))}
            </select>

            {!ceilingWhy ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void handleSave()} disabled={!hasChanges || isSaving || linkChangeBlocked || termsBlocked} aria-busy={isSaving}>
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Save funding link
              </Button>
            ) : null}

            {exactMatchAward && !currentFundingAwardId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => selectAward(exactMatchAward.id)}
                disabled={linkConflict || isSaving || Boolean(ceilingWhy)}
              >
                Use suggested award
              </Button>
            ) : null}
          </div>

          {selectedAward && showSelectedAward ? (
            <p id={selectedLabelId} className="text-sm [overflow-wrap:anywhere]">
              Selected award: <strong>{awardLabel(selectedAward)}</strong>
            </p>
          ) : null}
          {exactMatchAward && !currentFundingAwardId ? (
            <p id={exactMatchSelected ? selectedLabelId : undefined} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {exactMatchSelected
                ? `Suggested award selected: ${exactMatchAward.title}. Review its conditions and save to attach this invoice.`
                : `Suggested award: ${exactMatchAward.title}. Review its conditions before linking this invoice.`}
            </p>
          ) : null}

          {currentFundingAwardId ? <p id={selectedAward && !hasChanges ? selectedLabelId : undefined} className="text-xs [overflow-wrap:anywhere]">Saved award: {currentAward ? awardLabel(currentAward) : "details unavailable"}.</p> : null}
          {currentAwardUnavailable ? <p className="text-xs text-muted-foreground">Saved award details are unavailable. Reload before changing the funding link.</p> : null}
          {linkFixed ? <p className="text-xs text-muted-foreground">{hasRecordedTerms ? "A request made under recorded terms cannot be unlinked or moved to another award." : fixedAwardLinkMessage(requestStatus)}</p> : null}
          {currentAwardClosed && !linkFixed ? <p className="text-xs text-muted-foreground">This award is closed. Reopen it before changing the funding link.</p> : null}
          {selectedAward?.spendingStatus === "fully_spent" && !selectedLinkProtected ? <p className="text-xs text-muted-foreground">This award is closed. Use this link only to record historical invoices.</p> : null}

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
                <Textarea id={`link-over-ceiling-note-${invoiceId}`} rows={2} maxLength={2000} required disabled={isSaving} value={overCeilingNote} onChange={(event) => setOverCeilingNote(event.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={isSaving || linkChangeBlocked || termsBlocked} aria-busy={isSaving}>Save funding link</Button>
                <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setCeilingWhy(null)}>Cancel</Button>
              </div>
            </form>
          ) : null}

          {error ? (
            <p
              ref={conflictAlert}
              role="alert"
              tabIndex={linkConflict ? -1 : undefined}
              aria-describedby={linkConflict ? recoveryId : undefined}
              className="text-sm font-semibold text-foreground [overflow-wrap:anywhere] focus:outline-2 focus:outline-offset-2 focus:outline-ring"
            >
              {error}
            </p>
          ) : null}
          {linkConflict ? <p id={recoveryId} className="text-sm">Reload the invoice and review the saved link before trying again.</p> : null}
        </div>
      </div>
    </div>
  );
}
