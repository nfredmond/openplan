import { describe, expect, it, vi } from "vitest";
import { loadWorkspaceOperationsSummaryForWorkspace } from "@/lib/operations/workspace-summary";
import { isGrantsCommand, resolveWorkspaceCommandHref } from "@/lib/operations/grants-links";
import { createWorkspaceOperationsSupabaseStub as createSupabaseStub } from "./helpers/workspace-operations-stub";

vi.mock("server-only", () => ({}));

describe("workspace lane counts", () => {
  it.each([1, 2])("does not infer absent crash evidence from %i failed acquisitions", async (failed) => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createSupabaseStub({
      safety_crash_ingests: [
        { id: "completed-acquisition", status: "ready" },
        ...Array.from({ length: failed }, (_, index) => ({ id: `failed-${index}`, status: "failed" })),
      ],
    }, "workspace-with-retained-evidence"), "workspace-with-retained-evidence");
    const queue = summary.fullCommandQueue.find(item => item.key === "resolve-safety-crash-data-pulls");
    expect(summary.moduleObservations?.safety?.readyCrashIngests).toBe(1);
    expect(summary.moduleObservations?.safety?.failedCrashIngests).toBe(failed);
    const detail = queue?.detail;
    expect(detail).toContain("did not complete");
    expect(detail).toContain("does not establish whether other crash evidence exists for the same area");
    expect(detail).toContain("Review completed acquisitions in Safety");
    expect(detail).not.toContain("no observed crash record");
  });

  it("carries engagement, safety and model-run state from the database into the queue", async () => {
    const supabase = createSupabaseStub({
      engagement_campaigns: [
        { id: "campaign-1", title: "Corridor listening sessions", status: "active", updated_at: "2026-07-20T10:00:00.000Z" },
        { id: "campaign-2", title: "Closed outreach round", status: "closed", updated_at: "2026-07-01T10:00:00.000Z" },
      ],
      engagement_items: { rows: [], count: 3 },
      "engagement_items.approved": { rows: [], count: 5 },
      safety_crash_ingests: [
        { id: "ingest-1", status: "ready" },
        { id: "ingest-2", status: "failed" },
        { id: "ingest-3", status: "no_coverage" },
      ],
      model_runs: [
        { id: "run-1", status: "failed" },
        { id: "run-2", status: "running" },
        { id: "run-3", status: "succeeded" },
      ],
      scenario_sets: [{ id: "set-1", status: "active" }],
      county_runs: [{ id: "county-run-1", stage: "validated-screening" }],
      data_datasets: [{ id: "dataset-1", status: "stale" }],
      kb_documents: [
        { id: "doc-1", status: "ready" },
        { id: "doc-2", status: "failed" },
      ],
      client_invoices: [
        { id: "invoice-1", status: "draft" },
        { id: "invoice-2", status: "sent" },
      ],
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    const observations = summary.moduleObservations;

    expect(observations?.unreadable).toEqual([]);
    expect(observations?.engagement).toMatchObject({
      campaigns: 2,
      activeCampaigns: 1,
      moderationActionableItems: 3,
      approvedItems: 5,
      leadActiveCampaign: { id: "campaign-1", title: "Corridor listening sessions" },
    });
    expect(observations?.safety).toEqual({
      crashIngests: 3,
      readyCrashIngests: 1,
      failedCrashIngests: 1,
      uncoveredCrashIngests: 1,
    });
    expect(observations?.modeling).toEqual({
      modelRuns: 3,
      activeModelRuns: 1,
      failedModelRuns: 1,
      succeededModelRuns: 1,
      scenarioSets: 1,
      activeScenarioSets: 1,
      countyRuns: 1,
      validatedScreeningCountyRuns: 1,
    });
    expect(observations?.evidence).toMatchObject({
      datasets: 1,
      datasetsNeedingAttention: 1,
      knowledgeDocuments: 2,
      readyKnowledgeDocuments: 1,
      failedKnowledgeDocuments: 1,
    });
    expect(observations?.receivables).toEqual({
      clientInvoices: 2,
      draftClientInvoices: 1,
      awaitingPaymentClientInvoices: 1,
    });

    const queueKeys = summary.fullCommandQueue.map((item) => item.key);
    expect(queueKeys).toEqual(
      expect.arrayContaining([
        "moderate-engagement-comments",
        "resolve-failed-model-runs",
        "resolve-safety-crash-data-pulls",
        "refresh-attention-datasets",
        "resolve-knowledge-extraction-failures",
        "advance-client-invoice-drafts",
      ])
    );

    const moderationCommand = summary.fullCommandQueue.find(
      (item) => item.key === "moderate-engagement-comments"
    );
    // The lead link lands on the campaign a planner would actually open, not a
    // module index that makes them find it again.
    expect(moderationCommand?.href).toBe("/engagement/campaign-1");
    expect(moderationCommand?.detail).toContain("Corridor listening sessions");

    const safetyCommand = summary.fullCommandQueue.find(
      (item) => item.key === "resolve-safety-crash-data-pulls"
    );
    expect(safetyCommand?.title).toBe("Retry failed crash data pulls");
    expect(safetyCommand?.detail).toMatch(/screening-level safety analysis/i);

    const receivable = summary.fullCommandQueue.find((item) => item.key === "advance-client-invoice-drafts");
    expect(receivable?.badges).toContainEqual({ label: "Awaiting payment", value: 1 });
  });

  it("reports a lane it could not read as unmeasured instead of as an empty lane", async () => {
    const supabase = createSupabaseStub({
      engagement_campaigns: { error: { message: "permission denied for table engagement_campaigns" } },
      engagement_items: { error: { message: "permission denied for table engagement_items" } },
      model_runs: { error: { message: 'relation "model_runs" does not exist' } },
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    const observations = summary.moduleObservations;

    expect(observations?.engagement).toMatchObject({
      campaigns: null,
      activeCampaigns: null,
      moderationActionableItems: null,
      approvedItems: null,
      leadActiveCampaign: null,
    });
    expect(observations?.modeling).toMatchObject({
      modelRuns: null,
      activeModelRuns: null,
      failedModelRuns: null,
      succeededModelRuns: null,
    });

    expect(observations?.unreadable.map((failure) => failure.label)).toEqual(
      expect.arrayContaining([
        "engagement campaigns",
        "model runs",
        "engagement comments awaiting moderation",
        "approved engagement comments",
      ])
    );
    expect(observations?.unreadable.map((failure) => failure.message)).toContain(
      "permission denied for table engagement_items"
    );

    // The point of the whole exercise: an unreadable lane raises no command. A
    // queue item would assert work exists; its absence must not assert the lane
    // is clear either, which is what `unreadable` above is for.
    const queueKeys = summary.fullCommandQueue.map((item) => item.key);
    expect(queueKeys).not.toContain("moderate-engagement-comments");
    expect(queueKeys).not.toContain("resolve-failed-model-runs");

    expect(summary.headline).toContain("could not be read in full");
    expect(summary.detail).toContain("engagement comments awaiting moderation");
  });

  it("keeps the total exact but the breakdown unmeasured when a read saw only part of the workspace", async () => {
    const supabase = createSupabaseStub({
      // Two rows returned, five thousand matched: the failed row below is a fact
      // about the window, not about the workspace.
      model_runs: { rows: [{ id: "run-1", status: "failed" }, { id: "run-2", status: "succeeded" }], count: 5000 },
      kb_documents: { rows: [{ id: "doc-1", status: "failed" }], count: 900 },
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    const observations = summary.moduleObservations;

    expect(summary.headline).toBe("Workspace command queue could not be read in full");
    expect(summary.detail).toMatch(/part of.*model runs.*knowledge base documents/i);
    expect(observations?.modeling.modelRuns).toBe(5000);
    expect(observations?.modeling.failedModelRuns).toBeNull();
    expect(observations?.modeling.succeededModelRuns).toBeNull();
    expect(observations?.evidence.knowledgeDocuments).toBe(900);
    expect(observations?.evidence.failedKnowledgeDocuments).toBeNull();

    // A clipped read is not a failed read: nothing is disclosed as unreadable,
    // and no command is raised off a count that only covered a window.
    expect(observations?.unreadable).toEqual([]);
    const queueKeys = summary.fullCommandQueue.map((item) => item.key);
    expect(queueKeys).not.toContain("resolve-failed-model-runs");
    expect(queueKeys).not.toContain("resolve-knowledge-extraction-failures");
  });

  it("keeps an unreadable dataset list distinct from an empty document list", async () => {
    // The Data Hub and the Knowledge Base are separate tables that fail
    // separately, so the common failure is half a lane, not none of it. With
    // one read failed and the other legitimately empty, the lane must not
    // report the absence of records nobody counted.
    const supabase = createSupabaseStub({
      data_datasets: { error: { message: "permission denied for table data_datasets" } },
      kb_documents: [],
    });

    const summary = await loadWorkspaceOperationsSummaryForWorkspace(supabase, "workspace-1");
    expect(summary.moduleObservations?.evidence).toMatchObject({
      datasets: null, datasetsNeedingAttention: null, knowledgeDocuments: 0, readyKnowledgeDocuments: 0,
    });
    expect(summary.moduleObservations?.unreadable.map((failure) => failure.label)).toEqual(["data hub datasets"]);
    expect(summary.detail).toContain("data hub datasets");
    expect(summary.headline).not.toContain("is clear");
  });

  it("keeps a draft client bill separate from a claim against an award in the same workspace", async () => {
    const summary = await loadWorkspaceOperationsSummaryForWorkspace(createSupabaseStub({
      projects: [{ id: "p", name: "Crossing", status: "active", delivery_phase: "delivery", updated_at: null }],
      funding_awards: [{ id: "award", project_id: "p", title: "Access", awarded_amount: 1000, spending_status: "active" }],
      billing_invoice_records: [{
        id: "claim", project_id: "p", funding_award_id: "award", request_receipts: [], status: "submitted", amount: 400,
        retention_percent: 0, retention_amount: 0, due_date: null,
      }],
      client_invoices: [{ id: "client", status: "draft" }],
    }), "workspace-1");

    const bill = summary.fullCommandQueue.find((item) => item.key === "advance-client-invoice-drafts");
    const claim = summary.fullCommandQueue.find((item) => item.key === "advance-project-reimbursement-invoicing");
    if (!bill || !claim) throw new Error("Expected both invoice actions");
    expect(isGrantsCommand(bill)).toBe(false);
    expect(resolveWorkspaceCommandHref(bill)).toBe("/invoicing");
    expect(isGrantsCommand(claim)).toBe(true);
    expect(resolveWorkspaceCommandHref(claim)).toBe("/grants?focusInvoiceId=claim#grants-reimbursement-triage");
  });
});
