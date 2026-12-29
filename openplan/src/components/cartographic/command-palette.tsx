"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

import { ModalDialog } from "@/components/ui/modal-dialog";

import {
  buildPaletteCommands,
  type AppNavPaletteCommand,
} from "@/components/nav/nav-registry";
import {
  RECORD_SEARCH_MAX_QUERY_LENGTH,
  RECORD_SEARCH_MIN_QUERY_LENGTH,
  RECORD_SEARCH_RESULT_LIMIT,
  normalizeRecordSearchQuery,
  recordMatchRank,
  recordSearchKindLabel,
  recordSearchWords,
  recordTitleMatchesQuery,
  type RecordSearchResponse,
  type RecordSearchResult,
} from "@/lib/search/record-search";

// Every navigable module, grouped like the rail — the shared nav registry is
// the single source, so the palette can never drift out of sync with what the
// rail and the auth proxy know about.
const COMMANDS: AppNavPaletteCommand[] = buildPaletteCommands();

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_GIVE_UP_MS = 8000;

/**
 * One row of the list: a page from the navigation, or something found by name.
 * `rank` is how well its name fits the typed text (`recordMatchRank`), lower is
 * better.
 */
type PaletteItem = { href: string; label: string; detail: string; found: boolean; rank: number };

/**
 * A page found by a whole keyword, as "tip" finds Programming cycles: below
 * names with a word that starts that way, above names that only contain the
 * letters ("Multipurpose trail").
 */
const PAGE_SHORT_NAME_RANK = 2.25;
/** A page found by its group or the start of a keyword: below every matching name. */
const PAGE_KEYWORD_RANK = 4;

/**
 * What the last answered search returned. `answered` is the text it answered,
 * or null when nothing has answered since the box opened.
 */
type Found = {
  answered: string | null;
  records: RecordSearchResult[];
  unsearched: string[];
  /** The server left matches out of its answer. */
  more: boolean;
  failed: boolean;
};

const NOTHING_FOUND_YET: Found = { answered: null, records: [], unsearched: [], more: false, failed: false };

/**
 * How well a page fits the typed text, or null when it does not.
 *
 * A page matches when every typed word is part of its name, or starts one of
 * its group's or keywords' words. Keywords are not on screen, so a hit in the
 * middle of one ("main" in "cross-domain") would list a page the planner cannot
 * explain. A page whose name holds every word is ranked like a record's name.
 */
function pageMatchRank(command: AppNavPaletteCommand, query: string): number | null {
  const label = command.label.toLowerCase();
  const keywords = (command.keywords ?? "").toLowerCase().split(/\s+/);
  const hidden = [...command.group.toLowerCase().split(/\s+/), ...keywords];
  const beyondName = recordSearchWords(query.toLowerCase()).filter((word) => !label.includes(word));
  if (beyondName.length === 0) return recordMatchRank(command.label, query);
  if (beyondName.every((word) => keywords.includes(word))) return PAGE_SHORT_NAME_RANK;
  return beyondName.every((word) => hidden.some((hiddenWord) => hiddenWord.startsWith(word))) ? PAGE_KEYWORD_RANK : null;
}

/**
 * Where a row sorts when text is typed, lowest first. The better name match
 * leads, and a record leads a page that matches no better. A page named exactly
 * what was typed is the one exception and is always first, so typing a page's
 * name and pressing Enter never waits for the name search.
 */
function listPlace(item: PaletteItem): number {
  if (item.found) return item.rank * 2 + 1;
  return item.rank === 0 ? 0 : item.rank * 2 + 2;
}

/** Rows still shown from the last answer while the next one is on its way. */
function stillMatching(found: Found, query: string): RecordSearchResult[] {
  if (!query || found.failed) return [];
  return found.records.filter((record) => recordTitleMatchesQuery(record.title, query));
}

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [activeHref, setActiveHref] = useState<string | null>(null);
  const [found, setFound] = useState<Found>(NOTHING_FOUND_YET);
  const [attempt, setAttempt] = useState(0);
  const [prevOpen, setPrevOpen] = useState(open);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const listId = useId();

  // Reset when the palette transitions to open — the adjust-state-during-render
  // pattern (not an effect), so query/selection are fresh on each open.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setQuery("");
      setActiveHref(null);
      setFound(NOTHING_FOUND_YET);
    }
  }

  // Global ⌘K / Ctrl+K opens the palette from anywhere (external key events).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        } else {
          onOpenChange(true);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange]);

  const text = normalizeRecordSearchQuery(query);
  // Empty lists what changed most recently. One character would match nearly
  // every name, so names are searched from two.
  const searchable = text.length === 0 || text.length >= RECORD_SEARCH_MIN_QUERY_LENGTH;
  const settled = found.answered === text;
  const pending = searchable && !settled;

  /*
    Ask the server a moment after typing stops. Leaving, closing or typing again
    cancels the request and marks it stale, so a slow older answer can never
    replace a newer one.
  */
  useEffect(() => {
    if (!open || !searchable) return;
    let stale = false;
    const controller = new AbortController();

    async function search() {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`, {
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        if (!response.ok) throw new Error(`Search answered ${response.status}`);
        const body = (await response.json()) as Partial<RecordSearchResponse>;
        if (stale) return;
        // The answer's own order, best match first. Rows left from an earlier
        // answer do not keep their places: they were ranked for other text.
        setFound({
          answered: text,
          records: (Array.isArray(body.results) ? body.results : []).slice(0, RECORD_SEARCH_RESULT_LIMIT),
          unsearched: Array.isArray(body.unsearched) ? body.unsearched : [],
          more: body.more === true,
          failed: false,
        });
      } catch {
        if (stale) return;
        setFound({ answered: text, records: [], unsearched: [], more: false, failed: true });
      }
    }

    const start = window.setTimeout(search, text ? SEARCH_DEBOUNCE_MS : 0);
    const giveUp = window.setTimeout(() => controller.abort(), SEARCH_GIVE_UP_MS);
    return () => {
      stale = true;
      window.clearTimeout(start);
      window.clearTimeout(giveUp);
      controller.abort();
    };
  }, [open, searchable, text, attempt]);

  const pages = useMemo<PaletteItem[]>(
    () =>
      COMMANDS.flatMap((command) => {
        const rank = pageMatchRank(command, text);
        return rank === null
          ? []
          : [{ href: command.href, label: command.label, detail: command.group, found: false, rank }];
      }),
    [text],
  );

  const records = useMemo<PaletteItem[]>(() => {
    if (!searchable) return [];
    const shown = settled ? found.records : stillMatching(found, text);
    return shown.map((record) => ({
      href: record.href,
      label: record.title,
      detail: recordSearchKindLabel(record.kind),
      found: true,
      rank: recordMatchRank(record.title, text),
    }));
  }, [found, searchable, settled, text]);

  // Typed: best name match first, pages and records together (`listPlace`).
  // Empty: what changed most recently first, then every page.
  const items = [...records, ...pages];
  if (text) items.sort((left, right) => listPlace(left) - listPlace(right));

  /*
    The highlight follows a row, not a position. While names are on their way
    the first row can still change, so nothing is highlighted until the answer
    is in: Enter must not open a row that was not there a moment ago. A page
    named exactly what was typed stays first whatever arrives, and is
    highlighted at once.
  */
  const chosen = activeHref === null ? -1 : items.findIndex((item) => item.href === activeHref);
  const firstStays = !pending || (text !== "" && items.length > 0 && listPlace(items[0]) === 0);
  const active = chosen >= 0 ? chosen : items.length === 0 || !firstStays ? -1 : 0;

  if (!open) return null;

  function go(item: PaletteItem | undefined) {
    if (!item) return;
    onOpenChange(false);
    router.push(item.href);
  }

  const optionId = (index: number) => `${listId}-option-${index}`;

  function highlight(index: number) {
    const item = items[index];
    if (!item) return;
    setActiveHref(item.href);
    document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" });
  }

  function onInputKeyDown(event: React.KeyboardEvent) {
    // Escape is the dialog's own: `ModalDialog` closes on it and returns focus.
    if (event.key === "ArrowDown") {
      event.preventDefault();
      highlight(Math.min(active + 1, items.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      highlight(Math.max(active - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(items[active]);
    }
  }

  function retry() {
    setFound(NOTHING_FOUND_YET);
    setAttempt((count) => count + 1);
    inputRef.current?.focus();
  }

  // A failed or partial search never reads as "nothing found".
  const incomplete = settled && (found.failed || found.unsearched.length > 0);
  const status = !searchable
    ? items.length === 0
      ? "Keep typing to search by name."
      : ""
    : pending
      ? text
        ? "Searching…"
        : ""
      : found.failed
        ? "Search failed."
        : found.unsearched.length > 0
          ? `Could not search: ${found.unsearched.join(", ")}.`
          : items.length === 0
            ? "Nothing found."
            : found.more
              ? "More matches. Keep typing."
              : "";

  /*
    A real modal with a combobox inside. It used to be a hand-built overlay:
    focus could leave it, closing did not return focus, and moving the highlight
    with the arrow keys was silent because the list had no roles. The input now
    owns a listbox and names the highlighted option.
  */
  return (
    <ModalDialog
      titleId={titleId}
      onRequestClose={() => onOpenChange(false)}
      initialFocusRef={inputRef}
      closeOnBackdropPress
      className="mt-[6vh] w-[calc(100%-2rem)] max-w-lg rounded-xl shadow-2xl sm:mt-[12vh]"
    >
      <h2 id={titleId} className="sr-only">
        Search
      </h2>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {/* 16px on a phone: a smaller field makes iOS zoom the page on focus. */}
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveHref(null);
          }}
          onKeyDown={onInputKeyDown}
          placeholder="Find a project, plan or page…"
          aria-label="Find a project, plan or page"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          maxLength={RECORD_SEARCH_MAX_QUERY_LENGTH}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          className="min-w-0 w-full bg-transparent py-3 text-base placeholder:text-muted-foreground sm:text-sm"
        />
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label="Close search"
          className="min-h-11 min-w-11 shrink-0 rounded border border-border px-2 py-1.5 text-label text-muted-foreground sm:min-h-0 sm:min-w-0 sm:px-1.5 sm:py-0.5"
        >
          <span className="sm:hidden">Close</span>
          <span className="hidden sm:inline">esc</span>
        </button>
      </div>

      <ul
        id={listId}
        role="listbox"
        aria-label="Search results"
        className="max-h-[min(20rem,40dvh)] overflow-auto overscroll-contain py-1"
      >
        {items.map((item, index) => {
          // Typed text mixes pages and names by how well they match, so only
          // the empty box has two groups to head.
          const heading = text
            ? null
            : index === 0 && item.found
              ? "Recently updated"
              : index > 0 && item.found !== items[index - 1].found
                ? "Pages"
                : null;
          return [
            heading ? (
              <li
                key={`${item.href}-heading`}
                role="presentation"
                className="px-3 pb-1 pt-2 text-label uppercase tracking-wide text-muted-foreground"
              >
                {heading}
              </li>
            ) : null,
            // An option, not a button inside one: focus stays in the input and
            // `aria-activedescendant` says which row is highlighted.
            <li
              key={item.href}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              onClick={() => go(item)}
              // Movement, not arrival: a row scrolled under a resting pointer
              // by the arrow keys must not take the highlight back.
              onMouseMove={index === active ? undefined : () => setActiveHref(item.href)}
              className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-sm sm:min-h-0 ${
                index === active ? "bg-secondary text-foreground shadow-[inset_3px_0_0_var(--accent)]" : "text-foreground/90"
              }`}
            >
              <span className="min-w-0 truncate font-medium">{item.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{item.detail}</span>
            </li>,
          ];
        })}
      </ul>

      <div className="flex items-center justify-between gap-3 px-3 text-sm text-muted-foreground">
        <p role="status" className={status ? "py-3" : undefined}>
          {status}
        </p>
        {incomplete ? (
          <button type="button" onClick={retry} className="shrink-0 py-3 font-medium text-foreground underline">
            Try again
          </button>
        ) : null}
      </div>
    </ModalDialog>
  );
}
