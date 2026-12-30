"use client";

import type { AwardCeilingReview } from "@/lib/invoicing/award-ceiling";
import { useContext, useState } from "react";
import { CostReview, useRetainedCostSave } from "./request-costs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { timeZoneInputLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { useRecordFocus } from "./use-record-focus";
import { useReimbursementCalendarDay } from "./use-reimbursement-calendar-day";

/**
 * The next step for a reimbursement request. The database allows only forward
 * moves, paid only after approval, and rejected only from submitted or
 * approved (20261117000100), so this control offers exactly those.
 */
function nextStatusForInvoice(status: string): string | null {
  switch (status) {
    case "draft":
      return "internal_review";
    case "internal_review":
      return "submitted";
    case "submitted":
      return "approved_for_payment";
    case "approved_for_payment":
      return "paid";
    default:
      return null;
  }
}

function actionLabelForInvoice(status: string): string | null {
  switch (status) {
    case "draft":
      return "Move to internal review";
    case "internal_review":
      return "Mark submitted";
    case "submitted":
      return "Mark approved for payment";
    case "approved_for_payment":
      return "Mark paid";
    default:
      return null;
  }
}

/** Rejected and paid are final; only a submitted or approved request can be returned. */
function canMarkInvoiceRejected(status: string): boolean {
  return status === "submitted" || status === "approved_for_payment";
}

/**
 * Where a rejected request is resubmitted: the register's composer, prefilled
 * with the number plus a letter and linked to the request it replaces.
 */
function resubmitInvoiceHref(invoiceId: string): string {
  return `/invoicing?resubmit=${encodeURIComponent(invoiceId)}#record-invoice`;
}

type Mode = "idle" | "paid" | "rejected" | "overCeiling";

export function InvoiceStatusAdvanceButton({
  invoiceId,
  workspaceId,
  currentStatus,
  updatedAt,
  viewerId,
  canWrite,
  canResubmit = false,
  workspaceCalendar,
}: {
  invoiceId: string;
  workspaceId: string;
  currentStatus: string;
  updatedAt?: string | null;
  viewerId?: string;
  canWrite: boolean;
  workspaceCalendar: WorkspaceCalendar | null;
  /** A rejected request on an award, with no resubmission yet. */
  canResubmit?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [paidDate, setPaidDate] = useState<string | null>(null);
  const { today, refreshToday } = useReimbursementCalendarDay(
    canWrite && currentStatus === "approved_for_payment" ? workspaceCalendar : null,
    mode === "paid"
  );
  const [reason, setReason] = useState("");
  // KI-2026-11-16-131: the route refuses a claim above the award ceiling
  // without a note. The refused move waits here while the planner writes one.
  const [pendingMove, setPendingMove] = useState<{ body: Record<string, unknown>; done: string; why: string } | null>(null);
  const [overCeilingNote, setOverCeilingNote] = useState("");

  useLeaveWarning(
    (mode === "paid" && paidDate !== null) ||
      (mode === "rejected" && Boolean(reason.trim())) ||
      (mode === "overCeiling" && Boolean(overCeilingNote.trim()))
  );

  const nextStatus = nextStatusForInvoice(currentStatus);
  const review = nextStatus === "internal_review" || nextStatus === "submitted";
  const costs = useContext(CostReview);
  const retained = useRetainedCostSave(invoiceId, viewerId);
  const costsBlocked = (costs?.blocked || retained) && (review || !!pendingMove?.body.reviewedAt);
  const actionLabel = actionLabelForInvoice(currentStatus);
  const canReject = canMarkInvoiceRejected(currentStatus);
  const group = useRecordFocus(mode === "idle" ? null : mode, isSaving);

  async function send(body: Record<string, unknown>, done: string) {
    if (isSaving || costsBlocked) return;
    if (body.status === "paid" && !workspaceCalendar) {
      setError("The workspace calendar is unavailable. Reload before recording payment.");
      return;
    }
    setError(null);
    setMessage(null);
    setIsSaving(true);
    costs?.setMoving(true);
    try {
      const response = await fetch(`/api/invoicing/invoices/${invoiceId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, ...body }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; code?: string; overCeilingReview?: AwardCeilingReview };
      if (response.status === 422 && payload.code === "over_award_ceiling" && payload.overCeilingReview) {
        setPendingMove({ body: { ...body, overCeilingReview: payload.overCeilingReview }, done, why: payload.error ?? "This would bring claims above the award ceiling." });
        setOverCeilingNote("");
        setMode("overCeiling");
        return;
      }
      if (!response.ok) {
        if (mode === "overCeiling" && (response.status === 409 || response.status === 422)) {
          setPendingMove(null);
          setOverCeilingNote("");
          setMode("idle");
        }
        throw new Error(payload.error || "Failed to update the request");
      }
      setMessage(done);
      setPendingMove(null);
      setMode("idle");
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "update the request"));
    } finally {
      costs?.setMoving(false);
      setIsSaving(false);
    }
  }

  if (!canWrite) return null;
  const canMove = Boolean(nextStatus && actionLabel);
  const offersResubmit = currentStatus === "rejected" && canResubmit;
  // The last move leaves no button. Its confirmation stays, with the focus on it.
  if (!canMove && !offersResubmit && !message) return null;

  const spinner = (
    <span className="inline-flex items-center gap-2">
      <Loader2 className="h-4 w-4 animate-spin" />
      Updating…
    </span>
  );

  return (
    <div ref={group} tabIndex={-1} role="group" aria-label="Request status" className="flex flex-col gap-2">
      {offersResubmit ? (
        <Link href={resubmitInvoiceHref(invoiceId)} className="inline-flex items-center text-sm font-semibold text-[color:var(--pine)] hover:underline">
          Resubmit
        </Link>
      ) : null}
      {canMove && mode === "idle" ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isSaving || costsBlocked || (nextStatus === "paid" && !workspaceCalendar)}
            onClick={() => {
              if (nextStatus === "paid") {
                refreshToday();
                setPaidDate(null);
                setMode("paid");
                return;
              }
              if (review && !updatedAt) return setError("Reload the request to check its costs before continuing.");
              void send({ status: nextStatus, ...(review ? { reviewedAt: updatedAt } : {}) }, `Moved to ${nextStatus?.replace(/[_-]+/g, " ")}.`);
            }}
          >
            {isSaving ? spinner : actionLabel}
          </Button>
          {canReject ? (
            <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setMode("rejected")}>
              Mark rejected
            </Button>
          ) : null}
        </div>
      ) : null}

      {canMove && mode === "paid" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!workspaceCalendar) return setError("The workspace calendar is unavailable. Reload before recording payment.");
            if (paidDate === null && refreshToday() !== today) {
              return setError("The workspace day changed. Check the payment date and try again.");
            }
            const paymentDay = paidDate ?? today;
            if (!paymentDay) return setError("Enter the payment date.");
            void send({ status: "paid", paidDate: paymentDay }, `Marked paid on ${paymentDay}.`);
          }}
        ><fieldset disabled={isSaving} className="flex min-w-0 flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={`paid-date-${invoiceId}`}>
            Payment date
            <Input id={`paid-date-${invoiceId}`} type="date" required value={paidDate ?? today} max={today} aria-describedby={`payment-calendar-${invoiceId}`} onFocus={refreshToday} onChange={(event) => setPaidDate(event.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={!workspaceCalendar}>{isSaving ? spinner : "Mark paid"}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setMode("idle")}>Cancel</Button>
        </fieldset></form>
      ) : null}

      {canMove && mode === "rejected" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) return setError("Enter the reason the funder gave.");
            void send({ status: "rejected", rejectionReason: reason.trim() }, "Marked rejected.");
          }}
        ><fieldset disabled={isSaving} className="flex min-w-0 flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={`reject-reason-${invoiceId}`}>
            Reason the funder gave (required)
            <Textarea id={`reject-reason-${invoiceId}`} rows={2} maxLength={2000} required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="destructive">{isSaving ? spinner : "Mark rejected"}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setMode("idle")}>Cancel</Button>
          </div>
        </fieldset></form>
      ) : null}

      {canMove && mode === "overCeiling" && pendingMove ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!overCeilingNote.trim()) return setError("Enter why this request is claimed above the award.");
            void send({ ...pendingMove.body, overCeilingNote: overCeilingNote.trim() }, pendingMove.done);
          }}
        ><fieldset disabled={isSaving} className="flex min-w-0 flex-col gap-2">
          <p role="alert" className="text-xs text-foreground">{pendingMove.why}</p>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={`over-ceiling-note-${invoiceId}`}>
            Why claim above the award (required). This explanation appears on the worksheet.
            <Textarea id={`over-ceiling-note-${invoiceId}`} rows={2} maxLength={2000} required value={overCeilingNote} onChange={(event) => setOverCeilingNote(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={costsBlocked}>{isSaving ? spinner : "Save with note"}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setPendingMove(null); setMode("idle"); }}>Cancel</Button>
          </div>
        </fieldset></form>
      ) : null}

      {nextStatus === "paid" ? (
        <p id={`payment-calendar-${invoiceId}`} className="text-xs text-muted-foreground">
          {workspaceCalendar ? `Dates use ${timeZoneInputLabel(workspaceCalendar)}.` : "The workspace calendar is unavailable. Reload before recording payment."}
        </p>
      ) : null}
      {costsBlocked && !isSaving && <p className="text-xs text-muted-foreground">{retained
        ? "Check your cost edits in Invoicing before continuing."
        : "Check the costs in this request before continuing."}</p>}
      {message ? <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{message}</p> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
