"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sameAnswer } from "@/lib/api/changed-fields";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";

/**
 * The workspace name at the top of the setup page, with Rename for owners and
 * admins. The API checks the role again.
 */
export function WorkspaceNameField({
  workspaceId,
  name,
  canManage,
}: {
  workspaceId: string;
  name: string | null;
  canManage: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The new name, shown until the refreshed page brings its own.
  const [saved, setSaved] = useState<{ was: string | null; now: string } | null>(null);
  const shown = saved && saved.was === name ? saved.now : name;
  const inputRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useLeaveWarning(editing && !sameAnswer(draft, shown));

  // The button that was pressed leaves the page each way, so focus follows.
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (wasEditing.current) {
      renameRef.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);

  function close() {
    setEditing(false);
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim();
    if (!next) {
      setError("Enter a name.");
      return;
    }
    if (next === shown) {
      close();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/workspaces/name", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, name: next }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error);
      setSaved({ was: name, now: next });
      close();
      // The header and the switcher read the name on the server.
      router.refresh();
    } catch (saveError) {
      setError((saveError instanceof Error && saveError.message) || "Could not save the name. Try again.");
      inputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <>
        <div className="module-record-chip min-w-0">
          <span>Workspace</span>
          <strong className="min-w-0 break-words">{shown || "Your workspace"}</strong>
        </div>
        {canManage ? (
          <Button
            ref={renameRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setDraft(shown ?? "");
              setEditing(true);
            }}
          >
            Rename
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <form
      className="flex w-full max-w-xl flex-wrap items-end gap-2"
      onSubmit={save}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) close();
      }}
    >
      <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-sm">
        <span className="text-foreground">Workspace name</span>
        <Input
          ref={inputRef}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          readOnly={saving}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "workspace-name-error" : undefined}
        />
      </label>
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Save"}
      </Button>
      <Button type="button" variant="outline" onClick={close} disabled={saving}>
        Cancel
      </Button>
      {error ? (
        <p id="workspace-name-error" className="w-full text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
