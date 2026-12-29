import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withWorkspaceIntegrationContext } from "@/lib/integrations/workspace-keys";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadModelAccess } from "@/lib/models/api";
import { validateScenarioEntryAccess, type ScenarioEntryRow } from "@/lib/scenarios/api";
import {
  buildModelRunResultSummary,
  corridorGeojsonSchema,
  extractModelLaunchTemplate,
  looksLikePendingSchema,
  mergeScenarioLaunchPayload,
} from "@/lib/models/run-launch";
import { MANAGED_RUN_MODE_KEYS, getManagedRunModeDefinition } from "@/lib/models/run-modes";
import { censusIncompleteNote, censusReportedFigures, fetchCensusForCorridor } from "@/lib/data-sources/census";
import { fetchLODESForCorridor } from "@/lib/data-sources/lodes";
import { runABM, DEFAULT_ABM_SEED } from "@/lib/models/sketch-abm/abm-runner";
import {
  computeBenchmarkFit,
  deriveReferenceBenchmarksFromCensus,
  type SketchModeSplitPct,
} from "@/lib/models/sketch-abm/benchmark-fit";
import { DEFAULT_REFERENCE_VMT_PER_CAPITA } from "@/lib/planner-pack/ceqa";
import { buildSketchAbmInputs, seedFromRunId } from "@/lib/models/sketch-abm/sketch-abm-inputs";
import {
  buildSketchAbmKpiRows,
  sketchExpansionFactor,
  sketchSampleVehicleKm,
} from "@/lib/models/sketch-abm/vmt-kpis";
import { diagnoseZoneResolution } from "@/lib/models/zone-resolution";
import {
  ITE_TRIP_GEN_SCREENING_CAVEAT,
  TRIP_GEN_COMPARISON_BASES,
  buildIteTripGenerationKpiRows,
  computeTripGeneration,
  type TripGenProgramInput,
} from "@/lib/models/ite-trip-generation";
import { TRIP_GEN_UNIT_BASES } from "@/lib/models/ite-rates";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import {
  checkMonthlyRunCap,
  isRunCapExceeded,
  isRunCapLookupError,
  RUN_WEIGHTS,
} from "@/lib/config/run-cap";
import {
  markScenarioLinkedReportsBasisStale,
  type ScenarioReportWritebackSupabaseLike,
} from "@/lib/reports/scenario-writeback";
import { discardWorkerZoneAttributes, prepareWorkerZoneAttributes } from "@/lib/models/zone-attribute-payload";
import {
  prepareTransitFeedHandoff,
  transitFeedNotSelectedStamp,
} from "@/lib/models/transit-feed-handoff";
import {
  AEQUILIBRAE_SCREENING_STAGE_NAMES,
  buildModelRunDispatchPayload,
  checkModelingQueueDepth,
  dispatchModelRun,
  isQueueDepthExceeded,
  isQueueDepthLookupError,
  queuedStageRows,
  workerRunStageNames,
  type ModelRunDispatchOutcome,
} from "@/lib/models/run-dispatch";
import { resolveModelingWorkerDeclaration } from "@/lib/config/deployment-health-facts";
import { loadModelingWorkerHealth } from "@/lib/models/worker-health-server";
import { evaluateWorkerHealthLaunchGate } from "@/lib/models/worker-health";
import { parseGuidedBuildAssumption } from "@/lib/models/project-comparison";
import { buildObservedCountGeographySnapshot } from "@/lib/models/observed-count-geography";
import {
  prepareCommonPopulationLaunch,
  type CommonPopulationLaunchClient,
} from "@/lib/models/common-population-launch";
import { linkedRecordRefusal } from "@/lib/http/write-outcome";

type PopulationReadResult = { data: unknown; error: { message: string } | null };
type PopulationReadRpc = {
  rpc(name: "read_common_population_stage_custody", args: {
    p_workspace: string; p_run: string; p_stage: string; p_artifact: string;
  }): PromiseLike<PopulationReadResult>;
  rpc(name: "read_model_attempt_outputs", args: {
    p_run_id: string; p_workspace_id: string;
  }): PromiseLike<PopulationReadResult>;
};

/** Keep SDK schema inference outside the authority reader's validated JSON boundary. */
function populationReadRpc(): PopulationReadRpc {
  return createServiceRoleClient() as unknown as PopulationReadRpc;
}

const paramsSchema = z.object({
  modelId: z.string().uuid(),
});

/** Land-use program shape for the ite_trip_generation engine. Numeric-range
 * validation (shares 0–1, non-negative rates/quantities) lives in
 * computeTripGeneration; this schema gates structure only. */
const tripGenRateSchema = z.object({
  key: z.string().trim().min(1).max(80),
  landUse: z.string().trim().min(1).max(160),
  unitBasis: z.enum(TRIP_GEN_UNIT_BASES),
  dailyTripsPerUnit: z.number().finite(),
  amPeakShareOfDaily: z.number().finite(),
  amInboundShare: z.number().finite(),
  pmPeakShareOfDaily: z.number().finite(),
  pmInboundShare: z.number().finite(),
});

const tripGenLineItemSchema = z.object({
  rateKey: z.string().trim().min(1).max(80).optional(),
  rate: tripGenRateSchema.optional(),
  quantity: z.number().finite(),
  internalCaptureShare: z.number().finite().optional(),
  passByShare: z.number().finite().optional(),
});

const tripGenProgramSchema = z.object({
  lineItems: z.array(tripGenLineItemSchema).max(50),
  avgTripLengthMiles: z.number().finite(),
  comparisonBasis: z.enum(TRIP_GEN_COMPARISON_BASES),
});

const launchModelRunSchema = z.object({
  scenarioEntryId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  queryText: z.string().trim().min(1).max(5000).optional(),
  corridorGeojson: corridorGeojsonSchema.optional(),
  attachToScenarioEntry: z.boolean().optional(),
  engineKey: z.enum(MANAGED_RUN_MODE_KEYS).optional().default("deterministic_corridor_v1"),
  /** ite_trip_generation only: an inline land-use program (API/tests). */
  tripGenProgram: tripGenProgramSchema.optional(),
  /** ite_trip_generation only: read the program from a scenario_assumption_sets row. */
  assumptionSetId: z.string().uuid().optional(),
  /** aequilibrae only: TAZ resolution for the worker's dynamic Census package.
   * "block_group" builds ~3x finer sub-tract zones (lower intrazonal share);
   * default "tract". Ignored by every other engine. */
  zoneGeography: z.enum(["tract", "block_group"]).optional(),
  /** aequilibrae / behavioral_demand only: opt into count calibration for this
   * run. Attempts to tune the assignment toward local observed AADT (where a
   * count set exists) and produces the disclosed `calibrated_to_counts` tier;
   * the CEQA §15064.3 VMT input is left unchanged. Default off — an explicit
   * value wins over the AEQ_CALIBRATE env. Ignored by every other engine. */
  calibrate: z.boolean().optional(),
  /** aequilibrae / behavioral_demand only: model transit from THIS workspace's
   * own ingested GTFS feed instead of letting the worker choose one. The id of
   * a `gtfs_feeds` row; the version handed over is whatever ingest is currently
   * in use for it, resolved server-side. Omitted — the default — leaves the
   * worker's existing feed selection untouched. Ignored by every other engine,
   * whose runs never reach a transit skim. */
  transitFeedId: z.string().uuid().optional(),
  workerHealthAcknowledgement: z.string().max(4000).optional(),
});

type RouteContext = {
  params: Promise<{ modelId: string }>;
};

/** Cap on census-tract zones for the synchronous in-process sketch lane.
 * Skim building is O(zones²) and the run executes inside the request cycle,
 * so a study area above this size is handed off to the async AequilibraE
 * worker (which has no zone cap) rather than run in-process — see the reroute
 * in the sketch branch below. */
const SKETCH_ABM_MAX_ZONES = 150;

/**
 * Ring the worker's doorbell for a run whose stages are already `queued`.
 *
 * Ordering is the point: the rows exist BEFORE anything is pushed, so a worker
 * that answers instantly finds real work, and a push that never lands leaves
 * precisely the state that shipped before — a queued run for a poller to claim.
 * That is also why this can never fail the launch. The push grants no ownership
 * (see run-dispatch.ts): the worker still claims each stage atomically, so a
 * pushed run and a polling worker cannot both execute it.
 */
async function pushQueuedRunToWorker(params: {
  audit: ReturnType<typeof createApiAuditLogger>;
  modelId: string;
  modelRunId: string;
  engineKey: string;
  stageNames: readonly string[];
}): Promise<ModelRunDispatchOutcome> {
  const { audit, modelId, modelRunId, engineKey, stageNames } = params;
  const outcome = await dispatchModelRun(
    buildModelRunDispatchPayload({
      requestId: crypto.randomUUID(),
      runId: modelRunId,
      engineKey,
      stageNames: [...stageNames],
    })
  );

  if (outcome.state === "accepted") {
    audit.info("model_run_pushed_to_worker", {
      modelId,
      modelRunId,
      engineKey,
      workerHost: outcome.workerHost,
      jobReference: outcome.jobReference,
    });
  } else if (outcome.state === "dispatch_failed") {
    // An operator problem, not a planner one — but the planner is told too, by
    // the outcome travelling back in the launch response.
    audit.error("model_run_push_failed", {
      modelId,
      modelRunId,
      engineKey,
      workerHost: outcome.workerHost,
      detail: outcome.detail,
    });
  }

  return outcome;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("model_runs.list", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);

    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid model id" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await loadModelAccess(supabase, parsedParams.data.modelId, user.id, "models.read");
    if (access.error) {
      return NextResponse.json({ error: "Failed to load model" }, { status: 500 });
    }
    if (!access.model) {
      return NextResponse.json({ error: "Model not found" }, { status: 404 });
    }
    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const { data, error } = await supabase
      .from("model_runs")
      .select(
        "id, model_id, scenario_set_id, scenario_entry_id, source_analysis_run_id, engine_key, launch_source, status, run_title, query_text, result_summary_json, error_message, started_at, completed_at, created_at"
      )
      .eq("model_id", access.model.id)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      if (looksLikePendingSchema(error.message)) {
        return NextResponse.json({ modelRuns: [], schemaPending: true }, { status: 200 });
      }
      audit.error("model_runs_list_failed", {
        modelId: access.model.id,
        userId: user.id,
        message: error.message,
        code: error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load model runs" }, { status: 500 });
    }

    return NextResponse.json({ modelRuns: data ?? [], schemaPending: false }, { status: 200 });
  } catch (error) {
    audit.error("model_runs_list_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json({ error: "Unexpected error while loading model runs" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("model_runs.launch", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);

    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid model id" }, { status: 400 });
    }

    // This body carries `corridorGeojson` straight from the any-place study-area
    // picker, so it is a boundary payload, not a normal JSON form. Real TIGERweb
    // county boundaries run from ~10 KB to well over 200 KB, and metro areas
    // exceed 300 KB — under the 64 KB normalJson cap, launching a run for a
    // large county 413'd, which is exactly the geography this product promises
    // to serve. Same limit the other boundary-accepting routes use.
    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.networkGeoJson);

    if (!payloadBody.ok) return payloadBody.response;

    const payload = payloadBody.data;
    const parsed = launchModelRunSchema.safeParse(payload);

    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid model run launch payload" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await loadModelAccess(supabase, parsedParams.data.modelId, user.id, "models.write");

    if (access.error) {
      audit.error("model_access_failed", {
        modelId: parsedParams.data.modelId,
        userId: user.id,
        message: access.error.message,
        code: access.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load model" }, { status: 500 });
    }

    if (!access.model) {
      return NextResponse.json({ error: "Model not found" }, { status: 404 });
    }

    return await withWorkspaceIntegrationContext(access.model.workspace_id, async () => {
      if (!access.model || !access.membership || !access.allowed) {
        return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
      }

      let scenarioEntry: ScenarioEntryRow | null = null;
      if (parsed.data.scenarioEntryId) {
        const { entry, error: entryError } = await validateScenarioEntryAccess(
          supabase,
          access.model.workspace_id,
          parsed.data.scenarioEntryId
        );

        if (entryError) {
          audit.error("scenario_entry_lookup_failed", {
            modelId: access.model.id,
            scenarioEntryId: parsed.data.scenarioEntryId,
            message: entryError.message,
            code: entryError.code ?? null,
          });
          return NextResponse.json({ error: "Failed to verify scenario entry" }, { status: 500 });
        }

        if (!entry) {
          return NextResponse.json({ error: "Scenario entry not found" }, { status: 404 });
        }

        if (access.model.scenario_set_id && entry.scenario_set_id !== access.model.scenario_set_id) {
          return NextResponse.json({ error: "Scenario entry does not belong to the model's primary scenario set" }, { status: 400 });
        }

        scenarioEntry = entry;
      }

      let assumptionSet: { id: string; assumptions_json: Record<string, unknown> | null } | null = null;
      if (parsed.data.assumptionSetId) {
        const { data: setRow, error: setError } = await supabase
          .from("scenario_assumption_sets")
          .select("id, scenario_set_id, assumptions_json, scenario_sets(workspace_id)")
          .eq("id", parsed.data.assumptionSetId)
          .maybeSingle();

        if (setError) {
          audit.error("assumption_set_lookup_failed", {
            modelId: access.model.id,
            assumptionSetId: parsed.data.assumptionSetId,
            message: setError.message,
            code: setError.code ?? null,
          });
          return NextResponse.json({ error: "Failed to verify assumption set" }, { status: 500 });
        }

        if (!setRow) {
          return NextResponse.json({ error: "Assumption set not found" }, { status: 404 });
        }

        if (access.model.scenario_set_id && setRow.scenario_set_id !== access.model.scenario_set_id) {
          return NextResponse.json(
            { error: "Assumption set does not belong to the model's primary scenario set" },
            { status: 400 }
          );
        }

        // RLS only proves the CALLER can read the set (any of their workspaces),
        // and models without a primary scenario set skip the check above — so a
        // member of two workspaces could otherwise execute workspace B's land-use
        // program under workspace A's model. Always pin the set to the model's
        // workspace.
        const setWorkspace = Array.isArray(setRow.scenario_sets)
          ? setRow.scenario_sets[0]
          : setRow.scenario_sets;
        if (!setWorkspace || setWorkspace.workspace_id !== access.model.workspace_id) {
          return NextResponse.json(
            { error: "Assumption set does not belong to the model's workspace" },
            { status: 400 }
          );
        }

        assumptionSet = { id: setRow.id, assumptions_json: setRow.assumptions_json ?? null };
      }

      const modelTemplate = extractModelLaunchTemplate(access.model.config_json ?? {});
      const launchPayload = mergeScenarioLaunchPayload({
        modelTemplate,
        scenarioAssumptions: scenarioEntry?.assumptions_json,
        overrideQueryText: parsed.data.queryText,
        overrideCorridorGeojson: parsed.data.corridorGeojson,
      });
      launchPayload.engineKey = parsed.data.engineKey;
      const runMode = getManagedRunModeDefinition(launchPayload.engineKey);
      const isIteTripGenRun = launchPayload.engineKey === "ite_trip_generation";

      // Trip generation runs on a land-use program, not a corridor — it is the
      // one engine exempt from the query/corridor requirement.
      if (!isIteTripGenRun && (!launchPayload.queryText || !launchPayload.corridorGeojson)) {
        return NextResponse.json(
          {
            error:
              "Launch configuration is incomplete. Provide query text and corridor GeoJSON, or store them in model.config_json.runTemplate.",
          },
          { status: 400 }
        );
      }

      const modelRunId = crypto.randomUUID();
      const launchTitle =
        parsed.data.title?.trim() ||
        scenarioEntry?.label?.trim() ||
        `${access.model.title} run`;
      const launchedAt = new Date().toISOString();
      const isAequilibraeRun = launchPayload.engineKey === "aequilibrae";
      const isBehavioralDemandRun = launchPayload.engineKey === "behavioral_demand";
      const isSketchAbmRun = launchPayload.engineKey === "sketch_abm";
      let projectCountryCode: string | null = null;

      if ((isAequilibraeRun || isBehavioralDemandRun) && access.model.project_id) {
        try {
          const projectCountryResult = await supabase
            .from("projects")
            .select("place_country_code")
            .eq("id", access.model.project_id)
            .maybeSingle();
          if (projectCountryResult.error) {
            audit.warn("modeling_observed_count_project_country_unavailable", {
              modelId: access.model.id,
              projectId: access.model.project_id,
              message: projectCountryResult.error.message,
            });
          } else {
            projectCountryCode = projectCountryResult.data?.place_country_code ?? null;
          }
        } catch (error) {
          audit.warn("modeling_observed_count_project_country_unavailable", {
            modelId: access.model.id,
            projectId: access.model.project_id,
            message: error instanceof Error ? error.message : "Project country lookup failed.",
          });
        }
      }

      if ((isAequilibraeRun || isBehavioralDemandRun) && access.model.project_id) {
        const readinessResult = await supabase.rpc("project_modeling_study_area_readiness", {
          p_project_id: access.model.project_id,
          p_run_geometry: launchPayload.corridorGeojson,
        });
        if (readinessResult.error) {
          audit.error("project_study_area_readiness_failed", {
            modelId: access.model.id,
            projectId: access.model.project_id,
            message: readinessResult.error.message,
            code: readinessResult.error.code ?? null,
          });
          return NextResponse.json(
            {
              error: "The exact launched project study area could not be checked against loaded Census tracts.",
              repairState: "study_area_read_failed",
            },
            { status: 503 },
          );
        }
        const readiness = (readinessResult.data as Array<{
          state: string;
          tract_count: number | string;
          detail: string;
        }> | null)?.[0] ?? null;
        if (!readiness || readiness.state !== "ready") {
          return NextResponse.json(
            {
              error: readiness?.detail ?? "The project study area is not ready for modeling.",
              repairState: readiness?.state ?? "study_area_read_failed",
              tractCount: Number(readiness?.tract_count ?? 0),
            },
            { status: readiness?.state === "project_not_found" ? 404 : 409 },
          );
        }
      }

      if (isAequilibraeRun || isBehavioralDemandRun) {
        const health = await loadModelingWorkerHealth(resolveModelingWorkerDeclaration());
        const healthGate = evaluateWorkerHealthLaunchGate(launchPayload.engineKey, health);
        if (
          healthGate.blocked &&
          (healthGate.acknowledgementKey === null ||
            parsed.data.workerHealthAcknowledgement !== healthGate.acknowledgementKey)
        ) {
          return NextResponse.json(
            {
              error: healthGate.reason ?? "Required modeling worker health is not current.",
              workerHealth: health,
              acknowledgementKey: healthGate.acknowledgementKey,
            },
            { status: 409 }
          );
        }
      }

      // The ONE zone resolution this run is built at. Read once and used for
      // both the app's fetch and the stamp the worker resolves against, because
      // they must not be able to disagree: `resolve_zone_geography` in the
      // worker falls through to its own AEQ_ZONE_GEOGRAPHY env whenever the
      // stamp is absent, so an unstamped run could build block-group zones
      // against a table the app read at tract level (or the reverse). The
      // equity overlay is published at exactly this level.
      const workerZoneGeography = parsed.data.zoneGeography ?? "tract";

      // Worker-backed engines get their zone demographics from the APP, read
      // with this workspace's own Census key. Only these two lanes need it: the
      // in-process lanes (sketch_abm, ite_trip_generation) already run inside
      // `withWorkspaceIntegrationContext` above, so `censusApiKey()` honors the
      // workspace key for them without any handoff.
      const workerZoneAttributes =
        (isAequilibraeRun || isBehavioralDemandRun) && launchPayload.corridorGeojson
          ? await prepareWorkerZoneAttributes({
              modelRunId,
              corridorGeojson: launchPayload.corridorGeojson,
              zoneGeography: workerZoneGeography,
            })
          : null;

      const commonPopulation = await prepareCommonPopulationLaunch({
        client: supabase as unknown as CommonPopulationLaunchClient,
        readStageCustody: (workspaceId, runId, stageId, artifactId) => populationReadRpc().rpc("read_common_population_stage_custody", {
          p_workspace: workspaceId, p_run: runId, p_stage: stageId, p_artifact: artifactId,
        }),
        readOutputs: (runId, workspaceId) => populationReadRpc().rpc("read_model_attempt_outputs", {
          p_run_id: runId,
          p_workspace_id: workspaceId,
        }),
        model: access.model,
        scenarioEntry,
        engineKey: launchPayload.engineKey,
        corridorGeojson: launchPayload.corridorGeojson,
        zoneGeography: workerZoneGeography,
        zoneAttributes: workerZoneAttributes,
      });
      // A refusal from here until the run row exists must not strand the
      // zone-attribute table uploaded above.
      const discardUploadedInputs = async () => {
        const discarded = await discardWorkerZoneAttributes(workerZoneAttributes, modelRunId);
        if (discarded.error) {
          audit.warn("zone_attribute_discard_failed", { modelId: access.model.id, modelRunId, reason: discarded.error });
        }
      };

      if (commonPopulation.state === "repair") {
        await discardUploadedInputs();
        return NextResponse.json(
          { error: commonPopulation.error, repairState: commonPopulation.repairState },
          { status: commonPopulation.status },
        );
      }

      if (workerZoneAttributes && workerZoneAttributes.status !== "supplied") {
        // Not a launch failure — the worker can still try its own env key — but
        // it is the leading cause of a dead worker run, so it is audited at
        // launch rather than only discovered in the worker log.
        audit.warn("zone_attribute_handoff_unavailable", {
          modelId: access.model.id,
          modelRunId,
          status: workerZoneAttributes.status,
          keyOrigin: workerZoneAttributes.keyOrigin,
          reason: workerZoneAttributes.reason ?? workerZoneAttributes.demographics.reason,
        });
      }

      // WHICH TRANSIT FEED THIS RUN MODELS FROM.
      //
      // Resolved for the two worker-backed engines and nothing else: an
      // in-process engine never reaches a transit skim, so a stamp on one of
      // those runs would be a dead field in a provenance document. Resolved
      // even when the planner named NO feed, because `not_selected` records
      // that the question was asked and answered — which an absent key cannot
      // express, and which is the difference between a run launched before this
      // capability existed and one launched with automatic discovery left on.
      //
      // Never blocks a launch. `prepareTransitFeedHandoff` documents that it
      // does not throw and returns a stamp carrying its own reason instead.
      const transitFeed =
        isAequilibraeRun || isBehavioralDemandRun
          ? await prepareTransitFeedHandoff({
              client: supabase,
              workspaceId: access.model.workspace_id,
              feedId: parsed.data.transitFeedId ?? null,
              corridorGeojson: launchPayload.corridorGeojson,
              launchDateIso: launchedAt,
            })
          : null;

      // Resolve the exact polygon through the existing Census geography spine
      // once, at launch.  Every intersected subdivision is frozen in the input
      // snapshot; the worker never chooses a state from a bbox or silently
      // narrows a border/multistate run to the first hit.
      const observedCountGeography =
        (isAequilibraeRun || isBehavioralDemandRun) && launchPayload.corridorGeojson
          ? await (async () => {
              try {
                const result = await supabase.rpc("resolve_modeling_observed_count_geography", {
                  p_run_geometry: launchPayload.corridorGeojson,
                });
                const row = (Array.isArray(result.data) ? result.data[0] : result.data) as
                  | Record<string, unknown>
                  | null;
                return buildObservedCountGeographySnapshot({
                  geometry: launchPayload.corridorGeojson,
                  projectCountryCode,
                  resolverRow: row,
                  resolverError: result.error?.message ?? null,
                });
              } catch (error) {
                return buildObservedCountGeographySnapshot({
                  geometry: launchPayload.corridorGeojson,
                  projectCountryCode,
                  resolverError:
                    error instanceof Error ? error.message : "Subdivision resolution failed.",
                });
              }
            })()
          : null;

      if (transitFeed && transitFeed.status !== "selected" && transitFeed.status !== "not_selected") {
        // The planner named a feed and it did not travel. Not a launch failure —
        // the worker still models transit from its own selection — but it is the
        // answer to "why did my agency's feed not show up in this run", and
        // learning it from a log beats not learning it at all.
        audit.warn("transit_feed_handoff_unavailable", {
          modelId: access.model.id,
          modelRunId,
          status: transitFeed.status,
          feedId: transitFeed.feedId,
          reason: transitFeed.reason,
        });
      }

      // Immutable input snapshot for the run row. Extracted so the sketch lane
      // can reuse it verbatim when a large study area is rerouted to the worker.
      const baseInputSnapshot: Record<string, unknown> = {
        modelId: access.model.id,
        modelTitle: access.model.title,
        modelFamily: access.model.model_family ?? null,
        configVersion: access.model.config_version ?? null,
        launchedAt,
        // The worker reads this to size the dynamic package's TAZs. Stamped for
        // EVERY engine that received a zone-attribute handoff above, and stamped
        // even when the caller sent no preference: the handoff already resolved
        // the default, and leaving the field off would let the worker's env pick
        // a different resolution than the table the app just built. The stamp is
        // omitted only for the in-process engines, whose snapshots would carry a
        // dead option.
        ...(workerZoneAttributes ? { zoneGeography: workerZoneGeography } : {}),
        // Per-run count-calibration opt-in. Stamped for the worker-backed engines
        // whose screening stages run in the AequilibraE worker (aequilibrae +
        // behavioral_demand), and only when the caller sent it — an absent flag
        // falls back to the worker's AEQ_CALIBRATE env. An explicit false is
        // stamped too, so unchecking the box beats a calibrate-by-default env.
        ...((isAequilibraeRun || isBehavioralDemandRun) && parsed.data.calibrate !== undefined
          ? { calibrate: parsed.data.calibrate }
          : {}),
        // Pointer + provenance for the app-supplied zone-attribute table (the
        // table itself lives in private Storage; see zone-attribute-payload.ts
        // for why it is not inlined here). Stamped even when unavailable, so
        // the worker can name the real reason instead of guessing at one.
        ...(workerZoneAttributes ? { zoneAttributes: workerZoneAttributes } : {}),
        ...(commonPopulation.state === "ready" ? { commonPopulation: commonPopulation.request } : {}),
        // The feed-version selection, or the recorded absence of one. Stamped
        // only for the engines that reach a transit skim; see above.
        ...(transitFeed ? { transitFeed } : {}),
        ...(observedCountGeography ? { observedCountGeography } : {}),
        // A guided build comparison may carry one planner-supplied screening
        // adjustment. Stamp the validated value into the immutable worker
        // handoff; never derive it from a project description or model title.
        ...((isAequilibraeRun || isBehavioralDemandRun) &&
        parseGuidedBuildAssumption(launchPayload.assumptionSnapshot)
          ? { scenarioAdjustment: parseGuidedBuildAssumption(launchPayload.assumptionSnapshot) }
          : {}),
      };

      // Operator run-cap check for the synchronous in-process branches only —
      // mirrors /runs/[modelRunId]/launch. The deterministic path is checked by
      // /api/analysis downstream and the aequilibrae path by the launch route,
      // so neither is re-checked here.
      if (isSketchAbmRun || isIteTripGenRun) {
        const runCap = await checkMonthlyRunCap(supabase, {
          workspaceId: access.model.workspace_id,
          tableName: "model_runs",
          weight: RUN_WEIGHTS.MODEL_RUN_LAUNCH,
        });

        if (isRunCapLookupError(runCap)) {
          audit.error("run_cap_count_failed", {
            workspaceId: access.model.workspace_id,
            userId: user.id,
            message: runCap.message,
            code: runCap.code,
          });
          return NextResponse.json({ error: "Failed to validate the run limit" }, { status: 500 });
        }

        if (isRunCapExceeded(runCap)) {
          audit.warn("run_cap_reached", {
            workspaceId: access.model.workspace_id,
            userId: user.id,
            usedRuns: runCap.usedRuns,
            cap: runCap.cap,
          });
          return NextResponse.json({ error: runCap.message }, { status: 429 });
        }
      }

      // Optional operator bound on how much work one workspace may have sitting
      // on the processing worker at once. Unset — the default everywhere — skips
      // the counting query entirely and imposes nothing. Checked BEFORE the run
      // row is written so a refusal never leaves a stranded record, and only for
      // the engines that actually occupy the worker.
      if (isAequilibraeRun || isBehavioralDemandRun) {
        const queueDepth = await checkModelingQueueDepth(supabase, {
          workspaceId: access.model.workspace_id,
        });

        if (isQueueDepthLookupError(queueDepth)) {
          audit.error("modeling_queue_depth_count_failed", {
            workspaceId: access.model.workspace_id,
            userId: user.id,
            message: queueDepth.message,
            code: queueDepth.code,
          });
          await discardUploadedInputs();
          return NextResponse.json(
            { error: "Failed to validate the deployment's worker queue limit" },
            { status: 500 }
          );
        }

        if (isQueueDepthExceeded(queueDepth)) {
          audit.warn("modeling_queue_depth_reached", {
            workspaceId: access.model.workspace_id,
            userId: user.id,
            inFlight: queueDepth.inFlight,
            limit: queueDepth.limit,
          });
          await discardUploadedInputs();
          return NextResponse.json({ error: queueDepth.message }, { status: 429 });
        }
      }

      const { error: createModelRunError } = await supabase.from("model_runs").insert({
        id: modelRunId,
        workspace_id: access.model.workspace_id,
        model_id: access.model.id,
        scenario_set_id: access.model.scenario_set_id,
        scenario_entry_id: scenarioEntry?.id ?? null,
        engine_key: launchPayload.engineKey || "deterministic_corridor_v1",
        launch_source: scenarioEntry ? "scenario_entry" : "model_detail",
        // Async worker-backed engines (aequilibrae + behavioral_demand preflight)
        // enqueue as 'queued' with no started_at; the worker flips them to running.
        status: isAequilibraeRun || isBehavioralDemandRun ? "queued" : "running",
        run_title: launchTitle,
        query_text: launchPayload.queryText,
        corridor_geojson: launchPayload.corridorGeojson,
        input_snapshot_json: baseInputSnapshot,
        assumption_snapshot_json: launchPayload.assumptionSnapshot,
        started_at: isAequilibraeRun || isBehavioralDemandRun ? null : launchedAt,
        created_by: user.id,
        // Provenance: a run launched from a project-bound model belongs to that
        // project. Sent only when set, so a deployment that has not applied the
        // run-provenance migration keeps launching runs untouched.
        ...(access.model.project_id ? { project_id: access.model.project_id } : {}),
      });

    
      if (createModelRunError) {
        await discardUploadedInputs();
        if (looksLikePendingSchema(createModelRunError.message)) {
          return NextResponse.json(
            { error: "model_runs migration is not applied yet. Apply the latest database migration first." },
            { status: 503 }
          );
        }

        audit.error("model_run_insert_failed", {
          modelId: access.model.id,
          userId: user.id,
          message: createModelRunError.message,
          code: createModelRunError.code ?? null,
        });
        return linkedRecordRefusal(createModelRunError, "The run was not started. ") ?? NextResponse.json({ error: "Failed to create model run" }, { status: 500 });
      }

      if (isAequilibraeRun) {
        // Async run. Create stages and return immediately.
        const { error: stageInsertError } = await supabase
          .from("model_run_stages")
          .insert(queuedStageRows(modelRunId, AEQUILIBRAE_SCREENING_STAGE_NAMES));

        if (stageInsertError) {
          await supabase
            .from("model_runs")
            .update({
              status: "failed",
              error_message: "Failed to initialize AequilibraE run stages",
              completed_at: new Date().toISOString(),
            })
            .eq("id", modelRunId);

          audit.error("model_run_stage_insert_failed", {
            modelId: access.model.id,
            modelRunId,
            message: stageInsertError.message,
            code: stageInsertError.code ?? null,
          });
          return NextResponse.json({ error: "Failed to initialize model run stages" }, { status: 500 });
        }

        const dispatch = await pushQueuedRunToWorker({
          audit,
          modelId: access.model.id,
          modelRunId,
          engineKey: "aequilibrae",
          stageNames: AEQUILIBRAE_SCREENING_STAGE_NAMES,
        });

        return NextResponse.json(
          { modelRunId, status: "queued", dispatch },
          { status: 201 }
        );
      }

      if (isBehavioralDemandRun) {
        // Async ActivitySim behavioral-demand PREFLIGHT. This is NOT a behavioral
        // forecast: the AequilibraE worker runs a screening (network + skims), then
        // the ActivitySim worker builds a real (uncalibrated, scaffold-population)
        // ActivitySim input bundle and stages the runtime, recording an honest
        // evidence packet. The three screening stages are owned by the AequilibraE
        // worker (same names it already runs); the final stage by the ActivitySim
        // worker. A calibrated run needs a dedicated modeling host + calibration
        // (see workers/activitysim_worker/DEPLOY.md).
        const behavioralStageNames = workerRunStageNames("behavioral_demand");
        const { error: stageInsertError } = await supabase
          .from("model_run_stages")
          .insert(queuedStageRows(modelRunId, behavioralStageNames));

        if (stageInsertError) {
          await supabase
            .from("model_runs")
            .update({
              status: "failed",
              error_message: "Failed to initialize ActivitySim preflight stages",
              completed_at: new Date().toISOString(),
            })
            .eq("id", modelRunId);

          audit.error("model_run_stage_insert_failed", {
            modelId: access.model.id,
            modelRunId,
            message: stageInsertError.message,
            code: stageInsertError.code ?? null,
          });
          return NextResponse.json({ error: "Failed to initialize model run stages" }, { status: 500 });
        }

        audit.info("behavioral_demand_preflight_enqueued", {
          modelId: access.model.id,
          userId: user.id,
          modelRunId,
          durationMs: Date.now() - startedAt,
        });

        // The push wakes the AequilibraE worker, which owns the three screening
        // stages. The final ActivitySim stage is a different worker's and has no
        // push endpoint of its own, so the whole stage list is sent and each
        // worker claims only the names it owns.
        const dispatch = await pushQueuedRunToWorker({
          audit,
          modelId: access.model.id,
          modelRunId,
          engineKey: "behavioral_demand",
          stageNames: behavioralStageNames,
        });

        return NextResponse.json(
          { modelRunId, status: "queued", engineKey: "behavioral_demand", mode: "preflight", dispatch },
          { status: 201 }
        );
      }

      if (isSketchAbmRun) {
        // Synchronous in-process sketch activity model run, mirroring the
        // deterministic branch shape: run row is already inserted as running;
        // execute, then update to succeeded/failed.
        try {
          const corridorForApi = launchPayload.corridorGeojson as {
            type: string;
            coordinates: number[][][] | number[][][][];
          };
          const census = await fetchCensusForCorridor(corridorForApi);
          if (!census.tracts.length) {
            throw new Error(
              // Withheld figures have their own cause, and some of them a retry fixes.
              censusIncompleteNote(census.clip) ??
                "Census returned no census tracts in the study-area counties; the sketch activity model has no zones to run."
            );
          }

          if (census.tracts.length > SKETCH_ABM_MAX_ZONES) {
            // Metro-scale study area: the synchronous in-process sketch lane caps
            // at SKETCH_ABM_MAX_ZONES zones (O(zones²) skim, runs inside the
            // request cycle). Rather than refuse a real agency's own city, hand
            // the run off to the async AequilibraE fast-screening worker, which
            // builds its own corridor-scaled network and has no zone cap. The
            // handoff is NOT silent — it is stamped into the run's input/result
            // provenance, audit-logged, and echoed to the caller so the run
            // history reads "requested sketch, ran on the worker (large area)".
            const rerouteNotice =
              `Study area resolves to ${census.tracts.length} census tracts; the fast in-process sketch lane caps at ${SKETCH_ABM_MAX_ZONES}. ` +
              `This run was routed to the AequilibraE fast-screening worker (no zone cap). Expect a longer runtime.`;
            const reroutedAt = new Date().toISOString();

            // The run is becoming a WORKER run, so it now needs the same
            // app-supplied demographics a directly-launched worker run gets.
            // Without this the reroute would hand the worker a study area it
            // has no key to resolve — the exact failure this handoff exists to
            // remove, reintroduced through a side door.
            const rerouteZoneAttributes = await prepareWorkerZoneAttributes({
              modelRunId,
              corridorGeojson: launchPayload.corridorGeojson,
              zoneGeography: workerZoneGeography,
            });

            const { error: rerouteUpdateError } = await supabase
              .from("model_runs")
              .update({
                engine_key: "aequilibrae",
                status: "queued",
                started_at: null,
                input_snapshot_json: {
                  ...baseInputSnapshot,
                  zoneAttributes: rerouteZoneAttributes,
                  // baseInputSnapshot carries no zoneGeography for a sketch
                  // launch (it had no handoff), but this row is a WORKER run
                  // now — so the resolution the table above was read at has to
                  // travel with it, or the worker resolves its own env instead.
                  zoneGeography: workerZoneGeography,
                  // This row is a WORKER run now, so it reaches a transit skim
                  // and the stamp has to say what was chosen for it. Nothing
                  // was: the sketch launch control offers no feed picker,
                  // because a sketch run was never going to reach a skim when
                  // the planner pressed the button. `not_selected` is that fact
                  // written down, and it leaves the worker's own feed
                  // precedence exactly as it is.
                  transitFeed: transitFeedNotSelectedStamp(),
                  reroutedFromEngine: "sketch_abm",
                  rerouteReason: "large_study_area",
                  requestedTractCount: census.tracts.length,
                  sketchZoneCap: SKETCH_ABM_MAX_ZONES,
                  reroutedAt,
                },
                result_summary_json: {
                  engine: "aequilibrae",
                  rerouted_from: "sketch_abm",
                  reroute_reason: "large_study_area",
                  note: rerouteNotice,
                },
              })
              .eq("id", modelRunId);

            if (rerouteUpdateError) {
              await supabase
                .from("model_runs")
                .update({
                  status: "failed",
                  error_message: "Failed to reroute large sketch study area to the AequilibraE worker",
                  completed_at: new Date().toISOString(),
                })
                .eq("id", modelRunId);

              audit.error("sketch_abm_reroute_update_failed", {
                modelId: access.model.id,
                modelRunId,
                message: rerouteUpdateError.message,
                code: rerouteUpdateError.code ?? null,
              });
              return NextResponse.json(
                { error: "Failed to reroute large study area to the AequilibraE worker" },
                { status: 500 }
              );
            }

            const { error: rerouteStageError } = await supabase
              .from("model_run_stages")
              .insert(queuedStageRows(modelRunId, AEQUILIBRAE_SCREENING_STAGE_NAMES));

            if (rerouteStageError) {
              await supabase
                .from("model_runs")
                .update({
                  status: "failed",
                  error_message: "Failed to initialize AequilibraE run stages after reroute",
                  completed_at: new Date().toISOString(),
                })
                .eq("id", modelRunId);

              audit.error("sketch_abm_reroute_stage_insert_failed", {
                modelId: access.model.id,
                modelRunId,
                message: rerouteStageError.message,
                code: rerouteStageError.code ?? null,
              });
              return NextResponse.json({ error: "Failed to initialize model run stages" }, { status: 500 });
            }

            audit.info("sketch_abm_rerouted_to_worker", {
              modelId: access.model.id,
              modelRunId,
              tractCount: census.tracts.length,
              maxZones: SKETCH_ABM_MAX_ZONES,
              durationMs: Date.now() - startedAt,
            });

            // A rerouted sketch run is a worker run now, so it gets the same
            // push and the same honest answer about what will execute it. This
            // is the lane a mid-size city lands on without ever choosing a
            // worker-backed engine, so leaving it un-pushed would strand exactly
            // the planners least likely to know why.
            const dispatch = await pushQueuedRunToWorker({
              audit,
              modelId: access.model.id,
              modelRunId,
              engineKey: "aequilibrae",
              stageNames: AEQUILIBRAE_SCREENING_STAGE_NAMES,
            });

            return NextResponse.json(
              {
                modelRunId,
                status: "queued",
                engineKey: "aequilibrae",
                reroutedFrom: "sketch_abm",
                reason: "large_study_area",
                notice: rerouteNotice,
                dispatch,
              },
              { status: 201 }
            );
          }

          const lodes = await fetchLODESForCorridor(
            corridorForApi,
            census.totalPopulation,
            census.totalCommuters,
            census.tracts.map((tract) => tract.geoid)
          );

          const {
            inputs: abmInputs,
            totalRealHouseholds,
            syntheticHouseholds,
            zoneSampleSkewPct,
          } = buildSketchAbmInputs({
            censusTracts: census.tracts,
            lodesJobs: lodes,
            seed: seedFromRunId(modelRunId),
          });
          // Fixed seed → reproducible: the same package produces the same run.
          const abmOutputs = await runABM(abmInputs, { seed: DEFAULT_ABM_SEED });

          const populationTotal = abmInputs.zones.reduce((sum, zone) => sum + zone.population, 0);
          // Sample-scale vehicle-km: person-trip distance weighted by the
          // per-mode vehicle-mile factors (occupancy-adjusted; see
          // SKETCH_VEHICLE_MILE_FACTORS for the documented assumptions).
          const sampleVehicleKm = sketchSampleVehicleKm(abmOutputs.trips);
          const expansionFactor = sketchExpansionFactor(totalRealHouseholds, syntheticHouseholds);

          // Measured from the trips this run actually produced, and from the
          // zone system it was given — not from the trip table's distinct zone
          // count, which would omit empty zones and flatter the resolution.
          const zoneResolution = diagnoseZoneResolution(abmOutputs.trips, abmInputs.zones.length);

          const kpiRows = buildSketchAbmKpiRows({
            modelRunId,
            summary: abmOutputs.summary,
            zoneResolution,
            sampleVehicleKm,
            populationTotal,
            totalRealHouseholds,
            syntheticHouseholds,
            expansionFactor,
            zoneSampleSkewPct,
          });

          const { error: kpiInsertError } = await supabase.from("model_run_kpis").insert(kpiRows);
          if (kpiInsertError) {
            audit.error("sketch_abm_kpi_insert_failed", {
              modelId: access.model.id,
              modelRunId,
              message: kpiInsertError.message,
              code: kpiInsertError.code ?? null,
            });
            throw new Error("The results of this run could not be saved. Start the run again.");
          }

          // Benchmark fit — screening diagnostic against reference benchmarks
          // (not local observations). Modeled VMT per capita is the EXPANDED
          // KPI value computed above (reused verbatim, never recomputed);
          // modeled mode split is the runner's aggregate split, already in
          // percentage points (0–100) as computeBenchmarkFit expects.
          const modeledVmtPerCapita =
            kpiRows.find((row) => row.kpi_name === "vmt_per_capita")?.value ?? null;
          const modeledModeSplitPct: SketchModeSplitPct = {
            auto: abmOutputs.summary.mode_split.auto ?? 0,
            transit: abmOutputs.summary.mode_split.transit ?? 0,
            walk: abmOutputs.summary.mode_split.walk ?? 0,
            bike: abmOutputs.summary.mode_split.bike ?? 0,
            shared: abmOutputs.summary.mode_split.shared ?? 0,
          };
          // Reference derived from THIS study area's own ACS commute shares, not a
          // hardcoded California constant. When the area has no usable commute base
          // (e.g. no Census key, or no reported commuters), no reference can be
          // built and no fit score is emitted — an honest "not scored" beats a
          // score against a substituted geography.
          const shares = census.measured?.commuteMode ? censusReportedFigures(census) : null;
          const studyAreaReference = shares && shares.pctTransit !== null && shares.pctWalk !== null &&
            shares.pctBike !== null && shares.pctWfh !== null
            ? deriveReferenceBenchmarksFromCensus(
                { pctTransit: shares.pctTransit, pctWalk: shares.pctWalk, pctBike: shares.pctBike, pctWfh: shares.pctWfh },
                DEFAULT_REFERENCE_VMT_PER_CAPITA,
                { acsYearLabel: "ACS 5-year" }
              )
            : null;
          const benchmarkFit =
            studyAreaReference !== null &&
            modeledVmtPerCapita !== null &&
            Number.isFinite(modeledVmtPerCapita)
              ? computeBenchmarkFit({
                  modeled: {
                    vmt_per_capita: modeledVmtPerCapita,
                    mode_split_pct: modeledModeSplitPct,
                  },
                  reference: studyAreaReference,
                })
              : null;

          const sketchCompletedAt = new Date().toISOString();
          const { error: sketchRunUpdateError } = await supabase
            .from("model_runs")
            .update({
              status: "succeeded",
              result_summary_json: {
                engine: "sketch_abm",
                caveat: runMode.caveatSummary,
                // Consumed by the evidence-packet normalizer so the packet for
                // a sketch run always carries the sketch-grade caveats.
                caveats: [runMode.caveatSummary],
                synthetic_households: abmOutputs.summary.total_households,
                synthetic_persons: abmOutputs.summary.total_persons,
                total_real_households: totalRealHouseholds,
                expansion_factor: expansionFactor,
                // See SketchAbmBuildResult.zoneSampleSkewPct — the per-zone
                // one-household floor's drift from the ACS zone distribution.
                zone_sample_skew_pct: zoneSampleSkewPct,
                total_tours: Math.round(abmOutputs.summary.total_tours * expansionFactor),
                total_trips: Math.round(abmOutputs.summary.total_trips * expansionFactor),
                zone_count: abmInputs.zones.length,
                // Screening diagnostic against reference benchmarks; null when
                // the run had no finite VMT-per-capita KPI to score.
                benchmark_fit: benchmarkFit,
              },
              completed_at: sketchCompletedAt,
            })
            .eq("id", modelRunId);

          if (sketchRunUpdateError) {
            audit.error("sketch_abm_run_update_failed", {
              modelId: access.model.id,
              modelRunId,
              message: sketchRunUpdateError.message,
              code: sketchRunUpdateError.code ?? null,
            });
            return NextResponse.json(
              { error: "Sketch activity model run completed, but provenance update failed" },
              { status: 500 }
            );
          }

          const { error: sketchModelTouchError } = await supabase
            .from("models")
            .update({ last_run_recorded_at: sketchCompletedAt })
            .eq("id", access.model.id);

          if (sketchModelTouchError) {
            audit.warn("model_last_run_touch_failed", {
              modelId: access.model.id,
              modelRunId,
              message: sketchModelTouchError.message,
              code: sketchModelTouchError.code ?? null,
            });
          }

          audit.info("sketch_abm_model_run_succeeded", {
            modelId: access.model.id,
            modelRunId,
            zoneCount: abmInputs.zones.length,
            syntheticHouseholds,
            totalRealHouseholds,
            expansionFactor,
            sampleTrips: abmOutputs.summary.total_trips,
            durationMs: Date.now() - startedAt,
          });

          // scenario_attach is honest surface metadata: the sketch branch
          // records the run only — attach-as-evidence wiring does not run here.
          return NextResponse.json(
            { modelRunId, status: "succeeded", scenario_attach: "recorded-only" },
            { status: 201 }
          );
        } catch (error) {
          const message =
            error instanceof Error && error.message
              ? error.message
              : "Sketch activity model run failed";

          await supabase
            .from("model_runs")
            .update({ status: "failed", error_message: message, completed_at: new Date().toISOString() })
            .eq("id", modelRunId);

          audit.error("sketch_abm_model_run_failed", {
            modelId: access.model.id,
            modelRunId,
            message,
            durationMs: Date.now() - startedAt,
          });

          return NextResponse.json({ error: message }, { status: 500 });
        }
      }

      if (isIteTripGenRun) {
        // Synchronous in-process trip-generation worksheet, mirroring the sketch
        // branch shape: run row is already inserted as running; resolve the
        // land-use program, compute, then update to succeeded/failed. No
        // corridor and no external fetches — pure rate-table arithmetic.
        const failRun = async (message: string) => {
          await supabase
            .from("model_runs")
            .update({ status: "failed", error_message: message, completed_at: new Date().toISOString() })
            .eq("id", modelRunId);
        };

        // Program source priority: inline (API/tests) → assumption set → the
        // scenario entry's assumptions_json.tripGenProgram (the primary UX path;
        // the entry's full assumptions already ride in assumption_snapshot_json).
        // The resolved source is recorded so provenance never claims a program
        // origin that was not actually used.
        const setCandidate = (assumptionSet?.assumptions_json ?? {})["tripGenProgram"];
        const entryCandidate = (scenarioEntry?.assumptions_json ?? {})["tripGenProgram"];

        let program: TripGenProgramInput | null = parsed.data.tripGenProgram ?? null;
        let programSource: "inline" | "assumption_set" | "scenario_entry" | null = program ? "inline" : null;
        if (!program) {
          const storedCandidate = setCandidate !== undefined ? setCandidate : entryCandidate;
          const storedSource = setCandidate !== undefined ? ("assumption_set" as const) : ("scenario_entry" as const);
          if (storedCandidate !== undefined) {
            const parsedProgram = tripGenProgramSchema.safeParse(storedCandidate);
            if (!parsedProgram.success) {
              const message =
                "The saved trip generation land uses are incomplete. Check the scenario's assumptions, then launch again.";
              await failRun(message);
              audit.warn("ite_trip_gen_program_invalid", {
                modelId: access.model.id,
                modelRunId,
                issues: parsedProgram.error.issues.slice(0, 5),
              });
              return NextResponse.json({ error: message, issues: parsedProgram.error.issues }, { status: 422 });
            }
            program = parsedProgram.data;
            programSource = storedSource;
          }
        }

        if (!program) {
          const message =
            "No land-use program found. Add trip generation to the scenario entry's assumptions, then launch again.";
          await failRun(message);
          return NextResponse.json({ error: message }, { status: 422 });
        }

        try {
          let result: ReturnType<typeof computeTripGeneration>;
          try {
            result = computeTripGeneration(program);
          } catch (computeError) {
            // computeTripGeneration throws only on invalid input — operator-fixable.
            const message =
              computeError instanceof Error ? computeError.message : "Invalid trip-generation program";
            await failRun(message);
            audit.warn("ite_trip_gen_program_rejected", {
              modelId: access.model.id,
              modelRunId,
              message,
            });
            return NextResponse.json({ error: message }, { status: 422 });
          }

          const iteKpiRows = buildIteTripGenerationKpiRows(modelRunId, result);
          const { error: kpiInsertError } = await supabase.from("model_run_kpis").insert(iteKpiRows);
          if (kpiInsertError) {
            audit.error("ite_trip_gen_kpi_insert_failed", {
              modelId: access.model.id,
              modelRunId,
              message: kpiInsertError.message,
              code: kpiInsertError.code ?? null,
            });
            throw new Error("The results of this run could not be saved. Start the run again.");
          }

          const iteCompletedAt = new Date().toISOString();
          const { error: iteRunUpdateError } = await supabase
            .from("model_runs")
            .update({
              status: "succeeded",
              result_summary_json: {
                engine: "ite_trip_generation",
                // The engine module's full screening caveat is the single source
                // of truth here (the run-mode caveatSummary is its short form).
                // Consumed by the evidence-packet normalizer via `caveats`.
                caveat: ITE_TRIP_GEN_SCREENING_CAVEAT,
                caveats: [ITE_TRIP_GEN_SCREENING_CAVEAT],
                comparison_basis: result.comparisonBasis,
                avg_trip_length_miles: result.avgTripLengthMiles,
                net_daily_trip_ends: result.totals.netDailyTrips,
                am_peak_trip_ends: result.totals.amPeakTrips,
                pm_peak_trip_ends: result.totals.pmPeakTrips,
                daily_vmt_screen: result.totals.dailyVmt,
                line_item_count: result.lineItems.length,
                program_source: programSource,
                // Only stamped when the program actually CAME from the set —
                // never a pointer to a set that was loaded but unused.
                assumption_set_id: programSource === "assumption_set" ? (assumptionSet?.id ?? null) : null,
              },
              completed_at: iteCompletedAt,
            })
            .eq("id", modelRunId);

          if (iteRunUpdateError) {
            audit.error("ite_trip_gen_run_update_failed", {
              modelId: access.model.id,
              modelRunId,
              message: iteRunUpdateError.message,
              code: iteRunUpdateError.code ?? null,
            });
            return NextResponse.json(
              { error: "Trip-generation run completed, but provenance update failed" },
              { status: 500 }
            );
          }

          const { error: iteModelTouchError } = await supabase
            .from("models")
            .update({ last_run_recorded_at: iteCompletedAt })
            .eq("id", access.model.id);

          if (iteModelTouchError) {
            audit.warn("model_last_run_touch_failed", {
              modelId: access.model.id,
              modelRunId,
              message: iteModelTouchError.message,
              code: iteModelTouchError.code ?? null,
            });
          }

          audit.info("ite_trip_gen_model_run_succeeded", {
            modelId: access.model.id,
            modelRunId,
            lineItemCount: result.lineItems.length,
            netDailyTrips: result.totals.netDailyTrips,
            comparisonBasis: result.comparisonBasis,
            durationMs: Date.now() - startedAt,
          });

          // Mirrors the sketch branch: the run is recorded only — comparison
          // snapshots are saved explicitly through the scenario spine routes.
          return NextResponse.json(
            { modelRunId, status: "succeeded", scenario_attach: "recorded-only" },
            { status: 201 }
          );
        } catch (error) {
          const message =
            error instanceof Error && error.message ? error.message : "Trip-generation run failed";

          await failRun(message);

          audit.error("ite_trip_gen_model_run_failed", {
            modelId: access.model.id,
            modelRunId,
            message,
            durationMs: Date.now() - startedAt,
          });

          return NextResponse.json({ error: message }, { status: 500 });
        }
      }

      const analysisResponse = await fetch(new URL("/api/analysis", request.nextUrl.origin), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: request.headers.get("cookie") ?? "",
        },
        body: JSON.stringify({
          workspaceId: access.model.workspace_id,
          queryText: launchPayload.queryText,
          corridorGeojson: launchPayload.corridorGeojson,
        }),
        cache: "no-store",
      });

      const analysisPayload = (await analysisResponse.json().catch(() => null)) as {
        error?: string;
        runId?: string;
        metrics?: Record<string, unknown>;
        summary?: string;
      } | null;

      if (!analysisResponse.ok || !analysisPayload?.runId) {
        const errorMessage = analysisPayload?.error || "Analysis launch failed";
        await supabase
          .from("model_runs")
          .update({ status: "failed", error_message: errorMessage, completed_at: new Date().toISOString() })
          .eq("id", modelRunId);

        return NextResponse.json({ error: errorMessage }, { status: analysisResponse.status || 500 });
      }

      const completedAt = new Date().toISOString();
      const resultSummary = buildModelRunResultSummary({
        runId: analysisPayload.runId,
        metrics: analysisPayload.metrics,
        summary: analysisPayload.summary,
      });

      const { error: modelRunUpdateError } = await supabase
        .from("model_runs")
        .update({
          status: "succeeded",
          source_analysis_run_id: analysisPayload.runId,
          result_summary_json: resultSummary,
          completed_at: completedAt,
        })
        .eq("id", modelRunId);

      if (modelRunUpdateError) {
        audit.error("model_run_update_failed", {
          modelId: access.model.id,
          modelRunId,
          message: modelRunUpdateError.message,
          code: modelRunUpdateError.code ?? null,
        });
        return NextResponse.json({ error: "Managed run launched, but provenance update failed" }, { status: 500 });
      }

      const { error: modelTouchError } = await supabase
        .from("models")
        .update({ last_run_recorded_at: completedAt })
        .eq("id", access.model.id);

      if (modelTouchError) {
        audit.warn("model_last_run_touch_failed", {
          modelId: access.model.id,
          modelRunId,
          message: modelTouchError.message,
          code: modelTouchError.code ?? null,
        });
      }

      // A dedup probe, not a claim: the run is already recorded and the link is
      // an extra pointer at it. A failed probe is allowed to fall through to
      // the insert — worst case one duplicate row, and the insert reports its
      // own failure below — but it may not go unobserved, because an operator
      // reading "duplicate model links appeared" needs the read that could not
      // answer to be in the log next to it.
      const { data: existingRunLink, error: existingRunLinkError } = await supabase
        .from("model_links")
        .select("id")
        .eq("model_id", access.model.id)
        .eq("link_type", "run")
        .eq("linked_id", analysisPayload.runId)
        .maybeSingle();

      if (existingRunLinkError) {
        audit.warn("model_run_link_dedup_probe_failed", {
          modelId: access.model.id,
          modelRunId,
          runId: analysisPayload.runId,
          message: existingRunLinkError.message,
          code: existingRunLinkError.code ?? null,
        });
      }

      if (!existingRunLink) {
        const { error: insertLinkError } = await supabase.from("model_links").insert({
          model_id: access.model.id,
          link_type: "run",
          linked_id: analysisPayload.runId,
          label: launchTitle,
          created_by: user.id,
        });

        if (insertLinkError) {
          audit.warn("model_run_link_insert_failed", {
            modelId: access.model.id,
            modelRunId,
            runId: analysisPayload.runId,
            message: insertLinkError.message,
            code: insertLinkError.code ?? null,
          });
        }
      }

      if (parsed.data.attachToScenarioEntry && scenarioEntry) {
        const nextScenarioStatus = scenarioEntry.status === "draft" ? "ready" : scenarioEntry.status;
        const { error: attachError } = await supabase
          .from("scenario_entries")
          .update({ attached_run_id: analysisPayload.runId, status: nextScenarioStatus })
          .eq("id", scenarioEntry.id);

        if (attachError) {
          audit.warn("scenario_entry_attach_failed", {
            modelId: access.model.id,
            modelRunId,
            scenarioEntryId: scenarioEntry.id,
            runId: analysisPayload.runId,
            message: attachError.message,
            code: attachError.code ?? null,
          });
        }

        const staleReason = `Linked model run ${launchTitle} succeeded`;
        const { staleReportIds, error: staleError } = await markScenarioLinkedReportsBasisStale({
          supabase: supabase as unknown as ScenarioReportWritebackSupabaseLike,
          scenarioSetId: scenarioEntry.scenario_set_id,
          workspaceId: access.model.workspace_id,
          runId: modelRunId,
          reason: staleReason,
          markedAt: completedAt,
        });

        if (staleError) {
          audit.warn("scenario_report_basis_stale_failed", {
            modelId: access.model.id,
            modelRunId,
            scenarioEntryId: scenarioEntry.id,
            message: staleError.message,
            code: staleError.code ?? null,
          });
        } else if (staleReportIds.length > 0) {
          audit.info("scenario_report_basis_stale_marked", {
            modelId: access.model.id,
            modelRunId,
            scenarioEntryId: scenarioEntry.id,
            staleReportCount: staleReportIds.length,
          });
        }
      }

      audit.info("model_run_succeeded", {
        modelId: access.model.id,
        modelRunId,
        runId: analysisPayload.runId,
        scenarioEntryId: scenarioEntry?.id ?? null,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json(
        {
          modelRunId,
          runId: analysisPayload.runId,
          attachedScenarioEntryId: parsed.data.attachToScenarioEntry ? scenarioEntry?.id ?? null : null,
        },
        { status: 201 }
      );
    });
  } catch (error) {
    audit.error("model_run_launch_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json({ error: "Unexpected error while launching model run" }, { status: 500 });
  }
}
