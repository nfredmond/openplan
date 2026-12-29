import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import type { RouteChangeResult, RouteChanges } from "@/lib/gtfs/managed-progress";

type Line = RouteChanges["lines"][number];

function service(value: Line["before"]) {
  if (!value) return "Not in this schedule";
  const { trips, frequency, span, peak, minimum, method } = value;
  if (trips === 0) return "No trips counted";
  return <div className="min-w-28">
    <strong>{trips} {trips === 1 ? "trip" : "trips"}</strong>
    <div>{span === null ? "Span unknown" : `${span} h span`}</div>
    <div>{peak === null ? "Peak headway unknown" : `${minimum ? "At least " : ""}${peak} min peak headway`}</div>
    {method !== "scheduled" && <div>{method === "mixed" ? `${frequency} of ${trips} frequency based` : "Frequency based"}</div>}
  </div>;
}

const issues = {
  unpaired: "In only one schedule",
  day: "No trips found on this day in one schedule",
  calendar: "Limited or missing dates",
  definition: "Different mode or trip calculation",
};

const difference = (line: Line) => line.after!.trips - line.before!.trips;

const columns: DataTableColumn<Line>[] = [
  { id: "route", header: "Route", cell: line => <div className="min-w-24 [overflow-wrap:anywhere]">
    <strong>{line.name}</strong>{line.name !== line.routeId && <div>ID {line.routeId}</div>}
    {line.nameInUse && <div>In use as {line.nameInUse}</div>}
    <div>{line.direction === null ? "Direction not given" : `Direction ${line.direction}`}</div>
    <div>{line.day}</div>
  </div> },
  { id: "change", header: "Daily trips", cell: line => {
    if (line.issue) return issues[line.issue];
    const change = difference(line), was = line.before!.stops, now = line.after!.stops;
    return <>
      <strong>{change === 0 ? "Same on the dates counted" : `${Math.abs(change)} ${change < 0 ? "fewer" : "more"}`}</strong>
      {was !== now && <div>Stops served: {was ?? "unknown"} to {now ?? "unknown"}</div>}
    </>;
  } },
  { id: "before", header: "In use", cell: line => service(line.before) },
  { id: "after", header: "Proposed", cell: line => service(line.after) },
];

function RouteTable({ rows, caption }: { rows: Line[]; caption: string }) {
  const [limit, setLimit] = useState(100);
  return <>
    <DataTable rows={rows.slice(0, limit)} columns={columns}
      getRowId={line => JSON.stringify([line.routeId, line.direction, line.day])}
      caption={caption} density="compact" className="max-h-96 [overflow-wrap:normal] [&_th]:sticky [&_th]:top-0 [&_th]:bg-card print:max-h-none print:overflow-visible print:[&_th]:static" />
    {limit < rows.length && <div className="flex flex-wrap items-center gap-2">
      <p role="status">Showing {limit} of {rows.length} rows</p>
      <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => setLimit(limit + 100)}>Show more rows</Button>
    </div>}
  </>;
}

export function RouteChangeReview({ changes }: { changes?: RouteChangeResult }) {
  const [search, setSearch] = useState("");
  const [fewerOnly, setFewerOnly] = useState(false);
  if (changes === "too_large") return <p role="alert">These schedules are too large to compare here. Check the source schedules before deciding.</p>;
  if (!changes) return <p role="alert">Could not show the full comparison. Read the version again or check the source schedules before deciding.</p>;
  const { previous, proposed, sameDates, lines } = changes;
  const query = search.trim().toLowerCase();
  const found = lines.filter(({ routeId, name, nameInUse }) =>
    [routeId, name, nameInUse].some(text => text?.toLowerCase().includes(query)));
  const paired = found.filter(line => !line.issue && (!fewerOnly || difference(line) < 0));
  const separate = found.filter(line => line.issue);
  return <section className="min-w-0 space-y-2" aria-label="Scheduled route changes">
    <h5 className="font-semibold">Scheduled route changes</h5>
    {[previous, proposed].map(schedule => <p key={schedule.versionId}>
      <strong>{schedule === previous ? "In use" : "Proposed"}</strong>{" "}
      {schedule.start ?? "Start unknown"} to {schedule.end ?? "end unknown"}.
      {schedule.dates && <> Busiest dates counted: {schedule.dates}.</>}
      {schedule.warned && <> Import warnings may affect these counts.</>}
    </p>)}
    {(previous.limited || proposed.limited) && <p>A schedule covers less than a week or lacks dates. Check for holiday service before comparing trips.</p>}
    {lines.length === 0 && <p>No route counts are available. Check the service calendars and import again.</p>}
    {lines.length > 0 && <>
      <p>Trips are counted on each schedule&apos;s busiest date for the day. That date can be a holiday or special event. A change on any other date does not show here.</p>
      {lines.some(line => !line.issue) && <p>{sameDates ? `Counted on the same date in both schedules: ${sameDates}.` : "No day was counted on the same date in both schedules."}</p>}
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <label className="min-w-0 flex-1 basis-56">Route name or ID
          <Input type="search" className="mt-1" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {lines.some(line => !line.issue && difference(line) < 0) && <label className="flex min-h-11 items-center gap-2">
          <input data-nothing-to-save type="checkbox" checked={fewerOnly} onChange={event => setFewerOnly(event.target.checked)} />Fewer trips only
        </label>}
      </div>
      {paired.length + separate.length === 0 && <p role="status">No matching routes. Try another name or ID.</p>}
    </>}
    {paired.length > 0 && <RouteTable rows={paired} caption="Scheduled trips by route and direction" />}
    {separate.length > 0 && <>
      <h6 className="font-semibold">Routes and days without a comparison</h6>
      <p>These rows do not show that service ended. A route or direction may have a new ID. Check with the transit agency.</p>
      <RouteTable rows={separate} caption="Routes and days without a comparison" />
    </>}
  </section>;
}
