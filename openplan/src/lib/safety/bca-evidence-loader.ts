/**
 * Read the project's saved safety plans for the benefit-cost workbench.
 *
 * A saved safety plan is a report whose metadata holds a `safetyActionPlan`
 * (an acquisition id and the segments a planner treated with countermeasures).
 * Every plan is listed. For the one acquisition the planner chose, this reads
 * the severe crashes the high-injury network counts and the stored roads near
 * them, places the crashes on segments by the network's own rule, and counts
 * the treated segments of its plans by severity and year. Reads only. Every
 * failure is an unavailable plan with its reason, never zero crashes.
 */

import { readEveryPage } from "@/lib/supabase/paged-read";
import { readReportSafetyActionPlan } from "@/lib/reports/safety-action-plan";
import { counted } from "@/lib/text/words";
import {
  SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE,
  SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION,
  hasCompleteCrashCustody,
  readSafetyCrashEvidenceIngest,
} from "./crash-evidence";
import {
  describeHighInjuryNetworkUnavailable,
  highInjuryNetworkBasis,
  highInjuryNetworkSeverities,
  placeHighInjuryNetworkCrashes,
} from "./high-injury-network";
import { HIGH_INJURY_NETWORK_MAX_CRASHES } from "./high-injury-network-loader";
import { loadRoadView } from "./road-cells";
import { ROAD_NAMES_NOT_SET_UP } from "./road-context";
import { retainedCrashRoadProvider } from "./road-provider";
import { seriousInjuryAvailabilityForRecord } from "./serious-injury-availability";
import { isCrashSeverity } from "./vocabulary";
import {
  summarizeBcaTreatedSegments,
  type BcaSafetyEvidenceRead,
  type BcaSafetyPlanOffer,
  type BcaSegmentCrash,
} from "./bca-evidence";

export const BCA_SAFETY_REPORT_PROJECTION = "id, title, metadata_json";
export const BCA_SEGMENT_CRASH_PROJECTION = "id, longitude, latitude, severity, collision_year, killed_count";
/** Newest saved plans offered. Every report is read first, so a report with no plan cannot push a plan out. */
export const BCA_SAFETY_PLAN_LIMIT = 20;

type Result = { data: unknown; error: unknown; count?: number | null };
/** The query chain this loader uses. Narrow so tests can type their fakes. */
type BcaSafetyQuery = PromiseLike<Result> & {
  eq(column: string, value: unknown): BcaSafetyQuery;
  in(column: string, values: readonly unknown[]): BcaSafetyQuery;
  gte(column: string, value: unknown): BcaSafetyQuery;
  lte(column: string, value: unknown): BcaSafetyQuery;
  order(column: string, options: { ascending: boolean }): BcaSafetyQuery;
  range(from: number, to: number): BcaSafetyQuery;
  limit(count: number): BcaSafetyQuery;
};
export type BcaSafetySupabaseLike = {
  from(table: string): { select(columns: string, options?: { count: "exact"; head?: boolean }): BcaSafetyQuery };
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readCrash(row: unknown): BcaSegmentCrash | null {
  const r = record(row);
  if (!r || typeof r.id !== "string" || !isCrashSeverity(r.severity)) return null;
  const longitude = Number(r.longitude);
  const latitude = Number(r.latitude);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  const year = typeof r.collision_year === "number" && Number.isInteger(r.collision_year) ? r.collision_year : null;
  const killed = typeof r.killed_count === "number" && Number.isInteger(r.killed_count) && r.killed_count >= 0 ? r.killed_count : null;
  return { id: r.id, longitude, latitude, severity: r.severity, collisionYear: year, killedCount: killed };
}

/** Every crash of the given severities and years inside the acquisition's bounds, or null when the read is incomplete. */
async function readSegmentCrashes(
  supabase: BcaSafetySupabaseLike,
  scope: { workspaceId: string; ingestId: string; bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number }; severities: readonly string[]; years: readonly number[] },
): Promise<{ status: "read"; crashes: BcaSegmentCrash[] } | { status: "failed" } | { status: "too_many" }> {
  const scoped = (columns: string, options?: { count: "exact"; head?: boolean }) =>
    supabase.from("safety_crashes").select(columns, options)
      .eq("workspace_id", scope.workspaceId)
      .eq("ingest_id", scope.ingestId)
      .gte("longitude", scope.bbox.minLon)
      .lte("longitude", scope.bbox.maxLon)
      .gte("latitude", scope.bbox.minLat)
      .lte("latitude", scope.bbox.maxLat)
      .in("severity", [...scope.severities])
      .in("collision_year", [...scope.years]);
  const counted = await scoped("id", { count: "exact", head: true });
  if (counted.error || typeof counted.count !== "number" || !Number.isInteger(counted.count)) return { status: "failed" };
  if (counted.count > HIGH_INJURY_NETWORK_MAX_CRASHES) return { status: "too_many" };
  const read = await readEveryPage<unknown, unknown>(
    (from, to) => scoped(BCA_SEGMENT_CRASH_PROJECTION).order("id", { ascending: true }).range(from, to) as PromiseLike<{ data: unknown[] | null; error: unknown }>,
    { pageSize: 1000 },
  );
  // A short read is a failure, never fewer crashes.
  if (!read.complete || read.rows.length !== counted.count) return { status: "failed" };
  const crashes = read.rows.map(readCrash);
  if (crashes.some((crash) => crash === null)) return { status: "failed" };
  return { status: "read", crashes: crashes as BcaSegmentCrash[] };
}

/** What every plan on one crash acquisition shares, or the reason none of them can be counted. */
async function readAcquisition(
  supabase: BcaSafetySupabaseLike,
  input: { workspaceId: string; projectId: string },
  ingestId: string,
) {
  const ingests = await supabase.from("safety_crash_ingests").select(SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION)
    .eq("workspace_id", input.workspaceId)
    .eq("project_id", input.projectId)
    .in("id", [ingestId]);
  if (ingests.error || !Array.isArray(ingests.data)) return "The crash acquisition could not be read. That is a failed read, not zero crashes.";
  const row = ingests.data.map(record).find((item) => item?.id === ingestId) ?? null;
  const ingest = row ? readSafetyCrashEvidenceIngest(row) : null;
  if (!ingest) return "This plan's crash acquisition is no longer on the project.";
  if (ingest.status !== "ready") return "This plan's crash acquisition has not finished.";
  const basis = highInjuryNetworkBasis(ingest.severityCompleteness);
  if (!basis) return describeHighInjuryNetworkUnavailable("severity_coverage_unknown");
  if (!ingest.scopeBounds) return "This acquisition has no usable bounds, so its crashes cannot be placed.";
  const years = Array.from(new Set(ingest.yearsRequested)).filter((year) => Number.isInteger(year) && year >= 1900 && year <= 2100).sort((a, b) => a - b);
  if (years.length === 0) return describeHighInjuryNetworkUnavailable("year_scope_unavailable");

  const stored = await supabase.from("safety_crashes").select("id", { count: "exact", head: true })
    .eq("workspace_id", input.workspaceId).eq("ingest_id", ingest.id);
  if (!hasCompleteCrashCustody(ingest, stored.error ? null : stored.count ?? null)) return SAFETY_ACQUISITION_CUSTODY_UNAVAILABLE;

  const read = await readSegmentCrashes(supabase, {
    workspaceId: input.workspaceId, ingestId: ingest.id, bbox: ingest.scopeBounds,
    severities: highInjuryNetworkSeverities(basis), years,
  });
  if (read.status === "failed") return describeHighInjuryNetworkUnavailable("crash_read_failed");
  if (read.status === "too_many") return describeHighInjuryNetworkUnavailable("too_many_crashes");
  const { crashes } = read;

  // The same roads the Safety page ranks on. Nothing is looked up here.
  const usesUsRoads = retainedCrashRoadProvider([ingest], [ingest.id]) === "us-census-tiger-line";
  const view = usesUsRoads
    ? await loadRoadView(supabase, input.projectId, { crashes })
    : { roads: [], isPending: undefined, lookUpBlocked: undefined, newerEditionStarted: false };
  const placements = placeHighInjuryNetworkCrashes({ crashes, basis, roads: view?.roads ?? null, isPending: view?.isPending });
  if (!view || !placements) return describeHighInjuryNetworkUnavailable("road_read_failed");
  const { lookUpBlocked, newerEditionStarted } = view;
  const crashesNotLookedUp = view.isPending ? crashes.filter(view.isPending).length : 0;
  const caveats: string[] = [];
  if (ingest.truncated) caveats.push("Retrieval stopped at the record cap, so these counts are a floor.");
  if (crashesNotLookedUp > 0) {
    caveats.push(lookUpBlocked
      ? `${ROAD_NAMES_NOT_SET_UP} These counts are not final.`
      : `The roads near ${crashesNotLookedUp.toLocaleString("en-US")} of ${counted(crashes.length, "crash", "crashes")} are not looked up yet, so these counts are not final. Open Safety to look up more.`);
  }
  if (view.roads.length === 0) caveats.push("These crashes are grouped by half-mile square, as on the Safety page.");
  return {
    offer: {
      sourceId: ingest.sourceId ?? null,
      sourceLabel: ingest.sourceLabel ?? "Crash source not recorded",
      coverage: seriousInjuryAvailabilityForRecord({ sourceId: ingest.sourceId, severityCompleteness: ingest.severityCompleteness }).statement,
      years,
      // The ranking falls back to fatal crashes both when the source holds
      // no injury crashes and when it does not separate the serious ones.
      // Those are different statements about the source.
      seriousInjury: basis === "ksi" ? "counted" as const : ingest.severityCompleteness === "fatal_only" ? "not_in_source" as const : "not_separated" as const,
      caveats,
      crashesNotLookedUp,
    },
    countSegments: (attachments: Parameters<typeof summarizeBcaTreatedSegments>[0]["attachments"]) => summarizeBcaTreatedSegments({
      attachments, crashes, placements, seriousInjuryCounted: basis === "ksi", years, crashesNotLookedUp, lookUpBlocked, newerEditionStarted,
    }),
  };
}

/**
 * List every saved safety plan on this project, and count the crashes of those
 * on `ingestId`. One acquisition can hold thousands of crashes, so the others
 * are only listed. `failed` means the plan list itself could not be read, which
 * is not a finding that no plan exists.
 */
export async function loadBcaSafetyPlanOffers(
  supabase: BcaSafetySupabaseLike,
  input: { workspaceId: string; projectId: string; ingestId?: string },
): Promise<BcaSafetyEvidenceRead> {
  try {
    const reports = await readEveryPage<unknown, unknown>(
      (from, to) => supabase.from("reports").select(BCA_SAFETY_REPORT_PROJECTION)
        .eq("workspace_id", input.workspaceId)
        .eq("project_id", input.projectId)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as PromiseLike<{ data: unknown[] | null; error: unknown }>,
      { pageSize: 1000 },
    );
    if (!reports.complete) return { status: "failed" };
    const everySaved = reports.rows.flatMap((row) => {
      const r = record(row);
      const plan = readReportSafetyActionPlan(r?.metadata_json);
      if (!r || typeof r.id !== "string" || !plan || plan.attachments.length === 0) return [];
      return [{ reportId: r.id, reportTitle: typeof r.title === "string" && r.title.trim() ? r.title : "Untitled report", plan }];
    });
    if (everySaved.length === 0) return { status: "read", plans: [], plansNotShown: 0 };
    const saved = everySaved.slice(0, BCA_SAFETY_PLAN_LIMIT);
    const plansNotShown = everySaved.length - saved.length;

    const { ingestId } = input;
    const acquisition = ingestId && saved.some((item) => item.plan.ingestId === ingestId)
      ? await readAcquisition(supabase, input, ingestId)
      : null;
    const plans = saved.map(({ reportId, reportTitle, plan }): BcaSafetyPlanOffer => {
      const base = { reportId, reportTitle, ingestId: plan.ingestId };
      if (!acquisition || plan.ingestId !== ingestId) return { status: "not_counted", ...base };
      if (typeof acquisition === "string") return { status: "unavailable", ...base, reason: acquisition };
      return { status: "ready", ...base, ...acquisition.offer, segments: acquisition.countSegments(plan.attachments) };
    });
    return { status: "read", plans, plansNotShown };
  } catch {
    return { status: "failed" };
  }
}
