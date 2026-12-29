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
 * Says why a save was refused by the box it is about, or by the button that was pressed, and moves focus
 * there. Spread `pressed` on the element that holds the forms. `refuse` answers false when there is no
 * place left to say it, so the caller can say it at the top.
 */
export function useEntryRefusal() {
  const last = useRef<{ pressed: HTMLElement; root: HTMLElement } | null>(null);
  const [shown, setShown] = useState<{ text: string; after: HTMLElement; box?: Box } | null>(null);
  useEffect(() => {
    if (!shown) return;
    const { text, after, box } = shown;
    const note = document.createElement("p");
    note.id = `refused-${crypto.randomUUID()}`;
    note.tabIndex = -1;
    note.setAttribute("role", "alert");
    note.className = "col-span-full w-full text-sm font-normal text-destructive";
    note.textContent = text;
    after.after(note);
    for (let fold = after.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.setAttribute("open", "");
    box?.setAttribute("aria-invalid", "true");
    box?.setAttribute("aria-describedby", note.id);
    (box ?? note).focus();
    if (document.activeElement !== (box ?? note)) note.focus();
    return () => {
      note.remove();
      box?.removeAttribute("aria-invalid");
      box?.removeAttribute("aria-describedby");
    };
  }, [shown]);
  return {
    pressed: {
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
    clear: () => setShown(null),
  };
}
