import { randomUUID } from "node:crypto";
import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import {
  ArrowRight,
  FolderKanban,
  Layers,
  Link2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { DataHubRecordComposer } from "@/components/data-hub/data-hub-record-composer";
import { GtfsIngestPanel } from "@/components/data-hub/gtfs-ingest-panel";
import { gtfsManagedClientMode } from "@/lib/gtfs/managed-ui-config";
import { TitleViServiceEquityPanel } from "@/components/data-hub/title-vi-service-equity-panel";
import { WorkspaceGisManager } from "@/components/workspace-gis/workspace-gis-manager";
import {
  HOME_GEOGRAPHY_COLUMNS,
  homeGeographyBbox,
  parseWorkspaceHomeGeography,
} from "@/lib/workspaces/home-geography";
import { navLabel } from "@/components/nav/nav-registry";
import { FigureRow } from "@/components/ui/figure-row";
import { PageHeader } from "@/components/ui/page-header";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  datasetMapFacts,
  resolveDatasetDependentOutputContext,
  toneForDatasetDependentOutputLevel,
} from "@/lib/data-sources/dataset-dependent-output-context";
import {
  resolveDatasetLineageReadiness,
  toneForDatasetLineageReadiness,
} from "@/lib/data-sources/dataset-lineage-readiness";
import { resolveDatasetTrustLabel, toneForDatasetTrustLevel } from "@/lib/data-sources/dataset-provenance";
import { datasetCheck, describeRefreshJobStatus } from "@/lib/data-sources/refresh-log";
import { createClient } from "@/lib/supabase/server";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { BODY_LIMITS } from "@/lib/http/body-limit";
import { filterToCurrentReadyVersion } from "@/lib/gtfs/persist";
import {
  describeTransitFeedRegistry,
  type TransitFeedRow,
  type TransitFeedVersionRow,
} from "@/lib/transit/feed-registry-card";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { moduleMetadata } from "@/lib/ui/page-title";
import { ReadFailureLog, type ReadResultLike } from "@/lib/ui/read-failures";
import {
  formatHandoutDay,
  formatWorkspaceRecordTime,
  verifiedCalendar,
  todayInWorkspace,
  type WorkspaceCalendar,
} from "@/lib/time/workspace-calendar";
import { titleize } from "@/lib/ui/value-label";

export const metadata = moduleMetadata("Data hub");

type ConnectorRow = {
  id: string;
  key: string;
  display_name: string;
  source_type: string;
  category: string;
  status: string;
  cadence: string;
  auth_mode: string;
  endpoint_url: string | null;
  owner_label: string | null;
  description: string | null;
  policy_monitor_enabled: boolean;
  last_sync_at: string | null;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error_message: string | null;
  updated_at: string;
};

type DatasetRow = {
  id: string;
  connector_id: string | null;
  name: string;
  status: string;
  geography_scope: string;
  geometry_attachment: string;
  thematic_metric_key: string | null;
  thematic_metric_label: string | null;
  coverage_summary: string | null;
  vintage_label: string | null;
  source_url: string | null;
  license_label: string | null;
  citation_text: string | null;
  schema_version: string | null;
  checksum: string | null;
  row_count: number | null;
  refresh_cadence: string;
  last_refreshed_at: string | null;
  notes: string | null;
  updated_at: string;
};

type RefreshJobRow = {
  id: string;
  connector_id: string | null;
  dataset_id: string | null;
  job_name: string;
  job_type: string;
  status: string;
  refresh_mode: string;
  started_at: string | null;
  completed_at: string | null;
  records_written: number | null;
  triggered_by_label: string | null;
  error_summary: string | null;
  created_at: string;
};

/**
 * Just enough of a PostgREST builder for the current-version read to compile.
 *
 * See the comment at the call site: the full builder type sent `tsc` into
 * TS2589 when `filterToCurrentReadyVersion`'s generic was instantiated against
 * it inside a `Promise.all`. The Supabase clients in this repo are untyped by
 * convention anyway, so nothing is lost by naming the two methods used.
 */
type CurrentVersionQuery = {
  eq: (column: string, value: never) => CurrentVersionQuery;
  limit: (count: number) => Promise<{ data: unknown; error: { message: string } | null }>;
};

type DatasetProjectLinkRow = {
  dataset_id: string;
  project_id: string;
  relationship_type: string;
  linked_at: string;
};

type ProjectRow = {
  id: string;
  name: string;
  status: string;
  delivery_phase: string | null;
  updated_at: string;
};

/**
 * A stored time on the workspace's clock, with the zone named. Formatting on
 * the server's own clock showed 10:00 a.m. as 8:00 a.m. to a planner two zones
 * east of the server, with nothing to say which clock it was.
 */
function recordTimeFormatter(calendar: WorkspaceCalendar | null) {
  return (value: string | null | undefined): string =>
    value ? formatWorkspaceRecordTime(value, calendar) : "Unknown";
}

function toneForConnectorStatus(status: string): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "active") return "success";
  if (status === "degraded") return "warning";
  if (status === "offline") return "danger";
  if (status === "draft") return "neutral";
  return "neutral";
}

function toneForDatasetStatus(status: string): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "ready") return "success";
  if (status === "refreshing") return "info";
  if (status === "stale") return "warning";
  if (status === "error") return "danger";
  if (status === "archived") return "neutral";
  return "neutral";
}

/** The newest rows, with the rest one click away. */
function FoldedRecordList({ rows, limit, noun }: { rows: ReactNode[]; limit: number; noun: string }) {
  const folded = rows.length - limit;
  return (
    <>
      <div className="mt-5 module-record-list">{rows.slice(0, limit)}</div>
      {folded > 0 ? (
        <details className="rtp-cycle-more mt-3">
          <summary>
            {folded.toLocaleString("en-US")} more {folded === 1 ? noun : `${noun}s`}
          </summary>
          <div className="mt-3 module-record-list">{rows.slice(limit)}</div>
        </details>
      ) : null}
    </>
  );
}

export default async function DataHubPage({ searchParams }: {
  searchParams?: Promise<{ checks?: string | string[] }>;
} = {}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership) {
    return (
      <section className="module-page">
        <article className="module-intro-card">
          <div className="module-intro-kicker">
            <ShieldAlert className="h-3.5 w-3.5" />
            Data hub
          </div>
          <div className="module-intro-body">
            <h1 className="module-intro-title">Workspace access required</h1>
            <p className="module-intro-description">
              Sign in, or create a workspace first. Datasets belong to a workspace, so there is nothing to show until
              you are in one.
            </p>
          </div>
          <div className="module-inline-list mt-5">
            <Link href="/projects" className="module-inline-item transition hover:text-primary">
              Open Projects
            </Link>
            <Link href="/dashboard" className="module-inline-item transition hover:text-primary">
              Back to the dashboard
            </Link>
          </div>
        </article>
      </section>
    );
  }

  const workspaceId = membership.workspace_id;
  const readOnly = isReadOnlyWorkspaceRole(membership.role);

  /*
    The workspace's own geography, read for ONE thing: narrowing the
    coordinate-system picker in the map-layer uploader below.

    Its absence is a real state, not an error — plenty of workspaces have never
    stated a geography — and it is passed down as `null`, whereupon the picker
    tells the planner its list is not narrowed to their area. Substituting a
    default place here would be the "nothing is hardcoded" rule broken in the
    one spot where a wrong answer costs the most: a coordinate-system shortlist
    for somebody else's state.
  */
  const workspaceGeographyRead = await supabase
    .from("workspaces")
    .select(HOME_GEOGRAPHY_COLUMNS)
    .eq("id", workspaceId)
    .maybeSingle();
  /*
    A FAILED READ IS NOT "NO GEOGRAPHY STATED", and collapsing the two here
    would put a false sentence in front of the planner at the worst possible
    moment. `null` reaches the coordinate-system picker as "this workspace has
    not stated a geography" — a statement about their configuration. If the
    query merely failed, that statement is simply untrue, and the planner would
    go looking for a setting that is already set.

    So the failure is carried separately and the picker says which of the two it
    is looking at. This is the shape `a-page-may-not-discard-a-read-error`
    exists to enforce, and it caught this exact ternary.
  */
  const reads = new ReadFailureLog();
  const workspaceGeographyUnreadable = reads.check(
    "this workspace's own geography",
    workspaceGeographyRead
  );
  const workspaceHomeGeography = workspaceGeographyUnreadable
    ? null
    : homeGeographyBbox(parseWorkspaceHomeGeography(workspaceGeographyRead.data));
  const workspaceHomeBbox: [number, number, number, number] | null = workspaceHomeGeography
    ? [
        workspaceHomeGeography.minLon,
        workspaceHomeGeography.minLat,
        workspaceHomeGeography.maxLon,
        workspaceHomeGeography.maxLat,
      ]
    : null;

  /**
   * BUILT OUTSIDE THE `Promise.all`, AND CAST DOWN TO WHAT IT IS USED AS.
   *
   * `filterToCurrentReadyVersion` is generic over the PostgREST builder, and
   * instantiating that generic against a `Promise.all` tuple made `tsc` give up
   * with TS2589 ("type instantiation is excessively deep") — the recurring
   * Supabase-client-into-a-generic trigger this repo has hit before. The chain
   * is unchanged at runtime, and it is deliberately still routed through
   * `filterToCurrentReadyVersion` rather than hand-written `.eq()` calls,
   * because that function is the codebase's single expression of "the version
   * this workspace analyses with".
   */
  const transitFeedVersionsQuery = filterToCurrentReadyVersion(
    supabase
      .from("gtfs_feed_versions")
      .select(
        "id, feed_id, workspace_id, service_start_date, service_end_date, route_service_level_rows, stop_service_level_rows"
      )
      .eq("workspace_id", workspaceId) as unknown as CurrentVersionQuery
  ).limit(200);

  const [
    connectorsResult,
    datasetsResult,
    refreshJobsResult,
    projectsResult,
    datasetLinksResult,
    transitFeedsResult,
    transitFeedVersionsResult,
  ] = await Promise.all([
    // Read to the end, because one request stops at 1,000 rows and the figures,
    // lookups and dropdowns below are only right over the whole list.
    readEveryPageAsResult<ConnectorRow>(
      (from, to) =>
        supabase
          .from("data_connectors")
          .select(
            "id, key, display_name, source_type, category, status, cadence, auth_mode, endpoint_url, owner_label, description, policy_monitor_enabled, last_sync_at, last_success_at, last_error_at, last_error_message, updated_at"
          )
          .eq("workspace_id", workspaceId)
          .order("updated_at", { ascending: false })
          .order("id")
          .range(from, to),
      "The connector list could not be read to the end."
    ),
    readEveryPageAsResult<DatasetRow>(
      (from, to) =>
        supabase
          .from("data_datasets")
          .select(
            "id, connector_id, name, status, geography_scope, geometry_attachment, thematic_metric_key, thematic_metric_label, coverage_summary, vintage_label, source_url, license_label, citation_text, schema_version, checksum, row_count, refresh_cadence, last_refreshed_at, notes, updated_at"
          )
          .eq("workspace_id", workspaceId)
          .order("updated_at", { ascending: false })
          .order("id")
          .range(from, to),
      "The dataset list could not be read to the end."
    ),
    readEveryPageAsResult<RefreshJobRow>(
      (from, to) =>
        supabase
          .from("data_refresh_jobs")
          .select(
            "id, connector_id, dataset_id, job_name, job_type, status, refresh_mode, started_at, completed_at, records_written, triggered_by_label, error_summary, created_at"
          )
          .eq("workspace_id", workspaceId)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      "The refresh list could not be read to the end."
    ),
    readEveryPageAsResult<ProjectRow>(
      (from, to) =>
        supabase
          .from("projects")
          .select("id, name, status, delivery_phase, updated_at")
          .eq("workspace_id", workspaceId)
          .order("updated_at", { ascending: false })
          .order("id")
          .range(from, to),
      "The project list could not be read to the end."
    ),
    readEveryPageAsResult<DatasetProjectLinkRow>(
      (from, to) =>
        supabase
          .from("data_dataset_project_links")
          .select("dataset_id, project_id, relationship_type, linked_at, data_datasets!inner(workspace_id)")
          .eq("data_datasets.workspace_id", workspaceId)
          .order("linked_at", { ascending: false })
          .order("dataset_id")
          .order("project_id")
          .range(from, to),
      "The dataset links could not be read to the end."
    ),
    // `.eq("workspace_id", workspaceId)` is not optional here, and it is the
    // one filter on this page whose absence would not look like a bug.
    // `gtfs_feeds.workspace_id` is NULLABLE and a null means a PUBLIC preloaded
    // feed (see 20260219000001_gtfs_schema.sql), so an unscoped read would
    // hand this workspace a stranger's agency and present it as their own.
    // `describeTransitFeedRegistry` re-checks the id for the same reason.
    supabase
      .from("gtfs_feeds")
      .select("id, workspace_id, agency_name, status, loaded_at")
      .eq("workspace_id", workspaceId)
      .order("loaded_at", { ascending: false }),
    // THE SERVICE WINDOW, WHICH IS THE FACT THE FEED ROW CANNOT TELL YOU.
    //
    // `gtfs_feeds.status = 'loaded'` describes the INGEST. Whether the schedule
    // inside the feed is still running lives on the version row, and on real
    // catalog feeds it usually is NOT — three of four Sacramento-area feeds
    // measured on 2026-08-05 had ended, SacRT's sixteen months earlier. So the
    // card reads `service_end_date` and says so, and this projection is where
    // dropping that column would be caught (the clients are untyped; a missing
    // column renders `undefined` with every test green).
    //
    // `filterToCurrentReadyVersion` is the codebase's one expression of "the
    // version this workspace analyses with" — `is_current` AND `status =
    // 'ready'` together, because either alone is wrong in a different direction.
    transitFeedVersionsQuery,
  ]);

  // A fresh server read invalidates dependent service evidence even when a
  // changed feed lies beyond this page's bounded current-version list.
  const transitFeedRevision = JSON.stringify({
    read: randomUUID(),
    versionIds: transitFeedVersionsResult.error ? null :
      ((transitFeedVersionsResult.data ?? []) as Array<{ id: string }>).map(version => version.id).sort(),
  });

  // An update that is not installed yet has its own notice; anything else that
  // failed is named in the read-failure notice. Neither may render as zero.
  const migrationPending = [
    connectorsResult,
    datasetsResult,
    refreshJobsResult,
    projectsResult,
    datasetLinksResult,
    transitFeedsResult,
    transitFeedVersionsResult,
  ].some((result) => looksLikePendingSchema(result.error?.message));
  const unread = (label: string, result: ReadResultLike): boolean =>
    looksLikePendingSchema(result?.error?.message) || reads.check(label, result);
  const connectorsUnread = unread("source connections", connectorsResult);
  const datasetsUnread = unread("datasets", datasetsResult);
  const refreshJobsUnread = unread("recorded refreshes", refreshJobsResult);
  const projectsUnread = unread("projects", projectsResult);
  const linksUnread = unread("project links", datasetLinksResult) || projectsUnread;

  const connectors = connectorsResult.data ?? [];
  const datasets = datasetsResult.data ?? [];
  const refreshJobs = refreshJobsResult.data ?? [];
  const projects = projectsResult.data ?? [];

  const connectorMap = new Map(connectors.map((connector) => [connector.id, connector]));
  const datasetMap = new Map(datasets.map((dataset) => [dataset.id, dataset]));
  const projectMap = new Map(projects.map((project) => [project.id, project]));
  const datasetLinksByDataset = new Map<string, Array<{ project: ProjectRow; relationshipType: string }>>();
  const incompleteLinks = new Set<string>();
  const latestRefreshJobByDataset = new Map<string, RefreshJobRow>();
  const completedByDataset = new Map<string, string[]>();

  refreshJobs.forEach((job) => {
    if (job.dataset_id && job.status === "succeeded") {
      const moment = job.completed_at ?? job.created_at;
      const moments = completedByDataset.get(job.dataset_id);
      if (moments) moments.push(moment);
      else completedByDataset.set(job.dataset_id, [moment]);
    }
    if (!job.dataset_id || latestRefreshJobByDataset.has(job.dataset_id)) return;
    latestRefreshJobByDataset.set(job.dataset_id, job);
  });

  (datasetLinksResult.data ?? []).forEach((link) => {
    const project = projectMap.get(link.project_id);
    if (!project) {
      incompleteLinks.add(link.dataset_id);
      return;
    }
    const current = datasetLinksByDataset.get(link.dataset_id) ?? [];
    current.push({ project, relationshipType: link.relationship_type });
    datasetLinksByDataset.set(link.dataset_id, current);
  });

  const activeConnectors = connectors.filter((connector) => connector.status === "active").length;
  const monitoredConnectors = connectors.filter((connector) => connector.policy_monitor_enabled).length;
  const staleDatasets = datasets.filter((dataset) => dataset.status === "stale" || dataset.status === "error").length;
  const runningJobs = refreshJobs.filter((job) => job.status === "running" || job.status === "queued").length;

  /**
   * The transit-feed card is READ, not written.
   *
   * It used to be a constant reading "Transit feed storage already exists in
   * the current architecture and can fold into this registry" — a description
   * of nine empty tables, presented beside real registries under the heading
   * "Visible system component". A planner who believed that card went looking
   * for a button that had never existed. It then said the opposite, that there
   * was no upload path at all — true when written, and false the moment the
   * `/api/gtfs/*` lane and the panel below shipped. It now states what a read of
   * `gtfs_feeds` and its current version rows actually supports, INCLUDING
   * whether the schedule in the adopted feed has expired.
   */
  // Whether a schedule has ended is judged on the workspace's calendar day.
  const loadedCalendar = await todayInWorkspace(supabase, workspaceId);
  const todayIso = loadedCalendar.today;
  // A calendar that could not be read is UTC and says so, in the list and in
  // the run form alike.
  const workspaceCalendar: WorkspaceCalendar | null = loadedCalendar.readError
    ? null
    : { timeZone: loadedCalendar.timeZone, source: loadedCalendar.source };
  const fmtDateTime = recordTimeFormatter(workspaceCalendar);
  const checkCalendar = verifiedCalendar(loadedCalendar);
  const dueOnly = (await searchParams)?.checks === "due";
  const checked = datasets.map(dataset => ({
    dataset,
    check: datasetCheck(dataset, refreshJobsUnread ? null : completedByDataset.get(dataset.id) ?? [], todayIso, checkCalendar?.timeZone ?? null),
  }));
  const due = checked.filter(row => row.check.state === "due");
  const unknownDates = checked.filter(row => row.check.state === "unknown").length;
  const visibleDatasets = dueOnly ? due : checked;
  const transitFeedCard = describeTransitFeedRegistry({
    workspaceId,
    readFailed: Boolean(transitFeedsResult.error),
    feeds: (transitFeedsResult.data ?? []) as TransitFeedRow[],
    // BOTH READS REPORT THEIR OWN FAILURE, because they are two statements
    // against two tables and either can fail alone. This page passed only the
    // first, and collapsed the second with `data ?? []` — so a failed version
    // read printed "No ingest of this feed has been adopted yet" beside a green
    // "loaded" badge and silently dropped the expired-schedule warning. A
    // question the database did not answer is not an answer of none, and that
    // is as true of the version table as of the feed table.
    versionReadFailed: Boolean(transitFeedVersionsResult.error),
    currentVersions: (transitFeedVersionsResult.data ?? []) as TransitFeedVersionRow[],
    today: todayIso,
    formatTimestamp: fmtDateTime,
  });

  /**
   * Only the transit card carries a kicker, because it is the only card backed
   * by a read: a workspace with no feed, or one whose registry read failed, is
   * told so.
   */
  const liveFoundations: Array<{
    label: string;
    detail: string;
    tone: "info" | "success" | "warning" | "neutral";
    kicker: string | null;
  }> = [
    {
      label: "Census / ACS",
      detail: "Used in Corridor analysis.",
      tone: "success",
      kicker: null,
    },
    {
      label: transitFeedCard.label,
      detail: transitFeedCard.detail,
      tone: transitFeedCard.tone,
      // "Schema only — no ingest path yet" was the honest kicker while nothing
      // could bring a feed in. The ingest lane exists now, so a workspace with
      // no feed is looking at an empty registry with a working front door, not
      // at absent software.
      kicker:
        transitFeedCard.state === "feed-present"
          ? null
          : transitFeedCard.state === "read-failed"
            ? "Could not be read"
            : "No feed added yet",
    },
    {
      label: "Crash / safety inputs",
      detail: "Used in Safety and Corridor analysis.",
      tone: "neutral",
      kicker: null,
    },
  ];

  return (
    <section className="module-page">
      <CartographicSurfaceWide />
      <PageHeader
        title={navLabel("/data-hub")}
        description="Where your data comes from, when it was refreshed, and which projects rely on it."
      >
      <FigureRow
        label="Data figures"
        figures={[
          {
            label: "Datasets",
            value: datasetsUnread ? null : datasets.length,
            note: `${staleDatasets} need attention`,
          },
          {
            label: "Connectors",
            value: connectorsUnread ? null : connectors.length,
            note: `${activeConnectors} active, ${monitoredConnectors} to check`,
          },
          {
            label: "Refreshes recorded",
            value: refreshJobsUnread ? null : refreshJobs.length,
            note: `${runningJobs} queued or running`,
          },
        ]}
      />
      </PageHeader>

      {migrationPending ? (
        <article className="module-alert">
          <div className="flex items-start gap-3 text-sm">
            <ShieldAlert className="mt-0.5 h-4.5 w-4.5 shrink-0" />
            <div>
              <p className="font-semibold">The latest Data hub database update has not been applied yet.</p>
              <p className="mt-1 opacity-90">
                Records stay unavailable until it is.
              </p>
            </div>
          </div>
        </article>
      ) : null}

      <ReadFailureNotice reads={reads} />

      {/*
        THE FEED CARD ABOVE NOW POINTS SOMEWHERE. It says a feed can be added
        "in the transit feed panel on this page" — this is that panel, and the
        two must move together: if it is ever removed from here, the card's
        sentence goes back to sending a planner looking for a control that is
        not there.

        `BODY_LIMITS.gtfsFeedRaw` is read on the SERVER and passed down.
        `@/lib/http/body-limit` pulls `next/server` into whatever imports it, so
        a client component may not read it directly.
      */}
      <GtfsIngestPanel
        key={`transit:${workspaceId}:${user.id}`}
        managed={gtfsManagedClientMode(workspaceId, user.id)}
        workspaceId={workspaceId}
        maxUploadBytes={BODY_LIMITS.gtfsFeedRaw}
        today={todayIso}
        readOnly={isReadOnlyWorkspaceRole(membership.role)}
      />

      {/*
        Mounted directly beneath the feed it analyses. The tract-service join is
        computed at ingest by that panel's work, so a planner who has just added
        their operator's feed is one screen away from the equity comparison it
        makes possible — rather than the capability existing with no route to it,
        which is this repository's most-repeated defect class.
      */}
      <TitleViServiceEquityPanel
        key={`equity:${workspaceId}:${user.id}`}
        feedVersionRevision={transitFeedRevision}
        workspaceId={workspaceId}
        today={todayIso}
        readOnly={isReadOnlyWorkspaceRole(membership.role)}
      />

      {/*
        The Data hub makes agency GIS layers available in Safety, Aerial
        and Corridor analysis. A planner can upload a layer once and
        compare it with other evidence throughout the product.

        The Corridor analysis sentence used to say the opposite, and this file
        is where the correction had to land. Explore builds its own Mapbox
        instance and the shell backdrop suppresses itself there, so the one page
        a planner opens IN ORDER TO READ A MAP was the one page their own layers
        never reached. It now calls the same binding the shell does
        (`use-workspace-gis-map-binding`), with its own anchor so the agency's
        reference layers sit beneath the corridor rather than over it.

        The workspace's home geography is passed down for ONE purpose: narrowing
        the coordinate-system picker for a shapefile that carries no .prj, from
        every system OpenPlan holds to the few dozen defined to cover this
        agency's area. A workspace that has stated no geography passes `null` and
        the picker says its list is not narrowed to anywhere — never a
        substituted place.
      */}
      <section className="module-section-surface" aria-label="Your map layers">
        <div className="module-section-header">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
              <Layers className="h-5 w-5" />
            </span>
            <div className="module-section-heading">
              <h2 className="module-section-title">Agency GIS files</h2>
            </div>
          </div>
        </div>
        <p className="module-summary-detail">
          Upload a GeoJSON, KML, KMZ or zipped shapefile and it becomes a layer you can switch on
          from the Layers panel on Safety and Aerial, and from the map layers panel in Corridor
          Analysis. Old files are expected: a State Plane
          shapefile in feet with no .prj works. OpenPlan asks which coordinate system it is in
          rather than guessing, and shows you where it lands before storing anything.
        </p>
        <WorkspaceGisManager
          homeGeography={workspaceHomeBbox}
          homeGeographyUnreadable={workspaceGeographyUnreadable}
          readOnly={isReadOnlyWorkspaceRole(membership.role)}
        />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                <Link2 className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Source connections</h2>
              </div>
            </div>
          </div>

          {connectorsUnread ? (
            <div className="module-empty-state mt-5 text-sm">Source connections are unavailable.</div>
          ) : connectors.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">
              No sources registered yet.
              {readOnly ? null : (
                <div className="mt-3">
                  <a href="#register-data-source" className="inline-flex items-center rounded border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted/40">
                    Register a data source
                  </a>
                </div>
              )}
            </div>
          ) : (
            <FoldedRecordList
              limit={8}
              noun="connector"
              rows={connectors.map((connector) => (
                <div key={connector.id} className="module-record-row">
                  <div className="module-record-head">
                    <div className="module-record-main">
                      <div className="module-record-kicker">
                        <StatusBadge tone={toneForConnectorStatus(connector.status)}>{titleize(connector.status)}</StatusBadge>
                        <StatusBadge tone="info">{titleize(connector.source_type)}</StatusBadge>
                        <StatusBadge tone="neutral">{titleize(connector.cadence)}</StatusBadge>
                        {connector.policy_monitor_enabled ? <StatusBadge tone="warning">Policy monitor</StatusBadge> : null}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <h3 className="module-record-title">{connector.display_name}</h3>
                          <p className="module-record-stamp">Updated {fmtDateTime(connector.updated_at)}</p>
                        </div>
                        <p className="module-record-summary line-clamp-2">
                          {connector.description || "No description yet."}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="module-record-meta">
                    <span className="module-record-chip">Key {connector.key}</span>
                    {connector.owner_label ? <span className="module-record-chip">Owner {connector.owner_label}</span> : null}
                    <span className="module-record-chip">Auth {titleize(connector.auth_mode)}</span>
                    <span className="module-record-chip">Last sync {fmtDateTime(connector.last_sync_at)}</span>
                  </div>

                  {connector.endpoint_url ? (
                    <p className="text-xs text-muted-foreground">Endpoint: {connector.endpoint_url}</p>
                  ) : null}
                </div>
              ))}
            />
          )}
        </article>

        <article id="datasets" className="module-section-surface min-w-0 scroll-mt-24 xl:col-span-2">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="module-section-title">Datasets and sources</h2>
              <p className="module-section-description">
                Check the source on the date shown. A reminder does not confirm an update or change the status your team set.
              </p>
            </div>
            <Link href="/projects" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted-foreground transition hover:text-primary">
              Projects
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {!datasetsUnread && datasets.length > 0 ? (
            <nav aria-label="Dataset checks" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <Link href="/data-hub#datasets" aria-current={!dueOnly ? "page" : undefined}
                className="underline underline-offset-4 aria-[current=page]:font-semibold">
                All datasets ({datasets.length})
              </Link>
              <Link href="/data-hub?checks=due#datasets" aria-current={dueOnly ? "page" : undefined}
                className="underline underline-offset-4 aria-[current=page]:font-semibold">
                Due to check ({due.length})
              </Link>
              {unknownDates > 0 ? <span className="text-muted-foreground">
                {unknownDates} with no known check date. {!checkCalendar || refreshJobsUnread ? "Reload to try again." : readOnly ? "" : "Log a refresh run that succeeded to set one."}
              </span> : null}
            </nav>
          ) : null}

          {datasetsUnread ? (
            <div className="module-empty-state mt-5 text-sm">Datasets are unavailable.</div>
          ) : datasets.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">
              No datasets registered yet.
              {readOnly ? null : (
                <div className="mt-3">
                  <a href="#register-data-source" className="inline-flex items-center rounded border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted/40">
                    Register a dataset
                  </a>
                </div>
              )}
            </div>
          ) : visibleDatasets.length === 0 ? (
            <p className="module-empty-state mt-5 text-sm">No known check dates are due. Choose All datasets to review other sources.</p>
          ) : (
            <FoldedRecordList
              limit={10}
              noun="dataset"
              rows={visibleDatasets.map(({ dataset, check }) => {
                const connector = dataset.connector_id ? connectorMap.get(dataset.connector_id) : null;
                const links = datasetLinksByDataset.get(dataset.id) ?? [];
                const impactUnknown = linksUnread || incompleteLinks.has(dataset.id);
                const latestRefreshJob = latestRefreshJobByDataset.get(dataset.id);
                const latestResult = latestRefreshJob && describeRefreshJobStatus(latestRefreshJob.status, latestRefreshJob.refresh_mode);
                // What the record holds, apart from its status: a Draft dataset
                // with a geography needs Ready status, not a geography.
                const mapFacts = datasetMapFacts(dataset);
                const overlayReady = dataset.status === "ready" && mapFacts.hasMappableGeography;
                const thematicReady = dataset.status === "ready" && mapFacts.hasMapLayerAndColor;
                const trustLabel = resolveDatasetTrustLabel({
                  connectorId: dataset.connector_id,
                  citationText: dataset.citation_text,
                  sourceUrl: dataset.source_url,
                  licenseLabel: dataset.license_label,
                  schemaVersion: dataset.schema_version,
                  checksum: dataset.checksum,
                  vintageLabel: dataset.vintage_label,
                  lastRefreshedAt: dataset.last_refreshed_at,
                });
                const lineageReadiness = resolveDatasetLineageReadiness({
                  citationText: dataset.citation_text,
                  sourceUrl: dataset.source_url,
                  licenseLabel: dataset.license_label,
                  vintageLabel: dataset.vintage_label,
                  schemaVersion: dataset.schema_version,
                  checksum: dataset.checksum,
                  rowCount: dataset.row_count,
                  lastRefreshedAt: dataset.last_refreshed_at,
                  geographyScope: dataset.geography_scope,
                  geometryAttachment: dataset.geometry_attachment,
                });
                // Without its links and refreshes, what a dataset is ready for is unknown.
                const dependentOutputContext = impactUnknown || refreshJobsUnread ? null : resolveDatasetDependentOutputContext({
                  status: dataset.status,
                  linkedProjectCount: links.length,
                  lineageLevel: lineageReadiness.level,
                  ...mapFacts,
                  latestRefreshStatus: latestRefreshJob?.status,
                  latestRefreshAt: latestRefreshJob?.completed_at || latestRefreshJob?.started_at || latestRefreshJob?.created_at,
                });

                return (
                  <div key={dataset.id} className="module-record-row">
                    <div className="module-record-head">
                      <div className="module-record-main">
                        <div className="module-record-kicker">
                          <StatusBadge tone={toneForDatasetStatus(dataset.status)}>{titleize(dataset.status)}</StatusBadge>
                          <StatusBadge tone="info">{titleize(dataset.geography_scope)}</StatusBadge>
                          <StatusBadge tone={overlayReady ? "success" : "neutral"}>
                            {overlayReady ? "Can be mapped" : "Not mapped"}
                          </StatusBadge>
                          {thematicReady ? <StatusBadge tone="warning">Can color a map</StatusBadge> : null}
                          <StatusBadge tone={toneForDatasetTrustLevel(trustLabel.level)}>{trustLabel.label}</StatusBadge>
                          <StatusBadge tone={toneForDatasetLineageReadiness(lineageReadiness.level)}>
                            {lineageReadiness.label}
                          </StatusBadge>
                          {dependentOutputContext ? (
                            <StatusBadge tone={toneForDatasetDependentOutputLevel(dependentOutputContext.level)}>
                              {dependentOutputContext.label}
                            </StatusBadge>
                          ) : null}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <h3 className="module-record-title text-[1.04rem]">{dataset.name}</h3>
                            <p className="module-record-stamp">Updated {fmtDateTime(dataset.updated_at)}</p>
                          </div>
                          <p className="module-record-summary line-clamp-2">
                            {dataset.coverage_summary || dataset.notes || "No description yet."}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="module-record-meta">
                      {connector ? (
                        <span className="module-record-chip">Connector {connector.display_name}</span>
                      ) : dataset.connector_id ? (
                        <span className="module-record-chip">Connector unavailable</span>
                      ) : (
                        <span className="module-record-chip">Manual dataset</span>
                      )}
                      <span className="module-record-chip">Refresh {titleize(dataset.refresh_cadence)}</span>
                      {dataset.vintage_label ? <span className="module-record-chip">Vintage {dataset.vintage_label}</span> : null}
                      {dataset.license_label ? <span className="module-record-chip">License {dataset.license_label}</span> : null}
                      {dataset.row_count !== null ? (
                        <span className="module-record-chip">Rows {dataset.row_count.toLocaleString("en-US")}</span>
                      ) : null}
                      {dataset.geometry_attachment !== "none" ? (
                        <span className="module-record-chip">Map layer {titleize(dataset.geometry_attachment)}</span>
                      ) : null}
                      {dataset.thematic_metric_key ? (
                        <span className="module-record-chip">
                          Metric {dataset.thematic_metric_label || titleize(dataset.thematic_metric_key)}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <StatusBadge tone={check.state === "due" ? "warning" : "neutral"} className="whitespace-normal">
                        {check.state === "unscheduled" ? "No scheduled check" : check.state === "unknown" ? "Check date unknown"
                          : `${check.state === "due" ? "Due to check" : "Next check"} · ${formatHandoutDay(check.day, checkCalendar)}`}
                      </StatusBadge>
                      {refreshJobsUnread ? <span>Latest job unknown. Reload to try again.</span> : latestResult && latestRefreshJob ? (
                        <StatusBadge tone={latestResult.tone} className="whitespace-normal">
                          Latest {titleize(latestRefreshJob.job_type).toLowerCase()} entry · {latestResult.label}
                        </StatusBadge>
                      ) : <span className="text-muted-foreground">No job logged</span>}
                    </div>
                    {impactUnknown ? (
                      <p className="text-sm">Project impact unknown. Reload to check the links.</p>
                    ) : links.length === 0 && check.state === "due" ? <p className="text-sm">No linked projects.</p> : null}
                    {links.length > 0 ? (
                      <div className="module-note">
                        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                          <FolderKanban className="h-4 w-4 text-cyan-600 dark:text-cyan-300" />
                          Linked projects
                        </div>
                        <div className="mt-3 module-inline-list">
                          {links.map((link) => (
                            <Link
                              key={`${dataset.id}-${link.project.id}`}
                              href={`/projects/${link.project.id}`}
                              className="module-inline-item transition hover:text-primary"
                            >
                              <strong>{link.project.name}</strong>
                              <span className="text-label text-slate-400">{titleize(link.relationshipType)}</span>
                            </Link>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {/* Output readiness, provenance and refresh detail, folded
                        (October 10, 2026): three boxes under every dataset. */}
                    <details className="rtp-cycle-more">
                      <summary>Source, outputs and refresh details</summary>
                    <div className="module-record-detail-grid cols-3 mt-3">
                      <div className="module-note text-sm">
                        <p className="font-medium text-foreground">Use in reports and maps</p>
                        <p className="mt-2">
                          {dependentOutputContext?.detail ?? "Project links or refreshes could not be read."}
                        </p>
                        {dependentOutputContext && dependentOutputContext.needs.length > 0 ? (
                          <p className="mt-2 text-xs text-muted-foreground">
                            Needs: {dependentOutputContext.needs.join(", ")}
                          </p>
                        ) : null}
                        <p className="mt-2 text-xs text-muted-foreground">
                          Maps: {thematicReady
                            ? dataset.geometry_attachment === "analysis_corridor"
                              ? `colors the analysis corridor by ${dataset.thematic_metric_label || titleize(dataset.thematic_metric_key)}.`
                              : dataset.geometry_attachment === "analysis_crash_points"
                                ? `colors crash points by ${dataset.thematic_metric_label || titleize(dataset.thematic_metric_key)}.`
                                : `colors census tracts by ${dataset.thematic_metric_label || titleize(dataset.thematic_metric_key)}.`
                            : overlayReady
                              ? "drawn in Corridor analysis as a coverage area."
                              : "not drawn in Corridor analysis yet."}
                        </p>
                      </div>
                      <div className="module-note text-sm">
                        <p className="font-medium text-foreground">Source</p>
                        <p className="mt-2 [overflow-wrap:anywhere]">{dataset.citation_text || dataset.source_url || "No citation or source address yet."}</p>
                        <p className="mt-2 text-xs text-muted-foreground">{trustLabel.detail}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Details recorded: {lineageReadiness.readyCount} of {lineageReadiness.totalCount}.
                          {lineageReadiness.missing.length > 0 ? ` Missing ${lineageReadiness.missing.join(", ")}.` : ""}
                        </p>
                      </div>
                      <div className="module-note text-sm">
                        <p className="font-medium text-foreground">Refresh status</p>
                        <p className="mt-2">Last refreshed: {fmtDateTime(dataset.last_refreshed_at)}</p>
                        <p className="mt-1 break-all">
                          Schema: {dataset.schema_version || "Unknown"}
                          {dataset.checksum ? ` · ${dataset.checksum}` : ""}
                        </p>
                      </div>
                    </div>
                    </details>
                  </div>
                );
              })}
            />
          )}
        </article>
      </div>

      <div>
        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
                <RefreshCw className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Recorded refresh runs</h2>
                <p className="module-section-description">
                  These are refreshes someone on your team did, or plans to do. OpenPlan does not run them for you:
                  nothing here is scheduled or automatic.
                </p>
              </div>
            </div>
          </div>

          {refreshJobsUnread ? (
            <div className="module-empty-state mt-5 text-sm">Recorded refreshes are unavailable.</div>
          ) : refreshJobs.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">
              No refreshes logged yet.
            </div>
          ) : (
            <FoldedRecordList
              limit={8}
              noun="refresh run"
              rows={refreshJobs.map((job) => {
                const connector = job.connector_id ? connectorMap.get(job.connector_id) : null;
                const dataset = job.dataset_id ? datasetMap.get(job.dataset_id) : null;
                const statusDescriptor = describeRefreshJobStatus(job.status, job.refresh_mode);

                return (
                  <div key={job.id} className="module-record-row">
                    <div className="module-record-head">
                      <div className="module-record-main">
                        <div className="module-record-kicker">
                          <StatusBadge tone={statusDescriptor.tone}>{statusDescriptor.label}</StatusBadge>
                          <StatusBadge tone="neutral">{titleize(job.job_type)}</StatusBadge>
                          <StatusBadge tone="info">{titleize(job.refresh_mode)}</StatusBadge>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <h3 className="module-record-title">{job.job_name}</h3>
                            <p className="module-record-stamp">
                              {job.started_at ? "Started" : "Logged"} {fmtDateTime(job.started_at || job.created_at)}
                            </p>
                          </div>
                          <p className="module-record-summary line-clamp-2">
                            {dataset
                              ? `Dataset: ${dataset.name}`
                              : connector
                                ? `Connector: ${connector.display_name}`
                                : job.dataset_id || job.connector_id
                                  ? "Dataset or connector unavailable."
                                  : "Connector or dataset not attached."}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="module-record-meta">
                      {job.completed_at ? (
                        <span className="module-record-chip">Completed {fmtDateTime(job.completed_at)}</span>
                      ) : null}
                      {typeof job.records_written === "number" ? (
                        <span className="module-record-chip">{job.records_written.toLocaleString("en-US")} records</span>
                      ) : null}
                      {job.triggered_by_label ? <span className="module-record-chip">Triggered by {job.triggered_by_label}</span> : null}
                    </div>

                    {job.error_summary ? (
                      <p className="text-sm text-amber-800 dark:text-amber-200">{job.error_summary}</p>
                    ) : null}
                  </div>
                );
              })}
            />
          )}
        </article>
      </div>

      {/* Registering records and the list of foundation sources, at the
          foot (October 10, 2026); they opened the page. The composer keeps
          the #register-data-source anchor. */}
      <section aria-labelledby="data-hub-register" className="grid gap-4">
        <h2 id="data-hub-register" className="module-section-title">
          {readOnly ? "Sources" : "Source registration"}
        </h2>
      <div className={readOnly ? "grid gap-6" : "grid gap-6 xl:grid-cols-[0.98fr_1.02fr]"}>
        {readOnly ? null : (
          <div id="register-data-source" className="space-y-6">
            <DataHubRecordComposer
              workspaceId={workspaceId}
              connectors={
                connectorsUnread
                  ? null
                  : connectors.map((connector) => ({ id: connector.id, label: connector.display_name }))
              }
              projects={projectsUnread ? null : projects.map((project) => ({ id: project.id, label: project.name }))}
              datasets={
                datasetsUnread
                  ? null
                  : datasets.map((dataset) => ({
                      id: dataset.id,
                      label: dataset.name,
                      connectorId: dataset.connector_id,
                    }))
              }
              calendar={workspaceCalendar}
            />
          </div>
        )}

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h3 className="module-section-title">Source reference</h3>
              <p className="module-section-description">
                What counts as a source you can cite, as opposed to something OpenPlan worked out from it.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {liveFoundations.map((item) => (
              <div key={item.label} className="module-subpanel">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={item.tone}>{item.label}</StatusBadge>
                  {item.kicker ? (
                    <p className="text-xs text-muted-foreground">{item.kicker}</p>
                  ) : null}
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{item.detail}</p>
              </div>
            ))}
          </div>
        </article>
      </div>
      </section>
    </section>
  );
}
