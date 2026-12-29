const sameValue = (left: unknown, right: unknown) =>
  left === right || JSON.stringify(left) === JSON.stringify(right);

/**
 * What a save sends: only the fields that differ from what the form opened
 * with or last saved. A field left alone is not named, so an older page cannot
 * undo what a colleague saved since.
 */
export function changedFields<T extends Record<string, unknown>>(saved: T, form: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(form).filter(([field, value]) => !sameValue(value, saved[field]))
  ) as Partial<T>;
}
