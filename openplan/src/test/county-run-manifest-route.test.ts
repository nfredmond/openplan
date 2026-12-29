import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const fromMock = vi.fn();
const countyRunSelectMock = vi.fn();
const countyRunEqMock = vi.fn();
const countyRunMaybeSingleMock = vi.fn();
const countyRunUpdateMock = vi.fn();
const countyRunUpdateEqMock = vi.fn();
const countyRunUpdateSelectMock = vi.fn();
const countyRunUpdateSelectEqMock = vi.fn();
const countyRunUpdateSingleMock = vi.fn();
const countyRunLifecycleMaybeSingleMock = vi.fn();
const artifactDeleteMock = vi.fn();
const artifactDeleteEqMock = vi.fn();
const artifactInsertMock = vi.fn();
const artifactInsertSelectMock = vi.fn();
const kpiDeleteEqKpiCategoryMock = vi.fn();
const kpiDeleteEqCountyRunIdMock = vi.fn(() => ({ eq: kpiDeleteEqKpiCategoryMock }));
const kpiDeleteMock = vi.fn(() => ({ eq: kpiDeleteEqCountyRunIdMock }));
const kpiInsertMock = vi.fn();
const evidenceDeleteEqTrackMock = vi.fn();
const evidenceDeleteEqCountyRunIdMock = vi.fn(() => ({ eq: evidenceDeleteEqTrackMock }));
const evidenceDeleteMock = vi.fn(() => ({ eq: evidenceDeleteEqCountyRunIdMock }));
const sourceManifestUpsertMock = vi.fn();
const sourceManifestUpsertSelectMock = vi.fn();
const validationResultInsertMock = vi.fn();
const claimDecisionInsertMock = vi.fn();
const membershipMaybeSingleMock = vi.fn();

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: (...args: unknown[]) => createServiceRoleClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

import { POST as postCountyRunManifest } from "@/app/api/county-runs/[countyRunId]/manifest/route";

function jsonRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/county-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/manifest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function bearerJsonRequest(payload: unknown, token = "callback-secret") {
  return new NextRequest("http://localhost/api/county-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/manifest", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
}

const manifest = {
  schema_version: "openplan.county_onramp_manifest.v1",
  generated_at: "2026-03-24T23:00:00Z",
  name: "nevada-county-runtime-scalar0369-connectorbias2-20260324",
  county_fips: "06057",
  county_prefix: "NEVADA",
  run_dir: "/tmp/nevada",
  mode: "existing-run",
  stage: "validated-screening",
  artifacts: {
    scaffold_csv: "/tmp/scaffold.csv",
    review_packet_md: "/tmp/review.md",
    run_summary_json: "/tmp/run_summary.json",
    bundle_manifest_json: "/tmp/bundle_manifest.json",
    validation_summary_json: "/tmp/validation_summary.json",
  },
  runtime: {
    keep_project: true,
    force: false,
    overall_demand_scalar: 0.369,
    external_demand_scalar: null,
    hbw_scalar: null,
    hbo_scalar: null,
    nhb_scalar: null,
  },
  summary: {
    run: {
      zone_count: 26,
      population_total: 102345,
      jobs_total: 45678,
      loaded_links: 3174,
      final_gap: 0.0091,
      total_trips: 231828.75,
    },
    validation: {
      screening_gate: {
        status_label: "bounded screening-ready",
      },
      metrics: {
        median_absolute_percent_error: 16.01,
        max_absolute_percent_error: 49.48,
      },
    },
    bundle_validation: {
      status_label: "bounded screening-ready",
    },
  },
} as const;

const storedWorkerPayload = {
  jobId: "123e4567-e89b-12d3-a456-426614174999",
  countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  runName: "old-run",
  geographyType: "county_fips",
  geographyId: "06057",
  geographyLabel: "Nevada County, CA",
  countyPrefix: "NEVADA",
  runtimeOptions: {
    keepProject: true,
    force: true,
    calibrateToCounts: false,
    overallDemandScalar: 0.369,
    externalDemandScalar: null,
    hbwScalar: null,
    hboScalar: null,
    nhbScalar: null,
  },
  artifactTargets: {
    attemptDirectory: "data/screening-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/123e4567-e89b-12d3-a456-426614174999",
    scaffoldCsvPath: "data/screening-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/123e4567-e89b-12d3-a456-426614174999/validation-scaffold.csv",
    reviewPacketMdPath: "data/screening-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/123e4567-e89b-12d3-a456-426614174999/validation-review-packet.md",
    manifestPath: "data/screening-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/123e4567-e89b-12d3-a456-426614174999/manifest.json",
  },
  callback: {
    manifestIngestUrl: "http://localhost/api/county-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/manifest",
    hasBearerToken: true,
  },
} as const;

describe("POST /api/county-runs/[countyRunId]/manifest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);

    authGetUserMock.mockResolvedValue({
      data: {
        user: { id: "123e4567-e89b-12d3-a456-426614174000" },
      },
    });

    countyRunMaybeSingleMock.mockResolvedValue({
      data: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        workspace_id: "11111111-1111-4111-8111-111111111111",
        geography_type: "county_fips",
        geography_id: "06057",
        geography_label: "Nevada County, CA",
        run_name: "old-run",
        stage: "bootstrap-incomplete",
        status_label: null,
        enqueue_status: "queued",
        last_enqueued_at: null,
        worker_job_id: "123e4567-e89b-12d3-a456-426614174999",
        worker_payload_json: storedWorkerPayload,
        requested_runtime_json: {
          workspaceId: "11111111-1111-4111-8111-111111111111",
          geographyType: "county_fips",
          geographyId: "06057",
          geographyLabel: "Nevada County, CA",
          runName: "old-run",
          countyPrefix: "NEVADA",
          runtimeOptions: {
            keepProject: true,
            force: true,
            overallDemandScalar: 0.369,
            externalDemandScalar: null,
            hbwScalar: null,
            hboScalar: null,
            nhbScalar: null,
          },
        },
        manifest_json: {},
        validation_summary_json: {},
      },
      error: null,
    });
    countyRunEqMock.mockReturnValue({ maybeSingle: countyRunMaybeSingleMock });
    countyRunSelectMock.mockReturnValue({ eq: countyRunEqMock });

    countyRunUpdateSingleMock.mockResolvedValue({
      data: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        workspace_id: "11111111-1111-4111-8111-111111111111",
        geography_type: "county_fips",
        geography_id: "06057",
        geography_label: "Nevada County, CA",
        run_name: manifest.name,
        stage: "validated-screening",
        status_label: "bounded screening-ready",
        enqueue_status: "completed",
        last_enqueued_at: "2026-03-24T23:05:00Z",
        worker_job_id: "123e4567-e89b-12d3-a456-426614174999",
        worker_payload_json: storedWorkerPayload,
        worker_url: "https://worker.example/jobs",
        worker_dispatch_error: null,
        requested_runtime_json: {
          workspaceId: "11111111-1111-4111-8111-111111111111",
          geographyType: "county_fips",
          geographyId: "06057",
          geographyLabel: "Nevada County, CA",
          runName: "nevada-county-runtime-scalar0369-connectorbias2-20260324",
          countyPrefix: "NEVADA",
          runtimeOptions: {
            keepProject: true,
            force: true,
            overallDemandScalar: 0.369,
            externalDemandScalar: null,
            hbwScalar: null,
            hboScalar: null,
            nhbScalar: null,
          },
        },
        manifest_json: manifest,
        validation_summary_json: manifest.summary.validation,
      },
      error: null,
    });
    countyRunLifecycleMaybeSingleMock.mockResolvedValue({
      data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      error: null,
    });
    countyRunUpdateSelectEqMock.mockReturnValue({ maybeSingle: countyRunLifecycleMaybeSingleMock });
    countyRunUpdateSelectMock.mockReturnValue({
      single: countyRunUpdateSingleMock,
      maybeSingle: countyRunLifecycleMaybeSingleMock,
      eq: countyRunUpdateSelectEqMock,
    });
    countyRunUpdateEqMock.mockReturnValue({
      select: countyRunUpdateSelectMock,
      eq: vi.fn().mockReturnValue({
        in: vi.fn().mockReturnValue({ select: countyRunUpdateSelectMock }),
      }),
    });
    countyRunUpdateMock.mockReturnValue({ eq: countyRunUpdateEqMock });

    artifactDeleteEqMock.mockResolvedValue({ error: null });
    artifactDeleteMock.mockReturnValue({ eq: artifactDeleteEqMock });

    artifactInsertSelectMock.mockResolvedValue({
      data: [
        { artifact_type: "validation_scaffold_csv", path: "/tmp/scaffold.csv" },
        { artifact_type: "validation_review_packet_md", path: "/tmp/review.md" },
      ],
      error: null,
    });
    artifactInsertMock.mockReturnValue({ select: artifactInsertSelectMock });

    kpiDeleteEqKpiCategoryMock.mockResolvedValue({ error: null });
    kpiInsertMock.mockResolvedValue({ error: null });
    evidenceDeleteEqTrackMock.mockResolvedValue({ error: null });
    sourceManifestUpsertSelectMock.mockResolvedValue({
      data: [
        { id: "source-1", source_key: "census_tiger_boundary" },
        { id: "source-2", source_key: "census_acs_zone_attributes" },
        { id: "source-3", source_key: "osm_road_network" },
      ],
      error: null,
    });
    sourceManifestUpsertMock.mockReturnValue({ select: sourceManifestUpsertSelectMock });
    validationResultInsertMock.mockResolvedValue({ error: null });
    claimDecisionInsertMock.mockResolvedValue({ error: null });

    fromMock.mockImplementation((table: string) => {
      if (table === "county_runs") {
        return {
          select: countyRunSelectMock,
          update: countyRunUpdateMock,
        };
      }
      if (table === "county_run_artifacts") {
        return {
          delete: artifactDeleteMock,
          insert: artifactInsertMock,
        };
      }
      if (table === "model_run_kpis") {
        return {
          delete: kpiDeleteMock,
          insert: kpiInsertMock,
        };
      }
      if (table === "modeling_source_manifests") {
        return {
          upsert: sourceManifestUpsertMock,
        };
      }
      if (table === "modeling_validation_results") {
        return {
          delete: evidenceDeleteMock,
          insert: validationResultInsertMock,
        };
      }
      if (table === "modeling_claim_decisions") {
        return {
          delete: evidenceDeleteMock,
          insert: claimDecisionInsertMock,
        };
      }
      if (table === "workspace_members") {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: membershipMaybeSingleMock }) }) }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
    createServiceRoleClientMock.mockReturnValue({
      from: fromMock,
    });
  });

  it("ingests a completed manifest and returns county run detail", async () => {
    const response = await postCountyRunManifest(jsonRequest({ status: "completed", manifest }), {
      params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    });

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.stage).toBe("validated-screening");
    expect(payload.statusLabel).toBe("bounded screening-ready");
    expect(payload.enqueueStatus).toBe("completed");
    expect(payload.lastEnqueuedAt).toBe("2026-03-24T23:05:00Z");
    expect(payload.workerPayload.countyRunId).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(payload.manifest.stage).toBe("validated-screening");
    expect(payload.artifacts).toEqual([
      { artifactType: "validation_scaffold_csv", path: "/tmp/scaffold.csv" },
      { artifactType: "validation_review_packet_md", path: "/tmp/review.md" },
    ]);
    expect(kpiInsertMock).toHaveBeenCalledTimes(1);
    const kpiRows = kpiInsertMock.mock.calls[0]?.[0] as Array<{
      kpi_name: string;
      kpi_category: string;
      value: number | null;
      county_run_id: string;
      run_id: null;
    }>;
    expect(kpiRows).toHaveLength(8);
    expect(kpiRows.every((row) => row.kpi_category === "behavioral_onramp")).toBe(true);
    expect(kpiRows.every((row) => row.county_run_id === "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).toBe(true);
    expect(kpiRows.find((row) => row.kpi_name === "total_trips")?.value).toBe(231828.75);
    expect(mockAudit.info).toHaveBeenCalledWith(
      "county_run_behavioral_kpis_written",
      expect.objectContaining({ kpiCount: 8, stage: "validated-screening" })
    );
    expect(evidenceDeleteEqCountyRunIdMock).toHaveBeenCalledWith(
      "county_run_id",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    );
    expect(evidenceDeleteEqTrackMock).toHaveBeenCalledWith("track", "assignment");
    expect(sourceManifestUpsertMock).toHaveBeenCalledWith(expect.any(Array), {
      onConflict: "county_run_id,source_key",
    });
    expect(validationResultInsertMock).toHaveBeenCalledTimes(1);
    expect(claimDecisionInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        county_run_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        track: "assignment",
        claim_status: "prototype_only",
      })
    );
    expect(mockAudit.info).toHaveBeenCalledWith(
      "county_run_modeling_evidence_backbone_written",
      expect.objectContaining({ sourceManifestCount: 3, validationResultCount: 3, claimStatus: "prototype_only" })
    );
  });

  it("records worker failure callbacks", async () => {
    const response = await postCountyRunManifest(
      jsonRequest({ status: "failed", error: { message: "Worker crashed" } }),
      {
        params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
      }
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "failed",
    });
    expect(countyRunUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        status_label: "Worker crashed",
        enqueue_status: "failed",
        worker_dispatch_error: "Worker crashed",
      })
    );
  });

  it("accepts valid callback bearer failure updates through the service-role client", async () => {
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await postCountyRunManifest(
      bearerJsonRequest({ status: "failed", jobId: "123e4567-e89b-12d3-a456-426614174999", error: { message: "Worker crashed" } }),
      {
        params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
      }
    );

    expect(response.status).toBe(202);
    expect(createServiceRoleClientMock).toHaveBeenCalledTimes(1);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(countyRunUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        enqueue_status: "failed",
        worker_dispatch_error: "Worker crashed",
      })
    );
  });

  it("requires a job id on every bearer-authenticated callback", async () => {
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await postCountyRunManifest(
      bearerJsonRequest({ status: "failed", error: { message: "Worker crashed" } }),
      { params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }
    );

    expect(response.status).toBe(400);
    expect(countyRunUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a stale callback before it can change the run or artifacts", async () => {
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await postCountyRunManifest(
      bearerJsonRequest({
        status: "completed",
        jobId: "123e4567-e89b-12d3-a456-426614174998",
        manifest,
      }),
      { params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }
    );

    expect(response.status).toBe(409);
    expect(countyRunUpdateMock).not.toHaveBeenCalled();
    expect(artifactDeleteMock).not.toHaveBeenCalled();
    expect(artifactInsertMock).not.toHaveBeenCalled();
  });

  it("records a running callback and heartbeat for the active job", async () => {
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await postCountyRunManifest(
      bearerJsonRequest({ status: "running", jobId: "123e4567-e89b-12d3-a456-426614174999" }),
      { params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }
    );

    expect(response.status).toBe(202);
    expect(countyRunUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        enqueue_status: "running",
        worker_started_at: expect.any(String),
        worker_heartbeat_at: expect.any(String),
      })
    );
    expect(countyRunUpdateSelectEqMock).toHaveBeenCalledWith(
      "worker_job_id",
      "123e4567-e89b-12d3-a456-426614174999"
    );
  });

  it("refuses a late success after cancellation before refreshing artifacts", async () => {
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    const current = await countyRunMaybeSingleMock();
    countyRunMaybeSingleMock.mockResolvedValue({
      ...current,
      data: { ...current.data, enqueue_status: "cancelled" },
    });

    const response = await postCountyRunManifest(
      bearerJsonRequest({
        status: "completed",
        jobId: "123e4567-e89b-12d3-a456-426614174999",
        manifest,
      }),
      { params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }
    );

    expect(response.status).toBe(409);
    expect(countyRunUpdateMock).not.toHaveBeenCalled();
    expect(artifactDeleteMock).not.toHaveBeenCalled();
  });

  it("names a zero-row county run update as a refused write rather than a generic failure", async () => {
    // `.single()` answers PGRST116 when the UPDATE matched nothing. The run was
    // read back through this same client and the write gate already passed, so
    // the honest report is that the database refused the write.
    countyRunUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
    });

    const response = await postCountyRunManifest(jsonRequest({ status: "completed", manifest }), {
      params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    });

    expect(response.status).toBe(500);
    const payload = await response.json();
    expect(payload.error).toBe("The county run was not saved");
    expect(payload.details).toContain("not be allowed to make this change");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "county_run_update_matched_no_rows",
      expect.objectContaining({
        countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        workspaceId: "11111111-1111-4111-8111-111111111111",
        authMode: "session",
      })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("county_run_update_failed", expect.anything());
  });

  it("refuses an authenticated success that loses the terminal-state race", async () => {
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    countyRunUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
    });

    const response = await postCountyRunManifest(
      bearerJsonRequest({
        status: "completed",
        jobId: "123e4567-e89b-12d3-a456-426614174999",
        manifest,
      }),
      { params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) },
    );

    expect(response.status).toBe(409);
    expect(artifactDeleteMock).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid payloads", async () => {
    const response = await postCountyRunManifest(jsonRequest({ status: "completed" }), {
      params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Invalid manifest ingest payload" });
  });

  it("refuses a viewer's session ingest and writes nothing", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    const response = await postCountyRunManifest(jsonRequest({ status: "completed", manifest }), {
      params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "Viewers have read-only access to this workspace",
    });
    expect(countyRunUpdateMock).not.toHaveBeenCalled();
  });

  it("does not apply the viewer gate to the worker callback", async () => {
    // The callback runs as the service role with no membership at all; asking
    // workspace_members about it would refuse the worker's own results.
    vi.stubEnv("OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN", "callback-secret");
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    membershipMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    const response = await postCountyRunManifest(
      bearerJsonRequest({
        status: "failed",
        jobId: "123e4567-e89b-12d3-a456-426614174999",
        error: { message: "Worker crashed" },
      }),
      { params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }
    );

    expect(response.status).toBe(202);
    expect(membershipMaybeSingleMock).not.toHaveBeenCalled();
  });

  it("still ingests for a member, an admin, and an owner", async () => {
    for (const role of ["member", "admin", "owner"]) {
      membershipMaybeSingleMock.mockResolvedValue({ data: { role }, error: null });

      const response = await postCountyRunManifest(jsonRequest({ status: "completed", manifest }), {
        params: Promise.resolve({ countyRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
      });

      expect(response.status, `${role} should still be able to ingest a manifest`).toBe(200);
    }
  });
});
