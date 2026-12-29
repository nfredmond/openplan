"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import {
  buildCrashExportCsv,
  buildCrashExportGeoJson,
  crashExportFilename,
  type CrashExportFormat,
} from "@/lib/safety/crash-export";
import { buildCrashHistoryCsv, crashHistoryRefusal } from "@/lib/safety/crash-history-table";
import { readCrashStudyAreaCoverage } from "@/lib/safety/crash-study-area";
import { downloadText } from "@/lib/export/download";
import { crashFilterSearchParams, type CrashFilterSelection } from "@/lib/safety/crash-filters";
import {
  SAFETY_CRASH_DATA_CAVEAT,
  SAFETY_LIVE_READ_CAVEAT,
  SAFETY_SCREENING_CAVEAT,
  SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT,
} from "@/lib/safety/caveats";
import type { SafetyCrashFeature, SafetyLiveCrashRead } from "@/lib/safety/client-types";

const FORMAT_LABELS: Record<CrashExportFormat, string> = {
  csv: "Download CSV",
  geojson: "Download GeoJSON",
  history: "Crash history table (CSV)",
};

const DOWNLOAD_FAILED = "The file could not be downloaded. Try again.";

/**
 * Download the collisions on screen — CSV for a spreadsheet, GeoJSON for GIS —
 * or the year-by-severity table made from them.
 *
 * TWO LANES, ONE FILE FORMAT, and the split is the whole reason this component
 * is not just a link.
 *
 *   STORED collisions live in Postgres, and the map draws at most a couple of
 *   thousand of them. Exporting what is drawn would be a truncated slice with
 *   nothing saying so, so this hands the query to `/api/safety/crashes/export`,
 *   which pages the whole matching set and writes matched-versus-exported into
 *   the file's header.
 *
 *   A LIVE READ never touched Postgres — it is held in this browser tab for this
 *   visit only — so no server route can page it. Those features are written to a
 *   file here, in the browser, through the SAME builder the route uses. That is
 *   the point of `crash-export.ts` being pure: the two lanes cannot end up with
 *   different columns, a different header, or a different escaping.
 *
 * The live file carries `SAFETY_LIVE_READ_CAVEAT`, because a file outlives the
 * tab it came from and nothing in it would otherwise say that the records were
 * never saved and cannot be reproduced from OpenPlan later.
 */
export function CrashExportButton({
  workspaceId,
  projectId,
  ingestId,
  bbox,
  filters,
  studyAreaLabel,
  liveFeatures,
  liveRead,
  disabledReason,
}: {
  workspaceId: string;
  /** Narrow the export to one project's acquisitions, when the workbench is scoped to one. */
  projectId: string | null;
  ingestId?: string | null;
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number } | null;
  filters: CrashFilterSelection;
  studyAreaLabel: string | null;
  /**
   * The live-read features currently on screen, or null when the workbench is
   * showing stored collisions. Non-null switches this control to the in-browser
   * lane described above.
   */
  liveFeatures: readonly SafetyCrashFeature[] | null;
  /** The live read those features came from: its source and what it covers. */
  liveRead: SafetyLiveCrashRead | null;
  /** Why the control is unavailable, stated rather than left as a greyed-out mystery. */
  disabledReason: string | null;
}) {
  const [downloading, setDownloading] = useState<CrashExportFormat | null>(null);
  // Kept with the request it was about, so changing the filters, area or data clears it.
  const request = JSON.stringify([filters, bbox, projectId, ingestId ?? null, liveRead?.retrievedAt ?? null]);
  const [failure, setFailure] = useState<{ message: string; request: string } | null>(null);
  const fail = (message: string) => setFailure({ message, request });

  function downloadLive(format: CrashExportFormat) {
    if (!liveFeatures) return;
    const generatedAt = new Date().toISOString();
    const input = {
      features: liveFeatures,
      selection: filters,
      provenance: {
        lane: "live" as const,
        sourceLabel: liveRead?.sourceLabel ?? null,
        attribution: liveRead?.attribution ?? null,
        ingestId: null,
        // The live lane exports exactly the features it holds, so matched and
        // exported are the same number and the header says nothing misleading
        // about a remainder that does not exist.
        matchedCount: liveFeatures.length,
        studyAreaLabel,
        boundingBox: bbox,
      },
      caveats: [
        SAFETY_CRASH_DATA_CAVEAT,
        SAFETY_LIVE_READ_CAVEAT,
        ...(liveFeatures.some((feature) => feature.properties.severity === "unknown")
          ? [SAFETY_UNCLASSIFIED_SEVERITY_CAVEAT]
          : []),
        SAFETY_SCREENING_CAVEAT,
      ],
      generatedAt,
    };

    if (format === "history") {
      if (!liveRead) return;
      const refusal = crashHistoryRefusal({
        truncated: liveRead.truncated,
        matchedCount: liveFeatures.length,
        readCount: liveFeatures.length,
        unusableCount: 0,
        limit: null,
      });
      if (refusal) {
        fail(refusal);
        return;
      }
      const table = buildCrashHistoryCsv({
        ...input,
        sourceId: liveRead.sourceId ?? null,
        severityCompleteness: liveRead.severityCompleteness,
        studyArea: liveRead.studyArea ?? readCrashStudyAreaCoverage(null),
        yearsRequested: liveRead.yearsRequested,
        // A live read joins no person records.
        involvementBasis: null,
        reportedCount: liveRead.crashCount,
        geocodedCount: liveRead.geocodedCount,
        publishedThrough: liveRead.publishedThrough ?? null,
        publishedThroughProvenance: liveRead.publishedThroughProvenance ?? null,
      });
      downloadText(table, crashExportFilename(format, generatedAt), "text/csv;charset=utf-8");
      return;
    }

    const body = format === "csv" ? buildCrashExportCsv(input) : buildCrashExportGeoJson(input);
    const blob = new Blob([body], {
      type: format === "csv" ? "text/csv;charset=utf-8" : "application/geo+json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = crashExportFilename(format, generatedAt);
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function downloadStored(format: CrashExportFormat) {
    if (!bbox) return;
    const params = new URLSearchParams({
      workspaceId,
      minLon: String(bbox.minLon),
      minLat: String(bbox.minLat),
      maxLon: String(bbox.maxLon),
      maxLat: String(bbox.maxLat),
      format,
    });
    if (projectId) params.set("projectId", projectId);
    if (ingestId) params.set("ingestId", ingestId);
    if (studyAreaLabel) params.set("studyArea", studyAreaLabel);
    // Serialized from the same declaration the route parses back, so the file's
    // stated filters and the query that produced it cannot diverge.
    for (const [key, value] of crashFilterSearchParams(filters)) params.set(key, value);
    const href = `/api/safety/crashes/export?${params.toString()}`;
    if (format === "history") {
      // Fetched rather than navigated to: a refused table has to say why here,
      // not replace the page with the refusal.
      const response = await fetch(href, { cache: "no-store" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        fail(typeof body?.error === "string" ? body.error : DOWNLOAD_FAILED);
        return;
      }
      downloadText(
        await response.text(),
        crashExportFilename(format, new Date().toISOString()),
        "text/csv;charset=utf-8"
      );
      return;
    }
    // This endpoint returns a file attachment, so it needs a browser download rather than Next.js page routing.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = href;
  }

  async function download(format: CrashExportFormat) {
    setFailure(null);
    setDownloading(format);
    try {
      if (liveFeatures) downloadLive(format);
      else await downloadStored(format);
    } catch {
      fail(DOWNLOAD_FAILED);
    } finally {
      setDownloading(null);
    }
  }

  const unavailable = disabledReason ?? (bbox ? null : "Choose a study area and retrieve crashes first.");

  return (
    <div className="flex flex-wrap items-center gap-2">
      {(["csv", "geojson", "history"] as const).map((format) => (
        <button
          key={format}
          type="button"
          onClick={() => download(format)}
          disabled={Boolean(unavailable) || downloading !== null}
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs disabled:opacity-50"
        >
          {downloading === format ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          {FORMAT_LABELS[format]}
        </button>
      ))}
      {failure && failure.request === request ? (
        <p role="alert" className="w-full text-xs text-destructive">{failure.message}</p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {unavailable ??
          (liveFeatures
            ? "Exports the collisions on screen from this live read. The file states your filters and says the records were never saved into this workspace."
            : "Exports every collision matching your filters in this extent, not just the ones drawn. The file states your filters, its source, and what it does not cover.")}
      </p>
    </div>
  );
}
