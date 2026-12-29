import { LINKED_RECORD_NOT_FOUND } from "@/lib/http/write-outcome";
import { missingWriteRpc } from "@/lib/supabase/pending-schema";
import { inBatches, readEveryPage } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";

type LinkSupabase = Awaited<ReturnType<typeof createClient>>;
type QueryError = { message: string; code?: string | null };

type LinkKey = { link_type: string; linked_id: string };
type LinkWriteFailure = { status: 403 | 404 | 409 | 500; message: string; cause: QueryError | null; removalFailed?: boolean };

/**
 * The records that hold links, where each keeps them, and the most linked
 * records, of every kind together, one can hold.
 */
export const LINK_OWNERS = {
  plan: { table: "plan_links", column: "plan_id", max: 40 },
  model: { table: "model_links", column: "model_id", max: 60 },
  program: { table: "program_links", column: "program_id", max: 500 },
} as const;

export type LinkOwner = { kind: keyof typeof LINK_OWNERS; id: string };

export function dedupeLinks<T extends { linkType: string; linkedId: string }>(links: T[]): T[] {
  const seen = new Set<string>();
  const deduped: T[] = [];

  for (const link of links) {
    const key = `${link.linkType}:${link.linkedId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(link);
  }

  return deduped;
}

type LinksByType = Record<string, readonly string[]>;

const linksOnlyIn = (left: LinksByType, right: LinksByType) =>
  Object.entries(left).flatMap(([linkType, ids]) =>
    ids.filter((id) => !(right[linkType] ?? []).includes(id)).map((linkedId) => ({ linkType, linkedId }))
  );

/**
 * What a save sends for the links a form changed. A link the planner left alone
 * is not named, so one a colleague added or removed since the page loaded stays
 * as stored.
 */
export function changedLinks(saved: LinksByType, chosen: LinksByType) {
  const addLinks = linksOnlyIn(chosen, saved);
  const removeLinks = linksOnlyIn(saved, chosen);
  return { ...(addLinks.length > 0 ? { addLinks } : {}), ...(removeLinks.length > 0 ? { removeLinks } : {}) };
}

/**
 * Read linked records by id in requests short enough for a gateway to accept.
 * One failed request fails the whole read, so a caller never gets part of it.
 */
export async function readLinkedRecords<Row, Err>(
  ids: readonly string[],
  read: (batch: string[]) => PromiseLike<{ data: Row[] | null; error: Err | null }>
): Promise<{ data: Row[] | null; error: Err | null }> {
  const results = await Promise.all(inBatches([...new Set(ids)]).map(read));
  const failed = results.find((result) => result.error);
  if (failed) return { data: null, error: failed.error };
  return { data: results.flatMap((result) => result.data ?? []), error: null };
}

const linkKey = (link: LinkKey) => `${link.link_type}:${link.linked_id}`;

/**
 * Add links to a record and leave every other link as stored. `removing` names
 * the links the same save takes out next, so a swap in a full record fits.
 *
 * The limit is checked again after the write, because someone else may have
 * added links in between. A write that went past it is taken back out, so two
 * people adding at once can both be refused but never both exceed the limit.
 */
export async function addLinks(
  supabase: LinkSupabase,
  options: {
    owner: LinkOwner;
    userId: string;
    links: ReadonlyArray<LinkKey & { label: string | null }>;
    removing?: ReadonlyArray<LinkKey>;
  }
): Promise<{ added: number; failure: null } | { added: 0; failure: LinkWriteFailure }> {
  const { owner, userId, links, removing = [] } = options;
  const { table, column, max } = LINK_OWNERS[owner.kind];
  const refuse = (status: 404 | 409 | 500, message: string, cause: QueryError | null = null) => ({
    added: 0 as const,
    failure: { status, message, cause },
  });
  const unread = (cause: QueryError | null) =>
    refuse(500, `Failed to read this ${owner.kind}'s links. Nothing was added.`, cause);
  const leaving = new Set(removing.map(linkKey));
  const staying = (rows: LinkKey[]) => rows.filter((row) => !leaving.has(linkKey(row))).length;
  // Every page, so a link past the first 1,000 rows still counts as stored.
  const readStored = () =>
    readEveryPage<LinkKey, QueryError>((from, to) =>
      supabase.from(table).select("link_type, linked_id").eq(column, owner.id).order("id").range(from, to)
    );

  const stored = await readStored();
  if (!stored.complete) return unread(stored.error);
  const storedKeys = new Set(stored.rows.map(linkKey));
  const fresh = links.filter((link) => !storedKeys.has(linkKey(link)));
  if (fresh.length === 0) return { added: 0, failure: null };

  const grows = fresh.length > stored.rows.length - staying(stored.rows);
  if (grows && staying(stored.rows) + fresh.length > max) {
    return refuse(
      409,
      `A ${owner.kind} can hold ${max} linked records. This one has ${stored.rows.length}. Nothing was added.`
    );
  }

  // A row someone else added since the read above is skipped, not an error.
  const inserted = await supabase
    .from(table)
    .upsert(
      fresh.map((link) => ({
        [column]: owner.id,
        link_type: link.link_type,
        linked_id: link.linked_id,
        label: link.label,
        created_by: userId,
      })),
      { onConflict: `${column},link_type,linked_id`, ignoreDuplicates: true }
    )
    .select("id");
  if (inserted.error?.message === LINKED_RECORD_NOT_FOUND) {
    return refuse(404, "A linked record was not found in this workspace. Nothing was added.", inserted.error);
  }
  if (inserted.error || !inserted.data) {
    return refuse(500, "Failed to save the links. Nothing was added.", inserted.error);
  }

  if (grows && inserted.data.length > 0) {
    const after = await readStored();
    if (!after.complete || staying(after.rows) > max) {
      for (const ids of inBatches(inserted.data.map((row) => row.id))) {
        const undone = await supabase.from(table).delete().eq(column, owner.id).in("id", ids).select("id");
        if (undone.error) {
          return refuse(500, "The links could not be checked. Reload the page to see which were added.", undone.error);
        }
      }
      return after.complete
        ? refuse(
            409,
            `A ${owner.kind} can hold ${max} linked records, and someone else was adding some. Nothing was added. Try again.`
          )
        : unread(after.error);
    }
  }

  return { added: inserted.data.length, failure: null };
}

/**
 * Take the named links out of a record. A link that is already gone is not an
 * error. `removed` counts what went, also when a later request fails.
 */
export async function removeLinks(
  supabase: LinkSupabase,
  options: { owner: LinkOwner; links: ReadonlyArray<LinkKey> }
): Promise<{ removed: number; error: QueryError | null }> {
  const { table, column } = LINK_OWNERS[options.owner.kind];
  let removed = 0;
  for (const linkType of new Set(options.links.map((link) => link.link_type))) {
    const ids = options.links.filter((link) => link.link_type === linkType).map((link) => link.linked_id);
    for (const batch of inBatches(ids)) {
      const result = await supabase
        .from(table)
        .delete()
        .eq(column, options.owner.id)
        .eq("link_type", linkType)
        .in("linked_id", batch)
        .select("linked_id");
      if (result.error || !result.data) return { removed, error: result.error ?? { message: "no rows returned" } };
      removed += result.data.length;
    }
  }
  return { removed, error: null };
}

const DEADLOCK = "40P01";

/** One save for the program form and the project picker. Older installations
 * still need the paged read, recount and compensation used by plans and models. */
export async function changeProgramLinks(
  supabase: LinkSupabase,
  { programId, userId, links = [], removing = [] }: {
    programId: string;
    userId: string;
    links?: ReadonlyArray<LinkKey & { label: string | null }>;
    removing?: ReadonlyArray<LinkKey>;
  }
): Promise<{ added: number; removed: number; failure: LinkWriteFailure | null }> {
  if (!links.length && !removing.length) return { added: 0, removed: 0, failure: null };
  const save = () => supabase.rpc("change_program_links", { p_program_id: programId, p_add: links, p_remove: removing });
  let { data, error } = await save();
  // A deadlock rolled the whole save back. It can happen while an older app version writes links directly.
  if (error?.code === DEADLOCK) ({ data, error } = await save());
  if (missingWriteRpc(error, "change_program_links")) {
    const owner: LinkOwner = { kind: "program", id: programId };
    const addition = links.length ? await addLinks(supabase, { owner, userId, links, removing }) : { added: 0, failure: null };
    if (addition.failure) return { ...addition, removed: 0 };
    const removal = await removeLinks(supabase, { owner, links: removing });
    return {
      added: addition.added, removed: removal.removed,
      failure: removal.error && {
        status: 500, removalFailed: true, message: "Some linked records could not be removed. Save again to finish.", cause: removal.error,
      },
    };
  }
  const refuse = (status: LinkWriteFailure["status"], message: string) => ({
    added: 0, removed: 0, failure: { status, message, cause: error },
  });
  if (error?.code === "23514" && error.message === "Program link limit exceeded") {
    return refuse(409, `A program can hold ${LINK_OWNERS.program.max} linked records. Nothing was added.`);
  }
  if (error?.message === LINKED_RECORD_NOT_FOUND) {
    return refuse(404, "A linked record was not found in this workspace. Nothing was added.");
  }
  if (error?.code === "P0002") return refuse(404, "Program not found");
  if (error?.code === "42501") return refuse(403, "Workspace access denied");
  if (error?.code === DEADLOCK) return refuse(409, "Nothing was changed. Save again.");
  if (error || !Number.isSafeInteger(data?.added) || !Number.isSafeInteger(data?.removed)) {
    return refuse(500, "Could not confirm the link changes. Reload the page to check.");
  }
  return { added: data.added, removed: data.removed, failure: null };
}
