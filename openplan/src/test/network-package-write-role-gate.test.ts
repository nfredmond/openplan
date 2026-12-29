import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The network-package routes authorized writes by row visibility alone: no
 * `auth.getUser()` at all on the create/version/zone handlers, so RLS — which
 * asks only for membership — was the whole gate. A viewer could create packages,
 * versions, zones, connectors, and corridors in a workspace they may only read.
 *
 * These tests hold both ends: a viewer is refused before any insert, and a
 * member, admin, and owner keep working exactly as before.
 */

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();

const packageMaybeSingleMock = vi.fn();
const packageEqMock = vi.fn(() => ({ maybeSingle: packageMaybeSingleMock }));
const packageSelectMock = vi.fn(() => ({ eq: packageEqMock }));

const packageInsertSingleMock = vi.fn();
const packageInsertSelectMock = vi.fn(() => ({ single: packageInsertSingleMock }));
const packageInsertMock = vi.fn(() => ({ select: packageInsertSelectMock }));

const membershipMaybeSingleMock = vi.fn();
const membershipSelectMock = vi.fn(() => ({
  eq: () => ({ eq: () => ({ maybeSingle: membershipMaybeSingleMock }) }),
}));

const zoneInsertSingleMock = vi.fn();
const zoneInsertSelectMock = vi.fn(() => ({ single: zoneInsertSingleMock }));
const zoneInsertMock = vi.fn(() => ({ select: zoneInsertSelectMock }));

const versionInsertSingleMock = vi.fn();
const versionInsertSelectMock = vi.fn(() => ({ single: versionInsertSingleMock }));
const versionInsertMock = vi.fn(() => ({ select: versionInsertSelectMock }));

const corridorInsertMock = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: "corridor-1" }, error: null }) }) }));
const connectorInsertMock = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: "connector-1" }, error: null }) }) }));

/** Rows this person may read. They belong to both workspaces, so both packages' rows are here. */
const readable: Record<string, Array<Record<string, string>>> = {};
function selectReadable(table: string) {
  const filters: Array<[string, string]> = [];
  const query = {
    eq: (column: string, value: string) => { filters.push([column, value]); return query; },
    maybeSingle: async () => ({
      data: (readable[table] ?? []).find((row) => filters.every(([column, value]) => row[column] === value)) ?? null,
      error: null,
    }),
  };
  return query;
}

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const fromMock = vi.fn((table: string) => {
  if (table === "network_packages") {
    return { select: packageSelectMock, insert: packageInsertMock };
  }
  if (table === "network_package_versions") {
    return { insert: versionInsertMock, select: () => selectReadable(table) };
  }
  if (table === "network_zones") {
    return { insert: zoneInsertMock, select: () => selectReadable(table) };
  }
  if (table === "network_corridors") return { insert: corridorInsertMock };
  if (table === "network_connectors") return { insert: connectorInsertMock };
  if (table === "workspace_members") {
    return { select: membershipSelectMock };
  }
  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

import { POST as postPackage } from "@/app/api/network-packages/route";
import { POST as postVersion } from "@/app/api/network-packages/[packageId]/versions/route";
import { POST as postZone } from "@/app/api/network-packages/[packageId]/versions/[versionId]/zones/route";
import { POST as postCorridor } from "@/app/api/network-packages/[packageId]/versions/[versionId]/corridors/route";
import { POST as postConnector } from "@/app/api/network-packages/[packageId]/versions/[versionId]/connectors/route";

const PACKAGE_ID = "11111111-1111-4111-8111-111111111111";
const VERSION_ID = "22222222-2222-4222-8222-222222222222";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const ZONE_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_VERSION_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_ZONE_ID = "77777777-7777-4777-8777-777777777777";

function jsonRequest(url: string, payload: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function createPackageRequest() {
  return jsonRequest("http://localhost/api/network-packages", {
    workspace_id: WORKSPACE_ID,
    name: "Regional highway network",
  });
}

function createVersionRequest() {
  return jsonRequest(`http://localhost/api/network-packages/${PACKAGE_ID}/versions`, {
    version_name: "2026 base year",
  });
}

function createZoneRequest() {
  return jsonRequest(
    `http://localhost/api/network-packages/${PACKAGE_ID}/versions/${VERSION_ID}/zones`,
    { zone_id_external: "TAZ-1", zone_type: "taz" }
  );
}

const versionContext = { params: Promise.resolve({ packageId: PACKAGE_ID }) };
const zoneContext = {
  params: Promise.resolve({ packageId: PACKAGE_ID, versionId: VERSION_ID }),
};

describe("network-package writes require more than workspace membership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);

    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });
    packageMaybeSingleMock.mockResolvedValue({
      data: { id: PACKAGE_ID, workspace_id: WORKSPACE_ID },
      error: null,
    });

    readable.network_package_versions = [
      { id: VERSION_ID, package_id: PACKAGE_ID },
      { id: OTHER_VERSION_ID, package_id: "88888888-8888-4888-8888-888888888888" },
    ];
    readable.network_zones = [
      { id: ZONE_ID, package_version_id: VERSION_ID },
      { id: OTHER_ZONE_ID, package_version_id: OTHER_VERSION_ID },
    ];

    packageInsertSingleMock.mockResolvedValue({ data: { id: PACKAGE_ID }, error: null });
    versionInsertSingleMock.mockResolvedValue({ data: { id: VERSION_ID }, error: null });
    zoneInsertSingleMock.mockResolvedValue({ data: { id: "zone-1" }, error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("refuses a viewer creating a package, and inserts nothing", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    const response = await postPackage(createPackageRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "Viewers have read-only access to this workspace",
    });
    expect(packageInsertMock).not.toHaveBeenCalled();
  });

  it("refuses a viewer creating a version", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    const response = await postVersion(createVersionRequest(), versionContext);

    expect(response.status).toBe(403);
    expect(versionInsertMock).not.toHaveBeenCalled();
  });

  it("refuses a viewer creating a zone under someone else's package", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    const response = await postZone(createZoneRequest(), zoneContext);

    expect(response.status).toBe(403);
    expect(zoneInsertMock).not.toHaveBeenCalled();
  });

  it("still creates packages, versions, and zones for a member, an admin, and an owner", async () => {
    for (const role of ["member", "admin", "owner"]) {
      packageInsertMock.mockClear();
      versionInsertMock.mockClear();
      zoneInsertMock.mockClear();
      membershipMaybeSingleMock.mockResolvedValue({ data: { role }, error: null });

      const packageResponse = await postPackage(createPackageRequest());
      const versionResponse = await postVersion(createVersionRequest(), versionContext);
      const zoneResponse = await postZone(createZoneRequest(), zoneContext);

      expect(packageResponse.status, `${role} should still create packages`).toBe(200);
      expect(versionResponse.status, `${role} should still create versions`).toBe(200);
      expect(zoneResponse.status, `${role} should still create zones`).toBe(201);
      expect(packageInsertMock).toHaveBeenCalledTimes(1);
      expect(versionInsertMock).toHaveBeenCalledTimes(1);
      expect(zoneInsertMock).toHaveBeenCalledTimes(1);
    }
  });

  it("adds nothing under a version of another workspace's package, even for someone in both", async () => {
    const writes = [
      { name: "zones", post: postZone, insert: zoneInsertMock },
      { name: "corridors", post: postCorridor, insert: corridorInsertMock },
      { name: "connectors", post: postConnector, insert: connectorInsertMock },
    ];
    for (const { name, post, insert } of writes) {
      const add = (versionId: string, zoneId: string) =>
        post(jsonRequest(`http://localhost/api/network-packages/${PACKAGE_ID}/versions/${versionId}/${name}`, { zone_id: zoneId }), {
          params: Promise.resolve({ packageId: PACKAGE_ID, versionId }),
        });

      const refused = await add(OTHER_VERSION_ID, OTHER_ZONE_ID);
      expect(refused.status, name).toBe(404);
      expect(await refused.json()).toEqual({ error: "Network package version not found" });
      expect(insert, name).not.toHaveBeenCalled();

      expect((await add(VERSION_ID, ZONE_ID)).status, name).toBe(201);
      expect(insert, name).toHaveBeenCalledTimes(1);
    }
  });

  it("does not connect a version to another version's zone", async () => {
    const response = await postConnector(
      jsonRequest(`http://localhost/api/network-packages/${PACKAGE_ID}/versions/${VERSION_ID}/connectors`, { zone_id: OTHER_ZONE_ID }),
      zoneContext
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Network zone not found" });
    expect(connectorInsertMock).not.toHaveBeenCalled();
  });

  it("requires authentication at all — these routes previously had none", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    expect((await postPackage(createPackageRequest())).status).toBe(401);
    expect((await postVersion(createVersionRequest(), versionContext)).status).toBe(401);
    expect((await postZone(createZoneRequest(), zoneContext)).status).toBe(401);
    expect(packageInsertMock).not.toHaveBeenCalled();
    expect(versionInsertMock).not.toHaveBeenCalled();
    expect(zoneInsertMock).not.toHaveBeenCalled();
  });

  it("does not confirm a workspace exists to a non-member", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    const response = await postPackage(createPackageRequest());

    expect(response.status).toBe(404);
    expect(packageInsertMock).not.toHaveBeenCalled();
  });
});
