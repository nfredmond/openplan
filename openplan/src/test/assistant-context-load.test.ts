import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/operations/workspace-summary", () => ({
  loadWorkspaceOperationsSummaryForWorkspace: async () => ({
    posture: "under control",
    nextCommand: null,
    nextActions: [],
    commandQueue: [],
    counts: {
      queueDepth: 0,
      reportRefreshRecommended: 0,
      reportNoPacket: 0,
      rtpFundingReviewPackets: 0,
      projectFundingNeedAnchorProjects: 0,
      projectFundingSourcingProjects: 0,
      projectFundingDecisionProjects: 0,
      projectFundingAwardRecordProjects: 0,
      projectFundingReimbursementStartProjects: 0,
      projectFundingReimbursementActiveProjects: 0,
      projectFundingGapProjects: 0,
    },
  }),
}));

import { loadAssistantContext } from "@/lib/assistant/context";
import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";

type ModelingClaimDecisionQueryStub = {
  eq: () => ModelingClaimDecisionQueryStub;
  not: () => ModelingClaimDecisionQueryStub;
  order: () => { limit: () => Promise<{ data: Array<{ county_run_id: string }>; error: null }> };
};

function createModelingClaimDecisionsStub(countyRunId = "county-run-1") {
  const limit = async () => ({ data: [{ county_run_id: countyRunId }], error: null });
  const chain: ModelingClaimDecisionQueryStub = {
    eq: () => chain,
    not: () => chain,
    order: () => ({ limit }),
  };

  return {
    select: () => chain,
  };
}

function createSupabaseStub() {
  const reportMaybeSingle = async () => ({
    data: {
      id: "report-1",
      workspace_id: "workspace-1",
      project_id: null,
      rtp_cycle_id: "cycle-1",
      title: "Nevada County RTP Packet",
      report_type: "board_packet",
      status: "generated",
      summary: "Packet ready for review.",
      generated_at: null,
      latest_artifact_kind: "html",
      updated_at: "2026-03-28T17:45:00.000Z",
    },
  });

  const workspaceMembershipMaybeSingle = async () => ({
    data: {
      workspace_id: "workspace-1",
      role: "owner",
      workspaces: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
      },
    },
  });

  const rtpCycleMaybeSingle = async () => ({
    data: {
      id: "cycle-1",
      title: "2027 RTP",
      status: "draft",
      updated_at: "2026-03-28T17:30:00.000Z",
    },
  });

  const emptyOrdered = async () => ({ data: [] });

  const artifactOrder = async () => ({
    data: [
      {
        id: "artifact-1",
        artifact_kind: "html",
        generated_at: "2026-03-28T18:00:00.000Z",
        metadata_json: {},
      },
    ],
  });

  return {
    from(table: string) {
      if (table === "reports") {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: reportMaybeSingle,
                };
              },
            };
          },
        };
      }

      if (table === "workspace_members") {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      maybeSingle: workspaceMembershipMaybeSingle,
                    };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "rtp_cycles") {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: rtpCycleMaybeSingle,
                };
              },
            };
          },
        };
      }

      if (table === "projects") {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({ data: null }),
                };
              },
            };
          },
        };
      }

      if (table === "report_sections" || table === "report_runs") {
        return {
          select() {
            return {
              eq() {
                return {
                  order: emptyOrdered,
                };
              },
            };
          },
        };
      }

      if (table === "report_artifacts") {
        return {
          select() {
            return {
              eq() {
                return {
                  order: artifactOrder,
                };
              },
            };
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function createRtpRegistrySupabaseStub() {
  const workspaceMembershipMaybeSingle = async () => ({
    data: {
      workspace_id: "workspace-1",
      role: "owner",
      workspaces: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
      },
    },
  });

  const cyclesLimit = async () => ({
    data: [
      {
        id: "cycle-1",
        title: "2027 RTP",
        status: "draft",
        updated_at: "2026-03-28T17:30:00.000Z",
      },
    ],
  });

  const reportsOrder = async () => ({
    data: [
      {
        id: "report-1",
        rtp_cycle_id: "cycle-1",
        title: "2027 RTP Packet",
        generated_at: null,
        latest_artifact_kind: "html",
        updated_at: "2026-03-28T17:35:00.000Z",
      },
    ],
  });

  const artifactsIn = async () => ({
    data: [{ report_id: "report-1", generated_at: "2026-03-28T18:00:00.000Z" }],
  });

  return {
    from(table: string) {
      if (table === "workspace_members") {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return { maybeSingle: workspaceMembershipMaybeSingle };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "rtp_cycles") {
        return {
          select() {
            return {
              eq() {
                return {
                  order() {
                    return { limit: cyclesLimit };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "reports") {
        return {
          select() {
            return {
              in() {
                return {
                  eq() {
                    return { order: reportsOrder };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "report_artifacts") {
        return {
          select() {
            return {
              in: artifactsIn,
            };
          },
        };
      }

      if (table === "modeling_claim_decisions") {
        return createModelingClaimDecisionsStub();
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function createRtpCycleSupabaseStub() {
  const workspaceMembershipMaybeSingle = async () => ({
    data: {
      workspace_id: "workspace-1",
      role: "owner",
      workspaces: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
      },
    },
  });

  const cycleMaybeSingle = async () => ({
    data: {
      id: "cycle-1",
      workspace_id: "workspace-1",
      title: "2027 RTP",
      summary: "Countywide RTP update",
      status: "draft",
      geography_label: "Nevada County",
      horizon_start_year: 2027,
      horizon_end_year: 2050,
      adoption_target_date: null,
      public_review_open_at: null,
      public_review_close_at: null,
      updated_at: "2026-03-28T17:30:00.000Z",
    },
  });

  const eqArray = async (data: unknown[]) => ({ data, error: null });
  const packetReportsOrder = async () => ({
    data: [
      {
        id: "report-1",
        title: "2027 RTP Packet",
        generated_at: null,
        latest_artifact_kind: "html",
        updated_at: "2026-03-28T17:35:00.000Z",
      },
    ],
    error: null,
  });
  const artifactsIn = async () => ({
    data: [{ report_id: "report-1", generated_at: "2026-03-28T18:00:00.000Z" }],
    error: null,
  });

  return {
    from(table: string) {
      if (table === "workspace_members") {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return { maybeSingle: workspaceMembershipMaybeSingle };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "rtp_cycles") {
        return {
          select() {
            return {
              eq() {
                return { maybeSingle: cycleMaybeSingle };
              },
            };
          },
        };
      }

      if (table === "rtp_cycle_chapters") {
        return {
          select() {
            return {
              eq() {
                return eqArray([{ id: "chapter-1", status: "ready_for_review" }]);
              },
            };
          },
        };
      }

      if (table === "project_rtp_cycle_links") {
        return {
          select() {
            return {
              eq() {
                return eqArray([{ id: "link-1" }]);
              },
            };
          },
        };
      }

      if (table === "engagement_campaigns") {
        return {
          select() {
            return {
              eq() {
                return eqArray([]);
              },
            };
          },
        };
      }

      if (table === "reports") {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return { order: packetReportsOrder };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "report_artifacts") {
        return {
          select() {
            return {
              in: artifactsIn,
            };
          },
        };
      }

      if (table === "modeling_claim_decisions") {
        return createModelingClaimDecisionsStub();
      }

      // The financial element (20260805000003), which `loadRtpContext` now reads
      // so the copilot can speak about the plan the cycle page renders. Stubbed
      // as an empty, successful read rather than left unstubbed on purpose: an
      // unstubbed table reaches the throw below, and a thrown "Unexpected table"
      // is exactly the shape production once misclassified as a benign absence —
      // five reads failed on every run while the test stayed green
      // (rtp-packet-lifecycle, 2026-08-04).
      if (
        table === "rtp_horizon_bands" ||
        table === "rtp_financial_assumptions" ||
        table === "rtp_performance_measures"
      ) {
        const ordered: Record<string, unknown> = {
          order: () => ordered,
          then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(resolve),
        };
        return {
          select() {
            return { eq: () => ordered };
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function createProgramSupabaseStub(funding?: { basis: string; invoiceCount?: number | null; awardCount?: number | null }) {
  const workspaceMembershipMaybeSingle = async () => ({
    data: {
      workspace_id: "workspace-1",
      role: "owner",
      workspaces: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "starter",
      },
    },
  });

  const programMaybeSingle = async () => ({
    data: {
      id: "program-1",
      workspace_id: "workspace-1",
      project_id: "project-1",
      title: "Downtown Delivery Package",
      program_type: "funding_program",
      status: "draft",
      cycle_name: "FY 2027",
      sponsor_agency: "Nevada County",
      summary: "Program package for near-term delivery",
      nomination_due_at: null,
      adoption_target_at: null,
      projects: {
        id: "project-1",
        name: "Downtown Mobility Plan",
      },
      updated_at: "2026-03-28T17:40:00.000Z",
    },
  });

  const emptyEq = async () => ({ data: [], error: null });
  const emptyMaybeSingle = async () => ({ data: null, error: null });
  const projectReportsEq = async () => ({
    data: [
      {
        id: "report-1",
        title: "Downtown Delivery Packet",
        status: "generated",
        generated_at: null,
        latest_artifact_kind: "html",
        updated_at: "2026-03-28T17:45:00.000Z",
      },
    ],
    error: null,
  });
  const reimbursementEq = async () => ({ data: [], error: null });
  const artifactsIn = async () => ({
    data: [{ report_id: "report-1", generated_at: "2026-03-28T18:00:00.000Z" }],
    error: null,
  });

  return {
    from(table: string) {
      if (table === "workspace_members") {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return { maybeSingle: workspaceMembershipMaybeSingle };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "programs") {
        return {
          select() {
            return {
              eq() {
                return { maybeSingle: programMaybeSingle };
              },
            };
          },
        };
      }

      if (table === "funding_awards" || table === "billing_invoice_records") {
        const awards = table === "funding_awards";
        return {
          select(columns: string, options?: { count: string }) {
            const fields = columns.split(",").map((key) => key.trim());
            expect(fields).toEqual(expect.arrayContaining(awards
              ? ["id", "awarded_amount", "closure_basis", "spending_status", "closure_released_amount", "closed_at", "reopened_at"]
              : ["id", "funding_award_id", "amount", "status", "retention_amount", "retention_percent"]));
            expect(options?.count).toBe("exact");
            return {
              eq: async (column: string, value: string) => {
                expect([column, value]).toEqual(awards ? ["program_id", "program-1"] : ["project_id", "project-1"]);
                const data = !funding ? [] : awards ? [{
                  id: "a", awarded_amount: 1000, spending_status: "fully_spent", closure_basis: funding.basis,
                  closed_at: "2026-12-01T12:00:00Z", reopened_at: null, closure_released_amount: 400,
                }] : [{ id: "p", funding_award_id: "a", status: "paid", amount: 600, retention_amount: 0, retention_percent: 0 },
                  { id: "d", funding_award_id: null, status: "draft", amount: 100, retention_amount: 0, retention_percent: 0 }];
                const count = awards ? funding?.awardCount : funding?.invoiceCount;
                return { data, error: null, count: count === undefined ? data.length : count };
              },
            };
          },
        };
      }
      if (table === "program_links" || table === "plans" || table === "engagement_campaigns" || table === "funding_opportunities") {
        return {
          select() {
            return {
              eq: emptyEq,
            };
          },
        };
      }

      if (table === "project_submittals") {
        return {
          select() {
            return {
              eq() {
                return { eq: reimbursementEq };
              },
            };
          },
        };
      }

      if (table === "project_funding_profiles") {
        return {
          select() {
            return {
              eq() {
                return { maybeSingle: emptyMaybeSingle };
              },
            };
          },
        };
      }

      if (table === "reports") {
        return {
          select() {
            return {
              eq: projectReportsEq,
              in: emptyEq,
            };
          },
        };
      }

      if (table === "report_artifacts") {
        return {
          select() {
            return {
              in: artifactsIn,
            };
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

describe("loadAssistantContext", () => {
  it("prefers the latest artifact timestamp for report assistant preview posture", async () => {
    const context = await loadAssistantContext(createSupabaseStub(), "user-1", {
      kind: "report",
      id: "report-1",
      workspaceId: null,
      runId: null,
      baselineRunId: null,
    });

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("rtp_packet_report");

    if (!context || (context.kind !== "report" && context.kind !== "rtp_packet_report")) {
      throw new Error("Expected report context");
    }

    expect(context.report.generatedAt).toBe("2026-03-28T18:00:00.000Z");
    expect(context.latestArtifact?.generatedAt).toBe("2026-03-28T18:00:00.000Z");

    const preview = buildAssistantPreview(context);

    expect(preview.stats).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Packet", value: "Packet current" })])
    );
  });

  it("prefers latest artifact timing in RTP registry posture", async () => {
    const context = await loadAssistantContext(createRtpRegistrySupabaseStub(), "user-1", {
      kind: "rtp_registry",
      id: null,
      workspaceId: "workspace-1",
      runId: null,
      baselineRunId: null,
    });

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("rtp_registry");

    if (!context || context.kind !== "rtp_registry") {
      throw new Error("Expected RTP registry context");
    }

    expect(context.counts.noPacketCount).toBe(0);
    expect(context.recommendedCycle?.packetFreshnessLabel).toBe("Packet current");
    expect(context.defaultModelingCountyRunId).toBe("county-run-1");

    const preview = buildAssistantPreview(context);
    expect(preview.facts).toEqual(
      expect.arrayContaining([expect.stringMatching(/Suggested cycle: 2027 RTP \(Packet current\)/i)])
    );
  });

  it("prefers latest artifact timing in RTP cycle packet posture", async () => {
    const context = await loadAssistantContext(createRtpCycleSupabaseStub(), "user-1", {
      kind: "rtp_cycle",
      id: "cycle-1",
      workspaceId: "workspace-1",
      runId: null,
      baselineRunId: null,
    });

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("rtp_cycle");

    if (!context || context.kind !== "rtp_cycle") {
      throw new Error("Expected RTP cycle context");
    }

    expect(context.packetSummary.noPacketCount).toBe(0);
    expect(context.packetSummary.recommendedReport?.packetFreshness.label).toBe("Packet current");
    expect(context.defaultModelingCountyRunId).toBe("county-run-1");

    const preview = buildAssistantPreview(context);
    expect(preview.facts).toEqual(
      expect.arrayContaining([expect.stringMatching(/Suggested packet: 2027 RTP Packet \(Packet current\)/i)])
    );
  });

  it.each([
    { basis: "recorded_on_import", finding: "closure", assessed: false },
    { basis: "reconciled_with_balance", finding: "financially closed", assessed: true },
    { basis: "reconciled_with_balance", invoiceCount: 3, finding: "incomplete", assessed: false },
    { basis: "reconciled_with_balance", awardCount: null, finding: "incomplete", assessed: false },
  ])("preserves award evidence in program answers for %j", async (fixture) => {
    const context = await loadAssistantContext(createProgramSupabaseStub(fixture), "user-1", {
      kind: "program", id: "program-1", workspaceId: "workspace-1", runId: null, baselineRunId: null,
    });
    if (context?.kind !== "program") throw new Error("Expected program context");
    expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    expect(context.fundingSummary.uninvoicedAwardAmount).toBe(fixture.assessed ? 0 : null);
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.findings.join(" ").toLowerCase()).toContain(fixture.finding);
    expect(response.findings.join(" ")).not.toContain("No committed award reimbursement gap");
    expect(response.evidence).toContain(`Uninvoiced awards: ${fixture.assessed ? "$0" : "Unassessed"}`);
  });

  it("prefers latest artifact timing in program packet posture", async () => {
    const context = await loadAssistantContext(createProgramSupabaseStub(), "user-1", {
      kind: "program",
      id: "program-1",
      workspaceId: "workspace-1",
      runId: null,
      baselineRunId: null,
    });

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("program");

    if (!context || context.kind !== "program") {
      throw new Error("Expected program context");
    }

    expect(context.packetSummary.noPacketCount).toBe(0);
    expect(context.packetSummary.recommendedReport?.packetFreshness.label).toBe("Packet current");

    const preview = buildAssistantPreview(context);
    expect(preview.facts).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Suggested packet: Downtown Delivery Packet \(Packet current\)/i),
      ])
    );
  });
});
