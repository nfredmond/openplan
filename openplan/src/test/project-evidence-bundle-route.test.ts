import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ProjectEvidenceBundleError } from "@/lib/project-evidence-bundles/archive";
import type { ProjectEvidenceCandidate } from "@/lib/project-evidence-bundles/contracts";
import { WORKSPACE_STORAGE_UNREADABLE_MESSAGE, workspaceStorageFullMessage } from "@/lib/workspaces/storage-quota";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const loadProjectAccessMock = vi.fn();
const loadInventoryMock = vi.fn();
const loadGeneratedMock = vi.fn();
const resolveBytesMock = vi.fn();
const buildBundleMock = vi.fn();
const audit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClientMock(),
  createServiceRoleClient: () => createServiceRoleClientMock(),
}));
vi.mock("@/lib/programs/api", () => ({
  loadProjectAccess: (...args: unknown[]) => loadProjectAccessMock(...args),
}));
vi.mock("@/lib/project-evidence-bundles/inventory", () => ({
  loadProjectEvidenceCandidateInventory: (...args: unknown[]) => loadInventoryMock(...args),
}));
vi.mock("@/lib/project-evidence-bundles/generated-records", () => ({
  loadProjectEvidenceGeneratedFiles: (...args: unknown[]) => loadGeneratedMock(...args),
}));
vi.mock("@/lib/project-evidence-bundles/bytes", () => ({
  resolveProjectEvidenceCandidateBytes: (...args: unknown[]) => resolveBytesMock(...args),
}));
vi.mock("@/lib/project-evidence-bundles/archive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-evidence-bundles/archive")>();
  return { ...actual, buildProjectEvidenceBundle: (...args: unknown[]) => buildBundleMock(...args) };
});
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => audit }));

import { POST } from "@/app/api/projects/[projectId]/evidence-bundles/route";
import { GET as downloadBundle } from "@/app/api/projects/[projectId]/evidence-bundles/[bundleId]/download/route";
import { sha256 } from "@/lib/project-evidence-bundles/archive";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT_REVISION = "2026-08-26T18:00:00.000Z";
const GPKG_TOKEN = "a".repeat(64);
const REPORT_TOKEN = "b".repeat(64);
const PLAN_ID = "77777777-7777-4777-8777-777777777777";
const PLAN_TOKEN = "f".repeat(64);

function candidate(overrides: Partial<ProjectEvidenceCandidate>): ProjectEvidenceCandidate {
  return {
    id: "report_artifacts:44444444-4444-4444-8444-444444444444",
    sourceId: "report_artifacts",
    sourceLabel: "Reports",
    owningModule: "reports",
    recordId: "44444444-4444-4444-8444-444444444444",
    parentRecordId: "55555555-5555-4555-8555-555555555555",
    projectId: PROJECT_ID,
    title: "Board packet",
    originalFilename: null,
    contentType: "application/pdf",
    byteSize: 3,
    recordedChecksumSha256: null,
    createdAt: PROJECT_REVISION,
    updatedAt: PROJECT_REVISION,
    sourceKind: "pdf",
    sourceVintage: null,
    citation: null,
    retrievalState: "available",
    claimTier: null,
    custodyState: "openplan_stored",
    uncertainty: [],
    knownLimits: [],
    defaultSelected: true,
    required: false,
    selectable: true,
    exclusionReason: null,
    revisionToken: REPORT_TOKEN,
    ...overrides,
  };
}

const GPKG = candidate({
  id: `project_geopackage:${PROJECT_ID}`,
  sourceId: "project_geopackage",
  sourceLabel: "Project record",
  owningModule: "projects",
  recordId: PROJECT_ID,
  parentRecordId: null,
  title: "Project GeoPackage",
  contentType: "application/geopackage+sqlite3",
  byteSize: null,
  retrievalState: "rendered_on_freeze",
  custodyState: "rendered_on_freeze",
  required: true,
  revisionToken: GPKG_TOKEN,
});
const REPORT = candidate({});

function thenableUpdate(calls: unknown[]) {
  const chain = {
    eq(column: string, value: unknown) {
      calls.push([column, value]);
      return chain;
    },
    select() {
      return chain;
    },
    then(resolve: (value: unknown) => void) {
      resolve({ data: [{ id: "bundle" }], error: null });
    },
  };
  return chain;
}

function fakeClient(planRevision = PROJECT_REVISION) {
  const inserts: unknown[] = [];
  const updates: unknown[] = [];
  const filters: unknown[] = [];
  const planCalls: unknown[] = [];
  return {
    inserts,
    updates,
    filters,
    planCalls,
    client: {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } } }) },
      from(table: string) {
        if (table === "plans") {
          const chain = {
            select: (columns: string) => { planCalls.push(["select", columns]); return chain; },
            eq: (column: string, value: unknown) => { planCalls.push([column, value]); return chain; },
            maybeSingle: async () => ({
              data: { id: PLAN_ID, workspace_id: WORKSPACE_ID, project_id: PROJECT_ID, title: "Mobility plan", status: "active", updated_at: planRevision },
              error: null,
            }),
          };
          return chain;
        }
        if (table !== "project_evidence_bundles") throw new Error(`Unexpected table ${table}`);
        return {
          insert: vi.fn(async (value: unknown) => {
            inserts.push(value);
            return { error: null };
          }),
          update: vi.fn((value: unknown) => {
            updates.push(value);
            return thenableUpdate(filters);
          }),
        };
      },
    },
  };
}

// What workspace_storage_bytes answers; storage-quota.ts reads it through the real module.
let storageUse: { data: unknown; error: { message: string } | null };

function fakeService(upload: ReturnType<typeof vi.fn>, remove = vi.fn()) {
  const updates: unknown[] = [];
  const filters: unknown[] = [];
  const rpc = vi.fn(async (name: string) => {
    if (name !== "workspace_storage_bytes") throw new Error(`Unexpected service rpc ${name}`);
    return storageUse;
  });
  return {
    updates,
    filters,
    rpc,
    client: {
      rpc,
      storage: { from: () => ({ upload, remove }) },
      from(table: string) {
        if (table !== "project_evidence_bundles") throw new Error(`Unexpected service table ${table}`);
        return {
          update: vi.fn((value: unknown) => {
            updates.push(value);
            return thenableUpdate(filters);
          }),
        };
      },
    },
  };
}

function request(
  body?: unknown,
  headers?: Record<string, string>
) {
  const base = {
    projectRevision: PROJECT_REVISION,
    confirmed: true,
    selectedPlanId: PLAN_ID,
    selectedPlanRevisionToken: PLAN_TOKEN,
    selected: [
      { candidateId: GPKG.id, revisionToken: GPKG_TOKEN },
      { candidateId: REPORT.id, revisionToken: REPORT_TOKEN },
    ],
  };
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/evidence-bundles`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body && typeof body === "object" ? { ...base, ...body } : base),
  });
}

const context = { params: Promise.resolve({ projectId: PROJECT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  storageUse = { data: 0, error: null };
  createServiceRoleClientMock.mockReturnValue(fakeService(vi.fn().mockResolvedValue({ error: null })).client);
  loadProjectAccessMock.mockResolvedValue({
    project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Main Street", updated_at: PROJECT_REVISION },
    membership: { workspace_id: WORKSPACE_ID, role: "member" },
    allowed: true,
    error: null,
  });
  loadInventoryMock.mockResolvedValue({
    projectId: PROJECT_ID,
    projectRevision: PROJECT_REVISION,
    candidates: [GPKG, REPORT],
    sourceOutcomes: {},
    inventoryTruncated: false,
    limits: {
      reviewCandidateLimit: 500,
      selectedFileLimit: 200,
      perFileBytes: 50 * 1024 * 1024,
      totalSelectedFileBytes: 100 * 1024 * 1024,
    },
    priorBundles: [],
    linkedPlans: [{ id: PLAN_ID, title: "Mobility plan", status: "active", updatedAt: PROJECT_REVISION, revisionToken: PLAN_TOKEN }],
    readFailed: false,
    failureMessage: null,
  });
  loadGeneratedMock.mockResolvedValue({ projectRecord: {}, files: [] });
  resolveBytesMock.mockResolvedValue({
    candidate: REPORT,
    bytes: Buffer.from("pdf"),
    filename: "report.pdf",
    contentType: "application/pdf",
  });
  buildBundleMock.mockResolvedValue({
    bytes: Buffer.from("zip"),
    manifest: { schemaVersion: "project_evidence_manifest.v2" },
    manifestSha256: "c".repeat(64),
    checksumsSha256: "d".repeat(64),
  });
});

describe("POST /api/projects/[projectId]/evidence-bundles", () => {
  it.each([false, true])("freezes a reviewed ordinary archive without a plan, with PDF=%s", async (includePdf) => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const upload = vi.fn().mockResolvedValue({ error: null });
    createServiceRoleClientMock.mockReturnValue(fakeService(upload).client);
    loadInventoryMock.mockResolvedValue({ ...(await loadInventoryMock()), linkedPlans: [] });
    const response = await POST(request({
      selectedPlanId: undefined,
      selectedPlanRevisionToken: undefined,
      selected: [GPKG, ...(includePdf ? [REPORT] : [])].map((item) => ({
        candidateId: item.id, revisionToken: item.revisionToken,
      })),
    }), context);
    expect(response.status).toBe(201);
    expect(fake.planCalls).toEqual([]);
    expect(loadGeneratedMock).toHaveBeenCalledWith(fake.client, expect.any(Object), expect.any(Date), null);
    expect(buildBundleMock).toHaveBeenCalledWith(expect.objectContaining({ selectedLinkedPlan: null }));
    const builtInput = buildBundleMock.mock.calls[0][0];
    expect(builtInput.knownLimits).toContain("No linked plan was selected. This archive cannot be submitted for governed approval.");
    if (!includePdf) expect(builtInput.knownLimits).toContain("No single current board or report PDF is designated. Governed submission requires exactly one.");
    expect(upload).toHaveBeenCalledOnce();
  });

  it.each([
    { selectedPlanId: PLAN_ID, selectedPlanRevisionToken: undefined },
    { selectedPlanId: undefined, selectedPlanRevisionToken: PLAN_TOKEN },
  ])("refuses an incomplete optional plan identity: %j", async (selection) => {
    const response = await POST(request(selection), context);
    expect(response.status).toBe(400);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("does not silently omit a supplied plan missing from the reviewed inventory", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    loadInventoryMock.mockResolvedValue({ ...(await loadInventoryMock()), linkedPlans: [] });
    const response = await POST(request(), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "The selected linked plan changed after review." });
    expect(fake.inserts).toEqual([]);
  });

  it("checks the selected plan's exact workspace, project and revision before freezing", async () => {
    const fake = fakeClient("2026-08-26T19:00:00.000Z");
    createClientMock.mockResolvedValue(fake.client);
    const response = await POST(request(), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "The selected linked plan changed after review." });
    expect(fake.planCalls).toEqual([
      ["select", "*"], ["id", PLAN_ID], ["workspace_id", WORKSPACE_ID], ["project_id", PROJECT_ID],
    ]);
    expect(fake.inserts).toEqual([]);
  });

  it("executable-refuses an assistant before opening the database", async () => {
    const response = await POST(
      request(undefined, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" }),
      context
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "human_review_required" });
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("lets a viewer review but refuses retained artifact creation", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    loadProjectAccessMock.mockResolvedValue({
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, updated_at: PROJECT_REVISION },
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
      allowed: true,
      error: null,
    });
    const response = await POST(request(), context);
    expect(response.status).toBe(403);
    expect(fake.inserts).toEqual([]);
  });

  it("refuses generation when any source read failed", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    loadInventoryMock.mockResolvedValue({
      ...(await loadInventoryMock()),
      readFailed: true,
      failureMessage: "Reports: connection dropped",
    });
    const response = await POST(request(), context);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "source_read_failed" });
    expect(fake.inserts).toEqual([]);
  });

  it("returns stale_review when the project revision or candidate token changed", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const staleProject = await POST(
      request({
        projectRevision: "2026-08-26T17:00:00.000Z",
        confirmed: true,
        selected: [{ candidateId: GPKG.id, revisionToken: GPKG_TOKEN }],
      }),
      context
    );
    expect(staleProject.status).toBe(409);

    const staleToken = await POST(
      request({
        projectRevision: PROJECT_REVISION,
        confirmed: true,
        selected: [{ candidateId: GPKG.id, revisionToken: "e".repeat(64) }],
      }),
      context
    );
    expect(staleToken.status).toBe(409);
    expect(fake.inserts).toEqual([]);
  });

  it("records an atomic failed row and uploads nothing when selected bytes disappear", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const upload = vi.fn();
    const service = fakeService(upload);
    createServiceRoleClientMock.mockReturnValue(service.client);
    resolveBytesMock.mockRejectedValue(
      new ProjectEvidenceBundleError("missing_evidence", "The selected report disappeared.")
    );

    const response = await POST(request(), context);
    expect(response.status).toBe(422);
    expect(upload).not.toHaveBeenCalled();
    expect(fake.updates).toEqual([]);
    expect(service.updates).toContainEqual(
      expect.objectContaining({ status: "failed", failure_code: "missing_evidence" })
    );
  });

  it("stores the exact scoped path and finalizes only after the private upload succeeds", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const upload = vi.fn().mockResolvedValue({ error: null });
    const service = fakeService(upload);
    createServiceRoleClientMock.mockReturnValue(service.client);

    const response = await POST(request(), context);
    expect(response.status).toBe(201);
    const payload = await response.json() as { bundleId: string; downloadHref: string };
    expect(payload.downloadHref).toBe(`/api/projects/${PROJECT_ID}/evidence-bundles/${payload.bundleId}/download`);
    expect(fake.inserts[0]).toMatchObject({
      workspace_id: WORKSPACE_ID,
      project_id: PROJECT_ID,
      project_revision: PROJECT_REVISION,
      selected_count: 1,
      generated_by: USER_ID,
      status: "preparing",
    });
    expect(upload).toHaveBeenCalledWith(
      `${WORKSPACE_ID}/${PROJECT_ID}/${payload.bundleId}.zip`,
      Buffer.from("zip"),
      { contentType: "application/zip", upsert: false }
    );
    expect(fake.updates).toEqual([]);
    expect(service.updates).toContainEqual(
      expect.objectContaining({
        status: "ready",
        storage_bucket: "project-evidence-bundles",
        storage_path: `${WORKSPACE_ID}/${PROJECT_ID}/${payload.bundleId}.zip`,
        manifest_sha256: "c".repeat(64),
        checksums_sha256: "d".repeat(64),
      })
    );
  });

  it("checks the workspace storage limit with the finished ZIP's size before storing it", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const upload = vi.fn().mockResolvedValue({ error: null });
    const service = fakeService(upload);
    createServiceRoleClientMock.mockReturnValue(service.client);
    // 1000-byte limit, 997 used: the 3-byte "zip" just fits.
    vi.stubEnv("OPENPLAN_WORKSPACE_STORAGE_QUOTA_BYTES", "1000");
    storageUse = { data: 997, error: null };

    const response = await POST(request(), context);
    expect(response.status).toBe(201);
    expect(service.rpc).toHaveBeenCalledWith("workspace_storage_bytes", { p_workspace_id: WORKSPACE_ID });
    expect(service.rpc.mock.invocationCallOrder[0]).toBeLessThan(upload.mock.invocationCallOrder[0]);
    expect(upload).toHaveBeenCalledOnce();
  });

  it("refuses with 413 and the planner storage message when the ZIP would pass the limit, storing nothing", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const upload = vi.fn().mockResolvedValue({ error: null });
    const service = fakeService(upload);
    createServiceRoleClientMock.mockReturnValue(service.client);
    vi.stubEnv("OPENPLAN_WORKSPACE_STORAGE_QUOTA_BYTES", "1000");
    storageUse = { data: 998, error: null };

    const response = await POST(request(), context);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: workspaceStorageFullMessage(998, 1000, 3),
      usedBytes: 998,
      quotaBytes: 1000,
    });
    expect(upload).not.toHaveBeenCalled();
    expect(service.updates).toEqual([
      expect.objectContaining({ status: "failed", failure_code: "workspace_storage_full" }),
    ]);
    expect(service.filters).toEqual(expect.arrayContaining([["status", "preparing"]]));
  });

  it("refuses with 503 when storage use cannot be read, storing nothing", async () => {
    const fake = fakeClient();
    createClientMock.mockResolvedValue(fake.client);
    const upload = vi.fn().mockResolvedValue({ error: null });
    const service = fakeService(upload);
    createServiceRoleClientMock.mockReturnValue(service.client);
    storageUse = { data: null, error: { message: "permission denied for function workspace_storage_bytes" } };

    const response = await POST(request(), context);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: WORKSPACE_STORAGE_UNREADABLE_MESSAGE });
    expect(upload).not.toHaveBeenCalled();
    expect(service.updates).toEqual([
      expect.objectContaining({ status: "failed", failure_code: "workspace_storage_unreadable" }),
    ]);
  });
});

describe("GET /api/projects/[projectId]/evidence-bundles/[bundleId]/download", () => {
  const BUNDLE_ID = "88888888-8888-4888-8888-888888888888";
  const bytes = Buffer.from("zip");

  async function downloadName(workspace: { time_zone: string | null } | null) {
    const row = (data: unknown) => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data, error: null }) };
      return chain;
    };
    createClientMock.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
      from: (table: string) => row(table === "workspaces" ? workspace : {
        id: BUNDLE_ID, workspace_id: WORKSPACE_ID, project_id: PROJECT_ID, status: "ready",
        storage_bucket: "project-evidence-bundles", storage_path: `${WORKSPACE_ID}/${PROJECT_ID}/${BUNDLE_ID}.zip`,
        // 7 p.m. December 24 in Los Angeles.
        bundle_sha256: sha256(bytes), generated_at: "2026-12-25T03:00:00+00:00", manifest_json: { entries: [] },
      }),
    });
    createServiceRoleClientMock.mockReturnValue({
      storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array(bytes)]), error: null }) }) },
    });
    const response = await downloadBundle(
      new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/evidence-bundles/${BUNDLE_ID}/download`),
      { params: Promise.resolve({ projectId: PROJECT_ID, bundleId: BUNDLE_ID }) }
    );
    expect(response.status).toBe(200);
    return response.headers.get("content-disposition");
  }

  it("names the file for the workspace's day, and for the UTC day when no calendar can be read", async () => {
    expect(await downloadName({ time_zone: "America/Los_Angeles" })).toBe('attachment; filename="openplan-project-evidence-2026-12-24.zip"');
    expect(await downloadName({ time_zone: null })).toBe('attachment; filename="openplan-project-evidence-2026-12-25.zip"');
    expect(await downloadName(null)).toBe('attachment; filename="openplan-project-evidence-2026-12-25.zip"');
  });
});
