import { describe, expect, it } from "vitest";
import { buildProjectControlsSummary } from "@/lib/projects/controls";

describe("project controls summary", () => {
  it("flags attention when milestones, submittals, or invoices are overdue", () => {
    const summary = buildProjectControlsSummary(
      [
        {
          title: "Authorization checklist packet",
          status: "scheduled",
          target_date: "2026-03-05",
          phase_code: "initiation",
        },
        {
          title: "Council workshop complete",
          status: "complete",
          target_date: "2026-03-01",
          actual_date: "2026-03-01",
        },
      ],
      [
        {
          title: "Invoice backup packet",
          status: "submitted",
          due_date: "2026-03-08",
          submittal_type: "invoice_backup",
        },
      ],
      [
        {
          status: "submitted",
          amount: 5000,
          retention_percent: 5,
          due_date: "2026-03-07",
        },
      ],
      undefined,
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.controlHealth).toBe("attention");
    expect(summary.milestoneCount).toBe(2);
    expect(summary.completedMilestoneCount).toBe(1);
    expect(summary.overdueMilestoneCount).toBe(1);
    expect(summary.pendingSubmittalCount).toBe(1);
    expect(summary.overdueSubmittalCount).toBe(1);
    expect(summary.nextMilestone?.title).toBe("Authorization checklist packet");
    expect(summary.nextSubmittal?.title).toBe("Invoice backup packet");
    expect(summary.invoiceSummary.outstandingNetAmount).toBe(4750);
    expect(summary.invoiceSummary.overdueCount).toBe(1);
  });

  it("returns stable when everything is complete and paid", () => {
    const summary = buildProjectControlsSummary(
      [
        {
          title: "Construction closeout",
          status: "complete",
          target_date: "2026-03-01",
        },
      ],
      [
        {
          title: "Final reimbursement package",
          status: "accepted",
          due_date: "2026-03-01",
        },
      ],
      [
        {
          status: "paid",
          amount: 2500,
          retention_percent: 0,
          due_date: "2026-03-01",
        },
      ],
      undefined,
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.controlHealth).toBe("stable");
    expect(summary.pendingSubmittalCount).toBe(0);
    expect(summary.invoiceSummary.paidNetAmount).toBe(2500);
  });

  it("treats report packet attention as control-room attention", () => {
    const summary = buildProjectControlsSummary(
      [],
      [],
      [],
      {
        refreshRecommendedCount: 1,
        noPacketCount: 0,
        comparisonBackedCount: 1,
        recommendedReportId: "report-123",
        recommendedReportTitle: "Board packet",
      },
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.controlHealth).toBe("attention");
    expect(summary.attentionSummary.reportPackets.count).toBe(1);
    expect(summary.recommendedNextAction.label).toBe("Refresh comparison-backed packet");
    expect(summary.recommendedNextAction.targetId).toBe("project-reporting");
    expect(summary.recommendedNextAction.targetRowId).toBe("project-report-report-123");
  });

  it("treats governance-only report holds as control-room attention", () => {
    const summary = buildProjectControlsSummary(
      [],
      [],
      [],
      {
        refreshRecommendedCount: 0,
        noPacketCount: 0,
        governanceHoldCount: 1,
        comparisonBackedCount: 0,
        recommendedReportId: "report-held",
        recommendedReportTitle: "Council packet",
      },
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.controlHealth).toBe("attention");
    expect(summary.attentionSummary.reportPackets.count).toBe(1);
    expect(summary.recommendedNextAction.label).toBe("Review report governance hold");
    expect(summary.recommendedNextAction.detail).toContain("blocked governance gate");
    expect(summary.recommendedNextAction.detail).toContain("Council packet is the first report to review");
    expect(summary.recommendedNextAction.targetId).toBe("project-reporting");
    expect(summary.recommendedNextAction.targetRowId).toBe("project-report-report-held");
  });

  it("uses the unique report attention count when packet refresh and governance hold overlap", () => {
    const summary = buildProjectControlsSummary(
      [],
      [],
      [],
      {
        attentionCount: 1,
        refreshRecommendedCount: 1,
        noPacketCount: 0,
        governanceHoldCount: 1,
        comparisonBackedCount: 0,
        recommendedReportId: "report-overlap",
        recommendedReportTitle: "Held stale packet",
      },
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.controlHealth).toBe("attention");
    expect(summary.attentionSummary.reportPackets.count).toBe(1);
    expect(summary.recommendedNextAction.label).toBe("Refresh report packet");
    expect(summary.recommendedNextAction.targetRowId).toBe("project-report-report-overlap");
  });

  it("deep-links attention and next-action controls to the first concrete blocked or overdue row", () => {
    const summary = buildProjectControlsSummary(
      [
        {
          id: "milestone-blocked",
          title: "Blocked right-of-way clearance",
          status: "blocked",
          target_date: "2026-03-15",
        },
        {
          id: "milestone-overdue",
          title: "Late environmental checkpoint",
          status: "scheduled",
          target_date: "2026-03-01",
        },
      ],
      [
        {
          id: "submittal-overdue",
          title: "Late invoice backup",
          status: "submitted",
          due_date: "2026-03-02",
        },
      ],
      [
        {
          id: "invoice-overdue",
          status: "submitted",
          amount: 1200,
          due_date: "2026-03-03",
        },
      ],
      undefined,
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.recommendedNextAction.label).toBe("Resolve blocked milestone");
    expect(summary.recommendedNextAction.targetRowId).toBe("project-milestone-milestone-blocked");
    expect(summary.attentionSummary.blockedMilestones.targetRowId).toBe("project-milestone-milestone-blocked");
    expect(summary.attentionSummary.overdueMilestones.targetRowId).toBe("project-milestone-milestone-overdue");
    expect(summary.attentionSummary.overdueSubmittals.targetRowId).toBe("project-submittal-submittal-overdue");
    expect(summary.attentionSummary.overdueInvoices.targetRowId).toBe("project-invoice-invoice-overdue");
  });

  it("caveats comparison-backed report context as planning support", () => {
    const summary = buildProjectControlsSummary(
      [],
      [],
      [],
      {
        refreshRecommendedCount: 0,
        noPacketCount: 0,
        comparisonBackedCount: 1,
        recommendedReportId: "report-456",
        recommendedReportTitle: "Grant framing packet",
      },
      "2026-03-10T00:00:00.000Z"
    );

    expect(summary.controlHealth).toBe("active");
    expect(summary.recommendedNextAction.label).toBe("Review comparison-backed packet");
    expect(summary.recommendedNextAction.detail).toContain(
      "saved comparison context that can support grant planning language or prioritization framing"
    );
    expect(summary.recommendedNextAction.detail).toContain(
      "not proof of award likelihood or a replacement for funding-source review"
    );
  });
});


describe("shared report advice controls", () => {
  it("reviews unassessed evidence before comparison reuse", () => {
    const summary = buildProjectControlsSummary([], [], [], { unassessedCount: 1, comparisonBackedCount: 1,
      reviewedReportCount: 4, recommendedReportId: "unknown", recommendedReportTitle: "Unassessed packet" });
    expect(summary.controlHealth).toBe("attention");
    expect(summary.attentionSummary.reportPackets.count).toBe(1);
    expect(summary.attentionSummary.reportPackets.detail).toContain("Among the 4 most recent reports, review flagged evidence");
    expect(summary.recommendedNextAction).toMatchObject({ label: "Review report evidence", targetId: "project-reporting", targetRowId: "project-report-unknown" });
    expect(summary.recommendedNextAction.detail).toContain("Among the 4 most recent reports, 1 report has unassessed evidence");
    expect(summary.recommendedNextAction.detail).toContain("before deciding whether");
  });

  it("keeps unavailable reports in attention without fabricating packet counts", () => {
    const summary = buildProjectControlsSummary([], [], [], { readState: "unreadable" });
    expect(summary.controlHealth).toBe("attention");
    expect(summary.attentionSummary.reportPackets.count).toBe(0);
    expect(summary.recommendedNextAction.label).toBe("Retry the report check");
  });

  it.each(["unreadable", "schema_pending"] as const)("retries %s reports before prescribing packet work or reuse", (readState) => {
    const summary = buildProjectControlsSummary([], [], [], { readState, comparisonBackedCount: 1, refreshRecommendedCount: 1 });
    expect(summary.controlHealth).toBe("attention");
    expect(summary.recommendedNextAction.label).toBe(readState === "unreadable" ? "Retry the report check" : "Check report setup");
    expect(summary.recommendedNextAction.targetId).toBe("project-reporting");
    expect(summary.recommendedNextAction.targetRowId).toBeUndefined();
    expect(summary.recommendedNextAction.detail).toContain(readState === "unreadable" ? "could not be read" : "setup is pending");
  });
});


describe("report review scope wording", () => {
  it.each([
    { reviewedReportCount: undefined, prefix: "", attentionDetail: "review flagged evidence, freshness, missing packets and governance holds before delivery review." },
    { reviewedReportCount: 0, prefix: "No recent reports were reviewed. ", attentionDetail: "No recent reports were reviewed for evidence, freshness, missing packets or governance holds before delivery review." },
    { reviewedReportCount: 1, prefix: "In the most recent report, ", attentionDetail: "In the most recent report, review flagged evidence, freshness, missing packets and governance holds before delivery review." },
    { reviewedReportCount: 4, prefix: "Among the 4 most recent reports, ", attentionDetail: "Among the 4 most recent reports, review flagged evidence, freshness, missing packets and governance holds before delivery review." },
  ])("labels control report scope for $reviewedReportCount reviewed reports", ({ reviewedReportCount, prefix, attentionDetail }) => {
    const summary = buildProjectControlsSummary([], [], [], { reviewedReportCount, unassessedCount: 1,
      recommendedReportId: "unknown", comparisonBackedCount: 1 });
    expect(summary.attentionSummary.reportPackets).toMatchObject({ count: 1, detail: attentionDetail });
    expect(summary.recommendedNextAction.detail).toBe(`${prefix}1 report has unassessed evidence. Review unavailable sources or missing baselines before deciding whether to regenerate or reuse the packet.`);
    expect(summary.recommendedNextAction).toMatchObject({ label: "Review report evidence", targetId: "project-reporting", targetRowId: "project-report-unknown" });
    expect(summary.controlHealth).toBe("attention");
  });

  it.each([
    { counts: { refreshRecommendedCount: 1 }, label: "Refresh report packet", sentence: "1 report packet needs regeneration." },
    { counts: { noPacketCount: 1 }, label: "Generate first report packet", sentence: "1 report record is missing a packet artifact." },
    { counts: { governanceHoldCount: 1 }, label: "Review report governance hold", sentence: "1 report packet has a blocked governance gate in the latest evidence snapshot." },
    { counts: { comparisonBackedCount: 1 }, label: "Review comparison-backed packet", sentence: "1 report carries saved comparison context that can support grant planning language or prioritization framing." },
  ])("keeps singular control advice scoped for $label", ({ counts, label, sentence }) => {
    const summary = buildProjectControlsSummary([], [], [], { ...counts, reviewedReportCount: 1, recommendedReportId: "report-one" });
    expect(summary.recommendedNextAction).toMatchObject({ label, targetId: "project-reporting", targetRowId: "project-report-report-one" });
    expect(summary.recommendedNextAction.detail).toContain(`In the most recent report, ${sentence}`);
  });
});
