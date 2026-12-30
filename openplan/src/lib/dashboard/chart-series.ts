/**
 * The two figures the dashboard reads from rows the overview did not already
 * have: public comments arriving over time, and money drawn against money
 * authorised.
 *
 * PURE, LIKE `insights.ts`. Rows and a clock come in, an `InsightSeries` comes
 * out. `chart-reads.ts` does the I/O; this file decides what may be drawn.
 *
 * THE RULE THESE TWO EXIST TO OBEY. A shape is more persuasive than a number,
 * so the ways a chart can lie are the whole design here:
 *
 *  1. A FAILED READ IS NOT A ZERO. Both builders take the read's outcome, not
 *     just its rows. `{ rows: [], error }` blocks as unreadable; `{ rows: [] }`
 *     blocks as empty. Nothing about those two states is allowed to look alike.
 *  2. A TRUNCATED READ IS NOT A TOTAL. Both reads are capped. A read that came
 *     back at its cap has more rows behind it, so every total drawn from it
 *     would be an undercount wearing a total's clothes. That blocks too.
 *  3. TWO POINTS ARE NOT A TREND. The comment series needs at least three
 *     weeks with the campaign open before it draws a line.
 *  4. ROWS THAT CANNOT BE ATTRIBUTED ARE COUNTED AND DISCLOSED, never dropped
 *     silently — an invoice with no award on it is money that exists, and a
 *     drawdown figure that quietly omits it understates the draw.
 */

import {
  blocked,
  blockedRead,
  series,
  type ChartReadOutcome,
  type InsightPoint,
  type InsightSeries,
} from "@/lib/dashboard/insights";
import { addDays } from "@/lib/dashboard/coming-up";
import {
  awardIssuance, awardMoneyCurrency, awardReleasedCents, invoiceUsesAwardTerms, isRescindedAward, releasedAtCloseoutText, releasedByCurrency, type ComparableAward, type ManagedInvoice,
} from "@/lib/grants/award-handoff";
import { currentReceipts, isOrdinaryUsdRequest } from "@/lib/invoicing/invoice-records";
import { currencyMix, groupByCurrency } from "@/lib/money/currency-mix";
import { formatMoney } from "@/lib/money/format";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { calendarDayOf, todayIn } from "@/lib/time/workspace-calendar";

/**
 * The read-outcome shape and the wording of a blocked read both moved to
 * `insights.ts` on 2026-08-13, when the RUNS figures — which had been drawing a
 * failed read as a flat line at zero — were put on the same footing. They are
 * re-exported here because that is where every existing caller imports them
 * from, and because the two files are one idea split for testability, not two.
 */
export type { ChartReadOutcome } from "@/lib/dashboard/insights";

export type EngagementCommentRow = {
  created_at?: string | null;
};

export type FundingAwardRow = {
  id?: string | null;
  title?: string | null;
  awarded_amount?: number | string | null;
  current_handoff_revision_id?: string | null;
  latest_handoff_revision_id?: string | null;
  currency_code?: string | null;
  current_terms?: ComparableAward["current_terms"];
  spending_status?: string | null;
  closure_basis?: string | null;
  closure_released_amount?: number | string | null;
};

export type AwardInvoiceRow = ManagedInvoice;

/**
 * Invoice statuses that mean money has actually been ASKED FOR from the funder.
 * The vocabulary is the database's (20260321000033's status CHECK), not this
 * file's. `draft` and `internal_review` are deliberately excluded: an invoice
 * still inside the agency has not been drawn against anything, and counting it
 * would tell a planner they have less headroom on an award than they do.
 * `rejected` is excluded because a refused claim is not a draw.
 */
export const DRAWN_INVOICE_STATUSES = ["submitted", "approved_for_payment", "paid"] as const;

/** How far back the comment figure looks. Twelve weeks is a comment period and a bit. */
export const COMMENT_WINDOW_WEEKS = 12;

/** A running total needs a few weeks of shape before it is a line and not a pair of dots. */
const MIN_COMMENT_WEEKS = 3;

/**
 * The Monday that starts a calendar day's week, `YYYY-MM-DD`. The day is
 * already on the workspace's calendar; reading it as UTC midnight only names
 * its weekday, so no zone shifts it.
 */
function weekStartOf(day: string): string {
  // Monday-first weeks: getUTCDay() is 0 for Sunday, which belongs to the week
  // that began six days earlier, not to the one starting tomorrow.
  const dayOffset = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -dayOffset);
}

function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function toAmount(value: number | string | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Public and staff comments arriving week by week, as a running total.
 *
 * WHY A RUNNING TOTAL AND NOT A WEEKLY COUNT. The question a planner asks
 * during a comment period is "are we getting enough response yet", and that is
 * a cumulative question — the number they report to a board is the total. The
 * risk of a cumulative line is that it can only ever go up, which looks like
 * progress even when a week was silent, so every point ALSO carries how many
 * arrived that week, in the tooltip and in the table. A flat stretch is
 * visible as a flat stretch.
 *
 * The window is bounded, and the caption says so: the total is "since <date>",
 * never "all comments ever", because the read is capped and a lifetime total
 * from a capped read is exactly the lie rule 2 above refuses.
 *
 * Weeks are the workspace's: each comment counts in the Monday-to-Sunday week
 * holding its day in `timeZone`, so a comment sent at 9 p.m. Pacific on a
 * Sunday counts in that week, not the next.
 */
export function commentsReceivedOverTime(
  outcome: ChartReadOutcome<EngagementCommentRow>,
  now: Date,
  timeZone: string
): InsightSeries {
  const readBlock = blockedRead(outcome, "public comments");
  if (readBlock) return readBlock;

  const windowStart = addDays(weekStartOf(todayIn(timeZone, now)), -(COMMENT_WINDOW_WEEKS - 1) * 7);

  const perWeek = new Map<string, number>();
  let counted = 0;
  for (const row of outcome.rows) {
    const day = calendarDayOf(row.created_at, timeZone);
    if (!day) continue;
    const bucket = weekStartOf(day);
    if (bucket < windowStart) continue;
    perWeek.set(bucket, (perWeek.get(bucket) ?? 0) + 1);
    counted += 1;
  }

  if (counted === 0) {
    return blocked(
      // No date here: on a new workspace the window start predates the workspace.
      `No comments in the last ${COMMENT_WINDOW_WEEKS} weeks. Comments from your campaigns show up here week by week.`,
      "empty"
    );
  }

  // Every week in the window is drawn, including silent ones. A silent week
  // skipped would compress the axis and make a quiet month look busy.
  const points: InsightPoint[] = [];
  let runningTotal = 0;
  for (let index = 0; index < COMMENT_WINDOW_WEEKS; index += 1) {
    const bucket = addDays(windowStart, index * 7);
    const arrived = perWeek.get(bucket) ?? 0;
    runningTotal += arrived;
    points.push({
      label: dayLabel(bucket),
      value: runningTotal,
      detail: `Week of ${dayLabel(bucket)}: ${arrived} new comment${arrived === 1 ? "" : "s"} · ${runningTotal} since ${dayLabel(windowStart)}`,
    });
  }

  const weeksWithComments = [...perWeek.values()].filter((count) => count > 0).length;
  if (weeksWithComments < MIN_COMMENT_WEEKS) {
    return blocked(
      `${counted} comment${counted === 1 ? "" : "s"} came in, but they fall in only ${weeksWithComments} week${weeksWithComments === 1 ? "" : "s"}. A line through that is not a trend, so the count is left as a count.`,
      "insufficient"
    );
  }

  return series(points);
}

function drawdownInputs(awards: readonly FundingAwardRow[], invoices: readonly AwardInvoiceRow[], forChart = false) {
  // A rescinded award keeps its amount on the record, but no money stands behind it.
  const issued = awards.filter((award) => !isRescindedAward(award));
  const rescindedCount = awards.length - issued.length;
  // What a closeout gave back to the funder is off the award, and an award given back whole has nothing to draw on.
  const standing = issued.flatMap((award) => {
    const released = awardReleasedCents(award);
    if (released === BigInt(0)) return award;
    const left = moneyCents(award.awarded_amount) - released;
    return left > BigInt(0) ? { ...award, awarded_amount: moneyFromCents(left) } : [];
  });
  const releases = releasedByCurrency(issued);
  const releasedText = releasedAtCloseoutText({ released: releases });
  const priced = standing.filter((award) => (toAmount(award.awarded_amount) ?? 0) > 0);
  const byId = new Map(priced.map((award) => [award.id, award]));
  const codes = priced.map((award) => (awardIssuance(award) === "unread" ? null : awardMoneyCurrency(award)));
  const missingTerms = codes.some((code) => !code);
  let unmatchedCount = 0;
  let unattributedCount = 0;
  const drawnByAward = new Map<string, bigint>();
  let drawn = BigInt(0), unattributedDrawn = BigInt(0), disallowed = BigInt(0);
  for (const row of invoices) {
    if (!(DRAWN_INVOICE_STATUSES as readonly string[]).includes(row.status ?? "") || toAmount(row.amount) === null) continue;
    const award = byId.get(row.funding_award_id);
    if (!row.funding_award_id) {
      unattributedCount++;
      if (!forChart) continue;
    } else if (!award) continue;
    const managed = !isOrdinaryUsdRequest(row);
    // An ordinary invoice is in dollars, unless its award says otherwise. Then its currency is unknown.
    codes.push(managed ? row.currency_code ?? null : !award || awardMoneyCurrency(award) === "USD" ? "USD" : null);
    if (award && (managed || award.current_handoff_revision_id) && !invoiceUsesAwardTerms(row, award)) unmatchedCount++;
    // Retention is part of the original invoice. Paying it later adds no new draw.
    let amount = moneyCents(row.amount);
    if (row.request_receipts?.length) {
      for (const receipt of currentReceipts(row.request_receipts)) {
        const denied = moneyCents(receipt.disallowed);
        if (award) disallowed += denied;
        amount -= denied;
      }
    }
    if (!forChart) drawn += amount;
    else if (!row.funding_award_id) unattributedDrawn += amount;
    else drawnByAward.set(row.funding_award_id, (drawnByAward.get(row.funding_award_id) ?? BigInt(0)) + amount);
  }
  const currencies = currencyMix(codes);
  const problem: { kind: "mixed" | "terms"; reason: string } | null = missingTerms
    ? { kind: "terms", reason: "An award is missing its currency or current terms" }
    : !currencies.addable
      ? { kind: "mixed", reason: `Awards and their invoices here are in ${currencies.stated.join(" and ")}, which are not drawn on one scale` }
      : codes.some((code) => !code)
        ? { kind: "terms", reason: "An invoice does not state the currency of its award" }
        : null;
  const adjustment = disallowed > BigInt(0) && !problem
    ? `Draws exclude ${formatMoney(moneyFromCents(disallowed), { precision: "auto", currency: currencies.currency })} disallowed by the funder`
    : null;
  return { standing, rescindedCount, releases, releasedText, priced, drawn, drawnByAward, unattributedDrawn, adjustment, currencies, problem, missingTerms, unmatchedCount, unattributedCount };
}

function rescindedNote(count: number): string {
  return `${count} award${count === 1 ? "" : "s"} rescinded by the funder left out`;
}

/** Money sent under an award's earlier terms is still drawn on it, so it counts, and the figure says so. */
function unmatchedNote(count: number): string {
  return `${count} invoice${count === 1 ? "" : "s"} not matched to current award terms`;
}

/**
 * Money drawn against money authorised, one row per award.
 *
 * THE FORM IS A METER, NOT TWO BARS. Drawn and authorised are not two series to
 * compare — one is part of the other, and drawing them as two coloured bars
 * invites the reader to compare award A's authorised against award B's drawn,
 * which means nothing. Each row is a track (authorised) with a fill (drawn).
 *
 * WHAT "DRAWN" MEANS IS STATED, because it is a judgement: an invoice that has
 * been submitted to the funder or beyond. See `DRAWN_INVOICE_STATUSES`.
 *
 * AWARDS WITH NO AMOUNT RECORDED ARE EXCLUDED AND COUNTED. A zero denominator
 * has no percentage, and drawing it as a full or empty bar would state one.
 * Invoices carrying no award link are counted and disclosed the same way: that
 * money exists, it just cannot be attributed to an award, and a drawdown figure
 * that dropped it silently would understate the draw.
 */
export function awardDrawdown(
  awards: ChartReadOutcome<FundingAwardRow>,
  invoices: ChartReadOutcome<AwardInvoiceRow>,
  limit = 8
): InsightSeries {
  const awardBlock = blockedRead(awards, "funding awards");
  if (awardBlock) return awardBlock;
  const invoiceBlock = blockedRead(invoices, "invoice records");
  if (invoiceBlock) return invoiceBlock;

  if (awards.rows.length === 0) {
    return blocked(
      "No funding awards are recorded in this workspace, so there is no authorized money to draw against.",
      "empty"
    );
  }

  const inputs = drawdownInputs(awards.rows, invoices.rows, true);
  if (inputs.problem) return blocked(`${inputs.problem.reason}. Open Grants for each award's own figures.`, inputs.problem.kind);
  const money = (value: number | string) => formatMoney(value, { precision: "auto", currency: inputs.currencies.currency });
  const { drawnByAward, unattributedDrawn, unmatchedCount, unattributedCount } = inputs;
  let unpricedAwards = 0;
  const priced = inputs.standing.flatMap((award): InsightPoint[] => {
    const authorised = toAmount(award.awarded_amount);
    const id = typeof award.id === "string" ? award.id : "";
    if (authorised === null || authorised <= 0) {
      unpricedAwards += 1;
      return [];
    }
    const exactDraw = moneyFromCents(drawnByAward.get(id) ?? BigInt(0));
    const drawn = Number(exactDraw);
    const percent = Math.round((drawn / authorised) * 100);
    const drawnText = money(exactDraw);
    const authorisedText = money(authorised);
    return [
      {
        label: (typeof award.title === "string" && award.title.trim()) || "(untitled award)",
        value: drawn,
        reference: authorised,
        formattedValue: drawnText,
        detail:
          drawn > authorised
            ? `${drawnText} drawn against ${authorisedText} authorized (${percent > 100 ? `${percent}%` : "over 100%"}), which is MORE than the award. Check the invoices on it.`
            : `${drawnText} drawn against ${authorisedText} authorized (${percent}%)`,
      },
    ];
  });

  if (priced.length === 0) {
    if (inputs.standing.length === 0) return blocked(inputs.releasedText
      ? `${inputs.releasedText}. Nothing remains to draw against.`
      : "The funder rescinded every award here, so there is no authorized money to draw against.", "empty");
    return blocked(
      `None of the ${inputs.standing.length} award${inputs.standing.length === 1 ? "" : "s"} here records an amount, so there is no authorized figure to measure a draw against.`,
      "empty"
    );
  }

  // Biggest awards first: the question is where the money is, and an alphabetical
  // list of eight awards buries the one that matters.
  const shown = [...priced].sort((a, b) => (b.reference ?? 0) - (a.reference ?? 0)).slice(0, limit);

  const caveats: string[] = [];
  if (shown.length < priced.length) {
    caveats.push(`Showing the ${shown.length} largest of ${priced.length} awards.`);
  }
  if (unpricedAwards > 0) {
    caveats.push(
      `${unpricedAwards} award${unpricedAwards === 1 ? " records no" : "s record no"} amount and ${unpricedAwards === 1 ? "is" : "are"} left out.`
    );
  }
  if (inputs.rescindedCount > 0) caveats.push(`${rescindedNote(inputs.rescindedCount)}.`);
  if (inputs.releasedText) caveats.push(`${inputs.releasedText}.`);
  if (inputs.adjustment) caveats.push(`${inputs.adjustment}.`);
  if (unmatchedCount > 0) caveats.push(`${unmatchedNote(unmatchedCount)}.`);
  if (unattributedCount > 0) {
    caveats.push(
      `${money(moneyFromCents(unattributedDrawn))} across ${unattributedCount} invoice${unattributedCount === 1 ? "" : "s"} is not linked to an award, so it is not counted in any bar.`
    );
  }

  return series(shown, caveats.join(" "));
}

/**
 * The award figure: money authorised across priced awards, the share drawn,
 * and the disclosure that has to travel with it. Same counting rules as
 * `awardDrawdown`, over every award rather than the eight largest. Null when
 * either read failed or there is no priced award to measure against.
 *
 * `byCurrency` is set instead of a total when the awards and their invoices
 * state more than one currency: one authorized subtotal for each, and no share
 * drawn, because a share across currencies is not a share of anything.
 */
export function awardDrawdownTotals(
  awards: ChartReadOutcome<FundingAwardRow>,
  invoices: ChartReadOutcome<AwardInvoiceRow>
): {
  authorised: number | null; drawn: number | null; percent: number | null; disclosure: string | null;
  currency: string | null; byCurrency?: Array<{ currency: string; authorised: number }>;
} | null {
  if (blockedRead(awards, "funding awards") || blockedRead(invoices, "invoice records")) return null;

  const inputs = drawdownInputs(awards.rows, invoices.rows);
  if (!inputs.priced.length) {
    if (inputs.standing.length || !inputs.releasedText) return null;
    const { releases } = inputs;
    return {
      authorised: 0, drawn: null, percent: null, currency: releases[0].currency, disclosure: inputs.releasedText,
      ...(releases.length > 1 ? { byCurrency: releases.map(({ currency }) => ({ currency, authorised: 0 })) } : {}),
    };
  }
  const unpriced = inputs.standing.length - inputs.priced.length;
  const { unmatchedCount, unattributedCount, currencies, problem } = inputs;
  const notes: string[] = [];
  if (unpriced > 0) notes.push(`${unpriced} award${unpriced === 1 ? "" : "s"} with no amount left out`);
  if (inputs.rescindedCount > 0) notes.push(rescindedNote(inputs.rescindedCount));
  if (inputs.releasedText) notes.push(inputs.releasedText);
  if (inputs.adjustment) notes.push(inputs.adjustment);
  if (unmatchedCount > 0) notes.push(unmatchedNote(unmatchedCount));
  if (unattributedCount > 0) notes.push(`${unattributedCount} invoice${unattributedCount === 1 ? "" : "s"} not linked to an award`);
  const disclosure = notes.length > 0 ? notes.join("; ") : null;
  const withheld = { authorised: null, drawn: null, percent: null, currency: null, disclosure };
  if (inputs.missingTerms) return { ...withheld, disclosure: problem!.reason };

  const groups = groupByCurrency(inputs.priced, awardMoneyCurrency);
  const byCurrency = groups.map(({ currency, rows }) => ({
    currency: currency!,
    authorised: Number(moneyFromCents(rows.reduce((sum, award) => sum + moneyCents(award.awarded_amount), BigInt(0)))),
  }));
  if (byCurrency.length > 1) return { ...withheld, byCurrency };
  const { authorised, currency } = byCurrency[0];
  if (problem) {
    const reason = currencies.addable ? problem.reason : "Share drawn not shown: its invoices are in another currency";
    return { ...withheld, authorised, currency, disclosure: [reason, disclosure].filter(Boolean).join(". ") };
  }
  const drawn = Number(moneyFromCents(inputs.drawn));
  return { authorised, drawn, percent: Math.round((drawn / authorised) * 100), currency, disclosure };
}

/** The Awarded figure's words. One currency reads as it always has. More than one gets a subtotal each and no total. */
export function awardedFigure(totals: NonNullable<ReturnType<typeof awardDrawdownTotals>>): { value: string; qualifier: string } {
  const money = (amount: number, currency: string | null) => formatMoney(amount, { precision: "auto", currency: currency ?? undefined });
  if (totals.byCurrency) {
    const subtotals = totals.byCurrency.map((entry) => money(entry.authorised, entry.currency));
    return {
      value: `${subtotals.length} currencies`,
      qualifier: [`${subtotals.join(" and ")}. Not added together`, totals.disclosure].filter(Boolean).join(". "),
    };
  }
  const share = totals.percent === null ? null
    : totals.percent === 100 && totals.drawn !== null && totals.authorised !== null && totals.drawn > totals.authorised
      ? "Over 100% drawn"
      : `${totals.percent}% drawn`;
  return {
    value: totals.authorised === null ? "Unavailable" : money(totals.authorised, totals.currency),
    qualifier: [share, totals.disclosure].filter(Boolean).join(". "),
  };
}

