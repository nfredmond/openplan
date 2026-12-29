import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();

const MODEL_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const SCENARIO_SET_ID = "55555555-5555-4555-8555-555555555555";
const PLAN_ID = "66666666-6666-4666-8666-666666666666";
const NETWORK_PACKAGE_VERSION_ID = "77777777-7777-4777-8777-777777777777";
const OTHER_WORKSPACE_ID = "88888888-8888-4888-8888-888888888888";

const modelMaybeSingleMock = vi.fn();
const modelEqMock = vi.fn(() => ({ maybeSingle: modelMaybeSingleMock }));
const modelSelectMock = vi.fn(() => ({ eq: modelEqMock }));
const modelUpdateSingleMock = vi.fn();
const modelUpdateSelectMock = vi.fn(() => ({ single: modelUpdateSingleMock }));
const modelUpdateEqMock = vi.fn(() => ({ select: modelUpdateSelectMock }));
const modelUpdateMock = vi.fn(() => ({ eq: modelUpdateEqMock }));

const membershipMaybeSingleMock = vi.fn();
const membershipEqUserMock = vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock }));
const membershipEqWorkspaceMock = vi.fn(() => ({ eq: membershipEqUserMock }));
const membershipSelectMock = vi.fn(() => ({ eq: membershipEqWorkspaceMock }));

const projectMaybeSingleMock = vi.fn();
const projectEqIdMock = vi.fn(() => ({ maybeSingle: projectMaybeSingleMock }));
const projectEqWorkspaceMock = vi.fn(() => ({ eq: projectEqIdMock }));
const projectSelectMock = vi.fn(() => ({ eq: projectEqWorkspaceMock }));

const scenarioMaybeSingleMock = vi.fn();
const scenarioEqIdMock = vi.fn(() => ({ maybeSingle: scenarioMaybeSingleMock }));
const scenarioEqWorkspaceMock = vi.fn(() => ({ eq: scenarioEqIdMock }));
const scenarioSelectMock = vi.fn(() => ({ eq: scenarioEqWorkspaceMock }));

const plansWorkspaceInMock = vi.fn();
const plansEqWorkspaceMock = vi.fn(() => ({ in: plansWorkspaceInMock }));
const plansSelectMock = vi.fn(() => ({ eq: plansEqWorkspaceMock }));

const modelLinksEqMock = vi.fn();
const modelLinksSelectMock = vi.fn(() => ({ eq: modelLinksEqMock }));
const modelLinksDeleteEqMock = vi.fn().mockResolvedValue({ error: null });
const modelLinksDeleteMock = vi.fn(() => ({ eq: modelLinksDeleteEqMock }));
const modelLinksInsertMock = vi.fn().mockResolvedValue({ error: null });

const networkVersionMaybeSingleMock = vi.fn();
const networkVersionEqMock = vi.fn(() => ({ maybeSingle: networkVersionMaybeSingleMock }));
const networkVersionSelectMock = vi.fn(() => ({ eq: networkVersionEqMock }));

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const fromMock = vi.fn((table: string) => {
  if (table === "models") {
    return {
      select: modelSelectMock,
      update: modelUpdateMock,
    };
  }
  if (table === "workspace_members") {
    return {
      select: membershipSelectMock,
    };
  }
  if (table === "projects") {
    return {
      select: projectSelectMock,
    };
  }
  if (table === "scenario_sets") {
    return {
      select: scenarioSelectMock,
    };
  }
  if (table === "plans") {
    return {
      select: plansSelectMock,
    };
  }
  if (table === "model_links") {
    return {
      select: modelLinksSelectMock,
      delete: modelLinksDeleteMock,
      insert: modelLinksInsertMock,
    };
  }
  if (table === "network_package_versions") {
    return {
      select: networkVersionSelectMock,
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

import { PATCH as patchModelDetail } from "@/app/api/models/[modelId]/route";

describe("/api/models/[modelId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({
      data: {
        user: { id: "22222222-2222-4222-8222-222222222222" },
      },
    });

    modelMaybeSingleMock.mockResolvedValue({
      data: {
        id: MODEL_ID,
        workspace_id: WORKSPACE_ID,
        project_id: PROJECT_ID,
        scenario_set_id: SCENARIO_SET_ID,
        title: "Countywide ABM setup",
        model_family: "activity_based_model",
        status: "draft",
        config_version: "abm-v1.3",
        owner_label: "Model Ops",
        horizon_label: "2045 RTP",
        assumptions_summary: "Assumptions captured",
        input_summary: "Input posture captured",
        output_summary: "Output posture captured",
        summary: "ABM setup",
        config_json: {},
        last_validated_at: null,
        last_run_recorded_at: null,
      },
      error: null,
    });

    membershipMaybeSingleMock.mockResolvedValue({
      data: {
        workspace_id: WORKSPACE_ID,
        role: "member",
      },
      error: null,
    });

    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: PROJECT_ID,
        workspace_id: WORKSPACE_ID,
      },
      error: null,
    });

    scenarioMaybeSingleMock.mockResolvedValue({
      data: {
        id: SCENARIO_SET_ID,
        workspace_id: WORKSPACE_ID,
      },
      error: null,
    });

    modelUpdateSingleMock.mockResolvedValue({
      data: {
        id: MODEL_ID,
        title: "Countywide ABM setup v2",
        status: "configuring",
      },
      error: null,
    });

    plansWorkspaceInMock.mockResolvedValue({
      data: [{ id: PLAN_ID, workspace_id: WORKSPACE_ID, title: "Countywide plan basis" }],
      error: null,
    });

    modelLinksEqMock.mockResolvedValue({
      data: [{ link_type: "plan", linked_id: PLAN_ID, label: "Previous link" }],
      error: null,
    });

    networkVersionMaybeSingleMock.mockResolvedValue({
      data: {
        id: NETWORK_PACKAGE_VERSION_ID,
        package: { id: "99999999-9999-4999-8999-999999999999", workspace_id: WORKSPACE_ID },
      },
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("PATCH updates a model record", async () => {
    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Countywide ABM setup v2",
          status: "configuring",
        }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      model: expect.objectContaining({
        id: MODEL_ID,
        title: "Countywide ABM setup v2",
      }),
    });
    expect(modelUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Countywide ABM setup v2",
        status: "configuring",
      })
    );
  });

  it("PATCH links a network package version that belongs to the model's workspace", async () => {
    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ networkPackageVersionId: NETWORK_PACKAGE_VERSION_ID }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(200);
    expect(networkVersionEqMock).toHaveBeenCalledWith("id", NETWORK_PACKAGE_VERSION_ID);
    expect(modelUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        network_package_version_id: NETWORK_PACKAGE_VERSION_ID,
      })
    );
  });

  it("PATCH rejects a network package version owned by another workspace", async () => {
    networkVersionMaybeSingleMock.mockResolvedValueOnce({
      data: {
        id: NETWORK_PACKAGE_VERSION_ID,
        package: { id: "99999999-9999-4999-8999-999999999999", workspace_id: OTHER_WORKSPACE_ID },
      },
      error: null,
    });

    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ networkPackageVersionId: NETWORK_PACKAGE_VERSION_ID }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Network package version not found in this workspace",
    });
    expect(modelUpdateMock).not.toHaveBeenCalled();
  });

  it("PATCH rejects a network package version that does not exist", async () => {
    networkVersionMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ networkPackageVersionId: NETWORK_PACKAGE_VERSION_ID }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(400);
    expect(modelUpdateMock).not.toHaveBeenCalled();
  });

  it("PATCH unlinks the network basis with an explicit null and skips the lookup", async () => {
    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ networkPackageVersionId: null }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(200);
    expect(networkVersionSelectMock).not.toHaveBeenCalled();
    expect(modelUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        network_package_version_id: null,
      })
    );
  });

  it("PATCH restores prior model links when metadata update fails after link replacement", async () => {
    modelUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { message: "write failed", code: "23505" },
    });

    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Countywide ABM setup v2",
          links: [{ linkType: "plan", linkedId: PLAN_ID, label: "Updated link" }],
        }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "Failed to update model metadata. Previous links were restored.",
    });
    expect(modelLinksDeleteMock).toHaveBeenCalledTimes(2);
    expect(modelLinksInsertMock).toHaveBeenNthCalledWith(1, [
      expect.objectContaining({
        model_id: MODEL_ID,
        link_type: "plan",
        linked_id: PLAN_ID,
        label: "Updated link",
      }),
    ]);
    expect(modelLinksInsertMock).toHaveBeenNthCalledWith(2, [
      expect.objectContaining({
        model_id: MODEL_ID,
        link_type: "plan",
        linked_id: PLAN_ID,
        label: "Previous link",
      }),
    ]);
  });

  it("PATCH names a zero-row model update as a refused write and still restores the links", async () => {
    // PGRST116 is `.single()` saying the UPDATE matched nothing, not a server
    // fault. loadModelAccess already read this model through the caller's own
    // client and models.write already passed, so the row was refused beneath
    // the application — the answer says that instead of "Failed to update".
    modelUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
    });

    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Countywide ABM setup v2",
          links: [{ linkType: "plan", linkedId: PLAN_ID, label: "Updated link" }],
        }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(500);
    const payload = await response.json();
    expect(payload.error).toBe("The model was not saved");
    expect(payload.details).toContain("not be allowed to make this change");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "model_update_matched_no_rows",
      expect.objectContaining({
        modelId: MODEL_ID,
        workspaceId: WORKSPACE_ID,
        linksRestored: true,
      })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("model_update_failed", expect.anything());
    expect(modelLinksInsertMock).toHaveBeenNthCalledWith(2, [
      expect.objectContaining({
        model_id: MODEL_ID,
        link_type: "plan",
        linked_id: PLAN_ID,
        label: "Previous link",
      }),
    ]);
  });

  it("PATCH refuses a viewer and updates nothing", async () => {
    // models' RLS write policy asks only for membership; "models.write" in the
    // role matrix is what keeps the read-only tier read-only.
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "viewer" },
      error: null,
    });

    const response = await patchModelDetail(
      new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Countywide ABM setup v2" }),
      }),
      { params: Promise.resolve({ modelId: MODEL_ID }) }
    );

    expect(response.status).toBe(403);
    expect(modelUpdateMock).not.toHaveBeenCalled();
  });

  it("PATCH still updates for a member, an admin, and an owner", async () => {
    for (const role of ["member", "admin", "owner"]) {
      modelUpdateMock.mockClear();
      membershipMaybeSingleMock.mockResolvedValue({
        data: { workspace_id: WORKSPACE_ID, role },
        error: null,
      });

      const response = await patchModelDetail(
        new NextRequest(`http://localhost/api/models/${MODEL_ID}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "Countywide ABM setup v2" }),
        }),
        { params: Promise.resolve({ modelId: MODEL_ID }) }
      );

      expect(response.status, `${role} should still be able to update a model`).toBe(200);
      expect(modelUpdateMock).toHaveBeenCalledTimes(1);
    }
  });
});
