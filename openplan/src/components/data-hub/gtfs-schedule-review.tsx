"use client";

import { useState } from "react";
import type { GtfsClientController } from "@/lib/gtfs/managed-client-controller";
import type { GtfsAdoptionReview } from "@/lib/gtfs/managed-human-command";
import type { GtfsScheduleComparison } from "@/lib/gtfs/managed-progress";
import { formatServiceDaySeconds } from "@/lib/gtfs/service-day-groups";
import { Button } from "@/components/ui/button";

type Line = GtfsScheduleComparison["lines"][number];

function span(seconds: number | null) {
  if (seconds === null) return "unavailable";
  const remainder = seconds % 60;
  return `${Math.floor(seconds / 3600)} h ${Math.floor(seconds / 60) % 60} min` + (remainder ? ` ${remainder} s` : "");
}

function Figures({ label, values }: { label: string; values: Line["current"] }) {
  return <div className="min-w-0">
    <p className="font-medium">{label}</p>
    {!values ? <p>No matching count</p> : <>
      <p>{values.date ?? "Date unavailable"}</p>
      <p>{values.trips} {values.trips === 1 ? "trip" : "trips"}{values.frequency > 0 && ` (${values.frequency} from frequencies)`}</p>
      <p>Span {span(values.span)}</p>
      <p>Peak headway {values.peak === null ? "unavailable" :
        `${Math.round(values.peak / 6) / 10} min${values.minimum ? " or more" : ""}`}</p>
      {values.hour !== null && <p>Busiest hour {formatServiceDaySeconds(values.hour * 3600)}</p>}
    </>}
  </div>;
}

function change(line: Line) {
  if (line.difference === null) return "Not comparable. " + line.reason;
  if (line.difference === 0) return "Same trip count";
  const count = Math.abs(line.difference);
  return `${count} ${line.difference < 0 ? "fewer" : "more"} ${count === 1 ? "trip" : "trips"}`;
}

function dates(window: GtfsScheduleComparison["current"]) {
  return window.start && window.end ? `${window.start} to ${window.end}` : "Dates unavailable";
}

function Results({ result }: { result: GtfsScheduleComparison }) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(25);
  const fewer = result.lines.filter(row => row.difference !== null && row.difference < 0);
  const unpaired = result.lines.filter(row => row.difference === null);
  const selected = filter === "fewer" ? fewer : filter === "unpaired" ? unpaired : result.lines;
  const query = search.trim().toLowerCase();
  const rows = query ? selected.filter(row =>
    row.routeId.toLowerCase().includes(query) || row.name?.toLowerCase().includes(query)) : selected;
  return <>
    <p>In use · {dates(result.current)}<br />Proposed · {dates(result.proposed)}</p>
    <p>Each row covers one route, direction and service date. Only matching dates and IDs count toward a difference.</p>
    {result.notes.map(note => <p className="font-medium" key={note}>{note}</p>)}
    {unpaired.length > 0 && <p role="status">{unpaired.length === result.lines.length
      ? "No comparable rows. Check the dates, IDs and counting methods in both feeds."
      : `${unpaired.length} ${unpaired.length === 1 ? "row" : "rows"} cannot be compared. Check for renumbered routes or stops.`}</p>}
    <details className="text-muted-foreground">
      <summary className="cursor-pointer">How to read these figures</summary>
      <p>Span runs from the first to the last departure. Hours after midnight stay on the original service day.
        Hours use each schedule as published. OpenPlan cannot verify time zones or match stops by direction.</p>
      <ul className="list-disc space-y-1 pl-5">{result.caveats.map(text => <li key={text}>{text}</li>)}</ul>
    </details>
    <label className="block print:hidden">Show rows
      <select className="mt-1 block w-full rounded-md border border-border bg-background p-2"
        value={filter} onChange={e => { setFilter(e.target.value); setLimit(25); }}>
        <option value="all">All ({result.lines.length})</option>
        {fewer.length > 0 && <option value="fewer">Fewer trips ({fewer.length})</option>}
        {unpaired.length > 0 && <option value="unpaired">Not comparable ({unpaired.length})</option>}
      </select>
    </label>
    <label className="block print:hidden">Route name or ID
      <input type="search" className="mt-1 block w-full min-w-0 rounded-md border border-border bg-background p-2"
        value={search} onChange={e => { setSearch(e.target.value); setLimit(25); }} />
    </label>
    <p role="status">{rows.length ? `Showing ${Math.min(limit, rows.length)} of ${rows.length} ${rows.length === 1 ? "row" : "rows"}` :
      "No matching routes. Try another name or ID."}</p>
    <ul className="divide-y divide-border">{rows.slice(0, limit).map(line =>
      <li key={JSON.stringify([line.routeId, line.direction, line.day])} className="break-inside-avoid space-y-1 py-3">
        <p className="font-semibold">Route {line.name && line.name !== line.routeId ? `${line.name} (ID ${line.routeId})` : line.routeId}
          {" · "}Direction {line.direction ?? "not given"}{" · "}{line.day[0].toUpperCase() + line.day.slice(1)}</p>
        <p className="font-medium">{change(line)}</p>
        <div className="grid gap-2 sm:grid-cols-2 print:grid-cols-2">
          <Figures label="In use" values={line.current} />
          <Figures label="Proposed" values={line.proposed} />
        </div>
      </li>
    )}</ul>
    {limit < rows.length && <Button type="button" variant="outline" className="print:hidden"
      onClick={() => setLimit(limit + 25)}>Show more rows</Button>}
  </>;
}

export function GtfsScheduleReview({ controller, review }: { controller: GtfsClientController; review: GtfsAdoptionReview }) {
  const [result, setResult] = useState<GtfsScheduleComparison | "loading" | "error" | null>(null);
  return <section aria-label="Route changes" className="min-w-0 space-y-2 rounded-md border border-border p-3 [overflow-wrap:anywhere]">
    <h5 className="font-semibold">Route changes</h5>
    {!review.basis.previousVersionId ? <p>There is no schedule in use to compare. Review the first version before adopting it.</p>
      : result && typeof result === "object" ? <Results result={result} /> : <>
        <Button type="button" variant="outline" size="sm" className="h-auto max-w-full whitespace-normal" disabled={result === "loading"} onClick={() => {
          setResult("loading");
          void controller.compare(review).then(setResult).catch(() => setResult("error"));
        }}>{result === "loading" ? "Comparing routes…" : "Compare route schedules"}</Button>
        {result === "error" && <p role="alert">Could not compare the full schedules. Read the version again and retry.</p>}
      </>}
  </section>;
}
