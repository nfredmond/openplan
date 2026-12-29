/**
 * Whether the page may hold work a person has not saved. It covers every form
 * without each one having to say so: typed fields are watched as they change,
 * and a form that guards its own close (`useLeaveWarning`) is asked.
 */

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Each field the person has been in, with what it held first. Null when that was not seen. */
const fields = new Map<Field, string | null>();

const isTick = (field: Field) => field instanceof HTMLInputElement && ["checkbox", "radio"].includes(field.type);
const contents = (field: Field) => (isTick(field) ? String((field as HTMLInputElement).checked) : field.value);

/** A search box, and a filter or map layer switch outside a form, hold nothing to save. */
function isField(target: EventTarget | null): target is Field {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLSelectElement) return target.form !== null;
  return target instanceof HTMLInputElement && target.type !== "search" && (target.form !== null || !isTick(target));
}

function noteStart({ target }: Event) {
  if (isField(target) && !fields.has(target)) fields.set(target, contents(target));
}

function noteChange({ target }: Event) {
  if (isField(target) && !fields.has(target)) fields.set(target, null);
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
