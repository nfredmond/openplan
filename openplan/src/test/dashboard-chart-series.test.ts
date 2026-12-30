import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  awardDrawdown,
  awardDrawdownTotals,
  awardedFigure,
  commentsReceivedOverTime,
  DRAWN_INVOICE_STATUSES,
  type AwardInvoiceRow,
  type ChartReadOutcome,
  type EngagementCommentRow,
  type FundingAwardRow,
} from "@/lib/dashboard/chart-series";
import { ChartBlockedNote } from "@/components/ui/chart-primitives";
import {
  DASHBOARD_CHART_IDS,
  DASHBOARD_CHARTS,
  DEFAULT_DASHBOARD_CHART_IDS,
  parseDashboardChartSelection,
  serializeDashboardChartSelection,
} from "@/lib/dashboard/chart-catalog";

/**
 * A CHART MUST NOT LIE WHEN THE DATA IS THIN OR MISSING.
 *
 * A shape is more persuasive than a number, which makes a chart the most
 * damaging place in this product to state something nobody measured. The tests
 * below are all one argument: a failed read, an empty workspace, a truncated
 * read and a two-point sample are four DIFFERENT facts, and none of them may be
 * drawn as a line.
 *
 * WHAT THESE TESTS CANNOT PROVE. Nothing here runs a stylesheet or a box model
 * — they assert on the series, not on pixels. That the figures are legible,
 * correctly coloured, and the right shape at 390px and 1600px was measured in a
 * real browser, and no assertion in this file could have caught it.
 */

const NOW = new Date("2026-08-13T12:00:00Z");

function commentsRead(
  rows: EngagementCommentRow[],
  overrides: Partial<ChartReadOutcome<EngagementCommentRow>> = {}
): ChartReadOutcome<EngagementCommentRow> {
  return { rows, failed: false, pending: false, truncated: false, ...overrides };
}

function awardsRead(
  rows: FundingAwardRow[],
  overrides: Partial<ChartReadOutcome<FundingAwardRow>> = {}
): ChartReadOutcome<FundingAwardRow> {
  return { rows, failed: false, pending: false, truncated: false, ...overrides };
}

function invoicesRead(
  rows: AwardInvoiceRow[],
  overrides: Partial<ChartReadOutcome<AwardInvoiceRow>> = {}
): ChartReadOutcome<AwardInvoiceRow> {
  return { rows, failed: false, pending: false, truncated: false, ...overrides };
}

/** Comments spread across `weeks` distinct weeks, one per week, ending last week. */
function commentsAcrossWeeks(weeks: number): EngagementCommentRow[] {
  return Array.from({ length: weeks }, (_, index) => {
    const when = new Date(NOW);
    when.setUTCDate(when.getUTCDate() - 7 * (index + 1));
    return { created_at: when.toISOString() };
  });
}

describe("comments coming in", () => {
  it("says a failed read failed — and never draws it as zero", () => {
    const series = commentsReceivedOverTime(commentsRead([], { failed: true }), NOW, "UTC");

    expect(series.points).toEqual([]);
    expect(series.blockedKind).toBe("unreadable");
    // The distinction that matters: this sentence must not be readable as "none yet".
    expect(series.blockedReason).toMatch(/failed query, not an empty workspace/i);
  });

  it("distinguishes an empty workspace from a failed read, in kind and in words", () => {
    const empty = commentsReceivedOverTime(commentsRead([]), NOW, "UTC");
    const failed = commentsReceivedOverTime(commentsRead([], { failed: true }), NOW, "UTC");

    expect(empty.blockedKind).toBe("empty");
    expect(failed.blockedKind).toBe("unreadable");
    expect(empty.blockedReason).not.toEqual(failed.blockedReason);
    // Rehearsal D1: no window-start date, which predates a new workspace.
    expect(empty.blockedReason).toBe("No comments in the last 12 weeks. Comments from your campaigns show up here week by week.");
  });

  it("calls a pending migration what it is, rather than a failure", () => {
    const series = commentsReceivedOverTime(commentsRead([], { pending: true }), NOW, "UTC");
    expect(series.blockedKind).toBe("pending");
    expect(series.blockedReason).toMatch(/migration/i);
  });

  it("refuses to total a read that hit its cap", () => {
    const series = commentsReceivedOverTime(
      commentsRead(commentsAcrossWeeks(6), { truncated: true }),
      NOW,
      "UTC"
    );
    expect(series.points).toEqual([]);
    expect(series.blockedKind).toBe("truncated");
  });

  it("refuses a line through two weeks — two points are not a trend", () => {
    const series = commentsReceivedOverTime(commentsRead(commentsAcrossWeeks(2)), NOW, "UTC");
    expect(series.points).toEqual([]);
    expect(series.blockedKind).toBe("insufficient");
    expect(series.blockedReason).toMatch(/not a trend/i);
  });

  it("draws a running total once three weeks have comments, and never goes down", () => {
    const series = commentsReceivedOverTime(commentsRead(commentsAcrossWeeks(4)), NOW, "UTC");

    expect(series.blockedReason).toBeNull();
    // Every week in the window is drawn, silent ones included — a skipped week
    // would compress the axis and make a quiet month look busy.
    expect(series.points).toHaveLength(12);
    const values = series.points.map((point) => point.value);
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(values[values.length - 1]).toBe(4);
  });

  it("carries the weekly arrival in each point, so a flat stretch reads as a quiet week", () => {
    const series = commentsReceivedOverTime(commentsRead(commentsAcrossWeeks(4)), NOW, "UTC");
    const silent = series.points.find((point) => point.detail?.includes("0 new comments"));
    expect(silent).toBeDefined();
  });
});

describe("money drawn against money awarded", () => {
  const AWARD = { id: "award-1", title: "STBG 2026", awarded_amount: 1000 };

  it("says a failed award read failed", () => {
    const series = awardDrawdown(awardsRead([], { failed: true }), invoicesRead([]));
    expect(series.blockedKind).toBe("unreadable");
  });

  it("refuses to draw when the INVOICE read failed, even though the awards read fine", () => {
    // The failure mode this guards: awards answer, invoices do not, and every
    // bar renders at 0% — a dashboard telling an agency it has drawn nothing.
    const series = awardDrawdown(awardsRead([AWARD]), invoicesRead([], { failed: true }));
    expect(series.points).toEqual([]);
    expect(series.blockedKind).toBe("unreadable");
  });

  it("refuses a truncated invoice read rather than showing a short draw", () => {
    const series = awardDrawdown(
      awardsRead([AWARD]),
      invoicesRead([{ funding_award_id: "award-1", amount: 100, status: "paid" }], {
        truncated: true,
      })
    );
    expect(series.blockedKind).toBe("truncated");
  });

  it("counts only money actually asked for from the funder", () => {
    const series = awardDrawdown(
      awardsRead([AWARD]),
      invoicesRead([
        { funding_award_id: "award-1", amount: 100, status: "paid" },
        { funding_award_id: "award-1", amount: 50, status: "submitted" },
        { funding_award_id: "award-1", amount: 25, status: "approved_for_payment" },
        // Neither of these has left the agency, or was accepted.
        { funding_award_id: "award-1", amount: 400, status: "draft" },
        { funding_award_id: "award-1", amount: 400, status: "internal_review" },
        { funding_award_id: "award-1", amount: 400, status: "rejected" },
      ])
    );

    expect(series.points[0].value).toBe(175);
    expect(series.points[0].reference).toBe(1000);
    expect(DRAWN_INVOICE_STATUSES).toEqual(["submitted", "approved_for_payment", "paid"]);
  });

  it("leaves out an award with no amount, and says how many it left out", () => {
    const series = awardDrawdown(
      awardsRead([AWARD, { id: "award-2", title: "Unpriced", awarded_amount: null }]),
      invoicesRead([])
    );
    expect(series.points).toHaveLength(1);
    expect(series.footnote).toMatch(/1 award records no amount/i);
  });

  it("discloses invoices it could not attribute rather than dropping them silently", () => {
    const series = awardDrawdown(
      awardsRead([AWARD]),
      invoicesRead([
        { funding_award_id: "award-1", amount: 100, status: "paid" },
        { funding_award_id: null, amount: 900, status: "paid" },
      ])
    );
    expect(series.points[0].value).toBe(100);
    expect(series.footnote).toMatch(/\$900 across 1 invoice is not linked to an award/i);
  });

  it("compares the current claim after disallowances with the commitment remaining at closeout", () => {
    const closed = { ...AWARD, awarded_amount: 100, spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: 10 };
    const payment = {
      id: "p", kind: "payment" as const, day: "2026-12-15", amount: "90", disallowed: "10", reference: null,
      note: "Excluded expense", corrects: null, withdrawn: false, reason: null, recorded_at: "2026-12-16T12:00:00Z", line: 1,
    };
    const row = { funding_award_id: AWARD.id, amount: 100, status: "paid", request_receipts: [payment] };
    const check = (award: FundingAwardRow, invoice: AwardInvoiceRow, authorised: number, drawn: number) => {
      const awards = awardsRead([award]), invoices = invoicesRead([invoice]);
      const point = awardDrawdown(awards, invoices).points[0];
      expect(point).toMatchObject({ value: drawn, reference: authorised });
      expect(point.detail?.includes("MORE than the award")).toBe(drawn > authorised);
      const totals = awardDrawdownTotals(awards, invoices)!;
      expect(totals).toMatchObject({ authorised, drawn, percent: Math.round(100 * drawn / authorised) });
      if (drawn > authorised) expect(awardedFigure(totals).qualifier).toContain("Over 100% drawn");
    };
    check(closed, row, 90, 90);
    const unlinked = { ...row, funding_award_id: null, amount: 80,
      request_receipts: [{ ...payment, id: "u", amount: "60", disallowed: "20" }] };
    const mixed = invoicesRead([row, unlinked]);
    const chart = awardDrawdown(awardsRead([closed]), mixed);
    expect(chart.points[0].value).toBe(90);
    expect(chart.footnote).toContain("$10 disallowed by the funder");
    expect(chart.footnote).toMatch(/\$60(?:\.00)? across 1 invoice/);
    expect(awardDrawdownTotals(awardsRead([closed]), mixed)?.disclosure).toContain("$10 disallowed by the funder");
    expect(awardDrawdownTotals(awardsRead([closed]), invoicesRead([row]))?.disclosure).toContain("$10 disallowed by the funder");
    check({ ...closed, closure_released_amount: 90 }, { ...row, request_receipts: [{ ...payment, amount: "10", disallowed: "90" }] }, 10, 10);
    check({ ...AWARD, awarded_amount: 100 }, row, 100, 90);
    // The first payment was corrected. Count recouped retention once and exclude only the final disallowances.
    const correction = { ...payment, id: "c", corrects: "p", amount: "75", disallowed: "5" };
    const release = { ...payment, id: "r", kind: "retention" as const, amount: "15", disallowed: "5" };
    check(closed, { ...row, request_receipts: [payment, correction, release] }, 90, 90);
    check(closed, { ...row, amount: "100.01" }, 90, 90.01);
    check({ ...AWARD, awarded_amount: 100 }, { ...row, request_receipts: [payment, { ...correction, withdrawn: true }] }, 100, 100);
  });

  it("reports an over-drawn award as over-drawn instead of capping the number", () => {
    const series = awardDrawdown(
      awardsRead([AWARD]),
      invoicesRead([{ funding_award_id: "award-1", amount: 1200, status: "paid" }])
    );
    expect(series.points[0].detail).toMatch(/120%/);
    expect(series.points[0].detail).toMatch(/MORE than the award/);
  });

  // One USD 100 award and one CAD 100 award were a single $200 Awarded, with one share drawn.
  describe("awards and invoices in more than one currency", () => {
    const usd = { id: "usd", current_handoff_revision_id: "current", title: "Federal", awarded_amount: 100, currency_code: "USD" };
    const cad = { id: "cad", current_handoff_revision_id: "current", title: "Provincial", awarded_amount: 100, currency_code: "CAD" };
    const paid = (award: string | null, currency_code: string | null, amount = 50) => ({ funding_award_id: award, award_handoff_revision_id: "current", amount, status: "paid", currency_code });

    it("gives the Awarded figure a subtotal for each currency, no total and no share drawn", () => {
      const totals = awardDrawdownTotals(awardsRead([usd, cad, { ...cad, id: "cad-2", awarded_amount: 25 }]), invoicesRead([paid("usd", "USD")]))!;
      expect(totals).toMatchObject({ authorised: null, drawn: null, percent: null });
      expect(totals.byCurrency).toEqual([{ currency: "CAD", authorised: 125 }, { currency: "USD", authorised: 100 }]);
      expect(awardedFigure(totals)).toEqual({ value: "2 currencies", qualifier: "CA$125 and $100. Not added together" });
    });

    it("keeps the award total but no share drawn when only an invoice is in another currency", () => {
      const totals = awardDrawdownTotals(awardsRead([usd]), invoicesRead([paid("usd", "CAD")]))!;
      expect(awardedFigure(totals)).toEqual({ value: "$100", qualifier: "Share drawn not shown: its invoices are in another currency" });
    });

    it("keeps a single currency and ordinary dollar awards unchanged", () => {
      const stated = awardDrawdownTotals(awardsRead([usd, { ...usd, id: "usd-2" }]), invoicesRead([paid("usd", "USD")]))!;
      const ordinary = awardDrawdownTotals(
        awardsRead([{ id: "legacy", awarded_amount: 200 }]),
        invoicesRead([{ funding_award_id: "legacy", amount: 50, status: "paid" }])
      )!;
      const explicit = awardDrawdownTotals(
        awardsRead([{ id: "legacy", awarded_amount: 200 }]),
        invoicesRead([{ funding_award_id: "legacy", amount: 50, status: "paid", currency_code: "USD" }])
      )!;
      for (const totals of [stated, ordinary, explicit]) {
        expect(totals).toMatchObject({ authorised: 200, drawn: 50, percent: 25 });
        expect(totals.byCurrency).toBeUndefined();
        expect(awardedFigure(totals)).toEqual({ value: "$200", qualifier: "25% drawn" });
      }
      // An invoice in another currency that is in no figure does not withhold the total.
      expect(awardDrawdownTotals(awardsRead([usd]), invoicesRead([paid(null, "CAD"), { ...paid("usd", "CAD"), status: "draft" }]))!.byCurrency).toBeUndefined();
    });

    it("keeps an all-dollar workspace's figures when an invoice predates the award's current terms, and says so", () => {
      const prior = { ...paid("usd", "USD"), award_handoff_revision_id: "prior" };
      const ordinary = { funding_award_id: "usd", amount: 50, status: "paid" };
      for (const invoice of [prior, ordinary]) {
        const totals = awardDrawdownTotals(awardsRead([usd]), invoicesRead([invoice]))!;
        expect(awardedFigure(totals)).toEqual({ value: "$100", qualifier: "50% drawn. 1 invoice not matched to current award terms" });
        const series = awardDrawdown(awardsRead([usd]), invoicesRead([invoice]));
        expect(series.points[0].detail).toBe("$50 drawn against $100 authorized (50%)");
        expect(series.footnote).toContain("1 invoice not matched to current award terms.");
      }
      const accepted = { ...prior, handoff_applicable_revision_id: "current" };
      expect(awardDrawdownTotals(awardsRead([usd]), invoicesRead([accepted]))).toMatchObject({ percent: 50, disclosure: null });
      expect(awardDrawdown(awardsRead([usd]), invoicesRead([accepted])).points[0].value).toBe(50);
    });

    it("does not add an award with missing terms or currency to a verified award", () => {
      for (const incomplete of [{ ...cad, currency_code: null }, { ...cad, current_handoff_revision_id: null }]) {
        const totals = awardDrawdownTotals(awardsRead([usd, incomplete]), invoicesRead([]))!;
        expect(totals.authorised).toBeNull();
        expect(awardedFigure(totals).qualifier).toBe("An award is missing its currency or current terms");
        const series = awardDrawdown(awardsRead([usd, incomplete]), invoicesRead([]));
        expect(series).toMatchObject({ points: [], blockedKind: "terms" });
      }
    });

    it("withholds the share, not the total, when an invoice does not state its award's currency", () => {
      for (const [award, invoice] of [[usd, paid("usd", null)], [cad, { funding_award_id: "cad", amount: 50, status: "paid" }]] as const) {
        const totals = awardDrawdownTotals(awardsRead([award]), invoicesRead([invoice, { ...paid(null, "USD") }]))!;
        expect(totals).toMatchObject({ authorised: 100, percent: null });
        expect(awardedFigure(totals).qualifier).toMatch(/^An invoice does not state the currency of its award\. 1 invoice not/);
        const series = awardDrawdown(awardsRead([award]), invoicesRead([invoice]));
        expect(series.blockedKind).toBe("terms");
        expect(series.blockedReason).toBe("An invoice does not state the currency of its award. Open Grants for each award's own figures.");
        const html = renderToStaticMarkup(createElement(ChartBlockedNote, { reason: series.blockedReason!, kind: series.blockedKind }));
        expect(html).toContain("Check the award terms.");
        expect(html).not.toContain("More than one currency");
      }
    });

    it("keeps the total and share when a saved notice is not yet effective", () => {
      const waiting = { id: "waiting", title: "Notice saved", awarded_amount: 100, latest_handoff_revision_id: "draft", current_handoff_revision_id: null, currency_code: null };
      const rows = invoicesRead([{ funding_award_id: "waiting", amount: 50, status: "paid" }]);
      const ordinary = { id: "ordinary", title: "Ordinary", awarded_amount: 100 };
      expect(awardedFigure(awardDrawdownTotals(awardsRead([ordinary, waiting]), rows)!)).toEqual({ value: "$200", qualifier: "25% drawn" });
      expect(awardDrawdown(awardsRead([ordinary, waiting]), rows).points).toHaveLength(2);
    });

    it("leaves a rescinded award, and what was invoiced on it, out of the Awarded figure", () => {
      const rescinded = { ...cad, id: "gone", awarded_amount: 900, current_terms: { state: "rescinded" } };
      const rows = invoicesRead([paid("usd", "USD"), paid("gone", "CAD")]);
      expect(awardedFigure(awardDrawdownTotals(awardsRead([usd, rescinded]), rows)!)).toEqual({ value: "$100", qualifier: "50% drawn. 1 award rescinded by the funder left out" });
      expect(awardDrawdown(awardsRead([usd, rescinded]), rows).points).toHaveLength(1);
      expect(awardDrawdown(awardsRead([rescinded]), rows)).toMatchObject({ points: [], blockedKind: "empty" });
    });

    it("writes a workspace's one other currency as that currency", () => {
      expect(awardedFigure(awardDrawdownTotals(awardsRead([cad]), invoicesRead([paid("cad", "CAD")]))!)).toEqual({ value: "CA$100", qualifier: "50% drawn" });
    });

    it("draws no bars on one scale, and says which currencies", () => {
      const series = awardDrawdown(awardsRead([usd, cad]), invoicesRead([]));
      expect(series.points).toEqual([]);
      expect(series.blockedKind).toBe("mixed");
      expect(series.blockedReason).toContain("CAD and USD");
      // An unlinked invoice is added up in the chart's footnote, so its currency counts there.
      expect(awardDrawdown(awardsRead([usd]), invoicesRead([paid(null, "CAD")])).blockedKind).toBe("mixed");
      expect(awardDrawdown(awardsRead([cad]), invoicesRead([paid("cad", "CAD")])).points[0].detail).toContain("CA$50 drawn against CA$100 authorized (50%)");
    });
  });

  it("blocks when no award records an amount at all", () => {
    const series = awardDrawdown(
      awardsRead([{ id: "a", title: "No figure", awarded_amount: 0 }]),
      invoicesRead([])
    );
    expect(series.points).toEqual([]);
    expect(series.blockedKind).toBe("empty");
  });
});

describe("which figures a person sees", () => {
  it("shows the default set to somebody who has never chosen", () => {
    expect(parseDashboardChartSelection(null)).toEqual([...DEFAULT_DASHBOARD_CHART_IDS]);
    expect(DEFAULT_DASHBOARD_CHART_IDS.length).toBeGreaterThan(0);
  });

  it("honours a deliberate empty choice, which is not the same as never choosing", () => {
    expect(parseDashboardChartSelection("")).toEqual([]);
  });

  it("drops an id it no longer knows rather than stranding somebody on a blank dashboard", () => {
    expect(parseDashboardChartSelection("runs-per-month,retired-figure")).toEqual([
      "runs-per-month",
    ]);
  });

  it("keeps catalog order regardless of the order things were clicked", () => {
    const reversed = [...DASHBOARD_CHART_IDS].reverse();
    expect(parseDashboardChartSelection(serializeDashboardChartSelection(reversed))).toEqual([
      ...DASHBOARD_CHART_IDS,
    ]);
  });

  it("has one catalog entry per id, and no more than five figures", () => {
    expect(DASHBOARD_CHARTS.map((chart) => chart.id).sort()).toEqual(
      [...DASHBOARD_CHART_IDS].sort()
    );
    expect(DASHBOARD_CHARTS).toHaveLength(DASHBOARD_CHART_IDS.length);
    expect(DASHBOARD_CHARTS.length).toBeLessThanOrEqual(5);
  });
});
