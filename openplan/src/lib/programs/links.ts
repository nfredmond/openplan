import { inBatches } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";

type ProgramSupabase = Awaited<ReturnType<typeof createClient>>;
type QueryError = { message: string; code?: string | null };

export type ProgramLinkKey = { link_type: string; linked_id: string };
export type ProgramLinkWriteFailure = { status: 409 | 500; message: string; cause: QueryError | null };

/** The most linked records, of every kind together, one program can hold. */
export const PROGRAM_LINKS_MAX = 500;

/** The most projects one request can add to a program or remove from it. */
export const PROGRAM_PROJECTS_PER_REQUEST = 200;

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

const linkKey = (link: ProgramLinkKey) => `${link.link_type}:${link.linked_id}`;

/**
 * Add links to a program and leave every other link as stored. `removing` names
 * the links the same save takes out next, so a swap in a full program fits.
 *
 * The limit is checked again after the write, because someone else may have
 * added links in between. A write that went past it is taken back out, so two
 * people adding at once can both be refused but never both exceed the limit.
 */
export async function addProgramLinks(
  supabase: ProgramSupabase,
  options: {
    programId: string;
    userId: string;
    links: ReadonlyArray<ProgramLinkKey & { label: string | null }>;
    removing?: ReadonlyArray<ProgramLinkKey>;
  }
): Promise<{ added: number; failure: null } | { added: 0; failure: ProgramLinkWriteFailure }> {
  const { programId, userId, links, removing = [] } = options;
  const refuse = (status: 409 | 500, message: string, cause: QueryError | null = null) => ({
    added: 0 as const,
    failure: { status, message, cause },
  });
  const leaving = new Set(removing.map(linkKey));
  const staying = (rows: ProgramLinkKey[]) => rows.filter((row) => !leaving.has(linkKey(row))).length;
  const readStored = () => supabase.from("program_links").select("link_type, linked_id").eq("program_id", programId);

  const stored = await readStored();
  if (stored.error || !stored.data) {
    return refuse(500, "Failed to read this program's links. Nothing was added.", stored.error);
  }
  const storedKeys = new Set(stored.data.map(linkKey));
  const fresh = links.filter((link) => !storedKeys.has(linkKey(link)));
  if (fresh.length === 0) return { added: 0, failure: null };

  const grows = fresh.length > stored.data.length - staying(stored.data);
  if (grows && staying(stored.data) + fresh.length > PROGRAM_LINKS_MAX) {
    return refuse(
      409,
      `A program can hold ${PROGRAM_LINKS_MAX} linked records. This one has ${stored.data.length}. Nothing was added.`
    );
  }

  // A row someone else added since the read above is skipped, not an error.
  const inserted = await supabase
    .from("program_links")
    .upsert(
      fresh.map((link) => ({
        program_id: programId,
        link_type: link.link_type,
        linked_id: link.linked_id,
        label: link.label,
        created_by: userId,
      })),
      { onConflict: "program_id,link_type,linked_id", ignoreDuplicates: true }
    )
    .select("id");
  if (inserted.error || !inserted.data) {
    return refuse(500, "Failed to save the links. Nothing was added.", inserted.error);
  }

  if (grows && inserted.data.length > 0) {
    const after = await readStored();
    if (after.error || !after.data || staying(after.data) > PROGRAM_LINKS_MAX) {
      for (const ids of inBatches(inserted.data.map((row) => row.id))) {
        const undone = await supabase.from("program_links").delete().eq("program_id", programId).in("id", ids).select("id");
        if (undone.error) {
          return refuse(500, "The links could not be checked. Reload the page to see which were added.", undone.error);
        }
      }
      return after.error || !after.data
        ? refuse(500, "Failed to read this program's links. Nothing was added.", after.error)
        : refuse(
            409,
            `A program can hold ${PROGRAM_LINKS_MAX} linked records, and someone else was adding some. Nothing was added. Try again.`
          );
    }
  }

  return { added: inserted.data.length, failure: null };
}

/** Take the named links out of a program. `removed` counts what went, also when a later request fails. */
export async function removeProgramLinks(
  supabase: ProgramSupabase,
  options: { programId: string; links: ReadonlyArray<ProgramLinkKey> }
): Promise<{ removed: number; error: QueryError | null }> {
  let removed = 0;
  for (const linkType of new Set(options.links.map((link) => link.link_type))) {
    const ids = options.links.filter((link) => link.link_type === linkType).map((link) => link.linked_id);
    for (const batch of inBatches(ids)) {
      const result = await supabase
        .from("program_links")
        .delete()
        .eq("program_id", options.programId)
        .eq("link_type", linkType)
        .in("linked_id", batch)
        .select("linked_id");
      if (result.error || !result.data) return { removed, error: result.error ?? { message: "no rows returned" } };
      removed += result.data.length;
    }
  }
  return { removed, error: null };
}
