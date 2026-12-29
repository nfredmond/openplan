/**
 * How a field's value reads. Anything not said to be another kind is text. A
 * minute is an instant whose form shows no seconds, so the two that differ only
 * in seconds looked the same to the person.
 */
export type FieldKind = "text" | "number" | "instant" | "minute";

/**
 * Whether two values of one field are the same answer. An empty text and a
 * missing one are, and spaces at the ends are not a change. "38" and "38.0"
 * are one number but two texts, and only an instant is read as a time.
 */
export function sameAnswer(left: unknown, right: unknown, kind: FieldKind = "text"): boolean {
  const [a, b] = [left, right].map((value) => (typeof value === "string" ? value.trim() || null : value ?? null));
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (kind === "number") return Number(a) === Number(b);
  if (kind === "instant") return Date.parse(String(a)) === Date.parse(String(b));
  if (kind === "minute") {
    const [first, second] = [a, b].map((value) => Math.floor(Date.parse(String(value)) / 60_000));
    return first === second;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * What a save sends: only the fields that differ from what the form opened
 * with or last saved. A field left alone is not named, so an older page cannot
 * undo what a colleague saved since.
 */
export function changedFields<T extends Record<string, unknown>>(
  saved: T,
  form: T,
  kinds: Partial<Record<keyof T, FieldKind>> = {}
): Partial<T> {
  return Object.fromEntries(
    Object.entries(form).filter(([field, value]) => !sameAnswer(value, saved[field], kinds[field]))
  ) as Partial<T>;
}
