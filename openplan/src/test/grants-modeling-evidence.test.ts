import { describe, expect, it } from "vitest";
import { compareFundingOpportunitiesForGrantsQueue } from "@/lib/grants/page-helpers";
import {
  GRANT_MODELING_PLANNING_CAVEAT,
  buildGrantDecisionModelingSupport,
  buildProjectGrantModelingEvidenceByProjectId,
  compareProjectGrantModelingEvidenceForQueue,
  describeProjectGrantModelingReadiness,
  getProjectGrantModelingQueuePriority,
  resolveProjectGrantModelingQueuePosture,
  type ProjectGrantModelingEvidence,
} from "@/lib/grants/modeling-evidence";

function buildEvidence(args: {
  title: string;
  freshnessLabel?: "Packet current" | "Refresh recommended" | "No packet" | "Comparison evidence unassessed" | "Source evidence unassessed";
  readyComparisons?: number;
  indicatorDeltas?: number;
  comparisonBackedCount?: number;
}): ProjectGrantModelingEvidence {
  const freshnessLabel = args.freshnessLabel ?? "Packet current";
  return {
    projectId: `${args.title.toLowerCase().replace(/\s+/g, "-")}-project`,
    comparisonBackedCount: args.comparisonBackedCount ?? 1,
    leadComparisonReport: {
      id: `${args.title.toLowerCase().replace(/\s+/g, "-")}-report`,
      title: args.title,
      href: "/reports/report-1#packet-release-review",
      packetFreshness: {
        label: freshnessLabel,
        tone: freshnessLabel === "Packet current" ? "success" : "warning",
        detail:
          freshnessLabel === "Packet current"
            ? "Packet is current."
            : "Packet refresh is recommended before operators lean on it.",
      },
      comparisonAggregate: {
        comparisonSnapshotCount: args.readyComparisons ?? 1,
        readyComparisonSnapshotCount: args.readyComparisons ?? 1,
        indicatorDeltaCount: args.indicatorDeltas ?? 3,
        latestComparisonSnapshotUpdatedAt: "2026-04-14T17:30:00.000Z",
      },
      comparisonDigest: {
        headline: `${args.readyComparisons ?? 1} saved comparison · ${args.readyComparisons ?? 1} ready`,
        detail: `${args.indicatorDeltas ?? 3} indicator deltas are already summarized.`,
      },
    },
  };
}

describe("buildProjectGrantModelingEvidenceByProjectId", () => {
  it("uses shared source standing for the comparison-backed grant summary", () => {
    const report = { id: "report", project_id: "project", title: "Source-aware grant packet", updated_at: "2026-04-14", generated_at: "2026-04-14", latest_artifact_kind: "html" };
    const artifact = { report_id: report.id, generated_at: report.generated_at, metadata_json: {
      sourceContext: { scenarioSetLinks: [{ comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 3, updatedAt: "2026-04-13" }] }] },
    } };
    const shared = { label: "Source evidence unassessed", tone: "warning" as const, detail: "Crash evidence could not be checked." };
    const result = buildProjectGrantModelingEvidenceByProjectId([report], [artifact], new Map([[report.id, shared]]));
    expect(result.get("project")?.leadComparisonReport.packetFreshness).toEqual(shared);
    expect(describeProjectGrantModelingReadiness(result.get("project"))?.key).toBe("unassessed");
    expect(buildProjectGrantModelingEvidenceByProjectId([report], [artifact]).get("project")?.leadComparisonReport.packetFreshness.label).toBe("Source evidence unassessed");
    expect(buildProjectGrantModelingEvidenceByProjectId([report], [artifact], new Map()).get("project")?.leadComparisonReport.packetFreshness.label).toBe("Source evidence unassessed");
  });

  it("surfaces the lead comparison-backed packet for each project", () => {
    const evidenceByProjectId = buildProjectGrantModelingEvidenceByProjectId(
      [
        {
          id: "report-1",
          project_id: "project-1",
          title: "Mobility Grant Packet",
          updated_at: "2026-04-14T18:00:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          project_id: "project-1",
          title: "Older Packet",
          updated_at: "2026-04-10T18:00:00.000Z",
          generated_at: "2026-04-10T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-3",
          project_id: "project-2",
          title: "No Comparison Packet",
          updated_at: "2026-04-14T18:00:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      [
        {
          report_id: "report-1",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    {
                      status: "ready",
                      indicatorDeltaCount: 3,
                      updatedAt: "2026-04-14T17:30:00.000Z",
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          report_id: "report-2",
          generated_at: "2026-04-10T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    {
                      status: "ready",
                      indicatorDeltaCount: 1,
                      updatedAt: "2026-04-10T17:30:00.000Z",
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          report_id: "report-3",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [],
            },
          },
        },
      ],
      new Map([
        ["report-1", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-current", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-refresh", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-stale", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-thin", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
      ])
    );

    expect(evidenceByProjectId.size).toBe(1);
    const projectOneEvidence = evidenceByProjectId.get("project-1");

    expect(projectOneEvidence).toMatchObject({
      comparisonBackedCount: 2,
      leadComparisonReport: {
        id: "report-1",
        title: "Mobility Grant Packet",
        href: "/reports/report-1#packet-release-review",
        comparisonAggregate: {
          comparisonSnapshotCount: 1,
          readyComparisonSnapshotCount: 1,
          indicatorDeltaCount: 3,
        },
        comparisonDigest: {
          headline: "1 saved comparison · 1 ready",
        },
        packetFreshness: {
          label: "Packet current",
        },
      },
    });
    expect(projectOneEvidence?.leadComparisonReport.comparisonDigest.detail).toContain("3 indicator deltas");
    expect(evidenceByProjectId.has("project-2")).toBe(false);
  });

  it("prefers a fresher packet posture when choosing the lead supporting report", () => {
    const evidenceByProjectId = buildProjectGrantModelingEvidenceByProjectId(
      [
        {
          id: "report-refresh",
          project_id: "project-1",
          title: "Needs Refresh",
          updated_at: "2026-04-14T18:30:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-current",
          project_id: "project-1",
          title: "Current Packet",
          updated_at: "2026-04-14T17:00:00.000Z",
          generated_at: "2026-04-14T17:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      [
        {
          report_id: "report-refresh",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 2 }],
                },
              ],
            },
          },
        },
        {
          report_id: "report-current",
          generated_at: "2026-04-14T17:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 1 }],
                },
              ],
            },
          },
        },
      ],
      new Map([
        ["report-1", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-current", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-refresh", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-stale", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-thin", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
      ])
    );

    expect(evidenceByProjectId.get("project-1")?.leadComparisonReport.title).toBe("Current Packet");
    expect(evidenceByProjectId.get("project-1")?.leadComparisonReport.packetFreshness.label).toBe("Packet current");
  });

  it("classifies grant modeling readiness as decision-ready, stale, or thin", () => {
    const decisionReadyEvidence = buildProjectGrantModelingEvidenceByProjectId(
      [
        {
          id: "report-current",
          project_id: "project-1",
          title: "Current Packet",
          updated_at: "2026-04-14T18:00:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      [
        {
          report_id: "report-current",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    { status: "ready", indicatorDeltaCount: 2, updatedAt: "2026-04-14T17:30:00.000Z" },
                  ],
                },
              ],
            },
          },
        },
      ],
      new Map([
        ["report-1", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-current", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-refresh", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-stale", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-thin", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
      ])
    ).get("project-1");

    const staleEvidence = buildProjectGrantModelingEvidenceByProjectId(
      [
        {
          id: "report-stale",
          project_id: "project-2",
          title: "Stale Packet",
          updated_at: "2026-04-14T19:00:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      [
        {
          report_id: "report-stale",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    { status: "ready", indicatorDeltaCount: 1, updatedAt: "2026-04-14T17:30:00.000Z" },
                  ],
                },
              ],
            },
          },
        },
      ],
      new Map([
        ["report-1", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-current", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-refresh", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-stale", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-thin", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
      ])
    ).get("project-2");

    const thinEvidence = buildProjectGrantModelingEvidenceByProjectId(
      [
        {
          id: "report-thin",
          project_id: "project-3",
          title: "Thin Packet",
          updated_at: "2026-04-14T18:00:00.000Z",
          generated_at: "2026-04-14T18:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      [
        {
          report_id: "report-thin",
          generated_at: "2026-04-14T18:00:00.000Z",
          metadata_json: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  comparisonSnapshots: [
                    { status: "draft", indicatorDeltaCount: 0, updatedAt: "2026-04-14T17:30:00.000Z" },
                  ],
                },
              ],
            },
          },
        },
      ],
      new Map([
        ["report-1", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-current", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
        ["report-refresh", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-stale", { label: "Refresh recommended", tone: "warning" as const, detail: "Assessed changed fixture" }],
        ["report-thin", { label: "Packet current", tone: "success" as const, detail: "Assessed current fixture" }],
      ])
    ).get("project-3");

    expect(describeProjectGrantModelingReadiness(decisionReadyEvidence)).toMatchObject({
      key: "decision-ready",
      label: "Appears decision-ready",
      tone: "success",
    });
    expect(describeProjectGrantModelingReadiness(staleEvidence)).toMatchObject({
      key: "stale",
      label: "Refresh recommended",
      tone: "warning",
    });
    expect(describeProjectGrantModelingReadiness(thinEvidence)).toMatchObject({
      key: "thin",
      label: "Appears thin",
      tone: "neutral",
    });
  });
});

/**
 * MEASURED 2026-08-09 and closed the same day. A mutation sample of this file —
 * one of the oldest modeling-lane tests, last touched 2026-04-14 — killed 4 of 7
 * and left THREE survivors, each re-run against the whole 7,800-test suite to
 * confirm nothing anywhere caught them.
 *
 * Why it matters here rather than as a coverage statistic: this module decides
 * how strongly a project's modeling evidence is described to somebody choosing
 * whether to pursue a grant. Calling weak evidence "decision-ready", or
 * recommending "advance to pursue now" off thin support, puts modelling behind a
 * funding application that it cannot carry.
 *
 * The caveat itself turned out to be well guarded — emptying
 * `GRANT_MODELING_PLANNING_CAVEAT`, and narrowing it to drop "not proof of award
 * likelihood", were both killed by tests elsewhere in the suite. That is the
 * value of re-running a survivor against everything: two of the five apparent
 * holes were not holes.
 */
describe("decision-ready requires BOTH signals, and thin evidence recommends nothing", () => {
  it("does not call a packet decision-ready on ready comparisons alone", () => {
    /**
     * SURVIVOR 1. Dropping `indicatorDeltaCount > 0` from the conjunction
     * survived this file AND the whole suite. A packet can hold ready saved
     * comparisons while NOTHING MOVED between them — zero indicator deltas is
     * precisely the case where a comparison exists and shows nothing — and that
     * was describable as decision-ready planning support for a grant.
     */
    const readiness = describeProjectGrantModelingReadiness(
      buildEvidence({ title: "Comparisons but no deltas", readyComparisons: 2, indicatorDeltas: 0 })
    );

    expect(readiness?.key).toBe("thin");
    expect(readiness?.key).not.toBe("decision-ready");
  });

  it("does not call a packet decision-ready on indicator deltas alone", () => {
    // SURVIVOR 2, the same conjunction from the other side: deltas with no
    // READY comparison behind them are movement nobody has finished checking.
    const readiness = describeProjectGrantModelingReadiness(
      buildEvidence({ title: "Deltas but nothing ready", readyComparisons: 0, indicatorDeltas: 4 })
    );

    expect(readiness?.key).toBe("thin");
    expect(readiness?.key).not.toBe("decision-ready");
  });

  it("keeps both signals load-bearing rather than either one alone", () => {
    // The positive case, so the two assertions above cannot be satisfied by a
    // classifier that simply never returns decision-ready.
    const ready = describeProjectGrantModelingReadiness(
      buildEvidence({ title: "Both signals", readyComparisons: 2, indicatorDeltas: 4 })
    );
    expect(ready?.key).toBe("decision-ready");
  });

  it("does not recommend pursuing a grant off THIN modeling evidence", () => {
    /**
     * SURVIVOR 3, and the one with a consequence rather than a mislabel.
     * Widening the recommendation gate from `key === "decision-ready"` to
     * `key !== "stale"` survived the whole suite — so thin evidence would have
     * produced "advance this opportunity to pursue now because modeling posture
     * appears decision-ready", wording written for a case it is not in.
     *
     * Asserted on the recommended DECISION STATE and the wording, because the
     * wording is what an operator pastes into a funding rationale.
     */
    const thin = buildEvidence({ title: "Thin support", readyComparisons: 1, indicatorDeltas: 0 });
    const support = buildGrantDecisionModelingSupport(thin);

    expect(describeProjectGrantModelingReadiness(thin)?.key).toBe("thin");
    expect(support.recommendedDecisionState).not.toBe("pursue");
    for (const text of [
      support.summary,
      support.readinessNoteSuggestion,
      support.decisionRationaleSuggestion,
      support.recommendedNextActionSummary,
    ]) {
      expect(text).not.toMatch(/advance this opportunity to pursue now/i);
      expect(text).not.toMatch(/appears decision-ready/i);
    }
  });

  it("still recommends pursuing when the evidence IS decision-ready", () => {
    // Same reason as above: a refusal that refuses everything proves nothing.
    const ready = buildEvidence({ title: "Strong support", readyComparisons: 2, indicatorDeltas: 4 });
    const support = buildGrantDecisionModelingSupport(ready);

    expect(describeProjectGrantModelingReadiness(ready)?.key).toBe("decision-ready");
    expect(support.recommendedDecisionState).toBe("pursue");
  });
});

describe("grants modeling evidence queue posture", () => {
  it("ties all unassessed evidence even when only some comparison totals are readable", () => {
    const evidence = [
      null,
      buildEvidence({ title: "Two reports", freshnessLabel: "Source evidence unassessed", comparisonBackedCount: 2 }),
      buildEvidence({ title: "One report", freshnessLabel: "Comparison evidence unassessed" }),
      buildEvidence({ title: "More snapshots", freshnessLabel: "Source evidence unassessed", readyComparisons: 2 }),
      buildEvidence({ title: "More deltas", freshnessLabel: "Source evidence unassessed", indicatorDeltas: 9 }),
    ];
    for (const left of evidence) {
      for (const right of evidence) {
        expect(compareProjectGrantModelingEvidenceForQueue(left, right, {
          left: left === null, right: right === null,
        })).toBe(0);
      }
    }
  });

  it.each(["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"])(
    "orders equally urgent unassessed Grants entries by recency for input %s", (order) => {
      const evidence = new Map([
        ["B", buildEvidence({ title: "B", freshnessLabel: "Source evidence unassessed", comparisonBackedCount: 2 })],
        ["C", buildEvidence({ title: "C", freshnessLabel: "Source evidence unassessed" })],
      ]);
      const unavailable = new Set(["A"]);
      const rows = [...order].map((id) => ({
        id, project: { id, name: id }, workspace_id: "ws", program_id: null, project_id: id,
        title: id, opportunity_status: "open" as const, decision_state: "monitor" as const,
        agency_name: null, owner_label: null, cadence_label: null, expected_award_amount: 10,
        opens_at: null, closes_at: null, decision_due_at: null, fit_notes: null, readiness_notes: null,
        decision_rationale: null, decided_at: null, summary: null, programs: null, projects: null,
        updated_at: id === "C" ? "2026-04-13" : id === "A" ? "2026-04-12" : "2026-04-11",
        created_at: "2026-04-10",
      }));
      rows.sort((left, right) => compareFundingOpportunitiesForGrantsQueue(left, right, evidence, unavailable));
      expect(rows.map((row) => row.id)).toEqual(["C", "A", "B"]);
    }
  );

  it("maps readiness into queue posture in grants order", () => {
    const decisionReady = buildEvidence({ title: "Decision-ready packet" });
    const refreshRecommended = buildEvidence({
      title: "Stale packet",
      freshnessLabel: "Refresh recommended",
    });
    const thin = buildEvidence({
      title: "Thin packet",
      readyComparisons: 0,
      indicatorDeltas: 0,
    });

    expect(resolveProjectGrantModelingQueuePosture(decisionReady)).toBe("decision-ready");
    expect(resolveProjectGrantModelingQueuePosture(refreshRecommended)).toBe("refresh-recommended");
    expect(resolveProjectGrantModelingQueuePosture(thin)).toBe("thin");
    expect(resolveProjectGrantModelingQueuePosture(null)).toBe("no-visible-support");

    expect(getProjectGrantModelingQueuePriority(decisionReady)).toBeLessThan(
      getProjectGrantModelingQueuePriority(refreshRecommended)
    );
    expect(getProjectGrantModelingQueuePriority(refreshRecommended)).toBeLessThan(
      getProjectGrantModelingQueuePriority(thin)
    );
    expect(getProjectGrantModelingQueuePriority(thin)).toBeLessThan(
      getProjectGrantModelingQueuePriority(null)
    );
  });

  it("prefers stronger modeling evidence when two queue items share the same posture", () => {
    const stronger = buildEvidence({
      title: "Stronger packet",
      comparisonBackedCount: 2,
      readyComparisons: 2,
      indicatorDeltas: 5,
    });
    const weaker = buildEvidence({
      title: "Weaker packet",
      comparisonBackedCount: 1,
      readyComparisons: 1,
      indicatorDeltas: 2,
    });

    expect(compareProjectGrantModelingEvidenceForQueue(stronger, weaker)).toBeLessThan(0);
    expect(compareProjectGrantModelingEvidenceForQueue(weaker, stronger)).toBeGreaterThan(0);
  });
});

describe("buildGrantDecisionModelingSupport", () => {
  it("reuses the decision-ready recommendation wording for shared command surfaces", () => {
    const support = buildGrantDecisionModelingSupport(buildEvidence({ title: "Mobility Grant Packet" }), "Modeled Project");

    expect(support.recommendedNextActionTitle).toBe("Advance to pursue now");
    expect(support.recommendedDecisionState).toBe("pursue");
    expect(support.recommendedNextActionSummary).toContain(
      "Mobility Grant Packet appears decision-ready, so operators can advance this opportunity to pursue now while the packet is current."
    );
    expect(support.recommendedNextActionSummary).toContain(GRANT_MODELING_PLANNING_CAVEAT);
  });

  it("keeps the recommendation conservative when no modeling support is visible", () => {
    const support = buildGrantDecisionModelingSupport(null, "Modeled Project");

    expect(support.recommendedNextActionTitle).toBe("Keep monitoring or add support first");
    expect(support.recommendedDecisionState).toBe("monitor");
    expect(support.recommendedNextActionSummary).toContain(
      "No visible modeling-backed packet is linked yet"
    );
    expect(support.recommendedNextActionSummary).toContain(GRANT_MODELING_PLANNING_CAVEAT);
  });
});

// Unknown evidence remains a visible retained packet, without an invented change.
describe("unassessed grant modeling evidence", () => {
  it.each(["Comparison evidence unassessed", "Source evidence unassessed"] as const)("reviews %s without refresh or pursue advice", (label) => {
    const evidence = buildEvidence({ title: "Retained packet", freshnessLabel: label });
    evidence.leadComparisonReport.packetFreshness.detail = "Retained evidence has not been assessed.";
    const readiness = describeProjectGrantModelingReadiness(evidence);
    expect(readiness).toMatchObject({ key: "unassessed", label: "Modeling evidence unassessed", tone: "warning" });
    expect(readiness?.detail).toContain("Retained evidence has not been assessed.");
    const support = buildGrantDecisionModelingSupport(evidence);
    expect(support.title).toBe("Retained packet");
    expect(support.recommendedDecisionState).toBe("monitor");
    expect(support.recommendedNextActionTitle).toBe("Review unassessed supporting evidence");
    for (const text of [support.summary, support.readinessNoteSuggestion, support.decisionRationaleSuggestion, support.recommendedNextActionSummary]) {
      expect(text).toMatch(/unassessed/i);
      expect(text).toContain(GRANT_MODELING_PLANNING_CAVEAT);
      expect(text).not.toMatch(/refresh|stale|appears thin|no visible|decision-ready|advance.*pursue/i);
    }
  });

  it("places unknown queue evidence between stale and thin without changing known priorities", () => {
    const ready = buildEvidence({ title: "Ready" });
    const stale = buildEvidence({ title: "Stale", freshnessLabel: "Refresh recommended" });
    const unknown = buildEvidence({ title: "Unknown", freshnessLabel: "Source evidence unassessed" });
    const thin = buildEvidence({ title: "Thin", indicatorDeltas: 0 });
    expect(resolveProjectGrantModelingQueuePosture(unknown)).toBe("unassessed");
    expect([ready, stale, thin, null].map(getProjectGrantModelingQueuePriority)).toEqual([0, 1, 2, 3]);
    expect([thin, unknown, null, ready, stale].sort(compareProjectGrantModelingEvidenceForQueue)).toEqual([ready, stale, unknown, thin, null]);
  });

  it.each(["Refresh recommended", "No packet"] as const)("preserves refresh advice for known %s", (freshnessLabel) => {
    const evidence = buildEvidence({ title: "Known packet posture", freshnessLabel });
    expect(describeProjectGrantModelingReadiness(evidence)?.key).toBe("stale");
    expect(buildGrantDecisionModelingSupport(evidence)).toMatchObject({ recommendedDecisionState: "monitor", recommendedNextActionTitle: "Refresh supporting packet before final pursue language" });
  });
});
