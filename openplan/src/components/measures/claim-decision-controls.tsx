"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  claimCorrectionAdvice,
  formatMeasureClaimStatusLabel,
  MEASURE_CLAIM_DOCUMENT_ROLES,
  MEASURE_CLAIM_STATUS_OPTIONS,
  MEASURE_CLAIM_TRANSITIONS,
  measureClaimStatusRequiresDecider,
  type MeasureClaimStatus,
} from "@/lib/measures/claims";
import { RetentionPayments, type RetentionRecord } from "./retention-payments";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useClaimActivity } from "./claim-activity";
import { MeasureField, MeasureSubmitFeedback, useMeasureSubmit } from "./measure-form-shell";
import { useReimbursementCalendarDay } from "@/components/invoicing/use-reimbursement-calendar-day";
import { formatMoney } from "@/lib/money/format";
import { timeZoneInputLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * Deciding one claim records a decision about public money.
 *
 * WHAT THIS COMPONENT REFUSES TO SHOW is as deliberate as what it shows. The
 * buttons come from `MEASURE_CLAIM_TRANSITIONS`, so a paid or denied claim
 * offers none: reversing either is a new record (a refund, a fresh claim), not
 * an edit of this one. The server refuses the same moves, and the table is
 * shared rather than restated here. Two lifecycles give two answers to what a
 * claim can become next.
 *
 * DENYING DEMANDS A REASON and PAYING DEMANDS A DATE, both before the button
 * enables. The database CHECKs both, so this is the second line rather than the
 * only one; it exists so a reviewer reads a sentence instead of a constraint
 * name.
 *
 * WHO DECIDED IS NEVER A FIELD HERE. The route stamps `decided_by` from the
 * session. A decision author a form could name is not an author.
 */

export type ClaimDecisionClaim = {
  id: string;
  updatedAt: string | null;
  periodLabel: string | null;
  claimReference: string | null;
  description?: string | null;
  recordMismatch?: boolean;
  status: string;
  recipientName: string;
  categoryId: string;
  /** Omitted by legacy callers. Null means the recorded history cannot confirm a purpose. */
  purposeLabel?: string | null;
  fiscalYearLabel: string;
  grossAmount: number;
  netAmount: number;
  retentionWithheld: number;
  submittedOn: string | null;
  paidOn: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  denialReason: string | null;
  documentCount: number | null;
  documents: Array<{ id: string; kbDocumentId: string; title: string; documentRole: string }>;
};

/** Documents the workspace already holds. Attaching links one; it uploads nothing. */
export type ClaimAttachableDocument = { id: string; title: string };

function tone(status: string) {
  return MEASURE_CLAIM_STATUS_OPTIONS.find((option) => option.value === status)?.tone ?? "neutral";
}

const CLAIM_ACTIONS: Record<Exclude<MeasureClaimStatus, "draft">, { label: string; confirmation: string }> = {
  submitted: { label: "Submit claim", confirmation: "Confirm submission" },
  under_review: { label: "Start review", confirmation: "Confirm review" },
  approved: { label: "Approve claim", confirmation: "Confirm approval" },
  paid: { label: "Mark paid", confirmation: "Confirm payment" },
  denied: { label: "Deny claim", confirmation: "Confirm denial" },
  withdrawn: { label: "Withdraw claim", confirmation: "Confirm withdrawal" },
};

function claimAction(status: MeasureClaimStatus) {
  return status === "draft" ? { label: "Save draft", confirmation: "Confirm draft" } : CLAIM_ACTIONS[status];
}

type ClaimDecisionControlsProps = {
  measureId: string;
  claim: ClaimDecisionClaim;
  retention?: RetentionRecord;
  currencyCode: string;
  /** True only for a role the money gate admits. Members see the record, not the buttons. */
  canDecide: boolean;
  /** True for anyone who may change workspace content: attach backup, discard a draft. */
  canWrite: boolean;
  attachableDocuments: ClaimAttachableDocument[];
  /** Absent when the workspace calendar could not be read. The server then decides whether a payment date is in the future. */
  workspaceCalendar?: WorkspaceCalendar | null;
};

/** Keep the named claim and save feedback while a new version resets its controls. */
export function ClaimDecisionControls(props: ClaimDecisionControlsProps) {
  const article = useRef<HTMLElement | null>(null);
  const stopWatching = useRef<(() => void) | null>(null);
  const [receipt, setReceipt] = useState<{
    measureId: string; claimId: string; updatedAt: string | null; previousStatus: string; next: MeasureClaimStatus;
  } | null>(null);
  const [paymentReceipt, setPaymentReceipt] = useState<{ claimId: string; message: string } | null>(null);
  const { report } = useClaimActivity();
  const { claim } = props;
  const feedbackId = `claim-saved-${claim.id}`;
  const receiptMatches = receipt && receipt.measureId === props.measureId && receipt.claimId === claim.id && (
    (receipt.updatedAt === claim.updatedAt && receipt.previousStatus === claim.status) ||
    (claim.updatedAt !== null && receipt.next === claim.status)
  );

  // Clear a superseded status before showing a different claim or decision.
  if (receipt && !receiptMatches) setReceipt(null);
  const savedMessage = receiptMatches ? `Claim set to ${formatMeasureClaimStatusLabel(receipt.next)}.`
    : paymentReceipt?.claimId === claim.id ? paymentReceipt.message : null;

  function clearReceipts() {
    setReceipt(null);
    setPaymentReceipt(null);
  }

  // Only a request in progress needs to watch for a move to another claim.
  useEffect(() => () => stopWatching.current?.(), []);

  function beginSave(showReceipt: () => void) {
    stopWatching.current?.();
    const intent = { restore: Boolean(article.current?.contains(document.activeElement)) };
    function movedOutside(event: Event) {
      if (event.target instanceof Node && !article.current?.contains(event.target)) intent.restore = false;
    }
    function finish() {
      document.removeEventListener("focusin", movedOutside);
      document.removeEventListener("pointerdown", movedOutside);
      if (stopWatching.current === finish) stopWatching.current = null;
    }
    document.addEventListener("focusin", movedOutside);
    document.addEventListener("pointerdown", movedOutside);
    stopWatching.current = finish;
    clearReceipts();
    report({ by: "list", text: null });

    function onSaved() {
      showReceipt();
      const active = document.activeElement;
      if (intent.restore && (active === document.body || article.current?.contains(active))) {
        article.current?.focus();
      }
    }

    return { onSaved, finish };
  }

  const beginTransition = (next: MeasureClaimStatus) => beginSave(() =>
    setReceipt({ measureId: props.measureId, claimId: claim.id, updatedAt: claim.updatedAt, previousStatus: claim.status, next }));
  const beginPayment = (message: string) => beginSave(() => setPaymentReceipt({ claimId: claim.id, message }));

  // This card goes away with the claim, so the list says what happened and takes the focus the card held.
  function reportDiscarded() {
    const active = document.activeElement;
    report({
      by: "list",
      text: `Draft claim ${claim.claimReference ? `${claim.claimReference} ` : ""}for ${claim.recipientName} discarded.`,
      takeFocus: active === document.body || Boolean(article.current?.contains(active)),
    });
  }

  return (
    <article
      ref={article}
      tabIndex={-1}
      aria-label={
        claim.claimReference
          ? `Claim ${claim.claimReference} for ${claim.recipientName}`
          : `Claim for ${claim.recipientName}, ${claim.fiscalYearLabel}, ${claim.periodLabel ?? "period unavailable"}`
      }
      aria-describedby={savedMessage ? feedbackId : undefined}
      className="rounded-[0.5rem] border border-border/70 p-4 focus:outline focus:outline-2 focus:outline-primary"
    >
      <ClaimVersionControls key={JSON.stringify([props.measureId, props.claim.id, props.claim.updatedAt, props.canDecide, props.canWrite])}
        {...props} beginTransition={beginTransition} reportDiscarded={reportDiscarded} clearReceipt={clearReceipts} />
      {props.retention && <RetentionPayments key={JSON.stringify([props.retention.userId, claim.id, claim.updatedAt, props.retention.payments?.length, props.canDecide])}
        record={props.retention} claim={claim} currency={props.currencyCode} calendar={props.workspaceCalendar}
        measureId={props.measureId} canDecide={props.canDecide} beginSave={beginPayment} clearReceipt={clearReceipts} />}
      <div id={feedbackId} className="mt-2">
        <MeasureSubmitFeedback state={{ busy: false, error: null, details: null, message: savedMessage }} />
      </div>
    </article>
  );
}

function ClaimVersionControls({
  measureId,
  claim,
  currencyCode,
  canDecide,
  canWrite,
  attachableDocuments,
  workspaceCalendar = null,
  beginTransition,
  reportDiscarded,
  clearReceipt,
}: ClaimDecisionControlsProps & {
  beginTransition: (next: MeasureClaimStatus) => { onSaved: () => void; finish: () => void };
  reportDiscarded: () => void;
  clearReceipt: () => void;
}) {
  const { state, submit } = useMeasureSubmit();
  const {confirm,confirmDialog}=useConfirmDialog();
  const [pending, setPending] = useState<MeasureClaimStatus | null>(null);
  const [transitionSaved, setTransitionSaved] = useState(false);
  const [claimGone, setClaimGone] = useState(false);
  const pendingAction = useRef<MeasureClaimStatus | null>(null);
  const transitionInFlight = useRef(false);
  const actionTrigger = useRef<HTMLButtonElement | null>(null);
  const confirmationSummary = useRef<HTMLDivElement | null>(null);
  const confirmationId = `claim-confirmation-${claim.id}`;

  useEffect(() => {
    if (pending) confirmationSummary.current?.focus();
  }, [pending]);

  useEffect(() => () => { pendingAction.current = null; }, []);
  const [decisionNote, setDecisionNote] = useState("");
  const [denialReason, setDenialReason] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  // The workspace's day, followed only while a payment date is being entered.
  const { today, refreshToday } = useReimbursementCalendarDay(canDecide ? workspaceCalendar : null, pending === "paid");
  const paidInFuture = Boolean(today) && paidOn > today;
  const [attaching, setAttaching] = useState(false);
  const [kbDocumentId, setKbDocumentId] = useState("");
  const [documentRole, setDocumentRole] = useState("other");

  const canEditBackup = canWrite && claim.status === "draft";
  const recordMismatch = !claim.periodLabel || claim.recordMismatch;
  const purpose = claim.purposeLabel === undefined ? claim.categoryId
    : claim.purposeLabel ?? `Purpose unconfirmed (category ${claim.categoryId})`;
  const allowed = (MEASURE_CLAIM_TRANSITIONS[claim.status as MeasureClaimStatus] ?? []).filter((next) => {
    // Historical mismatches stay visible. They can be closed, never advanced.
    if (recordMismatch && next !== "withdrawn" && next !== "denied") return false;
    return measureClaimStatusRequiresDecider(next) ? canDecide : canWrite;
  });
  // A claim's gross, retention, and net are what the recipient is paid against.
  // Cents use the measure's declared currency, never the browser's locale.
  const money = (value: number) => formatMoney(value, { precision: "cents", currency: currencyCode });

  function closeConfirmation() {
    if (transitionInFlight.current) return;
    pendingAction.current = null;
    setPending(null);
    setDecisionNote("");
    setDenialReason("");
    setPaidOn("");
    setPaymentReference("");
    actionTrigger.current?.focus();
  }

  function openConfirmation(next: MeasureClaimStatus, trigger: HTMLButtonElement) {
    if (state.busy || transitionInFlight.current) return;
    if (pendingAction.current === next) {
      closeConfirmation();
      return;
    }
    clearReceipt();
    actionTrigger.current = trigger;
    pendingAction.current = next;
    setPending(next);
    setDecisionNote("");
    setDenialReason("");
    setPaidOn("");
    setPaymentReference("");
  }

  async function applyTransition(next: MeasureClaimStatus) {
    if (
      state.busy || transitionInFlight.current || pendingAction.current !== next ||
      !claim.updatedAt || !allowed.includes(next) ||
      (next === "denied" && !denialReason.trim()) || (next === "paid" && (!paidOn || paidInFuture))
    ) return;
    // Lock before React renders the busy state, including two clicks in one turn.
    transitionInFlight.current = true;
    const { onSaved, finish } = beginTransition(next);
    let saved = false;
    try {
      saved = await submit({
        url: `/api/measures/${measureId}/claims/${claim.id}`,
        method: "PATCH",
        // The stable claim owns this message across the controls' version remount.
        successMessage: "",
        body: {
          status: next,
          expectedUpdatedAt: claim.updatedAt,
          decisionNote: measureClaimStatusRequiresDecider(next) && decisionNote ? decisionNote : undefined,
          denialReason: next === "denied" ? denialReason : undefined,
          paidOn: next === "paid" ? paidOn : undefined,
          paymentReference: next === "paid" ? paymentReference || undefined : undefined,
        },
      }, () => {
        // A response from replaced controls cannot confirm or focus the new version.
        if (pendingAction.current === next) onSaved();
      });
      if (saved && pendingAction.current === next) {
        pendingAction.current = null;
        setTransitionSaved(true);
        setPending(null);
        setDecisionNote("");
        setDenialReason("");
        setPaidOn("");
        setPaymentReference("");
      }
    } finally {
      finish();
      // A saved version cannot be submitted again while its refresh is arriving.
      transitionInFlight.current = saved;
    }
  }

  async function attachDocument() {
    const attached = await submit({
      url: `/api/measures/${measureId}/claims/${claim.id}/documents`,
      method: "POST",
      successMessage: "Backup attached.",
      body: { kbDocumentId, documentRole },
    });
    if (attached) {
      setKbDocumentId("");
      setAttaching(false);
    }
  }

  async function detachDocument(claimDocumentId: string) {
    // Removes the LINK. The file stays in the Knowledge Base where it was
    // uploaded; nothing on this page can delete a workspace's document.
    await submit({
      url: `/api/measures/${measureId}/claims/${claim.id}/documents`,
      method: "DELETE",
      successMessage: "Backup detached. The document itself is untouched.",
      body: { claimDocumentId },
    });
  }

  async function discardDraft() {
    if (!await confirm({
      headline: "Discard this draft claim?",
      prompt: `${claim.claimReference || "Draft claim"} for ${claim.recipientName}, ${claim.periodLabel || claim.fiscalYearLabel}.`,
      consequence: "You cannot undo this.",
      confirmLabel: "Discard draft",
      cancelLabel: "Keep draft",
    })) return;
    const discarded = await submit({
      url: `/api/measures/${measureId}/claims/${claim.id}`,
      method: "DELETE",
      successMessage: "",
    }, reportDiscarded);
    if (discarded) setClaimGone(true);
  }

  return (
    <div>
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{claim.recipientName}</span>
            <StatusBadge tone={tone(claim.status)}>{formatMeasureClaimStatusLabel(claim.status)}</StatusBadge>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {purpose} · {claim.fiscalYearLabel} · {claim.periodLabel ?? "Period unavailable"}
            {claim.claimReference ? ` · Claim ${claim.claimReference}` : ""}
            {claim.submittedOn ? ` · submitted ${claim.submittedOn}` : ""}
            {claim.paidOn ? ` · paid ${claim.paidOn}` : ""}
          </div>
          {claim.description ? <p className="mt-2 whitespace-pre-line text-sm">{claim.description}</p> : null}
          <div className="mt-2 text-sm tabular-nums">
            {money(claim.grossAmount)} claimed
            {claim.retentionWithheld > 0 ? (
              <span className="text-muted-foreground">
                {" "}
                · {money(claim.retentionWithheld)} retained · {money(claim.netAmount)} net
              </span>
            ) : null}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {claim.documentCount === null
              ? "Backup records unavailable. Refresh the page before reviewing this claim."
              : claim.documentCount > 0
              ? `${claim.documentCount} backup ${claim.documentCount === 1 ? "document" : "documents"} attached`
              : "No backup attached"}
          </div>
          {claim.denialReason ? (
            <p className="mt-2 text-sm text-destructive">Denied because: {claim.denialReason}</p>
          ) : null}
          {claim.decisionNote ? (
            <p className="mt-1 text-sm text-muted-foreground">Note: {claim.decisionNote}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          {claim.updatedAt
            ? allowed.map((next) => (
                <Button
                  key={next}
                  type="button"
                  size="sm"
                  variant={next === "denied" ? "outline" : "default"}
                  disabled={state.busy || transitionSaved || claimGone}
                  aria-expanded={pending === next}
                  aria-controls={pending === next ? confirmationId : undefined}
                  onKeyDown={(event) => {
                    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
                  }}
                  onClick={(event) => {
                    if (event.detail > 1) return;
                    openConfirmation(next, event.currentTarget);
                  }}
                >
                  {claimAction(next).label}
                </Button>
              ))
            : null}
          {canEditBackup ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setAttaching((open) => !open)}>
              {attaching ? "Cancel" : "Attach backup"}
            </Button>
          ) : null}
          {canWrite && claim.status === "draft" ? (
            <Button type="button" size="sm" variant="ghost" disabled={state.busy || claimGone} onClick={discardDraft}>
              Discard draft
            </Button>
          ) : null}
        </div>
      </div>

      {recordMismatch ? (
        <p className="mt-2 text-sm" role="status">
          The period, fiscal year or recipient does not match this fund. Check the original claim before closing it.
        </p>
      ) : null}

      {claim.status !== "draft" ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Backup is fixed after submission. {claimCorrectionAdvice(claim.status)}
        </p>
      ) : null}

      {claim.documents.length > 0 ? (
        <ul className="mt-3 space-y-1 border-t border-border/40 pt-3 text-sm">
          {claim.documents.map((document) => (
            <li key={document.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {document.title}
                <span className="ml-2 text-xs text-muted-foreground">
                  {MEASURE_CLAIM_DOCUMENT_ROLES.find((role) => role.value === document.documentRole)?.label ??
                    document.documentRole}
                </span>
              </span>
              {canEditBackup ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={state.busy}
                  onClick={() => detachDocument(document.id)}
                >
                  Detach
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {canEditBackup && attaching ? (
        <div className="mt-3 grid gap-3 border-t border-border/40 pt-3 md:grid-cols-3">
          <div className="md:col-span-2">
            <MeasureField
              label="Document"
              htmlFor={`attach-doc-${claim.id}`}
              hint="Files live in the Knowledge Base. This links one to the claim; it does not upload or copy anything."
            >
              <select
                id={`attach-doc-${claim.id}`}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
                value={kbDocumentId}
                onChange={(event) => setKbDocumentId(event.target.value)}
              >
                <option value="">Choose…</option>
                {attachableDocuments.map((document) => (
                  <option key={document.id} value={document.id}>
                    {document.title}
                  </option>
                ))}
              </select>
            </MeasureField>
          </div>
          <MeasureField label="What it is" htmlFor={`attach-role-${claim.id}`}>
            <select
              id={`attach-role-${claim.id}`}
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              value={documentRole}
              onChange={(event) => setDocumentRole(event.target.value)}
            >
              {MEASURE_CLAIM_DOCUMENT_ROLES.map((role) => (
                <option key={role.value} value={role.value}>
                  {role.label}
                </option>
              ))}
            </select>
          </MeasureField>
          <div className="md:col-span-3">
            <Button type="button" disabled={state.busy || !kbDocumentId} onClick={attachDocument}>
              Attach
            </Button>
          </div>
        </div>
      ) : null}

      {pending && claim.updatedAt && allowed.includes(pending) ? (
        <div
          id={confirmationId}
          role="region"
          aria-labelledby={`${confirmationId}-title`}
          aria-describedby={`${confirmationId}-summary`}
          className="mt-3 grid gap-3 border-t border-border/40 pt-3 md:grid-cols-2"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeConfirmation();
            }
          }}
        >
          <div ref={confirmationSummary} tabIndex={-1} className="md:col-span-2 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            <h4 id={`${confirmationId}-title`} className="font-medium [overflow-wrap:anywhere]">{claimAction(pending).label}</h4>
            <p id={`${confirmationId}-summary`} className="mt-1 text-sm [overflow-wrap:anywhere]">
              {claim.claimReference ? `Claim ${claim.claimReference}` : "Claim without a reference"} for {claim.recipientName}.
              {" "}{money(claim.grossAmount)} claimed. {money(claim.netAmount)} net.
              {" "}{purpose} · {claim.fiscalYearLabel} · {claim.periodLabel ?? "Period unavailable"}.
              {recordMismatch ? " The period, fiscal year or recipient does not match this fund. This action closes the claim." : ""}
            </p>
          </div>
          {pending === "denied" ? (
            <div className="md:col-span-2">
              <MeasureField
                label="Why is this claim denied?"
                htmlFor={`deny-reason-${claim.id}`}
                hint="Explain what the recipient needs to correct."
              >
                <Textarea
                  id={`deny-reason-${claim.id}`}
                  rows={3}
                  value={denialReason}
                  onChange={(event) => setDenialReason(event.target.value)}
                />
              </MeasureField>
            </div>
          ) : null}

          {pending === "paid" ? (
            <>
              <MeasureField
                label="Paid on"
                htmlFor={`paid-on-${claim.id}`}
                hint={workspaceCalendar ? `Today or earlier (${timeZoneInputLabel(workspaceCalendar)}).` : "Enter the payment date."}
              >
                <Input
                  id={`paid-on-${claim.id}`}
                  type="date"
                  max={today || undefined}
                  value={paidOn}
                  onFocus={refreshToday}
                  onChange={(event) => setPaidOn(event.target.value)}
                />
                {paidInFuture ? (
                  <p role="status" className="text-sm text-foreground">The payment date is in the future.</p>
                ) : null}
              </MeasureField>
              <MeasureField label="Payment reference" htmlFor={`payment-ref-${claim.id}`}>
                <Input
                  id={`payment-ref-${claim.id}`}
                  value={paymentReference}
                  onChange={(event) => setPaymentReference(event.target.value)}
                />
              </MeasureField>
            </>
          ) : null}

          {measureClaimStatusRequiresDecider(pending) ? (
            <div className="md:col-span-2">
              <MeasureField label="Note for the record" htmlFor={`decision-note-${claim.id}`}>
                <Textarea
                  id={`decision-note-${claim.id}`}
                  rows={2}
                  value={decisionNote}
                  onChange={(event) => setDecisionNote(event.target.value)}
                />
              </MeasureField>
            </div>
          ) : null}

          <div className="md:col-span-2 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={
                state.busy ||
                (pending === "denied" && !denialReason.trim()) ||
                (pending === "paid" && (!paidOn || paidInFuture))
              }
              onKeyDown={(event) => {
                if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
              }}
              onClick={() => applyTransition(pending)}
            >
              {claimAction(pending).confirmation}
            </Button>
            <Button type="button" variant="ghost" disabled={state.busy} onClick={closeConfirmation}>
              Cancel
            </Button>
            <MeasureSubmitFeedback state={state} />
          </div>
        </div>
      ) : null}

      {!pending ? (
        <div className="mt-2">
          <MeasureSubmitFeedback state={state} />
        </div>
      ) : null}
    </div>
  );
}
