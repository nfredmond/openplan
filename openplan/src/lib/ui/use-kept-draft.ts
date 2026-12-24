"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps text a person has typed but not saved.
 *
 * While `draft` is not null it is copied to this browser tab's storage and the
 * browser asks before the tab closes or reloads. Pass null once the work is
 * saved or discarded and the copy is removed. On the first visit with a kept
 * copy, `restore` gets it back, which covers a reload and an in-app link that
 * the browser does not ask about.
 *
 * Session storage, not local storage: two tabs on one record keep separate
 * drafts, and nothing stays on a shared computer after the tab closes. Put the
 * user id in `key` so a second person signing in on the same tab never sees it.
 *
 * `restore` receives whatever was stored. Check its shape before using it.
 */
export function useKeptDraft<T>(key: string, draft: T | null, restore: (kept: unknown) => void) {
  const readKey = useRef<string | null>(null);
  const restoreRef = useRef(restore);
  useEffect(() => {
    restoreRef.current = restore;
  });

  // Runs before the effect below, which would otherwise clear the kept copy first.
  useEffect(() => {
    if (readKey.current === key) return;
    readKey.current = key;
    try {
      const kept = window.sessionStorage.getItem(key);
      if (kept) restoreRef.current(JSON.parse(kept));
    } catch {
      // Storage is off or the copy is damaged. The saved version is on screen.
    }
  }, [key]);

  const text = draft === null ? null : JSON.stringify(draft);
  useEffect(() => {
    try {
      if (text === null) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, text);
    } catch {
      // Storage is off or full. The leave warning below still applies.
    }
  }, [key, text]);

  const unsaved = draft !== null;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}
