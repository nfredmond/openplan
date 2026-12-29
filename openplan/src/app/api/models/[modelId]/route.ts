import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadModelAccess } from "@/lib/models/api";
import { addLinks, LINK_OWNERS, removeLinks, type LinkOwner } from "@/lib/api/link-changes";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { isWriteFailure, linkedRecordRefusal, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";
import { MODEL_LINK_TARGETS, type ModelLinkIdentityRow } from "@/lib/models/link-targets";
import {
  buildModelReadiness,
  buildModelWorkflowSummary,
  MODEL_FAMILY_OPTIONS,
  MODEL_LINK_TYPE_OPTIONS,
  MODEL_STATUS_OPTIONS,
  type ModelLinkType,
} from "@/lib/models/catalog";

const MODEL_FAMILIES = MODEL_FAMILY_OPTIONS.map((option) => option.value) as [string, ...string[]];
const MODEL_STATUSES = MODEL_STATUS_OPTIONS.map((option) => option.value) as [string, ...string[]];
const MODEL_LINK_TYPES = MODEL_LINK_TYPE_OPTIONS.map((option) => option.value) as [string, ...string[]];

const paramsSchema = z.object({
  modelId: z.string().uuid(),
});

const modelLinkInputSchema = z.object({
  linkType: z.enum(MODEL_LINK_TYPES),
  linkedId: z.string().uuid(),
});

// Strict: a field this route does not know is refused, never dropped from a save that reports success.
const patchModelSchema = z
  .strictObject({
    projectId: z.union([z.string().uuid(), z.null()]).optional(),
    scenarioSetId: z.union([z.string().uuid(), z.null()]).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    modelFamily: z.enum(MODEL_FAMILIES).optional(),
    status: z.enum(MODEL_STATUSES).optional(),
    configVersion: z.union([z.string().trim().max(120), z.null()]).optional(),
    ownerLabel: z.union([z.string().trim().max(160), z.null()]).optional(),
    horizonLabel: z.union([z.string().trim().max(160), z.null()]).optional(),
    assumptionsSummary: z.union([z.string().trim().max(4000), z.null()]).optional(),
    inputSummary: z.union([z.string().trim().max(4000), z.null()]).optional(),
    outputSummary: z.union([z.string().trim().max(4000), z.null()]).optional(),
    summary: z.union([z.string().trim().max(4000), z.null()]).optional(),
    configJson: z.record(z.string(), z.unknown()).optional(),
    lastValidatedAt: z.union([z.string().datetime(), z.null()]).optional(),
    lastRunRecordedAt: z.union([z.string().datetime(), z.null()]).optional(),
    networkPackageVersionId: z.union([z.string().uuid(), z.null()]).optional(),
    /** Links to add and links to take out. Every link not named here stays as stored. */
    addLinks: z.array(modelLinkInputSchema).max(LINK_OWNERS.model.max).optional(),
    removeLinks: z.array(modelLinkInputSchema).max(LINK_OWNERS.model.max).optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: "At least one field must be updated",
  });

type RouteContext = {
  params: Promise<{ modelId: string }>;
};

type LinkInput = z.infer<typeof modelLinkInputSchema>;

type PreparedModelLink = {
  link_type: ModelLinkType;
  linked_id: string;
  label: string | null;
};

type ModelLinkRow = {
  id: string;
  model_id: string;
  link_type: ModelLinkType;
  linked_id: string;
  label: string | null;
};

type NetworkPackageVersionLookupRow = {
  id: string;
  package: { id: string; workspace_id: string } | Array<{ id: string; workspace_id: string }> | null;
};

function dedupeLinks(links: LinkInput[]): LinkInput[] {
  const seen = new Set<string>();
  const deduped: LinkInput[] = [];

  for (const link of links) {
    const key = `${link.linkType}:${link.linkedId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(link);
  }

  return deduped;
}

async function validateModelLinks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string,
  links: LinkInput[]
) {
  const dedupedLinks = dedupeLinks(links);

  if (dedupedLinks.length === 0) {
    return { preparedLinks: [] as PreparedModelLink[] };
  }

  const labels = new Map<string, string | null>();

  for (const linkType of MODEL_LINK_TYPES) {
    const linksForType = dedupedLinks.filter((link) => link.linkType === linkType);
    if (linksForType.length === 0) continue;

    const config = MODEL_LINK_TARGETS[linkType as ModelLinkType];
    const ids = linksForType.map((link) => link.linkedId);

    const { data, error } = await supabase
      .from(config.table)
      .select(config.identitySelect)
      .eq("workspace_id", workspaceId)
      .in("id", ids);

    if (error) {
      return { error, preparedLinks: null };
    }

    const rows = (data ?? []) as unknown as ModelLinkIdentityRow[];
    if (rows.length !== new Set(ids).size) {
      return { invalid: true, preparedLinks: null as PreparedModelLink[] | null };
    }

    for (const row of rows) {
      labels.set(`${linkType}:${row.id}`, row[config.labelField] ?? null);
    }
  }

  return {
    preparedLinks: dedupedLinks.map((link) => ({
      link_type: link.linkType as ModelLinkType,
      linked_id: link.linkedId,
      label: labels.get(`${link.linkType}:${link.linkedId}`) || null,
    })),
  };
}

async function resolveAnchors(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string,
  projectId: string | null,
  scenarioSetId: string | null
) {
  if (!projectId && !scenarioSetId) {
    return { invalid: true as const, reason: "A project or scenario set is required" };
  }

  if (projectId) {
    const { data: project, error } = await supabase
      .from("projects")
      .select("id, workspace_id")
      .eq("workspace_id", workspaceId)
      .eq("id", projectId)
      .maybeSingle();

    if (error) return { error };
    if (!project) return { invalid: true as const, reason: "Project not found in this workspace" };
  }

  if (scenarioSetId) {
    const { data: scenarioSet, error } = await supabase
      .from("scenario_sets")
      .select("id, workspace_id")
      .eq("workspace_id", workspaceId)
      .eq("id", scenarioSetId)
      .maybeSingle();

    if (error) return { error };
    if (!scenarioSet) return { invalid: true as const, reason: "Scenario set not found in this workspace" };
  }

  return { invalid: false as const };
}

export async function GET(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("models.detail", request);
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
      audit.error("model_access_failed", {
        modelId: parsedParams.data.modelId,
        message: access.error.message,
        code: access.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to load model" }, { status: 500 });
    }

    if (!access.model) {
      return NextResponse.json({ error: "Model not found" }, { status: 404 });
    }

    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const detailSupabase = access.supabase as Awaited<ReturnType<typeof createClient>>;

    const [projectResult, scenarioResult, linksResult] = await Promise.all([
      access.model.project_id
        ? detailSupabase
            .from("projects")
            .select("id, workspace_id, name, summary, status, delivery_phase, updated_at")
            .eq("id", access.model.project_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      access.model.scenario_set_id
        ? detailSupabase
            .from("scenario_sets")
            .select("id, workspace_id, project_id, title, summary, planning_question, status, updated_at")
            .eq("id", access.model.scenario_set_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      detailSupabase.from("model_links").select("id, model_id, link_type, linked_id, label").eq("model_id", access.model.id),
    ]);

    for (const [name, result] of [
      ["project", projectResult],
      ["scenario", scenarioResult],
      ["model_links", linksResult],
    ] as const) {
      if (result.error) {
        audit.error("model_related_lookup_failed", {
          source: name,
          modelId: access.model.id,
          message: result.error.message,
          code: result.error.code ?? null,
        });
        return NextResponse.json({ error: "Failed to load model detail" }, { status: 500 });
      }
    }

    const links = (linksResult.data ?? []) as ModelLinkRow[];
    const grouped = {
      scenario_set: links.filter((link) => link.link_type === "scenario_set").map((link) => link.linked_id),
      report: links.filter((link) => link.link_type === "report").map((link) => link.linked_id),
      data_dataset: links.filter((link) => link.link_type === "data_dataset").map((link) => link.linked_id),
      plan: links.filter((link) => link.link_type === "plan").map((link) => link.linked_id),
      project_record: links.filter((link) => link.link_type === "project_record").map((link) => link.linked_id),
      run: links.filter((link) => link.link_type === "run").map((link) => link.linked_id),
    };

    /**
     * Load the linked records of one type, or resolve empty when none are
     * linked. The projection comes from the shared target map so the detail
     * hydration and the link validation above it can no longer disagree about
     * what a table's columns are called.
     */
    const hydrateLinked = (linkType: ModelLinkType) => {
      const ids = grouped[linkType];
      if (!ids.length) return Promise.resolve({ data: [], error: null });

      const config = MODEL_LINK_TARGETS[linkType];
      return detailSupabase.from(config.table).select(config.detailSelect).in("id", ids);
    };

    const [linkedScenarios, linkedReports, linkedDatasets, linkedPlans, linkedProjects, linkedRuns] = await Promise.all([
      hydrateLinked("scenario_set"),
      hydrateLinked("report"),
      hydrateLinked("data_dataset"),
      hydrateLinked("plan"),
      hydrateLinked("project_record"),
      hydrateLinked("run"),
    ]);

    for (const [name, result] of [
      ["linked_scenarios", linkedScenarios],
      ["linked_reports", linkedReports],
      ["linked_datasets", linkedDatasets],
      ["linked_plans", linkedPlans],
      ["linked_projects", linkedProjects],
      ["linked_runs", linkedRuns],
    ] as const) {
      if (result.error) {
        audit.error("model_explicit_link_lookup_failed", {
          source: name,
          modelId: access.model.id,
          message: result.error.message,
          code: result.error.code ?? null,
        });
        return NextResponse.json({ error: "Failed to load linked model records" }, { status: 500 });
      }
    }

    const linkedScenarioCount = (linkedScenarios.data?.length ?? 0) + (access.model.scenario_set_id ? 1 : 0);
    const linkedDatasetCount = linkedDatasets.data?.length ?? 0;
    const linkedReportCount = linkedReports.data?.length ?? 0;
    const linkedRunCount = linkedRuns.data?.length ?? 0;

    const readiness = buildModelReadiness({
      hasProject: Boolean(access.model.project_id),
      hasScenario: linkedScenarioCount > 0,
      configVersion: access.model.config_version,
      ownerLabel: access.model.owner_label,
      assumptionsSummary: access.model.assumptions_summary,
      inputDatasetCount: linkedDatasetCount,
      inputSummary: access.model.input_summary,
      outputReportCount: linkedReportCount,
      outputRunCount: linkedRunCount,
      outputSummary: access.model.output_summary,
      lastValidatedAt: access.model.last_validated_at,
    });

    return NextResponse.json(
      {
        model: access.model,
        project: projectResult.data,
        scenarioSet: scenarioResult.data,
        readiness,
        workflow: buildModelWorkflowSummary({
          modelStatus: access.model.status,
          readiness,
          linkedScenarioCount,
          linkedDatasetCount,
          linkedRunCount,
          linkedReportCount,
          lastRunRecordedAt: access.model.last_run_recorded_at,
        }),
        links: {
          scenarios: linkedScenarios.data ?? [],
          reports: linkedReports.data ?? [],
          datasets: linkedDatasets.data ?? [],
          plans: linkedPlans.data ?? [],
          projects: linkedProjects.data ?? [],
          runs: linkedRuns.data ?? [],
        },
      },
      { status: 200 }
    );
  } catch (error) {
    audit.error("models_detail_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json({ error: "Unexpected error while loading model" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("models.patch", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);

    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid model id" }, { status: 400 });
    }

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);

    if (!payloadBody.ok) return payloadBody.response;

    const payload = payloadBody.data;
    const parsed = patchModelSchema.safeParse(payload);

    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid model update payload" }, { status: 400 });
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
        message: access.error.message,
        code: access.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify model access" }, { status: 500 });
    }

    if (!access.model) {
      return NextResponse.json({ error: "Model not found" }, { status: 404 });
    }

    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const workspaceId = access.model.workspace_id;
    const nextProjectId = parsed.data.projectId === undefined ? access.model.project_id : parsed.data.projectId;
    const nextScenarioSetId = parsed.data.scenarioSetId === undefined ? access.model.scenario_set_id : parsed.data.scenarioSetId;
    const anchorResolution = await resolveAnchors(supabase, workspaceId, nextProjectId, nextScenarioSetId);

    if ("error" in anchorResolution && anchorResolution.error) {
      audit.error("model_anchor_validation_failed", {
        modelId: access.model.id,
        message: anchorResolution.error.message,
        code: anchorResolution.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to validate linked project or scenario set" }, { status: 500 });
    }

    if ("invalid" in anchorResolution && anchorResolution.invalid) {
      return NextResponse.json({ error: anchorResolution.reason }, { status: 400 });
    }

    if (parsed.data.networkPackageVersionId) {
      const { data: versionRow, error: versionError } = await supabase
        .from("network_package_versions")
        .select("id, package:network_packages(id, workspace_id)")
        .eq("id", parsed.data.networkPackageVersionId)
        .maybeSingle();

      if (versionError) {
        audit.error("model_network_package_version_lookup_failed", {
          modelId: access.model.id,
          networkPackageVersionId: parsed.data.networkPackageVersionId,
          message: versionError.message,
          code: versionError.code ?? null,
        });
        return NextResponse.json({ error: "Failed to validate network package version" }, { status: 500 });
      }

      const lookupRow = (versionRow ?? null) as NetworkPackageVersionLookupRow | null;
      const versionPackage = lookupRow
        ? Array.isArray(lookupRow.package)
          ? lookupRow.package[0] ?? null
          : lookupRow.package
        : null;

      if (!lookupRow || !versionPackage || versionPackage.workspace_id !== workspaceId) {
        return NextResponse.json({ error: "Network package version not found in this workspace" }, { status: 400 });
      }
    }

    const validatedLinks = await validateModelLinks(supabase, workspaceId, parsed.data.addLinks ?? []);

    if ("error" in validatedLinks && validatedLinks.error) {
      audit.error("model_link_validation_failed", {
        modelId: access.model.id,
        message: validatedLinks.error.message,
        code: validatedLinks.error.code ?? null,
      });
      return NextResponse.json({ error: "Failed to validate linked records" }, { status: 500 });
    }

    if (!validatedLinks.preparedLinks) {
      return NextResponse.json({ error: "One or more linked records are invalid for this workspace" }, { status: 400 });
    }
    const linksToAdd = validatedLinks.preparedLinks;
    const linksToRemove = dedupeLinks(parsed.data.removeLinks ?? []).map((link) => ({
      link_type: link.linkType,
      linked_id: link.linkedId,
    }));

    const updatePayload: Record<string, unknown> = {};
    if (parsed.data.projectId !== undefined) updatePayload.project_id = parsed.data.projectId;
    if (parsed.data.scenarioSetId !== undefined) updatePayload.scenario_set_id = parsed.data.scenarioSetId;
    if (parsed.data.title !== undefined) updatePayload.title = parsed.data.title.trim();
    if (parsed.data.modelFamily !== undefined) updatePayload.model_family = parsed.data.modelFamily;
    if (parsed.data.status !== undefined) updatePayload.status = parsed.data.status;
    if (parsed.data.configVersion !== undefined) updatePayload.config_version = parsed.data.configVersion?.trim() || null;
    if (parsed.data.ownerLabel !== undefined) updatePayload.owner_label = parsed.data.ownerLabel?.trim() || null;
    if (parsed.data.horizonLabel !== undefined) updatePayload.horizon_label = parsed.data.horizonLabel?.trim() || null;
    if (parsed.data.assumptionsSummary !== undefined) updatePayload.assumptions_summary = parsed.data.assumptionsSummary?.trim() || null;
    if (parsed.data.inputSummary !== undefined) updatePayload.input_summary = parsed.data.inputSummary?.trim() || null;
    if (parsed.data.outputSummary !== undefined) updatePayload.output_summary = parsed.data.outputSummary?.trim() || null;
    if (parsed.data.summary !== undefined) updatePayload.summary = parsed.data.summary?.trim() || null;
    if (parsed.data.configJson !== undefined) updatePayload.config_json = parsed.data.configJson;
    if (parsed.data.lastValidatedAt !== undefined) updatePayload.last_validated_at = parsed.data.lastValidatedAt;
    if (parsed.data.lastRunRecordedAt !== undefined) updatePayload.last_run_recorded_at = parsed.data.lastRunRecordedAt;
    if (parsed.data.networkPackageVersionId !== undefined) updatePayload.network_package_version_id = parsed.data.networkPackageVersionId;

    // The network-basis column joins the returned row only when this request
    // touched it — a write to it already requires the migration, while every
    // other PATCH keeps working against a pre-migration database.
    const touchedNetworkBasis = parsed.data.networkPackageVersionId !== undefined;
    // An update that sets nothing matches no row, so a save of link changes alone answers with the model as read.
    const detailsChanged = Object.keys(updatePayload).length > 0;
    const { data: model, error: updateError } = detailsChanged
      ? await supabase
          .from("models")
          .update(updatePayload)
          .eq("id", access.model.id)
          .select(
            `id, workspace_id, project_id, scenario_set_id, title, model_family, status, config_version, owner_label, horizon_label, assumptions_summary, input_summary, output_summary, summary, config_json, last_validated_at, last_run_recorded_at, created_at, updated_at${touchedNetworkBasis ? ", network_package_version_id" : ""}`
          )
          .single()
      : { data: access.model, error: null };

    const updateMatchedNoRows = writeMatchedNoRows({ data: model, error: updateError });

    // The model row goes first, so a failed or refused update stops the save before any link changes.
    if (updateMatchedNoRows) {
      // loadModelAccess read this exact model row through the caller's own
      // client and the role matrix already granted models.write, so a write
      // matching nothing is the database refusing what the app allowed.
      audit.error("model_update_matched_no_rows", { modelId: access.model.id, workspaceId, userId: user.id });
      return noRowsMatchedResponse({ subject: "model", targetWasVerified: true });
    }

    if (isWriteFailure(updateError)) {
      audit.error("model_update_failed", {
        modelId: access.model.id,
        message: updateError?.message ?? "unknown",
        code: updateError?.code ?? null,
      });
      return linkedRecordRefusal(updateError) ?? NextResponse.json({ error: "Failed to update model. Nothing was saved." }, { status: 500 });
    }
    // A refused link change says what the save already kept. Sending the same save again is safe.
    const detailsKept = detailsChanged ? "The details were saved. " : "";

    const owner: LinkOwner = { kind: "model", id: access.model.id };
    const addition =
      linksToAdd.length > 0
        ? await addLinks(supabase, { owner, userId: user.id, links: linksToAdd, removing: linksToRemove })
        : { added: 0, failure: null };
    if (addition.failure) {
      const { status, message, cause } = addition.failure;
      audit.error("model_links_add_failed", {
        modelId: access.model.id,
        status,
        message: cause?.message ?? message,
        code: cause?.code ?? null,
      });
      return NextResponse.json({ error: `${detailsKept}${message}` }, { status });
    }

    const removal = await removeLinks(supabase, { owner, links: linksToRemove });
    if (removal.error) {
      audit.error("model_links_remove_failed", {
        modelId: access.model.id,
        added: addition.added,
        removed: removal.removed,
        message: removal.error.message,
        code: removal.error.code ?? null,
      });
      return NextResponse.json(
        { error: `${detailsKept}Some linked records could not be removed. Save again to finish.` },
        { status: 500 }
      );
    }

    audit.info("model_updated", {
      userId: user.id,
      modelId: access.model.id,
      durationMs: Date.now() - startedAt,
      linksAdded: addition.added,
      linksRemoved: removal.removed,
    });

    return NextResponse.json({ model }, { status: 200 });
  } catch (error) {
    audit.error("models_patch_unhandled_error", {
      durationMs: Date.now() - startedAt,
      error,
    });
    return NextResponse.json({ error: "Unexpected error while updating model" }, { status: 500 });
  }
}
