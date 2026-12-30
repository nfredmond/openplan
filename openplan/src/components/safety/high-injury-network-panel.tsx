"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { downloadGeojson, downloadText } from "@/lib/export/download";
import {
  describeHighInjuryNetworkCoverage,
  describeHighInjuryNetworkLocation,
  describeHighInjuryNetworkMethod,
  describeHighInjuryNetworkTie,
  describeHighInjuryNetworkUnavailable,
  describeHighInjuryNetworkYears,
  highInjuryNetworkCrashWord,
  highInjuryNetworkMeasureLabel,
  type HighInjuryNetwork,
  type HighInjuryNetworkSegment,
} from "@/lib/safety/high-injury-network";
import {
  buildHighInjuryNetworkCsv,
  buildHighInjuryNetworkGeoJson,
  highInjuryNetworkFilename,
} from "@/lib/safety/high-injury-network-export";
import {
  COUNTERMEASURE_CRASH_TYPE_LABELS,
  COUNTERMEASURE_FOCUS_AREAS,
  countermeasureListStatus,
  describeCountermeasureSource,
  SAFETY_COUNTERMEASURE_FILE,
  SAFETY_COUNTERMEASURES,
} from "@/lib/safety/countermeasures";
import type {
  ReportSafetyActionPlan,
  SafetyActionPlanAttachment,
} from "@/lib/reports/safety-action-plan";
import { REPORT_TITLE_MAX_LENGTH } from "@/lib/reports/text-limits";
import { withPlanningContext } from "@/lib/projects/planning-context";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { counted } from "@/lib/text/words";
import { useFocusReturn } from "@/lib/ui/use-focus-return";

const focusLabels = {
  speed_management: "Speed management",
  pedestrian_bicyclist: "Walking and bicycling",
  roadway_departure: "Roadway departure",
  intersections: "Intersections",
  crosscutting: "Other measures",
};

function treatmentGroups(patterns: HighInjuryNetworkSegment["patterns"]) {
  const matches = SAFETY_COUNTERMEASURES.filter(item => item.crashTypes.some(type =>
    (type === "rear_end" || type === "pedestrian" || type === "bicyclist") && patterns?.[type]
  ));
  const others = SAFETY_COUNTERMEASURES.filter(item => !matches.includes(item));
  // Neither an overturn nor striking an object establishes departure from the roadway.
  const possible = patterns?.hit_object || patterns?.overturn
    ? others.filter(item => item.crashTypes.includes("roadway_departure")) : [];
  const rest = others.filter(item => !possible.includes(item));
  return [
    { label: "Matches crashes recorded here", items: matches },
    { label: "Possible roadway departure", items: possible },
    ...COUNTERMEASURE_FOCUS_AREAS.map(area => ({
      label: focusLabels[area], items: rest.filter(item => item.focusArea === area),
    })),
  ].filter(group => group.items.length);
}

export type HighInjuryNetworkReportTarget = {
  id: string;
  title: string;
  /** Only standard project-status reports support the input comparison. */
  supportsSafetyComparison?: boolean;
  /** The plan already saved in this report, if any. */
  safetyActionPlan: ReportSafetyActionPlan | null;
};

type Props = {
  /** reports.write, as the routes that save a plan or create its report check. */
  canWriteReports: boolean;
  /** Undefined before the first load; null when no acquisition is in context. */
  network: HighInjuryNetwork | null | undefined;
  sourceLabel: string | null;
  /**
   * What bounds the acquisition's crashes ("place boundary", "bounding
   * rectangle, ..."), named in this panel's own total so it never borrows the
   * headline's scope.
   */
  areaScope?: string | null;
  /**
   * The page's fatal-or-serious headline total, under every filter. When it is
   * on screen beside this panel's total, one line says why the two differ.
   */
  filteredKsiTotal?: number | null;
  /** Retrieval from the source stopped at its record cap, so the files say so. */
  retrievalTruncated?: boolean;
  /** The shared serious-injury statement for these crashes. */
  seriousInjuryStatement?: string | null;
  showOnMap: boolean;
  onShowOnMapChange: (show: boolean) => void;
  onFocusSegment: (segment: HighInjuryNetworkSegment) => void;
  /** The acquisition the ranking came from. Required to save a plan. */
  ingestId: string | null;
  reports: HighInjuryNetworkReportTarget[];
  /** The project the acquisition belongs to. Needed to create a report from here. */
  projectId?: string | null;
  projectName?: string | null;
  /** Injected for tests; defaults to `fetch`. */
  saveRequest?: (reportId: string, body: unknown) => Promise<{ ok: boolean; error?: string }>;
  /** Injected for tests; defaults to `fetch`. */
  createReportRequest?: (body: unknown) => Promise<{ ok: boolean; reportId?: string; error?: string }>;
  /** Ask again for the roads still missing. The list stays on screen meanwhile. Null when no list came back. */
  onLookUpMoreRoads?: () => Promise<Extract<HighInjuryNetwork, { status: "computed" }> | null>;
  lookingUpRoads?: boolean;
};

async function patchReport(reportId: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch(`/api/reports/${reportId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return { ok: true };
  const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return { ok: false, error: typeof payload?.error === "string" ? payload.error : "The report could not be saved." };
}

async function postReport(body: unknown): Promise<{ ok: boolean; reportId?: string; error?: string }> {
  const response = await fetch("/api/reports", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as { reportId?: unknown; error?: unknown } | null;
  if (response.ok && typeof payload?.reportId === "string") return { ok: true, reportId: payload.reportId };
  return { ok: false, error: typeof payload?.error === "string" ? payload.error : "The report could not be created." };
}

/** "<Project> safety action plan", shortened to fit the report title limit. */
function safetyActionPlanReportTitle(projectName: string | null | undefined): string {
  const suffix = "safety action plan";
  const name = projectName?.trim() ?? "";
  if (!name) return "Safety action plan";
  // A project already named "... Safety Action Plan" keeps its own name.
  if (name.toLowerCase().endsWith(suffix)) return name.slice(0, REPORT_TITLE_MAX_LENGTH).trim();
  return `${name.slice(0, REPORT_TITLE_MAX_LENGTH - suffix.length - 1).trim()} ${suffix}`;
}

function initialSelections(
  reports: readonly HighInjuryNetworkReportTarget[],
  reportId: string,
  ingestId: string | null,
): Record<string, string[]> {
  const plan = reports.find((report) => report.id === reportId)?.safetyActionPlan;
  if (!plan || plan.ingestId !== ingestId) return {};
  return Object.fromEntries(plan.attachments.map((attachment) => [attachment.segmentId, attachment.countermeasureIds]));
}

function holdsPlanFor(report: HighInjuryNetworkReportTarget, ingestId: string | null): boolean {
  return !!ingestId && report.safetyActionPlan?.ingestId === ingestId;
}

/**
 * Reports arrive newest first. Open the newest one holding a saved plan for
 * this crash pull, so a newer empty report does not hide the plan.
 */
function defaultReportId(reports: readonly HighInjuryNetworkReportTarget[], ingestId: string | null): string {
  return (reports.find((report) => holdsPlanFor(report, ingestId)) ?? reports[0])?.id ?? "";
}

/**
 * How many places the report's saved plan treats that the current list does
 * not show. Saving sends only listed rows, so it drops these. A plan from a
 * different crash pull counts in full: none of it is loaded here.
 */
function unlistedSavedPlanCount(
  plan: ReportSafetyActionPlan | null | undefined,
  ingestId: string | null,
  listedIds: ReadonlySet<string>,
): number {
  if (!plan) return 0;
  if (plan.ingestId !== ingestId) return plan.attachments.length;
  return plan.attachments.filter((attachment) => !listedIds.has(attachment.segmentId)).length;
}

/** The item's FHWA list status on its own line, only for an item FHWA removed. */
function ListStatus({ countermeasure }: { countermeasure: (typeof SAFETY_COUNTERMEASURES)[number] }) {
  const status = countermeasureListStatus(countermeasure);
  if (!status) return null;
  return (
    <span className="block text-muted-foreground" data-testid="safety-countermeasure-list-status">
      {status}
    </span>
  );
}

/**
 * The ranked high-injury network beside the map, with method, years, source
 * and coverage stated next to the numbers, and countermeasures a planner can
 * attach to a segment and save into a project report.
 */
export function HighInjuryNetworkPanel({
  canWriteReports,
  network,
  sourceLabel,
  areaScope = null,
  retrievalTruncated = false,
  filteredKsiTotal = null,
  seriousInjuryStatement = null,
  showOnMap,
  onShowOnMapChange,
  onFocusSegment,
  ingestId,
  reports: reportsFromPage,
  projectId = null,
  projectName = null,
  saveRequest = patchReport,
  createReportRequest = postReport,
  onLookUpMoreRoads,
  lookingUpRoads = false,
}: Props) {
  // A report created from this panel is kept here, so the plan can be saved
  // to it at once, before the page's own report list is read again.
  const [createdReport, setCreatedReport] = useState<HighInjuryNetworkReportTarget | null>(null);
  const reports = createdReport && !reportsFromPage.some((report) => report.id === createdReport.id)
    ? [...reportsFromPage, createdReport]
    : reportsFromPage;
  const [reportId, setReportId] = useState(() => defaultReportId(reports, ingestId));
  const [selections, setSelections] = useState<Record<string, string[]>>(() =>
    initialSelections(reports, defaultReportId(reports, ingestId), ingestId),
  );
  const [saveState, setSaveState] = useState<{ kind: "idle" | "saving" | "saved" | "failed"; message?: string }>({
    kind: "idle",
  });

  // The page does not reread its reports after a save, so the plan just saved
  // stands in for the report's stored plan until it does.
  const [lastSaved, setLastSaved] = useState<{ reportId: string; plan: ReportSafetyActionPlan } | null>(null);
  const [lookUpResult, setLookUpResult] = useState<string | null>(null);
  const [lookUpArea, returnFocus] = useFocusReturn<HTMLElement>();
  const { confirm, confirmDialog } = useConfirmDialog();
  const segments = useMemo(() => (network?.status === "computed" ? network.segments : []), [network]);
  // Only listed rows count. A plan saved against half-mile squares keeps its
  // square ids in `selections`, but the save sends listed rows only.
  const attachedCount = segments.filter((segment) => (selections[segment.id]?.length ?? 0) > 0).length;
  const comparisonReport = reports.find((report) => report.id === reportId && report.supportsSafetyComparison)
    ?? reports.find((report) => report.supportsSafetyComparison);
  const selectedReport = reports.find((report) => report.id === reportId);
  const planElsewhere = selectedReport && !holdsPlanFor(selectedReport, ingestId)
    ? reports.find((report) => holdsPlanFor(report, ingestId))
    : undefined;
  const unlistedCount = unlistedSavedPlanCount(
    lastSaved?.reportId === reportId ? lastSaved.plan : selectedReport?.safetyActionPlan,
    ingestId,
    new Set(segments.map((segment) => segment.id)),
  );
  const replacesWithEmpty = unlistedCount > 0 && attachedCount === 0;
  const placeWord = unlistedCount === 1 ? "place" : "places";
  const selectReport = (id: string) => {
    setReportId(id);
    setSelections(initialSelections(reports, id, ingestId));
    setSaveState({ kind: "idle" });
  };

  if (network === undefined) return null;
  if (network === null) return null;

  if (network.status === "unavailable") {
    return (
      <section data-testid="safety-hin" aria-labelledby="safety-hin-heading" className="flex flex-col gap-1">
        <h2 id="safety-hin-heading" className="text-sm font-semibold">High-injury network</h2>
        <p className="text-xs text-muted-foreground" data-testid="safety-hin-unavailable">
          {describeHighInjuryNetworkUnavailable(network.reason)}
        </p>
      </section>
    );
  }

  const measure = highInjuryNetworkMeasureLabel(network.basis, network.method);
  const perMileHeader = network.method === "road_segments" ? "Per mile" : "In square";
  const crashHeader = network.basis === "ksi" ? "Fatal / serious" : "Fatal";
  const tieNote = describeHighInjuryNetworkTie(segments);
  const itemWord = network.method === "road_segments"
    ? (attachedCount === 1 ? "segment" : "segments")
    : (attachedCount === 1 ? "square" : "squares");

  const exportInput = () => ({
    network, sourceLabel, areaScope, retrievalTruncated, generatedAt: new Date().toISOString(),
  });

  const toggle = (segmentId: string, countermeasureId: string) => {
    setSaveState({ kind: "idle" });
    setSelections((previous) => {
      const current = previous[segmentId] ?? [];
      const next = current.includes(countermeasureId)
        ? current.filter((id) => id !== countermeasureId)
        : [...current, countermeasureId];
      return { ...previous, [segmentId]: next };
    });
  };

  const lookUpMoreRoads = async () => {
    if (!onLookUpMoreRoads) return;
    // A completed search may find no road. A grid placement is not a road match.
    const before = network.method === "road_segments" ? network.crashesPlaced : 0;
    setLookUpResult(null);
    const after = await onLookUpMoreRoads();
    const found = (after?.method === "road_segments" ? after.crashesPlaced : 0) - before;
    setLookUpResult(
      !after ? "The roads could not be looked up. Your list is unchanged. Try again."
        : found > 0 ? `Named roads matched to ${counted(found, "more crash", "more crashes")}.`
          : (after.crashesNotLookedUp ?? 0) < (network.crashesNotLookedUp ?? 0)
            ? "No more crashes matched a named road."
            : "Nothing more was found. Try again later.",
    );
    // The button goes away once nothing is left to look up.
    returnFocus("look-up", "look-up-result");
  };

  const createReport = async () => {
    if (!ingestId || !projectId) return;
    const title = safetyActionPlanReportTitle(projectName);
    setSaveState({ kind: "saving" });
    const result = await createReportRequest({
      projectId,
      reportType: "project_status",
      title,
      safetyIngestSelections: [{ ingestId }],
    });
    if (!result.ok || !result.reportId) {
      setSaveState({ kind: "failed", message: result.error ?? "The report could not be created." });
      return;
    }
    setCreatedReport({ id: result.reportId, title, supportsSafetyComparison: true, safetyActionPlan: null });
    setReportId(result.reportId);
    setSaveState({ kind: "idle", message: `Created ${title}.` });
  };

  const save = async () => {
    if (!ingestId || !reportId) return;
    if (replacesWithEmpty && !(await confirm({
      headline: "Saved plan replacement",
      prompt: "Replace the saved plan with an empty one?",
      consequence: `The saved plan treats ${unlistedCount} ${placeWord} this list does not show. No listed row has countermeasures, so the report keeps none.`,
      confirmLabel: "Replace saved plan",
    }))) return;
    const attachments: SafetyActionPlanAttachment[] = segments.flatMap((segment) => {
      const ids = selections[segment.id] ?? [];
      return ids.length > 0 ? [{ segmentId: segment.id, segmentLabel: segment.label, countermeasureIds: ids }] : [];
    });
    setSaveState({ kind: "saving" });
    const result = await saveRequest(reportId, {
      safetyIngestSelections: [{ ingestId }],
      safetyActionPlan: { ingestId, attachments },
    });
    const title = reports.find((report) => report.id === reportId)?.title ?? "the report";
    if (result.ok) setLastSaved({ reportId, plan: { ingestId, attachments } });
    setSaveState(result.ok
      ? { kind: "saved", message: `Saved to ${title}.` }
      : { kind: "failed", message: result.error ?? "The report could not be saved." });
  };

  return (
    <section data-testid="safety-hin" aria-labelledby="safety-hin-heading" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="safety-hin-heading" className="text-sm font-semibold">High-injury network</h2>
        <label className="flex items-center gap-1 text-xs">
          <input
            data-nothing-to-save
            type="checkbox"
            checked={showOnMap}
            onChange={(event) => onShowOnMapChange(event.target.checked)}
            data-testid="safety-hin-show-on-map"
          />
          Show on map
        </label>
      </div>
      <p className="text-xs font-medium" data-testid="safety-hin-measure">{measure}</p>
      {/* THIS PANEL'S OWN TOTAL, WITH ITS SCOPE IN THE LABEL (KI-2026-08-31-014).
          It counts every crash of the ranked severities in the requested
          years, whatever the page's other filters say, so it can differ from
          the headline above. Where both are on screen, the next line says why. */}
      <p className="text-xs" data-testid="safety-hin-total">
        <span className="font-medium">
          {network.crashesConsidered.toLocaleString("en-US")} {highInjuryNetworkCrashWord(network.basis)} considered
        </span>{" "}
        ({areaScope ? `${areaScope} · ` : ""}years below · other filters not applied)
      </p>
      {filteredKsiTotal !== null && network.basis === "ksi" ? (
        <p className="text-xs text-muted-foreground" data-testid="safety-hin-reconciliation">
          {filteredKsiTotal === network.crashesConsidered
            ? `The total above counts the same ${filteredKsiTotal.toLocaleString("en-US")} crashes.`
            : `The total above (${filteredKsiTotal.toLocaleString("en-US")}) applies all your filters; this one (${network.crashesConsidered.toLocaleString("en-US")}) applies only the year filter.`}
          {seriousInjuryStatement ? ` ${seriousInjuryStatement}` : ""}
        </p>
      ) : null}
      {comparisonReport && ingestId ? <Link className="text-xs underline" href={`/reports/${comparisonReport.id}?safetyComparison=1&safetyIngestId=${encodeURIComponent(ingestId)}`}>
        Review No Build, alternatives and applicability in this report
      </Link> : canWriteReports && (reports.length > 0 || !projectId) ? <Link className="text-xs underline" href={withPlanningContext("/reports", projectId)}>Choose or create a project-status report for Safety comparison</Link> : null}

      {segments.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="safety-hin-empty">
          {network.crashesConsidered === 0
            ? describeHighInjuryNetworkCoverage(network)
            : "No crash could be placed on a road piece, so nothing is ranked. That is not a finding that the roads are safe."}
        </p>
      ) : (
        <>
        {tieNote ? (
          <p className="text-xs font-medium" data-testid="safety-hin-tie">{tieNote}</p>
        ) : null}
        <table className="w-full text-xs" data-testid="safety-hin-table">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-1 font-medium">No.</th>
              <th scope="col" className="py-1 pr-1 font-medium">Rank</th>
              <th scope="col" className="py-1 pr-1 font-medium">{network.method === "road_segments" ? "Road" : "Area"}</th>
              <th scope="col" className="py-1 pr-1 text-right font-medium">Miles</th>
              <th scope="col" className="py-1 pr-1 text-right font-medium">{crashHeader}</th>
              <th scope="col" className="py-1 text-right font-medium">{perMileHeader}</th>
            </tr>
          </thead>
          <tbody>
            {segments.map((segment, index) => {
              const chosen = selections[segment.id] ?? [];
              const location = describeHighInjuryNetworkLocation(segment.geometry);
              return (
                <tr key={segment.id} className="border-t border-border/60 align-top" data-testid="safety-hin-row">
                  <td className="py-1 pr-1 tabular-nums">{index + 1}</td>
                  <td className="py-1 pr-1">{segment.tied ? `${segment.rank}=` : segment.rank}</td>
                  <td className="py-1 pr-1">
                    <button
                      type="button"
                      className="text-left underline underline-offset-2"
                      onClick={() => onFocusSegment(segment)}
                      aria-label={`Show ${segment.label} on map`}
                    >
                      {segment.label}
                    </button>
                    {location ? (
                      <span className="block text-muted-foreground tabular-nums" data-testid="safety-hin-location">{location}</span>
                    ) : null}
                    <details className="mt-1" data-testid="safety-hin-treatments">
                      <summary className="cursor-pointer text-muted-foreground">
                        Countermeasures{canWriteReports ? ` (${chosen.length})` : ""}
                      </summary>
                      {treatmentGroups(segment.patterns).map(({ label, items }) => (
                        <fieldset key={label} className="mt-2 min-w-0">
                          <legend className="font-medium">{label}</legend>
                          <ul className="mt-1 flex flex-col gap-1">
                            {items.map((countermeasure) => (
                              <li key={countermeasure.id}>
                                <label className="flex items-start gap-1">
                                  {canWriteReports ? (
                                    <input
                                      type="checkbox"
                                      checked={chosen.includes(countermeasure.id)}
                                      onChange={() => toggle(segment.id, countermeasure.id)}
                                    />
                                  ) : null}
                                  <span>
                                    {countermeasure.name}
                                    <ListStatus countermeasure={countermeasure} />
                                  </span>
                                </label>
                              </li>
                            ))}
                          </ul>
                        </fieldset>
                      ))}
                    </details>
                  </td>
                  <td className="py-1 pr-1 text-right tabular-nums">
                    {segment.lengthMiles === null ? "n/a" : segment.lengthMiles.toFixed(2)}
                  </td>
                  <td className="py-1 pr-1 text-right tabular-nums">
                    {segment.seriousInjuryCrashCount === null
                      ? segment.fatalCrashCount
                      : `${segment.fatalCrashCount} / ${segment.seriousInjuryCrashCount}`}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {segment.crashesPerMile === null ? segment.crashCount : segment.crashesPerMile.toFixed(1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadText(
              buildHighInjuryNetworkCsv(exportInput()),
              highInjuryNetworkFilename(network.years, "csv"),
              "text/csv;charset=utf-8",
            )}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Network table (CSV)
          </button>
          <button
            type="button"
            onClick={() => downloadGeojson(
              buildHighInjuryNetworkGeoJson(exportInput()),
              highInjuryNetworkFilename(network.years, "geojson"),
            )}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Network map layer (GeoJSON)
          </button>
        </div>
        </>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs text-muted-foreground" data-testid="safety-hin-facts">
        <dt className="font-medium text-foreground">Method</dt>
        <dd>{describeHighInjuryNetworkMethod(network.method, network.parameters)}</dd>
        <dt className="font-medium text-foreground">Years</dt>
        <dd>{describeHighInjuryNetworkYears(network.years)}</dd>
        <dt className="font-medium text-foreground">Source</dt>
        <dd>
          {sourceLabel ?? "Crash source not recorded"}
          {network.roadSources.length > 0 ? `. Road lines: ${network.roadSources.join("; ")}` : ""}
        </dd>
        <dt className="font-medium text-foreground">Coverage</dt>
        <dd ref={lookUpArea}>
          {describeHighInjuryNetworkCoverage(network, "")}
          {network.crashesNotLookedUp && !network.lookUpBlocked && onLookUpMoreRoads ? (
            <button
              type="button"
              data-focus-key="look-up"
              onClick={() => void lookUpMoreRoads()}
              disabled={lookingUpRoads}
              className="mt-1 block rounded-md border px-2 py-1 font-semibold text-foreground"
            >
              {lookingUpRoads ? "Looking up roads…" : "Look up more roads"}
            </button>
          ) : null}
          {network.crashesNotLookedUp || lookUpResult ? (
            <p role="status" tabIndex={-1} data-focus-key="look-up-result" className="mt-1 font-medium text-foreground empty:hidden">
              {lookUpResult}
            </p>
          ) : null}
        </dd>
      </dl>

      <details className="text-xs" data-testid="safety-countermeasure-list">
        <summary className="cursor-pointer font-medium">
          Countermeasure list ({SAFETY_COUNTERMEASURES.length})
        </summary>
        <table className="mt-1 w-full">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 pr-1 font-medium">Countermeasure</th>
              <th scope="col" className="py-1 pr-1 font-medium">Crash types</th>
              <th scope="col" className="py-1 font-medium">CMF entries</th>
            </tr>
          </thead>
          <tbody>
            {SAFETY_COUNTERMEASURES.map((countermeasure) => (
              <tr key={countermeasure.id} className="border-t border-border/60 align-top">
                <td className="py-1 pr-1">
                  <a href={countermeasure.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    {countermeasure.name}
                  </a>
                  <ListStatus countermeasure={countermeasure} />
                </td>
                <td className="py-1 pr-1">
                  {countermeasure.crashTypes.map((type) => COUNTERMEASURE_CRASH_TYPE_LABELS[type]).join(", ")}
                </td>
                <td className="py-1" data-testid="safety-countermeasure-cmf">
                  {countermeasure.cmf
                    ? countermeasure.cmf.value
                    : countermeasure.cmfEntries
                      ? countermeasure.cmfEntries.map((entry, index) => (
                        <span key={entry.id}>
                          {index > 0 ? ", " : ""}
                          <a href={entry.url} target="_blank" rel="noreferrer" title={countermeasure.cmfNote} className="underline underline-offset-2">
                            {entry.id}
                          </a>
                        </span>
                      ))
                      : "[VERIFY]"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-muted-foreground">{describeCountermeasureSource()}</p>
        <p className="text-muted-foreground">{SAFETY_COUNTERMEASURE_FILE.cmfPolicy}</p>
      </details>

      {/* Shown even when nothing is ranked. A small place can have no fatal or
          serious-injury crash in the window, and the saved plan is what the
          report's action plan section and the SS4A seed read; hiding the save
          left those places no way to record the plan at all. */}
      {!canWriteReports ? <ReadOnlyAccessNote /> : ingestId && reports.length > 0 ? (
          <div className="flex flex-col gap-1 text-xs" data-testid="safety-hin-save">
            {unlistedCount > 0 && (
              <p className="font-medium" data-testid="safety-hin-unlisted-plan">
                The saved plan treats {unlistedCount} {placeWord} this list does not show. Saving replaces it.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="safety-hin-report" className="font-medium">Save to report</label>
              <select
                id="safety-hin-report"
                value={reportId}
                onChange={(event) => selectReport(event.target.value)}
                className="min-w-0 max-w-full rounded-md border border-border bg-background px-2 py-1"
              >
                {reports.map((report) => (
                  <option key={report.id} value={report.id}>{report.title}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={save}
                disabled={saveState.kind === "saving"}
                className="rounded-md border border-primary/30 px-3 py-1 font-semibold text-primary"
              >
                {saveState.kind === "saving"
                  ? "Saving"
                  : replacesWithEmpty
                    ? "Replace saved plan"
                    : segments.length === 0
                    ? "Save plan with no ranked segments"
                    : `Save ${attachedCount} ${itemWord}`}
              </button>
            </div>
            {planElsewhere && (
              <p data-testid="safety-hin-plan-elsewhere">
                The saved plan is in {planElsewhere.title}.{" "}
                <button type="button" className="underline" onClick={() => selectReport(planElsewhere.id)}>
                  Switch
                </button>
              </p>
            )}
            <p className="text-muted-foreground">
              Saving also selects this crash acquisition as the report&apos;s crash evidence.
            </p>
            {saveState.message && (
              <p
                role="status"
                className={saveState.kind === "failed" ? "text-destructive" : "text-muted-foreground"}
              >
                {saveState.message}
              </p>
            )}
          </div>
        ) : ingestId && projectId ? (
          <div className="flex flex-col gap-1 text-xs" data-testid="safety-hin-create-report">
            <p className="text-muted-foreground">Countermeasures are saved in a report.</p>
            <button
              type="button"
              onClick={createReport}
              disabled={saveState.kind === "saving"}
              className="self-start rounded-md border border-primary/30 px-3 py-1 font-semibold text-primary"
            >
              {saveState.kind === "saving" ? "Creating" : "Create safety action plan report"}
            </button>
            {saveState.message && (
              <p role="status" className={saveState.kind === "failed" ? "text-destructive" : "text-muted-foreground"}>
                {saveState.message}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground" data-testid="safety-hin-save-unavailable">
            To save countermeasures, open Safety from a project.
          </p>
        )}
      {confirmDialog}
    </section>
  );
}
