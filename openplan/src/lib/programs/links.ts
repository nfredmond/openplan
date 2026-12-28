import { inBatches } from "@/lib/supabase/paged-read";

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
