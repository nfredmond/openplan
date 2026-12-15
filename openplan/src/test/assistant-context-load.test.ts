import { buildAssistantChatContextLines } from "@/lib/assistant/chat-context";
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
import { buildAssistantOperations } from "@/lib/assistant/operations";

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

function createProgramSupabaseStub(funding?: {
  basis: string;
  invoiceCount?: number | null;
  awardCount?: number | null;
  opportunityCount?: number | null;
}) {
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
      if (table === "funding_opportunities") {
        return {
          select(columns: string, options?: { count?: string }) {
            expect(columns.split(",").map((field) => field.trim())).toEqual(expect.arrayContaining([
              "id", "title", "opportunity_status", "decision_state", "expected_award_amount",
              "closes_at", "decision_due_at", "updated_at", "has_source_backed_issuance",
            ]));
            expect(options?.count).toBe("exact");
            return {
              eq: async (column: string, value: string) => {
                expect([column, value]).toEqual(["program_id", "program-1"]);
                return { data: [], error: null, count: funding?.opportunityCount === undefined ? 0 : funding.opportunityCount };
              },
            };
          },
        };
      }
      if (table === "program_links" || table === "plans" || table === "engagement_campaigns") {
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
    expect(context.fundingSummary.opportunityCount).toBe(0);
    expect(context.fundingSummary.uninvoicedAwardAmount).toBe(fixture.assessed ? 0 : null);
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.findings.join(" ").toLowerCase()).toContain(fixture.finding);
    expect(response.findings.join(" ")).not.toContain("No committed award reimbursement gap");
    expect(response.evidence).toContain(`Uninvoiced awards: ${fixture.assessed ? "$0" : "Unassessed"}`);
  });

  it.each([
    { basis: "recorded_on_import", opportunityCount: null, finding: "closure", assessed: false },
    { basis: "reconciled_with_balance", opportunityCount: 1, finding: "financially closed", assessed: true },
    { basis: "reconciled_with_balance", opportunityCount: null, invoiceCount: 3, finding: "incomplete", assessed: false },
    { basis: "reconciled_with_balance", opportunityCount: null, awardCount: null, finding: "incomplete", assessed: false },
  ])("keeps independent reimbursement evidence when opportunities are incomplete for %j", async (fixture) => {
    const context = await loadAssistantContext(createProgramSupabaseStub(fixture), "user-1", {
      kind: "program", id: "program-1", workspaceId: "workspace-1", runId: null, baselineRunId: null,
    });
    if (context?.kind !== "program") throw new Error("Expected program context");
    expect(context.fundingSummary.opportunityCount).toBeNull();
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.evidence).toContain("Funding opportunities: Unknown");
    expect(response.evidence).toContain("Award records needed: Unassessed");
    expect(response.evidence).toContain("Gap after likely dollars: Unknown");
    expect(response.evidence).toContain(`Uninvoiced awards: ${fixture.assessed ? "$0" : "Unassessed"}`);
    expect(response.findings.join(" ").toLowerCase()).toContain(fixture.finding);
    expect(response.quickLinks?.some((link) => link.id === "program-advance-funding-opportunity")).toBe(false);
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

// Project funding fixtures are projected to the fields the loader actually requests.
type SuggestionRow = Record<string, unknown>;
type SuggestionResult = { data: unknown; error: { message: string } | null; count?: number | null };
type SuggestionQuery = {
  select: (columns: string, options?: { count?: string }) => SuggestionQuery;
  eq: (column: string, value: unknown) => SuggestionQuery;
  in: () => SuggestionQuery;
  order: () => SuggestionQuery;
  limit: () => SuggestionQuery;
  maybeSingle: () => Promise<SuggestionResult>;
  then: (resolve: (value: SuggestionResult) => unknown, reject: (reason: unknown) => unknown) => Promise<unknown>;
};
type SuggestionFixture = {
  awards?: SuggestionRow[];
  invoices?: SuggestionRow[];
  opportunities?: SuggestionRow[];
  opportunityCount?: number | null;
  opportunityCountMissing?: boolean;
  opportunityError?: boolean;
  fundingNeedAmount?: number;
  awardCount?: number | null;
  invoiceCount?: number | null;
  awardError?: boolean;
  invoiceError?: boolean;
  projectId?: string;
};
const suggestionAward: SuggestionRow = {
  id: "award-suggested", project_id: "project-1", spending_status: "active",
  awarded_amount: 1000, match_amount: 0, currency_code: "USD",
  latest_handoff_revision_id: null, current_handoff_revision_id: null,
};
const suggestionInvoice: SuggestionRow = {
  id: "invoice-suggested", project_id: "project-1", funding_award_id: null, status: "draft",
  amount: 100, retention_percent: 0, retention_amount: 0,
  award_handoff_revision_id: null, handoff_applicable_revision_id: null,
};

async function loadSuggestionFixture(kind: "project" | "program", fixture: SuggestionFixture = {}) {
  const awards = fixture.awards ?? [suggestionAward];
  const invoices = fixture.invoices ?? [suggestionInvoice];
  const opportunities = fixture.opportunities ?? [];
  const projectId = fixture.projectId ?? "project-1";
  const membership = { workspace_id: "workspace-1", role: "owner", workspaces: { id: "workspace-1", name: "QA" } };
  const project = { id: projectId, workspace_id: "workspace-1", name: "Test project", status: "active", plan_type: "corridor" };
  const program = { id: "program-1", workspace_id: "workspace-1", project_id: projectId,
    title: "Test package", status: "draft", program_type: "funding_program", projects: project };
  const sourceTables: Record<string, SuggestionResult> = {
    workspace_members: { data: membership, error: null },
    projects: { data: project, error: null },
    programs: { data: program, error: null },
    workspaces: { data: null, error: null },
    project_funding_profiles: { data: fixture.fundingNeedAmount === undefined ? null : { funding_need_amount: fixture.fundingNeedAmount, local_match_need_amount: 0 }, error: null },
    funding_opportunities: { data: opportunities,
      ...(fixture.opportunityCountMissing ? {} : { count: fixture.opportunityCount === undefined ? opportunities.length : fixture.opportunityCount }),
      error: fixture.opportunityError ? { message: "opportunity read denied" } : null },
    funding_awards: { data: awards, count: fixture.awardCount === undefined ? awards.length : fixture.awardCount,
      error: fixture.awardError ? { message: "award read denied" } : null },
    billing_invoice_records: { data: invoices, count: fixture.invoiceCount === undefined ? invoices.length : fixture.invoiceCount,
      error: fixture.invoiceError ? { message: "invoice read denied" } : null },
  };
  const scopes: Array<[string, string, unknown]> = [];
  const client = {
    from(table: string) {
      const source = sourceTables[table] ?? { data: [], error: null };
      let result = source;
      const node: SuggestionQuery = {
        select(columns: string, options?: { count?: string }) {
          if (table === "funding_awards" || table === "billing_invoice_records" || table === "funding_opportunities") {
            const fields = columns.split(",").map((field) => field.trim());
            const required = table === "funding_opportunities"
              ? ["id", "title", "opportunity_status", "decision_state", "closes_at", "decision_due_at", "expected_award_amount", "updated_at", "has_source_backed_issuance"]
              : table === "funding_awards"
              ? ["id", "funding_opportunity_id", "spending_status", "latest_handoff_revision_id", "current_handoff_revision_id"]
              : ["id", "funding_award_id", "status", "award_handoff_revision_id", "handoff_applicable_revision_id"];
            if (kind === "project" && table !== "funding_opportunities") required.push("project_id");
            expect(fields).toEqual(expect.arrayContaining(required));
            expect(options?.count).toBe("exact");
            result = { ...source, data: (source.data as SuggestionRow[]).map((row) =>
              Object.fromEntries(Object.entries(row).filter(([field]) => fields.includes(field)))) };
          }
          return node;
        },
        eq(column: string, value: unknown) { scopes.push([table, column, value]); return node; },
        in: () => node,
        order: () => node,
        limit: () => node,
        maybeSingle: async () => result,
        then: (resolve: (value: typeof result) => unknown, reject: (reason: unknown) => unknown) =>
          Promise.resolve(result).then(resolve, reject),
      };
      return node;
    },
  };
  const context = await loadAssistantContext(client, "user-1", {
    kind, id: kind === "project" ? projectId : "program-1", workspaceId: "workspace-1", runId: null, baselineRunId: null,
  });
  if (context?.kind !== kind || (context.kind !== "project" && context.kind !== "program")) {
    throw new Error("Expected funding suggestion context");
  }
  expect(scopes.filter(([table]) => table === "funding_awards" || table === "billing_invoice_records")).toEqual([
    ["funding_awards", kind === "project" ? "project_id" : "program_id", kind === "project" ? projectId : "program-1"],
    ["billing_invoice_records", "project_id", projectId],
  ]);
  expect(scopes.filter(([table]) => table === "funding_opportunities")).toEqual([
    ["funding_opportunities", kind === "project" ? "project_id" : "program_id", kind === "project" ? projectId : "program-1"],
  ]);
  return context;
}

describe("assistant conservative award suggestions", () => {
  it.each(["active", "not_started", "delayed"])("maps complete project reads to a suggested pair for %s awards", async (spending_status) => {
    const context = await loadSuggestionFixture("project", { awards: [{ ...suggestionAward, spending_status }] });
    expect(context.fundingSummary.exactInvoiceAwardRelink).toEqual({ invoiceId: "invoice-suggested", fundingAwardId: "award-suggested" });
  });

  it.each(["draft", "internal_review", "submitted", "approved_for_payment"])("retains the known active invoice status %s", async (status) => {
    const context = await loadSuggestionFixture("project", { invoices: [{ ...suggestionInvoice, status }] });
    expect(context.fundingSummary.exactInvoiceAwardRelink).toEqual({ invoiceId: "invoice-suggested", fundingAwardId: "award-suggested" });
  });

  it.each([null, undefined, "", "paused", "fully_spent", "ACTIVE"])("withholds a sole unknown or closed project award %s", async (spending_status) => {
    const context = await loadSuggestionFixture("project", { awards: [{ ...suggestionAward, spending_status }] });
    expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
  });

  it.each([null, undefined, "", "unknown", "paid", "rejected"])("withholds a terminal or unknown candidate invoice %s", async (status) => {
    const context = await loadSuggestionFixture("project", { invoices: [{ ...suggestionInvoice, status }] });
    expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
  });

  it.each(["fully_spent", null, "unknown", "active"])("counts every competing project award before checking status %s", async (spending_status) => {
    const other = { ...suggestionAward, id: "award-other", spending_status };
    for (const awards of [[suggestionAward, other], [other, suggestionAward]]) {
      const context = await loadSuggestionFixture("project", { awards });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it.each(["draft", "unknown", null])("counts potentially active unlinked invoice competition %s", async (status) => {
    const other = { ...suggestionInvoice, id: "invoice-other", status };
    for (const invoices of [[suggestionInvoice, other], [other, suggestionInvoice]]) {
      const context = await loadSuggestionFixture("project", { invoices });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it("keeps paid rejected and already linked invoice history without creating competition", async () => {
    const history = [
      { ...suggestionInvoice, id: "paid", status: "paid" },
      { ...suggestionInvoice, id: "rejected", status: "rejected" },
      { ...suggestionInvoice, id: "linked", funding_award_id: "award-suggested" },
    ];
    const context = await loadSuggestionFixture("project", { invoices: [...history, suggestionInvoice] });
    expect(context.fundingSummary.exactInvoiceAwardRelink).toEqual({ invoiceId: "invoice-suggested", fundingAwardId: "award-suggested" });
    const linked = await loadSuggestionFixture("project", { invoices: [history[2]] });
    expect(linked.fundingSummary.exactInvoiceAwardRelink).toBeNull();
  });

  it.each(["latest_handoff_revision_id", "current_handoff_revision_id"])("withholds retained award terms through %s", async (field) => {
    for (const value of ["revision-1", undefined]) {
      const context = await loadSuggestionFixture("project", { awards: [{ ...suggestionAward, [field]: value }] });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it.each(["award_handoff_revision_id", "handoff_applicable_revision_id"])("withholds retained invoice terms through %s", async (field) => {
    for (const value of ["revision-1", undefined]) {
      const context = await loadSuggestionFixture("project", { invoices: [{ ...suggestionInvoice, [field]: value }] });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it.each([null, undefined, "", " ", " padded "])("requires reliable row identifiers %s", async (id) => {
    for (const fixture of [{ awards: [{ ...suggestionAward, id }] }, { invoices: [{ ...suggestionInvoice, id }] }]) {
      const context = await loadSuggestionFixture("project", fixture);
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it.each([null, undefined, "", "other-project", " project-1 "])("requires recorded row project identity %s", async (project_id) => {
    for (const fixture of [{ awards: [{ ...suggestionAward, project_id }] }, { invoices: [{ ...suggestionInvoice, project_id }] }]) {
      const context = await loadSuggestionFixture("project", fixture);
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it.each(["awards", "invoices"] as const)("withholds a conflicting row outside the queried project in %s", async (table) => {
    const fixture = table === "awards"
      ? { awards: [suggestionAward, { ...suggestionAward, id: "award-other", project_id: "other-project" }] }
      : { invoices: [suggestionInvoice, { ...suggestionInvoice, id: "invoice-other", project_id: "other-project" }] };
    const context = await loadSuggestionFixture("project", fixture);
    expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
  });

  it("refuses an empty project target before reading any funding records", async () => {
    const from = vi.fn(() => { throw new Error("Unexpected read for an empty project"); });
    const context = await loadAssistantContext({ from }, "user-1", {
      kind: "project", id: "", workspaceId: "workspace-1", runId: null, baselineRunId: null,
    });
    expect(context).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });

  it.each([" ", " project-1 "])("requires reliable project anchor identity %s", async (projectId) => {
    const context = await loadSuggestionFixture("project", {
      projectId, awards: [{ ...suggestionAward, project_id: projectId }], invoices: [{ ...suggestionInvoice, project_id: projectId }],
    });
    expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
  });

  it.each([
    { awardCount: 2 }, { awardCount: null }, { invoiceCount: 2 }, { invoiceCount: null },
    { awardError: true }, { invoiceError: true }, { awards: [] }, { invoices: [] },
  ])("requires complete successful project financial sources %j", async (fixture) => {
    const context = await loadSuggestionFixture("project", fixture);
    expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
  });

  it("withholds a program-scoped candidate that cannot establish project uniqueness and preserves review navigation", async () => {
    for (const invoices of [[suggestionInvoice], [{ ...suggestionInvoice, status: "submitted", amount: 1000 }]]) {
      const context = await loadSuggestionFixture("program", { invoices });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
      const operations = buildAssistantOperations(context);
      expect(operations.find((action) => action.id === "program-link-invoice-award")).toBeUndefined();
      const review = operations.find((action) => action.id === "program-reimbursement-lane");
      expect(review?.href).toBe("/projects/project-1#project-invoices");
      expect(review?.approval).toBe("review");
      expect(review?.executeAction).toBeUndefined();
      expect(review?.reason).toContain("without preselecting a pair");
    }
  });
});

const issuedOpportunity: SuggestionRow = {
  id: "opportunity-issued", title: "Documented grant", opportunity_status: "open", decision_state: "monitor",
  has_source_backed_issuance: true, expected_award_amount: 10000,
  closes_at: new Date(Date.now() + 3 * 86400000).toISOString(), decision_due_at: "2000-01-01", updated_at: "2026-12-15",
};

describe("assistant issuance guidance from complete scoped reads", () => {
  it.each(["project", "program"] as const)("counts each issued or awarded %s opportunity once across administrative statuses", async (kind) => {
    for (const opportunity_status of ["open", "upcoming", "closed", "archived", "awarded", null]) {
      const context = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, opportunity_status }] });
      expect(context.fundingSummary.awardRecordCount).toBe(1);
      expect(context.fundingSummary.leadAwardOpportunity).toMatchObject({ id: "opportunity-issued", status: opportunity_status, hasSourceBackedIssuance: true });
      expect(context.fundingSummary.openCount).toBe(["open", "upcoming"].includes(opportunity_status ?? "") ? 1 : 0);
      expect(context.fundingSummary.pursueCount).toBe(0);
      expect(context.fundingSummary.closingSoonCount).toBe(0);
      expect(context.fundingSummary.overdueDecisionCount).toBe(0);
      expect(context.fundingSummary.leadOpportunity).toBeNull();
      expect(context.fundingSummary.leadClosingOpportunity).toBeNull();
      expect(context.fundingSummary.leadOverdueOpportunity).toBeNull();
      const operations = buildAssistantOperations(context);
      expect(operations.find((action) => action.id === `${kind}-record-awarded-funding`)).toMatchObject({ approval: "review" });
      expect(operations.find((action) => action.id === `${kind}-advance-funding-opportunity`)).toBeUndefined();
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(response.evidence).toContain("Award records needed: 1");
      expect(buildAssistantChatContextLines(context)).toContain("Award records needed: 1");
      expect(response.findings.join(" ")).toContain("Award record still needed for Documented grant");
      expect(response.findings.join(" ")).not.toContain("already marked pursue");
    }
    const statusOnly = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, opportunity_status: "awarded", has_source_backed_issuance: false }] });
    expect(statusOnly.fundingSummary.awardRecordCount).toBe(1);
    expect(statusOnly.fundingSummary.leadAwardOpportunity).toMatchObject({
      id: "opportunity-issued", status: "awarded", hasSourceBackedIssuance: false,
    });
    expect(statusOnly.fundingSummary.leadOpportunity).toBeNull();
  });

  it.each(["project", "program"] as const)("preserves actual %s decisions and excludes issued rows from the lead and deadline queue", async (kind) => {
    const fresh = { ...issuedOpportunity, id: "opportunity-pending", title: "Pending grant", has_source_backed_issuance: false };
    const context = await loadSuggestionFixture(kind, {
      awards: [], invoices: [], opportunities: [issuedOpportunity, { ...issuedOpportunity, id: "issued-pursue", decision_state: "pursue" }, fresh],
    });
    expect(context.fundingSummary).toMatchObject({ opportunityCount: 3, openCount: 3, pursueCount: 1, awardRecordCount: 2, closingSoonCount: 1, overdueDecisionCount: 1 });
    expect(context.fundingSummary.leadOpportunity?.id).toBe("opportunity-pending");
    expect(context.fundingSummary.leadClosingOpportunity?.id).toBe("opportunity-pending");
    expect(context.fundingSummary.leadOverdueOpportunity?.id).toBe("opportunity-pending");
    const response = buildAssistantResponse(context, `${kind}-funding`);
    expect(response.evidence).toContain("Pursue decisions: 1");
    expect(response.findings.join(" ")).toContain("3 open or upcoming");
  });

  it.each(["project", "program"] as const)("keeps historical %s decisions without hiding an open grant", async (kind) => {
    const pending = { ...issuedOpportunity, id: "next", title: "Rural access", has_source_backed_issuance: false, closes_at: null, decision_due_at: null };
    for (const prior of [
      { opportunity_status: "archived", has_source_backed_issuance: false },
      { opportunity_status: "closed", has_source_backed_issuance: false },
      { opportunity_status: "open", has_source_backed_issuance: false, closes_at: "2000-01-01" },
      { opportunity_status: "awarded", has_source_backed_issuance: false },
      { opportunity_status: "open", has_source_backed_issuance: true },
    ]) {
      const context = await loadSuggestionFixture(kind, {
        awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, ...prior, decision_state: "pursue" }, pending],
      });
      expect(context.fundingSummary).toMatchObject({ pursueCount: 1, activePursueCount: 0, leadOpportunity: { id: "next" } });
      expect(buildAssistantChatContextLines(context).join(" ")).toContain("1 marked pursue · 0 active pursuits");
      const action = buildAssistantOperations(context).find((item) => item.id === `${kind}-advance-funding-opportunity`);
      expect(action).toMatchObject({
        approval: "approval_required",
        executeAction: { kind: "update_funding_opportunity_decision", opportunityId: "next", decisionState: "pursue" },
      });
      expect(action?.reason).toContain("Review Rural access before deciding whether to pursue it.");
      const facts = buildAssistantPreview(context).facts.join(" ");
      expect(facts).toContain("Rural access is the lead grant decision to advance next.");
      expect(facts).not.toContain("marked pursue yet");
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(response.evidence).toContain("Pursue decisions: 1");
      expect(response.findings).toContain("Lead decision to advance: Rural access.");
    }
  });

  it.each(["project", "program"] as const)("does not suggest a second active %s pursuit", async (kind) => {
    const pending = { ...issuedOpportunity, id: "pending", has_source_backed_issuance: false, closes_at: null, decision_due_at: null };
    const context = await loadSuggestionFixture(kind, {
      awards: [], invoices: [], opportunities: [pending, { ...pending, id: "active", decision_state: "pursue" }],
    });
    expect(context.fundingSummary).toMatchObject({ pursueCount: 1, activePursueCount: 1, leadOpportunity: { id: "pending" } });
    expect(buildAssistantOperations(context).some((item) => item.id === `${kind}-advance-funding-opportunity`)).toBe(false);
    expect(buildAssistantPreview(context).facts.join(" ")).not.toContain("lead grant decision to advance");
    expect(buildAssistantResponse(context, `${kind}-funding`).findings.join(" ")).not.toContain("Lead decision to advance");
  });

  it.each(["project", "program"] as const)("only proposes pending %s grants with a current application window", async (kind) => {
    const pending = { ...issuedOpportunity, has_source_backed_issuance: false, closes_at: null, decision_due_at: null };
    for (const override of [
      { opportunity_status: "closed" }, { opportunity_status: null }, { closes_at: "2000-01-01" },
      ...["denied", "awarded", "skip", "under_review", "pursue", null].map((decision_state) => ({ decision_state })),
    ]) {
      const context = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...pending, ...override }] });
      expect(context.fundingSummary.leadOpportunity).toBeNull();
      expect(buildAssistantOperations(context).some((item) => item.id === `${kind}-advance-funding-opportunity`)).toBe(false);
    }
    const expired = await loadSuggestionFixture(kind, {
      awards: [], invoices: [], opportunities: [{ ...pending, closes_at: "2000-01-02", decision_due_at: "2000-01-01" }],
    });
    expect(expired.fundingSummary).toMatchObject({ overdueDecisionCount: 0, leadOverdueOpportunity: null });
    const upcoming = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...pending, opportunity_status: "upcoming" }] });
    expect(upcoming.fundingSummary.leadOpportunity?.id).toBe("opportunity-issued");
  });

  it.each(["project", "program"] as const)("recognizes an existing %s award link and does not reopen an issued decision", async (kind) => {
    const context = await loadSuggestionFixture(kind, { awards: [{ ...suggestionAward, funding_opportunity_id: "opportunity-issued" }], opportunities: [issuedOpportunity] });
    expect(context.fundingSummary.awardRecordCount).toBe(0);
    expect(context.fundingSummary.leadAwardOpportunity).toBeNull();
    expect(context.fundingSummary.leadOpportunity).toBeNull();
    const actions = buildAssistantOperations(context);
    expect(actions.find((action) => action.id === `${kind}-record-awarded-funding`)).toBeUndefined();
    expect(actions.find((action) => action.id === `${kind}-advance-funding-opportunity`)).toBeUndefined();
    if (kind === "project") {
      expect(context.fundingSummary.exactInvoiceAwardRelink).toEqual({ invoiceId: "invoice-suggested", fundingAwardId: "award-suggested" });
      expect(actions.find((action) => action.id === "project-link-invoice-award")?.executeAction?.kind).toBe("link_billing_invoice_funding_award");
    } else {
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
      expect(actions.find((action) => action.id === "program-link-invoice-award")).toBeUndefined();
      expect(actions.find((action) => action.id === "program-reimbursement-lane")?.executeAction).toBeUndefined();
    }
  });

  it.each(["project", "program"] as const)("keeps incomplete %s opportunity facts unknown and shows review guidance", async (kind) => {
    for (const fixture of [
      { opportunityError: true }, { opportunityCount: null }, { opportunityCount: 2 }, { opportunityCountMissing: true },
      { opportunities: [{ ...issuedOpportunity, has_source_backed_issuance: undefined }] },
      { opportunities: [{ ...issuedOpportunity, has_source_backed_issuance: null }] },
    ]) {
      const context = await loadSuggestionFixture(kind, { awards: [], invoices: [], fundingNeedAmount: 5000, opportunities: [issuedOpportunity], ...fixture });
      const chatLines = buildAssistantChatContextLines(context);
      expect(chatLines).toContain("Funding opportunities are unassessed. Review the register before recommending a decision.");
      expect(chatLines).toContain("The number of award records needed is unassessed.");
      expect(context.fundingSummary).toMatchObject({ opportunityCount: null, openCount: null, closingSoonCount: null, overdueDecisionCount: null, pursueCount: null, activePursueCount: null, awardRecordCount: null, gapAmount: null });
      expect(context.fundingSummary.leadOpportunity).toBeNull();
      expect(context.fundingSummary.leadAwardOpportunity).toBeNull();
      const actions = buildAssistantOperations(context);
      expect(actions.find((action) => action.id === `${kind}-create-funding-record`)).toBeUndefined();
      expect(actions.find((action) => action.id === `${kind}-advance-funding-opportunity`)).toBeUndefined();
      expect(actions.find((action) => action.id === `${kind}-record-awarded-funding`)).toBeUndefined();
      expect(actions.find((action) => action.id === `${kind}-review-funding-register`)).toMatchObject({ approval: "review" });
      const preview = buildAssistantPreview(context);
      expect(preview.stats.find((stat) => stat.label === "Funding")?.value).toBe("Unknown");
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(response.summary).toBe("Funding opportunities are unassessed. Review the full register and issuance records before choosing the next decision.");
      expect(response.evidence).toContain("Funding opportunities: Unknown");
      expect(response.evidence).toContain("Award records needed: Unassessed");
      expect(JSON.stringify([preview.facts, response])).not.toMatch(/null opportunit|0 linked funding|No funding opportunities are linked|No awarded opportunity is currently waiting/);
    }
  });

  it.each(["project", "program"] as const)("distinguishes a complete empty %s register from an unreadable one", async (kind) => {
    const context = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [] });
    expect(context.fundingSummary).toMatchObject({ opportunityCount: 0, awardRecordCount: 0, pursueCount: 0, opportunitiesUnavailable: false });
    expect(buildAssistantOperations(context).find((action) => action.id === `${kind}-create-funding-record`)?.executeAction?.kind).toBe("create_funding_opportunity");
    const unreadable = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [], opportunityError: true });
    expect(unreadable.fundingSummary.opportunityCount).toBeNull();
  });
});
