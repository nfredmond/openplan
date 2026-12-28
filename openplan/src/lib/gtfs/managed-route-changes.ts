import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GtfsAdoptionReview } from "./managed-human-command";
import type { RouteChanges } from "./managed-progress";
import { GTFS_CURRENT_VERSION_FILTER } from "./persist";
import { readRouteDays } from "./read-route-days";
import { buildRouteFrequencyTable, routeFrequencyDatesCounted, routeFrequencyRouteLabel, routeServiceDayKey } from "./route-frequency-table";
import { DEFAULT_SERVICE_DAY_GROUPING_PROFILE as profile } from "./service-day-groups";
import { GTFS_SERVICE_DAY_NAMES, type GtfsServiceDayName } from "./types";

type Line = RouteChanges["lines"][number];
type Version = { is_current: boolean; status: string; service_start_date: string | null; service_end_date: string | null; route_service_level_rows: number };

// Compare individual days first. A Friday cut must survive an unchanged weekday median.
const daily = { ...profile, groups: GTFS_SERVICE_DAY_NAMES.map(day => ({
  key: day, label: day[0].toUpperCase() + day.slice(1), days: [day],
})) };

async function schedule(client: SupabaseClient, workspaceId: string, feedId: string, versionId: string, current: boolean) {
  const version = await client.from("gtfs_feed_versions")
    .select("is_current, status, service_start_date, service_end_date, route_service_level_rows")
    .eq("feed_id", feedId).eq("workspace_id", workspaceId).eq("id", versionId)
    .maybeSingle();
  if (version.error || !version.data) throw new Error("Schedule unavailable");
  // The RPC already checked both versions. Refuse a role change between that review and the table read.
  const { is_current, status, service_start_date: start, service_end_date: end, route_service_level_rows: expected } = version.data as Version;
  if (status !== GTFS_CURRENT_VERSION_FILTER.status || is_current !== current) throw new Error("Schedule changed");
  const read = await readRouteDays(client, workspaceId, versionId, true);
  if (!read.complete || read.distinct !== read.rows.length || read.rows.length !== expected) {
    throw new Error("Incomplete schedule");
  }
  const table = buildRouteFrequencyTable(read.rows, daily);
  const rows = new Map(read.rows.map(row => [routeServiceDayKey(row), row]));
  const limited = !start || !end || Date.parse(end) - Date.parse(start) < 6 * 86400000;
  const uncertainDays = new Set(table.datesCounted.filter(day => day.dates.length !== 1 || day.someNotRecorded).map(day => day.day));
  const days = new Map<string, { service: NonNullable<Line["before"]>; valid: boolean }>();
  for (const line of table.lines) {
    for (const group of line.groups) {
      if (!group.daysCounted) continue;
      const key = routeServiceDayKey({ route_id: line.routeId, direction_id: line.directionId, service_day: group.key });
      const row = rows.get(key)!;
      const { representative_date: date, derivation_method: method, route_type: mode } = row;
      if ((method !== "scheduled" && method !== "frequencies" && method !== "mixed") ||
        mode === undefined || row.trips_per_day === null || group.tripsPerDay === null) throw new Error("Missing service data");
      const valid = Boolean(!limited && !uncertainDays.has(group.key as GtfsServiceDayName) && date && start && end && date >= start && date <= end &&
        GTFS_SERVICE_DAY_NAMES[(new Date(date).getUTCDay() + 6) % 7] === group.key);
      days.set(key, { valid, service: { trips: group.tripsPerDay, span: group.spanHours,
        peak: group.peakHeadwayMinutes, minimum: group.peakHeadwayIsMinimum, method, mode } });
    }
  }
  return {
    summary: { versionId, start, end, dates: routeFrequencyDatesCounted(table), limited },
    lines: new Map(table.lines.map(line => [line.key, line])), days,
  };
}

/** The managed review RPC alone supplies both IDs, after its completion and membership checks. */
export async function readRouteChanges(client: SupabaseClient, workspaceId: string, review: GtfsAdoptionReview): Promise<RouteChanges | undefined> {
  const { feedId, versionId, previousVersionId } = review.basis;
  if (review.isCurrent || !previousVersionId) return;
  const [previous, proposed] = await Promise.all([
    schedule(client, workspaceId, feedId, previousVersionId, true),
    schedule(client, workspaceId, feedId, versionId, false),
  ]);
  const lines: Line[] = [];
  for (const [key, line] of new Map([...previous.lines, ...proposed.lines])) {
    const unpaired = !previous.lines.has(key) || !proposed.lines.has(key);
    const { routeId, directionId: direction } = line;
    const name = routeFrequencyRouteLabel(line);
    for (const group of profile.groups) {
      const entries = group.days.flatMap((day: GtfsServiceDayName): Line[] => {
        const row = routeServiceDayKey({ route_id: routeId, direction_id: direction, service_day: day });
        const old = previous.days.get(row), next = proposed.days.get(row);
        if (!old && !next) return [];
        const before = old?.service ?? null, after = next?.service ?? null;
        const issue = unpaired ? "unpaired" : !before || !after ? "day"
          : !old?.valid || !next?.valid ? "calendar"
          : before.method !== after.method || before.mode !== after.mode ? "definition" : null;
        return [{ routeId, name, direction, day: day[0].toUpperCase() + day.slice(1), before, after, issue }];
      });
      // Use the shorter label only when it describes every day of the group.
      if (entries.length === group.days.length && entries.every(entry =>
        entry.issue === entries[0].issue && isDeepStrictEqual(entry.before, entries[0].before) &&
        isDeepStrictEqual(entry.after, entries[0].after))) {
        lines.push({ ...entries[0], day: group.label });
      } else lines.push(...entries);
    }
  }
  const delta = (line: Line) => line.issue ? 0 : line.after!.trips - line.before!.trips;
  lines.sort((a, b) => delta(a) - delta(b));
  return { previous: previous.summary, proposed: proposed.summary, lines };
}
