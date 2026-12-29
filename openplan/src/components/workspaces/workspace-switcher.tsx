"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { hasUnsavedForms } from "@/lib/ui/use-leave-warning";
import { cn } from "@/lib/utils";
import type { WorkspaceOption } from "@/lib/workspaces/current";

export function useWorkspaceSwitchWarning() {
  const { confirm, confirmDialog } = useConfirmDialog();
  const canSwitch = () => !hasUnsavedForms() || confirm({
    headline: "Switch workspace?",
    consequence: "You may lose unsaved changes on this page.",
    cancelLabel: "Keep editing",
    confirmLabel: "Switch workspace",
  });
  return { canSwitch, confirmDialog };
}

async function postActiveWorkspace(workspaceId: string): Promise<void> {
  const res = await fetch("/api/workspaces/active", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? "Could not switch workspace");
  }
}

/**
 * Direct switch used where OpenPlan knows which workspace contains waiting work.
 * `href` opens a page in that workspace; without it the current page refreshes.
 */
export function WorkspaceSwitchButton({
  workspaceId,
  workspaceName,
  href,
  className,
}: {
  workspaceId: string;
  workspaceName: string;
  href?: string;
  className?: string;
}) {
  const router = useRouter();
  const { canSwitch, confirmDialog } = useWorkspaceSwitchWarning();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {confirmDialog}
      <button
        type="button"
        disabled={pending}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-[0.4rem] border border-border bg-background px-2.5 py-1.5 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-60",
          className,
        )}
        onClick={async () => {
          if (!(await canSwitch())) return;
          setPending(true);
          setError(null);
          try {
            await postActiveWorkspace(workspaceId);
            if (href) router.push(href);
            router.refresh();
          } catch (switchError) {
            setError(switchError instanceof Error ? switchError.message : "Could not switch workspace");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        Open {workspaceName}
      </button>
      {error ? <span className="text-sm text-destructive" role="alert">{error}</span> : null}
    </span>
  );
}

/**
 * Switch the active workspace.
 *
 * A user can belong to more than one workspace (their own plus any they were
 * invited to); this is how they move between them. The selection persists
 * server-side (POST /api/workspaces/active writes an httpOnly cookie that every
 * page loader reads back), so the browser is never the source of truth — this
 * component is handed the current selection as a prop and only tells the server
 * to change it, then refreshes.
 *
 * With a single workspace there is nothing to switch, so it renders the name as
 * plain text — no empty dropdown.
 */
export function WorkspaceSwitcher({
  workspaces,
  currentWorkspaceId,
  currentWorkspaceName,
}: {
  workspaces: WorkspaceOption[];
  currentWorkspaceId: string | null;
  currentWorkspaceName: string;
}) {
  const router = useRouter();
  const { canSwitch, confirmDialog } = useWorkspaceSwitchWarning();
  const [open, setOpen] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  if (workspaces.length <= 1) {
    return <span className="block truncate text-sm font-semibold text-foreground">{currentWorkspaceName}</span>;
  }

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  async function select(workspaceId: string) {
    if (workspaceId === currentWorkspaceId) {
      setOpen(false);
      return;
    }
    if (!(await canSwitch())) {
      close();
      return;
    }
    setPendingId(workspaceId);
    setError(null);
    try {
      await postActiveWorkspace(workspaceId);
      setOpen(false);
      // The selection lives in a server cookie; refresh so every server
      // component re-resolves against the new active workspace.
      router.refresh();
    } catch (switchError) {
      setError(switchError instanceof Error ? switchError.message : "Could not switch workspace");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="relative">
      {confirmDialog}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        aria-controls={listId}
        aria-expanded={open}
        className="inline-flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-sm font-semibold text-foreground transition hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 max-w-[16rem] truncate">{currentWorkspaceName}</span>
        <ChevronsUpDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
      </button>

      {open ? (
        <>
          {/* Click-away layer. */}
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden="true" />
          {/* A plain list of buttons under a disclosure. It used to claim
              `listbox` and `option` roles with a button inside each option and
              no arrow keys, which is neither a listbox nor a list. */}
          <ul
            id={listId}
            aria-label="Switch workspace"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              close();
            }}
            className="absolute left-0 z-20 mt-1 max-h-72 w-64 max-w-[calc(100vw-5rem)] overflow-auto rounded-lg border border-border bg-background/98 py-1 shadow-lg"
          >
            {workspaces.map((workspace) => {
              const isCurrent = workspace.id === currentWorkspaceId;
              const isPending = workspace.id === pendingId;
              return (
                <li key={workspace.id}>
                  <button
                    type="button"
                    onClick={() => void select(workspace.id)}
                    disabled={pendingId !== null}
                    aria-current={isCurrent ? "true" : undefined}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none disabled:opacity-60"
                  >
                    <span className="min-w-0 flex-1 whitespace-normal break-words text-foreground">{workspace.name}</span>
                    {isPending ? (
                      <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-muted-foreground" />
                    ) : isCurrent ? (
                      <Check className="h-3.5 w-3.5 flex-shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : null}
                  </button>
                </li>
              );
            })}
            {error ? (
              <li className="px-3 py-2 text-xs text-destructive" role="alert">
                {error}
              </li>
            ) : null}
          </ul>
        </>
      ) : null}
    </div>
  );
}
