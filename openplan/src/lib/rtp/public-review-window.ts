/**
 * Whether a plan's public review is open right now, decided once for the public
 * plan page and for the staff page that warns about it.
 *
 * The public page tells a resident "Public review is open" and then looks for
 * somewhere to send a comment. The staff page has to know when the public page
 * is saying that with no comment page behind it, so both ask the same question
 * here instead of each working it out.
 */

export type PublicReviewWindowState = "open" | "not_yet_open" | "closed" | "not_scheduled";

/** Adopted or archived: the comment period is over and the text is not a draft. */
export function isSettledPlanStatus(status: string | null | undefined): boolean {
  return status === "adopted" || status === "archived";
}

/**
 * Where "now" falls against the recorded review dates. A date that cannot be
 * read counts as not recorded. No dates at all is "not_scheduled", never
 * "closed": the agency has said nothing about a deadline.
 */
export function publicReviewWindowState({
  openAt,
  closeAt,
  now,
}: {
  openAt: string | null | undefined;
  closeAt: string | null | undefined;
  now: Date;
}): PublicReviewWindowState {
  const opensAt = openAt ? new Date(openAt) : null;
  const closesAt = closeAt ? new Date(closeAt) : null;
  const opens = opensAt && !Number.isNaN(opensAt.getTime()) ? opensAt : null;
  const closes = closesAt && !Number.isNaN(closesAt.getTime()) ? closesAt : null;

  return !opens && !closes
    ? "not_scheduled"
    : opens && now < opens
      ? "not_yet_open"
      : closes && now > closes
        ? "closed"
        : "open";
}

/**
 * True when the public plan page says review is open and offers a place to
 * comment: a plan that is not adopted or archived, inside its review dates.
 */
export function publicPlanInvitesComments(input: {
  status: string | null | undefined;
  openAt: string | null | undefined;
  closeAt: string | null | undefined;
  now: Date;
}): boolean {
  return !isSettledPlanStatus(input.status) && publicReviewWindowState(input) === "open";
}
