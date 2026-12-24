"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Text a person typed and has not saved yet, for one field of a record.
 * `basis` is the saved text the typing started from, so a caller can say when
 * the saved copy changed underneath. `fromDraftId` names the stored draft the
 * typing started from, when it started from one.
 */
export type KeptDraft = {
  text: string;
  basis: string | null;
  fromDraftId: string | null;
};

type KeptDrafts = Readonly<Record<string, KeptDraft>>;

/** One key per person and record. A second person on the same computer reads nothing. */
export function keptDraftStorageKey(userId: string, scope: string, recordId: string): string {
  return `openplan:kept-draft:${scope}:${userId}:${recordId}`;
}

function parseKeptDrafts(raw: string | null): Record<string, KeptDraft> {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const drafts: Record<string, KeptDraft> = {};
  for (const [fieldId, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.text !== "string") continue;
    drafts[fieldId] = {
      text: record.text,
      basis: typeof record.basis === "string" ? record.basis : null,
      fromDraftId: typeof record.fromDraftId === "string" ? record.fromDraftId : null,
    };
  }
  return drafts;
}

function readKeptDrafts(storageKey: string | null): Record<string, KeptDraft> {
  if (!storageKey) return {};
  try {
    return parseKeptDrafts(window.sessionStorage.getItem(storageKey));
  } catch {
    return {};
  }
}

/** False when the browser refused the write (storage full or blocked). */
function writeKeptDrafts(storageKey: string, drafts: Record<string, KeptDraft>): boolean {
  try {
    if (Object.keys(drafts).length === 0) {
      window.sessionStorage.removeItem(storageKey);
    } else {
      window.sessionStorage.setItem(storageKey, JSON.stringify(drafts));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Keeps unsaved text for the fields of one record, by field id. The text lives
 * in memory so closing and reopening a field never loses it, and is copied to
 * this tab's storage so a reload brings it back. While any text is unsaved the
 * browser asks before the page is left.
 *
 * Pass `storageKey` null when there is no signed-in person to key it by; the
 * text is then kept in memory only. Typing never fails: when the browser
 * refuses the copy, `onDevice` turns false and the text stays in memory.
 */
export function useKeptDrafts(storageKey: string | null): {
  drafts: KeptDrafts;
  /** True while the unsaved text is also copied to this tab's storage. */
  onDevice: boolean;
  keep: (fieldId: string, draft: KeptDraft) => void;
  /**
   * Call after a successful save, or when the person discards the text. After
   * a save, pass the text that was sent as `ifText`: text typed while the save
   * was on its way was not in it, and stays.
   */
  discard: (fieldId: string, ifText?: string) => void;
} {
  const [drafts, setDrafts] = useState<Record<string, KeptDraft>>({});
  const [onDevice, setOnDevice] = useState(storageKey !== null);
  // The key whose stored copy has been read. Nothing is written before that,
  // so the first render can never replace stored text with an empty set.
  const [restoredKey, setRestoredKey] = useState<string | null>(null);

  // Read after mount, not during render, so the server and the browser draw
  // the same first screen.
  useEffect(() => {
    setDrafts(readKeptDrafts(storageKey));
    setRestoredKey(storageKey);
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey || restoredKey !== storageKey) return;
    setOnDevice(writeKeptDrafts(storageKey, drafts));
  }, [storageKey, restoredKey, drafts]);

  const hasUnsaved = Object.keys(drafts).length > 0;
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  const keep = useCallback((fieldId: string, draft: KeptDraft) => {
    setDrafts((current) => ({ ...current, [fieldId]: draft }));
  }, []);

  const discard = useCallback((fieldId: string, ifText?: string) => {
    setDrafts((current) => {
      if (!(fieldId in current)) return current;
      if (ifText !== undefined && current[fieldId].text !== ifText) return current;
      const next = { ...current };
      delete next[fieldId];
      return next;
    });
  }, []);

  return { drafts, onDevice, keep, discard };
}
