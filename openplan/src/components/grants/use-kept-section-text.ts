"use client";

import { useCallback, useState } from "react";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";

/**
 * Text typed for one application section and not saved yet. `basis` is the
 * saved text the typing started from, so the section can say when the saved
 * copy changed underneath. `fromDraftId` names the stored draft the typing
 * started from, when it started from one.
 */
export type KeptSectionText = {
  text: string;
  basis: string | null;
  fromDraftId: string | null;
};

type KeptSections = Record<string, KeptSectionText>;

function readKeptSections(value: unknown): KeptSections {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const sections: KeptSections = {};
  for (const [sectionId, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const { text, basis, fromDraftId } = entry as Record<string, unknown>;
    if (typeof text !== "string") continue;
    sections[sectionId] = {
      text,
      basis: typeof basis === "string" ? basis : null,
      fromDraftId: typeof fromDraftId === "string" ? fromDraftId : null,
    };
  }
  return sections;
}

/**
 * Unsaved text for every section of one application, by section id. It lives
 * here so closing and reopening a section never loses it.
 */
export function useKeptSectionText(viewerId: string | null, opportunityId: string) {
  const [drafts, setDrafts] = useState<KeptSections>({});
  const onDevice = useKeptDraft(
    viewerId ? `openplan-application-sections:${viewerId}:${opportunityId}` : null,
    Object.keys(drafts).length > 0 ? drafts : null,
    (kept) => setDrafts(readKeptSections(kept))
  );

  const keep = useCallback((sectionId: string, draft: KeptSectionText) => {
    setDrafts((current) => ({ ...current, [sectionId]: draft }));
  }, []);

  /**
   * Call after a successful save, or when the person discards the text. After
   * a save, pass the text that was sent as `ifText`: text typed while the save
   * was on its way was not in it, and stays.
   */
  const discard = useCallback((sectionId: string, ifText?: string) => {
    setDrafts((current) => {
      if (!(sectionId in current)) return current;
      if (ifText !== undefined && current[sectionId].text !== ifText) return current;
      const next = { ...current };
      delete next[sectionId];
      return next;
    });
  }, []);

  return { drafts, onDevice, keep, discard };
}
