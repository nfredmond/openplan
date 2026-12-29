"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatMoney } from "@/lib/money/format";
import type { ProjectSpendEntryRow } from "@/lib/projects/budget-queries";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { ProjectSpendEntryForm } from "./project-spend-entry-form";

/**
 * Correct or delete one entry in the project spend ledger.
 *
 * The page shows these only to roles holding invoices.write, and the route
 * checks again. An entry already used by a contract or a work program is
 * refused by the database, and the reason it was refused is shown here.
 */
export function ProjectSpendEntryControls({
  projectId,
  entry,
  deliverableOptions,
  listHeadingId,
}: {
  projectId: string;
  entry: ProjectSpendEntryRow;
  deliverableOptions: Array<{ id: string; title: string }>;
  /** The heading of the list this entry is in, which takes focus when the entry is deleted. */
  listHeadingId: string;
}) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const focus = useInlineFormFocus<HTMLButtonElement>(isEditing, () => setIsEditing(false));

  async function handleDelete() {
    setError(null);
    const confirmed = await confirm({
      headline: "Delete spending entry",
      prompt: `Delete “${entry.description}” (${formatMoney(entry.amount, { precision: "cents" })})?`,
      consequence: "This cannot be undone. The project's spending total will no longer include it.",
      confirmLabel: "Delete entry",
    });
    if (!confirmed) return;

    setIsDeleting(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/spend-entries?entryId=${entry.id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "The entry was not deleted. Try again.");
      // The row and its buttons are about to go, so the keyboard stays in the list.
      document.getElementById(listHeadingId)?.focus();
      router.refresh();
    } catch (deleteError) {
      setError(describeRequestFailure(deleteError, "delete the entry"));
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      {isEditing ? (
        <ProjectSpendEntryForm
          projectId={projectId}
          deliverableOptions={deliverableOptions}
          entry={entry}
          onClose={() => setIsEditing(false)}
          focus={focus}
        />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            ref={focus.triggerRef}
            type="button"
            variant="ghost"
            size="sm"
            disabled={isDeleting}
            aria-label={`Edit ${entry.description}`}
            onClick={() => {
              setError(null);
              setIsEditing(true);
            }}
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isDeleting}
            aria-label={`Delete ${entry.description}`}
            onClick={() => void handleDelete()}
          >
            {isDeleting ? "Deleting…" : "Delete"}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {confirmDialog}
    </>
  );
}
