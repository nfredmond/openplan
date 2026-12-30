"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { changedFields } from "@/lib/api/changed-fields";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2, Pencil } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Form, FormActions, FormError, FormField, FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type MissionDetails = { title: string; geographyLabel: string | null; notes: string | null };

/** Fix a mission's name, place or notes. Status and area have their own controls. */
export function MissionDetailsEditor({ missionId, details }: { missionId: string; details: MissionDetails }) {
  const router = useRouter();
  const saved = { title: details.title, geographyLabel: details.geographyLabel ?? "", notes: details.notes ?? "" };
  // Null while closed. What was on record at opening travels with the draft.
  const [draft, setDraft] = useState<{ from: typeof saved; to: typeof saved } | null>(null);
  // The button leaves the page while the form is open, so it takes focus back on return.
  const [wasOpened, setWasOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLeaveWarning(draft !== null && Object.keys(changedFields(draft.from, draft.to)).length > 0);

  if (!draft) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        autoFocus={wasOpened}
        onClick={() => { setError(null); setWasOpened(true); setDraft({ from: saved, to: saved }); }}
      >
        <Pencil className="h-4 w-4" />
        Edit details
      </Button>
    );
  }

  const edit = (change: Partial<typeof saved>) => setDraft({ ...draft, to: { ...draft.to, ...change } });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const { from, to } = draft;
    const title = to.title.trim();
    if (!title) {
      setError("Enter a name for the mission.");
      return;
    }
    // Only what changed, so a colleague's edit to another field is not undone.
    const changes = {
      ...(title !== from.title ? { title } : {}),
      ...(to.geographyLabel.trim() !== from.geographyLabel ? { geographyLabel: to.geographyLabel.trim() || null } : {}),
      ...(to.notes.trim() !== from.notes ? { notes: to.notes.trim() || null } : {}),
    };
    if (Object.keys(changes).length === 0) {
      setDraft(null);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/aerial/missions/${missionId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "The details were not saved. Try again.");
        return;
      }
      setDraft(null);
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Form className="w-full max-w-2xl" aria-label="Mission details" onSubmit={save}>
      <FormField>
        <FormLabel htmlFor="mission-details-title">Mission name</FormLabel>
        <Input id="mission-details-title" autoFocus required maxLength={200} value={draft.to.title} onChange={(event) => edit({ title: event.target.value })} />
      </FormField>
      <FormField>
        <FormLabel htmlFor="mission-details-place" optional>Place</FormLabel>
        <Input id="mission-details-place" maxLength={200} value={draft.to.geographyLabel} onChange={(event) => edit({ geographyLabel: event.target.value })} />
      </FormField>
      <FormField>
        <FormLabel htmlFor="mission-details-notes" optional>Notes</FormLabel>
        <Textarea id="mission-details-notes" rows={3} maxLength={4000} value={draft.to.notes} onChange={(event) => edit({ notes: event.target.value })} />
      </FormField>
      {error ? <FormError>{error}</FormError> : null}
      <FormActions>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {saving ? "Saving…" : "Save details"}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </FormActions>
    </Form>
  );
}
