"use client";

import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { commentDraftKey, photoUploadKey, replaceHeld, surveyAnswersKey, surveyDraftTokenKey, surveyRequestKey } from "@/lib/engagement/held-text";
import { createPortalTranslator, type PortalMessageBundle, type PortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { portalSourceFingerprint } from "@/lib/engagement/portal-i18n/catalog-sources";
import { PortalRecoveryCopy } from "./portal-recovery-copy";

/** What a resident typed and did not send, to read and copy. The first line of each entry is its question or title. */
export function WordsNotSent({
  heading,
  level: Heading = "h3",
  entries,
  translator,
  onClear,
  clearing = false,
}: {
  heading: "portal.notSent" | "survey.notSent";
  level?: "h2" | "h3";
  entries: string[];
  translator: PortalTranslator;
  /** Removes the saved copy. Left out where the form still needs it. */
  onClear?: () => void;
  /** Set while the site is asked to delete its copy. */
  clearing?: boolean;
}) {
  const headingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const text = entries.map((words) => words.trim()).join("\n\n");
  const [copied, setCopied] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch {
      // A page inside another site may not be allowed to copy. Select the words so the resident can.
      setCopied(null);
      listRef.current?.focus();
      if (listRef.current) window.getSelection()?.selectAllChildren(listRef.current);
    }
  }

  return (
    <section aria-labelledby={headingId} className="mb-4 rounded-xl border border-border/60 p-4 text-start text-sm text-foreground">
      <Heading id={headingId} className="font-semibold">
        <PortalRecoveryCopy translator={translator} message={heading} />
      </Heading>
      <ul ref={listRef} tabIndex={-1} aria-labelledby={headingId} className="mt-2 space-y-3 focus:outline-none">
        {entries.map((words, index) => {
          const [first, ...rest] = words.split("\n");
          return (
            <li key={index} className="[overflow-wrap:anywhere]">
              {first ? <p dir="auto" className="font-medium">{first}</p> : null}
              <p dir="auto" className="whitespace-pre-wrap text-muted-foreground">{rest.join("\n")}</p>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={() => void copy()}>
          <PortalRecoveryCopy translator={translator} message="survey.copyAnswers" />
        </Button>
        {onClear ? (
          <Button type="button" variant="ghost" size="sm" className="h-auto min-h-11 whitespace-normal" disabled={clearing} onClick={onClear}>
            <PortalRecoveryCopy translator={translator} message="recovery.clearSaved" />
          </Button>
        ) : null}
        <span role="status" className="text-xs text-muted-foreground">
          {copied === text ? <PortalRecoveryCopy translator={translator} message="survey.answersCopied" /> : null}
        </span>
      </div>
    </section>
  );
}

const words = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const nameWords = (name: unknown, translator: PortalTranslator): string =>
  words(name) && `${translator.t("portal.nameLabel")}\n${words(name)}`;

/** A comment as `WordsNotSent` shows it. Null when nothing was written. */
export function commentWords(
  comment: { title?: unknown; body?: unknown; whereWords?: unknown; submittedBy?: unknown; zip5?: unknown; primaryLanguage?: unknown },
  translator: PortalTranslator
): string | null {
  const place = words(comment.whereWords);
  if (!words(comment.title) && !words(comment.body) && !place && !words(comment.submittedBy) && !words(comment.zip5) && !words(comment.primaryLanguage)) return null;
  return `${words(comment.title)}\n${[
    words(comment.body),
    place && translator.t("portal.whereRecorded", { place }),
    nameWords(comment.submittedBy, translator),
    words(comment.zip5) && translator.t("portal.demographicsZip") + "\n" + words(comment.zip5),
    words(comment.primaryLanguage) && translator.t("portal.demographicsPrimaryLanguage") + "\n" + words(comment.primaryLanguage),
  ].filter(Boolean).join("\n\n")}`;
}

/** Answers as `WordsNotSent` shows them, with the name typed beside them. */
export function answersNotSent(answers: string[], submittedBy: unknown, translator: PortalTranslator): string[] {
  const given = answers.filter((entry) => entry.trim());
  return [...given, nameWords(submittedBy, translator)].filter(Boolean);
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function parsed(raw: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** Whether the site no longer has that draft. */
export function deleteSiteDraft(shareToken: string, token: string): Promise<boolean> {
  return fetch(`/api/engage/${shareToken}/survey/draft`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ resumeToken: token }),
  }).then((response) => response.ok, () => false);
}

/** Every unsent comment and the survey answers this browser has for a campaign, as `[key, text]` pairs. */
function heldHere(shareToken: string): string {
  try {
    const comments = commentDraftKey(shareToken, "");
    const keys = Object.keys(window.localStorage).filter((key) => key.startsWith(comments) || key === surveyAnswersKey(shareToken));
    return JSON.stringify(keys.sort().map((key) => [key, window.localStorage.getItem(key)]));
  } catch {
    return "[]";
  }
}

function subscribe(changed: () => void) {
  window.addEventListener("storage", changed);
  return () => window.removeEventListener("storage", changed);
}

/** Offer the survey tab without reading any answers until the resident opens it. */
export function useHasSurveyDraftToken(shareToken: string | null) {
  return useSyncExternalStore(subscribe, () => {
    if (!shareToken) return false;
    try {
      return Boolean(window.localStorage.getItem(surveyDraftTokenKey(shareToken)));
    } catch {
      return false;
    }
  }, () => false);
}

/**
 * What this browser kept and never sent, on a page that no longer has the form
 * it was typed in. It only reads: nothing here sends anything, and only the
 * resident clears it.
 */
export function UnsentInBrowser({
  shareToken,
  translator,
  except,
  surveyOnly = false,
}: {
  shareToken: string;
  translator: PortalTranslator;
  /** The key a form on the page already shows. */
  except?: string;
  surveyOnly?: boolean;
}) {
  const held = JSON.parse(useSyncExternalStore(subscribe, () => heldHere(shareToken), () => "[]")) as [string, string][];
  // Clearing changes storage in this tab, which raises no event here.
  const [deletion, setDeletion] = useState<"pending" | "failed" | null>(null);
  const [, setCleared] = useState(0);

  const drafts = held.flatMap(([key, raw]) => {
    if (surveyOnly || key === except) return [];
    const saved = parsed(raw);
    const entry = key === surveyAnswersKey(shareToken) || saved.receipt ? null : commentWords(saved, translator);
    return entry ? [{ key, raw, entry, requestId: words(saved.requestId) }] : [];
  });
  const survey = held.find(([key]) => key === surveyAnswersKey(shareToken) && key !== except);
  const saved = parsed(survey?.[1] ?? "{}");
  const given = saved.receiptId ? [] : answersNotSent(
    [
      ...Object.entries(asRecord(saved.answers)).map(([id, answer]) => {
        const { text, other_text, note } = asRecord(answer);
        // A copy from before 2026-12-29 kept no wording, so only what was typed can be shown.
        return words(asRecord(saved.words)[id]) || `\n${[text, other_text, note].map(words).filter(Boolean).join("\n")}`;
      }),
      ...(Array.isArray(saved.aside) ? saved.aside.map((entry) => String(asRecord(entry).words ?? "")) : []),
    ],
    saved.submittedBy,
    translator
  );

  function clearComments() {
    for (const { key, raw, requestId } of drafts) {
      if (replaceHeld({ key, text: raw }, null) !== "done") continue;
      replaceHeld({ key: photoUploadKey(shareToken, requestId), text: null }, null, true);
    }
    setCleared((count) => count + 1);
  }

  async function clearAnswers() {
    if (!survey) return;
    setDeletion("pending");
    try {
      const token = window.localStorage.getItem(surveyDraftTokenKey(shareToken));
      // Never delete a draft saved in a different tab or one this browser could not open.
      if (window.localStorage.getItem(survey[0]) !== survey[1]) return setDeletion(null);
      if (token && saved.siteDraft === portalSourceFingerprint(token)) {
        if (!await deleteSiteDraft(shareToken, token)) return setDeletion("failed");
        replaceHeld({ key: surveyDraftTokenKey(shareToken), text: token }, null);
      }
      const cleared = replaceHeld({ key: survey[0], text: survey[1] }, null);
      if (cleared === "done" && typeof saved.requestId === "string") {
        replaceHeld({ key: surveyRequestKey(shareToken), text: saved.requestId }, null);
      }
      setDeletion(cleared === "blocked" ? "failed" : null);
      setCleared((count) => count + 1);
    } catch {
      setDeletion("failed");
    }
  }

  return (
    <>
      {drafts.length > 0 ? (
        <WordsNotSent heading="portal.notSent" level="h2" entries={drafts.map(({ entry }) => entry)} translator={translator} onClear={clearComments} />
      ) : null}
      {deletion === "failed" ? <p role="alert"><PortalRecoveryCopy translator={translator} message="survey.draftDiscardFailed" /></p> : null}
      {given.length > 0 ? (
        <WordsNotSent heading="survey.notSent" level="h2" entries={given} translator={translator} onClear={clearAnswers} clearing={deletion === "pending"} />
      ) : null}
    </>
  );
}

/** The same, for a page the server draws. */
export function UnsentOnClosedPage({ shareToken, messages }: { shareToken: string; messages: PortalMessageBundle }) {
  const translator = useMemo(() => createPortalTranslator(messages), [messages]);
  return <UnsentInBrowser shareToken={shareToken} translator={translator} />;
}
