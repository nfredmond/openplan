"use client";

import "mapbox-gl/dist/mapbox-gl.css";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { MapRetryButton, MapUnavailableNotice } from "@/components/ui/map-unavailable-notice";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { presentRunResult } from "@/lib/analysis/run-summary-presentation";
import { PageRunsToTheEdge } from "@/components/cartographic/page-runs-to-the-edge";
import { Input } from "@/components/ui/input";
import {
  type CrashSeverityFilter,
  type CrashUserFilter,
  type MapViewState,
} from "@/lib/analysis/map-view-state";
import { ANALYSIS_QUERY_MAX_CHARS } from "@/lib/analysis/query";
import type { PlaceOfRecord } from "@/lib/geographies/place-of-record";
import type { PlaceBoundaryResponse } from "@/lib/api/place-geographies";
import { placeIdentityForStudyArea } from "@/lib/models/study-area";
import { resolveStatusTone } from "@/lib/ui/status";
import type {
  AnalysisContextLoadState,
  AnalysisContextResponse,
  AnalysisResult,
  CorridorGeometry,
  CurrentWorkspaceResponse,
  HoveredCrash,
  HoveredTract,
  ReportTemplate,
  TractMetric,
  WorkspaceBootstrapResponse,
  WorkspaceLoadState,
} from "./_types";
import {
  buildRunTitle,
  titleize,
} from "./_helpers";
import { ExploreHoverInspector } from "./explore-hover-inspector";
import { ExploreLayerVisibilityControls } from "./explore-layer-visibility-controls";
import { ExploreWorkspaceLayersPanel } from "./explore-workspace-layers-panel";
import { exploreWorkspaceGisAnchorLayerId } from "./explore-workspace-gis-anchor";
import { useExploreWorkspaceGisHover } from "./explore-workspace-gis-hover";
import { MapViewFiles } from "@/components/cartographic/map-view-files";
import { mapViewCamera } from "@/lib/cartographic/map-view";
import { useWorkspaceGisMapBinding } from "@/components/cartographic/use-workspace-gis-map-binding";
import { useAerialOrthoMapBinding } from "@/components/cartographic/use-aerial-ortho-map-binding";
import { ExploreResultsBoard } from "./explore-results-board";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { ErrorState } from "@/components/ui/state-block";
import { ExploreRunHistoryPanel } from "./explore-run-history-panel";
import {
  buildCurrentMapViewState,
  canRunAnalysis,
  describeRunAnalysisBlock,
  getCrashPointFeatures,
  hasCrashPointLayer,
  resolveActiveDatasetOverlay,
  resolveWorkspaceHelperText,
  resolveWorkspaceStatusLabel,
} from "./explore-page-state";
import { RecordStamp } from "@/components/workspaces/workspace-time-zone-context";
import { buildLinkedDatasetQueueState } from "./explore-linked-dataset-state";
import { ExploreStudyAreaPanel } from "./explore-study-area-panel";
import { ExploreStudyBriefControls } from "./explore-study-brief-controls";
import { useExploreStudyArea } from "./use-explore-study-area";
import { useExploreMapInstance } from "./use-explore-map-instance";
import { useExploreMapLayerEffects } from "./use-explore-map-layer-effects";
import { useExploreRunHistory } from "./use-explore-run-history";
import { withPlanningContext } from "@/lib/projects/planning-context";

/**
 * Everything Analysis Studio does once the page is on screen.
 *
 * WHY THIS IS NOT `page.tsx` ANY MORE. It used to be, and the study area it
 * opened on came from one client fetch of the workspace's home geography — the
 * only geography a client page could reach. That made Explore the last of the
 * three study-area front doors still analyzing the workspace's county for an
 * agency whose project was a corridor. The loader above now reads the project
 * named in `?projectId=` — a row no client-reachable endpoint exposes, and none
 * was invented for it — and hands its area of record down as a candidate. The
 * workbench stays a client component because the map, the run history and the
 * workspace bootstrap all live in the browser.
 */
type ExploreWorkbenchProps = {
  /**
   * The area of record of the project this page was opened for, or null when no
   * project was named or its area could not be used. Outranks the workspace home
   * geography — see `resolveStudyArea`.
   */
  projectPlace: PlaceOfRecord | null;
  /** That project's identity, when the row was read and belongs to this workspace. */
  openedForProject: { id: string; name: string | null } | null;
  /** Why the project's area is not the one on screen, when it isn't. */
  projectAreaNotice: string | null;
  /** Operator copy for the notice above, folded under it. */
  projectAreaOperatorDetail?: string | null;
};

export function ExploreWorkbench({
  projectPlace,
  openedForProject,
  projectAreaNotice,
  projectAreaOperatorDetail = null,
}: ExploreWorkbenchProps) {
  const { mapContainerRef, mapRef, mapReady, mapUnavailableReason, retryMap } = useExploreMapInstance();

  const [workspaceId, setWorkspaceId] = useState("");
  const [queryText, setQueryText] = useState("");
  const [corridorGeojson, setCorridorGeojson] = useState<CorridorGeometry | null>(null);
  // The place a search last resolved. Sent with a run only while it is still
  // the area on screen, so the server can confirm the corridor's state.
  const [pickedPlace, setPickedPlace] = useState<PlaceBoundaryResponse | null>(null);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [reportTemplate, setReportTemplate] = useState<ReportTemplate>("atp");
  const [error, setError] = useState("");
  const [workspaceLoadState, setWorkspaceLoadState] = useState<WorkspaceLoadState>("loading");
  const [workspaceName, setWorkspaceName] = useState<string | null>(null);
  const [workspaceRole, setWorkspaceRole] = useState<string | null>(null);
  const [bootstrapWorkspaceName, setBootstrapWorkspaceName] = useState("");
  const [isBootstrappingWorkspace, setIsBootstrappingWorkspace] = useState(false);
  const [bootstrapChecklist, setBootstrapChecklist] = useState<string[]>([]);
  const [analysisContext, setAnalysisContext] = useState<AnalysisContextResponse | null>(null);
  const [analysisContextLoadState, setAnalysisContextLoadState] = useState<AnalysisContextLoadState>("idle");
  // Opening for a project means opening for it in both senses: the study area
  // below is inherited from it, and the runs saved here are attributed to it.
  // Analyzing a project's corridor and filing the run under whichever project
  // was updated most recently would be a quieter version of the same defect.
  const [selectedProjectId, setSelectedProjectId] = useState(openedForProject?.id ?? "");
  const [workspaceProjects, setWorkspaceProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [workspaceProjectsLoaded, setWorkspaceProjectsLoaded] = useState(false);
  const [activeDatasetOverlayId, setActiveDatasetOverlayId] = useState<string | null>(null);
  const [showPolygonFill, setShowPolygonFill] = useState(true);
  const [showPoints, _setShowPoints] = useState(true);
  const [showTracts, setShowTracts] = useState(true);
  const [showCrashes, setShowCrashes] = useState(true);
  const [cameraMode, _setCameraMode] = useState<"regional" | "cinematic">("regional");
  const [tractMetric, setTractMetric] = useState<TractMetric>("minority");
  const [crashSeverityFilter, setCrashSeverityFilter] = useState<CrashSeverityFilter>("all");
  const [crashUserFilter, setCrashUserFilter] = useState<CrashUserFilter>("all");
  const [hoveredTract, setHoveredTract] = useState<HoveredTract | null>(null);
  const [hoveredCrash, setHoveredCrash] = useState<HoveredCrash | null>(null);
  /**
   * The workspace layer the planner is pointing at in the rail, or null.
   *
   * Transient and never persisted — pointer in, pointer out, focus in, focus
   * out. It exists because a workspace with six uploaded layers is six sets of
   * lines a planner has to tell apart, and "which of these is the bike network"
   * is a question the map can answer for a second without becoming a mode
   * anybody has to switch off afterwards.
   */
  const [emphasisLayerId, setEmphasisLayerId] = useState<string | null>(null);

  /**
   * The agency's own uploaded layers, on Corridor Analysis's map.
   *
   * THE SAME HOOK THE SHELL BACKDROP CALLS. Explore builds its own
   * `mapboxgl.Map` and the shell backdrop suppresses itself here, which is why
   * this page drew none of a workspace's layers until now — the one page a
   * planner opens in order to READ a map was the one page their own data never
   * reached. The repair is the second caller of one capability, not a second
   * implementation of it: what differs between the two maps is the anchor (what
   * these layers sit beneath) and the basemap theme, and both are arguments.
   *
   * `enabled` waits for the workspace, because a catalog read before the
   * bootstrap knows which workspace this is can only fail — and a failed read
   * registers a catalog error the panel would then show a planner who did
   * nothing wrong.
   */
  const { workspaceLayers, workspaceLayerVisibility, catalog } = useWorkspaceGisMapBinding({
    mapRef,
    ready: mapReady,
    enabled: workspaceId !== "",
    workspaceId: workspaceId || null,
    // Explore's basemap is dark-v11 whatever the app chrome is set to, so the
    // casing under every workspace line is the dark ink. Passing the app theme
    // here would put a white halo on a dark map.
    theme: "dark",
    resolveAnchorLayerId: exploreWorkspaceGisAnchorLayerId,
    emphasisLayerId,
  });
  useAerialOrthoMapBinding({
    mapRef,
    ready: mapReady,
    enabled: mapReady && workspaceId !== "",
    resolveAnchorLayerId: (map) => exploreWorkspaceGisAnchorLayerId(map),
  });

  const hoveredWorkspaceFeature = useExploreWorkspaceGisHover({
    mapRef,
    mapReady,
    layers: workspaceLayers,
    visibility: workspaceLayerVisibility,
  });

  useEffect(() => {
    let isCancelled = false;

    async function loadCurrentWorkspace() {
      setWorkspaceLoadState("loading");

      try {
        const response = await fetch("/api/workspaces/current", { method: "GET" });

        if (response.status === 401) {
          if (!isCancelled) {
            setWorkspaceLoadState("signedOut");
          }
          return;
        }

        if (response.status === 404) {
          if (!isCancelled) {
            setWorkspaceLoadState("noMembership");
          }
          return;
        }

        if (!response.ok) {
          throw new Error("Failed to auto-load workspace.");
        }

        const payload = (await response.json()) as CurrentWorkspaceResponse;
        if (isCancelled) {
          return;
        }

        setWorkspaceId(payload.workspaceId);
        setWorkspaceName(payload.name);
        setWorkspaceRole(payload.role);
        setWorkspaceLoadState("loaded");
      } catch {
        if (!isCancelled) {
          setWorkspaceLoadState("error");
        }
      }
    }

    void loadCurrentWorkspace();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;

    async function loadAnalysisContext() {
      if (!workspaceId) {
        setAnalysisContext(null);
        setAnalysisContextLoadState("idle");
        setActiveDatasetOverlayId(null);
        return;
      }

      setAnalysisContextLoadState("loading");

      try {
        const projectParam = selectedProjectId
          ? `&projectId=${encodeURIComponent(selectedProjectId)}`
          : "";
        const response = await fetch(
          `/api/analysis/context?workspaceId=${encodeURIComponent(workspaceId)}${projectParam}`,
          { method: "GET" },
        );

        if (!response.ok) {
          throw new Error("Failed to load project context.");
        }

        const payload = (await response.json()) as AnalysisContextResponse;
        if (isCancelled) {
          return;
        }

        setAnalysisContext(payload);
        setAnalysisContextLoadState("loaded");
      } catch {
        if (!isCancelled) {
          setAnalysisContext(null);
          setAnalysisContextLoadState("error");
        }
      }
    }

    void loadAnalysisContext();

    return () => {
      isCancelled = true;
    };
  }, [workspaceId, selectedProjectId]);

  useEffect(() => {
    let isCancelled = false;

    async function loadWorkspaceProjects() {
      if (!workspaceId) {
        setWorkspaceProjects([]);
        return;
      }

      try {
        const response = await fetch("/api/projects", { method: "GET" });
        if (!response.ok) return;
        const payload = (await response.json()) as {
          projects?: Array<{ id: string; name: string; workspace_id: string }>;
        };
        if (isCancelled) return;
        setWorkspaceProjects(
          (payload.projects ?? [])
            .filter((project) => project.workspace_id === workspaceId)
            .map((project) => ({ id: project.id, name: project.name })),
        );
        setWorkspaceProjectsLoaded(true);
      } catch {
        // The picker is an attribution convenience; analysis works without it.
      }
    }

    void loadWorkspaceProjects();

    return () => {
      isCancelled = true;
    };
  }, [workspaceId]);

  // Which area this study opens on: the project this page was opened for, else
  // where the agency works, else nothing. A planner who has already stated
  // either does not re-pick it on arrival, and an unset or unreachable geography
  // preselects nothing — never a guessed place.
  const chosenProject = analysisContext?.project?.id === selectedProjectId ? analysisContext.project : null;
  const studyProject = openedForProject && selectedProjectId === openedForProject.id
    ? { ...openedForProject, place: projectPlace }
    : chosenProject
      ? { id: chosenProject.id, name: chosenProject.name, place: chosenProject.studyArea }
      : null;
  const { studyArea, offeredArea, applyOfferedArea, loadState: homeGeographyLoadState } = useExploreStudyArea({
    workspaceId,
    project: studyProject,
    corridorGeojson,
    setCorridorGeojson,
  });
  // The page's own notice is about the project it was opened for, not one chosen since.
  const onOpenedProject = !selectedProjectId || selectedProjectId === openedForProject?.id;

  useExploreMapLayerEffects({
    mapRef,
    mapReady,
    analysisContext,
    activeDatasetOverlayId,
    analysisResult,
    corridorGeojson,
    cameraMode,
    showPolygonFill,
    showPoints,
    showTracts,
    showCrashes,
    tractMetric,
    crashSeverityFilter,
    crashUserFilter,
    setHoveredTract,
    setHoveredCrash,
  });

  const trimmedQueryText = queryText.trim();
  const isQueryTooLong = trimmedQueryText.length > ANALYSIS_QUERY_MAX_CHARS;

  const canSubmit = useMemo(
    () => canRunAnalysis({ workspaceId, queryText, corridorGeojson }),
    [workspaceId, queryText, corridorGeojson]
  );
  /** The same three inputs, said out loud — see describeRunAnalysisBlock. */
  const runBlockReason = useMemo(
    () => describeRunAnalysisBlock({ workspaceId, queryText, corridorGeojson }),
    [workspaceId, queryText, corridorGeojson]
  );
  /**
   * The same question, asked about a question the workbench has not seen yet.
   * The brief sheet collects the text and submits in the same tick, so it cannot
   * use `runBlockReason` — that describes the render it is still standing in.
   */
  const evaluateRunBlock = useCallback(
    (candidateQueryText: string) =>
      describeRunAnalysisBlock({ workspaceId, queryText: candidateQueryText, corridorGeojson }),
    [workspaceId, corridorGeojson]
  );

  const runAnalysis = async (candidateQueryText?: string, candidateProjectId?: string) => {
    const queryForRun = candidateQueryText?.trim() || trimmedQueryText;
    const projectForRun = candidateProjectId === undefined ? selectedProjectId : candidateProjectId;
    const blocked = describeRunAnalysisBlock({ workspaceId, queryText: queryForRun, corridorGeojson });
    if (blocked) {
      setError(blocked);
      return;
    }

    if (queryForRun.length > ANALYSIS_QUERY_MAX_CHARS) {
      setError(`Query must be ${ANALYSIS_QUERY_MAX_CHARS} characters or fewer.`);
      return;
    }

    setError("");
    setIsSubmitting(true);
    const placeForRun = placeIdentityForStudyArea(corridorGeojson, [pickedPlace, studyArea.place]);

    try {
      const response = await fetch("/api/analysis", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workspaceId,
          queryText: queryForRun,
          corridorGeojson,
          ...(projectForRun ? { projectId: projectForRun } : {}),
          // The place identity, so the server can confirm the corridor's state
          // and choose that state's crash source. The geometry alone cannot.
          ...(placeForRun ? { place: placeForRun } : {}),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string; details?: unknown };
        throw new Error(payload.error ?? "Analysis request failed.");
      }

      const payload = (await response.json()) as AnalysisResult;
      setAnalysisResult({
        ...payload,
        ...presentRunResult(payload),
        projectId: projectForRun || null,
        title: buildRunTitle(queryForRun),
        createdAt: new Date().toISOString(),
      });
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "run the analysis"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const bootstrapWorkspace = async () => {
    const trimmedName = bootstrapWorkspaceName.trim();

    if (!trimmedName) {
      // No "pilot": OpenPlan is self-serve, and the person reading this is
      // creating their own workspace with nobody supervising it.
      setError("Enter a name for your workspace before creating it.");
      return;
    }

    setError("");
    setIsBootstrappingWorkspace(true);

    try {
      const response = await fetch("/api/workspaces/bootstrap", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ workspaceName: trimmedName }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "Workspace bootstrap failed.");
      }

      const payload = (await response.json()) as WorkspaceBootstrapResponse;
      setWorkspaceId(payload.workspaceId);
      setWorkspaceName(trimmedName);
      setWorkspaceRole("owner");
      setWorkspaceLoadState("loaded");
      setBootstrapChecklist(payload.onboardingChecklist ?? []);
      setBootstrapWorkspaceName("");
    } catch (bootstrapError) {
      setError(describeRequestFailure(bootstrapError, "create the workspace"));
    } finally {
      setIsBootstrappingWorkspace(false);
    }
  };

  const { comparisonRun, loadRun, compareRun, clearComparison } = useExploreRunHistory({
    workspaceId,
    analysisResult,
    setAnalysisResult,
    setQueryText,
    setSelectedProjectId,
    setCorridorGeojson,
    setError,
    setTractMetric,
    setShowTracts,
    setShowCrashes,
    setCrashSeverityFilter,
    setCrashUserFilter,
    setActiveDatasetOverlayId,
  });

  function changeProject(nextId: string) {
    if (nextId === selectedProjectId) return;
    if (selectedProjectId) {
      setCorridorGeojson(null);
      setPickedPlace(null);
      setAnalysisResult(null);
      clearComparison();
    }
    setSelectedProjectId(nextId);
  }

  const requestReport = async (format: "html" | "pdf") => {
    const response = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId: analysisResult?.runId,
        format,
        template: reportTemplate,
        mapViewState: currentMapViewState,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error ?? "The report was not made. Try again.");
    }
    return response;
  };

  const generateReport = async () => {
    if (!analysisResult?.runId) {
      setError("Run an analysis before generating a report.");
      return;
    }

    setError("");
    setIsGeneratingReport(true);

    try {
      const html = await (await requestReport("html")).text();
      const reportWindow = window.open("", "_blank");
      if (!reportWindow) {
        throw new Error("Popup blocked. Allow popups to view the report.");
      }
      reportWindow.document.open();
      reportWindow.document.write(html);
      reportWindow.document.close();
    } catch (reportError) {
      setError(describeRequestFailure(reportError, "generate the report"));
    } finally {
      setIsGeneratingReport(false);
    }
  };

  const downloadPdfReport = async () => {
    if (!analysisResult?.runId) {
      setError("Run an analysis before downloading a report.");
      return;
    }

    setError("");
    setIsDownloadingPdf(true);

    try {
      const response = await requestReport("pdf");
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition");
      const nameMatch = disposition?.match(/filename=\"([^\"]+)\"/i);
      const filename = nameMatch?.[1] ?? `openplan-report-${analysisResult.runId}.pdf`;

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (reportError) {
      setError(describeRequestFailure(reportError, "download the PDF report"));
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const activeDatasetOverlay = useMemo(
    () => resolveActiveDatasetOverlay(analysisContext, activeDatasetOverlayId),
    [analysisContext, activeDatasetOverlayId]
  );

  const currentMapViewState = useMemo<MapViewState>(
    () =>
      buildCurrentMapViewState({
        tractMetric,
        showTracts,
        showCrashes,
        crashSeverityFilter,
        crashUserFilter,
        activeDatasetOverlayId,
        activeDatasetOverlay,
      }),
    [
      tractMetric,
      showTracts,
      showCrashes,
      crashSeverityFilter,
      crashUserFilter,
      activeDatasetOverlayId,
      activeDatasetOverlay,
    ]
  );

  // The routes refuse this role a run, a report and a delete. Reading is open.
  const readOnly = isReadOnlyWorkspaceRole(workspaceRole);

  const workspaceHelperText = useMemo(
    () => resolveWorkspaceHelperText({ workspaceLoadState, workspaceName, workspaceRole }),
    [workspaceLoadState, workspaceName, workspaceRole]
  );

  const workspaceStatusLabel = useMemo(() => resolveWorkspaceStatusLabel(workspaceLoadState), [workspaceLoadState]);

  const crashPointFeatures = useMemo(
    () => getCrashPointFeatures(analysisResult),
    [analysisResult]
  );

  const crashPointCount = crashPointFeatures.length;

  const crashPointLayerAvailable = hasCrashPointLayer(analysisResult, crashPointCount);

  useEffect(() => {
    if (!analysisResult?.runId) {
      return;
    }

    setAnalysisResult((current) => {
      if (!current || current.runId !== analysisResult.runId) {
        return current;
      }

      return {
        ...current,
        metrics: {
          ...current.metrics,
          mapViewState: currentMapViewState,
        },
      };
    });
  }, [analysisResult?.runId, currentMapViewState]);

  useEffect(() => {
    if (!analysisResult?.runId || readOnly) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void fetch("/api/runs", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: analysisResult.runId,
          mapViewState: currentMapViewState,
        }),
      }).catch(() => {
        // Soft-fail: map view persistence should not interrupt active analysis work.
      });
    }, 700);

    return () => window.clearTimeout(timeoutId);
  }, [analysisResult?.runId, currentMapViewState, readOnly]);

  useEffect(() => {
    if (!activeDatasetOverlayId) {
      return;
    }

    const stillExists = analysisContext?.linkedDatasets.some((dataset) => dataset.datasetId === activeDatasetOverlayId);
    if (!stillExists) {
      setActiveDatasetOverlayId(null);
    }
  }, [analysisContext, activeDatasetOverlayId]);

  const linkedDatasetQueueState = useMemo(
    () =>
      buildLinkedDatasetQueueState({
        datasets: analysisContext?.linkedDatasets,
        activeDatasetOverlayId,
      }),
    [analysisContext?.linkedDatasets, activeDatasetOverlayId]
  );

  /*
      THE MAP STAGE NEEDS A DEFINITE HEIGHT, AND THE MAP NEEDS A REAL SIZE.

      Two bugs stacked here, and the map rendered blank because of both.

      1. `min-h-[calc(100dvh-3rem)]` set a FLOOR, not a height, so the grid row
         sized to its tallest cell — the right-hand rail, which is a long
         scrolling column. Measured on a live workspace: the stage had grown to
         16,286px. `100dvh` was also the wrong quantity, because this page is
         rendered inside the cartographic surface, whose height is not the
         viewport's. `lg:h-full` takes the height the surface actually gives it,
         and `lg:grid-rows-[minmax(0,1fr)]` stops the row expanding past it, so
         the rail scrolls inside itself as it was always meant to.

      2. The map container was `absolute inset-0`. `mapbox-gl.css` sets
         `.mapboxgl-map { position: relative }` — the same specificity as
         Tailwind's `.absolute`, and it loads later, so it WINS and cancels the
         positioning the sizing depended on. The container then had no height at
         all: computed 0px inside a 16,286px parent. `h-full w-full` does not
         depend on positioning and survives the override.

      /safety was healthy throughout because its map container is sized
      directly rather than through `inset-0`.
  */
  return (
    <section className="analysis-explore-shell grid min-h-[520px] gap-0 overflow-hidden lg:h-full lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-[minmax(0,1fr)]">
      {/* Mounted here, not in the page: the page has two return paths. */}
      <PageRunsToTheEdge />
      <div className="analysis-explore-mapstage relative min-h-[360px] overflow-hidden lg:min-h-0">
        <div ref={mapContainerRef} className="h-full w-full" />

        {/*
          AN EMPTY MAP PANE MUST SAY WHY IT IS EMPTY. Without a usable Mapbox
          token the hook never creates the map, and this stage rendered as a
          permanently blank rectangle — the 2026-08-03 review's finding #6. A
          planner reads silence as broken software; the analyses still
          work without the basemap, and this says both things.
        */}
        {!mapReady && !mapUnavailableReason ? <MapUnavailableNotice cause="loading" /> : null}
        {mapUnavailableReason ? (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center p-6"
            data-testid="explore-map-unavailable"
          >
            <MapUnavailableNotice
              className="max-w-md border-border bg-background/95 px-5 shadow-lg backdrop-blur-sm"
              unusableToken={mapUnavailableReason === "unusable_token"}
              cause={mapUnavailableReason === "cannot_start" ? "cannot_start" : "not_set_up"}
              stillWorks="Corridor runs still work. Only the map display is affected."
            >
              {mapUnavailableReason === "cannot_start" ? <MapRetryButton mapRef={mapContainerRef} onRetry={retryMap} /> : null}
            </MapUnavailableNotice>
          </div>
        ) : null}

        {/*
          WHAT THE POINTER IS OVER, in the corner of the map rather than in the
          rail. Explore already answers a hover over a tract and over a crash;
          this is the same gesture for the agency's own shapes, and it sits on
          the map because that is where the planner is looking when they ask.

          `aria-live="polite"` rather than silence: a readout that only exists
          for sighted pointer users is a readout half the product cannot use.
          Polite rather than assertive because a pointer sweeping across a
          parcel fabric would otherwise interrupt continuously.
        */}
        {hoveredWorkspaceFeature ? (
          <div
            className="analysis-explore-workspace-hover"
            data-testid="explore-workspace-layer-hover"
            aria-live="polite"
          >
            <p className="analysis-explore-workspace-hover__layer">
              {hoveredWorkspaceFeature.layerName}
            </p>
            {hoveredWorkspaceFeature.label ? (
              <p className="analysis-explore-workspace-hover__label">
                {hoveredWorkspaceFeature.label}
              </p>
            ) : null}
            {hoveredWorkspaceFeature.attributes.length > 0 ? (
              <dl className="analysis-explore-workspace-hover__attrs">
                {hoveredWorkspaceFeature.attributes.map((attribute) => (
                  <div key={attribute.field}>
                    <dt>{attribute.field}</dt>
                    <dd>{attribute.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        ) : null}

        {!analysisResult && !mapUnavailableReason ? (
          <div className="analysis-explore-map-intro absolute left-4 top-4 z-10 max-w-[min(84%,360px)] text-foreground sm:left-5 sm:top-5">
            <p className="text-label font-bold text-[color:var(--accent-2)]">
              Corridor analysis
            </p>
            <p className="mt-2 text-xl font-semibold tracking-tight text-foreground">
              Study area setup
            </p>
            <p className="mt-1.5 text-compact leading-relaxed text-muted-foreground">
              Search for your county, city, or metro area, or draw it, or upload a boundary file. Then
              frame the planning question and run the analysis.
            </p>
          </div>
        ) : null}
      </div>

      {/* Plain block flow, not a flex column. Cards that clip their overflow
          shrink inside a flex column with a fixed height, so the result board
          and run history were 32px and 48px tall on a laptop. */}
      <div className="analysis-explore-rail min-h-0 overflow-y-auto" data-testid="explore-rail">
        <div className="analysis-explore-rail-header">
          {/* One heading, not two. The eyebrow said "Corridor Analysis" and the
              heading under it said "Corridor analysis" again, and this page had
              no h1 at all — so the first heading a screen reader met was a
              duplicate of the label above it. */}
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Corridor analysis</h1>
          {/* Nathaniel, 2026-08-13: the analysis pages were confusing because
              nothing said this one is not a step of the modeling job. One line
              says it now; the October 10 overhaul cut the two paragraphs that
              said it before. */}
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Score a corridor against open data and save the run. Comparing build options is{" "}
            <Link
              href={`${openedForProject ? withPlanningContext("/models", openedForProject.id) : "/models"}#${openedForProject ? "project-comparison-starter" : "choose-project-comparison"}`}
              className="underline underline-offset-2 hover:text-foreground"
            >
              Travel modeling
            </Link>
            .
          </p>
        </div>
        <div className="space-y-5 px-5 py-4">
          <div className="space-y-3.5">
            {/* Only when there is something to do: a loaded workspace with no
                setup left said "Workspace loaded" above every control. */}
            {workspaceLoadState === "loaded" && bootstrapChecklist.length === 0 ? null : (
            <section className="analysis-studio-surface">
              <div className="analysis-studio-header">
                <div className="analysis-studio-heading">
                  <p className="analysis-studio-label">Study setup</p>
                  <h2 className="analysis-studio-title">Workspace access</h2>
                  <p className="analysis-studio-description">Connect the workspace and confirm membership. The study area is set below: pick a place, draw one, or upload a boundary file.</p>
                </div>
                <StatusBadge tone={resolveStatusTone(workspaceLoadState)}>{workspaceStatusLabel}</StatusBadge>
              </div>

              <div className="analysis-studio-body">
                {workspaceLoadState === "loading" ? (
                  <p className="analysis-studio-note">Connecting to workspace…</p>
                ) : workspaceLoadState === "loaded" && workspaceName ? (
                  <p className="analysis-studio-note">
                    Connected to <strong className="text-foreground">{workspaceName}</strong>
                  </p>
                ) : (
                  <p className="analysis-studio-note">{workspaceHelperText}</p>
                )}

                {workspaceLoadState === "signedOut" ? (
                  <div className="analysis-sidepanel-row is-muted">
                    <div className="analysis-sidepanel-head">
                      <div className="analysis-sidepanel-main">
                        <p className="analysis-sidepanel-title">Authentication required</p>
                        <p className="analysis-sidepanel-body">Authenticate to access your workspace automatically.</p>
                      </div>
                      <div className="analysis-sidepanel-actions">
                        <Button asChild size="sm" variant="outline">
                          <Link href="/sign-in">Sign in</Link>
                        </Button>
                        <Button asChild size="sm" variant="ghost">
                          <Link href="/sign-up">Create account</Link>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : null}

                {workspaceLoadState === "noMembership" ? (
                  <div className="analysis-sidepanel-row is-warning">
                    <div className="analysis-sidepanel-main">
                      <p className="analysis-sidepanel-title">Create the first workspace</p>
                      <p className="analysis-sidepanel-body">No workspace membership detected. Create a workspace to start using Corridor analysis.</p>
                    </div>
                    <div className="analysis-studio-input-stack">
                      <Input
                        value={bootstrapWorkspaceName}
                        onChange={(event) => {
                          setBootstrapWorkspaceName(event.target.value);
                          setError("");
                        }}
                        placeholder="Your agency or firm's name"
                      />
                      <div className="analysis-studio-action-row">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void bootstrapWorkspace()}
                          disabled={isBootstrappingWorkspace}
                        >
                          {isBootstrappingWorkspace ? "Creating workspace..." : "Create workspace"}
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : null}

                {bootstrapChecklist.length > 0 ? (
                  <div className="analysis-studio-inline-meta">
                    <p className="analysis-studio-inline-meta-label">Getting started</p>
                    <ul className="analysis-studio-checklist">
                      {bootstrapChecklist.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </section>
            )}

            <div className="module-section-surface analysis-explore-context-surface">
              <div className="module-section-header">
                <div className="module-section-heading">
                  <h2 className="module-section-label">Project context</h2>
                  <p className="module-section-description">
                    {analysisContextLoadState === "loading"
                      ? "Loading project and dataset context…"
                      : analysisContext?.project
                        ? readOnly ? "Datasets linked to this project." : "Runs you save will be attributed to this project."
                        : analysisContextLoadState === "error"
                          ? "Project context is temporarily unavailable."
                          : workspaceProjects.length > 0
                            ? readOnly ? "Pick a project to see its linked datasets." : "Pick a project to attribute your runs to it."
                            : workspaceProjectsLoaded
                              ? "This workspace has no projects yet."
                              : "No project selected."}
                  </p>
                </div>
                <div className="module-record-actions min-w-0 max-w-full">
                  {workspaceProjects.length > 0 ? (
                    <select
                      data-nothing-to-save
                      className="h-8 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
                      aria-label={readOnly ? "Project" : "Attribute analysis to project"}
                      value={selectedProjectId}
                      disabled={isSubmitting}
                      onChange={(event) => changeProject(event.target.value)}
                    >
                      <option value="">No project selected</option>
                      {workspaceProjects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {analysisContext?.project ? (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/projects/${analysisContext.project.id}`}>Open Project</Link>
                    </Button>
                  ) : null}
                  <Button asChild size="sm" variant="ghost">
                    <Link href="/data-hub">Open Data hub</Link>
                  </Button>
                </div>
              </div>

              {analysisContext?.project ? (
                <div className="mt-5 space-y-4">
                  {analysisContext.migrationPending ? (
                    <SetupPendingNotice className="text-xs" consequence="Linked Data hub datasets may not all appear here.">
                      The database still needs the latest migration before linked datasets can fully appear here.
                    </SetupPendingNotice>
                  ) : linkedDatasetQueueState.items.length > 0 ? (
                    // Closed by default: the list ran several screens and pushed
                    // the study area and the Run button out of view.
                    <details className="space-y-3">
                      <summary className="cursor-pointer text-sm font-semibold">
                        Linked datasets ({linkedDatasetQueueState.items.length})
                      </summary>
                      <p className="module-summary-detail mt-1">
                        Show a dataset&apos;s coverage on the map.
                      </p>
                      <div className="module-record-list">
                        {linkedDatasetQueueState.items.map((item) => {
                          const { dataset } = item;
                          return (
                            <article
                              key={dataset.datasetId}
                              className={item.rowClassName}
                            >
                              <div className="module-record-head">
                                <div className="module-record-main">
                                  <div className="module-record-kicker">
                                    <StatusBadge tone={resolveStatusTone(dataset.status)}>{titleize(dataset.status)}</StatusBadge>
                                    <StatusBadge tone="info">{titleize(dataset.relationshipType)}</StatusBadge>
                                    <StatusBadge tone={item.overlayStatusTone}>{item.overlayStatusLabel}</StatusBadge>
                                    {item.thematicReady ? <StatusBadge tone="warning">Thematic-ready</StatusBadge> : null}
                                  </div>
                                  <div className="flex flex-wrap items-start justify-between gap-3">
                                    <p className="module-record-title">{dataset.name}</p>
                                    <p className="module-record-stamp">
                                      {item.dataset.lastRefreshedAt ? <>Refreshed <RecordStamp value={item.dataset.lastRefreshedAt} /></> : "Refresh pending"}
                                    </p>
                                  </div>
                                  <p className="module-record-summary">{item.summary}</p>
                                  <div className="module-record-meta">
                                    <span className="module-record-chip">Scope {titleize(dataset.geographyScope)}</span>
                                    <span className="module-record-chip">Source {item.sourceLabel}</span>
                                    {dataset.vintageLabel ? <span className="module-record-chip">Vintage {dataset.vintageLabel}</span> : null}
                                    {dataset.thematicMetricLabel ? <span className="module-record-chip">Metric {dataset.thematicMetricLabel}</span> : null}
                                  </div>
                                </div>

                                <div className="module-record-actions">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={item.buttonVariant}
                                    disabled={item.buttonDisabled}
                                    onClick={() =>
                                      setActiveDatasetOverlayId((current) =>
                                        current === dataset.datasetId ? null : dataset.datasetId
                                      )
                                    }
                                  >
                                    {item.buttonLabel}
                                  </Button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </details>
                  ) : (
                    <div className="module-empty-state text-xs">
                      No datasets are linked to this project yet. Add them in Data hub.
                    </div>
                  )}
                </div>
              ) : analysisContextLoadState === "error" ? (
                <p className="mt-3 text-xs text-muted-foreground">Could not load project context from the workspace right now.</p>
              ) : null}
            </div>
            {readOnly ? <ReadOnlyAccessNote /> : null}
            <ExploreStudyAreaPanel
              key={selectedProjectId}
              readOnly={readOnly}
              corridorGeojson={corridorGeojson}
              onCorridorChange={setCorridorGeojson}
              onPlaceResolved={setPickedPlace}
              studyArea={studyArea}
              offeredArea={offeredArea}
              onUseOfferedArea={applyOfferedArea}
              projectWithoutArea={!onOpenedProject && chosenProject && !chosenProject.studyArea ? chosenProject : null}
              homeGeographyLoadState={homeGeographyLoadState}
              openedForProject={openedForProject}
              projectAreaNotice={onOpenedProject ? projectAreaNotice : null}
              projectAreaOperatorDetail={projectAreaOperatorDetail}
            />

            <ExploreLayerVisibilityControls
              mapReady={mapReady}
              mapUnavailable={Boolean(mapUnavailableReason)}
              showPolygonFill={showPolygonFill}
              onTogglePolygonFill={() => setShowPolygonFill((v) => !v)}
              showTracts={showTracts}
              onToggleTracts={() => setShowTracts((v) => !v)}
              showCrashes={showCrashes}
              onToggleCrashes={() => setShowCrashes((v) => !v)}
              crashPointLayerAvailable={crashPointLayerAvailable}
              tractMetric={tractMetric}
              onChangeTractMetric={(value) => setTractMetric(value)}
            />

            {/*
              Directly under the built-in toggles, because to a planner these
              are the same question — "what is drawn on this map" — and the fact
              that one set is OpenPlan's records and the other is their own
              uploads is an implementation detail of where the rows live.
            */}
            {mapReady && workspaceId && (
              <MapViewFiles key={workspaceId} workspaceId={workspaceId} module="explore" camera={mapViewCamera(mapRef)} />
            )}
            {workspaceId && <ExploreWorkspaceLayersPanel catalog={catalog} onEmphasize={setEmphasisLayerId} />}

            <ExploreHoverInspector
              showTracts={showTracts}
              crashPointLayerAvailable={crashPointLayerAvailable}
              tractMetric={tractMetric}
              hoveredTract={hoveredTract}
              hoveredCrash={hoveredCrash}
              crashSeverityFilter={crashSeverityFilter}
              crashUserFilter={crashUserFilter}
            />

            {!readOnly ? (
              <ExploreStudyBriefControls
                projects={workspaceProjects}
                selectedProjectId={selectedProjectId}
                onSelectedProjectIdChange={changeProject}
                queryText={queryText}
                isQueryTooLong={isQueryTooLong}
                reportTemplate={reportTemplate}
                canSubmit={canSubmit}
                blockReason={runBlockReason}
                evaluateRunBlock={evaluateRunBlock}
                isSubmitting={isSubmitting}
                analysisRunId={analysisResult?.runId ?? null}
                isGeneratingReport={isGeneratingReport}
                isDownloadingPdf={isDownloadingPdf}
                error={error}
                onQueryTextChange={setQueryText}
                onReportTemplateChange={setReportTemplate}
                onRunAnalysis={runAnalysis}
                onGenerateReport={generateReport}
                onDownloadPdfReport={downloadPdfReport}
              />
            ) : error ? (
              <ErrorState compact title="Could not continue" description={error} />
            ) : null}
          </div>
        </div>

        <ExploreResultsBoard
          nextStep={runBlockReason ?? "Run the analysis."}
          analysisResult={analysisResult}
          comparisonRun={comparisonRun}
          queryText={queryText}
          currentMapViewState={currentMapViewState}
          onClearComparison={clearComparison}
          onError={setError}
          projectId={selectedProjectId || null}
        />

        <ExploreRunHistoryPanel
          canDelete={!readOnly}
          workspaceId={workspaceId}
          analysisResult={analysisResult}
          comparisonRun={comparisonRun}
          queryText={queryText}
          onLoadRun={loadRun}
          onCompareRun={compareRun}
          onClearComparison={clearComparison}
        />
      </div>
    </section>
  );
}
