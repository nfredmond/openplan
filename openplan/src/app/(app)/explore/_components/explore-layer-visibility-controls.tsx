"use client";

import { StatusBadge } from "@/components/ui/status-badge";
import type { TractMetric } from "./_types";

type Props = {
  mapReady: boolean;
  mapUnavailable?: boolean;
  showPolygonFill: boolean;
  onTogglePolygonFill: () => void;
  showTracts: boolean;
  onToggleTracts: () => void;
  showCrashes: boolean;
  onToggleCrashes: () => void;
  crashPointLayerAvailable: boolean;
  tractMetric: TractMetric;
  onChangeTractMetric: (value: TractMetric) => void;
};

export function ExploreLayerVisibilityControls({
  mapReady,
  mapUnavailable = false,
  showPolygonFill,
  onTogglePolygonFill,
  showTracts,
  onToggleTracts,
  showCrashes,
  onToggleCrashes,
  crashPointLayerAvailable,
  tractMetric,
  onChangeTractMetric,
}: Props) {
  const fillVisible = mapReady && showPolygonFill;
  const tractsVisible = mapReady && showTracts;
  const crashesVisible = mapReady && showCrashes && crashPointLayerAvailable;
  return (
    <section className="analysis-studio-surface">
      <div className="analysis-studio-header">
        <div className="analysis-studio-heading">
          <h2 className="analysis-studio-title">Map layers</h2>
        </div>
        <StatusBadge tone={mapReady ? "success" : "neutral"}>{mapReady ? "Ready" : mapUnavailable ? "Unavailable" : "Loading"}</StatusBadge>
      </div>
      <div className="analysis-studio-body">
        <div className="analysis-sidepanel-stack">
          <button
            type="button"
            disabled={!mapReady}
            onClick={onTogglePolygonFill}
            className={["analysis-sidepanel-row is-interactive", fillVisible ? "is-active" : "is-muted"].join(" ")}
          >
            <div className="analysis-sidepanel-head">
              <p className="analysis-sidepanel-title">Corridor fill</p>
              <StatusBadge tone={fillVisible ? "success" : "neutral"}>{fillVisible ? "Visible" : "Hidden"}</StatusBadge>
            </div>
          </button>
          <button
            type="button"
            disabled={!mapReady}
            onClick={onToggleTracts}
            className={["analysis-sidepanel-row is-interactive", tractsVisible ? "is-active" : "is-muted"].join(" ")}
          >
            <div className="analysis-sidepanel-head">
              <p className="analysis-sidepanel-title">Census tracts</p>
              <StatusBadge tone={tractsVisible ? "success" : "neutral"}>{tractsVisible ? "Visible" : "Hidden"}</StatusBadge>
            </div>
          </button>
          <button
            type="button"
            disabled={!mapReady}
            onClick={onToggleCrashes}
            className={["analysis-sidepanel-row is-interactive", crashesVisible ? "is-warning" : "is-muted"].join(" ")}
          >
            <div className="analysis-sidepanel-head">
              <p className="analysis-sidepanel-title">Crash data</p>
              <StatusBadge tone={crashesVisible ? "warning" : "neutral"}>
                {crashPointLayerAvailable ? (crashesVisible ? "Visible" : "Hidden") : "No data"}
              </StatusBadge>
            </div>
          </button>
        </div>
        <div className="mt-3 space-y-1.5">
          <p id="explore-tract-theme-label" className="analysis-studio-inline-meta-label">Tract theme</p>
          <select
            data-nothing-to-save
            aria-labelledby="explore-tract-theme-label"
            disabled={!mapReady}
            value={tractMetric}
            onChange={(event) => onChangeTractMetric(event.target.value as TractMetric)}
            className="analysis-sidepanel-select"
          >
            <option value="minority">Minority share</option>
            <option value="poverty">Poverty share</option>
            <option value="income">Median income</option>
            <option value="disadvantaged">Disadvantaged flag</option>
          </select>
        </div>
      </div>
    </section>
  );
}
