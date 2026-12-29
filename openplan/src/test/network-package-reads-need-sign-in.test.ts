import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.fn();
const from = vi.fn();
const auditError = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser }, from }) }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: auditError }),
}));

import { GET as packages } from "@/app/api/network-packages/route";
import { GET as versions } from "@/app/api/network-packages/[packageId]/versions/route";
import { GET as connectors } from "@/app/api/network-packages/[packageId]/versions/[versionId]/connectors/route";
import { GET as corridors } from "@/app/api/network-packages/[packageId]/versions/[versionId]/corridors/route";
import { GET as zones } from "@/app/api/network-packages/[packageId]/versions/[versionId]/zones/route";

const ID = "11111111-1111-4111-8111-111111111111";
const context = { params: Promise.resolve({ packageId: ID, versionId: ID }) };
const request = () => new NextRequest(`http://localhost/api/network-packages?workspace_id=${ID}`);
const READS = {
  packages: () => packages(request()),
  versions: () => versions(request(), context),
  connectors: () => connectors(request(), context),
  corridors: () => corridors(request(), context),
  zones: () => zones(request(), context),
};

describe("network package reads", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(Object.entries(READS))("answers a signed-out request for %s with 401 and reads nothing", async (_name, read) => {
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await read();
    expect(response.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it.each(Object.entries(READS))("logs a database error for %s and keeps it out of the reply", async (_name, read) => {
    getUser.mockResolvedValue({ data: { user: { id: ID } } });
    from.mockReturnValue({ select: () => ({ eq: () => ({ order: async () => ({ data: null, error: { code: "42P01", message: "MARKER relation" } }) }) }) });
    const response = await read();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("MARKER");
    expect(JSON.stringify(auditError.mock.calls)).toContain("MARKER");
  });
});
