import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPage, type PagedReadPage } from "@/lib/supabase/paged-read";
import {
  GTFS_ROUTE_FREQUENCY_COLUMNS,
  GTFS_ROUTE_FREQUENCY_ORDER,
  routeServiceDayKey,
  type RouteServiceDayRow,
} from "./route-frequency-table";

type RouteDay = RouteServiceDayRow & { derivation_method?: string; route_type?: number | null; frequency_trips?: number };

/** Call only after authorizing this exact version. Check the count against its import. */
export async function readRouteDays(
  client: SupabaseClient, workspaceId: string, versionId: string, includeBasis = false
) {
  const columns = includeBasis ? GTFS_ROUTE_FREQUENCY_COLUMNS + ", derivation_method, route_type, frequency_trips" : GTFS_ROUTE_FREQUENCY_COLUMNS;
  const read = await readEveryPage<RouteDay>((from, to) => {
    let page = client.from("gtfs_route_service_levels").select(columns)
      .eq("feed_version_id", versionId).eq("workspace_id", workspaceId);
    for (const column of GTFS_ROUTE_FREQUENCY_ORDER) page = page.order(column, { ascending: true });
    return page.range(from, to) as unknown as PromiseLike<PagedReadPage<RouteDay>>;
  }, { pageSize: 1000 });
  return { ...read, distinct: new Set(read.rows.map(routeServiceDayKey)).size };
}
