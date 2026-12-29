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
  it.each([{}, { canWrite: false }, { canWrite: true }, { canWrite: false, permissionsUnavailable: true }])(
    "isolates packet HTML and prefers the latest artifact timestamp for freshness with permissions %j", (permissions) => {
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
            id: "artifact-1",
            artifact_kind: "html",
            generated_at: "2026-03-28T18:00:00.000Z",
          },
          { id: "artifact-old", artifact_kind: "pdf", generated_at: "2026-03-27T18:00:00.000Z" },
        ]}
        comparisonDigest={null}
        latestHtml={html}
        generationContext={{
          generatedAt: "2026-03-28T18:00:00.000Z",
          enabledSectionKeys: ["project_pipeline"],
          readinessLabel: "Ready",
          readinessReason: "Earlier readiness wording.",
          workflowLabel: "On track",
          workflowDetail: "Older wording for the same status.",
          chapterCount: 8,
          chapterCompleteCount: 8,
          chapterReadyForReviewCount: 8,
          linkedProjectCount: 3,
          engagementCampaignCount: 1,
          presetStage: null,
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: null,
          publicReviewLabel: "Approved comments ready",
          publicReviewDetail: "Earlier public review wording.",
          publicReviewTone: "success",
          cycleLevelCampaignCount: 1,
          chapterLevelCampaignCount: null,
          pendingCommentCount: 0,
          approvedCommentCount: 2,
          readyCommentCount: 2,
        }}
        currentContext={{
          enabledSectionKeys: ["project_pipeline"],
          readinessLabel: "Ready",
          readinessReason: "Packet is aligned.",
          workflowLabel: "On track",
          workflowDetail: "All source sections are captured.",
          chapterCount: 8,
          chapterCompleteCount: 8,
          chapterReadyForReviewCount: 8,
          linkedProjectCount: 3,
          engagementCampaignCount: 1,
          cycleUpdatedAt: "2026-03-28T17:30:00.000Z",
          presetStage: null,
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: null,
          publicReviewLabel: "Approved comments ready",
          publicReviewDetail: "2 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
          publicReviewTone: "success",
          cycleLevelCampaignCount: 1,
          chapterLevelCampaignCount: 0,
          pendingCommentCount: 0,
          approvedCommentCount: 2,
          readyCommentCount: 2,
        }}
      />
    );
    if ("canWrite" in permissions && permissions.canWrite) {
      // A regional plan packet keeps no project evidence chain to regenerate.
      expect(screen.getByTestId("report-detail-controls")).toHaveAttribute("data-evidence-chain-applies", "false");
      expect(screen.getByTestId("rtp-report-section-controls")).toBeInTheDocument();
      expect(screen.queryByLabelText("Read-only report details")).not.toBeInTheDocument();
    } else {
      expect(screen.queryByTestId("report-detail-controls")).not.toBeInTheDocument();
      expect(screen.queryByTestId("rtp-report-section-controls")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Read-only report details")).toBeInTheDocument();
      expect(document.getElementById("detail-title")).toHaveTextContent("Nevada County RTP Packet");
      expect(screen.getByText("Project pipeline", { selector: "span" }).parentElement).toHaveTextContent("Included | Order 1");
      // A standard section takes the name the document prints, whatever an older report saved.
      expect(screen.getByText("Appendix", { selector: "span" }).parentElement).toHaveTextContent("Excluded | Order 3");
      expect(screen.queryByText("Saved appendix")).toBeNull();
    }
    const frame = screen.getByTitle("Latest report preview");
    expect(frame).toHaveAttribute("srcdoc", html);
    expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
    expect(document.querySelector("style")).toBeNull();
    expect(screen.queryByText("Synthetic packet preview")).not.toBeInTheDocument();


    expect(screen.queryByText("Generated with 0, current source is 0.")).not.toBeInTheDocument();
    expect(screen.getByText("No changes found")).toBeInTheDocument();
    expect(screen.getAllByText("Packet current").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Release review ready").length).toBeGreaterThan(0);
    expect(screen.getByText(/Next step: Open release review\./i)).toBeInTheDocument();
    expect(screen.queryByText("No packet")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Packet generated/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Latest")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/artifact-1|project_pipeline/);
    expect(screen.getByRole("link", { name: "Download HTML" })).toHaveAttribute("href", "/api/reports/report-1/artifacts/artifact-1/download");
    expect(screen.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", "/api/reports/report-1/artifacts/artifact-old/download");
    expect(screen.getByText("Public comments and responses")).toBeInTheDocument();
    expect(screen.getAllByText("Approved comments ready").length).toBeGreaterThan(0);
    expect(screen.getByText("Approved and sorted by topic.")).toBeInTheDocument();
  });

  it.each([true, false, "ceiling", "possible"] as const)("keeps grant actions available with changed review counts: %s", (variant) => {
    const possible = variant === "possible";
    const changed = variant === true || possible;
    // Awards with managed terms carry a recorded ceiling and no assessed dollars.
    const ceiling = (amount: string) => variant === "ceiling" ? {
      unfundedAfterLikelyAmount: null, outstandingReimbursementAmount: null,
      comparableFunding: { state: "exact" as const, amountMeaning: "recorded_award_ceiling" as const, currency: "USD", ceiling: amount, match: "0.00", reasons: [], versions: [] },
    } : {};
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
        generationContext={{
          generatedAt: "2026-03-28T18:00:00.000Z",
          enabledSectionKeys: ["project_pipeline"],
          readinessLabel: "Ready",
          readinessReason: "Packet is aligned.",
          workflowLabel: "On track",
          workflowDetail: "All source sections are captured.",
          chapterCount: 8,
          chapterCompleteCount: 8,
          chapterReadyForReviewCount: 8,
          linkedProjectCount: 3,
          engagementCampaignCount: 1,
          presetStage: null,
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: buildFundingSnapshot({ gapProjectCount: 1, label: "Partially funded", reason: "A gap remains.",
            ...(changed ? { unfundedAfterLikelyAmount: 3975000 } : {}),
            ...(possible ? { gapAtMost: true, possibleGapProjectCount: 1, gapWithoutAmountCount: 1, pursuedWithoutAmountCount: 3 } : {}), ...ceiling("100.00") }),
          publicReviewLabel: changed ? "Approved comments ready" : "Public review active",
          publicReviewDetail: "2 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
          publicReviewTone: "success",
          cycleLevelCampaignCount: 1,
          chapterLevelCampaignCount: changed ? 0 : 1,
          pendingCommentCount: changed ? 0 : 1,
          approvedCommentCount: 2,
          readyCommentCount: 2,
        }}
        currentContext={{
          enabledSectionKeys: ["project_pipeline"],
          readinessLabel: "Ready",
          readinessReason: "Packet is aligned.",
          workflowLabel: "On track",
          workflowDetail: "Every source section is captured.",
          chapterCount: 8,
          chapterCompleteCount: 8,
          chapterReadyForReviewCount: 8,
          linkedProjectCount: 3,
          engagementCampaignCount: 1,
          cycleUpdatedAt: "2026-03-28T17:30:00.000Z",
          presetStage: null,
          presetLabel: null,
          presetStatusLabel: null,
          presetDetail: null,
          fundingSnapshot: buildFundingSnapshot({ gapProjectCount: 1, label: "Partially funded", reason: "A gap remains.",
            ...(changed ? { unfundedAfterLikelyAmount: 2500000 } : {}), ...ceiling("250.00") }),
          publicReviewLabel: "Public review active",
          publicReviewDetail: "1 comment is still waiting for operator review while 2 approved items are already ready for packet handoff.",
          publicReviewTone: "warning",
          cycleLevelCampaignCount: 1,
          chapterLevelCampaignCount: 1,
          pendingCommentCount: 1,
          approvedCommentCount: 2,
          readyCommentCount: 2,
        }}
      />
    );

    // The "refresh this report" links name the change list.
    expect(within(document.getElementById("drift-since-generation")!).getByRole("heading", { name: "Changes since packet generation" })).toBeInTheDocument();
    if (variant !== false) {
      expect(screen.queryByText("Packet current")).not.toBeInTheDocument();
      expect(screen.getAllByText("Refresh recommended").length).toBeGreaterThan(0);
      expect(screen.getByText(/Next step: Refresh packet\./i)).toBeInTheDocument();
      // Changed amounts read as money, and a changed award ceiling is a change.
      expect(document.body).toHaveTextContent(changed
        ? `Uncovered, not counting local match: ${possible ? "at most " : ""}$3,975,000 to $2,500,000.`
        : "Recorded award ceilings: 100.00 USD to 250.00 USD.");
    } else {
      expect(screen.getAllByText("Packet current").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Comments still under review").length).toBeGreaterThan(0);
      expect(screen.getByText(/Next step: Close pending comment review\./i)).toBeInTheDocument();
    }
    const gapCard = screen.getByText("Funding gap after likely, not counting local match").parentElement!;
    if (possible) {
      expect(gapCard).toHaveTextContent("At most $3,975,000No amount on 1 pursued call.");
      expect(document.body).toHaveTextContent("Generated as Partially funded with at most 1 gap project. The current source is Partially funded with 1 gap project.");
    } else {
      expect(gapCard).not.toHaveTextContent(/at most|no amount/i);
    }
    expect(screen.getByText("Grant actions")).toBeInTheDocument();
    expect(screen.getAllByText("Public review active").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 comment is still waiting for operator review/i).length).toBeGreaterThan(0);
    // Awards with managed terms have no assessed gap to resolve.
    if (variant === "ceiling") return;
    const link = screen.getByRole("link", { name: /Open gap resolution/i });
    expect(link).toHaveAttribute("href", "/grants#grants-gap-resolution-lane");
    // 3 linked, 1 funded, 1 with a gap: the third has no need, so the gap total leaves it out.
    expect(screen.getByText("Not counting 1 with no funding need set")).toBeInTheDocument();
    // The workflow detail was reworded since the packet was made. The plan did not change.
    expect(screen.getByText("Still On track.")).toBeInTheDocument();
    expect(screen.queryByText("Generated as On track; current source is On track.")).not.toBeInTheDocument();
  });

});
