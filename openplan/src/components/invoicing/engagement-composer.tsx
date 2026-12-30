"use client";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";

import { contractDateProblem } from "@/lib/invoicing/request-dates";
import { changedFields } from "@/lib/api/changed-fields";
import { typedAmountOrThrow } from "@/lib/money/typed-amount";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { describeRequestFailure } from "@/lib/http/request-failure";

export const ENGAGEMENT_KIND_OPTIONS = [
  { value: "contract", label: "Contract" },
  { value: "task_order", label: "Task order" },
  { value: "on_call", label: "On-call" },
  { value: "other", label: "Other" },
] as const;

const BILLING_BASIS_OPTIONS = [
  { value: "", label: "Not specified" },
  { value: "time_and_materials", label: "Time and materials" },
  { value: "lump_sum", label: "Lump sum" },
  { value: "cost_plus", label: "Cost plus" },
  { value: "milestone", label: "Milestone" },
  { value: "progress_payment", label: "Progress payment" },
] as const;

const ENGAGEMENT_STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "active", label: "Active" },
  { value: "closed", label: "Closed" },
] as const;

export type EngagementComposerRecord = {
  id: string;
  clientId: string;
  projectId: string | null;
  title: string;
  referenceCode: string | null;
  engagementKind: string;
  billingBasis: string | null;
  notToExceedAmount: number | string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
  notes: string | null;
};

type EngagementComposerProps = {
  workspaceId: string;
  canWrite: boolean;
  clients: Array<{ id: string; name: string }>;
  projects: Array<{ id: string; name: string }>;
  /** When set, the composer edits this engagement in place; otherwise it creates. */
  engagement?: EngagementComposerRecord | null;
  defaultClientId?: string | null;
};

function engagementDetails(engagement: EngagementComposerRecord | null, defaultClientId: string | null) {
  return {
    clientId: engagement?.clientId ?? defaultClientId ?? "",
    projectId: engagement?.projectId ?? "",
    title: engagement?.title ?? "",
    referenceCode: engagement?.referenceCode ?? "",
    engagementKind: engagement?.engagementKind ?? "contract",
    billingBasis: engagement?.billingBasis ?? "",
    notToExceedAmount: engagement?.notToExceedAmount != null ? String(engagement.notToExceedAmount) : "",
    startDate: engagement?.startDate ?? "",
    endDate: engagement?.endDate ?? "",
    status: engagement?.status ?? "active",
    notes: engagement?.notes ?? "",
  };
}

/** An emptied box clears what was saved. */
function engagementBody(details: ReturnType<typeof engagementDetails>) {
  return {
    clientId: details.clientId,
    projectId: details.projectId || null,
    title: details.title.trim(),
    referenceCode: details.referenceCode.trim() || null,
    engagementKind: details.engagementKind,
    billingBasis: details.billingBasis || null,
    notToExceedAmount: typedAmountOrThrow(details.notToExceedAmount, "contract ceiling"),
    startDate: details.startDate || null,
    endDate: details.endDate || null,
    status: details.status,
    notes: details.notes.trim() || null,
  };
}

/**
 * Inline create/edit for engagements — the contract, task order, or on-call
 * vehicle a client invoice bills under, including its not-to-exceed ceiling.
 */
export function EngagementComposer({
  workspaceId,
  canWrite,
  clients,
  projects,
  engagement = null,
  defaultClientId = null,
}: EngagementComposerProps) {
  const router = useRouter();
  const isEdit = Boolean(engagement);
  const [open, setOpen] = useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const focus=useInlineFormFocus<HTMLButtonElement>(open);
  // The engagement as the form opened on it. A save names only what differs.
  const [opened, setOpened] = useState(() => engagementDetails(engagement, defaultClientId));
  const [details, setDetails] = useState(opened);
  const {
    clientId, projectId, title, referenceCode, engagementKind, billingBasis, notToExceedAmount, startDate, endDate, status, notes,
  } = details;
  const [error, setError] = useState<string | null>(null);
  const refusal = useEntryRefusal();
  const [isSaving, setIsSaving] = useState(false);

  useLeaveWarning(open && Object.keys(changedFields(opened, details, { notToExceedAmount: "number" })).length > 0);

  if (!canWrite) {
    return null;
  }

  const dateProblem = contractDateProblem(startDate, endDate);
  const edit = (change: Partial<typeof details>) => setDetails((current) => ({ ...current, ...change }));

  function openForm() {
    if (engagement) {
      const current = engagementDetails(engagement, defaultClientId);
      setOpened(current);
      setDetails(current);
    }
    setError(null);
    setConfirmed(false); setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    refusal.clear();
    // Dates saved in the wrong order do not hold back the other fields.
    if (dateProblem && (startDate !== opened.startDate || endDate !== opened.endDate)) {
      document.getElementById(`engagement-end-${idSuffix}`)?.focus();
      return;
    }
    setIsSaving(true);

    try {
      const typed = engagementBody(details);
      // A new engagement leaves its blanks out.
      const fields = isEdit
        ? changedFields(engagementBody(opened), typed)
        : Object.fromEntries(Object.entries(typed).filter(([, value]) => value !== null));
      if (Object.keys(fields).length === 0) {
        setOpen(false);
        return;
      }
      const body = { workspaceId, ...fields };
      const response = await fetch(
        isEdit ? `/api/invoicing/engagements/${engagement!.id}` : "/api/invoicing/engagements",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const payload = (await response.json()) as { error?: string; details?: string; problem?: string; field?: string };
      if (!response.ok) {
        if (payload.field && refusal.refuse(payload)) return;
        throw new Error(payload.details || payload.error || "Failed to save contract");
      }

      if (!isEdit) {
        const next = { ...details, title: "", referenceCode: "", notToExceedAmount: "", startDate: "", endDate: "", notes: "" };
        setOpened(next);
        setDetails(next);
      }
      setOpen(false);
      setConfirmed(true);
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the contract"));
    } finally {
      setIsSaving(false);
    }
  }

  if (!open) {
    return (
      <><button ref={focus.triggerRef} type="button" className="openplan-inline-label" onClick={openForm}>
        {isEdit ? "Edit contract" : "Add contract"}
      </button> {confirmed && <span role="status" className="text-sm">Saved.</span>}</>
    );
  }

  const idSuffix = engagement?.id ?? "new";

  return (
    <form ref={focus.formRef} className="mt-2 border border-border/60 bg-background/70 px-4 py-4" onSubmit={handleSubmit} {...refusal.pressed}><fieldset disabled={isSaving} className="min-w-0 space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`engagement-title-${idSuffix}`} className="text-sm font-medium">
            Contract title
          </label>
          <Input
            id={`engagement-title-${idSuffix}`}
            name="title"
            value={title}
            onChange={(event) => edit({ title: event.target.value })}
            placeholder="Corridor study on-call, task order 3, …"
            required
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-client-${idSuffix}`} className="text-sm font-medium">
            Client
          </label>
          <select
            id={`engagement-client-${idSuffix}`}
            name="clientId"
            className="module-select"
            value={clientId}
            onChange={(event) => edit({ clientId: event.target.value })}
            required
          >
            <option value="">Choose a client</option>
            {clients.map((clientOption) => (
              <option key={clientOption.id} value={clientOption.id}>
                {clientOption.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor={`engagement-kind-${idSuffix}`} className="text-sm font-medium">
            Kind
          </label>
          <select
            id={`engagement-kind-${idSuffix}`}
            name="engagementKind"
            className="module-select"
            value={engagementKind}
            onChange={(event) => edit({ engagementKind: event.target.value })}
          >
            {ENGAGEMENT_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-basis-${idSuffix}`} className="text-sm font-medium">
            Billing basis
          </label>
          <select
            id={`engagement-basis-${idSuffix}`}
            name="billingBasis"
            className="module-select"
            value={billingBasis}
            onChange={(event) => edit({ billingBasis: event.target.value })}
          >
            {BILLING_BASIS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-nte-${idSuffix}`} className="text-sm font-medium">
            Not-to-exceed
          </label>
          <Input
            id={`engagement-nte-${idSuffix}`}
            name="notToExceedAmount"
            type="text"
            inputMode="decimal"
            value={notToExceedAmount}
            onChange={(event) => edit({ notToExceedAmount: event.target.value })}
            placeholder="No ceiling"
          />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <div className="space-y-1.5">
          <label htmlFor={`engagement-project-${idSuffix}`} className="text-sm font-medium">
            Project link
          </label>
          <select
            id={`engagement-project-${idSuffix}`}
            name="projectId"
            className="module-select"
            value={projectId}
            onChange={(event) => edit({ projectId: event.target.value })}
          >
            <option value="">No linked project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-reference-${idSuffix}`} className="text-sm font-medium">
            Reference code
          </label>
          <Input
            id={`engagement-reference-${idSuffix}`}
            name="referenceCode"
            value={referenceCode}
            onChange={(event) => edit({ referenceCode: event.target.value })}
            placeholder="Contract or PO number"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-start-${idSuffix}`} className="text-sm font-medium">
            Start date
          </label>
          <Input id={`engagement-start-${idSuffix}`} name="startDate" type="date" value={startDate} onChange={(event) => edit({ startDate: event.target.value })} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-end-${idSuffix}`} className="text-sm font-medium">
            End date
          </label>
          <Input id={`engagement-end-${idSuffix}`} name="endDate" type="date" value={endDate}
            aria-invalid={Boolean(dateProblem)} aria-describedby={dateProblem ? `end-problem-${idSuffix}` : undefined} onChange={(event) => edit({ endDate: event.target.value })} />
          {dateProblem && <p role="alert" id={`end-problem-${idSuffix}`} className="text-sm text-destructive">{dateProblem}</p>}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`engagement-status-${idSuffix}`} className="text-sm font-medium">
            Status
          </label>
          <select
            id={`engagement-status-${idSuffix}`}
            name="status"
            className="module-select"
            value={status}
            onChange={(event) => edit({ status: event.target.value })}
          >
            {ENGAGEMENT_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`engagement-notes-${idSuffix}`} className="text-sm font-medium">
            Notes
          </label>
          <Textarea
            id={`engagement-notes-${idSuffix}`}
            name="notes"
            rows={2}
            value={notes}
            onChange={(event) => edit({ notes: event.target.value })}
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="border-l-2 border-red-400 bg-red-50/80 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isSaving}>
          {isSaving ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </span>
          ) : isEdit ? (
            "Save contract"
          ) : (
            "Create contract"
          )}
        </Button>
        <button type="button" className="openplan-inline-label openplan-inline-label-muted" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </fieldset></form>
  );
}
