import { invalidHistories, deposit as settlement } from "./helpers/request-receipt-rows";
import { comparableAwardFunding } from "@/lib/grants/award-handoff";
import { chapterPacket } from "./helpers/rtp-chapter-packet";
import { buildAssistantOperations } from "@/lib/assistant/operations";
import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";
import { buildAssistantChatContextLines } from "@/lib/assistant/chat-context";
import type { WorkspaceAssistantContext } from "@/lib/assistant/context";
import { createWorkspaceOperationsSupabaseStub } from "./helpers/workspace-operations-stub";
import { createFakeSupabase } from "./helpers/fake-my-work-tables";
import { buildFreshnessDb, FRESH_P1, FRESH_WS, GENERATED, LATER, trackRtpCycle } from "./helpers/report-freshness-fixtures";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";
import {
  buildWorkspaceOperationsSummary,
  loadWorkspaceOperationsSummaryForWorkspace,
  parseStoredRtpFundingReview,
  type WorkspaceOperationsSupabaseLike,
} from "@/lib/operations/workspace-summary";

function assistantWorkspace(operationsSummary: WorkspaceAssistantContext["operationsSummary"]): WorkspaceAssistantContext {
  return {
    kind: "workspace", workspace: { id: "workspace-1", name: "Planning", role: "owner" },
    recentProject: null, recentRuns: [], currentRun: null, baselineRun: null,
    transit: { readable: true, feeds: [], staleRefetchableFeed: null }, operationsSummary,
  };
}

describe("workspace summary RTP funding review", () => {
  it.each([
    ["funding awards", "funding_awards"], ["project funding profiles", "project_funding_profiles"],
    ["funding opportunities", "funding_opportunities"], ["grant reimbursement invoices", "billing_invoice_records"],
  ])("marks duplicate %s unreadable", async (label, table) => {
    const row = { id: "a", project_id: "p", request_receipts: [], match_amount: 50000, awarded_amount: 200000, has_source_backed_issuance: false };
    const source = createWorkspaceOperationsSupabaseStub({ [table]: [row, row] });
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(source, "workspace-1");
    expect(summary.moduleObservations?.unreadable).toContainEqual({ label, message: expect.stringContaining("incomplete") });
  });

  const invoice = { id: "claim", project_id: "p", funding_award_id: "a", status: "paid", amount: 1000 };
  function withInvoices(rows: unknown[]) {
    return loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery" }],
      funding_awards: [{ id: "a", project_id: "p", awarded_amount: 1000, spending_status: "active" }],
      billing_invoice_records: rows,
      client_invoices: [{ id: "client", status: "draft" }],
    }), "workspace-1");
  }

  it.each(invalidHistories)("withholds reimbursement advice when a later history is $problem", async ({ fields }) => {
    const summary = await withInvoices([{ ...invoice, id: "first", request_receipts: [] }, { ...invoice, ...fields }]);
    expect(summary.moduleObservations?.unreadable?.map(row => row.label)).toEqual(["grant reimbursement invoices"]);
    expect(summary.reimbursementNotice).toMatch(/unassessed/);
    const actions = summary.fullCommandQueue.map(row => row.key);
    expect(actions).toContain("advance-client-invoice-drafts");
    expect(actions).not.toContain("advance-project-reimbursement-invoicing");
  });

  it("keeps a $980 payment with $20 disallowed in review and accepts a legacy payment", async () => {
    const adjusted = await withInvoices([{ ...invoice, request_receipts: [settlement] }]);
    expect(adjusted.counts.projectFundingReimbursementActiveProjects).toBe(1);
    const legacy = await withInvoices([{ ...invoice, request_receipts: [] }]);
    expect(legacy.reimbursementNotice).toBeNull();
    expect(legacy.counts.projectFundingReimbursementActiveProjects).toBe(0);
  });

  it.each([
    { awardCount: 1, invoiceCount: 0, starts: 1, missing: null },
    { awardCount: 2, invoiceCount: 0, starts: 0, missing: "funding awards" },
    { awardCount: 1, invoiceCount: 1, starts: 0, missing: "grant reimbursement invoices" },
    { awardCount: 1, invoiceCount: null, starts: 0, missing: "grant reimbursement invoices" },
  ])("only queues reimbursement with complete award and invoice reads %j", async ({ awardCount, invoiceCount, starts, missing }) => {
    const supabase = createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      project_funding_profiles: [{ project_id: "p", funding_need_amount: 1000, local_match_need_amount: 0 }],
      funding_awards: { count: awardCount, rows: [{
        id: "a", project_id: "p", title: "Award", awarded_amount: 1000, spending_status: "active",
      }] },
      billing_invoice_records: { count: invoiceCount, rows: [] },
    });
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    expect(summary.counts.projectFundingReimbursementStartProjects).toBe(starts);
    expect(summary.counts.projectFundingReimbursementActiveProjects).toBe(0);
    expect(summary.counts.projectFundingGapProjects).toBe(0);
    const context = assistantWorkspace(summary);
    const preview = buildAssistantPreview(context);
    const chat = buildAssistantChatContextLines(context).join(" ");
    const funding = buildAssistantResponse(context, "workspace-funding");
    if (missing === "funding awards") {
      expect(preview.stats).toContainEqual({ label: "Gap projects", value: "Unassessed" });
      expect(chat).toContain("funding gaps unassessed");
      expect(funding.summary).toContain("Funding gaps could not be assessed");
      expect(JSON.stringify(funding)).not.toContain("No project shows a funding gap");
    } else {
      expect(chat).toContain("0 projects with funding gaps");
      expect(JSON.stringify(funding)).not.toContain("Funding gaps could not be assessed");
    }
    if (missing) {
      expect(summary.moduleObservations?.unreadable).toContainEqual({
        label: missing, message: expect.stringContaining("incomplete"),
      });
    } else {
      expect(summary.moduleObservations?.unreadable).toEqual([]);
    }
  });

  it.each(["absent profile", "clipped profiles", "missing project", "import without profile"])(
    "assesses reimbursement from award records even with %s", async (mode) => {
      const missingProject = mode === "missing project";
      const imported = mode === "import without profile";
      const source = createWorkspaceOperationsSupabaseStub({
        projects: missingProject ? [] : [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
        project_funding_profiles: mode === "clipped profiles" ? { rows: [], count: 1 } : [],
        funding_opportunities: mode === "clipped profiles" ? [{
          id: "op", project_id: "p", title: "Program", has_source_backed_issuance: false, opportunity_status: "archived", decision_state: "skip",
        }] : [],
        funding_awards: [{
          id: "a", project_id: "p", title: "Award", awarded_amount: 1000,
          spending_status: imported ? "fully_spent" : "active", closure_basis: imported ? "recorded_on_import" : null,
          closed_at: imported ? "2026-12-01T12:00:00Z" : null,
        }],
      });
      const summary = await loadWorkspaceOperationsSummaryForWorkspace(source, "workspace-1");
      expect(summary.headline).not.toMatch(/queue is clear/i);
      if (missingProject || imported) {
        expect(summary.nextCommand).toBeNull();
        expect(summary.detail).toMatch(/unassessed/);
      } else {
        expect(summary.nextCommand?.key).toBe("start-project-reimbursement-packets");
        expect(summary.nextCommand?.detail).toContain("$1,000");
      }
      if (mode === "clipped profiles") {
        expect(summary.counts.projectFundingNeedAnchorProjects).toBe(0);
        expect(buildAssistantChatContextLines(assistantWorkspace(summary)).join(" ")).toContain("funding gaps unassessed");
        expect(summary.moduleObservations?.unreadable).toContainEqual({
          label: "project funding profiles", message: expect.stringContaining("incomplete"),
        });
      }
    }
  );

  it.each([false, true])("qualifies Copilot counts for an imported closure, with client work %s", async (withWork) => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      funding_awards: [{
        id: "award", project_id: "p", title: "Import", awarded_amount: 1000,
        spending_status: "fully_spent", closure_basis: "recorded_on_import", closed_at: "2026-12-01T12:00:00Z",
      }],
      client_invoices: withWork ? [{ id: "client", status: "draft" }] : [],
    }), "workspace-1");
    expect(summary.readNotice).toBeNull();
    expect(summary.reimbursementNotice).toMatch(/unassessed/);
    const context = assistantWorkspace(summary);
    const expected = withWork ? "1 visible" : "Unassessed";
    const chat = buildAssistantChatContextLines(context).join(" ");
    expect(buildAssistantPreview(context).stats).toContainEqual({ label: "Queue", value: expected });
    expect(chat).toContain(`Command queue depth: ${expected}`);
    expect(chat).toContain(summary.reimbursementNotice ?? "missing explanation");
    if (withWork) expect(chat).toContain("Advance draft client invoices");
  });

  it("keeps reimbursement links and approval requirements beyond the workspace preview", async () => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      funding_awards: [{ id: "award", project_id: "p", title: "Active award", awarded_amount: 1000, spending_status: "active" }],
    }), "workspace-1");
    expect(summary.fullCommandQueue.map((item) => item.key)).toEqual(["start-project-reimbursement-packets"]);
    const preview = [
      "refresh-report-packets", "generate-first-packets", "review-current-report-packets",
      "moderate-engagement-comments", "resolve-failed-model-runs",
    ].map((key, priority) => ({ key, priority, title: key, href: "/dashboard", tone: "info" as const, detail: key, badges: [] }));
    const context = assistantWorkspace({
      ...summary, commandQueue: preview, nextCommand: preview[0],
      fullCommandQueue: [...preview, ...summary.fullCommandQueue], counts: { ...summary.counts, queueDepth: 6 },
    });
    const href = "/grants?focusProjectId=p#grants-reimbursement-composer";
    const response = buildAssistantResponse(context, "workspace-funding");
    expect(response.nextSteps.join(" ")).toContain(href);
    expect(response.quickLinks?.find((link) => link.id === "workspace-create-reimbursement-record")).toMatchObject({
      href, approval: "approval_required", executeAction: { kind: "create_project_record", projectId: "p", status: "draft" },
    });
    const grants = buildAssistantOperations({ ...context, kind: "grants" });
    expect(grants.find((link) => link.id === "grants-lane-award-invoicing")).toMatchObject({
      approval: "review", href: expect.stringContaining("projectId=p"),
    });
  });

  it.each([200, 201, null])("requires an exact submittal window before reimbursement advice, count %s", async (count) => {
    const supabase = createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      project_funding_profiles: [{ project_id: "p", funding_need_amount: 0, local_match_need_amount: 0 }],
      funding_awards: [{ id: "a", project_id: "p", title: "Award", awarded_amount: 1000, spending_status: "active" }],
      project_submittals: { count, rows: Array.from({ length: 200 }, (_, index) => ({
        id: String(index), project_id: "other", submittal_type: "reimbursement", status: "submitted",
      })) },
    });
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    const context = assistantWorkspace(summary);
    const preview = buildAssistantPreview(context);
    const chat = buildAssistantChatContextLines(context).join(" ");
    const funding = buildAssistantResponse(context, "workspace-funding");
    expect(summary.counts.projectFundingReimbursementStartProjects).toBe(count === 200 ? 1 : 0);
    if (count === 200) {
      expect(funding.summary).toBe("1 project has awards but no reimbursement packet.");
      expect(chat).not.toContain("could not be read in full");
    } else {
      expect(preview.facts.join(" ")).toContain("could not be read in full");
      expect(chat).toContain("financial records could not be read in full");
      expect(funding.findings.join(" ")).toContain("financial records could not be read in full");
      expect(JSON.stringify({ preview, funding, chat })).not.toMatch(/queue is (currently )?clear|nothing needs attention|No project shows a funding gap/i);
    }
    expect(summary.headline).not.toBe("Workspace command queue is clear");
    if (count === 200) {
      expect(summary.nextCommand?.key).toBe("start-project-reimbursement-packets");
      expect(summary.moduleObservations?.unreadable).toEqual([]);
    } else {
      expect(summary.moduleObservations?.unreadable).toContainEqual({
        label: "project submittals", message: expect.stringContaining("incomplete"),
      });
      expect(summary.detail).toContain("could not read project submittals");
      expect(summary.nextCommand).toBeNull();
    }
  });

  it.each([null, "unreadable", 0])("keeps retained RTP availability distinct from measured zero: %s", (value) => {
    const metadataJson = { sourceContext: { rtpFundingSnapshot: {
      linkedProjectCount: 1, fundedProjectCount: 1, gapProjectCount: 0, likelyCoveredProjectCount: 0,
      outstandingReimbursementAmount: 0, paidReimbursementAmount: 400, uninvoicedAwardAmount: value,
    } } };
    const review = parseStoredRtpFundingReview(metadataJson);
    const summary = buildWorkspaceOperationsSummary({
      projects: [], plans: [], programs: [], fundingOpportunities: [],
      reports: [{
        id: "rtp-packet", title: "Regional plan packet", status: "generated", latestArtifactKind: "html",
        generatedAt: "2026-12-01T20:00:00.000Z", updatedAt: "2026-12-01T20:00:00.000Z", metadataJson,
      }],
    });
    expect(review?.needsAttention).toBe(value !== 0);
    expect(summary.counts.rtpFundingReviewPackets).toBe(value === 0 ? 0 : 1);
    if (value === 0) expect(review?.label).toBe("No funding gap");
    else {
      expect(review?.label).toBe("Reimbursements not checked");
      expect(summary.nextCommand?.href).toBe("/grants#grants-awards-reimbursement");
      expect(summary.nextCommand?.detail).toMatch(/unassessed.*closeout/i);
    }
  });

  it("keeps the cents a packet saved for reimbursements", () => {
    const detail = (outstandingReimbursementAmount: number, uninvoicedAwardAmount: number) =>
      parseStoredRtpFundingReview({ sourceContext: { rtpFundingSnapshot: { outstandingReimbursementAmount, uninvoicedAwardAmount } } })?.detail;
    expect(detail(12345.67, 0)).toBe("$12,345.67 was still outstanding in reimbursement requests when this packet was generated.");
    expect(detail(0, 12345.67)).toMatch(/^\$12,345\.67 of awarded funding/);
    expect(detail(12345, 0)).toMatch(/^\$12,345 was/);
  });

  it.each([{ currencies: ["USD"] }, { currencies: ["USD", "USD"] }, { currencies: ["USD", "CAD"] }])(
    "does not infer why project coverage is unknown for $currencies awards", ({ currencies }) => {
      const comparableFunding = comparableAwardFunding(currencies.map((currency_code, index) => ({
        id: String(index), current_handoff_revision_id: "rev-" + index, latest_handoff_revision_id: "rev-" + index,
        currency_code, awarded_amount: "500.00", match_amount: "0.00",
      })));
      expect(comparableFunding.versions).toHaveLength(currencies.length);
      const review = parseStoredRtpFundingReview({ sourceContext: { rtpFundingSnapshot: { comparableFunding } } });
      expect(review).toEqual({ label: "Funding coverage unknown", needsAttention: true,
        detail: "The packet does not establish whether the awards cover project costs." });
    });

  it("says a packet had no projects in plain words", () => {
    expect(parseStoredRtpFundingReview({ sourceContext: { rtpFundingSnapshot: {
      linkedProjectCount: 0, outstandingReimbursementAmount: 0, uninvoicedAwardAmount: 0,
    } } })?.detail).toBe("No projects were linked to the plan when this packet was generated.");
  });

  it("does not call stored funding aligned when a linked project had no funding need set", () => {
    const stored = (fundedProjectCount: number) => parseStoredRtpFundingReview({ sourceContext: { rtpFundingSnapshot: {
      linkedProjectCount: 3, fundedProjectCount, gapProjectCount: 0, likelyCoveredProjectCount: 0,
      outstandingReimbursementAmount: 0, uninvoicedAwardAmount: 0,
    } } });
    expect(stored(1)).toEqual({
      label: "Funding needs not set",
      detail: "2 linked projects had no funding need set when this packet was generated, so any gap is not known.",
      needsAttention: false,
    });
    expect(stored(2)?.detail).toContain("1 linked project had no funding need set");
    expect(stored(3)?.label).toBe("No funding gap");
  });

  it("counts current RTP packets that still need funding-backed release review", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-rtp-1",
          title: "Nevada County RTP packet",
          status: "generated",
          latestArtifactKind: "html",
          generatedAt: "2026-04-12T20:00:00.000Z",
          updatedAt: "2026-04-12T20:00:00.000Z",
          metadataJson: {
            sourceContext: {
              rtpFundingSnapshot: {
                linkedProjectCount: 2,
                gapProjectCount: 1,
                likelyCoveredProjectCount: 0,
                outstandingReimbursementAmount: 0,
                uninvoicedAwardAmount: 0,
              },
            },
          },
        },
      ],
      fundingOpportunities: [],
      fundingAwards: [],
      fundingInvoices: [],
      projectSubmittals: [],
      projectFundingProfiles: [],
    });

    expect(summary.counts.reportPacketCurrent).toBe(1);
    expect(summary.counts.rtpFundingReviewPackets).toBe(1);
    expect(summary.nextCommand?.key).toBe("review-current-report-packets");
    expect(summary.nextCommand?.title).toBe("Review project funding before sharing");
    expect(summary.nextCommand?.moduleLabel).toBe("Grants");
    expect(summary.nextCommand?.tone).toBe("warning");
    expect(summary.nextCommand?.href).toBe("/grants#grants-gap-resolution-lane");
    // The reason is its own sentence. It was a lowercased button label and title: "Reopen open gap resolution first because linked RTP projects still carry uncovered funding gaps".
    expect(summary.nextCommand?.detail).toBe("1 current RTP packet needs a funding review. Check the linked projects in Grants before sharing. Linked RTP projects still have funding gaps.");
  });

  it("uses stored RTP source timestamps instead of report.updatedAt when judging packet freshness", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-rtp-2",
          title: "Nevada County RTP packet",
          status: "generated",
          latestArtifactKind: "html",
          generatedAt: "2026-04-12T20:00:00.000Z",
          updatedAt: "2026-04-12T20:05:00.000Z",
          metadataJson: {
            sourceContext: {
              rtpCycleUpdatedAt: "2026-04-12T19:55:00.000Z",
              rtpFundingSnapshot: {
                linkedProjectCount: 1,
                gapProjectCount: 0,
                likelyCoveredProjectCount: 1,
                outstandingReimbursementAmount: 0,
                uninvoicedAwardAmount: 0,
              },
            },
          },
        },
      ],
      fundingOpportunities: [],
      fundingAwards: [],
      fundingInvoices: [],
      projectSubmittals: [],
      projectFundingProfiles: [],
    });

    expect(summary.counts.reportRefreshRecommended).toBe(0);
    expect(summary.counts.reportPacketCurrent).toBe(1);
    expect(summary.counts.rtpFundingReviewPackets).toBe(1);
    expect(summary.nextCommand?.key).toBe("review-current-report-packets");
    expect(summary.nextCommand?.moduleLabel).toBe("Grants");
  });

  it("puts a packet back in the refresh queue when linked crash evidence is newer", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [],
      plans: [],
      programs: [],
      reports: [{
        id: "report-safety-stale",
        projectId: "project-1",
        title: "Safety packet",
        status: "generated",
        latestArtifactKind: "html",
        generatedAt: "2026-04-12T20:00:00.000Z",
        updatedAt: "2026-04-12T20:00:00.000Z",
        safetyUpdatedAt: "2026-04-13T09:00:00.000Z",
        metadataJson: null,
      }],
      fundingOpportunities: [],
    });

    expect(summary.counts.reportRefreshRecommended).toBe(1);
    expect(summary.counts.reportPacketCurrent).toBe(0);
    expect(summary.nextCommand?.key).toBe("refresh-report-packets");
  });

  it("keeps a packet out of the ready queue when its crash evidence read failed", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [],
      plans: [],
      programs: [],
      reports: [{
        id: "report-safety-unreadable",
        projectId: "project-1",
        title: "Safety packet",
        status: "generated",
        latestArtifactKind: "html",
        generatedAt: "2026-04-12T20:00:00.000Z",
        updatedAt: "2026-04-12T20:00:00.000Z",
        metadataJson: { sourceContext: { safetyEvidenceReadStatus: "failed" } },
      }],
      fundingOpportunities: [],
    });

    expect(summary.counts.reportRefreshRecommended).toBe(1);
    expect(summary.counts.reportPacketCurrent).toBe(0);
    expect(summary.nextCommand?.key).toBe("refresh-report-packets");
  });

  it("keeps current RTP packets in a warning lane when the stored review loop is still open", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-rtp-open-review",
          title: "Nevada County RTP packet",
          status: "generated",
          latestArtifactKind: "html",
          generatedAt: "2026-04-12T20:00:00.000Z",
          updatedAt: "2026-04-12T20:00:00.000Z",
          metadataJson: {
            sourceContext: {
              publicReviewSummary: {
                label: "Public review active",
                detail: "1 comment is still waiting for operator review while 2 approved items are already ready for packet handoff.",
                tone: "warning",
                actionItems: ["Resolve pending comments before closeout."],
              },
            },
          },
        },
      ],
      fundingOpportunities: [],
      fundingAwards: [],
      fundingInvoices: [],
      projectSubmittals: [],
      projectFundingProfiles: [],
    });

    expect(summary.counts.reportPacketCurrent).toBe(1);
    expect(summary.counts.rtpFundingReviewPackets).toBe(0);
    expect(summary.nextCommand?.key).toBe("review-current-report-packets");
    expect(summary.nextCommand?.title).toBe("Review the packets that are ready");
    expect(summary.nextCommand?.tone).toBe("warning");
    expect(summary.nextCommand?.detail).toMatch(/comments still under review/i);
    expect(summary.nextCommand?.detail).toMatch(/1 comment is still waiting for operator review/i);
    expect(summary.counts.rtpReviewLoopOpenPackets).toBe(1);
  });

  /**
   * A CURRENT PACKET WITH AN APPROVED COMMENT BASIS IS NOT AN OPEN REVIEW LOOP.
   *
   * This is the counter-case to the test above, and it is the one that carries
   * the proof. `rtpReviewLoopOpenPackets` used to be computed by comparing the
   * release-review summary's `label` to the literal words "Release review
   * ready". Rewording that user-facing label — the kind of change made for
   * clarity, by someone with no reason to suspect behaviour hangs on it — made
   * every settled packet in every workspace fall out of the "ready" set: this
   * count would read 1 instead of 0, the dashboard would raise a warning-tone
   * next command telling the agency to close a review loop that is already
   * closed, and no test would have failed.
   *
   * MUTATION THAT PROVES IT: change `label: "Release review ready"` in
   * `src/lib/rtp/catalog.ts` to any other wording. Against the label
   * comparison this test fails (received 1, expected 0). Against the `state`
   * discriminant it passes unchanged — which is the whole point of the field.
   */
  it("does not count a settled RTP packet as an open review loop, whatever its label is worded as", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-rtp-settled-review",
          title: "Nevada County RTP packet",
          status: "generated",
          latestArtifactKind: "html",
          generatedAt: "2026-04-12T20:00:00.000Z",
          updatedAt: "2026-04-12T20:00:00.000Z",
          metadataJson: {
            sourceContext: {
              publicReviewSummary: {
                label: "Comment-response foundation ready",
                detail:
                  "5 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
                tone: "success",
                actionItems: ["Carry approved comments into the board-ready response summary."],
              },
            },
          },
        },
      ],
      fundingOpportunities: [],
      fundingAwards: [],
      fundingInvoices: [],
      projectSubmittals: [],
      projectFundingProfiles: [],
    });

    expect(summary.counts.reportPacketCurrent).toBe(1);
    expect(summary.counts.rtpReviewLoopOpenPackets).toBe(0);
    // And the agency is not told to close a loop that is already closed.
    expect(summary.nextCommand?.detail ?? "").not.toMatch(/review loop/i);
  });

  it("prefers latest report artifact timing when loading workspace operations summary", async () => {
    const db = buildFreshnessDb();
    const source = trackRtpCycle(db);
    Object.assign(source, chapterPacket(db, db.reports[0]));
    db.reports = [{ ...db.reports[0], generated_at: null }];
    const fake = createFakeSupabase(db);
    const supabase = createWorkspaceOperationsSupabaseStub({}, FRESH_WS);
    const summary = await loadWorkspaceOperationsSummaryForWorkspace({
      from: (table) => ({
        // The packet reader's own queries, including the plan a board packet is compared with.
        select: (columns: string, options?: { count?: "exact" }) =>
          (table === "reports" || columns.includes("rtp_cycle_id") || table === "report_sections" || columns.startsWith("id, workspace_id, title, status, geography_label")
            ? fake.client : supabase).from(table).select(columns, options as never),
      }),
    } as WorkspaceOperationsSupabaseLike, FRESH_WS);

    expect(fake.selects.reports).toContain("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text");
    expect(fake.selects.reports).toContain("rtp_cycles(id, workspace_id, updated_at, title, status");
    expect(fake.queries[0].ops).toEqual(expect.arrayContaining([
      { verb: "eq", args: ["workspace_id", FRESH_WS] },
      { verb: "limit", args: [1, { referencedTable: "report_artifacts" }] },
      { verb: "order", args: ["generated_at", { ascending: false, referencedTable: "report_artifacts" }] },
    ]));
    expect(summary.counts.reportNoPacket).toBe(0);
    expect(summary.counts.reportRefreshRecommended).toBe(0);
    expect(summary.counts.reportPacketCurrent).toBe(1);
    expect(summary.nextCommand?.key).toBe("review-current-report-packets");
  });

  it("caveats comparison-backed reports as planning support in the workspace queue", () => {
    const summary = buildWorkspaceOperationsSummary({
      projects: [
        {
          id: "project-1",
          name: "Modeled Project",
          status: "active",
          deliveryPhase: "delivery",
          updatedAt: "2026-04-12T20:00:00.000Z",
        },
        {
          id: "project-2",
          name: "Unmodeled Project",
          status: "active",
          deliveryPhase: "delivery",
          updatedAt: "2026-04-12T19:00:00.000Z",
        },
      ],
      plans: [],
      programs: [],
      reports: [
        {
          id: "report-comparison-1",
          packetFreshness: { label: PACKET_FRESHNESS_LABELS.CURRENT, tone: "success", detail: "Checked against the project and the writeback receipt." },
          projectId: "project-1",
          title: "Grant Strategy Packet",
          status: "generated",
          latestArtifactKind: "html",
          generatedAt: "2026-04-12T20:00:00.000Z",
          updatedAt: "2026-04-12T20:00:00.000Z",
          metadataJson: {
            sourceContext: {
              scenarioSetLinks: [
                {
                  scenarioSetId: "scenario-set-1",
                  comparisonSnapshots: [
                    {
                      comparisonSnapshotId: "comparison-1",
                      status: "ready",
                      indicatorDeltaCount: 3,
                      updatedAt: "2026-04-12T19:45:00.000Z",
                      candidateEntryLabel: "Bundled delivery scenario",
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      fundingOpportunities: [
        {
          id: "opp-1",
          title: "ATP Cycle 8",
          has_source_backed_issuance: false, opportunityStatus: "open",
          decisionState: "monitor",
          expectedAwardAmount: 100000,
          closesAt: "2026-05-12T00:00:00.000Z",
          decisionDueAt: null,
          programId: null,
          projectId: "project-1",
          updatedAt: "2026-04-12T20:00:00.000Z",
        },
        {
          id: "opp-2",
          title: "SB1 Local Partnership",
          has_source_backed_issuance: false, opportunityStatus: "open",
          decisionState: "monitor",
          expectedAwardAmount: 80000,
          closesAt: "2026-05-16T00:00:00.000Z",
          decisionDueAt: null,
          programId: null,
          projectId: "project-2",
          updatedAt: "2026-04-12T19:00:00.000Z",
        },
      ],
      fundingAwards: [],
      fundingInvoices: [],
      projectSubmittals: [],
      projectFundingProfiles: [],
    });

    const comparisonCommand = summary.fullCommandQueue.find(
      (item) => item.key === "review-comparison-backed-reports"
    );

    expect(comparisonCommand?.badges).toContainEqual(expect.objectContaining({ label: "With comparisons" }));
    expect(comparisonCommand?.detail).toContain(
      "saved comparison context that can support grant planning language or prioritization framing"
    );
    expect(summary.grantModelingSummary?.breakdownSummary).toBe(
      "2 opportunity-linked projects: 1 appears decision-ready, 0 refresh recommended, 0 appears thin, 1 without visible support."
    );
    expect(summary.grantModelingSummary?.operatorDetail).toContain(
      "opportunity-linked projects with modeling support that appears decision-ready rise ahead of refresh-recommended, thin, or unsupported work"
    );
    expect(summary.grantModelingSummary?.operatorDetail).toContain(
      "Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review."
    );
    expect(comparisonCommand?.detail).toContain(
      "Across 2 opportunity-linked projects: 1 appears decision-ready, 0 refresh recommended, 0 appears thin, 1 without visible support."
    );
    expect(comparisonCommand?.detail).toContain(
      "not proof of award likelihood or a replacement for funding-source review"
    );
    expect(comparisonCommand?.badges).toContainEqual({
      label: "Modeling triage",
      value: "1 ready · 0 refresh · 0 thin · 1 none",
    });
  });
});

// A failed query and an empty table both return no rows. Only a complete read can rule out work.
describe("workspace summary reads that failed", () => {
  const failedRead = (table: string) => ({ error: { message: `permission denied for table ${table}` } });

  it.each(["limited", "failed", "uncounted"] as const)(
    "retains a known next action and the workspace read warning in Copilot (%s)",
    async (state) => {
      const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
        client_invoices: [{ id: "draft", status: "draft" }],
        model_runs: state === "limited" ? { count: 501, rows: [{ id: "r", status: "succeeded" }] }
          : state === "failed" ? failedRead("model_runs") : [],
        engagement_items: state === "uncounted" ? { count: null } : [],
      }), "workspace-1");
      expect(summary.nextCommand?.key).toBe("advance-client-invoice-drafts");
      const warning = state === "limited" ? /part of.*model runs/i
        : state === "failed" ? /could not read model runs/i : /could not read engagement comments awaiting moderation/i;
      expect(summary.posture).toBe("attention");
      expect(summary.detail).toMatch(warning);
      const context = assistantWorkspace(summary);
      const preview = buildAssistantPreview(context);
      const chat = buildAssistantChatContextLines(context).join(" ");
      expect(preview.facts.join(" ")).toMatch(warning);
      expect(preview.stats).toContainEqual({ label: "Queue", value: "1 visible" });
      expect(chat).toMatch(warning);
      expect(chat).toContain("Advance draft client invoices");
      expect(chat).not.toMatch(/permission denied|queue is clear/);
    }
  );

  it.each([null, -1, 1.5, 2])("does not clear the queue with an unconfirmed plan count (%s)", async (count) => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      plans: { rows: [], count },
    }), "workspace-1");
    expect(summary.moduleObservations?.limited).toContain("plans");
    expect(summary.nextCommand).toBeNull();
    expect(summary.headline).not.toMatch(/queue is clear/i);
    expect(summary.readNotice).toMatch(/part of.*plans/i);
    expect(buildAssistantChatContextLines(assistantWorkspace(summary)).join(" ")).not.toContain("0 plans");
  });

  it.each(["projects", "funding_opportunities"] as const)(
    "withholds the project gap count if the %s read is incomplete",
    async (source) => {
      const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
        projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
        project_funding_profiles: [{ project_id: "p", funding_need_amount: 1000, local_match_need_amount: 0 }],
        [source]: { rows: [], count: 210 },
      }), "workspace-1");
      const chat = buildAssistantChatContextLines(assistantWorkspace(summary)).join(" ");
      expect(summary.fullCommandQueue.map(({ key }) => key)).not.toContain("close-project-funding-gaps");
      expect(chat).toContain("funding gaps unassessed");
      expect(chat).not.toMatch(/\d+ projects with funding gaps/);
      expect(chat).not.toContain("Portfolio counts");
    }
  );

  it.each([undefined, null, "false"])("withholds workspace funding decisions when issuance is unreadable (%s)", async (issued) => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      project_funding_profiles: [{ project_id: "p", funding_need_amount: 1000, local_match_need_amount: 0 }],
      funding_opportunities: [{
        id: "one", title: "Program", project_id: "p", opportunity_status: "open", decision_state: "monitor",
        expected_award_amount: 100, has_source_backed_issuance: issued, updated_at: GENERATED,
      }],
    }), "workspace-1");
    expect(summary.readNotice).toContain("funding opportunities");
    expect(summary.moduleObservations?.fundingReads?.opportunities).toBe(false);
    expect(summary.fullCommandQueue).not.toContainEqual(expect.objectContaining({ key: "advance-project-funding-decisions" }));
    expect(summary.fullCommandQueue).not.toContainEqual(expect.objectContaining({ key: "record-awarded-funding" }));
  });

  it.each(["limited", "failed", "complete"] as const)("checks the award list before recommending grant work (%s)", async (state) => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      project_funding_profiles: [{ project_id: "p", funding_need_amount: 1000, local_match_need_amount: 0 }],
      funding_opportunities: [{
        id: "one", title: "Program", project_id: "p", has_source_backed_issuance: false, opportunity_status: "open",
        decision_state: "monitor", decision_due_at: "2020-01-01", closes_at: new Date(Date.now() + 3 * 86400000).toISOString(),
        expected_award_amount: 100, updated_at: GENERATED,
      }],
      funding_awards: state === "limited" ? { rows: [], count: 1 } : state === "failed" ? failedRead("funding_awards") : [],
    }), "workspace-1");
    const complete = state === "complete";
    expect(summary.counts.fundingOpportunities).toBe(1);
    expect(summary.counts.projectFundingDecisionProjects).toBe(complete ? 1 : 0);
    for (const key of ["advance-project-funding-decisions", "resolve-overdue-funding-decisions", "funding-windows-closing"]) {
      expect(summary.fullCommandQueue.some(item => item.key === key)).toBe(complete);
    }
    if (!complete) {
      expect(summary.readNotice).toContain("funding awards");
      expect(summary.grantModelingSummary?.leadDecisionDetail).toBeNull();
      expect(buildAssistantChatContextLines(assistantWorkspace(summary)).join(" ")).not.toContain("0 open");
    }
  });

  it("avoids a pursue recommendation when the missing opportunities might include a decision", async () => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createWorkspaceOperationsSupabaseStub({
      projects: [{ id: "p", name: "Project", status: "active", delivery_phase: "delivery", updated_at: null }],
      project_funding_profiles: [{ project_id: "p", funding_need_amount: 1000, local_match_need_amount: 0 }],
      funding_opportunities: { rows: [{
        id: "one", title: "Program", project_id: "p", has_source_backed_issuance: false, opportunity_status: "open", decision_state: "monitor",
        expected_award_amount: 100, updated_at: GENERATED,
      }], count: 2 },
    }), "workspace-1");
    expect(summary.readNotice).toMatch(/part of.*funding opportunities/);
    expect(summary.counts.projectFundingDecisionProjects).toBe(0);
    expect(summary.fullCommandQueue).not.toContainEqual(expect.objectContaining({ key: "advance-project-funding-decisions" }));
    expect(buildAssistantResponse(assistantWorkspace(summary), "workspace-funding").evidence.join(" "))
      .not.toContain("Needs decisions: 0");
  });

  it("names a failed projects read instead of reporting a workspace with no projects", async () => {
    const supabase = createWorkspaceOperationsSupabaseStub({
      projects: failedRead("projects"),
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");

    expect(summary.moduleObservations?.unreadable).toContainEqual({
      label: "projects",
      message: "permission denied for table projects",
    });
    // The old answers, both gone.
    expect(summary.headline).not.toBe("Workspace command queue is clear");
    expect(summary.detail).not.toMatch(/create the next project/i);
    expect(summary.headline).toBe("Workspace command queue could not be read in full");
    expect(summary.detail).toContain("could not read projects");
    expect(summary.detail).toMatch(/not the same as nothing needing attention/i);
  });

  it("names every spine read it could not make, not only the first", async () => {
    const supabase = createWorkspaceOperationsSupabaseStub({
      projects: failedRead("projects"),
      plans: failedRead("plans"),
      programs: failedRead("programs"),
      reports: failedRead("reports"),
      funding_opportunities: failedRead("funding_opportunities"),
      funding_awards: failedRead("funding_awards"),
      billing_invoice_records: failedRead("billing_invoice_records"),
      project_submittals: failedRead("project_submittals"),
      project_funding_profiles: failedRead("project_funding_profiles"),
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");

    expect(summary.moduleObservations?.unreadable.map((failure) => failure.label)).toEqual(
      expect.arrayContaining([
        "projects",
        "plans",
        "programs",
        "report records",
        "funding opportunities",
        "funding awards",
        "grant reimbursement invoices",
        "project submittals",
        "project funding profiles",
      ])
    );
    expect(summary.moduleObservations?.unreadable.map((failure) => failure.message)).toContain(
      "permission denied for table billing_invoice_records"
    );
    expect(summary.headline).toBe("Workspace command queue could not be read in full");

    // THE HALF OF THIS DEFECT THAT IS NOT CLOSED, PINNED SO IT CANNOT BE
    // MISTAKEN FOR CLOSED. `counts` is a non-nullable `number` read by a dozen
    // surfaces outside this module, so a failed read still lands there as a
    // zero. Everything a planner READS about that zero now carries the
    // disclosure; the field itself still lies, and making it `number | null` is
    // a change to every consumer.
    expect(summary.counts.projects).toBe(0);
    expect(summary.counts.fundingOpportunities).toBe(0);
  });

  it("says the report packet artifacts could not be read rather than dating packets silently", async () => {
    // A denied embedded artifact now fails the single joined report read.
    const supabase = createWorkspaceOperationsSupabaseStub({
      reports: failedRead("report_artifacts"),
    });
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    expect(summary.moduleObservations?.unreadable).toContainEqual({
      label: "report records",
      message: "permission denied for table report_artifacts",
    });
    expect(summary.headline).toBe("Workspace command queue could not be read in full");
    expect(summary.counts.reportPacketCurrent).toBe(0);
    const context = assistantWorkspace(summary);
    const preview = buildAssistantPreview(context);
    expect(preview.stats).toEqual(expect.arrayContaining([
      { label: "Queue", value: "Unassessed" }, { label: "Packet pressure", value: "Unassessed" },
    ]));
    for (const name of ["workspace-overview", "workspace-funding"]) {
      const answer = buildAssistantResponse(context, name);
      expect(answer.findings.join(" ")).toMatch(/could not read report records/);
      expect(answer.evidence.join(" ")).not.toMatch(/Queue depth: 0|Packet pressure: 0|RTP funding review packets: 0/);
    }
  });

  it("ends a queue sentence once when the record's title already ends it", async () => {
    const supabase = createWorkspaceOperationsSupabaseStub({
      reports: [{ id: "r", workspace_id: "workspace-1", title: "Who can reach transit?", status: "draft", report_type: "project_status", updated_at: "2026-12-01T12:00:00Z" }],
    });
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    expect(summary.nextCommand?.detail).toMatch(/Start with Who can reach transit\?$/);

    // The opening view also mends a step that did not come from the queue builder.
    summary.nextCommand = { ...summary.nextCommand!, title: "Open Who can reach transit?.", detail: "Start with Who can reach transit?." };
    expect(buildAssistantPreview(assistantWorkspace(summary)).operatorCue).toMatchObject({
      title: "Open Who can reach transit?", detail: "Start with Who can reach transit?",
    });
  });

  it("still calls a genuinely empty workspace empty when every read succeeded", async () => {
    // The control that keeps the fix from being "hedge everything". Without it,
    // replacing the whole branch with the disclosure would pass every test
    // above while making the summary useless on a working deployment.
    const supabase = createWorkspaceOperationsSupabaseStub({});

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");

    expect(summary.moduleObservations?.unreadable).toEqual([]);
    expect(summary.headline).toBe("Workspace command queue is clear");
    expect(summary.detail).toMatch(/create the next project/i);
  });

  it("keeps saying a lane it could not read is unreadable, alongside the spine", async () => {
    // The spine reads joined a log the workspace lanes already used. Both must
    // still arrive, or extending the mechanism traded one blind spot for
    // another.
    const supabase = createWorkspaceOperationsSupabaseStub({
      plans: failedRead("plans"),
      model_runs: failedRead("model_runs"),
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");

    expect(summary.moduleObservations?.unreadable.map((failure) => failure.label)).toEqual(
      expect.arrayContaining(["plans", "model runs"])
    );
    expect(summary.moduleObservations?.modeling.modelRuns).toBeNull();
    expect(summary.detail).toContain("plans");
    expect(summary.detail).toContain("model runs");
  });
});

it("counts comparison support without a source assessment separately from absent support", () => {
  const summary = buildWorkspaceOperationsSummary({
    projects: [{ id: "project-1", name: "Retained project", status: "active", deliveryPhase: "delivery", updatedAt: "2026-04-12T20:00:00Z" }],
    plans: [], programs: [],
    reports: [{ id: "report-1", projectId: "project-1", title: "Retained packet", status: "generated", latestArtifactKind: "html", generatedAt: "2026-04-12T20:00:00Z", updatedAt: "2026-04-12T20:00:00Z",
      metadataJson: { sourceContext: { scenarioSetLinks: [{ comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 3 }] }] } } }],
    fundingOpportunities: [{ id: "opp-1", title: "Retained opportunity", has_source_backed_issuance: false, opportunityStatus: "open", decisionState: "monitor", expectedAwardAmount: 100, closesAt: null, decisionDueAt: null, programId: null, projectId: "project-1", updatedAt: "2026-04-12T20:00:00Z" }],
    fundingAwards: [], fundingInvoices: [], projectSubmittals: [], projectFundingProfiles: [{ project_id: "project-1", funding_need_amount: 1000 }],
  });
  expect(summary.grantModelingSummary?.breakdown).toEqual({ decisionReady: 0, refreshRecommended: 0, thin: 0, noVisibleSupport: 0, unassessed: 1 });
  expect(summary.grantModelingSummary?.breakdownSummary).toBe("1 opportunity-linked project: 0 appears decision-ready, 0 refresh recommended, 0 appears thin, 1 evidence unassessed, 0 without visible support.");
  expect(summary.grantModelingSummary?.leadDecisionDetail).toContain("Review unassessed supporting evidence");
  expect(summary.grantModelingSummary?.leadDecisionDetail).not.toContain("Refresh supporting packet");
  expect(summary.fullCommandQueue.find((item) => item.key === "review-comparison-backed-reports")?.badges).toContainEqual(expect.objectContaining({ value: "0 ready · 0 refresh · 0 thin · 1 unassessed · 0 none" }));
});

describe("Operations and Grants read the same report evidence", () => {
  async function withPacket(condition: "current" | "revision" | "missing" | "denied" | "empty" | "safety" | "known-stale") {
    const db = buildFreshnessDb();
    db.reports = db.reports.filter((row) => row.id === "r-current" || row.id === "r-decoy");
    const report = db.reports[0];
    const artifact = db.report_artifacts.find((row) => row.id === "a-current")!;
    const metadata = artifact.metadata_json as { sourceContext: Record<string, unknown> };
    metadata.sourceContext.scenarioSetLinks = [{ comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 3 }] }];
    // A row copy cannot replace an unreadable artifact.
    report.metadata_json = metadata;
    if (condition === "revision") report.updated_at = LATER;
    if (condition === "missing" || condition === "known-stale") artifact.metadata_json = null;
    if (condition === "known-stale") report.rtp_basis_stale = true;
    if (condition === "empty") db.reports = [];
    const fake = createFakeSupabase(db, condition === "denied" ? { reports: "read denied" } :
      condition === "safety" ? { safety_crash_ingests: "read denied" } : {});
    const other = createWorkspaceOperationsSupabaseStub({
      projects: [{ ...db.projects[0], status: "active", delivery_phase: "delivery" }],
      project_funding_profiles: [{ project_id: FRESH_P1, funding_need_amount: 2000 }],
      funding_opportunities: [{ id: "opportunity", title: "Corridor", project_id: FRESH_P1,
        has_source_backed_issuance: false, opportunity_status: "open", decision_state: "monitor", expected_award_amount: 1000, updated_at: GENERATED }],
    }, FRESH_WS);
    const summary = await loadWorkspaceOperationsSummaryForWorkspace({
      from: (table) => table === "reports" || table === "safety_crash_ingests" ? fake.client.from(table) : other.from(table),
    } as WorkspaceOperationsSupabaseLike, FRESH_WS);
    expect(fake.selects.reports).toContain("report_artifacts!report_id(id, generated_at, sourceContext:metadata_json->sourceContext::text");
    expect(fake.selects.reports).toContain("jurisdiction_context");
    expect(fake.queries.find((query) => query.table === "reports")?.ops)
      .toContainEqual({ verb: "eq", args: ["workspace_id", FRESH_WS] });
    return summary;
  }

  it("preserves a proven stale basis when the historical evidence cannot be read", async () => {
    const summary = await withPacket("known-stale");
    expect(summary.counts.reportRefreshRecommended).toBe(1);
    expect(summary.counts.reportPacketCurrent).toBe(0);
  });

  it("requires the matching packet before advising a funding decision", async () => {
    const current = await withPacket("current");
    expect(current.counts.reports).toBe(1);
    expect(current.counts.reportPacketCurrent).toBe(1);
    expect(current.grantModelingSummary?.breakdown.decisionReady).toBe(1);
    expect(current.grantModelingSummary?.leadDecisionDetail).toContain("Advance to pursue now");
    const revised = await withPacket("revision");
    expect(revised.counts.reportRefreshRecommended).toBe(1);
    expect(revised.grantModelingSummary?.breakdown.refreshRecommended).toBe(1);
    expect(revised.grantModelingSummary?.leadDecisionDetail).toContain("Refresh supporting packet");
    expect(revised.grantModelingSummary?.leadDecisionDetail).not.toContain("Advance to pursue now");
  });

  it.each(["missing", "denied", "safety"] as const)("withholds an unsupported decision on %s evidence", async (condition) => {
    const summary = await withPacket(condition);
    expect(summary.counts.reportPacketCurrent).toBe(0);
    expect(summary.grantModelingSummary?.breakdown).toEqual({
      decisionReady: 0, unassessed: 1, refreshRecommended: 0, thin: 0, noVisibleSupport: 0,
    });
    const advice = summary.grantModelingSummary?.leadDecisionDetail;
    expect(advice).toContain(condition === "safety" ? "Review unassessed supporting evidence" : "Retry the report check");
    expect(advice).not.toMatch(/advance to pursue|add support|refresh supporting packet/i);
    if (condition === "denied") {
      expect(summary.moduleObservations?.unreadable.map((failure) => failure.label)).toContain("report records");
    } else {
      expect(summary.fullCommandQueue).toContainEqual(expect.objectContaining({
        key: "review-report-evidence", href: "/reports/r-current#packet-release-review",
      }));
    }
  });

  it("keeps a completed empty inventory distinct from a failed read", async () => {
    const summary = await withPacket("empty");
    expect(summary.grantModelingSummary?.breakdown.noVisibleSupport).toBe(1);
    expect(summary.grantModelingSummary?.breakdown.unassessed).toBe(0);
    expect(summary.grantModelingSummary?.leadDecisionDetail).toContain("Keep monitoring or add support first");
  });
});

describe("lead decision for similarly timed opportunities", () => {
  it.each(["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"])(
    "keeps the first dated opportunity ahead of an undated one within a project for input %s", (order) => {
      const updates: Record<string, string> = { A: "2026-12-10", B: "2026-12-11", C: "2026-12-12" };
      const summary = buildWorkspaceOperationsSummary({
        projects: [{ id: "road", name: "Road", status: "active", deliveryPhase: "delivery", updatedAt: GENERATED }],
        plans: [], programs: [], reports: [],
        fundingOpportunities: [...order].map((id) => ({
          id, title: id, has_source_backed_issuance: false, opportunityStatus: "open", decisionState: "monitor",
          expectedAwardAmount: 10, programId: null, projectId: "road", updatedAt: updates[id],
          closesAt: id === "C" ? "2027-01-02" : null,
          decisionDueAt: id === "A" ? "2027-01-01" : null,
        })),
        projectFundingProfiles: [{ project_id: "road", funding_need_amount: 1500 }],
        now: new Date("2026-12-12T12:00:00Z"),
      });
      const action = summary.fullCommandQueue.find((item) => item.key === "advance-project-funding-decisions");
      expect(action).toMatchObject({ targetProjectId: "road", targetOpportunityId: "A" });
    }
  );

  it.each([
    { rule: "ranks open opportunities before upcoming ones", status: "upcoming", deadline: "2026-12-15", expected: "open" },
    { rule: "uses recency for equal closing dates", status: "open", deadline: "2027-01-01", expected: "other" },
    { rule: "uses recency without either deadline", status: "open", deadline: null, expected: "other" },
  ])("$rule", ({ status, deadline, expected }) => {
    const opportunity = {
      id: "open", title: "Open", has_source_backed_issuance: false, opportunityStatus: "open", decisionState: "monitor", expectedAwardAmount: 10,
      closesAt: deadline ? "2027-01-01" : null, decisionDueAt: null, projectId: "road", programId: null, updatedAt: "2026-12-10",
    };
    const summary = buildWorkspaceOperationsSummary({
      projects: [{ id: "road", name: "Road", status: "active", deliveryPhase: "delivery", updatedAt: GENERATED }],
      plans: [], programs: [], reports: [],
      fundingOpportunities: [
        opportunity,
        { ...opportunity, id: "other", title: "Other", opportunityStatus: status, closesAt: deadline, updatedAt: "2026-12-11" },
      ],
      projectFundingProfiles: [{ project_id: "road", funding_need_amount: 1500 }],
      now: new Date("2026-12-12T12:00:00Z"),
    });
    const action = summary.fullCommandQueue.find((item) => item.key === "advance-project-funding-decisions");
    expect(action?.targetOpportunityId).toBe(expected);
  });

  it.each(["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"])(
    "selects the largest funding need across unassessed reports for input %s", (order) => {
      const projects = [...order].map((id) => ({
        id, name: id, status: "active", deliveryPhase: "delivery", updatedAt: GENERATED,
      }));
      const comparison = { sourceContext: { scenarioSetLinks: [
        { comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 3 }] },
      ] } };
      const summary = buildWorkspaceOperationsSummary({
        projects, plans: [], programs: [],
        reports: projects.flatMap(({ id }) => Array.from({ length: id === "B" ? 2 : 1 }, (_, i) => ({
          id: `report-${id}-${i}`, projectId: id, status: "generated", title: id, latestArtifactKind: "html",
          updatedAt: GENERATED, generatedAt: GENERATED, packetEvidenceUnavailable: id === "A",
          metadataJson: id === "A" ? null : comparison,
          packetFreshness: { label: "Source evidence unassessed" as const, tone: "warning" as const, detail: "Check the evidence." },
        }))),
        fundingOpportunities: projects.map(({ id }) => ({
          id: "opportunity-" + id, title: id, has_source_backed_issuance: false, opportunityStatus: "open", decisionState: "monitor",
          expectedAwardAmount: 10, closesAt: null, decisionDueAt: null, programId: null,
          projectId: id, updatedAt: GENERATED,
        })),
        projectFundingProfiles: projects.map(({ id }) => ({
          project_id: id, funding_need_amount: id === "C" ? 2000 : id === "A" ? 1500 : 1000,
        })),
        now: new Date(GENERATED),
      });
      expect(summary.grantModelingSummary?.breakdown.unassessed).toBe(3);
      const target = summary.fullCommandQueue.find((item) => item.key === "advance-project-funding-decisions");
      expect(target).toMatchObject({ targetProjectId: "C", targetOpportunityId: "opportunity-C" });
    }
  );

  it.each(["unavailable", "unassessed", "absent", "deadline"] as const)(
    "preserves the effective queue position for %s evidence", (condition) => {
      const comparison = { sourceContext: { scenarioSetLinks: [{ comparisonSnapshots: [{ status: "ready", indicatorDeltaCount: 0 }] }] } };
      const projects = ["thin", "review"].map((id) => ({
        id, name: id, status: "active", deliveryPhase: "delivery", updatedAt: GENERATED,
      }));
      const summary = buildWorkspaceOperationsSummary({
        projects, plans: [], programs: [],
        reports: projects.filter(({ id }) => id === "thin" || condition !== "absent").map(({ id }) => ({
          id: "report-" + id, projectId: id, status: "generated", title: id, latestArtifactKind: "html",
          updatedAt: GENERATED, generatedAt: GENERATED,
          packetEvidenceUnavailable: id === "review" && condition !== "unassessed",
          metadataJson: id === "thin" || condition === "unassessed" ? comparison : null,
          packetFreshness: id === "thin"
            ? { label: PACKET_FRESHNESS_LABELS.CURRENT, tone: "success", detail: "Receipt matches." }
            : { label: "Source evidence unassessed", tone: "warning", detail: "Check the evidence." },
        })),
        fundingOpportunities: projects.map(({ id }) => ({
          id: "opportunity-" + id, title: id, has_source_backed_issuance: false, opportunityStatus: "open", decisionState: "monitor",
          expectedAwardAmount: 10, closesAt: condition === "deadline" && id === "thin" ? "2027-01-01T12:00:00Z" : "2027-02-01T12:00:00Z",
          decisionDueAt: null, programId: null, projectId: id, updatedAt: GENERATED,
        })),
        projectFundingProfiles: projects.map(({ id }) => ({ project_id: id, funding_need_amount: id === "thin" ? 2000 : 1000 })),
        now: new Date(GENERATED),
      });
      const target = summary.fullCommandQueue.find((item) => item.key === "advance-project-funding-decisions");
      const expected = condition === "absent" || condition === "deadline" ? "thin" : "review";
      expect(target?.targetProjectId).toBe(expected);
      expect(target?.targetOpportunityId).toBe("opportunity-" + expected);
      expect(summary.grantModelingSummary?.breakdown).toMatchObject({
        thin: 1, unassessed: condition === "absent" ? 0 : 1, noVisibleSupport: condition === "absent" ? 1 : 0,
      });
      if (condition === "unavailable") expect(target?.detail).toContain("Retry the report check");
      if (condition === "unassessed") expect(target?.detail).toContain("Review unassessed supporting evidence");
    }
  );
});

describe("workspace summary read order", () => {
  it("starts both aerial reads with the main batch instead of after it", async () => {
    const stub = createWorkspaceOperationsSupabaseStub({});
    const started: string[] = [];
    let answerProjects = () => {};
    const projectsHeld = new Promise<void>((resolve) => { answerProjects = resolve; });
    const supabase: WorkspaceOperationsSupabaseLike = {
      from: (table) => {
        started.push(table);
        const source = stub.from(table);
        if (table !== "projects") return source;
        // One main-batch read stays open, so anything behind the batch cannot start.
        return {
          select: (...args) => {
            const chain = source.select(...args);
            const answer = chain.then.bind(chain);
            chain.then = (resolve, reject) => projectsHeld.then(() => answer(resolve, reject));
            return chain;
          },
        };
      },
    };
    const loading = loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    await vi.waitFor(() => expect(started).toContain("projects"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toEqual(expect.arrayContaining(["aerial_missions", "aerial_evidence_packages"]));
    answerProjects();
    await expect(loading).resolves.toBeTruthy();
  });
});
