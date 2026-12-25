"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { archiveTranslationDrafts, readTranslationDraftState, retainTranslationDrafts, translationDraftKey, translationDraftStorageKey,
  type TranslationDraft, type TranslationDraftRecord, type TranslationDraftScope } from "@/lib/engagement/translation-drafts";
import { translationSnapshotSource, type TranslationSnapshot, type TranslationAddress } from "@/lib/engagement/translation-snapshot";
import type { PendingTranslation } from "@/lib/engagement/pending-translation";

function downloadDraft(raw: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = "translation-drafts.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Freeze the source and saved version when typing starts, and survive a page remount. */
export function useTranslationDrafts(scope: TranslationDraftScope) {
  const [record, setRecord] = useState<TranslationDraftRecord | null>(null);
  const current = useRef<TranslationDraftRecord | null>(null);
  const storedRaw = useRef<string | null>(null);
  const [writeFailed, setWriteFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [archives, setArchives] = useState<Array<{ key: string; raw: string }>>([]);
  const key = translationDraftStorageKey(scope);
  function restore() {
    try {
      const observed = readTranslationDraftState(window.sessionStorage, scope);
      const copies = [];
      for (let index = 0; index < sessionStorage.length; index++) {
        const name = sessionStorage.key(index); if (!name?.startsWith(key + ":archive:")) continue;
        const raw = sessionStorage.getItem(name); if (raw !== null) copies.push({ key: name, raw });
      }
      storedRaw.current = observed.raw; current.current = observed.record; setRecord(observed.record);
      setArchives(copies); setReady(true); setWriteFailed(false); setMessage(null);
    } catch { setReady(false); setMessage("This tab's unsaved translation drafts could not be read. Preserve their copy before starting another draft."); }
  }
  useEffect(() => {
    restore();
    // The page keys this panel by the complete scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  /** False when the words are on the page but this tab could not keep its copy. */
  function remember(next: TranslationDraftRecord): boolean {
    current.current = next; setRecord(next);
    try { const retained = retainTranslationDrafts(window.sessionStorage, next, storedRaw.current); storedRaw.current = JSON.stringify(retained); setWriteFailed(false); setMessage(null); return true; }
    catch { setWriteFailed(true); setMessage("This tab could not retain the latest draft. Keep the page open and download your words before leaving or refreshing."); return false; }
  }
  function observed(snapshot: TranslationSnapshot, address: TranslationAddress, locale: string, text: string): TranslationDraft {
    if (snapshot.campaignId !== scope.campaignId) throw new Error("Different draft campaign");
    const source = translationSnapshotSource(snapshot, address);
    if (!source) throw new Error("Draft source unavailable");
    const row = snapshot.translations.find(row => row.entity_type === address.entityType && row.entity_id === address.entityId && row.field === address.field && row.locale === locale);
    let before: TranslationDraft["before"] = null;
    if (row) { const { revision, ...entry } = row; before = { revision, entry }; }
    return { ...address, locale, text, source, before };
  }
  function find(locale: string, fieldKey: string) { return current.current?.entries.find(entry => translationDraftKey(entry) === `${locale}::${fieldKey}`); }
  function setText(snapshot: TranslationSnapshot, address: TranslationAddress, locale: string, text: string) {
    const value = current.current; if (!ready || !value) return;
    const key = translationDraftKey({ ...address, locale });
    const old = value.entries.find(entry => translationDraftKey(entry) === key);
    const draft = old ? { ...old, text } : observed(snapshot, address, locale, text);
    remember({ ...value, entries: [...value.entries.filter(entry => translationDraftKey(entry) !== key), draft] });
  }
  /**
   * Fill many boxes with one stored write, so a loaded file is kept whole or reported as not kept.
   * The caller has just checked every row against this snapshot, so each one starts from it. A draft
   * begun under older wording would otherwise carry its old source into the save and refuse the batch.
   */
  function setTexts(snapshot: TranslationSnapshot, rows: Array<{ address: TranslationAddress; text: string }>, locale: string): "kept" | "not_kept" | "not_ready" {
    const value = current.current; if (!ready || !value) return "not_ready";
    const entries = new Map(value.entries.map(entry => [translationDraftKey(entry), entry]));
    for (const row of rows) entries.set(translationDraftKey({ ...row.address, locale }), observed(snapshot, row.address, locale, row.text));
    return remember({ ...value, entries: [...entries.values()] }) ? "kept" : "not_kept";
  }
  function clearConfirmed(pending: PendingTranslation) {
    const value = current.current; if (!value) return;
    const entries = value.entries.filter(draft => {
      const requested = pending.intent.entries.find(entry => translationDraftKey({ ...entry, locale: pending.intent.locale }) === translationDraftKey(draft));
      if (!requested || pending.intent.operation !== "save") return true;
      if ("text" in requested && draft.text !== requested.text) return true;
      return JSON.stringify(draft.source) !== JSON.stringify(requested.expectedSource)
        || (draft.before?.entry.id ?? null) !== (requested.expectedTranslation?.id ?? null)
        || (draft.before?.revision ?? null) !== (requested.expectedTranslation?.revision ?? null);
    });
    remember({ ...value, reason: value.reason === (pending.intent.reason ?? "") ? "" : value.reason, entries });
  }
  function reopen(pending: PendingTranslation, snapshot: TranslationSnapshot) {
    // Publication keeps its machine authorship and original baseline in the
    // archive. A refreshed source requires a separately reviewed generation.
    if (pending.intent.operation === "publish_generated") return;
    const value = current.current; if (!value) return;
    const drafts = pending.intent.entries.map((entry, index) => {
      const text = "text" in entry && typeof entry.text === "string" ? entry.text : pending.before[index]?.entry.translated_text ?? "";
      if (!translationSnapshotSource(snapshot, entry)) return { entityType: entry.entityType, entityId: entry.entityId, field: entry.field,
        locale: pending.intent.locale, text, source: entry.expectedSource, before: pending.before[index] };
      return observed(snapshot, entry, pending.intent.locale, text);
    });
    const keys = new Set(drafts.map(translationDraftKey));
    remember({ ...value, reason: "", entries: [...value.entries.filter(entry => !keys.has(translationDraftKey(entry))), ...drafts] });
  }
  function clear(keys: string[], locale: string) {
    const value = current.current; if (value) remember({ ...value, entries: value.entries.filter(entry => !keys.some(key => `${locale}::${key}` === translationDraftKey(entry))) });
  }
  function archive() {
    try {
      archiveTranslationDrafts(window.sessionStorage, scope, current.current); restore();
    }
    catch { setMessage("The draft copy could not be preserved. Keep this page open and download it before retrying."); }
  }
  const recovery = <div className="mt-3 space-y-2 text-sm">
    {message && <p role="alert">{message}</p>}
    {!ready && <Button className="h-auto min-h-10 min-w-0 max-w-full whitespace-normal" type="button" variant="outline" onClick={restore}>Retry unsaved draft recovery</Button>}
    {writeFailed && <Button className="h-auto min-h-10 min-w-0 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => { if (current.current) remember(current.current); }}>Retry retaining latest draft</Button>}
    {(message || Boolean(record?.entries.length)) && <details className="rounded-lg border border-border p-3"><summary>Unsaved translation drafts</summary>
      <p className="mt-2">These are the draft words on this page. Download them before closing the tab. If browser storage differs, preserve both copies before starting fresh.</p>
      {record?.entries.map(draft => <div key={translationDraftKey(draft)} className="mt-2 whitespace-pre-wrap break-words"><p>{draft.field} ({draft.locale})</p><p>{draft.text}</p></div>)}
      <div className="mt-2 flex flex-wrap gap-2"><Button className="h-auto min-h-10 min-w-0 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => {
        try {
          const raw = record ? JSON.stringify(record) : sessionStorage.getItem(key);
          if (raw === null) throw new Error("No stored draft copy");
          downloadDraft(raw);
        }
        catch { setMessage("The draft could not be downloaded. Keep this page open and retry recovery."); }
      }}>Download unsaved drafts</Button>
      {message && record && <Button className="h-auto min-h-10 min-w-0 max-w-full whitespace-normal" type="button" variant="outline" onClick={() => {
        try { const raw = sessionStorage.getItem(key); if (raw === null) throw new Error("No stored copy"); downloadDraft(raw); }
        catch { setMessage("The stored copy could not be downloaded. The words on this page are unchanged."); }
      }}>Download stored draft copy</Button>}
      <Button className="h-auto min-h-10 min-w-0 max-w-full whitespace-normal" type="button" variant="outline" onClick={archive}>Preserve these drafts and start fresh</Button></div>
    </details>}
    {archives.length > 0 && <details className="rounded-lg border border-border p-3"><summary>Earlier unsaved draft copies ({archives.length})</summary>
      {archives.map((copy, index) => <Button className="h-auto min-h-10 min-w-0 max-w-full whitespace-normal" key={copy.key} type="button" variant="outline" onClick={() => downloadDraft(copy.raw)}>Download earlier draft copy {index + 1}</Button>)}
    </details>}
  </div>;
  return { ready, record, find, setText, setTexts, clearConfirmed, reopen, clear, recovery,
    reason: record?.reason ?? "", setReason: (reason: string) => { if (current.current) remember({ ...current.current, reason }); } };
}
