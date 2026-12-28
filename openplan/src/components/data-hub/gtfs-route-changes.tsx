import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import type { RouteChanges } from "@/lib/gtfs/managed-progress";

type Line = RouteChanges["lines"][number];

function service(value: Line["before"]) {
  if (!value) return "No matching record";
  const { trips, span, peak, minimum, method } = value;
  return <div className="min-w-28">
    <strong>{trips} {trips === 1 ? "trip" : "trips"}</strong>
    <div>{span === null ? "Span unknown" : `${span} h span`}</div>
    <div>{peak === null ? "Peak headway unknown" : `${minimum ? "At least " : ""}${peak} min peak headway`}</div>
    {method !== "scheduled" && <div>{method === "mixed" ? "Timetable and frequency" : "Frequency based"}</div>}
  </div>;
}

const issues = {
  unpaired: "Unpaired route or direction",
  day: "Day missing from one schedule",
  calendar: "Limited or missing dates",
  definition: "Different mode or trip calculation",
};

const columns: DataTableColumn<Line>[] = [
  { id: "route", header: "Route", cell: line => <div className="min-w-24 [overflow-wrap:anywhere]">
    <strong>{line.name}</strong>{line.name !== line.routeId && <div>ID {line.routeId}</div>}
    <div>{line.direction === null ? "Direction not given" : `Direction ${line.direction === 0 ? "A" : "B"}`}</div>
    <div>{line.day}</div>
  </div> },
  { id: "change", header: "Daily trips", cell: line => {
    if (line.issue) return issues[line.issue];
    const change = line.after!.trips - line.before!.trips;
    return <strong>{change === 0 ? "No change" : `${Math.abs(change)} ${change < 0 ? "fewer" : "more"}`}</strong>;
  } },
  { id: "before", header: "In use", cell: line => service(line.before) },
  { id: "after", header: "Proposed", cell: line => service(line.after) },
];

export function RouteChangeReview({ changes }: { changes?: RouteChanges | null }) {
  if (!changes) return <p role="alert">Could not show the full comparison. Read the version again or check the source schedules before deciding.</p>;
  const { previous, proposed, lines } = changes;
  const paired = lines.filter(line => !line.issue);
  const separate = lines.filter(line => line.issue);
  const table = (rows: Line[], caption: string) => <DataTable rows={rows} columns={columns}
    getRowId={line => JSON.stringify([line.routeId, line.direction, line.day])}
    caption={caption} density="compact" className="max-h-96 [overflow-wrap:normal] print:max-h-none print:overflow-visible" />;
  return <section className="min-w-0 space-y-2" aria-label="Scheduled route changes">
    <h5 className="font-semibold">Scheduled route changes</h5>
    {[previous, proposed].map(schedule => <p key={schedule.versionId}>
      <strong>{schedule === previous ? "In use" : "Proposed"}</strong>{" "}
      {schedule.start ?? "Start unknown"} to {schedule.end ?? "end unknown"}.
      {schedule.dates && <> Busiest dates counted: {schedule.dates}.</>}
    </p>)}
    {(previous.limited || proposed.limited) && <p>A schedule covers less than a week or lacks dates. Check for holiday service before comparing trips.</p>}
    {lines.length === 0 && <p>No route counts are available. Check the service calendars and import again.</p>}
    {paired.length > 0 && <>
      <p>Weekday means Monday through Friday with the same figures each day. Check holiday exceptions and direction changes with the transit agency.</p>
      {table(paired, "Scheduled trips by route and direction")}
    </>}
    {separate.length > 0 && <>
      <h6 className="font-semibold">Routes and days without a comparison</h6>
      <p>Missing records and changed IDs alone cannot show whether service ended.</p>
      {table(separate, "Routes and days without a comparison")}
    </>}
  </section>;
}
