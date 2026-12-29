import type { z } from "zod";

/** Details a plan holds in pairs, and what to say when a save has only half of one. */
const PAIRS = [
  ["horizonStartYear", "horizonEndYear", "Enter both horizon years, or leave both blank."],
  ["publicReviewOpenAt", "publicReviewCloseAt", "Enter when public review opens and when it closes, or leave both blank."],
  ["anchorLatitude", "anchorLongitude", "Enter both a map pin latitude and longitude, or leave both blank."],
] as const;

type PairedDetails = Partial<
  Record<"horizonStartYear" | "horizonEndYear" | "anchorLatitude" | "anchorLongitude", number | null> &
    Record<"publicReviewOpenAt" | "publicReviewCloseAt", string | null>
>;

/** Both halves are sent or neither is, both hold a value or both are cleared, and each range runs forward. */
export function checkCyclePairs(value: PairedDetails, context: z.RefinementCtx) {
  const refuse = (path: keyof PairedDetails, message: string) => context.addIssue({ code: "custom", path: [path], message });

  for (const [first, second, message] of PAIRS) {
    const [a, b] = [value[first], value[second]];
    if ((a === undefined) !== (b === undefined) || (a === null) !== (b === null)) refuse(a == null ? first : second, message);
  }
  if (value.horizonStartYear && value.horizonEndYear && value.horizonEndYear < value.horizonStartYear) {
    refuse("horizonEndYear", "The last horizon year cannot come before the first.");
  }
  if (
    value.publicReviewOpenAt && value.publicReviewCloseAt &&
    Date.parse(value.publicReviewCloseAt) <= Date.parse(value.publicReviewOpenAt)
  ) {
    refuse("publicReviewCloseAt", "The review must close after it opens.");
  }
}
