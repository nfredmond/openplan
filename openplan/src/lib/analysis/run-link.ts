/** The result card's id on Corridor analysis. */
export const ANALYSIS_RUN_RESULT_ANCHOR = "analysis-run-result";

/** Opens a saved run in Corridor analysis, at its result. */
export function analysisRunHref(runId: string): string {
  return `/explore?runId=${runId}#${ANALYSIS_RUN_RESULT_ANCHOR}`;
}
