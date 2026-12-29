import { formatRecordedMoment, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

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
 * comment: a plan in public review, inside its review dates.
 */
export function publicPlanInvitesComments(input: {
  status: string | null | undefined;
  openAt: string | null | undefined;
  closeAt: string | null | undefined;
  now: Date;
}): boolean {
  return input.status === "public_review" && publicReviewWindowState(input) === "open";
}

export interface PublicReviewWindowDisclosure {
  state: PublicReviewWindowState;
  headline: string;
  detail: string;
  /**
   * Set when the agency's recorded STATUS and its recorded DATES disagree. Not
   * resolved by precedence, on purpose: picking a winner would publish one of
   * two contradictory facts as though it were the truth, and neither is
   * knowable from here.
   */
  conflict: string | null;
}

/**
 * Whether a comment submitted right now would land inside the review period, in
 * the words both public plan pages print. Dates are on the agency's clock and
 * always name the zone.
 *
 * Pure, and takes `now` as an argument, so the awkward cases — the day before
 * it opens, the hour after it closes, a plan adopted while its window still
 * reads open — are exercisable directly rather than by moving a clock.
 *
 * `not_scheduled` is a first-class answer for the same reason `not_determined`
 * is one in the fiscal engine: an agency that has published a draft without
 * recording its window has told the reader nothing about the deadline, and
 * "closed" would be a confident wrong answer to the one question this section
 * exists to settle.
 */
export function describePublicReviewWindow({
  status,
  openAt,
  closeAt,
  now,
  calendar,
}: {
  status: string | null;
  openAt: string | null;
  closeAt: string | null;
  now: Date;
  calendar: WorkspaceCalendar;
}): PublicReviewWindowDisclosure {
  const opensLabel = formatRecordedMoment(openAt, calendar.timeZone);
  const closesLabel = formatRecordedMoment(closeAt, calendar.timeZone);

  const state = publicReviewWindowState({ openAt, closeAt, now });

  const settled = isSettledPlanStatus(status);
  const conflict =
    settled && state === "open"
      ? "The agency has recorded this plan as adopted or archived, but the review dates on record say the comment period is still open. These two facts disagree. Contact the agency before relying on either."
      : status === "public_review" && state === "closed"
        ? "The agency has recorded this plan as being in public review, but the review dates on record have passed. These two facts disagree. Contact the agency before relying on either."
        : null;

  if (status === "draft" && state === "open") {
    return {
      state: "not_yet_open",
      headline: "This plan is still a draft",
      detail: "The planned review dates have started, but the agency has not opened public review.",
      conflict: null,
    };
  }

  if (state === "not_scheduled") {
    return {
      state,
      headline: "No public review dates have been published for this plan",
      detail:
        "The agency has not recorded when comments on this draft open or close, so this page cannot tell you whether a comment submitted now would be counted. Ask the agency that published this plan before relying on a deadline.",
      conflict,
    };
  }

  if (state === "not_yet_open") {
    return {
      state,
      headline: "Public review has not opened yet",
      detail: `${
        opensLabel ? `Comments open ${opensLabel}` : "Comments are not open yet"
      }${closesLabel ? ` and close ${closesLabel}` : ""}. You can read the whole draft now; a comment submitted before the period opens may not be counted.`,
      conflict,
    };
  }

  if (state === "closed") {
    return {
      state,
      headline: "Public review has closed",
      detail: `${
        closesLabel ? `The comment period closed ${closesLabel}` : "The comment period has closed"
      }. The draft is still shown in full, but a comment submitted now would arrive after the deadline and may not be counted.`,
      conflict,
    };
  }

  return {
    state,
    headline: "Public review is open",
    detail: `${opensLabel ? `Comments opened ${opensLabel}` : "Comments are open"}${
      closesLabel
        ? ` and close ${closesLabel}.`
        : ". No closing date has been published, so ask the agency how long the period will run."
    }`,
    conflict,
  };
}
