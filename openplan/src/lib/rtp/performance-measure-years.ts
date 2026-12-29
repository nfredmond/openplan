export const TARGET_BEFORE_BASELINE_MESSAGE = "The target year cannot come before the baseline year.";

/** Both years are optional, and the same year is allowed. */
export function targetBeforeBaseline(measure: { baselineYear?: unknown; targetYear?: unknown }): boolean {
  const { baselineYear, targetYear } = measure;
  return typeof baselineYear === "number" && typeof targetYear === "number" && targetYear < baselineYear;
}
