/**
 * Connecticut's census tracts under their old county codes.
 *
 * The ACS files Connecticut's tracts under nine planning regions (09110 to
 * 09190). Files made earlier, such as LODES jobs and CEJST, use the eight old
 * counties (09001 to 09015). The tracts are the same areas with the same
 * six-digit codes (checked against TIGERweb on 2026-12-28).
 *
 * Returns the id `known` uses for a tract. Every other tract comes back
 * unchanged, and so does one whose code `known` holds in two counties, which
 * happens for a few water and special-use tracts: a guess could pick the wrong
 * one.
 */
export function connecticutTractIdsIn(known: Iterable<string>): (geoid: string) => string {
  const byCode = new Map<string, string | null>();
  const direct = new Set<string>();
  for (const id of known) {
    if (!id.startsWith("09")) continue;
    if (direct.has(id)) continue;
    direct.add(id);
    byCode.set(id.slice(5), byCode.has(id.slice(5)) ? null : id);
  }
  return (geoid) => (!geoid.startsWith("09") || direct.has(geoid) ? geoid : byCode.get(geoid.slice(5)) ?? geoid);
}
