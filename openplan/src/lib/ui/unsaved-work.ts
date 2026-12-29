/**
 * Whether the page may hold work a person has not saved. Every text field,
 * list and tick on the page is watched, inside a form or not. Two things have
 * to say so themselves: work held anywhere else, such as a shape drawn on a map
 * or a section that closes over its fields, calls `useLeaveWarning`; and a
 * control that leaves nothing to save is marked `data-nothing-to-save`.
 */

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Each field the person has been in, with what it held first. Null when that was not seen. */
const fields = new Map<Field, string | null>();

/** The field whose change is being handled right now. */
let typing: Field | null = null;

const isTick = (field: Field) => field instanceof HTMLInputElement && ["checkbox", "radio"].includes(field.type);
function contents(field: Field): string {
  if (isTick(field)) return String((field as HTMLInputElement).checked);
  if (field instanceof HTMLSelectElement) return Array.from(field.selectedOptions, (option) => option.value).join("\n");
  return field.value;
}

/** A filter, a map layer switch and a choice saved as it is made are marked. A search box needs no mark. */
function isField(target: EventTarget | null): target is Field {
  if (!(target instanceof HTMLElement) || target.closest("[data-nothing-to-save]")) return false;
  if (target instanceof HTMLInputElement) return target.type !== "search";
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

function noteStart({ target }: Event) {
  if (isField(target) && !fields.has(target)) fields.set(target, contents(target));
}

function noteChange({ target }: Event) {
  if (!isField(target)) return;
  if (!fields.has(target)) fields.set(target, null);
  typing = target;
  setTimeout(() => { typing = null; });
}

/** The form a person is typing in, for one that says itself when it is saved. */
export const formBeingTyped = (): Element | null => typing?.form ?? typing?.closest("fieldset") ?? null;

/** A saved form can stay open. What its fields hold now is what they start from. */
export function countAsSaved(form: Element): void {
  for (const field of fields.keys()) if (form.contains(field)) fields.set(field, contents(field));
}

export function watchForUnsavedWork(): () => void {
  document.addEventListener("focusin", noteStart, true);
  document.addEventListener("input", noteChange, true);
  document.addEventListener("change", noteChange, true);
  return () => {
    document.removeEventListener("focusin", noteStart, true);
    document.removeEventListener("input", noteChange, true);
    document.removeEventListener("change", noteChange, true);
    fields.clear();
  };
}

export function mayHaveUnsavedWork(): boolean {
  for (const [field, first] of fields) {
    if (!field.isConnected) fields.delete(field);
    else if (contents(field) !== first) return true;
  }
  // The same question the browser asks before it closes a tab.
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}
