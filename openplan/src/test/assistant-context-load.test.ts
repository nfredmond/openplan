import { invalidHistories, deposit as settlement } from "./helpers/request-receipt-rows";
import { chapterPacket } from "./helpers/rtp-chapter-packet";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { createPacketReader } from "@/lib/assistant/packet-reader";
vi.mock("server-only", () => ({}));
import { pagingFake } from "./helpers/paging-fake";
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
    count: 4,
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
              // The database refuses `id = null` for a uuid column.
              eq(_column: string, value: unknown) {
                return {
                  maybeSingle: async () =>
                    value === null
                      ? { data: null, error: { message: 'invalid input syntax for type uuid: "null"' } }
                      : { data: null },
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
                  order: () => ({ order: () => ({ limit: artifactOrder }) }),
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

  const paged = (data: unknown[]) => pagingFake(() => ({ data, error: null }), { serverCap: 1000 }).chain;
  const packetReports = paged([
    {
      id: "report-1",
      title: "2027 RTP Packet",
      generated_at: null,
      latest_artifact_kind: "html",
      updated_at: "2026-03-28T17:35:00.000Z",
    },
  ]);
  const packetArtifacts = paged([{ report_id: "report-1", generated_at: "2026-03-28T18:00:00.000Z" }]);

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

      if (table === "rtp_cycle_chapters") return paged([{ id: "chapter-1", status: "ready_for_review" }]);

      if (table === "project_rtp_cycle_links") {
        return paged([{ id: "link-1" }]);
      }

      if (table === "engagement_campaigns") {
        return paged([]);
      }

      if (table === "reports") {
        return packetReports;
      }

      if (table === "report_artifacts") {
        return packetArtifacts;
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
          range: async () => ({ data: [], error: null }),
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
  const reimbursementEq = async () => ({ data: [], count: 0, error: null });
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
              ? ["id", "project_id", "awarded_amount", "closure_basis", "spending_status", "closure_released_amount", "closed_at", "reopened_at"]
              : ["id", "funding_award_id", "amount", "status", "retention_amount", "retention_percent"]));
            expect(options?.count).toBe("exact");
            return {
              eq: (column: string, value: string) => {
                if (awards) {
                  expect([column, value]).toEqual(["program_id", "program-1"]);
                  const data = funding ? [{
                    id: "a", project_id: "project-1", awarded_amount: 1000, spending_status: "fully_spent", closure_basis: funding.basis,
                    closed_at: "2026-12-01T12:00:00Z", reopened_at: null, closure_released_amount: 400,
                  }] : [];
                  return { data, error: null, count: funding?.awardCount === undefined ? data.length : funding.awardCount };
                }
                expect([column, value]).toEqual(["workspace_id", "workspace-1"]);
                return {
                  in: async (key: string, ids: string[]) => {
                    expect([key, ids]).toEqual(["funding_award_id", ["a"]]);
                    const data = [{ id: "p", funding_award_id: "a", request_receipts: [], status: "paid", amount: 600, retention_amount: 0, retention_percent: 0 }];
                    return { data, error: null, count: funding?.invoiceCount === undefined ? data.length : funding.invoiceCount };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "funding_opportunities") {
        return {
          select(columns: string, options?: { count?: string }) {
            expect(columns.split(",").map((field) => field.trim())).toEqual(expect.arrayContaining([
              "id", "project_id", "title", "opportunity_status", "decision_state", "expected_award_amount",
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

function packetReader(state: "current" | "edited" | "unknown" | "program" = "current") {
  const updated_at = "2026-03-28T17:45:00.000Z";
  const report = {
    id: "report-1", title: state === "program" ? "Downtown Delivery Packet" : "2027 RTP Packet",
    workspace_id: "workspace-1", report_type: "board_packet", rtp_cycle_id: "cycle-1",
    project_id: null, updated_at, latest_artifact_kind: "html", generated_at: null,
  };
  const cycle = { id: "cycle-1", title: "2027 RTP", workspace_id: "workspace-1", status: "draft", updated_at };
  const db: Db = { reports: [report], rtp_cycles: [cycle] };
  const chapter = { id: "chapter", rtp_cycle_id: cycle.id, status: "complete", title: "Goals", content_markdown: "First", updated_at };
  const source = { reportOrigin: "rtp_cycle_packet", rtpCycleId: cycle.id, ...chapterPacket(db, report, [chapter]) };
  db.rtp_cycle_chapters = [state === "edited"
    ? { ...chapter, content_markdown: "Second", updated_at: "2026-03-29T17:45:00.000Z" } : chapter];
  db.report_artifacts = [{ id: "artifact-1", report_id: report.id, generated_at: "2026-03-28T18:00:00.000Z", metadata_json: {
    generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: updated_at },
    sourceContext: source,
  } }];
  const fake = createFakeSupabase(db, state === "unknown" ? { rtp_cycle_chapters: "offline" } : {});
  return { read: createPacketReader(fake.client), queries: fake.queries };
}

describe("loadAssistantContext", () => {
  it.each(["edited", "unknown"] as const)("shares one check across regional views and never recommends release for %s sources", async (state) => {
    const { read, queries } = packetReader(state);
    const expected = state === "edited" ? "Refresh recommended" : "Source evidence unassessed";
    const target = { workspaceId: "workspace-1", runId: null, baselineRunId: null };
    const [registry, cycle, report] = await Promise.all([
      loadAssistantContext(createRtpRegistrySupabaseStub(), "user-1", { ...target, kind: "rtp_registry", id: null }, read),
      loadAssistantContext(createRtpCycleSupabaseStub(), "user-1", { ...target, kind: "rtp_cycle", id: "cycle-1" }, read),
      loadAssistantContext(createSupabaseStub(), "user-1", { ...target, kind: "report", id: "report-1" }, read),
    ]);
    expect(queries.filter((q) => q.table === "reports")).toHaveLength(1);
    expect(registry).toMatchObject({ recommendedCycle: { packetFreshnessLabel: expected } });
    expect(cycle).toMatchObject({ packetSummary: { recommendedReport: { packetFreshness: { label: expected } } } });
    expect(report).toMatchObject({ report: { packetFreshness: { label: expected } } });
    for (const context of [registry!, cycle!, report!]) {
      expect(buildAssistantOperations(context).map((op) => op.workflowId)).not.toContain("rtp-packet-release");
      expect(buildAssistantOperations(context).map((op) => op.workflowId)).not.toContain("rtp-registry-release");
      expect(buildAssistantPreview(context).operatorCue?.title).not.toMatch(/release/i);
      if (state === "unknown") expect(buildAssistantOperations(context).map((op) => op.executeAction?.kind))
        .not.toEqual(expect.arrayContaining(["generate_report_artifact"]));
    }
  });

  it("prefers the latest artifact timestamp for report assistant preview posture", async () => {
    const context = await loadAssistantContext(createSupabaseStub(), "user-1", {
      kind: "report",
      id: "report-1",
      workspaceId: null,
      runId: null,
      baselineRunId: null,
    }, packetReader().read);

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("rtp_packet_report");

    if (!context || (context.kind !== "report" && context.kind !== "rtp_packet_report")) {
      throw new Error("Expected report context");
    }

    expect(context.artifactCount).toBe(4);
    expect(context.sourceContext).not.toHaveProperty("planRecord");
    expect(context.report.generatedAt).toBe("2026-03-28T18:00:00.000Z");
    expect(context.latestArtifact?.generatedAt).toBe("2026-03-28T18:00:00.000Z");
    // This packet has no project. That is not a project that failed to load.
    expect(context.unreadable ?? []).toEqual([]);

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
    }, packetReader().read);

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("rtp_registry");

    if (!context || context.kind !== "rtp_registry") {
      throw new Error("Expected RTP registry context");
    }

    expect(context.counts.noPacketCount).toBe(0);
    expect(context.recommendedCycle?.packetFreshnessLabel).toBe("Packet current");
    expect(context.defaultModelingCountyRunId).toBe("county-run-1");

    const preview = buildAssistantPreview(context);
    expect(preview.operatorCue).toMatchObject({
      title: "Review the board packet for 2027 RTP",
      detail: "Every board packet is current.",
    });
  });

  it("prefers latest artifact timing in RTP cycle packet posture", async () => {
    const context = await loadAssistantContext(createRtpCycleSupabaseStub(), "user-1", {
      kind: "rtp_cycle",
      id: "cycle-1",
      workspaceId: "workspace-1",
      runId: null,
      baselineRunId: null,
    }, packetReader().read);

    expect(context).not.toBeNull();
    expect(context?.kind).toBe("rtp_cycle");

    if (!context || context.kind !== "rtp_cycle") {
      throw new Error("Expected RTP cycle context");
    }

    expect(context.packetSummary.noPacketCount).toBe(0);
    expect(context.packetSummary.recommendedReport?.packetFreshness.label).toBe("Packet current");
    expect(context.defaultModelingCountyRunId).toBe("county-run-1");

    const preview = buildAssistantPreview(context);
    expect(preview.facts).toContain("2027 RTP Packet: Packet current.");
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
    expect(response.evidence).toContain("Funding gap: Unknown");
    expect(response.evidence).toContain(`Uninvoiced awards: ${fixture.assessed ? "$0" : "Unassessed"}`);
    expect(response.findings.join(" ").toLowerCase()).toContain(fixture.finding);
    expect(response.quickLinks?.some((link) => link.id === "program-advance-funding-opportunity")).toBe(false);
  });

  it("counts a primary project that is also listed once", async () => {
    const stub = createProgramSupabaseStub();
    const links = ["project-1", "project-2"].map((linked_id) => ({
      program_id: "program-1", link_type: "project_record", linked_id,
    }));
    const context = await loadAssistantContext(
      {
        ...stub,
        from: (table: string) =>
          table === "program_links"
            ? { select: () => ({ eq: async () => ({ data: links, error: null }) }) }
            : stub.from(table),
      } as ReturnType<typeof createProgramSupabaseStub>,
      "user-1",
      { kind: "program", id: "program-1", workspaceId: "workspace-1", runId: null, baselineRunId: null }
    );
    if (context?.kind !== "program") throw new Error("Expected program context");
    expect(context.linkageCounts.relatedProjects).toBe(2);
  });

  it("prefers latest artifact timing in program packet posture", async () => {
    const stub = createProgramSupabaseStub();
    const context = await loadAssistantContext({ from: (table: string) => table === "program_links"
      ? { select: () => ({ eq: async () => ({ data: [{ link_type: "report", linked_id: "report-1" }], error: null }) }) }
      : stub.from(table) }, "user-1", {
      kind: "program", id: "program-1", workspaceId: "workspace-1", runId: null, baselineRunId: null,
    }, packetReader("program").read);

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
        expect.stringMatching(/Report packet: Downtown Delivery Packet \(Packet current\)/),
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
  in: (column: string, values: string[]) => SuggestionQuery;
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
  invoiceRowsOutsideFilter?: boolean;
  shortInvoiceBatch?: number;
  packetError?: boolean;
  packetCount?: number | null;
  packetRows?: number;
  projectId?: string | null;
  profileProjectId?: string;
  profileError?: boolean;
  joinedProjectId?: string;
  expectedInvoiceBatches?: number;
};
const suggestionAward: SuggestionRow = {
  id: "award-suggested", project_id: "project-1", spending_status: "active",
  awarded_amount: 1000, match_amount: 0, currency_code: null,
  latest_handoff_revision_id: null, current_handoff_revision_id: null,
};
const suggestionInvoice: SuggestionRow = {
  id: "invoice-suggested", project_id: "project-1", funding_award_id: null, status: "draft", request_receipts: [],
  amount: 100, retention_percent: 0, retention_amount: 0, currency_code: "USD",
  award_handoff_revision_id: null, handoff_applicable_revision_id: null,
};

async function loadSuggestionFixture(kind: "project" | "program", fixture: SuggestionFixture = {}) {
  const awards = fixture.awards ?? [suggestionAward];
  const invoices = fixture.invoices ?? [suggestionInvoice];
  const opportunities = fixture.opportunities ?? [];
  const projectId = fixture.projectId === undefined ? "project-1" : fixture.projectId;
  const membership = { workspace_id: "workspace-1", role: "owner", workspaces: { id: "workspace-1", name: "QA" } };
  const project = { id: projectId, workspace_id: "workspace-1", name: "Test project", status: "active", plan_type: "corridor" };
  const program = { id: "program-1", workspace_id: "workspace-1", project_id: projectId,
    title: "Test package", status: "draft", program_type: "funding_program",
    projects: projectId ? { ...project, id: fixture.joinedProjectId ?? projectId } : null };
  const packets = Array.from({ length: fixture.packetRows ?? 0 }, (_, i) => ({ id: `packet-${i}` }));
  const sourceTables: Record<string, SuggestionResult> = {
    workspace_members: { data: membership, error: null },
    projects: { data: project, error: null },
    programs: { data: program, error: null },
    // The project read trusts the workspace row only when its id matches.
    workspaces: { data: { id: "workspace-1", stage_gate_template_id: null, stage_gate_template_version: null }, error: null },
    stage_gate_decisions: { data: [], count: 0, error: null },
    project_funding_profiles: { data: fixture.fundingNeedAmount === undefined ? null : {
      project_id: fixture.profileProjectId ?? projectId, funding_need_amount: fixture.fundingNeedAmount, local_match_need_amount: 0,
    }, error: fixture.profileError ? { message: "profile read denied" } : null },
    project_submittals: { data: packets, count: fixture.packetCount === undefined ? packets.length : fixture.packetCount,
      error: fixture.packetError ? { message: "packet read denied" } : null },
    funding_opportunities: { data: opportunities,
      ...(fixture.opportunityCountMissing ? {} : { count: fixture.opportunityCount === undefined ? opportunities.length : fixture.opportunityCount }),
      error: fixture.opportunityError ? { message: "opportunity read denied" } : null },
    funding_awards: { data: awards, count: fixture.awardCount === undefined ? awards.length : fixture.awardCount,
      error: fixture.awardError ? { message: "award read denied" } : null },
    billing_invoice_records: { data: invoices, count: fixture.invoiceCount === undefined ? invoices.length : fixture.invoiceCount,
      error: fixture.invoiceError ? { message: "invoice read denied" } : null },
  };
  const scopes: Array<[string, string, unknown]> = [];
  const invoiceBatches: string[][] = [];
  const client = {
    from(table: string) {
      const source = sourceTables[table] ?? { data: [], error: null };
      let result = source;
      const node: SuggestionQuery = {
        select(columns: string, options?: { count?: string }) {
          if (kind === "program" && table === "project_submittals") {
            expect(columns).toBe("id");
            expect(options?.count).toBe("exact");
          }
          if (table === "funding_awards" || table === "billing_invoice_records" || table === "funding_opportunities") {
            const fields = columns.split(",").map((field) => field.trim());
            const required = table === "funding_opportunities"
              ? ["id", "title", "opportunity_status", "decision_state", "closes_at", "decision_due_at", "expected_award_amount", "updated_at", "has_source_backed_issuance"]
              : table === "funding_awards"
              ? ["id", "project_id", "funding_opportunity_id", "awarded_amount", "match_amount", "spending_status",
                "latest_handoff_revision_id", "current_handoff_revision_id", "currency_code", "closure_basis", "closure_released_amount", "closed_at", "reopened_at"]
              : ["id", "funding_award_id", "status", "amount", "net_amount", "retention_amount", "retention_percent",
                "award_handoff_revision_id", "handoff_applicable_revision_id", "currency_code", "request_receipts:request_receipt_history"];
            if ((kind === "project" && table === "billing_invoice_records")
              || (kind === "program" && table === "funding_opportunities")) required.push("project_id");
            expect(fields).toEqual(expect.arrayContaining(required));
            expect(options?.count).toBe("exact");
            const keys = new Set(fields.map(field => field.split(":")[0]));
            result = { ...source, data: (source.data as SuggestionRow[]).map((row) =>
              Object.fromEntries(Object.entries(row).filter(([field]) => keys.has(field)))) };
          }
          return node;
        },
        eq(column: string, value: unknown) { scopes.push([table, column, value]); return node; },
        in: (column, ids) => {
          if (table === "billing_invoice_records") {
            expect(kind).toBe("program");
            expect(column).toBe("funding_award_id");
            invoiceBatches.push([...ids]);
            const selected = (result.data as SuggestionRow[]).filter((row) =>
              fixture.invoiceRowsOutsideFilter || ids.includes(String(row.funding_award_id)));
            result = { ...result, data: selected, count: fixture.shortInvoiceBatch === invoiceBatches.length
              ? selected.length + 1 : fixture.invoiceCount === undefined ? selected.length : fixture.invoiceCount };
          }
          return node;
        },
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
    kind, id: kind === "project" ? project.id! : "program-1", workspaceId: "workspace-1", runId: null, baselineRunId: null,
  });
  if (context?.kind !== kind || (context.kind !== "project" && context.kind !== "program")) {
    throw new Error("Expected funding suggestion context");
  }
  expect(scopes.filter(([table]) => table === "funding_awards")).toEqual([
    ["funding_awards", kind === "project" ? "project_id" : "program_id", kind === "project" ? projectId : "program-1"],
  ]);
  const invoiceScopes = scopes.filter(([table]) => table === "billing_invoice_records");
  if (kind === "project") {
    expect(invoiceScopes).toEqual([["billing_invoice_records", "project_id", projectId]]);
  } else {
    const expected = fixture.expectedInvoiceBatches ?? (awards.length ? 1 : 0);
    expect(invoiceBatches).toHaveLength(expected);
    expect(invoiceScopes).toEqual(Array.from({ length: expected }, () => ["billing_invoice_records", "workspace_id", "workspace-1"]));
    expect(invoiceBatches.flat()).toEqual(expected ? awards.map((row) => row.id) : []);
    expect(scopes.filter(([table]) => table === "project_submittals")).toEqual(projectId
      ? [["project_submittals", "project_id", projectId], ["project_submittals", "submittal_type", "reimbursement"]] : []);
  }
  expect(scopes.filter(([table]) => table === "funding_opportunities")).toEqual([
    ["funding_opportunities", kind === "project" ? "project_id" : "program_id", kind === "project" ? projectId : "program-1"],
  ]);
  // A project's context holds its own analysis runs, never the workspace's newest.
  if (kind === "project") {
    expect(scopes.filter(([table]) => table === "runs")).toEqual([["runs", "workspace_id", "workspace-1"], ["runs", "project_id", projectId]]);
  }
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
    const context = await loadSuggestionFixture("project", { invoices: [...history, { ...suggestionInvoice, currency_code: null }] });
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

  it.each(["award_handoff_revision_id", "handoff_applicable_revision_id", "funding_award_id"])("requires an explicitly unlinked request through %s", async (field) => {
    for (const value of ["revision-1", undefined]) {
      const context = await loadSuggestionFixture("project", { invoices: [{ ...suggestionInvoice, [field]: value }] });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
    }
  });

  it.each([["USD", "USD"], ["CAD", "CAD"], [null, "EUR"], [undefined, null], [null, undefined]])(
    "withholds a relink without comparable award and invoice currencies (%s, %s)", async (award, request) => {
      const context = await loadSuggestionFixture("project", {
        awards: [{ ...suggestionAward, currency_code: award }],
        invoices: [{ ...suggestionInvoice, currency_code: request }],
      });
      expect(context.fundingSummary.exactInvoiceAwardRelink).toBeNull();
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

const otherProjectAward = { ...suggestionAward, project_id: "project-2" };
const paidAgainstAward = {
  ...suggestionInvoice, id: "paid", funding_award_id: "award-suggested", project_id: "project-2", status: "paid", amount: 600,
};
const programRegister = "/grants#grants-awards-reimbursement";

describe("program award coverage across projects", () => {
  it.each([
    { opportunityError: true }, { opportunityCount: 1 }, { projectId: null, opportunityError: true },
  ])("keeps the other project's $400 balance when opportunity records fail %j", async (problem) => {
    const context = await loadSuggestionFixture("program", {
      ...problem, awards: [otherProjectAward], fundingNeedAmount: 5000, packetRows: 1,
      invoices: [paidAgainstAward, suggestionInvoice, {
        ...paidAgainstAward, id: "unrelated", funding_award_id: "another-program", project_id: "project-1", amount: 300,
      }],
    });
    expect(context.fundingSummary).toMatchObject({
      opportunityCount: null, awardRecordCount: null, gapAmount: null, awardsOnPrimaryProject: false,
      awardCount: 1, requestedReimbursementAmount: 600, uninvoicedAwardAmount: 400,
      reimbursementPacketCount: null, exactInvoiceAwardRelink: null,
    });
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.evidence).toEqual(expect.arrayContaining([
      "Funding opportunities: Unknown", "Funding gap: Unknown",
      "Award records needed: Unassessed", "Uninvoiced awards: $400",
    ]));
    const actions = buildAssistantOperations(context);
    expect(actions.find((link) => link.id === "program-reimbursement-lane")).toMatchObject({
      href: programRegister, approval: "review", executionMode: "navigate", statusLabel: "Uninvoiced $400",
    });
    expect(actions.some((link) => link.executeAction)).toBe(false);
    const chat = buildAssistantChatContextLines(context).join(" ");
    expect(chat).toContain("uninvoiced awards $400");
    expect(chat).toContain("These award balances cover the program.");
  });

  it.each([
    { projectId: "project-1" }, { projectId: null }, { projectId: "project-1", joinedProjectId: "project-2" },
  ])("keeps program money separate from a primary project and its packets %j", async (fixture) => {
    const context = await loadSuggestionFixture("program", {
      ...fixture, awards: [otherProjectAward, { ...suggestionAward, id: "small", awarded_amount: 250 }],
      fundingNeedAmount: 5000, invoices: [paidAgainstAward, { ...paidAgainstAward, id: "second", amount: 100,
        funding_award_id: "small", project_id: "project-1" }], packetRows: 2,
    });
    expect(context.fundingSummary).toMatchObject({
      awardCount: 2, awardsOnPrimaryProject: false, gapAmount: null, requestedReimbursementAmount: 700,
      uninvoicedAwardAmount: 550, reimbursementPacketCount: null, exactInvoiceAwardRelink: null,
    });
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.evidence).toContain("Uninvoiced awards: $550");
    expect(response.evidence).toContain("Primary project reimbursement packets: Unassessed");
    // With a linked project the target is known and the gap is not. With none there is no target to compare.
    expect(response.findings.includes("The funding gap could not be worked out.")).toBe(Boolean(fixture.projectId));
    expect(response.findings.join(" ")).toContain("$550 awarded and not yet invoiced.");
    expect(response.nextSteps.join(" ")).toContain(programRegister);
    expect(response.nextSteps.join(" ")).toContain("Review each program award and its invoices in Grants before choosing a project.");
    const preview = buildAssistantPreview(context);
    expect(preview.facts.join(" ")).toContain("$550 awarded and not yet invoiced.");
    expect(preview.operatorCue?.detail).toContain("each program award and its invoices in Grants");
    const actions = buildAssistantOperations(context);
    const review = actions.find((link) => link.id === "program-reimbursement-lane");
    expect(review?.href).toBe(programRegister);
    expect(review?.executeAction).toBeUndefined();
    expect(actions.find((link) => link.id === "program-create-reimbursement-record")).toBeUndefined();
    expect(JSON.stringify([response, preview, actions])).not.toMatch(/#project-invoices|#project-submittals|2 reimbursement packets|No uncovered linked-project/);
  });

  it("only compares the recorded need with program funding on the same project", async () => {
    const opportunity = {
      ...issuedOpportunity, project_id: "project-1", decision_state: "pursue", has_source_backed_issuance: false,
      expected_award_amount: 500, decision_due_at: null,
    };
    const fixture = {
      opportunities: [opportunity], fundingNeedAmount: 2500,
      invoices: [{ ...paidAgainstAward, project_id: "project-1" }],
    };
    const context = await loadSuggestionFixture("program", fixture);
    expect(context.fundingSummary).toMatchObject({
      fundingNeedAmount: 2500, gapAmount: 1000, awardsOnPrimaryProject: true, reimbursementPacketCount: 0, uninvoicedAwardAmount: 400,
    });
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.findings.join(" ")).toContain("Still uncovered after this program's awards and grants being pursued, not counting local match: $1,000.");
    expect(buildAssistantChatContextLines(context).join(" ")).toContain("Check other project funding separately.");
    expect(response.evidence).toContain("Primary project reimbursement packets: 0");
    expect(response.quickLinks?.find((link) => link.id === "program-create-reimbursement-record")?.executeAction)
      .toMatchObject({ kind: "create_project_record", projectId: "project-1", submittalType: "reimbursement" });
    expect(response.nextSteps.join(" ")).toContain("/projects/project-1#project-invoices");
    for (const issue of [
      { opportunities: [{ ...opportunity, project_id: "project-2" }] },
      { opportunities: [{ ...opportunity, project_id: null }] },
      { profileProjectId: "project-2" }, { profileError: true }, { joinedProjectId: "project-2" },
      { awards: [{ ...suggestionAward, project_id: null }] },
      { awards: [otherProjectAward] },
    ]) {
      const other = await loadSuggestionFixture("program", { ...fixture, ...issue });
      expect(other.fundingSummary.gapAmount).toBeNull();
      expect(other.fundingSummary.uninvoicedAwardAmount).toBe(400);
      if ("profileProjectId" in issue || "profileError" in issue) {
        expect(other.fundingSummary).toMatchObject({ fundingNeedAmount: null, projectNeedReadable: false });
        expect(buildAssistantOperations(other).some((link) => link.id === "program-create-funding-profile")).toBe(false);
      }
      if ("joinedProjectId" in issue || "awards" in issue) {
        expect(other.fundingSummary).toMatchObject({ awardsOnPrimaryProject: false, reimbursementPacketCount: null });
        expect(buildAssistantOperations(other).some((link) => link.id === "program-create-reimbursement-record")).toBe(false);
      }
    }
  });

  it.each([
    { packetCount: null }, { packetCount: 1 }, { packetError: true },
  ])("blocks a new primary project packet when that register is incomplete %j", async (problem) => {
    const context = await loadSuggestionFixture("program", problem);
    expect(context.fundingSummary).toMatchObject({ awardsOnPrimaryProject: true, reimbursementPacketCount: null, uninvoicedAwardAmount: 1000 });
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.evidence).toContain("Primary project reimbursement packets: Unassessed");
    expect(response.quickLinks?.find((link) => link.id === "program-create-reimbursement-record")).toBeUndefined();
    expect(response.quickLinks?.find((link) => link.id === "program-reimbursement-lane")?.href).toBe("/projects/project-1#project-invoices");
  });

  it("keeps the primary project packet count and unpaid retention distinct from gross invoicing", async () => {
    const context = await loadSuggestionFixture("program", { packetRows: 2,
      invoices: [{ ...paidAgainstAward, project_id: "project-1", retention_percent: 10, retention_amount: 60, net_amount: 540 }],
    });
    expect(context.fundingSummary).toMatchObject({
      awardsOnPrimaryProject: true, reimbursementPacketCount: 2, requestedReimbursementAmount: 540, uninvoicedAwardAmount: 400,
    });
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.evidence).toContain("Primary project reimbursement packets: 2");
    expect(response.evidence).toContain("Uninvoiced awards: $400");
    expect(response.quickLinks?.find((link) => link.id === "program-create-reimbursement-record")).toBeUndefined();
    expect(response.quickLinks?.find((link) => link.id === "program-reimbursement-lane")?.href).toBe("/projects/project-1#project-invoices");
    expect(buildAssistantPreview(context).facts.join(" ")).toContain("2 reimbursement packets started.");
  });

  it("keeps a project-only reimbursement answer on a failed opportunity read", async () => {
    const context = await loadSuggestionFixture("project", {
      opportunityError: true, invoices: [{ ...paidAgainstAward, project_id: "project-1" }],
    });
    const response = buildAssistantResponse(context, "project-funding");
    expect(response.evidence).toContain("Funding opportunities: Unknown");
    expect(response.evidence).toContain("Uninvoiced awards: $400");
    expect(response.evidence).toContain("Funding gap: Unknown");
    expect(response.nextSteps.join(" ")).toContain("/projects/project-1#project-funding-opportunities");
    expect(response.quickLinks?.flatMap((link) => link.executeAction ? [link.executeAction.kind] : []))
      .toEqual(["record_stage_gate_hold"]);
  });

  it.each(["program", "project"] as const)("withholds retained terms on a failed %s opportunity read", async (kind) => {
    const context = await loadSuggestionFixture(kind, {
      opportunityError: true, awards: [{ ...suggestionAward, currency_code: "CAD", latest_handoff_revision_id: "terms", current_handoff_revision_id: "terms" }],
      invoices: [{ ...paidAgainstAward, currency_code: "CAD", project_id: "project-1", award_handoff_revision_id: "terms" }],
    });
    expect(context.fundingSummary).toMatchObject({ requestedReimbursementAmount: null, uninvoicedAwardAmount: null });
    const response = buildAssistantResponse(context, `${kind}-funding`);
    expect(response.evidence).toContain("Uninvoiced awards: Unassessed");
    expect(response.findings.join(" ")).toContain("reimbursement is tracked on each award");
    expect(response.quickLinks?.flatMap((link) => link.executeAction ? [link.executeAction.kind] : []))
      .toEqual(kind === "project" ? ["record_stage_gate_hold"] : []);
  });

  for (const kind of ["project", "program"] as const) {
    const invoice = { id: "paid", project_id: "project-1", funding_award_id: suggestionAward.id, status: "paid", amount: 1000 };
    it.each(invalidHistories)(`withholds ${kind} reimbursement for $problem history on a later invoice`, async ({ fields }) => {
      const context = await loadSuggestionFixture(kind, {
        invoices: [{ ...invoice, id: "first", status: "rejected", request_receipts: [] }, { ...invoice, ...fields }],
      });
      expect(context.fundingSummary).toMatchObject({
        awardCount: 1, requestedReimbursementAmount: null, uninvoicedAwardAmount: null, reimbursementStatus: null,
      });
      expect(context.unreadable?.map(row => row.label)).toContain("reimbursement invoices");
    });

    it(`keeps the ${kind} award partially reimbursed for a $20 disallowance`, async () => {
      const context = await loadSuggestionFixture(kind, { invoices: [{ ...invoice, request_receipts: [settlement] }] });
      expect(context.fundingSummary).toMatchObject({ reimbursementStatus: "partially_paid", uninvoicedAwardAmount: 0 });
    });
  }

  it.each(["program", "project"] as const)("includes released retention in the %s payment status", async kind => {
    const context = await loadSuggestionFixture(kind, {
      awards: [{ ...suggestionAward, awarded_amount: 600 }],
      invoices: [{ ...paidAgainstAward, project_id: "project-1", retention_percent: 10, retention_amount: 60, net_amount: 540,
        request_receipts: [{ ...settlement, id: "release", kind: "retention", day: "2026-12-20", amount: "60.00", disallowed: "0.00",
          note: null, recorded_at: "2026-12-21T00:00:00Z" }] }],
    });
    expect(context.fundingSummary).toMatchObject({
      requestedReimbursementAmount: 540, uninvoicedAwardAmount: 0, reimbursementStatus: "paid", reimbursementNote: null,
    });
  });

  it.each(["program", "project"] as const)("keeps other currencies out of ordinary %s dollar balances", async (kind) => {
    for (const [awardCurrency, invoiceCurrency] of [["CAD", "CAD"], ["CAD", null], ["USD", "EUR"], [null, "CAD"]]) {
      const context = await loadSuggestionFixture(kind, {
        awards: [{ ...suggestionAward, currency_code: awardCurrency }],
        invoices: [{ ...paidAgainstAward, project_id: "project-1", currency_code: invoiceCurrency }],
        fundingNeedAmount: 5000,
      });
      expect(context.fundingSummary).toMatchObject({ requestedReimbursementAmount: null, uninvoicedAwardAmount: null });
      if (awardCurrency === "CAD") expect(context.fundingSummary.gapAmount).toBeNull();
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(response.evidence).toContain("Uninvoiced awards: Unassessed");
      expect(response.findings.join(" ")).toContain("Review currencies separately");
      expect(buildAssistantChatContextLines(context).join(" ")).toContain("Review currencies separately");
    }
    const explicit = await loadSuggestionFixture(kind, { awards: [{ ...suggestionAward, currency_code: "USD" }],
      invoices: [{ ...paidAgainstAward, project_id: "project-1" }], fundingNeedAmount: 5000 });
    expect(explicit.fundingSummary).toMatchObject({ requestedReimbursementAmount: null, uninvoicedAwardAmount: null, gapAmount: null });
    expect(explicit.fundingSummary.reimbursementNote).toContain("Check the award currency");
    const legacy = await loadSuggestionFixture(kind, { invoices: [{ ...paidAgainstAward, project_id: "project-1", currency_code: null }] });
    expect(legacy.fundingSummary.uninvoicedAwardAmount).toBe(400);
  });

  it("rejects the same receipt returned in separate program invoice batches", async () => {
    const awards = Array.from({ length: 101 }, (_, i) => ({ ...suggestionAward, id: `a-${i}` }));
    const invoices = [0, 100].map(i => ({
      ...paidAgainstAward, id: `i-${i}`, funding_award_id: `a-${i}`, amount: 1000, request_receipts: [settlement],
    }));
    const context = await loadSuggestionFixture("program", { awards, invoices, expectedInvoiceBatches: 2 });
    expect(context.fundingSummary).toMatchObject({ awardCount: 101, requestedReimbursementAmount: null });
  });

  it("reads every scoped invoice batch and withholds a truncated later batch", async () => {
    const awards = Array.from({ length: 101 }, (_, i) => ({ ...suggestionAward, id: `a-${i}`, awarded_amount: 10 }));
    const invoices = [0, 99, 100].map((i) => ({ ...paidAgainstAward, id: `i-${i}`, funding_award_id: `a-${i}`,
      project_id: "project-1", amount: 6 }));
    const fixture = { awards, invoices, expectedInvoiceBatches: 2 };
    const complete = await loadSuggestionFixture("program", fixture);
    expect(complete.fundingSummary).toMatchObject({
      awardCount: 101, requestedReimbursementAmount: 18, uninvoicedAwardAmount: 992, awardsOnPrimaryProject: true,
    });
    const partial = await loadSuggestionFixture("program", { ...fixture, shortInvoiceBatch: 2 });
    expect(partial.fundingSummary).toMatchObject({ awardCount: 101, requestedReimbursementAmount: null, uninvoicedAwardAmount: null });
    expect(buildAssistantResponse(partial, "program-funding").evidence).toContain("Uninvoiced awards: Unassessed");
    const duplicate = await loadSuggestionFixture("program", { ...fixture,
      invoices: [...invoices, { ...invoices[2], id: "i-0" }] });
    expect(duplicate.fundingSummary.uninvoicedAwardAmount).toBeNull();
  });

  it.each([
    { awardCount: null }, { awardCount: 2 }, { awardError: true },
    { awards: [suggestionAward, suggestionAward] },
    ...[null, "", " award", "a,b", undefined].map((id) => ({ awards: [{ ...suggestionAward, id }] })),
  ])("never queries invoices with incomplete or ambiguous program award keys %j", async (fixture) => {
    const context = await loadSuggestionFixture("program", { ...fixture, expectedInvoiceBatches: 0 });
    expect(context.fundingSummary).toMatchObject({ awardRecordsUnavailable: true, awardRecordCount: null,
      requestedReimbursementAmount: null, uninvoicedAwardAmount: null, awardsOnPrimaryProject: false, gapAmount: null });
    expect(buildAssistantResponse(context, "program-funding").evidence).toContain("Uninvoiced awards: Unassessed");
  });

  it.each([
    { invoiceCount: null }, { invoiceCount: 3 }, { invoiceError: true }, { invoices: [paidAgainstAward, paidAgainstAward] },
    { invoices: [{ ...paidAgainstAward, id: null }] }, { invoices: [{ ...paidAgainstAward, id: " " }] },
    { invoices: [suggestionInvoice], invoiceRowsOutsideFilter: true },
    { invoices: [{ ...paidAgainstAward, funding_award_id: "unrelated" }], invoiceRowsOutsideFilter: true },
  ])("refuses incomplete or out-of-scope program invoices %j", async (fixture) => {
    const context = await loadSuggestionFixture("program", { awards: [otherProjectAward], invoices: [paidAgainstAward], ...fixture });
    expect(context.fundingSummary).toMatchObject({ awardCount: 1, awardRecordsUnavailable: false, awardRecordCount: 0,
      requestedReimbursementAmount: null, uninvoicedAwardAmount: null, reimbursementStatus: null });
    const response = buildAssistantResponse(context, "program-funding");
    expect(response.evidence).toContain("Uninvoiced awards: Unassessed");
    expect(response.findings.join(" ")).toContain("award or invoice records are incomplete");
    expect(response.quickLinks?.find((link) => link.id === "program-reimbursement-lane")?.statusLabel).toBe("Balance unassessed");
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
      expect(response.findings.join(" ")).toContain("has no award record. Start with Documented grant.");
      expect(response.findings.join(" ")).not.toContain("marked pursue");
    }
    const statusOnly = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, opportunity_status: "awarded", has_source_backed_issuance: false }] });
    expect(statusOnly.fundingSummary.awardRecordCount).toBe(1);
    expect(statusOnly.fundingSummary.leadAwardOpportunity).toMatchObject({
      id: "opportunity-issued", status: "awarded", hasSourceBackedIssuance: false,
    });
    expect(statusOnly.fundingSummary.leadOpportunity).toBeNull();
    const decisionOnly = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, opportunity_status: "upcoming", decision_state: "awarded", has_source_backed_issuance: false }] });
    expect(decisionOnly.fundingSummary).toMatchObject({ awardRecordCount: 1, leadAwardOpportunity: { id: "opportunity-issued", decisionState: "awarded" } });
    const denied = await loadSuggestionFixture(kind, { awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, decision_state: "denied", has_source_backed_issuance: false }] });
    expect(denied.fundingSummary).toMatchObject({ awardRecordCount: 0, leadAwardOpportunity: null });
  });

  // A decision date was once read as a closing date here. It then stopped being
  // counted at all, so a decision due in five days went unmentioned.
  it.each(["project", "program"] as const)("counts a %s decision due soon apart from a closing call", async (kind) => {
    const inDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
    const pending = { ...issuedOpportunity, has_source_backed_issuance: false };
    const context = await loadSuggestionFixture(kind, {
      awards: [], invoices: [], opportunities: [
        { ...pending, id: "decide", title: "Decide soon", closes_at: inDays(60), decision_due_at: inDays(5) },
        { ...pending, id: "close", title: "Closes soon", closes_at: inDays(3), decision_due_at: null },
        { ...pending, id: "later", title: "Decide later", closes_at: inDays(60), decision_due_at: inDays(30) },
        // Closed to applicants, with the funder's answer due, as the Grants badge counts it.
        { ...pending, id: "with-funder", title: "Under review", opportunity_status: "closed", decision_state: "under_review", closes_at: inDays(-20), decision_due_at: inDays(13) },
      ],
    });
    expect(context.fundingSummary).toMatchObject({ closingSoonCount: 1, decisionSoonCount: 2, overdueDecisionCount: 0 });
    expect(buildAssistantChatContextLines(context).join("\n")).toContain("1 closing soon · 2 decisions due soon · 0 overdue decisions");
  });

  it.each(["project", "program"] as const)("preserves actual %s decisions and excludes issued rows from the lead and deadline queue", async (kind) => {
    const fresh = { ...issuedOpportunity, id: "opportunity-pending", title: "Pending grant", has_source_backed_issuance: false };
    const context = await loadSuggestionFixture(kind, {
      awards: [], invoices: [], opportunities: [issuedOpportunity, { ...issuedOpportunity, id: "issued-pursue", decision_state: "pursue" }, fresh],
    });
    expect(context.fundingSummary).toMatchObject({ opportunityCount: 3, openCount: 3, pursueCount: 0, awardRecordCount: 2, closingSoonCount: 1, overdueDecisionCount: 1 });
    expect(context.fundingSummary.leadOpportunity?.id).toBe("opportunity-pending");
    expect(context.fundingSummary.leadClosingOpportunity?.id).toBe("opportunity-pending");
    expect(context.fundingSummary.leadOverdueOpportunity?.id).toBe("opportunity-pending");
    const response = buildAssistantResponse(context, `${kind}-funding`);
    // The issued call marked pursue is won, so it is no longer one being pursued.
    expect(response.evidence.join(" ")).not.toContain("Pursue decisions");
    expect(response.summary).toContain("3 open or upcoming");
  });

  it.each(["project", "program"] as const)("keeps historical %s decisions without hiding an open grant", async (kind) => {
    const pending = { ...issuedOpportunity, id: "next", title: "Rural access", has_source_backed_issuance: false, closes_at: null, decision_due_at: null };
    // Won and archived calls are counted as the project page counts them: not as pursued.
    for (const [marked, prior] of [
      [0, { opportunity_status: "archived", has_source_backed_issuance: false }],
      [1, { opportunity_status: "closed", has_source_backed_issuance: false }],
      [1, { opportunity_status: "open", has_source_backed_issuance: false, closes_at: "2000-01-01" }],
      [0, { opportunity_status: "awarded", has_source_backed_issuance: false }],
      [0, { opportunity_status: "open", has_source_backed_issuance: true }],
    ] as const) {
      const context = await loadSuggestionFixture(kind, {
        awards: [], invoices: [], opportunities: [{ ...issuedOpportunity, ...prior, decision_state: "pursue" }, pending],
      });
      expect(context.fundingSummary).toMatchObject({ pursueCount: marked, activePursueCount: 0, leadOpportunity: { id: "next" } });
      expect(buildAssistantChatContextLines(context).join(" ")).toContain(`${marked} marked pursue · 0 active pursuits`);
      const action = buildAssistantOperations(context).find((item) => item.id === `${kind}-advance-funding-opportunity`);
      expect(action).toMatchObject({
        approval: "approval_required",
        executeAction: { kind: "update_funding_opportunity_decision", opportunityId: "next", decisionState: "pursue" },
      });
      expect(action?.reason).toContain("Review Rural access before deciding whether to pursue it.");
      const facts = buildAssistantPreview(context).facts.join(" ");
      expect(facts).toContain("Next to decide: Rural access.");
      const response = buildAssistantResponse(context, `${kind}-funding`);
      expect(response.evidence.includes("Pursue decisions: 1")).toBe(marked === 1);
      expect(response.findings).toContain("Next to decide: Rural access.");
    }
  });

  it.each(["project", "program"] as const)("does not suggest a second active %s pursuit", async (kind) => {
    const pending = { ...issuedOpportunity, id: "pending", has_source_backed_issuance: false, closes_at: null, decision_due_at: null };
    const context = await loadSuggestionFixture(kind, {
      awards: [], invoices: [], opportunities: [pending, { ...pending, id: "active", decision_state: "pursue" }],
    });
    expect(context.fundingSummary).toMatchObject({ pursueCount: 1, activePursueCount: 1, leadOpportunity: { id: "pending" } });
    expect(buildAssistantOperations(context).some((item) => item.id === `${kind}-advance-funding-opportunity`)).toBe(false);
    expect(buildAssistantPreview(context).facts.join(" ")).not.toContain("Next to decide");
    expect(buildAssistantResponse(context, `${kind}-funding`).findings.join(" ")).not.toContain("Next to decide");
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
    expect(expired.fundingSummary).toMatchObject({ overdueDecisionCount: 1, leadOverdueOpportunity: { id: "opportunity-issued" } });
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
      expect(response.summary).toBe("OpenPlan could not count the funding opportunities here. Check the full list before choosing what to pursue.");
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
