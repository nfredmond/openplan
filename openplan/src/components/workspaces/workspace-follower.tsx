"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { mayHaveUnsavedWork, watchForUnsavedWork } from "@/lib/ui/unsaved-work";
import type { WorkspaceOption } from "@/lib/workspaces/current";
import {
  chooseWorkspace,
  isMovingTo,
  keepShownWorkspace,
  moveTabTo,
  readChosenWorkspaceId,
} from "@/lib/workspaces/page-workspace";

const CHANNEL = "openplan.workspace";

/**
 * Keeps this tab on the workspace the browser has chosen. The frame is not read
 * again on a menu click, so a switch in another tab never reached it.
 *
 * It compares the shared choice with the header when another tab changes it,
 * when this tab is shown again and when another page opens. That reads a cookie
 * and sends nothing. When they differ the whole frame is read again, with the
 * page held back meanwhile. Unsaved work stops that and asks.
 */
export function WorkspaceFollower({
  currentWorkspaceId,
  workspaces,
  children,
}: {
  currentWorkspaceId: string | null;
  workspaces: WorkspaceOption[];
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [following, startFollowing] = useTransition();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const staying = useRef(false);
  const refreshing = useRef(false);

  const nameOf = (id: string | null, otherwise: string) =>
    workspaces.find((option) => option.id === id)?.name ?? otherwise;
  const shownName = nameOf(currentWorkspaceId, "this workspace");
  // A workspace joined in the other tab is not in this tab's list yet.
  const chosenName = nameOf(chosenId, "the workspace you just joined");

  const follow = useCallback((workspaceId: string) => {
    setAsking(false);
    moveTabTo(workspaceId);
    refreshing.current = true;
    startFollowing(() => router.refresh());
  }, [router]);

  const check = useCallback(() => {
    if (document.hidden || staying.current || !currentWorkspaceId) return;
    const chosen = readChosenWorkspaceId();
    setChosenId(chosen);
    if (!chosen || chosen === currentWorkspaceId) setAsking(false);
    else if (isMovingTo(chosen) || !mayHaveUnsavedWork()) follow(chosen);
    else setAsking(true);
  }, [currentWorkspaceId, follow]);

  useEffect(() => {
    refreshing.current = following;
  }, [following]);

  // Showing a tab sends several events. One refresh to the same workspace answers them all.
  const checkWhenShown = useCallback(() => {
    if (!refreshing.current || !isMovingTo(readChosenWorkspaceId() ?? "")) check();
  }, [check]);

  // The frame is mounted again for each workspace, so this starts clean.
  useEffect(() => watchForUnsavedWork(), []);

  // The frame has just been read. A choice its list lacks is one the server ignored.
  useLayoutEffect(() => {
    moveTabTo(null);
    if (currentWorkspaceId && !workspaces.some((option) => option.id === readChosenWorkspaceId())) {
      keepShownWorkspace(currentWorkspaceId);
    }
  }, [currentWorkspaceId, workspaces]);

  // Always checked here: opening a page can replace a refresh under way.
  useLayoutEffect(() => {
    check();
  }, [check, pathname, search, workspaces]);

  const tellOtherTabs = useRef<() => void>(() => {});
  useEffect(() => {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = checkWhenShown;
    tellOtherTabs.current = () => channel.postMessage(null);
    tellOtherTabs.current();
    window.addEventListener("focus", checkWhenShown);
    window.addEventListener("pageshow", checkWhenShown);
    document.addEventListener("visibilitychange", checkWhenShown);
    return () => {
      channel.close();
      window.removeEventListener("focus", checkWhenShown);
      window.removeEventListener("pageshow", checkWhenShown);
      document.removeEventListener("visibilitychange", checkWhenShown);
    };
  }, [checkWhenShown]);

  async function stay() {
    if (!currentWorkspaceId) return;
    staying.current = true;
    setAsking(false);
    setError(null);
    try {
      await chooseWorkspace(currentWorkspaceId);
      moveTabTo(null);
      tellOtherTabs.current();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not switch workspace");
    } finally {
      staying.current = false;
    }
  }

  if (following) {
    return <p role="status" className="p-6 text-sm text-muted-foreground">Opening {chosenName}</p>;
  }
  return (
    <>
      {error ? (
        <p role="alert" className="p-4 text-sm text-destructive">
          Your other tabs are still in {chosenName}. {error}
        </p>
      ) : null}
      {children}
      {asking ? (
        <ConfirmDialog
          request={{
            headline: `You switched to ${chosenName} in another tab`,
            consequence: `This page may have unsaved work in ${shownName}. Staying keeps it and returns your other tabs to ${shownName}. Going discards it.`,
            cancelLabel: `Stay in ${shownName}`,
            confirmLabel: `Go to ${chosenName}`,
          }}
          onSettle={(go) => (go && chosenId ? follow(chosenId) : void stay())}
        />
      ) : null}
    </>
  );
}
