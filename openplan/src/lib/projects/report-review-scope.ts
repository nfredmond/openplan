/** Labels the recent report sample without extending findings to all linked reports. */
export function reportReviewScope(reviewedCount: number | undefined): string {
  if (reviewedCount === undefined) return "";
  if (reviewedCount === 0) return "No recent reports were reviewed. ";
  if (reviewedCount === 1) return "In the most recent report, ";
  return `Among the ${reviewedCount} most recent reports, `;
}

export function reportReviewCountLabel(reviewedCount: number): string {
  if (reviewedCount === 0) return "no recent reports reviewed";
  if (reviewedCount === 1) return "most recent report reviewed";
  return `${reviewedCount} most recent reviewed`;
}

export function reportReviewSuffix(reviewedCount: number | undefined): string {
  if (reviewedCount === undefined || reviewedCount === 0) return "";
  if (reviewedCount === 1) return " in the most recent report";
  return ` among the ${reviewedCount} most recent reports`;
}
