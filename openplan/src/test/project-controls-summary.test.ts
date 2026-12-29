import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { recordCodeLabel } from "@/lib/projects/project-record-fields";
import { SUBMITTAL_STATUSES_NOT_OURS, submittalDeadline, submittalHolder } from "@/lib/work/deadlines";

/**
 * A submittal's due date is the day the packet must be sent. NOW is March 10;
 * the packet below was due ten days earlier.
 */
function withSubmittal(status: string | null, extra: Array<Record<string, unknown>> = [], packet: Record<string, unknown> = {}) {
  return buildProjectControlsSummary(
    [{ id: "milestone-next", title: "Design review", status: "scheduled", target_date: "2026-03-20" }],
    [
      { id: "packet", title: "Authorization packet", status, due_date: "2026-02-28", submittal_type: "authorization_packet", agency_label: "the state office", ...packet },
      ...extra,
    ] as Parameters<typeof buildProjectControlsSummary>[1],
    [],
    undefined,
    "2026-03-10T00:00:00.000Z"
  );
}

describe("who holds a submittal", () => {
  it("is this agency until the packet is sent, the reviewer after, and nobody once accepted", () => {
    expect(["draft", "internal_review", "revise_and_resubmit"].map(submittalHolder)).toEqual(["ours", "ours", "returned"]);
    expect(submittalHolder("submitted")).toBe("reviewer");
    expect(submittalHolder("accepted")).toBe("closed");
    // The deadline reads filter on exactly the statuses that are not ours.
    expect([...SUBMITTAL_STATUSES_NOT_OURS].sort()).toEqual(["accepted", "revise_and_resubmit", "submitted"]);
  });

  it("takes a due date as a deadline only while the packet has not been sent", () => {
    const due_date = "2026-03-02";
    for (const status of ["draft", "internal_review"]) expect(submittalDeadline({ status, due_date })).toBe(due_date);
    for (const status of ["submitted", "revise_and_resubmit", "accepted"]) expect(submittalDeadline({ status, due_date }), status).toBeNull();
    expect(submittalDeadline({ status: "draft", due_date: null })).toBeNull();
  });

  it("keeps a missing or unknown status with this agency", () => {
    for (const status of [null, undefined, "", "constructor", "a status added later"]) {
      expect(submittalHolder(status), String(status)).toBe("ours");
    }
  });
});

describe("project controls, a sent submittal past its due date", () => {
  it("is not overdue, and stays on the list as with the reviewer", () => {
    const summary = withSubmittal("submitted");

    expect(summary.overdueSubmittalCount).toBe(0);
    expect(summary.attentionSummary.overdueSubmittals).toMatchObject({ count: 0, targetRowId: undefined });
    expect(summary.pendingSubmittalCount).toBe(1);
    expect(summary.nextSubmittal).toBeNull();
    expect(summary.controlHealth).toBe("active");
    expect(summary.recommendedNextAction.label).not.toBe("Recover overdue submittal");

    const item = summary.deadlineSummary.items.find((entry) => entry.kind === "submittal");
    expect(item).toMatchObject({
      title: "Authorization packet",
      label: "With reviewer",
      tone: "info",
      isOverdue: false,
      deadlineAt: "2026-02-28",
      targetRowId: "project-submittal-packet",
    });
    // The label says who holds it and `deadlineAt` carries the date, so the detail repeats neither.
    expect(item?.detail).toBe("Authorization packet for the state office");
    expect(summary.deadlineSummary.overdueCount).toBe(0);
    expect(JSON.stringify(summary).toLowerCase()).not.toContain("on time");
  });

  it("does not stand in front of work this agency still owes", () => {
    const summary = withSubmittal("submitted");

    // The milestone on March 20 is next, though the sent packet's date is earlier.
    expect(summary.deadlineSummary.nextDeadline?.title).toBe("Design review");
    expect(summary.deadlineSummary.items.map((entry) => entry.label)).toEqual(["Milestone due", "With reviewer"]);
    // Overdue, upcoming and with reviewer add up to the total the board shows.
    expect(summary.deadlineSummary).toMatchObject({ totalCount: 2, overdueCount: 0, upcomingCount: 1, withReviewerCount: 1 });
  });

  // Sent on time or early, the packet met its date. Nothing stored says a later
  // date was set as the day to resubmit by, so no returned packet reads as late.
  it.each(["2026-02-28T20:00:00.000Z", "2026-02-20T20:00:00.000Z", null])("keeps a packet sent %s and then returned open, and never overdue", (submitted_at) => {
    const summary = withSubmittal("revise_and_resubmit", [], { submitted_at });
    expect(summary).toMatchObject({ pendingSubmittalCount: 1, overdueSubmittalCount: 0, nextSubmittal: null, controlHealth: "active" });
    expect(summary.attentionSummary.overdueSubmittals).toMatchObject({ count: 0, targetRowId: undefined });
    expect(summary.recommendedNextAction).toMatchObject({ label: "Revise and resubmit", targetRowId: "project-submittal-packet" });
    expect(summary.recommendedNextAction.detail).toBe("Authorization packet was returned for revision. Confirm when to send it again.");
    expect(summary.deadlineSummary).toMatchObject({ totalCount: 1, overdueCount: 0, nextDeadline: { title: "Design review" } });
  });

  it.each(["draft", "internal_review", null])("is overdue to send while its status is %s", (status) => {
    const summary = withSubmittal(status);

    expect(summary.overdueSubmittalCount).toBe(1);
    expect(summary.attentionSummary.overdueSubmittals).toMatchObject({ count: 1, targetRowId: "project-submittal-packet" });
    expect(summary.nextSubmittal?.title).toBe("Authorization packet");
    expect(summary.controlHealth).toBe("attention");
    expect(summary.deadlineSummary.items[0]).toMatchObject({ label: "Submittal overdue", tone: "danger", isOverdue: true });
    expect(summary.deadlineSummary).toMatchObject({ totalCount: 2, overdueCount: 1, upcomingCount: 1, withReviewerCount: 0 });
    expect(summary.recommendedNextAction).toMatchObject({
      label: "Recover overdue submittal",
      detail: "1 submittal is overdue to send. Reconfirm the packet owner and due date.",
      targetRowId: "project-submittal-packet",
    });
  });

  it("names the first packet still to send, not an earlier one already sent", () => {
    const summary = withSubmittal("submitted", [
      { id: "late-draft", title: "Late progress report", status: "draft", due_date: "2026-03-05" },
    ]);

    expect(summary.overdueSubmittalCount).toBe(1);
    expect(summary.attentionSummary.overdueSubmittals.targetRowId).toBe("project-submittal-late-draft");
    expect(summary.nextSubmittal?.title).toBe("Late progress report");
  });
});

describe("a stored record code as a planner reads it", () => {
  it("is sentence case, with the names that are not their own words", () => {
    expect(recordCodeLabel("ps_e")).toBe("PS&E");
    expect(recordCodeLabel("revise_and_resubmit")).toBe("Returned for revision");
    expect(recordCodeLabel("not_started")).toBe("Not started");
    expect(recordCodeLabel("progress_report")).toBe("Progress report");
    expect(recordCodeLabel(null)).toBe("Unknown");
  });

  it("matches the label the record form offers for every value it offers", () => {
    const form = readFileSync("src/components/projects/project-record-composer.tsx", "utf8");
    const options = [...form.matchAll(/<option value="([a-z_]+)">([^<]+)<\/option>/g)];

    expect(options.length).toBeGreaterThan(50);
    for (const [, value, label] of options) {
      expect(recordCodeLabel(value), value).toBe(label.replaceAll("&amp;", "&"));
    }
  });
});

describe("project controls, what a deadline row says", () => {
  const rows = (...args: Parameters<typeof buildProjectControlsSummary>) =>
    buildProjectControlsSummary(...args).deadlineSummary.items.map((item) => [item.title, item.detail]);
  const NOW = "2026-03-10T00:00:00.000Z";

  it("names the phase, type and agency in labels, never a stored code or a raw date", () => {
    const items = [
      ...rows(
        [
          { id: "m1", title: "Programming approval", status: "scheduled", target_date: "2026-09-30", phase_code: "programming" },
          { id: "m2", title: "Plans complete", status: "not_started", target_date: "2026-10-30", phase_code: "ps_e" },
          { id: "m3", title: "Kickoff", status: "scheduled", target_date: "2026-11-30" },
        ],
        [], [], undefined, NOW
      ),
      ...rows(
        [],
        [
          { id: "s1", title: "Plans package", status: "draft", due_date: "2026-12-11", submittal_type: "ps_e", agency_label: "State DOT local projects office" },
          { id: "s2", title: "Quarter 4 report", status: "submitted", due_date: "2027-01-15", submittal_type: "progress_report" },
          { id: "s3", title: "Cover letter", status: "draft", due_date: "2027-02-01", agency_label: "the county" },
        ],
        [{ id: "i1", invoice_number: "7", status: "submitted", due_date: "2026-12-20", submitted_to: "State DOT", amount: 100, net_amount: 100 }],
        undefined, NOW
      ),
    ];

    expect(items).toEqual([
      ["Programming approval", "Programming phase"],
      ["Plans complete", "PS&E phase"],
      ["Kickoff", ""],
      ["Plans package", "PS&E for State DOT local projects office"],
      ["Invoice 7", "Submitted to State DOT"],
      ["Cover letter", "For the county"],
      ["Quarter 4 report", "Progress report"],
    ]);
    expect(JSON.stringify(items)).not.toMatch(/ps_e|progress_report|\d{4}-\d{2}-\d{2}/);
  });
});

describe("project controls summary", () => {
  it("says who a draft invoice is for, and never calls it overdue", () => {
    const invoice = (id: string, status: string, due_date: string) =>
      ({ id, invoice_number: id, status, due_date, submitted_to: "State DOT", amount: 100, net_amount: 100 });
    const summary = buildProjectControlsSummary([], [], [
      invoice("old-draft", "draft", "2026-03-01"),
      invoice("next-draft", "draft", "2026-04-01"),
      invoice("review", "internal_review", "2026-04-02"),
      invoice("sent", "submitted", "2026-04-03"),
    ], undefined, "2026-03-10T12:00:00.000Z");

    expect(summary.deadlineSummary.items.map((item) => [item.title, item.label, item.detail])).toEqual([
      ["Invoice next-draft", "Invoice due", "For State DOT"],
      ["Invoice review", "Invoice due", "For State DOT"],
      ["Invoice sent", "Invoice due", "Submitted to State DOT"],
    ]);
    expect(summary.deadlineSummary.overdueCount).toBe(0);
    expect(summary.invoiceSummary.overdueCount).toBe(0);
    expect(summary.attentionSummary.overdueInvoices.count).toBe(0);
    expect(summary.controlHealth).toBe("active");

    const late = buildProjectControlsSummary([], [], [
      invoice("old-draft", "draft", "2026-03-01"), invoice("late", "submitted", "2026-03-02"),
    ], undefined, "2026-03-10T12:00:00.000Z");
    expect(late.attentionSummary.overdueInvoices).toMatchObject({ count: 1, targetRowId: "project-invoice-late" });
    expect(late.deadlineSummary.items.map((item) => item.label)).toEqual(["Invoice overdue"]);
  });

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
          status: "internal_review",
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
          status: "draft",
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
    expect(buildProjectControlsSummary([], [], []).controlHealth).toBe("stable");
    expect(buildProjectControlsSummary([], [], null).controlHealth).toBe("attention");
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
