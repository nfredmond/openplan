import * as deliveryControls from "@/components/reports/report-deliveries";
import { render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === "string" ? href : "#"} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/reports/report-detail-controls", () => ({
  ReportDetailControls: (props: { evidenceChainApplies?: boolean }) => (
    <div data-testid="report-detail-controls" data-evidence-chain-applies={String(props.evidenceChainApplies)} />
  ),
}));

vi.mock("@/components/reports/rtp-report-section-controls", () => ({
  RtpReportSectionControls: () => <div data-testid="rtp-report-section-controls" />,
}));

import { RtpReportDetail } from "@/components/reports/rtp-report-detail";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { summarizeRtpFundingProfileScanReadiness } from "@/lib/rtp/export-input";
import { compareRtpPacketWithPlan, type RtpLivePlan } from "@/lib/reports/rtp-packet-plan";
import { buildRtpPublicReviewSummary, planReviewNow } from "@/lib/rtp/catalog";

const CURRENT = { label: PACKET_FRESHNESS_LABELS.CURRENT, tone: "success" as const, detail: "The chapters, costs, projects, dates and counts this packet printed have not changed." };
const OUT_OF_DATE = { label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning" as const, detail: "Changed since this packet was made: Project funding." };

/** The plan as it is now, for a packet made before plan records were kept. */
function livePlan(overrides: Partial<RtpLivePlan>): RtpLivePlan {
  return {
    rows: { plan: [], chapters: [], periods: [], financialLines: [], projects: [], campaigns: [] },
    sectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"], preset: null, readiness: null, workflow: null,
    publicReview: null, reviewNow: null, campaignCounts: null, comments: null, funding: null, ...overrides,
  };
}

const OPEN_REVIEW = { label: "Public review open", detail: "No closing date is set.", tone: "info" as const, actionItems: ["Collect and approve comments."] };

function buildFundingSnapshot(overrides: Partial<NonNullable<Parameters<typeof RtpReportDetail>[0]["currentContext"]["fundingSnapshot"]>>) {
  return {
    capturedAt: null,
    latestSourceUpdatedAt: null,
    linkedProjectCount: 3,
    trackedProjectCount: 3,
    fundedProjectCount: 1,
    likelyCoveredProjectCount: 0,
    gapProjectCount: 0,
    committedFundingAmount: 500000,
    likelyFundingAmount: 0,
    totalPotentialFundingAmount: 500000,
    unfundedAfterLikelyAmount: 0,
    paidReimbursementAmount: 0,
    outstandingReimbursementAmount: 0,
    uninvoicedAwardAmount: 0,
    awardRiskCount: 0,
    label: "Funded",
    reason: "Committed awards meet the need.",
    reimbursementLabel: "Awarded dollars reimbursed",
    reimbursementReason: "All award-linked invoices are paid.",
    ...overrides,
  };
}

describe("RtpReportDetail", () => {
  it("does not describe unassessed project coverage as ready", () => {
    expect(summarizeRtpFundingProfileScanReadiness([{ scan: { status: "unknown", label: "", nextAction: "" } }],
      { modelingEvidenceCount: 1, engagementReadyForHandoffCount: 1, enabledSectionCount: 1 }))
      .toMatchObject({ status: "attention", readyProjectScanCount: 0, attentionProjectScanCount: 1 });
  });

  it("checks known requirements, targets and record times even with unavailable contributions", () => {
    const match = { recordedMatchRequirement: 50000, localMatchNeedAmount: 50000, committedMatchAmount: 30000,
      remainingMatchGap: 20000, latestFundingRecordAt: "2026-01-01" };
    const compare = (change: Partial<typeof match>) => compareRtpPacketWithPlan({
      metadata: { sourceContext: { enabledSectionKeys: ["portfolio_posture"], rtpFundingProfileScans: [{ projectId: "p", match }] } },
      generatedAt: null, live: livePlan({ matchByProject: new Map([["p", { ...match, ...change,
        committedMatchAmount: null, remainingMatchGap: null }]]) }),
    });
    expect(compare({}).changedLabels).not.toContain("Match requirements");
    for (const change of [{ recordedMatchRequirement: 80000 }, { localMatchNeedAmount: 0 }, { latestFundingRecordAt: "2026-02-01" }]) {
      const result = compare(change);
      expect(result.unchecked).toContain("Match contributions");
      expect(result.changedLabels).toContain(change.latestFundingRecordAt ? "Funding records" : "Match requirements");
      expect(result.changedLabels).not.toContain("Match contributions");
    }
  });

  it("only infers a change beyond a previous combined timestamp and preserves its ambiguous zero", () => {
    const match = { recordedMatchRequirement: 1000, committedMatchAmount: 1000, remainingMatchGap: 0, localMatchNeedAmount: 0 };
    const compare = (latestFundingRecordAt: string) => compareRtpPacketWithPlan({
      metadata: { sourceContext: { enabledSectionKeys: ["portfolio_posture"], rtpFundingProfileScans: [
        { projectId: "p", latestFundingSourceUpdatedAt: "2026-02-01", match },
      ] } },
      generatedAt: null, live: livePlan({ matchByProject: new Map([["p", { ...match, latestFundingRecordAt,
        awardMatches: [{ id: "a", required: 1000, confirmed: 1000, posture: "secured" }],
        remainingMatchGap: null, localMatchNeedAmount: null }]]) }),
    }).changedLabels;
    for (const label of ["Funding records", "Match requirements", "Match contributions"]) {
      expect(compare("2026-01-01")).not.toContain(label);
    }
    expect(compare("2026-03-01")).toContain("Funding records");
  });

  it("compares retained match inputs without reinterpreting earlier packet scans", () => {
    const match = { recordedMatchRequirement: 50000, localMatchNeedAmount: 50000, committedMatchAmount: 30000, remainingMatchGap: 20000 };
    const compare = (saved?: typeof match, available = true) => compareRtpPacketWithPlan({
      metadata: { sourceContext: { enabledSectionKeys: ["portfolio_posture"], rtpFundingProfileScans: [{ projectId: "p", match: saved }] } },
      generatedAt: null, live: livePlan({ matchByProject: available ? new Map([["p", match]]) : undefined }),
    });
    expect(compare().changedLabels).not.toContain("Match contributions");
    expect(compare(match).changedLabels).not.toContain("Match contributions");
    expect(compare({ ...match, remainingMatchGap: 0, committedMatchAmount: 50000 }).changedLabels).toContain("Match contributions");
    expect(compare(match, false).unchecked).toContain("Match contributions");
  });

  it.each([
    ["public_review", "2026-04-01", true, "Set the campaign to Active when review opens"],
    ["draft", "2026-04-01", false, "Link a campaign to this plan"],
    ["draft", "2026-05-15", false, "Start public review when you are ready to take comments"],
    ["draft", "2026-06-02", false, "Review the packet for release"],
    ["draft", "2026-06-02", true, "Review the packet for release"],
    ["draft", "2026-05-15", true, "Review 1 waiting public comment before finalizing the packet", "waiting"],
    ["draft", "2026-06-02", true, "Review 1 waiting public comment before finalizing the packet", "waiting"],
    ["draft", "2026-06-02", false, "Check the waiting comments before finalizing the packet", "unreadable"],
    ["draft", "2026-06-02", true, "Review the packet for release", "cleared"],
    ["draft", "2026-06-02", true, "Review 1 waiting public comment before finalizing the packet", "new waiting"],
    ["draft", "2026-06-02", false, "Check the waiting comments before finalizing the packet", "new unreadable"],
    ["draft", "2026-06-02", true, "Review the packet for release", "new cleared"],
  ] as const)("shows the current %s task on %s with counts read %s (%s)", (status, day, counted, task, moderation?: string) => {
    const plan = { status, public_review_open_at: "2026-05-01T00:00:00Z", public_review_close_at: "2026-06-01T00:00:00Z" };
    const campaigns = moderation ? [{ status: "active" }] : status === "draft" ? [] : [{ status: "draft" }];
    const flagged = moderation?.endsWith("waiting") ? 1 : 0;
    const reviewNow = planReviewNow(plan, { calendar: null, campaigns, now: new Date(day) });
    const publicReview = !counted ? null : buildRtpPublicReviewSummary({
      status: plan.status, publicReviewOpenAt: plan.public_review_open_at, publicReviewCloseAt: plan.public_review_close_at,
      cycleLevelCampaignCount: campaigns.length, chapterCampaignCount: 0, reviewNow, packets: { examined: true, recordCount: 1, generatedCount: 1 },
      waitingCommentCount: flagged, approvedCommentCount: 0, readyCommentCount: 0,
    });
    render(
      <RtpReportDetail
        calendar={null}
        report={{ id: "report-1", title: "Synthetic packet", report_type: "board_packet", status: "generated", summary: null, latest_artifact_kind: "html",
          generated_at: "2026-03-28T18:00:00.000Z", updated_at: "2026-03-28T18:00:00.000Z", rtp_basis_stale: false, rtp_basis_stale_reason: null,
          rtp_basis_stale_run_id: null, rtp_basis_stale_marked_at: null }}
        workspace={{ id: "workspace-1", name: "OpenPlan QA", slug: "openplan-qa" }}
        cycle={{ id: "cycle-1", title: "2027 RTP", status, summary: null, geography_label: null, horizon_start_year: 2027,
          horizon_end_year: 2050, updated_at: "2026-03-28T17:30:00.000Z" }}
        sections={[]}
        artifacts={[{ id: "artifact-1", artifact_kind: "html", generated_at: "2026-03-28T18:00:00.000Z", metadata_json: { sourceContext: { engagementFlaggedCommentCount: moderation && !moderation.startsWith("new ") ? 1 : 0 } } }]}
        comparisonDigest={null}
        latestHtml={null}
        packetFreshness={CURRENT}
        planChanges={null}
        generationContext={{
          generatedAt: "2026-03-28T18:00:00.000Z", enabledSectionKeys: [], readinessLabel: null, readinessReason: null,
          workflowLabel: "Public review active", workflowDetail: "This plan is in public review.", chapterCount: 0, chapterCompleteCount: 0,
          chapterReadyForReviewCount: 0, linkedProjectCount: 0, engagementCampaignCount: campaigns.length, presetLabel: null, presetStatusLabel: null,
          presetDetail: null, fundingSnapshot: null, publicReviewLabel: "Public review not set up", publicReviewDetail: "Link a campaign to this plan.", publicReviewTone: "warning",
        }}
        currentContext={{ enabledSectionKeys: [], cycleUpdatedAt: "2026-03-28T17:30:00.000Z", presetLabel: null, presetStatusLabel: null, presetDetail: null,
          fundingSnapshot: null, reviewNow, publicReview, campaignCounts: { wholePlan: campaigns.length, oneChapter: 0 }, comments: counted ? { pending: 0, flagged, ready: 0 } : null }}
      />
    );
    // The page header and the review card carry the same status.
    if (day === "2026-04-01") expect(reviewNow.label).toMatch(/^Public review opens /);
    if (day === "2026-06-02") expect(document.body).not.toHaveTextContent(/Link a campaign/i);
    expect(screen.getAllByText(moderation?.endsWith("unreadable") ? "Check pending comments" : reviewNow.label).length).toBeGreaterThanOrEqual(2);
    expect(document.body.textContent?.match(/Next step: [^.]*\./g)).toEqual(["Next step: " + task + "."]);
    expect(document.body).not.toHaveTextContent(/Comments still under review|Close pending comment review|Public review active|in public review\.|No comments ready/);
  });

  it("compares ready comments only for packets made with the current counting rule", () => {
    const sectionKeys = ["engagement_posture"];
    const compare = (planRecord?: unknown, pending = 0) => compareRtpPacketWithPlan({
      metadata: { sourceContext: {
        enabledSectionKeys: sectionKeys, planRecord, engagementReadyCommentCount: 0, engagementPendingCommentCount: pending,
      } },
      generatedAt: "2026-03-28T18:00:00.000Z",
      live: livePlan({ sectionKeys, comments: { pending: 0, flagged: 0, approved: 1, ready: 1 } }),
    });
    for (const record of [undefined, null, { schema: "unknown" }]) {
      expect(compare(record).changedLabels).toEqual([]);
      expect(compare(record).unchecked).toContain("Ready comments");
      expect(compare(record, 1).changedLabels).toEqual(["Pending comments"]);
    }
    for (const schema of ["openplan.rtp-packet-plan.v1", "openplan.rtp-packet-plan.v2"]) {
      const result = compare({ schema, words: "previous wording" });
      expect(result.changedLabels).toEqual([]);
      expect(result.unchecked).toContain("Ready comments");
    }
  });

  it.each([{}, { canWrite: false }, { canWrite: true }, { canWrite: false, permissionsUnavailable: true }])(
    "isolates packet HTML and prefers the latest artifact timestamp for freshness with permissions %j", async (permissions) => {
    const editor = vi.spyOn(deliveryControls, "FileDeliveries");
    const history = vi.spyOn(deliveryControls, "DeliveryHistory");
    const deliveries = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ userId: "editor", workspaceId: "workspace-1", rows: [] }));
    const html = "<style>.grid { grid-template-columns: repeat(2, 1fr); }</style><p>Synthetic packet preview</p><script>window.packetScriptRan = true</script>";
    render(
      <RtpReportDetail
        calendar={null}
        {...permissions}
        report={{
          id: "report-1",
          title: "Nevada County RTP Packet",
          report_type: "board_packet",
          status: "generated",
          summary: "Board packet for release review.",
          latest_artifact_kind: "html",
          generated_at: null,
          updated_at: "2026-03-28T18:05:00.000Z",
          rtp_basis_stale: false,
          rtp_basis_stale_reason: null,
          rtp_basis_stale_run_id: null,
          rtp_basis_stale_marked_at: null,
        }}
        workspace={{ id: "workspace-1", name: "OpenPlan QA", slug: "openplan-qa" }}
        cycle={{
          id: "cycle-1",
          title: "2027 RTP",
          status: "draft",
          summary: "Cycle summary",
          geography_label: "Nevada County",
          horizon_start_year: 2027,
          horizon_end_year: 2050,
          updated_at: "2026-03-28T17:30:00.000Z",
        }}
        sections={[
          {
            id: "section-1",
            section_key: "project_pipeline",
            title: "Project pipeline",
            enabled: true,
            sort_order: 0,
            config_json: {},
          },
          { id: "section-excluded", section_key: "appendix_references", title: "Saved appendix", enabled: false, sort_order: 2, config_json: {} },
        ]}
        artifacts={[
          {
            id: "artifact-1", deliveryDigest: "a".repeat(64), metadata_json: { htmlContent: html },
            artifact_kind: "html",
            generated_at: "2026-03-28T18:00:00.000Z",
          },
          { id: "artifact-old", deliveryDigest: "b".repeat(64), artifact_kind: "pdf", generated_at: "2026-03-27T18:00:00.000Z" },
        ]}
        comparisonDigest={null}
        latestHtml={html}
        packetFreshness={CURRENT}
        planChanges={compareRtpPacketWithPlan({
          metadata: { sourceContext: { enabledSectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"], engagementPendingCommentCount: 0 } },
          generatedAt: "2026-03-28T18:00:00.000Z", live: livePlan({ comments: { pending: 0, flagged: 0, approved: 2, ready: 2 }, funding: buildFundingSnapshot({}) }),
        })}
        generationContext={{
          generatedAt: "2026-03-28T18:00:00.000Z",
          enabledSectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"],
          readinessLabel: "Ready",
          readinessReason: "Earlier readiness wording.",
          workflowLabel: "On track",
          workflowDetail: "Older wording for the same status.",
          chapterCount: 8,
          chapterCompleteCount: 8,
          chapterReadyForReviewCount: 8,
          linkedProjectCount: 3,
          engagementCampaignCount: 1,
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          // Nobody has set what any linked project needs.
          fundingSnapshot: buildFundingSnapshot({ fundedProjectCount: 0, committedFundingAmount: 0, label: "Funding needs not set" }),
          publicReviewLabel: "Approved comments ready",
          publicReviewDetail: "Earlier public review wording.",
          publicReviewTone: "success",
        }}
        currentContext={{
          enabledSectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"],
          cycleUpdatedAt: "2026-03-28T17:30:00.000Z",
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: null,
          reviewNow: OPEN_REVIEW,
          publicReview: { label: "Approved comments ready", detail: "2 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.", tone: "success", actionItems: [] },
          campaignCounts: { wholePlan: 1, oneChapter: 0 },
          comments: { pending: 0, flagged: 0, ready: 2 },
        }}
      />
    );
    if ("canWrite" in permissions && permissions.canWrite) {
      expect(await screen.findAllByText("Record delivery")).toHaveLength(2);
      expect(editor.mock.calls[0][0]).toEqual({ artifactId: "artifact-1" });
      expect(history.mock.calls[0][0].files[0]).toEqual({
        id: "artifact-1", artifact_kind: "html", generated_at: "2026-03-28T18:00:00.000Z", deliveryDigest: "a".repeat(64),
      });
      expect(deliveries).toHaveBeenCalledWith("/api/reports/report-1/deliveries", { cache: "no-store", headers: {} });
      // A regional plan packet keeps no project evidence chain to regenerate.
      expect(screen.getByTestId("report-detail-controls")).toHaveAttribute("data-evidence-chain-applies", "false");
      expect(screen.getByTestId("rtp-report-section-controls")).toBeInTheDocument();
      expect(screen.queryByLabelText("Read-only report details")).not.toBeInTheDocument();
    } else {
      expect(deliveries).not.toHaveBeenCalled();
      expect(screen.queryByTestId("report-detail-controls")).not.toBeInTheDocument();
      expect(screen.queryByTestId("rtp-report-section-controls")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Read-only report details")).toBeInTheDocument();
      expect(document.getElementById("detail-title")).toHaveTextContent("Nevada County RTP Packet");
      expect(screen.getByText("Project pipeline", { selector: "span" }).parentElement).toHaveTextContent(/^Project pipeline · Included$/);
      // A standard section takes the name the document prints, whatever an older report saved.
      expect(screen.getByText("Appendix", { selector: "span" }).parentElement).toHaveTextContent(/^Appendix · Excluded$/);
      expect(screen.queryByText("Saved appendix")).toBeNull();
    }
    editor.mockRestore();
    history.mockRestore();
    deliveries.mockRestore();
    expect(screen.getByText("2027–2050")).toBeInTheDocument();
    const frame = screen.getByTitle("Latest report preview");
    expect(frame).toHaveAttribute("srcdoc", html);
    expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
    expect(document.querySelector("style")).toBeNull();
    expect(screen.queryByText("Synthetic packet preview")).not.toBeInTheDocument();


    expect(screen.queryByText("Generated with 0, current source is 0.")).not.toBeInTheDocument();
    expect(screen.getByText("Partly compared")).toBeInTheDocument();
    expect(screen.queryByText("Unchanged")).toBeNull();
    expect(screen.getByText(/^[0-9]+ unchanged$/)).toBeInTheDocument();
    expect(screen.getAllByText("Packet current").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Release review ready").length).toBeGreaterThan(0);
    expect(screen.getByText(/Next step: Open release review\./i)).toBeInTheDocument();
    expect(screen.queryByText("No packet")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Packet generated/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Latest")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Generation history" })).toHaveAttribute("id", "artifact-files");
    expect(document.body.textContent).not.toMatch(/artifact-1|project_pipeline/);
    expect(screen.getByRole("link", { name: "Download HTML" })).toHaveAttribute("href", "/api/reports/report-1/artifacts/artifact-1/download");
    expect(screen.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", "/api/reports/report-1/artifacts/artifact-old/download");
    for (const label of ["Chapter campaigns", "Outstanding reimbursement"]) {
      const grid = screen.getByText(label).parentElement?.parentElement;
      expect(grid).toHaveClass("grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]");
      expect(grid).toHaveClass("[overflow-wrap:anywhere]");
    }
    expect(document.querySelector(".module-section-description")).toBeNull();
    expect(screen.getByText("Public comments and responses")).toBeInTheDocument();
    expect(screen.getByText("Funding gap after likely, not counting local match").parentElement)
      .toHaveTextContent("Not known3 with no funding need set");
    expect(screen.getByText("Public review open")).toBeInTheDocument();
    expect(screen.getByText(/The packet is current and 2 approved comments are ready/)).toBeInTheDocument();
    expect(screen.getByText("Approved and sorted by topic.")).toBeInTheDocument();
  });

  it.each([true, false, "ceiling", "partial", "full", "possible", "older", "setup"] as const)("keeps grant actions available with changed review counts: %s", (variant) => {
    const setup = variant === "setup";
    const task = "Link a campaign to this plan.";
    const possible = variant === "possible" || variant === "older";
    const changed = variant === true || possible;
    // Awards with managed terms carry a recorded ceiling and no assessed dollars.
    const release = variant === "partial" ? 50 : variant === "full" ? 100 : 0;
    const ceiling = (amount: string) => variant === "ceiling" || release ? {
      unfundedAfterLikelyAmount: null, outstandingReimbursementAmount: null,
      comparableFunding: { state: "exact" as const, amountMeaning: "recorded_award_ceiling" as const, currency: "USD", ceiling: amount, match: "0.00", reasons: [], versions: [],
        ...(release && amount !== "100.00" ? { ceiling: 100 - release, released: [{ currency: "USD", amount: release }],
          reasons: [`$${release}.00 released at closeout.`] } : {}) },
    } : {};
    const savedFunding = buildFundingSnapshot({ gapProjectCount: 1, label: "Partially funded", reason: "A gap remains.",
            ...(changed ? { unfundedAfterLikelyAmount: 3975000.50 } : {}),
            ...(possible ? { gapAtMost: true, possibleGapProjectCount: 1, gapWithoutAmountCount: variant === "older" ? undefined : 1, pursuedWithoutAmountCount: 3 } : {}), ...ceiling("100.00") });
    const liveFunding = buildFundingSnapshot({ gapProjectCount: 1, label: "Partially funded", reason: "A gap remains.",
            ...(changed ? { unfundedAfterLikelyAmount: 2500000 } : {}), ...ceiling("250.00") });
    const planChanges = compareRtpPacketWithPlan({
      metadata: { sourceContext: {
        enabledSectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"], workflow: { label: "On track" },
        engagementPendingCommentCount: changed ? 0 : 1, rtpFundingSnapshot: savedFunding,
      } },
      generatedAt: "2026-03-28T18:00:00.000Z",
      live: livePlan({
        workflow: { label: "On track", stageLabel: "On track", detail: "Every source section is captured.", tone: "info", actionItems: [] },
        comments: { pending: 1, flagged: 0, approved: 2, ready: 2 }, funding: liveFunding,
      }),
    });
    render(
      <RtpReportDetail
        calendar={null}
        report={{
          id: "report-1",
          title: "Nevada County RTP Packet",
          report_type: "board_packet",
          status: "generated",
          summary: "Board packet for release review.",
          latest_artifact_kind: "html",
          generated_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T18:05:00.000Z",
          rtp_basis_stale: false,
          rtp_basis_stale_reason: null,
          rtp_basis_stale_run_id: null,
          rtp_basis_stale_marked_at: null,
        }}
        workspace={{ id: "workspace-1", name: "OpenPlan QA", slug: "openplan-qa" }}
        cycle={{
          id: "cycle-1",
          title: "2027 RTP",
          status: "draft",
          summary: "Cycle summary",
          geography_label: "Nevada County",
          horizon_start_year: 2027,
          horizon_end_year: 2050,
          updated_at: "2026-03-28T17:30:00.000Z",
        }}
        sections={[
          {
            id: "section-1",
            section_key: "project_pipeline",
            title: "Project pipeline",
            enabled: true,
            sort_order: 0,
            config_json: {},
          },
        ]}
        artifacts={[
          {
            id: "artifact-1",
            artifact_kind: "html",
            generated_at: "2026-03-28T18:00:00.000Z",
          },
        ]}
        comparisonDigest={null}
        latestHtml={null}
        packetFreshness={planChanges.changedLabels.length ? OUT_OF_DATE : CURRENT}
        planChanges={planChanges}
        generationContext={{
          generatedAt: "2026-03-28T18:00:00.000Z",
          enabledSectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"],
          readinessLabel: "Ready",
          readinessReason: "Packet is aligned.",
          workflowLabel: "On track",
          workflowDetail: "All source sections are captured.",
          chapterCount: 8,
          chapterCompleteCount: 8,
          chapterReadyForReviewCount: 8,
          linkedProjectCount: 3,
          engagementCampaignCount: 1,
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: savedFunding,
          publicReviewLabel: changed ? "Approved comments ready" : "Public review active",
          publicReviewDetail: setup ? "Create one whole-cycle engagement campaign so planwide comments land on a single RTP review target." : "2 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
          publicReviewTone: "success",
        }}
        currentContext={{
          enabledSectionKeys: ["cycle_overview", "portfolio_posture", "engagement_posture"],
          cycleUpdatedAt: "2026-03-28T17:30:00.000Z",
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: liveFunding,
          reviewNow: OPEN_REVIEW,
          publicReview: setup ? { label: "Public review not set up", detail: "No campaign is linked to this plan.", tone: "warning", actionItems: [task] } : { label: "Public review active", detail: "1 comment is still waiting for operator review while 2 approved items are already ready for packet handoff.", tone: "warning", actionItems: [] },
          campaignCounts: { wholePlan: 1, oneChapter: 1 },
          comments: { pending: 1, flagged: 3, ready: 2, held: 1 },
        }}
      />
    );

    if (setup) {
      expect(document.body.textContent?.split(task)).toHaveLength(2);
      // A task saved in an older packet is not where review stands.
      expect(document.body).not.toHaveTextContent(/plan\.\.|single RTP review target|Review at generation|not set up/);
      return;
    }
    // The "refresh this report" links name the change list.
    expect(within(document.getElementById("drift-since-generation")!).getByRole("heading", { name: "Changes since packet generation" })).toBeInTheDocument();
    if (variant !== false) {
      expect(screen.queryByText("Packet current")).not.toBeInTheDocument();
      expect(screen.getAllByText("Refresh recommended").length).toBeGreaterThan(0);
      expect(screen.getByText(/Next step: Refresh packet\./i)).toBeInTheDocument();
      // Changed amounts read as money, and a changed award ceiling is a change.
      expect(document.body).toHaveTextContent(changed
        ? `Uncovered, not counting local match: ${possible ? "at most " : ""}$3,975,000.50 to $2,500,000.`
        : release ? `Committed: $100 to $${100 - release} ($${release}.00 released at closeout).`
        : "Recorded award ceilings: $100 to $250.");
      if (release) {
        expect(document.body).toHaveTextContent(`$${100 - release} committed`);
        expect(document.body).toHaveTextContent("$100 in recorded award limits before releases");
      }
    } else {
      expect(screen.getAllByText("Packet current").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Comments still under review").length).toBeGreaterThan(0);
      expect(screen.getByText("Staff or private notes: 1")).toBeInTheDocument();
      expect(screen.getByText("Flagged comments: 3")).toBeInTheDocument();
      expect(screen.getByText(/Next step: Close pending comment review\./i)).toBeInTheDocument();
    }
    const changes = document.getElementById("drift-since-generation")!;
    expect(changes).not.toHaveTextContent("Unchanged");
    expect(changes).toHaveTextContent(`${planChanges.items.filter((item) => item.status === "unchanged").length} unchanged`);
    const gapCard = screen.getByText("Funding gap after likely, not counting local match").parentElement!;
    if (variant === "older") {
      expect(gapCard).toHaveTextContent("At most $3,975,000.50");
      expect(gapCard).not.toHaveTextContent(/No amount on/);
    } else if (possible) {
      expect(gapCard).toHaveTextContent("At most $3,975,000.50No amount on 1 pursued call.");
      expect(document.body).toHaveTextContent("Generated as Partially funded with at most 1 gap project. The current source is Partially funded with 1 gap project.");
    } else {
      expect(gapCard).not.toHaveTextContent(/at most|no amount/i);
    }
    expect(screen.getByText("Grant actions")).toBeInTheDocument();
    // An open grant task is not a change to the packet.
    expect(document.body).not.toHaveTextContent(/Funding posture changed/i);
    expect(screen.getByText("Public review open")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Public review active");
    if (variant === false) expect(screen.getByText(/1 comment is still waiting for operator review/i)).toBeInTheDocument();
    // Awards with managed terms have no assessed gap to resolve.
    if (variant === "ceiling" || release) {
      expect(screen.getByText("Outstanding reimbursement").parentElement).toHaveTextContent("Not assessed");
      return;
    }
    const link = screen.getByRole("link", { name: /Open gap resolution/i });
    expect(link).toHaveAttribute("href", "/grants#grants-gap-resolution-lane");
    // 3 linked, 1 funded, 1 with a gap: the third has no need, so the gap total leaves it out.
    expect(screen.getByText("Not counting 1 with no funding need set")).toBeInTheDocument();
    // The workflow detail was reworded since the packet was made. The plan did not change.
    expect(planChanges.items).toContainEqual(expect.objectContaining({ status: "unchanged", detail: "Still On track." }));
    expect(screen.queryByText("Still On track.")).toBeNull();
    expect(screen.queryByText("Generated as On track; current source is On track.")).not.toBeInTheDocument();
  });

});
