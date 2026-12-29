import { titleize } from "@/lib/ui/value-label";

export type CrashSeverityFilter = "all" | "fatal" | "severe_injury" | "injury";
export type CrashUserFilter = "all" | "pedestrian" | "bicycle" | "vru";

export type ActiveOverlayContext = {
  datasetId: string;
  datasetName: string;
  overlayMode: "coverage_footprint" | "thematic_overlay";
  geometryAttachment: string | null;
  thematicMetricKey: string | null;
  thematicMetricLabel: string | null;
  connectorLabel: string | null;
};

export type MapViewState = {
  tractMetric: "minority" | "poverty" | "income" | "disadvantaged";
  showTracts: boolean;
  showCrashes: boolean;
  crashSeverityFilter: CrashSeverityFilter;
  crashUserFilter: CrashUserFilter;
  activeDatasetOverlayId: string | null;
  activeOverlayContext?: ActiveOverlayContext | null;
};

export function formatCrashUserFilterLabel(value: CrashUserFilter | undefined): string {
  if (value === "vru") {
    return "Walking or biking";
  }
  if (value === "pedestrian") {
    return "Walking only";
  }
  if (value === "bicycle") {
    return "Biking only";
  }
  return "All users";
}

export function formatGeometryAttachmentLabel(value: string | null | undefined): string {
  if (value === "analysis_tracts") {
    return "Analysis tracts";
  }
  if (value === "analysis_corridor") {
    return "Analysis corridor";
  }
  if (value === "analysis_crash_points") {
    return "Analysis crash points";
  }
  if (!value || value === "none") {
    return "None";
  }
  return titleize(value);
}

export function formatOverlayModeLabel(value: ActiveOverlayContext["overlayMode"] | null | undefined): string {
  if (value === "thematic_overlay") {
    return "Thematic overlay";
  }
  if (value === "coverage_footprint") {
    return "Coverage footprint";
  }
  return "Unknown";
}

export function normalizeMapViewState(value: unknown): Partial<MapViewState> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const state: Partial<MapViewState> = {};

  if (["minority", "poverty", "income", "disadvantaged"].includes(String(record.tractMetric))) {
    state.tractMetric = record.tractMetric as MapViewState["tractMetric"];
  }

  if (typeof record.showTracts === "boolean") state.showTracts = record.showTracts;
  if (typeof record.showCrashes === "boolean") state.showCrashes = record.showCrashes;
  if (["all", "fatal", "severe_injury", "injury"].includes(String(record.crashSeverityFilter))) {
    state.crashSeverityFilter = record.crashSeverityFilter as CrashSeverityFilter;
  }
  if (["all", "pedestrian", "bicycle", "vru"].includes(String(record.crashUserFilter))) {
    state.crashUserFilter = record.crashUserFilter as CrashUserFilter;
  }
  if (record.activeDatasetOverlayId === null || typeof record.activeDatasetOverlayId === "string") {
    state.activeDatasetOverlayId = record.activeDatasetOverlayId as string | null;
  }

  if (
    record.activeOverlayContext &&
    typeof record.activeOverlayContext === "object" &&
    !Array.isArray(record.activeOverlayContext)
  ) {
    const overlay = record.activeOverlayContext as Record<string, unknown>;
    if (typeof overlay.datasetId === "string" && typeof overlay.datasetName === "string") {
      state.activeOverlayContext = {
        datasetId: overlay.datasetId,
        datasetName: overlay.datasetName,
        overlayMode: overlay.overlayMode === "thematic_overlay" ? "thematic_overlay" : "coverage_footprint",
        geometryAttachment: typeof overlay.geometryAttachment === "string" ? overlay.geometryAttachment : null,
        thematicMetricKey: typeof overlay.thematicMetricKey === "string" ? overlay.thematicMetricKey : null,
        thematicMetricLabel: typeof overlay.thematicMetricLabel === "string" ? overlay.thematicMetricLabel : null,
        connectorLabel: typeof overlay.connectorLabel === "string" ? overlay.connectorLabel : null,
      };
    }
  }

  return Object.keys(state).length > 0 ? state : null;
}

/** A setting the run never saved. Printing the usual default would state a setting nobody recorded. */
export const NOT_RECORDED = "Not recorded";

/**
 * Which dataset and measure an overlay showed. Two datasets can share a name,
 * so runs are compared on this and never on the label. A part the run did not
 * save is null; the coverage footprint has no measure and says so.
 */
export type OverlayIdentity = { dataset: string; measure: string | null };

function overlayIdentity(value: Partial<MapViewState>): OverlayIdentity | undefined {
  const context = value.activeOverlayContext;
  if (context) {
    const measure = context.overlayMode === "thematic_overlay" ? context.thematicMetricKey : "coverage_footprint";
    return { dataset: context.datasetId, measure };
  }
  return typeof value.activeDatasetOverlayId === "string" ? { dataset: value.activeDatasetOverlayId, measure: null } : undefined;
}

export function summarizeMapViewState(
  value: Partial<MapViewState> | null | undefined
): Array<{ label: string; value: string; overlay?: OverlayIdentity }> {
  if (!value) {
    return [];
  }

  const overlay = overlayIdentity(value);
  return [
    {
      label: "Tract theme",
      value: value.tractMetric ? titleize(value.tractMetric) : NOT_RECORDED,
    },
    {
      label: "Census tracts",
      value: value.showTracts === undefined ? NOT_RECORDED : value.showTracts ? "Visible" : "Hidden",
    },
    {
      label: "Crash layer",
      value: value.showCrashes === undefined ? NOT_RECORDED : value.showCrashes ? "Visible when available" : "Hidden",
    },
    {
      label: "Crash filter",
      value:
        value.crashSeverityFilter && value.crashUserFilter
          ? `${titleize(value.crashSeverityFilter)} · ${formatCrashUserFilterLabel(value.crashUserFilter)}`
          : NOT_RECORDED,
    },
    {
      label: "Project overlay",
      value:
        value.activeOverlayContext?.datasetName
          ? value.activeOverlayContext.overlayMode === "thematic_overlay"
            ? `${value.activeOverlayContext.datasetName} · ${value.activeOverlayContext.thematicMetricLabel || titleize(value.activeOverlayContext.thematicMetricKey)}`
            : value.activeOverlayContext.datasetName
          : typeof value.activeDatasetOverlayId === "string"
            ? "Selected"
            : value.activeDatasetOverlayId === undefined
              ? NOT_RECORDED
              : "None",
      ...(overlay ? { overlay } : {}),
    },
    ...(value.activeOverlayContext
      ? [
          {
            label: "Overlay mode",
            value: formatOverlayModeLabel(value.activeOverlayContext.overlayMode),
          },
          {
            label: "Overlay geometry",
            value: formatGeometryAttachmentLabel(value.activeOverlayContext.geometryAttachment),
          },
        ]
      : []),
  ];
}
