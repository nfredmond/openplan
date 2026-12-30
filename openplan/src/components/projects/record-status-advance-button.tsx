"use client";

import { useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { SubmittalHistory } from "./submittal-history";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { browserToday } from "@/lib/time/workspace-calendar";
import { recordCodeLabel } from "@/lib/projects/project-record-fields";
import {
  nextProjectRecordStatus,
  projectRecordAdvanceLabel,
  projectRecordLabel,
  projectRecordStatuses,
  type ProjectRecordStatusType,
  submittalReviewStep,
  type ReviewKind,
} from "@/lib/projects/record-status-transitions";
import { describeRequestFailure } from "@/lib/http/request-failure";

/**
 * The one status control every project-record lane uses.
 *
 * The vocabularies and the forward path used to be a pair of switch statements
 * in this file. That is why the risk and issue lanes shipped read-only for
 * months: there was nothing to reuse short of copying a switch out of a button,
 * so nobody did, and a planner could log a risk but never move it. The tables
 * now live in `@/lib/projects/record-status-transitions`, which
 * `src/test/risk-and-issue-status-branches-are-reachable.test.tsx` checks
 * against the CHECK constraints in the migrations — the only authority, since
 * neither a `.select()` string nor a zod enum is verified against the schema in
 * this repo. That same file also asserts a control RENDERS for every lane the
 * registry declares: a registry makes adding a lane cost one object literal,
 * which makes it cheap to add a lane that reaches no screen.
 */
type RecordType = ProjectRecordStatusType;

export function RecordStatusAdvanceButton({
  projectId,
  recordId,
  recordType,
  currentStatus,
  completeNeedsDate = false,
  completionDateRecorded = false,
  reviewCycle,
  seen,
  agency,
  reference,
  canWrite = true,
  sentOn = null,
  timeZone,
  today,
}: {
  projectId: string;
  recordId: string;
  recordType: RecordType;
  currentStatus: string;
  /**
   * An award's obligation milestone: moving it to complete asks for the date
   * the award was obligated (KI-2026-11-16-140), which the Funding scan reads.
   */
  completeNeedsDate?: boolean;
  /** A milestone that already carries its completion date is not asked again. */
  completionDateRecorded?: boolean;
  /** A submittal's current review cycle. Without review history, sending it back after revisions adds one. */
  reviewCycle?: number;
  seen?: string;
  agency?: string | null;
  reference?: string | null;
  canWrite?: boolean;
  /**
   * The day a submittal's recorded sent date falls on. Setting an accepted
   * packet back to Submitted is a correction, so that day is shown and kept.
   */
  sentOn?: string | null;
  timeZone?: string;
  /**
   * Today on the workspace's calendar, when the workspace has one of its own.
   * Left out while the calendar is the UTC fallback: UTC turns over in the
   * afternoon across the Americas, and the prefilled day would be tomorrow.
   * The browser's day stands in then.
   */
  today?: string;
}) {
  const router = useRouter();
  const [review, setReview] = useState<{ kind: ReviewKind | "undo" | null; status: string } | null>(null);
  const historyFocus = useInlineFormFocus<HTMLElement, HTMLDivElement>(Boolean(review));
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  type PlainEdit = { seen?: string; historyUnavailable: boolean };
  /** Keep the version the planner saw when the date form opened. */
  const [askingFor, setAskingFor] = useState<{ status: string; plain?: PlainEdit } | null>(null);
  const [actualDate, setActualDate] = useState("");
  /** Which control opened the date form, so cancelling returns there. */
  const [opener, setOpener] = useState<"button" | "list">("list");

  const nextStatus = nextProjectRecordStatus(recordType, currentStatus);
  const actionLabel = projectRecordAdvanceLabel(recordType, currentStatus);
  const statuses = projectRecordStatuses(recordType);
  const recordLabel = projectRecordLabel(recordType);

  /**
   * The moves that record when something happened. A click on "Mark submitted"
   * or "Mark complete" used to save the status and no date, so nobody could
   * later say when the packet went out or the milestone was met.
   */
  function datePromptFor(status: string): { label: string; submitLabel: string; required: boolean } | null {
    if (recordType === "milestone" && status === "complete") {
      if (completeNeedsDate) return { label: "Date obligated", submitLabel: "Save date and complete", required: true };
      if (!completionDateRecorded) return { label: "Date completed (optional)", submitLabel: "Mark complete", required: false };
    }
    if (recordType === "submittal" && status === "submitted") {
      return { label: "Date sent", submitLabel: resubmitting(status) ? "Mark resubmitted" : "Mark submitted", required: true };
    }
    return null;
  }

  function resubmitting(status: string): boolean {
    return recordType === "submittal" && currentStatus === "revise_and_resubmit" && status === "submitted";
  }

  /** The sent day already on record. Sending a returned packet again is a new sending, so it starts from today. */
  function recordedSentDay(status: string): string | null {
    return recordType === "submittal" && status === "submitted" && !resubmitting(status) ? sentOn : null;
  }

  const datePrompt = askingFor ? datePromptFor(askingFor.status) : null;
  /** One day for the prefill and for the latest date the prompt accepts, so the prefill is always valid. */
  const promptDay = today ?? browserToday();

  // The button goes away while the form is open, then comes back unless the save moved the status on.
  const focus = useInlineFormFocus<HTMLElement>(Boolean(datePrompt), () => {
    if (!isSaving) setAskingFor(null);
  });

  /** `plain` saves the status alone: there is no review step to record or withdraw. */
  async function applyStatus(status: string, date?: string, dateAnswered = false, from: "button" | "list" = "list", plain?: PlainEdit) {
    if (status === currentStatus) return;
    const kind = recordType === "submittal" && !plain ? submittalReviewStep(currentStatus, status) : null;
    if (kind) {
      setMessage(null);
      setError(null);
      setOpener(from);
      setReview({ kind, status });
      return;
    }
    if (datePromptFor(status) && !dateAnswered) {
      setActualDate(recordedSentDay(status) ?? promptDay);
      setError(null);
      setOpener(from);
      setAskingFor({ status, plain });
      return;
    }
    const nextReviewCycle = resubmitting(status) && reviewCycle !== undefined && reviewCycle < 99 ? reviewCycle + 1 : null;

    setError(null);
    setMessage(null);
    setIsSaving(true);

    try {
      const response = await fetch(`/api/projects/${projectId}/records/${recordId}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          recordType,
          status,
          ...(recordType === "submittal" ? { seen: plain ? plain.seen : seen } : {}),
          ...(date && recordType === "milestone" ? { actualDate: date } : {}),
          // An unchanged recorded day is not sent, so the stored time stays as it was.
          ...(date && recordType === "submittal" && date !== recordedSentDay(status) ? { submittedOn: date } : {}),
          ...(nextReviewCycle ? { reviewCycle: nextReviewCycle } : {}),
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || `Failed to update ${recordType} status`);
      }

      const notice = plain?.historyUnavailable ? " Review history was unavailable. No step was recorded." : "";
      setMessage(`${recordLabel} moved to ${recordCodeLabel(status)}.${notice}`);
      setAskingFor(null);
      // The button that opened the form is about to change or go.
      setOpener("list");
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "update the status"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      {!review ? <div className="module-record-actions justify-start">
        {canWrite ? <>
          {nextStatus && actionLabel && !askingFor ? (
            <Button
              ref={opener === "button" ? (focus.triggerRef as RefObject<HTMLButtonElement | null>) : undefined}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void applyStatus(nextStatus, undefined, false, "button")}
              disabled={isSaving}
            >
              {isSaving ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Updating…
                </span>
              ) : (
                actionLabel
              )}
            </Button>
          ) : null}
          <select
            data-nothing-to-save
            ref={opener === "list" ? (focus.triggerRef as RefObject<HTMLSelectElement | null>) : undefined}
            aria-label={`Set ${recordType} status`}
            className="module-select h-8 w-auto px-2 text-xs"
            value={currentStatus}
            disabled={isSaving}
            onChange={(event) => void applyStatus(event.target.value)}
          >
            {statuses.map((status) => (
              <option key={status} value={status}>
                {recordCodeLabel(status)}
              </option>
            ))}
          </select>
        </> : null}
        {recordType === "submittal" && !askingFor ? (
          <Button type="button" ref={historyFocus.triggerRef as RefObject<HTMLButtonElement | null>}
            variant="ghost" size="sm" disabled={isSaving} onClick={() => { setMessage(null); setError(null); setReview({ kind: null, status: currentStatus }); }}>
            Review history
          </Button>
        ) : null}
      </div> : (
        <div ref={historyFocus.formRef}>
          <SubmittalHistory
            url={`/api/projects/${projectId}/records/${recordId}/steps`}
            seen={seen} agency={agency} reference={reference} canWrite={canWrite}
            kind={review.kind} today={promptDay} sentOn={sentOn} timeZone={timeZone} reviewCycle={reviewCycle}
            resending={currentStatus === "revise_and_resubmit"}
            onPlainEdit={(original, historyUnavailable) => {
              setReview(null);
              void applyStatus(review.status, undefined, false, opener, { seen: original, historyUnavailable });
            }}
            onClose={(notice) => { setReview(null); setMessage(notice ?? null); }}
          />
        </div>
      )}
      {askingFor && datePrompt ? (
        <form
          ref={focus.formRef}
          onKeyDown={focus.onKeyDown}
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (datePrompt.required && !actualDate) {
              return setError(completeNeedsDate ? "Enter the date the award was obligated." : "Enter the date it was sent.");
            }
            void applyStatus(askingFor.status, actualDate || undefined, true, opener, askingFor.plain);
          }}
        >
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={`status-date-${recordId}`}>
            {datePrompt.label}
            <Input
              id={`status-date-${recordId}`}
              type="date"
              required={datePrompt.required}
              value={actualDate}
              max={promptDay}
              disabled={isSaving}
              onChange={(event) => setActualDate(event.target.value)}
            />
          </label>
          <Button type="submit" size="sm" disabled={isSaving}>{isSaving ? "Saving…" : datePrompt.submitLabel}</Button>
          <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setAskingFor(null)}>Cancel</Button>
          {completeNeedsDate ? (
            <p className="basis-full text-xs text-muted-foreground">
              The date the funder obligated the award. The award&apos;s &quot;Obligated on&quot; date on the Funding tab marks when eligible costs start; it is usually the same day.
            </p>
          ) : null}
        </form>
      ) : null}
      {message ? <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{message}</p> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
