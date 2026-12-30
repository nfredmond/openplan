"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FUNDING_OPPORTUNITY_STATUS_OPTIONS, type FundingOpportunityStatus } from "@/lib/programs/catalog";
import { UTC_TIME_ZONE, dateTimeInputOf, typedInstant, workspaceZoneLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

export type OpportunityDetails = {
  status: FundingOpportunityStatus;
  title: string;
  agencyName: string | null;
  ownerLabel: string | null;
  cadenceLabel: string | null;
  summary: string | null;
  /** What the solicitation set. Shown and edited for a proposal only. */
  solicitationNumber: string | null;
  submissionFormatNote: string | null;
  questionsDueAt: string | null;
};

type Draft = Record<keyof OpportunityDetails, string>;

type Props = {
  opportunityId: string;
  workspaceId: string;
  details: OpportunityDetails;
  /** The title and agency still match a catalog program, which picks the application template. */
  fromCatalog: boolean;
  /**
   * The catalog program this title names. The catalog matches by title alone,
   * and a program tracked for another project still shows as tracked.
   */
  catalogProgramName?: string | null;
  isProposal: boolean;
  /** The workspace's calendar. The questions deadline is shown and entered on its clock, or on UTC without one. */
  calendar: WorkspaceCalendar | null;
};

const TEXT_FIELDS = [
  { name: "title", label: "Title" },
  { name: "agencyName", label: "Agency" },
  { name: "ownerLabel", label: "Lead contact" },
  { name: "cadenceLabel", label: "Application frequency" },
] as const;

const PROPOSAL_TEXT_FIELDS = [{ name: "solicitationNumber", label: "Solicitation number" }] as const;

function toDraft(details: OpportunityDetails, timeZone: string): Draft {
  return {
    status: details.status,
    title: details.title,
    agencyName: details.agencyName ?? "",
    ownerLabel: details.ownerLabel ?? "",
    cadenceLabel: details.cadenceLabel ?? "",
    summary: details.summary ?? "",
    solicitationNumber: details.solicitationNumber ?? "",
    submissionFormatNote: details.submissionFormatNote ?? "",
    questionsDueAt: dateTimeInputOf(details.questionsDueAt, timeZone),
  };
}

/**
 * Edits an opportunity's status and descriptive fields through the opportunity
 * PATCH route, sending only the fields that changed. Mounted only for callers
 * who may write grants. The closing and decision dates, project and decision have
 * their own controls.
 */
export function FundingOpportunityDetailsEditor({
  opportunityId,
  workspaceId,
  details,
  fromCatalog,
  catalogProgramName = null,
  isProposal,
  calendar,
}: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Saved values stand in until the page refreshes with newer ones.
  const pageValues = JSON.stringify(details);
  const [saved, setSaved] = useState<{ over: string; details: OpportunityDetails } | null>(null);
  const current = saved?.over === pageValues ? saved.details : details;
  // Closing the form removes the button that had focus. Without this, a
  // keyboard user is sent back to the top of a long page.
  const summary = useRef<HTMLElement>(null);
  const close = () => {
    setOpen(false);
    summary.current?.focus();
  };

  return (
    <>
      <details className="mt-4" open={open}>
        <summary
          ref={summary}
          className="cursor-pointer text-sm font-semibold text-foreground"
          onClick={(event) => {
            event.preventDefault();
            if (busy) return;
            setMessage(null);
            setOpen(!open);
          }}
        >
          Edit details
        </summary>
        {open ? (
          <DetailsForm
            opportunityId={opportunityId}
            workspaceId={workspaceId}
            details={current}
            fromCatalog={fromCatalog}
            catalogProgramName={catalogProgramName}
            isProposal={isProposal}
            calendar={calendar}
            onBusy={setBusy}
            onCancel={close}
            onSaved={(next) => {
              setSaved({ over: pageValues, details: next });
              setMessage("Details saved.");
              close();
            }}
          />
        ) : null}
      </details>
      {message ? (
        <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      ) : null}
    </>
  );
}

function DetailsForm({
  opportunityId,
  workspaceId,
  details,
  fromCatalog,
  catalogProgramName = null,
  isProposal,
  calendar: pageCalendar,
  onBusy,
  onCancel,
  onSaved,
}: Props & {
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: (details: OpportunityDetails) => void;
}) {
  const router = useRouter();
  // The clock the form opened on, which is the one a typed date is read on.
  const [calendar] = useState(pageCalendar);
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const [initial] = useState(() => toDraft(details, timeZone));
  // A page refresh can bring a newer date while the form still shows this one.
  const [openedQuestionsDueAt] = useState(details.questionsDueAt);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldId = (name: keyof Draft) => `funding-opportunity-details-${opportunityId}-${name}`;
  const changedFields = (Object.keys(draft) as Array<keyof Draft>).filter(
    (name) => draft[name].trim() !== initial[name].trim()
  );
  useLeaveWarning(changedFields.length > 0);
  const losesTemplate = fromCatalog && (changedFields.includes("title") || changedFields.includes("agencyName"));
  const leavesCatalog =
    catalogProgramName !== null && draft.title.trim().toLowerCase() !== catalogProgramName.trim().toLowerCase();

  function update(name: keyof Draft, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
    setError(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || changedFields.length === 0) return;
    if (!draft.title.trim()) {
      setError("Enter a title.");
      return;
    }
    let questionsDueAt: string | null;
    try {
      questionsDueAt = typedInstant(draft.questionsDueAt, timeZone, "when questions are due");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a date and time for when questions are due.");
      return;
    }
    setSaving(true);
    onBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/funding-opportunities/${encodeURIComponent(opportunityId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...Object.fromEntries(
            changedFields.map((name) => [name, name === "questionsDueAt" ? questionsDueAt : draft[name].trim() || null])
          ),
          ...(changedFields.includes("questionsDueAt") ? { replaces: { questionsDueAt: openedQuestionsDueAt } } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: unknown;
        opportunity?: {
          id?: unknown;
          workspace_id?: unknown;
          opportunity_status: FundingOpportunityStatus;
          title: string;
          agency_name: string | null;
          owner_label: string | null;
          cadence_label: string | null;
          summary: string | null;
          // Returned only when one of the three was sent.
          solicitation_number?: string | null;
          submission_format_note?: string | null;
          questions_due_at?: string | null;
        };
      } | null;
      if (!response.ok) {
        throw new Error(
          typeof body?.error === "string" ? body.error : "The details were not saved. Your changes are still here."
        );
      }
      const row = body?.opportunity;
      if (row?.id !== opportunityId || row.workspace_id !== workspaceId) {
        throw new Error("The saved details could not be confirmed. Reload the page.");
      }
      router.refresh();
      onSaved({
        status: row.opportunity_status,
        title: row.title,
        agencyName: row.agency_name,
        ownerLabel: row.owner_label,
        cadenceLabel: row.cadence_label,
        summary: row.summary,
        solicitationNumber: row.solicitation_number === undefined ? details.solicitationNumber : row.solicitation_number,
        submissionFormatNote: row.submission_format_note === undefined ? details.submissionFormatNote : row.submission_format_note,
        questionsDueAt: row.questions_due_at === undefined ? details.questionsDueAt : row.questions_due_at,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The details were not saved. Your changes are still here.");
      setSaving(false);
    } finally {
      onBusy(false);
    }
  }

  return (
    <form className="mt-3 space-y-3 text-sm" onSubmit={(event) => void save(event)}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={fieldId("status")} className="font-semibold text-foreground">
            Status
          </label>
          <select
            id={fieldId("status")}
            className="module-select"
            value={draft.status}
            disabled={saving}
            onChange={(event) => update("status", event.target.value)}
          >
            {FUNDING_OPPORTUNITY_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        {[...TEXT_FIELDS, ...(isProposal ? PROPOSAL_TEXT_FIELDS : [])].map(({ name, label }) => (
          <div key={name} className="min-w-0 space-y-1.5">
            <label htmlFor={fieldId(name)} className="font-semibold text-foreground">
              {label}
            </label>
            <Input
              id={fieldId(name)}
              value={draft[name]}
              maxLength={160}
              required={name === "title"}
              disabled={saving}
              onChange={(event) => update(name, event.target.value)}
            />
          </div>
        ))}
        {isProposal ? (
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={fieldId("questionsDueAt")} className="font-semibold text-foreground">
              Questions due ({workspaceZoneLabel(calendar)})
            </label>
            <Input
              id={fieldId("questionsDueAt")}
              type="datetime-local"
              value={draft.questionsDueAt}
              disabled={saving}
              onChange={(event) => update("questionsDueAt", event.target.value)}
            />
          </div>
        ) : null}
      </div>
      {isProposal ? (
        <div className="space-y-1.5">
          <label htmlFor={fieldId("submissionFormatNote")} className="font-semibold text-foreground">
            Format rules
          </label>
          <Textarea
            id={fieldId("submissionFormatNote")}
            rows={3}
            value={draft.submissionFormatNote}
            maxLength={4000}
            disabled={saving}
            onChange={(event) => update("submissionFormatNote", event.target.value)}
          />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <label htmlFor={fieldId("summary")} className="font-semibold text-foreground">
          Summary
        </label>
        <Textarea
          id={fieldId("summary")}
          rows={3}
          value={draft.summary}
          maxLength={4000}
          disabled={saving}
          onChange={(event) => update("summary", event.target.value)}
        />
      </div>
      {leavesCatalog ? (
        <p role="status" className="text-muted-foreground">
          With a new title, the catalog will no longer count this opportunity as {catalogProgramName}.
        </p>
      ) : null}
      {losesTemplate ? (
        <p role="status" className="text-muted-foreground">
          With a new title or agency, you will need to pick the application template by hand.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving || changedFields.length === 0}>
          {saving ? "Saving…" : "Save details"}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
