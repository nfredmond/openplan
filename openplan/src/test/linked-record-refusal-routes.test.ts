import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { LINKED_RECORD_NOT_FOUND } from "@/lib/http/write-outcome";

type Kind = "insert" | "update";

const ID = "00000000-0000-4000-8000-000000000001";
/** The one row every read finds: this person owns the workspace, and every id matches. */
const ROW = {
  id: ID, workspace_id: ID, user_id: ID, project_id: ID, plan_id: ID, version_id: ID, package_id: ID,
  package_version_id: ID, scenario_set_id: ID, model_id: ID, report_id: ID, opportunity_id: ID, rtp_cycle_id: ID,
  role: "owner", name: "Main Street", title: "Main Street", label: "Main Street", status: "draft", state: "working",
  descriptor_id: "local-unconfigured", plan_kind_key: "community", attachment_key: "map", source_analysis_run_id: ID,
  scenario_set: { workspace_id: ID },
  content_hash: "a".repeat(64), updated_at: "2026-01-01T00:00:00Z", current_working_version_id: ID,
};
let refused: { table: string; kind: Kind } | null = null;
let stored: Record<string, unknown> = ROW;
let met = false;

/** Every write is accepted except the refused one, which gets what the trigger raises. */
function from(table: string) {
  let kind: Kind | null = null;
  const run = () => {
    if (kind && refused?.table === table && refused.kind === kind) {
      met = true;
      return { data: null, error: { code: "23503", message: LINKED_RECORD_NOT_FOUND, details: `linked_id=${ID}` } };
    }
    return { data: [stored], count: 1, error: null };
  };
  const first = async () => ({ ...run(), data: run().data?.[0] ?? null });
  const builder: Record<string, unknown> = new Proxy(
    {
      insert: () => ((kind = "insert"), builder),
      upsert: () => ((kind = "insert"), builder),
      update: () => ((kind = "update"), builder),
      single: first,
      maybeSingle: first,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    } as Record<string, unknown>,
    { get: (own, name: string) => own[name] ?? (() => builder) }
  );
  return builder;
}
const client = {
  from,
  rpc: async () => ({ data: null, error: null }),
  auth: { getUser: async () => ({ data: { user: { id: ID } }, error: null }) },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, createServiceRoleClient: () => client }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { POST as createRecord } from "@/app/api/data-hub/records/route";
import { POST as createCampaign } from "@/app/api/engagement/campaigns/route";
import { PATCH as changeCampaign } from "@/app/api/engagement/campaigns/[campaignId]/route";
import { POST as createAward } from "@/app/api/funding-awards/route";
import { POST as createOpportunity } from "@/app/api/funding-opportunities/route";
import { PATCH as changeOpportunity } from "@/app/api/funding-opportunities/[opportunityId]/route";
import { PATCH as changeAttachment } from "@/app/api/funding-opportunities/[opportunityId]/attachments/[attachmentId]/route";
import { POST as saveContent } from "@/app/api/land-use-plans/[planId]/content/route";
import { POST as saveImplementation } from "@/app/api/land-use-plans/[planId]/implementation/route";
import { POST as saveProcess } from "@/app/api/land-use-plans/[planId]/process/route";
import { POST as saveRelease } from "@/app/api/land-use-plans/[planId]/review-releases/route";
import { POST as saveReview } from "@/app/api/land-use-plans/[planId]/reviews/route";
import { POST as createModel } from "@/app/api/models/route";
import { PATCH as changeModel } from "@/app/api/models/[modelId]/route";
import { PATCH as promoteRun } from "@/app/api/models/[modelId]/runs/[modelRunId]/route";
import { POST as createConnector } from "@/app/api/network-packages/[packageId]/versions/[versionId]/connectors/route";
import { POST as createPlan } from "@/app/api/plans/route";
import { PATCH as changePlan } from "@/app/api/plans/[planId]/route";
import { POST as createProgram } from "@/app/api/programs/route";
import { PATCH as changeProgram } from "@/app/api/programs/[programId]/route";
import { POST as createReport } from "@/app/api/reports/route";
import { PATCH as changeReport } from "@/app/api/reports/[reportId]/route";
import { POST as createScenarioSet } from "@/app/api/scenarios/route";
import { POST as createEntry } from "@/app/api/scenarios/[scenarioSetId]/entries/route";
import { PATCH as changeEntry } from "@/app/api/scenarios/[scenarioSetId]/entries/[entryId]/route";
import { POST as createLayer } from "@/app/api/workspace-gis/layers/route";
import { PATCH as changeLayer } from "@/app/api/workspace-gis/layers/[layerId]/route";

/** Each route is typed with its own params, and one object holds them all. */
type Handler = (request: NextRequest, context: never) => Promise<Response>;
const params = Object.fromEntries(
  ["campaignId", "opportunityId", "attachmentId", "modelId", "modelRunId", "packageId", "versionId", "planId", "programId", "reportId", "scenarioSetId", "entryId", "layerId"].map((name) => [name, ID])
);

const title = "Main Street";
const link = { linkType: "report", linkedId: ID };
const CASES: Array<[name: string, handler: unknown, body: unknown, table: string, kind: Kind, kept?: string, row?: Record<string, unknown>]> = [
  ["new data set", createRecord, { recordType: "dataset", workspaceId: ID, name: title }, "data_datasets", "insert"],
  ["new data set's project", createRecord, { recordType: "dataset", workspaceId: ID, name: title, projectId: ID }, "data_dataset_project_links", "insert", "The dataset was created without its project. "],
  ["new campaign", createCampaign, { projectId: ID, title }, "engagement_campaigns", "insert"],
  ["campaign", changeCampaign, { projectId: ID }, "engagement_campaigns", "update"],
  ["new award", createAward, { projectId: ID, title, awardedAmount: 1 }, "funding_awards", "insert"],
  ["new call", createOpportunity, { projectId: ID, title }, "funding_opportunities", "insert"],
  ["call", changeOpportunity, { title }, "funding_opportunities", "update"],
  ["call attachment", changeAttachment, { title }, "funding_opportunity_attachments", "update", "", { status: "missing" }],
  ["new model", createModel, { projectId: ID, title, modelFamily: "other" }, "models", "insert"],
  ["new model's links", createModel, { projectId: ID, title, modelFamily: "other", links: [link] }, "model_links", "insert", "The model was created without its links. "],
  ["model", changeModel, { title }, "models", "update"],
  ["new connector", createConnector, { zone_id: ID }, "network_connectors", "insert"],
  ["new plan", createPlan, { projectId: ID, title, planType: "other" }, "plans", "insert"],
  ["new plan's links", createPlan, { projectId: ID, title, planType: "other", links: [link] }, "plan_links", "insert", "The plan was created without its links. "],
  ["plan", changePlan, { title }, "plans", "update"],
  ["new program", createProgram, { projectId: ID, title, programType: "other", cycleName: title }, "programs", "insert"],
  ["new program's links", createProgram, { projectId: ID, title, programType: "other", cycleName: title, links: [link] }, "program_links", "insert", "The program was created without its links. "],
  ["program", changeProgram, { title }, "programs", "update"],
  ["new report", createReport, { projectId: ID, title, reportType: "project_status" }, "reports", "insert"],
  ["new report's runs", createReport, { projectId: ID, title, reportType: "project_status", runIds: [ID] }, "report_runs", "insert", "The report was created without its runs. "],
  ["new report's model runs", createReport, { projectId: ID, title, reportType: "project_status", modelRunIds: [ID] }, "report_runs", "insert", "The report was created without all of its runs. "],
  ["report", changeReport, { title }, "reports", "update"],
  ["report's runs", changeReport, { runIds: [ID] }, "report_runs", "insert", "The earlier linked runs were removed. "],
  ["report's model runs", changeReport, { modelRunIds: [ID] }, "report_runs", "insert", "The earlier linked runs were removed. "],
  ["new scenario set", createScenarioSet, { projectId: ID, title }, "scenario_sets", "insert"],
  ["new scenario", createEntry, { entryType: "alternative", label: title }, "scenario_entries", "insert"],
  ["scenario", changeEntry, { label: title }, "scenario_entries", "update"],
  ["new map layer", createLayer, { name: title }, "workspace_gis_layers", "insert"],
  ["map layer", changeLayer, { projectId: ID }, "workspace_gis_layers", "update"],
  ["promoted scenario", promoteRun, { scenarioEntryId: ID }, "scenario_entries", "update", "", { status: "succeeded" }],
  ["promoted model run", promoteRun, { scenarioEntryId: ID }, "model_runs", "update", "The scenario was updated, but not the model run. ", { status: "succeeded", attached_run_id: ID, attached_model_run_id: null }],
  ["new plan content", saveContent, { operation: "create", nodeKind: "policy", title }, "land_use_plan_content_nodes", "insert"],
  ["plan content", saveContent, { operation: "update", nodeId: ID, title }, "land_use_plan_content_nodes", "update"],
  ["new implementation action", saveImplementation, { operation: "create", title }, "land_use_plan_implementation_actions", "insert"],
  ["implementation action", saveImplementation, { operation: "update", actionId: ID, title }, "land_use_plan_implementation_actions", "update"],
  ["plan process record", saveProcess, { versionId: ID, processKey: "local_process", status: "in_progress", dueOn: null, completedOn: null, evidenceDocumentId: ID, notes: null }, "land_use_plan_process_records", "insert"],
  ["plan review event", saveReview, { operation: "record_event", versionId: ID, eventKind: "hearing" }, "land_use_plan_review_events", "insert"],
  ["plan consultation", saveReview, { operation: "record_consultation", versionId: ID, status: "initiated" }, "land_use_plan_consultation_records", "update"],
  ["plan review release", saveRelease, { operation: "release", versionId: ID, versionContentHash: "a".repeat(64), reviewMethod: "engagement_campaign", reviewOpenOn: "2026-01-01", reviewCloseOn: "2026-02-01", engagementCampaignId: ID, externalReviewDocumentId: null }, "land_use_plan_review_releases", "insert", "", { state: "public_review", status: "active" }],
];

describe("a save the database refuses because a linked record is not in the workspace", () => {
  beforeEach(() => {
    met = false;
  });

  it.each(CASES)("%s", async (_name, handler, body, table, kind, kept = "", row = {}) => {
    refused = { table, kind };
    stored = { ...ROW, ...row };
    const response = await (handler as Handler)(
      new NextRequest("http://localhost/api", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve(params) } as never
    );
    const answer = await response.json();
    expect(met, `the ${kind} on ${table} was never tried: ${JSON.stringify(answer)}`).toBe(true);
    expect(answer).toEqual({ error: `${kept}A linked record was not found in this workspace.` });
    expect(response.status).toBe(404);
  });
});
