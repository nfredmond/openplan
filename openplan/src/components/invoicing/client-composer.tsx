"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2 } from "lucide-react";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { changedFields } from "@/lib/api/changed-fields";
import { describeRequestFailure } from "@/lib/http/request-failure";

export const CLIENT_KIND_OPTIONS = [
  { value: "public_agency", label: "Public agency" },
  { value: "tribal_government", label: "Tribal government" },
  { value: "prime_contractor", label: "Prime contractor" },
  { value: "nonprofit", label: "Nonprofit" },
  { value: "private", label: "Private" },
  { value: "other", label: "Other" },
] as const;

export type ClientComposerRecord = {
  id: string;
  name: string;
  clientKind: string;
  billingAddress: string | null;
  contactName: string | null;
  contactEmail: string | null;
  notes: string | null;
};

type ClientComposerProps = {
  workspaceId: string;
  canWrite: boolean;
  /** When set, the composer edits this client in place; otherwise it creates. */
  client?: ClientComposerRecord | null;
};

function clientDetails(client: ClientComposerRecord | null) {
  return {
    name: client?.name ?? "",
    clientKind: client?.clientKind ?? "public_agency",
    contactName: client?.contactName ?? "",
    contactEmail: client?.contactEmail ?? "",
    billingAddress: client?.billingAddress ?? "",
    notes: client?.notes ?? "",
  };
}

/** An emptied box clears what was saved. */
function clientBody(details: ReturnType<typeof clientDetails>) {
  return {
    name: details.name.trim(),
    clientKind: details.clientKind,
    contactName: details.contactName.trim() || null,
    contactEmail: details.contactEmail.trim() || null,
    billingAddress: details.billingAddress.trim() || null,
    notes: details.notes.trim() || null,
  };
}

/**
 * Inline create/edit for invoicing clients — who this workspace bills.
 * Create mode renders collapsed behind an "Add client" toggle; edit mode
 * renders collapsed behind an "Edit" toggle on the client's own card.
 */
export function ClientComposer({ workspaceId, canWrite, client = null }: ClientComposerProps) {
  const router = useRouter();
  const isEdit = Boolean(client);
  const [open, setOpen] = useState(false);
  // The client as the form opened on it. A save names only what differs.
  const [opened, setOpened] = useState(() => clientDetails(client));
  const [details, setDetails] = useState(opened);
  const { name, clientKind, contactName, contactEmail, billingAddress, notes } = details;
  const [error, setError] = useState<string | null>(null);
  const refusal = useEntryRefusal();
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // Escape closes the form only while nothing typed would be lost.
  const focus = useInlineFormFocus<HTMLButtonElement>(open, () => {
    if (!isSaving && Object.keys(changedFields(opened, details)).length === 0) setOpen(false);
  });

  useLeaveWarning(open && Object.keys(changedFields(opened, details)).length > 0);

  if (!canWrite) {
    return null;
  }

  const edit = (change: Partial<typeof details>) => setDetails((current) => ({ ...current, ...change }));

  function openForm() {
    if (client) {
      const current = clientDetails(client);
      setOpened(current);
      setDetails(current);
    }
    setError(null);
    setSaved(false);
    setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    refusal.clear();
    const typed = clientBody(details);
    // A new client leaves its blanks out.
    const fields = isEdit
      ? changedFields(clientBody(opened), typed)
      : Object.fromEntries(Object.entries(typed).filter(([, value]) => value !== null));
    if (Object.keys(fields).length === 0) {
      setOpen(false);
      return;
    }
    setIsSaving(true);

    try {
      const body = { workspaceId, ...fields };
      const response = await fetch(
        isEdit ? `/api/invoicing/clients/${client!.id}` : "/api/invoicing/clients",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const payload = (await response.json()) as { error?: string; details?: string; problem?: string; field?: string };
      if (!response.ok) {
        if (payload.field && refusal.refuse(payload)) return;
        throw new Error(payload.details || payload.error || "Failed to save client");
      }

      if (!isEdit) setDetails(clientDetails(null));
      setOpen(false);
      setSaved(true);
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the client"));
    } finally {
      setIsSaving(false);
    }
  }

  if (!open) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <button ref={focus.triggerRef} type="button" className="openplan-inline-label" onClick={openForm}>
          {isEdit ? "Edit client" : "Add client"}
        </button>
        {saved ? <span role="status" className="text-xs text-muted-foreground">Saved.</span> : null}
      </span>
    );
  }

  return (
    <form ref={focus.formRef} onKeyDown={focus.onKeyDown} className="mt-2 border border-border/60 bg-background/70 px-4 py-4" onSubmit={handleSubmit} {...refusal.pressed}><fieldset disabled={isSaving} className="min-w-0 space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`client-name-${client?.id ?? "new"}`} className="text-sm font-medium">
            Client name
          </label>
          <Input
            id={`client-name-${client?.id ?? "new"}`}
            name="name"
            value={name}
            onChange={(event) => edit({ name: event.target.value })}
            placeholder="City, county, agency, prime, or firm"
            required
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`client-kind-${client?.id ?? "new"}`} className="text-sm font-medium">
            Client kind
          </label>
          <select
            id={`client-kind-${client?.id ?? "new"}`}
            name="clientKind"
            className="module-select"
            value={clientKind}
            onChange={(event) => edit({ clientKind: event.target.value })}
          >
            {CLIENT_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`client-contact-name-${client?.id ?? "new"}`} className="text-sm font-medium">
            Contact name
          </label>
          <Input
            id={`client-contact-name-${client?.id ?? "new"}`}
            name="contactName"
            value={contactName}
            onChange={(event) => edit({ contactName: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`client-contact-email-${client?.id ?? "new"}`} className="text-sm font-medium">
            Contact email
          </label>
          <Input
            id={`client-contact-email-${client?.id ?? "new"}`}
            name="contactEmail"
            type="email"
            value={contactEmail}
            onChange={(event) => edit({ contactEmail: event.target.value })}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`client-billing-address-${client?.id ?? "new"}`} className="text-sm font-medium">
          Billing address
        </label>
        <Textarea
          id={`client-billing-address-${client?.id ?? "new"}`}
          name="billingAddress"
          rows={2}
          value={billingAddress}
          onChange={(event) => edit({ billingAddress: event.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`client-notes-${client?.id ?? "new"}`} className="text-sm font-medium">
          Notes
        </label>
        <Textarea
          id={`client-notes-${client?.id ?? "new"}`}
          name="notes"
          rows={2}
          value={notes}
          onChange={(event) => edit({ notes: event.target.value })}
        />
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
            "Save client"
          ) : (
            "Create client"
          )}
        </Button>
        <button type="button" className="openplan-inline-label openplan-inline-label-muted" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </fieldset></form>
  );
}
