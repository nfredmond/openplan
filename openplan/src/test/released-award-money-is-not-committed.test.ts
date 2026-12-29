import { buildFundingPostureDriftItem } from "@/app/(app)/reports/[reportId]/_components/_funding-drift";
import { describe, expect, it } from "vitest";
import { awardDrawdown, awardDrawdownTotals, awardedFigure, type AwardInvoiceRow, type FundingAwardRow } from "@/lib/dashboard/chart-series";
import type { ChartReadOutcome } from "@/lib/dashboard/insights";
import { planAwardAmounts } from "@/lib/grants/award-currency";
import { comparableAwardFunding, comparableFundingText, readComparableFunding } from "@/lib/grants/award-handoff";
import {
  buildPortfolioFundingSnapshot, buildProjectFundingProfileScan, buildProjectFundingSnapshot, buildProjectFundingStackSummary, type FundingAwardLike,
} from "@/lib/projects/funding";
import { describeFundingSnapshot, parseStoredFundingSnapshot } from "@/lib/reports/catalog";
import { readSavedPortfolioFunding } from "@/lib/reports/rtp-packet-plan";

const profile = { funding_need_amount: "1700000.75", local_match_need_amount: 0 };
const open: FundingAwardLike = { id: "open", awarded_amount: "1000000.00", match_amount: 0, spending_status: "active" };
/** Closed with its whole $100,000.00 ceiling half unspent. */
const released: FundingAwardLike = {
  id: "closed", awarded_amount: "100000.00", match_amount: 0, spending_status: "fully_spent", closure_basis: "reconciled_with_balance",
  closure_released_amount: "50000.00", closed_at: "2026-12-20T17:00:00Z", reopened_at: null,
};
const invoices = [{ id: "i", funding_award_id: "closed", status: "paid", amount: 50000, retention_percent: 0, retention_amount: 0 }];
const revision = "20000000-0000-4000-8000-000000000001";
const saved = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("money given back to the funder at close-out is not committed funding", () => {
  it("comes off the project's committed total and opens the gap by the same amount", () => {
    const summary = buildProjectFundingStackSummary(profile, [open, released], [], invoices);
    expect(summary).toMatchObject({ committedFundingAmount: 1050000, committedReleasedAmount: 50000, remainingFundingGap: 650000.75, unfundedAfterLikelyAmount: 650000.75 });
    expect(buildProjectFundingProfileScan({ summary }).lanes[0].detail).toContain("$1,050,000 committed ($50,000.00 released at closeout)");
    // Use of the ceilings is still measured against the ceilings.
    expect(summary.reimbursementCoverageRatio).toBeCloseTo(50000 / 1100000);
  });

  it("gives exactly the numbers of today when no award has a release", () => {
    const earned = { ...released, closure_basis: "earned_coverage", closure_released_amount: null };
    const reopened = { ...released, spending_status: "active", closure_basis: null, closure_released_amount: null, reopened_at: "2026-12-21T17:00:00Z" };
    const imported = { ...released, closure_basis: "recorded_on_import", closure_released_amount: null };
    for (const award of [earned, reopened, imported, { ...open, id: "second", awarded_amount: "100000.00" }]) {
      const snapshot = buildProjectFundingSnapshot({ profile, awards: [open, award], invoices });
      expect(snapshot).toMatchObject({ committedFundingAmount: 1100000, remainingFundingGap: 600000.75, unfundedAfterLikelyAmount: 600000.75, totalPotentialFundingAmount: 1100000 });
      expect(snapshot).not.toHaveProperty("committedReleasedAmount");
      expect(describeFundingSnapshot(snapshot)?.headline).toBe("2 awards · $1,100,000 committed · $600,000.75 uncovered, not counting local match");
    }
  });

  it("still says awards are recorded when the only one was given back whole", () => {
    const summary = buildProjectFundingStackSummary(null, [{ ...released, closure_released_amount: "100000.00" }], [], []);
    expect(summary).toMatchObject({ committedFundingAmount: 0, committedReleasedAmount: 100000, label: "Awards recorded", pipelineLabel: "Funding pipeline logged", reimbursementLabel: "Financially closed" });
  });

  it("carries the release through a saved report, a plan and their files", () => {
    const snapshot = buildProjectFundingSnapshot({ profile, awards: [open, released], invoices });
    const stored = parseStoredFundingSnapshot(saved({ sourceContext: { projectFundingSnapshot: snapshot } }));
    expect(stored).toMatchObject({ committedFundingAmount: 1050000, committedReleasedAmount: 50000 });
    expect(describeFundingSnapshot(stored)?.headline).toContain("$1,050,000 committed ($50,000.00 released at closeout)");
    const plan = buildPortfolioFundingSnapshot({ projects: [{ profile, awards: [released], invoices }, { profile, awards: [open] }] });
    expect(readSavedPortfolioFunding(saved(plan))).toMatchObject({ committedFundingAmount: 1050000, committedReleasedAmount: 50000 });
    // A file saved before this keeps the total it was saved with.
    const older = { ...snapshot, committedFundingAmount: 1100000 };
    delete older.committedReleasedAmount;
    expect(parseStoredFundingSnapshot(saved({ sourceContext: { projectFundingSnapshot: older } }))).toMatchObject({ committedFundingAmount: 1100000 });
  });

  it("uses the effective limit after an amendment, without claiming the initial award was that large", () => {
    const issued = { ...open, id: "10000000-0000-4000-8000-000000000001", awarded_amount: "100.00", currency_code: "USD", latest_handoff_revision_id: revision, current_handoff_revision_id: revision };
    const closed = { ...released, awarded_amount: "100.00", closure_released_amount: "50.00" };
    const previous = saved(comparableAwardFunding([issued, closed]));
    const amended = "20000000-0000-4000-8000-000000000002";
    const effective = comparableAwardFunding([{ ...issued, awarded_amount: "150.00", latest_handoff_revision_id: amended, current_handoff_revision_id: amended }, closed]);
    expect(planAwardAmounts(effective)).toContain("$200 committed");
    expect(planAwardAmounts(effective)).toContain("$250 in recorded award limits before releases");
    expect(planAwardAmounts(effective)).not.toMatch(/originally awarded/i);
    expect(planAwardAmounts(previous)).toContain("$150 committed");
    expect(readComparableFunding(previous)).toEqual(previous);
  });

  it("comes off totals kept by currency beside awards with terms", () => {
    const managed: FundingAwardLike = { ...open, id: "10000000-0000-4000-8000-000000000001", awarded_amount: "200.00", match_amount: "20.00", currency_code: "USD", latest_handoff_revision_id: revision, current_handoff_revision_id: revision };
    const facts = comparableAwardFunding([managed, released]);
    expect(facts).toMatchObject({ state: "exact", ceiling: 50200, released: [{ amount: 50000, currency: "USD" }] });
    expect(facts.amountMeaning).toBe("committed_after_release");
    expect(planAwardAmounts(facts)).toContain("$50,200 committed");
    expect(planAwardAmounts(facts)).toContain("$100,200 in recorded award limits before releases");
    expect(planAwardAmounts(facts)).toContain("$50,000.00 released at closeout.");
    expect(comparableFundingText(facts)).toBe("50200 USD; $50,000.00 released at closeout");
    expect(readComparableFunding(saved(facts))).toEqual(facts);
    expect(comparableAwardFunding([managed, { ...released, closure_basis: "earned_coverage", closure_released_amount: null }])).not.toHaveProperty("released");
  });

  it.each(["USD", "CAD"])("compares the same managed %s and closed legacy rows without relying on timestamps", currency_code => {
    const managed = { ...open, id: "10000000-0000-4000-8000-000000000001", awarded_amount: "200.00",
      currency_code, latest_handoff_revision_id: revision, current_handoff_revision_id: revision };
    const snapshot = (award: FundingAwardLike) => buildProjectFundingSnapshot({ profile, awards: [managed, award], invoices });
    const live = snapshot(released);
    // Before releases were deducted, the same closed award contributed its whole ceiling.
    const original = { ...live, comparableFunding: comparableAwardFunding([managed, { ...released, closure_released_amount: null }]) };
    const stored = parseStoredFundingSnapshot(saved({ sourceContext: { projectFundingSnapshot: original } }))!;
    const before = saved(stored);
    expect(stored.committedFundingAmount).toBeNull();
    expect(live.committedFundingAmount).toBeNull();
    expect(stored.latestSourceUpdatedAt).toBe(live.latestSourceUpdatedAt);
    const drift = buildFundingPostureDriftItem(stored, live, null);
    expect(drift?.status).toBe("updated");
    expect(drift?.detail).toContain(currency_code === "USD" ? "Committed: $100,200 to $50,200" : "CA$200");
    expect(drift?.detail).toContain("$50,000.00 released at closeout");
    const corrected = parseStoredFundingSnapshot(saved({ sourceContext: { projectFundingSnapshot: live } }))!;
    expect(buildFundingPostureDriftItem(corrected, live, null)?.status).toBe("unchanged");
    const reopened = snapshot({ ...released, closure_basis: null, closure_released_amount: null,
      spending_status: "active", reopened_at: "2026-12-21T17:00:00Z" });
    const reversal = buildFundingPostureDriftItem(corrected, reopened, null);
    expect(reversal?.detail).toContain("Committed:");
    expect(reversal?.detail).toContain(currency_code === "USD" ? "$100,200" : "$100,000");
    expect(stored).toEqual(before);
  });

  it("comes off the dashboard's awarded figure and its chart", () => {
    const read = <T,>(rows: T[]) => ({ rows, failed: false, pending: false, truncated: false, error: null }) as unknown as ChartReadOutcome<T>;
    const awards = (row: FundingAwardLike) => read([open, row] as FundingAwardRow[]);
    const drawn = read(invoices as AwardInvoiceRow[]);
    expect(awardedFigure(awardDrawdownTotals(awards(released), drawn)!)).toEqual({ value: "$1,050,000", qualifier: "5% drawn. $50,000.00 released at closeout" });
    expect(JSON.stringify(awardDrawdown(awards(released), drawn))).toContain("$50,000 drawn against $50,000 authorized (100%)");
    expect(awardedFigure(awardDrawdownTotals(awards({ ...released, closure_basis: "earned_coverage", closure_released_amount: null }), drawn)!).value).toBe("$1,100,000");
    const whole = JSON.stringify(awardDrawdown(awards({ ...released, closure_released_amount: "100000.00" }), read<AwardInvoiceRow>([])));
    const allReleased = read([{ ...released, closure_released_amount: "100000.00" }] as FundingAwardRow[]);
    expect(awardedFigure(awardDrawdownTotals(allReleased, read<AwardInvoiceRow>([]))!)).toEqual({
      value: "$0", qualifier: "$100,000.00 released at closeout",
    });
    expect(whole).not.toContain("records no amount");
    expect(whole).toContain("$100,000.00 released at closeout.");
  });
});
