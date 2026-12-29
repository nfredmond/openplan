/**
 * How a stored value such as `comment_collection` reads on a screen:
 * "Comment Collection". Prefer an option list's own label where one exists.
 *
 * `lib/rtp/catalog.ts`, `lib/reports/catalog.ts` and `api/report/route.ts` keep
 * their own copy on purpose: accepted drafts are hashed over that text, so a new
 * acronym here must not reach it.
 */
const ACRONYMS: Readonly<Record<string, string>> = {
  api: "API",
  atp: "ATP",
  ceqa: "CEQA",
  gis: "GIS",
  gtfs: "GTFS",
  lodes: "LODES",
  nepa: "NEPA",
  oauth: "OAuth",
  rtp: "RTP",
  vmt: "VMT",
};

export function titleize(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return value
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => (Object.hasOwn(ACRONYMS, word) ? ACRONYMS[word] : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}
