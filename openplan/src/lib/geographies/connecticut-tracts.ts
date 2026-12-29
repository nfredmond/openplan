import crosswalk from "./connecticut-tract-crosswalk.json";

/**
 * Connecticut's census tracts under both of their county codes.
 *
 * Since the 2022 ACS the Census files Connecticut's tracts under nine planning
 * regions (09110 to 09190). Files built on 2020 census geography, such as LODES
 * jobs, CEJST and the travel model's zones, use the eight old counties (09001
 * to 09015). The tracts are the same areas with the same six-digit codes; only
 * the county part of the id differs.
 *
 * The pairs come from the Census Bureau's own 2022 relationship files, named in
 * the JSON beside this file. All 881 land tracts pair one to one. The two
 * offshore water codes (990000 and 990100) were redrawn, hold no people or
 * jobs, and are left out, so their ids come back unchanged.
 *
 * Both functions take a tract id or a longer id that starts with one (a block
 * group or block), and return every id outside the table unchanged.
 */
const to2020 = new Map<string, string>();
const toAcs = new Map<string, string>();
for (const [region, tracts] of Object.entries(crosswalk.tracts2020ByRegion)) {
  for (const countyAndTract of tracts) {
    const id2020 = `09${countyAndTract}`;
    const idAcs = `09${region}${countyAndTract.slice(3)}`;
    to2020.set(idAcs, id2020);
    toAcs.set(id2020, idAcs);
  }
}

const swap = (ids: Map<string, string>, geoid: string) => {
  const tract = ids.get(geoid.slice(0, 11));
  return tract ? tract + geoid.slice(11) : geoid;
};

/** The id 2020 census geography uses for a tract the ACS lists under a planning region. */
export const tractIdIn2020 = (geoid: string) => swap(to2020, geoid);

/** The id the ACS (2022 and later) uses for a 2020 census tract. */
export const tractIdInAcs = (geoid: string) => swap(toAcs, geoid);
