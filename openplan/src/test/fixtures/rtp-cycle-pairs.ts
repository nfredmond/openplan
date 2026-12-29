/** Edits and new plans with only half of a pair, or a range that does not run forward, and what the plan answers. */
const YEARS = "Enter both horizon years, or leave both blank.";
const REVIEW = "Enter when public review opens and when it closes, or leave both blank.";
const PIN = "Enter both a map pin latitude and longitude, or leave both blank.";

export const HALF_PAIRS: Array<[Record<string, unknown>, string]> = [
  [{ horizonStartYear: 2026 }, YEARS],
  [{ horizonEndYear: null }, YEARS],
  [{ horizonStartYear: 2026, horizonEndYear: null }, YEARS],
  [{ horizonStartYear: 2050, horizonEndYear: 2026 }, "The last horizon year cannot come before the first."],
  [{ publicReviewCloseAt: "2027-02-01T08:00:00Z" }, REVIEW],
  [{ publicReviewOpenAt: null, publicReviewCloseAt: "2027-02-01T08:00:00Z" }, REVIEW],
  // The same moment written two ways: a review that closes as it opens.
  [{ publicReviewOpenAt: "2027-02-01T08:00:00Z", publicReviewCloseAt: "2027-02-01T00:00:00-08:00" }, "The review must close after it opens."],
  // The later clock time is the earlier moment.
  [{ publicReviewOpenAt: "2027-02-01T08:00:00Z", publicReviewCloseAt: "2027-02-01T09:00:00+05:00" }, "The review must close after it opens."],
  [{ anchorLatitude: 39.2 }, PIN],
  [{ anchorLatitude: 0, anchorLongitude: null }, PIN],
];

export const WHOLE_PAIRS: Array<[Record<string, unknown>]> = [
  [{ horizonStartYear: 2026, horizonEndYear: 2026 }],
  [{ horizonStartYear: null, horizonEndYear: null }],
  [{ publicReviewOpenAt: "2027-02-01T08:00:00Z", publicReviewCloseAt: "2027-02-01T08:01:00Z" }],
  [{ publicReviewOpenAt: null, publicReviewCloseAt: null }],
  [{ anchorLatitude: 0, anchorLongitude: 0 }],
  [{ anchorLatitude: null, anchorLongitude: null }],
];
