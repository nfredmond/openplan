import { useState } from "react";
import { sameAnswer, type FieldKind } from "@/lib/api/changed-fields";

/**
 * Keeps an open form level with its record when the page reads the record
 * again. A field nobody typed in takes the value now saved. A field with typed
 * words keeps them, and keeps the value it opened with, so a save over a
 * colleague's change can still be refused.
 *
 * `opened` is what the form opened with or last saved. `apply` sets both.
 */
export function useRefreshedForm<T extends Record<string, unknown>>({
  stored,
  form,
  opened,
  apply,
  kinds = {},
}: {
  stored: T;
  form: T;
  opened: T;
  apply: (form: T, opened: T) => void;
  kinds?: Partial<Record<keyof T, FieldKind>>;
}) {
  const storedKey = JSON.stringify(stored);
  const [seenKey, setSeenKey] = useState(storedKey);
  if (seenKey === storedKey) return;

  setSeenKey(storedKey);
  const level = (Object.keys(stored) as Array<keyof T>).filter((field) =>
    sameAnswer(form[field], opened[field], kinds[field]) || sameAnswer(form[field], stored[field], kinds[field]));
  const now = Object.fromEntries(level.map((field) => [field, stored[field]])) as Partial<T>;
  apply({ ...form, ...now }, { ...opened, ...now });
}
