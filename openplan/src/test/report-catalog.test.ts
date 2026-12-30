import { buildReportRegistryDriftSummary } from "@/lib/reports/report-registry-freshness";
import { describeReportSourceReviewPosture } from "@/lib/reports/source-review-posture";
import { describe, expect, it } from "vitest";
import {
  defaultReportTitle,
  defaultTargetedReportTitle,
  describeFundingSnapshot,
  describeComparisonSnapshotAggregate,
  describeEvidenceChainSummary,
  getReportNavigationHref,
  getReportPacketActionLabel,
  getReportPacketFreshness,
  getReportPacketPriority,
  getRtpPacketActionButtonLabel,
  matchesReportFreshnessFilter,
  matchesReportPostureFilter,
  normalizeReportFreshnessFilter,
  normalizeReportPostureFilter,
  parseStoredFundingSnapshot,
  parseStoredComparisonSnapshotAggregate,
  parseStoredEvidenceChainSummary,
  resolveReportPacketSourceUpdatedAt,
  rtpSectionTitle,
} from "@/lib/reports/catalog";
import { getReportPacketWorkStatus } from "@/lib/reports/packet-labels";
import { expectProvenanceLanguageOnly } from "./provenance-language-guards";

it.each([defaultReportTitle, defaultTargetedReportTitle])("suggests a title the report can be saved with, whatever the project is called", (suggest) => {
  expect(suggest("Main Street", "project_status")).toBe("Main Street Project Status");
  const long = suggest("Main Street ".repeat(30), "project_status");
  expect(long.length).toBeLessThanOrEqual(160);
  expect(long).toMatch(/^Main Street .*… Project Status$/);
});

it("names a regional plan section as the document does, whatever an older report saved", () => {
  expect(rtpSectionTitle("portfolio_posture", "Portfolio posture")).toBe("Priorities and funding");
  expect(rtpSectionTitle("cycle_overview")).toBe("Plan overview");
  // A section this list does not have keeps the name it was saved with.
  expect(rtpSectionTitle("project_pipeline", "Project pipeline")).toBe("Project pipeline");
  expect(rtpSectionTitle("project_pipeline", " ")).toBe("Project Pipeline");
});

it("retains the recorded modeling-only evidence and its claim limit", () => {
  const summary = parseStoredEvidenceChainSummary({
    sourceContext: {
      evidenceChainSummary: { modelingEvidenceCount: 1, modelingEvidenceClaimLabel: "Prototype Only" },
    },
  });
  expect(summary).toMatchObject({ modelingEvidenceCount: 1, modelingEvidenceClaimLabel: "Prototype Only" });
  const digest = describeEvidenceChainSummary(summary);
  expect(digest?.hasEvidence).toBe(true);
  expect(digest?.detail).toContain("1 modeling result · Prototype Only");
});

describe("getReportPacketFreshness", () => {
  it.each((["unavailable", "untracked"] as const).flatMap((jurisdictionState) =>
    ["newer source", "incomplete writeback"].map((basis) => ({ jurisdictionState, basis }))))(
    "retains known refresh and the unknown jurisdiction limit: $jurisdictionState / $basis", ({ jurisdictionState, basis }) => {
      const result = getReportPacketFreshness({ latestArtifactKind: "html", generatedAt: "2026-10-18T00:00:00Z", jurisdictionState,
        updatedAt: basis === "newer source" ? "2026-10-19T00:00:00Z" : "2026-10-18T00:00:00Z",
        generationWritebackCurrent: basis === "incomplete writeback" ? false : undefined });
      expect(result.label).toBe("Refresh recommended");
      expect(result.detail).toContain(basis === "newer source" ? "tracked source records changed" : "does not match a completed generation writeback");
      expect(result.detail).toContain(jurisdictionState === "unavailable" ? "jurisdiction assessment could not be checked" : "historical packet did not track");
    });

  it("does not count a completed generation writeback as changed report metadata", () => {
    const summary = buildReportRegistryDriftSummary({ packetFreshnessLabel: "Packet current", generatedAt: "2026-10-18T00:00:00Z",
      reportUpdatedAt: "2026-10-18T01:00:00Z", rtpCycleUpdatedAt: null, jurisdictionState: "current", generationWritebackCurrent: true });
    expect(summary.changedCount).toBe(0);
    expect(summary.labels).toEqual([]);
    expect(describeReportSourceReviewPosture({ hasGeneratedArtifact: true,
      evidenceSummary: { headline: "Linked evidence", detail: "Synthetic", hasEvidence: true }, driftSummary: summary }).state).toBe("ready");
  });

  it.each(["current", "changed", "unavailable", "untracked"] as const)("uses explicit registry evidence rather than a refresh label: %s", (jurisdictionState) => {
    const summary = buildReportRegistryDriftSummary({ packetFreshnessLabel: "Refresh recommended", generatedAt: "2026-10-18T00:00:00Z",
      reportUpdatedAt: "2026-10-18T00:00:00Z", rtpCycleUpdatedAt: null, jurisdictionState });
    expect(summary.changedCount).toBe(jurisdictionState === "changed" ? 1 : 0);
    expect(summary.labels).toEqual(jurisdictionState === "changed" ? ["Jurisdiction inputs"] : []);
    expect(summary.jurisdictionState).toBe(jurisdictionState);
    expect(describeReportSourceReviewPosture({ hasGeneratedArtifact: true,
      evidenceSummary: { headline: "Linked evidence", detail: "Synthetic", hasEvidence: true }, driftSummary: summary }).state)
      .toBe(jurisdictionState === "current" || jurisdictionState === "changed" ? "needs-review" : "unassessed");
  });

  it.each(["unavailable", "untracked"] as const)("does not turn %s jurisdiction evidence into current or automatic regeneration", (jurisdictionState) => {
    const result = getReportPacketFreshness({ latestArtifactKind: "html", generatedAt: "2026-10-18T00:00:00Z", updatedAt: "2026-10-18T00:00:00Z", jurisdictionState });
    expect(result.label).toBe("Source evidence unassessed");
    expect(result.tone).toBe("warning");
    expect(result.detail).not.toMatch(/regenerate/i);
  });

  it("returns no-packet when no artifact exists", () => {
    expect(
      getReportPacketFreshness({
        latestArtifactKind: null,
        generatedAt: null,
        updatedAt: "2026-03-28T20:00:00.000Z",
      })
    ).toMatchObject({ label: "No packet", tone: "warning" });
  });

  it("returns refresh recommended when the report record changed after generation", () => {
    expect(
      getReportPacketFreshness({
        latestArtifactKind: "html",
        generatedAt: "2026-03-28T19:00:00.000Z",
        updatedAt: "2026-03-28T20:00:00.000Z",
      })
    ).toMatchObject({ label: "Refresh recommended", tone: "warning" });
  });

  it("returns packet current when the latest packet is still current", () => {
    expect(
      getReportPacketFreshness({
        latestArtifactKind: "html",
        generatedAt: "2026-03-28T20:00:00.000Z",
        updatedAt: "2026-03-28T20:00:00.000Z",
      })
    ).toMatchObject({ label: "Packet current", tone: "success" });
  });

  it("uses the latest tracked source timestamp for packet freshness checks", () => {
    expect(
      resolveReportPacketSourceUpdatedAt([
        "2026-04-12T10:00:00.000Z",
        "2026-04-14T10:00:00.000Z",
        "not-a-date",
      ])
    ).toBe("2026-04-14T10:00:00.000Z");
  });

  it("returns action labels for each freshness state", () => {
    expect(getReportPacketActionLabel("Refresh recommended")).toMatch(/regenerate the packet/i);
    expect(getReportPacketActionLabel("No packet")).toMatch(/generate the first packet/i);
    expect(getReportPacketActionLabel("Packet current")).toMatch(/release review/i);
  });

  it("derives a normalized packet work status from freshness", () => {
    expect(getReportPacketWorkStatus("No packet")).toMatchObject({
      key: "generate-first",
      label: "Generate first packet",
      tone: "warning",
    });
    expect(getReportPacketWorkStatus("Refresh recommended")).toMatchObject({
      key: "refresh",
      label: "Refresh packet",
      tone: "warning",
    });
    expect(getReportPacketWorkStatus("Packet current")).toMatchObject({
      key: "release-review",
      label: "Release review ready",
      tone: "success",
    });
  });

  it("prioritizes missing packets ahead of stale and current ones", () => {
    expect(getReportPacketPriority("No packet")).toBeLessThan(getReportPacketPriority("Refresh recommended"));
    expect(getReportPacketPriority("Refresh recommended")).toBeLessThan(getReportPacketPriority("Packet current"));
    for (const label of ["Source evidence unassessed", "Comparison evidence unassessed", "Unknown packet basis"]) {
      expect(getReportPacketWorkStatus(label).key).toBe("review-evidence");
      expect(getReportPacketPriority(label)).toBeGreaterThan(getReportPacketPriority("Refresh recommended"));
      expect(getReportPacketPriority(label)).toBeLessThan(getReportPacketPriority("Packet current"));
      expect(getReportPacketActionLabel(label)).not.toMatch(/current packet|run release review/);
    }
  });

  it("provides consistent RTP packet action labels for touched surfaces", () => {
    expect(getRtpPacketActionButtonLabel("missing")).toBe("Make board packet");
    expect(getRtpPacketActionButtonLabel("generate")).toBe("Make board packet");
    expect(getRtpPacketActionButtonLabel("refresh")).toBe("Update board packet");
    expect(getRtpPacketActionButtonLabel("reset")).toBe("Update with the standard layout");
  });

  it("formats compact evidence-chain posture for report surfaces", () => {
    expect(
      describeEvidenceChainSummary({
        linkedRunCount: 2,
        scenarioSetLinkCount: 1,
        projectRecordGroupCount: 4,
        totalProjectRecordCount: 6,
        engagementLabel: "Active",
        engagementItemCount: 9,
        engagementReadyForHandoffCount: 4,
        stageGateLabel: "Hold present",
        stageGatePassCount: 1,
        stageGateHoldCount: 1,
        stageGateBlockedGateLabel: "G02 · Agreements, Procurement, and Civil Rights Setup",
      } as Parameters<typeof describeEvidenceChainSummary>[0])
    ).toMatchObject({
      headline: "2 linked runs · 1 scenario set · 6 project records",
      detail: "Engagement active · 4 of 9 comments ready to use · 1 review step on hold",
      blockedGateDetail: "Blocked gate: G02 · Agreements, Procurement, and Civil Rights Setup",
      hasEvidence: true,
    });
  });

  it("does not call an all-zero chain evidence-backed, but counts frozen safety acquisitions", () => {
    const empty = {
      linkedRunCount: 0,
      scenarioSetLinkCount: 0,
      scenarioAssumptionSetCount: 0,
      scenarioDataPackageCount: 0,
      scenarioIndicatorSnapshotCount: 0,
      scenarioSharedSpinePendingCount: 0,
      projectRecordGroupCount: 0,
      totalProjectRecordCount: 0,
      engagementLabel: "Not linked",
      engagementItemCount: 0,
      engagementReadyForHandoffCount: 0,
      stageGateLabel: "In progress",
      stageGatePassCount: 0,
      stageGateHoldCount: 0,
      stageGateBlockedGateLabel: null,
      modelingEvidenceCount: 0,
    };
    expect(describeEvidenceChainSummary(empty)).toMatchObject({
      hasEvidence: false,
      headline: "No runs, scenarios or project records",
      detail: "No engagement linked · Review in progress",
    });
    expect(describeEvidenceChainSummary({ ...empty, safetyAcquisitionCount: 2 })).toMatchObject({
      hasEvidence: true,
      detail: expect.stringContaining("2 crash acquisitions"),
    });
  });

  it("includes scenario spine posture when counts are present", () => {
    expect(
      describeEvidenceChainSummary({
        linkedRunCount: 2,
        scenarioSetLinkCount: 1,
        scenarioAssumptionSetCount: 3,
        scenarioDataPackageCount: 2,
        scenarioIndicatorSnapshotCount: 5,
        scenarioSharedSpinePendingCount: 0,
        projectRecordGroupCount: 4,
        totalProjectRecordCount: 6,
        engagementLabel: "Active",
        engagementItemCount: 9,
        engagementReadyForHandoffCount: 4,
        stageGateLabel: "Hold present",
        stageGatePassCount: 1,
        stageGateHoldCount: 1,
        stageGateBlockedGateLabel: null,
      })
    ).toMatchObject({
      headline: "2 linked runs · 1 scenario set · 6 project records",
      detail: "3 assumption sets · 2 data packages · 5 indicator snapshots · Engagement active · 4 of 9 comments ready to use · 1 review step on hold",
      blockedGateDetail: null,
    });
  });

  it("routes report links to the most relevant detail section", () => {
    expect(getReportNavigationHref("report-1", "Refresh recommended")).toBe(
      "/reports/report-1#drift-since-generation"
    );
    expect(getReportNavigationHref("report-1", "No packet")).toBe(
      "/reports/report-1#report-controls"
    );
    expect(getReportNavigationHref("report-1", "Packet current")).toBe(
      "/reports/report-1#packet-release-review"
    );
  });

  it("normalizes and applies packet freshness filters", () => {
    expect(normalizeReportFreshnessFilter(undefined)).toBe("all");
    expect(normalizeReportFreshnessFilter("refresh")).toBe("refresh");
    expect(normalizeReportFreshnessFilter("nope")).toBe("all");

    expect(matchesReportFreshnessFilter("all", "Packet current", false)).toBe(true);
    expect(matchesReportFreshnessFilter("refresh", "Refresh recommended", false)).toBe(true);
    expect(matchesReportFreshnessFilter("refresh", "No packet", false)).toBe(false);
    expect(matchesReportFreshnessFilter("missing", "No packet", false)).toBe(true);
    expect(matchesReportFreshnessFilter("current", "Packet current", false)).toBe(true);
    expect(matchesReportFreshnessFilter("current", "Packet current", true)).toBe(false);
    expect(matchesReportFreshnessFilter("funding", "Packet current", true)).toBe(true);
    expect(matchesReportFreshnessFilter("funding", "Packet current", false)).toBe(false);
    expect(normalizeReportFreshnessFilter("funding")).toBe("funding");
  });

  it("normalizes and applies evidence posture filters", () => {
    expect(normalizeReportPostureFilter(undefined)).toBe("all");
    expect(normalizeReportPostureFilter("evidence-backed")).toBe("evidence-backed");
    expect(normalizeReportPostureFilter("weird")).toBe("all");

    expect(
      matchesReportPostureFilter("all", {
        hasEvidenceChain: false,
        hasComparisonBacked: false,
        hasBlockedGovernance: false,
      })
    ).toBe(true);
    expect(
      matchesReportPostureFilter("evidence-backed", {
        hasEvidenceChain: true,
        hasComparisonBacked: false,
        hasBlockedGovernance: false,
      })
    ).toBe(true);
    expect(
      matchesReportPostureFilter("evidence-backed", {
        hasEvidenceChain: false,
        hasComparisonBacked: false,
        hasBlockedGovernance: false,
      })
    ).toBe(false);
    expect(
      matchesReportPostureFilter("governance-hold", {
        hasEvidenceChain: true,
        hasComparisonBacked: false,
        hasBlockedGovernance: true,
      })
    ).toBe(true);
    expect(
      matchesReportPostureFilter("no-evidence", {
        hasEvidenceChain: false,
        hasComparisonBacked: false,
        hasBlockedGovernance: false,
      })
    ).toBe(true);
  });

  it("parses and formats stored funding posture snapshots", () => {
    const snapshot = parseStoredFundingSnapshot({
      sourceContext: {
        projectFundingSnapshot: {
          capturedAt: "2026-04-12T20:00:00.000Z",
          latestSourceUpdatedAt: "2026-04-12T19:30:00.000Z",
          projectUpdatedAt: "2026-04-12T19:15:00.000Z",
          fundingNeedAmount: 1000000,
          localMatchNeedAmount: 100000,
          committedFundingAmount: 650000,
          committedMatchAmount: 50000,
          likelyFundingAmount: 300000,
          totalPotentialFundingAmount: 950000,
          remainingFundingGap: 350000,
          remainingMatchGap: 50000,
          unfundedAfterLikelyAmount: 50000,
          requestedReimbursementAmount: 150000,
          paidReimbursementAmount: 50000,
          outstandingReimbursementAmount: 100000,
          draftReimbursementAmount: 0,
          uninvoicedAwardAmount: 500000,
          nextObligationAt: "2026-05-01T00:00:00.000Z",
          awardRiskCount: 1,
          awardCount: 2,
          opportunityCount: 3,
          openOpportunityCount: 2,
          pursuedOpportunityCount: 2,
          awardedOpportunityCount: 1,
          closingSoonOpportunityCount: 1,
          reimbursementPacketCount: 1,
          status: "partially_funded",
          label: "Partially funded",
          reason: "Committed awards cover part of the need.",
          pipelineStatus: "partially_covered",
          pipelineLabel: "Gap remains",
          pipelineReason: "Likely dollars still leave a gap.",
          reimbursementStatus: "in_review",
          reimbursementLabel: "Reimbursement in flight",
          reimbursementReason: "Linked invoices are under review.",
          hasTargetNeed: true,
          coverageRatio: 0.65,
          pipelineCoverageRatio: 0.95,
          reimbursementCoverageRatio: 0.23,
          paidReimbursementCoverageRatio: 0.08,
        },
      },
    });

    expect(snapshot).toMatchObject({
      awardCount: 2,
      committedFundingAmount: 650000,
      unfundedAfterLikelyAmount: 50000,
      reimbursementLabel: "Reimbursement in flight",
    });

    expect(describeFundingSnapshot(snapshot)).toMatchObject({
      headline: "2 awards · $650,000 committed · $50,000 uncovered, not counting local match",
      detail: "Partially funded · Gap remains · Reimbursement in flight · 2 pursued opportunities · 1 closing soon · 1 award risk flag",
    });
    // Likely grants cover the rest, so the gap named is the one after awards alone.
    expect(describeFundingSnapshot({ ...snapshot!, unfundedAfterLikelyAmount: 0 })?.headline)
      .toBe("2 awards · $650,000 committed · $350,000 current gap, not counting local match");
  });

  it("describes award terms as money, closing each reason a file saved without a period", () => {
    const revisionId = "73000000-0000-4000-8000-000000000001";
    const snapshot = parseStoredFundingSnapshot({ sourceContext: { projectFundingSnapshot: {
      comparableFunding: { state: "unassessed", amountMeaning: "recorded_award_ceiling", currency: null, ceiling: null, match: null,
        totals: [{ currency: "USD", ceiling: 800000, match: null }], reasons: ["Award currency is unresolved", "1 award left out."], versions: [{ awardId: revisionId, revisionId }] },
    } } });
    expect(describeFundingSnapshot(snapshot)).toMatchObject({
      headline: "Award limits recorded. Coverage unknown",
      detail: "$800,000 awarded, match not assessed. Award currency is unresolved. 1 award left out. The funding gap has not been assessed.",
    });
  });

  it("includes modeling evidence posture when report artifacts have claim decisions", () => {
    expect(
      describeEvidenceChainSummary({
        linkedRunCount: 1,
        scenarioSetLinkCount: 0,
        scenarioAssumptionSetCount: 0,
        scenarioDataPackageCount: 0,
        scenarioIndicatorSnapshotCount: 0,
        scenarioSharedSpinePendingCount: 0,
        projectRecordGroupCount: 2,
        totalProjectRecordCount: 4,
        engagementLabel: "Not linked",
        engagementItemCount: 0,
        engagementReadyForHandoffCount: 0,
        stageGateLabel: "In progress",
        stageGatePassCount: 1,
        stageGateHoldCount: 0,
        stageGateBlockedGateLabel: null,
        modelingEvidenceCount: 1,
        modelingEvidenceClaimLabel: "Screening-grade",
      })
    ).toMatchObject({
      detail:
        "1 modeling result · Screening-grade · No engagement linked · Review in progress",
    });
  });

  it("summarizes comparison source context, export readiness, and caveats for report review", () => {
    const aggregate = parseStoredComparisonSnapshotAggregate({
      sourceContext: {
        scenarioSetLinks: [
          {
            comparisonSnapshots: [
              {
                status: "ready",
                indicatorDeltaCount: 3,
                updatedAt: "2026-05-10T18:00:00.000Z",
                sourceContext: {
                  kind: "scenario_comparison_snapshot_source_context",
                  pairingLabel: "Safety package compared against Existing conditions",
                  exportReady: true,
                  caveatSummary:
                    "Caveat posture: planning analysis only; not a validated behavioral forecast.",
                },
              },
              {
                status: "draft",
                indicatorDeltaCount: 1,
                updatedAt: "2026-05-10T17:00:00.000Z",
                sourceContext: {
                  kind: "scenario_comparison_snapshot_source_context",
                  pairingLabel: "Transit package compared against Existing conditions",
                  exportReady: false,
                  caveats: ["Draft review only."],
                },
              },
            ],
          },
        ],
      },
    });

    expect(aggregate).toMatchObject({
      comparisonSnapshotCount: 2,
      readyComparisonSnapshotCount: 1,
      indicatorDeltaCount: 4,
      sourceContextSnapshotCount: 2,
      exportReadySnapshotCount: 1,
      caveatSnapshotCount: 2,
      firstPairingLabel: "Safety package compared against Existing conditions",
      latestComparisonSnapshotUpdatedAt: "2026-05-10T18:00:00.000Z",
    });

    const digest = describeComparisonSnapshotAggregate(aggregate);

    expect(digest).toMatchObject({
      headline: "2 saved comparisons · 1 ready",
      detail: expect.stringContaining("2 source-context summaries"),
    });
    expect(digest?.detail).toContain("1 export-ready");
    expect(digest?.detail).toContain("2 caveat-backed");
    expect(digest?.detail).toContain("Operator-review provenance only");
    expect(digest?.detail).toContain(
      "Lead pairing: Safety package compared against Existing conditions"
    );
    expectProvenanceLanguageOnly(`${digest?.headline} ${digest?.detail}`);
  });
});
