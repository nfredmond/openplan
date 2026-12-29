/**
 * Save an edit only over the values the person was looking at.
 *
 * A form sends the fields it changed and, under `replaces`, what each of them
 * showed before. A field that holds something else by now was changed by
 * another save, so the whole edit is refused and the field is named. Fields
 * the form did not change are never sent, so another person's save stays.
 */
import { z } from "zod";
import { sameAnswer, type FieldKind } from "@/lib/api/changed-fields";
import { isWriteFailure, writeMatchedNoRows, type WriteResultLike } from "@/lib/http/write-outcome";

/** Keyed by the same field names as the edit itself. */
export const replacesSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional();

/**
 * Each field an edit can send: the column that stores it, what a planner calls
 * it and, when it is not text, how it reads. `show` prints the saved value in a
 * refusal, with the stored row for what it needs beside it, such as a currency.
 * Changing one field of a `group` needs every field of it unchanged.
 */
export type EditFields = Record<
  string,
  { column: string; label: string; kind?: FieldKind; group?: string; show?: (saved: unknown, stored: Stored) => string }
>;

type Stored = Record<string, unknown> & { updated_at?: string | null };

/** The columns an edit sets. A field it did not send stays as stored. */
export function columnUpdates(fields: EditFields, edit: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).flatMap(([field, { column }]) =>
    edit[field] === undefined ? [] : [[column, edit[field]]]));
}

type SeenEdit = { fields: EditFields; edit: Record<string, unknown>; replaces: Record<string, unknown> | undefined; stored: Stored };

/**
 * Why an edit cannot be saved over the stored row, or null when it can.
 * A field that already holds what is being saved is not a conflict: it may be
 * this person's own earlier save.
 */
export function editRefusal({ fields, edit, replaces, stored }: SeenEdit): string | null {
  const groups = new Set(Object.entries(fields).flatMap(([field, { group }]) => (group && edit[field] !== undefined ? [group] : [])));
  const checked = Object.entries(fields).filter(([field, { group }]) => edit[field] !== undefined || (group && groups.has(group)));
  // A field the save does not say it replaces cannot be checked, so none of it is saved.
  if (!replaces || checked.some(([field]) => !Object.hasOwn(replaces, field))) {
    return "This form is out of date, so nothing was saved. Copy what you need, then reload the page.";
  }
  const changed = checked.filter(([field, { column, kind }]) =>
    !sameAnswer(stored[column], replaces[field], kind) &&
    (edit[field] === undefined || !sameAnswer(stored[column], edit[field], kind)));
  if (changed.length === 0) return null;
  const named = new Intl.ListFormat("en-US").format(changed.map(([, { label }]) => label));
  const saved = changed.flatMap(([, { label, column, show }]) => (show ? [` Saved ${label}: ${show(stored[column], stored)}.`] : [])).join("");
  return `The ${named} ${changed.length === 1 ? "was" : "were"} changed after you opened this form.${saved} Nothing was saved, and what you typed is still here. Copy what you need, then reload the page.`;
}

/**
 * `write` saves only while the row still has the given `updated_at`, or in any
 * case when it is given none. A row saved by someone else between the check and
 * the write is read and checked again.
 */
export async function saveOverSeenValues<Result extends WriteResultLike<unknown>>(input: SeenEdit & {
  write: (onlyAt?: string) => PromiseLike<Result>;
  reread: () => PromiseLike<{ data: unknown }>;
}): Promise<{ refused: string } | { refused: null; result: Result }> {
  const { write } = input;
  if (!input.replaces) return { refused: null, result: await write() };

  let { stored } = input;
  for (let attempt = 1; ; attempt += 1) {
    const refused = editRefusal({ ...input, stored });
    if (refused) return { refused };
    const result = await write(stored.updated_at ?? undefined);
    if (isWriteFailure(result.error) || !writeMatchedNoRows(result) || attempt === 3) return { refused: null, result };
    const now = (await input.reread()).data as Stored | null;
    // The row did not move, so the database refused the write itself.
    if (!now || now.updated_at === stored.updated_at) return { refused: null, result };
    stored = now;
  }
}
