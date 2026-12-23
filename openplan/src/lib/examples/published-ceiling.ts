import {
  NEVADA_COUNTY_MAX_APE_PERCENT,
  NEVADA_COUNTY_RUN_CONTEXT,
  NEVADA_COUNTY_SCREENING_GATE,
} from "./nevada-county-2026-03-24";

// The public example uses the same observations as the published comparison.
export { NEVADA_COUNTY_COUNT_MAP as PUBLISHED_COUNT_MAP } from "./nevada-county-2026-03-24";

/**
 * The largest observed error comes only from published examples. Keep
 * private workspace observations off public pages. Adding an example
 * updates both Legal and Help, with the limits of the selected record.
 * The sample maximum cannot bound a different study's error.
 */

export type PublishedValidationRecord = {
  label: string;
  runDate: string;
  maxApePercent: number;
};

type PublishedExample = PublishedValidationRecord & {
  engine: string;
  countsSource: string;
  status: string;
};

export const PUBLISHED_VALIDATION_RECORDS: readonly PublishedExample[] = [
  {
    label: "Nevada County screening run",
    runDate: NEVADA_COUNTY_RUN_CONTEXT.createdAt.slice(0, 10),
    maxApePercent: NEVADA_COUNTY_MAX_APE_PERCENT,
    engine: NEVADA_COUNTY_RUN_CONTEXT.engine,
    countsSource: NEVADA_COUNTY_RUN_CONTEXT.countsSource,
    status: NEVADA_COUNTY_SCREENING_GATE.statusLabel,
  },
];

/** Select the entire record so the source stays with its observed maximum. */
export function worstPublishedRecord<T extends PublishedValidationRecord>(records: readonly T[]): T {
  if (records.length === 0) {
    throw new Error("No published validation records exist: /legal cannot state a ceiling.");
  }
  return records.reduce((worst, record) =>
    record.maxApePercent > worst.maxApePercent ? record : worst
  );
}

export function publishedValidationCeiling(): PublishedExample {
  return worstPublishedRecord(PUBLISHED_VALIDATION_RECORDS);
}

/** Keep the sample, its observed comparison and its permitted use together on public and workspace pages. */
export function describePublishedComparison(): string {
  const example = publishedValidationCeiling();
  return (
    `The ${example.label} on ${example.runDate} had a maximum absolute percent error of ${example.maxApePercent}%, ` +
    `the largest in the published examples. The comparison used modeled traffic volumes from the ${example.engine} ` +
    `and ${example.countsSource}. The run remains “${example.status}”. ` +
    "This sample sets no error bound for another run. Check the evidence for your own study."
  );
}
