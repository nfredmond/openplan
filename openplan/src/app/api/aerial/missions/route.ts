import { NextRequest, NextResponse } from "next/server";
import { flightSettingsRow, polygonGeoJsonSchema, repeatSettingsSchema } from "@/lib/aerial/flight-settings";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProjectAccess } from "@/lib/programs/api";
import { rebuildAerialProjectPosture } from "@/lib/aerial/posture-writeback";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";

const AERIAL_MISSION_STATUSES = ["planned", "active", "complete", "cancelled"] as const;
const AERIAL_MISSION_TYPES = ["corridor_survey", "site_inspection", "aoi_capture", "general"] as const;

const createAerialMissionSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  status: z.enum(AERIAL_MISSION_STATUSES).default("planned"),
  missionType: z.enum(AERIAL_MISSION_TYPES).default("corridor_survey"),
  geographyLabel: z.string().trim().max(200).optional(),
  collectedAt: z.string().datetime().optional(),
  notes: z.string().trim().max(4000).optional(),
  repeat: z.object({
    missionId: z.string().uuid(),
    // The grid generator supports a single ring. Never discard exclusions.
    aoiGeojson: polygonGeoJsonSchema.refine((area) => area.coordinates.length === 1),
    settings: repeatSettingsSchema,
  }).strict().optional(),
}).refine((data) => !data.repeat || (data.status === "planned" && !data.collectedAt && !data.notes));

export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("aerial-missions.create", request);
  const startedAt = Date.now();

  try {
    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!payloadBody.ok) return payloadBody.response;
    const payload = payloadBody.data;
    const parsed = createAerialMissionSchema.safeParse(payload);

    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid aerial mission payload" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await loadProjectAccess(supabase, parsed.data.projectId, user.id, "programs.write");
    if (access.error) {
      audit.error("aerial_mission_project_access_failed", {
        projectId: parsed.data.projectId,
        userId: user.id,
        message: access.error.message,
        code: (access.error as { code?: string }).code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify project access" }, { status: 500 });
    }

    if (!access.project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    // Repeat visits use the same project write permission as new missions.
    const { repeat } = parsed.data;
    let missionType = parsed.data.missionType;
    let placeLabel = parsed.data.geographyLabel?.trim() || null;
    if (repeat) {
      const { data: source, error: sourceError } = await supabase
        .from("aerial_missions")
        .select("mission_type, geography_label, aoi_geojson, aerial_flight_plans!inner(id)")
        .eq("id", repeat.missionId)
        .eq("workspace_id", access.project.workspace_id)
        .eq("project_id", access.project.id)
        .maybeSingle();
      if (sourceError) {
        audit.error("repeat_source_read_failed", { missionId: repeat.missionId, message: sourceError.message });
        return NextResponse.json({ error: "Could not check the earlier plan. Try again." }, { status: 500 });
      }
      if (!source) {
        return NextResponse.json({ error: "No saved flight plan found in this project. Reload the mission." }, { status: 404 });
      }
      missionType = source.mission_type;
      // The place name describes the area, so it follows an unchanged boundary only.
      const sourceRings = (source.aoi_geojson as { coordinates?: unknown } | null)?.coordinates;
      if (JSON.stringify(sourceRings) === JSON.stringify(repeat.aoiGeojson.coordinates)) {
        placeLabel ??= source.geography_label;
      }
    }

    const { data: mission, error } = await supabase
      .from("aerial_missions")
      .insert({
        workspace_id: access.project.workspace_id,
        project_id: access.project.id,
        title: parsed.data.title.trim(),
        status: parsed.data.status,
        mission_type: missionType,
        ...(repeat ? { aoi_geojson: repeat.aoiGeojson } : {}),
        geography_label: placeLabel,
        collected_at: parsed.data.collectedAt ?? null,
        notes: parsed.data.notes?.trim() || null,
      })
      .select("id, workspace_id, project_id, title, status, mission_type, geography_label, collected_at, notes, created_at, updated_at")
      .single();

    if (error || !mission) {
      audit.error("aerial_mission_insert_failed", {
        projectId: parsed.data.projectId,
        userId: user.id,
        message: error?.message ?? "unknown",
        code: error?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to create aerial mission" }, { status: 500 });
    }

    // These are two inserts. If the second fails, take the planner to the
    // visit that already exists instead of inviting a duplicate POST.
    let settingsSaved = false;
    if (repeat) {
      try {
        const { error: planError } = await supabase.from("aerial_flight_plans").insert({
          mission_id: mission.id,
          workspace_id: access.project.workspace_id,
          updated_by: user.id,
          ...flightSettingsRow(repeat.settings),
        });
        if (planError) throw planError;
        settingsSaved = true;
      } catch (planError) {
        audit.error("repeat_settings_save_failed", { missionId: mission.id, error: planError });
      }
    }

    audit.info("aerial_mission_created", {
      ...(repeat ? { sourceMissionId: repeat.missionId, settingsSaved } : {}),
      missionId: mission.id,
      userId: user.id,
      workspaceId: access.project.workspace_id,
      durationMs: Date.now() - startedAt,
    });

    // The saved posture counts missions by status, so a brand-new mission —
    // even a planned one with no packages — changes it. Without this call the
    // project's cached aerial summary stayed stale until the first
    // evidence-package mutation, and the mission page said so out loud.
    // A rebuild failure is disclosed in the audit log but does not undo the
    // create: the mission row is already real, and the posture is a cache.
    const postureResult = await rebuildAerialProjectPosture({
      supabase,
      projectId: access.project.id,
      workspaceId: access.project.workspace_id,
    });

    if (postureResult.error) {
      audit.warn("aerial_posture_rebuild_failed", {
        missionId: mission.id,
        projectId: access.project.id,
        workspaceId: access.project.workspace_id,
        message: postureResult.error.message,
        code: postureResult.error.code ?? null,
      });
    } else {
      audit.info("aerial_posture_rebuilt", {
        missionId: mission.id,
        projectId: access.project.id,
        workspaceId: access.project.workspace_id,
        missionCount: postureResult.posture?.missionCount ?? 0,
        readyPackageCount: postureResult.posture?.readyPackageCount ?? 0,
        verificationReadiness: postureResult.posture?.verificationReadiness ?? "none",
      });
    }

    return NextResponse.json({ missionId: mission.id, mission, ...(repeat ? { settingsSaved } : {}) }, { status: 201 });
  } catch (error) {
    audit.error("aerial_mission_create_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: "Unexpected error while creating aerial mission" }, { status: 500 });
  }
}
