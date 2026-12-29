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

/** Each field an edit can send: the column that stores it, what a planner calls it and, when it is not text, how it reads. */
export type EditFields = Record<string, { column: string; label: string; kind?: FieldKind }>;

type Stored = Record<string, unknown> & { updated_at?: string | null };

/** The columns an edit sets. A field it did not send stays as stored. */
export function columnUpdates(fields: EditFields, edit: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).flatMap(([field, { column }]) =>
    edit[field] === undefined ? [] : [[column, edit[field]]]));
}

/** A field that already holds what is being saved is not a conflict: it may be this person's own earlier save. */
function changedByAnotherSave(fields: EditFields, edit: Record<string, unknown>, replaces: Record<string, unknown>, stored: Stored) {
  return Object.entries(fields).flatMap(([field, { column, label, kind }]) =>
    edit[field] !== undefined && !sameAnswer(stored[column], replaces[field], kind) && !sameAnswer(stored[column], edit[field], kind)
      ? [label] : []);
}

function refusal(labels: string[]) {
  const named = new Intl.ListFormat("en-US").format(labels);
  return `The ${named} ${labels.length === 1 ? "was" : "were"} changed after you opened this form. Nothing was saved, and what you typed is still here. Copy what you need, then reload the page.`;
}

/**
 * `write` saves only while the row still has the given `updated_at`, or in any
 * case when it is given none. A row saved by someone else between the check and
 * the write is read and checked again.
 */
export async function saveOverSeenValues<Result extends WriteResultLike<unknown>>(input: {
  fields: EditFields;
  edit: Record<string, unknown>;
  replaces: Record<string, unknown> | undefined;
  stored: Stored;
  write: (onlyAt?: string) => PromiseLike<Result>;
  reread: () => PromiseLike<{ data: unknown }>;
}): Promise<{ refused: string } | { refused: null; result: Result }> {
  const { fields, edit, replaces, write } = input;
  if (!replaces) return { refused: null, result: await write() };

  // A field the save does not say it replaces cannot be checked, so none of it is saved.
  if (Object.keys(fields).some((field) => edit[field] !== undefined && !Object.hasOwn(replaces, field))) {
    return { refused: "This form is out of date, so nothing was saved. Copy what you need, then reload the page." };
  }

  let { stored } = input;
  for (let attempt = 1; ; attempt += 1) {
    const labels = changedByAnotherSave(fields, edit, replaces, stored);
    if (labels.length) return { refused: refusal(labels) };
    const result = await write(stored.updated_at ?? undefined);
    if (isWriteFailure(result.error) || !writeMatchedNoRows(result) || attempt === 3) return { refused: null, result };
    const now = (await input.reread()).data as Stored | null;
    // The row did not move, so the database refused the write itself.
    if (!now || now.updated_at === stored.updated_at) return { refused: null, result };
    stored = now;
  }
}
