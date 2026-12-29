"use client";

import { useRef, useState } from "react";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { downloadText } from "@/lib/export/download";
import {
  ROUTE_FREQUENCY_DATES_LABEL,
  routeFrequencyDirection,
  routeFrequencyDirections,
  missingTripCount,
  ROUTE_FREQUENCY_NO_SERVICE,
  routeFrequencyDatesCounted,
  routeFrequencyMissingDays,
  routeFrequencyUncountedDays,
  ROUTE_FREQUENCY_NO_COUNT,
  routeFrequencyPeakHours,
  routeFrequencyRouteLabel,
  type RouteFrequencyDayGroup,
  type RouteFrequencyLine,
  type RouteFrequencyTable,
} from "@/lib/gtfs/route-frequency-table";

/**
 * The routes of the feed version in use: trips a day, peak headway and hours
 * with trips, by route, direction and day group. Read when opened, from
 * `/api/gtfs/feeds/[feedId]/routes`, which answers with the whole table or an
 * error and never with part of one. The file comes from the same route.
 */

type TableState =
  | { status: "closed" }
  | { status: "loading" }
  | { status: "failed"; message: string; hint: string | null }
  | { status: "ready"; table: RouteFrequencyTable; caveats: string[] };

type DownloadState =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "failed"; message: string; hint: string | null };

type ErrorBody = { error?: unknown; hint?: unknown } | null;

function failureFrom(body: ErrorBody, fallback: string): { message: string; hint: string | null } {
  return {
    message: typeof body?.error === "string" && body.error ? body.error : fallback,
    hint: typeof body?.hint === "string" && body.hint ? body.hint : null,
  };
}

function count(value: number): string {
  return value.toLocaleString("en-US");
}

function DayGroupCell({ group }: { group: RouteFrequencyDayGroup | undefined }) {
  if (!group || group.tripsPerDay === null) {
    return <span className="text-muted-foreground">{group ? missingTripCount(group) : "Count unavailable"}</span>;
  }
  const missing = routeFrequencyMissingDays(group);
  const uncounted = routeFrequencyUncountedDays(group);
  const peakHours = routeFrequencyPeakHours(group);
  // Several stored days make every figure a median, and the cell says so.
  const median = group.daysCounted > 1;
  return (
    <>
      <span className="block whitespace-nowrap font-medium tabular-nums">
        {median ? "Median " : ""}
        {count(group.tripsPerDay)} {group.tripsPerDay === 1 ? "trip" : "trips"}
      </span>
      {group.minTripsPerDay !== null && group.maxTripsPerDay !== null && group.minTripsPerDay !== group.maxTripsPerDay && (
        <span className="block whitespace-nowrap text-muted-foreground">
          {count(group.minTripsPerDay)} to {count(group.maxTripsPerDay)} by day
        </span>
      )}
      {missing && (
        <span className="block text-muted-foreground">
          {missing}: {ROUTE_FREQUENCY_NO_SERVICE.toLowerCase()}
        </span>
      )}
      {uncounted && (
        <span className="block text-muted-foreground">
          {uncounted}: {ROUTE_FREQUENCY_NO_COUNT}
        </span>
      )}
      {group.peakHeadwayMinutes !== null && (
        <span className="block whitespace-nowrap text-muted-foreground">
          {median ? "Median peak headway" : "Peak headway"} {group.peakHeadwayMinutes} min
          {group.peakHeadwayIsMinimum ? " or more" : ""}
        </span>
      )}
      {group.minPeakHeadwayMinutes != null &&
        group.maxPeakHeadwayMinutes != null &&
        group.minPeakHeadwayMinutes !== group.maxPeakHeadwayMinutes && (
          <span className="block whitespace-nowrap text-muted-foreground">
            {group.minPeakHeadwayMinutes} to {group.maxPeakHeadwayMinutes} min
            {group.maxPeakHeadwayIsMinimum ? " or more" : ""} by day
          </span>
        )}
      {peakHours && (
        <span className="block whitespace-nowrap text-muted-foreground">
          {group.peakHours.length === 1 ? "Busiest hour" : "Busiest hours"} {peakHours}
        </span>
      )}
      {group.hoursWithService !== null && (
        <span className="block whitespace-nowrap text-muted-foreground">
          Trips in {group.hoursWithService}
          {group.spanHours !== null ? ` of ${group.spanHours}` : ""} hours{median ? " (median)" : ""}
        </span>
      )}
    </>
  );
}

export function GtfsRouteFrequency({
  workspaceId,
  feedId,
  feedName,
}: {
  workspaceId: string;
  feedId: string;
  feedName: string;
}) {
  const [state, setState] = useState<TableState>({ status: "closed" });
  const [download, setDownload] = useState<DownloadState>({ status: "idle" });

  // Hiding the routes, or asking again, makes any answer still on its way a
  // late one. A late answer changes nothing on screen: the panel stays closed
  // and an old refusal is not shown beside a newer table.
  const tableRequest = useRef(0);
  const downloadRequest = useRef(0);

  const address = `/api/gtfs/feeds/${encodeURIComponent(feedId)}/routes?workspaceId=${encodeURIComponent(workspaceId)}`;

  async function load(): Promise<void> {
    const request = ++tableRequest.current;
    setState({ status: "loading" });
    try {
      const response = await fetch(address);
      const body = (await response.json().catch(() => null)) as
        | (ErrorBody & { groups?: unknown; datesCounted?: unknown; lines?: unknown; caveats?: unknown })
        | null;
      if (request !== tableRequest.current) return;
      if (!response.ok || !body || !Array.isArray(body.groups) || !Array.isArray(body.lines)) {
        setState({ status: "failed", ...failureFrom(body, `The routes could not be read (${response.status}).`) });
        return;
      }
      setState({
        status: "ready",
        table: {
          groups: body.groups,
          datesCounted: Array.isArray(body.datesCounted) ? body.datesCounted : [],
          lines: body.lines,
        } as RouteFrequencyTable,
        caveats: Array.isArray(body.caveats) ? (body.caveats as string[]) : [],
      });
    } catch {
      if (request !== tableRequest.current) return;
      setState({ status: "failed", message: "The routes could not be read.", hint: "Check the connection, then try again." });
    }
  }

  /**
   * Fetch the file first, so a refusal is shown here and nothing short is
   * saved. A file that was asked for is still saved if the routes were hidden
   * while it was made; only what the screen says about it is dropped.
   */
  async function downloadCsv(): Promise<void> {
    const request = ++downloadRequest.current;
    const current = () => request === downloadRequest.current;
    setDownload({ status: "pending" });
    try {
      const response = await fetch(`${address}&format=csv`);
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as ErrorBody;
        if (!current()) return;
        setDownload({ status: "failed", ...failureFrom(body, `The file could not be made (${response.status}).`) });
        return;
      }
      const named = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "");
      downloadText(await response.text(), named?.[1] ?? "openplan-route-frequency.csv", "text/csv;charset=utf-8");
      if (current()) setDownload({ status: "idle" });
    } catch {
      if (!current()) return;
      setDownload({ status: "failed", message: "The file could not be downloaded.", hint: "Check the connection, then try again." });
    }
  }

  const open = state.status !== "closed";
  const datesCounted = state.status === "ready" ? routeFrequencyDatesCounted(state.table) : "";

  const columns: DataTableColumn<RouteFrequencyLine>[] =
    state.status === "ready"
      ? [
          {
            id: "route",
            header: "Route",
            cell: (line) => {
              const label = routeFrequencyRouteLabel(line);
              const longName = (line.longName ?? "").trim();
              // Wide enough to read beside the day columns on a phone, and a
              // long name still breaks inside it.
              return (
                <div className="min-w-[8rem] break-words">
                  <span className="block font-medium">{label}</span>
                  {longName && longName !== label && <span className="block text-muted-foreground">{longName}</span>}
                </div>
              );
            },
          },
          ...(routeFrequencyDirections(state.table.lines) ? [{
            id: "direction",
            header: "Direction",
            cell: routeFrequencyDirection,
          }] : []),
          ...state.table.groups.map(
            (group, index): DataTableColumn<RouteFrequencyLine> => ({
              id: group.key,
              header: group.label,
              cell: (line) => <DayGroupCell group={line.groups[index]} />,
            })
          ),
          {
            id: "stops",
            header: "Most stops in a day",
            align: "right",
            cell: (line) => (line.stopsServed === null ? "Not recorded" : count(line.stopsServed)),
          },
        ]
      : [];

  return (
    <div className="mt-2 text-sm">
      <button
        type="button"
        className="module-inline-item"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            tableRequest.current += 1;
            downloadRequest.current += 1;
            setState({ status: "closed" });
            setDownload({ status: "idle" });
          } else {
            void load();
          }
        }}
      >
        {open ? "Hide routes" : "Show routes"}
      </button>

      {open && (
        <div className="mt-2" data-testid={`gtfs-feed-routes-${feedId}`}>
          {state.status === "loading" && (
            <p role="status" className="text-muted-foreground">
              Reading routes…
            </p>
          )}

          {state.status === "failed" && (
            <div role="alert" className="module-note">
              <p className="font-semibold">{state.message}</p>
              {state.hint && <p className="mt-1 text-muted-foreground">{state.hint}</p>}
              <button type="button" className="module-inline-item mt-2" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}

          {state.status === "ready" && state.table.lines.length === 0 && (
            <p className="text-muted-foreground">No routes are stored for the version in use.</p>
          )}

          {state.status === "ready" && state.table.lines.length > 0 && (
            <>
              <DataTable
                columns={columns}
                rows={state.table.lines}
                getRowId={(line) => line.key}
                caption={`Route frequency, ${feedName}`}
                density="compact"
                // The panel around this lets text break anywhere, which would
                // shrink a column to one letter a line. Cells wrap at words.
                className="[overflow-wrap:normal]"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="module-inline-item"
                  disabled={download.status === "pending"}
                  onClick={() => void downloadCsv()}
                >
                  {download.status === "pending" ? "Preparing the file…" : "Download (CSV)"}
                </button>
                {download.status === "failed" && (
                  <p role="alert" className="text-amber-700 dark:text-amber-300">
                    <span className="block font-semibold">{download.message}</span>
                    {download.hint && <span className="block">{download.hint}</span>}
                  </p>
                )}
              </div>
              {datesCounted && (
                <p className="mt-2 text-muted-foreground">
                  {ROUTE_FREQUENCY_DATES_LABEL}: {datesCounted}
                </p>
              )}
              {state.caveats.length > 0 && (
                <details className="mt-2 text-muted-foreground">
                  <summary className="cursor-pointer">Limits of these figures ({state.caveats.length})</summary>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {state.caveats.map((caveat) => (
                      <li key={caveat}>{caveat}</li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
