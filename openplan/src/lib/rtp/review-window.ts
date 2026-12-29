/** What is wrong with a plan's public review dates as typed, and which input to correct. Both are on one clock. */
export function reviewWindowProblem(opens: string, closes: string) {
  if (Boolean(opens) !== Boolean(closes)) {
    return {
      field: opens ? "publicReviewCloseAt" as const : "publicReviewOpenAt" as const,
      message: "Enter when public review opens and when it closes, or leave both blank.",
    };
  }
  return opens && closes <= opens
    ? { field: "publicReviewCloseAt" as const, message: "The review must close after it opens." }
    : null;
}
