import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const markScenarioLinkedReportsBasisStaleMock = vi.fn();

const scenarioSetMaybeSingleMock = vi.fn();
const scenarioSetEqMock = vi.fn(() => ({ maybeSingle: scenarioSetMaybeSingleMock }));
const scenarioSetSelectMock = vi.fn(() => ({ eq: scenarioSetEqMock }));

const membershipMaybeSingleMock = vi.fn();
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqWorkspaceMock = vi.fn(() => ({ eq: membershipEqUserMock }));
const membershipSelectMock = vi.fn(() => ({ eq: membershipEqWorkspaceMock }));

const runsMaybeSingleMock = vi.fn();
const runsEqIdMock = vi.fn(() => ({ maybeSingle: runsMaybeSingleMock }));
const runsEqWorkspaceMock = vi.fn(() => ({ eq: runsEqIdMock }));
const runsSelectMock = vi.fn(() => ({ eq: runsEqWorkspaceMock }));

const modelRunsMaybeSingleMock = vi.fn();
const modelRunsEqIdMock = vi.fn(() => ({ maybeSingle: modelRunsMaybeSingleMock }));
const modelRunsEqWorkspaceMock = vi.fn(() => ({ eq: modelRunsEqIdMock }));
const modelRunsSelectMock = vi.fn(() => ({ eq: modelRunsEqWorkspaceMock }));

const entrySingleMock = vi.fn();
const entryInsertSelectMock = vi.fn(() => ({ single: entrySingleMock }));
const entryInsertMock = vi.fn(() => ({ select: entryInsertSelectMock }));

const existingEntryMaybeSingleMock = vi.fn();
const existingEntryEqScenarioSetMock = vi.fn(() => ({ maybeSingle: existingEntryMaybeSingleMock }));
const existingEntryEqIdMock = vi.fn(() => ({ eq: existingEntryEqScenarioSetMock }));
const existingEntrySelectMock = vi.fn(() => ({ eq: existingEntryEqIdMock }));
const entryId = "66666666-6666-4666-8666-666666666666";
const setId = "11111111-1111-4111-8111-111111111111";
const oldRun = "55555555-5555-4555-8555-555555555555";
const modelRun = "88888888-8888-4888-8888-888888888888";
const write = {
  eq: vi.fn().mockReturnThis(), filter: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(), maybeSingle: vi.fn(),
};
const entryUpdateMock = vi.fn(() => write);

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const fromMock = vi.fn((table: string) => {
  if (table === "scenario_sets") {
    return {
      select: scenarioSetSelectMock,
    };
  }

  if (table === "workspace_members") {
    return {
      select: membershipSelectMock,
    };
  }

  if (table === "runs") {
    return {
      select: runsSelectMock,
    };
  }

  if (table === "model_runs") {
    return {
      select: modelRunsSelectMock,
    };
  }

  if (table === "scenario_entries") {
    return {
      select: existingEntrySelectMock,
      insert: entryInsertMock,
      update: entryUpdateMock,
    };
  }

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

import { POST as postScenarioEntry } from "@/app/api/scenarios/[scenarioSetId]/entries/route";
import { PATCH as patchScenarioEntry } from "@/app/api/scenarios/[scenarioSetId]/entries/[entryId]/route";

describe("scenario entry routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    write.maybeSingle.mockResolvedValue({ data: { id: entryId, attached_run_id: oldRun, attached_model_run_id: null }, error: null });

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "22222222-2222-4222-8222-222222222222",
        },
      },
    });

    scenarioSetMaybeSingleMock.mockResolvedValue({
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        workspace_id: "33333333-3333-4333-8333-333333333333",
        project_id: "44444444-4444-4444-8444-444444444444",
        title: "Downtown alternatives",
        baseline_entry_id: null,
      },
      error: null,
    });

    membershipMaybeSingleMock.mockResolvedValue({
      data: {
        workspace_id: "33333333-3333-4333-8333-333333333333",
        role: "member",
      },
      error: null,
    });

    runsMaybeSingleMock.mockResolvedValue({
      data: {
        id: "55555555-5555-4555-8555-555555555555",
        workspace_id: "33333333-3333-4333-8333-333333333333",
        title: "Baseline run",
      },
      error: null,
    });

    modelRunsMaybeSingleMock.mockResolvedValue({
      data: {
        id: "88888888-8888-4888-8888-888888888888",
        workspace_id: "33333333-3333-4333-8333-333333333333",
        run_title: "Corridor screening run",
        engine_key: "aequilibrae",
        status: "succeeded",
      },
      error: null,
    });

    entrySingleMock.mockResolvedValue({
      data: {
        id: "66666666-6666-4666-8666-666666666666",
        entry_type: "baseline",
        label: "Existing conditions",
      },
      error: null,
    });

    existingEntryMaybeSingleMock.mockResolvedValue({
      data: {
        id: "66666666-6666-4666-8666-666666666666",
        scenario_set_id: "11111111-1111-4111-8111-111111111111",
        entry_type: "alternative",
        label: "Protected bike package",
        status: "draft",
        attached_run_id: "55555555-5555-4555-8555-555555555555",
      },
      error: null,
    });
    markScenarioLinkedReportsBasisStaleMock.mockResolvedValue({
      staleReportIds: ["99999999-9999-4999-8999-999999999999"],
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("POST creates a baseline entry", async () => {
    const response = await postScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entryType: "baseline",
          label: "Existing conditions",
          attachedRunId: "55555555-5555-4555-8555-555555555555",
          assumptions: { horizon: 2045 },
        }),
      }),
      {
        params: Promise.resolve({ scenarioSetId: "11111111-1111-4111-8111-111111111111" }),
      }
    );

    expect(response.status).toBe(201);
    expect(entryInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scenario_set_id: "11111111-1111-4111-8111-111111111111",
        entry_type: "baseline",
        attached_run_id: "55555555-5555-4555-8555-555555555555",
      })
    );
    expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scenarioSetId: "11111111-1111-4111-8111-111111111111",
        workspaceId: "33333333-3333-4333-8333-333333333333",
        runId: null,
        reason: "Scenario entry Existing conditions changed the linked RTP packet basis.",
      })
    );
    expect(mockAudit.info).toHaveBeenCalledWith(
      "scenario_entry_created",
      expect.objectContaining({ staleReportCount: 1 })
    );
  });

  it("POST rejects a second baseline when one already exists", async () => {
    scenarioSetMaybeSingleMock.mockResolvedValueOnce({
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        workspace_id: "33333333-3333-4333-8333-333333333333",
        baseline_entry_id: "existing-baseline",
      },
      error: null,
    });

    const response = await postScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entryType: "baseline",
          label: "Duplicate baseline",
        }),
      }),
      {
        params: Promise.resolve({ scenarioSetId: "11111111-1111-4111-8111-111111111111" }),
      }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "This scenario set already has a baseline entry" });
  });

  const patch = (body: object) => patchScenarioEntry(
    new NextRequest("http://localhost/api", { method: "PATCH", body: JSON.stringify(body) }),
    { params: Promise.resolve({ scenarioSetId: setId, entryId }) }
  );

  it.each(["analysis", "model", "empty"])("PATCH cannot overwrite a newer launch from a stale %s selection", async kind => {
    const previous = kind === "empty" ? undefined : { kind, id: oldRun };
    write.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const response = await patch({ attachedRunId: null, attachedModelRunId: kind === "model" ? null : modelRun, replaceAttachment: previous });
    expect(response.status).toBe(409);
    expect(existingEntrySelectMock).toHaveBeenCalledWith("id, scenario_set_id, entry_type, label, status, attached_run_id");
    expect(write.eq).toHaveBeenCalledWith("status", "draft");
    expect(write.eq).toHaveBeenCalledWith("id", entryId);
    expect(write.eq).toHaveBeenCalledWith("scenario_set_id", setId);
    expect(write.filter).toHaveBeenCalledWith("attached_run_id", ...(kind === "analysis" ? ["eq", oldRun] : ["is", "null"]));
    expect(write.filter).toHaveBeenCalledWith("attached_model_run_id", ...(kind === "model" ? ["eq", oldRun] : ["is", "null"]));
    expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
  });

  it.each([
    { id: entryId, attached_run_id: oldRun, attached_model_run_id: null },
    { id: entryId, attached_run_id: null, attached_model_run_id: modelRun },
    { id: "other", attached_run_id: null, attached_model_run_id: null },
  ])("PATCH refuses to confirm a clear with a mismatched receipt %j", async data => {
    write.maybeSingle.mockResolvedValueOnce({ data, error: null });
    const response = await patch({ attachedRunId: null, attachedModelRunId: null, replaceAttachment: { kind: "analysis", id: oldRun } });
    expect(response.status).toBe(409);
    expect(write.select).toHaveBeenCalledWith("id, attached_run_id, attached_model_run_id");
    expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
  });

  it("PATCH does not mark reports stale after an unconfirmed label edit", async () => {
    write.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await patch({ label: "New label" })).status).toBe(409);
    expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
  });

  it("PATCH leaves both attachment slots untouched for a label edit", async () => {
    expect((await patch({ label: "New label" })).status).toBe(200);
    expect(entryUpdateMock).toHaveBeenCalledWith({ label: "New label", slug: expect.stringMatching(/^new-label-/) });
    expect(write.filter).not.toHaveBeenCalled();
    expect(write.select).toHaveBeenCalledWith("id");
  });

  it("PATCH confirms clearing a model attachment only from the observed run", async () => {
    write.maybeSingle.mockResolvedValueOnce({ data: { id: entryId, attached_run_id: null, attached_model_run_id: null }, error: null });
    const response = await patch({ attachedModelRunId: null, replaceAttachment: { kind: "model", id: modelRun } });
    expect(response.status).toBe(200);
    expect(write.filter).toHaveBeenCalledWith("attached_model_run_id", "eq", modelRun);
    expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledOnce();
  });

  it("PATCH retries only a confirmed missing model column and keeps the previous analysis guard", async () => {
    write.maybeSingle.mockResolvedValueOnce({ data: null, error: {
      code: "42703", message: "column scenario_entries.attached_model_run_id does not exist",
    }}).mockResolvedValueOnce({ data: null, error: null });
    const response = await patch({ attachedRunId: null, replaceAttachment: { kind: "analysis", id: oldRun } });
    expect(response.status).toBe(409);
    expect(entryUpdateMock).toHaveBeenLastCalledWith({ attached_run_id: null });
    expect(write.filter).toHaveBeenLastCalledWith("attached_run_id", "eq", oldRun);
    expect(write.select).toHaveBeenLastCalledWith("id, attached_run_id");
    expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
  });

  it.each([false, true])("PATCH probes a cache miss before a legacy write (column absent %s)", async absent => {
    const original = await existingEntryMaybeSingleMock();
    existingEntryMaybeSingleMock.mockResolvedValueOnce(original).mockResolvedValueOnce(
      absent ? { data: null, error: { code: "42703", message: "column scenario_entries.attached_model_run_id does not exist" } }
        : { data: { attached_model_run_id: modelRun }, error: null }
    );
    write.maybeSingle.mockResolvedValueOnce({ data: null, error: {
      code: "PGRST204", message: "Could not find the 'attached_model_run_id' column of 'scenario_entries' in the schema cache",
    }});
    expect((await patch({ attachedRunId: oldRun })).status).toBe(absent ? 200 : 503);
    expect(existingEntrySelectMock).toHaveBeenLastCalledWith("attached_model_run_id");
    expect(entryUpdateMock).toHaveBeenCalledTimes(absent ? 2 : 1);
    expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledTimes(absent ? 1 : 0);
  });

  it("PATCH does not drop the model slot guard on a schema cache error", async () => {
    write.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: "PGRST204", message: "schema cache unavailable" } });
    expect((await patch({ attachedRunId: oldRun })).status).toBe(503);
    expect(entryUpdateMock).toHaveBeenCalledTimes(1);
    expect(markScenarioLinkedReportsBasisStaleMock).not.toHaveBeenCalled();
  });

  it("PATCH updates an entry and marks linked RTP packet basis stale", async () => {
    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          replaceAttachment: { kind: "analysis", id: oldRun },
          label: "Updated alternative",
          status: "ready",
          attachedRunId: "55555555-5555-4555-8555-555555555555",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(entryUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "Updated alternative",
        status: "ready",
        attached_run_id: "55555555-5555-4555-8555-555555555555",
      })
    );
    expect(markScenarioLinkedReportsBasisStaleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scenarioSetId: "11111111-1111-4111-8111-111111111111",
        workspaceId: "33333333-3333-4333-8333-333333333333",
        runId: null,
        reason: "Scenario entry Updated alternative changed the linked RTP packet basis.",
      })
    );
    expect(mockAudit.info).toHaveBeenCalledWith(
      "scenario_entry_updated",
      expect.objectContaining({ staleReportCount: 1 })
    );
  });

  it("PATCH attaches a workspace model run and clears the legacy attachment", async () => {
    write.maybeSingle.mockResolvedValueOnce({ data: { id: entryId, attached_run_id: null, attached_model_run_id: modelRun }, error: null });
    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          replaceAttachment: { kind: "analysis", id: oldRun },
          attachedModelRunId: "88888888-8888-4888-8888-888888888888",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(modelRunsEqWorkspaceMock).toHaveBeenCalledWith(
      "workspace_id",
      "33333333-3333-4333-8333-333333333333"
    );
    expect(entryUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        attached_model_run_id: "88888888-8888-4888-8888-888888888888",
        attached_run_id: null,
      })
    );
  });

  it("PATCH clears the model attachment when a legacy run is attached", async () => {
    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          replaceAttachment: { kind: "model", id: modelRun },
          attachedRunId: "55555555-5555-4555-8555-555555555555",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(entryUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        attached_run_id: "55555555-5555-4555-8555-555555555555",
        attached_model_run_id: null,
      })
    );
  });

  it("PATCH rejects attaching both a legacy run and a model run at once", async () => {
    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          attachedRunId: "55555555-5555-4555-8555-555555555555",
          attachedModelRunId: "88888888-8888-4888-8888-888888888888",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Attach either an analysis run or a model run, not both",
    });
    expect(entryUpdateMock).not.toHaveBeenCalled();
  });

  it("PATCH rejects a model run outside the workspace", async () => {
    modelRunsMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          attachedModelRunId: "88888888-8888-4888-8888-888888888888",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Attached model run is invalid for this workspace",
    });
    expect(entryUpdateMock).not.toHaveBeenCalled();
  });

  it("PATCH answers 503 when a model attachment hits a pre-migration database", async () => {
    write.maybeSingle.mockResolvedValueOnce({
      error: { message: 'column "attached_model_run_id" of relation "scenario_entries" does not exist' },
    });

    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          attachedModelRunId: "88888888-8888-4888-8888-888888888888",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("model-run-attachment migration"),
    });
  });

  it("PATCH rejects promoting an alternative when another baseline already exists", async () => {
    scenarioSetMaybeSingleMock.mockResolvedValueOnce({
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        workspace_id: "33333333-3333-4333-8333-333333333333",
        baseline_entry_id: "existing-baseline",
      },
      error: null,
    });

    const response = await patchScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries/2", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entryType: "baseline",
        }),
      }),
      {
        params: Promise.resolve({
          scenarioSetId: "11111111-1111-4111-8111-111111111111",
          entryId: "66666666-6666-4666-8666-666666666666",
        }),
      }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "This scenario set already has a baseline entry" });
  });

  it("POST refuses a viewer and inserts nothing", async () => {
    // scenario_entries' RLS write policy asks only for membership; the matrix
    // action "scenarios.write" is what actually keeps a viewer out.
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: "33333333-3333-4333-8333-333333333333", role: "viewer" },
      error: null,
    });

    const response = await postScenarioEntry(
      new NextRequest("http://localhost/api/scenarios/1/entries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entryType: "alternative", label: "Protected bike package" }),
      }),
      { params: Promise.resolve({ scenarioSetId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(403);
    expect(entryInsertMock).not.toHaveBeenCalled();
  });

  it("POST still creates for a member, an admin, and an owner", async () => {
    for (const role of ["member", "admin", "owner"]) {
      entryInsertMock.mockClear();
      membershipMaybeSingleMock.mockResolvedValue({
        data: { workspace_id: "33333333-3333-4333-8333-333333333333", role },
        error: null,
      });

      const response = await postScenarioEntry(
        new NextRequest("http://localhost/api/scenarios/1/entries", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ entryType: "alternative", label: "Protected bike package" }),
        }),
        { params: Promise.resolve({ scenarioSetId: "11111111-1111-4111-8111-111111111111" }) }
      );

      expect(response.status, `${role} should still be able to add a scenario entry`).toBe(201);
      expect(entryInsertMock).toHaveBeenCalledTimes(1);
    }
  });
});
