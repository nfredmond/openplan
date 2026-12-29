import { ReadFailureLog } from "@/lib/ui/read-failures";

/**
 * Starts every named read at the same moment and hands each raw result back
 * under its own name.
 *
 * The project page used to wait for one read before starting the next, about
 * forty-five database trips end to end. Reads that need nothing but the project
 * row have no reason to queue. Results come back unclassified on purpose: the
 * page still checks them one by one in its written order, so the "could not be
 * read" sentence lists failures in the same order as before.
 *
 * Each read is called inside its own async function, so one that throws while
 * being built rejects the whole group instead of leaving the others unhandled.
 */
export async function readTogether<Reads extends Record<string, () => unknown>>(
  reads: Reads
): Promise<{ [Name in keyof Reads]: Awaited<ReturnType<Reads[Name]>> }> {
  const names = Object.keys(reads) as Array<keyof Reads>;
  const results = await Promise.all(names.map(async (name) => reads[name]()));
  return Object.fromEntries(names.map((name, index) => [name, results[index]])) as {
    [Name in keyof Reads]: Awaited<ReturnType<Reads[Name]>>;
  };
}

/**
 * Runs a loader that reports its own failed reads, with a log of its own.
 *
 * Loaders running together would otherwise write to the page's log in whatever
 * order the database answered. The page replays each loader's failures at the
 * place the loader used to be awaited, which keeps the sentence in order.
 */
export async function withOwnReadLog<Result>(
  load: (reads: ReadFailureLog) => Promise<Result>
): Promise<{ result: Result; failures: ReadFailureLog }> {
  const failures = new ReadFailureLog();
  return { result: await load(failures), failures };
}

/** Copies a loader's failures into the page's log, in the loader's own order. */
export function replayReadFailures(into: ReadFailureLog, from: ReadFailureLog): void {
  for (const failure of from.all) into.check(failure.label, { error: { message: failure.message } });
}
