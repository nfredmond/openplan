import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const markScenarioLinkedReportsBasisStaleMock = vi.fn();

const MODEL_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const MODEL_RUN_ID = "33333333-3333-4333-8333-333333333333";
const SCENARIO_SET_ID = "44444444-4444-4444-8444-444444444444";
const SCENARIO_ENTRY_ID = "55555555-5555-4555-8555-555555555555";
const SOURCE_RUN_ID = "66666666-6666-4666-8666-666666666666";

// models: select chain via loadModelAccess + update for last_run_recorded_at
const modelMaybeSingleMock = vi.fn();
const modelEqMock = vi.fn(() => ({ maybeSingle: modelMaybeSingleMock }));
const modelSelectMock = vi.fn(() => ({ eq: modelEqMock }));
const modelsUpdateEqMock = vi.fn().mockResolvedValue({ error: null });
const modelsUpdateMock = vi.fn(() => ({ eq: modelsUpdateEqMock }));

// workspace_members: select chain via loadModelAccess
const membershipMaybeSingleMock = vi.fn();
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqWorkspaceMock = vi.fn(() => ({ eq: membershipEqUserMock }));
const membershipSelectMock = vi.fn(() => ({ eq: membershipEqWorkspaceMock }));

// model_runs: select (PATCH lookup) + insert (POST create) + update (POST succeed only)
const modelRunMaybeSingleMock = vi.fn();
const modelRunEqModelIdMock = vi.fn(() => ({ maybeSingle: modelRunMaybeSingleMock }));
const modelRunEqIdMock = vi.fn(() => ({ eq: modelRunEqModelIdMock }));
const modelRunSelectMock = vi.fn(() => ({ eq: modelRunEqIdMock }));
const modelRunInsertMock = vi.fn().mockResolvedValue({ error: null });
const modelRunUpdateEqMock = vi.fn().mockResolvedValue({ error: null });
const modelRunUpdateMock = vi.fn(() => ({ eq: modelRunUpdateEqMock }));

// scenario_entries: select (entry lookup in both routes) + update (attach in both routes)
const scenarioEntryMaybeSingleMock = vi.fn();
const scenarioEntryEqMock = vi.fn((_column: string, _id: string) => ({ maybeSingle: scenarioEntryMaybeSingleMock }));
const scenarioEntrySelectMock = vi.fn(() => ({ eq: scenarioEntryEqMock }));
const attached = { id: SCENARIO_ENTRY_ID, attached_run_id: SOURCE_RUN_ID, attached_model_run_id: null };
const write = {
  eq: vi.fn().mockReturnThis(), filter: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(), maybeSingle: vi.fn(),
};
const scenarioEntryUpdateMock = vi.fn((_values: Pick<typeof attached, "attached_run_id" | "attached_model_run_id">) => write);

// model_links: select chain (3 eqs + maybeSingle) + insert
const modelLinksMaybeSingleMock = vi.fn();
const modelLinksEq3Mock = vi.fn(() => ({ maybeSingle: modelLinksMaybeSingleMock }));
const modelLinksEq2Mock = vi.fn(() => ({ eq: modelLinksEq3Mock }));
const modelLinksEq1Mock = vi.fn(() => ({ eq: modelLinksEq2Mock }));
const modelLinksSelectMock = vi.fn(() => ({ eq: modelLinksEq1Mock }));
const modelLinksInsertMock = vi.fn().mockResolvedValue({ error: null });

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const fromMock = vi.fn((table: string) => {
  if (table === "models") return { select: modelSelectMock, update: modelsUpdateMock };
  if (table === "workspace_members") return { select: membershipSelectMock };
  if (table === "model_runs") {
    return { select: modelRunSelectMock, insert: modelRunInsertMock, update: modelRunUpdateMock };
  }
  if (table === "scenario_entries") {
    return { select: scenarioEntrySelectMock, update: scenarioEntryUpdateMock };
  }
  if (table === "model_links") return { select: modelLinksSelectMock, insert: modelLinksInsertMock };
  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/reports/scenario-writeback", () => ({
  markScenarioLinkedReportsBasisStale: (...args: unknown[]) => markScenarioLinkedReportsBasisStaleMock(...args),
}));

import { PATCH as patchModelRun } from "@/app/api/models/[modelId]/runs/[modelRunId]/route";
import { POST as postModelRun } from "@/app/api/models/[modelId]/runs/route";

describe("model run write-back", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    write.maybeSingle.mockResolvedValue({ data: attached, error: null });

    createApiAuditLoggerMock.mockReturnValue(mockAudit);

    authGetUserMock.mockResolvedValue({
      data: { user: { id: "user-1" } },
    });

    modelMaybeSingleMock.mockResolvedValue({
      data: {
        id: MODEL_ID,
        workspace_id: WORKSPACE_ID,
        scenario_set_id: SCENARIO_SET_ID,
        title: "County mobility model",
        model_family: "travel_demand",
        config_version: "v1",
        config_json: {
          runTemplate: {
            queryText: "Evaluate county demand shifts",
            corridorGeojson: {
              type: "Polygon",
              coordinates: [
                [
                  [-121.5, 39.1],
                  [-121.4, 39.1],
                  [-121.4, 39.2],
                  [-121.5, 39.1],
                ],
              ],
            },
          },
        },
      },
      error: null,
    });

    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "member" },
      error: null,
    });

    scenarioEntryMaybeSingleMock.mockResolvedValue({
      data: {
        id: SCENARIO_ENTRY_ID,
        scenario_set_id: SCENARIO_SET_ID,
        scenario_set: { workspace_id: WORKSPACE_ID },
        label: "Protected bike package",
        entry_type: "alternative",
        status: "draft",
        assumptions_json: null,
      },
      error: null,
    });

    modelRunMaybeSingleMock.mockResolvedValue({
      data: {
        id: MODEL_RUN_ID,
        model_id: MODEL_ID,
        scenario_entry_id: null,
        scenario_set_id: SCENARIO_SET_ID,
        source_analysis_run_id: SOURCE_RUN_ID,
        status: "succeeded",
        run_title: "County mobility model run",
      },
      error: null,
    });

    modelLinksMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    markScenarioLinkedReportsBasisStaleMock.mockResolvedValue({
      staleReportIds: ["report-1"],
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  describe("PATCH /api/models/[modelId]/runs/[modelRunId] — promote run", () => {
    it.each([false, true])("keeps the launch and every confirmed attachment when promoting to B and C together (C refused %s)", async (refuseC) => {
      const b = "77777777-7777-4777-8777-777777777777";
      const c = "88888888-8888-4888-8888-888888888888";
      const launch = { ...(await modelRunMaybeSingleMock()).data, scenario_entry_id: SCENARIO_ENTRY_ID };
      modelRunMaybeSingleMock.mockResolvedValue({ data: launch, error: null });
      const entry = (await scenarioEntryMaybeSingleMock()).data;
      const stored = new Map([[SCENARIO_ENTRY_ID, SOURCE_RUN_ID]]);
      const patch = (scenarioEntryId: string) => patchModelRun(
        new NextRequest("http://localhost/api", { method: "PATCH", body: JSON.stringify({ scenarioEntryId }) }),
        { params: Promise.resolve({ modelId: MODEL_ID, modelRunId: MODEL_RUN_ID }) }
      );
      // Each request has its own filters. A refused write leaves the earlier attachments intact.
      scenarioEntryEqMock.mockImplementation((_column: string, id: string) => ({
        maybeSingle: vi.fn().mockResolvedValue({ data: { ...entry, id }, error: null }),
      }));
      scenarioEntryUpdateMock.mockImplementation((values) => {
        let id = "";
        const query: typeof write = {
          eq: vi.fn().mockImplementation((key: string, value: string) => { if (key === "id") id = value; return query; }),
          filter: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (id === c && refuseC) return { data: null, error: null };
            stored.set(id, values.attached_run_id);
            return { data: { ...values, id }, error: null };
          }),
        };
        return query;
      });
      try {
        const [first, second] = await Promise.all([patch(b), patch(c)]);
        expect([first.status, second.status]).toEqual([200, refuseC ? 409 : 200]);
        expect(stored).toEqual(new Map((refuseC ? [SCENARIO_ENTRY_ID, b] : [SCENARIO_ENTRY_ID, b, c]).map(id => [id, SOURCE_RUN_ID])));
        expect(modelRunUpdateMock).not.toHaveBeenCalled();
        expect(modelRunSelectMock).toHaveBeenCalledWith(expect.stringContaining("scenario_entry_id, scenario_set_id"));
        expect(await first.json()).toMatchObject({ scenarioEntryId: b, launchScenarioEntryId: SCENARIO_ENTRY_ID, sourceAnalysisRunId: SOURCE_RUN_ID });
        if (!refuseC) expect(await second.json()).toMatchObject({ scenarioEntryId: c, launchScenarioEntryId: SCENARIO_ENTRY_ID });
        expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledTimes(refuseC ? 1 : 2);
      } finally {
        scenarioEntryEqMock.mockReset();
        scenarioEntryUpdateMock.mockReset();
      }
    });

    it("does not relink or mark reports stale if promotion matched no entry", async () => {
      write.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
      const response = await patchModelRun(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs/${MODEL_RUN_ID}`, {
          method: "PATCH", headers: { "content-type": "application/json" },
          body: JSON.stringify({ scenarioEntryId: SCENARIO_ENTRY_ID }),
        }), { params: Promise.resolve({ modelId: MODEL_ID, modelRunId: MODEL_RUN_ID }) }
      );
      expect(response.status).toBe(409);
      expect(modelRunUpdateMock).not.toHaveBeenCalled();
      expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
    });

    it("marks linked reports stale with scenario set and workspace", async () => {
      const response = await patchModelRun(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs/${MODEL_RUN_ID}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scenarioEntryId: SCENARIO_ENTRY_ID }),
        }),
        { params: Promise.resolve({ modelId: MODEL_ID, modelRunId: MODEL_RUN_ID }) }
      );

      expect(response.status).toBe(200);
      expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledWith(
        expect.objectContaining({
          scenarioSetId: SCENARIO_SET_ID,
          workspaceId: WORKSPACE_ID,
          runId: MODEL_RUN_ID,
          reason: "Linked model run County mobility model run promoted to scenario entry",
        })
      );
      expect(mockAudit.info).toHaveBeenCalledWith(
        "scenario_report_basis_stale_marked",
        expect.objectContaining({ staleReportCount: 1 })
      );
    });

    it("treats an entry from the planner's other workspace as missing and changes nothing", async () => {
      // Neither the model nor its run names a scenario set, so only the
      // workspace separates this entry from one the run may be attached to.
      const model = await modelMaybeSingleMock();
      modelMaybeSingleMock.mockResolvedValue({ ...model, data: { ...model.data, scenario_set_id: null } });
      const run = await modelRunMaybeSingleMock();
      modelRunMaybeSingleMock.mockResolvedValue({ ...run, data: { ...run.data, scenario_set_id: null } });
      const entry = await scenarioEntryMaybeSingleMock();
      const promote = () =>
        patchModelRun(
          new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs/${MODEL_RUN_ID}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ scenarioEntryId: SCENARIO_ENTRY_ID }),
          }),
          { params: Promise.resolve({ modelId: MODEL_ID, modelRunId: MODEL_RUN_ID }) }
        );

      scenarioEntryMaybeSingleMock.mockResolvedValueOnce({
        ...entry,
        data: { ...entry.data, scenario_set: { workspace_id: "77777777-7777-4777-8777-777777777777" } },
      });
      const refused = await promote();

      expect(refused.status).toBe(404);
      expect(await refused.json()).toEqual({ error: "Scenario entry not found" });
      expect(scenarioEntryUpdateMock).not.toHaveBeenCalled();
      expect(modelRunUpdateMock).not.toHaveBeenCalled();
      expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();

      // The same promotion inside one workspace still works.
      expect((await promote()).status).toBe(200);
      expect(scenarioEntryUpdateMock).toHaveBeenCalledTimes(1);
      expect(modelRunUpdateMock).not.toHaveBeenCalled();
    });

    it("logs a warning but still returns 200 when stale write-back fails", async () => {
      markScenarioLinkedReportsBasisStaleMock.mockResolvedValueOnce({
        staleReportIds: [],
        error: { message: "DB timeout", code: "57014" },
      });

      const response = await patchModelRun(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs/${MODEL_RUN_ID}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scenarioEntryId: SCENARIO_ENTRY_ID }),
        }),
        { params: Promise.resolve({ modelId: MODEL_ID, modelRunId: MODEL_RUN_ID }) }
      );

      expect(response.status).toBe(200);
      expect(mockAudit.warn).toHaveBeenCalledWith(
        "scenario_report_basis_stale_failed",
        expect.objectContaining({ message: "DB timeout", code: "57014" })
      );
    });
  });

  describe("POST /api/models/[modelId]/runs — launch with scenario attachment", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              runId: SOURCE_RUN_ID,
              metrics: { total_trips: 1200 },
              summary: "Run completed successfully.",
            }),
        })
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each([
      ["model", attached, null, true],
      ["analysis", attached, null, true],
      ["refused", null, { message: "permission denied" }, false],
      ["concurrent change", null, null, false],
      ["wrong run", { ...attached, attached_run_id: "other" }, null, false],
      ["wrong entry", { ...attached, id: "other" }, null, false],
      ["dual attachment", { ...attached, attached_model_run_id: MODEL_RUN_ID }, null, false],
      ["empty entry", attached, null, true],
    ] as const)("reports only confirmed attachments and marks reports stale accordingly (%s)", async (name, data, error, accepted) => {
      const kind = name === "empty entry" ? null : name === "analysis" ? "analysis" : "model";
      write.maybeSingle.mockResolvedValue({ data, error });
      const response = await postModelRun(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scenarioEntryId: SCENARIO_ENTRY_ID, attachToScenarioEntry: true,
            replaceAttachment: kind ? { kind, id: MODEL_RUN_ID } : undefined,
          }),
        }), { params: Promise.resolve({ modelId: MODEL_ID }) }
      );
      expect(response.status).toBe(201);
      const payload = await response.json();
      expect(payload).toMatchObject({ runId: SOURCE_RUN_ID, attachedScenarioEntryId: accepted ? SCENARIO_ENTRY_ID : null });
      expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (!accepted) expect(payload.notice).toMatch(/could not confirm/i);
      expect(scenarioEntryUpdateMock).toHaveBeenCalledWith({ attached_run_id: SOURCE_RUN_ID, attached_model_run_id: null, status: "ready" });
      expect(write.eq).toHaveBeenCalledWith("id", SCENARIO_ENTRY_ID);
      expect(write.eq).toHaveBeenCalledWith("scenario_set_id", SCENARIO_SET_ID);
      expect(write.eq).toHaveBeenCalledWith("status", "draft");
      expect(write.filter).toHaveBeenCalledWith("attached_run_id", ...(kind === "analysis" ? ["eq", MODEL_RUN_ID] : ["is", "null"]));
      expect(write.filter).toHaveBeenCalledWith("attached_model_run_id", ...(kind === "model" ? ["eq", MODEL_RUN_ID] : ["is", "null"]));
      expect(write.select).toHaveBeenCalledWith("id, attached_run_id, attached_model_run_id");
    });

    it("marks linked reports stale after attaching the run to a scenario entry", async () => {
      const response = await postModelRun(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scenarioEntryId: SCENARIO_ENTRY_ID,
            attachToScenarioEntry: true,
          }),
        }),
        { params: Promise.resolve({ modelId: MODEL_ID }) }
      );

      expect(response.status).toBe(201);
      expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledWith(
        expect.objectContaining({
          scenarioSetId: SCENARIO_SET_ID,
          workspaceId: WORKSPACE_ID,
          runId: expect.any(String),
          reason: "Linked model run Protected bike package succeeded",
        })
      );
      expect(mockAudit.info).toHaveBeenCalledWith(
        "scenario_report_basis_stale_marked",
        expect.objectContaining({ staleReportCount: 1 })
      );
    });

    it("does not mark linked reports stale when attachToScenarioEntry is not set", async () => {
      const response = await postModelRun(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}/runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scenarioEntryId: SCENARIO_ENTRY_ID,
            // attachToScenarioEntry omitted
          }),
        }),
        { params: Promise.resolve({ modelId: MODEL_ID }) }
      );

      expect(response.status).toBe(201);
      expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
    });
  });
});
