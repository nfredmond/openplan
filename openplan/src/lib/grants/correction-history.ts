type Correction = { id: string; corrects: string | null; withdrawn: boolean };

/** A valid history is a set of chains, one per original entry. API ordering
 * cannot establish this, especially when several entries share a timestamp. */
export function replacedEntries<T extends Correction>(rows: readonly T[], validCorrection: (a: T, b: T) => boolean) {
  const entries = new Map(rows.map(row => [row.id, row]));
  if (entries.size !== rows.length) return null;
  const replaced = new Set<string>();
  for (const row of rows) {
    if (row.corrects === null) {
      if (row.withdrawn) return null;
      continue;
    }
    const prior = entries.get(row.corrects);
    if (!prior || prior.withdrawn || !validCorrection(row, prior) || replaced.has(prior.id)) return null;
    replaced.add(prior.id);
  }
  // With no forks, each chain has one end. Cycles have none.
  let visited = 0;
  for (const end of rows) {
    if (replaced.has(end.id)) continue;
    for (let row: T | undefined = end; row; row = row.corrects === null ? undefined : entries.get(row.corrects)) visited++;
  }
  return visited === rows.length ? replaced : null;
}
