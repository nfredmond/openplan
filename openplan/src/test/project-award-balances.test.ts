import { describe, expect, it } from "vitest";
import {
  buildPortfolioFundingSnapshot, portfolioGapNotKnown, portfolioNeedNotSetCount, buildProjectFundingProfileScan, buildProjectFundingSnapshot,
  buildProjectFundingStackSummary, sumLikelyFunding, type FundingAwardLike, type FundingInvoiceLike,
} from "@/lib/projects/funding";
import { getReimbursementActionLabel } from "@/lib/grants/page-helpers";

const awards: FundingAwardLike[] = ["bridge", "path"].map((id) => ({
  id, awarded_amount: "1000.00", spending_status: "active",
}));
const paid: FundingInvoiceLike = { funding_award_id: "bridge", status: "paid", amount: 400, retention_percent: 10 };
const excess: FundingInvoiceLike = { funding_award_id: "path", status: "internal_review", amount: 1200 };
const closed = {
  ...awards[0], spending_status: "fully_spent", closure_basis: "reconciled_with_balance",
  closure_released_amount: "600.00", closed_at: "2026-12-11T22:20:00Z",
};
const settled = { ...paid, retention_percent: 0 };
function summary(invoices: FundingInvoiceLike[], rows = awards) {
  return buildProjectFundingStackSummary(null, rows, [], invoices);
}
function closeout(value: ReturnType<typeof summary> | ReturnType<typeof buildProjectFundingSnapshot>) {
  return buildProjectFundingProfileScan({ summary: value }).lanes.find((lane) => lane.id === "closeout");
}

// Exercise the same two award amounts as the local browser case. The query
// projection, database transaction, and PDF text have separate checks.
describe("award ceilings remain independent in project totals", () => {
  it("distinguishes rejected requests from a project with no request history", () => {
    const result = summary([{ ...settled, status: "rejected" }]);
    expect(result).toMatchObject({ requestedReimbursementAmount: 0, paidReimbursementAmount: 0,
      reimbursementLabel: "No active reimbursement requests" });
    expect(result.reimbursementReason).not.toContain("no linked invoice requests have been recorded");
    expect(summary([]).reimbursementReason).toContain("no linked invoice requests have been recorded");
  });

  it("keeps the next draft visible without erasing payments, rejections or verified closeout", () => {
    const draft = { ...excess, status: "draft", amount: 150 };
    for (const result of [
      summary([settled, draft]),
      summary([{ ...settled, status: "rejected" }, draft]),
      summary([settled, draft], [closed, awards[1]]),
    ]) {
      expect(result.reimbursementStatus).toBe("drafting");
      expect(result.reimbursementReason).toContain("Review the draft requests");
      expect(result.reimbursementReason).not.toContain("none have reached submitted or paid status");
    }
    expect(summary([draft]).reimbursementReason).toContain("none have reached submitted or paid status");
  });

  it("keeps a paid open award beside an imported closure from implying a known project balance", () => {
    const payment = { ...excess, status: "paid", amount: 1000 };
    const imported = { ...closed, closure_basis: "recorded_on_import", closure_released_amount: null };
    const result = summary([settled, payment], [imported, awards[1]]);
    expect(result.paidReimbursementAmount).toBe(1400);
    expect(result.uninvoicedAwardAmount).toBeNaN();
    expect(result.reimbursementStatus).toBe("unknown");
    expect(result.reimbursementLabel).toBe("Closure needs verification");
    expect(result.reimbursementReason).toContain("unverified closure evidence");
    expect(closeout(result)?.status).toBe("unknown");
    const verified = summary([settled, payment], [closed, awards[1]]);
    expect(verified.reimbursementStatus).toBe("paid");
    expect(verified.reimbursementReason).toContain("Paid requests cover each open award ceiling.");
  });

  it("separates gross usage within ceilings, excess, net requests, paid retention and remaining authority", () => {
    const result = summary([paid, excess,
      { ...excess, status: "draft", amount: 38 },
      { ...paid, status: "rejected", amount: 501 },
      { ...excess, funding_award_id: null, amount: 1234 },
    ]);
    expect(result).toMatchObject({
      requestedReimbursementAmount: 1560, paidReimbursementAmount: 360,
      outstandingReimbursementAmount: 1200, uninvoicedAwardAmount: 600,
      grossClaimedAmount: 1600, overClaimedAmount: 200, retentionHeld: 40,
      reimbursementCoverageRatio: 0.7, paidReimbursementCoverageRatio: 0.18,
      reimbursementStatus: "in_review",
    });
    const lane = closeout(result);
    expect(lane?.status).toBe("blocked");
    expect(lane?.detail).toContain("$40.00");
    expect(lane?.detail).toContain("$200.00");
    expect(lane?.nextAction).toContain("retention");
    expect(lane?.amountLabel).not.toBe("not yet paid");
  });

  it("does not let excess payment on one award cover a second award", () => {
    const result = summary([{ ...excess, status: "paid", amount: 2000 }]);
    expect(result.uninvoicedAwardAmount).toBe(1000);
    expect(result.reimbursementCoverageRatio).toBe(0.5);
    expect(result.paidReimbursementCoverageRatio).toBe(0.5);
    expect(result.reimbursementStatus).not.toBe("paid");
    expect(closeout(result)?.status).toBe("blocked");
  });

  it("does not clear closeout with unprocessed drafts or a fully withheld paid claim", () => {
    const result = summary([{ ...paid, amount: 1000, retention_percent: 100 }], [awards[0]]);
    expect(result.retentionHeld).toBe(1000);
    expect(result.uninvoicedAwardAmount).toBe(0);
    expect(result.reimbursementStatus).toBe("partially_paid");
    expect(getReimbursementActionLabel(result.reimbursementStatus, true)).not.toContain("Close");
    expect(closeout(result)?.status).toBe("blocked");
    const draft = summary([{ ...settled, amount: 1000 }, { ...excess, funding_award_id: "bridge", status: "draft", amount: 0 }], [awards[0]]);
    expect(closeout(draft)?.status).not.toBe("ready");
  });

  it("excludes verified releases and classifies the remaining open award independently", () => {
    const result = summary([settled], [closed, awards[1]]);
    expect(result).toMatchObject({
      releasedAmount: 600, uninvoicedAwardAmount: 1000, paidReimbursementAmount: 400,
      reimbursementStatus: "not_started", financiallyClosed: false, reimbursementCoverageRatio: 0.2,
    });
    const done = summary([settled], [closed]);
    expect(done).toMatchObject({ financiallyClosed: true, reimbursementLabel: "Financially closed", uninvoicedAwardAmount: 0 });
    expect(closeout(done)).toMatchObject({ status: "ready", statusLabel: "Financially closed" });
    expect(closeout(done)?.detail).toContain("$600.00");
    expect(closeout(done)?.detail).toContain("The workspace recorded");
    expect(closeout(done)?.detail).not.toContain("The funder released");
    expect(result.reimbursementReason).not.toContain("no linked invoice requests have been recorded");
  });

  it("keeps incomplete and imported closure evidence unassessed", () => {
    for (const item of [{ ...closed, closure_basis: "recorded_on_import" }, { ...closed, closed_at: null }, { ...closed, reopened_at: closed.closed_at }]) {
      const result = summary([settled], [item]);
      expect(result.uninvoicedAwardAmount).toBeNaN();
      expect(result.releasedAmount).toBeNull();
      expect(result.financiallyClosed).toBe(false);
      expect(closeout(result)?.status).toBe("unknown");
    }
  });

  it("refuses to infer award allocation when linkage is missing, mismatched or duplicated", () => {
    for (const result of [
      summary([{ ...paid, funding_award_id: undefined }]),
      summary([{ ...paid, funding_award_id: "unread" }]),
      summary([paid], [awards[0], awards[0]]),
      summary([paid], [{ id: "bridge", awarded_amount: null }]),
    ]) {
      expect(result.uninvoicedAwardAmount).toBeNaN();
      expect(result.reimbursementCoverageRatio).toBeNull();
      expect(result.reimbursementStatus).toBe("unknown");
    }
  });

  it("withholds all new amounts, ratios and closure advice when totals cannot be read", () => {
    for (const result of [
      buildProjectFundingStackSummary(null, [closed], [], [settled], { reimbursementWithheldReason: "Read incomplete" }),
      summary([paid], [{ ...closed, current_handoff_revision_id: "managed" }]),
      summary([{ ...paid, award_handoff_revision_id: "managed" }], [closed]),
    ]) {
      expect(result.grossClaimedAmount).toBeNull();
      expect(result.retentionHeld).toBeNull();
      expect(result.overClaimedAmount).toBeNull();
      expect(result.releasedAmount).toBeNull();
      expect(result.reimbursementCoverageRatio).toBeNull();
      expect(result.financiallyClosed).toBe(false);
    }
  });

  it("keeps the refusal in a newly captured funding snapshot", () => {
    const snapshot = buildProjectFundingSnapshot({ profile: null, awards, invoices: [paid, excess] });
    expect(snapshot.uninvoicedAwardAmount).toBe(600);
    expect(closeout(snapshot)?.status).toBe("blocked");
    expect(closeout(snapshot)?.detail).toContain("$40.00");
  });
});

describe("RTP packet funding when some projects have no funding need set", () => {
  const funded = { profile: { funding_need_amount: 100 }, awards: [{ awarded_amount: 100 }] };
  const short = { profile: { funding_need_amount: 100 }, awards: [] };
  const unset = { profile: null, awards: [] };

  it("does not call the plan covered when a need is missing", () => {
    const packet = buildPortfolioFundingSnapshot({ projects: [funded, unset, unset] });
    expect(packet.label).toBe("Funding needs not set");
    expect(packet.reason).toContain("2 of 3 linked projects have no funding need set");
    expect(portfolioNeedNotSetCount(packet)).toBe(2);
  });

  it("keeps the existing words when every need is known", () => {
    expect(buildPortfolioFundingSnapshot({ projects: [funded, funded] }).label).toBe("All linked projects funded");
    const packet = buildPortfolioFundingSnapshot({ projects: [
      funded,
      { ...short, opportunities: [{ decision_state: "pursue", opportunity_status: "open", expected_award_amount: 100 }] },
    ] });
    expect(packet.label).toBe("Cycle funding covered through pipeline");
    expect(portfolioNeedNotSetCount(packet)).toBe(0);
  });

  it("counts the missing needs beside a known gap", () => {
    const packet = buildPortfolioFundingSnapshot({ projects: [short, unset] });
    expect(packet.gapProjectCount).toBe(1);
    expect(portfolioNeedNotSetCount(packet)).toBe(1);
    expect(packet.reason).toBe("1 of 2 linked projects still show unresolved funding gaps. 1 has no funding need set.");
    expect(buildPortfolioFundingSnapshot({ projects: [short] }).reason).not.toContain("need set");
  });

  it("calls the gap not known only when no project has a need", () => {
    expect(portfolioGapNotKnown(buildPortfolioFundingSnapshot({ projects: [unset, unset] }))).toBe(true);
    for (const projects of [[], [funded, unset], [short, unset]]) {
      expect(portfolioGapNotKnown(buildPortfolioFundingSnapshot({ projects }))).toBe(false);
    }
  });
});

describe("RTP reimbursement totals preserve the evidence behind an award closure", () => {
  it.each([false, true])("keeps the payment but withholds a paid verdict on imported closure, mixed = %s", (mixed) => {
    const imported = { ...closed, closure_basis: "recorded_on_import", closure_released_amount: null };
    const packet = buildPortfolioFundingSnapshot({ projects: [
      { profile: null, awards: [imported], invoices: [settled] },
      ...(mixed ? [{ profile: null, awards: [awards[1]], invoices: [{ ...excess, amount: 200 }] }] : []),
    ] });
    expect(packet.paidReimbursementAmount).toBe(400);
    expect(packet.outstandingReimbursementAmount).toBe(mixed ? 200 : 0);
    expect(packet.uninvoicedAwardAmount).toBeNull();
    expect(packet.reimbursementLabel).toBe("Reimbursement availability unassessed");
    expect(packet.reimbursementReason).toMatch(/verify.*closeout/i);
    expect(packet.reimbursementReason).not.toContain("have been paid");
  });

  it("names verified release separately from the payment", () => {
    const packet = buildPortfolioFundingSnapshot({ projects: [
      { profile: null, awards: [closed], invoices: [settled] },
    ] });
    expect(packet.paidReimbursementAmount).toBe(400);
    expect(packet.uninvoicedAwardAmount).toBe(0);
    expect(packet.reimbursementLabel).toBe("Financially closed");
    expect(packet.reimbursementReason).toContain("exclude released balances");
  });

  it("refuses the no-packets fallback on incompatible award links", () => {
    const packet = buildPortfolioFundingSnapshot({ projects: [
      { profile: null, awards: [awards[1]], invoices: [settled] },
    ] });
    expect(packet.paidReimbursementAmount).toBeNull();
    expect(packet.uninvoicedAwardAmount).toBeNull();
    expect(packet.reimbursementLabel).toBe("Reimbursement availability unassessed");
    expect(packet.reimbursementReason).toMatch(/award links/i);
  });
});

describe("a grant with a recorded award is not also counted as likely money", () => {
  const need = { funding_need_amount: 1_000_000 };
  const pursued = { id: "call-a", decision_state: "pursue", opportunity_status: "upcoming", expected_award_amount: 1_000_000 };
  const award: FundingAwardLike = { id: "award-a", funding_opportunity_id: "call-a", awarded_amount: 500_000 };

  it("shows the gap an award leaves on the call it was recorded for", () => {
    const result = buildProjectFundingStackSummary(need, [award], [pursued]);
    expect(result).toMatchObject({
      committedFundingAmount: 500_000, likelyFundingAmount: 0, totalPotentialFundingAmount: 500_000,
      remainingFundingGap: 500_000, unfundedAfterLikelyAmount: 500_000,
      pursuedOpportunityCount: 0, pipelineStatus: "partially_covered", pipelineLabel: "Gap remains",
    });
    // A report prints this count beside the dollars, so it leaves the won call out too.
    expect(buildProjectFundingSnapshot({ profile: need, awards: [award], opportunities: [pursued] }))
      .toMatchObject({ likelyFundingAmount: 0, unfundedAfterLikelyAmount: 500_000, pursuedOpportunityCount: 0 });
    expect(sumLikelyFunding([pursued], [award]).amount).toBe(0);
  });

  it("still counts a second pursued call that has no award", () => {
    const second = { ...pursued, id: "call-b", expected_award_amount: 300_000 };
    const result = buildProjectFundingStackSummary(need, [award], [pursued, second]);
    expect(result).toMatchObject({
      likelyFundingAmount: 300_000, totalPotentialFundingAmount: 800_000, unfundedAfterLikelyAmount: 200_000,
      pursuedOpportunityCount: 1,
    });
    expect(sumLikelyFunding([pursued, second], [award]).amount).toBe(300_000);
  });

  it("keeps a pursued call when the award names another call or none", () => {
    for (const other of [{ ...award, funding_opportunity_id: "call-z" }, { ...award, funding_opportunity_id: null }]) {
      expect(buildProjectFundingStackSummary(need, [other], [pursued])).toMatchObject({
        likelyFundingAmount: 1_000_000, unfundedAfterLikelyAmount: 0, pipelineStatus: "likely_covered",
      });
    }
  });

  it("keeps the earlier total for a reader that loads no call id, instead of dropping calls it cannot match", () => {
    const unidentified = { ...pursued, id: undefined };
    expect(buildProjectFundingStackSummary(need, [award], [unidentified]).likelyFundingAmount).toBe(1_000_000);
  });
});
