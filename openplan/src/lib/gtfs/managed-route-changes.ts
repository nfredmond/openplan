import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GtfsAdoptionReview } from "./managed-human-command";
import type { RouteChanges } from "./managed-progress";
import { GTFS_CURRENT_VERSION_FILTER } from "./persist";
import { readRouteDays } from "./read-route-days";
import { buildRouteFrequencyTable, routeFrequencyDatesCounted, routeFrequencyRouteLabel, routeServiceDayKey } from "./route-frequency-table";
import { DEFAULT_SERVICE_DAY_GROUPING_PROFILE as profile, EVERY_DAY_SEPARATELY } from "./service-day-groups";
import { GTFS_SERVICE_DAY_NAMES, type GtfsServiceDayName } from "./types";

type Line = RouteChanges["lines"][number];
type Service = NonNullable<Line["before"]>;
type Version = { is_current: boolean; status: string; service_start_date: string | null; service_end_date: string | null; route_service_level_rows: number };

const dayLabels = new Map(EVERY_DAY_SEPARATELY.groups.map(group => [group.days[0], group.label]));

/** The import stores no row for a route with no trips on the date it counted. */
const noTrips = (other: Service): Service => ({ ...other, trips: 0, span: null, peak: null, minimum: false });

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
  // Compare individual days first. A Friday cut must survive an unchanged weekday median.
  const table = buildRouteFrequencyTable(read.rows, EVERY_DAY_SEPARATELY);
  const rows = new Map(read.rows.map(row => [routeServiceDayKey(row), row]));
  const limited = !start || !end || Date.parse(end) - Date.parse(start) < 6 * 86400000;
  const counted = new Set(table.datesCounted.map(({ day }) => day));
  const comparable = new Set(table.datesCounted.filter(({ day, dates: [date, ...others], someNotRecorded }) =>
    !limited && date && !others.length && !someNotRecorded && date >= start && date <= end &&
    GTFS_SERVICE_DAY_NAMES[(new Date(date).getUTCDay() + 6) % 7] === day).map(({ day }) => day));
  const days = new Map<string, Service>();
  for (const line of table.lines) {
    for (const group of line.groups) {
      if (!group.daysCounted) continue;
      const key = routeServiceDayKey({ route_id: line.routeId, direction_id: line.directionId, service_day: group.key });
      const row = rows.get(key)!;
      const { derivation_method: method, route_type: mode } = row;
      if ((method !== "scheduled" && method !== "frequencies" && method !== "mixed") ||
        mode === undefined || row.trips_per_day === null || group.tripsPerDay === null) throw new Error("Missing service data");
      days.set(key, { trips: group.tripsPerDay, span: group.spanHours,
        peak: group.peakHeadwayMinutes, minimum: group.peakHeadwayIsMinimum, method, mode });
    }
  }
  return {
    summary: { versionId, start, end, dates: routeFrequencyDatesCounted(table), limited },
    lines: new Map(table.lines.map(line => [line.key, line])), days, counted, comparable,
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
        const issue = unpaired ? "unpaired"
          : !previous.counted.has(day) || !proposed.counted.has(day) ? "day"
          : !previous.comparable.has(day) || !proposed.comparable.has(day) ? "calendar"
          : old && next && (old.method !== next.method || old.mode !== next.mode) ? "definition" : null;
        // Both schedules counted this day, so a missing row is a day without trips.
        const before = old ?? (issue ? null : noTrips(next!)), after = next ?? (issue ? null : noTrips(old!));
        return [{ routeId, name, direction, day: dayLabels.get(day)!, before, after, issue }];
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
