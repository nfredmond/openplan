/**
 * What a Data hub record's typed fields must look like.
 *
 * The form and the routes both ask here, so a value the form lets through is
 * one the route accepts, and the sentence a planner reads is the same either
 * way. Nothing in this file touches the server or the browser.
 */

/** Addresses a source record may cite. A feed OpenPlan downloads is narrower: see `isHttpAddress`. */
const SOURCE_ADDRESS_SCHEMES = new Set(["http:", "https:", "ftp:", "sftp:"]);
const DOWNLOAD_ADDRESS_SCHEMES = new Set(["http:", "https:"]);

function hasScheme(value: string, schemes: ReadonlySet<string>): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return false;
  }
  return schemes.has(parsed.protocol) && parsed.hostname.length > 0;
}

/** A full address with a host: `https://example.org/data`, not `example.org` or free text. */
export function isWebAddress(value: string): boolean {
  return hasScheme(value, SOURCE_ADDRESS_SCHEMES);
}

/** An address OpenPlan can download from: http or https only. */
export function isHttpAddress(value: string): boolean {
  return hasScheme(value, DOWNLOAD_ADDRESS_SCHEMES);
}

export const WEB_ADDRESS_PROBLEM = "Enter a full web address, such as https://example.org/data.";
export const FEED_ADDRESS_PROBLEM = "Enter a full web address, such as https://example.org/gtfs.zip.";
export const RUN_ORDER_PROBLEM = "Finish time must be the same as or after the start time.";
export const RUN_TARGET_PROBLEM = "Choose a connector or a dataset for this run.";

/** Null when the field is blank or holds a web address. */
export function webAddressProblem(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text || isWebAddress(text)) return null;
  return WEB_ADDRESS_PROBLEM;
}

/** The sentence for a count that is not a whole number of zero or more. */
export function wholeCountSentence(label: string): string {
  return `${label} must be a whole number, zero or more.`;
}

/** The largest count a record holds: its database columns are 32-bit integers. */
export const MAX_RECORDED_COUNT = 2_147_483_647;

/** The sentence for a count larger than a record can hold. */
export function countTooLargeSentence(label: string): string {
  return `${label} is too large. Use ${MAX_RECORDED_COUNT.toLocaleString("en-US")} or less.`;
}

/** Null when a typed count is blank or a whole number from zero to the largest a record holds. */
export function wholeCountProblem(value: string | null | undefined, label: string): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  if (!/^\d+$/.test(text)) return wholeCountSentence(label);
  return Number(text) > MAX_RECORDED_COUNT ? countTooLargeSentence(label) : null;
}

/** The longest name a transit feed may be given until it names itself. */
export const FEED_NAME_MAX_LENGTH = 120;
export const FEED_NAME_PROBLEM = `The name is too long. Use ${FEED_NAME_MAX_LENGTH} characters or fewer.`;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const EXPLICIT_OFFSET = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * Whether stored text names one moment: a calendar day, or a date and time
 * with its offset. A time with no offset is refused because the server would
 * read it on its own clock.
 */
export function isRecordedMoment(value: string): boolean {
  const text = value.trim();
  if (DATE_ONLY.test(text)) return !Number.isNaN(Date.parse(`${text}T00:00:00Z`));
  return EXPLICIT_OFFSET.test(text) && !Number.isNaN(Date.parse(text));
}

/** Null unless both moments are readable and the run finished before it started. */
export function runOrderProblem(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined
): string | null {
  const started = Date.parse((startedAt ?? "").trim());
  const completed = Date.parse((completedAt ?? "").trim());
  if (Number.isNaN(started) || Number.isNaN(completed)) return null;
  return completed < started ? RUN_ORDER_PROBLEM : null;
}

const MAP_LAYER_LEVELS: Record<string, { levels: readonly string[]; message: string }> = {
  analysis_tracts: { levels: ["tract"], message: "Census tracts need the geographic level Tract." },
  analysis_corridor: {
    levels: ["corridor", "route"],
    message: "The analysis corridor needs the geographic level Corridor or Route.",
  },
  analysis_crash_points: { levels: ["point"], message: "Crash points need the geographic level Point." },
};

/**
 * Whether a dataset's map layer fits its geographic level and has a color
 * variable. `field` is the API field the sentence is about. Null when the
 * dataset draws on nothing, or everything fits.
 */
export function mapLayerProblem(input: {
  geometryAttachment?: string | null;
  geographyScope?: string | null;
  thematicMetricKey?: string | null;
}): { field: "geometryAttachment" | "thematicMetricKey"; message: string } | null {
  const rule = MAP_LAYER_LEVELS[input.geometryAttachment ?? ""];
  if (!rule) return null;
  if (!rule.levels.includes(input.geographyScope ?? "")) {
    return { field: "geometryAttachment", message: rule.message };
  }
  if (!input.thematicMetricKey) {
    return { field: "thematicMetricKey", message: "Choose a map color variable for this map layer." };
  }
  return null;
}

/** Whether a map layer is chosen, fits the geographic level and has a color variable. */
export function hasFittingMapLayer(input: Parameters<typeof mapLayerProblem>[0]): boolean {
  return Boolean(MAP_LAYER_LEVELS[input.geometryAttachment ?? ""]) && mapLayerProblem(input) === null;
}
