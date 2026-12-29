export const REPORT_TITLE_MAX_LENGTH = 160;
export const REPORT_SUMMARY_MAX_LENGTH = 2000;

/**
 * "<name> <what it is>", with a long name shortened so the whole title fits.
 * A planner who left the title blank must not be refused for its length.
 */
export function fitReportTitle(name: string, label: string): string {
  const room = REPORT_TITLE_MAX_LENGTH - label.length - 1;
  const shortName = name.length > room ? `${name.slice(0, room - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : name;
  return `${shortName} ${label}`;
}

/** The refusal for a report request, naming the field when its text is too long. */
export function reportRequestProblem(
  issues: ReadonlyArray<{ code: string; path: ReadonlyArray<PropertyKey> }>,
  otherwise: string
): string {
  const tooLong = (field: string) =>
    issues.some((issue) => issue.code === "too_big" && issue.path.length === 1 && issue.path[0] === field);
  if (tooLong("title")) return `The title is longer than ${REPORT_TITLE_MAX_LENGTH} characters. Shorten it and try again.`;
  if (tooLong("summary")) {
    return `The summary is longer than ${REPORT_SUMMARY_MAX_LENGTH.toLocaleString("en-US")} characters. Shorten it and try again.`;
  }
  return otherwise;
}

/** Match the API's trimmed text limits without truncating a planner's draft. */
export function reportTextErrors(title: string, summary: string) {
  return {
    title: !title.trim()
      ? "Enter a report title."
      : title.trim().length > REPORT_TITLE_MAX_LENGTH
        ? "Title must be 160 characters or fewer. Your draft has not been shortened."
        : null,
    summary: summary.trim().length > REPORT_SUMMARY_MAX_LENGTH
      ? "Summary must be 2,000 characters or fewer. Your draft has not been shortened."
      : null,
  };
}
