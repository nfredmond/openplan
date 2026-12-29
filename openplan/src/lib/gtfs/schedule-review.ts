import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPage, type PagedReadPage } from "@/lib/supabase/paged-read";
import { selectGtfsCaveats } from "./caveats";
import type { GtfsAdoptionReview } from "./managed-human-command";
import { filterToCurrentReadyVersion, GTFS_VERSION_STATUS_READY } from "./persist";
import { gtfsCaveatContextFromVersionRow } from "./route-projections";
import { GTFS_ROUTE_FREQUENCY_ORDER, routeServiceDayKey, type RouteServiceDayRow } from "./route-frequency-table";
import { GTFS_SERVICE_DAY_NAMES, type GtfsDerivationMethod, type GtfsServiceDayName } from "./types";

type Route = Pick<RouteServiceDayRow, "route_id" | "direction_id" | "route_short_name" | "route_long_name" |
  "representative_date" | "peak_headway_seconds" | "peak_headway_is_lower_bound" | "peak_window_start_seconds" | "stops_served"> & {
  service_day: GtfsServiceDayName;
  trips_per_day: number;
  route_type: number | null;
  span_seconds: number | null;
  derivation_method: GtfsDerivationMethod;
  frequency_trips: number;
  departures_beyond_bin_range: number;
};
type Stop = { stop_id: string; service_day: string; route_ids: string[] };
type Metadata = {
  service_start_date: string | null;
  service_end_date: string | null;
  route_service_level_rows: number;
  stop_service_level_rows: number;
  frequency_trip_count: number;
  parse_warnings: { code: string }[];
};
const routeColumns = "route_id, direction_id, route_short_name, route_long_name, route_type, service_day, representative_date, trips_per_day, span_seconds, peak_headway_seconds, peak_headway_is_lower_bound, peak_window_start_seconds, stops_served, derivation_method, frequency_trips, departures_beyond_bin_range";
const versionColumns = "status, is_current, service_start_date, service_end_date, route_service_level_rows, stop_service_level_rows, frequency_trip_count, parse_warnings";
const incomplete = "Incomplete transit comparison";
const routeDay = (route: string, day: string) => JSON.stringify([route, day]);

// Read only the two versions authorized by read_gtfs_adoption_review. Counts
// here are worker row receipts, never the parser's route and stop totals.
async function loadVersion(service: Pick<SupabaseClient, "from">, workspace: string, feed: string,
  version: string, current: boolean, signal: AbortSignal) {
  const scoped = service.from("gtfs_feed_versions").select(versionColumns)
    .eq("feed_id", feed).eq("id", version).eq("workspace_id", workspace);
  const result = await (current ? filterToCurrentReadyVersion(scoped) : scoped).abortSignal(signal).maybeSingle();
  if (result.error || result.data?.status !== GTFS_VERSION_STATUS_READY || result.data.is_current !== current) {
    throw new Error(incomplete);
  }
  const meta = result.data as unknown as Metadata;

  async function rows<T>(kind: "route" | "stop", order: readonly string[], expected: number, key: (row: T) => string) {
    const read = await readEveryPage<T>((from, to) => {
      const query = kind === "route"
        ? service.from("gtfs_route_service_levels").select(routeColumns)
        : service.from("gtfs_stop_service_levels").select("stop_id, service_day, route_ids");
      let page = query.eq("workspace_id", workspace).eq("feed_version_id", version);
      for (const column of order) page = page.order(column, { ascending: true });
      return page.abortSignal(signal).range(from, to) as unknown as PromiseLike<PagedReadPage<T>>;
    }, { pageSize: 1000, maxPages: Math.max(200, Math.ceil(expected / 500) + 1) });
    if (!read.complete || !read.rows.length || read.rows.length !== expected || new Set(read.rows.map(key)).size !== expected) {
      throw new Error(incomplete);
    }
    return read.rows;
  }

  const [routes, stops] = await Promise.all([
    rows<Route>("route", GTFS_ROUTE_FREQUENCY_ORDER, meta.route_service_level_rows, routeServiceDayKey),
    rows<Stop>("stop", ["stop_id", "service_day"],
      meta.stop_service_level_rows, row => JSON.stringify([row.stop_id, row.service_day])),
  ]);
  // Stops store route membership by day, across both directions. A change
  // anywhere in that set makes both directions uncertain. Never pair by name.
  const members = new Map<string, Set<string>>();
  for (const stop of stops) {
    for (const route of stop.route_ids) {
      const key = routeDay(route, stop.service_day);
      const ids = members.get(key) ?? new Set<string>();
      ids.add(stop.stop_id);
      members.set(key, ids);
    }
  }
  const caveats = selectGtfsCaveats({ ...gtfsCaveatContextFromVersionRow(meta), showsFrequentServiceTier: false });
  return { meta, members, caveats, routes: new Map(routes.map(row => [routeServiceDayKey(row), row])) };
}

function measures(row: Route | undefined) {
  if (!row) return null;
  const completePeak = row.departures_beyond_bin_range === 0;
  return {
    date: row.representative_date, trips: row.trips_per_day, frequency: row.frequency_trips,
    span: row.span_seconds, peak: completePeak ? row.peak_headway_seconds : null,
    minimum: row.peak_headway_is_lower_bound !== false,
    hour: completePeak && row.peak_window_start_seconds !== null ? row.peak_window_start_seconds / 3600 : null,
  };
}

function limitation(meta: Metadata) {
  if (!meta.service_start_date || !meta.service_end_date ||
    meta.parse_warnings.some(w => ["dangling_service_reference", "service_window_truncated"].includes(w.code))) {
    return "Incomplete service calendar";
  }
  if (meta.parse_warnings.some(w => !["frequency_exact_times", "departure_past_bin_range"].includes(w.code))) {
    return "Import warnings may affect counts";
  }
  return null;
}

/** Compare each weekday separately. A median would hide a change on just
 * Friday, and different Mondays can represent different holiday schedules. */
export async function compareGtfsSchedules(service: Pick<SupabaseClient, "from">, workspace: string,
  basis: GtfsAdoptionReview["basis"], signal: AbortSignal) {
  if (!basis.previousVersionId || basis.previousVersionId === basis.versionId) throw new Error(incomplete);
  const [current, proposed] = await Promise.all([
    loadVersion(service, workspace, basis.feedId, basis.previousVersionId, true, signal),
    loadVersion(service, workspace, basis.feedId, basis.versionId, false, signal),
  ]);
  const warning = limitation(current.meta) ?? limitation(proposed.meta);
  function reasonFor(a?: Route, b?: Route) {
    if (!a || !b) return "Unpaired route ID, direction or day";
    if (!a.representative_date || !b.representative_date) return "Missing service date";
    if (a.representative_date !== b.representative_date) return "Different service dates";
    if (a.route_type !== b.route_type || a.route_short_name !== b.route_short_name || a.route_long_name !== b.route_long_name) {
      return "Route name or type differs";
    }
    if (a.derivation_method !== b.derivation_method) return "Different counting methods";
    const key = routeDay(a.route_id, a.service_day);
    const left = current.members.get(key), right = proposed.members.get(key);
    if (!left || !right || left.size !== right.size || a.stops_served !== b.stops_served ||
      [...left].some(id => !right.has(id))) return "Stop IDs or stops served differ";
    return warning;
  }
  const keys = new Set([...current.routes.keys(), ...proposed.routes.keys()]);
  const lines = Array.from(keys, key => {
    const a = current.routes.get(key), b = proposed.routes.get(key), row = b ?? a!;
    const reason = reasonFor(a, b);
    return {
      routeId: row.route_id, name: row.route_short_name || row.route_long_name, direction: row.direction_id,
      day: row.service_day, current: measures(a), proposed: measures(b), reason,
      difference: !reason && a && b ? b.trips_per_day - a.trips_per_day : null,
    };
  });
  lines.sort((a, b) => (a.difference ?? Infinity) - (b.difference ?? Infinity) ||
    a.routeId.localeCompare(b.routeId) || (a.direction ?? -1) - (b.direction ?? -1) ||
    GTFS_SERVICE_DAY_NAMES.indexOf(a.day) - GTFS_SERVICE_DAY_NAMES.indexOf(b.day));
  const notes: string[] = [];
  for (const [label, version, count] of [
    ["current", current, basis.previousRouteCount], ["proposed", proposed, basis.routeCount],
  ] as const) {
    const missing = (count ?? 0) - new Set([...version.routes.values()].map(row => row.route_id)).size;
    if (missing > 0) notes.push(`${missing} ${label} ${missing === 1 ? "route has" : "routes have"} no daily count. Check the source feed.`);
  }
  if ([current, proposed].some(v => new Set([...v.routes.values()].map(row => row.service_day)).size < 7)) {
    notes.push("Only some days have counts. A holiday or limited schedule may not represent a typical week.");
  }
  if (warning) notes.push(warning + ". Check both source calendars and import warnings before comparing trips.");
  const window = (meta: Metadata) => ({ start: meta.service_start_date, end: meta.service_end_date });
  return { current: window(current.meta), proposed: window(proposed.meta), lines, notes, caveats: [...new Set([...current.caveats, ...proposed.caveats])] };
}
