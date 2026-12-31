"use client";

import { useEffect, useRef, useState } from "react";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";

const activeEditors = new Set<string>();

/**
 * Keeps text a person has typed but not saved.
 *
 * While `draft` is not null it is copied to this browser tab's storage and the
 * browser asks before the tab closes or reloads. Pass null once the work is
 * saved or discarded and the copy is removed. `restore` gets the kept copy back
 * on the first visit, which covers a reload and an in-app link that the browser
 * does not ask about.
 *
 * Session storage, not local storage: two tabs on one record keep separate
 * drafts, and nothing stays on a shared computer after the tab closes. Put the
 * user id in `key` so a second person signing in on the same tab never sees it,
 * or pass null when nobody is signed in and the text stays in memory only.
 *
 * `restore` receives whatever was stored, or null when there was nothing to
 * read. Check its shape before using it.
 *
 * With exclusive access, a second mounted editor for the same key stays
 * in memory. It cannot take over the first editor's draft or retire it.
 *
 * Returns whether this tab can keep a copy: false without a key, or when the
 * browser refused the write (storage full or blocked).
 */
export function useKeptDraft<T>(key: string | null, draft: T | null, restore: (kept: unknown) => void, { exclusive = false } = {}): boolean {
  const [refused, setRefused] = useState(false);
  // The key whose copy has been read. Nothing is written or removed before
  // that, so the first render can never replace a kept copy.
  const [readKey, setReadKey] = useState<string | null>(null);
  const restoreRef = useRef(restore);
  useEffect(() => {
    restoreRef.current = restore;
  });

  // Read after mount, not during render, so the server and the browser draw
  // the same first screen.
  useEffect(() => {
    const slot = exclusive && key !== null && activeEditors.has(key) ? null : key;
    if (exclusive && slot !== null) activeEditors.add(slot);
    let kept: unknown = null;
    try {
      kept = slot === null ? null : JSON.parse(window.sessionStorage.getItem(slot) ?? "null");
    } catch {
      // Storage is off or the copy is damaged. The saved version is on screen.
    }
    restoreRef.current(kept);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage can only be read after mount
    setReadKey(slot);
    return () => { if (exclusive && slot !== null) activeEditors.delete(slot); };
  }, [exclusive, key]);

  const text = draft === null ? null : JSON.stringify(draft);
  useEffect(() => {
    if (key === null || readKey !== key) return;
    let written = true;
    try {
      if (text === null) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, text);
    } catch {
      // The text is still on screen and the leave warning below still applies.
      written = false;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only the write itself can tell
    setRefused(!written);
  }, [key, readKey, text]);

  useLeaveWarning(draft !== null);

  return key !== null && (!exclusive || readKey === key) && !refused;
}
