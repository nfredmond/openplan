"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadText } from "@/lib/export/download";
import type { StudyAreaBbox } from "@/lib/models/study-area";
import { crashFilterSearchParams, type CrashFilterSelection } from "@/lib/safety/crash-filters";
import type { CrashPeriodResult } from "@/lib/safety/crash-periods";

const fields = [
  ["beforeStart", "Before start"], ["beforeEnd", "Before end"],
  ["afterStart", "After start"], ["afterEnd", "After end"],
] as const;

function rate(value: number) {
  return value.toLocaleString("en-US") + " crashes per year";
}

export function CrashPeriodReview({ workspaceId, projectId, ingestId, bbox, filters }: {
  workspaceId: string;
  projectId: string | null;
  ingestId: string;
  bbox: StudyAreaBbox;
  filters: CrashFilterSelection;
}) {
  const [dates, setDates] = useState({ beforeStart: "", beforeEnd: "", afterStart: "", afterEnd: "" });
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<{ request: string; error?: string; data?: CrashPeriodResult }>();
  const params = new URLSearchParams({ workspaceId, ingestId, format: "periods", ...dates });
  if (projectId) params.set("projectId", projectId);
  for (const [key, value] of Object.entries(bbox)) params.set(key, String(value));
  for (const [key, value] of crashFilterSearchParams(filters)) {
    if (key !== "yearFrom" && key !== "yearTo") params.set(key, value);
  }
  const request = params.toString();
  const current = answer?.request === request ? answer : null;
  const result = current?.data;

  async function compare() {
    setPending(true);
    setAnswer(undefined);
    try {
      const response = await fetch("/api/safety/crashes/export?" + request, { cache: "no-store" });
      const body = await response.json();
      if (response.ok && typeof body?.csv === "string" && Array.isArray(body.filters)) setAnswer({ request, data: body });
      else setAnswer({ request, error: body?.error || "Could not read crash records. Try again." });
    } catch {
      setAnswer({ request, error: "Could not read crash records. Try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="min-w-0 border-t pt-2 text-xs">
      <summary className="cursor-pointer font-medium">Before and after construction</summary>
      <p className="my-2">Choose dates outside construction. Both periods use this saved area and all map filters except years.</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2">
        {fields.map(([key, label]) => (
          <label key={key} className="min-w-0">{label}
            <Input type="date" className="min-w-0 px-1" value={dates[key]} required
              onChange={event => setDates({ ...dates, [key]: event.target.value })} />
          </label>
        ))}
      </div>
      <Button type="button" size="sm" className="my-2" disabled={pending || fields.some(([key]) => !dates[key])}
        onClick={compare}>{pending ? "Reading crashes…" : "Compare crash records"}</Button>
      {current?.error && <p role="alert" className="text-destructive">{current.error}</p>}
      {result && (
        <div role="status" className="space-y-1 [overflow-wrap:anywhere]">
          <p>Mapped crashes · {result.source} · {result.area}</p>
          <p>Construction dates omitted · {result.omitted}</p>
          <p>Before · {result.before ?? "Withheld"} {result.beforeRate !== null && "(" + rate(result.beforeRate) + ")"} · Years checked · {result.beforeYears}</p>
          <p>After · {result.after ?? "Withheld"} {result.afterRate !== null && "(" + rate(result.afterRate) + ")"} · Years checked · {result.afterYears}</p>
          <p className="font-medium">{result.reason ? "Difference withheld. " + result.reason :
            "After minus before · " + (result.annual && result.difference !== null ? rate(result.difference) : result.difference + (Math.abs(result.difference ?? 0) === 1 ? " crash" : " crashes"))}</p>
          {result.cutoffNote && <p>{result.cutoffNote}</p>}
          <p>{result.caution}</p>
          <p className="text-muted-foreground">{result.note}</p>
          <details><summary className="cursor-pointer">Filters for both periods</summary>
            {result.filters.map(line => <p key={line}>{line}</p>)}
          </details>
          <Button type="button" variant="outline" size="sm" onClick={() =>
            downloadText(result.csv, "openplan-crash-periods.csv", "text/csv;charset=utf-8")
          }>Comparison table (CSV)</Button>
        </div>
      )}
    </details>
  );
}
