import { z } from "zod";
import { getCamera } from "@/lib/aerial/camera-registry";

const flightSettingsShape = {
  cameraKey: z.string().trim().min(1).max(120),
  targetGsdCmPerPx: z.number().positive().nullable().optional(),
  altitudeAglM: z.number().positive().nullable().optional(),
  // 40–95: the photogrammetric bounds, matching the table's CHECKs.
  frontOverlapPct: z.number().min(40).max(95),
  sideOverlapPct: z.number().min(40).max(95),
  speedMS: z.number().positive().nullable().optional(),
  // -90 = nadir, 0 = horizon; matching the table's CHECK.
  gimbalPitchDeg: z.number().min(-90).max(0).nullable().optional(),
  crossGrid: z.boolean().default(false),
  boundaryMarginM: z.number().min(0).nullable().optional(),
  corridorWidthM: z.number().positive().nullable().optional(),
};

function hasVerticalIntent(data: { targetGsdCmPerPx?: number | null; altitudeAglM?: number | null }) {
  return data.targetGsdCmPerPx != null || data.altitudeAglM != null;
}

// A new visit starts with settings only. A crew, notes, return altitude and
// exportable lines belong to a specific flight and must be entered separately.
export const repeatSettingsSchema = z.object(flightSettingsShape).strict()
  .refine(hasVerticalIntent)
  .refine((data) => Boolean(getCamera(data.cameraKey)));

/**
 * PUT replaces the plan's parameters wholesale — omitting an optional field
 * clears it. `.strict()` is load-bearing, not style: a payload carrying fields
 * beyond the plan's own (a decoy `status`, a `workspaceId` override) is
 * refused outright rather than silently stripped, so what a planner saved is
 * exactly what they sent and nothing more.
 *
 * `generatedPlan` is the grid snapshot: present-as-object saves it (with a
 * server-computed timestamp and parameter fingerprint), present-as-null clears
 * it, absent leaves the stored snapshot untouched — which is what makes a
 * later parameter edit DETECTABLY stale instead of quietly wrong.
 * A saved snapshot must carry the `paramsHash` it was generated from, and the
 * route refuses it unless that equals the fingerprint of what is being saved.
 */
export const putFlightPlanSchema = z
  .object({
    ...flightSettingsShape,
    crewPilotName: z.string().trim().min(1).max(200).nullable().optional(),
    rthAltitudeM: z.number().positive().nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    generatedPlan: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict()
  .refine(hasVerticalIntent);

export function flightSettingsRow(settings: z.infer<typeof repeatSettingsSchema>) {
  return {
    camera_key: settings.cameraKey,
    target_gsd_cm_per_px: settings.targetGsdCmPerPx ?? null,
    altitude_agl_m: settings.altitudeAglM ?? null,
    front_overlap_pct: settings.frontOverlapPct,
    side_overlap_pct: settings.sideOverlapPct,
    speed_m_s: settings.speedMS ?? null,
    gimbal_pitch_deg: settings.gimbalPitchDeg ?? null,
    cross_grid: settings.crossGrid,
    boundary_margin_m: settings.boundaryMarginM ?? null,
    corridor_width_m: settings.corridorWidthM ?? null,
  };
}

export const polygonGeoJsonSchema = z.object({
  type: z.literal("Polygon"),
  coordinates: z
    .array(z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])))
    .min(1, "Polygon must have at least one ring")
    .refine(
      (coords) => coords.every((ring) => ring.length >= 4),
      "Each polygon ring must have at least 4 positions (closed)"
    )
    .refine(
      (coords) =>
        coords.every((ring) => {
          const first = ring[0];
          const last = ring[ring.length - 1];
          return ring.length >= 4 && first[0] === last[0] && first[1] === last[1];
        }),
      "Each polygon ring must close (first position === last position)"
    ),
});
