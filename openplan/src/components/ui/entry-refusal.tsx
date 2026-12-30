"use client";

import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";

type Box = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** What a save was refused for. `field` is a dotted path into the entry, or the name of a box. */
export type Refusal = { error?: string; problem?: string; field?: string };

/** The box for `tasks.0.fee`, the first box of `tasks`, or the `startsOn` box for `authorization.startsOn`. */
function boxNamed(scope: HTMLElement, field: string): Box | undefined {
  const name = field.replace(/^(content|schedule|draft|assessment)\./, "");
  const boxes = [...scope.querySelectorAll<Box>("input[name],select[name],textarea[name]")];
  return boxes.find(box => box.name === name) ?? boxes.find(box => box.name.startsWith(`${name}.`)) ?? (/\d/.test(name) ? undefined : boxes.find(box => box.name === name.split(".").at(-1)));
}
/** The box in the form the button belongs to. Without a form, the nearest one inside `root`. */
function boxFor(pressed: HTMLElement, root: HTMLElement, field: string): Box | undefined {
  for (let scope: HTMLElement | null = pressed; scope && root.contains(scope); scope = scope.parentElement) {
    const box = boxNamed(scope, field);
    if (box || scope.tagName === "FORM") return box;
  }
}
function labelOf(box: Box): string {
  // One of a list of checkboxes stands for the whole list.
  const label = box.type === "checkbox" ? box.closest("fieldset")?.querySelector("legend") : box.labels?.[0];
  return box.getAttribute("aria-label") ?? (label?.querySelector("span") ?? label)?.textContent ?? "";
}

/**
 * Says what became of a save where the reader is looking. A refusal goes by the box it is about, or by the
 * button that was pressed, and takes focus. `say` puts good news by the button. Spread `pressed` on the
 * element that holds the forms. When there is no place left to say it, `refuse` answers false and `say`
 * calls `atTop`, so the caller can say it at the top. Good news goes away when the next entry is started,
 * or stopped by the browser, so "Saved." never sits beside something unsaved. A refusal goes away once its
 * own box is changed.
 */
export function useEntryRefusal() {
  const last = useRef<{ pressed: HTMLElement; root: HTMLElement } | null>(null);
  const [shown, setShown] = useState<{ text: string; after: HTMLElement; box?: Box; atTop?: (text: string) => void } | null>(null);
  useEffect(() => {
    if (!shown) return;
    const { text, box, atTop } = shown;
    // A form that closed itself once saved has put focus back on the button that opened it.
    const opener = document.activeElement?.closest("button");
    const after = shown.after.isConnected ? shown.after : opener;
    if (!after) { atTop?.(text); return; }
    const note = document.createElement("p");
    note.id = `save-note-${crypto.randomUUID()}`;
    note.tabIndex = -1;
    note.setAttribute("role", atTop ? "status" : "alert");
    note.className = `col-span-full w-full text-sm font-normal${atTop ? "" : " text-destructive"}`;
    note.textContent = text;
    after.after(note);
    for (let fold = after.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.setAttribute("open", "");
    box?.setAttribute("aria-invalid", "true");
    box?.setAttribute("aria-describedby", note.id);
    // Good news takes focus only where the save left none, as a button does when it is disabled.
    if (!atTop || document.activeElement === document.body) {
      (box ?? note).focus();
      if (document.activeElement !== (box ?? note)) note.focus();
    }
    return () => {
      note.remove();
      box?.removeAttribute("aria-invalid");
      box?.removeAttribute("aria-describedby");
    };
  }, [shown]);
  const nextEntry = (event: FormEvent<HTMLElement>) => { const box = event.target; setShown(now => (now?.atTop || (now?.box === box && event.type !== "invalid") ? null : now)); };
  return {
    pressed: {
      ...clearSuccessOnEdit(nextEntry),
      onClickCapture(event: MouseEvent<HTMLElement>) {
        const button = (event.target as HTMLElement).closest("button");
        // A question asked in a dialog is not the save itself. Its clicks reach here through React, not the page.
        if (button && event.currentTarget.contains(button)) last.current = { pressed: button, root: event.currentTarget };
      },
      onSubmitCapture(event: FormEvent<HTMLElement>) {
        const { submitter } = event.nativeEvent as SubmitEvent;
        last.current = { pressed: (submitter ?? (event.target as HTMLElement).querySelector("button:not([type=button])") ?? event.target) as HTMLElement, root: event.currentTarget };
      },
    },
    refuse({ error = "This was not saved. Try again.", problem, field }: Refusal): boolean {
      const at = last.current;
      if (!at?.pressed.isConnected) return false;
      const box = field ? boxFor(at.pressed, at.root, field) : undefined;
      setShown({ text: box ? `${labelOf(box)}: ${problem ?? error}` : error, after: box ? box.closest("label") ?? box : at.pressed, box });
      return true;
    },
    /** The form empties or closes itself once its save returns, so this waits for that before it looks for the button. */
    say(text: string, atTop: (text: string) => void) {
      const at = last.current;
      if (!at) atTop(text);
      else setTimeout(() => setShown({ text, after: at.pressed, atTop }));
    },
    clear: () => setShown(null),
  };
}

/**
 * Native validation may stop a new attempt before submit fires. Never add onInputCapture here: the browser
 * lets React redraw after it and before onChange, which puts the old value back over what was just typed.
 */
export function clearSuccessOnEdit(clear: (event: FormEvent<HTMLElement>) => void) {
  return { onChangeCapture: clear, onInvalidCapture: clear };
}
