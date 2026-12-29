"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { timeZoneInputLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { useRecordFocus } from "./use-record-focus";
import { useReimbursementCalendarDay } from "./use-reimbursement-calendar-day";

type ClientInvoiceStatusControlProps = {
  workspaceId: string;
  invoiceId: string;
  invoiceNumber: string;
  status: string;
  canWrite: boolean;
  /** Null when the workspace calendar could not be verified. Sent and paid then wait for a reload. */
  workspaceCalendar: WorkspaceCalendar | null;
  invoiceDate: string | null;
  dueDate: string | null;
  /** Billed from contract entries, so the database keeps the due date it was prepared with. */
  dueDateFixed?: boolean | "unreadable";
  sentDate: string | null;
};

const CALENDAR_UNAVAILABLE = "The workspace calendar is unavailable. Reload before marking this invoice.";

/**
 * Status lifecycle control for one client invoice: draft → sent → paid, with
 * void as the correction path from any live status. Sent and paid each ask for
 * their date, and sent asks for the invoice date when the draft has none, because the database keeps both for good once stored and the
 * day someone enters a payment is often not the day it arrived. Voiding is
 * confirmed with copy that names its real consequence — every time entry
 * billed on the invoice's lines returns to the unbilled pool. The PDF is
 * generated on demand by the server route; the link here never stores
 * anything.
 */
export function ClientInvoiceStatusControl({
  workspaceId,
  invoiceId,
  invoiceNumber,
  status,
  canWrite,
  workspaceCalendar,
  invoiceDate,
  dueDate,
  dueDateFixed = false,
  sentDate,
}: ClientInvoiceStatusControlProps) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [error, setError] = useState<string | null>(null);
  const [savingStatus, setSavingStatus] = useState<string | null>(null);
  const [dating, setDating] = useState<"sent" | "paid" | null>(null);
  const group = useRecordFocus(dating, savingStatus !== null);
  // Null follows the workspace's current day until the planner picks one.
  const [enteredDay, setEnteredDay] = useState<string | null>(null);
  const [due,setDue]=useState("");
  const [noDueChosen,setNoDue]=useState(false);
  const noDue=dueDateFixed===true||noDueChosen;
  const [enteredInvoiceDay, setEnteredInvoiceDay] = useState<string | null>(null);
  const { today, refreshToday } = useReimbursementCalendarDay(canWrite ? workspaceCalendar : null, dating !== null);

  async function transitionTo(nextStatus: "sent" | "paid" | "void", day?: string, invoiceDay?: string) {
    setError(null);
    setSavingStatus(nextStatus);

    try {
      const response = await fetch(`/api/invoicing/client-invoices/${invoiceId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          status: nextStatus,
          ...(nextStatus === "sent" ? { sentDate: day, invoiceDate: invoiceDay, dueDate: dueDate ? undefined : noDue ? null : due } : nextStatus === "paid" ? { paidDate: day } : {}),
        }),
      });
      const payload = (await response.json()) as { error?: string; details?: string };
      if (!response.ok) {
        throw new Error(payload.details || payload.error || "Failed to update invoice status");
      }
      setDating(null);
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "update the invoice status"));
    } finally {
      setSavingStatus(null);
    }
  }

  function askForDate(step: "sent" | "paid") {
    setError(null);
    refreshToday();
    setEnteredDay(null);
    setEnteredInvoiceDay(null);
    setDue("");
    setNoDue(false);
    setDating(step);
  }

  async function handleVoid() {
    const confirmed = await confirm({
      headline: "Invoice cancellation",
      prompt: `Void invoice ${invoiceNumber}?`,
      consequence:
        "It stops counting as a receivable, its number stays claimed, and every time entry billed on its lines returns to the unbilled pool.",
      confirmLabel: "Void this invoice",
      cancelLabel: "Leave it as it is",
    });
    if (!confirmed) {
      return;
    }
    void transitionTo("void");
  }

  const nextStep = status === "draft" ? "sent" : status === "sent" ? "paid" : null;
  const asksInvoiceDay = dating === "sent" && !invoiceDate;
  const invoiceDay = asksInvoiceDay ? enteredInvoiceDay ?? today : invoiceDate;
  // An invoice dated ahead of today sets no lower limit, or no day would be valid.
  const invoiceDayLimit = !invoiceDay || (today && invoiceDay > today) ? null : invoiceDay;
  const earliestDay = dating === "sent" ? invoiceDayLimit : sentDate ?? invoiceDayLimit;
  const dateInputId = `client-invoice-date-${invoiceId}`;
  const calendarNoteId = `client-invoice-calendar-${invoiceId}`;

  return (
    <div ref={group} tabIndex={-1} role="group" aria-label={`Actions for invoice ${invoiceNumber}`} className="flex flex-wrap items-center gap-2">
      <a
        href={`/api/invoicing/client-invoices/${invoiceId}/pdf`}
        className="openplan-inline-label"
        download
      >
        Download PDF
      </a>

      {canWrite && nextStep && dating === null ? (
        <button
          type="button"
          className="openplan-inline-label"
          disabled={savingStatus !== null || !workspaceCalendar}
          onClick={() => askForDate(nextStep)}
        >
          {nextStep === "sent" ? "Mark sent" : "Mark paid"}
        </button>
      ) : null}

      {canWrite && status !== "void" && dating === null ? (
        <button
          type="button"
          className="openplan-inline-label openplan-inline-label-muted"
          disabled={savingStatus !== null}
          onClick={() => void handleVoid()}
        >
          {savingStatus === "void" ? "Voiding…" : "Void…"}
        </button>
      ) : null}

      {canWrite && dating !== null && dating === nextStep ? (
        <form
          className="w-full"
          onSubmit={(event) => {
            event.preventDefault();
            if (!workspaceCalendar) return setError(CALENDAR_UNAVAILABLE);
            const followsToday = enteredDay === null || (asksInvoiceDay && enteredInvoiceDay === null);
            if (followsToday && refreshToday() !== today) {
              return setError("The workspace day changed. Check the date and try again.");
            }
            const day = enteredDay ?? today;
            if (!day) return setError(dating === "sent" ? "Enter the sent date." : "Enter the paid date.");
            if (asksInvoiceDay && !invoiceDay) return setError("Enter the invoice date.");
            if (dating==="sent" && !dueDate && !noDue && !due) return setError("Enter a due date or choose No due date.");
            void transitionTo(dating, day, asksInvoiceDay && invoiceDay ? invoiceDay : undefined);
          }}
        ><fieldset disabled={savingStatus !== null} className="flex min-w-0 flex-wrap items-end gap-2">
          {asksInvoiceDay ? (
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
              Invoice date
              <Input
                type="date"
                required
                value={invoiceDay ?? ""}
                aria-describedby={calendarNoteId}
                onFocus={refreshToday}
                onChange={(event) => setEnteredInvoiceDay(event.target.value)}
              />
            </label>
          ) : null}
          {dating==="sent" && !dueDate && (dueDateFixed===true ? <p className="w-full text-sm">No due date. To add one, void this draft and prepare it again under Billing.</p> : <>
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
              Due date
              <Input type="date" min={invoiceDay || undefined} required={!noDue} disabled={noDue} value={noDue ? "" : due} onChange={event=>setDue(event.target.value)}/>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={noDue} onChange={event=>setNoDue(event.target.checked)}/> No due date
            </label>
            {dueDateFixed==="unreadable" && <p className="w-full text-sm">Could not check whether this invoice was billed from a contract. If it was, choose No due date.</p>}
          </>)}
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={dateInputId}>
            {dating === "sent" ? "Sent date" : "Paid date"}
            <Input
              id={dateInputId}
              type="date"
              required
              value={enteredDay ?? today}
              min={earliestDay ?? undefined}
              max={today}
              aria-describedby={calendarNoteId}
              onFocus={refreshToday}
              onChange={(event) => setEnteredDay(event.target.value)}
            />
          </label>
          <Button type="submit" size="sm" disabled={!workspaceCalendar}>
            {dating === "sent"
              ? savingStatus === "sent" ? "Marking sent…" : "Mark sent"
              : savingStatus === "paid" ? "Marking paid…" : "Mark paid"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setDating(null)}>
            Cancel
          </Button>
          <p id={calendarNoteId} className="w-full text-xs text-muted-foreground">
            Dates use {timeZoneInputLabel(workspaceCalendar)}.
          </p>
        </fieldset></form>
      ) : null}

      {canWrite && nextStep && !workspaceCalendar ? (
        <span className="text-xs text-muted-foreground">{CALENDAR_UNAVAILABLE}</span>
      ) : null}
      {error ? <span role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</span> : null}
      {confirmDialog}
    </div>
  );
}
